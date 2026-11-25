const HOUR = 3_600_000
const CHINA_OFFSET = 8 * HOUR
const MIN_HISTORY_DAYS = 3
const MIN_CALIBRATION_ORDERS = 20
const MAX_SOURCE_LAG = 20 * 60_000
const MAX_SOURCE_DELAY = 10 * 60_000

const count = value => Number.isSafeInteger(value) && value >= 0
const finite = value => typeof value === 'number' && Number.isFinite(value)
const round = value => Math.round(value * 100) / 100
const time = value => typeof value === 'string' && /T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN
const chinaDate = at => Number.isFinite(at) ? new Date(at + CHINA_OFFSET).toISOString().slice(0, 10) : null
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && chinaDate(Date.parse(`${value}T00:00:00+08:00`)) === value
const validFinal = final => count(final?.sold) && count(final.capacity) && final.capacity > 0 && final.sold <= final.capacity
  && final.confirmed !== false
const slotTime = (date, hour) => Date.parse(`${date}T00:00:00+08:00`) + hour * HOUR
const inSourceWindow = (at, cutoff) => at >= cutoff - MAX_SOURCE_LAG && at <= cutoff + MAX_SOURCE_DELAY
const amount = (n, d) => d > 0 && n <= d ? n / d * 100 : null

function snapshotProblem(snapshot, date, hour) {
  if (!snapshot || snapshot.hour !== hour || !['exposure', 'browse', 'paid'].every(key => count(snapshot[key]))) {
    return 'FUNNEL_SNAPSHOT_MISSING'
  }
  const at = time(snapshot.sourceAt)
  if (chinaDate(at) !== date || !inSourceWindow(at, slotTime(date, hour))) return 'FUNNEL_SOURCE_TIME_MISMATCH'
  return null
}

function latestInterval(previous, current, date, hour) {
  const missing = status => ({
    status, exposure: null, browse: null, paid: null, exposureRate: null, paidRate: null,
    fromAt: previous?.sourceAt ?? null, toAt: current?.sourceAt ?? null,
  })
  if (!validDate(date) || !Number.isInteger(hour) || hour < 1 || hour > 23) return missing('CUTOFF_UNAVAILABLE')
  const problem = snapshotProblem(current, date, hour) ?? snapshotProblem(previous, date, hour - 1)
  if (problem) return missing(problem)
  if (time(previous.sourceAt) >= time(current.sourceAt)) return missing('FUNNEL_SOURCE_TIME_MISMATCH')

  const exposure = current.exposure - previous.exposure
  const browse = current.browse - previous.browse
  const paid = current.paid - previous.paid
  if ([exposure, browse, paid].some(value => value < 0)) return missing('FUNNEL_COUNTER_REVISED')
  const exposureRate = amount(browse, exposure)
  const paidRate = amount(paid, browse)
  return {
    status: paidRate === null ? (browse === 0 ? 'NO_BROWSE_BASE' : 'FUNNEL_CONVERSION_UNVERIFIED') : 'READY',
    exposure, browse, paid, exposureRate: exposureRate === null ? null : round(exposureRate),
    paidRate: paidRate === null ? null : round(paidRate), fromAt: previous.sourceAt, toAt: current.sourceAt,
  }
}

const weekday = date => new Date(`${date}T00:00:00Z`).getUTCDay()
const weekend = date => [0, 6].includes(weekday(date))

function chooseHistory(rows, date) {
  const sameWeekday = rows.filter(row => weekday(row.date) === weekday(date))
  if (sameWeekday.length >= MIN_HISTORY_DAYS) return { rows: sameWeekday, scope: 'SAME_WEEKDAY' }
  const sameDayType = rows.filter(row => weekend(row.date) === weekend(date))
  if (sameDayType.length >= MIN_HISTORY_DAYS) return { rows: sameDayType, scope: 'SAME_DAY_TYPE' }
  return { rows, scope: 'ALL_DAYS' }
}

