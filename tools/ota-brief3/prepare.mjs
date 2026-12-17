import {readRound} from '/opt/sifangguan-ota/sfg-brief3-20261215/validate.mjs'
import {orderActivity} from '/opt/sifangguan-ota/sfg-brief3-20261215/interval.mjs'
// The existing service runs this file as standard input from the active release.
import {auditPms,pilotExtra,priorBatch,scanRooms,confirmedRooms} from './tools/ota-brief3/enrich.mjs'
const startAt=Date.now(), when=new Date(startAt+8*3600000)
const reportKey=new Date(startAt+9*3600000).toISOString().slice(0,13)
const minuteOfHour=when.getUTCMinutes()
const mode=minuteOfHour>=54?'prepare':'warm'
if(!/T(08|11|14|17|20|23)$/.test(reportKey)||reportKey<'2026-12-15T23'||reportKey>'2026-12-29T11'||
 (mode==='warm'&&(!/T(08|14|20)$/.test(reportKey)||minuteOfHour<39)))process.exit(0)
import fs from 'node:fs'
import {cloudScopesForHotel,cloudPilotFor,cloudProfileId,CLOUD_SOURCE_ACTOR_ID,cloudError} from './tools/uat/ota-cloud-browser-policy.mjs'
import {cloudBrowserRequest} from './tools/uat/ota-cloud-browser-client.mjs'
import {iso,day,clock,HOUR,DAY,MIN,at} from './tools/uat/operations/shared.mjs'
const data=fn=>JSON.parse(fs.readFileSync('/var/lib/sifangguan-ota/'+fn+'.json','utf8'))
const stores=data('simulation-hotels').filter(h=>h.collectionEnabled && !h.deletedAt && ['PILOT','ACTIVE'].includes(h.lifecycleStatus))
const accounts=data('ota-cloud-accounts').accounts.map(({tenantId,hotelId,platformCode,enabled})=>({tenantId,hotelId,platformCode,enabled})), sources=data('ota-source-configs')
const scopes=h=>{
 const list=accounts.filter(a=>h.hotelId===a.hotelId && h.tenantId===a.tenantId)
 const ok=p=>['CTRIP','MEITUAN'].includes(p)&&!list.some(x=>x.platformCode===p && !x.enabled)
 const availablePlatforms=[...list,...(sources[h.hotelId]??[])].filter(a=>a.enabled && ok(a.platformCode)).map(a=>a.platformCode)
 return cloudScopesForHotel({...h,availablePlatforms}).filter(a=>ok(a.platformCode))
}
const getStatus=(s,action='status',props={})=>cloudBrowserRequest({...s,actorId:CLOUD_SOURCE_ACTOR_ID,action,...props},{timeoutMs:['status','metric-history'].includes(action)?5000:250000})
const compact=s=>s?.normalize('NFKC').replace(/\s+/g,'').toLowerCase()
function ready(s,v){
 const p=cloudPilotFor(s),b=v?.binding
 return v?.platformCode===s.platformCode && b?.state==='READY' && !!b.propertyName && (p.store || compact(p.propertyName)===compact(b.propertyName)) &&
 (s.platformCode==='MEITUAN'?b.poiId && b.partnerId && (p.store || (b.poiId===p.poiId && b.partnerId===p.partnerId)):/^[1-9]\d+$/.test(b.hotelId)) && v.automationEnabled===true
}
const ts=t=>t?new Date(Date.parse(t)+8*HOUR).toISOString().slice(5,16):'-'

