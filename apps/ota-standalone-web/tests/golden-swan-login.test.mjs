import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { createGoldenSwanLoginManager } from '../../../tools/uat/golden-swan-login.mjs'

const hotel = { tenantId: 'tenant-example', hotelId: 'hotel-example', pmsSystemCode: 'OTHER', pmsSystemName: '金天鹅' }
const store = { hotelCode: 'vendor-hotel-example', groupCode: 'vendor-group-example' }
const credentials = { username: 'example-user', password: 'example-password' }
const configSignature = 'example-config-version'
const portalUrl = 'https://pms.tianehui.cn/pms/'
const ticket = ['example', 'vendor', 'session'].join('-')
const nativeLoginUrl = 'https://login.tianehui.cn/pms-login'
const imageFixture = Buffer.from([137, 80, 78, 71])
const ssoResult = { code: 0, data: { ticket, groupCode: store.groupCode, hotels: [{ hotelcode: store.hotelCode }] } }

function browserFixture({ result = ssoResult, requestHotel = store.hotelCode, requestTicket = ticket,
  imageUrl = 'https://g.tianehui.cn/r-jte/verifycode/pic', selectedSite = portalUrl, responseError = null } = {}) {
  const calls = { launches: 0, closes: 0, screenshots: 0, submits: 0, exchanges: [], fills: [] }
  const launchBrowser = async () => {
    calls.launches += 1
    const context = new EventEmitter()
    let url = 'https://login.tianehui.cn/login?return=example'
    let routeHandler
    context.route = async (pattern, handler) => {
      assert.equal(pattern, nativeLoginUrl)
      routeHandler = handler
    }
    context.unroute = async (pattern, handler) => {
      assert.equal(pattern, nativeLoginUrl)
      assert.equal(handler, routeHandler)
      routeHandler = null
    }
    const response = {
      status: () => 200,
      headers: () => ({ 'content-type': 'application/json;charset=utf-8' }),
      ok: () => true,
      body: async () => {
        calls.exchanges.push('read')
        if (responseError) throw responseError
        return Buffer.from(JSON.stringify(result))
      },
      dispose: async () => { calls.exchanges.push('dispose') },
    }
    const page = {
      url: () => url,
      goto: async target => assert.equal(target, portalUrl),
      locator: (selector) => ({
        waitFor: async () => {
          if (selector === '#isShow') throw new Error('No hotel chooser in sample')
        },
        evaluate: async fn => fn(selector === 'form#loginForm'
          ? { action: nativeLoginUrl } : { src: imageUrl, decode: async () => {} }),
        screenshot: async () => {
          assert.equal(selector, 'img#imageValidate')
          calls.screenshots += 1
          return imageFixture
        },
        fill: async value => { calls.fills.push({ selector, value }) },
        click: async () => {
          assert.equal(selector, 'input#submit[type="button"]')
          calls.submits += 1
          await routeHandler({
            request: () => ({ method: () => 'POST' }),
            fetch: async options => {
              assert.deepEqual(options, { maxRedirects: 0, maxRetries: 0, timeout: 15_000 })
              calls.exchanges.push('fetch')
              return response
            },
            fulfill: async options => {
              assert.deepEqual(options, { response })
              assert.deepEqual(calls.exchanges, ['fetch', 'read'])
              calls.exchanges.push('fulfill')
              url = selectedSite
              context.emit('request', {
                url: () => 'https://g.tianehui.cn/r-jte/pms-biz/business-data/real-time-data',
                headers: () => ({ hotelcode: requestHotel, ticket: requestTicket }),
              })
            },
            abort: async () => { calls.exchanges.push('abort') },
          })
        },
      }),
    }
    context.newPage = async () => page
    context.waitForEvent = async () => { throw new Error('No more native requests') }
    return { newContext: async () => context, close: async () => { calls.closes += 1 } }
  }
  return { launchBrowser, calls }
}

const prepare = manager => manager.prepare({ hotel, credentials, portalUrl, store, configSignature })
const challengeInput = challenge => ({ hotel, challengeId: challenge.challengeId, configSignature })

