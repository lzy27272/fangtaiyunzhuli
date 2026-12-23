import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createCloudBrowserManager, inspectCloudHotel, cloudBrowserEnvironment, collectForecastSource } from '../../../tools/uat/ota-cloud-browser.mjs'
import { CLOUD_FORECAST_ACTOR_ID, CLOUD_SOURCE_ACTOR_ID, CLOUD_PILOTS, cloudNetworkAllowed, cloudPilotFor, cloudProfileId, cloudError,
  cloudScopesForHotel, validateCloudInput, validateCloudEnvelope } from '../../../tools/uat/ota-cloud-browser-policy.mjs'
import { meituanRealtimeTimestamp, projectMeituanLiveComparisonCards } from '../../../tools/labs/ota-browser/meituan-forecast-source.mjs'
import { summarizeMeituanCommentPages } from '../../../tools/uat/meituan-comment-browser-collector.mjs'
import { queryCloudHotelActive } from '../../../tools/uat/ota-cloud-hotel-active.mjs'

const actorId = '90000000-0000-4000-8000-000000000001'
const secondActor = '90000000-0000-4000-8000-000000000002'
const request = (pilot = CLOUD_PILOTS[0], extras = {}) => ({ tenantId: pilot.tenantId,
  hotelId: pilot.hotelId, platformCode: pilot.platformCode, actorId, action: 'status', ...extras })
const ready = p => ({ state: 'READY', hotelId: p.platformCode === 'CTRIP' ? '1234567' : undefined,
  propertyName: p.propertyName, ...(p.platformCode === 'MEITUAN' ? { poiId: p.poiId, partnerId: p.partnerId } : {}) })
const testStore = (number) => cloudScopesForHotel({ tenantId: CLOUD_PILOTS[0].tenantId,
  hotelId: `20000000-0000-4000-8000-0000000000${number}`, hotelCode: `0${number}`,
  hotelName: `合成测试门店${number}`, availablePlatforms: ['MEITUAN'] })[0]
const fixture = async (options = {}) => {
  const root = await mkdtemp(join(tmpdir(), 'ota-cloud-test-'))
  const opened = [], input = []
  const launch = async ({ directory, pilot }) => {
    const callbacks = new Map()
    const browser = { directory, pilot, context: { closed: false,
      on: (name, cb) => callbacks.set(name, cb),
      async close() { this.closed = true; callbacks.get('close')?.() },
    }, page: { url: () => pilot.portal, screenshot: async () => Buffer.from('synthetic-image'),
      mouse: { move: async () => {}, down: async () => {}, up: async () => {}, wheel: async () => {} },
      keyboard: { insertText: async value => input.push(value), press: async value => input.push(value) } } }
    opened.push(browser); return browser
  }
  const manager = createCloudBrowserManager({ root, launch, inspect: async (_page, pilot) => ready(pilot),
    collect: async () => ({ status: 'COMPLETE', completedAt: new Date().toISOString(), datasets: {} }), ...options })
  return { manager, root, opened, input, cleanup: async () => { await manager.closeAll(); await rm(root, { recursive: true, force: true }) } }
}

const ctripResult = (clock, { binding, profileId }, partial = false) => ({
  version: 1, hotelId: binding.hotelId, profileId, startedAt: new Date(clock).toISOString(),
  completedAt: new Date(clock).toISOString(), window: { today: '2026-12-09' },
  status: partial ? 'PARTIAL' : 'COMPLETE', datasets: Object.fromEntries(
    ['inventory', 'reviews', 'traffic', 'ordersByBooking', 'ordersByArrival'].map(name => [name,
      partial && name.startsWith('ordersBy')
        ? { status: 'PARTIAL', data: { paginationComplete: true, complete: false, issue: 'UNRECOGNIZED_ORDER_STATUS' } }
        : { status: 'COMPLETE', data: {} }])),
})

test('002 Ctrip schedules its bound isolated session, preserves partial orders and records failed slots across restarts', async () => {
  const pilot = CLOUD_PILOTS.find(row => row.hotelCode === '002')
  let clock = Date.parse('2026-12-09T02:26:00Z'), mode = 'COMPLETE', reads = 0
  const f = await fixture({ automaticCollection: true, now: () => clock,
    readForecast: async () => assert.fail('Ctrip must not call a Meituan data reader'),
    collect: async options => {
      reads++
      await options.assertScope()
      if (mode === 'FAIL') throw new Error('CTRIP_DATA_LOGIN_REQUIRED')
      return ctripResult(clock, options, mode === 'PARTIAL')
    } })
  let restarted
  try {
    assert.equal((await f.manager.execute(request(pilot))).automationEnabled, false)
    assert.equal(await f.manager.autoTick(), false)
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    assert.equal((await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))).automationEnabled, true)
    assert.equal(await f.manager.autoTick(), false)
    await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    assert.equal(await f.manager.autoTick(), true)
    const complete = await f.manager.execute(request(pilot))
    assert.equal(reads, 1)
    assert.equal(complete.latest.status, 'COMPLETE')
    assert.equal(complete.latest.readyForAlerts, false)
    assert.equal(complete.lastAutomaticAttempt.status, 'SUCCESS')
    assert.deepEqual(Object.values(complete.lastAutomaticAttempt.sources).map(value => value.status), Array(5).fill('SUCCESS'))
    assert.equal(f.opened[1].directory, f.opened[0].directory)
    assert.equal(f.opened[1].context.closed, true)
    assert.equal(await f.manager.autoTick(), false)
    clock += 2 * 60 * 60_000; mode = 'PARTIAL'
    assert.equal(await f.manager.autoTick(), true)
    const partial = await f.manager.execute(request(pilot))
    assert.equal(partial.latest.status, 'PARTIAL')
    assert.equal(partial.lastAutomaticAttempt.status, 'PARTIAL')
    assert.equal(partial.lastAutomaticAttempt.sources.ordersByBooking.status, 'PARTIAL')
    assert.equal(partial.lastAutomaticAttempt.sources.ordersByArrival.errorCode, 'CTRIP_DATA_INCOMPLETE')
    assert.equal(partial.latest.datasets.ordersByBooking.data.issue, 'UNRECOGNIZED_ORDER_STATUS')
    clock += 2 * 60 * 60_000; mode = 'FAIL'
    assert.equal(await f.manager.autoTick(), false)
    const failed = await f.manager.execute(request(pilot))
    assert.equal(failed.lastAutomaticAttempt.status, 'FAILED')
    assert.ok(Object.values(failed.lastAutomaticAttempt.sources).every(value => value.errorCode === 'CTRIP_DATA_LOGIN_REQUIRED'))
    assert.equal(failed.latest.completedAt, partial.latest.completedAt)
    assert.deepEqual(failed.latest.datasets, partial.latest.datasets)
    assert.equal(f.opened.at(-1).context.closed, true)
    await f.manager.closeAll()
    restarted = createCloudBrowserManager({ root: f.root, automaticCollection: true, now: () => clock,
      launch: async () => assert.fail('A failed two-hour slot is already attempted') })
    assert.equal((await restarted.execute(request(pilot))).automationEnabled, true)
    assert.equal(await restarted.autoTick({ startup: true }), false)
  } finally { await restarted?.closeAll(); await f.cleanup() }
})

test('a brief hotel-active API restart recovers within one automatic slot', async () => {
  const pilot = CLOUD_PILOTS.find(row => row.hotelCode === '002')
  const clock = Date.parse('2026-12-09T02:26:00Z')
  let automatic = false, interrupted = false, reads = 0
  const f = await fixture({ automaticCollection: true, now: () => clock,
    hotelActive: scope => queryCloudHotelActive(scope, { request: async () => {
      if (automatic && !interrupted) { interrupted = true; throw new Error('connection refused') }
      return { status: 204 }
    }, wait: async () => {} }),
    collect: async options => { reads++; return ctripResult(clock, options) } })
  try {
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    automatic = true
    assert.equal(await f.manager.autoTick(), true)
    assert.equal(interrupted, true)
    assert.equal(reads, 1)
    assert.equal((await f.manager.execute(request(pilot))).lastAutomaticAttempt.status, 'SUCCESS')
    assert.equal(await f.manager.autoTick(), false)
  } finally { await f.cleanup() }
})

test('unknown hotel activity after an automatic attempt starts records failure and continues to the next store', async () => {
  const ctrip = CLOUD_PILOTS.find(row => row.hotelCode === '002')
  const meituan = CLOUD_PILOTS.find(row => row.hotelCode === '009')
  let clock = Date.parse('2026-12-09T02:26:00Z')
  let unavailable = false, ctripChecks = 0, meituanReads = 0
  const f = await fixture({ automaticCollection: true, now: () => clock,
    hotelActive: async pilot => {
      if (pilot.hotelId === ctrip.hotelId && unavailable && ++ctripChecks > 1) {
        throw new Error('OTA_CLOUD_UNAVAILABLE')
      }
      return true
    },
    readForecast: async ({ scope, assertScope }) => {
      await assertScope()
      meituanReads++
      return { live: { period: 'LIVE', businessDate: '2026-12-09',
        observedAt: new Date(clock).toISOString(), sourceUpdatedAt: new Date(clock - 60_000).toISOString(),
        exposure: 10, browse: 5, paid: 2, scope } }
    },
    collect: async options => {
      if (options.pilot.platformCode === 'CTRIP') return ctripResult(clock, options)
      throw new Error('MEITUAN_DATA_HTTP_403')
    },
  })
  let restarted
  try {
    for (const pilot of [ctrip, meituan]) {
      const opened = await f.manager.execute(request(pilot, { action: 'open' }))
      await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
      await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    }
    assert.equal(await f.manager.autoTick(), true)
    const previous = (await f.manager.execute(request(ctrip))).latest
    assert.equal(previous.status, 'COMPLETE')
    assert.equal(meituanReads, 1)

    clock += 2 * 60 * 60_000
    unavailable = true
    assert.equal(await f.manager.autoTick(), true)
    unavailable = false
    const failed = await f.manager.execute(request(ctrip))
    assert.equal(ctripChecks, 3)
    assert.equal(failed.lastAutomaticAttempt.status, 'FAILED')
    assert.equal(failed.lastAutomaticAttempt.errorCode, 'OTA_CLOUD_UNAVAILABLE')
    assert.ok(Object.values(failed.lastAutomaticAttempt.sources).every(source =>
      source.status === 'FAILED' && source.errorCode === 'OTA_CLOUD_UNAVAILABLE'))
    assert.deepEqual(failed.latest, previous)
    assert.equal(meituanReads, 2)
    assert.equal(await f.manager.autoTick(), false)
    assert.equal(meituanReads, 2)

    restarted = createCloudBrowserManager({ root: f.root, automaticCollection: true, now: () => clock,
      launch: async () => assert.fail('A completed failed slot must not restart after recovery') })
    assert.equal((await restarted.execute(request(ctrip))).lastAutomaticAttempt.status, 'FAILED')
    assert.equal(await restarted.autoTick({ startup: true }), false)
  } finally { await restarted?.closeAll(); await f.cleanup() }
})

