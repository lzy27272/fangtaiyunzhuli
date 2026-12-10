import test from 'node:test'
import assert from 'node:assert/strict'
import { fillCloudLogin, cloudLoginFillCapability } from '../../../tools/uat/ota-cloud-login-fill.mjs'

const fakePage = ({ top, frameUrl = top, inputs, extraFrames = [] }) => {
  const filled = []
  const frame = { url: () => frameUrl, locator: selector => {
    const input = inputs[selector] ?? { count: 0 }
    return { count: async () => input.count ?? 1,
      isVisible: async () => input.visible !== false, isEnabled: async () => input.enabled !== false,
      isDisabled: async () => input.enabled === false, inputValue: async () => input.value ?? '',
      isEditable: async () => input.editable !== false,
      fill: async value => { filled.push([selector, value]) } }
  } }
  const mainFrame = { url: () => top, locator: frame.locator }
  return { page: { url: () => top,
    frames: () => top === frameUrl ? [frame, ...extraFrames] : [mainFrame, frame, ...extraFrames] }, filled }
}
const account = () => ({ username: 'synthetic-account', password: 'example-synthetic-password' })
const timedOfficialPage = ({ top, childUrl = top, childAfterMs = 0, inputAfterMs = 0,
  topChangedAtMs = Infinity, childChangedAtMs = Infinity } = {}) => {
  const started = Date.now(), filled = []
  const elapsed = () => Date.now() - started
  const currentTop = () => elapsed() >= topChangedAtMs ? 'https://example.com/merchant' : top
  const input = (selector, available) => ({ count: async () => Number(available() && elapsed() >= inputAfterMs),
    isVisible: async () => true, isEnabled: async () => true, isEditable: async () => true,
    isDisabled: async () => false, inputValue: async () => '',
    fill: async value => { filled.push([selector, value]) } })
  const main = { url: currentTop, locator: selector => input(selector, () => childUrl === top) }
  const child = { url: () => elapsed() >= childChangedAtMs ? 'https://example.com/new/login/account' : childUrl,
    locator: selector => input(selector, () => true) }
  return { page: { url: currentTop,
    frames: () => childUrl === top || elapsed() < childAfterMs ? [main] : [main, child] },
  filled, elapsed }
}
const fakeDouyinPage = (initialMode = 'registration', countryPrefix = 'CN +86') => {
  const top = 'https://life.douyin.com/p/login'
  let mode = initialMode
  const clicks = [], filled = []
  const input = selector => {
    const visibleOnly = selector.endsWith(':visible')
    if (visibleOnly) selector = selector.slice(0, -8)
    const phone = selector === 'input[type="text"][placeholder="请输入手机号码"]'
    const email = selector === 'input[type="text"][placeholder="请输入邮箱地址"]'
    const passwordSelector = selector === 'input[type="password"][placeholder="请输入密码"]'
    const visible = () => (phone && mode.startsWith('phone')) || (email && mode === 'email-password')
      || (passwordSelector && ['phone-password', 'email-password'].includes(mode))
    return { count: async () => {
      if (passwordSelector && !visibleOnly && ['phone-password', 'email-password'].includes(mode)) return 2
      return Number((phone || email || passwordSelector) && (!visibleOnly || visible()))
    },
      isVisible: async () => visible(),
      isEnabled: async () => visible(), isEditable: async () => visible(),
      evaluate: async () => countryPrefix,
      fill: async value => { filled.push([selector, value]) } }
  }
  const staticLocator = (present, text, click) => ({ count: async () => Number(present()),
    isVisible: async () => present(), innerText: async () => text,
    click: async () => { clicks.push(text); click() } })
  const locator = selector => {
    if (selector.includes('login-title')) return staticLocator(() => mode !== 'registration', '登录抖音来客', () => {})
    if (selector.includes('to-login')) return staticLocator(() => mode === 'registration', '立即登录',
      () => { mode = 'phone-sms' })
    if (selector === '.life-core-tab-bar-item') return { filter: ({ hasText }) =>
      staticLocator(() => mode !== 'registration' && ['手机登录', '邮箱登录'].includes(hasText), hasText,
        () => { mode = hasText === '手机登录' ? 'phone-sms' : 'email-password' }) }
    return input(selector)
  }
  const frame = { url: () => top, locator }
  const page = { url: () => top, frames: () => [frame], locator,
    getByText: text => text === '密码登录'
      ? staticLocator(() => mode === 'phone-sms', text, () => { mode = 'phone-password' })
      : staticLocator(() => false, text, () => {}) }
  return { page, clicks, filled, mode: () => mode }
}

