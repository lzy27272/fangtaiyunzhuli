import { randomUUID } from 'node:crypto'
import { createChannelHistory } from './ota-channel-history.mjs'
import { createPeerHistory } from './ota-peer-history.mjs'
import { createCircleArchive, circleReceipt, emptyCircle, hasQunarTraffic, latestCircleDay } from './ota-ctrip-competition.mjs'
import { collectCtripCompetition } from '../labs/ota-browser/ctrip-competition.mjs'
import { channelCoverage, jointMetricSlot, metricFreshness, projectChannelMetrics } from './ota-channel-metrics.mjs'
import { mkdirSync, lstatSync, realpathSync, readFileSync, readdirSync, writeFileSync, renameSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { collectCtripData } from '../labs/ota-browser/ctrip-data-engine.mjs'
import { inspectFliggyBinding, collectFliggyData, fliggyTrafficEnabled } from '../labs/ota-browser/fliggy-cloud-adapter.mjs'
import { inspectDouyinBinding, collectDouyinHome, collectDouyinHomeWithOrders } from '../labs/ota-browser/douyin-cloud-data.mjs'
import { projectMeituanLoginReviewSummary } from './meituan-login-review.mjs'
import { collectMeituanBusiness, collectMeituanReviews } from '../labs/ota-browser/meituan-data-engine.mjs'
import { readMeituanRealtime, readMeituanBookingHours, readMeituanRoomNights,
  readMeituanYesterdayFunnel, readMeituanLiveComparisonCards } from '../labs/ota-browser/meituan-forecast-source.mjs'
import { inspectMeituanBinding, observeMeituanBinding } from '../labs/ota-browser/meituan-store-binding.mjs'
import { fillCloudLogin } from './ota-cloud-login-fill.mjs'
import { collectRoomInventory, roomProductCode } from '../labs/ota-browser/room-inventory.mjs'
import { CLOUD_PILOTS, CLOUD_VIEWPORT, cloudPilotFor, cloudProfileId, cloudNetworkAllowed,
  cloudError, validateCloudEnvelope } from './ota-cloud-browser-policy.mjs'

const privateDirectory = path => {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(path) !== resolve(path)
    || (process.platform !== 'win32' && ((stat.mode & 0o077) || stat.uid !== process.getuid()))) {
    throw new Error('OTA_CLOUD_DIRECTORY_UNSAFE')
  }
}
const compactName = s => String(s ?? '').replace(/\s+/g, '').replace(/[()]/g, c => c === '(' ? '（' : '）')
const SHANGHAI_OFFSET = 8 * 60 * 60_000
const CLOUD_LOGIN_READY_WAIT_MS = 60_000
const shanghaiDay = ms => new Date(ms + SHANGHAI_OFFSET).toISOString().slice(0, 10)
const automaticSlot = (ms, { startup = false } = {}) => {
  const local = new Date(ms + SHANGHAI_OFFSET)
  const hour = local.getUTCHours(), minute = local.getUTCMinutes()
  if (hour < 9 || (hour === 9 && minute < 15)) return null
  const slotHour = Math.floor(hour / 2) * 2
  if (startup && (hour > 9 || (hour === 9 && minute >= 15))) {
    return `${local.toISOString().slice(0, 10)}T${String(slotHour).padStart(2, '0')}`
  }
  // The optional hourly forecast reads at :04–:19; use a separate window.
  return hour % 2 === 0 && minute >= 25 && minute < 30
    ? `${local.toISOString().slice(0, 10)}T${String(slotHour).padStart(2, '0')}` : null
}
const validMeituanIdentity = value => value?.state === 'READY'
  && [value.poiId, value.partnerId].every(id => typeof id === 'string' && /^[1-9]\d{0,15}$/.test(id))
  && typeof value.propertyName === 'string' && value.propertyName.trim().length >= 2 && value.propertyName.length <= 120
const matchesMeituanPilot = (identity, expected) => validMeituanIdentity(identity) && expected
  && identity.poiId === expected.poiId && identity.partnerId === expected.partnerId
  && compactName(identity.propertyName) === compactName(expected.propertyName)
const validCtripBinding = (identity, pilot) => pilot?.platformCode === 'CTRIP' && identity?.state === 'READY'
  && typeof identity.hotelId === 'string' && /^[1-9]\d{0,14}$/.test(identity.hotelId)
  && typeof identity.propertyName === 'string' && identity.propertyName.trim().length >= 2
  && identity.propertyName.length <= 120 && !/[\u0000-\u001f\u007f]/u.test(identity.propertyName)
  && (Boolean(pilot.store) || compactName(identity.propertyName) === compactName(pilot.propertyName))
const matchesCtripBinding = (identity, expected, pilot) => validCtripBinding(identity, pilot)
  && validCtripBinding(expected, pilot) && identity.hotelId === expected.hotelId
  && compactName(identity.propertyName) === compactName(expected.propertyName)
const partnerPlatform = pilot => ['FLIGGY', 'DOUYIN'].includes(pilot?.platformCode)
export const douyinOrdersEnabled = pilot => pilot?.platformCode === 'DOUYIN' && pilot.store?.code === '009'
  && CLOUD_PILOTS.some(row => row.hotelCode === '009' && row.tenantId === pilot.tenantId && row.hotelId === pilot.hotelId)
const nativeIdentity = (identity, pilot) => pilot.platformCode === 'CTRIP' ? identity?.hotelId
  : pilot.platformCode === 'FLIGGY' ? identity?.nativeHotelId : identity?.poiId
const validBinding = (identity, pilot) => pilot.platformCode === 'MEITUAN' ? validMeituanIdentity(identity)
  : pilot.platformCode === 'CTRIP' ? validCtripBinding(identity, pilot)
    : partnerPlatform(pilot) && identity?.state === 'READY'
      && typeof nativeIdentity(identity, pilot) === 'string' && /^[1-9]\d{0,19}$/.test(nativeIdentity(identity, pilot))
      && typeof identity.propertyName === 'string' && identity.propertyName.trim().length >= 2
      && identity.propertyName.length <= 160 && !/[<>\u0000-\u001f\u007f]/u.test(identity.propertyName)
const matchesBinding = (identity, expected, pilot) => pilot.platformCode === 'MEITUAN'
  ? matchesMeituanPilot(identity, expected) : validBinding(identity, pilot) && validBinding(expected, pilot)
    && nativeIdentity(identity, pilot) === nativeIdentity(expected, pilot)
    && compactName(identity.propertyName) === compactName(expected.propertyName)
