// Six Beijing reports. The pre-hour producer owns all collection. This
// consumer has no collector, pricing, inventory or production broadcast API.
import {readFileSync, readdirSync, lstatSync, openSync, writeFileSync, fsyncSync, closeSync, existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
const minute=60000, hour=60*minute, start=1797314388963, end=start+14*24*hour
const local=t=>new Date(t+8*hour).toISOString()
const names={'002':'解放路','009':'归来','010':'语舍'}
const channels={'002':['CTRIP'],'009':['MEITUAN'],'010':['MEITUAN','CTRIP']}
const codes=Object.keys(names)
const slots=[8,11,14,17,20,23]
const first=Date.parse('2026-12-16T08:00:00+08:00')
const target='7bd53c6daf717621bdf872d618548242c39dbd9c683b2b9878c8b4fad12ae96b'
const hash=x=>createHash('sha256').update(x).digest('hex')
const assert=(v,m)=>{if(!v)throw Error(m)}
const keyOf=t=>local(t).slice(0,13)
const time=t=>local(t).slice(11,16)
export function phase(t){
  const next=t%hour>=59*minute
  const cutoff=Math.floor(t/hour)*hour+(next?hour:0)
  if(cutoff<first||cutoff>=end||!slots.includes((cutoff/hour+8)%24))return null
  if(next ? t>=cutoff-30000 : t>=cutoff+45000)return null
  return {cutoff,slot:keyOf(cutoff),stage:next?'prepare':'send'}
}
const safeRead=(file,max=1048576)=>{
  const s=lstatSync(file)
  assert(s.isFile()&&s.nlink===1&&s.size<=max,'FILE')
  return JSON.parse(readFileSync(file,'utf8'))
}
function writeOnce(path,obj){
  let fd
  try{fd=openSync(path,'wx',0o600)}catch(e){if(e.code==='EEXIST')return false;throw e}
  try{writeFileSync(fd,JSON.stringify(obj));fsyncSync(fd)}finally{closeSync(fd)}
  return true
}
function parsedNet(r,s){
  if(!r.pms||r.key.endsWith('T08')||typeof s.preview!=='string')return null
  const a=s.preview.match(/^罗盘近三小时已售房态净变化（(\d\d:\d\d)–(\d\d:\d\d)）今日 ([+-]?\d{1,4}) 间夜，未来14天 ([+-]?\d{1,4}) 间夜，合计 ([+-]?\d{1,4}) 间夜。/m)
  if(a&&+a[3]+ +a[4]===+a[5]&&a[2]===time(Date.parse(s.pms.observedAt)))return {today:+a[3],future:+a[4]}
  const n=s.preview.match(/^近三小时间夜 · 新增 (\d{1,5}) · 取消或减少 (\d{1,5}) · 净增 ([+-]?\d{1,5})（含未来入住）$/m)
  return n&&n[1]-n[2]===+n[3]?{net:+n[3]}:null
}
const clockMinute=s=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)
  ?Number(s.slice(0,2))*60+Number(s.slice(3)):NaN
