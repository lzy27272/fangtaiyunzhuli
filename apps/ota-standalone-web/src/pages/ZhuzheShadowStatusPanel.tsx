import { useCallback, useEffect, useRef, useState } from 'react'
import {
  loadZhuzheShadowStatus,
  type HotelContext,
  type ZhuzheShadowStatusView,
} from '../api/business'
import { businessErrorMessage } from '../ui/businessDisplay'

interface Props { context: HotelContext | null; overview?: boolean }

const time = (value: string) => new Date(value).toLocaleString('zh-CN', {
  timeZone: 'Asia/Shanghai', hour12: false,
})
const condition = (stale: boolean) => stale ? '样本已过期' : '只读试点样本'
const overviewDate = (date: string, observedAt: string, stale: boolean) =>
  `${date} · 采集于 ${time(observedAt)}${stale ? ' · 上次记录，已过期' : ''}`

function MetricGrid({ metrics }: { metrics: [string, string][] }) {
  return <div className="metric-table">
    {metrics.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
  </div>
}
const failureHelp = (code: string) => {
  if (/CAPTCHA|CHALLENGE|SMS|VERIFY|VERIFICATION/u.test(code)) {
    return '云端隔离浏览器需要人工验证码或安全验证。请联系管理员在云端修复窗口完成验证，再等待下一轮刷新。'
  }
  if (/CREDENTIAL|PASSWORD|ACCOUNT/u.test(code)) {
    return '已保存的登录资料未通过官方验证。请在 016 的 PMS 系统配置中更新账号密码。'
  }
  if (/RETRY_BLOCKED/u.test(code)) {
    return '云端自动重登已暂停，可能是验证码、密码错误或短期退避。请联系管理员核对云端登录状态。'
  }
  if (/BACKOFF|RATE_LIMIT/u.test(code)) {
    return '登录尝试已暂缓，系统将在退避时间后重试；请勿连续重复提交。'
  }
  if (/AUDIT_NOT_UNIQUE_COMPLETE|BUSINESS_DATE_NOT_ADVANCED|AUDIT_VERSION_ORDER_UNVERIFIED/u.test(code)) {
    return '昨日夜审尚未形成唯一完成记录，或日报早于夜审。请核对官方夜审状态，完成后等待下一轮刷新。'
  }
  if (/AUDIT|BUSINESS_CONTEXT/u.test(code)) {
    return '夜审或当前营业日接口未通过核验。请确认 016 的官方 PMS 页面可正常打开，再联系管理员检查任务。'
  }
  if (/LOGIN|SESSION|AUTH|PROFILE/u.test(code)) {
    return '云端登录会话可能已失效。请联系管理员在云端隔离浏览器重新登录或完成验证，再等待下一轮刷新。'
  }
  if (/HOTEL|SCOPE|SHIFT|SELECTION/u.test(code)) {
    return '当前平台门店或班次未通过核对。请确认选中 8061028 对应的 016 门店。'
  }
  if (/TIMEOUT|NETWORK|HTTP/u.test(code)) {
    return '平台暂时没有及时返回。请保持官方页面可访问，下一轮会自动重试。'
  }
  return '平台接口或字段与已核验样本不同，请管理员检查 016 采集任务后再重试。'
}

export function ZhuzheShadowStatusPanel({ context, overview = false }: Props) {
  const [status, setStatus] = useState<ZhuzheShadowStatusView | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const requestSerial = useRef(0)
  const refresh = useCallback(async () => {
    if (!context) return
    const serial = ++requestSerial.current
    setLoading(true)
    try {
      const result = await loadZhuzheShadowStatus(context)
      if (serial !== requestSerial.current) return
      if (result.state === 'SHADOW_ONLY' && (result.tenantId !== context.tenantId
        || result.hotelId !== context.hotelId)) throw new Error('ZHUZHE_SHADOW_SCOPE_MISMATCH')
      setStatus(result)
      setError('')
    } catch (cause) {
      if (serial === requestSerial.current) {
        setError(businessErrorMessage(cause, '读取住哲采集结果失败'))
      }
    } finally {
      if (serial === requestSerial.current) setLoading(false)
    }
  }, [context?.tenantId, context?.hotelId])

  useEffect(() => {
    setStatus(null)
    void refresh()
    const timer = window.setInterval(() => void refresh(), 60_000)
    return () => {
      ++requestSerial.current
      window.clearInterval(timer)
    }
  }, [refresh])

  const visible = status?.state === 'SHADOW_ONLY'
    && (status.tenantId !== context?.tenantId || status.hotelId !== context?.hotelId)
    ? null : status
  const live = visible?.state === 'SHADOW_ONLY' ? visible.liveKpi : undefined
  const liveFailure = visible?.failures?.liveKpi
  const liveVerified = Boolean(live && !live.stale && !liveFailure && !error)
  const validationLabel = error ? '读取校验结果失败'
    : visible?.state === 'INVALID' ? '校验结果不可用'
      : !visible ? '正在读取校验结果'
        : liveFailure ? '最近实时采集失败'
          : live?.stale ? '实时记录已过期'
            : liveVerified ? '实时经营已校验' : '暂无实时校验结果'
  const liveSection = visible && visible.state !== 'INVALID' ? (
    <section className="zhuzhe-live-metrics" aria-labelledby="zhuzhe-live-heading">
      <div className="section-heading small"><div>
        <h2 id="zhuzhe-live-heading">{live && !liveVerified ? '实时经营（上次记录）' : '当前营业日实时经营'}</h2>
        {live ? <p>营业日 {overviewDate(live.businessDate, live.observedAt, live.stale)} · 住哲实时汇总</p> : null}
        {liveFailure ? <p role="alert">最近一次实时采集未完成 · {time(liveFailure.at)}。{failureHelp(liveFailure.code)}</p> : null}
        {!live && !liveFailure ? <p>暂无实时经营数据，请在门店概览发起采集。</p> : null}
      </div></div>
      {live ? <MetricGrid metrics={[
        ['预计房费', `${live.metrics.estimatedRoomRevenue} 元`],
        ['预计间夜', `${live.metrics.estimatedRoomNights} 间夜`],
        ['出租率（OCC）', `${live.metrics.occupancyRate}%`],
        ['平均房价（ADR）', `${live.metrics.avgDailyRate} 元`],
        ['单房收益（RevPAR）', `${live.metrics.revpar} 元`],
      ]} /> : null}
    </section>
  ) : null
  const roomstate = visible?.roomstate
  const orders = visible?.orders
  const daily = visible?.businessDaily
  const audit = visible?.nightAudit
  const request = visible?.request
  const requestState = request?.state === 'QUEUED' ? '排队中'
    : request?.state === 'RUNNING' ? '正在采集'
      : request?.state === 'SUCCEEDED' ? '本次完成'
        : request?.state === 'PARTIAL' ? '部分完成'
          : request?.state === 'FAILED' ? '本次失败' : null
  const requestErrorCode = request?.errorCode && /^[A-Z][A-Z0-9_]{0,79}$/u.test(request.errorCode)
    ? request.errorCode : null
  const details = <div className="coverage-grid">
      <article>
        <strong>可售房态 · {roomstate ? condition(roomstate.stale) : '待采集'}</strong>
        {roomstate ? <>
          <span>数据日期 {roomstate.reportDate} · 读取于 {time(roomstate.observedAt)}</span>
          <span>实体 {roomstate.physicalRooms} 间；可售 {roomstate.sellableRooms} 间；已占 {roomstate.occupiedRooms} 间；房型 {roomstate.roomTypeCount} 类</span>
        </> : <span>尚无通过门店与接口核验的房态样本。</span>}
        {visible?.failures?.roomstate ? <span>最近刷新未完成：{failureHelp(visible.failures.roomstate.code)}最近成功样本仍保留。</span> : null}
      </article>
      <article>
        <strong>订单两种日期口径 · {orders ? condition(orders.stale) : '待采集'}</strong>
        {orders ? <>
          <span>读取于 {time(orders.observedAt)}</span>
          <span>{orders.yesterday.date} 预订日期计数 {orders.yesterday.bookedOrderCount}；入住日期字段计数 {orders.yesterday.checkinDateStatusQualifiedOrderCount}</span>
          {orders.monthToYesterday.endDate ? <span>{orders.monthToYesterday.startDate} 至 {orders.monthToYesterday.endDate}：预订日期计数 {orders.monthToYesterday.bookedOrderCount}；入住日期字段计数 {orders.monthToYesterday.checkinDateStatusQualifiedOrderCount}</span> : <span>本月至昨日尚无完整自然日，月累计暂不适用。</span>}
          <span>“入住日期字段”是否等于实际入住、退款与终止订单是否已排除仍待核验，暂不用于好评率或 KPI。</span>
        </> : <span>订单接口尚无通过校验的试点样本。</span>}
        {visible?.failures?.orders ? <span>最近刷新未完成：{failureHelp(visible.failures.orders.code)}最近成功样本仍保留。</span> : null}
      </article>
      <article>
        <strong>经营日报 · {daily ? condition(daily.stale) : '待采集'}</strong>
        {daily ? <>
          <span>营业日 {daily.businessDate} · 读取于 {time(daily.observedAt)}</span>
          <span>{daily.finality === 'NIGHT_AUDIT_CONFIRMED' ? '夜审已核对报表值' : '报表候选值'}：房晚 {daily.metrics.roomNights}；房费收入 {daily.metrics.roomRevenue} 元；总收入 {daily.metrics.totalRevenue} 元</span>
          <span>平均房价 {daily.metrics.avgDailyRate} 元；RevPAR {daily.metrics.revpar} 元；出租率 {daily.metrics.occupancyRate}{daily.occupancyRateUnit === 'PERCENT' ? '%' : '（单位待核验）'}</span>
          <span>{daily.finality === 'NIGHT_AUDIT_CONFIRMED'
            ? '昨日夜审记录与营业日推进已核对；后续调账可能修订，仍未进入正式经营事实。'
            : '昨日夜审固化状态仍待核验，当前数值不能当作最终经营事实。'}</span>
        </> : <span>经营日报尚无通过校验的试点样本。</span>}
        {visible?.failures?.businessDaily ? <span>最近刷新未完成：{failureHelp(visible.failures.businessDaily.code)}最近成功样本仍保留。</span> : null}
        {visible?.failures?.nightAudit ? <span>夜审核验未完成：{failureHelp(visible.failures.nightAudit.code)}</span> : null}
        {audit ? <span>夜审记录 {audit.businessDate} · 完成 {audit.stateCounts.completed} 条 · 核对于 {time(audit.observedAt)}{audit.stale ? ' · 样本已过期' : ''}</span> : null}
      </article>
    </div>
  return <section className={overview ? 'zhuzhe-overview-data' : 'report-source-card'} aria-label={overview ? '住哲 PMS 经营数据' : '016 住哲只读采集验证'}>
    {!overview ? <header>
      <div>
        <span>016 门店 · 住哲（旅智云）</span>
        <strong>报表真实校验</strong>
        <span className={liveVerified ? 'endpoint-state enabled' : 'mode-chip'} role="status">{validationLabel}</span>
      </div>
      <button type="button" className="quiet-button" disabled={loading || !context}
        onClick={() => void refresh()}>{loading ? '正在读取…' : '刷新状态'}</button>
    </header> : null}
    {!overview ? <p>以下展示本店住哲报表的只读采集汇总。</p> : null}
    {request && requestState ? <p role={request.state === 'FAILED' || request.state === 'PARTIAL' ? 'alert' : 'status'}>最近手动采集：{requestState} · 提交于 {time(request.requestedAt)}{request.completedAt ? ` · 结束于 ${time(request.completedAt)}` : ''}{requestErrorCode ? ` · 错误码 ${requestErrorCode}：${failureHelp(requestErrorCode)}` : ''}</p> : null}
    {error ? <p role="alert">{error}</p> : null}
    {visible?.state === 'INVALID' ? <p role="alert">住哲采集结果校验失败，请管理员检查采集任务。</p> : null}
    {!overview && visible?.state === 'NOT_RUN' ? <p>暂无可展示的试点采集结果。</p> : null}
    {liveSection}
    {overview ? <>
      {!visible && !error ? <p role="status">正在读取住哲 PMS 经营数据…</p> : null}
      {roomstate ? <section aria-labelledby="zhuzhe-roomstate-heading">
        <div className="section-heading small"><div>
          <h2 id="zhuzhe-roomstate-heading">房态快照</h2>
          <p>{overviewDate(roomstate.reportDate, roomstate.observedAt, roomstate.stale)}</p>
        </div></div>
        <MetricGrid metrics={[
          ['剩余可售房', `${roomstate.sellableRooms} 间`],
          ['已占房', `${roomstate.occupiedRooms} 间`],
          ['实体房量', `${roomstate.physicalRooms} 间`],
          ['房型数', `${roomstate.roomTypeCount} 类`],
        ]} />
      </section> : null}
      {daily ? <section className="zhuzhe-daily-metrics" aria-labelledby="zhuzhe-daily-heading">
        <div className="section-heading small"><div>
          <h2 id="zhuzhe-daily-heading">历史经营日报</h2>
          <p>营业日 {overviewDate(daily.businessDate, daily.observedAt, daily.stale)} · {daily.finality === 'NIGHT_AUDIT_CONFIRMED' ? '已核对夜审，后续调账可能修订' : '待核对夜审'}</p>
        </div></div>
        <MetricGrid metrics={[
          ['房费收入', `${daily.metrics.roomRevenue} 元`],
          ['总收入', `${daily.metrics.totalRevenue} 元`],
          ['房晚', `${daily.metrics.roomNights} 间夜`],
          ['平均房价（ADR）', `${daily.metrics.avgDailyRate} 元`],
          ['单房收益（RevPAR）', `${daily.metrics.revpar} 元`],
          ['出租率（OCC）', daily.occupancyRateUnit === 'PERCENT' ? `${daily.metrics.occupancyRate}%` : '单位待核验'],
        ]} />
      </section> : null}
      <details open={visible?.failures && Object.keys(visible.failures).length > 0 ? true : undefined}>
        <summary>订单计数与采集明细</summary>
        {details}
      </details>
    </> : details}
  </section>
}
