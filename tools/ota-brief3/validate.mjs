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
  if(c.sameSnapshot!==true || !attempt || !timeOK(attempt.attemptedAt,t,30) ||
     (attempt.kind==='scheduled' ? attempt.slotKey!==slot(t+hour) : attempt.kind!=='recheck'||attempt.slotKey!==null) ||
     Date.parse(c.at)<Date.parse(attempt.attemptedAt) || Date.parse(c.at)>Date.parse(attempt.finishedAt) ||
     attempt.status!=='SUCCESS'|| !timeOK(attempt.finishedAt,t,60) || !timeOK(c.at,t,30) ||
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
  check(Number.isFinite(t)&&sample.slot===slot(t+hour)&&/T(08|11|14|17|20|23)$/.test(sample.slot)
    &&t%hour>=54*minute&&t%hour<60*minute&&sample.delivery===false&&sample.errors?.length===0,'INVALID_SLOT')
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
