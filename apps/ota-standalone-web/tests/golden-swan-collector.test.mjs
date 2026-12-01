import assert from 'node:assert/strict'
import test from 'node:test'
import {
  collectGoldenSwanReports, GOLDEN_SWAN_REPORT_ORIGIN, GOLDEN_SWAN_REPORT_PATHS, GOLDEN_SWAN_VENDOR_KEY,
  goldenSwanStoreFor, isGoldenSwanHotel, normalizeGoldenSwanTicket,
} from '../../../tools/uat/golden-swan-collector.mjs'
import {
  applyPmsVendorReportTemplate, pmsReportSourceProof, pmsVendorReportTemplate,
} from '../../../tools/uat/pms-vendor-template.mjs'

const hotel = { tenantId: 'test-tenant', hotelId: 'test-local-017', hotelCode: '017', pmsSystemCode: 'OTHER', pmsSystemName: '金天鹅', hotelName: '示例门店' }
const store = { hotelCode: 'VENDOR_HOTEL_TEST', groupCode: 'VENDOR_GROUP_TEST' }
const endpoint = kind => `${GOLDEN_SWAN_REPORT_ORIGIN}${GOLDEN_SWAN_REPORT_PATHS[kind]}`
const fixtureSource = (id, kind, params = '') => ({
  sourceId: `fixture-${id}`, displayName: '本店内部名称', enabled: true, rowVersion: 1, pollIntervalMinutes: 60,
  reportType: kind === 'calendar' ? 'PHYSICAL_INVENTORY' : 'ROOM_REVENUE',
  calculationRole: 'PRIMARY_CALCULATION', credentialAlias: 'SOURCE_ALIAS_EXAMPLE', requestPayloadJson: '',
  endpointUrl: `${endpoint(kind)}?hotelCode=${store.hotelCode}&groupCode=${store.groupCode}${params}`,
})
const sources = [
  fixtureSource(1, 'calendar', '&isRoomTypeCount=0&startDate=2026-04-02&endDate=2026-04-11'),
  fixtureSource(2, 'calendar', '&isRoomTypeCount=1&startDate=2026-04-02&endDate=2026-04-11'),
  fixtureSource(3, 'dataReport'), fixtureSource(4, 'realtime'),
]
const now = new Date('2026-12-31T17:20:00Z')
const today = '2027-01-01'
const ticket = 'TEST_NATIVE_TICKET_ONLY'
const dates = Array.from({ length: 15 }, (_, index) => `2027-01-${String(index + 1).padStart(2, '0')}`)
const repeat = value => dates.map(() => value)
const groupedRow = (roomTypeCode, roomTypeName, roomNums, left) => ({
  roomTypeCode, roomTypeName, roomNums, date: dates, canBookNum: repeat(left),
  canResvRate: repeat(20), expectrtroomFeeReceive: repeat(180), expectavgRoomFee: repeat(90), expectRevPAR: repeat(18),
})
const grouped = { list: [groupedRow('ROOM_A', '大床房', 6, 4), groupedRow('ROOM_B', '双床房', 4, 2), groupedRow('0', '合计', 10, 6)] }
const flat = { list: dates.map(date => ({ date, canBookNum: 6, canResvRate: 20 })) }
const dataReport = {
  todayBaseData: { todayCanResvNum: 5, soldRoomCount: 3 },
  expectData: { expectRevenueFee: 9999, expectavgRoomFee: 80, expectRevPAR: 16, expectOcc: 20 },
}
const realtime = {
  summaryRow: { allRoomCount: 10, allAvailableRoomCount: 9, allCanResvNum: 0, allSoldRoomCount: 9 },
  roomTypeBusinessAllMap: {
    expectrtroomFeeReceive: 0, expectavgRoomFee: '112.5', expectRevPAR: 1.8, expectocc: '1.2',
    rtroomFeeReceive: 1234, avgRoomFee: 9876,
  },
}
const response = data => Response.json({ code: 0, data })
const fixtureFetch = (url) => {
  if (url.pathname === GOLDEN_SWAN_REPORT_PATHS.calendar) {
    return response(url.searchParams.get('isRoomTypeCount') === '1' ? grouped : flat)
  }
  return response(url.pathname === GOLDEN_SWAN_REPORT_PATHS.realtime ? realtime : dataReport)
}
const collect = options => collectGoldenSwanReports({ hotel, sources, ticket, store, now, fetchImpl: fixtureFetch, ...options })

