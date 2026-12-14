import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { cloudProfileId, cloudScopesForHotel } from '../../../tools/uat/ota-cloud-browser-policy.mjs'

const apiScript = fileURLToPath(new URL('../../../tools/uat/ota-standalone-review-api.mjs', import.meta.url))
const directory = '/api/v1/ota/simulation/hotels'
const scope = hotel => '/api/v1/ota/tenants/' + hotel.tenantId + '/hotels/' + hotel.hotelId
const admin = { username: 'rename-test', password: 'example-Admin-Password-42' }
const read = (root, name) => readFile(join(root, name), 'utf8')
const launch = async root => {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise(resolve => socket.close(resolve))
  const child = spawn(process.execPath, [apiScript], {
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('OTA_'))),
      OTA_REVIEW_API_PORT: String(port), OTA_REVIEW_USERNAME: admin.username,
      OTA_REVIEW_PASSWORD: admin.password, OTA_REVIEW_ACCESS_TOKEN: randomUUID(),
      OTA_REVIEW_DATA_PATH: join(root, 'report-sources.json'),
      OTA_REVIEW_COOKIE_SECRETS_PATH: join(root, 'cookies.json'),
      OTA_REVIEW_SECRET_KEY: Buffer.alloc(32, 31).toString('base64url'),
      OTA_REVIEW_PSEUDONYM_SECRET_KEY: Buffer.alloc(32, 32).toString('base64url'),
      OTA_REVIEW_AUTO_COLLECTION_ENABLED: 'false', OTA_REVIEW_TRUSTED_DEVICE_ENABLED: 'false',
      OTA_CLOUD_ACCOUNTS_FILE: join(root, 'ota-cloud-accounts.json'),
    }, stdio: ['ignore', 'ignore', 'pipe'],
  })
  let errors = ''
  child.stderr.on('data', chunk => { errors += chunk })
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await once(child, 'exit') }
  }
  let auth
  const call = async (path, body, token = auth) => {
    const response = await fetch('http://127.0.0.1:' + port + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(body),
    })
    return { status: response.status, ...await response.json() }
  }
  try {
    for (let attempt = 0; attempt < 100 && child.exitCode === null; attempt++) {
      const ready = await fetch('http://127.0.0.1:' + port + '/health').catch(() => null)
      if (ready?.ok) {
        const session = await call('/api/v1/auth/login', admin)
        assert.equal(session.status, 200)
        auth = session.accessToken
        return { call, stop, pid: child.pid, hotels: async () => (await call(directory)).data.hotels }
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error('Hotel rename API did not start ' + errors.slice(-800))
  } catch (error) { await stop(); throw error }
}

test('admin can rename new and existing hotels without changing scope, settings or history', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'hotel-display-name-'))
  let app
  try {
    app = await launch(root)
    const { call } = app
    const initial = await app.hotels()
    const receipt = await call(directory, { hotelCode: '020', hotelDisplayName: '0027',
      timezone: 'Asia/Shanghai', pmsSystemCode: 'MEITUAN_BIEYANGHONG', reasonCode: 'CREATE_STORE_FROM_CONSOLE_WIZARD' })
    assert.equal(receipt.status, 201)
    const hotel = (await app.hotels()).find(row => row.hotelId === receipt.data.resourceId)
    const base = scope(hotel)
    const path = base + '/display-name'
    const rename = { hotelName: '  测试门店 · 贵阳店  ', expectedRowVersion: hotel.rowVersion }
    const expected = { ...hotel, hotelName: rename.hotelName.trim(), rowVersion: hotel.rowVersion + 1 }
    assert.equal((await call(path, rename, null)).status, 401)
    assert.equal((await call(scope({ ...hotel, tenantId: randomUUID() }) + '/display-name', rename)).status, 404)
    const manager = { username: 'scoped-manager', password: 'example-Manager-Password-42' }
    assert.equal((await call('/api/v1/auth/accounts', { ...manager, displayName: 'Scoped manager',
      roles: ['OTA_OPERATION_MANAGER'], hotelIds: [hotel.hotelId] })).status, 201)
    const managerToken = (await call('/api/v1/auth/login', manager)).accessToken
    assert.ok(managerToken)
    assert.equal((await call(path, rename, managerToken)).status, 403)
    assert.equal((await call(scope(initial[0]) + '/display-name', rename, managerToken)).status, 404)
    for (const hotelName of ['', '  ', '店'.repeat(81), '甲\n乙', '甲\u200b', '\u202e店', '\t甲', '\ud800', 0, null]) {
      assert.deepEqual(await call(path, { ...rename, hotelName }), { status: 400, code: 'HOTEL_NAME_INVALID' })
    }
    for (const body of [null, [], { ...rename, expectedRowVersion: '1' }, { ...rename, hotelCode: '999' }]) {
      assert.deepEqual(await call(path, body), { status: 400, code: 'HOTEL_NAME_INVALID' })
    }
    assert.deepEqual(await call(path, { ...rename, hotelName: hotel.hotelName }), { status: 200, data: hotel })
    const account = await call(base + '/ota-cloud-accounts', { action: 'upsert', platformCode: 'MEITUAN',
      username: 'synthetic-user', password: 'example-Account-Password-42', expectedRowVersion: 0 })
    assert.equal(account.status, 200)
    const currentSources = await call(base + '/report-sources')
    const history = JSON.stringify({ [hotel.hotelId]: [{
      hotelId: hotel.hotelId, hotelName: hotel.hotelName, observedAt: '2026-12-14T12:56:00Z',
      collectionRunId: 'historical', completeness: 'COMPLETE',
    }] })
    await writeFile(join(root, 'live-report-snapshots.json'), history)
    const profile = row => cloudProfileId(cloudScopesForHotel({ ...row, availablePlatforms: ['MEITUAN'] })[0])
    const changes = await Promise.all([call(path, rename), call(path, rename)])
    assert.deepEqual(changes.find(result => result.status === 200), { status: 200, data: expected })
    assert.deepEqual(changes.find(result => result.status === 409), { status: 409, code: 'HOTEL_NAME_VERSION_CONFLICT' })
    assert.deepEqual(await app.hotels(), [...initial, expected])
    assert.equal((await call(base + '/monitor')).data.hotelName, expected.hotelName)
    assert.equal((await call(base + '/configuration')).data.hotel.displayName, expected.hotelName)
    assert.equal(await read(root, 'live-report-snapshots.json'), history)
    assert.equal(profile(hotel), profile(expected))
    assert.deepEqual(await call(base + '/report-sources'), currentSources)
    assert.deepEqual((await call(base + '/ota-cloud-accounts')).data, [account.data])
    const audit = (await read(root, 'security-audit.jsonl')).trim().split('\n').map(JSON.parse)
      .filter(row => row.action === 'HOTEL_NAME_CHANGED')
    assert.equal(audit.length, 1)
    assert.ok(audit[0].actorAccountId && audit[0].occurredAt && audit[0].outcome === 'SUCCEEDED')
    assert.equal(audit[0].hotelId, hotel.hotelId)
    assert.deepEqual(audit[0].hotelNameChange, { previousName: hotel.hotelName,
      hotelName: expected.hotelName, resultingRowVersion: expected.rowVersion })
    const original = initial[0]
    const updated = { ...original, hotelName: '甲'.repeat(80), rowVersion: original.rowVersion + 1 }
    assert.deepEqual(await call(scope(original) + '/display-name', { hotelName: updated.hotelName,
      expectedRowVersion: original.rowVersion }), { status: 200, data: updated })
    await app.stop()
    app = await launch(root)
    assert.deepEqual(await app.hotels(), [updated, ...initial.slice(1), expected])
    assert.equal(await read(root, 'live-report-snapshots.json'), history)
    assert.deepEqual((await app.call(base + '/ota-cloud-accounts')).data, [account.data])
    assert.deepEqual(await app.call(base + '/report-sources'), currentSources)
    await mkdir(join(root, 'simulation-hotels.json.' + app.pid + '.tmp'))
    assert.deepEqual(await app.call(path, { hotelName: '失败', expectedRowVersion: expected.rowVersion }),
      { status: 503, code: 'HOTEL_NAME_PERSIST_FAILED' })
    assert.deepEqual((await app.call(base + '/pms-system')).data, expected)
    assert.deepEqual(JSON.parse(await read(root, 'simulation-hotels.json')).find(row => row.hotelId === hotel.hotelId), expected)
  } finally { await app?.stop(); await rm(root, { force: true, recursive: true }) }
})

