import { createHash } from 'node:crypto'
import { validMetricDay } from './ota-channel-metrics.mjs'
import { createMeituanLoginNetwork, MEITUAN_LOGIN_PORTAL_URL } from '../labs/ota-browser/meituan-login-network.mjs'
import { fliggyCloudCapability, fliggyCloudNetworkAllowed } from '../labs/ota-browser/fliggy-cloud-adapter.mjs'
import { DOUYIN_CLOUD_PORTAL, douyinCloudNetworkAllowed } from '../labs/ota-browser/douyin-cloud-data.mjs'

export const CLOUD_VIEWPORT = Object.freeze({ width: 1280, height: 800 })
export const CLOUD_SOCKET = '/run/sifangguan-ota-cloud/browser.sock'
export const CLOUD_FORECAST_ACTOR_ID = '90000000-0000-4000-8000-000000000009'
export const CLOUD_SOURCE_ACTOR_ID = '90000000-0000-4000-8000-000000000010'
const tenantId = '10000000-0000-4000-8000-000000000001'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const CLOUD_PILOTS = Object.freeze([
  Object.freeze({ tenantId, hotelId: '20000000-0000-4000-8000-000000000002', hotelCode: '002',
    platformCode: 'CTRIP', label: '解放路 MOOD · 携程', portal: 'https://ebooking.ctrip.com/login',
    propertyName: 'MOOD SHIFT酒店（甲秀楼青云市集店）' }),
  Object.freeze({ tenantId, hotelId: '6a3cc0e8-7915-45dd-abe2-52aba7ae6ab9', hotelCode: '009',
    platformCode: 'MEITUAN', label: '009 归来 · 美团', portal: MEITUAN_LOGIN_PORTAL_URL,
    propertyName: '四方馆白宫See City·爱立斯高空城景酒店（贵阳花果园购物中心店）', poiId: '1492755909', partnerId: '4950672' }),
])
const platforms = { CTRIP: { label: '携程', portal: 'https://ebooking.ctrip.com/login' },
  MEITUAN: { label: '美团', portal: MEITUAN_LOGIN_PORTAL_URL },
  FLIGGY: { label: '飞猪', portal: fliggyCloudCapability.portalUrl },
  DOUYIN: { label: '抖音', portal: DOUYIN_CLOUD_PORTAL } }
const supportedPlatforms = new Set(Object.keys(platforms))
export const cloudPilotFor = (scope) => {
  const existing = CLOUD_PILOTS.filter(p => p.tenantId === scope?.tenantId && p.hotelId === scope?.hotelId)
  const fixed = existing.find(p => p.platformCode === scope?.platformCode)
  if (fixed) return fixed
  const store = scope?.store
  if (!supportedPlatforms.has(scope?.platformCode) || typeof scope.tenantId !== 'string' || !uuid.test(scope.tenantId)
    || typeof scope.hotelId !== 'string' || !uuid.test(scope.hotelId)
    || !store || typeof store !== 'object' || Object.keys(store).sort().join(',') !== 'code,name'
    || typeof store.code !== 'string' || !/^[A-Z0-9][A-Z0-9_-]{0,15}$/.test(store.code)
    || typeof store.name !== 'string' || !store.name.trim() || store.name.length > 80 || /[\u0000-\u001f\u007f]/u.test(store.name)) return null
  return { tenantId: scope.tenantId, hotelId: scope.hotelId, platformCode: scope.platformCode, store,
    label: `${store.code} ${store.name} · ${platforms[scope.platformCode].label}`,
    portal: platforms[scope.platformCode].portal }
}

// The public API stamps this scope after authorizing the selected hotel.
// Only explicitly enrolled channel codes may create a new dynamic scope.
export const cloudScopesForHotel = ({ tenantId, hotelId, hotelCode, hotelName, availablePlatforms = [] }) => {
  const existing = CLOUD_PILOTS.filter(p => p.tenantId === tenantId && p.hotelId === hotelId)
    .map(p => ({ tenantId, hotelId, platformCode: p.platformCode }))
  const dynamic = [...new Set(Array.isArray(availablePlatforms) ? availablePlatforms : [])]
    .filter(platformCode => supportedPlatforms.has(platformCode)
      && !existing.some(scope => scope.platformCode === platformCode))
    .map(platformCode => ({ tenantId, hotelId, platformCode, store: { code: hotelCode, name: hotelName } }))
    .filter(scope => cloudPilotFor(scope))
  return [...existing, ...dynamic]
}
export const cloudProfileId = (scope) => {
  if (!cloudPilotFor(scope)) throw new Error('OTA_CLOUD_SCOPE_INVALID')
  return createHash('sha256').update(`${scope.tenantId}\0${scope.hotelId}\0${scope.platformCode}`).digest('hex')
}
const cloudCode = '(?:OTA_CLOUD|CTRIP_DATA|MEITUAN_DATA|FLIGGY_DATA|DOUYIN_DATA)_[A-Z0-9_]{1,80}'
const exactCloudCode = new RegExp(`^${cloudCode}$`)
const evaluatedCloudCode = new RegExp(`^(?:page|frame|locator)\\.evaluate:[ \\t]*Error:[ \\t]*(${cloudCode})(?:\\r?\\n|$)`)
export const cloudError = (error) => {
  const message = error?.message
  if (typeof message !== 'string') return 'OTA_CLOUD_OPERATION_FAILED'
  if (exactCloudCode.test(message)) return message
  if (message.length <= 8192) {
    const wrapped = evaluatedCloudCode.exec(message)
    if (wrapped) return wrapped[1]
  }
  return error?.name === 'TimeoutError' ? 'OTA_CLOUD_TIMEOUT' : 'OTA_CLOUD_OPERATION_FAILED'
}

