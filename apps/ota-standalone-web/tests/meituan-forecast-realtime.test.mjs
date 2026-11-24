import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isMeituanLiveFunnelResponse, isMeituanLiveRoomNightsResponse, isMeituanWeeklyBookingResponse,
  projectMeituanLiveFunnel, projectMeituanLiveRoomNights, projectMeituanWeeklyBookings,
} from '../../../tools/labs/ota-browser/meituan-forecast-source.mjs'

const frame = {}
const scope = { poiId: '123456', partnerId: '654321' }
const url = 'https://eb.meituan.com/api/shepherdGw/bizDatacenter/hotel/eb/dataCenter/analyse/flowConversion?poiId=123456&partnerId=654321&dataScope=vpoi'
const response = (urlValue, requestFrame = frame) => ({
  url: () => urlValue, request: () => ({ method: () => 'GET', frame: () => requestFrame }),
})

test('the live funnel requires the exact merchant, reporting scope and today selection', () => {
  assert.equal(isMeituanLiveFunnelResponse(response(url + '&dateRange=0'), frame, scope), true)
  assert.equal(isMeituanLiveFunnelResponse(response(url + '&dateRange=1'), frame, scope), false)
  assert.equal(isMeituanLiveFunnelResponse(response(url + '&dateRange=0&dateRange=1'), frame, scope), false)
  assert.equal(isMeituanLiveFunnelResponse(response(url + '&dateRange=0&startDate=2026-11-22'), frame, scope), false)
  assert.equal(isMeituanLiveFunnelResponse(response(url.replace('vpoi', 'other') + '&dateRange=0'), frame, scope), false)
  assert.equal(isMeituanLiveFunnelResponse(response(url.replace('654321', '444444') + '&dateRange=0'), frame, scope), false)
  assert.equal(isMeituanLiveFunnelResponse(response(url + '&dateRange=0', {}), frame, scope), false)
})

test('the early-morning funnel keeps numeric zero payments and rejects unknown values', () => {
  const root = { status: 0, data: {
    rtDataUpdateTime: String(Date.parse('2026-11-23T23:49:17.115Z')),
    indexName: { exposureUV: '曝光人数', intentionUV: '浏览人数', payOrderCnt: '支付订单数' },
    myHotel: { exposureUV: 440, intentionUV: 60, payOrderCnt: 0 },
  } }
  const observed = '2026-11-23T23:49:18.000Z'
  assert.deepEqual(projectMeituanLiveFunnel(root, observed), {
    businessDate: '2026-11-24', sourceUpdatedAt: '2026-11-23T23:49:17.115Z', observedAt: observed,
    period: 'LIVE', exposure: 440, browse: 60, paid: 0,
  })
  for (const payOrderCnt of [undefined, null, '-']) {
    assert.throws(() => projectMeituanLiveFunnel({ ...root, data: { ...root.data,
      myHotel: { ...root.data.myHotel, payOrderCnt } } }, observed), /PAID_UNAVAILABLE/)
  }
  assert.throws(() => projectMeituanLiveFunnel({ status: 403 }, observed), /RESPONSE_UNVERIFIED/)
})

test('room nights must come from the exact selected merchant’s live business homepage', () => {
  const home = 'https://eb.meituan.com/api/v1/ebooking/home/businessData?poiId=123456&partnerId=654321&dataScope=vpoi&deviceType=1&dateRange=0'
  assert.equal(isMeituanLiveRoomNightsResponse(response(home), frame, scope), true)
  for (const wrong of [home + '&deviceType=1', home.replace('deviceType=1', 'deviceType=2'),
    home.replace('dateRange=0', 'dateRange=1'), home + '&endDate=2026-11-24',
    home.replace('poiId=123456', 'poiId=111111'), url + '&dateRange=0']) {
    assert.equal(isMeituanLiveRoomNightsResponse(response(wrong), frame, scope), false)
  }
  assert.equal(isMeituanLiveRoomNightsResponse(response(home, {}), frame, scope), false)
})

