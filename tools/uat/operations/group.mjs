import { DAY, HOUR, MIN, day, at, clock, iso, time, round, ratio, difference, sum,
  mean, value, labels, platformName, unique, safeText } from './shared.mjs'
import { targetsFor } from './revenue.mjs'

const number = Number.isFinite
const valid = n => number(n) && n >= 0
const positive = n => number(n) && n > 0
const money = n => value(n,' 元')
const pct = n => value(n,'%')
const total = (rows, key) => sum(rows.map(r=>r[key]))
const short = (text,max=18) => {
  try { return safeText(text,100).slice(0,max) } catch { return '' }
}
const code = s => short(s.hotelCode,16) || '门店'
const name = s => code(s)+' '+short(s.hotelName)
const count = (rows,all) => rows.length+'/'+all.length+' 家'
const range = (start,end) => Array.from({length:(end-start)/DAY}, (_,i)=>day(start+i*DAY))
const usable = p => p && positive(p.rooms) && valid(p.sold) && valid(p.revenue)
const current = (p,now) => p?.businessDate===day(now) && Date.parse(p.observedAt)<=now
  && Date.parse(p.observedAt)>=now-HOUR && usable(p)
const pending = t => !['EXCEPTION','RECOVERED'].includes(t.status)
const active = s => (s.tasks??[]).filter(pending)
const progress = (rows, key='revenue') => {
  const paired=rows.filter(p=>positive(p.target) && valid(p[key]))
  const target=total(paired,'target'), revenue=total(paired,key)
  const gap=difference(target,revenue)
  return {target,revenue,gap,completion:ratio(revenue,target,100),covered:paired.length,
    netGap:gap===null ? null : Math.max(gap,0),
    deficit:sum(paired.map(p=>Math.max(p.target-p[key],0)))}
}

// Use room-nights and room revenue, never the arithmetic mean of the stores' rates.
// Target and forecast denominators can have different coverage from the live total.
function aggregate(rows) {
  const rooms=total(rows,'rooms'), sold=total(rows,'sold'), revenue=total(rows,'revenue')
  const {target,gap,completion,covered:paired}=progress(rows)
  return {rooms,sold,revenue,target,gap,completion,paired,
    occ:ratio(sold,rooms,100), adr:ratio(revenue,sold), revpar:ratio(revenue,rooms)}
}
function summarize(stores, all, now) {
  const rows=stores.map(s=>s.pms)
  const actual=aggregate(rows), projected=rows.filter(p=>valid(p.forecast))
  const expected=progress(projected,'forecast')
  const forecast=total(projected,'forecast'), capacity=total(projected,'rooms')
  const nights=sum(projected.map(p=>number(p.remaining) ? p.sold+p.remaining
    : valid(p.forecastOcc) ? p.rooms*p.forecastOcc/100 : null))
  const remaining=difference(nights,total(projected,'sold'))
  const available=total(rows,'available')
  const gap=actual.gap
  const required=gap>0 && projected.length===rows.length && actual.paired===rows.length
  const summary={...actual, businessDate:day(now), available, forecast, remaining,
    observedAt:rows.length ? iso(Math.min(...rows.map(p=>Date.parse(p.observedAt)))) : null,
    forecastOcc:ratio(nights,capacity,100), forecastAdr:ratio(forecast,nights),
    forecastRevpar:ratio(forecast,capacity), forecastGap:expected.gap,
    selloutAdr:gap>0 && actual.paired===rows.length ? ratio(gap,available) : null,
    requiredAdr:required ? ratio(gap,remaining) : null,
    basis:'当日同口径 PMS '+count(rows,all)+'，目标可比 '+actual.paired+' 家，预测 '+projected.length+' 家，预测与目标可比 '+expected.covered+' 家。',
    explanation:'房量与房费按门店合计。目标完成率及差额只比较同时有目标与对应收入的门店，净缺口已抵扣超额。'}
  return {summary,expected}
}

