import assert from 'node:assert/strict'
import test from 'node:test'
import {
  collectGoldenSwanReports, GOLDEN_SWAN_BUSINESS_DAY_PATH, GOLDEN_SWAN_REPORT_ORIGIN, GOLDEN_SWAN_REPORT_PATHS, GOLDEN_SWAN_VENDOR_KEY,
  goldenSwanStoreFor, goldenSwanRepairCollection, isGoldenSwanHotel, normalizeGoldenSwanTicket,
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
  canVendibility: repeat(roomNums), lockroomNums: repeat(0),
  canResvRate: repeat(2000), expectrtroomFeeReceive: repeat(18000), expectavgRoomFee: repeat(9000), expectRevPAR: repeat(1800),
})
const grouped = { list: [groupedRow('ROOM_A', '大床房', 6, 4), groupedRow('ROOM_B', '双床房', 4, 2), groupedRow('0', '合计', 10, 6)] }
const flat = { list: dates.map(date => ({ date, canBookNum: 6, canResvRate: 2000 })) }
const dataReport = {
  todayBaseData: { todayCanResvNum: 5, soldRoomCount: 3 },
  expectData: { expectRevenueFee: 9999, expectavgRoomFee: 80, expectRevPAR: 16, expectOcc: 20 },
}
const realtime = {
  summaryRow: { allRoomCount: 10, allAvailableRoomCount: 9, allCanResvNum: 0, allSoldRoomCount: 9 },
  roomTypeBusinessAllMap: {
    expectrtroomFeeReceive: 0, expectavgRoomFee: '11250', expectRevPAR: 180, expectocc: '120',
    rtroomFeeReceive: 1234, avgRoomFee: 9876,
  },
}
const response = data => Response.json({ code: 0, data })
const fixtureFetch = (url) => {
  if (url.pathname === GOLDEN_SWAN_BUSINESS_DAY_PATH) return response(today)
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
  assert.equal(requests.length, 6)
  assert.equal(requests[0].pathname, GOLDEN_SWAN_BUSINESS_DAY_PATH)
  assert.equal(requests.at(-1).pathname, GOLDEN_SWAN_BUSINESS_DAY_PATH)
  assert.equal(result.run.status, 'PARTIAL')
  assert.equal(result.run.sourceCount, 4)
  assert.equal(result.run.successfulSourceCount, 4)
  assert.equal(result.run.outboundDeliveryAttempted, false)
  assert.equal(result.snapshot.observedAt, '2027-01-01T01:20:00+08:00')
  assert.equal(result.snapshot.businessDateBasis, 'PMS_CONFIRMED')
  assert.equal(result.snapshot.businessDateSource, 'GOLDEN_SWAN_NATIVE_API')
  assert.equal(result.snapshot.vendorKey, GOLDEN_SWAN_VENDOR_KEY)
  assert.deepEqual(result.snapshot.overview, {
    roomCount: 10, roomNights: null, soldRooms: 9, availableRooms: 0,
    roomFee: 0, adr: 112.5, revPar: 1.8, occupancyRate: 0.012,
  })
  assert.equal(result.snapshot.futureDaily.length, 14)
  assert.equal(result.snapshot.futureDaily[0].roomFee, 180)
  assert.equal(result.snapshot.futureDaily[0].adr, 90)
  assert.equal(result.snapshot.futureDaily[0].revPar, 18)
  assert.equal(result.snapshot.futureDaily[0].occupancyRate, 0.2)
  assert.equal(result.snapshot.physicalInventory.length, 2)
  assert.equal(result.snapshot.dailyOrderSummary, null)
  assert.equal(result.snapshot.hourlyDelta.totals, null)
  assert.equal(result.monitor.metrics.sellProgress.value, 1.2)
  assert.equal(result.monitor.metrics.totalRevenue.value, 0)
  assert.deepEqual(result.monitor.metrics.soldRooms, { value: 9, unit: 'ROOM', state: 'AVAILABLE' })
  assert.doesNotMatch(JSON.stringify(result), /TEST_NATIVE_TICKET_ONLY|VENDOR_(HOTEL|GROUP)_TEST|ROOM_[AB]/u)
})

