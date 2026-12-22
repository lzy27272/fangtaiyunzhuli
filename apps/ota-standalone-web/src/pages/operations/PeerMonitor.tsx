import { useEffect, useRef, useState } from 'react'
import type { HotelContext } from '../../api/business'
import { loadChannelHistory, type ChannelHistory, type PeerRow, type PeerSnapshot } from '../../api/channelHistory'
import { Icon, PlatformIcon } from '../../components/ConsoleUi'
import { Badge, Segments, time } from './common'
import { PeerChart } from './PeerChart'
import { PeerRecords } from './PeerRecords'
import { hourLabel, metrics, participants, roundsFor } from './peerSeries'

function Choices({hotels,selected,change}:{
  hotels:PeerRow[];selected:PeerRow[];change:(ids:Set<string>|null)=>void
}) {
  const [search,setSearch]=useState('')
  const peers=hotels.slice(1)
  const visible=peers.filter(r=>r.name.toLowerCase().includes(search.trim().toLowerCase()))
  const ids=new Set(selected.slice(1).map(r=>r.poiId))
  function toggle(id:string) {
    const next=new Set(ids)
    if(next.has(id)) next.delete(id)
    else next.add(id)
    change(next.size===peers.length ? null : next)
  }
  return <section className="box padded">
    <div className="spread wrap">
      <div className="row wrap"><h3>选择竞对</h3>
        <b className="green" aria-live="polite">已选 {ids.size} / {peers.length} 家</b>
        <Badge color="green">{hotels[0].name} · 本店固定</Badge>
      </div>
      <div className="row wrap">
        <label className="search"><Icon name="search" size={15}/>
          <input aria-label="搜索竞对" placeholder="搜索竞对" type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <button className="text" onClick={()=>{change(null);setSearch('')}}>全选</button>
        <button className="text" onClick={()=>{change(new Set());setSearch('')}}>清空竞对</button>
      </div>
    </div>
    <div className="pm-choices">{visible.map(r=><label key={r.poiId} title={r.name} className={ids.has(r.poiId)?'pm-checked':''}>
      <input type="checkbox" checked={ids.has(r.poiId)} aria-label={r.name} onChange={()=>toggle(r.poiId)}/>
      <span>{r.name}</span>
    </label>)}</div>
    {!visible.length&&<small>{peers.length?'没有匹配的竞对，已勾选的门店保持不变。':'本轮暂无可用竞对，保留本店记录。'}</small>}
  </section>
}

