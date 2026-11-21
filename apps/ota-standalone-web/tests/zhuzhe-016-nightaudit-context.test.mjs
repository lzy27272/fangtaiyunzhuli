import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeZhuzhe016NightAudit } from '../../../tools/uat/zhuzhe-016-nightaudit-context.mjs'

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
