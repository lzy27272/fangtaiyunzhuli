// One-off read-only probe for hotel 016. It never executes a night audit,
// persists a response, or prints tokens, record numbers, operators or guests.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, lstatSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { enterZhuzhe016Pms } from './zhuzhe-cloud-shadow-collector.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require('/opt/sifangguan-ota/runtime/playwright/node_modules/playwright')
const HOTEL = '8061028'
const PROFILE = '/var/lib/sifangguan-ota/zhuzhe-016-browser'
const DISPLAY = ':92'
const SOCKET = '/tmp/.X11-unix/X92'
const PMS = 'https://pmsplus.zhuzher.com'
const BUSINESS = 'https://bapi.zktsoft.com/pms-gateway/hotel/business/get'
const AUDIT = 'https://bapi.zktsoft.com/pms-gateway/hotel/night/audit/pageRecords'
const MAX_PAGES = 20
const PAGE_SIZE = 30
const MAX_BYTES = 1024 * 1024
const env = { PATH: '/usr/bin:/bin', HOME: '/var/lib/sifangguan-ota', LANG: 'C.UTF-8', DISPLAY }
const fail = code => { throw new Error(code) }

const validDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}
const auditModifiedAt = value => {
  if (typeof value !== 'string') fail('AUDIT_MODIFIED_AT_INVALID')
  const text = value.trim()
  const local = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)
  const zoned = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(text)
  if (!local && !zoned) fail('AUDIT_MODIFIED_AT_INVALID')
  const date = new Date(local ? `${text.replace(' ', 'T')}+08:00` : text)
  if (Number.isNaN(date.getTime())) fail('AUDIT_MODIFIED_AT_INVALID')
  return { iso: date.toISOString(), format: local ? 'LOCAL_SHANGHAI' : 'ZONED_ISO' }
}
const yesterday = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date()).filter(x => x.type !== 'literal')
    .map(x => [x.type, Number(x.value)]))
  return new Date(Date.UTC(p.year, p.month - 1, p.day) - 86_400_000)
    .toISOString().slice(0, 10)
}
const parseBody = (request, url) => {
  if (request.url() !== url || request.method() !== 'POST') fail('REQUEST_CONTRACT_MISMATCH')
  const body = request.postDataJSON()
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || String(body.hotelCode ?? '') !== HOTEL) fail('HOTEL_SCOPE_MISMATCH')
  return body
}
const parseResponse = async response => {
  if (response.status() !== 200) fail('REPORT_HTTP_FAILED')
  const bytes = await response.body()
  try {
    if (bytes.length > MAX_BYTES) fail('REPORT_TOO_LARGE')
    const root = JSON.parse(bytes.toString('utf8'))
    if (String(root?.code) !== '200') fail('REPORT_BUSINESS_ERROR')
    return root
  } finally { bytes.fill(0) }
}
const headersFrom = async request => Object.fromEntries(
  Object.entries(await request.allHeaders()).filter(([key]) =>
    !['host', 'content-length', 'accept-encoding', 'connection'].includes(key.toLowerCase())),
)
const requestTemplate = body => {
  const allowed = new Set(['hotelCode', 'geBusinessDate', 'leBusinessDate', 'createUser', 'index', 'size'])
  if (Object.keys(body).some(key => !allowed.has(key))) fail('AUDIT_UI_FILTER_UNEXPECTED')
  return body
}
const waitForDisplay = async child => {
  for (let i = 0; i < 80; i += 1) {
    if (child.spawnError || child.exitCode !== null || child.signalCode !== null) fail('DISPLAY_EXITED')
    if (existsSync(SOCKET)) return
    await sleep(100)
  }
  fail('DISPLAY_TIMEOUT')
}
const assertPrivateProfile = () => {
  const stat = lstatSync(PROFILE)
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid()
    || (stat.mode & 0o077) !== 0) fail('PROFILE_UNSAFE')
  if (existsSync(SOCKET)) fail('DISPLAY_IN_USE')
}
const run = async () => {
  assertPrivateProfile()
  const date = yesterday()
  let xvfb
  let context
  try {
    xvfb = spawn('/usr/bin/Xvfb', [DISPLAY, '-screen', '0', '1280x800x24', '-nolisten', 'tcp', '-noreset'], {
      env, stdio: 'ignore',
    })
    xvfb.once('error', error => { xvfb.spawnError = error })
    await waitForDisplay(xvfb)
    context = await chromium.launchPersistentContext(PROFILE, {
      executablePath: '/usr/bin/google-chrome', headless: false, chromiumSandbox: true,
      acceptDownloads: false, locale: 'zh-CN', timezoneId: 'Asia/Shanghai',
      viewport: { width: 1250, height: 740 }, env,
      args: ['--disable-dev-shm-usage', '--disable-background-networking', '--disable-extensions',
        '--disable-sync', '--disable-save-password-bubble', '--no-default-browser-check', '--no-first-run'],
    })
    const page = context.pages()[0] ?? await context.newPage()
    const businessWait = page.waitForResponse(response =>
      response.url() === BUSINESS && response.request().method() === 'POST', { timeout: 20000 })
    void businessWait.catch(() => {})
    const entry = await enterZhuzhe016Pms(page, HOTEL)
    if (entry !== 'PMS_READY') fail(`ENTRY_${entry}`)
    const businessResponse = await businessWait
    parseBody(businessResponse.request(), BUSINESS)
    const businessRoot = await parseResponse(businessResponse)
    const currentBusinessDate = businessRoot?.data?.businessDate
    if (!validDate(currentBusinessDate)) fail('BUSINESS_DATE_INVALID')

    const auditWait = page.waitForRequest(request =>
      request.url() === AUDIT && request.method() === 'POST', { timeout: 20000 })
    void auditWait.catch(() => {})
    await page.goto(`${PMS}/operation/nightaudit/log`, {
      waitUntil: 'domcontentloaded', timeout: 30000,
    })
    if (new URL(page.url()).origin !== PMS
      || new URL(page.url()).pathname !== '/operation/nightaudit/log') fail('AUDIT_PAGE_UNAVAILABLE')
    const auditRequest = await auditWait
    const body = requestTemplate(parseBody(auditRequest, AUDIT))
    const headers = await headersFrom(auditRequest)
    const counts = { completed: 0, failed: 0, inProgress: 0, unknown: 0 }
    let completedAt = null
    let completedAtFormat = null
    const seen = new Set()
    let total
    let totalPage
    let responseCode
    let rowHotelCodePresent = 0
    for (let pageIndex = 1; pageIndex <= (totalPage ?? 1); pageIndex += 1) {
      if (pageIndex > MAX_PAGES) fail('AUDIT_PAGE_LIMIT')
      if (pageIndex > 1) await sleep(100)
      const payload = { ...body, hotelCode: HOTEL, geBusinessDate: date,
        leBusinessDate: date, createUser: '', index: pageIndex, size: PAGE_SIZE }
      const response = await context.request.post(AUDIT, {
        headers, data: payload, timeout: 15000, failOnStatusCode: false,
      })
      const root = await parseResponse(response)
      responseCode = String(root.code)
      const data = root.data
      if (!data || !Number.isSafeInteger(data.total) || data.total < 0
        || data.total > MAX_PAGES * PAGE_SIZE
        || !Number.isSafeInteger(data.totalPage) || data.totalPage < 0
        || data.totalPage > MAX_PAGES || !Array.isArray(data.datas)
        || data.datas.length > PAGE_SIZE) fail('AUDIT_PAGINATION_INVALID')
      if (total === undefined) {
        total = data.total
        totalPage = data.totalPage
        if (total === 0 && ![0, 1].includes(totalPage)) fail('AUDIT_PAGINATION_INVALID')
        if (total > 0 && totalPage !== Math.ceil(total / PAGE_SIZE)) fail('AUDIT_PAGINATION_INVALID')
      } else if (total !== data.total || totalPage !== data.totalPage) fail('AUDIT_PAGINATION_CHANGED')
      for (const row of data.datas) {
        if (row?.businessDate !== date) fail('AUDIT_DATE_MISMATCH')
        if (row.hotelCode !== undefined) {
          rowHotelCodePresent += 1
          if (String(row.hotelCode) !== HOTEL) fail('AUDIT_HOTEL_MISMATCH')
        }
        const id = row?.nightAuditNo
        if ((typeof id !== 'string' && typeof id !== 'number') || seen.has(String(id))) {
          fail('AUDIT_RECORD_ID_INVALID')
        }
        seen.add(String(id))
        if (row.state === 1) {
          counts.completed += 1
          const modified = auditModifiedAt(row.gmtModified)
          completedAt = modified.iso
          completedAtFormat = modified.format
        }
        else if (row.state === 2) counts.failed += 1
        else if (row.state === 0) counts.inProgress += 1
        else fail('AUDIT_STATE_UNKNOWN')
      }
    }
    if (seen.size !== total) fail('AUDIT_PAGINATION_INCOMPLETE')
    const observedAt = new Date().toISOString()
    if (completedAt && completedAt > observedAt) fail('AUDIT_MODIFIED_AT_IN_FUTURE')
    return {
      state: 'SHADOW_NIGHT_AUDIT_READ_ONLY',
      tenantId: '10000000-0000-4000-8000-000000000001',
      hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
      hotelCode: '016', vendorHotelCode: HOTEL,
      scopeVerified: true,
      businessDate: date, requestedBusinessDate: date, currentBusinessDate,
      observedAt,
      currentBusinessDateAdvanced: currentBusinessDate > date,
      recordCount: total, stateCounts: counts,
      uniqueCompletedRecord: counts.completed === 1,
      completedAuditModifiedAt: counts.completed === 1 ? completedAt : null,
      completedAuditModifiedAtFormat: counts.completed === 1 ? completedAtFormat : null,
      paginationVerified: true,
      rowHotelCodePresent, responseCode,
      finalizedCandidate: currentBusinessDate > date && counts.completed === 1,
      persisted: false,
    }
  } finally {
    await context?.close().catch(() => {})
    if (xvfb && xvfb.exitCode === null && xvfb.signalCode === null) {
      xvfb.kill('SIGTERM')
      await Promise.race([new Promise(resolve => xvfb.once('exit', resolve)), sleep(1500)])
      if (xvfb.exitCode === null && xvfb.signalCode === null) xvfb.kill('SIGKILL')
    }
  }
}

let deadline
try {
  const timeout = new Promise((_, reject) => {
    deadline = setTimeout(() => reject(new Error('PROBE_TIMEOUT')), 90000)
  })
  const result = await Promise.race([run(), timeout])
  await new Promise(resolve => process.stdout.write(`${JSON.stringify(result)}\n`, resolve))
} catch (error) {
  const code = /^(?:ENTRY_[A-Z_]+|[A-Z_]+)$/.test(String(error?.message ?? ''))
    ? error.message : 'PROBE_FAILED'
  await new Promise(resolve => process.stderr.write(`${code}\n`, resolve))
  process.exitCode = 1
} finally {
  clearTimeout(deadline)
}
