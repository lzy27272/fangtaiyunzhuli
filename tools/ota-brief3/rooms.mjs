import { reconcileRoomNights } from '../uat/bieyanghong-night-audit.mjs'

const MIN = 60_000, DAY = 86400_000
const list = a => Array.isArray(a) ? a : []
const one = a => a.length === 1 ? a[0] : null
const count = n => Number.isSafeInteger(n) && n >= 0 && n <= 100000
const day = ms => new Date(ms + 8 * 60 * MIN).toISOString().slice(0,10)
const safeName = text => typeof text === 'string' && text.trim()
  && /^[\p{L}\p{N} ·【】（）()\[\]「」\-_.+]{1,60}$/u.test(text)
  && !/(?:密码|令牌|验证码|住客|身份证|订单号|账号|cookie|token|secret|webhook|bearer|https?|www\.|\d{7})/iu.test(text)
  ? text.trim() : null

// A single product's status cannot establish that its other rate plans are closed.
// Identical names are hints only; never treat a suggestion as a verified mapping.
function matchRoom({product, cell, products, pms, roomConfig, updatedAt, observedAt}) {
  const stamp = Date.parse(pms?.observedAt)
  if (!(Math.abs(stamp - updatedAt) <= 15*MIN && Math.abs(stamp - observedAt) <= 15*MIN)
    || pms.completeness !== 'COMPLETE' || pms.businessDateBasis !== 'PMS_CONFIRMED'
    || pms.businessDate !== day(observedAt) || day(stamp) !== pms.businessDate) return {}
  const today = list(pms.physicalInventory)
  const rows = cell.date === pms.businessDate ? today
    : list(pms.roomInventoryByDate).filter(r => r?.stayDate === cell.date)
  const links = list(roomConfig?.mappings).filter(m => m?.platformCode === 'MEITUAN')
  const selected = links.filter(m => m.productCode === product.code)
  const code = one(selected)?.roomCode
  const name = safeName(product.name)
  const byName = !selected.length && cell.basis === 'BASIC_ROOM' && name &&
    one(products.filter(p => p.name === name)) && one(today.filter(r => r?.displayName === name))
  const room = code ? one(rows.filter(r => r?.physicalRoomTypeCode === code))
    : byName && one(rows.filter(r => r?.displayName === name))
  if (!room?.physicalRoomTypeCode || !count(room.primaryAvailableRooms) || !room.primaryAvailableRooms
    || !count(room.physicalRoomCount) || room.primaryAvailableRooms > room.physicalRoomCount) return {}
  if (!code) return {hint:room.physicalRoomTypeCode === byName.physicalRoomTypeCode}
  const hot = list(roomConfig.roomTypeCodes).includes(code) ||
    list(roomConfig.tags).some(t => t?.roomCode === code && list(t.labels).includes('热销'))
  return {available:true, hot}
}

function causeFor(product, cell, updatedAt) {
  const cause = cell.closureCause
  // An old mark-full log, a sale exhausting stock, or a zero count never
  // establishes a current merchant closure. Require both native signals.
  if (cell.closureAt != null && !(Date.parse(cell.closureAt) <= updatedAt)) return 'CLOSED'
  if (cause === 'MERCHANT_FULL' && cell.basis === 'BASIC_ROOM' && product.roomLogChecked === true &&
      cell.roomSwitchClosed === true && cell.closureAt) return cause
  return ['MERCHANT','AUTOMATIC'].includes(cause) ? cause : 'CLOSED'
}