const hotel=code=>{const hs=stores.filter(h=>h.hotelCode===code);if(hs.length!==1) throw Error('AMBIGUOUS_STORE'); return hs[0]}
const scopeFor=(code,platform)=>{const s=scopes(hotel(code)).find(a=>a.platformCode===platform);if(!s)throw Error('UNAVAILABLE');return s}
const history=(s,d=day(Date.now()))=>getStatus(s,'metric-history',{businessDate:d})
const channels={'009':['MEITUAN'],'002':['CTRIP'],'010':['MEITUAN','CTRIP']}
const pilots=Object.keys(channels).map(hotel), targets=pilots.flatMap(h=>channels[h.hotelCode].map(p=>scopeFor(h.hotelCode,p)))
const allowed=h=>pilots.some(x=>x.tenantId===h.tenantId&&x.hotelId===h.hotelId)
const selected=h=>targets.filter(x=>x.tenantId===h.tenantId&&x.hotelId===h.hotelId)
import {createHash} from 'node:crypto'
const checksums=[]
const bindings=new Map()
const fingerprint=(s,b,h)=>createHash('sha256').update(JSON.stringify([cloudProfileId(s),b.propertyName,b.hotelId,b.poiId,b.partnerId,h.pmsSystemCode,h.pmsChangedAt])).digest('hex')
let applied=0
for(const s of targets){
 const v=await getStatus(s),b=v.binding,h=pilots.find(x=>x.hotelId===s.hotelId&&x.tenantId===s.tenantId)
 if(!ready(s,v)||!h||v.metricHistoryError)throw Error('PILOT_CHANNEL_NOT_READY')
 checksums.push(fingerprint(s,b,h))
 bindings.set(cloudProfileId(s),checksums.at(-1))
 if(v.jointMetricsEnabled)applied++
}
const seal=createHash('sha256').update(checksums.join('\n')).digest('hex')
const profiles=targets.map(cloudProfileId)
if(new Set(profiles).size!==4||new Set(pilots.map(h=>h.tenantId)).size!==1)throw Error('PILOT_SCOPE_CONFLICT')
import {createOperations} from './tools/uat/operations/service.mjs'
const errors=[]
const silent=async(root)=>{
const api=createOperations({root,hotels:()=>pilots,snapshots:h=>(rows[h.hotelId]??[]).filter(r=>r.tenantId===h.tenantId&&r.hotelId===h.hotelId),scopes:selected,scheduled:true,deliveryEnabled:false,aiEnabled:false,request:async(s,opt)=>{
 if(!['status','metric-history'].includes(s.action)||!targets.some(t=>t.platformCode===s.platformCode&&t.hotelId===s.hotelId&&t.tenantId===s.tenantId)||s.actorId!==CLOUD_SOURCE_ACTOR_ID) throw Error('PILOT_SCOPE')
 return cloudBrowserRequest(s,opt)
},log:code=>errors.push(code)})
let revision=(await api.view(allowed,true)).revision
if(revision===0)for(const h of pilots)api.update({action:'configure',scope:'store',hotelId:h.hotelId,revision:revision++,patch:{enabled:true,briefs:false,inventory:false,alerts:false,forecast:true,send23:false}},{allowed,admin:true,actorId:'joint-pilot-runner'})
if(revision!==pilots.length)throw Error('CONFIG')
await api.tick()
const result=await api.view(allowed,false)
if(result.deliveryEnabled||result.stores.length!==pilots.length)throw Error('PILOT_CONFIG')
return result
}
import {pmsSources} from './tools/uat/operations/revenue.mjs'
import {jointRound,roundKey} from './tools/uat/operations/competition.mjs'
const pilotDir='/opt/sifangguan-ota/joint-pilot-20261215'
const out='/var/lib/sifangguan-ota/joint-pilot-20261215/brief3'
if(applied!==4||seal!==fs.readFileSync(pilotDir+'/scope.sha256','utf8').trim())throw Error('PILOT_CHANGED')
if(fs.lstatSync(out).isSymbolicLink()) throw Error('PILOT_PATH')

const eta=Date.parse(reportKey+':00:00+08:00')
if(mode==='warm') {
  // Even-hour reports have no built-in metric slot. Use only the four
  // scope-verified read-only refreshes with the existing browser cooldown.
  for(const s of targets){
    if(Date.now()>=eta-5*MIN)break
    const prior=(await getStatus(s)).lastMetricRecheck
    if(Date.parse(prior?.attemptedAt)>=eta-25*MIN &&
       (prior.status==='SUCCESS'||prior.status==='RUNNING'||/AUTH|LOGIN|SCOPE|SESSION/.test(prior.errorCode||'')))continue
    try {console.log('refresh',s.platformCode,(await getStatus(s,'metric-recheck')).status)}
    catch {console.log('refresh unavailable',s.platformCode)}
  }
  process.exit(0)
}
const prior=priorBatch(out,eta,readRound)
const inventories={}
await Promise.all(['009','010'].map(async code=>{
  const h=hotel(code),s=scopeFor(code,'MEITUAN'),profileId=cloudProfileId(s)
  inventories[code]=await scanRooms({eta,out,seal,code,profileId,active:async()=>{
    const v=await getStatus(s)
    return ready(s,v)&&v.jointMetricsEnabled===true&&!v.busy&&!v.controlledByOther&&
      fingerprint(s,v.binding,h)===bindings.get(profileId)
  },request:dates=>cloudBrowserRequest({...s,actorId:CLOUD_SOURCE_ACTOR_ID,action:'room-inventory',dates},{timeoutMs:125000})})
}))
const rows=data('live-report-snapshots')
const result=await silent(out+'/state')

