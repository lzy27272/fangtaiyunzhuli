import { useEffect, useRef, useState } from 'react'
import type { SimulationHotelView } from '../../api/business'
import { loadOperations, updateOperations, type Operations, type Store, type Task, type Update } from '../../api/operations'
import { Icon } from '../../components/ConsoleUi'
import { Drawer, money, nameOf, Note, Pair, Segments, Summary, time } from './common'
import { Overview, Rankings } from './Overview'
import { Analysis, Coverage, Inventory } from './StoreAnalysis'
import { TaskDetail, TaskList } from './Tasks'
import { Policy } from './Policy'
import { Revenue } from './Revenue'
import { PeerMonitor } from './PeerMonitor'
import type { StoreDashboardProps } from './StoreDashboard'
import type { Area } from '../AnalysisWorkspace'
import './operations.css'
import './storeDashboard.css'
import './peerMonitor.css'

type Props={
  area?:Area|'policy'|'tasks'; refreshKey?:number; editMappings?:boolean
  onJump?:StoreDashboardProps['jump']; onPolicy?:(hotel?:SimulationHotelView,mappings?:boolean)=>void
  onTask?:(code?:string,taskId?:string)=>void
  hotels:SimulationHotelView[]; platformAdmin:boolean; initialTarget:{ code:string;taskId?:string }|null
  onOpenHotel:(hotel:SimulationHotelView)=>void; onOpenCollection:()=>void
}
type View={ page:'summary'|'store'|'tasks'|'task'; id?:string; taskId?:string }
const summary:View={page:'summary'}
const drawers={ brief:'简报预览',settings:'集团与区域策略',coverage:'数据覆盖与口径',rankings:'门店经营榜单',forecast:'预测依据' }
type Panel=keyof typeof drawers
const periods=['morning','noon','evening','weekly','monthly'] as const
const reasons:Record<string,string>={
  OPERATIONS_INVALID:'填写内容未通过校验，请核对日期、数值及配置范围。',
  OPERATIONS_FORBIDDEN:'当前账号无此操作权限。请确认门店授权和任务归属，延期申请需由其他管理员审批。',
  OPERATIONS_CONFLICT:'状态或版本已变更，请刷新后重新核对。',
  OPERATIONS_NOTE_REQUIRED:'请写明具体措施或原因，避免包含敏感信息。',
}
function Preview({data,store}:{data:Operations;store?:Store}) {
  const [selected,setSelected]=useState(0)
  return <>
    <Note>仅预览，不会发送消息。{data.deliveryEnabled?'实际推送遵循门店播报开关及静默设置。':'当前环境未开启投递。'}</Note>
    {store?<h3>{nameOf(store)}</h3>:<Segments options={['早报','午报','晚报','周报','月报']} value={selected} select={setSelected}/>}
    <div className="message">{(store?store.brief:data.group.briefs[periods[selected]])||'当前范围暂无可预览的简报。'}</div>
  </>
}

function Forecast({stores}:{stores:Store[]}) {
  return <>
    <p>日终预测根据已核验的同类日期夜审、当日销售进度和同行趋势估算。缺少有效样本时保留空值，预测不替代夜审结果。</p>
    {stores.map(s=><div className="bare" key={s.hotelId}>
      <h3>{nameOf(s)}</h3><p>{s.pms.businessDate} · {s.pms.basis}</p>
      <Pair name="日终预计房费">{money(s.pms.forecast)}</Pair><p>{s.pms.explanation}</p>
    </div>)}
  </>
}

