import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const PMS_PORTAL = 'https://pms.tianehui.cn/pms/'
const LOGIN_PAGE = 'https://login.tianehui.cn/login'
const LOGIN_ACTION = 'https://login.tianehui.cn/pms-login'
const GATEWAY = 'https://g.tianehui.cn'
const CAPTCHA_PATH = '/r-jte/verifycode/pic'
const CHALLENGE_TTL_MS = 10 * 60 * 1000
const LOGIN_RESULT_TIMEOUT_MS = 20_000
const MAX_CAPTCHA_BYTES = 64 * 1024
const MAX_LOGIN_RESPONSE_BYTES = 2 * 1024 * 1024
const MAX_TICKET_LENGTH = 16 * 1024
const require = createRequire(import.meta.url)

const defaultLaunchBrowser = async () => {
  const { chromium } = require('/opt/sifangguan-ota/runtime/playwright/node_modules/playwright')
  // Chrome's local socket has a fixed path-length limit, including the API service's temporary directory.
  const scratch = await mkdtemp('/tmp/gs-login-')
  const cleanup = () => rm(scratch, { recursive: true, force: true }).catch(() => {})
  try {
    const browser = await chromium.launch({
      executablePath: '/usr/bin/google-chrome',
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
      timeout: 15_000,
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'C.UTF-8', HOME: scratch,
        XDG_CONFIG_HOME: join(scratch, 'config'), XDG_CACHE_HOME: join(scratch, 'cache'),
        XDG_DATA_HOME: join(scratch, 'data'), TMPDIR: scratch,
      },
    })
    browser.once('disconnected', () => { void cleanup() })
    return browser
  } catch (error) {
    await cleanup()
    throw error
  }
}

const validScopeCode = value => typeof value === 'string'
  && /^[a-zA-Z0-9_-]{1,64}$/u.test(value)
const validCredential = (value, maxLength) => typeof value === 'string'
  && value.length > 0 && value.length <= maxLength && !/[\r\n\u0000]/u.test(value)
const validTicket = value => typeof value === 'string'
  && value.length <= MAX_TICKET_LENGTH && /^[\x21-\x7e]+$/u.test(value)
const currentLoginPage = page => {
  const url = new URL(page.url())
  return `${url.origin}${url.pathname}` === LOGIN_PAGE
}

const scopeKey = hotel => {
  const name = typeof hotel?.pmsSystemName === 'string' ? hotel.pmsSystemName.normalize('NFKC').trim() : ''
  if (hotel?.pmsSystemCode !== 'OTHER' || name !== '金天鹅'
    || !validScopeCode(hotel.tenantId) || !validScopeCode(hotel.hotelId)) {
    throw new Error('GOLDEN_SWAN_STORE_SCOPE_INVALID')
  }
  return `${hotel.tenantId}:${hotel.hotelId}`
}

const validLoginPortal = value => value === PMS_PORTAL || value === PMS_PORTAL.slice(0, -1)
const nativeStoreCode = value => typeof value === 'string' ? value
  : Number.isSafeInteger(value) ? String(value) : null

const safeErrorType = error => ['Error', 'TimeoutError', 'TypeError', 'SyntaxError', 'AbortError'].includes(error?.name)
  ? error.name : 'OtherError'

const defaultLogNativeFailure = event => process.stderr.write(`${JSON.stringify(event)}\n`)

const publicChallenge = challenge => {
  const state = challenge.submitting ? 'VERIFYING'
    : challenge.pending && challenge.state === 'WAITING_FOR_CAPTCHA' ? 'PREPARING' : challenge.state
  return {
    state,
    challengeId: challenge.challengeId,
    expiresAt: new Date(challenge.expiresAt).toISOString(),
    captchaImage: state === 'WAITING_FOR_CAPTCHA' ? challenge.captchaImage : null,
    errorCode: state === 'VERIFYING' ? null : challenge.errorCode,
  }
}

