export const sites = Object.freeze({'002':['CTRIP'],'009':['MEITUAN'],'010':['MEITUAN','CTRIP']})
const names = {'002':'解放路','009':'归来','010':'语舍'}
const fields = ['revenue','rooms','available','sold','occ','adr','revpar']
const ids = {
  MEITUAN: {EXPOSURE_UV:'曝光',BROWSE_UV:'浏览',EXPOSURE_TO_BROWSE:'曝光至浏览',PAID_ORDER_COUNT:'支付单量',PAY_ORDER_CNT_UV:'支付转化'},
  CTRIP: {APP_VISITORS:'APP访客',APP_DETAIL_CONVERSION:'详情页转化'}
}
const source = {EXPOSURE_UV:'MEITUAN_LIVE', BROWSE_UV:'MEITUAN_LIVE', PAID_ORDER_COUNT:'MEITUAN_LIVE',
  PAY_ORDER_CNT_UV:'MEITUAN_LIVE', EXPOSURE_TO_BROWSE:'MEITUAN_FUNNEL_CALCULATED',
  APP_VISITORS:'CTRIP_LIVE_VISITORS',APP_DETAIL_CONVERSION:'CTRIP_APP_COMPETITION'}
export const minute=60000, hour=60*minute
export const local = t=>new Date(t+8*hour).toISOString().slice(0,16)
export const slot = t=>local(t).slice(0,13)
const round = v=>Math.round(v*100)/100
const num = v=>Number.isFinite(v)&&v>=0&&v<1e9
const rate = id=>['EXPOSURE_TO_BROWSE','PAY_ORDER_CNT_UV','APP_DETAIL_CONVERSION'].includes(id)
const pos = x=>Number.isSafeInteger(x)&&x>0&&x<100000
export function check(value,code){if(!value)throw Error(code)}
const timeOK=(v,t,age)=> Number.isFinite(Date.parse(v)) && Date.parse(v)<=t && t-Date.parse(v)<=age*minute
const delta=(x,y)=>num(x)&&num(y)?round(x-y):null
const growth=(x,y)=>num(x)&&num(y)&&y>0?round((x/y-1)*100):null
const signed=x=>x>0?'+'+x:String(x)

