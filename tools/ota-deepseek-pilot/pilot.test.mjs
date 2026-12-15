import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,writeFileSync,readdirSync,rmdirSync,unlinkSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {assess,minute,hour,slot,readRound,sites} from './analysis.mjs'
import {enroll,confirm} from './enroll.mjs'
import {decide,validateDecision,send,MODEL} from './deepseek.mjs'
import {fingerprintWeComWebhook} from './wecom-group-robot.mjs'
import {execute,compose,replay,enrich} from './runner.mjs'

const path=dirname(fileURLToPath(import.meta.url))
const base=Date.parse('2026-12-15T09:06:00+08:00')
const url='https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key='+'W'.repeat(32)
const apiKey='sk-'+'Z'.repeat(32)
const scope='a'.repeat(64),existing=['b'.repeat(64)],target=fingerprintWeComWebhook(url)
const settings={url,target,apiKey,scope,start:base-minute}
const response=o=>new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(o)}}]}))
const output={action:'LIST',question:'首图展示的房型是否与当前列表的最低可订房型一致？'}
function snapshot(t=base){
  const at=new Date(t).toISOString(),key=slot(t),date=key.slice(0,10)
  const pms={rooms:50,available:30,revenue:2400,adr:120,revpar:48,occ:40,sold:20}
  const when=new Date(t-8*minute).toISOString()
  const metric=(id,value,peer)=>({id,value,peer,source:'MEITUAN_LIVE',unit:id==='PAID_ORDER_COUNT'?'ORDERS':'PEOPLE',
    businessDate:date,rank:12,rankTotal:20,collectedAt:at,freshness:'FRESH',sourceUpdatedAt:when})
  const channel=platform=>({platform,at,sameSnapshot:true,coverage:{expected:3,success:3},status:'FRESH',
    attempt:{slotKey:key,status:'SUCCESS',finishedAt:at},metrics:platform==='MEITUAN'?
    [metric('BROWSE_UV',30,80),metric('EXPOSURE_UV',450,500),metric('PAID_ORDER_COUNT',1,3)]:
    [{...metric('APP_VISITORS',15,30),source:'CTRIP_LIVE_VISITORS',sourceUpdatedAt:null,freshness:'COLLECTION_TIME_ONLY'}]})
  return {at,slot:key,delivery:false,errors:[],stores:Object.keys(sites).map(code=>({code,aligned:true,
    pms:{...pms,businessDate:date,observedAt:at,notes:'SECRET_STRIP'},audit:Object.keys(pms).map(k=>[k,'OK']),
    channels:sites[code].map(channel)}))}
}
function workspace(t){
  const dir=mkdtempSync(join(path,'test-pilot-'))
  t.after(()=>{for(const file of readdirSync(dir))unlinkSync(join(dir,file));rmdirSync(dir)})
  return dir
}
function put(dir,when,s=snapshot(when)){
  const key=slot(when)+(when%hour===6*minute?'06':'24')
  writeFileSync(join(dir,key+'-'+when+'.json'),JSON.stringify(s))
}
const config=(dir,t)=>({settings,now:()=>t,source:dir,state:dir,getGroups:()=>existing,currentSeal:()=>scope,
  model:a=>decide(a,null),deliver:async()=> 'DELIVERED'})