async function readLoginCaptcha(page) {
  const username = page.locator('input#username[name="username"]')
  const password = page.locator('input#password[name="password"]')
  const captchaInput = page.locator('input#imageValidate_[name="imageValidate"]')
  const form = page.locator('form#loginForm')
  const image = page.locator('img#imageValidate')
  const submit = page.locator('input#submit[type="button"]')
  await username.waitFor({ state: 'visible', timeout: LOGIN_RESULT_TIMEOUT_MS })
  await Promise.all([password, captchaInput, image, submit].map(locator => locator.waitFor({
    state: 'visible', timeout: 5_000,
  })))
  if (!currentLoginPage(page) || await form.evaluate(element => element.action) !== LOGIN_ACTION) {
    throw new Error('GOLDEN_SWAN_LOGIN_PAGE_UNVERIFIED')
  }
  const src = new URL(await image.evaluate(element => element.src))
  if (src.origin !== GATEWAY || src.pathname !== CAPTCHA_PATH) {
    throw new Error('GOLDEN_SWAN_CAPTCHA_IMAGE_UNVERIFIED')
  }
  await image.evaluate(element => element.decode(), undefined, { timeout: 5_000 })
  const png = await image.screenshot({ type: 'png', timeout: 5_000 })
  if (!Buffer.isBuffer(png) || png.length === 0 || png.length > MAX_CAPTCHA_BYTES) {
    throw new Error('GOLDEN_SWAN_CAPTCHA_IMAGE_UNVERIFIED')
  }
  return { username, password, captchaInput, form, submit, captchaImage: `data:image/png;base64,${png.toString('base64')}` }
}

function readAuthenticatedStore(result, store) {
  if (!result || typeof result !== 'object' || Array.isArray(result) || !Object.hasOwn(result, 'code')) {
    throw new Error('GOLDEN_SWAN_LOGIN_RESPONSE_INVALID')
  }
  if (![0, '0'].includes(result?.code)) {
    const message = `${typeof result?.msg === 'string' ? result.msg : ''} ${typeof result?.message === 'string' ? result.message : ''}`
    if (/验证码|校验码|图形校验/u.test(message)) throw new Error('GOLDEN_SWAN_CAPTCHA_REJECTED')
    if (/账号|帐号|密码|用户/u.test(message)) throw new Error('GOLDEN_SWAN_LOGIN_CREDENTIALS_REJECTED')
    throw new Error('GOLDEN_SWAN_LOGIN_REJECTED')
  }
  const { groupCode, hotels, ticket } = result.data ?? {}
  if (nativeStoreCode(groupCode) !== store.groupCode || !Array.isArray(hotels)
    || hotels.filter(candidate => nativeStoreCode(candidate?.hotelcode) === store.hotelCode).length !== 1) {
    throw new Error('GOLDEN_SWAN_STORE_SCOPE_MISMATCH')
  }
  if (!validTicket(ticket)) throw new Error('GOLDEN_SWAN_LOGIN_TICKET_UNVERIFIED')
  return ticket
}

async function selectNativeHotel(page, hotelCode) {
  const selection = page.locator('#isShow')
  const opened = await selection.waitFor({ state: 'visible', timeout: 1_500 }).then(() => true, () => false)
  if (!opened) return
  if (!currentLoginPage(page)) throw new Error('GOLDEN_SWAN_LOGIN_PAGE_UNVERIFIED')
  const picker = selection.locator('input#taskExpression')
  await picker.fill('')
  await picker.click({ timeout: 5_000 })
  const choices = selection.locator('#expression li.lis')
  const matches = await choices.evaluateAll((elements, expected) => elements.flatMap((element, index) =>
    element.querySelector('span[class^="hvalue"]')?.textContent === expected ? [index] : []), hotelCode)
  if (matches.length !== 1) throw new Error('GOLDEN_SWAN_STORE_SCOPE_MISMATCH')
  await choices.nth(matches[0]).click({ timeout: 5_000 })
  await selection.locator('input#confirm[type="button"]').click({ timeout: 5_000 })
}

const matchesGatewayTicket = (request, hotelCode, ticket) => {
  const url = new URL(request.url())
  const headers = request.headers()
  return url.origin === GATEWAY && url.pathname.startsWith('/r-jte/')
    && headers.hotelcode === hotelCode && headers.ticket === ticket
}

