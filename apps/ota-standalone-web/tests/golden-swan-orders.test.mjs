import assert from 'node:assert/strict'
import test from 'node:test'
import { collectGoldenSwanOrders, GOLDEN_SWAN_ORDER_PATHS } from '../../../tools/uat/golden-swan-orders.mjs'

const hotel = { hotelId: 'LOCAL-017', tenantId: 'TENANT', pmsSystemCode: 'OTHER', pmsSystemName: '金天鹅' }
const store = { hotelCode: 'TEST_VENDOR_HOTEL', groupCode: 'TEST_VENDOR_GROUP' }
const ticket = 'TEST_TICKET_EXAMPLE_ONLY'
const secretKey = 'test-secret-intentionally-at-least-32-characters'
const businessDate = '2026-12-01'
const now = new Date('2026-12-01T16:10:00.000Z')
const success = data => Response.json({ code: 0, data })
const page = (rows, pageNumber, key = 'list') => ({
  total: rows.length, [key]: rows.slice((pageNumber - 1) * 20, pageNumber * 20),
})

const reserve = (index, options = {}) => {
  const resvOrderCode = `PRIVATE-PARENT-${index}`
  const starts = options.starts ?? '2026-12-01 15:00:00'
  const ends = options.ends ?? '2026-12-02 12:00:00'
  return { ...store, resvOrderCode, createTime: options.createdAt ?? '2026-12-01 20:00:00',
    preCheckinTime: starts, preCheckoutTime: ends, state: options.state ?? '1', checkinType: options.checkinType ?? '0',
    channel: options.channel ?? 'MEITUAN', orderSource: options.orderSource, roomCount: 1,
    resvPerson: 'PRIVATE_PERSON', phone: 'PRIVATE_PHONE',
    reserveRoomList: [{ resvOrderCode, resvRoomCode: `PRIVATE-CHILD-${index}`, state: options.roomState ?? '3',
      preCheckinTime: starts, preCheckoutTime: ends,
      priceList: (options.priceDates ?? ['2026-12-01']).map(priceDate => ({ resvRoomCode: `PRIVATE-CHILD-${index}`, priceDate, price: 6000 })),
    }],
  }
}

const registered = (index, orderState, checkoutState, orderSourceName) => [
  { ...store, orderCode: `PRIVATE-INHOUSE-${index}`, orderState, checkoutState,
    checkinTime: '2026-12-01 16:00:00', orderSourceName, guestName: 'PRIVATE_PERSON' },
  { guestName: 'PRIVATE_SECOND_GUEST' },
]

const cancellations = [
  { id: 1001, orderCode: 'PRIVATE-OLD-ORDER', bizType: '取消预订', createTime: '2026-12-01 22:00:00', logContent: 'PRIVATE_NOTE' },
  { id: 1002, orderCode: 'PRIVATE-OLD-ORDER', bizType: '取消预订', createTime: '2026-12-01 23:30:00' },
  { id: 1003, orderCode: 'PRIVATE-DIFFERENT-ORDER', bizType: '取消预订', createTime: '2026-12-01 23:40:00' },
]

const reservations = [
  ...Array.from({ length: 19 }, (_, index) => reserve(index)),
  reserve(19, { createdAt: '2026-12-01 23:15:00', starts: '2026-12-03 13:00:00', ends: '2026-12-05 12:00:00',
    priceDates: ['2026-12-03', '2026-12-04'], channel: 'ALITRIP', roomState: '1', state: '0' }),
  reserve(20, { createdAt: '2026-12-01 23:16:00', channel: 'UNRECOGNIZED_INDIVIDUAL', state: '4', roomState: '2' }),
]

const fixture = (url, method) => {
  if (url.pathname === GOLDEN_SWAN_ORDER_PATHS.channels) return success([
    { value: '12', name: 'OTA-携程' }, { value: '19', name: '【美团】' }, { value: '2', name: '前台自来客' },
  ])
  const body = JSON.parse(method.body)
  if (url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations) return success(page(reservations, body.currentPage))
  if (url.pathname === GOLDEN_SWAN_ORDER_PATHS.cancellations) return success(page(cancellations, Number(url.searchParams.get('pageNum'))))
  const rows = body.orderState === '1' ? [registered(1, '1', '', '抖音')]
    : body.checkoutState === 'empty' ? [registered(2, '2', '', '携程')]
      : [registered(3, '2', '1', '未识别内部名称')]
  return success(page(rows, body.currentPage, 'objList'))
}

