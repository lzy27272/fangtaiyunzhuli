import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { encryptCookie } from '../../../tools/uat/report-source-cookie-crypto.mjs'
import { fingerprintWeComWebhook } from '../../../tools/uat/wecom/src/wecom-group-robot.mjs'
import { forecastFixtureSources, forecastFixtureCookie } from './fixtures/bieyanghong-forecast-provider.mjs'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const tenantId = '10000000-0000-4000-8000-000000000001'
const hotelId = '20000000-0000-4000-8000-000000000009'
const otherId = '20000000-0000-4000-8000-000000000010'
const key = Buffer.alloc(32, 23).toString('base64url')
const json = (root, file, value) => writeFile(join(root, file), JSON.stringify(value), 'utf8')
const read = async (root, file) => JSON.parse(await readFile(join(root, file), 'utf8'))
const requests = async root => { try { return (await readFile(join(root, 'provider-spy.jsonl'), 'utf8')).split('\n').filter(Boolean).map(JSON.parse) } catch (error) { if (error.code === 'ENOENT') return []; throw error } }
async function seed(root) {
  await json(root, 'simulation-hotels.json', [hotelId, otherId].map((id, index) => ({ tenantId, hotelId: id,
    tenantCode: '001', tenantName: 'Synthetic tenant', hotelCode: index ? '010' : '009', hotelName: `Synthetic ${index}`,
    pmsSystemCode: 'MEITUAN_BIEYANGHONG', pmsSystemName: '美团别样红 PMS', timezone: 'Asia/Shanghai',
    ownershipType: 'DIRECT', lifecycleStatus: 'PILOT', collectionEnabled: true, messageEnabled: false,
    rowVersion: 3, configuredMockConnectors: 2, simulationOnly: true,
    ...(index ? {} : { pmsChangedAt: '2026-10-22T00:00:00.000Z' }) })))
  await json(root, 'report-sources.json', Object.fromEntries([hotelId, otherId].map(id => [id, forecastFixtureSources()])))
  await json(root, 'report-source-cookie-secrets.json', Object.fromEntries([hotelId, otherId].map((id, index) => [id,
    Object.fromEntries(forecastFixtureSources().map(source => [source.sourceId,
      encryptCookie(forecastFixtureCookie(index ? '9010' : '9009'), key, `${id}:${source.sourceId}`)]))])))
  await json(root, 'fixture-state.json', {})
}
async function start(root) {
  const socket = createServer()
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))
  const { port } = socket.address()
  await new Promise(resolve => socket.close(resolve))
  const child = spawn(process.execPath, ['--import', new URL('./fixtures/bieyanghong-forecast-provider.mjs', import.meta.url).href,
    join(repo, 'tools/uat/ota-standalone-review-api.mjs')], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, OTA_REVIEW_API_PORT: String(port), OTA_REVIEW_DATA_PATH: join(root, 'report-sources.json'),
      OTA_REVIEW_COOKIE_SECRETS_PATH: join(root, 'report-source-cookie-secrets.json'), OTA_REVIEW_SECRET_KEY: key,
      OTA_REVIEW_PSEUDONYM_SECRET_KEY: Buffer.alloc(32, 24).toString('base64url'),
      OTA_REVIEW_USERNAME: 'forecast-test', OTA_REVIEW_PASSWORD: 'example-Forecast-Test-Password-42',
      OTA_REVIEW_ACCESS_TOKEN: 'example-forecast-bootstrap', OTA_REVIEW_AUTH_STATE_PATH: join(root, 'auth.json'),
      OTA_REVIEW_AUTH_REFRESH_STATE_PATH: join(root, 'auth-sessions.json'), OTA_REVIEW_SECURITY_AUDIT_PATH: join(root, 'audit.jsonl'),
      OTA_ANALYTICS_RETENTION_ENABLED: 'false', OTA_REVIEW_AUTO_COLLECTION_ENABLED: 'false',
      OTA_REVIEW_TRUSTED_DEVICE_ENABLED: 'false', OTA_REVIEW_YILIAN_ASSISTED_REAUTH_ENABLED: 'false',
      OTA_REVIEW_LUOPAN_ASSISTED_REAUTH_ENABLED: 'false', OTA_REVIEW_BIEYANGHONG_ASSISTED_REAUTH_ENABLED: 'false',
      FORECAST_SETUP_TEST_STATE_PATH: join(root, 'fixture-state.json'), FORECAST_SETUP_TEST_SPY_PATH: join(root, 'provider-spy.jsonl') } })
  let errors = ''
  child.stderr.on('data', chunk => { errors += chunk })
  child.stdout.resume()
  const origin = `http://127.0.0.1:${port}`
  for (let index = 0; index < 100; index += 1) {
    if (child.exitCode !== null) throw new Error(`EXAMPLE_API_START_FAILED:${errors}`)
    try {
      if ((await fetch(`${origin}/health`)).ok) {
        const response = await fetch(`${origin}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'forecast-test', password: 'example-Forecast-Test-Password-42' }) })
        assert.equal(response.status, 200)
        return { child, origin, token: (await response.json()).accessToken,
          scoped: `${origin}/api/v1/ota/tenants/${tenantId}/hotels/${hotelId}` }
      }
    } catch (error) { if (error instanceof assert.AssertionError) throw error }
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  child.kill(); throw new Error('EXAMPLE_API_START_TIMEOUT')
}
async function stop(app) { if (app?.child.exitCode === null) { app.child.kill(); await once(app.child, 'exit') } }
async function call(app, suffix, body, token = app.token) {
  const response = await fetch(`${app.scoped}${suffix}`, { method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { status: response.status, body: await response.json() }
}

const bindingFor = async app => (await call(app, '/pms-cookie-validation')).body.data
const confirmation = binding => ({ reasonCode: 'VERIFY_BIEYANGHONG_FORECAST',
  expectedRowVersion: binding.hotelRowVersion, expectedSourcesSignature: binding.forecastSetup.sourcesSignature })

test('directly-created 020 validates its own authorization then enables its forecast on the first normal read', { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'forecast-new-store-'))
  let app
  try {
    await seed(root)
    app = await start(root)
    // An existing working donor must not donate its room IDs, credentials or enabled flag.
    assert.equal((await call(app, '/live-collection-runs', {})).body.data.sourceCount, 4)
    const donor = (await read(root, 'report-sources.json'))[hotelId]
    const create = await call({ ...app, scoped: app.origin }, '/api/v1/ota/simulation/hotels', {
      hotelCode: '020', hotelDisplayName: 'New store', pmsSystemCode: 'MEITUAN_BIEYANGHONG',
      timezone: 'Asia/Shanghai', reasonCode: 'CREATE_SPRINT1_SIMULATION_HOTEL',
    })
    assert.equal(create.status, 201, JSON.stringify(create.body))
    const id = create.body.data.resourceId
    const store = { ...app, scoped: app.scoped.replace(hotelId, id) }
    const initial = await bindingFor(store)
    assert.equal(initial.status, 'NOT_BOUND')
    const entries = (await call(store, '/report-sources')).body.data
    assert.equal(entries.length, 4)
    assert.ok(entries.every(entry => !entry.cookieConfigured && !entry.requestPayloadJson))
    assert.equal(entries[3].enabled, false)
    const auth = await call(store, '/pms-cookie-validation', { reasonCode: 'VALIDATE_AND_UPDATE_PMS_COOKIE',
      cookieHeader: forecastFixtureCookie('9020'), initialStoreBinding: { expectedRowVersion: initial.hotelRowVersion,
        confirmStoreIdentity: true, independentExpectedPmsHotelId: '9020' } })
    assert.equal(auth.status, 200, JSON.stringify(auth.body))
    assert.equal(auth.body.data.successfulSourceCount, 3)
    const pending = await bindingFor(store)
    assert.equal(pending.forecastSetup.status, 'PENDING')
    assert.equal(pending.forecastSetup.successfulSourceCount, null)
    assert.equal((await call(store, '/monitor')).body.data.bieyanghongReports, undefined)
    const result = await call(store, '/live-collection-runs', { reasonCode: 'MANUAL_LIVE_COLLECTION' })
    assert.equal(result.status, 200, JSON.stringify(result.body))
    assert.equal(result.body.data.forecastSetup.status, 'CONFIGURED')
    assert.deepEqual(result.body.data.monitor.bieyanghongReports, { sourceCount: 4, successfulSourceCount: 4 })
    assert.equal(result.body.data.outboundDeliveryAttempted, false)
    const verified = await bindingFor(store)
    assert.equal(verified.expectedPmsHotelId, '9020')
    assert.equal(verified.forecastSetup.status, 'CONFIGURED')
    assert.equal(verified.forecastSetup.canVerify, false)
    assert.deepEqual(verified.forecastSetup.successfulSourceIds, entries.map(source => source.sourceId))
    assert.deepEqual((await read(root, 'report-sources.json'))[hotelId], donor)
    assert.equal((await read(root, 'report-sources.json'))[id].length, 4)
    await stop(app)
    app = await start(root)
    const restored = await bindingFor({ ...app, scoped: app.scoped.replace(hotelId, id) })
    assert.deepEqual(restored.forecastSetup, verified.forecastSetup)
  } finally { await stop(app); await rm(root, { recursive: true, force: true }) }
})

test('existing direct preset reports 3/4 after failed matching and retries with a versioned PMS-only action', { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'forecast-existing-store-'))
  let app
  try {
    await seed(root)
    await json(root, 'fixture-state.json', { variant: 'PAGED' })
    app = await start(root)
    app.scoped = app.scoped.replace(hotelId, otherId)
    const partial = await call(app, '/live-collection-runs', {})
    assert.equal(partial.status, 200)
    assert.equal(partial.body.data.sourceCount, 3, 'three enabled reports remain available')
    const counts = { sourceCount: 4, successfulSourceCount: 3 }
    assert.deepEqual(partial.body.data.monitor.bieyanghongReports, counts)
    assert.deepEqual((await call(app, '/monitor')).body.data.bieyanghongReports, counts)
    const failed = await bindingFor(app)
    assert.equal(failed.forecastSetup.status, 'NOT_READY')
    assert.equal(failed.forecastSetup.canVerify, true)
    assert.equal(failed.forecastSetup.reasonCode, 'PMS_FORECAST_SETUP_CATALOG_INCOMPLETE')
    assert.deepEqual(failed.forecastSetup.successfulSourceIds, forecastFixtureSources().slice(0, 3).map(item => item.sourceId))
    assert.equal(failed.forecastSetup.successfulSourceCount, 3)
    assert.equal(failed.forecastSetup.sourceCount, 4)
    await stop(app)
    app = await start(root)
    app.scoped = app.scoped.replace(hotelId, otherId)
    assert.deepEqual((await bindingFor(app)).forecastSetup, failed.forecastSetup)
    const command = confirmation(failed)
    const before = (await requests(root)).length
    for (const wrong of [{ expectedRowVersion: 42 }, { expectedSourcesSignature: 'stale' }]) {
      const stale = await call(app, '/live-collection-runs', { ...command, ...wrong })
      assert.equal(stale.status, 409)
      assert.equal(stale.body.code, 'PMS_FORECAST_SETUP_VERSION_CONFLICT')
    }
    assert.equal((await requests(root)).length, before)
    await json(root, 'fixture-state.json', { delayMs: 350 })
    const retry = call(app, '/live-collection-runs', command)
    for (let index = 0; index < 100 && (await requests(root)).length === before; index += 1) await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal((await call(app, '/live-collection-runs', command)).body.code, 'PMS_FORECAST_SETUP_BUSY')
    const result = await retry
    assert.equal(result.status, 200)
    assert.equal(result.body.data.forecastSetup.status, 'CONFIGURED')
    assert.deepEqual(result.body.data.otaRefreshes, [])
    assert.equal(result.body.data.outboundDeliveryAttempted, false)
    assert.equal((await bindingFor(app)).forecastSetup.successfulSourceCount, 4)
    assert.deepEqual((await call(app, '/monitor')).body.data.bieyanghongReports, { sourceCount: 4, successfulSourceCount: 4 })
    const latest = (await read(root, 'live-report-snapshots.json'))[otherId].at(-1)
    assert.equal(latest.forecastVerificationOnly, true)
    assert.equal((await call(app, '/live-collection-runs', command)).status, 409)
    assert.equal((await requests(root)).filter(row => row.path.endsWith('/roomType/search')).length, 2)
    assert.ok((await requests(root)).every(row => row.path.startsWith('/hotelpms/')))
  } finally { await stop(app); await rm(root, { recursive: true, force: true }) }
})

test('a disabled blank edited preset needs confirmation, a custom preset cannot be overwritten even explicitly', { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'forecast-manual-presets-'))
  let app
  try {
    await seed(root)
    const sources = await read(root, 'report-sources.json')
    sources[hotelId][3].rowVersion = 3
    sources[otherId][3].requestPayloadJson = '{"roomTypes":[]}'
    await json(root, 'report-sources.json', sources)
    app = await start(root)
    const custom = { ...app, scoped: app.scoped.replace(hotelId, otherId) }
    const blocked = await bindingFor(custom)
    assert.equal(blocked.forecastSetup.canVerify, false)
    assert.equal(blocked.forecastSetup.status, 'PAUSED')
    const rejected = await call(custom, '/live-collection-runs', confirmation(blocked))
    assert.equal(rejected.body.code, 'PMS_FORECAST_SETUP_NOT_ELIGIBLE')
    assert.equal((await requests(root)).length, 0)
    const regular = await call(app, '/live-collection-runs', {})
    assert.equal(regular.body.data.forecastSetup, undefined)
    assert.equal((await requests(root)).some(row => row.path.endsWith('/roomType/search')), false)
    const waiting = await bindingFor(app)
    assert.equal(waiting.forecastSetup.status, 'CONFIRMATION_REQUIRED')
    assert.equal(waiting.forecastSetup.canVerify, true)
    assert.equal((await call(app, '/live-collection-runs', confirmation(waiting))).body.data.forecastSetup.status, 'CONFIGURED')
    const saved = await read(root, 'report-sources.json')
    assert.deepEqual(saved[otherId], sources[otherId])
    assert.deepEqual(saved[hotelId].slice(0, 3), sources[hotelId].slice(0, 3))
    assert.equal(saved[hotelId][3].rowVersion, 4)
    const reset = forecastFixtureSources().map(item => ({ ...item, rowVersion: 0, cookieUpdate: { action: 'KEEP' } }))
    assert.equal((await call(app, '/report-sources', { sources: reset, reasonCode: 'ADMIN_RESET_PRESET' })).status, 200)
    assert.equal((await bindingFor(app)).forecastSetup.status, 'CONFIRMATION_REQUIRED')
    assert.equal((await bindingFor(app)).forecastSetup.successfulSourceCount, null)
  } finally { await stop(app); await rm(root, { recursive: true, force: true }) }
})

test('mixed authorizations never reach the provider, expired sessions and unversioned presets cannot enable reports', { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'forecast-identity-'))
  let app
  try {
    await seed(root)
    const sources = await read(root, 'report-sources.json')
    delete sources[otherId][3].rowVersion
    await json(root, 'report-sources.json', sources)
    const encrypted = await read(root, 'report-source-cookie-secrets.json')
    const id = sources[hotelId][0].sourceId
    encrypted[hotelId][id] = encryptCookie(forecastFixtureCookie('9010'), key, `${hotelId}:${id}`)
    await json(root, 'report-source-cookie-secrets.json', encrypted)
    app = await start(root)
    assert.equal((await bindingFor(app)).status, 'CONFLICT')
    assert.equal((await call(app, '/live-collection-runs', {})).body.code, 'BIEYANGHONG_STORE_SCOPE_INVALID')
    assert.equal((await requests(root)).length, 0)
    const legacy = { ...app, scoped: app.scoped.replace(hotelId, otherId) }
    const binding = await bindingFor(legacy)
    assert.equal(binding.forecastSetup.status, 'CONFIRMATION_REQUIRED')
    await json(root, 'fixture-state.json', { variant: 'EXPIRED' })
    const expired = await call(legacy, '/live-collection-runs', confirmation(binding))
    assert.equal(expired.body.code, 'PMS_SESSION_REAUTH_REQUIRED')
    assert.deepEqual(await read(root, 'report-sources.json'), sources)
    await assert.rejects(readFile(join(root, 'live-report-snapshots.json')), { code: 'ENOENT' })
  } finally { await stop(app); await rm(root, { recursive: true, force: true }) }
})

test('authenticated normal collection atomically fills only the current switched-store preset, preserving Cookie and other stores', { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'forecast-setup-api-'))
  let app
  try {
    await seed(root)
    const cookieBefore = await readFile(join(root, 'report-source-cookie-secrets.json'), 'utf8')
    const otherBefore = (await read(root, 'report-sources.json'))[otherId]
    app = await start(root)
    const denied = await fetch(`${app.scoped}/live-collection-runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    assert.equal(denied.status, 401)
    assert.equal((await fetch(`${app.origin}/api/v1/auth/accounts`, { method: 'POST',
      headers: { Authorization: `Bearer ${app.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'forecast-operator', displayName: 'Synthetic operator',
        password: 'example-Forecast-Operator-Password-42', roles: ['OTA_OPERATION_MANAGER'], hotelIds: [hotelId] }) })).status, 201)
    const operatorLogin = await fetch(`${app.origin}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'forecast-operator', password: 'example-Forecast-Operator-Password-42' }) })
    const operator = (await operatorLogin.json()).accessToken
    assert.equal((await call(app, '/live-collection-runs', {}, operator)).status, 403)
    assert.equal((await call(app, '/live-collection-runs', confirmation(await bindingFor(app)), operator)).status, 403)
    assert.equal((await requests(root)).length, 0, 'authorization failures cannot access provider data')
    const result = await call(app, '/live-collection-runs', {})
    assert.equal(result.status, 200, JSON.stringify(result.body))
    assert.equal(result.body.data.status, 'SUCCEEDED')
    assert.equal(result.body.data.sourceCount, 4)
    assert.deepEqual(result.body.data.forecastSetup, { status: 'CONFIGURED', roomTypeCount: 4, physicalRoomCount: 71, verifiedFutureDays: 14 })
    const store = await read(root, 'report-sources.json')
    assert.equal(store[hotelId][3].enabled, true)
    assert.deepEqual(JSON.parse(store[hotelId][3].requestPayloadJson).roomTypes.map(room => room.id), ['DCF', 'SCF', 'TF', 'QZPCF'])
    assert.deepEqual(store[otherId], otherBefore)
    assert.equal(await readFile(join(root, 'report-source-cookie-secrets.json'), 'utf8'), cookieBefore)
    const snapshot = (await read(root, 'live-report-snapshots.json'))[hotelId].at(-1)
    assert.equal(snapshot.roomForecast.length, 4)
    assert.equal(snapshot.futureDaily.length, 29)
    assert.equal(snapshot.overview.roomFee, 1000, 'forecast does not replace business-overview revenue')
    assert.equal((await call(app, '/live-collection-runs', {})).body.data.forecastSetup, undefined)
    assert.equal((await requests(root)).filter(request => request.path.endsWith('/property/roomType/search')).length, 1)
    assert.ok((await requests(root)).every(request => request.path.startsWith('/hotelpms/')), 'no outbound delivery is attempted')
    await stop(app)
    app = await start(root)
    assert.equal((await call(app, '/report-sources')).body.data[3].enabled, true)
  } finally { await stop(app); await rm(root, { recursive: true, force: true }) }
})

test('isolated non-publishing test collection never discovers or persists forecast configuration', { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'forecast-setup-api-isolated-'))
  let app
  try {
    await seed(root)
    const webhook = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=example-not-a-real-forecast-webhook'
    const endpointSha256 = fingerprintWeComWebhook(webhook)
    await json(root, 'wecom-configs.json', { [hotelId]: { enabled: false, broadcastIntervalHours: 0, endpointSha256 } })
    await json(root, 'wecom-webhook-secrets.json', { [hotelId]: encryptCookie(webhook, key, `wecom-webhook:${hotelId}`) })
    const configBefore = await readFile(join(root, 'report-sources.json'), 'utf8')
    const cookieBefore = await readFile(join(root, 'report-source-cookie-secrets.json'), 'utf8')
    app = await start(root)
    const result = await call(app, '/wecom-test-suite-deliveries', { reasonCode: 'SEND_WECOM_UAT_TEST_SUITE',
      confirmRealWeComSend: true, expectedEndpointSha256: endpointSha256 })
    assert.equal(result.status, 200, JSON.stringify(result.body))
    assert.equal(result.body.data.collectionRun.sourceCount, 3)
    assert.equal(result.body.data.collectionRun.forecastSetup, undefined)
    assert.equal((await requests(root)).filter(request => request.path.endsWith('/property/roomType/search')).length, 0)
    assert.equal(await readFile(join(root, 'report-sources.json'), 'utf8'), configBefore)
    assert.equal(await readFile(join(root, 'report-source-cookie-secrets.json'), 'utf8'), cookieBefore)
    await assert.rejects(readFile(join(root, 'live-report-snapshots.json')), { code: 'ENOENT' })
  } finally { await stop(app); await rm(root, { recursive: true, force: true }) }
})

