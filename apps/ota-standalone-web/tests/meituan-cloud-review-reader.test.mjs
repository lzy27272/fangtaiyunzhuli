import test from 'node:test'
import assert from 'node:assert/strict'
import { collectMeituanReviews } from '../../../tools/labs/ota-browser/meituan-data-engine.mjs'

const scope = { poiId: '1234567', partnerId: '7654321', propertyName: '合成测试酒店' }
const day = value => Date.parse(`${value}T12:00:00+08:00`)
const row = (id, date, accurateScore = 48, poiName = scope.propertyName) => ({
  id, poiName, accurateScore, commentTime: day(date), consumeTime: day(date),
  userName: 'PRIVATE_GUEST', comment: 'PRIVATE_COMMENT',
})
const responseFor = (frame, offset, rows, { total = 12, status = 200 } = {}) => {
  const url = new URL('https://me.meituan.com/api/gw/v1/base/comments/queryGeneralCommentInfo')
  for (const [key, value] of Object.entries({ poiId: scope.poiId, partnerId: scope.partnerId,
    offset, limit: 10, replyType: 0, mtgsig: 'PRIVATE_SIGNATURE' })) url.searchParams.set(key, value)
  return { url: () => url.href, status: () => status, headers: () => ({}),
    request: () => ({ method: () => 'GET', frame: () => frame }),
    body: async () => Buffer.from(JSON.stringify({ code: 10000,
      data: { total, offset, limit: 10, commentList: rows } })) }
}
const fakePage = makeResponses => {
  const calls = [], waiters = []
  let responses
  const emit = response => {
    for (const waiter of waiters.splice(0)) {
      if (waiter.predicate(response)) waiter.resolve(response)
      else waiter.reject(new Error('TEST_RESPONSE_UNEXPECTED'))
    }
  }
  const frame = { url: () => 'https://me.meituan.com/ebooking/merchant/comment-manage-react#/home',
    locator: selector => ({ click: async () => {
      assert.equal(selector, 'li.mtd-prime-pagination-next[title="下一页"]')
      calls.push('next')
      emit(responses[calls.filter(call => call === 'next').length])
    } }) }
  responses = makeResponses(frame)
  const locator = name => ({ filter: () => ({
    first: () => ({ locator: () => ({ click: async () => {
      calls.push(name === '工作台' ? 'return' : 'root')
    } }) }),
    last: () => ({ locator: () => ({ click: async () => { calls.push('review'); emit(responses[0]) } }) }),
  }) })
  const page = { getByText: locator,
    waitForResponse: predicate => new Promise((resolve, reject) => waiters.push({ predicate, resolve, reject })) }
  return { page, frame, emit, calls }
}
const collect = fixture => collectMeituanReviews({ page: fixture.page, scope,
  businessDate: '2026-12-09', assertScope: async () => { fixture.calls.push('scope') },
  now: () => new Date('2026-12-09T02:00:00Z') })

test('cloud reader follows official review UI, reaches month boundary and returns only summary', async () => {
  const fixture = fakePage(frame => [
    responseFor(frame, 1, Array.from({ length: 10 }, (_, index) =>
      row(index + 1, '2026-12-08', index === 1 ? 47.5 : 48))),
    responseFor(frame, 2, [row(11, '2026-12-01', 50), row(12, '2026-11-30', 29)]),
  ])
  const result = await collect(fixture)
  assert.deepEqual(fixture.calls, ['scope', 'root', 'review', 'next', 'return', 'scope'])
  assert.equal(result.recordCount, 12)
  assert.equal(result.reviewMetrics.monthlyGoodCount, 10)
  assert.equal(result.reviewMetrics.goodCountThroughPreviousBusinessDate, 10)
  assert.equal(result.reviewMetrics.goodRatePercent, null)
  assert.equal(result.reviewMetrics.businessDateBasis, 'CLOUD_REQUESTED_DATE')
  assert.equal(result.reviewMetrics.paginationComplete, true)
  assert.equal(JSON.stringify(result).includes('PRIVATE'), false)
  assert.equal(Object.hasOwn(result, 'rows'), false)
})

test('visible official feature modal can be closed once before retrying the same page', async () => {
  const fixture = fakePage(frame => [
    responseFor(frame, 1, Array.from({ length: 10 }, (_, index) => row(index + 1, '2026-12-08'))),
    responseFor(frame, 2, [row(11, '2026-12-01'), row(12, '2026-11-30')]),
  ])
  let modalVisible = true
  fixture.frame.locator = selector => {
    if (selector === '.mtd-prime-modal-wrapper:visible button.mtd-prime-modal-close') {
      return { count: async () => modalVisible ? 1 : 0,
        click: async () => { modalVisible = false; fixture.calls.push('dismiss') } }
    }
    if (selector === '.mtd-prime-pagination-item-active') {
      return { getAttribute: async () => '1' }
    }
    assert.equal(selector, 'li.mtd-prime-pagination-next[title="下一页"]')
    return { click: async () => {
      if (modalVisible) { fixture.calls.push('blocked'); throw new Error('MODAL_INTERCEPTED_CLICK') }
      fixture.calls.push('next')
      fixture.emit(responseFor(fixture.frame, 2, [row(11, '2026-12-01'), row(12, '2026-11-30')]))
    } }
  }
  const result = await collect(fixture)
  assert.deepEqual(fixture.calls, ['scope', 'root', 'review', 'blocked', 'dismiss', 'next', 'return', 'scope'])
  assert.equal(result.reviewMetrics.paginationComplete, true)
})

test('foreign review and provider 403 fail closed and return to the workbench', async () => {
  for (const { rows, status, expected } of [
    { rows: [row(1, '2026-12-08', 50, '另一门店')], status: 200, expected: /SCOPE_MISMATCH/ },
    { rows: [row(1, '2026-12-08')], status: 403, expected: /HTTP_403/ },
  ]) {
    const fixture = fakePage(frame => [responseFor(frame, 1, rows, { total: 1, status })])
    await assert.rejects(collect(fixture), expected)
    assert.deepEqual(fixture.calls, ['scope', 'root', 'review', 'return', 'scope'])
  }
})

test('duplicate page or unfinished month cannot become a complete review metric', async () => {
  const first = Array.from({ length: 10 }, (_, index) => row(index + 1, '2026-12-08'))
  for (const { second, total, expected } of [
    { second: [row(10, '2026-12-07'), row(12, '2026-11-30')], total: 12, expected: /DUPLICATE/ },
    { second: [row(11, '2026-12-07'), row(12, '2026-12-07')], total: 20, expected: /PAGINATION_INCOMPLETE/ },
  ]) {
    const fixture = fakePage(frame => [responseFor(frame, 1, first, { total }),
      responseFor(frame, 2, second, { total })])
    await assert.rejects(collect(fixture), expected)
    assert.equal(fixture.calls.at(-2), 'return')
  }
})

test('provider-confirmed zero reviews is an actual zero, with no invented order denominator', async () => {
  const fixture = fakePage(frame => [responseFor(frame, 1, [], { total: 0 })])
  const result = await collect(fixture)
  assert.equal(result.recordCount, 0)
  assert.equal(result.reviewMetrics.monthlyGoodCount, 0)
  assert.equal(result.reviewMetrics.paginationComplete, true)
  assert.equal(result.reviewMetrics.goodRatePercent, null)
})
