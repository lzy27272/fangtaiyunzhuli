import { fliggyControlledLoginPolicy, fliggyLoginSelectors } from '../../uat/fliggy-controlled-login.mjs'
import { fliggyTrafficBindingFor } from '../../uat/fliggy-traffic-bindings.mjs'
import { projectFliggyOperatingResponse } from './fliggy-operating-projection.mjs'

const PORTAL = fliggyControlledLoginPolicy.portalUrl
const LOGIN_HOSTS = Object.freeze(['hotel.fliggy.com', 'login.taobao.com', 'pass.fliggy.com'])
const STATIC_HOSTS = Object.freeze(['g.alicdn.com', 'x.alicdn.com', 'o.alicdn.com', 'at.alicdn.com',
  'd5rgs9.tdum.alibaba.com', '4an2ri.tdum.alibaba.com', '6bc3vt.tdum.alibaba.com', 't9lel.tdum.alibaba.com',
  'polyfill.alicdn.com', 'img.alicdn.com'])
const SOURCE_HOST = 'h5api.m.fliggy.com'
const ORDER_API = 'mtop.taobao.hotel.ebooking.order.list.get'
const REVIEW_API = 'mtop.taobao.hotel.ebooking.review.list.get'
const ACCOUNT_SITE_API = 'mtop.trip.fuc.account.site.get'
const LEGACY_REVIEW_PATH = '/ebooking/review/guestReviewV3.do'
const TRAFFIC_PATH = '/ebooking/operation/board/queryTrafficInfo.do'
const LATEST_TIME_PATH = '/ebooking/operation/data/queryDataLatestTime.do'
const VERIFIED_OPERATING_READ_PATHS = new Set([TRAFFIC_PATH, LATEST_TIME_PATH])
const MAX_RESPONSE_BYTES = 512_000
const MAX_ROWS = 5_000
const nativeHotelId = value => typeof value === 'string' && /^[1-9]\d{0,15}$/u.test(value) ? value : null
const canonicalDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value)
  && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value

export const fliggyCloudCapability = Object.freeze({
  platformCode: 'FLIGGY',
  portalUrl: PORTAL,
  preLoginHosts: LOGIN_HOSTS,
  observedStaticHosts: STATIC_HOSTS,
  knownReadResponseHosts: Object.freeze(['hotel.fliggy.com', SOURCE_HOST]),
  automaticCollectionVerified: false,
  pendingEvidence: Object.freeze([
    'OFFICIAL_VISIBLE_HOTEL_ID_AND_NAME',
    'OFFICIAL_ORDER_MENU_AND_DATE_FILTER',
    'OFFICIAL_REVIEW_MENU_AND_PAGINATION',
    'LIVE_READ_RESPONSE_SCOPE_AND_SCHEMA',
  ]),
})

const safeUrl = value => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
      && (!url.port || url.port === '443') ? url : null
  } catch { return null }
}

