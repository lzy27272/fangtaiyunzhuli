import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { runInNewContext } from 'node:vm'
import { collectCtripCompetition, normalizeCtripCircleRows } from './ctrip-competition.mjs'

const hotelId = '1234', businessDate = '2026-04-08'
const origin = 'https://ebooking.ctrip.com'
const sample = () => [
  { hotelId: 1234, hotelName: '我的酒店', amount: 345.01, amountRank: 2, quantity: 2, quantityRank: 1,
    bookOrderNum: 3, bookOrderNumRank: 1, totalDetailNum: 15, totalDetailNumRank: 1,
    convertionRate: 7.25, convertionRateRank: 1, commentScore: 4.8, commentScoreRank: 1,
    qunarCommentScore: 4.9, qunarCommentScoreRank: 1, qunarDetailVisitors: 0, qunarDetailVisitorsRank: 1,
    qunarDetailCR: 0, qunarDetailCRRank: 1, ignored: 'private' },
  { hotelId: 2345, hotelName: '同行酒店', amount: 400, amountRank: 1, quantity: 2, bookOrderNum: 2, commentScore: null },
]

// No external requests. Run both browser-side callbacks in an isolated context.
function fixture() {
  const page = new EventEmitter()
  const fixture = {
    market: { rcode: 0, data: { amount: 345.01, bookAmount: 90, quantity: 2, stayInQuantity: 13, bookOrderNum: 3, competitorNumber: 2 } },
    marketQuery: 'startDate=2026-04-08&unused=private',
    flowQuery: JSON.stringify({ startDate: businessDate, endDate: businessDate, unused: 'private' }),
    flow: [{ hotelId: 1234, date: businessDate }, { hotelId: -1, date: businessDate }],
    text: '昨日数据 2026/4/8 的数据',
    report: { rcode: 0, totalRecords: 0, totalPage: 0, data: sample() },
    scopeCount: 0, queryCount: 0, href: origin + '/home/mainland',
  }
  page.url = () => fixture.href
  page.goto = async url => {
    fixture.href = url
    for (const [endpoint, body, query] of [
      ['/datacenter/api/dataCenter/sale/fetchMarketOverViewV2', fixture.market, fixture.marketQuery],
      ['/datacenter/api/inland/marketanalysis/flowanalysis/queryFlowTransforNewV1', fixture.flow, fixture.flowQuery],
    ]) {
      const request = { method: () => 'POST', url: () => origin + endpoint, postData: () => query }
      page.emit('request', request)
      page.emit('response', { request: () => request, status: () => 200,
        headers: () => ({ 'content-type': 'application/json' }), body: async () => Buffer.from(JSON.stringify(body)) })
    }
  }
  page.locator = () => ({ first: () => ({ waitFor: async () => {} }) })
  page.evaluate = (fn, args) => runInNewContext('(' + fn.toString() + ')(args)', {
    args, document: { body: { innerText: fixture.text } }, URLSearchParams, AbortSignal, TextDecoder,
    fetch: async (path, options) => {
      fixture.queryCount++
      fixture.path = path
      fixture.options = options
      return fixture.response ?? Response.json(fixture.report)
    },
  })
  const assertScope = async current => {
    assert.equal(current, page)
    fixture.scopeCount++
    if (fixture.changedStore && fixture.queryCount) throw new Error('OTA_CLOUD_STORE_CHANGED')
  }
  fixture.collect = (overrides = {}) => collectCtripCompetition({ page, businessDate, hotelId, assertScope, ...overrides })
  fixture.page = page
  return fixture
}

test('same-origin form and matching sales total, departure nights, booked orders and D-1 date', async () => {
  const f = fixture()
  const result = await f.collect()
  assert.equal(f.path, '/datacenter/api/dataCenter/report/getDayReportCompeteHotelReport')
  assert.equal(f.options.method, 'POST')
  assert.equal(f.options.body, 'nodeId=24588&startDate=2026-04-08&endDate=2026-04-08')
  assert.equal(f.options.credentials, 'same-origin')
  assert.equal(f.options.mode, 'same-origin')
  assert.equal(f.options.redirect, 'manual')
  assert.deepEqual({ ...f.options.headers }, { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    'x-ctx-currency': 'CNY', 'x-ctx-locale': 'zh-CN' })
  assert.equal(f.queryCount, 1)
  assert.equal(f.scopeCount, 4)
  assert.equal(f.page.listenerCount('response'), 0)
  assert.equal(f.page.listenerCount('request'), 0)
  assert.equal(result.businessDate, businessDate)
  assert.equal(result.hotelId, hotelId)
  assert.equal(result.rows.length, 2)
  assert.ok(result.rows.every(row => Object.keys(row).length === 20))
  assert.equal(result.rows[0].qunarDetailCR, 0)
  assert.equal(result.rows[0].convertionRate, 7.25)
  assert.equal(result.rows[1].totalDetailNum, null)
  assert.equal(result.rows[1].commentScore, null)
  assert.equal(JSON.stringify(result).includes('private'), false)
  assert.deepEqual(normalizeCtripCircleRows(result.rows, Number(hotelId)), result.rows)
})

