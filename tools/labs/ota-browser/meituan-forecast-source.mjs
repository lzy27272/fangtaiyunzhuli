import { setTimeout as delay } from 'node:timers/promises'
import { MEITUAN_DATA_RECIPES, meituanDisplayNumber } from './meituan-data-contract.mjs'

const LIVE_GROUP = ['今日实时', '昨日', '近7天', '近30天']
const BOOKING_GROUP = ['近7天', '近30天', '自定义']
const BOOKING_PATH = '/api/shepherdGw/bizDatacenter/hotel/eb/dataCenter/crowd/persona'
const HOUR = 60 * 60 * 1000
const clockDay = ms => new Date(ms + 8 * HOUR).toISOString().slice(0, 10)
const text = (scope, label) => scope.getByText(label, { exact: true }).filter({ visible: true })

const requireOne = async (scope, label, issue = 'MEITUAN_DATA_FORECAST_PAGE_REQUIRED') => {
  const element = text(scope, label)
  if (await element.count() !== 1) throw new Error(issue)
  return element
}

const controlGroup = async (heading, labels) => {
  let section = heading
  for (let depth = 0; depth < 8; depth++) {
    section = section.locator('..')
    const counts = await Promise.all(labels.map(label => text(section, label).count()))
    if (counts.every(count => count === 1)) return section
  }
  throw new Error('MEITUAN_DATA_FORECAST_CONTROLS_UNVERIFIED')
}

const selectPeriod = async (section, label) => {
  const option = await requireOne(section, label, 'MEITUAN_DATA_FORECAST_PERIOD_UNVERIFIED')
  const isSelected = () => option.evaluate(node => {
    let candidate = node
    // The selected marker may live on the text's control or its radio wrapper.
    for (let depth = 0; candidate && depth < 4; depth++, candidate = candidate.parentElement) {
      if (candidate.matches('[aria-selected="true"],[aria-pressed="true"],[aria-checked="true"],[aria-current="true"],[data-state="active"],[data-state="checked"],.ant-radio-button-wrapper-checked')) return true
      if (candidate.matches('.mtd-btn-group.time-select > button.mtd-btn-primary')
        && candidate.parentElement.querySelectorAll(':scope > button.mtd-btn-primary').length === 1) return true
      if ([...candidate.classList].some(name => /(?:^|[-_])(?:selected|active|checked)(?:$|[-_])/i.test(name))) return true
      if (candidate.querySelector('input[type="radio"]:checked') && candidate.innerText.trim() === node.innerText.trim()) return true
    }
    return false
  }, undefined, { timeout: 4000 })
  if (await isSelected()) return
  await option.click({ timeout: 4000 })
  for (let n = 0; n < 8; n++) {
    if (await isSelected()) return
    await delay(250)
  }
  throw new Error('MEITUAN_DATA_FORECAST_PERIOD_UNVERIFIED')
}

export const meituanRealtimeTimestamp = (raw, observedAt) => {
  const match = /数据更新时间\s*[:：]\s*(\d{4})[/-](\d{1,2})[/-](\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?!\d)/u.exec(raw)
  if (!match) throw new Error('MEITUAN_DATA_FORECAST_UPDATE_UNVERIFIED')
  const [, year, month, day, hour, minute, second = '00'] = match
  const pad = value => value.padStart(2, '0')
  const stamp = `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${minute}:${second}`
  const ms = Date.parse(`${stamp}+08:00`), observed = Date.parse(observedAt)
  if (!Number.isFinite(ms) || new Date(ms + 8 * HOUR).toISOString().slice(0, 19) !== stamp) {
    throw new Error('MEITUAN_DATA_FORECAST_UPDATE_UNVERIFIED')
  }
  if (!Number.isFinite(observed) || clockDay(ms) !== clockDay(observed)) {
    throw new Error('MEITUAN_DATA_FORECAST_DATE_MISMATCH')
  }
  if (ms > observed || observed - ms > 70 * 60 * 1000) throw new Error('MEITUAN_DATA_FORECAST_UPDATE_STALE')
  return { businessDate: clockDay(ms), sourceUpdatedAt: new Date(ms).toISOString(), observedAt }
}

const verifyFrame = frame => {
  const url = new URL(frame.url())
  if (url.origin !== 'https://eb.meituan.com' || url.username || url.password
    || !url.pathname.startsWith('/newhb-sub-app/data-center-pc/')) {
    throw new Error('MEITUAN_DATA_FORECAST_PAGE_REQUIRED')
  }
}

const matchesReportResponse = (response, frame, scope, { origin, path }, range) => {
  try {
    const query = new URL(response.url()), request = response.request()
    return Boolean(scope?.poiId && scope?.partnerId)
      && query.origin === origin && query.pathname === path && !query.username && !query.password
      && request.method() === 'GET' && request.frame() === frame
      && ['poiId', 'partnerId', 'dateRange'].every(key => query.searchParams.getAll(key).length === 1)
      && query.searchParams.get('poiId') === scope.poiId
      && query.searchParams.get('partnerId') === scope.partnerId
      && query.searchParams.get('dateRange') === range
  } catch { return false }
}

// Observed on 009: 今日实时 emits 0; 昨日 emits 1 even with the same update clock.
export const isMeituanLiveBusinessResponse = (response, frame, scope) =>
  matchesReportResponse(response, frame, scope, MEITUAN_DATA_RECIPES.business, '0')

export const isMeituanWeeklyBookingResponse = (response, frame, scope) =>
  matchesReportResponse(response, frame, scope, { origin: 'https://eb.meituan.com', path: BOOKING_PATH }, '7')

