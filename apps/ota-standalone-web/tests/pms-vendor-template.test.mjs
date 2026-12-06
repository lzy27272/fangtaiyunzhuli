import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyPmsVendorReportTemplate, pmsReportSourceProof, pmsVendorCatalog, pmsVendorKey, pmsVendorReportTemplate,
} from '../../../tools/uat/pms-vendor-template.mjs'

const meituan = 'MEITUAN_BIEYANGHONG'
const yilian = 'YILIAN_CLOUD'
const donor = { tenantId: 'tenant-001', hotelId: 'hotel-001', hotelCode: '001', pmsSystemCode: meituan, pmsSystemName: '美团别样红 PMS' }
const target = { ...donor, hotelId: 'hotel-017', hotelCode: '017' }
const observedAt = '2026-12-01T01:01:00.000Z'
const orderSource = {
  sourceId: '34000000-0000-4000-8000-000000000001',
  displayName: '门店001私有名称',
  endpointUrl: 'https://pms.meituan.com/hotelpms/api/v1/report/jd01',
  reportType: 'ORDER_DETAIL', calculationRole: 'PRIMARY_CALCULATION', pollIntervalMinutes: 60,
  requestPayloadJson: JSON.stringify({ hotelId: 'DONOR_ID', date: '2026-11-09', nested: { cookie: 'DONOR_SECRET' } }),
  credentialAlias: 'DONOR_COOKIE_NAME', cookieConfigured: true, enabled: true,
  validationStatus: 'FORMAT_VALID', rowVersion: 8,
}
const result = (source, prefix, completeness = 'COMPLETE') => ({
  sourceId: source.sourceId, sourceCode: `${prefix}_${source.sourceId.slice(0, 8)}`,
  reportType: source.reportType, completeness,
})
const snapshot = (hotel, sources) => ({
  tenantId: hotel.tenantId, hotelId: hotel.hotelId, sourceSystem: hotel.pmsSystemCode,
  completeness: 'COMPLETE', businessDateBasis: 'PMS_CONFIRMED', collectionRunId: 'actual-run',
  observedAt, sources,
})
const catalog = ({ hotel = target, source = orderSource, sourceDonor = donor, ...options } = {}) =>
  pmsVendorReportTemplate({
    hotel, hotels: [sourceDonor, hotel], reportSourcesByHotel: new Map([[sourceDonor.hotelId, [source]]]),
    ...options,
  })

test('uses separate manufacturer identities, including explicit 住哲 aliases', () => {
  const other = pmsSystemName => pmsVendorKey({ pmsSystemCode: 'OTHER', pmsSystemName })
  assert.equal(pmsVendorKey(donor), meituan)
  assert.equal(other(' 住哲（旅智云） '), other('旅智云'))
  assert.equal(other(' 金天鹅 '), other('金天鹅'))
  assert.notEqual(other('金天鹅'), other('住哲'))
  assert.notEqual(other('含住哲字样的另一系统'), other('住哲'))
})

