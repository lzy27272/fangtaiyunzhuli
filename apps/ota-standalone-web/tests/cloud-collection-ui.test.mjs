import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { metricComponents } from './cloud-metric-components.mjs'

const require = createRequire(import.meta.url)
function load(path, rewrites = [], modules = {}) {
  let source = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  for (const [before, after] of rewrites) source = source.replace(before, after)
  const exports = {}
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
  }).outputText, { exports, Date, Intl, AbortController,
    require: id => modules[id] ?? (id.startsWith('.') ? {} : require(id)) })
  return exports
}
const ctripCloud = load('domain/ctripCloud.ts')
const cloudOperatingData = load('domain/cloudOperatingData.ts', [], { './ctripCloud': ctripCloud })
const reviewDashboard = load('pages/otaReviewDashboard.ts')
const { verifiedDatasets, rowState, accountUpsertFields, jointMetricStatus, lastTask, hasHistory } = load('pages/CloudCollectionPage.tsx', [
  ['function lastTask(', 'export function lastTask('],
  ['const hasHistory =', 'export const hasHistory ='],
  ['const jointMetricStatus =', 'export const jointMetricStatus ='],
  ['const verifiedDatasets =', 'export const verifiedDatasets ='],
  ['const rowState =', 'export const rowState ='],
  ['const accountUpsertFields =', 'export const accountUpsertFields ='],
], { '../domain/cloudOperatingData': cloudOperatingData, './otaReviewDashboard': reviewDashboard })
const { DataSummary, CloudFrame, cloudSessionActive, cloudInteractionReady, createCloudResponseGuard,
  MeituanProgress, nextMeituanAction, canReadDouyinHome, canReadFliggyTraffic } = load('pages/OtaCloudBrowserPanel.tsx', [
  ['const canReadFliggyTraffic =', 'export const canReadFliggyTraffic ='],
  ['const canReadDouyinHome =', 'export const canReadDouyinHome ='],
  ['function MeituanProgress(', 'export function MeituanProgress('],
  ['function nextMeituanAction(', 'export function nextMeituanAction('],
  ['function DataSummary(', 'export function DataSummary('],
  ['function CloudFrame(', 'export function CloudFrame('],
  ['function createCloudResponseGuard(', 'export function createCloudResponseGuard('],
  ['const cloudSessionActive =', 'export const cloudSessionActive ='],
  ['const cloudInteractionReady =', 'export const cloudInteractionReady ='],
], metricComponents)
const hotel = { hotelCode: '003', hotelName: '测试店', collectionEnabled: true, lifecycleStatus: 'ACTIVE' }

test('joint metrics have an independent last read and write status without replacing the normal collection', () => {
  const input = { lastAutomaticAttempt: { status: 'SUCCESS' }, lastMetricAttempt: { status: 'RETRY', attemptedAt: '2026-12-14T00:44:00Z' } }
  assert.equal(jointMetricStatus(input), null)
  assert.match(jointMetricStatus({ ...input, jointMetricsEnabled: true }), /联合指标 · 等待重试/u)
  assert.equal(jointMetricStatus({ ...input, metricHistoryError: true }), '指标历史保存失败')
})

test('Meituan onboarding inspects first and only reads after server-verified ownership', () => {
  const ready = { platformCode: 'MEITUAN', sessionId: 'browser', status: 'READY', binding: { propertyName: '本店' } }
  assert.equal(nextMeituanAction('open', { ...ready, status: 'LOGIN_REQUIRED' }), 'inspect')
  assert.equal(nextMeituanAction('inspect', ready), 'collect')
  assert.equal(nextMeituanAction('bind', ready), 'collect')
  for (const action of ['input', 'close', 'frame', 'collect']) assert.equal(nextMeituanAction(action, ready), null)
  for (const override of [{ platformCode: 'CTRIP' }, { busy: true }, { controlledByOther: true }, { sessionId: null },
    { expiresAt: '2000-01-01T00:00:00Z' }, { lastErrorCode: 'OTA_CLOUD_STORE_CHANGED' }, { binding: null },
    { binding: { propertyName: ' ' } }, { status: 'STORE_UNVERIFIED' }, { status: 'STORE_MISMATCH' },
    { status: 'LOGIN_REQUIRED' }, { status: 'STORE_CONFIRMATION_REQUIRED', candidate: ready.binding, binding: null }]) {
    for (const action of ['inspect', 'bind']) assert.equal(nextMeituanAction(action, { ...ready, ...override }), null)
  }
  assert.equal(rowState({ hotel, platformCode: 'MEITUAN', account: { enabled: true, credentialsConfigured: false } }).text, '待核对本店')
})

