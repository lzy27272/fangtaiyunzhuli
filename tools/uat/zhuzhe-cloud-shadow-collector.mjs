import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync } from 'node:fs'
import { isAbsolute } from 'node:path'

const require = createRequire(import.meta.url)
const PILOT_TENANT_ID = '10000000-0000-4000-8000-000000000001'
const PILOT_HOTEL_ID = '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8'
const PILOT_VENDOR_HOTEL_CODE = '8061028'
const PILOT_PROFILE_PATH = '/var/lib/sifangguan-ota/zhuzhe-016-browser'
const PMS_ORIGIN = 'https://pmsplus.zhuzher.com'
const PMS_URL = 'https://pmsplus.zhuzher.com/roomstate/forward'
const FUTURE_ROOMSTATE_URL = 'https://bapi.zktsoft.com/pms-gateway/roomState/diagram/queryLaterRoomStateDetail'
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const FUTURE_ROOMSTATE_INVALID = 'ZHUZHE_FUTURE_ROOMSTATE_INVALID'
const FORECAST_DAYS = 15
const BASELINE_COVERAGE_DAYS = 17

const canonicalDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value
    ? null : value
}

const exactUrl = (value, expected) => {
  try {
    const url = new URL(value)
    return url.href === expected && !url.username && !url.password && !url.search && !url.hash
  } catch {
    return false
  }
}

export const assertZhuzhe016Pilot = (hotel, vendorHotelCode) => {
  if (hotel?.hotelId !== PILOT_HOTEL_ID
    || hotel?.hotelCode !== '016'
    || hotel?.pmsSystemCode !== 'OTHER'
    || !/住哲|旅智云/u.test(String(hotel?.pmsSystemName ?? ''))
    || hotel?.tenantId !== PILOT_TENANT_ID
    || vendorHotelCode !== PILOT_VENDOR_HOTEL_CODE) {
    throw new Error('ZHUZHE_HOTEL_SCOPE_MISMATCH')
  }
}

export const zhuzhe016ProfilePath = ({ hotel, vendorHotelCode }) => {
  assertZhuzhe016Pilot(hotel, vendorHotelCode)
  return PILOT_PROFILE_PATH
}