// These paths loaded in an anonymous, fresh official login page on 2026-12-10.
const observedLoginStatic = url =>
  (url.hostname === 'g.alicdn.com' && (
    url.pathname === '/code/lib'
    || (url.pathname === '/' && [
      '??mtb/lib-promise/3.1.3/polyfillB.js,mtb/lib-windvane/3.0.7/windvane.js',
      '??/AWSC/AWSC/awsc.js,/sd/baxia/2.5.31/baxiaCommon.js',
    ].includes(url.search))
    || url.pathname === '/sd/ncpc/nc.js'
    || /^\/sd\/sufei\/\d+\.\d+\.\d+\/app\/common\/sufei-seed\.js$/u.test(url.pathname)
    || ['/AWSC/', '/sd/baxia/', '/sd/punish/', '/bsop-static/sufei-punish/', '/secdev/entry/', '/trace/trace/',
      '/mtb/lib-promise/', '/mtb/lib-windvane/', '/mtb/lib-flexible/', '/mtb/lib-mtop/']
      .some(prefix => url.pathname.startsWith(prefix))
    || ['/code/lib/', '/trip/one-cdn/', '/trip/hotel-ebk-login/',
      '/trip/sellerAntdCss/', '/code/npm/@ali/mini-login-embedder/']
      .some(prefix => url.pathname.startsWith(prefix))))
  || (url.hostname === 'polyfill.alicdn.com' && url.pathname === '/s/polyfill.min.js')
  || (url.hostname === 'img.alicdn.com' && url.pathname.startsWith('/imgextra/'))
  || (url.hostname === 'x.alicdn.com' && /^\/vip\/havana-nlogin\/\d+\.\d+\.\d+\/index\.(?:css|js)$/u.test(url.pathname))
  || (url.hostname === 'o.alicdn.com' && (url.pathname === '/seclab/f/index1.js'
    || url.pathname.startsWith('/secdev/storage-br/secaptcha/')))
  || (url.hostname === 'at.alicdn.com' && /^\/t\/(?:a\/font_583095_z60r28dimup|font_1465353706_4784257)\.(?:woff2?|ttf)$/u.test(url.pathname))

// Reviewed login dependencies only. Any new service or path needs an explicit review.
export function fliggyCloudNetworkAllowed(rawUrl, method = 'GET') {
  const url = safeUrl(rawUrl)
  if (!url || !['GET', 'POST', 'HEAD', 'OPTIONS'].includes(method)) return false
  // Observed after the official account-type step embeds the login form.
  if (url.hostname === 'havanalogin.taobao.com') return (method === 'GET'
    && ['/mini_login.htm', '//newlogin/login.do/_____tmd_____/punish',
      '/newlogin/login.do/_____tmd_____/slide', '//newlogin/login.do/_____tmd_____/slide',
      '/newlogin/login.do/_____tmd_____/punishTextFetch', '/newlogin/login.do/_____tmd_____/report'].includes(url.pathname))
    || (['POST', 'OPTIONS'].includes(method) && url.pathname === '/newlogin/login.do')
  if (url.hostname === 'main.m.tmall.com') return method === 'GET' && url.pathname === '/app/vip/h5-webapp/third-party-cookie.html'
  if (url.hostname === 'cf.aliyun.com') return method === 'GET' && url.pathname === '/nocaptcha/initialize.jsonp'
  if (url.hostname === 'ynuf.aliapp.org') return (method === 'GET' && url.pathname === '/w/wu.json')
    || (['POST', 'OPTIONS'].includes(method) && url.pathname === '/service/um.json')
  if (url.hostname === 'umdcv4.taobao.com') return ['POST', 'OPTIONS'].includes(method)
    && ['/repTw.json', '/repWd.json'].includes(url.pathname)
  // Official challenge retries rotate the SDK hostname within this reviewed service.
  if (/^[a-z0-9]{5,6}\.tdum\.alibaba\.com$/u.test(url.hostname)) return method === 'GET' && url.pathname === '/dss.js'
  if (STATIC_HOSTS.includes(url.hostname)) return method === 'GET' && observedLoginStatic(url)
  if (![...LOGIN_HOSTS, SOURCE_HOST].includes(url.hostname)) return false
  const action = `${url.pathname} ${url.searchParams.get('api') ?? ''}`
  if (/(?:refund|cancelOrder|confirmOrder|acceptOrder|rejectOrder|replyComment|savePrice|updatePrice|setRoomStatus|modifyInventory|delete|publishReview)/iu.test(action)) return false
  if (url.hostname === SOURCE_HOST) {
    const apis = url.searchParams.getAll('api')
    if (apis.length > 1) return false
    const api = apis[0] ?? null
    if (url.pathname === `/h5/${ACCOUNT_SITE_API}/1.0/`) {
      return ['POST', 'OPTIONS'].includes(method) && (api === null || api === ACCOUNT_SITE_API)
    }
    if (method !== 'GET' || !api) return false
    return (api === ORDER_API || api === REVIEW_API)
      && url.pathname.toLowerCase() === `/h5/${api}/1.0/`
  }
  if (url.pathname === LEGACY_REVIEW_PATH) return ['GET', 'POST'].includes(method)
  if (url.hostname === 'hotel.fliggy.com' && method === 'POST'
    && !/\b(?:login|auth|passport)\b/iu.test(url.pathname)) return false
  return true
}

