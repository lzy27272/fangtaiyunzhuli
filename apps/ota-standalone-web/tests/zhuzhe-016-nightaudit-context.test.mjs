import assert from 'node:assert/strict'
import test from 'node:test'
import {
  captureZhuzhe016BusinessContext,
  probeZhuzhe016NightAuditInContext,
  summarizeZhuzhe016NightAudit,
} from '../../../tools/uat/zhuzhe-016-nightaudit-context.mjs'

const hotel = {
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016', vendorHotelCode: '8061028',
}
const now = new Date('2026-11-21T08:00:00.000Z')
const root = () => ({
  code: 200,
  data: { total: 1, totalPage: 1, currPage: 1, datas: [{
    businessDate: '2026-11-20', hotelCode: '8061028',
    nightAuditNo: 'private-record-number', guestName: 'private-guest',
    state: 1, gmtModified: '2026-11-21 00:01:00',
  }] },
})
const input = () => ({
  hotel, businessDate: '2026-11-21', requestedBusinessDate: '2026-11-20',
  roots: [root()], now,
})

const businessResponse = ({ vendorHotelCode = '8061028', status = 200,
  body = { code: 200, data: { businessDate: '2026-11-21', guestName: 'private-guest' } },
} = {}) => ({
  request: () => ({
    url: () => 'https://bapi.zktsoft.com/pms-gateway/hotel/business/get',
    method: () => 'POST',
    postDataJSON: () => ({ hotelCode: vendorHotelCode }),
  }),
  status: () => status,
  body: async () => Buffer.from(JSON.stringify(body)),
})

test('captures only verified 016 business date before later navigation', async () => {
  const context = await captureZhuzhe016BusinessContext({
    response: businessResponse(), hotel,
  })
  assert.deepEqual(context, {
    state: 'ZHUZHE_BUSINESS_CONTEXT_VERIFIED', ...hotel, businessDate: '2026-11-21',
  })
  assert.doesNotMatch(JSON.stringify(context), /private-guest/u)
})

test('business context rejects cross-store, expired and invalid responses with safe codes', async () => {
  await assert.rejects(captureZhuzhe016BusinessContext({
    response: businessResponse({ vendorHotelCode: 'another-store' }), hotel,
  }), /ZHUZHE_HOTEL_SCOPE_MISMATCH/u)
  await assert.rejects(captureZhuzhe016BusinessContext({
    response: businessResponse({ status: 403 }), hotel,
  }), /AUDIT_BUSINESS_CONTEXT_HTTP_FAILED/u)
  await assert.rejects(captureZhuzhe016BusinessContext({
    response: { ...businessResponse(), body: async () => { throw new Error('private-browser-detail') } },
    hotel,
  }), error => error.message === 'AUDIT_BUSINESS_CONTEXT_BODY_UNAVAILABLE')
  await assert.rejects(captureZhuzhe016BusinessContext({
    response: businessResponse({ body: { code: 500, data: {} } }), hotel,
  }), /AUDIT_BUSINESS_CONTEXT_BUSINESS_ERROR/u)
})

test('night audit refuses an unverified or cross-store business context before navigation', async () => {
  let visited = false
  const browser = {
    context: { request: { post: async () => { throw new Error('must-not-run') } } },
    page: {
      goto: async () => { visited = true },
      waitForRequest: async () => { throw new Error('must-not-run') },
    },
  }
  const verified = await captureZhuzhe016BusinessContext({
    response: businessResponse(), hotel,
  })
  await assert.rejects(probeZhuzhe016NightAuditInContext({
    ...browser, hotel, now, businessContext: { ...verified, vendorHotelCode: 'another-store' },
  }), /AUDIT_BUSINESS_CONTEXT_INVALID/u)
  await assert.rejects(probeZhuzhe016NightAuditInContext({
    ...browser, hotel, now, businessContext: { businessDate: '2026-11-21' },
  }), /AUDIT_BUSINESS_CONTEXT_INVALID/u)
  assert.equal(visited, false)
})

test('night audit summary retains only fixed 016 proof and no source rows', () => {
  const result = summarizeZhuzhe016NightAudit(input())
  assert.equal(result.state, 'SHADOW_NIGHT_AUDIT_READ_ONLY')
  assert.equal(result.recordCount, 1)
  assert.equal(result.stateCounts.completed, 1)
  assert.equal(result.completedAuditModifiedAt, '2026-11-20T16:01:00.000Z')
  assert.equal(result.currentBusinessDateAdvanced, true)
  assert.doesNotMatch(JSON.stringify(result), /private-record-number|private-guest/u)
})

test('night audit rejects wrong hotel, day, pagination and duplicate records', () => {
  assert.throws(() => summarizeZhuzhe016NightAudit({
    ...input(), hotel: { ...hotel, hotelId: 'other' },
  }), /AUDIT_SCOPE_INVALID/u)
  assert.throws(() => summarizeZhuzhe016NightAudit({
    ...input(), requestedBusinessDate: '2026-11-19',
  }), /AUDIT_SCOPE_INVALID/u)
  assert.throws(() => summarizeZhuzhe016NightAudit({
    ...input(), roots: [{ ...root(), data: { ...root().data, total: 2 } }],
  }), /AUDIT_PAGINATION_INCOMPLETE/u)
  const duplicate = root()
  duplicate.data.total = 2
  duplicate.data.datas.push({ ...duplicate.data.datas[0] })
  assert.throws(() => summarizeZhuzhe016NightAudit({
    ...input(), roots: [duplicate],
  }), /AUDIT_RECORD_ID_INVALID/u)
})
