import test from 'node:test'
import assert from 'node:assert/strict'
import { collectMeituanReviews } from '../../../tools/labs/ota-browser/meituan-data-engine.mjs'

const scope = { poiId: '1234567', partnerId: '7654321', propertyName: '合成测试酒店' }
const day = value => Date.parse(`${value}T12:00:00+08:00`)
const row = (id, date, accurateScore = 48, poiName = scope.propertyName) => ({
  id, poiName, accurateScore, commentTime: day(date), consumeTime: day(date),
  userName: 'PRIVATE_GUEST', comment: 'PRIVATE_COMMENT',
})
const responseFor = (frame, offset, rows, { total = 12, status = 200, replyType = 0 } = {}) => {
  const url = new URL('https://me.meituan.com/api/gw/v1/base/comments/queryGeneralCommentInfo')
  for (const [key, value] of Object.entries({ poiId: scope.poiId, partnerId: scope.partnerId,
    offset, limit: 10, replyType, mtgsig: 'PRIVATE_SIGNATURE' })) url.searchParams.set(key, value)
  const request = { url: () => url.href, method: () => 'GET', frame: () => frame }
  return { url: () => url.href, status: () => status, headers: () => ({}),
    request: () => request,
    body: async () => Buffer.from(JSON.stringify({ code: 10000,
      data: { total, offset, limit: 10, commentList: rows } })) }
}
const withReplyType = (response, replyType) => {
  const url = new URL(response.url())
  url.searchParams.set('replyType', String(replyType))
  const request = { ...response.request(), url: () => url.href }
  return { ...response, url: () => url.href, request: () => request }
}
const fakePage = (makeResponses, { startupReplyTypes = [0], startupStatus = 200, freshReplyType = 0,
  nextReplyType = 0, noFreshResponse = false, lateStartupResponseAtAll = false,
  activeAfterAll = '全部评价',
  activeAfterNext = '全部评价', modalVisible: initialModalVisible = false,
  modalBlocksPicture = false, modalCloseAvailable = true } = {}) => {
  const calls = [], responseWaiters = [], requestWaiters = []
  let responses, startupResponse, activeTab = '全部评价', offset = 1, modalVisible = initialModalVisible
  const notify = (waiters, item) => {
    for (const waiter of [...waiters]) {
      if (!waiter.predicate(item)) continue
      waiters.splice(waiters.indexOf(waiter), 1)
      clearTimeout(waiter.timer)
      waiter.resolve(item)
    }
  }
  const emitResponse = response => notify(responseWaiters, response)
  const emit = response => {
    notify(requestWaiters, response.request())
    emitResponse(response)
  }
  const frame = { url: () => 'https://me.meituan.com/ebooking/merchant/comment-manage-react#/home',
    locator: selector => {
      if (selector === '.mtd-prime-tabs-nav-item' || selector === '.mtd-prime-tabs-nav-item-active') {
        return { filter: ({ hasText }) => {
          const tab = ['全部评价', '有图评价'].find(name => hasText.test(`${name}(12)`))
          assert.ok(tab)
          return {
            click: async () => {
              assert.equal(selector, '.mtd-prime-tabs-nav-item')
              if (tab === '有图评价' && modalVisible && modalBlocksPicture) {
                calls.push('picture-blocked')
                const error = new Error('MODAL_INTERCEPTED_CLICK')
                error.name = 'TimeoutError'
                throw error
              }
              calls.push(tab === '全部评价' ? 'all' : 'pictures')
              activeTab = tab === '全部评价' ? activeAfterAll : tab
              offset = 1
              if (tab === '全部评价' && lateStartupResponseAtAll) emitResponse(startupResponse)
              if (tab === '全部评价' && !noFreshResponse) emit(withReplyType(responses[0], freshReplyType))
            },
            getAttribute: async attribute => {
              assert.equal(attribute, 'class')
              return activeTab === tab ? 'mtd-prime-tabs-nav-item-active' : ''
            },
            waitFor: async ({ state }) => {
              assert.equal(state, 'visible')
              assert.equal(activeTab, tab)
            },
          }
        } }
      }
      if (selector === '.mtd-prime-modal-wrapper:visible button.mtd-prime-modal-close') {
        return { count: async () => modalVisible && modalCloseAvailable ? 1 : 0,
          click: async () => { modalVisible = false; calls.push('dismiss') } }
      }
      if (selector === '.mtd-prime-pagination-item-active') {
        return { getAttribute: async attribute => { assert.equal(attribute, 'title'); return String(offset) } }
      }
      assert.equal(selector, 'li.mtd-prime-pagination-next[title="下一页"]')
      return { click: async () => {
        if (modalVisible) { calls.push('blocked'); throw new Error('MODAL_INTERCEPTED_CLICK') }
        calls.push('next')
        offset++
        activeTab = activeAfterNext
        emit(withReplyType(responses[offset - 1], nextReplyType))
      } }
    } }
  responses = makeResponses(frame)
  const locator = name => ({ filter: () => ({
    first: () => ({ locator: () => ({ click: async () => {
      calls.push(name === '工作台' ? 'return' : 'root')
    } }) }),
    last: () => ({ locator: () => ({ click: async () => {
      calls.push('review')
      for (const replyType of startupReplyTypes) {
        const response = responseFor(frame, 1, [], { total: 0, replyType, status: startupStatus })
        if (!startupResponse) startupResponse = response
        emit(response)
      }
    } }) }),
  }) })
  const waitFor = (waiters, predicate) => new Promise((resolve, reject) => {
    const waiter = { predicate, resolve, timer: setTimeout(() => {
      waiters.splice(waiters.indexOf(waiter), 1)
      const error = new Error('TEST_RESPONSE_TIMEOUT')
      error.name = 'TimeoutError'
      reject(error)
    }, 20) }
    waiters.push(waiter)
  })
  const page = { getByText: locator,
    waitForRequest: predicate => waitFor(requestWaiters, predicate),
    waitForResponse: predicate => waitFor(responseWaiters, predicate) }
  return { page, frame, emit, calls }
}
const collect = (fixture, businessDate = '2026-12-09') => collectMeituanReviews({ page: fixture.page, scope,
  businessDate, assertScope: async () => { fixture.calls.push('scope') },
  now: () => new Date('2026-12-09T02:00:00Z') })

