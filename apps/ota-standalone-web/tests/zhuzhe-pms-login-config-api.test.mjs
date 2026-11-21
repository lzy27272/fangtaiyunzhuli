import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { decryptCookie, encryptCookie } from '../../../tools/uat/report-source-cookie-crypto.mjs'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const apiScript = join(repoRoot, 'tools/uat/ota-standalone-review-api.mjs')
const secretKey = Buffer.alloc(32, 31).toString('base64url')
const tenantId = '10000000-0000-4000-8000-000000000001'
const hotel016 = '20000000-0000-4000-8000-000000000016'
const hotel017 = '20000000-0000-4000-8000-000000000017'
const hotel018 = '20000000-0000-4000-8000-000000000018'
const hotel019 = '20000000-0000-4000-8000-000000000019'
const hotel = (hotelId, hotelCode, pmsSystemCode, pmsSystemName) => ({
  tenantId, hotelId, tenantCode: '001', tenantName: 'Synthetic tenant',
  hotelCode, hotelName: `Synthetic hotel ${hotelCode}`, ownershipType: 'DIRECT',
  pmsSystemCode, pmsSystemName, timezone: 'Asia/Shanghai',
  collectionEnabled: false, rowVersion: 1, lifecycleStatus: 'PILOT',
  messageEnabled: false, configuredMockConnectors: 0, simulationOnly: true,
})
const scoped = (origin, hotelId) =>
  `${origin}/api/v1/ota/tenants/${tenantId}/hotels/${hotelId}`
const secretPath = root => join(root, 'pms-login-secrets.json')
const command = (action, fields = {}) => ({
  reasonCode: 'UPDATE_PMS_LOGIN_CREDENTIALS',
  credentialUpdate: { action, ...fields },
})

async function seed(root) {
  await writeFile(join(root, 'simulation-hotels.json'), JSON.stringify([
    hotel(hotel016, '016', 'OTHER', '住哲（旅智云）'),
    hotel(hotel017, '017', 'OTHER', 'Unrelated PMS'),
    hotel(hotel018, '018', 'YILIAN_CLOUD', '易联云'),
    hotel(hotel019, '019', 'LUOPAN_CLOUD', '罗盘云'),
  ]))
  await writeFile(join(root, 'report-sources.json'), '{}')
  await writeFile(secretPath(root), JSON.stringify({
    [hotel016]: encryptCookie(JSON.stringify({
      username: 'legacy-user', password: 'example-legacy-password',
    }), secretKey, `pms-login:${hotel016}`),
  }))
}

async function start(root) {
  const socket = createServer()
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve))
  const { port } = socket.address()
  await new Promise(resolve => socket.close(resolve))
  const origin = `http://127.0.0.1:${port}`
  const env = {
    ...process.env,
    OTA_REVIEW_API_PORT: String(port),
    OTA_REVIEW_USERNAME: 'pms-admin',
    OTA_REVIEW_PASSWORD: 'example-Pms-Admin-Password-42',
    OTA_REVIEW_ACCESS_TOKEN: 'pms-admin-bootstrap-token',
    OTA_REVIEW_DATA_PATH: join(root, 'report-sources.json'),
    OTA_REVIEW_COOKIE_SECRETS_PATH: join(root, 'report-source-cookie-secrets.json'),
    OTA_REVIEW_SECRET_KEY: secretKey,
    OTA_REVIEW_PSEUDONYM_SECRET_KEY: Buffer.alloc(32, 32).toString('base64url'),
    OTA_REVIEW_AUTH_STATE_PATH: join(root, 'review-auth-state.json'),
    OTA_REVIEW_AUTH_REFRESH_STATE_PATH: join(root, 'review-auth-sessions.json'),
    OTA_REVIEW_SECURITY_AUDIT_PATH: join(root, 'security-audit.jsonl'),
    OTA_REVIEW_AUTO_COLLECTION_ENABLED: 'false',
    OTA_ANALYTICS_RETENTION_ENABLED: 'false',
    OTA_REVIEW_YILIAN_ASSISTED_REAUTH_ENABLED: 'false',
    OTA_REVIEW_LUOPAN_ASSISTED_REAUTH_ENABLED: 'false',
  }
  const child = spawn(process.execPath, [apiScript], {
    cwd: repoRoot, env, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let errors = ''
  child.stdout.resume()
  child.stderr.on('data', chunk => { errors += chunk })
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`PMS_TEST_API_EXITED:${errors}`)
    try {
      if ((await fetch(`${origin}/health`)).ok) {
        const response = await fetch(`${origin}/api/v1/auth/login`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: 'pms-admin', password: 'example-Pms-Admin-Password-42',
          }),
        })
        assert.equal(response.status, 200)
        return { child, origin, token: (await response.json()).accessToken }
      }
    } catch (error) {
      if (error instanceof assert.AssertionError) throw error
    }
    await new Promise(resolve => setTimeout(resolve, 30))
  }
  child.kill()
  throw new Error(`PMS_TEST_API_START_TIMEOUT:${errors}`)
}

