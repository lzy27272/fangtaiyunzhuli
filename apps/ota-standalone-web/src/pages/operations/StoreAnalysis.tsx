import { useState, type ReactNode } from 'react'
import type { Channel, Operations, Ota, Signal, Store, Task, Traffic } from '../../api/operations'
import { Badge, ChannelName, dateAt, fmt, labels, levelColor, metricValue, money, nameOf, Note, openTasks, Pair, platforms, rank, Segments, sign, stateLabel, Table, time, valid } from './common'
import { byUrgency, Tasks } from './Tasks'
import { SalesChart } from './Overview'
import { StoreDashboard, type StoreDashboardProps } from './StoreDashboard'

function Metrics({metrics}:{metrics:Traffic[]}) {
  return <Table headers={['指标','本店','同行','该指标排名']} rows={metrics.map(m=>[
    <div>{labels[m.id]??m.id}<br/><small>{m.businessDate} · {m.sourceUpdatedAt?time(m.sourceUpdatedAt,true)+' ':''}{stateLabel(m.freshness)}</small></div>,
    <strong>{metricValue(m,m.value)}</strong>,metricValue(m,m.peer),rank(m),
  ])}/>
}

function Comparison({channel:c, inspect}:{channel:Channel; inspect:()=>void}) {
  const traffic=c.metrics.find(m=>valid(m.gap)&&valid(m.growth)&&valid(m.peerGrowth)&&m.unit!=='PERCENT'&&!m.reason)
  const scale=Math.max(Math.abs(traffic?.growth??0),Math.abs(traffic?.peerGrowth??0),1)
  return <div className="panes">
    <section className="box storeTable">
      <div className="boxhd spread"><h2><ChannelName code={c.platformCode}/> · 当日累计</h2>
        <span className="mute">{stateLabel(c.status)} · 采集 {time(c.observedAt)}</span></div>
      <Metrics metrics={c.metrics}/>
      {c.daily.length>0 && <><h3 className="boxhd space">历史日报 · 单独统计</h3><Metrics metrics={c.daily}/></>}
      <p className="note">{c.platformCode==='CTRIP'
        ? '访客排名仅对应 APP 访客。列表曝光按日报日期展示，缺少今日曝光时暂停实时曝光预警。'
        : '曝光至浏览按同一时点的浏览人数和曝光人数计算。支付订单量与支付转化率各有独立排名。'}</p>
    </section>
    <section className="box padded">
      <div className="boxhd spread"><h2>与同行相比</h2>
        <button className="text" onClick={inspect}>核对数据</button></div>
      <p className="subtle">同一竞争圈、上周同日同时刻对比。增长差为本店增幅减去同行增幅。同行也下滑时，优先排查本店降幅更大的指标。</p>
      {traffic&&<figure className="growthBars">
        <figcaption><strong>{labels[traffic.id]}增长率</strong>　差值 {sign(traffic.gap,' 个百分点')}</figcaption>
        {[traffic.growth,traffic.peerGrowth].map((value,i)=>valid(value)&&<div key={i}>
          <small>{i?'同行':'本店'}</small>
          <span><i style={{width:Math.abs(value)/scale*50+'%',left:value<0?(50+value/scale*50)+'%':'50%'}}/></span>
          <strong>{sign(value,'%')}</strong>
        </div>)}
      </figure>}
      {c.metrics.map(m=><div className="bare" key={m.id}>
        <div className="spread wrap"><strong>{labels[m.id]??m.id}</strong>
          {m.unit==='PERCENT'
            ? <span>当前差距 {sign(m.peerGap,' 个百分点')}</span>
            : <span>增长差 {sign(m.gap,' 个百分点')}</span>}</div>
        {m.unit==='PERCENT' ? <p className="subtle">与基准相比，差距{valid(m.deterioration) ? m.deterioration>0
          ? '恶化 '+fmt(m.deterioration,' 个百分点') : m.deterioration<0 ? '改善 '+fmt(-m.deterioration,' 个百分点') : '不变' : '待核验'}</p>
          : <p className="subtle">本店 {sign(m.growth,'%')}　同行 {sign(m.peerGrowth,'%')}</p>}
        {valid(m.positionDrop)&&<small>排名位置{m.positionDrop===0?'持平':(m.positionDrop>0?'下降 ':'上升 ')+fmt(Math.abs(m.positionDrop),' 个百分点')}</small>}
        {m.reason&&<p className="note">{m.reason}</p>}
      </div>)}
      {!c.metrics.length&&<p className="empty">缺少同口径数据，暂不判断异常</p>}
    </section>
  </div>
}

