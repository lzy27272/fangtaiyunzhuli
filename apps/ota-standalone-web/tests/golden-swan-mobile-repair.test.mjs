import assert from 'node:assert/strict'
import test from 'node:test'
import { createGoldenSwanMobileRepair } from '../../../tools/uat/golden-swan-mobile-repair.mjs'

const hotel = {
  tenantId: 'example-tenant', hotelId: 'example-hotel-017', hotelCode: '017',
  hotelName: '测试门店', vendorKey: 'OTHER:金天鹅', configSignature: 'example-config',
}
const anotherHotel = { ...hotel, hotelId: 'example-hotel-018', hotelCode: '018' }
const image = 'data:image/png;base64,aGVsbG8='
const start = Date.parse('2026-12-03T02:00:00.000Z')
const captchaView = (number, now) => ({
  state: 'WAITING_FOR_CAPTCHA', challengeId: `example-native-${number}`,
  expiresAt: new Date(now + 10 * 60_000).toISOString(), captchaImage: image,
})

function harness(overrides = {}) {
  let clock = start
  let tokenNumber = 0
  const calls = { prepare: [], submit: [], collect: [] }
  const scopes = new Map([[hotel.hotelId, { ...hotel }], [anotherHotel.hotelId, { ...anotherHotel }]])
  const service = createGoldenSwanMobileRepair({
    now: () => clock,
    tokenBytes: () => Buffer.alloc(32, ++tokenNumber),
    resolveScope: hotelId => scopes.get(hotelId),
    async prepareLogin(scope, options) {
      calls.prepare.push({ scope, options })
      return overrides.prepareLogin
        ? overrides.prepareLogin(scope, options)
        : captchaView(calls.prepare.length, clock)
    },
    async submitLogin(scope, options) {
      calls.submit.push({ scope, options })
      return overrides.submitLogin
        ? overrides.submitLogin(scope, options)
        : { state: 'AUTHENTICATED', challengeId: options.challengeId }
    },
    async collectPms(scope) {
      calls.collect.push(scope)
      return overrides.collectPms
        ? overrides.collectPms(scope)
        : { run: { status: 'SUCCEEDED', sourceCount: 7, successfulSourceCount: 7, privateField: 'example-opaque-value' } }
    },
  })
  return { service, calls, scopes, advance: ms => { clock += ms } }
}

test('mobile capability starts idle and exposes only its own hotel and public challenge', async () => {
  const { service, calls } = harness()
  const issued = service.issue(hotel.hotelId)
  assert.match(issued.token, /^[A-Za-z0-9_-]{43}$/u)
  assert.equal(issued.hotelCode, '017')
  assert.equal(issued.expiresAt, '2026-12-03T02:30:00.000Z')
  assert.equal(service.status(issued.token).state, 'IDLE')
  assert.equal(service.status('example-invalid-link'), null)
  assert.equal(calls.prepare.length, 0)
  const other = service.issue(anotherHotel.hotelId)
  const [a, b] = await Promise.all([service.prepare(issued.token), service.prepare(other.token)])
  assert.equal(a.state, 'WAITING_FOR_CAPTCHA')
  assert.equal(a.captchaImage, image)
  assert.equal(a.captchaExpiresAt, '2026-12-03T02:10:00.000Z')
  assert.notEqual(a.challengeId, b.challengeId)
  assert.doesNotMatch(JSON.stringify(a), /tenantId|hotelId|configSignature|example-native|example-opaque-value/u)
  await assert.rejects(service.submit(issued.token, { challengeId: b.challengeId, captcha: 'abcd' }), /CHALLENGE_CHANGED/u)
  await assert.rejects(service.submit(issued.token, { challengeId: a.challengeId, captcha: '限...' }), /CAPTCHA_INVALID/u)
  assert.equal(calls.submit.length, 0)
  const completed = await service.submit(issued.token, {
    challengeId: a.challengeId, captcha: ' abcd ', hotelId: anotherHotel.hotelId,
  })
  assert.equal(completed.state, 'COMPLETE')
  assert.equal(completed.captchaImage, null)
  assert.equal(completed.challengeId, null)
  assert.deepEqual(completed.collection, { status: 'SUCCEEDED', sourceCount: 7, successfulSourceCount: 7 })
  assert.deepEqual(calls.submit, [{ scope: hotel, options: { challengeId: 'example-native-1', captcha: 'abcd' } }])
  assert.deepEqual(calls.collect, [hotel])
  assert.equal(service.status(other.token).state, 'WAITING_FOR_CAPTCHA')
  await assert.rejects(service.submit(issued.token, { challengeId: a.challengeId, captcha: 'abcd' }), /LINK_CLOSED/u)
  await assert.rejects(service.prepare(issued.token), /LINK_CLOSED/u)
})

