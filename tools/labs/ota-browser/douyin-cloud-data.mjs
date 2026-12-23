import { summarizeDouyinOrderJson, summarizeDouyinReviewJson } from '../../uat/ota-source-collector.mjs'

export const DOUYIN_CLOUD_PORTAL = 'https://life.douyin.com/'
const ORIGIN = 'https://life.douyin.com'
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const HOME_PATH = '/p/home'
const HOME_DATA_PATH = '/napi/core/v1/dynamic/web/get_dynamic_home'
const HOME_SCOPE_KEYS = new Set(['groupid', 'life_biz_view_id', 'life_account_biz_ids'])
const ROUTES = Object.freeze({
  REVIEW: Object.freeze({ path: '/life/infra/v1/review/get_review_list/', method: 'GET' }),
  ORDER: Object.freeze({ path: '/life/trade_view/v1/workbench/book/query/list', method: 'POST' }),
})
const SUMMARY_ERROR_CODES = new Set([
  'OTA_DOUYIN_ORDER_BUSINESS_ERROR', 'OTA_DOUYIN_ORDER_SCHEMA_UNRECOGNIZED',
  'OTA_DOUYIN_REVIEW_BUSINESS_ERROR', 'OTA_DOUYIN_REVIEW_SCHEMA_UNRECOGNIZED',
])

const safeUrl = raw => {
  try {
    const url = new URL(raw)
    return url.origin === ORIGIN && !url.username && !url.password && (!url.port || url.port === '443') ? url : null
  } catch { return null }
}
const poiId = value => typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) ? value : null
const normalizedName = value => typeof value === 'string'
  ? value.trim().replace(/\s+/gu, '').replace(/[()]/gu, character => character === '(' ? '（' : '）') : ''
const validName = value => typeof value === 'string' && value.length <= 160
  && !/[<>\u0000-\u001f\u007f]/u.test(value) && Boolean(normalizedName(value))
const safeSelectedName = value => validName(value) && /酒店|宾馆|旅馆|民宿|hotel/iu.test(value)
  && !/(?:1[3-9]\d{9}|\d{5,}|@|https?:|token|cookie|password|密码|账号|手机号|验证码|水印|住客|联系人)/iu.test(value)
const safeSelectedId = value => poiId(value) && !/^1[3-9]\d{9}$/.test(value)
const homeScope = page => {
  const url = safeUrl(page?.url?.())
  if (!url || url.pathname !== HOME_PATH || url.hash || page?.mainFrame?.()?.url?.() !== page.url()) return null
  if (![...url.searchParams].every(([key, value]) => HOME_SCOPE_KEYS.has(key)
    && url.searchParams.getAll(key).length === 1 && value.length <= 512
    && !/[\u0000-\u001f\u007f]/u.test(value))) return null
  return url
}

export const douyinSelectedPoiFromJson = root => {
  const selected = root?.data?.pageInfo?.data?.DefaultSelectPoi
  if (!selected || typeof selected !== 'object' || Array.isArray(selected)) return null
  const name = typeof selected.PoiName === 'string' ? selected.PoiName.trim() : ''
  if (selected.PoiId == null || selected.PoiId === '' || selected.PoiId === '0'
    || selected.PoiId === 0 || /^全部(?:门店|酒店)?$/.test(name)) return null
  return safeSelectedId(selected.PoiId) && safeSelectedName(name)
    ? { poiId: selected.PoiId, propertyName: name } : null
}

const visibleSelectedPoi = async (page, name) => page.evaluate(expected => {
  const wanted = expected.replace(/\s+/gu, '')
  const sensitive = /(?:1[3-9]\d{9}|\d{5,}|@|https?:|token|cookie|password|密码|账号|手机号|验证码|水印|住客|联系人)/iu
  const nodes = [...document.querySelectorAll('header,header *,[role="banner"],[role="banner"] *,[class*="hotel"],[class*="hotel"] *,[class*="store"],[class*="store"] *,[class*="shop"],[class*="shop"] *,[class*="poi"],[class*="poi"] *')].slice(0, 2400)
  return nodes.some(element => {
    if (!element.getClientRects().length || element.closest('[class*="watermark"],[class*="Watermark"]')) return false
    const style = getComputedStyle(element)
    if (style.visibility !== 'visible' || style.display === 'none') return false
    const direct = [...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE)
      .map(node => node.textContent ?? '').join(' ')
    const text = (direct || (element.childElementCount === 0 ? element.textContent : '')).trim()
    return text.length <= 160 && !sensitive.test(text) && text.replace(/\s+/gu, '') === wanted
  })
}, name).catch(() => false)