// The page can include guest details. Only room-type totals leave this function.
export const summarizeZhuzheFutureRoomstate = ({ root, requestBody, hotel, vendorHotelCode, reportDate }) => {
  assertZhuzhe016Pilot(hotel, vendorHotelCode)
  if (!canonicalDate(reportDate)
    || requestBody?.hotelCode !== vendorHotelCode
    || requestBody?.startDate !== reportDate
    || !canonicalDate(requestBody?.endDate)
    || requestBody.endDate < reportDate
    || !Array.isArray(requestBody.roomTypeCodes)
    || requestBody.roomTypeCodes.length !== 0
    || String(root?.code) !== '200'
    || !Array.isArray(root?.data)
    || root.data.length < 2
    || root.data.length > 200) {
    throw new Error(FUTURE_ROOMSTATE_INVALID)
  }
  const invalid = () => { throw new Error(FUTURE_ROOMSTATE_INVALID) }
  const metricValue = (row, type, stayDate) => {
    if (!Array.isArray(row?.items)) return null
    const groups = row.items.filter(item => item?.type === type)
    if (groups.length !== 1 || !Array.isArray(groups[0]?.items)) return null
    const dates = groups[0].items.filter(item => item?.date === stayDate)
    return dates.length === 1 ? dates[0]?.value : null
  }
  const metric = (row, type, stayDate = reportDate) => {
    const value = metricValue(row, type, stayDate)
    if (typeof value !== 'string'
      || !/^(?:0|[1-9][0-9]{0,4})$/u.test(value)) invalid()
    const parsed = Number(value)
    if (parsed > 10000) invalid()
    return parsed
  }
  const roomRate = (row, stayDate) => {
    const value = metricValue(row, 'avgDailyRate', stayDate)
    return typeof value === 'string' && /^(?:0|[1-9]\d{0,6})(?:\.\d{1,2})?$/u.test(value)
      ? { value, cents: Math.round(Number(value) * 100) }
      : null
  }
  const totalRow = root.data.at(-1)
  if (totalRow?.roomTypeCode !== null || totalRow?.roomTypeName !== '合计'
    || !Number.isSafeInteger(totalRow?.roomCount)) invalid()
  let physicalRooms = 0
  let sellableRooms = 0
  let occupiedRooms = 0
  const seen = new Set()
  const roomTypes = []
  const roomRows = root.data.slice(0, -1)
  for (const row of roomRows) {
    const code = row?.roomTypeCode
    const count = row?.roomCount
    if (typeof code !== 'string' || code.length < 1 || code.length > 80
      || code.trim() !== code || /[\u0000-\u001f\u007f-\u009f]/u.test(code)
      || seen.has(code) || !Number.isSafeInteger(count) || count < 1
      || count > 10000 || !Array.isArray(row?.items) || row.items.length === 0) {
      throw new Error(FUTURE_ROOMSTATE_INVALID)
    }
    seen.add(code)
    const sellable = metric(row, 'roomAvailCount')
    const occupied = metric(row, 'orderCount')
    physicalRooms += count
    sellableRooms += sellable
    occupiedRooms += occupied
    const roomTypeKey = createHash('sha256').update(`${vendorHotelCode}:${code}`).digest('hex')
    roomTypes.push({ roomTypeKey, physicalRooms: count, sellableRooms: sellable, occupiedRooms: occupied })
  }
  if (physicalRooms < 1 || physicalRooms > 100000
    || totalRow.roomCount !== physicalRooms
    || metric(totalRow, 'roomAvailCount') !== sellableRooms
    || metric(totalRow, 'orderCount') !== occupiedRooms) {
    throw new Error(FUTURE_ROOMSTATE_INVALID)
  }
  const summary = {
    hotelId: hotel.hotelId,
    tenantId: hotel.tenantId,
    vendorHotelCode,
    reportDate,
    roomTypeCount: seen.size,
    physicalRooms,
    sellableRooms,
    occupiedRooms,
    roomTypes,
    state: 'SHADOW_ROOMSTATE_ONLY',
  }

  const startMs = Date.parse(reportDate + 'T00:00:00Z')
  const dates = Array.from({ length: BASELINE_COVERAGE_DAYS }, (_, offset) =>
    new Date(startMs + offset * 86_400_000).toISOString().slice(0, 10))
  const finalDate = dates[FORECAST_DAYS - 1]
  if (!canonicalDate(finalDate) || requestBody.endDate < finalDate) return summary

  // Preserve a verified single day if the response lacks a complete window.
  const forecast = []
  for (const stayDate of dates) {
    if (!canonicalDate(stayDate) || stayDate > requestBody.endDate) break
    try {
      let sellableRooms = 0
      let bookedRooms = 0
      let weightedRateCents = 0
      let rateCoverageComplete = true
      for (const row of roomRows) {
        sellableRooms += metric(row, 'roomAvailCount', stayDate)
        const booked = metric(row, 'orderCount', stayDate)
        bookedRooms += booked
        if (booked > 0) {
          const rate = roomRate(row, stayDate)
          if (rate) weightedRateCents += rate.cents * booked
          else rateCoverageComplete = false
        }
      }
      if (sellableRooms !== metric(totalRow, 'roomAvailCount', stayDate)
        || bookedRooms !== metric(totalRow, 'orderCount', stayDate)) invalid()
      const rate = roomRate(totalRow, stayDate)
      // Room-type averages and the published total can be rounded independently.
      const adr = bookedRooms > 0 && rateCoverageComplete && rate
        && Math.abs(rate.cents - weightedRateCents / bookedRooms) <= 1.5
        ? rate.value : undefined
      forecast.push({ stayDate, sellableRooms, bookedRooms, ...(adr !== undefined ? { adr } : {}) })
    } catch (error) {
      if (error?.message !== FUTURE_ROOMSTATE_INVALID) throw error
      break
    }
  }
  if (forecast.length >= FORECAST_DAYS) summary.forecast = forecast
  return summary
}

const privateProfileDirectory = path => {
  if (!existsSync(path)) throw new Error('ZHUZHE_PROFILE_NOT_FOUND')
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('ZHUZHE_PROFILE_UNSAFE')
  if (typeof process.getuid === 'function'
    && (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0)) {
    throw new Error('ZHUZHE_PROFILE_UNSAFE')
  }
}

const currentShift = now => {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error('ZHUZHE_CLOCK_INVALID')
  }
  const hour = Number.parseInt(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', hourCycle: 'h23',
  }).format(now), 10)
  return hour >= 6 && hour < 9 ? '晚班' : '早班'
}