test('rejects a store or data source outside the agreed scope',()=>{
  const s=snapshot()
  s.stores[0].code='001'
  assert.throws(()=>readRound(s),/INVALID_SCOPE/)
  const q=snapshot()
  q.stores[0].channels.push(q.stores[1].channels[0])
  assert.throws(()=>readRound(q),/INVALID_CHANNEL/)
  q.delivery=true
  assert.throws(()=>readRound(q),/INVALID_SLOT/)
})
test('missing data, stale sources, invalid PMS and true zero are distinct',()=>{
  const s=snapshot()
  s.stores[0].audit[0][1]='UNKNOWN'
  s.stores[1].channels[0].sameSnapshot=false
  const m=s.stores[2].channels[0].metrics
  m[0].sourceUpdatedAt=new Date(base-31*minute).toISOString()
  m[1].value=null
  m[2].value=0
  const [ct,mt,both]=readRound(s)
  assert.equal(ct.pms,null)
  assert.equal(mt.channels.MEITUAN.quality,'MISSING')
  assert.equal(both.channels.MEITUAN.rows.BROWSE_UV,undefined)
  assert.equal(both.channels.MEITUAN.rows.EXPOSURE_UV.value,null)
  assert.equal(both.channels.MEITUAN.rows.PAID_ORDER_COUNT.value,0)
})
test('relative growth and time alignment; no visitor rank converted to exposure',()=>{
  const old=readRound(snapshot())
  const raw=snapshot(base+2*hour)
  const m=raw.stores[1].channels[0].metrics[1]
  m.value=495;m.peer=650;m.gap=-35
  const rows=readRound(raw),a=assess(rows[1],old[1])
  assert.equal(a.facts.metrics.EXPOSURE_UV.previous.gap,-20)
  assert.equal(enrich(a).length,1)
  assert.equal(assess(rows[1],old[2]).facts.metrics.EXPOSURE_UV.previous,null)
  assert.equal(assess(rows[0],old[0]).ideas[0],'STAMP')
  assert.deepEqual(assess(rows[0],old[0]).facts.metrics,{})
  assert.ok(!Object.hasOwn(a.facts.metrics,'PAY_ORDER_CNT_UV'))
  m.rankTotal=25
  assert.equal(assess(readRound(raw)[1],old[1]).facts.metrics.EXPOSURE_UV.previous,null)
})
test('synthetic model request excludes identifiers, source strings and older notes',async()=>{
  const row=readRound(snapshot(base+2*hour))[1],last=readRound(snapshot())[1]
  last.pms.extra='SECRET_STRIP'
  last.action='SECRET_STRIP'
  let seen
  const d=await decide(assess(row,last),apiKey,async(endpoint,opt)=>{
    seen=[endpoint,opt]
    return response(output)
  })
  assert.equal(d.mode,'MODEL')
  assert.equal(seen[0],'https://api.deepseek.com/chat/completions')
  assert.equal(seen[1].redirect,'error')
  const req=JSON.parse(seen[1].body)
  assert.equal(req.model,MODEL)
  assert.equal(req.response_format.type,'json_object')
  assert.doesNotMatch(seen[1].body,/SECRET_STRIP|归来|009|sk-Z|webhook|解放路|语舍|2026-12-15/)
})
test('rejects unsupported actions, links and injected instructions, falls back without sending a second request',async()=>{
  const a=assess(readRound(snapshot())[1])
  assert.throws(()=>validateDecision(output,['SAMPLE']))
  for(const question of ['首图是否适合？https://invalid.example','是否立即联系运营人员直接降价并更换首图？']){
    assert.throws(()=>validateDecision({...output,question},a.ideas))
  }
  for(const fetchImpl of [async()=>response({...output,debug:'x'}),async()=>new Response('bad'),async()=>{throw Error('timeout')}]){
    assert.equal((await decide(a,apiKey,fetchImpl)).mode,'RULE')
  }
})
test('refuses known robots, wrong scope, missing group inventory, changed destination before any call',async(t)=>{
  const dir=workspace(t);put(dir,base)
  let calls=0
  const cfg={...config(dir,base+2*minute),model:async()=>{calls++}}
  for(const arg of [{getGroups:()=>[target]},{getGroups:()=>[]},{currentSeal:()=>''},{settings:{...settings,target:scope}},
    {settings:{...settings,url:url.replace('key=W','key=%57')}}]){
    await assert.rejects(execute({...cfg,...arg}))
  }
  assert.equal(calls,0)
})
test('requires a single neutral challenge after the mock API call; rejects wrong or expired confirmations',async()=>{
  let code,probes=0,sends=0
  const options={url,apiKey,groups:()=>existing,scope:()=>scope,
    model:async a=>{probes++;return decide(a,apiKey,async()=>response(output))},
    deliver:async (text,o)=>send(text,o,async(_,opt)=>{
      const p=JSON.parse(opt.body)
      sends++;code=p.text.content.match(/[0-9]{6}/)[0]
      assert.doesNotMatch(p.text.content,/房费|可售|归来|语舍|解放路/)
      assert.deepEqual(p.text.mentioned_list,[])
      return Response.json({errcode:0,errmsg:'ok'})
    })}
  await assert.rejects(enroll({...options,groups:()=>[target]}))
  assert.equal(probes,0)
  const record=await enroll(options)
  assert.equal(sends,1)
  assert.equal(probes,1)
  assert.throws(()=>confirm(record,'000000'))
  assert.throws(()=>confirm(record,code,record.issued+300000))
  assert.deepEqual(confirm(record,code,record.issued+1),{url,target,scope,apiKey,start:record.issued+1})
})
test('two concurrent invocations, catch-up and ambiguous receipts do not duplicate any delivery',async(t)=>{
  const dir=workspace(t);put(dir,base)
  const cfg=config(dir,base+2*minute)
  let count=0
  cfg.deliver=async()=>{count++;return 'AMBIGUOUS'}
  await Promise.all([execute(cfg),execute(cfg)])
  put(dir,base+18*minute)
  await execute({...cfg,now:()=>base+19*minute})
  assert.equal(count,3)
  const receipt=readFileSync(join(dir,slot(base)+'-009.json'),'utf8')
  assert.doesNotMatch(receipt,/sk-|webhook|SECRET_STRIP/)
  assert.match(receipt,/AMBIGUOUS/)
})
test('only missing store catches up, out-of-window and expired trials have no network activity',async(t)=>{
  const dir=workspace(t),s=snapshot()
  s.stores[1].aligned=false
  put(dir,base,s)
  const r=await execute(config(dir,base+2*minute))
  assert.deepEqual(r.map(x=>x.at(-1)),['DELIVERED','WAIT_FOR_DATA','DELIVERED'])
  put(dir,base+18*minute)
  const r2=await execute(config(dir,base+19*minute))
  assert.deepEqual(r2,[['009','RULE','DELIVERED']])
  assert.deepEqual(await execute(config(dir,base+14*hour)),[])
  await assert.rejects(execute(config(dir,base+14*24*hour)),/TRIAL_ENDED/)
})
test('21h weekly summary uses one snapshot per day, labels missing dates',async(t)=>{
  const dir=workspace(t),sun=base+5*24*hour+12*hour
  put(dir,sun)
  const records=[]
  await execute({...config(dir,sun+2*minute),deliver:async text=>{records.push(text);return 'DELIVERED'}})
  assert.equal(records.length,3)
  for(const text of records)assert.match(text,/自然周 · 有效 1\/7 天/)
})
test('no model cost for timestamp-only sources, even when a key is set',async()=>{
  let calls=0
  const a=assess(readRound(snapshot())[0])
  const r=await decide(a,apiKey,async()=>{calls++;return response(output)})
  assert.equal(r.reason,'SOURCE_CLOCK_UNKNOWN')
  assert.equal(calls,0)
})
test('group changed after decision blocks the message in flight',async(t)=>{
  const dir=workspace(t);put(dir,base)
  let group=existing,sent=0
  const cfg={...config(dir,base+2*minute),getGroups:()=>group,
    model:async a=>{group=[target];return decide(a,null)},deliver:async()=>{sent++}}
  await assert.rejects(execute(cfg),/UNSAFE_GROUP/)
  assert.equal(sent,0)
})
test('no network on replay; all real or simulated briefs fit the pinned WeCom sender with stubbed transport',async()=>{
  const rounds=process.env.PILOT_FIXTURE?JSON.parse(readFileSync(process.env.PILOT_FIXTURE,'utf8')):[readRound(snapshot())]
  const original=globalThis.fetch
  let forbidden=0
  globalThis.fetch=async()=>{forbidden++;throw Error('unexpected network')}
  try{
    const output=await replay(rounds)
    assert.equal(output.length,rounds.length)
    for(const [i,batch] of rounds.entries())for(const row of batch){
      const a=assess(row,rounds[i-1]?.find(r=>r.code===row.code))
      const msg=compose(row,a,await decide(a,null))
      assert.ok(Buffer.byteLength(msg)<=1900)
      assert.equal(await send(msg,{url,target,existing},async()=>Response.json({errcode:0,errmsg:'ok'})),'DELIVERED')
    }
    assert.equal(forbidden,0)
  }finally{globalThis.fetch=original}
})
