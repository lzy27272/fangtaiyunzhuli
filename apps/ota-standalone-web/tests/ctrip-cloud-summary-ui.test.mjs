import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { metricComponents } from './cloud-metric-components.mjs'
import { previousDayGoodCount } from '../src/pages/otaReviewDashboard.ts'

const require = createRequire(import.meta.url)
const source = readFileSync(new URL('../src/pages/OtaCloudBrowserPanel.tsx', import.meta.url), 'utf8')
  .replace('function AutomaticAttempt(', 'export function AutomaticAttempt(')
const exports = {}
runInNewContext(ts.transpileModule(source, {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
}).outputText, { exports, Date, Intl, require: id => id === '../api/business' ? {}
  : id === './otaReviewDashboard' ? { previousDayGoodCount } : metricComponents[id] ?? require(id) })
const render = view => renderToStaticMarkup(createElement(exports.CtripCloudDataSummary, { view }))
const renderAttempt = view => renderToStaticMarkup(createElement(exports.AutomaticAttempt, { view }))
const renderDataSummary = view => renderToStaticMarkup(createElement(exports.DataSummary, { view }))
const days = Array.from({ length: 30 }, (_, i) => ({
  date: new Date(Date.parse('2026-11-09T00:00:00Z') + i * 86400000).toISOString().slice(0, 10),
  pageViews: 100, visitors: 20, orders: 2, conversionPercent: 5,
}))
const fixture = () => ({ platformCode: 'CTRIP', automationEnabled: true,
  latest: { status: 'COMPLETE', completedAt: '2026-12-08T16:15:00.000Z', datasets: {
    traffic: { status: 'COMPLETE', data: { startDate: '2026-11-09', endDate: '2026-12-08',
      live: { scope: 'TODAY_LIVE', visitors: 62, competitorVisitors: 80, rank: 3, previousVisitors: 51 },
      own: structuredClone(days), competitorAverage: days.map(day => ({ ...day, pageViews: 80, visitors: 10, orders: 1, conversionPercent: 6 })) } },
    inventory: { status: 'COMPLETE', data: { startDate: '2026-12-09', endDate: '2026-12-22', rooms: [{ days: [{ available: null }] }] } },
    reviews: { status: 'COMPLETE', data: { total: 1355, rating: 4.84, location: 4.9, facilities: 4.8, service: 4.85, room: 4.82, unreplied: 0 } },
    ordersByBooking: { status: 'COMPLETE', data: { startDate: '2026-11-09', endDate: '2026-12-08', effectiveOrders: 1137, roomNights: 1533, pendingModificationOrders: 1 } },
    ordersByArrival: { status: 'PARTIAL', data: { startDate: '2026-11-09', endDate: '2026-12-08', effectiveOrders: 1087, roomNights: 1452 } },
  } },
})
const period = (html, label) => html.match(new RegExp(`<section><h6>${label}[^]*?</section>`))?.[0] ?? ''

test('Ctrip uses actual platform fields and Shanghai collection date without inventing exposure or payment metrics', () => {
  const html = render(fixture())
  assert.match(html, /携程平台口径，与美团曝光\/支付口径不同/u)
  assert.match(html, /平台实时访客 · 采集日 2026-12-09/u)
  assert.match(html, /<dt>浏览访客人数<\/dt><dd>62人/u)
  assert.match(html, /<dt>竞争圈平均访客人数<\/dt><dd>80人/u)
  assert.match(html, /<dt>平台访客排名<\/dt><dd>3<\/dd>/u)
  assert.match(html, /平台前值（日期待核）/u)
  assert.doesNotMatch(html, /<dt>曝光|支付订单数|同行排名 3\/|昨日访客 51/u)
})

const competition = () => {
  const view = fixture()
  const { data } = view.latest.datasets.traffic
  data.platform = 'Ctrip'
  data.competitionStatus = { detailConversion: 'COMPLETE', yesterdayExposure: 'COMPLETE' }
  Object.assign(data.live, { date: '2026-12-09', observedAt: '2026-12-08T16:12:00Z', visitors: 230, rank: 6,
    detailConversion: { date: '2026-12-09', value: 3.91, peer: 4.67, rank: 16,
      observedAt: '2026-12-08T16:13:00Z', sourceUpdatedAt: null } })
  data.yesterdayExposure = { date: '2026-12-08', value: 1366, peer: 906, rank: 9,
    conversionPercent: 15.3, peerConversionPercent: 15.67, conversionRank: 12,
    observedAt: '2026-12-08T16:05:00Z', sourceUpdatedAt: null }
  return view
}

