import assert from 'node:assert/strict'
import test from 'node:test'
import { projectFliggyOperatingResponse } from '../../../tools/labs/ota-browser/fliggy-operating-projection.mjs'

const origin = 'https://hotel.fliggy.com'
const traffic = origin + '/ebooking/operation/board/queryTrafficInfo.do'
const latest = origin + '/ebooking/operation/data/queryDataLatestTime.do'
const nativeId = '5628079554'
const scope = '?hid=' + nativeId + '&dateSelectorType=0'

const count = (indexCode, indexText, indexValue, invalid = false) => ({ indexCode, indexText, indexValue, invalid })
const conversion = (conversionRateName, conversionRateValue) => ({ conversionRateName, conversionRateValue })
const success = data => ({ success: true, status: '200', data })
const project = (requestUrl, data, overrides = {}) => projectFliggyOperatingResponse({
  requestUrl, method: 'GET', httpStatus: 200, expectedNativeHotelId: nativeId, root: success(data), ...overrides,
})

function observedBoard() {
  return {
    moduleData: {
      selfIndexInfoList: [
        count(3, '线上预订人数', 0),
        count(2, '详情页曝光人数', 374),
        count(1, '列表页曝光人数', 2101),
      ],
      opponentIndexInfoList: [
        count(1, '列表页曝光人数', 1670.25),
        count(2, '详情页曝光人数', 338.4),
        count(3, '线上预订人数', 9.25),
      ],
      selfCRList: [
        conversion('预订转化率', '0%'),
        conversion('浏览转化率', '17.8%'),
      ],
      opponentCRList: [
        conversion('预订转化率', '2.73%'),
        conversion('浏览转化率', '20.26%'),
      ],
    },
  }
}

test('projects only named Fliggy traffic metrics, preserving verified zero and fractional peer averages', () => {
  const board = observedBoard()
  board.moduleData.selfIndexInfoList[0].extra = 'ignored'
  board.moduleData.selfIndexInfoList.push(count(9, '未识别指标', 50))
  assert.deepEqual(project(traffic + scope + '&_input_charset=UTF-8', board), {
    kind: 'TRAFFIC', period: 'TODAY', nativeHotelId: nativeId,
    metrics: [
      { code: 'LIST_EXPOSURE', own: 2101, peer: 1670.25 },
      { code: 'DETAIL_EXPOSURE', own: 374, peer: 338.4 },
      { code: 'ONLINE_BOOKING_PEOPLE', own: 0, peer: 9.25 },
      { code: 'BROWSE_CONVERSION', own: 17.8, peer: 20.26 },
      { code: 'BOOKING_CONVERSION', own: 0, peer: 2.73 },
    ],
  })
})

test('requires two valid sides and rejects ambiguous duplicate or structurally incomplete boards', () => {
  const board = observedBoard()
  board.moduleData.selfIndexInfoList[0].invalid = true
  board.moduleData.selfIndexInfoList[1].indexValue = 0.5
  board.moduleData.selfCRList[0].conversionRateValue = '-'
  board.moduleData.opponentCRList[1].conversionRateValue = '100.01%'
  const projection = project(traffic + scope, board)
  assert.deepEqual(projection.metrics, [{ code: 'LIST_EXPOSURE', own: 2101, peer: 1670.25 }])
  board.moduleData.selfIndexInfoList.push(count(1, '列表页曝光人数', 3))
  assert.throws(() => project(traffic + scope, board), /FLIGGY_DATA_SHAPE_UNVERIFIED/u)
  delete board.moduleData.selfIndexInfoList
  assert.throws(() => project(traffic + scope, board), /FLIGGY_DATA_SHAPE_UNVERIFIED/u)
})

test('rejects a foreign hotel, ambiguous filters, unrelated requests and non-success responses', () => {
  assert.throws(() => project(traffic + scope, observedBoard(), { expectedNativeHotelId: '5628079555' }),
    /FLIGGY_DATA_SCOPE_MISMATCH/u)
  assert.throws(() => project(traffic + scope, observedBoard(), { expectedNativeHotelId: null }),
    /FLIGGY_DATA_SCOPE_INVALID/u)
  for (const query of [
    '?dateSelectorType=0', '?hid=' + nativeId, '?hid=' + nativeId + '&dateSelectorType=4',
    scope + '&hid=' + nativeId, scope + '&%68id=' + nativeId, scope + '&dateSelectorType=1',
    scope + '&unexpected=1', scope + '&_input_charset=GBK',
  ]) assert.throws(() => project(traffic + query, observedBoard()), /FLIGGY_DATA_SCOPE_UNVERIFIED/u)
  for (const endpoint of [
    traffic.replace('https:', 'http:'), traffic.replace('fliggy.com', 'fliggy.com.attacker.example'),
    traffic.replace('fliggy.com', 'fliggy.com:443'), traffic.replace('hotel.fliggy.com', 'sample@hotel.fliggy.com'),
    origin + '/ebooking/operation/board/other.do', traffic.replace('/board/', '/board/other/../'),
  ]) assert.throws(() => project(endpoint + scope, observedBoard()), /FLIGGY_DATA_RESPONSE_UNVERIFIED/u)
  assert.throws(() => project(traffic + scope + '#', observedBoard()), /FLIGGY_DATA_RESPONSE_UNVERIFIED/u)
  assert.throws(() => project(traffic + scope, observedBoard(), { method: 'POST' }), /FLIGGY_DATA_RESPONSE_UNVERIFIED/u)
  assert.throws(() => project(traffic + scope, observedBoard(), { httpStatus: 403 }), /FLIGGY_DATA_RESPONSE_UNVERIFIED/u)
  assert.throws(() => project(traffic + scope, observedBoard(), { root: { success: false, status: '200' } }),
    /FLIGGY_DATA_BUSINESS_UNVERIFIED/u)
})

test('maps known selectors, validates the update date and retains the platform time basis', () => {
  for (const [selector, period] of ['TODAY', 'YESTERDAY', 'LAST_7_DAYS', 'LAST_30_DAYS'].entries()) {
    const url = latest + '?hid=' + nativeId + '&dateSelectorType=' + selector + '&dataType=2&_input_charset=UTF-8'
    assert.deepEqual(project(url, '2026/12/12 14:53'), {
      kind: 'LATEST_TIME', period, nativeHotelId: nativeId, dataDate: '2026-12-12',
      updatedAt: '2026-12-12T14:53:00+08:00',
    })
  }
  const url = latest + scope + '&dataType=2'
  assert.equal(project(url, '2024/02/29').updatedAt, null)
  for (const invalid of ['2026/02/29 07:00', '2026/04/31', '2026/12/12 24:01', '2026/12/12 14:60', '2026/12-12', null]) {
    assert.throws(() => project(url, invalid), /FLIGGY_DATA_SHAPE_UNVERIFIED/u)
  }
  assert.throws(() => project(latest + scope, '2026/12/12'), /FLIGGY_DATA_SCOPE_UNVERIFIED/u)
  assert.throws(() => project(latest + scope + '&dataType=1', '2026/12/12'), /FLIGGY_DATA_SCOPE_UNVERIFIED/u)
})
