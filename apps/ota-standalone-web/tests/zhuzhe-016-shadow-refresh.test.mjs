import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  refreshZhuzhe016Shadow,
  zhuzhe016RefreshErrorCode,
  zhuzhe016RefreshExitCode,
} from '../../../tools/uat/zhuzhe-016-shadow-refresh.mjs'
import { loadZhuzhe016ShadowStatus } from '../../../tools/uat/zhuzhe-016-shadow-status.mjs'

const scope = {
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016', vendorHotelCode: '8061028',
}
const now = new Date()
const chinaDate = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
}).formatToParts(now).filter(part => part.type !== 'literal')
  .map(part => [part.type, part.value]))
const today = `${chinaDate.year}-${chinaDate.month}-${chinaDate.day}`
const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000)
  .toISOString().slice(0, 10)
const browser = ({ expireBodyOnNavigation = false, bodyUnavailable = false } = {}) => {
  let navigated = false
  const businessResponse = hotelCode => ({
    url: () => 'https://bapi.zktsoft.com/pms-gateway/hotel/business/get',
    request: () => ({
      url: () => 'https://bapi.zktsoft.com/pms-gateway/hotel/business/get',
      method: () => 'POST', postDataJSON: () => ({ hotelCode }),
    }),
    status: () => 200,
    body: async () => {
      if (bodyUnavailable) throw new Error('private-browser-detail')
      if (expireBodyOnNavigation && navigated) throw new Error('private-browser-detail')
      return Buffer.from(JSON.stringify({ code: 200, data: { businessDate: today } }))
    },
  })
  const context = {
    waitForEvent: async (event, options) => {
      assert.equal(event, 'response')
      assert.equal(options.predicate(businessResponse('other-hotel')), false)
      assert.equal(options.predicate(businessResponse('8061028')), true)
      return businessResponse('8061028')
    },
    close: async () => {},
  }
  const page = { goto: async () => { navigated = true }, context: () => context }
  context.pages = () => [page]
  return context
}

