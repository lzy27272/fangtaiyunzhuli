import { useEffect, useRef, useState, type SyntheticEvent } from 'react'
import type { PeerRow, PeerSnapshot, PeerValue } from '../../api/channelHistory'
import { fmt, Segments, valid } from './common'
import { display, exactDelta, labelsFor, metricNames, metrics, period, unit, type Metric } from './peerSeries'

const palette = ['#007757','#447dcb','#915bbc','#d88926','#258da0','#db6377','#49647c','#ba7350',
  '#655ed1','#739f49','#bc4d96','#287598','#966358','#657d38','#3f4c8a','#c67415','#387b86',
  '#885571','#c1533d','#7285ac','#6e65a4']
const slotColors = ['#bdd5ef','#83acd9','#477bb9','#7458ae','#d88926','#258da0']
type Point = {hotel:PeerRow; hour:number; v?:PeerValue}
type PlotProps = {hotels:PeerRow[];rounds:PeerSnapshot[];metric:Metric;byTime:boolean;summary?:boolean}
type Tip = {left:number;top:number;points:Point[]}

function Plot({hotels,rounds,metric,byTime,summary}:PlotProps) {
  const container = useRef<HTMLDivElement>(null)
  const [width,setWidth] = useState(1000)
  const [tip,setTip] = useState<Tip>()
  useEffect(()=>{
    const observer=new ResizeObserver(([item])=>setWidth(item.contentRect.width))
    observer.observe(container.current!)
    return ()=>observer.disconnect()
  },[])
  const hours = rounds.slice(1).map(s=>s.hour)
  const labels=labelsFor(hotels)
  const groups = byTime ? hours.length : hotels.length
  const bars = byTime ? hotels.length : hours.length
  const colors = byTime ? hotels.map((_,i)=>palette[i] || 'hsl('+i*137.51+' 55% 43%)') : hours.map((_,i)=>i===hours.length-1?'#007451':slotColors[i])
  const series = hotels.map(hotel=>rounds.slice(1).map(s=>({
    hotel,hour:s.hour,v:s.rows.find(r=>r.poiId===hotel.poiId)?.[metric],
  })))
  const values = series.flatMap(entries=>entries.flatMap(({v})=>v?.deltaRange ?? [v?.delta])).filter(valid)
  const peak=Math.max(1,...values), bottom=Math.min(0,...values)
  const distance=(peak-bottom)/4
  const granularity = distance>100 ? 50 : distance>15 ? 5 : 1
  const tick = Math.ceil(distance/granularity)*granularity
  const first=Math.floor(bottom/tick), last=Math.ceil(peak/tick)
  const height=width<600 ? 184 : byTime ? 245 : 206
  const margin=summary&&(width<600||!byTime) ? Math.max(34,String(tick*last).length*8+17) : byTime?62:86
  const widest=Math.max(0,...series.flatMap(entries=>entries.map(({v})=>display(v,true,false).length)))
  const dense=width<600 && byTime && summary && hotels.length<=4 && widest<=3 && hours.length<=4
  const minBand=dense ? Math.max(66,bars*(widest<=2?16:20)+6) : byTime ? Math.max(118,(Math.max(27,widest*8+10)*bars)+14) : Math.max(58,bars*10+9,widest*8+12)
  const w=Math.max(width-1,margin+minBand*groups+4)
  const band=(w-margin-4)/groups, step=Math.min(54,(band-10)/bars)
  const barWidth=Math.min(33,step*.77)
  const y=(n:number)=>24+height*(last-n/tick)/(last-first)
  const base=y(0), axis=height+24, compact=byTime && bars>7
  const h=axis+(byTime ? compact?107:46 : 40+(summary?0:hours.length*26))
  const legend=byTime ? hotels.map(r=>(r.own?'本店 · ':'')+r.name) : hours.map(hour=>width<600 ? (hour-2)+'–'+hour+' 时' : period(hour))
  const show=(event:SyntheticEvent<SVGGElement>,points:Point[])=>{
    const box=event.currentTarget.getBoundingClientRect()
    const left=Math.max(6,Math.min(window.innerWidth-280,box.x+box.width/2+12))
    const top=Math.max(5,Math.min(window.innerHeight-90-24*points.length,box.y+22))
    setTip({left,top,points})
  }
  const hint=(points:Point[])=>({
    role:'img',tabIndex:0,className:'pm-group',
    'aria-label':points[0].hotel.name+' '+points.map(p=>period(p.hour)+' 净增 '+display(p.v,true)).join('，'),
    onMouseEnter:(event:SyntheticEvent<SVGGElement>)=>show(event,points),
    onFocus:(event:SyntheticEvent<SVGGElement>)=>show(event,points),
    onClick:(event:SyntheticEvent<SVGGElement>)=>show(event,points),
    onMouseLeave:()=>setTip(undefined), onBlur:()=>setTip(undefined),
  })
  const drawBar=(p:Point,cx:number,index:number)=>{
    const d=exactDelta(p.v),range=p.v?.deltaRange
    const [lo,hi]=range ?? [d??0,d??0]
    const fill=colors[index]
    const solid=lo>0?lo:hi<0?hi:0
    return <g key={index} {...(byTime?hint([p]):{})}>
      {byTime&&<rect className="pm-hit" x={cx-step/2} width={step} height={axis+1}/>}
      {solid!==0&&<rect x={cx-barWidth/2} y={Math.min(y(solid),base)} width={barWidth}
        height={Math.abs(y(solid)-base)} fill={fill} rx={Math.min(3,barWidth/4)}/>}
      {range&&<rect x={cx-barWidth/2} y={y(hi)} width={barWidth}
        height={Math.max(1,y(lo)-y(hi))} fill="#ffe1ac" stroke="#bd7918"/>}
      {(byTime||(summary&&index===bars-1))&&<text x={cx} y={hi<0?y(lo)+14:y(hi)-6} fill={hi<0?'#a03828':d===null?'#6d776f':fill}
        fontWeight={650} fontSize={dense?10:compact||summary?11:13}>{display(p.v,true,false).replaceAll(' ','')}</text>}
      {compact&&<text x={cx} y={axis+20} writingMode="vertical-rl" textAnchor="start">{labels[index]}</text>}
    </g>
  }
  return <>
    <div className="spread wrap pm-key">
      <small>新增{metricNames[metric]}（{unit(metric)}）{w>width&&' · 左右滑动查看'}</small>
      <div className="row wrap">{legend.map((label,i)=>
        <span key={i} title={label}><i style={{background:colors[i]}}/>{label}</span>)}</div>
    </div>
    <div ref={container} className="pm-scroll" onScroll={()=>setTip(undefined)} onKeyDown={e=>{if(e.key==='Escape')setTip(undefined)}}>
      <svg className="pm-plot" width={w} height={h} viewBox={'0 0 '+w+' '+h} role="group"
        aria-label={hotels.length+' 家酒店 '+hours.length+' 个时段的'+metricNames[metric]+'净增'} textAnchor="middle">
        {!byTime&&hotels.map((r,i)=><rect key={r.poiId} x={margin+band*i} width={band} y={4}
          height={r.own?h-6:axis+29} rx={4} fill={r.own?'#e5f4eb':i%2?'white':'#f7f9fa'}/>)}
        {Array.from({length:last-first+1},(_,i)=>(first+i)*tick).map(n=><g key={n}>
          <text x={margin-10} y={y(n)+4} textAnchor="end" fill="#697d75">{fmt(n)}</text>
          <line x1={margin} x2={w} y1={y(n)} y2={y(n)} stroke={n?'#dce6e1':'#b5c9c0'} strokeDasharray={n?'4 4':undefined}/>
        </g>)}
        {!byTime&&!summary&&hours.map((hour,i)=><g key={hour}>
          <line y1={axis+33+26*i} y2={axis+33+26*i} x2={w} stroke="#e5ece9"/>
          <rect x={3} y={axis+42+26*i} width={8} height={8} fill={colors[i]} rx={2}/>
          <text x={17} y={axis+51+26*i} textAnchor="start">{hour-2}–{hour} 时</text>
        </g>)}
        {Array.from({length:groups},(_,k)=>{
          const points=byTime?series.map(entries=>entries[k]):series[k]
          const center=margin+(k+.5)*band
          return <g key={k} {...(!byTime?hint(points):{})}>
            {byTime ? k>0 && <line x1={center-band/2} x2={center-band/2} y1={12} y2={axis} stroke="#e1eae5"/>
              : <rect className="pm-hit" x={center-band/2} y={4} width={band} height={h-4} rx={4}/>}
            {points.map((point,i)=>drawBar(point,center+(i-(bars-1)/2)*step,i))}
            <text x={center} y={axis+(compact?93:23)} fontWeight={650} fill={!k&&!byTime?'#006746':'#234238'}>
              {byTime ? dense?hours[k]-2+'–'+hours[k]+' 时':period(hours[k]) : !k&&summary?'本店':labels[k]}</text>
            {!byTime&&!summary&&points.map(({v},i)=><text key={i} x={center} y={axis+51+26*i}
              fill={valid(v?.delta)&&v.delta<0?'#ae3828':!k?'#005e3f':'#334d43'}
              fontWeight={!k||i===bars-1?660:450}>{display(v,true,false).replaceAll(' ','')}</text>)}
          </g>
        })}
      </svg>
    </div>
    {tip&&<div role="tooltip" className="pm-tip" style={{top:tip.top,left:tip.left}}>
      <strong>{tip.points[0].hotel.name} · {metricNames[metric]}</strong>
      {tip.points.map(p=><div key={p.hour} className="spread"><span>{period(p.hour)}</span><b>{display(p.v,true)} {unit(metric)}</b></div>)}
    </div>}
    <p className="note">人数按当日去重累计值相减。竞对数据为榜单推算，区间用浅橙色标出，缺少可比记录时显示“—”。</p>
  </>
}

