import type { OtaCloudBrowserView, SimulationHotelView } from '../api/business'

export const isCtripCloudStore = (hotel: Pick<SimulationHotelView, 'tenantId' | 'hotelId'>) =>
  hotel.tenantId === '10000000-0000-4000-8000-000000000001'
  && hotel.hotelId === '20000000-0000-4000-8000-000000000002'

export function ctripCloudState(view: OtaCloudBrowserView | null | undefined, now = Date.now()):
  { tone: 'muted' | 'info' | 'warning' | 'ok' | 'error'; label: string } | null {
  if (!view || view.platformCode !== 'CTRIP') return null
  if (view.busy || view.status === 'COLLECTING') return { tone: 'info', label: '云端采集中' }
  if (view.status === 'UNAVAILABLE') return { tone: 'error', label: '云端连接异常' }
  const observed = Date.parse(view.latest?.completedAt ?? '')
  const failedAt = Date.parse(view.lastAutomaticAttempt?.finishedAt ?? view.lastAutomaticAttempt?.attemptedAt ?? '')
  const currentFailure = view.lastAutomaticAttempt?.status === 'FAILED'
    && (!Number.isFinite(observed) || !Number.isFinite(failedAt) || failedAt >= observed)
  if (['LOGIN_REQUIRED', 'STORE_MISMATCH', 'STORE_UNVERIFIED', 'COLLECTION_FAILED'].includes(view.status)
    || currentFailure) return { tone: 'warning', label: '云端采集待修复' }
  if (!view.binding || !Number.isFinite(observed)) return { tone: 'muted', label: '云端待首次采集' }
  const day = (ms: number) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10)
  if (observed > now + 60_000 || now - observed > 3 * 60 * 60_000 || day(observed) !== day(now)) return { tone: 'warning', label: '云端数据待更新' }
  const complete = ['inventory', 'reviews', 'traffic', 'ordersByBooking', 'ordersByArrival']
    .every(key => (view.latest?.datasets[key] as { status?: string } | undefined)?.status === 'COMPLETE')
  return view.latest?.status === 'COMPLETE' && complete
    ? { tone: 'ok', label: '云端采集正常' } : { tone: 'warning', label: '云端部分数据可用' }
}