test('a Yilian login keeps its original company selector across renames and restarts', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'hotel-yilian-name-'))
  let app
  try {
    const active = { tenantId: randomUUID(), tenantCode: '001', tenantName: 'Test',
      hotelId: randomUUID(), hotelCode: '005', hotelName: '平台已授权公司名', rowVersion: 3,
      pmsSystemCode: 'YILIAN_CLOUD', timezone: 'Asia/Shanghai', collectionEnabled: true }
    await writeFile(join(root, 'simulation-hotels.json'), JSON.stringify([active]))
    for (const [index, hotelName] of ['内部店名', '内部新店名'].entries()) {
      app = await launch(root)
      const result = await app.call(scope(active) + '/display-name', { hotelName, expectedRowVersion: active.rowVersion + index })
      assert.equal(result.status, 200)
      assert.equal(result.data.hotelName, hotelName)
      assert.ok(!Object.hasOwn(result.data, 'yilianSelectionName'))
      assert.deepEqual((await app.call(scope(active) + '/pms-system')).data, result.data)
      assert.deepEqual(await app.hotels(), [result.data])
      assert.equal(JSON.parse(await read(root, 'simulation-hotels.json'))[0].yilianSelectionName, active.hotelName)
      await app.stop()
    }
  } finally { await app?.stop(); await rm(root, { force: true, recursive: true }) }
})
