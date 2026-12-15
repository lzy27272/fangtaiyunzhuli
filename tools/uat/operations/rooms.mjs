import { validMetricDay } from '../ota-channel-metrics.mjs'
import { DAY, MIN, day, iso, invalid, safeText, unique, sum, platformName } from './shared.mjs'
import { asRows, count, signed, platforms, prepareRoomState, roomSources, inventoryDates, roomDay } from './room-sources.mjs'
import { captureRoomHistory, rankRooms, roomRows, roomSuggestions } from './room-ranking.mjs'

export { refreshRoomInventory } from './room-sources.mjs'

const tags = ['热销','引流','高收益','主力','滞销','潜力','重点']
const enumValue = (value, values) => values.includes(value) ? value : invalid()
const date = value => validMetricDay(value) ? value : invalid()
const code = value => typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,96}$/.test(value)
  && !Object.hasOwn(Object.prototype, value) ? value : invalid()
const fields = (item, names) => {
  if (!item || Object.getPrototypeOf(item) !== Object.prototype || Object.keys(item).some(k => !names.includes(k))) invalid()
}
const list = (rows = [], project, key, limit = 500) => {
  if (!Array.isArray(rows) || rows.length > limit) invalid()
  const result = rows.map(row => project(row))
  if (result.length !== unique(result.map(key)).length) invalid()
  return result
}
const channel = row => ({ roomCode: code(row.roomCode), platformCode: enumValue(row.platformCode, platforms) })
const roomKey = row => [row.roomCode, row.platformCode].join(':')
const controlKey = row => [roomKey(row),row.stayDate].join(':')
function datedPolicies(values) {
  return list(values ?? [], row => {
    fields(row, ['roomCode','platformCode','stayDate','quantity','reason','owner','expiresAt'])
    if (!(count(row.quantity) > 0) || typeof row.expiresAt !== 'string' || !/T.*(?:Z|[+-]\d\d:\d\d)$/.test(row.expiresAt)
      || !Number.isFinite(Date.parse(row.expiresAt))) invalid()
    return { ...channel(row), stayDate: date(row.stayDate), quantity: row.quantity,
      reason: safeText(row.reason,120), owner: safeText(row.owner,40), expiresAt: iso(Date.parse(row.expiresAt)) }
  }, controlKey)
}
export function validateRoomConfig(input = {}) {
  fields(input, ['mappings','tags','controls','overbook','holidays'])
  const mappings = list(input.mappings, row => {
    fields(row, ['roomCode','platformCode','productCode','mode','quota'])
    const mode = enumValue(row.mode, ['SHARED','QUOTA','MANUAL'])
    if (mode === 'QUOTA' ? count(row.quota) === null : row.quota != null) invalid()
    return { ...channel(row), productCode: code(row.productCode), mode, ...(mode === 'QUOTA' ? { quota: row.quota } : {}) }
  }, row => row.platformCode + ':' + row.productCode)
  // Rate plans for a channel share one confirmed inventory policy.
  for (const row of mappings) {
    if (mappings.some(other => roomKey(row) === roomKey(other)
      && (row.mode !== other.mode || row.quota !== other.quota))) invalid()
  }
  return {
    mappings,
    tags: list(input.tags, row => {
      fields(row, ['roomCode','labels'])
      return { roomCode: code(row.roomCode), labels: list(row.labels, value => enumValue(value, tags), x => x, tags.length) }
    }, row => row.roomCode),
    controls: datedPolicies(input.controls),
    overbook: datedPolicies(input.overbook),
    holidays: list(input.holidays, date, value => value),
  }
}