function trendFor(stores,now) {
  const buckets=new Map()
  for(const s of stores) for(const row of s.trend??[]) {
    const t=Date.parse(row.at)
    if(!number(t) || t>now || day(t)!==day(now) || (row.businessDate && row.businessDate!==day(now))) continue
    const rooms=row.rooms??(s.pms?.businessDate===day(now)?s.pms.rooms:null)
    const key=time(t), bucket=buckets.get(key)??new Map()
    const old=bucket.get(s.hotelId)
    if(old && old.t>=t) continue
    const sold=valid(row.sold)?row.sold:valid(row.occ)&&positive(rooms)?row.occ*rooms/100:null
    if(!usable({sold,rooms,revenue:row.revenue})) continue
    bucket.set(s.hotelId,{...row,t,rooms,sold})
    buckets.set(key,bucket)
  }
  return [...buckets.values()].map(bucket=>{
    const rows=[...bucket.values()]
    const future=rows.filter(r=>valid(r.forecast))
    const prices=total(future,'forecast')
    const nights=sum(future.map(p=>valid(p.forecastOcc)?p.forecastOcc*p.rooms/100:null))
    return {at:iso(Math.max(...rows.map(r=>r.t))),covered:rows.length,revenue:total(rows,'revenue'),
      occ:ratio(total(rows,'sold'),total(rows,'rooms'),100),forecast:prices,
      forecastOcc:ratio(nights,total(future,'rooms'),100), forecastCovered:future.length}
  }).sort((a,b)=>a.at.localeCompare(b.at))
}

// One platform, one metric and one source per table. A positive difference always
// means a better result (negative deterioration is an improvement in the gap).
function markets(stores, history=false, now=0) {
  const groups=new Map()
  for (const s of stores) {
    const periods=history?s.days??[]:[s]
    for(const d of periods) for (const c of d.channels??[]) {
      if(!['MEITUAN','CTRIP'].includes(c.platformCode) || (!history && c.status!=='FRESH')) continue
      for (const m of c.metrics??[]) {
        if (!Object.hasOwn(labels,m.id) || m.reason || (m.freshness && m.freshness!=='FRESH')) continue
        const stamp=Date.parse(m.sourceUpdatedAt)
        if (!history && ((m.businessDate && m.businessDate!==day(now)) ||
          (m.sourceUpdatedAt && !(stamp<=now && stamp>=now-30*MIN)))) continue
        const rate=['PAY_ORDER_CNT_UV','APP_DETAIL_CONVERSION','EXPOSURE_TO_BROWSE','APP_EXPOSURE_CONVERSION'].includes(m.id)
        const n=rate?difference(0,m.deterioration):m.gap
        if(!number(n)) continue
        const key=[c.platformCode,m.id,m.source??''].join('.')
        const label=platformName(c.platformCode)+' '+labels[m.id]+(rate?'差距改善':'增长差')
        const group=groups.get(key)??{label,values:new Map()}
        const points=group.values.get(s.hotelId)??new Map()
        points.set(history?d.date:'live',n)
        group.values.set(s.hotelId,points)
        groups.set(key,group)
      }
    }
  }
  return [...groups.values()].map(g=>({label:g.label,
    rows:[...g.values].map(([hotelId,values])=>({hotelId,value:mean([...values.values()]),unit:' 个百分点'}))
      .sort((a,b)=>b.value-a.value)})).sort((a,b)=>b.rows.length-a.rows.length)
}

function auditWindow(store,dates) {
  const byDate=new Map((store.audits??[]).map(a=>[a.date,a]))
  const rows=dates.map(d=>byDate.get(d)).filter(usable)
  return rows.length===dates.length ? rows : null
}
const lift = (store,period,before) => {
  const current=auditWindow(store,period), prior=auditWindow(store,before)
  if(!current || !prior) return null
  return difference(aggregate(current).revpar,aggregate(prior).revpar)
}
const scored = (label,stores,unit,get) => ({label,rows:stores.map(s=>({hotelId:s.hotelId,value:get(s),unit}))
  .filter(r=>number(r.value)).sort((a,b)=>b.value-a.value)})
