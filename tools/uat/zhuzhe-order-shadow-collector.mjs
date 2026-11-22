import { createHmac } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { enterZhuzhe016Pms } from './zhuzhe-cloud-shadow-collector.mjs'

const PILOT = Object.freeze({
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016',
  vendorHotelCode: '8061028',
})
const ORDER_PAGE = 'https://pmsplus.zhuzher.com/order/list'
const ORDER_API = 'https://bapi.zktsoft.com/pms-gateway/hotel/booking/page'
const PAGE_SIZE = 50
const MAX_PAGES = 100
const VALID_STATES = new Set([0, 1, 2, 3])
const STAYED_STATES = new Set([1, 2, 3])
const EXCLUDED_STATES = new Set([4, 6])
const QUERY_KEYS = new Set([
  'hotelCode', 'index', 'size', 'sortItems', 'orderStates', 'roomTypes',
  'channels', 'contractTypes', 'reserveStartTime', 'reserveEndTime',
  'checkinStartTime', 'checkinEndTime', 'checkoutStartTime',
  'checkoutEndTime', 'reserveTimeNullForce',
])

const canonicalDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value
    ? null : value
}

const datesInRange = (startDate, endDate) => {
  if (!canonicalDate(startDate) || !canonicalDate(endDate) || endDate < startDate) {
    throw new Error('ZHUZHE_ORDER_DATE_RANGE_INVALID')
  }
  const dates = []
  for (let time = Date.parse(`${startDate}T00:00:00Z`);
    time <= Date.parse(`${endDate}T00:00:00Z`); time += 86_400_000) {
    dates.push(new Date(time).toISOString().slice(0, 10))
    if (dates.length > 31) throw new Error('ZHUZHE_ORDER_DATE_RANGE_TOO_LONG')
  }
  return dates
}

export const assertZhuzhe016OrderScope = (hotel, vendorHotelCode) => {
  if (hotel?.tenantId !== PILOT.tenantId || hotel?.hotelId !== PILOT.hotelId
    || hotel?.hotelCode !== PILOT.hotelCode || hotel?.pmsSystemCode !== 'OTHER'
    || !/住哲|旅智云/u.test(String(hotel?.pmsSystemName ?? ''))
    || vendorHotelCode !== PILOT.vendorHotelCode) {
    throw new Error('ZHUZHE_ORDER_SCOPE_MISMATCH')
  }
}

// Both filters are inclusive calendar days in the hotel's local time.
export const buildZhuzheOrderPageQuery = ({ mode, startDate, endDate, page, includeTerminalStates = false }) => {
  datesInRange(startDate, endDate)
  if (!Number.isSafeInteger(page) || page < 1 || page > MAX_PAGES) {
    throw new Error('ZHUZHE_ORDER_PAGE_INVALID')
  }
  const base = {
    hotelCode: PILOT.vendorHotelCode,
    index: page,
    size: PAGE_SIZE,
    sortItems: [{ sortField: 'reserveTime', sortDirection: 'DESC' }],
    orderStates: mode === 'CHECKIN_DATE_STATUS_QUALIFIED' ? [...STAYED_STATES]
      : includeTerminalStates ? [...VALID_STATES, ...EXCLUDED_STATES] : [...VALID_STATES],
    roomTypes: [],
    channels: [],
    contractTypes: [],
    reserveTimeNullForce: false,
    reserveStartTime: '', reserveEndTime: '',
    checkinStartTime: '', checkinEndTime: '',
    checkoutStartTime: '', checkoutEndTime: '',
  }
  const start = `${startDate} 00:00:00`
  const end = `${endDate} 23:59:59`
  if (mode === 'BOOKING_DATE') {
    base.reserveStartTime = start
    base.reserveEndTime = end
    return base
  }
  if (mode === 'CHECKIN_DATE_STATUS_QUALIFIED') {
    base.reserveTimeNullForce = true
    base.checkinStartTime = start
    base.checkinEndTime = end
    return base
  }
  throw new Error('ZHUZHE_ORDER_MODE_INVALID')
}

