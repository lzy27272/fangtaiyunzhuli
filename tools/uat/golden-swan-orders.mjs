import { createHmac } from 'node:crypto'
import { GOLDEN_SWAN_REPORT_ORIGIN, isGoldenSwanHotel, normalizeGoldenSwanTicket } from './golden-swan-collector.mjs'

export const GOLDEN_SWAN_ORDER_PATHS = Object.freeze({
  reservations: '/r-jte/pms-biz/order/reserve/list',
  arrivals: '/r-jte/pms-biz/order/inhouse/table-list',
  cancellations: '/r-jte/pms-biz/home-page/room-logs',
  channels: '/r-jte/pms-base/constant/constant-list',
})

const PAGE_SIZE = 20
const MAX_ROWS = 500
const MAX_BODY = 8 * 1024 * 1024
const PLAN_NIGHT_FIELDS = [
  'plannedRoomNights', 'todayPlannedRoomNights', 'futurePlannedRoomNights', 'newPlannedRoomNightsInWindow',
]
const STORE_CODE = /^[A-Za-z0-9_-]{1,80}$/u
const ORDER_ID = /^[A-Za-z0-9_-]{1,100}$/u
const CHANNELS = Object.freeze({
  CTRIP: 'CTRIP', ELONG: 'ELONG', QUNAR: 'QUNAR', ALI: 'FEIZHU', ALITRIP: 'FEIZHU',
  TCYL: 'TONGCHENG', MEITUAN: 'MEITUAN', DOUYIN: 'DOUYIN', WDF: 'WECHAT',
  ZKT: 'GOLDEN_SWAN_RESALE', LZSMF: 'LVZHI_RESALE',
})
const CHANNEL_NAMES = Object.freeze({
  携程: 'CTRIP', 艺龙: 'ELONG', 去哪儿: 'QUNAR', 飞猪: 'FEIZHU', 同程旅行: 'TONGCHENG',
  同程: 'TONGCHENG', 同程艺龙: 'TONGCHENG', 美团: 'MEITUAN', 抖音: 'DOUYIN', 微订房: 'WECHAT',
  金天鹅代销: 'GOLDEN_SWAN_RESALE', 速卖房: 'LVZHI_RESALE', 前台散客: 'FRONT_DESK', 前台: 'FRONT_DESK',
})

const errorFor = code => new Error(`GOLDEN_SWAN_ORDER_${code}`)
const fail = code => { throw errorFor(code) }
const plain = value => value && typeof value === 'object' && !Array.isArray(value)
const day = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value

const localClock = ms => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')
const timestamp = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/u.test(value)) return null
  const ms = Date.parse(`${value.replace(' ', 'T')}+08:00`)
  return Number.isFinite(ms) && localClock(ms) === value ? ms : null
}

const coverageFor = (businessDate, now) => {
  const local = localClock(now.getTime())
  if (!day(businessDate) || businessDate > local.slice(0, 10)) fail('DATE_INVALID')
  const createdFrom = `${businessDate} 00:00:00`
  const createdThrough = businessDate === local.slice(0, 10) ? local : `${businessDate} 23:59:59`
  const [year, month, date] = businessDate.split('-').map(Number)
  const lastDayOfMonth = new Date(Date.UTC(year, month + 6, 0)).getUTCDate()
  const plannedThrough = new Date(Date.UTC(year, month + 5, Math.min(date, lastDayOfMonth))).toISOString().slice(0, 10)
  const hourFrom = localClock(Math.max(timestamp(createdFrom), timestamp(createdThrough) - 3_599_000))
  return { createdFrom, createdThrough, plannedFrom: businessDate, plannedThrough, hourFrom, hourThrough: createdThrough }
}

const assertStore = (scope, store) => {
  if ((scope?.hotelCode != null && String(scope.hotelCode) !== store.hotelCode)
    || (scope?.groupCode != null && String(scope.groupCode) !== store.groupCode)
    || (scope?.hotelcode != null && String(scope.hotelcode) !== store.hotelCode)
    || (scope?.groupcode != null && String(scope.groupcode) !== store.groupCode)) fail('STORE_SCOPE_INVALID')
}

