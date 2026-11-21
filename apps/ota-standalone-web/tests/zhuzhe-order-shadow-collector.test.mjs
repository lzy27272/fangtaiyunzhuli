import test from 'node:test'
import assert from 'node:assert/strict'
import {
  assertZhuzhe016OrderScope,
  applyZhuzheOrderRequestTemplate,
  buildZhuzheOrderPageQuery,
  collectZhuzhe016OrderCounts,
} from '../../../tools/uat/zhuzhe-order-shadow-collector.mjs'
import {
  zhuzhe016ProbeWindow,
  summarizeZhuzhe016Probe,
} from '../../../tools/uat/probe-zhuzhe016-order-counts.mjs'

const hotel = {
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016',
  pmsSystemCode: 'OTHER',
  pmsSystemName: '住哲（旅智云）',
}
const scope = { hotel, vendorHotelCode: '8061028' }
const range = { startDate: '2026-08-01', endDate: '2026-08-02' }
const result = (datas, currPage = 1, total = datas.length, totalPage = 1) => ({
  code: '200', data: { total, totalPage, currPage, datas },
})
const order = (id, state, reserveTime, checkinDate = null) => ({
  roomOrderNo: id,
  orderState: state,
  reserveTime,
  checkinDate,
  bookUser: 'synthetic guest name',
  bookPhoneMasked: '***',
  totalRoomAmount: 999,
})

test('016 scope and the two date filters reject cross-store requests and mixed date criteria', () => {
  assertZhuzhe016OrderScope(hotel, '8061028')
  assert.throws(() => assertZhuzhe016OrderScope({ ...hotel, tenantId: 'another-tenant' }, '8061028'),
    /ZHUZHE_ORDER_SCOPE_MISMATCH/u)
  assert.throws(() => assertZhuzhe016OrderScope(hotel, 'another-hotel'),
    /ZHUZHE_ORDER_SCOPE_MISMATCH/u)

  const booked = buildZhuzheOrderPageQuery({ mode: 'BOOKING_DATE', ...range, page: 1 })
  assert.equal(booked.hotelCode, '8061028')
  assert.equal(booked.reserveStartTime, '2026-08-01 00:00:00')
  assert.equal(booked.reserveEndTime, '2026-08-02 23:59:59')
  assert.equal(booked.checkinStartTime, '')
  assert.equal(booked.reserveTimeNullForce, false)
  assert.deepEqual(booked.orderStates, [0, 1, 2, 3])
  assert.equal(booked.name, undefined)
  assert.equal(booked.phone, undefined)

  const arrived = buildZhuzheOrderPageQuery({ mode: 'CHECKIN_DATE_STATUS_QUALIFIED', ...range, page: 2 })
  assert.equal(arrived.index, 2)
  assert.equal(arrived.reserveStartTime, '')
  assert.equal(arrived.reserveEndTime, '')
  assert.equal(arrived.reserveTimeNullForce, true)
  assert.deepEqual(arrived.orderStates, [1, 2, 3])
  assert.equal(arrived.checkinStartTime, '2026-08-01 00:00:00')
  assert.equal(arrived.checkinEndTime, '2026-08-02 23:59:59')
  assert.throws(() => buildZhuzheOrderPageQuery({ mode: 'BOOKING_DATE', startDate: '2026-02-30', endDate: '2026-03-01', page: 1 }),
    /ZHUZHE_ORDER_DATE_RANGE_INVALID/u)

  const templated = applyZhuzheOrderRequestTemplate({ hotelCode: 8061028, name: '',
    reserveTimeNullForce: true, orderStates: [4] }, booked)
  assert.equal(templated.reserveTimeNullForce, false)
  assert.deepEqual(templated.orderStates, [0, 1, 2, 3])
  assert.throws(() => applyZhuzheOrderRequestTemplate({ hotelCode: '8061028', name: 'hidden-filter' }, booked),
    /ZHUZHE_ORDER_UI_FILTER_PRESENT/u)
})

