import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016',
  pmsSystemCode: 'OTHER',
  pmsSystemName: '住哲（旅智云）',
}
const vendorHotelCode = '8061028'
const roomTypeKey = code => createHash('sha256').update(`${vendorHotelCode}:${code}`).digest('hex')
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
      { type: 'roomAvailCount', items: [{ date: reportDate, value: '1', guestName: 'PRIVATE_GUEST_NAME' }] },
      { type: 'orderCount', items: [{ date: reportDate, value: '1' }] },
    ],
  }, {
    roomTypeCode: 'TAO',
    roomTypeName: '套房',
    roomCount: 12,
    items: [
      { type: 'roomAvailCount', items: [{ date: reportDate, value: '0', guestPhone: 'PRIVATE_PHONE' }] },
      { type: 'orderCount', items: [{ date: reportDate, value: '1' }] },
    ],
  }, {
    roomTypeCode: null,
    roomTypeName: '合计',
    roomCount: 41,
    items: [
      { type: 'roomAvailCount', items: [{ date: reportDate, value: '1' }] },
      { type: 'orderCount', items: [{ date: reportDate, value: '2' }] },
    ],
  }],
}

test('016 pilot is scoped to the actual tenant, hotel, and existing cloud browser profile', () => {
  assert.doesNotThrow(() => assertZhuzhe016Pilot(hotel, vendorHotelCode))
  assert.equal(zhuzhe016ProfilePath({ hotel, vendorHotelCode }), '/var/lib/sifangguan-ota/zhuzhe-016-browser')
  assert.throws(() => assertZhuzhe016Pilot({ ...hotel, hotelId: 'other-hotel' }, vendorHotelCode), /ZHUZHE_HOTEL_SCOPE_MISMATCH/u)
  assert.throws(() => assertZhuzhe016Pilot(hotel, '9999999'), /ZHUZHE_HOTEL_SCOPE_MISMATCH/u)
  assert.throws(() => assertZhuzhe016Pilot({ ...hotel, tenantId: 'other-tenant' }, vendorHotelCode), /ZHUZHE_HOTEL_SCOPE_MISMATCH/u)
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
      { roomTypeKey: roomTypeKey('DA'), physicalRooms: 29, sellableRooms: 1, occupiedRooms: 1 },
      { roomTypeKey: roomTypeKey('TAO'), physicalRooms: 12, sellableRooms: 0, occupiedRooms: 1 },
    ],
    state: 'SHADOW_ROOMSTATE_ONLY',
  })
  assert.doesNotMatch(JSON.stringify(summary), /PRIVATE_GUEST_NAME|PRIVATE_PHONE|roomTypeName/u)
  assert.throws(() => summarizeZhuzheFutureRoomstate({
    root, requestBody: { ...requestBody, hotelCode: 'wrong-hotel' }, hotel, vendorHotelCode, reportDate,
  }), /ZHUZHE_FUTURE_ROOMSTATE_INVALID/u)
  assert.throws(() => summarizeZhuzheFutureRoomstate({
    root, requestBody: { ...requestBody, roomTypeCodes: ['DA'] }, hotel, vendorHotelCode, reportDate,
  }), /ZHUZHE_FUTURE_ROOMSTATE_INVALID/u)
  assert.throws(() => summarizeZhuzheFutureRoomstate({
    root: { ...root, data: [{ ...root.data[0], roomCount: -1 }, ...root.data.slice(1)] }, requestBody, hotel, vendorHotelCode, reportDate,
  }), /ZHUZHE_FUTURE_ROOMSTATE_INVALID/u)
  assert.throws(() => summarizeZhuzheFutureRoomstate({
    root: { ...root, data: [{ ...root.data[0], items: root.data[0].items.slice(1) }, ...root.data.slice(1)] },
    requestBody, hotel, vendorHotelCode, reportDate,
  }), /ZHUZHE_FUTURE_ROOMSTATE_INVALID/u)
  assert.throws(() => summarizeZhuzheFutureRoomstate({
    root: { ...root, data: [...root.data.slice(0, -1), { ...root.data.at(-1), roomCount: 42 }] },
    requestBody, hotel, vendorHotelCode, reportDate,
  }), /ZHUZHE_FUTURE_ROOMSTATE_INVALID/u)
  assert.throws(() => summarizeZhuzheFutureRoomstate({
    root: { ...root, data: [...root.data.slice(0, -1), { ...root.data.at(-1), items: [
      { type: 'roomAvailCount', items: [{ date: reportDate, value: '2' }] },
      root.data.at(-1).items[1],
    ] }] }, requestBody, hotel, vendorHotelCode, reportDate,
  }), /ZHUZHE_FUTURE_ROOMSTATE_INVALID/u)
  assert.throws(() => summarizeZhuzheFutureRoomstate({
    root: { ...root, data: [{ ...root.data[0], items: [
      { type: 'roomAvailCount', items: [{ date: reportDate, value: '01' }] },
      root.data[0].items[1],
    ] }, ...root.data.slice(1)] },
    requestBody, hotel, vendorHotelCode, reportDate,
  }), /ZHUZHE_FUTURE_ROOMSTATE_INVALID/u)
  const unicodeRoot = structuredClone(root)
  unicodeRoot.data[0].roomTypeCode = '房型/豪华'
  const unicodeSummary = summarizeZhuzheFutureRoomstate({
    root: unicodeRoot, requestBody, hotel, vendorHotelCode, reportDate,
  })
  assert.equal(unicodeSummary.roomTypes[0].roomTypeKey, roomTypeKey('房型/豪华'))
  assert.doesNotMatch(JSON.stringify(unicodeSummary), /房型\/豪华/u)
})