test('002 automatic Ctrip reads require both the bound native hotel ID and the official property name before and after collection', async () => {
  const pilot = CLOUD_PILOTS.find(row => row.hotelCode === '002')
  for (const scenario of ['OTHER_ID', 'OTHER_NAME', 'CHANGED_DURING_READ']) {
    const clock = Date.parse('2026-12-09T02:26:00Z')
    let identity = ready(pilot), reads = 0
    const f = await fixture({ automaticCollection: true, now: () => clock,
      inspect: async () => identity,
      collect: async options => {
        reads++; identity = { ...identity, hotelId: '7654321' }
        return ctripResult(clock, options)
      } })
    try {
      const opened = await f.manager.execute(request(pilot, { action: 'open' }))
      await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
      await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
      if (scenario === 'OTHER_ID') identity = { ...identity, hotelId: '7654321' }
      if (scenario === 'OTHER_NAME') identity = { ...identity, propertyName: '另一家酒店' }
      assert.equal(await f.manager.autoTick(), false)
      const result = await f.manager.execute(request(pilot))
      assert.equal(reads, scenario === 'CHANGED_DURING_READ' ? 1 : 0)
      assert.equal(result.lastAutomaticAttempt.status, 'FAILED')
      assert.equal(result.lastAutomaticAttempt.errorCode, 'OTA_CLOUD_LOGIN_OR_STORE_REQUIRED')
      assert.equal(result.latest?.completedAt, undefined)
      assert.equal(f.opened.at(-1).context.closed, true)
    } finally { await f.cleanup() }
  }
})

test('002 automatic Ctrip results cannot pass with another profile, hotel, date or a falsely complete source', async () => {
  const pilot = CLOUD_PILOTS.find(row => row.hotelCode === '002')
  for (const field of ['profileId', 'hotelId', 'window', 'datasets']) {
    const clock = Date.parse('2026-12-09T02:26:00Z')
    const f = await fixture({ automaticCollection: true, now: () => clock, collect: async options => {
      const result = ctripResult(clock, options)
      if (field === 'profileId') result.profileId = 'another-profile'
      if (field === 'hotelId') result.hotelId = '7654321'
      if (field === 'window') result.window.today = '2026-12-08'
      if (field === 'datasets') result.datasets.ordersByBooking.status = 'PARTIAL'
      return result
    } })
    try {
      const opened = await f.manager.execute(request(pilot, { action: 'open' }))
      await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
      await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
      assert.equal(await f.manager.autoTick(), false)
      assert.equal((await f.manager.execute(request(pilot))).lastAutomaticAttempt.errorCode, 'CTRIP_DATA_SCHEMA_CHANGED')
      assert.equal(f.opened.at(-1).context.closed, true)
    } finally { await f.cleanup() }
  }
})

test('002 timed-out Ctrip collection closes its temporary browser, cannot save late data and allows the next slot', async () => {
  const pilot = CLOUD_PILOTS.find(row => row.hotelCode === '002')
  let clock = Date.parse('2026-12-09T02:26:00Z'), release
  const f = await fixture({ automaticCollection: true, automaticTimeoutMs: 30, now: () => clock,
    collect: async options => new Promise(resolve => { release = () => resolve(ctripResult(clock, options)) }) })
  try {
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    assert.equal(await f.manager.autoTick(), false)
    const failed = await f.manager.execute(request(pilot))
    assert.equal(failed.lastAutomaticAttempt.errorCode, 'OTA_CLOUD_COLLECTION_TIMEOUT')
    assert.equal(failed.busy, false)
    assert.equal(f.opened.at(-1).context.closed, true)
    release(); await delay(10)
    assert.deepEqual((await f.manager.execute(request(pilot))).latest, failed.latest)
    clock += 2 * 60 * 60_000
    const next = f.manager.autoTick()
    for (let count = 0; count < 10 && f.opened.length < 3; count++) await delay(1)
    release()
    assert.equal(await next, true)
    assert.equal(f.opened.at(-1).context.closed, true)
  } finally { await f.cleanup() }
})

test('retirement during a Ctrip read closes the profile and cannot commit the result or open it again', async () => {
  const pilot = CLOUD_PILOTS.find(row => row.hotelCode === '002')
  const clock = Date.parse('2026-12-09T02:26:00Z')
  let active = true, beforeRetirement
  const f = await fixture({ automaticCollection: true, now: () => clock,
    hotelActive: async scope => scope.hotelId !== pilot.hotelId || active,
    collect: async options => {
      beforeRetirement = await readFile(join(f.root, 'snapshots', `${cloudProfileId(pilot)}.json`), 'utf8')
      active = false
      return ctripResult(clock, options)
    } })
  try {
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    assert.equal(await f.manager.autoTick(), false)
    const path = join(f.root, 'snapshots', `${cloudProfileId(pilot)}.json`)
    assert.equal(await readFile(path, 'utf8'), beforeRetirement)
    assert.equal(f.opened.at(-1).context.closed, true)
    assert.equal(await f.manager.autoTick(), false)
    assert.equal(f.opened.length, 2)
    assert.equal(await readFile(path, 'utf8'), beforeRetirement)
  } finally { await f.cleanup() }
})

test('login review reads require a private actor, a confirmed store and an isolated saved session', async () => {
  const pilot = CLOUD_PILOTS.find(value => value.hotelCode === '009')
  const businessDate = '2026-12-09'
  const call = { ...request(pilot), actorId: CLOUD_SOURCE_ACTOR_ID, action: 'review-summary', businessDate }
  assert.throws(() => validateCloudEnvelope({ ...call, actorId }), /REQUEST_INVALID/)
  assert.throws(() => validateCloudEnvelope({ ...call, sessionId: actorId }), /REQUEST_INVALID/)
  assert.throws(() => validateCloudEnvelope({ ...call, url: 'https://example.com' }), /REQUEST_INVALID/)
  const metrics = summarizeMeituanCommentPages({ businessDate, businessDateBasis: 'CLOUD_REQUESTED_DATE',
    pages: [{ total: 1, rows: [{ commentTime: Date.parse('2026-12-08T08:00:00Z'), score: 48 }] }] })
  let reads = 0
  const f = await fixture({ now: () => Date.parse('2026-12-09T03:45:00Z'),
    readReviews: async ({ scope, businessDate: date, assertScope }) => {
      await assertScope()
      assert.equal(scope.poiId, pilot.poiId)
      assert.equal(date, businessDate)
      reads++
      return { observedAt: '2026-12-09T03:45:00.000Z', httpStatus: 200, rootType: 'OBJECT',
        recordPath: '$.data.commentList', recordCount: 1, reviewMetrics: metrics }
    } })
  try {
    await assert.rejects(f.manager.execute(call), /BINDING_REQUIRED/)
    const open = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: open.sessionId }))
    await assert.rejects(f.manager.execute(call), /IN_USE/)
    assert.equal(reads, 0)
    await f.manager.execute(request(pilot, { action: 'close', sessionId: open.sessionId }))
    assert.deepEqual((await f.manager.execute(call)).reviewMetrics, metrics)
    const saved = await f.manager.execute(request(pilot))
    assert.deepEqual(saved.latest.datasets.reviews.reviewMetrics, metrics)
    assert.equal(saved.latest.missing.includes('COMPLETE_PERIOD_REVIEWS'), false)
    assert.equal(f.opened.at(-1).context.closed, true)
    await assert.rejects(f.manager.execute({ ...call, businessDate: '2026-12-10' }), /DATE_MISMATCH/)
  } finally { await f.cleanup() }
})

test('a timed out login review closes its browser and releases the store for retry', async () => {
  const pilot = CLOUD_PILOTS.find(value => value.hotelCode === '009')
  const call = { ...request(pilot), actorId: CLOUD_SOURCE_ACTOR_ID, action: 'review-summary', businessDate: '2026-12-09' }
  const f = await fixture({ now: () => Date.parse('2026-12-09T03:45:00Z'), collectionTimeoutMs: 30,
    readReviews: async () => new Promise(() => {}) })
  try {
    const open = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: open.sessionId }))
    await f.manager.execute(request(pilot, { action: 'close', sessionId: open.sessionId }))
    await assert.rejects(f.manager.execute(call), /COLLECTION_TIMEOUT/)
    assert.equal(f.opened.at(-1).context.closed, true)
    assert.equal((await f.manager.execute(request(pilot))).busy, false)
  } finally { await f.cleanup() }
})

test('retired cloud hotel cannot open, inspect, or forecast with an existing session', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  let active = true
  const f = await fixture({ hotelActive: async scope => scope.hotelId !== pilot.hotelId || active })
  try {
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    active = false
    await assert.rejects(f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId })), /OTA_CLOUD_HOTEL_INACTIVE/)
    assert.equal(f.opened[0].context.closed, true)
    await assert.rejects(f.manager.execute(request(pilot, { action: 'open' })), /OTA_CLOUD_HOTEL_INACTIVE/)
    await assert.rejects(f.manager.execute(request(pilot, { action: 'forecast-source', actorId: CLOUD_FORECAST_ACTOR_ID })), /OTA_CLOUD_HOTEL_INACTIVE/)
    assert.equal(f.opened.length, 1)
    assert.equal((await f.manager.execute(request())).status, 'NOT_CONNECTED')
  } finally { await f.cleanup() }
})

test('temporary hotel check outage blocks input without closing the login session, then recovers', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  let unavailable = false
  const f = await fixture({ hotelActive: async () => {
    if (unavailable) throw new Error('OTA_CLOUD_UNAVAILABLE')
    return true
  } })
  try {
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    unavailable = true
    await assert.rejects(f.manager.execute(request(pilot, { action: 'input', sessionId: opened.sessionId,
      sequence: 1, input: { type: 'key', key: 'Tab' } })), /OTA_CLOUD_UNAVAILABLE/)
    assert.deepEqual(f.input, [])
    assert.equal(f.opened[0].context.closed, false)
    unavailable = false
    const resumed = await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    assert.equal(resumed.sessionId, opened.sessionId)
    assert.equal(resumed.nextSequence, 1)
    await f.manager.execute(request(pilot, { action: 'input', sessionId: opened.sessionId,
      sequence: 1, input: { type: 'key', key: 'Tab' } }))
    assert.deepEqual(f.input, ['Tab'])
    assert.equal(f.opened.length, 1)
  } finally { await f.cleanup() }
})

test('retirement during automatic source read closes browser and preserves saved history', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  const clock = Date.parse('2026-11-24T02:26:00.000Z')
  let active = true, beforeRetirement
  const f = await fixture({ automaticCollection: true, now: () => clock,
    hotelActive: async scope => scope.hotelId !== pilot.hotelId || active,
    readForecast: async ({ assertScope }) => {
      await assertScope()
      beforeRetirement = await readFile(snapshotPath, 'utf8')
      active = false
      return { live: { period: 'LIVE', businessDate: '2026-11-24', observedAt: new Date(clock).toISOString(), exposure: 5, browse: 4, paid: 3 } }
    },
    collect: async () => assert.fail('retired hotel read historical reports'),
  })
  const snapshotPath = join(f.root, 'snapshots', `${cloudProfileId(pilot)}.json`)
  try {
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    assert.equal(await f.manager.autoTick({ startup: true }), false)
    assert.ok(beforeRetirement)
    assert.equal(await readFile(snapshotPath, 'utf8'), beforeRetirement)
    assert.equal(f.opened.length, 2)
    assert.equal(f.opened[1].context.closed, true)
    assert.equal(await f.manager.autoTick({ startup: true }), false)
    assert.equal(f.opened.length, 2)
    assert.equal(await readFile(snapshotPath, 'utf8'), beforeRetirement)
  } finally { await f.cleanup() }
})

test('cloud Chrome retains Xvfb authorization but never inherits application secrets', () => {
  const result = cloudBrowserEnvironment({ DISPLAY: ':99', XAUTHORITY: '/tmp/synthetic-Xauthority',
    PATH: '/usr/bin', OTA_REVIEW_SECRET_KEY: 'never-forward', OTA_CLOUD_TOKEN: 'never-forward' })
  assert.deepEqual(result, { PATH: '/usr/bin', DISPLAY: ':99', XAUTHORITY: '/tmp/synthetic-Xauthority' })
})