const collect = options => collectGoldenSwanOrders({ hotel, store, ticket, businessDate, secretKey, now, fetchImpl: fixture, ...options })

test('collects full scoped booking pages, native room-key states, actual registration groups and cancellation events', async () => {
  const queries = []
  const summary = await collect({ fetchImpl: (url, request) => {
    assert.equal(url.origin, 'https://g.tianehui.cn')
    assert.equal(request.redirect, 'manual')
    assert.equal(request.headers.ticket, ticket)
    assert.equal(request.headers.hotelCode, store.hotelCode)
    assert.equal(Object.hasOwn(request.headers, 'Cookie'), false)
    if (url.pathname === GOLDEN_SWAN_ORDER_PATHS.channels) {
      assert.equal(request.method, 'GET')
      assert.equal(url.searchParams.get('type'), 'order_source')
      assert.equal(url.searchParams.get('hotelCode'), store.hotelCode)
      assert.equal(url.searchParams.get('groupCode'), store.groupCode)
      assert.equal(Object.hasOwn(request, 'body'), false)
      return fixture(url, request)
    }
    assert.equal(request.method, 'POST')
    const body = JSON.parse(request.body)
    if (url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations) {
      assert.equal(Object.hasOwn(body, 'state'), false)
      assert.equal(body.preCheckinTimeType, '5')
      assert.equal(body.createTimeType, '5')
      assert.equal(body.preCheckinTime, '2026-12-01 00:00:00')
      assert.equal(body.preCheckinTimeEnd, '2027-06-01 23:59:59')
      assert.equal(body.createTimeStart, '2026-12-01 00:00:00')
      assert.equal(body.createTimeEnd, '2026-12-01 23:59:59')
      assert.equal(body.hotelCode, store.hotelCode)
      assert.equal(body.groupCode, store.groupCode)
      queries.push(body.currentPage)
    } else if (url.pathname === GOLDEN_SWAN_ORDER_PATHS.arrivals) {
      assert.equal(body.checkinTimeEnd, '2026-12-01 23:59:59')
      assert.notEqual(body.checkoutState, '2')
    } else {
      assert.equal(url.pathname, GOLDEN_SWAN_ORDER_PATHS.cancellations)
      assert.deepEqual(body, [])
      assert.equal(url.searchParams.get('bizType'), '取消预订')
      assert.equal(url.searchParams.get('logTable'), 't_pms_booking_log')
      assert.equal(url.searchParams.get('createTimeRange'), '2026-12-01 00:00:00_2026-12-01 23:59:59')
    }
    return fixture(url, request)
  } })
  assert.deepEqual(queries, [1, 2, 1])
  assert.equal(summary.businessDate, businessDate)
  assert.equal(summary.dateBasis, 'SHANGHAI_CALENDAR_DATE')
  assert.equal(summary.coverage.hourFrom, '2026-12-01 23:00:00')
  assert.deepEqual(summary.reservations, {
    createdOrders: 21, createdByChannel: { MEITUAN: 19, FEIZHU: 1, UNCLASSIFIED: 1 },
    newOrdersInWindow: 2, newByChannel: { FEIZHU: 1, UNCLASSIFIED: 1 },
    activeRoomOrders: 20, hourlyRoomOrders: 0, canceledRoomOrders: 1, plannedTodayRoomOrders: 19, plannedFutureRoomOrders: 1,
    plannedRoomNights: 21, todayPlannedRoomNights: 19, futurePlannedRoomNights: 2, newPlannedRoomNightsInWindow: 2,
    roomOrdersByChannel: {
      MEITUAN: { active: 19, hourly: 0, canceled: 0, today: 19, future: 0, plannedRoomNights: 19, todayPlannedRoomNights: 19, futurePlannedRoomNights: 0, newPlannedRoomNightsInWindow: 0 },
      FEIZHU: { active: 1, hourly: 0, canceled: 0, today: 0, future: 1, plannedRoomNights: 2, todayPlannedRoomNights: 0, futurePlannedRoomNights: 2, newPlannedRoomNightsInWindow: 2 },
      UNCLASSIFIED: { active: 0, hourly: 0, canceled: 1, today: 0, future: 0, plannedRoomNights: 0, todayPlannedRoomNights: 0, futurePlannedRoomNights: 0, newPlannedRoomNightsInWindow: 0 },
    },
  })
  assert.deepEqual(summary.arrivals, { registeredRoomOrders: 3, byChannel: { DOUYIN: 1, CTRIP: 1, UNCLASSIFIED: 1 } })
  assert.deepEqual(summary.cancellations, { events: 3, affectedOrders: 2, eventsInWindow: 2, affectedOrdersInWindow: 2 })
  assert.deepEqual(summary.failures, {})
  assert.doesNotMatch(JSON.stringify(summary), /PRIVATE|TEST_TICKET|TEST_VENDOR|内部名称|UNRECOGNIZED|[a-f\d]{32}/u)
})

