import { createHmac } from 'node:crypto'
import { validMetricDay } from './ota-channel-metrics.mjs'
import { HOUR, MIN, day, local, clock } from './operations/shared.mjs'

const channels = {
  CTRIP:'携程', MEITUAN:'美团', FEIZHU:'飞猪', FRONT_DESK:'前台', DOUYIN:'抖音',
  QUNAR:'去哪儿', DIRECT:'直销', WEDDING:'婚宴', OTHER:'其他', UNKNOWN:'未归类',
}
const validText = s => typeof s === 'string' && s.length > 0 && s.length <= 256 && s.trim() === s
const hash = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)
const timestamp = s => typeof s === 'string'
  && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|\+08:00)$/.test(s)
  && validMetricDay(s.slice(0,10)) ? Date.parse(s) : NaN
const invalid = () => { throw new Error('LUOPAN_ORDER_EVENTS_INVALID') }
// The cancellation report may only give a minute. Its :00 is the start
// of an interval, not proof that the event preceded a same-minute creation.
const latestPossible = e => timestamp(e.occurredAt)+(e.timePrecision==='MINUTE'?MIN-1:0)

// A report must cover the event time, including cancellations of older bookings.
// A booked-on, stay-date or checkout cohort cannot establish that coverage.
function checkedEvents(report) {
  const { tenantId,hotelId,sourceScopeFingerprint,businessDate,observedAt,coveredKinds,
    from,through,totalRows,paginationComplete,events,timePrecision='SECOND' } = report
  const low=timestamp(from), high=timestamp(through), stamp=timestamp(observedAt)
  if (report.version!==1 || !validText(tenantId) || !validText(hotelId)
    || !validText(sourceScopeFingerprint) || !/^[a-f0-9]{16}$/.test(sourceScopeFingerprint)
    || !validMetricDay(businessDate) || !(low<=high && high<=stamp && stamp-high<=MIN)
    || day(low)!==businessDate || day(stamp)!==businessDate
    || !Array.isArray(coveredKinds) || !coveredKinds.length || coveredKinds.length>2
    || new Set(coveredKinds).size!==coveredKinds.length
    || !coveredKinds.every(k=>k==='CREATED' || k==='CANCELLED')
    || !(timePrecision==='SECOND' || (timePrecision==='MINUTE' && coveredKinds.includes('CANCELLED')))
    || paginationComplete!==true || !Array.isArray(events)
    || events.length!==totalRows || totalRows>10_000) invalid()
  const unique=new Map(), created=new Map(), cancelled=new Map()
  for (const e of events) {
    const t=timestamp(e?.occurredAt)
    if (!(low<=t && t<=high) || !hash(e.eventKey) || !hash(e.orderKey)
      || (e.timePrecision===undefined?'SECOND':e.timePrecision)!==(e.kind==='CANCELLED'?timePrecision:'SECOND')
      || (e.timePrecision==='MINUTE' && t%MIN!==0)
      || !coveredKinds.includes(e.kind) || !validText(e.channel) || !Object.hasOwn(channels,e.channel)
      || !(e.roomNights===null || (Number.isSafeInteger(e.roomNights) && e.roomNights>=0 && e.roomNights<=1_000_000))) invalid()
    const duplicate=unique.get(e.eventKey)
    if (duplicate) {
      if (['orderKey','kind','occurredAt','channel','roomNights'].some(k=>e[k]!==duplicate[k])) invalid()
      continue
    }
    unique.set(e.eventKey,e)
    if (e.kind==='CREATED') {
      if (created.has(e.orderKey)) invalid()
      created.set(e.orderKey,t)
    } else {
      const times=cancelled.get(e.orderKey) ?? new Set()
      if (times.has(t)) invalid()
      times.add(t)
      cancelled.set(e.orderKey,times)
    }
  }
  for (const [key,t] of created) {
    const earliest=timePrecision==='MINUTE'?Math.floor(t/MIN)*MIN:t
    if ([...(cancelled.get(key)??[])].some(c=>c<earliest)) invalid()
  }
  return [...unique.values()].sort((a,b)=>latestPossible(a)-latestPossible(b)
    || Number(a.kind==='CANCELLED')-Number(b.kind==='CANCELLED'))
}

export function normalizeLuopanOrderEvents({ tenantId,hotelId,sourceScopeFingerprint,businessDate,
  observedAt,secretKey,from,through,coveredKinds,totalRows,paginationComplete,rows,timePrecision='SECOND' }={}) {
  if (typeof secretKey!=='string' || secretKey.length<20 || !Array.isArray(rows)
    || rows.length>10_000 || rows.length!==totalRows) invalid()
  const key=(type,id)=>createHmac('sha256',secretKey)
    .update(JSON.stringify(['luopan-events-v1',type,tenantId,hotelId,sourceScopeFingerprint,id])).digest('hex')
  const events=rows.map(row=>{
    if (!validText(row?.orderId) || !validText(row.eventId)) invalid()
    const code=row.channel==='FLIGGY'?'FEIZHU':row.channel
    return {orderKey:key('order',row.orderId),eventKey:key('event',row.eventId),
      kind:row.kind,occurredAt:row.occurredAt,timePrecision:row.timePrecision??'SECOND',roomNights:row.roomNights??null,
      channel:validText(code) && Object.hasOwn(channels,code) ? code : 'UNKNOWN'}
  })
  const report={version:1,tenantId,hotelId,sourceScopeFingerprint,businessDate,observedAt,
    from,through,coveredKinds,totalRows,paginationComplete,events,timePrecision}
  checkedEvents(report)
  return report
}