test('Meituan shows separate login, binding and actual collection results', () => {
  const progress = view => renderToStaticMarkup(createElement(MeituanProgress, { view }))
  const candidate = { status: 'STORE_CONFIRMATION_REQUIRED', candidate: { propertyName: '本店' } }
  assert.match(progress(candidate), /已启用.*已登录.*待确认.*尚无结果/u)
  assert.match(progress({ status: 'READY', binding: candidate.candidate }), /已登录.*已绑定.*尚无结果/u)
  assert.match(progress({ status: 'STORE_MISMATCH', binding: candidate.candidate }), /门店不匹配.*已停止读取/u)
  const saved = { binding: candidate.candidate, latest: { status: 'COMPLETE', completedAt: '2026-12-14T00:00:00Z' } }
  assert.match(progress({ ...saved, status: 'COLLECTION_FAILED' }), /采集失败/u)
  assert.match(progress({ ...saved, status: 'SESSION_SAVED' }), /待核对.*已绑定.*已完整读取/u)
})
const reviewClock = Date.parse('2026-12-10T07:01:00Z')
const view = { platformCode: 'MEITUAN', status: 'READY', binding: { propertyName: '测试店' },
  latest: { status: 'PARTIAL', completedAt: '2026-12-10T07:00:00Z', datasets: {
    reviews: { provider: 'MEITUAN', status: 'COMPLETE', businessDate: '2026-12-10',
      observedAt: '2026-12-10T07:00:00Z', reviewMetrics: { provider: 'MEITUAN', businessDate: '2026-12-10',
        previousBusinessDate: '2026-12-09', monthStart: '2026-12-01', yesterdayGoodCount: 1,
        fetchedRowCount: 3, monthlyGoodCount: 3, paginationComplete: true } },
    orders: { status: 'PARTIAL', providerDataset: { nonCanceledCount: 20, paginationComplete: false } },
  } } }

test('channel list only credits complete datasets with a verified hotel binding', () => {
  assert.equal(verifiedDatasets(view, reviewClock).join(','), '评价')
  assert.equal(verifiedDatasets({ ...view, binding: null }, reviewClock).length, 0)
  assert.equal(verifiedDatasets({ ...view, binding: { propertyName: '' } }, reviewClock).length, 0)
  assert.equal(verifiedDatasets({ ...view, latest: { ...view.latest, datasets: {
    reviews: { status: 'COMPLETE', publicationStatus: 'SOURCE_DATE_CONFIRMATION_REQUIRED' },
  } } }, reviewClock).length, 0)
  const oldSchema = { ...view, latest: { ...view.latest, datasets: {
    reviews: { ...view.latest.datasets.reviews,
      reviewMetrics: { ...view.latest.datasets.reviews.reviewMetrics, yesterdayGoodCount: undefined } },
  } } }
  assert.equal(verifiedDatasets(oldSchema, reviewClock).length, 0)
})

const todayClock = Date.parse('2026-12-10T12:00:00Z')
// Same shape as the cloud worker's verified live projection: no status field.
const todayDataset = {
  provider: 'MEITUAN', period: 'TODAY', businessDate: '2026-12-10',
  observedAt: '2026-12-10T11:59:00Z', sourceUpdatedAt: '2026-12-10T11:58:59Z',
  publicationStatus: 'VERIFIED_LIVE', readyForAlerts: false,
  cards: [
    { id: 'EXPOSURE_UV', value: 200, displayValue: '200' },
    { id: 'BROWSE_UV', value: 20, displayValue: '20' },
    { id: 'PAID_ORDER_COUNT', value: 0, displayValue: '0' },
  ],
}
const todayView = dataset => ({ ...view, status: 'SESSION_SAVED',
  latest: { ...view.latest, completedAt: '2026-12-10T11:59:00Z', datasets: { TODAY: dataset } } })

test('verified live Meituan today counts without status credit only business while total stays partial', () => {
  const onlyBusiness = todayView(todayDataset)
  assert.equal(Object.hasOwn(todayDataset, 'status'), false)
  assert.equal(verifiedDatasets(onlyBusiness, todayClock).join(','), '今日经营')
  const state = rowState({ hotel, platformCode: 'MEITUAN', view: onlyBusiness, accountError: false, cloudError: false }, todayClock)
  assert.equal(state.text, '今日实时三项已核验')
  assert.equal(state.tone, 'ok')
  assert.equal(onlyBusiness.latest.status, 'PARTIAL')
  const zeroCounts = { ...todayDataset, cards: todayDataset.cards.map(card => ({ ...card, value: 0, displayValue: '0' })) }
  assert.equal(verifiedDatasets(todayView(zeroCounts), todayClock).join(','), '今日经营')
})