const nativeValueType = value => Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value

const safeLoginResponseShape = ({ status, contentType, result }) => ({
  status, contentType, rootType: nativeValueType(result),
  vendorCode: typeof result?.code === 'number' && Number.isSafeInteger(result.code) && Math.abs(result.code) < 10_000
    ? result.code : typeof result?.code === 'string' && /^-?\d{1,4}$/u.test(result.code) ? Number(result.code) : null,
  dataType: nativeValueType(result?.data),
  dataFields: ['ticket', 'groupCode', 'hotels', 'referer', 'hotelCode', 'isadmin']
    .filter(key => result?.data && Object.hasOwn(result.data, key)),
})

const unavailableLoginResponse = (stage, errorType = 'Error') => ({
  status: null, contentType: null, stage, errorType, errorCode: 'GOLDEN_SWAN_LOGIN_RESPONSE_UNAVAILABLE',
})

async function interceptNativeLoginResponse(context) {
  let attempted = false
  let resolveResult
  const result = new Promise(resolve => { resolveResult = resolve })
  const routeLogin = async route => {
    if (route.request().method() !== 'POST') {
      await route.continue().catch(() => {})
      return
    }
    if (attempted) {
      await route.abort().catch(() => {})
      return
    }
    attempted = true
    let response
    let outcome
    try {
      response = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout: 15_000 })
      const status = response.status()
      const mediaType = response.headers()['content-type']?.split(';')[0].trim().toLowerCase()
      const contentType = ['application/json', 'text/html', 'text/plain'].includes(mediaType) ? mediaType
        : mediaType ? 'other' : null
      if (!response.ok()) {
        outcome = { ...unavailableLoginResponse('WAIT_LOGIN_RESPONSE'), status, contentType }
      } else {
        try {
          // Keep the browser's native XHR paused until the upstream body is read.
          // Otherwise its immediate vendor redirect can dispose the browser response.
          const body = await response.body()
          if (body.length > MAX_LOGIN_RESPONSE_BYTES) throw new Error('GOLDEN_SWAN_LOGIN_RESPONSE_TOO_LARGE')
          outcome = { status, contentType, result: JSON.parse(body.toString('utf8')) }
        } catch (error) {
          outcome = { status, contentType, stage: 'READ_LOGIN_RESPONSE',
            errorCode: 'GOLDEN_SWAN_LOGIN_RESPONSE_INVALID', errorType: safeErrorType(error) }
        }
      }
      await route.fulfill({ response })
    } catch (error) {
      outcome = unavailableLoginResponse(response ? 'RETURN_LOGIN_RESPONSE' : 'WAIT_LOGIN_RESPONSE', safeErrorType(error))
      await route.abort().catch(() => {})
    } finally {
      resolveResult(outcome)
      await response?.dispose().catch(() => {})
    }
  }
  await context.route(LOGIN_ACTION, routeLogin)
  return {
    async read() {
      let timeout
      try {
        return await Promise.race([result, new Promise(resolve => {
          timeout = setTimeout(() => resolve(unavailableLoginResponse('WAIT_LOGIN_RESPONSE', 'TimeoutError')), LOGIN_RESULT_TIMEOUT_MS)
        })])
      } finally { clearTimeout(timeout) }
    },
    stop: () => context.unroute(LOGIN_ACTION, routeLogin).catch(() => {}),
  }
}

