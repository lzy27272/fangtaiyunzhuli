import assert from 'node:assert/strict'
import test from 'node:test'
import { projectMeituanLoginReviewSummary } from '../../../tools/uat/meituan-login-review.mjs'

import {
  buildOtaHotelReviewDashboard,
  isOtaDashboardSource,
  previousDayGoodCount,
  projectOtaReviewRates,
} from '../src/pages/otaReviewDashboard.ts'

test('previous-day good reviews require explicit complete counts and the matching published date', () => {
  const metrics = { provider: 'MEITUAN', businessDate: '2026-12-01', previousBusinessDate: '2026-11-30',
    yesterdayGoodCount: 3, fetchedRowCount: 8, paginationComplete: true }
  assert.equal(previousDayGoodCount(metrics), 3)
  assert.equal(previousDayGoodCount({ ...metrics, yesterdayGoodCount: 0 }), 0)
  for (const patch of [{ yesterdayGoodCount: undefined }, { yesterdayGoodCount: null },
    { yesterdayGoodCount: -1 }, { yesterdayGoodCount: 9 }, { paginationComplete: false },
    { previousBusinessDate: '2026-11-29' }, { provider: 'DOUYIN' }, { businessDate: '2026-02-30' }]) {
    assert.equal(previousDayGoodCount({ ...metrics, ...patch }), null)
  }
})

const reviewSource = ({
  provider,
  monthlyGoodCount,
  goodThroughPrevious,
  monthlyNegativeCount,
  negativeThroughPrevious,
  yesterdayNegativeCount,
  denominatorCount,
  observedAt,
}) => ({
  sourceId: `${provider}-review`,
  displayName: `${provider}评价`,
  platformCode: provider,
  portalUrl: '',
  dataEndpointUrl: '',
  requestMethod: 'GET',
  requestPayloadJson: '',
  pollIntervalMinutes: 120,
  enabled: true,
  cookieConfigured: true,
  cookieUpdatedAt: null,
  credentialsConfigured: false,
  credentialsUpdatedAt: null,
  loginMode: 'CONTROLLED_LOGIN_PENDING',
  loginExecutionEnabled: false,
  lastRefreshStatus: 'COMPLETE',
  lastRefreshAt: observedAt,
  lastErrorCode: null,
  rowVersion: 1,
  lastSummary: {
    observedAt,
    httpStatus: 200,
    rootType: 'OBJECT',
    recordPath: '$.rows',
    recordCount: monthlyGoodCount + monthlyNegativeCount,
    detectedDimensions: ['REVIEW'],
    detectedFields: ['score'],
    reviewMetrics: {
      provider,
      metricBasis: provider === 'DOUYIN' ? 'DOUYIN_NATIVE_ATTITUDE'
        : provider === 'FLIGGY' ? 'FLIGGY_STAR_THRESHOLDS' : 'MEITUAN_STAR_THRESHOLDS',
      businessDate: '2026-08-17',
      businessDateBasis: 'PMS_CONFIRMED',
      previousBusinessDate: '2026-08-16',
      monthStart: '2026-08-01',
      monthlyGoodCount,
      monthlyNegativeCount,
      yesterdayNegativeCount,
      goodCountThroughPreviousBusinessDate: goodThroughPrevious,
      negativeCountThroughPreviousBusinessDate: negativeThroughPrevious,
      validStayedOrderCountThroughPreviousBusinessDate: null,
      eligibleOtaOrderCountThroughPreviousBusinessDate: denominatorCount,
      goodRatePercent: null,
      negativeRatePermille: null,
      denominatorSource: 'MATCHED_OTA_ORDER_SOURCE',
      denominatorStatus: 'AVAILABLE',
      totalAllTime: null,
      fetchedRowCount: 100,
      fetchedPageCount: 10,
      paginationComplete: true,
    },
    reviewOrderPairing: {
      provider,
      orderSourceId: `${provider}-order`,
      orderCountDefinition: 'NON_CANCELED_OTA_ORDERS',
      periodStart: '2026-08-01',
      periodEnd: '2026-08-16',
      denominatorCount,
      orderDataComplete: true,
      scoreMetricsAvailable: true,
      status: 'AVAILABLE',
    },
  },
})