const readBody = async response => {
  if (!response.body) fail('RESPONSE_INVALID')
  const reader = response.body.getReader()
  const chunks = []
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_BODY) {
        await reader.cancel()
        fail('RESPONSE_TOO_LARGE')
      }
      chunks.push(Buffer.from(value))
    }
  } finally { reader.releaseLock() }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { fail('RESPONSE_INVALID') }
}

const fetchPage = async ({ kind, query, body, store, ticket, fetchImpl, deadline }) => {
  const url = new URL(GOLDEN_SWAN_ORDER_PATHS[kind], GOLDEN_SWAN_REPORT_ORIGIN)
  if (query) url.search = new URLSearchParams(query).toString()
  const signal = AbortSignal.any([deadline, AbortSignal.timeout(15_000)])
  const dictionary = kind === 'channels'
  try {
    const response = await fetchImpl(url, {
      method: dictionary ? 'GET' : 'POST', redirect: 'manual', signal,
      ...(dictionary ? {} : { body: JSON.stringify(body) }),
      headers: { Accept: 'application/json', hotelCode: store.hotelCode, ticket,
        ...(dictionary ? {} : { 'Content-Type': 'application/json' }),
      },
    })
    if (response.status === 401 || (response.status >= 300 && response.status < 400)) fail('SESSION_EXPIRED')
    if (response.status === 408 || response.status === 429 || response.status >= 500) fail('REQUEST_TEMPORARY')
    if (!response.ok) fail('REQUEST_FAILED')
    const root = await readBody(response)
    if (['-800', '-801'].includes(String(root?.code))) fail('SESSION_EXPIRED')
    if (![0, '0'].includes(root?.code) || !(dictionary ? Array.isArray(root?.data) : plain(root?.data))) fail('RESPONSE_INVALID')
    assertStore(root, store)
    assertStore(root.data, store)
    return root.data
  } catch (error) {
    if (signal.aborted) fail('REQUEST_TIMEOUT')
    if (/^GOLDEN_SWAN_ORDER_[A-Z_]+$/u.test(error?.message ?? '')) throw error
    fail('REQUEST_TEMPORARY')
  }
}

const scanPages = async ({ sendPage, rowsKey, project }) => {
  const readPage = async (page, expectedTotal) => {
    const data = await sendPage(page)
    const total = data.total
    const rows = total === 0 && data[rowsKey] == null ? [] : data[rowsKey]
    if (!Number.isSafeInteger(total) || total < 0 || total > MAX_ROWS) fail('ROW_LIMIT_OR_TOTAL_INVALID')
    if (expectedTotal !== undefined && total !== expectedTotal) fail('PAGINATION_CHANGED')
    if (!Array.isArray(rows) || rows.length !== Math.min(PAGE_SIZE, Math.max(0, total - (page - 1) * PAGE_SIZE))) {
      fail('PAGINATION_INCOMPLETE')
    }
    return { total, entries: rows.map(project) }
  }
  const first = await readPage(1)
  const seen = new Set()
  const rows = []
  const append = entries => {
    for (const entry of entries) {
      if (seen.has(entry.key)) fail('PAGINATION_DUPLICATE')
      seen.add(entry.key)
      rows.push(entry)
    }
  }
  append(first.entries)
  const pageCount = Math.ceil(first.total / PAGE_SIZE)
  for (let page = 2; page <= pageCount; page += 1) append((await readPage(page, first.total)).entries)
  if (pageCount > 1) {
    const repeated = await readPage(1, first.total)
    if (JSON.stringify(repeated.entries) !== JSON.stringify(first.entries)) fail('PAGINATION_CHANGED')
  }
  if (rows.length !== first.total) fail('PAGINATION_INCOMPLETE')
  return rows
}

