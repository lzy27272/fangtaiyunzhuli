import test from 'node:test'
import assert from 'node:assert/strict'
import { queryCloudHotelActive } from '../../../tools/uat/ota-cloud-hotel-active.mjs'

const hotel = { tenantId: 'tenant-test', hotelId: 'hotel-test' }

test('hotel activity check accepts only 204 as active and 404 as inactive', async () => {
  for (const [status, expected] of [[204, true], [404, false]]) {
    const calls = []
    const result = await queryCloudHotelActive(hotel, { request: async (...args) => {
      calls.push(args)
      return { status }
    } })
    assert.equal(result, expected)
    assert.equal(calls.length, 1)
    assert.equal(calls[0][0], 'http://127.0.0.1:8091/internal/ota-cloud/hotel-active')
    assert.equal(calls[0][1].method, 'POST')
    assert.equal(calls[0][1].redirect, 'error')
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
  await assert.rejects(queryCloudHotelActive(hotel, { request: async () => {
    throw new Error('private network detail')
  } }), error => error.message === 'OTA_CLOUD_UNAVAILABLE')
  for (const status of [200, 400, 500, 503]) {
    await assert.rejects(queryCloudHotelActive(hotel, { request: async () => ({ status }) }),
      error => error.message === 'OTA_CLOUD_UNAVAILABLE')
  }
})

test('hotel activity timeout is unavailable, not evidence that the hotel was retired', async () => {
  const request = (_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  await assert.rejects(queryCloudHotelActive(hotel, { request, timeoutMs: 5 }),
    error => error.message === 'OTA_CLOUD_UNAVAILABLE')
})
