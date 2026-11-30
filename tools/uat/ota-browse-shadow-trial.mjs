import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { calculateBrowseShadowForecast } from './ota-browse-shadow-model.mjs'

const DAY = 86_400_000
const HOUR = DAY / 24
const businessDays = 14
const firstHour = 12
const hours = Array.from({ length: 12 }, (_, index) => firstHour + index)
const midnight = date => Date.parse(`${date}T00:00:00+08:00`)
const chinaDate = at => new Date(+at + 8 * HOUR).toISOString().slice(0, 10)
const addDays = (date, days) => chinaDate(midnight(date) + days * DAY)
const validDate = date => typeof date === 'string' && Number.isFinite(midnight(date)) && chinaDate(midnight(date)) === date
const count = value => Number.isSafeInteger(value) && value >= 0 && value <= 10_000_000
const decimal = value => Number.isFinite(value) && value >= 0 ? value : null
const round = value => Math.round(value * 100) / 100
const validClose = (record, date, at) => record?.businessDate === date && count(record.browse)
  && Date.parse(record.verifiedAt) >= midnight(date) + DAY && Date.parse(record.verifiedAt) <= at
const blankDay = () => ({ close: null, forecasts: {} })
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function comparisons(day) {
  return hours.map(hour => {
    const prediction = day.forecasts[hour]
    const baseline = prediction?.baseline ?? null
    const candidate = prediction?.candidate?.remainingBrowse ?? null
    const net = prediction && day.close ? day.close.browse - prediction.cumulativeBrowse : null
    const actualRemaining = count(net) ? net : null
    const error = value => value !== null && actualRemaining !== null ? round(value - actualRemaining) : null
    return { hour, issuedAt: prediction?.issuedAt ?? null, baseline, candidate, actualRemaining,
      baselineError: error(baseline), candidateError: error(candidate) }
  })
}

const paired = row => row.baselineError !== null && row.candidateError !== null

function scores(rows) {
  const matched = rows.filter(paired)
  const mean = (key, transform) => matched.length
    ? round(matched.reduce((sum, row) => sum + transform(row[key]), 0) / matched.length) : null
  return {
    pairs: matched.length,
    baselineMae: mean('baselineError', Math.abs), candidateMae: mean('candidateError', Math.abs),
    baselineBias: mean('baselineError', value => value), candidateBias: mean('candidateError', value => value),
  }
}

