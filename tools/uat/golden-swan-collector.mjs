import { createHash, randomUUID } from 'node:crypto'
import { finalizeLiveSnapshot, monitorFromSnapshot } from './live-report-collector.mjs'

export const GOLDEN_SWAN_VENDOR_KEY = 'OTHER:金天鹅'
export const GOLDEN_SWAN_REPORT_ORIGIN = 'https://g.tianehui.cn'
export const GOLDEN_SWAN_BUSINESS_DAY_PATH = '/r-jte/pms-biz/nightauditor/business-day'
export const GOLDEN_SWAN_REPORT_PATHS = Object.freeze({
  calendar: '/r-jte/pms-biz/forward/roomstate-calendar',
  dataReport: '/r-jte/pms-biz/data-report/data-report',
  realtime: '/r-jte/pms-biz/business-data/real-time-data',
})

const kindByPath = new Map(Object.entries(GOLDEN_SWAN_REPORT_PATHS).map(([kind, path]) => [path, kind]))
const storeCode = /^[A-Za-z0-9_-]{1,80}$/u
const maxBodyBytes = 8 * 1024 * 1024
const forecastDays = 15
const dateInShanghai = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Asia/Shanghai' })
const pad = value => String(value).padStart(2, '0')
const fail = code => { throw new Error(`GOLDEN_SWAN_${code}`) }
const plain = value => value && typeof value === 'object' && !Array.isArray(value)

export const isGoldenSwanHotel = hotel => hotel?.pmsSystemCode === 'OTHER'
  && typeof hotel.pmsSystemName === 'string' && hotel.pmsSystemName.normalize('NFKC').trim() === '金天鹅'

export const normalizeGoldenSwanTicket = value => {
  if (typeof value !== 'string' || /[\r\n\u0000]/u.test(value)) fail('SESSION_EXPIRED')
  const cookieHeader = /^Cookie:/iu.test(value.trim())
  const text = value.trim().replace(/^Cookie:\s*/iu, '')
  const values = text.split(';').map(part => part.trim()).filter(part => /^(?:__ticket|ticket)=/u.test(part))
  const ticket = values.length ? values[0].slice(values[0].indexOf('=') + 1) : text
  if ((cookieHeader && !values.length) || values.length > 1 || ticket.length < 8 || ticket.length > 4096
    || !/^[\x21-\x3A\x3C-\x7E]+$/u.test(ticket)) fail('SESSION_EXPIRED')
  return ticket
}

const day = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null
  const timestamp = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().startsWith(value) ? value : null
}

const plusDays = (value, count) => new Date(Date.parse(`${value}T00:00:00Z`) + count * 86_400_000)
  .toISOString().slice(0, 10)

const observedAtFor = value => {
  const shanghai = new Date(value.getTime() + 8 * 3_600_000)
  return `${shanghai.toISOString().slice(0, 10)}T${pad(shanghai.getUTCHours())}:${pad(shanghai.getUTCMinutes())}:${pad(shanghai.getUTCSeconds())}+08:00`
}

export const goldenSwanReportContract = source => {
  let url
  try { url = new URL(source?.endpointUrl) } catch { fail('REPORT_CONFIG_INVALID') }
  const kind = kindByPath.get(url.pathname)
  if (!kind || url.origin !== GOLDEN_SWAN_REPORT_ORIGIN || url.username || url.password || url.hash
    || (source.requestMethod && source.requestMethod !== 'GET')) fail('REPORT_CONFIG_INVALID')
  const allowed = kind === 'calendar'
    ? ['hotelCode', 'groupCode', 'startDate', 'endDate', 'isRoomTypeCount'] : ['hotelCode', 'groupCode']
  if ([...url.searchParams.keys()].some(key => !allowed.includes(key)
    || url.searchParams.getAll(key).length !== 1)) fail('REPORT_CONFIG_INVALID')
  const hotelCode = url.searchParams.get('hotelCode')
  const groupCode = url.searchParams.get('groupCode')
  if (Boolean(hotelCode) !== Boolean(groupCode)
    || (hotelCode && (!storeCode.test(hotelCode) || !storeCode.test(groupCode)))) fail('STORE_SCOPE_INVALID')
  let isRoomTypeCount = null
  if (kind === 'calendar') {
    isRoomTypeCount = url.searchParams.get('isRoomTypeCount')
    const start = url.searchParams.get('startDate')
    const end = url.searchParams.get('endDate')
    if (!['0', '1'].includes(isRoomTypeCount) || Boolean(start) !== Boolean(end)
      || (start && (!day(start) || !day(end) || start > end))) fail('REPORT_CONFIG_INVALID')
  }
  return { kind, endpoint: `${url.origin}${url.pathname}`, hotelCode, groupCode, isRoomTypeCount }
}

