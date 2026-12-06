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
import { decryptCookie, encryptCookie } from '../../../tools/uat/report-source-cookie-crypto.mjs'
import { GOLDEN_SWAN_REPORT_ORIGIN, GOLDEN_SWAN_REPORT_PATHS } from '../../../tools/uat/golden-swan-collector.mjs'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const tenantId = '10000000-0000-4000-8000-000000000001'
const targetId = '20000000-0000-4000-8000-000000000017'
const unknownId = '20000000-0000-4000-8000-000000000018'
const secretKey = Buffer.alloc(32, 42).toString('base64url')
const credentials = { username: 'example-native-user', password: 'example-native-password', portalUrl: 'https://pms.tianehui.cn/pms/' }
const admin = { username: 'example-admin', password: 'example-Admin-Pass-42' }
const operator = { username: 'example-operator', password: 'example-Operator-Pass-42' }
const store = { hotelCode: 'example-hotel', groupCode: 'example-group' }
const semanticRoles = ['PHYSICAL_INVENTORY', 'PHYSICAL_INVENTORY', 'BUSINESS_DAY', 'ROOM_REVENUE']
const reports = ['calendar', 'calendar', 'dataReport', 'realtime'].map((kind, index) => ({
  sourceId: `34000000-0000-4000-8000-00000000000${index + 1}`,
  displayName: `示例报表 ${index + 1}`, reportType: semanticRoles[index],
  endpointUrl: `${GOLDEN_SWAN_REPORT_ORIGIN}${GOLDEN_SWAN_REPORT_PATHS[kind]}?${new URLSearchParams({
    ...store, ...(kind === 'calendar' ? { isRoomTypeCount: String(index), startDate: '2026-11-01', endDate: '2026-11-15' } : {}),
  })}`,
  calculationRole: kind === 'dataReport' ? 'AUXILIARY_CALCULATION' : 'PRIMARY_CALCULATION',
  pollIntervalMinutes: 60, credentialAlias: '', requestPayloadJson: '',
  enabled: true, validationStatus: 'FORMAT_VALID', rowVersion: 1,
}))
const hotel = (hotelId, hotelCode, pmsSystemName) => ({
  tenantId, hotelId, hotelCode, tenantCode: '001', tenantName: 'Fixture tenant',
  hotelName: `Fixture ${hotelCode}`, ownershipType: 'DIRECT', timezone: 'Asia/Shanghai',
  pmsSystemCode: 'OTHER', pmsSystemName, collectionEnabled: false, messageEnabled: false,
  lifecycleStatus: 'PILOT', configuredMockConnectors: 0, simulationOnly: true, rowVersion: 1,
})
const write = (root, name, value) => writeFile(join(root, name), JSON.stringify(value))
const read = async (root, name) => JSON.parse(await readFile(join(root, name), 'utf8'))

