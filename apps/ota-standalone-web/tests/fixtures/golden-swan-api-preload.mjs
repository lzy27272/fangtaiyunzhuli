import { appendFileSync } from 'node:fs'
import { registerHooks } from 'node:module'

// Use the genuine API collector and intercept only its network boundary.
const nativeFetch = globalThis.fetch
globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.hostname === '127.0.0.1') return nativeFetch(input, options)
  const gateway = url.origin === 'https://g.tianehui.cn'
  appendFileSync(process.env.GOLDEN_SWAN_TEST_NETWORK_LOG, `${JSON.stringify({ gateway, path: url.pathname, method: options?.method })}\n`)
  if (!gateway || options.method !== 'GET' || options.redirect !== 'manual'
    || options.headers.ticket !== 'example-native-session'
    || options.headers.hotelCode !== 'example-hotel' || url.searchParams.get('hotelCode') !== 'example-hotel'
    || url.searchParams.get('groupCode') !== 'example-group') {
    throw new Error('GOLDEN_SWAN_TEST_NETWORK_BLOCKED')
  }
  const reply = data => Response.json({ code: 0, data })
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
    const total = { roomNums: 10, date: dates, canBookNum: dates.map(() => 6), canResvRate: dates.map(() => 4000),
      expectrtroomFeeReceive: dates.map(() => 42000), expectavgRoomFee: dates.map(() => 10500), expectRevPAR: dates.map(() => 4200) }
    return reply({ list: [{ ...total, roomTypeCode: 'example-room', roomTypeName: '示例房型' }, { ...total, roomTypeCode: '0' }] })
  }
  throw new Error('GOLDEN_SWAN_TEST_UNEXPECTED_GATEWAY_ROUTE')
}

function createBrowserBoundaryFixture() {
  const pending = new Map()
  return {
    status: ({ hotel }) => pending.get(hotel.hotelId)?.view ?? null,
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
    async submit({ hotel, challengeId, captcha, configSignature }) {
      const challenge = pending.get(hotel.hotelId)
      if (challenge?.configSignature !== configSignature || challenge.view.challengeId !== challengeId) {
        throw new Error('GOLDEN_SWAN_LOGIN_CHALLENGE_CHANGED')
      }
      if (challenge.view.state !== 'WAITING_FOR_CAPTCHA') return challenge.view
      if (captcha !== 'A1b2') throw new Error('GOLDEN_SWAN_CAPTCHA_INVALID')
      challenge.view = { ...challenge.view, state: 'AUTHENTICATED', captchaImage: null }
      challenge.session = { ...challenge.store, ticket: 'example-native-session' }
      return challenge.view
    },
    takeSession({ hotel, challengeId, configSignature }) {
      const challenge = pending.get(hotel.hotelId)
      if (challenge?.view.challengeId !== challengeId || challenge.configSignature !== configSignature) return null
      const session = challenge.session ?? null
      challenge.session = null
      return session
    },
  }
}

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('/tools/uat/golden-swan-login.mjs')) return nextLoad(url, context)
    return { format: 'module', shortCircuit: true,
      source: `export const createGoldenSwanLoginManager = ${createBrowserBoundaryFixture.toString()};` }
  },
})
