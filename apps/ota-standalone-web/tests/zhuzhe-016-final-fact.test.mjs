import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseZhuzhe016BusinessDailyCandidate,
  yesterdayInChina,
} from '../../../tools/uat/zhuzhe-016-final-fact.mjs'
import { probeZhuzhe016FinalFact } from '../../../tools/uat/zhuzhe-016-business-daily-probe.mjs'

const hotel = {
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016', vendorHotelCode: '8061028', pmsSystemCode: 'OTHER',
}
const row = (itemKey, itemName, categoryName, currentPeriod) =>
  ({ itemKey, itemName, categoryName,
    category: itemKey === 'roomNights' ? 'roomNight' : 'businessKpi',
    currentPeriod })
const report = () => ({
  hotel,
  requestUrl: 'https://bapi.zktsoft.com/pms-report-gateway/businessAnalysis/businessDaily',
  requestMethod: 'POST',
  requestBody: { hotelCode: '8061028', startDate: '2026-11-20', endDate: '2026-11-20' },
  httpStatus: 200,
  now: new Date('2026-11-21T01:00:00Z'),
  responseBody: { code: '200', data: { dataList: [
    row('roomNights', '房晚数', '房间房晚', '24.5'),
    row('occupancyRate', '出租率', '经营指标', '60.50%'),
    row('totalRevenue', '总收入', '经营指标', '6,123.45'),
    row('roomRevenue', '房费收入', '经营指标', '4,800.20'),
    row('avgDailyRate', '平均房价', '经营指标', '200.01'),
    row('revpar', 'Revpar', '经营指标', '121.00'),
    { ...row('hotelRevenueTotalRevenue', '总收入', null, '999999.99'), category: 'hotelRevenue' },
    { ...row('hotelRevenueRoomRevenue', '房费收入', null, '999999.99'), category: 'hotelRevenue' },
    { itemKey: 'guestName', itemName: '客人', currentPeriod: 'secret-guest' },
  ] } },
})

test('extracts exact yesterday business metrics without copying raw or same-label child rows', () => {
  const result = parseZhuzhe016BusinessDailyCandidate(report())
  assert.equal(result.state, 'SHADOW_REPORT_CANDIDATE')
  assert.equal(result.finality, 'UNVERIFIED')
  assert.equal(result.businessDate, '2026-11-20')
  assert.equal(result.occupancyRateUnit, 'PERCENT')
  assert.deepEqual(result.metrics, {
    roomNights: '24.5', occupancyRate: '60.50', totalRevenue: '6123.45',
    roomRevenue: '4800.20', avgDailyRate: '200.01', revpar: '121.00',
  })
  assert.equal(JSON.stringify(result).includes('secret-guest'), false)
  assert.equal(JSON.stringify(result).includes('999999'), false)
})

test('checks yesterday in China across UTC midnight', () => {
  assert.equal(yesterdayInChina(new Date('2026-11-20T15:59:59Z')), '2026-11-19')
  assert.equal(yesterdayInChina(new Date('2026-11-20T16:00:00Z')), '2026-11-20')
})

test('rejects wrong tenant, vendor hotel, day, live endpoint and unsuccessful response', () => {
  const wrongTenant = report()
  wrongTenant.hotel = { ...hotel, tenantId: 'another-tenant' }
  assert.throws(() => parseZhuzhe016BusinessDailyCandidate(wrongTenant), /WRONG_HOTEL/)
  const wrongVendor = report()
  wrongVendor.requestBody.hotelCode = 'another-hotel'
  assert.throws(() => parseZhuzhe016BusinessDailyCandidate(wrongVendor), /WRONG_REPORT_SCOPE/)
  const wrongDay = report()
  wrongDay.requestBody.startDate = '2026-11-19'
  wrongDay.requestBody.endDate = '2026-11-19'
  assert.throws(() => parseZhuzhe016BusinessDailyCandidate(wrongDay), /WRONG_REPORT_SCOPE/)
  const live = report()
  live.requestUrl = 'https://bapi.zktsoft.com/pms-report-gateway/dailyLive/business'
  assert.throws(() => parseZhuzhe016BusinessDailyCandidate(live), /WRONG_REPORT/)
  const failed = report()
  failed.responseBody.code = '500'
  assert.throws(() => parseZhuzhe016BusinessDailyCandidate(failed), /INVALID_REPORT_RESPONSE/)
})

