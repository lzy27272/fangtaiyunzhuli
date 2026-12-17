import assert from 'node:assert/strict'
import test from 'node:test'
import { luopanOrderActivity, normalizeLuopanOrderEvents } from '../uat/luopan-order-events.mjs'
import { orderSummary } from './orders.mjs'

const date = '2026-12-17'
const local = time => date + 'T' + time + '+08:00'
const midnight = local('00:00:00'), first = local('07:46:35'), second = local('10:55:43')
const row = (kind, id, time, channel = 'CTRIP', roomNights = 1) => ({
  occurredAt: local(time), timePrecision: kind === 'CANCELLED' ? 'MINUTE' : 'SECOND',
  kind, orderId: id, eventId: kind + id + time, channel, roomNights,
})
function snapshot(observedAt, rows = [], coveredKinds = ['CREATED', 'CANCELLED']) {
  const scope = {
    tenantId: 'sample-tenant', hotelId: 'sample-hotel', sourceScopeFingerprint: 'abcd1234abcd1234',
    businessDate: date, observedAt,
  }
  return {
    ...scope, sourceSystem: 'LUOPAN_CLOUD', completeness: 'COMPLETE', businessDateBasis: 'PMS_CONFIRMED',
    sources: [{
      sourceCode: 'LUOPAN_ORDER_EVENTS', reportType: 'ORDER_EVENTS', observedAt,
      completeness: coveredKinds.length === 2 ? 'COMPLETE' : 'PARTIAL', errorCode: null,
    }],
    luopanOrderEvents: normalizeLuopanOrderEvents({
      ...scope, secretKey: 'sample-local-test-secret', from: midnight, through: observedAt,
      coveredKinds, totalRows: rows.length, paginationComplete: true, rows,
      timePrecision: coveredKinds.includes('CANCELLED') ? 'MINUTE' : 'SECOND',
    }),
  }
}
const run = (pms, from = first, to = pms.observedAt) => orderSummary({ pms, from, to })

test('08 baseline and 11 interval meet at the previous complete-minute boundary, without overlap', () => {
  const rows = [
    row('CREATED', 'a', '00:00:00'), row('CREATED', 'b', '07:45:59'),
    row('CREATED', 'c', '07:46:00', 'CTRIP', 3), row('CANCELLED', 'prior-day', '07:46:00', 'MEITUAN'),
    row('CANCELLED', 'prior-day', '08:00:00', 'MEITUAN'), row('CREATED', 'd', '10:54:59'),
    row('CANCELLED', 'd', '10:55:00'), row('CREATED', 'e', '10:55:31'),
  ]
  const baseline = run(snapshot(first, rows.slice(0, 4)), midnight)
  assert.deepEqual(baseline, {
    from: '00:00', to: '07:46', created: 2, cancelled: 0, addedNights: 2, cancelledNights: 0,
    channels: [{ name: '携程', created: 2, cancelled: 0 }],
  })
  const pms = snapshot(second, [...rows, rows[2]])
  assert.deepEqual(run(pms), {
    from: '07:46', to: '10:55', created: 2, cancelled: 2, addedNights: 4, cancelledNights: 2,
    channels: [{ name: '携程', created: 2, cancelled: 0 }, { name: '美团', created: 0, cancelled: 2 }],
  })
  const standard = luopanOrderActivity([pms], Date.parse(second))
  assert.deepEqual([standard.events.createdOrders, standard.events.cancellationEvents], [1, 0])
  const next = run(snapshot(local('13:47:12'), rows), second)
  assert.deepEqual([next.created, next.cancelled], [1, 1])
})

test('Missing kind, omitted nights and unknown channels stay unknown, verified empty days stay zero', () => {
  const partial = run(snapshot(second, [
    row('CREATED', 'missing', '10:54:59', 'untrusted', null),
    row('CREATED', 'valid', '10:00:10', 'MEITUAN'), row('CREATED', 'open', '10:55:00'),
  ], ['CREATED']))
  assert.deepEqual(partial, {
    from: '07:46', to: '10:55', created: 2, cancelled: null, addedNights: null, cancelledNights: null,
    channels: [{ name: '美团', created: null, cancelled: null }, { name: '未归类', created: 1, cancelled: null }],
  })
  const cancel = run(snapshot(second, [row('CANCELLED', 'old', '09:15:00', 'CTRIP', null)], ['CANCELLED']))
  assert.deepEqual([cancel.created, cancel.cancelled, cancel.addedNights, cancel.cancelledNights], [null, 1, null, null])
  assert.deepEqual(run(snapshot(second)), {
    from: '07:46', to: '10:55', created: 0, cancelled: 0, addedNights: 0, cancelledNights: 0, channels: [],
  })
})

test('Reject unavailable, mixed, stale, cross-day, skipped slot or incomplete coverage', () => {
  const pms = snapshot(second)
  for (const mutate of [
    p => { p.luopanOrderEvents = null },
    p => { p.sources[0].errorCode = 'FAILED' },
    p => { p.sourceSystem = 'OTHER' },
    p => { p.luopanOrderEvents.hotelId = 'other' },
    p => { p.luopanOrderEvents.through = local('10:54:59') },
    p => { p.luopanOrderEvents.from = first },
    p => { p.luopanOrderEvents.paginationComplete = false },
    p => { p.luopanOrderEvents.totalRows = 1 },
  ]) {
    const copy = structuredClone(pms)
    mutate(copy)
    assert.equal(run(copy), null)
  }
  for (const from of [undefined, null, '2026-12-16T07:30:00+08:00', midnight, local('08:30:00'), second])
    assert.equal(orderSummary({ pms, from, to: second }), null)
  assert.equal(run(pms, first, local('10:56:43')), null)
  assert.equal(run(snapshot(first), local('00:00:01')), null)
  assert.equal(run(snapshot(local('13:10:00')), first), null)
  assert.equal(run(snapshot(local('12:10:00')), second), null)
})

test('All six Beijing report windows support UTC observation stamps', () => {
  const utc = time => new Date(local(time)).toISOString()
  let from = utc('00:00:00')
  for (const hour of ['08', '11', '14', '17', '20', '23']) {
    const to = utc(hour + ':00:00')
    assert.equal(run(snapshot(to), from)?.to, hour + ':00')
    from = to
  }
})
