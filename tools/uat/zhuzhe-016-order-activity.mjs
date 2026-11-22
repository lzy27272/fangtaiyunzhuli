import { DAILY_ORDER_CHANNELS } from './daily-order-summary.mjs'
import { pmsCollectionSlotFor, shanghaiScheduleParts } from './report-schedule.mjs'

const MAX_ROWS = 500
const HOUR_MS = 60 * 60_000
const MAX_BASELINE_AGE_MS = 135 * 60_000
const CHANNELS = new Set([...DAILY_ORDER_CHANNELS, 'TONGCHENG', 'TMC'])
const STATES = new Set(['ACTIVE', 'CANCELLED', 'EXCLUDED'])

const fail = () => { throw new Error('ZHUZHE_CURRENT_ORDER_SNAPSHOT_INVALID') }
const utcMs = value => {
  const ms = typeof value === 'string' ? Date.parse(value) : Number.NaN
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : Number.NaN
}
const canonicalDay = value => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}$/u.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value

export const normalizeZhuzhe016CurrentOrders = (value, now) => {
  const at = utcMs(value?.observedAt)
  const businessDate = value?.businessDate
  if (!Number.isFinite(at) || at > now.getTime()
    || !canonicalDay(businessDate) || shanghaiScheduleParts(new Date(at)).dateKey !== businessDate
    || typeof value.orderKeyVersion !== 'string' || !/^[0-9a-f]{16}$/u.test(value.orderKeyVersion)
    || !Array.isArray(value.rows) || value.rows.length > MAX_ROWS) fail()
  const start = Date.parse(`${businessDate}T00:00:00+08:00`)
  const seen = new Set()
  const rows = Array.from(value.rows, row => {
    const reserved = utcMs(row?.reservedAt)
    if (!row || typeof row.key !== 'string' || !/^[0-9a-f]{32}$/u.test(row.key)
      || seen.has(row.key) || !CHANNELS.has(row.channel) || !STATES.has(row.status)
      || !Number.isFinite(reserved) || reserved < start || reserved > at
      || (row.arrivalDay !== null && !canonicalDay(row.arrivalDay))) fail()
    seen.add(row.key)
    return {
      key: row.key, channel: row.channel, status: row.status,
      reservedAt: row.reservedAt, arrivalDay: row.arrivalDay,
    }
  })
  const result = { businessDate, observedAt: value.observedAt, orderKeyVersion: value.orderKeyVersion, rows }
  if (value.arrivedByChannel != null) {
    const buckets = value.arrivedByChannel
    if (typeof buckets !== 'object' || Array.isArray(buckets)) fail()
    let total = 0
    result.arrivedByChannel = Object.fromEntries(Object.entries(buckets).map(([channel, count]) => {
      if (!CHANNELS.has(channel) || !Number.isSafeInteger(count) || count < 0 || count > MAX_ROWS) fail()
      total += count
      return [channel, count]
    }))
    if (total > MAX_ROWS) fail()
  }
  return result
}

const validBaseline = (candidate, current) => {
  if (!candidate || candidate.businessDate !== current.businessDate
    || candidate.orderKeyVersion !== current.orderKeyVersion) return false
  const at = new Date(candidate.observedAt)
  const age = Date.parse(current.observedAt) - at.getTime()
  return age > 0 && age <= MAX_BASELINE_AGE_MS
    && pmsCollectionSlotFor(at) !== null
    && shanghaiScheduleParts(at).hourKey !== shanghaiScheduleParts(new Date(current.observedAt)).hourKey
}

export const selectZhuzhe016OrderBaseline = (previousOrders, current) =>
  [previousOrders?.currentDay, previousOrders?.orderBaseline]
    .filter(candidate => validBaseline(candidate, current))
    .sort((left, right) => right.observedAt.localeCompare(left.observedAt))[0] ?? null

export const summarizeZhuzhe016OrderActivity = (status, report, now, notBeforeMs) => {
  const current = status.orders?.currentDay
  const observedMs = utcMs(current?.observedAt)
  if (!current || current.businessDate !== report.businessDate
    || !Number.isFinite(observedMs) || observedMs > now.getTime()
    || observedMs < notBeforeMs
    || shanghaiScheduleParts(new Date(observedMs)).hourKey
      !== shanghaiScheduleParts(new Date(report.observedAt)).hourKey
    || (status.failures?.orders?.at ?? '') >= current.observedAt
    || (status.orders.currentDayFailure?.at ?? '') >= current.observedAt) return null

  const baseline = validBaseline(status.orders.orderBaseline, current) ? status.orders.orderBaseline : null
  const startMs = baseline ? Date.parse(baseline.observedAt)
    : Math.max(Date.parse(`${current.businessDate}T00:00:00+08:00`), observedMs - HOUR_MS)
  const byChannel = {}
  const newByChannel = {}
  const canceledByChannel = baseline ? {} : null
  const activeBefore = new Map(baseline?.rows
    .filter(row => row.status === 'ACTIVE').map(row => [row.key, row.channel]))
  const bucketFor = channel => byChannel[channel] ??= { active: 0, today: 0, future: 0, canceled: 0, arrived: 0 }
  const count = (map, channel) => { map[channel] = (map[channel] ?? 0) + 1 }
  let arrivalPlanMissing = false
  for (const row of current.rows) {
    const reserved = Date.parse(row.reservedAt)
    if (reserved > startMs || (!baseline && reserved === startMs)) count(newByChannel, row.channel)
    if (row.status === 'EXCLUDED') continue
    const bucket = bucketFor(row.channel)
    if (row.status === 'CANCELLED') {
      bucket.canceled += 1
      if (activeBefore.has(row.key)) count(canceledByChannel, activeBefore.get(row.key))
    } else {
      bucket.active += 1
      if (row.arrivalDay === current.businessDate) bucket.today += 1
      else if (row.arrivalDay === null) arrivalPlanMissing = true
      else if (row.arrivalDay > current.businessDate) bucket.future += 1
    }
  }
  for (const [channel, arrivals] of Object.entries(current.arrivedByChannel ?? {})) {
    bucketFor(channel).arrived = arrivals
  }
  if (arrivalPlanMissing) {
    for (const bucket of Object.values(byChannel)) {
      bucket.today = null
      bucket.future = null
    }
  }
  return {
    observedAt: current.observedAt,
    byChannel,
    arrivalsVerified: current.arrivedByChannel !== undefined,
    hourly: {
      startAt: new Date(startMs).toISOString(),
      endAt: current.observedAt,
      newByChannel,
      canceledByChannel,
    },
  }
}
