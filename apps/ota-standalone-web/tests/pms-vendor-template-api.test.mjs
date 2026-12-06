import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { pmsReportSourceProof } from '../../../tools/uat/pms-vendor-template.mjs'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const tenantId = '10000000-0000-4000-8000-000000000001'
const donorId = '20000000-0000-4000-8000-000000000001'
const targetId = '20000000-0000-4000-8000-000000000017'
const unknownId = '20000000-0000-4000-8000-000000000018'
const sourceId = '34000000-0000-4000-8000-000000000001'
const vendor = 'MEITUAN_BIEYANGHONG'
const hotel = (hotelId, hotelCode, pmsSystemCode = vendor) => ({
  tenantId, hotelId, hotelCode, tenantCode: '001', tenantName: 'Synthetic tenant',
  hotelName: `Synthetic ${hotelCode}`, ownershipType: 'DIRECT', timezone: 'Asia/Shanghai',
  pmsSystemCode, pmsSystemName: pmsSystemCode === vendor ? '美团别样红 PMS' : '金天鹅',
  collectionEnabled: false, messageEnabled: false, lifecycleStatus: 'PILOT',
  configuredMockConnectors: 0, simulationOnly: true, rowVersion: 1,
})
const report = {
  sourceId, displayName: 'Synthetic donor order report', reportType: 'ORDER_DETAIL',
  endpointUrl: 'https://pms.meituan.com/hotelpms/api/v1/report/jd01',
  calculationRole: 'PRIMARY_CALCULATION', pollIntervalMinutes: 60, credentialAlias: 'DONOR_ALIAS',
  requestPayloadJson: '{"hotelId":"DONOR_STORE","date":"2026-11-01"}',
  enabled: true, validationStatus: 'FORMAT_VALID', rowVersion: 2,
}
const write = (root, name, value) => writeFile(join(root, name), JSON.stringify(value))
const read = async (root, name) => JSON.parse(await readFile(join(root, name), 'utf8'))

async function start(root) {
  const listener = createServer()
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve))
  const { port } = listener.address()
  await new Promise(resolve => listener.close(resolve))
  const origin = `http://127.0.0.1:${port}`
  const child = spawn(process.execPath, [join(repo, 'tools/uat/ota-standalone-review-api.mjs')], {
    cwd: repo, stdio: ['ignore', 'pipe', 'pipe'], env: {
      ...process.env, OTA_REVIEW_API_PORT: String(port),
      OTA_REVIEW_USERNAME: 'template-admin', OTA_REVIEW_PASSWORD: 'example-Template-Password-42',
      OTA_REVIEW_ACCESS_TOKEN: 'template-bootstrap-token',
      OTA_REVIEW_SECRET_KEY: Buffer.alloc(32, 48).toString('base64url'),
      OTA_REVIEW_PSEUDONYM_SECRET_KEY: Buffer.alloc(32, 49).toString('base64url'),
      OTA_REVIEW_DATA_PATH: join(root, 'report-sources.json'),
      OTA_REVIEW_COOKIE_SECRETS_PATH: join(root, 'report-source-cookie-secrets.json'),
      OTA_REVIEW_AUTH_STATE_PATH: join(root, 'auth.json'),
      OTA_REVIEW_AUTH_REFRESH_STATE_PATH: join(root, 'refresh.json'),
      OTA_REVIEW_SECURITY_AUDIT_PATH: join(root, 'audit.jsonl'),
      OTA_REVIEW_AUTO_COLLECTION_ENABLED: 'false', OTA_ANALYTICS_RETENTION_ENABLED: 'false',
      OTA_REVIEW_YILIAN_ASSISTED_REAUTH_ENABLED: 'false',
      OTA_REVIEW_LUOPAN_ASSISTED_REAUTH_ENABLED: 'false',
      OTA_REVIEW_BIEYANGHONG_ASSISTED_REAUTH_ENABLED: 'false',
      OTA_REVIEW_TRUSTED_DEVICE_ENABLED: 'false',
    },
  })
  let errors = ''
  child.stdout.resume()
  child.stderr.on('data', value => { errors += value })
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`TEMPLATE_API_EXITED:${errors}`)
    try {
      if ((await fetch(`${origin}/health`)).ok) {
        const response = await fetch(`${origin}/api/v1/auth/login`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'template-admin', password: 'example-Template-Password-42' }),
        })
        assert.equal(response.status, 200)
        return { child, origin, token: (await response.json()).accessToken }
      }
    } catch (error) {
      if (error instanceof assert.AssertionError) throw error
    }
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  child.kill()
  throw new Error('TEMPLATE_API_START_TIMEOUT')
}