test('Ctrip displays independent visitor, detail-conversion and dated list-exposure rankings', () => {
  const html = render(competition())
  const live = period(html, '平台实时访客'), conversion = period(html, 'APP 实时转化'), exposure = period(html, 'APP 列表曝光')
  assert.match(live, /访客排名<\/dt><dd>6<\/dd>/u)
  assert.match(conversion, /2026-12-09.*详情页转化率<\/dt><dd>3\.91%.*4\.67%.*转化率排名<\/dt><dd>16<\/dd>/u)
  assert.match(conversion, /平台更新时间未提供/u)
  assert.match(exposure, /2026-12-08.*1,366人.*906人.*列表曝光排名<\/dt><dd>9<\/dd>.*15\.30%.*15\.67%/u)
  assert.match(exposure, /不用于实时曝光预警/u)
  assert.match(exposure, /曝光至详情页转化率排名<\/dt><dd>12<\/dd>/u)
  const old = competition()
  delete old.latest.datasets.traffic.data.yesterdayExposure.conversionRank
  assert.match(render(old), /曝光至详情页转化率排名<\/dt><dd>待核验<\/dd>/u)
  assert.doesNotMatch(live + conversion, /1,366人|15\.30%/u)
  assert.doesNotMatch(conversion + exposure, /<dd>6<\/dd>|第\d+\/|支付订单数/u)
})

test('Ctrip cross-day, invalid or failed competitive metrics are isolated from valid visitor and trend data', () => {
  for (const change of [
    data => { data.live.detailConversion.date = '2026-12-08'; data.yesterdayExposure.date = '2026-12-09' },
    data => { data.live.detailConversion.observedAt = '2026-12-08T15:59:00Z'; data.yesterdayExposure.observedAt = '2026-12-08T16:16:00Z' },
    data => { data.live.detailConversion.sourceUpdatedAt = '2026-12-08T16:14:00Z'; data.yesterdayExposure.sourceUpdatedAt = 'invalid' },
    data => { data.competitionStatus = { detailConversion: 'READ_FAILED', yesterdayExposure: 'NOT_PROVIDED' } },
    data => { data.live.detailConversion.value = 101; data.yesterdayExposure.value = -1 },
  ]) {
    const view = competition()
    change(view.latest.datasets.traffic.data)
    const html = render(view)
    assert.match(html, /230人.*访客排名<\/dt><dd>6<\/dd>.*采集日前30天/u)
    assert.doesNotMatch(html, /3\.91%|<dd>16<\/dd>|1,366人|<dd>9<\/dd>/u)
  }
})

test('independent Ctrip data survives a partial read and missing ranks stay unknown on valid zeroes', () => {
  const view = competition()
  const traffic = view.latest.datasets.traffic
  traffic.status = 'PARTIAL'
  delete traffic.data.live.visitors
  Object.assign(traffic.data.live.detailConversion, { value: 0, peer: null, rank: 0 })
  Object.assign(traffic.data.yesterdayExposure, { value: 0, rank: null })
  const html = render(view)
  assert.doesNotMatch(html, /平台访客排名/u)
  assert.match(html, /详情页转化率<\/dt><dd>0\.00%.*详情页转化率排名<\/dt><dd>未提供/u)
  assert.match(html, /列表曝光人数<\/dt><dd>0人.*列表曝光排名<\/dt><dd>未提供/u)
  assert.match(html, /采集日前30天/u)
})

test('historical totals and daily averages cover the same exact dates; cross-day rates are not averaged', () => {
  const html = render(fixture())
  const week = period(html, '采集日前7天'), month = period(html, '采集日前30天'), yesterday = period(html, '采集日前一天')
  assert.match(week, /2026-12-02 至 2026-12-08/u)
  assert.match(week, /<dt>浏览次数<\/dt><dd>700次/u)
  assert.match(week, /本店日均 100次 · 竞争圈日均 80次/u)
  assert.match(month, /<dt>浏览次数<\/dt><dd>3,000次/u)
  assert.match(week, /<dt>平台转化率<\/dt><dd>—<\/dd>/u)
  assert.match(week, /未核验跨日口径，不平均每日转化率/u)
  assert.match(yesterday, /<dt>平台转化率<\/dt><dd>5%<\/dd>/u)
  assert.match(yesterday, /竞争圈 6%/u)
})

test('missing values, missing dates and duplicate dates do not turn into period zeros or shorter-window totals', () => {
  for (const change of [
    data => { data.own.at(-1).visitors = null },
    data => { data.own.pop() },
    data => { data.own[data.own.length - 2].date = data.own.at(-1).date },
  ]) {
    const view = fixture()
    change(view.latest.datasets.traffic.data)
    const week = period(render(view), '采集日前7天')
    assert.match(week, /<dt>浏览访客人数<\/dt><dd>—人/u)
    assert.match(week, /本店日均 —人 · 竞争圈日均 10人/u)
    assert.doesNotMatch(week, /<dt>浏览访客人数<\/dt><dd>0人/u)
  }
})