const technical = task=>['AUTH','INTERFACE','TECHNICAL'].includes(task.kind) || task.status==='WAITING_DATA'
function onTime(store,start,end) {
  const due=(store.tasks??[]).filter(t=> Date.parse(t.createdAt)>=start && Date.parse(t.createdAt)<end
    && !technical(t) && t.status!=='EXCEPTION' && (t.handledAt || Date.parse(t.handleDueAt)<=end)
    && !(Date.parse(t.recoveredAt)<=Date.parse(t.handleDueAt) && !t.handledAt))
  return ratio(due.filter(t=>Date.parse(t.handledAt)<=Date.parse(t.handleDueAt)).length,due.length,100)
}
function tables(stores,live,market,now) {
  const today=at(day(now)), recent=range(today-7*DAY,today), prior=range(today-14*DAY,today-7*DAY)
  const out=[
    scored('目标完成率',live,'%',s=>ratio(s.pms.revenue,s.pms.target,100)),
    scored('出租率',live,'%',s=>ratio(s.pms.sold,s.pms.rooms,100)),
    scored('RevPAR',live,' 元',s=>ratio(s.pms.revenue,s.pms.rooms)),
    {label:'市场竞争 · '+(market?.label??'暂无可比指标'),rows:market?.rows??[]},
    scored('收益改善 · 近 7 日夜审 RevPAR 较前 7 日',stores,' 元',s=>lift(s,recent,prior)),
    scored('执行质量 · 近 30 日首次处理按时率',stores,'%',s=>onTime(s,now-30*DAY,now)),
  ]
  return out.map(r=>({...r,label:r.label+' · '+count(r.rows,stores)+' · '+clock(now)}))
}

function priorities(stores,live,markets) {
  const focus=[]
  for(const s of stores) {
    const tasks=active(s).sort((a,b)=>a.level.localeCompare(b.level)||Number(b.overdue)-Number(a.overdue))
    const task=tasks[0]
    const p=live.includes(s)?s.pms:null
    const gap=positive(p?.target)?difference(p.target,p.forecast):null
    const weak=markets.find(g=>g.rows.some(r=>r.hotelId===s.hotelId && r.value<0))
    const decline=weak?.rows.find(r=>r.hotelId===s.hotelId)?.value
    if(!task && !(gap>0) && !weak) continue
    const priority=task?.level==='P1'?3:task?2:gap>0?1:0
    const owner=short(task?.ownerRole)|| (weak?'OTA 运营':'收益负责人')
    const issue=task ? short(task.title,26) || '异常待处理' : weak ? weak.label+' '+decline+' 个百分点' : '收入有压力'
    const action=short(task?.action,38) || (weak?'对比同圈变化与销售漏斗':'复核剩余库存、价差与销售进度')
    focus.push({hotelId:s.hotelId,priority,gap,decline,overdue:!!task?.overdue,
      text:name(s)+' '+issue+(gap>0?'，预计差 '+money(gap):'')+'。'+owner+' '+action})
  }
  return focus.sort((a,b)=>b.priority-a.priority||Number(b.overdue)-Number(a.overdue)||
    (b.gap??0)-(a.gap??0)||(a.decline??0)-(b.decline??0)).slice(0,5)
}

function taskLine(stores,start,end) {
  const tasks=stores.flatMap(s=>s.tasks??[]).filter(t=>Date.parse(t.createdAt)>=start && Date.parse(t.createdAt)<end)
  const late=tasks.filter(t=>t.overdue).length, done=tasks.filter(t=>Date.parse(t.recoveredAt)<end)
  const actions=tasks.filter(t=>Date.parse(t.handledAt)<end)
  const duration=mean(actions.map(t=>(Date.parse(t.handledAt)-Date.parse(t.createdAt))/MIN))
  const lateCount=tasks.filter(t=>technical(t)).length
  const repeated=tasks.reduce((n,t)=>n+(t.events??[]).filter(e=>e.type==='REOPENED'&&Date.parse(e.at)>=start&&Date.parse(e.at)<end).length,0)
  return '新增或复发 '+tasks.length+' 项，恢复 '+done.length+'，超时 '+late+'，其中涉及接口或数据核验 '+lateCount+
    '，复发 '+repeated+' 次'+(duration!=null?'，平均首次处理 '+duration+' 分钟':'')+'。'
}

