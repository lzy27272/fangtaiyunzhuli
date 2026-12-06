#!/usr/bin/env node

// Hourly, read-only 016 pilot. Only whitelisted aggregates reach the private status file.
import { createRequire } from 'node:module'
import { lstatSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  assertZhuzhe016Pilot,
  probeZhuzhe016FutureRoomstateInContext,
  zhuzhe016ProfilePath,
} from './zhuzhe-cloud-shadow-collector.mjs'
import { recoverZhuzhe016Pms } from './zhuzhe-016-auto-reauth.mjs'
import {
  probeZhuzhe016Orders,
} from './zhuzhe-order-shadow-collector.mjs'
import {
  summarizeZhuzhe016Probe,
  zhuzhe016ProbeWindow,
} from './probe-zhuzhe016-order-counts.mjs'
import { probeZhuzhe016FinalFact } from './zhuzhe-016-business-daily-probe.mjs'
import { probeZhuzhe016LiveKpi } from './zhuzhe-016-live-kpi-probe.mjs'
import {
  captureZhuzhe016BusinessContext,
  probeZhuzhe016NightAuditInContext,
} from './zhuzhe-016-nightaudit-context.mjs'
import { validateZhuzhe016NightAuditGate } from './zhuzhe-016-night-audit-gate.mjs'
import { selectZhuzhe016OrderBaseline } from './zhuzhe-016-order-activity.mjs'
import {
  loadZhuzhe016ShadowStatus,
  writeZhuzhe016ShadowStatus,
  zhuzhe016ShadowStatusPath,
} from './zhuzhe-016-shadow-status.mjs'
import {
  beginZhuzhe016ShadowRequest,
  finishZhuzhe016ShadowRequest,
  zhuzhe016ShadowRequestPaths,
} from './zhuzhe-016-shadow-request.mjs'

const HOTEL = Object.freeze({
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016',
  vendorHotelCode: '8061028',
  pmsSystemCode: 'OTHER',
  pmsSystemName: '住哲（旅智云）',
})
const HOTEL_CATALOG_PATH = join(dirname(process.env.OTA_REVIEW_DATA_PATH?.trim() || '/var/lib/sifangguan-ota/report-sources.json'), 'simulation-hotels.json')
const assertActiveHotel = catalogPath => {
  let hotels
  try { hotels = JSON.parse(readFileSync(catalogPath, 'utf8')) }
  catch { throw new Error('HOTEL_CATALOG_UNAVAILABLE') }
  if (!Array.isArray(hotels)) throw new Error('HOTEL_CATALOG_UNAVAILABLE')
  const matches = hotels.filter(hotel => hotel?.hotelId === HOTEL.hotelId)
  const [hotel] = matches
  if (matches.length !== 1 || hotel.tenantId !== HOTEL.tenantId
    || hotel.hotelCode !== HOTEL.hotelCode || hotel.pmsSystemCode !== 'OTHER'
    || !/住哲|旅智云/u.test(hotel.pmsSystemName ?? '')
    || hotel.lifecycleStatus === 'DELETED' || Object.hasOwn(hotel, 'deletedAt')
    || Object.hasOwn(hotel, 'deletedByAccountId') || Object.hasOwn(hotel, 'deleteReasonCode')) {
    throw new Error('HOTEL_RETIRED')
  }
}
const STATUS_PATH = zhuzhe016ShadowStatusPath(
  '/var/lib/sifangguan-ota/report-sources.json',
)
const REQUEST_PATHS = zhuzhe016ShadowRequestPaths(
  '/var/lib/sifangguan-ota/report-sources.json',
)
const PROFILE_PATH = zhuzhe016ProfilePath({
  hotel: HOTEL, vendorHotelCode: HOTEL.vendorHotelCode,
})
const SAFE_ERROR = /^[A-Z][A-Z0-9_]{2,63}$/u
const SECTIONS = ['liveKpi', 'roomstate', 'orders', 'businessDaily', 'nightAudit']
export const zhuzhe016RefreshExitCode = summary =>
  SECTIONS.every(section => summary?.[section] === 'FAILED') ? 1 : 0
export const zhuzhe016RefreshRequestState = summary => {
  const readCount = SECTIONS.filter(section => summary?.[section] === 'READ').length
  return readCount === SECTIONS.length ? 'SUCCEEDED'
    : readCount > 0 ? 'PARTIAL' : 'FAILED'
}
const EXPECTED_STATE = {
  liveKpi: 'SHADOW_LIVE_KPI',
  roomstate: 'SHADOW_ROOMSTATE_ONLY',
  orders: 'SHADOW_READ_ONLY',
  businessDaily: 'SHADOW_REPORT_CANDIDATE',
  nightAudit: 'SHADOW_NIGHT_AUDIT_READ_ONLY',
}

