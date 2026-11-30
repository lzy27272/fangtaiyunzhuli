import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { HotelContext } from '../api/business'
import {
  loadHourlyForecast,
  saveForecastPriceChange,
  type HourlyForecastCheck,
  type HourlyForecastSlot,
  type HourlyForecastView,
  type HourlyPmsSnapshot,
} from '../api/hourlyForecast'
import { EmptyState, Icon, LoadingState } from '../components/ConsoleUi'
import { businessErrorMessage } from '../ui/businessDisplay'
import { BrowseTrialReport } from './BrowseTrialReport'
import './hourlyForecast.css'

const shanghai = 'Asia/Shanghai'
const hours = (hour: number) => `${String(hour).padStart(2, '0')}:00`
const intervalLabel = (hour: number) => hour > 0 ? `${hours(hour - 1)}–${hours(hour)}` : '00:00 起始快照'
const dateInShanghai = (date: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: shanghai }).format(date)
const localTime = (value?: string | null) => {
  const date = value ? new Date(value) : null
  return date && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('zh-CN', {
    timeZone: shanghai, hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
  }).format(date) : '—'
}
const valueText = (value?: number | null, unit = '', decimals = 1) =>
  typeof value === 'number' && Number.isFinite(value)
    ? `${value.toLocaleString('zh-CN', { maximumFractionDigits: decimals })}${unit}`
    : '—'
