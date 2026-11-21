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

test('016 forecast renders verified ADR and signed same-stay changes with Beijing baseline times', () => {
  const current = snapshot()
  current.futureRoomstate.baselines = {
    hourlyBaselineAt: '2026-12-28T09:01:00.000Z',
    cumulativeBaselineAt: '2026-12-27T16:00:00.000Z',
    previousDayEndAt: '2026-12-27T15:59:00.000Z',
  }
  Object.assign(current.futureRoomstate.rows[0], { adr: '325.00', hourlyNetRoomNights: 0 })
  Object.assign(current.futureRoomstate.rows[4], {
    adr: '196.50', hourlyNetRoomNights: 2, cumulativeNetRoomNights: -3, previousDayNetRoomNights: 0,
  })
  Object.assign(current.futureRoomstate.rows[5], {
    adr: '0.00', hourlyNetRoomNights: null, cumulativeNetRoomNights: '0', previousDayNetRoomNights: null,
  })
  const [{ text: { content } }] = createZhuzhe016FutureWeComPayloads({ hotel, snapshot: current })
  assert.match(content, /^上时 2026-12-28 17:01｜累起 2026-12-28 00:00｜昨末 2026-12-27 23:59$/mu)
  assert.match(content, /^12-28｜0\/20｜0\.0%｜—｜0｜—｜—$/mu)
  assert.match(content, /^01-01｜4\/16｜9\.8%｜¥196\.50｜\+2｜-3｜0$/mu)
  assert.match(content, /^01-02｜5\/15｜12\.2%｜¥0\.00｜—｜—｜—$/mu)
  assert.match(content, /时\/累\/昨为同一入住日的预订间数净变化/u)
})

test('016 forecast leaves absent or unverified times and their changes unavailable', () => {
  const current = snapshot()
  current.futureRoomstate.baselines = {
    hourlyBaselineAt: current.observedAt,
    cumulativeBaselineAt: '2026-12-27T16:00:00Z',
    previousDayEndAt: null,
  }
  Object.assign(current.futureRoomstate.rows[2], {
    adr: '007.20', hourlyNetRoomNights: 4, cumulativeNetRoomNights: 0, previousDayNetRoomNights: -1,
  })
  const [{ text: { content } }] = createZhuzhe016FutureWeComPayloads({ hotel, snapshot: current })
  assert.match(content, /^上时 待建立｜累起 待建立｜昨末 待建立$/mu)
  assert.match(content, /^12-30｜2\/18｜4\.9%｜—｜—｜—｜—$/mu)
})

test('016 forecast worst-length verified input fits one 1900-byte message', () => {
  const current = snapshot()
  current.futureRoomstate.physicalRooms = 1
  current.futureRoomstate.baselines = {
    hourlyBaselineAt: '2026-12-28T09:01:00.000Z',
    cumulativeBaselineAt: '2026-12-27T16:00:00.000Z',
    previousDayEndAt: '2026-12-27T15:59:00.000Z',
  }
  for (const row of current.futureRoomstate.rows) Object.assign(row, {
    bookedRooms: 100_000, sellableRooms: 100_000, adr: '999999999.9999',
    hourlyNetRoomNights: 100_000, cumulativeNetRoomNights: -100_000, previousDayNetRoomNights: 100_000,
  })
  const payloads = createZhuzhe016FutureWeComPayloads({
    hotel: { ...hotel, hotelName: '住'.repeat(41) }, snapshot: current, messagePrefix: '带测试标识长名称',
  })
  assert.equal(payloads.length, 1)
  assert.match(payloads[0].text.content, /¥999999999\.9999｜\+100000｜-100000｜\+100000/u)
  assert.ok(Buffer.byteLength(payloads[0].text.content, 'utf8') <= 1900)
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