const observeSelectedPoi = async page => {
  const initial = homeScope(page)
  if (!initial || typeof page?.on !== 'function' || typeof page?.off !== 'function'
    || typeof page?.reload !== 'function') return null
  const fresh = new WeakSet()
  let active = true, navigating = false, started = false, timer, resolveSelection
  const selection = new Promise(resolve => { resolveSelection = resolve })
  const deadline = new Promise(resolve => { timer = setTimeout(() => resolve(null), 8000) })
  const onRequest = request => {
    if (!active || !started) return
    try {
      const url = safeUrl(request.url())
      if (!url || request.frame() !== page.mainFrame()) return
      if (url.pathname === HOME_PATH && request.isNavigationRequest()) navigating = true
      else if (navigating && url.pathname === HOME_DATA_PATH && request.method() === 'POST'
        && ['fetch', 'xhr'].includes(request.resourceType())) fresh.add(request)
    } catch { /* Detached or service-worker requests cannot establish identity. */ }
  }
  const onResponse = response => {
    if (!active) return
    try {
      const url = safeUrl(response.url()), request = response.request()
      if (!url || url.pathname !== HOME_DATA_PATH || !fresh.has(request)
        || request.frame() !== page.mainFrame() || response.status() !== 200
        || !/\bjson\b/iu.test(response.headers()['content-type'] ?? '')
        || Number(response.headers()['content-length'] ?? 0) > MAX_RESPONSE_BYTES) return
    } catch { return }
    void (async () => {
      let bytes
      try {
        bytes = await response.body()
        if (bytes.length > MAX_RESPONSE_BYTES) return
        const selected = douyinSelectedPoiFromJson(JSON.parse(bytes.toString('utf8')))
        if (active && selected) resolveSelection(selected)
      } catch { /* Unknown response shape remains unverified. */ }
      finally { bytes?.fill(0) }
    })()
  }
  page.on('request', onRequest)
  page.on('response', onResponse)
  try {
    started = true
    const reloaded = await Promise.race([
      page.reload({ waitUntil: 'domcontentloaded', timeout: 8000 })
        .then(() => true, () => false), deadline,
    ])
    if (reloaded !== true) return null
    const selected = await Promise.race([selection, deadline])
    if (!selected || homeScope(page)?.search !== initial.search) return null
    // The official home can render the selected store about 2.5 seconds after its data response.
    const visibleUntil = Date.now() + 4000
    do {
      if (await visibleSelectedPoi(page, selected.propertyName)) {
        return homeScope(page)?.search === initial.search ? selected : null
      }
      if (Date.now() >= visibleUntil || homeScope(page)?.search !== initial.search) return null
      await new Promise(resolve => setTimeout(resolve, 300))
    } while (true)
  } finally {
    active = false
    page.off('request', onRequest)
    page.off('response', onResponse)
    clearTimeout(timer)
  }
}

// First-party read/navigation boundary only. Login POSTs and cross-host resources need
// their own observed, exact allowlist before the interactive browser is enabled.
export const douyinCloudFirstPartyAllowed = (raw, method = 'GET') => {
  const url = safeUrl(raw)
  if (!url || /(?:refund|cancel|confirm|accept|reject|reply|save|update|delete|modify|price|inventory)/iu.test(url.pathname)) return false
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true
  return method === 'POST' && url.pathname === ROUTES.ORDER.path
}