const id = value => {
  if (typeof value !== 'string' || !ORDER_ID.test(value)) fail('ROW_ID_INVALID')
  return value
}
const checkMoment = (value, from, through) => {
  if (timestamp(value) === null || value < from || value > through) fail('ROW_DATE_INVALID')
  return value
}
const namedChannel = value => {
  const normalized = typeof value === 'string' && value.length <= 80 ? value.normalize('NFKC').trim() : ''
  if (Object.hasOwn(CHANNEL_NAMES, normalized)) return CHANNEL_NAMES[normalized]
  const matches = new Set(Object.entries(CHANNEL_NAMES)
    .filter(([label]) => normalized.includes(label)).map(([, channel]) => channel))
  return matches.size === 1 ? [...matches][0] : null
}
const orderSourceCode = value => typeof value === 'string' || Number.isSafeInteger(value) ? String(value) : null
const channelFor = (row, scope) => {
  const explicit = typeof row.channel === 'string' && Object.hasOwn(CHANNELS, row.channel) ? CHANNELS[row.channel] : null
  const dictionaryChannel = scope.channels.get(orderSourceCode(row.orderSource))
  const name = namedChannel(row.orderSourceName)
  const aliases = new Set([explicit, dictionaryChannel, name].filter(Boolean))
  return aliases.size === 1 ? [...aliases][0] : 'UNCLASSIFIED'
}
const count = (buckets, key) => { buckets[key] = (buckets[key] ?? 0) + 1 }

const channelDictionary = async scope => {
  try {
    const rows = await fetchPage({ ...scope, kind: 'channels', query: { ...scope.store, type: 'order_source' } })
    if (rows.length > 100) return new Map()
    const channels = new Map()
    const seen = new Set()
    for (const row of rows) {
      if (!plain(row)) continue
      assertStore(row, scope.store)
      const code = orderSourceCode(row.value)
      if (!code || !/^[A-Za-z0-9_-]{1,50}$/u.test(code)) continue
      if (seen.has(code)) channels.delete(code)
      else {
        const channel = namedChannel(row.name)
        if (channel) channels.set(code, channel)
        seen.add(code)
      }
    }
    return channels
  } catch (error) {
    if (error?.message === 'GOLDEN_SWAN_ORDER_STORE_SCOPE_INVALID') throw error
    return new Map()
  }
}

const reserveRequest = (scope, page) => ({
  ...scope.store, currentPage: page, pageSize: PAGE_SIZE, isVisibleRoomPrice: false,
  createTimeType: '5', createTimeStart: scope.coverage.createdFrom, createTimeEnd: scope.coverage.createdThrough,
  preCheckinTimeType: '5', preCheckinTime: `${scope.coverage.plannedFrom} 00:00:00`,
  preCheckinTimeEnd: `${scope.coverage.plannedThrough} 23:59:59`,
})

const plannedRoomNights = (child, row) => {
  const { checkinType } = row
  const checkinAt = timestamp(child.preCheckinTime)
  const checkoutAt = timestamp(child.preCheckoutTime)
  if (checkinAt === null || checkoutAt === null || checkoutAt <= checkinAt
    || !Array.isArray(child.priceList) || child.priceList.length > 186) return null
  if (child.priceList.some(price => !plain(price) || price.resvRoomCode !== child.resvRoomCode
    || !Number.isSafeInteger(price.price))) return null
  const startDate = child.preCheckinTime.slice(0, 10)
  const endDate = child.preCheckoutTime.slice(0, 10)
  // A same-day hourly booking has one price date and contributes zero overnight stays.
  if (checkinType === '5') return startDate === endDate && child.priceList.length === 1
    && child.priceList[0].priceDate === startDate ? 0 : null
  if (checkinType !== '0') return null
  // Native full-day rules can use one inhouseDay with same-date arrival/departure.
  if (startDate === endDate) return row.inhouseDay === 1 && row.checkinMethod === '0'
    && row.resvOrderType === '1' && row.roomCount === 1
    && row.reserveRoomList.length === 1
    && row.preCheckinTime === child.preCheckinTime && row.preCheckoutTime === child.preCheckoutTime
    && child.priceList.length === 1 && child.priceList[0].priceDate === startDate ? 1 : null
  const start = Date.parse(`${startDate}T00:00:00Z`)
  const end = Date.parse(`${endDate}T00:00:00Z`)
  const count = (end - start) / 86_400_000
  if (count <= 0 || child.priceList.length !== count) return null
  const prices = new Set(child.priceList.map(price => price.priceDate))
  for (let at = start; at < end; at += 86_400_000) {
    if (!prices.has(new Date(at).toISOString().slice(0, 10))) return null
  }
  return count
}

