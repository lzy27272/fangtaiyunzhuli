import { setTimeout as delay } from 'node:timers/promises'
import { MEITUAN_DATA_RECIPES } from './meituan-data-contract.mjs'

const LIVE_GROUP = ['今日实时', '昨日', '近7天', '近30天']
const BOOKING_GROUP = ['近7天', '近30天', '自定义']
const BOOKING_PATH = '/api/shepherdGw/bizDatacenter/hotel/eb/dataCenter/crowd/persona'
const HOUR = 60 * 60 * 1000
const clockDay = ms => new Date(ms + 8 * HOUR).toISOString().slice(0, 10)
const yesterdayDay = ms => clockDay(ms - 24 * HOUR)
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
  if ((typeof raw !== 'number' && typeof raw !== 'string') || !/^\d{13}$/u.test(String(raw))) {
    throw new Error('MEITUAN_DATA_FORECAST_UPDATE_UNVERIFIED')
  }
  const ms = Number(raw), observed = Date.parse(observedAt)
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

const funnelReportParams = (response, frame, scope, recipe, range) => {
  if (!matchesReportResponse(response, frame, scope, recipe, range)) return null
  const params = new URL(response.url()).searchParams
  return params.getAll('dataScope').length === 1 && params.get('dataScope') === 'vpoi'
    && !params.has('startDate') && !params.has('endDate') ? params : null
}

export const isMeituanLiveFunnelResponse = (response, frame, scope) =>
  funnelReportParams(response, frame, scope, MEITUAN_DATA_RECIPES.flow, '0') !== null

export const isMeituanYesterdayFunnelResponse = (response, frame, scope) =>
  funnelReportParams(response, frame, scope, MEITUAN_DATA_RECIPES.flow, '1') !== null

export const isMeituanLiveRoomNightsResponse = (response, frame, scope) => {
  const params = funnelReportParams(response, frame, scope, MEITUAN_DATA_RECIPES.business, '0')
  return params?.getAll('deviceType').length === 1 && params.get('deviceType') === '1'
}

export const isMeituanWeeklyBookingResponse = (response, frame, scope) =>
  matchesReportResponse(response, frame, scope, { origin: 'https://eb.meituan.com', path: BOOKING_PATH }, '7')

export const projectMeituanLiveFunnel = (root, observedAt) => {
  const { indexName, myHotel, rtDataUpdateTime } = root?.data ?? {}
  if (root?.status !== 0 || indexName?.exposureUV !== '曝光人数' || indexName?.intentionUV !== '浏览人数'
    || indexName?.payOrderCnt !== '支付订单数' || !myHotel || typeof myHotel !== 'object') {
    throw new Error('MEITUAN_DATA_FORECAST_RESPONSE_UNVERIFIED')
  }
  const { exposureUV: exposure, intentionUV: browse, payOrderCnt: paid } = myHotel
  // The funnel explicitly reports 0; the homepage and trend cards display "-" for that same metric.
  const exactCount = value => Number.isSafeInteger(value) && value >= 0 && value <= 10_000_000
  if (!exactCount(exposure) || !exactCount(browse)) {
    throw new Error('MEITUAN_DATA_FORECAST_COUNT_UNVERIFIED')
  }
  if (!exactCount(paid)) throw new Error('MEITUAN_DATA_FORECAST_PAID_UNAVAILABLE')
  return { ...meituanRealtimeTimestamp(rtDataUpdateTime, observedAt), period: 'LIVE', exposure, browse, paid }
}