test('keeps requested dates pinned and returns audited zeroes only for complete empty pages', async () => {
  const fresh = new Date('2026-12-01T05:02:12Z')
  const result = await collect({ now: fresh, fetchImpl: (url, request) => {
    if (url.pathname === GOLDEN_SWAN_ORDER_PATHS.channels) return fixture(url, request)
    const body = JSON.parse(request.body)
    if (url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations) assert.equal(body.createTimeEnd, '2026-12-01 13:02:12')
    return success({ total: 0, [url.pathname === GOLDEN_SWAN_ORDER_PATHS.arrivals ? 'objList' : 'list']: null })
  } })
  assert.equal(result.reservations.createdOrders, 0)
  assert.equal(result.reservations.hourlyRoomOrders, 0)
  assert.equal(result.reservations.plannedRoomNights, 0)
  assert.equal(result.arrivals.registeredRoomOrders, 0)
  assert.equal(result.cancellations.events, 0)
  assert.deepEqual(result.failures, {})
})

test('classifies numeric sources only when the current store dictionary verifies a platform label', async () => {
  const realSourceRows = [
    { ...reserve(1, { channel: '', orderSource: '19' }) },
    { ...reserve(2, { channel: '', orderSource: '12' }) },
    { ...reserve(3, { channel: '', orderSource: '2' }) },
    { ...reserve(4, { channel: 'CTRIP', orderSource: '19' }) },
  ]
  const fetchImpl = (url, request) => url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations
    ? success({ total: realSourceRows.length, list: realSourceRows }) : fixture(url, request)
  const summary = await collect({ fetchImpl })
  assert.deepEqual(summary.reservations.createdByChannel, { MEITUAN: 1, CTRIP: 1, FRONT_DESK: 1, UNCLASSIFIED: 1 })
  const unknown = await collect({ fetchImpl: (url, request) => url.pathname === GOLDEN_SWAN_ORDER_PATHS.channels
    ? success([{ value: '19', name: 'private brand' }]) : fetchImpl(url, request) })
  assert.deepEqual(unknown.reservations.createdByChannel, { UNCLASSIFIED: 3, CTRIP: 1 })
})

test('rejects disappearing, changed, duplicate or misdated reservations without erasing independent facts', async () => {
  for (const [lastPage, error] of [
    [{ total: 20, list: [] }, /PAGINATION_CHANGED/],
    [{ total: 21, list: [] }, /PAGINATION_INCOMPLETE/],
    [{ total: 21, list: [reservations[0]] }, /PAGINATION_DUPLICATE/],
    [{ total: 21, list: [reserve(88, { createdAt: '2026-12-02 00:00:00' })] }, /ROW_DATE_INVALID/],
  ]) {
    const result = await collect({ fetchImpl: (url, request) => url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations
      && JSON.parse(request.body).currentPage === 2 ? success(lastPage) : fixture(url, request) })
    assert.equal(result.reservations, null)
    assert.match(result.failures.reservations, error)
    assert.equal(result.arrivals.registeredRoomOrders, 3)
    assert.equal(result.cancellations.events, 3)
  }
})