const loginInputVisible = async page => {
  for (const selector of [...fliggyLoginSelectors.username, ...fliggyLoginSelectors.password]) {
    if (await page.locator(selector).first().isVisible().catch(() => false)) return true
  }
  return false
}

const OPERATING_PAGE = 'https://hotel.fliggy.com/ebooking/hotelBaseInfoUv.htm#/ebk-sycm/dataCenter/operatingData'
const trafficBinding = pilot => pilot?.platformCode === 'FLIGGY' && pilot.store?.code === '009'
  ? fliggyTrafficBindingFor({ tenantId: pilot.tenantId, hotelId: pilot.hotelId,
    hotelCode: pilot.store.code, collectionEnabled: true }) : null
export const fliggyTrafficEnabled = pilot => Boolean(trafficBinding(pilot))
const atBoard = page => page.url() === OPERATING_PAGE && page.mainFrame().url() === OPERATING_PAGE
const visibleText = (page, name) => page.getByText(name, { exact: true }).filter({ visible: true })

// A matching name in a store switcher, a recommendation or a hidden panel is not a selection.
const assertHotelHeading = async (page, trusted) => {
  const url = safeUrl(page.url())
  if (url?.origin !== 'https://hotel.fliggy.com' || !url.pathname.startsWith('/ebooking/')
    || /\b(?:login|captcha|punish)\b/iu.test(url.pathname)) throw new Error('FLIGGY_DATA_SCOPE_UNVERIFIED')
  const heading = visibleText(page, trusted.propertyName)
  if (await heading.count() !== 1 || !await heading.evaluate(element => {
    const rectangle = element.getBoundingClientRect()
    return rectangle.height > 0 && rectangle.width > 0 && rectangle.top >= 0
      && rectangle.top < window.innerHeight / 3 && rectangle.right > 0 && rectangle.left < window.innerWidth
      && !element.closest('[role="dialog"], [role="listbox"], [role="option"], [role="menu"], tr, [aria-hidden="true"]')
  }, undefined, { timeout: 1800 })) throw new Error('FLIGGY_DATA_SCOPE_UNVERIFIED')
}

const trafficControls = async (page, trusted) => {
  if (!atBoard(page)) {
    await assertHotelHeading(page, trusted)
    const menu = visibleText(page, '经营数据')
    if (!await menu.count()) await visibleText(page, '数据中心').click({ timeout: 2500 })
    await menu.click({ timeout: 3500 })
    await page.waitForURL(OPERATING_PAGE, { timeout: 5000 })
  }
  if (!atBoard(page)) throw new Error('FLIGGY_DATA_SCOPE_UNVERIFIED')
  await assertHotelHeading(page, trusted)
  const tab = page.getByRole('tab', { name: '流量数据', exact: true })
  if (await tab.getAttribute('aria-selected', { timeout: 3500 }) !== 'true') {
    await tab.click({ timeout: 3000 })
  }
  const anchor = visibleText(page, '流量数据概览')
  await anchor.waitFor({ state: 'visible', timeout: 4500 })
  let panel = anchor
  for (let i = 0; i < 7; i++) {
    panel = panel.locator('..')
    const radio = name => panel.getByRole('radio', { name, exact: true })
    if (await panel.getByRole('radio').count() !== 4) continue
    const choices = ['今日', '昨日', '近7天', '近30天'].map(radio)
    if ((await Promise.all(choices.map(item => item.count()))).every(count => count === 1)) {
      return { panel, tab, choices }
    }
  }
  throw new Error('FLIGGY_DATA_PAGE_UNVERIFIED')
}

