import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeRooms, refreshRoomInventory, validateRoomConfig } from '../../../tools/uat/operations/rooms.mjs'
import { cloudProfileId, cloudScopesForHotel, CLOUD_SOURCE_ACTOR_ID } from '../../../tools/uat/ota-cloud-browser-policy.mjs'
import { roomProductCode } from '../../../tools/labs/ota-browser/room-inventory.mjs'
import { DAY, MIN, day, iso } from '../../../tools/uat/operations/shared.mjs'
import { roomWeights } from '../../../tools/uat/operations/room-ranking.mjs'
import { parseLuopanForecastTable } from '../../../tools/uat/luopan-forecast-parser.mjs'
import { collectZhuzheCloudReports } from '../../../tools/uat/zhuzhe-cloud-cookie-collector.mjs'

const now = Date.parse('2026-12-15T12:00:00+08:00')
const today = day(now), tomorrow = day(now+DAY)
const hotel = { tenantId:'10000000-0000-4000-8000-000000000001', hotelId:'20000000-0000-4000-8000-000000000002',
  hotelCode:'002', hotelName:'合成酒店', availablePlatforms:['CTRIP','MEITUAN'], pmsSystemCode:'LUOPAN_CLOUD' }
const scopes = cloudScopesForHotel(hotel)
const [ctrip,meituan] = scopes
const basic = (available=2, code='A') => ({ physicalRoomTypeCode:code,displayName:code==='A'?'景观大床房 28㎡ 2人':'标准双床房',
  primaryAvailableRooms:available,physicalRoomCount:5,estimatedRoomNights:3 })
const pms = (time, available=2, patch={}) => ({
  tenantId:hotel.tenantId,hotelId:hotel.hotelId,sourceSystem:hotel.pmsSystemCode,businessDateBasis:'PMS_CONFIRMED',
  completeness:'COMPLETE',businessDate:day(time),observedAt:iso(time),physicalInventory:[basic(available)],
  overview:{roomCount:5,availableRooms:available,roomNights:3,adr:126},...patch,
})
const hash = (scope,id) => roomProductCode(cloudProfileId(scope),'125',id)
const mapping = (scope,id='1',patch={}) => ({roomCode:'A',platformCode:scope.platformCode,productCode:hash(scope,id),mode:'SHARED',...patch})
const config = { mappings:scopes.map(scope=>mapping(scope)) }
const raw = (scope, time, rows, dates=[today]) => ({ status:'COMPLETE',platformCode:scope.platformCode,profileId:cloudProfileId(scope),
  bindingKey:hash(scope,'binding'),observedAt:iso(time),covered:dates,
  products:rows.map(([id,status,available,extra={}])=>({ code:hash(scope,id),name:id==='2'?'景观大床房 双早':'景观大床房 28㎡ 2人',
    days:dates.map(date=>({date, status,available,updatedAt:iso(time),...extra})) })) })
function stage(state,scope,time,rows) {
  const payload = raw(scope,time,rows)
  state.inventory ??= {}
  state.inventory[scope.platformCode]={profileId:payload.profileId,bindingKey:payload.bindingKey,
    dates:{[today]:{ status:'COMPLETE', observedAt:iso(time), products:payload.products.map(p=>({
      code:p.code,name:p.name,observedAt:iso(time),...p.days[0] })) }}}
}
const review = (state, time, available=2, options={})=>analyzeRooms({hotel,scopes,now:time,state,
  snapshots:[pms(time,available)],config,...options})
const main = result=>result.dates[0].rooms[0]
const risks = r=>r.alerts.filter(s=>s.level!=='P3')

test('Bieyanghong calendar keeps the business night count separate from saleNum and occupied stock',()=>{
  const current={...hotel,pmsSystemCode:'MEITUAN_BIEYANGHONG'}
  const snapshot=pms(now,61,{sourceSystem:current.pmsSystemCode,
    overview:{roomCount:71,availableRooms:61,soldRooms:61,roomNights:11,adr:78.54}})
  const result=()=>review({},now,61,{hotel:current,snapshots:[snapshot]}).dates[0]
  assert.equal(result().sold,11)
  assert.equal(result().available,61)
  snapshot.overview.roomNights=null
  assert.equal(result().sold,null)
})

