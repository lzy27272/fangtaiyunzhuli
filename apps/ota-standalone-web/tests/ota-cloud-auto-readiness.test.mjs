import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createReadyCloudAutoTick, queryCloudApiReady } from '../../../tools/uat/ota-cloud-auto-readiness.mjs'

test('API readiness uses only the loopback health endpoint and accepts HTTP 200', async () => {
  for (const status of [200, 204, 301, 400, 503]) {
    let checked = false, canceled = false
    const ready = await queryCloudApiReady({ request: async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:8091/health')
      assert.equal(options.method, 'GET')
      assert.equal(options.redirect, 'error')
      assert.ok(options.signal instanceof AbortSignal)
      checked = true
      return { status, body: { cancel: async () => { canceled = true } } }
    } })
    assert.equal(ready, status === 200)
    assert.equal(checked && canceled, true)
  }
  assert.equal(await queryCloudApiReady({ request: async () => { throw new Error('connection refused') } }), false)
})

test('API health timeout remains not ready', async () => {
  const keepAlive = setTimeout(() => {}, 100)
  try {
    const request = (_url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    assert.equal(await queryCloudApiReady({ request, timeoutMs: 5 }), false)
  } finally { clearTimeout(keepAlive) }
})

test('unavailable API never starts a tick or consumes its pending startup catch-up', async () => {
  const health = [false, false, true, true], calls = []
  const run = createReadyCloudAutoTick({ apiReady: async () => health.shift(),
    autoTick: async options => { calls.push(options); return false } })
  assert.equal(await run(), false)
  assert.equal(await run(), false)
  assert.equal(calls.length, 0)
  assert.equal(await run(), false)
  assert.equal(await run(), false)
  assert.deepEqual(calls, [{ startup: true }, { startup: false }])
})

test('a tick that has actually started cannot regain the startup flag after failure', async () => {
  const calls = []
  const run = createReadyCloudAutoTick({ apiReady: async () => true, autoTick: async options => {
    calls.push(options)
    if (calls.length === 1) throw new Error('OTA_CLOUD_UNAVAILABLE')
    return false
  } })
  await assert.rejects(run(), { message: 'OTA_CLOUD_UNAVAILABLE' })
  assert.equal(await run(), false)
  assert.deepEqual(calls, [{ startup: true }, { startup: false }])
})

test('concurrent timer and startup calls share one readiness check and one active tick', async () => {
  let readyChecks = 0, resolveReady, resolveTick, notifyTick
  const readiness = new Promise(resolve => { resolveReady = resolve })
  const tick = new Promise(resolve => { resolveTick = resolve })
  const started = new Promise(resolve => { notifyTick = resolve })
  const calls = []
  const run = createReadyCloudAutoTick({ apiReady: async () => { readyChecks++; return readiness },
    autoTick: async options => { calls.push(options); notifyTick(); return tick } })
  const first = run()
  assert.equal(await run(), false)
  assert.equal(readyChecks, 1)
  assert.equal(calls.length, 0)
  resolveReady(true)
  await started
  assert.equal(await run(), false)
  assert.equal(readyChecks, 1)
  assert.deepEqual(calls, [{ startup: true }])
  resolveTick(true)
  assert.equal(await first, true)
  assert.equal(await run(), true)
  assert.deepEqual(calls, [{ startup: true }, { startup: false }])
})

test('canonical release includes the automatic readiness runtime module', () => {
  const payload = readFileSync(new URL('../../../infra/ota-standalone-server/scripts/Publish-OtaStandaloneServer.ps1', import.meta.url), 'utf8')
  assert.ok(payload.includes("'tools/uat/ota-cloud-auto-readiness.mjs'"))
})
