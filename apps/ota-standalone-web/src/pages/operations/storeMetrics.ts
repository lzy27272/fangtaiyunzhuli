import type { ChannelHistory, ChannelSnapshot } from '../../api/channelHistory'
import type { Ota, Store } from '../../api/operations'
import { fmt, platforms, stateLabel, time, valid } from './common'
import { exactDelta, roundsFor } from './peerSeries'

type Metric = ChannelSnapshot['metrics'][number]
type Spec = [string, string, Metric['unit']]
const definitions: Record<Ota, Spec[]> = {
  MEITUAN: [['EXPOSURE_UV','曝光人数','PEOPLE'],['BROWSE_UV','浏览人数','PEOPLE'],
    ['PAID_ORDER_COUNT','支付订单数','ORDERS'],['PAY_ORDER_CNT_UV','支付转化率','PERCENT']],
  CTRIP: [['APP_VISITORS','APP 访客','PEOPLE'],['APP_DETAIL_CONVERSION','详情页转化率','PERCENT']],
}

export const missingStatus = { READ_FAILED:'读取失败', DISABLED:'已停用', NOT_PROVIDED:'未提供', SUCCESS:'待核验' }
const isDay = (at:string|null, date:string) => !!at && Number.isFinite(Date.parse(at))
  && new Date(Date.parse(at)+8*3600000).toISOString().slice(0,10)===date
const field = (input:Pick<ChannelSnapshot,'coverage'>,id:string,key:'rank'|'value') =>
  input.coverage?.fields?.find(f=>f.id===id && f.field===key)?.status
const current = (rows:Metric[],[id,,unit]:Spec,date:string) => {
  const matches=rows.filter(m=>m.id===id)
  const m=matches[0]
  if(matches.length!==1 || m.period!=='TODAY' || m.unit!==unit || m.businessDate!==date ||
    !isDay(m.collectedAt,date) || !isDay(m.sourceUpdatedAt,date) || Date.parse(m.sourceUpdatedAt!)>Date.parse(m.collectedAt)
    || !['FRESH','DELAYED','STALE'].includes(m.freshness)) return
  return m
}

const validRank = (rank:number|null,total:number|null):rank is number =>
  valid(rank) && Number.isSafeInteger(rank) && rank>0 &&
  (total==null || (Number.isSafeInteger(total) && total>=rank))

type CollectedRank = {rank:number;total:number|null;collectedAt:string}
// A collected rank is display-only. Never promote it to a live value or use it for growth.
function lastCtripRank(spec:Spec,date:string,samples:ChannelSnapshot[]):CollectedRank|null {
  const [id,,unit]=spec
  let latest:CollectedRank|null=null, latestAt=-Infinity, conflict=false
  const now=Date.now()
  let disabledAt=-Infinity
  for(const sample of samples) {
    const end=Date.parse(sample.collectedAt)
    if(!isDay(sample.collectedAt,date) || end>now)continue
    const fields=sample.coverage?.fields?.filter(f=>f.id===id && f.field==='rank')
    if(fields?.some(f=>f.status==='DISABLED'))disabledAt=Math.max(disabledAt,end)
    if(fields?.length!==1 || fields[0].status!=='SUCCESS')continue
    const matches=sample.metrics?.filter(m=>m.id===id)
    if(matches?.length!==1)continue
    const m=matches[0],at=Date.parse(m.collectedAt)
    if(m.period!=='TODAY' || m.businessDate!==date || m.unit!==unit || !isDay(m.collectedAt,date) ||
      at>end || at<latestAt || !validRank(m.rank,m.rankTotal))continue
    if(m.sourceUpdatedAt===null) {
      if(!['COLLECTION_TIME_ONLY','STALE'].includes(m.freshness))continue
    } else if(!['FRESH','DELAYED','STALE'].includes(m.freshness) || !isDay(m.sourceUpdatedAt,date) ||
      Date.parse(m.sourceUpdatedAt)>at)continue
    if(at===latestAt && latest) {
      if(latest.rank!==m.rank || latest.total!==m.rankTotal)conflict=true
      continue
    }
    latest={rank:m.rank,total:m.rankTotal,collectedAt:m.collectedAt}
    latestAt=at
    conflict=false
  }
  return conflict||disabledAt>=latestAt?null:latest
}

export function scopedHistory(histories:ChannelHistory[],platform:Ota,date:string) {
  const data=histories.filter(h=>h.platformCode===platform)
  const h=data[0]
  return data.length===1 && h.businessDate===date && Array.isArray(h.live) && Array.isArray(h.daily) ? h : undefined
}

