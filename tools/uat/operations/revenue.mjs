import { DAY,HOUR,MIN,at,iso,time,day,closest,mean,round,ratio,difference,sum,nonnegative,platformName } from './shared.mjs'
import { validMetricDay } from '../ota-channel-metrics.mjs'
import { luopanRoomChangeBasis } from './native-orders.mjs'
import { luopanOrderActivity } from '../luopan-order-events.mjs'
import { roomNightNote } from '../bieyanghong-night-audit.mjs'

const names={CTRIP:'携程',MEITUAN:'美团',FLIGGY:'飞猪',FEIZHU:'飞猪',FRONT_DESK:'前台',DOUYIN:'抖音',QUNAR:'去哪儿',DIRECT:'直销',OTHER:'其他',UNKNOWN:'未归类'}
const periodKey = (date,c) => c.holidays.includes(date) ? 'holiday' : new Date(date).getUTCDay()
export function targetsFor(date,c) {
  const rows=c.targets
  const get=k=>rows.find(r=>r.date===k)
  const annual=get(date.slice(0,4)), month=get(date.slice(0,7))
  const days=new Date(Date.UTC(+date.slice(0,4),+date.slice(5,7),0)).getUTCDate()
  const leap=new Date(Date.UTC(+date.slice(0,4),1,29)).getUTCDate()===29
  const plan={...annual,...month,revenue:month?.revenue!=null?ratio(month.revenue,days):ratio(annual?.revenue,leap?366:365)}
  const regular=get([0,6].includes(new Date(date).getUTCDay())?'weekend':'weekday')
  return {...plan,...regular,...get(date),date,prorated:get(date)?.revenue==null && regular?.revenue==null && plan.revenue!=null}
}
export function pmsSources(hotel, snapshots, now) {
  const since=Date.parse(hotel.pmsChangedAt ?? '1970-01-01')
  return snapshots.filter(s=>s && s.tenantId===hotel.tenantId && s.hotelId===hotel.hotelId &&
    s.sourceSystem===hotel.pmsSystemCode && !s.forecastVerificationOnly && validMetricDay(s.businessDate) &&
    (s.source==='ZHUZHE_016_REALTIME' || (s.businessDateBasis==='PMS_CONFIRMED' &&
      ['PARTIAL','COMPLETE'].includes(s.completeness) && s.overview &&
      (!s.overview.stayDate || s.overview.stayDate===s.businessDate))) &&
    Date.parse(s.observedAt)>=Math.max(since,at(s.businessDate)) && Date.parse(s.observedAt)<=now)
    .sort((a,b)=>Date.parse(a.observedAt)-Date.parse(b.observedAt))
}
// LuoPan reports simple occupancy against operating rooms. Reconcile the
// room counts before using that denominator. RevPAR still uses physical rooms.
export function operatingRooms(s) {
  const o=s?.overview
  if (s?.sourceSystem!=='LUOPAN_CLOUD' || s.completeness!=='COMPLETE' ||
      s.businessDateBasis!=='PMS_CONFIRMED' || !o || o.stayDate!==s.businessDate ||
      ![o.roomCount,o.roomNights,o.availableRooms,o.maintainingRooms,o.ownUseRooms]
        .every(x=>Number.isSafeInteger(x) && x>=0) || o.ownUseRooms!==0 ||
      o.soldRooms!==o.roomNights) return null
  const capacity=o.availableRooms+o.roomNights
  return capacity>0 && capacity+o.maintainingRooms===o.roomCount &&
    ratio(o.roomNights,capacity,100)===o.occupancyRate ? capacity : null
}
// Only an exact half-cent tie can have two valid nearest-cent prices.
// Check with integer cents, without widening the seven-field audit tolerance.
function verifiedAdr(revenue,sold,reported) {
  const cents=n=>Number.isFinite(n)&&n>=0&&n===Math.round(n*100)/100?Math.round(n*100):NaN
  const fee=cents(revenue), price=cents(reported)
  if (Number.isSafeInteger(sold) && sold>0 && Number.isSafeInteger(fee*2) &&
      Number.isSafeInteger(price*sold*2) && 2*Math.abs(fee-price*sold)===sold) return reported
  return ratio(revenue,sold)
}
export function readPmsMetrics(s) {
  const z=s.source==='ZHUZHE_016_REALTIME', row=s.overview
  const amount=v=>v!=null && v!=='' ? nonnegative(Number(v)):null
  const revenue=z?amount(s.metrics?.estimatedRoomRevenue):nonnegative(row.roomFee)
  const rooms=nonnegative(z?s.roomstate?.physicalRooms:row.roomCount)||null
  const available=nonnegative(z?s.roomstate?.sellableRooms:row.availableRooms)
  const sold=z?amount(s.metrics?.estimatedRoomNights):nonnegative(row.roomNights??(s.vendorKey==='OTHER:金天鹅'?row.soldRooms:null))
  return {at:s.observedAt,businessDate:s.businessDate,revenue,rooms,sold,
    available:rooms && available>rooms ? null : available,occ:ratio(sold,operatingRooms(s)??rooms,100),
    adr:s.sourceSystem==='LUOPAN_CLOUD'?verifiedAdr(revenue,sold,row.adr):ratio(revenue,sold),revpar:ratio(revenue,rooms)}
}
const pending = basis => ({added:null,cancelled:null,net:null,channels:[],basis})
// Never count a room-order, a guest count or an occupied-room delta as a booked night.
export function orderActivity(rows, now, changedAt=0) {
  const s=rows.at(-1)
  if (s?.sourceSystem==='LUOPAN_CLOUD') {
    const activity=luopanOrderActivity(rows,now,changedAt)
    const stock=luopanRoomChangeBasis(rows,now,!!activity)
    if (activity) return {...activity,basis:activity.basis+(stock??'')}
    return pending(stock ?? '罗盘近两小时房态缺少可比快照，暂不能拆分新增与取消。')
  }
  if (!s || now-Date.parse(s.observedAt)>60*MIN || s.completeness!=='COMPLETE' ||
    !['MEITUAN_BIEYANGHONG','YILIAN_CLOUD'].includes(s.sourceSystem) || !Array.isArray(s.orders))
    return pending('缺少可对账的订单间夜变更，渠道支付量另列')
  const t=Date.parse(s.observedAt)
  const from=closest(rows.filter(x=>x.businessDate===s.businessDate && x.completeness==='COMPLETE' &&
    Array.isArray(x.orders)),t-2*HOUR,x=>Date.parse(x.observedAt))
  if (!from) return pending('缺少两小时前同营业日订单快照')
  const window=rows.filter(x=>Date.parse(x.observedAt)>=Date.parse(from.observedAt) && x.businessDate===s.businessDate &&
    x.completeness==='COMPLETE' && Array.isArray(x.orders))
  const channels = new Map()
  const apply = (r,n) => {
    if (!n) return
    const name=Object.hasOwn(names,r.channel)?names[r.channel]:'未归类'
    const line=channels.get(name)??{name,added:0,cancelled:0,net:0,revenue:null,adr:null}
    line[n>0?'added':'cancelled']+=Math.abs(n)
    line.net=round(line.net+n)
    channels.set(name,line)
  }
  let before
  for (const row of window) {
    const current = new Map()
    for (const r of row.orders) {
      if (!r.key || current.has(r.key) || !['ACTIVE','CANCELLED'].includes(r.status) || nonnegative(r.roomNights)==null)
        return pending('订单状态或去重标识待核验')
      current.set(r.key,r)
    }
    if (before) {
      const seen=new Set()
      for (const r of current.values()) {
        const prev=before.get(r.key)??before.get(r.legacyKey)
        if (prev) seen.add(prev.key)
        const orig=prev?.status==='ACTIVE'?prev.roomNights:0
        const next=r.status==='ACTIVE'?r.roomNights:0
        if (prev && prev.channel!==r.channel) { apply(prev,-orig);apply(r,next) }
        else apply(r,next-orig)
      }
      if ([...before.values()].some(r=>r.status==='ACTIVE' && !seen.has(r.key)))
        return pending('存在未确认取消的消失订单，暂不统计')
    }
    before=current
  }
  const items=[...channels.values()]
  const total=k=>round(items.reduce((n,x)=>n+x[k],0))
  return {added:total('added'),cancelled:total('cancelled'),net:total('net'),channels:items,
    basis:'近两小时同口径订单快照间夜变化，含未来入住和改期',start:from.observedAt,end:s.observedAt}
}
export function recordAudit(state,entry,atTime,c) {
  const audits=state.audits??=[]
  const existing=audits.find(x=>x.date===entry.date)
  if (existing && (existing.at>=atTime || ['rooms','sold','revenue'].every(k=>existing[k]===entry[k]))) return
  if (existing) (state.auditRevisions??=[]).push(existing)
  const row={date:entry.date,at:atTime,source:entry.source,revenue:entry.revenue,sold:entry.sold,rooms:entry.rooms,
    target:state.days?.find(d=>d.date===entry.date)?.target??targetsFor(entry.date,c).revenue}
  if (existing) audits.splice(audits.indexOf(existing),1)
  audits.push(row)
  const daily=state.days?.find(d=>d.date===entry.date)
  for (const f of state.forecasts??[]) if(f.date===entry.date) f.error=difference(f.forecast,row.revenue)
  if(daily) daily.forecastError=difference(daily.forecast,row.revenue)
}