test('hotel review dashboard preserves channel counts but cannot use non-cancelled orders as stayed-order denominators', () => {
  const dashboard = buildOtaHotelReviewDashboard([
    reviewSource({
      provider: 'MEITUAN',
      monthlyGoodCount: 38,
      goodThroughPrevious: 36,
      monthlyNegativeCount: 1,
      negativeThroughPrevious: 1,
      yesterdayNegativeCount: 0,
      denominatorCount: 309,
      observedAt: '2026-08-17T10:00:00.000Z',
    }),
    reviewSource({
      provider: 'FLIGGY',
      monthlyGoodCount: 53,
      goodThroughPrevious: 50,
      monthlyNegativeCount: 2,
      negativeThroughPrevious: 1,
      yesterdayNegativeCount: 0,
      denominatorCount: 265,
      observedAt: '2026-08-17T11:00:00.000Z',
    }),
  ])

  assert.equal(dashboard.channels.length, 2)
  assert.equal(dashboard.monthlyGoodCount, 91)
  assert.equal(dashboard.monthlyNegativeCount, 3)
  assert.equal(dashboard.yesterdayNegativeCount, 0)
  assert.equal(dashboard.goodRatePercent, null)
  assert.equal(dashboard.negativeRatePermille, null)
  assert.equal(dashboard.rateStatus, 'ORDER_DEFINITION_UNVERIFIED')
})

test('hotel review dashboard fails closed when any channel denominator is unavailable', () => {
  const ready = reviewSource({
    provider: 'MEITUAN',
    monthlyGoodCount: 38,
    goodThroughPrevious: 36,
    monthlyNegativeCount: 1,
    negativeThroughPrevious: 1,
    yesterdayNegativeCount: 0,
    denominatorCount: 309,
    observedAt: '2026-08-17T10:00:00.000Z',
  })
  const unavailable = reviewSource({
    provider: 'FLIGGY',
    monthlyGoodCount: 53,
    goodThroughPrevious: 50,
    monthlyNegativeCount: 2,
    negativeThroughPrevious: 1,
    yesterdayNegativeCount: 0,
    denominatorCount: 265,
    observedAt: '2026-08-17T11:00:00.000Z',
  })
  unavailable.lastSummary.reviewOrderPairing.status = 'ORDER_SOURCE_MISSING'
  unavailable.lastSummary.reviewMetrics.denominatorStatus = 'ORDER_SOURCE_MISSING'

  const dashboard = buildOtaHotelReviewDashboard([ready, unavailable])
  assert.equal(dashboard.monthlyGoodCount, 91)
  assert.equal(dashboard.goodRatePercent, null)
  assert.equal(dashboard.negativeRatePermille, null)
  assert.equal(dashboard.rateStatus, 'ORDER_DEFINITION_UNVERIFIED')
})

const cachedSource = () => reviewSource({ provider: 'MEITUAN', monthlyGoodCount: 38,
  goodThroughPrevious: 36, monthlyNegativeCount: 1, negativeThroughPrevious: 1,
  yesterdayNegativeCount: 0, denominatorCount: 309, observedAt: '2026-08-17T10:00:00.000Z' })

test('legacy cached AVAILABLE and percentages cannot escape through dashboard channels or be recomputed for KPI', () => {
  const source = cachedSource()
  source.lastSummary.reviewMetrics.goodRatePercent = 11.65
  source.lastSummary.reviewMetrics.negativeRatePermille = 3.24
  const before = structuredClone(source)
  const dashboard = buildOtaHotelReviewDashboard([source])
  assert.equal(dashboard.goodRatePercent, null)
  assert.equal(dashboard.negativeRatePermille, null)
  assert.equal(dashboard.channels[0].metrics.goodRatePercent, null)
  assert.equal(dashboard.channels[0].source.lastSummary.reviewMetrics.goodRatePercent, null)
  assert.equal(dashboard.channels[0].metrics.denominatorStatus, 'ORDER_DEFINITION_UNVERIFIED')
  assert.equal(dashboard.channels[0].pairing.status, 'ORDER_DEFINITION_UNVERIFIED')
  assert.equal(dashboard.channels[0].source.lastSummary.reviewOrderPairing.status, 'ORDER_DEFINITION_UNVERIFIED')
  assert.deepEqual(source, before)
  assert.equal(source.lastSummary.reviewOrderPairing.denominatorCount, 309)
})

test('a bare validStayed count cannot revive a cached KPI without independent order-definition evidence', () => {
  const source = cachedSource()
  delete source.lastSummary.reviewOrderPairing
  delete source.lastSummary.reviewMetrics.denominatorSource
  source.lastSummary.reviewMetrics.validStayedOrderCountThroughPreviousBusinessDate = 309
  source.lastSummary.reviewMetrics.goodRatePercent = 11.65
  const projection = projectOtaReviewRates(source)
  assert.equal(projection.status, 'ORDER_DEFINITION_UNVERIFIED')
  assert.equal(projection.goodRatePercent, null)
  assert.equal(buildOtaHotelReviewDashboard([source]).goodRatePercent, null)
})