test('keeps proved counts while planned nights remain unknown on partial room price calendars', async () => {
  const result = await collect({ fetchImpl: (url, request) => url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations
    ? success({ total: 1, list: [reserve(0, { priceDates: [] })] }) : fixture(url, request) })
  assert.equal(result.reservations.createdOrders, 1)
  assert.equal(result.reservations.plannedTodayRoomOrders, 1)
  assert.equal(result.reservations.plannedRoomNights, null)
  assert.equal(result.reservations.roomOrdersByChannel.MEITUAN.plannedRoomNights, null)
  assert.equal(result.reservations.roomOrdersByChannel.MEITUAN.todayPlannedRoomNights, null)
})

test('counts verified same-day hourly reservations as room orders and zero overnight stays', async () => {
  const hourly = { checkinType: '5', starts: '2026-12-01 15:00:00', ends: '2026-12-01 18:00:00',
    createdAt: '2026-12-01 23:15:00', roomState: '1', channel: 'CTRIP' }
  const rows = [
    reserve(0),
    reservations[19],
    reserve(1, hourly),
    reserve(2, { ...hourly, roomState: '2', state: '4' }),
  ]
  const result = await collect({ fetchImpl: (url, request) => url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations
    ? success({ total: rows.length, list: rows }) : fixture(url, request) })
  const summary = result.reservations
  assert.equal(summary.createdOrders, 4)
  assert.equal(summary.activeRoomOrders, 3)
  assert.equal(summary.hourlyRoomOrders, 1)
  assert.equal(summary.canceledRoomOrders, 1)
  assert.equal(summary.plannedTodayRoomOrders, 2)
  assert.equal(summary.todayPlannedRoomNights, 1)
  assert.equal(summary.futurePlannedRoomNights, 2)
  assert.equal(summary.plannedRoomNights, 3)
  assert.equal(summary.newPlannedRoomNightsInWindow, 2)
  assert.deepEqual(summary.roomOrdersByChannel.CTRIP, { active: 1, hourly: 1, canceled: 1, today: 1, future: 0,
    plannedRoomNights: 0, todayPlannedRoomNights: 0, futurePlannedRoomNights: 0, newPlannedRoomNightsInWindow: 0 })
})

test('verifies native full-day plans before arrival, while in house and after departure without inventing executed nights', async () => {
  for (const [state, roomState] of [['0', '0'], ['0', '1'], ['1', '3'], ['2', '4']]) {
    const sameDay = { ...reserve(1, { state, roomState, createdAt: '2026-12-01 23:15:00',
      starts: '2026-12-01 15:00:00', ends: '2026-12-01 18:00:00', channel: 'CTRIP' }),
      inhouseDay: 1, checkinMethod: '0', resvOrderType: '1' }
    const result = await collect({ fetchImpl: (url, request) => url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations
      ? success({ total: 2, list: [reserve(0), sameDay] }) : fixture(url, request) })
    assert.equal(result.reservations.plannedRoomNights, 2)
    assert.equal(result.reservations.todayPlannedRoomNights, 2)
    assert.equal(result.reservations.newPlannedRoomNightsInWindow, 1)
    assert.equal(result.reservations.hourlyRoomOrders, 0)
    sameDay.reserveRoomList[0].state = '2'
    const canceled = await collect({ fetchImpl: (url, request) => url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations
      ? success({ total: 1, list: [sameDay] }) : fixture(url, request) })
    assert.equal(canceled.reservations.plannedRoomNights, 0)
    assert.equal(canceled.reservations.canceledRoomOrders, 1)
  }
})

test('does not infer same-day full-day nights from missing, conflicting or multi-room native evidence', async () => {
  const sameDay = () => ({ ...reserve(1, { state: '2', roomState: '4',
    starts: '2026-12-01 15:00:00', ends: '2026-12-01 18:00:00' }), inhouseDay: 1, checkinMethod: '0', resvOrderType: '1' })
  const cases = [
    row => { delete row.inhouseDay },
    row => { row.inhouseDay = '1' },
    row => { row.inhouseDay = 0 },
    row => { row.inhouseDay = 2 },
    row => { delete row.checkinMethod },
    row => { row.checkinMethod = '1' },
    row => { delete row.resvOrderType },
    row => { row.resvOrderType = '2' },
    row => { row.preCheckoutTime = '2026-12-02 12:00:00' },
    row => { row.reserveRoomList[0].priceList[0].priceDate = '2026-12-02' },
    row => { row.reserveRoomList[0].priceList = [] },
    row => {
      row.roomCount = 2
      const second = structuredClone(row.reserveRoomList[0])
      second.resvRoomCode = 'PRIVATE-SECOND-ROOM'
      second.priceList[0].resvRoomCode = second.resvRoomCode
      row.reserveRoomList.push(second)
    },
  ]
  for (const change of cases) {
    const row = sameDay()
    change(row)
    const summary = (await collect({ fetchImpl: (url, request) => url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations
      ? success({ total: 1, list: [row] }) : fixture(url, request) })).reservations
    assert.equal(summary.createdOrders, 1)
    assert.equal(summary.plannedRoomNights, null)
    assert.equal(summary.roomOrdersByChannel.MEITUAN.plannedRoomNights, null)
  }
})

