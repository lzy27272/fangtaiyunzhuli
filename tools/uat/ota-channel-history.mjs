import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { cloudProfileId } from './ota-cloud-browser-policy.mjs'
import { channelCoverage, metricFreshness, projectChannelMetrics, validMetricDay } from './ota-channel-metrics.mjs'

const DAY = 86_400_000
const localDay = now => new Date(now + 8 * 3600_000).toISOString().slice(0, 10)
const invalid = () => { throw new Error('OTA_CLOUD_METRIC_HISTORY_INVALID') }
const periodFile = (date, period) => date + (period === 'TODAY' ? '.live.json' : '.daily.json')
const limit = 1024 * 1024
const schema = {
  EXPOSURE_UV: ['PEOPLE', 'MEITUAN_LIVE'], BROWSE_UV: ['PEOPLE', 'MEITUAN_LIVE'],
  PAID_ORDER_COUNT: ['ORDERS', 'MEITUAN_LIVE'], PAY_ORDER_CNT_UV: ['PERCENT', 'MEITUAN_LIVE'],
  EXPOSURE_TO_BROWSE: ['PERCENT', 'MEITUAN_FUNNEL_CALCULATED'],
  APP_VISITORS: ['PEOPLE', 'CTRIP_LIVE_VISITORS'], APP_DETAIL_CONVERSION: ['PERCENT', 'CTRIP_APP_COMPETITION'],
  APP_LIST_EXPOSURE: ['PEOPLE', 'CTRIP_APP_FUNNEL'], APP_EXPOSURE_CONVERSION: ['PERCENT', 'CTRIP_APP_FUNNEL'],
}
const isTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value
const positive = n => Number.isSafeInteger(n) && n > 0
const isSlot = (value, date) => value === null || (typeof value === 'string'
  && value.slice(0, 10) === date && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3])$/.test(value))
function safeSnapshot(row, platformCode, date, period) {
  const yesterday = period === 'YESTERDAY'
  const collectedDay = localDay(Date.parse(date) + (yesterday ? DAY : 0))
  if (!isTime(row?.collectedAt) || localDay(Date.parse(row.collectedAt)) !== collectedDay
    || !isSlot(row.slotKey, collectedDay) || !Array.isArray(row.metrics)
    || (yesterday && platformCode !== 'CTRIP')) invalid()
  const ids = new Set()
  const coverage = channelCoverage(platformCode, [], { yesterday })
  const values = row.paymentBenchmark ? [...row.metrics, row.paymentBenchmark] : row.metrics
  const metrics = values.map(m => {
    if (!coverage.fields.some(f => f.id === m?.id) || ids.has(m.id) || m.businessDate !== date || m.period !== period
      || !isTime(m.collectedAt) || m.collectedAt > row.collectedAt || localDay(Date.parse(m.collectedAt)) !== collectedDay
      || (m.sourceUpdatedAt !== null && (!isTime(m.sourceUpdatedAt) || m.sourceUpdatedAt > m.collectedAt
        || localDay(Date.parse(m.sourceUpdatedAt)) < date))) invalid()
    const [unit, source] = schema[m.id]
    const benchmark = m.id === 'PAY_ORDER_CNT_UV' && m.value === null && m.rank === null && m.rankTotal === null
      && Number.isFinite(m.peer) && m.sourceUpdatedAt !== null && values.some(r => r.id === 'PAID_ORDER_COUNT'
        && r.value === 0 && r.rank === null && isTime(r.sourceUpdatedAt)
        && r.sourceUpdatedAt.slice(0,16) === m.sourceUpdatedAt.slice(0,16))
    if (unit !== m.unit || source !== m.source || (m === row.paymentBenchmark && !benchmark)
      || (!benchmark && (!Number.isFinite(m.value) || m.value < 0
        || (unit === 'PERCENT' ? m.value > 100 : !Number.isSafeInteger(m.value))))
      || (m.peer !== null && (!Number.isFinite(m.peer) || m.peer < 0 || (unit === 'PERCENT' && m.peer > 100)))
      || (m.rank !== null && !positive(m.rank))
      || (m.rankTotal !== null && (!positive(m.rankTotal) || !positive(m.rank) || m.rank > m.rankTotal))) invalid()
    ids.add(m.id)
    return { id: m.id, unit, source, businessDate: date, period, collectedAt: m.collectedAt,
      sourceUpdatedAt: m.sourceUpdatedAt, value: m.value, peer: m.peer, rank: m.rank, rankTotal: m.rankTotal }
  })
  if (!Array.isArray(row.coverage?.fields) || row.coverage.fields.length !== coverage.fields.length) invalid()
  for (const [index, field] of coverage.fields.entries()) {
    const item = row.coverage.fields[index]
    if (row.paymentBenchmark && item?.id === 'PAY_ORDER_CNT_UV' && item.field === 'peer'
      && item.status === 'NOT_PROVIDED') item.status = 'SUCCESS'
    if (item?.field !== field.field || item.id !== field.id
      || !['SUCCESS', 'NOT_PROVIDED', 'DISABLED', 'READ_FAILED'].includes(item.status)
      || (item.status === 'SUCCESS') !== metrics.some(m => m.id === field.id && m[field.field] != null)) invalid()
    field.status = item.status
  }
  coverage.success = coverage.fields.filter(f => f.status === 'SUCCESS').length
  coverage.expected = coverage.success + coverage.fields.filter(f => f.status === 'READ_FAILED').length
  return { collectedAt: row.collectedAt, slotKey: row.slotKey, metrics, coverage }
}
const folder = (root, key) => {
  const path = join(root, key)
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 })
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.isSymbolicLink() || realpathSync(path) !== resolve(path)
    || (process.platform !== 'win32' && ((stat.mode & 0o077) || stat.uid !== process.getuid()))) invalid()
  return path
}

