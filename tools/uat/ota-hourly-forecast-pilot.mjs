import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { calculateHourlyForecast, summarizeForecastAccuracy, summarizeHourlyOperatingCheck } from './ota-hourly-forecast-model.mjs'

export const HOURLY_FORECAST_HOTEL_ID = '6a3cc0e8-7915-45dd-abe2-52aba7ae6ab9'
export const HOURLY_FORECAST_TENANT_ID = '10000000-0000-4000-8000-000000000001'
const DAY = 86_400_000
const HOUR = 3_600_000
const MINUTE = 60_000
const calendarDate = date => new Date(+date + 8 * HOUR).toISOString().slice(0, 10)
const midnightFor = date => Date.parse(`${date}T00:00:00+08:00`)
const clockLabel = hour => `${String(hour).padStart(2, '0')}:00`
const validDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)
  && Number.isFinite(midnightFor(date)) && calendarDate(midnightFor(date)) === date
const count = x => Number.isSafeInteger(x) && x >= 0 && x <= 10_000_000
const reason = (e, fallback) => /^(?:OTA_CLOUD|MEITUAN_DATA|OTA_HOURLY)_[A-Z0-9_]{1,75}$/.test(e?.message ?? '') ? e.message : fallback
const verifiedCurrent = current => current?.period === 'LIVE' ? current : null
const publicSlot = ({ unverifiedCurrent, ...slot }) => slot.current && !verifiedCurrent(slot.current)
  ? { ...slot, current: null, inputStatus: 'OTA_HOURLY_MEITUAN_PERIOD_UNVERIFIED', interval: null,
      forecast: null, variants: null, nextCheck: null }
  : slot
const shanghaiTime = iso => new Date(Date.parse(iso) + 8 * HOUR).toISOString().replace('T', ' ').slice(0, 16)
const difference = (prediction, actual) => Number.isFinite(prediction) && Number.isFinite(actual)
  ? Math.round((prediction - actual) * 100) / 100 : null
const roomCount = value => Number.isSafeInteger(value) && Math.abs(value) <= 10_000 ? value : null

function periodCheck(hour, previous, actualPaid, saved, roomActivity) {
  const predictedPaid = previous?.forecast?.nextHourPaid ?? null
  const predictedRooms = saved?.predictedRooms ?? previous?.forecast?.nextHourRooms ?? null
  // A newer export may revise a count or move the hour back to pending.
  const actualRooms = roomCount(roomActivity === undefined ? saved?.actualRooms : roomActivity)
  if ([predictedPaid, actualPaid, predictedRooms, actualRooms].every(value => value === null)) return null
  return {
    hour, predictedRooms, actualRooms, errorRooms: difference(predictedRooms, actualRooms),
    predictedPaid, actualPaid, errorPaid: difference(predictedPaid, actualPaid),
  }
}

