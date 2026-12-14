import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { gunzipSync } from 'node:zlib'
import { storage } from '../../../tools/uat/operations/storage.mjs'
import { join } from 'node:path'
import { createOperations,taskEvidence,recentQuality } from '../../../tools/uat/operations/service.mjs'
import { defaults } from '../../../tools/uat/operations/settings.mjs'
import { channelView,channelSignals,observeChannel,roundKey } from '../../../tools/uat/operations/competition.mjs'
import { payloads,advise,deliveryPlan,groupSlots,prioritize } from '../../../tools/uat/operations/reports.mjs'
import { orderActivity,revenueView,recordAudit,targetsFor } from '../../../tools/uat/operations/revenue.mjs'
import { MIN,DAY,HOUR,at,day,iso,jointHours } from '../../../tools/uat/operations/shared.mjs'
import { channelCoverage } from '../../../tools/uat/ota-channel-metrics.mjs'
import { fingerprintWeComWebhook,sendWeComGroupRobotMessage } from '../../../tools/uat/wecom/src/wecom-group-robot.mjs'

const config={...defaults,enabled:true,inventory:false,alerts:true,send23:true,briefs:true,forecast:true,
  targets:[{date:'2026-12-15',revenue:6000}]}
const all=()=>true
const hotel={hotelId:'H',hotelCode:'001',hotelName:'样本甲',tenantId:'T',pmsSystemCode:'LUOPAN_CLOUD'}
const now=at('2026-12-15',15)+6*MIN
const view=(ms=now,over={})=>({...hotel,sourceSystem:hotel.pmsSystemCode,businessDateBasis:'PMS_CONFIRMED',
  businessDate:day(ms),completeness:'COMPLETE',observedAt:iso(ms-5*MIN),
  overview:{stayDate:day(ms),roomCount:50,roomNights:36,availableRooms:14,roomFee:4680},...over})
const sums=({ex=1000,peer=1000,rank=4,total=20,count=200,rate=7,avg=6}={})=>[
  ['EXPOSURE_UV',ex,peer,rank,total],['BROWSE_UV',count,200],['PAY_ORDER_CNT_UV',rate,avg],['PAID_ORDER_COUNT',14,14]]
const live=(ms,values,age=15)=> {
  const metrics=values.map(([id,value,peer,rank=null,rankTotal=null])=>({id,value,peer,rank,rankTotal,
    period:'TODAY',businessDate:day(ms),collectedAt:iso(ms-MIN),sourceUpdatedAt:iso(ms-age*MIN),source:'MEITUAN_LIVE',
    unit:id==='PAY_ORDER_CNT_UV'?'PERCENT':id==='PAID_ORDER_COUNT'?'ORDERS':'PEOPLE'}))
  return {metrics,coverage:channelCoverage('MEITUAN',metrics),collectedAt:iso(ms-MIN)}
}
const channel=(ms,archive=[],values=sums(),options={})=>channelView({platformCode:'MEITUAN',live:live(ms,values),
  config,scope:'stable',archive,now:ms,...options})
