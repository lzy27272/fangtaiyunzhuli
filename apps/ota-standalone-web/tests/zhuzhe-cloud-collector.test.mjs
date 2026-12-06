import assert from 'node:assert/strict'
import test from 'node:test'
import { collectZhuzheCloudReports, parseZhuzheCloudContext, parseZhuzheCloudRevenue, parseZhuzheCloudInventory } from '../../../tools/uat/zhuzhe-cloud-cookie-collector.mjs'
import { collectZhuzheCloudSnapshot, defaultZhuzheCloudSources } from '../../../tools/uat/zhuzhe-cloud-snapshot.mjs'
import { parseZhuzheCloudAuditPage } from '../../../tools/uat/zhuzhe-cloud-audit.mjs'
import { zhuzheCloudOrderLines } from '../../../tools/uat/wecom/src/zhuzhe-cloud-order-lines.mjs'
import { pmsReportSourceProof, pmsVendorReportTemplate } from '../../../tools/uat/pms-vendor-template.mjs'

const hotel = { hotelId: 'example-hotel-018', tenantId: 'example-tenant', pmsSystemCode: 'OTHER', pmsSystemName: '住哲云PMS', hotelCode: '018', hotelName: '示例酒店' }
const date = '2026-12-06', id = '123456', cookie = 'example-session=example-cookie', secretKey = 'example-unit-test-pseudonym-key'

test('audit success is counted as a timestamped action and financial forecast changes do not invent hourly ADR', async () => {
  const headers = ['时间','操作员','行为','详细','IP','结果'].map(h => '<th>'+h+'</th>').join('')
  const html = `<input id="sdate" value="${date}"><input id="edate" value="${date}"><table class="table"><tr>${headers}</tr><tr><td>2026-12-06 13:03:15</td><td>PRIVATE_OPERATOR</td><td>取消订单</td><td>PRIVATE_GUEST_DETAIL</td><td>PRIVATE_IP</td><td>成功</td></tr></table>共计1条`
  const parsed = parseZhuzheCloudAuditPage(html, { date, action: '取消订单', hash: () => 'example-hash' })
  assert.equal(parsed.events[0].occurredAt, '2026-12-06T13:03:15+08:00')
  assert.doesNotMatch(JSON.stringify(parsed), /PRIVATE_/)
  const sources = defaultZhuzheCloudSources()
  const first = await collectZhuzheCloudSnapshot({ ...options, sources, fetchImpl: fixture().fetchImpl })
  const next = await collectZhuzheCloudSnapshot({ ...options, sources, now: new Date('2026-12-06T07:00:00Z'),
    previousSnapshots: [first.snapshot], fetchImpl: fixture().fetchImpl })
  assert.equal(next.snapshot.nativeOrders.interval.totals.additionalVisible, 0)
  assert.equal(next.snapshot.hourlyDelta.basis, 'HOURLY_SNAPSHOT_DIFF')
  assert.equal(next.snapshot.hourlyDelta.metricDelta.roomNights, 0)
  assert.equal(next.snapshot.hourlyDelta.totals, null)
  assert.ok(next.snapshot.futureBookingChanges.daily.every(row => row.inferredHourlyAdr === null))
  assert.equal(next.snapshot.nativeOrders.interval.totals.transitionedToCanceled, 0)
  const stale = await collectZhuzheCloudSnapshot({ ...options, sources, now: new Date('2026-12-06T07:00:00Z'),
    previousSnapshots: [{ ...first.snapshot, nativeScopeFingerprint: 'other-store' }], fetchImpl: fixture().fetchImpl })
  assert.equal(stale.snapshot.nativeOrders.interval, null)
  assert.equal(stale.snapshot.hourlyDelta.metricDelta, null)
})

const now = new Date('2026-12-06T06:00:00Z')
const context = (native = id, day = date) => `<script>var u='/data_unification?hotelId=${native}&hotelcalendar=${day}'</script>`
const revenue = overrides => ({ stateCode: '200', resultObj: { expHouseRent: '635.48', expRoomNight: '7.0',
  avgRoomPrice: '90.78', expRentRate: '11.29%', revPAR: '10.25', compRevPAR: '10.25', ...overrides } })
