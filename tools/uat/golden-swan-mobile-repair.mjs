import { createHash, randomBytes, randomUUID } from 'node:crypto'

const TOKEN_TTL_MS = 30 * 60_000
const PREPARE_MIN_INTERVAL_MS = 2_000
const MAX_PREPARES = 5
const MAX_SUBMITS = 3
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u
const CAPTCHA_PATTERN = /^[a-zA-Z0-9]{1,8}$/u
const CAPTCHA_IMAGE_PATTERN = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/u
const BUSY = new Set(['PREPARING', 'VERIFYING', 'COLLECTING'])
const TERMINAL = new Set(['COMPLETE', 'PARTIAL', 'FAILED'])
const SAFE_LOGIN_REASONS = new Set([
  'PMS_LOGIN_CREDENTIALS_MISSING',
  'GOLDEN_SWAN_CAPTCHA_EXPIRED', 'GOLDEN_SWAN_CAPTCHA_IMAGE_UNVERIFIED', 'GOLDEN_SWAN_CAPTCHA_REJECTED',
  'GOLDEN_SWAN_CAPTCHA_UNAVAILABLE', 'GOLDEN_SWAN_LOGIN_CONFIG_CHANGED', 'GOLDEN_SWAN_LOGIN_CONFIG_INVALID',
  'GOLDEN_SWAN_LOGIN_CREDENTIALS_REJECTED', 'GOLDEN_SWAN_LOGIN_FAILED', 'GOLDEN_SWAN_LOGIN_FORM_UNAVAILABLE',
  'GOLDEN_SWAN_LOGIN_PAGE_UNVERIFIED', 'GOLDEN_SWAN_LOGIN_REJECTED', 'GOLDEN_SWAN_LOGIN_RESPONSE_INVALID',
  'GOLDEN_SWAN_LOGIN_RESPONSE_UNAVAILABLE', 'GOLDEN_SWAN_LOGIN_TICKET_UNVERIFIED', 'GOLDEN_SWAN_STORE_SCOPE_MISMATCH',
  'GOLDEN_SWAN_STORE_SELECTION_UNAVAILABLE',
])
const TERMINAL_PREPARE_REASONS = new Set([
  'PMS_LOGIN_CREDENTIALS_MISSING', 'GOLDEN_SWAN_LOGIN_CONFIG_INVALID', 'GOLDEN_SWAN_LOGIN_CONFIG_CHANGED',
  'GOLDEN_SWAN_LOGIN_CREDENTIALS_REJECTED', 'GOLDEN_SWAN_STORE_SCOPE_MISMATCH',
])

const fail = code => { throw new Error(`GOLDEN_SWAN_MOBILE_REPAIR_${code}`) }
const hash = token => createHash('sha256').update(token).digest('hex')
const text = value => typeof value === 'string' && value.length > 0
const safeReason = (code, fallback) => SAFE_LOGIN_REASONS.has(code) ? code : fallback
const safeCount = count => Number.isSafeInteger(count) && count >= 0

