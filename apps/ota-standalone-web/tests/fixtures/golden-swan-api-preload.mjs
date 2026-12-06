import { appendFileSync } from 'node:fs'
import { registerHooks } from 'node:module'

// Use the genuine API collector and intercept only its network boundary.
const nativeFetch = globalThis.fetch
globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.hostname === '127.0.0.1') return nativeFetch(input, options)
  const gateway = url.origin === 'https://g.tianehui.cn'
  appendFileSync(process.env.GOLDEN_SWAN_TEST_NETWORK_LOG, `${JSON.stringify({ gateway, path: url.pathname, method: options?.method })}\n`)
  const body = options?.body ? JSON.parse(options.body) : null
  const scope = options?.method === 'POST' && !Array.isArray(body) ? body : Object.fromEntries(url.searchParams)
  if (!gateway || !['GET', 'POST'].includes(options.method) || options.redirect !== 'manual'
    || options.headers.ticket !== 'example-native-session'
    || options.headers.hotelCode !== 'example-hotel' || scope.hotelCode !== 'example-hotel'
    || scope.groupCode !== 'example-group') {
    throw new Error('GOLDEN_SWAN_TEST_NETWORK_BLOCKED')
  }
  const reply = data => Response.json({ code: 0, data })
  if (url.pathname.endsWith('/constant/constant-list') && options.method === 'GET') {
    return reply([{ value: '19', name: '美团' }])
  }
  if (url.pathname.endsWith('/order/reserve/list') && options.method === 'POST') return reply({ total: 3, list: [{
    hotelCode: 'example-hotel', groupCode: 'example-group', resvOrderCode: 'example-parent',
    createTime: '2026-12-01 12:00:00', preCheckinTime: '2026-12-02 14:00:00',
    preCheckoutTime: '2026-12-03 12:00:00', state: '0', checkinType: '0', roomCount: 1, orderSource: '19',
    reserveRoomList: [{ resvOrderCode: 'example-parent', resvRoomCode: 'example-child', state: '1',
      preCheckinTime: '2026-12-02 14:00:00', preCheckoutTime: '2026-12-03 12:00:00',
      priceList: [{ resvRoomCode: 'example-child', priceDate: '2026-12-02', price: 10000 }],
    }],
  }, {
    hotelCode: 'example-hotel', groupCode: 'example-group', resvOrderCode: 'example-hourly-parent',
    createTime: '2026-12-01 14:00:00', preCheckinTime: '2026-12-01 15:00:00',
    preCheckoutTime: '2026-12-01 18:00:00', state: '0', checkinType: '5', roomCount: 1, orderSource: '19',
    reserveRoomList: [{ resvOrderCode: 'example-hourly-parent', resvRoomCode: 'example-hourly-child', state: '1',
      preCheckinTime: '2026-12-01 15:00:00', preCheckoutTime: '2026-12-01 18:00:00',
      priceList: [{ resvRoomCode: 'example-hourly-child', priceDate: '2026-12-01', price: 6000 }],
    }],
  }, {
    hotelCode: 'example-hotel', groupCode: 'example-group', resvOrderCode: 'example-full-day-parent',
    createTime: '2026-12-01 14:00:00', preCheckinTime: '2026-12-01 15:00:00',
    preCheckoutTime: '2026-12-01 18:00:00', state: '2', checkinType: '0', checkinMethod: '0', resvOrderType: '1',
    roomCount: 1, inhouseDay: 1, orderSource: '19',
    reserveRoomList: [{ resvOrderCode: 'example-full-day-parent', resvRoomCode: 'example-full-day-child', state: '4',
      preCheckinTime: '2026-12-01 15:00:00', preCheckoutTime: '2026-12-01 18:00:00',
      priceList: [{ resvRoomCode: 'example-full-day-child', priceDate: '2026-12-01', price: 10000 }],
    }],
  }] })
  if (url.pathname.endsWith('/order/inhouse/table-list') && options.method === 'POST') {
    return reply(body.orderState === '1' ? { total: 1, objList: [[{
      hotelCode: 'example-hotel', groupCode: 'example-group', orderCode: 'example-inhouse',
      checkinTime: '2026-12-01 14:00:00', orderState: '1', checkoutState: '', orderSource: '19',
    }]] } : { total: 0, objList: [] })
  }
  if (url.pathname.endsWith('/home-page/room-logs') && options.method === 'POST') return reply({ total: 1, list: [{
    id: 1, orderCode: 'example-old-parent', bizType: '取消预订', createTime: '2026-12-01 13:00:00',
  }] })
  if (options.method !== 'GET') throw new Error('GOLDEN_SWAN_TEST_UNEXPECTED_POST')
  if (url.pathname.endsWith('/nightauditor/business-day')) return reply('2026-12-01')
  if (url.pathname.endsWith('/real-time-data')) return reply({
    hotelCode: 'example-hotel', groupCode: 'example-group',
    summaryRow: { allRoomCount: 10, allCanResvNum: 6, allSoldRoomCount: 4 },
    roomTypeBusinessAllMap: { expectrtroomFeeReceive: 42000, expectavgRoomFee: 10500, expectRevPAR: 4200, expectocc: 4000 },
  })
  if (url.pathname.endsWith('/data-report')) return reply({
    todayBaseData: { todayCanResvNum: 6, soldRoomCount: 4 },
    expectData: { expectRevenueFee: 455, expectavgRoomFee: 105, expectRevPAR: 42, expectOcc: 40 },
  })
  if (url.pathname.endsWith('/roomstate-calendar')) {
    if (url.searchParams.get('startDate') !== '2026-12-01' || url.searchParams.get('endDate') !== '2026-12-15') {
      throw new Error('GOLDEN_SWAN_TEST_INVALID_NATIVE_CALENDAR_RANGE')
    }
    const start = Date.parse(`${url.searchParams.get('startDate')}T00:00:00Z`)
    const dates = Array.from({ length: 15 }, (_, index) => new Date(start + 86_400_000 * index).toISOString().slice(0, 10))
    if (url.searchParams.get('isRoomTypeCount') === '0') return reply({
      list: dates.map(date => ({ date, canBookNum: 6, canResvRate: 4000 })),
    })
    const total = { roomNums: 10, date: dates, canVendibility: dates.map(() => 10), lockroomNums: dates.map(() => 0), canBookNum: dates.map(() => 6), canResvRate: dates.map(() => 4000),
      expectrtroomFeeReceive: dates.map(() => 42000), expectavgRoomFee: dates.map(() => 10500), expectRevPAR: dates.map(() => 4200) }
    return reply({ list: [{ ...total, roomTypeCode: 'example-room', roomTypeName: '示例房型' }, { ...total, roomTypeCode: '0' }] })
  }
  throw new Error('GOLDEN_SWAN_TEST_UNEXPECTED_GATEWAY_ROUTE')
}