const now=Date.parse(result.now)
const key=roundKey(now)
const slot=reportKey
if(now<eta-6*MIN||now>=eta)throw Error('PREP_WINDOW')
const revision=fs.readFileSync('.release-commit','utf8').trim()
const select=(a,fields)=>Object.fromEntries(fields.map(k=>[k,a?.[k]??null]))
const item=m=>select(m,['id','source','businessDate','value','unit','peer','rank','rankTotal','sourceUpdatedAt','collectedAt','freshness','gap','deterioration','reason'])
const sample={at:result.now,slot,revision,delivery:false,errors,stores:[]}
for(const sh of result.stores){
 const h=hotel(sh.hotelCode),c=sh.config
 if(!c.enabled||c.alerts||c.briefs||c.inventory||c.send23||sh.hotelId!==h.hotelId||sh.channels.length!==selected(h).length)throw Error('PILOT_CONFIG_CHANGED')
 const p=select(sh.pms,['businessDate','observedAt','revenue','rooms','available','sold','occ','adr','revpar'])
 const batch=pmsSources(h,rows[h.hotelId]??[],now)
 const source=batch.at(-1)
 const audit=auditPms(source,p)
 const aligned=source?.completeness==='COMPLETE'&&p.businessDate===day(now)&&source?.businessDate===p.businessDate&&source?.observedAt===p.observedAt&&now-Date.parse(p.observedAt)<=HOUR

 const activity=slot.endsWith('T08') ? null : orderActivity(batch,now)
 const lines=sh.brief.split('\n').filter(x=>/^(当日预计房费 · |PMS \d\d-\d\d 下单，|房型巡检未启用)/.test(x))
 if(activity?.basis?.startsWith('罗盘近三小时已售房态净变化'))lines.push(activity.basis.replace('暂不能拆分新增与取消','新增与取消按订单明细独立统计'))
 if(activity?.net!=null)lines.push('近三小时间夜 · 新增 '+activity.added+' · 取消或减少 '+activity.cancelled+' · 净增 '+activity.net+'（含未来入住）')
 const record={code:h.hotelCode,pms:p,aligned,audit,channels:[],preview:lines.join('\n')}
 try{
   record.extra=pilotExtra({code:h.hotelCode,history:batch,prior,eta,aligned,audit,
     inventory:inventories[h.hotelCode],roomConfig:confirmedRooms(h,data)})
 }catch{console.log('supplement unavailable',h.hotelCode)}

 for(const ch of sh.channels){
   const s=selected(h).find(a=>a.platformCode===ch.platformCode)
   if(!s)throw Error('PILOT_STORE_CHANGED')
   const v=await getStatus(s)
   const attempt=[v.lastMetricAttempt,v.lastMetricRecheck].find(a=>
     a?.status==='SUCCESS' && (a===v.lastMetricAttempt ? a.slotKey===slot : a.slotKey===null)
     && Date.parse(a.attemptedAt)>=eta-30*MIN && Date.parse(a.finishedAt)<=now
     && Date.parse(ch.observedAt)>=Date.parse(a.attemptedAt) && Date.parse(ch.observedAt)<=Date.parse(a.finishedAt))
   const match=!!attempt
   const live=await history(s,day(now))
   const raw=live.live?.find(r=>r.collectedAt===ch.observedAt)
   const ok=raw&&raw.metrics.length===ch.metrics.length&&ch.metrics.every(m=>raw.metrics.some(x=>['id','source','businessDate','value','unit','peer','rank','rankTotal','sourceUpdatedAt','collectedAt'].every(k=>x[k]===m[k])))
   const object={platform:ch.platformCode,attempt:match?{kind:attempt===v.lastMetricAttempt?'scheduled':'recheck',...select(attempt,['slotKey','attemptedAt','finishedAt','onTime','attempt','status','errorCode'])}:null,
     status:ch.status,at:ch.observedAt,sameSnapshot:ok??null,coverage:ch.coverage,metrics:ch.metrics.map(item),daily:ch.daily.map(item),quality:ch.quality}
   record.channels.push(object)
 }
 sample.stores.push(record)
}

const validRows=readRound(sample)
if(Date.now()>=eta)throw Error('PREP_LATE')
const filename=out+'/'+slot+'-'+now+'.json'
console.log('ready',validRows.filter(r=>r.pms&&Object.values(r.channels).some(c=>c.quality!=='MISSING')).map(r=>r.code).join(','))

fs.writeFileSync(filename,JSON.stringify(sample),{flag:'wx',mode:0o600})
for(const r of sample.stores)console.log(r.code,'PMS',r.aligned,r.audit.filter(x=>x[1]==='OK').length,'/7',
 r.channels.map(c=>[c.platform,c.status,c.sameSnapshot,c.coverage.success,c.coverage.expected,c.attempt?.status].join('/')).join(' '))
console.log('time',ts(sample.at),'slot',slot,'delivery',sample.delivery,'errors',errors.length)
if(errors.length||sample.stores.some(r=>r.audit.some(a=>a[1]==='DIFF')||r.channels.some(c=>c.sameSnapshot===false)))process.exitCode=2