test('missing review pagination, unknown score basis and unverified cached rates never become KPI', async t => {
  for (const [name, mutate] of Object.entries({
    missingPagination: source => { delete source.lastSummary.reviewMetrics.paginationComplete },
    incompletePagination: source => { source.lastSummary.reviewMetrics.paginationComplete = false },
    unknownBasis: source => { source.lastSummary.reviewMetrics.metricBasis = 'UNKNOWN' },
    missingBasis: source => { delete source.lastSummary.reviewMetrics.metricBasis },
  })) await t.test(name, () => {
    const source = cachedSource()
    delete source.lastSummary.reviewOrderPairing
    source.lastSummary.reviewMetrics.denominatorStatus = 'ORDER_SOURCE_MISSING'
    source.lastSummary.reviewMetrics.goodRatePercent = 99.99
    mutate(source)
    const projection = projectOtaReviewRates(source)
    assert.equal(projection.goodRatePercent, null)
    assert.equal(projection.negativeRatePermille, null)
    assert.equal(projection.status, 'ORDER_SOURCE_MISSING')
    assert.equal(buildOtaHotelReviewDashboard([source]).goodRatePercent, null)
  })
})

test('real verified cloud review projection without metricBasis preserves the missing stayed-order denominator reason', () => {
  const source = cachedSource()
  const metrics = { ...source.lastSummary.reviewMetrics,
    yesterdayGoodCount: 0,
    denominatorStatus: 'PMS_VALID_STAYED_ORDER_COUNT_UNAVAILABLE' }
  const result = projectMeituanLoginReviewSummary({ httpStatus: 200, rootType: 'OBJECT',
    recordPath: '$.data.commentList', recordCount: metrics.fetchedRowCount,
    observedAt: source.lastSummary.observedAt, reviewMetrics: metrics }, metrics.businessDate)
  assert.equal(result.reviewMetrics.paginationComplete, true)
  assert.equal(Object.hasOwn(result.reviewMetrics, 'metricBasis'), false)
  assert.equal(result.reviewMetrics.validStayedOrderCountThroughPreviousBusinessDate, null)
  source.lastSummary = { ...source.lastSummary, ...result }
  delete source.lastSummary.reviewOrderPairing
  const projection = projectOtaReviewRates(source)
  assert.equal(projection.status, 'PMS_VALID_STAYED_ORDER_COUNT_UNAVAILABLE')
  assert.equal(projection.goodRatePercent, null)
  assert.equal(projection.negativeRatePermille, null)
  assert.equal(buildOtaHotelReviewDashboard([source]).channels[0].metrics.denominatorStatus,
    'PMS_VALID_STAYED_ORDER_COUNT_UNAVAILABLE')
})

test('explicit server unavailable reasons outrank missing score basis and legacy cached pairing availability', () => {
  for (const status of ['PMS_VALID_STAYED_ORDER_COUNT_UNAVAILABLE', 'ORDER_SOURCE_MISSING',
    'ORDER_DATA_INCOMPLETE', 'ORDER_DEFINITION_UNVERIFIED', 'REVIEW_SCORE_METRICS_UNAVAILABLE', 'PERIOD_MISMATCH']) {
    const source = cachedSource()
    delete source.lastSummary.reviewMetrics.metricBasis
    source.lastSummary.reviewMetrics.denominatorStatus = status
    source.lastSummary.reviewMetrics.goodRatePercent = 99.99
    const projection = projectOtaReviewRates(source)
    assert.equal(projection.status, status)
    assert.equal(projection.goodRatePercent, null)
    assert.equal(projection.negativeRatePermille, null)
  }
})

test('unavailable and zero denominators keep rates null while preserving real zero review counts', () => {
  const source = cachedSource()
  Object.assign(source.lastSummary.reviewMetrics, { monthlyGoodCount: 0, goodCountThroughPreviousBusinessDate: 0,
    monthlyNegativeCount: 0, negativeCountThroughPreviousBusinessDate: 0, denominatorStatus: 'ZERO_DENOMINATOR',
    goodRatePercent: 0, negativeRatePermille: 0 })
  Object.assign(source.lastSummary.reviewOrderPairing, { denominatorCount: 0, status: 'ZERO_DENOMINATOR' })
  const dashboard = buildOtaHotelReviewDashboard([source])
  assert.equal(dashboard.monthlyGoodCount, 0)
  assert.equal(dashboard.goodRatePercent, null)
  assert.equal(dashboard.negativeRatePermille, null)
  assert.equal(dashboard.rateStatus, 'ORDER_DEFINITION_UNVERIFIED')
})

test('order-only sources are hidden from the OTA operating dashboard', () => {
  assert.equal(isOtaDashboardSource({
    displayName: '飞猪订单',
    lastSummary: { providerDataset: { dataset: 'ORDER' } },
  }), false)
  assert.equal(isOtaDashboardSource({
    displayName: '飞猪评价',
    lastSummary: { providerDataset: { dataset: 'REVIEW' } },
  }), true)
  assert.equal(isOtaDashboardSource({
    displayName: '美团实时排名',
    lastSummary: null,
  }), true)
})