const fakeBrowser = ({
  entryUrl = 'https://pmsplus.zhuzher.com/hotelShift',
  hotelVisible = true,
  shiftPromptVisible = true,
  shiftVisible = true,
  modalHotelMatches = true,
  responseUrl,
  responseBody = requestBody,
  result = root,
}) => {
  const context = new EventEmitter()
  context.closed = false
  let pageUrl = entryUrl
  let promptVisible = shiftPromptVisible
  let selectedShift = null
  const shiftPrompt = {
    isVisible: async () => promptVisible,
    waitFor: async () => { promptVisible = true },
  }
  const hotelMatch = {
    first: () => hotelMatch,
    isVisible: async () => hotelVisible,
    click: async () => { promptVisible = true },
  }
  const modal = {
    boundingBox: async () => ({ width: 600, height: 300 }),
    getByText: text => ({ first: () => ({
      isVisible: async () => text === vendorHotelCode ? modalHotelMatches : shiftVisible,
      click: async () => {
        selectedShift = text
        pageUrl = 'https://pmsplus.zhuzher.com/roomstate/timely'
      },
    }) }),
  }
  const page = {
    url: () => pageUrl,
    goto: async url => {
      if (url.endsWith('/hotelShift')) pageUrl = entryUrl
      else if (url.endsWith('/roomstate/forward')) pageUrl = url
      if (responseUrl && url.endsWith('/roomstate/forward')) queueMicrotask(() => context.emit('response', {
        url: () => responseUrl,
        status: () => 200,
        request: () => ({ method: () => 'POST', postDataJSON: () => responseBody }),
        body: async () => Buffer.from(JSON.stringify(result)),
      }))
    },
    waitForTimeout: async () => {},
    waitForURL: async predicate => {
      if (!predicate(new URL(pageUrl))) throw new Error('WRONG_URL')
    },
    getByText: text => text === '请选择班次' ? shiftPrompt : hotelMatch,
    locator: () => ({ filter: () => ({ filter: () => ({ last: () => modal }) }) }),
  }
  context.pages = () => [page]
  context.close = async () => { context.closed = true }
  const browser = {
    launchPersistentContext: async (path, options) => {
      context.profilePath = path
      context.options = options
      return context
    },
  }
  return { chromium: browser, context, selectedShift: () => selectedShift }
}

test('browser probe captures only the exact read endpoint and never publishes a snapshot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zhuzhe-shadow-'))
  try {
    const fake = fakeBrowser({
      responseUrl: 'https://bapi.zktsoft.com/pms-gateway/roomState/diagram/queryLaterRoomStateDetail',
    })
    const result = await probeZhuzhe016FutureRoomstate({
      hotel, vendorHotelCode, reportDate, profilePath: dir, chromium: fake.chromium,
      display: ':92', now: new Date('2026-11-21T06:00:00Z'),
    })
    assert.equal(result.state, 'SHADOW_ROOMSTATE_ONLY')
    assert.equal(result.physicalRooms, 41)
    assert.equal(fake.context.closed, true)
    assert.equal(fake.context.profilePath, dir)
    assert.equal(fake.context.options.headless, false)
    assert.equal(fake.context.options.env.DISPLAY, ':92')
    assert.equal(fake.selectedShift(), '早班')
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_GUEST_NAME|PRIVATE_PHONE/u)
  } finally {
    assert.ok(resolve(dir).startsWith(resolve(tmpdir())))
    await rm(dir, { recursive: true, force: true })
  }
})

test('browser probe pauses at login or missing hotel and never selects another store', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zhuzhe-shadow-'))
  try {
    for (const [config, state] of [
      [{ entryUrl: 'https://x.zhuzher.com/#/login' }, 'LOGIN_REQUIRED'],
      [{ entryUrl: 'https://x.zhuzher.com/#/sysnav' }, 'PMS_SELECTION_REQUIRED'],
      [{ hotelVisible: false, shiftPromptVisible: false }, 'HOTEL_SCOPE_UNVERIFIED'],
      [{ shiftVisible: false }, 'SHIFT_SELECTION_REQUIRED'],
    ]) {
      const fake = fakeBrowser(config)
      const result = await probeZhuzhe016FutureRoomstate({
        hotel, vendorHotelCode, reportDate, profilePath: dir, chromium: fake.chromium,
        display: ':92', now: new Date('2026-11-21T06:00:00Z'),
      })
      assert.deepEqual(result, { state })
      assert.equal(fake.context.closed, true)
      assert.equal(fake.selectedShift(), null)
    }
  } finally {
    assert.ok(resolve(dir).startsWith(resolve(tmpdir())))
    await rm(dir, { recursive: true, force: true })
  }
})
