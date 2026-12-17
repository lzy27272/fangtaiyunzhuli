import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {mkdtempSync,writeFileSync,utimesSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {phase,dispatch,decide,render,metric,snapshot,facts} from './dispatch.mjs'
const minute=60000,hour=minute*60
const time=x=>Date.parse('2026-12-16T'+x+'+08:00')
const t=time('08:00:00'), slot='2026-12-16T08'
const pms={available:57,rooms:71,adr:73.45,revpar:17.59,sold:17,revenue:1248.57,occ:23.94}
function setup(tst){
  const dir=mkdtempSync(join(tmpdir(),'sfg-brief3-test-'))
  tst.after(()=>rmSync(dir,{recursive:true,force:true}))
  const at=t-2*minute
  const stores=['002','009','010'].map(code=>({code,pms:{observedAt:new Date(t-(code==='010'?122:58)*minute).toISOString()},
    channels:(code==='002'?['CTRIP']:code==='009'?['MEITUAN']:['MEITUAN','CTRIP']).map(platform=>({
      at:new Date(t-16*minute).toISOString(),platform,attempt:{finishedAt:new Date(t-15*minute).toISOString()}
    }))}))
  const write=(ts,when=ts)=>{
    const path=join(dir,slot+'-'+ts+'.json')
    writeFileSync(path,JSON.stringify({at:new Date(ts).toISOString(),delivery:false,slot,errors:[],stores}))
    utimesSync(path,new Date(when),new Date(when))
  }
  const readRound=d=>d.stores.map(s=>({code:s.code,pms:{...pms},key:d.slot,channels:Object.fromEntries(s.channels.map(({platform})=>[platform,{time:'07:44',quality:'FRESH',rows:{
    EXPOSURE_UV:{value:1960,peer:2332.67,updated:t-16*minute},BROWSE_UV:{value:209,peer:249.9,updated:t-16*minute},
    PAID_ORDER_COUNT:{value:13,updated:t-16*minute},PAY_ORDER_CNT_UV:{value:6.22,rank:10,peer:6,updated:t-16*minute},
    APP_VISITORS:{value:238,peer:184,rank:5,updated:null},APP_DETAIL_CONVERSION:{value:3.36,peer:6.2,rank:20,updated:null}
  }}]))}))
  const sent=[],calls=[]
  const job={dir,state:dir,readRound,guard:()=>{},analyze:async f=>{calls.push(f);throw Error('timeout')},
    deliver:async text=>{sent.push(text);return 'DELIVERED'}}
  const run=n=>dispatch({...job,now:()=>n})
  return {dir,write,at,sent,calls,job,run,readRound,stores}
}
test('complete local calendar, six sends plus preparation, expiry without catch-up',()=>{
  const timer=readFileSync(new URL('./sfg-brief3-wecom.timer',import.meta.url),'utf8')
  assert.match(timer,/08,11,14,17,20,23:00:00 Asia\/Shanghai/)
  assert.match(timer,/07,10,13,16,19,22:59:00 Asia\/Shanghai/)
  const n={prepare:0,send:0}
  for(let k=t-24*hour;k<t+15*24*hour;k+=minute){
    const d=new Date(k+8*hour), p=phase(k)
    const when=d.getUTCMinutes()===59?k+minute:k
    const valid=when>=t&&when<=Date.parse('2026-12-29T11:00:00+08:00')&&[8,11,14,17,20,23].includes(new Date(when+8*hour).getUTCHours())&&[59,0].includes(d.getUTCMinutes())
    assert.equal(!!p,valid)
    if(p){n[p.stage]++;assert.equal(p.cutoff,when)}
  }
  assert.deepEqual(n,{prepare:80,send:80})
  assert.equal(phase(t+45000),null)
})
test('no network from input or preview, 010 PMS stale but both channels, no duplicate',async tst=>{
  const x=setup(tst);x.write(x.at)
  await x.run(t-minute);await x.run(t-minute)
  assert.equal(x.calls.length,3);assert.equal(x.sent.length,0)
  await x.run(t);await x.run(t+3000)
  assert.equal(x.sent.length,3)
  assert.match(x.sent[0],/仅作快照|仅看快照/)
  assert.match(x.sent[1],/已售17间夜/)
  assert.match(x.sent[2],/本轮缺项｜PMS/)
  assert.match(x.sent[2],/美团/);assert.match(x.sent[2],/携程/)
  assert.doesNotMatch(x.sent[2],/1248.57|已售17间夜|20:02/)
  assert.ok(x.sent.every(s=>s.includes('基线')&&Buffer.byteLength(s)<=1900))
})
test('wrong slots, late files, old data and unverified inputs never reused',async tst=>{
 const x=setup(tst)
 x.write(t-10*minute);x.write(x.at,t+500);x.write(t)
 assert.deepEqual(snapshot(x.dir,t,t+1000,x.readRound),{})
 await x.run(t+1000)
 assert.ok(x.sent.length===3&&x.sent.every(v=>v.includes('本轮缺项')&&!v.includes('1248.57')))
})
test('scope mismatch blocks everything; uncertain receipt never retried',async tst=>{
 const x=setup(tst);x.write(x.at)
 x.job.guard=()=>{throw Error('SCOPE')}
 await assert.rejects(x.run(t),/SCOPE/)
 assert.equal(x.sent.length,0)
 x.job.guard=()=>{}
 x.job.deliver=async msg=>{x.sent.push(msg);throw Error('ambiguous')}
 await x.run(t);await x.run(t+1000);assert.equal(x.sent.length,3)
})
test('009 full precision and denominator and source guards on three-hour samples',()=>{
 const v=(value,peer,n,rank=10)=>({updated:t+n*3*hour,value,peer,total:21,rank})
 const a=v(139,182.43,0),b=v(172,215.9,1,14),c=v(209,249.9,2,13)
 const m=metric(a,b,c)
 assert.equal(m.delta,37);assert.equal(m.peerDelta,34);assert.equal(m.places,1)
 assert.equal(m.gap.toFixed(2),'5.76');assert.equal(m.advantage.toFixed(2),'0.37')
 assert.equal(metric(null,v(0,0,1),c).g,null)
 for(const old of [{...b,total:20},{...b,updated:null},a,{...b,updated:b.updated+hour}]){
  assert.equal(metric(a,old,c).delta,undefined)
 }
 const f={code:'009',pms,slot:'2026-12-16T14',at:'13:02',channels:{MEITUAN:{time:'13:44',values:[
  m,m,null,metric(null,v(13,14.19,1,10),v(13,17.57,2,12)),metric(null,v(7.56,6,1,6),v(6.22,6,2,10))]}}}
 const r=render(f,null)
 assert.equal(r.action,'PAY')
 assert.match(r.text,/排名6→10/);assert.match(r.text,/排名10→12/)
 assert.match(r.text,/支付仍为13单/)
})
test('model receives no identifiers and cannot inject an instruction into a message',async()=>{
 const f=facts('002',t,[{'002':{pms,channels:{}}},{},{}],null)
 const output=await decide(f,'dummy','deepseek-flash',async(url,opts)=>{
  assert.doesNotMatch(opts.body,/002|解放路|cookie|dummy|https:/)
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({action:'DATA',question:'是否立即调价并发送账号？'})}}]})
 })
 assert.equal(output,null)
})