const reportContracts = sources => {
  const contracts = sources.filter(source => source.enabled).map(source => ({ source, ...goldenSwanReportContract(source) }))
  if (!contracts.length || new Set(contracts.map(item => item.source.sourceId)).size !== contracts.length) fail('REPORT_CONFIG_INVALID')
  return contracts
}

export const goldenSwanStoreFor = sources => {
  const contracts = reportContracts(sources)
  const scopes = contracts.filter(item => item.hotelCode)
  const [first] = scopes
  if (!first) fail('STORE_NOT_CONFIGURED')
  if (scopes.some(item => item.hotelCode !== first.hotelCode || item.groupCode !== first.groupCode)) fail('STORE_SCOPE_INVALID')
  return { hotelCode: first.hotelCode, groupCode: first.groupCode }
}

const number = (value, { minimum = 0, maximum = 1_000_000_000, integer = false } = {}) => {
  const numeric = typeof value === 'number' ? value
    : typeof value === 'string' && /^-?\d+(?:\.\d+)?$/u.test(value) ? Number(value) : NaN
  return Number.isFinite(numeric) && numeric >= minimum && numeric <= maximum
    && (!integer || Number.isSafeInteger(numeric)) ? numeric : null
}
const count = value => number(value, { integer: true, maximum: 100_000 })
const remaining = value => number(value, { integer: true, minimum: -100_000, maximum: 100_000 })
const rate = value => {
  const pct = number(value, { maximum: 200 })
  return pct === null ? null : pct / 100
}
// 金天鹅的实时经营表和远期房态用 moneyDecimal 将原值除以 100。
const minorMoney = value => {
  const minor = number(value, { maximum: 100_000_000_000, integer: true })
  return minor === null ? null : minor / 100
}
const basisPointRate = value => {
  const points = number(value, { maximum: 20_000, integer: true })
  return points === null ? null : points / 10_000
}
const coverage = object => {
  const values = Object.values(object)
  if (values.every(value => value === null)) fail('REPORT_DATA_INVALID')
  return values.includes(null) ? 'PARTIAL' : 'COMPLETE'
}

const realTime = data => {
  const summary = data?.summaryRow
  const financials = data?.roomTypeBusinessAllMap
  const roomCount = count(summary?.allRoomCount) || null
  const sold = count(summary?.allSoldRoomCount)
  const available = remaining(summary?.allCanResvNum)
  const values = {
    roomCount,
    soldRooms: roomCount !== null && sold > roomCount ? null : sold,
    availableRooms: roomCount !== null && available > roomCount ? null : available,
    roomFee: minorMoney(financials?.expectrtroomFeeReceive),
    adr: minorMoney(financials?.expectavgRoomFee),
    revPar: minorMoney(financials?.expectRevPAR),
    occupancyRate: basisPointRate(financials?.expectocc),
  }
  return { values, completeness: coverage(values) }
}

const dataReport = data => {
  const summary = data?.todayBaseData
  const financials = data?.expectData
  const values = {
    availableRooms: remaining(summary?.todayCanResvNum),
    soldRooms: count(summary?.soldRoomCount),
    // The report calls expectRevenueFee total revenue. It cannot supply room revenue.
    adr: number(financials?.expectavgRoomFee),
    revPar: number(financials?.expectRevPAR),
    occupancyRate: rate(financials?.expectOcc),
  }
  return { values, completeness: coverage(values) }
}

