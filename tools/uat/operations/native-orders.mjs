import { DAILY_ORDER_CHANNELS, normalizeDailyOrderSummary } from '../daily-order-summary.mjs'
import { cloudProfileId } from '../ota-cloud-browser-policy.mjs'
import { validMetricDay } from '../ota-channel-metrics.mjs'
import { DAY, HOUR, MIN, at, clock, day, local, round, sum } from './shared.mjs'

const rows = value => Array.isArray(value) ? value : []
const count = v => Number.isSafeInteger(v) && v >= 0 && v <= 10_000_000
const positive = v => Number.isFinite(v) && v >= 0
const percent = v => positive(v) && v <= 100
const fmt = d => d.slice(5)
const fresh = (t, now) => t <= now && now - t <= HOUR
const object = x => !!x && typeof x === 'object' && !Array.isArray(x)
const label = (s, observedAt=s.observedAt) => fmt(s.businessDate)+' '+clock(Date.parse(observedAt))
const completeSource = (s, code) => rows(s.sources).some(x => x.sourceCode === code && x.completeness === 'COMPLETE' && !x.errorCode)

// The aggregate 已售房 row is one stock count per stay date. Neither
// 预抵 nor 在住 identifies a new booking or a cancellation.
function luopanCalendar(s) {
  if (s.completeness !== 'COMPLETE' || s.businessDateBasis !== 'PMS_CONFIRMED'
    || s.overview?.stayDate !== s.businessDate || rows(s.futureDaily).length !== 14) return null
  for (const code of ['LUOPAN_BUSINESS_DATE','LUOPAN_ROOM_FORECAST','LUOPAN_PHYSICAL_INVENTORY']) {
    const matches = rows(s.sources).filter(x => x?.sourceCode === code)
    if (matches.length !== 1 || matches[0].completeness !== 'COMPLETE' || matches[0].errorCode
      || matches[0].observedAt !== s.observedAt) return null
  }
  const calendar = new Map()
  for (const row of [s.overview, ...s.futureDaily]) {
    if (!row || calendar.has(row.stayDate) || !count(row.soldRooms) || row.roomNights !== row.soldRooms
      || !count(row.roomCount) || !row.roomCount || !count(row.availableRooms)
      || ![row.maintainingRooms,row.ownUseRooms].every(n => n == null || count(n))
      || row.soldRooms + row.availableRooms + (row.maintainingRooms ?? 0) + (row.ownUseRooms ?? 0) !== row.roomCount) return null
    calendar.set(row.stayDate, row)
  }
  return calendar
}

// Input is the time-ordered, post-cutover store history from pmsSources.
// Keep the comparison in explanatory text, outside order totals and signals.
export function luopanRoomChangeBasis(history, now, hasEvents=false) {
  const s = history.at(-1)
  const timeOf = row => typeof row?.observedAt === 'string'
    && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|\+08:00)$/.test(row.observedAt)
    && validMetricDay(row.observedAt.slice(0,10)) ? Date.parse(row.observedAt) : NaN
  const end = timeOf(s)
  if (!Number.isFinite(now) || !fresh(end,now) || !s.tenantId || !s.hotelId
    || s.businessDate !== day(now) || day(end) !== s.businessDate
    || typeof s.sourceScopeFingerprint !== 'string' || !/^[a-f0-9]{16}$/.test(s.sourceScopeFingerprint)) return null
  const target = end - 2*HOUR
  const samples = history.map(row => ({ row, time:timeOf(row) }))
  const distance = sample => Math.abs(sample.time-target)
  const candidates = samples.filter(x => distance(x) <= 15*MIN).sort((a,b) => distance(a)-distance(b))
  if (!candidates.length || day(candidates[0].time) !== s.businessDate
    || (candidates[1] && distance(candidates[1]) === distance(candidates[0]))) return null
  const { row:from, time:start } = candidates[0]
  const window = samples.filter(x => x.time >= start && x.time <= end)
  if (window.filter(x => x.time === end).length !== 1 || window.some(({row:x}) => x.forecastVerificationOnly
    || x.sourceSystem !== 'LUOPAN_CLOUD' || x.hotelId !== s.hotelId || x.tenantId !== s.tenantId
    || x.businessDate !== s.businessDate || x.sourceScopeFingerprint !== s.sourceScopeFingerprint)) return null
  const before = luopanCalendar(from), after = luopanCalendar(s)
  if (!before || !after) return null
  const changes = []
  for (let i=0; i<=14; i++) {
    const date = day(at(s.businessDate) + i*DAY)
    const a = before.get(date), b = after.get(date)
    if (!a || !b || a.roomCount !== b.roomCount) return null
    changes.push(b.soldRooms - a.soldRooms)
  }
  const signed = n => (n > 0 ? '+' : '') + n + ' 间夜'
  return '罗盘近两小时已售房态净变化（'+clock(start)+'–'+clock(end)+'）'
    +'今日 '+signed(changes[0])+'，未来14天 '+signed(sum(changes.slice(1)))+'，合计 '+signed(sum(changes))
    +'。改期也会影响房态，'+(hasEvents?'与订单事件分列。':'暂不能拆分新增与取消。')
}