// Associate each response with a request that started on this page during this exact UI change.
const readTrafficPair = async (page, trusted, controls) => {
  if (!atBoard(page)) throw new Error('FLIGGY_DATA_SCOPE_UNVERIFIED')
  const [today, yesterday] = controls.choices
  if (await today.isChecked({ timeout: 1800 })) {
    await yesterday.click({ timeout: 3000 })
    if (!await yesterday.isChecked({ timeout: 1800 })) throw new Error('FLIGGY_DATA_PERIOD_UNVERIFIED')
  }
  if (!atBoard(page) || await today.isChecked({ timeout: 1800 })) throw new Error('FLIGGY_DATA_PERIOD_UNVERIFIED')
  await assertHotelHeading(page, trusted)
  const fresh = new WeakSet()
  let scopeChanged = false
  const onRequest = request => {
    try {
      const url = safeUrl(request.url())
      if (!url || request.frame() !== page.mainFrame() || !atBoard(page)
        || !['xhr', 'fetch'].includes(request.resourceType())
        || observedKind(url, request.method()) !== 'OPERATING') return
      const ids = url.searchParams.getAll('hid')
      if (ids.length !== 1 || ids[0] !== trusted.nativeHotelId) { scopeChanged = true; return }
      if (url.searchParams.get('dateSelectorType') === '0') fresh.add(request)
    } catch { /* A detached frame cannot prove the selected hotel. */ }
  }
  const read = async path => {
    const response = await page.waitForResponse(r => fresh.has(r.request())
        && safeUrl(r.url())?.pathname === path && r.request().url() === r.url()
        && (path === TRAFFIC_PATH || safeUrl(r.url()).searchParams.get('dataType') === '2'),
    { timeout: 7000 })
    const headers = response.headers()
    if (response.status() !== 200 || !/json/iu.test(headers['content-type'] ?? '')
      || Number(headers['content-length']) > MAX_RESPONSE_BYTES) throw new Error('FLIGGY_DATA_RESPONSE_UNVERIFIED')
    const body = await response.body()
    try {
      if (body.length > MAX_RESPONSE_BYTES) throw new Error('FLIGGY_DATA_RESPONSE_UNVERIFIED')
      return projectFliggyOperatingResponse({ requestUrl: response.url(), method: response.request().method(),
        httpStatus: response.status(), root: JSON.parse(body.toString('utf8')), expectedNativeHotelId: trusted.nativeHotelId })
    } finally { body.fill(0) }
  }
  page.on('request', onRequest)
  try {
    const [traffic, stamp] = await Promise.all([read(TRAFFIC_PATH), read(LATEST_TIME_PATH),
      today.click({ timeout: 3000 })])
    if (scopeChanged || !atBoard(page)) throw new Error('FLIGGY_DATA_SCOPE_MISMATCH')
    await assertHotelHeading(page, trusted)
    if (traffic.kind !== 'TRAFFIC' || stamp.kind !== 'LATEST_TIME' || [traffic, stamp].some(item =>
      item.period !== 'TODAY' || item.nativeHotelId !== trusted.nativeHotelId)
      || await controls.tab.getAttribute('aria-selected', { timeout: 2000 }) !== 'true' || !await today.isChecked({ timeout: 1800 })
      || (await Promise.all(controls.choices.slice(1).map(item => item.isChecked({ timeout: 1800 })))).some(Boolean)) {
      throw new Error('FLIGGY_DATA_PERIOD_UNVERIFIED')
    }
    return { traffic, stamp }
  } finally { page.off('request', onRequest) }
}

