// Read-only, single-store shadow contract for the official business-day report.
// This module never persists the response or exposes guest/order rows.
// A successful report response alone does not prove the day is night-audited/final.
const REPORT_ENDPOINT = 'https://bapi.zktsoft.com/pms-report-gateway/businessAnalysis/businessDaily'
const HOTEL = Object.freeze({
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016',
  vendorHotelCode: '8061028',
  pmsSystemCode: 'OTHER',
})

const METRICS = Object.freeze({
  roomNights: { label: '房晚数', categoryName: '房间房晚', category: 'roomNight' },
  occupancyRate: { label: '出租率', categoryName: '经营指标', category: 'businessKpi' },
  totalRevenue: { label: '总收入', categoryName: '经营指标', category: 'businessKpi' },
  roomRevenue: { label: '房费收入', categoryName: '经营指标', category: 'businessKpi' },
  avgDailyRate: { label: '平均房价', categoryName: '经营指标', category: 'businessKpi' },
  revpar: { label: 'Revpar', categoryName: '经营指标', category: 'businessKpi' },
})

const fail = code => { throw new Error(code) }
const validDay = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export const yesterdayInChina = (now = new Date()) => {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) fail('INVALID_CLOCK')
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).filter(part => part.type !== 'literal')
    .map(part => [part.type, Number(part.value)]))
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day) - 86_400_000)
    .toISOString().slice(0, 10)
}

const decimal = (value, key) => {
  if (typeof value !== 'string') fail(`INVALID_${key}`)
  const raw = value.trim()
  // Keep decimal strings intact: no JS floating-point rounding of revenue.
  const isPercent = key === 'occupancyRate' && raw.endsWith('%')
  const number = isPercent ? raw.slice(0, -1).trim() : raw
  if (!/^(?:0|[1-9]\d{0,8}|[1-9]\d{0,2}(?:,\d{3}){1,2})(?:\.\d{1,4})?$/.test(number)) {
    fail(`INVALID_${key}`)
  }
  const normalized = number.replaceAll(',', '')
  if (key === 'occupancyRate' && Number(normalized) > 100) fail(`INVALID_${key}`)
  return { value: normalized, percentSign: isPercent }
}

const selectedRow = (rows, key, definition) => {
  // Any duplicate key is unsafe even if only one row has the expected label.
  const matches = rows.filter(row => row?.itemKey === key)
  if (matches.length !== 1) fail(`AMBIGUOUS_${key}`)
  const [row] = matches
  if (definition.label !== null && row.itemName !== definition.label) fail(`UNEXPECTED_${key}`)
  if (row.categoryName !== definition.categoryName) fail(`UNEXPECTED_${key}`)
  if (row.category !== definition.category) fail(`UNEXPECTED_${key}`)
  return row
}

/**
 * Extract only fixed aggregate fields from a captured official POST response.
 * The browser caller must supply the exact request that produced this response.
 */
export const parseZhuzhe016BusinessDailyCandidate = ({
  hotel, requestUrl, requestMethod, requestBody, httpStatus, responseBody,
  now = new Date(),
}) => {
  if (!hotel || Object.entries(HOTEL).some(([key, value]) => hotel[key] !== value)) {
    fail('WRONG_HOTEL')
  }
  if (requestUrl !== REPORT_ENDPOINT || requestMethod !== 'POST') fail('WRONG_REPORT')
  if (!requestBody || typeof requestBody !== 'object' || Array.isArray(requestBody)
    || requestBody.hotelCode !== HOTEL.vendorHotelCode
    || !validDay(requestBody.startDate)
    || requestBody.startDate !== requestBody.endDate
    || requestBody.startDate !== yesterdayInChina(now)) {
    fail('WRONG_REPORT_SCOPE')
  }
  const rows = responseBody?.data?.dataList
  if (httpStatus !== 200 || responseBody?.code !== '200'
    || !Array.isArray(rows) || rows.length < Object.keys(METRICS).length
    || rows.length > 2_000) fail('INVALID_REPORT_RESPONSE')

  const parsed = Object.fromEntries(Object.entries(METRICS).map(([key, definition]) => [
    key, decimal(selectedRow(rows, key, definition).currentPeriod, key),
  ]))
  const metrics = Object.fromEntries(Object.entries(parsed)
    .map(([key, value]) => [key, value.value]))

  return {
    state: 'SHADOW_REPORT_CANDIDATE',
    finality: 'UNVERIFIED',
    source: 'ZHUZHE_BUSINESS_DAILY',
    tenantId: HOTEL.tenantId,
    hotelId: HOTEL.hotelId,
    hotelCode: HOTEL.hotelCode,
    vendorHotelCode: HOTEL.vendorHotelCode,
    businessDate: requestBody.startDate,
    observedAt: now.toISOString(),
    occupancyRateUnit: parsed.occupancyRate.percentSign ? 'PERCENT' : 'UNVERIFIED',
    metrics,
  }
}