async function finishNativeLogin(challenge, captcha, now) {
  const { page, context, controls, credentials, store } = challenge
  challenge.nativeStage = 'VERIFY_LOGIN_PAGE'
  if (!currentLoginPage(page)) throw new Error('GOLDEN_SWAN_LOGIN_PAGE_UNVERIFIED')
  const requests = []
  const capture = request => {
    const url = new URL(request.url())
    if (requests.length < 80 && url.origin === GATEWAY && url.pathname.startsWith('/r-jte/')) requests.push(request)
  }
  let nativeResponse
  context.on('request', capture)
  try {
    challenge.nativeStage = 'FILL_USERNAME'
    await controls.username.fill(credentials.username)
    challenge.nativeStage = 'FILL_PASSWORD'
    await controls.password.fill(credentials.password)
    challenge.nativeStage = 'FILL_CAPTCHA'
    await controls.captchaInput.fill(captcha)
    challenge.nativeStage = 'VERIFY_LOGIN_FORM'
    if (!currentLoginPage(page) || await controls.form.evaluate(element => element.action) !== LOGIN_ACTION) {
      throw new Error('GOLDEN_SWAN_LOGIN_PAGE_UNVERIFIED')
    }
    challenge.nativeStage = 'WATCH_LOGIN_RESPONSE'
    nativeResponse = await interceptNativeLoginResponse(context)
    if (Number(now()) >= challenge.expiresAt) throw new Error('GOLDEN_SWAN_CAPTCHA_EXPIRED')
    challenge.nativeStage = 'CLICK_LOGIN_BUTTON'
    await controls.submit.click({ timeout: 5_000, noWaitAfter: true })
    challenge.nativeStage = 'WAIT_LOGIN_RESPONSE'
    const login = await nativeResponse.read()
    challenge.nativeResponse = safeLoginResponseShape(login)
    if (login.errorCode) {
      challenge.nativeStage = login.stage
      challenge.nativeErrorType = login.errorType ?? 'Error'
      throw new Error(login.errorCode)
    }
    challenge.nativeStage = 'VERIFY_VENDOR_SCOPE'
    const ticket = readAuthenticatedStore(login.result, store)
    challenge.nativeStage = 'SELECT_NATIVE_HOTEL'
    await selectNativeHotel(page, store.hotelCode)
    challenge.nativeStage = 'VERIFY_GATEWAY_SESSION'
    const matches = request => matchesGatewayTicket(request, store.hotelCode, ticket)
    if (!requests.some(matches)) {
      const observed = await context.waitForEvent('request', {
        predicate: matches, timeout: LOGIN_RESULT_TIMEOUT_MS,
      }).catch(() => null)
      if (!observed && !requests.some(matches)) {
        throw new Error('GOLDEN_SWAN_LOGIN_TICKET_UNVERIFIED')
      }
    }
    return { ticket, hotelCode: store.hotelCode, groupCode: store.groupCode }
  } finally {
    await nativeResponse?.stop()
    context.off('request', capture)
  }
}

const safeErrorCodes = new Set([
  'GOLDEN_SWAN_CAPTCHA_IMAGE_UNVERIFIED', 'GOLDEN_SWAN_LOGIN_PAGE_UNVERIFIED',
  'GOLDEN_SWAN_LOGIN_RESPONSE_UNAVAILABLE', 'GOLDEN_SWAN_LOGIN_RESPONSE_INVALID', 'GOLDEN_SWAN_LOGIN_TICKET_UNVERIFIED',
  'GOLDEN_SWAN_CAPTCHA_REJECTED', 'GOLDEN_SWAN_LOGIN_CREDENTIALS_REJECTED',
  'GOLDEN_SWAN_LOGIN_REJECTED', 'GOLDEN_SWAN_STORE_SCOPE_MISMATCH',
  'GOLDEN_SWAN_LOGIN_CONFIG_CHANGED',
])

