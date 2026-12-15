import test from 'node:test'
import assert from 'node:assert/strict'
import { ctripDataWindow, normalizeCtripLiveTraffic } from '../../../tools/labs/ota-browser/ctrip-data-contract.mjs'
import { collectCtripData } from '../../../tools/labs/ota-browser/ctrip-data-engine.mjs'
import { normalizeCtripCompetition } from '../../../tools/labs/ota-browser/ctrip-competition.mjs'

const observed = new Date('2026-12-14T12:52:00Z')
const now = () => observed
const hotelId = '1234567', window = ctripDataWindow(observed)
const detail = { title: '经营对比', hotelId, period: '实时', dates: [window.today], rows: [
  { label: 'APP访客', own: '230', peer: '178', rank: '6' },
  { label: 'APP详情页转化率', own: '3.91%', peer: '4.67%', rank: '第16名' },
] }
const daily = { title: 'APP流量转化对比', hotelId, period: '昨日', dates: [window.endDate], rows: [
  { label: '列表曝光人数', own: '1,366人', peer: '906人', rank: '第6名' },
  { label: '曝光转化率', own: '15.30%', peer: '15.67%', rank: '第13名' },
  { label: '下单转化率', own: '7.66%', peer: '2.31%', rank: '第4名' },
] }
const project = (report, metric = 'detailConversion') => normalizeCtripCompetition(report, { metric, hotelId, window, observed })
const visitor = { visitorTotal: 230, competitorAvgNumber: 178, visitorRank: 6, lastVisitorTotal: 201 }
const collect = (options = {}) => collectCtripData({
  page: {}, hotelId, now, profileId: 'test', liveOnly: true,
  assertScope: async () => {}, discover: async () => {},
  read: async (_, recipe) => {
    assert.equal(recipe.id, 'liveTraffic')
    return visitor
  },
  readCompetition: async ({ metric }) => metric === 'yesterdayExposure' ? daily : detail,
  ...options,
})

test('Ctrip APP conversion, visitor rank and yesterday exposure remain separate even when two ranks coincide', async () => {
  const result = await collect()
  assert.equal(result.status, 'COMPLETE')
  assert.deepEqual(Object.keys(result.datasets), ['traffic'])
  const { live, yesterdayExposure, competitionStatus, own } = result.datasets.traffic.data
  assert.equal(own, undefined)
  assert.equal(live.rank, 6)
  assert.equal(live.visitors, 230)
  assert.equal(live.date, window.today)
  assert.equal(live.sourceUpdatedAt, null)
  assert.deepEqual(live.detailConversion, { value: 3.91, peer: 4.67, rank: 16,
    observedAt: observed.toISOString(), date: window.today, sourceUpdatedAt: null })
  assert.deepEqual(yesterdayExposure, { value: 1366, peer: 906, rank: 6,
    observedAt: observed.toISOString(), date: window.endDate, sourceUpdatedAt: null,
    conversionPercent: 15.3, peerConversionPercent: 15.67, conversionRank: 13 })
  assert.deepEqual(competitionStatus, { detailConversion: 'COMPLETE', yesterdayExposure: 'COMPLETE' })

  const changed = await collect({ read: async () => ({ ...visitor, visitorRank: 17 }) })
  const data = changed.datasets.traffic.data
  assert.equal(data.live.rank, 17)
  assert.equal(data.live.detailConversion.rank, 16)
  assert.equal(data.yesterdayExposure.rank, 6)
})

test('the live-only path does not query history, orders, inventory, reviews or optional daily exposure', async () => {
  const calls = []
  const result = await collect({ includeYesterdayExposure: false,
    read: async (_, recipe) => { calls.push(recipe.id); return visitor },
    readCompetition: async ({ metric }) => { calls.push(metric); return detail } })
  assert.deepEqual(calls, ['liveTraffic', 'detailConversion'])
  assert.deepEqual(Object.keys(result.datasets), ['traffic'])
  assert.equal(result.datasets.traffic.data.competitionStatus.yesterdayExposure, 'NOT_REQUESTED')
  assert.equal(result.datasets.traffic.data.yesterdayExposure, undefined)
})