function auditTotals(stores,dates) {
  const complete=[],missing=[],rows=[]
  for(const s of stores) {
    const records=auditWindow(s,dates)
    if(records) { complete.push(s); rows.push(...records) }
    else missing.push(code(s))
  }
  const a=aggregate(rows), sales=progress(rows)
  const line='夜审完整 '+count(complete,stores)+'。'+(missing.length?'待补夜审 '+missing.join('、')+'。':'')+
    (complete.length?'房费 '+money(a.revenue)+'，售出 '+a.sold+'/'+a.rooms+' 间夜，出租率 '+pct(a.occ)+
      '，ADR '+money(a.adr)+'，RevPAR '+money(a.revpar)+'。'+
      '\n目标可比 '+sales.covered+'/'+rows.length+' 个店日，目标 '+money(a.target)+'，可比房费 '+money(sales.revenue)+
      '，完成 '+pct(a.completion)+'，净缺口 '+money(sales.netGap)+'。':'')
  return {line,complete,missing}
}

function marketLine(stores,groups) {
  if(!groups.length) return '市场竞争暂无同口径样本。'
  return groups.slice(0,2).map(({label,rows})=>label+'，正向 '+rows.filter(r=>r.value>0).length+
    ' 家，负向 '+rows.filter(r=>r.value<0).length+' 家，持平 '+rows.filter(r=>r.value===0).length+
    ' 家，无可比样本 '+(stores.length-rows.length)+' 家。').join('\n')
}
// The :30 digest describes the last completed inspection. A source verified
// during :06–:25 may have aged out of the live board by the time we send.
// Limit this historical comparison to that single Beijing slot and never put
// its values in live rankings or carry it forward from another day.
function inspectionLine(stores,now) {
  const slot=String(time(now)).padStart(2,'0'), key=day(now)+'T'+slot
  const start=at(day(now),time(now))
  const stamps=[]
  const inspected=[]
  for (const s of stores) {
    if (s.inspection?.key!==key) continue
    const channels=[]
    for (const ch of s.inspection.channels??[]) {
      if (!['MEITUAN','CTRIP'].includes(ch.platformCode) || (ch.status && ch.status!=='FRESH')
        || s.config?.disabledPlatforms?.includes(ch.platformCode)) continue
      const metrics=[]
      for (const m of ch.metrics??[]) {
        const t=Date.parse(m.sourceUpdatedAt)
        if (m.freshness!=='FRESH' || m.reason || !Object.hasOwn(labels,m.id) ||
          s.config?.disabledMetrics?.includes(m.id) || (m.businessDate && m.businessDate!==day(now)) ||
          !number(t) || t>now || day(t)!==day(now) || t<start-30*MIN || t>=start+26*MIN ||
          (!number(m.gap) && !number(m.deterioration))) continue
        stamps.push(t)
        metrics.push(m)
      }
      if (metrics.length) channels.push({platformCode:ch.platformCode,metrics})
    }
    if (channels.length) inspected.push({hotelId:s.hotelId,days:[{date:day(now),channels}]})
  }
  if (!stamps.length) return slot+' 点巡检留档暂无可比数据。'
  const first=clock(Math.min(...stamps)), last=clock(Math.max(...stamps))
  const origin=first===last ? first : first+' 至 '+last
  return slot+' 点巡检留档 '+count(inspected,stores)+'，平台原始截止时刻 '+origin+'。\n'+
    marketLine(stores,markets(inspected,true))
}
function costLine(stores) {
  const days=stores.flatMap(s=>s.days), list=days.flatMap(d=>d.costs??[])
  const costs=unique(list.map(x=>x.platform)).filter(p=>['MEITUAN','CTRIP','PMS'].includes(p))
  const summary=costs.map(p=>{
    const entries=list.filter(x=>x.platform===p)
    return platformName(p)+' '+entries.length+' 个店日，净贡献 '+money(total(entries,'net'))+'，推广 '+money(total(entries,'spend'))
  })
  const hot=days.filter(d=>valid(d.hotCount))
  return (summary.length?summary.join('。'):'渠道净贡献与推广待补核')+'。\n热销关房 '+
    (hot.length?total(hot,'hotCount')+' 个房型日（覆盖 '+hot.length+' 个店日）':'待核验')+'。'
}
function errorLine(stores,range) {
  const times = new Map()
  for(const s of stores) for(const item of s.forecasts??[]) {
    if(!range.has(item.date) || !number(item.error) || !Number.isInteger(item.hour) || item.hour<0 || item.hour>23) continue
    const rows=times.get(item.hour)??[]
    rows.push(Math.abs(item.error))
    times.set(item.hour,rows)
  }
  const samples=[...times].sort(([a],[b])=>a-b)
    .map(([h,rows])=>h+' 点 '+money(mean(rows))+'（'+rows.length+' 次）')
  const fallback=stores.flatMap(s=>s.days).map(d=>d.forecastError).filter(number).map(Math.abs)
  return '房费预测平均绝对误差 '+(samples.length?samples.join('、'):
    fallback.length?money(mean(fallback))+'（'+fallback.length+' 个店日）':'待补预测或夜审样本')+'。'
}