test('cloud pilot scopes use confirmed UUIDs, separate profiles, and no unenrolled channels', () => {
  assert.notEqual(cloudProfileId(CLOUD_PILOTS[0]), cloudProfileId(CLOUD_PILOTS[1]))
  assert.equal(cloudPilotFor({ ...CLOUD_PILOTS[0], platformCode: 'MEITUAN' }), null)
  assert.equal(cloudPilotFor({ ...CLOUD_PILOTS[1], tenantId: 'another' }), null)
  assert.throws(() => cloudProfileId({}), /SCOPE_INVALID/)
})
test('only explicitly enrolled channels create dynamic scopes, including a second channel for a fixed pilot hotel', () => {
  const fixed = CLOUD_PILOTS[0]
  const hotel = { tenantId: fixed.tenantId, hotelId: fixed.hotelId,
    hotelCode: fixed.hotelCode, hotelName: '解放路 MOOD' }
  assert.deepEqual(cloudScopesForHotel(hotel).map(scope => scope.platformCode), ['CTRIP'])
  const enrolled = cloudScopesForHotel({ ...hotel, availablePlatforms: ['MEITUAN', 'CTRIP', 'MEITUAN', 'FLIGGY', 'DOUYIN', 'UNKNOWN'] })
  assert.deepEqual(enrolled.map(scope => scope.platformCode), ['CTRIP', 'MEITUAN', 'FLIGGY', 'DOUYIN'])
  assert.deepEqual(enrolled[1].store, { code: '002', name: '解放路 MOOD' })
  assert.notEqual(cloudProfileId(enrolled[0]), cloudProfileId(enrolled[1]))
  const other = { ...hotel, hotelId: '20000000-0000-4000-8000-000000000021', hotelCode: '021' }
  assert.deepEqual(cloudScopesForHotel(other), [])
  assert.deepEqual(cloudScopesForHotel({ ...other, availablePlatforms: ['CTRIP'] }).map(scope => scope.platformCode), ['CTRIP'])
  assert.equal(cloudPilotFor(cloudScopesForHotel({ ...other, availablePlatforms: ['CTRIP'] })[0]).portal,
    'https://ebooking.ctrip.com/login')
})
test('cloud protocol refuses arbitrary URLs, scripts, forged fields and invalid actions', () => {
  assert.throws(() => validateCloudEnvelope(request(undefined, { url: 'https://example.com' })), /REQUEST_INVALID/)
  assert.throws(() => validateCloudEnvelope(request(undefined, { actorId: '../admin' })), /REQUEST_INVALID/)
  assert.throws(() => validateCloudEnvelope(request(undefined, { action: 'evaluate' })), /REQUEST_INVALID/)
  assert.throws(() => validateCloudInput({ type: 'key', key: 'F12' }), /INPUT_INVALID/)
  assert.throws(() => validateCloudInput({ type: 'text', text: 'x', script: 'foo' }), /INPUT_INVALID/)
  assert.throws(() => validateCloudInput({ type: 'pointer', points: [{ x: 1280, y: 0 }] }), /INPUT_INVALID/)
  assert.throws(() => validateCloudInput({ type: 'text', text: 'bad\ntext' }), /INPUT_INVALID/)
  assert.throws(() => validateCloudInput({ type: 'pointer', points: Array(101).fill({ x: 1, y: 1 }) }), /INPUT_INVALID/)
  assert.doesNotThrow(() => validateCloudInput({ type: 'pointer', points: [{ x: 1, y: 1 }, { x: 200, y: 1 }] }))
})

test('private login fill accepts only scoped credentials and never accepts a public-shaped request', () => {
  const sessionId = '30000000-0000-4000-8000-000000000001'
  const valid = request(CLOUD_PILOTS[0], { action: 'fill-login', sessionId,
    credentials: { username: 'synthetic-user', password: 'example-synthetic-password' } })
  assert.doesNotThrow(() => validateCloudEnvelope(valid))
  assert.throws(() => validateCloudEnvelope({ ...valid, credentials: undefined }), /CREDENTIALS_INVALID/)
  assert.throws(() => validateCloudEnvelope({ ...valid, credentials: { username: 'user' } }), /CREDENTIALS_INVALID/)
  assert.throws(() => validateCloudEnvelope({ ...valid, credentials: { username: 'u', password: 'example-p', cookie: 'x' } }), /CREDENTIALS_INVALID/)
  assert.throws(() => validateCloudEnvelope({ ...valid, credentials: { username: 'u\n', password: 'example-p' } }), /CREDENTIALS_INVALID/)
  assert.throws(() => validateCloudEnvelope({ ...valid, url: 'https://example.com' }), /REQUEST_INVALID/)
  assert.throws(() => validateCloudEnvelope({ ...valid, sessionId: undefined }), /SESSION_REQUIRED/)
})

test('private login fill shares input sequence and blocks concurrent or foreign control without saving credentials', async () => {
  let releaseFill, enteredFill
  const entered = new Promise(resolve => { enteredFill = resolve })
  const finishing = new Promise(resolve => { releaseFill = resolve })
  const seen = []
  const f = await fixture({ fillLogin: async ({ platformCode, credentials }) => {
    seen.push({ platformCode, username: credentials.username, password: credentials.password })
    enteredFill()
    await finishing
    return { status: 'CREDENTIALS_FILLED' }
  } })
  try {
    const opened = await f.manager.execute(request(CLOUD_PILOTS[0], { action: 'open' }))
    const credentials = { username: 'synthetic-user', password: 'example-synthetic-password' }
    const fill = f.manager.execute(request(CLOUD_PILOTS[0], { action: 'fill-login',
      sessionId: opened.sessionId, credentials }))
    await entered
    await assert.rejects(f.manager.execute(request(CLOUD_PILOTS[0], { action: 'input',
      sessionId: opened.sessionId, sequence: 1, input: { type: 'text', text: 'stale' } })), /OTA_CLOUD_BUSY/)
    releaseFill()
    const result = await fill
    assert.equal(result.loginFillStatus, 'CREDENTIALS_FILLED')
    assert.equal(result.nextSequence, 2)
    assert.deepEqual(credentials, { username: '', password: '' })
    assert.deepEqual(seen, [{ platformCode: 'CTRIP', username: 'synthetic-user', password: 'example-synthetic-password' }])
    assert.doesNotMatch(JSON.stringify(result), /synthetic-user|example-synthetic-password/)
    await f.manager.execute(request(CLOUD_PILOTS[0], { action: 'input', sessionId: opened.sessionId,
      sequence: 1, input: { type: 'text', text: 'stale' } }))
    assert.deepEqual(f.input, [])
    await f.manager.execute(request(CLOUD_PILOTS[0], { action: 'input', sessionId: opened.sessionId,
      sequence: 2, input: { type: 'text', text: 'next' } }))
    assert.deepEqual(f.input, ['next'])
    await assert.rejects(f.manager.execute({ ...request(CLOUD_PILOTS[0], { action: 'fill-login',
      sessionId: opened.sessionId, credentials: { username: 'other', password: 'example-other-password' } }),
      actorId: secondActor }), /SESSION_EXPIRED/)
    assert.equal(seen.length, 1)
  } finally { releaseFill?.(); await f.cleanup() }
})

test('dynamic Ctrip verifies the official hotel link without assuming the internal store name matches', async () => {
  const scope = cloudScopesForHotel({ tenantId: CLOUD_PILOTS[0].tenantId,
    hotelId: '20000000-0000-4000-8000-000000000021', hotelCode: '021',
    hotelName: '内部简称', availablePlatforms: ['CTRIP'] })[0]
  const pilot = cloudPilotFor(scope)
  const page = links => ({ url: () => pilot.portal, locator: () => ({ evaluateAll: async () => links }) })
  const official = { href: 'https://hotels.ctrip.com/hotels/212121.html', name: '官方携程酒店名称' }
  assert.deepEqual(await inspectCloudHotel(page([official]), pilot),
    { state: 'READY', hotelId: '212121', propertyName: official.name })
  assert.equal((await inspectCloudHotel(page([{ ...official, name: ' ' }]), pilot)).state, 'STORE_UNVERIFIED')
  assert.equal((await inspectCloudHotel(page([official, official]), pilot)).state, 'LOGIN_REQUIRED')
  assert.equal((await inspectCloudHotel(page([{ ...official, href: 'https://example.com/hotels/212121.html' }]), pilot)).state,
    'STORE_UNVERIFIED')
})

test('dynamic Ctrip requires confirmation, rejects another hotel native ID, and schedules only bound profiles', async () => {
  const fixed = CLOUD_PILOTS[0], clock = Date.parse('2026-12-09T02:26:00Z')
  const hotel = number => cloudScopesForHotel({ tenantId: fixed.tenantId,
    hotelId: `20000000-0000-4000-8000-0000000000${number}`, hotelCode: `0${number}`,
    hotelName: `内部酒店${number}`, availablePlatforms: ['CTRIP'] })[0]
  const first = hotel(21), second = hotel(22)
  const identities = {
    [fixed.hotelId]: ready(fixed),
    [first.hotelId]: { state: 'READY', hotelId: '1234567', propertyName: '携程官方酒店一' },
    [second.hotelId]: { state: 'READY', hotelId: '212121', propertyName: '携程官方酒店二' },
  }
  const scoped = (scope, action, sessionId) => ({ tenantId: scope.tenantId, hotelId: scope.hotelId,
    platformCode: scope.platformCode, ...(scope.store ? { store: scope.store } : {}),
    actorId, action, ...(sessionId ? { sessionId } : {}) })
  const reads = []
  const f = await fixture({ automaticCollection: true, now: () => clock,
    inspect: async (_page, pilot) => identities[pilot.hotelId],
    readForecast: async () => assert.fail('Ctrip must use its own collector'),
    collect: async options => { await options.assertScope(); reads.push(options.profileId); return ctripResult(clock, options) } })
  let restored
  try {
    const fixedOpen = await f.manager.execute(scoped(fixed, 'open'))
    await f.manager.execute(scoped(fixed, 'inspect', fixedOpen.sessionId))
    await f.manager.execute(scoped(fixed, 'close', fixedOpen.sessionId))
    const a = await f.manager.execute(scoped(first, 'open'))
    assert.equal((await f.manager.execute(scoped(first, 'status'))).automationEnabled, false)
    await assert.rejects(f.manager.execute(scoped(first, 'inspect', a.sessionId)), /STORE_ALREADY_BOUND/)
    identities[first.hotelId] = { ...identities[first.hotelId], hotelId: '212121' }
    await assert.rejects(f.manager.execute(scoped(first, 'bind', a.sessionId)), /CONFIRMATION_REQUIRED/)
    const candidate = await f.manager.execute(scoped(first, 'inspect', a.sessionId))
    assert.deepEqual(candidate.candidate, { propertyName: '携程官方酒店一' })
    identities[first.hotelId] = { ...identities[first.hotelId], propertyName: '另一携程酒店' }
    await assert.rejects(f.manager.execute(scoped(first, 'bind', a.sessionId)), /CONFIRMATION_REQUIRED/)
    identities[first.hotelId] = { ...identities[first.hotelId], propertyName: '携程官方酒店一' }
    await f.manager.execute(scoped(first, 'inspect', a.sessionId))
    const bound = await f.manager.execute(scoped(first, 'bind', a.sessionId))
    assert.equal(bound.binding.hotelId, '212121')
    assert.equal(bound.automationEnabled, true)
    await f.manager.execute(scoped(first, 'close', a.sessionId))

    const b = await f.manager.execute(scoped(second, 'open'))
    await assert.rejects(f.manager.execute(scoped(second, 'inspect', b.sessionId)), /STORE_ALREADY_BOUND/)
    identities[second.hotelId] = { ...identities[second.hotelId], hotelId: '222222' }
    await f.manager.execute(scoped(second, 'inspect', b.sessionId))
    await f.manager.execute(scoped(second, 'bind', b.sessionId))
    await f.manager.execute(scoped(second, 'close', b.sessionId))

    assert.equal(await f.manager.autoTick(), true)
    assert.deepEqual(new Set(reads), new Set([fixed, first, second].map(cloudProfileId)))
    for (const scope of [fixed, first, second]) {
      const result = await f.manager.execute(scoped(scope, 'status'))
      assert.equal(result.lastAutomaticAttempt.status, 'SUCCESS')
      assert.equal(result.latest.hotelId, identities[scope.hotelId].hotelId)
    }
    restored = createCloudBrowserManager({ root: f.root })
    assert.equal((await restored.execute(scoped(first, 'status'))).binding.propertyName, '携程官方酒店一')
    assert.equal((await restored.execute(scoped(second, 'status'))).binding.hotelId, '222222')
  } finally { await restored?.closeAll(); await f.cleanup() }
})

