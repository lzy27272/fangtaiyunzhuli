import test from 'node:test'
import assert from 'node:assert/strict'
import { isMeituanLiveBusinessResponse, projectMeituanLiveBusiness } from '../../../tools/labs/ota-browser/meituan-forecast-source.mjs'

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
