import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { runInNewContext } from 'node:vm'
import { CTRIP_DATA_RECIPES, ctripDataWindow, windowDays, normalizeCtripCatalog, normalizeCtripInventory,
  normalizeCtripReviews, ctripOrderQuery, normalizeCtripOrderPage, ctripOrderFailureDiagnostics, ctripFailureDiagnostics,
  aggregateCtripOrders, normalizeCtripTraffic } from '../../../tools/labs/ota-browser/ctrip-data-contract.mjs'
import { collectCtripData, fetchCtripData, ctripDataQueryMatches } from '../../../tools/labs/ota-browser/ctrip-data-engine.mjs'
import { createCtripDataStore } from '../../../tools/labs/ota-browser/ctrip-data-store.mjs'

const hotelId = '1234567', internalId = '7654321', profileId = `ctrip-${'a'.repeat(32)}`
const now = () => new Date('2026-09-18T12:00:00.000Z')
const window = ctripDataWindow(now())
const soa = patch => ({ resStatus: { rcode: 200 }, ResponseStatus: { Ack: 'Success' }, ...patch })
const catalogRoot = () => ({ code: 200, data: [{ basicRoomTypeID: 100, roomName: '合成&#25151;&#22411;',
  sonBasicRoomIDList: [101], enableBasicRoomQuantity: false,
  roomInfos: [{ hotelID: Number(internalId), roomTypeID: 200, roomClass: 200, payType: 'PP' }] }] })
const inventoryRoot = body => ({ code: 200, data: '<script>never return source HTML</script>',
  otherData: windowDays(body).map(date => ({ effectDate: date, roomTypeID: 100, roomStatus: 'ROOMED',
    enableBasicRoomQuantity: false, canUsedQuantity: 0, soldRoomQuantity: null, roomQuantity: 10 })) })
const rating = () => soa({ ctripRatings: { ratingAll: 4.8, ratingLocation: 4.8, ratingFacility: 4.7, ratingService: 4.9, ratingRoom: 4.8 } })
const reviews = () => soa({ ctripCount: { commentCount: 100, noRecommendCount: 1, unReplyCount: 2, hasPicCount: 30, goodRate: 0.99, responseRate: 0.98 } })
const order = (index, patch = {}) => ({ hotel: internalId, sourceType: 'Ebooking', orderId: String(1000 + index),
  formId: String(2000 + index), orderDate: '2026-09-17', arrival: '2026-09-17 00:00:00',
  formDateOriginal: '2026-09-17 10:00:00', quantity: 1, liveDays: '2', orderStatus: 100,
  orderStatusType: 'Receipt', clientName: 'PRIVATE-GUEST-MUST-NOT-PERSIST', token: 'SECRET-SOURCE-TOKEN', ...patch })
const trafficRoot = () => ({ rcode: 0, data: {
  effectDateList: windowDays(window).map(d => d.slice(5)),
  ...Object.fromEntries(['pvDataList', 'uvDataList', 'orderDataList', 'conversionsRatesDataList'].map(k => [k, Array(30).fill(10)])),
} })
const fixture = (options = {}) => {
  const recipes = [], calls = [], progress = []
  let scopeChecks = 0, discoveries = 0
  const read = async (page, recipe, body) => {
    calls.push({ id: recipe.id, body })
    const override = await options.read?.(recipe.id, body, calls)
    if (override !== undefined) return override
    if (recipe.id === 'catalog') return catalogRoot()
    if (recipe.id === 'inventory') return inventoryRoot(body)
    if (recipe.id === 'rating') return rating()
    if (recipe.id === 'reviews') return reviews()
    if (recipe.id === 'reviewScope') return soa({ masterHotelId: hotelId, commentlist: [{ text: 'PRIVATE-REVIEW' }] })
    if (recipe.id === 'liveTraffic') return { visitorTotal: 40, competitorAvgNumber: 30, visitorRank: 3, lastVisitorTotal: 50 }
    if (recipe.id === 'traffic') return trafficRoot()
    if (recipe.id === 'orders') {
      const index = body.orderQueryCondition.pageInfo.pageIndex
      return soa({ total: 21, orderList: Array.from({ length: index ? 1 : 20 }, (_, i) => order(index * 20 + i)) })
    }
    throw new Error('UNEXPECTED_RECIPE')
  }
  return { recipes, calls, progress, scopeChecks: () => scopeChecks, discoveries: () => discoveries,
    run: () => collectCtripData({ page: {}, hotelId, profileId, now, read,
      assertScope: async () => { scopeChecks++; await options.assertScope?.(scopeChecks) },
      saveRecipe: async r => recipes.push(r), progress: v => progress.push(v), pace: async () => {},
      discover: async () => { discoveries++; return options.discover?.() }, maxPages: options.maxPages ?? 5 }) }
}

test('30 complete days use Shanghai midnight across years and leap days', () => {
  assert.deepEqual(window, { timezone: 'Asia/Shanghai', startDate: '2026-08-19', endDate: '2026-09-17', today: '2026-09-18' })
  assert.equal(ctripDataWindow(new Date('2026-09-17T15:59:59Z')).today, '2026-09-17')
  assert.equal(ctripDataWindow(new Date('2026-09-17T16:00:00Z')).today, '2026-09-18')
  assert.equal(windowDays(ctripDataWindow(new Date('2024-03-01T00:00:00Z'))).at(-1), '2024-02-29')
  assert.equal(windowDays(ctripDataWindow(new Date('2026-01-01T00:00:00Z'))).length, 30)
})

