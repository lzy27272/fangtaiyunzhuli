import assert from 'node:assert/strict'
import test from 'node:test'
import { goldenSwanOrderLines } from '../../../tools/uat/wecom/src/golden-swan-order-lines.mjs'
import { createReportMonitorWeComPayloads } from '../../../tools/uat/wecom/src/report-monitor-brief.mjs'
import { createCombinedOperationsWeComPayloads } from '../../../tools/uat/wecom/src/combined-operations-brief.mjs'

const businessDate = '2026-12-01'
const coverage = {
  createdFrom: '2026-12-01 00:00:00', createdThrough: '2026-12-01 23:59:59',
  plannedFrom: businessDate, plannedThrough: '2027-06-01',
  hourFrom: '2026-12-01 23:00:00', hourThrough: '2026-12-01 23:59:59',
}
const nativeOrders = {
  businessDate, dateBasis: 'SHANGHAI_CALENDAR_DATE', coverage,
  reservations: {
    createdOrders: 37, activeRoomOrders: 41, plannedRoomNights: 46,
    newOrdersInWindow: 1, newPlannedRoomNightsInWindow: 1,
    createdByChannel: { CTRIP: 21, MEITUAN: 16 },
    roomOrdersByChannel: { CTRIP: { active: 23, plannedRoomNights: 25 }, MEITUAN: { active: 18, plannedRoomNights: 21 } },
  },
  arrivals: { registeredRoomOrders: 32, byChannel: { CTRIP: 16, MEITUAN: 15, FRONT_DESK: 1 } },
  cancellations: { events: 5, affectedOrders: 5, eventsInWindow: 0, affectedOrdersInWindow: 0 },
}
const overview = { roomCount: 51 }
const hotel = { hotelName: '测试门店' }
const monitor = {
  ...hotel, businessDate, cutoffAt: '2026-12-02T00:26:09+08:00', completeness: 'PARTIAL',
  sources: Array.from({ length: 4 }, () => ({ completeness: 'COMPLETE' })),
  metrics: {
    totalRevenue: { state: 'AVAILABLE', value: 3688.91 },
    adr: { state: 'AVAILABLE', value: 119 }, revPar: { state: 'AVAILABLE', value: 72.33 },
    soldRooms: { state: 'AVAILABLE', value: 31, unit: 'ROOM' },
    availableRooms: { state: 'AVAILABLE', value: 20 }, sellProgress: { state: 'AVAILABLE', value: 60.78 },
  },
  inventory: [],
}
const futureRows = Array.from({ length: 15 }, (_, index) => ({
  stayDate: `2026-12-${String(1 + index).padStart(2, '0')}`,
  roomCount: 51, bookedRoomNights: 11 + index, availableRooms: 40 - index, occupancyPercent: 50,
  adr: 119, hourlyNetRoomNights: null, cumulativeNetRoomNights: null, previousDayNetRoomNights: null,
}))
const snapshot = {
  businessDate, observedAt: monitor.cutoffAt, overview, vendorKey: 'OTHER:金天鹅', nativeOrders, orders: [],
  futureBookingChanges: { daily: futureRows },
}

const payloadsFor = (sample, currentMonitor = monitor, selectedHotel = hotel) => [
  createReportMonitorWeComPayloads(currentMonitor, { snapshot: sample })[0],
  createCombinedOperationsWeComPayloads({ hotel: selectedHotel, monitor: currentMonitor, snapshot: sample })[0],
]

test('renders the same time, scope and native groups in the existing today and combined templates', () => {
  const payloads = payloadsFor(snapshot)
  assert.match(payloads[0].text.content, /^测试门店｜今日收益分析/u)
  assert.match(payloads[0].text.content, /已售｜31间(?:\n|｜)/u)
  assert.match(payloads[1].text.content, /^测试门店｜经营综合简报/u)
  for (const { text: { content } } of payloads) {
    assert.match(content, /自然日2026-12-01截至23:59:59｜预订单预抵2026-12-01至2027-06-01/u)
    assert.match(content, /预订单37单｜有效41房单｜计划46间夜/u)
    assert.match(content, /登记入住32房单｜取消事件5次，涉及5母单/u)
    assert.match(content, /携程 21\/23\/25\/16｜美团 16\/18\/21\/15｜前台 0\/0\/0\/1/u)
    assert.match(content, /小时进单｜23:00:00→23:59:59/u)
    assert.match(content, /新增1预订单｜所含计划1间夜｜取消0次\/0母单/u)
    assert.doesNotMatch(content, /今天暂无订单|今日暂无订单|当日订单｜有效0|当前取消｜0/u)
    assert.ok(Buffer.byteLength(content, 'utf8') <= 1900)
  }
})