test('today live credit requires a binding, matching provider and period, and verified publication', () => {
  const current = todayView(todayDataset)
  for (const invalid of [
    { ...current, binding: null },
    { ...current, platformCode: 'CTRIP' },
    todayView({ ...todayDataset, provider: 'CTRIP' }),
    todayView({ ...todayDataset, period: 'YESTERDAY' }),
    todayView({ ...todayDataset, status: 'COMPLETE', publicationStatus: 'SOURCE_DATE_CONFIRMATION_REQUIRED' }),
    todayView({ ...todayDataset, publicationStatus: undefined }),
  ]) assert.equal(verifiedDatasets(invalid, todayClock).length, 0)
})

test('old, missing, inconsistent or future live dates cannot be credited as today', () => {
  for (const invalid of [
    { ...todayDataset, businessDate: '2026-12-09', observedAt: '2026-12-09T11:59:00Z', sourceUpdatedAt: '2026-12-09T11:58:59Z' },
    { ...todayDataset, businessDate: '2026-12-09' },
    { ...todayDataset, businessDate: undefined },
    { ...todayDataset, observedAt: undefined },
    { ...todayDataset, sourceUpdatedAt: undefined },
    { ...todayDataset, sourceUpdatedAt: 'invalid' },
    { ...todayDataset, sourceUpdatedAt: '2026-12-09T11:58:59Z' },
    { ...todayDataset, sourceUpdatedAt: '2026-12-10T12:00:00Z' },
    { ...todayDataset, observedAt: '2026-12-10T12:00:01Z' },
  ]) assert.equal(verifiedDatasets(todayView(invalid), todayClock).length, 0)
  assert.equal(verifiedDatasets(todayView(todayDataset), Date.parse('2026-12-10T16:00:00Z')).length, 0,
    'Shanghai midnight retires the previous business day even before UTC date changes')
  const shanghaiMorning = { ...todayDataset, businessDate: '2026-12-11', observedAt: '2026-12-10T16:00:00Z', sourceUpdatedAt: '2026-12-10T16:00:00Z' }
  const newDay = { ...todayView(shanghaiMorning), latest: { ...todayView(shanghaiMorning).latest,
    completedAt: '2026-12-10T16:00:00Z' } }
  assert.equal(verifiedDatasets(newDay, Date.parse('2026-12-10T16:00:01Z')).join(','), '今日经营')
})

test('live cards require all three unique, integral counts and matching displayed values', () => {
  for (const cards of [
    undefined, [], todayDataset.cards.slice(0, 2),
    [todayDataset.cards[0], todayDataset.cards[0], todayDataset.cards[2]],
    todayDataset.cards.map((card, index) => index === 0 ? { ...card, value: -1, displayValue: '-1' } : card),
    todayDataset.cards.map((card, index) => index === 0 ? { ...card, value: 0.5, displayValue: '0.5' } : card),
    todayDataset.cards.map((card, index) => index === 0 ? { ...card, displayValue: '999' } : card),
  ]) assert.equal(verifiedDatasets(todayView({ ...todayDataset, cards }), todayClock).length, 0)
})

test('read failure and disabled hotel remain explicit even with a previous successful dataset', () => {
  const row = { hotel, platformCode: 'MEITUAN', view, accountError: false, cloudError: false }
  assert.equal(rowState(row, reviewClock).text, '部分来源待核验')
  assert.equal(rowState({ ...row, cloudError: true }, reviewClock).text, '状态读取失败')
  assert.equal(rowState({ ...row, hotel: { ...hotel, collectionEnabled: false } }, reviewClock).text, '采集已停用')
})

test('a newer manual Meituan read supersedes an older automatic failure, but equal or newer failure remains visible', () => {
  const latest = todayView(todayDataset)
  const row = { hotel, platformCode: 'MEITUAN', accountError: false, cloudError: false,
    view: { ...latest, lastAutomaticAttempt: { status: 'FAILED',
      finishedAt: '2026-12-10T11:58:00Z', errorCode: 'MEITUAN_DATA_HTTP_403' } } }
  assert.equal(row.view.lastAutomaticAttempt.status, 'FAILED', 'the recent-task record is not rewritten')
  assert.equal(rowState(row, todayClock).text, '今日实时三项已核验')
  assert.equal(rowState(row, todayClock).tone, 'ok')
  for (const finishedAt of ['2026-12-10T11:59:00Z', '2026-12-10T12:00:00Z']) {
    const failed = { ...row, view: { ...row.view, lastAutomaticAttempt: {
      ...row.view.lastAutomaticAttempt, finishedAt } } }
    assert.equal(rowState(failed, todayClock).text, '最近一轮失败')
    assert.equal(rowState(failed, todayClock).tone, 'error')
  }
  assert.equal(rowState({ ...row, view: { ...row.view, status: 'COLLECTION_FAILED' } }, todayClock).text, '采集未完成')
  assert.equal(rowState({ ...row, view: { ...row.view, status: 'COLLECTION_FAILED' } }, todayClock).tone, 'warning')
})

