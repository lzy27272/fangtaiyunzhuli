import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isMeituanLiveFunnelResponse, isMeituanLiveRoomNightsResponse, isMeituanWeeklyBookingResponse,
  isMeituanYesterdayFunnelResponse, projectMeituanLiveFunnel, projectMeituanYesterdayFunnel,
  projectMeituanLiveRoomNights, projectMeituanWeeklyBookings, readMeituanRoomNights,
  readMeituanYesterdayFunnel,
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

test('the yesterday funnel requires the exact scoped provider GET in the selected frame', () => {
  const yesterday = url + '&dateRange=1'
  assert.equal(isMeituanYesterdayFunnelResponse(response(yesterday), frame, scope), true)
  for (const other of [url + '&dateRange=0', yesterday + '&dateRange=1', yesterday + '&startDate=2026-11-27',
    yesterday.replace('poiId=123456', 'poiId=777777'), yesterday.replace('dataScope=vpoi', 'dataScope=hotel')]) {
    assert.equal(isMeituanYesterdayFunnelResponse(response(other), frame, scope), false)
  }
  assert.equal(isMeituanYesterdayFunnelResponse(response(yesterday, {}), frame, scope), false)
})

test('the yesterday terminal browse requires a valid Shanghai yesterday and a published numeric count', () => {
  const root = { status: 0, data: { indexName: { exposureUV: '曝光人数', intentionUV: '浏览人数',
    payOrderCnt: '支付订单数' }, myHotel: { exposureUV: 1200, intentionUV: 452, payOrderCnt: 17 } } }
  const scope = { businessDate: '2026-11-28', observedAt: '2026-11-29T01:36:00.000Z' }
  assert.deepEqual(projectMeituanYesterdayFunnel(root, scope), { ...scope, browse: 452,
    source: 'MEITUAN_OFFICIAL_YESTERDAY_FUNNEL', exposure: 1200, paid: 17 })
  assert.throws(() => projectMeituanYesterdayFunnel(root, { ...scope, businessDate: '2026-11-27' }), /DATE_MISMATCH/)
  assert.throws(() => projectMeituanYesterdayFunnel(root, { ...scope, observedAt: '2026-11-29T01:14:00.000Z' }), /DAILY_NOT_PUBLISHED/)
  assert.throws(() => projectMeituanYesterdayFunnel({ ...root, status: 403 }, scope), /RESPONSE_UNVERIFIED/)
  assert.throws(() => projectMeituanYesterdayFunnel({ ...root, data: { ...root.data,
    myHotel: { ...root.data.myHotel, intentionUV: '-' } } }, scope), /COUNT_UNVERIFIED/)
})

test('yesterday browse is read after switching the official funnel controls to yesterday', async () => {
  const clicks = []
  let selected = '昨日', deliver
  const merchant = { url: () => 'https://eb.meituan.com/newhb-sub-app/data-center-pc/index.html' }
  merchant.getByText = label => {
    const element = { filter: () => element, first: () => element, count: async () => 1,
      waitFor: async () => {}, locator: () => merchant,
      evaluate: async callback => callback({ matches: () => selected === label, parentElement: null,
        classList: [], querySelector: () => null, innerText: label }),
      click: async () => {
        clicks.push(label)
        if (label === '今日实时' || label === '昨日') selected = label
        if (label === '昨日') deliver?.()
      } }
    return element
  }
  const root = { status: 0, data: { indexName: { intentionUV: '浏览人数' }, myHotel: { intentionUV: 452 } } }
  const provider = { ...response(url + '&dateRange=1', merchant), status: () => 200,
    body: async () => Buffer.from(JSON.stringify(root)) }
  const page = { waitForResponse: predicate => new Promise(resolve => {
    deliver = () => { assert.equal(predicate(provider), true); resolve(provider) }
  }) }
  const result = await readMeituanYesterdayFunnel({ frame: merchant, page, scope,
    businessDate: '2026-11-28', now: () => new Date('2026-11-29T01:36:00.000Z') })
  assert.deepEqual(clicks, ['流量分析', '今日实时', '昨日'])
  assert.equal(result.browse, 452)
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
  for (const [cards, error] of [
    [[sold], /CARD_MISSING/],
    [[sold, sold, stayed], /CARD_DUPLICATE/],
    [[sold, { ...stayed, title: '满房率' }], /CARD_SCHEMA_UNVERIFIED/],
    [[sold, { ...stayed, value: '-' }], /CARD_EMPTY/],
    [[sold, { ...stayed, value: 'unknown' }], /CARD_VALUE_UNVERIFIED/],
    [[sold, { ...stayed, unit: '万' }], /CARD_SCHEMA_UNVERIFIED/],
  ]) {
    assert.throws(() => projectMeituanLiveRoomNights({ ...root, data: { ...root.data, cards } }, observedAt),
      error)
  }
  assert.throws(() => projectMeituanLiveRoomNights(root, '2026-11-24T15:00:01.000Z'), /UPDATE_STALE/)
  assert.throws(() => projectMeituanLiveRoomNights(root, '2026-11-24T16:02:00.000Z'), /DATE_MISMATCH/)
  assert.throws(() => projectMeituanLiveRoomNights({ ...root, data: { ...root.data,
    rtDataUpdateTime: '数据更新时间：2026/02/30 21:48' } }, observedAt), /TIME_UNVERIFIED/)
})

