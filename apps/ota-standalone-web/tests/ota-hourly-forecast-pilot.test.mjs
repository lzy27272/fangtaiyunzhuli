import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHourlyForecastPilot, createHourlyWeatherReader } from '../../../tools/uat/ota-hourly-forecast-pilot.mjs'

const date = '2026-11-23'
const at = (d, h, m = 0) => `${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+08:00`
const pms = (observedAt, sold = 32) => ({ sold, capacity: 50, available: 50 - sold, observedAt })
const live = (d, h, time) => ({ businessDate: d, period: 'LIVE', sourceUpdatedAt: at(d, h), observedAt: time,
  exposure: h === 20 ? 2314 : 1954, browse: h === 20 ? 260 : 220, paid: h === 20 ? 18 : 14 })

test('009 samples and forecast survive restart, price notes deduplicate, midnight and final stay distinct', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sfg-forecast-pilot-')), 'pilot.json')
  const days = Object.fromEntries(['2026-11-02', '2026-11-09', '2026-11-16'].map(d => {
    const current = live(d, 20, at(d, 20))
    return [d, {
      slots: [{ hour: 20, current: { ...current, hour: 20, sourceAt: current.sourceUpdatedAt },
        interval: { status: 'READY', paid: 2, browse: 40 } }],
      close: { final: { sold: 36, capacity: 50, browse: 320, paid: 20 } },
      outcome: { paidOrders: 20, sameNightNetRooms: 10 },
    }]
  }))
  writeFileSync(path, JSON.stringify({ version: 1, days }))
  let clock = at(date, 19, 5)
  let sourceReads = 0
  let sent = []
  let errors = []
  const config = {
    path, automaticCapture: true, wecomEnabled: true, now: () => new Date(clock),
    readMeituan: ({ date: d, hour }) => {
      sourceReads++
      return { live: live(d, hour, clock) }
    },
    readPms: ({ date: d, cutoff, mode }) => mode === 'midnight'
      ? pms(new Date(cutoff + 5 * 60_000).toISOString(), 35)
      : pms(new Date(cutoff).toISOString(), d === date ? 32 : 0),
    readFinal: ({ cutoff }) => ({ verified: true, pms: pms(new Date(cutoff + 6 * 60_000).toISOString(), 36),
      browse: 325, paidOrders: 24, sameNightNetRooms: 12, outcomeVerified: true }),
    send: entry => { sent.push(entry) },
    onError: code => { errors.push(code) },
  }
  let service = createHourlyForecastPilot(config)
  await service.tick()
  assert.equal(service.view(date).slots[0].hour, 19)
  clock = at(date, 20, 5)
  const note = { roomType: '大床房', oldPrice: 109, newPrice: 99, effectiveAt: at(date, 19, 30) }
  const recorded = service.recordPrice(note)
  assert.equal(service.recordPrice(note).id, recorded.id)
  assert.throws(() => service.recordPrice({ ...note, newPrice: '99' }), /PRICE_INVALID/)
  await service.tick()
  const twenty = service.view(date).slots[1]
  assert.equal(twenty.interval.paidRate, 10)
  assert.deepEqual(twenty.nextCheck, { hour: 20, predictedRooms: null, actualRooms: null, errorRooms: null,
    predictedPaid: null, actualPaid: 4, errorPaid: null })
  assert.equal(twenty.forecast.remainingRooms, 3)
  assert.equal(twenty.forecast.expectedOccupancy, 70)
  assert.equal(sent.length, 1)
  assert.match(sent[0].message, /19:30.*大床房 ¥109 → ¥99/)
  service = createHourlyForecastPilot(config)
  await service.tick()
  assert.equal(sourceReads, 2)
  assert.equal(sent.length, 1)
  assert.equal(service.view(date).slots[1].issuedAt, twenty.issuedAt)
  clock = at('2026-11-24', 0, 5)
  await service.tick()
  assert.equal(service.view(date).close.midnight.sold, 35)
  assert.equal(service.view(date).close.final, null)
  clock = at('2026-11-24', 8, 5)
  await service.tick()
  assert.equal(service.view(date).close.final.sold, 36)
  assert.equal(service.view(date).close.final.occupancy, 72)
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).days[date].outcome.sameNightNetRooms, 12)
  assert.deepEqual(errors, [])
})