const rateText = (value?: number | null) =>
  typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(2)}%` : '—'
const signed = (value?: number | null, unit = '', decimals = 1) =>
  value != null && value > 0 ? `+${valueText(value, unit, decimals)}` : valueText(value, unit, decimals)
const pmsRate = (pms?: HourlyPmsSnapshot | null) => pms && pms.capacity > 0 ? pms.occupancy ?? 100 * pms.sold / pms.capacity : null
const subtract = (first?: number | null, second?: number | null) =>
  typeof first === 'number' && typeof second === 'number' ? first - second : null
const cutoffAt = (date: string, hour: number) => Date.parse(`${date}T00:00:00+08:00`) + hour * 3_600_000
const pmsUnavailable = (slot?: HourlyForecastSlot) => slot?.pmsPreviousBusinessDate
  ? `PMS 营业日仍为 ${slot.pmsPreviousBusinessDate}`
  : '缺少本营业日 PMS 快照'
const pmsSampleLabel = (slot: HourlyForecastSlot) => {
  if (slot.pmsRecoveredForStayDate) return 'PMS 房量已按入住日补齐'
  if (slot.pmsBasisCorrected) return 'PMS 房量已按入住日校正'
  return 'PMS 已保存房量快照'
}
const correctedForecastStatus = '原预测房量口径失效'

const intervalStates: Record<string, string> = {
  CUTOFF_UNAVAILABLE: '00:00 是本营业日起点，首个可比较时段为 00:00–01:00',
  FUNNEL_SNAPSHOT_MISSING: '缺少相邻整点数据',
  FUNNEL_SOURCE_TIME_MISMATCH: '美团源更新时间未覆盖本时段',
  FUNNEL_COUNTER_REVISED: '美团累计值回调，暂不计算本时段',
  NO_BROWSE_BASE: '本时段新增浏览为 0，下单转化率留空',
  FUNNEL_CONVERSION_UNVERIFIED: '本时段转化待核对',
}
const browseBasis: Record<string, string> = {
  OBSERVED_BROWSE: '按历史浏览曲线估算剩余浏览',
  BOOKING_SHARE_PROXY: '暂用历史预订时段分布估算剩余浏览',
  OBSERVED_BROWSE_MATCHED_WEATHER: '按可比天气的历史浏览曲线估算',
}
const modelLabels: Record<string, string> = {
  historical: '历史同小时转化率',
  latest: '最新时段转化率',
  weather: '最新时段 + 天气',
}
const inputLabels: Record<string, string> = {
  OTA_HOURLY_MEITUAN_PERIOD_UNVERIFIED: '美团统计范围校验未通过，该读数已排除出计算',
  MEITUAN_DATA_FORECAST_LIVE_RESPONSE_MISSING: '美团未返回可核实的今日实时读数',
  MEITUAN_DATA_FORECAST_COUNT_UNVERIFIED: '美团今日实时计数校验未通过',
  MEITUAN_DATA_FORECAST_PAID_UNAVAILABLE: '美团暂未提供今日实时支付单数',
  OTA_HOURLY_SOURCE_TIME_UNVERIFIED: '美团来源日期或更新时间待核对',
  OTA_HOURLY_PLATFORM_UNAVAILABLE: '美团整点采集暂不可用',
  OTA_CLOUD_IN_USE: '当前美团工作台正用于登录或核对，等待下一次采集',
}

const roomNightIssues: Record<string, string> = {
  MEITUAN_DATA_ROOM_NIGHTS_CARD_MISSING: '平台间夜指标缺项',
  MEITUAN_DATA_ROOM_NIGHTS_CARD_EMPTY: '平台间夜指标未给数值',
  MEITUAN_DATA_ROOM_NIGHTS_CARD_DUPLICATE: '平台间夜指标重复',
  MEITUAN_DATA_ROOM_NIGHTS_CARD_SCHEMA_UNVERIFIED: '间夜指标口径待核对',
  MEITUAN_DATA_ROOM_NIGHTS_CARD_VALUE_UNVERIFIED: '间夜数值待核对',
  MEITUAN_DATA_ROOM_NIGHTS_CUTOFF_UNVERIFIED: '平台更新时间不在整点范围',
}

function weatherSources(attributions?: string[]) {
  return (attributions ?? []).flatMap((link) => {
    try {
      const url = new URL(link)
      return url.protocol === 'https:' && !url.username && !url.password ? [url] : []
    } catch {
      return []
    }
  })
}

function ForecastPriceDialog({ context, businessDate, onSaved }: {
  context: HotelContext
  businessDate: string
  onSaved: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const saving = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving.current) return
    const fields = new FormData(event.currentTarget)
    const roomType = String(fields.get('roomType') ?? '').trim()
    const oldPrice = Number(fields.get('oldPrice'))
    const newPrice = Number(fields.get('newPrice'))
    const time = String(fields.get('time') ?? '')
    const maxPrice = 99999
    if (!roomType || !/^\d{2}:\d{2}$/.test(time) || !Number.isFinite(oldPrice) ||
      !Number.isFinite(newPrice) || oldPrice <= 0 || newPrice <= 0 || oldPrice > maxPrice || newPrice > maxPrice) {
      setError('请填写房型、有效的调价金额和平台生效时间。')
      return
    }
    if (oldPrice === newPrice) { setError('调价前后的金额相同，请检查记录。'); return }
    saving.current = true
    setBusy(true)
    setError('')
    try {
      await saveForecastPriceChange(context, { roomType, oldPrice, newPrice, effectiveAt: `${businessDate}T${time}:00+08:00` })
      dialog.current?.close()
      onSaved()
    } catch (cause) {
      setError(businessErrorMessage(cause, '调价记录保存失败，请重试'))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return <>
    <button className="quiet-button" type="button" onClick={() => {
      form.current?.reset()
      setError('')
      dialog.current?.showModal()
    }}>记录调价</button>
    <dialog className="hourly-price-dialog" ref={dialog} aria-labelledby="hourly-price-title"
      onCancel={(event) => { if (saving.current) event.preventDefault() }}>
      <form ref={form} onSubmit={(event) => void record(event)}>
        <h3 id="hourly-price-title">记录调价</h3>
        <p>009 归来 · 美团 · {businessDate}。填写平台实际生效时间。</p>
        <label>房型<input name="roomType" maxLength={40} disabled={busy} required /></label>
        <div className="hourly-price-pair">
          <label>原价（元）<input name="oldPrice" type="number" step="0.01" min="0.01" max="99999" disabled={busy} required /></label>
          <label>新价（元）<input name="newPrice" type="number" step="0.01" min="0.01" max="99999" disabled={busy} required /></label>
        </div>
        <label>平台生效时间（北京时间）<input name="time" type="time" disabled={busy} required /></label>
        {error ? <div className="inline-message error" role="alert">{error}</div> : null}
        <div className="hourly-controls">
          <button className="quiet-button" type="button" disabled={busy} onClick={() => dialog.current?.close()}>取消</button>
          <button className="primary-button" type="submit" disabled={busy}>{busy ? '保存中…' : '保存记录'}</button>
        </div>
      </form>
    </dialog>
  </>
}

function NextCheck({ slot, closingCheck }: { slot?: HourlyForecastSlot; closingCheck?: HourlyForecastCheck | null }) {
  const check = closingCheck ?? slot?.nextCheck
  const hour = check?.hour ?? slot?.hour
  const actualPaid = check?.actualPaid ?? (hour === slot?.hour ? slot?.interval?.paid : null)
  return <section className="hourly-card">
    <div className="hourly-row"><h3>上一轮对账</h3>{hour ? <small>{intervalLabel(hour)}</small> : null}</div>
    {hour ? <>
      <div className="hourly-scroll" tabIndex={0} role="region" aria-label="美团上一时段预测与实绩">
        <table>
          <thead><tr><th scope="col">指标</th><th scope="col">上一轮预测</th><th scope="col">实际新增</th><th scope="col">偏差（预测−实际）</th></tr></thead>
          <tbody>
            <tr><th scope="row">美团支付订单</th><td>{valueText(check?.predictedPaid, ' 单', 2)}</td>
              <td>{valueText(actualPaid, ' 单')}</td><td>{signed(check?.errorPaid, ' 单', 2)}</td></tr>
            <tr><th scope="row">美团当晚净售</th><td>{valueText(check?.predictedRooms, ' 间', 2)}</td>
              <td>{valueText(check?.actualRooms, ' 间')}</td><td>{signed(check?.errorRooms, ' 间', 2)}</td></tr>
          </tbody>
        </table>
      </div>
      {check?.predictedPaid == null && actualPaid != null ? <p>该时段未保存支付预测，暂无支付偏差。</p> : null}
      {check?.predictedPaid != null && actualPaid == null ? <p>该时段缺少可核验的支付增量，暂无支付偏差。</p> : null}
      {check?.actualRooms == null ? <p>该时段缺少可核验的美团当晚净售实绩，实际新增房量和净售偏差暂为空。</p> : null}
    </> : <p>等待首个时段结束后核对实际新增。</p>}
  </section>
}

function LatestCaptureStatus({ slot, latestMeituan, latestRoomNights }: {
  slot: HourlyForecastSlot
  latestMeituan: HourlyForecastSlot['current']
  latestRoomNights: HourlyForecastSlot['roomNights']
}) {
  const complete = slot.inputStatus === 'READY' && slot.forecast?.expectedOccupancy != null
  const hasSnapshot = Boolean(slot.current || slot.pms || slot.roomNights)
  return <div className="hourly-card hourly-capture-status" role="status">
    <div className="hourly-row">
      <h3>{hours(slot.hour)} 整点 · {slot.pmsBasisCorrected ? correctedForecastStatus
        : complete ? '预测已生成' : hasSnapshot ? '已保存快照，预测待补齐' : '已记录本轮采集状态'}</h3>
      {slot.issuedAt ? <small>记录时间 {localTime(slot.issuedAt)}</small> : null}
    </div>
    <p>美团：{slot.current ? '本轮已保存累计快照' : '本轮暂无可用快照'}
      {'　·　'}{slot.pms ? `${pmsSampleLabel(slot)}，采样于 ${localTime(slot.pms.observedAt)}` : pmsUnavailable(slot)}</p>
    {latestMeituan ? <p>最近美团累计（平台更新 {localTime(latestMeituan.sourceAt)}） · 曝光 {valueText(latestMeituan.exposure)}
      {' · '}浏览 {valueText(latestMeituan.browse)} · 支付 {valueText(latestMeituan.paid, ' 单')}</p> : null}
    {latestRoomNights ? <p>美团基础经营累计（平台更新 {localTime(latestRoomNights.sourceAt)}） · 销售 {valueText(latestRoomNights.sold, ' 间夜')}
      {' · '}入住 {valueText(latestRoomNights.stayed, ' 间夜')} · 差额 {signed(latestRoomNights.sold - latestRoomNights.stayed, ' 间夜')}</p> : null}
  </div>
}

function HourlyFunnelTable({ view }: { view: HourlyForecastView }) {
  const [recentOnly, setRecentOnly] = useState(false)
  const now = Date.now()
  const elapsedHours = Math.max(0, Math.min(24, Math.floor((now - cutoffAt(view.businessDate, 0)) / 3_600_000)))
  const allHours = Array.from({ length: elapsedHours }, (_, index) => index + 1)
  const shownHours = recentOnly ? allHours.slice(-2) : allHours
  const slotsByHour = new Map(view.slots.map((item) => [item.hour, item]))
  const latestHour = Math.max(0, ...view.slots.map((slot) => slot.hour))
  const latest = slotsByHour.get(latestHour)
  const prior = slotsByHour.get(latestHour - 1)
  const gapExposure = subtract(latest?.interval?.exposureRate, prior?.interval?.exposureRate)
  const gapPaid = subtract(latest?.interval?.paidRate, prior?.interval?.paidRate)
  const hasClosingComparison = Boolean(view.closingInterval || view.closingRoomNightInterval)
  const roomNightGapTotals = view.roomNightGapTotals?.filter((total) =>
    total.toHour >= shownHours[0] && total.fromHour < elapsedHours) ?? []
  return <section className="hourly-card">
    <div className="hourly-row">
      <div><h3>各时段采集与预测</h3>
        {shownHours.length ? <small>{view.businessDate} · 显示 {hours(shownHours[0] - 1)}–{hours(elapsedHours)}，共 {shownHours.length} 段</small> : null}
      </div>
      {elapsedHours > 2 ? <button className="quiet-button hourly-funnel-toggle" type="button"
        aria-controls="hourly-funnel-table" onClick={() => setRecentOnly(!recentOnly)}>
        {recentOnly ? '查看全部已到时段' : elapsedHours === 24 ? '仅看收盘两段' : '切到最近两段'}
      </button> : null}
    </div>
    {shownHours.length ? <>
      <p id="hourly-funnel-help">表内可上下滚动查看各时段，左右滚动查看全部指标。</p>
      <div id="hourly-funnel-table" className="hourly-scroll hourly-funnel-table"
        tabIndex={0} role="region" aria-label="各时段采集与预测数据" aria-describedby="hourly-funnel-help">
        <table>
          <thead><tr><th scope="col">时段</th><th scope="col">曝光</th><th scope="col">浏览</th><th scope="col">实际支付</th>
            <th scope="col">曝光→浏览</th><th scope="col">浏览→支付</th><th scope="col">漏斗采集</th>
            <th scope="col">PMS 房量</th><th scope="col">预计 24:00 出租率</th>
            <th scope="col">预计支付</th><th scope="col">支付偏差</th>
            <th scope="col">预计净售</th><th scope="col">实际净售</th><th scope="col">净售偏差</th>
            <th scope="col">销售间夜增量</th><th scope="col">入住间夜增量</th><th scope="col">间夜差额变化</th><th scope="col">间夜状态</th>
          </tr></thead>
          <tbody>{shownHours.map((hour) => {
            const closing = hour === 24
            const item = slotsByHour.get(hour)
            const interval = closing ? view.closingInterval : item?.interval
            const roomNightInterval = closing ? view.closingRoomNightInterval : item?.roomNightInterval
            const check = closing ? view.closingCheck : item?.nextCheck
            const waiting = now - cutoffAt(view.businessDate, hour) < 20 * 60_000
            const actualPaid = check?.actualPaid ?? interval?.paid
            const predictedRooms = check?.predictedRooms ?? slotsByHour.get(hour - 1)?.forecast?.nextHourRooms
            const importedRooms = view.roomActivity?.[hour]
            const actualRooms = importedRooms === undefined ? check?.actualRooms : importedRooms
            const pms = closing ? view.close.midnight : item?.pms
            let funnelStatus = '缺少整点记录'
            if (closing) {
              funnelStatus = interval ? '日终汇总对照' : actualPaid != null ? '支付已核对' : '待核对美团日终汇总'
            } else if (interval?.status === 'READY') funnelStatus = '已采集'
            else if (interval?.status && intervalStates[interval.status]) funnelStatus = intervalStates[interval.status]
            else if (!item && waiting) funnelStatus = '等待本轮采集'
            const priorRoomNights = slotsByHour.get(hour - 1)?.roomNights
            let roomNightStatus = '缺少相邻整点快照'
            if (roomNightInterval) roomNightStatus = closing ? '日终汇总对照' : '已计算'
            else if (closing) roomNightStatus = '待核对日终间夜'
            else if (item?.roomNights) roomNightStatus = priorRoomNights ? '快照时间待核对' : '缺上一整点快照'
            else if (item?.roomNightsIssue) roomNightStatus = roomNightIssues[item.roomNightsIssue] ?? '本轮间夜未读到'
            else if (!item && waiting) roomNightStatus = '等待本轮间夜采集'
            else if (priorRoomNights) roomNightStatus = '缺本轮间夜快照'
            let forecastStatus = valueText(item?.forecast?.expectedOccupancy, '%', 2)
            if (closing) forecastStatus = '已收盘'
            else if (item?.forecast?.expectedOccupancy == null) {
              if (item?.pmsRecoveredForStayDate) forecastStatus = '当时未生成'
              else if (item?.pmsBasisCorrected) forecastStatus = correctedForecastStatus
              else if (!pms) forecastStatus = !item && waiting ? '等待预测' : '待本营业日 PMS'
              else if (interval?.paidRate == null) forecastStatus = '待有效转化率'
              else if (item?.forecast?.missing?.includes('ROOM_ORDER_CALIBRATION_INSUFFICIENT')) forecastStatus = '待房量校准'
              else if (item?.forecast?.missing?.includes('BROWSE_HISTORY_INSUFFICIENT')) forecastStatus = '待浏览参考数据'
              else forecastStatus = '本轮未生成'
            }
            return <tr key={hour}>
              <th scope="row">{intervalLabel(hour)}</th>
              <td>{valueText(interval?.exposure)}</td><td>{valueText(interval?.browse)}</td><td>{valueText(actualPaid)}</td>
              <td>{rateText(interval?.exposureRate)}</td><td><strong>{rateText(interval?.paidRate)}</strong></td>
              <td className="hourly-funnel-status">{funnelStatus}</td>
              <td className={pms ? undefined : 'hourly-funnel-status'}
                title={pms && (item?.pmsRecoveredForStayDate || item?.pmsBasisCorrected) ? `${pmsSampleLabel(item)}，采样于 ${localTime(pms.observedAt)}` : undefined}>{pms
                ? `已售 ${valueText(pms.sold)}/${valueText(pms.capacity)} 间${closing ? ` · ${localTime(pms.observedAt)}`
                  : item?.pmsRecoveredForStayDate ? ' · 已回补' : item?.pmsBasisCorrected ? ' · 已校正' : ''}`
                : closing ? '缺午夜 PMS 快照' : !item && waiting ? '等待采集' : pmsUnavailable(item)}</td>
              <td className={item?.forecast?.expectedOccupancy == null ? 'hourly-funnel-status' : undefined}>{forecastStatus}</td>
              <td>{valueText(check?.predictedPaid, '', 2)}</td><td>{signed(check?.errorPaid, '', 2)}</td>
              <td>{valueText(predictedRooms, '', 2)}</td>
              <td className={actualRooms == null ? 'hourly-funnel-status' : undefined}>
                {actualRooms == null ? !item && waiting && !closing ? '待采集' : '待订单核验' : valueText(actualRooms)}
              </td>
              <td>{signed(subtract(predictedRooms, actualRooms), '', 2)}</td>
              <td>{signed(roomNightInterval?.sold)}</td><td>{signed(roomNightInterval?.stayed)}</td><td>{signed(roomNightInterval?.gapChange)}</td>
              <td className="hourly-funnel-status">{roomNightStatus}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
      {roomNightGapTotals.map((total) => <p key={total.toHour}>
        {hours(total.fromHour)}–{hours(total.toHour)} 间夜合计（平台快照 {localTime(total.fromAt)} → {localTime(total.toAt)}）：
        销售 {signed(total.sold, ' 间夜')}、入住 {signed(total.stayed, ' 间夜')}、差额变化 {signed(total.gapChange, ' 间夜')}。
        该区间缺少中间整点快照，无法细分到每小时。
      </p>)}
      {hasClosingComparison ? <p>23:00–24:00 为美团日终汇总与 23:00 整点采集的对照。</p> : null}
      <p>实际净售按下单时段归属，统计当晚已入住或已离店的有效订单房间数，未确认入住的时段待核验。间夜差额变化为销售间夜增量减入住间夜增量。</p>
      {elapsedHours < 24 && (gapExposure != null || gapPaid != null) ? <p>比上一时段，曝光→浏览 {signed(gapExposure, ' 个百分点')}，浏览→支付 {signed(gapPaid, ' 个百分点')}。</p> : null}
    </> : <p id="hourly-funnel-table">等待首个小时结束后的整点采集。</p>}
  </section>
}

function LatestForecast({ view, context, canConfigure, onSaved }: {
  view: HourlyForecastView
  context: HotelContext
  canConfigure: boolean
  onSaved: () => void
}) {
  const slots = [...view.slots].filter((item) => item.hour < 24).sort((a, b) => b.hour - a.hour)
  const slot = slots[0]
  const latestMeituan = slots.find((item) => item.current)?.current ?? null
  const latestRoomNights = slots.find((item) => item.roomNights)?.roomNights ?? null
  const prior = slot ? slots.find((item) => item.hour === slot.hour - 1) : undefined
  const closingCheck = Date.now() >= cutoffAt(view.businessDate, 24) ? view.closingCheck : null
  const { forecast, interval, pms, weather } = slot ?? {}
  const availability = pms?.available != null && pms.sold + pms.available > pms.capacity
    ? `PMS 报表可售 ${valueText(pms.available, ' 间')}（待核对），预测增量上限 ${valueText(pms.capacity - pms.sold, ' 间')}`
    : `剩余可售 ${valueText(pms?.available, ' 间')}`
  const change = view.priceChanges.length ? [...view.priceChanges].sort((a, b) => Date.parse(b.effectiveAt) - Date.parse(a.effectiveAt))[0] : null
  const missing = forecast?.missing ?? []
  const missingHours: string[] = []
  if (slot && slot.hour > 0 && !prior?.current) missingHours.push(hours(slot.hour - 1))
  if (slot && !slot.current) missingHours.push(hours(slot.hour))
  let conversionStatus = '等待首个可计算的时段'
  if (slot && interval?.paidRate != null) {
    conversionStatus = `本轮以 ${intervalLabel(slot.hour)} 下单转化率 ${rateText(interval.paidRate)} 为依据`
  } else if (missingHours.length) {
    conversionStatus = `缺少 ${missingHours.join(' 和 ')} 的有效美团整点快照，暂无法计算时段转化率`
  } else if (interval?.status && intervalStates[interval.status]) {
    conversionStatus = intervalStates[interval.status]
  }
  const calibrationPending = slot && forecast?.expectedOccupancy == null
    && !slot.pmsBasisCorrected
    && (view.capabilities.roomCalibrationConfigured === false || missing.includes('ROOM_ORDER_CALIBRATION_INSUFFICIENT'))
  const hasPriceMix = Boolean(slot?.priceChangesInInterval?.length || forecast?.confidence === 'PRICE_CHANGED_DURING_INTERVAL')
  const weatherLinks = weatherSources(weather?.attributions)
  const check = view.operatingCheck
  const operatingCheck = slot && check?.hour === slot.hour && Number.isFinite(Date.parse(check.cutoffAt))
    && dateInShanghai(new Date(check.cutoffAt)) === view.businessDate ? check : null
  const reference = operatingCheck?.reference && operatingCheck.reference.date < view.businessDate
    ? operatingCheck.reference : null
  const exposureChange = operatingCheck && reference && reference.exposure > 0
    ? (operatingCheck.funnel.exposure - reference.exposure) / reference.exposure * 100 : null
  return <>
    {slot ? <LatestCaptureStatus slot={slot} latestMeituan={latestMeituan} latestRoomNights={latestRoomNights} /> : null}
    <div className="hourly-grid hourly-hero">
      <section className="hourly-card hourly-primary">
        <div className="hourly-headline">
          <div><h3>24:00 出租率（美团情景）</h3><strong>{valueText(forecast?.expectedOccupancy, '%')}</strong>
            <p>{forecast?.expectedSold != null && pms ? `预计已售 ${valueText(forecast.expectedSold)} / ${valueText(pms.capacity)} 间`
              : slot?.pmsBasisCorrected ? correctedForecastStatus : slot?.pmsRecoveredForStayDate ? '当时未生成预测' : '本轮暂无预测'}</p>
          </div>
          <div><h3>美团今晚预计新增</h3><strong>{signed(forecast?.remainingRooms, ' 间')}</strong></div>
        </div>
        <p className="hourly-pms">{pms
          ? `PMS 实测 ${valueText(pms.sold)} / ${valueText(pms.capacity)} 间 · 出租率 ${valueText(pmsRate(pms), '%')} · ${availability} · 更新 ${localTime(pms.observedAt)}`
          : pmsUnavailable(slot)}</p>
      </section>
      <section className="hourly-card">
        <h3>剩余时段预测 {slot ? <small>{hours(slot.hour)}–24:00</small> : null}</h3>
        <dl className="hourly-kpi-triplet hourly-flow">
          <div><dt>预计浏览</dt><dd>{valueText(forecast?.remainingBrowse, ' 人')}</dd></div>
          <div><dt>预计支付</dt><dd>{valueText(forecast?.remainingPaid, ' 单')}</dd></div>
          <div><dt>当晚净售</dt><dd>{valueText(forecast?.remainingRooms, ' 间')}</dd></div>
        </dl>
        {slot && forecast?.nextHourRooms != null ? <p>{hours(slot.hour)}–{hours(slot.hour + 1)} 预计净售 {valueText(forecast.nextHourRooms, ' 间', 2)}。</p> : null}
        <p>{conversionStatus}。</p>
        {forecast?.browseBasis && browseBasis[forecast.browseBasis] ? <p>{browseBasis[forecast.browseBasis]}。</p> : null}
        {operatingCheck ? <>
          <p><strong>PMS 当前距满房 {valueText(operatingCheck.roomsToFull, ' 间')}</strong>
            {operatingCheck.sellableToFull != null ? `，按 PMS 报表最多可补 ${valueText(operatingCheck.sellableToFull, ' 间')}` : ''}。
            {operatingCheck.remainingRoomGap != null
              ? `叠加美团预计新增后仍差 ${valueText(operatingCheck.remainingRoomGap, ' 间')}。情景未计入其他渠道后续订单。`
              : '美团情景缺少可核验的房量预测。'}</p>
          {operatingCheck.paidOrdersNeeded != null && operatingCheck.paidOrdersNeeded > 0 ? <p>若仅靠美团补足当前差额，估算还需新增支付
            {' '}{valueText(operatingCheck.paidOrdersNeeded, ' 单')}
            {operatingCheck.requiredPaidRate != null ? `。按预计剩余浏览，所需支付转化率为 ${rateText(operatingCheck.requiredPaidRate)}` : ''}。
            {operatingCheck.requiredPaidRate != null && operatingCheck.requiredPaidRate > 100
              ? '所需转化率超过 100%，当前预计浏览无法单独补足该差额。' : ''}</p> : null}
          {operatingCheck.lowSample || operatingCheck.browseProxy ? <p>
            {operatingCheck.lowSample ? '本时段样本较少，情景试算仅供观察。' : ''}
            {operatingCheck.browseProxy ? '剩余浏览采用历史预订时段分布代理估算。' : ''}
          </p> : null}
          <p><strong>{view.businessDate} 截至 {hours(operatingCheck.hour)} 累计漏斗</strong>
            {' '}（平台更新 {localTime(operatingCheck.cutoffAt)}）：曝光 {valueText(operatingCheck.funnel.exposure)}、
            浏览 {valueText(operatingCheck.funnel.browse)}（曝光→浏览 {rateText(operatingCheck.funnel.exposureRate)}）、
            支付 {valueText(operatingCheck.funnel.paid)} 单（浏览→支付 {rateText(operatingCheck.funnel.paidRate)}）。</p>
          {reference ? <p><strong>最近参考日 {reference.date} 同一截止小时</strong> · 曝光 {valueText(reference.exposure)}、
            浏览 {valueText(reference.browse)}（曝光→浏览 {rateText(reference.exposureRate)}）、
            支付 {valueText(reference.paid)} 单（浏览→支付 {rateText(reference.paidRate)}）。
            已有 {valueText(operatingCheck.comparableDays)} 个同一截止小时的历史日。</p>
            : <p>暂无同截止小时的历史可比日。</p>}
          {reference ? <p>较参考日，曝光 {signed(exposureChange, '%')}，曝光到浏览 {signed(subtract(operatingCheck.funnel.exposureRate, reference.exposureRate), ' 个百分点', 2)}，
            浏览到支付 {signed(subtract(operatingCheck.funnel.paidRate, reference.paidRate), ' 个百分点', 2)}。</p> : null}
          <p>{operatingCheck.lowSample || operatingCheck.comparableDays < 3 ? '参考样本少，差异仅供排查。' : ''}
            曝光下降先查渠道可售、搜索曝光和活动状态。浏览转化下降查首图、标题和展示价。支付转化下降查房型库存、含税总价和预订条件。</p>
        </> : null}
        {slot?.current && slot.hour > 0 && missing.includes('BROWSE_HISTORY_INSUFFICIENT')
          ? <p>待取得有效的 24 小时预订占比或积累可比的历史浏览记录。</p> : null}
        {calibrationPending ? <p>{view.capabilities.roomCalibrationConfigured === false
          ? '美团当晚净售数据源尚未接入，暂无法将预计支付单数换算为净售间数。'
          : '待积累可核对的支付订单和当晚净售配对记录。'}</p> : null}
        {slot?.pmsBasisCorrected ? <p>原预测使用了校正前的 PMS 房量，已从预测对账中排除。</p> : null}
        {slot && inputLabels[slot.inputStatus] ? <p role="status">{inputLabels[slot.inputStatus]}。</p> : null}
      </section>
    </div>
    <HourlyFunnelTable view={view} />
      <section className="hourly-card hourly-context">
        <div className="hourly-row"><h3>调价与天气</h3>
          {canConfigure ? <ForecastPriceDialog context={context} businessDate={view.businessDate} onSaved={onSaved} /> : null}
        </div>
        <div>
          {change ? <strong>{localTime(change.effectiveAt)}　美团{change.roomType}　¥{valueText(change.oldPrice)} → ¥{valueText(change.newPrice)}</strong> : <strong>暂无调价记录</strong>}
          {hasPriceMix ? <p>本时段包含调价，下一轮核对完整生效时段。</p> :
            change ? <p>对比最近时段的转化、净售和销售额。</p> : null}
          {forecast?.confidence === 'LOW_SAMPLE' ? <p>最新时段样本较少，保留原始计数以便复核。</p> : null}
          {view.priceChanges.length > 1 ? <details>
            <summary>查看当日调价记录（{view.priceChanges.length}）</summary>
            <ul>{[...view.priceChanges].sort((a, b) => Date.parse(b.effectiveAt) - Date.parse(a.effectiveAt)).map((item) => <li key={item.id}>{localTime(item.effectiveAt)} · {item.roomType} · ¥{valueText(item.oldPrice)} → ¥{valueText(item.newPrice)}</li>)}</ul>
          </details> : null}
        </div>
        <div>
          <strong>贵阳 {weather?.condition || weather?.temperature != null ? `${localTime(weather.observedAt)} ${weather.condition ?? ''} ${valueText(weather.temperature, '°C')}` : '暂无实况'}</strong>
          <p>{weather?.asOf ? `本轮记录了 ${localTime(weather.asOf)} 可获得的天气信息。` :
            view.capabilities.weatherConfigured ? '等待该时段的天气数据。' : '天气数据源待配置。'}</p>
          {weather?.remainingRain === true ? <p>剩余时段有降雨预报，保存为回测变量。</p> : null}
          {weatherLinks.length ? <div className="hourly-attributions">天气来源：
            {weatherLinks.map((url) => <a key={url.href} href={url.href} target="_blank" rel="noopener noreferrer">{url.hostname}</a>)}
          </div> : null}
        </div>
      </section>
    <NextCheck slot={slot} closingCheck={closingCheck} />
    <p className="hourly-disclaimer">预计出租率以 PMS 全渠道当前已售为基数，加上剩余时段的美团预计净售。</p>
  </>
}

function CloseForecastChart({ slots, final }: { slots: HourlyForecastSlot[]; final: HourlyPmsSnapshot | null }) {
  const points = slots.flatMap((slot) => typeof slot.forecast?.expectedSold === 'number' ? [{ hour: slot.hour, sold: slot.forecast.expectedSold }] : [])
  if (!points.length) return null
  const allValues = final ? [...points.map((point) => point.sold), final.sold] : points.map((point) => point.sold)
  const low = Math.max(0, Math.floor(Math.min(...allValues)) - 1)
  const high = Math.max(low + 3, Math.ceil(Math.max(...allValues)) + 1)
  const xMin = points[0].hour
  const xMax = Math.max(xMin + 1, final ? 24 : points[points.length - 1].hour)
  const x = (hour: number) => 43 + (hour - xMin) * 590 / (xMax - xMin)
  const y = (sold: number) => 123 - 99 * (sold - low) / (high - low)
  const yLabels = [low, Math.round((low + high) / 2), high]
  const xLabels = [...new Set([xMin, ...points.filter((_, index) => index % Math.ceil(points.length / 6) === 0).map((point) => point.hour), xMax])]
    .filter((hour, index, list) => index === 0 || hour - list[index - 1] >= Math.max(1, Math.ceil((xMax - xMin) / 10)))
  const path = points.map((point, index) => {
    const start = index === 0 || points[index - 1].hour !== point.hour - 1
    return `${start ? 'M' : 'L'}${x(point.hour)},${y(point.sold)}`
  }).join(' ')
  return <figure className="hourly-chart">
    <figcaption><span>● 各整点预计售房</span>{final ? <span>┄ 最终售房 {valueText(final.sold, ' 间')}</span> : null}</figcaption>
    <svg viewBox="0 0 660 156" role="img" aria-label="各整点预测售房量变化，精确数值在下方表格">
      {yLabels.map((label) => <g key={label}><line x1="43" x2="634" y1={y(label)} y2={y(label)} stroke="#dce6e0" />
        <text x="33" y={y(label) + 4} textAnchor="end">{label}</text></g>)}
      {final ? <line x1="43" x2="634" y1={y(final.sold)} y2={y(final.sold)} stroke="#526863" strokeWidth="1.7" strokeDasharray="6 4" /> : null}
      <path d={path}
        fill="none" stroke="#0a674c" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {points.map((point) => <circle key={point.hour} cx={x(point.hour)} cy={y(point.sold)} r="3.8" fill="#fff" stroke="#0a674c" strokeWidth="2" />)}
      {xLabels.map((hour) => <text key={hour} x={x(hour)} y="146" textAnchor="middle">{hours(hour)}</text>)}
    </svg>
  </figure>
}

function CloseReview({ view }: { view: HourlyForecastView }) {
  const { midnight, final } = view.close
  const slots = [...view.slots].sort((a, b) => a.hour - b.hour).filter((slot) => slot.hour > 0 && slot.hour < 24)
  const last = [...slots].reverse().find((slot) => slot.forecast?.expectedSold != null)
  const lastCheck = slots[slots.length - 1]
  return <>
    <div className="hourly-close-cards">
      <section className="hourly-card"><h3>24:00 收盘快照</h3><strong>{valueText(midnight?.sold, ' 间')}</strong><p>{midnight ? `出租率 ${valueText(pmsRate(midnight), '%')} · 数据 ${localTime(midnight.observedAt)}` : '等待当天收盘快照'}</p></section>
      <section className="hourly-card"><h3>最终出租率</h3><strong>{valueText(pmsRate(final), '%')}</strong><p>{final ? `最终售房 ${valueText(final.sold)} / ${valueText(final.capacity)} 间 · 数据 ${localTime(final.observedAt)}` : '等待次日数据核定'}</p></section>
      <section className="hourly-card"><h3>{last ? `${hours(last.hour)} 预测误差` : '预测误差'}</h3>
        <strong>{signed(subtract(last?.forecast?.expectedSold, final?.sold), ' 间')}</strong>
        <p>出租率偏差 {signed(subtract(last?.forecast?.expectedOccupancy, pmsRate(final)), ' 个百分点')}</p></section>
    </div>
    <HourlyFunnelTable view={view} />
    <div className="hourly-grid hourly-details">
      <section className="hourly-card">
        <h3>各整点对收盘的预测</h3>
        <CloseForecastChart slots={slots} final={final} />
        {slots.length > 0 ? <div className="hourly-scroll hourly-close-table" tabIndex={0} role="region" aria-label="逐小时预测与实际误差">
          <table>
            <thead><tr><th scope="col">预测时间</th><th scope="col">预计售房</th><th scope="col">售房误差</th><th scope="col">预计出租率</th><th scope="col">出租率误差</th></tr></thead>
            <tbody>{slots.map((slot) => <tr key={slot.hour}>
              <th scope="row">{hours(slot.hour)}</th>
              <td>{slot.pmsBasisCorrected ? correctedForecastStatus : slot.pmsRecoveredForStayDate ? '当时未生成' : valueText(slot.forecast?.expectedSold, ' 间')}</td>
              <td>{signed(subtract(slot.forecast?.expectedSold, final?.sold), ' 间')}</td>
              <td>{valueText(slot.forecast?.expectedOccupancy, '%')}</td>
              <td>{signed(subtract(slot.forecast?.expectedOccupancy, pmsRate(final)), ' 个百分点')}</td>
            </tr>)}</tbody>
          </table>
        </div> : <p>此营业日暂无整点记录。</p>}
        <p>误差为当时预测减去最终核定值。</p>
      </section>
      <section className="hourly-card">
        <h3>预测方法比较</h3>
        {view.metrics?.pairedSamples ? <>
          <p>{view.metrics.pairedDays} 个可比营业日 · {view.metrics.pairedSamples} 组同日同整点配对</p>
          <div className="hourly-scroll" tabIndex={0} role="region" aria-label="预测方法误差对照">
            <table>
              <thead><tr><th scope="col">方法</th><th scope="col">售房平均绝对误差</th><th scope="col">出租率平均绝对误差</th></tr></thead>
              <tbody>{view.metrics.models.filter((model) => modelLabels[model.key]).map((model) => <tr key={model.key}>
                <th scope="row">{modelLabels[model.key]}</th>
                <td>{valueText(model.maeRooms, ' 间', 2)}</td><td>{valueText(model.maeOccupancy, ' 个百分点', 2)}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <p>天气模型须经后续日期的配对比较验证。</p>
        </> : <p>等待足够的同日同整点预测和最终核定数据。</p>}
      </section>
    </div>
    <NextCheck slot={lastCheck} closingCheck={view.closingCheck} />
  </>
}

export function HourlyForecastPanel({ context, canConfigure }: { context: HotelContext; canConfigure: boolean }) {
  const [mode, setMode] = useState<'forecast' | 'review' | 'trial'>('forecast')
  const [date, setDate] = useState('')
  const [view, setView] = useState<HourlyForecastView | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((value) => value + 1), [])
  const { tenantId, hotelId } = context

  useEffect(() => {
    const controller = new AbortController()
    let request = 0
    const pull = (interactive = false) => {
      const sequence = ++request
      if (interactive) setLoading(true)
      void loadHourlyForecast({ tenantId, hotelId }, date || undefined, controller.signal)
        .then((loaded) => {
          if (!controller.signal.aborted && sequence === request) { setView(loaded); setError('') }
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted && sequence === request) setError(businessErrorMessage(cause, '读取整点预测失败'))
        })
        .finally(() => { if (!controller.signal.aborted && sequence === request) setLoading(false) })
    }
    pull(true)
    const refreshWhenVisible = () => { if (!document.hidden) pull() }
    const timer = date ? undefined : window.setInterval(refreshWhenVisible, 60_000)
    if (!date) document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [date, hotelId, revision, tenantId])

  const now = new Date()
  const today = dateInShanghai(now)
  const yesterday = dateInShanghai(new Date(+now - 24 * 3_600_000))
  const selectedDate = date || today
  const datedView = view?.businessDate === selectedDate ? view : null
  const available = datedView?.state !== 'DISABLED'
  const selectDate = (next: string) => {
    setDate(next === today ? '' : next)
    setNotice('')
  }

  return <section className="hourly-forecast" aria-labelledby="hourly-title">
    <header className="hourly-header">
      <div><h2 id="hourly-title">{mode === 'trial' ? '浏览预测试跑' : mode === 'review' ? '24:00 收盘复盘' : '整点预测'}</h2><p>009 归来 · 美团 + PMS · 北京时间</p></div>
      <div className="hourly-controls" role="group" aria-label="选择营业日">
        <button className="quiet-button" type="button" aria-pressed={selectedDate === today} onClick={() => selectDate(today)}>今日</button>
        <button className="quiet-button" type="button" aria-pressed={selectedDate === yesterday} onClick={() => selectDate(yesterday)}>昨日</button>
        <label>营业日<input type="date" value={selectedDate} max={today} onChange={(event) => selectDate(event.target.value)} /></label>
        <button className="quiet-button" type="button" onClick={refresh} disabled={loading}><Icon name="refresh" />刷新</button>
      </div>
    </header>
    <div className="hourly-controls hourly-view-nav" aria-label="预测与复盘视图">
      <button className="quiet-button" type="button" aria-pressed={mode === 'forecast'} onClick={() => setMode('forecast')}>整点预测</button>
      <button className="quiet-button" type="button" aria-pressed={mode === 'review'} onClick={() => setMode('review')}>收盘复盘</button>
      <button className="quiet-button" type="button" aria-pressed={mode === 'trial'} onClick={() => setMode('trial')}>浏览预测试跑</button>
    </div>
    {notice ? <div className="inline-message success" role="status">{notice}</div> : null}
    {error ? <div className="inline-message error" role="alert">{error}</div> : null}
    {!datedView && loading ? <LoadingState label="正在读取整点预测…" /> : null}
    {datedView && mode === 'trial' ? <BrowseTrialReport trial={datedView.browseTrial ?? null} selectedDate={selectedDate} /> : null}
    {datedView && mode !== 'trial' && !available ? <EmptyState title="整点预测暂未启用" detail="开启 009 归来试点后，页面将展示实时采集与预测结果。" /> : null}
    {datedView && mode !== 'trial' && available ? <>
      <p className="hourly-disclaimer" role="status">
        {datedView.capabilities.automaticCapture ? '整点采集已开启' : '整点采集暂未开启'} ·
        {datedView.capabilities.wecomEnabled ? '企微自动推送已开启' : '企微自动推送暂未开启'}
        {' · 预测由整点任务生成，刷新可查看最新记录'}
      </p>
      {mode === 'forecast'
        ? <LatestForecast view={datedView} context={context}
          canConfigure={canConfigure && datedView.businessDate === today}
          onSaved={() => { setNotice('调价记录已保存。'); refresh() }} />
        : <CloseReview view={datedView} />}
    </> : null}
  </section>
}
