import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = readFileSync(new URL('../src/pages/MeituanCloudPilotSummary.tsx', import.meta.url), 'utf8')
const output = ts.transpileModule(source, {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
}).outputText
const exports = {}
runInNewContext(output, {
  exports, Date, Intl,
  require: id => id === '../api/business' ? { loadOtaCloudBrowsers: async () => [] } : require(id),
})

const nowMs = Date.parse('2026-11-24T05:00:00.000Z')
const view = {
  platformCode: 'MEITUAN', status: 'SESSION_SAVED',
  lastAutomaticAttempt: { slotKey: '2026-11-24T12', attemptedAt: '2026-11-24T04:57:00.000Z', status: 'PARTIAL',
    sources: { HISTORICAL: { status: 'FAILED', errorCode: 'MEITUAN_DATA_HTTP_403' },
      TODAY: { status: 'SUCCESS', updatedAt: '2026-11-24T04:59:00.000Z' } } },
  latest: { datasets: {
    TODAY: { provider: 'MEITUAN', period: 'TODAY', businessDate: '2026-11-24',
      observedAt: '2026-11-24T04:58:00.000Z', sourceUpdatedAt: '2026-11-24T04:56:00.000Z',
      publicationStatus: 'VERIFIED_LIVE', cards: [{ id: 'PAID_ORDER_COUNT', label: '支付订单数', displayValue: '7', suffix: '单' }] },
    YESTERDAY: { provider: 'MEITUAN', period: 'YESTERDAY',
      observedAt: '2026-11-24T01:30:00.000Z', sourceUpdatedAtText: '09:00',
      publicationStatus: 'SOURCE_DATE_CONFIRMATION_REQUIRED',
      cards: [{ id: 'BROWSE_UV', label: '浏览人数', displayValue: '240', suffix: '人' }] },
  } },
}
const render = value => renderToStaticMarkup(createElement(exports.MeituanCloudPilotSummaryView, { view: value, nowMs }))

test('009 overview separates verified today and unverified yesterday with source times and per-source failure', () => {
  const html = render(view)
  assert.match(html, /美团云端试点/u)
  assert.match(html, /与 PMS 总指标、正式 OTA 经营数据分开显示/u)
  assert.match(html, /今日实时 · 已核验来源日期/u)
  assert.match(html, /支付订单数/u)
  assert.match(html, /7单/u)
  assert.match(html, /平台更新于/u)
  assert.match(html, /平台“昨日”卡片 · 来源营业日待核验/u)
  assert.match(html, /平台未提供可核验的营业日/u)
  assert.match(html, /本轮未更新：平台拒绝读取/u)
  assert.match(html, /240人/u)
  assert.match(html, /不参与 KPI 或企业微信预警/u)
})

test('previous-day snapshots and unverified live cards cannot masquerade as today or yesterday', () => {
  const stale = structuredClone(view)
  stale.latest.datasets.TODAY.publicationStatus = 'SOURCE_DATE_CONFIRMATION_REQUIRED'
  stale.latest.datasets.YESTERDAY.observedAt = '2026-11-23T01:30:00.000Z'
  const html = render(stale)
  assert.match(html, /今日尚无经核验的实时卡片/u)
  assert.match(html, /历史快照不作为昨日数据展示/u)
  assert.doesNotMatch(html, /7单|240人/u)
})

test('a captured but unverified historical card is not called a failed or verified business reading', () => {
  const captured = structuredClone(view)
  captured.lastAutomaticAttempt.sources.HISTORICAL = { status: 'CAPTURED_UNVERIFIED' }
  assert.match(render(captured), /本轮已读取，来源营业日待核验/u)
  captured.lastAutomaticAttempt.slotKey = '2026-11-23T12'
  assert.match(render(captured), /今日尚无自动采集/u)
  assert.doesNotMatch(render(captured), /本轮已更新/u)
})

test('store overview mounts pilot summary only for 009 without mixing monitor or formal OTA sources', () => {
  const page = readFileSync(new URL('../src/pages/StoreConsolePage.tsx', import.meta.url), 'utf8')
  assert.match(page, /hotel\.hotelCode === '009' \? <MeituanCloudPilotSummary key=\{contextKey\} context=\{context\}/u)
  assert.match(page, /<OtaOperatingDataPanel[\s\S]*sources=\{data\.otaSources\}/u)
  assert.match(page, /Object\.entries\(data\.monitor\?\.metrics \?\? \{\}\)/u)
})