test('period comparisons use issued payment predictions, measured zeroes and verified day-end totals', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sfg-forecast-check-')), 'pilot.json')
  const current = (hour, paid) => ({ hour, period: 'LIVE', sourceAt: at(date, hour), paid })
  const slots = [
    { hour: 22, current: current(22, 5), forecast: { nextHourPaid: 1.3, nextHourRooms: 0.75 } },
    { hour: 23, current: current(23, 5), interval: { paid: 0 },
      nextCheck: { hour: 23, predictedRooms: 0.75, actualRooms: null, errorRooms: null },
      forecast: { nextHourPaid: 2.15, nextHourRooms: 1.23 } },
  ]
  writeFileSync(path, JSON.stringify({ version: 1, days: { [date]: {
    slots, priceChanges: [], close: { midnight: null, final: null },
  } } }))
  let clock = at(date, 23, 50)
  let roomActivity = null
  const service = createHourlyForecastPilot({
    path, automaticCapture: true, now: () => new Date(clock),
    readMeituan: () => null,
    readPms: () => null,
    readRoomActivity: () => roomActivity,
    readFinal: ({ cutoff }) => ({ verified: true, pms: pms(new Date(cutoff + 4 * 60_000).toISOString()),
      paidOrders: 7, hourlyNetRooms: roomActivity }),
  })
  const before = service.view(date)
  assert.deepEqual(before.slots[1].nextCheck, { hour: 23, predictedRooms: 0.75, actualRooms: null, errorRooms: null,
    predictedPaid: 1.3, actualPaid: 0, errorPaid: 1.3 })
  assert.equal(before.closingCheck.actualPaid, null)
  assert.equal(before.closingCheck.errorPaid, null)
  roomActivity = { 23: 0 }
  assert.equal(service.view(date).slots[1].nextCheck.actualRooms, 0)
  assert.equal(service.view(date).slots[1].nextCheck.errorRooms, 0.75)
  clock = at('2026-11-24', 8, 5)
  roomActivity[24] = 1
  await service.tick()
  const after = service.view(date)
  assert.equal(after.slots[1].nextCheck.actualRooms, 0)
  assert.deepEqual(after.closingCheck, { hour: 24, predictedRooms: 1.23, actualRooms: 1, errorRooms: 0.23,
    predictedPaid: 2.15, actualPaid: 2, errorPaid: 0.15 })
})

test('verified Meituan room-night snapshots reconcile adjacent totals without replacing room outcomes', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sfg-forecast-nights-')), 'pilot.json')
  const old = { hour: 19, issuedAt: at(date, 19, 4), current: { ...live(date, 19, at(date, 19)), hour: 19,
    sourceAt: at(date, 19) }, pms: pms(at(date, 19)), forecast: { nextHourRooms: 0.75 } }
  writeFileSync(path, JSON.stringify({ version: 1, days: { [date]: {
    slots: [old], priceChanges: [], close: { midnight: null, final: null },
  } } }))
  let clock = at(date, 19, 5)
  let reads = 0
  const pilot = createHourlyForecastPilot({
    path, automaticCapture: true, captureRoomNights: true, now: () => new Date(clock),
    readPms: ({ cutoff }) => pms(new Date(cutoff).toISOString()), readRoomActivity: () => ({ 20: 1 }),
    readMeituan: ({ date: d, hour, includeRoomNights, roomNightsOnly }) => {
      assert.equal(includeRoomNights, true)
      assert.equal(Boolean(roomNightsOnly), hour === 19)
      reads++
      return { live: live(d, hour, clock), roomNights: { period: 'LIVE', businessDate: d,
        sourceUpdatedAt: at(d, hour === 21 ? 20 : hour, 4), observedAt: clock,
        sold: hour === 19 ? 22 : 23, stayed: hour === 19 ? 18 : 20 } }
    },
  })
  await pilot.tick()
  clock = at(date, 19, 8)
  await pilot.tick()
  assert.equal(reads, 1)
  const first = pilot.view(date).slots[0]
  assert.equal(first.issuedAt, old.issuedAt)
  assert.deepEqual(first.forecast, old.forecast)
  assert.equal(first.roomNightInterval, null)
  clock = at(date, 20, 5)
  await pilot.tick()
  const twenty = pilot.view(date).slots[1]
  assert.deepEqual(twenty.roomNightInterval, { sold: 1, stayed: 2, gapChange: -1,
    fromAt: new Date(at(date, 19, 4)).toISOString(), toAt: new Date(at(date, 20, 4)).toISOString() })
  assert.equal(twenty.nextCheck.errorRooms, -0.25)
  clock = at(date, 21, 5)
  await pilot.tick()
  assert.equal(pilot.view(date).slots[2].roomNightInterval, null)
})

