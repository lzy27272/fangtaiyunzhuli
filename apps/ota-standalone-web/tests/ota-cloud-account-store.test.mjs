import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createOtaCloudAccountStore } from '../../../tools/uat/ota-cloud-account-store.mjs'

const tenantId = '10000000-0000-4000-8000-000000000001'
const otherTenantId = '10000000-0000-4000-8000-000000000002'
const hotels = [
  { tenantId, hotelId: '20000000-0000-4000-8000-000000000001', collectionEnabled: true, lifecycleStatus: 'PILOT' },
  { tenantId, hotelId: '20000000-0000-4000-8000-000000000002', collectionEnabled: true, lifecycleStatus: 'PILOT' },
  { tenantId: otherTenantId, hotelId: '20000000-0000-4000-8000-000000000003', collectionEnabled: true,
    lifecycleStatus: 'PILOT' },
  { tenantId, hotelId: '20000000-0000-4000-8000-000000000004', collectionEnabled: false, lifecycleStatus: 'PILOT' },
]
const scope = (index, platformCode = 'MEITUAN') => ({ tenantId: hotels[index].tenantId,
  hotelId: hotels[index].hotelId, platformCode })
const fixture = async () => {
  const root = await mkdtemp(join(tmpdir(), 'ota-cloud-account-'))
  const path = join(root, 'private', 'accounts.json'), secretKey = randomBytes(32).toString('base64url')
  const create = () => createOtaCloudAccountStore({ path, secretKey, hotels,
    now: () => '2026-12-10T03:00:00.000Z' })
  return { path, create, cleanup: () => rm(root, { recursive: true, force: true }) }
}

test('four platform credentials are encrypted by tenant, hotel and platform; public views never contain account values', async () => {
  const f = await fixture()
  try {
    const store = f.create()
    const first = store.upsert({ ...scope(0), username: 'synthetic-user', password: 'example-synthetic-password', expectedRowVersion: 0 })
    assert.deepEqual(first, { platformCode: 'MEITUAN', enabled: true, credentialsConfigured: true,
      updatedAt: '2026-12-10T03:00:00.000Z', rowVersion: 1 })
    assert.deepEqual(store.availablePlatforms(hotels[0]), ['MEITUAN'])
    assert.deepEqual(store.credentialsFor(scope(0)), { username: 'synthetic-user', password: 'example-synthetic-password' })
    const raw = await readFile(f.path, 'utf8')
    assert.doesNotMatch(raw, /synthetic-user|example-synthetic-password/)
    if (process.platform !== 'win32') assert.equal((await stat(f.path)).mode & 0o077, 0)
    assert.deepEqual(f.create().listForHotel(hotels[0]), [first])
    assert.deepEqual(f.create().credentialsFor(scope(0)), { username: 'synthetic-user', password: 'example-synthetic-password' })
    await assert.rejects(async () => store.upsert({ ...scope(0), tenantId: otherTenantId,
      username: 'forged', password: 'example-forged-password', expectedRowVersion: 1 }), /HOTEL_INACTIVE/)
    assert.throws(() => store.upsert({ ...scope(0), username: 'x', password: 'example-y', expectedRowVersion: 0 }), /VERSION_CONFLICT/)
    const disabled = store.disable({ ...scope(0), expectedRowVersion: 1 })
    assert.deepEqual(disabled, { ...first, enabled: false, updatedAt: first.updatedAt, rowVersion: 2 })
    assert.deepEqual(store.availablePlatforms(hotels[0]), [])
    assert.equal(store.credentialsFor(scope(0)), null)
    assert.equal(store.listForHotel(hotels[0])[0].credentialsConfigured, true)
  } finally { await f.cleanup() }
})

test('bulk import validates every row, rejects duplicate pairs, and rolls back the entire batch on error', async () => {
  const f = await fixture()
  try {
    const store = f.create()
    const batch = [
      { ...scope(0, 'CTRIP'), username: 'ctrip-user', password: 'example-ctrip-password', expectedRowVersion: 0 },
      { ...scope(1, 'DOUYIN'), username: 'douyin-user', password: 'example-douyin-password', expectedRowVersion: 0 },
    ]
    assert.deepEqual(store.importAccounts(batch, { dryRun: true }), { total: 2, created: 2, updated: 0, dryRun: true })
    assert.deepEqual(store.listForHotel(hotels[0]), [])
    assert.throws(() => store.importAccounts([batch[0], { ...batch[0] }]), /DUPLICATE/)
    assert.throws(() => store.importAccounts([batch[0], { ...batch[1], hotelId: hotels[3].hotelId }]), /HOTEL_INACTIVE/)
    assert.deepEqual(store.listForHotel(hotels[0]), [])
    assert.deepEqual(store.importAccounts(batch), { total: 2, created: 2, updated: 0, dryRun: false })
    assert.equal(f.create().listForHotel(hotels[1])[0].platformCode, 'DOUYIN')
    assert.throws(() => store.importAccounts([{ ...batch[0], expectedRowVersion: 1, password: 'example-new-value' },
      { ...batch[1], expectedRowVersion: 0 }]), /VERSION_CONFLICT/)
    assert.deepEqual(store.credentialsFor(scope(0, 'CTRIP')), { username: 'ctrip-user', password: 'example-ctrip-password' })
    assert.doesNotMatch(await readFile(f.path, 'utf8'), /ctrip-user|douyin-user|example-new-value/)
  } finally { await f.cleanup() }
})

test('bad credentials and unknown platforms cannot enter or leave the account store', async () => {
  const f = await fixture()
  try {
    const store = f.create()
    assert.throws(() => store.upsert({ ...scope(0, 'OTHER'), expectedRowVersion: 0 }), /ACCOUNT_INVALID/)
    assert.throws(() => store.upsert({ ...scope(0), username: 'only-user', expectedRowVersion: 0 }), /ACCOUNT_INVALID/)
    assert.throws(() => store.upsert({ ...scope(0), username: 'user', password: 'example-secret\nline', expectedRowVersion: 0 }), /ACCOUNT_INVALID/)
    assert.throws(() => store.upsert({ ...scope(0), username: 'user', password: 'example-secret', expectedRowVersion: 0,
      actorId: 'forged' }), /ACCOUNT_INVALID/)
    assert.deepEqual(store.listForHotel(hotels[0]), [])
  } finally { await f.cleanup() }
})
