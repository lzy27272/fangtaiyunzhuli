import assert from 'node:assert/strict'
import test from 'node:test'
import { createGoldenSwanMobileRepair } from '../../../tools/uat/golden-swan-mobile-repair.mjs'
import { createGoldenSwanWeComRepair, resolveGoldenSwanCaptchaTarget } from '../../../tools/uat/golden-swan-wecom-repair.mjs'
import { parseWeComRepairBotText } from '../../../tools/uat/wecom/src/wecom-repair-bot.mjs'

const a = 'a'.repeat(64), b = 'b'.repeat(64), outsider = 'c'.repeat(64)
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zz2sAAAAASUVORK5CYII='
function setup({ deliver, collectionStatus = 'SUCCEEDED' } = {}) {
  let at = Date.parse('2026-12-05T02:00:00Z'), sequence = 0, submissions = 0, collections = 0
  let authorized = [a, b]
  const broker = createGoldenSwanMobileRepair({
    now: () => at,
    resolveScope: hotelId => ({ tenantId: 'example-tenant', hotelId, hotelCode: hotelId,
      hotelName: 'Example hotel', vendorKey: 'OTHER:金天鹅', configSignature: 'example-scope' }),
    prepareLogin: async () => ({ state: 'WAITING_FOR_CAPTCHA', challengeId: 'example-' + ++sequence,
      captchaImage: image, expiresAt: new Date(at + 600000).toISOString() }),
    submitLogin: async (scope, { challengeId, captcha }) => {
      submissions += 1
      at += 2100
      if (captcha !== 'A1b2') throw new Error('GOLDEN_SWAN_CAPTCHA_REJECTED')
      return { state: 'AUTHENTICATED', challengeId }
    },
    collectPms: async () => { collections += 1; return { status: collectionStatus, sourceCount: 7,
      successfulSourceCount: collectionStatus === 'SUCCEEDED' ? 7 : 6 } },
  })
  const sent = []
  const repair = createGoldenSwanWeComRepair({ repair: broker, recipientsFor: () => authorized,
    deliver: async message => { sent.push(message); return deliver ? deliver(message, broker) : { deliveredPartCount: 1 } } })
  return { repair, broker, sent, advance: ms => { at += ms }, revoke: () => { authorized = [] },
    counts: () => ({ submissions, collections, preparations: sequence }) }
}

test('delivers only to authorized private recipients and accepts a bare code only when one hotel is pending', async () => {
  const fixture = setup()
  await assert.rejects(fixture.repair.start('017', { recipientSha256s: [outsider] }), /UNAUTHORIZED/)
  assert.equal(fixture.sent.length, 0)
  const pending = await fixture.repair.start('017', { recipientSha256s: [a] })
  assert.equal(pending.deliveredCount, 1)
  assert.ok(Buffer.isBuffer(fixture.sent[0].captcha))
  assert.deepEqual(fixture.repair.waitingFor(a), ['017'])
  assert.deepEqual(fixture.repair.waitingFor(b), [])
  await assert.rejects(fixture.repair.submit('017', b, 'A1b2'), /NOT_DELIVERED/)
  const completed = await fixture.repair.submit('017', a, 'A1b2')
  assert.equal(completed.collection.status, 'SUCCEEDED')
  assert.deepEqual(fixture.counts(), { submissions: 1, collections: 1, preparations: 1 })
  assert.doesNotMatch(JSON.stringify(completed), /token|captchaImage|A1b2|example-scope/)
  await assert.rejects(fixture.repair.submit('017', a, 'A1b2'), /EXPIRED/)
  assert.deepEqual(parseWeComRepairBotText('A1b2'), { type: 'CAPTCHA_ONLY', captcha: 'A1b2' })
  assert.deepEqual(parseWeComRepairBotText('017 a'), { type: 'CAPTCHA', hotelCode: '017', captcha: 'a' })
  assert.equal(parseWeComRepairBotText('help').type, 'HELP')
})

test('partial collection is reported truthfully and does not issue another login challenge', async () => {
  const fixture = setup({ collectionStatus: 'PARTIAL' })
  await fixture.repair.start('017', { recipientSha256s: [a] })
  const result = await fixture.repair.submit('017', a, 'A1b2')
  assert.equal(result.state, 'COMPLETE')
  assert.equal(result.collection.successfulSourceCount, 6)
  assert.equal(fixture.sent.length, 1)
  assert.equal(fixture.counts().preparations, 1)
})

