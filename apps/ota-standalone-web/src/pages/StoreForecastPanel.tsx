import { useEffect, useState, type ReactNode } from 'react'
import type { HotelContext } from '../api/business'
import {
  loadStoreForecast,
  type OccupancyForecast,
  type StoreForecast,
  type TrialChannel,
} from '../api/storeForecast'
import { Icon, LoadingState, PlatformIcon, Status } from '../components/ConsoleUi'
import { businessErrorMessage } from '../ui/businessDisplay'
import './storeForecast.css'

const platforms = { MEITUAN: '美团', CTRIP: '携程' }
const missing = '—'
const number = (value: number | null | undefined, suffix = '', digits = 2) =>
  value == null || !Number.isFinite(value) ? missing : Number(value.toFixed(digits)) + suffix
const pct = (value: number | null) => number(value, '%')
const signed = (value: number | null, suffix = '') => (value != null && value > 0 ? '+' : '') + number(value, suffix)
const clock = (value: string | null | undefined) => value && Number.isFinite(Date.parse(value))
  ? new Date(Date.parse(value) + 28_800_000).toISOString().slice(11, 16) : missing
const hourOf = (hour: number) => String(hour).padStart(2, '0') + ':00'
const byHour = (a: { hour: number }, b: { hour: number }) => b.hour - a.hour
const trialStatus: Record<string, string> = {
  ACTIVE: '渠道试验进行中', WARMUP: '渠道试验预热', NOT_ENROLLED: '未参加渠道试验',
  UNAVAILABLE: '渠道数据暂不可用', ENDED: '渠道试验已结束',
}

