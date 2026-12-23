import { useState } from 'react'
import type { PeerRow, PeerSnapshot, PeerValue } from '../../api/channelHistory'
import { Badge, sign, time, valid } from './common'
import { display, exactDelta, hourLabel, median, metricNames, metrics, reason, unit, type Metric } from './peerSeries'

function Value({metric,v,active}:{metric:Metric;v:PeerValue;active:boolean}) {
  const growth=valid(v.growth)&&!v.range&&!v.deltaRange&&valid(v.delta)
    ? (v.growth>0?'+':'')+v.growth.toFixed(2)+'%' : v.reason?.includes('无基数')?'无基数':'—'
  const why=reason(v)
  return <td title={why} className={active?"pm-current":undefined}>
    <small className="pm-mobile">{metricNames[metric]}</small>
    <div className="pm-vals">
      <span>{display(v)}</span>
      <strong className={valid(v.delta)&&v.delta<0?'red':'green'}>{display(v,true)}</strong>
      <span className={valid(v.growth)&&v.growth<0?'red':''}>{growth}</span>
    </div>
    {why&&why!==growth&&<small className="amber">{why}</small>}
  </td>
}
function Medians({owner,peers}:{owner:PeerRow;peers:PeerRow[]}) {
  return <section className="box pm-medians">{metrics.map(k=>{
    const self=exactDelta(owner[k]), {value,n}=median(peers,k)
    const diff=valid(value)&&valid(self)?self-value:null
    const scale=Math.max(1,self??0,value??0)
    return <div key={k}>
      <div className="spread"><b>本店净增{metricNames[k]}</b><small>可比同行 {n} 家</small></div>
      <div className="row"><strong>{sign(self)}</strong>
        <small>{valid(diff) ? diff===0?'与同行中位数持平':'比同行中位数'+(diff>0?'多 ':'少 ')+Math.abs(diff)+' '+unit(k) : '暂无可比差值'}</small></div>
      {[self,value].map((v,i)=><div className="pm-track" key={i}>
        <small>{i?'同行中位':'本店'}</small>
        <span>{valid(v)&&v>0&&<i style={{width:100*v/scale+'%'}}/>}</span>
        <b className={valid(v)&&v<0?'red':''}>{sign(v)}</b>
      </div>)}
    </div>
  })}</section>
}

export function PeerRecords({rounds,owner,detail,open,preview,shownMetric='browse'}:{
  rounds:PeerSnapshot[];owner:PeerRow;detail?:PeerRow;open:(id:string)=>void;preview?:PeerRow[];shownMetric?:Metric
}) {
  const [sort,setSort]=useState('browse' as typeof metrics[number])
  const [search,setSearch]=useState('')
  const current=rounds.at(-1)!
  const peers=current.rows.filter(r=>!r.own)
  const selected=peers.filter(r=>r.name.toLowerCase().includes(search.trim().toLowerCase()))
  const priority=(r:PeerRow)=>exactDelta(r[sort])??-Infinity
  const items:{label:string;row?:PeerRow;info:string;key:string;highlight:boolean}[]=detail
    ? [...rounds].reverse().map(s=>({
      key:String(s.hour),label:hourLabel(s.hour),row:s.rows.find(r=>r.poiId===detail.poiId),
      info:time(s.capturedAt,true)+' 采集',highlight:s.hour===current.hour,
    }))
    : [owner,...selected.sort((a,b)=>priority(b)-priority(a))].map(r=>({
      key:r.poiId,label:r.name,row:r,info:'',highlight:r.own,
    }))
  const visible=preview?preview.slice(0,5).map(r=>({
    key:r.poiId,label:r.name,row:current.rows.find(row=>row.poiId===r.poiId),info:'',highlight:r.own,
  })):items
  const ranked=detail&&current.rows.find(r=>r.poiId===detail.poiId)
  return <>
    {preview?null:detail?<section className="box pm-ranks spread wrap">
      <b>{hourLabel(current.hour)} 当期排名</b>
      {['曝光人数','浏览人数','浏览转化率','支付转化率'].map((label,i)=>{
        const rank=ranked?.ranks[i], total=ranked?.totals[i]
        return <div key={label}><small>{label}　</small><b>{valid(rank)&&rank>0?rank+(valid(total)&&total>0?' / '+total:' 名'):'—'}</b></div>
      })}
    </section>:<Medians owner={owner} peers={peers}/>}
    <section className={'box'+(preview?' pm-preview':detail?' pm-detail':'')}>
      {preview?<div className="tabletools spread wrap"><h2>竞对明细</h2><small>本店实数 · 竞对推算</small></div>
      :<div className="tabletools spread wrap">
        <h2>{detail?detail.name+' · 分时记录':'本店与 '+peers.length+' 家同行'}</h2>
        {detail?<small>按采集时段倒序</small>:<div className="row wrap">
          <input type="search" aria-label="搜索同行名称" placeholder="搜索同行名称" value={search} onChange={e=>setSearch(e.target.value)}/>
          <select value={sort} aria-label="净增排序" onChange={e=>setSort(e.target.value as typeof sort)}>
            {metrics.map(k=><option value={k} key={k}>按{metricNames[k]}净增排序</option>)}
          </select>
        </div>}
      </div>}
      {(preview||detail)&&<div className="pm-compact-head">
        <span>{detail?'计划时段':'酒店名称'}</span>
        <div><span>累计</span><span>净增</span><span>环比</span></div>
      </div>}
      <div className="tbl pm-table"><table aria-label={detail?'分时记录':'竞对列表'}>
        <thead><tr><th>{detail?'计划时段':'酒店名称'}</th>
          {metrics.map(k=><th key={k}>{metricNames[k]}（{unit(k)}）
            <div className="pm-vals"><span>累计</span><b>净增{!preview&&!detail&&sort===k?' ↓':''}</b><span>环比</span></div>
          </th>)}
          {!preview&&!detail&&<th>明细</th>}
        </tr></thead>
        <tbody>{visible.map(({label,row,info,key,highlight})=>
          <tr key={key} className={highlight?'pm-own':''}>
            <td>{preview&&!highlight?<button type="button" className="text" aria-label={label+' 详情'} onClick={()=>open(key)}>{label} ›</button>:<b>{label}</b>}{info&&<small>　{info}</small>}{!preview&&row&&<>
              {' '}<Badge color={row.own?'green':'blue'}>{row.own?'本店实数':'推算'}</Badge></>}</td>
            {row?metrics.map(k=><Value key={k} metric={k} v={row[k]} active={shownMetric===k}/>)
              :<td colSpan={3} className="pm-missing">本轮未入榜或无有效记录</td>}
            {!preview&&!detail&&<td><button className="text" aria-label={label+' 详情'} onClick={()=>open(key)}>详情 ›</button></td>}
          </tr>)}</tbody>
      </table></div>
      {preview?<p className="note pm-note">显示本店及 {visible.length-1} 家竞对，已选 {preview.length-1} 家竞对。环比按同日、同序列的上时段累计值计算。</p>
      :<p className="note pm-note">环比按同日、同一采集序列的上时段累计值计算。上期为零时仅显示净增。
        缺采或区间推算时不显示单一增长率。{detail?'支付转化率名次与支付订单量名次分开。':'同行中位数仅计入本轮有确定净增的同行。'}</p>}
    </section>
  </>
}
