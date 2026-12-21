import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'

test('cloud gateway authenticates, checks hotel scope, restricts interactive access, and refuses forged scope', { timeout: 20000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'ota-cloud-api-'))
  const forecastHotelId = '6a3cc0e8-7915-45dd-abe2-52aba7ae6ab9'
  const tenantId = '10000000-0000-4000-8000-000000000001'
  const fliggySecondHotel = '20000000-0000-4000-8000-000000000006'
  await writeFile(join(root, 'fliggy-traffic-verified-bindings.json'), JSON.stringify([{
    tenantId, hotelId: fliggySecondHotel, hotelCode: '006', nativeHotelId: '8321000099',
    propertyName: 'Synthetic official hotel', verifiedAt: '2025-12-12',
  }]))
  await writeFile(join(root, 'simulation-hotels.json'), JSON.stringify([
    [forecastHotelId, '009'], ['20000000-0000-4000-8000-000000000002', '002'], [fliggySecondHotel, '006'],
  ].map(([hotelId, hotelCode]) => ({
    tenantId, hotelId, tenantCode: '001', tenantName: 'Synthetic tenant',
    hotelCode, hotelName: `Synthetic ${hotelCode}`, ownershipType: 'DIRECT',
    pmsSystemCode: 'LUOPAN_CLOUD', pmsSystemName: '罗盘PMS', timezone: 'Asia/Shanghai',
    collectionEnabled: true, rowVersion: 1, lifecycleStatus: 'PILOT', messageEnabled: false,
    configuredMockConnectors: 0, simulationOnly: true,
  }))))
  const accessToken = randomUUID()
  const allocator = createServer(); allocator.listen(0, '127.0.0.1'); await once(allocator, 'listening')
  const port = allocator.address().port; allocator.close(); await once(allocator, 'close')
  const repo = fileURLToPath(new URL('../../../', import.meta.url))
  const child = spawn(process.execPath, [join(repo, 'tools/uat/ota-standalone-review-api.mjs')], { cwd: repo,
    env: { ...process.env, OTA_REVIEW_API_PORT: String(port), OTA_REVIEW_USERNAME: 'cloud-test-admin',
      OTA_REVIEW_PASSWORD: 'example-Cloud-Test-Password-42', OTA_REVIEW_ACCESS_TOKEN: accessToken,
      OTA_REVIEW_DATA_PATH: join(root, 'report-sources.json'), OTA_REVIEW_COOKIE_SECRETS_PATH: join(root, 'cookies.json'),
      OTA_REVIEW_SECRET_KEY: Buffer.alloc(32, 18).toString('base64url'),
      OTA_REVIEW_PSEUDONYM_SECRET_KEY: Buffer.alloc(32, 19).toString('base64url'), OTA_REVIEW_AUTO_COLLECTION_ENABLED: 'false',
      OTA_009_FORECAST_CAPTURE_ENABLED: 'false', OTA_009_FORECAST_WECOM_ENABLED: 'false' },
    stdio: ['ignore', 'ignore', 'ignore'] })
  const api = `http://127.0.0.1:${port}`
  const auth = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }
  try {
    let healthy = false
    for (let n = 0; n < 60; n++) {
      try { if ((await fetch(`${api}/health`)).ok) { healthy = true; break } } catch { /* bounded startup wait */ }
      await new Promise(r => setTimeout(r, 50))
    }
    assert.equal(healthy, true)
    const path = '/api/v1/ota/tenants/10000000-0000-4000-8000-000000000001/hotels/20000000-0000-4000-8000-000000000002/ota-cloud-browser'
    assert.equal((await fetch(api + path)).status, 401)
    const circlePath = api + path.replace('/ota-cloud-browser','/ctrip-competition')
    assert.equal((await fetch(circlePath)).status, 401)
    assert.equal((await fetch(circlePath.replace('10000000-', '99999999-'), { headers: auth })).status, 404)
    assert.equal((await fetch(circlePath + '?date=2024-02-30', { headers: auth })).status, 400)
    assert.equal((await fetch(circlePath + '?date=2024-01-02&hotelId=other', { headers: auth })).status, 400)
    assert.equal((await fetch(circlePath + '?date=2099-12-31', { headers: auth })).status, 400)
    const past = await fetch(circlePath + '?date=2024-02-29', { headers: auth })
    assert.equal(past.status, 200)
    assert.deepEqual((await past.json()).data.rows, [])
    assert.equal((await fetch(api + path, { method: 'POST', headers: auth,
      body: JSON.stringify({ platformCode: 'CTRIP', action: 'circle-collect' }) })).status, 400)
    const unavailable = await fetch(api + path, { headers: auth })
    assert.equal(unavailable.status, 200)
    assert.equal((await unavailable.json()).data[0].status, 'UNAVAILABLE')
    const forged = await fetch(api + path, { method: 'POST', headers: auth,
      body: JSON.stringify({ platformCode: 'CTRIP', action: 'open', actorId: 'spoof' }) })
    assert.equal(forged.status, 400)
    assert.equal((await forged.json()).code, 'OTA_CLOUD_REQUEST_INVALID')
    assert.equal((await fetch(api + path.replace('10000000-', '99999999-'), { headers: auth })).status, 404)
    const account = await fetch(`${api}/api/v1/auth/accounts`, { method: 'POST', headers: auth,
      body: JSON.stringify({ username: 'cloud-test-viewer', displayName: 'Synthetic cloud viewer',
        password: 'example-Cloud-Viewer-Password-42', roles: ['GENERAL_MANAGER'],
        hotelIds: ['20000000-0000-4000-8000-000000000002'] }) })
    assert.equal(account.status, 201)
    const login = await fetch(`${api}/api/v1/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'cloud-test-viewer', password: 'example-Cloud-Viewer-Password-42' }) })
    const viewerAuth = { Authorization: `Bearer ${(await login.json()).accessToken}`, 'Content-Type': 'application/json' }
    const endpoint = api + '/api/v1/ota/operations'
    const send = (body,headers = auth) => fetch(endpoint,{method:'POST',headers,body:JSON.stringify(body)})
    assert.equal((await fetch(endpoint)).status,401)
    assert.equal((await fetch(endpoint+'?hotelId='+forecastHotelId,{headers:viewerAuth})).status,400)
    const command = {action:'configure',scope:'group',patch:{enabled:true,owners:{manager:'synthetic-owner'}},revision:0}
    assert.equal((await send(command,viewerAuth)).status,403)
    const updatedOps=await send(command)
    assert.equal(updatedOps.status,200)
    const overview=(await updatedOps.json()).data
    assert.equal(overview.stores.length,3)
    assert.equal(overview.deliveryEnabled,false)
    assert.equal(overview.stores[0].config.owners.manager,'synthetic-owner')
    assert.equal((await send(command)).status,409)
    const scoped=(await (await fetch(endpoint,{headers:viewerAuth})).json()).data
    assert.deepEqual(scoped.stores.map(x=>x.hotelCode),['002'])
    assert.doesNotMatch(JSON.stringify(scoped),/synthetic-owner|Synthetic 009/)
    assert.equal((await send({action:'record',hotelId:forecastHotelId,entry:{type:'action',summary:'核实套餐',platform:'PMS'}},viewerAuth)).status,403)
    for(const action of ['metric-recheck','room-inventory']) {
      assert.equal((await fetch(api+path,{method:'POST',headers:auth,body:JSON.stringify({platformCode:'CTRIP',action})})).status,400)
    }
    assert.equal((await fetch(api + path, { headers: viewerAuth })).status, 200)
    const history = path.replace('/ota-cloud-browser', '/ota-channel-history')
    assert.equal((await fetch(api + history)).status, 401)
    const readHistory = await fetch(api + history + '?date=2025-12-12', { headers: viewerAuth })
    assert.equal(readHistory.status, 200)
    assert.deepEqual((await readHistory.json()).data, [{ platformCode: 'CTRIP', businessDate: '2025-12-12',
      status: 'UNAVAILABLE', live: [], daily: [] }])
    for (const suffix of ['?date=2025-02-29', '?date=2099-01-01', '?date=2025-01-01&date=2025-01-02', '?hotelId=other']) {
      assert.equal((await fetch(api + history + suffix, { headers: viewerAuth })).status, 400)
    }
    assert.equal((await fetch(api + history.replace('20000000-0000-4000-8000-000000000002', forecastHotelId),
      { headers: viewerAuth })).status, 404)
    assert.equal((await fetch(api + path, { method: 'POST', headers: viewerAuth,
      body: JSON.stringify({ platformCode: 'CTRIP', action: 'open' }) })).status, 403)
    assert.equal((await fetch(api + path.replace('20000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001'),
      { headers: viewerAuth })).status, 404)
    const forecastPath = path.replace('20000000-0000-4000-8000-000000000002', forecastHotelId)
      .replace('/ota-cloud-browser', '/ota-hourly-forecast')
    assert.equal((await fetch(api + forecastPath)).status, 401)
    assert.equal((await fetch(api + forecastPath, { headers: viewerAuth })).status, 404)
    assert.equal((await fetch(api + path.replace('/ota-cloud-browser', '/ota-hourly-forecast'), { headers: auth })).status, 403)
    const forecast = await fetch(api + forecastPath, { headers: auth })
    assert.equal(forecast.status, 200)
    const view = (await forecast.json()).data
    assert.equal(view.state, 'WARMING_UP')
    assert.equal(view.capabilities.automaticCapture, false)
    assert.deepEqual(view.slots, [])
    assert.equal((await fetch(api + forecastPath + '?date=2026-02-31', { headers: auth })).status, 400)
    const posted = await fetch(api + forecastPath, { method: 'POST', headers: auth, body: JSON.stringify({
      action: 'record-price', roomType: '大床房', oldPrice: 109, newPrice: 99, effectiveAt: new Date().toISOString(),
    }) })
    assert.equal(posted.status, 200)
    assert.equal((await posted.json()).data.newPrice, 99)
    const sourcesPath = forecastPath.replace('/ota-hourly-forecast', '/ota-sources')
    const sourceId = randomUUID()
    const saveReview = await fetch(api + sourcesPath, { method: 'POST', headers: auth, body: JSON.stringify({
      reasonCode: 'TEST_LOGIN_REVIEW', sources: [{ sourceId, displayName: '美团评价数据', platformCode: 'MEITUAN',
        portalUrl: '', dataEndpointUrl: '', requestMethod: 'GET', requestPayloadJson: '',
        enabled: true, pollIntervalMinutes: 120, rowVersion: 0 }],
    }) })
    assert.equal(saveReview.status, 200)
    const refreshReview = await fetch(api + forecastPath.replace('/ota-hourly-forecast', '/ota-source-refreshes'), {
      method: 'POST', headers: auth, body: JSON.stringify({ sourceId, reasonCode: 'TEST_LOGIN_REVIEW' }),
    })
    assert.equal((await refreshReview.json()).code, 'OTA_CLOUD_UNAVAILABLE')
    const reviewStatus = (await (await fetch(api + sourcesPath, { headers: auth })).json()).data[0]
    assert.equal(reviewStatus.lastErrorCode, 'OTA_CLOUD_UNAVAILABLE')
    assert.equal(reviewStatus.lastRefreshStatus, 'FAILED')

    const fliggyPath = forecastPath.replace('/ota-hourly-forecast', '/fliggy-traffic')
    const wrongFliggyPath = path.replace('/ota-cloud-browser', '/fliggy-traffic')
    const sample = {
      version: 1, nativeHotelId: '5628079554', businessDate: '2025-12-12',
      overview: [{ period: 'TODAY', dataDate: '2025-12-12', updatedAt: '2025-12-12T14:57:00+08:00',
        metrics: [{ code: 'BROWSE_CONVERSION', own: 17.8, peer: 30.6 }] }],
      traffic: null, trend: [], interfaceUpdatedAt: null,
    }
    const sendFliggy = (body, headers = auth) => fetch(api + fliggyPath, {
      method: 'POST', headers, body: JSON.stringify(body),
    })
    assert.equal((await fetch(api + fliggyPath)).status, 401)
    assert.equal((await fetch(api + fliggyPath, { headers: viewerAuth })).status, 404)
    const readFliggy = async (target, headers = auth) => {
      const result = await fetch(api + target, { headers })
      assert.equal(result.status, 200)
      return (await result.json()).data
    }
    assert.deepEqual(await readFliggy(wrongFliggyPath), {
      state: 'NOT_CONFIGURED', binding: null, snapshot: null,
    })
    const fliggyBefore = await readFliggy(fliggyPath)
    assert.equal(fliggyBefore.state, 'VERIFIED')
    assert.equal(fliggyBefore.binding.nativeHotelId, '5628079554')
    assert.equal(fliggyBefore.snapshot, null)
    const pendingSource = await fetch(api + path.replace('/ota-cloud-browser', '/ota-sources'), {
      method: 'POST', headers: auth, body: JSON.stringify({ reasonCode: 'TEST_FLIGGY_PENDING_STORE',
        sources: [{ sourceId: randomUUID(), displayName: '飞猪未核对源', platformCode: 'FLIGGY',
          portalUrl: '', dataEndpointUrl: '', requestMethod: 'GET', requestPayloadJson: '',
          enabled: true, pollIntervalMinutes: 120, rowVersion: 0 }] }),
    })
    assert.equal(pendingSource.status, 200)
    assert.deepEqual(await readFliggy(wrongFliggyPath), {
      state: 'WAITING_FOR_BINDING', binding: null, snapshot: null,
    })
    assert.equal((await fetch(api + wrongFliggyPath, {
      method: 'POST', headers: auth, body: JSON.stringify(sample),
    })).status, 409)
    assert.equal((await sendFliggy({ ...sample, nativeHotelId: '1111111111' })).status, 400)
    const imported = await sendFliggy(sample)
    assert.equal(imported.status, 200)
    const saved = (await imported.json()).data
    assert.equal(saved.sample.overview[0].metrics[0].own, 17.8)
    assert.deepEqual((await (await sendFliggy(sample)).json()).data, saved)
    const older = structuredClone(sample)
    older.overview[0].updatedAt = '2025-12-12T14:56:00+08:00'
    assert.equal((await sendFliggy(older)).status, 409)
    assert.deepEqual((await readFliggy(fliggyPath)).snapshot, saved)
    const oldPath = join(root, 'fliggy-traffic-sample.json')
    const persisted = JSON.parse(await readFile(oldPath, 'utf8'))
    assert.equal(persisted.hotelId, forecastHotelId)
    assert.deepEqual(persisted.sample, saved.sample)
    delete persisted.tenantId
    await writeFile(oldPath, JSON.stringify(persisted))
    assert.deepEqual((await readFliggy(fliggyPath)).snapshot, saved)

    const anotherFliggyPath = fliggyPath.replace(forecastHotelId, fliggySecondHotel)
    const another = await readFliggy(anotherFliggyPath)
    assert.equal(another.state, 'VERIFIED')
    assert.equal(another.binding.nativeHotelId, '8321000099')
    assert.equal(another.snapshot, null)
    const importAnother = sample => fetch(api + anotherFliggyPath, {
      method: 'POST', headers: auth, body: JSON.stringify(sample),
    })
    assert.equal((await importAnother(sample)).status, 400)
    const secondSample = structuredClone(sample)
    secondSample.nativeHotelId = '8321000099'
    secondSample.overview[0].metrics[0].own = 8.2
    assert.equal((await importAnother(secondSample)).status, 200)
    assert.equal((await readFliggy(anotherFliggyPath)).snapshot.sample.overview[0].metrics[0].own, 8.2)
    assert.equal((await readFliggy(fliggyPath)).snapshot.sample.overview[0].metrics[0].own, 17.8)
    const hotelManager = await fetch(api + '/api/v1/auth/accounts', {
      method: 'POST', headers: auth, body: JSON.stringify({ username: 'fliggy-test-viewer',
        displayName: 'Fliggy test viewer', password: 'example-Fliggy-Viewer-Password-42',
        roles: ['GENERAL_MANAGER'], hotelIds: [forecastHotelId] }),
    })
    assert.equal(hotelManager.status, 201)
    const managerLogin = await fetch(api + '/api/v1/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'fliggy-test-viewer', password: 'example-Fliggy-Viewer-Password-42' }),
    })
    const managerAuth = { Authorization: 'Bearer ' + (await managerLogin.json()).accessToken, 'Content-Type': 'application/json' }
    assert.equal((await fetch(api + fliggyPath, { headers: managerAuth })).status, 200)
    assert.equal((await sendFliggy(sample, managerAuth)).status, 403)
  } finally {
    if (child.exitCode === null) { child.kill(); await once(child, 'exit') }
    await rm(root, { recursive: true, force: true })
  }
})

test('cloud release packages only runtime sources and uses isolated local-socket service', async () => {
  const source = fileURLToPath(new URL('../../../', import.meta.url))
  const publish = await readFile(join(source, 'infra/ota-standalone-server/scripts/Publish-OtaStandaloneServer.ps1'), 'utf8')
  for (const file of ['ota-cloud-browser.mjs', 'ota-cloud-browser-client.mjs', 'ota-cloud-browser-worker.mjs', 'ota-cloud-browser-policy.mjs',
    'ota-cloud-hotel-active.mjs', 'ota-cloud-account-store.mjs', 'ota-cloud-account-import.mjs',
    'ota-cloud-login-fill.mjs', 'ota-channel-metrics.mjs', 'ota-channel-history.mjs', 'ctrip-competition.mjs',
    'meituan-login-review.mjs',
    'ctrip-data-contract.mjs', 'ctrip-data-engine.mjs', 'meituan-data-contract.mjs', 'meituan-data-engine.mjs',
    'meituan-forecast-source.mjs', 'ota-hourly-forecast-model.mjs', 'ota-hourly-forecast-pilot.mjs']) assert.ok(publish.includes(file))
  const service = await readFile(join(source, 'infra/ota-standalone-server/systemd/sifangguan-ota-cloud.service'), 'utf8')
  assert.match(service, /User=sifangguan-ota-cloud/); assert.match(service, /MemoryMax=2300M/)
  assert.match(service, /InaccessiblePaths=.*\/etc\/sifangguan-ota/)
  const worker = await readFile(join(source, 'tools/uat/ota-cloud-browser-worker.mjs'), 'utf8')
  assert.match(worker, /server.listen\(CLOUD_SOCKET/); assert.doesNotMatch(worker, /0\.0\.0\.0|9222|storageState\(|\.cookies\(/)
})
