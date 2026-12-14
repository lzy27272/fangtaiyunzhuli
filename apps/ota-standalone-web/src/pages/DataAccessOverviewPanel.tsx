import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  loadBriefs,
  loadLuopanBrowserConfig,
  loadMonitor,
  loadOtaSources,
  loadOtaCloudBrowsers,
  type BriefView,
  type HotelContext,
  type LuopanBrowserConfigView,
  type MonitorView,
  type OtaSourceView,
  type OtaCloudBrowserView,
  type PmsSystemCode,
  type ReportSourceView,
} from '../api/business'
import { businessCodeLabel, businessErrorMessage } from '../ui/businessDisplay'
import { preferBoundCloudStatuses } from '../domain/cloudOperatingData'
import { hasGoldenSwanSnapshot, isGoldenSwanVendor } from '../domain/goldenSwan'
import { hasZhuzheCloudSnapshot, isZhuzheCloudVendor } from '../domain/zhuzheCloud'

interface Props {
  context: HotelContext
  onOpenOtaConfiguration: () => void
  onOpenPmsConfiguration: () => void
  pmsSystemCode: PmsSystemCode
  pmsSystemName?: string
  pmsAdapterReady?: boolean
  pmsLoginConfigured: boolean
  refreshVersion: number
  reportSources: ReportSourceView[]
}

interface OverviewState {
  briefs: BriefView[]
  luopan: LuopanBrowserConfigView | null
  monitor: MonitorView
  otaSources: OtaSourceView[]
  cloud: OtaCloudBrowserView[] | null
}

const localTime = (value: string | null | undefined) => {
  if (!value) return '—'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(parsed)
}

const completenessText = (
  value: MonitorView['completeness'] | string | null | undefined,
) => {
  switch (value) {
    case 'COMPLETE':
      return '完整'
    case 'PARTIAL':
      return '部分形成'
    case 'UNAVAILABLE':
      return '不可用'
    default:
      return '尚未形成'
  }
}