// Input is the full, binding-verified cloud room-inventory response for this
// round. The caller checks the hotel/profile and the slot before projecting.
export function closureSummary({pms, inventory, roomConfig = {}}) {
  const observedAt = Date.parse(inventory?.observedAt)
  const products = list(inventory?.products)
  if (!Number.isFinite(observedAt) || inventory.platformCode !== 'MEITUAN' ||
    !['COMPLETE','PARTIAL'].includes(inventory.status) || !products.length || products.length > 100 ||
    products.some(p => !/^OTA-[a-f0-9]{24}$/.test(p?.code)) ||
    new Set(products.map(p => p.code)).size !== products.length) return null
  const dates = Array.from({length:15}, (_,i) => day(observedAt + i*DAY))
    .filter(date => list(inventory.covered).includes(date))
  if (!dates.length) return null
  const items = []
  let partial = inventory.status === 'PARTIAL'
  for (const [index, product] of products.entries()) {
    const name = safeName(product.name) ?? '美团产品' + (index+1)
    const groups = new Map()
    for (const date of dates) {
      const cell = one(list(product.days).filter(d => d?.date === date))
      const updatedAt = Date.parse(cell?.updatedAt ?? inventory.observedAt)
      if (!['OPEN','RESTRICTED','SOLD_OUT','CLOSED'].includes(cell?.status)
        || !(updatedAt <= observedAt && observedAt - updatedAt <= 30*MIN)) {
        partial = true
        continue
      }
      if (cell.status !== 'CLOSED') continue
      const cause = causeFor(product, cell, updatedAt)
      const item = groups.get(cause) ?? {name, cause, dates:[], availableDates:[], hot:false}
      item.dates.push(date)
      const {available, hot, hint} = matchRoom({product, cell, products, pms, roomConfig, updatedAt, observedAt})
      if (hint) (item.nameMatchDates ??= []).push(date)
      if (available) {
        item.availableDates.push(date)
        item.hot ||= hot
      }
      groups.set(cause,item)
    }
    items.push(...groups.values())
  }
  const priority = item => (item.hot ? 8 : 0) + (item.availableDates.length ? 4 : 0)
    + (item.cause === 'MERCHANT' ? 3 : item.cause === 'MERCHANT_FULL' ? 2 : 0) + (item.nameMatchDates ? 1 : 0)
  items.sort((a,b) => priority(b)-priority(a) || a.dates[0].localeCompare(b.dates[0]))
  return {checked:products.filter(p => p.roomLogChecked === true).length, total:products.length,
    items, ...(partial && {partial:true})}
}

// Historical merged inventories stored the calendar's occupied count in
// estimatedRoomNights. Never reverse-engineer a short stay from that field.
export function nightSummary({pms, physical, sameDay}) {
  const overview = pms?.overview
  const observedAt = Date.parse(pms?.observedAt)
  if (!Number.isFinite(observedAt) || pms.sourceSystem !== 'MEITUAN_BIEYANGHONG' ||
      pms.completeness !== 'COMPLETE' || pms.businessDateBasis !== 'PMS_CONFIRMED' ||
      pms.businessDate !== day(observedAt) || overview?.stayDate !== pms.businessDate ||
      !count(overview.roomNights) || !count(overview.roomCount) || !overview.roomCount) return null
  for (const prefix of ['REPORT_ORDER_','REPORT_INVENTORY_','REPORT_REVENUE_','REPORT_ROOM_FORECAST_']) {
    const source = one(list(pms.sources).filter(s => s?.sourceCode?.startsWith(prefix)))
    if (source?.completeness !== 'COMPLETE' || source.errorCode || Date.parse(source.observedAt) !== observedAt) return null
  }
  const forecast = list(pms.roomForecast), current = list(pms.physicalInventory)
  if (!forecast.length || forecast.length !== current.length) return null
  let capacity = 0, occupied = 0
  const names = new Set(), codes = new Set()
  for (const row of forecast) {
    const code = row?.physicalRoomTypeCode
    const match = one(current.filter(r => r?.physicalRoomTypeCode === code))
    if (!code || codes.has(code) || !row.displayName || names.has(row.displayName) ||
        match?.displayName !== row.displayName || match.physicalRoomCount !== row.physicalRoomCount ||
        !count(row.physicalRoomCount) || !count(row.estimatedRoomNights)) return null
    codes.add(code)
    names.add(row.displayName)
    capacity += row.physicalRoomCount
    occupied += row.estimatedRoomNights
  }
  if (capacity !== overview.roomCount || !count(occupied)) return null
  const nights = overview.roomNights, gap = nights - occupied
  const audit = pms.roomNightReconciliation ?? (Array.isArray(physical)
    ? reconcileRoomNights({overview, physical, forecast, sameDay:sameDay instanceof Map ? sameDay : null}) : null)
  if (!audit) return {nights, occupied, gap, sameDayRooms:null, roomType:'房型待核'}
  const rows = list(audit.differences)
  if (audit.nights !== nights || audit.occupied !== occupied || audit.gap !== gap ||
    !rows.length || rows.some(r => !names.has(r?.roomType) || !count(r.nights) || !count(r.occupied)
      || !r.gap || r.nights-r.occupied !== r.gap
      || forecast.find(x => x.displayName === r.roomType).estimatedRoomNights !== r.occupied)
    || new Set(rows.map(r=>r.roomType)).size !== rows.length
    || rows.reduce((sum,r)=>sum+r.gap,0) !== gap) return null
  const sameDayMatched = gap > 0 && audit.sameDayRooms === gap && rows.every(r => r.gap > 0)
    && forecast.every(r => r.forecastOverbookingCount === 0 && r.forecastMaintainingCount === 0)
  const roomType = rows.length > 1 ? rows.length+'个房型' : safeName(rows[0].roomType) ?? '房型待核'
  return {nights, occupied, gap, sameDayRooms:sameDayMatched ? gap : null, roomType}
}
