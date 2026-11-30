import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createBrowseShadowTrial } from '../../../tools/uat/ota-browse-shadow-trial.mjs'

const observed = (date, hour) => `${date}T${String(hour).padStart(2, '0')}:04:00+08:00`
const slots = (date, counts, baseline) => counts.map((browse, index) => {
  const hour = 9 + index
  const at = observed(date, hour)
  return { hour, issuedAt: at, current: { period: 'LIVE', browse, sourceAt: at, observedAt: at },
    forecast: { remainingBrowse: baseline } }
})

test('the 14-day browse trial freezes same-hour forecasts and reconciles a verified final without PMS', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'ota-shadow-test-'))
  try {
    const path = join(directory, 'trial.json')
    const date = '2026-12-01'
    const prior = '2026-11-24'
    const verifiedAt = '2026-11-25T10:00:00+08:00'
    writeFileSync(path, JSON.stringify({ version: 1, startDate: date, days: {},
      seedCloses: { [prior]: { businessDate: prior, browse: 360, verifiedAt } } }))
    const live = slots(date, [50, 70, 95, 110], 230)
    const history = slots(prior, [55, 71, 86, 115], null)
    const slotsForDate = day => day === prior ? history : live
    const errors = []
    let time = '2026-12-01T12:04:01+08:00'
    let reportedDate = '2026-11-30'
    let reportedBrowse = 355
    let requests = 0
    const trial = createBrowseShadowTrial({ path, now: () => new Date(time), onError: error => errors.push(error.message),
      readClose: async () => {
        requests++
        return { businessDate: reportedDate, browse: reportedBrowse, observedAt: time, source: 'MEITUAN_OFFICIAL_YESTERDAY_FUNNEL' }
      } })
    trial.capture({ date, slot: live[3], slotsForDate })
    trial.capture({ date, slot: { ...live[3], forecast: { remainingBrowse: 999 } }, slotsForDate })
    const recorded = trial.view(date)
    assert.equal(recorded.endDate, '2026-12-14')
    assert.equal(recorded.day.rows[0].baseline, 230)
    assert.equal(recorded.day.rows[0].candidate, 245)
    assert.equal(recorded.day.rows[0].actualRemaining, null)
    assert.equal(recorded.metrics.overall.pairs, 0)
    assert.equal(recorded.day.rows.length, 12)

    time = '2026-12-02T09:36:00+08:00'
    await trial.tick()
    assert.deepEqual(errors, ['OTA_BROWSE_TRIAL_CLOSE_UNVERIFIED'])
    assert.equal(trial.view(date).verifiedDays, 0)
    reportedDate = date
    await trial.tick()
    assert.equal(requests, 1)
    time = '2026-12-02T11:36:00+08:00'
    reportedBrowse = 105
    await trial.tick()
    assert.equal(errors.at(-1), 'OTA_BROWSE_TRIAL_CLOSE_BELOW_SNAPSHOT')
    assert.equal(trial.view(date).verifiedDays, 0)
    time = '2026-12-02T13:36:00+08:00'
    reportedBrowse = 355
    await trial.tick()
    await trial.tick()
    assert.equal(requests, 3)
    const results = trial.view(date)
    assert.equal(results.verifiedDays, 1)
    assert.equal(results.completeDays, 0)
    assert.equal(results.day.actualBrowse, 355)
    assert.equal(results.day.rows[0].actualRemaining, 245)
    assert.deepEqual(results.metrics.overall, { pairs: 1, baselineMae: 15, candidateMae: 0, baselineBias: -15, candidateBias: 0 })

    const outside = '2026-12-15'
    trial.capture({ date: outside, slot: slots(outside, [50, 70, 95, 110], 230)[3], slotsForDate })
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(path, 'utf8')).days), [date])
    time = '2026-12-15T08:00:00+08:00'
    assert.equal(trial.view(outside).status, 'RECONCILING')
    assert.equal(trial.view(outside).elapsedDays, 14)
    time = '2026-12-16T08:00:00+08:00'
    assert.equal(trial.view(outside).status, 'INCOMPLETE')
  } finally { rmSync(directory, { recursive: true, force: true }) }
})