export const readMeituanRealtime = async ({ frame, page, scope, now = () => new Date() }) => {
  verifyFrame(frame)
  await text(frame, '流量分析').first().waitFor({ timeout: 8000 })
    .catch(() => { throw new Error('MEITUAN_DATA_FORECAST_PAGE_REQUIRED') })
  const traffic = await requireOne(frame, '流量分析')
  await traffic.click({ timeout: 4000 })
  const title = text(frame, '流量转化漏斗')
  await title.waitFor({ timeout: 8000 }).catch(() => { throw new Error('MEITUAN_DATA_FORECAST_PAGE_REQUIRED') })
  const heading = await requireOne(frame, '流量转化漏斗')
  const controls = await controlGroup(heading, LIVE_GROUP)
  // Start from a different period to get a fresh, visible 今日实时 request.
  await selectPeriod(controls, '昨日')
  const witness = page.waitForResponse(response => isMeituanLiveFunnelResponse(response, frame, scope),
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
  return projectMeituanLiveFunnel(root, observedAt)
}

const assertYesterday = (businessDate, observedAt) => {
  const ms = Date.parse(observedAt)
  if (!Number.isFinite(ms) || businessDate !== yesterdayDay(ms)
    || !/^\d{4}-\d{2}-\d{2}$/u.test(businessDate)) {
    throw new Error('MEITUAN_DATA_FORECAST_DATE_MISMATCH')
  }
  const local = new Date(ms + 8 * HOUR)
  if (local.getUTCHours() < 9 || (local.getUTCHours() === 9 && local.getUTCMinutes() < 15)) {
    throw new Error('MEITUAN_DATA_FORECAST_DAILY_NOT_PUBLISHED')
  }
}

export const projectMeituanYesterdayFunnel = (root, { businessDate, observedAt }) => {
  assertYesterday(businessDate, observedAt)
  const { indexName, myHotel } = root?.data ?? {}
  if (root?.status !== 0 || indexName?.intentionUV !== '浏览人数'
    || !myHotel || typeof myHotel !== 'object' || Array.isArray(myHotel)) {
    throw new Error('MEITUAN_DATA_FORECAST_RESPONSE_UNVERIFIED')
  }
  const exactCount = value => Number.isSafeInteger(value) && value >= 0 && value <= 10_000_000
  const browse = myHotel.intentionUV
  if (!exactCount(browse)) throw new Error('MEITUAN_DATA_FORECAST_COUNT_UNVERIFIED')
  const result = { businessDate, observedAt, browse, source: 'MEITUAN_OFFICIAL_YESTERDAY_FUNNEL' }
  if (indexName.exposureUV === '曝光人数' && exactCount(myHotel.exposureUV)) result.exposure = myHotel.exposureUV
  if (indexName.payOrderCnt === '支付订单数' && exactCount(myHotel.payOrderCnt)) result.paid = myHotel.payOrderCnt
  return result
}

export const readMeituanYesterdayFunnel = async ({ frame, page, scope, businessDate, now = () => new Date() }) => {
  verifyFrame(frame)
  assertYesterday(businessDate, now().toISOString())
  await text(frame, '流量分析').first().waitFor({ timeout: 8000 })
    .catch(() => { throw new Error('MEITUAN_DATA_FORECAST_PAGE_REQUIRED') })
  const traffic = await requireOne(frame, '流量分析')
  await traffic.click({ timeout: 4000 })
  await text(frame, '流量转化漏斗').waitFor({ timeout: 8000 })
    .catch(() => { throw new Error('MEITUAN_DATA_FORECAST_PAGE_REQUIRED') })
  const controls = await controlGroup(await requireOne(frame, '流量转化漏斗'), LIVE_GROUP)
  // Switch away first so an already-selected Yesterday still produces a fresh scoped response.
  await selectPeriod(controls, '今日实时')
  const witness = page.waitForResponse(response => isMeituanYesterdayFunnelResponse(response, frame, scope),
    { timeout: 15_000 }).catch(() => null)
  await selectPeriod(controls, '昨日')
  const response = await witness
  if (!response) throw new Error('MEITUAN_DATA_FORECAST_YESTERDAY_RESPONSE_MISSING')
  verifyFrame(frame)
  if (response.status() !== 200) throw new Error(`MEITUAN_DATA_HTTP_${response.status()}`)
  const bytes = await response.body()
  if (bytes.length > 1024 * 1024) throw new Error('MEITUAN_DATA_FORECAST_RESPONSE_UNVERIFIED')
  let root
  try { root = JSON.parse(bytes.toString('utf8')) } catch { throw new Error('MEITUAN_DATA_FORECAST_RESPONSE_UNVERIFIED') }
  return projectMeituanYesterdayFunnel(root, { businessDate, observedAt: now().toISOString() })
}

const liveBusinessClock = (rtDataUpdateTime, observedAt) => {
  const time = /^数据更新时间[：:]\s*(\d{4})\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])\s+([01]\d|2[0-3]):([0-5]\d)$/u
    .exec(typeof rtDataUpdateTime === 'string' ? rtDataUpdateTime.trim() : '')
  if (!time) throw new Error('MEITUAN_DATA_ROOM_NIGHTS_TIME_UNVERIFIED')
  const [, year, month, day, hour, minute] = time
  const local = `${year}-${month}-${day}T${hour}:${minute}`
  const source = Date.parse(`${local}:00+08:00`)
  if (!Number.isFinite(source)
    || new Date(source + 8 * HOUR).toISOString().slice(0, 16) !== local) {
    throw new Error('MEITUAN_DATA_ROOM_NIGHTS_TIME_UNVERIFIED')
  }
  return meituanRealtimeTimestamp(source, observedAt)
}

