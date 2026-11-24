import { MEITUAN_DATA_RECIPES } from './meituan-data-contract.mjs'
import { setTimeout as delay } from 'node:timers/promises'

const EBOOKING = 'https://eb.meituan.com'
const MERCHANT = 'https://me.meituan.com'
const WORKBENCH = '/ebooking/new-workbench/index.html'
const DATA_CENTER = '/newhb-sub-app/data-center-pc/'
const SHELL = '/ebooking/merchant/ebIframe'
const MAX_RESPONSE = 512_000
const MAX_PROPERTIES = 500
const observers = new WeakMap()

const definitions = {
  workbench: {
    directory: '/api/v1/ebooking/common/pois',
    selector: '.poi .poi-name-wrap .poi-name',
    scopeReads: [
      '/api/v1/ebooking/workbench/v2/getModuleList',
      '/api/v1/ebooking/guidance/whitelistJudgment',
      '/api/shepherdGw/bizDatacenter/hotel/eb/dataCenter/workbench/simple',
    ],
  },
  dataCenter: {
    directory: '/api/v1/ebooking/common/poisNew',
    selector: 'p.only-poi, div.ml-16 > div[class~="text-20"][class~="font-medium"]',
    scopeReads: [
      MEITUAN_DATA_RECIPES.business.path, MEITUAN_DATA_RECIPES.flow.path,
      '/api/shepherdGw/bizDatacenter/hotel/eb/dataCenter/workbench/notices',
    ],
  },
}

const safeUrl = raw => {
  try {
    const url = new URL(raw)
    return !url.username && !url.password ? url : null
  } catch { return null }
}
const contextFor = url => url?.origin === EBOOKING
  ? url.pathname === WORKBENCH ? definitions.workbench
    : url.pathname.startsWith(DATA_CENTER) ? definitions.dataCenter : null
  : null
const propertyId = value => {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value
  return typeof text === 'string' && /^[1-9]\d{0,15}$/.test(text) ? text : null
}
const nameKey = value => typeof value === 'string'
  ? value.replace(/\s+/g, '').replace(/[()]/g, character => character === '(' ? '（' : '）')
  : ''
const bounded = async task => {
  const controller = new AbortController()
  try {
    return await Promise.race([task, delay(2_500, null, { signal: controller.signal })])
  } catch { return null } finally { controller.abort() }
}

async function activeFrame(frame) {
  for (let current = frame; current.parentFrame(); current = current.parentFrame()) {
    const ancestor = safeUrl(current.parentFrame().url())
    if (![EBOOKING, MERCHANT].includes(ancestor?.origin)) return false
    const owner = await bounded(current.frameElement())
    if (!owner) return false
    try {
      if (!await bounded(owner.isVisible())) return false
    } finally { void owner.dispose().catch(() => {}) }
  }
  return true
}

function projectMerchantDirectory(root, request) {
  const rows = root?.data?.poiList
  if (root?.status !== 0 || !Array.isArray(rows) || rows.length > MAX_PROPERTIES) return null
  const allowedPartners = request.searchParams.getAll('partnerId')
  const requestedPartner = propertyId(allowedPartners[0])
  if (allowedPartners.length > 1 || (allowedPartners.length && !requestedPartner)) return null
  return rows.flatMap(row => {
    const poiId = propertyId(row?.poiId)
    const partnerId = propertyId(row?.partnerId)
    const propertyName = typeof row?.poiName === 'string' ? row.poiName.trim() : ''
    if (!poiId || !partnerId || !nameKey(propertyName) || propertyName.length > 160
      || /[<>\u0000-\u001f\u007f]/u.test(propertyName)
      || (requestedPartner && partnerId !== requestedPartner)
      || (row.poiIdStr != null && propertyId(row.poiIdStr) !== poiId)) return []
    return [{ poiId, partnerId, propertyName }]
  })
}

