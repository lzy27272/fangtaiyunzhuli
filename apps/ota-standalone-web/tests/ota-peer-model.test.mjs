import test from 'node:test'
import assert from 'node:assert/strict'
import { estimatePeers } from '../../../tools/uat/ota-peer-model.mjs'

// Synthetic owner 60 / 6 / 1, peer 50 / 5 / 1. Payment conversion for the
// owner relative to the leader is 83.33 directly or 83.34 after rounding.
function sample(paymentScore = 83.33) {
  const board = (aiMetricName, mine, other) => ({
    aiMetricName,
    roundRanks: [
      { poiId: 'peer', poiName: '同名', rank: mine > other ? 2 : 1, percent: other },
      { poiId: 'own', poiName: '同名', rank: other > mine ? 2 : 1, percent: mine },
    ],
  })
  return {
    poiId: 'own', name: '本店', exposure: 60, browse: 6, paid: 1,
    fields: [
      board('P_LL_EXPOSE', 100, 83.33),
      board('P_LL_VIEW', 100, 83.33),
      board('P_ZH_VIEW', 100, 100),
      board('P_ZH_PAY', paymentScore, 100),
    ],
  }
}

for (const [score, model] of [[83.33, 'direct'], [83.34, 'rounded5']]) {
  test(`identifies the compatible conversion precision (${model}) and preserves raw rankings`, () => {
    const input = sample(score)
    input.fields.reverse()
    const [owner, peer] = estimatePeers(input)
    assert.equal(owner.own, true)
    assert.equal(owner.name, '本店')
    assert.equal(owner.paid.value, 1)
    assert.equal(peer.own, false)
    assert.equal(peer.model, model)
    assert.deepEqual([peer.exposure.value, peer.browse.value, peer.paid.value], [50, 5, 1])
    assert.deepEqual(peer.ranks, [2, 2, 1, 1])
    assert.deepEqual(peer.totals, [2, 2, 2, 2])
    assert.deepEqual(peer.scores, [83.33, 83.33, 100, 100])
    assert.equal(owner.scores[3], score)
  })
}

test('ties skip ranks, same names remain distinct and zero visitors do not imply zero orders', () => {
  const input = sample()
  input.fields.forEach((field, index) => field.roundRanks.push({
    poiId: 'other', poiName: '同名', rank: '3', percent: index === 0 ? '16.67' : '0',
  }))
  const [, peer, other] = estimatePeers(input)
  assert.equal(peer.paid.value, 1)
  assert.equal(other.exposure.value, 10)
  assert.equal(other.browse.value, 0)
  assert.equal(other.paid.value, null)
  assert.match(other.paid.reason, /零浏览/)
  assert.deepEqual(other.ranks, [3, 3, 3, 3])
})

test('known positive denominator and a zero payment score can resolve to zero', () => {
  const input = sample()
  input.fields[3].roundRanks.forEach((row, i) => {
    row.rank = i === 0 ? 2 : 1
    row.percent = i === 0 ? 0 : 100
  })
  const [, peer] = estimatePeers(input)
  assert.equal(peer.paid.value, 0)
  assert.equal(peer.model, 'both')
})

test('scores at the lower half unit round up, upper boundary is excluded', () => {
  const input = sample()
  input.fields.length = 1
  input.exposure = 20000
  input.fields[0].roundRanks[0].percent = 50
  const [, peer] = estimatePeers(input)
  assert.equal(peer.exposure.value, null)
  assert.deepEqual(peer.exposure.range, [9999, 10000])
  assert.equal(peer.browse.value, null)
  assert.equal(peer.paid.value, null)
})

test('retains all possible integer leaders rather than fitting one by proximity', () => {
  const input = sample()
  input.exposure = 10000
  input.fields.length = 1
  input.fields[0].roundRanks.forEach((row, i) => {
    row.rank = i + 1
    row.percent = i === 0 ? 100 : 50
  })
  assert.deepEqual(estimatePeers(input)[1].exposure.range, [19999, 20002])
})

