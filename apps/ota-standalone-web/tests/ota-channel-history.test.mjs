import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createChannelHistory } from '../../../tools/uat/ota-channel-history.mjs'
import { channelCoverage, jointMetricSlot, metricFreshness, projectChannelMetrics } from '../../../tools/uat/ota-channel-metrics.mjs'
import { createCloudBrowserManager } from '../../../tools/uat/ota-cloud-browser.mjs'
import { projectMeituanLiveComparisonCards } from '../../../tools/labs/ota-browser/meituan-forecast-source.mjs'
import { CLOUD_PILOTS, cloudProfileId, validateCloudEnvelope } from '../../../tools/uat/ota-cloud-browser-policy.mjs'

const ctrip = CLOUD_PILOTS.find(p => p.platformCode === 'CTRIP')
const meituan = CLOUD_PILOTS.find(p => p.platformCode === 'MEITUAN')
const actorId = '90000000-0000-4000-8000-000000000001'
const binding = scope => ({ state: 'READY', propertyName: scope.propertyName, ...(scope === ctrip
  ? { hotelId: '7890123' } : { poiId: scope.poiId, partnerId: scope.partnerId }) })
const clock = Date.parse('2026-12-14T20:52:00+08:00')
const today = '2026-12-14', yesterday = '2026-12-13'
const iso = at => new Date(at).toISOString()
const rootFor = t => {
  const dir = mkdtempSync(join(tmpdir(), 'ota-metrics-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const report = (at = clock, daily = true) => {
  const observedAt = iso(at)
  return { version: 1, hotelId: binding(ctrip).hotelId, profileId: cloudProfileId(ctrip),
    startedAt: observedAt, completedAt: observedAt, window: { today }, status: 'COMPLETE',
    datasets: { traffic: { status: 'COMPLETE', data: { platform: 'Ctrip',
      live: { scope: 'TODAY_LIVE', date: today, observedAt, visitors: 230, competitorVisitors: 178, rank: 6,
        detailConversion: { date: today, observedAt, value: 3.91, peer: 4.67, rank: 16, sourceUpdatedAt: iso(at - 120000) } },
      competitionStatus: { detailConversion: 'COMPLETE', yesterdayExposure: daily ? 'COMPLETE' : 'NOT_REQUESTED' },
      ...(daily ? { yesterdayExposure: { date: yesterday, observedAt, value: 1366, rank: 9, peer: 906,
        conversionPercent: 15.30, peerConversionPercent: 15.67, conversionRank: 13 } } : {}),
    } } } }
}
const mtReport = () => {
  const stamp = iso(clock - 120_000)
  const card = (id, value, rank, average) => ({ id, value, rank: { position: rank, peers: 21 },
    peerSourceUpdatedAt: stamp, comparisons: [{ label: '同行均值', values: [average] }] })
  return { datasets: { TODAY: { provider: 'MEITUAN', publicationStatus: 'VERIFIED_LIVE', scope: binding(meituan),
    period: 'TODAY', businessDate: today, observedAt: iso(clock), sourceUpdatedAt: stamp,
    cards: [card('EXPOSURE_UV', 1681, 13, '2279.05'), card('BROWSE_UV', 186, 13, '243.95'),
      card('PAID_ORDER_COUNT', 17, 10, '17.14')],
    rates: [{ ...card('PAY_ORDER_CNT_UV', 9.14, 4, '7.00'), source: 'PLATFORM', suffix: '%' },
      { ...card('EXPOSURE_TO_BROWSE', 11.06, 6, '12.2'), source: 'CALCULATED', suffix: '%' }] } } }
}
const project = (scope, result) => projectChannelMetrics(scope, binding(scope), result, cloudProfileId(scope), clock)
const item = (rows, id) => rows.find(m => m.id === id)

test('009 stores the platform payment rate separately from counts and never estimates a rank', () => {
  const result = mtReport(), rows = project(meituan, result)
  assert.deepEqual(rows.map(m => [m.value, m.peer, m.rank, m.rankTotal]), [
    [1681, 2279.05, 13, 21], [186, 243.95, 13, 21], [17, 17.14, 10, 21],
    [9.14, 7, 4, 21], [11.06, null, null, null],
  ])
  const full = channelCoverage('MEITUAN', rows)
  assert.equal(full.expected, 13)
  assert.equal(full.success, 13)
  assert.equal(channelCoverage('MEITUAN', rows, { enabled: false }).expected, 0)
  const data = result.datasets.TODAY
  data.cards[0].peerSourceUpdatedAt = iso(clock - 180000)
  const mismatch = channelCoverage('MEITUAN', project(meituan, result))
  assert.equal(mismatch.expected, 13)
  assert.equal(mismatch.success, 11)
  data.cards[0].peerSourceUpdatedAt = data.sourceUpdatedAt
  data.cards[0].comparisons = [{ label: '同行均值', values: ['—'] }]
  const confirmedGap = channelCoverage('MEITUAN', project(meituan, result), { result })
  assert.equal(confirmedGap.expected, 12)
  assert.equal(confirmedGap.success, 12)
  data.rates[1].value = 99.89
  assert.equal(item(project(meituan, result), 'EXPOSURE_TO_BROWSE'), undefined)
  data.cards[1].value = 0
  assert.equal(item(project(meituan, result), 'PAY_ORDER_CNT_UV'), undefined)
  data.scope.poiId = '999'
  assert.deepEqual(project(meituan, result), [])
})

test('002 separates dates and source clocks, refuses stale payloads, missing values do not become zero', () => {
  const result = report(), values = project(ctrip, result)
  assert.deepEqual(values.map(m => [m.businessDate, m.rank, m.rankTotal, metricFreshness(m, clock)]), [
    [today, 6, null, 'COLLECTION_TIME_ONLY'], [today, 16, null, 'FRESH'],
    [yesterday, 9, null, 'HISTORICAL'], [yesterday, 13, null, 'HISTORICAL']])
  const conversion = values[1]
  for (const [minutes, status] of [[28, 'FRESH'], [29, 'DELAYED'], [58, 'DELAYED'], [59, 'STALE']]) {
    assert.equal(metricFreshness(conversion, clock + minutes * 60000), status)
  }
  const data = result.datasets.traffic.data
  data.live.visitors = 0
  data.competitionStatus = { detailConversion: 'READ_FAILED', yesterdayExposure: 'READ_FAILED' }
  const rows = project(ctrip, result)
  assert.deepEqual(rows.map(m => m.value), [0])
  assert.equal(channelCoverage('CTRIP', rows, { result }).expected, 6)
  data.competitionStatus.detailConversion = 'NOT_PROVIDED'
  assert.equal(channelCoverage('CTRIP', rows, { result }).expected, 3)
  for (const change of [{ profileId: 'wrong' }, { hotelId: 'wrong' }, { window: { today: yesterday } }]) {
    assert.deepEqual(project(ctrip, { ...result, ...change }), [])
  }
  data.live.observedAt = '2026-12-13T23:59:59+08:00'
  assert.deepEqual(project(ctrip, result), [])
})

test('002 daily rank keeps legacy gaps, distinguishes explicit dashes and archives conversion-only revisions', t => {
  const root = rootFor(t), history = createChannelHistory(root)
  const write = (minute, patch) => {
    const now = clock + minute * 60000, result = report(now)
    const data = result.datasets.traffic.data.yesterdayExposure
    delete data.conversionRank
    Object.assign(data, patch)
    history.record({ scope: ctrip, binding: binding(ctrip), result, now })
  }
  // The v1 record for a platform dash has the same representation as
  // pre-support archives: a null rank and a NOT_PROVIDED coverage field.
  write(0, { conversionRankUnavailable: true })
  write(1, {})
  write(2, { conversionRank: 16 })
  write(3, { conversionRank: 16 })
  write(4, { conversionRank: 12 })
  write(5, { conversionRank: 12, conversionRankUnavailable: true })
  const rows = createChannelHistory(root).view(ctrip, yesterday, clock + 5 * 60000).daily
  const conversion = row => item(row.metrics, 'APP_EXPOSURE_CONVERSION')
  const status = row => row.coverage.fields.find(f => f.id === 'APP_EXPOSURE_CONVERSION' && f.field === 'rank').status
  assert.deepEqual(rows.map(row => [conversion(row).rank, status(row), row.coverage.success, row.coverage.expected]), [
    [null, 'NOT_PROVIDED', 5, 5], [null, 'READ_FAILED', 5, 6],
    [16, 'SUCCESS', 6, 6], [12, 'SUCCESS', 6, 6], [null, 'NOT_PROVIDED', 5, 5],
  ])
  assert.ok(rows.every(row => item(row.metrics, 'APP_LIST_EXPOSURE').rank === 9 && conversion(row).rankTotal === null))
  const result = report()
  Object.assign(result.datasets.traffic.data.yesterdayExposure, { conversionRank: 0, peerConversionUnavailable: true })
  const invalid = item(project(ctrip, result), 'APP_EXPOSURE_CONVERSION')
  assert.deepEqual([invalid.rank, invalid.peer], [null, null])
  result.datasets.traffic.data.yesterdayExposure.conversionUnavailable = true
  assert.equal(item(project(ctrip, result), 'APP_EXPOSURE_CONVERSION'), undefined)
})

test('historical summaries survive restart, reject mixed profiles and omit unrelated fields', t => {
  const root = rootFor(t), archive = createChannelHistory(root)
  const result = report()
  result.datasets.traffic.data.live.private = 'sensitive-example'
  const write = (value, now) => archive.record({ scope: ctrip, binding: binding(ctrip), result: value, now })
  write(result, clock)
  write(result, clock)
  write(report(clock + 60000), clock + 60000)
  write(null, clock + 120000)
  write(report(clock + 180000, false), clock + 180000)
  const restarted = createChannelHistory(root)
  const live = restarted.view(ctrip, today, clock + 180000).live
  assert.equal(live.length, 4)
  assert.equal(live[2].coverage.success, 0)
  assert.equal(live[2].coverage.expected, 6)
  assert.deepEqual(live[2].metrics, [])
  const prior = restarted.view(ctrip, yesterday, clock + 180000)
  assert.equal(prior.daily.length, 2)
  assert.deepEqual(prior.live, [])
  assert.equal(prior.daily[0].metrics[0].value, 1366)
  assert.equal(prior.daily[1].coverage.success, 0)
  assert.deepEqual(restarted.view(meituan, today, clock).live, [])
  assert.throws(() => restarted.view(ctrip, '../', clock))
  const dir = join(root, 'channel-history', cloudProfileId(ctrip))
  const file = join(dir, today + '.live.json')
  const contents = readFileSync(file, 'utf8')
  assert.doesNotMatch(contents, /sensitive-example|7890123|propertyName/)
  const disk = JSON.parse(contents)
  disk.snapshots[0].extra = 'sensitive-example'
  disk.snapshots[0].metrics[0].private = 'sensitive-example'
  writeFileSync(file, JSON.stringify(disk))
  assert.doesNotMatch(JSON.stringify(restarted.view(ctrip, today, clock)), /sensitive-example/)
  disk.profileId = cloudProfileId(meituan)
  writeFileSync(file, JSON.stringify(disk))
  assert.throws(() => restarted.view(ctrip, today, clock), /METRIC_HISTORY_INVALID/)
  restarted.prune(ctrip, clock + 365 * 86400000)
  assert.deepEqual(readdirSync(dir), [yesterday + '.daily.json'])
  restarted.prune(ctrip, Date.parse('2031-12-14T12:00:00+08:00'))
  assert.deepEqual(readdirSync(dir), [])
})

const envelope = (scope, action, extra = {}) => ({ tenantId: scope.tenantId, hotelId: scope.hotelId,
  platformCode: scope.platformCode, actorId, action, ...extra })
test('history command permits one valid date and no session control or platform override', () => {
  const query = envelope(ctrip, 'metric-history', { businessDate: today })
  assert.equal(validateCloudEnvelope(query).businessDate, today)
  for (const change of [{ sessionId: actorId }, { businessDate: '2026-02-29' }, { path: 'any' }, { action: 'status' }]) {
    assert.throws(() => validateCloudEnvelope({ ...query, ...change }), /REQUEST_INVALID/)
  }
})

test('eight opt-in slots follow Beijing time with a bounded stagger and closing time', () => {
  const id = cloudProfileId(ctrip)
  const slot = hour => jointMetricSlot(Date.parse(today + 'T' + hour + ':00+08:00'), id)
  assert.equal(slot('08:39'), null)
  assert.equal(slot('09:26'), null)
  assert.equal(slot('22:39'), null)
  assert.equal(slot('23:25').onTime, false)
  assert.equal(slot('23:26'), null)
  for (const h of ['08','10','12','14','16','18','20','22']) {
    assert.deepEqual(slot(h + ':45'), { key: today + 'T' + String(+h + 1).padStart(2, '0'), onTime: true })
  }
})

function fixture(t, scope, overrides = {}) {
  const root = rootFor(t)
  let now = clock
  const options = { root, now: () => now, automaticCollection: true, jointProfiles: new Set([cloudProfileId(scope)]),
    launch: async () => ({ page: {}, context: { on() {}, async close() {} } }),
    inspect: async () => binding(scope), ...overrides }
  const manager = createCloudBrowserManager(options)
  const execute = (action, extra) => manager.execute(envelope(scope, action, extra))
  t.after(() => manager.closeAll())
  return { execute, manager, options, set: value => { now = value }, history: () =>
    execute('metric-history', { businessDate: today }), bind: async () => {
      const { sessionId } = await execute('open')
      await execute('inspect', { sessionId })
      await execute('close', { sessionId })
    } }
}

test('joint pilot queries live traffic only, retries once and persists attempts without touching full reports', async t => {
  let reads = 0
  const f = fixture(t, ctrip, { collect: async ({ liveOnly, includeYesterdayExposure }) => {
    assert.equal(liveOnly, true)
    assert.equal(includeYesterdayExposure, false)
    if (++reads === 1) throw new Error('CTRIP_DATA_READ_FAILED')
    return report(clock + 60_000, false)
  } })
  assert.equal(await f.manager.autoTick(), false)
  await f.bind()
  assert.equal(await f.manager.autoTick(), false)
  assert.equal((await f.execute('status')).lastMetricAttempt.status, 'RETRY')
  assert.equal(await f.manager.autoTick(), false)
  f.set(clock + 60000)
  assert.equal(await f.manager.autoTick(), true)
  const summary = await f.execute('status')
  assert.equal(summary.lastMetricAttempt.attempt, 2)
  assert.equal(summary.lastMetricAttempt.status, 'SUCCESS')
  assert.equal(summary.latest, null)
  assert.equal(summary.lastAutomaticAttempt, null)
  const history = await f.history()
  assert.equal(history.live.length, 2)
  assert.equal(history.live[0].coverage.success, 0)
  assert.equal(history.live[1].metrics[1].rank, 16)
  assert.equal(history.live[1].slotKey, today + 'T21')
  assert.deepEqual((await f.execute('metric-history', { businessDate: yesterday })).daily, [])
  await f.manager.closeAll()
  const restarted = createCloudBrowserManager(f.options)
  try {
    f.set(clock + 120_000)
    assert.equal(await restarted.autoTick(), false)
    assert.equal(reads, 2)
  } finally { await restarted.closeAll() }
})

test('disabled profiles and changed stores cannot launch additional reads or produce successful metrics', async t => {
  const off = fixture(t, ctrip, { jointProfiles: new Set() })
  await off.bind()
  assert.equal(await off.manager.autoTick(), false)
  assert.deepEqual((await off.history()).live, [])
  let valid = true, reads = 0
  const changed = fixture(t, ctrip, { inspect: async () => valid ? binding(ctrip)
    : { ...binding(ctrip), hotelId: '7654321' }, collect: async () => { reads++ } })
  await changed.bind()
  valid = false
  assert.equal(await changed.manager.autoTick(), false)
  assert.equal((await changed.execute('status')).lastMetricAttempt.status, 'FAILED')
  changed.set(clock + 120_000)
  assert.equal(await changed.manager.autoTick(), false)
  assert.equal(reads, 0)
  assert.equal((await changed.history()).live[0].metrics.length, 0)
})

test('a pending full startup round is not lost when the joint live pilot runs first, daily gaps can recover', async t => {
  const calls = []
  let at = Date.parse('2026-12-14T09:16:00+08:00')
  const f = fixture(t, ctrip, { collect: async ({ liveOnly = false, includeYesterdayExposure }) => {
    calls.push([liveOnly, includeYesterdayExposure])
    const result = report(at, includeYesterdayExposure)
    if (!liveOnly) {
      for (const name of ['inventory', 'reviews', 'ordersByBooking', 'ordersByArrival']) result.datasets[name] = { status: 'COMPLETE' }
      if (calls.length === 2) delete result.datasets.traffic.data.yesterdayExposure.conversionRank
    }
    return result
  } })
  f.set(at)
  await f.bind()
  assert.equal(await f.manager.autoTick({ startup: true }), true)
  assert.deepEqual(calls, [[true, false], [false, true]])
  for (const hour of [10, 12]) {
    at = Date.parse(today + 'T' + hour + ':26:00+08:00')
    f.set(at)
    assert.equal(await f.manager.autoTick(), true)
  }
  assert.deepEqual(calls.slice(2), [[false, true], [false, false]])
  const last = await f.execute('status')
  assert.equal(last.latest.datasets.traffic.data.yesterdayExposure.rank, 9)
  assert.equal(last.latest.datasets.traffic.data.yesterdayExposure.conversionRank, 13)
  const prior = await f.execute('metric-history', { businessDate: yesterday })
  assert.equal(prior.daily.length, 2)
  assert.deepEqual(prior.daily.map(row => row.coverage.success), [5, 6])
  assert.equal(prior.daily[1].collectedAt, last.latest.datasets.traffic.data.yesterdayExposure.observedAt)
})

test('unselected Ctrip competition reports stay disabled and do not lower the visitor success rate', t => {
  const history = createChannelHistory(rootFor(t))
  history.record({ scope: ctrip, binding: binding(ctrip), result: report(), now: clock, competitionEnabled: false })
  const row = history.view(ctrip, today, clock).live[0]
  assert.equal(row.coverage.success, 3)
  assert.equal(row.coverage.expected, 3)
  assert.equal(row.coverage.fields.filter(field => field.status === 'DISABLED').length, 3)
  assert.deepEqual(history.view(ctrip, yesterday, clock).daily, [])
})

test('a failed archive leaves the verified full report intact and reports a storage warning', async t => {
  let attempts = 0
  const f = fixture(t, ctrip, { jointProfiles: new Set(), history: {
    record: () => { attempts++; throw new Error('disk unavailable') } },
  collect: async () => {
    const result = report(clock - 26 * 60000)
    for (const name of ['inventory', 'reviews', 'ordersByBooking', 'ordersByArrival']) result.datasets[name] = { status: 'COMPLETE' }
    return result
  } })
  await f.bind()
  f.set(clock - 26 * 60000)
  assert.equal(await f.manager.autoTick(), true)
  assert.equal(attempts, 1)
  const view = await f.execute('status')
  assert.equal(view.metricHistoryError, true)
  assert.equal(view.latest.datasets.traffic.data.live.visitors, 230)
})

test('Meituan live-only slot retains count data on missing comparisons and caps retries', async t => {
  let reads = 0
  const f = fixture(t, meituan, { readForecast: async ({ includeBooking, includeComparisons }) => {
    assert.equal(includeBooking, false)
    assert.equal(includeComparisons, true)
    const observedAt = iso(clock + 60000 * reads++)
    return { live: { period: 'LIVE', businessDate: today, observedAt, sourceUpdatedAt: observedAt,
      exposure: 1681, browse: 186, paid: 17 } }
  }, collect: async () => assert.fail('live collection must not read history') })
  await f.bind()
  assert.equal(await f.manager.autoTick(), true)
  f.set(clock + 60000)
  assert.equal(await f.manager.autoTick(), true)
  f.set(clock + 120000)
  assert.equal(await f.manager.autoTick(), false)
  assert.equal(reads, 2)
  const state = await f.execute('status')
  assert.equal(state.lastMetricAttempt.status, 'PARTIAL')
  assert.equal(state.lastMetricAttempt.coverage.success, 4)
  assert.deepEqual((await f.history()).live[1].metrics.map(m => m.value), [1681, 186, 17, 11.06])
})

test('numeric zero plus explicit unpublished Meituan cards keeps only verified peer benchmarks, including after restart', async t => {
  const cards = [
    ['EXPOSURE_UV','曝光人数','290','次','14/21','425.29'],
    ['INTENTION_UV','浏览人数','34','人','16/21','59.1'],
    ['PAY_ORDER_CNT','支付订单数','-','单','-','3.33'],
    ['PAY_ORDER_CNT_UV','支付转化率','-','%','-','5.00'],
  ].map(([id,title,value,suffix,rank,mean]) => ({id,title,value,suffix,unit:value==='-'?'-':'',extAttrs:[
    {key:'TEXT',name:'同行排名',values:[rank]},{key:'TEXT',name:'同行均值',values:[mean]},
  ]}))
  const observedAt=iso(clock)
  const parsed = () => projectMeituanLiveComparisonCards({ status:0, data:{
    rtDataUpdateTime:'数据更新时间：2026/12/14 20:52', cards,
  }}, observedAt)
  const live={ period:'LIVE',businessDate:today,observedAt,sourceUpdatedAt:observedAt,exposure:290,browse:34,paid:0 }
  const f=fixture(t,meituan,{readForecast:async()=>({live,comparisons:parsed()})})
  await f.bind()
  assert.equal(await f.manager.autoTick(),true)
  const summary=await f.execute('status')
  assert.equal(summary.lastMetricAttempt.status,'SUCCESS')
  const saved=createChannelHistory(f.options.root)
  const snapshot=(await f.history()).live[0]
  assert.equal(snapshot.coverage.success,10)
  assert.equal(snapshot.coverage.expected,10)
  const paid=item(snapshot.metrics,'PAID_ORDER_COUNT'), rate=item(snapshot.metrics,'PAY_ORDER_CNT_UV')
  assert.deepEqual([paid.value,paid.rank,paid.peer,rate.value,rate.rank,rate.peer],[0,null,3.33,null,null,5])
  assert.deepEqual(snapshot.coverage.fields.filter(x=>x.id===rate.id).map(x=>x.status),['NOT_PROVIDED','SUCCESS','NOT_PROVIDED'])
  assert.deepEqual(saved.view(meituan,today,clock).live[0],snapshot)
  const later = iso(clock + 12345)
  const offset = fixture(t,meituan,{readForecast:async()=>({
    live:{...live,sourceUpdatedAt:later,observedAt:later},comparisons:{...parsed(),observedAt:later}
  })})
  offset.set(clock + 12345)
  await offset.bind()
  await offset.manager.autoTick()
  const second=(await offset.history()).live[0]
  assert.equal(item(second.metrics,'PAY_ORDER_CNT_UV').sourceUpdatedAt,observedAt)
  assert.equal(second.coverage.success,10)
  cards[2].extAttrs.push({key:'COMPARE',name:'同行均值',values:['99']})
  const duplicate = fixture(t,meituan,{readForecast:async()=>({live,comparisons:parsed()})})
  await duplicate.bind()
  await duplicate.manager.autoTick()
  assert.equal(item((await duplicate.history()).live[0].metrics,'PAID_ORDER_COUNT').peer,null)
  cards[2].extAttrs.pop()
  for (const invalid of [null, '', 'invalid', '-1', '0.00']) {
    cards[3].value=invalid
    assert.equal(parsed().unpublishedPayment,undefined)
  }
  cards[3].value='-'
  for (const patch of [{paid:1},{browse:31},{exposure:267},{sourceUpdatedAt:iso(clock-60_000)}]) {
    const g=fixture(t,meituan,{readForecast:async()=>({live:{...live,...patch},comparisons:parsed()})})
    await g.bind()
    await g.manager.autoTick()
    const snap=(await g.history()).live[0]
    assert.equal(snap.metrics.find(m=>m.id==='PAY_ORDER_CNT_UV'),undefined)
    assert.equal(item(snap.metrics,'PAID_ORDER_COUNT').peer,null)
    assert.equal(snap.coverage.fields.find(x=>x.id==='PAY_ORDER_CNT_UV').status,'READ_FAILED')
  }
})