test('transient missing or empty room-night card is reconfirmed once in the same scoped session', async () => {
  const sold = { id: 'PAY_ROOMNIGHT', title: '销售间夜', value: '23', unit: null, suffix: '间夜' }
  const stayed = { id: 'CONSUME_ROOMNIGHT_SPLIT_EX_7DAYS_REFUND', title: '入住间夜', value: 0, unit: null, suffix: '间夜' }
  const root = cards => ({ status: 0, data: { cards, rtDataUpdateTime: '数据更新时间：2026/11/24 21:48' } })
  const home = 'https://eb.meituan.com/api/v1/ebooking/home/businessData?poiId=123456&partnerId=654321&dataScope=vpoi&deviceType=1&dateRange=0'
  const observedAt = '2026-11-24T13:48:22.000Z'
  const makeBrowser = payloads => {
    const clicks = []
    const frame = { url: () => 'https://eb.meituan.com/newhb-sub-app/data-center-pc/index.html' }
    frame.getByText = label => {
      const node = { filter: () => node, first: () => node, count: async () => 1,
        waitFor: async () => {}, click: async () => { clicks.push(label) }, locator: () => frame }
      return node
    }
    let reads = 0
    const page = { waitForResponse: async predicate => {
      const payload = payloads[reads++]
      const result = { ...response(home, frame), status: () => payload.status ?? 200,
        body: async () => Buffer.from(JSON.stringify(payload.root ?? root([sold, stayed]))) }
      assert.equal(predicate(result), true)
      return result
    } }
    return { frame, page, clicks, reads: () => reads }
  }
  for (const cards of [[sold], [sold, { ...stayed, value: '-' }]]) {
    const browser = makeBrowser([{ root: root(cards) }, { root: root([sold, stayed]) }])
    const result = await readMeituanRoomNights({ ...browser, scope, now: () => new Date(observedAt) })
    assert.equal(result.sold, 23)
    assert.equal(result.stayed, 0)
    assert.equal(browser.reads(), 2)
    assert.deepEqual(browser.clicks.filter(label => label === '昨日' || label === '今日实时'),
      ['昨日', '今日实时', '昨日', '今日实时'])
  }
  for (const [payload, error] of [
    [{ status: 403 }, /MEITUAN_DATA_HTTP_403/],
    [{ root: root([sold, sold, stayed]) }, /CARD_DUPLICATE/],
    [{ root: root([sold, { ...stayed, value: 'unknown' }]) }, /CARD_VALUE_UNVERIFIED/],
  ]) {
    const browser = makeBrowser([payload])
    await assert.rejects(readMeituanRoomNights({ ...browser, scope, now: () => new Date(observedAt) }), error)
    assert.equal(browser.reads(), 1)
  }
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
