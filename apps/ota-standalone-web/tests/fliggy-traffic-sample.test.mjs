import assert from 'node:assert/strict'
import test from 'node:test'
import { validateFliggyTrafficSample } from '../../../tools/uat/fliggy-traffic-sample.mjs'

const now = Date.parse('2026-12-12T14:58:00+08:00')
const validSample = () => ({
  version: 1,
  nativeHotelId: '5628079554',
  businessDate: '2026-12-12',
  overview: [
    {
      period: 'YESTERDAY', dataDate: '2026-12-11', updatedAt: null,
      metrics: [{ code: 'BROWSE_CONVERSION', own: 15, peer: 34.4 }],
    },
    {
      period: 'TODAY', dataDate: '2026-12-12', updatedAt: '2026-12-12T14:57+08:00',
      metrics: [
        { code: 'BOOKING_CONVERSION', own: 3.8, peer: 2.1 },
        { code: 'BROWSE_CONVERSION', own: 17.8, peer: 30.6 },
      ],
    },
  ],
  traffic: {
    dataDate: '2026-12-12',
    metrics: [{ code: 'LIST_EXPOSURE', own: 145, peer: 87.4 }],
  },
  trend: [
    { date: '2026-12-11', previousDate: '2026-12-04', own: 274, peer: 146, previous: 362 },
    { date: '2026-12-04', previousDate: '2026-11-27', own: 362, peer: 160, previous: 364 },
  ],
  interfaceUpdatedAt: '2026-12-12T14:53:00+08:00',
})

test('normalizes timestamps and sorts business periods, metrics and distinct comparison dates', () => {
  const normalized = validateFliggyTrafficSample(validSample(), { now })
  assert.equal(normalized.overview[0].period, 'TODAY')
  assert.equal(normalized.overview[0].updatedAt, '2026-12-12T14:57:00.000+08:00')
  assert.equal(normalized.overview[0].metrics[0].code, 'BROWSE_CONVERSION')
  assert.equal(normalized.overview[1].updatedAt, null)
  assert.equal(normalized.traffic.metrics[0].peer, 87.4)
  assert.equal(normalized.trend[0].previousDate, '2026-11-27')
  assert.equal(normalized.trend[1].previousDate, '2026-12-04')
  assert.deepEqual(validateFliggyTrafficSample(normalized, { now }), normalized)
})

test('rejects wrong store and unexpected data at any level, even for a known metric', () => {
  for (const change of [
    sample => { sample.nativeHotelId = '5628079555' },
    sample => { sample.extra = 'unexpected' },
    sample => { sample.traffic.metrics[0].extra = 'unexpected' },
    sample => { sample.trend[0].extra = 'unexpected' },
    sample => { sample.overview[0].metrics[0].code = 'ONLINE_BOOKING_PEOPLE' },
    sample => { sample.traffic.metrics[0].own = 1.2 },
    sample => { sample.overview[0].metrics[0].peer = 101 },
    sample => { sample.overview[0].metrics.push(sample.overview[0].metrics[0]) },
    sample => { sample.overview.push(sample.overview[0]) },
    sample => { sample.trend.push(sample.trend[0]) },
  ]) {
    const sample = validSample()
    change(sample)
    assert.throws(() => validateFliggyTrafficSample(sample, { now }), { message: 'FLIGGY_TRAFFIC_SAMPLE_INVALID' })
  }
})

test('requires a real day, a time in that day, and a comparison exactly one week before', () => {
  for (const change of [
    sample => { sample.businessDate = '2026-12-13' },
    sample => { sample.businessDate = '2026-02-29' },
    sample => { sample.overview[1].updatedAt = '2026-12-12T14:59:00+08:00' },
    sample => { sample.overview[1].updatedAt = '2026-12-12T06:57:00Z' },
    sample => { sample.overview[0].dataDate = '2026-12-12' },
    sample => { sample.overview[1].updatedAt = '2026-12-11T14:57:00+08:00' },
    sample => { sample.interfaceUpdatedAt = '2026-12-11T14:53:00+08:00' },
    sample => { sample.trend[0].previousDate = '2026-12-05' },
  ]) {
    const sample = validSample()
    change(sample)
    assert.throws(() => validateFliggyTrafficSample(sample, { now }), { message: 'FLIGGY_TRAFFIC_SAMPLE_INVALID' })
  }
})

test('accepts a partial sample with metrics but rejects an empty sample containing only an update time', () => {
  const sample = validSample()
  sample.traffic = null
  sample.overview = []
  assert.equal(validateFliggyTrafficSample(sample, { now }).trend.length, 2)
  sample.trend = []
  assert.throws(() => validateFliggyTrafficSample(sample, { now }), { message: 'FLIGGY_TRAFFIC_SAMPLE_INVALID' })
})