test('15 day calendar uses PMS per-day capacity and never manufactures sold or ADR from room balances',()=>{
  const snapshot=pms(now,2,{futureDaily:[
    {stayDate:tomorrow,availableRooms:1,roomCount:5},
    {stayDate:day(now+2*DAY),availableRooms:0,soldRooms:5,projectedOccupiedRooms:5,roomCount:5},
  ],roomInventoryByDate:[{...basic(1),estimatedRoomNights:null,stayDate:tomorrow}]})
  const result=review({},now,2,{snapshots:[snapshot]})
  assert.equal(result.dates.length,15)
  assert.deepEqual(result.dates.map(d=>d.intervalMinutes),[30,60,...Array(6).fill(120),...Array(7).fill(240)])
  assert.equal(result.dates[1].rooms[0].available,1)
  assert.equal(result.dates[1].sold,null)
  assert.equal(result.dates[1].adr,null)
  assert.equal(result.dates[2].available,0)
  assert.equal(result.dates[2].sold,null)
  assert.equal(result.dates[2].rooms[0].available,null)
  assert.equal(result.dates[14].rooms[0].channels[0].status,'NOT_COVERED')
  assert.equal(review({},now,2,{config:{holidays:[today]}}).dates[0].intervalMinutes,15)
  for(const patch of [{hotelId:'wrong'},{tenantId:'wrong'},{sourceSystem:'other'},{forecastVerificationOnly:true},
    {businessDateBasis:'CALENDAR'},{observedAt:iso(now+MIN)},{overview:{stayDate:tomorrow}}]) {
    assert.equal(review({},now,2,{snapshots:[{...snapshot,...patch}]}).dates[0].sold,null)
  }
  assert.equal(review({},now,2,{hotel:{...hotel,pmsChangedAt:iso(now+MIN)}}).dates[0].sold,null)
  assert.throws(()=>review({roomStore:'invalid'},now),/SCOPE/)
})

test('016 audited snapshot and separately scoped forecast keep independent day totals',()=>{
  const sample={...pms(now),source:'ZHUZHE_016_REALTIME',metrics:{estimatedRoomNights:'9',avgDailyRate:'108.14'},
    roomstate:{physicalRooms:41,sellableRooms:32},physicalInventory:[],futureSnapshot:{
      ...pms(now),futureRoomstate:{physicalRooms:41,rows:[{stayDate:tomorrow,bookedRooms:3,sellableRooms:35,adr:'117.88'}]} }}
  const result=review({},now,2,{snapshots:[sample]})
  assert.equal(result.dates[0].capacity,41)
  assert.equal(result.dates[1].sold,3)
  assert.equal(result.dates[1].adr,117.88)
  sample.futureSnapshot.hotelId='elsewhere'
  assert.equal(review({},now,2,{snapshots:[sample]}).dates[1].sold,null)
})

test('configuration limits manual controls and prevents ambiguous product assignments',()=>{
  assert.throws(()=>validateRoomConfig({mappings:[mapping(ctrip),mapping(ctrip,'1',{roomCode:'B'})]}))
  assert.throws(()=>validateRoomConfig({mappings:[mapping(ctrip,'1',{mode:'QUOTA'})]}))
  assert.throws(()=>validateRoomConfig({mappings:[mapping(ctrip,'1',{mode:'QUOTA',quota:1}),mapping(ctrip,'2')]}))
  assert.throws(()=>validateRoomConfig({controls:[{roomCode:'A',platformCode:'CTRIP',quantity:1}]}))
  assert.throws(()=>validateRoomConfig({holidays:['2026-02-30']}))
  assert.throws(()=>validateRoomConfig({tags:[{roomCode:'__proto__',labels:['热销']}]}))
  assert.throws(()=>validateRoomConfig({tags:[{roomCode:'A',labels:['危险']}]}))
  assert.throws(()=>validateRoomConfig({tenantId:'wrong'}))
})

