import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mergeMeituanHourlyProof } from '../../../tools/uat/merge-meituan-hourly-proof.mjs'

const scope = {
  version: 1,
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '6a3cc0e8-7915-45dd-abe2-52aba7ae6ab9',
}
const day = '2026-11-25'
const now = Date.parse('2026-11-25T02:30:00Z')
const ledger = { ...scope, source: 'VERIFIED_MEITUAN_REPORT', days: {
  [day]: { businessDate: day, hourly: { 2: { hour: 2, netRooms: 9 } }, roomNights: { 2: { sold: 3, stayed: 4 } } },
  '2026-11-24': { businessDate: '2026-11-24', final: { paidOrders: 6 } },
} }
const proof = { ...scope, source: 'MEITUAN_OFFICIAL_ORDER_EXPORT', platformCode: 'MEITUAN', poiId: '1492755909',
  businessDate: day, observedAt: '2026-11-24T18:20:00Z', verifiedThroughHour: 2,
  basis: 'SAME_NIGHT_REALIZED_PURCHASE_HOUR_AT_EXPORT', fullScopeConfirmed: true, expectedCount: 1,
  fileSha256: 'a'.repeat(64), orderCount: 1, pendingHours: [2],
  hourly: { 1: { hour: 1, netRooms: 0, verified: true, verifiedAt: '2026-11-25T02:00:00Z' } } }

test('a scoped export replaces the covered actuals, including a newly pending hour, without changing other evidence', () => {
  const merged = mergeMeituanHourlyProof(ledger, proof, now)
  assert.equal(merged.days[day].hourly[1].netRooms, 0)
  assert.equal(merged.days[day].hourly[2], undefined)
  assert.deepEqual(merged.days[day].evidence.pendingHours, [2])
  assert.deepEqual(merged.days[day].roomNights, ledger.days[day].roomNights)
  assert.deepEqual(merged.days['2026-11-24'], ledger.days['2026-11-24'])
  assert.equal(mergeMeituanHourlyProof(merged, proof, now), merged)
  assert.throws(() => mergeMeituanHourlyProof(merged, { ...proof, observedAt: '2026-11-24T18:10:00Z' }, now), /OLDER_THAN_STORED/)
  assert.throws(() => mergeMeituanHourlyProof(ledger, { ...proof, pendingHours: [] }, now), /HOURLY_COVERAGE/)
  assert.throws(() => mergeMeituanHourlyProof(ledger, { ...proof, fullScopeConfirmed: false }, now), /COVERAGE_UNCONFIRMED/)
  assert.throws(() => mergeMeituanHourlyProof(ledger, { ...proof, poiId: '1' }, now), /SCOPE_INVALID/)
  assert.throws(() => mergeMeituanHourlyProof(ledger, { ...proof, observedAt: '2026-11-24T17:59:00Z' }, now), /TIME_INVALID/)
})

test('the private import CLI writes only aggregates and removes its temporary files after success or rejection', () => {
  const root = mkdtempSync(join(tmpdir(), 'sfg-meituan-proof-'))
  const path = join(root, 'proof.json')
  const cli = fileURLToPath(new URL('../../../tools/uat/merge-meituan-hourly-proof.mjs', import.meta.url))
  try {
    const current = join(root, 'current')
    symlinkSync(dirname(cli), current, process.platform === 'win32' ? 'junction' : 'dir')
    const run = (candidate) => spawnSync(process.execPath, [join(current, basename(cli)), path],
      { input: JSON.stringify(candidate), encoding: 'utf8' })
    writeFileSync(path, JSON.stringify(ledger))
    assert.equal(run({ ...proof, hotelId: 'another', guestName: 'synthetic' }).status, 1)
    assert.deepEqual(JSON.parse(readFileSync(path)), ledger)
    const result = run({ ...proof, guestName: 'synthetic' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /"imported":true/)
    assert.doesNotMatch(readFileSync(path, 'utf8'), /synthetic|guestName/)
    assert.deepEqual(readdirSync(root), ['current', 'proof.json'])
  } finally { rmSync(root, { recursive: true, force: true }) }
})
