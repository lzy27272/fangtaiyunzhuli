import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { readZhuzheCloudCancellationEvents } from '../../../tools/uat/zhuzhe-cloud-audit.mjs'
import { isZhuzheCloudHotel } from '../../../tools/uat/zhuzhe-cloud-cookie-collector.mjs'
const api = readFileSync(new URL('../../../tools/uat/ota-standalone-review-api.mjs', import.meta.url), 'utf8')
const applySource = api.slice(api.indexOf('const applyPmsLoginUpdate ='), api.indexOf('const pmsLoginConfigFor ='))
const context = { isZhuzheCloudHotel, isZhuzhePmsPilot: () => false, pmsAuthModesFor: () => ['COOKIE'],
  normalizePmsLoginCookie: value => value, Error }
const apply = runInNewContext(applySource + ';applyPmsLoginUpdate', context)
const hotel = { pmsSystemCode: 'OTHER', pmsSystemName: '住哲云PMS' }
test('independent declaration is mandatory and clearing the Cookie preserves native store binding', () => {
  assert.throws(() => apply(hotel, null, { action: 'REPLACE', authMode: 'COOKIE', cookie: 'example-cookie', expectedNativeHotelId: '123456' }), /STORE_SCOPE_MISMATCH/)
  const bound = apply(hotel, null, { action: 'REPLACE', authMode: 'COOKIE', cookie: 'example-cookie',
    expectedNativeHotelId: '123456', confirmStoreBinding: true })
  assert.equal(bound.zhuzheCloudNativeHotelId, '123456')
  assert.throws(() => apply(hotel, bound, { action: 'KEEP', expectedNativeHotelId: '654321', confirmStoreBinding: true }), /STORE_SCOPE_MISMATCH/)
  const cleared = apply(hotel, { authMode: 'COOKIE', cookie: 'example-cookie', zhuzheCloudNativeHotelId: '123456' }, { action: 'CLEAR', authMode: 'COOKIE' })
  assert.equal(cleared.cookie, undefined)
  assert.equal(cleared.zhuzheCloudNativeHotelId, '123456')
})
test('unbound collection fails before invoking the vendor or publishing a snapshot', async () => {
  const source = api.slice(api.indexOf('const collectZhuzheCloudLiveFor ='), api.indexOf('const collectLiveFor ='))
  const collect = runInNewContext(source + ';collectZhuzheCloudLiveFor', {
    selectedHotel: () => ({ ...hotel, rowVersion: 1 }), pmsLoginSecretFor: () => ({ authMode: 'COOKIE', cookie: 'example-cookie' }),
    pmsLoginSecretsByHotel: new Map(), reportSourcesByHotel: new Map(), defaultZhuzheCloudSources: () => [],
    pmsSourcesSignature: () => 'example-signature', Error,
    fetch: () => { throw new Error('UNEXPECTED_NETWORK') },
  })
  await assert.rejects(collect('example-hotel', { publishSnapshot: true }), /STORE_BINDING_REQUIRED/)
})
test('rolling cancellation hour covers both native dates at midnight without counting failed events', async () => {
  const days = [], now = new Date('2026-12-06T16:30:00Z')
  const result = await readZhuzheCloudCancellationEvents({ cookie: 'example-session=example-cookie',
    scope: { tenantId: 'example-tenant', hotelId: 'example-hotel', vendorHotelCode: '123456' },
    secretKey: 'example-pseudonym-key', date: '2026-12-07', now, fetchImpl: async (_url, init) => {
      const date = init.body.get('systemLogSearch.startDate'), action = init.body.get('systemLogSearch.actions')
      days.push(date)
      const head = ['时间','操作员','行为','详细','IP','结果'].map(x => '<th>' + x + '</th>').join('')
      const row = date === '2026-12-06' && action === '取消订单'
        ? '<tr><td>2026-12-06 23:45:00</td><td>example-operator</td><td>取消订单</td><td>example-detail</td><td>example-ip</td><td>成功</td></tr>' : ''
      return new Response(`<input id="sdate" value="${date}"><input id="edate" value="${date}"><table class="table"><tr>${head}</tr>${row}</table>${row ? '共计1条' : '未查询到记录'}`)
    } })
  assert.deepEqual([...new Set(days)].sort(), ['2026-12-06','2026-12-07'])
  assert.equal(result.totalActions, 0)
  assert.equal(result.lastHourActions, 1)
})

