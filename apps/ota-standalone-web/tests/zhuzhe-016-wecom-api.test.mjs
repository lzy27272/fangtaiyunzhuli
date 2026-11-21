import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { shanghaiScheduleParts } from '../../../tools/uat/report-schedule.mjs'
import { writeZhuzhe016ShadowStatus } from '../../../tools/uat/zhuzhe-016-shadow-status.mjs'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const apiScript = join(root, 'tools/uat/ota-standalone-review-api.mjs')
const tenantId = '10000000-0000-4000-8000-000000000001'
const hotelId = '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8'
const otherHotelId = '20000000-0000-4000-8000-000000000017'
const scope = { tenantId, hotelId, hotelCode: '016', vendorHotelCode: '8061028' }
const admin = { username: 'zhuzhe-wecom-test-admin', password: 'Example-Zhuzhe-WeCom-Admin-42' }
const operator = { username: 'zhuzhe-wecom-test-operator', password: 'Example-Zhuzhe-WeCom-Operator-42' }
const webhook = 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=synthetic-zhuzhe-016-test-only'

const hotel = (id, code, pmsSystemName) => ({
  tenantId, hotelId: id, tenantCode: '001', tenantName: 'Synthetic tenant',
  hotelCode: code, hotelName: 'Synthetic hotel ' + code,
  ownershipType: 'DIRECT', lifecycleStatus: 'PILOT',
  pmsSystemCode: 'OTHER', pmsSystemName, timezone: 'Asia/Shanghai',
  collectionEnabled: false, messageEnabled: false, rowVersion: 1, simulationOnly: true,
})

async function startApi(runtime, childReady) {
  const socket = createServer()
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))
  const { port } = socket.address()
  await new Promise(resolve => socket.close(resolve))
  const origin = 'http://127.0.0.1:' + port
  const sent = join(runtime, 'wecom-test-payloads.jsonl')
  const preload = join(runtime, 'wecom-test-transport.mjs')
  await writeFile(sent, '')
  await writeFile(preload, [
    "import { appendFileSync } from 'node:fs'",
    'globalThis.fetch = async (input, options) => {',
    '  if (String(input) !== ' + JSON.stringify(webhook) + " || options?.method !== 'POST') {",
    "    throw new Error('UNEXPECTED_NETWORK_INTEGRATION_TEST')",
    '  }',
    '  appendFileSync(' + JSON.stringify(sent) + ", options.body + '\\n')",
    '  return Response.json({ errcode: 0 })',
    '}',
  ].join('\n'))
  const localEnvironment = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => /^(SYSTEMROOT|WINDIR|PATH|TEMP|TMP|COMSPEC|USERPROFILE|LOCALAPPDATA|APPDATA|HOME|LANG)$/iu.test(key)))
  const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, apiScript], {
    cwd: root,
    env: {
      ...localEnvironment,
      OTA_REVIEW_API_PORT: String(port),
      OTA_REVIEW_USERNAME: admin.username,
      OTA_REVIEW_PASSWORD: admin.password,
      OTA_REVIEW_ACCESS_TOKEN: 'zhuzhe-wecom-integration-test-only',
      OTA_REVIEW_DATA_PATH: join(runtime, 'report-sources.json'),
      OTA_REVIEW_COOKIE_SECRETS_PATH: join(runtime, 'report-source-cookie-secrets.json'),
      OTA_REVIEW_SECRET_KEY: Buffer.alloc(32, 31).toString('base64url'),
      OTA_REVIEW_PSEUDONYM_SECRET_KEY: Buffer.alloc(32, 32).toString('base64url'),
      OTA_REVIEW_AUTH_STATE_PATH: join(runtime, 'review-auth-state.json'),
      OTA_REVIEW_AUTH_REFRESH_STATE_PATH: join(runtime, 'review-auth-sessions.json'),
      OTA_REVIEW_SECURITY_AUDIT_PATH: join(runtime, 'security-audit.jsonl'),
      OTA_REVIEW_AUTO_COLLECTION_ENABLED: 'false',
      OTA_ANALYTICS_RETENTION_ENABLED: 'false',
      OTA_REVIEW_YILIAN_ASSISTED_REAUTH_ENABLED: 'false',
      OTA_REVIEW_LUOPAN_ASSISTED_REAUTH_ENABLED: 'false',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  childReady(child)
  let stderr = ''
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000) })
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) throw new Error('API exited: ' + stderr)
    try {
      const response = await fetch(origin + '/health')
      if (response.ok) return { origin, sent }
    } catch {
      // The isolated API may still be starting.
    }
    await delay(50)
  }
  throw new Error('API did not start: ' + stderr)
}