// The range is a descriptive scenario from comparable audited days, never a
// confidence interval. Keep it unavailable if any required day class has no basis.
function monthPlan(stores,now) {
  const today=day(now), first=at(today.slice(0,8)+'01')
  const end=at(day(first+32*DAY).slice(0,8)+'01')
  const dates=range(first,end), elapsed=range(first,at(today)), left=range(at(today),end)
  const progress=[], scenarios=[]
  for(const s of stores) {
    const cfg=s.config??{}
    if(!Array.isArray(cfg.targets)) continue
    const rows=auditWindow(s,elapsed)
    if(!rows) continue
    const goals=dates.map(d=>targetsFor(d,cfg))
    const monthly=cfg.targets.find(t=>t.date===today.slice(0,7))?.revenue
    const target=positive(monthly)&&goals.every(g=>g.prorated) ? monthly : total(goals,'revenue')
    if(!positive(target)) continue
    const actual=rows.length?total(rows,'revenue'):0
    progress.push({target,actual})
    if(!cfg.forecast || !current(s.pms,now)) continue
    const category=d=>(cfg.holidays??[]).includes(d)?'holiday': [0,6].includes(new Date(d).getUTCDay())?'weekend':'weekday'
    const history=(s.audits??[]).filter(a=>usable(a) && a.date<today && at(a.date)>=at(today)-120*DAY && a.rooms===s.pms.rooms)
    const roomTime=Date.parse(s.rooms?.observedAt)
    const inventory=roomTime<=now && roomTime>=now-HOUR?s.rooms.dates??[]:[]
    const bounds=[]
    for(const date of left) {
      const values=history.filter(a=>category(a.date)===category(date)).map(a=>a.revenue).sort((a,b)=>a-b)
      if(values.length<5) break
      const held=inventory.find(d=>d.date===date)
      const booked=date===today?s.pms.revenue:valid(held?.sold)&&valid(held.adr)?held.sold*held.adr:null
      const scenario=q=>Math.max(values[Math.floor((values.length-1)*q)],booked??0)
      bounds.push({low:scenario(.25),high:scenario(.75),held:booked!=null})
    }
    if(bounds.length===left.length) scenarios.push({low:actual+total(bounds,'low'),high:actual+total(bounds,'high'),
      held:bounds.filter(b=>b.held).length})
  }
  const target=total(progress,'target'), actual=total(progress,'actual'), gap=difference(target,actual)
  const line='本月目标与夜审可比 '+count(progress,stores)+'，目标 '+money(target)+'，已夜审 '+money(actual)+
    '，余 '+left.length+' 天日均需 '+money(gap==null?null:ratio(Math.max(0,gap),left.length))+'。'
  return line+'\n月末情景 '+(scenarios.length===stores.length && scenarios.length
    ?money(total(scenarios,'low'))+' 至 '+money(total(scenarios,'high'))+
      '。按工作日、周末、节假日历史四分位及当前预订估算，已知在册 '+total(scenarios,'held')+' 个店日，取消可能影响结果。'
    :'样本不足或预测未启用。')
}

