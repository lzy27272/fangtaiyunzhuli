import { useState } from 'react'
import type { Operations, Store, Task } from '../../api/operations'
import { Icon } from '../../components/ConsoleUi'
import { Badge, fmt, labels, levelColor, money, nameOf, Note, openTasks, pct, platforms, projectedDifference, Segments, sign, Table, time, valid } from './common'
import { byUrgency, Tasks } from './Tasks'

type Select = (store:Store)=>void
export function SalesChart({ source, explain }: { source:Operations['group'] | Store; explain:()=>void }) {
  const [kind,setKind]=useState(0)
  const [pointHour,setPointHour]=useState<number>()
  const p = 'summary' in source ? source.summary : source.pms
  const actual = kind ? 'occ' : 'revenue'
  const target = kind || 'summary' in source&&p.paired!==source.covered ? null : p.target
  const projected = kind ? p.forecastOcc : p.forecast
  const format = kind ? pct : money
  const data = source.trend.flatMap(point=>{
    const value = point[actual]
    if (!valid(value) || !Number.isFinite(Date.parse(point.at))) return []
    const date = new Date(Date.parse(point.at)+8*3600000)
    const h = date.getUTCHours()+date.getUTCMinutes()/60
    const covered='covered' in point?point.covered:null
    return [{ h, value, covered, label:time(point.at,true)+' · '+format(value)+(valid(covered) ? ' · '+covered+' 家':'') }]
  }).sort((a,b)=>a.h-b.h)
  const last = data.at(-1)
  const selected=data.find(p=>p.h===pointHour)??last
  const min = Math.min(0,...data.map(d=>d.value))
  const max = Math.max(kind ? 100 : 1,target??0,projected??0,...data.map(d=>d.value))
  const x = (hour:number)=>78+hour*22
  const y = (n:number)=>191-(n-min)*158/(max-min)
  return <section className="box padded chart">
    <div className="spread boxhd"><h2>{kind?'出租率变化':valid(target)?'房费目标达成进度':'房费收入进度'}</h2>
      <Segments options={['房费','出租率']} value={kind} select={setKind}/></div>
    <div className="chartPane">
      <div className="legend wrap"><span><b/>当日实绩</span>
        {!kind&&valid(p.completion)&&<strong className="green">达成 {pct(p.completion)}</strong>}
        {valid(projected) && <span><b className="dash"/>日终预测</span>}{valid(target)&&<span><b className="target"/>营业目标</span>}
      </div>
      {!last ? <p className="empty">暂无可比的日内快照</p> :
      <svg className="graph" viewBox="0 0 634 235" role="img" aria-label={'当日实绩 '+last.label+'，日终预测 '+format(projected)}>
        {[0,1,2,3,4].map(i=>{
          const value=min+(max-min)*i/4
          return <g key={i}><line x1={78} x2={606} y1={y(value)} y2={y(value)} stroke="#e0e9e5" strokeDasharray={i?"4 4":undefined}/>
            <text x={69} y={y(value)+4} fill="#526960" textAnchor="end">{!kind&&value>=10000?fmt(value/10000,'万',1):fmt(value,kind?'%':'',0)}</text></g>
        })}
        {[0,4,8,12,16,20,24].map(h=><text textAnchor="middle" key={h} x={x(h)} y="214" fill="#536d62">{h}:00</text>)}
        {valid(target)&&<line x1={78} x2={606} y1={y(target)} y2={y(target)} stroke="#b47a23" strokeDasharray="5 4"/>}
        {data.map((d,i)=>i>0&&d.covered===data[i-1].covered&&<line key={i} x1={x(data[i-1].h)} x2={x(d.h)}
          y1={y(data[i-1].value)} y2={y(d.value)} stroke="#007557" strokeWidth={3} strokeLinecap="round"/>)}
        {valid(projected)&& <g>
          <line x1={x(last.h)} x2={606} y1={y(last.value)} y2={y(projected)} stroke="#198963" strokeWidth={2} strokeDasharray="5 4"/>
          <text x={606} y={y(projected)-9} fill="#016844" textAnchor="end">{format(projected)}</text>
        </g>}
        {data.map((d,i)=><g key={i} className="mark" tabIndex={0} aria-label={d.label}
          onFocus={()=>setPointHour(d.h)} onBlur={()=>setPointHour(undefined)}
          onPointerDown={()=>setPointHour(d.h)} onMouseEnter={()=>setPointHour(d.h)} onMouseLeave={()=>setPointHour(undefined)}>
          <title>{d.label}</title><circle cx={x(d.h)} cy={y(d.value)} r={16} fill="transparent"/>
          <circle cx={x(d.h)} cy={y(d.value)} r={selected===d?6:4} fill="white" stroke="#007557" strokeWidth={2}/></g>)}
      </svg>}
    </div>
    <div className="chartNote"><span>{selected?.label}　预计日终 <strong>{format(projected)}</strong></span>
      <button className="text" onClick={explain}>预测依据</button></div>
  </section>
}

