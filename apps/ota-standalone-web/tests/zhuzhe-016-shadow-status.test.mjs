import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  loadZhuzhe016ShadowStatus,
  normalizeZhuzhe016ShadowStatus,
  writeZhuzhe016ShadowStatus,
} from '../../../tools/uat/zhuzhe-016-shadow-status.mjs'

const scope = {
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016', vendorHotelCode: '8061028',
}
const now = new Date('2026-11-21T08:00:00.000Z')
const candidate = () => ({
  schemaVersion: 1, ...scope, updatedAt: '2026-11-21T07:00:00.000Z',
  roomstate: {
    ...scope, state: 'SHADOW_ROOMSTATE_ONLY',
    observedAt: '2026-11-21T07:00:00.000Z', reportDate: '2026-11-21',
    roomTypeCount: 7, physicalRooms: 41, sellableRooms: 14, occupiedRooms: 27,
    guestName: 'do-not-store', roomTypes: [{ roomTypeName: 'do-not-store' }],
  },
  orders: {
    ...scope, state: 'SHADOW_READ_ONLY', persisted: false,
    observedAt: '2026-11-21T06:00:00.000Z',
    schema: { checkinDateMeaning: 'UNVERIFIED', refundAndTerminationExclusion: 'UNVERIFIED' },
    yesterday: { date: '2026-11-20', bookedOrderCount: 8,
      checkinDateStatusQualifiedOrderCount: 5, guestName: 'do-not-store' },
    monthToYesterday: { startDate: '2026-11-01', endDate: '2026-11-20',
      bookedOrderCount: 80, checkinDateStatusQualifiedOrderCount: 57,
      bookingDateCounts: [{ orderNo: 'do-not-store' }] },
  },
  businessDaily: {
    ...scope, state: 'SHADOW_REPORT_CANDIDATE',
    source: 'ZHUZHE_BUSINESS_DAILY', finality: 'UNVERIFIED',
    observedAt: '2026-11-21T06:00:00.000Z', businessDate: '2026-11-20',
    occupancyRateUnit: 'PERCENT',
    metrics: { roomNights: '18', occupancyRate: '43.9', totalRevenue: '4000.00',
      roomRevenue: '2800.00', avgDailyRate: '155.56', revpar: '68.29' },
    rawResponse: 'do-not-store',
  },
})