const calendarValue = (row, key, index) => Array.isArray(row[key]) && row[key].length === row.date.length
  ? row[key][index] : null

const calendarRows = (list, grouped, today) => {
  if (!Array.isArray(list) || !list.length || list.length > 200) fail('REPORT_DATA_INVALID')
  const totals = grouped ? list.filter(row => String(row?.roomTypeCode) === '0') : []
  if (grouped && totals.length !== 1) fail('REPORT_DATA_INVALID')
  const total = totals[0]
  if (grouped && (!Array.isArray(total.date) || !total.date.length || total.date.length > forecastDays)) fail('REPORT_DATA_INVALID')
  const dated = grouped ? total.date.map((date, index) => ({
    date,
    canBookNum: calendarValue(total, 'canBookNum', index), canResvRate: calendarValue(total, 'canResvRate', index),
    expectrtroomFeeReceive: calendarValue(total, 'expectrtroomFeeReceive', index),
    expectavgRoomFee: calendarValue(total, 'expectavgRoomFee', index), expectRevPAR: calendarValue(total, 'expectRevPAR', index),
    canVendibility: calendarValue(total, 'canVendibility', index),
    lockroomNums: calendarValue(total, 'lockroomNums', index),
  })) : list
  const daily = new Map()
  for (const row of dated) {
    const stayDate = day(row?.date)
    if (!stayDate || daily.has(stayDate) || stayDate < today || stayDate > plusDays(today, forecastDays - 1)) fail('REPORT_DATA_INVALID')
    const values = {
      availableRooms: remaining(row.canBookNum), occupancyRate: basisPointRate(row.canResvRate),
      roomFee: minorMoney(row.expectrtroomFeeReceive), adr: minorMoney(row.expectavgRoomFee), revPar: minorMoney(row.expectRevPAR),
    }
    coverage(values)
    const roomCount = count(total?.roomNums) || null
    const nativeCapacity = count(row.canVendibility)
    const sellableCapacity = nativeCapacity !== null && (roomCount === null || nativeCapacity <= roomCount)
      ? nativeCapacity : null
    const lockedRooms = count(row.lockroomNums)
    const projected = sellableCapacity === null || values.availableRooms === null || lockedRooms === null
      ? null : sellableCapacity - values.availableRooms - lockedRooms
    const occupiedRooms = projected !== null && projected >= 0 ? projected : null
    daily.set(stayDate, { ...values, roomCount, sellableCapacity, lockedRooms, occupiedRooms, soldRooms: occupiedRooms, stayDate })
  }
  if (!daily.has(today)) fail('REPORT_DATA_INVALID')
  return { daily, total }
}

const calendarInventory = (list, total, today, hotel) => {
  if (!total) return []
  const keyed = new Map()
  for (const row of list) {
    const rawCode = String(row?.roomTypeCode ?? '')
    if (rawCode === '0') continue
    const displayName = typeof row?.roomTypeName === 'string' ? row.roomTypeName.trim() : ''
    const index = Array.isArray(row.date) ? row.date.indexOf(today) : -1
    const physicalRoomCount = count(row.roomNums)
    const primaryAvailableRooms = index < 0 ? null : remaining(calendarValue(row, 'canBookNum', index))
    if (!storeCode.test(rawCode) || keyed.has(rawCode) || !displayName || displayName.length > 80
      || /[\u0000-\u001f\u007f]/u.test(displayName) || index < 0 || physicalRoomCount === null
      || primaryAvailableRooms === null || primaryAvailableRooms > physicalRoomCount) return []
    const code = createHash('sha256').update(`${hotel.tenantId}:${hotel.hotelId}:${rawCode}`).digest('hex').slice(0, 16)
    keyed.set(rawCode, {
      inventoryPoolId: `PMS-${code}`, physicalRoomTypeCode: `PMS-${code}`, displayName,
      physicalRoomCount, primaryAvailableRooms,
    })
  }
  const rooms = [...keyed.values()]
  return rooms.reduce((sum, row) => sum + row.physicalRoomCount, 0) === count(total.roomNums)
    ? rooms : []
}

