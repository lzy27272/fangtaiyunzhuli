import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chmodSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encryptCookie } from '../../../tools/uat/report-source-cookie-crypto.mjs'
import { recoverZhuzhe016Pms } from '../../../tools/uat/zhuzhe-016-auto-reauth.mjs'

const hotelId = '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8'
const key = Buffer.alloc(32, 7).toString('base64url')

const fixture = () => {
  const dir = mkdtempSync(join(tmpdir(), 'zhuzhe-auth-test-'))
  const secretsPath = join(dir, 'pms-login-secrets.json')
  const attemptPath = join(dir, 'auth-attempt.json')
  const save = (updatedAt = '2026-11-21T00:00:00.000Z') => {
    const record = encryptCookie(JSON.stringify({
      portalUrl: 'https://sso.zhuzher.com/',
      username: 'test-user', password: 'test-password',
    }), key, `pms-login:${hotelId}`)
    record.updatedAt = updatedAt
    writeFileSync(secretsPath, JSON.stringify({ [hotelId]: record }), { mode: 0o600 })
  }
  save()
  return { secretsPath, attemptPath, save, close: () => {
    for (const path of [secretsPath, attemptPath]) {
      try { unlinkSync(path) } catch (error) { if (error?.code !== 'ENOENT') throw error }
    }
    rmdirSync(dir)
  } }
}

const fakePage = (start = 'login', clickOutcome = 'success') => {
  const calls = { formFill: 0, loginClicks: 0, cloudClicks: 0 }
  let location = start === 'sysnav'
    ? 'https://x.zhuzher.com/#/sysnav'
    : start === 'pms'
      ? 'https://pmsplus.zhuzher.com/hotelShift'
      : 'https://x.zhuzher.com/#/login'
  let body = ''
  const page = {
    calls,
    url: () => location,
    goto: async url => {
      assert.equal(url, 'https://sso.zhuzher.com/')
      location = 'https://x.zhuzher.com/#/login'
    },
    waitForTimeout: async () => {},
    context: () => ({ pages: () => [page] }),
    locator: selector => ({
      count: async () => selector === 'body' ? 1
        : clickOutcome === 'captcha' || (clickOutcome === 'captchaAfterSubmit' && calls.loginClicks > 0)
          ? 1 : 0,
      innerText: async () => body,
    }),
    getByPlaceholder: placeholder => ({
      count: async () => 1, isVisible: async () => true,
      fill: async value => {
        assert.equal(value, placeholder === '请输入用户名' ? 'test-user' : 'test-password')
        calls.formFill += 1
      },
    }),
    getByRole: () => ({
      count: async () => 1, isVisible: async () => true,
      click: async () => {
        calls.loginClicks += 1
        if (clickOutcome === 'success') location = 'https://x.zhuzher.com/#/sysnav'
        if (clickOutcome === 'rejected') body = '账号或密码错误'
        if (clickOutcome === 'captcha' || clickOutcome === 'captchaAfterSubmit') body = '请完成验证'
      },
    }),
    getByText: text => ({
      count: async () => text === '云PMS' ? 1 : 0,
      isVisible: async () => text === '云PMS',
      waitFor: async () => {},
      click: async () => { calls.cloudClicks += 1; location = 'https://pmsplus.zhuzher.com/hotelShift' },
    }),
  }
  return page
}

const enterPms = async page => page.url().startsWith('https://pmsplus.zhuzher.com')
  ? 'PMS_READY'
  : page.url().includes('#/sysnav') ? 'PMS_SELECTION_REQUIRED' : 'LOGIN_REQUIRED'

test('SSO session recovery selects Cloud PMS without reading credentials or typing', async () => {
  const page = fakePage('sysnav')
  const result = await recoverZhuzhe016Pms({
    page, enterPms, secretsPath: 'nonexistent', attemptPath: 'nonexistent',
  })
  assert.equal(result.state, 'PMS_READY')
  assert.equal(result.page, page)
  assert.equal(page.calls.cloudClicks, 1)
  assert.equal(page.calls.loginClicks, 0)
  assert.equal(page.calls.formFill, 0)
})

test('expired session submits the stored credential once and persists successful result', async () => {
  const files = fixture()
  try {
    const page = fakePage('login')
    const result = await recoverZhuzhe016Pms({ page, enterPms,
      secretsPath: files.secretsPath, attemptPath: files.attemptPath, secretKey: key,
      now: new Date('2026-11-21T01:00:00.000Z') })
    assert.equal(result.state, 'PMS_READY')
    assert.equal(page.calls.loginClicks, 1)
    assert.equal(page.calls.formFill, 2)
    assert.equal(page.calls.cloudClicks, 1)
    const attempt = JSON.parse(readFileSync(files.attemptPath, 'utf8'))
    assert.equal(attempt.state, 'PMS_READY')
    assert.equal(JSON.stringify(attempt).includes('test-password'), false)
  } finally { files.close() }
})

