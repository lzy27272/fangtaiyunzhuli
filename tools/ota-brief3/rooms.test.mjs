import test from 'node:test'
import assert from 'node:assert/strict'
import { closureSummary, nightSummary } from './rooms.mjs'
import { sameDayRoomCounts, reconcileRoomNights } from '../uat/bieyanghong-night-audit.mjs'

const today = '2026-12-17', next = '2026-12-18', observedAt = today+'T01:00:00.000Z'
const room = {physicalRoomTypeCode:'PMS-R1', displayName:'大床房', physicalRoomCount:30,
  estimatedRoomNights:10, primaryAvailableRooms:20, forecastOverbookingCount:0, forecastMaintainingCount:0}
const snapshot = {sourceSystem:'MEITUAN_BIEYANGHONG', observedAt,
  completeness:'COMPLETE', businessDate:today,businessDateBasis:'PMS_CONFIRMED',
  sources:['ORDER','INVENTORY','REVENUE','ROOM_FORECAST'].map(s=>({
    sourceCode:'REPORT_'+s+'_11111111',observedAt,completeness:'COMPLETE'})),
  overview:{stayDate:today,roomNights:11,roomCount:30},physicalInventory:[room], roomForecast:[room],
  roomInventoryByDate:[{...room,stayDate:next,primaryAvailableRooms:0}]}
const code='OTA-'+'a'.repeat(24)
function example() {
  const close = {date:today,status:'CLOSED',basis:'BASIC_ROOM',closureCause:'MERCHANT_FULL',
    roomSwitchClosed:true,closureAt:today+'T00:56:00.000Z'}
  const product = {code,name:'大床房',roomLogChecked:true,days:[close,{...close,date:next}]}
  const inventory = {platformCode:'MEITUAN',observedAt,status:'COMPLETE',products:[product],covered:[today,next]}
  const roomConfig = {mappings:[{platformCode:'MEITUAN',roomCode:'PMS-R1',productCode:code}],
    tags:[{roomCode:'PMS-R1',labels:['热销']}]}
  return {pms:structuredClone(snapshot), inventory, roomConfig}
}

test('merchant marks full and verified switch off are both required, availability by date',()=>{
  const input = example()
  const plain = closureSummary(input)
  assert.deepEqual(plain,{checked:1,total:1,items:[{name:'大床房',dates:[today,next],
    cause:'MERCHANT_FULL',availableDates:[today],hot:true}]})
  for (const patch of [{roomSwitchClosed:false},{basis:'PRODUCT'},{closureAt:null},
    {closureAt:today+'T01:01:00.000Z'},{closureCause:null,merchantFullAt:observedAt}]) {
    const input=example()
    Object.assign(input.inventory.products[0].days[0],patch)
    assert.equal(closureSummary(input).items.find(x=>x.dates.includes(today)).cause,'CLOSED')
  }
  input.inventory.products[0].roomLogChecked=false
  assert.equal(closureSummary(input).checked,0)
  assert.equal(closureSummary(input).items[0].cause,'CLOSED')
})

test('log coverage is separate from current closure, unavailable dates do not imply closure',()=>{
  const input=example()
  const product=input.inventory.products[0]
  product.days=[{date:today,basis:'BASIC_ROOM',status:'UNKNOWN',lastClosure:{cause:'MERCHANT',at:observedAt}},
    {date:next,status:'SOLD_OUT',available:0}]
  assert.deepEqual(closureSummary(input),{checked:1,total:1,items:[],partial:true})
  product.days=[{date:today,status:'CLOSED',closureCause:'MERCHANT'},
    {date:next,status:'CLOSED',closureCause:'AUTOMATIC'}]
  assert.deepEqual(closureSummary(input).items.map(x=>x.cause),['MERCHANT','AUTOMATIC'])
  product.days[1].updatedAt=today+'T00:00:00.000Z'
  assert.equal(closureSummary(input).items.length,1)
  product.days.push({date:today,status:'OPEN'})
  assert.deepEqual(closureSummary(input).items,[])
  input.inventory.products.push(product)
  assert.equal(closureSummary(input),null)
  for(const status of ['UNKNOWN','NOT_COVERED','LOGIN_REQUIRED']) {
    const failed=example()
    failed.inventory.status=status
    assert.equal(closureSummary(failed),null)
  }
})

test('exact distinct names only produce hints, never a confirmed PMS match or a hot tag',()=>{
  const input=example()
  input.roomConfig.mappings=[]
  const result=closureSummary(input).items[0]
  assert.deepEqual(result.nameMatchDates,[today])
  assert.deepEqual(result.availableDates,[])
  assert.equal(result.hot,false)
  input.pms.physicalInventory.push({...room,physicalRoomTypeCode:'PMS-R2'})
  assert.equal(closureSummary(input).items[0].nameMatchDates,undefined)
  const stale=example()
  stale.pms.observedAt=today+'T00:40:00.000Z'
  assert.deepEqual(closureSummary(stale).items[0].availableDates,[])
  stale.inventory.products[0].name='token-private'
  assert.doesNotMatch(JSON.stringify(closureSummary(stale)),/token|private|PMS-R1|OTA-|closureAt/)
})

test('009 business room nights and overnight occupancy reconcile without retaining guest data',()=>{
  const physical=[{...room,estimatedRoomNights:11}]
  const sameDay = sameDayRoomCounts([{orderNo:'private-order',orderStatus:'完成',roomCount:1,roomType:'大床房',
    estArriveTime:today+' 10:00:00',estDepatureTime:today+' 12:00:00'}],today)
  const pms=structuredClone(snapshot)
  const expected={nights:11,occupied:10,gap:1,roomType:'大床房',sameDayRooms:1}
  assert.deepEqual(nightSummary({pms,physical,sameDay}),expected)
  pms.roomNightReconciliation=reconcileRoomNights({overview:pms.overview,physical,forecast:pms.roomForecast,sameDay})
  assert.deepEqual(nightSummary({pms}),expected)
  pms.roomForecast[0].forecastMaintainingCount=1
  assert.equal(nightSummary({pms}).sameDayRooms,null)
  pms.roomNightReconciliation.occupied=9
  assert.equal(nightSummary({pms}),null)
})

test('009 aggregate-only reconciliation requires complete, aligned sources and calendar totals',()=>{
  const pms=structuredClone(snapshot)
  assert.deepEqual(nightSummary({pms}),{nights:11,occupied:10,gap:1,roomType:'房型待核',sameDayRooms:null})
  for (const patch of [{sources:pms.sources.slice(1)},{overview:{...pms.overview,roomCount:31}},
    {roomForecast:[]},{completeness:'PARTIAL'},{sourceSystem:'LUOPAN_CLOUD'},
    {businessDateBasis:'UNKNOWN'},{physicalInventory:[room,room]}]) {
    assert.equal(nightSummary({pms:{...pms,...patch}}),null)
  }
  pms.sources[0].observedAt=today+'T00:55:00.000Z'
  assert.equal(nightSummary({pms}),null)
})
