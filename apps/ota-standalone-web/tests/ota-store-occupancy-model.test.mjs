import test from 'node:test'
import assert from 'node:assert/strict'
import { storeOccupancy, normalizedCurrent } from '../../../tools/uat/ota-store-occupancy-model.mjs'

const hotel = { tenantId: 'tenant', hotelId: '009', pmsSystemCode: 'MEITUAN_BIEYANGHONG' }
const date = '2026-12-14'
const now = new Date('2026-12-14T23:17:00+08:00')
const day = n => new Date(Date.UTC(2026, 11, 14 + n)).toISOString().slice(0, 10)
const sample = (d, h, n, extra = {}, params = {}) => ({
  tenantId: hotel.tenantId, hotelId: hotel.hotelId, sourceSystem: hotel.pmsSystemCode,
  businessDate: day(d), observedAt: day(d + (h === 24 ? 1 : 0)) + 'T' + String(h % 24).padStart(2, '0') + ':02:00+08:00',
  businessDateBasis: 'PMS_CONFIRMED', completeness: 'COMPLETE',
  overview: { stayDate: day(d), roomCount: 71, roomNights: n, soldRooms: 71 - n, availableRooms: Math.max(0, Math.floor(71 - n)), occupancyRate: n / 71, ...extra },
  ...params,
})
const run = (snapshots, args) => storeOccupancy({ hotel, date, snapshots, now, ...args })
const row = sample(0, 23, 17, { occupancyRate: 0.2394 })
const history = (deltas = [4, 2, 3], h = 23) => deltas.flatMap((delta, i) => {
  const retained = sold => sample(-i-1, sold ? 24 : h, 25 + (sold ? delta : 0),
    { soldRooms: null, occupancyRate: null }, { retained: true })
  return [retained(false), retained(true)]
})

test('009 uses room nights, not the ambiguous sale field, including the review projection', () => {
  const r = run([row, ...history()])
  assert.equal(r.sold, 17)
  assert.equal(r.capacity, 71)
  assert.equal(r.available, 54)
  assert.equal(r.currentPct, 23.94)
  assert.equal(r.sampleDays, 3)
  assert.equal(r.addRooms, 3)
  assert.equal(r.predictedPct, 28.17)
  assert.equal(r.actualPct, null)
  assert.equal(r.biasPp, null)
  assert.equal(r.reason, null)
  assert.equal(r.hours.length, 12)
  assert.equal(r.hours[11].hour, 23)
  assert.equal(r.hours[10].predictedPct, null)
  assert.deepEqual(normalizedCurrent(row, now), {
    date, occupancyPercent: 23.94, observedAt: row.observedAt, stale: false,
  })
})

test('fractional room nights and original PMS rate are not conflated with physical capacity', () => {
  const x = run([sample(0, 23, 24.5, { roomCount: 37, soldRooms: 10, availableRooms: 10, occupancyRate: 0.7424 })])
  assert.equal(x.sold, 24.5)
  assert.equal(x.currentPct, 66.22)
  assert.equal(x.nativePct, 74.24)
  assert.match(x.reason, /74.24%/)
  const y = run([sample(0, 23, 20, { roomCount: 76, availableRooms: 16, occupancyRate: 0.5556 })])
  assert.equal(y.currentPct, 26.32)
  assert.equal(y.nativePct, 55.56)
  assert.equal(y.predictedPct, null)
  assert.equal(y.sampleDays, 0)
})

test('Luopan native rates are percentage points and closed rooms do not change the physical denominator', () => {
  const luopan = { ...hotel, pmsSystemCode: 'LUOPAN_CLOUD' }
  const raw = sample(0, 23, 43, { roomCount: 76, soldRooms: 43, availableRooms: 32, occupancyRate: 57.33 },
    { sourceSystem: luopan.pmsSystemCode })
  const a = run([raw], { hotel: luopan })
  assert.equal(a.nativePct, 57.33)
  assert.equal(a.currentPct, 56.58)
  assert.equal(a.available, 32)
  assert.equal(normalizedCurrent(raw, now).occupancyPercent, 56.58)
  const b = run([sample(0, 23, 1, { roomCount: 200, occupancyRate: 0.5 }, { sourceSystem: luopan.pmsSystemCode })], { hotel: luopan })
  assert.equal(b.nativePct, 0.5)
  assert.equal(b.currentPct, 0.5)
})

test('same-hour median permits cancellations and respects available inventory and physical maximum', () => {
  assert.equal(run([sample(0, 23, 25), ...history([-3, -1, -2])]).addRooms, -2)
  assert.equal(run([sample(0, 23, 1), ...history([-3, -1, -2])]).addRooms, -1)
  assert.equal(run([sample(0, 23, 0), ...history([0, 0, 0])]).predictedPct, 0)
  assert.equal(run([sample(0, 23, 25, { availableRooms: 1 }), ...history()]).addRooms, 1)
  assert.equal(run([sample(0, 23, 70, { availableRooms: 10 }), ...history()]).predictedPct, 100)
  assert.equal(run([row, ...history([0, 1, 2, 18])]).addRooms, 1.5)
  const missing = run([sample(0, 23, 25, { availableRooms: null }), ...history()])
  assert.equal(missing.predictedPct, null)
  assert.match(missing.reason, /可售/)
})

