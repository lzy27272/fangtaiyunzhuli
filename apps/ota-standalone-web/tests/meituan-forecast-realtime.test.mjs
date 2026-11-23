import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isMeituanLiveBusinessResponse, isMeituanWeeklyBookingResponse, projectMeituanLiveBusiness, projectMeituanWeeklyBookings,
} from '../../../tools/labs/ota-browser/meituan-forecast-source.mjs'

const frame = {}
const scope = { poiId: '123456', partnerId: '654321' }
const url = 'https://eb.meituan.com/api/v1/ebooking/home/businessData?poiId=123456&partnerId=654321'
const response = (urlValue, requestFrame = frame) => ({
  url: () => urlValue, request: () => ({ method: () => 'GET', frame: () => requestFrame }),
})

test('only the confirmed merchant and today response are accepted even when yesterday has the identical update clock', () => {
  assert.equal(isMeituanLiveBusinessResponse(response(url + '&dateRange=0'), frame, scope), true)
  assert.equal(isMeituanLiveBusinessResponse(response(url + '&dateRange=1'), frame, scope), false)
  assert.equal(isMeituanLiveBusinessResponse(response(url + '&dateRange=0&dateRange=1'), frame, scope), false)
  assert.equal(isMeituanLiveBusinessResponse(response(url.replace('654321', '444444') + '&dateRange=0'), frame, scope), false)
  assert.equal(isMeituanLiveBusinessResponse(response(url + '&dateRange=0', {}), frame, scope), false)
  const root = { status: 0, data: {
    rtDataUpdateTime: '数据更新时间：2026/11/23 23:10',
    cards: [{ title: '曝光人数', value: 2937 }, { title: '浏览人数', value: 339 }, { title: '支付订单数', value: 25 }],
  } }
  const observed = '2026-11-23T15:10:08.000Z'
  assert.deepEqual(projectMeituanLiveBusiness(root, observed), {
    businessDate: '2026-11-23', sourceUpdatedAt: '2026-11-23T15:10:00.000Z', observedAt: observed,
    period: 'LIVE', exposure: 2937, browse: 339, paid: 25,
  })
  assert.throws(() => projectMeituanLiveBusiness({ status: 403 }, observed), /RESPONSE_UNVERIFIED/)
  assert.throws(() => projectMeituanLiveBusiness({ ...root, data: { ...root.data, cards: root.data.cards.slice(0, 2) } },
    observed), /COUNT_UNVERIFIED/)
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