test('verified zero stays zero while inventory nulls and unavailable dataset fields stay unknown', () => {
  const view = fixture()
  view.latest.datasets.traffic.data.own.at(-1).orders = 0
  view.latest.datasets.traffic.data.own.at(-1).conversionPercent = 0
  view.latest.datasets.traffic.data.live.visitors = 0
  view.latest.datasets.traffic.data.live.rank = 0
  const html = render(view), yesterday = period(html, '采集日前一天')
  assert.match(yesterday, /<dt>平台订单数<\/dt><dd>0单/u)
  assert.match(yesterday, /<dt>平台转化率<\/dt><dd>0%/u)
  assert.match(html, /<dt>平台访客排名<\/dt><dd>—<\/dd>/u)
  assert.match(html, /渠道未启用可售数量时不显示为0，也不作为实体房量/u)
  assert.match(html, /待处理修改单 — 笔/u)
})

test('order scope and review count stay distinct from Ctrip-only channel and actual stayed KPI', () => {
  const html = render(fixture())
  assert.match(html, /携程商家后台全部渠道订单/u)
  assert.match(html, /已确认\/入住订单 1,137 笔，预订间夜 1,533；待处理修改单 1 笔/u)
  assert.match(html, /不是实际入住KPI分母/u)
  assert.match(html, /累计点评 1,355 条；累计值不是当月好评数量/u)
  assert.match(html, /<dt>未回复点评<\/dt><dd>0条/u)
  assert.doesNotMatch(html, /本月好评 1,355|携程订单 1,137/u)
})

test('failed traffic is never rendered as complete card values and another platform is not rendered as Ctrip', () => {
  const view = fixture()
  view.latest.datasets.traffic.status = 'FAILED'
  view.latest.datasets.traffic.error = 'CTRIP_DATA_LOGIN_REQUIRED'
  const html = render(view)
  assert.match(html, /携程登录已失效/u)
  assert.doesNotMatch(html, /平台实时访客|62人/u)
  assert.equal(render({ ...view, platformCode: 'MEITUAN' }), '')
})

test('automatic attempt describes all five Ctrip sources and partial order coverage', () => {
  const html = renderAttempt({ ...fixture(), lastAutomaticAttempt: {
    attemptedAt: '2026-12-09T10:15:00Z', status: 'PARTIAL', sources: {
      inventory: { status: 'SUCCESS' }, reviews: { status: 'SUCCESS' }, traffic: { status: 'SUCCESS' },
      ordersByBooking: { status: 'PARTIAL' }, ordersByArrival: { status: 'FAILED', errorCode: 'CTRIP_DATA_DATE_MISMATCH' },
    },
  } })
  assert.match(html, /本轮部分数据已更新/u)
  assert.match(html, /房态已更新；评价汇总已更新；流量与竞争圈已更新/u)
  assert.match(html, /预订日期订单部分已读取，完整性待核对/u)
  assert.match(html, /入住日期订单未更新：携程返回的数据日期/u)
  assert.doesNotMatch(html, /曝光|支付|试点数据/u)
})

test('Meituan automatic reviews distinguish an updated daily snapshot from a reused current one', () => {
  const view = { platformCode: 'MEITUAN', automationEnabled: true, lastAutomaticAttempt: {
    attemptedAt: '2026-12-11T04:25:00Z', status: 'PARTIAL', sources: { REVIEWS: { status: 'SUCCESS' } },
  } }
  assert.match(renderAttempt(view), /评价日快照已更新/u)
  view.lastAutomaticAttempt.sources.REVIEWS.status = 'SKIPPED_CURRENT'
  const reused = renderAttempt(view)
  assert.match(reused, /评价日快照今日已核验，沿用已采结果/u)
  assert.doesNotMatch(reused, /评价日快照已更新|评价日快照未更新/u)
})

test('cloud review counts retain the explicit publish date and leave old missing counts unknown', () => {
  const reviews = { provider: 'MEITUAN', businessDate: '2026-12-11', previousBusinessDate: '2026-12-10',
    monthlyGoodCount: 3, goodCountThroughPreviousBusinessDate: 2, fetchedRowCount: 10,
    fetchedPageCount: 1, paginationComplete: true }
  const view = { platformCode: 'MEITUAN', latest: { status: 'PARTIAL', datasets: {
    reviews: { status: 'COMPLETE', businessDate: '2026-12-11', reviewMetrics: reviews },
  } } }
  assert.match(renderDataSummary(view), /2026-12-10 发布好评 待核验/u)
  reviews.yesterdayGoodCount = 0
  assert.match(renderDataSummary(view), /2026-12-10 发布好评 0 条/u)
  reviews.previousBusinessDate = '2026-12-09'
  assert.match(renderDataSummary(view), /2026-12-09 发布好评 待核验/u)
})
