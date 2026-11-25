import test from 'node:test'
import assert from 'node:assert/strict'
import { projectHourlyPmsByStayDate } from '../../../tools/uat/ota-hourly-pms-evidence.mjs'

const closeDate = '2026-11-24'
const nextDate = '2026-11-25'
const snapshot = {
  businessDate: closeDate,
  observedAt: '2026-11-24T16:02:00.000Z',
  overview: { stayDate: closeDate, roomCount: 71, soldRooms: 47, roomNights: 24, availableRooms: 47, occupancyRate: 0.338 },
  futureDaily: [
    { stayDate: nextDate, roomCount: 71, soldRooms: 59, roomNights: 12, availableRooms: 59, occupancyRate: 0.169 },
  ],
}

test('project PMS room nights by exact stay date on both sides of midnight', () => {
  assert.deepEqual(projectHourlyPmsByStayDate(snapshot, closeDate), {
    sold: 24, capacity: 71, available: 47, observedAt: snapshot.observedAt,
  })
  assert.deepEqual(projectHourlyPmsByStayDate(snapshot, nextDate), {
    sold: 12, capacity: 71, available: 59, observedAt: snapshot.observedAt,
  })
  assert.equal(projectHourlyPmsByStayDate({ ...snapshot, businessDate: nextDate }, closeDate), null)
  assert.equal(projectHourlyPmsByStayDate({ ...snapshot, observedAt: '2026-11-24T15:57:00.000Z' }, nextDate), null)
})

test('reject mismatched, ambiguous or invalid PMS evidence', () => {
  assert.equal(projectHourlyPmsByStayDate({ ...snapshot, futureDaily: [...snapshot.futureDaily, ...snapshot.futureDaily] }, nextDate), null)
  assert.equal(projectHourlyPmsByStayDate({ ...snapshot, overview: { ...snapshot.overview, stayDate: nextDate } }, closeDate), null)
  assert.equal(projectHourlyPmsByStayDate({ ...snapshot, overview: { ...snapshot.overview, roomNights: 47 } }, closeDate), null)
  assert.equal(projectHourlyPmsByStayDate({ ...snapshot, overview: { ...snapshot.overview, availableRooms: null } }, closeDate), null)
  assert.equal(projectHourlyPmsByStayDate({ ...snapshot, observedAt: '2026-11-25' }, nextDate), null)
})