test('two additional Meituan hotels use the same template with separate sessions and explicit binding', async () => {
  const first = testStore(21), second = testStore(22), third = testStore(23)
  const firstIdentity = { state: 'READY', poiId: '212121', partnerId: '5555', propertyName: '合成美团酒店一' }
  const secondIdentity = { state: 'READY', poiId: '222222', partnerId: '5555', propertyName: '合成美团酒店二' }
  const identity = { [first.hotelId]: firstIdentity, [second.hotelId]: firstIdentity }
  const inspect = async (_page, pilot) => identity[pilot.hotelId]
  const scoped = (store, action, sessionId) => ({ ...store, actorId, action, ...(sessionId ? { sessionId } : {}) })
  const f = await fixture({ inspect })
  try {
    assert.equal(cloudPilotFor(first).portal, CLOUD_PILOTS[1].portal)
    const a = await f.manager.execute(scoped(first, 'open'))
    const b = await f.manager.execute(scoped(second, 'open'))
    assert.notEqual(a.sessionId, b.sessionId)
    assert.notEqual(f.opened[0].directory, f.opened[1].directory)
    await assert.rejects(f.manager.execute(scoped(third, 'open')), /CAPACITY_REACHED/)
    await assert.rejects(f.manager.execute(scoped(first, 'bind', a.sessionId)), /CONFIRMATION_REQUIRED/)
    const candidate = await f.manager.execute(scoped(first, 'inspect', a.sessionId))
    assert.equal(candidate.status, 'STORE_CONFIRMATION_REQUIRED')
    assert.deepEqual(candidate.candidate, { propertyName: firstIdentity.propertyName })
    assert.equal(candidate.binding, null)
    assert.equal((await f.manager.execute({ ...scoped(first, 'status'), actorId: secondActor })).candidate, null)
    assert.equal((await f.manager.execute(scoped(first, 'bind', a.sessionId))).binding.poiId, firstIdentity.poiId)
    await assert.rejects(f.manager.execute(scoped(second, 'inspect', b.sessionId)), /STORE_ALREADY_BOUND/)
    identity[second.hotelId] = ready(CLOUD_PILOTS[1])
    await assert.rejects(f.manager.execute(scoped(second, 'inspect', b.sessionId)), /STORE_ALREADY_BOUND/)
    identity[second.hotelId] = secondIdentity
    await f.manager.execute(scoped(second, 'inspect', b.sessionId))
    identity[second.hotelId] = { ...secondIdentity, poiId: '333333' }
    await assert.rejects(f.manager.execute(scoped(second, 'bind', b.sessionId)), /CONFIRMATION_REQUIRED/)
    identity[second.hotelId] = secondIdentity
    await f.manager.execute(scoped(second, 'inspect', b.sessionId))
    await f.manager.execute(scoped(second, 'bind', b.sessionId))
    identity[second.hotelId] = firstIdentity
    await assert.rejects(f.manager.execute(scoped(second, 'collect', b.sessionId)), /STORE_CHANGED/)
    await f.manager.closeAll()
    const restored = createCloudBrowserManager({ root: f.root })
    try {
      assert.deepEqual((await restored.execute(scoped(first, 'status'))).binding, firstIdentity)
      assert.deepEqual((await restored.execute(scoped(second, 'status'))).binding, secondIdentity)
    } finally { await restored.closeAll() }
  } finally { await f.cleanup() }
})

test('bound Meituan profiles use their own scopes for scheduled template reads', async () => {
  const stores = [testStore(21), testStore(22)]
  const clock = Date.parse('2026-11-24T02:26:00.000Z')
  const reads = []
  const f = await fixture({ automaticCollection: true, now: () => clock,
    inspect: async (_page, pilot) => ({ state: 'READY', poiId: `777${pilot.store.code}`, partnerId: '5555', propertyName: pilot.store.name }),
    readForecast: async ({ scope, includeBooking, assertScope }) => {
      await assertScope()
      reads.push([scope.poiId, includeBooking])
      return { live: { period: 'LIVE', businessDate: '2026-11-24',
        observedAt: new Date(clock).toISOString(), sourceUpdatedAt: new Date(clock - 60_000).toISOString(),
        exposure: Number(scope.poiId), browse: 12, paid: 0 },
      booking: { observedAt: new Date(clock).toISOString(), hours: Array.from({ length: 24 }, (_, hour) => ({ hour })) } }
    },
    collect: async () => { throw new Error('MEITUAN_DATA_HTTP_403') },
  })
  try {
    for (const scope of stores) {
      const open = await f.manager.execute({ ...scope, actorId, action: 'open' })
      const req = { ...scope, actorId, sessionId: open.sessionId }
      await f.manager.execute({ ...req, action: 'inspect' })
      await f.manager.execute({ ...req, action: 'bind' })
      await f.manager.execute({ ...req, action: 'close' })
    }
    assert.equal(await f.manager.autoTick(), true)
    assert.equal(await f.manager.autoTick(), false)
    assert.deepEqual(reads, [['777021', true], ['777022', true]])
    for (const scope of stores) {
      const { latest, automationEnabled } = await f.manager.execute({ ...scope, actorId, action: 'status' })
      assert.equal(automationEnabled, true)
      assert.equal(latest.datasets.TODAY.cards[0].value, Number(`777${scope.store.code}`))
      assert.equal(latest.datasets.TODAY.cards[2].value, 0)
      assert.equal(latest.datasets.BOOKING_HOURS.data.hours.length, 24)
      assert.equal(latest.sourceIssues.HISTORICAL, 'MEITUAN_DATA_HTTP_403')
    }
  } finally { await f.cleanup() }
})
test('cloud network does not admit localhost, arbitrary hosts, unsafe schemes or known mutations', () => {
  for (const url of ['http://eb.meituan.com', 'https://127.0.0.1', 'file:///etc/passwd',
    'https://me.meituan.com.evil.test', 'https://me.meituan.com:8443', 'https://u:p@me.meituan.com']) {
    assert.equal(cloudNetworkAllowed('MEITUAN', url), false)
  }
  assert.equal(cloudNetworkAllowed('MEITUAN', 'https://me.meituan.com/api/refund', 'POST'), false)
  assert.equal(cloudNetworkAllowed('MEITUAN', 'https://eb.meituan.com/', 'DELETE'), false)
  assert.equal(cloudNetworkAllowed('CTRIP', 'https://ebooking.ctrip.com/login', 'POST'), true)
  assert.equal(cloudNetworkAllowed('MEITUAN', 'https://verify.meituan.com/', 'POST'), true)
})
test('unexpected error details cannot disclose credentials through the public protocol', () => {
  assert.equal(cloudError(new Error('password=secret')), 'OTA_CLOUD_OPERATION_FAILED')
  assert.equal(cloudError(new Error('MEITUAN_DATA_HTTP_403')), 'MEITUAN_DATA_HTTP_403')
  for (const source of ['page', 'frame', 'locator']) {
    const wrapped = new Error(`${source}.evaluate: Error: MEITUAN_DATA_SCOPE_MISMATCH\nexample-sensitive-detail`)
    assert.equal(cloudError(wrapped), 'MEITUAN_DATA_SCOPE_MISMATCH')
  }
  for (const message of [
    'https://example.invalid/path/MEITUAN_DATA_SCOPE_MISMATCH',
    'request failed; page.evaluate: Error: MEITUAN_DATA_SCOPE_MISMATCH',
    'browser.evaluate: Error: MEITUAN_DATA_SCOPE_MISMATCH',
    'page.evaluate: Error: UNKNOWN_DATA_SCOPE_MISMATCH',
    'page.evaluate: Error: MEITUAN_DATA_SCOPE_MISMATCH extra',
    'page.evaluate: Error:\nMEITUAN_DATA_SCOPE_MISMATCH',
    `page.evaluate: Error: MEITUAN_DATA_SCOPE_MISMATCH\n${'x'.repeat(8192)}`,
  ]) assert.equal(cloudError(new Error(message)), 'OTA_CLOUD_OPERATION_FAILED')
  const timeout = new Error('https://example.invalid/private-path')
  timeout.name = 'TimeoutError'
  assert.equal(cloudError(timeout), 'OTA_CLOUD_TIMEOUT')
  assert.equal(typeof collectForecastSource, 'function')
})
test('the 009 forecast reader requires a saved binding and respects interactive profile ownership', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  const interactive = extras => request(pilot, extras)
  const scheduled = extras => request(pilot, { action: 'forecast-source', actorId: CLOUD_FORECAST_ACTOR_ID, ...extras })
  let reads = 0
  const f = await fixture({ readForecast: async ({ includeBooking, assertScope }) => {
    await assertScope()
    reads++
    return { includeBooking }
  } })
  try {
    assert.throws(() => validateCloudEnvelope(scheduled({ hotelId: CLOUD_PILOTS[0].hotelId })), /REQUEST_INVALID/)
    assert.throws(() => validateCloudEnvelope(scheduled({ includeBooking: 'true' })), /REQUEST_INVALID/)
    assert.throws(() => validateCloudEnvelope(scheduled({ roomNightsOnly: 'true' })), /REQUEST_INVALID/)
    assert.throws(() => validateCloudEnvelope(scheduled({ roomNightsOnly: true, sessionId: actorId })), /REQUEST_INVALID/)
    assert.throws(() => validateCloudEnvelope(scheduled({ roomNightsOnly: true, actorId, sessionId: actorId })), /REQUEST_INVALID/)
    assert.throws(() => validateCloudEnvelope(interactive({ action: 'forecast-source' })), /SESSION_REQUIRED/)
    await assert.rejects(f.manager.execute(scheduled()), /BINDING_REQUIRED/)
    assert.equal(f.opened.length, 0)
    const opened = await f.manager.execute(interactive({ action: 'open' }))
    await f.manager.execute(interactive({ action: 'inspect', sessionId: opened.sessionId }))
    await assert.rejects(f.manager.execute(scheduled()), /IN_USE/)
    await assert.rejects(f.manager.execute(interactive({ action: 'forecast-source', actorId: secondActor, sessionId: opened.sessionId })), /SESSION_EXPIRED/)
    assert.deepEqual(await f.manager.execute(interactive({ action: 'forecast-source', sessionId: opened.sessionId, includeBooking: true })), { includeBooking: true })
    await f.manager.execute(interactive({ action: 'close', sessionId: opened.sessionId }))
    assert.deepEqual(await f.manager.execute(scheduled()), { includeBooking: false })
    assert.equal(f.opened.length, 2)
    assert.equal(f.opened[1].directory, f.opened[0].directory)
    assert.equal(f.opened[1].context.closed, true)
    assert.equal(reads, 2)
  } finally { await f.cleanup() }
})

