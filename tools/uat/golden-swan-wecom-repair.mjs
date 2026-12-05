const HASH = /^[a-f0-9]{64}$/u
const IMAGE = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/u
const fail = code => { throw new Error('GOLDEN_SWAN_WECOM_' + code) }

export function createGoldenSwanWeComRepair({ repair, recipientsFor, deliver }) {
  const records = new Map()
  const locks = new Set()
  const allowed = hotelId => [...new Set(recipientsFor(hotelId))].filter(value => HASH.test(value))
  const current = record => record && records.get(record.hotelId) === record ? repair.status(record.token) : null
  const summary = view => view && ({ state: view.state, reasonCode: view.reasonCode,
    attemptsRemaining: view.attemptsRemaining, loginVerified: view.loginVerified, collection: view.collection })
  const exclusive = async (hotelId, action) => {
    if (locks.has(hotelId)) fail('BUSY')
    locks.add(hotelId)
    try { return await action() } finally { locks.delete(hotelId) }
  }
  const send = async (record, recipients) => {
    let view = current(record)
    if (!view) fail('EXPIRED')
    if (view.state === 'IDLE') view = await repair.prepare(record.token)
    if (view.state !== 'WAITING_FOR_CAPTCHA') return { ...summary(view), deliveredCount: 0 }
    if (record.challengeId !== view.challengeId) {
      record.delivered.clear()
      record.challengeId = view.challengeId
    }
    const match = IMAGE.exec(view.captchaImage ?? '')
    const captcha = match && Buffer.from(match[1], 'base64')
    if (!captcha?.length || captcha.length > 64 * 1024) fail('IMAGE_INVALID')
    let deliveredCount = 0
    for (const recipientSha256 of recipients) {
      if (!allowed(record.hotelId).includes(recipientSha256)) continue
      const before = current(record)
      if (!before || before.state !== 'WAITING_FOR_CAPTCHA' || before.challengeId !== view.challengeId) fail('EXPIRED')
      const result = await deliver({ hotelId: record.hotelId, recipientSha256, captcha,
        challengeId: view.challengeId, expiresAt: view.captchaExpiresAt })
      const after = current(record)
      if (!after || after.state !== 'WAITING_FOR_CAPTCHA' || after.challengeId !== view.challengeId) fail('EXPIRED')
      if (result?.deliveredPartCount > 0 && allowed(record.hotelId).includes(recipientSha256)) {
        record.delivered.set(recipientSha256, view.challengeId)
        deliveredCount += 1
      }
    }
    return { ...summary(current(record)), deliveredCount }
  }
  return {
    async start(hotelId, { recipientSha256s = null } = {}) {
      const authorized = allowed(hotelId)
      const recipients = recipientSha256s == null ? authorized : [...new Set(recipientSha256s)]
      if (!recipients.length || recipients.some(value => !authorized.includes(value))) fail('UNAUTHORIZED')
      return exclusive(hotelId, async () => {
        let record = records.get(hotelId)
        const view = current(record)
        if (!view || ['COMPLETE', 'PARTIAL', 'FAILED'].includes(view.state)) {
          const issued = repair.issue(hotelId)
          record = { hotelId, token: issued.token, challengeId: null, delivered: new Map() }
          records.set(hotelId, record)
        }
        return send(record, recipients)
      })
    },
    async submit(hotelId, recipientSha256, captcha) {
      if (!allowed(hotelId).includes(recipientSha256)) fail('UNAUTHORIZED')
      return exclusive(hotelId, async () => {
        const record = records.get(hotelId)
        const view = current(record)
        if (!view || view.state !== 'WAITING_FOR_CAPTCHA') fail('EXPIRED')
        if (record.delivered.get(recipientSha256) !== view.challengeId) fail('NOT_DELIVERED')
        if (typeof captcha !== 'string' || !/^[A-Za-z0-9]{1,8}$/u.test(captcha.trim())) fail('CAPTCHA_INVALID')
        record.delivered.clear()
        let result
        try { result = await repair.submit(record.token, { challengeId: view.challengeId, captcha: captcha.trim() }) }
        finally { captcha = null }
        if (result.state === 'IDLE') return send(record, [recipientSha256])
        return { ...summary(result), deliveredCount: 0 }
      })
    },
    waitingFor(recipientSha256) {
      return [...records.values()].filter(record => {
        const view = current(record)
        return view?.state === 'WAITING_FOR_CAPTCHA'
          && record.delivered.get(recipientSha256) === view.challengeId
          && allowed(record.hotelId).includes(recipientSha256)
      }).map(record => record.hotelId)
    },
    status(hotelId) { return summary(current(records.get(hotelId))) },
  }
}

export function resolveGoldenSwanCaptchaTarget({ hotelCode, goldenHotelId = null, goldenWaiting = [], luopanWaiting = [] }) {
  if (goldenHotelId) return goldenWaiting.some(hotel => hotel.hotelId === goldenHotelId)
    ? { kind: 'GOLDEN_SWAN', hotelId: goldenHotelId } : { kind: 'NONE' }
  const matches = [
    ...goldenWaiting.filter(hotel => hotel.hotelCode === hotelCode).map(hotel => ({ kind: 'GOLDEN_SWAN', hotelId: hotel.hotelId })),
    ...luopanWaiting.filter(hotel => hotel.hotelCode === hotelCode).map(hotel => ({ kind: 'LUOPAN', hotelId: hotel.hotelId })),
  ]
  return matches.length === 1 ? matches[0] : { kind: matches.length ? 'AMBIGUOUS' : 'NONE' }
}