const todayInChina = (now = new Date()) => {
  const fields = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).filter(part => part.type !== 'literal')
    .map(part => [part.type, part.value]))
  return `${fields.year}-${fields.month}-${fields.day}`
}
export const zhuzhe016RefreshErrorCode = error => {
  const message = String(error?.message ?? '')
  if (SAFE_ERROR.test(message)) return message
  if (/XAUTHORITY|X server|X11|display/iu.test(message)) {
    return 'ZHUZHE_BROWSER_DISPLAY_FAILED'
  }
  if (/sandbox|namespace|zygote|setuid/iu.test(message)) {
    return 'ZHUZHE_BROWSER_SANDBOX_FAILED'
  }
  if (/EACCES|EPERM|permission denied/iu.test(message)) {
    return 'ZHUZHE_BROWSER_PERMISSION_FAILED'
  }
  if (/browser.*launch|executable|ENOENT/iu.test(message)) {
    return 'ZHUZHE_BROWSER_LAUNCH_FAILED'
  }
  return 'ZHUZHE_SHADOW_REFRESH_FAILED'
}
const safeError = zhuzhe016RefreshErrorCode
const initialStatus = now => ({
  schemaVersion: 1,
  tenantId: HOTEL.tenantId, hotelId: HOTEL.hotelId,
  hotelCode: HOTEL.hotelCode, vendorHotelCode: HOTEL.vendorHotelCode,
  updatedAt: now.toISOString(),
})
const privateProfile = path => {
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.isSymbolicLink()
    || typeof process.getuid !== 'function' || stat.uid !== process.getuid()
    || (stat.mode & 0o077) !== 0) {
    throw new Error('ZHUZHE_PROFILE_UNSAFE')
  }
}

