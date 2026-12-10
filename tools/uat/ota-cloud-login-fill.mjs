// Login form coordinates observed in fresh anonymous official pages on 2026-12-10.
// This module only fills verified visible fields. It never submits a form or handles verification.
import { setTimeout as delay } from 'node:timers/promises'

const FORMS = Object.freeze({
  MEITUAN: Object.freeze({ top: ['https://eb.meituan.com', '/ebk/login/login.html'],
    frame: ['https://epassport.meituan.com', '/new/login/account'],
    username: 'input#account[type="text"][placeholder="输入账号"]',
    passwordSelector: 'input#password[type="password"][placeholder="输入密码"]' }),
  CTRIP: Object.freeze({ top: ['https://ebooking.ctrip.com', '/login'],
    frame: ['https://ebooking.ctrip.com', '/login'],
    username: 'input[name="username-input"][type="search"]',
    passwordSelector: 'input#password-input[name="password-input"][type="password"]' }),
  FLIGGY: Object.freeze({ top: ['https://hotel.fliggy.com', '/ebooking/login.htm'],
    frame: ['https://hotel.fliggy.com', '/ebooking/login.htm'],
    username: 'input[name="username"][type="text"][placeholder="请输入账号"]',
    passwordSelector: null }),
  DOUYIN: Object.freeze({ top: ['https://life.douyin.com', '/p/login'],
    frame: ['https://life.douyin.com', '/p/login'],
    username: 'input[type="text"][placeholder="请输入邮箱地址"]',
    passwordSelector: 'input[type="password"][placeholder="请输入密码"]' }),
})
const FLIGGY_PASSWORD_FORM = Object.freeze({ top: FORMS.FLIGGY.top,
  frame: ['https://havanalogin.taobao.com', '/mini_login.htm'],
  username: 'input#fm-login-id[name="fm-login-id"][type="text"][placeholder="手机号/邮箱"]',
  passwordSelector: 'input#fm-login-password[name="fm-login-password"][type="password"][placeholder="请输入登录密码"]' })
const DOUYIN_PHONE_FORM = Object.freeze({ ...FORMS.DOUYIN,
  username: 'input[type="text"][placeholder="请输入手机号码"]' })
const safeLocation = (raw, expected) => {
  try {
    const url = new URL(raw)
    return url.origin === expected[0] && url.pathname === expected[1]
      && !url.username && !url.password && (!url.port || url.port === '443')
  } catch { return false }
}
const visibleUniqueInput = async (frame, selector, { visibleOnly = false } = {}) => {
  const locator = frame.locator(visibleOnly ? `${selector}:visible` : selector)
  if (await locator.count() !== 1 || !await locator.isVisible()
    || !await locator.isEnabled() || !await locator.isEditable()) {
    throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
  }
  return locator
}
const waitVisibleUnique = async (locator, page, top, timeoutMs = 5000) => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (!safeLocation(page.url(), top)) throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
    const count = await locator.count()
    if (count > 1) throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
    if (count === 1 && await locator.isVisible()) return locator
    if (Date.now() >= deadline) throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
    await delay(100)
  }
}
const douyinAccountKind = username => {
  if (/^1[3-9][0-9]{9}$/u.test(username)) return 'PHONE'
  if (/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/u.test(username)) return 'EMAIL'
  throw new Error('OTA_CLOUD_LOGIN_ACCOUNT_TYPE_UNSUPPORTED')
}
const prepareDouyinPasswordForm = async (page, form, kind) => {
  const title = page.locator('div[class*="LoginCard-index-module__login-title"]')
  const enterLogin = page.locator('p[class*="LoginCard-index-module__to-login"]')
  const deadline = Date.now() + 5000
  for (;;) {
    if (!safeLocation(page.url(), form.top)) throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
    if (await title.count() === 1 && await title.isVisible()) break
    if (await enterLogin.count() === 1 && await enterLogin.isVisible()) {
      if ((await enterLogin.innerText()).trim() !== '立即登录') {
        throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
      }
      await enterLogin.click({ timeout: 4000 })
      break
    }
    if (Date.now() >= deadline) throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
    await delay(100)
  }
  await waitVisibleUnique(title, page, form.top)
  if ((await title.innerText()).trim() !== '登录抖音来客') {
    throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
  }
  const tabText = kind === 'PHONE' ? '手机登录' : '邮箱登录'
  const tab = page.locator('.life-core-tab-bar-item').filter({ hasText: tabText })
  await waitVisibleUnique(tab, page, form.top)
  if ((await tab.innerText()).trim() !== tabText) throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
  await tab.click({ timeout: 4000 })
  if (kind === 'PHONE') {
    const passwordInput = page.locator(`${form.passwordSelector}:visible`)
    if (await passwordInput.count() !== 1 || !await passwordInput.isVisible()) {
      const switcher = page.getByText('密码登录', { exact: true })
      await waitVisibleUnique(switcher, page, form.top)
      await switcher.click({ timeout: 4000 })
    }
  }
  await waitVisibleUnique(page.locator(`${form.username}:visible`), page, form.top)
  await waitVisibleUnique(page.locator(`${form.passwordSelector}:visible`), page, form.top)
}
const fliggySecondStageUsername = async (frame, selector, expected) => {
  const locator = frame.locator(selector)
  if (await locator.count() !== 1 || !await locator.isVisible()) {
    throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
  }
  if (await locator.isDisabled()) {
    if (await locator.inputValue() !== expected) throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
    return null
  }
  if (!await locator.isEnabled() || !await locator.isEditable()) {
    throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
  }
  return locator
}

