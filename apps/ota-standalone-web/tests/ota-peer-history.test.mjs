import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLOUD_PILOTS, cloudProfileId } from '../../../tools/uat/ota-cloud-browser-policy.mjs'
import { createCloudBrowserManager } from '../../../tools/uat/ota-cloud-browser.mjs'
import { compareRounds, createPeerHistory, peerChange, peerKey } from '../../../tools/uat/ota-peer-history.mjs'
import { matchesPeerResponse, verifyPeerBoards } from '../../../tools/uat/ota-peer-boards.mjs'

const pilot = CLOUD_PILOTS.find(p => p.platformCode === 'MEITUAN')
const { tenantId, hotelId, platformCode, poiId, partnerId, propertyName } = pilot
const binding = { state:'READY',poiId,partnerId,propertyName }
const day = '2026-09-02'
const at = hour => day + 'T' + String(hour).padStart(2,'0') + ':25:00+08:00'
const rootFor = t => {
  const dir = mkdtempSync(join(tmpdir(),'ota-peer-'))
  t.after(()=>rmSync(dir,{ recursive:true,force:true }))
  return dir
}
const enable = root => writeFileSync(join(root,'peer-monitor.json'),JSON.stringify({profiles:[peerKey(pilot,binding)]}),{mode:0o600})
const row = (value, own=false, id=own?poiId:'123456') => ({
  poiId:id,name:own?'本店':'同名酒店',own,model:'direct',ranks:[1,1,1,1],totals:[2,2,2,2],
  exposure:{value},browse:{value},paid:{value}
})
const round = (hour,n) => ({hour,day,series:hour%2?'joint':'regular',capturedAt:at(hour),sourceUpdatedAt:at(hour),
  algorithm:'relative-v2',rows:[row(100,true),row(n)]})

test('exact adjacent periods only, conservative ranges, no stale carry-forward or invented growth',()=>{
  const data = [round(10,0),round(11,230),round(12,3),round(14,2),round(18,300),round(20,345)]
  const changed = compareRounds(data).map(s=>s.rows[1].browse)
  assert.deepEqual(changed.map(c=>c.delta),[null,null,3,-1,null,45])
  assert.equal(changed[2].growth,null)
  assert.equal(changed[2].reason,'无基数')
  assert.equal(changed[3].reason,'数据回调待核')
  assert.equal(changed[5].growth,15)
  const interval = peerChange({value:null,range:[31,35]},{value:null,range:[29,32]})
  assert.deepEqual(interval.deltaRange,[-1,6])
  assert.equal(interval.growth,null)
  const old = round(10,1), current = round(12,5)
  for (const other of [{...old,day:'2026-09-01'},{...old,series:'joint'},{...old,algorithm:'old'},
    {...old,rows:[row(10,true,'789'),row(2)]},{...old,rows:[row(10,true),row(2,false,'789')]}]) {
    assert.equal(compareRounds([other,current])[1].rows[1].paid.delta,null)
  }
  old.rows[1].model='rounded5'
  const changedModel = compareRounds([old,current])[1].rows[1]
  assert.equal(changedModel.paid.delta,null)
  assert.equal(changedModel.browse.delta,4)
})

test('only scoped live UI responses are accepted, including query uniqueness, day and frame',()=>{
  const frame = {}
  const url = 'https://eb.meituan.com/api/v1/ebooking/business/peer/rank/data/detail?dateRange=0&rankType=P_LL&startDate=20260902&endDate=20260902&poiId='+poiId+'&partnerId='+partnerId
  const accepts = (u,f=frame) => matchesPeerResponse({url:()=>u,request:()=>({method:()=>'GET',frame:()=>f})},frame,binding,day,'P_LL')
  assert.equal(accepts(url),true)
  assert.equal(accepts(url,{}),false)
  for(const wrong of [url+'&poiId='+poiId,url+'2',url.replace('20260902','20260901'),url.replace('Range=0','Range=1'),
    url.replace('P_LL','P_ZH'),url.replace('eb.meituan','other.meituan')]) assert.equal(accepts(wrong),false)
})
const summary = {poiId,peerCnt:'2',peerRankResult:['曝光','浏览','浏览转化','支付转化'].map(metric=>({metric,rank:'1'}))}
const board = aiMetricName => ({aiMetricName,roundRanks:[{poiId,poiName:propertyName,rank:1,percent:100},
  {poiId:'123456',poiName:'测试门店',rank:2,percent:50}]})
