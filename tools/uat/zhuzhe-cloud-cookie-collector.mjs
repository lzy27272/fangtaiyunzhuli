import { createHmac } from 'node:crypto'

export const ZHUZHE_CLOUD_VENDOR_KEY = 'OTHER:住哲云pms'
export const ZHUZHE_CLOUD_ORIGIN = 'https://hotel.zhuzher.com'
const CONTEXT_PATH = '/top.html'
const REVENUE_PATH = '/getExpTodayBusinessData.html'
const INVENTORY_PATH = '/getRealtimeRoomStatusData.html'
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const DAY_MS = 86_400_000
const FORECAST_DAYS = 15
const fail = code => { throw new Error(`ZHUZHE_CLOUD_${code}`) }
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const nativeId = value => typeof value === 'string' && /^\d{1,20}$/u.test(value)
const day = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false
  const epoch = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(epoch) && new Date(epoch).toISOString().slice(0, 10) === value
}
const addDays = (date, count) => new Date(Date.parse(`${date}T00:00:00Z`) + count * DAY_MS)
  .toISOString().slice(0, 10)

export const isZhuzheCloudHotel = hotel => hotel?.pmsSystemCode === 'OTHER'
  && typeof hotel.pmsSystemName === 'string'
  && hotel.pmsSystemName.normalize('NFKC').trim().toLowerCase() === '住哲云pms'

export const parseZhuzheCloudContext = html => {
  if (typeof html !== 'string' || html.length > MAX_RESPONSE_BYTES) fail('CONTEXT_INVALID')
  const matches = [...html.matchAll(/\/data_unification\?hotelId=(\d{1,20})&(?:amp;)?hotelcalendar=(\d{4}-\d{2}-\d{2})(?!\d)/gu)]
  const contexts = new Map(matches.map(([, id, date]) => [`${id}:${date}`, { nativeHotelId: id, businessDate: date }]))
  if (contexts.size !== 1) fail('CONTEXT_INVALID')
  const [context] = contexts.values()
  if (!day(context.businessDate)) fail('CONTEXT_INVALID')
  return context
}