export const cloudLoginFillCapability = Object.freeze(Object.fromEntries(
  Object.entries(FORMS).map(([platformCode, form]) => [platformCode,
    Object.freeze({ platformCode, observedAt: '2026-12-10',
      stage: platformCode === 'FLIGGY' ? 'USERNAME_OR_OFFICIAL_PASSWORD_FRAME'
        : platformCode === 'DOUYIN' ? 'OFFICIAL_PHONE_OR_EMAIL_PASSWORD' : 'ACCOUNT_PASSWORD',
      autoSubmit: false, verificationAutomation: false,
      passwordFieldObservedVisible: true,
      requiresModeSwitch: platformCode === 'DOUYIN' })]),
))

export const fillCloudLogin = async ({ page, platformCode, credentials }) => {
  let form = FORMS[platformCode]
  try {
    if (!form || !page || typeof page.url !== 'function' || typeof page.frames !== 'function'
      || !credentials || typeof credentials.username !== 'string' || typeof credentials.password !== 'string'
      || !credentials.username.trim() || !credentials.password.trim()) {
      throw new Error('OTA_CLOUD_LOGIN_CREDENTIALS_INVALID')
    }
    if (!safeLocation(page.url(), form.top)) throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
    if (platformCode === 'DOUYIN') {
      const kind = douyinAccountKind(credentials.username)
      if (kind === 'PHONE') form = DOUYIN_PHONE_FORM
      await prepareDouyinPasswordForm(page, form, kind)
    }
    if (platformCode === 'FLIGGY'
      && page.frames().some(frame => safeLocation(frame.url(), FLIGGY_PASSWORD_FORM.frame))) {
      form = FLIGGY_PASSWORD_FORM
    }
    const frames = page.frames().filter(frame => safeLocation(frame.url(), form.frame))
    if (frames.length !== 1) throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
    const frame = frames[0]
    const username = form === FLIGGY_PASSWORD_FORM
      ? await fliggySecondStageUsername(frame, form.username, credentials.username)
      : await visibleUniqueInput(frame, form.username, { visibleOnly: platformCode === 'DOUYIN' })
    const password = form.passwordSelector
      ? await visibleUniqueInput(frame, form.passwordSelector, { visibleOnly: platformCode === 'DOUYIN' }) : null
    if (platformCode === 'DOUYIN' && form === DOUYIN_PHONE_FORM) {
      const prefix = await username.evaluate(element => element.closest('span.life-core-input-group')?.innerText ?? '')
      if (!/^CN\s*\+86$/u.test(prefix.trim())) throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
    }
    // The Douyin portal defaults to SMS; hidden email fields are never filled.
    if (!safeLocation(page.url(), form.top) || !safeLocation(frame.url(), form.frame)) {
      throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
    }
    if (username) await username.fill(credentials.username, { timeout: 4000 })
    if (password) {
      if (!safeLocation(page.url(), form.top) || !safeLocation(frame.url(), form.frame)) {
        throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
      }
      await password.fill(credentials.password, { timeout: 4000 })
    }
    return { status: password ? 'CREDENTIALS_FILLED' : 'USERNAME_STAGE_FILLED',
      nextStep: password ? 'COMPLETE_OFFICIAL_LOGIN_AND_VERIFICATION' : 'CONTINUE_ON_OFFICIAL_PAGE' }
  } catch (error) {
    if (/^OTA_CLOUD_LOGIN_[A-Z0-9_]+$/u.test(error?.message ?? '')) throw error
    throw new Error('OTA_CLOUD_LOGIN_FORM_UNVERIFIED')
  } finally {
    if (credentials && typeof credentials === 'object') {
      credentials.username = ''
      credentials.password = ''
    }
  }
}