// Exact dependencies observed on the official anonymous login page, 2026-12-10.
export const douyinCloudNetworkAllowed = (raw, method = 'GET') => {
  let url
  try { url = new URL(raw) } catch { return false }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false
  if (douyinCloudFirstPartyAllowed(raw, method)) return true
  const staticHosts = ['lf-life-service-merchant.bytecdn.com', 'lf3-static.bytednsdoc.com',
    'lf-cdn-tos.bytescm.com', 'lf-c-flwb.bytetos.com', 'unpkg.byted-static.com']
  if (staticHosts.includes(url.hostname)) return method === 'GET'
  if (url.hostname === 'sso.oceanengine.com' && url.pathname === '/ttwid/union/register/callback/') return method === 'GET'
  if (url.hostname === 'sso.oceanengine.com' && url.pathname === '/account_login/v2/') return ['POST', 'OPTIONS'].includes(method)
  if (url.hostname === 'life.douyin.com' && [
    '/napi/v1/common/get_tcc_config', '/napi/core/v1/dynamic/web/get_dynamic_home',
    '/life/trade_view/v1/common/get/permission', '/napi/v1/web/home/get_user_std_roles',
  ].includes(url.pathname)) return ['POST', 'OPTIONS'].includes(method)
  const authPaths = { 'life.douyin.com': ['/ttwid/check/', '/passport/ticket_guard/get_client_cert/',
    '/life/gate/v2/collaborator/get_area_code', '/ttwid/report_fingerprint/'],
    'sso.oceanengine.com': ['/check_login/', '/ttwid/check/'],
    'mssdk.bytedance.com': ['/web/r/token', '/web/report'],
    'ttwid.bytedance.com': ['/ttwid/union/register/'] }
  return ['GET', 'POST', 'OPTIONS', 'HEAD'].includes(method)
    && Boolean(authPaths[url.hostname]?.includes(url.pathname))
}

// The selected store must come from the official home response and the same visible page.
// The manager still requires an explicit bind before this candidate can be saved.
export const inspectDouyinBinding = async page => {
  const url = safeUrl(page?.url?.())
  if (!url || url.pathname === '/p/login') return { state: 'LOGIN_REQUIRED' }
  const selected = await observeSelectedPoi(page)
  return selected ? { state: 'READY', ...selected } : { state: 'STORE_UNVERIFIED' }
}

// Read only the six public business totals in the selected store's Today panel.
// The home identity check reloads the page, so read all fields in one DOM snapshot.
const homeFields = [
  ['成交金额', 'dealAmount', true], ['成交间夜', 'dealRoomNights', false],
  ['核销金额', 'redeemedAmount', true], ['核销间夜', 'redeemedRoomNights', false],
  ['退款金额', 'refundAmount', true], ['商品访问人数', 'productVisitors', false],
]
const readDouyinHomePanel = async page => page.getByText('经营数据', { exact: true }).evaluate(title => {
  const visible = node => node && node.getClientRects().length > 0 && getComputedStyle(node).visibility === 'visible'
  const active = button => visible(button) && /__item--active--/.test(button.closest('li')?.className ?? '')
  if (!active(title)) return null
  let panel = title
  for (let level = 0; level < 7; level++) {
    panel = panel.parentElement
    if (!panel || panel.tagName === 'BODY') break
    const today = [...panel.querySelectorAll('li > button')].filter(node => node.innerText.trim() === '今天' && active(node))
    if (today.length !== 1) continue
    const cards = [...panel.querySelectorAll('span[class*="DataOverview"][class*="__item__label--"]')]
      .filter(node => visible(node) && visible(node.nextElementSibling))
    if (!cards.length) continue
    const stamps = panel.innerText.split('\n').map(v => v.trim()).filter(v => /^\d{1,2}:\d{2}\s*更新$/u.test(v))
    if (stamps.length !== 1 || cards.length !== 6) return null
    return { period: '今天', stamp: stamps[0], values: cards.map(node =>
      [node.innerText.trim().slice(0, 20), node.nextElementSibling.innerText.trim()]) }
  }
  return null
}, undefined, { timeout: 2200 }).catch(() => null)

