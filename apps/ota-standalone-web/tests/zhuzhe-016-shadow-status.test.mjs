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
    assert.equal(current.liveKpi, undefined)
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

test('preserves only a consecutive 15-day inventory aggregate with a matching first day', () => {
  const input = candidate()
  const older = normalizeZhuzhe016ShadowStatus(input, now)
  assert.equal(older.roomstate.forecast, undefined)
  input.roomstate.forecast = Array.from({ length: 15 }, (_, offset) => ({
    stayDate: new Date(Date.UTC(2026, 10, 21 + offset)).toISOString().slice(0, 10),
    sellableRooms: 14, bookedRooms: 27, guestName: 'do-not-store',
  }))
  const normalized = normalizeZhuzhe016ShadowStatus(input, now)
  assert.equal(normalized.roomstate.forecast.at(-1).stayDate, '2026-12-05')
  assert.doesNotMatch(JSON.stringify(normalized), /guestName|do-not-store/u)
  input.roomstate.forecast[0].sellableRooms = 13
  assert.throws(() => normalizeZhuzhe016ShadowStatus(input, now), /ZHUZHE_SHADOW_STATUS_INVALID/u)
  input.roomstate.forecast[0].sellableRooms = 14
  input.roomstate.forecast[14].stayDate = '2026-12-06'
  assert.throws(() => normalizeZhuzhe016ShadowStatus(input, now), /ZHUZHE_SHADOW_STATUS_INVALID/u)
})

const historySample = (observedAt, length = 15) => ({
  reportDate: new Date(Date.parse(observedAt) + 8 * 60 * 60_000).toISOString().slice(0, 10),
  observedAt,
  bookedRooms: Array.from({ length }, (_, offset) => offset),
})

test('preserves the optional extra forecast days and only validated nightly ADR', () => {
  const input = candidate()
  const prices = ['0', '123.45', 'vendor-format', '123.45', '-1', 90]
  input.roomstate.forecast = Array.from({ length: 17 }, (_, offset) => ({
    stayDate: new Date(Date.UTC(2026, 10, 21 + offset)).toISOString().slice(0, 10),
    sellableRooms: 14, bookedRooms: offset === 3 ? 0 : 27, adr: prices[offset],
  }))
  const forecast = normalizeZhuzhe016ShadowStatus(input, now).roomstate.forecast
  assert.equal(forecast.length, 17)
  assert.equal(forecast.at(-1).stayDate, '2026-12-07')
  assert.deepEqual(forecast.slice(0, 6).map(row => row.adr),
    ['0', '123.45', undefined, undefined, undefined, undefined])
  input.roomstate.forecast.push(input.roomstate.forecast.at(-1))
  assert.throws(() => normalizeZhuzhe016ShadowStatus(input, now), /ZHUZHE_SHADOW_STATUS_INVALID/u)
})

test('retains latest scheduled and non-scheduled observations per hour, expiring samples after 72h', () => {
  const input = candidate()
  input.forecastHistory = [
    historySample('2026-11-18T07:59:00.000Z'),
    historySample('2026-11-18T08:00:00.000Z'),
    historySample('2026-11-20T16:01:00.000Z'),
    historySample('2026-11-20T16:04:00.000Z', 16),
    historySample('2026-11-20T16:07:00.000Z'),
    { ...historySample('2026-11-20T16:43:00.000Z', 17), orderNo: 'do-not-store' },
    historySample('2026-11-21T07:00:00.000Z'),
  ]
  const normalized = normalizeZhuzhe016ShadowStatus(input, now)
  assert.deepEqual(normalized.forecastHistory.map(sample => sample.observedAt), [
    '2026-11-18T08:00:00.000Z',
    '2026-11-20T16:04:00.000Z',
    '2026-11-20T16:43:00.000Z',
    '2026-11-21T07:00:00.000Z',
  ])
  assert.equal(normalized.forecastHistory[1].reportDate, '2026-11-21')
  assert.equal(normalized.forecastHistory[2].bookedRooms.length, 17)
  assert.equal(normalized.forecastHistory[2].bookedRooms[0], 0)
  assert.doesNotMatch(JSON.stringify(normalized.forecastHistory), /orderNo|do-not-store/u)
})

test('rejects duplicate, unordered, future or invalid forecast history entries', () => {
  const input = candidate()
  const first = historySample('2026-11-21T05:01:00.000Z')
  const last = historySample('2026-11-21T07:00:00.000Z')
  const cases = [
    [last, first],
    [first, first],
    [historySample('2026-11-21T08:01:00.000Z')],
    [{ ...first, reportDate: '2026-11-22' }],
    [{ ...first, bookedRooms: first.bookedRooms.slice(1) }],
    [{ ...first, bookedRooms: first.bookedRooms.map(value => value === 2 ? -1 : value) }],
    Array.from({ length: 145 }, () => first),
  ]
  for (const forecastHistory of cases) {
    assert.throws(() => normalizeZhuzhe016ShadowStatus({ ...input, forecastHistory }, now),
      /ZHUZHE_SHADOW_STATUS_INVALID/u)
  }
})
test('validates live metrics and preserves the verified PMS business day across midnight', () => {
  const root = mkdtempSync(join(tmpdir(), 'zhuzhe-shadow-'))
  try {
    const path = join(root, 'zhuzhe-016-shadow-status.json')
    const date = '2026-11-21'
    const observedAt = '2026-11-21T15:59:00.000Z'
    const afterMidnight = new Date('2026-11-21T16:05:00.000Z')
    const metrics = { estimatedRoomRevenue: '0', estimatedRoomNights: '28.5',
      avgDailyRate: '0', occupancyRate: '68.29', revpar: '0' }
    const input = {
      ...candidate(), updatedAt: observedAt,
      liveKpi: {
        ...scope, state: 'SHADOW_LIVE_KPI', businessDate: date, observedAt,
        metrics: { ...metrics, guestName: 'do-not-store' },
        rawResponse: 'do-not-store',
      },
    }
    writeZhuzhe016ShadowStatus(path, input, afterMidnight)
    const stored = readFileSync(path, 'utf8')
    assert.doesNotMatch(stored, /rawResponse|do-not-store|guestName/u)
    const status = loadZhuzhe016ShadowStatus(path, scope, afterMidnight)
    assert.deepEqual(status.liveKpi.metrics, metrics)
    assert.equal(status.liveKpi.businessDate, date)
    assert.equal(status.liveKpi.stale, false)
    assert.equal(loadZhuzhe016ShadowStatus(path, scope,
      new Date('2026-11-21T19:01:00.000Z')).liveKpi.stale, true)
    input.liveKpi.metrics.occupancyRate = '100.01'
    assert.equal(normalizeZhuzhe016ShadowStatus(input, afterMidnight)
      .liveKpi.metrics.occupancyRate, '100.01')
    input.liveKpi.metrics.occupancyRate = '100.01%'
    assert.throws(() => normalizeZhuzhe016ShadowStatus(input, afterMidnight),
      /ZHUZHE_SHADOW_STATUS_INVALID/u)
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