test('wrong answers renew the image within the existing three-attempt limit and invalidate older recipients', async () => {
  const fixture = setup()
  await fixture.repair.start('017')
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await fixture.repair.submit('017', a, 'wrong')
    assert.equal(result.state, attempt < 2 ? 'WAITING_FOR_CAPTCHA' : 'FAILED')
    assert.deepEqual(fixture.repair.waitingFor(b), [])
  }
  assert.equal(fixture.counts().submissions, 3)
  assert.equal(fixture.counts().collections, 0)
  assert.equal(fixture.counts().preparations, 3)
})

test('failed delivery, revoked authority, expiry and a new phone link cannot authorize a reply', async () => {
  const failed = setup({ deliver: async () => ({ deliveredPartCount: 0 }) })
  assert.equal((await failed.repair.start('017')).deliveredCount, 0)
  await assert.rejects(failed.repair.submit('017', a, 'A1b2'), /NOT_DELIVERED/)
  const expired = setup()
  await expired.repair.start('017')
  expired.advance(600001)
  await assert.rejects(expired.repair.submit('017', a, 'A1b2'), /EXPIRED/)
  const replaced = setup()
  await replaced.repair.start('017')
  replaced.broker.issue('017')
  await assert.rejects(replaced.repair.submit('017', a, 'A1b2'), /EXPIRED/)
  const revoked = setup()
  await revoked.repair.start('017')
  revoked.revoke()
  await assert.rejects(revoked.repair.submit('017', a, 'A1b2'), /UNAUTHORIZED/)
})

test('a link replaced during delivery does not acknowledge an obsolete image, and multiple stores remain ambiguous', async () => {
  const raced = setup({ deliver: async (message, broker) => { broker.issue(message.hotelId); return { deliveredPartCount: 1 } } })
  await assert.rejects(raced.repair.start('017'), /EXPIRED/)
  assert.deepEqual(raced.repair.waitingFor(a), [])
  const fixture = setup()
  await fixture.repair.start('017', { recipientSha256s: [a] })
  await fixture.repair.start('018', { recipientSha256s: [a] })
  assert.deepEqual(fixture.repair.waitingFor(a), ['017', '018'])
})

test('captcha replies keep the delivered hotel identity and preserve an authorized Luopan task with the same number', () => {
  const golden = { hotelId: 'example-golden-tenant-a', hotelCode: '017' }
  const luopan = { hotelId: 'example-luopan-tenant-b', hotelCode: '017' }
  assert.deepEqual(resolveGoldenSwanCaptchaTarget({ hotelCode: '017', luopanWaiting: [luopan] }),
    { kind: 'LUOPAN', hotelId: luopan.hotelId })
  assert.equal(resolveGoldenSwanCaptchaTarget({ hotelCode: '017', goldenWaiting: [golden], luopanWaiting: [luopan] }).kind, 'AMBIGUOUS')
  assert.deepEqual(resolveGoldenSwanCaptchaTarget({ hotelCode: '017', goldenHotelId: golden.hotelId,
    goldenWaiting: [golden, { ...golden, hotelId: 'example-other-tenant' }], luopanWaiting: [luopan] }),
    { kind: 'GOLDEN_SWAN', hotelId: golden.hotelId })
  assert.equal(resolveGoldenSwanCaptchaTarget({ hotelCode: '017', goldenHotelId: 'unauthorized', goldenWaiting: [golden] }).kind, 'NONE')
})

test('preparation is exclusive while delivery waits for acknowledgement', async () => {
  let release
  const blocked = new Promise(resolve => { release = resolve })
  const fixture = setup({ deliver: async () => { await blocked; return { deliveredPartCount: 1 } } })
  const first = fixture.repair.start('017', { recipientSha256s: [a] })
  await new Promise(resolve => setImmediate(resolve))
  await assert.rejects(fixture.repair.start('017', { recipientSha256s: [a] }), /BUSY/)
  assert.deepEqual(fixture.repair.waitingFor(a), [])
  release()
  assert.equal((await first).deliveredCount, 1)
  assert.equal(fixture.sent.length, 1)
})