test('old and stale Meituan cards are not credited as current verified data', () => {
  const current = todayView(todayDataset)
  const oldSource = todayView({ ...todayDataset, sourceUpdatedAt: '2026-12-10T10:40:00Z' })
  assert.equal(verifiedDatasets(oldSource, todayClock).length, 0)
  assert.equal(rowState({ hotel, platformCode: 'MEITUAN', view: oldSource,
    accountError: false, cloudError: false }, todayClock).text, '今日数据待更新')
  const staleSnapshot = { ...current, latest: { ...current.latest, completedAt: '2026-12-10T08:59:00Z' } }
  assert.equal(verifiedDatasets(staleSnapshot, todayClock).length, 0)
  const priorDay = { ...current, latest: { ...current.latest, completedAt: '2026-12-09T11:59:00Z' } }
  assert.equal(verifiedDatasets(priorDay, todayClock).length, 0)
  assert.equal(rowState({ hotel, platformCode: 'MEITUAN', view: priorDay,
    accountError: false, cloudError: false }, todayClock).tone, 'warning')
})

test('Ctrip needs five current complete sources for green; partial and prior-day results remain warning', () => {
  const keys = ['inventory', 'reviews', 'traffic', 'ordersByBooking', 'ordersByArrival']
  const current = { platformCode: 'CTRIP', status: 'SESSION_SAVED', binding: { propertyName: '测试店' },
    latest: { status: 'COMPLETE', completedAt: '2026-12-10T11:59:00Z', datasets: Object.fromEntries(
      keys.map(key => [key, { status: 'COMPLETE' }])) } }
  const row = { hotel, platformCode: 'CTRIP', view: current, accountError: false, cloudError: false }
  assert.equal(verifiedDatasets(current, todayClock).length, 5)
  assert.equal(rowState(row, todayClock).tone, 'ok')
  const partial = { ...current, latest: { ...current.latest, status: 'PARTIAL',
    datasets: { ...current.latest.datasets, ordersByArrival: { status: 'PARTIAL' } } } }
  assert.equal(verifiedDatasets(partial, todayClock).length, 4)
  assert.equal(rowState({ ...row, view: partial }, todayClock).tone, 'warning')
  const priorDay = { ...current, latest: { ...current.latest, completedAt: '2026-12-09T11:59:00Z' } }
  assert.equal(verifiedDatasets(priorDay, todayClock).length, 0)
  assert.equal(rowState({ ...row, view: priorDay }, todayClock).text, '云端数据待更新')
  const oldFailure = { ...current, lastAutomaticAttempt: { status: 'FAILED', finishedAt: '2026-12-10T11:58:00Z' } }
  assert.equal(rowState({ ...row, view: oldFailure }, todayClock).tone, 'ok')
  const sameTimeFailure = { ...current, lastAutomaticAttempt: { status: 'FAILED', finishedAt: current.latest.completedAt } }
  assert.equal(rowState({ ...row, view: sameTimeFailure }, todayClock).text, '最近一轮失败')
})

test('Fliggy and Douyin ignore unrelated order and review data', () => {
  for (const platformCode of ['FLIGGY', 'DOUYIN']) {
    const trial = { ...view, platformCode }
    assert.equal(verifiedDatasets(trial).length, 0)
    assert.equal(rowState({ hotel, platformCode, view: trial, accountError: false, cloudError: false }).text,
      platformCode === 'FLIGGY' ? '登录接入测试中' : '待手动读取经营汇总')
    const html = renderToStaticMarkup(createElement(DataSummary, { view: trial }))
    assert.match(html, platformCode === 'FLIGGY' ? /经营数据采集待适配/u : /手动读取经营汇总/u)
    assert.doesNotMatch(html, /本月好评 3 条|非取消订单 20 笔|该来源已核验/u)
  }
})

const fliggy = { platformCode: 'FLIGGY', fliggyTrafficEnabled: true, binding: { propertyName: '试点门店' },
  status: 'PARTIAL', sessionId: 'interactive', latest: { status: 'PARTIAL', completedAt: '2026-12-10T16:07:00Z',
    datasets: { FLIGGY_TRAFFIC: { businessDate: '2026-12-11', sourceUpdatedAt: '2026-12-10T16:05:00Z',
      data: { metrics: [{ code: 'LIST_EXPOSURE', own: 123, peer: 120.5 }, { code: 'ONLINE_BOOKING_PEOPLE', own: 0, peer: 12.2 },
        { code: 'BOOKING_CONVERSION', own: 0, peer: 6.82 }] } } } } }

