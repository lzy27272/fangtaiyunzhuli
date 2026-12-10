import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { DOUYIN_CLOUD_PORTAL, inspectDouyinBinding, douyinCloudFirstPartyAllowed, douyinCloudNetworkAllowed,
  collectDouyinData } from '../../../tools/labs/ota-browser/douyin-cloud-data.mjs'

const binding = { poiId: '123456', propertyName: '合成测试酒店' }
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
