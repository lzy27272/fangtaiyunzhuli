import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  loadIncidents,
  loadMonitor,
  loadOtaSources,
  loadWeComConfig,
  triggerLiveCollection,
  type HotelContext,
  type IncidentView,
  type OtaPlatformCode,
  type SimulationHotelView,
} from '../api/business'
import { EmptyState, Icon, LoadingState, PlatformIcon, Status, type Tone } from '../components/ConsoleUi'
import { loadTrustedDeviceStatus } from '../api/trustedDevice'
import {
  evaluatePmsRepair,
  PMS_REPAIR_REASON_LABEL,
  type PmsRepairReason,
} from '../domain/pmsRepair'
import { isZhuzhePilotStore, zhuzheReportStatus } from '../domain/zhuzhePilot'
import { businessCodeLabel, businessErrorMessage, safeBusinessText } from '../ui/businessDisplay'
import type { StoreOpenOptions, StoreTab } from './StoreConsolePage'

const COLLECTION_FEEDBACK_TIMEOUT_MS = 120_000

async function withCollectionFeedbackTimeout<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('本次采集耗时较长，服务器可能仍在继续处理。请稍后点击“重新检查”查看结果。'))
    }, COLLECTION_FEEDBACK_TIMEOUT_MS)
  })
  try {
    return await Promise.race([operation, timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

type IssueKind = 'PMS_REPAIR' | 'LOGIN' | 'COLLECTION' | 'PARTIAL' | 'BROADCAST'
interface ConsoleIssue {
  id: string
  hotel: SimulationHotelView
  kind: IssueKind
  source: string
  title: string
  detail: string
  observedAt: string
  otaSourceId?: string
  otaPlatformCode?: OtaPlatformCode
  zhuzheReport?: true
  original?: IncidentView
}

const KIND_LABEL: Record<IssueKind, string> = {
  PMS_REPAIR: 'PMS需要修复处理', LOGIN: '登录失效', COLLECTION: '采集失败', PARTIAL: '数据不完整', BROADCAST: '播报失败',
}
const sourceLabel = (value: string) => ({ CTRIP: '携程', MEITUAN: '美团', FLIGGY: '飞猪', DOUYIN: '抖音', QUNAR: '去哪儿', TONGCHENG: '同程', OTHER: '其他OTA', PMS: '酒店系统', WECOM: '企业微信' }[value] ?? '其他数据来源')
const fmt = (value: string) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date)
}

function collectionResultNotice(issue: ConsoleIssue, run: Awaited<ReturnType<typeof triggerLiveCollection>>) {
  if (run.status === 'SUCCEEDED') {
    return `${issue.hotel.hotelCode} 门店重新采集成功，${run.successfulSourceCount}/${run.sourceCount} 个数据源已更新。`
  }
  const pendingReasons = [...new Set(
    run.monitor.sources
      .filter((source) => source.completeness !== 'COMPLETE')
      .map((source) => businessCodeLabel(source.errorCode, businessCodeLabel(source.reportType, '数据来源待核对'))),
  )]
  const detail = pendingReasons.length
    ? `待处理：${pendingReasons.join('、')}。`
    : '请进入门店检查未完成的数据来源。'
  return `${issue.hotel.hotelCode} 门店重新采集完成：${run.successfulSourceCount}/${run.sourceCount} 个数据源成功，结果仍不完整。${detail}`
}

function classifyIncident(incident: IncidentView): IssueKind | null {
  const raw = `${incident.type} ${incident.directionCode ?? ''}`.toUpperCase()
  if (incident.type === 'PMS_REPAIR_REQUIRED') return 'PMS_REPAIR'
  if (/DEVICE.*OFFLINE|OFFLINE.*DEVICE/.test(raw)) return null
  if (/LOGIN|AUTH|SESSION|COOKIE|VERIFICATION|CAPTCHA|SLIDER|QR/.test(raw)) return 'LOGIN'
  if (/BROADCAST|DELIVERY|WECOM|MESSAGE/.test(raw)) return 'BROADCAST'
  if (/PARTIAL|INCOMPLETE/.test(raw)) return 'PARTIAL'
  return 'COLLECTION'
}

async function loadIssuesForHotel(hotel: SimulationHotelView): Promise<ConsoleIssue[]> {
  const context: HotelContext = { tenantId: hotel.tenantId, hotelId: hotel.hotelId }
  const [monitorResult, otaResult, wecomResult, incidentResult, trustedDeviceResult] = await Promise.allSettled([
    loadMonitor(context), loadOtaSources(context), loadWeComConfig(context), loadIncidents(context),
    loadTrustedDeviceStatus(context),
  ])
  const issues: ConsoleIssue[] = []
  if (incidentResult.status === 'fulfilled') {
    for (const incident of incidentResult.value.filter((item) => !/CLOSED|RESOLVED/i.test(item.status))) {
      const kind = classifyIncident(incident)
      if (!kind) continue
      const rawOtaPlatformCode = [
        'CTRIP',
        'MEITUAN',
        'FLIGGY',
        'DOUYIN',
        'QUNAR',
        'TONGCHENG',
        'OTHER',
      ].includes(incident.sourceCode ?? '')
        ? incident.sourceCode ?? undefined
        : undefined
      const otaPlatformCode = rawOtaPlatformCode as OtaPlatformCode | undefined
      const pmsRepairReasons = kind === 'PMS_REPAIR'
        ? (incident.directionCode ?? '').split(',')
          .filter((reason): reason is PmsRepairReason => reason in PMS_REPAIR_REASON_LABEL)
        : []
      issues.push({
        id: `${hotel.hotelId}-${incident.incidentId}`, hotel, kind,
        source: sourceLabel(incident.sourceCode ?? (kind === 'BROADCAST' ? 'WECOM' : 'PMS')),
        title: kind === 'PMS_REPAIR' ? 'PMS需要修复处理' : `${sourceLabel(incident.sourceCode ?? 'PMS')} · ${KIND_LABEL[kind]}`,
        detail: pmsRepairReasons.map((reason) => PMS_REPAIR_REASON_LABEL[reason]).join('；') || safeBusinessText(incident.type, KIND_LABEL[kind]),
        observedAt: incident.lastObservedAt,
        otaPlatformCode,
        original: incident,
      })
    }
  }
  const hasPmsRepairIncident = issues.some((issue) => issue.kind === 'PMS_REPAIR')
  const monitor = monitorResult.status === 'fulfilled' ? monitorResult.value : null
  if (isZhuzhePilotStore(hotel)) {
    const health = monitor?.pmsReadOnlyHealth
    if (health?.state === 'FAILED' || health?.state === 'STALE') {
      issues.push({
        id: `${hotel.hotelId}-zhuzhe-report`, hotel, source: '住哲报表',
        kind: health.state === 'FAILED' ? 'COLLECTION' : 'PARTIAL',
        title: zhuzheReportStatus(health).label,
        detail: '在门店概览查看最近采集结果，由管理员重新发起采集。',
        observedAt: health.failureAt ?? health.observedAt ?? '时间待确认',
        zhuzheReport: true,
      })
    }
  } else if (!hasPmsRepairIncident) {
    const pmsRepair = evaluatePmsRepair({
      monitor,
      trustedDeviceStatus: trustedDeviceResult.status === 'fulfilled' ? trustedDeviceResult.value : null,
    })
    if (pmsRepair.required) {
      issues.push({
        id: `${hotel.hotelId}-pms-repair`, hotel, kind: 'PMS_REPAIR', source: 'PMS',
        title: 'PMS需要修复处理',
        detail: pmsRepair.reasons.map((reason) => PMS_REPAIR_REASON_LABEL[reason]).join('；'),
        observedAt: monitor?.cutoffAt ?? new Date().toISOString(),
      })
    }
  }
  if (otaResult.status === 'fulfilled') {
    for (const source of otaResult.value.filter((item) => item.enabled && item.lastRefreshStatus === 'FAILED')) {
      const login = /LOGIN|AUTH|SESSION|COOKIE|VERIFICATION|CAPTCHA|SLIDER|QR/i.test(source.lastErrorCode ?? '')
      issues.push({ id: `${hotel.hotelId}-ota-${source.sourceId}`, hotel, kind: login ? 'LOGIN' : 'COLLECTION', source: sourceLabel(source.platformCode), title: `${sourceLabel(source.platformCode)} · ${login ? '登录失效' : '采集失败'}`, detail: businessCodeLabel(source.lastErrorCode, '渠道最近一次刷新失败'), observedAt: source.lastRefreshAt ?? new Date().toISOString(), otaSourceId: source.sourceId, otaPlatformCode: source.platformCode })
    }
  }
  if (wecomResult.status === 'fulfilled' && ['REJECTED', 'AMBIGUOUS'].includes(wecomResult.value.lastDelivery?.deliveryStatus ?? '')) {
    issues.push({ id: `${hotel.hotelId}-broadcast-${wecomResult.value.lastDelivery?.deliveryId}`, hotel, kind: 'BROADCAST', source: '企业微信', title: '企业微信 · 播报失败', detail: businessCodeLabel(wecomResult.value.lastDelivery?.reasonCode, '最近一次播报未确认送达'), observedAt: wecomResult.value.lastDelivery?.attemptedAt ?? new Date().toISOString() })
  }
  return [...new Map(issues.map((item) => [item.id, item])).values()]
}

export function ExceptionCenterPage({
  hotels,
  onOpenStore,
  onRecords,
}: {
  onRecords?: (hotel: SimulationHotelView) => void
  hotels: SimulationHotelView[]
  onOpenStore: (
    hotel: SimulationHotelView,
    tab: StoreTab,
    options?: StoreOpenOptions,
  ) => void
}) {
  const [issues, setIssues] = useState<ConsoleIssue[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<'ALL' | IssueKind>('ALL')
  const [focusId, setFocusId] = useState('')
  const detailRef = useRef<HTMLElement>(null)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<ConsoleIssue | null>(null)
  const [processing, setProcessing] = useState(false)
  const [processingSeconds, setProcessingSeconds] = useState(0)
  const [notice, setNotice] = useState('')
  const [note, setNote] = useState('')

  const refresh = useCallback(async () => {
    setLoading(true); setError('')
    try { setIssues((await Promise.all(hotels.map(loadIssuesForHotel))).flat()) }
    catch (cause) { setError(businessErrorMessage(cause, '异常列表读取失败')) }
    finally { setLoading(false) }
  }, [hotels])
  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    if (!processing) return undefined
    const startedAt = Date.now()
    setProcessingSeconds(0)
    const timer = window.setInterval(() => {
      setProcessingSeconds(Math.floor((Date.now() - startedAt) / 1000))
    }, 1_000)
    return () => window.clearInterval(timer)
  }, [processing])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    return issues.filter((item) => (filter === 'ALL' || item.kind === filter)
      && (!query || `${item.hotel.hotelName} ${item.hotel.hotelCode} ${item.source} ${item.title} ${item.detail}`.toLowerCase().includes(query)))
  }, [filter, issues, search])

  const count = (kind: IssueKind) => issues.filter((item) => item.kind === kind).length
  const safeAction = async () => {
    if (!selected) return
    const issue = selected
    if (issue.zhuzheReport) {
      setSelected(null)
      onOpenStore(issue.hotel, 'overview')
      return
    }
    if (
      ['LOGIN', 'COLLECTION', 'PARTIAL'].includes(issue.kind)
      && issue.otaPlatformCode
    ) {
      setSelected(null)
      onOpenStore(issue.hotel, 'collection', {
        collectionSection: 'ota',
        otaAttentionPlatformCode: issue.otaPlatformCode,
        otaAttentionSourceId: issue.otaSourceId ?? null,
      })
      return
    }
    if (issue.kind === 'PMS_REPAIR' || issue.kind === 'LOGIN') {
      setSelected(null); onOpenStore(issue.hotel, 'repair'); return
    }
    if (issue.kind === 'BROADCAST') {
      setSelected(null); onOpenStore(issue.hotel, 'broadcast'); return
    }
    setProcessing(true); setError(''); setNotice('')
    try {
      const run = await withCollectionFeedbackTimeout(triggerLiveCollection({
        tenantId: issue.hotel.tenantId,
        hotelId: issue.hotel.hotelId,
      }))
      setNotice(collectionResultNotice(issue, run))
      setSelected(null); setNote(''); void refresh()
    } catch (cause) { setError(businessErrorMessage(cause, '重新采集失败')) }
    finally { setProcessing(false) }
  }

  const actionLabel = selected?.zhuzheReport
    ? '查看住哲采集'
    : selected?.otaPlatformCode
    && ['LOGIN', 'COLLECTION', 'PARTIAL'].includes(selected.kind)
    ? selected.kind === 'LOGIN'
      ? '直达渠道登录修复'
      : '直达异常数据源'
    : selected?.kind === 'PMS_REPAIR' || selected?.kind === 'LOGIN'
      ? '进入PMS修复'
      : selected?.kind === 'BROADCAST'
        ? '检查播报记录'
        : '安全重新采集'

  const focus = filtered.find(issue => issue.id === focusId) ?? filtered[0]
  const icon = (issue: ConsoleIssue) => <PlatformIcon name={issue.otaPlatformCode ?? (issue.kind === 'BROADCAST' ? 'BROADCAST' : 'PMS')} size={23}/>
  const label = (issue: ConsoleIssue) => ({ LOGIN: '需登录', PARTIAL: '待核验', PMS_REPAIR: '需修复', BROADCAST: '待检查', COLLECTION: '待处理' })[issue.kind]
  const properties = new Set(filtered.map(issue => issue.hotel.tenantId + ':' + issue.hotel.hotelId)).size
  const broadcast = focus?.kind === 'BROADCAST'
  const login = focus?.kind === 'LOGIN'
  return (
    <section className="console-page exception-page">
      {notice ? <div className="inline-message success" role="status">{notice}</div> : null}
      {error && !selected ? <div className="inline-message error" role="alert">{error}</div> : null}
      {loading ? <LoadingState label="正在检查各门店异常…" /> : null}
      <div className="cw-issues">
        <section className="cw-panel">
          <div className="cw-bar"><h2>未解决的问题</h2>
            <select aria-label="异常类型" value={filter} onChange={e => setFilter(e.target.value as 'ALL' | IssueKind)}>
              <option value="ALL">全部类型</option>
              {(Object.keys(KIND_LABEL) as IssueKind[]).map(code => <option key={code} value={code}>
                {KIND_LABEL[code]} ({count(code)})</option>)}
            </select>
          </div>
          <div className="cw-summary">涉及 <b>{properties}</b> 家门店，共 <b>{filtered.length}</b> 条异常</div>
          <div className="cw-bar">
            <label className="search-field"><Icon name="search" size={16}/>
              <input type="search" aria-label="搜索异常" placeholder="搜索门店、平台或错误原因" value={search} onChange={e => setSearch(e.target.value)}/>
            </label>
            <button className="quiet-button" disabled={loading || processing} type="button" onClick={() => void refresh()}>
              <Icon name="refresh" size={15}/>重新检查</button>
          </div>
          {!loading && !filtered.length && <EmptyState title={search || filter !== 'ALL' ? '没有符合条件的异常' : '当前没有待处理异常'}
            detail={search || filter !== 'ALL' ? '请调整搜索词或异常类型。' : '可重新检查采集、登录与播报状态。'}/>}
          {filtered.map(issue => {
            const tone: Tone = issue.kind === 'PMS_REPAIR' || issue.kind === 'BROADCAST' || issue.kind === 'LOGIN' ? 'error' : 'warning'
            return <button key={issue.id} className="cw-issue" aria-pressed={focus === issue} type="button" onClick={() => {
              setFocusId(issue.id)
              detailRef.current?.scrollIntoView({block:'nearest'})
            }}>
              {icon(issue)}
              <span><strong>{issue.hotel.hotelCode} · {issue.hotel.hotelName}</strong> <span className={'cw-tag ' + tone}>{label(issue)}</span>
                <small>{issue.source} · {KIND_LABEL[issue.kind]}</small></span>
              <time>{fmt(issue.observedAt)}</time><Icon name="chevron" size={15}/>
            </button>
          })}
        </section>
        {focus && <section className="cw-panel cw-resolution" ref={detailRef} aria-live="polite">
          <div>{icon(focus)}{focus.source}<span>{focus.hotel.hotelCode} · {focus.hotel.hotelName}</span></div>
          <h2>{focus.title}</h2>
          <p>{fmt(focus.observedAt)} · {focus.detail}</p>
          <details open><summary>处理步骤</summary>
            <ol>
              <li><strong>{login ? '检查登录状态' : broadcast ? '核对播报记录' : '查看异常来源'}</strong>
                <p>{login ? '如需验证，请由管理员在官方页面完成。' : broadcast ? '核对最近一次投递结果与数据完整性。' : '核对异常原因和最近一次数据更新时间。'}</p></li>
              <li><strong>核对门店</strong><p>确认当前账号对应 {focus.hotel.hotelCode} · {focus.hotel.hotelName}。</p></li>
              <li><strong>{broadcast ? '确认送达情况' : '检查采集结果'}</strong>
                <p>{broadcast ? '确认未送达后再补发，避免重复通知。' : '修复后重新检查，确认数据完整。'}</p></li>
            </ol>
          </details>
          <footer>
            <button className="primary-button" disabled={loading || processing} type="button"
              onClick={() => { setSelected(focus); setNote(''); setError('') }}>
              检查处理<Icon name="chevron" size={15}/></button>
            {onRecords && (focus.otaPlatformCode === 'CTRIP' || focus.otaPlatformCode === 'MEITUAN') &&
              <button className="text-link" type="button" onClick={() => onRecords(focus.hotel)}>查看采集记录</button>}
          </footer>
        </section>}
      </div>

      {selected ? <div className="drawer-backdrop" onMouseDown={() => setSelected(null)}><aside className="side-drawer wide" onMouseDown={(event) => event.stopPropagation()}><header><div><p className="section-kicker">异常详情</p><h2>{selected.title}</h2></div><button className="icon-button" onClick={() => setSelected(null)} type="button">×</button></header><div className="drawer-body"><div className="issue-detail-head"><span className="issue-icon error"><Icon name="alert" /></span><div><strong>{selected.hotel.hotelCode} · {selected.hotel.hotelName}</strong><small>{selected.source} · {fmt(selected.observedAt)}</small></div></div><dl className="review-list compact"><div><dt>异常类型</dt><dd>{KIND_LABEL[selected.kind]}</dd></div><div><dt>原因</dt><dd>{selected.detail}</dd></div><div><dt>当前状态</dt><dd><Status tone="error">待处理</Status></dd></div><div><dt>安全处理方式</dt><dd>{selected.zhuzheReport ? '打开门店概览查看住哲采集结果，管理员可以发起只读采集。' : selected.otaPlatformCode && ['LOGIN', 'COLLECTION', 'PARTIAL'].includes(selected.kind) ? selected.kind === 'LOGIN' ? '直接打开对应 OTA 异常来源，显示登录状态、失败原因和允许执行的修复动作。' : '直接打开对应 OTA 异常来源，显示具体失败原因，并提供该来源的刷新和配置处理入口。' : selected.kind === 'PMS_REPAIR' || selected.kind === 'LOGIN' ? selected.hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG' ? '进入PMS修复，粘贴并验证本门店最新 Cookie；无需安装门店软件。' : selected.hotel.pmsSystemCode === 'YILIAN_CLOUD' ? '系统会先用后台加密凭据自动重登；若厂家要求验证码或风控确认，再进入PMS修复按提示人工处理。' : '进入PMS修复，根据提示完成官网验证。' : selected.kind === 'BROADCAST' ? '检查最近投递和数据完整性，确认未送达后再补发。' : '触发一次安全重新采集，不执行批量登录。'}</dd></div></dl><label className="optional-note">处理说明（选填）<textarea placeholder="可填写本次处理说明；不填写也可以继续" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} /><small>{note.length}/500 · 当前接口暂不保存处理说明</small></label>{processing ? <div className="inline-message progress" role="status" aria-live="polite"><strong>采集请求已提交</strong><span>正在连接酒店系统并核对数据，已等待 {processingSeconds} 秒。罗盘采集通常需要 30–90 秒，请勿重复点击。</span></div> : null}{error ? <div className="inline-message error" role="alert">{error}</div> : null}</div><footer><button className="quiet-button" type="button" onClick={() => setSelected(null)}>{processing ? '关闭弹窗' : '取消'}</button><button className="primary-button danger-safe" disabled={processing} type="button" onClick={() => void safeAction()}>{processing ? `正在采集 ${processingSeconds} 秒` : actionLabel}</button></footer></aside></div> : null}
    </section>
  )
}