test('Fliggy traffic requires the server pilot flag and an idle verified store, with no automatic collection', () => {
  assert.equal(canReadFliggyTraffic(fliggy), true)
  assert.equal(canReadFliggyTraffic({ ...fliggy, status: 'READY' }), true)
  for (const patch of [{ status: 'STORE_UNVERIFIED' }, { status: 'STORE_CONFIRMATION_REQUIRED' }, { status: 'STORE_MISMATCH' },
    { status: 'LOGIN_REQUIRED' }, { status: 'COLLECTION_FAILED' }, { busy: true }, { lastErrorCode: 'FLIGGY_DATA_TIME_UNVERIFIED' },
    { binding: null }, { binding: { propertyName: ' ' } }, { platformCode: 'DOUYIN' }, { fliggyTrafficEnabled: undefined },
    { fliggyTrafficEnabled: false }]) assert.equal(canReadFliggyTraffic({ ...fliggy, ...patch }), false)
  for (const action of ['open', 'inspect', 'bind']) assert.equal(nextMeituanAction(action, { ...fliggy, status: 'READY' }), null)
  assert.equal(rowState({ hotel, platformCode: 'FLIGGY', view: { status: 'LOGIN_REQUIRED' } }).text, '等待官方验证')
})

test('Fliggy traffic is a partial read with source time, missing values, zero and booking people separate from orders', () => {
  const row = { platformCode: 'FLIGGY', hotel: { ...hotel, hotelCode: '009' }, view: fliggy }
  const html = renderToStaticMarkup(createElement(DataSummary, { view: fliggy }))
  assert.match(html, /飞猪流量 · 2026-12-11 · 部分采集.*00:05:00（北京时间）.*订单数尚未核验/u)
  assert.match(html, /列表页曝光人数<\/dt><dd>本店 123人 · 同行 120.5人/u)
  assert.match(html, /详情页曝光人数<\/dt><dd>—/u)
  assert.match(html, /线上预订人数<\/dt><dd>本店 0人 · 同行 12.2人/u)
  assert.match(html, /预订转化率<\/dt><dd>本店 0% · 同行 6.82%/u)
  assert.doesNotMatch(html, /已完整读取|经营数据采集待适配|自动采集|0笔/u)
  assert.equal(rowState(row).text, '2026-12-11 飞猪流量（部分）')
  assert.equal(verifiedDatasets(fliggy).join(','), '手动读取飞猪流量')
  assert.equal(lastTask(row, false).result, 'PARTIAL')
  assert.equal(lastTask(row, false).at, fliggy.latest.completedAt)
  assert.equal(lastTask(row, true).result, 'NONE')
  const failed = { ...fliggy, status: 'COLLECTION_FAILED' }
  assert.match(renderToStaticMarkup(createElement(DataSummary, { view: failed })), /本次读取失败，以下为上次结果/u)
  assert.equal(lastTask({ ...row, view: failed }, false).result, 'FAILED')
})

test('Fliggy does not render unbound, out-of-scope or invalid metrics', () => {
  const traffic = fliggy.latest.datasets.FLIGGY_TRAFFIC
  const snapshot = patch => ({ ...fliggy, latest: { ...fliggy.latest, datasets: { FLIGGY_TRAFFIC: { ...traffic, ...patch } } } })
  const sample = traffic.data.metrics[0]
  for (const invalid of [{ ...fliggy, fliggyTrafficEnabled: false }, { ...fliggy, binding: null },
    snapshot({ businessDate: '2026-12-10' }), snapshot({ sourceUpdatedAt: 'bad' }),
    ...[[], [sample, sample], [{ ...sample, own: 1.5 }], [{ ...sample, peer: null }], [{ ...sample, code: 'ORDERS' }],
      [{ code: 'BROWSE_CONVERSION', own: 0, peer: 101 }]].map(metrics => snapshot({ data: { metrics } }))]) {
    assert.equal(verifiedDatasets(invalid).length, 0)
    assert.doesNotMatch(renderToStaticMarkup(createElement(DataSummary, { view: invalid })), /<dd>|Invalid Date/u)
  }
})

const douyin = { platformCode: 'DOUYIN', sessionId: 'interactive', binding: { propertyName: '测试店' }, status: 'PARTIAL',
  latest: { status: 'PARTIAL', completedAt: '2026-12-10T16:07:00Z', datasets: { DOUYIN_HOME: {
    businessDate: '2026-12-11', sourceUpdatedAt: '2026-12-10T16:05:00Z',
    data: { dealAmount: 110.36, dealRoomNights: 3, redeemedAmount: 60, redeemedRoomNights: 2, refundAmount: 0, productVisitors: 142 },
  } } } }

test('Douyin reading is manual and restricted to a verified, idle interactive login', () => {
  assert.equal(canReadDouyinHome(douyin), true)
  assert.equal(canReadDouyinHome({ ...douyin, status: 'READY' }), true)
  for (const invalid of [{ status: 'LOGIN_REQUIRED' }, { status: 'STORE_MISMATCH' }, { status: 'STORE_UNVERIFIED' },
    { status: 'SESSION_SAVED' }, { status: 'COLLECTION_FAILED' }, { platformCode: 'FLIGGY' }, { busy: true },
    { binding: null }, { binding: { propertyName: ' ' } }, { lastErrorCode: 'DOUYIN_DATA_SCOPE_UNVERIFIED' }]) {
    assert.equal(canReadDouyinHome({ ...douyin, ...invalid }), false)
  }
  for (const action of ['open', 'inspect', 'bind']) assert.equal(nextMeituanAction(action, { ...douyin, status: 'READY' }), null)
})