// Keep the real UI request shape, while refusing inherited filters that could
// silently narrow the count. Only the fields above may be changed by this probe.
export const applyZhuzheOrderRequestTemplate = (referenceBody, query) => {
  if (!referenceBody || typeof referenceBody !== 'object'
    || Array.isArray(referenceBody)
    || String(referenceBody.hotelCode ?? '') !== PILOT.vendorHotelCode) {
    throw new Error('ZHUZHE_ORDER_UI_SCOPE_MISMATCH')
  }
  for (const [key, value] of Object.entries(referenceBody)) {
    if (QUERY_KEYS.has(key)) continue
    if (value !== null && value !== undefined && value !== '' && value !== false
      && !(Array.isArray(value) && value.length === 0)) {
      throw new Error('ZHUZHE_ORDER_UI_FILTER_PRESENT')
    }
  }
  return { ...referenceBody, ...query }
}

const orderState = value => {
  const state = typeof value === 'string' && /^[0-6]$/u.test(value)
    ? Number(value) : value
  if (!VALID_STATES.has(state) && !EXCLUDED_STATES.has(state)) {
    throw new Error('ZHUZHE_ORDER_STATE_UNKNOWN')
  }
  return state
}

const rowDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?$/u.test(value)) {
    throw new Error('ZHUZHE_ORDER_ROW_DATE_INVALID')
  }
  const date = value.slice(0, 10)
  if (!canonicalDate(date)) throw new Error('ZHUZHE_ORDER_ROW_DATE_INVALID')
  return date
}

const pageData = (root, page, size) => {
  const data = root?.data
  if (String(root?.code) !== '200' || !data || !Number.isSafeInteger(data.total)
    || data.total < 0 || data.total > MAX_PAGES * size
    || !Number.isSafeInteger(data.totalPage) || data.totalPage < 0
    || data.totalPage > MAX_PAGES || !Number.isSafeInteger(data.currPage)
    || data.currPage !== page || !Array.isArray(data.datas)
    || data.datas.length > size) {
    throw new Error('ZHUZHE_ORDER_RESPONSE_INVALID')
  }
  if (data.total === 0) {
    if (page !== 1 || data.datas.length !== 0 || ![0, 1].includes(data.totalPage)) {
      throw new Error('ZHUZHE_ORDER_RESPONSE_INVALID')
    }
  } else if (data.totalPage !== Math.ceil(data.total / size)
    || data.datas.length === 0) {
    throw new Error('ZHUZHE_ORDER_RESPONSE_INVALID')
  }
  return data
}

const scanOrderPages = async ({ mode, startDate, endDate, includeTerminalStates, sendPage, visit }) => {
  const seen = new Set()
  let expectedTotal
  let expectedPages
  for (let page = 1; page <= (expectedPages ?? 1); page += 1) {
    if (page > MAX_PAGES) throw new Error('ZHUZHE_ORDER_PAGE_LIMIT')
    if (page > 1) await sleep(150)
    const query = buildZhuzheOrderPageQuery({ mode, startDate, endDate, page, includeTerminalStates })
    const data = pageData(await sendPage(query), page, PAGE_SIZE)
    if (expectedTotal === undefined) {
      expectedTotal = data.total
      expectedPages = data.totalPage
    } else if (data.total !== expectedTotal || data.totalPage !== expectedPages) {
      throw new Error('ZHUZHE_ORDER_PAGINATION_CHANGED')
    }
    for (const row of data.datas) {
      if (row?.hotelCode !== undefined
        && String(row.hotelCode) !== PILOT.vendorHotelCode) {
        throw new Error('ZHUZHE_ORDER_ROW_SCOPE_MISMATCH')
      }
      const id = row?.roomOrderNo
      if (typeof id !== 'string' || id.length < 1 || id.length > 100 || seen.has(id)) {
        throw new Error('ZHUZHE_ORDER_DUPLICATE_OR_MISSING_ID')
      }
      seen.add(id)
      visit(row, orderState(row.orderState), id)
    }
  }
  if (seen.size !== expectedTotal) throw new Error('ZHUZHE_ORDER_PAGINATION_INCOMPLETE')
}