function channelRoom(room, platformCode, data, config, now, stayDate, pending) {
  const selected = config.mappings.filter(m => m.platformCode === platformCode && m.roomCode === room.code)
  const policy = selected[0]
  const products = selected.map(m => data.products.find(p => p.code === m.productCode)
    ?? { code: m.productCode, name: '待核验产品', status: 'UNKNOWN', available: null })
  const open = products.filter(p => p.status === 'OPEN')
  const closed = products.filter(p => p.status === 'CLOSED')
  const all = status => products.every(p => p.status === status)
  const valid = ['COMPLETE', 'PARTIAL'].includes(data.status)
  let status = 'UNKNOWN'
  if (!valid) status = data.status
  else if (!products.length) status = 'UNMAPPED'
  else if (open.length) status = open.length === products.length ? 'OPEN' : 'PARTIAL'
  else if (all('CLOSED')) status = 'CLOSED'
  else if (all('SOLD_OUT')) status = 'SOLD_OUT'
  else if (all('STALE')) status = 'STALE'
  else if (products.every(p => ['CLOSED','SOLD_OUT','RESTRICTED'].includes(p.status))) status = 'RESTRICTED'
  const values = unique(products.map(p => p.available))
  const available = valid && values.length === 1 && Number.isFinite(values[0]) ? values[0] : null
  const complete = valid && products.length > 0 && products.every(p => ['OPEN','CLOSED','SOLD_OUT','RESTRICTED'].includes(p.status))
  const updatedAt = complete && products.every(p => p.updatedAt)
    ? iso(Math.min(...products.map(p => Date.parse(p.updatedAt)))) : null
  // A single closed offer cannot establish why a room is closed. Targeted
  // rechecks may leave older plans in the cache, so require the same scan.
  const cause = platformCode === 'MEITUAN' && !pending && status === 'CLOSED'
    && ['MERCHANT','AUTOMATIC','MERCHANT_FULL'].includes(products[0].closureCause)
    && products.every(p => p.observedAt === data.observedAt && p.closureCause === products[0].closureCause)
    ? products[0].closureCause : null
  const control = config.controls.find(row => row.platformCode === platformCode && row.roomCode === room.code
    && row.stayDate === stayDate && Date.parse(row.expiresAt) > now && room.available > 0 && row.quantity >= room.available)
  return { platformCode, status, available, products, complete, updatedAt, ...(cause && { closureCause:cause }),
    observedAt: data.observedAt ?? null, mode: policy?.mode ?? null, quota: policy?.quota ?? null,
    bookable: valid && open.length > 0, packageClosed: valid && closed.length > 0 && open.length > 0,
    controlled: Boolean(control) }
}

function calendarTotals(snapshot, row, offset, inventory) {
  const matches = asRows(snapshot?.futureDaily).filter(x => x.stayDate === row.date)
  const period = !offset ? snapshot?.overview : matches.length === 1 ? matches[0] : null
  const rows = [...inventory.values()]
  const total = key => sum(rows.map(r => r[key]))
  const capacity = count(period?.roomCount) ?? count(snapshot?.overview?.roomCount)
    ?? (!offset ? total('capacity') : null)
  const balanced = capacity > 0 && total('capacity') === capacity
  // Net occupied inventory and paid room nights use different denominators.
  const projected = offset > 0 && (period?.occupiedRooms != null || period?.projectedOccupiedRooms != null
    || snapshot?.forecastBasis?.includes('NET_OCCUPIED'))
  const sold = projected ? count(period?.chargeableRoomNights)
    : !offset && snapshot?.sourceSystem === 'MEITUAN_BIEYANGHONG'
      ? count(period?.roomNights)
    : count(period?.soldRooms) ?? count(period?.roomNights) ?? (balanced ? total('sold') : null)
  const available = signed(period?.availableRooms) ?? (balanced ? total('available') : null)
  return { capacity, sold, available, adr: Number.isFinite(period?.adr) && period.adr >= 0 ? period.adr : null }
}

function publicRoom(room, ranking) {
  return { code: room.code, name: room.name, capacity: room.capacity, available: room.available,
    tags: ranking?.tags ?? [], score: ranking?.score ?? null, channels: [] }
}