const channelSplit = (channels, field, total) => {
  if (!object(channels) || !positive(total) || !Object.values(channels).every(x => positive(x?.[field]))
    || sum(Object.values(channels).map(x => x[field])) !== total) return ''
  const parts = [['CTRIP','携程'],['MEITUAN','美团']].flatMap(([key,name]) =>
    channels[key]?.[field] > 0 ? [name + round(channels[key][field])] : [])
  return parts.length ? '（含' + parts.join('、') + '）' : ''
}

// All fields below describe the original provider's cohort. They are never
// added to the two-hour PMS net change, or used as a channel payment count.
function goldenSwan(s, orders, now) {
  const coverage = orders?.coverage
  const through = coverage?.createdThrough
  const stamp = Date.parse(orders?.observedAt)
  if (orders?.businessDate !== s.businessDate || orders.dateBasis !== 'SHANGHAI_CALENDAR_DATE'
    || !fresh(stamp,now) || coverage?.plannedFrom !== s.businessDate
    || !validMetricDay(coverage.plannedThrough) || coverage.plannedThrough < s.businessDate
    || coverage.createdFrom !== s.businessDate + ' 00:00:00'
    || typeof through !== 'string' || through.slice(0,10) !== s.businessDate
    || through !== local(stamp).slice(0,19).replace('T',' ')) return []
  const r=orders.reservations, a=orders.arrivals, c=orders.cancellations
  const notes=[]
  if (completeSource(s,'GOLDEN_SWAN_NATIVE_RESERVATIONS')
    && [r?.createdOrders,r?.activeRoomOrders,r?.plannedRoomNights].every(count)) {
    notes.push('金天鹅 '+label(s,orders.observedAt)+' 下单（预抵至 '+coverage.plannedThrough+'）'
      +'预订单 '+r.createdOrders+' 单，有效 '+r.activeRoomOrders+' 房单，计划 '+r.plannedRoomNights+' 间夜'
      +channelSplit(r.roomOrdersByChannel,'plannedRoomNights',r.plannedRoomNights))
  }
  const events=[]
  if (completeSource(s,'GOLDEN_SWAN_NATIVE_ARRIVALS') && count(a?.registeredRoomOrders)) {
    events.push('登记入住 '+a.registeredRoomOrders+' 房单')
  }
  if (completeSource(s,'GOLDEN_SWAN_NATIVE_CANCELLATIONS') && count(c?.events) && count(c?.affectedOrders)
    && c.affectedOrders <= c.events) events.push('取消 '+c.events+' 次，涉及 '+c.affectedOrders+' 母单')
  if (events.length) notes.push('金天鹅 '+label(s,orders.observedAt)+' '+events.join('，'))
  return notes
}

function zhuzhe(s, orders, now) {
  if (orders?.provider !== s.vendorKey || orders.date !== s.businessDate || orders.unit !== 'ROOM_ORDER'
    || s.nativeContractVersion !== 1 || s.completeness !== 'COMPLETE') return []
  const valid = (item,filter) => item?.unit === 'ROOM_ORDER' && item.filter === filter && item.from === s.businessDate
    && item.through === s.businessDate && fresh(Date.parse(item.observedAt),now)
    && Date.parse(item.observedAt) === Date.parse(s.observedAt)
  const items=[]
  const {daily,arrivals} = orders
  if (valid(daily,'ORDER_DATE') && [daily.totals?.roomOrders,daily.totals?.active,daily.totals?.canceled].every(count)
    && daily.totals.active + daily.totals.canceled <= daily.totals.roomOrders) {
    items.push('下单 '+daily.totals.roomOrders+' 房单，有效 '+daily.totals.active
      +channelSplit(daily.byChannel,'active',daily.totals.active)+'，已取消 '+daily.totals.canceled)
  }
  if (valid(arrivals,'ARRIVAL_DATE') && count(arrivals.totals?.arrived)) items.push('按抵店日登记入住 '+arrivals.totals.arrived+' 房单')
  return items.length ? ['住哲云 '+label(s)+' '+items.join('，')] : []
}