export const refreshZhuzhe016Shadow = async ({
  chromium, now = new Date(), openBrowser,
  recoverPms = recoverZhuzhe016Pms,
  liveKpiProbe = probeZhuzhe016LiveKpi,
  roomstateProbe = probeZhuzhe016FutureRoomstateInContext,
  orderProbe = probeZhuzhe016Orders,
  reportProbe = probeZhuzhe016FinalFact,
  auditProbe = probeZhuzhe016NightAuditInContext,
  confirmReport = validateZhuzhe016NightAuditGate,
  statusPath = STATUS_PATH,
  hotelCatalogPath = HOTEL_CATALOG_PATH,
}) => {
  const assertActive = () => assertActiveHotel(hotelCatalogPath)
  assertActive()
  assertZhuzhe016Pilot(HOTEL, HOTEL.vendorHotelCode)
  const existing = loadZhuzhe016ShadowStatus(statusPath, HOTEL, now)
  if (existing.state === 'INVALID') throw new Error('ZHUZHE_SHADOW_STATUS_INVALID')
  let current = existing.state === 'NOT_RUN' ? initialStatus(now) : existing
  const result = {}
  const persist = (section, data, error = null) => {
    assertActive()
    const at = new Date()
    const next = { ...current, updatedAt: at.toISOString() }
    if (error) {
      next.failures = {
        ...current.failures,
        [section]: { at: at.toISOString(), code: safeError(error) },
      }
    } else {
      if (data?.state !== EXPECTED_STATE[section]
        && !(section === 'businessDaily' && data?.state === 'SHADOW_NIGHT_AUDIT_CONFIRMED')) {
        const state = String(data?.state ?? '')
        throw new Error(SAFE_ERROR.test(state)
          ? `ZHUZHE_${state}` : 'ZHUZHE_SHADOW_RESPONSE_INVALID')
      }
      if (data?.tenantId !== HOTEL.tenantId || data?.hotelId !== HOTEL.hotelId
        || (section !== 'roomstate' && data?.hotelCode !== HOTEL.hotelCode)
        || (section === 'roomstate' && data?.hotelCode !== undefined
          && data.hotelCode !== HOTEL.hotelCode)
        || (section !== 'orders' && data?.vendorHotelCode !== HOTEL.vendorHotelCode)) {
        throw new Error('ZHUZHE_SHADOW_SCOPE_MISMATCH')
      }
      next[section] = {
        ...data, tenantId: HOTEL.tenantId, hotelId: HOTEL.hotelId,
        hotelCode: HOTEL.hotelCode, vendorHotelCode: HOTEL.vendorHotelCode,
        observedAt: at.toISOString(),
      }
      next.failures = { ...current.failures }
      delete next.failures[section]
    }
    const previousRoomstate = section === 'roomstate' && !error ? current.roomstate ?? null : undefined
    current = writeZhuzhe016ShadowStatus(statusPath, next, at, { previousRoomstate })
    result[section] = error ? 'FAILED' : 'READ'
  }
  let context
  let page
  let businessContext = null
  let businessContextError = null
  try {
    context = await openBrowser(chromium)
    page = context.pages()[0] ?? await context.newPage()
    const pendingBusiness = context.waitForEvent('response', {
      predicate: response => {
        if (response.url() !== 'https://bapi.zktsoft.com/pms-gateway/hotel/business/get'
          || response.request().method() !== 'POST') return false
        try {
          return String(response.request().postDataJSON()?.hotelCode)
            === HOTEL.vendorHotelCode
        } catch { return false }
      },
      timeout: 180_000,
    })
    void pendingBusiness.catch(() => {})
    assertActive()
    const recovered = await recoverPms({ page, now })
    if (recovered?.state !== 'PMS_READY') {
      throw new Error(`ZHUZHE_${recovered?.state ?? 'RECOVERY_INVALID'}`)
    }
    page = recovered.page
    if (!page?.goto || page.context() !== context) {
      throw new Error('ZHUZHE_RECOVERY_PAGE_INVALID')
    }
    let remainingTimeout
    try {
      const businessResponse = await Promise.race([
        pendingBusiness.catch(() => null),
        new Promise(resolve => {
          remainingTimeout = setTimeout(() => resolve(null), 15_000)
        }),
      ])
      if (businessResponse) {
        try {
          businessContext = await captureZhuzhe016BusinessContext({
            response: businessResponse, hotel: HOTEL,
          })
        } catch (error) { businessContextError = error }
      }
    } finally { clearTimeout(remainingTimeout) }
  } catch (error) {
    await context?.close().catch(() => {})
    for (const section of SECTIONS) persist(section, null, error)
    return result
  }
  try {
    const today = todayInChina(now)
    const window = zhuzhe016ProbeWindow(today)
    const probes = [
      ['liveKpi', async () => {
        if (!businessContext) {
          throw businessContextError ?? new Error('ZHUZHE_BUSINESS_CONTEXT_MISSING')
        }
        const data = await liveKpiProbe({ context, page, hotel: HOTEL, businessContext, now })
        if (data?.businessDate !== businessContext.businessDate) {
          throw new Error('ZHUZHE_LIVE_KPI_BUSINESS_DATE_MISMATCH')
        }
        return data
      }],
      ['roomstate', () => roomstateProbe({
        context, page, hotel: HOTEL, vendorHotelCode: HOTEL.vendorHotelCode,
        reportDate: today,
      })],
      ['orders', async () => {
        const raw = await orderProbe({
          context, page, hotel: HOTEL, vendorHotelCode: HOTEL.vendorHotelCode,
          startDate: window.startDate, endDate: window.endDate,
          businessDate: businessContext?.businessDate === today ? today : undefined,
          orderKeySecret: process.env.OTA_REVIEW_PSEUDONYM_SECRET_KEY,
        })
        if (raw?.state !== 'SHADOW_ORDER_COUNTS_ONLY') {
          throw new Error(raw?.state === 'LOGIN_OR_SHIFT_REQUIRED'
            ? 'ZHUZHE_LOGIN_OR_SHIFT_REQUIRED' : 'ZHUZHE_ORDER_RESPONSE_INVALID')
        }
        if (raw.tenantId !== HOTEL.tenantId || raw.hotelId !== HOTEL.hotelId) {
          throw new Error('ZHUZHE_ORDER_SCOPE_MISMATCH')
        }
        const currentDay = raw.currentDay ?? current.orders?.currentDay
        const orderBaseline = raw.currentDay
          ? selectZhuzhe016OrderBaseline(current.orders, raw.currentDay)
          : current.orders?.orderBaseline
        const currentDayFailure = raw.currentDayFailure ? {
          code: safeError(new Error(raw.currentDayFailure)), at: new Date().toISOString(),
        } : raw.currentDay ? undefined : current.orders?.currentDayFailure
        return { ...summarizeZhuzhe016Probe(raw, window),
          ...(currentDay ? { currentDay } : {}),
          ...(orderBaseline ? { orderBaseline } : {}),
          ...(currentDayFailure ? { currentDayFailure } : {}),
          tenantId: raw.tenantId, hotelId: raw.hotelId }
      }],
      ['businessDaily', () => reportProbe({ context, page, hotel: HOTEL, now })],
    ]
    let currentReport = null
    for (const [section, run] of probes) {
      try {
        assertActive()
        const data = await run()
        persist(section, data)
        if (section === 'businessDaily') currentReport = data
      }
      catch (error) { persist(section, null, error) }
    }
    try {
      if (!businessContext) {
        throw businessContextError ?? new Error('ZHUZHE_BUSINESS_CONTEXT_MISSING')
      }
      assertActive()
      const audit = await auditProbe({ context, page, businessContext, hotel: HOTEL, now })
      persist('nightAudit', audit)
      if (currentReport) {
        try { persist('businessDaily', confirmReport({ candidate: currentReport, audit })) }
        catch (error) { persist('nightAudit', null, error) }
      }
    } catch (error) { persist('nightAudit', null, error) }
    return result
  } finally { await context.close().catch(() => {}) }
}