test('a verified recovery supplies a missing Beijing cutoff without replacing forecasts or crossing dates', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sfg-forecast-nights-recovery-')), 'pilot.json')
  const slots = [{ hour: 20, forecast: { nextHourRooms: 1.2 }, roomNights: null }, { hour: 21, roomNights: null }]
  writeFileSync(path, JSON.stringify({ version: 1, days: { [date]: { slots, priceChanges: [], close: { midnight: null, final: null } } } }))
  const pilot = createHourlyForecastPilot({ path, now: () => new Date(at(date, 21, 30)),
    readRoomNightEvidence: () => ({
      20: { period: 'LIVE', businessDate: date, sold: 21, stayed: 17,
        sourceUpdatedAt: at(date, 20, 6), observedAt: at(date, 20, 7) },
      21: { period: 'LIVE', businessDate: date, sold: 24, stayed: 17,
        sourceUpdatedAt: at(date, 21, 18), observedAt: at(date, 21, 19) },
    }),
  })
  const view = pilot.view(date)
  assert.deepEqual(view.slots[0].roomNights, { sold: 21, stayed: 17, sourceAt: new Date(at(date, 20, 6)).toISOString() })
  assert.deepEqual(view.slots[0].forecast, slots[0].forecast)
  assert.equal(view.slots[1].roomNights, null)
  assert.equal(view.slots[1].roomNightInterval, null)
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).days[date].slots[0].roomNights, null)
})

test('missing room-night cutoffs show only the verified range total until the middle snapshot arrives', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sfg-forecast-nights-gap-')), 'pilot.json')
  const slots = [
    { hour: 10, roomNights: { sold: 7, stayed: 7, sourceAt: at(date, 10, 4) } },
    { hour: 11, roomNights: null },
    { hour: 12, roomNights: { sold: 8, stayed: 8, sourceAt: at(date, 12, 8) } },
  ]
  writeFileSync(path, JSON.stringify({ version: 1, days: { [date]: { slots, priceChanges: [], close: { midnight: null, final: null } } } }))
  let evidence
  const pilot = createHourlyForecastPilot({ path, now: () => new Date(at(date, 12, 20)), readRoomNightEvidence: () => evidence })
  const incomplete = pilot.view(date)
  assert.deepEqual(incomplete.roomNightGapTotals, [
    { fromHour: 10, toHour: 12, sold: 1, stayed: 1, gapChange: 0, fromAt: at(date, 10, 4), toAt: at(date, 12, 8) },
  ])
  assert.equal(incomplete.slots[1].roomNightInterval, null)
  assert.equal(incomplete.slots[2].roomNightInterval, null)
  evidence = { 11: { period: 'LIVE', businessDate: date, sold: 7, stayed: 8,
    sourceUpdatedAt: at(date, 11, 4), observedAt: at(date, 11, 5) } }
  const reconciled = pilot.view(date)
  assert.deepEqual(reconciled.roomNightGapTotals, [])
  assert.equal(reconciled.slots[1].roomNightInterval.sold, 0)
  assert.equal(reconciled.slots[2].roomNightInterval.sold, 1)
})