export function observeMeituanBinding(page) {
  if (observers.has(page)) return
  const frames = new WeakMap()
  observers.set(page, frames)
  page.on('response', async response => {
    try {
      const url = safeUrl(response.url())
      if (url?.origin !== EBOOKING
        || response.status() !== 200 || response.request().method() !== 'GET') return
      const frame = response.request().frame()
      const definition = contextFor(safeUrl(frame.url()))
      if (url.pathname !== definition?.directory) return
      const documentTime = await bounded(frame.evaluate(() => performance.timeOrigin))
      if (!Number.isFinite(documentTime)) return
      const contentLength = Number(response.headers()['content-length'])
      if (contentLength > MAX_RESPONSE) return
      const body = await bounded(response.body())
      if (!body || body.length > MAX_RESPONSE) return
      const directory = projectMerchantDirectory(JSON.parse(body.toString('utf8')), url)
      if (!directory) return
      let seen = frames.get(frame)
      if (seen && seen.documentTime > documentTime) return
      if (seen?.documentTime !== documentTime) {
        seen = { documentTime, entries: new Map() }
        frames.set(frame, seen)
      }
      for (const entry of directory) {
        if (seen.entries.size >= MAX_PROPERTIES) break
        seen.entries.set(`${entry.poiId}:${entry.partnerId}:${nameKey(entry.propertyName)}`, entry)
      }
    } catch { /* The authenticated frame can close or navigate before the response completes. */ }
  })
}

export async function inspectMeituanBinding(page) {
  const frames = observers.get(page)
  const top = safeUrl(page.url())
  const merchantShell = top?.origin === MERCHANT && top.pathname === SHELL
  if (!frames || (!merchantShell && !contextFor(top))) return { state: 'LOGIN_REQUIRED' }
  const partnerKeys = merchantShell ? top.searchParams.getAll('partnerId') : []
  const shellPartner = propertyId(partnerKeys[0])
  if (partnerKeys.length > 1 || (partnerKeys.length && !shellPartner)) return { state: 'STORE_MISMATCH' }

  const identities = new Map()
  const candidates = page.frames().filter(frame => contextFor(safeUrl(frame.url())))
  if (candidates.length > 8) return { state: 'STORE_MISMATCH' }
  for (const frame of candidates) {
    const url = safeUrl(frame.url())
    const definition = contextFor(url)
    const observed = frames.get(frame)
    if (!definition || !observed || !await activeFrame(frame)) continue
    const registration = await bounded(frame.evaluate(({ selector, scopeReads, origin, path }) => {
      if (location.origin !== origin || location.pathname !== path) return null
      const names = [...document.querySelectorAll(selector)]
        .filter(node => node.getClientRects().length && getComputedStyle(node).visibility === 'visible')
        .map(node => node.textContent.trim())
      const requests = new Map()
      for (const item of performance.getEntriesByType('resource')) {
        if (item.responseStatus !== 200 || !['xmlhttprequest', 'fetch'].includes(item.initiatorType)) continue
        const source = new URL(item.name)
        if (source.origin !== origin || !scopeReads.includes(source.pathname)) continue
        const poiIds = source.searchParams.getAll('poiId')
        const partners = source.searchParams.getAll('partnerId')
        if (poiIds.length !== 1 || partners.length > 1) return { conflict: true }
        requests.set(`${poiIds[0]}:${partners[0] ?? ''}`, { poiId: poiIds[0], partnerId: partners[0] ?? null })
      }
      return { documentTime: performance.timeOrigin, names, requests: [...requests.values()] }
    }, { selector: definition.selector, scopeReads: definition.scopeReads, origin: EBOOKING,
      path: url.pathname }))
    if (registration?.conflict) return { state: 'STORE_MISMATCH' }
    if (registration?.documentTime !== observed.documentTime || !registration.requests.length) continue
    const names = new Set(registration.names.map(nameKey).filter(Boolean))
    const selected = [...observed.entries.values()].filter(entry => names.has(nameKey(entry.propertyName)))
    if (selected.length > 1) return { state: 'STORE_MISMATCH' }
    if (!selected.length) continue
    const row = selected[0]
    if ((shellPartner && shellPartner !== row.partnerId)
      || registration.requests.some(scope => scope.poiId !== row.poiId
        || (scope.partnerId !== null && scope.partnerId !== row.partnerId))) return { state: 'STORE_MISMATCH' }
    identities.set(`${row.poiId}:${row.partnerId}`, row)
  }
  if (page.url() !== top.href) return { state: 'LOGIN_REQUIRED' }
  if (identities.size > 1) return { state: 'STORE_MISMATCH' }
  const selected = identities.values().next().value
  return selected ? { state: 'READY', ...selected } : { state: 'LOGIN_REQUIRED' }
}