const inventory = () => ({ stateCode: '200', resultObj: { realtimeRoomCountStat: { totalHouseNum: 62,
  realtimeCanSelHouseNum: 53, noCheckInWXFNum: 1, stopNum: 0, todayNoLeaveNum: 7, todayExpArriveNum: 1 },
  realtimeHouseTypeDataStatList: [{ name: '示例双床', type: 1, totalNum: 62, canSellNum: 62, realtimeSellNum: 53, checkInNum: 9 },
    { name: '汇总', type: 2, totalNum: 62, canSellNum: 62, realtimeSellNum: 53, checkInNum: 9 }] } })
const emptyLog = (day = date) => `<input id="sdate" value="${day}"><input id="edate" value="${day}"><table class="table"><tr>${['时间','操作员','行为','详细','IP','结果'].map(h => '<th>'+h+'</th>').join('')}</tr></table>未查询到记录`
function fixture({ after = context(), override } = {}) {
  const calls = []; let contexts = 0
  const fetchImpl = async (address, init) => {
    const u = new URL(address); assert.equal(u.origin, 'https://hotel.zhuzher.com')
    assert.equal(init.redirect, 'manual'); assert.equal(init.headers.Cookie, cookie)
    calls.push(u)
    const other = override?.(u, init); if (other) return other
    if (u.pathname === '/top.html') return new Response(++contexts === 1 ? context() : after)
    if (u.pathname === '/getExpTodayBusinessData.html') return Response.json(revenue())
    if (u.pathname === '/getRealtimeRoomStatusData.html') return Response.json(inventory())
    if (u.pathname === '/queryCheckinData.html') {
      assert.equal(init.method, 'POST')
      return Response.json({ stateCode: '200', resultObj: { pageData: { count: 0, totalPage: 0, currentPage: '1' }, tableTitle: [], tableBody: [] } })
    }
    if (u.pathname === '/logManager.html') return new Response(emptyLog())
    assert.fail('Unexpected read path')
  }
  return { fetchImpl, calls }
}
const options = { hotel, expectedNativeHotelId: id, cookie, secretKey, now }

test('today, future and combined templates render actual native units without outgoing network requests', async () => {
  const { createReportMonitorWeComPayloads } = await import('../../../tools/uat/wecom/src/report-monitor-brief.mjs')
  const { createFutureBookingWeComPayloads } = await import('../../../tools/uat/wecom/src/future-booking-brief.mjs')
  const { createCombinedOperationsWeComPayloads } = await import('../../../tools/uat/wecom/src/combined-operations-brief.mjs')
  const result = await collectZhuzheCloudSnapshot({ ...options, sources: defaultZhuzheCloudSources(), fetchImpl: fixture().fetchImpl })
  const today = createReportMonitorWeComPayloads(result.monitor, { snapshot: result.snapshot })
  const future = createFutureBookingWeComPayloads(hotel, result.snapshot)
  const combined = createCombinedOperationsWeComPayloads({ hotel, monitor: result.monitor, snapshot: result.snapshot })
  assert.match(today.map(p => p.text.content).join('\n'), /新增0房单／0组单/)
  assert.match(future[0].text.content, /占用\/可售/)
  assert.match(combined[0].text.content, /新增0房单／0组单/)
  for (const p of [...today, ...future, ...combined]) assert.ok(Buffer.byteLength(p.text.content, 'utf8') <= 1900)
})


test('native metrics preserve fractional chargeable nights and real sellable inventory', () => {
  assert.equal(parseZhuzheCloudRevenue(revenue({ expRoomNight: '6.5' })).roomNights, 6.5)
  assert.throws(() => parseZhuzheCloudRevenue(revenue({ expHouseRent: null })), /REVENUE_INVALID/)
  const projected = parseZhuzheCloudInventory(inventory(), { hotel, secretKey, includeRoomTypes: true })
  assert.equal(projected.physicalInventory.length, 1)
  assert.equal(projected.physicalInventory[0].primaryAvailableRooms, 53)
  assert.equal(projected.projectedOccupiedRooms, 8)
  const broken = inventory(); broken.resultObj.realtimeHouseTypeDataStatList[0].totalNum = 61
  assert.throws(() => parseZhuzheCloudInventory(broken, { hotel, secretKey, includeRoomTypes: true }), /TOTALS_MISMATCH/)
})

