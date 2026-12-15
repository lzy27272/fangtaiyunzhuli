import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeLuopanOrderEvents } from '../../../tools/uat/luopan-order-events.mjs'
import { orderActivity } from '../../../tools/uat/operations/revenue.mjs'
import { advise,storeBrief } from '../../../tools/uat/operations/reports.mjs'
import { createOperations } from '../../../tools/uat/operations/service.mjs'
import { HOUR,MIN,iso } from '../../../tools/uat/operations/shared.mjs'

const observedAt='2026-12-15T13:01:00+08:00', now=Date.parse(observedAt), businessDate='2026-12-15'
const scope={tenantId:'sample-tenant',hotelId:'sample-hotel',sourceScopeFingerprint:'aabbccdd00112233',businessDate,observedAt}
const created={eventId:'create-event',orderId:'hidden-order',kind:'CREATED',occurredAt:iso(now-HOUR),
  channel:'CTRIP',roomNights:2,comment:'hidden-guest'}
const cancelled={...created,eventId:'cancel-event',kind:'CANCELLED',occurredAt:observedAt}
const both=['CREATED','CANCELLED']
const normalized=(rows,patch={})=>normalizeLuopanOrderEvents({...scope,from:businessDate+'T00:00:00+08:00',
  through:observedAt,coveredKinds:both,totalRows:rows.length,paginationComplete:true,secretKey:'only-for-test-1234567890',rows,...patch})
const snapshot=(rows,coveredKinds=both)=>({...scope,sourceSystem:'LUOPAN_CLOUD',completeness:'COMPLETE',
  businessDateBasis:'PMS_CONFIRMED',sources:[{sourceCode:'LUOPAN_ORDER_EVENTS',observedAt,
    reportType:'ORDER_EVENTS',completeness:coveredKinds.length===2?'COMPLETE':'PARTIAL',errorCode:null}],
  luopanOrderEvents:normalized(rows,{coveredKinds})})
const brief=orders=>{
  const s={hotelCode:'002',hotelName:'测试',orders,pms:{businessDate},channels:[],signals:[],rooms:{}}
  return storeBrief({...s,advice:advise(s,now)},now)
}

test('Luopan events use (start, end], preserve creation then cancellation and accept cancellation of a prior booking',()=>{
  const old={...cancelled,eventId:'older-event',orderId:'older-order',channel:'MEITUAN',roomNights:3,occurredAt:iso(now-2*HOUR+1000)}
  const s=snapshot([cancelled,created,old,old,
    {...created,orderId:'boundary',eventId:'boundary',occurredAt:iso(now-2*HOUR),roomNights:30}])
  const previous={...s,observedAt:iso(now-HOUR)}
  const o=orderActivity([previous,s],now)
  assert.deepEqual([o.added,o.cancelled,o.net],[2,5,-3])
  assert.deepEqual(o.channels.map(({name,net})=>[name,net]),[['美团',-3],['携程',0]])
  assert.deepEqual(o.events.details.map(e=>[e.sequence,e.kind,e.roomNights]),[[1,'CANCELLED',3],[2,'CREATED',2],[2,'CANCELLED',2]])
  assert.match(brief(o),/11:01:00–13:01:00.*\n新增 1 单 \/ 2 间夜，取消 2 次 \/ 5 间夜，涉及 2 单/)
  assert.match(brief(o),/美团 新增 0 单、取消 1 次，携程 新增 1 单、取消 1 次/)
  assert.doesNotMatch(brief(o),/暂不能拆分|取消或减少/)
  assert.doesNotMatch(JSON.stringify(s),/hidden-|cancel-event|create-event|older-order|only-for-test/)
  assert.doesNotMatch(JSON.stringify(o),/aabbccdd|orderKey|eventKey|[a-f0-9]{64}|hidden-/)
  assert.doesNotMatch(brief(o),/orderKey|eventKey|sequence|12:01|hidden-/)
  assert.notEqual(normalized([created],{hotelId:'another-hotel'}).events[0].orderKey,s.luopanOrderEvents.events[0].orderKey)
})

