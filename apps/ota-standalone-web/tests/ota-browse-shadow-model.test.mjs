import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateBrowseShadowForecast } from '../../../tools/uat/ota-browse-shadow-model.mjs'

const date = '2026-12-01'
const issuedAt = `${date}T12:06:00+08:00`
const slot = (day, hour, browse, patch = {}) => {
  const time = String(hour).padStart(2, '0')
  return { hour, current: { browse, period: 'LIVE', sourceAt: `${day}T${time}:01:00+08:00`,
    observedAt: `${day}T${time}:04:00+08:00`, ...patch } }
}
const slots = (day, counts = [100, 110, 130, 160]) => counts.map((browse, index) => slot(day, index + 9, browse))
const day = (day, verifiedAt = '2026-11-29T10:00:00+08:00', counts = [80, 90, 100, 120], browse = 250) => ({
  date: day, slots: slots(day, counts), final: { businessDate: day, browse, verifiedAt },
})
const inputs = { date, hour: 12, issuedAt, slots: slots(date), history: [day('2026-11-24')] }

test('scales verified historical remaining browse with the shrink-adjusted latest three hours', () => {
  const forecast = calculateBrowseShadowForecast(inputs)
  assert.equal(forecast.method, 'TRAILING_3H_PACE_V1')
  assert.equal(forecast.trailingBrowse, 60)
  assert.equal(forecast.historicalTrailingBrowse, 40)
  assert.equal(forecast.historicalRemainingBrowse, 130)
  assert.equal(forecast.adjustedPaceRatio, 1.4)
  assert.equal(forecast.remainingBrowse, 182)
  assert.equal(forecast.expectedFinalBrowse, 342)
  assert.equal(forecast.scope, 'ALL_DAYS')
  assert.deepEqual(forecast.sampleDates, ['2026-11-24'])
  assert.equal(forecast.issuedAt, '2026-12-01T04:06:00.000Z')
  assert.equal(forecast.trailingFromAt, '2026-12-01T01:01:00.000Z')
})

test('uses weekday or workday comparables only when at least three dates qualify', () => {
  const history = [day('2026-11-28'), day('2026-11-26'), day('2026-11-17'), day('2026-11-24')]
  const workday = calculateBrowseShadowForecast({ ...inputs, history })
  assert.equal(workday.scope, 'SAME_DAY_TYPE')
  assert.deepEqual(workday.sampleDates, ['2026-11-17', '2026-11-24', '2026-11-26'])

  const weekday = calculateBrowseShadowForecast({ ...inputs, history: [...history, day('2026-11-10')] })
  assert.equal(weekday.scope, 'SAME_WEEKDAY')
  assert.deepEqual(weekday.sampleDates, ['2026-11-10', '2026-11-17', '2026-11-24'])
})

test('rejects unavailable-at-issue and inconsistent historical official closes', () => {
  const first = day('2026-11-24')
  const history = [
    first,
    day('2026-11-25', '2026-12-01T12:07:00+08:00'),
    day('2026-11-26', '2026-11-26T23:59:00+08:00'),
    day('2026-11-27', '2026-11-29T10:00:00+08:00', [80, 90, 100, 120], 119),
    { ...day('2026-11-28'), final: { browse: 230, verifiedAt: '2026-11-29T10:00:00+08:00' } },
    day(date, issuedAt),
  ]
  assert.deepEqual(calculateBrowseShadowForecast({ ...inputs, history }).sampleDates, ['2026-11-24'])
  assert.equal(calculateBrowseShadowForecast({ ...inputs, history: history.slice(1) }), null)
})

test('skips days whose historical counts are revised or lack a reliable pace', () => {
  const history = [day('2026-11-24', undefined, [80, 110, 109, 120]), day('2026-11-27', undefined, [80, 80, 80, 80])]
  assert.equal(calculateBrowseShadowForecast({ ...inputs, history }), null)
})

test('declines incomplete, revised, cross-day, duplicate, or future inputs', () => {
  const set = slots(date)
  for (const invalid of [
    set.slice(1),
    [...set, set[0]],
    slots(date, [100, 115, 114, 160]),
    [slot(date, 9, 100, { period: 'YESTERDAY' }), ...set.slice(1)],
    [slot('2026-11-30', 9, 100), ...set.slice(1)],
    [slot(date, 9, 100, { sourceAt: `${date}T08:44:59+08:00` }), ...set.slice(1)],
    [...set.slice(0, 3), slot(date, 12, 160, { observedAt: `${date}T12:06:01+08:00` })],
  ]) assert.equal(calculateBrowseShadowForecast({ ...inputs, slots: invalid }), null)
  assert.equal(calculateBrowseShadowForecast({ ...inputs, issuedAt: '2026-12-02T12:06:00+08:00' }), null)
  assert.equal(calculateBrowseShadowForecast({ ...inputs, hour: 24 }), null)
})

test('bounds unusual recent pace without discarding a valid zero increment', () => {
  const max = calculateBrowseShadowForecast({ ...inputs, slots: slots(date, [100, 130, 200, 250]) })
  assert.equal(max.adjustedPaceRatio, 2)
  assert.equal(max.remainingBrowse, 260)
  const min = calculateBrowseShadowForecast({ ...inputs, slots: slots(date, [160, 160, 160, 160]) })
  assert.equal(min.adjustedPaceRatio, 0.5)
  assert.equal(min.remainingBrowse, 65)
})