function pilotOrders(s,now) {
  const activity = s.orderActivity
  const stamp = Date.parse(activity?.observedAt)
  if (!fresh(stamp,now) || day(stamp) !== s.businessDate || !object(activity?.byChannel)
    || Object.keys(activity.byChannel).some(k => ![...DAILY_ORDER_CHANNELS,'TONGCHENG','TMC'].includes(k))) return []
  const buckets = Object.values(activity.byChannel)
  const total = k => buckets.every(b => count(b?.[k])) ? buckets.reduce((n,b) => n+b[k],0) : null
  const active=total('active'), canceled=total('canceled'), arrived=total('arrived')
  if (!count(active) || !count(canceled)) return []
  return ['住哲 '+label(s,activity.observedAt)+' 下单有效 '+active+' 房单'+channelSplit(activity.byChannel,'active',active)
    +'，已取消 '+canceled+' 房单'+(activity.arrivalsVerified && count(arrived) ? '，登记入住 '+arrived+' 房单' : '')]
}

function pmsNotes(hotel,snapshots,now) {
  const changed = hotel.pmsChangedAt ? Date.parse(hotel.pmsChangedAt) : 0
  const s = rows(snapshots).filter(row => row?.tenantId === hotel.tenantId && row.hotelId === hotel.hotelId
    && row.sourceSystem === hotel.pmsSystemCode && !row.forecastVerificationOnly
    && Date.parse(row.observedAt) >= changed && fresh(Date.parse(row.observedAt),now))
    .sort((a,b)=>Date.parse(b.observedAt)-Date.parse(a.observedAt))[0]
  if (!s || !validMetricDay(s.businessDate) || s.businessDate > day(now) || s.businessDate < day(now-DAY)) return []
  if (s.source === 'ZHUZHE_016_REALTIME' && hotel.hotelCode === '016' && hotel.hotelCode === s.hotelCode
    && s.sourceSystem === 'OTHER' && /住哲|旅智云/.test(hotel.pmsSystemName)) return pilotOrders(s,now)
  if (s.businessDateBasis !== 'PMS_CONFIRMED' || !['COMPLETE','PARTIAL'].includes(s.completeness)) return []
  if (s.sourceSystem === 'OTHER') {
    const name = String(hotel.pmsSystemName ?? '').normalize('NFKC').trim().toLowerCase()
    if (s.vendorKey === 'OTHER:金天鹅' && name === '金天鹅') return goldenSwan(s,s.nativeOrders,now)
    if (s.vendorKey === 'OTHER:住哲云pms' && name === '住哲云pms') return zhuzhe(s,s.nativeOrders,now)
    return []
  }
  if (s.sourceSystem === 'LUOPAN_CLOUD') {
    const r=s.validStayedOrderSummary
    const end=day(Date.parse(s.businessDate)-DAY)
    if (!completeSource(s,'LUOPAN_ORDER_DETAIL') || r?.businessDate !== s.businessDate || r.throughDate !== end
      || r.monthStart !== end.slice(0,8)+'01' || r.deduplicationBasis !== 'HMAC_INTERNAL_REGISTRATION_ID'
      || !count(r.validStayedOrderCount) || !count(r.fetchedRowCount) || !(r.pageCount > 0)
      || r.statusCounts?.OTHER !== 0 || r.statusCounts?.IN_HOUSE !== 0 || !(r.validStayedOrderCount <= r.statusCounts?.CHECKED_OUT)
      || !(r.statusCounts.CHECKED_OUT <= r.fetchedRowCount)) return []
    return ['罗盘 '+fmt(r.monthStart)+' 至 '+fmt(end)+' 按退房日去重，有效已退房 '+r.validStayedOrderCount+' 单']
  }
  if (['MEITUAN_BIEYANGHONG','YILIAN_CLOUD'].includes(s.sourceSystem)
    && rows(s.sources).some(x => x.reportType === 'ORDER_DETAIL' && x.completeness === 'COMPLETE' && !x.errorCode)) {
    const summary=normalizeDailyOrderSummary(s.dailyOrderSummary,{businessDate:s.businessDate})
    if (!summary) return []
    const total=key=>sum(Object.values(summary.byChannel).map(b=>b[key]))
    const active=total('active')
    if (total('today')+total('future') > active + .001) return []
    return ['PMS '+fmt(s.businessDate)+' 下单，采集于 '+fmt(day(Date.parse(s.observedAt)))+' '+clock(Date.parse(s.observedAt))
      +'，有效 '+active+' 间夜'+channelSplit(summary.byChannel,'active',active)
      +'，其中未来抵店 '+total('future')+' 间夜，已取消 '+total('canceled')+' 间夜']
  }
  return []
}