test('night audit uses early verified business date after later navigations invalidate response body', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-refresh-'))
  try {
    let received
    const outcome = await refreshZhuzhe016Shadow({
      now, statusPath: join(root, 'zhuzhe-016-shadow-status.json'),
      openBrowser: async () => browser({ expireBodyOnNavigation: true }),
      recoverPms: ready,
      roomstateProbe: async ({ page }) => { await page.goto('about:blank'); return roomstate() },
      orderProbe: async () => orders(), reportProbe: async () => report(),
      auditProbe: async args => { received = args; return audit() },
    })
    assert.equal(outcome.nightAudit, 'READ')
    assert.equal(outcome.businessDaily, 'READ')
    assert.deepEqual(received.businessContext, {
      state: 'ZHUZHE_BUSINESS_CONTEXT_VERIFIED', ...scope, businessDate: today,
    })
    assert.equal('businessResponse' in received, false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('business response failure leaves independent sections readable and exposes only a fixed night audit code', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-refresh-'))
  try {
    const statusPath = join(root, 'zhuzhe-016-shadow-status.json')
    const outcome = await refreshZhuzhe016Shadow({
      now, statusPath, openBrowser: async () => browser({ bodyUnavailable: true }),
      recoverPms: ready,
      roomstateProbe: async () => roomstate(),
      orderProbe: async () => orders(), reportProbe: async () => report(),
      auditProbe: async () => { throw new Error('must-not-run') },
    })
    assert.deepEqual(outcome, {
      roomstate: 'READ', orders: 'READ', businessDaily: 'READ', nightAudit: 'FAILED',
    })
    const saved = loadZhuzhe016ShadowStatus(statusPath, scope, new Date())
    assert.equal(saved.failures.nightAudit.code, 'AUDIT_BUSINESS_CONTEXT_BODY_UNAVAILABLE')
    assert.doesNotMatch(JSON.stringify(saved), /private-browser-detail/u)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
const ready = async ({ page }) => ({ state: 'PMS_READY', page })
const roomstate = () => ({
  ...scope, state: 'SHADOW_ROOMSTATE_ONLY', reportDate: today,
  roomTypeCount: 7, physicalRooms: 41, sellableRooms: 14, occupiedRooms: 27,
})
const orders = () => ({
  state: 'SHADOW_ORDER_COUNTS_ONLY', tenantId: scope.tenantId, hotelId: scope.hotelId,
  bookingDateCounts: [{ date: yesterday, count: 8 }],
  checkinDateStatusQualifiedCounts: [{ date: yesterday, count: 5 }],
  schema: { checkinDateMeaning: 'UNVERIFIED', refundAndTerminationExclusion: 'UNVERIFIED' },
})
const report = () => ({
  ...scope, state: 'SHADOW_REPORT_CANDIDATE',
  source: 'ZHUZHE_BUSINESS_DAILY', finality: 'UNVERIFIED',
  observedAt: new Date().toISOString(),
  occupancyRateUnit: 'PERCENT', businessDate: yesterday,
  metrics: { roomNights: '18', occupancyRate: '43.9', totalRevenue: '4000.00',
    roomRevenue: '2800.00', avgDailyRate: '155.56', revpar: '68.29' },
})
const audit = () => ({
  ...scope, state: 'SHADOW_NIGHT_AUDIT_READ_ONLY', scopeVerified: true,
  paginationVerified: true, observedAt: new Date().toISOString(),
  businessDate: yesterday, requestedBusinessDate: yesterday,
  currentBusinessDate: today, currentBusinessDateAdvanced: true,
  recordCount: 1, stateCounts: { completed: 1, failed: 0, inProgress: 0, unknown: 0 },
  uniqueCompletedRecord: true,
  completedAuditModifiedAt: `${yesterday}T00:00:00.000Z`,
  completedAuditModifiedAtFormat: 'LOCAL_SHANGHAI',
})

test('service exits nonzero when all four probes fail, but allows partial success', () => {
  assert.equal(zhuzhe016RefreshExitCode({
    roomstate: 'FAILED', orders: 'FAILED', businessDaily: 'FAILED', nightAudit: 'FAILED',
  }), 1)
  assert.equal(zhuzhe016RefreshExitCode({
    roomstate: 'READ', orders: 'FAILED', businessDaily: 'FAILED', nightAudit: 'FAILED',
  }), 0)
})

test('browser startup errors become fixed codes without exposing diagnostic text', () => {
  assert.equal(zhuzhe016RefreshErrorCode(new Error(
    'BrowserType.launchPersistentContext: Missing X server or DISPLAY',
  )), 'ZHUZHE_BROWSER_DISPLAY_FAILED')
  assert.equal(zhuzhe016RefreshErrorCode(new Error(
    'No usable sandbox! See https://example.invalid/details',
  )), 'ZHUZHE_BROWSER_SANDBOX_FAILED')
  assert.equal(zhuzhe016RefreshErrorCode(new Error(
    'EACCES: permission denied',
  )), 'ZHUZHE_BROWSER_PERMISSION_FAILED')
  assert.equal(zhuzhe016RefreshErrorCode(new Error(
    'BrowserType.launchPersistentContext: browser launch failed',
  )), 'ZHUZHE_BROWSER_LAUNCH_FAILED')
})

test('shadow service can decrypt configured credentials without passing the key to Chrome', () => {
  const service = readFileSync(new URL(
    '../../../infra/ota-standalone-server/systemd/sifangguan-zhuzhe016-shadow.service',
    import.meta.url,
  ), 'utf8')
  const runner = readFileSync(new URL(
    '../../../tools/uat/zhuzhe-016-shadow-refresh.mjs', import.meta.url,
  ), 'utf8')
  assert.match(service, /^EnvironmentFile=\/etc\/sifangguan-ota\/runtime\.env$/mu)
  assert.match(runner, /env:\s*\{\s*PATH: '[^']+', HOME: '[^']+',\s*LANG: '[^']+', DISPLAY: process\.env\.DISPLAY/u)
  assert.match(runner, /XAUTHORITY: xauthority/u)
  assert.match(runner, /ZHUZHE_XAUTHORITY_REQUIRED/u)
  assert.doesNotMatch(runner, /env:\s*\{\s*\.\.\.process\.env/u)
})

test('first failed login writes four scoped failure states without inventing zeros', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-refresh-'))
  try {
    const statusPath = join(root, 'zhuzhe-016-shadow-status.json')
    const outcome = await refreshZhuzhe016Shadow({
      now, statusPath, openBrowser: async () => browser(),
      recoverPms: async ({ page }) => ({ state: 'LOGIN_REQUIRED', page }),
      roomstateProbe: async () => { throw new Error('must-not-run') },
    })
    assert.deepEqual(outcome, {
      roomstate: 'FAILED', orders: 'FAILED', businessDaily: 'FAILED', nightAudit: 'FAILED',
    })
    const saved = loadZhuzhe016ShadowStatus(statusPath, scope, new Date())
    assert.equal(saved.state, 'SHADOW_ONLY')
    assert.equal(saved.roomstate, undefined)
    assert.equal(saved.orders, undefined)
    assert.equal(saved.businessDaily, undefined)
    assert.equal(saved.nightAudit, undefined)
    assert.equal(saved.failures.orders.code, 'ZHUZHE_LOGIN_REQUIRED')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('failed refresh preserves old section while other verified sections update', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-refresh-'))
  try {
    const statusPath = join(root, 'zhuzhe-016-shadow-status.json')
    const options = {
      now, statusPath, openBrowser: async () => browser(),
      recoverPms: ready,
      orderProbe: async () => orders(), reportProbe: async () => report(),
      auditProbe: async () => audit(),
    }
    assert.deepEqual(await refreshZhuzhe016Shadow({
      ...options, roomstateProbe: async () => roomstate(),
    }), { roomstate: 'READ', orders: 'READ', businessDaily: 'READ', nightAudit: 'READ' })
    assert.deepEqual(await refreshZhuzhe016Shadow({
      ...options, roomstateProbe: async () => ({ state: 'LOGIN_REQUIRED' }),
    }), { roomstate: 'FAILED', orders: 'READ', businessDaily: 'READ', nightAudit: 'READ' })
    const saved = loadZhuzhe016ShadowStatus(statusPath, scope, new Date())
    assert.equal(saved.roomstate.sellableRooms, 14)
    assert.equal(saved.failures.roomstate.code, 'ZHUZHE_LOGIN_REQUIRED')
    assert.equal(saved.orders.yesterday.bookedOrderCount, 8)
    assert.equal(saved.businessDaily.finality, 'NIGHT_AUDIT_CONFIRMED')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('night audit gate failure leaves the new report as an unverified candidate', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-refresh-'))
  try {
    const statusPath = join(root, 'zhuzhe-016-shadow-status.json')
    const incomplete = {
      ...audit(), recordCount: 0, uniqueCompletedRecord: false,
      stateCounts: { completed: 0, failed: 0, inProgress: 0, unknown: 0 },
      completedAuditModifiedAt: null, completedAuditModifiedAtFormat: null,
    }
    const outcome = await refreshZhuzhe016Shadow({
      now, statusPath, openBrowser: async () => browser(),
      recoverPms: ready,
      roomstateProbe: async () => roomstate(),
      orderProbe: async () => orders(), reportProbe: async () => report(),
      auditProbe: async () => incomplete,
    })
    assert.equal(outcome.nightAudit, 'FAILED')
    const saved = loadZhuzhe016ShadowStatus(statusPath, scope, new Date())
    assert.equal(saved.businessDaily.finality, 'UNVERIFIED')
    assert.equal(saved.businessDaily.state, 'SHADOW_REPORT_CANDIDATE')
    assert.equal(saved.failures.nightAudit.code, 'AUDIT_NOT_UNIQUE_COMPLETE')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('recovered official PMS tab is passed to every read-only probe', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-refresh-'))
  try {
    const context = browser()
    const nextPage = { goto: async () => {}, context: () => context }
    const probePages = []
    const outcome = await refreshZhuzhe016Shadow({
      now, statusPath: join(root, 'zhuzhe-016-shadow-status.json'),
      openBrowser: async () => context,
      recoverPms: async () => ({ state: 'PMS_READY', page: nextPage }),
      roomstateProbe: async ({ page }) => { probePages.push(page); return roomstate() },
      orderProbe: async ({ page }) => { probePages.push(page); return orders() },
      reportProbe: async ({ page }) => { probePages.push(page); return report() },
      auditProbe: async ({ page }) => { probePages.push(page); return audit() },
    })
    assert.equal(outcome.nightAudit, 'READ')
    assert.deepEqual(probePages, [nextPage, nextPage, nextPage, nextPage])
  } finally { rmSync(root, { recursive: true, force: true }) }
})