function createBrowserBoundaryFixture() {
  const pending = new Map()
  return {
    status: ({ hotel, configSignature }) => {
      const current = pending.get(hotel.hotelId)
      return current && (!configSignature || current.configSignature === configSignature) ? current.view : null
    },
    async prepare({ hotel, credentials, portalUrl, store, configSignature }) {
      if (portalUrl !== 'https://pms.tianehui.cn/pms/' || credentials.username !== 'example-native-user'
        || !credentials.password.startsWith('example-') || !/^[0-9a-f]{64}$/u.test(configSignature)
        || store.hotelCode !== 'example-hotel' || store.groupCode !== 'example-group') {
        throw new Error('GOLDEN_SWAN_TEST_INVALID_PREPARE')
      }
      const old = pending.get(hotel.hotelId)
      if (old?.configSignature === configSignature && old.view.state === 'WAITING_FOR_CAPTCHA') return old.view
      const view = { state: 'WAITING_FOR_CAPTCHA', challengeId: crypto.randomUUID(), expiresAt: '2030-01-01T00:00:00Z',
        captchaImage: 'data:image/png;base64,iVBORw==', errorCode: null }
      pending.set(hotel.hotelId, { configSignature, store, view })
      return view
    },
    async submit({ hotel, challengeId, captcha, configSignature, onAuthenticated }) {
      const challenge = pending.get(hotel.hotelId)
      if (challenge?.configSignature !== configSignature || challenge.view.challengeId !== challengeId) {
        throw new Error('GOLDEN_SWAN_LOGIN_CHALLENGE_CHANGED')
      }
      if (challenge.view.state !== 'WAITING_FOR_CAPTCHA') return challenge.view
      if (captcha !== 'A1b2') throw new Error('GOLDEN_SWAN_CAPTCHA_INVALID')
      const session = { ...challenge.store, ticket: 'example-native-session' }
      if (onAuthenticated) await onAuthenticated(session)
      else challenge.session = session
      challenge.view = { ...challenge.view, state: 'AUTHENTICATED', captchaImage: null }
      return challenge.view
    },
    takeSession({ hotel, challengeId, configSignature }) {
      const challenge = pending.get(hotel.hotelId)
      if (challenge?.view.challengeId !== challengeId || challenge.configSignature !== configSignature) return null
      const session = challenge.session ?? null
      challenge.session = null
      return session
    },
    revokeHotel(hotel) { pending.delete(hotel.hotelId) },
  }
}

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('/tools/uat/golden-swan-login.mjs')) return nextLoad(url, context)
    return { format: 'module', shortCircuit: true,
      source: `export const createGoldenSwanLoginManager = ${createBrowserBoundaryFixture.toString()};` }
  },
})