test('catalog establishes product hotel scope and inventory disabled zero stays unavailable', () => {
  const catalog = normalizeCtripCatalog(catalogRoot()), room = catalog.rooms[0]
  assert.deepEqual(catalog.hotelIds, [internalId])
  assert.equal(room.name, '合成房型')
  const scope = { startDate: window.today, endDate: window.today }
  const inventory = normalizeCtripInventory(inventoryRoot(scope), room, scope)
  assert.equal(inventory.days[0].available, null)
  assert.equal(inventory.days[0].sold, null)
  assert.equal(inventory.days[0].status, 'ROOMED')
  assert.equal(JSON.stringify(inventory).includes('<script>'), false)
  const foreign = inventoryRoot(scope); foreign.otherData[0].roomTypeID = 999
  assert.throws(() => normalizeCtripInventory(foreign, room, scope), /SCOPE_MISMATCH/)
  const missing = inventoryRoot(scope); missing.otherData = []
  assert.throws(() => normalizeCtripInventory(missing, room, scope), /SCHEMA_CHANGED/)
})

test('inventory failures identify strict gates without retaining source fields or values', () => {
  const room = { ...normalizeCtripCatalog(catalogRoot()).rooms[0], quantityEnabled: true }
  const scope = { startDate: window.today, endDate: window.today }
  const cases = [
    [{ code: '200' }, {}, 'INVENTORY_ENVELOPE', 'PROVIDER_REJECTED'],
    [{ otherData: [] }, {}, 'INVENTORY_DAY_COUNT', 'SCHEMA_CHANGED'],
    [{}, { roomTypeID: 'PRIVATE_ID' }, 'INVENTORY_ROOM_SCOPE', 'SCHEMA_CHANGED'],
    [{}, { roomTypeID: 999 }, 'INVENTORY_ROOM_SCOPE', 'SCOPE_MISMATCH'],
    [{}, { roomStatus: 'PRIVATE_STATUS' }, 'INVENTORY_ROOM_STATUS', 'SCHEMA_CHANGED'],
    [{}, { enableBasicRoomQuantity: 'PRIVATE_FLAG' }, 'INVENTORY_QUANTITY_FLAG', 'SCHEMA_CHANGED'],
    [{}, { effectDate: 'PRIVATE_DATE' }, 'INVENTORY_EFFECT_DATE', 'SCHEMA_CHANGED'],
    [{}, { canUsedQuantity: 'PRIVATE_COUNT' }, 'INVENTORY_AVAILABLE_COUNT', 'SCHEMA_CHANGED'],
    [{}, { soldRoomQuantity: 'PRIVATE_COUNT' }, 'INVENTORY_SOLD_COUNT', 'SCHEMA_CHANGED'],
    [{}, { roomQuantity: 'PRIVATE_COUNT' }, 'INVENTORY_ROOM_COUNT', 'SCHEMA_CHANGED'],
    [{}, { effectDate: '2026-09-19' }, 'INVENTORY_DATE_COVERAGE', 'SCHEMA_CHANGED'],
  ]
  for (const [patch, rowPatch, checkId, code] of cases) {
    const root = inventoryRoot(scope)
    Object.assign(root.otherData[0], { enableBasicRoomQuantity: true, PRIVATE_KEY: 'PRIVATE_VALUE', ...rowPatch })
    Object.assign(root, { PRIVATE_ROOT: 'PRIVATE_BODY', ...patch })
    assert.throws(() => normalizeCtripInventory(root, room, scope), error => {
      assert.equal(error.message, `CTRIP_DATA_${code}`)
      const detail = ctripFailureDiagnostics(error)
      assert.equal(detail.checkId, checkId)
      assert.deepEqual(Object.keys(detail.fields), ['code', 'returnCode', 'otherData'])
      assert.deepEqual(Object.keys(detail.rowFields), ['roomTypeID', 'roomStatus', 'enableBasicRoomQuantity', 'effectDate', 'canUsedQuantity', 'soldRoomQuantity', 'roomQuantity'])
      for (const secret of ['PRIVATE', '<script>', 'ROOMED', '2026-09-18', '2026-09-19', room.name]) assert.equal(JSON.stringify(detail).includes(secret), false)
      return true
    })
  }
})

test('inventory diagnostics preserve optional quantities, disabled availability and exact date coverage', () => {
  const room = normalizeCtripCatalog(catalogRoot()).rooms[0]
  const scope = { startDate: window.today, endDate: window.today }
  const root = inventoryRoot(scope)
  Object.assign(root.otherData[0], { canUsedQuantity: 'IGNORED', roomStatus: 'UNKNOWN' })
  delete root.otherData[0].soldRoomQuantity; delete root.otherData[0].roomQuantity
  assert.throws(() => normalizeCtripInventory(root, room, scope), error => {
    const detail = ctripFailureDiagnostics(error)
    assert.equal(detail.rowFields.canUsedQuantity.applicableCount, 0)
    assert.equal(detail.rowFields.canUsedQuantity.validCount, 0)
    assert.equal(detail.rowFields.soldRoomQuantity.types.missing, 1)
    assert.equal(detail.rowFields.soldRoomQuantity.validCount, 1)
    assert.equal(detail.rowFields.roomQuantity.validCount, 1)
    return true
  })
  root.otherData[0].roomStatus = 'FULL'
  assert.equal(normalizeCtripInventory(root, room, scope).days[0].available, null)
  const twoDays = { startDate: window.today, endDate: '2026-09-19' }, duplicate = inventoryRoot(twoDays)
  duplicate.otherData[1].effectDate = window.today
  assert.throws(() => normalizeCtripInventory(duplicate, room, twoDays), error => {
    assert.deepEqual(ctripFailureDiagnostics(error).dateCounts, { validCount: 2, uniqueCount: 1, inWindowCount: 2, duplicateCount: 1, coverageMatchCount: 1 })
    return true
  })
})