test('captures only the native CAPTCHA and consumes one session after scope-verified vendor traffic', async () => {
  const { launchBrowser, calls } = browserFixture()
  const manager = createGoldenSwanLoginManager({ launchBrowser, now: () => 1_800_000_000_000 })
  const challenge = await prepare(manager)
  assert.equal(challenge.state, 'WAITING_FOR_CAPTCHA')
  assert.equal(challenge.captchaImage, `data:image/png;base64,${imageFixture.toString('base64')}`)
  assert.equal(Date.parse(challenge.expiresAt), 1_800_000_600_000)
  assert.equal(calls.submits, 0)
  assert.equal(calls.fills.length, 0)
  assert.deepEqual(await prepare(manager), challenge)
  assert.equal(calls.launches, 1)
  assert.equal(manager.status({ hotel: { ...hotel, hotelId: 'different-store' }, challengeId: challenge.challengeId }), null)

  const input = challengeInput(challenge)
  await assert.rejects(manager.submit({ ...input, configSignature: 'newer-config', captcha: 'A1b2' }), /CHALLENGE_CHANGED/u)
  await assert.rejects(manager.submit({ ...input, captcha: 'invalid\ninput' }), /CAPTCHA_INVALID/u)
  assert.equal(calls.submits, 0)

  const completed = await manager.submit({ ...input, captcha: 'A1b2' })
  assert.equal(completed.state, 'AUTHENTICATED')
  assert.equal(completed.captchaImage, null)
  assert.equal(calls.submits, 1)
  assert.deepEqual(calls.exchanges, ['fetch', 'read', 'fulfill', 'dispose'])
  assert.equal(calls.closes, 1)
  assert.deepEqual(calls.fills.map(({ value }) => value), [credentials.username, credentials.password, 'A1b2'])
  assert.doesNotMatch(JSON.stringify([challenge, completed]), /example-(?:user|password|vendor-session)/u)
  assert.equal(manager.takeSession({ ...input, configSignature: 'newer-config' }), null)
  assert.deepEqual(manager.takeSession(input), { ...store, ticket })
  assert.equal(manager.takeSession(input), null)
  assert.equal((await manager.submit({ ...input, captcha: 'Z9c3' })).state, 'AUTHENTICATED')
  assert.equal(calls.submits, 1)
})

test('expires the challenge without filling or submitting credentials', async () => {
  const { launchBrowser, calls } = browserFixture()
  let now = 1_800_000_000_000
  const manager = createGoldenSwanLoginManager({ launchBrowser, now: () => now })
  const challenge = await prepare(manager)
  now += 600_001
  const state = manager.status(challengeInput(challenge))
  assert.equal(state.state, 'EXPIRED')
  assert.equal(state.captchaImage, null)
  assert.equal(state.errorCode, 'GOLDEN_SWAN_CAPTCHA_EXPIRED')
  assert.equal((await manager.submit({ ...challengeInput(challenge), captcha: 'A1b2' })).state, 'EXPIRED')
  assert.equal(calls.fills.length, 0)
  assert.equal(calls.submits, 0)
  assert.equal(calls.closes, 1)
})

test('scopes status and refresh to the current configuration and CAPTCHA generation', async () => {
  const { launchBrowser, calls } = browserFixture()
  const manager = createGoldenSwanLoginManager({ launchBrowser })
  const pending = prepare(manager)
  const preparing = manager.status({ hotel, configSignature })
  assert.equal(preparing.state, 'PREPARING')
  assert.equal(preparing.captchaImage, null)
  assert.deepEqual(await prepare(manager), preparing)
  const first = await pending
  assert.equal(manager.status({ hotel, configSignature: 'other-configuration' }), null)
  await assert.rejects(manager.submit({ hotel, configSignature, captcha: 'A1b2' }), /CHALLENGE_CHANGED/u)
  const refresh = (expectedChallengeId) => manager.prepare({
    hotel, credentials, portalUrl, store, configSignature, refresh: true, expectedChallengeId,
  })
  const second = await refresh(first.challengeId)
  assert.notEqual(second.challengeId, first.challengeId)
  await assert.rejects(refresh(first.challengeId), /CHALLENGE_CHANGED/u)
  assert.equal(manager.status({ hotel, configSignature }).challengeId, second.challengeId)
  assert.equal(calls.launches, 2)
  assert.equal(calls.closes, 1)
  assert.equal(calls.submits, 0)
})

test('keeps verification exclusive through session persistence and preserves the saved state after CAPTCHA expiry', async () => {
  const { launchBrowser, calls } = browserFixture()
  let now = 1_800_000_000_000
  const manager = createGoldenSwanLoginManager({ launchBrowser, now: () => now })
  const challenge = await prepare(manager)
  const input = challengeInput(challenge)
  const { promise: saving, resolve: startedSaving } = Promise.withResolvers()
  const { promise: finishSave, resolve: saved } = Promise.withResolvers()
  const submission = manager.submit({ ...input, captcha: 'A1b2', onAuthenticated: async session => {
    assert.deepEqual(session, { ...store, ticket })
    startedSaving()
    await finishSave
  } })
  await saving
  now = Date.parse(challenge.expiresAt) + 1
  const verifying = manager.status(input)
  assert.equal(verifying.state, 'VERIFYING')
  assert.equal(verifying.captchaImage, null)
  assert.equal(manager.takeSession(input), null)
  assert.deepEqual(await prepare(manager), verifying)
  await assert.rejects(manager.prepare({ hotel, credentials, portalUrl, store, configSignature,
    refresh: true, expectedChallengeId: challenge.challengeId }), /LOGIN_BUSY/u)
  await assert.rejects(manager.submit({ ...input, captcha: 'A1b2' }), /LOGIN_BUSY/u)
  saved()
  assert.equal((await submission).state, 'AUTHENTICATED')
  assert.equal(manager.status(input).state, 'AUTHENTICATED')
  assert.equal(manager.takeSession(input), null)
  assert.equal(calls.submits, 1)
})