export function createHourlyWeatherReader({ host, apiKey, fetchImpl = globalThis.fetch, now = () => new Date() } = {}) {
  if (!/^[a-z0-9-]{1,55}\.qweatherapi\.com$/i.test(host ?? '') || !apiKey) return null
  const read = async (kind, query = '') => {
    // Guiyang city reference point. The key never leaves this approved HTTPS origin.
    const res = await fetchImpl(`https://${host}/weather/v1/${kind}/26.65/106.63?lang=zh${query}`, {
      headers: { 'X-QW-Api-Key': apiKey }, redirect: 'error', signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) throw new Error('OTA_HOURLY_WEATHER_UNAVAILABLE')
    const raw = await res.text()
    if (raw.length > 300_000) throw new Error('OTA_HOURLY_WEATHER_INVALID')
    return JSON.parse(raw)
  }
  return async ({ date, cutoff }) => {
    const [currentResult, forecastResult] = await Promise.allSettled([read('current'), read('hourly', '&hours=24')])
    const asOf = new Date(now())
    const measured = currentResult.status === 'fulfilled' ? currentResult.value : null
    const forecast = forecastResult.status === 'fulfilled' ? forecastResult.value : null
    const t = Date.parse(measured?.validTime)
    const numberIn = (value, min, max) => typeof value === 'number' && value >= min && value <= max ? value : null
    const rainfall = row => row?.precipitation?.amount?.unit === 'mm' ? numberIn(row.precipitation.amount.value, 0, 2000) : null
    const currentValid = Number.isFinite(t) && t >= cutoff - HOUR && t <= +asOf + MINUTE
    const last = midnightFor(date) + DAY
    const seen = new Set()
    const remaining = (Array.isArray(forecast?.hours) ? forecast.hours.slice(0, 24) : []).flatMap(row => {
      const time = Date.parse(row?.forecastTime)
      const rainMm = rainfall(row)
      const rainProbability = numberIn(row?.precipitation?.probability, 0, 1)
      if (!Number.isFinite(time) || time < cutoff || time >= last || seen.has(time)
        || (rainMm === null && rainProbability === null)) return []
      seen.add(time)
      return [{ at: new Date(time).toISOString(), rainMm, rainProbability }]
    }).sort((a, b) => a.at.localeCompare(b.at))
    if (!currentValid && !remaining.length) return null
    const attributions = [...new Set([measured, forecast].flatMap(row =>
      Array.isArray(row?.metadata?.attributions) ? row.metadata.attributions : []))]
      .filter(value => typeof value === 'string' && /^https:\/\/[a-zA-Z0-9./_-]{1,200}$/.test(value)).slice(0, 10)
    const rainy = remaining.some(row => (row.rainMm ?? 0) > 0 || (row.rainProbability ?? 0) >= 0.5)
    return { asOf: asOf.toISOString(), observedAt: currentValid ? new Date(t).toISOString() : null,
      condition: currentValid && typeof measured.condition?.text === 'string' ? measured.condition.text.slice(0, 40) : null,
      temperature: currentValid && measured?.temperature?.unit === '°C' ? numberIn(measured.temperature.value, -70, 65) : null,
      rainMm: currentValid ? rainfall(measured) : null,
      remainingRain: rainy ? true : remaining.length >= (last - cutoff) / HOUR ? false : null,
      remaining, attributions }
  }
}

const nearestPms = (candidate, cutoff, limitMs) => {
  if (!candidate || !count(candidate.sold) || !count(candidate.available) || !count(candidate.capacity)
    || candidate.capacity === 0 || candidate.sold > candidate.capacity || candidate.available > candidate.capacity
    || !Number.isFinite(Date.parse(candidate.observedAt))
    || (cutoff !== null && Math.abs(Date.parse(candidate.observedAt) - cutoff) > limitMs)) return null
  const { sold, capacity, available, observedAt } = candidate
  return { sold, capacity, available, observedAt, occupancy: Math.round(sold / capacity * 10_000) / 100 }
}

const liveForCutoff = (live, date, hour, at) => {
  const cutoff = midnightFor(date) + hour * HOUR
  const sourceAt = Date.parse(live?.sourceUpdatedAt)
  const seenAt = Date.parse(live?.observedAt)
  if (!verifiedCurrent(live) || live.businessDate !== date || ![live.exposure, live.browse, live.paid].every(count)
    || !Number.isFinite(sourceAt) || !Number.isFinite(seenAt)
    || sourceAt > seenAt + MINUTE || seenAt > at + MINUTE
    || sourceAt < cutoff - 15 * MINUTE || sourceAt > cutoff + 10 * MINUTE) return null
  return { hour, period: 'LIVE', sourceAt: new Date(sourceAt).toISOString(), observedAt: new Date(seenAt).toISOString(),
    exposure: live.exposure, browse: live.browse, paid: live.paid }
}

const roomNightsForCutoff = (report, date, hour, at) => {
  const cutoff = midnightFor(date) + hour * HOUR
  const sourceAt = Date.parse(report?.sourceUpdatedAt)
  const observedAt = Date.parse(report?.observedAt)
  if (!verifiedCurrent(report) || report.businessDate !== date || !count(report.sold) || !count(report.stayed)
    || !Number.isFinite(observedAt) || !Number.isFinite(sourceAt) || sourceAt > observedAt
    || observedAt > at + MINUTE || calendarDate(sourceAt) !== date
    || sourceAt < cutoff - 15 * MINUTE || sourceAt > cutoff + 10 * MINUTE) return null
  return { sold: report.sold, stayed: report.stayed, sourceAt: new Date(sourceAt).toISOString() }
}

const roomNightInterval = (previous, current) => {
  if (!previous || !current || Date.parse(previous.sourceAt) >= Date.parse(current.sourceAt)) return null
  const sold = current.sold - previous.sold
  const stayed = current.stayed - previous.stayed
  return { sold, stayed, gapChange: sold - stayed, fromAt: previous.sourceAt, toAt: current.sourceAt }
}

export function verifiedMeituanDayClose(report, date, at) {
  if (!validDate(date) || report?.businessDate !== date || report?.verified !== true
    || report.source !== 'MEITUAN_OFFICIAL_DAY_REPORT'
    || ![report.exposure, report.browse, report.paid, report.sold, report.stayed].every(count)) return null
  const observed = Date.parse(report.observedAt)
  const verified = Date.parse(report.verifiedAt)
  return observed >= midnightFor(date) + DAY && verified >= observed && verified <= at ? report : null
}

const closingFunnelInterval = (final, previous) => {
  if (!final || !verifiedCurrent(previous) || Date.parse(final.observedAt) <= Date.parse(previous.sourceAt)) return null
  const exposure = final.exposure - previous.exposure
  const browse = final.browse - previous.browse
  const paid = final.paid - previous.paid
  if ([exposure, browse, paid].some(value => !count(value))) return null
  const rate = (part, total) => total > 0 && part <= total ? Math.round(part * 10_000 / total) / 100 : null
  const paidRate = rate(paid, browse)
  return { exposure, browse, paid, exposureRate: rate(browse, exposure), paidRate,
    status: paidRate !== null ? 'READY' : browse === 0 ? 'NO_BROWSE_BASE' : 'FUNNEL_CONVERSION_UNVERIFIED',
    fromAt: previous.sourceAt, toAt: final.observedAt }
}

const withoutRoomForecast = forecast => forecast ? { ...forecast, remainingRooms: null, expectedSold: null,
  expectedOccupancy: null, nextHourRooms: null, confidence: 'UNAVAILABLE' } : forecast

const withPmsEvidence = (slot, candidate, date) => {
  const pms = nearestPms(candidate, midnightFor(date) + slot.hour * HOUR, 10 * MINUTE)
  if (!pms || (slot.pms && Date.parse(slot.pms.observedAt) !== Date.parse(pms.observedAt))) return slot
  if (!slot.pms) return { ...slot, pms, pmsRecoveredForStayDate: true,
    pmsPreviousBusinessDate: candidate.sourceBusinessDate !== date ? candidate.sourceBusinessDate : null }
  if (['sold', 'capacity', 'available'].every(key => pms[key] === slot.pms[key])) return slot
  return { ...slot, pms, pmsBasisCorrected: true, inputStatus: 'OTA_HOURLY_PMS_BASIS_CORRECTED',
    forecast: withoutRoomForecast(slot.forecast),
    variants: slot.variants ? Object.fromEntries(Object.entries(slot.variants).map(([key, item]) => [key, withoutRoomForecast(item)])) : slot.variants }
}

const verifiedPmsClose = (record, evidence) => record && evidence && Date.parse(record.observedAt) === Date.parse(evidence.observedAt)
  ? { ...record, ...nearestPms(evidence, null) } : record

const readBooking = (booking, at) => {
  const sourceAt = Date.parse(booking?.observedAt)
  if (booking?.period !== 'LAST_7_DAYS' || !Number.isFinite(sourceAt)
    || sourceAt > at + MINUTE || at - sourceAt > DAY || booking.hours?.length !== 24) return null
  const values = [...booking.hours].sort((a, b) => a.hour - b.hour)
  if (!values.every((row, i) => row.hour === i && Number.isFinite(row.ownPercent) && row.ownPercent >= 0 && row.ownPercent <= 100
    && Number.isFinite(row.peerPercent) && row.peerPercent >= 0 && row.peerPercent <= 100)) return null
  if (['ownPercent', 'peerPercent'].some(key => Math.abs(values.reduce((n, row) => n + row[key], 0) - 100) > 0.5)) return null
  return { period: 'LAST_7_DAYS', observedAt: new Date(sourceAt).toISOString(), hours: values.map(({ hour, ownPercent, peerPercent }) => ({ hour, ownPercent, peerPercent })) }
}

const load = path => {
  if (!path || !existsSync(path)) return { version: 1, days: {} }
  const state = JSON.parse(readFileSync(path, 'utf8'))
  if (state?.version !== 1 || !state.days || typeof state.days !== 'object' || Array.isArray(state.days)) {
    throw new Error('OTA_HOURLY_STATE_INVALID')
  }
  return state
}

const persist = (path, state) => {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const scratch = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(scratch, JSON.stringify(state), { mode: 0o600, flag: 'wx' })
    renameSync(scratch, path)
  } finally { rmSync(scratch, { force: true }) }
}