test('reviews are cumulative, bounded and scoped; private review text never leaves projection', () => {
  const scope = soa({ masterHotelId: hotelId, commentlist: [{ text: 'PRIVATE-REVIEW' }] })
  const data = normalizeCtripReviews(rating(), reviews(), scope, hotelId)
  assert.equal(data.scope, 'CURRENT_CUMULATIVE')
  assert.equal(data.total, 100)
  assert.equal(JSON.stringify(data).includes('PRIVATE'), false)
  assert.throws(() => normalizeCtripReviews(rating(), reviews(), scope, internalId), /SCOPE_MISMATCH/)
  const corrupt = reviews(); corrupt.ctripCount.goodRate = 99
  assert.throws(() => normalizeCtripReviews(rating(), corrupt, scope, hotelId), /SCHEMA_CHANGED/)
})

test('orders never infer effectiveness from numeric 100 and unknown statuses fail completeness', () => {
  const page = normalizeCtripOrderPage(soa({ total: 3, orderList: [order(0), order(1, { orderStatusType: 'Canceled' }), order(2, { orderStatusType: 'NewStatus' })] }), [internalId], 'OrderDate', window)
  const result = aggregateCtripOrders(page.rows, { total: 3, fetched: 3, pages: 1, complete: true, basis: 'OrderDate', window })
  assert.equal(result.effectiveOrders, 1); assert.equal(result.excludedOrders, 1); assert.equal(result.unknownOrders, 1)
  assert.equal(result.roomNights, 2); assert.equal(result.complete, false); assert.equal(result.paginationComplete, true)
  for (const privateValue of ['PRIVATE', 'SECRET', 'formId', 'orderId', 'clientName']) assert.equal(JSON.stringify(result).includes(privateValue), false)
})

test('original booking dates are locally filtered; duplicate order changes count only latest', () => {
  const root = soa({ total: 4, orderList: [order(0), order(1, { orderId: '1000', orderStatusType: 'Canceled', formDateOriginal: '2026-09-17 11:00:00' }),
    order(2, { orderDate: '2026-08-14' }), order(3, { orderDate: '2026-09-18' })] })
  const page = normalizeCtripOrderPage(root, [internalId], 'OrderDate', window)
  const result = aggregateCtripOrders(page.rows, { total: 4, fetched: 4, pages: 1, complete: true, basis: 'OrderDate', window })
  assert.equal(result.uniqueOrders, 3); assert.equal(result.effectiveOrders, 0); assert.equal(result.excludedOrders, 1)
  assert.equal(result.outsideWindowOrders, 2)
  assert.throws(() => normalizeCtripOrderPage(soa({ total: 1, orderList: [order(0, { arrival: '2026-09-18' })] }), [internalId], 'ArrivalDate', window), /DATE_MISMATCH/)
  assert.throws(() => normalizeCtripOrderPage(soa({ total: 1, orderList: [order(0, { hotel: hotelId })] }), [internalId], 'OrderDate', window), /SCOPE_MISMATCH/)
})

test('Changed orders count as excluded only when the provider explicitly identifies an invalid old order', () => {
  for (const [patch, known] of [[{ orderType: 'S', orderTypeDesc: '无效' }, true], [{ orderType: 'F', orderTypeDesc: '预订' }, false], [{}, false]]) {
    const page = normalizeCtripOrderPage(soa({ total: 1, orderList: [order(0, { orderStatusType: 'Changed', ...patch })] }), [internalId], 'OrderDate', window)
    assert.equal(page.rows[0].known, known); assert.equal(page.rows[0].effective, false)
  }
})

test('the observed pending modification is counted separately, never as confirmed stay or cancellation', () => {
  const pending = { orderStatusType: 'Pending', orderType: 'M', orderTypeDesc: '修改', orderStatus: 1, orderStatusDesc: '待处理' }
  const summarize = patch => {
    const page = normalizeCtripOrderPage(soa({ total: 2, orderList: [order(0), order(1, patch)] }), [internalId], 'OrderDate', window)
    return aggregateCtripOrders(page.rows, { total: 2, fetched: 2, pages: 1, complete: true, basis: 'OrderDate', window })
  }
  const result = summarize(pending)
  assert.equal(result.complete, true)
  assert.equal(result.effectiveOrders, 1)
  assert.equal(result.roomNights, 2)
  assert.equal(result.pendingModificationOrders, 1)
  assert.equal(result.statusCounts.Canceled, undefined)
  assert.equal(result.statusCounts.Pending, 1)
  for (const patch of [{ orderType: 'F' }, { orderTypeDesc: '其他' }, { orderStatus: 100 }, { orderStatusDesc: '其他' }]) {
    const unknown = summarize({ ...pending, ...patch })
    assert.equal(unknown.complete, false)
    assert.equal(unknown.pendingModificationOrders, 0)
    assert.equal(unknown.unknownOrders, 1)
  }
})

