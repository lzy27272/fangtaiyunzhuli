import { useState, type ReactNode } from 'react'
import type { SimulationHotelView } from '../api/business'
import { loadOperations } from '../api/operations'
import { EmptyState, Icon } from '../components/ConsoleUi'
import { directoryReport, filters, pmsStatus, type DirectoryReport, type Filter, type Health } from './directoryModel'
import { fmt, money, pct, time, valid } from './operations/common'
import './storeDirectory.css'

export { classify, type DirectoryReport } from './directoryModel'
export async function readDirectory(hotels:SimulationHotelView[],signal:AbortSignal) {
  return directoryReport(await loadOperations(signal), hotels)
}
type DirectoryRow = {
  hotel: SimulationHotelView; system: string; health?: Health; detail?: ReactNode; action?: ReactNode
}
type Props = {
  rows: DirectoryRow[]; report?: DirectoryReport; checking:boolean
  onOpen:(hotel:SimulationHotelView)=>void; onGroup?:()=>void; onException:()=>void
}
const sortOptions = { index:'门店编号', occ:'当前出租率', forecastOcc:'预计收盘', available:'剩余可售', revenue:'房费收入', time:'最近更新' }
type Sort = keyof typeof sortOptions
const batchSize=10
const width=(v:number)=>Math.max(0,Math.min(v,100))+'%'