test('009 day close reads only yesterday through a bound, background-owned cloud profile', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  const clock = Date.parse('2026-11-29T01:36:00.000Z')
  const dayClose = extras => request(pilot, { action: 'forecast-day-close', actorId: CLOUD_FORECAST_ACTOR_ID,
    businessDate: '2026-11-28', ...extras })
  let reads = 0
  const f = await fixture({ now: () => clock, readDayClose: async ({ scope, businessDate, assertScope }) => {
    await assertScope()
    reads++
    assert.equal(scope.poiId, pilot.poiId)
    assert.equal(businessDate, '2026-11-28')
    return { businessDate, observedAt: new Date(clock).toISOString(), browse: 452,
      source: 'MEITUAN_OFFICIAL_YESTERDAY_FUNNEL' }
  } })
  try {
    assert.throws(() => validateCloudEnvelope(dayClose({ businessDate: '2026-11-27', sessionId: actorId })), /REQUEST_INVALID/)
    assert.throws(() => validateCloudEnvelope(dayClose({ actorId })), /REQUEST_INVALID/)
    assert.throws(() => validateCloudEnvelope(dayClose({ businessDate: '2026-02-30' })), /REQUEST_INVALID/)
    assert.throws(() => validateCloudEnvelope(dayClose({ includeBooking: true })), /REQUEST_INVALID/)
    assert.throws(() => validateCloudEnvelope(dayClose({ hotelId: CLOUD_PILOTS[0].hotelId })), /REQUEST_INVALID/)
    await assert.rejects(f.manager.execute(dayClose()), /BINDING_REQUIRED/)
    assert.equal(f.opened.length, 0)
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    await assert.rejects(f.manager.execute(dayClose()), /IN_USE/)
    await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    await assert.rejects(f.manager.execute(dayClose({ businessDate: '2026-11-27' })), /DATE_MISMATCH/)
    assert.equal(f.opened.length, 1)
    assert.deepEqual(await f.manager.execute(dayClose()), { businessDate: '2026-11-28',
      observedAt: new Date(clock).toISOString(), browse: 452, source: 'MEITUAN_OFFICIAL_YESTERDAY_FUNNEL' })
    assert.equal(reads, 1)
    assert.equal(f.opened.length, 2)
    assert.equal(f.opened[1].directory, f.opened[0].directory)
    assert.equal(f.opened[1].context.closed, true)
  } finally { await f.cleanup() }
})

test('009 room-night retries skip the funnel and report a sanitized failure', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  const clock = Date.parse('2026-11-24T14:06:23Z')
  const clicks = []
  let unavailable = false
  const frame = {
    url: () => 'https://eb.meituan.com/newhb-sub-app/data-center-pc/index.html',
    getByText: label => ({
      filter() { return this }, first() { return this }, locator: () => frame,
      count: async () => 1, waitFor: async () => {},
      click: async () => {
        clicks.push(label)
        if (unavailable) throw new Error('internal browser error')
      },
    }),
  }
  const response = {
    url: () => `https://eb.meituan.com/api/v1/ebooking/home/businessData?poiId=${pilot.poiId}&partnerId=${pilot.partnerId}&dateRange=0&dataScope=vpoi&deviceType=1`,
    request: () => ({ method: () => 'GET', frame: () => frame }),
    status: () => 200,
    body: async () => Buffer.from(JSON.stringify({ status: 0, data: { rtDataUpdateTime: '数据更新时间：2026/11/24 22:06',
      cards: [
        { id: 'PAY_ROOMNIGHT', title: '销售间夜', value: 27, suffix: '间夜' },
        { id: 'CONSUME_ROOMNIGHT_SPLIT_EX_7DAYS_REFUND', title: '入住间夜', value: 19, suffix: '间夜' },
      ],
    } })),
  }
  const f = await fixture({ now: () => clock, launch: async () => ({ context: { close: async () => {} },
    page: { frames: () => [frame], waitForResponse: async match => match(response) ? response : null } }) })
  try {
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    const retry = request(pilot, { action: 'forecast-source', actorId: CLOUD_FORECAST_ACTOR_ID, roomNightsOnly: true })
    assert.deepEqual(await f.manager.execute(retry), { roomNights: {
      businessDate: '2026-11-24', sourceUpdatedAt: '2026-11-24T14:06:00.000Z', observedAt: '2026-11-24T14:06:23.000Z',
      period: 'LIVE', sold: 27, stayed: 19,
    } })
    assert.deepEqual(clicks, ['首页', '昨日', '今日实时'])
    unavailable = true
    assert.deepEqual(await f.manager.execute(retry), { roomNightsIssue: 'OTA_CLOUD_OPERATION_FAILED' })
  } finally { await f.cleanup() }
})

test('manual 009 collection waits for the merchant frame after navigation and still rejects a changed store', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  let loading = false, changed = false
  const f = await fixture({
    inspect: async () => {
      if (changed) return { state: 'STORE_MISMATCH' }
      if (loading) { loading = false; return { state: 'LOGIN_REQUIRED' } }
      return ready(pilot)
    },
    readForecast: async ({ assertScope }) => {
      loading = true
      await assertScope(true)
      const observedAt = new Date().toISOString()
      return { live: { period: 'LIVE', businessDate: new Date(Date.now() + 8 * 60 * 60_000).toISOString().slice(0, 10),
        observedAt, sourceUpdatedAt: observedAt, exposure: 1, browse: 1, paid: 0 } }
    },
  })
  try {
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    await f.manager.execute(request(pilot, { action: 'collect', sessionId: opened.sessionId }))
    let state
    for (let attempt = 0; attempt < 40; attempt++) {
      state = await f.manager.execute(request(pilot))
      if (!state.busy) break
      await delay(20)
    }
    assert.equal(state.latest.datasets.TODAY.cards[2].value, 0)
    assert.equal(state.lastErrorCode, null)
    changed = true
    const rejected = await f.manager.execute(request(pilot, { action: 'collect', sessionId: opened.sessionId }))
    assert.equal(rejected.status, 'STORE_MISMATCH')
    assert.equal(rejected.lastErrorCode, 'OTA_CLOUD_LOGIN_OR_STORE_REQUIRED')
  } finally { await f.cleanup() }
})

test('manual and scheduled live cards attach peers only to the same metric, value and source minute', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  let clock = Date.parse('2026-12-09T02:26:15Z'), mode = 'VALID'
  const f = await fixture({ automaticCollection: true, now: () => clock,
    collect: async () => { throw new Error('MEITUAN_DATA_HTTP_403') },
    readForecast: async ({ scope, includeComparisons }) => {
      assert.equal(scope.poiId, pilot.poiId)
      assert.equal(includeComparisons, true)
      const businessDate = '2026-12-09', updated = new Date(clock - 15_000).toISOString()
      const cards = [
        { id: 'PAY_ORDER_CNT', label: '支付订单数', value: 3, suffix: '单', rank: { position: 6, peers: 21 } },
        { id: 'EXPOSURE_UV', label: '曝光人数', value: 100, suffix: '次', rank: { position: 4, peers: 21 } },
        { id: 'INTENTION_UV', label: '浏览人数', value: 20, suffix: '人', rank: { position: 5, peers: 21 } },
      ].map(card => ({ ...card, comparisons: [{ kind: 'TEXT', label: '同行均值', values: ['10.5'] }] }))
      if (mode === 'WRONG_METRIC') Object.assign(cards[0], { id: 'PAY_ORDER_CNT_UV', label: '支付转化率', rank: { position: 14, peers: 21 } })
      if (mode === 'WRONG_VALUE') cards.forEach(card => { card.value += 1 })
      return { live: { period: 'LIVE', businessDate, observedAt: new Date(clock).toISOString(),
        sourceUpdatedAt: updated, exposure: 100, browse: 20, paid: 3 },
      comparisons: mode === 'UNAVAILABLE' ? null : { period: 'LIVE',
        businessDate: mode === 'WRONG_DATE' ? '2026-12-08' : businessDate,
        observedAt: new Date(clock).toISOString(), sourceUpdatedAt: mode === 'WRONG_MINUTE'
          ? new Date(clock - 120_000).toISOString() : updated, cards,
        rates: [{ id: 'PAY_ORDER_CNT_UV', label: '支付转化率', source: 'PLATFORM', value: 15,
          displayValue: '15', suffix: '%', rank: { position: 14, peers: 21 }, comparisons: [] }] },
      comparisonsIssue: mode === 'UNAVAILABLE' ? 'MEITUAN_DATA_HTTP_403' : null }
    } })
  try {
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    await f.manager.execute(request(pilot, { action: 'collect', sessionId: opened.sessionId }))
    let manual
    for (let attempt = 0; attempt < 20; attempt++) {
      manual = await f.manager.execute(request(pilot))
      if (!manual.busy) break
      await delay(10)
    }
    assert.deepEqual(manual.latest.datasets.TODAY.cards.map(card => card.rank.position), [4, 5, 6])
    assert.deepEqual(manual.latest.datasets.TODAY.rates.map(rate => rate.rank?.position), [undefined, 14])
    await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    for (const scenario of ['VALID', 'WRONG_METRIC', 'WRONG_DATE', 'WRONG_MINUTE', 'WRONG_VALUE', 'UNAVAILABLE']) {
      mode = scenario
      assert.equal(await f.manager.autoTick(), true)
      const { latest } = await f.manager.execute(request(pilot))
      const cards = latest.datasets.TODAY.cards
      assert.deepEqual(cards.map(card => card.value), [100, 20, 3])
      assert.deepEqual(latest.datasets.TODAY.rates.map(rate => rate.id), mode === 'VALID'
        ? ['EXPOSURE_TO_BROWSE', 'PAY_ORDER_CNT_UV'] : ['EXPOSURE_TO_BROWSE'])
      if (mode === 'VALID') {
        assert.deepEqual(cards.map(card => card.rank.position), [4, 5, 6])
        assert.equal(cards[0].suffix, '次')
        assert.equal(cards[0].comparisons[0].values[0], '10.5')
      } else if (mode === 'WRONG_METRIC') {
        assert.equal(cards[2].rank, undefined)
        assert.equal(cards[0].rank.position, 4)
      } else assert.ok(cards.every(card => card.rank === undefined))
      if (mode === 'UNAVAILABLE') assert.equal(latest.sourceIssues.TODAY_COMPARISONS, 'MEITUAN_DATA_HTTP_403')
      clock += 2 * 60 * 60_000
    }
  } finally { await f.cleanup() }
})

