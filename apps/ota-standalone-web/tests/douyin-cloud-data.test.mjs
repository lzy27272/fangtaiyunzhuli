import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { cloudError } from '../../../tools/uat/ota-cloud-browser-policy.mjs'
import { DOUYIN_CLOUD_PORTAL, inspectDouyinBinding, douyinCloudFirstPartyAllowed, douyinCloudNetworkAllowed,
  collectDouyinData, douyinSelectedPoiFromJson, collectDouyinHome, projectDouyinHome } from '../../../tools/labs/ota-browser/douyin-cloud-data.mjs'

const binding = { poiId: '123456', propertyName: '合成测试酒店' }
const homeTime = new Date('2026-12-23T15:32:30Z')
test('Douyin orders pilot and hotel booking resources are limited to reviewed scope', async () => {
  const { douyinOrdersEnabled } = await import('../../../tools/uat/ota-cloud-browser.mjs')
  const { CLOUD_PILOTS } = await import('../../../tools/uat/ota-cloud-browser-policy.mjs')
  const hotel = CLOUD_PILOTS.find(row => row.hotelCode === '009')
  const pilot = { ...hotel, platformCode: 'DOUYIN', store: { code: '009' } }
  assert.equal(douyinOrdersEnabled(pilot), true)
  for (const change of [{ tenantId: 'other' }, { hotelId: 'other' }, { store: { code: '010' } }, { platformCode: 'FLIGGY' }]) {
    assert.equal(douyinOrdersEnabled({ ...pilot, ...change }), false)
  }
  const entry = 'https://lf6-cdn2-tos.bytegoofy.com/gftar/ls/fulfillment_mono/fulfillment_manage_workbench/1.0.1.4125/html/main/index.html'
  assert.equal(douyinCloudNetworkAllowed(entry), true)
  assert.equal(douyinCloudNetworkAllowed(entry, 'POST'), false)
  for (const url of [entry.replace('https:', 'http:'), entry.replace('.com/', '.com.invalid/'),
    entry.replace('index.html', 'orders'), entry.replace('fulfillment_mono', 'other')]) {
    assert.equal(douyinCloudNetworkAllowed(url), false)
  }
})
const todayPanel = () => ({ period: '今天', stamp: '23:32 更新', values: [
  ['成交间夜', '6'], ['成交金额', '¥1,664.25'], ['核销金额', '￥0'], ['退款金额', '¥178'],
  ['商品访问人数', '39'], ['核销间夜', '0'],
] })
test('Douyin today panel keeps six labeled values including verified zeroes', () => {
  assert.deepEqual(projectDouyinHome(todayPanel(), homeTime), {
    businessDate: '2026-12-23', sourceUpdatedAt: '2026-12-23T15:32:00.000Z',
    data: { dealAmount: 1664.25, dealRoomNights: 6, redeemedAmount: 0, redeemedRoomNights: 0,
      refundAmount: 178, productVisitors: 39 } })
  for (const stamp of ['21:00 更新', '23:33 更新', '昨天', '24:00 更新']) {
    assert.throws(() => projectDouyinHome({ ...todayPanel(), stamp }, homeTime), /DOUYIN_DATA_HOME_/)
  }
  for (const pair of [['成交间夜', '—'], ['成交间夜', '1万'], ['成交间夜', '1.5'], ['成交金额', '¥2'], ['订单量', '2']]) {
    const panel = todayPanel()
    panel.values[0] = pair
    assert.throws(() => projectDouyinHome(panel, homeTime), /HOME_UNVERIFIED/)
  }
  assert.throws(() => projectDouyinHome({ ...todayPanel(), period: '昨天' }, homeTime), /HOME_UNVERIFIED/)
})
test('Douyin manual snapshot is partial, rechecks bound home, and stops on store changes', async () => {
  const url = () => 'https://life.douyin.com/p/home'
  const page = { url, mainFrame: () => ({ url }), evaluate: async () => true,
    getByText: () => ({ evaluate: async () => todayPanel() }) }
  let checks = 0
  const options = { page, binding, now: () => homeTime, assertScope: async () => { checks++ } }
  const result = await collectDouyinHome(options)
  assert.equal(checks, 2)
  assert.equal(result.status, 'PARTIAL')
  assert.equal(result.readyForAlerts, false)
  assert.deepEqual(Object.keys(result.datasets), ['DOUYIN_HOME'])
  checks = 0
  await assert.rejects(collectDouyinHome({ ...options, assertScope: async () => {
    if (++checks === 2) throw new Error('OTA_CLOUD_STORE_CHANGED')
  } }), /STORE_CHANGED/)
  await assert.rejects(collectDouyinHome({ ...options, page: { ...page, evaluate: async () => false } }), /SCOPE_MISMATCH/)
  await assert.rejects(collectDouyinHome({ ...options, page: { ...page, url: () => 'https://life.douyin.com/p/login' } }), /SCOPE_UNVERIFIED/)
})
test('observed Douyin authentication endpoints do not admit other SSO operations', () => {
  const login = 'https://sso.oceanengine.com/account_login/v2/'
  assert.equal(douyinCloudNetworkAllowed(login, 'POST'), true)
  assert.equal(douyinCloudNetworkAllowed(login, 'OPTIONS'), true)
  assert.equal(douyinCloudNetworkAllowed(login, 'GET'), false)
  assert.equal(douyinCloudNetworkAllowed('https://sso.oceanengine.com/ttwid/union/register/callback/'), true)
  assert.equal(douyinCloudNetworkAllowed('https://sso.oceanengine.com/ttwid/union/register/callback/', 'POST'), false)
  assert.equal(douyinCloudNetworkAllowed('https://sso.oceanengine.com/account/delete/', 'POST'), false)
  assert.equal(douyinCloudNetworkAllowed('https://sso.oceanengine.com.evil.example/account_login/v2/', 'POST'), false)
  assert.equal(douyinCloudNetworkAllowed('https://life.douyin.com/napi/core/v1/dynamic/web/get_dynamic_home', 'POST'), true)
  assert.equal(douyinCloudNetworkAllowed('https://life.douyin.com/napi/core/v1/dynamic/web/set_dynamic_home', 'POST'), false)
})
const ready = async () => ({ state: 'READY', ...binding })
const pageFixture = () => {
  const page = new EventEmitter()
  const frame = {}
  page.url = () => 'https://life.douyin.com/p/merchant'
  page.mainFrame = () => frame
  return { page, frame }
}
const response = ({ frame, kind, poi = binding.poiId, root }) => {
  const url = kind === 'REVIEW'
    ? 'https://life.douyin.com/life/infra/v1/review/get_review_list/'
    : 'https://life.douyin.com/life/trade_view/v1/workbench/book/query/list'
  return { url: () => `${url}${poi ? `?poi_id=${poi}` : ''}`,
    request: () => ({ frame: () => frame, method: () => kind === 'REVIEW' ? 'GET' : 'POST' }),
    status: () => 200, headers: () => ({ 'content-type': 'application/json' }),
    body: async () => Buffer.from(JSON.stringify(root)),
  }
}