test('keeps only fixed 016 aggregates and computes independent staleness', () => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-'))
  try {
    const path = join(root, 'zhuzhe-016-shadow-status.json')
    writeZhuzhe016ShadowStatus(path, candidate(), now)
    const stored = readFileSync(path, 'utf8')
    assert.doesNotMatch(stored, /do-not-store|guestName|roomTypeName|orderNo|rawResponse/u)
    const current = loadZhuzhe016ShadowStatus(path, scope, now)
    assert.equal(current.state, 'SHADOW_ONLY')
    assert.equal(current.roomstate.sellableRooms, 14)
    assert.equal(current.roomstate.stale, false)
    assert.equal(current.orders.stale, false)
    assert.equal(current.businessDaily.stale, false)
    const later = loadZhuzhe016ShadowStatus(
      path, scope, new Date('2026-11-21T11:01:00.000Z'),
    )
    assert.equal(later.roomstate.stale, true)
    assert.equal(later.orders.stale, false)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('rejects wrong store and unverified input presented as final', () => {
  assert.throws(() => normalizeZhuzhe016ShadowStatus({
    ...candidate(), hotelId: 'some-other-hotel',
  }, now), /ZHUZHE_SHADOW_STATUS_INVALID/u)
  assert.throws(() => normalizeZhuzhe016ShadowStatus({
    ...candidate(), businessDaily: { ...candidate().businessDaily, finality: 'FINAL' },
  }, now), /ZHUZHE_SHADOW_STATUS_INVALID/u)
  assert.throws(() => normalizeZhuzhe016ShadowStatus({
    ...candidate(), orders: { ...candidate().orders,
      schema: { checkinDateMeaning: 'VERIFIED', refundAndTerminationExclusion: 'VERIFIED' } },
  }, now), /ZHUZHE_SHADOW_STATUS_INVALID/u)
})

test('first day of a month keeps month-to-yesterday unavailable', () => {
  const input = candidate()
  input.orders.yesterday.date = '2026-10-31'
  input.orders.monthToYesterday = {
    startDate: '2026-11-01', endDate: null,
    bookedOrderCount: 0, checkinDateStatusQualifiedOrderCount: 0,
  }
  assert.equal(normalizeZhuzhe016ShadowStatus(input, now)
    .orders.monthToYesterday.endDate, null)
})

test('one section failure preserves its previous success and is visible', () => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-'))
  try {
    const path = join(root, 'zhuzhe-016-shadow-status.json')
    const first = candidate()
    writeZhuzhe016ShadowStatus(path, first, now)
    writeZhuzhe016ShadowStatus(path, {
      ...first, updatedAt: '2026-11-21T08:05:00.000Z',
      failures: { orders: { at: '2026-11-21T08:05:00.000Z', code: 'ZHUZHE_ORDER_TIMEOUT' } },
    }, new Date('2026-11-21T08:05:00.000Z'))
    const status = loadZhuzhe016ShadowStatus(
      path, scope, new Date('2026-11-21T08:06:00.000Z'),
    )
    assert.equal(status.orders.yesterday.bookedOrderCount, 8)
    assert.equal(status.failures.orders.code, 'ZHUZHE_ORDER_TIMEOUT')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('previous business dates become stale immediately after Shanghai midnight', () => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-'))
  try {
    const path = join(root, 'zhuzhe-016-shadow-status.json')
    const input = candidate()
    input.updatedAt = '2026-11-21T15:59:00.000Z'
    for (const section of ['roomstate', 'orders', 'businessDaily']) {
      input[section].observedAt = input.updatedAt
    }
    writeZhuzhe016ShadowStatus(path, input, new Date(input.updatedAt))
    const status = loadZhuzhe016ShadowStatus(
      path, scope, new Date('2026-11-21T16:05:00.000Z'),
    )
    assert.equal(status.roomstate.stale, true)
    assert.equal(status.orders.stale, true)
    assert.equal(status.businessDaily.stale, true)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('a confirmed report keeps its audit proof when the next day audit advances', () => {
  const input = candidate()
  input.nightAudit = {
    ...scope, state: 'SHADOW_NIGHT_AUDIT_READ_ONLY',
    scopeVerified: true, paginationVerified: true,
    observedAt: '2026-11-21T07:00:00.000Z',
    businessDate: '2026-11-20', requestedBusinessDate: '2026-11-20',
    currentBusinessDate: '2026-11-21', recordCount: 1,
    stateCounts: { completed: 1, failed: 0, inProgress: 0, unknown: 0 },
    uniqueCompletedRecord: true,
    completedAuditModifiedAt: '2026-11-20T16:00:00.000Z',
    completedAuditModifiedAtFormat: 'LOCAL_SHANGHAI',
  }
  input.businessDaily = {
    ...input.businessDaily, state: 'SHADOW_NIGHT_AUDIT_CONFIRMED',
    finality: 'NIGHT_AUDIT_CONFIRMED',
    reportObservedAt: input.businessDaily.observedAt,
    confirmedAt: input.nightAudit.observedAt,
    nightAuditDate: '2026-11-20',
    nightAuditModifiedAt: input.nightAudit.completedAuditModifiedAt,
    currentBusinessDate: '2026-11-21',
  }
  assert.equal(normalizeZhuzhe016ShadowStatus(input, now)
    .businessDaily.finality, 'NIGHT_AUDIT_CONFIRMED')
  input.nightAudit = {
    ...input.nightAudit, businessDate: '2026-11-21',
    requestedBusinessDate: '2026-11-21', currentBusinessDate: '2026-11-22',
  }
  assert.equal(normalizeZhuzhe016ShadowStatus(input, now)
    .businessDaily.finality, 'NIGHT_AUDIT_CONFIRMED')
})

test('refuses a symlink destination and a different hotel read', {
  skip: process.platform === 'win32',
}, () => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-'))
  try {
    const destination = join(root, 'zhuzhe-016-shadow-status.json')
    const target = join(root, 'other.json')
    symlinkSync(target, destination)
    assert.throws(() => writeZhuzhe016ShadowStatus(destination, candidate(), now))
    assert.throws(() => loadZhuzhe016ShadowStatus(destination, {
      ...scope, hotelId: 'other',
    }, now), /ZHUZHE_SHADOW_STATUS_INVALID/u)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
