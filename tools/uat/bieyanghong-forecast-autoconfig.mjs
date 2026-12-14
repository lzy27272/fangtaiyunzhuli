import { createHash } from 'node:crypto'
import { collectLiveReports } from './live-report-collector.mjs'

export const BIEYANGHONG_FORECAST_ENDPOINT = 'https://pms.meituan.com/hotelpms/api/v2/report/roomState/batchSearchBaseRoomForcasting'
export const BIEYANGHONG_ROOM_CATALOG_ENDPOINT = 'https://pms.meituan.com/hotelpms/api/v1/property/roomType/search'
const FORECAST_SOURCE_ID = '94c0b6ee-2ee4-421f-a9e8-d1fa38a352a9'
// Creation, switching PMS and checking a previously-created store must use the same definitions.
export const defaultBieyanghongReportSources = ({ forecastEnabled = true } = {}) => [
  {
    sourceId: '34000000-0000-4000-8000-000000000001',
    displayName: '订单明细报表 jd01',
    endpointUrl: 'https://pms.meituan.com/hotelpms/api/v1/report/jd01',
    reportType: 'ORDER_DETAIL',
    calculationRole: 'PRIMARY_CALCULATION',
    pollIntervalMinutes: 60,
    credentialAlias: 'REPORT_READER_ORDERS',
    requestPayloadJson: '',
    cookieConfigured: false,
    cookieUpdatedAt: null,
    enabled: true,
    validationStatus: 'FORMAT_VALID',
    rowVersion: 1,
  },
  {
    sourceId: '34000000-0000-4000-8000-000000000002',
    displayName: '实体房型库存报表',
    endpointUrl:
      'https://pms.meituan.com/hotelpms/api/v1/report/lion/manager/workbench/room',
    reportType: 'PHYSICAL_INVENTORY',
    calculationRole: 'PRIMARY_CALCULATION',
    pollIntervalMinutes: 60,
    credentialAlias: 'REPORT_READER_INVENTORY',
    requestPayloadJson: '',
    cookieConfigured: false,
    cookieUpdatedAt: null,
    enabled: true,
    validationStatus: 'FORMAT_VALID',
    rowVersion: 1,
  },
  {
    sourceId: '27f5ead0-11a3-4131-87ce-7ba9d7ff0ce0',
    displayName: '经营概览（房费/ADR/RevPAR）',
    endpointUrl:
      'https://pms.meituan.com/hotelpms/api/v1/report/home/workbench/businessOverview',
    reportType: 'CUSTOM_REPORT',
    calculationRole: 'AUXILIARY_CALCULATION',
    pollIntervalMinutes: 60,
    credentialAlias: '',
    requestPayloadJson: '',
    cookieConfigured: false,
    cookieUpdatedAt: null,
    enabled: true,
    validationStatus: 'FORMAT_VALID',
    rowVersion: 1,
  },
  {
    sourceId: FORECAST_SOURCE_ID,
    displayName: '房态预测表（分房型可售）',
    endpointUrl: BIEYANGHONG_FORECAST_ENDPOINT,
    reportType: 'PHYSICAL_INVENTORY',
    calculationRole: 'PRIMARY_CALCULATION',
    pollIntervalMinutes: 60,
    credentialAlias: '',
    requestPayloadJson: '',
    cookieConfigured: false,
    cookieUpdatedAt: null,
    enabled: forecastEnabled,
    validationStatus: 'FORMAT_VALID',
    rowVersion: 1,
  },
]

const fail = code => { throw new Error(`PMS_FORECAST_SETUP_${code}`) }
const safeName = value => typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= 80
  && !/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u.test(value)
const numberValue = value => typeof value === 'number' && Number.isFinite(value) ? value
  : typeof value === 'string' && /^-?\d+(?:\.\d+)?$/u.test(value) && Number.isFinite(Number(value)) ? Number(value) : null