test('Douyin public portal is recognized but cannot establish a store without official identity evidence', async () => {
  assert.equal(DOUYIN_CLOUD_PORTAL, 'https://life.douyin.com/')
  assert.deepEqual(await inspectDouyinBinding({ url: () => 'https://life.douyin.com/p/login' }),
    { state: 'LOGIN_REQUIRED' })
  assert.deepEqual(await inspectDouyinBinding({ url: () => 'https://life.douyin.com/p/merchant' }),
    { state: 'STORE_UNVERIFIED' })
  assert.deepEqual(await inspectDouyinBinding({ url: () => 'https://example.com/' }),
    { state: 'LOGIN_REQUIRED' })
  let triggered = false
  await assert.rejects(collectDouyinData({ page: pageFixture().page, binding,
    assertScope: async () => {}, trigger: async () => { triggered = true } }), /DOUYIN_DATA_BINDING_UNVERIFIED/)
  assert.equal(triggered, false)
})

test('only an official non-ALL DefaultSelectPoi pair is an identity candidate', () => {
  const pair = { PoiId: '7253062661653399586', PoiName: '四方馆·归来高空城景酒店', RelationType: 1 }
  const wrap = value => ({ data: { pageInfo: { data: { DefaultSelectPoi: value } } } })
  assert.deepEqual(douyinSelectedPoiFromJson(wrap(pair)), {
    poiId: pair.PoiId, propertyName: pair.PoiName,
  })
  for (const value of [
    { ...pair, PoiId: '0' }, { ...pair, PoiId: '' },
    { ...pair, PoiName: '全部' }, { ...pair, PoiId: '13800138000' },
    { poi_id: pair.PoiId, poi_name: pair.PoiName },
  ]) assert.equal(douyinSelectedPoiFromJson(wrap(value)), null)
  assert.equal(douyinSelectedPoiFromJson({ id: pair.PoiId, name: pair.PoiName }), null)
})