test('binds only exact native reports sharing one hotel and group', () => {
  assert.equal(isGoldenSwanHotel(hotel), true)
  assert.equal(isGoldenSwanHotel({ ...hotel, pmsSystemName: '旧金天鹅系统' }), false)
  assert.deepEqual(goldenSwanStoreFor(sources), store)
  assert.deepEqual(goldenSwanStoreFor([sources[3]]), store)
  assert.throws(() => goldenSwanStoreFor([]), /REPORT_CONFIG_INVALID/)
  assert.throws(() => goldenSwanStoreFor([
    ...sources.slice(0, 3), { ...sources[3], endpointUrl: sources[3].endpointUrl.replace(store.hotelCode, 'WRONG') },
  ]), /STORE_SCOPE_INVALID/)
  assert.throws(() => goldenSwanStoreFor([
    ...sources.slice(0, 3), { ...sources[3], endpointUrl: `${sources[3].endpointUrl}&token=secret` },
  ]), /REPORT_CONFIG_INVALID/)
  assert.throws(() => goldenSwanStoreFor([
    ...sources.slice(0, 3), { ...sources[3], endpointUrl: sources[3].endpointUrl.replace('g.tianehui.cn', 'g.tianehui.cn.example.test') },
  ]), /REPORT_CONFIG_INVALID/)
  assert.equal(normalizeGoldenSwanTicket(`Cookie: q=something; __ticket=${ticket}; a=b`), ticket)
  assert.equal(normalizeGoldenSwanTicket(`ticket=${ticket}`), ticket)
  assert.throws(() => normalizeGoldenSwanTicket('Cookie: session=TEST_WRONG_CREDENTIAL'), /SESSION_EXPIRED/)
  assert.throws(() => normalizeGoldenSwanTicket(`__ticket=${ticket}; __ticket=TEST_OTHER_TICKET`), /SESSION_EXPIRED/)
  assert.throws(() => normalizeGoldenSwanTicket(`${ticket}\r\nX-Leak: true`), /SESSION_EXPIRED/)
})

test('uses native ticket/header and refreshes the complete calendar range in Shanghai time', async () => {
  const requests = []
  const result = await collect({ fetchImpl: (url, options) => {
    requests.push(url)
    assert.equal(url.origin, GOLDEN_SWAN_REPORT_ORIGIN)
    assert.equal(options.method, 'GET')
    assert.equal(options.redirect, 'manual')
    assert.equal(options.headers.ticket, ticket)
    assert.equal(options.headers.hotelCode, store.hotelCode)
    assert.ok(!Object.hasOwn(options.headers, 'Cookie'))
    assert.equal(url.searchParams.get('hotelCode'), store.hotelCode)
    assert.equal(url.searchParams.get('groupCode'), store.groupCode)
    if (url.pathname === GOLDEN_SWAN_REPORT_PATHS.calendar) {
      assert.equal(url.searchParams.get('startDate'), today)
      assert.equal(url.searchParams.get('endDate'), '2027-01-15')
    }
    return fixtureFetch(url)
  } })
  assert.equal(requests.length, 4)
  assert.equal(result.run.status, 'PARTIAL')
  assert.equal(result.run.sourceCount, 4)
  assert.equal(result.run.successfulSourceCount, 4)
  assert.equal(result.run.outboundDeliveryAttempted, false)
  assert.equal(result.snapshot.observedAt, '2027-01-01T01:20:00+08:00')
  assert.equal(result.snapshot.businessDateBasis, 'CALENDAR_FALLBACK')
  assert.equal(result.snapshot.vendorKey, GOLDEN_SWAN_VENDOR_KEY)
  assert.deepEqual(result.snapshot.overview, {
    roomCount: 10, roomNights: null, soldRooms: 9, availableRooms: 0,
    roomFee: 0, adr: 112.5, revPar: 1.8, occupancyRate: 0.012,
  })
  assert.equal(result.snapshot.futureDaily.length, 14)
  assert.equal(result.snapshot.physicalInventory.length, 2)
  assert.equal(result.snapshot.dailyOrderSummary, null)
  assert.equal(result.snapshot.hourlyDelta.totals, null)
  assert.equal(result.monitor.metrics.sellProgress.value, 1.2)
  assert.equal(result.monitor.metrics.totalRevenue.value, 0)
  assert.equal(result.monitor.metrics.soldRooms.state, 'UNAVAILABLE')
  assert.doesNotMatch(JSON.stringify(result), /TEST_NATIVE_TICKET_ONLY|VENDOR_(HOTEL|GROUP)_TEST|ROOM_[AB]/u)
})

