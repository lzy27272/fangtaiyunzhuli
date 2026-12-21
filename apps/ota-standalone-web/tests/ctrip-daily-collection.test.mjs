import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLOUD_SOURCE_ACTOR_ID, CLOUD_PILOTS, validateCloudEnvelope } from '../../../tools/uat/ota-cloud-browser-policy.mjs'
import { createCloudBrowserManager } from '../../../tools/uat/ota-cloud-browser.mjs'
import { createCircleSchedule, latestCircleDay } from '../../../tools/uat/ota-ctrip-competition.mjs'

const { tenantId, hotelId, platformCode, propertyName } = CLOUD_PILOTS.find(p => p.platformCode === 'CTRIP')
const scope = { tenantId, hotelId, platformCode }
const businessDate = '2026-12-31'
const dayStart = Date.parse('2027-01-01T08:00:00+08:00')
const actorId = '95000000-0000-4000-8000-000000000011'
const request = { ...scope, action: 'circle-collect', actorId: CLOUD_SOURCE_ACTOR_ID, businessDate }
const view = { ...scope, action: 'circle-view', actorId, businessDate }
const records = [{ hotelId: 123, hotelName: '我的酒店', amount: 77, amountRank: 2, totalDetailNum: 11, qunarDetailVisitors: 4, extra:'unapproved' },
  { hotelId: 234, hotelName: '同行', amount: 99, amountRank: 1 }]

test('all enabled Ctrip stores at 08:00 Beijing, no duplicate work, delayed day, busy and new hotel isolated', async () => {
  let clock = dayStart - 1, paused = false
  assert.equal(latestCircleDay(clock), '2026-12-30')
  assert.equal(latestCircleDay(dayStart), businessDate)
  const targets = [], calls = []
  function add(n, extra = {}) {
    const code = String(n).padStart(3, '0')
    targets.push({ hotel: { hotelCode: code, collectionEnabled: true, lifecycleStatus: 'ACTIVE', ...extra },
      scope: { ...scope, hotelId: hotelId.slice(0, -3) + code, store: { code, name: 'test' } } })
  }
  add(3); add(9); add(24); add(45, { collectionEnabled: false }); add(52, { deletedAt: '2026' })
  targets.push({ hotel: targets[0].hotel, scope: null })
  const tick = createCircleSchedule({ targets: () => targets, now: () => clock, paused: () => paused,
    request: async body => {
      const code = validateCloudEnvelope(body).store.code
      assert.equal(body.action, 'circle-collect')
      assert.equal(body.actorId, CLOUD_SOURCE_ACTOR_ID)
      calls.push([code,body.businessDate])
      if (clock === dayStart && code === '003') throw new Error('OTA_CLOUD_BUSY')
      if (clock === dayStart && code === '009') return { status: 'NOT_READY' }
      return { status: 'SUCCESS' }
    } })
  await tick(); assert.deepEqual(calls, [])
  clock = dayStart; await Promise.all([tick(),tick()]); await tick()
  assert.deepEqual(calls, ['003','009','024'].map(c => [c, businessDate]))
  clock += 60000; await tick(); assert.equal(calls.at(-1)[0], '003')
  add(87); paused = true; clock += 540000; await tick(); assert.equal(calls.length, 4)
  paused = false; await tick(); assert.deepEqual(calls.slice(4).map(c => c[0]), ['009','087'])
  clock += 86400000; await tick(); assert.deepEqual(calls.slice(-4).map(c => c[1]), Array(4).fill('2027-01-01'))
})

test('daily collection cannot be issued by interactive clients or for any other platform', () => {
  for (const change of [{ actorId }, { platformCode:'MEITUAN' }, { businessDate: '2026-02-31' },
    { sessionId: actorId }, { url: 'arbitrary' }]) {
    assert.throws(() => validateCloudEnvelope({ ...request, ...change }), /OTA_CLOUD/)
  }
  assert.equal(validateCloudEnvelope(view).action, 'circle-view')
})