test('009 automatic collection uses a saved scoped profile, reports TODAY separately, and preserves good data on failure', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  let clock = Date.parse('2026-11-24T02:26:00.000Z') // Beijing 10:26
  let failForecast = false, failHistorical = false
  let historicalReads = 0
  const f = await fixture({ automaticCollection: true, now: () => clock,
    collect: async ({ binding, assertScope }) => {
      await assertScope()
      if (failHistorical) throw new Error('MEITUAN_DATA_HTTP_403')
      historicalReads++
      return { status: 'PARTIAL', completedAt: new Date(clock).toISOString(), readyForAlerts: false,
        missing: ['STAYED_ORDERS', 'COMPLETE_PERIOD_REVIEWS', 'COMPARABLE_COMPETITOR_PRICES'],
        datasets: { ...Object.fromEntries(['YESTERDAY', 'LAST_7_DAYS', 'LAST_30_DAYS'].map(period => [period,
          { provider: 'MEITUAN', period, observedAt: new Date(clock).toISOString(),
            publicationStatus: 'SOURCE_DATE_CONFIRMATION_REQUIRED', readyForAlerts: false,
            scope: { poiId: binding.poiId, partnerId: binding.partnerId },
            cards: [{ id: 'sample', label: '已读平台卡片', displayValue: String(historicalReads) }] }])),
          inventory: { provider: 'MEITUAN', observedAt: new Date(clock).toISOString(), status: 'MANUAL_ONLY' } } }
    },
    readForecast: async ({ assertScope }) => {
      await assertScope()
      if (failForecast) throw new Error('MEITUAN_DATA_HTTP_403')
      return { live: { period: 'LIVE', businessDate: new Date(clock + 8 * 60 * 60_000).toISOString().slice(0, 10),
        observedAt: new Date(clock).toISOString(), sourceUpdatedAt: new Date(clock - 60_000).toISOString(),
        exposure: 3191, browse: 334, paid: 22 } }
    } })
  try {
    assert.equal(await f.manager.autoTick(), false) // no verified store binding
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    assert.equal(await f.manager.autoTick(), false) // the administrator owns this profile
    await f.manager.execute(request(pilot, { action: 'collect', sessionId: opened.sessionId }))
    let manual
    for (let attempt = 0; attempt < 20; attempt++) {
      manual = await f.manager.execute(request(pilot))
      if (manual.latest?.datasets?.inventory) break
      await delay(10)
    }
    assert.equal(manual.latest?.datasets?.inventory.status, 'MANUAL_ONLY')
    await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    assert.equal(await f.manager.autoTick(), true)
    const result = await f.manager.execute(request(pilot))
    assert.equal(result.automationEnabled, true)
    assert.equal(result.latest.status, 'PARTIAL')
    assert.equal(result.latest.datasets.TODAY.publicationStatus, 'VERIFIED_LIVE')
    assert.equal(result.latest.datasets.TODAY.businessDate, '2026-11-24')
    assert.deepEqual(result.latest.datasets.TODAY.cards.map(card => card.value), [3191, 334, 22])
    assert.equal(result.latest.readyForAlerts, false)
    assert.deepEqual(result.latest.datasets.inventory, manual.latest.datasets.inventory)
    assert.equal(result.lastAutomaticAttempt.status, 'PARTIAL')
    assert.equal(result.lastAutomaticAttempt.sources.HISTORICAL.status, 'CAPTURED_UNVERIFIED')
    assert.equal(result.lastAutomaticAttempt.sources.TODAY.status, 'SUCCESS')
    assert.equal(f.opened.length, 2)
    assert.equal(f.opened[1].directory, f.opened[0].directory)
    assert.equal(f.opened[1].context.closed, true)
    assert.equal(await f.manager.autoTick(), false) // same two-hour slot is idempotent
    clock += 2 * 60 * 60_000
    failForecast = true
    assert.equal(await f.manager.autoTick(), true)
    const failed = await f.manager.execute(request(pilot))
    assert.equal(failed.lastAutomaticAttempt.status, 'PARTIAL')
    assert.equal(failed.lastAutomaticAttempt.errorCode, 'MEITUAN_DATA_HTTP_403')
    assert.equal(failed.lastAutomaticAttempt.sources.HISTORICAL.status, 'CAPTURED_UNVERIFIED')
    assert.equal(failed.lastAutomaticAttempt.sources.TODAY.status, 'FAILED')
    assert.equal(failed.latest.datasets.YESTERDAY.cards[0].displayValue, '3')
    assert.deepEqual(failed.latest.datasets.TODAY, result.latest.datasets.TODAY)
    clock = Date.parse('2026-11-25T02:26:00.000Z')
    failHistorical = true; failForecast = false
    assert.equal(await f.manager.autoTick(), true)
    const todayOnly = await f.manager.execute(request(pilot))
    assert.equal(todayOnly.lastAutomaticAttempt.status, 'PARTIAL')
    assert.equal(todayOnly.lastAutomaticAttempt.sources.HISTORICAL.status, 'FAILED')
    assert.equal(todayOnly.lastAutomaticAttempt.sources.TODAY.status, 'SUCCESS')
    assert.deepEqual(Object.keys(todayOnly.latest.datasets), ['inventory', 'TODAY']) // manual data remains, prior-day rolling windows do not
    clock = Date.parse('2026-11-26T02:26:00.000Z')
    failForecast = true
    assert.equal(await f.manager.autoTick(), false)
    const neither = await f.manager.execute(request(pilot))
    assert.equal(neither.lastAutomaticAttempt.status, 'FAILED')
    assert.deepEqual(Object.keys(neither.latest.datasets), ['inventory']) // a prior day's live value is never relabelled as today
    assert.equal(neither.latest.completedAt, todayOnly.latest.completedAt) // failure is not a fresh collection
    const stored = await readFile(join(f.root, 'snapshots', `${cloudProfileId(pilot)}.json`), 'utf8')
    assert.doesNotMatch(stored, /password|cookies|guestName|sessionId|actorId/)
  } finally { await f.cleanup() }
})

test('009 startup catch-up runs after 09:15, and a failed slot stays attempted across worker restarts', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  let clock = Date.parse('2026-11-24T00:25:00.000Z') // Beijing 08:25
  let reads = 0
  const f = await fixture({ automaticCollection: true, now: () => clock,
    collect: async () => { reads++; throw new Error('MEITUAN_DATA_HTTP_403') } })
  let restarted
  try {
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    assert.equal(await f.manager.autoTick(), false) // yesterday's provider cards are not published yet
    clock = Date.parse('2026-11-24T01:14:00.000Z') // Beijing 09:14
    assert.equal(await f.manager.autoTick({ startup: true }), false)
    assert.equal(reads, 0)
    clock += 60_000 // Beijing 09:15; catch up the 08:00–09:59 slot
    assert.equal(await f.manager.autoTick({ startup: true }), false)
    assert.equal(reads, 1)
    const attempted = await f.manager.execute(request(pilot))
    assert.equal(attempted.latest.completedAt, null)
    assert.deepEqual({ slotKey: attempted.lastAutomaticAttempt.slotKey,
      status: attempted.lastAutomaticAttempt.status,
      errorCode: attempted.lastAutomaticAttempt.errorCode },
    { slotKey: '2026-11-24T08', status: 'FAILED', errorCode: 'MEITUAN_DATA_HTTP_403' })
    assert.equal(await f.manager.autoTick({ startup: true }), false)
    clock = Date.parse('2026-11-24T04:20:00.000Z') // Beijing 12:20, before the regular :25 window
    assert.equal(await f.manager.autoTick(), false)
    assert.equal(await f.manager.autoTick({ startup: true }), false)
    assert.equal(reads, 2)
    clock += 6 * 60_000 // the regular 12:25 slot must not retry the failed catch-up
    assert.equal(await f.manager.autoTick(), false)
    assert.equal(reads, 2)
    restarted = createCloudBrowserManager({ root: f.root, automaticCollection: true, now: () => clock,
      launch: async () => { throw new Error('REPEATED_SLOT_LAUNCH') } })
    assert.equal(await restarted.autoTick({ startup: true }), false)
    assert.equal(reads, 2)
  } finally {
    await restarted?.closeAll()
    await f.cleanup()
  }
})

test('009 automatic collection releases its profile after a bounded read timeout', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  const clock = Date.parse('2026-11-24T02:26:00.000Z')
  let todayRead = false
  const f = await fixture({ automaticCollection: true, automaticTimeoutMs: 40, now: () => clock,
    readForecast: async ({ assertScope }) => {
      await assertScope()
      todayRead = true
      return { live: { period: 'LIVE', businessDate: '2026-11-24',
        observedAt: new Date(clock).toISOString(), sourceUpdatedAt: new Date(clock - 60_000).toISOString(),
        exposure: 12, browse: 8, paid: 2 } }
    },
    collect: async () => { assert.equal(todayRead, true); return new Promise(() => {}) } })
  try {
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    assert.equal(await f.manager.autoTick(), true)
    const view = await f.manager.execute(request(pilot))
    assert.equal(view.busy, false)
    assert.equal(view.lastAutomaticAttempt.status, 'PARTIAL')
    assert.equal(view.lastAutomaticAttempt.errorCode, 'OTA_CLOUD_COLLECTION_TIMEOUT')
    assert.equal(view.lastAutomaticAttempt.sources.HISTORICAL.errorCode, 'OTA_CLOUD_COLLECTION_TIMEOUT')
    assert.equal(view.lastAutomaticAttempt.sources.TODAY.status, 'SUCCESS')
    assert.deepEqual(Object.keys(view.latest.datasets), ['TODAY'])
    assert.deepEqual(view.latest.datasets.TODAY.cards.map(card => card.value), [12, 8, 2])
    assert.equal(f.opened.at(-1).context.closed, true)
  } finally { await f.cleanup() }
})

test('009 automatic collection tolerates a briefly empty merchant frame during data-center navigation', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  const clock = Date.parse('2026-11-24T02:26:00.000Z')
  let transientReads = 2, inDataCenter = false
  const f = await fixture({ automaticCollection: true, automaticTimeoutMs: 5_000, now: () => clock,
    inspect: async (_page, scope) => {
      if (inDataCenter && transientReads-- > 0) return { state: 'LOGIN_REQUIRED' }
      return ready(scope)
    },
    readForecast: async ({ assertScope }) => {
      inDataCenter = true
      await assertScope()
      return { live: { period: 'LIVE', businessDate: '2026-11-24',
        observedAt: new Date(clock).toISOString(), sourceUpdatedAt: new Date(clock - 60_000).toISOString(),
        exposure: 12, browse: 8, paid: 2 } }
    },
    collect: async () => { throw new Error('MEITUAN_DATA_HTTP_403') } })
  try {
    const opened = await f.manager.execute(request(pilot, { action: 'open' }))
    await f.manager.execute(request(pilot, { action: 'inspect', sessionId: opened.sessionId }))
    await f.manager.execute(request(pilot, { action: 'close', sessionId: opened.sessionId }))
    assert.equal(await f.manager.autoTick(), true)
    const view = await f.manager.execute(request(pilot))
    assert.ok(transientReads < 0)
    assert.equal(view.lastAutomaticAttempt.sources.TODAY.status, 'SUCCESS')
    assert.equal(view.lastAutomaticAttempt.sources.HISTORICAL.status, 'FAILED')
    assert.deepEqual(view.latest.datasets.TODAY.cards.map(card => card.value), [12, 8, 2])
  } finally { await f.cleanup() }
})

test('the 009 background reader waits for a newly restored workbench and refuses a mismatched store', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  const interactive = extras => request(pilot, extras)
  let observed = 'READY'
  let reads = 0
  const f = await fixture({
    inspect: async (_page, scope) => {
      if (observed === 'LOADING_ONCE') {
        observed = 'READY'
        return { state: 'LOGIN_REQUIRED' }
      }
      return observed === 'READY' ? ready(scope) : { state: 'STORE_MISMATCH' }
    },
    readForecast: async () => { reads++; return { live: {} } },
  })
  try {
    const opened = await f.manager.execute(interactive({ action: 'open' }))
    await f.manager.execute(interactive({ action: 'inspect', sessionId: opened.sessionId }))
    await f.manager.execute(interactive({ action: 'close', sessionId: opened.sessionId }))
    const scheduled = interactive({ action: 'forecast-source', actorId: CLOUD_FORECAST_ACTOR_ID })
    observed = 'LOADING_ONCE'
    assert.deepEqual(await f.manager.execute(scheduled), { live: {} })
    observed = 'STORE_MISMATCH'
    await assert.rejects(f.manager.execute(scheduled), /LOGIN_OR_STORE_REQUIRED/)
    assert.equal(reads, 1)
    assert.equal(f.opened.at(-1).context.closed, true)
  } finally { await f.cleanup() }
})