const reservationRow = (row, scope) => {
  if (!plain(row) || !/^[0-8]$/u.test(String(row.state))) fail('RESERVATION_ROW_INVALID')
  assertStore(row, scope.store)
  const orderId = id(row.resvOrderCode)
  const createdAt = checkMoment(row.createTime, scope.coverage.createdFrom, scope.coverage.createdThrough)
  const plannedAt = checkMoment(row.preCheckinTime, `${scope.coverage.plannedFrom} 00:00:00`,
    `${scope.coverage.plannedThrough} 23:59:59`)
  let roomRows = null
  if (Array.isArray(row.reserveRoomList) && Number.isSafeInteger(row.roomCount)
    && row.roomCount >= 0 && row.roomCount <= 100 && row.reserveRoomList.length === row.roomCount) {
    roomRows = row.reserveRoomList.map(child => {
      if (plain(child)) assertStore(child, scope.store)
      if (!plain(child) || child.resvOrderCode !== orderId || !/^[0-4]$/u.test(String(child.state))
        || typeof child.resvRoomCode !== 'string' || !ORDER_ID.test(child.resvRoomCode)) return null
      const arrivalDate = child.preCheckinTime?.slice?.(0, 10)
      return {
        key: scope.hash('reserve-room', child.resvRoomCode), state: String(child.state),
        plannedDay: timestamp(child.preCheckinTime) === null || !day(arrivalDate) ? null : arrivalDate,
        hourly: row.checkinType === '5',
        plannedNights: plannedRoomNights(child, row),
      }
    })
  }
  return { key: scope.hash('reserve-order', orderId), createdAt, plannedAt, channel: channelFor(row, scope), roomRows }
}

