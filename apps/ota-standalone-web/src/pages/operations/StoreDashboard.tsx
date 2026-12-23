import { useEffect, useState } from 'react'
import type { SimulationHotelView } from '../../api/business'
import type { ChannelHistory } from '../../api/channelHistory'
import type { Store, Task } from '../../api/operations'
import { Icon, PlatformIcon } from '../../components/ConsoleUi'
import { reportDates } from '../../domain/competition'
import { Badge, fmt, money, openTasks, pct, sign, taskState, time, valid } from './common'
import { byUrgency } from './Tasks'
import { SalesChart } from './Overview'
import { period } from './peerSeries'
import { channelSummary, peerSummary, scheduledChanges, scopedHistory, type ChannelSummary } from './storeMetrics'

type Jump = (target:'ota'|'peers'|'daily'|'qunar'|'revenue'|'rooms'|'forecast'|'collection'|'broadcast')=>void
export type StoreDashboardProps = {
  store:Store; date?:string; context?:SimulationHotelView; refresh?:number; jump?:Jump
  inspect:()=>void; explain:()=>void; open:(t:Task)=>void; tasks:()=>void
}

type HistoryReply = {key:string; rows?:ChannelHistory[]}
function useHistories({context,date,store,refresh}:StoreDashboardProps) {
  const [reply,setReply]=useState<HistoryReply>()
  const tenantId=context?.tenantId,hotelId=context?.hotelId
  const allowed=!!tenantId && !!hotelId && hotelId===store.hotelId && context.hotelCode===store.hotelCode &&
    context.lifecycleStatus!=='DELETED' && !!date && !['MEITUAN','CTRIP'].every(code=>
      store.config.disabledPlatforms?.includes(code)||store.channels.some(c=>c.platformCode===code&&c.status==='DISABLED'))
  const key=JSON.stringify([tenantId,hotelId,date,refresh])
  useEffect(()=>{
    if(!allowed||!date||!tenantId||!hotelId)return
    const controller=new AbortController()
    // Both channels share one scoped archive request. No collection is triggered.
    void import('../../api/business').then(({authenticatedRequest,scopedPath})=>{
      if(controller.signal.aborted)return
      const path=scopedPath({tenantId,hotelId},'/ota-channel-history')+'?'+new URLSearchParams({date})
      return authenticatedRequest<ChannelHistory[]>(path,{signal:controller.signal})
    }).then(rows=>{
      if(!controller.signal.aborted)setReply({key,rows:Array.isArray(rows)?rows:undefined})
    }).catch(()=>{if(!controller.signal.aborted)setReply({key})})
    return ()=>controller.abort()
  },[allowed,date,tenantId,hotelId,key])
  const result=allowed&&reply?.key===key?reply:undefined
  return {rows:result?.rows??[],loading:allowed&&!result,failed:!!result&&!result.rows}
}

const angle=<Icon name="chevron" size={14}/>
const dailyLabel=()=>reportDates().latest.slice(5).replace('-','/')+' 日报'
function KeyFigures({store,date,jump}:StoreDashboardProps) {
  const p=store.pms, current=p.businessDate===date
  const figures = [
    {label:current?'今日房费收入':'营业日房费',value:money(p.revenue),note:valid(p.completion)?'已达目标 '+pct(p.completion):'目标 '+money(p.target),target:'revenue'},
    {label:current?'当前出租率':'营业日出租率',value:pct(p.occ),note:'预计收盘 '+pct(p.forecastOcc),target:'forecast'},
    {label:'平均房价',value:money(p.adr),note:'已售 '+fmt(p.sold,' 间'),target:'revenue'},
    {label:'RevPAR',value:money(p.revpar),note:'实体房量 '+fmt(p.rooms,' 间'),target:'rooms'},
    {label:'剩余可售',value:fmt(p.available,' 间'),note:'预计净增 '+fmt(p.remaining,' 间'),target:'rooms'},
  ] as const
  return <section className="box sd-figures" aria-label="本店经营指标">
    {figures.map(item=><button key={item.label} type="button" onClick={()=>jump?.(item.target)}>
      <span>{item.label}{angle}</span><strong>{item.value}</strong><small>{item.note}</small>
    </button>)}
  </section>
}