test('reports persistence failure without retaining a verified ticket or retrying the CAPTCHA', async () => {
  const { launchBrowser, calls } = browserFixture()
  const manager = createGoldenSwanLoginManager({ launchBrowser, logNativeFailure: () => {} })
  const challenge = await prepare(manager)
  const submitted = { ...challengeInput(challenge), captcha: 'A1b2' }
  const failed = await manager.submit({ ...submitted, onAuthenticated() { throw new Error('private persistence failure') } })
  assert.equal(failed.state, 'FAILED')
  assert.equal(failed.errorCode, 'GOLDEN_SWAN_SESSION_SAVE_FAILED')
  assert.equal(manager.takeSession(submitted), null)
  assert.deepEqual(await manager.submit(submitted), failed)
  assert.equal(calls.submits, 1)
})

test('does not reuse a rejected CAPTCHA or expose an unverified store session', async () => {
  for (const [fixture, safeError] of [
    [{ result: { code: -1, msg: '验证码错误' } }, 'GOLDEN_SWAN_CAPTCHA_REJECTED'],
    [{ result: { ...ssoResult, data: { ...ssoResult.data, groupCode: 'other-group' } } }, 'GOLDEN_SWAN_STORE_SCOPE_MISMATCH'],
    [{ requestHotel: 'other-store' }, 'GOLDEN_SWAN_LOGIN_TICKET_UNVERIFIED'],
    [{ requestTicket: 'different-observed-value' }, 'GOLDEN_SWAN_LOGIN_TICKET_UNVERIFIED'],
  ]) {
    const { launchBrowser, calls } = browserFixture(fixture)
    const manager = createGoldenSwanLoginManager({ launchBrowser, logNativeFailure: () => {} })
    const challenge = await prepare(manager)
    const input = challengeInput(challenge)
    const failed = await manager.submit({ ...input, captcha: 'A1b2' })
    assert.equal(failed.state, 'FAILED')
    assert.equal(failed.errorCode, safeError)
    assert.equal(failed.captchaImage, null)
    assert.equal(manager.takeSession(input), null)
    assert.equal((await manager.submit({ ...input, captcha: 'Z9c3' })).state, 'FAILED')
    assert.equal(calls.submits, 1)
    const replacement = await prepare(manager)
    assert.notEqual(replacement.challengeId, challenge.challengeId)
    assert.equal(calls.submits, 1)
  }
})

test('converts safe native numeric identities without weakening exact report store comparison', async () => {
  const numeric = { groupCode: '25', hotelCode: '71' }
  const { launchBrowser } = browserFixture({
    result: { code: '0', data: { ticket, groupCode: 25, hotels: [{ hotelcode: 71 }] } },
    requestHotel: numeric.hotelCode,
  })
  const manager = createGoldenSwanLoginManager({ launchBrowser })
  const challenge = await manager.prepare({ hotel, credentials, portalUrl, store: numeric, configSignature })
  const input = challengeInput(challenge)
  const accepted = await manager.submit({ ...input, captcha: 'A1b2' })
  assert.equal(accepted.state, 'AUTHENTICATED')
  assert.deepEqual(manager.takeSession(input), { ...numeric, ticket })
})

test('records only fixed failure metadata when the native JSON body cannot be read', async () => {
  const logged = []
  const { launchBrowser, calls } = browserFixture({ responseError: new SyntaxError('example-private-original-response') })
  const manager = createGoldenSwanLoginManager({ launchBrowser, logNativeFailure: event => logged.push(event) })
  const challenge = await prepare(manager)
  const failed = await manager.submit({ ...challengeInput(challenge), captcha: 'A1b2' })
  assert.equal(failed.state, 'FAILED')
  assert.equal(failed.errorCode, 'GOLDEN_SWAN_LOGIN_RESPONSE_INVALID')
  assert.equal(calls.submits, 1)
  assert.deepEqual(logged, [{ event: 'GOLDEN_SWAN_NATIVE_LOGIN_FAILURE', stage: 'READ_LOGIN_RESPONSE',
    errorType: 'SyntaxError', code: 'GOLDEN_SWAN_LOGIN_RESPONSE_INVALID',
    response: { status: 200, contentType: 'application/json', rootType: 'undefined',
      vendorCode: null, dataType: 'undefined', dataFields: [] } }])
  assert.doesNotMatch(JSON.stringify(logged), /example-private-original-response|example-password|A1b2/u)
})

test('never screenshots an unexpected image origin', async () => {
  const { launchBrowser, calls } = browserFixture({ imageUrl: 'https://example.invalid/untrusted-image' })
  const manager = createGoldenSwanLoginManager({ launchBrowser })
  const challenge = await prepare(manager)
  assert.equal(challenge.state, 'FAILED')
  assert.equal(challenge.errorCode, 'GOLDEN_SWAN_CAPTCHA_IMAGE_UNVERIFIED')
  assert.equal(calls.screenshots, 0)
  assert.equal(calls.submits, 0)
})
