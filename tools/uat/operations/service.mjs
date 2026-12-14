import { createHash } from 'node:crypto'
import { CLOUD_SOURCE_ACTOR_ID } from '../ota-cloud-browser-policy.mjs'
import { HOUR, MIN, DAY, day, iso, time, quiet, invalid, briefWindow, unique, jointHours, at } from './shared.mjs'
import { defaults, groupDefaults, effective, configure, entryFor } from './settings.mjs'
import { storage } from './storage.mjs'
import { scopeToken, channelView, observeChannel, roundKey, jointRound } from './competition.mjs'
import { revenueView, recordAudit } from './revenue.mjs'
import { nativeOrderNotes } from './native-orders.mjs'
import { storeBrief, advise, prioritize, deliveryPlan, groupSlots, payloads } from './reports.mjs'
import { analyzeRooms } from './rooms.mjs'
import { refreshRoomInventory } from './room-sources.mjs'
import { actOnTask, runTasks, handleTaskMessage } from './tasks.mjs'
import { buildGroup } from './group.mjs'

const hash = x=>createHash('sha256').update(x).digest('hex')
const taskView = task=>({
  ...Object.fromEntries(['id','hotelId','hotelCode','hotelName','level','kind','platform','title','evidence','action',
    'stayDate','roomType','status','ownerRole','createdAt','acceptedAt','handledAt','acceptDueAt','handleDueAt',
    'nextCheckAt','recoveredAt','extensionPending','overdue','recoveryCount','extended','urgent'].map(k=>[k,task[k]])),
  events:task.events.map(({at,type,text})=>({at,type,text})),
})
const publicStore=({audits,days,forecasts,notifications,rechecks,config,channels,tasks,inspection,...s},admin)=>({
  ...s,config:admin?config:{...defaults,enabled:config.enabled,forecast:config.forecast,inventory:config.inventory,briefs:config.briefs,alerts:config.alerts},
  overrides:admin?s.overrides:{},tasks:tasks.map(taskView),channels:channels.map(({scope,...row})=>row)})
const roster = owners=>Array.isArray(owners)?owners:owners?[owners]:[]
function healthSignal(c,view,now) {
  const a=[view?.lastMetricAttempt,view?.lastMetricRecheck].filter(x=>x?.finishedAt && Date.parse(x.finishedAt)<=now)
    .sort((a,b)=>Date.parse(b.finishedAt)-Date.parse(a.finishedAt))[0]
  const last=Date.parse(a?.finishedAt)
  const failed=a?.status==='FAILED' && now-last<=HOUR && /LOGIN|AUTH_REQUIRED|SESSION_EXPIRED/.test(a.errorCode)
    && !(Date.parse(c.observedAt)>last)
  const ok=c.status==='FRESH' && c.metrics.every(m=>m.freshness==='FRESH') && c.coverage.expected>0 && c.coverage.success===c.coverage.expected
  return {key:'channel-auth',kind:'AUTH',platform:c.platformCode,level:'P2',
    title:(c.platformCode==='CTRIP'?'携程':'美团')+'登录授权待修复',
    evidence:failed?'平台报告授权失效':ok?'必要指标已重新读取':'等待完整报表核验',
    action:'核查本店登录授权，完成后复查必要报表。',status:failed?'RISK':ok?'OK':'UNKNOWN',
    observedAt:failed?a.finishedAt:c.observedAt??iso(now)}
}

// Generate the denominator from the enrolled schedule, never from successes.
// A worker outage is still a missed slot; an unobserved login is not valid.
export function recentQuality(state,platform,now) {
  const start=state.enrolled?.[platform]
  if(!start) return null
  const rows=[]
  for(let back=6;back>=0;back--) for (const hour of jointHours) {
    const stamp=at(day(now-back*DAY),hour),slot=roundKey(stamp)
    if(stamp+26*MIN>now || stamp+25*MIN<start) continue
    rows.push(state.rounds?.[slot+platform]??{slot,auth:'UNKNOWN'})
  }
  if(!rows.length) return null
  return {firstSlot:rows[0].slot,lastSlot:rows.at(-1).slot,expected:rows.length,
    attempted:rows.filter(r=>r.attempted).length,onTime:rows.filter(r=>r.onTime).length,
    validAuth:rows.filter(r=>r.auth==='VALID').length,invalidAuth:rows.filter(r=>r.auth==='INVALID').length,
    unknownAuth:rows.filter(r=>r.auth==='UNKNOWN').length,success:rows.filter(r=>r.auth==='VALID'&&r.success).length,
    retries:rows.reduce((n,r)=>n+(r.retries??0),0)}
}