export function formatHourlyForecastMessage(date, slot, hotelName = '门店') {
  if (slot?.forecast?.expectedOccupancy == null || slot?.forecast?.remainingRooms == null) return null
  const { hour, interval, pms, forecast, weather, nextCheck } = slot
  const lastPrice = slot.priceChangesInInterval?.at(-1)
  return [
    `【009 ${hotelName}｜美团整点经营预测】${date} ${clockLabel(hour)}`,
    `预计收盘出租率 ${forecast.expectedOccupancy}%｜美团预计再净售 ${forecast.remainingRooms} 间`,
    `PMS 当前 ${pms.sold}/${pms.capacity} 间｜剩余可售 ${pms.available} 间`,
    `${clockLabel(hour - 1)}–${clockLabel(hour)} 曝光 ${interval.exposure}｜新增浏览 ${interval.browse}｜支付 ${interval.paid}`,
    `曝光→浏览 ${interval.exposureRate == null ? '—' : interval.exposureRate + '%'}｜浏览→支付 ${interval.paidRate}%`,
    `剩余预计 ${forecast.remainingBrowse} 人浏览 → ${forecast.remainingPaid} 单支付`,
    nextCheck?.actualRooms == null ? null : `上一轮美团净售对账｜预测 ${nextCheck.predictedRooms} 间｜实际 ${nextCheck.actualRooms} 间`,
    lastPrice ? `调价 ${shanghaiTime(lastPrice.effectiveAt)}｜${lastPrice.roomType} ¥${lastPrice.oldPrice} → ¥${lastPrice.newPrice}。下一完整时段复核。` : null,
    weather?.condition ? `贵阳 ${weather.condition}${weather.temperature == null ? '' : ` ${weather.temperature}°C`}` : null,
    weather?.condition && weather.attributions?.length ? `天气来源 ${weather.attributions.join(' ')}` : null,
    `平台更新 ${shanghaiTime(slot.current.sourceAt)} 北京时间`,
    '预计出租率基于 PMS 当前全渠道已售及美团预计增量。',
  ].filter(Boolean).join('\n')
}