// Rebuild the aggregate on a strict allowlist. No raw text, provider names,
// tenant, hotel identifiers, credentials, order data or free-form notes.
function project(c,t) {
  const {platform,attempt}=c
  const absent={platform,quality:'MISSING',rows:{}}
  if(c.sameSnapshot!==true || !attempt || attempt.slotKey!==slot(t) ||
     attempt.status!=='SUCCESS'|| !timeOK(attempt.finishedAt,t,60) || !timeOK(c.at,t,60) ||
     c.coverage?.expected!==c.coverage?.success || !pos(c.coverage?.success) ||
     !['FRESH','COLLECTION_TIME_ONLY'].includes(c.status) || !Array.isArray(c.metrics))return absent
  const rows={}
  for(const m of c.metrics) {
    if(!Object.hasOwn(ids[platform],m.id)||source[m.id]!==m.source||m.businessDate!==local(t).slice(0,10)||
       !timeOK(m.collectedAt,t,60)||m.unit!== (rate(m.id)?'PERCENT':m.id==='PAID_ORDER_COUNT'?'ORDERS':'PEOPLE'))continue
    const live=m.freshness==='FRESH' && timeOK(m.sourceUpdatedAt,t,30) && Date.parse(m.sourceUpdatedAt)<=Date.parse(m.collectedAt)
    if(!live && !(m.freshness==='COLLECTION_TIME_ONLY'&&m.sourceUpdatedAt===null)) continue
    check(!Object.hasOwn(rows,m.id),'DUPLICATE_METRIC')
    const valid=x=>num(x)&&(!rate(m.id)||x<=100)
    if(m.value!==null && (!valid(m.value)||(!rate(m.id)&&!Number.isInteger(m.value)))) continue
    const rank=m.value!==null&&pos(m.rank)&&(m.rankTotal===null||(pos(m.rankTotal)&&m.rankTotal>=m.rank))?m.rank:null
    rows[m.id]={value:m.value,peer:valid(m.peer)?m.peer:null,rank,total:rank?m.rankTotal:null,
      updated:live?Date.parse(m.sourceUpdatedAt):null,
      weeklyGap:live&&Number.isFinite(m.gap)&&Math.abs(m.gap)<=10000?round(m.gap):null}
  }
  if(!Object.values(rows).some(m=>m.value!==null))return absent
  return {platform,quality:Object.values(rows).some(m=>m.updated)?'FRESH':'CLOCK_UNKNOWN',time:local(Date.parse(c.at)).slice(11),rows}
}
export function readRound(sample) {
  const t=Date.parse(sample?.at)
  check(Number.isFinite(t)&&sample.slot===slot(t)&&/T(09|11|13|15|17|19|21)$/.test(sample.slot)
    &&t%hour>=6*minute&&t%hour<26*minute&&sample.delivery===false&&sample.errors?.length===0,'INVALID_SLOT')
  check(Array.isArray(sample.stores)&&sample.stores.length===3&&sample.stores.every(s=>typeof s.code==='string'&&Object.hasOwn(sites,s.code))&&sample.stores.map(s=>s.code).sort().join(',')==='002,009,010','INVALID_SCOPE')
  return Object.keys(sites).map(code=>{
    const s=sample.stores.find(x=>x.code===code)
    check(Array.isArray(s.channels)&&s.channels.every(c=>typeof c.platform==='string'&&sites[code].includes(c.platform))&&s.channels.map(c=>c.platform).sort().join(',')===[...sites[code]].sort().join(','),'INVALID_CHANNEL')
    const valid=s.aligned===true&&s.pms?.businessDate===sample.slot.slice(0,10)&&timeOK(s.pms.observedAt,t,60)
      &&s.audit?.length===fields.length && fields.every(k=>s.audit.some(([key,status])=>k===key&&status==='OK')&&num(s.pms[k]))
      && s.pms.occ<=100&&s.pms.rooms>0&&s.pms.available<=s.pms.rooms
    return {code,key:sample.slot,pms:valid?Object.fromEntries(fields.map(k=>[k,s.pms[k]])):null,
      channels:Object.fromEntries(s.channels.map(ch=>[ch.platform,project(ch,t)]))}
  })
}
export const choices={
  LIST:['核对首图、标题和优惠标签，再用相同日期查看列表页起售价。','曝光至浏览转化率'],
  TRAFFIC:['查看排名、违规通知、活动有效期和引流房是否可订。','曝光与同行的增长差'],
  OFFER:['比对附近同档酒店同日同房型的到手价、退改、早餐及礼包。','支付转化率和新增支付单量'],
  STOCK:['核对引流房的可售库存、套餐上架和渠道同步，先确认是否为正常售罄。','可售间数与各渠道可订状态'],
  STAMP:['核对平台更新时间和流量统计口径，暂不判断增长异常。','平台更新时间'],
  SAMPLE:['先查支付链路和套餐可订性，积累更多访客后再评估价格。','有效浏览人数和支付单量'],
  OBSERVE:['保持当前策略，复查余房、成交和渠道变化。','可售间数与渠道变化']
}
const note={
  LIST:'浏览相对偏弱，需核查列表吸引力。',TRAFFIC:'曝光低于竞争圈均值，需核查流量入口。',
  OFFER:'转化低于同行，需核查成交条件。',STOCK:'余房较少，先核对库存同步。',
  STAMP:'只有采集时间，无法做实时同期归因。',SAMPLE:'支付样本偏少，暂不据此调价。',OBSERVE:'现有证据不足以认定异常。'
}
function previousKey(key){return slot(Date.parse(key+':00:00+08:00')-2*hour)}
function changes(c,prior) {
  const diffs={}
  if (!prior || c.quality!=='FRESH'||prior.quality!=='FRESH') return diffs
  for(const [k,r] of Object.entries(c.rows)){
    const p=prior.rows[k]
    if(!p?.updated||!r.updated||r.total!==p.total||Math.abs(r.updated-p.updated-2*hour)>15*minute)continue
    const change=delta(r.value,p.value)
    if(change===null)continue
    const own=growth(r.value,p.value),peer=growth(r.peer,p.peer)
    diffs[k]={change,previous:p.value,rankChange:pos(r.rank)&&pos(p.rank)?p.rank-r.rank:null,
      gap:rate(k)||own===null||peer===null?null:round(own-peer)}
  }
  return diffs
}
export function assess(row,last) {
  const previous=last?.code===row.code&&last.key===previousKey(row.key)&&last.key.slice(0,10)===row.key.slice(0,10)?last:null
  const mt=row.channels.MEITUAN, ct=row.channels.CTRIP
  const diffs=Object.fromEntries(Object.entries(row.channels).map(([p,c])=>[p,changes(c,previous?.channels[p])]))
  const {EXPOSURE_UV:e,BROWSE_UV:b,PAY_ORDER_CNT_UV:r,PAID_ORDER_COUNT:paid}=mt?.rows??{}
  const ideas=[]
  if(row.pms&&row.pms.available<=row.pms.rooms*0.1)ideas.push('STOCK')
  if (b?.updated&&e?.updated&&num(b.value)&&num(e.value)&&b.peer>0&&e.peer>0&&e.value>=100&&b.value/b.peer+0.1<e.value/e.peer)ideas.push('LIST')
  if (e?.updated&&e.peer>0&&num(e.value)&&e.value/e.peer<0.9)ideas.push('TRAFFIC')
  if (b?.updated&&num(b.value)&&paid?.updated&&num(paid.value)&&(b.value<100||paid.value<5))ideas.push('SAMPLE')
  else if (r?.updated&&r.peer>0&&num(r.value)&&r.value<r.peer&&b?.updated&&b.value>=100&&paid?.value>=5)ideas.push('OFFER')
  if (ct?.quality==='CLOCK_UNKNOWN'&&!ideas.length)ideas.push('STAMP')
  if(!ideas.length)ideas.push('OBSERVE')
  const factors=[]
  for (const [v,name] of [[e,'曝光'],[b,'浏览']]) {
    if(v?.updated&&v.peer>0&&num(v.value)){
      const gap=round(100*(v.value/v.peer-1))
      factors.push(name+'累计'+(gap===0?'与同行持平':(gap>0?'高于':'低于')+'同行'+Math.abs(gap)+'%'))
    }
  }
  const d=diffs.MEITUAN??{}
  const review=[]
  if(previous?.action&&Object.hasOwn(choices,previous.action))review.push('上轮关注'+choices[previous.action][1])
  if(previous?.pms&&row.pms)review.push('可售 '+previous.pms.available+' → '+row.pms.available+' 间')
  for(const [k,label] of [['EXPOSURE_UV','曝光'],['BROWSE_UV','浏览'],['PAID_ORDER_COUNT','支付单量'],['EXPOSURE_TO_BROWSE','曝光至浏览']]){
    if(!d[k])continue
    const v=d[k]
    const gap=v.gap!=null&&k!=='PAID_ORDER_COUNT'&&v.previous>=10?v.gap:null
    review.push(label+' '+(v.change===0?'持平':signed(v.change)+(rate(k)?' 个百分点':''))+
      (gap===null?'':gap===0?'，增幅与同行持平':'，增幅'+(gap>0?'领先':'落后')+'同行 '+Math.abs(gap)+' 个百分点'))
  }
  const ready=row.pms&&Object.values(row.channels).some(c=>c.quality!=='MISSING')
  const metrics={}
  for(const [p,c] of Object.entries(row.channels)){
    for (const [id,m] of Object.entries(c.rows)) if(m.updated)metrics[id]={value:m.value,peer:m.peer,rank:m.rank,total:m.total,
      weeklyGap:m.weeklyGap,previous:diffs[p][id]??null}
  }
  const pmsSummary=p=>p?Object.fromEntries(fields.map(k=>[k,num(p[k])?p[k]:null])):null
  const facts={pms:pmsSummary(row.pms),metrics,previousAction:typeof previous?.action==='string'&&Object.hasOwn(choices,previous.action)?previous.action:null,
    previousPms:pmsSummary(previous?.pms),clockUnverified:ct?.quality==='CLOCK_UNKNOWN'}
  return {ideas,ready:!!ready,review,factors,facts}
}
export function render(row,assessment,decision) {
  const p=row.pms
  const title=row.code+' '+names[row.code]+'｜今日收益分析｜'+row.key.slice(-2)+'点内部试行'
  const lines=[title,row.key.slice(0,10)+' 北京时间 · '+(decision.mode==='MODEL'?'DeepSeek 辅助诊断':'规则试算'),
    p?'预计房费 ¥'+p.revenue+' · 已售 '+p.sold+' 间夜 · 可售 '+p.available+' 间 · 出租率 '+p.occ+'%':'PMS 未通过本轮校验，暂不分析',
    ...(p?['ADR ¥'+p.adr+' · RevPAR ¥'+p.revpar]:[])]
  for(const platform of sites[row.code]){
    const c=row.channels[platform]
    lines.push('',(platform==='MEITUAN'?'美团':'携程')+(c.time?' · 采集 '+c.time:' · 数据待核验'))
    for (const [id,label] of Object.entries(ids[platform])){
      const m=c.rows[id]
      if(!m)continue
      const fmt=x=>x==null?'未提供':x+(rate(id)?'%':'')
      lines.push(label+' '+fmt(m.value)+(id==='EXPOSURE_TO_BROWSE'?'':' · 同行 '+fmt(m.peer)+' · 排名 '+(m.rank?m.rank+(m.total?'/'+m.total:''):'未提供')))
    }
    if(c.quality==='CLOCK_UNKNOWN')lines.push('缺少平台更新时间，仅作快照参考。')
  }
  if(assessment.review.length)lines.push('','两小时复查',...assessment.review,'尚未确认措施执行情况，变化不代表措施效果。')
  if(assessment.factors.length) lines.push('',assessment.factors.join('，')+'。')
  if(p){
    lines.push('待核查方向',note[decision.action])
    if(decision.mode==='MODEL') lines.push('排查假设 · '+decision.question)
    lines.push(choices[decision.action][0])
    if(decision.action!=='SAMPLE'&&assessment.ideas.includes('SAMPLE'))lines.push(note.SAMPLE)
    const next=Number(row.key.slice(-2))
    lines.push((next===21?'明日 09 点':(next+2)+' 点')+'复查'+choices[decision.action][1]+'。')
  }
  return lines.join('\n')
}