test('booking-date and status-qualified checkin-date counts exclude cancelled and no-show without returning guest fields', async () => {
  const sendPage = async query => query.reserveTimeNullForce
    ? result([
      order('arrived-a', 1, '2026-07-30 10:00:00', '2026-08-01'),
      order('arrived-b', 2, '2026-07-30 11:00:00', '2026-08-02'),
      order('left-c', 3, '2026-07-30 12:00:00', '2026-08-02'),
      order('not-arrived', 0, '2026-07-30 13:00:00'),
      order('cancelled', 4, '2026-07-30 14:00:00'),
    ])
    : result([
      order('booked-a', 0, '2026-08-01 09:00:00'),
      order('booked-b', 1, '2026-08-02 09:00:00', '2026-08-02'),
      order('cancelled', 4, '2026-08-01 10:00:00'),
      order('no-show', 6, '2026-08-02 10:00:00'),
    ])

  const summary = await collectZhuzhe016OrderCounts({ ...scope, ...range, sendPage })
  assert.deepEqual(summary.bookingDateCounts, [
    { date: '2026-08-01', count: 1 }, { date: '2026-08-02', count: 1 },
  ])
  assert.deepEqual(summary.checkinDateStatusQualifiedCounts, [
    { date: '2026-08-01', count: 1 }, { date: '2026-08-02', count: 2 },
  ])
  assert.equal(summary.schema.checkinDateMeaning, 'UNVERIFIED')
  assert.equal(summary.schema.checkinDateQuery.statusCounts[4], 1)
  const serialized = JSON.stringify(summary)
  for (const secret of ['synthetic guest name', '***', '999', 'booked-a', 'arrived-a']) {
    assert.equal(serialized.includes(secret), false)
  }
})

test('pagination must be complete and stable before any count is returned', async () => {
  const firstPage = Array.from({ length: 50 }, (_, i) =>
    order(`order-${i}`, 1, '2026-08-01 08:00:00', '2026-08-01'))
  const lastPage = [order('order-50', 1, '2026-08-01 08:00:00', '2026-08-01')]
  const sendPage = async query => result(query.index === 1 ? firstPage : lastPage,
    query.index, 51, 2)
  const summary = await collectZhuzhe016OrderCounts({ ...scope, ...range, sendPage })
  assert.equal(summary.bookingDateCounts[0].count, 51)
  assert.equal(summary.checkinDateStatusQualifiedCounts[0].count, 51)

  const changedTotal = async query => result(query.index === 1 ? firstPage : lastPage,
    query.index, query.index === 1 ? 51 : 52, 2)
  await assert.rejects(collectZhuzhe016OrderCounts({ ...scope, ...range, sendPage: changedTotal }),
    /ZHUZHE_ORDER_PAGINATION_CHANGED/u)
  const duplicate = async query => result(query.index === 1 ? firstPage : [firstPage[0]],
    query.index, 51, 2)
  await assert.rejects(collectZhuzhe016OrderCounts({ ...scope, ...range, sendPage: duplicate }),
    /ZHUZHE_ORDER_DUPLICATE_OR_MISSING_ID/u)
})

test('one-off probe summarizes yesterday and month without claiming planned dates are actual stay dates', () => {
  const window = zhuzhe016ProbeWindow('2026-08-03')
  const summary = summarizeZhuzhe016Probe({
    state: 'SHADOW_ORDER_COUNTS_ONLY',
    bookingDateCounts: [
      { date: '2026-08-01', count: 2 }, { date: '2026-08-02', count: 3 },
    ],
    checkinDateStatusQualifiedCounts: [
      { date: '2026-08-01', count: 1 }, { date: '2026-08-02', count: 4 },
    ],
    schema: { checkinDateMeaning: 'UNVERIFIED' },
  }, window)
  assert.equal(summary.yesterday.bookedOrderCount, 3)
  assert.equal(summary.monthToYesterday.bookedOrderCount, 5)
  assert.equal(summary.monthToYesterday.checkinDateStatusQualifiedOrderCount, 5)
  assert.equal(summary.schema.checkinDateMeaning, 'UNVERIFIED')
  assert.equal(summary.persisted, false)
  const first = zhuzhe016ProbeWindow('2026-09-01')
  assert.equal(first.monthHasCompletedDay, false)
  assert.equal(first.startDate, '2026-08-31')
})

test('unknown status and malformed API response fail rather than report zero', async () => {
  const unknownState = async () => result([order('o1', 5, '2026-08-01 08:00:00')])
  await assert.rejects(collectZhuzhe016OrderCounts({ ...scope, ...range, sendPage: unknownState }),
    /ZHUZHE_ORDER_STATE_UNKNOWN/u)
  const wrongBusinessCode = async () => ({ code: '401', data: { total: 0, totalPage: 0, currPage: 1, datas: [] } })
  await assert.rejects(collectZhuzhe016OrderCounts({ ...scope, ...range, sendPage: wrongBusinessCode }),
    /ZHUZHE_ORDER_RESPONSE_INVALID/u)
})