function completion(s:Store) {
  const {target,forecast}=s.pms
  return valid(forecast)&&valid(target)&&target>0 ? forecast/target*100 : null
}
const columns = ['当前房费','出租率','今日目标','日终预测','预计完成率','预计差额']
const values = (s:Store)=>[s.pms.revenue,s.pms.occ,s.pms.target,s.pms.forecast,completion(s),projectedDifference(s.pms)]
function Growth({store}:{store:Store}) {
  const rows=store.channels.flatMap(c=>c.metrics.filter(m=>['EXPOSURE_UV','APP_VISITORS','BROWSE_UV'].includes(m.id)
    &&valid(m.gap)&&!m.reason&&m.freshness==='FRESH').map(m=>
    <div key={m.id}><small>{platforms[c.platformCode]}{labels[m.id]}</small> <b>{sign(m.gap)}</b></div>))
  return <>{rows.length?rows:'—'}</>
}

function Compare({stores,select,rankings,day}: {stores:Store[]; select:Select; rankings:()=>void; day:string}) {
  const [filter,setFilter]=useState(0)
  const [query,setQuery]=useState('')
  const [sort,setSort]=useState({index:5,dir:1})
  const [page,setPage]=useState(0)
  const rows=stores.filter(s=>{
    const gap=s.pms.forecastGap
    return nameOf(s).toLowerCase().includes(query.trim().toLowerCase()) &&
      (!filter || valid(gap) && (filter===1 ? gap>0 : gap<=0))
  }).sort((a,b)=>{
    const va=a.pms.businessDate===day ? values(a)[sort.index]:null
    const vb=b.pms.businessDate===day ? values(b)[sort.index]:null
    return (valid(va)&&valid(vb) ? sort.dir*(va-vb) : Number(valid(vb))-Number(valid(va))) || a.hotelCode.localeCompare(b.hotelCode)
  })
  const pages=Math.ceil(rows.length/6)
  const current=Math.max(0,Math.min(page,pages-1))
  const visible=rows.slice(current*6,current*6+6)
  return <section className="box">
    <div className="tabletools spread">
      <div className="row"><h2>门店经营对比<span className="count">{rows.length} 家</span></h2>
        <button className="text" onClick={rankings}>查看榜单</button></div>
      <div className="controls wrap">
        <Segments options={['全部','预计未达标','预计达标']} value={filter} select={i=>{setFilter(i);setPage(0)}}/>
        <label className="search"><Icon name="search"/><input aria-label="搜索门店" type="search" placeholder="搜索编号或店名"
          value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
      </div>
    </div>
    {!visible.length ? <p className="empty">没有匹配的门店</p> : <>
      <div className="tbl tableDesktop"><table>
        <thead><tr><th>门店</th>{columns.map((c,i)=><th key={c} aria-sort={sort.index!==i?'none':sort.dir===1?'ascending':'descending'}>
          <button onClick={()=>{setSort({index:i,dir:sort.index===i?-sort.dir:-1});setPage(0)}}>{c}{sort.index===i ? sort.dir>0?' ↑':' ↓':' ↕'}</button>
        </th>)}<th>相对同行增幅</th><th>重点关注</th><th>分析</th></tr></thead>
        <tbody>{visible.map(s=>{
          const p=s.pms, current=p.businessDate===day, ratio=completion(s), first=openTasks(s).sort(byUrgency)[0]
          return <tr key={s.hotelId} className="clickable" onClick={()=>select(s)}>
            <td><button className="storeName"><small>{s.hotelCode}</small>{s.hotelName}</button>
              {p.observedAt&&<div><small>{current?time(p.observedAt,true)+' · '+p.basis:p.businessDate+' · 跨日单列'}</small></div>}</td>
            <td className="money">{current?money(p.revenue):'—'}</td><td>{current?pct(p.occ):'—'}</td><td>{current?money(p.target):'—'}</td><td>{money(p.forecast)}</td>
            <td>{valid(ratio) ? <span className="ratio"><span className="track"><i style={{width:Math.max(0,Math.min(ratio,100))+'%'}}/></span>{fmt(ratio,'%',1)}</span> : '—'}</td>
            <td className={!valid(p.forecastGap)?'':p.forecastGap>0?'amber':'green'}>{money(projectedDifference(p))}</td>
            <td><Growth store={s}/></td>
            <td>{first ? <Badge color={levelColor(first.level)}>{first.level} {first.title}</Badge> : valid(p.revenue)?'暂无任务':'数据待核验'}</td>
            <td><button className="text" aria-label={'查看'+nameOf(s)}>查看 <Icon name="chevron"/></button></td></tr>
        })}</tbody>
      </table></div>
      <div className="cardsMobile">{visible.map(s=><button key={s.hotelId} className="action" onClick={()=>select(s)}>
        <strong>{nameOf(s)} · {s.pms.businessDate===day?pct(s.pms.occ):'跨日单列'}</strong>
        <span>{s.pms.businessDate} 房费 {money(s.pms.revenue)} · 目标 {money(s.pms.target)}</span>
        <small>预测 {money(s.pms.forecast)} · 差额 {money(projectedDifference(s.pms))} · {openTasks(s).length} 项任务</small>
        <div><Growth store={s}/></div><Icon name="chevron"/>
      </button>)}</div>
    </>}
    <div className="foot"><small>预计差额为日终预测减目标，负数表示预计未达标。相对同行增幅为本店与同行增长率之差（百分点）。</small>
      {pages>1 && <div className="row pager"><button disabled={!current} onClick={()=>setPage(current-1)}>上一页</button>
        <span>{current+1} / {pages}</span><button disabled={current>=pages-1} onClick={()=>setPage(current+1)}>下一页</button></div>}</div>
  </section>
}

