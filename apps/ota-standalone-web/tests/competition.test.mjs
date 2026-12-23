import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

function load(name, imports = {}) {
  const source = readFileSync(new URL('../src/' + name + '.ts', import.meta.url), 'utf8')
  const exports = {}
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, { exports, require: id => imports[id], URLSearchParams })
  return exports
}
const { reportDates, buildCompetition, gap, sortedPeers, exportTable } = load('domain/competition')
function fixture() {
  const row = (id, amount, quantity, rank, conversion) => ({
    hotelId: id, hotelName: '测试酒店' + id, amount, quantity, amountRank: rank,
    convertionRate: conversion, totalDetailNum: 30, bookOrderNum: 3, commentScore: 4.6,
    qunarDetailVisitors: 0, qunarDetailCR: 0, qunarCommentScore: 4.9,
    qunarDetailVisitorsRank: 1, qunarDetailCRRank: 1, qunarCommentScoreRank: 1,
  })
  return { hotelId: '2', status: 'SUCCESS', businessDate: '2026-12-20',
    rows: [row(1, 200, 1, 3, 0), row(2, 800, 4, 1, 6), row(3, 300, 3, 2, 10)] }
}

test('business day rolls at 08:00 in Beijing including year and leap-day boundaries', () => {
  assert.equal(reportDates(Date.parse('2026-12-31T23:59:59Z')).latest, '2026-12-30')
  assert.equal(reportDates(Date.parse('2027-01-01T00:00:00Z')).latest, '2026-12-31')
  assert.equal(reportDates(Date.parse('2024-03-01T00:00:00Z')).latest, '2024-02-29')
})

test('rejects missing own id, duplicate competitors, failed snapshots and singletons', () => {
  const report = fixture()
  for (const change of [{ hotelId: '9' }, { status: 'PENDING' }, { rows: [report.rows[1]] },
    { rows: [...report.rows, report.rows[0]] }]) {
    assert.equal(buildCompetition({ ...report, ...change }, '本店'), null)
  }
})

test('rank ties, weighted ADR and channel gaps exclude own values without dropping actual zeroes', () => {
  const data = buildCompetition(fixture(), '本店')
  assert.equal(data.own.ranks.adr, 1)
  assert.equal(data.peers[0].ranks.adr, 1)
  assert.equal(data.peers[1].ranks.adr, 3)
  assert.equal(data.average.values.adr, 125)
  assert.equal(data.average.values.amount, 250)
  assert.equal(data.average.values.convertionRate, 5)
  assert.equal(gap(data, 'convertionRate'), 1)
  assert.ok(Math.abs(gap(data, 'adr') - 60) < .001)
  assert.equal(data.own.ranks.qunarDetailVisitors, null)
  assert.equal(data.own.values.qunarDetailCR, null)
  assert.equal(data.own.ranks.qunarCommentScore, 1)
  assert.equal(data.average.values.qunarCommentScore, 4.9)
})

test('when Qunar has traffic, keeps real zeros, and omits uncomputable rates and prices', () => {
  const report = fixture()
  report.rows[0].qunarDetailVisitors = 7
  report.rows[1].qunarDetailCR = null
  report.rows[1].quantity = 0
  report.rows[2].quantity = 0
  const data = buildCompetition(report, '本店')
  assert.equal(data.qunarPending, false)
  assert.equal(data.own.values.qunarDetailVisitors, 0)
  assert.equal(data.own.values.qunarDetailCR, null)
  assert.equal(data.own.ranks.adr, null)
  assert.equal(data.priceCount, 1)
  assert.equal(data.average.values.adr, 200)
  assert.equal(gap(data, 'adr'), null)
  assert.equal(sortedPeers(data.peers, '', 'adr', false)[1].id, '3')
})

test('tab exports include filtered hotels, distinguish channels, preserve unknowns and neutralize formulas', () => {
  const data = buildCompetition(fixture(), '=测试\r\n酒店')
  const rows = sortedPeers(data.peers, '酒店3', 'amount', true)
  assert.equal(rows.length, 1)
  const { tsv, csv } = exportTable('2026-12-20', 'dual', [data.own, ...rows])
  assert.equal(tsv.split('\r\n').length, 3)
  assert.match(csv, /携程详情访客.*去哪儿详情访客/u)
  assert.match(csv, /"'=测试  酒店"/u)
  assert.match(csv, /"—"/u)
  assert.doesNotMatch(csv, /离店销售额|测试酒店1|同行平均/u)
  assert.equal(data.average.values.amount, 250)
})