test('Meituan credentials fill only the observed official child frame and never submit a login', async () => {
  const top = 'https://eb.meituan.com/ebk/login/login.html'
  const frameUrl = 'https://epassport.meituan.com/new/login/account'
  const fields = { 'input#account[type="text"][placeholder="输入账号"]': {},
    'input#password[type="password"][placeholder="输入密码"]': {} }
  const { page, filled } = fakePage({ top, frameUrl, inputs: fields })
  const credentials = account()
  assert.deepEqual(await fillCloudLogin({ page, platformCode: 'MEITUAN', credentials }),
    { status: 'CREDENTIALS_FILLED', nextStep: 'COMPLETE_OFFICIAL_LOGIN_AND_VERIFICATION' })
  assert.deepEqual(filled.map(([, value]) => value), ['synthetic-account', 'example-synthetic-password'])
  assert.deepEqual(credentials, { username: '', password: '' })
  assert.equal(cloudLoginFillCapability.MEITUAN.autoSubmit, false)
})

test('official Meituan frame and inputs may arrive after open; Ctrip inputs may arrive after its main frame', async () => {
  const meituan = timedOfficialPage({ top: 'https://eb.meituan.com/ebk/login/login.html',
    childUrl: 'https://epassport.meituan.com/new/login/account', childAfterMs: 40, inputAfterMs: 130 })
  assert.equal((await fillCloudLogin({ page: meituan.page, platformCode: 'MEITUAN', credentials: account() })).status,
    'CREDENTIALS_FILLED')
  assert.equal(meituan.filled.length, 2)
  assert.ok(meituan.elapsed() >= 100 && meituan.elapsed() < 1000)
  const ctrip = timedOfficialPage({ top: 'https://ebooking.ctrip.com/login', inputAfterMs: 90 })
  assert.equal((await fillCloudLogin({ page: ctrip.page, platformCode: 'CTRIP', credentials: account() })).status,
    'CREDENTIALS_FILLED')
  assert.equal(ctrip.filled.length, 2)
  assert.ok(ctrip.elapsed() >= 80 && ctrip.elapsed() < 1000)
})

test('Fliggy waits for its official second-stage frame and never fills an incomplete first-stage form', async () => {
  const f = timedOfficialPage({ top: 'https://hotel.fliggy.com/ebooking/login.htm',
    childUrl: 'https://havanalogin.taobao.com/mini_login.htm', childAfterMs: 40, inputAfterMs: 130 })
  assert.equal((await fillCloudLogin({ page: f.page, platformCode: 'FLIGGY', credentials: account() })).status,
    'CREDENTIALS_FILLED')
  assert.deepEqual(f.filled.map(([selector]) => selector), [
    'input#fm-login-id[name="fm-login-id"][type="text"][placeholder="手机号/邮箱"]',
    'input#fm-login-password[name="fm-login-password"][type="password"][placeholder="请输入登录密码"]',
  ])
  assert.ok(f.elapsed() >= 100 && f.elapsed() < 1000)
})

