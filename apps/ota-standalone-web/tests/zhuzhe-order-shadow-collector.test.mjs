import test from 'node:test'
import assert from 'node:assert/strict'
import {
  assertZhuzhe016OrderScope,
  applyZhuzheOrderRequestTemplate,
  buildZhuzheOrderPageQuery,
  collectZhuzhe016OrderCounts,
  collectZhuzhe016CurrentOrders,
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

const currentDate = '2026-08-02'
const currentOptions = {
  ...scope, businessDate: currentDate,
  orderKeySecret: '0123456789abcdef0123456789abcdef',
  now: new Date('2026-08-02T04:09:51.012Z'),
}
const currentOrder = (id, state, channelCode, reserveTime = '2026-08-02 10:00:00', planCheckinDate = currentDate) => ({
  ...order(id, state, reserveTime, currentDate),
  channelCode, planCheckinDate,
})

test('reads current-day pagination with all known statuses and hashes order keys', async () => {
  const seenQueries = []
  const source = [
    currentOrder('private-order-1', 0, 'MD'),
    currentOrder('private-order-2', 1, 'ZL_XC'),
    currentOrder('private-order-3', 2, 'ZL_TCLX', undefined, '2026-08-03'),
    currentOrder('private-order-4', 3, 'FZL_DYXX'),
    currentOrder('private-order-5', 4, 'FZL_MTXX', '2026-08-02 12:09:51'),
    currentOrder('private-order-6', 6, 'UNKNOWN_CHANNEL', undefined, ''),
    currentOrder('private-order-7', 0, 'ZL_FZ'),
    currentOrder('private-order-8', 0, 'FZL_FZXX'),
    currentOrder('private-order-9', 0, 'ZL_ELSL'),
  ]
  const sendPage = async query => {
    seenQueries.push(query)
    return result(query.reserveTimeNullForce ? [] : source)
  }
  const current = await collectZhuzhe016CurrentOrders({ ...currentOptions, sendPage })
  assert.equal(current.businessDate, currentDate)
  assert.equal(current.observedAt, '2026-08-02T04:09:51.012Z')
  assert.match(current.orderKeyVersion, /^[0-9a-f]{16}$/u)
  assert.deepEqual(seenQueries.map(query => [query.orderStates, query.reserveStartTime, query.reserveEndTime]),
    [[[0, 1, 2, 3, 4, 6], '2026-08-02 00:00:00', '2026-08-02 12:09:51'], [[1, 2, 3], '', '']])
  assert.equal(seenQueries[0].checkinStartTime, '')
  assert.equal(seenQueries[1].checkinStartTime, '2026-08-02 00:00:00')
  assert.equal(seenQueries[1].checkinEndTime, '2026-08-02 23:59:59')
  assert.deepEqual(current.arrivedByChannel, {})
  assert.deepEqual(current.rows.map(row => [row.channel, row.status, row.arrivalDay]), [
    ['FRONT_DESK', 'ACTIVE', currentDate],
    ['CTRIP', 'ACTIVE', currentDate],
    ['TONGCHENG', 'ACTIVE', '2026-08-03'],
    ['DOUYIN', 'ACTIVE', currentDate],
    ['MEITUAN', 'CANCELLED', currentDate],
    ['OTHER', 'EXCLUDED', null],
    ['FEIZHU', 'ACTIVE', currentDate],
    ['FEIZHU', 'ACTIVE', currentDate],
    ['TMC', 'ACTIVE', currentDate],
  ])
  assert.equal(current.rows[0].reservedAt, '2026-08-02T02:00:00.000Z')
  assert.equal(current.rows[4].reservedAt, '2026-08-02T04:09:51.000Z')
  assert.equal(current.rows.every(row => /^[0-9a-f]{32}$/u.test(row.key)), true)
  assert.doesNotMatch(JSON.stringify(current), /private-order|synthetic guest|UNKNOWN_CHANNEL|bookPhone|checkinDate/u)

  source[0].orderState = 4
  const changed = await collectZhuzhe016CurrentOrders({ ...currentOptions, sendPage })
  assert.equal(changed.rows[0].key, current.rows[0].key)
  assert.equal(changed.rows[0].status, 'CANCELLED')
  const rotated = await collectZhuzhe016CurrentOrders({ ...currentOptions, sendPage,
    orderKeySecret: 'abcdef0123456789abcdef0123456789' })
  assert.notEqual(rotated.orderKeyVersion, current.orderKeyVersion)
  assert.notEqual(rotated.rows[0].key, current.rows[0].key)
})

test('rejects unsafe current date, late rows, incomplete pagination, and unknown states', async () => {
  const options = { ...currentOptions, sendPage: async () => result([]) }
  await assert.rejects(collectZhuzhe016CurrentOrders({ ...options, businessDate: '2026-08-03' }),
    /ZHUZHE_ORDER_DATE_RANGE_INVALID/u)
  await assert.rejects(collectZhuzhe016CurrentOrders({ ...options, orderKeySecret: '' }),
    /ZHUZHE_ORDER_CURRENT_KEY_REQUIRED/u)
  const reject = async (row, message) => assert.rejects(
    collectZhuzhe016CurrentOrders({ ...options, sendPage: async () => result([row]) }), { message },
  )
  await reject(currentOrder('test', 0, 'MD', '2026-08-02 12:09:52'), 'ZHUZHE_ORDER_ROW_OUTSIDE_RANGE')
  await reject(currentOrder('test', 0, 'MD', '2026-08-02 08:66:00'), 'ZHUZHE_ORDER_CURRENT_RESERVE_TIME_INVALID')
  await reject(currentOrder('test', 0, 'MD', '2026-08-01 12:09:51'), 'ZHUZHE_ORDER_ROW_OUTSIDE_RANGE')
  await reject(currentOrder('test', 5, 'MD'), 'ZHUZHE_ORDER_STATE_UNKNOWN')
  await reject(currentOrder('test', 0, null), 'ZHUZHE_ORDER_CURRENT_CHANNEL_INVALID')
  await reject({ ...currentOrder('test', 0, 'MD'), hotelCode: 'wrong-hotel' }, 'ZHUZHE_ORDER_ROW_SCOPE_MISMATCH')

  const row = currentOrder('test', 1, 'MD')
  await assert.rejects(collectZhuzhe016CurrentOrders({
    ...options, sendPage: async () => result([row, row]),
  }), /ZHUZHE_ORDER_DUPLICATE_OR_MISSING_ID/u)
  await assert.rejects(collectZhuzhe016CurrentOrders({
    ...options, sendPage: async () => result([row], 1, 2),
  }), /ZHUZHE_ORDER_PAGINATION_INCOMPLETE/u)
})

test('counts vendor-registered arrivals by native business day and channel, independent of booking day or plan', async () => {
  const booking = currentOrder('today-booked-private', 0, 'MD')
  const registered = [
    { ...currentOrder('earlier-booked-private', 1, 'ZL_XC', '2026-07-30 10:00:00', '2026-08-01'),
      checkinBusinessDate: currentDate },
    { ...currentOrder('earlier-room-private', 2, 'ZL_XC'), checkinBusinessDate: currentDate },
    { ...currentOrder('checkout-private', 3, 'FZL_MTXX'), checkinBusinessDate: currentDate },
    { ...currentOrder('prior-business-day-private', 1, 'MD'), checkinBusinessDate: '2026-08-01' },
    currentOrder('cancelled-private', 4, 'MD'),
    currentOrder('no-show-private', 6, 'MD'),
  ]
  const snapshot = await collectZhuzhe016CurrentOrders({
    ...currentOptions, sendPage: async query => result(query.reserveTimeNullForce ? registered : [booking]),
  })
  assert.deepEqual(snapshot.arrivedByChannel, { CTRIP: 2, MEITUAN: 1 })
  assert.equal(snapshot.rows.length, 1)
  assert.equal(snapshot.rows[0].channel, 'FRONT_DESK')
  assert.doesNotMatch(JSON.stringify(snapshot), /-private|checkinBusinessDate/u)
})

test('omits arrivals when the native date evidence or pagination is incomplete, retaining current bookings', async () => {
  const booking = currentOrder('today-booking', 0, 'MD')
  const current = { ...currentOrder('today-in-house', 1, 'MD'), checkinBusinessDate: currentDate }
  const arrivalResponses = [
    () => result([{ ...current, checkinBusinessDate: null }]),
    () => result([{ ...current, checkinBusinessDate: '2026-02-30' }]),
    () => result([current, current]),
    () => result([current], 1, 2),
    () => { throw new Error('PRIVATE_UPSTREAM_ERROR') },
  ]
  for (const arrivals of arrivalResponses) {
    const snapshot = await collectZhuzhe016CurrentOrders({
      ...currentOptions, sendPage: async query => query.reserveTimeNullForce ? arrivals() : result([booking]),
    })
    assert.equal(Object.hasOwn(snapshot, 'arrivedByChannel'), false)
    assert.equal(snapshot.rows.length, 1)
    assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE_UPSTREAM_ERROR/u)
  }
})
test('an unavailable current-day read preserves both historical counts and reports a safe reason', async () => {
  const sentModes = []
  const output = await collectZhuzhe016OrderCounts({
    ...scope, ...range, businessDate: currentDate, orderKeySecret: currentOptions.orderKeySecret,
    sendPage: async query => {
      sentModes.push(query.orderStates)
      if (query.orderStates.includes(4)) throw new Error('DO_NOT_EXPOSE_PRIVATE_BROWSER_DETAIL')
      return result(query.reserveTimeNullForce
        ? [order('historical-checkin', 1, '2026-07-31 10:00:00', '2026-08-02')]
        : [order('historical-booking', 0, '2026-08-01 10:00:00')])
    },
  })
  assert.deepEqual(sentModes, [[0, 1, 2, 3, 4, 6], [0, 1, 2, 3], [1, 2, 3]])
  assert.equal(output.currentDay, undefined)
  assert.equal(output.currentDayFailure, 'ZHUZHE_ORDER_CURRENT_UNAVAILABLE')
  assert.deepEqual(output.bookingDateCounts, [{ date: '2026-08-01', count: 1 }, { date: '2026-08-02', count: 0 }])
  assert.deepEqual(output.checkinDateStatusQualifiedCounts,
    [{ date: '2026-08-01', count: 0 }, { date: '2026-08-02', count: 1 }])
  assert.doesNotMatch(JSON.stringify(output), /PRIVATE_BROWSER_DETAIL|historical-booking|historical-checkin/u)
})
test('unknown status and malformed API response fail rather than report zero', async () => {
  const unknownState = async () => result([order('o1', 5, '2026-08-01 08:00:00')])
  await assert.rejects(collectZhuzhe016OrderCounts({ ...scope, ...range, sendPage: unknownState }),
    /ZHUZHE_ORDER_STATE_UNKNOWN/u)
  const wrongBusinessCode = async () => ({ code: '401', data: { total: 0, totalPage: 0, currPage: 1, datas: [] } })
  await assert.rejects(collectZhuzhe016OrderCounts({ ...scope, ...range, sendPage: wrongBusinessCode }),
    /ZHUZHE_ORDER_RESPONSE_INVALID/u)
})