test('Luopan adapter passes actual per-room sold and available counts for each future stay date',()=>{
  const block = label=>[[label,'2','1'],['已售房','3','3'],['维修','0','1'],['自用','0','0'],
    ['预计平均房价','110','120'],['预计房费收入','330','360']]
  const parsed=parseLuopanForecastTable({businessDate:today,secretKey:'synthetic-only-secret-key',
    rows:[['','12-15','12-16'],...block('全部可售房'),...block('示例景观房')]})
  const result=review({},now,2,{snapshots:[pms(now,2,{...parsed,overview:parsed.current})]})
  assert.equal(result.dates[1].rooms[0].code,result.dates[0].rooms[0].code)
  assert.equal(result.dates[1].rooms[0].available,1)
  assert.equal(result.dates[1].capacity,5)
  assert.equal(result.dates[1].sold,3)
  assert.equal(result.dates[1].adr,120)
})

test('Zhuzhe cloud adapter uses only reconciled room detail and retains independent totals for sparse future dates',async()=>{
  const settings={...hotel,pmsSystemCode:'OTHER',pmsSystemName:'住哲云PMS'}
  const report=await collectZhuzheCloudReports({hotel:settings,expectedNativeHotelId:'123456',
    secretKey:'synthetic-only-secret-key',cookie:'synthetic=fake',now:new Date(now),fetchImpl:async address=>{
      const url=new URL(address)
      if(url.pathname==='/top.html') return new Response('<script>var u="/data_unification?hotelId=123456&hotelcalendar='+today+'"</script>')
      const revenue={expHouseRent:100,expRoomNight:1,avgRoomPrice:100,expRentRate:'20%',revPAR:20,compRevPAR:20}
      const rows=[{name:'大床房',type:1,totalNum:5,realtimeSellNum:4,checkInNum:1},
        {name:'汇总',type:2,totalNum:5,realtimeSellNum:4}]
      const inventory={realtimeRoomCountStat:{totalHouseNum:5,realtimeCanSelHouseNum:4,noCheckInWXFNum:0,stopNum:0,
        todayNoLeaveNum:1,todayExpArriveNum:0},realtimeHouseTypeDataStatList:url.searchParams.get('date')===tomorrow?[]:rows}
      return Response.json({stateCode:'200',resultObj:url.pathname==='/getExpTodayBusinessData.html'?revenue:inventory})
    }})
  assert.equal(report.forecastDaily[1].availableRooms,4)
  assert.ok(!report.roomInventoryByDate.some(r=>r.stayDate===tomorrow))
  assert.equal(report.roomInventoryByDate[0].stayDate,day(now+2*DAY))
  assert.equal(report.roomInventoryByDate[0].physicalRoomTypeCode,report.physicalInventory[0].physicalRoomTypeCode)
})

test('admin confirmation is required even for exact name matches, and missing products inhibit closure',()=>{
  const state={}
  stage(state,ctrip,now,[['1','CLOSED',null],['2','OPEN',2]])
  const first=review(state,now,2,{config:{}})
  assert.equal(first.suggestions.length,2)
  assert.equal(first.suggestions[0].score,100)
  assert.equal(first.suggestions[0].confirmed,false)
  assert.equal(main(first).channels[0].status,'UNMAPPED')
  assert.equal(first.alerts[0].kind,'MAPPING')
  assert.equal(risks(review(state,now)).length,0)
  const result=review(state,now,2,{config:{mappings:[mapping(ctrip),mapping(ctrip,'2')]}})
  assert.equal(main(result).channels[0].status,'PARTIAL')
  assert.equal(main(result).channels[0].available,null)
  assert.equal(result.alerts[0].kind,'PACKAGE')
  assert.equal(result.alerts[0].level,'P3')
})

test('shared availability cannot be added across channels or rate plans; independent quotas are checked',()=>{
  const state={}
  stage(state,ctrip,now,[['1','OPEN',2],['2','OPEN',2]])
  stage(state,meituan,now,[['1','OPEN',2]])
  const shared=review(state,now,2,{config:{mappings:[...config.mappings,mapping(ctrip,'2')]}})
  assert.deepEqual(main(shared).channels.map(c=>c.available),[2,2])
  assert.deepEqual(shared.alerts,[])
  const quota={mappings:config.mappings.map(m=>({...m,mode:'QUOTA',quota:2}))}
  const first=review(state,now,2,{config:quota})
  assert.equal(first.signals.find(s=>s.kind==='QUOTA').status,'UNKNOWN')
  for(const scope of scopes) stage(state,scope,now+5*MIN,[['1','OPEN',2]])
  const second=review(state,now+5*MIN,2,{config:quota})
  assert.equal(second.alerts.filter(s=>s.kind==='QUOTA').length,1)
})