const decimal = value => typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : value
function projectRealtime(s) {
  if (s.source !== 'ZHUZHE_016_REALTIME' || !s.metrics) return s
  const future = s.futureSnapshot
  const allowed = future && future.tenantId === s.tenantId && future.hotelId === s.hotelId
    && future.sourceSystem === s.sourceSystem && future.businessDate === s.businessDate
  return { ...s, businessDateBasis:'PMS_CONFIRMED', completeness:'PARTIAL',
    overview:{roomCount:s.roomstate?.physicalRooms,availableRooms:s.roomstate?.sellableRooms,
      soldRooms:decimal(s.metrics.estimatedRoomNights),adr:decimal(s.metrics.avgDailyRate)},
    futureDaily: allowed ? asRows(future.futureRoomstate?.rows).map(r => ({ stayDate:r.stayDate,
      roomCount:future.futureRoomstate.physicalRooms,availableRooms:r.sellableRooms,adr:decimal(r.adr),
      soldRooms:r.bookedRooms })) : [] }
}
const scopedSnapshots = (snapshots, hotel, now) => asRows(snapshots).filter(s => s?.tenantId === hotel.tenantId
  && (!hotel.pmsSystemCode || hotel.pmsSystemCode === s.sourceSystem) && !s.forecastVerificationOnly
  && (!hotel.pmsChangedAt || Date.parse(hotel.pmsChangedAt) <= Date.parse(s.observedAt)))
  .map(projectRealtime).filter(s => (!s.overview?.stayDate || s.overview.stayDate === s.businessDate)
  && s.hotelId === hotel.hotelId && s.businessDateBasis === 'PMS_CONFIRMED' && validMetricDay(s.businessDate)
  && s.businessDate <= day(now) && Date.parse(s.observedAt) <= now && day(Date.parse(s.observedAt)) === s.businessDate
  && ['COMPLETE','PARTIAL'].includes(s.completeness))
  .sort((a,b) => Date.parse(b.observedAt)-Date.parse(a.observedAt))
const productCodes = channels => Object.fromEntries(channels.map(c => [c.platformCode,c.products.map(p => p.code)]))
const ticket = (platform,kind,date,code) => [platform,kind,date,code].join(':')
const isFresh = (stamp, now) => Number.isFinite(stamp) && stamp <= now && now - stamp <= 30 * MIN

// A second sample requires strictly newer evidence on both sides. Analytics
// polling, a newer fetch time, or a failed read cannot confirm or close a case.
function monitor(state, signals, now, row, room, pmsStamp) {
  return ({ platform = 'PMS', kind, title, level, evidence, action, affected = [], risk, clear,
    interval = 15, immediate = false, complete = true }) => {
    const key = ticket(platform,kind,row.date,room.code)
    let prior = state.checks[key]
    if (!risk && !prior) return
    const products = productCodes(affected)
    const cause = ['ALL_CLOSED','CLOSED'].includes(kind) ? affected.find(c => c.platformCode === 'MEITUAN')?.closureCause : undefined
    if (prior && (JSON.stringify(products) !== JSON.stringify(prior.productCodes) || risk && cause !== prior.closureCause)) {
      // Changed mappings and newly attributed causes each need fresh evidence.
      delete state.checks[key]
      prior = null
      if (!risk) return
    }
    const stamps = [pmsStamp, ...affected.map(c => Date.parse(c.updatedAt))]
    const timestamp = Math.min(...stamps)
    const valid = complete && stamps.every(t => isFresh(t,now)) && Math.max(...stamps) - timestamp <= 15 * MIN
    const newer = valid && (!prior?.stamps || prior.stamps.length === stamps.length
      && stamps.every((v,i) => v > prior.stamps[i]))
    const observedAt = Number.isFinite(timestamp) ? iso(timestamp) : Number.isFinite(pmsStamp) ? iso(pmsStamp) : iso(now)
    const report = { key, platform, kind, title, level, evidence, action, stayDate:row.date, roomType:room.name, observedAt }
    if (!risk && clear && newer) {
      delete state.checks[key]
      if (prior.confirmed) signals.push({ ...report, status:'OK', evidence:'已重新读取本店同日房态，原风险已解除。' })
      return
    }
    const schedule = prior ?? { platform, roomCode:room.code, stayDate:row.date, kind, intervalMinutes:interval,
      nextAt:iso(now + (kind === 'OVERSOLD' ? 3 : interval)*MIN) }
    schedule.productCodes = products
    if (cause) schedule.closureCause = cause
    state.checks[key] = schedule
    if (risk && newer && (immediate || !prior?.stamps || now >= Date.parse(prior.firstAt) + (kind === 'OVERSOLD' ? 2 : 1)*MIN)) {
      const repeated = Boolean(prior?.stamps)
      schedule.stamps = stamps
      schedule.firstAt ??= iso(now)
      schedule.confirmed = immediate || repeated
      if (schedule.confirmed) {
        schedule.nextAt = iso(now + interval*MIN)
        signals.push({ ...report, status:'RISK', urgent:level === 'P1' })
        return
      }
    }
    if (schedule.confirmed && !newer && valid && now < Date.parse(schedule.nextAt) && risk) {
      // Retain the visible risk but the task engine will ignore its old timestamp.
      signals.push({ ...report, observedAt:iso(Math.min(...schedule.stamps)), status:'RISK', urgent:level === 'P1' })
      return
    }
    signals.push({ ...report, status:'UNKNOWN', evidence: !valid ? '证据不全或时刻待核验。' + evidence
      : '等待独立复查。' + evidence })
  }
}