test('a tied leader shares the same absolute metric, even when rounding would permit a lower value', () => {
  const input = sample()
  input.browse = 100000
  input.paid = 20000
  input.fields[1].roundRanks[0] = { poiId: 'peer', rank: 1, percent: 100 }
  input.fields[3].roundRanks[0] = { poiId: 'peer', rank: 2, percent: 50 }
  input.fields[3].roundRanks[1] = { poiId: 'own', rank: 1, percent: 100 }
  input.fields = [input.fields[1], input.fields[3]]
  const [, peer] = estimatePeers(input)
  assert.equal(peer.browse.value, 100000)
  assert.equal(peer.paid.value, null)
  assert.deepEqual(peer.paid.range, [9999, 10000])
})

test('an impossible adjacent rank at the same count invalidates that metric only', () => {
  const input = sample()
  input.fields[0].roundRanks[0].percent = 100
  const [, peer] = estimatePeers(input)
  assert.equal(peer.exposure.value, null)
  assert.equal(peer.browse.value, 5)
  assert.equal(peer.paid.value, 1)
})

test('distinct solutions from two compatible precision rules are reported as a range', () => {
  const input = sample()
  input.browse = 11653
  input.paid = 9322
  input.fields[1].roundRanks[0] = { poiId: 'peer', rank: 1, percent: 100 }
  input.fields[3].roundRanks[0] = { poiId: 'peer', rank: 2, percent: 32.38 }
  input.fields[3].roundRanks[1] = { poiId: 'own', rank: 1, percent: 100 }
  input.fields = [input.fields[1], input.fields[3]]
  const [, peer] = estimatePeers(input)
  assert.equal(peer.model, 'both')
  assert.equal(peer.paid.value, null)
  assert.deepEqual(peer.paid.range, [3018, 3019])
})

test('an independent conversion contradiction rejects estimates and preserves owner facts', () => {
  const input = sample()
  input.fields[2].roundRanks[0] = { poiId: 'peer', rank: 2, percent: 90 }
  const [owner, peer] = estimatePeers(input)
  assert.equal(owner.exposure.value, 60)
  assert.equal(owner.paid.value, 1)
  assert.equal(peer.model, 'conflict')
  assert.equal(peer.exposure.value, null)
  assert.equal(peer.browse.value, null)
  assert.equal(peer.paid.value, null)
})

test('zero owner base or a conflicting payment score does not erase traffic', () => {
  for (const input of [{ ...sample(), paid: 0 }, sample(66)]) {
    const [, peer] = estimatePeers(input)
    assert.equal(peer.exposure.value, 50)
    assert.equal(peer.browse.value, 5)
    assert.equal(peer.paid.value, null)
    assert.ok(peer.paid.reason)
  }
})

test('missing payment rows are never filled from other boards', () => {
  const input = sample()
  input.fields[3].roundRanks = [{ poiId: 'own', rank: 1, percent: 100 }]
  const [, peer] = estimatePeers(input)
  assert.equal(peer.ranks[3], null)
  assert.equal(peer.totals[3], 1)
  assert.equal(peer.scores[3], null)
  assert.equal(peer.paid.value, null)
  assert.match(peer.paid.reason, /未入榜/)
})

test('rejects duplicate POIs and null or blank scores instead of interpreting them as zero', () => {
  for (const bad of [{ poiId: 'own' }, { percent: null }, { percent: '' }, { rank: 0 }]) {
    const input = sample()
    Object.assign(input.fields[0].roundRanks[0], bad)
    assert.equal(estimatePeers(input)[1].exposure.value, null)
  }
})

test('extreme ambiguity fails closed without returning a truncated candidate range', () => {
  const input = sample()
  input.fields.length = 1
  input.exposure = Number.MAX_SAFE_INTEGER
  input.fields[0].roundRanks[0].percent = 50
  const [, peer] = estimatePeers(input)
  assert.equal(peer.exposure.value, null)
  assert.equal(peer.exposure.range, undefined)
  assert.match(peer.exposure.reason, /范围过大/)
})

test('missing boards leave only real owner observations and missing source metrics remain unknown', () => {
  const input = { ...sample(), fields: [], paid: null, browse: 0 }
  const rows = estimatePeers(input)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].browse.value, 0)
  assert.equal(rows[0].paid.value, null)
  assert.deepEqual(rows[0].ranks, [null, null, null, null])
})
