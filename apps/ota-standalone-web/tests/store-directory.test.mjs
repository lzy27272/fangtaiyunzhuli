import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

const rules = {}
runInNewContext(ts.transpileModule(readFileSync(new URL('../src/pages/directoryModel.ts',import.meta.url),'utf8'),{
  compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}
}).outputText,{exports:rules})
const {directoryReport, pmsStatus, classify}=rules
const date='2026-12-23'
const now=date+'T18:30:00+08:00'
const hotel={hotelCode:'010',hotelId:'store',tenantId:'tenant',collectionEnabled:true}
const store={...hotel,pms:{businessDate:date,observedAt:now,occ:0,revenue:0}}
const summary={hotel,monitor:{},wecom:{},incidents:[]}
const ready={tone:'ok',label:'正常'}

test('directory requires a unique authorized store and a matching business day',()=>{
  const data={date,now,stores:[store],group:{summary:store.pms,covered:1}}
  assert.equal(directoryReport(data,[hotel]).values.get('store').revenue,0)
  assert.throws(()=>directoryReport(data,[]),/门店范围/)
  assert.throws(()=>directoryReport(data,[{...hotel,lifecycleStatus:'DELETED'}]),/门店范围/)
  assert.throws(()=>directoryReport(data,[hotel,{...hotel,tenantId:'duplicate'}]),/门店范围/)
  assert.throws(()=>directoryReport({...data,stores:[store,store]},[hotel]),/门店范围/)
  assert.throws(()=>directoryReport({...data,now:'2026-12-23T16:01Z'},[hotel]),/营业日/)
  assert.equal(pmsStatus(store.pms,date,now),'')
  assert.equal(pmsStatus({...store.pms,businessDate:'2026-12-22'},date,now),'跨日')
  assert.equal(pmsStatus({...store.pms,observedAt:date+'T09:29:59Z'},date,now),'已过时')
  assert.equal(pmsStatus({...store.pms,observedAt:date+'T10:31Z'},date,now),'待核验')
  assert.equal(pmsStatus(undefined,date,now),'缺数')
})

test('paused and unconfigured sources remain distinct from failures and unknown reads',()=>{
  assert.equal(classify(summary,ready,ready,[]).state,'NORMAL')
  const paused={tone:'warning',label:'已暂停'}
  assert.equal(classify(summary,ready,paused,[]).state,'PAUSED')
  assert.equal(classify(summary,ready,{...paused,label:'未配置'},[]).state,'SETUP')
  assert.equal(classify({...summary,unavailable:true},ready,ready,[]).state,'UNKNOWN')
  assert.equal(classify({...summary,cloudReadError:true},ready,ready,[]).state,'UNKNOWN')
  const failure={platformCode:'MEITUAN',state:{tone:'error',label:'采集异常'}}
  const incident={sourceCode:'MEITUAN',status:'OPEN',type:'LOGIN'}
  const row=classify({...summary,incidents:[incident]},ready,paused,[failure])
  assert.equal(row.state,'FAULT')
  assert.equal(row.faults,1)
  assert.ok(row.flags.has('PAUSED'))
  assert.equal(classify({...summary,incidents:[incident]},ready,{tone:'error',label:'播报异常'},[failure]).faults,2)
  assert.equal(classify({...summary,incidents:[{...incident,status:'RESOLVED'}]},ready,ready,[]).state,'NORMAL')
})
