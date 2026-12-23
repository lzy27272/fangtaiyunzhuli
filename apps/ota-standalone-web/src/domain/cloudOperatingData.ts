import type { OtaCloudBrowserView, OtaPlatformCode } from '../api/business'
import { ctripCloudState } from './ctripCloud'

export type CloudOperatingState = { tone: 'ok' | 'warning' | 'error' | 'muted' | 'info'; label: string; state?: string }
export type PlatformOperatingStatus = { platformCode: OtaPlatformCode; sourceId: string | null;
  state: CloudOperatingState; lastRefreshAt: string | null }

const day = (ms: number) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10)
const time = (value?: string | null) => Date.parse(value ?? '')

export const fliggyTrafficFields = [
  ['LIST_EXPOSURE', '列表页曝光人数', '人'], ['DETAIL_EXPOSURE', '详情页曝光人数', '人'],
  ['ONLINE_BOOKING_PEOPLE', '线上预订人数', '人'], ['BROWSE_CONVERSION', '浏览转化率', '%'],
  ['BOOKING_CONVERSION', '预订转化率', '%'],
] as const
type FliggyTraffic = {
  businessDate: string; sourceUpdatedAt: string
  data: { metrics: { code: string; own: number; peer: number }[] }
}

export function fliggyTraffic(view?: OtaCloudBrowserView) {
  if (view?.platformCode !== 'FLIGGY' || view.fliggyTrafficEnabled !== true
    || !view.binding?.propertyName?.trim() || view.latest?.status !== 'PARTIAL') return null
  const traffic = view.latest.datasets?.FLIGGY_TRAFFIC as FliggyTraffic | undefined
  const metrics = traffic?.data?.metrics
  if (!traffic || !Array.isArray(metrics) || !metrics.length || metrics.length > fliggyTrafficFields.length
    || typeof traffic.sourceUpdatedAt !== 'string' || !Number.isFinite(time(traffic.sourceUpdatedAt))
    || day(time(traffic.sourceUpdatedAt)) !== traffic.businessDate) return null
  const codes = new Set<string>()
  for (const metric of metrics) {
    const field = fliggyTrafficFields.find(([code]) => code === metric?.code)
    if (!field || codes.has(metric.code) || ![metric.own, metric.peer].every(value =>
      Number.isFinite(value) && value >= 0 && value <= (field[2] === '%' ? 100 : Number.MAX_SAFE_INTEGER))
      || (field[2] === '人' && !Number.isSafeInteger(metric.own))) return null
    codes.add(metric.code)
  }
  return traffic
}

export const douyinHomeFields = [
  ['dealAmount', '成交金额', '元'], ['dealRoomNights', '成交间夜', '间夜'],
  ['redeemedAmount', '核销金额', '元'], ['redeemedRoomNights', '核销间夜', '间夜'],
  ['refundAmount', '退款金额', '元'], ['productVisitors', '商品访问人数', '人'],
] as const
type DouyinHome = {
  businessDate: string; sourceUpdatedAt: string
  data: Record<typeof douyinHomeFields[number][0], number>
}

export function douyinHome(view?: OtaCloudBrowserView) {
  if (view?.platformCode !== 'DOUYIN' || !view.binding?.propertyName?.trim() || view.latest?.status !== 'PARTIAL') return null
  const home = view.latest.datasets?.DOUYIN_HOME as DouyinHome | undefined
  if (!home?.data || typeof home.sourceUpdatedAt !== 'string' || !Number.isFinite(time(home.sourceUpdatedAt))
    || day(time(home.sourceUpdatedAt)) !== home.businessDate) return null
  return douyinHomeFields.every(([key]) => Number.isFinite(home.data[key]) && home.data[key] >= 0) ? home : null
}

type DouyinOrders = {
  businessDate: string; observedAt: string; status: string; paginationComplete: boolean
  data: { orderCount: number; cancelledOrderCount?: number; netOrderCount?: number }
}