function Rank({row:r,mixed}:{row:ChannelSummary['rows'][number];mixed:boolean}) {
  const sample=r.collectedRank
  const rank=sample?.rank??r.rank, total=sample?sample.total:r.total
  if(!valid(rank))return <span className="sd-missing">{r.reason}</span>
  const position=total==null ? <>第 <strong>{rank}</strong> 名</> : <><strong>{rank}</strong><span> / {total}</span></>
  if(!sample&&!mixed)return position
  return <div className={sample?'sd-position sd-collected':'sd-position'}>
    <div>{position}</div>
    {sample?<time dateTime={sample.collectedAt} title={time(sample.collectedAt)+' 采集（北京时间）'}>
      {time(sample.collectedAt,true)} 采集</time>:<small>实时</small>}
  </div>
}

function RankPanel({channel:c,jump}:{channel:ChannelSummary;jump?:Jump}) {
  const meituan=c.code==='MEITUAN'
  const rows=c.rows.slice()
  const sampled=rows.some(r=>r.collectedRank)
  const mixed=sampled && rows.some(r=>valid(r.rank))
  const heading=mixed?'竞争圈排名':sampled?'最近采集排名':'实时竞争圈排名'
  const label=c.name+'今日数据和'+heading
  // Ctrip's live visitor dataset has no booking-order metric or order rank.
  // Keep the missing field distinct from the combined daily Ctrip + Qunar orders.
  if(!meituan)rows.push({id:'booking',name:'预订订单数',value:'未提供',number:null,rank:null,collectedRank:null,total:null,reason:'未提供',updated:null})
  return <section className="sd-source">
    <header>
      <button type="button" className="sd-name" onClick={()=>jump?.(meituan?'ota':'daily')}>
        <PlatformIcon name={c.code} size={22}/>{c.name}渠道{angle}
      </button>
      <small>{sampled&&!rows.some(r=>r.updated)?<><span className="sd-circle">竞争圈 · </span>北京时间</>:c.stamp}</small>
      {!c.disabled&&<button type="button" className="text" onClick={()=>jump?.(meituan?'peers':'daily')}>
        {meituan?'分时对比':dailyLabel()}{angle}</button>}
    </header>
    <table className="sd-wide" aria-label={label}>
      <thead><tr><th scope="col">本店指标</th>{rows.map(r=><th key={r.id} scope="col">{r.name}</th>)}</tr></thead>
      <tbody>
        <tr><th scope="row">今日数据</th>{rows.map(r=><td key={r.id} title={r.updated?time(r.updated)+' 更新':undefined}>
          <span className={valid(r.number)?'sd-num':'sd-missing'}>{r.value}</span></td>)}</tr>
        <tr className="sd-live"><th scope="row">{heading}</th>{rows.map(r=><td key={r.id}><Rank row={r} mixed={mixed}/></td>)}</tr>
      </tbody>
    </table>
    <table className="sd-narrow" aria-label={label}>
      <thead><tr><th scope="col">本店指标</th><th scope="col">今日数据</th><th scope="col">{heading}</th></tr></thead>
      <tbody>{rows.map(r=><tr key={r.id}>
        <th scope="row">{r.name}</th><td title={r.updated?time(r.updated)+' 更新':undefined}>
          <span className={valid(r.number)?'sd-num':'sd-missing'}>{r.value}</span></td>
        <td><Rank row={r} mixed={mixed}/></td>
      </tr>)}</tbody>
    </table>
  </section>
}