test('official reload response and exact visible name produce a bindable candidate, not a saved binding', async () => {
  const page = new EventEmitter()
  const url = 'https://life.douyin.com/p/home?groupid=&life_biz_view_id=&life_account_biz_ids='
  const frame = { url: () => url }
  const name = '四方馆·归来高空城景酒店'
  const selected = { PoiId: '7253062661653399586', PoiName: name, RelationType: 1 }
  page.url = () => url
  page.mainFrame = () => frame
  page.evaluate = async (_fn, expected) => expected === name
  const natural = (request, value) => ({
    url: () => 'https://life.douyin.com/napi/core/v1/dynamic/web/get_dynamic_home',
    request: () => request, status: () => 200,
    headers: () => ({ 'content-type': 'application/json' }),
    body: async () => Buffer.from(JSON.stringify({ data: { pageInfo: { data: {
      DefaultSelectPoi: value,
    } } } })),
  })
  page.reload = async () => {
    const old = { frame: () => frame, method: () => 'POST', resourceType: () => 'fetch' }
    page.emit('response', natural(old, { ...selected, PoiId: '999999999' }))
    page.emit('request', { url: () => url, frame: () => frame,
      isNavigationRequest: () => true })
    const fresh = { url: () => 'https://life.douyin.com/napi/core/v1/dynamic/web/get_dynamic_home',
      frame: () => frame, method: () => 'POST', resourceType: () => 'fetch' }
    page.emit('request', fresh)
    page.emit('response', natural(fresh, selected))
  }
  assert.deepEqual(await inspectDouyinBinding(page), {
    state: 'READY', poiId: selected.PoiId, propertyName: name,
  })
  assert.equal(page.listenerCount('request'), 0)
  assert.equal(page.listenerCount('response'), 0)
  let renderChecks = 0
  page.evaluate = async (_fn, expected) => ++renderChecks >= 10 && expected === name
  assert.deepEqual(await inspectDouyinBinding(page), {
    state: 'READY', poiId: selected.PoiId, propertyName: name,
  })
  assert.equal(renderChecks, 10)
  page.evaluate = async () => { page.url = () => 'https://life.douyin.com/p/login'; return false }
  assert.deepEqual(await inspectDouyinBinding(page), { state: 'STORE_UNVERIFIED' })
  page.url = () => 'https://life.douyin.com/p/home?unexpected=private'
  page.reload = () => { throw Error('unverified page must not reload') }
  assert.deepEqual(await inspectDouyinBinding(page), { state: 'STORE_UNVERIFIED' })
})

test('Douyin first-party capability permits known reads but rejects mutations and unobserved hosts', () => {
  assert.equal(douyinCloudFirstPartyAllowed('https://life.douyin.com/p/login'), true)
  assert.equal(douyinCloudFirstPartyAllowed('https://life.douyin.com/life/trade_view/v1/workbench/book/query/list', 'POST'), true)
  for (const [url, method] of [
    ['http://life.douyin.com/p/login', 'GET'], ['https://other.douyin.com/p/login', 'GET'],
    ['https://life.douyin.com/life/order/refund', 'GET'], ['https://life.douyin.com/life/order/savePrice', 'POST'],
    ['https://life.douyin.com/p/login', 'POST'],
  ]) assert.equal(douyinCloudFirstPartyAllowed(url, method), false)
})