test('both native briefs label hourly rooms separately without turning them into overnight nights', () => {
  const sample = structuredClone(snapshot)
  sample.nativeOrders.reservations.hourlyRoomOrders = 1
  sample.nativeOrders.reservations.plannedRoomNights = 45
  for (const payload of payloadsFor(sample)) {
    assert.match(payload.text.content, /有效41房单｜计划45间夜/u)
    assert.match(payload.text.content, /时租1房单另计，不计过夜间夜/u)
    assert.ok(Buffer.byteLength(payload.text.content, 'utf8') <= 1900)
  }
})

test('keeps unproved native orders pending independently from verified zero values', () => {
  const zeroReservations = {
    createdOrders: 0, activeRoomOrders: 0, plannedRoomNights: null,
    createdByChannel: {}, roomOrdersByChannel: {}, newOrdersInWindow: 0, newPlannedRoomNightsInWindow: null,
  }
  const qualified = { ...snapshot, nativeOrders: { ...nativeOrders,
    reservations: zeroReservations, arrivals: null, cancellations: null,
  } }
  for (const { text: { content } } of payloadsFor(qualified)) {
    assert.match(content, /预订单0单｜有效0房单｜计划—间夜/u)
    assert.match(content, /登记入住—房单｜取消事件—次，涉及—母单/u)
    assert.match(content, /新增0预订单｜所含计划—间夜｜取消—次\/—母单/u)
    assert.match(content, /— 待核验/u)
  }
  for (const orders of [null, { ...nativeOrders, businessDate: '2026-12-02' }]) {
    for (const { text: { content } } of payloadsFor({ ...snapshot, nativeOrders: orders })) {
      assert.match(content, /订单数据｜待核验/u)
      assert.match(content, /小时进单｜待核验/u)
      assert.doesNotMatch(content, /订单｜有效0|今日暂无订单|当前取消｜0/u)
    }
  }
})

test('preserves the scope and five full channel tuples in a single 1900-byte combined brief', () => {
  const channels = ['CTRIP', 'MEITUAN', 'FEIZHU', 'TONGCHENG', 'DOUYIN']
  const wideOrders = { ...nativeOrders,
    reservations: {
      ...nativeOrders.reservations, createdOrders: 500, activeRoomOrders: 50_000, plannedRoomNights: 9_300_000,
      createdByChannel: Object.fromEntries(channels.map(key => [key, 100])),
      roomOrdersByChannel: Object.fromEntries(channels.map(key => [key, { active: 10_000, plannedRoomNights: 1_860_000 }])),
    },
    arrivals: { registeredRoomOrders: 500, byChannel: Object.fromEntries(channels.map(key => [key, 100])) },
  }
  const longHotel = { hotelName: '金'.repeat(40) }
  const payloads = createCombinedOperationsWeComPayloads({
    hotel: longHotel, monitor, snapshot: { ...snapshot, nativeOrders: wideOrders }, messagePrefix: '正在进行统一经营播报预览',
  })
  assert.equal(payloads.length, 1)
  const content = payloads[0].text.content
  assert.ok(Buffer.byteLength(content, 'utf8') <= 1900)
  for (const label of ['携程', '美团', '飞猪', '同程', '抖音']) {
    assert.ok(content.includes(`${label} 100/10000/1860000/100`))
  }
  assert.match(content, /预订单预抵2026-12-01至2027-06-01/u)
  assert.match(content, /📊当日\+未来14天/u)
  assert.match(content, /12-15｜/u)
})

test('reports any shortened channel detail without trimming the date, counts, or hour window', () => {
  const { daily, hourly } = goldenSwanOrderLines(snapshot, { maxBytes: 310 })
  const content = [...daily, ...hourly].join('\n')
  assert.ok(Buffer.byteLength(content, 'utf8') <= 310)
  assert.match(content, /\d类(?:未展开)?/u)
  assert.match(content, /自然日2026-12-01截至23:59:59｜预订单预抵2026-12-01至2027-06-01/u)
  assert.match(content, /预订单37单｜有效41房单｜计划46间夜/u)
  assert.match(content, /23:00:00→23:59:59/u)
})
