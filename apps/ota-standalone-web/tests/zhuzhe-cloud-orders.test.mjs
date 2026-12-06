import assert from 'node:assert/strict'
import test from 'node:test'
import { readZhuzheCloudOrderRows, summarizeZhuzheCloudOrderRows, compareZhuzheCloudOrderRows } from '../../../tools/uat/zhuzhe-cloud-orders.mjs'
const date = '2026-12-06'
const options = { scope: { tenantId: 'example-tenant', hotelId: 'example-hotel', vendorHotelCode: '123456' },
  cookie: 'example-session=example-cookie', secretKey: 'example-pseudonym-secret', filter: 'ORDER_DATE',
  from: date, through: date, cutoffAt: new Date('2026-12-06T05:00:00Z') }
const row = (id, status = '1', group = id) => ({ gid: 'example-group-' + group, horderid: 'example-room-' + id,
  sgStatus: status, simpleChannelName: '美团', datalist: [{ id: 'orderid', value: 42 },
    { id: 'sdate', value: date + ' 13:57' }, { id: 'edate', value: '2026-12-07 11:59:00' },
    { id: 'guestName', value: 'PRIVATE_EXAMPLE_GUEST' }] })
const answer = (rows, page = 1, count = rows.length) => Response.json({ stateCode: '200',
  resultObj: { pageData: { count, currentPage: String(page), totalPage: Math.ceil(count / 20) }, tableTitle: [], tableBody: rows } })
const scan = (rows, other = {}) => readZhuzheCloudOrderRows({ ...options, fetchImpl: async () => answer(rows), ...other })
test('separates group IDs, room-order identities, minutes and unknown channel without guest data', async () => {
  const value = await scan([row(1, '1', 1), row(2, '2', 1), row(3, '6')])
  const summary = summarizeZhuzheCloudOrderRows(value)
  assert.equal(summary.totals.roomOrders, 3); assert.equal(summary.totals.groupOrders, 2)
  assert.equal(summary.byChannel.MEITUAN.canceled, 1)
  assert.notEqual(value.rows[0].key, value.rows[1].key)
  assert.doesNotMatch(JSON.stringify(value), /PRIVATE_EXAMPLE_GUEST|example-room|example-group|example-cookie/)
  assert.equal(summarizeZhuzheCloudOrderRows(await scan([])).totals.roomOrders, 0)
  await assert.rejects(scan([{ ...row(1), horderid: '' }]), /ROW_INVALID/)
})
test('requires all six pages and rejects repeated rows or changing totals', async () => {
  const all = Array.from({ length: 110 }, (_, i) => row(i + 1))
  for (const broken of [false, true]) {
    const calls = []
    const operation = readZhuzheCloudOrderRows({ ...options, from: '2026-12-01', fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body.get('queryCheckinParam'))
      assert.equal(init.method, 'POST'); assert.equal(init.redirect, 'manual')
      assert.equal(body.orderDate, '2026-12-01,2026-12-06')
      calls.push(body.currentPage)
      const rows = all.slice((body.currentPage - 1) * 20, body.currentPage * 20)
      if (broken && body.currentPage === 6) rows[0] = all[0]
      return answer(rows, body.currentPage, 110)
    } })
    if (broken) await assert.rejects(operation, /PAGINATION_DUPLICATE/)
    else { assert.equal((await operation).rows.length, 110); assert.deepEqual(calls, [1,2,3,4,5,6,1]) }
  }
})
test('snapshot changes distinguish cancellation from absence, NoShow, and check-in reversal', async () => {
  const previous = await scan([row(1), row(2), row(3)])
  const current = await scan([row(1, '6'), row(2, '8'), row(4, '9')], { cutoffAt: new Date('2026-12-06T06:00:00Z') })
  assert.equal(compareZhuzheCloudOrderRows(null, current), null)
  assert.equal(compareZhuzheCloudOrderRows(previous, { ...current, scopeSignature: 'another' }), null)
  assert.deepEqual(compareZhuzheCloudOrderRows(previous, current).totals, { additionalVisible: 1, transitionedToCanceled: 1 })
})

