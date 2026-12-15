import {existsSync,lstatSync,readFileSync,writeFileSync,renameSync,mkdirSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {check,minute,hour,slot,readRound,assess,render,sites} from './analysis.mjs'
import {decide,verifyTarget,send} from './deepseek.mjs'

const input='/var/lib/sifangguan-ota/joint-pilot-20261215'
const groups='/var/lib/sifangguan-ota/wecom-configs.json'
const seal='/opt/sifangguan-ota/joint-pilot-20261215/scope.sha256'
const folder='/var/lib/sfg-deepseek-pilot'
const hours=[9,11,13,15,17,19,21]
function safeFile(p,max=1048576) {
  const st=lstatSync(p)
  check(st.isFile()&&st.nlink===1&&st.size<=max,'INVALID_FILE')
  return readFileSync(p,'utf8')
}
const json=p=>JSON.parse(safeFile(p))
export function directory(){
  const records=Object.values(json(groups))
  check(records.length>0&&records.every(r=>!r.enabled||r.endpointSha256),'GROUP_DIRECTORY_UNAVAILABLE')
  return records.map(r=>r.endpointSha256).filter(Boolean)
}
export function binding(){
  const hash=safeFile(seal,150).trim()
  check(/^[a-f0-9]{64}$/.test(hash),'SCOPE')
  return hash
}
function sampleAt(dir,t){
  const prefix=slot(t)
  const names=readdirSync(dir).filter(x=>x.startsWith(prefix)&&/^\d{4}-\d\d-\d\dT\d\d(?:06|24)-\d{13}\.json$/.test(x))
  const candidates=names.sort().reverse().map(n=>json(join(dir,n))).filter(s=>s.slot===prefix&&
    Date.parse(s.at)<=t&&t-Date.parse(s.at)<10*minute)
  if(!candidates.length)return null
  return readRound(candidates[0])
}
function getPrior(dir,row){
  const date=row.key.slice(0,10)
  const previous=slot(Date.parse(row.key+':00:00+08:00')-2*hour)
  const path=join(dir,previous+'-'+row.code+'.json')
  if(!previous.startsWith(date)||!existsSync(path))return null
  const saved=json(path)
  if(!saved.row?.pms || saved.row.key!==previous ||saved.row.code!==row.code)return null
  return {...saved.row,action:saved.delivery==='DELIVERED'?saved.action:null}
}
export function enrich(a){
  const warnings=[]
  // Require both relative growth gaps. Never notify another destination.
  for(const [id,m] of Object.entries(a.facts.metrics)){
    if(['EXPOSURE_UV','BROWSE_UV','APP_VISITORS'].includes(id)&&m.value>=100&&
      m.weeklyGap!=null&&m.weeklyGap<=-30&&m.previous?.gap!=null&&m.previous.gap<=-20){
      warnings.push((id==='EXPOSURE_UV'?'曝光':id==='BROWSE_UV'?'浏览':'访客')+'较上周同期的增幅落后同行'+(-m.weeklyGap)+'个百分点，本轮两小时增幅也落后同行。请复核排名及渠道限制。')
    }
  }
  return warnings
}
function periodSummary(row,dir){
  if(!row.key.endsWith('T21')||!row.pms)return []
  const date=row.key.slice(0,10),start=Date.parse(date+'T00:00:00Z'),end=new Date(start+24*hour)
  const p=row.pms
  const summaries=['当日复盘 · 截至本轮预计房费 '+p.revenue+' 元，待夜审核实。']
  const period=(n,label)=>{
    // Only one 21:00 snapshot per day. Never add intraday cumulative readings.
    const samples=[p]
    for(let i=1;i<n;i++){
      const path=join(dir,new Date(start-24*hour*i).toISOString().slice(0,10)+'T21-'+row.code+'.json')
      if(existsSync(path)){
        const prior=json(path).row
        if(prior?.code===row.code&&prior.pms)samples.push(prior.pms)
      }
    }
    const avg=k=>(samples.reduce((n,r)=>n+r[k],0)/samples.length).toFixed(2)
    summaries.push(label+' · 有效 '+samples.length+'/'+n+' 天，21 点预计房费日均 '+avg('revenue')+' 元，出租率日均 '+avg('occ')+'%。')
  }
  if(end.getUTCDay()===1)period(7,'自然周')
  if(end.getUTCDate()===1)period(new Date(start).getUTCDate(),'自然月')
  return summaries
}
export function compose(row,a,decision,summary=[]){
  const alerts=enrich(a)
  let result=[render(row,a,decision),...alerts,...summary].join('\n')
  if(Buffer.byteLength(result)>1900){
    const parts=[render(row,{...a,factors:[],review:a.review.slice(0,3)},decision),...alerts,...summary]
    result=parts.join('\n')
  }
  if(Buffer.byteLength(result)>1900){
    result=[render(row,{...a,factors:[],review:[]},decision),...alerts,'篇幅有限，复查数据请查看试点记录。'].join('\n')
  }
  check(Buffer.byteLength(result)<=1900&&!/https?:|@|[0-9]{9,}/i.test(result),'UNSAFE_TEXT')
  return result
}
function write(path,data) {
  const tmp=path+'.new'
  writeFileSync(tmp,JSON.stringify(data),{mode:0o600,flag:'wx'})
  renameSync(tmp,path)
}
export async function execute({now=Date.now,source=input,state=folder,settings,getGroups=directory,
  currentSeal=binding,model=decide,deliver=send}){
  const t=now(),key=slot(t)
  if(!hours.includes(Number(key.slice(-2)))||t%hour<6*minute||t%hour>=26*minute)return []
  check(Number.isSafeInteger(settings?.start)&&t>=settings.start&&t<settings.start+14*24*hour,'TRIAL_ENDED')
  const validate=()=>{
    check(currentSeal()===settings.scope && slot(now())===key && now()%hour<26*minute &&
      now()<settings.start+14*24*hour,'SCOPE_CHANGED')
    const existing=getGroups()
    verifyTarget(settings.url,settings.target,existing)
    return existing
  }
  validate()
  const batch=sampleAt(source,t)
  if(!batch)return []
  if(!existsSync(state))mkdirSync(state,{mode:0o700})
  check(lstatSync(state).isDirectory(),'INVALID_STATE')
  const status=[]
  for(const row of batch){
    const path=join(state,key+'-'+row.code+'.json')
    if(existsSync(path))continue
    if(!row.pms||!Object.values(row.channels).some(c=>c.quality!=='MISSING')){
      status.push([row.code,'WAIT_FOR_DATA'])
      continue
    }
    const a=assess(row,getPrior(state,row))
    validate()
    // Durable claim before any network I/O. A timeout cannot cause an automatic duplicate.
    try{writeFileSync(path,JSON.stringify({key,code:row.code,delivery:'CLAIMED'}),{flag:'wx',mode:0o600})}
    catch(err){if(err.code==='EEXIST')continue;throw err}
    let receipt={row,delivery:'UNCONFIRMED'}
    try{
      const decision=await model(a,settings.apiKey)
      const text=compose(row,a,decision,periodSummary(row,state))
      const existing=validate()
      receipt.action=decision.action
      receipt.mode=decision.mode
      receipt.reason=decision.reason
      receipt.delivery=await deliver(text,{url:settings.url,target:settings.target,existing})
    }catch{receipt.delivery='UNCONFIRMED'}
    write(path,receipt)
    status.push([row.code,receipt.mode,receipt.delivery])
  }
  return status
}
export async function replay(rounds){
  const history=new Map(),texts=[]
  for(const rows of rounds){
    const out=[]
    for(const row of rows){
      check(Object.hasOwn(sites,row.code),'SCOPE')
      const a=assess(row,history.get(row.code)),decision=await decide(a,null)
      out.push(compose(row,a,decision))
      history.set(row.code,{...row,action:decision.action})
    }
    texts.push(out.join('\n\n────────────────────────\n\n'))
  }
  return texts
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    if(process.argv[2]==='replay'){
      const previews=await replay(json(process.argv[3]))
      console.log('试点回放 · 仅使用已核验汇总及本地规则 · 未调用外部模型 · 未发群消息\n')
      console.log(previews.reverse().join('\n\n══════════════════════════════\n\n'))
    }else if(process.argv[2]==='scheduled'){
      const settings=json(join(process.env.CREDENTIALS_DIRECTORY,'trial.json'))
      if(Date.now()>=settings.start+14*24*hour)console.log('END_OF_TRIAL')
      else console.log('PILOT',JSON.stringify(await execute({settings})))
    }else throw Error('NO_MODE')
  }catch{console.error('PILOT_CHECK_FAILED');process.exitCode=1}
}