test('invalid forecast and persistence errors retain three-source service and explicitly report NOT_READY', { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'forecast-setup-api-failure-'))
  let app
  try {
    await seed(root)
    const configBefore = await readFile(join(root, 'report-sources.json'), 'utf8')
    app = await start(root)
    for (const variant of ['FALSE_ZERO', 'MISSING_LATE_DAY', 'NULL_ORDER']) {
      await json(root, 'fixture-state.json', { variant })
      const result = await call(app, '/live-collection-runs', {})
      assert.equal(result.status, 200)
      assert.equal(result.body.data.status, 'SUCCEEDED')
      assert.equal(result.body.data.sourceCount, 3)
      assert.equal(result.body.data.forecastSetup.status, 'NOT_READY')
      assert.equal(result.body.data.forecastSetup.reasonCode, 'PMS_FORECAST_SETUP_FORECAST_INCOMPLETE')
      assert.equal(await readFile(join(root, 'report-sources.json'), 'utf8'), configBefore)
    }
    await json(root, 'fixture-state.json', {})
    const path = join(root, 'report-sources.json')
    await rename(path, `${path}.saved`); await mkdir(path)
    const failed = await call(app, '/live-collection-runs', {})
    assert.equal(failed.status, 200)
    assert.equal(failed.body.data.sourceCount, 3)
    assert.equal(failed.body.data.forecastSetup.reasonCode, 'PMS_FORECAST_SETUP_PERSIST_FAILED')
    assert.equal((await call(app, '/report-sources')).body.data[3].enabled, false, 'memory must roll back to the original source array')
    await rm(path, { recursive: true }); await rename(`${path}.saved`, path)
    assert.equal(await readFile(path, 'utf8'), configBefore)
  } finally { await stop(app); await rm(root, { recursive: true, force: true }) }
})