function periodReport(stores,start,end,previous,now,monthly) {
  const dates=range(start,end), included=new Set(dates)
  const nameById=id=>code(stores.find(s=>s.hotelId===id))
  const subset=stores.map(s=>({...s,days:(s.days??[]).filter(d=>included.has(d.date))}))
  const audit=auditTotals(stores,dates)
  const market=markets(subset,true)
  const improvement=scored('',stores,' 元',s=>lift(s,dates,range(previous,start))).rows
  const watch=improvement.filter(r=>r.value<0).at(-1), best=improvement.find(r=>r.value>0)
  const changes=['夜审 RevPAR 较上期',best&&nameById(best.hotelId)+' 改善 '+money(best.value),
    watch&&nameById(watch.hotelId)+' 下降 '+money(Math.abs(watch.value))].filter(Boolean)
  const roles=[]
  if(audit.missing.length) roles.push('店长于 '+day(now+DAY)+' 核对缺失夜审。')
  if(watch) roles.push(nameById(watch.hotelId)+' 收益负责人本周复查房价与 RevPAR。')
  const weak=market[0]?.rows.filter(r=>r.value<0).at(-1)
  if(weak) roles.push(nameById(weak.hotelId)+' OTA 运营下轮核对'+market[0].label+'。')
  const details=[]
  if(monthly && audit.complete.length) {
    const weighted=new Map(audit.complete.map(s=>[s.hotelId,aggregate(auditWindow(s,dates))]))
    const winners=['completion','occ','revpar'].map((k,i)=>{
      const top=scored('',audit.complete,'',s=>{
        const a=weighted.get(s.hotelId)
        return k==='completion'&&a.paired!==dates.length?null:a[k]
      }).rows[0]
      return top?[ '目标完成','出租率','RevPAR' ][i]+' '+nameById(top.hotelId)+' '+(i===2?money(top.value):pct(top.value)):null
    }).filter(Boolean)
    const execution=scored('',stores,'%',s=>onTime(s,start,end)).rows[0]
    if(execution) winners.push('首次处理按时率 '+nameById(execution.hotelId)+' '+pct(execution.value))
    if(market[0]?.rows.length) winners.push(market[0].label+' '+nameById(market[0].rows[0].hotelId)+' '+market[0].rows[0].value+' 个百分点')
    details.push('分项领先 '+winners.join('，')+'。')
  }
  return [(monthly?'上月经营复盘':'上周经营复盘')+' '+dates[0]+' 至 '+dates.at(-1),
    audit.line,...details,changes.length>1?changes.join('，')+'。':improvement.length?'可比店 RevPAR 持平。':'缺少上期同店夜审对照。',
    marketLine(stores,market),costLine(subset),taskLine(stores,start,end),errorLine(subset,included),
    monthly && monthPlan(stores,now),
    (monthly?'本月':'本周')+'跟进 '+(roles.join('')||'店长在下一次夜审复核目标与营业结果。')].filter(Boolean).join('\n')
}