const oversoldAction = '立即核对新订单、保留和维修房、超售授权、库存方式与同步时间。由前台确认处理，系统不自动关房。'
const closedAction = '核对其他套餐、房价和有效期、配额、连住和提前预订限制、控房、维修保留及同步时间。'
const closureNote = channel => channel?.closureCause === 'MERCHANT' ? '美团各产品均标明主动关房，请先核对本店控房安排。'
  : channel?.closureCause === 'MERCHANT_FULL' ? '美团商家端已标满，房型开关已关。请核对控房安排及实际可售库存。'
  : channel?.closureCause === 'AUTOMATIC' ? '美团各产品均标明自动关房。' : ''
// Observed product/date labels remain useful before room matching. They are
// not counts of operator actions, room-level risks, or independent alerts.
function meituanClosureSummary(cells) {
  if (!cells.length) return ''
  const labels = { MERCHANT:'标注主动关房', MERCHANT_FULL:'商家标满且开关已关', AUTOMATIC:'标注自动关房', CLOSED:'关房原因未明', UNKNOWN:'状态待核验' }
  const counts = { MERCHANT:0, MERCHANT_FULL:0, AUTOMATIC:0, CLOSED:0, UNKNOWN:0 }
  for (const cell of cells) {
    if (cell.status === 'CLOSED') counts[['MERCHANT','MERCHANT_FULL','AUTOMATIC'].includes(cell.closureCause) ? cell.closureCause : 'CLOSED']++
    else if (!['OPEN','SOLD_OUT','RESTRICTED'].includes(cell.status)) counts.UNKNOWN++
  }
  const parts = Object.entries(counts).filter(([,n]) => n > 0).map(([key,n]) => n + ' 条' + labels[key])
  const checked = cells.filter(c => c.roomLogChecked).length
  const confirmed = cells.filter(c => c.status === 'CLOSED' && c.closureCause === 'MERCHANT_FULL')
  if (confirmed.length) {
    const rooms = new Map()
    for (const c of confirmed) {
      if (!rooms.has(c.code)) rooms.set(c.code,{name:c.name,dates:[]})
      rooms.get(c.code).dates.push(c.stayDate.slice(5))
    }
    parts.push(...[...rooms.values()].slice(0,3).map(r=>r.name+'（入住 '+r.dates.join('、')+'）'))
  }
  if (checked || counts.UNKNOWN) parts.unshift('房态日志已核对 ' + checked + '/' + cells.length + ' 条')
  const historical = cells.filter(c => c.status === 'UNKNOWN' && c.lastClosure?.cause === 'MERCHANT').length
  if (historical) parts.push('待核验中有 ' + historical + ' 条曾主动关房，当前开关状态未确认')
  const full = cells.filter(c => c.merchantFullAt)
  const note = full.length ? '其中 ' + full.length + ' 条曾被商家标记为满房，'
    + full.slice(0,2).map(c => c.name + '（入住 ' + c.stayDate.slice(5) + '）').join('、')
    + (full.length > 2 ? '等' : '') + '。请核对余房和当前开关，暂不判为主动关房。' : ''
  return parts.length ? '美团按产品和日期统计，' + parts.join('，') + '。' + note : ''
}
function detect({ state, signals, row, room, now, pmsStamp, pending, config }) {
  const emit = monitor(state, signals, now, row, room, pmsStamp)
  const channels = room.channels
  const special = room.tags.some(label => ['主力','引流'].includes(label))
  const hot = room.tags.some(label => ['热销','重点','主力','引流'].includes(label))
  const pmsKnown = Number.isFinite(room.available)
  const quantity = pmsKnown ? room.available + ' 间' : '未知'
  // An authorized allowance is review context, never extra physical inventory.
  // Do not include the author, explanation or any other private policy data.
  const allowance = platform => {
    const limits = config.overbook.filter(x => x.roomCode === room.code && x.stayDate === row.date
      && (!platform || x.platformCode === platform) && Date.parse(x.expiresAt) > now)
    return limits.length ? '。授权超售额度 ' + limits.map(x => platformName(x.platformCode) + ' ' + x.quantity + ' 间')
      .join('、') + '，需核对已用额度。' : ''
  }
  emit({ kind:'OVERSOLD', level:'P1', title:'PMS 出现负库存', immediate:true,
    evidence:'本房型 PMS 可售 ' + quantity + allowance(), action:oversoldAction, interval:5,
    risk:pmsKnown && room.available < 0, clear:pmsKnown && room.available >= 0 })
  const fullyCovered = channels.length > 0 && channels.every(c => c.complete && !pending.has(c.platformCode))
  const allClosed = special && room.available > 0 && fullyCovered
    && channels.every(c => c.status === 'CLOSED' && !c.controlled && c.mode !== 'MANUAL')
  emit({ kind:'ALL_CLOSED', title:'重点房型所有已接入渠道关闭', level:'P1',
    evidence:'PMS 余 ' + quantity + '，' + channels.map(c => platformName(c.platformCode)).join('、') + '均显示已关闭。'
      + closureNote(channels.find(c => c.platformCode === 'MEITUAN')),
    action:closedAction, affected:channels, complete:fullyCovered, interval:5,
    risk:allClosed, clear:channels.some(c => c.bookable) || room.available === 0 })
  const independent = channels.filter(c => c.mode === 'QUOTA')
  const allocations = sum(independent.map(c => c.available))
  const quotaExcess = independent.length > 1 && pmsKnown && room.available > 0 && allocations > room.available
  emit({ kind:'QUOTA', title:'独立库存合计超过 PMS 可售', level:'P2',
    evidence:'独立配额渠道合计 ' + allocations + ' 间，PMS 可售 ' + quantity + allowance(), action:oversoldAction,
    affected:independent, interval:5, risk:quotaExcess, clear:Number.isFinite(allocations) && allocations <= room.available })
  for (const c of channels) {
    const platform = c.platformCode
    const matched = !pending.has(platform) && c.complete
    const clear = c.bookable || room.available === 0
    const mismatch = room.available === 0 && c.bookable
    emit({ platform, kind:'OVERSOLD', level:'P1', title:'PMS 无余房，渠道仍显示可订',
      evidence:'PMS 可售 ' + quantity + '，' + platformName(platform) + '显示可订' + allowance(platform), action:oversoldAction,
      affected:[c], interval:5, risk:mismatch, clear:pmsKnown && (room.available > 0 || c.complete && !c.bookable) })
    emit({ platform, kind:'CLOSED', level:hot ? 'P1' : 'P2', title:hot ? '重点房型渠道关闭' : '房型渠道关闭',
      evidence:'PMS 余 ' + quantity + '，' + platformName(platform) + '已映射产品均关闭。' + closureNote(c), action:closedAction,
      affected:[c], complete:matched, risk:!allClosed && room.available > 0 && c.status === 'CLOSED'
        && !c.controlled && c.mode !== 'MANUAL', clear })
    const overQuota = c.mode === 'QUOTA' && Number.isFinite(c.available) && c.available > c.quota
    emit({ platform, kind:'QUOTA', level:'P2', title:'渠道可售超过独立配额',
      evidence:platformName(platform) + '显示 ' + c.available + ' 间，已分配 ' + c.quota + ' 间' + allowance(platform), action:oversoldAction,
      affected:[c], interval:5, risk:overQuota, clear:Number.isFinite(c.available) && c.mode === 'QUOTA' && !overQuota })
    const shared = c.mode === 'SHARED' && c.bookable && Number.isFinite(c.available) && room.available > 0
    emit({ platform, kind:'INVENTORY', level:'P2', title:'共享库存高于 PMS 可售',
      evidence:platformName(platform) + '显示 ' + c.available + ' 间，PMS 可售 ' + quantity + allowance(platform),
      action:oversoldAction, affected:[c], interval:5, risk:shared && c.available > room.available,
      clear:shared && c.available <= room.available || c.complete && !c.bookable })
    const note = (kind,title,evidence,action,level = 'P3') => signals.push({
      key:ticket(platform,kind,row.date,room.code), kind, title, platform, level, evidence, action,
      roomType:room.name, stayDate:row.date, observedAt:c.updatedAt ?? c.observedAt ?? iso(now), status:'RISK' })
    if (c.packageClosed && !c.controlled) note('PACKAGE','部分套餐关闭','同房型仍有可订产品。',closedAction)
    if (c.mode === 'MANUAL' && (c.bookable && pmsKnown && room.available <= 1 || !c.bookable && room.available > 0 && c.complete)) {
      note('MANUAL','人工库存待确认','PMS 可售 ' + quantity + '，渠道采用人工库存。','请值班人员核对可订余量与最新订单。')
    }
    if (c.status === 'RESTRICTED' && room.available > 0 && !c.controlled) {
      note('RESTRICTED','房型存在限售或无可订套餐','PMS 仍有余量，请核验销售限制。',closedAction)
    }
  }
}

