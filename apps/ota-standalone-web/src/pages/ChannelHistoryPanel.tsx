import { useEffect, useRef, useState } from 'react'
import type { HotelContext } from '../api/business'
import { loadChannelHistory, type ChannelHistory, type ChannelSnapshot, type HistoryPlatform } from '../api/channelHistory'

const businessDay = (now: number) => new Date(now + 8 * 3600_000).toISOString().slice(0, 10)
const timestamp = (value: string | null) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '未提供'
const names = {
  MEITUAN: { EXPOSURE_UV: '曝光人数', BROWSE_UV: '浏览人数', PAID_ORDER_COUNT: '支付订单数',
    EXPOSURE_TO_BROWSE: '曝光至浏览转化率（计算）', PAY_ORDER_CNT_UV: '支付转化率' },
  CTRIP: { APP_VISITORS: 'APP 访客人数', APP_DETAIL_CONVERSION: 'APP 详情页转化率' },
  daily: { APP_LIST_EXPOSURE: 'APP 列表曝光人数', APP_EXPOSURE_CONVERSION: '曝光至详情页转化率' },
}
const freshness = { FRESH: '及时', DELAYED: '延迟', STALE: '已过时', HISTORICAL: '历史日报',
  INVALID: '待核验', COLLECTION_TIME_ONLY: '仅有采集时间' }
const missing = { READ_FAILED: '读取失败', DISABLED: '已停用', NOT_PROVIDED: '未提供', SUCCESS: '待核验' }

function SnapshotTable({ row, daily, history }: { row: ChannelSnapshot; daily: boolean; history: ChannelHistory }) {
  const labels = daily ? names.daily : names[history.platformCode]
  return <div className="cloud-collection-table-wrap"><table aria-label={daily ? '日结曝光记录' : '实时采集记录'}>
    <thead><tr><th>指标</th><th>本店</th><th>同行均值</th><th>同行排名</th><th>平台更新</th><th>采集时间</th><th>时效</th></tr></thead>
    <tbody>{Object.entries(labels).map(([id, label]) => {
      const entries = row.metrics.filter(item => item.id === id && item.businessDate === history.businessDate
        && item.period === (daily ? 'YESTERDAY' : 'TODAY') && item.freshness !== 'INVALID')
      const metric = entries.length === 1 ? entries[0] : null
      const display = (field: 'value' | 'peer' | 'rank') => {
        const status = row.coverage.fields.find(item => item.id === id && item.field === field)?.status
        const value = metric?.[field]
        if (status !== 'SUCCESS' || !metric || value == null || !Number.isFinite(value)) return status ? missing[status] : '待核验'
        if (field === 'rank') return metric.rankTotal == null ? '第 ' + value + ' 名' : value + '/' + metric.rankTotal
        if (metric.unit === 'PERCENT') return value.toFixed(2) + '%'
        return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + (metric.unit === 'PEOPLE' ? ' 人' : ' 单')
      }
      return <tr key={id}><td>{label}</td><td>{display('value')}</td><td>{display('peer')}</td><td>{display('rank')}</td>
        <td>{timestamp(metric?.sourceUpdatedAt ?? null)}</td><td>{metric ? timestamp(metric.collectedAt) : '—'}</td>
        <td>{metric ? freshness[metric.freshness] : '—'}</td></tr>
    })}</tbody>
  </table></div>
}

export function HistoryRows({ history }: { history: ChannelHistory }) {
  if (history.status === 'NOT_BOUND') return <p role="status">当前渠道尚未核对门店。</p>
  if (!['AVAILABLE', 'WRITE_FAILED'].includes(history.status)) return <p role="status">历史记录暂不可用，请稍后重试。</p>
  const groups = [{ daily: false, rows: history.live }]
  if (history.platformCode === 'CTRIP') groups.push({ daily: true, rows: history.daily })
  return <>
    {history.status === 'WRITE_FAILED' ? <p role="alert">最近一次记录保存失败，以下历史可能不完整。</p> : null}
    {groups.every(group => !group.rows.length) ? <p role="status">所选日期暂无采集记录。</p> : null}
    {groups.map(({ daily, rows }) => [...rows].reverse().map((row, index) =>
      <details key={(daily ? 'daily-' : 'live-') + row.collectedAt} open={index === 0}>
        <summary>{daily ? '列表曝光日报' : '实时快照'} · 采集于 {timestamp(row.collectedAt)}
          {row.coverage.expected > 0 ? ' · 已读取 ' + row.coverage.success + '/' + row.coverage.expected + ' 项' : ''}</summary>
        <SnapshotTable row={row} daily={daily} history={history} />
      </details>))}
  </>
}

type Scope = { context: HotelContext; platform: HistoryPlatform }
function HistoryQuery({ context, platform, date }: Scope & { date: string }) {
  const [history, setHistory] = useState<ChannelHistory | null>(null)
  const [failed, setFailed] = useState(false)
  const { tenantId, hotelId } = context
  useEffect(() => {
    const controller = new AbortController()
    void loadChannelHistory({ tenantId, hotelId }, platform, date, controller.signal)
      .then(result => { if (!controller.signal.aborted) setHistory(result) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [tenantId, hotelId, platform, date])
  if (failed) return <p role="alert">读取失败，请刷新状态后重试。</p>
  return history ? <HistoryRows history={history} /> : <p role="status">正在读取历史记录…</p>
}

export function ChannelHistoryPanel({ context, platform, title, onClose }: Scope & { title: string; onClose: () => void }) {
  const now = Date.now(), today = businessDay(now)
  const [date, setDate] = useState(today)
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    panel.current?.scrollIntoView({ block: 'start' })
    panel.current?.focus({ preventScroll: true })
  }, [])
  return <section className="cloud-collection-detail channel-history" ref={panel} tabIndex={-1} aria-label="渠道指标历史">
    <div className="cloud-collection-detail-head"><h2>{title} · 指标历史</h2>
      <button type="button" className="quiet-button" onClick={onClose}>收起历史</button></div>
    <div className="cloud-collection-toolbar"><label>数据日期（北京时间）
      <input type="date" max={today} value={date} onChange={event => setDate(event.target.value)} /></label>
      <button className="quiet-button" type="button" onClick={() => setDate(businessDay(now - 86400_000))}>昨日</button>
      <button className="quiet-button" type="button" onClick={() => setDate(today)}>今日</button>
    </div>
    <p>按指标的数据日期查询，时间均为北京时间。{platform === 'CTRIP' ? '携程列表曝光次日更新，选“昨日”可查最近日报。' : ''}</p>
    {date && date <= today ? <HistoryQuery key={[context.tenantId, context.hotelId, platform, date].join(':')}
      context={context} platform={platform} date={date} /> : <p role="status">请选择今天或更早的日期。</p>}
  </section>
}