test('traffic preserves nulls and requires exact 30-day alignment, not relative 31-day quick filter', () => {
  const root = trafficRoot(); root.data.uvDataList[0] = null
  const data = normalizeCtripTraffic(root, window)
  assert.equal(data.length, 30); assert.equal(data[0].visitors, null)
  root.data.effectDateList[0] = '08-18'
  assert.throws(() => normalizeCtripTraffic(root, window), /DATE_MISMATCH/)
})

test('full collector produces both bases, complete pagination, only safe summaries and metadata', async () => {
  const run = fixture(), result = await run.run()
  assert.equal(result.status, 'COMPLETE'); assert.equal(result.verifiedRecipeCount, 8)
  assert.equal(result.datasets.ordersByBooking.data.effectiveOrders, 21)
  assert.equal(result.datasets.ordersByArrival.data.roomNights, 42)
  assert.equal(result.datasets.inventory.diagnostics, undefined)
  assert.equal(result.datasets.ordersByBooking.diagnostics, undefined)
  assert.equal(result.datasets.ordersByArrival.diagnostics, undefined)
  assert.ok(run.scopeChecks() >= run.calls.length * 2)
  const orderCalls = run.calls.filter(c => c.id === 'orders')
  assert.equal(orderCalls[0].body.orderQueryCondition.dateEnd, window.today)
  assert.equal(orderCalls.at(-1).body.orderQueryCondition.dateEnd, window.endDate)
  assert.equal(run.discoveries(), 0)
  const encoded = JSON.stringify({ result, recipes: run.recipes })
  for (const privateValue of ['PRIVATE', 'SECRET', 'reqHead', 'spiderkey', 'cookie', 'password']) assert.equal(encoded.includes(privateValue), false)
})

test('source errors rediscover once per endpoint; unknown schema cannot silently activate', async () => {
  const run = fixture({ read: async id => id === 'reviews' ? {} : undefined })
  const result = await run.run()
  assert.equal(result.status, 'PARTIAL'); assert.equal(result.datasets.reviews.status, 'FAILED')
  assert.equal(run.discoveries(), 1)
  assert.equal(run.recipes.some(r => r.id === 'reviews'), false)
})

test('a malformed historical series keeps today visitors and the other series available', async () => {
  const run = fixture({ read: async (id, body) => id === 'traffic' && body.dataType === 0 ? {} : undefined })
  const result = await run.run()
  const traffic = result.datasets.traffic
  assert.equal(traffic.status, 'PARTIAL')
  assert.equal(traffic.error, 'CTRIP_DATA_PROVIDER_REJECTED')
  assert.equal(traffic.data.live.visitors, 40)
  assert.equal(traffic.data.live.rank, 3)
  assert.equal(traffic.data.own, undefined)
  assert.equal(traffic.data.competitorAverage.length, 30)
  assert.equal(result.datasets.ordersByBooking.status, 'COMPLETE')
})

test('bounded recovery works for a known read-only route without saving request secrets', async () => {
  let tries = 0
  const run = fixture({ read: async id => id === 'catalog' && ++tries === 1 ? {} : undefined })
  assert.equal((await run.run()).status, 'COMPLETE')
  assert.equal(run.discoveries(), 1)
})

test('page-managed response recovery can replace a failed direct query with the same strict parser', async () => {
  const run = fixture({ read: async id => id === 'catalog' ? {} : undefined,
    discover: async () => ({ root: catalogRoot() }) })
  assert.equal((await run.run()).status, 'COMPLETE')
  assert.equal(run.calls.filter(c => c.id === 'catalog').length, 1)
  assert.equal(run.recipes.length, 8)
})

test('missing catalog blocks orders but preserves independently verified datasets', async () => {
  const run = fixture({ read: async id => id === 'catalog' ? {} : undefined })
  const result = await run.run()
  assert.equal(result.status, 'PARTIAL'); assert.equal(result.datasets.inventory.status, 'FAILED')
  assert.equal(result.datasets.ordersByBooking.status, 'FAILED')
  assert.equal(result.datasets.ordersByBooking.diagnostics.direct.checkId, 'CATALOG_SCOPE')
  assert.equal(result.datasets.reviews.status, 'COMPLETE')
  assert.equal(run.calls.some(c => c.id === 'orders'), false)
})

test('page response recovery rejects other dates, platforms, room IDs, pagination and filters', () => {
  const expected = ctripOrderQuery('OrderDate', window, 0)
  assert.equal(ctripDataQueryMatches({ ...expected, header: { opaque: 'must-not-copy' } }, expected), true)
  for (const patch of [{ dateStart: '2026-08-18' }, { queryDateType: 'ArrivalDate' }, { keyword: 'private guest' },
    { pageInfo: { ...expected.orderQueryCondition.pageInfo, pageIndex: 1 } }]) {
    assert.equal(ctripDataQueryMatches({ ...expected, orderQueryCondition: { ...expected.orderQueryCondition, ...patch } }, expected), false)
  }
  assert.equal(ctripDataQueryMatches({ platform: 'Qunar' }, { platform: 'Ctrip' }), false)
  assert.equal(ctripDataQueryMatches({ hotelRoomInfoDtoList: [{ hotelID: '7654321' }] }, { hotelRoomInfoDtoList: [{ hotelID: '1234567' }] }), false)
  assert.equal(ctripDataQueryMatches(null, null), true)
  assert.equal(ctripDataQueryMatches({}, null), true)
  assert.equal(ctripDataQueryMatches([], null), false)
})