test('Luopan aligns second-resolution creations and minute-resolution cancellations on 120 completed minutes',()=>{
  const stamp=now+52*1000
  const make=(kind,id,t)=>({...(kind==='CREATED'?created:cancelled),occurredAt:iso(t),
    timePrecision:kind==='CANCELLED'?'MINUTE':'SECOND',orderId:id,eventId:kind+id})
  const start=now-2*HOUR
  const rows=[
    make('CREATED','before',start-1000),make('CANCELLED','early',start-MIN),
    make('CREATED','first',start),make('CANCELLED','past',start),
    make('CANCELLED','same',now-MIN),make('CREATED','same',now-1000),
    make('CREATED','ongoing',now),make('CREATED','last',stamp),make('CANCELLED','ongoing',now),
  ]
  const patch={observedAt:iso(stamp),through:iso(stamp),timePrecision:'MINUTE'}
  const s=snapshot([])
  s.observedAt=s.sources[0].observedAt=patch.observedAt
  s.luopanOrderEvents=normalized(rows,patch)
  const o=orderActivity([s],stamp)
  assert.deepEqual([o.start,o.end,o.endExclusive],[iso(start),iso(now),true])
  assert.deepEqual([o.events.createdOrders,o.events.cancellationEvents],[2,2])
  assert.deepEqual(o.events.details.map(e=>[e.sequence,e.timePrecision]),[
    [1,'SECOND'],[2,'MINUTE'],[3,'SECOND'],[3,'MINUTE']])
  assert.match(brief(o),/11:01 起至 13:01 前，按完整分钟/)
  assert.doesNotMatch(brief(o),/11:01:00|13:01:52|13:01:00/)
  assert.throws(()=>normalized([make('CANCELLED','invalid',now-1)],patch),/LUOPAN_ORDER_EVENTS_INVALID/)
  assert.throws(()=>normalized([make('CANCELLED','bad',now-MIN),make('CREATED','bad',now)],patch),/LUOPAN_ORDER_EVENTS_INVALID/)
  assert.throws(()=>normalized([make('CANCELLED','bad',now-MIN)]),/LUOPAN_ORDER_EVENTS_INVALID/)
  s.luopanOrderEvents=normalized([make('CREATED','ongoing',now)],patch)
  assert.deepEqual(orderActivity([s],stamp).events.details,[])
  // Old snapshots without precision fields keep their second-level endpoint semantics.
  const legacy=snapshot([cancelled])
  delete legacy.luopanOrderEvents.timePrecision
  delete legacy.luopanOrderEvents.events[0].timePrecision
  assert.equal(orderActivity([legacy],now).events.cancellationEvents,1)
})

test('Luopan never fabricates a zero for a missing report or for unverified room nights',()=>{
  const partial=snapshot([{...cancelled,roomNights:undefined,channel:'hidden-channel'}],['CANCELLED'])
  partial.completeness='PARTIAL'
  const p=orderActivity([partial],now)
  assert.deepEqual([p.added,p.cancelled,p.net,p.events.createdOrders,p.events.cancelledOrders],[null,null,null,null,1])
  assert.match(brief(p),/新增 待核验，取消 1 次（间夜待核验）/)
  assert.match(brief(p),/未归类/)
  assert.doesNotMatch(JSON.stringify(partial),/hidden-channel/)
  const c=orderActivity([snapshot([cancelled],['CANCELLED'])],now)
  assert.deepEqual([c.added,c.cancelled,c.net],[null,2,null])
  assert.doesNotMatch(brief(c),/核对取消条款|新增 0|净增 0/)
  const a=orderActivity([snapshot([created],['CREATED'])],now)
  assert.deepEqual([a.added,a.cancelled,a.net],[2,null,null])
  assert.doesNotMatch(brief(a),/取消 0/)
  const empty=orderActivity([snapshot([])],now)
  assert.deepEqual([empty.added,empty.cancelled,empty.net,empty.events.details],[0,0,0,[]])
})

test('Operations keeps event details within the scoped store and publishes only totals in its brief',async()=>{
  const s={...snapshot([created,cancelled]),overview:{stayDate:businessDate,roomCount:12,availableRooms:8,roomNights:4,roomFee:400}}
  const hotel={tenantId:scope.tenantId,hotelId:scope.hotelId,hotelCode:'002',hotelName:'样本',pmsSystemCode:'LUOPAN_CLOUD'}
  const other={...hotel,hotelId:'another',hotelCode:'010'}
  const api=createOperations({hotels:()=>[hotel,other],clock:()=>now,scopes:()=>[],snapshots:()=>[s]})
  const data=await api.view(()=>true,false)
  assert.equal(data.deliveryEnabled,false)
  assert.equal(data.stores[0].orders.events.details.length,2)
  assert.match(data.stores[0].brief,/新增 1 单.*取消 1 次/)
  assert.doesNotMatch(data.stores[0].brief,/12:01|本次订单序号/)
  assert.equal(data.stores[1].orders.events,undefined)
  assert.doesNotMatch(JSON.stringify(data.group),/eventKey|orderKey|occurredAt|sequence/)
  assert.doesNotMatch(JSON.stringify(data),/hidden-|orderKey|eventKey|aabbccdd|only-for-test/)
  const restricted=await api.view(h=>h===other,false)
  assert.doesNotMatch(JSON.stringify(restricted),/occurredAt|新增 1 单/)
})