const CTRIP_DATASETS = ['inventory', 'reviews', 'traffic', 'ordersByBooking', 'ordersByArrival']
const projectAutomaticToday = (live, ms, comparisons) => {
  const observed = Date.parse(live?.observedAt), updated = Date.parse(live?.sourceUpdatedAt)
  if (live?.period !== 'LIVE' || live.businessDate !== shanghaiDay(ms)
    || !Number.isFinite(observed) || !Number.isFinite(updated)
    || shanghaiDay(observed) !== live.businessDate || shanghaiDay(updated) !== live.businessDate
    || observed > ms + 60_000 || ms - observed > 70 * 60_000
    || updated > observed || observed - updated > 70 * 60_000
    || ![live.exposure, live.browse, live.paid].every(value => Number.isSafeInteger(value) && value >= 0)) {
    throw new Error('MEITUAN_DATA_FORECAST_UPDATE_UNVERIFIED')
  }
  const peerUpdated = Date.parse(comparisons?.sourceUpdatedAt)
  const peerObserved = Date.parse(comparisons?.observedAt)
  const sameSnapshot = comparisons?.period === 'LIVE' && comparisons.businessDate === live.businessDate
    && Number.isFinite(peerUpdated) && Number.isFinite(peerObserved)
    && shanghaiDay(peerObserved) === live.businessDate
    && peerUpdated <= peerObserved && peerObserved <= ms + 60_000 && ms - peerObserved <= 70 * 60_000
    && Math.floor(peerUpdated / 60_000) === Math.floor(updated / 60_000)
  const cards = [
    { id: 'EXPOSURE_UV', label: '曝光人数', value: live.exposure, displayValue: String(live.exposure), suffix: '人', sourceId: 'EXPOSURE_UV' },
    { id: 'BROWSE_UV', label: '浏览人数', value: live.browse, displayValue: String(live.browse), suffix: '人', sourceId: 'INTENTION_UV' },
    { id: 'PAID_ORDER_COUNT', label: '支付订单数', value: live.paid, displayValue: String(live.paid), suffix: '单', sourceId: 'PAY_ORDER_CNT' },
  ].map(({ sourceId, ...card }) => {
    const candidates = sameSnapshot && Array.isArray(comparisons.cards)
      ? comparisons.cards.filter(source => source?.id === sourceId && source.label === card.label && source.value === card.value) : []
    if (candidates.length !== 1) return card
    const source = candidates[0]
    return { ...card, suffix: source.suffix, rank: source.rank, comparisons: source.comparisons,
      peerSourceUpdatedAt: comparisons.sourceUpdatedAt }
  })
  const rates = []
  // Some zero-order reports show dashes for both the hotel's payment count
  // and its conversion, while still publishing the two peer averages.
  // Require an independent, numeric funnel zero and matching traffic first.
  const paymentPeer = comparisons?.unpublishedPayment?.peer
  const unpublished = live.paid === 0 && live.browse > 0 && live.browse <= live.exposure &&
    sameSnapshot && Number.isFinite(paymentPeer) && paymentPeer >= 0 && paymentPeer <= 100 &&
    cards.slice(0, 2).every(c => c.peerSourceUpdatedAt) &&
    comparisons.cards.filter(c => c.id === 'PAY_ORDER_CNT').length === 1 &&
    comparisons.cards.find(c => c.id === 'PAY_ORDER_CNT' && c.label === '支付订单数' && c.value === null && !c.rank)
  if (unpublished) {
    cards[2].comparisons = unpublished.comparisons.filter(c => c.kind === 'TEXT' && ['同行均值', '同行排名'].includes(c.label)
      && unpublished.comparisons.filter(x => x.label === c.label).length === 1)
    cards[2].peerSourceUpdatedAt = comparisons.sourceUpdatedAt
  }
  if (live.exposure > 0 && live.browse <= live.exposure) {
    const value = Math.round(live.browse * 10_000 / live.exposure) / 100
    rates.push({ id: 'EXPOSURE_TO_BROWSE', label: '曝光至浏览转化率', value, displayValue: value.toFixed(2),
      suffix: '%', source: 'CALCULATED', rank: null, comparisons: [] })
  }
  // Both underlying counts must agree between the funnel and the basic-business report.
  // Only the platform's own conversion card supplies its percentage, peer average and rank.
  const matchedCounts = ['BROWSE_UV', 'PAID_ORDER_COUNT'].every(id =>
    cards.some(card => card.id === id && card.peerSourceUpdatedAt))
  if (!unpublished && live.browse > 0 && matchedCounts && Array.isArray(comparisons?.rates)) {
    const matches = comparisons.rates.filter(rate => rate?.id === 'PAY_ORDER_CNT_UV')
    const rate = matches[0]
    if (matches.length === 1 && rate.source === 'PLATFORM' && rate.label === '支付转化率'
      && rate.suffix === '%' && Number.isFinite(rate.value) && rate.value >= 0 && rate.value <= 100) {
      rates.push({ ...rate, peerSourceUpdatedAt: comparisons.sourceUpdatedAt })
    }
  }
  return { provider: 'MEITUAN', period: 'TODAY', businessDate: live.businessDate,
    observedAt: live.observedAt, sourceUpdatedAt: live.sourceUpdatedAt,
    ...(sameSnapshot ? { comparisonObservedAt: comparisons.observedAt } : {}),
    ...(unpublished ? { unpublishedPayment: { peer: paymentPeer } } : {}),
    publicationStatus: 'VERIFIED_LIVE', readyForAlerts: false,
    cards, rates }
}
const HISTORICAL_PERIODS = ['YESTERDAY', 'LAST_7_DAYS', 'LAST_30_DAYS']
const AUTOMATIC_PERIODS = new Set([...HISTORICAL_PERIODS, 'TODAY', 'BOOKING_HOURS'])
const bookingDataset = booking => ({ provider: 'MEITUAN', period: 'LAST_7_DAYS',
  observedAt: booking.observedAt, status: 'COMPLETE', data: { hours: booking.hours }, readyForAlerts: false })