const collectReservations = async scope => {
  const rows = await scanPages({
    sendPage: page => fetchPage({ ...scope, kind: 'reservations', body: reserveRequest(scope, page) }),
    rowsKey: 'list', project: row => reservationRow(row, scope),
  })
  const createdByChannel = {}
  const newByChannel = {}
  const roomOrdersByChannel = {}
  const childKeys = new Set()
  let roomsComplete = true
  let plansComplete = true
  let nightsComplete = true
  let activeRoomOrders = 0
  let hourlyRoomOrders = 0
  let canceledRoomOrders = 0
  let plannedTodayRoomOrders = 0
  let plannedFutureRoomOrders = 0
  let newOrdersInWindow = 0
  for (const row of rows) {
    count(createdByChannel, row.channel)
    const createdInWindow = row.createdAt >= scope.coverage.hourFrom
    if (createdInWindow) {
      count(newByChannel, row.channel)
      newOrdersInWindow += 1
    }
    if (!row.roomRows || row.roomRows.includes(null)) { roomsComplete = false; continue }
    for (const child of row.roomRows) {
      if (childKeys.has(child.key)) { roomsComplete = false; continue }
      childKeys.add(child.key)
      const channel = roomOrdersByChannel[row.channel] ??= {
        active: 0, hourly: 0, canceled: 0, today: 0, future: 0,
        plannedRoomNights: 0, todayPlannedRoomNights: 0, futurePlannedRoomNights: 0, newPlannedRoomNightsInWindow: 0,
      }
      if (child.state === '2') { channel.canceled += 1; canceledRoomOrders += 1; continue }
      channel.active += 1
      activeRoomOrders += 1
      if (child.hourly) { channel.hourly += 1; hourlyRoomOrders += 1 }
      if (child.plannedNights === null) nightsComplete = false
      else {
        channel.plannedRoomNights += child.plannedNights
        if (createdInWindow) channel.newPlannedRoomNightsInWindow += child.plannedNights
      }
      if (!child.plannedDay || child.plannedDay < scope.coverage.plannedFrom
        || child.plannedDay > scope.coverage.plannedThrough) plansComplete = false
      else if (child.plannedDay === scope.businessDate) {
        channel.today += 1
        plannedTodayRoomOrders += 1
        channel.todayPlannedRoomNights += child.plannedNights ?? 0
      } else {
        channel.future += 1
        plannedFutureRoomOrders += 1
        channel.futurePlannedRoomNights += child.plannedNights ?? 0
      }
    }
  }
  const showPlans = roomsComplete && plansComplete
  const showNights = showPlans && nightsComplete
  const buckets = Object.entries(roomOrdersByChannel)
  const totalNights = Object.fromEntries(PLAN_NIGHT_FIELDS.map(key => [key,
    showNights ? buckets.reduce((sum, [, bucket]) => sum + bucket[key], 0) : null,
  ]))
  return {
    createdOrders: rows.length, createdByChannel, newOrdersInWindow, newByChannel,
    activeRoomOrders: roomsComplete ? activeRoomOrders : null,
    hourlyRoomOrders: roomsComplete ? hourlyRoomOrders : null,
    canceledRoomOrders: roomsComplete ? canceledRoomOrders : null,
    plannedTodayRoomOrders: showPlans ? plannedTodayRoomOrders : null,
    plannedFutureRoomOrders: showPlans ? plannedFutureRoomOrders : null,
    ...totalNights,
    roomOrdersByChannel: roomsComplete ? Object.fromEntries(buckets.map(([key, bucket]) => [key, {
      ...bucket, today: showPlans ? bucket.today : null, future: showPlans ? bucket.future : null,
      ...Object.fromEntries(PLAN_NIGHT_FIELDS.map(field => [field, showNights ? bucket[field] : null])),
    }])) : null,
  }
}

const arrivalBuckets = [
  { orderState: '1', nativeCheckoutState: '' },
  { orderState: '2', checkoutState: 'empty', nativeCheckoutState: '' },
  { orderState: '2', checkoutState: '1', nativeCheckoutState: '1' },
]

const arrivalRow = (group, scope, bucket) => {
  const header = Array.isArray(group) ? group[0] : null
  if (!plain(header) || String(header.orderState) !== bucket.orderState
    || String(header.checkoutState ?? '') !== bucket.nativeCheckoutState) fail('ARRIVAL_ROW_INVALID')
  assertStore(header, scope.store)
  checkMoment(header.checkinTime, scope.coverage.createdFrom, scope.coverage.createdThrough)
  return { key: scope.hash('inhouse-order', id(header.orderCode)), channel: channelFor(header, scope) }
}

const collectArrivals = async scope => {
  const keys = new Set()
  const byChannel = {}
  for (const bucket of arrivalBuckets) {
    const { nativeCheckoutState, ...filters } = bucket
    const rows = await scanPages({
      sendPage: page => fetchPage({ ...scope, kind: 'arrivals', body: {
        ...scope.store, ...filters, currentPage: page, pageSize: PAGE_SIZE, isVisibleRoomPrice: false,
        checkinTime: scope.coverage.createdFrom, checkinTimeEnd: scope.coverage.createdThrough,
      } }),
      rowsKey: 'objList', project: group => arrivalRow(group, scope, bucket),
    })
    for (const row of rows) {
      if (keys.has(row.key) || keys.size >= MAX_ROWS) fail('ARRIVAL_DUPLICATE_OR_LIMIT')
      keys.add(row.key)
      count(byChannel, row.channel)
    }
  }
  return { registeredRoomOrders: keys.size, byChannel }
}