const resultFor = (root, errorCode) => {
  if (root?.stateCode !== '200' || !record(root.resultObj)) fail(errorCode)
  return root.resultObj
}
const decimalPattern = /^-?(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?$/u
const metric = (value, errorCode, { min = 0, max = 1e12, integer = false } = {}) => {
  const text = typeof value === 'string' ? value.trim() : null
  const number = typeof value === 'number' ? value
    : text && decimalPattern.test(text) ? Number(text.replace(/,/gu, '')) : Number.NaN
  if (!Number.isFinite(number) || number < min || number > max
    || (integer && !Number.isSafeInteger(number))) fail(errorCode)
  return number
}

export const parseZhuzheCloudRevenue = root => {
  const errorCode = 'REVENUE_INVALID'
  const report = resultFor(root, errorCode)
  const percent = typeof report.expRentRate === 'string' ? report.expRentRate.trim() : ''
  if (!percent.endsWith('%')) fail(errorCode)
  return {
    roomFee: metric(report.expHouseRent, errorCode, { min: -1e12 }),
    roomNights: metric(report.expRoomNight, errorCode),
    adr: metric(report.avgRoomPrice, errorCode, { min: -1e12 }),
    occupancyRate: metric(percent.slice(0, -1), errorCode, { max: 1000 }) / 100,
    revPar: metric(report.revPAR, errorCode, { min: -1e12 }),
    compRevPar: metric(report.compRevPAR, errorCode, { min: -1e12 }),
  }
}

const count = (value, { min = 0 } = {}) => metric(value, 'INVENTORY_INVALID', {
  min, max: 100000, integer: true,
})
const opaque = (secretKey, hotel, category, value) => createHmac('sha256', secretKey)
  .update(JSON.stringify([ZHUZHE_CLOUD_VENDOR_KEY, hotel.tenantId, hotel.hotelId, category, value]))
  .digest('hex')

export const parseZhuzheCloudInventory = (root, { hotel, secretKey, includeRoomTypes = false } = {}) => {
  const data = resultFor(root, 'INVENTORY_INVALID')
  const totals = data.realtimeRoomCountStat
  if (!record(totals)) fail('INVENTORY_INVALID')
  const roomCount = count(totals.totalHouseNum, { min: 1 })
  const physicalInventory = []
  if (includeRoomTypes) {
    const roomTypes = data.realtimeHouseTypeDataStatList
    if (!Array.isArray(roomTypes) || roomTypes.length < 1 || roomTypes.length > 100
      || typeof secretKey !== 'string' || secretKey.length < 16 || !hotel?.hotelId || !hotel?.tenantId) {
      fail('INVENTORY_INVALID')
    }
    const summaries = roomTypes.filter(room => room?.type === 2 && room.name === '汇总')
    if (summaries.length !== 1 || count(summaries[0].totalNum) !== roomCount
      || count(summaries[0].realtimeSellNum, { min: -100000 }) !== count(totals.realtimeCanSelHouseNum, { min: -100000 })) {
      fail('INVENTORY_TOTALS_MISMATCH')
    }
    const seen = new Set()
    for (const room of roomTypes.filter(room => room?.type !== 2)) {
      const name = typeof room?.name === 'string' ? room.name.trim() : ''
      if (room?.type !== 1 || !name || name.length > 80 || /[\u0000-\u001f\u007f-\u009f]/u.test(name) || seen.has(name)) {
        fail('INVENTORY_INVALID')
      }
      seen.add(name)
      const key = `ZHUZHE-CLOUD-${opaque(secretKey, hotel, 'ROOM_TYPE', name).slice(0, 16)}`
      physicalInventory.push({
        inventoryPoolId: key, physicalRoomTypeCode: key, displayName: name,
        physicalRoomCount: count(room.totalNum), primaryAvailableRooms: count(room.realtimeSellNum, { min: -100000 }),
        inHouseRooms: count(room.checkInNum), estimatedRoomNights: null,
      })
    }
    if (!physicalInventory.length || physicalInventory.reduce((sum, row) => sum + row.physicalRoomCount, 0) !== roomCount
      || physicalInventory.reduce((sum, row) => sum + row.primaryAvailableRooms, 0)
        !== count(totals.realtimeCanSelHouseNum, { min: -100000 })) {
      fail('INVENTORY_TOTALS_MISMATCH')
    }
  }
  return {
    roomCount,
    availableRooms: count(totals.realtimeCanSelHouseNum, { min: -100000 }),
    maintainingRooms: count(totals.noCheckInWXFNum),
    stoppedRooms: count(totals.stopNum),
    projectedOccupiedRooms: count(totals.todayNoLeaveNum) + count(totals.todayExpArriveNum),
    physicalInventory,
  }
}

export const readZhuzheCloudText = async (fetchImpl, cookie, path, date) => {
  if (![CONTEXT_PATH, REVENUE_PATH, INVENTORY_PATH].includes(path)) fail('ENDPOINT_NOT_ALLOWED')
  const url = new URL(path, ZHUZHE_CLOUD_ORIGIN)
  if (date !== undefined) {
    if (!day(date)) fail('DATE_INVALID')
    url.searchParams.set('date', date)
  }
  let response
  try {
    response = await fetchImpl(url.href, {
      method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(12_000),
      headers: { Cookie: cookie, Accept: path === CONTEXT_PATH ? 'text/html' : 'application/json' },
    })
  } catch { fail('READ_FAILED') }
  if (response.status === 401 || response.status === 403 || (response.status >= 300 && response.status < 400)) {
    fail('SESSION_REQUIRED')
  }
  if (response.status !== 200 || !response.body) fail('READ_FAILED')
  const body = response.body.getReader()
  const chunks = []
  let length = 0
  try {
    for (;;) {
      const { done, value } = await body.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_RESPONSE_BYTES) {
        await body.cancel().catch(() => {})
        fail('RESPONSE_TOO_LARGE')
      }
      chunks.push(value)
    }
  } catch (error) {
    if (error?.message === 'ZHUZHE_CLOUD_RESPONSE_TOO_LARGE') throw error
    fail('READ_FAILED')
  } finally { body.releaseLock() }
  const charset = response.headers.get('content-type')?.match(/charset\s*=\s*["']?([a-z0-9-]+)/iu)?.[1]
  const encoding = /^(?:gbk|gb18030)$/iu.test(charset ?? '') ? 'gb18030' : 'utf-8'
  try { return new TextDecoder(encoding, { fatal: true }).decode(Buffer.concat(chunks)) }
  catch { fail('RESPONSE_INVALID') }
}

const readJson = async (fetchImpl, cookie, path, date) => {
  const text = await readZhuzheCloudText(fetchImpl, cookie, path, date)
  if (/^\s*</u.test(text)) fail('SESSION_REQUIRED')
  try { return JSON.parse(text) } catch { fail('RESPONSE_INVALID') }
}

export const collectZhuzheCloudReports = async ({
  hotel, expectedNativeHotelId, cookie, secretKey, fetchImpl = fetch, now = new Date(),
}) => {
  if (!isZhuzheCloudHotel(hotel) || !hotel.tenantId || !hotel.hotelId || !nativeId(expectedNativeHotelId)
    || typeof secretKey !== 'string' || secretKey.length < 16 || !Number.isFinite(now?.getTime?.())) {
    fail('STORE_SCOPE_INVALID')
  }
  if (typeof cookie !== 'string' || !cookie.trim() || Buffer.byteLength(cookie) > 16 * 1024
    || /[\r\n\u0000]/u.test(cookie) || /^\s*cookie\s*:/iu.test(cookie)) fail('SESSION_REQUIRED')
  const before = parseZhuzheCloudContext(await readZhuzheCloudText(fetchImpl, cookie, CONTEXT_PATH))
  if (before.nativeHotelId !== expectedNativeHotelId) fail('STORE_SCOPE_MISMATCH')
  const { businessDate } = before
  const dates = Array.from({ length: FORECAST_DAYS }, (_, offset) => addDays(businessDate, offset))
  const observations = []
  for (let index = 0; index < dates.length; index += 2) {
    const batch = await Promise.all(dates.slice(index, index + 2).map(async stayDate => {
      const [revenue, inventory] = await Promise.all([
        readJson(fetchImpl, cookie, REVENUE_PATH, stayDate),
        readJson(fetchImpl, cookie, INVENTORY_PATH, stayDate),
      ])
      let parsed
      try {
        parsed = parseZhuzheCloudInventory(inventory, { hotel, secretKey, includeRoomTypes: true })
      } catch (error) {
        if (stayDate === businessDate) throw error
        // Some future dates only provide totals. Keep the totals if valid and leave room details unknown.
        parsed = parseZhuzheCloudInventory(inventory)
      }
      return { stayDate, revenue: parseZhuzheCloudRevenue(revenue), inventory: parsed }
    }))
    observations.push(...batch)
  }
  const after = parseZhuzheCloudContext(await readZhuzheCloudText(fetchImpl, cookie, CONTEXT_PATH))
  if (after.nativeHotelId !== expectedNativeHotelId) fail('STORE_SCOPE_MISMATCH')
  if (after.businessDate !== businessDate) fail('BUSINESS_DATE_CHANGED')
  const today = observations[0]
  const { physicalInventory, ...inventory } = today.inventory
  const observedAt = new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 19) + '+08:00'
  return {
    businessDate, observedAt,
    scopeFingerprint: opaque(secretKey, hotel, 'NATIVE_HOTEL', expectedNativeHotelId),
    overview: { ...today.revenue, ...inventory, soldRooms: today.revenue.roomNights },
    physicalInventory,
    roomInventoryByDate: observations.slice(1).flatMap(({ stayDate, inventory }) =>
      inventory.physicalInventory.map(row => ({ stayDate, ...row }))),
    forecastDaily: observations.map(({ stayDate, revenue, inventory }) => ({
      stayDate, roomCount: inventory.roomCount, availableRooms: inventory.availableRooms,
      projectedOccupiedRooms: inventory.projectedOccupiedRooms, maintainingRooms: inventory.maintainingRooms,
      stoppedRooms: inventory.stoppedRooms, soldRooms: inventory.projectedOccupiedRooms,
      chargeableRoomNights: revenue.roomNights,
      roomFee: revenue.roomFee, adr: revenue.adr, revPar: revenue.revPar,
      financialOccupancyRate: revenue.occupancyRate, occupancyRate: inventory.projectedOccupiedRooms / inventory.roomCount,
    })),
    sources: [
      ['REVENUE', 'ROOM_REVENUE'], ['INVENTORY', 'PHYSICAL_INVENTORY'], ['FUTURE', 'PHYSICAL_INVENTORY'],
    ].map(([kind, reportType]) => ({
      sourceId: `native-${opaque(secretKey, hotel, 'SOURCE', kind).slice(0, 32)}`,
      sourceCode: `ZHUZHE_CLOUD_${kind}`, reportType, observedAt, ingestedAt: observedAt,
      completeness: 'COMPLETE', errorCode: null,
    })),
  }
}

