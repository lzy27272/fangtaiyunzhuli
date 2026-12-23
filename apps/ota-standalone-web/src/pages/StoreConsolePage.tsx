import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  listSimulationHotels,
  loadBriefs,
  loadConfiguration,
  loadFliggyTraffic,
  loadIncidents,
  loadMonitor,
  loadOutboxPreview,
  loadOtaSources,
  loadOtaCloudBrowsers,
  loadRoomTypeConfiguration,
  loadWeComConfig,
  loadZhuzheShadowStatus,
  triggerLiveCollection,
  triggerZhuzheShadowCollection,
  type BriefView,
  type FliggyTrafficView,
  type HotelContext,
  type IncidentView,
  type MonitorView,
  type OutboxPreview,
  type OtaPlatformCode,
  type OtaSourceView,
  type OtaCloudBrowserView,
  type RoomTypeConfigurationView,
  type SimulationConfiguration,
  type SimulationHotelView,
  type WeComConfigView,
} from '../api/business'
import {
  EmptyState,
  Icon,
  LoadingState,
  PlatformIcon,
  Status,
  type PlatformIconName,
  type Tone,
} from '../components/ConsoleUi'
import {
  evaluatePmsRepair,
  PMS_REPAIR_REASON_LABEL,
  type PmsRepairReason,
} from '../domain/pmsRepair'
import { isZhuzhePilotStore, zhuzheReportStatus } from '../domain/zhuzhePilot'
import { hasGoldenSwanSnapshot } from '../domain/goldenSwan'
import { hasZhuzheCloudSnapshot } from '../domain/zhuzheCloud'
import { isHourlyForecastPilot } from '../api/hourlyForecast'
import {
  loadTrustedDeviceStatus,
  trustedDeviceRepairUrl,
  type TrustedDeviceStatus,
  waitForTrustedDeviceSnapshot,
} from '../api/trustedDevice'
import {
  businessCodeLabel,
  businessErrorMessage,
  businessReadFailureSummary,
  metricLabel,
  unitLabel,
} from '../ui/businessDisplay'
import { HistoryPage } from './HistoryPage'
import { HotSellingRoomConfigPanel } from './HotSellingRoomConfigPanel'
import { MappingTargetPage } from './MappingTargetPage'
import { MeituanCloudPilotSummary } from './MeituanCloudPilotSummary'
import { CtripCloudDataSummary } from './OtaCloudBrowserPanel'
import { isCtripCloudStore, ctripCloudState } from '../domain/ctripCloud'
import { boundCloudViews, preferBoundCloudStatuses, retainCloudViewsOnReadError } from '../domain/cloudOperatingData'
import { GoldenSwanOrdersPanel } from './GoldenSwanOrdersPanel'
import { GoldenSwanForecastPanel } from './GoldenSwanForecastPanel'
import { OtaOperatingDataPanel } from './OtaOperatingDataPanel'
import { CloudOperatingDataPanel } from './CloudOperatingDataPanel'
import { FliggyTrafficPanel } from './FliggyTrafficPanel'
import {
  groupOtaOperatingSources,
  latestSuccessfulCollectionAt,
  otaOperatingDataState,
} from './otaOperatingData'
import {
  ReportSourceConfigPage,
  type CollectionSection,
} from './ReportSourceConfigPage'
import { OtaSourceConfigPanel } from './OtaSourceConfigPanel'
import { StoreRepairPanel } from './StoreRepairPanel'
import { ZhuzheShadowStatusPanel } from './ZhuzheShadowStatusPanel'
import { StoreDeletionButton } from './StoreDeletionButton'
import { StoreSettingsButton } from './StoreSettingsButton'
import { StoreForecastOverview } from './StoreForecastOverview'
import { classify, readDirectory, StoreDirectory, type DirectoryReport } from './StoreDirectory'
import { hasPeerMonitor, PeerEntryButton } from './MeituanPeerEntry'
const MeituanPeerPanel = lazy(() => import('./MeituanPeerPanel'))
const OccupancyReviewPanel = lazy(() => import('./OccupancyReviewPanel').then((module) => ({ default: module.OccupancyReviewPanel })))
const StoreForecastPanel = lazy(() => import('./StoreForecastPanel').then((module) => ({ default: module.StoreForecastPanel })))
const HourlyForecastPanel = lazy(() => import('./HourlyForecastPanel').then((module) => ({ default: module.HourlyForecastPanel })))

export interface HotelSummary {
  hotel: SimulationHotelView
  monitor: MonitorView | null
  otaSources: OtaSourceView[]
  ctripCloud?: OtaCloudBrowserView | null
  cloudViews?: OtaCloudBrowserView[]
  cloudReadError?: boolean
  wecom: WeComConfigView | null
  briefs: BriefView[]
  incidents: IncidentView[]
  trustedDeviceStatus: TrustedDeviceStatus | null
  unavailable: boolean
}

type StoreTab = 'overview' | 'repair' | 'collection' | 'operations' | 'broadcast' | 'occupancy' | 'store-forecast' | 'hourly-forecast' | 'meituan-peers'

export interface StoreOpenOptions {
  collectionSection?: CollectionSection
  otaAttentionSourceId?: string | null
  otaAttentionPlatformCode?: OtaPlatformCode | null
}

const PMS_LABELS = {
  MEITUAN_BIEYANGHONG: '美团别样红 PMS',
  LUOPAN_CLOUD: '罗盘 PMS',
  YILIAN_CLOUD: '驿联云 PMS',
  OTHER: '其他 PMS',
} as const

const pmsDisplayName = (hotel: SimulationHotelView) =>
  hotel.pmsSystemCode === 'OTHER'
    ? hotel.pmsSystemName
    : PMS_LABELS[hotel.pmsSystemCode] || hotel.pmsSystemName || '待核对'

const formatTime = (value?: string | null) => {
  if (!value) return '尚未上报'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('zh-CN', {
        month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      }).format(date)
}

const sourceDisplayName = (platform: string) => ({
  CTRIP: '携程', MEITUAN: '美团 OTA', FLIGGY: '飞猪', DOUYIN: '抖音',
  QUNAR: '去哪儿', TONGCHENG: '同程', OTHER: '其他渠道',
}[platform] ?? platform)

const configuredOtaSources = (sources: OtaSourceView[]) =>
  groupOtaOperatingSources(sources).flatMap((group) => {
    const representative = group.sources.find((source) =>
      otaOperatingDataState(source).state === (group.state.tone === 'error' ? 'FAILED' : group.state.state))
      ?? group.sources.find((source) => source.enabled && otaOperatingDataState(source).state !== 'READY')
      ?? group.sources[0]
    return representative ? [{ ...representative, platformState: group.state }] : []
  })

const storeMonogram = (hotelName: string) => hotelName.trim().match(/[\u3400-\u9fffA-Za-z0-9]/)?.[0] ?? '店'

const platformStatuses = (sources: OtaSourceView[], views: OtaCloudBrowserView[] = [], readError = false) => {
  const legacy = configuredOtaSources(sources).map(source => ({
    platformCode: source.platformCode, sourceId: source.sourceId as string | null,
    state: (source.platformState ?? otaOperatingDataState(source)) as { tone: Tone; label: string },
    lastRefreshAt: source.lastRefreshAt as string | null,
  }))
  return !views.length && !readError ? legacy : preferBoundCloudStatuses(legacy, views, readError)
}

const retainLatestFliggySample = (current: FliggyTrafficView | null, incoming: FliggyTrafficView | null) => {
  if (incoming?.state === 'VERIFIED' && current?.state === 'VERIFIED'
    && incoming.binding.nativeHotelId === current.binding.nativeHotelId
    && current.snapshot && (!incoming.snapshot
      || Date.parse(current.snapshot.importedAt) > Date.parse(incoming.snapshot.importedAt))) {
    return { ...incoming, snapshot: current.snapshot }
  }
  return incoming
}

const cloudStatusUnavailable = (views: OtaCloudBrowserView[] = []) =>
  views.some(view => view.status === 'UNAVAILABLE')

const hasFormalOtherPmsSnapshot = (summary: HotelSummary) =>
  hasGoldenSwanSnapshot(summary.hotel, summary.monitor) || hasZhuzheCloudSnapshot(summary.hotel, summary.monitor)