const day = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?: 00:00:00)?$/u.test(value)) return null
  const date = value.slice(0, 10)
  const parsed = new Date(`${date}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null
}
const addDays = (value, count) => new Date(new Date(`${value}T00:00:00Z`).getTime() + count * 86_400_000).toISOString().slice(0, 10)

const preset = defaultBieyanghongReportSources({ forecastEnabled: false })
const definitionFields = ['sourceId', 'displayName', 'endpointUrl', 'reportType', 'calculationRole',
  'pollIntervalMinutes', 'credentialAlias']
const standardSources = (hotel, sources) => hotel?.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
  && Array.isArray(sources) && sources.length === preset.length && preset.every(expected =>
    sources.some(source => definitionFields.every(field => source?.[field] === expected[field])
      && Number.isSafeInteger(source.rowVersion) && source.rowVersion > 0
      && (source.sourceId === FORECAST_SOURCE_ID || source.requestPayloadJson === '')))

// A change of manufacturer isn't proof of an untouched preset. Only v1 of the exact blank
// preset may be completed unattended. An edited blank preset requires an administrator.
export const bieyanghongForecastSetupCandidate = (hotel, sources, { confirmed = false } = {}) => {
  if (!hotel?.collectionEnabled || !standardSources(hotel, sources)
    || sources.some(source => source.enabled !== (source.sourceId !== FORECAST_SOURCE_ID)
      || source.requestPayloadJson !== '' || (!confirmed && source.rowVersion !== 1))) return null
  return sources.find(source => source.sourceId === FORECAST_SOURCE_ID)
}

// Ignore transient UI fields (cookieConfigured, cookieUpdatedAt) that disappear after restoring sources.
export const bieyanghongForecastSignature = (hotel, sources) => createHash('sha256')
  .update(JSON.stringify([hotel.tenantId, hotel.hotelId, hotel.pmsChangedAt,
    sources.map(source => [...definitionFields.map(field => source[field]), source.enabled,
      source.requestPayloadJson, source.rowVersion])])).digest('hex')

export const bieyanghongReportProgress = (hotel, sources, snapshot) => {
  if (!standardSources(hotel, sources) || snapshot?.tenantId !== hotel.tenantId || snapshot?.hotelId !== hotel.hotelId
    || snapshot?.sourceSystem !== hotel.pmsSystemCode || snapshot.businessDateBasis !== 'PMS_CONFIRMED'
    || !Array.isArray(snapshot.sources) || !snapshot.sources.length || !Number.isFinite(Date.parse(snapshot.observedAt))
    || (hotel.pmsChangedAt && !(Date.parse(snapshot.observedAt) >= Date.parse(hotel.pmsChangedAt)))
    || (snapshot.forecastSourcesSignature && snapshot.forecastSourcesSignature !== bieyanghongForecastSignature(hotel, sources))) return null
  const enabled = sources.filter(source => source.enabled)
  if (enabled.length !== snapshot.sources.length || enabled.some(source => !snapshot.sources.some(row =>
    row.sourceId === source.sourceId && row.reportType === source.reportType))) return null
  const successfulSourceIds = snapshot.sources.filter(row => row.completeness === 'COMPLETE' && !row.errorCode)
    .map(row => row.sourceId)
  return { sourceCount: preset.length, successfulSourceCount: successfulSourceIds.length, successfulSourceIds }
}

export const bieyanghongForecastSetupView = ({ hotel, sources, snapshot, authorized, roomForecastConfigured }) => {
  const progress = bieyanghongReportProgress(hotel, sources, snapshot)
  const view = (status, canVerify = false, reasonCode = null) => ({
    status, canVerify, reasonCode, sourcesSignature: bieyanghongForecastSignature(hotel, sources),
    sourceCount: sources.length, successfulSourceCount: progress?.successfulSourceCount ?? null,
    successfulSourceIds: progress?.successfulSourceIds ?? [],
  })
  if (!hotel.collectionEnabled) return view('PAUSED')
  if (!standardSources(hotel, sources)) return view('CUSTOM')
  if (sources.some(source => !source.enabled && (source.sourceId !== FORECAST_SOURCE_ID || source.requestPayloadJson))) {
    return view('PAUSED')
  }
  if (!authorized) return view('AUTH_REQUIRED', false, 'PMS_FORECAST_SETUP_BINDING_NOT_READY')
  if (roomForecastConfigured) return view('CONFIGURED')
  if (!bieyanghongForecastSetupCandidate(hotel, sources, { confirmed: true })) {
    return view('CUSTOM')
  }
  if (progress && snapshot.forecastSetup?.status === 'NOT_READY') {
    return view('NOT_READY', true, safeBieyanghongForecastSetupError({ message: snapshot.forecastSetup.reasonCode }))
  }
  return view(bieyanghongForecastSetupCandidate(hotel, sources) ? 'PENDING' : 'CONFIRMATION_REQUIRED', true)
}

const cookieValue = (cookie, key) => {
  if (typeof cookie !== 'string' || Buffer.byteLength(cookie, 'utf8') > 16 * 1024 || /[\r\n\u0000]/u.test(cookie)) fail('COOKIE_SCOPE_INVALID')
  const values = cookie.split(';').map(part => part.trim()).filter(part => part.startsWith(`${key}=`)).map(part => part.slice(key.length + 1).trim())
  if (!values.length || values.some(value => !value) || new Set(values).size !== 1) fail('COOKIE_SCOPE_INVALID')
  return values[0]
}
const readCatalogJson = async response => {
  if (!response.ok || !response.body) fail('CATALOG_UNAVAILABLE')
  const reader = response.body.getReader()
  const chunks = []
  let length = 0
  try {
    while (true) {
      const item = await reader.read()
      if (item.done) break
      length += item.value.byteLength
      if (length > 2 * 1024 * 1024) { await reader.cancel(); fail('CATALOG_TOO_LARGE') }
      chunks.push(Buffer.from(item.value))
    }
  } finally { reader.releaseLock() }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { fail('CATALOG_INVALID') }
}

export const parseBieyanghongRoomCatalog = root => {
  const list = root?.data?.list
  const page = root?.data?.pageInfo
  if (root?.code !== 10000 || !Array.isArray(list) || !page || !Number.isInteger(page.totalCount)
    || page.totalCount < 1 || page.totalCount > 100 || page.totalCount !== list.length
    || page.currentPageNum !== 1 || page.totalPageCount !== 1
    || !Number.isInteger(page.pageSize) || page.pageSize < list.length || page.pageSize > 100) fail('CATALOG_INCOMPLETE')
  const codes = new Set(), names = new Set()
  const catalog = list.map(row => {
    // row.id is a database identifier. Only the observed business code
    // roomTypeId is accepted by this vendor's forecasting endpoint.
    if (!row || row.isActive !== true || typeof row.roomTypeId !== 'string'
      || !/^[A-Za-z0-9_-]{1,40}$/u.test(row.roomTypeId) || !safeName(row.roomTypeName)
      || !Number.isSafeInteger(row.roomCount) || row.roomCount < 0
      || codes.has(row.roomTypeId) || names.has(row.roomTypeName)) fail('CATALOG_INVALID')
    codes.add(row.roomTypeId); names.add(row.roomTypeName)
    return { id: row.roomTypeId, roomTypeName: row.roomTypeName, roomCount: row.roomCount }
  })
  const totalRoomCount = catalog.reduce((sum, row) => sum + row.roomCount, 0)
  if (!Number.isSafeInteger(totalRoomCount) || totalRoomCount < 1) fail('CATALOG_INVALID')
  return catalog
}

export const validateBieyanghongForecastShadow = ({ catalog, fullCatalog = catalog, result, forecastRoot, physicalRoot, sourceCount }) => {
  const date = day(result?.snapshot?.businessDate)
  if (!date || result?.run?.status !== 'SUCCEEDED' || result.run.sourceCount !== sourceCount
    || result.run.successfulSourceCount !== sourceCount || result.snapshot.completeness !== 'COMPLETE') fail('SHADOW_INCOMPLETE')
  const physical = Array.isArray(physicalRoot?.data) ? physicalRoot.data : physicalRoot?.data?.dataList
  if (!Array.isArray(physical) || physical.length < catalog.length || physical.length > fullCatalog.length) fail('CATALOG_INVENTORY_MISMATCH')
  const physicalNames = new Set()
  for (const row of physical) {
    const matching = fullCatalog.find(room => room.roomTypeName === row?.roomName)
    if (!matching || physicalNames.has(row.roomName) || numberValue(row.roomNum) !== matching.roomCount) fail('CATALOG_INVENTORY_MISMATCH')
    physicalNames.add(row.roomName)
  }
  if (catalog.some(room => !physicalNames.has(room.roomTypeName))) fail('CATALOG_INVENTORY_MISMATCH')
  if (!Array.isArray(forecastRoot?.data) || forecastRoot.data.length > catalog.length + 1) fail('FORECAST_INCOMPLETE')
  const rows = forecastRoot.data.filter(row => row?.isAggregation !== true)
  if (rows.length !== catalog.length) fail('FORECAST_INCOMPLETE')
  const names = new Set(), totalsByDay = new Map()
  let completeDates = null
  for (const row of rows) {
    const matching = catalog.find(room => room.roomTypeName === row?.roomTypeName)
    if (!matching || names.has(row.roomTypeName) || numberValue(row.totalCount) !== matching.roomCount
      || (row.roomTypeId !== undefined && row.roomTypeId !== matching.id)
      || !Array.isArray(row.details) || row.details.length < 15 || row.details.length > 30) fail('FORECAST_INCOMPLETE')
    names.add(row.roomTypeName)
    const dates = new Set()
    for (const detail of row.details) {
      const stayDate = day(detail?.date)
      const available = numberValue(detail?.availableCount), occupied = numberValue(detail?.occupationCount)
      const orders = numberValue(detail?.orderCount), checkins = numberValue(detail?.checkinCount)
      const fee = numberValue(detail?.roomRent)
      if (!stayDate || stayDate < date || stayDate > addDays(date, 29) || dates.has(stayDate)
        || !Number.isSafeInteger(available) || !Number.isSafeInteger(occupied) || occupied < 0
        || !Number.isSafeInteger(orders) || orders < 0 || !Number.isSafeInteger(checkins) || checkins < 0 || fee === null) fail('FORECAST_INCOMPLETE')
      dates.add(stayDate)
      const total = totalsByDay.get(stayDate) ?? { availableRooms: 0, soldRooms: 0, orderRooms: 0, checkinRooms: 0, roomFee: 0 }
      total.availableRooms += available; total.soldRooms += occupied; total.orderRooms += orders
      total.checkinRooms += checkins; total.roomFee += fee
      if (![total.availableRooms, total.soldRooms, total.orderRooms, total.checkinRooms].every(Number.isSafeInteger)
        || !Number.isFinite(total.roomFee)) fail('FORECAST_INCOMPLETE')
      totalsByDay.set(stayDate, total)
    }
    for (let index = 0; index <= 14; index += 1) if (!dates.has(addDays(date, index))) fail('FORECAST_INCOMPLETE')
    if (completeDates && (dates.size !== completeDates.size || [...dates].some(value => !completeDates.has(value)))) fail('FORECAST_INCOMPLETE')
    completeDates ??= dates
  }
  const snapshotRooms = result.snapshot.roomForecast
  if (!Array.isArray(snapshotRooms) || snapshotRooms.length !== catalog.length
    || catalog.some(room => snapshotRooms.filter(row => row.displayName === room.roomTypeName
      && row.physicalRoomCount === room.roomCount).length !== 1)) fail('SHADOW_INCOMPLETE')
  const future = result.snapshot.futureDaily
  for (const stayDate of [...completeDates].filter(value => value > date)) {
    const matches = Array.isArray(future) ? future.filter(row => row.stayDate === stayDate) : []
    const expected = totalsByDay.get(stayDate)
    if (matches.length !== 1 || matches[0].availableRooms !== expected.availableRooms
      || matches[0].soldRooms !== expected.soldRooms || matches[0].orderRooms !== expected.orderRooms
      || matches[0].checkinRooms !== expected.checkinRooms || numberValue(matches[0].roomFee) === null
      || Math.abs(matches[0].roomFee - expected.roomFee) > 0.011) fail('SHADOW_INCOMPLETE')
  }
  return { roomTypeCount: catalog.length, physicalRoomCount: catalog.reduce((sum, row) => sum + row.roomCount, 0), verifiedFutureDays: 14 }
}

export const prepareBieyanghongForecastSources = async ({ hotel, sources, cookiesBySourceId, expectedHotelId, confirmed = false,
  reportDate, secretKey, legacySecretKey = null, fetchImpl = fetch, collectImpl = collectLiveReports }) => {
  const candidate = bieyanghongForecastSetupCandidate(hotel, sources, { confirmed })
  if (!candidate || !/^[1-9][0-9]{0,63}$/u.test(expectedHotelId ?? '')) fail('NOT_ELIGIBLE')
  for (const source of sources) {
    if (cookieValue(cookiesBySourceId[source.sourceId], 'hotelpms_login_hotel_id') !== expectedHotelId) fail('COOKIE_SCOPE_INVALID')
  }
  const cookie = cookiesBySourceId[candidate.sourceId]
  const clientId = cookieValue(cookie, '_lxsdk_cuid')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10_000)
  let root
  try {
    root = await readCatalogJson(await fetchImpl(BIEYANGHONG_ROOM_CATALOG_ENDPOINT, {
      method: 'POST', redirect: 'error', signal: controller.signal, body: '{}',
      headers: { Accept: 'application/json, text/plain, */*', Cookie: cookie,
        'Content-Type': 'application/json;charset=UTF-8', Origin: 'https://pms.meituan.com', Referer: 'https://pms.meituan.com/',
        'hotelpms-client-id': clientId, 'hotelpms-platform': 'pc', 'm-appkey': 'fe_com.sankuai.hotelpms.fe.web' },
    }))
  } catch (error) {
    if (/^PMS_FORECAST_SETUP_[A-Z_]+$/u.test(String(error?.message ?? ''))) throw error
    fail('CATALOG_UNAVAILABLE')
  } finally { clearTimeout(timeout) }
  // Some active room types have no physical rooms and are omitted by the workbench.
  // Filter by installed capacity only. Sold-out rooms still belong in the forecast.
  const fullCatalog = parseBieyanghongRoomCatalog(root)
  const catalog = fullCatalog.filter(room => room.roomCount > 0)
  const nextSources = sources.map(source => source !== candidate ? source : ({ ...source, enabled: true,
    requestPayloadJson: JSON.stringify({ roomTypes: catalog.map(({ id, roomTypeName }) => ({ id, roomTypeName })),
      beginHour: '18:00', channelKey: 'Hotel' }), rowVersion: source.rowVersion + 1 }))
  let forecastRoot, physicalRoot
  const physicalSource = sources.find(source => source.endpointUrl.endsWith('/lion/manager/workbench/room'))
  const result = await collectImpl({ hotel, sources: nextSources, cookiesBySourceId, previousSnapshots: [],
    secretKey, legacySecretKey, reportDate, fetchImpl,
    onSourceResponse: ({ sourceId, payload }) => {
      if (sourceId === candidate.sourceId) forecastRoot = payload
      if (sourceId === physicalSource.sourceId) physicalRoot = payload
    } })
  const verification = validateBieyanghongForecastShadow({ catalog, fullCatalog, result, forecastRoot, physicalRoot,
    sourceCount: nextSources.filter(source => source.enabled).length })
  return { sources: nextSources, ...verification }
}

export const safeBieyanghongForecastSetupError = error => /^PMS_FORECAST_SETUP_[A-Z_]+$/u.test(String(error?.message ?? ''))
  ? error.message : 'PMS_FORECAST_SETUP_VALIDATION_FAILED'

export const bieyanghongForecastRepairTickAllowed = time => {
  const date = new Date(time)
  if (!Number.isFinite(date.getTime())) return false
  const minute = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', minute: '2-digit' }).format(date))
  return minute >= 6 && minute <= 54
}

export const createBieyanghongForecastSetupScheduler = ({ enabled, hotels, eligible, fingerprint, busy, collect, onFailure,
  shouldRunRepairTick = bieyanghongForecastRepairTickAllowed, now = () => Date.now() }) => {
  const attempts = new Map()
  let running = false
  return async () => {
    if (!enabled() || running || !shouldRunRepairTick(now())) return
    running = true
    try {
      for (const hotel of hotels()) {
        if (!shouldRunRepairTick(now())) break
        if (!eligible(hotel) || busy(hotel)) continue
        const key = fingerprint(hotel), last = attempts.get(hotel.hotelId), time = now()
        if (last?.key === key && time - last.at < 15 * 60_000) continue
        attempts.set(hotel.hotelId, { key, at: time })
        try { await collect(hotel) } catch (error) { onFailure(hotel, safeBieyanghongForecastSetupError(error)) }
      }
    } finally { running = false }
  }
}
