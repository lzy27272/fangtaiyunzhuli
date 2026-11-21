import assert from 'node:assert/strict'
import test from 'node:test'
import { sendWeComGroupRobotMessage } from '../../../tools/uat/wecom/src/wecom-group-robot.mjs'
import { normalizeManualReplayRequest } from '../../../tools/uat/wecom-manual-replay.mjs'
import {
  createZhuzhe016WeComPayloads,
  selectZhuzhe016WeComScheduledCandidate,
  zhuzhe016WeComForecastSnapshot,
  zhuzhe016WeComSnapshot,
} from '../../../tools/uat/zhuzhe-016-wecom-brief.mjs'

const scope = {
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016', vendorHotelCode: '8061028',
}
const hotel = { ...scope, hotelName: '艺龙安云', pmsSystemCode: 'OTHER', pmsSystemName: '住哲（旅智云）' }
const now = new Date('2026-11-21T11:10:00.000Z')
const data = () => ({
  ...scope, state: 'SHADOW_ONLY',
  liveKpi: {
    ...scope, state: 'SHADOW_LIVE_KPI', businessDate: '2026-11-21', observedAt: '2026-11-21T11:07:00.000Z',
    metrics: { estimatedRoomRevenue: '3500.30', estimatedRoomNights: '0', occupancyRate: '1.2',
      avgDailyRate: '185.02', revpar: '85.37', guestName: 'must-not-appear' },
  },
  roomstate: {
    ...scope, state: 'SHADOW_ROOMSTATE_ONLY', reportDate: '2026-11-21', observedAt: '2026-11-21T11:08:00.000Z',
    physicalRooms: 41, sellableRooms: 0, hotelGuest: 'must-not-appear',
  },
  orders: ['must-not-appear'],
  businessDaily: { businessDate: '2026-11-20', estimatedRoomRevenue: '99999' },
})

const audit = ({ day, observedAt }) => ({
  ...scope, state: 'SHADOW_NIGHT_AUDIT_READ_ONLY', scopeVerified: true, paginationVerified: true,
  currentBusinessDate: day, observedAt,
})

test('projects only verified 016 aggregates with a stable manual replay ID', () => {
  const fixture = data()
  const snapshot = zhuzhe016WeComSnapshot(fixture, hotel, now)
  assert.equal(snapshot.sourceSystem, 'OTHER')
  assert.deepEqual(snapshot.metrics, {
    estimatedRoomRevenue: '3500.30', estimatedRoomNights: '0', occupancyRate: '1.2',
    avgDailyRate: '185.02', revpar: '85.37',
  })
  assert.deepEqual(snapshot.roomstate, { physicalRooms: 41, sellableRooms: 0, observedAt: '2026-11-21T11:08:00.000Z' })
  assert.equal(snapshot.observedAt, fixture.liveKpi.observedAt)
  assert.equal(snapshot.businessDate, fixture.liveKpi.businessDate)
  assert.doesNotMatch(JSON.stringify(snapshot), /must-not-appear|99999|COMPLETE/u)
  assert.equal(zhuzhe016WeComSnapshot(data(), hotel, now).collectionRunId, snapshot.collectionRunId)
  assert.equal(normalizeManualReplayRequest({
    operationKey: 'test-replay-016', reasonCode: 'MANUAL_REPLAY_LATEST_COMPLETE',
    expectedCollectionRunId: snapshot.collectionRunId,
  }).expectedCollectionRunId, snapshot.collectionRunId)

  fixture.roomstate.sellableRooms = 1
  assert.notEqual(zhuzhe016WeComSnapshot(fixture, hotel, now).collectionRunId, snapshot.collectionRunId)
})