test('a dated Meituan daily report supplies the 23:00 closing comparison without inventing room net sales', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sfg-forecast-closing-report-')), 'pilot.json')
  const current = { hour: 23, period: 'LIVE', sourceAt: at(date, 23, 4), exposure: 2697, browse: 345, paid: 17 }
  const slots = [{ hour: 23, current, roomNights: { sold: 27, stayed: 19, sourceAt: at(date, 23, 4) } }]
  writeFileSync(path, JSON.stringify({ version: 1, days: { [date]: { slots, priceChanges: [], close: { midnight: null, final: null } } } }))
  const report = { source: 'MEITUAN_OFFICIAL_DAY_REPORT', businessDate: date, verified: true,
    observedAt: at('2026-11-24', 10), verifiedAt: at('2026-11-24', 10, 5),
    exposure: 2957, browse: 360, paid: 17, sold: 27, stayed: 21 }
  let now = at('2026-11-24', 10, 4)
  const pilot = createHourlyForecastPilot({ path, now: () => new Date(now), readMeituanDayClose: () => report })
  assert.equal(pilot.view(date).closingInterval, null)
  now = at('2026-11-24', 10, 5)
  const view = pilot.view(date)
  assert.deepEqual(view.closingInterval, { exposure: 260, browse: 15, paid: 0,
    exposureRate: 5.77, paidRate: 0, status: 'READY', fromAt: current.sourceAt, toAt: report.observedAt })
  assert.deepEqual(view.closingRoomNightInterval, { sold: 0, stayed: 2, gapChange: -2,
    fromAt: slots[0].roomNights.sourceAt, toAt: report.observedAt })
  assert.equal(view.closingCheck.actualPaid, 0)
  assert.equal(view.closingCheck.actualRooms, null)
})

test('verified stay-date evidence restores missing PMS and removes legacy invalid room forecasts from view', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sfg-forecast-pms-recovery-')), 'pilot.json')
  const closeAt = at('2026-11-24', 0, 2)
  const historical = {
    slots: [
      { hour: 6, current: null, pms: null, forecast: null },
      { hour: 7, pms: pms(at(date, 7), 40), forecast: { expectedSold: 45, expectedOccupancy: 90, nextHourPaid: 2, nextHourRooms: 1 } },
      { hour: 8, interval: { paid: 2 }, nextCheck: { predictedRooms: 1, actualRooms: 0 } },
    ],
    priceChanges: [], close: { midnight: pms(closeAt, 37), final: null },
  }
  writeFileSync(path, JSON.stringify({ version: 1, days: { [date]: historical } }))
  const pilot = createHourlyForecastPilot({ path, now: () => new Date(at('2026-11-24', 11)),
    readPmsEvidence: () => ({ hours: {
      6: { ...pms(at(date, 6), 12), sourceBusinessDate: '2026-11-22' },
      7: pms(at(date, 7), 10),
    }, midnight: pms(closeAt, 19) }),
  })
  const view = pilot.view(date)
  assert.equal(view.slots[0].pms.sold, 12)
  assert.equal(view.slots[0].pmsRecoveredForStayDate, true)
  assert.equal(view.slots[0].pmsPreviousBusinessDate, '2026-11-22')
  assert.equal(view.slots[1].pms.sold, 10)
  assert.equal(view.slots[1].pmsBasisCorrected, true)
  assert.equal(view.slots[1].forecast.expectedOccupancy, null)
  assert.equal(view.slots[2].nextCheck.errorPaid, 0)
  assert.equal(view.slots[2].nextCheck.predictedRooms, null)
  assert.equal(view.slots[2].nextCheck.actualRooms, 0)
  assert.equal(view.close.midnight.sold, 19)
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).days[date], historical)
})