export const projectMeituanLiveRoomNights = (root, observedAt) => {
  const { cards, rtDataUpdateTime } = root?.data ?? {}
  if (root?.status !== 0 || !Array.isArray(cards) || cards.length > 50) {
    throw new Error('MEITUAN_DATA_ROOM_NIGHTS_UNVERIFIED')
  }
  const clock = liveBusinessClock(rtDataUpdateTime, observedAt)
  const count = (id, title) => {
    const matches = cards.filter(row => row?.id === id)
    const row = matches[0]
    if (!matches.length) throw new Error('MEITUAN_DATA_ROOM_NIGHTS_CARD_MISSING')
    if (matches.length > 1) throw new Error('MEITUAN_DATA_ROOM_NIGHTS_CARD_DUPLICATE')
    if (row.title !== title || row.suffix !== '间夜' || (row.unit != null && row.unit !== '')) {
      throw new Error('MEITUAN_DATA_ROOM_NIGHTS_CARD_SCHEMA_UNVERIFIED')
    }
    const raw = row?.value
    if (raw == null || raw === '' || raw === '-' || raw === '—') {
      throw new Error('MEITUAN_DATA_ROOM_NIGHTS_CARD_EMPTY')
    }
    const value = typeof raw === 'string' && /^\d+$/u.test(raw) ? Number(raw) : raw
    if (!Number.isSafeInteger(value) || value < 0 || value > 10_000_000) {
      throw new Error('MEITUAN_DATA_ROOM_NIGHTS_CARD_VALUE_UNVERIFIED')
    }
    return value
  }
  return { ...clock, period: 'LIVE',
    sold: count('PAY_ROOMNIGHT', '销售间夜'), stayed: count('CONSUME_ROOMNIGHT_SPLIT_EX_7DAYS_REFUND', '入住间夜') }
}

const liveComparisonCards = [
  ['EXPOSURE_UV', '曝光人数', '次'],
  ['INTENTION_UV', '浏览人数', '人'],
  ['PAY_ORDER_CNT', '支付订单数', '单'],
]

const parseRank = raw => {
  const match = typeof raw === 'string' && /^(\d+)\/(\d+)$/u.exec(raw)
  if (!match) return null
  const position = Number(match[1]), peers = Number(match[2])
  return Number.isSafeInteger(position) && Number.isSafeInteger(peers)
    && position > 0 && peers >= position ? { position, peers } : null
}