test('Meituan verification ignores an attached frame that has no URL yet', async () => {
  const pilot = CLOUD_PILOTS.find(store => store.hotelCode === '009')
  const page = { url: () => 'https://me.meituan.com/ebooking/merchant/ebIframe', frames: () => [
    { url: () => '' },
    { url: () => 'https://eb.meituan.com/ebooking/new-workbench/index.html',
      locator: () => ({ innerText: async () => pilot.propertyName }) },
  ] }
  assert.deepEqual(await inspectCloudHotel(page, pilot), {
    state: 'READY', poiId: pilot.poiId, partnerId: pilot.partnerId, propertyName: pilot.propertyName,
  })
})

test('the data-center update timestamp must name the current Beijing day and be current', () => {
  const observedAt = '2026-11-23T12:03:00.000Z'
  const epoch = (date, time) => String(Date.parse(`${date}T${time}:00+08:00`))
  assert.deepEqual(meituanRealtimeTimestamp(epoch('2026-11-23', '19:59'), observedAt),
    { businessDate: '2026-11-23', sourceUpdatedAt: '2026-11-23T11:59:00.000Z', observedAt })
  assert.throws(() => meituanRealtimeTimestamp('-', observedAt), /UPDATE_UNVERIFIED/)
  assert.throws(() => meituanRealtimeTimestamp(1795477757, observedAt), /UPDATE_UNVERIFIED/)
  assert.throws(() => meituanRealtimeTimestamp(epoch('2026-11-22', '23:59'), observedAt), /DATE_MISMATCH/)
  assert.throws(() => meituanRealtimeTimestamp(epoch('2026-11-23', '20:20'), observedAt), /UPDATE_STALE/)
  assert.throws(() => meituanRealtimeTimestamp(epoch('2026-11-23', '17:59'), observedAt), /UPDATE_STALE/)
})

test('separate cloud sessions cannot view or control another actor or hotel', async () => {
  const f = await fixture()
  try {
    const opened = await f.manager.execute(request(undefined, { action: 'open' }))
    assert.equal(opened.busy, false)
    assert.equal((await f.manager.execute(request(undefined, { action: 'frame', sessionId: opened.sessionId }))).busy, false)
    const other = await f.manager.execute(request(undefined, { actorId: secondActor }))
    assert.equal(other.sessionId, null); assert.equal(other.controlledByOther, true)
    await assert.rejects(f.manager.execute(request(undefined, { actorId: secondActor, action: 'frame', sessionId: opened.sessionId })), /SESSION_EXPIRED/)
    await assert.rejects(f.manager.execute(request(undefined, { actorId: secondActor, action: 'open' })), /IN_USE/)
    await assert.rejects(f.manager.execute(request(CLOUD_PILOTS[1], { action: 'frame', sessionId: opened.sessionId })), /SESSION_EXPIRED/)
    await f.manager.execute(request(CLOUD_PILOTS[1], { action: 'open' }))
    assert.equal(f.opened.length, 2); assert.notEqual(f.opened[0].directory, f.opened[1].directory)
  } finally { await f.cleanup() }
})
test('a second device for the same operator reuses the cloud window and next input sequence', async () => {
  const f = await fixture()
  try {
    const opened = await f.manager.execute(request(undefined, { action: 'open' }))
    const event = { type: 'text', text: 'synthetic-test-input' }
    await f.manager.execute(request(undefined, { action: 'input', sessionId: opened.sessionId, sequence: 1, input: event }))
    assert.equal(event.text, '')
    const anotherDevice = await f.manager.execute(request(undefined, { action: 'open' }))
    assert.equal(anotherDevice.sessionId, opened.sessionId); assert.equal(anotherDevice.nextSequence, 2)
    await f.manager.execute(request(undefined, { action: 'input', sessionId: opened.sessionId, sequence: 1, input: { type: 'text', text: 'duplicate' } }))
    assert.deepEqual(f.input, ['synthetic-test-input'])
    await assert.rejects(f.manager.execute(request(undefined, { action: 'input', sessionId: opened.sessionId, sequence: 4,
      input: { type: 'key', key: 'Enter' } })), /INPUT_SEQUENCE/)
  } finally { await f.cleanup() }
})
test('closing cloud interaction preserves only validated aggregate snapshots and no automatic alerts', async () => {
  const f = await fixture()
  try {
    const opened = await f.manager.execute(request(undefined, { action: 'open' }))
    await f.manager.execute(request(undefined, { action: 'inspect', sessionId: opened.sessionId }))
    const collecting = await f.manager.execute(request(undefined, { action: 'collect', sessionId: opened.sessionId }))
    assert.equal(collecting.status, 'COLLECTING')
    await delay(5)
    const closed = await f.manager.execute(request(undefined, { action: 'close', sessionId: opened.sessionId }))
    assert.equal(closed.status, 'SESSION_SAVED'); assert.equal(closed.latest.status, 'COMPLETE')
    assert.equal(closed.automationEnabled, false); assert.equal(closed.alertsEnabled, false)
    const stored = await readFile(join(f.root, 'snapshots', `${cloudProfileId(CLOUD_PILOTS[0])}.json`), 'utf8')
    assert.doesNotMatch(stored, /sessionId|actorId|frame|password|cookies|synthetic-test-input/)
    const restarted = createCloudBrowserManager({ root: f.root })
    const afterRestart = await restarted.execute(request())
    assert.equal(afterRestart.latest.status, 'COMPLETE'); await restarted.closeAll()
  } finally { await f.cleanup() }
})
test('provider rejection cannot replace a successful snapshot with zero values', async () => {
  const f = await fixture({ collect: async () => { throw new Error('MEITUAN_DATA_HTTP_403') } })
  try {
    const opened = await f.manager.execute(request(undefined, { action: 'open' }))
    await f.manager.execute(request(undefined, { action: 'collect', sessionId: opened.sessionId }))
    await delay(5)
    const result = await f.manager.execute(request())
    assert.equal(result.status, 'COLLECTION_FAILED'); assert.equal(result.lastErrorCode, 'MEITUAN_DATA_HTTP_403')
    assert.equal(result.latest, null)
  } finally { await f.cleanup() }
})
test('unconfirmed or changed hotel blocks collection before any provider reads', async () => {
  let reads = 0
  const f = await fixture({ inspect: async () => ({ state: 'STORE_MISMATCH' }), collect: async () => { reads++ } })
  try {
    const opened = await f.manager.execute(request(undefined, { action: 'open' }))
    const result = await f.manager.execute(request(undefined, { action: 'collect', sessionId: opened.sessionId }))
    assert.equal(result.status, 'STORE_MISMATCH'); assert.equal(reads, 0); assert.equal(result.binding, null)
  } finally { await f.cleanup() }
})
test('expired windows cannot accept input and recreate with a distinct interactive lease', async () => {
  let time = 1000
  const f = await fixture({ now: () => time, leaseMs: 10000 })
  try {
    const first = await f.manager.execute(request(undefined, { action: 'open' }))
    time += 10001
    await assert.rejects(f.manager.execute(request(undefined, { action: 'frame', sessionId: first.sessionId })), /SESSION_EXPIRED/)
    const second = await f.manager.execute(request(undefined, { action: 'open' }))
    assert.notEqual(first.sessionId, second.sessionId); assert.equal(f.opened[0].context.closed, true)
  } finally { await f.cleanup() }
})
test('Ctrip cloud scope comes from a unique visible official hotel link, not login or account name', async () => {
  const pilot = CLOUD_PILOTS[0]
  const page = links => ({ url: () => pilot.portal, locator: () => ({ evaluateAll: async () => links }) })
  assert.equal((await inspectCloudHotel(page([]), pilot)).state, 'LOGIN_REQUIRED')
  assert.equal((await inspectCloudHotel(page([{ href: 'https://hotels.ctrip.com/hotels/12345.html', name: 'wrong hotel' }]), pilot)).state, 'STORE_MISMATCH')
  const result = await inspectCloudHotel(page([{ href: 'https://hotels.ctrip.com/hotels/12345.html', name: pilot.propertyName }]), pilot)
  assert.equal(result.state, 'READY'); assert.equal(result.hotelId, '12345')
})

const forecastRecoveryClock = Date.parse('2026-12-09T02:26:00Z')
const forecastRecoveryResult = () => ({ live: { period: 'LIVE', businessDate: '2026-12-09',
  observedAt: new Date(forecastRecoveryClock).toISOString(), sourceUpdatedAt: new Date(forecastRecoveryClock).toISOString(),
  exposure: 0, browse: 0, paid: 0 },
booking: { observedAt: new Date(forecastRecoveryClock).toISOString(), hours: Array.from({ length: 24 }, (_, hour) => ({ hour })) } })
const forecastRecoveryIdentity = pilot => ({ state: 'READY', poiId: '777033', partnerId: '5555', propertyName: pilot.store.name })
const forecastRecoveryFixture = async (options = {}) => {
  const scope = testStore(33)
  const f = await fixture({ now: () => forecastRecoveryClock, inspect: async (_page, pilot) => forecastRecoveryIdentity(pilot),
    collect: async () => { throw new Error('MEITUAN_DATA_HTTP_403') },
    readReviews: async () => { throw new Error('MEITUAN_DATA_REVIEW_PAGE_REQUIRED') }, ...options })
  const call = extras => ({ ...scope, actorId, action: 'status', ...extras })
  const open = await f.manager.execute(call({ action: 'open' }))
  await f.manager.execute(call({ action: 'inspect', sessionId: open.sessionId }))
  await f.manager.execute(call({ action: 'bind', sessionId: open.sessionId }))
  return { ...f, call, sessionId: open.sessionId, async collect() {
    await f.manager.execute(call({ action: 'collect', sessionId: open.sessionId }))
    for (let count = 0; count < 100; count++) {
      const state = await f.manager.execute(call())
      if (!state.busy) return state
      await delay(5)
    }
    assert.fail('Synthetic forecast collection did not finish')
  } }
}

test('live business payment rank stays separate from count rank and cannot leak into a later snapshot', async () => {
  const result = forecastRecoveryResult()
  Object.assign(result.live, { exposure: 1681, browse: 186, paid: 17 })
  const rows = [
    ['EXPOSURE_UV', '曝光人数', '1681', '次', '13/21', '2279.05'],
    ['INTENTION_UV', '浏览人数', '186', '人', '13/21', '243.95'],
    ['PAY_ORDER_CNT', '支付订单数', '17', '单', '10/21', '17.14'],
    ['PAY_ORDER_CNT_UV', '支付转化率', '9.14', '%', '4/21', '7.00'],
  ].map(([id, title, value, suffix, rank, mean]) => ({ id, title, value, suffix, extAttrs: [
    { key: 'TEXT', name: '同行排名', values: [rank] }, { key: 'TEXT', name: '同行均值', values: mean },
  ] }))
  result.comparisons = projectMeituanLiveComparisonCards({ status: 0,
    data: { rtDataUpdateTime: '数据更新时间：2026/12/09 10:26', cards: rows } }, result.live.observedAt)
  const f = await forecastRecoveryFixture({ readForecast: async () => result })
  try {
    const { cards, rates } = (await f.collect()).latest.datasets.TODAY
    assert.deepEqual(cards.map(card => card.rank.position), [13, 13, 10])
    assert.deepEqual(rates, [
      { id: 'EXPOSURE_TO_BROWSE', label: '曝光至浏览转化率', value: 11.06, displayValue: '11.06',
        suffix: '%', source: 'CALCULATED', rank: null, comparisons: [] },
      { id: 'PAY_ORDER_CNT_UV', label: '支付转化率', value: 9.14, displayValue: '9.14',
        suffix: '%', source: 'PLATFORM', rank: { position: 4, peers: 21 },
        comparisons: [{ kind: 'TEXT', label: '同行均值', values: ['7.00'] }],
        peerSourceUpdatedAt: result.live.sourceUpdatedAt },
    ])
    delete result.comparisons.rates
    assert.deepEqual((await f.collect()).latest.datasets.TODAY.rates, [rates[0]])
    result.live.browse = 0
    result.live.paid = 0
    assert.equal((await f.collect()).latest.datasets.TODAY.rates[0].value, 0)
  } finally { await f.cleanup() }
})