test('rejects missing, duplicated, relabeled or non-numeric exact metrics', () => {
  const missing = report()
  missing.responseBody.data.dataList = missing.responseBody.data.dataList
    .filter(item => item.itemKey !== 'roomRevenue')
  assert.throws(() => parseZhuzhe016BusinessDailyCandidate(missing), /AMBIGUOUS_roomRevenue/)
  const duplicate = report()
  duplicate.responseBody.data.dataList.push(row('roomRevenue', '房费收入', '经营指标', '1'))
  assert.throws(() => parseZhuzhe016BusinessDailyCandidate(duplicate), /AMBIGUOUS_roomRevenue/)
  const relabeled = report()
  relabeled.responseBody.data.dataList[0].itemName = '预计房晚数'
  assert.throws(() => parseZhuzhe016BusinessDailyCandidate(relabeled), /UNEXPECTED_roomNights/)
  const placeholder = report()
  placeholder.responseBody.data.dataList[2].currentPeriod = '--'
  assert.throws(() => parseZhuzhe016BusinessDailyCandidate(placeholder), /INVALID_totalRevenue/)
  const wrongCategory = report()
  wrongCategory.responseBody.data.dataList[2].category = 'hotelRevenue'
  assert.throws(() => parseZhuzhe016BusinessDailyCandidate(wrongCategory), /UNEXPECTED_totalRevenue/)
})

test('reads only an authenticated report POST from the supplied browser context', async () => {
  const input = report()
  const navigation = []
  const request = {
    method: () => input.requestMethod,
    postData: () => JSON.stringify(input.requestBody),
  }
  const response = {
    url: () => input.requestUrl, request: () => request,
    status: () => input.httpStatus,
    body: async () => Buffer.from(JSON.stringify(input.responseBody)),
  }
  const page = {
    url: () => 'https://pmsplus.zhuzher.com/report/business/daily',
    goto: async url => { navigation.push(url) },
    waitForResponse: async predicate => {
      assert.equal(predicate(response), true)
      return response
    },
  }
  const context = { pages: () => [page], newPage: async () => { throw new Error('unexpected') } }
  const candidate = await probeZhuzhe016FinalFact({ context, hotel, now: input.now })
  assert.deepEqual(navigation, ['https://pmsplus.zhuzher.com/report/business/daily'])
  assert.equal(candidate.state, 'SHADOW_REPORT_CANDIDATE')
  assert.equal(candidate.finality, 'UNVERIFIED')
  assert.equal(candidate.metrics.roomRevenue, '4800.20')
  assert.equal(JSON.stringify(candidate).includes('secret-guest'), false)
})

test('browser probe refuses a response whose captured POST changes store scope', async () => {
  const input = report()
  input.requestBody.hotelCode = 'other-hotel'
  const request = {
    method: () => 'POST', postData: () => JSON.stringify(input.requestBody),
  }
  const response = {
    url: () => input.requestUrl, request: () => request, status: () => 200,
    body: async () => Buffer.from(JSON.stringify(input.responseBody)),
  }
  const page = {
    url: () => 'https://pmsplus.zhuzher.com/report/business/daily',
    goto: async () => {}, waitForResponse: async predicate => {
      assert.equal(predicate(response), true)
      return response
    },
  }
  await assert.rejects(
    probeZhuzhe016FinalFact({
      context: { pages: () => [page], newPage: async () => page },
      hotel, now: input.now,
    }), /WRONG_REPORT_SCOPE/,
  )
})
