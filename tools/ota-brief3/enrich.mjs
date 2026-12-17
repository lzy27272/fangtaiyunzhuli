import {readFileSync, readdirSync, lstatSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {MIN,HOUR,DAY,at,day,local,iso} from '../uat/operations/shared.mjs'
import {readPmsMetrics,operatingRooms} from '../uat/operations/revenue.mjs'
import {effective} from '../uat/operations/settings.mjs'
import {orderSummary} from './orders.mjs'
import {closureSummary,nightSummary} from './rooms.mjs'

const fields=['revenue','rooms','available','sold','occ','adr','revpar']
export function auditPms(s,p) {
  const o=s?.overview, occ=o?.occupancyRate
  const raw=[o?.roomFee,o?.roomCount,o?.availableRooms,o?.roomNights,
    Number.isFinite(occ)&&s.sourceSystem==='MEITUAN_BIEYANGHONG'?occ*100:occ,o?.adr,o?.revPar]
  return fields.map((k,i)=>[k,Number.isFinite(p[k])&&Number.isFinite(raw[i])
    ?Math.abs(p[k]-raw[i])<0.00501?'OK':'DIFF':'UNKNOWN'])
}
const key=t=>local(t).slice(0,13)
const only=arr=>arr.length===1?arr[0]:null
const fileData=path=>{
  const st=lstatSync(path)
  if(!st.isFile()||st.nlink!==1||st.size>1048576) throw Error('INVALID_PILOT_DATA')
  return JSON.parse(readFileSync(path,'utf8'))
}
// Use a recorded observation boundary, never an approximate nearest order batch.
export function priorBatch(out,eta,readRound){
  if(key(eta).endsWith('T08'))return null
  const cutoff=eta-3*HOUR,slot=key(cutoff)
  for(const n of readdirSync(out).filter(n=>n.startsWith(slot+'-')&&/^.{13}-\d{13}\.json$/.test(n)).sort().reverse()){
    try {
      const path=join(out,n), sample=fileData(path)
      if(sample.slot!==slot || n!==slot+'-'+Date.parse(sample.at)+'.json'||lstatSync(path).mtimeMs>=cutoff)continue
      readRound(sample)
      return sample
    } catch {}
  }
  return null
}
function compareSource(pms,history,prior,code,eta){
  if(prior?.slot!==key(eta-3*HOUR)||!pms||prior.delivery!==false||prior.errors?.length!==0)return null
  const row=only(prior.stores.filter(r=>r.code===code)), stamp=Date.parse(row?.pms?.observedAt)
  if(!row?.aligned || !(stamp>=eta-4*HOUR && stamp<eta-3*HOUR && stamp<=Date.parse(prior.at))
    || Math.abs(Date.parse(pms.observedAt)-stamp-3*HOUR)>15*MIN) return null
  const old=only(history.filter(r=>r.observedAt===row.pms.observedAt))
  if(old?.completeness!=='COMPLETE'||old.businessDateBasis!=='PMS_CONFIRMED'||
    !['businessDate','tenantId','hotelId','sourceSystem','sourceScopeFingerprint'].every(k=>old[k]===pms[k])
    || (pms.sourceSystem==='LUOPAN_CLOUD'&&!pms.sourceScopeFingerprint))return null
  const values=readPmsMetrics(old)
  if(['rooms','sold','revenue','available','businessDate'].some(k=>values[k]!==row.pms[k])
    ||auditPms(old,values).some(([,v])=>v!=='OK'))return null
  return {observedAt:old.observedAt,rooms:values.rooms,sold:values.sold}
}

export function pilotExtra({code,history,prior,eta,aligned,audit,inventory,roomConfig}){
  const s=history.at(-1), t=Date.parse(s?.observedAt)
  const valid=aligned && s?.completeness==='COMPLETE' && s.businessDate===day(eta)
    && t>=eta-HOUR && t<eta && audit.length===7 && audit.every(([,v])=>v==='OK')
  const pms=valid?s:null
  const extra={}
  if(valid){
    extra.previous=compareSource(s,history,prior,code,eta)
    if(code==='009') extra.night=nightSummary({pms})
    else if(['002','010'].includes(code)) {
      if(operatingRooms(pms)!==null)extra.maintenance=pms.overview.maintainingRooms
      const from=key(eta).endsWith('T08')?iso(at(pms.businessDate)):extra.previous?.observedAt
      extra.orders=orderSummary({pms,from,to:pms.observedAt})
    }
  }
  if(code==='009'||code==='010')extra.closures=closureSummary({pms,inventory,roomConfig})
  return extra
}
export function confirmedRooms(h,data){
  const settings={}
  try{
    const cfg=data('operations/settings')
    if(cfg.version===1 && cfg.id==='settings' && (!h.pmsChangedAt ||
       cfg.data.changes[h.hotelId]?.some(x=>x.values.roomConfig && Date.parse(x.at)>=Date.parse(h.pmsChangedAt)))) {
      const c=effective(cfg.data,h.hotelId).roomConfig
      settings.mappings=c.mappings
      settings.tags=c.tags
    }
  }catch{}
  try{
    const hot=data('hot-selling-room-types')[h.hotelId]
    if(!h.pmsChangedAt||Date.parse(hot.updatedAt)>=Date.parse(h.pmsChangedAt))settings.roomTypeCodes=hot.roomTypeCodes
  }catch{}
  return settings
}

// Both attempts use the same scope-bound, same-slot aggregate. Only the first
// attempt may query a merchant. A busy session or outage cannot block the retry.
export async function scanRooms({eta,out,seal,code,profileId,request,active,clock=Date.now}){
  const start=clock()
  if(!['009','010'].includes(code)||start<eta-6*MIN||start>=eta||!/^[a-f0-9]{64}$/.test(seal))return null
  const dates=Array.from({length:15},(_,i)=>day(eta+i*DAY))
  const path=join(out,key(eta)+'-'+code+'.inventory')
  const ok=i=>i?.platformCode==='MEITUAN' && i.profileId===profileId && /^OTA-[a-f0-9]{24}$/.test(i.bindingKey)
    && ['COMPLETE','PARTIAL'].includes(i.status) && Date.parse(i.observedAt)>=eta-6*MIN &&
    Date.parse(i.observedAt)<=clock() && Date.parse(i.observedAt)<eta && Array.isArray(i.covered) &&
    i.covered.length>0 && i.covered.every(d=>dates.includes(d))
  try{
    const saved=fileData(path)
    return saved.seal===seal && ok(saved.inventory)?saved.inventory:null
  }catch{}
  if(start>=eta-3*MIN)return null
  try{
    writeFileSync(path+'.claim','',{flag:'wx',mode:0o600})
    if(!await active())return null
    const result=await request(dates)
    if(!ok(result)||Date.parse(result.observedAt)<start||!await active())return null
    // Persist only public product labels, room switches, dates and log checks.
    const inventory={profileId,platformCode:'MEITUAN',bindingKey:result.bindingKey,
      observedAt:result.observedAt,status:result.status,covered:result.covered,
      products:result.products.map(({code,name,roomLogChecked,days})=>({code,name,roomLogChecked,
        days:days.map(({date,status,basis,updatedAt,closureCause,roomSwitchClosed,closureAt})=>
          ({date,status,basis,updatedAt,closureCause,roomSwitchClosed,closureAt}))}))}
    const body=JSON.stringify({seal,inventory})
    if(Buffer.byteLength(body)>1048576)return null
    writeFileSync(path,body,{flag:'wx',mode:0o600})
    return inventory
  }catch{return null}
}