test('forecast recovery reloads once after an initial timeout and records recovery separately', async () => {
  let reads = 0, reloads = 0, recovered = false
  const f = await forecastRecoveryFixture({ readForecast: async ({ scope, includeBooking, includeComparisons, assertScope }) => {
    reads++
    assert.equal(scope.poiId, '777033')
    assert.equal(includeBooking, true)
    assert.equal(includeComparisons, true)
    await assertScope()
    if (reads === 1) throw new Error('OTA_CLOUD_TIMEOUT')
    assert.equal(recovered, true)
    return forecastRecoveryResult()
  } })
  f.opened[0].page.reload = async options => {
    reloads++
    assert.deepEqual(options, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    recovered = true
  }
  try {
    const state = await f.collect()
    assert.equal(reads, 2)
    assert.equal(reloads, 1)
    assert.deepEqual(state.latest.datasets.TODAY.cards.map(card => card.value), [0, 0, 0])
    assert.deepEqual(state.latest.datasets.TODAY.rates, [])
    assert.equal(state.latest.datasets.BOOKING_HOURS.data.hours.length, 24)
    assert.deepEqual(state.latest.sourceRecovery.FORECAST, { retryCount: 1, firstErrorCode: 'OTA_CLOUD_TIMEOUT',
      attemptedAt: new Date(forecastRecoveryClock).toISOString() })
    assert.equal(state.latest.sourceIssues.TODAY, undefined)
    assert.equal(state.latest.sourceIssues.BOOKING_HOURS, undefined)
  } finally { await f.cleanup() }
})

test('forecast recovery never retries successful zero values, partial success or typed source failures', async () => {
  const zero = forecastRecoveryResult()
  for (const result of [zero, { live: zero.live, bookingIssue: 'OTA_CLOUD_TIMEOUT' },
    { booking: zero.booking, issue: 'OTA_CLOUD_OPERATION_FAILED' },
    ...['OTA_CLOUD_STORE_CHANGED', 'OTA_CLOUD_LOGIN_OR_STORE_REQUIRED', 'MEITUAN_DATA_FORECAST_DATE_MISMATCH',
      'MEITUAN_DATA_FORECAST_RESPONSE_UNVERIFIED'].map(issue => ({ issue, bookingIssue: 'OTA_CLOUD_TIMEOUT' })),
    new Error('OTA_CLOUD_STORE_CHANGED'), new Error('MEITUAN_DATA_FORECAST_DATE_MISMATCH'),
    { issue: 'OTA_CLOUD_OPERATION_FAILED', bookingIssue: 'MEITUAN_DATA_BOOKING_DISTRIBUTION_UNVERIFIED' }]) {
    let reads = 0, reloads = 0
    const f = await forecastRecoveryFixture({ readForecast: async () => {
      reads++
      if (result instanceof Error) throw result
      return result
    } })
    f.opened[0].page.reload = async () => { reloads++ }
    try {
      const state = await f.collect()
      assert.equal(reads, 1)
      assert.equal(reloads, 0)
      assert.equal(state.latest.sourceRecovery?.FORECAST, undefined)
    } finally { await f.cleanup() }
  }
})

test('forecast recovery rechecks scope after reload before a second provider read', async () => {
  let reads = 0, reloads = 0, changed = false
  const f = await forecastRecoveryFixture({
    inspect: async (_page, pilot) => changed ? { state: 'STORE_MISMATCH' } : forecastRecoveryIdentity(pilot),
    readForecast: async () => { reads++; throw new Error('OTA_CLOUD_OPERATION_FAILED') },
  })
  f.opened[0].page.reload = async () => { reloads++; changed = true }
  try {
    const state = await f.collect()
    assert.equal(reads, 1)
    assert.equal(reloads, 1)
    assert.equal(state.lastErrorCode, 'OTA_CLOUD_STORE_CHANGED')
    assert.equal(state.latest, null)
  } finally { await f.cleanup() }
})

test('forecast recovery stops after two failed reads and preserves the second source error', async () => {
  let reads = 0, reloads = 0
  const f = await forecastRecoveryFixture({ readForecast: async () => {
    reads++
    throw new Error(reads === 1 ? 'OTA_CLOUD_TIMEOUT' : 'MEITUAN_DATA_HTTP_403')
  } })
  f.opened[0].page.reload = async () => { reloads++ }
  try {
    const state = await f.collect()
    assert.equal(reads, 2)
    assert.equal(reloads, 1)
    assert.equal(state.status, 'COLLECTION_FAILED')
    assert.equal(state.latest.status, 'COLLECTION_FAILED')
    assert.equal(state.latest.sourceIssues.TODAY, 'MEITUAN_DATA_HTTP_403')
    assert.equal(state.latest.sourceIssues.BOOKING_HOURS, 'MEITUAN_DATA_HTTP_403')
    assert.deepEqual(state.latest.sourceRecovery.FORECAST, { retryCount: 1, firstErrorCode: 'OTA_CLOUD_TIMEOUT',
      attemptedAt: new Date(forecastRecoveryClock).toISOString() })
  } finally { await f.cleanup() }
})

test('forecast recovery preserves the actual reload error without reading again', async () => {
  let reads = 0
  const f = await forecastRecoveryFixture({ readForecast: async () => { reads++; throw new Error('OTA_CLOUD_TIMEOUT') } })
  f.opened[0].page.reload = async () => { throw new Error('OTA_CLOUD_UNAVAILABLE') }
  try {
    const state = await f.collect()
    assert.equal(reads, 1)
    assert.equal(state.latest.sourceIssues.TODAY, 'OTA_CLOUD_UNAVAILABLE')
    assert.equal(state.latest.sourceIssues.BOOKING_HOURS, 'OTA_CLOUD_UNAVAILABLE')
    assert.deepEqual(state.latest.sourceRecovery.FORECAST, { retryCount: 1, firstErrorCode: 'OTA_CLOUD_TIMEOUT',
      attemptedAt: new Date(forecastRecoveryClock).toISOString(), reloadErrorCode: 'OTA_CLOUD_UNAVAILABLE' })
  } finally { await f.cleanup() }
})

test('empty hotel booking distribution keeps verified live metrics and never stores a fallback distribution', async () => {
  const f = await forecastRecoveryFixture({ automaticCollection: true, readForecast: async () =>
    ({ live: forecastRecoveryResult().live, bookingIssue: 'MEITUAN_DATA_BOOKING_OWN_EMPTY' }) })
  try {
    await f.manager.execute(f.call({ action: 'close', sessionId: f.sessionId }))
    assert.equal(await f.manager.autoTick(), true)
    const state = await f.manager.execute(f.call())
    assert.equal(state.lastAutomaticAttempt.sources.TODAY.status, 'SUCCESS')
    assert.deepEqual(state.lastAutomaticAttempt.sources.BOOKING_HOURS, { status: 'NO_SAMPLE' })
    assert.equal(state.latest.sourceIssues.BOOKING_HOURS, 'MEITUAN_DATA_BOOKING_OWN_EMPTY')
    assert.ok(state.latest.datasets.TODAY)
    assert.equal(state.latest.datasets.BOOKING_HOURS, undefined)
    assert.equal(state.latest.readyForAlerts, false)
  } finally { await f.cleanup() }
})

test('automatic forecast recovery stays inside one scheduled attempt and one browser context', async () => {
  let reads = 0, reloads = 0
  const f = await forecastRecoveryFixture({ automaticCollection: true, readForecast: async ({ page }) => {
    reads++
    if (reads === 1) {
      page.reload = async () => { reloads++ }
      return { issue: 'OTA_CLOUD_OPERATION_FAILED', bookingIssue: 'OTA_CLOUD_TIMEOUT' }
    }
    return forecastRecoveryResult()
  } })
  try {
    await f.manager.execute(f.call({ action: 'close', sessionId: f.sessionId }))
    assert.equal(await f.manager.autoTick(), true)
    const state = await f.manager.execute(f.call())
    assert.equal(reads, 2)
    assert.equal(reloads, 1)
    assert.equal(f.opened.length, 2)
    assert.equal(f.opened[1].context.closed, true)
    assert.equal(state.lastAutomaticAttempt.slotKey, '2026-12-09T10')
    assert.equal(state.lastAutomaticAttempt.sources.TODAY.status, 'SUCCESS')
    assert.equal(state.lastAutomaticAttempt.sources.BOOKING_HOURS.status, 'SUCCESS')
    assert.deepEqual(state.latest.sourceRecovery.FORECAST, { retryCount: 1, firstErrorCode: 'OTA_CLOUD_OPERATION_FAILED',
      attemptedAt: new Date(forecastRecoveryClock).toISOString() })
    assert.equal(await f.manager.autoTick(), false)
    assert.equal(reads, 2)
    assert.equal(f.opened.length, 2)
  } finally { await f.cleanup() }
})

test('forecast recovery cannot extend the original collection deadline', async () => {
  let reads = 0, reloads = 0
  const f = await forecastRecoveryFixture({ collectionTimeoutMs: 30,
    readForecast: async () => { reads++; throw new Error('OTA_CLOUD_TIMEOUT') } })
  f.opened[0].page.reload = async () => { reloads++; await delay(70) }
  try {
    const state = await f.collect()
    assert.equal(reads, 1)
    assert.equal(reloads, 1)
    assert.equal(f.opened[0].context.closed, true)
    assert.equal(state.latest, null)
  } finally { await f.cleanup() }
})

test('review-summary preserves same-day forecast recovery and drops it on the next Shanghai day', async () => {
  let clock = forecastRecoveryClock, reads = 0, reviews = 0
  const f = await forecastRecoveryFixture({ now: () => clock,
    readForecast: async () => {
      if (++reads === 1) throw new Error('OTA_CLOUD_TIMEOUT')
      return forecastRecoveryResult()
    },
    readReviews: async ({ businessDate, assertScope }) => {
      await assertScope()
      reviews++
      const reviewMetrics = summarizeMeituanCommentPages({ businessDate, businessDateBasis: 'CLOUD_REQUESTED_DATE',
        pages: [{ total: 0, rows: [] }] })
      return { observedAt: new Date(clock).toISOString(), httpStatus: 200, rootType: 'OBJECT',
        recordPath: '$.data.commentList', recordCount: 0, reviewMetrics }
    },
  })
  f.opened[0].page.reload = async () => {}
  try {
    const collected = await f.collect()
    const recovery = collected.latest.sourceRecovery
    assert.equal(recovery.FORECAST.attemptedAt, new Date(forecastRecoveryClock).toISOString())
    await f.manager.execute(f.call({ action: 'close', sessionId: f.sessionId }))
    await f.manager.execute(f.call({ action: 'review-summary', actorId: CLOUD_SOURCE_ACTOR_ID, businessDate: '2026-12-09' }))
    const sameDay = await f.manager.execute(f.call())
    assert.deepEqual(sameDay.latest.sourceRecovery, recovery)
    assert.equal(sameDay.latest.datasets.reviews.businessDate, '2026-12-09')

    clock = Date.parse('2026-12-09T16:01:00Z')
    await f.manager.execute(f.call({ action: 'review-summary', actorId: CLOUD_SOURCE_ACTOR_ID, businessDate: '2026-12-10' }))
    const nextDay = await f.manager.execute(f.call())
    assert.equal(nextDay.latest.sourceRecovery, undefined)
    assert.equal(nextDay.latest.datasets.reviews.businessDate, '2026-12-10')
    assert.equal(reads, 2)
    assert.equal(reviews, 2)
  } finally { await f.cleanup() }
})