test('verified PMS corrections survive source snapshot eviction without rewriting legacy forecasts', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sfg-forecast-pms-durable-')), 'pilot.json')
  const closingAt = at('2026-11-24', 6, 2)
  const historical = {
    slots: [
      { hour: 6, current: null, pms: null, forecast: null },
      { hour: 7, pms: pms(at(date, 7), 40), forecast: { expectedSold: 45, expectedOccupancy: 90, nextHourRooms: 1 } },
      { hour: 8, interval: { paid: 2 }, nextCheck: { predictedRooms: 1, actualRooms: 0 } },
    ],
    priceChanges: [], close: { midnight: pms(at('2026-11-24', 0, 2), 37), final: pms(closingAt, 48) },
  }
  writeFileSync(path, JSON.stringify({ version: 1, days: { [date]: historical } }))
  let evidenceAvailable = true
  const service = createHourlyForecastPilot({ path, automaticCapture: true,
    now: () => new Date(at('2026-11-24', 9, 4)),
    readPmsEvidence: ({ date: requested }) => requested === date && evidenceAvailable ? {
      hours: { 6: { ...pms(at(date, 6), 12), sourceBusinessDate: '2026-11-22' },
        7: pms(at(date, 7), 10) },
      midnight: pms(at('2026-11-24', 0, 2), 19), final: pms(closingAt, 21),
    } : null,
    readMeituan: () => ({ issue: 'OTA_HOURLY_PLATFORM_UNAVAILABLE' }),
    readPms: () => null, readFinal: () => null,
  })
  await service.tick()
  const stored = JSON.parse(readFileSync(path, 'utf8')).days[date]
  assert.deepEqual(stored.slots, historical.slots)
  assert.deepEqual(stored.close, historical.close)
  assert.equal(stored.pmsEvidence.hours[7].sold, 10)
  assert.equal(stored.pmsEvidence.final.sold, 21)

  evidenceAvailable = false
  const restarted = createHourlyForecastPilot({ path, now: () => new Date(at('2026-11-24', 11)),
    readPmsEvidence: () => null })
  const view = restarted.view(date)
  assert.equal(view.slots[0].pms.sold, 12)
  assert.equal(view.slots[0].pmsRecoveredForStayDate, true)
  assert.equal(view.slots[1].pms.sold, 10)
  assert.equal(view.slots[1].pmsBasisCorrected, true)
  assert.equal(view.slots[1].forecast.expectedOccupancy, null)
  assert.equal(view.slots[2].nextCheck.predictedRooms, null)
  assert.equal(view.slots[2].nextCheck.actualRooms, 0)
  assert.equal(view.close.midnight.sold, 19)
  assert.equal(view.close.final.sold, 21)
})

test('new export evidence corrects archived actuals and leaves a pending hour unverified', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sfg-forecast-actual-revision-')), 'pilot.json')
  const slots = [
    { hour: 10, forecast: { nextHourRooms: 1.25 } },
    { hour: 11, nextCheck: { predictedRooms: 1.25, actualRooms: 2, errorRooms: -0.75 } },
  ]
  writeFileSync(path, JSON.stringify({ version: 1, days: { [date]: {
    slots, priceChanges: [], close: { midnight: null, final: null },
  } } }))
  let activity = { 11: 0, 12: 2 }
  const pilot = createHourlyForecastPilot({ path, now: () => new Date(at(date, 13)), readRoomActivity: () => activity })
  const revised = pilot.view(date)
  assert.equal(revised.slots[1].nextCheck.actualRooms, 0)
  assert.equal(revised.slots[1].nextCheck.errorRooms, 1.25)
  assert.equal(revised.roomActivity[12], 2)
  activity = { 11: null, 12: 2 }
  assert.equal(pilot.view(date).slots[1].nextCheck.actualRooms, null)
  assert.equal(pilot.view(date).slots[1].nextCheck.errorRooms, null)
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).days[date].slots, slots)
})