test('browser transport does not copy credentials and keeps empty catalog bodies empty', async () => {
  let sent
  const page = { url: () => 'https://ebooking.ctrip.com/ebkovsroom/inventory/calendar',
    evaluate: async (fn, argument) => runInNewContext(`(${fn.toString()})`, {
      fetch: async (path, options) => { sent = { path, options }; return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } }) },
      AbortSignal, TextDecoder, Uint8Array,
    })(argument) }
  assert.deepEqual(JSON.parse(JSON.stringify(await fetchCtripData(page, CTRIP_DATA_RECIPES.catalog, null))), { ok: true })
  assert.equal(sent.options.body, undefined)
  assert.equal(sent.options.credentials, 'same-origin')
  assert.equal(sent.options.redirect, 'error')
  assert.deepEqual(Object.keys(sent.options.headers), ['Content-Type'])
  await assert.rejects(fetchCtripData(page, { ...CTRIP_DATA_RECIPES.orders, path: '/cancelOrder' }, {}), /SCOPE_MISMATCH/)
})

test('cross-store response and expired login stop the entire collection without rediscovery', async () => {
  for (const code of ['CTRIP_DATA_LOGIN_REQUIRED', 'CTRIP_DATA_SCOPE_MISMATCH', 'CTRIP_DATA_CANCELLED']) {
    const run = fixture({ assertScope: async n => { if (n === 3) throw new Error(code) } })
    await assert.rejects(run.run(), new RegExp(code)); assert.equal(run.discoveries(), 0)
  }
  const foreign = fixture({ read: async id => id === 'reviewScope' ? soa({ masterHotelId: internalId }) : undefined })
  await assert.rejects(foreign.run(), /SCOPE_MISMATCH/)
})

test('short middle page retries same page and never skips missing records', async () => {
  let attempts = 0
  const run = fixture({ read: async (id, body) => {
    if (id === 'orders' && body.orderQueryCondition.pageInfo.pageIndex === 0 && ++attempts === 1) return soa({ total: 21, orderList: [order(0)] })
  } })
  assert.equal((await run.run()).status, 'COMPLETE')
  assert.equal(run.calls.filter(c => c.id === 'orders' && c.body.orderQueryCondition.queryDateType === 'OrderDate').length, 4)
})

test('permanently short pages, repeated pages, changing totals and caps remain partial', async () => {
  const cases = [
    { read: async id => id === 'orders' ? soa({ total: 21, orderList: [order(0)] }) : undefined },
    { read: async (id, body) => id === 'orders' && body.orderQueryCondition.pageInfo.pageIndex === 1 ? soa({ total: 21, orderList: [order(0)] }) : undefined },
    { read: async (id, body) => id === 'orders' && body.orderQueryCondition.pageInfo.pageIndex === 1 ? soa({ total: 22, orderList: [order(20), order(21)] }) : undefined },
    { maxPages: 1 },
  ]
  for (const options of cases) {
    const result = await fixture(options).run()
    assert.equal(result.datasets.ordersByBooking.status, 'PARTIAL')
    assert.equal(result.datasets.ordersByBooking.data.complete, false)
  }
})

test('leading page recheck detects status changes during pagination', async () => {
  let zeroReads = 0
  const run = fixture({ read: async (id, body) => {
    if (id === 'orders' && body.orderQueryCondition.queryDateType === 'OrderDate' && body.orderQueryCondition.pageInfo.pageIndex === 0 && ++zeroReads === 2) {
      return soa({ total: 21, orderList: Array.from({ length: 20 }, (_, i) => order(i, { orderStatusType: 'Canceled' })) })
    }
  } })
  const result = await run.run()
  assert.equal(result.datasets.ordersByBooking.data.complete, false)
  assert.equal(result.datasets.ordersByBooking.data.issue, 'SOURCE_CHANGED_DURING_READ')
})

test('empty orders are zero only with a successful envelope and independently verified scope', async () => {
  const run = fixture({ read: async id => id === 'orders' ? soa({ total: 0, orderList: [] }) : undefined })
  const result = await run.run()
  assert.equal(result.datasets.ordersByArrival.data.complete, true)
  assert.equal(result.datasets.ordersByArrival.data.effectiveOrders, 0)
  assert.throws(() => normalizeCtripOrderPage({ total: 0, orderList: [] }, [internalId], 'OrderDate', window), /PROVIDER_REJECTED/)
})

test('official zero-order pages may omit the list only after successful envelope and strict total validation', () => {
  for (const root of [soa({ total: 0 }), soa({ total: 0, orderList: undefined }), soa({ total: 0, orderList: [] })]) {
    assert.deepEqual(normalizeCtripOrderPage(root, [internalId], 'OrderDate', window), { total: 0, rows: [] })
  }
  for (const root of [soa({ total: 1 }), soa({ total: '0' }), soa({}),
    ...[null, {}, '', 0, false, [order(0)]].map(orderList => soa({ total: 0, orderList }))]) {
    assert.throws(() => normalizeCtripOrderPage(root, [internalId], 'OrderDate', window), /SCHEMA_CHANGED/)
  }
  for (const root of [{ total: 0 }, soa({ total: 0, resStatus: { rcode: 500 } }),
    soa({ total: 0, ResponseStatus: { Ack: 'Failure' } })]) {
    assert.throws(() => normalizeCtripOrderPage(root, [internalId], 'OrderDate', window), /PROVIDER_REJECTED/)
  }
})