function Signals({signals}:{signals:Signal[]}) {
  const risk=signals.filter(s=>s.status==='RISK').sort((a,b)=>a.level.localeCompare(b.level))
  const waiting=signals.filter(s=>s.status==='UNKNOWN')
  return <section className="box padded"><h2>排查依据</h2>
    {!signals.length && <p className="subtle">暂未生成排查项，请结合数据覆盖情况判断。</p>}
    {!!signals.length&&<p className="subtle">风险 {risk.length} 项 · 待核验 {waiting.length} 项 · 正常 {signals.length-risk.length-waiting.length} 项</p>}
    {risk.map((s,i)=><details key={s.platform+'/'+s.key} open={i===0}>
      <summary><Badge color={levelColor(s.level)}>{s.level}</Badge> {s.title}</summary>
      <p>{s.evidence}</p><p>{s.action}</p><small>{[s.stayDate,s.roomType,time(s.observedAt)].filter(Boolean).join(' · ')}</small>
    </details>)}
    {waiting.length>0&&<details><summary>查看待核验项目</summary>
      {waiting.map(s=><p className="bare" key={s.platform+'/'+s.key}>{s.title} · {s.evidence}</p>)}</details>}
  </section>
}

export function OrderChange({store}:{store:Store}) {
  const o=store.orders
  const counts=o.events?[o.events.createdOrders,o.events.cancelledOrders]:[o.added,o.cancelled]
  const unit=o.events?' 单':' 间夜'
  const scale=Math.max(1,...counts.filter(valid))
  return <section className="box padded mg-orders"><h2>{o.events?'近两小时订单变动':'近两小时订单 · 间夜'}</h2>
    {counts.some(valid)&&<div className="mg-bars">
      {counts.map((n,i)=><div key={i}><span>{i?'取消':'新增'}</span>
        <span className="track">{valid(n)&&<i style={{width:Math.max(0,n)/scale*100+'%'}}/>}</span>
        <strong>{fmt(n,unit)}</strong></div>)}
    </div>}
    {o.events?<p>{o.events.summary}</p>:<>
      {!counts.some(valid)&&<><Pair name="新增">{fmt(o.added)}</Pair><Pair name="取消">{fmt(o.cancelled)}</Pair></>}
      <Pair name="净增">{sign(o.net,' 间夜')}</Pair>
    </>}
    <p className="subtle">{o.basis}</p>
  </section>
}

export function Analysis(props:StoreDashboardProps & {mode?:'overview'|'ota';monitor?:ReactNode}) {
  const {store:s, inspect, explain, open, tasks, monitor, mode}=props
  const [channel,setChannel]=useState(0)
  const selected=s.channels[channel]??s.channels[0]
  // The worker enables peer monitoring per binding, independently of the
  // general analysis policy. A disabled channel is still an explicit opt-out.
  const hasMeituan=s.channels.some(c=>c.platformCode==='MEITUAN')
  const allowed=!s.config.disabledPlatforms?.includes('MEITUAN')
  if(mode==='overview')return <StoreDashboard {...props} mode={mode}/>
  return <>
    {mode==='ota'&&<StoreDashboard {...props} mode={mode}/>}
    {!hasMeituan && allowed && monitor}
    {selected ? <>
      <div className="spread wrap"><h2>OTA 渠道表现</h2>
        <Segments options={s.channels.map(c=>platforms[c.platformCode])} value={Math.max(0,s.channels.indexOf(selected))} select={setChannel}/>
      </div>
      {selected.platformCode==='MEITUAN' && allowed && selected.status!=='DISABLED' && monitor}
      <Comparison channel={selected} inspect={inspect}/>
    </> : <Note>{mode==='ota'?(s.config.enabled?'尚无联合分析数据。':'本店未开启联合分析。')
      :(s.config.enabled?'尚无常规渠道数据。':'本店未开启常规渠道分析。')}<button className="text" onClick={inspect}>核对数据覆盖</button></Note>}
    <div className="split">
      <section className="box padded"><div className="boxhd spread"><h2>经营建议</h2><button className="text" onClick={tasks}>本店任务</button></div>
        {s.advice.length ? s.advice.map((text,i)=><div className="advice" key={i}><i>{i+1}</i><div>{text}</div></div>)
          : <p className="subtle">暂无足够证据生成建议。</p>}
        <Tasks tasks={openTasks(s).sort(byUrgency).slice(0,2)} open={open}/>
      </section>
      <OrderChange store={s}/>
    </div>
    <div className="split"><SalesChart source={s} explain={explain}/><Signals signals={s.signals}/></div>
  </>
}