const calendar = (data, contract, today, hotel) => {
  const { daily, total } = calendarRows(data?.list, contract.isRoomTypeCount === '1', today)
  const inventory = calendarInventory(data.list, total, today, hotel)
  const completeness = daily.size === forecastDays && [...daily.values()].every(row => row.availableRooms !== null
    && row.occupancyRate !== null && (!total || row.occupiedRooms !== null))
    && (!total || inventory.length) ? 'COMPLETE' : 'PARTIAL'
  const roomInventoryByDate = [...daily.keys()].filter(date => date > today).flatMap(stayDate =>
    calendarInventory(data.list, total, stayDate, hotel).map(row => ({ stayDate, ...row })))
  return { values: daily.get(today), daily, inventory, completeness, roomInventoryByDate }
}

const requestUrl = (contract, store, today) => {
  const url = new URL(contract.endpoint)
  url.searchParams.set('hotelCode', store.hotelCode)
  url.searchParams.set('groupCode', store.groupCode)
  if (contract.kind === 'calendar') {
    url.searchParams.set('startDate', today)
    url.searchParams.set('endDate', plusDays(today, forecastDays - 1))
    url.searchParams.set('isRoomTypeCount', contract.isRoomTypeCount)
  }
  return url
}

const boundedBody = async response => {
  if (!response.body) fail('REPORT_DATA_INVALID')
  const reader = response.body.getReader()
  const chunks = []
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBodyBytes) {
        await reader.cancel()
        fail('REPORT_RESPONSE_TOO_LARGE')
      }
      chunks.push(Buffer.from(value))
    }
  } finally { reader.releaseLock() }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { fail('REPORT_DATA_INVALID') }
}

const readNativeOnce = async ({ url, store, ticket, fetchImpl, scalar = false }) => {
  const signal = AbortSignal.timeout(15_000)
  try {
    const response = await fetchImpl(url, {
      method: 'GET', redirect: 'manual', signal,
      headers: { Accept: 'application/json', ticket, hotelCode: store.hotelCode },
    })
    if (response.status === 401 || (response.status >= 300 && response.status < 400)) fail('SESSION_EXPIRED')
    if (response.status === 408 || response.status === 429 || response.status >= 500) fail('REPORT_REQUEST_TEMPORARY')
    if (!response.ok) fail('REPORT_HTTP_ERROR')
    const root = await boundedBody(response)
    if (['-800', '-801'].includes(String(root?.code))) fail('SESSION_EXPIRED')
    if (![0, '0'].includes(root?.code) || !(scalar ? typeof root?.data === 'string' : plain(root?.data))) {
      fail('REPORT_DATA_INVALID')
    }
    for (const value of scalar ? [root] : [root, root.data]) {
      if ((value.hotelCode != null && String(value.hotelCode) !== store.hotelCode)
        || (value.groupCode != null && String(value.groupCode) !== store.groupCode)) fail('STORE_SCOPE_INVALID')
    }
    return root.data
  } catch (error) {
    if (signal.aborted) fail('REPORT_REQUEST_TIMEOUT')
    if (/^GOLDEN_SWAN_[A-Z_]+$/u.test(error?.message ?? '')) throw error
    fail('REPORT_REQUEST_FAILED')
  }
}

const readNative = async options => {
  for (let retry = 0; retry < 2; retry += 1) {
    try { return await readNativeOnce(options) } catch (error) {
      if (retry === 0 && ['GOLDEN_SWAN_REPORT_REQUEST_TEMPORARY', 'GOLDEN_SWAN_REPORT_REQUEST_TIMEOUT',
        'GOLDEN_SWAN_REPORT_REQUEST_FAILED'].includes(error?.message)) continue
      throw error
    }
  }
}