export function DataAccessOverviewPanel({
  context,
  onOpenOtaConfiguration,
  onOpenPmsConfiguration,
  pmsSystemCode,
  pmsSystemName = '',
  pmsAdapterReady = false,
  pmsLoginConfigured,
  refreshVersion,
  reportSources,
}: Props) {
  const [state, setState] = useState<OverviewState | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const reload = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [otaSources, luopan, monitor, briefs, cloud] = await Promise.all([
        loadOtaSources(context),
        pmsSystemCode === 'LUOPAN_CLOUD'
          ? loadLuopanBrowserConfig(context)
          : Promise.resolve(null),
        loadMonitor(context),
        loadBriefs(context),
        loadOtaCloudBrowsers(context).catch(() => null),
      ])
      setState({ otaSources, luopan, monitor, briefs, cloud })
    } catch (cause) {
      setError(businessErrorMessage(cause, '读取门店数据接入状态失败'))
    } finally {
      setLoading(false)
    }
  }, [context, pmsSystemCode])

  useEffect(() => {
    void reload()
  }, [reload, refreshVersion])

  const reportStatus = useMemo(() => {
    const enabled = reportSources.filter((source) => source.enabled)
    return {
      cookieCount: enabled.filter((source) => source.cookieConfigured).length,
      enabledCount: enabled.length,
      validCount: enabled.filter(
        (source) => source.validationStatus === 'FORMAT_VALID',
      ).length,
    }
  }, [reportSources])

  const otaStatus = useMemo(() => {
    const enabled = state?.otaSources.filter((source) => source.enabled) ?? []
    return {
      completeCount: enabled.filter(
        (source) => source.lastRefreshStatus === 'COMPLETE',
      ).length,
      enabledCount: enabled.length,
      failedCount: enabled.filter(
        (source) => source.lastRefreshStatus === 'FAILED',
      ).length,
      recordCount: enabled.reduce(
        (sum, source) => sum + (source.lastSummary?.recordCount ?? 0),
        0,
      ),
    }
  }, [state?.otaSources])

  const zhuzheCloud = isZhuzheCloudVendor({ pmsSystemCode, pmsSystemName })
  const cloudSnapshot = hasZhuzheCloudSnapshot({ ...context, pmsSystemCode, pmsSystemName }, state?.monitor ?? null)
  const monitor = !zhuzheCloud || cloudSnapshot ? state?.monitor : undefined
  const latestBrief = zhuzheCloud && !cloudSnapshot ? null : state?.briefs.find((brief) => brief.templateCode !== 'FUTURE_14D') ?? null
  const dataFormed = Boolean(monitor?.collectionRunId)
  const completeSources = monitor?.sources.filter(
    (source) => source.completeness === 'COMPLETE',
  ).length ?? 0
  const sourceCount = monitor?.sources.length ?? 0
  const luopan = state?.luopan
  const isLuopan = pmsSystemCode === 'LUOPAN_CLOUD'
  const isYilian = pmsSystemCode === 'YILIAN_CLOUD'
  const isOtherPms = pmsSystemCode === 'OTHER'
  const goldenSwan = isGoldenSwanVendor({ pmsSystemCode, pmsSystemName })
  const nativeSnapshot = cloudSnapshot || hasGoldenSwanSnapshot({ ...context, pmsSystemCode, pmsSystemName }, monitor ?? null)
  const isBieyanghong = pmsSystemCode === 'MEITUAN_BIEYANGHONG'
  const reports = isBieyanghong ? monitor?.bieyanghongReports : null
  const meituan = state?.cloud?.find(view => view.platformCode === 'MEITUAN')
  const hasLegacyMeituan = state?.otaSources.some(source => source.platformCode === 'MEITUAN' && source.enabled)
  const cloudStatus = meituan && (meituan.binding?.propertyName || !hasLegacyMeituan)
    ? preferBoundCloudStatuses([], [meituan])[0]?.state : null
  const serverCookieReady =
    reportStatus.enabledCount > 0
    && reportStatus.cookieCount === reportStatus.enabledCount

  return (
    <section className="data-access-overview" id="data-access-overview">
      <div className="page-heading compact-heading">
        <div>
          <p className="eyebrow">门店数据状态</p>
          <h3>当前门店数据接入总览</h3>
          <p>
            集中查看酒店系统、渠道平台和已生成的数据入口，以及最近一次采集是否已经形成经营数据和简报。
          </p>
        </div>
        <button
          className="secondary"
          disabled={loading}
          type="button"
          onClick={() => void reload()}
        >
          {loading ? '刷新中…' : '刷新状态'}
        </button>
      </div>

      {error ? <div className="error" role="alert">{error}</div> : null}

      <div className="data-access-overview-grid">
        <article>
          <span>PMS数据入口</span>
          <strong>
            {reports ? `已采集 ${reports.successfulSourceCount}/${reports.sourceCount}` : reportStatus.enabledCount > 0
              ? `${reportStatus.enabledCount} 个已启用`
              : '尚未启用'}
          </strong>
          <small>
            {(goldenSwan || zhuzheCloud) && pmsAdapterReady
              ? `本店凭据${pmsLoginConfigured ? '已配置' : '待配置'}`
              : <>{isYilian ? '接口授权' : '登录凭据'} {reportStatus.cookieCount}/{reportStatus.enabledCount}</>}
            {' · '}
            格式有效 {reportStatus.validCount}/{reportStatus.enabledCount}
            {' · '}
            {zhuzheCloud && pmsAdapterReady
              ? 'Cookie 按本店独立配置'
              : goldenSwan && pmsAdapterReady
              ? '厂家验证码按本店验证'
              : isYilian
              ? `自动重登账号密码${pmsLoginConfigured ? '已配置' : '未配置'}`
              : isBieyanghong ? '本店房型自动匹配'
              : `PMS登录${pmsLoginConfigured ? '已配置' : '未配置'}`}
          </small>
        </article>

        <article className={luopan?.lastErrorCode ? 'status-warning' : ''}>
          <span>{zhuzheCloud ? '住哲云PMS只读采集' : goldenSwan ? '金天鹅酒店系统采集' : isOtherPms ? '其他 PMS 厂家接入' : isLuopan ? '罗盘酒店系统采集' : isYilian ? '驿联云酒店系统采集' : '美团别样红采集'}</span>
          <strong>
            {(goldenSwan || zhuzheCloud) && nativeSnapshot
              ? `本店采集${completenessText(monitor?.completeness)}`
              : (goldenSwan || zhuzheCloud) && pmsAdapterReady
                ? '等待本店授权与采集验证'
              : isOtherPms
              ? '厂家已登记，等待适配'
              : isLuopan
              ? luopan?.enabled
                ? '单店采集已启用'
                : luopan?.scopeStatus === 'SINGLE_HOTEL_CONFIRMED'
                  ? '单店已验证，尚未启用'
                  : '尚未完成单店验证'
              : isYilian
                ? dataFormed
                  ? '云端授权与采集已验证'
                  : '等待云端登录验证'
              : isBieyanghong
                ? serverCookieReady
                  ? '云端 Cookie 直采已配置'
                  : '需要更新 PMS Cookie'
                : pmsLoginConfigured
                  ? '登录与采集已配置'
                  : '登录尚未配置'}
          </strong>
          <small>
            {zhuzheCloud && pmsAdapterReady
              ? '使用本店 Cookie 读取只读报表；完整性和采集时间以实际结果为准'
              : goldenSwan && pmsAdapterReady
              ? '完成本店验证码登录后读取报表，采集结果在门店概览展示'
              : isOtherPms
              ? '完成接口适配和单店数据校验前，采集与播报保持关闭'
              : isLuopan
              ? <>最近采集 {businessCodeLabel(luopan?.lastCollectionStatus, '尚未采集')} · 营业日 {luopan?.lastBusinessDate ?? '—'}{luopan?.lastErrorCode ? ' · 需要检查' : ''}</>
              : isYilian
                ? '授权令牌与重登凭据按门店分别加密保存；令牌失效后自动登录并经三个接口验证再更新'
              : isBieyanghong
                ? '服务器按门店加密保存 Cookie，无需安装门店软件；失效时在修复页更新'
                : '登录状态按门店隔离'}
          </small>
        </article>

        <article
          className={
            dataFormed && monitor?.completeness === 'COMPLETE' && (!reports || reports.successfulSourceCount === reports.sourceCount)
              ? 'status-ok'
              : 'status-warning'
          }
        >
          <span>经营数据形成</span>
          <strong>
            {reports && reports.successfulSourceCount < reports.sourceCount ? '部分形成' : dataFormed
              ? completenessText(monitor?.completeness)
              : '尚未形成'}
          </strong>
          <small>
            数据来源 {reports?.successfulSourceCount ?? completeSources}/{reports?.sourceCount ?? sourceCount}
            {' · '}
            营业日 {monitor?.businessDate ?? '—'}
            {' · '}
            采集 {localTime(monitor?.cutoffAt)}
          </small>
        </article>

        <article className={latestBrief ? 'status-ok' : 'status-warning'}>
          <span>经营简报</span>
          <strong>{latestBrief ? '已形成' : '尚未形成'}</strong>
          <small>
            {latestBrief
              ? `${completenessText(latestBrief.completenessCode)} · `
                + `${localTime(latestBrief.publishedAt)} · `
                + `发送状态 ${businessCodeLabel(latestBrief.deliveryStatus, '尚未发送')}`
              : '完成一次有效采集后自动生成，发送与生成状态分开显示'}
          </small>
        </article>

        <article
          className={otaStatus.failedCount > 0 ? 'status-warning' : ''}
        >
          <span>OTA平台数据</span>
          <strong>
            {cloudStatus ? `美团 OTA · ${cloudStatus.label}` : otaStatus.enabledCount > 0
              ? `${otaStatus.completeCount}/${otaStatus.enabledCount} 已形成`
              : state?.cloud === null ? '云端状态读取失败'
              : state?.otaSources.some(source => source.platformCode === 'MEITUAN') ? '美团 OTA · 已停用' : '尚未配置'}
          </strong>
          <small>
            {cloudStatus ? `美团云端最近采集 ${localTime(meituan?.latest?.completedAt)}`
              : `最近结构化记录 ${otaStatus.recordCount} · 失败 ${otaStatus.failedCount}`}
            {cloudStatus && otaStatus.enabledCount > 0 ? ` · 自定义来源 ${otaStatus.completeCount}/${otaStatus.enabledCount} 已形成` : ''}
          </small>
        </article>
      </div>

      <div className="button-row overview-actions">
        <button
          className="button-link"
          type="button"
          onClick={onOpenOtaConfiguration}
        >
          配置OTA平台数据
        </button>
        <button
          className="button-link secondary"
          type="button"
          onClick={onOpenPmsConfiguration}
        >
          PMS系统配置
        </button>
      </div>
    </section>
  )
}