test('matched natural Douyin pages produce sanitized observations, never complete business metrics', async () => {
  const { page, frame } = pageFixture()
  const rawGuest = 'private guest marker'
  const rawReview = 'private review marker'
  const result = await collectDouyinData({ page, binding, inspect: ready, assertScope: async () => {},
    trigger: async () => {
      page.emit('response', response({ frame, kind: 'REVIEW', root: { status_code: 0,
        data: { reviews: [{ review_id: 'review-1', attitude: 1, publiced_time: 1780000000,
          content: rawReview }], total_count: 42, has_more: false } } }))
      page.emit('response', response({ frame, kind: 'ORDER', root: { status_code: 0,
        data: { data: [{ order_base_info: { order_id: 'order-1', create_time: 1780000000 },
          guest_info: { name: rawGuest } }], pagination: { total_count: 42, has_more: false } } } }))
    } })
  assert.equal(result.status, 'UNVERIFIED')
  assert.equal(result.datasets.REVIEW.observedPageCount, 1)
  assert.equal(result.datasets.ORDER.observedRowCount, 1)
  assert.equal(result.datasets.REVIEW.paginationComplete, false)
  assert.equal(result.readyForAlerts, false)
  assert.equal(JSON.stringify(result).includes(rawGuest), false)
  assert.equal(JSON.stringify(result).includes(rawReview), false)
  assert.equal(JSON.stringify(result).includes('order-1'), false)
})

test('a different or missing official POI in a natural response fails closed', async () => {
  for (const poi of ['987654', null]) {
    const { page, frame } = pageFixture()
    const call = collectDouyinData({ page, binding, inspect: ready, assertScope: async () => {},
      trigger: async () => page.emit('response', response({ frame, kind: 'REVIEW', poi,
        root: { status_code: 0, data: { reviews: [], total_count: 0, has_more: false } } })) })
    await assert.rejects(call, /DOUYIN_DATA_SCOPE_(?:MISMATCH|UNVERIFIED)/)
  }
})

test('known Douyin projection errors retain their code through the cloud boundary', async () => {
  for (const kind of ['ORDER', 'REVIEW']) {
    for (const [root, issue] of [[{ status_code: 1 }, 'BUSINESS_ERROR'],
      [{ status_code: 0, data: {} }, 'SCHEMA_UNRECOGNIZED']]) {
      const { page, frame } = pageFixture()
      await assert.rejects(collectDouyinData({ page, binding, inspect: ready, assertScope: async () => {},
        trigger: async () => page.emit('response', response({ frame, kind, root })) }), error => {
        assert.equal(error.message, `DOUYIN_DATA_${kind}_${issue}`)
        assert.equal(cloudError(error), error.message)
        return true
      })
    }
  }
  const { page, frame } = pageFixture()
  const unknown = response({ frame, kind: 'ORDER', root: {} })
  unknown.body = async () => { throw new Error('OTA_DOUYIN_ORDER_UNKNOWN_private-marker') }
  await assert.rejects(collectDouyinData({ page, binding, inspect: ready, assertScope: async () => {},
    trigger: async () => page.emit('response', unknown) }), /^Error: DOUYIN_DATA_READ_FAILED$/u)
})

test('a changed official store between page read and projection is rejected', async () => {
  const { page, frame } = pageFixture()
  let inspections = 0
  const inspect = async () => (++inspections > 3
    ? { state: 'READY', poiId: '987654', propertyName: '另一酒店' }
    : { state: 'READY', ...binding })
  await assert.rejects(collectDouyinData({ page, binding, inspect, assertScope: async () => {},
    trigger: async () => page.emit('response', response({ frame, kind: 'REVIEW',
      root: { status_code: 0, data: { reviews: [], total_count: 0, has_more: false } } })) }),
  /DOUYIN_DATA_SCOPE_MISMATCH/)
})

