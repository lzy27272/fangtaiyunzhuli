import { lazy, Suspense, useState } from 'react'
import type { SimulationHotelView } from '../api/business'
import { isHourlyForecastPilot } from '../api/hourlyForecast'
import { Icon, LoadingState } from '../components/ConsoleUi'

const CompetitionHub = lazy(() => import('./CompetitionHub'))
const OperationsPage = lazy(() => import('./operations/OperationsPage'))
const Forecast = lazy(() => import('./StoreForecastPanel').then(m => ({ default: m.StoreForecastPanel })))
const Review = lazy(() => import('./OccupancyReviewPanel').then(m => ({ default: m.OccupancyReviewPanel })))
const Hourly = lazy(() => import('./HourlyForecastPanel').then(m => ({ default: m.HourlyForecastPanel })))

const navigation = [
  ['group', '集团驾驶舱', '集团'], ['overview', '经营概览', '概览'], ['ota', 'OTA 渠道', 'OTA 渠道'],
  ['peers', '竞争圈分析', '竞争圈分析'], ['forecast', '预测与复盘', '预测复盘'],
  ['rooms', '房型房态', '房型房态'], ['revenue', '订单与收益', '订单收益'],
] as const
export type Area = typeof navigation[number][0]
export type Channel = 'meituan' | 'ctrip' | 'qunar' | 'daily'
export type Destination = { section: Area; channel?: Channel; code?: string; forecast?: 'review' | 'hourly' }
type Hotel = SimulationHotelView
type Props = {
  hotels: Hotel[]; platformAdmin:boolean; canRevenueConfigure:boolean; destination:Destination
  hotel?:Hotel; onNavigate:(to:Destination,hotel?:Hotel)=>void
  onRecords:(hotel?:Hotel)=>void; onSupport:(hotel:Hotel,tab:'overview'|'broadcast')=>void
  onTask:(code?:string,taskId?:string)=>void; onPolicy:(hotel?:Hotel,mappings?:boolean)=>void
}
const scopeKey=(h:Hotel)=>JSON.stringify([h.tenantId,h.hotelId])
export function HotelPicker({hotels,hotel,select}:{hotels:Hotel[];hotel?:Hotel;select:(h:Hotel)=>void}) {
  return <select className="workspace-picker" aria-label="切换门店" value={hotel?scopeKey(hotel):''} onChange={e=>{
    const choice=hotels.find(h=>scopeKey(h)===e.target.value)
    if(choice)select(choice)
  }}>
    {!hotel&&<option value="">选择门店</option>}
    {hotels.map(h=><option key={scopeKey(h)} value={scopeKey(h)}>{h.hotelCode} · {h.hotelName}</option>)}
  </select>
}
export default function AnalysisWorkspace({hotels,hotel,destination,onNavigate,onSupport,onRecords,onTask,onPolicy,platformAdmin,canRevenueConfigure}:Props) {
  const { section, channel, code, forecast } = destination
  const [refresh,setRefresh]=useState(0)
  const [expanded,setExpanded]=useState(false)
  const group=section==='group'
  const selectable = hotels.filter(h=>h.lifecycleStatus!=='DELETED')
  const named = code ? selectable.filter(h=>h.hotelCode===code) : []
  const current = group ? undefined : code ? named.length===1?named[0]:undefined : hotel
  const peer=section==='peers'
  const open=(next:Area,h=current,c?:Channel)=>{
    setExpanded(false)
    onNavigate({section:next,channel:c},h)
  }
  const title=group?'集团经营驾驶舱':peer?'竞争圈分析':'单店经营'
  const key=current?current.tenantId+':'+current.hotelId:'all'
  const choose=(h:Hotel)=>onNavigate({section,channel,forecast:forecast==='hourly'&&!isHourlyForecastPilot(h)?undefined:forecast},h)
  const badTarget=!!code&&!current
  return <div className="workspace-analysis">
    <div className="workspace-head">
      {current?<HotelPicker hotels={selectable} hotel={current} select={choose}/>:<h1>{title}</h1>}
      <span className="workspace-sub">{group?'已授权 '+selectable.length+' 家门店':current?'单店经营':''}</span>
      <div className="workspace-commands">
        {current&&<button className="text-link" onClick={()=>onSupport(current,'overview')}>门店资料</button>}
        <button className="quiet-button" aria-label="刷新数据" onClick={()=>setRefresh(v=>v+1)}><Icon name="refresh"/><span>刷新</span></button>
      </div>
    </div>
    <nav className="workspace-nav" aria-label="经营分析栏目">
      {navigation.map(([target,label,short],i)=>
        <button key={target} className={i>3?'secondary-area':''} aria-current={target===section?'page':undefined} onClick={()=>open(target,current??hotel)}>
          <span>{label}</span><span>{short}</span>
        </button>)}
      <button className="area-more" aria-expanded={expanded} aria-current={navigation.slice(4).some(([k])=>k===section)?'page':undefined} onClick={()=>setExpanded(!expanded)}>
        {navigation.slice(4).find(([k])=>k===section)?.[2]??'更多'}<Icon name="chevron" size={12}/>
      </button>
    </nav>
    {expanded&&<div className="more-areas">{navigation.slice(4).map(([k,label])=><button key={k} onClick={()=>open(k,current??hotel)}>{label}</button>)}</div>}
    <Suspense fallback={<LoadingState label="正在加载经营数据…"/>}>
      {badTarget?<div role="alert" className="inline-message error">当前账号无法查看指定门店，请核对门店授权。</div>:
        peer?<CompetitionHub hotels={selectable} hotel={current} hideHotelPicker={!!current} initialHotelCode={code}
          initialChannel={channel} refreshKey={refresh} onHotelChange={choose} onCollectionHistory={onRecords}/>:
        !group&&!current?<div className="workspace-empty"><p>请选择要查看的门店</p><HotelPicker hotels={selectable} select={choose}/></div>:
        section==='forecast'&&current?<div className="workspace-forecast">
          <div className="workspace-switch">
            <button aria-pressed={!forecast} onClick={()=>open('forecast')}>出租率预测</button>
            <button aria-pressed={forecast==='review'} onClick={()=>onNavigate({section,forecast:'review'},current)}>出租率复盘</button>
            {isHourlyForecastPilot(current)&&<button aria-pressed={forecast==='hourly'} onClick={()=>onNavigate({section,forecast:'hourly'},current)}>整点预测</button>}
          </div>
          {forecast==='review'?<Review key={key+':'+refresh} context={current} canConfigure={canRevenueConfigure}/>:
            forecast==='hourly'&&isHourlyForecastPilot(current)?<Hourly key={key+':'+refresh} context={current} canConfigure={platformAdmin}/>:
            <Forecast key={key} context={current} refreshRevision={refresh}/>}
        </div>:
        <OperationsPage key={key+':'+section} hotels={hotels} platformAdmin={platformAdmin} initialTarget={current?{code:current.hotelCode}:null}
          area={section} refreshKey={refresh} onOpenHotel={h=>open('overview',h)} onOpenCollection={()=>onRecords(current)}
          onTask={onTask} onPolicy={onPolicy} onJump={target=>{
            if(!current)return
            if(target==='broadcast')onSupport(current,'broadcast')
            else if(target==='collection')onRecords(current)
            else if(target==='peers'||target==='daily'||target==='qunar')open('peers',current,target==='daily'?'ctrip':target==='qunar'?'qunar':'meituan')
            else open(target)
          }}/>}
    </Suspense>
  </div>
}