const past=channel(now-7*DAY)
test('missing local exposure stays unknown and falling payment counts alone cannot trigger traffic advice',()=>{
  assert.equal(channel(now,[past],sums({ex:null})).metrics[0].gap,null)
  const store={signals:[],pms:{available:6,businessDate:day(now),observedAt:iso(now)},orders:{},channels:[
    {platformCode:'MEITUAN',status:'FRESH',metrics:[{id:'PAY_ORDER_CNT_UV',freshness:'FRESH',peerGap:2},
      {id:'PAID_ORDER_COUNT',freshness:'FRESH',gap:-25,index:105}]}]}
  assert.doesNotMatch(advise(store,now,[]).join(''),/流量仍高|增加曝光/)
  store.channels[0].metrics[1].id='BROWSE_UV'
  assert.match(advise(store,now,[]).join(''),/增加曝光/)
  store.pms.observedAt=iso(now-2*HOUR)
  assert.doesNotMatch(advise(store,now,[]).join(''),/增加曝光/)
})
test('growth gap follows peer demand, including negative demand; conversion gap and rank drops are separate',()=>{
  const high=channel(now,[past],sums({ex:1100,peer:1400,rank:10,rate:5,avg:8}))
  const [traffic,,rate]=high.metrics
  assert.deepEqual([traffic.growth,traffic.peerGrowth,traffic.gap,traffic.positionDrop],[10,40,-30,30])
  assert.equal(rate.deterioration,4)
  assert.equal(traffic.position,'关注')
  const signals=channelSignals(high,null,config,now)
  assert.ok(signals.find(x=>x.kind==='TRAFFIC'&&x.level==='P1'))
  assert.equal(signals.find(x=>x.kind==='CONVERSION').level,'P3')
  const low=channel(now,[past],sums({ex:800,peer:600}))
  assert.equal(low.metrics[0].gap,20)
  assert.equal(channelSignals(low,null,config,now)[0].status,'OK')
  assert.equal(channel(now,[past],sums({ex:600,peer:900})).metrics[0].gap,-30)
  assert.equal(channel(now,[past],sums({ex:1280,peer:1150})).metrics[0].gap,13)
})
test('missing ranks, circle changes, stale clocks, insufficient samples and small baselines suspend alerts',()=>{
  const changed=channel(now,[past],sums({total:21,ex:500}))
  assert.equal(changed.metrics[0].gap,null)
  assert.equal(changed.metrics[0].positionDrop,null)
  assert.equal(channel(now,[past],sums(),{scope:'changed'}).metrics[0].gap,null)
  assert.equal(channel(now,[past],sums({total:null})).metrics[0].positionDrop,null)
  assert.equal(channel(now,[past],sums({count:99,rate:2})).metrics[2].deterioration,null)
  const tiny=channel(now-7*DAY,[],sums({ex:0}))
  assert.equal(channel(now,[tiny]).metrics[0].gap,null)
  for(const age of [31,61]) {
    const c=channel(now,[past],sums(),{live:live(now,sums(),age)})
    assert.equal(c.status,age===31?'DELAYED':'STALE')
    assert.equal(c.metrics[0].growth,null)
  }
  const undated=live(now,sums())
  for(const m of undated.metrics) m.sourceUpdatedAt=null
  assert.equal(channel(now,[past],sums(),{live:undated}).status,'COLLECTION_TIME_ONLY')
  assert.equal(channel(now,[channel(now-7*DAY-16*MIN)]).metrics[0].gap,null)
  assert.equal(channel(now,[channel(now-7*DAY-15*MIN)]).metrics[0].gap,0)
})
test('P2 needs two adjacent fresh slots; hourly checks and repeated stale results do not reset good observations',()=>{
  const state={},before=now-2*HOUR
  const first=channel(before,[channel(before-7*DAY)],sums({ex:700,peer:950}))
  const second=channel(now,[past],sums({ex:700,peer:950}))
  assert.equal(observeChannel(state,first,config,before)[0].level,'P3')
  const signal=observeChannel(state,second,config,now)[0]
  assert.equal(signal.level,'P2')
  assert.equal(taskEvidence(state,[signal],now).length,1)
  assert.deepEqual(taskEvidence(state,[signal],now+MIN),[])
  assert.deepEqual(taskEvidence(state,[{...signal,status:'UNKNOWN'}],now+19*MIN),[])
  assert.equal(observeChannel(state,second,config,now+2*HOUR)[0].level,'P3')
  assert.equal(observeChannel({},second,config,now)[0].level,'P3')
})
test('same-time average requires five days and increments stay within the business day',()=>{
  const days=Array.from({length:5},(_,i)=>channel(now-(i+1)*DAY))
  assert.equal(channel(now,days).metrics[0].average7,1000)
  assert.equal(channel(now,days.slice(1)).metrics[0].average7,null)
  assert.equal(channel(now,[channel(now-2*HOUR)],sums({ex:1090})).metrics[0].change,90)
})
test('action review compares equal periods against the same circle, excludes missing visitor counts and marks concurrent changes',()=>{
  const steps=[-2,0,2].map(h=>now+h*HOUR)
  const snapshots=steps.map((ms,i)=>view(ms,{overview:{roomFee:[1000,1200,1500][i]}}))
  const rows=steps.map((ms,i)=>({key:roundKey(ms),scope:'same',status:'FRESH',metrics:[{id:'BROWSE_UV',
    sourceUpdatedAt:iso(ms),freshness:'FRESH',value:[100,160,195][i],peer:[120,170,220][i]}]}))
  const state={entries:[{type:'action',at:iso(now),platform:'MEITUAN',summary:'调整套餐'}],channels:{MEITUAN:rows}}
  const review=()=>revenueView({hotel,snapshots,state,config,now:steps[2],
    channels:[{platformCode:'MEITUAN',scope:'same',metrics:[]}]}).review.join('\n')
  assert.match(review(),/变化 200 \/ 300 元，仅作相关性观察/)
  assert.match(review(),/访客净变化 60 \/ 35，同期同行 50 \/ 50/)
  state.entries.push({type:'action',at:iso(now+MIN),platform:'PMS',summary:'调整控房'})
  assert.match(review(),/多项调整，不作单项归因/)
  rows[0].scope='different'
  assert.doesNotMatch(review(),/访客净变化/)
  rows[0].scope='same'
  rows[0].metrics[0].value=null
  assert.doesNotMatch(review(),/访客净变化/)
})
test('hourly archive only keeps prices for open products and prunes at 365 dates',t=>{
  const root=mkdtempSync(join(tmpdir(),'ops-inventory-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const db=storage(root)
  const save=ms=>db.capture(hotel,ms,{observedAt:iso(ms),dates:[{date:day(ms),rooms:[{code:'R',channels:[{
    platformCode:'MEITUAN',products:[{status:'OPEN',price:220,code:'A',name:'private',observedAt:iso(ms)},
      {status:'CLOSED',price:198,code:'B'},{status:'OPEN',price:null,code:'C'}]}]}]}]})
  save(now)
  save(now+364*DAY)
  const dir=join(root,readdirSync(root)[0])
  assert.equal(readdirSync(dir).length,2)
  save(now+365*DAY)
  assert.equal(readdirSync(dir).length,2)
  assert.equal(readdirSync(dir).some(s=>s.startsWith(day(now))),false)
  const json=gunzipSync(readFileSync(join(dir,readdirSync(dir)[0]))).toString()
  assert.doesNotMatch(json,/private|"price":198/)
  assert.deepEqual(JSON.parse(json).dates[0].rooms[0].channels[0].prices.map(p=>p.price),[220])
})
test('night audit evidence, scenario assumptions, channel costs and target pressure use different denominators',()=>{
  const samples=[1,2,3].map(i=>view(now-i*7*DAY))
  const state={entries:[{type:'scenario',label:'稳价',nights:8,price:140,fee:60,at:iso(now)},
    {type:'cost',platform:'CTRIP',spend:100,revenue:1000,refund:60,fee:100,subsidy:30,at:iso(now),attributedRevenue:500}]}
  const calc=()=>revenueView({hotel,snapshots:[...samples,view(now),view(now,{hotelId:'another'})],
    state,config,now,channels:[],save:true})
  assert.equal(calc().pms.forecast,null)
  for(const s of samples) recordAudit(state,{date:s.businessDate,rooms:50,revenue:5800,sold:44},iso(now),config)
  const {pms,scenarios,costs}=calc()
  assert.deepEqual([pms.revenue,pms.gap,pms.requiredAdr,pms.selloutAdr,pms.forecast,pms.forecastOcc,pms.forecastRevpar,
    pms.forecastGap,pms.forecastAdr],[4680,1320,165,94.29,5800,88,116,200,131.82])
  assert.equal(scenarios[0].net,1060)
  assert.equal(costs[0].net,710)
  assert.equal(costs[0].roas,5)
  recordAudit(state,{date:pms.businessDate,revenue:5700,sold:44,rooms:50},iso(now+DAY),config)
  assert.equal(state.forecasts[0].error,100)
  recordAudit(state,{date:pms.businessDate,revenue:5800,sold:44,rooms:50},iso(now+DAY+MIN),config)
  assert.equal(state.forecasts[0].error,0)
  assert.equal(state.auditRevisions.length,1)
  assert.equal(targetsFor('2028-02-01',{targets:[{date:'2028-02',revenue:2900}]}).revenue,100)
})
test('PMS scope and business boundary reject mixed sources, unknown sold, zero denominator and wrong stay date',()=>{
  const bad=[{tenantId:'another'},{sourceSystem:'OTHER'},{forecastVerificationOnly:true},
    {businessDateBasis:'CALENDAR_FALLBACK'},{overview:{stayDate:'2026-12-16',roomFee:300}}]
  const compute=snapshots=>revenueView({hotel,snapshots,state:{},channels:[],config,now}).pms
  assert.equal(compute(bad.map(x=>view(now,x))).revenue,null)
  const partial=compute([view(now,{overview:{roomCount:0,occupiedRooms:13,roomFee:700}})])
  assert.deepEqual([partial.sold,partial.occ,partial.adr,partial.revpar],[null,null,null,null])
  const beforeMidnight=view(at(day(now)))
  assert.equal(compute([beforeMidnight]).revenue,null)
})
test('two-hour changes use individual order windows, including cancellations and future stays; gaps never become zero',()=>{
  const row=(delta,orders)=>view(now-delta*HOUR,{sourceSystem:'MEITUAN_BIEYANGHONG',orders})
  const a={key:'a',status:'ACTIVE',channel:'MEITUAN',roomNights:2}
  const b={key:'b',status:'ACTIVE',channel:'CTRIP',roomNights:3}
  const rows=[row(2,[a]),row(1,[a,b]),row(0,[{...a,status:'CANCELLED'},b])]
  const report=orderActivity(rows,now)
  assert.deepEqual([report.added,report.cancelled,report.net],[3,2,1])
  assert.equal(orderActivity([row(2,[a]),row(0,[])],now).net,null)
  assert.equal(orderActivity([row(2,[a]),row(0,[a,a])],now).net,null)
})
test('eight rounds, one supplementary delivery, 23:00 exception, unchanged data and quiet hours',()=>{
  for(const h of jointHours) {
    const ms=at(day(now),h)+6*MIN
    const s={pms:{observedAt:iso(ms-MIN),businessDate:day(ms)},config,channels:[channel(ms)],brief:'联合简报',hotelName:'A'}
    assert.equal(deliveryPlan({},s,ms).extra,false)
    assert.equal(deliveryPlan({},s,ms-2*MIN),null)
    assert.equal(deliveryPlan({},s,ms+20*MIN),null)
    const earlier={sent:{[roundKey(ms)]:{fields:[],confirmed:true}}}
    const extra=deliveryPlan(earlier,s,ms)
    assert.equal(extra.extra,true)
    assert.equal(deliveryPlan({sent:{[extra.id]:{...extra,confirmed:true}}},s,ms),null)
    assert.equal(deliveryPlan({}, {...s,config:{...config,quietStart:8,quietEnd:7,send23:false}},ms),null)
  }
  assert.deepEqual(groupSlots(at('2026-11-02',10)),['weekly','monthly'])
  assert.deepEqual(groupSlots(at('2026-12-15',15)+30*MIN),['noon'])
  const parts=payloads(Array(60).fill('测试内容和经营统计 1234').join('\n'))
  assert.ok(parts.length>1 && parts.every(p=>Buffer.byteLength(p.text.content)<1900 && !p.text.mentioned_list.length))
})
test('only grounded actions survive AI failure or unrecognized output',async()=>{
  const s={signals:[{key:'C',status:'RISK',level:'P1',urgent:true,title:'超售',action:'查房',kind:'OVERSOLD',platform:'PMS'}],
    channels:[channel(now)],pms:{},orders:{cancelled:1,net:-1}}
  for(const request of [async()=>{throw new Error('offline')},async()=>({order:['unverified']})]) {
    const out=await prioritize(s,now,request,{ready:true})
    assert.deepEqual(out,[])
    assert.match(advise(s,now,out)[0],/超售/)
  }
})

function sample(t,{send=false,stores=[hotel],root,auth=()=>true}={}) {
  const f={now,requests:[],private:[],extra:[],values:sums(),broken:false}
  const dir=root??mkdtempSync(join(tmpdir(),'ops-test-'))
  if(!root) t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const api=createOperations({root:dir,hotels:()=>stores,
    snapshots:h=>[view(f.now,{hotelId:h.hotelId,hotelCode:h.hotelCode})],
    scopes:h=>[{hotelId:h.hotelId,tenantId:h.tenantId,platformCode:'MEITUAN'}],
    clock:()=>f.now,authorize:auth,scheduled:true,deliveryEnabled:send,
    request:async input=>{
      f.requests.push(input.action)
      if(input.action==='metric-recheck') return {status:'COOLDOWN'}
      if(input.action==='status') return {platformCode:'MEITUAN',binding:{poiId:'p',partnerId:'k'},lastMetricAttempt:{
        attemptedAt:iso(f.now-20*MIN),finishedAt:iso(f.now-16*MIN),attempt:1,onTime:true,slotKey:roundKey(f.now),status:'SUCCESS'}}
      if(f.broken) throw new Error('synthetic outage')
      const ms=f.observed??f.now
      return {platformCode:'MEITUAN',businessDate:day(ms),live:[live(ms,f.values)],status:'AVAILABLE'}
    },
    canBroadcast:all,sendPrivate:async(user,text)=>f.private.push({user,text}),
    deliverExtra:async(h,p,slot,parts)=>f.extra.push({slot,parts})})
  const principal={allowed:all,admin:true,actorId:'staff'}
  const update=cmd=>api.update(cmd,principal)
  const patch=(changes,scope='group',revision=0,more={})=>update({action:'configure',scope,patch:changes,revision,...more})
  if(!root) patch({enabled:true,briefs:true,alerts:true,send23:true,owners:{ota:'worker',group:'chief'},targets:config.targets})
  return Object.assign(f,{dir,api,update,patch,read:async()=>(await api.view(all,true)).stores[0]})
}
test('23:00 opt-out survives delayed snapshots and catch-up without silencing regular PMS hours', t=>{
  const f=sample(t,{send:true})
  const late=at('2026-12-15',23)+6*MIN
  f.patch({send23:false},'group',1)
  for(const ms of [late,late+30*MIN,late+10*HOUR]) {
    assert.deepEqual(f.api.joint(hotel,view(late),ms),{silent:true})
  }
  assert.equal(f.api.joint(hotel,view(late-HOUR),late-HOUR),null)
  assert.equal(f.api.joint(hotel,view(late-2*HOUR),late+10*HOUR),null)
})
test('integrated market, one-case escalation, private handling, fresh evidence and two-round recovery',async t=>{
  const f=sample(t,{send:true})
  for(const offset of [-2,0,2,4]) { f.now=now-7*DAY+offset*HOUR;await f.api.tick() }
  f.values=sums({ex:750})
  f.now=now-2*HOUR
  await f.api.tick()
  assert.equal((await f.read()).tasks.length,0)
  f.now=now
  await f.api.tick()
  const store=await f.read()
  assert.equal(store.tasks.length,1)
  assert.equal(store.tasks[0].level,'P2')
  assert.equal(f.private.length,1)
  assert.match(store.brief,/增长差 -25/)
  const msg=content=>f.api.mobile({body:{from:{userid:'worker'},msgid:'1',chattype:'single',text:{content}}})
  assert.match(msg('接单 001-001'),/接单|接收/)
  assert.match(msg('已处理 001-001 已核对库存和推广'),/复查/)
  f.now+=MIN
  await f.api.tick()
  assert.equal(f.requests.filter(x=>x==='metric-recheck').length,1)
  f.now+=10*MIN
  await f.api.tick()
  assert.equal(f.requests.filter(x=>x==='metric-recheck').length,2)
  f.values=sums()
  f.now=now+2*HOUR
  await f.api.tick()
  assert.equal((await f.read()).tasks[0].status,'OBSERVING')
  f.observed=f.now
  f.now+=19*MIN
  await f.api.tick()
  assert.equal((await f.read()).tasks[0].status,'OBSERVING')
  f.observed=null
  f.now=now+4*HOUR
  await f.api.tick()
  assert.equal((await f.read()).tasks[0].status,'RECOVERED')
  assert.equal((await f.read()).tasks.length,1)
  const saved=sample(t,{root:f.dir})
  saved.now=f.now
  assert.equal((await saved.read()).tasks[0].status,'RECOVERED')
  assert.doesNotMatch(JSON.stringify((await saved.read()).tasks),/acceptedBy|extensionRequestedBy|identity|worker/)
})
test('every hourly, supplementary and continuation part passes the operational template guard with an offline transport',async t=>{
  const store={...hotel,hotelName:'样本酒店'.repeat(13)}
  const f=sample(t,{send:true,stores:[store]})
  f.broken=true
  await f.api.tick()
  const first=f.api.joint(store,view(f.now),f.now)
  first.commit()
  f.now+=MIN
  f.broken=false
  await f.api.tick()
  const extra=f.extra[0].parts
  assert.match(extra[0].text.content,/15点渠道补充/)
  const more=payloads(first.payloads[0].text.content+'\n'+'🔥多渠道库存'.repeat(350))
  assert.ok(more.length>2)
  const rawWebhook='https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=00000000-0000-0000-0000-000000000000'
  for(const payload of [...first.payloads,...extra,...more]) {
    assert.match(payload.text.content,/^001 样本酒店.*｜今日收益分析｜15点/)
    assert.ok(!payload.text.content.includes('\uFFFD'))
    assert.deepEqual(payload.text.mentioned_list,[])
    const result=await sendWeComGroupRobotMessage({rawWebhook,payload,deliveryType:'TODAY_REVENUE',
      expectedEndpointSha256:fingerprintWeComWebhook(rawWebhook),networkAuthorized:true,
      fetchImpl:async()=>new Response(JSON.stringify({errcode:0}))})
    assert.equal(result.deliveryStatus,'DELIVERED')
  }
})
test('same ledger for hourly joint delivery, at most one supplement and no robot when disabled',async t=>{
  const f=sample(t,{send:true})
  f.broken=true
  await f.api.tick()
  const j=f.api.joint(hotel,view(f.now),f.now)
  assert.match(j.payloads[0].text.content,/读取失败/)
  j.commit()
  f.broken=false
  f.now+=MIN
  await f.api.tick()
  assert.equal(f.extra.length,1)
  await f.api.tick()
  f.now+=MIN
  await f.api.tick()
  assert.equal(f.extra.length,1)
  f.now=now+24*MIN
  await f.api.tick()
  f.now+=MIN
  await f.api.tick()
  assert.equal(f.private.length,1)
  const stopped=sample(t)
  await stopped.api.tick()
  assert.equal(stopped.api.joint(hotel,view(),now),null)
  stopped.now+=24*MIN
  await stopped.api.tick()
  assert.equal(stopped.private.length,0)
})
test('group, region, store and reset; sensitive values are rejected and never persisted',async t=>{
  const f=sample(t)
  f.patch({region:'华南',quietStart:21},'store',1,{hotelId:'H'})
  f.patch({quietStart:20,quietEnd:8},'region',2,{region:'华南'})
  assert.equal((await f.read()).config.quietStart,21)
  assert.equal((await f.read()).config.quietEnd,8)
  f.patch({quietStart:null},'store',3,{hotelId:'H'})
  assert.equal((await f.read()).config.quietStart,20)
  assert.throws(()=>f.patch({alerts:false},'group',2),/CONFLICT/)
  assert.throws(()=>f.patch({thresholds:{rank:[20,10,30]}},'group',4),/INVALID/)
  const record=entry=>f.update({action:'record',hotelId:'H',entry})
  assert.throws(()=>record({type:'action',platform:'MEITUAN',summary:'Cookie: secret'}))
  assert.throws(()=>record({type:'audit',confirmed:true,date:day(now),sold:1,rooms:2,revenue:300}))
  assert.throws(()=>record({type:'scenario',label:'超额',nights:18,price:200,fee:80}))
  f.patch({competitors:[{name:'同档店',tier:'similar'}]},'store',4,{hotelId:'H'})
  record({type:'price',platform:'CTRIP',stayDate:day(now),roomType:'大床',price:100,ownPrice:130,conditions:'床型和退改不同',comparable:false,competitor:'同档店'})
  assert.match((await f.read()).review.join(''),/暂不比价/)
  assert.doesNotMatch(readdirSync(f.dir).map(file=>readFileSync(join(f.dir,file),'utf8')).join(''),/Cookie: secret|poiId|partnerId/)
})
test('14 days of eight scheduled snapshots provide 112 independent denominators, separate shops, no live sender',async t=>{
  const f=sample(t,{stores:[hotel,{...hotel,hotelId:'B',hotelCode:'002'}]})
  for(let i=0;i<14;i++) for(const h of jointHours) {
    f.now=at('2026-12-01',h)+i*DAY+6*MIN
    await f.api.tick()
  }
  const result=await f.api.view(h=>h.hotelId==='H',false)
  assert.equal(result.stores.length,1)
  assert.equal(result.stores[0].channels[0].metrics[0].gap,0)
  assert.deepEqual(result.stores[0].config.owners,{})
  assert.equal(result.group.covered,1)
  const files=readdirSync(f.dir).filter(file=>file!=='settings.json')
  assert.equal(files.length,2)
  for(const file of files) {
    const s=JSON.parse(readFileSync(join(f.dir,file),'utf8')).data
    assert.equal(s.channels.MEITUAN.length,112)
    assert.equal(Object.keys(s.rounds).length,112)
    assert.equal(s.days.length,14)
  }
  assert.deepEqual(f.private,[])
})

test('quality ledger uses every planned slot exactly once, including missing, failed and retried rounds',()=>{
  const start=at(day(now),8)
  const state={rounds:{},enrolled:{MEITUAN:start}}
  for(let i=0;i<7;i++) for(const h of jointHours) {
    const slot=roundKey(start+i*DAY+(h-8)*HOUR)
    if(i===3 && h===17) continue
    const invalid=i===1 && h===9
    state.rounds[slot+'MEITUAN']={slot,attempted:true,auth:invalid?'INVALID':'VALID',onTime:true,success:!invalid,retries:h===19?1:0}
  }
  const result=recentQuality(state,'MEITUAN',start+6*DAY+15*HOUR+27*MIN)
  assert.deepEqual([result.expected,result.attempted,result.success,result.validAuth,result.invalidAuth,result.unknownAuth,result.retries],
    [56,55,54,54,1,1,7])
  assert.equal(recentQuality(state,'CTRIP',now),null)
})

test('synthetic dual-authorized store keeps Ctrip yesterday separate and recomputes both sources independently',async()=>{
  const scopes=()=>['MEITUAN','CTRIP'].map(platformCode=>({platformCode,hotelId:'H',tenantId:'T'}))
  const request=async({platformCode,action,businessDate})=>{
    if(action==='status') return {platformCode,binding:platformCode==='MEITUAN'?{poiId:'a',partnerId:'b'}:{hotelId:'c'}}
    const result={platformCode,businessDate,live:[],daily:[],status:'AVAILABLE'}
    if(platformCode==='MEITUAN') return {...result,live:[live(now,sums())]}
    const current=businessDate===day(now)
    const metrics=current?[{id:'APP_VISITORS',value:230,rank:6,peer:178,unit:'PEOPLE'},
      {id:'APP_DETAIL_CONVERSION',value:3.91,rank:16,peer:4.67,unit:'PERCENT'}]:
      [{id:'APP_LIST_EXPOSURE',value:1366,peer:906,unit:'PEOPLE',rank:6}]
    const rows=metrics.map(m=>({...m,period:current?'TODAY':'YESTERDAY',businessDate,sourceUpdatedAt:iso(now-10*MIN),collectedAt:iso(now-MIN)}))
    result[current?'live':'daily'].push({collectedAt:iso(now-MIN),metrics:rows,coverage:channelCoverage(platformCode,rows,{yesterday:!current})})
    return result
  }
  const api=createOperations({hotels:()=>[hotel],clock:()=>now,scheduled:true,scopes,snapshots:()=>[view()],request})
  api.update({action:'configure',scope:'store',hotelId:'H',revision:0,patch:{enabled:true,briefs:true}},
    {admin:true,allowed:all,actorId:'admin'})
  await api.tick()
  const {stores:[s]}=await api.view(all,true)
  assert.equal(s.channels.length,2)
  assert.equal(s.channels[1].metrics.length,2)
  assert.equal(s.channels[1].daily[0].businessDate,day(now-DAY))
  assert.match(s.brief,/2026-12-14 APP 列表曝光 1366人 第6/)
  assert.match(s.brief,/APP 详情页转化率 3.91% 第16/)
  assert.ok(s.signals.every(x=>x.key!=='APP_LIST_EXPOSURE.value'))
  assert.ok(s.advice.length<=3)
  assert.equal(s.pms.sold,36)
})