const bookingScope = { businessDate: '2026-12-23', propertyName: binding.propertyName, accountId: '987654321' }
const dayStart = Date.parse('2026-12-23T00:00:00+08:00') / 1000
const bookingRow = (details = {}, flags = { is_cancel: false }) => JSON.stringify({
  book_detail_info: { hotel_name: bookingScope.propertyName, poi_life_account_id: bookingScope.accountId,
    book_id: '10001', book_apply_time: dayStart, ...details },
  play_methods_v2: flags,
})
const bookingPage = (rows, pagination = {}) => ({
  status_code: 0, BaseResp: { StatusCode: 0 },
  data: { pagination: { page_index: 1, page_size: 20, total_count: rows.length, has_more: false, ...pagination },
    data: rows },
})

test('Douyin booking day distinguishes a verified zero from missing or failed responses', async () => {
  const { projectBookingDay } = await import('../../../tools/labs/ota-browser/douyin-cloud-data.mjs')
  assert.deepEqual(projectBookingDay({ ...bookingScope, pages: [bookingPage([])] }),
    { orderCount: 0, cancelledOrderCount: 0, netOrderCount: 0 })
  for (const pages of [[], [{ ...bookingPage([]), status_code: 1 }],
    [{ ...bookingPage([]), BaseResp: { StatusCode: 1 } }]]) {
    assert.throws(() => projectBookingDay({ ...bookingScope, pages }))
  }
})

test('Douyin booking day counts both Shanghai day boundaries across pages and excludes cancelled orders from net', async () => {
  const { projectBookingDay } = await import('../../../tools/labs/ota-browser/douyin-cloud-data.mjs')
  const pages = [
    bookingPage([bookingRow({ book_id: '10002', book_apply_time: dayStart + 86399 }, { is_cancel: true })],
      { page_size: 1, total_count: 2, has_more: true }),
    bookingPage([bookingRow()], { page_index: 2, page_size: 1, total_count: 2 }),
  ]
  assert.deepEqual(projectBookingDay({ ...bookingScope, pages }),
    { orderCount: 2, cancelledOrderCount: 1, netOrderCount: 1 })
})

test('Douyin booking day withholds cancellation and net counts if any order lacks the flag', async () => {
  const { projectBookingDay } = await import('../../../tools/labs/ota-browser/douyin-cloud-data.mjs')
  const pages = [bookingPage([bookingRow({}, { is_cancel: true }), bookingRow({ book_id: '10002' }, {})])]
  assert.deepEqual(projectBookingDay({ ...bookingScope, pages }), { orderCount: 2 })
})

test('Douyin booking day rejects dates outside Shanghai business day and another hotel or account', async () => {
  const { projectBookingDay } = await import('../../../tools/labs/ota-browser/douyin-cloud-data.mjs')
  for (const details of [{ book_apply_time: dayStart - 1 }, { book_apply_time: dayStart + 86400 },
    { hotel_name: '另一家测试酒店' }, { poi_life_account_id: '987654322' }]) {
    const pages = [bookingPage([bookingRow(), bookingRow({ book_id: '10002', ...details })])]
    assert.throws(() => projectBookingDay({ ...bookingScope, pages }))
  }
})

test('Douyin booking day rejects duplicate orders and incomplete pagination', async () => {
  const { projectBookingDay } = await import('../../../tools/labs/ota-browser/douyin-cloud-data.mjs')
  const first = bookingPage([bookingRow()], { page_size: 1, total_count: 2, has_more: true })
  const duplicate = bookingPage([bookingRow()], { page_index: 2, page_size: 1, total_count: 2 })
  const skipped = bookingPage([bookingRow({ book_id: '10002' })], { page_index: 3, page_size: 1, total_count: 2 })
  for (const pages of [[first], [first, duplicate], [first, skipped], [bookingPage([bookingRow()], { total_count: 2 })]]) {
    assert.throws(() => projectBookingDay({ ...bookingScope, pages }))
  }
})