const count=x=>Number.isSafeInteger(x)&&x>=0&&x<1e6
const optionalCount=x=>x===null||count(x)
const sources=['携程','美团','飞猪','前台','抖音','去哪儿','直销','婚宴','其他','未归类']
function ordersOf(o,slot,pmsAt){
  const start=clockMinute(o?.from),end=clockMinute(o?.to)
  const prev=(Number(slot.slice(-2))-3)*60
  if(!o||!pmsAt||o.to!==pmsAt||!(end>start)||
    !(slot.endsWith('T08')?start===0:start>=prev-60&&start<=prev))return null
  const {from,to,created,cancelled,addedNights,cancelledNights}=o
  if(![created,cancelled,addedNights,cancelledNights].every(optionalCount)||
    created===null&&cancelled===null||
    created===null&&addedNights!==null||cancelled===null&&cancelledNights!==null||
    created===0&&addedNights>0||cancelled===0&&cancelledNights>0)return null
  // Keep trustworthy totals even when the channel breakdown cannot be reconciled.
  const totals={from,to,created,cancelled,addedNights,cancelledNights,channels:[]}
  const rows=o.channels
  if(!Array.isArray(rows)||rows.length>sources.length||
    !rows.every(r=>sources.includes(r?.name)&&optionalCount(r.created)&&optionalCount(r.cancelled))||
    new Set(rows.map(r=>r.name)).size!==rows.length)return totals
  for(const k of ['created','cancelled']){
    const subtotal=rows.reduce((n,r)=>n+(r[k]??0),0)
    if(totals[k]===null?rows.some(r=>r[k]!==null):
      subtotal>totals[k]||rows.every(r=>r[k]!==null)&&subtotal!==totals[k])return totals
  }
  totals.channels=rows.map(({name,created,cancelled})=>({name,created,cancelled}))
  return totals
}
const roomName=s=>typeof s==='string'&&/^[\p{L}\p{N} ·【】（）()\[\]「」\-_.+]{1,60}$/u.test(s)&&
  !/\d{7}|https?|www\.|cookie|token|secret|webhook|bearer|住客|身份证|订单号|密码|账号|电话|验证码|微信|令牌/iu.test(s)&&s.trim()
  ?s.trim():null
