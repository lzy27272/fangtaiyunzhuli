import {
  constants, closeSync, existsSync, fstatSync, lstatSync, mkdirSync,
  openSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { dirname } from 'node:path'
import { decryptCookie } from './report-source-cookie-crypto.mjs'
import { enterZhuzhe016Pms } from './zhuzhe-cloud-shadow-collector.mjs'

const HOTEL_ID = '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8'
const HOTEL_CODE = '8061028'
const SSO_URL = 'https://sso.zhuzher.com/'
const SSO_APP_ORIGIN = 'https://x.zhuzher.com'
const PMS_ORIGIN = 'https://pmsplus.zhuzher.com'
const RETRY_DELAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_SECRETS = '/var/lib/sifangguan-ota/pms-login-secrets.json'
const DEFAULT_ATTEMPT = '/var/lib/sifangguan-ota/zhuzhe-016-auth-attempt.json'

const safeUrl = value => {
  try { return new URL(value) } catch { return null }
}

const privateFile = path => {
  const before = lstatSync(path)
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1
    || before.size > 1024 * 1024 || before.size < 2) {
    throw new Error('ZHUZHE_AUTH_FILE_UNSAFE')
  }
  if (typeof process.getuid === 'function'
    && (before.uid !== process.getuid() || (before.mode & 0o077) !== 0)) {
    throw new Error('ZHUZHE_AUTH_FILE_UNSAFE')
  }
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const after = fstatSync(fd)
    if (!after.isFile() || after.ino !== before.ino || after.dev !== before.dev
      || after.nlink !== 1 || after.size > 1024 * 1024
      || (typeof process.getuid === 'function'
        && (after.uid !== process.getuid() || (after.mode & 0o077) !== 0))) {
      throw new Error('ZHUZHE_AUTH_FILE_UNSAFE')
    }
    return readFileSync(fd, 'utf8')
  } finally { closeSync(fd) }
}

const privateDirectory = path => {
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.isSymbolicLink()
    || (typeof process.getuid === 'function'
      && ((stat.uid !== process.getuid() && stat.uid !== 0)
        || (stat.mode & 0o022) !== 0))) {
    throw new Error('ZHUZHE_AUTH_DIRECTORY_UNSAFE')
  }
}

const loadRecord = path => {
  privateDirectory(dirname(path))
  let records
  try { records = JSON.parse(privateFile(path)) } catch {
    throw new Error('ZHUZHE_LOGIN_CONFIG_UNSAFE')
  }
  const record = records?.[HOTEL_ID]
  if (!record || typeof record.updatedAt !== 'string'
    || !Number.isFinite(Date.parse(record.updatedAt))) {
    throw new Error('ZHUZHE_LOGIN_CONFIG_MISSING')
  }
  return record
}

const loadAttempt = path => {
  privateDirectory(dirname(path))
  if (!existsSync(path)) return null
  let value
  try { value = JSON.parse(privateFile(path)) } catch {
    throw new Error('ZHUZHE_AUTH_ATTEMPT_UNSAFE')
  }
  if (value?.hotelId !== HOTEL_ID
    || typeof value.credentialUpdatedAt !== 'string'
    || !['LOGIN_ATTEMPTED', 'LOGIN_NOT_COMPLETED', 'CREDENTIALS_REJECTED',
      'HUMAN_VERIFICATION_REQUIRED', 'PMS_READY'].includes(value.state)
    || typeof value.at !== 'string' || !Number.isFinite(Date.parse(value.at))) {
    throw new Error('ZHUZHE_AUTH_ATTEMPT_UNSAFE')
  }
  return value
}

const writeAttempt = (path, value) => {
  privateDirectory(dirname(path))
  const temporary = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    writeFileSync(temporary, `${JSON.stringify(value)}\n`, { flag: 'wx', mode: 0o600 })
    renameSync(temporary, path)
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary)
  }
}