test('both automatic requests must independently select the target day before the daily POST', async () => {
  const reversed = fixture()
  reversed.marketQuery = JSON.stringify({ startDate: businessDate })
  reversed.flowQuery = 'startDate=2026-04-08&endDate=2026-04-08'
  await reversed.collect()
  for (const key of ['marketQuery', 'flowQuery']) {
    for (const query of ['startDate=2026-04-09', 'startDate=2026-04-08&endDate=2026-04-09',
      'startDate=2026-04-07&startDate=2026-04-08', null, 'endDate=2026-04-08', '{broken',
      JSON.stringify({ startDate: '2026-04-07' }), JSON.stringify({ startDate: businessDate, endDate: '2026-04-07' })]) {
      const f = fixture()
      f[key] = query
      await assert.rejects(f.collect(), { code: 'CTRIP_DATA_NOT_READY' })
      assert.equal(f.queryCount, 0)
    }
  }
})

test('an empty Ctrip traffic feed must retry, individual zero counts and empty Qunar traffic remain valid', async () => {
  for (const values of [[0, 0], [null, undefined], [0, null]]) {
    const f = fixture()
    f.report.data.forEach((row, i) => { row.totalDetailNum = values[i]; row.qunarDetailVisitors = 10 })
    await assert.rejects(f.collect(), { code: 'CTRIP_DATA_NOT_READY' })
  }
  const f = fixture()
  f.report.data[0].totalDetailNum = 0
  f.report.data[1].totalDetailNum = 1
  assert.equal((await f.collect()).rows[0].totalDetailNum, 0)
})

test('page or same-hotel flow may provide the date, never a conflicting date, incomplete circle or stale result', async () => {
  const flowOnly = fixture(), pageOnly = fixture()
  flowOnly.text = '昨日数据'
  pageOnly.flow = []
  await flowOnly.collect()
  await pageOnly.collect()
  for (const edit of [
    f => { f.flow[0].date = '2026-04-07' },
    f => { f.text = '2026-04-07的数据' },
    f => { f.flow = []; f.text = '昨日数据' },
    f => { f.market.data.isNotReady = true },
    f => { f.market.data.competitorNumber = 3 },
    f => { f.report.data = [] },
    f => { f.report.totalPage = 2 },
    f => { f.report.data[0].amount = 345 },
    f => { f.report.data[0].quantity = 13 },
    f => { f.report.data[0].bookOrderNum = 4 },
  ]) {
    const f = fixture()
    edit(f)
    await assert.rejects(f.collect(), /CTRIP_DATA_(NOT_READY|DATE_MISMATCH|SCHEMA_CHANGED)/)
    assert.equal(f.page.listenerCount('response'), 0)
    assert.equal(f.page.listenerCount('request'), 0)
  }
})

test('reject identity drift before and after collection, invalid parameters and malformed rows', async () => {
  const f = fixture()
  await assert.rejects(f.collect({ hotelId: 2345 }), /SCOPE_MISMATCH/)
  await assert.rejects(f.collect({ businessDate: '2026-02-30' }))
  await assert.rejects(f.collect({ businessDate: '2026-04-08&nodeId=999' }))
  assert.equal(f.queryCount, 0)
  f.changedStore = true
  await assert.rejects(f.collect(), { code: 'OTA_CLOUD_STORE_CHANGED' })
  assert.equal(f.queryCount, 1)
  for (const edit of [
    { hotelId: 1234 }, { hotelName: '我的酒店' }, { quantity: 0.5 }, { amount: '12' }, { amountRank: 4 },
    { convertionRate: 110 }, { qunarCommentScore: 6 }, { qunarDetailVisitors: -1 },
  ]) {
    const rows = sample()
    Object.assign(rows[1], edit)
    assert.throws(() => normalizeCtripCircleRows(rows, hotelId))
  }
})

test('provider failures and login redirects expose only safe codes', async () => {
  for (const [response, code] of [
    [{ type: 'opaqueredirect' }, 'CTRIP_DATA_LOGIN_REQUIRED'],
    [new Response('private', { status: 401 }), 'CTRIP_DATA_LOGIN_REQUIRED'],
    [new Response('<html>private</html>'), 'CTRIP_DATA_PROVIDER_REJECTED'],
    [Response.json({ rcode: -1, msg: 'private' }), 'CTRIP_DATA_PROVIDER_REJECTED'],
    [Response.json({ value: 'x'.repeat(1024 * 1024) }), 'CTRIP_DATA_RESPONSE_TOO_LARGE'],
    [new Response('private', { headers: { 'content-type': 'application/json' } }), 'CTRIP_DATA_READ_FAILED'],
  ]) {
    const f = fixture()
    f.response = response
    await assert.rejects(f.collect(), { message: code, code })
  }
})