async function request(origin, path, { body, token } = {}) {
  const response = await fetch(origin + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

async function login(origin, account) {
  const result = await request(origin, '/api/v1/auth/login', { body: account })
  assert.equal(result.status, 200)
  return result.body.accessToken
}

const hotelPath = (tenant = tenantId, hotel = hotelId) =>
  '/api/v1/ota/tenants/' + tenant + '/hotels/' + hotel

test('016 delivers a verified current Zhuzhe brief without substituting a formal snapshot', {
  timeout: 20_000,
}, async (t) => {
  const runtime = await mkdtemp(join(tmpdir(), 'zhuzhe-016-wecom-api-'))
  let child
  t.after(async () => {
    if (child && child.exitCode === null) {
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
    await rm(runtime, { recursive: true, force: true })
  })
  const snapshotFile = join(runtime, 'live-report-snapshots.json')
  const shadowFile = join(runtime, 'zhuzhe-016-shadow-status.json')
  const initialSnapshots = { [hotelId]: [], [otherHotelId]: [] }
  const now = new Date()
  const { dateKey: businessDate, hour } = shanghaiScheduleParts(now)
  const report = {
    ...scope,
    state: 'SHADOW_LIVE_KPI',
    observedAt: now.toISOString(),
    businessDate,
    metrics: {
      estimatedRoomRevenue: '1265.12', estimatedRoomNights: '12.5',
      occupancyRate: '30.49', avgDailyRate: '101.21', revpar: '30.86',
    },
  }
  const status = { schemaVersion: 1, ...scope, updatedAt: now.toISOString(), liveKpi: report }
  await Promise.all([
    writeFile(join(runtime, 'report-sources.json'), '{}'),
    writeFile(join(runtime, 'simulation-hotels.json'), JSON.stringify([
      hotel(hotelId, '016', '住哲（旅智云）'),
      hotel(otherHotelId, '017', '住哲（旅智云）'),
    ])),
    writeFile(snapshotFile, JSON.stringify(initialSnapshots)),
  ])
  writeZhuzhe016ShadowStatus(shadowFile, status, now)
  const { origin, sent } = await startApi(runtime, started => { child = started })
  const token = await login(origin, admin)
  const scoped = (route, body) => request(origin, hotelPath() + route, { body, token })
  const allSent = async () => (await readFile(sent, 'utf8')).trim().split('\n')
    .filter(Boolean).map(line => JSON.parse(line))
  const boot = await request(origin, '/api/v1/auth/accounts', {
    token,
    body: { ...operator, displayName: 'Synthetic operator', roles: ['OTA_OPERATION_MANAGER'], hotelIds: [hotelId] },
  })
  assert.equal(boot.status, 201)
  const limitedToken = await login(origin, operator)

  const configure = (broadcastIntervalHours, webhookUpdate) => scoped('/wecom-config', {
    enabled: broadcastIntervalHours > 0,
    groupRepairLinkEnabled: false,
    broadcastStartHour: (hour + 6) % 24,
    broadcastQuietHour: (hour + 7) % 24,
    broadcastIntervalHours,
    webhookUpdate,
    reasonCode: 'TEST_ZHUZHE_WECOM_CONFIG',
  })
  const paused = await configure(0, { action: 'REPLACE', value: webhook })
  assert.equal(paused.status, 200)
  assert.equal(paused.body.data.webhookConfigured, true)
  assert.equal(paused.body.data.enabled, false)

  const { status: previewStatus, body: preview } = await scoped('/briefs')
  assert.equal(previewStatus, 200)
  assert.equal(preview.data.length, 1)
  const [brief] = preview.data
  assert.equal(brief.completenessCode, 'COMPLETE')
  assert.equal(brief.businessDate, businessDate)
  assert.equal(brief.cutoffAt, report.observedAt)
  assert.equal(brief.deliveryStatus, 'DELIVERY_DISABLED')
  assert.match(brief.content, /预计房费 1265\.12 元｜预计房晚 12\.5 间夜/u)
  assert.match(brief.content, /出租率 30\.49%｜平均房价（ADR） 101\.21 元/u)
  assert.match(brief.content, /RevPAR 30\.86 元/u)
  assert.match(brief.content, /来源：住哲 PMS 实时经营报表/u)
  assert.doesNotMatch(brief.content, /入住订单|取消|远期|夜审/u)

  const testPath = '/wecom-test-suite-deliveries'
  const testRequest = {
    confirmRealWeComSend: true,
    expectedEndpointSha256: paused.body.data.endpointSha256,
    reasonCode: 'SEND_WECOM_UAT_TEST_SUITE',
  }
  assert.equal((await request(origin, hotelPath() + '/briefs')).status, 401)
  assert.deepEqual((await request(origin, hotelPath(tenantId, otherHotelId) + '/briefs', { token })).body.data, [])
  assert.equal((await request(origin, hotelPath(otherHotelId) + '/briefs', { token })).status, 404)
  assert.equal((await request(origin, hotelPath(tenantId, otherHotelId) + '/briefs', { token: limitedToken })).status, 404)
  assert.equal((await request(origin, hotelPath() + testPath, { token: limitedToken, body: testRequest })).status, 403)
  assert.equal((await scoped(testPath, { ...testRequest, confirmRealWeComSend: false })).status, 400)
  assert.equal((await scoped(testPath, { ...testRequest, expectedEndpointSha256: 'a'.repeat(64) })).status, 400)
  assert.deepEqual(await allSent(), [])

  const sentTest = await scoped(testPath, testRequest)
  assert.equal(sentTest.status, 200, JSON.stringify(sentTest.body))
  assert.equal(sentTest.body.data.collectionRun, null)
  assert.deepEqual(sentTest.body.data.failedTemplates, [])
  assert.deepEqual(sentTest.body.data.deliveries.map(({ deliveryType, deliveryStatus }) => ({ deliveryType, deliveryStatus })), [
    { deliveryType: 'TODAY_REVENUE_TEST', deliveryStatus: 'DELIVERED' },
  ])
  assert.equal((await scoped('/wecom-config')).body.data.enabled, false)
  const [testPayload] = await allSent()
  assert.equal((await allSent()).length, 1)
  assert.match(testPayload.text.content, /今日收益分析.*测试/um)
  assert.doesNotMatch(testPayload.text.content, /入住订单|取消|远期|夜审/u)

  const active = await configure(2, { action: 'KEEP' })
  assert.equal(active.status, 200)
  assert.equal(active.body.data.enabled, true)
  const replayPath = '/wecom-manual-replay-deliveries'
  const replay = {
    expectedCollectionRunId: brief.briefId,
    operationKey: 'ZHUZHE_WE_COM_REPLAY_TEST',
    reasonCode: 'MANUAL_REPLAY_LATEST_COMPLETE',
  }
  const wrongRevision = await scoped(replayPath, {
    ...replay, expectedCollectionRunId: '11111111-1111-4111-8111-111111111111',
  })
  assert.deepEqual(wrongRevision, {
    status: 409, body: { code: 'WECOM_MANUAL_REPLAY_LATEST_SNAPSHOT_CHANGED' },
  })
  const sentReplay = await scoped(replayPath, replay)
  assert.equal(sentReplay.status, 200, JSON.stringify(sentReplay.body))
  assert.equal(sentReplay.body.data.overallStatus, 'COMPLETE')
  assert.deepEqual(sentReplay.body.data.failedTemplates, [])
  assert.deepEqual(sentReplay.body.data.deliveries.map(item => item.templateCode ?? item.deliveryType), ['TODAY_REVENUE'])
  assert.equal((await scoped(replayPath, replay)).body.data.replayed, true)
  const payloads = await allSent()
  assert.equal(payloads.length, 2)
  assert.match(payloads[1].text.content, /今日收益分析.*人工补发/um)
  assert.doesNotMatch(payloads[1].text.content, /入住订单|取消|远期|夜审/u)

  const assertUnavailable = async () => {
    assert.deepEqual(await scoped('/briefs'), { status: 200, body: { data: [] } })
    assert.deepEqual(await scoped(testPath, testRequest), {
      status: 409, body: { code: 'WECOM_ZHUZHE_LIVE_REPORT_NOT_READY' },
    })
    assert.deepEqual(await scoped(replayPath, replay), {
      status: 409, body: { code: 'WECOM_MANUAL_REPLAY_SNAPSHOT_REQUIRED' },
    })
  }
  writeZhuzhe016ShadowStatus(shadowFile, {
    ...status, liveKpi: { ...report, observedAt: new Date(now.getTime() - 4 * 3_600_000).toISOString() },
  }, now)
  await assertUnavailable()
  const failedAt = new Date()
  writeZhuzhe016ShadowStatus(shadowFile, {
    ...status, updatedAt: failedAt.toISOString(),
    failures: { liveKpi: { code: 'SESSION_EXPIRED', at: failedAt.toISOString() } },
  }, failedAt)
  await assertUnavailable()

  assert.deepEqual(await allSent(), payloads)
  const ledger = JSON.parse(await readFile(join(runtime, 'wecom-deliveries.json'), 'utf8'))
  assert.deepEqual(ledger.map(row => row.deliveryType).sort(), ['TODAY_REVENUE', 'TODAY_REVENUE_TEST'])
  assert.equal(ledger.every(row => row.hotelId === hotelId && row.cutoffAt === report.observedAt), true)
  assert.deepEqual(JSON.parse(await readFile(snapshotFile, 'utf8')), initialSnapshots)
})
