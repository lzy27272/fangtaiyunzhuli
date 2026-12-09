import { useEffect, useRef, useState } from 'react'
import { commandOtaCloudBrowser, loadOtaCloudBrowsers, type HotelContext, type OtaCloudBrowserView } from '../api/business'

const LABELS: Record<string, string> = {
  NOT_CONNECTED: '待首次云端登录', LOGIN_REQUIRED: '等待官方登录 / 验证', READY: '门店核对通过',
  SESSION_SAVED: '已保存云端会话', STORE_UNVERIFIED: '门店身份待核对', STORE_MISMATCH: '请切换到当前后台门店',
  STORE_CONFIRMATION_REQUIRED: '待确认门店归属',
  COLLECTING: '正在云端采集', PARTIAL: '部分数据已采集', COLLECTION_FAILED: '采集未完成', UNAVAILABLE: '云端采集服务暂不可用',
}
const ERRORS: Record<string, string> = {
  OTA_CLOUD_BUSY: '正在处理上一项操作，请稍后再试。', OTA_CLOUD_IN_USE: '另一位管理员正在操作此门店，请等待其结束。',
  OTA_CLOUD_UNAVAILABLE: '云端采集服务暂未就绪，请稍后重试。', OTA_CLOUD_SESSION_EXPIRED: '交互窗口已结束，请重新打开；云端登录资料保留。',
  OTA_CLOUD_LOGIN_OR_STORE_REQUIRED: '请完成官方登录，选择当前后台对应的门店，再核对。', OTA_CLOUD_STORE_CHANGED: '页面门店与已核对门店不同，已停止采集。',
  OTA_CLOUD_STORE_ALREADY_BOUND: '该官方门店已绑定到其他后台门店，请切换店铺后重新核对。',
  OTA_CLOUD_CAPACITY_REACHED: '云端交互窗口暂满，请在空闲窗口关闭后重试。',
  MEITUAN_DATA_HTTP_403: '美团拒绝读取，不能按零订单处理。请在官方页面核对登录。',
  OTA_CLOUD_COLLECTION_TIMEOUT: '云端读取超时，请核对官方登录状态，下一轮会继续尝试。',
  MEITUAN_DATA_FORECAST_UPDATE_STALE: '平台今日实时数据更新过久，本轮未采用。',
  MEITUAN_DATA_FORECAST_UPDATE_UNVERIFIED: '平台今日实时数据的日期或时间未核实，本轮未采用。',
  OTA_CLOUD_INPUT_SEQUENCE: '操作顺序已变化，请关闭控制画面并重新打开。',
  CTRIP_DATA_LOGIN_REQUIRED: '携程登录已失效，请在云端官方窗口重新登录。',
  CTRIP_DATA_SCOPE_MISMATCH: '携程页面门店与绑定门店不一致，已停止读取。',
  CTRIP_DATA_SCHEMA_CHANGED: '携程数据格式或订单状态待核验，未按零值处理。',
  CTRIP_DATA_DATE_MISMATCH: '携程返回的数据日期与请求日期不一致，未采用。',
  CTRIP_DATA_PROVIDER_REJECTED: '携程暂未接受读取，请核对官方页面登录状态。',
  CTRIP_DATA_READ_FAILED: '携程数据未能完整读取，请稍后重试。',
}

const MEITUAN_SOURCE_LABELS = {
  TODAY: '今日实时曝光／浏览／支付',
  BOOKING_HOURS: '24小时预订分布',
  HISTORICAL: '昨日／近7天／近30天卡片',
  TODAY_COMPARISONS: '今日同行排名与均值',
} as const

const sameMinute = (a?: string, b?: string) => {
  const first = a ? Date.parse(a) : NaN
  const second = b ? Date.parse(b) : NaN
  return Number.isFinite(first) && Number.isFinite(second) && Math.floor(first / 60_000) === Math.floor(second / 60_000)
}

