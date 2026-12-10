import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const script = join(repo, 'tools/uat/ota-cloud-account-import.mjs')
const testKey = Buffer.alloc(32, 27).toString('base64url')
const tenantId = '10000000-0000-4000-8000-000000000001'
const otherTenantId = '10000000-0000-4000-8000-000000000002'
const hotels = [
  { tenantId, hotelId: '20000000-0000-4000-8000-000000000001', collectionEnabled: true, lifecycleStatus: 'PILOT' },
  { tenantId: otherTenantId, hotelId: '20000000-0000-4000-8000-000000000002', collectionEnabled: true,
    lifecycleStatus: 'PILOT' },
  { tenantId, hotelId: '20000000-0000-4000-8000-000000000003', collectionEnabled: false, lifecycleStatus: 'PILOT' },
]

const run = async ({ root, values, args = [] }) => {
  const child = spawn(process.execPath, [script, ...args], { cwd: repo,
    env: { ...process.env, OTA_REVIEW_DATA_PATH: join(root, 'report-sources.json'),
      OTA_CLOUD_ACCOUNTS_FILE: join(root, 'accounts.json'),
      OTA_REVIEW_SECRET_KEY: testKey },
    stdio: ['pipe', 'pipe', 'pipe'] })
  const stdout = [], stderr = []
  child.stdout.on('data', chunk => stdout.push(chunk))
  child.stderr.on('data', chunk => stderr.push(chunk))
  child.stdin.end(typeof values === 'string' ? values : JSON.stringify(values))
  const [exitCode] = await once(child, 'exit')
  return { exitCode, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8') }
}

test('stdin account import is dry-run capable, encrypts all rows and emits counts without credentials', { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'ota-cloud-account-import-'))
  try {
    await writeFile(join(root, 'simulation-hotels.json'), JSON.stringify(hotels))
    const records = [
      { tenantId, hotelId: hotels[0].hotelId, platformCode: 'CTRIP', username: 'private-user-1',
        password: 'example-private-password-1', expectedRowVersion: 0 },
      { tenantId: otherTenantId, hotelId: hotels[1].hotelId, platformCode: 'MEITUAN', username: 'private-user-2',
        password: 'example-private-password-2', expectedRowVersion: 0 },
    ]
    const dry = await run({ root, values: records, args: ['--dry-run'] })
    assert.equal(dry.exitCode, 0)
    assert.deepEqual(JSON.parse(dry.stdout), { total: 2, created: 2, updated: 0, dryRun: true })
    assert.equal(dry.stderr, '')
    await assert.rejects(stat(join(root, 'accounts.json')), { code: 'ENOENT' })

    const actual = await run({ root, values: records })
    assert.equal(actual.exitCode, 0)
    assert.deepEqual(JSON.parse(actual.stdout), { total: 2, created: 2, updated: 0, dryRun: false })
    assert.equal(actual.stderr, '')
    const onDisk = await readFile(join(root, 'accounts.json'), 'utf8')
    assert.equal(JSON.parse(onDisk).accounts.length, 2)
    assert.doesNotMatch(onDisk + actual.stdout + actual.stderr, /private-user|example-private-password/)
    if (process.platform !== 'win32') assert.equal((await stat(join(root, 'accounts.json'))).mode & 0o077, 0)
    const directory = await readdir(root)
    assert.deepEqual(directory.sort(), ['accounts.json', 'simulation-hotels.json'])
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('invalid or duplicate rows leave the encrypted store byte-for-byte unchanged', { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'ota-cloud-account-import-'))
  try {
    await writeFile(join(root, 'simulation-hotels.json'), JSON.stringify(hotels))
    const good = { tenantId, hotelId: hotels[0].hotelId, platformCode: 'CTRIP',
      username: 'secret-user', password: 'example-secret-password', expectedRowVersion: 0 }
    assert.equal((await run({ root, values: [good] })).exitCode, 0)
    const before = await readFile(join(root, 'accounts.json'), 'utf8')
    const bad = await run({ root, values: [{ ...good, expectedRowVersion: 1, password: 'example-new-password' },
      { ...good, hotelId: hotels[2].hotelId, platformCode: 'DOUYIN' }] })
    assert.equal(bad.exitCode, 1)
    assert.deepEqual(JSON.parse(bad.stdout), { code: 'OTA_CLOUD_ACCOUNT_HOTEL_INACTIVE' })
    assert.doesNotMatch(bad.stdout + bad.stderr, /secret-user|example-secret-password|example-new-password/)
    assert.equal(await readFile(join(root, 'accounts.json'), 'utf8'), before)

    const duplicate = await run({ root, values: [{ ...good, expectedRowVersion: 1 }, { ...good, expectedRowVersion: 1 }] })
    assert.equal(duplicate.exitCode, 1)
    assert.deepEqual(JSON.parse(duplicate.stdout), { code: 'OTA_CLOUD_ACCOUNT_DUPLICATE' })
    assert.equal(await readFile(join(root, 'accounts.json'), 'utf8'), before)

    const malformed = await run({ root, values: '{"username":"do-not-print-this"' })
    assert.equal(malformed.exitCode, 1)
    assert.deepEqual(JSON.parse(malformed.stdout), { code: 'OTA_CLOUD_ACCOUNT_IMPORT_JSON_INVALID' })
    assert.doesNotMatch(malformed.stdout + malformed.stderr, /do-not-print-this/)
    assert.equal(await readFile(join(root, 'accounts.json'), 'utf8'), before)
  } finally { await rm(root, { recursive: true, force: true }) }
})