test('omitted zero-order lists complete both bases with verified scope and no extra page reads', async () => {
  const run = fixture({ read: async id => id === 'orders' ? soa({ total: 0 }) : undefined })
  const result = await run.run()
  assert.equal(result.status, 'COMPLETE')
  for (const key of ['ordersByBooking', 'ordersByArrival']) {
    const dataset = result.datasets[key]
    assert.equal(dataset.status, 'COMPLETE'); assert.equal(dataset.diagnostics, undefined)
    for (const field of ['totalRecords', 'fetchedRecords', 'uniqueOrders', 'effectiveOrders', 'roomNights']) assert.equal(dataset.data[field], 0)
    assert.equal(dataset.data.pages, 1); assert.equal(dataset.data.paginationComplete, true); assert.equal(dataset.data.complete, true)
  }
  assert.equal(run.calls.filter(call => call.id === 'orders').length, 2)
  const unscoped = fixture({ read: async id => id === 'catalog' ? {} : id === 'orders' ? soa({ total: 0 }) : undefined })
  const blocked = await unscoped.run()
  assert.equal(blocked.datasets.ordersByBooking.status, 'FAILED')
  assert.equal(blocked.datasets.ordersByArrival.status, 'FAILED')
  assert.equal(unscoped.calls.some(call => call.id === 'orders'), false)
})

test('invalid empty-order responses stay failed and a later zero total cannot complete an earlier positive total', async () => {
  for (const root of [soa({ total: 0, orderList: null }), soa({ total: 0, orderList: {} }), soa({ total: 1 }), { total: 0 }]) {
    const result = await fixture({ read: async id => id === 'orders' ? root : undefined }).run()
    for (const key of ['ordersByBooking', 'ordersByArrival']) {
      assert.equal(result.datasets[key].status, 'FAILED')
      assert.equal(result.datasets[key].data, undefined)
    }
  }
  const changed = fixture({ read: async (id, body) => id === 'orders' && body.orderQueryCondition.pageInfo.pageIndex === 1 ? soa({ total: 0 }) : undefined })
  const result = await changed.run()
  for (const key of ['ordersByBooking', 'ordersByArrival']) {
    assert.equal(result.datasets[key].status, 'PARTIAL')
    assert.equal(result.datasets[key].data.issue, 'TOTAL_CHANGED')
    assert.equal(result.datasets[key].data.totalRecords, 21)
    assert.equal(result.datasets[key].data.fetchedRecords, 20)
    assert.equal(result.datasets[key].data.complete, false)
  }
})

test('order failure total zero flag uses strict numeric zero while null lists remain invalid', () => {
  for (const total of [0, 123456789, '0', null, -1, 0.5, { PRIVATE_KEY: 'PRIVATE_VALUE' }]) {
    assert.throws(() => normalizeCtripOrderPage(soa({ total, orderList: null }), [internalId], 'OrderDate', window), error => {
      const valid = typeof total === 'number' && Number.isSafeInteger(total) && total >= 0
      assert.equal(error.message, 'CTRIP_DATA_SCHEMA_CHANGED')
      const detail = ctripFailureDiagnostics(error)
      assert.equal(detail.checkId, valid ? 'ORDER_LIST' : 'TOTAL')
      assert.equal(detail.fields.total.zero, total === 0)
      assert.equal(detail.fields.total.validCount, valid ? 1 : 0)
      assert.equal(detail.fields.orderList.presentCount, 1)
      assert.equal(JSON.stringify(detail).includes('123456789'), false)
      assert.equal(JSON.stringify(detail).includes('PRIVATE'), false)
      return true
    })
  }
})

test('order contract failures identify the exact unchanged gate with bounded, value-free structure', () => {
  const cases = [
    [{ total: '1' }, {}, 'TOTAL'], [{ orderList: null }, {}, 'ORDER_LIST'],
    [{ total: { toString: null, valueOf: null } }, {}, 'TOTAL'],
    [{}, { hotel: 'bad-hotel' }, 'HOTEL_SCOPE'], [{}, { orderDate: 'bad-date' }, 'ORDER_DATE'],
    [{}, { sourceType: 'private source' }, 'SOURCE_TYPE'], [{}, { orderStatusType: 'private status' }, 'STATUS_TYPE'],
    [{}, { formDateOriginal: 'private date' }, 'FORM_DATE'], [{}, { orderId: 'private order' }, 'ORDER_ID'],
    [{}, { formId: 'private form' }, 'FORM_ID'], [{}, { quantity: 'private quantity' }, 'QUANTITY'],
    [{}, { liveDays: 'private nights' }, 'LIVE_DAYS'],
  ]
  for (const [patch, rowPatch, checkId] of cases) {
    const root = soa({ total: 1, orderList: [order(0, rowPatch)], PRIVATE_UNKNOWN_KEY: 'PRIVATE_UNKNOWN_VALUE', ...patch })
    assert.throws(() => normalizeCtripOrderPage(root, [internalId], 'OrderDate', window), error => {
      assert.equal(error.message, 'CTRIP_DATA_SCHEMA_CHANGED')
      const detail = ctripOrderFailureDiagnostics(error)
      assert.equal(detail.checkId, checkId)
      assert.deepEqual(Object.keys(detail), ['checkId', 'rootType', 'fields', 'rowCount', 'rowsTruncated', 'rowFields'])
      assert.deepEqual(Object.keys(detail.fields), ['resStatus.rcode', 'ResponseStatus.Ack', 'total', 'orderList'])
      assert.deepEqual(Object.keys(detail.rowFields), ['hotel', 'orderDate', 'arrival', 'sourceType', 'orderStatusType', 'formDateOriginal', 'orderId', 'formId', 'quantity', 'liveDays'])
      for (const secret of ['PRIVATE', 'private', internalId, '1000', '2000', 'Ebooking', 'Receipt', '2026-09-17']) {
        assert.equal(JSON.stringify(detail).includes(secret), false)
      }
      return true
    })
  }
  const oversized = soa({ total: 21, orderList: Array.from({ length: 21 }, (_, i) => order(i)) })
  assert.throws(() => normalizeCtripOrderPage(oversized, [internalId], 'OrderDate', window), error => {
    const detail = ctripOrderFailureDiagnostics(error)
    assert.equal(detail.checkId, 'ORDER_LIST'); assert.equal(detail.rowCount, 20); assert.equal(detail.rowsTruncated, true)
    assert.equal(detail.rowFields.quantity.presentCount, 20); assert.equal(detail.rowFields.quantity.types.number, 20)
    assert.equal(detail.rowFields.quantity.validCount, 20)
    return true
  })
})

