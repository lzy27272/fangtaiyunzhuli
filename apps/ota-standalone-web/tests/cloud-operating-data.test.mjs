import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'

const compiled = file => ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const ctrip = {}
runInNewContext(compiled('../src/domain/ctripCloud.ts'), { exports: ctrip, Date })
const api = {}
runInNewContext(compiled('../src/domain/cloudOperatingData.ts'), {
  exports: api, Date, Object,
  require: id => id === './ctripCloud' ? ctrip : {},
})
const { boundCloudViews, cloudOperatingState, currentCloudDataView,
  preferBoundCloudStatuses, retainCloudViewsOnReadError, verifiedMeituanToday } = api

const now = Date.parse('2026-12-10T06:00:00Z')
const cards = [
  { id: 'EXPOSURE_UV', value: 25, displayValue: '25' },
  { id: 'BROWSE_UV', value: 12, displayValue: '12' },
  { id: 'PAID_ORDER_COUNT', value: 2, displayValue: '2' },
]
const meituan = () => ({ platformCode: 'MEITUAN', status: 'SESSION_SAVED',
  binding: { propertyName: 'Example Hotel' }, automationEnabled: true, alertsEnabled: false,
  latest: { status: 'PARTIAL', completedAt: '2026-12-10T05:59:00Z', datasets: {
    TODAY: { provider: 'MEITUAN', period: 'TODAY', publicationStatus: 'VERIFIED_LIVE',
      businessDate: '2026-12-10', observedAt: '2026-12-10T05:59:00Z',
      sourceUpdatedAt: '2026-12-10T05:58:00Z', cards: structuredClone(cards) },
    YESTERDAY: { provider: 'MEITUAN', period: 'YESTERDAY',
      observedAt: '2026-12-10T04:59:00Z', publicationStatus: 'SOURCE_DATE_CONFIRMATION_REQUIRED',
      cards: [{ id: 'BROWSE_UV', displayValue: '10' }] },
  } },
})

test('a confirmed cloud binding is the platform status even when an old Cookie source failed', () => {
  const legacy = [{ platformCode: 'MEITUAN', sourceId: 'old-review',
    state: { tone: 'error', label: '采集异常' }, lastRefreshAt: '2026-12-09T04:00:00Z' }]
  const view = meituan()
  assert.equal(cloudOperatingState(view, now)?.label, '登录采集 · 今日实时三项已核验')
  const [status] = preferBoundCloudStatuses(legacy, [view], false, now)
  assert.equal(status.state.label, '登录采集 · 今日实时三项已核验')
  assert.equal(status.sourceId, 'old-review')
  assert.equal(status.lastRefreshAt, view.latest.completedAt)
  assert.equal(legacy[0].state.label, '采集异常')
  assert.equal(preferBoundCloudStatuses([], [view]).length, 1)
})

test('unbound platform retains legacy state, and cloud read failure is explicit', () => {
  const legacy = [{ platformCode: 'MEITUAN', sourceId: 'old-review',
    state: { tone: 'error', label: '采集异常' }, lastRefreshAt: null }]
  assert.equal(preferBoundCloudStatuses(legacy, [{ ...meituan(), binding: null }])[0], legacy[0])
  assert.equal(boundCloudViews([{ ...meituan(), binding: null }]).length, 0)
  assert.equal(preferBoundCloudStatuses(legacy, [meituan()], true)[0].state.label,
    '登录采集 · 状态读取失败')
})

test('a temporary cloud read failure keeps the last bound snapshot but marks the channel unavailable', () => {
  const previous = [meituan()]
  const unavailable = [{ platformCode: 'MEITUAN', status: 'UNAVAILABLE', binding: null, latest: null }]
  const [kept] = retainCloudViewsOnReadError(previous, unavailable, true)
  assert.equal(kept.binding.propertyName, 'Example Hotel')
  assert.equal(kept.status, 'UNAVAILABLE')
  assert.equal(cloudOperatingState(kept, now)?.label, '登录采集 · 云端连接异常')
  assert.equal(retainCloudViewsOnReadError(previous, [], true)[0], previous[0])
  assert.equal(retainCloudViewsOnReadError(previous, [], false).length, 0)
})