test('real-time 携程APP转化率 uses its own percentage, average and rank, independent of gross order counts', async () => {
  const neighbours = [
    { label: '携程APP访客', own: '32', peer: '33', rank: '10' },
    { label: '预订订单量', own: '5', peer: '3', rank: '2' },
  ]
  const rate = { label: '携程APP转化率', own: '6.25 %', peer: '2.91 %', rank: '4' }
  const report = { ...detail, rows: [...neighbours, rate] }
  const result = await collect({ includeYesterdayExposure: false,
    read: async () => ({ ...visitor, visitorTotal: 32, competitorAvgNumber: 33, visitorRank: 10 }),
    readCompetition: async () => report })
  const { live } = result.datasets.traffic.data
  assert.equal(live.rank, 10)
  assert.deepEqual(live.detailConversion, { value: 6.25, peer: 2.91, rank: 4,
    observedAt: observed.toISOString(), date: window.today, sourceUpdatedAt: null })
  assert.equal(project({ ...report, rows: [{ ...rate, rank: '>4' }] }).rank, null)
  assert.equal(project({ ...report, rows: [{ ...rate, own: '—' }] }), null)
  assert.throws(() => project({ ...report, rows: neighbours }), /SCHEMA_CHANGED/)
  assert.throws(() => project({ ...report, rows: [...report.rows, detail.rows[1]] }), /SCHEMA_CHANGED/)
  assert.throws(() => project({ ...report, period: '上周' }), /DATE_MISMATCH/)
  assert.throws(() => project({ ...report, hotelId: '1111111' }), /SCOPE_MISMATCH/)
})

test('yesterday uses separate Ctrip list exposure and conversion cards, never APP visitor rank or another platform', () => {
  const rows = [
    { label: '列表页曝光', own: '1,661', peer: '1,071', rank: '6' },
    { label: 'APP详情页访客', own: '259', peer: '170', rank: '5' },
    { label: '列表页曝光转化', own: '15.59 %', peer: '15.87 %', rank: '16' },
  ]
  const report = patch => project({ ...daily, platform: '携程', rows, ...patch }, 'yesterdayExposure')
  assert.deepEqual(report(), { value: 1661, peer: 1071, rank: 6, date: window.endDate,
    conversionPercent: 15.59, peerConversionPercent: 15.87, conversionRank: 16,
    observedAt: observed.toISOString(), sourceUpdatedAt: null })
  for (const platform of ['去哪儿', undefined, '全部平台']) assert.throws(() => report({ platform }), /SCHEMA_CHANGED/)
  assert.throws(() => report({ period: '上周' }), /DATE_MISMATCH/)
  assert.throws(() => report({ rows: rows.slice(1) }), /SCHEMA_CHANGED/)
  assert.equal(report({ rows: rows.slice(0, 2) }).conversionRank, null)
  assert.equal(report({ rows: [...rows, rows[2]] }).conversionPercent, null)
  const noRank = report({ rows: [rows[0], { ...rows[2], rank: '—' }] })
  assert.equal(noRank.rank, 6)
  assert.equal(noRank.conversionRank, null)
  assert.equal(noRank.conversionRankUnavailable, true)
})