test('live room nights keep exact zeroes and require the current Beijing source date', () => {
  const sold = { id: 'PAY_ROOMNIGHT', title: '销售间夜', value: '23', unit: null, suffix: '间夜' }
  const stayed = { id: 'CONSUME_ROOMNIGHT_SPLIT_EX_7DAYS_REFUND', title: '入住间夜', value: 0, unit: null, suffix: '间夜' }
  const root = { status: 0, data: { cards: [sold, stayed], rtDataUpdateTime: '数据更新时间：2026/11/24 21:48' } }
  const observedAt = '2026-11-24T13:48:22.000Z'
  assert.deepEqual(projectMeituanLiveRoomNights(root, observedAt), {
    businessDate: '2026-11-24', sourceUpdatedAt: '2026-11-24T13:48:00.000Z', observedAt,
    period: 'LIVE', sold: 23, stayed: 0,
  })
  for (const cards of [[sold], [sold, sold, stayed], [sold, { ...stayed, title: '满房率' }],
    [sold, { ...stayed, value: '-' }], [sold, { ...stayed, unit: '万' }]]) {
    assert.throws(() => projectMeituanLiveRoomNights({ ...root, data: { ...root.data, cards } }, observedAt),
      /ROOM_NIGHTS_UNVERIFIED/)
  }
  assert.throws(() => projectMeituanLiveRoomNights(root, '2026-11-24T15:00:01.000Z'), /UPDATE_STALE/)
  assert.throws(() => projectMeituanLiveRoomNights(root, '2026-11-24T16:02:00.000Z'), /DATE_MISMATCH/)
  assert.throws(() => projectMeituanLiveRoomNights({ ...root, data: { ...root.data,
    rtDataUpdateTime: '数据更新时间：2026/02/30 21:48' } }, observedAt), /TIME_UNVERIFIED/)
})

test('the booking curve requires a scoped 7-day report and exactly 24 valid hours', () => {
  const bookingUrl = 'https://eb.meituan.com/api/shepherdGw/bizDatacenter/hotel/eb/dataCenter/crowd/persona?poiId=123456&partnerId=654321'
  assert.equal(isMeituanWeeklyBookingResponse(response(bookingUrl + '&dateRange=7'), frame, scope), true)
  assert.equal(isMeituanWeeklyBookingResponse(response(bookingUrl + '&dateRange=30'), frame, scope), false)
  assert.equal(isMeituanWeeklyBookingResponse(response(bookingUrl + '&dateRange=7&dateRange=30'), frame, scope), false)
  assert.equal(isMeituanWeeklyBookingResponse(response(bookingUrl.replace('654321', '444444') + '&dateRange=7'), frame, scope), false)
  assert.equal(isMeituanWeeklyBookingResponse(response(bookingUrl + '&dateRange=7', {}), frame, scope), false)
  const rows = Array.from({ length: 24 }, (_, hour) => ({
    name: `${String(hour).padStart(2, '0')}:00`, current: hour === 23 ? 8 : 4, peerAvg: hour === 23 ? 8 : 4,
  }))
  const payload = detail => ({ status: 0, data: { reserveOfHours: { detail } } })
  const observedAt = '2026-11-23T15:10:08.000Z'
  const booking = projectMeituanWeeklyBookings(payload([...rows].reverse()), observedAt)
  assert.deepEqual(booking.hours[23], { hour: 23, ownPercent: 8, peerPercent: 8 })
  assert.equal(booking.period, 'LAST_7_DAYS')
  assert.throws(() => projectMeituanWeeklyBookings(payload([...rows.slice(0, 23), rows[0]]), observedAt), /HOUR_UNVERIFIED/)
  assert.throws(() => projectMeituanWeeklyBookings(payload(rows.slice(1)), observedAt), /DISTRIBUTION_UNVERIFIED/)
  assert.throws(() => projectMeituanWeeklyBookings(payload(rows.map(row => ({ ...row, current: 4 }))), observedAt), /DISTRIBUTION_UNVERIFIED/)
})
