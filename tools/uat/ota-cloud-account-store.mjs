import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { decryptCookie, encryptCookie } from './report-source-cookie-crypto.mjs'

const PLATFORM_CODES = new Set(['CTRIP', 'MEITUAN', 'FLIGGY', 'DOUYIN'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const MAX_FILE_BYTES = 2 * 1024 * 1024
const DEFAULT_PATH = '/var/lib/sifangguan-ota/ota-cloud-accounts.json'
const invalid = () => { throw new Error('OTA_CLOUD_ACCOUNT_INVALID') }
const keyFor = ({ tenantId, hotelId, platformCode }) => `${tenantId}\0${hotelId}\0${platformCode}`
const secretScope = ({ tenantId, hotelId, platformCode }) =>
  `ota-cloud-account:v1:${tenantId}:${hotelId}:${platformCode}`
const publicRow = row => ({ platformCode: row.platformCode, enabled: row.enabled,
  credentialsConfigured: Boolean(row.credentials), updatedAt: row.updatedAt, rowVersion: row.rowVersion })
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join(',') === [...keys].sort().join(',')
const validCredential = (value, maxLength) => typeof value === 'string'
  && value.length >= 1 && value.length <= maxLength && value.trim().length >= 1
  && !/[\u0000-\u001f\u007f]/u.test(value)
const credentialsInput = input => {
  const hasUsername = Object.hasOwn(input, 'username'), hasPassword = Object.hasOwn(input, 'password')
  if (hasUsername !== hasPassword) invalid()
  if (!hasUsername) return null
  if (!validCredential(input.username, 128) || !validCredential(input.password, 256)) invalid()
  return { username: input.username, password: input.password }
}
const safeFile = path => {
  if (!existsSync(path)) return false
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > MAX_FILE_BYTES
    || (process.platform !== 'win32' && (stat.mode & 0o077))) {
    throw new Error('OTA_CLOUD_ACCOUNT_STORE_INVALID')
  }
  return true
}
const checkedScope = input => {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || typeof input.tenantId !== 'string' || !UUID.test(input.tenantId)
    || typeof input.hotelId !== 'string' || !UUID.test(input.hotelId)
    || !PLATFORM_CODES.has(input.platformCode)) invalid()
  return { tenantId: input.tenantId.toLowerCase(), hotelId: input.hotelId.toLowerCase(),
    platformCode: input.platformCode }
}