test('normalizes the realtime financial units independently from the report-summary units', async () => {
  const nativeRealtime = {
    summaryRow: { allRoomCount: 51, allCanResvNum: 20, allSoldRoomCount: 31 },
    roomTypeBusinessAllMap: { expectrtroomFeeReceive: 368891, expectavgRoomFee: 11900, expectRevPAR: 7233, expectocc: 6078 },
  }
  const nativeReport = {
    todayBaseData: { todayCanResvNum: 20, soldRoomCount: 31 },
    expectData: { expectRevenueFee: 3703.91, expectavgRoomFee: 119, expectRevPAR: 72.33, expectOcc: 60.78 },
  }
  const result = await collect({ fetchImpl: url => {
    if (url.pathname === GOLDEN_SWAN_REPORT_PATHS.realtime) return response(nativeRealtime)
    if (url.pathname === GOLDEN_SWAN_REPORT_PATHS.dataReport) return response(nativeReport)
    return fixtureFetch(url)
  } })
  assert.deepEqual(result.snapshot.overview, {
    roomFee: 3688.91, adr: 119, revPar: 72.33, occupancyRate: 0.6078,
    roomCount: 51, availableRooms: 20, soldRooms: 31, roomNights: null,
  })
  assert.equal(result.monitor.metrics.sellProgress.value, 60.78)
})

test('forecast sales exclude native locks and never substitute physical capacity for a missing native capacity', async () => {
  const native = structuredClone(grouped)
  const total = native.list.find(row => row.roomTypeCode === '0')
  Object.assign(total, { canVendibility: repeat(8), lockroomNums: repeat(1), canBookNum: repeat(3) })
  const read = url => url.pathname === GOLDEN_SWAN_REPORT_PATHS.calendar && url.searchParams.get('isRoomTypeCount') === '1'
    ? response(native) : fixtureFetch(url)
  const result = await collect({ fetchImpl: read })
  assert.equal(result.snapshot.futureDaily[0].sellableCapacity, 8)
  assert.equal(result.snapshot.futureDaily[0].occupiedRooms, 4)
  assert.equal(result.snapshot.futureDaily[0].soldRooms, 4)
  delete total.lockroomNums
  const unknownLocks = await collect({ fetchImpl: read })
  assert.equal(unknownLocks.snapshot.futureDaily[0].occupiedRooms, null)
  delete total.canVendibility
  const unknownCapacity = await collect({ fetchImpl: read })
  assert.equal(unknownCapacity.snapshot.futureDaily[0].sellableCapacity, null)
})

test('forecast history requires the same upstream store and never falls back to realtime money', async () => {
  const native = structuredClone(grouped)
  Object.assign(native.list.find(row => row.roomTypeCode === '0'), { canVendibility: repeat(10), lockroomNums: repeat(0) })
  const read = url => url.pathname === GOLDEN_SWAN_REPORT_PATHS.calendar && url.searchParams.get('isRoomTypeCount') === '1'
    ? response(native) : fixtureFetch(url)
  const baseline = (await collect({ now: new Date('2026-12-31T17:01:00Z'), fetchImpl: read })).snapshot
  const next = options => collect({ now: new Date('2026-12-31T18:01:00Z'), fetchImpl: read, ...options })
  const compared = await next({ previousSnapshots: [baseline] })
  const first = compared.snapshot.futureBookingChanges.daily[0]
  assert.equal(first.roomFee, 180, 'current forecast must retain calendar money instead of realtime zero')
  assert.equal(first.hourlyNetRoomNights, 0)
  assert.equal(compared.snapshot.hourlyDelta.totals, null, 'forecast comparisons must not invent order events')
  for (const changed of [
    { ...baseline, forecastScopeSignature: 'changed-native-store' },
    { ...baseline, forecastOverview: null },
    { ...baseline, businessDateBasis: 'CALENDAR_FALLBACK' },
  ]) {
    assert.equal((await next({ previousSnapshots: [changed] })).snapshot.futureBookingChanges.hourlyBaselineAt, null)
  }
  const noCalendar = await collect({ sources: [sources[3]], previousSnapshots: [baseline] })
  assert.deepEqual(noCalendar.snapshot.futureBookingChanges.daily, [])
})

