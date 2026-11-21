#!/usr/bin/env node

// One-off, read-only shadow probe. Run as the owner of the existing 016 browser
// profile. It does not write hotel data, reports or credentials.
import { lstatSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { probeZhuzhe016Orders } from './zhuzhe-order-shadow-collector.mjs'

const PROFILE = '/var/lib/sifangguan-ota/zhuzhe-016-browser'
const HOTEL = Object.freeze({
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016',
  pmsSystemCode: 'OTHER',
  pmsSystemName: '住哲（旅智云）',
})

export const zhuzhe016ProbeWindow = (today) => {
  if (typeof today !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(today)
    || Number.isNaN(Date.parse(`${today}T00:00:00Z`))
    || new Date(`${today}T00:00:00Z`).toISOString().slice(0, 10) !== today) {
    throw new Error('ZHUZHE_ORDER_TODAY_INVALID')
  }
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000)
    .toISOString().slice(0, 10)
  const monthStart = `${today.slice(0, 7)}-01`
  return {
    yesterday,
    monthStart,
    startDate: yesterday < monthStart ? yesterday : monthStart,
    endDate: yesterday,
    monthHasCompletedDay: yesterday >= monthStart,
  }
}

const shanghaiToday = () => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).map(part => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

const localCdpEndpoint = value => {
  if (!value) return null
  const url = new URL(value)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1'
    || !/^92\d{2}$/u.test(url.port) || url.pathname !== '/'
    || url.search || url.hash || url.username || url.password) {
    throw new Error('ZHUZHE_ORDER_CDP_ENDPOINT_INVALID')
  }
  return url.href
}

const assertPrivateProfile = () => {
  const stat = lstatSync(PROFILE)
  if (!stat.isDirectory() || stat.isSymbolicLink()
    || (stat.mode & 0o077) !== 0
    || typeof process.getuid !== 'function' || stat.uid !== process.getuid()) {
    throw new Error('ZHUZHE_ORDER_PROFILE_UNSAFE')
  }
}

const chromeExecutable = () => {
  const candidate = process.env.ZHUZHE016_CHROME
    || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
      .find(existsSync)
  if (!candidate || !existsSync(candidate)) {
    throw new Error('ZHUZHE_ORDER_CHROME_UNAVAILABLE')
  }
  return candidate
}

const sum = rows => rows.reduce((total, row) => total + row.count, 0)

export const summarizeZhuzhe016Probe = (result, window) => {
  if (result?.state !== 'SHADOW_ORDER_COUNTS_ONLY') {
    throw new Error('ZHUZHE_ORDER_LOGIN_OR_SHIFT_REQUIRED')
  }
  const bookingDateCounts = result.bookingDateCounts
  const checkinDateStatusQualifiedCounts = result.checkinDateStatusQualifiedCounts
  const bookedYesterday = bookingDateCounts.find(row => row.date === window.yesterday)?.count
  const checkedInYesterday = checkinDateStatusQualifiedCounts.find(row => row.date === window.yesterday)?.count
  if (!Number.isSafeInteger(bookedYesterday) || !Number.isSafeInteger(checkedInYesterday)) {
    throw new Error('ZHUZHE_ORDER_YESTERDAY_MISSING')
  }
  const monthBooking = bookingDateCounts.filter(row => row.date >= window.monthStart)
  const monthCheckin = checkinDateStatusQualifiedCounts.filter(row => row.date >= window.monthStart)
  return {
    state: 'SHADOW_READ_ONLY', hotelCode: '016',
    yesterday: {
      date: window.yesterday,
      bookedOrderCount: bookedYesterday,
      checkinDateStatusQualifiedOrderCount: checkedInYesterday,
    },
    monthToYesterday: {
      startDate: window.monthStart,
      endDate: window.monthHasCompletedDay ? window.yesterday : null,
      bookedOrderCount: sum(monthBooking),
      checkinDateStatusQualifiedOrderCount: sum(monthCheckin),
      bookingDateCounts: monthBooking,
      checkinDateStatusQualifiedCounts: monthCheckin,
    },
    schema: result.schema,
    persisted: false,
  }
}

const run = async () => {
  const window = zhuzhe016ProbeWindow(shanghaiToday())
  const require = createRequire(import.meta.url)
  const { chromium } = require(process.env.UAT_PLAYWRIGHT_MODULE
    || '/opt/sifangguan-ota/runtime/playwright/node_modules/playwright')
  const endpoint = localCdpEndpoint(process.env.ZHUZHE016_CDP_ENDPOINT)
  let context
  let launched = false
  if (endpoint) {
    const browser = await chromium.connectOverCDP(endpoint)
    if (browser.contexts().length !== 1) {
      throw new Error('ZHUZHE_ORDER_BROWSER_CONTEXT_AMBIGUOUS')
    }
    context = browser.contexts()[0]
  } else {
    assertPrivateProfile()
    if (!process.env.DISPLAY) throw new Error('ZHUZHE_ORDER_DISPLAY_REQUIRED')
    context = await chromium.launchPersistentContext(PROFILE, {
      headless: false,
      executablePath: chromeExecutable(),
      locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
      acceptDownloads: false,
      args: ['--disable-dev-shm-usage', '--no-first-run'],
    })
    launched = true
  }
  try {
    const result = await probeZhuzhe016Orders({
      hotel: HOTEL, vendorHotelCode: '8061028',
      startDate: window.startDate, endDate: window.endDate, context,
    })
    return summarizeZhuzhe016Probe(result, window)
  } finally {
    if (launched) await context.close().catch(() => {})
    // A CDP attachment is left to process exit, avoiding closure of the
    // merchant's already running browser.
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const result = await run()
    await new Promise(resolve => process.stdout.write(`${JSON.stringify(result)}\n`, resolve))
    process.exit(0)
  } catch (error) {
    const code = /^ZHUZHE_ORDER_[A-Z_]+$/u.test(String(error?.message ?? ''))
      ? error.message : 'ZHUZHE_ORDER_PROBE_FAILED'
    await new Promise(resolve => process.stderr.write(`${code}\n`, resolve))
    process.exit(1)
  }
}