function GroupNumbers({data}:{data: Operations}) {
  const {stores,group:{summary:p}}=data
  const comparable=stores.filter(s=>s.pms.businessDate===data.date && valid(s.pms.forecastGap))
  const under=comparable.filter(s=>s.pms.forecastGap!>0).length
  const items=[
    ['今日房费收入',money(p.revenue),'目标 '+money(p.target)],
    ['房费达成率',pct(p.completion),valid(p.gap)?(p.gap>0?'距目标 ':'超出目标 ')+money(Math.abs(p.gap)):'目标待核验'],
    ['当前出租率',pct(p.occ),'预计收盘 '+pct(p.forecastOcc)],
    ['预计未达标',comparable.length?under+' 家':'—',comparable.length?'可比 '+comparable.length+' 家':'暂无可比预测'],
  ]
  return <div className="dir-group-kpis">
    {items.map(([label,value,detail],i)=><div key={label}>
      <span>{label}</span><strong className={i===0?'green':i===3&&under?'amber':''}>{value}</strong><small>{detail}</small>
    </div>)}
  </div>
}

function LeadingStores({data,select,rankings}:{data:Operations;select:Select;rankings:()=>void}) {
  const list=data.group.rankings.find(group=>group.label.startsWith('目标完成率'))?.rows??[]
  const known=list.flatMap(({hotelId,value})=>{
    const s=data.stores.find(row=>row.hotelId===hotelId)
    return s&&s.pms.businessDate===data.date&&valid(value)?[{s,value}]:[]
  })
  return <section className="box dir-leading">
    <div className="spread boxhd">
      <h2>重点门店排名</h2>
      <button className="text" onClick={rankings}>查看全部榜单 <Icon name="chevron" size={14}/></button>
    </div>
    {!known.length ? <p className="empty">暂无当日房费与目标均可比的门店</p>:<>
      <div className="dir-leading-grid dir-leading-label">
        <span>门店</span><span>房费收入</span><span>营业日目标</span><span>房费达成率</span><span>当前出租率</span><span>预计收盘</span>
      </div>
      {known.slice(0,3).map(({s,value})=>
        <button className="dir-leading-grid" key={s.hotelId} onClick={()=>select(s)}>
          <span><i>{1+known.findIndex(k=>k.value===value)}</i>{nameOf(s)}<Icon name="chevron" size={14}/></span>
          <span>{money(s.pms.revenue)}</span><span>{money(s.pms.target)}</span>
          <span><span className="track"><i style={{width:Math.max(0,Math.min(100,value))+'%'}}/></span>{pct(value)}</span>
          <span>{pct(s.pms.occ)}</span><span>{pct(s.pms.forecastOcc)}</span>
        </button>)}
    </>}
  </section>
}

