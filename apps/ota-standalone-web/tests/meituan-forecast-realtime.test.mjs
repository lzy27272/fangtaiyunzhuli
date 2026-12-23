import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isMeituanLiveFunnelResponse, isMeituanLiveRoomNightsResponse, isMeituanWeeklyBookingResponse,
  isMeituanYesterdayFunnelResponse, projectMeituanLiveFunnel, projectMeituanYesterdayFunnel,
  projectMeituanLiveRoomNights, projectMeituanLiveComparisonCards, projectMeituanWeeklyBookings,
  readMeituanRoomNights, readMeituanLiveComparisonCards,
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

const comparisonCards = () => [
  { id: 'EXPOSURE_UV', title: '曝光人数', value: '2337', unit: null, suffix: '次', extAttrs: [
    { key: 'COMPARE', name: '较上期', values: ['+', '121.73%'] },
    { key: 'TEXT', name: '同行排名', values: ['4/21'] },
    { key: 'TEXT', name: '同行均值', values: '1480.86', unit: null },
  ] },
  { id: 'INTENTION_UV', title: '浏览人数', value: '229', unit: null, suffix: '人', extAttrs: [
    { key: 'TEXT', name: '同行排名', values: ['4/21'] },
    { key: 'TEXT', name: '同行均值', values: '136.9', unit: null },
  ] },
  { id: 'PAY_ORDER_CNT', title: '支付订单数', value: '16', unit: null, suffix: '单', extAttrs: [
    { key: 'COMPARE', name: '较上期', values: ['-'] },
    { key: 'TEXT', name: '同行排名', values: ['6/21'] },
    { key: 'TEXT', name: '同行均值', values: '11.1', unit: null },
  ] },
  // A different metric's rank must never be assigned to payment count.
  { id: 'PAY_ORDER_CNT_UV', title: '支付转化率', value: '6.99', unit: null, suffix: '%', extAttrs: [
    { key: 'TEXT', name: '同行排名', values: ['14/21'] },
  ] },
]
const comparisonRoot = cards => ({ status: 0, data: {
  rtDataUpdateTime: '数据更新时间：2026/12/09 14:44', cards,
} })
const comparisonObserved = '2026-12-09T06:44:27.743Z'

test('live business cards preserve the three exact metrics, rank and peer average without mixing conversion rate', () => {
  const result = projectMeituanLiveComparisonCards(comparisonRoot(comparisonCards()), comparisonObserved)
  assert.equal(result.period, 'LIVE')
  assert.equal(result.businessDate, '2026-12-09')
  assert.equal(result.sourceUpdatedAt, '2026-12-09T06:44:00.000Z')
  assert.deepEqual(result.cards.map(card => [card.id, card.value, card.suffix, card.rank]), [
    ['EXPOSURE_UV', 2337, '次', { position: 4, peers: 21 }],
    ['INTENTION_UV', 229, '人', { position: 4, peers: 21 }],
    ['PAY_ORDER_CNT', 16, '单', { position: 6, peers: 21 }],
  ])
  assert.deepEqual(result.cards[0].comparisons[2],
    { kind: 'TEXT', label: '同行均值', values: ['1480.86'] })
  assert.deepEqual(result.cards[2].comparisons[0],
    { kind: 'COMPARE', label: '较上期', values: ['-'] })
  assert.equal(result.rates[0].value, 6.99)
  assert.deepEqual(result.rates[0].rank, { position: 14, peers: 21 })
  assert.deepEqual(result.rates[0].comparisons, [])
})