test('requires an exact successful report signature and limits reuse to the tenant and vendor', () => {
  const realSnapshot = snapshot(donor, [result(orderSource, 'REPORT_ORDER')])
  const proof = pmsReportSourceProof([orderSource], realSnapshot)
  assert.ok(proof)
  const sourceProofsFor = () => [proof]
  assert.equal(catalog(), null)
  assert.equal(pmsReportSourceProof([orderSource], snapshot(donor, [result(orderSource, 'REPORT_ORDER', 'PARTIAL')])), null)
  assert.equal(pmsReportSourceProof([orderSource], { ...realSnapshot, businessDateBasis: 'SIMULATION' }), null)
  assert.equal(catalog({ hotel: { ...target, tenantId: 'tenant-002' }, sourceProofsFor }), null)
  assert.equal(catalog({ hotel: { ...target, pmsSystemCode: yilian }, sourceProofsFor }), null)
  assert.equal(catalog({ sourceDonor: { ...donor, hotelId: 'different-donor' }, sourceProofsFor }), null)
  assert.equal(catalog({ sourceDonor: { ...donor, pmsChangedAt: '2026-12-01T02:00:00Z' }, sourceProofsFor }), null)
  assert.equal(catalog({ source: { ...orderSource, requestMethod: 'GET' }, sourceProofsFor }), null)
  assert.equal(catalog({ source: { ...orderSource, rowVersion: 9 }, sourceProofsFor }), null)
  assert.equal(catalog({ source: { ...orderSource, requestPayloadJson: '{}' }, sourceProofsFor }), null)
  assert.equal(catalog({ source: { ...orderSource, endpointUrl: `${orderSource.endpointUrl}?hotelId=001` }, sourceProofsFor }), null)

  const template = catalog({ sourceProofsFor })
  assert.equal(template.verifiedAt, observedAt)
  assert.equal(template.sources.length, 1)
  assert.equal(template.sources[0].requestMethod, 'POST')
  assert.equal(template.sources[0].requestPayloadJson, '')
  assert.equal(template.sources[0].credentialAlias, '')
  assert.doesNotMatch(JSON.stringify(template), /DONOR|门店001|hotel-001|34000000/u)

  const laterProof = pmsReportSourceProof([orderSource], { ...realSnapshot, observedAt: '2026-12-01T02:01:00Z' })
  const laterTemplate = catalog({ sourceProofsFor: () => [laterProof] })
  assert.equal(laterTemplate.version, template.version)
  assert.notEqual(laterTemplate.verifiedAt, template.verifiedAt)
})

test('legacy proof only enables fixed matching built-ins with unambiguous collector evidence', () => {
  const builtin = { ...orderSource, requestPayloadJson: '', displayName: '默认订单明细报表' }
  const legacy = snapshot(donor, [result(orderSource, 'REPORT_ORDER')])
  const legacyOptions = { legacyDefinitionsFor: () => [builtin], legacySnapshotsFor: () => [legacy] }
  assert.equal(catalog({ ...legacyOptions }).sources[0].requestPayloadJson, '')
  assert.equal(catalog({ source: { ...orderSource, endpointUrl: 'https://pms.meituan.com/hotelpms/api/v2/report/jy09' }, ...legacyOptions }), null)
  const ambiguous = { ...builtin, endpointUrl: 'https://pms.meituan.com/hotelpms/api/v1/report/home/workbench/businessOverview' }
  assert.equal(catalog({
    source: ambiguous, legacyDefinitionsFor: () => [ambiguous],
    legacySnapshotsFor: () => [snapshot(donor, [result(ambiguous, 'REPORT_REVENUE')])],
  }), null)
})

test('retains a pinned proof when the persisted source drops its canonical method', () => {
  const source = { ...orderSource, requestMethod: 'POST' }
  const realSnapshot = snapshot(donor, [result(source, 'REPORT_ORDER')])
  const proof = pmsReportSourceProof([source], realSnapshot)
  const sourceProofsFor = () => [proof]
  const { requestMethod, ...reloaded } = source
  assert.deepEqual(catalog({ source: reloaded, sourceProofsFor }), catalog({ source, sourceProofsFor }))
  assert.equal(catalog({ source: { ...source, requestMethod: 'GET' }, sourceProofsFor }), null)
  assert.equal(pmsReportSourceProof([{ ...source, requestMethod: 'GET' }], realSnapshot), null)
  assert.equal(requestMethod, 'POST')
})

