import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import {
  importFliggyTraffic,
  loadFliggyTraffic,
  type FliggyTrafficMetric,
  type FliggyTrafficPeriod,
  type FliggyTrafficSnapshot,
  type HotelContext,
} from '../api/business'
import { PlatformIcon, Status } from '../components/ConsoleUi'

const periods = [
  { value: 'TODAY', label: '今日' },
  { value: 'YESTERDAY', label: '昨日' },
  { value: 'LAST_7_DAYS', label: '近 7 天' },
  { value: 'LAST_30_DAYS', label: '近 30 天' },
] as const

const metricLabels: Record<FliggyTrafficMetric['code'], string> = {
  LIST_EXPOSURE: '列表页曝光人数',
  DETAIL_EXPOSURE: '详情页曝光人数',
  ONLINE_BOOKING_PEOPLE: '线上预订人数',
  BROWSE_CONVERSION: '浏览转化率',
  BOOKING_CONVERSION: '预订转化率',
}

const maxSampleBytes = 64 * 1024
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 })
const dateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'medium',
  timeStyle: 'short',
})
const formatTime = (time: string) => dateTime.format(new Date(time))
const shanghaiDate = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10)

function MetricsTable({ label, metrics }: { label: string; metrics: FliggyTrafficMetric[] }) {
  return <div className="table-scroll">
    <table aria-label={label}>
      <thead><tr><th scope="col">指标</th><th scope="col">本店</th><th scope="col">同行均值</th></tr></thead>
      <tbody>
        {metrics.map(({ code, own, peer }) => {
          const unit = code.endsWith('_CONVERSION') ? '%' : ' 人'
          return <tr key={code}>
            <th scope="row">{metricLabels[code]}</th>
            <td>{number.format(own)}{unit}</td>
            <td>{number.format(peer)}{unit}</td>
          </tr>
        })}
      </tbody>
    </table>
  </div>
}

function importFailure(cause: unknown) {
  if (cause instanceof Error) {
    if (cause.message === 'FLIGGY_TRAFFIC_SAMPLE_INVALID') return '样本格式或门店不匹配，请核对后重试。'
    if (cause.message === 'FLIGGY_TRAFFIC_SAMPLE_STALE') return '后台已有较新的样本，旧样本无法覆盖。'
  }
  return '导入失败，请刷新状态后重试。'
}