test('keeps report availability separate and never maps expected total revenue into room fees', async () => {
  const result = await collect({ fetchImpl: url => url.pathname === GOLDEN_SWAN_REPORT_PATHS.dataReport
    ? response(dataReport) : Response.json({ code: '-900', data: null }) })
  assert.equal(result.run.successfulSourceCount, 1)
  assert.equal(result.snapshot.overview.roomFee, null)
  assert.equal(result.snapshot.overview.adr, 80)
  assert.equal(result.snapshot.overview.roomNights, null)
  assert.equal(result.snapshot.overview.soldRooms, 3)
  assert.equal(result.snapshot.overview.availableRooms, 5)
  assert.equal(result.monitor.metrics.totalRevenue.state, 'UNAVAILABLE')
  assert.equal(result.snapshot.sources.filter(source => source.completeness === 'UNAVAILABLE').length, 3)
  assert.doesNotMatch(JSON.stringify(result), /9999/u)
})

test('requires parallel dated columns to have actual arrays of the same size', async () => {
  const total = { ...grouped.list.at(-1), canBookNum: '661200345678911', expectrtroomFeeReceive: [999] }
  const result = await collect({ fetchImpl: url => url.pathname === GOLDEN_SWAN_REPORT_PATHS.calendar
    && url.searchParams.get('isRoomTypeCount') === '1'
    ? response({ list: [...grouped.list.slice(0, -1), total] }) : Response.json({ code: '-900', data: null }) })
  assert.equal(result.snapshot.overview.availableRooms, null)
  assert.equal(result.snapshot.overview.roomFee, null)
  assert.equal(result.snapshot.futureDaily.length, 14)
  assert.equal(result.snapshot.sources.find(source => source.sourceId === sources[1].sourceId).completeness, 'PARTIAL')
})

test('fails closed on an expired session or a different native store', async () => {
  await assert.rejects(collect({ fetchImpl: () => Response.json({ code: -801, data: null }) }), /GOLDEN_SWAN_SESSION_EXPIRED/)
  await assert.rejects(collect({ fetchImpl: () => Response.json({ code: 0, data: { hotelCode: 'WRONG' } }) }), /GOLDEN_SWAN_STORE_SCOPE_INVALID/)
  await assert.rejects(collect({ store: { ...store, groupCode: 'WRONG' }, fetchImpl: () => assert.fail('request left the expected group') }), /GOLDEN_SWAN_STORE_SCOPE_INVALID/)
  await assert.rejects(collect({ fetchImpl: () => Response.json({ code: 0, data: {} }) }), /GOLDEN_SWAN_REPORTS_UNAVAILABLE/)
})

test('reuses only individually verified reports and preserves both calendar selectors', async () => {
  const { snapshot } = await collect()
  const pmsReportProof = pmsReportSourceProof(sources, snapshot)
  const target = { ...hotel, hotelCode: '018', hotelId: 'test-local-018' }
  const argumentsFor = (reportSources = sources, proof = pmsReportProof) => ({
    hotel: target, hotels: [hotel, target], reportSourcesByHotel: new Map([[hotel.hotelId, reportSources]]),
    sourceProofsFor: () => [proof],
  })
  const template = pmsVendorReportTemplate(argumentsFor())
  assert.equal(template.sources.length, 4)
  assert.doesNotMatch(JSON.stringify(template), /VENDOR_(HOTEL|GROUP)_TEST|SOURCE_ALIAS_EXAMPLE|2026-04-02/u)
  assert.equal(applyPmsVendorReportTemplate([], template).length, 4)
  assert.equal(applyPmsVendorReportTemplate([sources[0]], template).length, 4)
  assert.equal(pmsVendorReportTemplate(argumentsFor(sources, { ...pmsReportProof, vendorKey: 'OTHER:另一厂家' })), null)
  const edited = [{ ...sources[0], rowVersion: 2 }, ...sources.slice(1)]
  assert.equal(pmsVendorReportTemplate(argumentsFor(edited)).sources.length, 3)
  const incomplete = pmsReportSourceProof(sources, {
    ...snapshot, sources: snapshot.sources.map(source => ({ ...source, completeness: 'PARTIAL' })),
  })
  assert.equal(incomplete, null)
})
