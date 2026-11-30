const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const MIN_COMPARABLE_DAYS = 3
const PACE_PRIOR_BROWSE = 10
const MIN_PACE_RATIO = 0.5
const MAX_PACE_RATIO = 2

const parseTime = value => typeof value === 'string' && /T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  ? Date.parse(value) : NaN
const businessDate = time => new Date(time + 8 * HOUR).toISOString().slice(0, 10)
const midnight = date => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN
  const parsed = Date.parse(`${date}T00:00:00+08:00`)
  return Number.isFinite(parsed) && businessDate(parsed) === date ? parsed : NaN
}
const count = value => Number.isSafeInteger(value) && value >= 0 && value <= 10_000_000
const round = value => Math.round(value * 100) / 100
const weekday = date => new Date(`${date}T00:00:00Z`).getUTCDay()
const weekend = date => [0, 6].includes(weekday(date))

function trailingWindow(slots, startOfDay, hour, asOf) {
  if (!Array.isArray(slots)) return null
  const points = []
  for (let slotHour = hour - 3; slotHour <= hour; slotHour++) {
    const matches = slots.filter(slot => slot?.hour === slotHour)
    const current = matches[0]?.current
    const sourceAt = parseTime(current?.sourceAt)
    const observedAt = parseTime(current?.observedAt)
    const cutoff = startOfDay + slotHour * HOUR
    const prior = points.at(-1)
    if (matches.length !== 1 || current?.period !== 'LIVE' || !count(current.browse)
      || sourceAt < cutoff - 15 * MINUTE || sourceAt > cutoff + 10 * MINUTE
      || !Number.isFinite(sourceAt) || !Number.isFinite(observedAt)
      || sourceAt > asOf || observedAt > asOf || sourceAt > observedAt + MINUTE
      || (prior && (sourceAt <= prior.sourceAt || current.browse < prior.browse))) return null
    points.push({ sourceAt, observedAt, browse: current.browse })
  }
  const start = points[0]
  const end = points.at(-1)
  return { startAt: start.sourceAt, end, browse: end.browse - start.browse }
}

function chooseSamples(rows, date) {
  const sameWeekday = rows.filter(row => weekday(row.date) === weekday(date))
  if (sameWeekday.length >= MIN_COMPARABLE_DAYS) return { rows: sameWeekday, scope: 'SAME_WEEKDAY' }
  const sameDayType = rows.filter(row => weekend(row.date) === weekend(date))
  if (sameDayType.length >= MIN_COMPARABLE_DAYS) return { rows: sameDayType, scope: 'SAME_DAY_TYPE' }
  return { rows, scope: 'ALL_DAYS' }
}

export function calculateBrowseShadowForecast({ date, hour, issuedAt, slots, history = [] } = {}) {
  const start = midnight(date)
  const asOf = parseTime(issuedAt)
  if (!Number.isFinite(start) || !Number.isFinite(asOf) || businessDate(asOf) !== date
    || !Number.isInteger(hour) || hour < 12 || hour > 23) return null
  const current = trailingWindow(slots, start, hour, asOf)
  if (!current) return null

  // The caller supplies officially verified daily browse totals with their own publication time.
  const byDate = new Map()
  for (const day of history) {
    const previousStart = midnight(day?.date)
    const verifiedAt = parseTime(day?.final?.verifiedAt)
    if (!Number.isFinite(previousStart) || previousStart >= start || byDate.has(day.date)
      || day.final?.businessDate !== day.date || !count(day.final.browse)
      || !Number.isFinite(verifiedAt) || verifiedAt < previousStart + DAY || verifiedAt > asOf) continue
    const window = trailingWindow(day.slots, previousStart, hour, verifiedAt)
    if (!window || window.browse === 0 || day.final.browse < window.end.browse) continue
    byDate.set(day.date, { date: day.date, browse: window.browse, remaining: day.final.browse - window.end.browse })
  }
  const { rows, scope } = chooseSamples([...byDate.values()], date)
  if (!rows.length) return null

  const historicalTrailingBrowse = rows.reduce((sum, row) => sum + row.browse, 0) / rows.length
  const historicalRemainingBrowse = rows.reduce((sum, row) => sum + row.remaining, 0) / rows.length
  // Add equal prior counts to both windows so small samples stay closer to the historical pace.
  const paceRatio = (current.browse + PACE_PRIOR_BROWSE) / (historicalTrailingBrowse + PACE_PRIOR_BROWSE)
  const adjustedPaceRatio = Math.min(MAX_PACE_RATIO, Math.max(MIN_PACE_RATIO, paceRatio))
  const remainingBrowse = historicalRemainingBrowse * adjustedPaceRatio
  return {
    method: 'TRAILING_3H_PACE_V1', date, hour, issuedAt: new Date(asOf).toISOString(),
    sourceAt: new Date(current.end.sourceAt).toISOString(), observedAt: new Date(current.end.observedAt).toISOString(),
    trailingFromAt: new Date(current.startAt).toISOString(), cumulativeBrowse: current.end.browse,
    trailingBrowse: current.browse, historicalTrailingBrowse: round(historicalTrailingBrowse),
    historicalRemainingBrowse: round(historicalRemainingBrowse), adjustedPaceRatio: round(adjustedPaceRatio),
    remainingBrowse: round(remainingBrowse), expectedFinalBrowse: round(current.end.browse + remainingBrowse),
    scope, sampleDates: rows.map(row => row.date).sort(),
  }
}