test('login fill stops promptly if top or selected official frame changes during readiness wait', async () => {
  const top = 'https://eb.meituan.com/ebk/login/login.html'
  const childUrl = 'https://epassport.meituan.com/new/login/account'
  for (const change of [{ topChangedAtMs: 40 }, { childChangedAtMs: 40 }]) {
    const f = timedOfficialPage({ top, childUrl, inputAfterMs: 5000, ...change })
    await assert.rejects(fillCloudLogin({ page: f.page, platformCode: 'MEITUAN', credentials: account() }),
      /OTA_CLOUD_LOGIN_FORM_UNVERIFIED/)
    assert.deepEqual(f.filled, [])
    assert.ok(f.elapsed() < 1000)
  }
  const alreadyLoggedIn = timedOfficialPage({ top: 'https://me.meituan.com/ebooking/merchant/ebIframe' })
  await assert.rejects(fillCloudLogin({ page: alreadyLoggedIn.page, platformCode: 'MEITUAN', credentials: account() }),
    /OTA_CLOUD_LOGIN_FORM_UNVERIFIED/)
  assert.ok(alreadyLoggedIn.elapsed() < 100)
})

test('Ctrip fills unique official account and password fields, rejecting a changed page or duplicate input', async () => {
  const top = 'https://ebooking.ctrip.com/login'
  const username = 'input[name="username-input"][type="search"]'
  const passwordSelector = 'input#password-input[name="password-input"][type="password"]'
  const fields = { [username]: {}, [passwordSelector]: {} }
  const valid = fakePage({ top, inputs: fields })
  assert.equal((await fillCloudLogin({ page: valid.page, platformCode: 'CTRIP', credentials: account() })).status,
    'CREDENTIALS_FILLED')
  assert.deepEqual(valid.filled.map(([selector]) => selector), [username, passwordSelector])
  const forged = fakePage({ top: 'https://example.com/login', inputs: fields })
  await assert.rejects(fillCloudLogin({ page: forged.page, platformCode: 'CTRIP', credentials: account() }),
    /OTA_CLOUD_LOGIN_FORM_UNVERIFIED/)
  assert.deepEqual(forged.filled, [])
  const duplicate = fakePage({ top, inputs: { ...fields, [passwordSelector]: { count: 2 } } })
  await assert.rejects(fillCloudLogin({ page: duplicate.page, platformCode: 'CTRIP', credentials: account() }),
    /OTA_CLOUD_LOGIN_FORM_UNVERIFIED/)
  assert.deepEqual(duplicate.filled, [])
  const readonly = fakePage({ top, inputs: { ...fields, [username]: { enabled: false, value: 'synthetic-account' } } })
  await assert.rejects(fillCloudLogin({ page: readonly.page, platformCode: 'CTRIP', credentials: account() }),
    /OTA_CLOUD_LOGIN_FORM_UNVERIFIED/)
  assert.deepEqual(readonly.filled, [])
})

test('Fliggy only fills the observed first account stage', async () => {
  const fliggy = fakePage({ top: 'https://hotel.fliggy.com/ebooking/login.htm',
    inputs: { 'input[name="username"][type="text"][placeholder="请输入账号"]': {} } })
  assert.deepEqual(await fillCloudLogin({ page: fliggy.page, platformCode: 'FLIGGY', credentials: account() }),
    { status: 'USERNAME_STAGE_FILLED', nextStep: 'CONTINUE_ON_OFFICIAL_PAGE' })
  assert.deepEqual(fliggy.filled.map(([, value]) => value), ['synthetic-account'])
})

test('Douyin official merchant login switches from registration to phone password without submitting', async () => {
  const f = fakeDouyinPage()
  const credentials = { username: '13800000000', password: 'example-synthetic-password' }
  assert.equal((await fillCloudLogin({ page: f.page, platformCode: 'DOUYIN', credentials })).status,
    'CREDENTIALS_FILLED')
  assert.deepEqual(f.clicks, ['立即登录', '手机登录', '密码登录'])
  assert.deepEqual(f.filled, [
    ['input[type="text"][placeholder="请输入手机号码"]', '13800000000'],
    ['input[type="password"][placeholder="请输入密码"]', 'example-synthetic-password'],
  ])
  assert.deepEqual(credentials, { username: '', password: '' })
  assert.equal(cloudLoginFillCapability.DOUYIN.autoSubmit, false)
  assert.equal(cloudLoginFillCapability.DOUYIN.requiresModeSwitch, true)
})