export const projectDouyinHome = (panel, observedAt) => {
  const stamp = /^([01]?\d|2[0-3]):([0-5]\d)\s*更新$/u.exec(panel?.stamp ?? '')
  if (!stamp || panel.period !== '今天' || !Array.isArray(panel.values) || panel.values.length !== homeFields.length
    || !panel.values.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(v => typeof v === 'string'))) {
    throw new Error('DOUYIN_DATA_HOME_UNVERIFIED')
  }
  const businessDate = new Date(observedAt.getTime() + 8 * 3600000).toISOString().slice(0, 10)
  const source = new Date(businessDate + 'T' + stamp[1].padStart(2, '0') + ':' + stamp[2] + ':00+08:00')
  const age = observedAt.getTime() - source.getTime()
  if (age < 0 || age > 90 * 60000) throw new Error('DOUYIN_DATA_HOME_STALE')
  const fields = new Map(panel.values), data = {}
  for (const [label, key, currency] of homeFields) {
    const raw = fields.get(label)
    if (raw === undefined || (currency && !/^[¥￥]/u.test(raw))) throw new Error('DOUYIN_DATA_HOME_UNVERIFIED')
    const digits = currency ? raw.replace(/^[¥￥]\s*/u, '') : raw
    if (!/^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d{1,2})?$/u.test(digits)
      || (!currency && digits.includes('.'))) throw new Error('DOUYIN_DATA_HOME_UNVERIFIED')
    const value = Number(digits.replaceAll(',', ''))
    if (value > Number.MAX_SAFE_INTEGER / 100) throw new Error('DOUYIN_DATA_HOME_UNVERIFIED')
    data[key] = value
  }
  return { businessDate, sourceUpdatedAt: source.toISOString(), data }
}

export const collectDouyinHome = async ({ page, binding, assertScope, now = () => new Date() }) => {
  if (!safeSelectedId(binding?.poiId) || !safeSelectedName(binding?.propertyName) || typeof assertScope !== 'function') {
    throw new Error('DOUYIN_DATA_BINDING_UNVERIFIED')
  }
  await assertScope()
  const initial = homeScope(page)
  if (!initial) throw new Error('DOUYIN_DATA_SCOPE_UNVERIFIED')
  let previous
  for (let attempt = 0; attempt < 10; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 350))
    if (homeScope(page)?.href !== initial.href || !await visibleSelectedPoi(page, binding.propertyName)) {
      throw new Error('DOUYIN_DATA_SCOPE_MISMATCH')
    }
    const panel = await readDouyinHomePanel(page)
    if (panel && previous && JSON.stringify(panel) === JSON.stringify(previous)) {
      const observed = now()
      const data = projectDouyinHome(panel, observed)
      if (homeScope(page)?.href !== initial.href) throw new Error('DOUYIN_DATA_SCOPE_MISMATCH')
      await assertScope()
      if (homeScope(page)?.href !== initial.href
        || new Date(now().getTime() + 8 * 3600000).toISOString().slice(0, 10) !== data.businessDate) {
        throw new Error('DOUYIN_DATA_SCOPE_UNVERIFIED')
      }
      return { status: 'PARTIAL', completedAt: observed.toISOString(), readyForAlerts: false,
        datasets: { DOUYIN_HOME: data }, missing: ['orders', 'reviews'] }
    }
    previous = panel
  }
  throw new Error('DOUYIN_DATA_HOME_UNVERIFIED')
}

export const douyinCloudDataRequest = (response, page, expectedPoiId) => {
  const request = response?.request?.()
  const url = safeUrl(response?.url?.())
  if (!url || !request || request.frame?.() !== page?.mainFrame?.()) return null
  const kind = Object.keys(ROUTES).find(key => ROUTES[key].path === url.pathname
    && ROUTES[key].method === request.method?.())
  if (!kind) return null
  const ids = url.searchParams.getAll('poi_id')
  if (!poiId(expectedPoiId) || ids.length !== 1 || !poiId(ids[0])) {
    throw new Error('DOUYIN_DATA_SCOPE_UNVERIFIED')
  }
  if (ids[0] !== expectedPoiId) throw new Error('DOUYIN_DATA_SCOPE_MISMATCH')
  return kind
}

