import { useEffect, useRef, useState } from 'react'
import type { HotelContext } from '../../api/business'
import { loadChannelHistory, type ChannelHistory, type PeerSnapshot } from '../../api/channelHistory'
import { Icon, PlatformIcon } from '../../components/ConsoleUi'
import { Segments, time } from './common'
import { PeerChart } from './PeerChart'
import { PeerRecords } from './PeerRecords'
import { hourLabel, metrics, participants, roundsFor } from './peerSeries'
import { Choices, PeerTotals } from './PeerSelection'

type ScreenProps = {
  storeName:string; today:string; day:string; changeDay:(day:string)=>void
  snapshots:PeerSnapshot[]; warning?:string; standalone?:boolean; onCollectionHistory?:()=>void
}
export function PeerScreen({storeName,today,day,changeDay,snapshots,warning,standalone,onCollectionHistory}:ScreenProps) {
  const [choice,setChoice]=useState<PeerSnapshot['series']>()
  const [hour,setHour]=useState<number>()
  const [view,setView]=useState<'chart'|'list'|'detail'>('chart')
  const [fromPreview,setFromPreview]=useState(false)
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
  const missing=!!(owner && current && !hasPeers(current))
  const prior=missing
    ? [...all, ...roundsFor(snapshots,day,series==='joint'?'regular':'joint')]
      .filter(s=>s.hour!==current.hour && s.rows.some(r=>r.own && r.poiId===owner.poiId) && hasPeers(s))
      .sort((a,b)=>b.hour-a.hour)[0]
    : undefined
  const selected=hotels.filter(r=>r.own||!ids||ids.has(r.poiId))
  const detail=view==='detail'?hotels.find(r=>r.poiId===focus):undefined
  function show(next:typeof view,poi='') {
    setFocus(poi);setView(next)
    top.current?.scrollIntoView({block:'start'})
  }
  const returnToChart=detail && fromPreview
  const toggle=()=>show(view==='chart'||(detail&&!returnToChart)?'list':'chart')
  const summary=standalone && view==='chart'
  const shortfall=summary && missing
  return <section ref={top} className="pm" aria-label="竞对分时监测">
    <div className="spread wrap">
      <div className="grow">
        <div className="row wrap">
          {(!standalone||detail)&&<PlatformIcon name="MEITUAN"/>}
          {!summary&&<h2>{detail ? detail.name+' · 分时详情' : view==='chart'?'美团竞对分时监测':'竞对列表'}</h2>}
          {owner&&!summary&&<button className="text" onClick={toggle}>{detail&&!returnToChart?'‹ 返回竞对列表':view==='chart'?'竞对列表 ›':'‹ 返回多店对比'}</button>}
        </div>
        <p className="note"><span className="pm-day">{day}　</span>{current&&<>{hourLabel(current.hour)} 时段　实际采集 {time(current.capturedAt,true)}
          {current.sourceUpdatedAt&&<>　漏斗更新 {time(current.sourceUpdatedAt,true)}</>}</>} （北京时间）</p>
      </div>
      <div className="row wrap pm-active pm-period">
        {standalone&&<select className="pm-serial" aria-label="采集序列" value={series} onChange={e=>{
          setChoice(e.target.value==='joint'?'joint':'regular');setHour(undefined)
        }}><option value="regular">常规采集</option><option value="joint">联合采集</option></select>}
        <Segments options={['常规采集','联合采集']} value={series==='regular'?0:1}
          select={i=>{setChoice(i?'joint':'regular');setHour(undefined)}}/>
        <input type="date" aria-label="营业日期" value={day} max={today}
          onChange={e=>{const date=e.target.value;if(date&&date<=today){setHour(undefined);setIds(null);setView('chart');changeDay(date)}}}/>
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
    {!shortfall&&current?.issue&&<p className="amber" role="status">{current.issue}</p>}
    {!standalone&&prior&&<div><button type="button" className="text" onClick={()=>{
      setChoice(prior.series);setHour(prior.hour);show('chart')
    }}>查看最近有竞对数据的时段 · {prior.series==='joint'?'联合采集':'常规采集'} {hourLabel(prior.hour)}</button></div>}
    {!owner?(!warning&&!current?.issue&&<p role="status" className="box padded">{day===today?'该序列暂无有效榜单，请等待首次有效定时采集，或切换日期和采集序列。':'所选日期和采集序列暂无有效榜单。'}</p>):<>
      {summary&&current&&<PeerTotals hotels={hotels} selected={selected} metric={metric} current={current}
        select={select} comparison={!missing} change={next=>{
          setIds(next)
          setMode(next&&next.size>0&&next.size<=5?1:0)
        }}/>}
      {shortfall&&<div className="box padded pm-shortfall" role="status">
        <Icon name="alert" size={27}/>
        <h2>{current?.issue||'本轮暂无可用同行榜'}</h2>
        <p className="note">本店累计已保留，无法计算本轮竞对净增。</p>
        <div className="row wrap">
          {prior&&<button className="primary" type="button" onClick={()=>{
            setChoice(prior.series);setHour(prior.hour);show('chart')
          }}>查看{prior.series==='joint'?'联合采集':'常规采集'} {hourLabel(prior.hour)}</button>}
          {onCollectionHistory&&<button type="button" className="text" onClick={onCollectionHistory}>检查采集记录 ›</button>}
        </div>
      </div>}
      {!standalone&&view==='chart'&&<Choices hotels={hotels} selected={selected} change={setIds}/>}
      {!shortfall&&(view==='chart'||detail)&&<PeerChart summary={summary} hotels={detail ? detail.own ? [owner] : [owner,detail] : selected}
        rounds={rounds} metric={metrics[metric]} select={select} mode={detail?1:mode} setMode={setMode}
        openList={detail ? undefined : ()=>show('list')}/>}
      {summary&&!shortfall&&<PeerRecords rounds={rounds} owner={owner} preview={selected} shownMetric={metrics[metric]}
        open={id=>{setFromPreview(true);show('detail',id)}}/>}
      {view!=='chart'&&<PeerRecords rounds={rounds} owner={owner} detail={detail} shownMetric={metrics[metric]}
        open={id=>{setFromPreview(false);show('detail',id)}}/>}
    </>}
  </section>
}

export function PeerMonitor({context:{tenantId,hotelId},storeName,today,refresh,standalone=false,onCollectionHistory}:{
  context:HotelContext;storeName:string;today:string;refresh:number;standalone?:boolean;onCollectionHistory?:()=>void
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
    ? <p role="status" className="box padded">{history.status==='NOT_BOUND'
      ? '本店尚未绑定美团渠道，请先核对渠道配置。'
      : '本店尚未开通美团竞对分时监测，请核对门店授权。'}</p> : null
  const snapshots=history?.peerMonitor?.snapshots
  const ready=history && ['AVAILABLE','WRITE_FAILED'].includes(history.status) && Array.isArray(snapshots)
  const warning=result?.key!==key?'正在读取竞对分时记录…':!ready?'竞对分时记录暂不可用，请稍后刷新。'
    :history?.peerMonitor?.issue || (history?.status==='WRITE_FAILED'?'最近一次记录保存失败，以下历史可能不完整。':undefined)
  return <PeerScreen storeName={storeName} today={today} day={day} changeDay={changeDay}
    standalone={standalone} onCollectionHistory={onCollectionHistory} warning={warning} snapshots={ready?snapshots:[]}/>
}
