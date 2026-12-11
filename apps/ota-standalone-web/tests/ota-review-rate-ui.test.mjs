import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { businessCodeLabel } from '../src/ui/businessDisplay.ts'

const require = createRequire(import.meta.url)
const compiled = file => ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022 },
}).outputText
const loadPure = file => {
  const exports = {}
  runInNewContext(compiled(file), { exports, Date, Object, Map, Set, require })
  return exports
}
const dashboard = loadPure('../src/pages/otaReviewDashboard.ts')
const operating = loadPure('../src/pages/otaOperatingData.ts')
const guidance = loadPure('../src/pages/otaSourceGuidance.ts')
const panel = {}
runInNewContext(compiled('../src/pages/OtaOperatingDataPanel.tsx'), { exports: panel, Date, Intl,
  require: id => id === './otaReviewDashboard' ? dashboard
    : id === './otaOperatingData' ? operating
      : id === './otaSourceGuidance' ? guidance
        : id === '../components/ConsoleUi' ? {
          PlatformIcon: ({ name }) => createElement('span', null, name),
          Status: ({ children }) => createElement('span', null, children),
          EmptyState: ({ title }) => createElement('span', null, title),
        } : require(id),
})
let currentSources = [], stateCursor = 0
const monitor = {}
runInNewContext(compiled('../src/pages/MonitorPage.tsx'), { exports: monitor, Date, Intl, Object, Set,
  require: id => id === './otaReviewDashboard' ? dashboard
    : id === './otaSourceGuidance' ? guidance
      : id === './reportSourceAttention' ? { reportSourceGuidance: () => ({}) }
        : id === '../components/StatePanel' ? { StatePanel: () => null }
          : id === '../api/business' ? {}
            : id === 'react' ? { ...require('react'), useEffect: () => {}, useCallback: fn => fn,
              useState: initial => [stateCursor++ === 6 ? currentSources : initial, () => {}] }
              : require(id),
})
const renderPanel = sources => renderToStaticMarkup(createElement(panel.OtaOperatingDataPanel, {
  sources, canConfigure: false, onOpenSource: () => {},
}))
const renderMonitor = sources => {
  currentSources = sources; stateCursor = 0
  return renderToStaticMarkup(createElement(monitor.MonitorPage, {
    context: { tenantId: 'example-tenant', hotelId: 'example-hotel' },
    onOpenReportSources: () => {}, onOpenOtaSource: () => {},
  }))
}
const source = () => ({ sourceId: 'example-review-source', displayName: '美团评价', platformCode: 'MEITUAN',
  enabled: true, lastRefreshStatus: 'COMPLETE', lastRefreshAt: '2026-12-10T04:00:00Z',
  pollIntervalMinutes: 120, lastErrorCode: null,
  lastSummary: { observedAt: '2026-12-10T04:00:00Z', detectedDimensions: ['REVIEW'],
    reviewMetrics: { provider: 'MEITUAN', metricBasis: 'MEITUAN_STAR_THRESHOLDS',
      businessDate: '2026-12-10', businessDateBasis: 'CLOUD_REQUESTED_DATE',
      previousBusinessDate: '2026-12-09', monthStart: '2026-12-01',
      monthlyGoodCount: 37, monthlyNegativeCount: 2, yesterdayNegativeCount: 1,
      goodCountThroughPreviousBusinessDate: 35, negativeCountThroughPreviousBusinessDate: 2,
      validStayedOrderCountThroughPreviousBusinessDate: null, eligibleOtaOrderCountThroughPreviousBusinessDate: 100,
      goodRatePercent: 77.77, negativeRatePermille: 55.55, denominatorStatus: 'AVAILABLE',
      denominatorSource: 'MATCHED_OTA_ORDER_SOURCE', paginationComplete: true, fetchedPageCount: 4 },
    reviewOrderPairing: { provider: 'MEITUAN', orderCountDefinition: 'NON_CANCELED_OTA_ORDERS',
      periodStart: '2026-12-01', periodEnd: '2026-12-09', denominatorCount: 100,
      orderDataComplete: true, scoreMetricsAvailable: true, status: 'AVAILABLE' } } })

test('new order-definition state has a friendly business label', () => {
  assert.equal(businessCodeLabel('ORDER_DEFINITION_UNVERIFIED'), '入住订单口径待核验')
})

for (const [name, render] of Object.entries({ operating: renderPanel, monitor: renderMonitor })) {
  test(`${name} displays explicit previous-day good reviews without inventing an absent count`, () => {
    const value = source()
    value.lastSummary.reviewMetrics.yesterdayGoodCount = 3
    value.lastSummary.reviewMetrics.fetchedRowCount = 40
    assert.match(render([value]), /2026-12-09 发布好评<\/span><strong>3 条/u)
    delete value.lastSummary.reviewMetrics.yesterdayGoodCount
    const old = render([value])
    assert.match(old, /2026-12-09 发布好评<\/span><strong>待核验/u)
    assert.doesNotMatch(old, /2026-12-09 发布好评<\/span><strong>0 条/u)
  })

  test(`${name} hides persisted non-cancelled-order percentages while preserving review counts`, () => {
    const value = source(), before = structuredClone(value)
    const html = render([value])
    assert.match(html, /入住订单口径待核验/u)
    assert.doesNotMatch(html, /77\.77%|55\.55‰|35%|20‰/u)
    assert.match(html, /37 条/u)
    assert.match(html, /排除退款和终止订单/u)
    assert.doesNotMatch(html, /未取消订单作为分母/u)
    assert.deepEqual(value, before)
  })

  test(`${name} never renders missing pagination or an unknown review basis as a cached KPI`, () => {
    for (const mutate of [value => { delete value.lastSummary.reviewMetrics.paginationComplete },
      value => { value.lastSummary.reviewMetrics.metricBasis = 'UNKNOWN' },
      value => { value.lastSummary.reviewMetrics.denominatorStatus = 'ORDER_DEFINITION_UNVERIFIED' }]) {
      const value = source(); mutate(value)
      const html = render([value])
      assert.doesNotMatch(html, /77\.77%|55\.55‰|35%|20‰/u)
      assert.match(html, /37 条/u)
    }
  })

  test(`${name} leaves unavailable rates empty even when persisted rate fields contain zero`, () => {
    const value = source()
    Object.assign(value.lastSummary.reviewMetrics, { goodRatePercent: 0, negativeRatePermille: 0,
      monthlyGoodCount: 0, goodCountThroughPreviousBusinessDate: 0 })
    const html = render([value])
    assert.match(html, /入住订单口径待核验/u)
    assert.doesNotMatch(html, /<strong>0(?:%|‰)<\/strong>/u)
    assert.match(html, /0 条/u)
  })
}