function entryPrice({ state, row, signals, now, entries, pmsStamp }) {
  const entry = row.rooms.filter(room => room.tags.includes('引流'))
  if (!entry.length) return
  const roomType = entry.map(r => r.name).join('、').slice(0, 80)
  const level = 'P3'
  const action = '核对最低可订价、同档竞品与转化。库存充足且转化下降时评估限量引流、价差或权益，销售领先可先维持价格。'
  const remind = (platform,kind,title,evidence,observedAt) => signals.push({
    key:ticket(platform,kind,row.date,'entry'), platform,kind,title,level,evidence,action,stayDate:row.date,roomType,observedAt,status:'RISK' })
  if (isFresh(pmsStamp,now) && entry.every(room => room.available === 0)) {
    remind('PMS','ENTRY','引流房型均无余量','PMS 引流房可售均为 0 间，立即核对是否售罄及替代产品。',iso(pmsStamp))
  }
  for (const platform of platforms) {
    const comparable = asRows(entries).filter(item => item.type === 'price' && item.platform === platform
      && item.comparable === true && item.stayDate === row.date && item.price > 0 && item.ownPrice > 0
      && isFresh(Date.parse(item.at),now) && entry.some(room => [room.name,room.code].includes(item.roomType)))
      .sort((a,b) => Date.parse(b.at)-Date.parse(a.at))[0]
    if (comparable && comparable.ownPrice >= comparable.price * 1.15) {
      remind(platform,'RATE','引流起售价高于同档竞品',
        '同条件本店 ' + comparable.ownPrice + ' 元，竞品 ' + comparable.price + ' 元。',comparable.at)
    }
    const current = room => room.channels.find(c => c.platformCode === platform)
    const channels = row.rooms.map(current)
    if (!channels.every(c => c?.complete && isFresh(Date.parse(c.updatedAt),now))) continue
    const soldOut = entry.every(room => current(room).status === 'SOLD_OUT')
    const observedAt = iso(Math.min(...channels.map(c => Date.parse(c.updatedAt))))
    if (soldOut) remind(platform,'ENTRY','引流产品全部售罄','请立即核对入口产品替代和起售价变化。',observedAt)
    const products = channels.flatMap(c => c.products).filter(p => p.status === 'OPEN')
    if (!products.length || !products.every(p => p.price > 0)) continue
    const price = Math.min(...products.map(p => p.price))
    const key = [platform,row.date].join(':')
    const before = state.entryPrices[key]
    if (soldOut && before && price >= before.price * 1.2 && observedAt > before.observedAt) {
      remind(platform,'PRICE','引流售罄后起售价上涨','最低可订价从 ' + before.price + ' 元涨至 ' + price + ' 元。',observedAt)
    }
    if (entry.some(room => current(room).bookable) && (!before || observedAt > before.observedAt)) {
      state.entryPrices[key] = { price,observedAt }
    }
  }
}