test('dual detail estimates stay independent from combined orders even when their sum exceeds the reported total', () => {
  const report = fixture()
  Object.assign(report.rows[1], { totalDetailNum: 244, convertionRate: 4.10,
    qunarDetailVisitors: 170, qunarDetailCR: 12.94, bookOrderNum: 33 })
  Object.assign(report.rows[0], { totalDetailNum: 427, convertionRate: 4.92,
    qunarDetailVisitors: 294, qunarDetailCR: 11.56, bookOrderNum: 46 })
  Object.assign(report.rows[2], { totalDetailNum: 217, convertionRate: 0, qunarDetailVisitors: 0 })
  const { own, peers, average } = buildCompetition(report, '本店')
  const estimates = r => [r.values.ctripEstimatedOrders, r.values.qunarEstimatedOrders]
  assert.deepEqual(estimates(own), [10, 22])
  assert.deepEqual(estimates(peers[0]), [21, 34])
  assert.deepEqual(estimates(peers[1]), [0, null])
  assert.deepEqual(estimates(average), [10.5, 34])
  assert.equal(own.values.bookOrderNum, 33)
  assert.equal(peers[0].values.bookOrderNum, 46)
  const { tsv, csv } = exportTable(report.businessDate, 'dual', [own, ...peers])
  const [titles, store] = tsv.split('\r\n').map(line => line.split('\t'))
  assert.equal(store[titles.indexOf('携程详情订单（估）')], '10')
  assert.equal(store[titles.indexOf('去哪儿详情订单（估）')], '22')
  assert.match(csv, /携程详情订单（估）排名.*去哪儿详情订单（估）排名/u)
  assert.doesNotMatch(csv, /预订订单|同程/u)
  for (const tab of ['overall', 'ctrip', 'qunar']) {
    assert.doesNotMatch(exportTable(report.businessDate, tab, [own]).csv, /（估）/u)
  }
})

test('unavailable, inconsistent and ambiguous estimates stay missing, valid zeros and ties rank with the owner', () => {
  const report = fixture()
  for (const [totalDetailNum, convertionRate] of [[null, 0], [0, 0], [20, null], [20, 101],
    [20, -1], [20.5, 0], [3, 10], [25000, 10], [30, 3.333]]) {
    Object.assign(report.rows[1], { totalDetailNum, convertionRate })
    const { own, qunarPending } = buildCompetition(report, '本店')
    assert.equal(qunarPending, true)
    assert.equal(own.values.ctripEstimatedOrders, null)
    assert.equal(own.values.qunarEstimatedOrders, null)
    assert.equal(own.ranks.ctripEstimatedOrders, null)
  }
  Object.assign(report.rows[1], { totalDetailNum: 3, convertionRate: 100 })
  const { own, peers } = buildCompetition(report, '本店')
  assert.equal(own.ranks.ctripEstimatedOrders, 1)
  assert.equal(peers[1].ranks.ctripEstimatedOrders, 1)
  assert.equal(peers[0].ranks.ctripEstimatedOrders, 3)
  assert.equal(sortedPeers(peers, '', 'ctripEstimatedOrders', true)[0].id, '3')
  assert.equal(sortedPeers(peers, '', 'ctripEstimatedOrders', false)[0].id, '1')
})

test('report GET is tenant/hotel scoped and a response from another day is never accepted', async () => {
  const context = { tenantId: 'tt', hotelId: 'hh' }
  const gate = new AbortController()
  const { loadCompetition } = load('api/competition', { './business': {
    scopedPath: (scope, suffix) => {
      assert.equal(scope, context)
      assert.equal(suffix, '/ctrip-competition')
      return '/tenant/hotel' + suffix
    },
    authenticatedRequest: (path, init) => {
      assert.match(path, /^\/tenant\/hotel\/ctrip-competition\?date=2026-12-2[01]$/)
      assert.equal(init.signal, gate.signal)
      assert.equal(init.cache, 'no-store')
      return fixture()
    },
  } })
  const valid = await loadCompetition(context, '2026-12-20', gate.signal)
  assert.equal(valid.rows.length, 3)
  await assert.rejects(loadCompetition(context, '2026-12-21', gate.signal), /营业日/)
})