type ScreenProps = {
  storeName:string; today:string; day:string; changeDay:(day:string)=>void
  snapshots:PeerSnapshot[]; warning?:string
}
export function PeerScreen({storeName,today,day,changeDay,snapshots,warning}:ScreenProps) {
  const [choice,setChoice]=useState<PeerSnapshot['series']>()
  const [hour,setHour]=useState<number>()
  const [view,setView]=useState<'chart'|'list'|'detail'>('chart')
  const [focus,setFocus]=useState('')
  const [ids,setIds]=useState<Set<string>|null>(null)
  const [mode,setMode]=useState(0)
  const [metric,select]=useState(1)
  const top=useRef<HTMLElement>(null)
  const latest=snapshots.filter(s=>s.day===day).sort((a,b)=>b.hour-a.hour)[0]
  const series=choice??latest?.series??'regular'
  const all=roundsFor(snapshots,day,series)
  const current=all.find(s=>s.hour===hour)??all.at(-1)
  const index=current?all.indexOf(current):-1
  const rounds=all.slice(0,index+1)
  const hotels=participants(rounds,storeName)
  const owner=hotels[0]
  // Only offer an explicit jump. Keep the latest failed round and its gaps visible.
  const hasPeers=(s:PeerSnapshot)=>s.rows.some(r=>!r.own && metrics.some(k=>Number.isFinite(r[k].value) || r[k].range))
  const prior=owner && current && !hasPeers(current)
    ? [...rounds, ...roundsFor(snapshots,day,series==='joint'?'regular':'joint')]
      .filter(s=>s.hour<current.hour && s.rows.some(r=>r.own && r.poiId===owner.poiId) && hasPeers(s))
      .sort((a,b)=>b.hour-a.hour)[0]
    : undefined
  const selected=hotels.filter(r=>r.own||!ids||ids.has(r.poiId))
  const detail=view==='detail'?hotels.find(r=>r.poiId===focus):undefined
  function show(next:typeof view,poi='') {
    setFocus(poi);setView(next)
    top.current?.scrollIntoView({block:'start'})
  }
  const toggle=()=>show(view==='chart'||detail?'list':'chart')
  return <section ref={top} className="pm" aria-label="竞对分时监测">
    <div className="spread wrap">
      <div className="grow">
        <div className="row wrap">
          <PlatformIcon name="MEITUAN"/>
          <h2>{detail ? detail.name+' · 分时详情' : view==='chart'?'美团竞对分时监测':'竞对列表'}</h2>
          {owner&&<button className="text" onClick={toggle}>{detail?'‹ 返回竞对列表':view==='chart'?'竞对列表 ›':'‹ 返回多店对比'}</button>}
        </div>
        <p className="note">{day}　{current&&<>{hourLabel(current.hour)} 时段　实际采集 {time(current.capturedAt,true)}　
          {current.sourceUpdatedAt&&<>漏斗更新 {time(current.sourceUpdatedAt,true)}　</>}</>}北京时间</p>
      </div>
      <div className="row wrap pm-active">
        <Segments options={['常规采集','联合采集']} value={series==='regular'?0:1}
          select={i=>{setChoice(i?'joint':'regular');setHour(undefined)}}/>
        <input type="date" aria-label="营业日期" value={day} max={today}
          onChange={e=>{const date=e.target.value;if(date&&date<=today){setHour(undefined);changeDay(date)}}}/>
        {current&&<div className="pm-hour">
          <button aria-label="上一时段" disabled={index<=0} onClick={()=>setHour(all[index-1].hour)}>‹</button>
          <select aria-label="时段" value={current.hour} onChange={e=>setHour(Number(e.target.value))}>
            {all.map(s=><option key={s.hour} value={s.hour}>{hourLabel(s.hour)}</option>)}
          </select>
          <button aria-label="下一时段" disabled={index===all.length-1} onClick={()=>setHour(all[index+1].hour)}>›</button>
        </div>}
      </div>
    </div>
    {warning&&<p className="amber" role="status">{warning}</p>}
    {current?.issue&&<p className="amber" role="status">{current.issue}</p>}
    {prior&&<div><button type="button" className="text" onClick={()=>{
      setChoice(prior.series);setHour(prior.hour);show('chart')
    }}>查看最近有竞对数据的时段 · {prior.series==='joint'?'联合采集':'常规采集'} {hourLabel(prior.hour)}</button></div>}
    {!owner?(!warning&&!current?.issue&&<p role="status" className="box padded">{day===today?'该序列暂无有效榜单，请等待首次有效定时采集，或切换日期和采集序列。':'所选日期和采集序列暂无有效榜单。'}</p>):<>
      {view==='chart'&&<Choices hotels={hotels} selected={selected} change={setIds}/>}
      {(view==='chart'||detail)&&<PeerChart hotels={detail ? detail.own ? [owner] : [owner,detail] : selected}
        rounds={rounds} metric={metrics[metric]} select={select} mode={detail?1:mode} setMode={setMode}
        openList={detail ? undefined : ()=>show('list')}/>}
      {view!=='chart'&&<PeerRecords rounds={rounds} owner={owner} detail={detail} open={id=>show('detail',id)}/>}
    </>}
  </section>
}

export function PeerMonitor({context:{tenantId,hotelId},storeName,today,refresh,standalone=false}:{
  context:HotelContext;storeName:string;today:string;refresh:number;standalone?:boolean
}) {
  const [date,changeDay]=useState<string>()
  const day=date??today
  const [result,setResult]=useState<{key:string;history?:ChannelHistory}>()
  const key=JSON.stringify([tenantId,hotelId,day,refresh])
  useEffect(()=>{
    const controller=new AbortController()
    loadChannelHistory({tenantId,hotelId},'MEITUAN',day,controller.signal,{optionalChannel:true})
      .then(history=>{if(!controller.signal.aborted)setResult({key,history})})
      .catch(()=>{if(!controller.signal.aborted)setResult({key})})
    return ()=>controller.abort()
  },[key,tenantId,hotelId,day])
  const history=result?.key===key ? result.history : undefined
  if(!result) return standalone ? <p role="status">正在读取美团竞对记录…</p> : null
  if(result.key===key && (!history || history.status==='UNAVAILABLE')) {
    return <p role="status" className="note">美团渠道记录暂不可用，请刷新后重试。</p>
  }
  if(history && (!history.peerMonitor?.enabled || history.status==='NOT_BOUND')) return standalone
    ? <p role="status">本店的美团竞对授权或门店绑定已变化，请刷新状态。</p> : null
  const snapshots=history?.peerMonitor?.snapshots
  const ready=history && ['AVAILABLE','WRITE_FAILED'].includes(history.status) && Array.isArray(snapshots)
  const warning=result?.key!==key?'正在读取竞对分时记录…':!ready?'竞对分时记录暂不可用，请稍后刷新。'
    :history?.peerMonitor?.issue || (history?.status==='WRITE_FAILED'?'最近一次记录保存失败，以下历史可能不完整。':undefined)
  return <PeerScreen storeName={storeName} today={today} day={day} changeDay={changeDay}
    warning={warning} snapshots={ready?snapshots:[]}/>
}
