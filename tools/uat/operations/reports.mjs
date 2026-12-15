import { value, clock, day, time, iso, round, difference, labels, platformName, HOUR, MIN, jointHours, briefWindow } from './shared.mjs'
import { futureBookingAiConfigFromEnv, requestAggregateAdvice } from '../wecom/src/future-booking-ai-advice.mjs'
import { roundKey, jointRound } from './competition.mjs'

const unit = x=>x==='PERCENT'?'%':x==='ORDERS'?'单':'人'
const name = s => Array.from(String(s??'').replace(/[\s<>@|｜]/g,' ').trim()).slice(0,40).join('')
const title = (s,now,kind) => name([s.hotelCode,s.hotelName].filter(Boolean).join(' '))+'｜今日收益分析｜'+clock(now).slice(0,2)+'点'+kind
const num = (x,u='')=>x==null?'未提供':value(x,u)
const stamp = at=>Number.isFinite(Date.parse(at))?clock(Date.parse(at)):'待核验'
const next = now => jointHours.find(h=>h>time(now)) ? jointHours.find(h=>h>time(now))+' 点':'明日 9 点'
const priority = s => (s.urgent || ['OVERSOLD','ALL_CLOSED'].includes(s.kind))?0:s.kind==='CLOSED' && s.level==='P1'?1:
  s.level==='P1'?2:s.level==='P2'?3:4
