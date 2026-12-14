import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCloudBrowserManager } from '../../../tools/uat/ota-cloud-browser.mjs'
import { cloudProfileId, CLOUD_PILOTS, CLOUD_SOURCE_ACTOR_ID, validateCloudEnvelope } from '../../../tools/uat/ota-cloud-browser-policy.mjs'
import { collectRoomInventory, meituanRoomProducts, readVisibleRoomCell, roomProductCode } from '../../../tools/labs/ota-browser/room-inventory.mjs'
import { day, MIN, DAY, iso } from '../../../tools/uat/operations/shared.mjs'

const pilot=CLOUD_PILOTS[0], profileId=cloudProfileId(pilot)
const time=Date.parse('2026-12-15T11:17:00+08:00'), today=day(time)
const binding={state:'READY',hotelId:'1234567',propertyName:pilot.propertyName}
const request=(action,extra={})=>({tenantId:pilot.tenantId,hotelId:pilot.hotelId,platformCode:'CTRIP',
  actorId:CLOUD_SOURCE_ACTOR_ID,action,...extra})
const user='90000000-0000-4000-8000-000000000003'
test('background actions reject foreign actors, sessions, extra parameters, invalid dates or unscoped product IDs',()=>{
  for(const [action,fields] of [['metric-recheck',{}],['room-inventory',{dates:[today]}]]) {
    assert.doesNotThrow(()=>validateCloudEnvelope(request(action,fields)))
    for(const extra of [{actorId:user},{sessionId:user},{credentials:{}},{path:'https://external.test'}]) {
      assert.throws(()=>validateCloudEnvelope(request(action,{...fields,...extra})))
    }
  }
  for(const extra of [{dates:[]},{dates:['2026-02-30']},{dates:[today,today]},
    {dates:[today],productCodes:['12345']},{dates:[today],productCodes:[]}]) {
    assert.throws(()=>validateCloudEnvelope(request('room-inventory',extra)))
  }
})
test('Ctrip verifies D14 independently without losing earlier dates, removes native IDs and leaves disabled quantities unknown',async()=>{
  const calls=[]
  const options={platformCode:'CTRIP',profileId,binding,today,dates:[today,day(time+14*DAY)],now:()=>time,
    assertScope:async()=>{},pace:async()=>{},productCodes:[roomProductCode(profileId,binding.hotelId,'100')],
    read:async(_page,recipe,body)=>{
      calls.push(recipe.id)
      if(recipe.id==='catalog') return {code:200,data:[100,101].map(id=>({basicRoomTypeID:id,roomName:'合成房型',
        sonBasicRoomIDList:[id],enableBasicRoomQuantity:false,
        roomInfos:[{hotelID:7654321,roomTypeID:200,roomClass:200,payType:'PP'}]}))}
      assert.ok([today,day(time+14*DAY)].includes(body.startDate))
      assert.equal(body.endDate,body.startDate)
      return {code:200,otherData:[{effectDate:body.startDate,roomTypeID:100,roomStatus:'ROOMED',enableBasicRoomQuantity:false,
        canUsedQuantity:0,soldRoomQuantity:null,roomQuantity:5}]}
    }}
  const result=await collectRoomInventory(options)
  assert.deepEqual(calls,['catalog','inventory','inventory'])
  assert.deepEqual(result.covered,[today,day(time+14*DAY)])
  assert.equal(result.products[0].days[0].available,null)
  assert.equal(result.products[0].days[0].status,'UNKNOWN')
  assert.doesNotMatch(JSON.stringify(result),/1234567|7654321|roomTypeID/)
  const partial=await collectRoomInventory({...options,read:async(...args)=>{
    if(args[2]?.startDate===day(time+14*DAY))return {code:200,otherData:[]}
    return options.read(...args)
  }})
  assert.deepEqual(partial.covered,[today])
  assert.equal(partial.status,'PARTIAL')
  assert.equal((await collectRoomInventory({...options,dates:[day(time+15*DAY)]})).status,'NOT_COVERED')
  await assert.rejects(collectRoomInventory({...options,read:async(...args)=>{
    const data=await options.read(...args)
    if(data.otherData)data.otherData[0].roomTypeID=110
    return data
  }}),/SCOPE_MISMATCH/)
})