test('Douyin home displays only the six dated Shanghai aggregates and records a manual partial read', () => {
  const html = renderToStaticMarkup(createElement(DataSummary, { view: douyin }))
  assert.match(html, /抖音经营汇总 · 2026-12-11.*00:05:00（北京时间）.*订单和评价明细待核验/u)
  for (const [name, value] of [['成交金额', '110.36元'], ['成交间夜', '3间夜'], ['核销金额', '60.00元'],
    ['核销间夜', '2间夜'], ['退款金额', '0.00元'], ['商品访问人数', '142人']]) {
    assert.ok(html.includes(`<dt>${name}</dt><dd>${value}</dd>`))
  }
  assert.doesNotMatch(html, /已完成采集|自动采集|已完整读取|经营数据采集待适配/u)
  const row = { platformCode: 'DOUYIN', hotel, view: douyin }
  assert.equal(rowState(row).text, '2026-12-11 经营汇总')
  assert.equal(verifiedDatasets(douyin).join(','), '手动读取经营汇总')
  assert.equal(lastTask(row, false).result, 'PARTIAL')
  assert.equal(lastTask(row, false).slot, '')
  assert.equal(lastTask(row, false).at, douyin.latest.completedAt)
  assert.equal(hasHistory(row), false)
  const failed = { ...douyin, status: 'COLLECTION_FAILED' }
  assert.match(renderToStaticMarkup(createElement(DataSummary, { view: failed })), /本次读取失败，以下为上次结果/u)
  assert.equal(lastTask({ ...row, view: failed }, false).result, 'FAILED')
})

test('Douyin withholds invalid, unbound or undated home snapshots without zero-filling', () => {
  const home = douyin.latest.datasets.DOUYIN_HOME
  const snapshot = patch => ({ ...douyin, latest: { ...douyin.latest, datasets: { DOUYIN_HOME: { ...home, ...patch } } } })
  for (const invalid of [{ ...douyin, binding: null }, { ...douyin, latest: { ...douyin.latest, status: 'COMPLETE' } },
    snapshot({ sourceUpdatedAt: 'invalid' }), snapshot({ businessDate: '2026-12-10' }), snapshot({ data: {} }),
    ...[null, '80', Infinity, -1, NaN].map(productVisitors => snapshot({ data: { ...home.data, productVisitors } }))]) {
    assert.equal(verifiedDatasets(invalid).length, 0)
    assert.doesNotMatch(renderToStaticMarkup(createElement(DataSummary, { view: invalid })), /<dd>|Invalid Date/u)
  }
})

const orderReadTime = Date.parse('2026-12-11T00:10:00+08:00')
const withDouyinOrders = (patch = {}) => ({ ...douyin, douyinOrdersEnabled: true,
  latest: { ...douyin.latest, datasets: { ...douyin.latest.datasets, DOUYIN_ORDERS: {
    status: 'COMPLETE', paginationComplete: true, businessDate: '2026-12-11', observedAt: '2026-12-10T16:06:00Z',
    data: { orderCount: 12, cancelledOrderCount: 3, netOrderCount: 9 }, ...patch,
  } } } })
const renderOrders = (view, now = orderReadTime) => renderToStaticMarkup(createElement(DataSummary, { view, now }))

test('Douyin order trial shows verified application counts separately from room nights and labels previous days', () => {
  const view = withDouyinOrders()
  const html = renderOrders(view)
  assert.match(html, /成交间夜<\/dt><dd>3间夜.*抖音预订订单 · 2026-12-11.*按申请时间统计.*00:06:00（北京时间）/u)
  assert.match(html, /预订订单数<\/dt><dd>12笔.*已取消订单<\/dt><dd>3笔.*净订单数<\/dt><dd>9笔/u)
  assert.match(html, /部分采集/u)
  assert.doesNotMatch(html, /已完整读取|历史记录|订单和评价明细待核验/u)
  const row = { hotel: { ...hotel, hotelCode: '009' }, platformCode: 'DOUYIN', view }
  assert.equal(rowState(row, orderReadTime).text, '2026-12-11 经营汇总与订单（部分）')
  assert.equal(verifiedDatasets(view, orderReadTime).join(','), '手动读取经营汇总,预订订单（按申请时间）')
  assert.equal(lastTask(row, false).result, 'PARTIAL')
  assert.match(renderOrders(view, orderReadTime + 86400000), /抖音预订订单 · 2026-12-11 · 历史记录/u)
  assert.equal(verifiedDatasets(view, orderReadTime + 86400000).join(','), '手动读取经营汇总,历史预订订单')
  const zero = renderOrders(withDouyinOrders({ data: { orderCount: 0 } }))
  assert.match(zero, /预订订单数<\/dt><dd>0笔/u)
  assert.doesNotMatch(zero, /已取消订单|净订单数/u)
})