export const projectMeituanLiveBusiness = (root, observedAt) => {
  if (root?.status !== 0 || !Array.isArray(root?.data?.cards) || root.data.cards.length > 50) {
    throw new Error('MEITUAN_DATA_FORECAST_RESPONSE_UNVERIFIED')
  }
  const count = label => {
    const cards = root.data.cards.filter(row => row?.title === label)
    if (cards.length !== 1) throw new Error('MEITUAN_DATA_FORECAST_COUNT_UNVERIFIED')
    const { value, approximate } = meituanDisplayNumber(cards[0].value, cards[0].unit)
    if (approximate || !Number.isSafeInteger(value) || value < 0) throw new Error('MEITUAN_DATA_FORECAST_COUNT_UNVERIFIED')
    return value
  }
  return { ...meituanRealtimeTimestamp(root.data.rtDataUpdateTime, observedAt),
    period: 'LIVE', exposure: count('曝光人数'), browse: count('浏览人数'), paid: count('支付订单数') }
}

export const readMeituanRealtime = async ({ frame, page, scope, now = () => new Date() }) => {
  verifyFrame(frame)
  const home = await requireOne(frame, '首页')
  await home.click({ timeout: 4000 })
  const title = text(frame, '基础经营')
  await title.waitFor({ timeout: 8000 }).catch(() => { throw new Error('MEITUAN_DATA_FORECAST_PAGE_REQUIRED') })
  const heading = await requireOne(frame, '基础经营')
  const controls = await controlGroup(heading, LIVE_GROUP)
  // Start from a different period to get a fresh, visible 今日实时 request.
  // The UI update clock is shared by both periods and cannot bind the cards.
  await selectPeriod(controls, '昨日')
  const witness = page.waitForResponse(response => isMeituanLiveBusinessResponse(response, frame, scope),
    { timeout: 15_000 }).catch(() => null)
  await selectPeriod(controls, '今日实时')
  const response = await witness
  if (!response) throw new Error('MEITUAN_DATA_FORECAST_LIVE_RESPONSE_MISSING')
  verifyFrame(frame)
  if (response.status() !== 200) throw new Error(`MEITUAN_DATA_HTTP_${response.status()}`)
  const bytes = await response.body()
  if (bytes.length > 1024 * 1024) throw new Error('MEITUAN_DATA_FORECAST_RESPONSE_UNVERIFIED')
  const observedAt = now().toISOString()
  let root
  try { root = JSON.parse(bytes.toString('utf8')) } catch { throw new Error('MEITUAN_DATA_FORECAST_RESPONSE_UNVERIFIED') }
  return projectMeituanLiveBusiness(root, observedAt)
}

export const projectMeituanWeeklyBookings = (root, observedAt) => {
  const rows = root?.data?.reserveOfHours?.detail
  if (root?.status !== 0 || !Array.isArray(rows) || rows.length !== 24) {
    throw new Error('MEITUAN_DATA_BOOKING_DISTRIBUTION_UNVERIFIED')
  }
  const asPercent = value => Number.isFinite(value) && value >= 0 && value <= 100
  const hours = rows.map(row => {
    if (typeof row?.name !== 'string' || !/^(?:[01]\d|2[0-3]):00$/u.test(row.name)
      || !asPercent(row.current) || !asPercent(row.peerAvg)) {
      throw new Error('MEITUAN_DATA_BOOKING_HOUR_UNVERIFIED')
    }
    return { hour: Number(row.name.slice(0, 2)), ownPercent: row.current, peerPercent: row.peerAvg }
  }).sort((a, b) => a.hour - b.hour)
  if (hours.some((row, hour) => row.hour !== hour)) throw new Error('MEITUAN_DATA_BOOKING_HOUR_UNVERIFIED')
  for (const key of ['ownPercent', 'peerPercent']) {
    const total = hours.reduce((sum, row) => sum + row[key], 0)
    if (Math.abs(total - 100) > 0.5) throw new Error('MEITUAN_DATA_BOOKING_DISTRIBUTION_UNVERIFIED')
  }
  return { period: 'LAST_7_DAYS', observedAt, hours }
}

export const readMeituanBookingHours = async ({ frame, page, scope, now = () => new Date() }) => {
  verifyFrame(frame)
  const audience = await requireOne(frame, '人群分析', 'MEITUAN_DATA_BOOKING_PAGE_REQUIRED')
  await audience.click({ timeout: 4000 })
  await text(frame, '人群画像').waitFor({ timeout: 8000 })
  const controls = await controlGroup(await requireOne(frame, '人群画像'), BOOKING_GROUP)
  // The official page opens on 7 days. Switch periods to generate a fresh scoped response.
  await selectPeriod(controls, '近30天')
  const witness = page.waitForResponse(response => isMeituanWeeklyBookingResponse(response, frame, scope),
    { timeout: 15_000 }).catch(() => null)
  await selectPeriod(controls, '近7天')
  const response = await witness
  if (!response) throw new Error('MEITUAN_DATA_BOOKING_RESPONSE_MISSING')
  verifyFrame(frame)
  if (response.status() !== 200) throw new Error(`MEITUAN_DATA_HTTP_${response.status()}`)
  const bytes = await response.body()
  if (bytes.length > 1024 * 1024) throw new Error('MEITUAN_DATA_BOOKING_DISTRIBUTION_UNVERIFIED')
  let root
  try { root = JSON.parse(bytes.toString('utf8')) } catch { throw new Error('MEITUAN_DATA_BOOKING_DISTRIBUTION_UNVERIFIED') }
  return projectMeituanWeeklyBookings(root, now().toISOString())
}