function pmsRepairState(summary: HotelSummary) {
  if (summary.hotel.pmsSystemCode === 'OTHER' && !hasFormalOtherPmsSnapshot(summary)) {
    return { required: false, reasons: [] as PmsRepairReason[] }
  }
  const evaluated = evaluatePmsRepair({
    monitor: summary.monitor,
    trustedDeviceStatus: summary.trustedDeviceStatus,
  })
  const incidentRequired = summary.incidents.some((item) =>
    item.type === 'PMS_REPAIR_REQUIRED' && !/CLOSED|RESOLVED/i.test(item.status))
  const incidentReasons = summary.incidents
    .filter((item) => item.type === 'PMS_REPAIR_REQUIRED' && !/CLOSED|RESOLVED/i.test(item.status))
    .flatMap((item) => (item.directionCode ?? '').split(','))
    .filter((reason): reason is PmsRepairReason => reason in PMS_REPAIR_REASON_LABEL)
  return {
    required: summary.unavailable || evaluated.required || incidentRequired,
    reasons: [...new Set([...evaluated.reasons, ...incidentReasons])],
  }
}

function pmsState(summary: HotelSummary): { tone: Tone; label: string } {
  if (isZhuzhePilotStore(summary.hotel)) {
    return zhuzheReportStatus(summary.monitor?.pmsReadOnlyHealth)
  }
  if (summary.hotel.pmsSystemCode === 'OTHER' && !hasFormalOtherPmsSnapshot(summary)) {
    return { tone: 'warning', label: '待接入' }
  }
  if (hasFormalOtherPmsSnapshot(summary)
    && summary.monitor?.completeness === 'PARTIAL'
    && !pmsRepairState(summary).reasons.includes('PMS_DATA_STALE')) {
    return { tone: 'warning', label: '部分数据可用' }
  }
  if (hasFormalOtherPmsSnapshot(summary)
    && summary.monitor?.completeness === 'COMPLETE'
    && summary.monitor.businessDateBasis !== 'PMS_CONFIRMED') {
    return { tone: 'warning', label: '营业日待核验' }
  }
  if (pmsRepairState(summary).required) {
    return { tone: 'error', label: '需要修复处理' }
  }
  if (summary.hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG') {
    if (!summary.hotel.collectionEnabled) return { tone: 'muted', label: '采集已暂停' }
    if (!summary.monitor?.collectionRunId) return { tone: 'warning', label: '待首次采集' }
    const reports = summary.monitor.bieyanghongReports
    if (reports && reports.successfulSourceCount < reports.sourceCount) {
      return { tone: 'warning', label: '已采集 ' + reports.successfulSourceCount + '/' + reports.sourceCount }
    }
    if (summary.monitor.completeness !== 'COMPLETE') return { tone: 'warning', label: '数据未齐' }
  }
  return { tone: 'ok', label: '正常' }
}

function broadcastDiagnosis(summary: HotelSummary): { tone: Tone; label: string; tab: StoreTab } {
  const zhuzheBroadcast = isZhuzhePilotStore(summary.hotel)
  const failedIncident = summary.incidents.some((item) =>
    /BROADCAST|DELIVERY|WECOM|MESSAGE/i.test(item.type) && !/CLOSED|RESOLVED/i.test(item.status))
  const latestBrief = [...summary.briefs]
    .filter((brief) => !zhuzheBroadcast || brief.templateCode !== 'FUTURE_14D')
    .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt))[0]
  const deliveryStatus = zhuzheBroadcast ? latestBrief?.deliveryStatus : summary.wecom?.lastDelivery?.deliveryStatus
  const failedDelivery = ['REJECTED', 'AMBIGUOUS'].includes(deliveryStatus ?? '')
  const briefReady = latestBrief?.completenessCode === 'COMPLETE'
    && (!zhuzheBroadcast || !latestBrief.simulationMode)
  const monitorReady = zhuzheBroadcast ? briefReady : summary.monitor?.completeness === 'COMPLETE'
    && Boolean(summary.monitor.collectionRunId)

  if (summary.wecom && !summary.wecom.enabled) {
    return {
      tone: 'warning',
      label: summary.wecom.webhookConfigured ? '已暂停' : '未配置',
      tab: 'broadcast',
    }
  }
  if (zhuzheBroadcast && summary.wecom?.enabled && !briefReady) {
    return { tone: 'warning', label: '住哲数据待更新', tab: 'broadcast' }
  }

  if ((failedIncident || failedDelivery) && !monitorReady) {
    return { tone: 'warning', label: '上游数据待处理', tab: 'collection' }
  }
  if ((failedIncident || failedDelivery) && !briefReady) {
    return { tone: 'error', label: '简报待处理', tab: 'broadcast' }
  }
  if (failedIncident || failedDelivery) {
    return { tone: 'error', label: '播报异常', tab: 'broadcast' }
  }
  if (deliveryStatus === 'DELIVERED') {
    return { tone: 'ok', label: '正常', tab: 'broadcast' }
  }
  return { tone: 'warning', label: '待验证', tab: 'broadcast' }
}

const broadcastState = (summary: HotelSummary) => broadcastDiagnosis(summary)

function directTarget(summary: HotelSummary): {
  tab: StoreTab
  label: string
  options?: StoreOpenOptions
} | null {
  const zhuzhePilot = isZhuzhePilotStore(summary.hotel)
  if (zhuzhePilot) {
    const state = summary.monitor?.pmsReadOnlyHealth?.state
    if (state === 'FAILED' || state === 'STALE') {
      return { tab: 'overview', label: '检查住哲采集' }
    }
  } else if (summary.hotel.pmsSystemCode === 'OTHER' && !hasFormalOtherPmsSnapshot(summary)) {
    return {
      tab: 'collection',
      label: '完善PMS接入',
      options: { collectionSection: 'pms' },
    }
  }
  const pms = pmsState(summary)
  if (!zhuzhePilot && pms.tone === 'error') {
    return { tab: 'repair', label: 'PMS需要修复处理' }
  }
  if (summary.cloudReadError || cloudStatusUnavailable(summary.cloudViews)) {
    return { tab: 'collection', label: '检查云端采集状态', options: { collectionSection: 'ota' } }
  }
  const attentionOta = platformStatuses(summary.otaSources, summary.cloudViews, summary.cloudReadError)
    .find(source => source.state.tone === 'error' || source.state.tone === 'warning')
  if (attentionOta) {
    return {
      tab: 'collection',
      label: `检查${sourceDisplayName(attentionOta.platformCode)}`,
      options: {
        collectionSection: 'ota',
        otaAttentionSourceId: attentionOta.sourceId,
        otaAttentionPlatformCode: attentionOta.platformCode,
      },
    }
  }
  const broadcast = broadcastDiagnosis(summary)
  if (broadcast.label === '住哲数据待更新') {
    return { tab: 'overview', label: '检查住哲采集' }
  }
  if (broadcast.label === '上游数据待处理') {
    return {
      tab: 'collection',
      label: '检查采集数据',
      options: { collectionSection: 'pms' },
    }
  }
  if (broadcast.tone === 'error') {
    return { tab: broadcast.tab, label: '检查播报' }
  }
  if (broadcast.label === '已暂停') {
    return { tab: 'broadcast', label: '开启门店播报' }
  }
  if (broadcast.label === '未配置') {
    return { tab: 'broadcast', label: '配置门店播报' }
  }
  return null
}

async function loadHotelSummary(hotel: SimulationHotelView, signal: AbortSignal): Promise<HotelSummary> {
  const context = { tenantId: hotel.tenantId, hotelId: hotel.hotelId }
  const [monitor, otaSources, wecom, briefs, incidents, trustedDeviceStatus, clouds] = await Promise.allSettled([
    loadMonitor(context), loadOtaSources(context), loadWeComConfig(context), loadBriefs(context),
    loadIncidents(context),
    loadTrustedDeviceStatus(context),
    loadOtaCloudBrowsers(context, signal),
  ])
  return {
    hotel,
    monitor: monitor.status === 'fulfilled' ? monitor.value : null,
    otaSources: otaSources.status === 'fulfilled' ? otaSources.value : [],
    ctripCloud: clouds.status === 'fulfilled' ? clouds.value.find(view => view.platformCode === 'CTRIP') ?? null : null,
    cloudViews: clouds.status === 'fulfilled' ? clouds.value : [],
    cloudReadError: clouds.status === 'rejected',
    wecom: wecom.status === 'fulfilled' ? wecom.value : null,
    briefs: briefs.status === 'fulfilled' ? briefs.value : [],
    incidents: incidents.status === 'fulfilled' ? incidents.value : [],
    trustedDeviceStatus: trustedDeviceStatus.status === 'fulfilled' ? trustedDeviceStatus.value : null,
    unavailable: [monitor, otaSources, wecom, briefs, incidents, trustedDeviceStatus].every((item) => item.status === 'rejected'),
  }
}

