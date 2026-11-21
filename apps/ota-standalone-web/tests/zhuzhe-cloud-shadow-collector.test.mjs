import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import {
  assertZhuzhe016Pilot,
  probeZhuzhe016FutureRoomstate,
  summarizeZhuzheFutureRoomstate,
  zhuzhe016ProfilePath,
} from '../../../tools/uat/zhuzhe-cloud-shadow-collector.mjs'

const hotel = {
  tenantId: 'tenant-016',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016',
  pmsSystemCode: 'OTHER',
  pmsSystemName: '住哲（旅智云）',
}
const vendorHotelCode = '8061028'
const reportDate = '2026-11-21'
const requestBody = {
  startDate: reportDate,
  endDate: '2026-11-30',
  roomTypeCodes: [],
  hotelCode: vendorHotelCode,
}
const root = {
  code: '200',
  data: [{
    roomTypeCode: 'DA',
    roomTypeName: '大床房',
    roomCount: 29,
    items: [
      { type: 'roomAvailCount', items: [{ date: reportDate, value: 1, guestName: 'PRIVATE_GUEST_NAME' }] },
      { type: 'orderCount', items: [{ date: reportDate, value: 1 }] },
    ],
  }, {
    roomTypeCode: 'TAO',
    roomTypeName: '套房',
    roomCount: 12,
    items: [
      { type: 'roomAvailCount', items: [{ date: reportDate, value: 0, guestPhone: 'PRIVATE_PHONE' }] },
      { type: 'orderCount', items: [{ date: reportDate, value: 1 }] },
    ],
  }],
}

test('016 pilot is scoped to the actual hotel and keeps per-tenant browser profiles isolated', () => {
  assert.doesNotThrow(() => assertZhuzhe016Pilot(hotel, vendorHotelCode))
  const a = zhuzhe016ProfilePath({ hotel, vendorHotelCode, profileRoot: 'C:/test/profiles' })
  const b = zhuzhe016ProfilePath({ hotel: { ...hotel, tenantId: 'other-tenant' }, vendorHotelCode, profileRoot: 'C:/test/profiles' })
  assert.notEqual(a, b)
  assert.throws(() => assertZhuzhe016Pilot({ ...hotel, hotelId: 'other-hotel' }, vendorHotelCode), /ZHUZHE_HOTEL_SCOPE_MISMATCH/u)
  assert.throws(() => assertZhuzhe016Pilot(hotel, '9999999'), /ZHUZHE_HOTEL_SCOPE_MISMATCH/u)
  assert.throws(() => assertZhuzhe016Pilot({ ...hotel, tenantId: '../escape' }, vendorHotelCode), /ZHUZHE_HOTEL_SCOPE_MISMATCH/u)
})

test('future roomstate shadow summary omits all room and guest detail', () => {
  const summary = summarizeZhuzheFutureRoomstate({ root, requestBody, hotel, vendorHotelCode, reportDate })
  assert.deepEqual(summary, {
    hotelId: hotel.hotelId,
    tenantId: hotel.tenantId,
    vendorHotelCode,
    reportDate,
    roomTypeCount: 2,
    physicalRooms: 41,
    sellableRooms: 1,
    occupiedRooms: 2,
    roomTypes: [
      { roomTypeCode: 'DA', physicalRooms: 29, sellableRooms: 1, occupiedRooms: 1 },
      { roomTypeCode: 'TAO', physicalRooms: 12, sellableRooms: 0, occupiedRooms: 1 },
    ],
    state: 'SHADOW_ROOMSTATE_ONLY',
  })
  assert.doesNotMatch(JSON.stringify(summary), /PRIVATE_GUEST_NAME|PRIVATE_PHONE|roomTypeName/u)
  assert.throws(() => summarizeZhuzheFutureRoomstate({
    root, requestBody: { ...requestBody, hotelCode: 'wrong-hotel' }, hotel, vendorHotelCode, reportDate,
  }), /ZHUZHE_FUTURE_ROOMSTATE_INVALID/u)
  assert.throws(() => summarizeZhuzheFutureRoomstate({
    root: { ...root, data: [{ ...root.data[0], roomCount: -1 }] }, requestBody, hotel, vendorHotelCode, reportDate,
  }), /ZHUZHE_FUTURE_ROOMSTATE_INVALID/u)
  assert.throws(() => summarizeZhuzheFutureRoomstate({
    root: { ...root, data: [{ ...root.data[0], items: root.data[0].items.slice(1) }] },
    requestBody, hotel, vendorHotelCode, reportDate,
  }), /ZHUZHE_FUTURE_ROOMSTATE_INVALID/u)
  assert.throws(() => summarizeZhuzheFutureRoomstate({
    root: { ...root, data: [...root.data, { ...root.data[0], roomTypeCode: 'TOTAL', roomCount: 41 }] },
    requestBody, hotel, vendorHotelCode, reportDate,
  }), /ZHUZHE_FUTURE_ROOMSTATE_INVALID/u)
})

const fakeBrowser = ({ pageUrl, responseUrl, responseBody = requestBody, result = root }) => {
  const context = new EventEmitter()
  context.closed = false
  const page = {
    url: () => pageUrl,
    goto: async () => {
      if (responseUrl) queueMicrotask(() => context.emit('response', {
        url: () => responseUrl,
        status: () => 200,
        request: () => ({ method: () => 'POST', postDataJSON: () => responseBody }),
        body: async () => Buffer.from(JSON.stringify(result)),
      }))
    },
    waitForTimeout: async () => {},
  }
  context.pages = () => [page]
  context.close = async () => { context.closed = true }
  return { chromium: { launchPersistentContext: async () => context }, context }
}

test('browser probe captures only the exact read endpoint and never publishes a snapshot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zhuzhe-shadow-'))
  try {
    const fake = fakeBrowser({
      pageUrl: 'https://pmsplus.zhuzher.com/roomstate/forward',
      responseUrl: 'https://bapi.zktsoft.com/pms-gateway/roomState/diagram/queryLaterRoomStateDetail',
    })
    const result = await probeZhuzhe016FutureRoomstate({
      hotel, vendorHotelCode, reportDate, profileRoot: dir, chromium: fake.chromium,
    })
    assert.equal(result.state, 'SHADOW_ROOMSTATE_ONLY')
    assert.equal(result.physicalRooms, 41)
    assert.equal(fake.context.closed, true)
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_GUEST_NAME|PRIVATE_PHONE/u)
  } finally {
    assert.ok(resolve(dir).startsWith(resolve(tmpdir())))
    await rm(dir, { recursive: true, force: true })
  }
})

test('browser probe pauses at each unverified login or store step', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zhuzhe-shadow-'))
  try {
    for (const [pageUrl, state] of [
      ['https://x.zhuzher.com/#/login', 'LOGIN_REQUIRED'],
      ['https://x.zhuzher.com/#/sysnav', 'PMS_SELECTION_REQUIRED'],
      ['https://pmsplus.zhuzher.com/hotelShift', 'SHIFT_SELECTION_REQUIRED'],
    ]) {
      const fake = fakeBrowser({ pageUrl })
      const result = await probeZhuzhe016FutureRoomstate({
        hotel, vendorHotelCode, reportDate, profileRoot: dir, chromium: fake.chromium,
      })
      assert.deepEqual(result, { state })
      assert.equal(fake.context.closed, true)
    }
  } finally {
    assert.ok(resolve(dir).startsWith(resolve(tmpdir())))
    await rm(dir, { recursive: true, force: true })
  }
})