const causes={MERCHANT:'主动关房',MERCHANT_FULL:'商家标满且开关已关',AUTOMATIC:'自动关房',CLOSED:'关房原因待核'}
function closuresOf(c,cutoff,pms){
  if(!count(c?.total)||!c.total||c.total>100||!count(c.checked)||c.checked>c.total||
    !Array.isArray(c.items)||c.items.length>c.total*4)return null
  const allowed=new Set(Array.from({length:15},(_,i)=>local(cutoff+i*24*hour).slice(0,10)))
  const items=[]
  for(const x of c.items){
    const matched=x?.nameMatchDates??[]
    if(typeof x?.cause!=='string'||!Object.hasOwn(causes,x.cause)||typeof x.hot!=='boolean'||
      !Array.isArray(x.dates)||!x.dates.length||x.dates.length>15||
      !x.dates.every(d=>allowed.has(d))||new Set(x.dates).size!==x.dates.length||
      !Array.isArray(matched)||matched.length>x.dates.length||!matched.every(d=>x.dates.includes(d))||
      !Array.isArray(x.availableDates)||x.availableDates.length>x.dates.length||
      !x.availableDates.every(d=>x.dates.includes(d))||new Set(x.availableDates).size!==x.availableDates.length)return null
    items.push({name:roomName(x.name)??'产品名待核',dates:[...x.dates].sort(),cause:x.cause,
      availableDates:pms?[...x.availableDates].sort():[],nameMatchDates:pms?[...matched].sort():[],hot:!!(pms&&x.availableDates.length&&x.hot)})
  }
  return {checked:c.checked,total:c.total,items,partial:c.partial===true}
}
function nightOf(n,pms){
  if(!pms||n?.nights!==pms.sold||!count(n.nights)||!count(n.occupied)||n.nights-n.occupied!==n.gap)return null
  return {nights:n.nights,occupied:n.occupied,gap:n.gap,roomType:roomName(n.roomType)??'房型待核',
    sameDayRooms:n.gap>0&&n.sameDayRooms===n.gap?n.gap:null}
}
// Use the latest validated batch for the exact slot. A partial store in it
// remains partial. Never substitute another batch's fields for missing values.
export function snapshot(dir,at,now,readRound){
  const key=keyOf(at)
  const files=readdirSync(dir).filter(n=>n.startsWith(key+'-')&&/^\d{4}-\d\d-\d\dT\d\d-\d{13}\.json$/.test(n)).sort().reverse()
  for(const f of files){
    try{
      const path=join(dir,f), st=lstatSync(path), d=safeRead(path)
      const t=Date.parse(d.at)
      if(!(t>=at-6*minute&&t<at&&t<=now&&st.mtimeMs<at&&st.mtimeMs<=now&&
        f===key+'-'+t+'.json'&&d.slot===key&&d.delivery===false&&d.errors?.length===0))continue
      const rows=readRound(d)
      assert(rows.length===3&&rows.map(r=>r.code).sort().join()===codes.join(),'SCOPE')
      return Object.fromEntries(rows.map(r=>{
        const s=d.stores.find(o=>o.code===r.code)
        const stamp=Date.parse(s.pms?.observedAt)
        if(!(stamp>=at-hour&&stamp<at&&stamp<=t))r.pms=null
        for(const [platform,c] of Object.entries(r.channels)){
          const orig=s.channels.find(x=>x.platform===platform)
          const recorded=Date.parse(orig?.at)
          if(!(recorded>=at-30*minute&&recorded<=t&&Date.parse(orig?.attempt?.finishedAt)<=t))
            r.channels[platform]={quality:'MISSING',rows:{}}
        }
        const pmsAt=r.pms?time(stamp):null
        const orders=r.code==='009'?null:ordersOf(s.extra?.orders,key,pmsAt)
        const night=r.code==='009'?nightOf(s.extra?.night,r.pms):null
        const closures=r.code==='002'?null:closuresOf(s.extra?.closures,at,r.pms)
        const m=s.extra?.maintenance
        const maintenance=r.code!=='009'&&r.pms&&count(m)&&r.pms.sold+r.pms.available+m===r.pms.rooms?m:null
        const prior=s.extra?.previous, prevStamp=typeof prior?.observedAt==='string'?Date.parse(prior.observedAt):NaN
        // Newly audited history is eligible only as a sold-count comparator.
        // Never use it for a current snapshot, an order window or a rate.
        const comparator=r.pms&&!key.endsWith('T08')&&count(prior?.sold)&&prior.rooms===r.pms.rooms&&
          prevStamp>=at-4*hour&&prevStamp<at-3*hour&&Math.abs(stamp-prevStamp-3*hour)<=15*minute?prior.sold:null
        return [r.code,{...r,pmsAt,net:parsedNet(r,s),prepared:time(t),orders,night,closures,maintenance,comparator}]
      }))
    }catch{continue}
  }
  return {}
}
const num=Number.isFinite
const pct=(v,b)=>num(v)&&num(b)&&b>0&&v>=b?100*(v-b)/b:null
const diff=(a,b)=>num(a)&&num(b)?a-b:null
const fmt=(x,unit='')=>num(x)?Number(x.toFixed(2))+unit:'未提供'
const sign=x=>num(x)?(x>0?'+':'')+fmt(x):'待核'
const timed=(a,b)=>!!(a?.updated&&b?.updated&&a.total===b.total&&Math.abs(b.updated-a.updated-3*hour)<=15*minute)
function compare(a,b){
  if(!timed(a,b)||!num(a.value)||!num(b.value))return {}
  const g=pct(b.value,a.value),p=pct(b.peer,a.peer)
  return {from:a.value,delta:b.value-a.value,peerDelta:diff(b.peer,a.peer),g,p,gap:diff(g,p),
    places:num(a.total)&&num(a.rank)&&num(b.rank)?a.rank-b.rank:null}
}
export function metric(a,b,c){
  if(!c||!num(c.value))return null
  const cur=compare(b,c),prior=compare(a,b)
  return {value:c.value,peer:c.peer,rank:c.rank,live:!!c.updated,...cur,
    acceleration:diff(cur.g,prior.g),advantage:diff(cur.gap,prior.gap)}
}
const items={MEITUAN:['EXPOSURE_UV','BROWSE_UV','EXPOSURE_TO_BROWSE','PAID_ORDER_COUNT','PAY_ORDER_CNT_UV'],CTRIP:['APP_VISITORS','APP_DETAIL_CONVERSION']}
export function facts(code,cutoff,history,priorAction){
  const slot=keyOf(cutoff), h=Number(slot.slice(-2))
  const [c,b,a]=history.map((x,i)=>h-3*i>=8?x[code]:null)
  const entries={}
  for(const platform of channels[code]){
    const obj=c?.channels[platform]
    if(!obj||obj.quality==='MISSING')continue
    const values=items[platform].map(id=>{
      const get=r=>r?.channels[platform]?.rows[id]
      return metric(get(a),get(b),get(c))
    })
    if(values.some(Boolean))entries[platform]={time:obj.time,values}
  }
  const p=c?.pms
  const elapsed=clockMinute(c?.pmsAt)-clockMinute(b?.pmsAt)
  const oldSold=b?.pms?(p?.rooms===b.pms.rooms&&Math.abs(elapsed-180)<=15?b.pms.sold:null):c?.comparator
  return {code,slot,pms:p??null,at:c?.pmsAt??null,channels:entries,
    soldChange:p&&h!==8?diff(p.sold,oldSold):null,
    net:h===8?null:c?.net??null,previous:h===8?null:priorAction??null,
    orders:b?.pmsAt&&b.pmsAt!==c?.orders?.from?null:c?.orders??null,
    night:c?.night??null,closures:c?.closures??null,maintenance:c?.maintenance??null}
}