function ctripNotes(hotel,views,now) {
  const selected=rows(views).filter(v => v?.platformCode === 'CTRIP')
  if (selected.length !== 1) return []
  const {binding,latest} = selected[0]
  if (!binding?.hotelId || binding.state !== 'READY' || latest?.version !== 1
    || !['COMPLETE','PARTIAL'].includes(latest.status) || latest.hotelId !== binding.hotelId
    || !hotel.tenantId || !hotel.hotelId || latest.profileId !== cloudProfileId({tenantId:hotel.tenantId,
      hotelId:hotel.hotelId,platformCode:'CTRIP',store:{code:hotel.hotelCode,name:hotel.hotelName}})) return []
  const today=day(now), yesterday=day(now-DAY), start=day(now-30*DAY)
  if (latest.window?.today !== today || latest.window.timezone !== 'Asia/Shanghai'
    || latest.window.startDate !== start || latest.window.endDate !== yesterday
    || !(Date.parse(latest.startedAt) <= Date.parse(latest.completedAt) && Date.parse(latest.completedAt) <= now)
    || day(Date.parse(latest.startedAt)) !== today) return []
  const daySeries = values => rows(values).length===30 && values.every((v,i)=>v?.date===day(now-(30-i)*DAY))
  const notes=[]
  const traffic=latest.datasets?.traffic
  const t=traffic?.data
  if (['COMPLETE','PARTIAL'].includes(traffic?.status) && t?.platform==='Ctrip' && t.startDate===start && t.endDate===yesterday
    && daySeries(t.own)) {
    const r=t.own.at(-1), peer=daySeries(t.competitorAverage) ? t.competitorAverage.at(-1) : null
    if (count(r.visitors) && count(r.orders)) {
      const rate = r.visitors > 0 && percent(r.conversionPercent)
      notes.push('携程 '+fmt(yesterday)+' 历史下单漏斗'+(count(r.pageViews)?'，浏览 '+r.pageViews+' 次':'')
        +'，访客 '+r.visitors+' 人，平台订单 '+r.orders+' 单'
        +(rate ? '，平台转化率 '+round(r.conversionPercent)+'%'
          +(percent(peer?.conversionPercent) && peer.visitors > 0 ? '（竞争圈 '+round(peer.conversionPercent)+'%）' : '') : ''))
    }
  }
  const cohorts=[]
  for (const [source,basis,name] of [['ordersByBooking','OrderDate','下单日'],['ordersByArrival','ArrivalDate','预抵日']]) {
    const section=latest.datasets?.[source], r=section?.data
    if (section?.status !== 'COMPLETE' || r?.scope !== 'EBOOKING_ALL_ORDERS' || r.basis !== basis
      || r.timezone !== 'Asia/Shanghai' || r.startDate !== start || r.endDate !== yesterday || !r.complete
      || !r.paginationComplete || !count(r.fetchedRecords) || r.fetchedRecords !== r.totalRecords || r.unknownOrders !== 0
      || r.pendingModificationOrders !== 0 || r.issue || !daySeries(r.daily)
      || !r.daily.every(d=>count(d.effectiveOrders) && count(d.roomNights))
      || sum(r.daily.map(d=>d.effectiveOrders)) !== r.effectiveOrders || sum(r.daily.map(d=>d.roomNights)) !== r.roomNights) continue
    const last=r.daily.at(-1)
    cohorts.push(name+'有效 '+last.effectiveOrders+' 单，订单全程 '+last.roomNights+' 间夜')
  }
  if (cohorts.length) notes.push('携程后台全渠道 '+fmt(yesterday)+'（与 PMS 分列）'+cohorts.join('。'))
  return notes
}

export function nativeOrderNotes({hotel,snapshots,views,now=Date.now()}) {
  if (!hotel?.tenantId || !hotel.hotelId || !Number.isFinite(Number(now))) return []
  const notes=[]
  // A malformed historical OTA payload cannot hide an independently verified PMS report.
  for (const [reader,source] of [[pmsNotes,snapshots],[ctripNotes,views]]) {
    try { notes.push(...reader(hotel,source,Number(now))) } catch { /* Unsupported or unscoped report. */ }
  }
  return notes
}