test('Douyin withholds invalid, unpaged, mismatched, out-of-time and out-of-pilot orders without hiding valid home data', () => {
  const view = withDouyinOrders()
  const cases = [{ ...view, douyinOrdersEnabled: false }, { ...douyin, douyinOrdersEnabled: true },
    { ...view, latest: { ...view.latest, completedAt: '2026-12-10T16:11:00Z' } },
    { ...view, latest: { ...view.latest, completedAt: undefined } },
    ...[{ status: 'PARTIAL' }, { paginationComplete: false }, { paginationComplete: 1 }, { businessDate: '2026-12-10' },
      ...['invalid', '2026-12-11', '2026-12-11T00:03:00', '2026-12-10T15:55:00Z', '2026-12-10T16:07:01Z']
        .map(observedAt => ({ observedAt })),
      ...[null, '0', NaN, Infinity, -1, 0.5, 2 ** 53].map(orderCount => ({ data: { orderCount } })),
      ...[{ orderCount: 12, cancelledOrderCount: 1 }, { orderCount: 12, netOrderCount: 11 },
        { orderCount: 12, cancelledOrderCount: -1, netOrderCount: 13 }, { orderCount: 12, cancelledOrderCount: 1, netOrderCount: 10 }]
        .map(data => ({ data }))].map(withDouyinOrders)]
  for (const invalid of cases) {
    const html = renderOrders(invalid)
    assert.match(html, /成交间夜<\/dt><dd>3间夜/u)
    assert.doesNotMatch(html, /预订订单数|已取消订单|净订单数|Invalid Date/u)
    assert.equal(verifiedDatasets(invalid, orderReadTime).join(','), '手动读取经营汇总')
  }
  for (const invalid of [{ ...view, binding: null }, { ...view, latest: { ...view.latest, status: 'COMPLETE' } },
    { ...view, latest: { ...view.latest, datasets: { DOUYIN_ORDERS: view.latest.datasets.DOUYIN_ORDERS } } }]) {
    assert.doesNotMatch(renderOrders(invalid), /<dd>/u)
  }
})

test('account credential changes require both username and password; blank fields only re-enable', () => {
  assert.equal(accountUpsertFields('account', '', { enabled: true }), null)
  assert.equal(accountUpsertFields('', 'password', { enabled: true }), null)
  assert.equal(accountUpsertFields('', '', { enabled: true }), null)
  assert.equal(accountUpsertFields('', '', undefined), null)
  const pair = accountUpsertFields('  account  ', 'password', { enabled: true })
  assert.equal(pair.username, 'account')
  assert.equal(pair.password, 'password')
  assert.equal(Object.keys(accountUpsertFields('', '', { enabled: false })).length, 0)
})

test('expired, missing and other-owned sessions cannot accept interaction', () => {
  const now = Date.parse('2026-12-10T08:00:00Z')
  const session = { ...view, sessionId: 'test-session', expiresAt: '2026-12-10T08:05:00Z' }
  assert.equal(cloudInteractionReady(session, true, true, now), true)
  assert.equal(cloudInteractionReady(session, true, false, now), false)
  assert.equal(cloudInteractionReady(session, false, true, now), false)
  for (const inactive of [
    { ...session, sessionId: null },
    { ...session, status: 'SESSION_EXPIRED' },
    { ...session, status: 'OWN_SESSION_REQUIRED' },
    { ...session, status: 'UNAVAILABLE' },
    { ...session, controlledByOther: true },
    { ...session, expiresAt: '2026-12-10T07:59:59Z' },
  ]) assert.equal(cloudSessionActive(inactive, now), false)
})

test('a retained CAPTCHA frame is hidden when the interaction session expires', () => {
  const frame = 'data:image/png;base64,AAAA'
  const stale = renderToStaticMarkup(createElement(CloudFrame, { frame, active: false, label: '004 测试店' }))
  assert.match(stale, /交互窗口已失效/u)
  assert.doesNotMatch(stale, /<img|data:image\/png/u)
  const live = renderToStaticMarkup(createElement(CloudFrame, { frame, active: true, label: '004 测试店' }))
  assert.match(live, /<img/u)
})