function Records({ title, labels, children }: { title: string; labels: string[]; children: ReactNode }) {
  return <div className="sfc-scroll" tabIndex={0} role="region" aria-label={title}>
    <table aria-label={title}>
      <thead><tr>{labels.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>
}

function OccupancyTrend({ hours, historical }: { hours: OccupancyForecast['hours']; historical: boolean }) {
  const series = [
    { field: 'currentPct', label: '实际采样', color: '#087e5a' },
    { field: 'predictedPct', label: historical ? '各时点回算收盘' : '各时点预测收盘', color: '#477db7' },
  ] as const
  const valid = (n: number | null): n is number => n != null && Number.isFinite(n) && n >= 0 && n <= 100
  const rows = [...hours].filter(r => Number.isInteger(r.hour) && r.hour >= 0 && r.hour <= 24).sort((a,b) => a.hour - b.hour)
  if (!rows.some(r => r.observedAt && series.some(s => valid(r[s.field])))) return null
  const start = rows[0].hour
  const duration = Math.max(1, rows[rows.length - 1].hour - start)
  const x = (hour: number) => (hour - start) / duration * 100
  return <figure className="mg-trend">
    <figcaption><b>{historical ? '营业日' : '今日'}出租率走势</b>
      {series.map(s => <span key={s.field} style={{color:s.color}}>{s.label}</span>)}
    </figcaption>
    <div className="mg-plot" role="img" aria-label="按小时比较实际采样出租率和当时预计的收盘出租率，缺少采样时断开。具体数值见逐时明细。">
      {[0,25,50,75,100].map(n=><span key={n} className="mg-axis" style={{bottom:n+'%'}}>{n}%</span>)}
      {rows.map(r => (r.hour-start)%Math.ceil(duration/5)===0 &&
        <span key={r.hour} className="mg-tick" style={{left:x(r.hour)+'%'}}>{hourOf(r.hour)}</span>)}
      {series.map(({ field, label, color }) => {
        const points = rows.flatMap(r => r.observedAt && valid(r[field]) ? [{hour:r.hour,value:r[field]}] : [])
        return <div key={field} className={field} style={{color}}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {points.map((p,i) => {
              const prev = points[i-1]
              return prev && prev.hour + 1 === p.hour && <line key={p.hour} x1={x(prev.hour)} x2={x(p.hour)}
                y1={100-prev.value} y2={100-p.value} vectorEffect="non-scaling-stroke" stroke="currentColor" strokeWidth="2.5"
                strokeDasharray={field==='predictedPct'?'5 4':undefined}/>
            })}
          </svg>
          {points.map(p=><i key={p.hour} title={hourOf(p.hour)+' · '+label+' '+pct(p.value)}
            style={{left:x(p.hour)+'%',bottom:p.value+'%'}}/>)}
        </div>
      })}
    </div>
  </figure>
}

export function PmsProjection({ pms, historical }: { pms: OccupancyForecast; historical: boolean }) {
  const { predictedPct, currentPct, actualPct, biasPp, addRooms, sampleDays } = pms
  return <section className="sfc-box" aria-label="全渠道出租率">
    <div className="sfc-projection">
      <OccupancyTrend hours={pms.hours} historical={historical}/>
      <div className="sfc-primary">
        <span>{historical ? '回算' : '预计'} 24:00 出租率</span>
        <strong>{pct(predictedPct)}</strong>
        <small>PMS 全渠道 · 同小时参考 {sampleDays} 天</small>
      </div>
      <dl className="sfc-metrics">
        <div><dt>采样时出租率</dt><dd>{pct(currentPct)}</dd><small>PMS {clock(pms.observedAt)}</small></div>
        <div><dt>当前间夜 / 物理房量</dt><dd>{number(pms.sold)} / {number(pms.capacity)}</dd>
          <small>剩余可售 {number(pms.available, ' 间')}</small></div>
        <div><dt>预计净增间夜</dt><dd>{signed(addRooms)}</dd><small>从采样到收盘</small></div>
        {historical && <div><dt>实际收盘</dt><dd>{pct(actualPct)}</dd><small>偏差 {signed(biasPp, ' 个百分点')}</small></div>}
      </dl>
    </div>
    {pms.reason && <p className="sfc-warning">{pms.reason}</p>}
    <p>取近 28 天同小时至收盘的净增间夜中位数，至少需要 3 天有效记录。当前间夜已包含各渠道，不再叠加平台订单。</p>
    {historical && <p>历史出租率按当时可得数据回算，可能与当时发布的预测不同。</p>}
    {pms.hours.length > 0 && <details>
      <summary>逐时出租率与收盘偏差</summary>
      <Records title="全渠道逐时出租率" labels={['时点', 'PMS 取样', '已售间夜', '可售房', '采样出租率', '预计净增', '预计收盘', '实际收盘', '偏差（百分点）', '参考天数', '说明']}>
        {[...pms.hours].sort(byHour).map(r => <tr key={r.hour}>
          <th scope="row">{hourOf(r.hour)}</th><td>{clock(r.observedAt)}</td><td>{number(r.sold)}</td>
          <td>{number(r.available)}</td><td>{pct(r.currentPct)}</td><td>{signed(r.addRooms)}</td>
          <td><b>{pct(r.predictedPct)}</b></td><td>{pct(r.actualPct)}</td><td>{signed(r.biasPp)}</td>
          <td>{r.sampleDays}</td><td className="sfc-note">{r.reason || missing}</td>
        </tr>)}
      </Records>
      <p>偏差为预计收盘减实际收盘，正数表示高估。</p>
    </details>}
  </section>
}

const metricTabs = { live: '采集数据', conversion: '时段转化', forecast: '预测对账' }
type MetricTab = keyof typeof metricTabs
const change = (next: number | null, previous: number | null | undefined) =>
  previous != null && next != null && next >= previous ? next - previous : null
const rate = (num: number | null, base: number | null) => pct(base != null && base > 0 && num != null ? 100 * num / base : null)

function ChannelTable({ channel, tab }: { channel: TrialChannel; tab: MetricTab }) {
  const { rows, platform } = channel
  const mt = platform === 'MEITUAN'
  const sorted = [...rows].sort(byHour)
  const title = platforms[platform] + metricTabs[tab]
  if (!sorted.length) return <p>本营业日暂无可核验的采集数据。</p>

  if (tab === 'conversion') {
    return <>
      <Records title={title} labels={['采样区间', ...(mt ? ['新增曝光'] : []), '新增访客', ...(mt ? ['新增支付', '曝光 → 浏览', '浏览 → 支付'] : []), '同行访客增量']}>
        {sorted.map((r, i) => {
          const last = sorted[i + 1]?.hour === r.hour - 1 ? sorted[i + 1] : undefined
          const uv = change(r.uv, last?.uv)
          const exp = change(r.exp, last?.exp)
          const paid = change(r.paid, last?.paid)
          return <tr key={r.hour}>
            <th scope="row">{last ? clock(last.observedAt) + '–' + clock(r.observedAt) : clock(r.observedAt) + ' 缺上期'}</th>
            {mt && <td>{number(exp)}</td>}<td>{number(uv)}</td>
            {mt && <><td>{number(paid)}</td><td>{rate(uv, exp)}</td><td>{rate(paid, uv)}</td></>}
            <td>{number(change(r.peer, last?.peer))}</td>
          </tr>
        })}
      </Records>
      <p>按相邻小时累计值之差计算。缺少前一小时、计数回退或分母为零时，对应指标留空。{mt ? '增量比仅用于观察趋势。' : '携程缺少小时曝光和支付数据，仅计算访客变化。'}</p>
    </>
  }
  if (tab === 'forecast') {
    const type = mt ? '剩余支付' : '全天订单'
    return <>
      <Records title={title} labels={['取样', '预计剩余访客', '实际剩余访客', '访客偏差', '预计' + type, '实际' + type, '订单偏差', '历史天数', '状态']}>
        {sorted.map(r => <tr key={r.hour}>
          <th scope="row">{clock(r.observedAt)}</th>
          <td>{number(r.remainingUv)}</td><td>{number(r.actualUv)}</td><td>{signed(r.uvBias)}</td>
          <td>{number(r.orders)}</td><td>{number(r.actualOrders)}</td><td>{signed(r.orderBias)}</td>
          <td>{r.n}</td><td>{r.warmup ? '预热' : r.n === 0 ? '积累样本' : r.actualUv == null ? '待核验' : '已核验访客'}</td>
        </tr>)}
      </Records>
      <p>日终访客 {number(channel.finalUv, ' 人')} · 日终{mt ? '支付' : '订单'} {number(channel.finalOrders, ' 单')}。偏差为预测减实际，未取得同口径终值时留空。</p>
    </>
  }
  return <>
    <Records title={title} labels={['批次', '取样', ...(mt ? ['曝光人数'] : []), '累计访客', ...(mt ? ['支付单数'] : []), '同行访客', '访客排名', ...(mt ? ['引流价', '同行引流价'] : []), '预报均温', '预报降水', '历史天数']}>
      {sorted.map(r => <tr key={r.hour}>
        <th scope="row">{hourOf(r.hour)}{r.warmup && <small> 预热</small>}</th>
        <td>{clock(r.observedAt)}</td>{mt && <td>{number(r.exp)}</td>}<td><b>{number(r.uv)}</b></td>
        {mt && <td>{number(r.paid)}</td>}<td>{number(r.peer)}</td><td>{number(r.rank)}</td>
        {mt && <><td>{number(r.price, ' 元')}</td><td>{number(r.peerPrice, ' 元')}</td></>}
        <td>{number(r.temp, ' ℃', 1)}</td><td>{number(r.mm, ' mm', 1)}</td><td>{r.n}</td>
      </tr>)}
    </Records>
    <p>访客为当日累计值。天气按对应批次至午夜汇总。历史天数为本店同渠道、同小时的有效天数。</p>
  </>
}

function ChannelOverview({ channel }: { channel: TrialChannel }) {
  const { latest, platform, issue } = channel
  const mt = platform === 'MEITUAN'
  return <section className="sfc-box">
    <div className="sfc-heading">
      <h3><PlatformIcon name={platform} />{platforms[platform]}</h3>
      <span>{latest ? clock(latest.observedAt) + ' 取样' : '暂无取样'}</span>
    </div>
    <dl className="sfc-metrics">
      <div><dt>累计访客</dt><dd>{number(latest?.uv)}</dd></div>
      <div><dt>预计剩余访客</dt><dd>{number(latest?.remainingUv)}</dd></div>
      <div><dt>{mt ? '预计剩余支付' : '预计全天订单'}</dt><dd>{number(latest?.orders, ' 单')}</dd></div>
    </dl>
    {latest && <p>{latest.warmup && '预热 · '}{latest.n === 0 ? '正在积累同小时样本' : '同小时历史样本 ' + latest.n + ' 天'}
      {mt ? ' · 当前支付 ' + number(latest.paid, ' 单') : ' · 暂无实时支付单数'}</p>}
    {issue && <p className="sfc-warning">{issue}</p>}
  </section>
}

function Channels({ view }: { view: StoreForecast }) {
  const [platform, setPlatform] = useState<TrialChannel['platform']>('MEITUAN')
  const [tab, setTab] = useState<MetricTab>('live')
  const { channels, status, start, end } = view
  const selected = channels.find(c => c.platform === platform) ?? channels[0]
  const noData = status === 'NOT_ENROLLED' ? '本店未纳入此次美团和携程试验。'
    : status === 'UNAVAILABLE' ? '暂时无法读取试验记录，请稍后刷新。' : '本营业日暂无本店试验记录。'
  return <>
    <div className="sfc-heading">
      <h3>渠道预测与采集明细</h3>
      <Status tone={status === 'ACTIVE' ? 'ok' : status === 'UNAVAILABLE' ? 'warning' : 'info'}>{trialStatus[status]}</Status>
    </div>
    {!selected ? <p className="sfc-box">{noData}</p> : <>
      <div className="sfc-cards">{channels.map(c => <ChannelOverview key={c.platform} channel={c} />)}</div>
      <section className="sfc-box">
        <div className="sfc-heading">
          {channels.length > 1 ? <div className="sfc-buttons" role="group" aria-label="选择渠道">
            {channels.map(c => <button type="button" key={c.platform} aria-pressed={c.platform === selected.platform}
              onClick={() => setPlatform(c.platform)}>{platforms[c.platform]}</button>)}
          </div> : <h3>{platforms[selected.platform]}全天明细</h3>}
          <div className="sfc-buttons" role="group" aria-label="选择明细">
            {(Object.keys(metricTabs) as MetricTab[]).map(k => <button key={k} type="button" aria-pressed={tab === k}
              onClick={() => setTab(k)}>{metricTabs[k]}</button>)}
          </div>
        </div>
        <ChannelTable channel={selected} tab={tab} />
      </section>
      <section className="sfc-box">
        <div className="sfc-heading"><h3>28 天试验复盘</h3><span>{start} 至 {end}</span></div>
        <Records title="28 天预测评分" labels={['渠道', '实采 / 计划', '可评分时点', '访客得分', '晚间得分', '误差 ≤ 10% 命中率', '平均绝对误差', '订单得分']}>
          {channels.map(({ platform: code, score: s }) => <tr key={code}>
            <th scope="row">{platforms[code]}</th>
            <td>{s.captured} / {s.expected}</td><td>{s.n}</td>
            <td>{pct(s.score)}</td><td>{pct(s.eveningScore)}</td><td>{pct(s.hitPct)}</td>
            <td>{number(s.mae, ' 人')}</td><td>{pct(s.orderScore)}</td>
          </tr>)}
        </Records>
        <p>只统计已结束的正式试验日。访客得分按剩余访客总量计算，晚间从 18 点起算。订单分别核验美团剩余支付和携程全天订单。</p>
      </section>
      <p className="sfc-credit">天气预报来自 <a href="https://api.met.no/weatherapi/locationforecast/2.0/documentation" target="_blank" rel="noreferrer">MET Norway</a>，按北京时间汇总，采用 <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a> 许可。</p>
    </>}
  </>
}

export function StoreForecastPanel({ context, refreshRevision }: { context: HotelContext; refreshRevision: number }) {
  const { tenantId, hotelId } = context
  const [date, setDate] = useState('')
  const [revision, setRevision] = useState(0)
  const [data, setData] = useState<StoreForecast | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const controller = new AbortController()
    let sequence = 0
    async function pull(showLoading: boolean) {
      const current = ++sequence
      if (showLoading) { setLoading(true); setError('') }
      const valid = () => !controller.signal.aborted && current === sequence
      try {
        const response = await loadStoreForecast({ tenantId, hotelId }, date || undefined, controller.signal)
        if (!valid()) return
        if (response.tenantId !== tenantId || response.hotelId !== hotelId || response.date !== (date || response.today)) {
          setError('返回的门店或营业日与选择不一致，请刷新重试。')
          setData(null)
          return
        }
        setData(response)
        setError('')
      } catch (cause) {
        if (valid()) {
          setData(null)
          setError(businessErrorMessage(cause, '暂时无法读取本店预测，请稍后重试。'))
        }
      } finally { if (valid()) setLoading(false) }
    }
    void pull(true)
    const timer = date ? undefined : window.setInterval(() => { if (!document.hidden) void pull(false) }, 90_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [date, revision, refreshRevision, tenantId, hotelId])

  const today = data?.today ?? new Date(Date.now() + 28_800_000).toISOString().slice(0, 10)
  const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10)
  const day = date || today
  const view = data?.date === day && data.hotelId === hotelId && data.tenantId === tenantId ? data : null
  return <section className="store-forecast" aria-label="出租率预测">
    <header className="sfc-heading">
      <div><h2>出租率预测</h2><p>北京时间 · {day}{view?.updatedAt ? ' · 更新于 ' + clock(view.updatedAt) : ''} · 缺少可核验数据时显示「—」</p></div>
      <div className="sfc-controls">
        <div className="sfc-buttons" role="group" aria-label="快捷选择营业日">
          <button type="button" aria-pressed={day === today} onClick={() => setDate('')}>今日</button>
          <button type="button" aria-pressed={day === yesterday} onClick={() => setDate(yesterday)}>昨日</button>
        </div>
        <input aria-label="营业日" type="date" max={today} value={day}
          onChange={event => setDate(event.target.value === today ? '' : event.target.value)} />
        <button type="button" className="quiet-button" disabled={loading} onClick={() => setRevision(v => v + 1)}>
          <Icon name="refresh" size={16} />刷新
        </button>
      </div>
    </header>
    {error && <p className="sfc-warning" role="alert">{error}</p>}
    {!view && loading && <LoadingState label="正在读取本店预测和采集数据…" />}
    {view && <>
      <PmsProjection pms={view.pms} historical={day < today} />
      <Channels view={view} />
    </>}
  </section>
}