const roomStatus:Record<string,string>={
  OPEN:'开放',CLOSED:'关房',SOLD_OUT:'售罄',UNKNOWN:'待核验',NOT_COVERED:'未覆盖',UNMAPPED:'未映射',
  PARTIAL:'部分可用',STALE:'已过时',RESTRICTED:'有限制',
  LOGIN_REQUIRED:'登录失效或未绑定',BUSY:'采集窗口忙',
}
export function Inventory({store:s,date,configure,open}:{store:Store; date:string;configure? :()=>void;open:(t:Task)=>void}) {
  const [offset,setOffset]=useState(0)
  const {rooms}=s
  const days=Array.from({length:15},(_,i)=>dateAt(date,i))
  const chosen=days[offset], item=rooms.dates.find(d=>d.date===chosen)
  const byDay=days.map(day=>rooms.dates.find(d=>d.date===day))
  const types=new Map(byDay.flatMap(d=>d?.rooms.map(r=>[r.code,r.name] as const)??[]))
  const occupancy=(d:typeof item)=>d&&valid(d.capacity)&&d.capacity>0&&valid(d.sold)?d.sold/d.capacity*100:null
  const columns:Ota[]=['MEITUAN','CTRIP']
  const pending=openTasks(s).filter(t=>t.stayDate===chosen)
  return <>
    <section className="box padded mg-rooms">
      <div className="future wrap"><h2>今日及未来 14 天房态</h2><small>采集 {time(rooms.observedAt)}</small>
        {configure&&<button className="text" onClick={configure}>配置房型映射</button>}</div>
      {types.size>0 ? <>
        <div className="mg-room-key"><span>可售房量 · 间</span><span className="enough">3 间及以上</span>
          <span className="few">仅余 1–2 间</span><span className="none">无可售</span></div>
        <div className="mg-matrix" role="region" tabIndex={0} aria-label="各房型可售房量，选择日期查看下方渠道明细">
          <table><thead><tr><th scope="col">房型</th>{days.map((day,i)=><th key={day} scope="col">
            <button aria-label={day} aria-pressed={i===offset} onClick={()=>setOffset(i)}>
              <span>{i===0?'今天':i===1?'明天':'周'+'日一二三四五六'[new Date(day).getUTCDay()]}</span>
              {day.slice(5).replace('-','/')}
            </button></th>)}</tr></thead>
            <tbody>{Array.from(types,([code,name])=><tr key={code}><th scope="row">{name}</th>{byDay.map((d,i)=>{
              const n=d?.rooms.find(r=>r.code===code)?.available
              const status=!valid(n)?'missing':n<=0?'none':n<3?'few':n<7?'enough':'many'
              return <td key={days[i]}><button onClick={()=>setOffset(i)}
                aria-label={name+' '+days[i]+' 可售 '+fmt(n,' 间')} className={status+(i===offset?' selected':'')}>{fmt(n)}</button></td>
            })}</tr>)}</tbody>
            <tfoot><tr><th scope="row">合计可售</th>{byDay.map((d,i)=><td key={days[i]}>{fmt(d?.available)}</td>)}</tr>
              <tr><th scope="row">已售占比</th>{byDay.map((d,i)=><td key={days[i]}>{fmt(occupancy(d),'%',1)}</td>)}</tr>
            </tfoot>
          </table>
        </div>
      </>:<div className="dateStrip">{days.map((date,i)=>{
        const d=byDay[i]
        const r=occupancy(d)
        return <button key={date} aria-label={date} aria-pressed={i===offset} className={i===offset?'on':valid(r)?r>=80?'high':'':'low'} onClick={()=>setOffset(i)}>
          <span>{i===0?'今天':date.slice(5)}</span><strong>{fmt(r,'%',1)}</strong><small>余 {fmt(d?.available)}</small>
        </button>
      })}</div>}
      <p className="note">比例为已售间数除以实体房量。缺少来源时留空，未映射、受限和已售罄均单独列出。</p>
      <Note>{rooms.summary||'暂无完整房态汇总'}</Note>
    </section>
    <section className="space box storeTable">
      <div className="boxhd spread wrap"><h2>入住日 {chosen}</h2>
        <span>已售 {fmt(item?.sold)} · 余 {fmt(item?.available)} · ADR {money(item?.adr)} · 核对间隔 {fmt(item?.intervalMinutes,' 分钟')}</span></div>
      <Table headers={['房型','PMS 可售 / 实体',...columns.map(p=>platforms[p])]} rows={(item?.rooms??[]).map(r=>[
        <div>{r.name}<br/><small>{r.tags.join(' · ')}</small></div>,fmt(r.available)+' / '+fmt(r.capacity),
        ...columns.map(p=>{
          const c=r.channels.find(ch=>ch.platformCode===p)
          return !c?'未覆盖':<div><Badge color={c.status==='CLOSED'?'amber':c.status==='OPEN'?'green':''}>{roomStatus[c.status]??'待核验'}</Badge> {fmt(c.available)}
            {c.controlled&&<small> · 控房中</small>}
            {(c.updatedAt||c.observedAt)&&<div><small>{c.updatedAt?'平台更新 '+time(c.updatedAt):'仅采集时间 '+time(c.observedAt)}</small></div>}
            {c.products.length>0&&<details><summary>{c.products.length} 个产品</summary>
              {c.products.map((x,i)=><p key={i}>{x.name} · {roomStatus[x.status]??'待核验'} · {fmt(x.available)}</p>)}</details>}
          </div>
        }),
      ])} empty="选定日期暂无可核对的房型数据"/>
    </section>
    {pending.length>0&&<section className="box padded space"><h2>关联任务</h2><Tasks tasks={pending} open={open}/></section>}
    <div className="space"><Signals signals={(rooms.signals??rooms.alerts).filter(a=>!a.stayDate||a.stayDate===chosen)}/></div>
  </>
}