export function createBrowseShadowTrial({ path, readClose, now = () => new Date(), onError = () => {} }) {
  let state
  let settling = false
  let lastAttempt = null
  const get = () => {
    if (state || !path || !existsSync(path)) return state
    try {
      const value = JSON.parse(readFileSync(path, 'utf8'))
      if (value?.version !== 1 || !validDate(value.startDate)
        || !record(value.seedCloses) || !record(value.days)
        || !Object.entries(value.days).every(([date, day]) => validDate(date) && record(day)
          && record(day.forecasts) && (day.close === null || validClose(day.close, date, +new Date(now()))))) {
        throw new Error('OTA_BROWSE_TRIAL_STATE_INVALID')
      }
      state = value
    } catch { onError(new Error('OTA_BROWSE_TRIAL_STATE_INVALID')) }
    return state
  }
  const inTrial = (trial, date) => date >= trial.startDate && date < addDays(trial.startDate, businessDays)
  const saveDay = (date, day) => {
    const next = { ...get(), days: { ...get().days, [date]: day } }
    const temporary = `${path}.${randomUUID()}.tmp`
    try {
      writeFileSync(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' })
      renameSync(temporary, path)
      state = next
    } finally { rmSync(temporary, { force: true }) }
  }
  const capture = ({ date, slot, slotsForDate }) => {
    if (!hours.includes(slot?.hour) || slot?.current?.period !== 'LIVE' || !count(slot.current.browse)) return
    const trial = get()
    if (!trial || !inTrial(trial, date)) return
    const day = trial.days[date] ?? blankDay()
    if (day.forecasts[slot.hour]) return
    const issued = Date.parse(slot.issuedAt)
    const cutoff = midnight(date) + slot.hour * HOUR
    if (issued < cutoff || issued > cutoff + 19 * 60_000 || !Number.isFinite(issued)) return
    const finals = { ...trial.seedCloses, ...Object.fromEntries(Object.entries(trial.days)
      .filter(([, day]) => day.close).map(([key, day]) => [key, day.close])) }
    const history = Object.entries(finals).filter(([key, value]) => validDate(key) && key < date && validClose(value, key, issued))
      .map(([key, final]) => ({ date: key, slots: slotsForDate(key), final }))
    const candidate = calculateBrowseShadowForecast({ date, hour: slot.hour, issuedAt: slot.issuedAt, slots: slotsForDate(date), history })
    saveDay(date, { ...day, forecasts: { ...day.forecasts, [slot.hour]: { issuedAt: slot.issuedAt,
      cumulativeBrowse: slot.current.browse, baseline: decimal(slot.forecast?.remainingBrowse), candidate } } })
  }
  const tick = async () => {
    if (!readClose || settling) return
    const at = +new Date(now())
    const today = chinaDate(at)
    const elapsed = at - midnight(today)
    const hour = Math.floor(elapsed / HOUR)
    const minute = Math.floor(elapsed % HOUR / 60_000)
    if (hour < 9 || hour % 2 === 0 || minute < 36 || minute > 48) return
    const key = `${today}T${hour}`
    if (key === lastAttempt) return
    const yesterday = addDays(today, -1)
    settling = true
    try {
      const trial = get()
      if (!trial || !inTrial(trial, yesterday) || trial.days[yesterday]?.close) return
      lastAttempt = key
      const report = await readClose({ date: yesterday })
      const verifiedAt = new Date(now()).toISOString()
      const observation = Date.parse(report?.observedAt)
      if (report?.businessDate !== yesterday || report.source !== 'MEITUAN_OFFICIAL_YESTERDAY_FUNNEL'
        || !count(report.browse) || !Number.isFinite(observation)
        || chinaDate(observation) !== today || observation > Date.parse(verifiedAt)) {
        throw new Error('OTA_BROWSE_TRIAL_CLOSE_UNVERIFIED')
      }
      const day = get().days[yesterday] ?? blankDay()
      if (Object.values(day.forecasts).some(prediction => prediction.cumulativeBrowse > report.browse)) {
        throw new Error('OTA_BROWSE_TRIAL_CLOSE_BELOW_SNAPSHOT')
      }
      saveDay(yesterday, { ...day, close: { businessDate: yesterday, browse: report.browse,
        observedAt: report.observedAt, verifiedAt, source: report.source } })
    } catch (error) { onError(error) }
    finally { settling = false }
  }
  const view = date => {
    const trial = get()
    if (!trial) return null
    const today = chinaDate(now())
    const endDate = addDays(trial.startDate, businessDays - 1)
    const elapsedDays = Math.min(businessDays, Math.max(0, (midnight(today) - midnight(trial.startDate)) / DAY))
    const entries = Object.entries(trial.days).filter(([date]) => inTrial(trial, date))
    const verifiedDays = entries.filter(([, day]) => day.close).length
    const sets = entries.map(([, day]) => comparisons(day))
    const completeDays = sets.filter(rows => rows.every(paired)).length
    const rows = sets.flat()
    const saved = trial.days[date] ?? blankDay()
    let status = 'RUNNING'
    if (today < trial.startDate) status = 'SCHEDULED'
    else if (today > endDate) {
      if (completeDays === businessDays) status = 'COMPLETE'
      else if (today === addDays(endDate, 1) && !trial.days[endDate]?.close) status = 'RECONCILING'
      else status = 'INCOMPLETE'
    }
    return {
      startDate: trial.startDate, endDate, businessDays, elapsedDays, verifiedDays, completeDays, status,
      day: inTrial(trial, date) ? { date, actualBrowse: saved.close?.browse ?? null, verifiedAt: saved.close?.verifiedAt ?? null,
        rows: comparisons(saved) } : null,
      metrics: { overall: scores(rows), byHour: hours.map(hour => ({ hour, ...scores(rows.filter(row => row.hour === hour)) })) },
    }
  }
  return { capture, tick, view }
}