function roomOutlook(stores,now) {
  const tomorrow=day(now+DAY)
  const validRooms=stores.filter(s=>Date.parse(s.rooms?.observedAt)<=now && Date.parse(s.rooms.observedAt)>=now-HOUR)
  const rows=validRooms.map(s=>s.rooms.dates?.find(d=>d.date===tomorrow))
    .filter(d=>positive(d?.capacity) && valid(d.sold))
  const high=validRooms.filter(s=>s.rooms.dates?.some(d=>d.date>=tomorrow && d.date<=day(now+14*DAY)
    && valid(d.sold) && positive(d.capacity) && d.sold/d.capacity>=.8))
  return '明日预订率 '+pct(ratio(total(rows,'sold'),total(rows,'capacity'),100))+'，覆盖 '+count(rows,stores)+'。'+
    (high.length?'未来 14 天存在预订率达 80% 的门店 '+high.map(code).join('、')+'，请收益负责人核查价差。':'')
}
function afternoon(stores,now) {
  const compared=[]
  for(const s of stores) {
    if(!positive(s.pms.target) || !valid(s.pms.forecast) || time(now)<=15) continue
    const prior=(s.trend??[]).find(x=>{
      const t=Date.parse(x.at)
      return number(t) && day(t)===day(now) && time(t)===15 && valid(x.forecast)
    })
    if(prior) compared.push({change:s.pms.forecast-prior.forecast})
  }
  const change=total(compared,'change')
  return change===null?'缺少午间同店预测。':'较 15 点同店预计房费'+(change<0?'减少 ':'增加 ')+money(Math.abs(change))+
    '（'+compared.length+' 家），以次日夜审为准。'
}
function reports(stores,live,summary,expected,focus,market,now) {
  const today=at(day(now)), yesterday=today-DAY
  const monday=today-(new Date(day(now)).getUTCDay()+6)%7*DAY
  const first=at(day(now).slice(0,8)+'01'), last=at(day(first-DAY).slice(0,8)+'01')
  const title=day(now)+' '+clock(now)+' 北京时间'
  const missing=stores.filter(s=>!live.includes(s)).map(code)
  const noGoal=live.filter(s=>!positive(s.pms.target)).map(code)
  const noProjection=live.filter(s=>!valid(s.pms.forecast)).map(code)
  const coverage='当日 PMS '+count(live,stores)+(missing.length?'，缺数或超时 '+missing.join('、'):'')+
    (noGoal.length?'，目标待核 '+noGoal.join('、'):'')+'。'
  const action=focus.length?'优先跟进\n'+focus.map(f=>f.text).join('\n'):'暂未识别需干预的门店。'
  const progress='已售 '+value(summary.sold,' 间夜')+'，余 '+value(summary.available,' 间')+'，出租率 '+pct(summary.occ)+
    '，当前房费 '+money(summary.revenue)+'，目标 '+money(summary.target)+'，可比完成 '+pct(summary.completion)+'（'+summary.paired+' 家）。'
  const missed=live.filter(s=>positive(s.pms.target) && valid(s.pms.forecast) && s.pms.forecast<s.pms.target)
  const projection='预计最终 '+money(summary.forecast)+'，目标可比 '+expected.covered+' 家，完成 '+pct(expected.completion)+
    '，净缺口 '+money(expected.netGap)+'，未达标店缺口合计 '+money(expected.deficit)+'。'+
    (noProjection.length?'预测待核 '+noProjection.join('、')+'。':'')+
    (missed.length?'\n预计未达标 '+missed.map(s=>code(s)+' '+money(difference(s.pms.target,s.pms.forecast))).join('、')+'。':'')
  const tasks=stores.flatMap(active)
  const open='待跟进 P1 '+tasks.filter(t=>t.level==='P1').length+' 项，P2 '+tasks.filter(t=>t.level==='P2').length+
    ' 项，超时 '+tasks.filter(t=>t.overdue).length+' 项，观察 '+tasks.filter(t=>t.status==='OBSERVING').length+' 项。'
  const responses=stores.flatMap(s=>s.tasks??[]).filter(t=>Date.parse(t.handledAt)>=today+15*HOUR && Date.parse(t.handledAt)<=now)
  const inspection=inspectionLine(stores,now)
  return {
    morning:['集团经营早报 '+title, '昨日 '+auditTotals(stores,[day(yesterday)]).line,
      '昨日任务 '+taskLine(stores,yesterday,today),coverage,progress,open,inspection,action].join('\n'),
    noon:['集团午间巡检 '+title,coverage,progress,projection,open,inspection,
      ...(market.length?['当前可比数据',marketLine(stores,market)]:[]),action].join('\n'),
    evening:['集团晚报 '+title,coverage,progress,projection,afternoon(live,now),
      '下午首次处理 '+responses.length+' 项，已验证恢复 '+responses.filter(t=>t.status==='RECOVERED').length+' 项。'+open,
      inspection,roomOutlook(stores,now),action,'日终以次日夜审为准，请交班时明确接收人。'].join('\n'),
    weekly:periodReport(stores,monday-7*DAY,monday,monday-14*DAY,now,false),
    monthly:periodReport(stores,last,first,at(day(last-DAY).slice(0,8)+'01'),now,true),
  }
}

// The caller supplies only stores in the requesting user's scope. A store may
// appear in multiple authorized regions but can contribute at most once.
export function buildGroup(input,now) {
  const stores=[...new Map(input.filter(s=>s?.hotelId).map(s=>[s.hotelId,s])).values()]
  const live=stores.filter(s=>current(s.pms,now))
  const {summary,expected}=summarize(live,stores,now)
  const market=markets(stores,false,now), focus=priorities(stores,live,market)
  return {summary,netGap:expected.netGap,deficit:expected.deficit,covered:live.length,
    focus:focus.map(f=>f.hotelId),rankings:tables(stores,live,market[0],now),
    trend:trendFor(stores,now),briefs:reports(stores,live,summary,expected,focus,market,now)}
}
