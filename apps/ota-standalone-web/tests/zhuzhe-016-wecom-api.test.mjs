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

const assertUnifiedBrief = (content, { forecastAvailable = false } = {}) => {
  const headers = content.split('\n').flatMap(line => {
    const heading = line.match(/^\P{L}*(今日压力|今日进度|经营对比|收益判断|订单汇报|AI建议)(?:[｜】（]|$)/u)
    return heading ? [heading[1]] : []
  })
  assert.deepEqual(headers, ['今日压力', '今日进度', '经营对比', '收益判断', '订单汇报', 'AI建议'])
  assert.match(content, /预计房费\s*[：:｜]?\s*¥?\s*1,?265\.12/u)
  assert.match(content, /预计房晚\s*[：:｜]?\s*12\.5\s*间夜/u)
  assert.match(content, /出租率\s*[：:｜]?\s*30\.49\s*%/u)
  assert.match(content, /ADR\s*[：:｜]?\s*¥?\s*101\.21/u)
  assert.match(content, /RevPAR\s*[：:｜]?\s*¥?\s*30\.86/u)
  assert.match(content, /采集[^\n]*住哲\s*PMS/u)
  const orderSection = content.slice(content.indexOf('订单汇报'), content.indexOf('AI建议'))
  assert.match(orderSection, /渠道订单\s*[：:｜]?\s*待核验/u)
  assert.match(orderSection, /入住订单\s*[：:｜]?\s*待核验/u)
  assert.match(orderSection, /新增\s*[：:｜]?\s*待核验/u)
  assert.match(orderSection, /取消\s*[：:｜]?\s*待核验/u)
  assert.doesNotMatch(orderSection, /(?:预订|入住|订单|新增|取消)(?:量|数)?\s*[：:｜]?\s*\d+\s*(?:单|笔|间夜)/u)
  assert.match(content, forecastAvailable
    ? /未来\s*14\s*天房态\s*[：:｜]?\s*见远期房态简报/u
    : /未来\s*14\s*天房态\s*[：:｜]?\s*待核验/u)
  assert.doesNotMatch(content, /^[^\n]*｜远期房态(?:｜|$)/mu)
}

const forecastSkipped = [{ templateCode: 'FUTURE_14D', reasonCode: 'FUTURE_BOOKING_SNAPSHOT_REQUIRED' }]