test('cloud reader follows official review UI, reaches month boundary and returns only summary', async () => {
  const fixture = fakePage(frame => [
    responseFor(frame, 1, Array.from({ length: 10 }, (_, index) =>
      row(index + 1, '2026-12-08', index === 1 ? 47.5 : 48))),
    responseFor(frame, 2, [row(11, '2026-12-01', 50), row(12, '2026-11-30', 29)]),
  ])
  const result = await collect(fixture)
  assert.deepEqual(fixture.calls, ['scope', 'root', 'review', 'pictures', 'all', 'next', 'return', 'scope'])
  assert.equal(result.recordCount, 12)
  assert.equal(result.reviewMetrics.monthlyGoodCount, 10)
  assert.equal(result.reviewMetrics.goodCountThroughPreviousBusinessDate, 10)
  assert.equal(result.reviewMetrics.goodRatePercent, null)
  assert.equal(result.reviewMetrics.businessDateBasis, 'CLOUD_REQUESTED_DATE')
  assert.equal(result.reviewMetrics.paginationComplete, true)
  assert.equal(JSON.stringify(result).includes('PRIVATE'), false)
  assert.equal(Object.hasOwn(result, 'rows'), false)
})

test('month-first reader continues past yesterday before publishing a complete summary', async () => {
  const fixture = fakePage(frame => [
    responseFor(frame, 1, Array.from({ length: 10 }, (_, index) => row(index + 1, '2026-12-01')), { total: 25 }),
    responseFor(frame, 2, Array.from({ length: 10 }, (_, index) =>
      row(index + 11, '2026-11-30', index === 0 ? 47 : index === 1 ? 29 : 48)), { total: 25 }),
    responseFor(frame, 3, [row(21, '2026-11-29'), row(22, '2026-11-29')], { total: 25 }),
  ])
  const result = await collect(fixture, '2026-12-01')
  assert.equal(fixture.calls.filter(value => value === 'next').length, 2)
  assert.equal(result.reviewMetrics.paginationComplete, true)
  assert.equal(result.reviewMetrics.monthlyGoodCount, 10)
  assert.equal(result.reviewMetrics.goodCountThroughPreviousBusinessDate, 0)
  assert.equal(result.reviewMetrics.yesterdayGoodCount, 8)
  assert.equal(result.reviewMetrics.yesterdayNegativeCount, 1)
  assert.equal(result.reviewMetrics.goodRatePercent, null)
})

test('startup all response is discarded after official page switches to a remembered filter', async () => {
  const fixture = fakePage(frame => [
    responseFor(frame, 1, [row(1, '2026-12-08')], { total: 1 }),
  ], { startupReplyTypes: [0, 3] })
  const result = await collect(fixture)
  assert.equal(result.recordCount, 1)
  assert.equal(result.reviewMetrics.monthlyGoodCount, 1)
  assert.deepEqual(fixture.calls, ['scope', 'root', 'review', 'pictures', 'all', 'return', 'scope'])
})

