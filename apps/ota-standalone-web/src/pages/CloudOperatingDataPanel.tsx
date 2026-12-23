import type { OtaCloudBrowserView, SimulationHotelView } from '../api/business'
import { PlatformIcon, Status } from '../components/ConsoleUi'
import { boundCloudViews, cloudOperatingState, currentCloudDataView } from '../domain/cloudOperatingData'
import { isCtripCloudStore } from '../domain/ctripCloud'
import { DataSummary } from './OtaCloudBrowserPanel'

const labels: Record<string, string> = { CTRIP: '携程', MEITUAN: '美团', FLIGGY: '飞猪', DOUYIN: '抖音' }
const displayTime = (value?: string | null) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '尚无成功采集'

export function CloudOperatingDataPanel({ hotel, views, readError = false, onOpenCollection, nowMs = Date.now() }: {
  hotel: SimulationHotelView
  views: OtaCloudBrowserView[]
  readError?: boolean
  onOpenCollection: () => void
  nowMs?: number
}) {
  const shown = views.filter(view => !(isCtripCloudStore(hotel) && view.platformCode === 'CTRIP')
    && !(hotel.hotelCode === '009' && view.platformCode === 'MEITUAN'))
  if (!shown.length && !readError) return null
  const now = nowMs
  const partialError = shown.some(view => view.status === 'UNAVAILABLE')
  const bound = new Set(boundCloudViews(shown))
  return <section className="content-panel ota-cloud-panel" aria-label="云端登录采集数据">
    <div className="section-heading small"><div><h2>云端登录采集数据</h2>
      <p>按已核对的官方门店逐项展示；未核验或过时的结果不计入 PMS 总指标、KPI 和播报。</p></div>
      <button className="text-link" type="button" onClick={onOpenCollection}>查看登录与采集</button></div>
    {readError || partialError ? <p className="inline-message warning" role="status">云端状态本次读取失败，以下结果可能不是最新状态；请刷新后核对。</p> : null}
    {shown.map(view => {
      const verified = bound.has(view)
      const state = readError ? { tone: 'warning' as const, label: '登录采集 · 状态读取失败' }
        : verified ? cloudOperatingState(view, now)
          : view.status === 'UNAVAILABLE' ? { tone: 'error' as const, label: '云端连接异常' } : null
      return <section key={view.platformCode} className="meituan-cloud-pilot-section">
        <h3><PlatformIcon name={view.platformCode} /> {labels[view.platformCode] ?? view.platformCode}</h3>
        <Status tone={state?.tone ?? 'warning'}>{state?.label ?? '官方门店待核对'}</Status>
        {verified ? <p>已核对官方门店「{view.binding?.propertyName}」 · 最近成功采集 {displayTime(view.latest?.completedAt)}</p>
          : <p>尚未完成官方门店核对，当前不展示该平台经营数据。</p>}
        {verified && (view.platformCode === 'MEITUAN' || view.platformCode === 'CTRIP' || view.platformCode === 'DOUYIN'
          || (view.platformCode === 'FLIGGY' && view.fliggyTrafficEnabled === true))
          ? <DataSummary view={currentCloudDataView(view, now)} now={now} /> : null}
        {verified && view.platformCode === 'FLIGGY' && view.fliggyTrafficEnabled !== true
          ? <p>已保存登录与门店绑定；订单、评价、房态和流量尚未完成采集验收。</p> : null}
      </section>
    })}
  </section>
}