test('missing, ambiguous or invalid payment conversion does not affect the three live counts', () => {
  const parse = rows => projectMeituanLiveComparisonCards(comparisonRoot(rows), comparisonObserved)
  for (const change of [
    rows => rows.pop(), rows => rows.push(rows[3]),
    rows => { rows[3].unit = '万' }, rows => { rows[3].title = '订单转化率' },
    rows => { rows[3].suffix = '单' }, rows => { rows[3].id = 'OTHER' },
    ...['-', null, '', '—', true, ['6.99'], -1, '101', '6.99%', '1e2'].map(value => rows => { rows[3].value = value }),
  ]) {
    const rows = comparisonCards()
    change(rows)
    const result = parse(rows)
    assert.deepEqual(result.rates, [])
    assert.deepEqual(result.cards.map(card => card.rank.position), [4, 4, 6])
  }
})

test('payment rate retains an explicit zero, omits unverified peer data and never copies unrelated attributes', () => {
  const rows = comparisonCards()
  rows[3].value = '0.00'
  rows[3].extAttrs.push({ key: 'TEXT', name: '同行均值', values: '7.00%' },
    { key: 'TEXT', name: '备注', values: ['PRIVATE'] })
  for (const rank of ['-', '0/21', '22/21', '4', '4/21/23']) {
    rows[3].extAttrs[0].values = [rank]
    const { rates } = projectMeituanLiveComparisonCards(comparisonRoot(rows), comparisonObserved)
    assert.deepEqual(rates, [{ id: 'PAY_ORDER_CNT_UV', label: '支付转化率', value: 0, displayValue: '0.00',
      suffix: '%', source: 'PLATFORM', rank: null,
      ...(rank === '-' ? { notProvided: ['rank'] } : {}),
      comparisons: [{ kind: 'TEXT', label: '同行均值', values: ['7.00'] }] }])
  }
  rows[3].extAttrs[0].values = ['4/21']
  rows[3].extAttrs.push(...rows[3].extAttrs)
  const { rates } = projectMeituanLiveComparisonCards(comparisonRoot(rows), comparisonObserved)
  assert.equal(rates[0].rank, null)
  assert.deepEqual(rates[0].comparisons, [])
})