test('preparation is singleflight and manual refresh is bound to the previous native image', async () => {
  let completePrepare
  const pending = new Promise(resolve => { completePrepare = resolve })
  let count = 0
  const { service, calls, advance } = harness({
    prepareLogin() { return ++count === 1 ? pending : captchaView(count, start + 2_000) },
  })
  const { token } = service.issue(hotel.hotelId)
  const first = service.prepare(token)
  const waiting = service.prepare(token)
  assert.equal(service.status(token).state, 'PREPARING')
  completePrepare(captchaView(1, start))
  const [a, b] = await Promise.all([first, waiting])
  assert.deepEqual(a, b)
  assert.equal(calls.prepare.length, 1)
  assert.deepEqual(calls.prepare[0].options, { refresh: false, expectedChallengeId: undefined })
  await assert.rejects(service.prepare(token), /PREPARE_THROTTLED/u)
  advance(2_000)
  const refreshed = await service.prepare(token)
  assert.notEqual(a.challengeId, refreshed.challengeId)
  assert.deepEqual(calls.prepare[1].options, { refresh: true, expectedChallengeId: 'example-native-1' })
  await assert.rejects(service.submit(token, { challengeId: a.challengeId, captcha: 'abcd' }), /CHALLENGE_CHANGED/u)
  for (let index = 0; index < 3; index += 1) {
    advance(2_000)
    await service.prepare(token)
  }
  advance(2_000)
  await assert.rejects(service.prepare(token), /PREPARE_LIMIT/u)
  assert.equal(calls.prepare.length, 5)
})

