import { cloudProfileId, CLOUD_SOURCE_ACTOR_ID } from '../ota-cloud-browser-policy.mjs'
import { ctripRoomProducts, roomProductCode } from '../../labs/ota-browser/room-inventory.mjs'
import { day, iso, MIN, DAY, safeText, unique } from './shared.mjs'

export const platforms = ['CTRIP', 'MEITUAN']
export const asRows = value => Array.isArray(value) ? value : []
export const nameOf = name => {
  try { return safeText(name, 80) } catch { return null }
}
export const signed = value => Number.isSafeInteger(value) && Math.abs(value) <= 100000 ? value : null
export const count = value => value >= 0 ? signed(value) : null
export const positive = value => Number.isFinite(value) && value > 0 ? value : null
export const inventoryDates = (now, config) => Array.from({ length: 15 }, (_, offset) => {
  const date = day(Number(now) + offset * DAY)
  const minutes = !offset ? 30 : offset === 1 ? 60 : offset <= 7 ? 120 : 240
  return { date, offset, intervalMinutes: config?.holidays?.includes(date) ? minutes / 2 : minutes }
})
const keyFor = hotel => hotel.tenantId + '/' + hotel.hotelId
export function prepareRoomState(state, hotel, now) {
  if (!hotel?.hotelId || !hotel.tenantId || (state.roomStore && state.roomStore !== keyFor(hotel))) {
    throw new Error('OPERATIONS_ROOM_SCOPE_INVALID')
  }
  state.roomStore = keyFor(hotel)
  state.inventory ??= {}
  state.checks ??= {}
  for (const [key, check] of Object.entries(state.checks)) {
    if (check.stayDate < day(now) || check.stayDate > day(now + 14 * DAY)) delete state.checks[key]
  }
  for (const source of Object.values(state.inventory)) {
    for (const date of Object.keys(source.dates)) {
      if (date < day(now) || date > day(now + 14 * DAY)) delete source.dates[date]
    }
  }
}
function sourceFor(state, profileId, platformCode, bindingKey) {
  const existing = state.inventory[platformCode]
  if (existing?.profileId !== profileId || (bindingKey && existing.bindingKey && existing.bindingKey !== bindingKey)) {
    state.inventory[platformCode] = { profileId, dates: {} }
  }
  const source = state.inventory[platformCode]
  if (bindingKey) source.bindingKey = bindingKey
  return source
}

function productsFor(rows, date, observedAt, platform) {
  const seen = new Set()
  // Truncated plans could turn a partial closure into a full-room finding.
  if (asRows(rows).length > 100) throw new Error('OPERATIONS_ROOM_DATA')
  return asRows(rows).map(product => {
    const name = nameOf(product.name)
    if (!name || !/^OTA-[a-f0-9]{24}$/.test(product.code) || seen.has(product.code)) throw new Error('OPERATIONS_ROOM_DATA')
    seen.add(product.code)
    const days = asRows(product.days).filter(row => row.date === date)
    const row = days.length === 1 ? days[0] : {}
    const available = count(row.available)
    const status = ['OPEN', 'CLOSED', 'SOLD_OUT', 'RESTRICTED'].includes(row.status)
      && !(row.status === 'OPEN' && available === 0) && !(row.status === 'SOLD_OUT' && available > 0)
      ? row.status : 'UNKNOWN'
    const updated = Date.parse(row.updatedAt)
    const updatedAt = Number.isFinite(updated) && updated <= Date.parse(observedAt) ? iso(updated) : null
    const validTime = value => Number.isFinite(Date.parse(value)) && iso(Date.parse(value)) === value
      && Date.parse(value) <= Date.parse(updatedAt ?? observedAt)
    const markedClosure = row.closureCause === 'MERCHANT_FULL' && row.basis === 'BASIC_ROOM'
      && product.roomLogChecked === true && row.roomSwitchClosed === true && validTime(row.closureAt)
    const cause = platform === 'MEITUAN' && status === 'CLOSED'
      && (markedClosure || ['MERCHANT','AUTOMATIC'].includes(row.closureCause)) ? row.closureCause : null
    const historical = platform === 'MEITUAN' && status === 'UNKNOWN'
      && ['MERCHANT','AUTOMATIC'].includes(row.lastClosure?.cause)
    const at = historical ? row.lastClosure.at : row.closureAt
    const markedFull = platform === 'MEITUAN' && ['UNKNOWN','CLOSED'].includes(status) && !cause
      && !historical && validTime(row.merchantFullAt)
    return { code: product.code, name, status, available, observedAt, updatedAt, ...(cause && { closureCause:cause }),
      ...(platform === 'MEITUAN' && row.basis === 'BASIC_ROOM' && product.roomLogChecked === true && { roomLogChecked:true }),
      ...(validTime(at) && cause && { closureAt:at }),
      ...(validTime(at) && historical && { lastClosure:{ cause:row.lastClosure.cause, at } }),
      ...(markedFull && { merchantFullAt:row.merchantFullAt }),
      price: positive(row.price), basis: row.basis === 'BASIC_ROOM' ? 'BASIC_ROOM' : 'PRODUCT' }
  })
}