test('rejects stale, failed, future, malformed, pre-cutover and other-store live data', () => {
  const cases = [
    fixture => { fixture.state = 'INVALID' },
    fixture => { fixture.liveKpi = null },
    fixture => { fixture.hotelId = 'other' },
    fixture => { fixture.liveKpi.vendorHotelCode = 'other' },
    fixture => { fixture.liveKpi.metrics.estimatedRoomNights = '' },
    fixture => { fixture.liveKpi.metrics.occupancyRate = '1.2%' },
    fixture => { fixture.liveKpi.observedAt = '2026-11-21T11:10:01.000Z' },
    fixture => { fixture.liveKpi.observedAt = '2026-11-21T08:09:59.999Z' },
    fixture => { fixture.liveKpi.stale = true },
    fixture => { fixture.failures = { liveKpi: { at: fixture.liveKpi.observedAt } } },
    fixture => { fixture.failures = { liveKpi: { at: '2026-11-21T11:07:30.000Z' } } },
    fixture => { fixture.liveKpi.businessDate = '2026-11-22' },
    fixture => { fixture.liveKpi.businessDate = '2026-11-19' },
  ]
  for (const change of cases) {
    const fixture = data()
    change(fixture)
    assert.equal(zhuzhe016WeComSnapshot(fixture, hotel, now), null, JSON.stringify(fixture.liveKpi))
  }
  assert.equal(zhuzhe016WeComSnapshot(data(), { ...hotel, pmsChangedAt: '2026-11-21T11:08:00.000Z' }, now), null)
  assert.equal(zhuzhe016WeComSnapshot(data(), { ...hotel, pmsSystemName: '其他酒店系统' }, now), null)

  const fixture = data()
  fixture.failures = { liveKpi: { at: '2026-11-21T11:06:59.999Z' } }
  fixture.liveKpi.metrics.occupancyRate = '100.01'
  assert.equal(zhuzhe016WeComSnapshot(fixture, hotel, now).metrics.occupancyRate, '100.01')
})

test('requires recent same-day official proof for the prior business date after Shanghai midnight', () => {
  const afterMidnight = new Date('2026-11-21T16:10:00.000Z')
  const fixture = data()
  fixture.liveKpi.observedAt = '2026-11-21T16:07:00.000Z'
  fixture.roomstate.reportDate = '2026-11-22'
  fixture.roomstate.observedAt = '2026-11-21T16:08:00.000Z'
  assert.equal(zhuzhe016WeComSnapshot(fixture, hotel, afterMidnight), null)
  fixture.nightAudit = audit({ day: '2026-11-21', observedAt: '2026-11-21T15:59:00.000Z' })
  assert.equal(zhuzhe016WeComSnapshot(fixture, hotel, afterMidnight), null)

  fixture.nightAudit.observedAt = '2026-11-21T16:09:00.000Z'
  assert.equal(zhuzhe016WeComSnapshot(fixture, hotel, afterMidnight).businessDate, '2026-11-21')
  assert.equal(zhuzhe016WeComSnapshot(fixture, hotel, afterMidnight).roomstate, null)
  fixture.failures = { nightAudit: { at: '2026-11-21T16:09:30.000Z' } }
  assert.equal(zhuzhe016WeComSnapshot(fixture, hotel, afterMidnight), null)

  delete fixture.failures
  fixture.nightAudit.currentBusinessDate = '2026-11-22'
  assert.equal(zhuzhe016WeComSnapshot(fixture, hotel, afterMidnight), null)
  fixture.liveKpi.businessDate = '2026-11-22'
  assert.equal(zhuzhe016WeComSnapshot(fixture, hotel, afterMidnight).roomstate.sellableRooms, 0)
})

test('omits unavailable inventory independently from the live operating metrics', () => {
  const cases = [
    fixture => { fixture.roomstate.reportDate = '2026-11-20' },
    fixture => { fixture.roomstate.observedAt = '2026-11-21T11:11:00.000Z' },
    fixture => { fixture.roomstate.stale = true },
    fixture => { fixture.roomstate.sellableRooms = null },
    fixture => { fixture.roomstate.hotelId = 'other' },
    fixture => { fixture.failures = { roomstate: { at: fixture.roomstate.observedAt } } },
  ]
  for (const change of cases) {
    const fixture = data()
    change(fixture)
    const snapshot = zhuzhe016WeComSnapshot(fixture, hotel, now)
    assert.equal(snapshot.roomstate, null)
    const [payload] = createZhuzhe016WeComPayloads({ hotel, snapshot })
    assert.match(payload.text.content, /实体｜待核验｜可售｜待核验/u)
  }
})