const assertBound = async ({ page, binding, inspect, assertScope }) => {
  await assertScope()
  if (!poiId(binding?.poiId) || !validName(binding?.propertyName)) {
    throw new Error('DOUYIN_DATA_BINDING_UNVERIFIED')
  }
  const observed = await inspect(page)
  if (observed?.state !== 'READY' || !poiId(observed.poiId)
    || !validName(observed.propertyName)) throw new Error('DOUYIN_DATA_BINDING_UNVERIFIED')
  if (observed.poiId !== binding.poiId
    || normalizedName(observed.propertyName) !== normalizedName(binding.propertyName)) {
    throw new Error('DOUYIN_DATA_SCOPE_MISMATCH')
  }
  await assertScope()
}

// `trigger` must perform an observed, read-only official UI action and resolve after its
// natural page responses. No guessed API call, copied request body, or browser credential read.
// The result is page-level evidence only; pagination and business-period totals remain unverified.
export const collectDouyinData = async ({ page, binding, assertScope, trigger,
  inspect = inspectDouyinBinding, now = () => new Date() } = {}) => {
  if (typeof page?.on !== 'function' || typeof page?.off !== 'function'
    || typeof assertScope !== 'function' || typeof trigger !== 'function') {
    throw new Error('DOUYIN_DATA_PAGE_ACTION_REQUIRED')
  }
  await assertBound({ page, binding, inspect, assertScope })
  const startedAt = now().toISOString(), pending = new Set(), pages = { ORDER: [], REVIEW: [] }, failures = []
  const onResponse = response => {
    const task = (async () => {
      const kind = douyinCloudDataRequest(response, page, binding.poiId)
      if (!kind) return
      await assertBound({ page, binding, inspect, assertScope })
      if (response.status() === 401 || response.status() === 403) throw new Error('DOUYIN_DATA_LOGIN_REQUIRED')
      if (response.status() !== 200 || !/json/iu.test(response.headers()['content-type'] ?? '')) {
        throw new Error('DOUYIN_DATA_PROVIDER_REJECTED')
      }
      if (Number(response.headers()['content-length']) > MAX_RESPONSE_BYTES) {
        throw new Error('DOUYIN_DATA_RESPONSE_TOO_LARGE')
      }
      const bytes = await response.body()
      if (bytes.length > MAX_RESPONSE_BYTES) throw new Error('DOUYIN_DATA_RESPONSE_TOO_LARGE')
      let root
      try { root = JSON.parse(bytes.toString('utf8')) }
      catch { throw new Error('DOUYIN_DATA_SCHEMA_UNRECOGNIZED') }
      const projected = kind === 'REVIEW' ? summarizeDouyinReviewJson(root) : summarizeDouyinOrderJson(root)
      await assertBound({ page, binding, inspect, assertScope })
      pages[kind].push({ returnedCount: projected.recordCount,
        reportedTotal: projected.providerDataset.totalCount,
        hasMore: projected.providerDataset.hasMore })
    })().catch(error => {
      const code = SUMMARY_ERROR_CODES.has(error?.message)
        ? error.message.replace('OTA_DOUYIN_', 'DOUYIN_DATA_') : error?.message
      failures.push(code?.startsWith('DOUYIN_DATA_') ? code : 'DOUYIN_DATA_READ_FAILED')
    })
    pending.add(task)
    void task.finally(() => pending.delete(task))
  }
  page.on('response', onResponse)
  try {
    await trigger(page)
    await Promise.all([...pending])
    await assertBound({ page, binding, inspect, assertScope })
  } finally { page.off('response', onResponse) }
  if (failures.length) throw new Error(failures[0])
  const datasets = Object.fromEntries(Object.entries(pages).map(([kind, rows]) => [kind, {
    status: 'UNVERIFIED', observedPageCount: rows.length,
    observedRowCount: rows.reduce((sum, row) => sum + row.returnedCount, 0),
    reportedTotals: [...new Set(rows.map(row => row.reportedTotal).filter(Number.isSafeInteger))],
    paginationComplete: false, issue: rows.length ? 'DOUYIN_DATA_PAGINATION_UNVERIFIED' : 'DOUYIN_DATA_RESPONSE_MISSING',
  }]))
  return { version: 1, platformCode: 'DOUYIN', poiId: binding.poiId, propertyName: binding.propertyName,
    startedAt, completedAt: now().toISOString(), status: 'UNVERIFIED', datasets,
    readyForAlerts: false }
}
