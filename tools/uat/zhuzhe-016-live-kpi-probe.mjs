import { assertZhuzhe016Pilot } from './zhuzhe-cloud-shadow-collector.mjs'

const REPORT_PAGE = 'https://pmsplus.zhuzher.com/report/frontoperation/dailylivedetail'
const REPORT_ENDPOINT = 'https://bapi.zktsoft.com/pms-report-gateway/dailyLive/kpiDetail'
const fail = code => { throw new Error(code) }
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const decimalPattern = /^(?:0|[1-9]\d{0,8})(?:\.\d{1,4})?$/u
const validDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}
const decimal = value => {
  if (typeof value !== 'number' || !decimalPattern.test(String(value))) {
    fail('LIVE_KPI_METRIC_INVALID')
  }
  return String(value)
}
const occupancyPercent = value => {
  if (typeof value !== 'string' || !value.endsWith('%')) fail('LIVE_KPI_OCCUPANCY_INVALID')
  const normalized = value.slice(0, -1)
  if (!decimalPattern.test(normalized)) fail('LIVE_KPI_OCCUPANCY_INVALID')
  return normalized
}

export const probeZhuzhe016LiveKpi = async ({
  context, page, hotel, businessContext, now = new Date(), timeoutMs = 20_000,
}) => {
  if (businessContext?.state !== 'ZHUZHE_BUSINESS_CONTEXT_VERIFIED'
    || !validDate(businessContext.businessDate)
    || businessContext.tenantId !== hotel?.tenantId
    || businessContext.hotelId !== hotel?.hotelId
    || businessContext.hotelCode !== hotel?.hotelCode
    || businessContext.vendorHotelCode !== hotel?.vendorHotelCode) fail('LIVE_KPI_BUSINESS_CONTEXT_INVALID')
  assertZhuzhe016Pilot(hotel, businessContext.vendorHotelCode)
  if (!context || typeof page?.context !== 'function' || page.context() !== context
    || typeof page.waitForResponse !== 'function' || typeof page.goto !== 'function'
    || typeof page.url !== 'function') fail('LIVE_KPI_BROWSER_CONTEXT_INVALID')
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())
    || !Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 60_000) {
    fail('LIVE_KPI_PROBE_OPTIONS_INVALID')
  }

  const { tenantId, hotelId, hotelCode, vendorHotelCode, businessDate } = businessContext
  const pending = page.waitForResponse(response => {
    if (response.url() !== REPORT_ENDPOINT) return false
    const request = response.request()
    if (request.method() !== 'POST') return false
    const payload = request.postData()
    if (typeof payload !== 'string' || payload.length > 100_000) return false
    try {
      const body = JSON.parse(payload)
      return record(body) && String(body.hotelCode ?? '') === vendorHotelCode
        && body.businessDate === businessDate
    } catch { return false }
  }, { timeout: timeoutMs })
  // The page may fail before the response promise times out.
  void pending.catch(() => {})
  try {
    await page.goto(REPORT_PAGE, { waitUntil: 'domcontentloaded', timeout: timeoutMs })
  } catch { fail('LIVE_KPI_PAGE_UNAVAILABLE') }
  const actual = new URL(page.url())
  const expected = new URL(REPORT_PAGE)
  if (actual.origin !== expected.origin) fail('PMS_LOGIN_REQUIRED')
  if (actual.pathname !== expected.pathname) fail('LIVE_KPI_PAGE_UNAVAILABLE')
  let response
  try { response = await pending } catch { fail('LIVE_KPI_RESPONSE_NOT_SEEN') }
  if (response.status() !== 200) fail('LIVE_KPI_HTTP_FAILED')

  let bytes
  try { bytes = await response.body() } catch { fail('LIVE_KPI_RESPONSE_INVALID') }
  if (!Buffer.isBuffer(bytes)) fail('LIVE_KPI_RESPONSE_INVALID')
  try {
    if (bytes.length > 2 * 1024 * 1024) fail('LIVE_KPI_RESPONSE_OVERSIZED')
    let root
    try { root = JSON.parse(bytes.toString('utf8')) } catch { fail('LIVE_KPI_RESPONSE_INVALID') }
    const summary = root?.data?.totalInfo
    if (String(root?.code) !== '200' || !record(summary)) fail('LIVE_KPI_RESPONSE_INVALID')
    // totalInfo represents the whole store. dataList contains paginated guest rows.
    return {
      state: 'SHADOW_LIVE_KPI', tenantId, hotelId, hotelCode, vendorHotelCode, businessDate,
      observedAt: now.toISOString(),
      metrics: {
        estimatedRoomRevenue: decimal(summary.estimatedRoomRevenue),
        estimatedRoomNights: decimal(summary.estimatedRoomNights),
        avgDailyRate: decimal(summary.avgDailyRate),
        occupancyRate: occupancyPercent(summary.occupancyRate),
        revpar: decimal(summary.repar),
      },
    }
  } finally { bytes.fill(0) }
}