const CTRIP_SOURCE_LABELS = { inventory: '房态', reviews: '评价汇总', traffic: '流量与竞争圈',
  ordersByBooking: '预订日期订单', ordersByArrival: '入住日期订单' } as const
type CloudCard = { id: string; label: string; displayValue: string | null; suffix?: string; scale?: string;
  rank?: { position: number; peers: number } | null;
  comparisons?: { kind: string; label: string; values: string[]; scale?: string }[]; peerSourceUpdatedAt?: string }
const comparisonText = (item: NonNullable<CloudCard['comparisons']>[number], suffix?: string) => {
  const raw = item.values.join(' ')
  return item.label === '同行均值' && item.values.length === 1 && /^-?\d[\d,]*(?:\.\d+)?$/.test(item.values[0])
    ? `${raw}${item.scale ?? ''}${suffix ?? ''}` : raw
}

function AutomaticAttempt({ view }: { view: OtaCloudBrowserView }) {
  const attempt = view.lastAutomaticAttempt
  if (!view.automationEnabled || !attempt) return null
  const label = (key: 'TODAY' | 'BOOKING_HOURS' | 'HISTORICAL' | keyof typeof CTRIP_SOURCE_LABELS) => {
    const source = attempt.sources?.[key]
    const name = { ...MEITUAN_SOURCE_LABELS, ...CTRIP_SOURCE_LABELS }[key]
    if (!source) return null
    if (source.status === 'CAPTURED_UNVERIFIED') return `${name}已读取，平台日期口径待核`
    if (source.status === 'SUCCESS') return `${name}已更新`
    if (source.status === 'NOT_RUN') return `${name}未读取`
    if (source.status === 'PARTIAL') return `${name}部分已读取，完整性待核对`
    return `${name}未更新：${ERRORS[source.errorCode ?? ''] ?? source.errorCode ?? '请检查官方登录'}`
  }
  const state = attempt.status === 'RUNNING' ? '正在读取'
    : view.platformCode === 'CTRIP' ? (attempt.status === 'SUCCESS' ? '本轮采集完成' : attempt.status === 'PARTIAL' ? '本轮部分数据已更新' : '本轮未更新')
    : attempt.status === 'SUCCESS' ? '已更新经核验的试点数据，完整经营数据仍待验收'
      : attempt.status === 'PARTIAL' ? '本轮有试点数据读取，完整经营数据仍待验收' : '本轮未更新'
  return <p role="status">最近自动采集：{new Date(attempt.finishedAt ?? attempt.attemptedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} · {state}
    {attempt.sources ? `；${(view.platformCode === 'CTRIP'
      ? (Object.keys(CTRIP_SOURCE_LABELS) as (keyof typeof CTRIP_SOURCE_LABELS)[]).map(label)
      : [label('TODAY'), label('BOOKING_HOURS'), label('HISTORICAL')]).filter(Boolean).join('；')}` : null}</p>
}
type Point = { x: number; y: number }
type CtripTrafficDay = { date: string; pageViews: number | null; visitors: number | null;
  orders: number | null; conversionPercent: number | null }
const ctripNumber = (value: unknown, digits = 0) => typeof value === 'number' && Number.isFinite(value) && value >= 0
  ? value.toLocaleString('zh-CN', { maximumFractionDigits: digits }) : '—'
const ctripDay = (value?: string) => value && Number.isFinite(Date.parse(value))
  ? new Date(Date.parse(value) + 8 * 3600_000).toISOString().slice(0, 10) : null

function CtripTrafficSummary({ data, completedAt }: { data: Record<string, unknown>; completedAt?: string }) {
  const live = data.live as { scope?: string; visitors?: number; competitorVisitors?: number; rank?: number; previousVisitors?: number } | undefined
  const endDate = typeof data.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.endDate) ? data.endDate : null
  const metrics = [{ field: 'pageViews', label: '浏览次数', unit: '次' },
    { field: 'visitors', label: '浏览访客人数', unit: '人' }, { field: 'orders', label: '平台订单数', unit: '单' }] as const
  return <>
    <p>携程平台口径，与美团曝光/支付口径不同。访客排名为携程返回值，不补造同行总数。</p>
    {live?.scope === 'TODAY_LIVE' ? <section><h6>平台实时访客 · 采集日 {ctripDay(completedAt) ?? '日期待核'}</h6><dl>
      <div><dt>浏览访客人数</dt><dd>{ctripNumber(live.visitors)}人</dd></div>
      <div><dt>竞争圈平均访客人数</dt><dd>{ctripNumber(live.competitorVisitors)}人</dd></div>
      <div><dt>平台访客排名</dt><dd>{typeof live.rank === 'number' && live.rank > 0 ? ctripNumber(live.rank) : '—'}</dd></div>
      <div><dt>平台前值（日期待核）</dt><dd>{ctripNumber(live.previousVisitors)}人</dd></div>
    </dl></section> : null}
    {endDate ? ([1, 7, 30] as const).map(days => {
      const last = Date.parse(`${endDate}T00:00:00Z`)
      if (!Number.isFinite(last)) return null
      const dates = Array.from({ length: days }, (_, i) => new Date(last - (days - 1 - i) * 86400_000).toISOString().slice(0, 10))
      const select = (series: unknown) => {
        if (!Array.isArray(series)) return []
        return series.filter((row): row is CtripTrafficDay => row && typeof row === 'object' && dates.includes(row.date))
          .sort((a, b) => a.date.localeCompare(b.date))
      }
      const own = select(data.own), peers = select(data.competitorAverage)
      const total = (rows: CtripTrafficDay[], field: typeof metrics[number]['field']) =>
        rows.length === dates.length && rows.every((row, i) => row.date === dates[i]
          && typeof row[field] === 'number' && Number.isFinite(row[field]) && row[field]! >= 0)
          ? rows.reduce((sum, row) => sum + row[field]!, 0) : null
      const singleRate = (rows: CtripTrafficDay[]) => days === 1 && rows.length === 1 && rows[0].date === endDate
        ? ctripNumber(rows[0].conversionPercent, 2) : '—'
      return <section key={days}><h6>{days === 1 ? '采集日前一天' : `采集日前${days}天`} · {dates[0]} 至 {endDate}</h6><dl>
        {metrics.map(metric => {
          const ownTotal = total(own, metric.field), peerTotal = total(peers, metric.field)
          return <div key={metric.field}><dt>{metric.label}</dt><dd>{ctripNumber(ownTotal, 2)}{metric.unit}</dd>
            <p><small>本店日均 {ctripNumber(ownTotal == null ? null : ownTotal / days, 2)}{metric.unit} · 竞争圈日均 {ctripNumber(peerTotal == null ? null : peerTotal / days, 2)}{metric.unit}</small></p>
          </div>
        })}
        <div><dt>平台转化率</dt><dd>{singleRate(own)}{singleRate(own) === '—' ? '' : '%'}</dd>
          {days === 1 ? <p><small>竞争圈 {singleRate(peers)}{singleRate(peers) === '—' ? '' : '%'}</small></p> : <p><small>未核验跨日口径，不平均每日转化率。</small></p>}
        </div>
      </dl><small>整段日期或数值有缺失时显示 —；浏览访客跨日累计不代表去重人数。</small></section>
    }) : null}
  </>
}