const visibleStampMatches = async (panel, stamp) => {
  const label = stamp.updatedAt.slice(0, 16).replaceAll('-', '/').replace('T', ' ')
  let body
  for (let i = 0; i < 4; i++) {
    body = (await panel.innerText({ timeout: 1600 })).replace(/\s+/gu, ' ')
    if (body.includes('APP流量转化')) break
    panel = panel.locator('..')
  }
  const timestamps = [...body.matchAll(/数据更新时间\s*[：:]?\s*(\d{4}\/\d{2}\/\d{2} \d{2}:\d{2})/gu)]
  return timestamps.length === 1 && timestamps[0][1] === label
    && ['流量数据概览', 'APP流量转化', '浏览转化率', '预订转化率'].every(key => body.includes(key))
}

const shanghaiDay = date => new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 10)
const timely = (stamp, day, date) => {
  const age = date.getTime() - Date.parse(stamp.updatedAt)
  return stamp.dataDate === day && Number.isFinite(age) && age >= 0 && age <= 90 * 60_000
}

// A cloud scope assertion itself opens and verifies this panel. Use that exact read once,
// only during the caller's preflight. No sample survives into a later collection.
const activePreflights = new WeakMap()
const readDuringPreflight = async (page, trusted, assertScope) => {
  if (activePreflights.has(page)) throw new Error('FLIGGY_DATA_SCOPE_UNVERIFIED')
  const current = { nativeHotelId: trusted.nativeHotelId }
  activePreflights.set(page, current)
  try {
    await assertScope(true)
    if (current.read) return current.read
  } finally { activePreflights.delete(page) }
  const controls = await trafficControls(page, trusted)
  return { controls, ...await readTrafficPair(page, trusted, controls) }
}

// A URL parameter can be a useful candidate; it is never proof of the active hotel.
export async function inspectFliggyBinding(page, pilot) {
  const url = safeUrl(page?.url?.())
  if (url?.hostname !== 'hotel.fliggy.com' || !url.pathname.startsWith('/ebooking/')) {
    return { state: 'LOGIN_REQUIRED' }
  }
  if (/\b(?:login|captcha|punish)\b/iu.test(url.pathname)
    || await loginInputVisible(page)) return { state: 'LOGIN_REQUIRED' }
  const ids = url.searchParams.getAll('hid')
  const candidateId = ids.length === 1 ? nativeHotelId(ids[0]) : null
  const trusted = trafficBinding(pilot)
  if (trusted && (!ids.length || candidateId === trusted.nativeHotelId)) {
    try {
      const preflight = activePreflights.get(page)
      const controls = await trafficControls(page, trusted)
      const pair = await readTrafficPair(page, trusted, controls)
      if (preflight?.nativeHotelId === trusted.nativeHotelId && preflight === activePreflights.get(page)) {
        preflight.read = { controls, ...pair }
      }
      return { state: 'READY', nativeHotelId: trusted.nativeHotelId, propertyName: trusted.propertyName }
    } catch {
      if (safeUrl(page.url())?.origin !== 'https://hotel.fliggy.com'
        || /\b(?:login|captcha|punish)\b/iu.test(safeUrl(page.url()).pathname)
        || await loginInputVisible(page)) return { state: 'LOGIN_REQUIRED' }
    }
  }
  return {
    state: 'STORE_UNVERIFIED',
    reasonCode: 'OTA_FLIGGY_IDENTITY_PROOF_UNVERIFIED',
    ...(candidateId ? { candidate: { nativeHotelId: candidateId, propertyName: null } } : {}),
  }
}

const observedKind = (url, method) => {
  if (!fliggyCloudNetworkAllowed(url.href, method)) return null
  if (url.origin === 'https://hotel.fliggy.com' && method === 'GET'
    && VERIFIED_OPERATING_READ_PATHS.has(url.pathname)) return 'OPERATING'
  if (url.hostname === SOURCE_HOST) {
    const api = url.searchParams.get('api')
    return api === ORDER_API ? 'ORDER' : api === REVIEW_API ? 'REVIEW' : null
  }
  return url.hostname === 'hotel.fliggy.com' && url.pathname === LEGACY_REVIEW_PATH
    ? 'REVIEW' : null
}

