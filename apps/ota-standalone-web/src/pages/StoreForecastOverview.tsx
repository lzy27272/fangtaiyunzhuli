import { useEffect, useState } from 'react'
import type { SimulationHotelView } from '../api/business'
import { loadStoreForecasts, type StoreForecast, type TrialChannel } from '../api/storeForecast'
import { Icon, LoadingState, PlatformIcon } from '../components/ConsoleUi'
import { businessErrorMessage } from '../ui/businessDisplay'
import './storeForecastOverview.css'

const previewSize = 3
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Shanghai' })
function time(value?: string | null) {
  return value && Number.isFinite(Date.parse(value)) ? clock.format(new Date(value)) : '—'
}
const number = (value: number | null | undefined, unit: string, digits = 0) =>
  value != null && Number.isFinite(value) ? `${Number(value.toFixed(digits))}${unit}` : '—'

function ChannelCell({ data, platform }: { data?: StoreForecast; platform: TrialChannel['platform'] }) {
  const channel = data?.channels.find(c => c.platform === platform)
  const row = channel?.latest
  const meituan = platform === 'MEITUAN'
  const missing = !data || data.status === 'UNAVAILABLE' ? '无可用记录' : '未接入试验'
  return <td>
    <b className="forecast-mobile-label">{meituan ? '美团' : '携程'}</b>
    {row ? <>
      <span>{number(row.uv, ' 人')}{meituan && row.paid != null && ` · 已付 ${row.paid} 单`}</span>
      <small>{time(row.observedAt)} · {row.orders == null ? (row.n ? '订单待核' : '积累样本') :
        `${meituan ? '预计再付' : '预计全天'} ${number(row.orders, ' 单', 2)}`}</small>
      {channel?.issue && <small className="forecast-caution">{channel.issue}</small>}
    </> : <small>{channel?.issue || (channel ? '等待采样' : missing)}</small>}
  </td>
}

function ForecastRow({ hotel, data, onOpen }: {
  hotel: SimulationHotelView
  data?: StoreForecast
  onOpen: (hotel: SimulationHotelView) => void
}) {
  const pms = data?.pms
  const status = !data ? '缺少记录' : ({
    WARMUP: '预热中', ACTIVE: '试验中', NOT_ENROLLED: '未纳入试验',
    UNAVAILABLE: '暂不可用', ENDED: '试验结束',
  })[data.status]
  const note = pms?.reason || (pms?.predictedPct == null ? '等待有效预测' : null)
  return <tr>
    <th scope="row">
      <button className="text-link" type="button" onClick={() => onOpen(hotel)}
        aria-label={`查看 ${hotel.hotelCode} ${hotel.hotelName} 出租率预测`}>
        {hotel.hotelCode} {hotel.hotelName}<Icon name="chevron" size={15} />
      </button>
      <small>{status}{pms?.observedAt && ` · PMS ${time(pms.observedAt)}`}</small>
    </th>
    <td><b className="forecast-mobile-label">当前出租率</b>{number(pms?.currentPct, '%', 2)}
      {pms?.sold != null && pms.capacity != null && <small>已售 {pms.sold} / {pms.capacity} 间</small>}
    </td>
    <td><b className="forecast-mobile-label">预计 24:00</b>
      <strong>{number(pms?.predictedPct, '%', 2)}</strong>
      {pms?.addRooms != null && <small>净增 {number(pms.addRooms, ' 间', 1)}</small>}
    </td>
    <td><b className="forecast-mobile-label">剩余可售</b>{number(pms?.available, ' 间')}</td>
    <ChannelCell platform="MEITUAN" data={data} />
    <ChannelCell platform="CTRIP" data={data} />
    <td className="forecast-board-note"><small className={note ? 'forecast-caution' : ''}>
      {note ?? `参考 ${pms?.sampleDays} 个营业日`}
    </small></td>
  </tr>
}

export function StoreForecastOverview({ hotels, onOpen }: {
  hotels: SimulationHotelView[]
  onOpen: (hotel: SimulationHotelView) => void
}) {
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof loadStoreForecasts>> | null>(null)
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setError('')
    setSnapshot(null)
    loadStoreForecasts(signal).then(result => {
      if (!signal.aborted) setSnapshot(result)
    }).catch(cause => {
      if (!signal.aborted) setError(businessErrorMessage(cause, '全店预测暂时无法读取，请稍后刷新。'))
    })
    return () => controller.abort()
  }, [hotels, refresh])

  const rows = hotels.map(hotel => ({
    hotel,
    data: snapshot?.stores.find(s => s.tenantId === hotel.tenantId && s.hotelId === hotel.hotelId && s.date === snapshot.date),
  }))
  const sampled = rows.filter(r => r.data?.channels.some(c => c.latest)).length
  const ready = rows.filter(r => r.data?.pms.predictedPct != null).length
  return <section className="forecast-board" aria-labelledby="forecast-board-title">
    <div className="forecast-board-heading">
      <div>
        <h2 id="forecast-board-title">全店出租率预测</h2>
        {snapshot && <p>{snapshot.date} · 北京时间 · {sampled} 家已采样 · {ready} 家有出租率预测</p>}
      </div>
      <div className="forecast-board-actions">
        {snapshot && rows.length > previewSize && <button className="text-link" type="button" aria-expanded={expanded}
          aria-controls="forecast-board-table" onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起门店' : `查看全部 ${rows.length} 家`}<Icon name="chevron" size={15} />
        </button>}
        <button className="quiet-button" type="button" disabled={!snapshot && !error} onClick={() => setRefresh(v => v + 1)}>
          <Icon name="refresh" size={15} />刷新预测
        </button>
      </div>
    </div>
    {error ? <div className="inline-message error" role="alert">{error}</div>
      : !snapshot ? <LoadingState label="正在读取全店预测…" /> : <>
        <div className="forecast-board-table" id="forecast-board-table">
          <table aria-label="全店出租率和渠道采样">
            <thead><tr>
              <th>门店</th><th>当前出租率</th><th>预计 24:00</th><th>剩余可售</th>
              <th><PlatformIcon name="MEITUAN" size={18} /> 美团浏览与支付</th>
              <th><PlatformIcon name="CTRIP" size={18} /> 携程访客与订单</th>
              <th>预测依据</th>
            </tr></thead>
            <tbody>
              {(expanded ? rows : rows.slice(0, previewSize)).map(({ hotel, data }) =>
                <ForecastRow key={`${hotel.tenantId}:${hotel.hotelId}`} hotel={hotel} data={data} onOpen={onOpen} />)}
            </tbody>
          </table>
        </div>
        <div className="forecast-board-footer">
          <small>点击门店名查看分时数据。访客为当天累计，渠道订单分开核对。缺测显示「—」。</small>
        </div>
      </>}
  </section>
}