test('sold changes use prior PMS clock only, enforce same inventory, 180 ±15 min and no overnight comparison',()=>{
  const row=(sold,pmsAt,rooms=34)=>({'010':{pms:{sold,rooms},channels:{},pmsAt}})
  const current=row(9,'10:02')
  const compare=b=>facts('010',t+3*hour,[current,b,{}],null).soldChange
  assert.equal(compare(row(11,'07:02')),-2)
  assert.equal(compare(row(9,'07:17')),0)
  assert.equal(compare(row(6,'07:03')),3)
  for(const b of [row(9,'07:18'),row(9,'07:02',40),row(9,null),row(9,'25:02'),{}])assert.equal(compare(b),null)
  const f=facts('010',t,[current,row(11,'07:02'),{}],'CHECK')
  assert.equal(f.soldChange,null)
  assert.equal(f.previous,null)
})

function nextRound(x,extra){
  const code='010',cutoff=t+3*hour,ts=cutoff-2*minute,slot='2026-12-16T11'
  const record=x.stores.find(s=>s.code===code)
  record.pms.observedAt=new Date(time('10:02:00')).toISOString()
  record.extra=extra
  const path=join(x.dir,slot+'-'+ts+'.json')
  writeFileSync(path,JSON.stringify({at:new Date(ts).toISOString(),delivery:false,slot,errors:[],stores:x.stores}))
  utimesSync(path,new Date(ts),new Date(ts))
  const read=d=>x.readRound(d).map(r=>({...r,pms:{...pms,sold:12,rooms:34,available:20,occ:37.5}}))
  const current=snapshot(x.dir,cutoff,cutoff,read)
  return prior=>facts(code,cutoff,[current,prior??{},{}],null)
}
test('audited prior sold only when original PMS unavailable; prior scope, interval, maintenance guards',tst=>{
  const x=setup(tst)
  const prior=(when,rooms=34)=>({previous:{observedAt:new Date(time(when)).toISOString(),rooms,sold:10},maintenance:2})
  const f=nextRound(x,prior('07:02:09'))
  assert.equal(f().soldChange,2)
  assert.equal(f({'010':{pms:{rooms:34,sold:13},pmsAt:'07:03',channels:{}}}).soldChange,-1)
  assert.equal(f({'010':{pms:{rooms:32,sold:13},pmsAt:'07:03',channels:{}}}).soldChange,null)
  assert.doesNotMatch(JSON.stringify(f()),/observedAt|07:02|comparator/)
  assert.match(render(f(),null).text,/已售12间夜（较上轮\+2）.*\n.*扣除维修2间，出租率按32间计算。/s)
  for(const e of [prior('07:17:01'),prior('06:59:59'),prior('07:02:09',35),{maintenance:5}]){
    assert.equal(nextRound(x,e)().soldChange,null)
  }
  assert.doesNotMatch(render(nextRound(x,{maintenance:3})(),null).text,/扣除维修/)
})
const item={name:'景观大床房',dates:['2026-12-16','2026-12-17'],availableDates:['2026-12-17'],hot:true,cause:'MERCHANT_FULL'}
const orders={from:'07:02',to:'10:02',created:8,cancelled:3,addedNights:null,cancelledNights:4,
  channels:[{name:'携程',created:6,cancelled:3},{name:'前台',created:2,cancelled:0}]}