// Pure projection of a response the official page already requested. No fetch, cookie or token access.
export function projectFliggyObservedResponse({ requestUrl, method = 'GET', requestBody = null,
  httpStatus, root, expectedNativeHotelId }) {
  const url = safeUrl(requestUrl)
  const kind = url && observedKind(url, method)
  if (!kind || httpStatus !== 200) throw new Error('FLIGGY_DATA_RESPONSE_UNVERIFIED')
  if (kind === 'OPERATING') return projectFliggyOperatingResponse({
    requestUrl, method, httpStatus, root, expectedNativeHotelId,
  })
  const expected = nativeHotelId(expectedNativeHotelId)
  if (!expected) throw new Error('FLIGGY_DATA_SCOPE_INVALID')
  let requestData
  try {
    const rawData = url.hostname === SOURCE_HOST ? url.searchParams.getAll('data') : null
    const form = url.hostname === SOURCE_HOST ? null : new URLSearchParams(requestBody ?? '')
    if (rawData && rawData.length !== 1) throw new Error('FLIGGY_DATA_SCOPE_UNVERIFIED')
    if (form && form.getAll('hid').length !== 1) throw new Error('FLIGGY_DATA_SCOPE_UNVERIFIED')
    requestData = url.hostname === SOURCE_HOST
      ? JSON.parse(rawData[0]) : Object.fromEntries(form)
  } catch { throw new Error('FLIGGY_DATA_SCOPE_UNVERIFIED') }
  if (!requestData || typeof requestData !== 'object' || Array.isArray(requestData)
    || nativeHotelId(String(requestData.hid ?? '')) !== expected) {
    throw new Error('FLIGGY_DATA_SCOPE_MISMATCH')
  }
  const pageNumber = Number(requestData.pageIndex ?? requestData.pageNo)
  if (!Number.isSafeInteger(pageNumber) || pageNumber < 1 || pageNumber > 500) {
    throw new Error('FLIGGY_DATA_PAGINATION_UNVERIFIED')
  }
  if (!root || typeof root !== 'object' || Array.isArray(root) || !root.data
    || typeof root.data !== 'object' || Array.isArray(root.data)) {
    throw new Error('FLIGGY_DATA_SHAPE_UNVERIFIED')
  }
  const success = url.hostname === SOURCE_HOST
    ? Array.isArray(root.ret) && root.ret.some(value => /^SUCCESS(?:::|$)/u.test(String(value)))
    : root.success === true
  if (!success) throw new Error('FLIGGY_DATA_BUSINESS_UNVERIFIED')
  const rows = kind === 'ORDER' ? root.data.orders
    : url.hostname === SOURCE_HOST ? root.data.reviews : root.data.rows
  const totalCount = root.data.totalCount
  if (!Array.isArray(rows) || rows.length > MAX_ROWS || !rows.every(row => row && typeof row === 'object' && !Array.isArray(row))
    || !Number.isSafeInteger(totalCount) || totalCount < 0 || totalCount > 1_000_000
    || rows.length > totalCount || typeof root.data.hasMore !== 'boolean') {
    throw new Error('FLIGGY_DATA_SHAPE_UNVERIFIED')
  }
  return {
    provider: 'FLIGGY', kind, nativeHotelId: expected, pageNumber,
    returnedCount: rows.length, totalCount, hasMore: root.data.hasMore,
    // Historical schema tests are not live evidence for business totals or a complete dataset.
    status: 'PARTIAL', reasonCode: 'FLIGGY_DATA_UI_AND_SCHEMA_UNVERIFIED',
  }
}

