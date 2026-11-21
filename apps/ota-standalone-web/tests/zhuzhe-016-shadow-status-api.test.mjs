import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { writeZhuzhe016ShadowStatus } from '../../../tools/uat/zhuzhe-016-shadow-status.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const api = join(root, 'tools/uat/ota-standalone-review-api.mjs')
const tenantId = '10000000-0000-4000-8000-000000000001'
const hotelId = '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8'
const otherHotelId = '20000000-0000-4000-8000-000000000017'
const hotel = (id, code, name) => ({
  tenantId, hotelId: id, tenantCode: '001', tenantName: 'Synthetic tenant',
  hotelCode: code, hotelName: `Synthetic hotel ${code}`,
  ownershipType: 'DIRECT', lifecycleStatus: 'PILOT',
  pmsSystemCode: 'OTHER', pmsSystemName: name,
  timezone: 'Asia/Shanghai', collectionEnabled: false,
  messageEnabled: false, rowVersion: 1, simulationOnly: true,
})

async function freePort() {
  const listener = createServer()
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve))
  const port = listener.address().port
  await new Promise(resolve => listener.close(resolve))
  return port
}
async function start(dataRoot) {
  const port = await freePort()
  const origin = `http://127.0.0.1:${port}`
  const child = spawn(process.execPath, [api], {
    cwd: root,
    env: {
      ...process.env,
      OTA_REVIEW_API_PORT: String(port),
      OTA_REVIEW_USERNAME: 'shadow-admin',
      OTA_REVIEW_PASSWORD: 'example-Shadow-Admin-Password-42',
      OTA_REVIEW_ACCESS_TOKEN: 'shadow-admin-bootstrap-token',
      OTA_REVIEW_DATA_PATH: join(dataRoot, 'report-sources.json'),
      OTA_REVIEW_COOKIE_SECRETS_PATH: join(dataRoot, 'report-source-cookie-secrets.json'),
      OTA_REVIEW_SECRET_KEY: Buffer.alloc(32, 31).toString('base64url'),
      OTA_REVIEW_PSEUDONYM_SECRET_KEY: Buffer.alloc(32, 32).toString('base64url'),
      OTA_REVIEW_AUTH_STATE_PATH: join(dataRoot, 'review-auth-state.json'),
      OTA_REVIEW_AUTH_REFRESH_STATE_PATH: join(dataRoot, 'review-auth-sessions.json'),
      OTA_REVIEW_SECURITY_AUDIT_PATH: join(dataRoot, 'security-audit.jsonl'),
      OTA_REVIEW_AUTO_COLLECTION_ENABLED: 'false',
      OTA_ANALYTICS_RETENTION_ENABLED: 'false',
      OTA_REVIEW_YILIAN_ASSISTED_REAUTH_ENABLED: 'false',
      OTA_REVIEW_LUOPAN_ASSISTED_REAUTH_ENABLED: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let errors = ''
  child.stdout.resume()
  child.stderr.on('data', chunk => { errors += chunk })
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`API_EXITED:${errors}`)
    try {
      if ((await fetch(`${origin}/health`)).ok) {
        const login = await fetch(`${origin}/api/v1/auth/login`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'shadow-admin', password: 'example-Shadow-Admin-Password-42' }),
        })
        assert.equal(login.status, 200)
        return { origin, child, token: (await login.json()).accessToken }
      }
    } catch (error) { if (error instanceof assert.AssertionError) throw error }
    await new Promise(resolve => setTimeout(resolve, 40))
  }
  child.kill()
  throw new Error(`API_START_TIMEOUT:${errors}`)
}
const path = (app, tenant, hotel, suffix = 'zhuzhe-shadow-status') =>
  `${app.origin}/api/v1/ota/tenants/${tenant}/hotels/${hotel}/${suffix}`