function observedProfiles(days, hour) {
  return days.flatMap(day => {
    const slot = day.slots?.find(item => item.hour === hour)
    if (snapshotProblem(slot?.current, day.date, hour) || !count(day.final.browse)
      || day.final.browse <= 0 || slot.current.browse > day.final.browse) return []
    const nextCurrent = day.slots?.find(item => item.hour === hour + 1)?.current
    const next = hour === 23 ? day.final.browse
      : snapshotProblem(nextCurrent, day.date, hour + 1) ? null : nextCurrent.browse
    return [{
      date: day.date, issuedAt: slot.issuedAt, weather: slot.weather, observed: slot.current.browse,
      remaining: day.final.browse - slot.current.browse,
      next: next !== null && next >= slot.current.browse && next <= day.final.browse
        ? next - slot.current.browse : null,
    }]
  })
}

function browsePlan(rows, currentBrowse, scope, basis) {
  if (rows.length < MIN_HISTORY_DAYS || currentBrowse <= 0) return null
  const elapsed = rows.reduce((sum, row) => sum + row.observed, 0)
  if (!elapsed) return null
  const remaining = rows.reduce((sum, row) => sum + row.remaining, 0)
  const next = rows.filter(row => row.next !== null)
  const nextRemaining = next.reduce((sum, row) => sum + row.remaining, 0)
  return {
    remaining: currentBrowse * remaining / elapsed,
    nextFraction: next.length >= MIN_HISTORY_DAYS && nextRemaining > 0
      ? next.reduce((sum, row) => sum + row.next, 0) / nextRemaining : null,
    basis, scope, days: rows.length,
  }
}

function bookingProxy(shares, hour, currentBrowse) {
  if (!Array.isArray(shares) || shares.length !== 24 || !shares.every(value => finite(value) && value >= 0 && value <= 100)
    || currentBrowse <= 0) return null
  const elapsed = shares.slice(0, hour).reduce((sum, value) => sum + value, 0)
  const tail = shares.slice(hour).reduce((sum, value) => sum + value, 0)
  // The published values can sum slightly below or above 100% after rounding.
  if (elapsed <= 0 || Math.abs(elapsed + tail - 100) > 0.5) return null
  return {
    remaining: currentBrowse * tail / elapsed,
    nextFraction: tail > 0 ? shares[hour] / tail : null,
    basis: 'BOOKING_SHARE_PROXY', scope: null, days: null,
  }
}

function historicalPaidRate(days, date, hour) {
  const rows = days.flatMap(day => {
    const interval = day.slots?.find(item => item.hour === hour)?.interval
    return interval?.status === 'READY' && count(interval.browse) && interval.browse > 0
      && count(interval.paid) && interval.paid <= interval.browse
      ? [{ date: day.date, browse: interval.browse, paid: interval.paid }] : []
  })
  const subset = chooseHistory(rows, date).rows
  if (subset.length < MIN_HISTORY_DAYS) return null
  return amount(subset.reduce((sum, row) => sum + row.paid, 0), subset.reduce((sum, row) => sum + row.browse, 0))
}

function verifiedRoomOutcomes(outcomes, businessDate, issuedAt) {
  const asOf = time(issuedAt)
  if (!Array.isArray(outcomes) || !validDate(businessDate) || !Number.isFinite(asOf)) return []
  const byDate = new Map()
  for (const outcome of outcomes) {
    const date = outcome?.businessDate
    if (!validDate(date) || date >= businessDate) continue
    const verifiedAt = time(outcome.verifiedAt)
    const usable = !byDate.has(date) && verifiedAt >= slotTime(date, 24) && verifiedAt <= asOf
      && count(outcome.paidOrders) && outcome.paidOrders > 0 && outcome.paidOrders <= 10_000_000
      && Number.isSafeInteger(outcome.sameNightNetRooms) && Math.abs(outcome.sameNightNetRooms) <= 10_000
    byDate.set(date, usable ? outcome : null)
  }
  return [...byDate.values()].filter(Boolean).sort((a, b) => a.businessDate.localeCompare(b.businessDate)).slice(-60)
}