export const enterZhuzhe016Pms = async (page, vendorHotelCode, now = new Date()) => {
  if (vendorHotelCode !== PILOT_VENDOR_HOTEL_CODE) throw new Error('ZHUZHE_HOTEL_SCOPE_MISMATCH')
  await page.goto(`${PMS_ORIGIN}/hotelShift`, {
    waitUntil: 'domcontentloaded', timeout: 30000,
  })
  await page.waitForTimeout(1500)
  let location
  try { location = new URL(page.url()) } catch { return 'SESSION_INVALID' }
  if (location.origin === 'https://x.zhuzher.com' && location.hash.startsWith('#/sysnav')) {
    return 'PMS_SELECTION_REQUIRED'
  }
  if (location.origin === 'https://x.zhuzher.com'
    || location.origin === 'https://sso.zhuzher.com') return 'LOGIN_REQUIRED'
  if (location.origin !== PMS_ORIGIN || location.pathname !== '/hotelShift') {
    return 'HOTEL_SCOPE_UNVERIFIED'
  }
  const shiftPrompt = page.getByText('请选择班次', { exact: true })
  if (!await shiftPrompt.isVisible().catch(() => false)) {
    const hotelMatch = page.getByText(vendorHotelCode, { exact: false }).first()
    if (!await hotelMatch.isVisible().catch(() => false)) return 'HOTEL_SCOPE_UNVERIFIED'
    await hotelMatch.click({ timeout: 5000 })
    await shiftPrompt.waitFor({ state: 'visible', timeout: 5000 })
  }
  const modal = page.locator('div:visible')
    .filter({ has: shiftPrompt })
    .filter({ hasText: vendorHotelCode }).last()
  const box = await modal.boundingBox().catch(() => null)
  if (!box || box.width > 900 || box.height > 650
    || !await modal.getByText(vendorHotelCode, { exact: false }).first()
      .isVisible().catch(() => false)) {
    throw new Error('ZHUZHE_HOTEL_SCOPE_MISMATCH')
  }
  const shift = modal.getByText(currentShift(now), { exact: true }).first()
  if (!await shift.isVisible().catch(() => false)) return 'SHIFT_SELECTION_REQUIRED'
  await shift.click({ timeout: 5000 })
  await page.waitForURL(url => url.origin === PMS_ORIGIN && url.pathname.startsWith('/roomstate/'), {
    timeout: 20000,
  })
  return 'PMS_READY'
}

// Caller has already verified and selected hotel 8061028 in this browser context.
export const probeZhuzhe016FutureRoomstateInContext = async ({
  context, page: providedPage = null, hotel, vendorHotelCode, reportDate,
  captureTimeoutMs = 15000,
}) => {
  assertZhuzhe016Pilot(hotel, vendorHotelCode)
  if (!canonicalDate(reportDate)) throw new Error('ZHUZHE_REPORT_DATE_INVALID')
  if (!context?.newPage || !Number.isSafeInteger(captureTimeoutMs)
    || captureTimeoutMs < 1000 || captureTimeoutMs > 30000) {
    throw new Error('ZHUZHE_ROOMSTATE_CONTEXT_INVALID')
  }
  if (providedPage && providedPage.context() !== context) {
    throw new Error('ZHUZHE_ROOMSTATE_CONTEXT_INVALID')
  }
  const page = providedPage ?? await context.newPage()
  const pending = page.waitForResponse(response =>
    exactUrl(response.url(), FUTURE_ROOMSTATE_URL)
      && response.request().method() === 'POST',
  { timeout: captureTimeoutMs })
  void pending.catch(() => {})
  try {
    await page.goto(PMS_URL, { waitUntil: 'domcontentloaded', timeout: 30000 })
    const location = new URL(page.url())
    if (location.origin !== PMS_ORIGIN || location.pathname !== '/roomstate/forward') {
      throw new Error('ZHUZHE_ROOMSTATE_SESSION_UNVERIFIED')
    }
    const response = await pending
    const body = response.request().postDataJSON()
    if (body?.hotelCode !== vendorHotelCode) throw new Error('ZHUZHE_HOTEL_SCOPE_MISMATCH')
    const raw = await response.body()
    try {
      if (raw.length > MAX_RESPONSE_BYTES) throw new Error('ZHUZHE_RESPONSE_TOO_LARGE')
      if (response.status() !== 200) throw new Error('ZHUZHE_RESPONSE_HTTP_ERROR')
      return summarizeZhuzheFutureRoomstate({
        root: JSON.parse(raw.toString('utf8')),
        requestBody: body, hotel, vendorHotelCode, reportDate,
      })
    } finally { raw.fill(0) }
  } finally { if (!providedPage) await page.close().catch(() => {}) }
}