test('failed order recovery retains the direct provider error and the recovery error without source values', async () => {
  const run = fixture({ read: async id => id === 'orders' ? { total: 0, orderList: [], PRIVATE_KEY: 'PRIVATE_VALUE' } : undefined,
    discover: async () => { const error = new Error('CTRIP_DATA_SCHEMA_CHANGED'); error.diagnostics = { private: 'PRIVATE_ERROR' }; throw error } })
  const result = await run.run(), failed = result.datasets.ordersByBooking
  assert.equal(failed.status, 'FAILED'); assert.equal(failed.error, 'CTRIP_DATA_PROVIDER_REJECTED')
  assert.equal(failed.diagnostics.direct.errorCode, 'CTRIP_DATA_PROVIDER_REJECTED')
  assert.equal(failed.diagnostics.direct.checkId, 'SOA_ENVELOPE')
  assert.equal(failed.diagnostics.direct.fields['resStatus.rcode'].types.missing, 1)
  assert.equal(failed.diagnostics.rediscover.errorCode, 'CTRIP_DATA_SCHEMA_CHANGED')
  assert.equal(failed.diagnostics.rediscover.stage, 'REDISCOVER')
  assert.equal(result.datasets.ordersByArrival.error, 'CTRIP_DATA_PROVIDER_REJECTED')
  assert.equal(result.datasets.ordersByArrival.diagnostics.rediscover, undefined)
  assert.equal(run.discoveries(), 1)
  assert.equal(JSON.stringify(result).includes('PRIVATE'), false)
})

test('inventory failure keeps both errors and only a room ordinal after prior room success', async () => {
  const run = fixture({ read: async (id, body) => {
    if (id === 'catalog') {
      const root = catalogRoot(); root.data.push({ ...root.data[0], basicRoomTypeID: 102, roomName: 'PRIVATE_ROOM' }); return root
    }
    if (id === 'inventory' && body.masterBasicRoomID === 102) return { code: 503, data: 'PRIVATE_HTML', PRIVATE_KEY: 'PRIVATE_VALUE' }
  }, discover: async () => { throw new Error('CTRIP_DATA_SCHEMA_CHANGED') } })
  const result = await run.run(), failed = result.datasets.inventory
  assert.equal(failed.status, 'FAILED'); assert.equal(failed.error, 'CTRIP_DATA_PROVIDER_REJECTED')
  assert.equal(failed.diagnostics.roomOrdinal, 2); assert.equal(failed.diagnostics.catalogRoomCount, 2)
  assert.equal(failed.diagnostics.completedRoomCount, 1)
  assert.equal(failed.diagnostics.direct.checkId, 'INVENTORY_ENVELOPE')
  assert.equal(failed.diagnostics.direct.expectedDayCount, 14)
  assert.equal(failed.diagnostics.rediscover.errorCode, 'CTRIP_DATA_SCHEMA_CHANGED')
  assert.equal(failed.diagnostics.rediscover.stage, 'REDISCOVER')
  assert.equal(result.datasets.ordersByBooking.status, 'COMPLETE')
  assert.equal(result.datasets.ordersByArrival.status, 'COMPLETE')
  assert.equal(result.verifiedRecipeCount, 8)
  assert.equal(JSON.stringify(failed).includes('PRIVATE'), false)
})

test('inventory recovery uses the same strict parser, has no diagnostics on success and keeps scope failures fatal', async () => {
  const recovered = fixture({ read: async id => id === 'inventory' ? {} : undefined,
    discover: async () => ({ root: inventoryRoot({ startDate: window.today, endDate: '2026-10-01' }) }) })
  const result = await recovered.run()
  assert.equal(result.datasets.inventory.status, 'COMPLETE')
  assert.equal(result.datasets.inventory.diagnostics, undefined)
  const rejected = fixture({ read: async id => id === 'inventory' ? {} : undefined,
    discover: async () => { throw new Error('CTRIP_DATA_SCOPE_MISMATCH') } })
  await assert.rejects(rejected.run(), /CTRIP_DATA_SCOPE_MISMATCH/)
})