export const createOtaCloudAccountStore = ({ path = process.env.OTA_CLOUD_ACCOUNTS_FILE?.trim() || DEFAULT_PATH,
  secretKey, hotels, now = () => new Date().toISOString() } = {}) => {
  if (typeof path !== 'string' || (!isAbsolute(path) && path !== DEFAULT_PATH) || !Array.isArray(hotels)
    || typeof secretKey !== 'string' || Buffer.from(secretKey, 'base64url').length !== 32) {
    throw new Error('OTA_CLOUD_ACCOUNT_CONFIGURATION_INVALID')
  }
  const file = resolve(path)
  const knownHotel = scope => hotels.find(hotel => hotel.hotelId === scope.hotelId
    && hotel.tenantId === scope.tenantId && hotel.lifecycleStatus !== 'DELETED')
  const assertHotel = scope => {
    if (knownHotel(scope)?.collectionEnabled !== true) throw new Error('OTA_CLOUD_ACCOUNT_HOTEL_INACTIVE')
  }
  const readCredentials = row => {
    if (!row.credentials) return null
    try {
      const value = JSON.parse(decryptCookie(row.credentials, secretKey, secretScope(row)))
      if (!exactKeys(value, ['username', 'password']) || !validCredential(value.username, 128)
        || !validCredential(value.password, 256)) throw new Error('invalid')
      return value
    } catch { throw new Error('OTA_CLOUD_ACCOUNT_STORE_INVALID') }
  }
  let rows = new Map()
  if (safeFile(file)) {
    let document
    try { document = JSON.parse(readFileSync(file, 'utf8')) } catch { throw new Error('OTA_CLOUD_ACCOUNT_STORE_INVALID') }
    if (!exactKeys(document, ['version', 'accounts']) || document.version !== 1
      || !Array.isArray(document.accounts) || document.accounts.length > 400) {
      throw new Error('OTA_CLOUD_ACCOUNT_STORE_INVALID')
    }
    for (const row of document.accounts) {
      let scope
      try { scope = checkedScope(row) } catch { throw new Error('OTA_CLOUD_ACCOUNT_STORE_INVALID') }
      if (!exactKeys(row, ['tenantId', 'hotelId', 'platformCode', 'enabled', 'credentials', 'updatedAt', 'rowVersion'])
        || row.tenantId !== scope.tenantId || row.hotelId !== scope.hotelId
        || typeof row.enabled !== 'boolean' || !Number.isSafeInteger(row.rowVersion) || row.rowVersion < 1
        || typeof row.updatedAt !== 'string' || !Number.isFinite(Date.parse(row.updatedAt))
        || rows.has(keyFor(scope))) throw new Error('OTA_CLOUD_ACCOUNT_STORE_INVALID')
      readCredentials(row)
      rows.set(keyFor(scope), row)
    }
  }
  const persist = next => {
    if (next.size > 400) throw new Error('OTA_CLOUD_ACCOUNT_LIMIT')
    const directory = dirname(file)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const directoryStat = lstatSync(directory)
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()
      || realpathSync(directory) !== resolve(directory)) throw new Error('OTA_CLOUD_ACCOUNT_STORE_INVALID')
    safeFile(file)
    const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`
    try {
      writeFileSync(temporary, `${JSON.stringify({ version: 1, accounts: [...next.values()]
        .sort((a, b) => keyFor(a).localeCompare(keyFor(b))) })}\n`, { flag: 'wx', mode: 0o600 })
      if (process.platform !== 'win32') chmodSync(temporary, 0o600)
      renameSync(temporary, file)
      rows = next
    } finally { if (existsSync(temporary)) unlinkSync(temporary) }
  }
  const prepareUpsert = (next, input, { disable = false } = {}) => {
    const scope = checkedScope(input)
    assertHotel(scope)
    if (!Number.isSafeInteger(input.expectedRowVersion) || input.expectedRowVersion < 0) invalid()
    const key = keyFor(scope), previous = next.get(key)
    if (input.expectedRowVersion !== (previous?.rowVersion ?? 0)) {
      throw new Error('OTA_CLOUD_ACCOUNT_VERSION_CONFLICT')
    }
    if (disable && !previous) invalid()
    if (disable && (Object.hasOwn(input, 'username') || Object.hasOwn(input, 'password')
      || Object.hasOwn(input, 'enabled'))) invalid()
    if (!disable && Object.hasOwn(input, 'enabled') && typeof input.enabled !== 'boolean') invalid()
    if (previous?.rowVersion === Number.MAX_SAFE_INTEGER) invalid()
    const credentials = disable ? null : credentialsInput(input)
    const updatedAt = now()
    if (typeof updatedAt !== 'string' || !Number.isFinite(Date.parse(updatedAt))) invalid()
    const updated = { ...scope, enabled: disable ? false : input.enabled ?? true,
      credentials: credentials ? encryptCookie(JSON.stringify(credentials), secretKey, secretScope(scope))
        : previous?.credentials ?? null,
      updatedAt, rowVersion: (previous?.rowVersion ?? 0) + 1 }
    next.set(key, updated)
    return publicRow(updated)
  }
  const scopedRows = hotel => {
    const scope = checkedScope({ tenantId: hotel?.tenantId, hotelId: hotel?.hotelId, platformCode: 'CTRIP' })
    if (!knownHotel(scope)) return []
    return [...rows.values()].filter(row => row.tenantId === scope.tenantId && row.hotelId === scope.hotelId)
      .sort((a, b) => a.platformCode.localeCompare(b.platformCode))
  }
  return {
    listForHotel: hotel => scopedRows(hotel).map(publicRow),
    availablePlatforms: hotel => scopedRows(hotel).filter(row => row.enabled).map(row => row.platformCode),
    credentialsFor: input => {
      const scope = checkedScope(input)
      assertHotel(scope)
      const row = rows.get(keyFor(scope))
      return row?.enabled ? readCredentials(row) : null
    },
    upsert: input => {
      if (!input || typeof input !== 'object' || Array.isArray(input)
        || Object.keys(input).some(key => !['tenantId', 'hotelId', 'platformCode', 'username', 'password',
          'enabled', 'expectedRowVersion'].includes(key))) invalid()
      const next = new Map(rows), result = prepareUpsert(next, input)
      persist(next)
      return result
    },
    disable: input => {
      if (!input || typeof input !== 'object' || Array.isArray(input)
        || Object.keys(input).some(key => !['tenantId', 'hotelId', 'platformCode', 'expectedRowVersion'].includes(key))) invalid()
      const next = new Map(rows), result = prepareUpsert(next, input, { disable: true })
      persist(next)
      return result
    },
    importAccounts: (values, { dryRun = false } = {}) => {
      if (!Array.isArray(values) || values.length < 1 || values.length > 100 || typeof dryRun !== 'boolean') invalid()
      const next = new Map(rows), seen = new Set()
      let created = 0, updated = 0
      for (const value of values) {
        if (!value || typeof value !== 'object' || Array.isArray(value)
          || Object.keys(value).some(key => !['tenantId', 'hotelId', 'platformCode', 'username', 'password',
            'enabled', 'expectedRowVersion'].includes(key))) invalid()
        const scope = checkedScope(value), key = keyFor(scope)
        if (seen.has(key)) throw new Error('OTA_CLOUD_ACCOUNT_DUPLICATE')
        seen.add(key)
        if (next.has(key)) updated++
        else created++
        prepareUpsert(next, value)
      }
      if (!dryRun) persist(next)
      return { total: values.length, created, updated, dryRun }
    },
  }
}

export const createStore = createOtaCloudAccountStore
