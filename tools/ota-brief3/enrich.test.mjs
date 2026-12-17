import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {readPmsMetrics,operatingRooms} from '../uat/operations/revenue.mjs'
import {auditPms,pilotExtra,scanRooms} from './enrich.mjs'
import {readRound,sites} from './validate.mjs'
const date='2026-12-17'
const local=t=>date+'T'+t+'+08:00'
const eta=Date.parse(local('17:00:00'))
const source=(extra={},t='16:02:49')=>({
  tenantId:'trial',hotelId:'hotel',sourceScopeFingerprint:'0123456789abcdef',
  sourceSystem:'LUOPAN_CLOUD',businessDateBasis:'PMS_CONFIRMED',businessDate:date,observedAt:local(t),
  completeness:'COMPLETE',overview:{stayDate:date,roomCount:34,roomNights:21,soldRooms:21,maintainingRooms:1,
    ownUseRooms:0,roomFee:2100,availableRooms:12,occupancyRate:63.64,adr:100,revPar:61.76,...extra}
})
function record(code,s){
  const pms={...readPmsMetrics(s),observedAt:s.observedAt}
  return {code,pms,aligned:true,audit:auditPms(s,pms),channels:sites[code].map(platform=>({platform}))}
}
function checked(s){
  return readRound({stores:Object.keys(sites).map(k=>record(k,s)),slot:date+'T17',delivery:false,errors:[],
    at:local('16:55:00')}).find(x=>x.code==='010').pms
}
test('LuoPan occupancy requires confirmed denominator and preserves physical RevPAR',()=>{
  for(const [n,rate] of [[10,31.25],[12,37.5],[18,56.25]]){
    const s=source({roomNights:n,soldRooms:n,availableRooms:32-n,maintainingRooms:2,occupancyRate:rate,
      roomFee:100*n,revPar:Number((100*n/34).toFixed(2))})
    assert.equal(operatingRooms(s),32)
    const p=checked(s)
    assert.deepEqual([p.occ,p.rooms,p.revpar],[rate,34,s.overview.revPar])
  }
  for(const fields of [{maintainingRooms:null},{ownUseRooms:1},{soldRooms:22},{maintainingRooms:2},{occupancyRate:63.65}]){
    assert.equal(checked(source(fields)),null)
  }
  assert.equal(checked(source({adr:100.01})),null)
  assert.equal(checked(source({revPar:63.64})),null)
})
test('Only exact half-cent ADR ties accept the other midpoint convention',()=>{
  const base={roomCount:57,roomNights:34,soldRooms:34,maintainingRooms:0,availableRooms:23,
    roomFee:5270.17,occupancyRate:59.65,revPar:92.46,adr:155}
  assert.equal(checked(source(base)).adr,155)
  assert.equal(checked(source({...base,adr:155.01})).adr,155.01)
  assert.equal(checked(source({...base,roomFee:5270.18})),null)
  assert.equal(checked(source({...base,adr:154.99})),null)
  assert.equal(checked(source({...base,adr:155.02})),null)
})
test('Re-audit aligned previous sample, reject cross-hotel, stale and ambiguous history',()=>{
  const first=source({},'13:02:48'), last=source()
  const prior={slot:date+'T14',at:local('13:58:00'),delivery:false,errors:[],stores:[record('010',first)]}
  prior.stores[0].pms.occ=61.76
  prior.stores[0].audit[4][1]='DIFF'
  const run=(rows)=>pilotExtra({code:'010',history:[...rows,last],eta,prior,aligned:true,audit:record('010',last).audit})
  assert.equal(run([first]).previous.sold,21)
  assert.equal(run([first]).maintenance,1)
  for(const rows of [[],[first,first],[{...first,sourceScopeFingerprint:'new'}],[{...first,hotelId:'other'}],[source({},'12:01:00')]]){
    assert.equal(run(rows).previous,null)
  }
  prior.stores[0].aligned=false
  assert.equal(run([first]).previous,null)
})
test('Only one scoped inventory scan across both preparations, no stale reuse or raw payload',async t=>{
  const out=mkdtempSync(join(tmpdir(),'pilot3-'))
  t.after(()=>rmSync(out,{recursive:true,force:true}))
  let calls=0, now=eta-300000
  const opts={out,eta,clock:()=>now,code:'009',profileId:'p',seal:'a'.repeat(64),active:async()=>true,
    request:async dates=>{
      calls++
      return {profileId:'p',bindingKey:'OTA-'+'b'.repeat(24),platformCode:'MEITUAN',status:'COMPLETE',
        covered:dates,observedAt:new Date(now).toISOString(),products:[{name:'房型',days:[],private:'OMIT'}],raw:'OMIT'}
    }}
  const first=await scanRooms(opts)
  assert.equal(first.covered.length,15)
  now=eta-120000
  assert.deepEqual((await scanRooms(opts)).covered,first.covered)
  assert.equal(await scanRooms({...opts,seal:'c'.repeat(64)}),null)
  assert.equal(await scanRooms({...opts,code:'002'}),null)
  assert.equal(await scanRooms({...opts,profileId:'other'}),null)
  assert.equal(calls,1)
  for(const f of readdirSync(out))assert.doesNotMatch(readFileSync(join(out,f),'utf8'),/OMIT/)
  now=eta-300000
  assert.equal(await scanRooms({...opts,code:'010',active:async()=>false}),null)
  assert.equal(calls,1)
})
