import { cloudBrowserRequest } from './ota-cloud-browser-client.mjs'
import { CLOUD_SOURCE_ACTOR_ID, cloudScopesForHotel } from './ota-cloud-browser-policy.mjs'

export const isMeituanLoginReviewSource = source => {
  if (source?.platformCode !== 'MEITUAN') return false
  if (/review|comment|evaluate|evaluation|评价|点评/iu.test(source.displayName ?? '')) return true
  try {
    const endpoint = new URL(source.dataEndpointUrl)
    return endpoint.origin === 'https://me.meituan.com'
      && endpoint.pathname === '/api/gw/v1/base/comments/queryGeneralCommentInfo'
  } catch { return false }
}

export const projectMeituanLoginReviewSummary = (result, businessDate) => {
  const metrics = result?.reviewMetrics
  const counts = ['monthlyGoodCount', 'monthlyNegativeCount', 'yesterdayGoodCount', 'yesterdayNegativeCount',
    'goodCountThroughPreviousBusinessDate', 'negativeCountThroughPreviousBusinessDate',
    'fetchedRowCount', 'fetchedPageCount']
  let observedAt, previousBusinessDate
  try {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(businessDate)
      || new Date(`${businessDate}T00:00:00Z`).toISOString().slice(0, 10) !== businessDate
      || typeof result?.observedAt !== 'string'
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u.test(result.observedAt)) {
      throw new Error('MEITUAN_DATA_REVIEW_RESPONSE_UNVERIFIED')
    }
    observedAt = new Date(result.observedAt).toISOString()
    previousBusinessDate = new Date(Date.parse(`${businessDate}T00:00:00Z`) - 86_400_000)
      .toISOString().slice(0, 10)
  } catch { throw new Error('MEITUAN_DATA_REVIEW_RESPONSE_UNVERIFIED') }
  if (result.httpStatus !== 200 || result.rootType !== 'OBJECT'
    || result.recordPath !== '$.data.commentList'
    || metrics?.provider !== 'MEITUAN' || metrics.businessDate !== businessDate
    || metrics.previousBusinessDate !== previousBusinessDate
    || metrics.monthStart !== `${businessDate.slice(0, 7)}-01`
    || !['PMS_CONFIRMED', 'SYSTEM_DATE_FALLBACK', 'CLOUD_REQUESTED_DATE'].includes(metrics.businessDateBasis)
    || metrics.paginationComplete !== true
    || !counts.every(key => Number.isSafeInteger(metrics[key]) && metrics[key] >= 0)
    || metrics.fetchedPageCount < 1 || metrics.fetchedPageCount > 100
    || metrics.fetchedRowCount > metrics.fetchedPageCount * 10
    || result.recordCount !== metrics.fetchedRowCount
    || (metrics.totalAllTime !== null && (!Number.isSafeInteger(metrics.totalAllTime)
      || metrics.totalAllTime < metrics.fetchedRowCount))
    || metrics.goodCountThroughPreviousBusinessDate > metrics.monthlyGoodCount
    || metrics.negativeCountThroughPreviousBusinessDate > metrics.monthlyNegativeCount
    || (previousBusinessDate >= metrics.monthStart
      && (metrics.yesterdayGoodCount > metrics.goodCountThroughPreviousBusinessDate
        || metrics.yesterdayNegativeCount > metrics.negativeCountThroughPreviousBusinessDate))
    || metrics.yesterdayGoodCount + metrics.yesterdayNegativeCount > metrics.fetchedRowCount
    || metrics.monthlyGoodCount + metrics.monthlyNegativeCount > metrics.fetchedRowCount
    || metrics.validStayedOrderCountThroughPreviousBusinessDate !== null
    || metrics.goodRatePercent !== null || metrics.negativeRatePermille !== null
    || metrics.denominatorStatus !== 'PMS_VALID_STAYED_ORDER_COUNT_UNAVAILABLE') {
    throw new Error('MEITUAN_DATA_REVIEW_RESPONSE_UNVERIFIED')
  }
  return {
    httpStatus: 200, observedAt, recordCount: metrics.fetchedRowCount,
    rootType: 'OBJECT', recordPath: '$.data.commentList',
    detectedDimensions: ['REVIEW'], detectedFields: ['commentTime', 'accurateScore'],
    reviewMetrics: {
      provider: 'MEITUAN', businessDate, businessDateBasis: metrics.businessDateBasis,
      previousBusinessDate, monthStart: metrics.monthStart,
      monthlyGoodCount: metrics.monthlyGoodCount,
      monthlyNegativeCount: metrics.monthlyNegativeCount,
      yesterdayGoodCount: metrics.yesterdayGoodCount,
      yesterdayNegativeCount: metrics.yesterdayNegativeCount,
      goodCountThroughPreviousBusinessDate: metrics.goodCountThroughPreviousBusinessDate,
      negativeCountThroughPreviousBusinessDate: metrics.negativeCountThroughPreviousBusinessDate,
      validStayedOrderCountThroughPreviousBusinessDate: null,
      goodRatePercent: null, negativeRatePermille: null,
      denominatorStatus: 'PMS_VALID_STAYED_ORDER_COUNT_UNAVAILABLE',
      totalAllTime: metrics.totalAllTime,
      fetchedRowCount: metrics.fetchedRowCount,
      fetchedPageCount: metrics.fetchedPageCount,
      paginationComplete: true,
    },
  }
}

export const collectMeituanLoginReview = async ({ hotel, businessDate, request = cloudBrowserRequest }) => {
  const scope = cloudScopesForHotel({ ...hotel, availablePlatforms: ['MEITUAN'] })
    .find(value => value.platformCode === 'MEITUAN')
  if (!scope) throw new Error('OTA_CLOUD_SCOPE_INVALID')
  const result = await request({ ...scope, actorId: CLOUD_SOURCE_ACTOR_ID,
    action: 'review-summary', businessDate }, { timeoutMs: 135_000 })
  return projectMeituanLoginReviewSummary(result, businessDate)
}
