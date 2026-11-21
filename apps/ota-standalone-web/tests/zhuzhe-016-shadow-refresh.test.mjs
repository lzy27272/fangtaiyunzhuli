import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  refreshZhuzhe016Shadow,
  zhuzhe016RefreshExitCode,
} from '../../../tools/uat/zhuzhe-016-shadow-refresh.mjs'
import { loadZhuzhe016ShadowStatus } from '../../../tools/uat/zhuzhe-016-shadow-status.mjs'

const scope = {
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016', vendorHotelCode: '8061028',
}
const now = new Date('2026-11-21T08:00:00.000Z')
const browser = () => ({
  pages: () => [{}],
  waitForEvent: async () => ({ request: () => ({ method: () => 'POST' }) }),
  close: async () => {},
})
const roomstate = () => ({
  ...scope, state: 'SHADOW_ROOMSTATE_ONLY', reportDate: '2026-11-21',
  roomTypeCount: 7, physicalRooms: 41, sellableRooms: 14, occupiedRooms: 27,
})
const orders = () => ({
  state: 'SHADOW_ORDER_COUNTS_ONLY', tenantId: scope.tenantId, hotelId: scope.hotelId,
  bookingDateCounts: [{ date: '2026-11-20', count: 8 }],
  checkinDateStatusQualifiedCounts: [{ date: '2026-11-20', count: 5 }],
  schema: { checkinDateMeaning: 'UNVERIFIED', refundAndTerminationExclusion: 'UNVERIFIED' },
})
const report = () => ({
  ...scope, state: 'SHADOW_REPORT_CANDIDATE',
  source: 'ZHUZHE_BUSINESS_DAILY', finality: 'UNVERIFIED',
  observedAt: new Date().toISOString(),
  occupancyRateUnit: 'PERCENT', businessDate: '2026-11-20',
  metrics: { roomNights: '18', occupancyRate: '43.9', totalRevenue: '4000.00',
    roomRevenue: '2800.00', avgDailyRate: '155.56', revpar: '68.29' },
})
const audit = () => ({
  ...scope, state: 'SHADOW_NIGHT_AUDIT_READ_ONLY', scopeVerified: true,
  paginationVerified: true, observedAt: new Date().toISOString(),
  businessDate: '2026-11-20', requestedBusinessDate: '2026-11-20',
  currentBusinessDate: '2026-11-21', currentBusinessDateAdvanced: true,
  recordCount: 1, stateCounts: { completed: 1, failed: 0, inProgress: 0, unknown: 0 },
  uniqueCompletedRecord: true, completedAuditModifiedAt: '2026-11-20T16:00:00.000Z',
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

test('first failed login writes four scoped failure states without inventing zeros', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-refresh-'))
  try {
    const statusPath = join(root, 'zhuzhe-016-shadow-status.json')
    const outcome = await refreshZhuzhe016Shadow({
      now, statusPath, openBrowser: async () => browser(),
      enterPms: async () => 'LOGIN_REQUIRED',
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
      enterPms: async () => 'PMS_READY',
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
      enterPms: async () => 'PMS_READY',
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