test('wrong password pauses retry until the encrypted credential is updated', async () => {
  const files = fixture()
  try {
    const at = new Date('2026-11-21T01:00:00.000Z')
    const first = fakePage('login', 'rejected')
    const result = await recoverZhuzhe016Pms({ page: first, enterPms,
      secretsPath: files.secretsPath, attemptPath: files.attemptPath, secretKey: key, now: at })
    assert.equal(result.state, 'CREDENTIALS_REJECTED')
    assert.equal(first.calls.loginClicks, 1)
    const second = fakePage('login', 'rejected')
    const blocked = await recoverZhuzhe016Pms({ page: second, enterPms,
      secretsPath: files.secretsPath, attemptPath: files.attemptPath, secretKey: key,
      now: new Date('2026-11-23T01:00:00.000Z') })
    assert.equal(blocked.state, 'LOGIN_RETRY_BLOCKED')
    assert.equal(second.calls.loginClicks, 0)
    files.save('2026-11-23T02:00:00.000Z')
    const third = fakePage('login')
    const resumed = await recoverZhuzhe016Pms({ page: third, enterPms,
      secretsPath: files.secretsPath, attemptPath: files.attemptPath, secretKey: key,
      now: new Date('2026-11-23T03:00:00.000Z') })
    assert.equal(resumed.state, 'PMS_READY')
    assert.equal(third.calls.loginClicks, 1)
  } finally { files.close() }
})

test('verification blocks submission and keeps the page available for a human', async () => {
  const files = fixture()
  try {
    const page = fakePage('login', 'captcha')
    const result = await recoverZhuzhe016Pms({ page, enterPms,
      secretsPath: files.secretsPath, attemptPath: files.attemptPath, secretKey: key })
    assert.equal(result.state, 'HUMAN_VERIFICATION_REQUIRED')
    assert.equal(result.page, page)
    assert.equal(page.calls.loginClicks, 0)
  } finally { files.close() }
})

test('verification after one submit suspends further password attempts', async () => {
  const files = fixture()
  try {
    const page = fakePage('login', 'captchaAfterSubmit')
    const first = await recoverZhuzhe016Pms({ page, enterPms,
      secretsPath: files.secretsPath, attemptPath: files.attemptPath, secretKey: key,
      now: new Date('2026-11-21T01:00:00.000Z') })
    assert.equal(first.state, 'HUMAN_VERIFICATION_REQUIRED')
    assert.equal(page.calls.loginClicks, 1)
    const second = fakePage('login')
    const blocked = await recoverZhuzhe016Pms({ page: second, enterPms,
      secretsPath: files.secretsPath, attemptPath: files.attemptPath, secretKey: key,
      now: new Date('2026-11-22T02:00:00.000Z') })
    assert.equal(blocked.state, 'LOGIN_RETRY_BLOCKED')
    assert.equal(second.calls.loginClicks, 0)
  } finally { files.close() }
})

test('new Cloud PMS tab is returned to the caller', async () => {
  const page = fakePage('sysnav')
  const popup = fakePage('pms')
  const pages = [page]
  page.context = () => ({ pages: () => pages })
  page.getByText = () => ({
    count: async () => 1, isVisible: async () => true,
    waitFor: async () => {},
    click: async () => { page.calls.cloudClicks += 1; pages.push(popup) },
  })
  const result = await recoverZhuzhe016Pms({ page, enterPms,
    secretsPath: 'nonexistent', attemptPath: 'nonexistent' })
  assert.equal(result.state, 'PMS_READY')
  assert.equal(result.page, popup)
})

test('malformed secret file is rejected with a fixed safe code', async () => {
  const files = fixture()
  try {
    writeFileSync(files.secretsPath, '{"password":"do-not-echo",', { mode: 0o600 })
    await assert.rejects(recoverZhuzhe016Pms({ page: fakePage('login'), enterPms,
      secretsPath: files.secretsPath, attemptPath: files.attemptPath, secretKey: key }),
    { message: 'ZHUZHE_LOGIN_CONFIG_UNSAFE' })
  } finally { files.close() }
})

test('group-readable secret files are rejected before any login attempt',
  { skip: typeof process.getuid !== 'function' }, async () => {
    const files = fixture()
    try {
      chmodSync(files.secretsPath, 0o640)
      const page = fakePage('login')
      await assert.rejects(recoverZhuzhe016Pms({ page, enterPms,
        secretsPath: files.secretsPath, attemptPath: files.attemptPath, secretKey: key }),
      { message: 'ZHUZHE_LOGIN_CONFIG_UNSAFE' })
      assert.equal(page.calls.formFill, 0)
    } finally { files.close() }
  })

test('unverified redirected login origin never receives credentials', async () => {
  const files = fixture()
  try {
    const page = fakePage('login')
    page.goto = async () => { page.url = () => 'https://x.zhuzher.com.evil.example/#/login' }
    const result = await recoverZhuzhe016Pms({ page, enterPms,
      secretsPath: files.secretsPath, attemptPath: files.attemptPath, secretKey: key })
    assert.equal(result.state, 'OFFICIAL_LOGIN_FORM_UNVERIFIED')
    assert.equal(page.calls.formFill, 0)
    assert.equal(page.calls.loginClicks, 0)
  } finally { files.close() }
})