test('Meituan needs explicit visible semantics plus unique room/date, never translates status numbers into a closure',()=>{
  const inventory={rooms:[{roomId:'555',name:'测试大床房',days:[{date:today,providerStatusCode:0,providerRemainCount:0}]}]}
  const table={header:['房型',today],rows:[['测试大床房','已关房']],updatedAt:iso(time)}
  const read=tables=>meituanRoomProducts(inventory,tables,profileId,{poiId:'67889'},[today])[0].days[0]
  assert.equal(read([]).status,'UNKNOWN')
  assert.equal(read([table,table]).status,'UNKNOWN')
  assert.equal(read([{...table,header:['房型',day(time+DAY)]}]).status,'UNKNOWN')
  assert.equal(read([table]).status,'CLOSED')
  assert.equal(read([table]).available,null)
  for(const text of ['关房','打开库存 0','可订 0间','0','--','不可预订'])assert.equal(readVisibleRoomCell(text).status,'UNKNOWN')
  assert.deepEqual(readVisibleRoomCell('可订 2间 ￥137.50'),{status:'OPEN',available:2,price:137.5})
  assert.equal(readVisibleRoomCell('已售罄').status,'SOLD_OUT')
  assert.equal(readVisibleRoomCell('限连住').status,'RESTRICTED')
  const offers={header:['房型','套餐名称',today],rows:[['测试大床房','无早','已关闭'],['测试大床房','双早','可订 2间']]}
  const products=meituanRoomProducts(inventory,[offers],profileId,{poiId:'67889'},[today])
  assert.equal(products.length,2)
  assert.notEqual(products[0].code,products[1].code)
  assert.deepEqual(products.map(p=>p.days[0].status),['CLOSED','OPEN'])
  assert.equal(read([{...offers,incomplete:true}]).status,'UNKNOWN')
  assert.equal(read([{...offers,rows:[offers.rows[0],offers.rows[0]]}]).status,'UNKNOWN')
})

async function fixture(t,extra={}) {
  const root=await mkdtemp(join(tmpdir(),'room-ops-'))
  const build=()=>createCloudBrowserManager({root,now:()=>time,inspect:async()=>binding,
    launch:async()=>({page:{url:()=>pilot.portal},context:{on(){},async close(){}}}),...extra})
  const manager=build()
  t.after(async()=>{await manager.closeAll();await rm(root,{recursive:true,force:true})})
  const bind=async()=>{
    const {sessionId}=await manager.execute(request('open',{actorId:user}))
    await manager.execute(request('inspect',{actorId:user,sessionId}))
    await manager.execute(request('close',{actorId:user,sessionId}))
  }
  return {manager,build,bind}
}

test('scope is enforced again after inventory capture; no permission or store changes become a valid reading',async t=>{
  let active=binding,reads=0
  const {manager,bind}=await fixture(t,{inspect:async()=>active,readRoomInventory:async options=>{
    await options.assertScope()
    reads++
    if(reads===2)active={...binding,hotelId:'2222222'}
    return {observedAt:iso(time),status:'COMPLETE',products:[],covered:[today]}
  }})
  const command=request('room-inventory',{dates:[today]})
  await assert.rejects(manager.execute(command),/BINDING_REQUIRED/)
  await bind()
  await assert.rejects(manager.execute({...command,dates:[day(time+15*DAY)]}),/DATE_MISMATCH/)
  const result=await manager.execute(command)
  assert.equal(result.profileId,profileId)
  assert.equal(result.bindingKey,roomProductCode(profileId,binding.hotelId,'binding'))
  assert.equal((await manager.execute(request('status'))).latest,null)
  await assert.rejects(manager.execute(command),/LOGIN_OR_STORE_REQUIRED/)
})

test('light metric recheck is independent of full report and scheduled slots, cooldown survives a restart',async t=>{
  let current=time,reads=0
  const {manager,build,bind}=await fixture(t,{now:()=>current,collect:async options=>{
    assert.equal(options.liveOnly,true)
    assert.equal(options.includeYesterdayExposure,false)
    await options.assertScope()
    reads++
    return {version:1,profileId,hotelId:binding.hotelId,window:{today},status:'COMPLETE',
      datasets:{traffic:{status:'COMPLETE',data:{platform:'Ctrip',live:{scope:'TODAY_LIVE',date:today,visitors:123,
        competitorVisitors:130,rank:7,observedAt:iso(current),sourceUpdatedAt:iso(current)}}}}}
  }})
  const command=request('metric-recheck')
  await assert.rejects(manager.execute(command),/BINDING_REQUIRED/)
  await bind()
  assert.equal((await manager.execute(command)).updated,true)
  const status=await manager.execute(request('status'))
  assert.equal(status.latest,null)
  assert.equal(status.lastAutomaticAttempt,null)
  assert.equal(status.lastMetricAttempt,null)
  assert.equal(status.lastMetricRecheck.finishedAt,iso(current))
  assert.equal(status.lastMetricRecheck.slotKey,null)
  const history=await manager.execute(request('metric-history',{businessDate:today}))
  assert.equal(history.live.length,1)
  assert.equal(history.live[0].slotKey,null)
  assert.equal(history.live[0].metrics[0].value,123)
  await manager.closeAll()
  const restarted=build()
  try{
    current+=9*MIN
    assert.equal((await restarted.execute(command)).status,'COOLDOWN')
    assert.equal(reads,1)
    current+=MIN
    assert.equal((await restarted.execute(command)).updated,true)
    assert.equal(reads,2)
  } finally {await restarted.closeAll()}
})