export default function OperationsPage({hotels,platformAdmin,initialTarget,onOpenHotel,onOpenCollection,area,refreshKey=0,onJump,onTask,onPolicy,editMappings}:Props) {
  const [data,setData]=useState<Operations>()
  const [view,setView]=useState<View>(area==='tasks'?{page:'tasks'}:summary)
  const [panel,setPanel]=useState<Panel>()
  const [tab,setTab]=useState(0)
  const [mappings,setMappings]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [refresh,setRefresh]=useState(0)
  const target=useRef(initialTarget)
  const sequence=useRef(0)
  const writing=useRef(false)
  const allowed=(s:Store)=>{
    const matches=hotels.filter(h=>h.hotelId===s.hotelId && h.lifecycleStatus!=='DELETED')
    return matches.length===1 && matches[0].hotelCode===s.hotelCode ? matches[0] : undefined
  }
  const store=data?.stores.find(s=>s.hotelId===view.id)
  const hotel=store&&allowed(store)
  const admin=platformAdmin&&data?.admin===true
  const task=store?.tasks.find(t=>t.hotelId===store.hotelId&&t.id===view.taskId)
  const invalid=data && (data.stores.some(s=>!allowed(s)) || data.admin&&!platformAdmin)
  useEffect(()=>{
    const controller=new AbortController()
    const seq=++sequence.current
    setBusy(true)
    setError('')
    loadOperations(controller.signal).then(result=>{
      if(seq!==sequence.current) return
      setData(result)
      const link=target.current
      if(link) {
        const matches=result.stores.filter(s=>s.hotelCode===link.code)
        const s=matches.length===1?matches[0]:undefined
        if(s&&(!link.taskId || s.tasks.some(t=>t.hotelId===s.hotelId&&t.id===link.taskId))) {
          setView({page:link.taskId?'task':area==='tasks'?'tasks':'store',id:s.hotelId,taskId:link.taskId})
        } else {setView({page:link.taskId?'task':'store'});setError('任务不存在或当前账号无该门店权限，请核对链接。')}
        target.current=null
      }
    }).catch(()=>{
      if(seq===sequence.current) {setData(undefined);setError('经营数据读取失败，请确认登录及门店授权后重试。')}
    }).finally(()=>{if(seq===sequence.current) setBusy(false)})
    return ()=>{sequence.current++;controller.abort()}
  },[refresh,refreshKey,area])
  const update:Update=async command=>{
    if(writing.current || busy || invalid || !data) return false
    if(!admin&&(command.action==='configure'||command.action==='record'&&command.entry.type!=='action'))return false
    if(command.hotelId&&command.hotelId!==store?.hotelId)return false
    const seq=sequence.current
    writing.current=true;setBusy(true);setError('')
    try {
      const next=await updateOperations(command)
      if(seq!==sequence.current)return false
      setData(next)
      return true
    } catch (error) {
      const code=error instanceof Error?error.message:''
      if(seq===sequence.current)setError(reasons[code]??'操作未确认，请先刷新并核对最新记录。')
      return false
    } finally {
      writing.current=false
      if(seq===sequence.current)setBusy(false)
    }
  }
  function go(v:View) {
    if(writing.current)return
    setError('');setPanel(undefined);setTab(0);setMappings(false);setView(v)
    window.scrollTo(0,0)
  }
  const select=(s:Store)=>{
    const h=allowed(s)
    if(h&&area)onOpenHotel(h)
    else go({page:'store',id:s.hotelId})
  }
  const tasks=()=>onTask?onTask(store?.hotelCode):go({page:'tasks',id:store?.hotelId})
  const open=(t:Task)=>{
    const target=data?.stores.find(s=>s.hotelId===t.hotelId)
    if(onTask&&target)onTask(target.hotelCode,t.id)
    else go({page:'task',id:t.hotelId,taskId:t.id})
  }
  const refreshButton=<button className="btn" disabled={busy} onClick={()=>setRefresh(v=>v+1)}><Icon name="refresh"/>{busy?'更新中':'刷新'}</button>
  const feedback=error&&<p className="feedback" role="alert">{error}</p>
  if(!data||invalid||!data.stores.length)return <div className="joint-ops">
    <h1>经营分析</h1>{feedback}<p className="empty">{busy?'正在读取经营数据…':invalid?'门店授权范围已变化，请重新登录。':'暂无已授权的门店。'}</p>
    {refreshButton}</div>
  const scope=store?[store]:data.stores
  const explain=()=>setPanel('forecast')
  const inspect=()=>setPanel('coverage')
  const tabs=['经营分析','房型与未来 14 天','订单与收益',...(admin?['经营策略']:[])]
  return <section className="joint-ops" aria-busy={busy} aria-label="经营分析">
    {view.page!=='summary'&&(!area||area==='tasks')&&<div className="spread">
      {area==='tasks'&&view.page==='tasks'?<h2>经营任务</h2>:<button className="back" onClick={()=>view.page==='task'?tasks():go(summary)}>‹ {view.page==='task'?'返回经营任务':'返回集团驾驶舱'}</button>}
      {['tasks','task'].includes(view.page)&&refreshButton}
    </div>}
    {!panel&&feedback}
    {view.page==='tasks'? <TaskList stores={data.stores} store={store} open={open}/> :
      view.page==='task'? task&&store ? <TaskDetail key={store.hotelId+task.id} task={task} busy={busy} now={data.now}
        admin={admin} update={update} investigate={()=>select(store)}/> : <Note>任务不存在或已无门店权限。</Note> :
      view.page==='store'&&!store ? <Note>该门店不在当前授权范围。</Note> : <>
        {area&&area!=='policy'?<div className="workspace-tools">
          <span>{data.date} · {store?'PMS '+time(store.pms.observedAt):'PMS 覆盖 '+data.group.covered+' / '+data.stores.length+' 家'}</span>
          {admin&&<button className="text" onClick={()=>onPolicy?.(hotel)}>经营策略</button>}
          <button className="text" onClick={inspect}>数据覆盖</button>
          <button className="text" onClick={()=>setPanel('brief')}>简报预览</button>
        </div>:!area&&<div className="title spread wrap">
          <div><h1>{store?nameOf(store):'集团经营驾驶舱'}</h1>
            <div className="under">
              {store?<><span>营业日 {store.pms.businessDate}</span><span>PMS {time(store.pms.observedAt)}</span><span>{store.pms.basis}</span></>:
                <><span>{data.date} · {time(data.now,true)} 北京时间</span><span>PMS 覆盖 {data.group.covered} / {data.stores.length} 家</span></>}
              {!data.deliveryEnabled&&<span>联合推送关闭</span>}
            </div>
          </div>
          <div className="controls wrap">
            {store&&<select aria-label="切换门店" value={store.hotelId} onChange={e=>{const s=data.stores.find(x=>x.hotelId===e.target.value);if(s)select(s)}}>
              {data.stores.map(s=><option value={s.hotelId} key={s.hotelId}>{nameOf(s)}</option>)}</select>}
            {store&&hotel&&<button className="btn" onClick={()=>onOpenHotel(hotel)}>门店工作台</button>}
            {!store&&admin&&<button className="btn" onClick={()=>setPanel('settings')}><Icon name="settings"/>分析设置</button>}
            {refreshButton}<button className="btn" onClick={inspect}>数据覆盖</button>
            <button className="primary" onClick={()=>setPanel('brief')}><Icon name="radio"/>简报预览</button>
          </div>
        </div>}
        {area==='policy'?admin?<section className="box padded"><h2>{store?'本店经营策略':'集团与区域策略'}</h2>
          <Policy data={data} store={store} busy={busy} update={update} mappings={editMappings}/></section>:<Note>当前账号无经营策略管理权限。</Note>:
          !store?<Overview data={data} open={open} select={select} tasks={tasks} explain={explain} rankings={()=>setPanel('rankings')}/>:
          area==='rooms'?<Inventory store={store} date={data.date} open={open} configure={admin?()=>onPolicy?.(hotel,true):undefined}/>:
          area==='revenue'?<Revenue store={store} admin={admin} update={update} busy={busy} date={data.date}/>:
          area?<Analysis store={store} inspect={inspect} explain={explain} tasks={tasks} open={open} mode={area==='ota'?'ota':'overview'}
            context={hotel} date={data.date} refresh={refreshKey+refresh} jump={onJump}/>:
          <div key={store.hotelId}>
            <div className="tabs">{tabs.map((label,i)=><button className={i===tab?'on':''} key={i} onClick={()=>{setTab(i);setMappings(false)}}>{label}</button>)}</div>
            {tab===0&&<><Summary p={store.pms} day={data.date}/><div className="space">
              <Analysis store={store} inspect={inspect} explain={explain} tasks={tasks} open={open}
                monitor={hotel && <PeerMonitor key={hotel.tenantId+':'+hotel.hotelId} context={hotel}
                  storeName={nameOf(store)} today={data.date} refresh={refresh}/>}/></div></>}
            {tab===1&&<Inventory store={store} date={data.date} open={open} configure={admin?()=>{setTab(3);setMappings(true)}:undefined}/>}
            {tab===2&&<Revenue store={store} admin={admin} update={update} busy={busy} date={data.date}/>}
            {tab===3&&admin&&<section className="box padded"><h2>本店经营策略</h2>
              <Policy data={data} store={store} busy={busy} update={update} mappings={mappings}/></section>}
          </div>}
      </>}
    {panel&&<Drawer title={drawers[panel]} close={()=>setPanel(undefined)}>
      {feedback}
      {panel==='brief'&&<Preview data={data} store={store}/>}
      {panel==='settings'&&admin&&<Policy data={data} busy={busy} update={update}/>}
      {panel==='coverage'&&<Coverage stores={scope} records={onOpenCollection}/>}
      {panel==='rankings'&&<Rankings data={data} select={select}/>}
      {panel==='forecast'&&<Forecast stores={scope}/>}
    </Drawer>}
  </section>
}