test('late frame after input cannot overwrite the newer session sequence or frame', async () => {
  const session = { ...view, sessionId: 'session-1', nextSequence: 7 }
  const guard = createCloudResponseGuard(session)
  const frameTicket = guard.beginFrame(session.sessionId)
  let resolveFrame
  const lateFrame = new Promise(resolve => { resolveFrame = resolve })
    .then(result => guard.acceptFrame(frameTicket, result))
  const inputTicket = guard.beginCommand()
  assert.equal(frameTicket.controller.signal.aborted, true)
  assert.equal(guard.acceptCommand(inputTicket, { ...session, nextSequence: 8 }), true)
  resolveFrame({ ...session, frame: 'old-frame', nextSequence: 7 })
  assert.equal(await lateFrame, false)
  assert.equal(guard.nextSequence, 8)
  const staleTicket = guard.beginFrame(session.sessionId)
  assert.equal(guard.acceptFrame(staleTicket, { ...session, frame: 'old-frame', nextSequence: 7 }), false)
  assert.equal(guard.nextSequence, 8)
  const freshTicket = guard.beginFrame(session.sessionId)
  assert.equal(guard.acceptFrame(freshTicket, { ...session, frame: 'new-frame', nextSequence: 8 }), true)
})

test('late expired response from a previous session cannot replace a reopened session', () => {
  const first = { ...view, sessionId: 'session-1', nextSequence: 8 }
  const guard = createCloudResponseGuard(first)
  const oldFrame = guard.beginFrame(first.sessionId)
  const openTicket = guard.beginCommand()
  assert.equal(guard.acceptCommand(openTicket, { ...first, sessionId: 'session-2', nextSequence: 1 }), true)
  assert.equal(guard.acceptFrame(oldFrame, { ...first, status: 'SESSION_EXPIRED', sessionId: null }), false)
  assert.equal(guard.nextSequence, 1)
})

test('new server snapshot invalidates an older frame without losing a later same-session input sequence', () => {
  const first = { ...view, sessionId: 'session-1', nextSequence: 7 }
  const guard = createCloudResponseGuard(first)
  const frameTicket = guard.beginFrame(first.sessionId)
  const inputTicket = guard.beginCommand()
  guard.sync({ ...first, nextSequence: 7 })
  assert.equal(guard.acceptCommand(inputTicket, { ...first, nextSequence: 8 }), false)
  assert.equal(guard.nextSequence, 8)
  assert.equal(guard.acceptFrame(frameTicket, { ...first, nextSequence: 7 }), false)
  guard.sync({ ...first, sessionId: 'session-2', nextSequence: 1 })
  assert.equal(guard.nextSequence, 1)
})

test('fill-login partial response advances sequence only for its current session', () => {
  const session = { ...view, sessionId: 'session-1', nextSequence: 7 }
  const guard = createCloudResponseGuard(session)
  const oldFrame = guard.beginFrame(session.sessionId)
  const fillTicket = guard.beginCommand()
  guard.observe({ ...session, nextSequence: 7 })
  assert.equal(guard.acceptPartial(fillTicket, session.sessionId, 8), true)
  assert.equal(guard.nextSequence, 8)
  assert.equal(guard.acceptFrame(oldFrame, { ...session, nextSequence: 7 }), false)
  assert.equal(guard.acceptCommand(fillTicket, { ...session, nextSequence: 8, frame: 'fresh' }), true)
  const newTicket = guard.beginCommand()
  assert.equal(guard.acceptPartial(newTicket, 'another-session', 99), false)
  assert.equal(guard.nextSequence, 8)
})

test('fill-login request sends only the scoped platform and session action', async () => {
  const source = readFileSync(new URL('../src/api/business.ts', import.meta.url), 'utf8')
  const start = source.indexOf('export function fillOtaCloudLogin(')
  const end = source.indexOf('\nexport ', start + 1)
  assert.ok(start >= 0)
  const helper = source.slice(start, end < 0 ? undefined : end)
  const exports = {}
  let submitted
  runInNewContext(ts.transpileModule(helper, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, {
    exports,
    scopedPath: ({ hotelId }, path) => `/${hotelId}${path}`,
    writeHeaders: () => ({ 'Content-Type': 'application/json' }),
    authenticatedRequest: (path, init) => { submitted = { path, init }; return Promise.resolve({ status: 'SUCCESS', loginFillStatus: 'USERNAME_STAGE_FILLED', nextSequence: 8 }) },
  })
  const response = await exports.fillOtaCloudLogin({ hotelId: 'hotel-003', tenantId: 'tenant' }, 'FLIGGY', 'session-1')
  assert.equal(submitted.path, '/hotel-003/ota-cloud-browser')
  assert.equal(submitted.init.method, 'POST')
  assert.equal(JSON.stringify(JSON.parse(submitted.init.body)), JSON.stringify({ platformCode: 'FLIGGY', action: 'fill-login', sessionId: 'session-1' }))
  assert.equal(response.loginFillStatus, 'USERNAME_STAGE_FILLED')
})