test('keeps only documented common parameters and assigns new ids without replacing store overrides', () => {
  const source = {
    ...orderSource,
    endpointUrl: 'https://pms.meituan.com/hotelpms/api/v2/report/roomState/batchSearchBaseRoomForcasting',
    reportType: 'PHYSICAL_INVENTORY',
    requestPayloadJson: JSON.stringify({
      beginHour: '18:00', channelKey: 'DONOR_CHANNEL',
      roomTypes: [{ id: 'DONOR_ROOM_ID', roomTypeName: 'DONOR_ROOM_NAME' }],
      startDate: '2026-11-09', hotelId: 'DONOR_ID', token: 'DONOR_TOKEN',
    }),
  }
  const proof = pmsReportSourceProof([source], snapshot(donor, [result(source, 'REPORT_ROOM_FORECAST')]))
  const template = catalog({ source, sourceProofsFor: () => [proof] })
  assert.equal(template.sources[0].requiresStoreBinding, true)
  assert.equal(template.sources[0].enabled, false)
  assert.deepEqual(JSON.parse(template.sources[0].requestPayloadJson), { beginHour: '18:00' })
  assert.doesNotMatch(JSON.stringify(template), /DONOR|2026-11-09/u)
  const override = { ...source, sourceId: 'local', endpointUrl: `${source.endpointUrl}?storeId=target`, requestPayloadJson: '{"local":true}' }
  const configured = applyPmsVendorReportTemplate([override], template)
  assert.strictEqual(configured[0], override)
  assert.equal(configured.length, 1)
  const fresh = applyPmsVendorReportTemplate([], template)
  assert.notEqual(fresh[0].sourceId, source.sourceId)
  assert.equal(fresh[0].validationStatus, 'FORMAT_VALID')
  assert.strictEqual(applyPmsVendorReportTemplate(fresh, template), fresh)
})

test('keeps the standard Meituan source set eligible for room-type discovery', () => {
  const legacy = {
    ...orderSource, endpointUrl: 'https://pms.meituan.com/hotelpms/api/v2/report/jy09',
    reportType: 'CUSTOM_REPORT', calculationRole: 'AUXILIARY_CALCULATION',
  }
  const proof = pmsReportSourceProof([legacy], snapshot(donor, [result(legacy, 'REPORT_REVENUE')]))
  const template = catalog({ source: legacy, sourceProofsFor: () => [proof] })
  assert.equal(template.sources[0].endpointUrl, legacy.endpointUrl)
  const current = [
    orderSource,
    { endpointUrl: 'https://pms.meituan.com/hotelpms/api/v1/report/lion/manager/workbench/room' },
    { endpointUrl: 'https://pms.meituan.com/hotelpms/api/v1/report/home/workbench/businessOverview' },
    { endpointUrl: 'https://pms.meituan.com/hotelpms/api/v2/report/roomState/batchSearchBaseRoomForcasting', enabled: false },
  ]
  assert.strictEqual(applyPmsVendorReportTemplate(current, template), current)
  const legacyStore = [orderSource]
  assert.equal(applyPmsVendorReportTemplate(legacyStore, template)[1].endpointUrl, legacy.endpointUrl)
  const configuredOverride = [...current, legacy]
  assert.strictEqual(applyPmsVendorReportTemplate(configuredOverride, template), configuredOverride)
})

test('materializes the Yilian paging contract without donor dates or request bodies', () => {
  const hotel = { ...target, pmsSystemCode: yilian }
  const sourceDonor = { ...donor, pmsSystemCode: yilian }
  const order = {
    ...orderSource, endpointUrl: 'https://pms.ygjpms.com/newPms/orderManage/selectAll?pageNum=30&pageSize=80&recState=2',
  }
  const forecast = {
    ...orderSource, reportType: 'PHYSICAL_INVENTORY',
    endpointUrl: 'https://pms.ygjpms.com/newPms/reportAPP/rateCalendarReport?startDate=2026-11-09&endDate=2026-11-20',
  }
  for (const [source, prefix, expectedSearch] of [
    [order, 'YILIAN_ORDER', '?pageNum=1&pageSize=80&recState=2'], [forecast, 'YILIAN_FORECAST', ''],
  ]) {
    const proof = pmsReportSourceProof([source], snapshot(sourceDonor, [result(source, prefix)]))
    const template = catalog({ hotel, sourceDonor, source, sourceProofsFor: () => [proof] })
    assert.equal(new URL(template.sources[0].endpointUrl).search, expectedSearch)
    assert.equal(template.sources[0].requestMethod, 'GET')
    assert.equal(template.sources[0].requestPayloadJson, '')
  }
  const unsafe = { ...order, endpointUrl: `${order.endpointUrl}&hotelId=001` }
  assert.equal(pmsReportSourceProof([unsafe], snapshot(sourceDonor, [result(unsafe, 'YILIAN_ORDER')])), null)
})