test('closure requires fresh evidence on both sides, respects scoped controls, and cannot be recovered with stale evidence',()=>{
  const state={}
  const hot={...config,tags:[{roomCode:'A',labels:['热销','重点']}],controls:[
    {roomCode:'A',platformCode:'CTRIP',stayDate:today,quantity:2,reason:'团体保留',owner:'值班人员',expiresAt:iso(now+MIN)}]}
  stage(state,ctrip,now,[['1','CLOSED',null]])
  assert.equal(review(state,now,2,{config:hot}).checks.length,0)
  const first=review(state,now+MIN,2,{config:hot})
  assert.equal(first.checks[0].intervalMinutes,15)
  assert.equal(risks(review(state,now+16*MIN,2,{config:hot})).length,0)
  stage(state,ctrip,now+16*MIN,[['1','CLOSED',null]])
  const second=review(state,now+16*MIN,2,{config:hot})
  assert.deepEqual(risks(second).map(s=>[s.kind,s.level]),[['CLOSED','P1']])
  stage(state,ctrip,now+17*MIN,[['1','OPEN',2,{updatedAt:iso(now+16*MIN)}]])
  assert.ok(!review(state,now+17*MIN,2,{config:hot}).signals.some(s=>s.status==='OK'))
  stage(state,ctrip,now+31*MIN,[['1','OPEN',2]])
  assert.ok(review(state,now+31*MIN,2,{config:hot}).signals.some(s=>s.status==='OK'))
})

test('Meituan closure cause is scoped to mapped plans in the same scan and never recovered from stale evidence',async()=>{
  const settings={mappings:[mapping(meituan),mapping(meituan,'2')]}
  const state={}
  const view=(t=now,cfg=settings)=>review(state,t,2,{config:cfg,scopes:[meituan]})
  const channel=r=>main(r).channels[0]
  const manual=id=>[id,'CLOSED',null,{closureCause:'MERCHANT'}]
  const scan=async rows=>{
    const s={}
    await refreshRoomInventory({hotel,scopes:[meituan],state:s,now,request:async()=>raw(meituan,now,rows)})
    Object.assign(state,s)
  }
  await scan([manual('1'),['2','CLOSED',null,{closureCause:'AUTOMATIC'}],['3','CLOSED',null],['4','UNKNOWN',null],['5','SOLD_OUT',0]])
  const mixed=view()
  assert.match(mixed.summary,/1 条标注主动关房，1 条标注自动关房，1 条关房原因未明，1 条状态待核验/)
  assert.equal(channel(mixed).closureCause,undefined)
  assert.equal(risks(mixed).length,0)
  await scan([['1','UNKNOWN',null,{lastClosure:{at:iso(now-MIN),cause:'MERCHANT',operator:'PRIVATE'}}],
    ['2','UNKNOWN',null,{lastClosure:{at:iso(now+MIN),cause:'MERCHANT'}}]])
  assert.match(view().summary,/1 条曾主动关房，当前开关状态未确认/)
  assert.equal(channel(view()).status,'UNKNOWN')
  assert.equal(risks(view()).length,0)
  assert.doesNotMatch(JSON.stringify(state),/PRIVATE/)
  assert.doesNotMatch(view(now+31*MIN).summary,/曾主动关房/)
  await scan([['1','UNKNOWN',null,{merchantFullAt:iso(now-MIN)}],['2','SOLD_OUT',0]])
  const marked=view()
  assert.match(marked.summary,/1 条曾被商家标记为满房，景观大床房.*入住 12-15/)
  assert.equal(channel(marked).closureCause,undefined)
  assert.equal(risks(marked).length,0)
  assert.doesNotMatch(view(now+31*MIN).summary,/曾被商家标记/)
  const markedClosure={closureCause:'MERCHANT_FULL',roomSwitchClosed:true,basis:'BASIC_ROOM',closureAt:iso(now-MIN)}
  const mt=raw(meituan,now,[['1','CLOSED',null,markedClosure],['2','CLOSED',null,markedClosure]])
  for (const checked of [false,true]) {
    mt.products.forEach(p=>{p.roomLogChecked=checked})
    const s={}
    await refreshRoomInventory({hotel,scopes:[meituan],state:s,now,request:async()=>mt})
    Object.assign(state,s)
    assert.equal(channel(view()).closureCause,checked?'MERCHANT_FULL':undefined)
    if(checked) assert.match(view().summary,/2 条商家标满且开关已关.*入住 12-15/)
    assert.doesNotMatch(view(now+31*MIN).summary,/商家标满且开关已关/)
  }
  await scan([manual('1'),manual('2')])
  assert.equal(channel(view()).closureCause,'MERCHANT')
  assert.equal(channel(view(now,{mappings:[mapping(meituan)]})).closureCause,undefined)
  assert.equal(channel(view(now+31*MIN)).closureCause,undefined)
  assert.doesNotMatch(view(now+31*MIN).summary,/标注主动关房/)
  assert.ok(channel(view(now+31*MIN)).products.every(p=>!p.closureCause))
  state.inventory.MEITUAN.dates[today].products[1].observedAt=iso(now-MIN)
  assert.equal(channel(view()).closureCause,undefined)
  for (const second of [['2','CLOSED',null],['2','CLOSED',null,{closureCause:'AUTOMATIC'}],
    ['2','CLOSED',null,{closureCause:'unsafe reason'}],['2','SOLD_OUT',0,{closureCause:'MERCHANT'}],
    ['2','OPEN',1],['2','UNKNOWN',null]]) {
    await scan([manual('1'),second])
    assert.equal(channel(view()).closureCause,undefined)
    assert.doesNotMatch(JSON.stringify(state),/unsafe reason/)
  }
  await scan([manual('1'),manual('2')])
  await refreshRoomInventory({hotel,scopes:[meituan],state,now:now+31*MIN,request:async()=>{throw Error('LOGIN_REQUIRED')}})
  assert.ok(state.inventory.MEITUAN.dates[today].products.every(p=>!p.closureCause))
  await scan([...Array.from({length:100},(_,i)=>manual(String(i+1))),['101','OPEN',1]])
  assert.equal(state.inventory.MEITUAN.dates[today].status,'UNKNOWN')
  assert.equal(channel(view()).closureCause,undefined)
})