function capture(source, result, dates, requestedCodes) {
  const received = Date.parse(result.observedAt)
  if (!Number.isFinite(received)) throw new Error('OPERATIONS_ROOM_DATA')
  for (const date of dates) {
    const previous = source.dates[date]
    if (received <= Date.parse(previous?.observedAt)) continue
    let products = productsFor(result.products, date, iso(received), result.platformCode)
    if (requestedCodes) {
      products = [...products.filter(row => requestedCodes.includes(row.code)),
        ...asRows(previous?.products).filter(row => !requestedCodes.includes(row.code))]
    }
    const status = !asRows(result.covered).includes(date) ? result.status === 'UNKNOWN' ? 'UNKNOWN' : 'NOT_COVERED'
      : products.length ? result.status : 'UNKNOWN'
    source.dates[date] = { ...previous, observedAt: iso(received), status, products }
  }
}
const auth = /LOGIN|AUTH|BINDING|SESSION_EXPIRED|SCOPE_MISMATCH/
const busy = /BUSY|CAPACITY|IN_USE/
const failure = code => auth.test(code) ? 'LOGIN_REQUIRED' : busy.test(code) ? 'BUSY' : 'UNKNOWN'

// Keep the urgent targeted clock separate from the ordinary scan. Rechecking
// one suite must never postpone the next regular scan of all the other rooms.
export async function refreshRoomInventory({ hotel, scopes, state, now = Date.now(), request, refreshPms, config = {} }) {
  now = Number(now)
  if (config.enabled === false || config.inventory === false) return []
  prepareRoomState(state, hotel, now)
  const dates = inventoryDates(now, { holidays:unique([...asRows(config.holidays),...asRows(config.roomConfig?.holidays)]) })
  const selectedScopes = asRows(scopes).filter(scope => platforms.includes(scope.platformCode)
    && scope.tenantId === hotel.tenantId && scope.hotelId === hotel.hotelId && !config.disabledPlatforms?.includes(scope.platformCode))
  const dueChecks = Object.values(state.checks).filter(check => Date.parse(check.nextAt) <= now &&
    (check.platform === 'PMS' || selectedScopes.some(scope => scope.platformCode === check.platform)))
  const updates = []
  if (dueChecks.length && refreshPms) {
    try {
      await refreshPms(hotel, dueChecks)
      updates.push({ platformCode:'PMS', status:'REQUESTED' })
    } catch { updates.push({ platformCode: 'PMS', status: 'UNKNOWN' }) }
  }
  for (const scope of selectedScopes) {
    const { platformCode } = scope
    const profileId = cloudProfileId(scope)
    let source = sourceFor(state, profileId, platformCode)
    const regular = dates.filter(row =>
      !source.dates[row.date]?.scannedAt || now - Date.parse(source.dates[row.date].scannedAt) >= row.intervalMinutes * MIN)
      .map(row => row.date)
    const targeted = dueChecks.filter(check => [platformCode, 'PMS'].includes(check.platform)
      && dates.some(row => row.date === check.stayDate))
    const selected = unique([...regular, ...targeted.map(check => check.stayDate)])
    if (!selected.length || (!targeted.length && Date.parse(source.retryAt) > now)) continue
    const codes = unique(targeted.flatMap(check => asRows(check.productCodes?.[platformCode])))
    const productCodes = !regular.length && codes.length && targeted.every(check => check.productCodes?.[platformCode]?.length)
      ? codes : undefined
    try {
      const result = await request({ ...scope, action: 'room-inventory', actorId: CLOUD_SOURCE_ACTOR_ID,
        dates: selected, ...(productCodes ? { productCodes } : {}) }, { timeoutMs: 145000 })
      if (result.profileId !== profileId || result.platformCode !== platformCode || !/^OTA-[a-f0-9]{24}$/.test(result.bindingKey)
        || !['COMPLETE','PARTIAL','UNKNOWN','NOT_COVERED'].includes(result.status)
        || !(Date.parse(result.observedAt) >= now && Date.parse(result.observedAt) <= now + 15 * MIN)) {
        throw new Error('OPERATIONS_ROOM_DATA')
      }
      source = sourceFor(state, profileId, platformCode, result.bindingKey)
      capture(source, result, selected, productCodes)
      for (const date of regular) source.dates[date].scannedAt = iso(now)
      source.retryAt = null
      updates.push({ platformCode, status: result.status })
    } catch (error) {
      const status = failure(error?.message)
      source.retryAt = iso(now + (status === 'LOGIN_REQUIRED' ? 30 : status === 'BUSY' ? 1 : 5) * MIN)
      for (const date of selected) {
        const old = source.dates[date]
        source.dates[date] = { ...old, status, observedAt: iso(now), products: asRows(old?.products)
          .map(({closureCause, closureAt, lastClosure, merchantFullAt, roomLogChecked, ...p}) => ({ ...p, status: 'UNKNOWN', available: null, price: null })) }
      }
      updates.push({ platformCode, status })
    }
  }
  for (const check of dueChecks) check.nextAt = iso(now + check.intervalMinutes * MIN)
  return updates
}