export function createHourlyForecastPilot({ path, automaticCapture = false, captureRoomNights = false, weatherConfigured = false, wecomEnabled = false,
  readHotelName = () => '门店',
  roomCalibrationConfigured = false, now = () => new Date(), readMeituan, readPms, readFinal, readWeather,
  readRoomCalibration, readRoomActivity = () => null, readRoomNightEvidence = () => null,
  readMeituanDayClose = () => null, readPmsEvidence = () => null, browseTrial, send, onError = () => {} }) {
  let state
  let running = false
  let lastAttemptAt = 0
  let lastBackfillDate = null
  const getState = () => state ??= load(path)
  const getDay = date => getState().days[date] ?? { slots: [], priceChanges: [], close: { midnight: null, final: null } }
  const save = (date, day) => {
    if (!path) throw new Error('OTA_HOURLY_STORAGE_UNAVAILABLE')
    const next = { version: 1, days: { ...getState().days, [date]: day } }
    const keep = new Date(now())
    keep.setUTCMonth(keep.getUTCMonth() - 48)
    const earliest = calendarDate(keep)
    for (const existing of Object.keys(next.days)) if (existing < earliest) delete next.days[existing]
    persist(path, next)
    state = next
  }
  const validPmsEvidence = (evidence, date, day) => {
    const beginning = midnightFor(date)
    const hours = Object.fromEntries(day.slots.flatMap(slot => {
      const candidate = evidence?.hours?.[slot.hour]
      const pms = nearestPms(candidate, beginning + slot.hour * HOUR, 10 * MINUTE)
      if (!pms || (slot.pms && Date.parse(slot.pms.observedAt) !== Date.parse(pms.observedAt))) return []
      return [[slot.hour, { ...pms, sourceBusinessDate: candidate.sourceBusinessDate ?? null }]]
    }))
    const close = name => {
      const saved = day.close?.[name], candidate = evidence?.[name]
      return saved && candidate && Date.parse(saved.observedAt) === Date.parse(candidate.observedAt)
        ? nearestPms(candidate, null) : null
    }
    return { hours, midnight: close('midnight'), final: close('final') }
  }
  const pmsEvidenceForDay = (date, day) => {
    const cached = validPmsEvidence(day.pmsEvidence, date, day)
    const fresh = validPmsEvidence(readPmsEvidence({ date, slots: day.slots, close: day.close }), date, day)
    return { hours: { ...cached.hours, ...fresh.hours },
      midnight: fresh.midnight ?? cached.midnight, final: fresh.final ?? cached.final }
  }
  const cachePmsEvidence = date => {
    const day = getState().days[date]
    if (!day) return
    const evidence = pmsEvidenceForDay(date, day)
    if (!Object.keys(evidence.hours).length && !evidence.midnight && !evidence.final) return
    if (JSON.stringify(evidence) !== JSON.stringify(day.pmsEvidence)) save(date, { ...day, pmsEvidence: evidence })
  }
  const verifiedPmsForDay = (date, day) => {
    const evidence = pmsEvidenceForDay(date, day)
    return {
      slots: day.slots.map(publicSlot).map(slot => withPmsEvidence(slot, evidence?.hours?.[slot.hour], date)),
      close: { midnight: verifiedPmsClose(day.close.midnight, evidence?.midnight),
        final: verifiedPmsClose(day.close.final, evidence?.final) },
    }
  }
  const historyBefore = date => Object.entries(getState().days)
    .filter(([d, entry]) => d < date && entry.close?.final)
    .sort(([a], [b]) => a.localeCompare(b)).slice(-60)
    .map(([d, entry]) => {
      const { slots, close } = verifiedPmsForDay(d, entry)
      return { date: d, slots, final: close.final, outcome: entry.outcome }
    })
  const view = (date = calendarDate(now())) => {
    if (!validDate(date) || date > calendarDate(now())) throw new Error('OTA_HOURLY_DATE_INVALID')
    const day = getDay(date)
    const checked = verifiedPmsForDay(date, day)
    const history = historyBefore(calendarDate(now()))
    if (checked.close.final && !history.some(value => value.date === date)) {
      history.push({ date, slots: checked.slots, final: checked.close.final })
    }
    const full = summarizeForecastAccuracy(history)
    const metrics = full.pairedSamples ? full : summarizeForecastAccuracy(history, { methods: ['historical', 'latest'] })
    const evidence = readRoomNightEvidence({ date })
    const viewedAt = +new Date(now())
    const publicSlots = checked.slots.map(slot => ({ ...slot,
      roomNights: slot.roomNights ?? roomNightsForCutoff(evidence?.[slot.hour], date, slot.hour, viewedAt) }))
    const byHour = new Map(publicSlots.map(slot => [slot.hour, slot]))
    const roomActivity = readRoomActivity({ date })
    const roomNightGapTotals = []
    let previousRoomNightSlot = null
    const slots = publicSlots.map(slot => {
      const previous = byHour.get(slot.hour - 1)
      if (slot.roomNights) {
        if (previousRoomNightSlot && slot.hour > previousRoomNightSlot.hour + 1) {
          const total = roomNightInterval(previousRoomNightSlot.roomNights, slot.roomNights)
          if (total) roomNightGapTotals.push({ fromHour: previousRoomNightSlot.hour, toHour: slot.hour, ...total })
        }
        previousRoomNightSlot = slot
      }
      const savedCheck = previous?.pmsBasisCorrected && slot.nextCheck
        ? { ...slot.nextCheck, predictedRooms: null } : slot.nextCheck
      return { ...slot, roomNightInterval: roomNightInterval(previous?.roomNights, slot.roomNights),
        nextCheck: slot.hour === 0 ? null : periodCheck(slot.hour, previous,
          slot.interval?.paid ?? null, savedCheck, roomActivity?.[slot.hour]) }
    })
    const last = byHour.get(23)
    const finalMeituan = verifiedMeituanDayClose(readMeituanDayClose({ date }), date, viewedAt)
    const closingInterval = closingFunnelInterval(finalMeituan, last?.current)
    const closingRoomNightInterval = roomNightInterval(last?.roomNights, finalMeituan
      ? { sold: finalMeituan.sold, stayed: finalMeituan.stayed, sourceAt: finalMeituan.observedAt } : null)
    const finalPaid = finalMeituan?.paid ?? day.close.final?.paid
    const closingPaid = count(finalPaid) && count(last?.current?.paid) && finalPaid >= last.current.paid
      ? finalPaid - last.current.paid : null
    const closingCheck = periodCheck(24, last, closingPaid, null, roomActivity?.[24])
    const operatingCheck = summarizeHourlyOperatingCheck({ date, slot: slots.at(-1), history })
    let browseTrialView = null
    try { browseTrialView = browseTrial?.view(date) ?? null }
    catch { onError('OTA_BROWSE_TRIAL_VIEW_FAILED') }
    return { businessDate: date, state: path ? (slots.some(slot => slot.current) ? 'READY' : 'WARMING_UP') : 'DISABLED',
      slots, closingCheck, closingInterval, closingRoomNightInterval, roomNightGapTotals, roomActivity, operatingCheck,
      priceChanges: day.priceChanges, close: checked.close, metrics, browseTrial: browseTrialView,
      capabilities: { automaticCapture, weatherConfigured, wecomEnabled, roomCalibrationConfigured } }
  }
  const recordPrice = input => {
    const roomType = typeof input?.roomType === 'string' ? input.roomType.trim() : ''
    const oldPrice = input?.oldPrice
    const newPrice = input?.newPrice
    const effective = typeof input?.effectiveAt === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(input.effectiveAt)
      ? Date.parse(input.effectiveAt) : NaN
    const validPrice = value => typeof value === 'number' && Number.isFinite(value) && value >= 0.01 && value <= 99_999
      && Math.abs(Math.round(value * 100) - value * 100) < 0.000001
    const at = new Date(now())
    if (!roomType || roomType.length > 40 || /[<>\u0000-\u001f\u007f]/u.test(roomType)
      || !validPrice(oldPrice) || !validPrice(newPrice) || oldPrice === newPrice
      || !Number.isFinite(effective) || effective > +at + MINUTE || +at - effective > 7 * DAY) {
      throw new Error('OTA_HOURLY_PRICE_INVALID')
    }
    const date = calendarDate(effective)
    const day = getDay(date)
    const effectiveAt = new Date(effective).toISOString()
    const duplicate = day.priceChanges.find(row => row.roomType === roomType && row.oldPrice === oldPrice
      && row.newPrice === newPrice && row.effectiveAt === effectiveAt)
    if (duplicate) return duplicate
    if (day.priceChanges.length >= 200) throw new Error('OTA_HOURLY_PRICE_LIMIT')
    const value = { id: randomUUID(), roomType, oldPrice, newPrice, effectiveAt, recordedAt: at.toISOString() }
    save(date, { ...day, priceChanges: [...day.priceChanges, value].sort((a, b) => a.effectiveAt.localeCompare(b.effectiveAt)) })
    return value
  }
  const roomNightSample = (result, date, hour, at) => {
    const roomNights = roomNightsForCutoff(result?.roomNights, date, hour, at)
    const issue = result?.roomNightsIssue ?? result?.issue
    return { roomNights,
      roomNightsIssue: roomNights ? null : reason(new Error(issue), 'MEITUAN_DATA_ROOM_NIGHTS_CUTOFF_UNVERIFIED') }
  }
  const capture = async (date, hour, at) => {
    const initial = getDay(date)
    const cutoff = midnightFor(date) + HOUR * hour
    const saved = initial.slots.find(slot => slot.hour === hour && verifiedCurrent(slot.current) && slot.pms)
    if (saved) {
      let updated = saved
      if (saved.nextCheck?.actualRooms === null) {
        const actual = roomCount(readRoomActivity({ date })?.[hour])
        if (actual !== null) {
          updated = { ...updated, nextCheck: { ...saved.nextCheck, actualRooms: actual,
            errorRooms: difference(saved.nextCheck.predictedRooms, actual) } }
        }
      }
      if (captureRoomNights && !saved.roomNights && +at <= cutoff + 10 * MINUTE) {
        const result = await Promise.resolve().then(() => readMeituan({ date, hour, includeBooking: false,
          includeRoomNights: true, roomNightsOnly: true }))
          .catch(e => ({ issue: reason(e, 'OTA_HOURLY_PLATFORM_UNAVAILABLE') }))
        const sample = roomNightSample(result, date, hour, +new Date(now()))
        if (sample.roomNights || sample.roomNightsIssue !== saved.roomNightsIssue) updated = { ...updated, ...sample }
      }
      if (updated !== saved) {
        const day = getDay(date)
        save(date, { ...day, slots: day.slots.map(row => row.hour === hour ? updated : row) })
      }
      return null
    }
    const [result, pmsSource, weather] = await Promise.all([
      Promise.resolve().then(() => readMeituan({ date, hour, includeBooking: !readBooking(initial.booking, +at),
        includeRoomNights: captureRoomNights && !initial.slots.find(slot => slot.hour === hour)?.roomNights }))
        .catch(e => ({ issue: reason(e, 'OTA_HOURLY_PLATFORM_UNAVAILABLE') })),
      Promise.resolve().then(() => readPms({ date, cutoff, mode: 'hourly' })).catch(() => null),
      weatherConfigured ? Promise.resolve().then(() => readWeather({ date, cutoff })).catch(() => null) : null,
    ])
    const issued = new Date(now())
    const issuedAt = issued.toISOString()
    const roomOutcomes = readRoomCalibration
      ? await Promise.resolve().then(() => readRoomCalibration({ date, asOf: issuedAt })).catch(() => [])
      : undefined
    const day = getDay(date)
    const existingSlot = day.slots.find(slot => slot.hour === hour)
    const current = verifiedCurrent(existingSlot?.current) ?? liveForCutoff(result?.live, date, hour, +issued)
    const unverifiedCurrent = existingSlot?.unverifiedCurrent
      ?? (existingSlot?.current && !verifiedCurrent(existingSlot.current) ? existingSlot.current : null)
    const pms = existingSlot?.pms ?? nearestPms(pmsSource, cutoff, 10 * MINUTE)
    const booking = readBooking(result?.booking, +issued) ?? readBooking(day.booking, +issued)
    const previous = day.slots.find(slot => slot.hour === hour - 1)
    const previousCurrent = verifiedCurrent(previous?.current)
    const stampedWeather = existingSlot?.weather ?? weather
    const model = calculateHourlyForecast({
      date, hour, previous: previousCurrent, current, pms, history: historyBefore(date), roomOutcomes,
      bookingShares: booking?.hours.map(row => row.ownPercent) ?? null, weather: stampedWeather, issuedAt,
      priceChanges: day.priceChanges,
    })
    const priorPrediction = previousCurrent ? previous?.forecast?.nextHourRooms : null
    const verifiedRooms = Number.isFinite(priorPrediction) ? roomCount(readRoomActivity({ date })?.[hour]) : null
    const nextCheck = Number.isFinite(priorPrediction) ? { hour, predictedRooms: priorPrediction,
      actualRooms: verifiedRooms, errorRooms: difference(priorPrediction, verifiedRooms) } : null
    const inputStatus = !current
      ? (unverifiedCurrent ? 'OTA_HOURLY_MEITUAN_PERIOD_UNVERIFIED' : result?.issue ?? 'OTA_HOURLY_SOURCE_TIME_UNVERIFIED')
      : !pms ? 'OTA_HOURLY_PMS_UNAVAILABLE' : model.status
    const slot = { hour, issuedAt, current, ...(unverifiedCurrent ? { unverifiedCurrent } : {}), pms,
      weather: stampedWeather, inputStatus, interval: model.interval,
      forecast: model.forecast, variants: model.variants, priceChangesInInterval: model.priceChangesInInterval, nextCheck }
    if (captureRoomNights) {
      Object.assign(slot, existingSlot?.roomNights ? { roomNights: existingSlot.roomNights, roomNightsIssue: null }
        : roomNightSample(result, date, hour, +issued))
    }
    const latestDay = getDay(date)
    save(date, { ...latestDay, booking, slots: [...latestDay.slots.filter(row => row.hour !== hour), slot].sort((a, b) => a.hour - b.hour) })
    return { slot, pmsSource }
  }
  const closeDay = async (date, at, touchMidnight) => {
    const day = getDay(date)
    if (!day.slots.length || (day.close.final && day.outcome && day.close.final.browse !== null
      && !day.slots.some(slot => slot.nextCheck?.actualRooms === null))) return
    const cutoff = midnightFor(date) + DAY
    if (touchMidnight && !day.close.midnight) {
      const source = await readPms({ date, cutoff, mode: 'midnight' })
      const midnight = nearestPms(source, cutoff, 15 * MINUTE)
      if (midnight) save(date, { ...getDay(date), close: { ...getDay(date).close, midnight } })
    }
    if (+at < cutoff + 8 * HOUR) return
    const verified = await readFinal({ date, cutoff })
    const provisional = getDay(date).close.midnight
    const finalPms = day.close.final ?? nearestPms(verified?.pms, null)
      ?? (Date.parse(provisional?.observedAt) >= cutoff ? provisional : null)
    if (!finalPms || +new Date(finalPms.observedAt) > +at || verified?.verified !== true) return
    const finalBrowse = count(verified.browse) ? verified.browse : (finalPms.browse ?? null)
    const finalPaid = count(verified.paidOrders) ? verified.paidOrders : (finalPms.paid ?? null)
    const outcome = verified.outcomeVerified === true && finalPaid > 0
      && Number.isSafeInteger(verified.sameNightNetRooms) && Math.abs(verified.sameNightNetRooms) <= 10_000
      ? { paidOrders: finalPaid, sameNightNetRooms: verified.sameNightNetRooms } : day.outcome
    const final = { ...finalPms, browse: finalBrowse, paid: finalPaid, finalizedAt: finalPms.finalizedAt ?? at.toISOString() }
    const slots = getDay(date).slots.map(slot => {
      const actual = verified.hourlyNetRooms?.[slot.hour]
      if (!slot.nextCheck || slot.nextCheck.actualRooms !== null || !Number.isSafeInteger(actual) || Math.abs(actual) > 10_000) return slot
      return { ...slot, nextCheck: { ...slot.nextCheck, actualRooms: actual, errorRooms: difference(slot.nextCheck.predictedRooms, actual) } }
    })
    if (!day.close.final || JSON.stringify(final) !== JSON.stringify(day.close.final)
      || JSON.stringify(outcome) !== JSON.stringify(day.outcome)
      || slots.some((slot, i) => slot !== day.slots[i])) {
      save(date, { ...getDay(date), slots, outcome, close: { ...getDay(date).close, final } })
    }
  }
  const tick = async () => {
    if (!automaticCapture || !path || running) return
    const at = new Date(now())
    const date = calendarDate(at)
    const elapsed = +at - midnightFor(date)
    const hour = Math.floor(elapsed / HOUR)
    const minute = Math.floor((elapsed % HOUR) / MINUTE)
    if (minute < 4 || minute > 19 || +at - lastAttemptAt < 2 * MINUTE) return
    running = true
    lastAttemptAt = +at
    try {
      const yesterday = calendarDate(+at - DAY)
      if ([0, 8, 9, 10, 12, 18, 23].includes(hour)) await closeDay(yesterday, at, hour === 0)
      if (hour === 9 && lastBackfillDate !== date) {
        for (let offset = 2; offset <= 7; offset++) await closeDay(calendarDate(+at - offset * DAY), at, false)
        lastBackfillDate = date
      }
      cachePmsEvidence(yesterday)
      cachePmsEvidence(calendarDate(+at - 2 * DAY))
      const result = await capture(date, hour, at)
      if (browseTrial) {
        try {
          const slot = getDay(date).slots.find(row => row.hour === hour)
          browseTrial.capture({ date, slot, slotsForDate: date => getDay(date).slots })
        } catch { onError('OTA_BROWSE_TRIAL_CAPTURE_FAILED') }
      }
      cachePmsEvidence(date)
      if (wecomEnabled && result?.pmsSource && result.slot.inputStatus === 'READY') {
        const message = formatHourlyForecastMessage(date, result.slot, readHotelName())
        if (message) await send({ date, hour, message, pmsSource: result.pmsSource, slot: result.slot })
      }
    } catch (e) { onError(reason(e, 'OTA_HOURLY_TICK_FAILED')) }
    finally { running = false }
  }
  return { view, recordPrice, tick }
}