async function call(app, hotelId, suffix, body) {
  const response = await fetch(`${app.origin}/api/v1/ota/tenants/${tenantId}/hotels/${hotelId}${suffix}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${app.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: response.status, body: await response.json() }
}

test('verified vendor templates survive restart, preserve recipient overrides, and require a current preview', { timeout: 30_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'pms-template-api-'))
  let app
  try {
    const observedAt = new Date().toISOString()
    const snapshot = {
      tenantId, hotelId: donorId, sourceSystem: vendor, businessDate: observedAt.slice(0, 10),
      businessDateBasis: 'PMS_CONFIRMED', observedAt, collectionRunId: randomUUID(), completeness: 'COMPLETE',
      sources: [{ sourceId, sourceCode: `REPORT_ORDER_${sourceId.slice(0, 8)}`, reportType: report.reportType,
        completeness: 'COMPLETE', observedAt, ingestedAt: observedAt, errorCode: null }],
    }
    snapshot.pmsReportSourceProof = pmsReportSourceProof([report], snapshot)
    await write(root, 'simulation-hotels.json', [hotel(donorId, '001'), hotel(targetId, '017'), hotel(unknownId, '018', 'OTHER')])
    const override = { ...report, sourceId: randomUUID(), displayName: 'Recipient inventory override',
      endpointUrl: 'https://pms.meituan.com/hotelpms/api/v1/report/lion/manager/workbench/room',
      reportType: 'PHYSICAL_INVENTORY', requestPayloadJson: '{"hotelId":"TARGET_STORE"}', credentialAlias: 'TARGET_ALIAS' }
    await write(root, 'report-sources.json', { [donorId]: [report], [targetId]: [override], [unknownId]: [] })
    await write(root, 'live-report-snapshots.json', { [donorId]: [snapshot] })
    app = await start(root)
    assert.equal((await call(app, unknownId, '/pms-vendor-template')).body.data.template, null)
    const before = await read(root, 'report-sources.json')
    const preview = await call(app, targetId, '/pms-vendor-template')
    assert.equal(preview.status, 200)
    const { template, sourcesSignature } = preview.body.data
    assert.equal(template.vendorKey, vendor)
    assert.equal(template.sources.length, 1)
    assert.doesNotMatch(JSON.stringify(template), /DONOR_STORE|DONOR_ALIAS|2026-11-01|Synthetic donor/u)
    const command = { reasonCode: 'APPLY_PMS_VENDOR_TEMPLATE', templateVersion: template.version, sourcesSignature }
    assert.equal((await call(app, targetId, '/pms-vendor-template', { ...command, sourcesSignature: 'stale' })).status, 400)
    assert.deepEqual(await read(root, 'report-sources.json'), before)
    assert.equal((await call(app, targetId, '/pms-vendor-template', command)).status, 200)
    const after = await read(root, 'report-sources.json')
    assert.deepEqual(after[targetId][0], before[targetId][0])
    assert.equal(after[targetId].length, 2)
    assert.notEqual(after[targetId][1].sourceId, sourceId)
    assert.equal(after[targetId][1].requestPayloadJson, '')
    assert.equal(after[targetId][1].credentialAlias, '')
    assert.deepEqual(after[donorId], before[donorId])
    assert.equal((await call(app, targetId, '/pms-vendor-template', command)).status, 400)
    assert.equal((await read(root, 'simulation-hotels.json')).find(h => h.hotelId === targetId).collectionEnabled, false)
    const created = await fetch(`${app.origin}/api/v1/ota/simulation/hotels`, {
      method: 'POST', headers: { Authorization: `Bearer ${app.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hotelDisplayName: 'New optional-auth hotel', ownershipType: 'DIRECT',
        pmsSystemCode: vendor, timezone: 'Asia/Shanghai', reasonCode: 'CREATE_STORE_FROM_CONSOLE_WIZARD' }),
    })
    assert.equal(created.status, 201)
    const createdId = (await created.json()).data.resourceId
    assert.doesNotMatch(JSON.stringify((await read(root, 'report-sources.json'))[createdId]), /DONOR_STORE|DONOR_ALIAS/u)
    app.child.kill()
    await once(app.child, 'exit')
    app = await start(root)
    const reloaded = await call(app, targetId, '/pms-vendor-template')
    assert.equal(reloaded.body.data.template.version, template.version)
    assert.equal((await call(app, targetId, '/pms-login-config')).body.data.configured, false)
  } finally {
    if (app?.child.exitCode === null) {
      app.child.kill()
      await once(app.child, 'exit')
    }
    await rm(root, { recursive: true, force: true })
  }
})

