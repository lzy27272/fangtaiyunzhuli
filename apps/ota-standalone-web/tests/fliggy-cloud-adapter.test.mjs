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
