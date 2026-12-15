import test from 'node:test'
import assert from 'node:assert/strict'
import { sameDayRoomCounts, reconcileRoomNights, roomNightNote } from '../../../tools/uat/bieyanghong-night-audit.mjs'

const day='2026-12-15'
const order={orderNo:'internal-only',roomType:'大床房',roomCount:1,orderStatus:'完成',
  estArriveTime:day+' 12:05:00',estDepatureTime:day+' 14:05:00'}
const fixture=(overnight=6,nights=7) => {
  const rows=[['大床房',29,overnight],['套房',8,2],['双床房',25,0],['亲子拼床房',9,2]]
    .map(([displayName,physicalRoomCount,estimatedRoomNights],i)=>({
      physicalRoomTypeCode:'type-'+i, displayName,physicalRoomCount,estimatedRoomNights,
      forecastOverbookingCount:0,forecastMaintainingCount:0}))
  return {overview:{roomNights:nights+4,roomCount:71,availableRooms:67-overnight},
    physical:rows.map((r,i)=>i===0?{...r,estimatedRoomNights:nights}:r),forecast:rows.slice().reverse(),
    sameDay:sameDayRoomCounts([order,{...order,orderNo:'second',orderStatus:'取消'},
      {...order,orderNo:'third',orderStatus:'NoShow'},
      {...order,orderNo:'fourth',estDepatureTime:'2026-12-16 10:12:00'}],day)}
}
test('same-day stays account for the 009 room-type difference without changing inventory',()=>{
  const data=fixture()
  const audit=reconcileRoomNights(data)
  assert.deepEqual(audit,{nights:11,occupied:10,gap:1,sameDayRooms:1,
    differences:[{roomType:'大床房',nights:7,occupied:6,gap:1}]})
  const snap={overview:data.overview,sourceSystem:'MEITUAN_BIEYANGHONG',completeness:'COMPLETE',roomNightReconciliation:audit}
  assert.match(roomNightNote(snap),/11 间夜.*10 间.*大床房.*1 间次/)
  assert.equal(roomNightNote({...snap,completeness:'PARTIAL'}),null)
  assert.equal(roomNightNote({...snap,sourceSystem:'LUOPAN_CLOUD'}),null)
  assert.equal(data.overview.availableRooms,61)
  assert.doesNotMatch(JSON.stringify(audit),/internal-only|12:05/)
  const triple=fixture(7,10)
  triple.sameDay=sameDayRoomCounts(['1','2','3'].map(orderNo=>({...order,orderNo})),day)
  assert.equal(reconcileRoomNights(triple).sameDayRooms,3)
  assert.equal(sameDayRoomCounts([{...order,orderNo:1234}],day).get('大床房'),1)
  assert.equal(sameDayRoomCounts([{...order,orderNo:1234},{...order,orderNo:'1234'}],day),null)
})
test('do not explain a mismatch by ambiguous orders, a different room type or overbooking',()=>{
  for (const candidate of [[order,order],[{...order,orderStatus:'待审核'}],[{...order,orderNo:''}],
    [{...order,estDepatureTime:order.estArriveTime}],[{...order,roomCount:0}],[{...order,roomType:'套房'}]]) {
    const s=fixture()
    s.sameDay=sameDayRoomCounts(candidate,day)
    assert.equal(reconcileRoomNights(s).sameDayRooms,null)
  }
  const f=fixture()
  f.forecast.at(-1).forecastOverbookingCount=1
  assert.equal(reconcileRoomNights(f).sameDayRooms,null)
  assert.equal(reconcileRoomNights({...f,physical:f.physical.slice(1)}),null)
  assert.equal(reconcileRoomNights({...f,overview:{roomNights:10,roomCount:71}}),null)
  assert.equal(reconcileRoomNights(fixture(6,6)),null)
})