const countMode = async ({ mode, startDate, endDate, dates, sendPage }) => {
  const counts = new Map(dates.map(date => [date, 0]))
  const schema = {
    rows: 0,
    statusCounts: { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 6: 0 },
    fieldPresence: {
      checkinDate: 0, checkinTime: 0,
      planCheckinDate: 0, planCheckinTime: 0,
    },
    plannedAndCheckinDateSame: 0,
    plannedAndCheckinDateDifferent: 0,
  }
  await scanOrderPages({
    mode, startDate, endDate, sendPage,
    visit: (row, state) => {
      schema.rows += 1
      schema.statusCounts[state] += 1
      for (const field of Object.keys(schema.fieldPresence)) {
        if (typeof row[field] === 'string' && row[field].length > 0) {
          schema.fieldPresence[field] += 1
        }
      }
      if (typeof row.checkinDate === 'string'
        && typeof row.planCheckinDate === 'string'
        && row.checkinDate && row.planCheckinDate) {
        if (row.checkinDate.slice(0, 10) === row.planCheckinDate.slice(0, 10)) {
          schema.plannedAndCheckinDateSame += 1
        } else {
          schema.plannedAndCheckinDateDifferent += 1
        }
      }
      if (EXCLUDED_STATES.has(state)
        || (mode === 'CHECKIN_DATE_STATUS_QUALIFIED' && !STAYED_STATES.has(state))) return
      const date = rowDate(mode === 'BOOKING_DATE' ? row.reserveTime : row.checkinDate)
      if (!counts.has(date)) throw new Error('ZHUZHE_ORDER_ROW_OUTSIDE_RANGE')
      counts.set(date, counts.get(date) + 1)
    },
  })
  return { dailyCounts: dates.map(date => ({ date, count: counts.get(date) })), schema }
}

const CURRENT_CHANNEL_CODES = Object.freeze({
  MD: 'FRONT_DESK',
  ZL_XC: 'CTRIP',
  FZL_XCXX: 'CTRIP',
  ZL_TCLX: 'TONGCHENG',
  FZL_TCXX: 'TONGCHENG',
  FZL_MTXX: 'MEITUAN',
  ZL_FZ: 'FEIZHU',
  FZL_FZXX: 'FEIZHU',
  ZL_DY: 'DOUYIN',
  FZL_DYXX: 'DOUYIN',
  ZL_ELSL: 'TMC',
})
const CURRENT_FAILURE_CODES = new Set([
  'ZHUZHE_ORDER_DATE_RANGE_INVALID', 'ZHUZHE_ORDER_TRANSPORT_REQUIRED', 'ZHUZHE_ORDER_CURRENT_KEY_REQUIRED',
  'ZHUZHE_ORDER_CURRENT_OBSERVATION_INVALID', 'ZHUZHE_ORDER_CURRENT_CHANNEL_INVALID',
  'ZHUZHE_ORDER_CURRENT_RESERVE_TIME_INVALID', 'ZHUZHE_ORDER_ROW_OUTSIDE_RANGE',
  'ZHUZHE_ORDER_PAGE_LIMIT', 'ZHUZHE_ORDER_RESPONSE_INVALID', 'ZHUZHE_ORDER_PAGINATION_CHANGED',
  'ZHUZHE_ORDER_ROW_SCOPE_MISMATCH', 'ZHUZHE_ORDER_DUPLICATE_OR_MISSING_ID',
  'ZHUZHE_ORDER_STATE_UNKNOWN', 'ZHUZHE_ORDER_PAGINATION_INCOMPLETE',
  'ZHUZHE_ORDER_HTTP_FAILED', 'ZHUZHE_ORDER_RESPONSE_TOO_LARGE',
])

const currentOrderChannel = code => {
  if (typeof code !== 'string' || !/^[A-Z0-9_]{1,64}$/u.test(code)) {
    throw new Error('ZHUZHE_ORDER_CURRENT_CHANNEL_INVALID')
  }
  return CURRENT_CHANNEL_CODES[code] ?? 'OTHER'
}

const currentOrderReservedAt = (value, businessDate, cutoff) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/u.test(value)
    || !canonicalDate(value.slice(0, 10))) throw new Error('ZHUZHE_ORDER_CURRENT_RESERVE_TIME_INVALID')
  if (!value.startsWith(businessDate + ' ') || value > cutoff) {
    throw new Error('ZHUZHE_ORDER_ROW_OUTSIDE_RANGE')
  }
  return new Date(value.replace(' ', 'T') + '+08:00').toISOString()
}