// The basic-business card reports percentages, e.g. "9.14" with a "%" suffix.
// Read the rank and peer mean only from this card, independently of the payment count.
const dash = raw => ['-', '—', '--'].includes(raw)
const paymentRates = (cards, unpublished = false) => {
  const matches = cards.filter(row => row?.id === 'PAY_ORDER_CNT_UV')
  const card = matches[0]
  if (matches.length !== 1 || card.title !== '支付转化率' || card.suffix !== '%'
    || (card.unit != null && card.unit !== '' && !(unpublished && card.unit === '-'))) return []
  const percent = raw => (typeof raw === 'string' || typeof raw === 'number')
    && /^\d{1,3}(?:\.\d{1,2})?$/u.test(String(raw)) && Number(raw) <= 100
  if (unpublished ? !dash(card.value) : !percent(card.value)) return []
  const attrs = Array.isArray(card.extAttrs) && card.extAttrs.length <= 10 ? card.extAttrs : []
  const readText = (name, allowedUnit) => {
    const entries = attrs.filter(item => item?.name === name)
    const attr = entries[0]
    if (entries.length !== 1 || attr.key !== 'TEXT'
      || (attr.unit != null && attr.unit !== '' && attr.unit !== allowedUnit)) return null
    const values = Array.isArray(attr.values) ? attr.values : [attr.values]
    return values.length === 1 && typeof values[0] === 'string' ? values[0] : null
  }
  const rankText = readText('同行排名', unpublished ? '-' : undefined)
  const rank = parseRank(rankText)
  const mean = readText('同行均值', '%')?.replace(/%$/u, '')
  if (unpublished) {
    // A peer benchmark has no hotel value. Never turn a printed dash into 0%.
    return dash(rankText) && percent(mean) ? [{ peer: Number(mean) }] : []
  }
  const comparisons = percent(mean) ? [{ kind: 'TEXT', label: '同行均值', values: [mean] }] : []
  const notProvided = [['rank', rankText], ['peer', mean]].filter(([, value]) => ['-', '—', '--'].includes(value))
    .map(([field]) => field)
  return [{ id: card.id, label: card.title, value: Number(card.value), displayValue: String(card.value),
    suffix: '%', source: 'PLATFORM', rank, comparisons, ...(notProvided.length ? { notProvided } : {}) }]
}

export const projectMeituanLiveComparisonCards = (root, observedAt) => {
  const { cards, rtDataUpdateTime } = root?.data ?? {}
  if (root?.status !== 0 || !Array.isArray(cards) || cards.length > 50) {
    throw new Error('MEITUAN_DATA_COMPARISON_RESPONSE_UNVERIFIED')
  }
  const clock = liveBusinessClock(rtDataUpdateTime, observedAt)
  const selected = liveComparisonCards.map(([id, label, suffix]) => {
    const matches = cards.filter(row => row?.id === id)
    if (matches.length !== 1) throw new Error(matches.length
      ? 'MEITUAN_DATA_COMPARISON_CARD_DUPLICATE' : 'MEITUAN_DATA_COMPARISON_CARD_MISSING')
    const card = matches[0]
    const raw = card.value
    const unavailable = raw == null || ['', '-', '—', '--'].includes(raw)
    const unavailableUnit = unavailable && card.unit === '-'
    if (card.title !== label || card.suffix !== suffix
      || (card.unit != null && card.unit !== '' && !unavailableUnit)) {
      throw new Error('MEITUAN_DATA_COMPARISON_CARD_SCHEMA_UNVERIFIED')
    }
    const number = typeof raw === 'number' ? raw
      : typeof raw === 'string' && /^\d+$/u.test(raw) ? Number(raw) : null
    const value = Number.isSafeInteger(number) && number >= 0 && number <= 10_000_000 ? number : null
    const attrs = card.extAttrs ?? []
    if (!Array.isArray(attrs) || attrs.length > 10) throw new Error('MEITUAN_DATA_COMPARISON_CARD_SCHEMA_UNVERIFIED')
    const comparisons = attrs.map(attr => {
      const values = Array.isArray(attr?.values) ? attr.values : [attr?.values]
      if (typeof attr?.key !== 'string' || attr.key.length > 40
        || typeof attr?.name !== 'string' || attr.name.length > 60
        || values.length > 8 || values.some(item => typeof item !== 'string' || item.length > 100)) {
        throw new Error('MEITUAN_DATA_COMPARISON_CARD_SCHEMA_UNVERIFIED')
      }
      const scale = attr.name === '同行均值' ? attr.unit : null
      const unavailableAverage = scale === '-' && values.length === 1 && values[0] === '-'
      if (scale != null && scale !== '' && scale !== '万' && scale !== '亿'
        && !unavailableAverage) {
        throw new Error('MEITUAN_DATA_COMPARISON_CARD_SCHEMA_UNVERIFIED')
      }
      return { kind: attr.key, label: attr.name, values,
        ...(scale === '万' || scale === '亿' ? { scale } : {}) }
    })
    const ranks = comparisons.filter(attr => attr.label === '同行排名')
    if (ranks.length > 1) throw new Error('MEITUAN_DATA_COMPARISON_RANK_UNVERIFIED')
    let rank = null
    if (ranks.length) {
      const rankText = ranks[0].values.length === 1 ? ranks[0].values[0] : null
      if (rankText !== null && !['-', '—', '--', ''].includes(rankText)) {
        rank = parseRank(rankText)
        if (!rank) throw new Error('MEITUAN_DATA_COMPARISON_RANK_UNVERIFIED')
      } else if (rankText === null) throw new Error('MEITUAN_DATA_COMPARISON_RANK_UNVERIFIED')
    }
    return { id, label, value, displayValue: value === null ? null : String(value), suffix, rank, comparisons }
  })
  const paid = cards.find(row => row?.id === 'PAY_ORDER_CNT')
  const ranks = selected.find(row => row.id === 'PAY_ORDER_CNT').comparisons.filter(a => a.label === '同行排名')
  const benchmark = dash(paid.value) && ranks.length === 1 && ranks[0].kind === 'TEXT' &&
    ranks[0].values.length === 1 && dash(ranks[0].values[0]) && paymentRates(cards, true)[0]
  return { ...clock, period: 'LIVE', cards: selected, rates: paymentRates(cards),
    ...(benchmark ? { unpublishedPayment: benchmark } : {}) }
}