test('Douyin selects email password only for an email account; unsupported account does not click', async () => {
  const f = fakeDouyinPage()
  const credentials = { username: 'test@example.test', password: 'example-synthetic-password' }
  assert.equal((await fillCloudLogin({ page: f.page, platformCode: 'DOUYIN', credentials })).status,
    'CREDENTIALS_FILLED')
  assert.deepEqual(f.clicks, ['立即登录', '邮箱登录'])
  assert.deepEqual(f.filled, [
    ['input[type="text"][placeholder="请输入邮箱地址"]', 'test@example.test'],
    ['input[type="password"][placeholder="请输入密码"]', 'example-synthetic-password'],
  ])
  const unsupported = fakeDouyinPage()
  await assert.rejects(fillCloudLogin({ page: unsupported.page, platformCode: 'DOUYIN',
    credentials: account() }), /OTA_CLOUD_LOGIN_ACCOUNT_TYPE_UNSUPPORTED/)
  assert.deepEqual(unsupported.clicks, [])
  assert.deepEqual(unsupported.filled, [])
  const wrongPrefix = fakeDouyinPage('registration', 'US +1')
  await assert.rejects(fillCloudLogin({ page: wrongPrefix.page, platformCode: 'DOUYIN',
    credentials: { username: '13800000000', password: 'example-synthetic-password' } }), /OTA_CLOUD_LOGIN_FORM_UNVERIFIED/)
  assert.deepEqual(wrongPrefix.filled, [])
})

test('Fliggy fills both fields only in the observed official second-stage Taobao frame', async () => {
  const top = 'https://hotel.fliggy.com/ebooking/login.htm'
  const frameUrl = 'https://havanalogin.taobao.com/mini_login.htm'
  const username = 'input#fm-login-id[name="fm-login-id"][type="text"][placeholder="手机号/邮箱"]'
  const passwordSelector = 'input#fm-login-password[name="fm-login-password"][type="password"][placeholder="请输入登录密码"]'
  const valid = fakePage({ top, frameUrl, inputs: { [username]: {}, [passwordSelector]: {} } })
  assert.equal((await fillCloudLogin({ page: valid.page, platformCode: 'FLIGGY', credentials: account() })).status,
    'CREDENTIALS_FILLED')
  assert.deepEqual(valid.filled.map(([selector]) => selector), [username, passwordSelector])
  const locked = fakePage({ top, frameUrl,
    inputs: { [username]: { enabled: false, value: 'synthetic-account' }, [passwordSelector]: {} } })
  assert.equal((await fillCloudLogin({ page: locked.page, platformCode: 'FLIGGY', credentials: account() })).status,
    'CREDENTIALS_FILLED')
  assert.deepEqual(locked.filled, [[passwordSelector, 'example-synthetic-password']])
  const mismatched = fakePage({ top, frameUrl,
    inputs: { [username]: { enabled: false, value: 'another-account' }, [passwordSelector]: {} } })
  await assert.rejects(fillCloudLogin({ page: mismatched.page, platformCode: 'FLIGGY', credentials: account() }),
    /OTA_CLOUD_LOGIN_FORM_UNVERIFIED/)
  assert.deepEqual(mismatched.filled, [])
  const impostor = fakePage({ top, frameUrl: 'https://example.com/mini_login.htm',
    inputs: { [username]: {}, [passwordSelector]: {} } })
  await assert.rejects(fillCloudLogin({ page: impostor.page, platformCode: 'FLIGGY', credentials: account() }),
    /OTA_CLOUD_LOGIN_FORM_UNVERIFIED/)
  assert.deepEqual(impostor.filled, [])
})

test('invalid credentials are cleared before a fill can start', async () => {
  const credentials = { username: 'synthetic-account', password: '' }
  const page = fakePage({ top: 'https://ebooking.ctrip.com/login', inputs: {} }).page
  await assert.rejects(fillCloudLogin({ page, platformCode: 'CTRIP', credentials }),
    /OTA_CLOUD_LOGIN_CREDENTIALS_INVALID/)
  assert.deepEqual(credentials, { username: '', password: '' })
})