export function PeerChart({hotels,rounds,metric,select,openList,mode,setMode,summary}:{
  hotels:PeerRow[];rounds:PeerSnapshot[];metric:Metric;select:(i:number)=>void
  openList?:()=>void;summary?:boolean;mode:number;setMode:(i:number)=>void
}) {
  const current=rounds.at(-1)!
  const value=(r:PeerRow)=>exactDelta(current.rows.find(entry=>entry.poiId===r.poiId)?.[metric])
  const own=value(hotels[0]), peers=hotels.slice(1).map(value).filter(valid)
  const n=hotels.length-1
  return <section className="box padded pm-chart">
    <div className="spread wrap">
      <div className="row wrap"><h2>各时段净增对比</h2><small>{n?'本店 + '+n+' 家竞对':'仅看本店'}</small></div>
      <div className="row wrap">
        {openList&&<Segments options={['按门店','按时段']} value={mode} select={setMode}/>}
        {!summary&&<div className="pm-active"><Segments options={['曝光','浏览','支付']} value={metrics.indexOf(metric)} select={select}/></div>}
      </div>
    </div>
    {rounds.length>1?<Plot summary={summary||!openList} hotels={hotels} rounds={rounds} metric={metric} byTime={mode===1}
      key={[metric,mode,current.hour,current.series,...hotels.map(r=>r.poiId)].join(':')}/>:null}
    <div className="spread wrap pm-insight">
      <span>{rounds.length===1?'当日首轮仅建立累计基准，下一轮可比较净增。':
        <><b>{period(current.hour)}</b>　{valid(own)?<>本店净增 <b>{own} {unit(metric)}</b>
          {!openList&&peers.length===1?<>，{hotels[1].name}{peers[0]===own?'与本店持平':<>比本店{peers[0]>own?'多':'少'} <b>{Math.abs(peers[0]-own)} {unit(metric)}</b></>}</>:peers.length>0&&<>，所选 {peers.length} 家可比竞对中有 <b>{peers.filter(v=>v>own).length} 家</b> 高于本店</>}。</>:'本店本时段暂无可比记录。'}</>}</span>
      {openList&&<button className="text" onClick={openList}>查看分时明细 ›</button>}
    </div>
  </section>
}