export function CtripCloudDataSummary({ view }: { view: OtaCloudBrowserView }) {
  if (view.platformCode !== 'CTRIP') return null
  if (!view.latest) return <p>尚无携程云端采集结果。完成登录并核对门店后，可执行首次采集。</p>
  return <div className="ota-cloud-results">
    <p>最近一次读取：{view.latest.completedAt ? new Date(view.latest.completedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '尚无成功结果'} · {view.latest.status === 'COMPLETE' ? '本次采集完成' : '部分数据待确认'}。</p>
    {Object.entries(CTRIP_SOURCE_LABELS).map(([key, label]) => {
      const dataset = view.latest?.datasets[key] as { status?: string; error?: string; data?: Record<string, unknown> } | undefined
      const data = dataset?.data, complete = dataset?.status === 'COMPLETE'
      const value = (field: string, digits = 0) => ctripNumber(data?.[field], digits)
      const summary = key.startsWith('ordersBy') && data
        ? `携程商家后台全部渠道订单；${String(data.startDate)} 至 ${String(data.endDate)}。已确认/入住订单 ${value('effectiveOrders')} 笔，预订间夜 ${value('roomNights')}；待处理修改单 ${value('pendingModificationOrders')} 笔。不是实际入住KPI分母。`
        : key === 'inventory' && Array.isArray(data?.rooms) ? `${data.rooms.length} 个房型；${String(data.startDate)} 至 ${String(data.endDate)}。渠道未启用可售数量时不显示为0，也不作为实体房量。` : null
      return <section key={key}><h5>{label}</h5><span>{complete ? '已完成采集' : dataset?.status === 'PARTIAL' ? '部分已读取，完整性待核对' : '尚未完整读取'}</span>
        {dataset?.error ? <p>{ERRORS[dataset.error] ?? '来源读取未完成，请核对官方登录及数据格式。'}</p> : null}
        {summary ? <p>{summary}</p> : null}
        {key === 'traffic' && data && complete ? <CtripTrafficSummary data={data} completedAt={view.latest?.completedAt} /> : null}
        {key === 'reviews' && data && complete ? <><p>累计点评 {value('total')} 条；累计值不是当月好评数量。</p><dl>
          {([['rating', '综合评分'], ['location', '位置'], ['facilities', '设施'], ['service', '服务'], ['room', '房间']] as const).map(([field, name]) => <div key={field}><dt>{name}</dt><dd>{value(field, 2)}分</dd></div>)}
          <div><dt>未回复点评</dt><dd>{value('unreplied')}条</dd></div>
        </dl></> : null}
      </section>
    })}
  </div>
}

function DataSummary({ view }: { view: OtaCloudBrowserView }) {
  if (view.platformCode === 'CTRIP') return <CtripCloudDataSummary view={view} />
  if (!view.latest) return <p>尚无云端采集结果。完成登录并核对门店后，可执行首次采集。</p>
  return <div className="ota-cloud-results">
    <p>最近一次成功读取：{view.latest.completedAt ? new Date(view.latest.completedAt).toLocaleString('zh-CN') : '尚无成功结果'} · {view.latest.status === 'COMPLETE' ? '本次采集完成' : '部分数据待确认'}。</p>
    {view.latest.sourceIssues ? <ul>{Object.entries(view.latest.sourceIssues).map(([key, issue]) => (
      <li key={key}>{MEITUAN_SOURCE_LABELS[key as keyof typeof MEITUAN_SOURCE_LABELS] ?? key} · {ERRORS[issue] ?? issue}</li>
    ))}</ul> : null}
    {Object.entries(view.latest.datasets).map(([key, raw]) => {
      const dataset = raw as { status?: string; observedAt?: string; businessDate?: string; sourceUpdatedAt?: string; publicationStatus?: string; data?: Record<string, unknown>; reviewMetrics?: { monthlyGoodCount: number; goodCountThroughPreviousBusinessDate: number; fetchedRowCount: number; fetchedPageCount: number; paginationComplete: boolean }; cards?: CloudCard[] }
      const label = ({ TODAY: '今日实时（曝光、浏览、支付）', BOOKING_HOURS: MEITUAN_SOURCE_LABELS.BOOKING_HOURS, YESTERDAY: '昨日', LAST_7_DAYS: '近7天', LAST_30_DAYS: '近30天', inventory: '房态', reviews: '评价汇总', traffic: '流量与竞争圈', ordersByBooking: '预订日期订单', ordersByArrival: '入住日期订单' } as Record<string, string>)[key] ?? key
      const data = dataset.data
      const reviews = dataset.status === 'COMPLETE' ? dataset.reviewMetrics : undefined
      const value = (field: string) => typeof data?.[field] === 'number' ? String(data[field]) : '—'
      const detail = key === 'BOOKING_HOURS' && Array.isArray(data?.hours) ? `近7天，已读取 ${data.hours.length} 个时段的本店与同行预订占比。`
        : key.startsWith('ordersBy') && data ? `有效订单 ${value('effectiveOrders')} 笔；${String(data.startDate)} 至 ${String(data.endDate)}。含已确认订单，不作为实际入住KPI分母。`
        : key === 'reviews' && reviews ? `本月好评 ${reviews.monthlyGoodCount} 条；截至昨日好评 ${reviews.goodCountThroughPreviousBusinessDate} 条；已读取 ${reviews.fetchedPageCount} 页、${reviews.fetchedRowCount} 条评价，${reviews.paginationComplete ? '分页已核验' : '分页待核验'}。入住订单分母待核，暂不计算好评率。`
        : key === 'reviews' && data ? `累计点评 ${value('total')} 条，综合评分 ${value('rating')}。累计值不是当月好评数量。`
        : key === 'inventory' && Array.isArray(data?.rooms) ? `${data.rooms.length} 个房型；${String(data.startDate)} 至 ${String(data.endDate)}。`
        : key === 'traffic' && data ? `${String(data.startDate)} 至 ${String(data.endDate)}，本店与竞争圈流量已分别保留。` : null
      return <section key={key}><h5>{label}</h5>{dataset.observedAt ? <p>采集于 {new Date(dataset.observedAt).toLocaleString('zh-CN')}</p> : null}{key === 'TODAY' && dataset.sourceUpdatedAt ? <p>平台日期 {dataset.businessDate} · 来源更新 {new Date(dataset.sourceUpdatedAt).toLocaleString('zh-CN')}</p> : null}{dataset.publicationStatus === 'SOURCE_DATE_CONFIRMATION_REQUIRED' ? <p>平台日期口径待核验，仅供试点对照。</p> : null}{dataset.cards ? <dl>{dataset.cards.map(card => {
          const peerVerified = key !== 'TODAY' || sameMinute(card.peerSourceUpdatedAt, dataset.sourceUpdatedAt)
          const comparisons = peerVerified ? card.comparisons?.filter((item) => item.label === '同行均值' || item.label === '较上期') : undefined
          return <div key={card.id}>
            <dt>{card.label}</dt><dd>{card.displayValue ?? '—'}{card.scale}{card.suffix}</dd>
            {peerVerified && card.rank ? <p><small>同行排名 {card.rank.position}/{card.rank.peers}</small></p> : key === 'TODAY' ? <p><small>同行排名待采集</small></p> : null}
            {comparisons?.map((item) => <p key={`${item.kind}:${item.label}`}><small>{item.label} {comparisonText(item, card.suffix)}</small></p>)}
          </div>
        })}</dl> : <><span>{dataset.status === 'COMPLETE' ? '已完成采集' : '待核对完整性'}</span>{detail ? <p>{detail}</p> : null}</>}</section>
    })}
  </div>
}

function CloudStore({ context, initial, canConfigure, onChange }: { context: HotelContext; initial: OtaCloudBrowserView;
  canConfigure: boolean; onChange: () => void }) {
  const [view, setView] = useState(initial)
  const [opened, setOpened] = useState(false)
  const [frame, setFrame] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [zoom, setZoom] = useState(false)
  const sequence = useRef(1)
  const points = useRef<Point[]>([])
  const sending = useRef(false)
  const alive = useRef(true)
  const imageRef = useRef<HTMLImageElement>(null)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { if (!opened) setView(initial) }, [initial, opened])
  const { tenantId, hotelId } = context
  const sessionId = view.sessionId
  useEffect(() => {
    if (!opened || !sessionId) return
    const controller = new AbortController()
    let timer = 0
    const refresh = async () => {
      try {
        if (!sending.current && !document.hidden) {
          const result = await commandOtaCloudBrowser({ tenantId, hotelId }, {
            platformCode: initial.platformCode, action: 'frame', sessionId,
          }, controller.signal)
          if (!controller.signal.aborted) { setFrame(result.frame ?? ''); setView(result) }
        }
      } catch (cause) {
        if (controller.signal.aborted) return
        const code = cause instanceof Error ? cause.message : ''
        if (code !== 'OTA_CLOUD_BUSY') {
          setError(ERRORS[code] ?? '画面连接暂时中断，请重新打开云端窗口。')
          setOpened(false); setFrame(''); return
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(() => void refresh(), 1200)
    }
    void refresh()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [tenantId, hotelId, initial.platformCode, opened, sessionId])

  async function command(action: string, input?: unknown) {
    if (sending.current) return
    sending.current = true; setBusy(true); setError('')
    try {
      const result = await commandOtaCloudBrowser(context, {
        platformCode: view.platformCode, action, ...(sessionId ? { sessionId } : {}),
        ...(input ? { input, sequence: sequence.current } : {}),
      })
      if (!alive.current) return
      setView(result); sequence.current = result.nextSequence ?? sequence.current
      if (action === 'open') setOpened(true)
      if (action === 'close') { setOpened(false); setFrame(''); setText('') }
      if (action !== 'input') onChange()
    } catch (cause) {
      if (alive.current) { const code = cause instanceof Error ? cause.message : ''; setError(ERRORS[code] ?? `操作未完成（${code || '连接失败'}）`) }
    } finally { sending.current = false; if (alive.current) setBusy(false) }
  }
  const point = (event: React.PointerEvent<HTMLImageElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: Math.max(0, Math.min(1279, Math.round((event.clientX - rect.left) * 1280 / rect.width))),
      y: Math.max(0, Math.min(799, Math.round((event.clientY - rect.top) * 800 / rect.height))) }
  }
  return <section className="ota-cloud-store">
    <div className="ota-cloud-heading"><h4>{view.label}</h4><span role="status">{LABELS[view.status] ?? '等待核对'}</span></div>
    {view.platformCode === 'MEITUAN' ? <p>本门店使用预设的美团官方登录和采集接口。首次在云端登录，选择本店并核对即可。</p> : null}
    {view.binding ? <p>已核对官方门店「{view.binding.propertyName}」。{view.automationEnabled ? '关闭交互窗口后按计划采集。登录失效时请重新登录。' : '可在云端窗口发起手动采集。'}</p> : null}
    <AutomaticAttempt view={view} />
    {canConfigure ? <div className="ota-cloud-actions">
      <button type="button" disabled={busy || opened || view.busy || view.controlledByOther || view.status === 'UNAVAILABLE'} onClick={() => void command('open')}>打开云端官方登录</button>
      {opened ? <>
        <button type="button" disabled={busy || view.busy} onClick={() => void command('inspect')}>核对登录与门店</button>
        <button type="button" disabled={busy || view.busy || !view.binding || !['READY', 'PARTIAL', 'COLLECTION_FAILED'].includes(view.status)} onClick={() => void command('collect')}>立即云端采集</button>
        <button type="button" disabled={busy} onClick={() => void command('close')}>关闭云端窗口</button>
      </> : null}
    </div> : <p>请由平台管理员完成首次登录；您可以查看本门店采集结果。</p>}
    {canConfigure && opened && view.status === 'STORE_CONFIRMATION_REQUIRED' && view.candidate?.propertyName ? (
      <div className="ota-cloud-remote">
        <p>美团页面识别到「{view.candidate.propertyName}」。请核对它是否对应当前后台的「{view.label}」。</p>
        <div className="ota-cloud-actions">
          <button type="button" disabled={busy || view.busy} onClick={() => void command('bind')}>确认同一家门店</button>
        </div>
      </div>
    ) : null}
    {error ? <p className="error" role="alert">{error}</p> : null}
    {view.lastErrorCode ? <p className="warning">{ERRORS[view.lastErrorCode] ?? `待处理：${view.lastErrorCode}`}</p> : null}
    {opened ? <div className="ota-cloud-remote">
      <p>这是服务器上的官方页面。点击画面中的输入框后，在下方输入文字；验证码、扫码和滑块由您本人完成。仅用于登录与核对，勿进行订单或价格操作。</p>
      <div className="ota-cloud-actions"><button type="button" onClick={() => setZoom(value => !value)}>{zoom ? '适应屏幕' : '放大画面'}</button>
        <button type="button" disabled={busy} onClick={() => void command('input', { type: 'scroll', delta: -500 })}>页面上翻</button>
        <button type="button" disabled={busy} onClick={() => void command('input', { type: 'scroll', delta: 500 })}>页面下翻</button></div>
      <div className={`ota-cloud-screen ${zoom ? 'zoomed' : ''}`}>
        {frame ? <img ref={imageRef} src={frame} alt={`${view.label}官方登录交互画面`} draggable={false}
          onPointerDown={event => { if (busy || view.busy) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); points.current = [point(event)] }}
          onPointerMove={event => { if (points.current.length && points.current.length < 99) points.current.push(point(event)) }}
          onPointerUp={event => { if (!points.current.length) return; const path = [...points.current, point(event)]; points.current = []; void command('input', { type: 'pointer', points: path }) }}
          onPointerCancel={() => { points.current = [] }} /> : <p>正在连接云端画面…</p>}
      </div>
      <div className="ota-cloud-input">
        <label>向已选中的官方输入框输入<input type="password" autoComplete="off" value={text} maxLength={256}
          onChange={event => setText(event.target.value)} placeholder="账号、密码或验证码（发送后清空）" /></label>
        <button type="button" disabled={busy || view.busy || !text} onClick={() => { const value = text; setText(''); void command('input', { type: 'text', text: value }) }}>输入到官方页面</button>
        {(['Tab', 'Enter', 'Backspace', 'Control+A'] as const).map(key => <button key={key} type="button" disabled={busy || view.busy}
          onClick={() => void command('input', { type: 'key', key })}>{({ Tab: '下一个输入框', Enter: '回车', Backspace: '退格', 'Control+A': '全选当前输入框' })[key]}</button>)}
      </div>
      <small>交互窗口最长20分钟；关闭网页不会删除云端登录资料。遇到验证码不自动绕过。</small>
    </div> : null}
    <DataSummary view={view} />
    <small>昨日 / 当月好评转化率、可比竞对报价及自动预警，须完成真实数据验收后启用；缺失数据不会显示为0。</small>
  </section>
}

export function OtaCloudBrowserPanel({ context, canConfigure }: { context: HotelContext; canConfigure: boolean }) {
  const [views, setViews] = useState<OtaCloudBrowserView[]>([])
  const [loadError, setLoadError] = useState(false)
  const [revision, setRevision] = useState(0)
  const { tenantId, hotelId } = context
  useEffect(() => {
    const controller = new AbortController()
    const refresh = () => {
      if (document.hidden) return
      void loadOtaCloudBrowsers({ tenantId, hotelId }, controller.signal).then(data => {
        if (!controller.signal.aborted) { setViews(data); setLoadError(false) }
      }).catch(() => { if (!controller.signal.aborted) setLoadError(true) })
    }
    refresh()
    const timer = window.setInterval(refresh, 60_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [tenantId, hotelId, revision])
  if (!views.length && !loadError) return null
  return <section className="ota-cloud-panel" id="ota-cloud-browser" aria-label="云端浏览器采集">
    <h3>云端浏览器采集</h3>
    {loadError ? <p role="status">暂时无法读取云端采集状态。<button className="secondary" type="button" onClick={() => setRevision(value => value + 1)}>重试</button></p> : null}
    {views.map(view => <CloudStore key={`${tenantId}:${hotelId}:${view.platformCode}`} context={context} initial={view}
      canConfigure={canConfigure} onChange={() => setRevision(value => value + 1)} />)}
  </section>
}