test('changing generic closure to merchant closure requires a separate fresh second sample; no provider clock means no alert',()=>{
  const state={}
  const sample=(t,extra)=>{
    stage(state,meituan,t,[['1','CLOSED',null,extra]])
    return review(state,t)
  }
  const active={closureCause:'MERCHANT'}
  assert.equal(risks(sample(now,{})).length,0)
  assert.equal(risks(sample(now+2*MIN,active)).length,0)
  assert.equal(risks(sample(now+3*MIN,{...active,updatedAt:null})).length,0)
  const second=risks(sample(now+5*MIN,active))
  assert.equal(second.length,1)
  assert.match(second[0].evidence,/主动关房/)
  assert.equal(risks(sample(now+7*MIN,{closureCause:'AUTOMATIC'})).length,0)
  assert.match(risks(sample(now+9*MIN,{closureCause:'AUTOMATIC'}))[0].evidence,/自动关房/)
})

test('only all verified closures of an entry room qualify as ALL_CLOSED, never simple sellouts or unavailable counters',()=>{
  for(const status of ['CLOSED','SOLD_OUT','UNKNOWN','RESTRICTED']){
    const state={}
    const settings={...config,tags:[{roomCode:'A',labels:['引流']}]}
    let result
    for(const t of [now,now+5*MIN]) {
      for(const scope of scopes) stage(state,scope,t,[['1',status,null]])
      result=review(state,t,2,{config:settings})
    }
    assert.deepEqual(risks(result).map(s=>s.kind),status==='CLOSED'?['ALL_CLOSED']:[])
    assert.equal(main(result).channels[0].available,null)
    if(status==='SOLD_OUT') assert.equal(result.alerts.filter(s=>s.kind==='ENTRY').length,2)
  }
})

