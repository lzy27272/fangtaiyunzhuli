import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeZhuzhe016CurrentOrders, selectZhuzhe016OrderBaseline,
  summarizeZhuzhe016OrderActivity } from '../../../tools/uat/zhuzhe-016-order-activity.mjs'
import { zhuzhe016OrderBriefLines } from '../../../tools/uat/zhuzhe-016-wecom-orders.mjs'

const now = new Date('2026-11-22T03:08:00.000Z')
const day = '2026-11-22'
const row = (n, channel, status, reservedAt, arrivalDay = day) => ({
  key: n.toString(16).padStart(32, '0'), channel, status, arrivalDay,
  reservedAt: `2026-11-22T${reservedAt}:00.000Z`,
})
const pasted = (time, rows, extra = {}) => ({
  businessDate: day, observedAt: `2026-11-22T${time}:00.000Z`,
  orderKeyVersion: '0123456789abcdef', rows, ...extra,
})
const report = { businessDate: day, observedAt: '2026-11-22T03:01:00.000Z' }

test('counts same-day reservations, actual registrations and an observed transition independently', () => {
  const baseline = normalizeZhuzhe016CurrentOrders(pasted('02:02', [
    row(1, 'MEITUAN', 'ACTIVE', '01:56'),
    row(2, 'CTRIP', 'ACTIVE', '00:45'),
  ]), now)
  const currentDay = normalizeZhuzhe016CurrentOrders(pasted('03:02', [
    row(1, 'MEITUAN', 'CANCELLED', '01:56'),
    row(2, 'CTRIP', 'ACTIVE', '00:45'),
    row(3, 'TONGCHENG', 'CANCELLED', '02:20'),
    row(4, 'TMC', 'ACTIVE', '02:40', '2026-11-23'),
    row(5, 'CTRIP', 'EXCLUDED', '01:25'),
  ], { arrivedByChannel: { CTRIP: 1 } }), now)
  const orderBaseline = selectZhuzhe016OrderBaseline({ currentDay: baseline }, currentDay)
  assert.equal(orderBaseline.observedAt, baseline.observedAt)
  const summary = summarizeZhuzhe016OrderActivity({ orders: { currentDay, orderBaseline } }, report, now, 0)
  assert.deepEqual(summary.hourly.newByChannel, { TONGCHENG: 1, TMC: 1 })
  assert.deepEqual(summary.hourly.canceledByChannel, { MEITUAN: 1 })
  assert.equal(summary.byChannel.CTRIP.arrived, 1)
  assert.equal(summary.byChannel.CTRIP.active, 1)
  assert.equal(summary.byChannel.TMC.future, 1)
  const messages = zhuzhe016OrderBriefLines(summary)
  assert.match(messages.dailyOrders.join('\n'), /今日住哲登记入住｜1单/u)
  assert.match(messages.hourlyOrders.join('\n'), /小时新增预订｜2单.*观察取消（今日下单）｜1单/u)
})

test('rejects wrong dates and malformed evidence and never invents a cancellation baseline', () => {
  const currentDay = normalizeZhuzhe016CurrentOrders(pasted('03:02', []), now)
  const orders = { currentDay }
  assert.throws(() => normalizeZhuzhe016CurrentOrders({ ...currentDay, businessDate: '2026-11-21' }, now),
    /ZHUZHE_CURRENT_ORDER_SNAPSHOT_INVALID/u)
  const privateRow = { ...row(1, 'CTRIP', 'ACTIVE', '02:30'), guestName: 'private' }
  const safe = normalizeZhuzhe016CurrentOrders(pasted('03:02', [privateRow]), now)
  assert.equal(safe.rows[0].guestName, undefined)
  assert.equal(summarizeZhuzhe016OrderActivity({ orders }, report, now, 0).hourly.canceledByChannel, null)
  assert.equal(summarizeZhuzhe016OrderActivity({ orders }, { ...report, businessDate: '2026-11-21' }, now, 0), null)
  assert.equal(summarizeZhuzhe016OrderActivity({ orders: {
    ...orders, currentDayFailure: { at: '2026-11-22T03:05:00.000Z' },
  } }, report, now, 0), null)
  assert.equal(selectZhuzhe016OrderBaseline({
    currentDay: pasted('02:02', [], { orderKeyVersion: 'fedcba9876543210' }),
  }, currentDay), null)
})