async function request(origin, path, { token, body } = {}) {
  const response = await fetch(`${origin}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: response.status, body: await response.json() }
}

async function start(root) {
  const listener = createServer()
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve))
  const { port } = listener.address()
  await new Promise(resolve => listener.close(resolve))
  const origin = `http://127.0.0.1:${port}`
  const preload = new URL('./fixtures/golden-swan-api-preload.mjs', import.meta.url).href
  const child = spawn(process.execPath, ['--import', preload, join(repo, 'tools/uat/ota-standalone-review-api.mjs')], {
    cwd: repo, stdio: ['ignore', 'pipe', 'pipe'], env: {
      ...process.env, OTA_REVIEW_API_PORT: String(port),
      OTA_REVIEW_USERNAME: admin.username, OTA_REVIEW_PASSWORD: admin.password,
      OTA_REVIEW_ACCESS_TOKEN: 'example-console-bootstrap', OTA_REVIEW_SECRET_KEY: secretKey,
      OTA_REVIEW_PSEUDONYM_SECRET_KEY: Buffer.alloc(32, 43).toString('base64url'),
      OTA_REVIEW_DATA_PATH: join(root, 'report-sources.json'),
      OTA_REVIEW_COOKIE_SECRETS_PATH: join(root, 'report-source-cookie-secrets.json'),
      OTA_REVIEW_AUTH_STATE_PATH: join(root, 'auth.json'),
      OTA_REVIEW_AUTH_REFRESH_STATE_PATH: join(root, 'refresh.json'),
      OTA_REVIEW_SECURITY_AUDIT_PATH: join(root, 'audit.jsonl'),
      GOLDEN_SWAN_TEST_NETWORK_LOG: join(root, 'network.jsonl'),
      OTA_REVIEW_AUTO_COLLECTION_ENABLED: 'false', OTA_ANALYTICS_RETENTION_ENABLED: 'false',
      OTA_REVIEW_YILIAN_ASSISTED_REAUTH_ENABLED: 'false', OTA_REVIEW_LUOPAN_ASSISTED_REAUTH_ENABLED: 'false',
      OTA_REVIEW_BIEYANGHONG_ASSISTED_REAUTH_ENABLED: 'false', OTA_REVIEW_TRUSTED_DEVICE_ENABLED: 'false',
    },
  })
  let stderr = ''
  child.stdout.resume()
  child.stderr.on('data', chunk => { stderr += chunk })
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`GOLDEN_SWAN_TEST_API_EXITED:${stderr}`)
    try {
      if ((await fetch(`${origin}/health`)).ok) {
        const login = await request(origin, '/api/v1/auth/login', { body: admin })
        assert.equal(login.status, 200)
        return { origin, child, token: login.body.accessToken }
      }
    } catch (error) { if (error instanceof assert.AssertionError) throw error }
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  child.kill()
  throw new Error('GOLDEN_SWAN_TEST_API_START_TIMEOUT')
}

const storeRequest = (app, suffix, body, token = app.token, hotelId = targetId) =>
  request(app.origin, `/api/v1/ota/tenants/${tenantId}/hotels/${hotelId}${suffix}`, { token, body })
const loginPath = '/golden-swan-login'
const collectPath = '/live-collection-runs'
const prepare = { action: 'PREPARE', reasonCode: 'PREPARE_GOLDEN_SWAN_LOGIN' }
const submit = (challengeId) => ({ action: 'SUBMIT', reasonCode: 'SUBMIT_GOLDEN_SWAN_LOGIN', challengeId, captcha: 'A1b2' })