function readPeriod(dir, scope, date, period) {
  if (!validMetricDay(date)) invalid()
  const filename = join(dir, periodFile(date, period))
  if (!existsSync(filename)) return []
  const stat = lstatSync(filename)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit || stat.isSymbolicLink()) invalid()
  const data = JSON.parse(readFileSync(filename, 'utf8'))
  if (data?.version !== 1 || data.profileId !== cloudProfileId(scope) || data.businessDate !== date
    || data.period !== period || !Array.isArray(data.snapshots)) invalid()
  return data.snapshots.map(row => safeSnapshot(row, scope.platformCode, date, period))
}

function writePeriod(dir, scope, date, period, snapshots) {
  const path = join(dir, periodFile(date, period))
  const temp = path + '.' + randomUUID() + '.tmp'
  // Keep v1 readable after rollback. Older readers require a numeric hotel
  // value on every metric. The independent peer-only card is an extension.
  const stored = snapshots.map(row => {
    const paymentBenchmark = row.metrics.find(m => m.id === 'PAY_ORDER_CNT_UV' && m.value === null)
    if (!paymentBenchmark) return row
    const fields = row.coverage.fields.map(f => f.id === paymentBenchmark.id && f.field === 'peer'
      ? { ...f, status: 'NOT_PROVIDED' } : f)
    return { ...row, paymentBenchmark, metrics: row.metrics.filter(m => m !== paymentBenchmark),
      coverage: { fields, success: row.coverage.success - 1, expected: row.coverage.expected - 1 } }
  })
  const json = JSON.stringify({ version: 1, profileId: cloudProfileId(scope),
    businessDate: date, period, snapshots: stored })
  if (Buffer.byteLength(json) > limit) invalid()
  try {
    writeFileSync(temp, json, { mode: 0o600, flag: 'wx' })
    renameSync(temp, path)
  } finally { rmSync(temp, { force: true }) }
}

// Single writer: the cloud browser worker serializes collections per profile.
// Never archive browser state, raw response text, credentials or orders.
export function createChannelHistory(root) {
  const lastPrune = new Map()
  const directory = scope => folder(folder(root, 'channel-history'), cloudProfileId(scope))
  const prune = (scope, now) => {
    const key = cloudProfileId(scope), today = localDay(now)
    if (lastPrune.get(key) === today) return
    const dir = directory(scope)
    const liveMin = localDay(now - 364 * DAY)
    const dailyMin = String(Number(today.slice(0, 4)) - 5) + today.slice(4)
    for (const name of readdirSync(dir)) {
      const match = /^(\d{4}-\d{2}-\d{2})\.(live|daily)\.json$/.exec(name)
      if (match && validMetricDay(match[1]) && (match[2] === 'live' ? match[1] < liveMin : match[1] <= dailyMin)) {
        const path = join(dir, name)
        if (lstatSync(path).isFile()) rmSync(path)
      }
    }
    lastPrune.set(key, today)
  }

  const record = ({ scope, binding, result, now, slotKey = null, includeDaily = true, competitionEnabled = true }) => {
    const metrics = projectChannelMetrics(scope, binding, result, cloudProfileId(scope), now)
      .filter(m => competitionEnabled || scope.platformCode !== 'CTRIP' || m.id === 'APP_VISITORS')
    if (slotKey && !isSlot(slotKey, localDay(now))) invalid()
    prune(scope, now)
    const dir = directory(scope)
    for (const period of ['TODAY', 'YESTERDAY']) {
      if (period === 'YESTERDAY' && (!competitionEnabled || !includeDaily || scope.platformCode !== 'CTRIP'
        || result?.datasets?.traffic?.data?.competitionStatus?.yesterdayExposure === 'NOT_REQUESTED')) continue
      const values = metrics.filter(m => m.period === period)
      const date = localDay(now - (period === 'YESTERDAY' ? DAY : 0))
      const snapshots = readPeriod(dir, scope, date, period)
      const coverage = channelCoverage(scope.platformCode, values, { result, competitionEnabled, yesterday: period === 'YESTERDAY' })
      // A missing rank and a verified dash both have a null value. Retain
      // changes to the verification status as well as numeric revisions.
      if (values.length && period === 'YESTERDAY') {
        const comparable = rows => JSON.stringify(rows.map(({ collectedAt, ...rest }) => rest))
        const previous = snapshots.at(-1)
        if (previous && comparable(previous.metrics) === comparable(values)
          && previous.coverage.fields.every((f, index) => f.status === coverage.fields[index].status)) continue
      }
      const collectedAt = values.map(m => m.collectedAt).sort().at(-1) ?? new Date(now).toISOString()
      if (snapshots.some(s => s.collectedAt === collectedAt)) continue
      snapshots.push(safeSnapshot({ collectedAt, slotKey, metrics: values, coverage }, scope.platformCode, date, period))
      writePeriod(dir, scope, date, period, snapshots)
    }
    return { recordedAt: new Date(now).toISOString(), status: 'SAVED' }
  }
  const view = (scope, date, now) => {
    if (!validMetricDay(date) || date > localDay(now)) invalid()
    prune(scope, now)
    const dir = directory(scope)
    const read = period => readPeriod(dir, scope, date, period).map(snapshot => ({
      ...snapshot, metrics: snapshot.metrics.map(m => ({ ...m, freshness: metricFreshness(m, now) })),
    }))
    return { platformCode: scope.platformCode, businessDate: date, live: read('TODAY'), daily: read('YESTERDAY') }
  }
  return { record, view, prune }
}