const actions={
  DATA:['核验本轮数据','值班经理核对缺项的采集状态和更新时间。恢复后再看经营变化。'],
  CHECK:['核对经营变化','前台按入住日核对改期和房费调整，能对上就结束排查，有差额再查渠道同步。'],
  PAY:['检查预订环节','运营对照同日同人数的入口价、结算价与退改。条件一致先维持，支付仍停滞再查预订限制。'],
  LIST:['核对列表展示','运营对照同日首图房型和可订起价。若一致且浏览增速追平同行，维持现状。'],
  REACH:['核查曝光入口','运营查排名、活动有效期和平台通知。增速追平同行就观察，持续落后再查入口房型。'],
  STOCK:['复核可售房','前台核对主力房型实余和平台可订状态。若有差异交渠道负责人复核。'],
  WATCH:['维持现有策略','运营记录余房和支付单量。若后续浏览增加但支付不动，再核对结算条件。'],
  CLOCK:['核实平台时点','运营核对平台更新时间。时间可信后再比较同行，并复查主力房型可订性。']
}
function options(f){
  const [e,b,l,o,r]=f.channels.MEITUAN?.values??[]
  const p=f.pms
  const ideas=[]
  if(f.closures?.items.some(x=>x.availableDates.length||x.nameMatchDates?.length))ideas.push('STOCK')
  if(!p||Object.keys(f.channels).length<channels[f.code].length)ideas.push('DATA')
  if(f.soldChange<0||f.night?.gap&&f.night.sameDayRooms===null)ideas.push('CHECK')
  if(p&&p.available<=0.1*p.rooms&&!ideas.includes('STOCK'))ideas.push('STOCK')
  if(b?.delta>0&&o?.delta===0||r?.delta<0&&r?.places<0||r?.live&&num(r.peer)&&r.value<r.peer&&b?.value>=100)ideas.push('PAY')
  if(l?.delta<0&&b?.gap<0)ideas.push('LIST')
  if(e?.gap<0&&e?.places<0)ideas.push('REACH')
  if(!ideas.length&&f.channels.CTRIP&&!b?.live)ideas.push('CLOCK')
  return ideas.length?ideas:['WATCH']
}
// Only anonymous aggregates go to the existing pilot model. No account,
// hotel identifiers, raw preview text, orders, or free-form model instructions.
const permittedCheck=q=>typeof q==='string'&&/^[\p{Script=Han}，、]{8,44}？$/u.test(q)&&q.includes('是否')&&
  /库存|房型|可售|订单|排名|口径|展示|活动|结算|更新|早餐|退改|同步|房费|入住|浏览|支付|曝光|套餐|入口|可订/u.test(q)&&
  !/账号|密码|令牌|电话|微信|联系|发送|调价|涨价|降价|改价|修改|开房|关房|违规|漏单|导致|证明|确定|确认已|立即|点击|授权|执行|建议|务必|必须|验证码|链接|客户|住客/u.test(q)