export function roomSources(hotel, state, views, scopes, now) {
  const dates = inventoryDates(now).slice(0, 14).map(row => row.date)
  const sources = {}
  for (const platform of platforms) {
    const view = asRows(views).find(v => v?.platformCode === platform)
    const scope = asRows(scopes).find(s => s.platformCode === platform && s.hotelId === hotel.hotelId && s.tenantId === hotel.tenantId)
    if (Array.isArray(scopes) ? !scope : !view && !state.inventory[platform]) continue
    const profileId = cloudProfileId(scope ?? { ...hotel, platformCode: platform, store: { code: hotel.hotelCode, name: hotel.hotelName } })
    const nativeId = platform === 'CTRIP' ? view?.binding?.hotelId : view?.binding?.poiId
    if (view && (!nativeId || view.binding?.state !== 'READY')) {
      sources[platform] = { dates: {}, status: 'LOGIN_REQUIRED' }
      continue
    }
    const source = sourceFor(state, profileId, platform, nativeId ? roomProductCode(profileId, nativeId, 'binding') : null)
    sources[platform] = source
    const latest = view?.latest
    const inventory = latest?.datasets?.inventory
    if (platform === 'CTRIP' && inventory?.status === 'COMPLETE' && inventory.data?.scope === 'CHANNEL_ROOM_STATUS'
      && latest.hotelId === nativeId && latest.profileId === profileId && latest.window?.today === dates[0]
      && inventory.data.startDate === dates[0] && inventory.data.endDate === dates.at(-1)
      && Date.parse(latest.startedAt) <= Date.parse(latest.completedAt) && Date.parse(latest.completedAt) <= now) {
      const products = ctripRoomProducts(asRows(inventory.data.rooms), profileId, view.binding, dates)
      if (products.length) capture(source, { observedAt: latest.startedAt, status: 'COMPLETE', products, covered: dates }, dates)
    }
    if (view && (auth.test(view.lastErrorCode) || view.status === 'LOGIN_REQUIRED')) {
      sources[platform] = { dates: {}, status: 'LOGIN_REQUIRED' }
    }
  }
  return sources
}

export const roomDay = (source, platformCode, { date, offset, intervalMinutes }, now) => {
  const row = source.dates[date]
  if (!row && platformCode === 'CTRIP' && offset === 14 && !source.status) return { status: 'NOT_COVERED', products: [] }
  if (!row) return { status: source.status ?? 'UNKNOWN', products: [] }
  const products = asRows(row.products).map(product => {
    const timestamp = Date.parse(product.updatedAt ?? product.observedAt)
    const stale = !Number.isFinite(timestamp) || timestamp > now || now - timestamp > intervalMinutes * MIN
    if (!stale) return product
    const { closureCause, closureAt, lastClosure, merchantFullAt, roomLogChecked, ...rest } = product
    return { ...rest, status:'STALE', available:null, price:null }
  })
  return { ...row, products }
}