const requestPath = (app, tenant, hotel) => `${app.origin}/api/v1/ota/tenants/${tenant}/hotels/${hotel}/zhuzhe-shadow-requests`
async function get(app, tenant, hotel, token = app.token, suffix) {
  const response = await fetch(path(app, tenant, hotel, suffix), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  return { status: response.status, body: await response.json() }
}
async function post(app, tenant, hotel, token = app.token, body = {
  reasonCode: 'MANUAL_ZHUZHE_SHADOW_REFRESH',
}) {
  const response = await fetch(requestPath(app, tenant, hotel), {
    method: 'POST', headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

test('016 shadow data is admin-only and cannot cross hotel or tenant', { timeout: 20_000 }, async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'zhuzhe-shadow-api-'))
  let app
  try {
    await writeFile(join(dataRoot, 'simulation-hotels.json'), JSON.stringify([
      hotel(hotelId, '016', '住哲（旅智云）'),
      hotel(otherHotelId, '017', 'Other PMS'),
    ]))
    await writeFile(join(dataRoot, 'report-sources.json'), '{}')
    const now = new Date()
    const businessDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai',
      year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
    const liveMetrics = {
      estimatedRoomRevenue: '1265.12', estimatedRoomNights: '12.5',
      occupancyRate: '30.49', avgDailyRate: '101.21', revpar: '30.86',
    }
    const shadowStatusPath = join(dataRoot, 'zhuzhe-016-shadow-status.json')
    const shadowStatus = {
      schemaVersion: 1, tenantId, hotelId, hotelCode: '016', vendorHotelCode: '8061028',
      updatedAt: now.toISOString(),
      roomstate: {
        tenantId, hotelId, hotelCode: '016', vendorHotelCode: '8061028',
        state: 'SHADOW_ROOMSTATE_ONLY', observedAt: now.toISOString(),
        reportDate: businessDate,
        roomTypeCount: 7, physicalRooms: 41, sellableRooms: 14, occupiedRooms: 27,
        guestName: 'must-not-leak',
      },
      liveKpi: {
        tenantId, hotelId, hotelCode: '016', vendorHotelCode: '8061028',
        state: 'SHADOW_LIVE_KPI', observedAt: now.toISOString(), businessDate,
        metrics: { ...liveMetrics, dataList: [{ guestName: 'must-not-leak' }] },
      },
    }
    writeZhuzhe016ShadowStatus(shadowStatusPath, shadowStatus, now)
    app = await start(dataRoot)
    const current = await get(app, tenantId, hotelId)
    assert.equal(current.status, 200, JSON.stringify(current.body))
    assert.equal(current.body.data.state, 'SHADOW_ONLY')
    assert.equal(current.body.data.roomstate.sellableRooms, 14)
    assert.equal(current.body.data.liveKpi.businessDate, businessDate)
    assert.deepEqual(current.body.data.liveKpi.metrics, liveMetrics)
    assert.equal(current.body.data.request, null)
    assert.doesNotMatch(JSON.stringify(current.body), /must-not-leak/u)
    assert.equal((await get(app, tenantId, otherHotelId)).status, 404)
    assert.equal((await get(app, '10000000-0000-4000-8000-000000000099', hotelId)).status, 404)
    assert.equal((await get(app, tenantId, hotelId, '')).status, 401)
    const created = await fetch(`${app.origin}/api/v1/auth/accounts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${app.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'shadow-operator', displayName: 'Synthetic operator',
        password: 'example-Shadow-Operator-Password-42', roles: ['OTA_OPERATION_MANAGER'],
        hotelIds: [hotelId] }),
    })
    assert.equal(created.status, 201)
    const login = await fetch(`${app.origin}/api/v1/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'shadow-operator', password: 'example-Shadow-Operator-Password-42' }),
    })
    assert.equal(login.status, 200)
    const token = (await login.json()).accessToken
    assert.equal((await get(app, tenantId, hotelId, token)).status, 403)
    const monitor = await get(app, tenantId, hotelId, token, 'monitor')
    assert.equal(monitor.status, 200)
    assert.notEqual(monitor.body.data.completeness, 'COMPLETE')
    assert.deepEqual(monitor.body.data.pmsReadOnlyHealth, {
      state: 'READY', observedAt: now.toISOString(), businessDate, failureAt: null,
    })
    assert.doesNotMatch(JSON.stringify(monitor.body), /1265\.12|101\.21|must-not-leak/u)
    assert.deepEqual((await get(app, tenantId, hotelId, token, 'incidents')).body.data, [])
    const otherMonitor = await get(app, tenantId, otherHotelId, app.token, 'monitor')
    assert.equal(otherMonitor.body.data.pmsReadOnlyHealth, undefined)
    const otherIncidents = await get(app, tenantId, otherHotelId, app.token, 'incidents')
    assert.equal(otherIncidents.body.data[0].type, 'PMS_REPAIR_REQUIRED')
    assert.equal((await get(app, tenantId, otherHotelId, token, 'monitor')).status, 404)
    assert.equal((await post(app, tenantId, hotelId, token)).status, 403)
    assert.equal((await post(app, tenantId, hotelId, '')).status, 401)
    assert.equal((await post(app, tenantId, otherHotelId)).status, 404)
    assert.equal((await post(app, tenantId, hotelId, app.token, { reasonCode: 'INVALID' })).status, 400)
    const queued = await post(app, tenantId, hotelId)
    assert.equal(queued.status, 202, JSON.stringify(queued.body))
    assert.equal(queued.body.data.request.state, 'QUEUED')
    const duplicate = await post(app, tenantId, hotelId)
    assert.equal(duplicate.status, 202)
    assert.equal(duplicate.body.data.request.id, queued.body.data.request.id)
    const marker = JSON.parse(await readFile(join(dataRoot, 'zhuzhe-016-shadow-request'), 'utf8'))
    assert.equal(marker.id, queued.body.data.request.id)
    assert.equal((await get(app, tenantId, hotelId)).body.data.request.id,
      queued.body.data.request.id)
    const olderReportAt = new Date(now.getTime() - 4 * 60 * 60_000).toISOString()
    const olderShadowStatus = {
      ...shadowStatus,
      liveKpi: { ...shadowStatus.liveKpi, observedAt: olderReportAt },
    }
    writeZhuzhe016ShadowStatus(shadowStatusPath, olderShadowStatus, now)
    assert.equal((await get(app, tenantId, hotelId, token, 'monitor'))
      .body.data.pmsReadOnlyHealth.state, 'STALE')
    writeZhuzhe016ShadowStatus(shadowStatusPath, {
      ...olderShadowStatus, failures: { liveKpi: { code: 'SESSION_EXPIRED', at: now.toISOString() } },
    }, now)
    const failedMonitor = await get(app, tenantId, hotelId, token, 'monitor')
    assert.deepEqual(failedMonitor.body.data.pmsReadOnlyHealth, {
      state: 'FAILED', observedAt: olderReportAt, businessDate, failureAt: now.toISOString(),
    })
    assert.doesNotMatch(JSON.stringify(failedMonitor.body), /SESSION_EXPIRED/u)
    assert.equal((await get(app, tenantId, hotelId)).body.data.failures.liveKpi.code, 'SESSION_EXPIRED')
    assert.deepEqual((await get(app, tenantId, hotelId, token, 'incidents')).body.data, [])
    await writeFile(shadowStatusPath, '{')
    assert.deepEqual((await get(app, tenantId, hotelId, token, 'monitor'))
      .body.data.pmsReadOnlyHealth, {
      state: 'FAILED', observedAt: null, businessDate: null, failureAt: null,
    })
    await rm(shadowStatusPath)
    const noSamples = await get(app, tenantId, hotelId)
    assert.equal(noSamples.body.data.state, 'NOT_RUN')
    assert.equal(noSamples.body.data.request.state, 'QUEUED')
    assert.equal((await get(app, tenantId, hotelId, token, 'monitor'))
      .body.data.pmsReadOnlyHealth.state, 'UNVERIFIED')
    const formal = await fetch(`${app.origin}/api/v1/ota/tenants/${tenantId}/hotels/${hotelId}/live-collection-runs`, {
      method: 'POST', headers: { Authorization: `Bearer ${app.token}`,
        'Content-Type': 'application/json' }, body: '{}',
    })
    assert.equal((await formal.json()).code, 'PMS_ADAPTER_NOT_READY')
  } finally {
    if (app && app.child.exitCode === null) {
      app.child.kill()
      await once(app.child, 'exit')
    }
    await rm(dataRoot, { recursive: true, force: true })
  }
})