function roomsPerPaid(values) {
  const outcomes = values.filter(outcome => count(outcome?.paidOrders) && outcome.paidOrders > 0
    && Number.isSafeInteger(outcome.sameNightNetRooms))
  const paid = outcomes.reduce((sum, outcome) => sum + outcome.paidOrders, 0)
  return outcomes.length >= MIN_HISTORY_DAYS && paid >= MIN_CALIBRATION_ORDERS
    ? outcomes.reduce((sum, outcome) => sum + outcome.sameNightNetRooms, 0) / paid : null
}

function validPms(pms, date, hour) {
  return pms && count(pms.sold) && count(pms.capacity) && pms.capacity > 0 && pms.sold <= pms.capacity
    && count(pms.available) && chinaDate(time(pms.observedAt)) === date
    && inSourceWindow(time(pms.observedAt), slotTime(date, hour))
}

function project(plan, rate, factor, pms, hour, confidence, intervalStatus) {
  const missing = []
  if (intervalStatus !== 'READY') missing.push(intervalStatus)
  if (!plan) missing.push('BROWSE_HISTORY_INSUFFICIENT')
  if (factor === null) missing.push('ROOM_ORDER_CALIBRATION_INSUFFICIENT')
  if (!pms) missing.push('PMS_CURRENT_SLOT_UNAVAILABLE')

  const browse = plan?.remaining ?? null
  const paid = browse !== null && rate !== null ? browse * rate / 100 : null
  const actualCapacity = pms ? Math.min(pms.available, pms.capacity - pms.sold) : null
  const net = paid !== null && factor !== null && pms
    ? Math.min(actualCapacity, Math.max(-pms.sold, paid * factor)) : null
  const nextFraction = hour === 23 ? 1 : plan?.nextFraction
  const nextPaid = paid !== null && finite(nextFraction) ? paid * nextFraction : null
  const next = net !== null && finite(nextFraction)
    ? Math.min(actualCapacity, Math.max(-pms.sold, paid * factor * nextFraction)) : null
  const sold = net === null ? null : pms.sold + net
  return {
    remainingBrowse: browse === null ? null : round(browse),
    remainingPaid: paid === null ? null : round(paid),
    remainingRooms: net === null ? null : round(net),
    expectedSold: sold === null ? null : round(sold),
    expectedOccupancy: sold === null ? null : round(sold / pms.capacity * 100),
    nextHourPaid: nextPaid === null ? null : round(nextPaid),
    nextHourRooms: next === null ? null : round(next),
    browseBasis: plan?.basis ?? null,
    browseHistoryScope: plan?.scope ?? null,
    browseHistoryDays: plan?.days ?? null,
    roomsPerPaid: factor === null ? null : round(factor),
    confidence: sold === null ? 'UNAVAILABLE' : confidence,
    missing,
  }
}

function asOfRain(weather, cutoff) {
  const at = time(weather?.asOf)
  return typeof weather?.remainingRain === 'boolean' && at <= cutoff
    && at >= cutoff - 6 * HOUR ? weather.remainingRain : null
}

function issuedAtFor(date, hour, issueTime) {
  const cutoff = slotTime(date, hour)
  const at = time(issueTime)
  return inSourceWindow(at, cutoff) ? at : cutoff
}

function matchedWeatherPlan(rows, rain, date, hour, currentBrowse) {
  if (rain === null) return null
  const observations = rows.flatMap(row => {
    const value = asOfRain(row.weather, issuedAtFor(row.date, hour, row.issuedAt))
    return value === null ? [] : [{ ...row, rain: value }]
  })
  for (const [group, scope] of [
    [observations.filter(row => weekday(row.date) === weekday(date)), 'SAME_WEEKDAY'],
    [observations.filter(row => weekend(row.date) === weekend(date)), 'SAME_DAY_TYPE'],
    [observations, 'ALL_DAYS'],
  ]) {
    const match = group.filter(row => row.rain === rain)
    if (match.length >= MIN_HISTORY_DAYS && group.length - match.length >= MIN_HISTORY_DAYS) {
      return browsePlan(match, currentBrowse, scope, 'OBSERVED_BROWSE_MATCHED_WEATHER')
    }
  }
  return null
}

