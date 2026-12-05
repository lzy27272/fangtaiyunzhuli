import assert from 'node:assert/strict'
import test from 'node:test'
import { pmsRepairNoticeContent, pmsRepairNoticeMessageKey } from '../../../tools/uat/pms-repair-alert.mjs'

const hotel = { hotelId: 'example-017', hotelCode: '017', hotelName: 'Example hotel', pmsSystemCode: 'OTHER', pmsSystemName: '金天鹅' }
const incident = { incidentId: 'example-incident', directionCode: 'PMS_SNAPSHOT_INCOMPLETE' }
const base = { hotel, incident, publicOrigin: 'https://www.sfgzt.cn' }

test('Golden Swan data gaps show verified source counts and do not request a fresh login', () => {
  const content = pmsRepairNoticeContent({ ...base, sourceSummary: [
    ...Array.from({ length: 6 }, (_, i) => ({ sourceCode: 'EXAMPLE_' + i, completeness: 'COMPLETE', errorCode: null })),
    { sourceCode: 'GOLDEN_SWAN_NATIVE_RESERVATIONS', completeness: 'PARTIAL', errorCode: 'GOLDEN_SWAN_ORDER_COUNTS_UNVERIFIED' },
  ] })
  assert.match(content, /PMS数据待核验/)
  assert.match(content, /6\/7项完整；预订单统计待核验/)
  assert.match(content, /尚未检测到登录失效/)
  assert.doesNotMatch(content, /点击修复后台，登录后/)
  assert.match(pmsRepairNoticeMessageKey(base), /GOLDEN_SWAN_GUIDANCE_V1:DATA$/)
})

test('only confirmed password-session failures request a private picture while Cookie recovery remains separate', () => {
  const auth = pmsRepairNoticeContent({ ...base, providerLastErrorCode: 'GOLDEN_SWAN_HUMAN_AUTHORIZATION_REQUIRED' })
  assert.match(auth, /已检测到本店登录授权失效/)
  assert.match(auth, /私聊验证码图片/)
  const cookie = pmsRepairNoticeContent({ ...base, providerLastErrorCode: 'GOLDEN_SWAN_COOKIE_REAUTH_REQUIRED' })
  assert.match(cookie, /更新本店Cookie授权/)
  assert.doesNotMatch(cookie, /系统会向.*私聊验证码图片/)
})