export function Overview({ data, select, tasks, open, explain, rankings }: {
  data:Operations; select:Select; tasks:()=>void; open:(t:Task)=>void; explain:()=>void; rankings:()=>void
}) {
  const {stores,group}=data
  const pending=stores.flatMap(openTasks).sort(byUrgency)
  return <>
    <GroupNumbers data={data}/>
    <p className="subtle">{group.summary.basis}预计日终差额 {money(projectedDifference(group.summary))}</p>
    <div className="split">
      <SalesChart source={group} explain={explain}/>
      <section className="box padded"><div className="spread boxhd">
        <h2>经营任务<span className="count">{pending.length} 项</span></h2>
        <button className="text" onClick={tasks}>全部任务 <Icon name="chevron"/></button></div>
        <Tasks tasks={pending.slice(0,3)} open={open}/>
      </section>
    </div>
    <LeadingStores data={data} select={select} rankings={rankings}/>
    <div className="space"><Compare stores={stores} select={select} rankings={rankings} day={data.date}/></div>
  </>
}

export function Rankings({data,select}:{data:Operations;select:Select}) {
  const find=(id:string)=>data.stores.find(s=>s.hotelId===id)
  const focus = data.group.focus.flatMap(id=>find(id)??[])
  return <>
    <Note>预计未达标门店缺口合计 {money(data.group.deficit)}，合并超额门店后净缺口 {money(data.group.netGap)}。</Note>
    {focus.length>0&&<div className="row wrap">重点关注 {focus.map(s=><button className="text" key={s.hotelId} onClick={()=>select(s)}>{nameOf(s)}</button>)}</div>}
    {data.group.rankings.map(r=><section key={r.label}><h3>{r.label}</h3>
      <Table headers={['门店','指标值']} rows={r.rows.flatMap(row=>{
        const s=find(row.hotelId)
        return s ? [[<button className="text" onClick={()=>select(s)}>{nameOf(s)}</button>,fmt(row.value,row.unit)]] : []
      })}/></section>)}
  </>
}
