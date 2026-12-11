import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createCloudBrowserManager } from '../../../tools/uat/ota-cloud-browser.mjs'
import { CLOUD_PILOTS, CLOUD_SOURCE_ACTOR_ID, cloudScopesForHotel, cloudProfileId } from '../../../tools/uat/ota-cloud-browser-policy.mjs'
import { summarizeMeituanCommentPages } from '../../../tools/uat/meituan-comment-browser-collector.mjs'

const actorId = '90000000-0000-4000-8000-000000000001'
const fixedTime = Date.parse('2026-12-09T02:26:00Z') // Shanghai 10:26; all dates are synthetic.
const dayFor = ms => new Date(ms + 8 * 60 * 60_000).toISOString().slice(0, 10)
const request = (pilot, extra = {}) => ({ tenantId: pilot.tenantId, hotelId: pilot.hotelId,
  platformCode: 'MEITUAN', ...(pilot.store ? { store: pilot.store } : {}), actorId, action: 'status', ...extra })
const reviewResult = (ms, empty = false) => {
  const businessDate = dayFor(ms)
  const previous = new Date(Date.parse(`${businessDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
  const reviewMetrics = summarizeMeituanCommentPages({ businessDate, businessDateBasis: 'CLOUD_REQUESTED_DATE',
    pages: [{ total: empty ? 0 : 1,
      rows: empty ? [] : [{ commentTime: Date.parse(`${previous}T08:00:00Z`), score: 48 }] }] })
  if (empty) reviewMetrics.paginationComplete = true
  return { observedAt: new Date(ms).toISOString(), httpStatus: 200, rootType: 'OBJECT',
    recordPath: '$.data.commentList', recordCount: empty ? 0 : 1, reviewMetrics }
}
const historicalResult = (ms, binding) => ({ status: 'PARTIAL', datasets: Object.fromEntries(
  ['YESTERDAY', 'LAST_7_DAYS', 'LAST_30_DAYS'].map(period => [period,
    { provider: 'MEITUAN', period, observedAt: new Date(ms).toISOString(),
      scope: { poiId: binding.poiId, partnerId: binding.partnerId }, readyForAlerts: false,
      publicationStatus: 'SOURCE_DATE_CONFIRMATION_REQUIRED',
      cards: [{ id: 'sample', label: '合成卡片', displayValue: '1' }] }])), readyForAlerts: false })

const fixture = async (options = {}) => {
  const root = await mkdtemp(join(tmpdir(), 'ota-auto-reviews-test-'))
  const pilot = options.pilot ?? CLOUD_PILOTS.find(value => value.hotelCode === '009')
  const identity = { state: 'READY', poiId: pilot.poiId ?? '990003', partnerId: pilot.partnerId ?? '880003',
    propertyName: pilot.propertyName ?? '合成测试门店003' }
  let clock = fixedTime, manager
  const opened = [], reads = [], stages = []
  const launch = async ({ directory }) => {
    const callbacks = new Map()
    const browser = { directory, page: { url: () => 'https://me.meituan.com/ebooking/merchant/ebIframe' },
      context: { closed: false, on: (event, callback) => callbacks.set(event, callback),
        async close() { this.closed = true; callbacks.get('close')?.() } } }
    opened.push(browser)
    return browser
  }
  const config = { root, automaticCollection: true, now: () => clock, launch,
    inspect: async (page, scope) => options.inspect ? options.inspect(page, scope, identity) : identity,
    readForecast: async args => {
      stages.push(['TODAY', args.page]); await args.assertScope()
      if (options.readForecast) return options.readForecast(args)
      return { live: { period: 'LIVE', businessDate: dayFor(clock), observedAt: new Date(clock).toISOString(),
        sourceUpdatedAt: new Date(clock - 60_000).toISOString(), exposure: 12, browse: 8, paid: 2 } }
    },
    collect: async args => {
      stages.push(['HISTORICAL', args.page]); await args.assertScope()
      if (options.collect) return options.collect(args)
      return historicalResult(clock, args.binding)
    },
    readReviews: async args => {
      stages.push(['REVIEWS', args.page]); reads.push(args)
      assert.equal(args.scope.poiId, identity.poiId)
      assert.equal(args.scope.partnerId, identity.partnerId)
      assert.equal(args.businessDate, dayFor(clock))
      assert.equal(args.now().toISOString(), new Date(clock).toISOString())
      await args.assertScope()
      return options.readReviews ? options.readReviews(args, clock) : reviewResult(clock)
    },
    ...(options.collectionTimeoutMs ? { collectionTimeoutMs: options.collectionTimeoutMs } : {}),
    ...(options.automaticTimeoutMs ? { automaticTimeoutMs: options.automaticTimeoutMs } : {}) }
  manager = createCloudBrowserManager(config)
  const f = { root, pilot, identity, opened, reads, stages,
    get manager() { return manager },
    get clock() { return clock },
    set clock(value) { clock = value },
    view: () => manager.execute(request(pilot)),
    async bind() {
      const opened = await manager.execute(request(pilot, { action: 'open' }))
      const inspected = await manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
      if (inspected.status === 'STORE_CONFIRMATION_REQUIRED') {
        await manager.execute(request(pilot, { action: 'bind', sessionId: opened.sessionId }))
      }
      await manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    },
    seedReview: () => manager.execute(request(pilot, { action: 'review-summary', actorId: CLOUD_SOURCE_ACTOR_ID,
      businessDate: dayFor(clock) })),
    async restart(mutate) {
      await manager.closeAll()
      if (mutate) {
        const path = join(root, 'snapshots', `${cloudProfileId(pilot)}.json`)
        const saved = JSON.parse(await readFile(path, 'utf8'))
        mutate(saved)
        await writeFile(path, JSON.stringify(saved))
      }
      manager = createCloudBrowserManager(config)
    },
    async cleanup() { await manager.closeAll(); await rm(root, { recursive: true, force: true }) } }
  return f
}

test('a newly bound non-pilot store automatically reads reviews after business cards in the same isolated page', async () => {
  const pilot = cloudScopesForHotel({ tenantId: CLOUD_PILOTS[0].tenantId,
    hotelId: '20000000-0000-4000-8000-000000000003', hotelCode: '003',
    hotelName: '合成测试门店003', availablePlatforms: ['MEITUAN'] })[0]
  const f = await fixture({ pilot, readReviews: async (_args, ms) => ({ ...reviewResult(ms),
    password: 'example-password', guestName: 'example-guest',
    reviewMetrics: { ...reviewResult(ms).reviewMetrics, commentText: 'synthetic-comment' } }) })
  try {
    assert.equal(await f.manager.autoTick(), false)
    await f.bind()
    assert.equal(await f.manager.autoTick(), true)
    const view = await f.view()
    assert.deepEqual(f.stages.map(([name]) => name), ['TODAY', 'HISTORICAL', 'REVIEWS'])
    assert.ok(f.stages.every(([, page]) => page === f.opened[1].page))
    assert.equal(f.opened[0].directory, f.opened[1].directory)
    assert.equal(f.opened[1].context.closed, true)
    assert.equal(view.busy, false)
    assert.equal(view.lastAutomaticAttempt.status, 'PARTIAL')
    assert.equal(view.lastAutomaticAttempt.sources.REVIEWS.status, 'SUCCESS')
    assert.equal(view.latest.status, 'PARTIAL')
    assert.equal(view.latest.readyForAlerts, false)
    const reviews = view.latest.datasets.reviews
    assert.equal(reviews.businessDate, '2026-12-09')
    assert.equal(reviews.reviewMetrics.previousBusinessDate, '2026-12-08')
    assert.equal(reviews.reviewMetrics.goodCountThroughPreviousBusinessDate, 1)
    assert.equal(reviews.reviewMetrics.goodRatePercent, null)
    assert.deepEqual(reviews.scope, { poiId: f.identity.poiId, partnerId: f.identity.partnerId })
    assert.equal(view.latest.missing.includes('COMPLETE_PERIOD_REVIEWS'), false)
    const serialized = await readFile(join(f.root, 'snapshots', `${cloudProfileId(pilot)}.json`), 'utf8')
    assert.doesNotMatch(serialized, /example-password|example-guest|synthetic-comment|commentText/)
    assert.equal(await f.manager.autoTick(), false) // A real attempt still consumes its two-hour slot.
    assert.equal(f.reads.length, 1)
  } finally { await f.cleanup() }
})

test('complete same-day manual aggregates are reused without scope migration; the next Shanghai day reads anew', async () => {
  const f = await fixture()
  try {
    await f.bind(); await f.seedReview()
    const previous = (await f.view()).latest.datasets.reviews
    assert.equal(previous.scope, undefined) // The existing private-command contract.
    f.clock += 2 * 60 * 60_000
    assert.equal(await f.manager.autoTick(), true)
    const skipped = await f.view()
    assert.equal(skipped.lastAutomaticAttempt.sources.REVIEWS.status, 'SKIPPED_CURRENT')
    assert.equal(skipped.lastAutomaticAttempt.sources.REVIEWS.updatedAt, previous.observedAt)
    assert.deepEqual(skipped.latest.datasets.reviews, previous)
    assert.equal(f.reads.length, 1)
    f.clock = fixedTime + 86_400_000
    assert.equal(await f.manager.autoTick(), true)
    const refreshed = await f.view()
    assert.equal(f.reads.length, 2)
    assert.equal(refreshed.lastAutomaticAttempt.sources.REVIEWS.status, 'SUCCESS')
    assert.equal(refreshed.latest.datasets.reviews.businessDate, '2026-12-10')
    assert.equal(refreshed.latest.datasets.reviews.reviewMetrics.previousBusinessDate, '2026-12-09')
  } finally { await f.cleanup() }
})

test('verified empty review pagination remains a valid daily result, including after restart', async () => {
  const f = await fixture({ readReviews: async (_args, ms) => reviewResult(ms, true) })
  try {
    await f.bind(); assert.equal(await f.manager.autoTick(), true)
    const first = await f.view()
    assert.equal(first.latest.datasets.reviews.reviewMetrics.monthlyGoodCount, 0)
    assert.equal(first.latest.datasets.reviews.reviewMetrics.fetchedRowCount, 0)
    assert.equal(first.lastAutomaticAttempt.sources.REVIEWS.status, 'SUCCESS')
    await f.restart()
    f.clock += 2 * 60 * 60_000
    assert.equal(await f.manager.autoTick(), true)
    assert.equal((await f.view()).lastAutomaticAttempt.sources.REVIEWS.status, 'SKIPPED_CURRENT')
    assert.equal(f.reads.length, 1)
  } finally { await f.cleanup() }
})

test('unverified, foreign or future cached review aggregates never suppress a fresh read', async t => {
  const mutations = {
    incomplete: dataset => { dataset.reviewMetrics.paginationComplete = false },
    wrongProvider: dataset => { dataset.provider = 'CTRIP' },
    wrongBusinessDate: dataset => { dataset.businessDate = '2026-12-08' },
    wrongScope: dataset => { dataset.scope = { poiId: '999999', partnerId: '999998' } },
    missingScopeIds: dataset => { dataset.scope = {} },
    nullScope: dataset => { dataset.scope = null },
    future: dataset => { dataset.observedAt = '2026-12-09T03:26:00.000Z' },
    wrongMetricDate: dataset => { dataset.reviewMetrics.previousBusinessDate = '2026-12-07' },
    oldSnapshotMissingYesterdayGood: dataset => { delete dataset.reviewMetrics.yesterdayGoodCount },
  }
  for (const [name, mutate] of Object.entries(mutations)) await t.test(name, async () => {
    const f = await fixture()
    try {
      await f.bind(); await f.seedReview()
      await f.restart(saved => mutate(saved.latest.datasets.reviews))
      assert.equal(await f.manager.autoTick(), true)
      assert.equal(f.reads.length, 2)
      assert.equal((await f.view()).lastAutomaticAttempt.sources.REVIEWS.status, 'SUCCESS')
    } finally { await f.cleanup() }
  })
})

test('automatic review date, scope and pagination failures never publish a complete review dataset', async t => {
  const mutations = {
    incomplete: result => { result.reviewMetrics.paginationComplete = false },
    wrongDate: result => { result.reviewMetrics.businessDate = '2026-12-08' },
    wrongScope: result => { result.scope = { poiId: '999999', partnerId: '999998' } },
    missingScopeIds: result => { result.scope = {} },
    nullScope: result => { result.scope = null },
    staleObservation: result => { result.observedAt = '2026-12-09T02:22:00.000Z' },
    futureObservation: result => { result.observedAt = '2026-12-09T03:26:00.000Z' },
    previousDayObservation: result => { result.observedAt = '2026-12-08T15:59:59.000Z' },
    inconsistentPagination: result => { result.recordCount = 2 },
    missingYesterdayGood: result => { delete result.reviewMetrics.yesterdayGoodCount },
  }
  for (const [name, mutate] of Object.entries(mutations)) await t.test(name, async () => {
    const f = await fixture({ readReviews: async (_args, ms) => {
      const result = reviewResult(ms); mutate(result); return result
    } })
    try {
      await f.bind(); assert.equal(await f.manager.autoTick(), true)
      const view = await f.view()
      assert.equal(view.lastAutomaticAttempt.sources.REVIEWS.status, 'FAILED')
      assert.match(view.lastAutomaticAttempt.sources.REVIEWS.errorCode, /^MEITUAN_DATA_REVIEW_/)
      assert.equal(view.latest.datasets.reviews, undefined)
      assert.equal(view.latest.status, 'PARTIAL')
      assert.equal(view.latest.missing.includes('COMPLETE_PERIOD_REVIEWS'), true)
      assert.equal(f.opened.at(-1).context.closed, true)
    } finally { await f.cleanup() }
  })
})

test('a store identity change during the protected review read prevents publishing its result', async () => {
  let changed = false
  const f = await fixture({ inspect: async (_page, _pilot, identity) => changed
    ? { ...identity, poiId: '999999' } : identity,
  readReviews: async (_args, ms) => { changed = true; return reviewResult(ms) } })
  try {
    await f.bind(); assert.equal(await f.manager.autoTick(), true)
    const view = await f.view()
    assert.equal(view.lastAutomaticAttempt.sources.REVIEWS.status, 'FAILED')
    assert.equal(view.lastAutomaticAttempt.sources.REVIEWS.errorCode, 'OTA_CLOUD_LOGIN_OR_STORE_REQUIRED')
    assert.equal(view.latest.datasets.reviews, undefined)
    assert.equal(f.opened.at(-1).context.closed, true)
  } finally { await f.cleanup() }
})

test('a new-day review read failure preserves the last good aggregate and the attempted slot across restarts', async () => {
  let fail = false
  const f = await fixture({ readReviews: async (_args, ms) => {
    if (fail) throw new Error('MEITUAN_DATA_HTTP_403')
    return reviewResult(ms)
  } })
  try {
    await f.bind(); await f.seedReview()
    const previous = (await f.view()).latest.datasets.reviews
    f.clock += 86_400_000; fail = true
    assert.equal(await f.manager.autoTick(), true)
    const failed = await f.view()
    assert.equal(failed.lastAutomaticAttempt.sources.REVIEWS.status, 'FAILED')
    assert.equal(failed.latest.sourceIssues.REVIEWS, 'MEITUAN_DATA_HTTP_403')
    assert.deepEqual(failed.latest.datasets.reviews, previous)
    assert.equal(failed.latest.status, 'PARTIAL')
    assert.equal(failed.latest.missing.includes('COMPLETE_PERIOD_REVIEWS'), true)
    assert.equal(await f.manager.autoTick(), false)
    await f.restart()
    assert.equal(await f.manager.autoTick({ startup: true }), false)
    assert.equal(f.reads.length, 2)
    assert.equal(f.opened.length, 3)
  } finally { await f.cleanup() }
})

test('a previous-business-date snapshot observed today is preserved on failure but never credited as current', async () => {
  let fail = false
  const f = await fixture({ readReviews: async (_args, ms) => {
    if (fail) throw new Error('MEITUAN_DATA_HTTP_403')
    return reviewResult(ms)
  } })
  try {
    await f.bind(); await f.seedReview()
    await f.restart(saved => {
      const previous = reviewResult(fixedTime - 86_400_000)
      saved.latest.datasets.reviews.businessDate = previous.reviewMetrics.businessDate
      saved.latest.datasets.reviews.reviewMetrics = previous.reviewMetrics
      // The old private entry can legitimately return yesterday's businessDate,
      // with an observation timestamp from today. That is a different window.
    })
    const previous = (await f.view()).latest.datasets.reviews
    assert.equal(previous.businessDate, '2026-12-08')
    assert.equal(previous.observedAt, '2026-12-09T02:26:00.000Z')
    fail = true
    assert.equal(await f.manager.autoTick(), true)
    const view = await f.view()
    assert.equal(view.lastAutomaticAttempt.sources.REVIEWS.status, 'FAILED')
    assert.deepEqual(view.latest.datasets.reviews, previous)
    assert.equal(view.latest.missing.includes('COMPLETE_PERIOD_REVIEWS'), true)
  } finally { await f.cleanup() }
})

test('a Shanghai day rollover during a review read cannot publish under the earlier business date', async () => {
  let f
  f = await fixture({ readReviews: async (_args, ms) => {
    const result = reviewResult(ms)
    f.clock += 2 * 60_000
    return result
  } })
  try {
    f.clock = Date.parse('2026-12-09T15:59:00Z')
    await f.bind(); assert.equal(await f.manager.autoTick({ startup: true }), true)
    const view = await f.view()
    assert.equal(view.lastAutomaticAttempt.sources.REVIEWS.status, 'FAILED')
    assert.equal(view.lastAutomaticAttempt.sources.REVIEWS.errorCode, 'MEITUAN_DATA_REVIEW_DATE_MISMATCH')
    assert.equal(view.latest.datasets.reviews, undefined)
  } finally { await f.cleanup() }
})

test('a reused complete current review snapshot still reports partial when both business reads fail', async () => {
  const f = await fixture({ readForecast: async () => { throw new Error('MEITUAN_DATA_HTTP_403') },
    collect: async () => { throw new Error('MEITUAN_DATA_HTTP_403') } })
  try {
    await f.bind(); await f.seedReview()
    assert.equal(await f.manager.autoTick(), false) // No new data was committed.
    const view = await f.view()
    assert.equal(view.lastAutomaticAttempt.sources.REVIEWS.status, 'SKIPPED_CURRENT')
    assert.equal(view.lastAutomaticAttempt.status, 'PARTIAL')
    assert.equal(view.latest.status, 'PARTIAL')
    assert.equal(view.latest.missing.includes('COMPLETE_PERIOD_REVIEWS'), false)
    assert.equal(f.reads.length, 1)
  } finally { await f.cleanup() }
})

test('reviews have their own bounded deadline; late results cannot commit or reopen the same slot', async () => {
  let release
  const f = await fixture({ collectionTimeoutMs: 25, automaticTimeoutMs: 500,
    readReviews: async () => new Promise(resolve => { release = resolve }) })
  try {
    await f.bind()
    const tick = f.manager.autoTick()
    while (!release) await delay(1)
    assert.equal(await f.manager.autoTick(), false) // one global automatic round at a time
    assert.equal((await f.view()).busy, true)
    assert.equal(await tick, true)
    const timedOut = await f.view()
    assert.equal(timedOut.lastAutomaticAttempt.sources.REVIEWS.errorCode, 'MEITUAN_DATA_REVIEW_RESPONSE_TIMEOUT')
    assert.equal(timedOut.lastAutomaticAttempt.status, 'PARTIAL')
    assert.equal(timedOut.latest.datasets.reviews, undefined)
    assert.equal(timedOut.busy, false)
    assert.equal(f.opened.at(-1).context.closed, true)
    release(reviewResult(f.clock)); await delay(10)
    assert.deepEqual(await f.view(), timedOut)
    assert.equal(await f.manager.autoTick(), false)
    assert.equal(f.reads.length, 1)
  } finally { release?.(reviewResult(f.clock)); await f.cleanup() }
})

test('the total automatic deadline also bounds the protected review read', async () => {
  let release
  const f = await fixture({ collectionTimeoutMs: 200, automaticTimeoutMs: 35,
    readReviews: async () => new Promise(resolve => { release = resolve }) })
  try {
    await f.bind(); assert.equal(await f.manager.autoTick(), true)
    const view = await f.view()
    assert.equal(view.lastAutomaticAttempt.sources.REVIEWS.status, 'FAILED')
    assert.equal(view.lastAutomaticAttempt.sources.REVIEWS.errorCode, 'OTA_CLOUD_COLLECTION_TIMEOUT')
    assert.equal(view.latest.datasets.reviews, undefined)
    assert.equal(f.opened.at(-1).context.closed, true)
    release(reviewResult(f.clock)); await delay(10)
    assert.deepEqual(await f.view(), view)
  } finally { release?.(reviewResult(f.clock)); await f.cleanup() }
})