// Only a new, valid reading can affect a trend. At the end of a missed window
// record a single gap instead of revisiting a previously valid reading as stale.
export function taskEvidence(state,signals,now) {
  const window=jointRound(now)
  const seen=state.observations??={}
  const key=roundKey(now), final=window && Math.floor((now%HOUR)/MIN)===25
  const result=[]
  for (const signal of signals) {
    const id=signal.platform+'.'+signal.key
    const previous=seen[id]
    const checking=state.tasks?.some(t=>t.key===signal.key && t.platform===signal.platform &&
      (['RECHECK','WAITING_DATA'].includes(t.status) || t.lastCheckAt && now-Date.parse(t.lastCheckAt)<15*MIN && t.status!=='RECOVERED'))
    if(!window && !checking && signal.kind!=='AUTH') continue
    if(signal.status==='UNKNOWN') {
      if((!final || previous?.key===key) && !checking) continue
      if(previous?.status==='UNKNOWN' && previous.key===key) continue
    } else if(previous?.status!=='UNKNOWN' && Date.parse(previous?.at)>=Date.parse(signal.observedAt)) continue
    seen[id]={key,at:signal.observedAt,status:signal.status}
    result.push(signal)
  }
  return result
}

export function createOperations({
  root, hotels, snapshots, scopes, roomConfig=()=>({}), audit=()=>null, request, clock=Date.now,
  authorize=()=>false, sendPrivate, deliverExtra, refreshPms, deliveryEnabled=false, scheduled=false, aiEnabled=false,
  canBroadcast=()=>false, log=()=>{},
}) {
  const db=storage(root), active=new Map(), last=new Map(), busy=new Set()
  const find=id=>hotels().find(h=>h.hotelId===id)??invalid('FORBIDDEN')
  const current=h=>hotels().some(r=>r.hotelId===h.hotelId && r.tenantId===h.tenantId && r.pmsChangedAt===h.pmsChangedAt)
  const rule=h=>{
    const cfg=db.config(),c=effective(cfg,h.hotelId)
    if(h.pmsChangedAt && !cfg.changes[h.hotelId]?.some(x=>x.values.roomConfig && Date.parse(x.at)>=Date.parse(h.pmsChangedAt)))
      c.roomConfig=defaults.roomConfig
    return c
  }
  const eligible=(h,c)=>scopes(h).filter(s=>s.hotelId===h.hotelId && s.tenantId===h.tenantId &&
    ['CTRIP','MEITUAN'].includes(s.platformCode) && !c.disabledPlatforms.includes(s.platformCode))
  async function read(h,c,now) {
    return Promise.all(eligible(h,c).map(async scope=>{
      const {platformCode}=scope
      const get=(action,businessDate)=>request({...scope,actorId:CLOUD_SOURCE_ACTOR_ID,action,
        ...(businessDate?{businessDate}:{})},{timeoutMs:3500}).catch(()=>null)
      const [view,history,yesterday]=await Promise.all([get('status'),get('metric-history',day(now)),
        platformCode==='CTRIP'?get('metric-history',day(now-DAY)):null])
      if(view?.platformCode!==platformCode || !view.binding) return {platformCode,view,status:history?.status}
      const select=(r,date,k)=>r?.platformCode===platformCode && r.businessDate===date
        ?r[k]?.filter(x=>Date.parse(x.collectedAt)<=now).sort((a,b)=>a.collectedAt.localeCompare(b.collectedAt)).at(-1):null
      return {platformCode,scope:scopeToken(platformCode,view.binding,c.circles[platformCode]),view,status:history?.status,
        live:select(history,day(now),'live'),daily:select(yesterday,day(now-DAY),'daily')}
    }))
  }
  function assemble(h,now,sources,save=false) {
    const {hotelId,hotelCode,hotelName}=h,c=rule(h),cfg=db.config()
    const state=db.get(h), enabled=c.enabled
    const raw=snapshots(h,now)
    const channels=enabled?sources.map(x=>channelView({...x,config:c,now,archive:state.channels?.[x.platformCode]??[]})):[]
    for(const platformCode of c.disabledPlatforms) channels.push(channelView({platformCode,config:c,now}))
    for (const ch of channels) {
      const view=sources.find(s=>s.platformCode===ch.platformCode)?.view
      if (save) {
        const enrolled=state.enrolled??={}
        if (ch.status==='DISABLED'||view?.jointMetricsEnabled===false) delete enrolled[ch.platformCode]
        else if (view?.jointMetricsEnabled) enrolled[ch.platformCode]??=now
      }
      ch.quality=recentQuality(state,ch.platformCode,now)
    }
    const auditRow=audit(h,now)
    if(save && auditRow) recordAudit(state,auditRow,auditRow.at,c)
    const revenue=revenueView({hotel:h,snapshots:raw,state,config:c,channels,now,save})
    const orderNotes=nativeOrderNotes({hotel:h,snapshots:raw,views:sources.map(x=>x.view).filter(Boolean),now})
    revenue.orders.notes=orderNotes
    revenue.review.push(...orderNotes)
    const archive=save?state:{channels:{...state.channels}}
    const traffic=channels.flatMap(ch=>observeChannel(save?archive:{channels:{[ch.platformCode]:[...(archive.channels[ch.platformCode]??[])]}},ch,c,now))
    const sourceHealth=channels.filter(ch=>ch.status!=='DISABLED').map(ch=>healthSignal(ch,sources.find(x=>x.platformCode===ch.platformCode)?.view,now))
    let rooms={dates:[],alerts:[],signals:[],suggestions:[],summary:'房型巡检未启用',observedAt:null}
    if(enabled && c.inventory) {
      const rs=save?(state.rooms??={}):structuredClone(state.rooms??{})
      try {
        rooms=analyzeRooms({hotel:h,snapshots:raw,roomConfig:roomConfig(h),entries:state.entries??[],now,state:rs,
          views:sources.map(x=>x.view).filter(Boolean),scopes:eligible(h,c),config:{...c.roomConfig,holidays:unique([...c.holidays,...c.roomConfig.holidays])}})
      } catch { rooms.summary='房型核对失败，等待复查。';log('ROOMS_UNAVAILABLE',hotelId) }
      if(save) {
        try { db.capture(h,now,rooms) } catch { log('INVENTORY_ARCHIVE_FAILED',hotelId);rooms.summary+=' 房态留档失败。' }
      }
    }
    const signals=[...rooms.signals,...sourceHealth,...traffic]
    const actionable = save?[...rooms.signals,...taskEvidence(state,[...sourceHealth,...traffic],now)]:[]
    const results=save?runTasks(state,{hotelId,hotelCode,hotelName,now,config:c,signals:actionable}):
      {tasks:state.tasks??[],notifications:[],rechecks:[]}
    const history=[...(cfg.changes[hotelId]??[]),...(state.entries??[])].map(x=>({at:x.at,action:x.action??x.type,
      summary:x.summary??({price:'登记可比价格',cost:'登记渠道成本',promotion:'核对活动、限制与推广归因',audit:'核准营业日 '+x.date,scenario:'测算 '+x.label})[x.type]}))
      .sort((a,b)=>b.at.localeCompare(a.at)).slice(0,50)
    const store={hotelId,hotelCode,hotelName,region:c.region,config:c,overrides:cfg.stores[hotelId]??{},channels,rooms,
      ...results,...revenue,signals,history,days:state.days??[],audits:state.audits??[],forecasts:state.forecasts??[]}
    store.inspection={key:roundKey(now),channels:channels.flatMap(ch=>{
      const row=state.channels?.[ch.platformCode]?.find(x=>x.key===roundKey(now)&&ch.scope&&x.scope===ch.scope&&x.status==='FRESH')
      return row?[{platformCode:ch.platformCode,metrics:row.metrics.filter(m=>!c.disabledMetrics.includes(m.id))}]:[]
    })}
    store.advice=advise(store,now,state.adviceKey===roundKey(now)?state.preferred:[])
    store.brief=storeBrief(store,now)
    if (save) {
      const date=day(now)
      const days=state.days??=[]
      let point=days.find(x=>x.date===date)
      if(!point) {point={date,channels:[]};days.push(point)}
      if(store.pms.businessDate===date) {
        point.target=store.pms.target
        if(store.pms.forecast!=null) point.forecast=store.pms.forecast
      }
      point.costs=store.costs
      if(c.inventory) point.hotCount=unique(store.tasks.filter(x=>x.kind==='CLOSED'&&x.level==='P1'&&day(Date.parse(x.createdAt))===date).map(x=>x.roomType)).length
      if(jointRound(now)) {
        const slot=roundKey(now)
        const rounds=state.rounds??={}
        for(const ch of channels.filter(x=>x.status!=='DISABLED')) {
          const a=sources.find(s=>s.platformCode===ch.platformCode)?.view?.lastMetricAttempt
          const attempted=a?.slotKey===slot
          const id=slot+ch.platformCode
          if(!attempted && rounds[id]?.attempted) continue
          const auth=!attempted?'UNKNOWN':/LOGIN|AUTH|SESSION_EXPIRED/.test(a.errorCode??'')?'INVALID':
            ['SUCCESS','PARTIAL'].includes(a.status)||a.coverage?.success>0?'VALID':'UNKNOWN'
          rounds[slot+ch.platformCode]={platform:ch.platformCode,slot,attempted,onTime:attempted && !!a.onTime,
            auth,success:attempted && a.status==='SUCCESS' && a.coverage?.success>0 && a.coverage.success===a.coverage.expected,
            retries:attempted?Math.max(0,(a.attempt??1)-1):0}
          if(ch.status==='FRESH') {
            point.channels=point.channels.filter(x=>x.platformCode!==ch.platformCode)
            point.channels.push({platformCode:ch.platformCode,metrics:ch.metrics.map(({id,gap,deterioration})=>({id,gap,deterioration}))})
          }
        }
      }
    }
    return store
  }
  async function view(allowed,admin) {
    const now=clock(),cfg=db.config()
    const stores=await Promise.all(hotels().filter(allowed).map(async h=>{
      const c=rule(h)
      const recent=active.get(h.hotelId)
      const sources=!c.enabled?[]:recent && recent.rev===cfg.revision && now-recent.at<MIN?recent.sources:await read(h,c,now)
      if (!current(h)||!allowed(h)||cfg!==db.config()) invalid('CONFLICT')
      return assemble(h,now,sources)
    }))
    const group=buildGroup(stores,now)
    return {date:day(now),now:iso(now),admin,revision:cfg.revision,deliveryEnabled,
      stores:stores.map(x=>publicStore(x,admin)),group,defaults:admin?groupDefaults(cfg):defaults,regions:admin?cfg.regions:{}}
  }
  function act({hotelId,actorId,admin,taskId,action,note}) {
    const h=find(hotelId),now=clock(),state=db.get(h)
    if(!rule(h).enabled) invalid('FORBIDDEN')
    const result=actOnTask(state,{hotelId,actorId,now,admin,taskId,action,note})
    db.save(h,state,now)
    last.delete(hotelId)
    return result
  }
  function update(body,{allowed,actorId,admin}) {
    if(!actorId || !body || typeof body!=='object') invalid()
    const now=clock()
    if(body.action==='configure') {
      if(!admin || hotels().some(h=>!allowed(h))) invalid('FORBIDDEN')
      const cfg=structuredClone(db.config())
      configure(cfg,body,hotels(),hash(actorId),now)
      db.saveConfig(cfg)
      last.clear();active.clear()
      return
    }
    const h=find(body.hotelId)
    if(!allowed(h)) invalid('FORBIDDEN')
    if(body.action==='task') return act({hotelId:h.hotelId,actorId,admin,action:body.command,note:body.note,taskId:body.taskId})
    if(body.action!=='record') invalid()
    const c=rule(h),state=db.get(h),entry=entryFor(body.entry,c,now,admin)
    const entries=state.entries??=[]
    if(entry.type==='audit') recordAudit(state,entry,iso(now),c)
    if(entry.type==='scenario') {
      const {pms}=revenueView({hotel:h,snapshots:snapshots(h,now),state,config:c,channels:[],now})
      if(pms.available==null || entry.nights>pms.available) invalid()
    }
    entries.push({...entry,at:iso(now),actor:hash(actorId)})
    db.save(h,state,now)
    last.delete(h.hotelId)
  }
  function mobile(frame) {
    const body=frame?.body, user=body?.from?.userid
    const allowed=(uid,id)=>authorize(uid,id) && rule(find(id)).enabled
    const command=/^(门店诊断|今日异常|未来压力|收益机会)\s*(\d{3,12})?$/.exec(body?.text?.content?.trim())
    if(command && body?.chattype==='single' && !body.chatid && body.msgid && user) {
      const candidates=hotels().filter(h=>allowed(user,h.hotelId) && (!command[2]||h.hotelCode===command[2]))
      if(candidates.length!==1) return '请指定一家具备查询权限的门店。'
      const h=candidates[0],now=clock(),r=active.get(h.hotelId)
      const s=assemble(h,now,r && r.rev===db.config().revision && now-r.at<=HOUR?r.sources:[])
      const lines=command[1]==='今日异常'?s.signals.filter(x=>x.status==='RISK').map(x=>x.title+' · '+x.evidence):
        command[1]==='未来压力'?[s.rooms.summary]:command[1]==='收益机会'?s.advice:s.brief.split('\n')
      return [h.hotelCode+' '+command[1],...lines.slice(0,12),'未核验的指标不参与预警。'].join('\n')
    }
    return handleTaskMessage({frame,hotels:hotels(),authorized:allowed,getTasks:id=>db.get(find(id)).tasks??[],act,now:clock()})
  }
  function joint(h,snapshot,now) {
    const c=rule(h)
    if(!deliveryEnabled || !c.enabled || !c.briefs || !current(h)) return null
    const observed=Date.parse(snapshot?.observedAt)
    if(!Number.isFinite(observed) || !jointHours.includes(time(observed))) return null
    // A delayed hourly candidate must still respect the original slot's opt-out.
    if(!briefWindow(observed,c) || (quiet(time(now),c) && !briefWindow(now,c))) return {silent:true}
    if(!jointRound(now) || roundKey(observed)!==roundKey(now)) return null
    const state=db.get(h), cached=active.get(h.hotelId)
    const store=assemble(h,now,cached && now-cached.at<=HOUR && cached.rev===db.config().revision?cached.sources:[])
    if (store.pms.observedAt!==snapshot.observedAt || snapshot.businessDate!==day(now)) return null
    const plan=deliveryPlan(state,store,now)
    if(!plan || plan.extra) return null
    return {payloads:payloads(plan.text),commit:()=>{
      const sent=state.sent??={}
      sent[plan.id]={fields:plan.fields,confirmed:true,extra:false,at:iso(now)}
      db.save(h,state,now)
    }}
  }
  async function privateDelivery(h,recipient,text,check) {
    if(!deliveryEnabled || !sendPrivate || !current(h) || !authorize(recipient,h.hotelId) || !check()) return
    for(const p of payloads(text)) {
      if(!current(h) || !authorize(recipient,h.hotelId) || !check()) break
      try {await sendPrivate(recipient,p.text.content)} catch {log('PRIVATE_DELIVERY_UNCONFIRMED',h.hotelId);break}
    }
  }
  async function cycle(h) {
    const id=h.hotelId, cfg=db.config(), state=db.get(h), c=rule(h)
    const now=clock(),previous=last.get(id)
    if(!c.enabled || busy.has(id) || (previous!=null && now-previous<MIN && Math.floor(now/MIN)===Math.floor(previous/MIN))) return
    busy.add(id)
    const valid=()=>current(h)&&cfg===db.config()&&state===db.get(h)
    try {
      last.set(id,now)
      const sources=await read(h,c,now)
      if(!valid()) return
      active.set(id,{rev:cfg.revision,at:now,sources})
      const store=assemble(h,now,sources,true)
      db.save(h,state,now)
      if(aiEnabled && jointRound(now) && state.adviceKey!==roundKey(now)) {
        state.adviceKey=roundKey(now)
        state.preferred=await prioritize(store,now)
        if(!valid()) return
        db.save(h,state,now)
      }
      const plan=deliveryEnabled && canBroadcast(h,now) && deliverExtra ? deliveryPlan(state,store,now):null
      if(plan?.extra && valid()) {
        state.sent[plan.id].extra=true
        db.save(h,state,now)
        try { await deliverExtra(h,store.pms,plan.id,payloads(plan.text)) } catch { log('SUPPLEMENT_UNCONFIRMED',id) }
      }
      if(!valid()) return
      for(const n of store.notifications) {
        (state.notices??=[]).push({id:n.id,at:iso(now),stage:n.stage,taskId:n.taskId,recipients:n.recipients.length})
        db.save(h,state,now)
        for(const user of n.recipients) await privateDelivery(h,user,n.text,()=>valid() && c.alerts)
      }
      if(!valid()) return
      if(scheduled && c.inventory) {
        const inventory=structuredClone(state.rooms??{})
        for(const task of store.rechecks) if(inventory.checks?.[task.key]) inventory.checks[task.key].nextAt=iso(now)
        const changes=await refreshRoomInventory({hotel:h,scopes:eligible(h,c),state:inventory,now,
          config:{...c.roomConfig,holidays:unique([...c.roomConfig.holidays,...c.holidays])},request,refreshPms})
        if(valid() && changes.length) {
          state.rooms=inventory
          last.delete(id)
          db.save(h,state,clock())
        }
      }
      if(scheduled && valid()) {
        const retry=state.recheckRetry??={}
        const due=store.rechecks.filter(x=>!['CLOSED','ALL_CLOSED','OVERSOLD','INVENTORY','QUOTA'].includes(x.kind)).map(x=>x.platform)
        for(const platformCode of unique([...due,...Object.keys(retry).filter(k=>retry[k]<=now)])) {
          const scope=eligible(h,c).find(s=>s.platformCode===platformCode)
          const second=retry[platformCode]!=null
          delete retry[platformCode]
          if(!scope || !valid() || !store.tasks.some(t=>t.platform===platformCode && t.status!=='RECOVERED')) continue
          let response
          try { response=await request({...scope,actorId:CLOUD_SOURCE_ACTOR_ID,action:'metric-recheck'},{timeoutMs:145000}) }
          catch { log('RECHECK_UNAVAILABLE',id) }
          if(!valid()) return
          if(!second && (!response || ['BUSY','COOLDOWN'].includes(response.status))) retry[platformCode]=clock()+10*MIN
          db.save(h,state,clock())
        }
      }
    } finally { busy.delete(id) }
  }
  async function digests(now) {
    const slots=groupSlots(now)
    if(!slots.length || !deliveryEnabled) return
    const cfg=db.config()
    const viewers=new Map()
    for(const h of hotels()) {
      const c=rule(h)
      if (!c.enabled || !c.briefs || quiet(time(now),c)) continue
      for(const user of [...roster(c.owners.group),...roster(c.owners.area)]) {
        if(!authorize(user,h.hotelId)) continue
        const k=hash(JSON.stringify([h.tenantId,user]))
        if(!viewers.has(k)) viewers.set(k,{user,group:[]})
        viewers.get(k).group.push(h)
      }
    }
    for (const [key,{user,group}] of viewers) for (const slot of slots) {
      if(cfg!==db.config()) return
      const id=day(now)+'.'+slot+'.'+key
      if(group.some(h=>db.get(h).digests?.[id])) continue
      const stores=group.map(h=>assemble(h,now,active.get(h.hotelId)?.sources??[]))
      const message=buildGroup(stores,now).briefs[slot]
      if(!message) continue
      for(const h of group) {
        const state=db.get(h)
        ;(state.digests??={})[id]=iso(now)
        db.save(h,state,now)
      }
      await privateDelivery(group[0],user,message,()=>cfg===db.config()&&group.every(h=>current(h)&&authorize(user,h.hotelId)))
    }
  }
  async function tick() {
    if(!scheduled) return
    await Promise.allSettled(hotels().map(h=>cycle(h).catch(()=>log('ANALYSIS_UNAVAILABLE',h.hotelId))))
    await digests(clock())
  }
  return {view,update,mobile,joint,tick,rule}
}
