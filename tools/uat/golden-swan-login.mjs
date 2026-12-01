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

const publicChallenge = challenge => ({
  state: challenge.state,
  challengeId: challenge.challengeId,
  expiresAt: new Date(challenge.expiresAt).toISOString(),
  captchaImage: challenge.state === 'WAITING_FOR_CAPTCHA' && !challenge.submitting
    ? challenge.captchaImage ?? null : null,
  errorCode: challenge.errorCode,
})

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
  if (![0, '0'].includes(result?.code)) {
    const message = `${typeof result?.msg === 'string' ? result.msg : ''} ${typeof result?.message === 'string' ? result.message : ''}`
    if (/验证码|图形校验/u.test(message)) throw new Error('GOLDEN_SWAN_CAPTCHA_REJECTED')
    if (/账号|帐号|密码|用户/u.test(message)) throw new Error('GOLDEN_SWAN_LOGIN_CREDENTIALS_REJECTED')
    throw new Error('GOLDEN_SWAN_LOGIN_REJECTED')
  }
  const { groupCode, hotels, ticket } = result.data ?? {}
  if (groupCode !== store.groupCode || !Array.isArray(hotels)
    || hotels.filter(candidate => candidate?.hotelcode === store.hotelCode).length !== 1) {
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

async function finishNativeLogin(challenge, captcha, now) {
  const { page, context, controls, credentials, store } = challenge
  if (!currentLoginPage(page)) throw new Error('GOLDEN_SWAN_LOGIN_PAGE_UNVERIFIED')
  const requests = []
  const capture = request => {
    const url = new URL(request.url())
    if (requests.length < 80 && url.origin === GATEWAY && url.pathname.startsWith('/r-jte/')) requests.push(request)
  }
  context.on('request', capture)
  try {
    await controls.username.fill(credentials.username)
    await controls.password.fill(credentials.password)
    await controls.captchaInput.fill(captcha)
    if (!currentLoginPage(page) || await controls.form.evaluate(element => element.action) !== LOGIN_ACTION) {
      throw new Error('GOLDEN_SWAN_LOGIN_PAGE_UNVERIFIED')
    }
    if (Number(now()) >= challenge.expiresAt) throw new Error('GOLDEN_SWAN_CAPTCHA_EXPIRED')
    const response = page.waitForResponse(candidate => candidate.url() === LOGIN_ACTION
      && candidate.request().method() === 'POST', { timeout: LOGIN_RESULT_TIMEOUT_MS }).catch(() => null)
    await controls.submit.click({ timeout: 5_000 })
    const login = await response
    if (!login?.ok()) throw new Error('GOLDEN_SWAN_LOGIN_RESPONSE_UNAVAILABLE')
    const ticket = readAuthenticatedStore(await login.json(), store)
    await selectNativeHotel(page, store.hotelCode)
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
    context.off('request', capture)
  }
}

const safeErrorCodes = new Set([
  'GOLDEN_SWAN_CAPTCHA_IMAGE_UNVERIFIED', 'GOLDEN_SWAN_LOGIN_PAGE_UNVERIFIED',
  'GOLDEN_SWAN_LOGIN_RESPONSE_UNAVAILABLE', 'GOLDEN_SWAN_LOGIN_TICKET_UNVERIFIED',
  'GOLDEN_SWAN_CAPTCHA_REJECTED', 'GOLDEN_SWAN_LOGIN_CREDENTIALS_REJECTED',
  'GOLDEN_SWAN_LOGIN_REJECTED', 'GOLDEN_SWAN_STORE_SCOPE_MISMATCH',
])

export function createGoldenSwanLoginManager({ launchBrowser = defaultLaunchBrowser, now = Date.now } = {}) {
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
    challenge.state = 'EXPIRED'
    challenge.errorCode = 'GOLDEN_SWAN_CAPTCHA_EXPIRED'
    challenge.session = null
    void closeBrowser(challenge)
  }

  function find(hotel, challengeId) {
    const challenge = challenges.get(scopeKey(hotel))
    if (!challenge || (challengeId !== undefined && challenge.challengeId !== challengeId)) return null
    expire(challenge)
    return challenge
  }

  async function prepare({ hotel, credentials, portalUrl, store, configSignature }) {
    const key = scopeKey(hotel)
    if (!validLoginPortal(portalUrl) || !validCredential(credentials?.username, 256)
      || !validCredential(credentials?.password, 4096) || !validScopeCode(store?.hotelCode)
      || !validScopeCode(store?.groupCode) || !validCredential(configSignature, 128)) {
      throw new Error('GOLDEN_SWAN_LOGIN_CONFIG_INVALID')
    }
    const previous = find(hotel)
    if (previous?.pending || previous?.submitting) {
      throw new Error('GOLDEN_SWAN_LOGIN_BUSY')
    }
    if (previous?.state === 'WAITING_FOR_CAPTCHA' && previous.configSignature === configSignature) {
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
      challenge.context = await challenge.browser.newContext({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai' })
      challenge.page = await challenge.context.newPage()
      await challenge.page.goto(PMS_PORTAL, { waitUntil: 'domcontentloaded', timeout: 45_000 })
      challenge.controls = await readLoginCaptcha(challenge.page)
      challenge.captchaImage = challenge.controls.captchaImage
    } catch (error) {
      if (challenge.state !== 'EXPIRED') {
        challenge.state = 'FAILED'
        challenge.errorCode = safeErrorCodes.has(error.message) ? error.message : 'GOLDEN_SWAN_CAPTCHA_UNAVAILABLE'
      }
      await closeBrowser(challenge)
    } finally {
      challenge.pending = false
      expire(challenge)
    }
    return publicChallenge(challenge)
  }

  async function submit({ hotel, challengeId, captcha, configSignature }) {
    const challenge = find(hotel, challengeId)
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
      expire(challenge)
      if (challenge.state !== 'EXPIRED') {
        challenge.session = session
        challenge.state = 'AUTHENTICATED'
      }
    } catch (error) {
      expire(challenge)
      if (challenge.state !== 'EXPIRED') {
        challenge.state = 'FAILED'
        challenge.errorCode = safeErrorCodes.has(error.message) ? error.message : 'GOLDEN_SWAN_LOGIN_FAILED'
      }
    } finally {
      challenge.submitting = false
      await closeBrowser(challenge)
    }
    return publicChallenge(challenge)
  }

  function takeSession({ hotel, challengeId, configSignature }) {
    const challenge = find(hotel, challengeId)
    if (challenge?.state !== 'AUTHENTICATED' || challenge.configSignature !== configSignature) return null
    const session = challenge.session ?? null
    challenge.session = null
    return session
  }

  return { prepare, status: ({ hotel, challengeId }) => {
    const challenge = find(hotel, challengeId)
    return challenge ? publicChallenge(challenge) : null
  }, submit, takeSession }
}
