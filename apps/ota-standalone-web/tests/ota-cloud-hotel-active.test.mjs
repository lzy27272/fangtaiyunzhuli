import test from 'node:test'
import assert from 'node:assert/strict'
import { queryCloudHotelActive } from '../../../tools/uat/ota-cloud-hotel-active.mjs'

const hotel = { tenantId: 'tenant-test', hotelId: 'hotel-test' }

test('interactive partner checks can wait longer only at the last retry and never ignore a retirement', async t => {
  let budgets = []
  t.mock.method(AbortSignal, 'timeout', ms => { budgets.push(ms); return new AbortController().signal })
  for (const [platformCode, timeoutMs, expected] of [
    ['DOUYIN', undefined, [2000, 2000, 8000]], ['FLIGGY', undefined, [2000, 2000, 8000]],
    ['MEITUAN', undefined, [2000, 2000, 2000]], ['DOUYIN', 110, [110, 110, 110]],
  ]) {
    budgets = []
    const active = await queryCloudHotelActive({ ...hotel, platformCode }, { timeoutMs, wait: async () => {},
      request: async () => ({ status: budgets.length < 3 ? 503 : 404 }) })
    assert.equal(active, false)
    assert.deepEqual(budgets, expected)
  }
})

test('hotel activity check accepts only 204 as active and 404 as inactive', async () => {
  for (const [status, expected] of [[204, true], [404, false]]) {
    const calls = [], delays = []
    let canceled = 0
    const result = await queryCloudHotelActive(hotel, { request: async (...args) => {
      calls.push(args)
      return { status, body: { cancel: async () => { canceled++ } } }
    }, wait: async ms => { delays.push(ms) } })
    assert.equal(result, expected)
    assert.equal(calls.length, 1)
    assert.equal(canceled, 1)
    assert.deepEqual(delays, [])
    assert.equal(calls[0][0], 'http://127.0.0.1:8091/internal/ota-cloud/hotel-active')
    assert.equal(calls[0][1].method, 'POST')
    assert.equal(calls[0][1].redirect, 'manual')
    assert.deepEqual(JSON.parse(calls[0][1].body), hotel)
    assert.ok(calls[0][1].signal instanceof AbortSignal)
  }
})

test('hotel activity check sends an optional platform code for a confirmed channel retirement', async () => {
  let body
  const result = await queryCloudHotelActive({ ...hotel, platformCode: 'MEITUAN' }, {
    request: async (_url, options) => { body = JSON.parse(options.body); return { status: 404 } },
  })
  assert.equal(result, false)
  assert.deepEqual(body, { ...hotel, platformCode: 'MEITUAN' })
})

test('hotel activity check treats network failures and unexpected HTTP responses as unavailable', async () => {
  let calls = 0
  const delays = []
  await assert.rejects(queryCloudHotelActive(hotel, { request: async () => {
    calls++
    throw new Error('private network detail')
  }, wait: async ms => { delays.push(ms) } }), error => error.message === 'OTA_CLOUD_UNAVAILABLE')
  assert.equal(calls, 3)
  assert.deepEqual(delays, [150, 300])
  for (const status of [200, 302, 400, 401, 403, 429, 500]) {
    calls = 0
    await assert.rejects(queryCloudHotelActive(hotel, { request: async () => {
      calls++
      return { status }
    }, wait: async () => assert.fail('Non-retryable HTTP status must not wait') }),
      error => error.message === 'OTA_CLOUD_UNAVAILABLE')
    assert.equal(calls, 1, `HTTP ${status} must not retry`)
  }
})

test('hotel activity check recovers from a short API restart within the same call', async () => {
  const delays = []
  let calls = 0, canceled = 0
  const result = await queryCloudHotelActive(hotel, { request: async () => {
    calls++
    if (calls === 1) throw new Error('connection refused')
    if (calls === 2) return { status: 503, body: { cancel: async () => { canceled++ } } }
    return { status: 204 }
  }, wait: async ms => { delays.push(ms) } })
  assert.equal(result, true)
  assert.equal(calls, 3)
  assert.equal(canceled, 1)
  assert.deepEqual(delays, [150, 300])
})

test('only transient 502, 503 and 504 responses are retried', async () => {
  for (const status of [502, 503, 504]) {
    let calls = 0, canceled = 0
    const result = await queryCloudHotelActive(hotel, { request: async () => {
      calls++
      return { status: calls === 1 ? status : 404,
        body: { cancel: async () => { canceled++ } } }
    }, wait: async () => {} })
    assert.equal(result, false)
    assert.equal(calls, 2)
    assert.equal(canceled, 2)
  }
})

test('hotel activity timeout is retried with a bounded per-request deadline, then remains unavailable', async () => {
  let calls = 0
  const delays = []
  const request = (_url, { signal }) => new Promise((_, reject) => {
    calls++
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  await assert.rejects(queryCloudHotelActive(hotel, { request, timeoutMs: 5,
    wait: async ms => { delays.push(ms) } }),
    error => error.message === 'OTA_CLOUD_UNAVAILABLE')
  assert.equal(calls, 3)
  assert.deepEqual(delays, [150, 300])
})