test('live comparison cards reject duplicates, wrong labels and stale dates; unknown value stays null', () => {
  const cards = comparisonCards()
  const unknown = structuredClone(cards)
  unknown[1].value = '-'
  assert.equal(projectMeituanLiveComparisonCards(comparisonRoot(unknown), comparisonObserved).cards[1].value, null)
  const unpublishedPaid = structuredClone(cards)
  unpublishedPaid[2].value = '-'
  unpublishedPaid[2].unit = '-'
  unpublishedPaid[2].extAttrs[1].values = ['-']
  const partial = projectMeituanLiveComparisonCards(comparisonRoot(unpublishedPaid), comparisonObserved)
  assert.deepEqual(partial.cards[0].rank, { position: 4, peers: 21 })
  assert.deepEqual(partial.cards[1].rank, { position: 4, peers: 21 })
  assert.equal(partial.cards[2].rank, null)
  assert.equal(partial.cards[2].value, null)
  const unpublishedPeerAverage = structuredClone(cards)
  for (const card of unpublishedPeerAverage.slice(0, 3)) {
    const average = card.extAttrs.find(attr => attr.name === '同行均值')
    average.values = '-'
    average.unit = '-'
  }
  unpublishedPeerAverage[2].value = '-'
  unpublishedPeerAverage[2].unit = '-'
  unpublishedPeerAverage[2].extAttrs.find(attr => attr.name === '同行排名').values = ['-']
  const withMissingAverages = projectMeituanLiveComparisonCards(
    comparisonRoot(unpublishedPeerAverage), comparisonObserved)
  assert.deepEqual(withMissingAverages.cards.map(card => card.rank), [
    { position: 4, peers: 21 }, { position: 4, peers: 21 }, null,
  ])
  assert.equal(withMissingAverages.cards[2].value, null)
  assert.deepEqual(withMissingAverages.cards[0].comparisons.find(attr => attr.label === '同行均值'),
    { kind: 'TEXT', label: '同行均值', values: ['-'] })
  for (const marker of ['-', '—', '--', '']) {
    const partiallyUnpublished = structuredClone(cards)
    partiallyUnpublished[0].extAttrs[1].values = [marker]
    partiallyUnpublished[0].extAttrs[2].unit = '万'
    const result = projectMeituanLiveComparisonCards(comparisonRoot(partiallyUnpublished), comparisonObserved)
    assert.equal(result.cards[0].rank, null)
    assert.deepEqual(result.cards[0].comparisons[2],
      { kind: 'TEXT', label: '同行均值', values: ['1480.86'], scale: '万' })
    assert.deepEqual(result.cards[1].rank, { position: 4, peers: 21 })
  }
  for (const [mutate, issue] of [
    [rows => rows.push(rows[0]), /CARD_DUPLICATE/],
    [rows => { rows[1].title = '支付转化率' }, /CARD_SCHEMA_UNVERIFIED/],
    [rows => { rows[2].extAttrs[1].values = ['22/21'] }, /RANK_UNVERIFIED/],
    [rows => { rows[0].extAttrs[1].values = ['0/21'] }, /RANK_UNVERIFIED/],
    [rows => { rows[0].extAttrs[2].unit = '千' }, /CARD_SCHEMA_UNVERIFIED/],
    [rows => { rows[0].extAttrs[2].unit = '-'; rows[0].extAttrs[2].values = '1480.86' },
      /CARD_SCHEMA_UNVERIFIED/],
    [rows => rows.splice(0, 1), /CARD_MISSING/],
  ]) {
    const rows = structuredClone(cards)
    mutate(rows)
    assert.throws(() => projectMeituanLiveComparisonCards(comparisonRoot(rows), comparisonObserved), issue)
  }
  assert.throws(() => projectMeituanLiveComparisonCards(comparisonRoot(cards),
    '2026-12-09T08:00:01.000Z'), /UPDATE_STALE/)
  assert.throws(() => projectMeituanLiveComparisonCards(comparisonRoot(cards),
    '2026-12-10T06:44:27.743Z'), /DATE_MISMATCH/)
})

test('live comparison reader uses the official scoped basic-business page, with no room-night requirement', async () => {
  const clicks = []
  const merchant = { url: () => 'https://eb.meituan.com/newhb-sub-app/data-center-pc/index.html' }
  merchant.getByText = label => {
    const element = { filter: () => element, first: () => element, count: async () => 1,
      waitFor: async () => {}, click: async () => { clicks.push(label) }, locator: () => merchant }
    return element
  }
  const home = 'https://eb.meituan.com/api/v1/ebooking/home/businessData?poiId=123456&partnerId=654321&dataScope=vpoi&deviceType=1&dateRange=0'
  const official = { ...response(home, merchant), status: () => 200,
    body: async () => Buffer.from(JSON.stringify(comparisonRoot(comparisonCards()))) }
  const page = { waitForResponse: async predicate => { assert.equal(predicate(official), true); return official } }
  const result = await readMeituanLiveComparisonCards({ frame: merchant, page, scope,
    now: () => new Date(comparisonObserved) })
  assert.deepEqual(clicks, ['首页', '昨日', '今日实时'])
  assert.deepEqual(result.cards.map(card => card.value), [2337, 229, 16])
  assert.equal(result.rates[0].rank.position, 14)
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
  const noOwn = rows.map(row => ({ ...row, current: 0 }))
  assert.throws(() => projectMeituanWeeklyBookings(payload(noOwn), observedAt), /BOOKING_OWN_EMPTY/)
  assert.throws(() => projectMeituanWeeklyBookings(payload(noOwn.map(row => ({ ...row, peerAvg: 0 }))), observedAt), /DISTRIBUTION_UNVERIFIED/)
  assert.throws(() => projectMeituanWeeklyBookings(payload(noOwn.slice(1)), observedAt), /DISTRIBUTION_UNVERIFIED/)
})