export async function decide(f,apiKey,model,request=fetch){
  const a=options(f)
  if(!Object.keys(f.channels).length&&!f.pms)return null
  const live={}
  for(const [p,c] of Object.entries(f.channels))for(const [i,v] of c.values.entries())if(v?.live)live[items[p][i]]=v
  if(!Object.keys(live).length&&!f.pms)return null
  const prompt='酒店经营复盘。仅从给定选项中选择最有依据的优先方向，并给出一条具体的核对问题。三小时比较，delta 为累计值变化，gap 为领先同行的增速百分点，places 为排名提升位数。缺失不补零。上轮建议没有执行记录。不得推断原因、违规、关房或漏单，不建议调价或修改库存。只返回 JSON 对象，action 为给定代码，question 为含是否的中文问句，以中文问号结束，限八至四十四个汉字，不写数字、账号、品牌、姓名或网址。'
  const data={pms:f.pms,soldChange:f.soldChange,net:f.net,live,previous:f.previous,options:Object.fromEntries(a.map(k=>[k,actions[k][0]]))}
  const res=await request('https://api.deepseek.com/chat/completions',{method:'POST',redirect:'error',signal:AbortSignal.timeout(16000),
    headers:{'content-type':'application/json',authorization:'Bearer '+apiKey},
    body:JSON.stringify({model,stream:false,thinking:{type:'disabled'},temperature:0.15,max_tokens:240,response_format:{type:'json_object'},messages:[{role:'system',content:prompt},{role:'user',content:JSON.stringify(data)}]})})
  assert(res.ok&&res.body,'MODEL_HTTP')
  const chunks=[];let bytes=0
  for await(const buf of res.body){bytes+=buf.length;assert(bytes<=32768,'RESPONSE');chunks.push(buf)}
  const msg=JSON.parse(Buffer.concat(chunks).toString()).choices?.[0]
  assert(msg?.finish_reason==='stop','RESPONSE')
  const x=JSON.parse(msg.message.content)
  if(!a.includes(x?.action)||!permittedCheck(x?.question))return null
  return {action:x.action,question:x.question}
}
const rank=m=>!m?.rank?'排名未提供':num(m.places)?'排名'+(m.rank+m.places)+'→'+m.rank:'第'+m.rank
const pair=(m,unit='')=>!m?'缺数':(num(m.from)?fmt(m.from)+'→':'')+fmt(m.value,unit)
const shortName=(name,max)=>Array.from(name).length<=max?name:Array.from(name).slice(0,max).join('')+'…'
function roomLines(c,compact){
  if(!c)return ['美团房态日志待核。']
  const title='美团产品日志已核'+c.checked+'/'+c.total+(c.partial?'，部分开关待核':'')
  if(!c.items.length)return [title+'。']
  const priority=x=>Number(!!x.availableDates.length)*8+Number(x.hot)*4+
    Number(!!x.nameMatchDates?.length)*2+Number(['MERCHANT','MERCHANT_FULL'].includes(x.cause))
  const rows=[...c.items].sort((a,b)=>priority(b)-priority(a)||a.dates[0].localeCompare(b.dates[0]))
  const top=rows.slice(0,compact?1:2)
  const notes=top.map(x=>{
    const matched=x.availableDates.length, possible=x.nameMatchDates?.length
    const date=matched?x.availableDates[0]:possible?x.nameMatchDates[0]:x.dates[0]
    return date.slice(5)+(x.dates.length>1?'等'+x.dates.length+'天':'')+' '+
      (x.hot?'热销':'')+shortName(x.name,compact?12:24)+' '+causes[x.cause]+
      (matched?'，该日PMS有余房，请核对控房':possible?'，同名PMS有余房，先核对映射':'')
  })
  return [title+'｜'+notes.join('。')+(rows.length>top.length?'，另有'+(rows.length-top.length)+'项':'')+'。']
}
function orderLines(o,compact){
  if(!o)return ['罗盘新增和取消待核。']
  const show=n=>n===null?'待核':String(n)
  const lines=['罗盘 '+o.from+'起至'+o.to+'前｜新增'+show(o.created)+'单，取消'+show(o.cancelled)+'次。新增/取消间夜 '+show(o.addedNights)+'/'+show(o.cancelledNights)+'。']
  const rows=[...o.channels].sort((a,b)=>(b.created??0)+(b.cancelled??0)-(a.created??0)-(a.cancelled??0))
  if(rows.length){
    const top=rows.slice(0,compact?2:10)
    lines.push('渠道新增单/取消次｜'+top.map(r=>r.name+show(r.created)+'/'+show(r.cancelled)).join('、')+
      (top.length<rows.length?'等'+rows.length+'个渠道':''))
  }else if(o.created>0||o.cancelled>0)lines.push('渠道明细待核。')
  return lines
}
function growth(label,m){
  if(!num(m?.delta)||!num(m.peerDelta))return null
  const change=(v)=>v>=0?'新增'+fmt(v):'回落'+fmt(-v)
  return label+change(m.delta)+'人，同行平均'+change(m.peerDelta)+'人。'+
    (num(m.g)&&num(m.p)?'增速'+fmt(m.g,'%')+' 对 '+fmt(m.p,'%')+'，差'+sign(m.gap)+'个百分点。':'暂无可比增速。')
}
export function render(f,choice,compact=false){
  const h=Number(f.slot.slice(-2)), next=h===23?'明早08点重建基线':(h+3)+'点复查'
  const p=f.pms, mt=f.channels.MEITUAN, ct=f.channels.CTRIP
  const [e,b,l,o,r]=mt?.values??[], [u,v]=ct?.values??[]
  const a=options(f)
  const ai=choice&&a.includes(choice.action)&&permittedCheck(choice.question)
  const action=ai?choice.action:a[0]
  const missing=[...(!p?['PMS']:[]),...channels[f.code].filter(k=>!f.channels[k]).map(k=>k==='MEITUAN'?'美团':'携程')]
  const lines=[f.code+' '+names[f.code]+'｜经营综合简报｜三店试点',f.slot.slice(5,10)+' '+f.slot.slice(-2)+':00 北京时间 · '+(h===8?'当日基线':'近3小时复盘')+' · '+(ai?'DeepSeek辅助':'规则核对')]
  if(missing.length)lines.push('本轮缺项｜'+missing.join('、')+'未通过整点前校验，未沿用旧值。')
  if(!p&&!mt&&!ct)return {action,text:lines.concat('请值班经理核对采集状态。'+next+'。').join('\n')}
  let note='暂未发现充分的调整依据。'
  if(action==='STOCK'&&f.closures?.items.some(x=>x.availableDates.length))note='美团有产品关闭，对应日期PMS仍有余房。'
  else if(action==='STOCK'&&f.closures?.items.some(x=>x.nameMatchDates?.length))note='美团关房产品与PMS同名，先复核映射。'
  else if(b?.delta>0&&o?.delta===0)note='浏览增加'+fmt(b.delta)+'人，支付仍为'+o.value+'单。'
  else if(r?.delta<0&&r?.places<0)note='支付转化率与排名同步下降。'
  else if(r?.delta>0&&r?.places<0)note='支付转化提升，排名仍下降。'
  else if(f.soldChange<0)note='今日已售减少'+fmt(-f.soldChange)+'间夜，原因待核。'
  else if(h===8)note='先记当日基线，11点首次比较。'
  lines.push('① '+actions[action][0]+'｜'+note)
  const traffic=[],conversion=[]
  if(mt){
    traffic.push('美团 '+mt.time+'｜曝光'+pair(e)+'，'+rank(e)+'。浏览'+pair(b)+'，'+rank(b)+'。')
    const change=growth('浏览',b)
    if(change)traffic.push(change)
    else if(b)traffic.push('同行浏览均值'+fmt(b.peer)+'，暂无可比增速。')
    if(!compact&&num(b?.acceleration)&&num(b?.advantage))traffic.push('较上时段增速变化'+sign(b.acceleration)+'，领先幅度变化'+sign(b.advantage)+'个百分点。')
    conversion.push('美团曝光至浏览'+pair(l,'%')+'。支付转化'+pair(r,'%')+'，同行'+fmt(r?.peer,'%')+'，'+rank(r)+'。支付订单'+pair(o,'单')+'，'+rank(o)+'。')
    if(!b?.live||!r?.live)conversion.push('缺少平台时点的指标仅作快照。')
    if(b?.value<100||o?.value<5||num(b?.delta)&&b.delta<30)conversion.push('样本较小，暂不据此调价。')
  }
  if(ct){
    traffic.push('携程 '+ct.time+'｜APP访客'+pair(u)+'，同行'+fmt(u?.peer)+'，'+rank(u)+'。'+(!u?.live||!v?.live?'平台时点待核，仅看快照。':''))
    const change=growth('访客',u)
    if(change)traffic.push(change)
    conversion.push('携程详情页转化'+pair(v,'%')+'，同行'+fmt(v?.peer,'%')+'，'+rank(v)+'。')
  }
  lines.push('② 流量｜'+(traffic.join('\n')||'本轮缺数'),'③ 累计转化｜'+(conversion.join('\n')||'本轮缺数'))
  if(p){
    const sold=h===8?'':'（较上轮'+sign(f.soldChange)+'）'
    lines.push('④ PMS '+f.at+'｜已售'+p.sold+'间夜'+sold+'，可售'+p.available+'间，出租率'+fmt(p.occ,'%')+'。预计房费¥'+fmt(p.revenue)+'，ADR ¥'+fmt(p.adr)+'，RevPAR ¥'+fmt(p.revpar)+'。')
    if(h!==8)lines.push(num(f.net?.today)?'房态净变｜今日'+sign(f.net.today)+'，未来14天'+sign(f.net.future)+'间夜。':num(f.net?.net)?'含未来入住净变'+sign(f.net.net)+'间夜，今日和未来暂未拆分。':'今日与未来间夜净变待核。')
    const n=f.night
    if(f.code==='009'&&n?.gap){
      lines.push('日历占用'+n.occupied+'间，经营间夜差'+sign(n.gap)+'。'+shortName(n.roomType,20)+
        (n.sameDayRooms===null?'差额待核。':'差额与当日到离'+n.sameDayRooms+'间次相符。')+'可售按日历。')
    }else if(f.maintenance>0)lines.push('实体'+p.rooms+'间，扣除维修'+f.maintenance+'间，出租率按'+(p.sold+p.available)+'间计算。')
    else if(p.sold+p.available!==p.rooms)lines.push('已售与可售之和较实体'+sign(p.sold+p.available-p.rooms)+'，请核对统计口径。')
    if(f.code!=='009')lines.push(...orderLines(f.orders,compact))
  }else lines.push('④ PMS 缺数，暂不判断全店经营结果。')
  if(f.code!=='002')lines.push(...roomLines(f.closures,compact))
  lines.push('⑤ 复盘｜'+(h===8?'当日首轮，不跨日比较。':f.previous&&Object.hasOwn(actions,f.previous)?'上轮建议'+actions[f.previous][0]+'，执行与效果待核。':'无可比的上轮执行记录。'))
  const tail='⑥ '+next+'｜'+actions[action][1]
  if(ai&&Buffer.byteLength([...lines,choice.question,tail].join('\n'))<=1900)lines.push(choice.question)
  lines.push(tail)
  const text=lines.join('\n')
  if(!compact&&Buffer.byteLength(text)>1900)return render(f,choice,true)
  assert(Buffer.byteLength(text)<=1900&&!/https?:|@|[0-9]{9,}/i.test(text),'BODY')
  return {action,text}
}

