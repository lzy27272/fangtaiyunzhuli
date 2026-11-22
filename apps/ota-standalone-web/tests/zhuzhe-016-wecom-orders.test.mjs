import assert from 'node:assert/strict'
import test from 'node:test'
import { zhuzhe016OrderBriefLines } from '../../../tools/uat/zhuzhe-016-wecom-orders.mjs'

const bucket = ({ active = 0, today = 0, future = 0, canceled = 0, arrived = 0 } = {}) =>
  ({ active, today, future, canceled, arrived })

const activity = (extra = {}) => ({
  observedAt: '2026-11-22T02:17:00.000Z',
  byChannel: {},
  arrivalsVerified: false,
  hourly: {
    startAt: '2026-11-22T01:06:00.000Z', endAt: '2026-11-22T02:06:00.000Z',
    newByChannel: {}, canceledByChannel: null,
  },
  ...extra,
})

test('016 order block preserves the existing placeholders when no authorized activity exists', () => {
  assert.deepEqual(zhuzhe016OrderBriefLines(null), {
    dailyOrders: ['渠道订单｜待核验｜入住订单｜待核验'],
    hourlyOrders: ['小时订单｜新增待核验｜取消待核验'],
  })
})

test('016 room-order counts follow a stable channel tuple without confusing plans with arrivals', () => {
  const { dailyOrders, hourlyOrders } = zhuzhe016OrderBriefLines(activity({
    byChannel: {
      TMC: bucket({ active: 3, today: 2, future: 1, canceled: 1 }),
      MEITUAN: bucket({ active: 4, today: 3, future: 1, canceled: 2 }),
      TONGCHENG: bucket({ active: 1, today: 1 }),
      FRONT_DESK: bucket({ active: 2, today: 2, arrived: 2 }),
    },
    arrivalsVerified: true,
    hourly: {
      ...activity().hourly, newByChannel: { TMC: 1, MEITUAN: 2 }, canceledByChannel: { MEITUAN: 1 },
    },
  }))
  assert.deepEqual(dailyOrders, [
    '房单采集｜11-22 10:17（北京时间）',
    '渠道顺序｜美团/前台散客/同程/中央商旅TMC',
    '今日有效预订｜10单（4/2/1/3）｜今日预订已取消｜3单（2/0/0/1）',
    '当日到店预订｜8单（3/2/1/2）｜远期到店预订｜2单（1/0/0/1）',
    '今日住哲登记入住｜2单（0/2/0/0）',
  ])
  assert.deepEqual(hourlyOrders, [
    '✅小时进单｜09:06→10:06',
    '渠道顺序｜美团/中央商旅TMC',
    '小时新增预订｜3单（2/1）｜观察取消（今日下单）｜1单（1/0）',
  ])
})

test('016 reports genuine zero counts separately from unresolved check-in and cancellation fields', () => {
  const result = zhuzhe016OrderBriefLines(activity({ byChannel: { MEITUAN: bucket({ canceled: null, arrived: 50 }) } }))
  assert.match(result.dailyOrders.join('\n'), /今日有效预订｜0单｜今日预订已取消｜待核验/u)
  assert.match(result.dailyOrders.join('\n'), /当日到店预订｜0单｜远期到店预订｜0单\n今日住哲登记入住｜待核验/u)
  assert.match(result.hourlyOrders.join('\n'), /小时新增预订｜0单｜观察取消（今日下单）｜待核验/u)
  const knownZero = zhuzhe016OrderBriefLines(activity({ hourly: { ...activity().hourly, canceledByChannel: {} } }))
  assert.match(knownZero.hourlyOrders.join('\n'), /观察取消（今日下单）｜0单/u)
})

test('016 order block keeps the actual Beijing window and emits no unknown source or guest strings', () => {
  const clean = zhuzhe016OrderBriefLines(activity({ byChannel: {
    MEITUAN: { ...bucket({ today: 1 }), guestName: 'PRIVATE_GUEST_NAME' },
    PRIVATE_CHANNEL: bucket({ today: 9 }),
  }, hourly: {
    startAt: '2026-11-21T15:45:00.000Z', endAt: '2026-11-21T16:45:00.000Z',
    newByChannel: { PRIVATE_CHANNEL: 9 }, canceledByChannel: {},
  } }))
  assert.match(clean.dailyOrders.join('\n'), /当日到店预订｜待核验/u)
  assert.match(clean.hourlyOrders.join('\n'), /11-21 23:45→11-22 00:45/u)
  assert.doesNotMatch([...clean.dailyOrders, ...clean.hourlyOrders].join('\n'), /PRIVATE_/u)
  const invalid = zhuzhe016OrderBriefLines(activity({ hourly: { ...activity().hourly, endAt: '2026-11-22T02:18:00.000Z' } }))
  assert.deepEqual(invalid.hourlyOrders, ['小时订单｜新增待核验｜取消待核验'])
})

test('016 order block retains counts inside its byte budget when all channel tuples are excessive', () => {
  const channels = ['CTRIP', 'MEITUAN', 'FEIZHU', 'DOUYIN', 'FRONT_DESK', 'WEDDING', 'TONGCHENG', 'TMC', 'OTHER']
  const counts = Object.fromEntries(channels.map((channel) => [channel, 1_000_000]))
  const maximum = zhuzhe016OrderBriefLines(activity({
    arrivalsVerified: true,
    byChannel: Object.fromEntries(channels.map((channel) => [channel,
      bucket({ active: 1_000_000, today: 1_000_000, future: 1_000_000, canceled: 1_000_000, arrived: 1_000_000 })])),
    hourly: { ...activity().hourly, newByChannel: counts, canceledByChannel: counts },
  }))
  const text = [...maximum.dailyOrders, ...maximum.hourlyOrders].join('\n')
  assert.match(text, /今日有效预订｜9000000单/u)
  assert.match(text, /小时新增预订｜9000000单/u)
  assert.doesNotMatch(text, /渠道顺序/u)
  assert.ok(Buffer.byteLength(text, 'utf8') <= 640)
})