test('remembered filtered startup also requires a fresh all-review response', async () => {
  const fixture = fakePage(frame => [
    responseFor(frame, 1, [row(1, '2026-12-08')], { total: 1 }),
  ], { startupReplyTypes: [3] })
  const result = await collect(fixture)
  assert.equal(result.recordCount, 1)
  assert.deepEqual(fixture.calls, ['scope', 'root', 'review', 'pictures', 'all', 'return', 'scope'])
})

test('provider 403 on startup stops before switching official review tabs', async () => {
  const fixture = fakePage(frame => [responseFor(frame, 1, [row(1, '2026-12-08')], { total: 1 })],
    { startupStatus: 403 })
  await assert.rejects(collect(fixture), /HTTP_403/)
  assert.deepEqual(fixture.calls, ['scope', 'root', 'review', 'return', 'scope'])
})

test('late startup all-review response cannot impersonate a fresh tab click', async () => {
  const fixture = fakePage(frame => [responseFor(frame, 1, [row(1, '2026-12-08')], { total: 1 })],
    { lateStartupResponseAtAll: true, noFreshResponse: true })
  await assert.rejects(collect(fixture), /MEITUAN_DATA_REVIEW_RESPONSE_TIMEOUT/)
  assert.deepEqual(fixture.calls, ['scope', 'root', 'review', 'pictures', 'all', 'return', 'scope'])
})

test('visible official feature modal can be closed once before retrying the same page', async () => {
  const fixture = fakePage(frame => [
    responseFor(frame, 1, Array.from({ length: 10 }, (_, index) => row(index + 1, '2026-12-08'))),
    responseFor(frame, 2, [row(11, '2026-12-01'), row(12, '2026-11-30')]),
  ], { modalVisible: true })
  const result = await collect(fixture)
  assert.deepEqual(fixture.calls, ['scope', 'root', 'review', 'pictures', 'all', 'blocked', 'dismiss', 'next', 'return', 'scope'])
  assert.equal(result.reviewMetrics.paginationComplete, true)
})

test('first-visit feature modal is closed before retrying the picture tab and reading fresh all reviews', async () => {
  const fixture = fakePage(frame => [
    responseFor(frame, 1, Array.from({ length: 10 }, (_, index) => row(index + 1, '2026-12-08'))),
    responseFor(frame, 2, [row(11, '2026-11-30'), row(12, '2026-11-29')]),
  ], { modalVisible: true, modalBlocksPicture: true })
  const result = await collect(fixture)
  assert.equal(result.recordCount, 12)
  assert.equal(result.reviewMetrics.paginationComplete, true)
  assert.deepEqual(fixture.calls, ['scope', 'root', 'review', 'picture-blocked', 'dismiss',
    'pictures', 'all', 'next', 'return', 'scope'])
})

test('picture tab blocked without a unique official modal close stays failed', async () => {
  const fixture = fakePage(frame => [responseFor(frame, 1, [row(1, '2026-12-08')], { total: 1 })],
    { modalVisible: true, modalBlocksPicture: true, modalCloseAvailable: false })
  await assert.rejects(collect(fixture), /MEITUAN_DATA_REVIEW_RESPONSE_TIMEOUT/)
  assert.deepEqual(fixture.calls, ['scope', 'root', 'review', 'picture-blocked', 'return', 'scope'])
})

test('wrong official filter or missing fresh all-review response fails closed', async () => {
  const first = Array.from({ length: 10 }, (_, index) => row(index + 1, '2026-12-08'))
  for (const { options, expected } of [
    { options: { activeAfterAll: '有图评价' }, expected: /FILTER_UNVERIFIED/ },
    { options: { freshReplyType: 3 }, expected: /RESPONSE_TIMEOUT/ },
    { options: { noFreshResponse: true }, expected: /RESPONSE_TIMEOUT/ },
    { options: { nextReplyType: 3 }, expected: /RESPONSE_TIMEOUT/ },
    { options: { activeAfterNext: '有图评价' }, expected: /FILTER_UNVERIFIED/ },
  ]) {
    const fixture = fakePage(frame => [responseFor(frame, 1, first),
      responseFor(frame, 2, [row(11, '2026-11-30'), row(12, '2026-11-29')])], options)
    await assert.rejects(collect(fixture), expected)
    assert.equal(fixture.calls.at(-2), 'return')
  }
})

test('foreign review and provider 403 fail closed and return to the workbench', async () => {
  for (const { rows, status, expected } of [
    { rows: [row(1, '2026-12-08', 50, '另一门店')], status: 200, expected: /SCOPE_MISMATCH/ },
    { rows: [row(1, '2026-12-08')], status: 403, expected: /HTTP_403/ },
  ]) {
    const fixture = fakePage(frame => [responseFor(frame, 1, rows, { total: 1, status })])
    await assert.rejects(collect(fixture), expected)
    assert.deepEqual(fixture.calls, ['scope', 'root', 'review', 'pictures', 'all', 'return', 'scope'])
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