const readBusinessDate = async ({ store, ticket, fetchImpl }) => {
  const url = new URL(GOLDEN_SWAN_BUSINESS_DAY_PATH, GOLDEN_SWAN_REPORT_ORIGIN)
  url.searchParams.set('hotelCode', store.hotelCode)
  url.searchParams.set('groupCode', store.groupCode)
  try {
    return day(await readNative({ url, store, ticket, fetchImpl, scalar: true }))
  } catch (error) {
    if (error.message === 'GOLDEN_SWAN_STORE_SCOPE_INVALID' || error.message === 'GOLDEN_SWAN_SESSION_EXPIRED') throw error
    return null
  }
}

export const collectGoldenSwanReports = async ({ hotel, sources, ticket, store, now = new Date(), fetchImpl = fetch,
  collectOrderSummary = null, previousSnapshots = [] }) => {
  if (!isGoldenSwanHotel(hotel) || !hotel.tenantId || !hotel.hotelId
    || !storeCode.test(store?.hotelCode ?? '') || !storeCode.test(store?.groupCode ?? '')) fail('STORE_SCOPE_INVALID')
  const nativeTicket = normalizeGoldenSwanTicket(ticket)
  const contracts = reportContracts(sources)
  if (contracts.some(item => item.hotelCode && (item.hotelCode !== store.hotelCode
    || item.groupCode !== store.groupCode))) fail('STORE_SCOPE_INVALID')
  const nativeContext = { store, ticket: nativeTicket, fetchImpl }
  const dateBefore = await readBusinessDate(nativeContext)
  const businessDate = dateBefore ?? dateInShanghai.format(now)
  const requests = new Map()
  const reports = await Promise.all(contracts.map(async contract => {
    const url = requestUrl(contract, store, businessDate)
    if (!requests.has(url.href)) requests.set(url.href, readNative({ url, ...nativeContext }))
    try {
      const data = await requests.get(url.href)
      const parsed = contract.kind === 'calendar' ? calendar(data, contract, businessDate, hotel)
        : contract.kind === 'dataReport' ? dataReport(data) : realTime(data)
      return { ...contract, ...parsed, errorCode: null }
    } catch (error) {
      if (error?.message === 'GOLDEN_SWAN_STORE_SCOPE_INVALID') throw error
      const errorCode = /^GOLDEN_SWAN_[A-Z_]+$/u.test(error?.message ?? '')
        ? error.message : 'GOLDEN_SWAN_REPORT_DATA_INVALID'
      return { ...contract, completeness: 'UNAVAILABLE', errorCode }
    }
  }))
  const usable = reports.filter(report => report.values)
  if (!usable.length) {
    if (reports.some(report => report.errorCode === 'GOLDEN_SWAN_SESSION_EXPIRED')) fail('SESSION_EXPIRED')
    fail('REPORTS_UNAVAILABLE')
  }
  const nativeOrders = dateBefore && collectOrderSummary
    ? await collectOrderSummary({ businessDate, now }) : null
  if (nativeOrders && (nativeOrders.businessDate !== businessDate
    || nativeOrders.dateBasis !== 'SHANGHAI_CALENDAR_DATE')) fail('ORDER_DATE_INVALID')
  const dateAfter = await readBusinessDate(nativeContext)
  if (dateBefore && dateAfter && dateBefore !== dateAfter) fail('BUSINESS_DATE_CHANGED')
  if (Boolean(dateBefore) !== Boolean(dateAfter)) fail('BUSINESS_DATE_UNAVAILABLE')
  const businessDateSource = dateBefore ? 'GOLDEN_SWAN_NATIVE_API' : null
  const realtime = usable.find(report => report.kind === 'realtime')
  const report = usable.find(item => item.kind === 'dataReport')
  const groupedCalendar = usable.find(item => item.kind === 'calendar' && item.isRoomTypeCount === '1')
  const forecast = groupedCalendar ?? usable.find(item => item.kind === 'calendar')
  const overviewSources = dateBefore ? [realtime, report, forecast] : [realtime ?? report ?? forecast]
  const overview = {
    ...Object.fromEntries(
      ['roomFee', 'adr', 'revPar', 'soldRooms', 'availableRooms', 'roomCount', 'occupancyRate'].map(key => [
        key, overviewSources.find(source => source?.values[key] != null)?.values[key] ?? null,
      ]),
    ),
    roomNights: null,
  }
  const observedAt = observedAtFor(now)
  const forecastScopeSignature = createHash('sha256').update(JSON.stringify([
    hotel.tenantId, hotel.hotelId, store.groupCode, store.hotelCode,
  ])).digest('hex')
  const collectionRunId = randomUUID()
  const verifiedCounts = (value, fields) => Boolean(value && fields.every(key => Number.isSafeInteger(value[key])
    && value[key] >= 0 && value[key] <= 1_000_000))
  const orderCoverage = {
    reservations: verifiedCounts(nativeOrders?.reservations, ['createdOrders', 'activeRoomOrders', 'canceledRoomOrders',
      'plannedTodayRoomOrders', 'plannedFutureRoomOrders', 'plannedRoomNights', 'todayPlannedRoomNights',
      'futurePlannedRoomNights', 'newPlannedRoomNightsInWindow', 'newOrdersInWindow'])
      && Boolean(nativeOrders.reservations.roomOrdersByChannel),
    arrivals: verifiedCounts(nativeOrders?.arrivals, ['registeredRoomOrders']),
    cancellations: verifiedCounts(nativeOrders?.cancellations, ['events', 'affectedOrders', 'eventsInWindow', 'affectedOrdersInWindow']),
  }
  const orderSources = nativeOrders ? ['reservations', 'arrivals', 'cancellations'].map(kind => ({
    sourceId: `native-${createHash('sha256').update(`${hotel.tenantId}:${hotel.hotelId}:golden-swan:${kind}`).digest('hex').slice(0, 32)}`,
    sourceCode: `GOLDEN_SWAN_NATIVE_${kind.toUpperCase()}`, reportType: 'ORDER_DETAIL',
    observedAt, ingestedAt: observedAt,
    completeness: orderCoverage[kind] ? 'COMPLETE' : nativeOrders[kind] ? 'PARTIAL' : 'UNAVAILABLE',
    errorCode: nativeOrders.failures?.[kind] ?? (orderCoverage[kind] ? null : 'GOLDEN_SWAN_ORDER_COUNTS_UNVERIFIED'),
  })) : []
  const complete = Boolean(dateBefore && Object.values(orderCoverage).every(Boolean)
    && realtime?.completeness === 'COMPLETE'
    && ['roomFee', 'adr', 'revPar', 'soldRooms', 'availableRooms', 'roomCount', 'occupancyRate']
      .every(key => overview[key] !== null)
    && groupedCalendar?.daily.size === forecastDays
    && overview.roomCount === groupedCalendar.values.roomCount
    && [...groupedCalendar.daily.values()].every(row => row.roomCount > 0 && row.availableRooms !== null
      && row.sellableCapacity !== null && row.occupiedRooms !== null && row.occupancyRate !== null)
    && reports.every(item => item.completeness === 'COMPLETE'))
  const baseSnapshot = {
    schemaVersion: 1, sourceSystem: 'OTHER', vendorKey: GOLDEN_SWAN_VENDOR_KEY,
    tenantId: hotel.tenantId, hotelId: hotel.hotelId, collectionRunId, businessDate,
    businessDateBasis: dateBefore ? 'PMS_CONFIRMED' : 'CALENDAR_FALLBACK', businessDateSource, observedAt,
    completeness: complete ? 'COMPLETE' : 'PARTIAL', overview, nativeOrders,
    forecastOverview: forecast?.values ?? null,
    forecastBasis: forecast ? `GOLDEN_SWAN_CALENDAR_${forecast.isRoomTypeCount}_NET_OCCUPIED_V2` : null,
    forecastScopeSignature,
    sources: [...reports.map(({ source, kind, completeness, errorCode }) => ({
      sourceId: source.sourceId, sourceCode: `GOLDEN_SWAN_${kind.toUpperCase()}_${source.sourceId.slice(0, 8)}`,
      reportType: source.reportType, observedAt, ingestedAt: observedAt, completeness, errorCode,
    })), ...orderSources],
    orders: [], dailyOrderSummary: null, physicalInventory: groupedCalendar?.inventory ?? [], roomForecast: [],
    roomInventoryByDate: groupedCalendar?.roomInventoryByDate ?? [],
    futureDaily: forecast ? [...forecast.daily.values()].filter(row => row.stayDate > businessDate)
      .sort((a, b) => a.stayDate.localeCompare(b.stayDate)) : [],
    hourlyDelta: {
      basis: 'BASELINE_PENDING', aggregationWindow: null, intervalStartAt: null,
      intervalEndAt: observedAt, totals: null, byChannel: null, metricDelta: null,
    },
  }
  const comparable = previousSnapshots.filter(previous => previous.vendorKey === GOLDEN_SWAN_VENDOR_KEY
    && previous.tenantId === hotel.tenantId && previous.hotelId === hotel.hotelId
    && previous.businessDateBasis === 'PMS_CONFIRMED' && dateBefore
    && previous.forecastOverview && forecast
    && previous.forecastScopeSignature === forecastScopeSignature
    && previous.forecastBasis === baseSnapshot.forecastBasis)
  const finalized = finalizeLiveSnapshot({ snapshot: baseSnapshot, previousSnapshots: comparable, now })
  const snapshot = { ...finalized, hourlyDelta: baseSnapshot.hourlyDelta }
  return {
    run: {
      runId: collectionRunId, status: complete ? 'SUCCEEDED' : 'PARTIAL', requestedAt: observedAt, completedAt: observedAt,
      businessDate, businessDateSource, sourceCount: snapshot.sources.length,
      successfulSourceCount: snapshot.sources.filter(item => item.completeness === 'COMPLETE').length,
      outboundDeliveryAttempted: false,
    },
    snapshot, monitor: monitorFromSnapshot(snapshot, hotel),
  }
}

