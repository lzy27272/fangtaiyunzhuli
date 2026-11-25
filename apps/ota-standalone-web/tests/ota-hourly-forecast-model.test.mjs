import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateHourlyForecast, summarizeForecastAccuracy, summarizeHourlyOperatingCheck } from '../../../tools/uat/ota-hourly-forecast-model.mjs'

const date = '2026-11-23'
const at = (day, hour, minute = '00') => `${day}T${String(hour).padStart(2, '0')}:${minute}:00+08:00`
const current = { hour: 20, exposure: 2314, browse: 260, paid: 18, sourceAt: at(date, 20) }
const previous = { hour: 19, exposure: 1954, browse: 220, paid: 14, sourceAt: at(date, 19) }
const pms = { capacity: 50, sold: 32, available: 18, observedAt: at(date, 20) }
const input = { date, hour: 20, current, previous, pms }

function day(dayDate, { finalBrowse = 320, rain, asOf = at(dayDate, 19, '50'), confirmed = true } = {}) {
  const slot = {
    hour: 20,
    current: { ...current, sourceAt: at(dayDate, 20) },
    interval: { status: 'READY', browse: 40, paid: 2 },
    weather: rain === undefined ? null : { asOf, remainingRain: rain },
  }
  return {
    date: dayDate,
    slots: [slot, { hour: 21, current: { ...slot.current, hour: 21, browse: 280, sourceAt: at(dayDate, 21) } }],
    final: { sold: 36, capacity: 50, browse: finalBrowse, paid: 20, confirmed },
    outcome: { paidOrders: 20, sameNightNetRooms: 10 },
  }
}

const history = ['2026-11-02', '2026-11-09', '2026-11-16'].map(key => day(key))

test('the confirmed 20:00 scenario uses latest interval rates for same-night rooms and occupancy', () => {
  const change = { roomType: '大床房', effectiveAt: at(date, 19, '35') }
  const forecast = calculateHourlyForecast({ ...input, history, priceChanges: [change] })
  assert.equal(forecast.status, 'READY')
  assert.deepEqual(forecast.interval, {
    status: 'READY', exposure: 360, browse: 40, paid: 4, exposureRate: 11.11, paidRate: 10,
    fromAt: previous.sourceAt, toAt: current.sourceAt,
  })
  assert.equal(forecast.forecast.browseBasis, 'OBSERVED_BROWSE')
  assert.equal(forecast.forecast.browseHistoryScope, 'SAME_WEEKDAY')
  assert.equal(forecast.forecast.remainingBrowse, 60)
  assert.equal(forecast.forecast.remainingPaid, 6)
  assert.equal(forecast.forecast.roomsPerPaid, 0.5)
  assert.equal(forecast.forecast.remainingRooms, 3)
  assert.equal(forecast.forecast.nextHourRooms, 1)
  assert.equal(forecast.forecast.nextHourPaid, 2)
  assert.equal(forecast.forecast.expectedSold, 35)
  assert.equal(forecast.forecast.expectedOccupancy, 70)
  assert.equal(forecast.forecast.confidence, 'LOW_SAMPLE')
  assert.equal(forecast.variants.historical.remainingPaid, 3)
  assert.equal(forecast.variants.weather, null)
  assert.deepEqual(forecast.priceChangesInInterval, [change])
})

test('bookings can supply an explicit browse proxy without inventing a calibration or using same-day facts', () => {
  const shares = [
    4.33, 3.97, 1.44, 0.72, 0.36, 0.36, 0.36, 0.72, 2.89, 4.33, 6.86, 6.14,
    7.58, 7.94, 3.97, 6.86, 6.50, 6.14, 6.14, 4.33, 4.33, 4.69, 3.97, 5.05,
  ]
  const result = calculateHourlyForecast({
    ...input, bookingShares: shares, history: [day(date), day('2026-11-24'), day('2026-11-25')],
  })
  assert.equal(result.status, 'PARTIAL')
  assert.equal(result.forecast.browseBasis, 'BOOKING_SHARE_PROXY')
  assert.equal(result.forecast.remainingBrowse, 57.24)
  assert.equal(result.forecast.remainingPaid, 5.72)
  assert.equal(result.forecast.remainingRooms, null)
  assert.equal(result.forecast.expectedOccupancy, null)
  assert.deepEqual(result.forecast.missing, ['ROOM_ORDER_CALIBRATION_INSUFFICIENT'])
})

