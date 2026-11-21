import { createRequire } from 'node:module'
import { existsSync, lstatSync, mkdirSync, chmodSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'

const require = createRequire(import.meta.url)
const PILOT_HOTEL_ID = '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8'
const PILOT_VENDOR_HOTEL_CODE = '8061028'
// shortcut: live PMS UI confirms 41 physical rooms; revisit when the vendor summary row is identified.
const PILOT_PHYSICAL_ROOMS = 41
const PMS_URL = 'https://pmsplus.zhuzher.com/roomstate/forward'
const FUTURE_ROOMSTATE_URL = 'https://bapi.zktsoft.com/pms-gateway/roomState/diagram/queryLaterRoomStateDetail'
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024

const canonicalDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value
    ? null : value
}

const safeSegment = value =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/u.test(value)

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
    || !safeSegment(hotel?.tenantId)
    || vendorHotelCode !== PILOT_VENDOR_HOTEL_CODE) {
    throw new Error('ZHUZHE_HOTEL_SCOPE_MISMATCH')
  }
}

export const zhuzhe016ProfilePath = ({ hotel, vendorHotelCode, profileRoot }) => {
  assertZhuzhe016Pilot(hotel, vendorHotelCode)
  if (typeof profileRoot !== 'string' || !profileRoot.trim()) {
    throw new Error('ZHUZHE_PROFILE_ROOT_REQUIRED')
  }
  return join(profileRoot, hotel.tenantId, hotel.hotelId)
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
    || String(root?.code) !== '200'
    || !Array.isArray(root?.data)
    || root.data.length === 0
    || root.data.length > 200) {
    throw new Error('ZHUZHE_FUTURE_ROOMSTATE_INVALID')
  }
  let physicalRooms = 0
  let sellableRooms = 0
  let occupiedRooms = 0
  const seen = new Set()
  const roomTypes = []
  for (const row of root.data) {
    const code = row?.roomTypeCode
    const count = row?.roomCount
    if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/u.test(code)
      || seen.has(code) || !Number.isSafeInteger(count) || count < 1
      || count > 10000 || !Array.isArray(row?.items) || row.items.length === 0) {
      throw new Error('ZHUZHE_FUTURE_ROOMSTATE_INVALID')
    }
    seen.add(code)
    const metric = type => {
      const groups = row.items.filter(item => item?.type === type)
      if (groups.length !== 1 || !Array.isArray(groups[0]?.items)) {
        throw new Error('ZHUZHE_FUTURE_ROOMSTATE_INVALID')
      }
      const dates = groups[0].items.filter(item => item?.date === reportDate)
      const value = dates[0]?.value
      if (dates.length !== 1 || !Number.isSafeInteger(value) || value < 0 || value > 10000) {
        throw new Error('ZHUZHE_FUTURE_ROOMSTATE_INVALID')
      }
      return value
    }
    const sellable = metric('roomAvailCount')
    const occupied = metric('orderCount')
    physicalRooms += count
    sellableRooms += sellable
    occupiedRooms += occupied
    roomTypes.push({ roomTypeCode: code, physicalRooms: count, sellableRooms: sellable, occupiedRooms: occupied })
  }
  if (physicalRooms !== PILOT_PHYSICAL_ROOMS) {
    throw new Error('ZHUZHE_FUTURE_ROOMSTATE_INVALID')
  }
  return {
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
}

const privateProfileDirectory = path => {
  const tenantDir = dirname(path)
  if (!existsSync(tenantDir)) mkdirSync(tenantDir, { recursive: true, mode: 0o700 })
  const tenantStat = lstatSync(tenantDir)
  if (!tenantStat.isDirectory() || tenantStat.isSymbolicLink()) throw new Error('ZHUZHE_PROFILE_UNSAFE')
  if (!existsSync(path)) mkdirSync(path, { recursive: true, mode: 0o700 })
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('ZHUZHE_PROFILE_UNSAFE')
  if (typeof process.getuid === 'function'
    && (stat.uid !== process.getuid() || tenantStat.uid !== process.getuid())) {
    throw new Error('ZHUZHE_PROFILE_UNSAFE')
  }
  chmodSync(tenantDir, 0o700)
  chmodSync(path, 0o700)
}

const pageState = async page => {
  let url
  try { url = new URL(page.url()) } catch { return 'SESSION_INVALID' }
  if (url.origin === 'https://x.zhuzher.com' && url.hash.startsWith('#/sysnav')) {
    return 'PMS_SELECTION_REQUIRED'
  }
  if (url.origin === 'https://x.zhuzher.com' || url.origin === 'https://sso.zhuzher.com') return 'LOGIN_REQUIRED'
  if (url.origin !== 'https://pmsplus.zhuzher.com') return 'SESSION_INVALID'
  if (url.pathname === '/hotelShift') return 'SHIFT_SELECTION_REQUIRED'
  if (url.pathname !== '/roomstate/forward') return 'SESSION_INVALID'
  return 'ROOMSTATE_OPEN'
}

// Shadow probe only: no snapshot write, no raw response archival, no WeCom delivery.
export const probeZhuzhe016FutureRoomstate = async ({
  hotel,
  vendorHotelCode,
  reportDate,
  profileRoot,
  chromium,
  executablePath = '/usr/bin/google-chrome',
  captureTimeoutMs = 15000,
}) => {
  const profilePath = zhuzhe016ProfilePath({ hotel, vendorHotelCode, profileRoot })
  if (!canonicalDate(reportDate)) throw new Error('ZHUZHE_REPORT_DATE_INVALID')
  if (!isAbsolute(profileRoot)) throw new Error('ZHUZHE_PROFILE_ROOT_REQUIRED')
  if (!Number.isSafeInteger(captureTimeoutMs) || captureTimeoutMs < 1000 || captureTimeoutMs > 30000) {
    throw new Error('ZHUZHE_CAPTURE_TIMEOUT_INVALID')
  }
  privateProfileDirectory(profilePath)
  const runtime = chromium ?? require(process.env.UAT_PLAYWRIGHT_MODULE ?? 'playwright').chromium
  let context
  let timer
  let settle
  let fail
  const captured = new Promise((resolve, reject) => { settle = resolve; fail = reject })
  void captured.catch(() => {})
  try {
    context = await runtime.launchPersistentContext(profilePath, {
      executablePath,
      headless: true,
      chromiumSandbox: true,
      acceptDownloads: false,
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      args: ['--disable-dev-shm-usage', '--disable-background-networking', '--disable-extensions'],
    })
    context.on('response', response => {
      if (!exactUrl(response.url(), FUTURE_ROOMSTATE_URL)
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
    await page.goto(PMS_URL, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await page.waitForTimeout(1200)
    const state = await pageState(page)
    if (state !== 'ROOMSTATE_OPEN') return { state }
    timer = setTimeout(() => fail(new Error('ZHUZHE_ROOMSTATE_CAPTURE_TIMEOUT')), captureTimeoutMs)
    return await captured
  } finally {
    clearTimeout(timer)
    await context?.close().catch(() => {})
  }
}
