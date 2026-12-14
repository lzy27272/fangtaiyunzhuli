import { createHash } from 'node:crypto'
import { metricFreshness, channelCoverage } from '../ota-channel-metrics.mjs'
import { DAY, HOUR, MIN, iso, day, at, time, round, ratio, difference, closest, mean, labels, platformName, jointHours } from './shared.mjs'

const recommendation = {
  EXPOSURE_UV:'核对曝光排名、平台限制或违规通知、活动到期、推广预算、主力房库存与起售价。',
  BROWSE_UV:'核对曝光及排名、首图、标题、近期差评、优惠标签与最低价入口。',
  APP_VISITORS:'核对访客排名、活动、首图、评分、可售房型和价格标签，昨日曝光仅供复盘。',
  EXPOSURE_TO_BROWSE:'检查首图、标题、近期差评、价格标签与引流套餐。',
  PAID_ORDER_COUNT:'对比同条件到手价、取消时限、早餐、停车、礼包、预付与支付门槛。',
  PAY_ORDER_CNT_UV:'先比同档到手价、退改、押金、早餐和礼包，再查预付及支付条件。',
  APP_DETAIL_CONVERSION:'比对同档到手价、取消政策、押金、早餐、延迟退房和可订套餐。',
}
const stamp = x => Date.parse(x?.sourceUpdatedAt)
const band = n => ['优势','良好','关注','偏弱','重点关注'][Math.max(0, Math.ceil(n/20)-1)]
export const scopeToken = (platform,binding,circle) => {
  const id = platform === 'MEITUAN' && binding?.poiId && binding.partnerId ? [binding.poiId,binding.partnerId]
    : platform === 'CTRIP' ? binding?.hotelId : null
  return id ? createHash('sha256').update(JSON.stringify([platform,id,circle ?? ''])).digest('hex') : null
}
const size = id => id === 'PAID_ORDER_COUNT' ? 5 : id === 'EXPOSURE_UV' ? 100 : 20
const keyFor = id => id === 'EXPOSURE_TO_BROWSE' ? 'click' : id === 'PAID_ORDER_COUNT' ? 'orders'
  : ['PAY_ORDER_CNT_UV','APP_DETAIL_CONVERSION'].includes(id) ? 'conversion' : 'traffic'
const base = x => ({...x,growth:null,peerGrowth:null,gap:null,deterioration:null,positionDrop:null,average7:null,
  index:ratio(x.value,x.peer,100),change:null,peerGap:x.unit === 'PERCENT' ? difference(x.value,x.peer) : null,
  position:x.rankTotal && x.rank ? band(x.rank*100/x.rankTotal) : null,reason:''})