test('renders one approved, unmentioned, aggregate-only WeCom payload in Beijing time', async () => {
  const snapshot = zhuzhe016WeComSnapshot(data(), hotel, now)
  const [payload] = createZhuzhe016WeComPayloads({ hotel, snapshot, messagePrefix: '人工补发' })
  assert.deepEqual(payload.text.mentioned_list, [])
  assert.match(payload.text.content, /^艺龙安云｜今日收益分析｜住哲实时·人工补发\n/u)
  assert.match(payload.text.content, /截止 11-21 19:00｜营业日 11-21｜采集 19:07（北京时间 · 住哲 PMS）/u)
  assert.match(payload.text.content, /预计房费｜¥3500\.30｜ADR｜¥185\.02/u)
  assert.match(payload.text.content, /出租率｜1\.2%/u)
  assert.match(payload.text.content, /RevPAR｜¥85\.37｜预计房晚｜0间夜/u)
  assert.match(payload.text.content, /实体｜41间｜可售｜0间/u)
  assert.match(payload.text.content, /小时订单｜新增待核验｜取消待核验/u)
  assert.doesNotMatch(payload.text.content, /must-not-appear|夜审/u)

  await assert.rejects(sendWeComGroupRobotMessage({
    rawWebhook: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=00000000-0000-4000-8000-000000000000',
    payload, deliveryType: 'TODAY_REVENUE',
    fetchImpl: () => assert.fail('Outbound transport must not run.'),
    networkAuthorized: false,
  }), { reasonCode: 'WECOM_NETWORK_NOT_AUTHORIZED' })
  assert.throws(() => createZhuzhe016WeComPayloads({ hotel, snapshot: { ...snapshot, hotelId: 'other' } }),
    /WECOM_ZHUZHE_LIVE_SNAPSHOT_INVALID/u)
})

const scheduleConfig = {
  enabled: true, webhookConfigured: true, broadcastScheduleMode: 'CUSTOM_V1',
  broadcastStartHour: 9, broadcastQuietHour: 23, broadcastIntervalHours: 2,
  broadcastScheduleEffectiveAt: '2026-11-21T11:05:00.000Z',
}
const selection = (overrides = {}) => selectZhuzhe016WeComScheduledCandidate({
  hotel, snapshot: zhuzhe016WeComSnapshot(data(), hotel, now), now, config: scheduleConfig,
  processStartedAt: new Date('2026-11-21T11:01:00.000Z'), deliveredMessageKeys: new Set(), ...overrides,
})

test('accepts a delayed current-hour observation only during that configured send slot', () => {
  const candidate = selection()
  assert.equal(candidate.snapshotHour, '2026-11-21T19')
  assert.equal(candidate.messageKey, scope.hotelId + ':2026-11-21:2026-11-21T19:HOURLY_UAT_V1')
  assert.equal(selection({ now: new Date('2026-11-21T11:05:59.999Z') }), null)
  assert.equal(selection({ now: new Date('2026-11-21T13:10:00.000Z') }), null)
  assert.equal(selection({ processStartedAt: new Date('2026-11-21T11:08:00.000Z') }), null)
  assert.equal(selection({ config: { ...scheduleConfig, enabled: false } }), null)
  assert.equal(selection({ config: { ...scheduleConfig, webhookConfigured: false } }), null)
  assert.equal(selection({ config: { ...scheduleConfig, broadcastIntervalHours: 3 } }), null)
  assert.equal(selection({ config: { ...scheduleConfig, broadcastScheduleEffectiveAt: '2026-11-21T11:08:00.000Z' } }), null)
})

test('only the first attempt per hotel and Beijing clock hour is eligible across a business-day switch', () => {
  const { messageKey } = selection()
  assert.equal(selection({ deliveredMessageKeys: new Set([messageKey]) }), null)
  assert.equal(selection({ deliveredMessageKeys: new Set([
    scope.hotelId + ':2026-11-20:2026-11-21T19:HOURLY_UAT_V1',
  ]) }), null)
  assert.ok(selection({ deliveredMessageKeys: new Set([
    'other-hotel:2026-11-21:2026-11-21T19:HOURLY_UAT_V1',
    scope.hotelId + ':2026-11-21:2026-11-21T19:FUTURE_14D_V1',
    scope.hotelId + ':2026-11-21:2026-11-21T17:HOURLY_UAT_V1',
  ]) }))
})