// Shadow probe only: no snapshot write, no raw response archival, no WeCom delivery.
export const probeZhuzhe016FutureRoomstate = async ({
  hotel,
  vendorHotelCode,
  reportDate,
  profilePath = zhuzhe016ProfilePath({ hotel, vendorHotelCode }),
  chromium,
  executablePath = '/usr/bin/google-chrome',
  captureTimeoutMs = 15000,
  display = process.env.DISPLAY,
  now = new Date(),
}) => {
  assertZhuzhe016Pilot(hotel, vendorHotelCode)
  if (!canonicalDate(reportDate)) throw new Error('ZHUZHE_REPORT_DATE_INVALID')
  if (!isAbsolute(profilePath) || (!chromium && profilePath !== PILOT_PROFILE_PATH)) {
    throw new Error('ZHUZHE_PROFILE_UNSAFE')
  }
  if (typeof display !== 'string' || !/^:[0-9]{1,3}$/u.test(display)) {
    throw new Error('ZHUZHE_DISPLAY_REQUIRED')
  }
  if (!Number.isSafeInteger(captureTimeoutMs) || captureTimeoutMs < 1000 || captureTimeoutMs > 30000) {
    throw new Error('ZHUZHE_CAPTURE_TIMEOUT_INVALID')
  }
  privateProfileDirectory(profilePath)
  const runtime = chromium ?? require(process.env.UAT_PLAYWRIGHT_MODULE ?? 'playwright').chromium
  let context
  let timer
  let settle
  let fail
  let captureActive = false
  const captured = new Promise((resolve, reject) => { settle = resolve; fail = reject })
  void captured.catch(() => {})
  try {
    context = await runtime.launchPersistentContext(profilePath, {
      executablePath,
      headless: false,
      chromiumSandbox: true,
      acceptDownloads: false,
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      viewport: { width: 1250, height: 740 },
      env: { PATH: '/usr/bin:/bin', HOME: '/var/lib/sifangguan-ota', LANG: 'C.UTF-8', DISPLAY: display },
      args: [
        '--disable-dev-shm-usage', '--disable-background-networking',
        '--disable-extensions', '--disable-sync', '--disable-save-password-bubble',
        '--no-default-browser-check', '--no-first-run',
      ],
    })
    context.on('response', response => {
      if (!captureActive || !exactUrl(response.url(), FUTURE_ROOMSTATE_URL)
        || response.request().method() !== 'POST') return
      void (async () => {
        const body = response.request().postDataJSON()
        if (body?.hotelCode !== vendorHotelCode) throw new Error('ZHUZHE_HOTEL_SCOPE_MISMATCH')
        const raw = await response.body()
        try {
          if (raw.length > MAX_RESPONSE_BYTES) throw new Error('ZHUZHE_RESPONSE_TOO_LARGE')
          if (response.status() !== 200) throw new Error('ZHUZHE_RESPONSE_HTTP_ERROR')
          const root = JSON.parse(raw.toString('utf8'))
          settle(summarizeZhuzheFutureRoomstate({
            root, requestBody: body, hotel, vendorHotelCode, reportDate,
          }))
        } finally { raw.fill(0) }
      })().catch(fail)
    })
    const page = context.pages()[0] ?? await context.newPage()
    const entryState = await enterZhuzhe016Pms(page, vendorHotelCode, now)
    if (entryState !== 'PMS_READY') return { state: entryState }
    captureActive = true
    await page.goto(PMS_URL, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await page.waitForTimeout(1200)
    const location = new URL(page.url())
    if (location.origin !== PMS_ORIGIN || location.pathname !== '/roomstate/forward') {
      return { state: 'SESSION_SCOPE_UNVERIFIED' }
    }
    timer = setTimeout(() => fail(new Error('ZHUZHE_ROOMSTATE_CAPTURE_TIMEOUT')), captureTimeoutMs)
    return await captured
  } finally {
    clearTimeout(timer)
    await context?.close().catch(() => {})
  }
}