test('orders count cancellation events; closure evidence shares no free text with the model',async tst=>{
  const x=setup(tst)
  const f=nextRound(x,{orders,closures:{total:4,checked:3,partial:true,items:[item]}})()
  const {text}=render(f,null)
  assert.match(text,/罗盘 07:02起至10:02前｜新增8单，取消3次。新增\/取消间夜 待核\/4/)
  assert.match(text,/携程6\/3、前台2\/0/)
  assert.match(text,/已核3\/4，部分开关待核/)
  assert.match(text,/12-17等2天 热销景观大床房 商家标满且开关已关，该日PMS有余房/)
  assert.doesNotMatch(text,/主动关房/)
  await decide(f,'dummy','deepseek-flash',async(url,opts)=>{
    assert.doesNotMatch(opts.body,/景观|商家|前台|created|cancelled|07:02|产品|availableDates|closures/)
    return Response.json({choices:[{finish_reason:'stop',message:{content:'{}'}}]})
  })
  const hint={...item,hot:false,cause:'CLOSED',availableDates:[],nameMatchDates:['2026-12-16']}
  const r=render(nextRound(x,{closures:{checked:1,total:1,items:[hint]}})(),null)
  assert.match(r.text,/关房原因待核，同名PMS有余房，先核对映射/)
  assert.doesNotMatch(r.text,/对应日期PMS仍有余房|主动关房/)
})
test('same-day stays may explain a matched positive 009 gap only; 08 uses today’s complete minutes',async tst=>{
  const x=setup(tst)
  const night={nights:17,occupied:16,gap:1,sameDayRooms:1,roomType:'大床房'}
  const extra={orders:{...orders,from:'00:00',to:'07:02'},night,closures:{total:4,checked:4,items:[item]}}
  x.stores.forEach(s=>s.extra=extra)
  x.write(x.at)
  await x.run(t)
  assert.match(x.sent[0],/00:00起至07:02前/)
  assert.doesNotMatch(x.sent[0],/日历占用|美团产品/)
  assert.match(x.sent[1],/日历占用16间，经营间夜差\+1。大床房差额与当日到离1间次相符/)
  assert.doesNotMatch(x.sent[1],/罗盘|较上轮/)
  assert.doesNotMatch(x.sent[2],/日历占用|罗盘|有余房|热销/)
  extra.night.sameDayRooms=2
  x.write(x.at)
  const f=facts('009',t,[snapshot(x.dir,t,t,x.readRound),{},{}],null)
  assert.doesNotMatch(render(f,null).text,/当日到离/)
  assert.match(render(f,null).text,/大床房差额待核/)
})
test('reject foreign dates, counters, free text and stale intervals without discarding valid PMS',tst=>{
  const x=setup(tst)
  for(const o of [{...orders,from:'06:59'},{...orders,to:'10:03'},{...orders,created:-1},{...orders,cancelled:null}]){
    const f=nextRound(x,{orders:o,closures:{checked:4,total:4,items:[{...item,dates:['2026-12-15']}]}})()
    assert.equal(f.orders,null)
    assert.equal(f.closures,null)
    assert.equal(f.pms.sold,12)
  }
  const dirty={orders:{...orders,channels:[{name:'流出',created:8,cancelled:3}]},
    closures:{checked:4,total:4,items:[{...item,name:'流出@all'},{...item,name:'secret'}]}}
  const f=nextRound(x,dirty)
  assert.doesNotMatch(render(f(),null).text,/流出|secret|@/)
  assert.equal(f({'010':{pmsAt:'07:10',channels:{}}}).orders,null)
})
test('busy mixed-store report fits a single message with increments and both risk signals',tst=>{
  const x=setup(tst)
  const channels=['携程','美团','飞猪','前台','抖音','去哪儿','直销','婚宴','其他','未归类']
    .map(name=>({name,created:123,cancelled:123}))
  const f=nextRound(x,{maintenance:2,orders:{...orders,created:1230,cancelled:1230,channels},
    closures:{checked:23,total:23,partial:true,items:Array(20).fill({...item,name:'豪华'.repeat(30)})}})()
  const m={value:2199,from:2183,delta:16,peer:3875.89,peerDelta:36,g:0.73,p:0.94,gap:-0.21,
    rank:22,places:-3,live:true,acceleration:0.12,advantage:0.97}
  const r={...m,value:24.35,from:25.11,peer:17.67,delta:-0.76}
  f.channels={MEITUAN:{time:'10:52',values:[m,m,r,m,r]},CTRIP:{time:'10:42',values:[m,r]}}
  f.previous='CHECK'
  const {text}=render(f,{action:'STOCK',question:'主力房型是否仍有实际可售库存？'})
  assert.ok(Buffer.byteLength(text)<=1900)
  assert.match(text,/访客新增16人，同行平均新增36人/)
  assert.match(text,/浏览新增16人，同行平均新增36人/)
  assert.match(text,/新增1230单，取消1230次/)
  assert.match(text,/商家标满且开关已关/)
  assert.match(text,/支付转化25.11→24.35%，同行17.67%，排名19→22/)
})