test('a missing rank, peer or value never borrows another row or unit; genuine zeros are preserved', () => {
  const row = { label: 'APP详情页转化率', own: '0%', peer: '0%', rank: '—' }
  const zero = project({ ...detail, rows: [detail.rows[0], row] })
  assert.equal(zero.value, 0)
  assert.equal(zero.rank, null)
  assert.equal(zero.peer, 0)
  assert.equal(project({ ...detail, rows: [{ ...row, own: '—' }] }), null)
  assert.equal(project({ ...detail, rows: [{ ...row, peer: '6' }] }).peer, null)
  assert.equal(project({ ...daily, rows: [{ ...daily.rows[0], rank: '0' }] }, 'yesterdayExposure').rank, null)
  assert.equal(project({ ...daily, rows: [daily.rows[0]] }, 'yesterdayExposure').conversionPercent, null)
  assert.equal(normalizeCtripLiveTraffic({ visitorTotal: 123, competitorAvgNumber: 34.5 }).rank, null)
  assert.equal(normalizeCtripLiveTraffic({ visitorTotal: 123, visitorRank: 0 }).rank, null)
  for (const own of ['3.91', '-2%', '105%', '1人', '1.2.3%', 'NaN%']) {
    assert.throws(() => project({ ...detail, rows: [{ ...row, own }] }), /SCHEMA_CHANGED/)
  }
  for (const own of ['1.5人', '1,23', '99次', '3.2%']) {
    assert.throws(() => project({ ...daily, rows: [{ ...daily.rows[0], own }] }, 'yesterdayExposure'), /SCHEMA_CHANGED/)
  }
  assert.throws(() => project({ ...detail, rows: [...detail.rows, row] }), /SCHEMA_CHANGED/)
  assert.throws(() => project({ ...detail, rows: [detail.rows[0]] }), /SCHEMA_CHANGED/)
  assert.throws(() => project({ ...daily, rows: [detail.rows[0]] }, 'yesterdayExposure'), /SCHEMA_CHANGED/)
})

test('date scope and source update must match the report and Shanghai day; a store mismatch aborts collection', async () => {
  assert.equal(project({ ...detail, updated: '20:50' }).sourceUpdatedAt, '2026-12-14T12:50:00.000Z')
  for (const patch of [{ period: '昨日' }, { dates: [window.endDate] }, { updated: '20:53' },
    { updated: '2026-12-13 20:52:00' }]) {
    assert.throws(() => project({ ...detail, ...patch }), /DATE_MISMATCH/)
  }
  for (const patch of [{ period: '实时' }, { dates: [window.today] }, { dates: [window.startDate, window.endDate] }]) {
    assert.throws(() => project({ ...daily, ...patch }, 'yesterdayExposure'), /DATE_MISMATCH/)
  }
  assert.throws(() => project({ ...detail, title: 'APP流量转化对比' }), /SCHEMA_CHANGED/)
  await assert.rejects(collect({ readCompetition: async () => ({ ...daily, hotelId: '654321' }) }), /SCOPE_MISMATCH/)
  for (const code of ['CTRIP_DATA_CANCELLED', 'CTRIP_DATA_LOGIN_REQUIRED', 'OTA_CLOUD_STORE_CHANGED']) {
    await assert.rejects(collect({ readCompetition: async () => { throw new Error(code) } }), new RegExp(code))
  }
})

test('a competition read failure or a provider dash does not remove verified traffic or persist raw fields', async () => {
  const failed = await collect({ readCompetition: async ({ onStage }) => {
    onStage('MENU')
    onStage('PRIVATE')
    throw new Error('PRIVATE ERROR')
  } })
  assert.equal(failed.datasets.traffic.data.detailReadStage, 'MENU')
  assert.equal(JSON.stringify(failed).includes('PRIVATE'), false)
  const result = await collect({ readCompetition: async ({ metric }) => {
    if (metric === 'yesterdayExposure') throw new Error('PRIVATE ERROR')
    return { ...detail, private: 'PRIVATE', rows: [{ ...detail.rows[1], own: '—' }] }
  } })
  const { live, competitionStatus } = result.datasets.traffic.data
  assert.deepEqual(competitionStatus, { detailConversion: 'NOT_PROVIDED', yesterdayExposure: 'READ_FAILED' })
  assert.equal(live.visitors, 230)
  assert.equal(live.detailConversion, undefined)
  assert.equal(JSON.stringify(result).includes('PRIVATE'), false)
  const missingVisitor = await collect({ read: async () => ({}) })
  assert.equal(missingVisitor.datasets.traffic.status, 'PARTIAL')
  assert.equal(missingVisitor.datasets.traffic.data.live.detailConversion.rank, 16)
  assert.equal(missingVisitor.datasets.traffic.data.live.visitors, undefined)
})