export function calculateHourlyForecast({
  date = null, hour, previous, current, pms, history = [], roomOutcomes,
  bookingShares = null, weather = null, priceChanges = [], issuedAt = null,
} = {}) {
  const businessDate = date ?? current?.date ?? chinaDate(time(current?.sourceAt))
  const interval = latestInterval(previous, current, businessDate, hour)
  const currentUsable = validDate(businessDate) && Number.isInteger(hour) && hour >= 1 && hour <= 23
    && !snapshotProblem(current, businessDate, hour)
  // Day-end facts can only train predictions issued on a later business date.
  const days = history.filter(day => validDate(day?.date) && day.date < businessDate && validFinal(day.final))
  const observed = currentUsable ? observedProfiles(days, hour) : []
  const profiles = currentUsable ? chooseHistory(observed, businessDate) : { rows: [], scope: null }
  const browse = currentUsable
    ? browsePlan(profiles.rows, current.browse, profiles.scope, 'OBSERVED_BROWSE')
      ?? bookingProxy(bookingShares, hour, current.browse) : null
  const pmsInput = validDate(businessDate) && Number.isInteger(hour) && hour >= 0 && hour <= 23
    && validPms(pms, businessDate, hour) ? pms : null
  const outcomes = roomOutcomes === undefined ? days.map(day => day.outcome)
    : verifiedRoomOutcomes(roomOutcomes, businessDate, issuedAt)
  const factor = roomsPerPaid(outcomes)
  const changes = priceChanges.filter(row => time(row.effectiveAt) > time(interval.fromAt) && time(row.effectiveAt) < time(interval.toAt))
  const confidence = interval.browse < 20 || interval.paid < 5 ? 'LOW_SAMPLE'
    : changes.length ? 'PRICE_CHANGED_DURING_INTERVAL' : browse?.basis === 'BOOKING_SHARE_PROXY' ? 'PROXY' : 'STANDARD'
  // Use the raw ratio for calculation; display values are rounded only at the boundary.
  const latestRate = interval.status === 'READY' ? amount(interval.paid, interval.browse) : null
  const forecast = project(browse, latestRate, factor, pmsInput, hour, confidence, interval.status)
  const historicalRate = currentUsable ? historicalPaidRate(days, businessDate, hour) : null
  const withWeather = currentUsable
    ? matchedWeatherPlan(observed, asOfRain(weather, issuedAtFor(businessDate, hour, issuedAt)), businessDate, hour, current.browse) : null
  return {
    status: forecast.expectedOccupancy !== null ? 'READY' : currentUsable ? 'PARTIAL' : 'WAITING',
    interval, forecast, priceChangesInInterval: changes,
    variants: {
      latest: forecast,
      historical: historicalRate === null ? null : project(browse, historicalRate, factor, pmsInput, hour, 'HISTORICAL', 'READY'),
      weather: !withWeather || latestRate === null ? null : project(withWeather, latestRate, factor, pmsInput, hour, confidence, 'READY'),
    },
  }
}

