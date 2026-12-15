import test from 'node:test'
import assert from 'node:assert/strict'
import { nativeOrderNotes } from '../../../tools/uat/operations/native-orders.mjs'
import { orderActivity, pmsSources } from '../../../tools/uat/operations/revenue.mjs'
import { advise, storeBrief } from '../../../tools/uat/operations/reports.mjs'
import { parseLuopanForecastTable } from '../../../tools/uat/luopan-forecast-parser.mjs'
import { createDailyOrderSummary } from '../../../tools/uat/daily-order-summary.mjs'
import { CLOUD_PILOTS, cloudProfileId } from '../../../tools/uat/ota-cloud-browser-policy.mjs'
import { aggregateCtripOrders, ctripDataWindow, windowDays } from '../../../tools/labs/ota-browser/ctrip-data-contract.mjs'
import { day, DAY, HOUR, MIN, iso } from '../../../tools/uat/operations/shared.mjs'

const now=Date.parse('2026-12-15T12:35:00+08:00'), observedAt=iso(now), today=day(now)
const {tenantId,hotelId,hotelCode}=CLOUD_PILOTS[0]
const makeInput=(system='OTHER', name='金天鹅', props={})=>({
  hotel:{tenantId,hotelId,hotelCode,pmsSystemCode:system,pmsSystemName:name},
  now, snapshots:[{tenantId,hotelId,sourceSystem:system,observedAt,businessDate:today,completeness:'COMPLETE',
    businessDateBasis:'PMS_CONFIRMED',...props}],views:[],
})
const source=sourceCode=>({sourceCode,completeness:'COMPLETE',reportType:'ORDER_DETAIL'})
function makeView() {
  const window=ctripDataWindow(new Date(now))
  const data={startDate:window.startDate,endDate:window.endDate,platform:'Ctrip',
    own:windowDays(window).map(date=>({date,visitors:153,pageViews:302,orders:7,conversionPercent:3.91})),
    competitorAverage:windowDays(window).map(date=>({date,visitors:178,conversionPercent:4.67})),
    live:{visitors:9999},yesterdayExposure:{value:1200}}
  const cohort=basis=>({status:'COMPLETE',data:aggregateCtripOrders([{key:'hidden-order-id',quantity:2,nights:3,
    effective:true,known:true,date:window.endDate,status:'Confirmed'}],{basis,window,total:1,fetched:1,pages:1,complete:true})})
  return {platformCode:'CTRIP',binding:{state:'READY',hotelId:'123456'},
    latest:{version:1,hotelId:'123456',window,profileId:cloudProfileId(CLOUD_PILOTS[0]),status:'PARTIAL',
      startedAt:iso(now-HOUR),completedAt:observedAt,datasets:{traffic:{status:'COMPLETE',data},
        ordersByBooking:cohort('OrderDate'),ordersByArrival:cohort('ArrivalDate')}}}
}