test('the admin catalog lists verified manufacturers and creates a named OTHER store with clean report definitions', { timeout: 30_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'pms-vendor-catalog-api-'))
  let app
  try {
    const golden = { ...hotel(donorId, '017', 'OTHER'), pmsSystemName: '金天鹅' }
    const source = { ...report, reportType: 'PHYSICAL_INVENTORY', requestPayloadJson: '',
      endpointUrl: 'https://g.tianehui.cn/r-jte/pms-biz/forward/roomstate-calendar?hotelCode=PRIVATE_HOTEL&groupCode=PRIVATE_GROUP&isRoomTypeCount=1',
    }
    const observedAt = new Date().toISOString()
    const snapshot = { tenantId, hotelId: donorId, sourceSystem: 'OTHER', vendorKey: 'OTHER:金天鹅',
      businessDate: observedAt.slice(0, 10), businessDateBasis: 'PMS_CONFIRMED', observedAt,
      collectionRunId: randomUUID(), completeness: 'COMPLETE',
      sources: [{ sourceId, sourceCode: `GOLDEN_SWAN_CALENDAR_${sourceId.slice(0, 8)}`, reportType: source.reportType,
        completeness: 'COMPLETE', observedAt, ingestedAt: observedAt, errorCode: null }],
    }
    snapshot.pmsReportSourceProof = pmsReportSourceProof([source], snapshot)
    await write(root, 'simulation-hotels.json', [golden])
    await write(root, 'report-sources.json', { [donorId]: [source] })
    await write(root, 'live-report-snapshots.json', { [donorId]: [snapshot] })
    app = await start(root)
    const catalogUrl = `${app.origin}/api/v1/ota/pms-vendors`
    assert.equal((await fetch(catalogUrl)).status, 401)
    const headers = { Authorization: `Bearer ${app.token}` }
    const response = await fetch(catalogUrl, { headers })
    assert.equal(response.status, 200)
    const data = (await response.json()).data
    assert.equal(data.tenantId, tenantId)
    assert.deepEqual(data.vendors.map(item => item.vendorKey), ['OTHER:住哲云pms', vendor, 'LUOPAN_CLOUD', 'YILIAN_CLOUD', 'OTHER:住哲', 'OTHER:金天鹅', 'OTHER'])
    const option = data.vendors.find(item => item.vendorKey === 'OTHER:金天鹅')
    assert.equal(option.verificationStatus, 'VERIFIED')
    assert.equal(option.pmsSystemCode, 'OTHER')
    assert.equal(option.pmsSystemName, '金天鹅')
    assert.doesNotMatch(JSON.stringify(data), /PRIVATE|DONOR|Synthetic|sourceId|endpointUrl|credentialAlias|requestPayloadJson/u)
    for (const query of ['?tenantId=unknown', `?tenantId=${tenantId}&tenantId=${tenantId}`, '?other=value']) {
      assert.equal((await fetch(catalogUrl + query, { headers })).status, 400)
    }
    const account = { username: 'catalog-operator', password: 'example-Catalog-Operator-42',
      displayName: 'Synthetic operator', roles: ['OTA_OPERATION_ASSISTANT'], hotelIds: [donorId] }
    const accountResponse = await fetch(`${app.origin}/api/v1/auth/accounts`, { method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(account) })
    assert.equal(accountResponse.status, 201)
    const loginResponse = await fetch(`${app.origin}/api/v1/auth/login`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: account.username, password: account.password }) })
    const operatorToken = (await loginResponse.json()).accessToken
    assert.equal((await fetch(catalogUrl, { headers: { Authorization: `Bearer ${operatorToken}` } })).status, 403)
    const created = await fetch(`${app.origin}/api/v1/ota/simulation/hotels`, { method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({
        hotelDisplayName: 'New catalog hotel', ownershipType: 'DIRECT', timezone: 'Asia/Shanghai',
        pmsSystemCode: option.pmsSystemCode, pmsSystemName: option.pmsSystemName,
        reasonCode: 'CREATE_STORE_FROM_CONSOLE_WIZARD',
      }) })
    assert.equal(created.status, 201)
    const createdId = (await created.json()).data.resourceId
    const newHotel = (await read(root, 'simulation-hotels.json')).find(row => row.hotelId === createdId)
    assert.equal(newHotel.pmsSystemName, '金天鹅')
    assert.equal(newHotel.collectionEnabled, false)
    assert.equal(newHotel.messageEnabled, false)
    const sources = (await read(root, 'report-sources.json'))[createdId]
    assert.equal(sources.length, 1)
    assert.notEqual(sources[0].sourceId, sourceId)
    assert.doesNotMatch(JSON.stringify(sources), /PRIVATE|DONOR/u)
    assert.equal((await call(app, createdId, '/pms-login-config')).body.data.configured, false)
    assert.deepEqual((await read(root, 'report-sources.json'))[donorId], [source])
  } finally {
    if (app?.child.exitCode === null) { app.child.kill(); await once(app.child, 'exit') }
    await rm(root, { recursive: true, force: true })
  }
})