test('invalid interval data and stale PMS stay unavailable, genuine zero paid orders remain zero', () => {
  const twoHoursOld = { ...previous, hour: 18, sourceAt: at(date, 18) }
  assert.equal(calculateHourlyForecast({ ...input, previous: twoHoursOld, history }).interval.status, 'FUNNEL_SNAPSHOT_MISSING')
  const stale = { ...current, sourceAt: at(date, 19, '30') }
  assert.equal(calculateHourlyForecast({ ...input, current: stale, history }).interval.status, 'FUNNEL_SOURCE_TIME_MISMATCH')
  const revised = { ...current, paid: 12 }
  assert.equal(calculateHourlyForecast({ ...input, current: revised, history }).interval.status, 'FUNNEL_COUNTER_REVISED')
  const noBrowse = { ...current, browse: previous.browse }
  assert.equal(calculateHourlyForecast({ ...input, current: noBrowse, history }).interval.paidRate, null)
  const noPayments = calculateHourlyForecast({ ...input, current: { ...current, paid: previous.paid }, history })
  assert.equal(noPayments.interval.status, 'READY')
  assert.equal(noPayments.forecast.remainingRooms, 0)
  const stalePms = calculateHourlyForecast({ ...input, pms: { ...pms, observedAt: at(date, 19) }, history })
  assert.equal(stalePms.forecast.expectedOccupancy, null)
  assert.ok(stalePms.forecast.missing.includes('PMS_CURRENT_SLOT_UNAVAILABLE'))
})

test('forecast inventory caps use PMS remaining, while linked negative net sales are bounded by current sold rooms', () => {
  const limited = calculateHourlyForecast({ ...input, pms: { ...pms, available: 1 }, history }).forecast
  assert.equal(limited.remainingRooms, 1)
  assert.equal(limited.expectedOccupancy, 66)
  const negative = history.map(item => ({ ...item, outcome: { paidOrders: 20, sameNightNetRooms: -20 } }))
  const decrement = calculateHourlyForecast({ ...input, pms: { ...pms, sold: 4 }, history: negative }).forecast
  assert.equal(decrement.remainingRooms, -4)
  assert.equal(decrement.expectedOccupancy, 0)
})

test('a verified PMS snapshot remains available when the Meituan sample is missing', () => {
  const result = calculateHourlyForecast({ ...input, current: null, history })
  assert.equal(result.interval.status, 'FUNNEL_SNAPSHOT_MISSING')
  assert.equal(result.forecast.expectedOccupancy, null)
  assert.ok(!result.forecast.missing.includes('PMS_CURRENT_SLOT_UNAVAILABLE'))
})

test('configured calibration excludes duplicated, premature and later-verified report dates', () => {
  const issuedAt = at(date, 20, '05')
  const roomOutcomes = [
    { businessDate: '2026-11-14', verifiedAt: at('2026-11-15', 8) },
    { businessDate: '2026-11-15', verifiedAt: at('2026-11-16', 8) },
    { businessDate: '2026-11-17', verifiedAt: at('2026-11-18', 8) },
    { businessDate: '2026-11-17', verifiedAt: at('2026-11-18', 8) },
    { businessDate: '2026-11-18', verifiedAt: at('2026-11-18', 8) },
    { businessDate: '2026-11-19', verifiedAt: at(date, 21) },
    { businessDate: date, verifiedAt: at('2026-11-24', 8) },
  ].map(row => ({ ...row, paidOrders: 10, sameNightNetRooms: 5 }))
  const waiting = calculateHourlyForecast({ ...input, history, roomOutcomes, issuedAt })
  assert.equal(waiting.forecast.remainingPaid, 6)
  assert.equal(waiting.forecast.roomsPerPaid, null)
  assert.equal(waiting.forecast.expectedOccupancy, null)
  assert.ok(waiting.forecast.missing.includes('ROOM_ORDER_CALIBRATION_INSUFFICIENT'))
})

