import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { channelCoverage } from '../../../tools/uat/ota-channel-metrics.mjs'

const require = createRequire(import.meta.url)
function load(file, dependencies = {}) {
  const exports = {}
  const source = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, URLSearchParams, Date, Intl, require: id => dependencies[id] ?? require(id) })
  return exports
}
const { HistoryRows } = load('pages/ChannelHistoryPanel.tsx', { '../api/channelHistory': {} })
const render = history => renderToStaticMarkup(createElement(HistoryRows, { history }))
const date = '2026-12-14'
const ctrip = { platformCode: 'CTRIP', businessDate: date, status: 'AVAILABLE', live: [], daily: [] }
const meituan = { ...ctrip, platformCode: 'MEITUAN' }
const snapshot = (platform, data, yesterday = false) => {
  const collectedAt = yesterday ? '2026-12-15T01:01:00Z' : '2026-12-14T12:52:00Z'
  const metrics = data.map(([id, unit, value, peer, rank, rankTotal = null]) => ({
    id, unit, value, peer, rank, rankTotal, businessDate: date, period: yesterday ? 'YESTERDAY' : 'TODAY',
    sourceUpdatedAt: null, collectedAt, freshness: yesterday ? 'HISTORICAL' : 'COLLECTION_TIME_ONLY',
  }))
  return { metrics, collectedAt, coverage: channelCoverage(platform.platformCode, metrics, { yesterday }) }
}

test('history reader scopes by hotel and selects exactly one matching platform and day', async () => {
  const signal = new AbortController().signal
  const context = { tenantId: 't1', hotelId: 'h1' }
  let rows = [ctrip, meituan]
  const { loadChannelHistory } = load('api/channelHistory.ts', { './business': {
    scopedPath: (scope, suffix) => { assert.equal(scope, context); return '/t1/h1' + suffix },
    authenticatedRequest: (path, options) => {
      assert.equal(path, '/t1/h1/ota-channel-history?date=' + date)
      assert.equal(options.signal, signal)
      return rows
    },
  } })
  const read = () => loadChannelHistory(context, 'CTRIP', date, signal)
  assert.equal(await read(), ctrip)
  const optional = () => loadChannelHistory(context, 'MEITUAN', date, signal, {optionalChannel:true})
  rows = [ctrip]
  assert.equal((await optional()).status, 'NOT_BOUND')
  for (rows of [[{ ...meituan, businessDate: '2026-12-13' }], [meituan, meituan]]) {
    await assert.rejects(optional(), /暂不可用/u)
  }
  for (rows of [[meituan], [{ ...ctrip, businessDate: '2026-12-13' }], [ctrip, ctrip], [{ ...ctrip, daily: null }]]) {
    await assert.rejects(read(), /暂不可用/u)
  }
})

test('Ctrip day view labels separately collected daily exposure, visitors and detail conversion', () => {
  const live = snapshot(ctrip, [['APP_VISITORS', 'PEOPLE', 230, 178, 6], ['APP_DETAIL_CONVERSION', 'PERCENT', 3.91, 4.67, 16]])
  const daily = snapshot(ctrip, [['APP_LIST_EXPOSURE', 'PEOPLE', 1366, 906, 9], ['APP_EXPOSURE_CONVERSION', 'PERCENT', 15.3, 15.67, null]], true)
  const html = render({ ...ctrip, live: [live], daily: [daily] })
  assert.match(html, /APP 访客人数.*230 人.*第 6 名.*仅有采集时间.*APP 详情页转化率.*3\.91%.*第 16 名/u)
  assert.match(html, /列表曝光日报.*1,366 人.*第 9 名.*历史日报.*15\.30%.*15\.67%.*未提供/u)
  daily.metrics[0].businessDate = '2026-12-13'
  live.metrics[1].period = 'YESTERDAY'
  const mismatched = render({ ...ctrip, live: [live], daily: [daily] })
  assert.doesNotMatch(mismatched, /1,366 人|第 9 名|3\.91%|第 16 名/u)
})

test('Meituan separates order and conversion ranks, reports missing fields and never displays an unbound store', () => {
  const live = [snapshot(meituan, [['PAID_ORDER_COUNT', 'ORDERS', 17, 17.14, 10, 21],
    ['PAY_ORDER_CNT_UV', 'PERCENT', 9.14, 7, 4, 21], ['EXPOSURE_TO_BROWSE', 'PERCENT', 0, null, null]])]
  const html = render({ ...meituan, live, status: 'WRITE_FAILED' })
  assert.match(html, /记录保存失败.*曝光人数.*读取失败/u)
  assert.match(html, /支付订单数.*17 单.*10\/21.*0\.00%.*未提供.*支付转化率.*9\.14%.*7\.00%.*4\/21/u)
  assert.match(render(ctrip), /暂无采集记录/u)
  for (const status of ['NOT_BOUND', 'UNAVAILABLE']) {
    assert.doesNotMatch(render({ ...meituan, live, status }), /17 单|4\/21|暂无采集记录/u)
  }
})