const readLiveBusinessResponse = async ({ frame, page, scope, now }) => {
  verifyFrame(frame)
  await text(frame, '首页').first().waitFor({ timeout: 8000 })
    .catch(() => { throw new Error('MEITUAN_DATA_ROOM_NIGHTS_PAGE_REQUIRED') })
  const home = await requireOne(frame, '首页', 'MEITUAN_DATA_ROOM_NIGHTS_PAGE_REQUIRED')
  await home.click({ timeout: 4000 })
  await text(frame, '基础经营').waitFor({ timeout: 5000 })
    .catch(() => { throw new Error('MEITUAN_DATA_ROOM_NIGHTS_PAGE_REQUIRED') })
  const controls = await controlGroup(await requireOne(frame, '基础经营'), LIVE_GROUP)
  const clickPeriod = async label => {
    const control = await requireOne(controls, label, 'MEITUAN_DATA_FORECAST_PERIOD_UNVERIFIED')
    await control.click({ timeout: 4000 })
  }
  await clickPeriod('昨日')
  const witness = page.waitForResponse(response => isMeituanLiveRoomNightsResponse(response, frame, scope),
    { timeout: 7000 }).catch(() => null)
  await clickPeriod('今日实时')
  const response = await witness
  if (!response) throw new Error('MEITUAN_DATA_ROOM_NIGHTS_RESPONSE_MISSING')
  verifyFrame(frame)
  if (response.status() !== 200) throw new Error(`MEITUAN_DATA_HTTP_${response.status()}`)
  const bytes = await response.body()
  if (bytes.length > 1024 * 1024) throw new Error('MEITUAN_DATA_ROOM_NIGHTS_UNVERIFIED')
  let root
  try { root = JSON.parse(bytes.toString('utf8')) } catch { throw new Error('MEITUAN_DATA_ROOM_NIGHTS_UNVERIFIED') }
  return { root, observedAt: now().toISOString() }
}

export const readMeituanLiveComparisonCards = async ({ frame, page, scope, now = () => new Date() }) => {
  const { root, observedAt } = await readLiveBusinessResponse({ frame, page, scope, now })
  return projectMeituanLiveComparisonCards(root, observedAt)
}

export const readMeituanRoomNights = async ({ frame, page, scope, now = () => new Date() }) => {
  const readOnce = async () => {
    const { root, observedAt } = await readLiveBusinessResponse({ frame, page, scope, now })
    return projectMeituanLiveRoomNights(root, observedAt)
  }
  try { return await readOnce() }
  catch (error) {
    if (!['MEITUAN_DATA_ROOM_NIGHTS_CARD_MISSING', 'MEITUAN_DATA_ROOM_NIGHTS_CARD_EMPTY'].includes(error?.message)) throw error
    return readOnce()
  }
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
  // A complete peer distribution cannot substitute for a missing hotel sample.
  if (hours.every(row => row.ownPercent === 0)
    && Math.abs(hours.reduce((sum, row) => sum + row.peerPercent, 0) - 100) <= 0.5) {
    throw new Error('MEITUAN_DATA_BOOKING_OWN_EMPTY')
  }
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