test('normal collection completes only with verified native orders, realtime metrics and a full stock forecast', async () => {
  const summary = () => ({ businessDate: today, dateBasis: 'SHANGHAI_CALENDAR_DATE', failures: {},
    reservations: { createdOrders: 0, activeRoomOrders: 0, canceledRoomOrders: 0,
      plannedTodayRoomOrders: 0, plannedFutureRoomOrders: 0, plannedRoomNights: 0,
      todayPlannedRoomNights: 0, futurePlannedRoomNights: 0, newPlannedRoomNightsInWindow: 0,
      newOrdersInWindow: 0, roomOrdersByChannel: {} },
    arrivals: { registeredRoomOrders: 0 },
    cancellations: { events: 0, affectedOrders: 0, eventsInWindow: 0, affectedOrdersInWindow: 0 },
  })
  const complete = await collect({ collectOrderSummary: async () => summary() })
  assert.equal(complete.run.status, 'SUCCEEDED')
  assert.equal(complete.run.successfulSourceCount, 7)
  assert.equal(complete.snapshot.overview.roomNights, null, 'native room counts are still not executed room nights')
  for (const unknown of [null, undefined]) {
    const partial = await collect({ collectOrderSummary: async () => ({ ...summary(),
      reservations: { ...summary().reservations, plannedRoomNights: unknown },
    }) })
    assert.equal(partial.run.status, 'PARTIAL')
    assert.equal(partial.run.successfulSourceCount, 6)
    assert.equal(partial.snapshot.sources.at(-3).completeness, 'PARTIAL')
  }
  const noRealtime = await collect({ sources: sources.slice(0, -1), collectOrderSummary: async () => summary() })
  assert.equal(noRealtime.run.status, 'PARTIAL')
  const missingLocks = structuredClone(grouped)
  delete missingLocks.list.find(row => row.roomTypeCode === '0').lockroomNums
  const incompleteForecast = await collect({ collectOrderSummary: async () => summary(), fetchImpl: url =>
    url.pathname === GOLDEN_SWAN_REPORT_PATHS.calendar && url.searchParams.get('isRoomTypeCount') === '1'
      ? response(missingLocks) : fixtureFetch(url),
  })
  assert.equal(incompleteForecast.run.status, 'PARTIAL')
  assert.equal(incompleteForecast.snapshot.sources[1].completeness, 'PARTIAL')
  await assert.rejects(collect({ collectOrderSummary: async () => ({ ...summary(), businessDate: '2026-01-01' }) }), /ORDER_DATE_INVALID/u)
})

test('anchors the report window to the prior PMS business date past calendar midnight', async () => {
  const nativeDay = '2026-12-31'
  const nativeDates = [nativeDay, ...dates.slice(0, -1)]
  const result = await collect({ fetchImpl: url => {
    if (url.pathname === GOLDEN_SWAN_BUSINESS_DAY_PATH) return response(nativeDay)
    if (url.pathname !== GOLDEN_SWAN_REPORT_PATHS.calendar) return fixtureFetch(url)
    assert.equal(url.searchParams.get('startDate'), nativeDay)
    assert.equal(url.searchParams.get('endDate'), '2027-01-14')
    return response(url.searchParams.get('isRoomTypeCount') === '1'
      ? { list: grouped.list.map(row => ({ ...row, date: nativeDates })) }
      : { list: flat.list.map((row, index) => ({ ...row, date: nativeDates[index] })) })
  } })
  assert.equal(result.snapshot.businessDate, nativeDay)
  assert.equal(result.snapshot.businessDateBasis, 'PMS_CONFIRMED')
  assert.equal(result.snapshot.futureDaily[0].stayDate, today)
  assert.equal(result.snapshot.futureDaily.at(-1).stayDate, '2027-01-14')
  assert.equal(result.run.status, 'PARTIAL')
})

test('rejects mismatched or unverifiable business dates around a collection', async () => {
  let probes = 0
  await assert.rejects(collect({ fetchImpl: url => url.pathname === GOLDEN_SWAN_BUSINESS_DAY_PATH
    ? response(probes++ === 0 ? today : '2027-01-02') : fixtureFetch(url) }), /GOLDEN_SWAN_BUSINESS_DATE_CHANGED/)
  probes = 0
  await assert.rejects(collect({ fetchImpl: url => url.pathname === GOLDEN_SWAN_BUSINESS_DAY_PATH
    ? response(probes++ === 0 ? today : { businessDate: today }) : fixtureFetch(url) }), /GOLDEN_SWAN_BUSINESS_DATE_UNAVAILABLE/)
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
  assert.equal(result.snapshot.businessDateBasis, 'CALENDAR_FALLBACK')
})