function project(p, points, audits, predictions, config, channels, now) {
  const empty=explanation=>({forecast:null,forecastOcc:null,forecastRevpar:null,forecastAdr:null,remaining:null,
    forecastGap:null,requiredAdr:null,explanation})
  if (!config.forecast) return empty('预测未启用')
  if (!p.rooms || [p.sold,p.revenue,p.available].some(n=>n==null) || p.businessDate!==day(now) ||
    now-Date.parse(p.at)>HOUR) return empty('缺少及时、同一营业日的房量与房费')
  const recent=delta=>closest(points.filter(x=>x.businessDate===p.businessDate),Date.parse(p.at)-delta*HOUR,x=>Date.parse(x.at))
  const changes = [2,6].map(n=>difference(p.sold,recent(n)?.sold))
  const samples=[]
  for(const a of audits) {
    if(a.date>=p.businessDate || at(a.date)<now-120*DAY || a.rooms!==p.rooms ||
       periodKey(a.date,config)!==periodKey(p.businessDate,config)) continue
    const x=closest(points.filter(v=>v.businessDate===a.date),at(a.date)+(Date.parse(p.at)-at(p.businessDate)),v=>Date.parse(v.at))
    if(!x || x.sold==null || x.revenue==null) continue
    const delta=a.sold-x.sold
    samples.push({delta,price:delta>0 && a.revenue>x.revenue?(a.revenue-x.revenue)/delta:null})
  }
  const prices=samples.map(s=>s.price).filter(Number.isFinite)
  const note=changes.map((n,i)=>n==null?'': '近'+[2,6][i]+'小时在册间夜变化 '+n).filter(Boolean).join('，')
  if(samples.length<3 || prices.length<3) return empty('同星期或节假日同刻夜审样本 '+samples.length+' 天，至少需 3 个有效增售样本。'+note)
  const historical=mean(samples.map(s=>s.delta))
  const pace=mean(changes.flatMap((n,i)=>n==null?[]:[n/[2,6][i]]))
  const demand=mean(channels.flatMap(c=>c.metrics.filter(m=>['APP_VISITORS','BROWSE_UV'].includes(m.id))
    .map(m=>m.peerGrowth).filter(Number.isFinite)))
  const base=pace==null?historical:historical*0.8+pace*Math.min(6,24-time(now))*0.2
  const remaining=Math.max(-p.sold,Math.min(p.available,Math.round(base*(1+Math.max(-0.1,Math.min(0.1,(demand??0)/500))))))
  const price=remaining>=0?mean(prices):p.adr
  const forecast=round(Math.max(0,p.revenue+price*remaining)), sold=p.sold+remaining
  const errors=predictions.filter(x=>x.hour===time(now) && Number.isFinite(x.error)).map(x=>Math.abs(x.error))
  return {forecast,remaining,forecastGap:difference(p.target,forecast),forecastAdr:ratio(forecast,sold),
    forecastOcc:ratio(sold,p.rooms,100),forecastRevpar:ratio(forecast,p.rooms),requiredAdr:p.gap>0?ratio(p.gap,remaining):null,
    explanation:'同类日期 '+samples.length+' 天夜审，历史剩余净增 '+historical+' 间夜，增售均价 '+price+' 元。'+note+
      (demand!=null?'。同行访客增幅 '+demand+'%。':'。')+(errors.length>=10?'同期回测 '+errors.length+' 次，房费平均绝对误差 '+mean(errors)+' 元。':'回测不足，不给出置信区间。')}
}
export function revenueView({hotel,snapshots,state,config,channels,now,save}) {
  const rows=pmsSources(hotel,snapshots,now)
  const readings=rows.map(readPmsMetrics)
  const latest=readings.at(-1)
  const points = new Map((state.points??[]).map(x=>[x.at.slice(0,13),x]))
  for (const x of readings) {
    const key=iso(Date.parse(x.at)).slice(0,13)
    const old=points.get(key)
    if (!old || Date.parse(old.at)<Date.parse(x.at)) points.set(key,{...x,at:iso(Date.parse(x.at))})
    else if (Date.parse(old.at)===Date.parse(x.at)) Object.assign(old,{occ:x.occ,adr:x.adr})
  }
  const series=[...points.values()].filter(x=>Date.parse(x.at)>=now-365*DAY).sort((a,b)=>a.at.localeCompare(b.at))
  const d=latest?.businessDate??day(now), targetInfo=targetsFor(d,config)
  const p=latest??{at:null,revenue:null,rooms:null,sold:null,available:null,occ:null,adr:null,revpar:null}
  const target=targetInfo.revenue, gap=difference(target,p.revenue)
  const forecast=project({...p,target,gap},series,state.audits??[],state.forecasts??[],config,channels,now)
  const pms={...p,observedAt:p.at,businessDate:d,target,gap,targetInfo,completion:ratio(p.revenue,target,100),
    roomNightNote:roomNightNote(rows.at(-1)),
    selloutAdr:gap>0?ratio(gap,p.available):null,...forecast,basis:!latest?'缺少已核验营业日':
      (d!==day(now)?'跨日营业日，单列':now-Date.parse(p.at)>HOUR?'已过时，仅供参考':'当日预计房费')+
       (targetInfo.prorated?' · 按期间目标日均分摊':'')}
  if (latest && d===day(now) && now-Date.parse(p.at)<=HOUR) {
    const point=points.get(iso(Date.parse(p.at)).slice(0,13))
    if(point) Object.assign(point,{forecast:pms.forecast,forecastOcc:pms.forecastOcc})
    if (save && pms.forecast!=null) {
      const list=state.forecasts??=[]
      const hour=time(now)
      if (!list.some(x=>x.date===d && x.hour===hour)) list.push({date:d,hour,forecast:pms.forecast,at:iso(now)})
    }
  }
  if(save) state.points=series
  const trend=series.filter(x=>x.businessDate===d).map(x=>({...x,forecast:x.forecast??null,forecastOcc:x.forecastOcc??null}))
  const entries=(state.entries??[]).filter(x=>day(Date.parse(x.at))===day(now))
  const scenarios=entries.filter(e=>e.type==='scenario').map(({label,nights,price,fee})=>({label,nights,price,
    net:p.available!=null&&nights<=p.available?round(nights*price-fee):null}))
  const costs=[...new Map(entries.filter(x=>x.type==='cost').map(e=>[e.platform,e])).values()].map(e=>({
    platform:e.platform,spend:e.spend,net:round(e.revenue-e.fee-e.subsidy-e.refund-e.spend),roas:ratio(e.attributedRevenue,e.spend)}))
  const review=costs.map(x=>platformName(x.platform)+' 扣除费用、补贴、退款和推广后净贡献 '+x.net+' 元，推广产出比 '+(x.roas??'待核验'))
  const promotions=new Map(entries.filter(e=>e.type==='promotion').map(e=>[e.platform,e]))
  for(const [key,e] of promotions) {
    const cost=costs.find(c=>c.platform===key)
    review.push(platformName(key)+' · 人工核查活动 '+e.campaign+'。限制记录 '+e.restrictions+'。归因订单 '+
      (e.attributedOrders??'未核验')+'，自然访客 '+(e.organicVisitors??'未核验')+
      (cost && e.attributedOrders>0?'，单笔获客成本 '+ratio(cost.spend,e.attributedOrders)+' 元':''))
  }
  for (const e of entries.filter(x=>x.type==='price' && now-Date.parse(x.at)<=2*HOUR)) {
    const spread=ratio(e.ownPrice-e.price,e.price,100)
    review.push(e.stayDate+' '+e.roomType+' 对比 '+e.competitor+'，'+(e.comparable?'同条件价差 '+spread+'%':'条件不同，暂不比价')+'（'+e.conditions+'）')
    const band=config.prices.find(r=>r.roomType===e.roomType)
    if(band && (e.ownPrice>band.max || e.ownPrice<band.min)) review.push('本店 '+e.roomType+' 到手价 '+e.ownPrice+' 元，超出设置区间 '+band.min+' 至 '+band.max+' 元。收益负责人请核查会员价及活动叠加。')
  }
  const actions=entries.filter(x=>x.type==='action')
  for(const e of actions) {
    const t=Date.parse(e.at)
    const overlap=actions.some(x=>x!==e && Math.abs(Date.parse(x.at)-t)<=2*HOUR)
    const caveat=overlap?'同期存在多项调整，不作单项归因':'仅作相关性观察'
    const match=delta=>closest(trend,t+delta*HOUR,x=>Date.parse(x.at))
    const start=match(-2),mid=match(0),end=match(2)
    const a=difference(mid?.revenue,start?.revenue),b=difference(end?.revenue,mid?.revenue)
    const aligned=a!=null && b!=null && Math.abs(Date.parse(start.at)+Date.parse(end.at)-2*Date.parse(mid.at))<=15*MIN
    review.push(e.summary+' · '+(aligned?'前后各两小时预计房费变化 '+a+' / '+b+' 元':'待补足前后各两小时数据')+'，'+caveat)
    if(e.platform==='PMS') continue
    const history=(state.channels?.[e.platform]??[]).filter(x=>x.status==='FRESH')
    const channel=channels.find(x=>x.platformCode===e.platform)
    const metric=e.platform==='MEITUAN'?'BROWSE_UV':'APP_VISITORS'
    const sample=delta=>closest(history.filter(r=>r.scope===channel?.scope && r.key.slice(0,10)===d)
      .flatMap(r=>r.metrics.filter(m=>m.id===metric && m.freshness==='FRESH')),t+delta*HOUR,m=>Date.parse(m.sourceUpdatedAt),30*MIN)
    const pair=[sample(-2),sample(0),sample(2)]
    if(channel?.scope && pair.every(x=>Number.isFinite(x?.peer) && Number.isFinite(x.value)) &&
        Math.abs(Date.parse(pair[2].sourceUpdatedAt)+Date.parse(pair[0].sourceUpdatedAt)-2*Date.parse(pair[1].sourceUpdatedAt))<=15*MIN) {
      const compare=k=>difference(pair[1][k],pair[0][k])+' / '+difference(pair[2][k],pair[1][k])
      review.push(platformName(e.platform)+' 调整前后累计访客净变化 '+compare('value')+'，同期同行 '+compare('peer')+'。')
    } else review.push(platformName(e.platform)+' 调整前后缺少同一竞争圈的等长样本，暂不比较流量变化。')
  }
  if(!costs.length) review.push('佣金、补贴和推广成本未核验，暂停净收益判断。')
  return {pms,orders:orderActivity(rows,now,hotel.pmsChangedAt?Date.parse(hotel.pmsChangedAt):0),scenarios,trend,review,costs}
}