function Competitor({channel,date,jump,loading,failed}:{channel:ChannelSummary;date:string;jump?:Jump;loading:boolean;failed:boolean}) {
  const sample=peerSummary(channel,date)
  const monitor=channel.history?.peerMonitor
  const message=channel.disabled?'本店美团渠道已停用。':loading?'正在读取当日分时记录…':
    failed||channel.history?.status==='UNAVAILABLE'?'竞对记录暂不可用，请刷新重试。':
    channel.history?.status==='WRITE_FAILED'?'最近一次记录保存失败，暂停比较。':
    !monitor?.enabled?'本店暂无已授权的美团竞对记录。':monitor.issue||'暂无可比的同日相邻时段记录。'
  return <section className="box padded sd-peer">
    <div className="spread wrap"><h2><PlatformIcon name="MEITUAN" size={22}/>竞争圈分析</h2>
      {!channel.disabled&&<button type="button" className="text" onClick={()=>jump?.('peers')}>查看全部竞对{angle}</button>}</div>
    {!sample?<p className="subtle" role="status">{message}</p>:<>
      <div className="spread wrap below"><b>新增浏览人数</b>
        <small>{sample.series==='regular'?'常规':'联合'} · {period(sample.hour)}</small></div>
      {[sample.delta,sample.other].map((value,i)=><div className="sd-delta" key={i}>
        <span title={i?sample.name:'本店'}>{i?sample.name:'本店'}</span>
        <span className="track"><i style={{width:100*value/Math.max(1,sample.delta,sample.other)+'%'}}/></span>
        <strong>{sign(value)}</strong></div>)}
      <p className="note">对比可比竞对中新增最多的一家 · 竞对为榜单推算</p>
    </>}
  </section>
}

function Shortcuts({jump,inspect,context}:StoreDashboardProps) {
  return <section className="box sd-shortcuts" aria-label="其他渠道与采集">
    <button type="button" onClick={()=>jump?.('qunar')}><b><PlatformIcon name="QUNAR" size={20}/>去哪儿渠道{angle}</b>
      <small>实时排名待核验 · {dailyLabel()}</small></button>
    <button type="button" onClick={()=>jump?.('collection')}><b><PlatformIcon name="FLIGGY" size={20}/>飞猪渠道{angle}</b>
      <small>实时排名待核验 · 查看采集</small></button>
    <button type="button" onClick={inspect}><b><Icon name="check" size={18}/>渠道采集{angle}</b>
      <small>{context?.collectionEnabled?'采集已开启':context?'采集未开启':'核对数据覆盖'}</small></button>
    <button type="button" onClick={()=>jump?.('broadcast')}><b><Icon name="radio" size={18}/>企业微信播报{angle}</b>
      <small>查看播报记录</small></button>
  </section>
}