test('the first ready forecast can use verified daily room outcomes without old stored snapshots', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sfg-forecast-calibration-')), 'pilot.json')
  const hours = Array.from({ length: 24 }, (_, hour) => ({
    hour, ownPercent: hour === 23 ? 8 : 4, peerPercent: hour === 23 ? 8 : 4,
  }))
  const outcomes = ['2026-11-20', '2026-11-21', '2026-11-22'].map(businessDate => ({
    businessDate, paidOrders: 10, sameNightNetRooms: 5, verifiedAt: at(date, 8),
  }))
  const errors = []
  let clock = at(date, 19, 5)
  let calibrationAvailable = false
  const service = createHourlyForecastPilot({
    path, automaticCapture: true, now: () => new Date(clock),
    readMeituan: ({ date: d, hour }) => ({
      live: live(d, hour, clock), booking: { period: 'LAST_7_DAYS', observedAt: clock, hours },
    }),
    readPms: ({ cutoff }) => pms(new Date(cutoff).toISOString()),
    readRoomCalibration: async ({ date: d, asOf }) => {
      assert.equal(d, date)
      assert.equal(asOf, new Date(clock).toISOString())
      if (!calibrationAvailable) throw new Error('fixture reader unavailable')
      return outcomes
    },
    onError: code => { errors.push(code) },
  })
  await service.tick()
  assert.equal(service.view(date).slots[0].current.paid, 14)
  assert.equal(service.view(date).slots[0].forecast.roomsPerPaid, null)
  clock = at(date, 20, 5)
  calibrationAvailable = true
  await service.tick()
  const slot = service.view(date).slots[1]
  assert.equal(slot.inputStatus, 'READY')
  assert.equal(slot.forecast.browseBasis, 'BOOKING_SHARE_PROXY')
  assert.equal(slot.forecast.roomsPerPaid, 0.5)
  assert.equal(slot.forecast.remainingRooms, 3.25)
  assert.equal(slot.forecast.expectedOccupancy, 70.5)
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(path, 'utf8')).days), [date])
  assert.deepEqual(errors, [])
})

test('weather stores only current observation and as-of remaining-hour fields from the configured provider', async () => {
  const source = createHourlyWeatherReader({ host: 'fixture.qweatherapi.com', apiKey: 'fixture',
    now: () => new Date(at(date, 20, 5)),
    fetchImpl: async (url, options) => {
      assert.equal(options.headers['X-QW-Api-Key'], 'fixture')
      assert.equal(options.redirect, 'error')
      const metadata = { attributions: ['https://developer.qweather.com/attribution.html'], tag: 'IGNORED' }
      const value = url.includes('/current/')
        ? { metadata, validTime: at(date, 20), condition: { text: '小雨' }, temperature: { value: 13, unit: '°C' } }
        : { metadata, hours: [
          { forecastTime: at(date, 21), precipitation: { amount: { value: 0.4, unit: 'mm' }, probability: 0.6 } },
          { forecastTime: at('2026-11-24', 0), precipitation: { probability: 0.4 } },
        ] }
      return new Response(JSON.stringify(value))
    } })
  const result = await source({ date, cutoff: +new Date(at(date, 20)) })
  assert.equal(result.condition, '小雨')
  assert.equal(result.temperature, 13)
  assert.equal(result.remainingRain, true)
  assert.equal(result.remaining.length, 1)
  assert.equal(result.asOf, new Date(at(date, 20, 5)).toISOString())
  assert.ok(!JSON.stringify(result).includes('IGNORED'))
  assert.equal(createHourlyWeatherReader({ host: 'unverified.example.com', apiKey: 'fixture' }), null)
})

test('a legacy Meituan row with an unrelated period is excluded and preserved for audit', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'sfg-forecast-period-')), 'pilot.json')
  const previous = { hour: 19, sourceAt: at(date, 19), exposure: 3191, browse: 334, paid: 22 }
  writeFileSync(path, JSON.stringify({ version: 1, days: { [date]: {
    slots: [{ hour: 19, current: previous, pms: pms(at(date, 19)), forecast: { expectedOccupancy: 72 } }],
    priceChanges: [], close: { midnight: null, final: null },
  } } }))
  const service = createHourlyForecastPilot({
    path, automaticCapture: true, now: () => new Date(at(date, 20, 5)),
    readMeituan: () => ({ live: live(date, 20, at(date, 20, 5)) }),
    readPms: () => pms(at(date, 20)), readFinal: () => null,
  })
  assert.equal(service.view(date).slots[0].current, null)
  assert.equal(service.view(date).slots[0].forecast, null)
  assert.equal(service.view(date).slots[0].inputStatus, 'OTA_HOURLY_MEITUAN_PERIOD_UNVERIFIED')
  await service.tick()
  assert.equal(service.view(date).slots[1].interval.status, 'FUNNEL_SNAPSHOT_MISSING')
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')).days[date].slots[0].current, previous)
})