const traffic = {peerRankData:[board('P_LL_EXPOSE'),board('P_LL_VIEW')]}
test('owner rank and cohort cross-check, missing conversion does not suppress valid traffic',()=>{
  assert.equal(verifyPeerBoards(binding,summary,traffic,null).fields.length,2)
  for(const wrong of [{...summary,poiId:'123456'},{...summary,peerCnt:'3'},
    {...summary,peerRankResult:summary.peerRankResult.map(r=>({...r,rank:'2'}))}])
    assert.throws(()=>verifyPeerBoards(binding,wrong,traffic,null))
  const changed = structuredClone(traffic)
  changed.peerRankData[1].roundRanks[1].poiId='555'
  assert.throws(()=>verifyPeerBoards(binding,summary,changed,null))
})
test('private allowlist, binding changes, retries and date isolation survive restart',t=>{
  const root = rootFor(t)
  const h = createPeerHistory(root)
  const write = s=>h.record(pilot,binding,s)
  assert.equal(write(round(10,1)),false)
  enable(root)
  assert.equal(write({...round(10,3),issue:'缺榜'}),true)
  assert.equal(write(round(10,2)),true)
  assert.equal(write(round(10,10)),false)
  assert.equal(write(round(12,4)),true)
  const fresh = createPeerHistory(root)
  assert.equal(fresh.view(pilot,binding,day).peerMonitor.snapshots[1].rows[1].browse.delta,2)
  assert.deepEqual(fresh.view(pilot,{...binding,partnerId:partnerId+'1'},day),{})
  assert.deepEqual(fresh.view({...pilot,tenantId:'50000000-0000-4000-8000-000000000002',store:{code:'A',name:'A'}},binding,day),{})
  assert.deepEqual(fresh.view(pilot,binding,'2026-09-03').peerMonitor.snapshots,[])
  assert.equal(fresh.view(pilot,binding,'../').peerMonitor.snapshots.length,0)
})
test('Meituan status follows the current binding and allowlist without fetching boards or history',async t=>{
  const root = rootFor(t)
  const { enabled } = createPeerHistory(root)
  const manager = createCloudBrowserManager({root,peerHistory:{enabled},inspect:async()=>binding,
    launch:async()=>({page:{frames:()=>[]},context:{on(){},async close(){}}})})
  t.after(()=>manager.closeAll())
  const run=(action,extra={})=>manager.execute({tenantId,hotelId,platformCode,actorId:'90000000-0000-4000-8000-000000000001',action,...extra})
  enable(root)
  assert.equal((await run('status')).peerMonitorEnabled,false)
  const {sessionId}=await run('open')
  await run('inspect',{sessionId})
  await run('close',{sessionId})
  const status = await run('status')
  assert.equal(status.peerMonitorEnabled,true)
  assert.equal('peerMonitor' in status,false)
  writeFileSync(join(root,'peer-monitor.json'), JSON.stringify({profiles:[]}))
  assert.equal((await run('status')).peerMonitorEnabled,false)
  const ctrip = CLOUD_PILOTS.find(p=>p.platformCode==='CTRIP')
  const other = await run('status',{tenantId:ctrip.tenantId,hotelId:ctrip.hotelId,platformCode:'CTRIP'})
  assert.equal('peerMonitorEnabled' in other,false)
})
test('scheduled worker persists peer data alongside official history and isolates board failures',async t=>{
  const root = rootFor(t)
  enable(root)
  let clock = Date.parse(at(10))
  let reads=0
  const peerHistory = createPeerHistory(root,async()=>{
    if (++reads === 3) throw new Error('board unavailable')
    return {...verifyPeerBoards(binding,summary,traffic,null),boardTimes:[new Date(clock).toISOString()]}
  })
  const frame = {url:()=> 'https://eb.meituan.com/newhb-sub-app/data-center-pc/test'}
  const manager = createCloudBrowserManager({root,now:()=>clock,peerHistory,automaticCollection:true,
    jointProfiles:new Set([cloudProfileId(pilot)]),inspect:async()=>binding,
    launch:async()=>({page:{frames:()=>[frame]},context:{on(){},async close(){}}}),
    readForecast:async()=>({live:{period:'LIVE',businessDate:day,observedAt:new Date(clock).toISOString(),
      sourceUpdatedAt:new Date(clock).toISOString(),exposure:100,browse:20+4*reads,paid:1}}),
    collect:async()=>{throw Error('unavailable')},readReviews:async()=>{throw Error('unavailable')} })
  t.after(()=>manager.closeAll())
  const run=(action,extra={})=>manager.execute({tenantId,hotelId,platformCode,actorId:'90000000-0000-4000-8000-000000000001',action,...extra})
  const {sessionId}=await run('open')
  await run('inspect',{sessionId})
  await run('close',{sessionId})
  for(const hour of [10,12,13]) {
    clock=Date.parse(at(hour))
    await manager.autoTick()
  }
  const history = await run('metric-history',{businessDate:day})
  const snapshots=history.peerMonitor.snapshots
  assert.equal(history.live.length,3)
  assert.equal(snapshots.length,3)
  assert.deepEqual(snapshots.map(r=>r.series),['regular','regular','joint'])
  assert.equal(snapshots[1].rows[1].browse.delta,2)
  assert.equal(snapshots[1].rows[1].browse.growth,20)
  assert.equal(snapshots[2].rows.length,1)
  assert.ok(snapshots[2].issue)
  assert.equal(snapshots[2].rows[0].browse.delta,null)
  assert.equal(JSON.stringify(snapshots).includes('partnerId'),false)
  assert.equal(reads,3)
})