test('keeps unconfirmed report families separate in calendar fallback', async () => {
  const result = await collect({ fetchImpl: url => url.pathname === GOLDEN_SWAN_BUSINESS_DAY_PATH
    ? response({ businessDate: today }) : url.pathname === GOLDEN_SWAN_REPORT_PATHS.realtime
      ? response({ summaryRow: realtime.summaryRow }) : fixtureFetch(url) })
  assert.equal(result.snapshot.businessDateBasis, 'CALENDAR_FALLBACK')
  assert.equal(result.snapshot.businessDateSource, null)
  assert.equal(result.snapshot.overview.availableRooms, 0)
  assert.equal(result.snapshot.overview.roomFee, null)
  assert.equal(result.snapshot.overview.adr, null)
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
  const { snapshot } = await collect({ fetchImpl: url => url.pathname === GOLDEN_SWAN_BUSINESS_DAY_PATH
    ? response(null) : fixtureFetch(url) })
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

test('retries only transient report reads, at most once, using the same store and ticket', async () => {
  for (const [status, recovers, expectedCalls] of [[503, true, 2], [503, false, 2], [403, false, 1]]) {
    let calls = 0
    const result = await collect({ fetchImpl: (url, options) => {
      if (url.pathname === GOLDEN_SWAN_REPORT_PATHS.realtime) {
        calls += 1
        assert.equal(options.headers.ticket, ticket)
        assert.equal(options.headers.hotelCode, store.hotelCode)
        if (!recovers || calls === 1) return new Response('', { status })
      }
      return fixtureFetch(url, options)
    } })
    assert.equal(calls, expectedCalls)
    assert.equal(result.snapshot.sources.find(row => row.sourceCode.startsWith('GOLDEN_SWAN_REALTIME')).completeness, recovers ? 'COMPLETE' : 'UNAVAILABLE')
  }
})

test('repair completion checks each configured report and native order branch, not a numeric success count', () => {
  const snapshot = { vendorKey: GOLDEN_SWAN_VENDOR_KEY, businessDateBasis: 'PMS_CONFIRMED', completeness: 'COMPLETE',
    collectionRunId: 'example-repair-run', businessDate: today,
    sources: sources.map(source => ({ sourceId: source.sourceId, reportType: source.reportType,
      sourceCode: 'GOLDEN_SWAN_' + (source.endpointUrl.includes('roomstate-calendar') ? 'CALENDAR' : source.endpointUrl.includes('real-time-data') ? 'REALTIME' : 'DATAREPORT') + '_' + source.sourceId.slice(0, 8),
      completeness: 'COMPLETE', errorCode: null })) }
  const native = ['RESERVATIONS', 'ARRIVALS', 'CANCELLATIONS'].map(kind => ({ sourceCode: 'GOLDEN_SWAN_NATIVE_' + kind,
    reportType: 'ORDER_DETAIL', completeness: 'COMPLETE', errorCode: null }))
  snapshot.sources.push(...native)
  const run = { status: 'SUCCEEDED', runId: 'example-repair-run', businessDate: today }
  assert.equal(goldenSwanRepairCollection({ sources, snapshot, run }).status, 'SUCCEEDED')
  for (const rows of [snapshot.sources.filter(row => row !== native[0]), [...snapshot.sources, native[0]]]) {
    const checked = goldenSwanRepairCollection({ sources, snapshot: { ...snapshot, sources: rows }, run })
    assert.equal(checked.status, 'PARTIAL')
    assert.equal(checked.sourceCount, 7)
    assert.equal(checked.successfulSourceCount, 6)
    assert.deepEqual(checked.missingSources, ['预订单统计'])
  }
  const unconfirmed = goldenSwanRepairCollection({ sources, snapshot: { ...snapshot, businessDateBasis: 'CALENDAR_FALLBACK' }, run })
  assert.equal(unconfirmed.status, 'PARTIAL')
  assert.ok(unconfirmed.missingSources.includes('营业日核验'))
  assert.equal(goldenSwanRepairCollection({ sources: sources.slice(1), snapshot, run }).sourceCount, 6)
  assert.ok(goldenSwanRepairCollection({ sources, snapshot: { ...snapshot, completeness: 'PARTIAL' }, run }).missingSources.includes('经营数据一致性核验'))
  assert.ok(goldenSwanRepairCollection({ sources, snapshot, run: { ...run, runId: 'another-run' } }).missingSources.includes('本轮数据核验'))
})