test('weather variant uses only weather known at issue time and needs observations for both conditions', () => {
  const rainy = history.map(item => day(item.date, { finalBrowse: 340, rain: true }))
  const dry = ['2026-11-03','2026-11-10','2026-11-17'].map(key => day(key, { rain: false }))
  const pairedHistory = [...rainy, ...dry]
  const weather = { asOf: at(date, 20, '03'), remainingRain: true }
  assert.equal(calculateHourlyForecast({ ...input, history: pairedHistory, weather }).variants.weather, null)
  const issued = { ...input, history: pairedHistory, weather, issuedAt: at(date, 20, '04') }
  const model = calculateHourlyForecast(issued)
  assert.equal(model.variants.weather.browseBasis, 'OBSERVED_BROWSE_MATCHED_WEATHER')
  assert.equal(model.variants.weather.browseHistoryScope, 'SAME_DAY_TYPE')
  assert.equal(model.variants.weather.remainingBrowse, 80)
  assert.equal(model.forecast.browseHistoryScope, 'SAME_WEEKDAY')
  assert.equal(calculateHourlyForecast({ ...issued, history: rainy }).variants.weather, null)
  const lateWeatherHistory = [...rainy.map(item => day(item.date, {
    rain: true, finalBrowse: 340, asOf: at(item.date, 20, '30'),
  })), ...dry]
  assert.equal(calculateHourlyForecast({ ...issued, history: lateWeatherHistory }).variants.weather, null)
})

test('accuracy pairs the same cutoff and finalized outcome for all competing variants', () => {
  const score = (expectedSold, expectedOccupancy) => ({ expectedSold, expectedOccupancy })
  const samples = {
    date, final: { capacity: 50, sold: 36 },
    slots: [
      { hour: 20, variants: { latest: score(35, 70), historical: score(34, 68), weather: score(37, 74) } },
      { hour: 21, variants: { latest: score(36, 72), historical: score(37, 74), weather: null } },
    ],
  }
  const provisional = { ...samples, date: '2026-11-24', final: { ...samples.final, confirmed: false } }
  const all = summarizeForecastAccuracy([samples, provisional])
  assert.equal(all.pairedDays, 1)
  assert.equal(all.pairedSamples, 1)
  assert.deepEqual(all.models, [
    { key: 'historical', maeRooms: 2, maeOccupancy: 4, biasRooms: -2, biasOccupancy: -4 },
    { key: 'latest', maeRooms: 1, maeOccupancy: 2, biasRooms: -1, biasOccupancy: -2 },
    { key: 'weather', maeRooms: 1, maeOccupancy: 2, biasRooms: 1, biasOccupancy: 2 },
  ])
  assert.equal(summarizeForecastAccuracy([samples], { methods: ['latest','historical'] }).pairedSamples, 2)
})

test('operating check uses same-cutoff merchant readings and treats the full-house target as a separate scenario', () => {
  const dayData = (day, exposure, browse, paid, minute = '04') => ({
    date: day, slots: [{ hour: 14, current: { hour: 14, period: 'LIVE', exposure, browse, paid, sourceAt: at(day, 14, minute) } }],
  })
  const today = '2026-11-25'
  const slot = { ...dayData(today, 902, 119, 9).slots[0],
    pms: { capacity: 71, sold: 17, available: 56, observedAt: at(today, 14, '02') },
    forecast: { remainingRooms: 4.66, remainingBrowse: 124.18, roomsPerPaid: 0.68,
      confidence: 'LOW_SAMPLE', browseBasis: 'BOOKING_SHARE_PROXY' },
  }
  const result = summarizeHourlyOperatingCheck({ date: today, slot,
    history: [dayData('2026-11-23', 1000, 100, 9, '18'), dayData('2026-11-24', 1184, 160, 9), dayData(today, 900, 900, 900)] })
  assert.equal(result.comparableDays, 1)
  assert.deepEqual(result.funnel, { exposure: 902, browse: 119, paid: 9, exposureRate: 13.19, paidRate: 7.56 })
  assert.deepEqual(result.reference, { date: '2026-11-24', exposure: 1184, browse: 160, paid: 9, exposureRate: 13.51, paidRate: 5.63 })
  assert.equal(result.roomsToFull, 54)
  assert.equal(result.sellableToFull, 54)
  assert.equal(result.remainingRoomGap, 49.34)
  assert.equal(result.paidOrdersNeeded, 80)
  assert.equal(result.requiredPaidRate, 64.42)
  assert.equal(result.lowSample, true)
  assert.equal(result.browseProxy, true)

  const constrained = summarizeHourlyOperatingCheck({ date: today, slot: { ...slot, pms: { ...slot.pms, available: 12 } } })
  assert.equal(constrained.sellableToFull, 12)
  assert.equal(constrained.paidOrdersNeeded, null)
  assert.equal(constrained.requiredPaidRate, null)
  const unverified = summarizeHourlyOperatingCheck({ date: today, slot: { ...slot, current: { ...slot.current, period: 'YESTERDAY' } } })
  assert.equal(unverified, null)
})