test('an in-flight verification owns the link through collection and reports partial counts accurately', async () => {
  let completeSubmit
  const pendingSubmit = new Promise(resolve => { completeSubmit = resolve })
  let completeCollection
  const pendingCollection = new Promise(resolve => { completeCollection = resolve })
  const { service, calls } = harness({
    submitLogin: () => pendingSubmit,
    collectPms: () => pendingCollection,
  })
  const { token } = service.issue(hotel.hotelId)
  const waiting = await service.prepare(token)
  const answer = { challengeId: waiting.challengeId, captcha: 'abcd' }
  const submitted = service.submit(token, answer)
  assert.equal(service.status(token).state, 'VERIFYING')
  assert.equal(service.status(token).captchaImage, null)
  await assert.rejects(service.submit(token, answer), /BUSY/u)
  await assert.rejects(service.prepare(token), /BUSY/u)
  assert.throws(() => service.issue(hotel.hotelId), /BUSY/u)
  completeSubmit({ state: 'AUTHENTICATED', challengeId: 'example-native-1' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(service.status(token).state, 'COLLECTING')
  assert.equal(calls.collect.length, 1)
  completeCollection({ status: 'PARTIAL', sourceCount: 7, successfulSourceCount: 6 })
  assert.deepEqual((await submitted).collection, { status: 'PARTIAL', sourceCount: 7, successfulSourceCount: 6 })
  assert.equal(service.status(token).state, 'PARTIAL')
})

test('wrong captcha requires a new human submission and has a bounded retry count', async () => {
  const { service, advance, calls } = harness({
    submitLogin: () => ({ state: 'FAILED', errorCode: 'GOLDEN_SWAN_CAPTCHA_REJECTED' }),
  })
  const { token } = service.issue(hotel.hotelId)
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const waiting = await service.prepare(token)
    const result = await service.submit(token, { challengeId: waiting.challengeId, captcha: 'abcd' })
    assert.equal(result.attemptsRemaining, 3 - attempt)
    assert.equal(result.reasonCode, 'GOLDEN_SWAN_CAPTCHA_REJECTED')
    assert.equal(result.state, attempt < 3 ? 'IDLE' : 'FAILED')
    assert.equal(result.captchaImage, null)
    advance(2_000)
  }
  await assert.rejects(service.prepare(token), /LINK_CLOSED/u)
  assert.equal(calls.submit.length, 3)
  assert.equal(calls.collect.length, 0)
})

test('native captcha errors thrown during submit also allow manual retrieval on the same link', async () => {
  const reasons = ['GOLDEN_SWAN_CAPTCHA_EXPIRED', 'GOLDEN_SWAN_CAPTCHA_REJECTED', 'GOLDEN_SWAN_CAPTCHA_EXPIRED']
  const { service, advance, calls } = harness({
    submitLogin: () => { throw new Error(reasons[calls.submit.length - 1]) },
  })
  const { token } = service.issue(hotel.hotelId)
  for (const [index, expected] of reasons.entries()) {
    const waiting = await service.prepare(token)
    const result = await service.submit(token, { challengeId: waiting.challengeId, captcha: 'abcd' })
    assert.equal(result.reasonCode, expected)
    assert.equal(result.state, index < 2 ? 'IDLE' : 'FAILED')
    assert.equal(result.attemptsRemaining, 2 - index)
    assert.equal(result.captchaImage, null)
    assert.equal(calls.prepare.length, index + 1)
    assert.equal(calls.submit.length, index + 1)
    advance(2_000)
  }
  await assert.rejects(service.prepare(token), /LINK_CLOSED/u)
  assert.equal(calls.collect.length, 0)
})

test('captcha expiry, link expiry, reissue and scope changes have separate effects', async () => {
  const { service, advance, calls, scopes } = harness()
  const { token } = service.issue(hotel.hotelId)
  const oldChallenge = await service.prepare(token)
  advance(10 * 60_000)
  assert.equal(service.status(token).state, 'IDLE')
  assert.equal(service.status(token).reasonCode, 'GOLDEN_SWAN_CAPTCHA_EXPIRED')
  await assert.rejects(service.submit(token, { challengeId: oldChallenge.challengeId, captcha: 'abcd' }), /CHALLENGE_CHANGED/u)
  assert.equal((await service.prepare(token)).state, 'WAITING_FOR_CAPTCHA')
  advance(20 * 60_000)
  assert.equal(service.status(token), null)
  await assert.rejects(service.prepare(token), /LINK_UNAVAILABLE/u)
  const a = service.issue(hotel.hotelId)
  const b = service.issue(hotel.hotelId)
  assert.equal(service.status(a.token), null)
  await service.prepare(b.token)
  scopes.get(hotel.hotelId).configSignature = 'example-changed-config'
  assert.equal(service.status(b.token), null)
  await assert.rejects(service.submit(b.token), /LINK_UNAVAILABLE/u)
  const c = service.issue(hotel.hotelId)
  scopes.get(hotel.hotelId).tenantId = 'example-other-tenant'
  assert.equal(service.status(c.token), null)
  const d = service.issue(hotel.hotelId)
  service.revokeHotel(hotel.hotelId)
  assert.equal(service.status(d.token), null)
  assert.equal(calls.submit.length, 0)
})

test('scope changes during asynchronous preparation or verification suppress stale results', async () => {
  let completePrepare
  const pendingPrepare = new Promise(resolve => { completePrepare = resolve })
  const { service, scopes } = harness({ prepareLogin: () => pendingPrepare })
  const { token } = service.issue(hotel.hotelId)
  const prepared = service.prepare(token)
  await Promise.resolve()
  scopes.get(hotel.hotelId).configSignature = 'example-other-signature'
  completePrepare(captchaView(1, start))
  await assert.rejects(prepared, /LINK_UNAVAILABLE/u)
  assert.equal(service.status(token), null)

  let completeSubmit
  const pendingSubmit = new Promise(resolve => { completeSubmit = resolve })
  const verification = harness({ submitLogin: () => pendingSubmit })
  const link = verification.service.issue(hotel.hotelId)
  const waiting = await verification.service.prepare(link.token)
  const submitted = verification.service.submit(link.token, { challengeId: waiting.challengeId, captcha: 'abcd' })
  verification.scopes.get(hotel.hotelId).vendorKey = 'OTHER:测试'
  completeSubmit({ state: 'AUTHENTICATED', challengeId: 'example-native-1' })
  await assert.rejects(submitted, /LINK_UNAVAILABLE/u)
  assert.equal(verification.calls.collect.length, 0)
})

test('failed collection and rejected credentials stay terminal with safe reasons', async () => {
  const collectionFailure = harness({ collectPms: () => { throw new Error('example-private-error') } })
  const { token } = collectionFailure.service.issue(hotel.hotelId)
  const waiting = await collectionFailure.service.prepare(token)
  const result = await collectionFailure.service.submit(token, { challengeId: waiting.challengeId, captcha: 'abcd' })
  assert.equal(result.state, 'FAILED')
  assert.equal(result.reasonCode, 'GOLDEN_SWAN_MOBILE_REPAIR_COLLECTION_FAILED')
  assert.equal(result.collection, null)
  assert.doesNotMatch(JSON.stringify(result), /example-private-error/u)
  await assert.rejects(collectionFailure.service.prepare(token), /LINK_CLOSED/u)

  const rejectedLogin = harness({
    submitLogin: () => ({ state: 'FAILED', errorCode: 'GOLDEN_SWAN_LOGIN_CREDENTIALS_REJECTED' }),
  })
  const link = rejectedLogin.service.issue(hotel.hotelId)
  const challenge = await rejectedLogin.service.prepare(link.token)
  const rejected = await rejectedLogin.service.submit(link.token, { challengeId: challenge.challengeId, captcha: 'abcd' })
  assert.equal(rejected.state, 'FAILED')
  assert.equal(rejected.reasonCode, 'GOLDEN_SWAN_LOGIN_CREDENTIALS_REJECTED')
  assert.equal(rejectedLogin.calls.collect.length, 0)
})

test('an authenticated incomplete repair can continue collecting without another CAPTCHA and completes only when all sources verify', async () => {
  let count = 0
  const { service, calls } = harness({ collectPms: () => ++count === 1
    ? { status: 'PARTIAL', sourceCount: 7, successfulSourceCount: 6, missingSources: ['预订单统计', 'private-untrusted-label'] }
    : { status: 'SUCCEEDED', sourceCount: 7, successfulSourceCount: 7 } })
  const { token } = service.issue(hotel.hotelId)
  const waiting = await service.prepare(token)
  const partial = await service.submit(token, { challengeId: waiting.challengeId, captcha: 'abcd' })
  assert.equal(partial.state, 'PARTIAL')
  assert.equal(partial.loginVerified, true)
  assert.deepEqual(partial.collection.missingSources, ['预订单统计'])
  assert.equal((await service.collect(token)).state, 'COMPLETE')
  assert.equal(calls.prepare.length, 1)
  assert.equal(calls.submit.length, 1)
  assert.equal(calls.collect.length, 2)
})

test('persistent data gaps exhaust a bounded collection budget without calling the login flow again', async () => {
  const { service, calls } = harness({ collectPms: () => ({ status: 'PARTIAL', sourceCount: 7, successfulSourceCount: 6 }) })
  const { token } = service.issue(hotel.hotelId)
  const waiting = await service.prepare(token)
  await service.submit(token, { challengeId: waiting.challengeId, captcha: 'abcd' })
  await service.collect(token)
  const partial = await service.collect(token)
  assert.equal(partial.state, 'PARTIAL')
  assert.equal(partial.collectionAttemptsRemaining, 0)
  await assert.rejects(service.collect(token), /COLLECTION_LIMIT/)
  assert.equal(calls.collect.length, 3)
  assert.equal(calls.submit.length, 1)
})

test('a renewed upstream authorization requirement is kept distinct from a data-only retry', async () => {
  const { service } = harness({ collectPms: () => { throw new Error('GOLDEN_SWAN_SESSION_EXPIRED') } })
  const { token } = service.issue(hotel.hotelId)
  const waiting = await service.prepare(token)
  const failed = await service.submit(token, { challengeId: waiting.challengeId, captcha: 'abcd' })
  assert.equal(failed.state, 'FAILED')
  assert.equal(failed.loginVerified, false)
  assert.equal(failed.reasonCode, 'GOLDEN_SWAN_MOBILE_REPAIR_REAUTH_REQUIRED')
  await assert.rejects(service.collect(token), /LINK_CLOSED/)
})