test('a negative PMS count is immediate; a manual policy cannot suppress oversell; collection-only timestamps remain pending',()=>{
  const state={}
  const options={config:{mappings:[mapping(ctrip,'1',{mode:'MANUAL'})],controls:[
    {roomCode:'A',platformCode:'CTRIP',stayDate:today,quantity:1,reason:'留房',owner:'前台',expiresAt:iso(now+DAY)}]}}
  assert.equal(risks(review({},now,-1))[0].kind,'OVERSOLD')
  for(const t of [now,now+5*MIN]) {
    stage(state,ctrip,t,[['1','OPEN',2,{updatedAt:null}]])
    assert.equal(risks(review(state,t,0,options)).length,0)
  }
  const stamps=[now+10*MIN,now+13*MIN]
  for(const t of stamps) {
    stage(state,ctrip,t,[['1','OPEN',2]])
    const result=review(state,t,0,options)
    assert.equal(risks(result).length,t===stamps[0]?0:1)
    assert.ok(result.alerts.some(s=>s.kind==='MANUAL'))
  }
})

test('authorized limits are room/date/platform specific context only; expired policies never silence negative or channel risk',()=>{
  const control={roomCode:'A',platformCode:'CTRIP',stayDate:today,quantity:2,reason:'临时授权背景',owner:'示例负责人',expiresAt:iso(now+5*MIN)}
  assert.deepEqual(validateRoomConfig({overbook:null}).overbook,[])
  assert.throws(()=>validateRoomConfig({overbook:[control,control]}))
  assert.throws(()=>validateRoomConfig({overbook:[{...control,quantity:-1}]}))
  assert.throws(()=>validateRoomConfig({overbook:[{...control,owner:''}]}))
  const options={config:{...config,overbook:[control,{...control,quantity:3,roomCode:'B'},{...control,quantity:4,stayDate:tomorrow}],controls:[control]}}
  const negative=risks(review({},now,-1,options))[0]
  assert.equal(negative.level,'P1')
  assert.match(negative.evidence,/授权超售额度 携程 2 间/)
  assert.doesNotMatch(negative.evidence,/临时授权背景|示例负责人|3 间|4 间/)
  const expired=risks(review({},now+5*MIN,-1,options))[0]
  assert.equal(expired.kind,'OVERSOLD')
  assert.doesNotMatch(expired.evidence,/授权超售额度/)
  const state={}
  const run=t=>{
    for(const scope of scopes)stage(state,scope,t,[['1','OPEN',1]])
    return review(state,t,0,options)
  }
  run(now)
  const confirmed=risks(run(now+3*MIN))
  assert.equal(confirmed.length,2)
  assert.match(confirmed.find(s=>s.platform==='CTRIP').evidence,/授权超售额度 携程 2 间/)
  assert.doesNotMatch(confirmed.find(s=>s.platform==='MEITUAN').evidence,/授权超售额度/)
})

test('entry rate reminders use only current comparable prices, flag a 20 percent jump and retain old entry benchmark',()=>{
  const state={}, settings={mappings:[mapping(ctrip),mapping(ctrip,'2',{roomCode:'B'})],tags:[{roomCode:'A',labels:['引流']}]}
  const run=(t,s,comparable)=>{
    stage(state,ctrip,t,[['1',s,null,{price:100}],['2','OPEN',1,{price:120}]])
    return review(state,t,2,{snapshots:[pms(t,2,{physicalInventory:[basic(2),basic(1,'B')]})],config:settings,
      entries:[{type:'price',platform:'CTRIP',stayDate:today,at:iso(t),price:100,ownPrice:115,roomType:'A',comparable}]})
  }
  assert.deepEqual(run(now,'OPEN',false).alerts,[])
  const next=run(now+MIN,'SOLD_OUT',true)
  assert.deepEqual(next.alerts.map(r=>r.kind).sort(),['ENTRY','PRICE','RATE'])
})

test('ranking weights exclude missing factors and keep manual labels when sample is too short',()=>{
  assert.deepEqual(Object.values(roomWeights),[25,20,20,15,10,10])
  const state={}
  const many=Array.from({length:32},(_,i)=>{
    const t=now-i*DAY
    return pms(t,1,{physicalInventory:[{...basic(1),estimatedRoomNights:4,estimatedRoomFee:400,estimatedAdr:100},
      {...basic(4,'B'),estimatedRoomNights:1,estimatedRoomFee:120,estimatedAdr:120}],
    roomInventoryByDate:['A','B'].map(code=>({...basic(5,code),estimatedRoomNights:0,stayDate:day(t+DAY)}))})
  })
  assert.equal(main(review(state,now,1,{snapshots:many.slice(0,4)})).score,null)
  const result=review(state,now,1,{snapshots:many,config:{tags:[{roomCode:'A',labels:['重点']}]}})
  assert.ok(main(result).tags.includes('热销'))
  assert.ok(main(result).tags.includes('高收益'))
  assert.ok(main(result).tags.includes('重点'))
  assert.ok(result.dates[0].rooms[1].tags.includes('滞销'))
  assert.equal(state.roomHistory.length,32)
  assert.doesNotMatch(JSON.stringify(state.roomHistory),/景观|标准|客人/)
  const afterRollover=review(structuredClone(state),now,1,{snapshots:many.slice(0,2)})
  assert.equal(main(afterRollover).score,main(result).score)
})