export function analyzeRooms({ hotel, snapshots, views, scopes, roomConfig = {}, config = {}, state = {},
  now = Date.now(), entries = [] }) {
  now = Number(now)
  config = validateRoomConfig(config)
  prepareRoomState(state, hotel, now)
  state.entryPrices ??= {}
  for (const key of Object.keys(state.entryPrices)) if (key.split(':')[1] < day(now)) delete state.entryPrices[key]
  const history = scopedSnapshots(snapshots, hotel, now)
  const latest = history.find(s => s.businessDate === day(now))
  const pmsStamp = Date.parse(latest?.observedAt)
  const mainRooms = roomRows(latest?.physicalInventory)
  const rank = rankRooms(captureRoomHistory(state,history,now),mainRooms,now,config,roomConfig)
  const sources = roomSources(hotel,state,views,scopes,now)
  const suggestions = roomSuggestions(mainRooms,sources,config.mappings)
  const pending = new Set(suggestions.filter(x => !x.confirmed).map(x => x.platformCode))
  const signals = []
  const unmappedRooms = [...mainRooms.values()].filter(room => !suggestions.some(x => x.confirmed && x.roomCode === room.code))
  if (suggestions.length && unmappedRooms.length && !pending.size) {
    signals.push({ key:'PMS:MAPPING', platform:'PMS',kind:'MAPPING',title:'PMS 房型尚未关联平台',
      level:'P3', evidence:'本店有 ' + unmappedRooms.length + ' 个实体房型尚未关联已采集产品。',
      action:'确认是否参与渠道销售。若有销售，请补充房型映射。',status:'RISK',observedAt:latest.observedAt })
  }
  for (const platform of pending) {
    const unmapped = suggestions.filter(x => x.platformCode === platform && !x.confirmed)
    signals.push({ key:platform + ':MAPPING', platform,kind:'MAPPING',title:'新增或未确认房型映射',
      level:'P3', evidence:platformName(platform) + '有 ' + unmapped.length + ' 个产品待确认。',
      action:'按名称、床型、面积、入住人数核对对应的 PMS 实体房型及库存方式。',
      status:'RISK', observedAt:unmapped.length && Object.values(sources[platform].dates)
        .map(data => data.observedAt).filter(Boolean).sort().at(-1) || iso(now) })
  }
  let verified = 0, possible = 0, missingClock = false
  const meituanCells = []
  const dates = inventoryDates(now, config).map(row => {
    const inventory = !row.offset ? mainRooms : roomRows(latest?.roomInventoryByDate,row.date)
    const period = { ...row, ...calendarTotals(latest,row,row.offset,inventory), rooms:[] }
    const daily = Object.entries(sources).map(([platform,source]) => [platform,roomDay(source,platform,row,now)])
    const mt = daily.find(([platform]) => platform === 'MEITUAN')?.[1]
    if (['COMPLETE','PARTIAL'].includes(mt?.status)) {
      for (const cell of mt.products) meituanCells.push({ ...cell, stayDate:row.date })
    }
    const codes = unique([...mainRooms.keys(),...inventory.keys()])
    for (const code of codes) {
      const room = publicRoom(inventory.get(code) ?? { code, name:mainRooms.get(code).name, available:null, capacity:null }, rank.get(code))
      room.channels = daily.map(([platform,data]) => channelRoom(room,platform,data,config,now,row.date,pending.has(platform)))
      possible += room.channels.length
      for (const channel of room.channels) {
        if (!channel.complete || !Number.isFinite(room.available)) continue
        if (!channel.updatedAt) missingClock = true
        else verified++
      }
      period.rooms.push(room)
      detect({ state, signals, row:period, room, now, pmsStamp, pending, config })
    }
    entryPrice({ state, row:period, signals, now, entries, pmsStamp })
    return period
  })
  const alerts = signals.filter(s => s.status === 'RISK')
  const checks = Object.values(state.checks)
  const summary = !isFresh(pmsStamp,now) ? 'PMS 数据缺失或已延迟，分房型风险待核验。'
    : !mainRooms.size ? '未取得 PMS 分房型库存。'
      : !possible ? '暂未取得本店 OTA 房态。'
        : '已核对 ' + verified + '/' + possible + ' 条房型与渠道记录，待复查 ' + checks.length + ' 项。'
          + (pending.size ? '请确认新增产品映射。' : '')
          + (missingClock ? '部分渠道仅有采集时间，暂不据此确认关房。' : '')
          + (sources.CTRIP ? '携程第 14 天未覆盖。' : '')
  return { dates,suggestions,alerts,signals,checks,summary:summary + meituanClosureSummary(meituanCells),observedAt:latest?.observedAt ?? null }
}
