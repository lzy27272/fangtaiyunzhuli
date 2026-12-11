import test from 'node:test'
import assert from 'node:assert/strict'
import { collectMeituanLoginReview, isMeituanLoginReviewSource, projectMeituanLoginReviewSummary } from '../../../tools/uat/meituan-login-review.mjs'
import { CLOUD_SOURCE_ACTOR_ID } from '../../../tools/uat/ota-cloud-browser-policy.mjs'
import { otaSourcePollingDue } from '../../../tools/uat/ota-source-schedule.mjs'
import { summarizeMeituanCommentPages } from '../../../tools/uat/meituan-comment-browser-collector.mjs'

test('a Meituan review source selects the saved login without reading its legacy endpoint or credentials', async () => {
  const source = { platformCode: 'MEITUAN', displayName: '美团评价数据', dataEndpointUrl: '', enabled: true, pollIntervalMinutes: 120 }
  assert.equal(isMeituanLoginReviewSource(source), true)
  assert.equal(isMeituanLoginReviewSource({ ...source, displayName: '美团订单数据' }), false)
  assert.equal(isMeituanLoginReviewSource({ ...source, platformCode: 'CTRIP' }), false)
  assert.equal(otaSourcePollingDue(source), true)
  const businessDate = '2026-12-09'
  const metrics = summarizeMeituanCommentPages({ businessDate, businessDateBasis: 'CLOUD_REQUESTED_DATE',
    pages: [{ total: 1, rows: [{ commentTime: Date.parse('2026-12-08T08:00:00Z'), score: 48 }] }] })
  const result = await collectMeituanLoginReview({ businessDate,
    hotel: { tenantId: '10000000-0000-4000-8000-000000000001', hotelId: '20000000-0000-4000-8000-000000000021',
      hotelCode: '021', hotelName: 'Synthetic review hotel' },
    request: async body => {
      assert.equal(body.action, 'review-summary')
      assert.equal(body.actorId, CLOUD_SOURCE_ACTOR_ID)
      assert.equal(body.businessDate, businessDate)
      assert.equal(body.store.code, '021')
      for (const field of ['cookie', 'credentials', 'url', 'dataEndpointUrl', 'sessionId']) assert.equal(Object.hasOwn(body, field), false)
      return { httpStatus: 200, observedAt: '2026-12-09T03:45:00Z', rootType: 'OBJECT',
        recordPath: '$.data.commentList', recordCount: 1, reviewMetrics: { ...metrics, guestName: 'must be discarded' } }
    } })
  assert.deepEqual(result.reviewMetrics, metrics)
})

test('a successful telemetry response cannot become a login review summary', async () => {
  const hotel = { tenantId: '10000000-0000-4000-8000-000000000001', hotelId: '6a3cc0e8-7915-45dd-abe2-52aba7ae6ab9' }
  await assert.rejects(collectMeituanLoginReview({ hotel, businessDate: '2026-12-09',
    request: async () => ({ httpStatus: 200, observedAt: '2026-12-09T03:45:00Z', recordCount: 0 }) }), /RESPONSE_UNVERIFIED/)
})

test('month-first login projection keeps yesterday counts outside current month and rejects missing count', () => {
  const metrics = summarizeMeituanCommentPages({ businessDate: '2026-12-01',
    pages: [{ total: 3, rows: [
      { commentTime: Date.parse('2026-12-01T02:00:00Z'), score: 50 },
      { commentTime: Date.parse('2026-11-30T02:00:00Z'), score: 48 },
      { commentTime: Date.parse('2026-11-30T01:00:00Z'), score: 29 },
    ] }] })
  const raw = { observedAt: '2026-12-01T03:45:00Z', httpStatus: 200, rootType: 'OBJECT',
    recordPath: '$.data.commentList', recordCount: 3, reviewMetrics: metrics }
  const projected = projectMeituanLoginReviewSummary(raw, '2026-12-01')
  assert.equal(projected.reviewMetrics.monthlyGoodCount, 1)
  assert.equal(projected.reviewMetrics.goodCountThroughPreviousBusinessDate, 0)
  assert.equal(projected.reviewMetrics.yesterdayGoodCount, 1)
  assert.equal(projected.reviewMetrics.yesterdayNegativeCount, 1)
  assert.equal(projected.reviewMetrics.goodRatePercent, null)
  const missing = { ...raw, reviewMetrics: { ...metrics } }
  delete missing.reviewMetrics.yesterdayGoodCount
  assert.throws(() => projectMeituanLoginReviewSummary(missing, '2026-12-01'), /RESPONSE_UNVERIFIED/)
  assert.throws(() => projectMeituanLoginReviewSummary({ ...raw,
    reviewMetrics: { ...metrics, yesterdayGoodCount: -1 } }, '2026-12-01'), /RESPONSE_UNVERIFIED/)
})
