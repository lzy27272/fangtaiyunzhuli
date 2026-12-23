import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  fliggyCloudCapability,
  fliggyCloudNetworkAllowed,
  inspectFliggyBinding,
  projectFliggyObservedResponse,
  observeFliggyReadResponses,
  collectFliggyData,
} from '../../../tools/labs/ota-browser/fliggy-cloud-adapter.mjs'

const orderUrl = hid => {
  const url = new URL('https://h5api.m.fliggy.com/h5/mtop.taobao.hotel.ebooking.order.list.get/1.0/')
  url.searchParams.set('api', 'mtop.taobao.hotel.ebooking.order.list.get')
  url.searchParams.set('data', JSON.stringify({ hid, pageIndex: 1 }))
  return url.href
}

const page = (url, visible = false) => ({
  url: () => url,
  locator: () => ({ first: () => ({ isVisible: async () => visible }) }),
})

test('Fliggy cloud bootstrap is explicit and denies unobserved or mutating network requests', () => {
  assert.equal(fliggyCloudCapability.portalUrl, 'https://hotel.fliggy.com/ebooking/')
  assert.equal(fliggyCloudCapability.automaticCollectionVerified, false)
  for (const host of fliggyCloudCapability.preLoginHosts) {
    assert.equal(fliggyCloudNetworkAllowed(`https://${host}/`), true)
  }
  assert.equal(fliggyCloudNetworkAllowed('https://g.alicdn.com/trip/hotel-ebk-login/1.0.13/umi.js'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://g.alicdn.com/code/lib?name=react'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://polyfill.alicdn.com/s/polyfill.min.js'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://havanalogin.taobao.com/mini_login.htm'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://havanalogin.taobao.com/other.htm'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://havanalogin.taobao.com/mini_login.htm', 'POST'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://x.alicdn.com/vip/havana-nlogin/0.10.39/index.js'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://x.alicdn.com/vip/other/index.js'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://main.m.tmall.com/app/vip/h5-webapp/third-party-cookie.html'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://main.m.tmall.com/app/other.html'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://cf.aliyun.com/nocaptcha/initialize.jsonp'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://cf.aliyun.com/nocaptcha/initialize.jsonp', 'POST'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://g.alicdn.com/sd/ncpc/nc.js'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://g.alicdn.com/AWSC/AWSC/awsc.js'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://g.alicdn.com/??mtb/lib-promise/3.1.3/polyfillB.js,mtb/lib-windvane/3.0.7/windvane.js'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://g.alicdn.com/??/AWSC/AWSC/awsc.js,/sd/baxia/2.5.31/baxiaCommon.js'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://g.alicdn.com/??/unknown/code.js'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://havanalogin.taobao.com/newlogin/login.do', 'POST'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://havanalogin.taobao.com/newlogin/login.do', 'GET'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://havanalogin.taobao.com//newlogin/login.do/_____tmd_____/punish'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://havanalogin.taobao.com//newlogin/login.do/_____tmd_____/punish', 'POST'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://ynuf.aliapp.org/service/um.json', 'POST'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://havanalogin.taobao.com/newlogin/login.do/_____tmd_____/punishTextFetch'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://havanalogin.taobao.com/newlogin/login.do/_____tmd_____/punishTextFetch', 'POST'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://umdcv4.taobao.com/repTw.json', 'POST'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://umdcv4.taobao.com/unknown.json', 'POST'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://g.alicdn.com/secdev/entry/x/0e473074f301b974.js'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://o.alicdn.com/seclab/f/index1.js'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://o.alicdn.com/seclab/f/index1.js', 'POST'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://g.alicdn.com/alilog/mlog/aplus_v2.js'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://d5rgs9.tdum.alibaba.com/dss.js'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://4an2ri.tdum.alibaba.com/dss.js'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://g.alicdn.com/trip/hotel-ebk-login/1.0.13/umi.js', 'POST'), false)
  assert.equal(fliggyCloudNetworkAllowed(orderUrl('123')), true)
  const accountSite = 'https://h5api.m.fliggy.com/h5/mtop.trip.fuc.account.site.get/1.0/'
  assert.equal(fliggyCloudNetworkAllowed(accountSite, 'POST'), true)
  assert.equal(fliggyCloudNetworkAllowed(`${accountSite}?api=mtop.trip.fuc.account.site.get`, 'OPTIONS'), true)
  assert.equal(fliggyCloudNetworkAllowed(`${accountSite}?api=mtop.trip.fuc.account.site.get`, 'POST'), true)
  assert.equal(fliggyCloudNetworkAllowed(`${accountSite}?api=mtop.trip.fuc.account.site.update`, 'POST'), false)
  assert.equal(fliggyCloudNetworkAllowed(`${accountSite}?api=mtop.trip.fuc.account.site.get&api=other`, 'POST'), false)
  assert.equal(fliggyCloudNetworkAllowed(accountSite, 'GET'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://h5api.m.fliggy.com/h5/mtop.trip.fuc.account.site.update/1.0/', 'POST'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://h5api.m.fliggy.com/h5/unknown/1.0/?api=unknown'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://hotel.fliggy.com/ebooking/order/confirmOrder'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://hotel.fliggy.com/ebooking/order/list.do', 'POST'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://hotel.fliggy.com/ebooking/login.htm', 'POST'), true)
  assert.equal(fliggyCloudNetworkAllowed('https://hotel.fliggy.com/ebooking/review/guestReviewV3.do', 'POST'), true)
  assert.equal(fliggyCloudNetworkAllowed('http://hotel.fliggy.com/ebooking/'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://hotel.fliggy.com.evil.example/ebooking/'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://hotel.fliggy.com:8443/ebooking/'), false)
  assert.equal(fliggyCloudNetworkAllowed('https://h5api.m.fliggy.com/h5/mtop.taobao.hotel.ebooking.order.list.get/1.0/?api=mtop.taobao.hotel.ebooking.order.list.get', 'POST'), false)
})

test('Fliggy manual slider verification only allows exact official GET endpoints', () => {
  for (const path of ['/newlogin/login.do/_____tmd_____/slide', '//newlogin/login.do/_____tmd_____/slide']) {
    const url = `https://havanalogin.taobao.com${path}`
    assert.equal(fliggyCloudNetworkAllowed(url, 'GET'), true)
    assert.equal(fliggyCloudNetworkAllowed(`${url}?challenge=synthetic`, 'GET'), true)
    for (const method of ['POST', 'HEAD', 'OPTIONS', 'PUT']) {
      assert.equal(fliggyCloudNetworkAllowed(url, method), false, method)
    }
    for (const suffix of ['/', '/confirmOrder', '.js', '%2FconfirmOrder']) {
      assert.equal(fliggyCloudNetworkAllowed(`${url}${suffix}`), false, suffix)
    }
    for (const host of ['evil.example', 'havanalogin.taobao.com.evil.example', 'fake-havanalogin.taobao.com']) {
      assert.equal(fliggyCloudNetworkAllowed(`https://${host}${path}`), false, host)
    }
    assert.equal(fliggyCloudNetworkAllowed(`http://havanalogin.taobao.com${path}`), false)
    assert.equal(fliggyCloudNetworkAllowed(`https://havanalogin.taobao.com:8443${path}`), false)
  }
  assert.equal(fliggyCloudNetworkAllowed('https://havanalogin.taobao.com/newlogin/login.do/_____tmd_____/other'), false)
  for (const method of ['GET', 'POST']) {
    assert.equal(fliggyCloudNetworkAllowed('https://hotel.fliggy.com/ebooking/order/confirmOrder', method), false)
    assert.equal(fliggyCloudNetworkAllowed('https://h5api.m.fliggy.com/h5/mtop.trip.fuc.account.site.update/1.0/', method), false)
  }
})

test('Fliggy challenge security SDK only allows its bounded rotating service and exact GET script', () => {
  for (const host of ['d5rgs9.tdum.alibaba.com', '4an2ri.tdum.alibaba.com', '6bc3vt.tdum.alibaba.com',
    't9lel.tdum.alibaba.com', 'abc12.tdum.alibaba.com', 'abc123.tdum.alibaba.com']) {
    const url = `https://${host}/dss.js`
    assert.equal(fliggyCloudNetworkAllowed(url, 'GET'), true)
    assert.equal(fliggyCloudNetworkAllowed(`${url}?version=synthetic`, 'GET'), true)
    assert.equal(fliggyCloudNetworkAllowed(`https://${host}:443/dss.js`, 'GET'), true)
    assert.equal(fliggyCloudNetworkAllowed(`http://${host}/dss.js`), false)
    assert.equal(fliggyCloudNetworkAllowed(`https://${host}:8443/dss.js`), false)
    assert.equal(fliggyCloudNetworkAllowed(`https://synthetic@${host}/dss.js`), false)
    for (const method of ['POST', 'HEAD', 'OPTIONS', 'PUT']) {
      assert.equal(fliggyCloudNetworkAllowed(url, method), false, method)
    }
    for (const path of ['/dss.js/extra', '/dss.js.evil.js', '//dss.js', '/dss.js%2Fextra',
      '/other.js', '/alilog/mlog/aplus_v2.js']) {
      assert.equal(fliggyCloudNetworkAllowed(`https://${host}${path}`), false, path)
    }
  }
  for (const host of ['abcd.tdum.alibaba.com', 'abcdefg.tdum.alibaba.com', 'abc-12.tdum.alibaba.com',
    'nested.abc12.tdum.alibaba.com', 'tdum.alibaba.com', 'abc12.alibaba.com',
    'abc12.tdum.alibaba.com.evil.example', 'abc12.tdumxalibabaxcom', 'abc12.tdum.alibaba.com.']) {
    assert.equal(fliggyCloudNetworkAllowed(`https://${host}/dss.js`), false, host)
  }
})

test('Fliggy login and URL-only hotel ID cannot become a verified binding', async () => {
  assert.deepEqual(await inspectFliggyBinding(page('https://login.taobao.com/member/login.jhtml')),
    { state: 'LOGIN_REQUIRED' })
  assert.deepEqual(await inspectFliggyBinding(page('https://hotel.fliggy.com/ebooking/login.htm')),
    { state: 'LOGIN_REQUIRED' })
  const candidate = await inspectFliggyBinding(page('https://hotel.fliggy.com/ebooking/hotelBaseInfoUv.htm?hid=12345'))
  assert.deepEqual(candidate, {
    state: 'STORE_UNVERIFIED', reasonCode: 'OTA_FLIGGY_IDENTITY_PROOF_UNVERIFIED',
    candidate: { nativeHotelId: '12345', propertyName: null },
  })
  assert.equal((await inspectFliggyBinding(page('https://hotel.fliggy.com/ebooking/?hid=123&hid=456'))).state,
    'STORE_UNVERIFIED')
  assert.deepEqual(await inspectFliggyBinding(page('https://hotel.fliggy.com/ebooking/', true)),
    { state: 'LOGIN_REQUIRED' })
})

test('Known synthetic Fliggy response shape is structural evidence only', () => {
  const projected = projectFliggyObservedResponse({
    requestUrl: orderUrl('12345'), httpStatus: 200, expectedNativeHotelId: '12345',
    root: { ret: ['SUCCESS::调用成功'], data: { totalCount: 1, hasMore: false,
      orders: [{ orderId: 'never-persist-this', status: 'CONFIRMED' }] } },
  })
  assert.deepEqual(projected, {
    provider: 'FLIGGY', kind: 'ORDER', nativeHotelId: '12345', pageNumber: 1,
    returnedCount: 1, totalCount: 1, hasMore: false, status: 'PARTIAL',
    reasonCode: 'FLIGGY_DATA_UI_AND_SCHEMA_UNVERIFIED',
  })
  assert.equal(JSON.stringify(projected).includes('never-persist-this'), false)
})

test('Fliggy response refuses foreign hotel, hid zero and unknown business schema', () => {
  const response = { ret: ['SUCCESS::调用成功'], data: { totalCount: 0, hasMore: false, orders: [] } }
  const project = (requestUrl, root = response) => projectFliggyObservedResponse({
    requestUrl, httpStatus: 200, expectedNativeHotelId: '12345', root,
  })
  assert.throws(() => project(orderUrl('999')), /FLIGGY_DATA_SCOPE_MISMATCH/u)
  assert.throws(() => project(orderUrl('0')), /FLIGGY_DATA_SCOPE_MISMATCH/u)
  assert.throws(() => project(orderUrl('12345'), { data: { totalCount: 0, hasMore: false, orders: [] } }),
    /FLIGGY_DATA_BUSINESS_UNVERIFIED/u)
  assert.throws(() => project(orderUrl('12345'), { ret: ['SUCCESS::调用成功'], data: { totalCount: 0, orders: [] } }),
    /FLIGGY_DATA_SHAPE_UNVERIFIED/u)
  assert.throws(() => project(orderUrl('12345'), { ret: ['SUCCESS::调用成功'], data: { totalCount: 0, hasMore: false,
    orders: [{}] } }), /FLIGGY_DATA_SHAPE_UNVERIFIED/u)
})

test('Observer keeps only scoped structural aggregates from the official frame', async () => {
  const browserPage = new EventEmitter()
  const observer = observeFliggyReadResponses(browserPage, { expectedNativeHotelId: '12345' })
  const response = (hid, frame = 'https://hotel.fliggy.com/ebooking/') => ({
    url: () => orderUrl(hid), status: () => 200, headers: () => ({}),
    request: () => ({ method: () => 'GET', postData: () => null,
      frame: () => ({ url: () => frame }) }),
    body: async () => Buffer.from(JSON.stringify({ ret: ['SUCCESS::调用成功'],
      data: { totalCount: 1, hasMore: false,
        orders: [{ orderId: 'private-order-id', guestName: 'private-guest' }] } })),
  })
  browserPage.emit('response', response('999'))
  browserPage.emit('response', response('12345', 'https://evil.example/'))
  browserPage.emit('response', response('12345'))
  await new Promise(resolve => setImmediate(resolve))
  const summaries = observer.snapshot()
  assert.equal(summaries.length, 1)
  assert.equal(summaries[0].status, 'PARTIAL')
  assert.equal(JSON.stringify(summaries).includes('private-order-id'), false)
  assert.equal(JSON.stringify(summaries).includes('private-guest'), false)
  observer.close()
  assert.deepEqual(observer.snapshot(), [])
})

test('Collection fails closed until official visible identity and UI contract are observed', async () => {
  const currentPage = page('https://hotel.fliggy.com/ebooking/?hid=12345')
  await assert.rejects(collectFliggyData({ page: currentPage,
    binding: { state: 'READY', nativeHotelId: '999', propertyName: 'Foreign hotel' },
    businessDate: '2026-12-10' }), /FLIGGY_DATA_SCOPE_UNVERIFIED/u)
  await assert.rejects(collectFliggyData({ page: currentPage,
    binding: { state: 'STORE_UNVERIFIED', nativeHotelId: '12345', propertyName: 'Hotel' },
    businessDate: '2026-12-10' }), /FLIGGY_DATA_BINDING_UNVERIFIED/u)
  await assert.rejects(collectFliggyData({ page: currentPage,
    binding: { state: 'READY', nativeHotelId: '12345', propertyName: 'Hotel' },
    businessDate: '2026-02-30' }), /FLIGGY_DATA_DATE_INVALID/u)
})

const pilot = { tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '6a3cc0e8-7915-45dd-abe2-52aba7ae6ab9', platformCode: 'FLIGGY', store: { code: '009' } }
const known = { state: 'READY', nativeHotelId: '5628079554', propertyName: '四方馆·S酒店(贵阳花果园白宫店)' }
const boardUrl = 'https://hotel.fliggy.com/ebooking/hotelBaseInfoUv.htm#/ebk-sycm/dataCenter/operatingData'
const businessDate = '2026-12-24'
const now = () => new Date('2026-12-24T12:14:02+08:00')
const sample = (page, options = {}) => collectFliggyData({
  page, pilot, businessDate, binding: known, assertScope: async () => {}, now, ...options,
})

function fixture({ hid = known.nativeHotelId, heading = true, foreignFrame = false, oldRequest = false,
  period = '0', startAtHome = false, time = '2026/12/24 12:13:26', panelTime = '2026/12/24 12:13',
  conflicts = false, switched = false, disagree = false, duplicate = false } = {}) {
  const origin = 'https://hotel.fliggy.com/ebooking/'
  let location = startAtHome ? origin : boardUrl
  let selected = '今日', menu = false, visible = heading
  const browser = new EventEmitter(), actions = [], frame = { url: () => location }, pending = []
  const count = value => ({ indexCode: 3, indexText: '线上预订人数', indexValue: value, invalid: false })
  const board = { moduleData: { selfIndexInfoList: [count(0)], opponentIndexInfoList: [count(1.5)],
    selfCRList: [], opponentCRList: [], private: 'blocked' } }
  const emit = (type, id, data) => {
    const path = type === 'traffic' ? 'board/queryTrafficInfo.do' : 'data/queryDataLatestTime.do'
    const url = () => origin + 'operation/' + path + '?hid=' + id + '&dateSelectorType=' + period
      + (type === 'time' ? '&dataType=2' : '')
    const request = { method: () => 'GET', resourceType: () => 'xhr', url,
      frame: () => foreignFrame ? { url: frame.url } : frame }
    if (!oldRequest) browser.emit('request', request)
    const response = { request: () => request, url, status: () => 200,
      headers: () => ({ 'content-type': 'application/json' }),
      body: async () => Buffer.from(JSON.stringify({ success: true, status: '200', data })) }
    for (const item of pending) if (item.check(response)) item.resolve(response)
  }
  const choose = name => {
    actions.push(name)
    selected = name
    if (name === '今日') {
      if (conflicts) emit('traffic', '678', board)
      emit('traffic', hid, board)
      emit('time', hid, time)
      if (switched) visible = false
      for (const item of pending.splice(0)) item.reject(new Error('missing'))
    }
  }
  const panel = {
    getByRole: (_, options) => ({
      count: async () => options ? 1 : 4,
      isChecked: async () => selected === options.name && !(disagree && selected === '今日' && actions.length),
      click: async () => choose(options.name),
    }),
    innerText: async () => '流量数据概览\n数据更新时间\n' + panelTime + '\nAPP流量转化\n浏览转化率\n预订转化率',
    locator: () => panel,
  }
  browser.url = frame.url
  browser.mainFrame = () => frame
  browser.locator = () => ({ first: () => ({ isVisible: async () => false }) })
  browser.getByText = name => ({ filter: () => ({
    count: async () => name === known.propertyName ? duplicate ? 2 : 1 : Number(menu),
    evaluate: async () => visible,
    click: async () => {
      actions.push(name)
      if (name === '数据中心') menu = true
      if (name === '经营数据' && menu) location = boardUrl
    },
    waitFor: async () => {}, locator: () => panel,
  }) })
  browser.getByRole = () => ({ getAttribute: async () => 'true' })
  browser.waitForURL = async target => assert.equal(location, target)
  browser.waitForResponse = check => new Promise((resolve, reject) => pending.push({ check, resolve, reject }))
  return { browser, actions }
}

test('009 enters only through official visible menus and requires both fresh company responses for the same hotel', async () => {
  const { browser, actions } = fixture({ startAtHome: true })
  assert.deepEqual(await inspectFliggyBinding(browser, pilot), known)
  assert.deepEqual(actions, ['数据中心', '经营数据', '昨日', '今日'])
  assert.equal(browser.listenerCount('request'), 0)
  for (const changed of [{ store: { code: '008' } }, { tenantId: 'unknown' }, { hotelId: 'unknown' }, { platformCode: 'DOUYIN' }]) {
    const other = fixture()
    assert.equal((await inspectFliggyBinding(other.browser, { ...pilot, ...changed })).state, 'STORE_UNVERIFIED')
    assert.deepEqual(other.actions, [])
  }
  for (const variant of [{ heading: false }, { hid: '9999' }, { foreignFrame: true },
    { period: '1' }, { oldRequest: true }, { switched: true }, { conflicts: true }, { duplicate: true }, { disagree: true }]) {
    const invalid = fixture(variant)
    assert.equal((await inspectFliggyBinding(invalid.browser, pilot)).state, 'STORE_UNVERIFIED')
    assert.equal(invalid.browser.listenerCount('request'), 0)
  }
})

test('009 saves only projected today traffic, preserving zero and never calling it a complete order result', async () => {
  const { browser } = fixture()
  let checks = 0
  const result = await sample(browser, { assertScope: async () => { checks++ } })
  assert.equal(checks, 2)
  assert.deepEqual(result, { status: 'PARTIAL', readyForAlerts: false, completedAt: now().toISOString(),
    datasets: { FLIGGY_TRAFFIC: { businessDate, sourceUpdatedAt: '2026-12-24T12:13:26+08:00',
      data: { metrics: [{ code: 'ONLINE_BOOKING_PEOPLE', own: 0, peer: 1.5 }] } } },
    missing: ['orders', 'reviews'] })
  await assert.rejects(sample(browser, { assertScope: async () => {
    if (++checks === 4) throw new Error('OTA_CLOUD_STORE_CHANGED')
  } }), /OTA_CLOUD_STORE_CHANGED/)
  await assert.rejects(sample(browser, { businessDate: '2026-12-23' }), /DATE_INVALID/)
  await assert.rejects(sample(browser, { binding: { ...known, propertyName: 'Other' } }), /SCOPE_UNVERIFIED/)
  for (const time of ['2026/12/24 12:35', '2026/12/24 09:00', '2026/12/24', '2026/12/23 23:59']) {
    await assert.rejects(sample(fixture({ time }).browser), /TIME_UNVERIFIED/)
  }
  await assert.rejects(sample(fixture({ panelTime: '2026/12/23 12:13' }).browser), /TIME_UNVERIFIED/)
})

test('009 consumes only its own fresh preflight read and refuses a sample that ages out while checking scope', async () => {
  const { browser, actions } = fixture()
  const assertScope = async () => assert.deepEqual(await inspectFliggyBinding(browser, pilot), known)
  await sample(browser, { assertScope })
  // One scope check before and one after the read, with no extra period change in between.
  assert.deepEqual(actions, ['昨日', '今日', '昨日', '今日'])
  await sample(browser)
  assert.deepEqual(actions.slice(4), ['昨日', '今日'])
  let clock = now()
  await assert.rejects(sample(browser, { now: () => clock, assertScope: async preflight => {
    if (!preflight) clock = new Date('2026-12-24T13:44:00+08:00')
  } }), /TIME_UNVERIFIED/)
  const other = fixture()
  other.browser.url = () => 'https://example.org/ebooking/'
  await assert.rejects(sample(other.browser), /SCOPE_UNVERIFIED/)
  assert.deepEqual(other.actions, [])
})