test('keeps overnight counts unknown for unsupported or unverified hourly reservations', async () => {
  const hourly = { checkinType: '5', starts: '2026-12-01 15:00:00', ends: '2026-12-01 18:00:00' }
  const wrongRoom = reserve(1, hourly)
  wrongRoom.reserveRoomList[0].priceList[0].resvRoomCode = 'OTHER-ROOM'
  for (const row of [
    reserve(1, { ...hourly, checkinType: '4' }),
    reserve(1, { ...hourly, checkinType: '6' }),
    reserve(1, { ...hourly, checkinType: '0' }),
    reserve(1, { ...hourly, ends: '2026-12-02 00:00:00' }),
    reserve(1, { ...hourly, ends: hourly.starts }),
    reserve(1, { ...hourly, priceDates: ['2026-12-02'] }),
    wrongRoom,
  ]) {
    const result = await collect({ fetchImpl: (url, request) => url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations
      ? success({ total: 2, list: [reserve(0), row] }) : fixture(url, request) })
    assert.equal(result.reservations.activeRoomOrders, 2)
    assert.equal(result.reservations.hourlyRoomOrders, row.checkinType === '5' ? 1 : 0)
    assert.equal(result.reservations.plannedRoomNights, null)
    assert.equal(result.reservations.roomOrdersByChannel.MEITUAN.plannedRoomNights, null)
  }
})

test('rejects cross-store and expired read data and prevents NOSHOW from becoming a cancellation event', async () => {
  await assert.rejects(collect({ fetchImpl: () => Response.json({ code: -801, data: null }) }), /GOLDEN_SWAN_ORDER_SESSION_EXPIRED/)
  await assert.rejects(collect({ fetchImpl: (url, request) => url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations
    ? success({ total: 1, list: [{ ...reservations[0], hotelCode: 'WRONG' }] }) : fixture(url, request) }), /STORE_SCOPE_INVALID/)
  const result = await collect({ fetchImpl: (url, request) => url.pathname === GOLDEN_SWAN_ORDER_PATHS.cancellations
    ? success({ total: 1, list: [{ ...cancellations[0], bizType: 'NOSHOW' }] }) : fixture(url, request) })
  assert.equal(result.cancellations, null)
  assert.match(result.failures.cancellations, /CANCELLATION_ROW_INVALID/)
})

test('retries a temporary reservation read once from page one while keeping the same coverage', async () => {
  let calls = 0
  const windows = []
  const result = await collect({ fetchImpl: (url, request) => {
    if (url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations) {
      const body = JSON.parse(request.body)
      windows.push([body.createTimeStart, body.createTimeEnd, body.preCheckinTime, body.preCheckinTimeEnd])
      calls += 1
      if (calls === 1) return new Response('', { status: 503 })
    }
    return fixture(url, request)
  } })
  assert.equal(result.reservations.plannedRoomNights, 21)
  assert.deepEqual(result.failures, {})
  assert.equal(calls, 4)
  assert.equal(new Set(windows.map(JSON.stringify)).size, 1)
})

test('persistent temporary errors are bounded and forbidden or expired reads are never blindly retried', async () => {
  for (const [status, attempts] of [[503, 2], [403, 1], [401, 1]]) {
    let calls = 0
    const result = await collect({ fetchImpl: (url, request) => {
      if (url.pathname === GOLDEN_SWAN_ORDER_PATHS.reservations) { calls += 1; return new Response('', { status }) }
      return fixture(url, request)
    } })
    assert.equal(calls, attempts)
    assert.equal(result.reservations, null)
    assert.equal(result.arrivals.registeredRoomOrders, 3)
  }
})