test('017 human authorization stores only scoped encrypted session and normal collection reads its native reports', { timeout: 25_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'golden-swan-api-'))
  let app
  try {
    await write(root, 'simulation-hotels.json', [hotel(targetId, '017', '金天鹅'), hotel(unknownId, '018', '示例未适配厂家')])
    const originalReports = { [targetId]: reports, [unknownId]: [] }
    await write(root, 'report-sources.json', originalReports)
    await write(root, 'pms-login-secrets.json', {
      [targetId]: encryptCookie(JSON.stringify(credentials), secretKey, `pms-login:${targetId}`),
    })
    app = await start(root)
    const account = await request(app.origin, '/api/v1/auth/accounts', { token: app.token,
      body: { ...operator, displayName: 'Fixture operator', roles: ['OTA_OPERATION_ASSISTANT'], hotelIds: [targetId] },
    })
    assert.equal(account.status, 201)
    const operatorLogin = await request(app.origin, '/api/v1/auth/login', { body: operator })
    assert.equal(operatorLogin.status, 200)
    assert.equal((await storeRequest(app, loginPath, undefined, operatorLogin.body.accessToken)).status, 403)
    assert.equal((await storeRequest(app, loginPath, prepare, operatorLogin.body.accessToken)).status, 403)
    assert.equal((await storeRequest(app, loginPath, {
      action: 'ISSUE_MOBILE_LINK', reasonCode: 'ISSUE_GOLDEN_SWAN_MOBILE_REPAIR',
    }, operatorLogin.body.accessToken)).status, 403)

    const initial = await storeRequest(app, loginPath)
    assert.equal(initial.status, 200)
    assert.equal(initial.body.data.state, 'NOT_STARTED')
    const unauthenticated = await storeRequest(app, collectPath, {})
    assert.equal(unauthenticated.status, 400)
    assert.equal(unauthenticated.body.code, 'GOLDEN_SWAN_HUMAN_AUTHORIZATION_REQUIRED')
    const prepared = await storeRequest(app, loginPath, prepare)
    assert.equal(prepared.status, 200)
    assert.equal(prepared.body.data.state, 'WAITING_FOR_CAPTCHA')
    assert.match(prepared.body.data.captchaImage, /^data:image\/png;base64,/u)
    assert.doesNotMatch(JSON.stringify(prepared.body), /example-native-(?:user|password|session)|example-(?:hotel|group)/u)

    const updated = await storeRequest(app, '/pms-login-config', {
      reasonCode: 'UPDATE_PMS_LOGIN_CREDENTIALS',
      credentialUpdate: { action: 'REPLACE', authMode: 'PASSWORD', ...credentials, password: 'example-updated-password' },
    })
    assert.equal(updated.status, 200)
    const stale = await storeRequest(app, loginPath, submit(prepared.body.data.challengeId))
    assert.equal(stale.status, 400)
    assert.equal(stale.body.code, 'GOLDEN_SWAN_LOGIN_CHALLENGE_CHANGED')

    const fresh = await storeRequest(app, loginPath, prepare)
    const challengeId = fresh.body.data.challengeId
    assert.notEqual(challengeId, prepared.body.data.challengeId)
    const authenticated = await storeRequest(app, loginPath, submit(challengeId))
    assert.equal(authenticated.status, 200)
    assert.equal(authenticated.body.data.state, 'AUTHENTICATED')
    assert.equal(authenticated.body.data.captchaImage, null)
    assert.doesNotMatch(JSON.stringify(authenticated.body), /example-native-session|example-(?:hotel|group)|A1b2/u)
    const storedCiphertext = await readFile(join(root, 'report-source-cookie-secrets.json'), 'utf8')
    assert.doesNotMatch(storedCiphertext, /example-native-session|example-(?:hotel|group)/u)
    const records = JSON.parse(storedCiphertext)[targetId]
    assert.deepEqual(Object.keys(records).sort(), reports.map(report => report.sourceId).sort())
    for (const source of reports) {
      assert.deepEqual(JSON.parse(decryptCookie(records[source.sourceId], secretKey, `${targetId}:${source.sourceId}`)), {
        version: 1, vendorKey: 'OTHER:金天鹅', tenantId, hotelId: targetId,
        ...store, ticket: 'example-native-session',
      })
    }
    const replay = await storeRequest(app, loginPath, submit(challengeId))
    assert.equal(replay.status, 200)
    assert.equal(await readFile(join(root, 'report-source-cookie-secrets.json'), 'utf8'), storedCiphertext)

    const run = await storeRequest(app, collectPath, {})
    assert.equal(run.status, 200, JSON.stringify(run.body))
    assert.equal(run.body.data.status, 'SUCCEEDED')
    assert.equal(run.body.data.sourceCount, 7)
    assert.equal(run.body.data.successfulSourceCount, 7)
    assert.equal(run.body.data.outboundDeliveryAttempted, false)
    assert.equal(run.body.data.businessDate, '2026-12-01')
    const [snapshot] = (await read(root, 'live-report-snapshots.json'))[targetId]
    assert.equal(snapshot.businessDateBasis, 'PMS_CONFIRMED')
    assert.equal(snapshot.businessDateSource, 'GOLDEN_SWAN_NATIVE_API')
    assert.equal(snapshot.completeness, 'COMPLETE')
    assert.equal(snapshot.futureDaily[0].occupancyRate, 0.4)
    assert.equal(snapshot.futureDaily[0].roomFee, 420)
    const monitor = await storeRequest(app, '/monitor')
    assert.equal(monitor.body.data.metrics.totalRevenue.value, 420)
    assert.equal(monitor.body.data.metrics.sellProgress.value, 40)
    assert.deepEqual(monitor.body.data.metrics.soldRooms, { value: 4, unit: 'ROOM', state: 'AVAILABLE' })
    assert.equal(monitor.body.data.nativeOrders.reservations.createdOrders, 3)
    assert.equal(monitor.body.data.nativeOrders.reservations.activeRoomOrders, 3)
    assert.equal(monitor.body.data.nativeOrders.reservations.hourlyRoomOrders, 1)
    assert.equal(monitor.body.data.nativeOrders.reservations.plannedRoomNights, 2)
    assert.equal(monitor.body.data.nativeOrders.arrivals.registeredRoomOrders, 1)
    assert.equal(monitor.body.data.nativeOrders.cancellations.events, 1)
    assert.equal(monitor.body.data.nativeForecast.length, 14)
    assert.doesNotMatch(JSON.stringify([run.body, monitor.body]), /example-native-session|example-(?:hotel|group|room)/u)
    assert.deepEqual(await read(root, 'report-sources.json'), originalReports)
    const directory = await read(root, 'simulation-hotels.json')
    assert.equal(directory.find(row => row.hotelId === targetId).collectionEnabled, true)
    assert.equal(directory.find(row => row.hotelId === targetId).messageEnabled, false)
    assert.equal((await storeRequest(app, collectPath, {}, app.token, unknownId)).body.code, 'PMS_ADAPTER_NOT_READY')
    const external = (await readFile(join(root, 'network.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    assert.equal(external.length, 12)
    assert.ok(external.every(row => row.gateway && ['GET', 'POST'].includes(row.method)))
    assert.equal(external.filter(row => row.method === 'POST').length, 5)
    assert.equal(external[0].path, '/r-jte/pms-biz/nightauditor/business-day')
    assert.equal(external.at(-1).path, '/r-jte/pms-biz/nightauditor/business-day')
    app.child.kill()
    await once(app.child, 'exit')
    app = await start(root)
    const restoredSession = await storeRequest(app, loginPath)
    assert.equal(restoredSession.body.data.state, 'SESSION_SAVED')
    assert.doesNotMatch(JSON.stringify(restoredSession.body), /example-native-session|example-(?:hotel|group)/u)
    const afterRestore = (await readFile(join(root, 'network.jsonl'), 'utf8')).trim().split('\n')
    assert.equal(afterRestore.length, external.length, 'reading saved authorization must not start another vendor login')
  } finally {
    if (app?.child.exitCode === null) {
      app.child.kill()
      await once(app.child, 'exit')
    }
    await rm(root, { recursive: true, force: true })
  }
})

test('a single-store phone link repairs and reads PMS without console login or configuration changes', { timeout: 25_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'golden-swan-mobile-api-'))
  let app
  try {
    await write(root, 'simulation-hotels.json', [{ ...hotel(targetId, '017', '金天鹅'), pmsChangedAt: '2026-12-01T00:00:00.000Z' }, hotel(unknownId, '018', '示例未适配厂家')])
    await write(root, 'report-sources.json', { [targetId]: reports, [unknownId]: [] })
    await write(root, 'pms-login-secrets.json', {
      [targetId]: encryptCookie(JSON.stringify(credentials), secretKey, `pms-login:${targetId}`),
    })
    app = await start(root)
    const issue = { action: 'ISSUE_MOBILE_LINK', reasonCode: 'ISSUE_GOLDEN_SWAN_MOBILE_REPAIR' }
    const mobile = async (suffix, token, body, origin) => {
      const response = await fetch(`${app.origin}/api/v1/golden-swan-repair${suffix}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { ...(token ? { Authorization: `Repair ${token}` } : {}),
          ...(origin ? { Origin: origin } : {}), 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: response.status, body: await response.json(), headers: response.headers }
    }
    const html = await fetch(`${app.origin}/api/v1/golden-swan-repair`)
    assert.equal(html.status, 200)
    assert.match(html.headers.get('content-security-policy'), /img-src 'self' data:/u)
    assert.match(html.headers.get('cache-control'), /no-store/u)
    assert.equal((await mobile('/status')).status, 404)
    const issued = await storeRequest(app, loginPath, issue)
    assert.equal(issued.status, 200)
    assert.match(issued.body.data.path, /^\/api\/v1\/ota-console\/golden-swan-repair#[A-Za-z0-9_-]{43}$/u)
    const token = issued.body.data.path.split('#')[1]
    assert.equal((await mobile('/status', token)).body.data.state, 'IDLE')
    assert.equal((await mobile('/prepare', token, { hotelId: unknownId })).status, 400)
    assert.equal((await mobile('/prepare', token, {}, 'https://untrusted.example')).status, 403)
    const waiting = await mobile('/prepare', token, {})
    assert.equal(waiting.body.data.state, 'WAITING_FOR_CAPTCHA')
    assert.match(waiting.body.data.captchaImage, /^data:image\/png;base64,/u)
    assert.doesNotMatch(JSON.stringify(waiting.body), /example-native|example-(?:hotel|group)|synthetic-tenant/u)
    assert.equal((await mobile('/submit', token, { challengeId: 'wrong', captcha: 'A1b2' })).status, 400)
    const complete = await mobile('/submit', token, { challengeId: waiting.body.data.challengeId, captcha: 'A1b2' })
    assert.equal(complete.status, 200, JSON.stringify(complete.body))
    assert.equal(complete.body.data.state, 'COMPLETE')
    assert.equal(complete.body.data.collection.status, 'SUCCEEDED')
    assert.equal(complete.body.data.collection.successfulSourceCount, 7)
    assert.equal(complete.body.data.captchaImage, null)
    assert.equal((await mobile('/submit', token, { challengeId: waiting.body.data.challengeId, captcha: 'A1b2' })).status, 400)
    assert.equal((await mobile('/status', token)).body.data.state, 'COMPLETE')
    const directory = await read(root, 'simulation-hotels.json')
    assert.equal(directory.find(h => h.hotelId === targetId).collectionEnabled, false)
    assert.equal(directory.find(h => h.hotelId === targetId).messageEnabled, false)
    const [snapshot] = (await read(root, 'live-report-snapshots.json'))[targetId]
    assert.equal(snapshot.completeness, 'COMPLETE')
    const secretRecords = await read(root, 'report-source-cookie-secrets.json')
    assert.deepEqual(Object.keys(secretRecords), [targetId])
    const replacement = await storeRequest(app, loginPath, issue)
    assert.equal((await mobile('/status', token)).status, 404)
    const nextToken = replacement.body.data.path.split('#')[1]
    await storeRequest(app, '/pms-login-config', { reasonCode: 'UPDATE_PMS_LOGIN_CREDENTIALS',
      credentialUpdate: { action: 'REPLACE', authMode: 'PASSWORD', ...credentials, password: 'example-changed-password' },
    })
    assert.equal((await mobile('/status', nextToken)).status, 404)
    assert.equal((await storeRequest(app, loginPath, issue, app.token, unknownId)).status, 400)
    const network = (await readFile(join(root, 'network.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    assert.equal(network.length, 12)
    assert.ok(network.every(call => call.gateway))
    const oldLink = await storeRequest(app, loginPath, issue)
    assert.equal(oldLink.status, 200)
    const oldToken = oldLink.body.data.path.split('#')[1]
    assert.equal((await mobile('/status', oldToken)).status, 200)
    const version = (await storeRequest(app, '/pms-system')).body.data.rowVersion
    const deletion = await storeRequest(app, '/lifecycle/delete', { expectedRowVersion: version,
      confirmHotelCode: '017', confirmDelete: true, reasonCode: 'DELETE_HOTEL_FROM_CONSOLE' })
    assert.equal(deletion.status, 200, JSON.stringify(deletion.body))
    assert.equal((await mobile('/status', oldToken)).status, 404)
    assert.equal((await mobile('/prepare', oldToken, {})).status, 404)
    assert.equal((await storeRequest(app, loginPath, issue)).status, 404)
    assert.equal((await readFile(join(root, 'network.jsonl'), 'utf8')).trim().split('\n').length, network.length)
  } finally {
    if (app?.child.exitCode === null) { app.child.kill(); await once(app.child, 'exit') }
    await rm(root, { recursive: true, force: true })
  }
})