test('failed recovered responses and direct retries retain both contract checks, successful recovery has no diagnostics', async () => {
  for (const observe of [false, true]) {
    let calls = 0
    const run = fixture({ read: async id => id === 'orders' ? soa({ total: 1,
      orderList: [order(0, ++calls === 1 ? { quantity: 'bad' } : { liveDays: 'bad' })] }) : undefined,
    discover: async () => observe ? { root: soa({ total: 1, orderList: [order(0, { liveDays: 'bad' })] }) } : undefined })
    const failed = (await run.run()).datasets.ordersByBooking
    assert.equal(failed.error, 'CTRIP_DATA_SCHEMA_CHANGED')
    assert.equal(failed.diagnostics.direct.checkId, 'QUANTITY')
    assert.equal(failed.diagnostics.direct.rowFields.quantity.types.string, 1)
    assert.equal(failed.diagnostics.direct.rowFields.quantity.validCount, 0)
    assert.equal(failed.diagnostics.rediscover.checkId, 'LIVE_DAYS')
    assert.equal(failed.diagnostics.rediscover.stage, observe ? 'REDISCOVERED_RESPONSE' : 'DIRECT_RETRY')
  }
  const recovered = fixture({ read: async id => id === 'orders' ? {} : undefined,
    discover: async () => ({ root: soa({ total: 0, orderList: [] }) }) })
  const result = await recovered.run()
  assert.equal(result.datasets.ordersByBooking.status, 'COMPLETE')
  assert.equal(result.datasets.ordersByBooking.diagnostics, undefined)
  assert.equal(result.datasets.ordersByBooking.data.effectiveOrders, 0)
})

test('arbitrary thrown errors cannot inject diagnostics or private messages into failed orders', async () => {
  const run = fixture({ read: async id => {
    if (id !== 'orders') return
    const error = new Error('PRIVATE_READ_MESSAGE'); error.diagnostics = { secret: 'PRIVATE_READ_VALUE' }; throw error
  }, discover: async () => { throw new Error('PRIVATE_RECOVERY_MESSAGE') } })
  const failed = (await run.run()).datasets.ordersByBooking
  assert.deepEqual(failed, { status: 'FAILED', error: 'CTRIP_DATA_READ_FAILED', diagnostics: {
    direct: { errorCode: 'CTRIP_DATA_READ_FAILED', checkId: 'DIRECT_READ' },
    rediscover: { stage: 'REDISCOVER', errorCode: 'CTRIP_DATA_READ_FAILED', checkId: 'REDISCOVER' },
  } })
  for (const reason of [null, 'PRIVATE_REJECTION']) {
    const recoverable = fixture({ read: async id => { if (id === 'orders') throw reason },
      discover: async () => ({ root: soa({ total: 0, orderList: [] }) }) })
    assert.equal((await recoverable.run()).datasets.ordersByBooking.status, 'COMPLETE')
  }
})

test('recovery scope, login and cancellation failures remain fatal and HTTP 403 is never an empty order page', async () => {
  for (const code of ['CTRIP_DATA_SCOPE_MISMATCH', 'CTRIP_DATA_LOGIN_REQUIRED', 'CTRIP_DATA_CANCELLED']) {
    const run = fixture({ read: async id => id === 'orders' ? {} : undefined,
      discover: async () => { throw new Error(code) } })
    await assert.rejects(run.run(), new RegExp(code))
  }
  const page = { url: () => 'https://ebooking.ctrip.com/ebkorderv3/domestic',
    evaluate: async (fn, argument) => runInNewContext(`(${fn.toString()})`, {
      fetch: async () => new Response('{"total":0,"orderList":[]}', { status: 403, headers: { 'Content-Type': 'application/json' } }),
      AbortSignal, TextDecoder, Uint8Array,
    })(argument) }
  await assert.rejects(fetchCtripData(page, CTRIP_DATA_RECIPES.orders, {}), /CTRIP_DATA_LOGIN_REQUIRED/)
})

test('SQLite recipes survive recreation, reject foreign stores, changed paths and extra credential fields', async () => {
  const db = new DatabaseSync(':memory:')
  try {
    const store = createCtripDataStore(db)
    const value = { ...CTRIP_DATA_RECIPES.orders, profileId, hotelId, verifiedAt: now().toISOString(), schemaHash: 'b'.repeat(64) }
    await store.saveRecipe(value)
    assert.equal(createCtripDataStore(db).getRecipeCount(profileId, hotelId), 1)
    assert.equal(store.getRecipeCount(profileId, internalId), 0)
    for (const patch of [{ path: '/cancelOrder' }, { cookie: 'SECRET' }, { version: 2 }, { profileId: '../other' }]) {
      await assert.rejects(store.saveRecipe({ ...value, ...patch }))
    }
    await store.saveData(await fixture().run())
    const persisted = db.prepare('SELECT value FROM lab_data_result').get().value
    assert.equal(persisted.includes('PRIVATE'), false); assert.equal(persisted.includes('SECRET'), false)
  } finally { db.close() }
})

test('order builder rejects unknown basis and contains no copied authentication parameters', () => {
  assert.throws(() => ctripOrderQuery('Unknown', window, 0))
  assert.throws(() => ctripOrderQuery('OrderDate', window, -1))
  assert.equal(JSON.stringify(ctripOrderQuery('OrderDate', window, 0)).includes('header'), false)
})
