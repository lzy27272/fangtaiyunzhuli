import { useEffect, useState } from 'react'
import { loadOtaCloudBrowsers, type HotelContext, type OtaCloudBrowserView } from '../api/business'

type PilotCard = {
  id: string; label: string; displayValue: string | null; scale?: string | null; suffix?: string | null
  rank?: { position: number; peers: number } | null
  comparisons?: { kind: string; label: string; values: string[]; scale?: string }[]
  peerSourceUpdatedAt?: string
}
type PilotDataset = {
  provider?: string
  period?: string
  businessDate?: string
  observedAt?: string
  sourceUpdatedAt?: string
  sourceUpdatedAtText?: string
  publicationStatus?: string
  cards?: PilotCard[]
}

const shanghaiDay = (ms: number) => new Date(ms + 8 * 60 * 60_000).toISOString().slice(0, 10)
const validTime = (value?: string) => value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null
const sameMinute = (a?: string, b?: string) => {
  const first = validTime(a)
  const second = validTime(b)
  return first !== null && second !== null && Math.floor(first / 60_000) === Math.floor(second / 60_000)
}
const comparisonText = (item: NonNullable<PilotCard['comparisons']>[number], suffix?: string | null) => {
  const raw = item.values.join(' ')
  return item.label === '同行均值' && item.values.length === 1 && /^-?\d[\d,]*(?:\.\d+)?$/.test(item.values[0])
    ? `${raw}${item.scale ?? ''}${suffix ?? ''}` : raw
}
const displayTime = (value?: string) => {
  const ms = validTime(value)
  return ms === null ? '未记录' : new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(ms)
}
const sourceIssue = (code?: string) => ({
  OTA_CLOUD_COLLECTION_TIMEOUT: '读取超时',
  OTA_CLOUD_LOGIN_OR_STORE_REQUIRED: '登录或门店待核对',
  MEITUAN_DATA_HTTP_403: '平台拒绝读取',
  MEITUAN_DATA_FORECAST_UPDATE_STALE: '平台更新超时',
  MEITUAN_DATA_FORECAST_UPDATE_UNVERIFIED: '平台日期待核验',
}[code ?? ''] ?? code ?? '请核对官方登录')

function PilotCards({ dataset }: { dataset: PilotDataset }) {
  return <dl className="meituan-cloud-pilot-metrics">{dataset.cards?.map((card) => {
    const peerVerified = dataset.period !== 'TODAY' || sameMinute(card.peerSourceUpdatedAt, dataset.sourceUpdatedAt)
    const comparisons = peerVerified ? card.comparisons?.filter((item) => item.label === '同行均值' || item.label === '较上期') : undefined
    return <div key={card.id}><dt>{card.label}</dt><dd>{card.displayValue ?? '—'}{card.scale ?? ''}{card.suffix ?? ''}</dd>
      {peerVerified && card.rank ? <p><small>同行排名 {card.rank.position}/{card.rank.peers}</small></p> : dataset.period === 'TODAY' ? <p><small>同行排名待采集</small></p> : null}
      {comparisons?.map((item) => <p key={`${item.kind}:${item.label}`}><small>{item.label} {comparisonText(item, card.suffix)}</small></p>)}
    </div>
  })}</dl>
}