const collectRegisteredArrivals = async ({ businessDate, sendPage }) => {
  const counts = {}
  try {
    await scanOrderPages({
      mode: 'CHECKIN_DATE_STATUS_QUALIFIED', startDate: businessDate, endDate: businessDate, sendPage,
      visit: (row, state) => {
        if (!STAYED_STATES.has(state)) return
        const checkinBusinessDate = canonicalDate(row.checkinBusinessDate)
        if (!checkinBusinessDate) throw new Error('ZHUZHE_ORDER_ACTUAL_BUSINESS_DATE_INVALID')
        if (checkinBusinessDate !== businessDate) return
        const channel = currentOrderChannel(row.channelCode)
        counts[channel] = (counts[channel] ?? 0) + 1
      },
    })
    return counts
  } catch {
    // The booking snapshot can still be used without an incomplete arrival count.
    return undefined
  }
}
export const collectZhuzhe016CurrentOrders = async ({
  hotel, vendorHotelCode, businessDate, orderKeySecret, sendPage, now = new Date(),
}) => {
  assertZhuzhe016OrderScope(hotel, vendorHotelCode)
  if (!canonicalDate(businessDate)) throw new Error('ZHUZHE_ORDER_DATE_RANGE_INVALID')
  if (typeof sendPage !== 'function') throw new Error('ZHUZHE_ORDER_TRANSPORT_REQUIRED')
  if (typeof orderKeySecret !== 'string' || orderKeySecret.length < 32) {
    throw new Error('ZHUZHE_ORDER_CURRENT_KEY_REQUIRED')
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('ZHUZHE_ORDER_CURRENT_OBSERVATION_INVALID')
  }

  const observedAt = now.toISOString()
  const shanghaiTime = new Date(now.getTime() + 8 * 60 * 60_000).toISOString().slice(0, 19).replace('T', ' ')
  const localDate = shanghaiTime.slice(0, 10)
  if (businessDate > localDate) throw new Error('ZHUZHE_ORDER_DATE_RANGE_INVALID')
  const cutoff = businessDate === localDate ? shanghaiTime : businessDate + ' 23:59:59'
  const hash = suffix => createHmac('sha256', orderKeySecret).update(
    ['zhuzhe-order-v1', hotel.tenantId, hotel.hotelId, vendorHotelCode, suffix].join(':'),
  ).digest('hex')
  const rows = []
  await scanOrderPages({
    mode: 'BOOKING_DATE', startDate: businessDate, endDate: businessDate,
    includeTerminalStates: true,
    sendPage: query => sendPage({ ...query, reserveEndTime: cutoff }),
    visit: (row, state, id) => rows.push({
      key: hash('order:' + id).slice(0, 32),
      channel: currentOrderChannel(row.channelCode),
      status: state === 4 ? 'CANCELLED' : state === 6 ? 'EXCLUDED' : 'ACTIVE',
      reservedAt: currentOrderReservedAt(row.reserveTime, businessDate, cutoff),
      arrivalDay: canonicalDate(row.planCheckinDate),
    }),
  })
  // The browser's check-in filter uses calendar dates. Use it only when the
  // PMS business date aligns, and attribute arrivals by the native business date.
  const arrivedByChannel = businessDate === localDate
    ? await collectRegisteredArrivals({ businessDate, sendPage }) : undefined
  return {
    businessDate, observedAt, orderKeyVersion: hash('key-version').slice(0, 16), rows,
    ...(arrivedByChannel === undefined ? {} : { arrivedByChannel }),
  }
}

