import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { refreshZhuzhe016Shadow } from '../../../tools/uat/zhuzhe-016-shadow-refresh.mjs'
import { loadZhuzhe016ShadowStatus } from '../../../tools/uat/zhuzhe-016-shadow-status.mjs'

const scope = {
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016', vendorHotelCode: '8061028',
}
const now = new Date('2026-11-21T08:00:00.000Z')
const browser = () => ({ pages: () => [{}], close: async () => {} })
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
  occupancyRateUnit: 'PERCENT', businessDate: '2026-11-20',
  metrics: { roomNights: '18', occupancyRate: '43.9', totalRevenue: '4000.00',
    roomRevenue: '2800.00', avgDailyRate: '155.56', revpar: '68.29' },
})

test('first failed login writes three scoped failure states without inventing zeros', async () => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-refresh-'))
  try {
    const statusPath = join(root, 'zhuzhe-016-shadow-status.json')
    const outcome = await refreshZhuzhe016Shadow({
      now, statusPath, openBrowser: async () => browser(),
      enterPms: async () => 'LOGIN_REQUIRED',
      roomstateProbe: async () => { throw new Error('must-not-run') },
    })
    assert.deepEqual(outcome, {
      roomstate: 'FAILED', orders: 'FAILED', businessDaily: 'FAILED',
    })
    const saved = loadZhuzhe016ShadowStatus(statusPath, scope, new Date())
    assert.equal(saved.state, 'SHADOW_ONLY')
    assert.equal(saved.roomstate, undefined)
    assert.equal(saved.orders, undefined)
    assert.equal(saved.businessDaily, undefined)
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
    }
    assert.deepEqual(await refreshZhuzhe016Shadow({
      ...options, roomstateProbe: async () => roomstate(),
    }), { roomstate: 'READ', orders: 'READ', businessDaily: 'READ' })
    assert.deepEqual(await refreshZhuzhe016Shadow({
      ...options, roomstateProbe: async () => ({ state: 'LOGIN_REQUIRED' }),
    }), { roomstate: 'FAILED', orders: 'READ', businessDaily: 'READ' })
    const saved = loadZhuzhe016ShadowStatus(statusPath, scope, new Date())
    assert.equal(saved.roomstate.sellableRooms, 14)
    assert.equal(saved.failures.roomstate.code, 'ZHUZHE_LOGIN_REQUIRED')
    assert.equal(saved.orders.yesterday.bookedOrderCount, 8)
    assert.equal(saved.businessDaily.finality, 'UNVERIFIED')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