const openBrowser = async chromium => {
  privateProfile(PROFILE_PATH)
  if (typeof process.env.DISPLAY !== 'string'
    || !/^:[0-9]{1,3}$/u.test(process.env.DISPLAY)) {
    throw new Error('ZHUZHE_DISPLAY_REQUIRED')
  }
  const xauthority = process.env.XAUTHORITY
  if (typeof xauthority !== 'string'
    || !/^\/(?:tmp|var\/tmp)\/xvfb-run\.[^/\u0000\r\n]+\/Xauthority$/u.test(xauthority)) {
    throw new Error('ZHUZHE_XAUTHORITY_REQUIRED')
  }
  try {
    const authFile = lstatSync(xauthority)
    if (!authFile.isFile() || authFile.isSymbolicLink()
      || typeof process.getuid !== 'function' || authFile.uid !== process.getuid()
      || (authFile.mode & 0o077) !== 0) {
      throw new Error('ZHUZHE_XAUTHORITY_UNSAFE')
    }
  } catch { throw new Error('ZHUZHE_XAUTHORITY_UNSAFE') }
  return chromium.launchPersistentContext(PROFILE_PATH, {
    executablePath: '/usr/bin/google-chrome', headless: false,
    chromiumSandbox: true, acceptDownloads: false,
    locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
    viewport: { width: 1250, height: 740 },
    env: {
      PATH: '/usr/bin:/bin', HOME: '/var/lib/sifangguan-ota',
      LANG: 'C.UTF-8', DISPLAY: process.env.DISPLAY,
      XAUTHORITY: xauthority,
    },
    args: [
      '--disable-dev-shm-usage', '--disable-background-networking',
      '--disable-extensions', '--disable-sync', '--disable-save-password-bubble',
      '--no-default-browser-check', '--no-first-run',
    ],
  })
}

if (process.argv[1]?.endsWith('/zhuzhe-016-shadow-refresh.mjs')) {
  let request = null
  try {
    assertActiveHotel(HOTEL_CATALOG_PATH)
    request = beginZhuzhe016ShadowRequest(REQUEST_PATHS)
    const require = createRequire(import.meta.url)
    const { chromium } = require('/opt/sifangguan-ota/runtime/playwright/node_modules/playwright')
    const summary = await refreshZhuzhe016Shadow({ chromium, openBrowser })
    const state = zhuzhe016RefreshRequestState(summary)
    assertActiveHotel(HOTEL_CATALOG_PATH)
    if (request) finishZhuzhe016ShadowRequest(REQUEST_PATHS, request, state, {
      ...(state === 'SUCCEEDED' ? {} : {
        errorCode: state === 'PARTIAL'
          ? 'ZHUZHE_SHADOW_PARTIAL_FAILURE'
          : 'ZHUZHE_SHADOW_ALL_SECTIONS_FAILED',
      }),
    })
    process.stdout.write(`${JSON.stringify({
      event: 'ZHUZHE_SHADOW_REFRESH', requestId: request?.id ?? null,
      requestState: request ? state : null, ...summary,
    })}\n`)
    process.exitCode = zhuzhe016RefreshExitCode(summary)
  } catch (error) {
    if (error?.message !== 'HOTEL_RETIRED') {
      if (request) {
        try {
          finishZhuzhe016ShadowRequest(REQUEST_PATHS, request, 'FAILED', {
            errorCode: safeError(error),
          })
        } catch { /* Keep the original safe failure code in the journal. */ }
      }
      process.stderr.write(`${safeError(error)}\n`)
      process.exitCode = 1
    }
  }
}