export function FliggyTrafficPanel({ context, canConfigure }: { context: HotelContext; canConfigure: boolean }) {
  const { tenantId, hotelId } = context
  const id = useId()
  const [snapshot, setSnapshot] = useState<FliggyTrafficSnapshot | null>(null)
  const [period, setPeriod] = useState<FliggyTrafficPeriod>('TODAY')
  const [loading, setLoading] = useState(true)
  const [readError, setReadError] = useState(false)
  const [reloadCount, setReloadCount] = useState(0)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const writeRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setReadError(false)
    void loadFliggyTraffic({ tenantId, hotelId }, controller.signal).then(value => {
      if (!controller.signal.aborted) setSnapshot(value)
    }).catch(() => {
      if (!controller.signal.aborted) setReadError(true)
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [tenantId, hotelId, reloadCount])

  useEffect(() => () => writeRef.current?.abort(), [tenantId, hotelId])

  const submitSample = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!canConfigure || loading || writeRef.current) return
    const form = event.currentTarget
    const file = new FormData(form).get('sample')
    if (!(file instanceof File) || !file.size || file.size > maxSampleBytes) {
      setMessage({ text: '请选择不超过 64 KB 的 JSON 经营样本。', error: true })
      return
    }

    const controller = new AbortController()
    writeRef.current = controller
    setPending(true)
    setMessage(null)
    try {
      let sample: unknown
      try {
        sample = JSON.parse((await file.text()).replace(/^\uFEFF/u, '')) as unknown
      } catch {
        if (!controller.signal.aborted) setMessage({ text: '无法读取 JSON 文件，请选择经营样本文件。', error: true })
        return
      }
      if (controller.signal.aborted) return
      const imported = await importFliggyTraffic({ tenantId, hotelId }, sample, controller.signal)
      if (controller.signal.aborted) return
      setSnapshot(imported)
      setReadError(false)
      form.reset()
      setMessage({ text: '飞猪经营样本已导入。' })
    } catch (cause) {
      if (!controller.signal.aborted) setMessage({ text: importFailure(cause), error: true })
    } finally {
      writeRef.current = null
      if (!controller.signal.aborted) setPending(false)
    }
  }

  const sample = snapshot?.sample
  const overview = sample?.overview.find(item => item.period === period)
  const periodLabel = periods.find(item => item.value === period)?.label

  return <section className="content-panel native-pms-report" aria-labelledby={`${id}-title`}>
    <div className="section-heading small">
      <div>
        <h2 id={`${id}-title`}><PlatformIcon name="FLIGGY" /> 飞猪经营数据</h2>
        <p>归来 · 实采样本导入 · 北京时间</p>
      </div>
      <button className="text-link" type="button" disabled={pending || loading} onClick={() => setReloadCount(count => count + 1)}>刷新飞猪数据</button>
    </div>
    {loading ? <p role="status">正在读取飞猪经营数据…</p> : null}
    {readError ? <p className="inline-message error" role="status">{snapshot ? '刷新失败，仍显示上次读取的样本。' : '飞猪经营数据读取失败，请刷新重试。'}</p> : null}
    {!loading && !readError && !snapshot ? <p>尚未导入飞猪经营样本。</p> : null}
    {canConfigure ? <form className="fliggy-sample-form" onSubmit={event => void submitSample(event)}>
      <label htmlFor={`${id}-sample`}>飞猪经营样本（JSON）</label>
      <input id={`${id}-sample`} name="sample" type="file" accept=".json,application/json" required disabled={pending || loading} />
      <button className="quiet-button" type="submit" disabled={pending || loading}>{pending ? '正在导入…' : '导入经营样本'}</button>
    </form> : null}
    {message ? <p className={`inline-message ${message.error ? 'error' : 'success'}`} role={message.error ? 'alert' : 'status'}>{message.text}</p> : null}

    {snapshot && sample ? <>
      <p>
        <Status tone={sample.businessDate === shanghaiDate() ? 'info' : 'warning'}>
          {sample.businessDate === shanghaiDate() ? '实采样本' : '历史实采样本'}
        </Status>
        {' '}样本日期 {sample.businessDate} · 导入于 {formatTime(snapshot.importedAt)}
      </p>
      {sample.interfaceUpdatedAt ? <p>更新时间接口单独返回 {formatTime(sample.interfaceUpdatedAt)}</p> : null}
      <label htmlFor={`${id}-period`}>流量数据周期</label>
      <select id={`${id}-period`} value={period} onChange={event => setPeriod(event.currentTarget.value as FliggyTrafficPeriod)}>
        {periods.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select>
      {overview ? <>
        <p>统计截至 {overview.dataDate}{overview.updatedAt ? ` · 平台更新于 ${formatTime(overview.updatedAt)}` : ''}</p>
        <MetricsTable label={`飞猪${periodLabel}流量转化`} metrics={overview.metrics} />
      </> : <p>此周期无样本。</p>}

      {sample.traffic ? <section className="meituan-cloud-pilot-section">
        <h3>流量看板接口样本</h3>
        <p>统计日 {sample.traffic.dataDate} · 本组更新时间未随响应提供</p>
        <MetricsTable label="飞猪流量看板接口样本" metrics={sample.traffic.metrics} />
      </section> : null}

      <section className="meituan-cloud-pilot-section">
        <h3>列表页曝光人数趋势</h3>
        {sample.trend.length ? <div className="table-scroll">
          <table aria-label="飞猪列表页曝光人数趋势">
            <thead><tr><th scope="col">日期</th><th scope="col">本店（人）</th><th scope="col">同行均值（人）</th>
              <th scope="col">上周同期日期</th><th scope="col">本店上周同期（人）</th></tr></thead>
            <tbody>
              {sample.trend.map(point => <tr key={point.date}>
                <th scope="row">{point.date}</th>
                <td>{number.format(point.own)}</td>
                <td>{number.format(point.peer)}</td>
                <td>{point.previousDate}</td>
                <td>{number.format(point.previous)}</td>
              </tr>)}
            </tbody>
          </table>
        </div> : <p>本次样本没有曝光趋势。</p>}
      </section>
    </> : null}
  </section>
}