// Install before opening an official read-only page. Retains only whitelisted aggregates.
export function observeFliggyReadResponses(page, { expectedNativeHotelId }) {
  const expected = nativeHotelId(expectedNativeHotelId)
  if (!expected || typeof page?.on !== 'function' || typeof page?.off !== 'function') {
    throw new Error('FLIGGY_DATA_SCOPE_INVALID')
  }
  const summaries = []
  let closed = false
  const handler = async response => {
    if (closed) return
    try {
      const request = response.request()
      const url = safeUrl(response.url())
      const frameUrl = safeUrl(request.frame().url())
      if (!url || !observedKind(url, request.method()) || response.status() !== 200
        || frameUrl?.hostname !== 'hotel.fliggy.com'
        || !frameUrl.pathname.startsWith('/ebooking/')) return
      const length = Number(response.headers()['content-length'])
      if (Number.isFinite(length) && length > MAX_RESPONSE_BYTES) return
      const body = await response.body()
      if (closed || !body || body.length > MAX_RESPONSE_BYTES) return
      const summary = projectFliggyObservedResponse({
        requestUrl: response.url(), method: request.method(), requestBody: request.postData(),
        httpStatus: response.status(), root: JSON.parse(body.toString('utf8')),
        expectedNativeHotelId: expected,
      })
      summaries.push(summary)
      if (summaries.length > 500) summaries.shift()
    } catch { /* Ignore unverified and incomplete responses; never log raw platform data. */ }
  }
  page.on('response', handler)
  return Object.freeze({
    snapshot: () => summaries.map(summary => ({ ...summary })),
    close: () => { closed = true; page.off('response', handler); summaries.length = 0 },
  })
}

export async function collectFliggyData({ page, pilot, binding, assertScope,
  businessDate, now = () => new Date() }) {
  if (!canonicalDate(businessDate)) throw new Error('FLIGGY_DATA_DATE_INVALID')
  const expected = nativeHotelId(binding?.nativeHotelId)
  if (binding?.state !== 'READY' || !expected
    || typeof binding.propertyName !== 'string' || !binding.propertyName.trim()) {
    throw new Error('FLIGGY_DATA_BINDING_UNVERIFIED')
  }
  const trusted = trafficBinding(pilot)
  if (!trusted || trusted.nativeHotelId !== expected || trusted.propertyName !== binding.propertyName
    || typeof assertScope !== 'function') {
    throw new Error('FLIGGY_DATA_SCOPE_UNVERIFIED')
  }
  if (businessDate !== shanghaiDay(now())) throw new Error('FLIGGY_DATA_DATE_INVALID')
  try {
    const { controls, traffic, stamp } = await readDuringPreflight(page, trusted, assertScope)
    if (!timely(stamp, businessDate, now())) throw new Error('FLIGGY_DATA_TIME_UNVERIFIED')
    let matched = false
    for (let attempt = 0; attempt < 8; attempt++) {
      if (await visibleStampMatches(controls.panel, stamp)) { matched = true; break }
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    if (!matched) throw new Error('FLIGGY_DATA_TIME_UNVERIFIED')
    await assertHotelHeading(page, trusted)
    if (!atBoard(page) || !await controls.choices[0].isChecked({ timeout: 1800 })) {
      throw new Error('FLIGGY_DATA_PERIOD_UNVERIFIED')
    }
    await assertScope()
    const completed = now()
    if (!atBoard(page) || shanghaiDay(completed) !== businessDate) throw new Error('FLIGGY_DATA_SCOPE_UNVERIFIED')
    if (!timely(stamp, businessDate, completed)) throw new Error('FLIGGY_DATA_TIME_UNVERIFIED')
    return { status: 'PARTIAL', completedAt: completed.toISOString(), readyForAlerts: false,
      datasets: { FLIGGY_TRAFFIC: { businessDate, sourceUpdatedAt: stamp.updatedAt,
        data: { metrics: traffic.metrics } } }, missing: ['orders', 'reviews'] }
  } catch (error) {
    if (/^(?:FLIGGY_DATA|OTA_CLOUD)_[A-Z_0-9]+$/u.test(error?.message)) throw error
    throw new Error('FLIGGY_DATA_PAGE_UNVERIFIED')
  }
}

export const fliggyCloudReaderLimits = Object.freeze({ maxResponseBytes: MAX_RESPONSE_BYTES, maxRows: MAX_ROWS })
