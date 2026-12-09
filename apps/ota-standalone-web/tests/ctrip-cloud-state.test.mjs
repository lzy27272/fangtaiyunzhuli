import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const source = readFileSync(new URL('../src/domain/ctripCloud.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
const api = {}
runInNewContext(compiled, { exports: api })
const now = Date.parse('2026-12-09T11:00:00Z')
const view = () => ({ platformCode: 'CTRIP', status: 'SESSION_SAVED', binding: { propertyName: 'Synthetic store' },
  latest: { status: 'COMPLETE', completedAt: '2026-12-09T10:58:00Z',
    datasets: Object.fromEntries(['inventory', 'reviews', 'traffic', 'ordersByBooking', 'ordersByArrival'].map(key => [key, { status: 'COMPLETE' }])) } })

test('only the configured Ctrip hotel uses cloud status instead of the independent disabled Cookie source', () => {
  const hotel = { tenantId: '10000000-0000-4000-8000-000000000001', hotelId: '20000000-0000-4000-8000-000000000002' }
  assert.equal(api.isCtripCloudStore(hotel), true)
  assert.equal(api.isCtripCloudStore({ ...hotel, tenantId: 'another-tenant' }), false)
  assert.equal(api.isCtripCloudStore({ ...hotel, hotelId: 'another-store' }), false)
  assert.equal(api.ctripCloudState(view(), now).label, '云端采集正常')
  assert.equal(api.ctripCloudState({ ...view(), platformCode: 'MEITUAN' }, now), null)
})

test('partial, failed, expired and previous-day Ctrip results cannot appear healthy', () => {
  const partial = view(); partial.latest.datasets.ordersByBooking.status = 'PARTIAL'
  assert.equal(api.ctripCloudState(partial, now).tone, 'warning')
  assert.equal(api.ctripCloudState({ ...view(), lastAutomaticAttempt: { status: 'FAILED' } }, now).label, '云端采集待修复')
  assert.equal(api.ctripCloudState({ ...view(), status: 'LOGIN_REQUIRED' }, now).tone, 'warning')
  const stale = view(); stale.latest.completedAt = '2026-12-09T07:00:00Z'
  assert.equal(api.ctripCloudState(stale, now).label, '云端数据待更新')
  const previous = view(); previous.latest.completedAt = '2026-12-09T15:59:00Z'
  assert.equal(api.ctripCloudState(previous, Date.parse('2026-12-09T16:01:00Z')).label, '云端数据待更新')
  assert.equal(api.ctripCloudState({ ...view(), binding: null }, now).label, '云端待首次采集')
})

test('a successful manual recovery supersedes an older automatic failure, never a newer failure', () => {
  const restored = { ...view(), lastAutomaticAttempt: { status: 'FAILED', attemptedAt: '2026-12-09T10:25:00Z', finishedAt: '2026-12-09T10:26:00Z' } }
  assert.equal(api.ctripCloudState(restored, now).label, '云端采集正常')
  restored.lastAutomaticAttempt.finishedAt = '2026-12-09T10:59:00Z'
  assert.equal(api.ctripCloudState(restored, now).label, '云端采集待修复')
})