const stageErrorCodes = new Map([
  ...['FILL_USERNAME', 'FILL_PASSWORD', 'FILL_CAPTCHA', 'CLICK_LOGIN_BUTTON']
    .map(stage => [stage, 'GOLDEN_SWAN_LOGIN_FORM_UNAVAILABLE']),
  ['VERIFY_LOGIN_PAGE', 'GOLDEN_SWAN_LOGIN_PAGE_UNVERIFIED'],
  ['VERIFY_LOGIN_FORM', 'GOLDEN_SWAN_LOGIN_PAGE_UNVERIFIED'],
  ['WATCH_LOGIN_RESPONSE', 'GOLDEN_SWAN_LOGIN_RESPONSE_UNAVAILABLE'],
  ['WAIT_LOGIN_RESPONSE', 'GOLDEN_SWAN_LOGIN_RESPONSE_UNAVAILABLE'],
  ['READ_LOGIN_RESPONSE', 'GOLDEN_SWAN_LOGIN_RESPONSE_INVALID'],
  ['RETURN_LOGIN_RESPONSE', 'GOLDEN_SWAN_LOGIN_RESPONSE_UNAVAILABLE'],
  ['VERIFY_VENDOR_SCOPE', 'GOLDEN_SWAN_LOGIN_RESPONSE_INVALID'],
  ['SELECT_NATIVE_HOTEL', 'GOLDEN_SWAN_STORE_SELECTION_UNAVAILABLE'],
  ['VERIFY_GATEWAY_SESSION', 'GOLDEN_SWAN_LOGIN_TICKET_UNVERIFIED'],
  ['SAVE_SESSION', 'GOLDEN_SWAN_SESSION_SAVE_FAILED'],
])