test('Meituan without a confirmed binding can replace only a disabled legacy placeholder', () => {
  const disabled = { platformCode: 'MEITUAN', sourceId: 'placeholder',
    state: { state: 'DISABLED', tone: 'muted', label: '已停用' }, lastRefreshAt: null }
  const unbound = { ...meituan(), status: 'STORE_CONFIRMATION_REQUIRED', binding: null }
  assert.equal(preferBoundCloudStatuses([disabled], [])[0], disabled)
  for (const legacy of [[disabled], []]) {
    const [status] = preferBoundCloudStatuses(legacy, [unbound])
    assert.equal(status.state.label, '登录采集 · 待确认门店')
    assert.equal(status.lastRefreshAt, null)
    assert.equal(status.sourceId, null)
  }
  const active = { ...disabled, state: { state: 'READY', tone: 'ok', label: '已采集' } }
  assert.equal(preferBoundCloudStatuses([active], [unbound])[0], active)
  assert.equal(preferBoundCloudStatuses([active], [unbound], true)[0], active)
  assert.equal(preferBoundCloudStatuses([], [{ ...unbound, platformCode: 'CTRIP' }]).length, 0)
  assert.equal(preferBoundCloudStatuses([], [unbound], true)[0].state.label, '登录采集 · 状态读取失败')
  assert.equal(cloudOperatingState({ ...meituan(), status: 'COLLECTION_FAILED' }, now).tone, 'error')
})

test('only the three verified live cards are healthy; the report remains partial and stale or failed data stay visible', () => {
  const current = meituan()
  assert.equal(verifiedMeituanToday(current, now), true)
  assert.equal(cloudOperatingState(current, now)?.tone, 'ok')
  assert.equal(current.latest.status, 'PARTIAL')
  current.latest.datasets.TODAY.cards[2].displayValue = '3'
  assert.equal(verifiedMeituanToday(current, now), false)
  assert.equal(cloudOperatingState(current, now)?.tone, 'warning')
  const stale = meituan()
  stale.latest.completedAt = '2026-12-09T05:59:00Z'
  assert.equal(cloudOperatingState(stale, now)?.label, '登录采集 · 数据待更新')
  const failed = meituan()
  failed.lastAutomaticAttempt = { status: 'FAILED', finishedAt: '2026-12-10T06:00:00Z' }
  assert.equal(cloudOperatingState(failed, now)?.label, '登录采集 · 最近一轮失败')
  const partial = meituan()
  partial.lastAutomaticAttempt = { status: 'PARTIAL', finishedAt: '2026-12-10T06:00:00Z',
    sources: { TODAY: { status: 'FAILED' }, HISTORICAL: { status: 'CAPTURED_UNVERIFIED' } } }
  assert.equal(cloudOperatingState(partial, now)?.label, '登录采集 · 今日本轮未更新')
  const absent = meituan()
  absent.latest = null
  assert.equal(cloudOperatingState(absent, now)?.label, '登录采集 · 等待首次采集')
})

test('verified scheduled Meituan read waits for the actual two-hour slot without reporting old counts as live', () => {
  const v = meituan()
  v.lastAutomaticAttempt = { slotKey: '2026-12-10T14', finishedAt: '2026-12-10T06:31:00Z',
    status: 'PARTIAL', sources: { TODAY: { status: 'SUCCESS' } } }
  v.latest.completedAt = '2026-12-10T06:31:00Z'
  v.latest.datasets.TODAY.observedAt = '2026-12-10T06:30:00Z'
  v.latest.datasets.TODAY.sourceUpdatedAt = '2026-12-10T06:28:00Z'
  const later = Date.parse('2026-12-10T07:50:00Z')
  assert.equal(cloudOperatingState(v, later).tone, 'ok')
  assert.match(cloudOperatingState(v, later).label, /上次核验 14:28，等待下轮采集/)
  assert.match(cloudOperatingState(v, Date.parse('2026-12-10T08:25:00Z')).label, /待更新/)
  v.lastAutomaticAttempt.sources.TODAY.status = 'FAILED'
  assert.match(cloudOperatingState(v, later).label, /未更新/)
})