const eligible = (m,rows) => {
  if (m.unit !== 'PERCENT') return m.id !== 'PAID_ORDER_COUNT' || m.value >= 5
  const id = m.id==='EXPOSURE_TO_BROWSE' ? 'EXPOSURE_UV' : m.id === 'APP_DETAIL_CONVERSION' ? 'APP_VISITORS' : 'BROWSE_UV'
  return rows.some(r=>r.id===id && Math.abs(stamp(r)-stamp(m))<=15*MIN && r.value >= (id==='EXPOSURE_UV' ? 500 : 100))
}
function compare(m,rows,archive,scope,now) {
  const r = base(m)
  if (!Number.isFinite(m.value)) return {...r,reason:'平台未提供本店值'}
  if (m.freshness!=='FRESH' || !scope) return {...r,reason: !scope ? '竞争圈身份待核验' : '平台时刻不满足同期比较'}
  const oldest=day(now-7*DAY)
  const previous = archive.filter(x=>x.scope===scope && x.status==='FRESH' && (!x.key || x.key.slice(0,10)>=oldest))
    .map(x=>({rows:x.metrics,metric:x.metrics.find(v=>v.id===m.id && v.source===m.source && v.freshness==='FRESH')}))
    .filter(x=>Number.isFinite(x.metric?.value))
  const near = delta => closest(previous,stamp(m)-delta,x=>stamp(x.metric))
  const week = near(7*DAY), prior = week?.metric
  const earlier = near(2*HOUR)?.metric
  if (earlier?.businessDate===m.businessDate) r.change = difference(m.value,earlier.value)
  const days = Array.from({length:7},(_,i)=>near((i+1)*DAY)?.metric).filter(x=>x && (!x.rankTotal || !m.rankTotal || x.rankTotal===m.rankTotal)).map(x=>x.value)
  if (days.length>=5) r.average7 = mean(days)
  if (!prior) return {...r,reason:'上周同日同时刻样本不足'}
  if (m.rankTotal && prior.rankTotal && m.rankTotal!==prior.rankTotal) return {...r,reason:'竞争圈范围变化'}
  if (m.rank && prior.rank && m.rankTotal && prior.rankTotal===m.rankTotal)
    r.positionDrop = round(100*(m.rank-prior.rank)/m.rankTotal)
  if (!Number.isFinite(m.value) || !Number.isFinite(prior.value)) return {...r,reason:'本店数据未提供'}
  if (!Number.isFinite(m.peer) || !Number.isFinite(prior.peer)) return {...r,reason:'同行数据未提供'}
  if (m.unit==='PERCENT') {
    if (!eligible(m,rows) || !eligible(prior,week.rows)) return {...r,reason:'转化样本不足'}
    r.deterioration = difference(difference(prior.value,prior.peer),r.peerGap)
  } else {
    if (prior.value < size(m.id) || prior.peer < size(m.id)) return {...r,reason:'上周基数过小'}
    r.growth=ratio(m.value-prior.value,prior.value,100)
    r.peerGrowth=ratio(m.peer-prior.peer,prior.peer,100)
    r.gap = difference(r.growth,r.peerGrowth)
    if (m.id==='PAID_ORDER_COUNT' && m.value < 5) r.reason='支付样本偏小，仅观察'
  }
  return r
}
export function channelView({platformCode, live, daily, status, scope, archive=[], config, now}) {
  const disabled = config.disabledPlatforms.includes(platformCode)
  const enabled = id => !disabled && !config.disabledMetrics.includes(id)
  const raw = live?.coverage ?? channelCoverage(platformCode,[],{enabled:!disabled})
  const fields = raw.fields.map(x=>enabled(x.id)?x:{...x,status:'DISABLED'})
  const rows = (live?.metrics??[]).filter(x=>enabled(x.id)).map(m=>({...m,freshness:metricFreshness(m,now)}))
  const metrics = rows.map(m=>compare(m,rows,archive,scope,now))
  const available = rows.find(x=>x.freshness==='FRESH') ?? rows[0]
  return {platformCode,scope,metrics, observedAt:live?.collectedAt??null,
    daily:(daily?.metrics??[]).filter(x=>enabled(x.id) && x.businessDate === day(now-DAY)).map(base),
    status:disabled?'DISABLED':available?.freshness??(status==='NOT_BOUND'?'NOT_PROVIDED':'READ_FAILED'),
    coverage:{fields,expected:fields.filter(x=>['SUCCESS','READ_FAILED'].includes(x.status)).length,
      success:fields.filter(x=>x.status==='SUCCESS').length}}
}
export function roundKey(now) {
  const h=time(now)
  return day(now)+'T'+String(h).padStart(2,'0')
}
export function jointRound(now) {
  const minutes = Math.floor((now % HOUR)/MIN)
  return jointHours.includes(time(now)) && minutes>=6 && minutes<=25
}
const rankScore = (n,thresholds) => n == null ? null : n >= thresholds[2] ? 3 : n >= thresholds[1] ? 2 : n >= thresholds[0] ? 1 : 0
export function channelSignals(channel, previous, config, now) {
  const {platformCode:platform,metrics,scope} = channel
  if (channel.status === 'DISABLED') return []
  const result = []
  const prior = scope && previous?.scope === scope ? previous.metrics : []
  for (const id of new Set(channel.coverage.fields.filter(x=>x.status!=='DISABLED').map(x=>x.id))) {
    const m = metrics.find(x=>x.id===id), p = prior.find(x=>x.id===id)
    const category=keyFor(id), rate=['click','conversion'].includes(category)
    const scores = x => {
      if (!x || x.freshness!=='FRESH') return [null,null]
      const n = rate ? x.deterioration : x.gap == null ? null : -x.gap
      const score=rankScore(n,config.thresholds[category])
      const rank=rankScore(x.positionDrop,config.thresholds.rank)
      const cap = (rate && (x.peerGap==null || x.peerGap>=0 || x.reason)) || (id==='PAID_ORDER_COUNT' && x.value<5)
      return [score==null ? null : cap ? Math.min(score,1) : score, rank==null ? null : cap ? Math.min(rank,1) : rank]
    }
    const current=scores(m), last=scores(p)
    const pair=[]
    for (let k=0;k<2;k++) {
      const s=current[k], observedAt=m?.sourceUpdatedAt ?? channel.observedAt ?? iso(now)
      const kind=k?'RANK':rate?'CONVERSION':'TRAFFIC'
      const repeated=s>=2 && last[k]>=2 && Math.abs(stamp(m)-stamp(p)-2*HOUR)<=15*MIN
      const corroborated=s===3 && current[1-k]>=1
      const level=corroborated?'P1':repeated?'P2':'P3'
      const title=platformName(platform)+' '+labels[id]+(k?'排名下降':rate?'差距恶化':'增幅落后同行')
      const evidence=s==null ? m?.reason || '缺少同口径对照' : k ? '排名位置变化 '+m.positionDrop+' 个百分点'
        : rate ? '当前与同行差 '+m.peerGap+'，差距恶化 '+m.deterioration+' 个百分点'
        : '本店 '+m.growth+'%，同行 '+m.peerGrowth+'%，增长差 '+m.gap+' 个百分点'
      pair.push({key:id+(k?'.rank':'.value'),platform,kind,title,level,observedAt,evidence,
        status:s==null?'UNKNOWN':s>0?'RISK':'OK',action:recommendation[id],worsened:last[k]!=null && s>last[k]})
    }
    // A falling position that confirms a quantity decline is corroboration,
    // not a second independent incident for the same operator.
    if (pair.every(x=>x.status==='RISK' && x.level!=='P3')) {
      pair[0].evidence+='，'+pair[1].evidence
      if(pair[1].level==='P1') pair[0].level='P1'
      pair[1].level='P3'
    }
    result.push(...pair)
  }
  return result
}

// One entry per business round, retained snapshots may improve within the same round.
// Failures or repeated source timestamps cannot create a consecutive confirmation.
export function observeChannel(state,channel,config,now) {
  const history = (state.channels ??= {})
  const rows = (history[channel.platformCode] ??= [])
  const key=roundKey(now)
  const prev = rows.find(x=>x.key===roundKey(now-2*HOUR))
  const signals = channelSignals(channel,prev,config,now)
  if (jointRound(now)) {
    const i=rows.findIndex(r=>r.key===key)
    const row = {key,scope:channel.scope,status:channel.status,metrics:channel.metrics}
    if (i<0) rows.push(row)
    else if (row.status==='FRESH' && (rows[i].status!=='FRESH'||row.metrics.length>=rows[i].metrics.length)) rows[i]=row
    const cutoff=day(now-364*DAY)
    history[channel.platformCode]=rows.filter(x=>x.key.slice(0,10)>=cutoff)
  }
  return signals
}
