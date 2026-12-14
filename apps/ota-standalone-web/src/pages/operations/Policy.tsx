import { useState, type ReactNode } from 'react'
import type { Config, Operation, Operations, Store, Threshold, Update } from '../../api/operations'
import { labels, nameOf, Note, platforms, Table, time } from './common'

type Settings = Extract<Operation,{action:'configure'}>
type Patch = Settings['patch']
type Props = { data:Operations; store?:Store; busy:boolean; update:Update; mappings?:boolean }
type Row = Record<string,string|number|undefined>
type Field = {key:string; label:string; kind?:'number'|'date'|'datetime-local'; optional?:boolean
  step?:number; options?:Record<string,string>; choices?:string[]; hint?:string}
const channels={MEITUAN:'美团',CTRIP:'携程'}
const thresholdLabels:Record<Threshold,string>={
  traffic:'流量增长落后',orders:'订单增长落后',click:'曝光至浏览差距恶化',conversion:'转化差距恶化',rank:'排名位置下降',
}
const ownerNames:Record<string,string>={
  ota:'OTA 运营',frontDesk:'前台',manager:'店长',revenue:'收益',marketing:'营销',repair:'登录修复',
  technical:'技术',backup:'备用',area:'区域',group:'集团',night:'夜班',delegate:'代理',
}
const toggles={enabled:'经营分析',alerts:'异常提醒',briefs:'联合简报',inventory:'库存监控',forecast:'日终预测',send23:'23 时简报'}
const keys=<T extends object>(obj:T)=>Object.keys(obj) as (keyof T)[]
const split=(s:string)=>[...new Set(s.split(/[,，、\s]+/).filter(Boolean))]
const list=(s:string[]|string|undefined)=>Array.isArray(s)?s.join('，'):s??''
const numeric=(key:string,label:string,optional=false,step=0.01):Field=>({key,label,kind:'number',optional,step})
const channelField:Field={key:'platformCode',label:'平台',options:channels}
const local=(at:string)=>new Date(Date.parse(at)+8*3600000).toISOString().slice(0,16)

function Rows({title,fields,rows,change}: {
  title:string; fields:Field[]; rows:Row[]; change:(rows:Row[])=>void
}) {
  return <fieldset>
    <legend>{title} · {rows.length} 条</legend>
    {rows.map((row,i)=><div className="entry" key={i}>
      <div className="fields">{fields.map(f=>{
        const value=row[f.key]??''
        const id=title+'-'+i+'-'+f.key
        function edit(v:string) {
          const next={...row}
          if(f.key==='mode' && v!=='QUOTA') delete next.quota
          if (!v && f.optional) delete next[f.key]
          else next[f.key]=v!==''&&f.kind==='number'?Number(v):v
          change(rows.map((r,j)=>i===j?next:r))
        }
        if (f.key==='quota'&&row.mode!=='QUOTA')return null
        return <label key={f.key}>{f.label}
          {f.options?<select aria-label={f.label} required value={value} onChange={e=>edit(e.target.value)}>
            <option value="">请选择</option>
            {Object.entries(f.options).map(([k,v])=><option key={k} value={k}>{v}</option>)}
          </select>:<input type={f.kind??'text'} value={value} min={f.kind==='number'?f.key==='quantity'?1:0:undefined} step={f.step}
            placeholder={f.hint} required={!f.optional} list={f.choices?id:undefined} onChange={e=>edit(e.target.value)}/>}
          {f.choices&&<datalist id={id}>{f.choices.map(v=><option key={v} value={v}/>)}</datalist>}
        </label>
      })}</div>
      <button type="button" className="text" onClick={()=>change(rows.filter((_,j)=>j!==i))}>移除此条</button>
    </div>)}
    <button type="button" className="smallBtn" onClick={()=>change([...rows,{}])}>＋ 添加{title}</button>
  </fieldset>
}

