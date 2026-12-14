import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createStoreForecastService } from '../../../tools/uat/ota-store-forecast.mjs'
import { cloudScopesForHotel, cloudProfileId } from '../../../tools/uat/ota-cloud-browser-policy.mjs'

const hotel = { tenantId:'10000000-0000-4000-8000-000000000001', hotelId:'20000000-0000-4000-8000-000000000005',
  hotelCode:'005', hotelName:'Test', pmsSystemCode:'LUOPAN_CLOUD' }
const scopes = cloudScopesForHotel({...hotel,availablePlatforms:['MEITUAN','CTRIP']})
const roster = scopes.map(s => ({key:cloudProfileId(s),code:hotel.hotelCode,platform:s.platformCode}))
const date = '2026-12-15'
const observedAt = date+'T15:07:11.155Z'
const verifiedAt = '2026-12-16T03:00:00.000Z'
const mt = roster.find(r => r.platform==='MEITUAN'), ct = roster.find(r => r.platform==='CTRIP')
const row = { date, hour:23, observedAt, uv:100, combined:10, exp:1200, paid:8, n:4,
  orders:1.3, estimatedDailyOrders:12, temp:-1.5, mm:0, arbitraryField:'private' }
const now = new Date('2026-12-16T12:00:00+08:00')
function setup(t) {
  const directory = mkdtempSync(join(tmpdir(),'forecast-test-'))
  t.after(()=>rmSync(directory,{recursive:true,force:true}))
  const write = (name,obj) => writeFileSync(join(directory,'forecast-'+name+'.json'), JSON.stringify(obj))
  const service = createStoreForecastService({directory,clock:()=>now})
  const view = args => service.view(hotel,{scopes,date,...args})
  return {view,write}
}

test('channel totals use verified close only and distinguish remaining vs full-day orders', t => {
  const {view,write} = setup(t)
  write('channels',{roster,rows:[{...row,...mt},{...row,...ct}],closes:[
    {...mt,date,verifiedAt,finalUv:114,finalPaid:9}, {...ct,date,verifiedAt,finalUv:100,finalOrders:14}],
    scores:[{code:'005',platform:'MEITUAN',score:84,n:10,captured:12,expected:12}]})
  const result = view()
  assert.equal(result.status,'ACTIVE')
  const [a,b] = result.channels
  assert.equal(a.latest.actualUv,14)
  assert.equal(a.latest.uvBias,-4)
  assert.equal(a.latest.actualOrders,1)
  assert.equal(a.latest.orderBias,0.3)
  assert.equal(a.score.score,84)
  assert.equal(a.latest.temp,-1.5)
  assert.equal(a.latest.mm,0)
  assert.equal(b.latest.actualUv,0)
  assert.equal(b.latest.paid,null)
  assert.equal(b.latest.exp,null)
  assert.equal(b.latest.orders,12)
  assert.equal(b.latest.actualOrders,14)
  assert.equal(b.latest.orderBias,-2)
  assert.equal(b.score.score,null)
  assert.equal(view({now:new Date(observedAt)}).channels[0].latest.actualUv,null)
  const brief = view({summary:true})
  assert.equal(brief.channels[0].rows.length,0)
  assert.equal(brief.channels[0].latest.uv,100)
  assert.equal(brief.pms.hours.length,0)
  assert.doesNotMatch(JSON.stringify(result),/private|arbitraryField|tenantSecret|[a-f0-9]{64}/)
})

test('profile, tenant, date, observed hour, platform and enabled scopes constrain results', t => {
  const {view,write} = setup(t)
  assert.equal(view().status,'UNAVAILABLE')
  write('channels',{roster,rows:[
    {...row,...mt,key:'unrelated'}, {...row,...mt,code:'001'}, {...row,...mt,platform:'CTRIP'},
    {...row,...mt,observedAt:'2026-12-14T15:07:00Z'}, {...row,...mt,hour:21}, {...row,...mt,uv:null},
    {...row,...ct,combined:null,estimatedDailyOrders:null}],
    closes:[{...ct,date,verifiedAt,finalUv:99,finalOrders:0}],scores:[]})
  assert.equal(view({scopes:[]}).status,'NOT_ENROLLED')
  assert.equal(view({scopes:scopes.map(s=>({...s,tenantId:'other'}))}).channels.length,0)
  assert.equal(view({scopes:scopes.filter(s=>s.platformCode==='MEITUAN')}).channels.length,1)
  const [a,b] = view().channels
  assert.equal(a.latest,null)
  assert.equal(b.latest.actualOrders,0)
  assert.equal(b.latest.actualUv,null)
  assert.equal(b.latest.orderBias,null)
  assert.equal(b.latest.remainingUv,null)
  write('channels',{})
  assert.equal(view().status,'UNAVAILABLE')
})

test('retained hourly rows yield a PMS forecast when the optional trial export is absent', t => {
  const {view,write} = setup(t)
  const point = (day,time,rooms) => [hotel.tenantId,hotel.hotelId,'2026-12-'+day,
    '2026-12-'+(time==='23'?day:day+1)+'T'+time+':01:00+08:00','LUOPAN_CLOUD','COMPLETE',50,rooms,50-rooms]
  write('pms',{points:[12,13,14,15].flatMap(d=>[point(d,'23',20),point(d,'00',d===15?21:22)])})
  const {pms,status} = view()
  assert.equal(status,'UNAVAILABLE')
  assert.equal(pms.currentPct,40)
  assert.equal(pms.predictedPct,44)
  assert.equal(pms.actualPct,42)
  assert.equal(pms.biasPp,2)
  assert.equal(pms.sampleDays,3)
})