const cancellationRow = (row, scope) => {
  if (!plain(row) || row.bizType !== '取消预订' || !Number.isSafeInteger(row.id) || row.id <= 0) {
    fail('CANCELLATION_ROW_INVALID')
  }
  assertStore(row, scope.store)
  const createdAt = checkMoment(row.createTime, scope.coverage.createdFrom, scope.coverage.createdThrough)
  return { key: scope.hash('cancellation-event', row.id), orderKey: scope.hash('reserve-order', id(row.orderCode)), createdAt }
}

const collectCancellations = async scope => {
  const rows = await scanPages({
    sendPage: page => fetchPage({ ...scope, kind: 'cancellations', body: [], query: {
      ...scope.store, logTable: 't_pms_booking_log', roomNumber: '', guestName: '',
      pageNum: page, pageSize: PAGE_SIZE, bizType: '取消预订',
      createTimeRange: `${scope.coverage.createdFrom}_${scope.coverage.createdThrough}`,
    } }),
    rowsKey: 'list', project: row => cancellationRow(row, scope),
  })
  const inWindow = rows.filter(row => row.createdAt >= scope.coverage.hourFrom)
  return {
    events: rows.length, affectedOrders: new Set(rows.map(row => row.orderKey)).size,
    eventsInWindow: inWindow.length, affectedOrdersInWindow: new Set(inWindow.map(row => row.orderKey)).size,
  }
}

export const collectGoldenSwanOrders = async ({ hotel, store, ticket, businessDate, secretKey, fetchImpl = fetch, now = new Date() }) => {
  if (!isGoldenSwanHotel(hotel) || !hotel.tenantId || !hotel.hotelId || !store
    || typeof store.hotelCode !== 'string' || typeof store.groupCode !== 'string'
    || !STORE_CODE.test(store.hotelCode) || !STORE_CODE.test(store.groupCode)) fail('STORE_SCOPE_INVALID')
  if (typeof secretKey !== 'string' || secretKey.length < 32) fail('KEY_REQUIRED')
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) fail('DATE_INVALID')
  const expectedStore = { hotelCode: store.hotelCode, groupCode: store.groupCode }
  const coverage = coverageFor(businessDate, now)
  const scope = {
    businessDate, coverage, fetchImpl, ticket: normalizeGoldenSwanTicket(ticket), store: expectedStore,
    deadline: AbortSignal.timeout(45_000),
    hash: (kind, raw) => createHmac('sha256', secretKey).update(JSON.stringify([
      'golden-swan-order-v1', hotel.tenantId, hotel.hotelId, store.groupCode, store.hotelCode, kind, raw,
    ])).digest('hex').slice(0, 32),
  }
  scope.channels = await channelDictionary(scope)
  const failures = {}
  const attempt = async (label, read) => {
    for (let retry = 0; retry < 2; retry += 1) {
      try { return await read(scope) } catch (error) {
        if (error?.message === 'GOLDEN_SWAN_ORDER_STORE_SCOPE_INVALID') throw error
        if (retry === 0 && !scope.deadline.aborted && ['GOLDEN_SWAN_ORDER_REQUEST_TEMPORARY',
          'GOLDEN_SWAN_ORDER_REQUEST_TIMEOUT', 'GOLDEN_SWAN_ORDER_PAGINATION_CHANGED'].includes(error?.message)) continue
        failures[label] = /^GOLDEN_SWAN_ORDER_[A-Z_]+$/u.test(error?.message ?? '')
          ? error.message : 'GOLDEN_SWAN_ORDER_RESPONSE_INVALID'
        return null
      }
    }
  }
  const [reservations, arrivals, cancellations] = await Promise.all([
    attempt('reservations', collectReservations), attempt('arrivals', collectArrivals), attempt('cancellations', collectCancellations),
  ])
  if (Object.values(failures).length === 3
    && Object.values(failures).every(code => code === 'GOLDEN_SWAN_ORDER_SESSION_EXPIRED')) fail('SESSION_EXPIRED')
  return {
    businessDate, observedAt: now.toISOString(), dateBasis: 'SHANGHAI_CALENDAR_DATE', coverage,
    reservations, arrivals, cancellations, failures,
  }
}