// Historical counts and optional scoped current-day rows contain no original order IDs or guest data.
export const collectZhuzhe016OrderCounts = async ({
  hotel, vendorHotelCode, startDate, endDate, sendPage, businessDate, orderKeySecret,
}) => {
  assertZhuzhe016OrderScope(hotel, vendorHotelCode)
  const dates = datesInRange(startDate, endDate)
  if (typeof sendPage !== 'function') throw new Error('ZHUZHE_ORDER_TRANSPORT_REQUIRED')
  let current = {}
  if (businessDate !== undefined) {
    try {
      current = { currentDay: await collectZhuzhe016CurrentOrders({
        hotel, vendorHotelCode, businessDate, orderKeySecret, sendPage,
      }) }
    } catch (error) {
      current = { currentDayFailure: CURRENT_FAILURE_CODES.has(error?.message)
        ? error.message : 'ZHUZHE_ORDER_CURRENT_UNAVAILABLE' }
    }
  }
  const booked = await countMode({
    mode: 'BOOKING_DATE', startDate, endDate, dates, sendPage,
  })
  const checkedIn = await countMode({
    mode: 'CHECKIN_DATE_STATUS_QUALIFIED', startDate, endDate, dates, sendPage,
  })
  return {
    state: 'SHADOW_ORDER_COUNTS_ONLY',
    tenantId: hotel.tenantId,
    hotelId: hotel.hotelId,
    startDate,
    endDate,
    ...current,
    bookingDateCounts: booked.dailyCounts,
    checkinDateStatusQualifiedCounts: checkedIn.dailyCounts,
    schema: {
      bookingDateQuery: booked.schema,
      checkinDateQuery: checkedIn.schema,
      checkinDateMeaning: 'UNVERIFIED',
      refundAndTerminationExclusion: 'UNVERIFIED',
    },
  }
}

export const probeZhuzhe016Orders = async ({
  hotel, vendorHotelCode, startDate, endDate, context, page: providedPage = null, businessDate, orderKeySecret,
}) => {
  assertZhuzhe016OrderScope(hotel, vendorHotelCode)
  datesInRange(startDate, endDate)
  if (!context?.request?.post || !context?.newPage) {
    throw new Error('ZHUZHE_ORDER_BROWSER_CONTEXT_REQUIRED')
  }
  if (providedPage && providedPage.context() !== context) {
    throw new Error('ZHUZHE_ORDER_BROWSER_CONTEXT_REQUIRED')
  }
  const page = providedPage ?? await context.newPage()
  let listener
  let timer
  try {
    const entryState = await enterZhuzhe016Pms(page, vendorHotelCode)
    if (entryState !== 'PMS_READY') return { state: entryState }
    const reference = new Promise((resolve, reject) => {
      listener = request => {
        if (request.url() === ORDER_API && request.method() === 'POST') {
          clearTimeout(timer)
          page.off('request', listener)
          resolve(request)
        }
      }
      page.on('request', listener)
      timer = setTimeout(() => {
        page.off('request', listener)
        reject(new Error('ZHUZHE_ORDER_UI_REQUEST_NOT_SEEN'))
      }, 15_000)
    })
    void reference.catch(() => {})
    await page.goto(ORDER_PAGE, { waitUntil: 'domcontentloaded', timeout: 30_000 })
    const current = new URL(page.url())
    if (current.origin !== 'https://pmsplus.zhuzher.com'
      || current.pathname !== '/order/list') {
      return { state: 'LOGIN_OR_SHIFT_REQUIRED' }
    }
    const request = await reference
    const referenceBody = request.postDataJSON()
    applyZhuzheOrderRequestTemplate(referenceBody, buildZhuzheOrderPageQuery({
      mode: 'BOOKING_DATE', startDate, endDate, page: 1,
    }))
    const originalHeaders = await request.allHeaders()
    const headers = Object.fromEntries(Object.entries(originalHeaders)
      .filter(([name]) => !['host', 'content-length', 'accept-encoding', 'connection'].includes(name.toLowerCase())))
    return await collectZhuzhe016OrderCounts({
      hotel, vendorHotelCode, startDate, endDate, businessDate, orderKeySecret,
      sendPage: async query => {
        const response = await context.request.post(ORDER_API, {
          headers,
          data: applyZhuzheOrderRequestTemplate(referenceBody, query),
          timeout: 20_000, failOnStatusCode: false,
        })
        if (response.status() !== 200) throw new Error('ZHUZHE_ORDER_HTTP_FAILED')
        const body = await response.body()
        try {
          if (body.length > 3 * 1024 * 1024) throw new Error('ZHUZHE_ORDER_RESPONSE_TOO_LARGE')
          return JSON.parse(body.toString('utf8'))
        } finally {
          body.fill(0)
        }
      },
    })
  } finally {
    clearTimeout(timer)
    if (listener) page.off('request', listener)
    if (!providedPage) await page.close().catch(() => {})
  }
}