test('a verified forecast uses an independent :08 slot and fails closed on a roomstate error', () => {
  const fixture = data()
  fixture.roomstate.forecast = Array.from({ length: 15 }, (_, offset) => ({
    stayDate: new Date(Date.UTC(2026, 10, 21 + offset)).toISOString().slice(0, 10),
    bookedRooms: 8,
    sellableRooms: 0,
  }))
  const snapshot = zhuzhe016WeComForecastSnapshot(fixture, hotel, now)
  const todayCandidate = selection()
  const options = {
    snapshot, messageKeySuffix: 'FUTURE_14D_V1', sendMinute: 8,
    deliveredMessageKeys: new Set([todayCandidate.messageKey]),
  }
  assert.match(selection(options).messageKey, /:FUTURE_14D_V1$/u)
  assert.equal(selection({ ...options, now: new Date('2026-11-21T11:07:59.000Z') }), null)
  fixture.liveKpi = null
  assert.equal(zhuzhe016WeComSnapshot(fixture, hotel, now), null)
  assert.equal(zhuzhe016WeComForecastSnapshot(fixture, hotel, now).collectionRunId, snapshot.collectionRunId)
  fixture.failures = { roomstate: { at: fixture.roomstate.observedAt } }
  assert.equal(zhuzhe016WeComForecastSnapshot(fixture, hotel, now), null)
})

test('compares the same stay date to Beijing hourly, cycle, and prior-day observations', () => {
  const fixture = data()
  fixture.roomstate.reportDate = '2026-11-22'
  fixture.roomstate.observedAt = '2026-11-21T17:02:00.000Z'
  fixture.roomstate.forecast = Array.from({ length: 17 }, (_, offset) => ({
    stayDate: new Date(Date.UTC(2026, 10, 22 + offset)).toISOString().slice(0, 10),
    bookedRooms: 8,
    sellableRooms: 33,
    adr: '218.50',
  }))
  fixture.forecastHistory = [
    { reportDate: '2026-11-21', observedAt: '2026-11-21T00:05:00.000Z', bookedRooms: Array(17).fill(4) },
    { reportDate: '2026-11-21', observedAt: '2026-11-21T15:48:00.000Z', bookedRooms: Array(16).fill(9) },
    { reportDate: '2026-11-22', observedAt: '2026-11-21T16:04:00.000Z', bookedRooms: Array(17).fill(8) },
    { reportDate: '2026-11-22', observedAt: '2026-11-21T17:02:00.000Z', bookedRooms: Array(17).fill(8) },
  ]
  const at = new Date('2026-11-21T17:09:00.000Z')
  const { futureRoomstate } = zhuzhe016WeComForecastSnapshot(fixture, hotel, at, {
    ...scheduleConfig, broadcastQuietHour: 2,
  })
  assert.deepEqual(futureRoomstate.baselines, {
    hourlyBaselineAt: '2026-11-21T16:04:00.000Z',
    cumulativeBaselineAt: '2026-11-21T00:05:00.000Z',
    previousDayEndAt: '2026-11-21T15:48:00.000Z',
  })
  assert.equal(futureRoomstate.rows.length, 15)
  assert.deepEqual(futureRoomstate.rows.at(-1), {
    stayDate: '2026-12-06', bookedRooms: 8, sellableRooms: 33, adr: '218.50',
    hourlyNetRoomNights: 0, cumulativeNetRoomNights: 4, previousDayNetRoomNights: -1,
  })
  fixture.forecastHistory[1].bookedRooms.pop()
  assert.equal(zhuzhe016WeComForecastSnapshot(fixture, hotel, at)
    .futureRoomstate.rows.at(-1).previousDayNetRoomNights, null)
})