export function StoreDirectory({rows,report,checking,onOpen,onGroup,onException}:Props) {
  const [filter,setFilter]=useState<Filter>('ALL')
  const [search,setSearch]=useState('')
  const [sort,setSort]=useState<Sort>('index')
  const [ascending,setAscending]=useState(true)
  const [page,setPage]=useState(0)
  const [detail,setDetail]=useState('')
  const selectFilter=(value:Filter)=>{setPage(0);setFilter(value)}
  const changeSort=(key:Sort)=>{setPage(0);setSort(key);setAscending(key===sort?!ascending:key==='index')}
  const counts=(key:Filter)=>rows.filter(row=>matches(row,key)).length
  function matches(row:DirectoryRow,key:Filter){
    return key==='ALL' || (key==='NORMAL' ? row.health?.state==='NORMAL': row.health?.flags.has(key))
  }
  const query=search.trim().toLowerCase()
  const list=rows.filter(row=>matches(row,filter) &&
    [row.hotel.hotelCode,row.hotel.hotelName,row.system].some(value=>value.toLowerCase().includes(query))
  ).map(row=>{
    const raw=report?.values.get(row.hotel.hotelId)
    const note=report?pmsStatus(raw,report.date,report.now):''
    const p=note?undefined:raw
    return {...row,p,note,at:raw?.observedAt}
  }).sort((left,right)=>{
    const idOrder=left.hotel.hotelCode.localeCompare(right.hotel.hotelCode,'zh-CN',{numeric:true})
    if(sort==='index')return ascending?idOrder:-idOrder
    const a=sort==='time'?Date.parse(left.at??''):left.p?.[sort]
    const b=sort==='time'?Date.parse(right.at??''):right.p?.[sort]
    return (valid(a)&&valid(b)?(ascending?a-b:b-a):Number(valid(b))-Number(valid(a)))||idOrder
  })
  const endPage=Math.max(0,Math.ceil(list.length/batchSize)-1)
  const current=Math.min(page,endPage),start=current*batchSize
  const header=(key:Sort,title?:string)=><button type="button" onClick={()=>changeSort(key)}
    aria-label={'按'+sortOptions[key]+(sort===key&&ascending?'降序':'升序')}>{title??sortOptions[key]}{sort===key?(ascending?' ↑':' ↓'):''}</button>
  const p=report?.summary
  const issues=rows.reduce((sum,row)=>sum+(row.health?.faults??0),0)
  const selected=(key:Filter)=>{setSearch('');selectFilter(filter===key?'ALL':key)}
  return <>
    <div className="dir-kpis">
      <button type="button" onClick={onGroup}><span>综合出租率<Icon name="chevron" size={14}/></span>
        <strong>{pct(p?.occ)}</strong><small>预计收盘 {pct(p?.forecastOcc)}</small></button>
      <button type="button" onClick={onGroup}><span>今日房费收入<Icon name="chevron" size={14}/></span>
        <strong>{money(p?.revenue)}</strong><small>目标达成 {pct(p?.completion)}</small></button>
      <button type="button" aria-pressed={filter==='FAULT'} onClick={()=>selected('FAULT')}>
        <span>运行异常<Icon name="chevron" size={14}/></span>
        <strong>{checking?'—':counts('FAULT')} <small>家</small></strong>
        <small className={issues&&!checking?'dir-fault':''}>{checking?'核对中':'涉及 '+issues+' 个异常来源'}</small></button>
      <button type="button" aria-pressed={filter==='SETUP'} onClick={()=>selected('SETUP')}>
        <span>待配置<Icon name="chevron" size={14}/></span>
        <strong>{checking?'—':counts('SETUP')} <small>家</small></strong>
        <small>{checking?'核对中':'查看接入状态'}</small></button>
    </div>
    <section className="dir-roster" aria-label="门店经营情况">
      <div className="dir-tools">
        <h2>门店经营情况 <small>共 {rows.length} 家</small></h2>
        <select aria-label="筛选门店状态" value={filter} onChange={e=>selectFilter(e.target.value as Filter)}>
          {(Object.keys(filters) as Filter[]).map(k=><option key={k} value={k}>{filters[k]} {k==='ALL'||checking?'':counts(k)}</option>)}
        </select>
        <label><Icon name="search" size={16}/><input aria-label="搜索门店" type="search" placeholder="搜索店名、编号或 PMS"
          value={search} onChange={e=>{setSearch(e.target.value);setPage(0)}}/></label>
        <select className="dir-order" value={sort} aria-label="排序指标" onChange={e=>changeSort(e.target.value as Sort)}>
          {(Object.keys(sortOptions) as Sort[]).map(key=><option key={key} value={key}>{sortOptions[key]}</option>)}
        </select>
        <button className="dir-order" type="button" onClick={()=>changeSort(sort)}>{ascending?'升序':'降序'}</button>
      </div>
      <div className="dir-grid dir-head">
        {header('index','门店')}{header('occ')}{header('forecastOcc','预计 24:00')}{header('available')}{header('revenue')}
        <span>运行状态</span>{header('time')}<span>操作</span>
      </div>
      {!list.length && <EmptyState title="没有符合条件的门店" detail="请调整搜索词或门店状态。"/>}
      {list.slice(start,start+batchSize).map(({hotel,health,detail:drawer,action,p,at,note})=>{
        const key=hotel.tenantId+':'+hotel.hotelId
        const open=detail===key
        const label=health?.label??'核对中'
        return <article key={key} className="dir-entry">
          <div className="dir-grid">
            <button type="button" className="dir-store" onClick={()=>onOpen(hotel)}>
              <span>{hotel.hotelCode}</span><b>{hotel.hotelName}</b>
            </button>
            <div className="dir-occ"><small>当前出租率</small><strong>{pct(p?.occ)}</strong>
              <div className="dir-bar" aria-hidden="true">
                {valid(p?.forecastOcc)&&<i style={{width:width(p.forecastOcc)}}/>}
                {valid(p?.occ)&&<b style={{width:width(p.occ)}}/>}
              </div>
            </div>
            <div><small>预计收盘</small><strong>{pct(p?.forecastOcc)}</strong></div>
            <div><small>余房</small><strong>{fmt(p?.available,' 间')}</strong></div>
            <div><small>房费收入</small><strong>{money(p?.revenue)}</strong></div>
            <button type="button" className={'dir-state dir-'+(health?.state??'UNKNOWN')} disabled={!drawer} aria-expanded={open}
              aria-label={hotel.hotelCode+' '+label+'，查看渠道状态'} onClick={()=>setDetail(open?'':key)}>
              <span>{label}{health && health.faults>1?' 等'+health.faults+'项':''}</span><Icon name="chevron" size={13}/>
            </button>
            <span className="dir-time" title={at?time(at):undefined}>{note|| (at?time(at,true):'—')}</span>
            {action??<button className="dir-action" type="button" onClick={()=>onOpen(hotel)}>经营概览 <Icon name="chevron" size={14}/></button>}
          </div>
          {open&&drawer&&<div className="dir-detail">{drawer}</div>}
        </article>
      })}
      <div className="dir-footer">
        <small>{list.length?'显示 '+(start+1)+'–'+Math.min(start+batchSize,list.length)+' 家，共 '+list.length+' 家':'共 0 家'}</small>
        <button type="button" className="text-link" onClick={onException}>异常处理</button>
        {current>0 && <button type="button" className="quiet-button" onClick={()=>setPage(current-1)}>上一页</button>}
        {current<endPage && <button type="button" className="quiet-button" onClick={()=>setPage(current+1)}>下一页</button>}
      </div>
    </section>
    <small className="dir-legend">{report && report.date+' · '+p?.basis} 仅展示当日一小时内的经营快照。点击状态查看各渠道，门店可同时有多种状态。</small>
  </>
}