test('Meituan empty booking sample is distinct from a broken source and cannot mask stale counts or login failures', () => {
  const v = meituan()
  const errorCode = 'MEITUAN_DATA_BOOKING_OWN_EMPTY'
  v.latest.sourceIssues = { BOOKING_HOURS: errorCode }
  v.lastAutomaticAttempt = { status: 'PARTIAL', finishedAt: '2026-12-10T06:00:00Z', errorCode,
    sources: { TODAY: { status: 'SUCCESS' }, HISTORICAL: { status: 'CAPTURED_UNVERIFIED' },
      BOOKING_HOURS: { status: 'FAILED', errorCode } } }
  assert.equal(cloudOperatingState(v, now).tone, 'ok')
  assert.equal(cloudOperatingState(v, now).label, '登录采集 · 今日实时三项已核验，预订时段无可用样本')
  assert.equal(v.latest.status, 'PARTIAL')
  assert.equal(v.latest.datasets.BOOKING_HOURS, undefined)
  for (const status of ['LOGIN_REQUIRED', 'STORE_MISMATCH', 'STORE_UNVERIFIED', 'STORE_CONFIRMATION_REQUIRED', 'UNAVAILABLE'])
    assert.notEqual(cloudOperatingState({ ...v, status }, now).tone, 'ok')
  assert.equal(cloudOperatingState(v, now + 69 * 60_000).label, '登录采集 · 今日数据待更新')
  v.latest.sourceIssues.REVIEWS = 'MEITUAN_DATA_HTTP_403'
  assert.match(cloudOperatingState(v, now).label, /部分来源未更新/u)
  v.latest.sourceIssues = { BOOKING_HOURS: 'MEITUAN_DATA_BOOKING_RESPONSE_MISSING' }
  assert.match(cloudOperatingState(v, now).label, /部分来源未更新/u)
  v.latest.sourceIssues = { TODAY: 'MEITUAN_DATA_HTTP_403' }
  assert.equal(cloudOperatingState(v, now).label, '登录采集 · 今日本轮未更新')
  v.latest.sourceIssues = {}
  v.lastAutomaticAttempt = { status: 'PARTIAL', finishedAt: v.latest.completedAt,
    sources: { REVIEWS: { status: 'FAILED' } } }
  assert.match(cloudOperatingState(v, now).label, /部分来源未更新/u)
  v.lastAutomaticAttempt.finishedAt = '2026-12-10T05:58:00Z'
  assert.equal(cloudOperatingState(v, now).tone, 'ok')
})

test('rolling and monthly metrics from another day are omitted from the current read-only view', () => {
  const view = meituan()
  view.latest.datasets.LAST_7_DAYS = { observedAt: '2026-12-09T04:59:00Z', cards: [] }
  view.latest.datasets.reviews = { observedAt: '2026-11-30T10:00:00Z', status: 'COMPLETE',
    reviewMetrics: { monthStart: '2026-11-01' } }
  const current = currentCloudDataView(view, now)
  assert.equal(Object.keys(current.latest.datasets).join(','), 'TODAY,YESTERDAY')
  assert.equal(Object.keys(view.latest.datasets).length, 4)
  view.latest.datasets.TODAY.businessDate = '2026-12-09'
  assert.equal(Object.hasOwn(currentCloudDataView(view, now).latest.datasets, 'TODAY'), false)
})

test('Ctrip requires all five complete datasets; login-only channels never claim business completion', () => {
  const ctrip = { platformCode: 'CTRIP', status: 'SESSION_SAVED', binding: { propertyName: 'Example Hotel' },
    latest: { status: 'COMPLETE', completedAt: '2026-12-10T05:59:00Z', datasets: Object.fromEntries(
      ['inventory', 'reviews', 'traffic', 'ordersByBooking', 'ordersByArrival']
        .map(key => [key, { status: 'COMPLETE' }])) } }
  assert.equal(cloudOperatingState(ctrip, now)?.label, '登录采集 · 云端采集正常')
  ctrip.latest.datasets.ordersByArrival.status = 'PARTIAL'
  assert.equal(cloudOperatingState(ctrip, now)?.tone, 'warning')
  assert.equal(cloudOperatingState({ ...meituan(), platformCode: 'FLIGGY' }, now)?.label, '登录采集 · 经营数据待适配')
  assert.equal(cloudOperatingState({ ...meituan(), platformCode: 'DOUYIN' }, now)?.label, '登录采集 · 待手动读取经营汇总')
})

test('a review observed today still requires the matching business and previous dates', () => {
  const view = meituan()
  view.latest.datasets.reviews = { provider: 'MEITUAN', status: 'COMPLETE', businessDate: '2026-12-10',
    observedAt: '2026-12-10T05:59:00Z', reviewMetrics: { businessDate: '2026-12-10',
      previousBusinessDate: '2026-12-09', monthStart: '2026-12-01', paginationComplete: true } }
  assert.equal(Object.hasOwn(currentCloudDataView(view, now).latest.datasets, 'reviews'), true)
  view.latest.datasets.reviews.businessDate = '2026-12-09'
  assert.equal(Object.hasOwn(currentCloudDataView(view, now).latest.datasets, 'reviews'), false)
  view.latest.datasets.reviews.businessDate = '2026-12-10'
  view.latest.datasets.reviews.reviewMetrics.previousBusinessDate = '2026-12-08'
  assert.equal(Object.hasOwn(currentCloudDataView(view, now).latest.datasets, 'reviews'), false)
})