function Editor({data,store,busy,update,region,mappings}:Props & {region?:string}) {
  const scope=store?'store':region?'region':'group'
  const overrides=store?.overrides??(region?data.regions[region]:undefined)??{}
  const base=data.defaults
  const c=store?.config??{...base,...overrides,owners:{...base.owners,...overrides.owners},thresholds:{...base.thresholds,...overrides.thresholds}}
  const [patch,setPatch]=useState<Patch>({})
  const [message,setMessage]=useState('')
  const [revision,setRevision]=useState(data.revision)
  const [confirmed,setConfirmed]=useState(false)
  const draft={...c,...patch,thresholds:{...c.thresholds,...patch.thresholds}} as Config
  function set<K extends keyof Config>(key:K,value:Config[K]) {
    setPatch(prev=>({...prev,[key]:value}));setMessage('');setConfirmed(false)
  }
  const changed=keys(patch)
  const rooms=draft.roomConfig
  const codes=[...new Set(store?.rooms.dates.flatMap(d=>d.rooms.map(r=>r.code)))]
  const room:Field={key:'roomCode',label:'PMS 房型编码',choices:codes}
  const suggestions=store?.rooms.suggestions??[]
  const fieldNames:Partial<Record<keyof Config,string>>={
    ...toggles,region:'所属区域',thresholds:'预警阈值',prices:'房价范围',owners:'责任人',targets:'经营目标',
    competitors:'竞品',holidays:'节假日',roomConfig:'房型配置',quietStart:'静默开始',quietEnd:'静默结束',
    circles:'竞争圈',disabledPlatforms:'停用平台',disabledMetrics:'停用指标',
  }
  const [reset,setReset]=useState<keyof Config|''>('')
  const label=store?nameOf(store):region?region+' 区域':'集团默认'
  async function save(values:Patch) {
    if (revision!==data.revision) {setMessage('策略版本已变更，请刷新后核对最新设置。');return}
    if (changed.length) {
      if (draft.quietStart===draft.quietEnd) {setMessage('请设置不同的静默开始与结束时间。');return}
      if (thresholdRows.some(k=>draft.thresholds[k].some((v,i,row)=>v<=0||i>0&&v<=row[i-1]))) {
        setMessage('请按 P3、P2、P1 递增设置正数阈值。');return
      }
      if (draft.prices.some(p=>p.min>p.normal||p.normal>p.max)) {setMessage('常规价应在最低价和最高价之间。');return}
      if (draft.targets.some(t=>Object.keys(t).length<2||t.occ!=null&&t.occ>100) ||
          new Set(draft.targets.map(t=>t.date)).size!==draft.targets.length) {
        setMessage('请检查重复周期，每条至少填写一个目标，出租率不得超过 100%。');return
      }
      if (values.roomConfig) {
        if(new Set(rooms.mappings.map(r=>r.platformCode+'/'+r.productCode)).size!==rooms.mappings.length) {
          setMessage('同一平台的每个产品只能映射一次。');return
        }
        const tags=['热销','引流','高收益','主力','滞销','潜力','重点']
        const normalized=rooms.tags.map(t=>({...t,labels:split(list(t.labels))}))
        if(normalized.some(t=>!t.labels.length||t.labels.some(v=>!tags.includes(v)))) {
          setMessage('可用标签为'+tags.join('、')+'。');return
        }
        values={...values,roomConfig:{...rooms,tags:normalized}}
      }
    }
    const ok=await update({action:'configure',scope,hotelId:store?.hotelId,region,revision,patch:values})
    if (ok) {setPatch({});setRevision(revision+1);setReset('');setConfirmed(false)}
    setMessage(ok?'已保存'+label+'策略。':'未保存，请检查填写内容、重复项和最新策略版本。')
  }
  function section(title:string,content:ReactNode,open=false) {
    return <details open={open}><summary>{title}</summary>{content}</details>
  }
  const thresholdRows=keys(thresholdLabels)
  const roomSuggestions=suggestions.filter(item=>!item.confirmed)
  return <div>
    <Note>{label} · {scope==='store'?'未单独设置的项目继承区域及集团策略。':'已单独配置的门店保留原值。'}
      {data.deliveryEnabled?'投递仍受门店播报权限和时段限制。':'当前环境未开启投递。'}</Note>
    <form onSubmit={e=>{e.preventDefault();if(confirmed && changed.length)void save(patch)}}>
      {section('分析、推送与静默时段',<>
        {store&&<label className="setting">所属区域<input value={draft.region} maxLength={40} onChange={e=>set('region',e.target.value)} list="ops-regions"/></label>}
        {keys(toggles).map(k=><label className="check" key={k}>{toggles[k]}
          <input type="checkbox" checked={draft[k]} onChange={e=>set(k,e.target.checked)}/></label>)}
        <div className="fields">{(['quietStart','quietEnd'] as const).map(k=><label key={k}>{fieldNames[k]}时（北京时间）
          <select value={draft[k]} onChange={e=>set(k,Number(e.target.value))}>
            {Array.from({length:24},(_,i)=><option value={i} key={i}>{i} 时</option>)}</select>
        </label>)}</div>
        <p className="note">联合简报按北京时间从 09 时起每两小时一轮，23 时需单独开启。静默开始与结束时间不可相同。</p>
      </>,!mappings)}
      {section('预警阈值与监控范围',<>
        <p className="note">单位为百分点，按 P3、P2、P1 严格递增，正值代表落后或恶化幅度。</p>
        {thresholdRows.map(k=><fieldset key={k}><legend>{thresholdLabels[k]}</legend>
          <div className="row">{draft.thresholds[k].map((n,i)=><label key={i}>P{3-i}
            <input type="number" min="0.01" max="1000" step="0.01" required value={n||''} onChange={e=>{
              const custom=patch.thresholds??overrides.thresholds??{}
              set('thresholds',{...custom,[k]:draft.thresholds[k].map((v,j)=>i===j?Number(e.target.value):v)} as Config['thresholds'])
            }}/></label>)}</div>
        </fieldset>)}
        <h3>参与分析的平台和指标</h3>
        {(['disabledPlatforms','disabledMetrics'] as const).map(k=>Object.entries(k==='disabledPlatforms'?channels:labels).map(([id,title])=>
          <label className="check" key={id}>{title}<input type="checkbox" checked={!draft[k].includes(id)}
            onChange={e=>set(k,e.target.checked?draft[k].filter(v=>v!==id):[...draft[k],id])}/></label>))}
        {store&&<div className="fields">{keys(channels).map(k=><label key={k}>{channels[k]}竞争圈标识
          <input value={draft.circles[k]??''} maxLength={60} onChange={e=>{
            const circles={...draft.circles,[k]:e.target.value}
            if(!e.target.value) delete circles[k]
            set('circles',circles)
          }}/></label>)}</div>}
      </>)}
      {section('经营目标与节假日',<>
        <p className="note">周期支持年份、月份、日期、weekday（工作日）和 weekend（周末）。每条至少填写一个目标，金额为元。</p>
        <Rows title="目标" rows={draft.targets} change={x=>set('targets',x as Config['targets'])}
          fields={[{key:'date',label:'周期',hint:data.date,choices:['weekday','weekend']},numeric('revenue','房费',true),
            numeric('occ','出租率 %',true),numeric('adr','平均房价',true),numeric('revpar','RevPAR',true)]}/>
        <Rows title="节假日" rows={draft.holidays.map(date=>({date}))} fields={[{key:'date',kind:'date',label:'日期'}]}
          change={x=>set('holidays',x.map(i=>String(i.date??'')))}/>
      </>)}
      {section('竞争对手及定价范围',<>
        <Rows title="竞品" rows={draft.competitors} change={x=>set('competitors',x as Config['competitors'])}
          fields={[{key:'name',label:'门店名称'},{key:'tier',label:'分组',options:{direct:'直接竞品',similar:'相似门店',circle:'竞争圈'}}]}/>
        <Rows title="价格范围" rows={draft.prices} change={x=>set('prices',x as Config['prices'])}
          fields={[{key:'roomType',label:'房型'},numeric('min','最低价'),numeric('normal','常规价'),numeric('max','最高价')]}/>
      </>)}
      {section('任务分派与备用人员',<>
        <p className="note">填写已授权人员的企业微信用户 ID，多人用逗号分隔。请勿填写密码或手机号码。</p>
        <div className="fields">{keys(ownerNames).map(k=><label key={k}>{ownerNames[k]}
          <input defaultValue={list(c.owners[k])} key={revision} onChange={e=>set('owners',{...(patch.owners??overrides.owners),[k]:split(e.target.value)})}/>
        </label>)}</div>
      </>)}
      {store&&section('房型映射、标签与控房',<>
        <p className="note">保存映射即确认关联，系统仅核对库存。请核实房型和产品编码。</p>
        <Table headers={['PMS 编码','房型名称']} rows={codes.map(code=>[code,store.rooms.dates.flatMap(d=>d.rooms).find(r=>r.code===code)?.name])}/>
        {roomSuggestions.length>0&&<Table headers={['平台产品','建议编码','匹配分','操作']} rows={roomSuggestions.map(s=>[
          platforms[s.platformCode]+' · '+s.productName,s.roomCode??'待选',s.score,
          <button className="text" type="button" disabled={rooms.mappings.some(m=>m.platformCode===s.platformCode&&m.productCode===s.productCode)}
            onClick={()=>set('roomConfig',{...rooms,mappings:[...rooms.mappings,{roomCode:s.roomCode??'',productCode:s.productCode,platformCode:s.platformCode,mode:'SHARED'}]})}>填入草稿</button>,
        ])}/>}
        <Rows title="映射" rows={rooms.mappings} change={x=>set('roomConfig',{...rooms,mappings:x as typeof rooms.mappings})}
          fields={[room,channelField,{key:'productCode',label:'平台产品编码',choices:suggestions.map(s=>s.productCode)},
            {key:'mode',label:'库存方式',options:{SHARED:'共享',QUOTA:'配额',MANUAL:'人工'}},numeric('quota','配额数量',false,1)]}/>
        <Rows title="房型标签" rows={rooms.tags.map(t=>({roomCode:t.roomCode,labels:list(t.labels)}))}
          fields={[room,{key:'labels',label:'标签，以逗号分隔',hint:'热销、引流、主力等'}]}
          change={x=>set('roomConfig',{...rooms,tags:x.map(r=>({roomCode:String(r.roomCode??''),labels:String(r.labels??'').split(/[，、,]/)}))})}/>
        <p className="note">授权超售额度仅用于核对已审批的安排。系统不会增加库存，也不会屏蔽负库存告警。</p>
        {(['controls','overbook'] as const).map(k=><Rows key={k} title={k==='controls'?'控房记录':'已授权超售额度'}
          rows={(rooms[k]??[]).map(r=>({...r,expiresAt:r.expiresAt?local(r.expiresAt):''}))}
          fields={[room,channelField,{key:'stayDate',label:'入住日期',kind:'date'},numeric('quantity','间数',false,1),
            {key:'reason',label:'原因'},{key:'owner',label:'责任人'},{key:'expiresAt',label:'到期时间（北京）',kind:'datetime-local'}]}
          change={x=>set('roomConfig',{...rooms,[k]:x.map(r=>({...r,expiresAt:r.expiresAt?new Date(r.expiresAt+'+08:00').toISOString():''}))})}/>)}
        <Rows title="房态专项节假日" rows={rooms.holidays.map(date=>({date}))} fields={[{key:'date',kind:'date',label:'日期'}]}
          change={x=>set('roomConfig',{...rooms,holidays:x.map(i=>String(i.date??''))})}/>
      </>,mappings)}
      <div className="space">
        {changed.length>0&&<label className="check">确认修改{label}的{changed.map(k=>fieldNames[k]).join('、')}
          <input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/></label>}
        <button className="primary below" disabled={busy||!changed.length||!confirmed}>保存经营策略</button>
      </div>
    </form>
    {keys(overrides).length>0&&<div className="fields">
      <label>取消单独设置并恢复继承<select value={reset} onChange={e=>setReset(e.target.value as keyof Config)}>
        <option value="">选择项目</option>{keys(overrides).map(k=><option key={k} value={k}>{fieldNames[k]}</option>)}</select></label>
      <button className="btn" disabled={busy||!reset||!!changed.length} onClick={()=>reset&&save({[reset]:null})}>确认恢复继承</button>
    </div>}
    {message&&<p role="status" className="feedback">{message}</p>}
    {store&&<small>本店最近变更 {store.history.length?time(store.history[0].at):'暂无记录'}</small>}
  </div>
}

export function Policy(props:Props) {
  const [regional,setRegional]=useState(false)
  const [region,setRegion]=useState('')
  const choices=[...new Set([...Object.keys(props.data.regions),...props.data.stores.map(s=>s.region).filter(Boolean)])]
  return <>
    <datalist id="ops-regions">{choices.map(r=><option key={r}>{r}</option>)}</datalist>
    {!props.store&&<div className="fields">
      <label>生效范围<select value={regional?'region':'group'} onChange={e=>setRegional(e.target.value==='region')}>
        <option value="group">集团默认</option><option value="region">按区域设置</option></select></label>
      {regional&&<label>选择或输入区域<input list="ops-regions" maxLength={40} value={region} onChange={e=>setRegion(e.target.value)}/></label>}
    </div>}
    {(!regional||!!region.trim())&&<Editor {...props} key={regional?'region-'+region:'base'} region={regional?region.trim():undefined}/>}
  </>
}
