import assert from 'node:assert/strict'
import test from 'node:test'
import { probeZhuzhe016LiveKpi } from '../../../tools/uat/zhuzhe-016-live-kpi-probe.mjs'

const PAGE = 'https://pmsplus.zhuzher.com/report/frontoperation/dailylivedetail'
const ENDPOINT = 'https://bapi.zktsoft.com/pms-report-gateway/dailyLive/kpiDetail'
const hotel = {
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016', vendorHotelCode: '8061028', pmsSystemCode: 'OTHER',
  pmsSystemName: '住哲（旅智云）',
}
const businessContext = {
  state: 'ZHUZHE_BUSINESS_CONTEXT_VERIFIED', businessDate: '2026-11-21',
  tenantId: hotel.tenantId, hotelId: hotel.hotelId, hotelCode: hotel.hotelCode,
  vendorHotelCode: hotel.vendorHotelCode,
}
const NOW = new Date('2026-11-21T09:27:11Z')
const TOTALS = {
  estimatedRoomRevenue: 2881.76, estimatedRoomNights: 28, avgDailyRate: 102.92,
  occupancyRate: '68.29%', repar: 70.29, receivedRoomRevenue: 0,
}

const fixture = ({
  totals = TOTALS, requestDate = businessContext.businessDate,
  vendor = hotel.vendorHotelCode, code = 200, status = 200,
  actualUrl = PAGE, endpoint = ENDPOINT, method = 'POST',
} = {}) => {
  const bytes = Buffer.from(JSON.stringify({ code, data: {
    totalInfo: totals,
    dataList: { datas: [{ guestName: 'private-guest', estimatedRoomRevenue: 999 }] },
  } }))
  let capture
  let resolve
  let reject
  let navigations = []
  let reads = 0
  const context = {}
  const response = {
    url: () => endpoint,
    request: () => ({
      method: () => method,
      postData: () => JSON.stringify({ hotelCode: vendor, businessDate: requestDate, pageIndex: 1, pageSize: 20 }),
    }),
    status: () => status,
    body: async () => { ++reads; return bytes },
  }
  const page = {
    context: () => context,
    url: () => actualUrl,
    waitForResponse: predicate => {
      capture = predicate
      return new Promise((accept, fail) => { resolve = accept; reject = fail })
    },
    goto: async url => {
      assert.ok(capture, 'listener must be armed before navigation')
      navigations.push(url)
      if (capture(response)) resolve(response)
      else reject(new Error('No matching response'))
    },
  }
  const run = (extra = {}) => probeZhuzhe016LiveKpi({
    context, page, hotel, businessContext, now: NOW, ...extra,
  })
  return { run, bytes, navigations, reads: () => reads }
}

test('reads verified current official store totals and discards guest rows and raw bytes', async () => {
  const { run, navigations, bytes } = fixture()
  assert.deepEqual(await run(), {
    state: 'SHADOW_LIVE_KPI', tenantId: hotel.tenantId, hotelId: hotel.hotelId,
    hotelCode: hotel.hotelCode, vendorHotelCode: hotel.vendorHotelCode,
    businessDate: businessContext.businessDate, observedAt: NOW.toISOString(),
    metrics: {
      estimatedRoomRevenue: '2881.76', estimatedRoomNights: '28', avgDailyRate: '102.92',
      occupancyRate: '68.29', revpar: '70.29',
    },
  })
  assert.deepEqual(navigations, [PAGE])
  assert.ok(bytes.every(byte => byte === 0))
})

test('preserves a genuine zero and rejects missing or unitless metrics', async () => {
  const zeros = fixture({ totals: {
    estimatedRoomRevenue: 0, estimatedRoomNights: 0, avgDailyRate: 0,
    occupancyRate: '0%', repar: 0,
  } })
  assert.deepEqual(Object.values((await zeros.run()).metrics), Array(5).fill('0'))
  await assert.rejects(fixture({ totals: { ...TOTALS, repar: undefined } }).run(),
    /LIVE_KPI_METRIC_INVALID/u)
  await assert.rejects(fixture({ totals: { ...TOTALS, occupancyRate: '0.6829' } }).run(),
    /LIVE_KPI_OCCUPANCY_INVALID/u)
})

test('never reads unrelated, prior-day, cross-store or redirected report responses', async () => {
  for (const input of [
    { requestDate: '2026-11-20' }, { vendor: 'other-store' },
    { endpoint: ENDPOINT + 'Other' }, { method: 'GET' },
  ]) {
    const report = fixture(input)
    await assert.rejects(report.run(), /LIVE_KPI_RESPONSE_NOT_SEEN/u)
    assert.equal(report.reads(), 0)
  }
  const redirected = fixture({ actualUrl: 'https://sso.zhuzher.com/login' })
  await assert.rejects(redirected.run(), /PMS_LOGIN_REQUIRED/u)
  assert.equal(redirected.reads(), 0)
  const unverified = fixture()
  await assert.rejects(unverified.run({ businessContext: { ...businessContext, state: 'UNKNOWN' } }),
    /LIVE_KPI_BUSINESS_CONTEXT_INVALID/u)
  assert.deepEqual(unverified.navigations, [])
  await assert.rejects(fixture({ code: 500 }).run(), /LIVE_KPI_RESPONSE_INVALID/u)
})
