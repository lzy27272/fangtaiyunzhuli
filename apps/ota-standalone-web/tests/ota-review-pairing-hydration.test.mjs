import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

test('persisted legacy review rates are invalidated on authorized OTA source GET without rewriting history',
  { timeout: 30000 }, async () => {
    const root = await mkdtemp(join(tmpdir(), 'ota-review-pairing-hydration-'))
    const tenantId = '10000000-0000-4000-8000-000000000001'
    const hotelId = '20000000-0000-4000-8000-000000000001'
    const reviewSourceId = randomUUID()
    const orderSourceId = randomUUID()
    const configPath = join(root, 'ota-source-configs.json')
    const source = (sourceId, displayName, lastSummary) => ({
      sourceId, displayName, platformCode: 'MEITUAN', portalUrl: '',
      dataEndpointUrl: '', requestMethod: 'GET', requestPayloadJson: '',
      pollIntervalMinutes: 120, enabled: true, rowVersion: 1,
      lastRefreshStatus: 'COMPLETE', lastRefreshAt: '2026-08-13T01:00:00.000Z',
      lastSummary,
    })
    const persisted = { [hotelId]: [
      source(reviewSourceId, '美团评价数据', {
        observedAt: '2026-08-13T01:00:00.000Z',
        reviewOrderPairing: { status: 'AVAILABLE', denominatorCount: 327,
          orderCountDefinition: 'NON_CANCELED_OTA_ORDERS' },
        reviewMetrics: { provider: 'MEITUAN', monthStart: '2026-08-01',
          previousBusinessDate: '2026-08-12', goodCountThroughPreviousBusinessDate: 36,
          negativeCountThroughPreviousBusinessDate: 1,
          validStayedOrderCountThroughPreviousBusinessDate: 327,
          eligibleOtaOrderCountThroughPreviousBusinessDate: 327,
          goodRatePercent: 11.01, negativeRatePermille: 3.06,
          denominatorStatus: 'AVAILABLE', paginationComplete: true },
      }),
      source(orderSourceId, '美团订单数据', {
        observedAt: '2026-08-13T01:00:00.000Z',
        providerDataset: { provider: 'MEITUAN', dataset: 'ORDER',
          scope: 'BUSINESS_MONTH_TO_DATE',
          periodBasis: 'THROUGH_PREVIOUS_BUSINESS_DATE',
          rangeStart: '2026-08-01', rangeEnd: '2026-08-12',
          totalCount: 350, canceledCount: 23, nonCanceledCount: 327,
          paginationComplete: true },
      }),
    ] }
    await writeFile(join(root, 'simulation-hotels.json'), JSON.stringify([{
      tenantId, hotelId, tenantCode: '001', tenantName: 'Synthetic tenant',
      hotelCode: '001', hotelName: 'Synthetic hotel', ownershipType: 'DIRECT',
      pmsSystemCode: 'MEITUAN_BIEYANGHONG', pmsSystemName: '美团别样红 PMS',
      timezone: 'Asia/Shanghai', collectionEnabled: true, rowVersion: 1,
      lifecycleStatus: 'PILOT', messageEnabled: false,
      configuredMockConnectors: 0, simulationOnly: true,
    }]))
    const serialized = JSON.stringify(persisted, null, 2) + '\n'
    await writeFile(configPath, serialized)
    const allocator = createServer()
    allocator.listen(0, '127.0.0.1')
    await once(allocator, 'listening')
    const port = allocator.address().port
    allocator.close()
    await once(allocator, 'close')
    const repo = fileURLToPath(new URL('../../../', import.meta.url))
    const token = randomUUID()
    const child = spawn(process.execPath, [join(repo, 'tools/uat/ota-standalone-review-api.mjs')], {
      cwd: repo, env: { ...process.env, OTA_REVIEW_API_PORT: String(port),
        OTA_REVIEW_USERNAME: 'review-pairing-admin',
        OTA_REVIEW_PASSWORD: 'example-Review-Pairing-Password-42',
        OTA_REVIEW_ACCESS_TOKEN: token,
        OTA_REVIEW_DATA_PATH: join(root, 'report-sources.json'),
        OTA_REVIEW_COOKIE_SECRETS_PATH: join(root, 'cookies.json'),
        OTA_CLOUD_ACCOUNTS_FILE: join(root, 'cloud-accounts.json'),
        OTA_REVIEW_SECRET_KEY: Buffer.alloc(32, 18).toString('base64url'),
        OTA_REVIEW_PSEUDONYM_SECRET_KEY: Buffer.alloc(32, 19).toString('base64url'),
        OTA_REVIEW_AUTO_COLLECTION_ENABLED: 'false',
        OTA_009_FORECAST_CAPTURE_ENABLED: 'false',
        OTA_009_FORECAST_WECOM_ENABLED: 'false' },
      stdio: ['ignore', 'ignore', 'ignore'],
    })
    try {
      const api = `http://127.0.0.1:${port}`
      let healthy = false
      for (let n = 0; n < 160; n++) {
        try { if ((await fetch(`${api}/health`)).ok) { healthy = true; break } }
        catch { /* isolated API is starting */ }
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      assert.equal(healthy, true)
      const path = `/api/v1/ota/tenants/${tenantId}/hotels/${hotelId}/ota-sources`
      const response = await fetch(api + path, { headers: { Authorization: `Bearer ${token}` } })
      assert.equal(response.status, 200)
      const sources = (await response.json()).data
      const review = sources.find(row => row.sourceId === reviewSourceId)
      const order = sources.find(row => row.sourceId === orderSourceId)
      assert.equal(review.lastSummary.reviewOrderPairing.status, 'ORDER_DEFINITION_UNVERIFIED')
      assert.equal(review.lastSummary.reviewOrderPairing.denominatorCount, null)
      assert.equal(review.lastSummary.reviewOrderPairing.orderCountDefinition, 'NON_CANCELED_OTA_ORDERS')
      assert.equal(review.lastSummary.reviewMetrics.goodRatePercent, null)
      assert.equal(review.lastSummary.reviewMetrics.negativeRatePermille, null)
      assert.equal(review.lastSummary.reviewMetrics.eligibleOtaOrderCountThroughPreviousBusinessDate, null)
      assert.equal(review.lastSummary.reviewMetrics.validStayedOrderCountThroughPreviousBusinessDate, null)
      assert.equal(order.lastSummary.providerDataset.nonCanceledCount, 327)
      assert.equal(await readFile(configPath, 'utf8'), serialized)
    } finally {
      if (child.exitCode === null) { child.kill(); await once(child, 'exit') }
      const safeRoot = resolve(root)
      if (!safeRoot.startsWith(resolve(tmpdir()) + sep)
        || !basename(safeRoot).startsWith('ota-review-pairing-hydration-')) {
        throw new Error('TEST_TEMP_PATH_UNSAFE')
      }
      await rm(safeRoot, { recursive: true, force: true })
    }
  })