test('source configuration changes during shadow validation are never overwritten or published', { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'forecast-setup-api-race-'))
  let app
  try {
    await seed(root)
    await json(root, 'fixture-state.json', { delayMs: 400 })
    app = await start(root)
    const collection = call(app, '/live-collection-runs', {})
    for (let index = 0; index < 100 && !(await requests(root)).length; index += 1) await new Promise(resolve => setTimeout(resolve, 10))
    const current = (await call(app, '/report-sources')).body.data
    const changed = current.map((source, index) => ({ ...source, displayName: index ? source.displayName : 'Updated by administrator', cookieUpdate: { action: 'KEEP' } }))
    assert.equal((await call(app, '/report-sources', { sources: changed, reasonCode: 'UPDATE_COLLECTION_CONFIGURATION' })).status, 200)
    const stale = await collection
    assert.equal(stale.status, 400)
    assert.equal(stale.body.code, 'REPORT_SOURCE_CHANGED_DURING_VALIDATION')
    const persisted = (await read(root, 'report-sources.json'))[hotelId]
    assert.equal(persisted[0].displayName, 'Updated by administrator')
    assert.equal(persisted[3].enabled, false)
    await assert.rejects(readFile(join(root, 'live-report-snapshots.json')), { code: 'ENOENT' })
  } finally { await stop(app); await rm(root, { recursive: true, force: true }) }
})

test('Cookie validation racing with discovery prevents a stale shadow from committing or publishing', { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'forecast-setup-api-cookie-race-'))
  let app
  try {
    await seed(root)
    await json(root, 'fixture-state.json', { delayMs: 400 })
    app = await start(root)
    const collection = call(app, '/live-collection-runs', {})
    for (let index = 0; index < 100 && !(await requests(root)).length; index += 1) await new Promise(resolve => setTimeout(resolve, 10))
    assert.equal((await call(app, '/pms-cookie-validation', { reasonCode: 'VALIDATE_AND_UPDATE_PMS_COOKIE',
      cookieHeader: forecastFixtureCookie() })).status, 200)
    const stale = await collection
    assert.equal(stale.status, 400)
    assert.equal(stale.body.code, 'PMS_COOKIE_CHANGED_DURING_VALIDATION')
    assert.equal((await read(root, 'report-sources.json'))[hotelId][3].enabled, false)
    await assert.rejects(readFile(join(root, 'live-report-snapshots.json')), { code: 'ENOENT' })
  } finally { await stop(app); await rm(root, { recursive: true, force: true }) }
})