export function createGoldenSwanLoginManager({
  launchBrowser = defaultLaunchBrowser, now = Date.now, logNativeFailure = defaultLogNativeFailure,
} = {}) {
  const challenges = new Map()

  async function closeBrowser(challenge) {
    const browser = challenge.browser
    challenge.browser = null
    challenge.page = null
    challenge.context = null
    challenge.controls = null
    challenge.credentials = null
    challenge.captchaImage = null
    await browser?.close().catch(() => {})
  }

  function expire(challenge) {
    if (Number(now()) < challenge.expiresAt) return
    if (challenge.state === 'AUTHENTICATED') challenge.session = null
    if (challenge.state !== 'WAITING_FOR_CAPTCHA' || challenge.submitting) return
    challenge.state = 'EXPIRED'
    challenge.errorCode = 'GOLDEN_SWAN_CAPTCHA_EXPIRED'
    void closeBrowser(challenge)
  }

  function find(hotel, challengeId, configSignature) {
    const challenge = challenges.get(scopeKey(hotel))
    if (!challenge || (challengeId !== undefined && challenge.challengeId !== challengeId)
      || (configSignature !== undefined && challenge.configSignature !== configSignature)) return null
    expire(challenge)
    return challenge
  }

  async function prepare({ hotel, credentials, portalUrl, store, configSignature, refresh = false, expectedChallengeId }) {
    const key = scopeKey(hotel)
    if (!validLoginPortal(portalUrl) || !validCredential(credentials?.username, 256)
      || !validCredential(credentials?.password, 4096) || !validScopeCode(store?.hotelCode)
      || !validScopeCode(store?.groupCode) || !validCredential(configSignature, 128)) {
      throw new Error('GOLDEN_SWAN_LOGIN_CONFIG_INVALID')
    }
    const previous = find(hotel)
    const sameConfiguration = previous?.configSignature === configSignature
    if (refresh && (!sameConfiguration || previous.challengeId !== expectedChallengeId)) {
      throw new Error('GOLDEN_SWAN_LOGIN_CHALLENGE_CHANGED')
    }
    if (previous?.pending || previous?.submitting) {
      if (!refresh && sameConfiguration) return publicChallenge(previous)
      throw new Error('GOLDEN_SWAN_LOGIN_BUSY')
    }
    if (!refresh && sameConfiguration && previous.state === 'WAITING_FOR_CAPTCHA') {
      return publicChallenge(previous)
    }
    if (previous) {
      clearTimeout(previous.expiryTimer)
      previous.session = null
      void closeBrowser(previous)
    }
    const challenge = {
      challengeId: randomUUID(), expiresAt: Number(now()) + CHALLENGE_TTL_MS,
      pending: true, submitting: false, state: 'WAITING_FOR_CAPTCHA', errorCode: null,
      credentials: { username: credentials.username, password: credentials.password },
      store: { hotelCode: store.hotelCode, groupCode: store.groupCode }, configSignature,
    }
    challenges.set(key, challenge)
    challenge.expiryTimer = setTimeout(() => expire(challenge), CHALLENGE_TTL_MS)
    challenge.expiryTimer.unref()
    try {
      challenge.browser = await launchBrowser()
      expire(challenge)
      if (challenge.state === 'EXPIRED') throw new Error('GOLDEN_SWAN_CAPTCHA_EXPIRED')
      challenge.context = await challenge.browser.newContext({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai' })
      challenge.page = await challenge.context.newPage()
      await challenge.page.goto(PMS_PORTAL, { waitUntil: 'domcontentloaded', timeout: 45_000 })
      challenge.controls = await readLoginCaptcha(challenge.page)
      challenge.captchaImage = challenge.controls.captchaImage
    } catch (error) {
      if (challenge.state !== 'EXPIRED') {
        challenge.state = 'FAILED'
        challenge.errorCode = safeErrorCodes.has(error?.message) ? error.message : 'GOLDEN_SWAN_CAPTCHA_UNAVAILABLE'
      }
      await closeBrowser(challenge)
    } finally {
      challenge.pending = false
      expire(challenge)
    }
    return publicChallenge(challenge)
  }

  async function submit({ hotel, challengeId, captcha, configSignature, onAuthenticated }) {
    const challenge = challengeId ? find(hotel, challengeId, configSignature) : null
    if (!challenge || challenge.configSignature !== configSignature) {
      throw new Error('GOLDEN_SWAN_LOGIN_CHALLENGE_CHANGED')
    }
    if (challenge.pending || challenge.submitting) throw new Error('GOLDEN_SWAN_LOGIN_BUSY')
    if (challenge.state !== 'WAITING_FOR_CAPTCHA') return publicChallenge(challenge)
    if (typeof captcha !== 'string' || !/^[a-zA-Z0-9]{1,8}$/u.test(captcha.trim())) {
      throw new Error('GOLDEN_SWAN_CAPTCHA_INVALID')
    }
    challenge.submitting = true
    try {
      const session = await finishNativeLogin(challenge, captcha.trim(), now)
      if (onAuthenticated) {
        challenge.nativeStage = 'SAVE_SESSION'
        await onAuthenticated(session)
      } else {
        challenge.session = session
      }
      challenge.state = 'AUTHENTICATED'
    } catch (error) {
      if (error?.message === 'GOLDEN_SWAN_CAPTCHA_EXPIRED') {
        challenge.state = 'EXPIRED'
        challenge.errorCode = error.message
      } else {
        challenge.state = 'FAILED'
        challenge.errorCode = safeErrorCodes.has(error?.message) ? error.message
          : stageErrorCodes.get(challenge.nativeStage) ?? 'GOLDEN_SWAN_LOGIN_FAILED'
        logNativeFailure({ event: 'GOLDEN_SWAN_NATIVE_LOGIN_FAILURE',
          stage: challenge.nativeStage ?? 'UNKNOWN', errorType: challenge.nativeErrorType ?? safeErrorType(error),
          code: challenge.errorCode, response: challenge.nativeResponse ?? null })
      }
    } finally {
      await closeBrowser(challenge)
      challenge.submitting = false
      expire(challenge)
      if (!challenge.session) clearTimeout(challenge.expiryTimer)
    }
    return publicChallenge(challenge)
  }

  function takeSession({ hotel, challengeId, configSignature }) {
    const challenge = challengeId ? find(hotel, challengeId, configSignature) : null
    if (challenge?.state !== 'AUTHENTICATED' || challenge.submitting || challenge.configSignature !== configSignature) return null
    const session = challenge.session ?? null
    challenge.session = null
    clearTimeout(challenge.expiryTimer)
    return session
  }

  function revokeHotel(hotel) {
    const key = scopeKey(hotel)
    const challenge = challenges.get(key)
    if (!challenge) return
    challenges.delete(key)
    clearTimeout(challenge.expiryTimer)
    challenge.session = null
    void closeBrowser(challenge)
  }

  return { prepare, status: ({ hotel, challengeId, configSignature }) => {
    const challenge = find(hotel, challengeId, configSignature)
    return challenge ? publicChallenge(challenge) : null
  }, submit, takeSession, revokeHotel }
}