const completeMeituanReviewsForDay = (dataset, binding, day, ms) => {
  const observed = Date.parse(dataset?.observedAt)
  if (!validMeituanIdentity(binding) || dataset?.provider !== 'MEITUAN' || dataset.status !== 'COMPLETE' || dataset.businessDate !== day
    || !Number.isFinite(observed) || observed > ms || shanghaiDay(observed) !== day
    || (Object.hasOwn(dataset, 'scope') && (dataset.scope?.poiId !== binding.poiId || dataset.scope?.partnerId !== binding.partnerId))) return false
  try {
    // Earlier private review reads are already bound to this immutable profile identity,
    // but do not carry dataset.scope. Validate their complete aggregate contract as well.
    projectMeituanLoginReviewSummary({ httpStatus: 200, rootType: 'OBJECT', recordPath: '$.data.commentList',
      observedAt: dataset.observedAt, recordCount: dataset.reviewMetrics?.fetchedRowCount,
      reviewMetrics: dataset.reviewMetrics }, day)
    return true
  } catch { return false }
}
const pilotResult = (datasets, completedAt, sourceIssues = {}, { binding, businessDate } = {}) => {
  const completed = Date.parse(completedAt)
  const reviewsComplete = Number.isFinite(completed)
    && completeMeituanReviewsForDay(datasets.reviews, binding, businessDate, completed)
  const missing = ['STAYED_ORDERS', 'COMPARABLE_COMPETITOR_PRICES']
  if (!reviewsComplete) missing.splice(1, 0, 'COMPLETE_PERIOD_REVIEWS')
  return { status: 'PARTIAL', completedAt, datasets, sourceIssues, missing, readyForAlerts: false }
}
const automaticDatasetsForDay = (latest, day) => Object.fromEntries(
  Object.entries(latest?.datasets ?? {}).filter(([period, dataset]) =>
    !AUTOMATIC_PERIODS.has(period) || (Number.isFinite(Date.parse(dataset?.observedAt))
      && shanghaiDay(Date.parse(dataset.observedAt)) === day
      && (period !== 'TODAY' || dataset.businessDate === day))),
)
export const cloudBrowserEnvironment = (environment = process.env) => Object.fromEntries(
  ['PATH', 'HOME', 'DISPLAY', 'XAUTHORITY', 'TMPDIR', 'LANG', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME']
    .filter(key => environment[key]).map(key => [key, environment[key]]),
)
export const inspectCloudHotel = async (page, pilot) => {
  if (pilot.platformCode === 'FLIGGY') return inspectFliggyBinding(page, pilot)
  if (pilot.platformCode === 'DOUYIN') return inspectDouyinBinding(page)
  if (!cloudNetworkAllowed(pilot.platformCode, page.url())) return { state: 'LOGIN_REQUIRED' }
  if (pilot.platformCode === 'MEITUAN' && pilot.store) return inspectMeituanBinding(page)
  if (pilot.platformCode === 'CTRIP') {
    const links = await page.locator('a.he-ctrip-hotel-title-link:visible').evaluateAll(nodes => nodes.map(n => ({ href: n.href, name: n.innerText })))
    if (links.length !== 1) return { state: 'LOGIN_REQUIRED' }
    let url
    try { url = new URL(links[0].href) } catch { return { state: 'STORE_UNVERIFIED' } }
    const match = /^\/hotels\/([1-9]\d{0,14})\.html$/.exec(url.pathname)
    if (url.origin !== 'https://hotels.ctrip.com' || url.username || url.password || !match) return { state: 'STORE_UNVERIFIED' }
    const propertyName = typeof links[0].name === 'string' ? links[0].name.replace(/\s+/gu, ' ').trim() : ''
    if (!propertyName || propertyName.length > 120 || /[\u0000-\u001f\u007f]/u.test(propertyName)) return { state: 'STORE_UNVERIFIED' }
    if (!pilot.store && compactName(propertyName) !== compactName(pilot.propertyName)) return { state: 'STORE_MISMATCH' }
    return { state: 'READY', hotelId: match[1], propertyName: pilot.store ? propertyName : pilot.propertyName }
  }
  for (const frame of page.frames()) {
    let url
    try { url = new URL(frame.url()) } catch { continue }
    if (!['https://me.meituan.com', 'https://eb.meituan.com'].includes(url.origin)) continue
    if (!/new-workbench|data-center-pc/.test(url.pathname)) continue
    const body = await frame.locator('body').innerText({ timeout: 4000 }).catch(() => '')
    if (compactName(body).includes(compactName(pilot.propertyName))) {
      for (const [key, value] of [['poiId', pilot.poiId], ['partnerId', pilot.partnerId]]) {
        if (url.searchParams.has(key) && url.searchParams.get(key) !== value) return { state: 'STORE_MISMATCH' }
      }
      return { state: 'READY', poiId: pilot.poiId, partnerId: pilot.partnerId, propertyName: pilot.propertyName }
    }
  }
  return { state: 'LOGIN_REQUIRED' }
}

export const launchCloudBrowser = async ({ chromium, directory, pilot, onBlocked }) => {
  privateDirectory(directory)
  const context = await chromium.launchPersistentContext(directory, {
    executablePath: process.env.OTA_CLOUD_CHROME_PATH || '/usr/bin/google-chrome',
    headless: false, chromiumSandbox: true, acceptDownloads: false,
    locale: 'zh-CN', timezoneId: 'Asia/Shanghai', viewport: CLOUD_VIEWPORT,
    serviceWorkers: 'block', timeout: 30_000,
    // Do not inherit application secrets into Chrome's environment.
    env: cloudBrowserEnvironment(),
    args: ['--no-first-run', '--no-default-browser-check', '--disable-save-password-bubble'],
  })
  try {
    await context.route('**/*', async route => {
      const request = route.request()
      if (cloudNetworkAllowed(pilot.platformCode, request.url(), request.method())) await route.continue()
      else {
        try { onBlocked(new URL(request.url()).origin) } catch { /* no raw URL or query logging */ }
        await route.abort('blockedbyclient')
      }
    })
    await context.routeWebSocket('**/*', socket => socket.close())
    const page = context.pages()[0] ?? await context.newPage()
    if (pilot.platformCode === 'MEITUAN' && pilot.store) observeMeituanBinding(page)
    context.on('page', other => { if (other !== page) void other.close().catch(() => {}) })
    page.on('download', download => { void download.cancel().catch(() => {}) })
    page.on('dialog', dialog => { void dialog.dismiss().catch(() => {}) })
    await page.goto(pilot.portal, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    return { context, page }
  } catch (e) { await context.close().catch(() => {}); throw e }
}

const meituanDataCenter = async page => {
  // Navigate only through an already-rendered official menu, not a guessed URL.
  let frame = page.frames().find(f => /^https:\/\/eb\.meituan\.com\/newhb-sub-app\/data-center-pc\//.test(f.url()))
  if (!frame) {
    const menu = page.getByText('数据中心', { exact: true })
    if (await menu.count() !== 1) throw new Error('MEITUAN_DATA_PAGE_REQUIRED')
    await menu.click({ timeout: 5000 })
    for (let n = 0; n < 30; n++) {
      frame = page.frames().find(f => /^https:\/\/eb\.meituan\.com\/newhb-sub-app\/data-center-pc\//.test(f.url()))
      if (frame) break
      await delay(250)
    }
  }
  if (!frame) throw new Error('MEITUAN_DATA_PAGE_REQUIRED')
  return frame
}

export const collectCloudData = async ({ page, pilot, binding, profileId, assertScope, progress, liveOnly,
  includeCompetition, includeYesterdayExposure }) => {
  if (pilot.platformCode === 'FLIGGY') return collectFliggyData({ page, pilot, binding, assertScope,
    businessDate: shanghaiDay(Date.now()) })
  if (pilot.platformCode === 'DOUYIN') {
    const read = douyinOrdersEnabled(pilot) ? collectDouyinHomeWithOrders : collectDouyinHome
    return read({ page, binding, assertScope })
  }
  if (pilot.platformCode === 'CTRIP') return collectCtripData({ page, hotelId: binding.hotelId,
    profileId, assertScope, progress, liveOnly, includeCompetition, includeYesterdayExposure, maxPages: 300 })
  const frame = await meituanDataCenter(page)
  const datasets = {}
  for (const period of HISTORICAL_PERIODS) {
    await assertScope(true)
    progress({ phase: period })
    datasets[period] = await collectMeituanBusiness({ frame, scope: binding, period })
  }
  await assertScope()
  return pilotResult(datasets, new Date().toISOString(), {}, { binding, businessDate: shanghaiDay(Date.now()) })
}

export const collectForecastSource = async ({ page, includeBooking, includeRoomNights, includeComparisons = false,
  roomNightsOnly, scope, assertScope, now }) => {
  const frame = await meituanDataCenter(page)
  await assertScope(true)
  const roomNightResult = {}
  if (includeRoomNights) {
    try { roomNightResult.roomNights = await readMeituanRoomNights({ frame, page, scope, now }) }
    catch (error) { roomNightResult.roomNightsIssue = cloudError(error) }
    await assertScope()
  }
  if (roomNightsOnly) return roomNightResult

  let live = null, issue = null
  try { live = await readMeituanRealtime({ frame, page, scope, now }) }
  catch (error) {
    if (!includeBooking && !includeRoomNights) throw error
    issue = cloudError(error)
    await assertScope()
  }
  let comparisons = null, comparisonsIssue = null
  if (includeComparisons && live) {
    try { comparisons = await readMeituanLiveComparisonCards({ frame, page, scope, now }) }
    catch (error) { comparisonsIssue = cloudError(error) }
    await assertScope()
  }
  let booking = null, bookingIssue = null
  if (includeBooking) {
    try { booking = await readMeituanBookingHours({ frame, page, scope, now }) }
    catch (error) { bookingIssue = cloudError(error) }
  }
  await assertScope()
  return { live, booking, bookingIssue, ...roomNightResult, ...(issue ? { issue } : {}),
    ...(includeComparisons ? { comparisons, comparisonsIssue } : {}) }
}

const collectForecastDayClose = async ({ page, scope, businessDate, assertScope, now }) => {
  const frame = await meituanDataCenter(page)
  await assertScope(true)
  const result = await readMeituanYesterdayFunnel({ frame, page, scope, businessDate, now })
  await assertScope()
  return result
}

export const createCloudBrowserManager = ({ root, chromium, now = () => Date.now(),
  launch = launchCloudBrowser, inspect = inspectCloudHotel, collect = collectCloudData,
  readForecast = collectForecastSource, readDayClose = collectForecastDayClose, readReviews = collectMeituanReviews,
  readRoomInventory = collectRoomInventory,
  readCircle = collectCtripCompetition,
  fillLogin = fillCloudLogin,
  leaseMs = 20 * 60_000, collectionTimeoutMs = 15 * 60_000,
  automaticCollection = false, automaticTimeoutMs = 5 * 60_000, hotelActive = async () => true,
  jointProfiles = new Set(), competitionProfiles = new Set(CLOUD_PILOTS.filter(p => p.platformCode === 'CTRIP').map(cloudProfileId)),
  history = createChannelHistory(root), peerHistory = createPeerHistory(root) } = {}) => {
  privateDirectory(root)
  const profiles = join(root, 'profiles'); privateDirectory(profiles)
  const circleArchive = createCircleArchive(root, privateDirectory)
  const states = join(root, 'snapshots'); privateDirectory(states)
  const sessions = new Map(), locks = new Set(), snapshots = new Map(), background = new Set()
  const historyErrors = new Set()
  const useCompetition = key => competitionProfiles.has(key) || jointProfiles.has(key)
  const archive = (scope, binding, result, slotKey = null, includeDaily = true) => {
    if (partnerPlatform(scope)) return
    const key = cloudProfileId(scope)
    try {
      if (history.record({ scope, binding, result, slotKey, includeDaily, now: now(),
        competitionEnabled: useCompetition(key) })) historyErrors.delete(key)
    } catch {
      // History failure must not invalidate the independently collected latest report.
      historyErrors.add(key)
    }
  }
  let closing = false, opening = 0, automaticRunning = false
  const known = new Map(CLOUD_PILOTS.map(pilot => [cloudProfileId(pilot), pilot]))
  for (const file of readdirSync(states).filter(name => /^[0-9a-f]{64}\.json$/.test(name))) {
    const key = file.slice(0, -5), path = join(states, file)
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 2 * 1024 * 1024) throw new Error('OTA_CLOUD_SNAPSHOT_INVALID')
    const stored = JSON.parse(readFileSync(path, 'utf8'))
    const pilot = known.get(key) ?? cloudPilotFor(stored.scope)
    if (stored.version !== 1 || stored.profileId !== key || !pilot || cloudProfileId(pilot) !== key
      || (pilot.store && !validBinding(stored.binding, pilot))) {
      throw new Error('OTA_CLOUD_SNAPSHOT_INVALID')
    }
    snapshots.set(key, stored)
  }
  const identityBoundElsewhere = (pilot, key, identity) => {
    const nativeId = nativeIdentity(identity, pilot)
    if (pilot.platformCode === 'MEITUAN' && CLOUD_PILOTS.some(row => row.platformCode === 'MEITUAN'
      && cloudProfileId(row) !== key && row.poiId === nativeId)) return true
    return [...snapshots.values()].some(row => row.profileId !== key
      && (known.get(row.profileId)?.platformCode ?? row.scope?.platformCode) === pilot.platformCode
      && nativeIdentity(row.binding, pilot) === nativeId)
  }
  const save = (key, data) => {
    const file = join(states, `${key}.json`), temp = `${file}.${randomUUID()}.tmp`
    const value = { version: 1, profileId: key, ...data }
    writeFileSync(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
    renameSync(temp, file); snapshots.set(key, value)
  }
  const close = async key => {
    const session = sessions.get(key)
    if (!session) return
    clearTimeout(session.timer)
    session.closed = true
    await session.context.close().catch(() => {})
    if (sessions.get(key) === session) sessions.delete(key)
  }
  const assertHotelActive = async (pilot, key) => {
    if (await hotelActive(pilot)) return
    await close(key)
    throw new Error('OTA_CLOUD_HOTEL_INACTIVE')
  }
  const readTemplateMetrics = async ({ page, binding, includeBooking, assertScope, allowRetry = true }) => {
    const datasets = {}, sourceIssues = {}
    let result, errorCode = null, recovery
    const read = async () => {
      result = undefined; errorCode = null
      try {
        result = await readForecast({ page, scope: binding, includeBooking, includeComparisons: true, assertScope, now: () => new Date(now()) })
      } catch (error) { errorCode = cloudError(error) }
    }
    await read()
    const firstErrors = errorCode ? [errorCode]
      : [result?.issue, result?.bookingIssue, result?.comparisonsIssue].filter(Boolean).map(code => cloudError(new Error(code)))
    if (allowRetry && !result?.live && !result?.booking && firstErrors.length
      && firstErrors.every(code => ['OTA_CLOUD_TIMEOUT', 'OTA_CLOUD_OPERATION_FAILED'].includes(code))) {
      recovery = { retryCount: 1, firstErrorCode: firstErrors[0], attemptedAt: new Date(now()).toISOString() }
      await assertScope(true)
      try { await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 }) }
      catch (error) { errorCode = cloudError(error); recovery.reloadErrorCode = errorCode; result = undefined }
      await assertScope(true)
      if (!recovery.reloadErrorCode) await read()
    }
    if (errorCode) {
      sourceIssues.TODAY = errorCode
      if (includeBooking) sourceIssues.BOOKING_HOURS = errorCode
    }
    await assertScope()
    if (result) {
      try {
        if (!result.live) throw new Error(result.issue ?? 'MEITUAN_DATA_FORECAST_LIVE_RESPONSE_MISSING')
        if (result.live.scope && (result.live.scope.poiId !== binding.poiId
          || result.live.scope.partnerId !== binding.partnerId)) throw new Error('OTA_CLOUD_STORE_CHANGED')
        datasets.TODAY = { ...projectAutomaticToday(result.live, now(), result.comparisons),
          scope: { poiId: binding.poiId, partnerId: binding.partnerId } }
        if (result.comparisonsIssue) sourceIssues.TODAY_COMPARISONS = result.comparisonsIssue
      } catch (error) { sourceIssues.TODAY = cloudError(error) }
      if (includeBooking) {
        if (result.booking?.hours?.length === 24) datasets.BOOKING_HOURS = bookingDataset(result.booking)
        else sourceIssues.BOOKING_HOURS = cloudError(new Error(result.bookingIssue ?? 'MEITUAN_DATA_BOOKING_RESPONSE_MISSING'))
      }
    }
    return { datasets, sourceIssues, ...(recovery ? { sourceRecovery: { FORECAST: recovery } } : {}) }
  }
  const view = (pilot, actorId) => {
    const key = cloudProfileId(pilot), session = sessions.get(key), saved = snapshots.get(key)
    const owned = session?.actorId === actorId
    return { platformCode: pilot.platformCode, label: pilot.label,
      status: session?.status ?? (saved?.binding ? 'SESSION_SAVED' : 'NOT_CONNECTED'),
      sessionId: owned ? session.id : null, controlledByOther: Boolean(session && !owned),
      nextSequence: owned ? session.sequence + 1 : null,
      expiresAt: owned ? new Date(session.expiresAt).toISOString() : null,
      viewport: CLOUD_VIEWPORT, busy: Boolean(session?.collecting || (!session && locks.has(key))),
      lastErrorCode: session?.error ?? null, progress: session?.progress ?? null,
      binding: saved?.binding ?? null, latest: saved?.latest ?? null,
      ...(fliggyTrafficEnabled(pilot) ? { fliggyTrafficEnabled: true } : {}),
      ...(douyinOrdersEnabled(pilot) ? { douyinOrdersEnabled: true } : {}),
      candidate: owned && session?.status === 'STORE_CONFIRMATION_REQUIRED'
        ? { propertyName: session.candidate.propertyName } : null,
      lastAutomaticAttempt: saved?.lastAutomaticAttempt ?? null,
      ...(partnerPlatform(pilot) ? {} : { lastMetricAttempt: saved?.lastMetricAttempt ?? null,
        lastMetricRecheck: saved?.lastMetricRecheck ?? null,
        metricHistoryError: historyErrors.has(key), jointMetricsEnabled: automaticCollection && jointProfiles.has(key) }),
      blockedOrigins: owned ? [...session.blocked].slice(0, 24) : [],
      automationEnabled: automaticCollection && (pilot.platformCode === 'MEITUAN'
        ? (!pilot.store || Boolean(saved?.binding)) : validCtripBinding(saved?.binding, pilot)),
      alertsEnabled: false, acceptance: 'CLOUD_PILOT_NOT_PRODUCTION_ACCEPTED' }
  }
  const execute = async raw => {
    const body = validateCloudEnvelope(raw), pilot = cloudPilotFor(body), key = cloudProfileId(pilot)
    if (closing) throw new Error('OTA_CLOUD_UNAVAILABLE')
    await assertHotelActive(pilot, key)
    if (body.action === 'status') {
      const result = view(pilot, body.actorId)
      if (pilot.platformCode === 'MEITUAN') {
        result.peerMonitorEnabled = Boolean(result.binding && peerHistory.enabled(pilot, result.binding))
      }
      return result
    }
    const circle = body.action === 'circle-collect'
    if (circle || body.action === 'circle-view') {
      const binding = snapshots.get(key)?.binding
      if (!validCtripBinding(binding, pilot)) return emptyCircle(body.businessDate, 'UNBOUND')
      if (circle && body.businessDate !== latestCircleDay(now())) throw new Error('CTRIP_DATA_DATE_MISMATCH')
      const past = circleArchive.read(pilot, binding.hotelId, body.businessDate)
      if (!circle) return past
      if (past.status === 'SUCCESS' && hasQunarTraffic(past.rows)) return circleReceipt(past)
      if (!automaticCollection) return { status: 'DISABLED' }
      if (sessions.size + opening >= 2 || background.size >= 2) throw new Error('OTA_CLOUD_BUSY')
    }
    if (body.action === 'metric-history') {
      const saved = snapshots.get(key)
      if (!saved?.binding) return { platformCode: pilot.platformCode, businessDate: body.businessDate,
        status: 'NOT_BOUND', live: [], daily: [] }
      return { ...history.view(pilot, body.businessDate, now()), status: historyErrors.has(key) ? 'WRITE_FAILED' : 'AVAILABLE',
        ...(pilot.platformCode === 'MEITUAN' ? peerHistory.view(pilot,saved.binding,body.businessDate) : {}) }
    }
    if (locks.has(key)) throw new Error('OTA_CLOUD_BUSY')
    if (body.action === 'metric-recheck') {
      const saved = snapshots.get(key)
      if (!saved?.binding || !validBinding(saved.binding, pilot)) throw new Error('OTA_CLOUD_METRIC_BINDING_REQUIRED')
      if (sessions.has(key) || sessions.size + opening >= 2) throw new Error('OTA_CLOUD_BUSY')
      const recent = [saved.lastMetricRecheck, saved.lastMetricAttempt, saved.lastAutomaticAttempt]
        .some(attempt => now() - Date.parse(attempt?.attemptedAt) < 10 * 60_000)
      if (recent) return { platformCode: pilot.platformCode, status:'COOLDOWN', updated:false }
      const updated = await collectAutomatic(pilot, null, { recheck:true, onTime:false })
      const status = snapshots.get(key)?.lastMetricRecheck?.status ?? 'FAILED'
      return { platformCode: pilot.platformCode, status, updated:updated && status !== 'WRITE_FAILED' }
    }
    locks.add(key)
    try {
      let session = sessions.get(key)
      const roomInventory = body.action === 'room-inventory'
      if (circle || roomInventory || body.action === 'forecast-source' || body.action === 'forecast-day-close' || body.action === 'review-summary') {
        const today = shanghaiDay(now())
        if (roomInventory && body.dates.some(date => date < today || date > shanghaiDay(now() + 14 * 86400_000))) {
          throw new Error('OTA_CLOUD_ROOM_DATE_MISMATCH')
        }
        const review = body.action === 'review-summary'
        if (review && ![shanghaiDay(now()), shanghaiDay(now() - 24 * 60 * 60_000)].includes(body.businessDate)) {
          throw new Error('MEITUAN_DATA_REVIEW_DATE_MISMATCH')
        }
        if (body.action === 'forecast-day-close' && body.businessDate !== shanghaiDay(now() - 24 * 60 * 60_000)) {
          throw new Error('MEITUAN_DATA_FORECAST_DATE_MISMATCH')
        }
        const binding = snapshots.get(key)?.binding
        const matches = candidate => (circle || roomInventory) && pilot.platformCode === 'CTRIP'
          ? matchesCtripBinding(candidate, binding, pilot)
          : matchesMeituanPilot(candidate, pilot.store ? binding : pilot)
        if (!matches(binding)) throw new Error(roomInventory ? 'OTA_CLOUD_ROOM_BINDING_REQUIRED' : 'OTA_CLOUD_FORECAST_BINDING_REQUIRED')
        let temporary, reviewTimeout
        try {
          if (body.sessionId) {
            if (!session || session.closed || session.id !== body.sessionId
              || session.actorId !== body.actorId || session.expiresAt <= now()) throw new Error('OTA_CLOUD_SESSION_EXPIRED')
            if (session.collecting) throw new Error('OTA_CLOUD_BUSY')
          } else {
            if (session?.expiresAt <= now()) { await close(key); session = null }
            if (session) throw new Error('OTA_CLOUD_IN_USE')
            await assertHotelActive(pilot, key)
            temporary = await launch({ chromium, directory: join(profiles, key), pilot, onBlocked: () => {} })
            background.add(temporary.context)
          }
          const page = (temporary ?? session).page
          const assertScope = async (allowLoading = false) => {
            const deadline = Date.now() + (allowLoading ? CLOUD_LOGIN_READY_WAIT_MS : 0)
            for (;;) {
              if (closing || (!temporary && (session.closed || session.expiresAt <= now()))) throw new Error('OTA_CLOUD_SESSION_EXPIRED')
              await assertHotelActive(pilot, key)
              const observed = await inspect(page, pilot)
              await assertHotelActive(pilot, key)
              if (matches(observed)) return
              // The merchant iframe is populated after the initial HTML has loaded.
              if (observed?.state !== 'LOGIN_REQUIRED' || Date.now() >= deadline) {
                throw new Error('OTA_CLOUD_LOGIN_OR_STORE_REQUIRED')
              }
              await delay(500)
            }
          }
          await assertScope(Boolean(temporary))
          const roomNightsOnly = body.roomNightsOnly === true
          if (review || roomInventory || circle) {
            const deadline = new Promise((_, reject) => {
              reviewTimeout = setTimeout(() => {
                void temporary?.context.close().catch(() => {})
                reject(new Error('OTA_CLOUD_COLLECTION_TIMEOUT'))
              }, Math.min(collectionTimeoutMs, 120_000))
            })
            if (circle) {
              const result = await Promise.race([readCircle({ page, hotelId: binding.hotelId,
                businessDate: body.businessDate, assertScope: () => assertScope(true) }), deadline])
              await assertScope(true)
              if (body.businessDate !== latestCircleDay(now())) throw new Error('CTRIP_DATA_DATE_MISMATCH')
              const saved = circleArchive.save(pilot, binding.hotelId, body.businessDate, now(), result)
              return circleReceipt(saved)
            }
            if (roomInventory) {
              const inventory = await Promise.race([readRoomInventory({ page, binding, platformCode: pilot.platformCode,
                profileId: key, dates: body.dates, productCodes: body.productCodes, today, assertScope,
                assertActive: async () => {
                  if (closing) throw new Error('OTA_CLOUD_SESSION_EXPIRED')
                  await assertHotelActive(pilot, key)
                }, now }), deadline])
              await assertScope(true)
              if (today !== shanghaiDay(now())) throw new Error('OTA_CLOUD_ROOM_DATE_MISMATCH')
              return { ...inventory, profileId: key, platformCode: pilot.platformCode,
                bindingKey: roomProductCode(key, nativeIdentity(binding, pilot), 'binding') }
            }
            const rawResult = await Promise.race([readReviews({ page, scope: binding, businessDate: body.businessDate,
              assertScope, now: () => new Date(now()) }), deadline])
            await assertScope(true)
            const result = projectMeituanLoginReviewSummary(rawResult, body.businessDate)
            const observed = Date.parse(result.observedAt)
            if (observed > now() + 60_000 || now() - observed > 3 * 60_000) {
              throw new Error('MEITUAN_DATA_REVIEW_RESPONSE_UNVERIFIED')
            }
            const current = snapshots.get(key)
            const datasets = { ...automaticDatasetsForDay(current?.latest, shanghaiDay(now())),
              reviews: { provider: 'MEITUAN', businessDate: body.businessDate, observedAt: result.observedAt,
                status: 'COMPLETE', reviewMetrics: result.reviewMetrics, readyForAlerts: false } }
            const latest = pilotResult(datasets, result.observedAt, { ...current?.latest?.sourceIssues },
              { binding, businessDate: shanghaiDay(now()) })
            const recovery = current?.latest?.sourceRecovery?.FORECAST
            const recoveryAt = Date.parse(recovery?.attemptedAt)
            if (Number.isFinite(recoveryAt) && shanghaiDay(recoveryAt) === shanghaiDay(now())) {
              latest.sourceRecovery = { FORECAST: recovery }
            }
            delete latest.sourceIssues.REVIEWS
            save(key, { ...current, binding, latest })
            return result
          }
          const result = body.action === 'forecast-day-close'
            ? await readDayClose({ page, scope: binding, businessDate: body.businessDate,
              assertScope, now: () => new Date(now()) })
            : await readForecast({ page, scope: binding, includeBooking: body.includeBooking === true,
              includeRoomNights: roomNightsOnly || body.includeRoomNights === true, roomNightsOnly,
              assertScope, now: () => new Date(now()) })
          await assertScope()
          return result
        } catch (error) {
          const code = cloudError(error)
          if (!circle || closing || /IN_USE|BUSY|CAPACITY|HOTEL_INACTIVE|SESSION_EXPIRED/.test(code)) throw error
          const entry = circleArchive.save(pilot, binding.hotelId, body.businessDate, now(), null, error)
          return { ...circleReceipt(entry), code }
        } finally {
          clearTimeout(reviewTimeout)
          if (temporary) {
            await temporary.context.close().catch(() => {})
            background.delete(temporary.context)
          }
        }
      }
      if (body.action === 'open') {
        if (session?.expiresAt <= now()) { await close(key); session = null }
        if (session && session.actorId !== body.actorId) throw new Error('OTA_CLOUD_IN_USE')
        if (!session) {
          if (sessions.size + opening >= 2) throw new Error('OTA_CLOUD_CAPACITY_REACHED')
          const blocked = new Set()
          opening++
          let browser
          try {
            await assertHotelActive(pilot, key)
            browser = await launch({ chromium, directory: join(profiles, key), pilot,
              onBlocked: origin => { if (blocked.size < 24) blocked.add(origin) } })
            await assertHotelActive(pilot, key)
          } catch (error) {
            await browser?.context.close().catch(() => {})
            throw error
          } finally { opening-- }
          if (closing) { await browser.context.close().catch(() => {}); throw new Error('OTA_CLOUD_UNAVAILABLE') }
          session = { ...browser, id: randomUUID(), actorId: body.actorId, sequence: 0,
            status: 'LOGIN_REQUIRED', error: null, blocked, expiresAt: now() + leaseMs, closed: false }
          sessions.set(key, session)
          session.context.on?.('close', () => {
            clearTimeout(session.timer); session.closed = true
            if (sessions.get(key) === session) sessions.delete(key)
          })
          session.timer = setTimeout(() => { void close(key) }, leaseMs).unref()
        }
        return view(pilot, body.actorId)
      }
      if (!session || session.closed || session.id !== body.sessionId || session.actorId !== body.actorId || session.expiresAt <= now()) {
        throw new Error('OTA_CLOUD_SESSION_EXPIRED')
      }
      if (body.action === 'close') { await close(key); return view(pilot, body.actorId) }
      if (body.action === 'frame') {
        if (!cloudNetworkAllowed(pilot.platformCode, session.page.url())) throw new Error('OTA_CLOUD_NAVIGATION_BLOCKED')
        const jpeg = await session.page.screenshot({ type: 'jpeg', quality: 65, timeout: 8000 })
        await assertHotelActive(pilot, key)
        if (jpeg.length > 1500000) throw new Error('OTA_CLOUD_FRAME_TOO_LARGE')
        return { ...view(pilot, body.actorId), frame: `data:image/jpeg;base64,${jpeg.toString('base64')}` }
      }
      if (session.collecting) throw new Error('OTA_CLOUD_BUSY')
      if (body.action === 'fill-login') {
        try {
          if (session.sequence >= Number.MAX_SAFE_INTEGER - 1) throw new Error('OTA_CLOUD_INPUT_SEQUENCE')
          session.sequence++
          if (!cloudNetworkAllowed(pilot.platformCode, session.page.url())) throw new Error('OTA_CLOUD_NAVIGATION_BLOCKED')
          if (session.candidate) { session.candidate = null; session.status = 'STORE_UNVERIFIED' }
          const result = await fillLogin({ page: session.page, platformCode: pilot.platformCode,
            credentials: body.credentials })
          await assertHotelActive(pilot, key)
          session.error = null
          return { ...view(pilot, body.actorId), loginFillStatus: result.status }
        } finally {
          body.credentials.username = ''
          body.credentials.password = ''
        }
      }
      if (body.action === 'input') {
        if (body.sequence <= session.sequence) return view(pilot, body.actorId)
        if (body.sequence !== session.sequence + 1) throw new Error('OTA_CLOUD_INPUT_SEQUENCE')
        session.sequence = body.sequence
        const input = body.input
        if (!cloudNetworkAllowed(pilot.platformCode, session.page.url())) throw new Error('OTA_CLOUD_NAVIGATION_BLOCKED')
        if (session.candidate) { session.candidate = null; session.status = 'STORE_UNVERIFIED' }
        if (input.type === 'pointer') {
          const [first, ...rest] = input.points
          await session.page.mouse.move(first.x, first.y)
          await session.page.mouse.down()
          try { for (const point of rest) { await session.page.mouse.move(point.x, point.y); await delay(12) } }
          finally { await session.page.mouse.up().catch(() => {}) }
        } else if (input.type === 'text') {
          try { await session.page.keyboard.insertText(input.text) } finally { input.text = '' }
        } else if (input.type === 'key') await session.page.keyboard.press(input.key)
        else await session.page.mouse.wheel(0, input.delta)
        await assertHotelActive(pilot, key)
        return view(pilot, body.actorId)
      }
      const observed = await inspect(session.page, pilot)
      await assertHotelActive(pilot, key)
      if (session.closed || sessions.get(key) !== session || session.expiresAt <= now()) throw new Error('OTA_CLOUD_SESSION_EXPIRED')
      const identity = observed?.state === 'READY' && !validBinding(observed, pilot)
        ? { state: 'STORE_UNVERIFIED' } : observed
      const previous = snapshots.get(key)
      session.status = identity.state
      if (identity.state !== 'READY') {
        session.candidate = null; session.error = 'OTA_CLOUD_LOGIN_OR_STORE_REQUIRED'; return view(pilot, body.actorId)
      }
      if (previous?.binding && !matchesBinding(identity, previous.binding, pilot)) {
        session.status = 'STORE_MISMATCH'
        throw new Error('OTA_CLOUD_STORE_CHANGED')
      }
      if (identityBoundElsewhere(pilot, key, identity)) {
        session.candidate = null; session.status = 'STORE_MISMATCH'; throw new Error('OTA_CLOUD_STORE_ALREADY_BOUND')
      }
      if (pilot.store && !previous?.binding) {
        const sameCandidate = matchesBinding(identity, session.candidate, pilot)
        if (body.action === 'bind' && !sameCandidate) {
          session.candidate = null; session.status = 'STORE_UNVERIFIED'; throw new Error('OTA_CLOUD_STORE_CONFIRMATION_REQUIRED')
        }
        if (body.action !== 'bind') {
          session.status = 'STORE_CONFIRMATION_REQUIRED'; session.candidate = identity; session.error = null
          return view(pilot, body.actorId)
        }
      }
      const scope = pilot.store ? { tenantId: pilot.tenantId, hotelId: pilot.hotelId,
        platformCode: pilot.platformCode, store: pilot.store } : undefined
      save(key, { ...previous, ...(scope ? { scope } : {}), binding: identity, latest: previous?.latest ?? null })
      session.candidate = null
      session.error = null
      if (body.action === 'collect') {
        session.collecting = true; session.status = 'COLLECTING'
        const assertScope = async (allowLoading = false) => {
          const deadline = Date.now() + (allowLoading ? CLOUD_LOGIN_READY_WAIT_MS : 0)
          for (;;) {
            if (session.closed || sessions.get(key) !== session) throw new Error('OTA_CLOUD_SESSION_EXPIRED')
            await assertHotelActive(pilot, key)
            const current = await inspect(session.page, pilot)
            await assertHotelActive(pilot, key)
            const matches = matchesBinding(current, identity, pilot)
            if (matches) return
            if (current?.state !== 'LOGIN_REQUIRED' || Date.now() >= deadline) throw new Error('OTA_CLOUD_STORE_CHANGED')
            await delay(500)
          }
        }
        const timeout = setTimeout(() => { session.error = 'OTA_CLOUD_COLLECTION_TIMEOUT'; void close(key) }, collectionTimeoutMs).unref()
        const options = { page: session.page, pilot, binding: identity, profileId: key, includeCompetition: useCompetition(key),
          assertScope, progress: value => { session.progress = value } }
        const read = async () => {
          await assertHotelActive(pilot, key)
          if (pilot.platformCode !== 'MEITUAN') return collect(options)
          options.progress({ phase: 'TODAY' })
          const { datasets, sourceIssues, sourceRecovery } = await readTemplateMetrics({ ...options, includeBooking: Boolean(pilot.store) })
          try { await assertHotelActive(pilot, key); Object.assign(datasets, (await collect(options)).datasets) }
          catch (error) { sourceIssues.HISTORICAL = cloudError(error) }
          const current = snapshots.get(key)?.latest
          const updated = Object.keys(datasets).length > 0
          const latest = { ...pilotResult({ ...automaticDatasetsForDay(current, shanghaiDay(now())), ...datasets },
            updated ? new Date(now()).toISOString() : current?.completedAt ?? null, sourceIssues,
            { binding: identity, businessDate: shanghaiDay(now()) }), ...(sourceRecovery ? { sourceRecovery } : {}) }
          return updated ? latest : { ...latest, status: 'COLLECTION_FAILED' }
        }
        session.task = Promise.resolve().then(read)
          .then(async latest => {
            await assertScope()
            save(key, { ...snapshots.get(key), binding: identity, latest })
            archive(pilot, identity, latest.sourceIssues?.TODAY ? null : latest)
            session.status = latest.status === 'COMPLETE' ? 'READY' : latest.status
          }).catch(e => { session.error = cloudError(e); session.status = 'COLLECTION_FAILED' })
          .finally(() => { clearTimeout(timeout); session.collecting = false })
      }
      return view(pilot, body.actorId)
    } catch (e) {
      const session = sessions.get(key)
      if (session?.actorId === body.actorId) session.error = cloudError(e)
      throw new Error(cloudError(e))
    } finally { locks.delete(key) }
  }
  const collectAutomatic = async (pilot, slotKey, jointSlot = null) => {
    // Authenticated identity and complete read contracts are not yet verified for these providers.
    if (partnerPlatform(pilot)) return false
    const key = cloudProfileId(pilot), saved = snapshots.get(key)
    const ctrip = pilot.platformCode === 'CTRIP'
    const expected = ctrip ? saved?.binding : pilot.store ? saved?.binding : pilot
    const recheck = jointSlot?.recheck === true
    const metricKey = recheck ? 'lastMetricRecheck' : 'lastMetricAttempt'
    const previous = saved?.[metricKey]
    const sameRound = jointSlot && !recheck && previous?.slotKey === slotKey
    if (sameRound && (!['RUNNING', 'RETRY'].includes(previous.status)
      || previous.attempt >= 2 || now() - Date.parse(previous.attemptedAt) < 60_000)) return false
    if (!(ctrip ? validCtripBinding(saved?.binding, pilot) : matchesMeituanPilot(saved?.binding, expected))
      || sessions.has(key) || locks.has(key)
      || (!jointSlot && saved.lastAutomaticAttempt?.slotKey === slotKey
        && saved.lastAutomaticAttempt.status !== 'RUNNING')) return false
    locks.add(key)
    const attemptedAt = new Date(now()).toISOString()
    const attempt = jointSlot && { slotKey, attemptedAt, status: 'RUNNING',
      attempt: sameRound ? previous.attempt + 1 : 1,
      onTime: sameRound ? previous.onTime : jointSlot.onTime }
    let jointResult, recorded = false
    const sources = ctrip ? Object.fromEntries(CTRIP_DATASETS.map(name => [name, { status: 'NOT_RUN' }]))
      : { HISTORICAL: { status: 'NOT_RUN' }, TODAY: { status: 'NOT_RUN' }, REVIEWS: { status: 'NOT_RUN' } }
    const sourceIssues = {}
    const day = shanghaiDay(now())
    let temporary, timeout, reviewTimeout, expired = false, activeSource = null, sourceRecovery
    const assertActive = async () => { await assertHotelActive(pilot, key); if (closing || expired) throw new Error('OTA_CLOUD_COLLECTION_TIMEOUT') }
    const saveLatest = async updates => {
      await assertActive()
      const current = snapshots.get(key)
      const datasets = { ...automaticDatasetsForDay(current?.latest, day), ...updates }
      save(key, { ...current, binding: saved.binding,
        latest: { ...pilotResult(datasets, Object.keys(updates).length
          ? new Date(now()).toISOString() : current?.latest?.completedAt ?? null, sourceIssues,
        { binding: saved.binding, businessDate: day }), ...(sourceRecovery ? { sourceRecovery } : {}) },
        lastAutomaticAttempt: { slotKey, attemptedAt, status: 'RUNNING', sources } })
    }
    const closeTemporary = async () => {
      if (!temporary) return
      const controller = new AbortController()
      try {
        await Promise.race([temporary.context.close().catch(() => {}),
          delay(3000, undefined, { signal: controller.signal }).catch(() => {})])
      } finally { controller.abort(); background.delete(temporary.context) }
    }
    try {
      if (jointSlot) {
        await assertActive()
        save(key, { ...saved, [metricKey]: attempt })
      } else if (ctrip) {
        await assertActive()
        save(key, { ...saved, lastAutomaticAttempt: { slotKey, attemptedAt, status: 'RUNNING', sources } })
      } else await saveLatest({}) // remove prior-day rolling windows before reporting this attempt
      const work = async () => {
        await assertActive()
        temporary = await launch({ chromium, directory: join(profiles, key), pilot, onBlocked: () => {} })
        if (expired) { void temporary.context.close().catch(() => {}); throw new Error('OTA_CLOUD_COLLECTION_TIMEOUT') }
        background.add(temporary.context)
        await assertActive()
        const assertScope = async () => {
          const deadline = Date.now() + 30_000
          for (;;) {
            await assertActive()
            const current = await inspect(temporary.page, pilot)
            await assertActive()
            if (ctrip ? matchesCtripBinding(current, saved.binding, pilot) : matchesMeituanPilot(current, expected)) return
            if (current?.state !== 'LOGIN_REQUIRED' || Date.now() >= deadline) {
              throw new Error('OTA_CLOUD_LOGIN_OR_STORE_REQUIRED')
            }
            await delay(500)
          }
        }
        // The merchant iframe can appear shortly after the initial HTML loads.
        let verified = false
        const loginDeadline = Date.now() + CLOUD_LOGIN_READY_WAIT_MS
        while (Date.now() < loginDeadline) {
          await assertActive()
          const current = await inspect(temporary.page, pilot)
          await assertActive()
          if (ctrip ? matchesCtripBinding(current, saved.binding, pilot) : matchesMeituanPilot(current, expected)) { verified = true; break }
          if (current?.state === 'STORE_MISMATCH' || (ctrip ? current?.state === 'READY' : validMeituanIdentity(current))) break
          await delay(500)
        }
        if (!verified) throw new Error('OTA_CLOUD_LOGIN_OR_STORE_REQUIRED')
        const capturePeers = async today => {
          if (!today || ctrip || recheck || !slotKey || !peerHistory.enabled(pilot,saved.binding)) return
          try {
            const frame = await meituanDataCenter(temporary.page)
            await peerHistory.capture({ pilot,binding:saved.binding,slotKey,joint:Boolean(jointSlot),today,
              page:temporary.page,frame,assertScope,now })
          } catch {
            // Preserve the official report and its existing retry state if the add-on fails.
            process.stderr.write('MEITUAN_DATA_PEER_CAPTURE_UNAVAILABLE\n')
          }
        }
        // Read only the live channel metrics ahead of an hourly PMS report.
        // Do not replace the full report, its collection clock or its status.
        if (jointSlot) {
          jointResult = ctrip
            ? await collect({ page: temporary.page, pilot, binding: saved.binding, profileId: key,
              assertScope, progress: () => {}, liveOnly: true, includeCompetition: true, includeYesterdayExposure: false })
            : await readTemplateMetrics({ page: temporary.page, binding: saved.binding, assertScope,
              includeBooking: false, allowRetry: false })
          await assertScope()
          await capturePeers(jointResult?.datasets?.TODAY)
          return
        }
        if (ctrip) {
          const yesterday = saved.latest?.datasets?.traffic?.data?.yesterdayExposure
          const dailyMetrics = projectChannelMetrics(pilot, saved.binding, saved.latest, key, now())
            .filter(m => m.period === 'YESTERDAY')
          const dailyCoverage = channelCoverage('CTRIP', dailyMetrics, { result: saved.latest, yesterday: true })
          const reuseDaily = useCompetition(key) && yesterday?.date === shanghaiDay(now() - 86400_000)
            && dailyMetrics.length > 0 && dailyCoverage.expected === dailyCoverage.success
            && saved.latest.datasets.traffic.data.competitionStatus?.yesterdayExposure === 'COMPLETE'
            && saved.latest?.window?.today === day && saved.latest?.hotelId === saved.binding.hotelId
            && saved.latest?.profileId === key
          const result = await collect({ page: temporary.page, pilot, binding: saved.binding,
            profileId: key, assertScope, progress: () => {}, includeCompetition: useCompetition(key), includeYesterdayExposure: !reuseDaily })
          await assertScope()
          await assertActive()
          const completed = Date.parse(result?.completedAt), started = Date.parse(result?.startedAt)
          if (result?.version !== 1 || result.hotelId !== saved.binding.hotelId || result.profileId !== key
            || !['COMPLETE', 'PARTIAL'].includes(result.status) || result.window?.today !== day
            || !Number.isFinite(started) || !Number.isFinite(completed) || completed < started
            || started < Date.parse(attemptedAt) || completed > now() + 60_000 || shanghaiDay(completed) !== day
            || !CTRIP_DATASETS.every(name => ['COMPLETE', 'PARTIAL', 'FAILED'].includes(result.datasets?.[name]?.status))
            || (result.status === 'COMPLETE' && CTRIP_DATASETS.some(name => result.datasets[name].status !== 'COMPLETE'))) {
            throw new Error('CTRIP_DATA_SCHEMA_CHANGED')
          }
          for (const name of CTRIP_DATASETS) {
            const dataset = result.datasets[name]
            if (dataset.status === 'COMPLETE') sources[name] = { status: 'SUCCESS', updatedAt: result.completedAt }
            else {
              const errorCode = cloudError(new Error(dataset.error ?? 'CTRIP_DATA_INCOMPLETE'))
              sources[name] = { status: dataset.status === 'PARTIAL' ? 'PARTIAL' : 'FAILED', errorCode,
                ...(dataset.status === 'PARTIAL' ? { updatedAt: result.completedAt } : {}) }
              sourceIssues[name] = errorCode
            }
          }
          archive(pilot, saved.binding, result, slotKey, !reuseDaily)
          recorded = true
          const traffic = result.datasets.traffic?.data
          if (reuseDaily && traffic?.competitionStatus?.yesterdayExposure === 'NOT_REQUESTED') {
            traffic.yesterdayExposure = yesterday
            traffic.competitionStatus.yesterdayExposure = 'COMPLETE'
          }
          if (Object.values(sources).some(source => source.status !== 'FAILED')) {
            save(key, { ...snapshots.get(key), binding: saved.binding, latest: { ...result, readyForAlerts: false } })
          }
          return
        }
        activeSource = 'TODAY'
        try {
          const includeBooking = Boolean(pilot.store && !automaticDatasetsForDay(saved.latest, day).BOOKING_HOURS)
          const result = await readTemplateMetrics({ page: temporary.page, binding: saved.binding, includeBooking, assertScope })
          sourceRecovery = result.sourceRecovery
          Object.assign(sourceIssues, result.sourceIssues)
          sources.TODAY = result.datasets.TODAY ? { status: 'SUCCESS', updatedAt: new Date(now()).toISOString() }
            : { status: 'FAILED', errorCode: result.sourceIssues.TODAY }
          if (includeBooking) sources.BOOKING_HOURS = result.datasets.BOOKING_HOURS
            ? { status: 'SUCCESS', updatedAt: new Date(now()).toISOString() }
            : result.sourceIssues.BOOKING_HOURS === 'MEITUAN_DATA_BOOKING_OWN_EMPTY'
              ? { status: 'NO_SAMPLE' }
              : { status: 'FAILED', errorCode: result.sourceIssues.BOOKING_HOURS }
          await saveLatest(result.datasets)
          archive(pilot, saved.binding, result, slotKey)
          recorded = true
          await capturePeers(result.datasets.TODAY)
        } catch (error) {
          if (expired || error?.message === 'OTA_CLOUD_HOTEL_INACTIVE') throw error
          sources.TODAY = { status: 'FAILED', errorCode: cloudError(error) }
          sourceIssues.TODAY = cloudError(error)
          if (await hotelActive(pilot)) {
            archive(pilot, saved.binding, null, slotKey)
            recorded = true
          }
        }
        await assertActive()
        activeSource = 'HISTORICAL'
        try {
          const historical = await collect({ page: temporary.page, pilot, binding: saved.binding,
            profileId: key, assertScope, progress: () => {} })
          await assertScope()
          await assertActive()
          if (historical?.status !== 'PARTIAL' || !HISTORICAL_PERIODS.every(period => {
            const dataset = historical.datasets?.[period]
            return dataset?.provider === 'MEITUAN' && dataset.period === period
              && dataset.scope?.poiId === expected.poiId && dataset.scope?.partnerId === expected.partnerId
              && dataset.publicationStatus === 'SOURCE_DATE_CONFIRMATION_REQUIRED'
              && dataset.readyForAlerts === false
              && Array.isArray(dataset.cards) && dataset.cards.length > 0
              && Number.isFinite(Date.parse(dataset.observedAt))
              && shanghaiDay(Date.parse(dataset.observedAt)) === day
          })) throw new Error('MEITUAN_DATA_FORECAST_RESPONSE_UNVERIFIED')
          sources.HISTORICAL = { status: 'CAPTURED_UNVERIFIED', updatedAt: new Date(now()).toISOString() }
          await saveLatest(Object.fromEntries(HISTORICAL_PERIODS
            .map(period => [period, historical.datasets[period]])))
        } catch (error) {
          if (expired || error?.message === 'OTA_CLOUD_HOTEL_INACTIVE') throw error
          sources.HISTORICAL = { status: 'FAILED', errorCode: cloudError(error) }
          sourceIssues.HISTORICAL = cloudError(error)
        }
        await assertActive()
        activeSource = 'REVIEWS'
        let reviewExpired = false
        const assertReviewScope = async () => {
          if (reviewExpired) throw new Error('MEITUAN_DATA_REVIEW_RESPONSE_TIMEOUT')
          await assertScope()
          if (reviewExpired) throw new Error('MEITUAN_DATA_REVIEW_RESPONSE_TIMEOUT')
          if (shanghaiDay(now()) !== day) throw new Error('MEITUAN_DATA_REVIEW_DATE_MISMATCH')
        }
        try {
          const previous = snapshots.get(key)?.latest?.datasets.reviews
          // This daily snapshot guarantees the requested through-yesterday totals,
          // not continuously updated reviews published during the current day.
          if (completeMeituanReviewsForDay(previous, saved.binding, day, now())) {
            await assertReviewScope()
            sources.REVIEWS = { status: 'SKIPPED_CURRENT', updatedAt: previous.observedAt }
          } else {
            const reviewWork = async () => {
              await assertReviewScope()
              const rawResult = await readReviews({ page: temporary.page, scope: saved.binding,
                businessDate: day, assertScope: assertReviewScope, now: () => new Date(now()) })
              await assertReviewScope()
              if (Object.hasOwn(rawResult ?? {}, 'scope') && (rawResult.scope?.poiId !== expected.poiId
                || rawResult.scope?.partnerId !== expected.partnerId)) throw new Error('MEITUAN_DATA_REVIEW_SCOPE_UNVERIFIED')
              const result = projectMeituanLoginReviewSummary(rawResult, day)
              const observed = Date.parse(result.observedAt)
              if (shanghaiDay(observed) !== day || observed > now() + 60_000 || now() - observed > 3 * 60_000) {
                throw new Error('MEITUAN_DATA_REVIEW_RESPONSE_UNVERIFIED')
              }
              return { provider: 'MEITUAN', businessDate: day, observedAt: result.observedAt,
                scope: { poiId: saved.binding.poiId, partnerId: saved.binding.partnerId },
                status: 'COMPLETE', reviewMetrics: result.reviewMetrics, readyForAlerts: false }
            }
            const reviewDeadline = new Promise((_, reject) => {
              reviewTimeout = setTimeout(() => {
                reviewExpired = true
                void temporary.context.close().catch(() => {})
                reject(new Error('MEITUAN_DATA_REVIEW_RESPONSE_TIMEOUT'))
              }, Math.min(120_000, collectionTimeoutMs, automaticTimeoutMs))
            })
            const dataset = await Promise.race([reviewWork(), reviewDeadline])
            clearTimeout(reviewTimeout)
            await assertActive()
            sources.REVIEWS = { status: 'SUCCESS', updatedAt: dataset.observedAt }
            await saveLatest({ reviews: dataset })
          }
        } catch (error) {
          if (expired || error?.message === 'OTA_CLOUD_HOTEL_INACTIVE') throw error
          sources.REVIEWS = { status: 'FAILED', errorCode: cloudError(error) }
          sourceIssues.REVIEWS = cloudError(error)
        } finally { clearTimeout(reviewTimeout) }
        activeSource = null
      }
      const deadline = new Promise((_, reject) => {
        timeout = setTimeout(() => {
          expired = true
          void temporary?.context.close().catch(() => {})
          reject(new Error('OTA_CLOUD_COLLECTION_TIMEOUT'))
        }, automaticTimeoutMs)
      })
      await Promise.race([work(), deadline])
      await assertActive()
      if (jointSlot) {
        const completed = now()
        if (ctrip && (jointResult?.profileId !== key || jointResult?.hotelId !== saved.binding.hotelId
          || jointResult?.window?.today !== day)) throw new Error('CTRIP_DATA_SCOPE_MISMATCH')
        const metrics = projectChannelMetrics(pilot, saved.binding, jointResult, key, completed)
        if (metrics.some(m => m.period !== 'TODAY' || Date.parse(m.collectedAt) < Date.parse(attemptedAt))) {
          throw new Error('OTA_CLOUD_METRIC_TIME_UNVERIFIED')
        }
        const coverage = channelCoverage(pilot.platformCode, metrics, { result: jointResult })
        const error = jointResult?.sourceIssues?.TODAY ?? jointResult?.datasets?.traffic?.error
        if (!metrics.length) throw new Error(error ?? 'OTA_CLOUD_METRICS_MISSING')
        const delayed = metrics.some(m => ['STALE', 'DELAYED'].includes(metricFreshness(m, completed)))
        archive(pilot, saved.binding, jointResult, slotKey, false)
        const complete = !delayed && coverage.expected === coverage.success
        const retry = !recheck && attempt.attempt === 1 && !/LOGIN|SCOPE|STORE|AUTH|HTTP_40[13]/.test(
          error ?? jointResult?.sourceIssues?.TODAY_COMPARISONS ?? '')
        const stage = ctrip && jointResult?.datasets?.traffic?.data?.detailReadStage
        save(key, { ...snapshots.get(key), [metricKey]: { ...attempt, coverage,
          ...(['ENTRY','MENU','HEADING','PERIOD','REPORT','FIELDS','STABLE','VALIDATION'].includes(stage) ? { detailReadStage: stage } : {}),
          finishedAt: new Date(now()).toISOString(), status: historyErrors.has(key) ? 'WRITE_FAILED'
            : complete ? 'SUCCESS' : retry ? 'RETRY' : 'PARTIAL' } })
        return true
      }
      const updates = Object.values(sources).filter(source =>
        source.status === 'SUCCESS' || source.status === 'CAPTURED_UNVERIFIED' || source.status === 'PARTIAL').length
      const status = ctrip && Object.values(sources).every(source => source.status === 'SUCCESS')
        ? 'SUCCESS' : updates || sources.REVIEWS?.status === 'SKIPPED_CURRENT' ? 'PARTIAL' : 'FAILED'
      const errorCode = Object.values(sources).find(source => source.errorCode)?.errorCode
      const current = snapshots.get(key)
      save(key, { ...current, latest: { ...current.latest, sourceIssues }, lastAutomaticAttempt: { slotKey, attemptedAt,
        finishedAt: new Date(now()).toISOString(), status, ...(errorCode ? { errorCode } : {}), sources } })
      return updates > 0
    } catch (error) {
      if (error?.message === 'OTA_CLOUD_HOTEL_INACTIVE') return false
      let active = null
      try { active = await hotelActive(pilot) } catch { /* A failed check is not evidence of retirement. */ }
      if (active === false) return false
      const errorCode = active === true ? cloudError(error) : 'OTA_CLOUD_UNAVAILABLE'
      if (jointSlot) {
        const canRetry = !recheck && active === true && attempt.attempt === 1 && !/LOGIN|SCOPE|STORE|AUTH|HTTP_40[13]/.test(errorCode)
        if (active) archive(pilot, saved.binding, null, slotKey, false)
        save(key, { ...snapshots.get(key), [metricKey]: { ...attempt, errorCode,
          coverage: channelCoverage(pilot.platformCode, []), finishedAt: new Date(now()).toISOString(),
          status: canRetry ? 'RETRY' : 'FAILED' } })
        return false
      }
      if (active && !recorded) archive(pilot, saved.binding, null, slotKey, false)
      if (activeSource && sources[activeSource].status === 'NOT_RUN') {
        sources[activeSource] = { status: 'FAILED', errorCode }
      }
      if (ctrip) for (const name of CTRIP_DATASETS) {
        if (sources[name].status === 'NOT_RUN') sources[name] = { status: 'FAILED', errorCode }
      }
      const updates = Object.values(sources).filter(source =>
        source.status === 'SUCCESS' || source.status === 'CAPTURED_UNVERIFIED').length
      const current = snapshots.get(key)
      save(key, { ...current, latest: { ...current.latest, sourceIssues }, lastAutomaticAttempt: { slotKey, attemptedAt,
        finishedAt: new Date(now()).toISOString(), status: active === true && updates ? 'PARTIAL' : 'FAILED', errorCode, sources } })
      return active === true && updates > 0
    } finally {
      clearTimeout(timeout)
      clearTimeout(reviewTimeout)
      await closeTemporary()
      locks.delete(key)
    }
  }
  const autoTick = async ({ startup = false } = {}) => {
    if (!automaticCollection || closing || automaticRunning || sessions.size + opening >= 2) return false
    const scheduledAt = now()
    const slotKey = automaticSlot(scheduledAt, { startup })
    if (!slotKey && !jointProfiles.size) return false
    automaticRunning = true
    try {
      const pilots = [...CLOUD_PILOTS,
        ...[...snapshots.values()].filter(value => value.scope).map(value => cloudPilotFor(value.scope))]
      let updated = false
      // Complete the quick reads first. A startup catch-up can overlap this
      // window and must still refresh inventory, orders and historical reports.
      for (const pilot of pilots) {
        if (closing || sessions.size + opening >= 2) break
        const id = cloudProfileId(pilot)
        const slot = jointProfiles.has(id) && jointMetricSlot(now(), id)
        if (slot && await collectAutomatic(pilot, slot.key, slot)) updated = true
      }
      if (slotKey) for (const pilot of pilots) {
        if (closing || sessions.size + opening >= 2 || shanghaiDay(now()) !== shanghaiDay(scheduledAt)) break
        if (await collectAutomatic(pilot, slotKey)) updated = true
      }
      return updated
    } finally { automaticRunning = false }
  }
  return { execute, autoTick, async closeAll() {
    closing = true
    await Promise.all([...sessions.keys()].map(close).concat([...background].map(context => context.close().catch(() => {}))))
  } }
}