test('same-store, same-source and same-capacity history only; retries do not create additional days', () => {
  const pair = history([1])
  const changed = sample(-2, 24, 38, { roomCount: 75 })
  const data = [...pair, ...pair, ...history([1, 2], 20), sample(-2, 23, 10), changed,
    sample(-3, 23, 20), sample(-3, 24, 26, {}, { hotelId: 'other' }),
    sample(-4, 23, 18), sample(-4, 24, 27, {}, { tenantId: 'other' }),
    sample(-5, 23, 22), sample(-5, 24, 28, {}, { sourceSystem: 'LUOPAN_CLOUD' }),
    sample(-6, 23, 18), sample(-6, 24, 29, {}, { businessDateBasis: 'INFERRED' }),
    sample(-7, 23, 14), sample(-7, 24, 30, {}, { forecastVerificationOnly: true }),
    sample(-29, 23, 22), sample(-29, 24, 25)]
  const r = run([row, ...data])
  assert.equal(r.sampleDays, 1)
  assert.equal(r.predictedPct, null)
  assert.match(r.reason, /至少需要 3 天/)
  assert.equal(run([row, ...history()], { hotel: { ...hotel, pmsChangedAt: date + 'T16:00:00+08:00' } }).sampleDays, 0)
})

test('close at next-day midnight settles the original forecast and never leaks into it', () => {
  const data = [...history(), row, sample(0, 24, 21), sample(1, 23, 3), sample(1, 24, 4)]
  const before = run(data)
  const after = run(data, { now: new Date(day(2)) })
  assert.equal(before.actualPct, null)
  assert.equal(before.predictedPct, after.predictedPct)
  assert.equal(after.actualPct, 29.58)
  assert.equal(after.biasPp, -1.41)
  assert.equal(after.sold, 17)
  assert.equal(after.hours[11].biasPp, -1.41)
  const late = sample(0, 24, 19, {}, { observedAt: day(1) + 'T00:11:00+08:00' })
  assert.equal(run([...history(), row, late], { now: new Date(day(2)) }).actualPct, null)
})

test('stale and missing cases remain visible; no morning, future or invalid predictions', () => {
  const old = sample(0, 20, 10)
  const r = run([...history([2, 2, 1], 20), old])
  assert.equal(r.predictedPct, null)
  assert.match(r.reason, /90 分钟/)
  assert.equal(r.hours[8].addRooms, 2)
  const morning = run([sample(0, 10, 12), row], { now: new Date(date + 'T10:09:00+08:00') })
  assert.equal(morning.sold, 12)
  assert.equal(morning.predictedPct, null)
  assert.equal(morning.hours[0].observedAt, null)
  assert.equal(run([sample(0, 23, 72)]).sold, null)
  assert.equal(run([sample(0, 23, 17, { stayDate: day(-1) })]).sold, null)
  assert.equal(run([sample(0, 23, 17, {}, { completeness: 'UNAVAILABLE' })]).sold, null)
  assert.equal(run([row], { date: day(1) }).currentPct, null)
  assert.equal(normalizedCurrent(sample(0, 23, null), now), null)
})

test('conflicting readings do not silently select an inventory or close, regardless of input order', () => {
  const conflicting = sample(0, 23, 17, { availableRooms: 24 })
  for (const rows of [[row, conflicting], [conflicting, row]]) {
    assert.equal(run([...rows, ...history()]).predictedPct, null)
  }
  const data = [...history(), row, sample(0, 24, 19), sample(0, 24, 23)]
  const held = run(data, { now: new Date(day(1)) })
  assert.equal(held.predictedPct, 28.17)
  assert.equal(held.actualPct, null)
  assert.equal(held.biasPp, null)
})

test('a UTC timestamp near midnight settles the original stay date only', () => {
  const close = sample(0, 24, 21, {}, { observedAt: date + 'T16:02:00Z' })
  const data = [...history(), row, close]
  const after = new Date(day(1) + 'T00:05:00+08:00')
  assert.equal(run(data, { now: after }).actualPct, 29.58)
  assert.equal(run(data, { date: day(1), now: after }).currentPct, null)
  assert.equal(normalizedCurrent(close, after), null)
})

test('verified Yilian room nights work, but a property capacity change resets comparable days', () => {
  const sourceSystem = 'YILIAN_CLOUD'
  const args = { hotel: { ...hotel, pmsSystemCode: sourceSystem } }
  const samples = [row, ...history()].map(s => ({ ...s, sourceSystem }))
  const result = run(samples, args)
  assert.equal(result.currentPct, 23.94)
  assert.equal(result.predictedPct, 28.17)
  samples[0] = sample(0, 23, 17, {roomCount:57, availableRooms:40}, {sourceSystem})
  const reset = run(samples, args)
  assert.equal(reset.predictedPct, null)
  assert.match(reset.reason, /57 间.*71 间/)
})

test('vendor-native rates do not synthesize night counts or bypass the PMS business date', () => {
  const sourceSystem = 'OTHER'
  const args = { hotel: { ...hotel, pmsSystemCode: sourceSystem } }
  const native = sample(0, 23, 17, {stayDate:null,roomNights:null,occupancyRate:0.5098}, {sourceSystem,vendorKey:'OTHER:金天鹅'})
  const morning = { ...native, observedAt: date + 'T06:00:00+08:00', businessDate: day(-1) }
  assert.equal(run([native], args).currentPct, 50.98)
  assert.equal(run([morning, native], args).currentPct, 50.98)
  assert.equal(run([native, morning], args).currentPct, 50.98)
  assert.equal(run([native], args).sold, null)
  assert.equal(run([native], args).predictedPct, null)
  assert.equal(run([{...native, vendorKey:'OTHER:unknown'}], args).currentPct, null)
  const wrongDay = run([{...native, businessDate:day(-1)}], args)
  assert.equal(wrongDay.currentPct, null)
  assert.match(wrongDay.reason, /营业日/)
})