function options(store,now) {
  const {channels,signals,pms,orders}=store
  const list=[], seen=new Set()
  const add=(order,kind,text)=>{if(!seen.has(kind)){list.push({order,kind,text});seen.add(kind)}}
  const metrics=channels.flatMap(c=>c.metrics.filter(m=>m.freshness==='FRESH'))
  const visits=metrics.filter(m=>['APP_VISITORS','BROWSE_UV'].includes(m.id) && m.gap!=null)
  if(visits.length>=2 && visits.every(m=>m.gap<=-10)) add(2,'multi','多平台访客落后，店长先查满房、控房及全渠道库存同步，'+next(now)+'复查可售与销售进度。')
  for(const s of signals.filter(s=>s.status==='RISK').sort((a,b)=>priority(a)-priority(b))) {
    const room=['CLOSED','OVERSOLD','ALL_CLOSED','INVENTORY'].includes(s.kind)
    const role=s.kind==='AUTH'?'授权人员':s.urgent?'值班前台与店长':'OTA 运营'
    const check=room?(s.urgent?'5 分钟':'15 分钟')+'后复查库存和可订状态':s.kind==='AUTH'?'修复后复核必要报表':next(now)+'复查与同行的差距'
    add(priority(s),s.platform+'-'+s.key.split('.')[0],s.level+' '+s.title+'。'+role+'请'+s.action+check+'。')
  }
  if(orders.cancelled>0 && orders.net!=null && orders.net<=0) add(4,'cancel','前台核对取消条款、释放的入住日与库存回补，两小时后复核净增及再售情况。')
  if (pms.observedAt && pms.businessDate===day(now) && now-Date.parse(pms.observedAt)<=HOUR && pms.rooms && pms.available!=null) {
    const few=pms.available/pms.rooms<=0.1
    if(few && pms.occ>=85 && visits.some(m=>m.peerGrowth>0)) add(4,'price','需求增长且余房少，收益负责人评估收紧低价产品或减少投放，下一轮核对新增房费。')
    if(!few && pms.forecastGap>0) add(4,'goal','预计仍差 '+value(pms.forecastGap,' 元')+'，店长先复核剩余房型和权益，再评估限量优惠，下一轮看净增间夜。')
    if(!few && visits.some(m=>m.peerGrowth<0) && pms.gap>0) add(5,'demand','市场需求减弱，运营核实滞销房型与礼包，下一轮复查可售和净贡献。')
    if(pms.available===0 && pms.gap>0) add(4,'full','暂无剩余可售，收益负责人复核渠道结构和实际成交价，避免继续增加当日投放。')
  }
  for(const c of channels) {
    if(c.status!=='FRESH') continue
    const high=c.metrics.some(m=>['PAY_ORDER_CNT_UV','APP_DETAIL_CONVERSION'].includes(m.id)&&m.peerGap>0&&m.freshness==='FRESH')
    const traffic=c.metrics.filter(m=>['EXPOSURE_UV','APP_VISITORS','BROWSE_UV'].includes(m.id) && m.freshness==='FRESH' && m.gap!=null)
    if(high && traffic.some(m=>m.gap<=-10) && pms.available>0 && pms.businessDate===day(now) && now-Date.parse(pms.observedAt)<=HOUR) add(4,'budget',platformName(c.platformCode)+'转化领先但流量增长落后，先查排名和活动，再评估增加曝光，复查获客成本。')
    if(traffic.some(m=>m.index>100 && m.gap<0)) add(5,'watch',platformName(c.platformCode)+'流量仍高于同行，优势收窄。运营下一轮复核排名和竞争圈增速。')
    if(traffic.some(m=>m.index!=null && m.index<100 && m.gap>0)) add(5,'better',platformName(c.platformCode)+'流量仍低于同行，差距在缩小。运营下一轮复核增长能否延续。')
  }
  if (!list.length) add(6,'watch',metrics.some(m=>m.gap!=null)?'本轮未触发已核验的异常规则，下一轮继续观察可售与同行变化。':'同期依据不足，运营先核对平台更新时间、渠道授权与可售房型。')
  return list.sort((a,b)=>a.order-b.order)
}
export function advise(store,now,preferred=[]) {
  const list=options(store,now)
  const index=x=>preferred.includes(x.kind)?preferred.indexOf(x.kind):Infinity
  return list.sort((a,b)=>a.order-b.order||index(a)-index(b)).slice(0,3).map(x=>x.text)
}
// The model can only prioritize already substantiated actions within a severity
// tier. Neither free-form model output nor hotel/user identifiers reach a robot.
export async function prioritize(store,now,request=requestAggregateAdvice,config=futureBookingAiConfigFromEnv()) {
  const list=options(store,now)
  if(!config.ready || list.length<2) return []
  const input={actions:list.map(({order,kind},i)=>({i,order,kind:kind.split('-').slice(0,2).join('-').replace(/[^A-Z_a-z0-9-]/g,'').slice(0,36)})),
    occupancy:store.pms.occ, completion:store.pms.completion, remaining:store.pms.available,
    metrics:store.channels.flatMap(c=>c.metrics.filter(m=>m.freshness==='FRESH').map(({id,gap,deterioration,positionDrop})=>({id,gap,deterioration,positionDrop})))}
  try {
    const output=await request({config,system:'按处置紧迫性和对当日收入的影响，对同级酒店经营行动排序。只输出 JSON 对象，order 为行动序号 i 的数组。不得新增行动。',
      message:{role:'user',content:JSON.stringify(input)}})
    if(!Array.isArray(output?.order) || output.order.length>list.length || !output.order.every(i=>Number.isInteger(i)&&list[i])) return []
    return output.order.map(i=>list[i].kind)
  } catch { return [] }
}
const rank=m=>m.rank?' 第'+m.rank+(m.rankTotal?'/'+m.rankTotal:''):' 排名未提供'
const show=m=>labels[m.id]+' '+num(m.value,unit(m.unit))+rank(m)+' · 同行 '+num(m.peer,unit(m.unit))
function channelLines(c) {
  if(c.status==='DISABLED') return []
  const lines=[platformName(c.platformCode)+' · 当日累计 · 采集于 '+stamp(c.observedAt)]
  const issues={STALE:'数据过时',INVALID:'时刻无效',DELAYED:'平台更新延迟',COLLECTION_TIME_ONLY:'仅有采集时间',NOT_PROVIDED:'未绑定',READ_FAILED:'读取失败'}
  if(issues[c.status]) lines.push(issues[c.status]+'，暂停实时竞争比较。')
  for (const m of c.metrics) {
    if (['STALE','INVALID'].includes(m.freshness)) continue
    const comparison=m.gap!=null?' · 本店 '+m.growth+'%，同行 '+m.peerGrowth+'%，增长差 '+m.gap+' 个百分点':
      m.deterioration!=null?' · 转化差距变化 '+round(-m.deterioration)+' 个百分点':''
    lines.push(show(m)+comparison+(m.sourceUpdatedAt?' · 截至 '+stamp(m.sourceUpdatedAt):' · 采集于 '+stamp(m.collectedAt))
      +(m.freshness!=='FRESH' && issues[m.freshness]?' · '+issues[m.freshness]:''))
  }
  if(c.metrics.some(m=>m.reason?.includes('上周同日'))) lines.push('上周同期样本不足，缺项不预警。')
  if(c.coverage.expected>c.coverage.success) lines.push('已核验 '+c.coverage.success+'/'+c.coverage.expected+' 项，缺项待核验。')
  if(c.platformCode==='CTRIP') {
    lines.push('携程今日曝光未提供，昨日数据仅供复盘。')
    for(const m of c.daily) lines.push(m.businessDate+' '+show(m))
  }
  return lines
}
export function storeBrief(s,now) {
  const {pms:p,orders:o}=s
  const lines=[title(s,now,'联合简报'),
    day(now)+' '+clock(now)+' 北京时间 · PMS '+stamp(p.observedAt)+' · 营业日 '+p.businessDate,
    p.basis+' · 房费 '+value(p.revenue,' 元')+' · 目标 '+(p.target==null?'未配置':p.target+' 元')+
      (p.target>0?' · 完成 '+value(p.completion,'%')+' · 目标差额 '+value(p.gap,' 元'):''),
    '实体 '+value(p.rooms)+' · 已售 '+value(p.sold,' 间夜')+' · 可售 '+value(p.available)+' · 出租率 '+value(p.occ,'%'),
    'ADR '+value(p.adr,' 元')+' · RevPAR '+value(p.revpar,' 元')]
  if(p.roomNightNote) lines.push(p.roomNightNote)
  if(p.forecast!=null) lines.push('预计再售 '+p.remaining+' 间夜，预计最终 '+p.forecast+' 元'+(p.forecastGap>0?'，预计缺口 '+p.forecastGap+' 元':'')+
    (p.requiredAdr!=null?'。按预计销量，达标所需均价 '+p.requiredAdr+' 元。':''))
  if(o.events) lines.push(o.basis,o.events.summary,
    o.channels.map(x=>x.name+' 新增 '+num(x.createdOrders,' 单')+'、取消 '+num(x.cancellationEvents,' 次')).join('，'))
  else if(o.net!=null) lines.push('近两小时间夜 · 新增 '+o.added+' · 取消或减少 '+o.cancelled+' · 净增 '+o.net+'（含未来入住）',
    o.channels.map(x=>x.name+' '+x.net).join('，'))
  else lines.push(o.basis)
  lines.push(...(o.notes??[]))
  for (const c of s.channels) lines.push(...channelLines(c))
  if(s.rooms.summary) lines.push(s.rooms.summary)
  const urgent=s.signals.filter(x=>x.status==='RISK'&&x.level!=='P3').slice(0,3)
  for(const u of urgent) lines.push(u.title+' · '+u.evidence)
  lines.push('优先安排',...s.advice.map((a,i)=>(i+1)+' '+a))
  return lines.filter(Boolean).join('\n')
}
export function payloads(text) {
  const parts=[],lines=text.split('\n')
  // Each webhook message is validated independently, including continuations.
  const header=lines[0].includes('｜今日收益分析｜') ? lines.shift()+'\n' : ''
  const limit=1750-Buffer.byteLength(header)
  if(limit<4) throw new Error('OPERATIONS_OVERSIZE')
  for (let line of lines) {
    while(Buffer.byteLength(line)>limit) {
      let bytes=0,end=0
      for(const ch of line) {
        bytes+=Buffer.byteLength(ch)
        if(bytes>limit) break
        end+=ch.length
      }
      parts.push(line.slice(0,end))
      line=line.slice(end)
    }
    const next=(parts.at(-1)?parts.at(-1)+'\n':'')+line
    if (!parts.length || Buffer.byteLength(next)>limit) parts.push(line)
    else parts[parts.length-1]=next
  }
  return parts.map((content,i)=>({msgtype:'text',text:{content:header+(parts.length>1?'（'+(i+1)+'/'+parts.length+'）\n':'')+content,mentioned_list:[]}}))
}
export function deliveryPlan(state,s,now) {
  const c=s.config
  if (!jointRound(now)|| !briefWindow(now,c)|| !c.enabled || !c.briefs || s.pms.businessDate!==day(now)
      || !(Date.parse(s.pms.observedAt)<=now && now-Date.parse(s.pms.observedAt)<=HOUR)) return null
  const id=roundKey(now)
  const seen=state.sent?.[id]
  const fields=s.channels.flatMap(ch=>ch.metrics.filter(m=>m.freshness==='FRESH').flatMap(m=>
    ['value','rank','peer'].filter(k=>m[k]!=null).map(k=>ch.platformCode+'.'+m.id+'.'+k)))
  if (!seen) return {id,fields,text:s.brief,extra:false}
  if (!seen.confirmed || seen.extra || !fields.some(f=>!seen.fields.includes(f))) return null
  const updates=s.channels.filter(ch=>fields.some(f=>f.startsWith(ch.platformCode+'.')&&!seen.fields.includes(f)))
  return {id,fields,extra:true,text:[title(s,now,'渠道补充'),day(now)+' '+clock(now)+' 北京时间',...updates.flatMap(channelLines)].join('\n')}
}
export function groupSlots(now) {
  const h=time(now), m=Number(clock(now).slice(3)), due=[]
  if(m>=30 && m<50 && [9,15,21].includes(h)) due.push(({9:'morning',15:'noon',21:'evening'})[h])
  if(h===10 && m<20) {
    if(new Date(day(now)).getUTCDay()===1) due.push('weekly')
    if(day(now).endsWith('-02')) due.push('monthly')
  }
  return due
}