test('reads fifteen dates with before-and-after store/day guards and no cross-origin forwarding', async () => {
  const { fetchImpl, calls } = fixture()
  const value = await collectZhuzheCloudReports({ ...options, fetchImpl })
  assert.equal(value.observedAt, '2026-12-06T14:00:00+08:00')
  assert.equal(value.forecastDaily.length, 15)
  assert.equal(value.forecastDaily.at(-1).stayDate, '2026-12-20')
  assert.equal(value.forecastDaily[0].chargeableRoomNights, 7)
  assert.equal(value.forecastDaily[0].projectedOccupiedRooms, 8)
  assert.equal(value.forecastDaily[0].adr, 90.78)
  assert.equal(calls.length, 32)
  assert.ok(!JSON.stringify(value).includes(cookie))
  await assert.rejects(collectZhuzheCloudReports({ ...options, fetchImpl: fixture({ after: context('999') }).fetchImpl }), /STORE_SCOPE_MISMATCH/)
  await assert.rejects(collectZhuzheCloudReports({ ...options, fetchImpl: fixture({ after: context(id, '2026-12-07') }).fetchImpl }), /BUSINESS_DATE_CHANGED/)
  await assert.rejects(collectZhuzheCloudReports({ ...options, fetchImpl: fixture({ override: u => u.pathname !== '/top.html' ? new Response(null, { status: 302 }) : null }).fetchImpl }), /SESSION_REQUIRED/)
  assert.throws(() => parseZhuzheCloudContext(context() + context('999')), /CONTEXT_INVALID/)
})

test('native empty audit evidence is zero, missing date/filter/table evidence is unavailable', () => {
  const hash = () => 'example-hash'
  assert.deepEqual(parseZhuzheCloudAuditPage(emptyLog(), { action: '取消订单', date, hash }), { total: 0, events: [] })
  assert.throws(() => parseZhuzheCloudAuditPage('<html>login</html>', { action: '取消订单', date, hash }), /RESPONSE_INVALID/)
  assert.throws(() => parseZhuzheCloudAuditPage(emptyLog('2026-12-05'), { action: '取消订单', date, hash }), /DATE_MISMATCH/)
})

test('complete independent snapshot supports both templates and source reuse without transferring store binding', async () => {
  const sources = defaultZhuzheCloudSources()
  const result = await collectZhuzheCloudSnapshot({ ...options, sources, fetchImpl: fixture().fetchImpl })
  assert.equal(result.run.status, 'SUCCEEDED')
  assert.equal(result.run.successfulSourceCount, 4)
  assert.equal(result.snapshot.nativeOrders.daily.totals.roomOrders, 0)
  assert.equal(result.snapshot.nativeOrders.cancellations.totalActions, 0)
  assert.equal(result.snapshot.futureBookingChanges.daily.length, 15)
  const lines = zhuzheCloudOrderLines(result.snapshot)
  assert.match(lines.daily.join('\n'), /新增0房单／0组单/)
  assert.match(lines.hourly.join('\n'), /同口径基线/)
  assert.equal(result.snapshot.hourlyDelta.totals, null)
  result.snapshot.pmsReportSourceProof = pmsReportSourceProof(sources, result.snapshot)
  assert.equal(result.snapshot.pmsReportSourceProof.definitions.length, 4)
  const map = new Map([[hotel.hotelId, sources]])
  const template = pmsVendorReportTemplate({ hotel: { ...hotel, hotelId: 'example-new-hotel' }, hotels: [hotel],
    reportSourcesByHotel: map, sourceProofsFor: () => [result.snapshot.pmsReportSourceProof] })
  assert.equal(template.sources.length, 4)
  assert.ok(!JSON.stringify(template).includes(cookie))
  assert.ok(!JSON.stringify(template).includes('zhuzheCloudNativeHotelId'))
})