test('yesterday Ctrip funnel and full-scope booking/stay-date cohorts are separate and never infer from live visitors',()=>{
  const view=makeView()
  const input={...makeInput(),views:[view]}
  const notes=nativeOrderNotes(input)
  assert.equal(notes.length,2)
  assert.match(notes[0],/12-14.*访客 153 人.*平台订单 7 单.*3.91%.*4.67%/)
  assert.match(notes[1],/全渠道.*下单日有效 1 单.*6 间夜.*预抵日有效 1 单.*6 间夜/)
  assert.doesNotMatch(notes.join(' '),/hidden-order-id|9999|123456|1200|支付单/)
  const d=view.latest.datasets
  d.traffic.data.own.at(-1).conversionPercent=null
  d.ordersByArrival.data.pendingModificationOrders=1
  assert.doesNotMatch(nativeOrderNotes(input).join(' '),/转化率|预抵日/)
  d.traffic.data.own.at(-1).date=today
  d.ordersByBooking.data.paginationComplete=false
  assert.deepEqual(nativeOrderNotes(input),[])
})
test('history requires exact hotel, platform profile, timezone, date and coverage',()=>{
  for (const mutate of [
    v=>{v.latest.hotelId='other'},v=>{v.latest.profileId='wrong'},v=>{v.latest.window.timezone='UTC'},
    v=>{v.latest.window.today=day(now-DAY)},v=>{v.latest.completedAt=iso(now+1)},v=>{v.binding.state='LOGIN_REQUIRED'},
    v=>{v.latest.datasets={traffic:{status:'PARTIAL',data:{live:{visitors:11}}}}}
  ]) {
    const view=makeView()
    mutate(view)
    assert.deepEqual(nativeOrderNotes({...makeInput(),views:[view]}),[])
  }
})
test('PMS reporting preserves room-night units and skips inexact summaries or unrelated stores',()=>{
  for(const system of ['MEITUAN_BIEYANGHONG','YILIAN_CLOUD']){
    const dailyOrderSummary=createDailyOrderSummary({orders:[
      {orderDate:today,channel:'CTRIP',arrivalClass:'TODAY',roomNights:2,status:'ACTIVE'},
      {orderDate:today,channel:'MEITUAN',arrivalClass:'FUTURE',roomNights:5,status:'ACTIVE'},
      {orderDate:today,channel:'OTHER',arrivalClass:'FUTURE',roomNights:1,status:'CANCELLED'}],businessDate:today})
    const input=makeInput(system,'',{dailyOrderSummary,sources:[source('ORDER')]})
    assert.match(nativeOrderNotes(input)[0],/有效 7 间夜.*携程2、美团5.*未来抵店 5 间夜.*取消 1 间夜/)
    for(const patch of [{hotelId:'wrong'},{tenantId:'wrong'},{observedAt:iso(now-2*HOUR)},{businessDateBasis:'CALENDAR_FALLBACK'},
      {sources:[]},{dailyOrderSummary:{...dailyOrderSummary,businessDate:day(now-DAY)}}]){
      assert.deepEqual(nativeOrderNotes({...input,snapshots:[{...input.snapshots[0],...patch}]}),[])
    }
  }
})
test('Luopan checked-out count is month-to-yesterday only, with no implied current reservation or channel',()=>{
  const input=makeInput('LUOPAN_CLOUD','',{sources:[source('LUOPAN_ORDER_DETAIL')],validStayedOrderSummary:{
    monthStart:'2026-12-01',throughDate:'2026-12-14',businessDate:today,validStayedOrderCount:121,
    pageCount:3,fetchedRowCount:128,statusCounts:{CHECKED_OUT:128,OTHER:0,IN_HOUSE:0},
    deduplicationBasis:'HMAC_INTERNAL_REGISTRATION_ID'}})
  assert.match(nativeOrderNotes(input)[0],/12-01 至 12-14.*退房 121 单/)
  input.snapshots[0].validStayedOrderSummary.statusCounts.OTHER=1
  assert.deepEqual(nativeOrderNotes(input),[])
})

function roomSnapshot(t, delta={}) {
  const dates=Array.from({length:15},(_,i)=>day(t+i*DAY).slice(5))
  const sold=dates.map((_,i)=>2+(delta[i]??0))
  const parsed=parseLuopanForecastTable({businessDate:day(t),secretKey:'sample-luopan-parser-only',
    rows:[['',...dates],['全部可售房',...sold.map(x=>20-x)],['已售房',...sold],['在住',...dates.map(()=>0)],
      ['示例大床房',...sold.map(x=>20-x)],['已售房',...sold]]})
  return {tenantId,hotelId,sourceSystem:'LUOPAN_CLOUD',sourceScopeFingerprint:'aabbccdd00112233',
    businessDate:day(t),observedAt:iso(t),businessDateBasis:'PMS_CONFIRMED',completeness:'COMPLETE',
    sources:['LUOPAN_BUSINESS_DATE','LUOPAN_ROOM_FORECAST','LUOPAN_PHYSICAL_INVENTORY']
      .map(sourceCode=>({sourceCode,completeness:'COMPLETE',observedAt:iso(t)})),
    overview:parsed.current,futureDaily:parsed.futureDaily,orders:null}
}