function totals(events,kinds) {
  const nights=kind=>{
    const rows=events.filter(e=>e.kind===kind)
    return kinds.includes(kind) && rows.every(e=>e.roomNights!=null)
      ? rows.reduce((n,e)=>n+e.roomNights,0) : null
  }
  const added=nights('CREATED'), cancelled=nights('CANCELLED')
  return {added,cancelled,net:added==null || cancelled==null ? null : added-cancelled}
}

const label = t => local(t).slice(11,19)
const show = (count,nights,unit) => count==null?'待核验':count+unit+(nights==null?'（间夜待核验）':' / '+nights+' 间夜')

// Each report is self-contained. Never add overlapping snapshots, compare
// disappeared reservations, or leak stable identifiers to the console or brief.
export function luopanOrderActivity(history,now,changedAt=0,periodStart) {
  const s=history.at(-1), r=s?.luopanOrderEvents
  if (!r || s.sourceSystem!=='LUOPAN_CLOUD' || s.businessDateBasis!=='PMS_CONFIRMED'
    || !['COMPLETE','PARTIAL'].includes(s.completeness) || s.forecastVerificationOnly
    || !Number.isFinite(now) || day(now)!==s.businessDate
    || ['tenantId','hotelId','sourceScopeFingerprint','businessDate','observedAt'].some(k=>r[k]!==s[k])) return null
  let events
  try { events=checkedEvents(r) } catch { return null }
  // A scheduled brief begins at the previous snapshot's last incomplete
  // minute, even when only creations were available then. The default remains
  // 120 complete minutes, or (start, end] for older second-precision reports.
  const scheduled=periodStart!==undefined
  const minute=scheduled || r.timePrecision==='MINUTE'
  const through=timestamp(r.through),end=minute?Math.floor(through/MIN)*MIN:through
  const start=scheduled?Math.floor(timestamp(periodStart)/MIN)*MIN:end-2*HOUR, stamp=timestamp(s.observedAt)
  if (!(timestamp(r.from)<=start && start<end && changedAt<=start && stamp<=now && now-end<=HOUR)
    || !Array.isArray(s.sources)) return null
  const sources=s.sources.filter(x=>x?.sourceCode==='LUOPAN_ORDER_EVENTS')
  const source=sources[0], kinds=r.coveredKinds
  if (sources.length!==1 || source.reportType!=='ORDER_EVENTS' || source.observedAt!==s.observedAt
    || source.errorCode || source.completeness!==(kinds.length===2?'COMPLETE':'PARTIAL')) return null
  const window=history.filter(row=>timestamp(row?.observedAt)>=start)
  if (window.filter(row=>timestamp(row.observedAt)===stamp).length!==1 || window.some(row=>
    row.sourceSystem!==s.sourceSystem || row.tenantId!==s.tenantId || row.hotelId!==s.hotelId
    || row.sourceScopeFingerprint!==s.sourceScopeFingerprint || row.businessDate!==s.businessDate)) return null
  const recent=events.filter(e=>{
    const t=timestamp(e.occurredAt)
    return minute?t>=start && t<end:t>start
  })
  const serials=new Map(), byChannel=new Map()
  const details=recent.map(e=>{
    if (!serials.has(e.orderKey)) serials.set(e.orderKey,serials.size+1)
    if (!byChannel.has(e.channel)) byChannel.set(e.channel,[])
    byChannel.get(e.channel).push(e)
    return {sequence:serials.get(e.orderKey),kind:e.kind,occurredAt:e.occurredAt,
      timePrecision:e.timePrecision??'SECOND',channel:channels[e.channel],roomNights:e.roomNights}
  })
  const total=totals(recent,kinds)
  const count=(rows,kind)=>kinds.includes(kind)?rows.filter(e=>e.kind===kind).length:null
  const created=count(recent,'CREATED'), cancelled=count(recent,'CANCELLED')
  const affected=cancelled==null?null:new Set(recent.filter(e=>e.kind==='CANCELLED').map(e=>e.orderKey)).size
  // If a creation lacks a channel, a cancellation tagged 携程 cannot prove
  // 携程 had zero creations. Keep verified store totals and the unknown bucket.
  const unknown=new Set((byChannel.get('UNKNOWN')??[]).map(e=>e.kind))
  const breakdown=[...byChannel].map(([channel,rows])=>{
    const known=channel==='UNKNOWN'?kinds:kinds.filter(k=>!unknown.has(k))
    return {
      name:channels[channel],...totals(rows,known),revenue:null,adr:null,
      createdOrders:known.includes('CREATED')?count(rows,'CREATED'):null,
      cancellationEvents:known.includes('CANCELLED')?count(rows,'CANCELLED'):null,
    }
  })
  const range=minute?clock(start)+' 起至 '+clock(end)+' 前，按完整分钟':label(start)+'–'+label(end)
  const basis=(scheduled?'罗盘本时段':'罗盘近两小时')+'（'+range+'）按新增、取消的实际发生时间统计。'
    +(unknown.size?'部分渠道待核验，未归类订单计入全店统计。':'')
  const summary='新增 '+show(created,total.added,' 单')+'，取消 '+show(cancelled,total.cancelled,' 次')
    +(affected?'，涉及 '+affected+' 单':'')+(total.net!=null?'，新增减取消 '+total.net+' 间夜':'')
  return {...total,start:new Date(start).toISOString(),end:minute?new Date(end).toISOString():r.through,
    endExclusive:minute,basis,channels:breakdown,
    events:{createdOrders:created,cancellationEvents:cancelled,cancelledOrders:affected,summary,details}}
}