function OtaDashboard({channels,props,loading,failed}:{channels:ChannelSummary[];props:StoreDashboardProps;loading:boolean;failed:boolean}) {
  const {jump,inspect,date}=props
  const mt=channels[0]
  const [joint,setJoint]=useState(false)
  const changes=scheduledChanges(mt,date!,joint)
  const last=changes.at(-1)
  const top=Math.max(...changes.map(c=>Math.abs(c.values[1]??0)),1)
  const hasRecords=mt.history?.live.length
  const ctr=mt.rows[0].number, browse=mt.rows[1].number
  const conversion=valid(ctr)&&ctr>0 && valid(browse) && mt.rows[0].updated===mt.rows[1].updated ? pct(100*browse/ctr) : '—'
  return <div className="sd-page">
    <section className="box padded">
      <div className="spread wrap"><h2 className="row"><PlatformIcon name="MEITUAN" size={22}/>美团渠道表现</h2>
        {!mt.disabled&&<button type="button" className="primary" onClick={()=>jump?.('peers')}>竞争圈分析{angle}</button>}</div>
      <div className="sd-conversion">
        <section><div className="spread wrap"><h3>流量转化</h3><small>{last?period(last.hour)+' 净增':mt.stamp}</small></div>
          {mt.rows.slice(0,3).map((r,i)=><div key={r.id}>
            <div className="sd-stage"><span>{r.name}</span><b>{r.value}</b><strong>{sign(last?.values[i],i===2?' 单':' 人')}</strong></div>
            {i<2&&<p className="note">{i?'支付转化率 '+mt.rows[3].value:'浏览转化率 '+conversion}</p>}
          </div>)}
          <p className="note">当日累计 · {mt.stamp}。净增按所选采集序列相邻两次记录计算。</p>
        </section>
        <section><div className="spread wrap"><h3>各时段新增浏览人数</h3>
          <div className="segment">{['常规采集','联合采集'].map((v,i)=><button type="button" key={v}
            aria-pressed={joint===!!i} className={joint===!!i?'on':''} onClick={()=>setJoint(!!i)}>{v}</button>)}</div></div>
          {changes.some(c=>valid(c.values[1]))?<figure className="sd-plot" aria-label="各时段新增浏览人数">
            {changes.map(({hour,values})=><div key={hour} title={period(hour)}>
              <b>{sign(values[1])}</b><i style={{height:valid(values[1])?Math.abs(values[1])/top*112:0}}
                className={valid(values[1])&&values[1]<0?'sd-negative':''}/>
              <small>{hour-2}–{hour} 时</small></div>)}
          </figure>:<p className="empty">{loading?'正在读取分时记录…':failed?'渠道记录读取失败。':hasRecords?'该序列尚无可比的相邻时段。':'暂无可用的定时采集记录。'}</p>}
        </section>
      </div>
    </section>
    <section className="box storeTable">
      <div className="boxhd spread"><h2>今日渠道汇总</h2><button className="text" onClick={inspect}>核对数据</button></div>
      <div className="tbl"><table><thead><tr>{['渠道','流量','订单','更新时间'].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{channels.map(c=><tr key={c.code}><th scope="row">{c.name}</th>
          <td>{c.rows[c.code==='MEITUAN'?1:0].value}</td><td>{c.code==='MEITUAN'?c.rows[2].value:'未提供'}</td>
          <td>{c.stamp}</td></tr>)}</tbody></table></div>
      <p className="note">美团为浏览人数和支付订单，携程为 APP 访客。各渠道分别统计。</p>
    </section>
  </div>
}

export function StoreDashboard(props:StoreDashboardProps & {mode:'overview'|'ota'}) {
  const {store,date,jump,open,tasks,explain}=props
  const {rows,loading,failed}=useHistories(props)
  if(!date)return <p role="status">营业日期待核验。</p>
  const channels=(['MEITUAN','CTRIP'] as const).map(code=>channelSummary(store,code,date,scopedHistory(rows,code,date),loading))
  if(props.mode==='ota')return <OtaDashboard channels={channels} props={props} loading={loading} failed={failed}/>
  const task=openTasks(store).sort(byUrgency)[0]
  return <div className="sd-page">
    {(!store.pms.observedAt || store.pms.businessDate!==date || store.pms.basis?.includes('已过时')) &&
      <p role="status" className="note">PMS {store.pms.observedAt?'营业日 '+store.pms.businessDate+' · ':''}{store.pms.basis||'暂无已核验数据'}。渠道数据按 {date} 展示。</p>}
    <KeyFigures {...props}/>
    <div className="box sd-rankings">{channels.map(c=><RankPanel key={c.code} channel={c} jump={jump}/>)}</div>
    {failed&&<p className="note" role="status">渠道归档读取失败，请刷新后重试。</p>}
    <div className="sd-body">
      <SalesChart source={store} explain={explain}/>
      <Competitor channel={channels[0]} date={date} jump={jump} loading={loading} failed={failed}/>
      <section className="box padded sd-current">
        <div className="spread wrap"><h2>当前任务</h2>
          <button className="text" onClick={tasks}>本店任务{angle}</button></div>
        {task?<button type="button" className="action" onClick={()=>open(task)}>
          <strong>{task.title}</strong><small>{task.ownerRole} · {time(task.handleDueAt)} 截止</small>
          <Badge color={task.overdue?'red':'amber'}>{taskState[task.status]}</Badge><Icon name="chevron"/></button>
          :<p className="subtle">当前暂无待处理任务。</p>}
      </section>
    </div>
    <Shortcuts {...props}/>
  </div>
}