test('Luopan does not claim zero creations on a known cancellation channel when creation channels are unavailable',()=>{
  const result=orderActivity([snapshot([{...created,channel:null},cancelled])],now)
  assert.deepEqual([result.events.createdOrders,result.events.cancellationEvents],[1,1])
  const named=result.channels.find(c=>c.name==='携程')
  assert.deepEqual([named.createdOrders,named.added,named.cancellationEvents,named.cancelled,named.net],[null,null,1,2,null])
  assert.match(brief(result),/未归类 新增 1 单/)
  assert.doesNotMatch(brief(result),/携程 新增 0/)
})

test('Luopan refuses mismatched pages, unverified status, conflicting or impossible events',()=>{
  for (const patch of [{paginationComplete:false},{totalRows:2},{coveredKinds:[]},{coveredKinds:['CANCELLED']},
    {coveredKinds:['CREATED','CREATED']},{coveredKinds:['UPDATED']},{sourceScopeFingerprint:'unknown'},
    {from:'2026-12-14T00:00:00+08:00'},{through:iso(now+1000)},{through:iso(now-MIN-1)},
    {businessDate:'2026-12-14'},{secretKey:''}]) {
    assert.throws(()=>normalized([created],patch),/LUOPAN_ORDER_EVENTS_INVALID/)
  }
  for(const rows of [
    [created,{...created,roomNights:1}],[created,{...created,eventId:'duplicate-creation'}],
    [created,{...cancelled,occurredAt:iso(now-HOUR-1)}],[created,{...cancelled,eventId:created.eventId}],
    [{...created,occurredAt:iso(now+1)}],[{...created,occurredAt:'2026-12-15T13:01:00'}],
    [{...created,eventId:''}],[{...created,orderId:null}],[{...created,roomNights:-1}],
    [{...cancelled,kind:'DISAPPEARED'}],
  ]) assert.throws(()=>normalized(rows),/LUOPAN_ORDER_EVENTS_INVALID/)
})

test('Luopan refuses mixed scopes, stale, truncated, duplicate or out-of-window snapshots',()=>{
  const s=snapshot([created])
  for (const mutate of [
    x=>{x.luopanOrderEvents.hotelId='other'},x=>{x.tenantId='other'},x=>{x.businessDate='2026-12-14'},
    x=>{x.sourceScopeFingerprint='aabbccdd00112234'},x=>{x.businessDateBasis='CALENDAR_FALLBACK'},
    x=>{x.forecastVerificationOnly=true},x=>{x.sources[0].completeness='PARTIAL'},
    x=>{x.sources[0].observedAt=iso(now-1)},x=>{x.sources[0].errorCode='SCOPE_CHANGED'},
    x=>{x.sources.push(x.sources[0])},x=>{x.luopanOrderEvents.events=[]},
    x=>{x.luopanOrderEvents.events[0].channel='untrusted'},x=>{x.luopanOrderEvents.events[0].eventKey='raw'},
    x=>{x.luopanOrderEvents.from=iso(now-2*HOUR+1)},x=>{x.luopanOrderEvents.paginationComplete=false},
  ]) {
    const row=structuredClone(s)
    mutate(row)
    assert.equal(orderActivity([row],now).events,undefined,String(mutate))
  }
  assert.equal(orderActivity([s,s],now).events,undefined)
  assert.equal(orderActivity([s],now-1).events,undefined)
  assert.equal(orderActivity([s],now+HOUR+1).events,undefined)
  assert.equal(orderActivity([s],now,now-HOUR).events,undefined)
  assert.equal(orderActivity([{...s,observedAt:iso(now-HOUR),hotelId:'other'},s],now).events,undefined)
})