const ctripHosts = ['ebooking.ctrip.com', 'bd-s.tripcdn.cn', 'ws-s.tripcdn.cn', 'static.tripcdn.com',
  'file.tripcdn.com', 'dimg04.c-ctrip.com', 'dimg04.tripcdn.com', 'webresource.c-ctrip.com', 'm.ctrip.com']
const meituanHosts = new Set(createMeituanLoginNetwork().networkRules.map(r => new URL(r.origin).hostname))
// These exact security dependencies were observed during the official login.
// They are dependencies, not an attempt to evade provider access controls.
for (const host of ['certificates.meituan.com', 'awp-assets.sankuai.com',
  'root-certs-verify-digicert.meituan.com', 'root-certs-verify-globalsign.meituan.com']) meituanHosts.add(host)
export const cloudNetworkAllowed = (platform, raw, method = 'GET') => {
  if (platform === 'FLIGGY') return fliggyCloudNetworkAllowed(raw, method)
  if (platform === 'DOUYIN') return douyinCloudNetworkAllowed(raw, method)
  let url
  try { url = new URL(raw) } catch { return false }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false
  const hosts = platform === 'CTRIP' ? new Set(ctripHosts) : platform === 'MEITUAN' ? meituanHosts : new Set()
  if (!hosts.has(url.hostname) || !['GET', 'POST', 'HEAD', 'OPTIONS'].includes(method)) return false
  // Fail closed on known business mutations, even if reached by a manual click.
  if (/(?:refund|cancelOrder|confirmOrder|acceptOrder|rejectOrder|replyComment|savePrice|updatePrice|setRoomStatus|modifyInventory|delete)/i.test(url.pathname)) return false
  return true
}
export const validateCloudEnvelope = (body) => {
  const pilot = cloudPilotFor(body)
  if (!body || typeof body !== 'object' || Array.isArray(body) || !pilot
    || !uuid.test(body.actorId ?? '') || !['status', 'metric-history', 'circle-view', 'circle-collect', 'open', 'frame', 'input', 'fill-login', 'inspect', 'bind', 'collect', 'close', 'forecast-source', 'forecast-day-close', 'review-summary', 'room-inventory', 'metric-recheck'].includes(body.action)
    || (body.action === 'bind' && !pilot.store)) {
    throw new Error('OTA_CLOUD_REQUEST_INVALID')
  }
  const forecast = body.action === 'forecast-source'
  const dayClose = body.action === 'forecast-day-close'
  const review = body.action === 'review-summary'
  const allowed = new Set(['tenantId', 'hotelId', 'platformCode', 'actorId', 'action', 'sessionId'])
  const rooms = body.action === 'room-inventory'
  const metricRecheck = body.action === 'metric-recheck'
  const circle = body.action === 'circle-view' || body.action === 'circle-collect'
  if (circle) {
    allowed.delete('sessionId')
    allowed.add('businessDate')
    if (pilot.platformCode !== 'CTRIP' || !validMetricDay(body.businessDate)
      || (body.action === 'circle-collect' && body.actorId !== CLOUD_SOURCE_ACTOR_ID)) {
      throw new Error('OTA_CLOUD_REQUEST_INVALID')
    }
  }
  if (metricRecheck) {
    allowed.delete('sessionId')
    if (body.actorId !== CLOUD_SOURCE_ACTOR_ID || !['MEITUAN','CTRIP'].includes(pilot.platformCode)) {
      throw new Error('OTA_CLOUD_REQUEST_INVALID')
    }
  }
  if (rooms) {
    allowed.add('dates')
    allowed.add('productCodes')
    allowed.delete('sessionId')
    if (body.actorId !== CLOUD_SOURCE_ACTOR_ID || !['MEITUAN', 'CTRIP'].includes(pilot.platformCode)
      || !Array.isArray(body.dates) || !body.dates.length || body.dates.length > 15
      || !body.dates.every(date => typeof date === 'string' && validMetricDay(date))
      || new Set(body.dates).size !== body.dates.length
      || (Object.hasOwn(body, 'productCodes') && (!Array.isArray(body.productCodes) || !body.productCodes.length
        || body.productCodes.length > 100 || !body.productCodes.every(code => typeof code === 'string' && /^OTA-[a-f0-9]{24}$/.test(code))))) {
      throw new Error('OTA_CLOUD_REQUEST_INVALID')
    }
  }
  if (body.action === 'metric-history') {
    allowed.add('businessDate')
    allowed.delete('sessionId')
    if (!['MEITUAN', 'CTRIP'].includes(pilot.platformCode) || !validMetricDay(body.businessDate)) {
      throw new Error('OTA_CLOUD_REQUEST_INVALID')
    }
  }
  if (pilot.store) allowed.add('store')
  if (body.action === 'input') { allowed.add('sequence'); allowed.add('input') }
  if (body.action === 'fill-login') allowed.add('credentials')
  const forecastFlags = ['includeBooking', 'includeRoomNights', 'roomNightsOnly']
  if (forecast) for (const flag of forecastFlags) allowed.add(flag)
  if (dayClose || review) allowed.add('businessDate')
  if (Object.keys(body).some(k => !allowed.has(k))) throw new Error('OTA_CLOUD_REQUEST_INVALID')
  const backgroundForecast = (forecast || dayClose) && !Object.hasOwn(body, 'sessionId') && body.actorId === CLOUD_FORECAST_ACTOR_ID
  const backgroundReview = review && !Object.hasOwn(body, 'sessionId') && body.actorId === CLOUD_SOURCE_ACTOR_ID
  if (review && (!backgroundReview || pilot.platformCode !== 'MEITUAN'
    || typeof body.businessDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(body.businessDate)
    || !Number.isFinite(Date.parse(body.businessDate))
    || new Date(body.businessDate).toISOString().slice(0, 10) !== body.businessDate)) {
    throw new Error('OTA_CLOUD_REQUEST_INVALID')
  }
  if (forecast && (pilot.hotelCode !== '009' || pilot.platformCode !== 'MEITUAN'
      || forecastFlags.some(key => Object.hasOwn(body, key) && typeof body[key] !== 'boolean')
      || (Object.hasOwn(body, 'roomNightsOnly') && !backgroundForecast))) {
    throw new Error('OTA_CLOUD_REQUEST_INVALID')
  }
  if (dayClose && (pilot.hotelCode !== '009' || pilot.platformCode !== 'MEITUAN' || !backgroundForecast
    || typeof body.businessDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(body.businessDate)
    || !Number.isFinite(Date.parse(body.businessDate))
    || new Date(body.businessDate).toISOString().slice(0, 10) !== body.businessDate)) {
    throw new Error('OTA_CLOUD_REQUEST_INVALID')
  }
  if (!circle && !rooms && !metricRecheck && !backgroundForecast && !backgroundReview && !['status', 'metric-history', 'open'].includes(body.action) && !uuid.test(body.sessionId ?? '')) {
    throw new Error('OTA_CLOUD_SESSION_REQUIRED')
  }
  if (body.action === 'input') {
    if (!Number.isSafeInteger(body.sequence) || body.sequence < 1) throw new Error('OTA_CLOUD_INPUT_INVALID')
    validateCloudInput(body.input)
  }
  if (body.action === 'fill-login') {
    const credentials = body.credentials
    if (!credentials || typeof credentials !== 'object' || Array.isArray(credentials)
      || Object.keys(credentials).sort().join(',') !== 'password,username'
      || typeof credentials.username !== 'string' || !credentials.username.trim()
      || credentials.username.length > 128 || typeof credentials.password !== 'string'
      || !credentials.password.trim() || credentials.password.length > 256
      || /[\u0000-\u001f\u007f]/u.test(credentials.username)
      || /[\u0000-\u001f\u007f]/u.test(credentials.password)) {
      throw new Error('OTA_CLOUD_LOGIN_CREDENTIALS_INVALID')
    }
  }
  return body
}
export const validateCloudInput = (input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('OTA_CLOUD_INPUT_INVALID')
  const exact = (...keys) => Object.keys(input).sort().join(',') === ['type', ...keys].sort().join(',')
  const point = p => p && Object.keys(p).sort().join(',') === 'x,y'
    && Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.y >= 0
    && p.x < CLOUD_VIEWPORT.width && p.y < CLOUD_VIEWPORT.height
  let valid = false
  if (input.type === 'pointer') valid = exact('points') && Array.isArray(input.points)
    && input.points.length >= 1 && input.points.length <= 100 && input.points.every(point)
  if (input.type === 'text') valid = exact('text') && typeof input.text === 'string'
    && input.text.length > 0 && input.text.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(input.text)
  if (input.type === 'key') valid = exact('key')
    && ['Tab', 'Enter', 'Backspace', 'Delete', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Control+A'].includes(input.key)
  if (input.type === 'scroll') valid = exact('delta') && Number.isInteger(input.delta) && Math.abs(input.delta) <= 700
  if (!valid) throw new Error('OTA_CLOUD_INPUT_INVALID')
  return input
}
