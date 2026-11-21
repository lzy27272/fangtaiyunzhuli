import assert from 'node:assert/strict'
import test from 'node:test'
import { createZhuzhe016FutureWeComPayloads } from '../../../tools/uat/zhuzhe-016-wecom-future.mjs'

const hotel = {
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016', hotelName: '艺龙安云', pmsSystemCode: 'OTHER', pmsSystemName: '住哲（旅智云）',
}

function snapshot() {
  const businessDate = '2026-12-28'
  const observedAt = '2026-12-28T10:05:00.000Z'
  const start = Date.parse(`${businessDate}T00:00:00Z`)
  return {
    tenantId: hotel.tenantId, hotelId: hotel.hotelId, hotelCode: hotel.hotelCode, vendorHotelCode: '8061028',
    businessDate, observedAt, futureRoomstate: {
    physicalRooms: 41,
    rows: Array.from({ length: 15 }, (_, index) => ({
      stayDate: new Date(start + index * 24 * 60 * 60_000).toISOString().slice(0, 10),
      bookedRooms: index,
      sellableRooms: 20 - index,
      adr: 325,
      occupancyPercent: 69,
      hourlyNetRoomNights: 9,
    })),
  } }
}

test('016 forecast delivers 15 verified date rows in one safe no-mention payload', () => {
  const payloads = createZhuzhe016FutureWeComPayloads({ hotel, snapshot: snapshot(), messagePrefix: '测试消息' })
  assert.equal(payloads.length, 1)
  const [payload] = payloads
  assert.equal(payload.msgtype, 'text')
  assert.deepEqual(payload.text.mentioned_list, [])
  const { content } = payload.text
  assert.match(content, /^艺龙安云｜远期房态｜住哲·测试消息\n/u)
  assert.match(content, /2026-12-28 18:05（北京时间）｜实体 41 间/u)
  assert.match(content, /^日期｜预订\/可售｜预订率｜ADR｜时｜累｜昨$/mu)
  assert.match(content, /^12-28｜0\/20｜0\.0%｜—｜—｜—｜—$/mu)
  assert.match(content, /^01-11｜14\/6｜34\.1%｜—｜—｜—｜—$/mu)
  assert.equal(content.match(/^\d\d-\d\d｜/gmu).length, 15)
  assert.doesNotMatch(content, /325|69%|P1|AI建议|@all/u)
  assert.ok(Buffer.byteLength(content, 'utf8') < 1900)
})

test('016 forecast omits occupancy calculations without safe physical capacity', () => {
  const current = snapshot()
  current.futureRoomstate.physicalRooms = 0
  const [{ text: { content } }] = createZhuzhe016FutureWeComPayloads({ hotel, snapshot: current })
  assert.match(content, /^01-11｜14\/6｜—｜—｜—｜—｜—$/mu)
  assert.doesNotMatch(content, /实体 0 间/u)
})

test('016 forecast rejects incomplete, mismatched, or invalid forecast data', () => {
  for (const change of [
    current => { current.futureRoomstate.rows.pop() },
    current => { current.futureRoomstate.rows[1].stayDate = '2026-12-28' },
    current => { current.futureRoomstate.rows[1].sellableRooms = -1 },
    current => { current.futureRoomstate.rows[1].bookedRooms = null },
    current => { current.hotelId = 'another-hotel' },
    current => { current.observedAt = '2026-12-28T10:05:00' },
  ]) {
    const current = snapshot()
    change(current)
    assert.throws(() => createZhuzhe016FutureWeComPayloads({ hotel, snapshot: current }),
      /WECOM_ZHUZHE_FUTURE_SNAPSHOT_INVALID/u)
  }
  assert.throws(() => createZhuzhe016FutureWeComPayloads({ hotel: { ...hotel, hotelCode: '017' }, snapshot: snapshot() }),
    /ZHUZHE_HOTEL_SCOPE_MISMATCH/u)
})