export function MeituanCloudPilotSummaryView({ view, nowMs = Date.now() }: {
  view: OtaCloudBrowserView; nowMs?: number
}) {
  const day = shanghaiDay(nowMs)
  const attempt = view.lastAutomaticAttempt
  const today = view.latest?.datasets.TODAY as PilotDataset | undefined
  const yesterday = view.latest?.datasets.YESTERDAY as PilotDataset | undefined
  const currentToday = today?.provider === 'MEITUAN' && today.period === 'TODAY'
    && today.publicationStatus === 'VERIFIED_LIVE' && today.businessDate === day
    && validTime(today.observedAt) !== null && shanghaiDay(validTime(today.observedAt)!) === day
    && validTime(today.sourceUpdatedAt) !== null && Array.isArray(today.cards) && today.cards.length > 0
  const currentYesterday = yesterday?.provider === 'MEITUAN' && yesterday.period === 'YESTERDAY'
    && yesterday.publicationStatus === 'SOURCE_DATE_CONFIRMATION_REQUIRED'
    && validTime(yesterday.observedAt) !== null && shanghaiDay(validTime(yesterday.observedAt)!) === day
    && Array.isArray(yesterday.cards) && yesterday.cards.length > 0
  const todayUpdated = validTime(today?.sourceUpdatedAt)
  const todayStale = currentToday && todayUpdated !== null && nowMs - todayUpdated > 70 * 60_000
  const status = (key: 'TODAY' | 'HISTORICAL') => {
    const source = attempt?.sources?.[key]
    if (!attempt || !source) return '尚无自动采集记录'
    if (attempt.slotKey.slice(0, 10) !== day) return `今日尚无自动采集；上次尝试于 ${displayTime(attempt.finishedAt ?? attempt.attemptedAt)}`
    if (source.status === 'SUCCESS') return '本轮已更新'
    if (source.status === 'CAPTURED_UNVERIFIED') return '本轮已读取，来源营业日待核验'
    if (source.status === 'NOT_RUN') return attempt.status === 'RUNNING' ? '本轮待读取' : '本轮未读取'
    return `本轮未更新：${sourceIssue(source.errorCode)}`
  }

  return <section className="content-panel meituan-cloud-pilot" aria-label="美团云端试点数据">
    <div className="section-heading small"><div><h2>美团云端试点</h2><p>009 归来 · 与 PMS 总指标、正式 OTA 经营数据分开显示；不参与 KPI 或企业微信预警。</p></div></div>
    {view.status === 'UNAVAILABLE' ? <p role="status">云端采集服务暂不可用，当前无法核对试点数据。</p> : <>
      <div className="meituan-cloud-pilot-section">
        <h3>今日实时 · 已核验来源日期</h3>
        <p role="status">{status('TODAY')}{todayStale ? '；快照已过时，等待下一轮采集' : ''}</p>
        {currentToday ? <><p>采集于 {displayTime(today.observedAt)} · 平台更新于 {displayTime(today.sourceUpdatedAt)}（北京时间）</p>
          <PilotCards dataset={today} /></> : <p>今日尚无经核验的实时卡片。</p>}
      </div>
      <div className="meituan-cloud-pilot-section">
        <h3>平台“昨日”卡片 · 来源营业日待核验</h3>
        <p role="status">{status('HISTORICAL')}</p>
        {currentYesterday ? <><p>采集于 {displayTime(yesterday.observedAt)}（北京时间）
          {yesterday.sourceUpdatedAtText ? ` · 平台原始更新时间：${yesterday.sourceUpdatedAtText}` : ''}；平台未提供可核验的营业日，本组仅供试点对照。</p>
          <PilotCards dataset={yesterday} /></> : <p>今日尚无新采集的“昨日”卡片；历史快照不作为昨日数据展示。</p>}
      </div>
    </>}
  </section>
}

export function MeituanCloudPilotSummary({ context }: { context: HotelContext }) {
  const [view, setView] = useState<OtaCloudBrowserView | null>(null)
  const [error, setError] = useState(false)
  const { tenantId, hotelId } = context
  useEffect(() => {
    const controller = new AbortController()
    const refresh = () => {
      if (document.hidden) return
      void loadOtaCloudBrowsers({ tenantId, hotelId }, controller.signal).then((views) => {
        if (controller.signal.aborted) return
        setView(views.find((candidate) => candidate.platformCode === 'MEITUAN') ?? null)
        setError(false)
      }).catch(() => { if (!controller.signal.aborted) setError(true) })
    }
    refresh()
    const timer = window.setInterval(refresh, 60_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [tenantId, hotelId])
  if (error) return <section className="content-panel meituan-cloud-pilot" role="status">美团云端试点暂时无法连接，请稍后刷新。</section>
  if (!view) return <section className="content-panel meituan-cloud-pilot" role="status">正在读取美团云端试点状态…</section>
  return <MeituanCloudPilotSummaryView view={view} />
}