// Each hotel fans out to several platform status checks on the same cloud worker.
async function loadOverviewRows(hotels: SimulationHotelView[], signal: AbortSignal) {
  const rows = new Array<HotelSummary>(hotels.length)
  let next = 0
  await Promise.all(Array.from({length: Math.min(2, hotels.length)}, async () => {
    while (!signal.aborted && next < hotels.length) {
      const index = next++
      rows[index] = await loadHotelSummary(hotels[index], signal)
    }
  }))
  if (signal.aborted) return []
  // Retry transient Meituan failures after the initial burst. Never reuse an old flag.
  for (const row of rows) {
    if (signal.aborted) return []
    if (!row.hotel.collectionEnabled || !row.cloudViews?.some(v => v.platformCode === 'MEITUAN' && v.status === 'UNAVAILABLE')) continue
    const retry = await loadOtaCloudBrowsers(row.hotel, signal).catch(() => null)
    if (retry) {
      row.cloudViews = retry
      row.ctripCloud = retry.find(v => v.platformCode === 'CTRIP') ?? null
    }
  }
  return rows
}

export function StoreOverviewPage({
  hotels,
  loadingDirectory,
  directoryError,
  canCreate,
  onCreate,
  onOpen,
  onOpenException,
  onCompetition,
  onGroup,
  onRefreshDirectory,
}: {
  hotels: SimulationHotelView[]
  loadingDirectory: boolean
  directoryError: string
  canCreate: boolean
  onCreate: () => void
  onOpen: (
    hotel: SimulationHotelView,
    tab?: StoreTab,
    options?: StoreOpenOptions,
  ) => void
  onOpenException: () => void
  onCompetition?: () => void
  onGroup?: () => void
  onRefreshDirectory: () => void
}) {
  const [summaries, setSummaries] = useState<HotelSummary[]>([])
  const [loading, setLoading] = useState(false)
  const [report,setReport] = useState<DirectoryReport>()
  const [reportError,setReportError] = useState(false)
  const [forecasts,setForecasts] = useState(false)

  const refresh = useCallback(async (signal: AbortSignal) => {
    setReport(undefined)
    setReportError(false)
    if (!hotels.length) {
      setSummaries([])
      setLoading(false)
      return
    }
    setLoading(true)
    // The aggregate endpoint can read several cloud channels. Wait for its
    // response before starting the bounded per-store status queue.
    const current = await readDirectory(hotels,signal).catch(()=>undefined)
    if (signal.aborted) return
    setReport(current)
    setReportError(!current)
    const rows = await loadOverviewRows(hotels, signal)
    if (signal.aborted) return
    setSummaries(previous => rows.map(row => {
      const older = previous.find(item => item.hotel.tenantId === row.hotel.tenantId
        && item.hotel.hotelId === row.hotel.hotelId)
      return older && (row.cloudReadError || cloudStatusUnavailable(row.cloudViews)) ? {
        ...row, cloudViews: retainCloudViewsOnReadError(older.cloudViews ?? [], row.cloudViews ?? [], true),
      } : row
    }))
    setLoading(false)
  }, [hotels])

  useEffect(() => {
    if (loadingDirectory || directoryError) return
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [refresh, loadingDirectory, directoryError])

  const monitored = summaries.filter(s => !s.cloudReadError && hasPeerMonitor(s.cloudViews) &&
    hotels.some(h => h.tenantId === s.hotel.tenantId && h.hotelId === s.hotel.hotelId && h.lifecycleStatus !== 'DELETED'))
  const visible = hotels.filter(h=>h.lifecycleStatus!=='DELETED')
  return (
    <section className="console-page store-overview-page">
      <div className="dir-title">
        <h1>门店总览 <small>{visible.length} 家门店</small></h1>
        <div className="dir-tools-main">
          {report && <small>{new Date(report.now).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Shanghai'})} 刷新</small>}
          <button className="quiet-button" type="button" disabled={loadingDirectory} onClick={onRefreshDirectory} aria-label="刷新门店经营和采集状态"><Icon name="refresh" size={16}/></button>
          {onCompetition && visible.length>0 && <button className="quiet-button" type="button" onClick={onCompetition}><Icon name="chart" size={16}/>竞争圈分析</button>}
          {!onCompetition && monitored.length === 1 && <PeerEntryButton hotel={monitored[0].hotel} onOpen={onOpen} />}
          {!onCompetition && monitored.length > 1 && <select className="quiet-button" aria-label="美团竞对" value=""
            onChange={event => {
              const match = monitored.find(s => s.hotel.hotelId === event.target.value)
              if (match) onOpen(match.hotel, 'meituan-peers')
            }}>
            <option disabled value="">美团竞对</option>
            {monitored.map(s => <option key={s.hotel.hotelId} value={s.hotel.hotelId}>{s.hotel.hotelCode} · {s.hotel.hotelName}</option>)}
          </select>}
          {canCreate && <button className="primary-button" type="button" onClick={onCreate} aria-label="新增门店"><Icon name="plus"/><span>新增门店</span></button>}
        </div>
      </div>
      {directoryError ? <div className="inline-message error" role="alert">{directoryError}</div>
        : loadingDirectory ? <LoadingState label="正在读取授权门店…" />
        : !visible.length ? <EmptyState title="暂无可见门店" detail="请联系管理员核对门店和账号授权。"/>
        : <>
          {reportError && <div role="alert" className="inline-message error">经营数据暂不可用，请刷新重试。仍可查看门店及渠道状态。</div>}
          <div className="store-list">
            <StoreDirectory report={report} checking={loading || !summaries.length} onOpen={onOpen} onGroup={onGroup}
              onException={onOpenException} rows={visible.map(hotel=>{
                const system = pmsDisplayName(hotel)
                const summary = summaries.find(s=>s.hotel.hotelId===hotel.hotelId && s.hotel.tenantId===hotel.tenantId)
                if (!summary || loading) return {hotel,system}
                const zhuzhePilot = isZhuzhePilotStore(summary.hotel)
                const pms = pmsState(summary)
                const broadcast = broadcastState(summary)
                const otaSources = platformStatuses(summary.otaSources, summary.cloudViews, summary.cloudReadError)
                const health = classify(summary,pms,broadcast,otaSources)
                const direct = directTarget(summary)
                const openIncidents = summary.incidents.filter(item=>!/CLOSED|RESOLVED/i.test(item.status)).length
                return { hotel,system,health,
                  action: direct && !['PAUSED','UNKNOWN'].includes(health.state)
                    ? <button type="button" className="dir-action" title={direct.label} aria-label={hotel.hotelCode+' 一键直达'+direct.label}
                        onClick={()=>onOpen(summary.hotel, direct?.tab, direct?.options)}>{health.state==='SETUP'?'配置':'处理'} <Icon name="chevron" size={14}/></button>
                    : undefined,
                  detail: <>
                    <div className="dir-hotel-note">
                      <span className="store-avatar">{storeMonogram(hotel.hotelName)}</span>
                      {system} · {businessCodeLabel(hotel.lifecycleStatus,'状态待确认')} · 最近检查 {formatTime(zhuzhePilot?summary.monitor?.pmsReadOnlyHealth?.observedAt:summary.monitor?.cutoffAt)}
                      {openIncidents>0 && <button type="button" className="text-link" onClick={onOpenException}>{openIncidents} 条事件待处理</button>}
                      <button type="button" className="text-link" onClick={()=>onOpen(hotel,'store-forecast')}>预测依据</button>
                      {direct && <button type="button" className="text-link" onClick={()=>onOpen(summary.hotel,direct.tab,direct.options)}>{direct.label}</button>}
                    </div>
                    <div className="source-statuses">
                      {monitored.includes(summary) && <PeerEntryButton hotel={summary.hotel} onOpen={onOpen} compact />}
                      <button aria-label={`打开 PMS 页面，当前${pms.label}`} className="channel-status-link" onClick={() => {
                        if (zhuzhePilot) onOpen(summary.hotel, 'overview')
                        else onOpen(summary.hotel, pmsRepairState(summary).required ? 'repair' : 'collection', { collectionSection: 'pms' })
                      }} type="button"><PlatformIcon name="PMS" /><Status tone={pms.tone}>PMS · {pms.label}</Status></button>
                      {otaSources.map((source) => {
                        const state = source.state
                        return <button aria-label={`打开${sourceDisplayName(source.platformCode)}配置，当前${state.label}`} className="channel-status-link" key={source.platformCode} onClick={() => onOpen(summary.hotel, 'collection', { collectionSection: 'ota', otaAttentionSourceId: source.sourceId, otaAttentionPlatformCode: source.platformCode })} type="button"><PlatformIcon name={source.platformCode as PlatformIconName} /><Status tone={state.tone}>{sourceDisplayName(source.platformCode)} · {state.label}</Status></button>
                      })}
                      {summary.cloudReadError || cloudStatusUnavailable(summary.cloudViews)
                        ? <span role="status"><Status tone="warning">云端采集 · 状态读取失败</Status></span> : null}
                      <button aria-label={`打开${broadcast.tab === 'collection' ? '采集配置' : '播报设置'}，当前${broadcast.label}`} className="channel-status-link" onClick={() => onOpen(summary.hotel, broadcast.tab)} type="button"><PlatformIcon name="BROADCAST" /><Status tone={broadcast.tone}>播报 · {broadcast.label}</Status></button>
                    </div>
                  </>,
                }
              })}/>
          </div>
          <details className="dir-more" onToggle={e=>setForecasts(e.currentTarget.open)}>
            <summary>渠道采样与出租率试验</summary>
            {forecasts && <StoreForecastOverview hotels={visible} onOpen={hotel=>onOpen(hotel,'store-forecast')}/>}
          </details>
        </>}
    </section>
  )
}

interface DetailData {
  configuration: SimulationConfiguration | null
  monitor: MonitorView | null
  otaSources: OtaSourceView[]
  fliggyTraffic: FliggyTrafficView | null
  fliggyReadError: boolean
  ctripCloud: OtaCloudBrowserView | null
  cloudViews: OtaCloudBrowserView[]
  cloudReadError: boolean
  wecom: WeComConfigView | null
  briefs: BriefView[]
  incidents: IncidentView[]
  roomTypes: RoomTypeConfigurationView | null
  trustedDeviceStatus: TrustedDeviceStatus | null
  outbox: OutboxPreview[]
}

const emptyDetail: DetailData = {
  configuration: null, monitor: null, otaSources: [], ctripCloud: null,
  cloudViews: [], cloudReadError: false, wecom: null,
  fliggyTraffic: null, fliggyReadError: false,
  briefs: [], incidents: [], roomTypes: null, trustedDeviceStatus: null,
  outbox: [],
}

export function StoreDetailPage({
  onNavigate,
  onBroadcastChange,
  onAccounts,
  hotel,
  initialTab = 'overview',
  initialCollectionSection = 'overview',
  initialOtaAttentionSourceId = null,
  initialOtaAttentionPlatformCode = null,
  canConfigure,
  canRevenueConfigure,
  canDelete = false,
  onBack,
  onOpenExceptions,
  onOpenPeoplePermissions,
  onHotelChanged,
  onHotelDeleted,
}: {
  hotel: SimulationHotelView
  onNavigate?: (hotel:SimulationHotelView,tab:StoreTab)=>void
  onAccounts?: ()=>void
  onBroadcastChange?: (active:boolean)=>void
  initialTab?: StoreTab
  initialCollectionSection?: CollectionSection
  initialOtaAttentionSourceId?: string | null
  initialOtaAttentionPlatformCode?: OtaPlatformCode | null
  canConfigure: boolean
  canRevenueConfigure: boolean
  canDelete?: boolean
  onBack: () => void
  onOpenExceptions: () => void
  onOpenPeoplePermissions: () => void
  onHotelChanged: (hotel: SimulationHotelView) => void
  onHotelDeleted?: (hotel: SimulationHotelView) => void
}) {
  const context = useMemo<HotelContext>(() => ({ tenantId: hotel.tenantId, hotelId: hotel.hotelId }), [hotel])
  const hourlyForecastPilot = isHourlyForecastPilot(context)
  const authorizedInitialTab = initialTab === 'hourly-forecast' && !hourlyForecastPilot
    ? 'overview'
    : initialTab === 'collection' && !canConfigure && initialCollectionSection !== 'ota'
      ? 'repair'
      : initialTab
  const [tab, setTab] = useState<StoreTab>(authorizedInitialTab)
  useEffect(()=>onBroadcastChange?.(tab==='broadcast'),[onBroadcastChange,tab])
  useEffect(() => {
    if (tab !== 'meituan-peers') return
    const link = new URL(window.location.href)
    link.searchParams.set('meituanPeers', hotel.hotelCode)
    window.history.replaceState(window.history.state, '', link)
    return () => {
      const current = new URL(window.location.href)
      if (current.searchParams.get('meituanPeers') !== hotel.hotelCode) return
      current.searchParams.delete('meituanPeers')
      window.history.replaceState(window.history.state, '', current)
    }
  }, [tab, hotel.hotelCode])
  const [collectionSection, setCollectionSection] =
    useState<CollectionSection>(initialCollectionSection)
  const [otaAttentionSourceId, setOtaAttentionSourceId] =
    useState<string | null>(initialOtaAttentionSourceId)
  const [otaAttentionPlatformCode, setOtaAttentionPlatformCode] =
    useState<OtaPlatformCode | null>(initialOtaAttentionPlatformCode)
  const [collectionNavigationSequence, setCollectionNavigationSequence] =
    useState(0)
  const [data, setData] = useState<DetailData>(emptyDetail)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [dataUnavailable, setDataUnavailable] = useState(false)
  const [collecting, setCollecting] = useState(false)
  const [notice, setNotice] = useState('')
  const [shadowProgress, setShadowProgress] = useState('')
  const [shadowPanelVersion, setShadowPanelVersion] = useState(0)
  const [forecastRevision, setForecastRevision] = useState(0)
  const [peerRevision, setPeerRevision] = useState(0)
  const collectingRef = useRef(false)
  const collectionAbortRef = useRef<AbortController | null>(null)
  const refreshSequenceRef = useRef(0)
  const contextKey = `${context.tenantId}\u0000${context.hotelId}`
  const zhuzhePilot = isZhuzhePilotStore(hotel)
  const fliggyEnabled = hotel.collectionEnabled === true

  const refresh = useCallback(async () => {
    const sequence = ++refreshSequenceRef.current
    setError('')
    const results = await Promise.allSettled([
      canConfigure ? loadConfiguration(context) : Promise.resolve(null),
      loadMonitor(context), loadOtaSources(context),
      loadWeComConfig(context), loadBriefs(context), loadIncidents(context),
      loadRoomTypeConfiguration(context),
      loadTrustedDeviceStatus(context),
      loadOutboxPreview(context),
      loadOtaCloudBrowsers(context),
      fliggyEnabled ? loadFliggyTraffic(context) : Promise.resolve(null),
    ])
    if (sequence !== refreshSequenceRef.current) return
    setData((current) => ({
      configuration: results[0].status === 'fulfilled' ? results[0].value : current.configuration,
      monitor: results[1].status === 'fulfilled' ? results[1].value : current.monitor,
      otaSources: results[2].status === 'fulfilled' ? results[2].value : current.otaSources,
      wecom: results[3].status === 'fulfilled' ? results[3].value : current.wecom,
      briefs: results[4].status === 'fulfilled' ? results[4].value : current.briefs,
      incidents: results[5].status === 'fulfilled' ? results[5].value : current.incidents,
      roomTypes: results[6].status === 'fulfilled' ? results[6].value : current.roomTypes,
      trustedDeviceStatus: results[7].status === 'fulfilled' ? results[7].value : current.trustedDeviceStatus,
      outbox: results[8].status === 'fulfilled' ? results[8].value : current.outbox,
      ctripCloud: results[9].status === 'fulfilled' ? results[9].value.find(view => view.platformCode === 'CTRIP') ?? null : null,
      cloudViews: results[9].status === 'fulfilled'
        ? retainCloudViewsOnReadError(current.cloudViews, results[9].value,
          results[9].value.some(view => view.status === 'UNAVAILABLE')) : current.cloudViews,
      cloudReadError: results[9].status === 'rejected',
      fliggyTraffic: results[10].status === 'fulfilled'
        ? retainLatestFliggySample(current.fliggyTraffic, results[10].value) : current.fliggyTraffic,
      fliggyReadError: results[10].status === 'rejected',
    }))
    // Only count requests actually made for this store and role.
    const actualResults = results.slice(0, fliggyEnabled ? results.length : -1)
    const requestedResults = canConfigure ? actualResults : actualResults.slice(1)
    const failures = requestedResults.flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : [])
    const unavailable = failures.length === requestedResults.length
    setDataUnavailable(unavailable)
    if (failures.length) {
      const reason = businessReadFailureSummary(
        failures,
        '请检查网络后重试；若持续出现，请联系管理员查看服务状态',
      )
      setError(
        unavailable
          ? `门店数据无法读取：${reason}。`
          : `部分门店数据读取失败（${failures.length}/${requestedResults.length}）：${reason}。`,
      )
    }
    setLoading(false)
  }, [canConfigure, context, fliggyEnabled, hotel])

  useEffect(() => {
    setTab(authorizedInitialTab)
    setCollectionSection(initialCollectionSection)
    setOtaAttentionSourceId(initialOtaAttentionSourceId)
    setOtaAttentionPlatformCode(initialOtaAttentionPlatformCode)
  }, [
    authorizedInitialTab,
    initialCollectionSection,
    initialOtaAttentionPlatformCode,
    initialOtaAttentionSourceId,
  ])
  useEffect(() => {
    collectionAbortRef.current?.abort()
    collectionAbortRef.current = null
    collectingRef.current = false
    refreshSequenceRef.current += 1
    setCollecting(false)
    setNotice('')
    setShadowProgress('')
    setError('')
    setLoading(true)
    setData(emptyDetail)
    setDataUnavailable(false)
    return () => {
      refreshSequenceRef.current += 1
      collectionAbortRef.current?.abort()
      collectionAbortRef.current = null
      collectingRef.current = false
    }
  }, [contextKey])
  useEffect(() => { void refresh() }, [refresh])

  const collect = async () => {
    if (collectingRef.current) return
    collectingRef.current = true
    setCollecting(true); setNotice(''); setError(''); setShadowProgress('')
    const controller = new AbortController()
    collectionAbortRef.current?.abort()
    collectionAbortRef.current = controller
    const isCurrentOperation = () => (
      collectionAbortRef.current === controller && !controller.signal.aborted
    )
    try {
      if (zhuzhePilot) {
        if (!canConfigure) throw new Error('016 住哲采集需要门店配置权限。')
        setShadowProgress('正在提交 016 住哲采集任务…')
        const started = await triggerZhuzheShadowCollection(context, {
          signal: controller.signal,
        })
        if (!isCurrentOperation()) return
        if (!started.request?.id) throw new Error('采集任务未返回编号，请刷新状态后重试。')
        const deadline = Date.now() + 9 * 60_000
        while (Date.now() < deadline) {
          const status = await loadZhuzheShadowStatus(context, {
            signal: controller.signal,
          })
          if (!isCurrentOperation()) return
          const request = status.request
          if (request?.id === started.request.id) {
            if (request.state === 'SUCCEEDED' || request.state === 'PARTIAL'
              || request.state === 'FAILED') {
              setShadowPanelVersion((current) => current + 1)
              setShadowProgress('')
              if ((request.state === 'SUCCEEDED' || request.state === 'PARTIAL')
                && (status.state !== 'SHADOW_ONLY'
                  || status.tenantId !== context.tenantId
                  || status.hotelId !== context.hotelId)) {
                throw new Error('任务已结束，结果未通过当前门店核验。请刷新状态并联系管理员检查。')
              }
              const liveUpdated = status.liveKpi && !status.liveKpi.stale
                && Date.parse(status.liveKpi.observedAt) >= Date.parse(request.requestedAt)
              await refresh()
              if (!isCurrentOperation()) return
              if (request.state === 'SUCCEEDED') {
                if (liveUpdated) setNotice('住哲 PMS 采集已完成，实时经营数据已更新。')
                else setError('本次采集结束，实时经营数据尚未更新。')
              } else {
                setError(request.state === 'PARTIAL'
                  ? liveUpdated
                    ? '实时经营数据已更新，其他项目部分失败。请查看下方采集明细。'
                    : '部分项目已更新，实时经营数据尚未更新。请查看下方采集明细。'
                  : '住哲 PMS 采集失败，请查看下方采集明细。')
              }
              return
            }
            setShadowProgress(request.state === 'RUNNING'
              ? '正在读取 016 住哲当期实时经营、房态、订单和历史日报。完成后自动刷新。'
              : '016 住哲采集任务已排队，等待开始。')
          }
          await new Promise<void>((resolve) => window.setTimeout(resolve, 8_000))
          if (!isCurrentOperation()) return
        }
        setShadowPanelVersion((current) => current + 1)
        throw new Error('016 住哲采集已等待 9 分钟，请查看下方任务状态。')
      }
      const trusted = data.trustedDeviceStatus
      if (!trusted) {
        throw new Error('采集方式尚未加载，请刷新状态后重试。')
      }
      if (trusted.eligible) {
        if (trusted.mode !== 'STORE_TRUSTED_DEVICE') {
          throw new Error('可信设备采集状态异常，请刷新后重试。')
        }
        if (!trusted.device || trusted.device.status !== 'ACTIVE') {
          openRepair()
          throw new Error('请先在登录修复中完成本机可信设备安装与绑定。')
        }
        const baselineSnapshotAt = trusted.device.lastSnapshotAt
        setNotice(
          `正在调用${trusted.hotelCode}门店电脑采集；浏览器询问时请选择“打开”。`,
        )
        // Keep the external-protocol navigation in the original click stack;
        // awaiting a network request first can consume Chrome user activation.
        window.location.href = trustedDeviceRepairUrl(trusted.hotelCode)
        const next = await waitForTrustedDeviceSnapshot(
          context,
          baselineSnapshotAt,
          { signal: controller.signal },
        )
        if (!isCurrentOperation()) return
        if (
          next.device?.lastCompleteness !== 'COMPLETE'
          || !next.device.cutoverReady
        ) {
          openRepair()
          throw new Error('本机已返回数据，但快照仍不完整，请进入登录修复查看状态。')
        }
        await refresh()
        if (!isCurrentOperation()) return
        setNotice(
          '本机采集已完成，仅更新数据，不自动群发。可在“播报记录”中确认后补发最新正式播报。',
        )
        return
      }

      // Only stores explicitly declared ineligible for trusted-device mode
      // both in the loaded page and in a fresh server read may use the legacy
      // cloud collector. A status read failure therefore fails closed.
      const latest = await loadTrustedDeviceStatus(
        context,
        { signal: controller.signal },
      )
      if (!isCurrentOperation()) return
      setData((current) => ({ ...current, trustedDeviceStatus: latest }))
      if (latest.eligible) {
        throw new Error('该门店已切换为本机可信设备采集，请再次点击“立即采集”。')
      }
      const run = await triggerLiveCollection(context)
      if (!isCurrentOperation()) return
      await refresh()
      if (!isCurrentOperation()) return
      const collectionResult = `采集结果：${run.successfulSourceCount}/${run.sourceCount} 个来源可用（${businessCodeLabel(run.status)}）；仅更新数据，不自动群发。`
      const reports = run.monitor?.bieyanghongReports
      if (reports && reports.successfulSourceCount < reports.sourceCount) {
        setError(`别样红报表已采集 ${reports.successfulSourceCount}/${reports.sourceCount} 项。请到「采集配置 → PMS系统配置」查看未通过的项目。本次未群发。`)
      } else if (run.status === 'SUCCEEDED') setNotice(collectionResult)
      else setError(collectionResult)
    } catch (cause) {
      if (
        controller.signal.aborted
        || (cause instanceof DOMException && cause.name === 'AbortError')
      ) return
      setError(businessErrorMessage(cause, '采集触发失败'))
    } finally {
      if (collectionAbortRef.current === controller) {
        setShadowProgress('')
        collectionAbortRef.current = null
        collectingRef.current = false
        setCollecting(false)
      }
    }
  }

  const summary: HotelSummary = { hotel, monitor: data.monitor, otaSources: data.otaSources,
    cloudViews: data.cloudViews, cloudReadError: data.cloudReadError,
    wecom: data.wecom, briefs: data.briefs, incidents: data.incidents,
    trustedDeviceStatus: data.trustedDeviceStatus, unavailable: dataUnavailable }
  const pms = pmsState(summary)
  const latestPmsCollectionAt = zhuzhePilot ? data.monitor?.pmsReadOnlyHealth?.observedAt : data.monitor?.cutoffAt
  const pmsRepair = pmsRepairState(summary)
  const broadcast = broadcastState(summary)
  const lastCollectionAt = latestSuccessfulCollectionAt(
    latestPmsCollectionAt,
    data.otaSources,
  )
  const latestBrief = [...data.briefs]
    .filter((brief) => !zhuzhePilot || brief.templateCode !== 'FUTURE_14D')
    .sort((left, right) => left.cutoffAt.localeCompare(right.cutoffAt))
    .at(-1)
  const latestDelivered = [...data.outbox]
    .filter((message) => message.deliveryStatus === 'DELIVERED'
      && (!zhuzhePilot || message.messageType === 'TODAY_REVENUE'))
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    .at(-1)
  const trustedDeviceCollection = data.trustedDeviceStatus?.eligible
    && data.trustedDeviceStatus.mode === 'STORE_TRUSTED_DEVICE'
  const collectionLabel = zhuzhePilot && !canConfigure
    ? '采集需管理员'
    : trustedDeviceCollection && !zhuzhePilot
      ? (collecting ? '正在调用本机…' : '本机立即采集')
      : (collecting ? '正在采集…' : '立即采集')
  const pmsAttentionItems = useMemo(() =>
    collectionSection === 'pms' && !zhuzhePilot
      ? (data.monitor?.sources ?? [])
        .filter((source) => source.completeness !== 'COMPLETE')
        .map((source) => ({
          sourceId: source.sourceId,
          sourceCode: source.sourceCode,
          errorCode: source.errorCode ?? 'COLLECTION_INCOMPLETE',
        }))
      : [],
  [collectionSection, data.monitor?.sources, zhuzhePilot])
  const repairTabLabel = hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
    ? 'Cookie修复'
    : '登录修复'
  const openCollection = (
    section: CollectionSection,
    sourceId: string | null = null,
    platformCode: OtaPlatformCode | null = null,
  ) => {
    setCollectionSection(section)
    setOtaAttentionSourceId(sourceId)
    setOtaAttentionPlatformCode(platformCode)
    setCollectionNavigationSequence((current) => current + 1)
    setTab('collection')
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const targetId = sourceId
          ? `ota-source-${sourceId.replace(/[^A-Za-z0-9_-]/g, '-')}`
          : section === 'pms'
            ? 'pms-system-config-panel'
            : section === 'ota'
              ? 'ota-source-config-panel'
              : 'data-access-overview'
        const target = document.getElementById(targetId)
        target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        target?.focus({ preventScroll: true })
      })
    })
  }

  const fliggyView = fliggyEnabled ? data.fliggyTraffic : null
  const fliggyTraffic = fliggyView?.snapshot ?? null
  const failedFliggyOrder = fliggyTraffic ? data.otaSources.find(source =>
    source.platformCode === 'FLIGGY' && source.enabled && otaOperatingDataState(source).state === 'FAILED'
      && (source.lastSummary?.providerDataset?.dataset === 'ORDER'
        || (source.lastSummary?.providerDataset?.dataset !== 'REVIEW' && /订单/u.test(source.displayName)))) : null
  const detailPlatformStatuses = platformStatuses(data.otaSources, data.cloudViews, data.cloudReadError)
    .map(source => source.platformCode === 'FLIGGY' && failedFliggyOrder ? {
      ...source, sourceId: failedFliggyOrder.sourceId, lastRefreshAt: failedFliggyOrder.lastRefreshAt,
      state: { tone: 'error' as const, label: failedFliggyOrder.lastErrorCode === 'OTA_FLIGGY_SESSION_INVALID' ? '订单会话已失效' : '订单采集异常' },
    } : source)

  const openFliggyTraffic = () => {
    setTab('overview')
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const target = document.getElementById('fliggy-traffic-panel')
        const details=target?.closest('details')
        if(details)details.open=true
        target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        target?.focus({ preventScroll: true })
      })
    })
  }

  const openOtaSource = (sourceId?: string) => {
    const source = sourceId
      ? data.otaSources.find((candidate) => candidate.sourceId === sourceId)
      : null
    openCollection('ota', sourceId ?? null, source?.platformCode ?? null)
  }

  const openRepair = () => {
    setTab('repair')
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const target = document.getElementById('store-repair-panel')
        target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
        target?.focus({ preventScroll: true })
      })
    })
  }

  useEffect(() => {
    if (loading || tab !== 'repair') return
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById('store-repair-panel')
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      target?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [loading, tab])

  const healthBar=<div className="store-health-bar">
        <button className="channel-status-link" onClick={() => {
          if (zhuzhePilot) setTab('overview')
          else if (pmsRepair.required || !canConfigure) openRepair()
          else openCollection('pms')
        }} type="button"><PlatformIcon name="PMS" /><Status tone={pms.tone}>PMS · {pms.label}</Status></button>
        {fliggyTraffic ? <button className="channel-status-link" onClick={openFliggyTraffic} type="button">
          <PlatformIcon name="FLIGGY" />
          <Status tone={data.fliggyReadError ? 'warning' : 'info'}>
            飞猪 · {data.fliggyReadError ? '经营样本读取失败' : '经营样本已入库'}
          </Status>
        </button> : null}
        {detailPlatformStatuses.map((source) => <button className="channel-status-link" key={source.platformCode} onClick={() => openCollection('ota', source.sourceId, source.platformCode)} type="button"><PlatformIcon name={source.platformCode as PlatformIconName} /><Status tone={source.state.tone}>{sourceDisplayName(source.platformCode)} · {source.state.label}</Status></button>)}
        {data.cloudReadError || cloudStatusUnavailable(data.cloudViews)
          ? <span role="status"><Status tone="warning">云端采集 · 状态读取失败</Status></span> : null}
        <button className="channel-status-link" onClick={() => setTab(broadcast.tab)} type="button"><PlatformIcon name="BROADCAST" /><Status tone={broadcast.tone}>播报 · {broadcast.label}</Status></button>
      </div>
  const adminHome=!!onNavigate&&canConfigure&&tab==='overview'
  const openOperationSettings=(target:'rooms'|'targets')=>{
    setTab('operations')
    window.requestAnimationFrame(()=>document.getElementById('settings-'+target)?.scrollIntoView({block:'start'}))
  }
  return (
    <section className="console-page store-detail-page" data-admin-home={adminHome}>
      {onNavigate&&canConfigure?<div className="store-breadcrumb">
        {!adminHome&&tab!=='broadcast'&&<button className="text-link" onClick={()=>setTab('overview')}>‹ 门店资料</button>}
        <button type="button" className="text-link" onClick={()=>onNavigate(hotel,'overview')}>经营概览 <Icon name="chevron" size={14}/></button>
      </div>:<><button className="back-link" type="button" onClick={onBack}>‹ 返回门店总览</button>
        {onNavigate&&<button type="button" className="text-link" onClick={()=>onNavigate(hotel,'overview')}>经营概览</button>}</>}
      <div className="page-title-row compact-title">
        {canConfigure&&onNavigate?<h2>{adminHome?'基本资料':tab==='broadcast'?'播报设置':tab==='repair'?repairTabLabel:tab==='collection'?'渠道与账号':'房型与销售目标'}</h2>:<div><p className="section-kicker">{hotel.hotelCode} · 门店管理</p><h1>{hotel.hotelName}</h1><p>{pmsDisplayName(hotel)} · 账号仅可读取授权门店</p></div>}
        <div className="title-actions"><button className="quiet-button" type="button" onClick={() => {
          if (zhuzhePilot && canConfigure) setShadowPanelVersion((current) => current + 1)
          if (tab === 'store-forecast') setForecastRevision((current) => current + 1)
          if (tab === 'meituan-peers') setPeerRevision(current => current + 1)
          void refresh()
        }}><Icon name="refresh" />刷新状态</button>
          {canConfigure ? (
            <StoreSettingsButton key={contextKey} hotel={hotel} onConfigureCollection={() => openCollection('overview')}
              onSaved={updated => {
                onHotelChanged(updated)
                setNotice(`门店名称已更新为「${updated.hotelName}」，编号 ${updated.hotelCode} 保持不变。`)
              }} />
          ) : <button className="quiet-button" type="button" onClick={openRepair}><Icon name="shield" />{repairTabLabel}</button>}
          {canDelete && onHotelDeleted && !onNavigate ? <StoreDeletionButton key={contextKey} hotel={hotel} canDelete={canDelete} onDeleted={onHotelDeleted} /> : null}
        </div>
      </div>

      {(!onNavigate||!canConfigure)&&healthBar}

      {(!onNavigate||!canConfigure||(!adminHome&&tab!=='broadcast'))&&<nav className="store-tabs" aria-label="门店功能">
        {([
          ['overview', '门店资料'],
          ...((!data.cloudReadError && hasPeerMonitor(data.cloudViews)) || tab === 'meituan-peers'
            ? [['meituan-peers', '美团竞对'] as [StoreTab, string]] : []),
          ['store-forecast', '出租率预测'],
          ['occupancy', '出租率复盘'],
          ...(hourlyForecastPilot ? [['hourly-forecast', '整点预测'] as [StoreTab, string]] : []),
          ['repair', repairTabLabel],
          ...(canConfigure || tab === 'collection'
            ? [[
                'collection',
                canConfigure ? '采集配置' : '渠道修复',
              ] as [StoreTab, string]]
            : []),
          ['operations', '运营配置'],
          ['broadcast', canConfigure ? '播报设置' : '播报记录'],
        ] as Array<[StoreTab, string]>).filter(([code])=>!onNavigate||!['meituan-peers','store-forecast','occupancy','hourly-forecast'].includes(code))
          .map(([code, label]) => <button key={code} className={tab === code ? 'active' : ''} onClick={() => code==='broadcast' && onNavigate ? onNavigate(hotel,code) : setTab(code)} type="button">{label}</button>)}
      </nav>}

      {error ? <div className="inline-message error" role="alert">{error}</div> : null}
      {notice ? <div className="inline-message success" role="status">{notice}</div> : null}
      {shadowProgress ? <div className="inline-message info" role="status">{shadowProgress}</div> : null}
      {loading && tab !== 'store-forecast' && tab !== 'meituan-peers' ? <LoadingState /> : null}
      {tab === 'meituan-peers' && <Suspense fallback={<LoadingState label="正在打开美团竞对…" />}>
        <MeituanPeerPanel key={contextKey} hotel={hotel} refresh={peerRevision} />
      </Suspense>}

      {!loading && tab === 'overview' ? (
        <div className="detail-overview">
          {onNavigate&&<dl className="store-info-grid">
            <div><dt>门店编号</dt><dd>{hotel.hotelCode}</dd></div>
            <div><dt>门店名称</dt><dd>{hotel.hotelName}</dd></div>
            <div><dt>PMS 系统</dt><dd>{pmsDisplayName(hotel)}</dd></div>
            <div><dt>数据采集</dt><dd>{hotel.collectionEnabled?'已启用':'未启用'}</dd></div>
          </dl>}
          {adminHome&&<section className="store-options">
            <h2>门店配置</h2>
            <button type="button" onClick={()=>openCollection('overview')}><Icon name="settings"/><span>渠道与账号<small>PMS、OTA 登录与采集设置</small></span><Icon name="chevron"/></button>
            <button type="button" onClick={()=>openOperationSettings('rooms')}><Icon name="hotel"/><span>房型与预警<small>房型对应关系、热销房型和售罄提醒</small></span><Icon name="chevron"/></button>
            <button type="button" onClick={()=>openOperationSettings('targets')}><Icon name="chart"/><span>销售目标<small>每日目标、计算规则和生效日期</small></span><Icon name="chevron"/></button>
            {onAccounts&&<button type="button" onClick={onAccounts}><Icon name="shield"/><span>门店访问权限<small>查看授权人员与可操作范围</small></span><Icon name="chevron"/></button>}
          </section>}
          {pmsRepair.required ? <button className="issue-banner" type="button" onClick={openRepair}><Icon name="alert" size={22} /><span><strong>PMS需要修复处理</strong><small>{pmsRepair.reasons.map((reason) => PMS_REPAIR_REASON_LABEL[reason]).join('；') || 'PMS状态暂时不可用'}</small></span><span>一键直达<Icon name="chevron" /></span></button> : null}
          {data.incidents.some((item) => item.type !== 'PMS_REPAIR_REQUIRED' && !/CLOSED|RESOLVED/i.test(item.status)) ? (
            <button className="issue-banner" type="button" onClick={onOpenExceptions}><Icon name="alert" size={22} /><span><strong>{data.incidents.filter((item) => item.type !== 'PMS_REPAIR_REQUIRED' && !/CLOSED|RESOLVED/i.test(item.status)).length}项其他问题需要处理</strong><small>查看异常原因及安全处理入口</small></span><span>进入异常处理<Icon name="chevron" /></span></button>
          ) : null}

          <details className="store-samples" open={!onNavigate || !canConfigure}>
          <summary>采集数据与渠道明细</summary>
          {adminHome&&healthBar}
          <div className="section-heading overview-data-heading">
            <div><h2>{zhuzhePilot ? '住哲 PMS 经营数据' : '总数据预览'}</h2><p>{zhuzhePilot ? '住哲报表只读数据，按各报表的营业日或房态日期展示。' : 'PMS 与 OTA 最近一次成功采集结果；手工采集仅更新数据，不自动群发。'}</p></div>
            <div className="overview-data-actions">
              {!zhuzhePilot ? <div className="last-collection-time" aria-label={`最后采集时间：${lastCollectionAt ? formatTime(lastCollectionAt) : '尚未采集'}`}>
                <span>最后采集时间</span>
                <strong>{lastCollectionAt ? <time dateTime={lastCollectionAt}>{formatTime(lastCollectionAt)}</time> : '尚未采集'}</strong>
              </div> : null}
              <button className="primary-button" disabled={collecting || (zhuzhePilot && !canConfigure)} onClick={() => void collect()} type="button"><Icon name="refresh" />{collectionLabel}</button>
            </div>
          </div>
          {zhuzhePilot ? (
            canConfigure
              ? <ZhuzheShadowStatusPanel key={`${contextKey}:${shadowPanelVersion}`} context={context} overview />
              : <EmptyState title="住哲 PMS 经营数据" detail="请使用平台管理员账号查看。" />
          ) : <div className="metric-table">
            {Object.entries(data.monitor?.metrics ?? {}).slice(0, 8).map(([code, metric]) => (
              <div key={code}><span>{metricLabel(code, metric.unit)}</span><strong>{metric.state === 'AVAILABLE' ? `${metric.value ?? '—'}${unitLabel(metric.unit) ? ` ${unitLabel(metric.unit)}` : ''}` : '—'}</strong><small>{metric.state === 'AVAILABLE' ? '已采集' : businessCodeLabel(metric.state, '数据待确认')}</small></div>
            ))}
            {!Object.keys(data.monitor?.metrics ?? {}).length ? <EmptyState title="暂无可预览数据" detail="完成 PMS 登录并执行一次采集后显示。" /> : null}
          </div>}

          {hotel.hotelCode === '009' ? <MeituanCloudPilotSummary key={contextKey} context={context} /> : null}
          {isCtripCloudStore(hotel) ? <section className="content-panel ota-cloud-panel">
            <div className="section-heading small"><div><h2>携程经营数据</h2><p>使用本店已核对的云端登录，独立于下方自定义 Cookie 来源。</p></div>
              <button className="text-link" onClick={() => openCollection('ota', null, 'CTRIP')} type="button">查看采集与登录</button></div>
            {data.ctripCloud ? <><p role="status">{ctripCloudState(data.ctripCloud)?.label}{data.ctripCloud.automationEnabled ? ' · 日间每2小时自动采集，官方登录失效后需重新验证。' : ''}</p>
              <CtripCloudDataSummary view={data.ctripCloud} /></> : <p role="status">携程云端状态暂不可用，请刷新状态。</p>}
          </section> : null}
          <CloudOperatingDataPanel hotel={hotel} views={data.cloudViews} readError={data.cloudReadError}
            onOpenCollection={() => openCollection('ota')} />
          {fliggyView?.state === 'WAITING_FOR_BINDING' ? <section className="content-panel ota-cloud-panel">
            <div className="section-heading small"><div><h2>飞猪经营数据</h2><p>请先登录飞猪并核对官方门店。</p></div>
              <button className="text-link" onClick={() => openCollection('ota', null, 'FLIGGY')} type="button">查看飞猪采集配置</button></div>
            <Status tone="warning">门店待核对</Status>
          </section> : null}
          {fliggyView?.state === 'VERIFIED' ? <FliggyTrafficPanel key={contextKey} context={context} canConfigure={canConfigure}
            hotelName={hotel.hotelName} binding={fliggyView.binding}
            snapshot={fliggyTraffic} readError={data.fliggyReadError} onRefresh={refresh}
            onImported={snapshot => setData(current => current.fliggyTraffic?.state === 'VERIFIED'
              && current.fliggyTraffic.binding.nativeHotelId === snapshot.sample.nativeHotelId
              ? { ...current, fliggyTraffic: { ...current.fliggyTraffic, snapshot }, fliggyReadError: false } : current)} /> : null}
          {hasGoldenSwanSnapshot(hotel, data.monitor) && data.monitor?.nativeOrders
            ? <GoldenSwanOrdersPanel summary={data.monitor.nativeOrders} /> : null}
          {hasGoldenSwanSnapshot(hotel, data.monitor) && data.monitor?.nativeForecast?.length
            ? <GoldenSwanForecastPanel rows={data.monitor.nativeForecast} businessDate={data.monitor.businessDate} basis={data.monitor.businessDateBasis} /> : null}

          {boundCloudViews(data.cloudViews).length > 0 && data.otaSources.length > 0
            ? <p className="inline-message info">下方保留原来源配置的采集记录和错误，供核对历史；上方云端登录采集按独立结果展示。</p> : null}
          <OtaOperatingDataPanel
            canConfigure={canConfigure}
            onOpenSource={openOtaSource}
            sources={data.otaSources}
          />
          </details>

          <div className="two-column-section">
            <section className="content-panel">
              <div className="section-heading small"><div><h2>数据连接</h2><p>连接状态与最近同步时间</p></div><button className="text-link" onClick={() => canConfigure ? setTab('collection') : openRepair()} type="button">{canConfigure ? '查看配置' : repairTabLabel}</button></div>
              <div className="connection-table">
                <div><strong className="connection-name"><PlatformIcon name="PMS" />{pmsDisplayName(hotel)}</strong><Status tone={pms.tone}>{pms.label}</Status><span>{formatTime(latestPmsCollectionAt)}</span></div>
                {detailPlatformStatuses.map((source) => <div key={source.platformCode}><strong className="connection-name"><PlatformIcon name={source.platformCode as PlatformIconName} />{sourceDisplayName(source.platformCode)}</strong><Status tone={source.state.tone}>{source.state.label}</Status><span>{formatTime(source.lastRefreshAt)}</span></div>)}
              </div>
            </section>
            <section className="content-panel">
              <div className="section-heading small"><div><h2>播报状态</h2><p>最新数据与企业微信送达分别记录</p></div><button className="text-link" onClick={() => setTab(broadcast.tab)} type="button">{broadcast.tab === 'collection' ? '检查上游数据' : canConfigure ? '设置播报' : '查看记录'}</button></div>
              <div className="broadcast-summary"><Status tone={broadcast.tone}>{broadcast.label}</Status><dl><div><dt>最新数据时间</dt><dd>{formatTime(lastCollectionAt)}</dd></div><div><dt>最新简报状态</dt><dd>{businessCodeLabel(latestBrief?.deliveryStatus, '尚未生成')}</dd></div><div><dt>最近企微送达</dt><dd>{formatTime(latestDelivered?.createdAt)}</dd></div></dl></div>
            </section>
          </div>
          {adminHome&&canDelete&&onHotelDeleted&&<details className="store-samples"><summary>删除门店</summary>
            <StoreDeletionButton key={contextKey} hotel={hotel} canDelete={canDelete} onDeleted={onHotelDeleted} /></details>}
        </div>
      ) : null}

      {!loading && tab === 'repair' ? (
        <div id="store-repair-panel" tabIndex={-1}>
          {zhuzhePilot ? (
            <section className="content-panel repair-access-intro">
              <span className="role-icon"><Icon name="shield" /></span>
              <div>
                <h2>住哲报表登录与采集</h2>
                <p>{canConfigure
                  ? '门店概览可查看采集结果。若提示登录失效，请在采集配置中检查登录资料，再发起采集。'
                  : '请在门店概览查看采集状态。如需重新采集或更新登录资料，请联系管理员。'}</p>
                <button className="text-link" type="button" onClick={() => setTab('overview')}>查看采集状态</button>
                {canConfigure ? <button className="text-link" type="button" onClick={() => openCollection('pms')}>检查登录配置</button> : null}
              </div>
              <Status tone={pms.tone}>{pms.label}</Status>
            </section>
          ) : <StoreRepairPanel context={context} hotelCode={hotel.hotelCode} pmsSystemCode={hotel.pmsSystemCode} pmsSystemName={hotel.pmsSystemName} canConfigure={canConfigure} onStatusChanged={() => void refresh()} onConfigurePms={() => openCollection('pms')} />}
        </div>
      ) : null}
      {!loading && tab === 'occupancy' ? <Suspense fallback={<LoadingState label="正在打开出租率复盘…" />}><OccupancyReviewPanel key={hotel.hotelId} context={context} canConfigure={canRevenueConfigure} /></Suspense> : null}
      {tab === 'store-forecast' ? <Suspense fallback={<LoadingState label="正在打开出租率预测…" />}>
        <StoreForecastPanel key={contextKey} context={context} refreshRevision={forecastRevision} />
      </Suspense> : null}
      {!loading && tab === 'hourly-forecast' && hourlyForecastPilot ? <Suspense fallback={<LoadingState label="正在打开整点预测…" />}>
        <p className="inline-message info">此页为原美团整点预测试点。<button className="text-link" type="button" onClick={() => setTab('store-forecast')}>查看全渠道出租率预测与采集明细</button></p>
        <HourlyForecastPanel key={contextKey} context={context} canConfigure={canConfigure} />
      </Suspense> : null}

      {!loading && tab === 'collection' && canConfigure ? <div className="embedded-legacy-page"><ReportSourceConfigPage key={`${hotel.hotelId}:${hotel.pmsSystemCode}:${hotel.rowVersion}`} context={context} canConfigure hotelCode={hotel.hotelCode} pmsSystemCode={hotel.pmsSystemCode} pmsSystemName={hotel.pmsSystemName} attentionItems={pmsAttentionItems} initialSection={collectionSection} navigationSequence={collectionNavigationSequence} onSectionChange={setCollectionSection} otaAttentionPlatformCode={otaAttentionPlatformCode} otaAttentionSourceId={otaAttentionSourceId} onStatusChanged={refresh} onPmsSystemChanged={(updated) => {
        setData(emptyDetail)
        setLoading(true)
        setNotice(`PMS 厂家已保存为${updated.pmsSystemName}，请完成新系统登录和采集验证。`)
        onHotelChanged(updated)
      }} onPmsSystemRefreshed={(updated) => {
        setData(emptyDetail)
        setLoading(true)
        setNotice('已刷新当前门店的 PMS 配置。')
        onHotelChanged(updated)
      }} /></div> : null}

      {!loading && tab === 'collection' && !canConfigure ? <div className="embedded-legacy-page"><OtaSourceConfigPanel attentionPlatformCode={otaAttentionPlatformCode} attentionRequestSequence={collectionNavigationSequence} attentionSourceId={otaAttentionSourceId} canConfigure={false} canRepairLogin context={context} onStatusChanged={() => void refresh()} /></div> : null}

      {!loading && tab === 'operations' ? (
        <div className="operations-layout" id="settings-rooms">
          {data.roomTypes ? (
            <HotSellingRoomConfigPanel
              canConfigure={canRevenueConfigure}
              configuration={data.roomTypes}
              context={context}
              onSaved={(roomTypes) => setData((current) => ({
                ...current,
                roomTypes,
              }))}
            />
          ) : (
            <EmptyState title="房型配置暂不可用" detail="房型配置服务读取失败，请刷新后重试；这不等同于 PMS 尚未采集。" />
          )}
          <div className="embedded-legacy-page" id="settings-targets"><MappingTargetPage context={context} canConfigure={canRevenueConfigure} showProductMappings={false} /></div>
        </div>
      ) : null}

      {!loading && tab === 'broadcast' ? <div className="embedded-legacy-page"><HistoryPage context={context} canConfigure={canConfigure} zhuzheBroadcast={zhuzhePilot} onStatusChanged={() => void refresh()} onOpenOverview={() => setTab('overview')} onOpenPeoplePermissions={onOpenPeoplePermissions} /></div> : null}
    </section>
  )
}

export async function loadAuthorizedHotels(): Promise<SimulationHotelView[]> {
  return (await listSimulationHotels()).hotels
}

export type { CollectionSection, StoreTab }