test('inventory timer batches dates, targets conflicts after three minutes, and does not delay regular checks',async()=>{
  const state={}, calls=[], pmsReads=[]
  const run=time=>refreshRoomInventory({hotel,scopes,state,now:time,config,
    refreshPms:async(h,checks)=>pmsReads.push([h.hotelId,checks.length]),
    request:async body=>{
      calls.push(body)
      assert.equal(body.actorId,CLOUD_SOURCE_ACTOR_ID)
      assert.equal(body.action,'room-inventory')
      return raw(body,time,[['1',body.platformCode==='CTRIP'?'OPEN':'SOLD_OUT',null]],body.dates)
    }})
  await run(now)
  assert.deepEqual(calls.map(c=>c.dates.length),[15,15])
  const first=review(state,now,0)
  assert.equal(first.checks[0].nextAt,iso(now+3*MIN))
  await run(now+MIN)
  assert.equal(calls.length,2)
  await run(now+3*MIN)
  assert.deepEqual(calls[2].productCodes,[hash(ctrip,'1')])
  assert.deepEqual(calls[2].dates,[today])
  assert.equal(pmsReads.length,1)
  const second=review(state,now+3*MIN,0)
  assert.equal(risks(second)[0].kind,'OVERSOLD')
  assert.equal(second.checks[0].intervalMinutes,5)
  await run(now+30*MIN)
  assert.deepEqual(calls.slice(-2).map(c=>c.dates),[[today],[today]])
  assert.equal(calls.at(-2).productCodes,undefined)
  const denied=async()=>assert.fail('disabled monitors must not open a browser')
  assert.deepEqual(await refreshRoomInventory({hotel,scopes,state:{},now,request:denied,config:{inventory:false}}),[])
  assert.deepEqual(await refreshRoomInventory({hotel,scopes,state:{},now,request:denied,config:{disabledPlatforms:['CTRIP','MEITUAN']}}),[])
})

test('login failure, bad response identity, stale read and unsupported dates are not zero availability',async()=>{
  const state={}
  await refreshRoomInventory({hotel,scopes,state,now,request:async body=>{
    if(body.platformCode==='CTRIP')throw new Error('OTA_CLOUD_LOGIN_OR_STORE_REQUIRED')
    return raw(ctrip,now,[['1','OPEN',1]])
  }})
  const result=review(state,now)
  assert.deepEqual(main(result).channels.map(c=>c.status),['LOGIN_REQUIRED','UNKNOWN'])
  assert.equal(main(result).channels[0].available,null)
  stage(state,ctrip,now-31*MIN,[['1','CLOSED',0]])
  assert.equal(main(review(state,now)).channels[0].status,'STALE')
  assert.equal(review(state,now).checks.length,0)
})

test('fallback uses only a matching scoped Ctrip inventory and never clears a saved risk on a binding switch',()=>{
  const latest={hotelId:'125',profileId:cloudProfileId(ctrip),startedAt:iso(now),completedAt:iso(now),
    window:{today},datasets:{inventory:{status:'COMPLETE',data:{scope:'CHANNEL_ROOM_STATUS',startDate:today,endDate:day(now+13*DAY),
      rooms:[{id:'1',name:'景观大床房 28㎡ 2人',days:[{date:today,status:'FULL',available:null}]}]}}}}
  const state={}
  const options={views:[{platformCode:'CTRIP',binding:{hotelId:'125',state:'READY'},latest}]}
  assert.equal(main(review(state,now,2,options)).channels[0].status,'SOLD_OUT')
  options.views[0].binding.hotelId='126'
  assert.equal(main(review(state,now,2,options)).channels[0].status,'UNKNOWN')
})