export function goldenSwanRepairCollection({ sources, snapshot, run }) {
  const slots = sources.filter(source => source.enabled).map(source => {
    const contract = goldenSwanReportContract(source)
    return { label: contract.kind === 'calendar' ? '房态报表' : contract.kind === 'realtime' ? '实时经营' : '经营报表',
      matches: row => row.sourceId === source.sourceId && row.reportType === source.reportType
        && row.sourceCode === 'GOLDEN_SWAN_' + contract.kind.toUpperCase() + '_' + source.sourceId.slice(0, 8) }
  })
  for (const [kind, label] of [['RESERVATIONS', '预订单统计'], ['ARRIVALS', '入住登记'], ['CANCELLATIONS', '取消记录']]) {
    slots.push({ label, matches: row => row.sourceCode === 'GOLDEN_SWAN_NATIVE_' + kind && row.reportType === 'ORDER_DETAIL' })
  }
  const rows = snapshot?.sources ?? []
  const checked = slots.map(slot => {
    const matches = rows.filter(slot.matches)
    return { label: slot.label, complete: matches.length === 1 && matches[0].completeness === 'COMPLETE' && !matches[0].errorCode }
  })
  const confirmed = snapshot?.vendorKey === GOLDEN_SWAN_VENDOR_KEY && snapshot.businessDateBasis === 'PMS_CONFIRMED'
  const sameRun = typeof snapshot?.collectionRunId === 'string' && snapshot.collectionRunId === run?.runId
    && snapshot.businessDate === run?.businessDate
  const complete = confirmed && sameRun && snapshot.completeness === 'COMPLETE' && run?.status === 'SUCCEEDED' && checked.every(slot => slot.complete)
  return { status: complete ? 'SUCCEEDED' : 'PARTIAL', sourceCount: slots.length,
    successfulSourceCount: checked.filter(slot => slot.complete).length,
    missingSources: [...new Set([...checked.filter(slot => !slot.complete).map(slot => slot.label), ...(!confirmed ? ['营业日核验'] : []), ...(!sameRun ? ['本轮数据核验'] : []),
      ...(!complete && confirmed && sameRun && checked.every(slot => slot.complete) ? ['经营数据一致性核验'] : [])])] }
}