const credentials = (record, encodedKey) => {
  if (typeof encodedKey !== 'string' || !encodedKey) {
    throw new Error('ZHUZHE_SECRET_KEY_MISSING')
  }
  let value
  try {
    value = JSON.parse(decryptCookie(record, encodedKey, `pms-login:${HOTEL_ID}`))
  } catch { throw new Error('ZHUZHE_LOGIN_CONFIG_INVALID') }
  if (value?.portalUrl !== SSO_URL
    || (value.authMode !== undefined && value.authMode !== 'PASSWORD')
    || typeof value.username !== 'string' || !value.username.trim()
    || value.username.length > 256 || /[\r\n\u0000]/u.test(value.username)
    || typeof value.password !== 'string' || !value.password
    || value.password.length > 4096 || /[\r\n\u0000]/u.test(value.password)) {
    throw new Error('ZHUZHE_LOGIN_CONFIG_INVALID')
  }
  return value
}

const onSysnav = page => {
  const url = safeUrl(page.url())
  return url?.origin === SSO_APP_ORIGIN && url.hash.startsWith('#/sysnav')
}

const verificationVisible = async page => {
  const fields = page.locator('input[placeholder*="验证码"]:visible, input[placeholder*="短信"]:visible, [class*="captcha"]:visible, [class*="slide-verify"]:visible')
  if (await fields.count().catch(() => 0) > 0) return true
  const body = await page.locator('body').innerText({ timeout: 3000 }).catch(() => '')
  return /当前设备首次登录|设备验证|安全验证|请完成验证|滑块验证/u.test(body)
}

const openCloudPms = async page => {
  if (!onSysnav(page)) return { state: 'OFFICIAL_SSO_SESSION_UNVERIFIED', page }
  const entry = page.getByText('云PMS', { exact: true })
  await entry.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
  if (await entry.count() !== 1 || !await entry.isVisible().catch(() => false)) {
    return { state: 'CLOUD_PMS_ENTRY_UNVERIFIED', page }
  }
  const before = [...page.context().pages()]
  await entry.click({ timeout: 8000 })
  await page.waitForTimeout(1500)
  const nextPage = page.context().pages().find(candidate => !before.includes(candidate)) ?? page
  if (nextPage !== page && safeUrl(nextPage.url())?.origin !== PMS_ORIGIN) {
    return { state: 'CLOUD_PMS_ENTRY_UNVERIFIED', page }
  }
  return { state: 'CLOUD_PMS_OPENED', page: nextPage }
}

