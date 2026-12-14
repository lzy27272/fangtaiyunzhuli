import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('cloud account API enforces tenant, hotel and admin scope without disclosing credentials', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'ota-cloud-account-api-'))
  const tenantId = '10000000-0000-4000-8000-000000000001'
  const hotelId = '20000000-0000-4000-8000-000000000001'
  const accountPath = join(root, 'ota-cloud-accounts.json')
  await writeFile(join(root, 'simulation-hotels.json'), JSON.stringify([
    [hotelId, '001', true], ['20000000-0000-4000-8000-000000000002', '002', true],
    ['20000000-0000-4000-8000-000000000003', '003', false],
  ].map(([id, code, collectionEnabled]) => ({
    tenantId, hotelId: id, tenantCode: '001', tenantName: 'Synthetic tenant', hotelCode: code,
    hotelName: `Synthetic ${code}`, ownershipType: 'DIRECT', pmsSystemCode: 'MEITUAN_BIEYANGHONG',
    pmsSystemName: '美团别样红 PMS', timezone: 'Asia/Shanghai', collectionEnabled,
    rowVersion: 1, lifecycleStatus: 'PILOT', messageEnabled: false,
    configuredMockConnectors: 0, simulationOnly: true,
  }))))
  const allocator = createServer(); allocator.listen(0, '127.0.0.1'); await once(allocator, 'listening')
  const port = allocator.address().port; allocator.close(); await once(allocator, 'close')
  const repo = fileURLToPath(new URL('../../../', import.meta.url))
  const token = randomUUID()
  const child = spawn(process.execPath, [join(repo, 'tools/uat/ota-standalone-review-api.mjs')], { cwd: repo,
    env: { ...process.env, OTA_REVIEW_API_PORT: String(port), OTA_REVIEW_USERNAME: 'cloud-account-admin',
      OTA_REVIEW_PASSWORD: 'example-Cloud-Account-Password-42', OTA_REVIEW_ACCESS_TOKEN: token,
      OTA_REVIEW_DATA_PATH: join(root, 'report-sources.json'), OTA_REVIEW_COOKIE_SECRETS_PATH: join(root, 'cookies.json'),
      OTA_CLOUD_ACCOUNTS_FILE: accountPath,
      OTA_REVIEW_SECRET_KEY: Buffer.alloc(32, 18).toString('base64url'),
      OTA_REVIEW_PSEUDONYM_SECRET_KEY: Buffer.alloc(32, 19).toString('base64url'),
      OTA_REVIEW_AUTO_COLLECTION_ENABLED: 'false', OTA_009_FORECAST_CAPTURE_ENABLED: 'false',
      OTA_009_FORECAST_WECOM_ENABLED: 'false' }, stdio: ['ignore', 'ignore', 'ignore'] })
  const api = `http://127.0.0.1:${port}`
  const base = `/api/v1/ota/tenants/${tenantId}/hotels/${hotelId}`
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const post = (path, body, headers = auth) => fetch(api + path, { method: 'POST', headers, body: JSON.stringify(body) })
  try {
    let healthy = false
    for (let n = 0; n < 80; n++) {
      try { if ((await fetch(`${api}/health`)).ok) { healthy = true; break } } catch { /* wait for isolated API */ }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    assert.equal(healthy, true)
    assert.equal((await fetch(api + base + '/ota-cloud-accounts')).status, 401)
    assert.deepEqual((await (await fetch(api + base + '/ota-cloud-browser', { headers: auth })).json()).data, [])
    assert.equal((await fetch(api + base.replace(tenantId, '99999999-0000-4000-8000-000000000001')
      + '/ota-cloud-accounts', { headers: auth })).status, 404)
    const forged = await post(base + '/ota-cloud-accounts', { action: 'upsert', platformCode: 'CTRIP',
      username: 'sensitive-user', password: 'example-sensitive-password', expectedRowVersion: 0, hotelId })
    assert.equal(forged.status, 400)
    assert.equal((await forged.json()).code, 'OTA_CLOUD_ACCOUNT_INVALID')
    const saved = await post(base + '/ota-cloud-accounts', { action: 'upsert', platformCode: 'CTRIP',
      username: 'sensitive-user', password: 'example-sensitive-password', expectedRowVersion: 0 })
    assert.equal(saved.status, 200)
    const data = (await saved.json()).data
    assert.deepEqual(Object.keys(data).sort(), ['credentialsConfigured', 'enabled', 'platformCode', 'rowVersion', 'updatedAt'])
    assert.equal(data.rowVersion, 1)
    assert.doesNotMatch(JSON.stringify(data), /sensitive-user|example-sensitive-password/)
    const listed = (await (await fetch(api + base + '/ota-cloud-accounts', { headers: auth })).json()).data
    assert.deepEqual(listed, [data])
    assert.doesNotMatch(await readFile(accountPath, 'utf8'), /sensitive-user|example-sensitive-password/)
    const available = (await (await fetch(api + base + '/ota-cloud-browser', { headers: auth })).json()).data
    assert.equal(available.length, 1)
    assert.equal(available[0].platformCode, 'CTRIP')
    const forgedFill = await post(base + '/ota-cloud-browser', { action: 'fill-login', platformCode: 'CTRIP',
      sessionId: randomUUID(), credentials: { username: 'forged', password: 'example-forged-password' } })
    assert.equal(forgedFill.status, 400)
    assert.equal((await forgedFill.json()).code, 'OTA_CLOUD_REQUEST_INVALID')
    const privateFill = await post(base + '/ota-cloud-browser', { action: 'fill-login',
      platformCode: 'CTRIP', sessionId: randomUUID() })
    assert.equal(privateFill.status, 503) // no cloud worker in this isolated API test
    assert.doesNotMatch(JSON.stringify(await privateFill.json()), /sensitive-user|example-sensitive-password/)
    const internal = '/internal/ota-cloud/hotel-active'
    const active = await post(internal, { tenantId, hotelId, platformCode: 'CTRIP' }, { 'Content-Type': 'application/json' })
    assert.equal(active.status, 204)
    assert.equal((await post(internal, { tenantId, hotelId, platformCode: 'MEITUAN' },
      { 'Content-Type': 'application/json' })).status, 404)
    const disabledHotelId = '20000000-0000-4000-8000-000000000003'
    assert.equal((await post(internal, { tenantId, hotelId: disabledHotelId },
      { 'Content-Type': 'application/json' })).status, 404)
    assert.equal((await post(internal, { tenantId, hotelId: disabledHotelId, platformCode: 'MEITUAN' },
      { 'Content-Type': 'application/json' })).status, 404)

    const newAccount = await post('/api/v1/auth/accounts', { username: 'cloud-account-viewer',
      displayName: 'Cloud account viewer', password: 'example-Cloud-Viewer-Password-42',
      roles: ['GENERAL_MANAGER'], hotelIds: [hotelId] })
    assert.equal(newAccount.status, 201)
    const login = await post('/api/v1/auth/login', { username: 'cloud-account-viewer',
      password: 'example-Cloud-Viewer-Password-42' }, { 'Content-Type': 'application/json' })
    const viewer = { Authorization: `Bearer ${(await login.json()).accessToken}`, 'Content-Type': 'application/json' }
    assert.deepEqual((await (await fetch(api + base + '/ota-cloud-accounts', { headers: viewer })).json()).data,
      [{ platformCode: 'CTRIP', enabled: true }])
    assert.equal((await post(base + '/ota-cloud-accounts', { action: 'disable', platformCode: 'CTRIP',
      expectedRowVersion: 1 }, viewer)).status, 403)

    const disabled = await post(base + '/ota-cloud-accounts', { action: 'disable', platformCode: 'CTRIP',
      expectedRowVersion: 1 })
    assert.equal(disabled.status, 200)
    assert.equal((await disabled.json()).data.enabled, false)
    assert.equal((await post(internal, { tenantId, hotelId, platformCode: 'CTRIP' },
      { 'Content-Type': 'application/json' })).status, 404)
    assert.equal((await post(internal, { tenantId, hotelId }, { 'Content-Type': 'application/json' })).status, 204)
    assert.deepEqual((await (await fetch(api + base + '/ota-cloud-browser', { headers: auth })).json()).data, [])
    assert.deepEqual((await (await fetch(api + base + '/ota-cloud-accounts', { headers: viewer })).json()).data, [])
    assert.equal((await post(base + '/ota-cloud-accounts', { action: 'upsert', platformCode: 'CTRIP',
      username: 'new-user', password: 'example-new-password', expectedRowVersion: 1 })).status, 409)

    const sourceId = randomUUID()
    const legacySource = await post(base + '/ota-sources', { reasonCode: 'TEST_CLOUD_ACCOUNT', sources: [{
      sourceId, displayName: '美团评价数据', platformCode: 'MEITUAN', portalUrl: '', dataEndpointUrl: '',
      requestMethod: 'GET', requestPayloadJson: '', enabled: true, pollIntervalMinutes: 120, rowVersion: 0,
    }] })
    assert.equal(legacySource.status, 200)
    assert.deepEqual((await (await fetch(api + base + '/ota-cloud-browser', { headers: auth })).json()).data
      .map(scope => scope.platformCode), ['MEITUAN'])
    const explicitlyDisabled = await post(base + '/ota-cloud-accounts', { action: 'upsert',
      platformCode: 'MEITUAN', enabled: false, expectedRowVersion: 0 })
    assert.equal(explicitlyDisabled.status, 200)
    assert.deepEqual((await (await fetch(api + base + '/ota-cloud-browser', { headers: auth })).json()).data, [])
    assert.equal((await post(internal, { tenantId, hotelId, platformCode: 'MEITUAN' },
      { 'Content-Type': 'application/json' })).status, 404)
    // The explicit one-click flow only enables this hotel's cloud account.
    const enableMeituan = { action: 'upsert', platformCode: 'MEITUAN', enabled: true, expectedRowVersion: 1 }
    assert.equal((await post(base + '/ota-cloud-accounts', enableMeituan, viewer)).status, 403)
    const customSourcesBefore = (await (await fetch(api + base + '/ota-sources', { headers: auth })).json()).data
    const enabledMeituan = await post(base + '/ota-cloud-accounts', enableMeituan)
    assert.equal(enabledMeituan.status, 200)
    const enabledRow = (await enabledMeituan.json()).data
    assert.equal(enabledRow.credentialsConfigured, false)
    assert.equal(enabledRow.enabled, true)
    assert.equal(enabledRow.rowVersion, 2)
    assert.equal((await post(base + '/ota-cloud-accounts', enableMeituan)).status, 409)
    assert.deepEqual((await (await fetch(api + base + '/ota-sources', { headers: auth })).json()).data, customSourcesBefore)
    assert.deepEqual((await (await fetch(api + base + '/ota-cloud-browser', { headers: auth })).json()).data
      .map(scope => scope.platformCode), ['MEITUAN'])
    assert.equal((await post(internal, { tenantId, hotelId, platformCode: 'MEITUAN' },
      { 'Content-Type': 'application/json' })).status, 204)
    const fixedBase = base.replace(hotelId, '20000000-0000-4000-8000-000000000002')
    assert.deepEqual((await (await fetch(api + fixedBase + '/ota-cloud-browser', { headers: auth })).json()).data
      .map(scope => scope.platformCode), ['CTRIP'])
    assert.equal((await post(fixedBase + '/ota-cloud-accounts', { action: 'upsert', platformCode: 'CTRIP',
      enabled: false, expectedRowVersion: 0 })).status, 200)
    assert.deepEqual((await (await fetch(api + fixedBase + '/ota-cloud-browser', { headers: auth })).json()).data, [])
  } finally {
    if (child.exitCode === null) { child.kill(); await once(child, 'exit') }
    await rm(root, { recursive: true, force: true })
  }
})