export function createGoldenSwanMobileRepair({
  resolveScope, prepareLogin, submitLogin, collectPms, now = Date.now, tokenBytes = () => randomBytes(32),
}) {
  const byHash = new Map()
  const byHotel = new Map()

  const clearCaptcha = record => { record.captcha = null }
  const remove = record => {
    byHash.delete(record.tokenHash)
    if (byHotel.get(record.scope.hotelId) === record) byHotel.delete(record.scope.hotelId)
    clearCaptcha(record)
  }

  const scopeFor = hotelId => {
    let scope
    try { scope = resolveScope(hotelId) } catch { return null }
    if (scope?.hotelId !== hotelId || scope.vendorKey !== 'OTHER:金天鹅'
      || ![scope.tenantId, scope.hotelCode, scope.hotelName, scope.configSignature].every(text)) return null
    const { tenantId, hotelCode, hotelName, vendorKey, configSignature } = scope
    return { tenantId, hotelId, hotelCode, hotelName, vendorKey, configSignature }
  }

  const currentScope = record => {
    if (byHash.get(record.tokenHash) !== record) return null
    const scope = Number(now()) < record.expiresAt ? scopeFor(record.scope.hotelId) : null
    if (scope && ['tenantId', 'hotelId', 'vendorKey', 'configSignature']
      .every(key => scope[key] === record.scope[key])) return scope
    remove(record)
    return null
  }

  const requiredScope = record => {
    const scope = currentScope(record)
    if (!scope) fail('LINK_UNAVAILABLE')
    return scope
  }

  const activeRecord = token => {
    const record = typeof token === 'string' && TOKEN_PATTERN.test(token) ? byHash.get(hash(token)) : null
    return record && currentScope(record) ? record : null
  }

  const requiredRecord = token => {
    const record = activeRecord(token)
    if (!record) fail('LINK_UNAVAILABLE')
    return record
  }

  const view = record => {
    if (record.state === 'WAITING_FOR_CAPTCHA' && Number(now()) >= record.captcha.expiresAt) {
      clearCaptcha(record)
      record.state = 'IDLE'
      record.reasonCode = 'GOLDEN_SWAN_CAPTCHA_EXPIRED'
    }
    return {
      hotelCode: record.scope.hotelCode,
      hotelName: record.scope.hotelName,
      state: record.state,
      expiresAt: new Date(record.expiresAt).toISOString(),
      challengeId: record.captcha?.publicId ?? null,
      captchaExpiresAt: record.captcha ? new Date(record.captcha.expiresAt).toISOString() : null,
      captchaImage: record.captcha?.dataUri ?? null,
      attemptsRemaining: MAX_SUBMITS - record.attempts,
      loginVerified: record.loginVerified,
      collectionAttemptsRemaining: 3 - record.collectionAttempts,
      reasonCode: record.reasonCode,
      collection: record.collection && { ...record.collection },
    }
  }

  const failed = (record, reasonCode) => {
    clearCaptcha(record)
    record.state = 'FAILED'
    record.reasonCode = reasonCode
    return view(record)
  }

  const prepareFailed = (record, candidate) => {
    const reason = safeReason(candidate, 'GOLDEN_SWAN_CAPTCHA_UNAVAILABLE')
    if (TERMINAL_PREPARE_REASONS.has(reason) || record.prepares >= MAX_PREPARES) return failed(record, reason)
    record.state = 'IDLE'
    record.reasonCode = reason
    return view(record)
  }

  const verificationFailed = (record, candidate) => {
    const reason = safeReason(candidate, 'GOLDEN_SWAN_LOGIN_FAILED')
    if (['GOLDEN_SWAN_CAPTCHA_REJECTED', 'GOLDEN_SWAN_CAPTCHA_EXPIRED'].includes(reason)
      && record.attempts < MAX_SUBMITS) {
      record.state = 'IDLE'
      record.reasonCode = reason
      return view(record)
    }
    return failed(record, reason)
  }

  function issue(hotelId) {
    const scope = typeof hotelId === 'string' && hotelId ? scopeFor(hotelId) : null
    if (!scope) fail('SCOPE_INVALID')
    const previous = byHotel.get(hotelId)
    if (previous && currentScope(previous) && ['VERIFYING', 'COLLECTING'].includes(previous.state)) fail('BUSY')
    const bytes = tokenBytes()
    if (!Buffer.isBuffer(bytes) || bytes.length !== 32) fail('TOKEN_INVALID')
    const token = bytes.toString('base64url')
    const tokenHash = hash(token)
    if (byHash.has(tokenHash)) fail('TOKEN_INVALID')
    if (previous) remove(previous)
    const expiresAt = Number(now()) + TOKEN_TTL_MS
    const record = {
      scope, tokenHash, expiresAt, state: 'IDLE', captcha: null, attempts: 0,
      lastPrepareAt: null, prepares: 0, prepareOperation: null, reasonCode: null, collection: null,
      loginVerified: false, collectionAttempts: 0,
    }
    byHash.set(tokenHash, record)
    byHotel.set(hotelId, record)
    return { token, expiresAt: new Date(expiresAt).toISOString(), hotelCode: scope.hotelCode, hotelName: scope.hotelName }
  }

  async function prepare(token) {
    const record = requiredRecord(token)
    if (record.prepareOperation) return record.prepareOperation
    if (BUSY.has(record.state)) fail('BUSY')
    if (TERMINAL.has(record.state)) fail('LINK_CLOSED')
    const prepareAt = Number(now())
    if (record.prepares >= MAX_PREPARES) fail('PREPARE_LIMIT')
    if (record.lastPrepareAt !== null && prepareAt - record.lastPrepareAt < PREPARE_MIN_INTERVAL_MS) fail('PREPARE_THROTTLED')
    const priorChallenge = record.captcha
    const refresh = priorChallenge !== null && prepareAt < priorChallenge.expiresAt
    record.prepares += 1
    record.lastPrepareAt = prepareAt
    record.state = 'PREPARING'
    record.reasonCode = null
    clearCaptcha(record)
    const operation = Promise.resolve().then(async () => {
      try {
        const scope = requiredScope(record)
        let challenge
        try {
          challenge = await prepareLogin(scope, { refresh, expectedChallengeId: refresh ? priorChallenge.nativeId : undefined })
        } catch (error) {
          requiredScope(record)
          return prepareFailed(record, error?.message)
        }
        requiredScope(record)
        const expiresAt = Math.min(Date.parse(challenge?.expiresAt), record.expiresAt)
        if (challenge?.state !== 'WAITING_FOR_CAPTCHA' || !text(challenge.challengeId)
          || !Number.isFinite(expiresAt) || expiresAt <= Number(now())
          || typeof challenge.captchaImage !== 'string' || challenge.captchaImage.length > 3 * 1024 * 1024
          || !CAPTCHA_IMAGE_PATTERN.test(challenge.captchaImage)) {
          return prepareFailed(record, challenge?.errorCode)
        }
        record.captcha = {
          publicId: randomUUID(), nativeId: challenge.challengeId,
          expiresAt, dataUri: challenge.captchaImage,
        }
        record.state = 'WAITING_FOR_CAPTCHA'
        return view(record)
      } finally {
        record.prepareOperation = null
      }
    })
    record.prepareOperation = operation
    return operation
  }


  async function collectFor(record) {
    if (!record.loginVerified) fail('LOGIN_REQUIRED')
    if (record.collectionAttempts >= 3) fail('COLLECTION_LIMIT')
    const scope = requiredScope(record)
    record.collectionAttempts += 1
    record.reasonCode = null
    record.collection = null
    record.state = 'COLLECTING'
    let collection
    try {
      const result = await collectPms(scope)
      collection = result?.run ?? result
    } catch (error) {
      requiredScope(record)
      if (['GOLDEN_SWAN_HUMAN_AUTHORIZATION_REQUIRED', 'GOLDEN_SWAN_SESSION_REAUTH_REQUIRED',
        'GOLDEN_SWAN_SESSION_EXPIRED', 'GOLDEN_SWAN_ORDER_SESSION_EXPIRED'].includes(error?.message)) {
        record.loginVerified = false
        return failed(record, 'GOLDEN_SWAN_MOBILE_REPAIR_REAUTH_REQUIRED')
      }
      return failed(record, 'GOLDEN_SWAN_MOBILE_REPAIR_COLLECTION_FAILED')
    }
    requiredScope(record)
    const { status, sourceCount, successfulSourceCount } = collection ?? {}
    if (!['SUCCEEDED', 'PARTIAL'].includes(status) || !safeCount(sourceCount)
      || !safeCount(successfulSourceCount) || successfulSourceCount < 1 || successfulSourceCount > sourceCount
      || (status === 'SUCCEEDED' && successfulSourceCount !== sourceCount)) {
      return failed(record, 'GOLDEN_SWAN_MOBILE_REPAIR_COLLECTION_FAILED')
    }
    const labels = new Set(['房态报表', '实时经营', '经营报表', '预订单统计', '入住登记', '取消记录', '营业日核验', '本轮数据核验', '经营数据一致性核验'])
    const missing = Array.isArray(collection.missingSources) ? collection.missingSources.filter(value => labels.has(value)) : []
    record.collection = { status, sourceCount, successfulSourceCount, ...(missing.length ? { missingSources: [...new Set(missing)] } : {}) }
    record.state = status === 'SUCCEEDED' ? 'COMPLETE' : 'PARTIAL'
    return view(record)
  }

  async function collect(token) {
    const record = requiredRecord(token)
    if (BUSY.has(record.state)) fail('BUSY')
    if (record.state !== 'PARTIAL' && !(record.state === 'FAILED' && record.reasonCode === 'GOLDEN_SWAN_MOBILE_REPAIR_COLLECTION_FAILED')) fail('LINK_CLOSED')
    return collectFor(record)
  }

  async function submit(token, input) {
    const record = requiredRecord(token)
    if (BUSY.has(record.state)) fail('BUSY')
    if (TERMINAL.has(record.state)) fail('LINK_CLOSED')
    const current = view(record)
    if (current.state !== 'WAITING_FOR_CAPTCHA' || input?.challengeId !== current.challengeId) fail('CHALLENGE_CHANGED')
    let captcha = input?.captcha
    input = null
    if (typeof captcha !== 'string' || !CAPTCHA_PATTERN.test(captcha.trim())) fail('CAPTCHA_INVALID')
    if (record.attempts >= MAX_SUBMITS) fail('SUBMIT_LIMIT')
    const scope = requiredScope(record)
    const nativeId = record.captcha.nativeId
    record.attempts += 1
    clearCaptcha(record)
    record.state = 'VERIFYING'
    let verified
    try {
      verified = await submitLogin(scope, { challengeId: nativeId, captcha: captcha.trim() })
    } catch (error) {
      requiredScope(record)
      return verificationFailed(record, error?.message)
    } finally {
      captcha = null
    }
    requiredScope(record)
    if (verified?.state !== 'AUTHENTICATED' || verified.challengeId !== nativeId) {
      return verificationFailed(record, verified?.errorCode)
    }
    record.loginVerified = true
    return collectFor(record)
  }

  return {
    issue,
    status(token) {
      const record = activeRecord(token)
      return record ? view(record) : null
    },
    prepare,
    submit,
    collect,
    revokeHotel(hotelId) {
      const record = byHotel.get(hotelId)
      if (record) remove(record)
    },
  }
}