function fixture(t, overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), 'circle-daily-'))
  let reads = 0
  const binding = { state:'READY', hotelId:'123', propertyName }
  const opts = { root, automaticCollection:true, now: () => dayStart,
    launch: async () => ({ page: {}, context:{ async close() {}, on() {} } }),
    inspect: async () => binding,
    readCircle: async ({ assertScope }) => {
      reads++
      await assertScope()
      return { hotelId:'123', businessDate, rows: records }
    }, ...overrides }
  const manager = createCloudBrowserManager(opts)
  t.after(async () => { await manager.closeAll(); rmSync(root, { recursive:true, force:true }) })
  const send = (action, args) => manager.execute({ ...scope, actorId, action, ...args })
  return { opts, root, manager, send, reads: () => reads, bind: async () => {
    const { sessionId } = await send('open')
    await send('inspect', { sessionId })
    await send('close', { sessionId })
  } }
}

test('uses the bound hotel, never touches interactive windows, persists verified rows once across restart', async t => {
  const f = fixture(t)
  const call = body => f.manager.execute(body)
  assert.equal((await call(request)).status, 'UNBOUND')
  await f.bind()
  const { sessionId } = await f.send('open')
  await assert.rejects(call(request), /IN_USE/)
  await f.send('close', { sessionId })
  assert.equal((await call(view)).status, 'PENDING')
  await assert.rejects(call({ ...request, businessDate:'2026-12-30' }), /DATE_MISMATCH/)
  assert.equal((await call(request)).count, 2)
  const saved = await call(view)
  assert.equal(saved.status, 'SUCCESS')
  assert.equal(saved.hotelId, '123')
  assert.equal(saved.rows[0].amount, 77)
  assert.equal((await call({ ...view, businessDate:'2026-12-30' })).rows.length, 0)
  assert.equal((await call({ ...view, tenantId: actorId, store:{ code:'003', name:'其他' } })).status, 'UNBOUND')
  const dir = join(f.root, 'ctrip-circle')
  const [file] = readdirSync(dir)
  assert.ok(!readFileSync(join(dir,file),'utf8').includes('unapproved'))
  const restart = createCloudBrowserManager(f.opts)
  assert.equal((await restart.execute(request)).status,'SUCCESS')
  assert.deepEqual(await restart.execute(view), saved)
  await restart.closeAll()
  assert.equal(f.reads(),1)
})
test('late Qunar data upgrades an intact Ctrip report once, never replaces it with an error', async t => {
  let count = 0
  const f = fixture(t, { readCircle: async () => {
    count++
    if (count === 2) throw new Error('CTRIP_DATA_NOT_READY')
    const rows = count === 1 ? records.map(row => ({...row, qunarDetailVisitors: 0})) : records
    return { hotelId:'123', businessDate, rows }
  } })
  await f.bind()
  const send = () => f.manager.execute(request)
  assert.equal((await send()).status,'QUNAR_PENDING')
  assert.equal((await send()).status,'QUNAR_PENDING')
  const prior = await f.manager.execute(view)
  assert.equal(prior.status,'SUCCESS')
  assert.equal(prior.rows[0].totalDetailNum,11)
  assert.equal((await send()).status,'SUCCESS')
  assert.equal((await f.manager.execute(view)).rows[0].qunarDetailVisitors,4)
  assert.equal((await send()).status,'SUCCESS')
  assert.equal(count,3)
})

test('wrong day, expired session and stale data stay empty until the verified read', async t => {
  let failure
  const f = fixture(t, { readCircle: async () => { throw new Error(failure) } })
  await f.bind()
  for (const [code,status] of [['CTRIP_DATA_NOT_READY','NOT_READY'],['CTRIP_DATA_LOGIN_REQUIRED','NEEDS_LOGIN'],
    ['CTRIP_DATA_DATE_MISMATCH','NOT_READY'],['CTRIP_DATA_SCOPE_MISMATCH','FAILED']]) {
    failure = code
    assert.equal((await f.manager.execute(request)).status,status)
    const v = await f.manager.execute(view)
    assert.equal(v.status,status)
    assert.equal(v.rows.length,0)
    assert.equal(v.collectedAt,null)
  }
})