export function channelSummary(store: Store,code: Ota,date:string,history?:ChannelHistory,loading=false) {
  const channels=store.channels.filter(c=>c.platformCode===code)
  const source=channels[0]
  const disabled=!!store.config.disabledPlatforms?.includes(code)||source?.status==='DISABLED'
  if(history && (history.platformCode!==code || history.businessDate!==date))history=undefined
  // When joint analysis isn't configured, the regular store archive is still independently authorized.
  // Live values and live ranks must always come from a single snapshot.
  const regular=!store.config.enabled && !source && history?.status==='AVAILABLE'
    ? history.live.filter(s=>isDay(s.collectedAt,date)).sort((a,b)=>Date.parse(b.collectedAt)-Date.parse(a.collectedAt))[0] : undefined
  const data=disabled||channels.length>1 ? undefined : source??regular
  const samples:ChannelSnapshot[]=[]
  if(code==='CTRIP' && !disabled && channels.length<=1 && history?.status!=='NOT_BOUND' && source?.status!=='NOT_PROVIDED') {
    if(history?.status==='AVAILABLE')samples.push(...history.live)
    if(source?.observedAt && ['FRESH','DELAYED','STALE','COLLECTION_TIME_ONLY','PARTIAL'].includes(source.status))
      samples.push({...source,collectedAt:source.observedAt,slotKey:null})
  }
  const fallback=disabled?'已停用':channels.length>1?'待核验':source?stateLabel(source.status)
    :store.config.enabled?'未接入':loading?'读取中':history?.status==='NOT_BOUND'?'未绑定':
    history?.status==='UNAVAILABLE'?'读取失败':history?.status==='WRITE_FAILED'?'保存失败':'暂无记录'
  const rows=definitions[code].map(spec=>{
    const [id,name]=spec
    const off=disabled||store.config.disabledMetrics?.includes(id)
    const m=data&&!off?current(data.metrics??[],spec,date):undefined
    const valueState=data && field(data,id,'value'), rankState=data && field(data,id,'rank')
    const status=off?'已停用':valueState && valueState!=='SUCCESS'?missingStatus[valueState]
      :m?.freshness==='STALE'?'已过时':!data?fallback:'待核验'
    const ok=m && ['FRESH','DELAYED'].includes(m.freshness) && (!valueState||valueState==='SUCCESS')
      && valid(m.value) && m.value>=0 && (m.unit==='PERCENT'?m.value<=100:Number.isSafeInteger(m.value))
    const number=ok?m.value:null
    const value=valid(number)&&m ? m.unit==='PERCENT'?number.toFixed(2)+'%':fmt(number,m.unit==='PEOPLE'?' 人':' 单') : status
    const rank=ok && m.freshness==='FRESH' && (!rankState||rankState==='SUCCESS') &&
      validRank(m.rank,m.rankTotal)?m.rank:null
    const collectedRank=rank===null && samples.length && !off && rankState!=='DISABLED' && valueState!=='DISABLED'
      ?lastCtripRank(spec,date,samples):null
    const reason=!ok?status:m.freshness==='DELAYED'?'更新延迟':rankState?missingStatus[rankState]:'未提供'
    return {id,name,value,number,rank,collectedRank,total:m?.rankTotal??null,reason,updated:m?.sourceUpdatedAt}
  })
  const times=Array.from(new Set(rows.flatMap(r=>r.updated?[time(r.updated,true)]:[]))).sort()
  const stamp=times.length===0?(source?.observedAt&&isDay(source.observedAt,date)?time(source.observedAt,true)+' 采集':fallback)
    :(times.length===1?times[0]:times[0]+'–'+times.at(-1))+' 更新'
  return {code,name:platforms[code],rows,stamp,disabled,history}
}
export type ChannelSummary = ReturnType<typeof channelSummary>

export function peerSummary(channel:ChannelSummary,date:string) {
  const h=channel.history
  if(channel.disabled||h?.status!=='AVAILABLE'||!h.peerMonitor?.enabled||!Array.isArray(h.peerMonitor.snapshots))return
  const latest=(['regular','joint'] as const).map(kind=>roundsFor(h.peerMonitor!.snapshots,date,kind).at(-1))
    .sort((a,b)=>(b?.hour??0)-(a?.hour??0))[0]
  if(!latest||latest.issue ||!isDay(latest.capturedAt,date))return
  const own=latest.rows.find(r=>r.own)
  const peers=latest.rows.filter(r=>!r.own && valid(exactDelta(r.browse)) && r.browse.delta!>=0)
    .sort((a,b)=>b.browse.delta!-a.browse.delta!)
  const delta=exactDelta(own?.browse)
  if(!valid(delta)||delta<0||!peers.length)return
  return {delta,other:peers[0].browse.delta!,name:peers[0].name,series:latest.series,hour:latest.hour}
}

// Only compare scheduled samples with the previous slot of the same series.
// Manual reads have no slot key. A gap or a source reset must stay visible.
export function scheduledChanges(channel:ChannelSummary,date:string,joint:boolean) {
  const slots = new Map<number,ChannelSnapshot>()
  if(channel.disabled||channel.history?.status!=='AVAILABLE')return []
  for(const s of channel.history.live) {
    if(!s.slotKey?.startsWith(date+'T')||!isDay(s.collectedAt,date))continue
    const hour=Number(s.slotKey.slice(11))
    if(!Number.isInteger(hour)||hour<8||hour>23||hour%2!==Number(joint))continue
    const old=slots.get(hour)
    if(!old||Date.parse(old.collectedAt)<Date.parse(s.collectedAt))slots.set(hour,s)
  }
  return [...slots.keys()].sort((a,b)=>a-b).slice(1).map(hour=>{
    const earlier=slots.get(hour-2),later=slots.get(hour)!
    const delta=(spec:Spec)=>{
      if(!earlier||!channel.rows.some(r=>r.id===spec[0]&&r.reason!=='已停用'))return null
      const before=current(earlier.metrics,spec,date),after=current(later.metrics,spec,date)
      if(!before||!after || field(earlier,spec[0],'value')!=='SUCCESS'||field(later,spec[0],'value')!=='SUCCESS'||
        Date.parse(before.sourceUpdatedAt!)>=Date.parse(after.sourceUpdatedAt!) || !valid(before.value) || !valid(after.value))return null
      return after.value-before.value
    }
    return {hour,values:definitions.MEITUAN.slice(0,3).map(delta)}
  })
}
