import { useEffect, useRef, useState } from 'react'
import type { SimulationHotelView } from '../api/business'
import { loadCompetition } from '../api/competition'
import { Icon } from '../components/ConsoleUi'
import { buildCompetition, reportDates, type Report } from '../domain/competition'
import { CompetitionResults } from './CompetitionResults'
import './competition.css'

const message = {
  PENDING: '暂未收到这一天的竞争圈日报。',
  NOT_READY: '携程还没有提供可核验的当日竞争圈日报。',
  NEEDS_LOGIN: '携程登录已失效，请在采集配置中重新登录并核对门店。',
  UNBOUND: '请在采集配置中核对携程门店后再查看竞争圈。',
  FAILED: '本次采集未通过核验，暂不展示数据。',
  DISABLED: '此门店的携程采集已停用。',
  NOT_CONFIGURED: '此门店尚未配置携程渠道。',
  SUCCESS: '本店或同行数据不完整，暂不展示排名。',
}

function IndicatorHelp() {
  const dialog = useRef<HTMLDialogElement>(null)
  return <>
    <button type="button" className="cb-info" onClick={() => dialog.current?.showModal()}>指标说明</button>
    <dialog ref={dialog} aria-label="竞争圈指标说明">
      <h2>指标说明</h2>
      <p>排名包含本店。同一指标按携程返回的名次展示，并列时保留原名次。成交均价按离店销售额除以离店间夜计算，按有效酒店的均价从高到低排名。</p>
      <p>同行平均排除本店，忽略缺失值。同行成交均价按有效同行的销售额之和除以间夜之和计算。搜索和翻页不会改变排名与均值。</p>
      <p>销售额、间夜、成交均价和预订订单采用后台综合口径。访客、详情转化率和评分分渠道展示。转化率差距按百分点显示，评分差距按分显示，其余差距按对比同行均值的相对变化显示。</p>
      <p>“—”表示缺少可用数据或基数为零。去哪儿访客整列无有效正值时，访客与转化率暂不参与比较。</p>
      <button type="button" className="cb-primary" onClick={() => dialog.current?.close()}>知道了</button>
    </dialog>
  </>
}

const scope = (h: SimulationHotelView) => JSON.stringify([h.tenantId, h.hotelId])

export default function CompetitionPage({ hotels, initialHotelCode }: {
  hotels: SimulationHotelView[]; initialHotelCode?: string
}) {
  const choices = hotels.filter(h => h.lifecycleStatus !== 'DELETED')
  const [selected, setSelected] = useState(() => {
    // The directory does not include per-channel bindings. Prefer the authorized pilot when available.
    const first = initialHotelCode ? choices.find(h => h.hotelCode === initialHotelCode)
      : choices.find(h => h.hotelCode === '002' && h.collectionEnabled)
        ?? choices.find(h => h.collectionEnabled) ?? choices[0]
    return first ? scope(first) : ''
  })
  const [date, setDate] = useState(() => reportDates().latest)
  const [revision, setRevision] = useState(0)
  const [response, setResponse] = useState<{ key: string; report: Report | null }>()
  const hotel = choices.find(h => scope(h) === selected)
  const { latest, yesterday } = reportDates()
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= yesterday
  const key = JSON.stringify([selected, date, revision])
  useEffect(() => {
    if (!hotel || !valid) return
    const controller = new AbortController()
    void loadCompetition(hotel, date, controller.signal)
      .then(report => { if (!controller.signal.aborted) setResponse({ key, report }) })
      .catch(() => { if (!controller.signal.aborted) setResponse({ key, report: null }) })
    return () => controller.abort()
  }, [hotel, date, key, valid])
  const result = response?.key === key ? response.report : undefined
  const comparison = hotel && result ? buildCompetition(result, hotel.hotelName) : null
  const reason = !choices.length ? '暂无已授权门店。'
    : !hotel ? '此门店不在授权列表内，请选择其他门店。'
    : !valid ? '请选择昨天或更早的营业日。'
    : result === undefined ? '正在读取竞争圈日报…'
    : result === null ? '竞争圈日报读取失败，请刷新重试。'
    : result.status === 'PENDING' && date > latest ? '昨日数据将在北京时间 08:00 开始采集。'
    : message[result.status] || message.FAILED

  return <section className="competition-board">
    <div className="cb-toolbar">
      <h1>竞争圈分析</h1>
      <label className="cb-store"><Icon name="hotel" size={19} />
        <select aria-label="门店" value={hotel ? selected : ''} onChange={event => setSelected(event.target.value)}>
          {!hotel && <option value="">选择门店</option>}
          {choices.map(h => <option key={scope(h)} value={scope(h)}>{h.hotelCode} · {h.hotelName}</option>)}
        </select>
      </label>
      <div className="cb-actions">
        <IndicatorHelp />
        <input type="date" aria-label="营业日" value={date} max={yesterday} onChange={event => setDate(event.target.value)} />
        <button className="cb-refresh" aria-label="刷新" title="刷新" type="button" onClick={() => setRevision(n => n + 1)}><Icon name="refresh" /></button>
        {comparison && hotel && <button type="submit" form="cb-export" className="cb-primary">
          <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 3v12m-6-6 6 6 6-6M4 15v5h16v-5"/></svg>导出明细
        </button>}
      </div>
    </div>
    {hotel && comparison && result
      ? <CompetitionResults key={key} data={comparison} code={hotel.hotelCode} date={date} collectedAt={result.collectedAt} historical={result.historical} />
      : <div className="cb-panel cb-empty" role="status"><strong>{reason}</strong>
        <div>每天北京时间 08:00 采集前一营业日。已授权门店的历史日报可按日期查询。</div>
      </div>}
  </section>
}