test('016 WeCom delivers a separate verified forecast when available and keeps today when missing or stale', {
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
  const firstDay = Date.parse(`${businessDate}T00:00:00Z`)
  const roomstate = {
    ...scope, state: 'SHADOW_ROOMSTATE_ONLY',
    observedAt: new Date(now.getTime() - 60_000).toISOString(), reportDate: businessDate,
    roomTypeCount: 7, physicalRooms: 41, sellableRooms: 14, occupiedRooms: 27,
    forecast: Array.from({ length: 15 }, (_, offset) => ({
      stayDate: new Date(firstDay + offset * 86_400_000).toISOString().slice(0, 10),
      sellableRooms: 14 + offset,
      bookedRooms: 27 - offset,
    })),
  }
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
  assertUnifiedBrief(brief.content)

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
  assert.deepEqual(sentTest.body.data.skippedTemplates, forecastSkipped)
  assert.deepEqual(sentTest.body.data.deliveries.map(({ deliveryType, deliveryStatus }) => ({ deliveryType, deliveryStatus })), [
    { deliveryType: 'TODAY_REVENUE_TEST', deliveryStatus: 'DELIVERED' },
  ])
  assert.equal((await scoped('/wecom-config')).body.data.enabled, false)
  const [testPayload] = await allSent()
  assert.equal((await allSent()).length, 1)
  assert.match(testPayload.text.content, /今日收益分析.*测试/um)
  assertUnifiedBrief(testPayload.text.content)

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
  assert.deepEqual(sentReplay.body.data.skippedTemplates, forecastSkipped)
  assert.deepEqual(sentReplay.body.data.deliveries.map(item => item.templateCode ?? item.deliveryType), ['TODAY_REVENUE'])
  assert.equal((await scoped(replayPath, replay)).body.data.replayed, true)
  const sentWithoutForecast = await allSent()
  assert.equal(sentWithoutForecast.length, 2)
  assert.match(sentWithoutForecast[1].text.content, /今日收益分析.*人工补发/um)
  assertUnifiedBrief(sentWithoutForecast[1].text.content)

  writeZhuzhe016ShadowStatus(shadowFile, {
    ...status, roomstate: { ...roomstate, observedAt: new Date(now.getTime() - 4 * 3_600_000).toISOString() },
  }, now)
  const stalePreview = await scoped('/briefs')
  assert.equal(stalePreview.status, 200)
  assert.equal(stalePreview.body.data.length, 1)
  assertUnifiedBrief(stalePreview.body.data[0].content)
  const staleReplay = await scoped(replayPath, {
    ...replay, expectedCollectionRunId: stalePreview.body.data[0].briefId,
    operationKey: 'ZHUZHE_WE_COM_STALE_FORECAST',
  })
  assert.equal(staleReplay.status, 200)
  assert.deepEqual(staleReplay.body.data.skippedTemplates, forecastSkipped)
  assert.deepEqual(staleReplay.body.data.deliveries.map(item => item.deliveryType), ['TODAY_REVENUE'])
  assert.equal((await allSent()).length, 3)

  writeZhuzhe016ShadowStatus(shadowFile, { ...status, roomstate }, now)
  const completePreview = await scoped('/briefs')
  assert.equal(completePreview.status, 200)
  assert.equal(completePreview.body.data.length, 2)
  const [today, forecast] = completePreview.body.data
  assert.equal(today.cutoffAt, report.observedAt)
  assertUnifiedBrief(today.content, { forecastAvailable: true })
  assert.equal(forecast.templateCode, 'FUTURE_14D')
  assert.equal(forecast.completenessCode, 'COMPLETE')
  assert.equal(forecast.businessDate, businessDate)
  assert.equal(forecast.cutoffAt, roomstate.observedAt)
  assert.match(forecast.content, /｜远期房态｜住哲/u)
  assert.deepEqual(forecast.content.match(/^\d\d-\d\d(?=｜)/gmu),
    roomstate.forecast.map(day => day.stayDate.slice(5)))
  assert.match(forecast.content, /｜27\/14｜65\.9%｜—｜—｜—｜—/u)

  const completeTest = await scoped(testPath, testRequest)
  assert.equal(completeTest.status, 200, JSON.stringify(completeTest.body))
  assert.deepEqual(completeTest.body.data.skippedTemplates, [])
  assert.deepEqual(completeTest.body.data.failedTemplates, [])
  assert.deepEqual(completeTest.body.data.deliveries.map(item => [item.deliveryType, item.deliveryStatus]), [
    ['TODAY_REVENUE_TEST', 'DELIVERED'], ['FUTURE_14D_TEST', 'DELIVERED'],
  ])

  const completeReplay = {
    ...replay, expectedCollectionRunId: today.briefId, operationKey: 'ZHUZHE_WE_COM_COMPLETE_FORECAST',
  }
  const replayWithForecast = await scoped(replayPath, completeReplay)
  assert.equal(replayWithForecast.status, 200, JSON.stringify(replayWithForecast.body))
  assert.equal(replayWithForecast.body.data.overallStatus, 'COMPLETE')
  assert.deepEqual(replayWithForecast.body.data.skippedTemplates, [])
  assert.deepEqual(replayWithForecast.body.data.failedTemplates, [])
  assert.deepEqual(replayWithForecast.body.data.deliveries.map(item => [item.deliveryType, item.deliveryStatus]), [
    ['TODAY_REVENUE', 'DELIVERED'], ['FUTURE_14D', 'DELIVERED'],
  ])
  assert.equal((await scoped(replayPath, completeReplay)).body.data.replayed, true)
  const payloads = await allSent()
  assert.equal(payloads.length, 7)
  assert.match(payloads[4].text.content, /｜远期房态｜住哲·测试消息/u)
  assert.match(payloads[6].text.content, /｜远期房态｜住哲·人工补发/u)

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
  assert.deepEqual(ledger.map(row => row.deliveryType).sort(), [
    'FUTURE_14D', 'FUTURE_14D_TEST', 'TODAY_REVENUE', 'TODAY_REVENUE', 'TODAY_REVENUE',
    'TODAY_REVENUE_TEST', 'TODAY_REVENUE_TEST',
  ])
  assert.equal(ledger.every(row => row.hotelId === hotelId && row.cutoffAt === (
    row.deliveryType.startsWith('FUTURE_14D') ? roomstate.observedAt : report.observedAt
  )), true)
  assert.deepEqual(JSON.parse(await readFile(snapshotFile, 'utf8')), initialSnapshots)
})