const slot=(key:string|null)=>key?.replace(/T(\d{2})$/,' $1:00')??'—'
export function Coverage({stores,records}:{stores:Operations['stores'];records:()=>void}) {
  return <>
    <div className="spread"><span>时间均为北京时间</span><button className="text" onClick={records}>查看采集记录</button></div>
    {stores.map(s=><details key={s.hotelId} open={stores.length===1}>
      <summary>{nameOf(s)} · PMS {valid(s.pms.revenue)?time(s.pms.observedAt):'待核验'}</summary>
      <p className="subtle">营业日 {s.pms.businessDate||'待核验'} · {s.pms.basis}</p>
      {s.pms.roomNightNote && <p className="subtle">{s.pms.roomNightNote}</p>}
      {s.channels.map(c=><section key={c.platformCode}>
        <h3><ChannelName code={c.platformCode}/> · {stateLabel(c.status)} · 字段 {fmt(c.coverage?.success)} / {fmt(c.coverage?.expected)}</h3>
        {c.quality?.expected ? <div className="entry">
          <strong>近 7 日已结束的联合采集轮次</strong>
          <p className="note">{slot(c.quality.firstSlot)} 至 {slot(c.quality.lastSlot)}</p>
          <Pair name="准时 / 应执行">{fmt(c.quality.onTime)} / {fmt(c.quality.expected)}</Pair>
          <Pair name="成功 / 授权有效">{fmt(c.quality.success)} / {fmt(c.quality.validAuth)}</Pair>
          <Pair name="授权失效 / 未知">{fmt(c.quality.invalidAuth)} / {fmt(c.quality.unknownAuth)}</Pair>
          <Pair name="未执行 / 补采">{fmt(c.quality.expected-c.quality.attempted)} / {fmt(c.quality.retries)}</Pair>
        </div> : <p className="subtle">未开启额外采集或正在等待首轮结果。</p>}
        {c.coverage?.fields.filter(f=>f.status!=='SUCCESS').map((f,i)=><p className="subtle" key={i}>{labels[f.id]??f.id}
          {{peer:'同行',rank:'排名',value:'本店'}[f.field]} · {stateLabel(f.status)}</p>)}
        {[...c.metrics,...c.daily].map((m,i)=><div className="bare" key={i}>
          <strong>{labels[m.id]??m.id} · {m.businessDate}</strong>
          <p>{metricValue(m,m.value)} · 同行 {metricValue(m,m.peer)} · 排名 {rank(m)}</p>
          <p>平台更新 {time(m.sourceUpdatedAt)} · 采集 {time(m.collectedAt)}</p>
          <small>{stateLabel(m.freshness)} · 变化 {sign(m.change,m.unit==='PERCENT'?' 个百分点':'')} · 近七天均值 {metricValue(m,m.average7)} · 指数 {fmt(m.index)}</small>
          {m.reason&&<p>{m.reason}</p>}</div>)}
      </section>)}
      {!s.channels.length&&<p>暂无渠道数据</p>}
    </details>)}
  </>
}