async function stop(app) {
  if (!app || app.child.exitCode !== null) return
  app.child.kill()
  await once(app.child, 'exit')
}

async function call(app, hotelId, suffix, body, token = app.token) {
  const response = await fetch(`${scoped(app.origin, hotelId)}${suffix}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': randomUUID(),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: response.status, body: await response.json() }
}

test('016 Zhuzhe portal and credentials stay encrypted, scoped, and absent from responses', { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'zhuzhe-pms-login-'))
  let app
  try {
    await seed(root)
    app = await start(root)
    const legacy = await call(app, hotel016, '/pms-login-config')
    assert.equal(legacy.status, 200)
    assert.equal(legacy.body.data.configured, false)
    assert.equal(legacy.body.data.portalUrl, null)
    assert.doesNotMatch(JSON.stringify(legacy.body), /legacy-user|legacy-password/u)

    const input = command('REPLACE', {
      username: 'zhuzhe-operator', password: 'example-Zhuzhe-Secret-42',
      portalUrl: 'https://sso.zhuzher.com',
    })
    const saved = await call(app, hotel016, '/pms-login-config', input)
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    assert.equal(saved.body.data.portalUrl, 'https://sso.zhuzher.com/')
    assert.equal(saved.body.data.configured, true)
    assert.equal(saved.body.data.loginExecutionEnabled, false)
    assert.doesNotMatch(JSON.stringify(saved.body), /zhuzhe-operator|Zhuzhe-Secret/u)
    const raw = await readFile(secretPath(root), 'utf8')
    assert.doesNotMatch(raw, /zhuzhe-operator|Zhuzhe-Secret|sso\.zhuzher\.com/u)
    const records = JSON.parse(raw)
    assert.deepEqual(JSON.parse(decryptCookie(records[hotel016], secretKey,
      `pms-login:${hotel016}`)), {
      username: 'zhuzhe-operator', password: 'example-Zhuzhe-Secret-42',
      portalUrl: 'https://sso.zhuzher.com/',
    })
    assert.equal(records[hotel017], undefined)
    assert.equal((await call(app, hotel016, '/pms-system')).body.data.collectionEnabled, false)

    await stop(app)
    app = await start(root)
    const afterRestart = await call(app, hotel016, '/pms-login-config')
    assert.equal(afterRestart.body.data.portalUrl, 'https://sso.zhuzher.com/')
    assert.doesNotMatch(JSON.stringify(afterRestart.body), /zhuzhe-operator|Zhuzhe-Secret/u)
    assert.equal((await call(app, hotel016, '/pms-login-config', command('CLEAR'))).body.data.portalUrl, null)
    assert.equal(JSON.parse(await readFile(secretPath(root), 'utf8'))[hotel016], undefined)

    await stop(app)
    await writeFile(secretPath(root), JSON.stringify({
      [hotel016]: encryptCookie(JSON.stringify({
        username: 'stale-user', password: 'example-stale-password',
        portalUrl: 'https://unverified.example/',
      }), secretKey, `pms-login:${hotel016}`),
    }))
    app = await start(root)
    const stale = await call(app, hotel016, '/pms-login-config')
    assert.equal(stale.status, 200)
    assert.equal(stale.body.data.portalUrl, null)
    assert.equal(stale.body.data.configured, false)
    assert.doesNotMatch(JSON.stringify(stale.body), /stale-user|stale-password/u)
  } finally {
    await stop(app)
    await rm(root, { recursive: true, force: true })
  }
})

test('016 rejects unsafe URL and non-admin writes while existing PMS credential modes still work', { timeout: 20_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'zhuzhe-pms-scope-'))
  let app
  try {
    await seed(root)
    app = await start(root)
    const create = await fetch(`${app.origin}/api/v1/auth/accounts`, {
      method: 'POST', headers: {
        Authorization: `Bearer ${app.token}`, 'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username: 'pms-operator', displayName: 'Synthetic operator',
        password: 'example-Operator-Password-42', roles: ['OTA_OPERATION_MANAGER'],
        hotelIds: [hotel016, hotel019],
      }),
    })
    assert.equal(create.status, 201)
    const login = await fetch(`${app.origin}/api/v1/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'pms-operator', password: 'example-Operator-Password-42' }),
    })
    const operatorToken = (await login.json()).accessToken
    const valid = command('REPLACE', {
      username: 'zhuzhe-operator', password: 'example-Zhuzhe-Secret-42',
      portalUrl: 'https://sso.zhuzher.com/',
    })
    assert.equal((await call(app, hotel016, '/pms-login-config', valid, operatorToken)).status, 403)
    assert.equal((await call(app, hotel016, '/pms-login-config', command('CLEAR'), operatorToken)).status, 403)
    const read = await call(app, hotel016, '/pms-login-config', undefined, operatorToken)
    assert.equal(read.status, 200)
    assert.equal(read.body.data.portalUrl, null)
    assert.doesNotMatch(JSON.stringify(read.body), /legacy-user|legacy-password/u)

    for (const portalUrl of [
      'http://sso.zhuzher.com/',
      'https://sso.zhuzher.com.evil.example/',
      'https://sso.zhuzher.com:444/',
      'https://user:pass@sso.zhuzher.com/',
      'https://sso.zhuzher.com/login',
      'https://sso.zhuzher.com/?token=x',
      'https://sso.zhuzher.com/#secret',
    ]) {
      const response = await call(app, hotel016, '/pms-login-config', {
        ...valid, credentialUpdate: { ...valid.credentialUpdate, portalUrl },
      })
      assert.equal(response.status, 400, portalUrl)
      assert.equal(response.body.code, 'PMS_LOGIN_PORTAL_URL_INVALID')
    }
    assert.equal((await call(app, hotel016, '/pms-login-config', {
      ...valid, credentialUpdate: { ...valid.credentialUpdate, portalUrl: undefined },
    })).body.code, 'PMS_LOGIN_PORTAL_URL_INVALID')
    assert.equal((await call(app, hotel016, '/pms-login-config')).body.data.portalUrl, null)

    const other = await call(app, hotel017, '/pms-login-config', valid)
    assert.equal(other.body.code, 'PMS_LOGIN_PORTAL_URL_INVALID')
    const legacyLuopan = await call(app, hotel019, '/pms-login-config', command('REPLACE', {
      username: 'luopan-user', password: 'example-Luopan-Password-42',
    }), operatorToken)
    assert.equal(legacyLuopan.status, 200, JSON.stringify(legacyLuopan.body))
    assert.equal(legacyLuopan.body.data.portalUrl, undefined)
    const yilian = await call(app, hotel018, '/pms-login-config', command('REPLACE', {
      username: 'yilian-user', password: 'example-Yilian-Password-42',
    }))
    assert.equal(yilian.status, 200, JSON.stringify(yilian.body))
    assert.equal(yilian.body.data.portalUrl, undefined)
    assert.equal((await call(app, hotel016, '/pms-login-config')).body.data.portalUrl, null)
  } finally {
    await stop(app)
    await rm(root, { recursive: true, force: true })
  }
})