function readIf(path){
  try{return safeRead(path,8192)}catch{return null}
}
export async function dispatch({now=Date.now,dir,state,readRound,guard,analyze,deliver}){
  const work=phase(now())
  if(!work)return []
  const {cutoff,slot,stage}=work
  function checkClock(){
    const cur=phase(now())
    assert(cur?.slot===slot&&cur.stage===stage,'OUTSIDE_WINDOW')
    guard()
  }
  checkClock()
  const h=Number(slot.slice(-2))
  const history=[0,3,6].map(offset=>h-offset>=8?snapshot(dir,cutoff-offset*hour,now(),readRound):{})
  const result=[]
  for(const code of codes){
    const path=join(state,slot+'-'+code)
    const previous=h===8?null:readIf(join(state,keyOf(cutoff-3*hour)+'-'+code+'.receipt'))
    const f=facts(code,cutoff,history,previous?.delivery==='DELIVERED'?previous.action:null)
    const signature=hash(JSON.stringify(f))
    const ready=path+'.ready'
    if(stage==='prepare'){
      checkClock()
      if(!writeOnce(path+'.analyzing',{signature}))continue
      result.push((async()=>{
        let choice=null
        try{choice=await analyze(f)}catch{}
        if(now()<cutoff)writeOnce(ready,{signature,choice})
        return [code,choice?'MODEL':'RULE']
      })())
      continue
    }
    const prepared=readIf(ready)
    const choice=prepared?.signature===signature?prepared.choice:null
    let message
    try{message=render(f,choice)}
    catch{message={action:'DATA',text:code+' '+names[code]+'｜经营综合简报｜三店试点\n'+slot.slice(5,10)+' '+slot.slice(-2)+':00 本轮简报未通过校验，未使用旧数据。'}}
    checkClock()
    if(!writeOnce(path+'.claim',{signature,at:now()}))continue
    let delivery='UNCONFIRMED'
    try{delivery=await deliver(message.text)}catch{}
    writeOnce(path+'.receipt',{action:message.action,delivery,at:now(),missingPms:!f.pms})
    result.push([code,delivery])
  }
  return Promise.all(result)
}
export async function runtime(){
  const base='/opt/sfg-deepseek-pilot/',lib='/opt/sifangguan-ota/sfg-brief3-20261215/validate.mjs'
  for(const [file,digest] of [
    [lib,'cef7e286634cb189a5d2c8910b18d6cff8de259cd2039cf4213c3dbdb045ff33'],
    [base+'analysis.mjs','79443dc84560cc00d5932be6685c06a06f73cb1edccd8fffea55fd93729ea37c'],
    [base+'runner.mjs','b72f1cebd1bcfcbc4ed5eb0699dfe5f3d01415a33549d20a37334d2de0614149'],
    [base+'deepseek.mjs','bae17c854479f7cf5dd87cb7e78a1b30036af11faffea008f208c7f2ace3f471'],
    [base+'wecom-group-robot.mjs','317b8821b246546caf8552b96f74a6ec111a94549b8ca4f13e1f7f1e16bbd9d4']]){
    assert(hash(readFileSync(file))===digest,'RUNTIME_CHANGED')
  }
  const {readRound}=await import(lib)
  const {binding,directory}=await import(base+'runner.mjs')
  const {verifyTarget,send,MODEL}=await import(base+'deepseek.mjs')
  const cfg=safeRead(join(process.env.CREDENTIALS_DIRECTORY,'trial.json'),8192)
  const dir='/var/lib/sifangguan-ota/joint-pilot-20261215/brief3'
  const state='/var/lib/sfg-brief3-wecom'
  function guard(){
    assert(cfg.start===start&&Date.now()>=start&&Date.now()<end&&MODEL==='deepseek-flash','EXPIRED')
    assert(cfg.scope===binding()&&cfg.target===target&&cfg.apiKey,'SETTINGS')
    verifyTarget(cfg.url,target,directory())
    assert(lstatSync(dir).isDirectory()&&lstatSync(state).isDirectory(),'DIRECTORY')
  }
  guard()
  return {dir,state,readRound,guard,analyze:f=>decide(f,cfg.apiKey,MODEL),
    deliver:text=>send(text,{url:cfg.url,target,existing:directory()})}
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    if(process.argv[2]==='scheduled'&&phase(Date.now()))console.log('BRIEF3',JSON.stringify(await dispatch(await runtime())))
    else if(process.argv[2]==='verify'){
      const {dir,readRound}=await runtime()
      const at=Date.parse('2026-12-15T23:00:00+08:00')
      const rows=snapshot(dir,at,Date.now(),readRound)
      assert(rows['009']?.pms&&rows['002']?.pms&&Object.keys(rows).length===3,'REPLAY_DATA')
      for(const code of codes){
        const f=facts(code,at,[rows,{},{}],null)
        const {text}=render(f,null)
        console.log(code,'pms',!!f.pms,'ota',Object.keys(f.channels).length,'bytes',Buffer.byteLength(text),'missing',text.includes('本轮缺项'))
      }
      console.log('VERIFIED_NO_MODEL_NO_SEND')
    }
  }catch(e){console.error('BRIEF3_FAILED',/^[A-Z_]{2,24}$/.test(e.message)?e.message:'CHECK');process.exitCode=1}
}