export function douyinOrders(view?: OtaCloudBrowserView, now = Date.now()) {
  if (view?.douyinOrdersEnabled !== true || !Number.isFinite(now)) return null
  const home = douyinHome(view)
  const orders = view.latest?.datasets?.DOUYIN_ORDERS as DouyinOrders | undefined
  if (!home || !orders?.data || orders.businessDate !== home.businessDate
    || orders.status !== 'COMPLETE' || orders.paginationComplete !== true) return null
  const stamps = [home.sourceUpdatedAt, orders.observedAt, view.latest?.completedAt]
  if (!stamps.every(stamp => typeof stamp === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/u.test(stamp)
    && Number.isFinite(time(stamp)) && day(time(stamp)) === orders.businessDate)) return null
  const [updated, observed, completed] = stamps.map(time)
  if (updated > completed || observed > completed || completed > now) return null
  const { orderCount, cancelledOrderCount, netOrderCount } = orders.data
  const validCount = (value?: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  if (!validCount(orderCount)) return null
  if ((cancelledOrderCount !== undefined || netOrderCount !== undefined)
    && (!validCount(cancelledOrderCount) || !validCount(netOrderCount) || cancelledOrderCount + netOrderCount !== orderCount)) return null
  return { ...orders, historical: orders.businessDate !== day(now) }
}

export const boundCloudViews = (views: OtaCloudBrowserView[]) => views.filter(view =>
  Boolean(view.binding?.propertyName?.trim()))

export const retainCloudViewsOnReadError = (previous: OtaCloudBrowserView[], incoming: OtaCloudBrowserView[], readError: boolean) => {
  if (!readError) return incoming
  if (!incoming.length) return previous
  return incoming.map(view => {
    const earlier = previous.find(candidate => candidate.platformCode === view.platformCode)
    return view.status === 'UNAVAILABLE' && earlier
      ? { ...earlier, status: 'UNAVAILABLE' } : view
  })
}

export const preferBoundCloudStatuses = (legacy: PlatformOperatingStatus[], views: OtaCloudBrowserView[], readError = false, now = Date.now()) => {
  const statuses = new Map(legacy.map(source => [source.platformCode, source]))
  for (const view of views) {
    const previous = statuses.get(view.platformCode)
    if (!view.binding?.propertyName?.trim()) {
      // An enabled, unbound channel only supersedes a disabled placeholder.
      if (view.platformCode !== 'MEITUAN' || (previous && previous.state.state !== 'DISABLED')) continue
      const state = readError || view.status === 'UNAVAILABLE'
        ? { tone: 'warning' as const, label: '登录采集 · 状态读取失败' }
        : meituanPendingState(view)
      statuses.set(view.platformCode, { platformCode: view.platformCode, state, sourceId: null, lastRefreshAt: null })
      continue
    }
    const state = readError
      ? { tone: 'warning' as const, label: '登录采集 · 状态读取失败' }
      : cloudOperatingState(view, now)
    if (!state) continue
    statuses.set(view.platformCode, { platformCode: view.platformCode,
      sourceId: previous?.sourceId ?? null, state,
      lastRefreshAt: view.latest?.completedAt ?? null })
  }
  const order = ['CTRIP', 'MEITUAN', 'FLIGGY', 'DOUYIN', 'QUNAR', 'TONGCHENG', 'OTHER']
  return [...statuses.values()].sort((left, right) => order.indexOf(left.platformCode) - order.indexOf(right.platformCode))
}

const meituanPendingState = (view: OtaCloudBrowserView): CloudOperatingState => {
  if (view.status === 'STORE_MISMATCH') return { tone: 'error', label: '登录采集 · 门店不匹配' }
  if (view.status === 'STORE_CONFIRMATION_REQUIRED') return { tone: 'warning', label: '登录采集 · 待确认门店' }
  if (view.status === 'LOGIN_REQUIRED') return { tone: 'warning', label: '登录采集 · 待登录或验证' }
  return { tone: 'warning', label: '登录采集 · 待核对本店' }
}

export const verifiedMeituanToday = (view: OtaCloudBrowserView, now = Date.now()) => {
  const dataset = view.latest?.datasets.TODAY as {
    provider?: string; period?: string; publicationStatus?: string; businessDate?: string;
    observedAt?: string; sourceUpdatedAt?: string;
    cards?: { id?: string; value?: number; displayValue?: string }[]
  } | undefined
  const observed = time(dataset?.observedAt), updated = time(dataset?.sourceUpdatedAt)
  return view.platformCode === 'MEITUAN' && Boolean(view.binding)
    && dataset?.provider === 'MEITUAN' && dataset.period === 'TODAY'
    && dataset.publicationStatus === 'VERIFIED_LIVE'
    && Number.isFinite(now) && Number.isFinite(observed) && Number.isFinite(updated)
    && updated <= observed && observed <= now && day(now) === dataset.businessDate
    && day(observed) === dataset.businessDate && day(updated) === dataset.businessDate
    && Array.isArray(dataset.cards) && dataset.cards.length === 3
    && ['EXPOSURE_UV', 'BROWSE_UV', 'PAID_ORDER_COUNT'].every(id => dataset.cards!.filter(card =>
      card?.id === id && typeof card.value === 'number' && Number.isSafeInteger(card.value)
      && card.value >= 0 && card.displayValue === String(card.value)).length === 1)
}

const rolling = new Set(['TODAY', 'YESTERDAY', 'LAST_7_DAYS', 'LAST_30_DAYS', 'BOOKING_HOURS'])
export const currentCloudDataView = (view: OtaCloudBrowserView, now = Date.now()): OtaCloudBrowserView => {
  if (view.platformCode !== 'MEITUAN' || !view.latest) return view
  const datasets = Object.fromEntries(Object.entries(view.latest.datasets).filter(([key, raw]) => {
    const dataset = raw as { provider?: string; period?: string; publicationStatus?: string; businessDate?: string;
      observedAt?: string; status?: string; cards?: unknown[];
      reviewMetrics?: { businessDate?: string; previousBusinessDate?: string; monthStart?: string; paginationComplete?: boolean } } | undefined
    if (key === 'TODAY') return verifiedMeituanToday(view, now)
    const observed = time(dataset?.observedAt)
    if (!Number.isFinite(observed) || observed > now || day(observed) !== day(now)) return false
    if (key === 'YESTERDAY' || key === 'LAST_7_DAYS' || key === 'LAST_30_DAYS')
      return dataset?.provider === 'MEITUAN' && dataset.period === key
        && dataset.publicationStatus === 'SOURCE_DATE_CONFIRMATION_REQUIRED'
        && Array.isArray(dataset.cards) && dataset.cards.length > 0
    if (rolling.has(key)) {
      return dataset?.status === 'COMPLETE'
    }
    if (key === 'reviews' && dataset?.reviewMetrics) {
      return dataset.provider === 'MEITUAN' && dataset.businessDate === day(now)
        && dataset.reviewMetrics.businessDate === day(now)
        && dataset.reviewMetrics.previousBusinessDate === day(now - 86400_000)
        && dataset.reviewMetrics.monthStart === `${day(now).slice(0, 7)}-01`
        && dataset.status === 'COMPLETE' && dataset.reviewMetrics.paginationComplete === true
    }
    return true
  }))
  return { ...view, latest: { ...view.latest, datasets } }
}

export const cloudOperatingState = (view: OtaCloudBrowserView, now = Date.now()): CloudOperatingState | null => {
  if (!view.binding) return null
  if (view.platformCode === 'CTRIP') {
    const state = ctripCloudState(view, now)
    return state ? { ...state, label: `登录采集 · ${state.label}` } : null
  }
  if (view.platformCode !== 'MEITUAN' && view.platformCode !== 'DOUYIN' && view.platformCode !== 'FLIGGY') return null
  if (view.status === 'UNAVAILABLE') return { tone: 'error', label: '登录采集 · 云端连接异常' }
  if (view.status === 'STORE_MISMATCH') return { tone: 'error', label: '登录采集 · 门店不匹配' }
  if (view.status === 'STORE_CONFIRMATION_REQUIRED' || !view.binding.propertyName?.trim()) return meituanPendingState(view)
  if (view.status === 'LOGIN_REQUIRED' || view.status === 'STORE_UNVERIFIED')
    return { tone: 'warning', label: '登录采集 · 等待登录核对' }
  if (view.platformCode === 'FLIGGY' && view.fliggyTrafficEnabled !== true)
    return { tone: 'warning', label: '登录采集 · 经营数据待适配' }
  if (view.busy || view.status === 'COLLECTING') return { tone: 'info', label: '登录采集 · 正在读取' }
  if (view.status === 'COLLECTION_FAILED' || view.latest?.status === 'COLLECTION_FAILED')
    return { tone: 'error', label: '登录采集 · 本次采集失败' }
  if (view.platformCode === 'FLIGGY') {
    const traffic = fliggyTraffic(view)
    if (!traffic) return { tone: 'warning', label: '登录采集 · 待手动读取飞猪流量' }
    return { tone: 'info', label: '登录采集 · ' + traffic.businessDate + ' 飞猪流量（部分）' }
  }
  if (view.platformCode === 'DOUYIN') {
    const home = douyinHome(view)
    if (!home) return { tone: 'warning', label: '登录采集 · 待手动读取经营汇总' + (view.douyinOrdersEnabled ? '与订单' : '') }
    if (douyinOrders(view, now)) return { tone: 'info', label: '登录采集 · ' + home.businessDate + ' 经营汇总与订单（部分）' }
    return { tone: 'info', label: '登录采集 · ' + home.businessDate + ' 经营汇总' }
  }
  const completed = time(view.latest?.completedAt)
  const failed = time(view.lastAutomaticAttempt?.finishedAt ?? view.lastAutomaticAttempt?.attemptedAt)
  if (view.lastAutomaticAttempt?.status === 'FAILED'
    && (!Number.isFinite(completed) || !Number.isFinite(failed) || failed >= completed))
    return { tone: 'error', label: '登录采集 · 最近一轮失败' }
  if (!view.latest || !Number.isFinite(completed))
    return { tone: 'warning', label: '登录采集 · 等待首次采集' }
  if (day(completed) !== day(now) || now - completed > 3 * 3600_000 || completed > now + 60_000)
    return { tone: 'warning', label: '登录采集 · 数据待更新' }
  const todayObserved = time((view.latest.datasets.TODAY as { observedAt?: string } | undefined)?.observedAt)
  if (view.lastAutomaticAttempt?.sources?.TODAY?.status === 'FAILED'
    && Number.isFinite(failed) && (!Number.isFinite(todayObserved) || failed >= todayObserved))
    return { tone: 'warning', label: '登录采集 · 今日本轮未更新' }
  if (verifiedMeituanToday(view, now)) {
    const updated = time((view.latest.datasets.TODAY as { sourceUpdatedAt?: string }).sourceUpdatedAt)
    // The Meituan pilot always returns PARTIAL, even when all three live counts are verified.
    // Keep the status scoped to those counts and report genuine source failures separately.
    const issues = view.latest.sourceIssues ?? {}
    const bookingEmpty = issues.BOOKING_HOURS === 'MEITUAN_DATA_BOOKING_OWN_EMPTY'
    const attempt = !Number.isFinite(failed) || failed >= completed ? view.lastAutomaticAttempt : null
    const sourceFailed = Object.entries(issues).some(([key, code]) => code && !(bookingEmpty && key === 'BOOKING_HOURS'))
      || Object.entries(attempt?.sources ?? {}).some(([key, source]) =>
        (source.status === 'FAILED' || source.errorCode)
        && !(bookingEmpty && key === 'BOOKING_HOURS' && source.errorCode === issues.BOOKING_HOURS))
      || (attempt?.errorCode && !(bookingEmpty && attempt.errorCode === issues.BOOKING_HOURS))
    if (issues.TODAY) return { tone: 'warning', label: '登录采集 · 今日本轮未更新' }
    const label = '登录采集 · 今日实时三项已核验' + (bookingEmpty ? '，预订时段无可用样本' : '')
    if (sourceFailed || view.lastErrorCode || view.metricHistoryError)
      return { tone: 'warning', label: label + '，部分来源未更新' }
    if (now - updated > 70 * 60_000) {
      // Routine reads start at even Shanghai hours, minute 25. Never call an older sample live.
      const last = view.lastAutomaticAttempt
      const slot = time(last?.slotKey + ':00:00+08:00')
      const next = slot + (120 + 25) * 60_000
      if (view.automationEnabled && last?.sources?.TODAY?.status === 'SUCCESS'
        && (last.status === 'PARTIAL' || last.status === 'SUCCESS')
        && updated >= slot && now < next && now - updated <= 130 * 60_000) {
        const stamp = new Date(updated + 8 * 3600_000).toISOString().slice(11, 16)
        return { tone: 'ok', label: '登录采集 · 上次核验 ' + stamp + '，等待下轮采集'
          + (bookingEmpty ? '，预订时段无可用样本' : '') }
      }
      return { tone: 'warning', label: '登录采集 · 今日数据待更新' }
    }
    return { tone: 'ok', label }
  }
  return { tone: 'warning', label: '登录采集 · 部分来源待核验' }
}