test('Luopan compares 15 verified stay dates across a year boundary without manufacturing order events',()=>{
  const t=Date.parse('2026-12-31T09:05:00+08:00')
  const before=roomSnapshot(t-2*HOUR),current=roomSnapshot(t,{0:-2,1:1,14:2})
  current.futureDaily.reverse()
  const hotel=makeInput('LUOPAN_CLOUD').hotel
  const history=pmsSources(hotel,[current,before],t)
  const orders=orderActivity(history,t)
  assert.deepEqual([orders.added,orders.cancelled,orders.net,orders.channels],[null,null,null,[]])
  const store={hotelCode,orders,channels:[],signals:[],pms:{observedAt:iso(t),businessDate:day(t),basis:'房态'},rooms:{}}
  const brief=storeBrief({...store,advice:advise(store,t)},t)
  assert.match(brief,/罗盘近两小时已售房态净变化（07:05–09:05）今日 -2 间夜，未来14天 \+3 间夜，合计 \+1 间夜/)
  assert.match(brief,/暂不能拆分新增与取消/)
  assert.doesNotMatch(brief,/订单间夜变更|新增 0|核对取消条款|aabbccdd|示例大床房/)
  assert.match(orderActivity([before,roomSnapshot(t)],t).basis,/今日 0 间夜，未来14天 0 间夜，合计 0 间夜/)
  assert.match(orderActivity([before,roomSnapshot(t,{0:-1,14:1})],t).basis,/今日 -1 间夜，未来14天 \+1 间夜，合计 0 间夜/)
  const changed={...hotel,pmsChangedAt:iso(t-HOUR)}
  assert.doesNotMatch(orderActivity(pmsSources(changed,history,t),t).basis,/净变化/)
})
test('Luopan stock changes reject incomplete or mixed calendars, authorization changes and duplicate baselines',()=>{
  const from=roomSnapshot(now-2*HOUR),end=roomSnapshot(now)
  for (const mutate of [
    r=>{r.tenantId='other'},r=>{r.hotelId='other'},r=>{r.sourceSystem='NEW_VENDOR'},
    r=>{r.forecastVerificationOnly=true},r=>{r.businessDate=day(now-DAY)},r=>{r.businessDateBasis='CALENDAR_FALLBACK'},
    r=>{r.sourceScopeFingerprint='aabbccdd00112234'},r=>{delete r.sourceScopeFingerprint},
    r=>{r.completeness='PARTIAL'},r=>{r.sources.pop()},r=>{r.sources.push(r.sources[1])},
    r=>{r.sources[0].observedAt=iso(now-DAY)},r=>{r.sources[1].completeness='PARTIAL'},r=>{r.sources[1].errorCode='FAILED'},
    r=>{r.overview.stayDate=day(now-DAY)},r=>{r.futureDaily.pop()},r=>{r.futureDaily[1]=r.futureDaily[0]},
    r=>{r.futureDaily[13].stayDate=day(now+15*DAY)},r=>{r.futureDaily[1].soldRooms=null},
    r=>{r.futureDaily[1].roomNights=3},r=>{r.overview.availableRooms=99},r=>{r.overview.ownUseRooms=-1},
    r=>{r.overview.soldRooms=r.overview.roomNights=1.5},r=>{r.overview.availableRooms++;r.overview.roomCount++},
    r=>{r.observedAt='2026-12-15T10:35:00'},r=>{r.observedAt='oops'}
  ]){
    for(const index of [0,1]){
      const pair=structuredClone([from,end])
      mutate(pair[index])
      assert.doesNotMatch(orderActivity(pair,now).basis,/净变化/,String(mutate))
    }
  }
  const other=roomSnapshot(now-HOUR)
  other.sourceScopeFingerprint='aaaa0000aaaa0000'
  const midnight=Date.parse('2026-12-16T00:35:00+08:00')
  for(const [pair,t] of [
    [[from,other,end],now],[[from,from,end],now],[[from,end,end],now],[[from,end],now+HOUR+1],
    [[from,end],now-1],[[roomSnapshot(now-2*HOUR-15*MIN-1),end],now],
    [[roomSnapshot(midnight-2*HOUR),roomSnapshot(midnight)],midnight],
  ])assert.doesNotMatch(orderActivity(pair,t).basis,/净变化/)
  assert.match(orderActivity([roomSnapshot(now-2*HOUR+15*MIN),end],now).basis,/净变化/)
})
test('Golden Swan counted events, parent orders, room orders and planned nights remain distinct; partial sources isolated',()=>{
  const input=makeInput('OTHER','金天鹅',{vendorKey:'OTHER:金天鹅',sources:['RESERVATIONS','ARRIVALS','CANCELLATIONS']
    .map(code=>source('GOLDEN_SWAN_NATIVE_'+code)),nativeOrders:{
      businessDate:today,observedAt,dateBasis:'SHANGHAI_CALENDAR_DATE',coverage:{createdFrom:today+' 00:00:00',
        createdThrough:today+' 12:35:00',plannedFrom:today,plannedThrough:'2027-06-15'},
      reservations:{createdOrders:2,activeRoomOrders:4,plannedRoomNights:6,roomOrdersByChannel:{
        CTRIP:{plannedRoomNights:2},'SECRET-NAME':{plannedRoomNights:4}}},
      arrivals:{registeredRoomOrders:3},cancellations:{events:3,affectedOrders:2},
    }})
  const notes=nativeOrderNotes(input)
  assert.match(notes[0],/预订单 2 单，有效 4 房单，计划 6 间夜/)
  assert.doesNotMatch(notes.join(' '),/SECRET-NAME/)
  assert.match(notes[1],/登记入住 3 房单，取消 3 次，涉及 2 母单/)
  input.snapshots[0].sources[0].completeness='PARTIAL'
  assert.equal(nativeOrderNotes(input).length,1)
  input.snapshots[0].nativeOrders.coverage.createdThrough='bad'
  assert.deepEqual(nativeOrderNotes(input),[])
})
test('native Zhuzhe cohorts retain the provider room-order unit, verified arrivals, and provider isolation',()=>{
  const item=filter=>({filter,unit:'ROOM_ORDER',from:today,through:today,observedAt,
    totals:{active:8,canceled:1,roomOrders:10,arrived:3},byChannel:{CTRIP:{active:8}}})
  const input=makeInput('OTHER','住哲云PMS',{vendorKey:'OTHER:住哲云pms',nativeContractVersion:1,nativeOrders:{
    provider:'OTHER:住哲云pms',date:today,unit:'ROOM_ORDER',daily:item('ORDER_DATE'),arrivals:item('ARRIVAL_DATE')}})
  assert.match(nativeOrderNotes(input)[0],/下单 10 房单.*有效 8.*携程8.*登记入住 3 房单/)
  input.snapshots[0].nativeOrders.arrivals.filter='ORDER_DATE'
  assert.doesNotMatch(nativeOrderNotes(input)[0],/登记入住/)
  input.hotel.pmsSystemName='金天鹅'
  assert.deepEqual(nativeOrderNotes(input),[])
})
test('016 uses verified channel aggregates only, no output if unsupported or provider batch delayed',()=>{
  const input=makeInput('OTHER','住哲（旅智云）',{source:'ZHUZHE_016_REALTIME',hotelCode:'016',orderActivity:{
    observedAt,byChannel:{MEITUAN:{active:7,canceled:1,arrived:3}},arrivalsVerified:false}})
  input.hotel.hotelCode='016'
  assert.match(nativeOrderNotes(input)[0],/有效 7 房单.*美团7.*已取消 1 房单/)
  assert.doesNotMatch(nativeOrderNotes(input)[0],/登记入住/)
  input.snapshots[0].orderActivity.observedAt=iso(now-2*HOUR)
  assert.deepEqual(nativeOrderNotes(input),[])
  assert.deepEqual(nativeOrderNotes(makeInput('NEW_VENDOR')),[])
})
