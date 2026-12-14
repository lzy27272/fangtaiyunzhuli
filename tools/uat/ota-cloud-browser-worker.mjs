import { createServer } from 'node:http'
import { chmodSync, existsSync, unlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { CLOUD_SOCKET, cloudError } from './ota-cloud-browser-policy.mjs'
import { createCloudBrowserManager } from './ota-cloud-browser.mjs'
import { queryCloudHotelActive } from './ota-cloud-hotel-active.mjs'
import { createReadyCloudAutoTick } from './ota-cloud-auto-readiness.mjs'

const require = createRequire(import.meta.url)
if (process.platform !== 'linux' || process.getuid() === 0 || existsSync(CLOUD_SOCKET)) throw new Error('OTA_CLOUD_RUNTIME_UNSAFE')
const chromium = require('/opt/sifangguan-ota/runtime/playwright/node_modules/playwright').chromium
const automaticCollection = process.env.OTA_009_CLOUD_AUTO_COLLECTION_ENABLED === 'true'
const profiles = value => new Set(value.split(',')
  .map(value => value.trim()).filter(value => /^[0-9a-f]{64}$/.test(value)))
const jointProfiles = profiles(process.env.OTA_JOINT_METRICS_PROFILES ?? '')
const competitionProfiles = process.env.OTA_CTRIP_COMPETITION_PROFILES === undefined
  ? undefined : profiles(process.env.OTA_CTRIP_COMPETITION_PROFILES)
const manager = createCloudBrowserManager({ root: '/var/lib/sifangguan-ota-cloud', chromium,
  automaticCollection, jointProfiles, competitionProfiles, hotelActive: queryCloudHotelActive })
const readyAutoTick = createReadyCloudAutoTick({ autoTick: options => manager.autoTick(options) })
const runAutomaticCollection = () => void readyAutoTick().catch(error => {
  process.stderr.write(`${JSON.stringify({ event: 'OTA_009_CLOUD_AUTO_COLLECTION_FAILED', code: cloudError(error) })}\n`)
})
const server = createServer(async (req, res) => {
  const send = (code, value) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)) }
  try {
    if (req.method !== 'POST' || req.url !== '/command' || req.headers['content-type'] !== 'application/json') {
      send(404, { code: 'OTA_CLOUD_NOT_FOUND' }); return
    }
    let size = 0; const chunks = []
    for await (const chunk of req) {
      size += chunk.length
      if (size > 16384) {
        chunk.fill(0); for (const previous of chunks) previous.fill(0)
        send(413, { code: 'OTA_CLOUD_REQUEST_INVALID' }); return
      }
      chunks.push(chunk)
    }
    let body
    const joined = Buffer.concat(chunks)
    try { body = JSON.parse(joined.toString('utf8')) } catch { throw new Error('OTA_CLOUD_REQUEST_INVALID') }
    finally { joined.fill(0); for (const chunk of chunks) chunk.fill(0) }
    try {
      const result = await manager.execute(body)
      send(200, { data: result })
    } finally {
      if (body?.credentials && typeof body.credentials === 'object') {
        body.credentials.username = ''
        body.credentials.password = ''
      }
    }
  } catch (e) { if (!res.headersSent) send(400, { code: cloudError(e) }); else res.end() }
})
server.requestTimeout = 55_000; server.headersTimeout = 10_000; server.maxConnections = 16
let automaticTimer = null
server.listen(CLOUD_SOCKET, () => { chmodSync(CLOUD_SOCKET, 0o660); process.stdout.write('OTA_CLOUD_READY\n')
  if (automaticCollection) {
    runAutomaticCollection()
    automaticTimer = setInterval(runAutomaticCollection, 60_000)
    automaticTimer.unref()
  }
})
const stop = async () => {
  if (automaticTimer) clearInterval(automaticTimer)
  server.close(); await manager.closeAll(); server.closeAllConnections()
  if (existsSync(CLOUD_SOCKET)) unlinkSync(CLOUD_SOCKET)
  process.exit(0)
}
process.once('SIGTERM', stop); process.once('SIGINT', stop)