test('016 shadow data verifies only corresponding predeclared official endpoints', () => {
  const sourceDonor = { ...donor, hotelId: 'hotel-016', hotelCode: '016', pmsSystemCode: 'OTHER', pmsSystemName: '住哲（旅智云）' }
  const hotel = { ...target, pmsSystemCode: 'OTHER', pmsSystemName: '旅智云' }
  const scope = { ...sourceDonor, observedAt, stale: false }
  const shadow = {
    state: 'SHADOW_ONLY',
    liveKpi: { ...scope, state: 'SHADOW_LIVE_KPI' },
    roomstate: { ...scope, state: 'SHADOW_ROOMSTATE_ONLY', stale: true },
    businessDaily: { ...scope, state: 'SHADOW_REPORT_CANDIDATE' },
    orders: { ...scope, state: 'SHADOW_READ_ONLY', hotelId: 'different-store' },
  }
  const template = catalog({ hotel, sourceDonor, zhuzheShadowFor: () => shadow, source: { ...orderSource, endpointUrl: 'https://another.invalid/report' } })
  assert.equal(template.portalUrl, 'https://sso.zhuzher.com/')
  assert.deepEqual(template.sources.map(item => item.endpointUrl), ['https://bapi.zktsoft.com/pms-report-gateway/dailyLive/kpiDetail'])
  assert.equal(catalog({ hotel: { ...hotel, pmsSystemName: '金天鹅' }, sourceDonor, zhuzheShadowFor: () => shadow }), null)
})

test('reuses only verified Golden Swan report definitions despite incomplete order coverage', () => {
  const goldenHotel = { ...donor, pmsSystemCode: 'OTHER', pmsSystemName: '金天鹅' }
  const goldenSource = {
    ...orderSource, reportType: 'PHYSICAL_INVENTORY',
    endpointUrl: 'https://g.tianehui.cn/r-jte/pms-biz/forward/roomstate-calendar?hotelCode=example-hotel&groupCode=example-group&startDate=2026-12-01&endDate=2026-12-15&isRoomTypeCount=1',
    requestPayloadJson: '',
  }
  const goldenSnapshot = {
    ...snapshot(goldenHotel, [result(goldenSource, 'GOLDEN_SWAN_CALENDAR')]),
    vendorKey: 'OTHER:金天鹅', completeness: 'PARTIAL',
  }
  for (const basis of ['PMS_CONFIRMED', 'CALENDAR_FALLBACK']) {
    const proof = pmsReportSourceProof([goldenSource], { ...goldenSnapshot, businessDateBasis: basis })
    assert.ok(proof)
    const template = catalog({ hotel: { ...goldenHotel, hotelId: 'hotel-017' }, sourceDonor: goldenHotel,
      source: goldenSource, sourceProofsFor: () => [proof] })
    assert.equal(template.sources[0].endpointUrl,
      'https://g.tianehui.cn/r-jte/pms-biz/forward/roomstate-calendar?isRoomTypeCount=1')
    assert.equal(template.sources[0].requiresStoreBinding, true)
    assert.doesNotMatch(JSON.stringify(template), /example-hotel|example-group/u)
  }
  assert.equal(pmsReportSourceProof([goldenSource], { ...goldenSnapshot, businessDateBasis: 'SIMULATION' }), null)
  assert.equal(pmsReportSourceProof([goldenSource], { ...goldenSnapshot,
    sources: [result(goldenSource, 'GOLDEN_SWAN_CALENDAR', 'UNAVAILABLE')] }), null)
})