export function summarizeHourlyOperatingCheck({ date, slot, history = [] } = {}) {
  const { hour, current, pms, forecast } = slot ?? {}
  if (!validDate(date) || !Number.isInteger(hour) || hour < 1 || hour > 23
    || current?.period !== 'LIVE' || snapshotProblem(current, date, hour)) return null

  const funnel = (snapshot) => {
    const { exposure, browse, paid } = snapshot
    const exposureRate = amount(browse, exposure)
    const paidRate = amount(paid, browse)
    return { exposure, browse, paid,
      exposureRate: exposureRate === null ? null : round(exposureRate),
      paidRate: paidRate === null ? null : round(paidRate) }
  }
  const offset = time(current.sourceAt) - slotTime(date, hour)
  const comparable = history.flatMap(day => {
    if (!validDate(day?.date) || day.date >= date) return []
    const snapshot = day.slots?.find(item => item.hour === hour)?.current
    if (snapshot?.period !== 'LIVE' || snapshotProblem(snapshot, day.date, hour)) return []
    const sourceOffset = time(snapshot.sourceAt) - slotTime(day.date, hour)
    if (Math.abs(sourceOffset - offset) > 10 * 60_000) return []
    return [{ date: day.date, ...funnel(snapshot) }]
  })
  const cohort = chooseHistory(comparable, date).rows
  const reference = [...cohort].sort((a, b) => b.date.localeCompare(a.date))[0] ?? null

  const validInventory = validPms(pms, date, hour) && pms.available <= pms.capacity
  const roomsToFull = validInventory ? pms.capacity - pms.sold : null
  const sellableToFull = roomsToFull === null ? null : Math.min(roomsToFull, pms.available)
  const remainingRoomGap = roomsToFull !== null && finite(forecast?.remainingRooms)
    ? round(Math.max(0, roomsToFull - forecast.remainingRooms)) : null
  const factor = forecast?.roomsPerPaid
  const paidOrdersNeeded = roomsToFull === 0 ? 0
    : roomsToFull !== null && sellableToFull === roomsToFull && finite(factor) && factor > 0
      ? Math.ceil(roomsToFull / factor) : null
  const browse = forecast?.remainingBrowse
  const requiredPaidRate = paidOrdersNeeded !== null && finite(browse) && browse > 0
    ? round(paidOrdersNeeded / browse * 100) : null
  return { hour, cutoffAt: current.sourceAt, funnel: funnel(current), reference, comparableDays: cohort.length,
    roomsToFull, sellableToFull, remainingRoomGap, paidOrdersNeeded, requiredPaidRate,
    lowSample: forecast?.confidence === 'LOW_SAMPLE', browseProxy: forecast?.browseBasis === 'BOOKING_SHARE_PROXY' }
}

export function summarizeForecastAccuracy(days, { methods = ['historical', 'latest', 'weather'] } = {}) {
  const keys = [...new Set(methods)]
  const samples = keys.length ? days.flatMap(day => {
    if (!validFinal(day.final) || !validDate(day.date)) return []
    const actualOccupancy = day.final.sold / day.final.capacity * 100
    return (day.slots ?? []).flatMap(slot => {
      const forecasts = keys.map(key => slot.variants?.[key] ?? (key === 'latest' ? slot.forecast : null))
      if (!forecasts.every(item => finite(item?.expectedSold) && finite(item?.expectedOccupancy))) return []
      return [{ date: day.date, hour: slot.hour, errors: forecasts.map(item => ({
        rooms: item.expectedSold - day.final.sold, occupancy: item.expectedOccupancy - actualOccupancy,
      })) }]
    })
  }) : []
  const metrics = rows => keys.map((key, i) => {
    const mean = (metric, absolute) => rows.length ? round(rows.reduce((sum, row) => {
      const error = row.errors[i][metric]
      return sum + (absolute ? Math.abs(error) : error)
    }, 0) / rows.length) : null
    return {
      key, maeRooms: mean('rooms', true), maeOccupancy: mean('occupancy', true),
      biasRooms: mean('rooms', false), biasOccupancy: mean('occupancy', false),
    }
  })
  return {
    pairedDays: new Set(samples.map(sample => sample.date)).size,
    pairedSamples: samples.length,
    models: metrics(samples),
    byHour: [...new Set(samples.map(sample => sample.hour))].sort((a, b) => a - b).map(hour => {
      const rows = samples.filter(sample => sample.hour === hour)
      return { hour, pairedSamples: rows.length, models: metrics(rows) }
    }),
  }
}