// Returns { state, page }. A newly opened official PMS tab can replace the input page.
// The caller must continue all probes on the returned page, never on a stale SSO tab.
export const recoverZhuzhe016Pms = async ({
  page, now = new Date(), enterPms = enterZhuzhe016Pms,
  secretsPath = DEFAULT_SECRETS, attemptPath = DEFAULT_ATTEMPT,
  secretKey = process.env.OTA_REVIEW_SECRET_KEY,
}) => {
  if (!page?.goto || !page?.context || !Number.isFinite(now?.getTime?.())) {
    throw new Error('ZHUZHE_AUTH_ARGUMENT_INVALID')
  }
  let state = await enterPms(page, HOTEL_CODE, now)
  if (state === 'PMS_READY') return { state, page }
  if (state === 'PMS_SELECTION_REQUIRED') {
    const selected = await openCloudPms(page)
    if (selected.state !== 'CLOUD_PMS_OPENED') return selected
    state = await enterPms(selected.page, HOTEL_CODE, now)
    return { state, page: selected.page }
  }
  if (state !== 'LOGIN_REQUIRED') return { state, page }

  const record = loadRecord(secretsPath)
  const last = loadAttempt(attemptPath)
  if (last?.credentialUpdatedAt === record.updatedAt
    && (last.state === 'CREDENTIALS_REJECTED'
      || last.state === 'HUMAN_VERIFICATION_REQUIRED'
      || (last.state !== 'PMS_READY'
        && now.getTime() - Date.parse(last.at) < RETRY_DELAY_MS))) {
    return { state: 'LOGIN_RETRY_BLOCKED', page }
  }

  // A second process must not submit the same password in parallel. An abandoned
  // lock remains until an operator clears it, which is safer than repeated attempts.
  const lockPath = `${attemptPath}.lock`
  try { mkdirSync(lockPath, { mode: 0o700 }) } catch (error) {
    if (error?.code === 'EEXIST') return { state: 'LOGIN_RETRY_BLOCKED', page }
    throw new Error('ZHUZHE_AUTH_LOCK_FAILED')
  }
  try {
    const current = loadAttempt(attemptPath)
    if (current?.credentialUpdatedAt === record.updatedAt
      && (current.state === 'CREDENTIALS_REJECTED'
        || current.state === 'HUMAN_VERIFICATION_REQUIRED'
        || (current.state !== 'PMS_READY'
          && now.getTime() - Date.parse(current.at) < RETRY_DELAY_MS))) {
      return { state: 'LOGIN_RETRY_BLOCKED', page }
    }
    const login = credentials(record, secretKey)
    await page.goto(SSO_URL, { waitUntil: 'domcontentloaded', timeout: 30000 })
    await page.waitForTimeout(2500)
    if (onSysnav(page)) {
      const selected = await openCloudPms(page)
      return selected.state === 'CLOUD_PMS_OPENED'
        ? { state: await enterPms(selected.page, HOTEL_CODE, now), page: selected.page }
        : selected
    }
    const location = safeUrl(page.url())
    if (location?.origin !== SSO_APP_ORIGIN) {
      return { state: 'OFFICIAL_LOGIN_FORM_UNVERIFIED', page }
    }
    if (await verificationVisible(page)) {
      return { state: 'HUMAN_VERIFICATION_REQUIRED', page }
    }
    const username = page.getByPlaceholder('请输入用户名', { exact: true })
    const password = page.getByPlaceholder('请输入密码', { exact: true })
    const button = page.getByRole('button', { name: '立即登录', exact: true })
    if (await username.count() !== 1 || await password.count() !== 1
      || await button.count() !== 1
      || !await username.isVisible() || !await password.isVisible()
      || !await button.isVisible()) {
      return { state: 'OFFICIAL_LOGIN_FORM_UNVERIFIED', page }
    }
    writeAttempt(attemptPath, {
      hotelId: HOTEL_ID, credentialUpdatedAt: record.updatedAt,
      state: 'LOGIN_ATTEMPTED', at: now.toISOString(),
    })
    let loginState = 'LOGIN_NOT_COMPLETED'
    try {
      await username.fill(login.username)
      await password.fill(login.password)
      login.username = ''
      login.password = ''
      await button.click({ timeout: 8000 })
      for (let i = 0; i < 6 && !onSysnav(page); i += 1) {
        await page.waitForTimeout(2000)
        if (await verificationVisible(page)) {
          loginState = 'HUMAN_VERIFICATION_REQUIRED'
          break
        }
        const body = await page.locator('body').innerText({ timeout: 3000 }).catch(() => '')
        if (/账号或密码错误|密码错误|密码不正确|账号不存在|登录失败|登陆失败/u.test(body)) {
          loginState = 'CREDENTIALS_REJECTED'
          break
        }
      }
      if (onSysnav(page)) {
        const selected = await openCloudPms(page)
        if (selected.state === 'CLOUD_PMS_OPENED') {
          const entered = await enterPms(selected.page, HOTEL_CODE, now)
          if (entered === 'PMS_READY') loginState = 'PMS_READY'
          else loginState = entered
          return { state: entered, page: selected.page }
        }
        loginState = selected.state
        return selected
      }
      return { state: loginState, page }
    } catch {
      return { state: 'LOGIN_NOT_COMPLETED', page }
    } finally {
      writeAttempt(attemptPath, {
        hotelId: HOTEL_ID, credentialUpdatedAt: record.updatedAt,
        state: ['PMS_READY', 'CREDENTIALS_REJECTED', 'HUMAN_VERIFICATION_REQUIRED']
          .includes(loginState) ? loginState : 'LOGIN_NOT_COMPLETED',
        at: now.toISOString(),
      })
    }
  } finally { rmdirSync(lockPath) }
}