test('manufacturer choices include registered names as unadapted while keeping other tenants and credentials private', () => {
  const candidates = []
  const vendors = pmsVendorCatalog({ tenantId: donor.tenantId,
    hotels: [donor, { ...target, pmsSystemCode: 'OTHER', pmsSystemName: '未验证厂家' },
      { ...target, tenantId: 'another-tenant', pmsSystemCode: 'OTHER', pmsSystemName: '另一租户厂家' }],
    templateFor: candidate => { candidates.push(candidate); return null },
  })
  assert.deepEqual(vendors.map(item => item.vendorKey), [
    'OTHER:住哲云pms', meituan, 'LUOPAN_CLOUD', yilian, 'OTHER:住哲', 'OTHER:金天鹅', 'OTHER:未验证厂家', 'OTHER',
  ])
  assert.ok(vendors.slice(0, 6).every(item => item.verificationStatus === 'SUPPORTED'))
  assert.deepEqual(vendors.find(item => item.vendorKey === 'OTHER:未验证厂家'), {
    vendorKey: 'OTHER:未验证厂家', pmsSystemCode: 'OTHER', pmsSystemName: '未验证厂家',
    displayName: '未验证厂家', verificationStatus: 'UNADAPTED',
  })
  assert.equal(vendors.at(-1).verificationStatus, 'UNADAPTED')
  assert.equal(vendors.find(item => item.vendorKey === 'OTHER:金天鹅').portalUrl, 'https://pms.tianehui.cn/pms/')
  assert.ok(candidates.every(candidate => candidate.tenantId === donor.tenantId && !candidate.hotelId))
  assert.ok(!candidates.some(candidate => candidate.pmsSystemName === '另一租户厂家'))
  assert.doesNotMatch(JSON.stringify(vendors), /另一租户厂家|DONOR|hotel-001|endpointUrl|password|cookie/u)
})

test('a sole verified Golden Swan donor appears in the catalog without exposing its store scope or credentials', () => {
  const goldenHotel = { ...donor, pmsSystemCode: 'OTHER', pmsSystemName: '金天鹅' }
  const source = { ...orderSource, reportType: 'PHYSICAL_INVENTORY', requestPayloadJson: '',
    endpointUrl: 'https://g.tianehui.cn/r-jte/pms-biz/forward/roomstate-calendar?hotelCode=PRIVATE_HOTEL&groupCode=PRIVATE_GROUP&isRoomTypeCount=1',
  }
  const proof = pmsReportSourceProof([source], {
    ...snapshot(goldenHotel, [result(source, 'GOLDEN_SWAN_CALENDAR')]), vendorKey: 'OTHER:金天鹅',
  })
  const vendorsFor = tenantId => pmsVendorCatalog({ tenantId, hotels: [goldenHotel],
    templateFor: hotel => pmsVendorReportTemplate({ hotel, hotels: [goldenHotel],
      reportSourcesByHotel: new Map([[goldenHotel.hotelId, [source]]]), sourceProofsFor: () => [proof] }),
  })
  const entry = vendorsFor(donor.tenantId).find(item => item.vendorKey === 'OTHER:金天鹅')
  assert.equal(entry.verificationStatus, 'VERIFIED')
  assert.equal(entry.pmsSystemCode, 'OTHER')
  assert.equal(entry.pmsSystemName, '金天鹅')
  assert.equal(vendorsFor('another-tenant').find(item => item.vendorKey === entry.vendorKey).verificationStatus, 'SUPPORTED')
  assert.doesNotMatch(JSON.stringify(entry), /PRIVATE|sourceId|sources|endpointUrl|hotelId|credentialAlias|requestPayloadJson/u)
})
