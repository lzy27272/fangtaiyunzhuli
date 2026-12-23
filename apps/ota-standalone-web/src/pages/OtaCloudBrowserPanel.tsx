import { useEffect, useRef, useState } from 'react'
import { commandOtaCloudBrowser, fillOtaCloudLogin, listOtaCloudAccounts, loadOtaCloudBrowsers, saveOtaCloudAccount,
  type HotelContext, type OtaCloudAccountView, type OtaCloudBrowserView,
  type OtaCloudPlatformCode, type OtaReviewMetricsSummary } from '../api/business'
import { previousDayGoodCount } from './otaReviewDashboard'
import { MeituanMetricCards, type MeituanCardDataset } from './MeituanMetricCards'
import { CtripTrafficSummary, ctripNumber } from './CtripTrafficSummary'
import { douyinHome, douyinHomeFields, douyinOrders, fliggyTraffic, fliggyTrafficFields } from '../domain/cloudOperatingData'

const LABELS: Record<string, string> = {
  NOT_CONNECTED: '待核对云端登录', CHECKING_LOGIN: '正在核对已有登录', LOGIN_REQUIRED: '等待官方登录 / 验证', READY: '门店核对通过',
  SESSION_SAVED: '已保存云端会话', STORE_UNVERIFIED: '门店身份待核对', STORE_MISMATCH: '请切换到当前后台门店',
  STORE_CONFIRMATION_REQUIRED: '待确认门店归属',
  COLLECTING: '正在云端采集', PARTIAL: '部分数据已采集', COLLECTION_FAILED: '采集未完成', UNAVAILABLE: '云端采集服务暂不可用',
  SESSION_EXPIRED: '交互窗口已过期', OWN_SESSION_REQUIRED: '需重新连接交互窗口',
}
const ERRORS: Record<string, string> = {
  OTA_CLOUD_BUSY: '正在处理上一项操作，请稍后再试。', OTA_CLOUD_IN_USE: '另一位管理员正在操作此门店，请等待其结束。',
  OTA_CLOUD_UNAVAILABLE: '云端采集服务暂未就绪，请稍后重试。', OTA_CLOUD_SESSION_EXPIRED: '交互窗口已结束，请重新打开；云端登录资料保留。',
  OTA_CLOUD_OWN_SESSION_REQUIRED: '当前窗口已失去操作权限，请重新连接云端窗口。',
  OTA_CLOUD_LOGIN_CREDENTIALS_MISSING: '尚未保存平台账号密码，请到采集设置填写后再试。',
  OTA_CLOUD_LOGIN_FORM_UNVERIFIED: '未识别到已核验的官方账号密码表单，请切换到官方账号密码登录页后手动再试。',
  OTA_CLOUD_LOGIN_OR_STORE_REQUIRED: '请完成官方登录，选择当前后台对应的门店，再核对。', OTA_CLOUD_STORE_CHANGED: '页面门店与已核对门店不同，已停止采集。',
  OTA_CLOUD_STORE_ALREADY_BOUND: '该官方门店已绑定到其他后台门店，请切换店铺后重新核对。',
  OTA_CLOUD_STORE_CONFIRMATION_REQUIRED: '官方页面的门店已变化，请重新核对门店。',
  OTA_CLOUD_ACCOUNT_HOTEL_INACTIVE: '本店采集已停用，请先在门店设置中启用采集。',
  OTA_CLOUD_ACCOUNT_VERSION_CONFLICT: '渠道设置已变更，请刷新状态后再核对。',
  OTA_CLOUD_CAPACITY_REACHED: '云端交互窗口暂满，请在空闲窗口关闭后重试。',
  MEITUAN_DATA_HTTP_403: '美团拒绝读取，不能按零订单处理。请在官方页面核对登录。',
  MEITUAN_DATA_BOOKING_OWN_EMPTY: '美团返回的本店近7天各时段预订占比均为零，暂无可用分布，未用于预测。',
  OTA_CLOUD_COLLECTION_TIMEOUT: '云端读取超时，请核对官方登录状态，下一轮会继续尝试。',
  MEITUAN_DATA_FORECAST_UPDATE_STALE: '平台今日实时数据更新过久，本轮未采用。',
  MEITUAN_DATA_FORECAST_UPDATE_UNVERIFIED: '平台今日实时数据的日期或时间未核实，本轮未采用。',
  OTA_CLOUD_INPUT_SEQUENCE: '操作顺序已变化，请关闭控制画面并重新打开。',
  CTRIP_DATA_LOGIN_REQUIRED: '携程登录已失效，请在云端官方窗口重新登录。',
  CTRIP_DATA_SCOPE_MISMATCH: '携程页面门店与绑定门店不一致，已停止读取。',
  CTRIP_DATA_SCHEMA_CHANGED: '携程数据格式或订单状态待核验，未按零值处理。',
  CTRIP_DATA_DATE_MISMATCH: '携程返回的数据日期与请求日期不一致，未采用。',
  CTRIP_DATA_PROVIDER_REJECTED: '携程暂未接受读取，请核对官方页面登录状态。',
  CTRIP_DATA_READ_FAILED: '携程数据未能完整读取，请稍后重试。',
  FLIGGY_DATA_BINDING_UNVERIFIED: '请先核对飞猪官方门店，再读取流量。',
  FLIGGY_DATA_SCOPE_UNVERIFIED: '飞猪页面门店暂未核实，请重新核对登录与门店。',
  FLIGGY_DATA_SCOPE_MISMATCH: '飞猪页面与绑定门店不一致，已停止读取。',
  FLIGGY_DATA_PAGE_UNVERIFIED: '未读取到飞猪流量看板，请核对官方登录后重试。',
  FLIGGY_DATA_PERIOD_UNVERIFIED: '飞猪流量统计日期待核实，本次数据未采用。',
  FLIGGY_DATA_TIME_UNVERIFIED: '飞猪流量更新时间待核实，本次数据未采用。',
  DOUYIN_DATA_BINDING_UNVERIFIED: '抖音官方门店身份仍待核对，当前数据未采用。',
  DOUYIN_DATA_SCOPE_MISMATCH: '抖音来源门店与本店不同，已停止读取。',
  DOUYIN_DATA_SCOPE_UNVERIFIED: '抖音来源缺少可核对的门店标识，当前数据未采用。',
  DOUYIN_DATA_LOGIN_REQUIRED: '请在抖音来客重新登录并核对门店。',
  DOUYIN_DATA_READ_FAILED: '未读取到抖音经营汇总，请核对官方页面后重试。',
  DOUYIN_DATA_HOME_UNVERIFIED: '请在抖音来客首页选择“经营数据”中的“今天”，重新核对门店后再读取。',
  DOUYIN_DATA_HOME_STALE: '抖音首页更新时间异常或数据已过期，请稍后重新核对并读取。',
}

const MEITUAN_SOURCE_LABELS = {
  TODAY: '今日实时曝光／浏览／支付',
  BOOKING_HOURS: '24小时预订分布',
  HISTORICAL: '昨日／近7天／近30天卡片',
  REVIEWS: '评价日快照',
  TODAY_COMPARISONS: '今日同行排名与均值',
} as const

const CTRIP_SOURCE_LABELS = { inventory: '房态', reviews: '评价汇总', traffic: '流量与竞争圈',
  ordersByBooking: '预订日期订单', ordersByArrival: '入住日期订单' } as const

function AutomaticAttempt({ view }: { view: OtaCloudBrowserView }) {
  if (view.platformCode === 'FLIGGY' || view.platformCode === 'DOUYIN') return null
  const attempt = view.lastAutomaticAttempt
  if (!view.automationEnabled || !attempt) return null
  const label = (key: 'TODAY' | 'BOOKING_HOURS' | 'HISTORICAL' | 'REVIEWS' | keyof typeof CTRIP_SOURCE_LABELS) => {
    const source = attempt.sources?.[key]
    const name = { ...MEITUAN_SOURCE_LABELS, ...CTRIP_SOURCE_LABELS }[key]
    if (!source) return null
    if (source.status === 'CAPTURED_UNVERIFIED') return `${name}已读取，平台日期口径待核`
    if (source.status === 'NO_SAMPLE') return `${name}暂无可用样本，未用于预测`
    if (source.status === 'SUCCESS') return `${name}已更新`
    if (source.status === 'SKIPPED_CURRENT') return `${name}今日已核验，沿用已采结果`
    if (source.status === 'NOT_RUN') return `${name}未读取`
    if (source.status === 'PARTIAL') return `${name}部分已读取，完整性待核对`
    return `${name}未更新：${ERRORS[source.errorCode ?? ''] ?? source.errorCode ?? '请检查官方登录'}`
  }
  const state = attempt.status === 'RUNNING' ? '正在读取'
    : view.platformCode === 'CTRIP' ? (attempt.status === 'SUCCESS' ? '本轮采集完成' : attempt.status === 'PARTIAL' ? '本轮部分数据已更新' : '本轮未更新')
      : view.platformCode === 'MEITUAN' ? (attempt.status === 'SUCCESS' ? '已更新经核验的试点数据，完整经营数据仍待验收'
        : attempt.status === 'PARTIAL' ? '本轮有试点数据读取，完整经营数据仍待验收' : '本轮未更新')
        : attempt.status === 'SUCCESS' ? '本轮读取完成，仍须逐项核对来源' : attempt.status === 'PARTIAL' ? '本轮部分来源待核对' : '本轮未更新'
  return <p role="status">最近自动采集：{new Date(attempt.finishedAt ?? attempt.attemptedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} · {state}
    {attempt.sources ? `；${(view.platformCode === 'CTRIP'
      ? (Object.keys(CTRIP_SOURCE_LABELS) as (keyof typeof CTRIP_SOURCE_LABELS)[]).map(label)
      : view.platformCode === 'MEITUAN' ? [label('TODAY'), label('BOOKING_HOURS'), label('HISTORICAL'), label('REVIEWS')]
        : Object.entries(attempt.sources).map(([key, source]) => `${({ reviews: '评价', orders: '订单', inventory: '房态', traffic: '流量' } as Record<string, string>)[key] ?? '来源'}${source?.status === 'SUCCESS' ? '已更新' : '待核对'}`)).filter(Boolean).join('；')}` : null}</p>
}
type Point = { x: number; y: number }

export function CtripCloudDataSummary({ view }: { view: OtaCloudBrowserView }) {
  if (view.platformCode !== 'CTRIP') return null
  if (!view.latest) return <p>尚无携程云端采集结果。完成登录并核对门店后，可执行首次采集。</p>
  return <div className="ota-cloud-results">
    <p>最近一次读取：{view.latest.completedAt ? new Date(view.latest.completedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '尚无成功结果'} · {view.latest.status === 'COMPLETE' ? '本次采集完成' : '部分数据待确认'}。</p>
    {Object.entries(CTRIP_SOURCE_LABELS).map(([key, label]) => {
      const dataset = view.latest?.datasets[key] as { status?: string; error?: string; data?: Record<string, unknown> } | undefined
      const data = dataset?.data, complete = dataset?.status === 'COMPLETE'
      const value = (field: string, digits = 0) => ctripNumber(data?.[field], digits)
      const summary = key.startsWith('ordersBy') && data
        ? `携程商家后台全部渠道订单；${String(data.startDate)} 至 ${String(data.endDate)}。已确认/入住订单 ${value('effectiveOrders')} 笔，预订间夜 ${value('roomNights')}；待处理修改单 ${value('pendingModificationOrders')} 笔。不是实际入住KPI分母。`
        : key === 'inventory' && Array.isArray(data?.rooms) ? `${data.rooms.length} 个房型；${String(data.startDate)} 至 ${String(data.endDate)}。渠道未启用可售数量时不显示为0，也不作为实体房量。` : null
      return <section key={key}><h5>{label}</h5><span>{complete ? '已完成采集' : dataset?.status === 'PARTIAL' ? '部分已读取，完整性待核对' : '尚未完整读取'}</span>
        {dataset?.error ? <p>{ERRORS[dataset.error] ?? '来源读取未完成，请核对官方登录及数据格式。'}</p> : null}
        {summary ? <p>{summary}</p> : null}
        {key === 'traffic' && data && (complete || dataset?.status === 'PARTIAL')
          ? <CtripTrafficSummary data={data} completedAt={view.latest?.completedAt} /> : null}
        {key === 'reviews' && data && complete ? <><p>累计点评 {value('total')} 条；累计值不是当月好评数量。</p><dl>
          {([['rating', '综合评分'], ['location', '位置'], ['facilities', '设施'], ['service', '服务'], ['room', '房间']] as const).map(([field, name]) => <div key={field}><dt>{name}</dt><dd>{value(field, 2)}分</dd></div>)}
          <div><dt>未回复点评</dt><dd>{value('unreplied')}条</dd></div>
        </dl></> : null}
      </section>
    })}
  </div>
}

function FliggyTrafficSummary({ view }: { view: OtaCloudBrowserView }) {
  const traffic = fliggyTraffic(view)
  if (!traffic) return <p>{view.status === 'COLLECTING' ? '正在读取飞猪流量…' : '核对飞猪门店后可手动读取流量。'}</p>
  const sourceTime = new Date(traffic.sourceUpdatedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
  return <div className="ota-cloud-results">
    <h5>飞猪流量 · {traffic.businessDate} · 部分采集</h5>
    <p>{view.status === 'COLLECTION_FAILED' ? '本次读取失败，以下为上次结果。' : ''}平台更新于 {sourceTime}（北京时间）。线上预订人数按人统计，订单数尚未核验。</p>
    <dl>{fliggyTrafficFields.map(([code, name, unit]) => {
      const metric = traffic.data.metrics.find(item => item.code === code)
      return <div key={code}><dt>{name}</dt><dd>{metric ? <>本店 {metric.own}{unit} · 同行 {metric.peer}{unit}</> : '—'}</dd></div>
    })}</dl>
  </div>
}

function DouyinHomeSummary({ view, now }: { view: OtaCloudBrowserView; now: number }) {
  const home = douyinHome(view)
  if (!home && view.douyinOrdersEnabled === true) return <p>{view.status === 'COLLECTING'
    ? '正在读取抖音经营汇总与订单…' : '核对抖音门店后可手动读取经营汇总与订单，按北京时间统计今日申请的预订。'}</p>
  if (!home) return <p>{view.status === 'COLLECTING' ? '正在读取抖音经营汇总…' : '核对抖音门店后可手动读取经营汇总。订单和评价明细待核验。'}</p>
  const orders = douyinOrders(view, now)
  const sourceTime = new Date(home.sourceUpdatedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
  return <div className="ota-cloud-results">
    <h5>抖音经营汇总 · {home.businessDate}</h5>
    <p>{view.status === 'COLLECTION_FAILED' ? '本次读取失败，以下为上次结果。' : ''}平台更新于 {sourceTime}（北京时间）。{orders ? '部分采集，评价待核验。' : '订单和评价明细待核验。'}</p>
    <dl>{douyinHomeFields.map(([key, name, unit]) =>
      <div key={key}><dt>{name}</dt><dd>{unit === '元' ? home.data[key].toFixed(2) : home.data[key]}{unit}</dd></div>)}</dl>
    {orders && <section>
      <h5>抖音预订订单 · {orders.businessDate}{orders.historical ? ' · 历史记录' : ''}</h5>
      <p>按申请时间统计，采集于 {new Date(orders.observedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}（北京时间）。</p>
      <dl>
        <div><dt>预订订单数</dt><dd>{orders.data.orderCount}笔</dd></div>
        {orders.data.cancelledOrderCount !== undefined && <>
          <div><dt>已取消订单</dt><dd>{orders.data.cancelledOrderCount}笔</dd></div>
          <div><dt>净订单数</dt><dd>{orders.data.netOrderCount}笔</dd></div>
        </>}
      </dl>
    </section>}
  </div>
}

export function DataSummary({ view, now = Date.now() }: { view: OtaCloudBrowserView; now?: number }) {
  if (view.platformCode === 'FLIGGY' && view.fliggyTrafficEnabled === true) return <FliggyTrafficSummary view={view} />
  if (view.platformCode === 'CTRIP') return <CtripCloudDataSummary view={view} />
  if (view.platformCode === 'DOUYIN') return <DouyinHomeSummary view={view} now={now} />
  if (view.platformCode !== 'MEITUAN') return <OtherCloudDataSummary />
  if (!view.latest) return <p>{view.status === 'COLLECTING' ? '正在试采美团数据，完成后将显示结果。' : '尚无云端采集结果。'}</p>
  return <div className="ota-cloud-results">
    <p>最近保存的结果：{view.latest.completedAt ? new Date(view.latest.completedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '时间待核对'} · {view.latest.status === 'COMPLETE' ? '已完整读取' : view.latest.status === 'COLLECTION_FAILED' ? '最近试采失败，保留此前数据' : '部分数据待确认'}。</p>
    {view.latest.sourceIssues ? <ul>{Object.entries(view.latest.sourceIssues).map(([key, issue]) => (
      <li key={key}>{MEITUAN_SOURCE_LABELS[key as keyof typeof MEITUAN_SOURCE_LABELS] ?? key} · {ERRORS[issue] ?? issue}</li>
    ))}</ul> : null}
    {Object.entries(view.latest.datasets).map(([key, raw]) => {
      const dataset = raw as MeituanCardDataset & { status?: string; data?: Record<string, unknown>; reviewMetrics?: OtaReviewMetricsSummary }
      const label = ({ TODAY: '今日实时（曝光、浏览、支付）', BOOKING_HOURS: MEITUAN_SOURCE_LABELS.BOOKING_HOURS, YESTERDAY: '昨日', LAST_7_DAYS: '近7天', LAST_30_DAYS: '近30天', inventory: '房态', reviews: '评价汇总', traffic: '流量与竞争圈', ordersByBooking: '预订日期订单', ordersByArrival: '入住日期订单' } as Record<string, string>)[key] ?? key
      const data = dataset.data
      const reviews = dataset.status === 'COMPLETE' ? dataset.reviewMetrics : undefined
      const previousGood = dataset.businessDate === reviews?.businessDate ? previousDayGoodCount(reviews) : null
      const value = (field: string) => typeof data?.[field] === 'number' ? String(data[field]) : '—'
      const detail = key === 'BOOKING_HOURS' && Array.isArray(data?.hours) ? `近7天，已读取 ${data.hours.length} 个时段的本店与同行预订占比。`
        : key.startsWith('ordersBy') && data ? `有效订单 ${value('effectiveOrders')} 笔；${String(data.startDate)} 至 ${String(data.endDate)}。含已确认订单，不作为实际入住KPI分母。`
        : key === 'reviews' && reviews ? `本月好评 ${reviews.monthlyGoodCount} 条；截至昨日好评 ${reviews.goodCountThroughPreviousBusinessDate} 条；${reviews.previousBusinessDate ?? '上个营业日'} 发布好评 ${previousGood === null ? '待核验' : `${previousGood} 条`}；已读取 ${reviews.fetchedPageCount} 页、${reviews.fetchedRowCount} 条评价，${reviews.paginationComplete ? '分页已核验' : '分页待核验'}。入住订单分母待核，暂不计算好评率。`
        : key === 'reviews' && data ? `累计点评 ${value('total')} 条，综合评分 ${value('rating')}。累计值不是当月好评数量。`
        : key === 'inventory' && Array.isArray(data?.rooms) ? `${data.rooms.length} 个房型；${String(data.startDate)} 至 ${String(data.endDate)}。`
        : key === 'traffic' && data ? `${String(data.startDate)} 至 ${String(data.endDate)}，本店与竞争圈流量已分别保留。` : null
      return <section key={key}><h5>{label}</h5>
        {dataset.observedAt ? <p>采集于 {new Date(dataset.observedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</p> : null}
        {key === 'TODAY' && dataset.sourceUpdatedAt ? <p>平台日期 {dataset.businessDate} · 来源更新 {new Date(dataset.sourceUpdatedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}（北京时间）</p> : null}
        {dataset.publicationStatus === 'SOURCE_DATE_CONFIRMATION_REQUIRED' ? <p>平台日期口径待核验，仅供试点对照。</p> : null}
        {Array.isArray(dataset.cards) ? <MeituanMetricCards dataset={dataset} today={key === 'TODAY'} />
          : <><span>{dataset.status === 'COMPLETE' ? '已完成采集' : '待核对完整性'}</span>{detail ? <p>{detail}</p> : null}</>}
      </section>
    })}
  </div>
}

function OtherCloudDataSummary() {
  return <p>登录接入测试中，经营数据采集待适配。完成官方门店核对后仍需逐项验收来源。</p>
}

const cloudSessionActive = (view: OtaCloudBrowserView, now: number) => {
  if (!view.sessionId || view.controlledByOther
    || ['SESSION_EXPIRED', 'OWN_SESSION_REQUIRED', 'UNAVAILABLE'].includes(view.status)) return false
  if (!view.expiresAt) return true
  const expiry = Date.parse(view.expiresAt)
  return Number.isFinite(expiry) && expiry > now
}
const cloudInteractionReady = (view: OtaCloudBrowserView, opened: boolean, canConfigure: boolean, now: number) =>
  canConfigure && opened && cloudSessionActive(view, now)

const canReadFliggyTraffic = (view: OtaCloudBrowserView) =>
  view.platformCode === 'FLIGGY' && view.fliggyTrafficEnabled === true && !!view.binding?.propertyName?.trim()
    && !view.busy && !view.lastErrorCode && (view.status === 'READY' || view.status === 'PARTIAL')

const canReadDouyinHome = (view: OtaCloudBrowserView) =>
  view.platformCode === 'DOUYIN' && !!view.binding?.propertyName?.trim() && !view.busy && !view.lastErrorCode
    && (view.status === 'READY' || view.status === 'PARTIAL')

// The server independently rechecks the official identity on inspect, bind and collect.
// Never approve a candidate here, even if its name happens to match the local label.
function nextMeituanAction(action: string, result: OtaCloudBrowserView) {
  if (result.platformCode !== 'MEITUAN' || result.busy || !cloudSessionActive(result, Date.now())) return null
  if (action === 'open') return 'inspect'
  if ((action === 'inspect' || action === 'bind') && result.status === 'READY'
    && result.binding?.propertyName?.trim() && !result.lastErrorCode) return 'collect'
  return null
}

function MeituanProgress({ view }: { view: OtaCloudBrowserView }) {
  const login = ['READY', 'STORE_CONFIRMATION_REQUIRED', 'COLLECTING', 'PARTIAL'].includes(view.status)
    ? '已登录' : view.status === 'LOGIN_REQUIRED' ? '待登录或验证' : '待核对'
  const binding = view.status === 'STORE_MISMATCH' ? '门店不匹配，请切换店铺'
    : view.binding?.propertyName ? '已绑定' : view.candidate?.propertyName ? '待确认' : '未绑定'
  const completed = Date.parse(view.latest?.completedAt ?? '')
  const attempt = view.lastAutomaticAttempt
  const latestFailed = attempt?.status === 'FAILED'
    && (!Number.isFinite(completed) || Date.parse(attempt.finishedAt ?? attempt.attemptedAt) >= completed)
  const data = view.status === 'COLLECTING' ? '正在读取'
    : view.status === 'STORE_MISMATCH' ? '已停止读取'
    : view.status === 'COLLECTION_FAILED' || view.latest?.status === 'COLLECTION_FAILED' || latestFailed ? '采集失败'
    : !view.latest || !Number.isFinite(completed) ? '尚无结果'
    : view.latest.status === 'COMPLETE' ? '已完整读取' : '部分数据待核验'
  return <div className="ota-cloud-results">
    <dl>
      <div><dt>美团 OTA</dt><dd>已启用</dd></div>
      <div><dt>官方登录</dt><dd>{login}</dd></div>
      <div><dt>门店绑定</dt><dd>{binding}</dd></div>
      <div><dt>最近采集</dt><dd>{data}</dd></div>
    </dl>
    <p>使用美团标准接口，无需逐项填写。优先核对本店已有登录，门店确认后自动试采。</p>
  </div>
}

type CloudFrameTicket = { epoch: number; sessionId: string; controller: AbortController }
function createCloudResponseGuard(initial: OtaCloudBrowserView) {
  let epoch = 0
  let sessionId = initial.sessionId
  let nextSequence = initial.nextSequence ?? 1
  let pendingFrame: AbortController | null = null
  const invalidateFrame = () => { epoch += 1; pendingFrame?.abort(); pendingFrame = null; return epoch }
  const update = (result: OtaCloudBrowserView) => {
    const incoming = result.nextSequence
    if (result.sessionId !== sessionId) {
      sessionId = result.sessionId
      nextSequence = typeof incoming === 'number' && Number.isSafeInteger(incoming) && incoming > 0 ? incoming : 1
    } else if (typeof incoming === 'number' && Number.isSafeInteger(incoming) && incoming > nextSequence) nextSequence = incoming
  }
  const older = (result: OtaCloudBrowserView) => result.sessionId === sessionId
    && cloudSessionActive(result, Date.now())
    && typeof result.nextSequence === 'number' && result.nextSequence < nextSequence
  return {
    get nextSequence() { return nextSequence },
    beginFrame(currentSessionId: string): CloudFrameTicket {
      const controller = new AbortController()
      pendingFrame = controller
      return { epoch, sessionId: currentSessionId, controller }
    },
    acceptFrame(ticket: CloudFrameTicket, result: OtaCloudBrowserView) {
      if (pendingFrame === ticket.controller) pendingFrame = null
      if (ticket.controller.signal.aborted || ticket.epoch !== epoch || ticket.sessionId !== sessionId || older(result)) return false
      update(result); return true
    },
    beginCommand: invalidateFrame,
    acceptPartial(ticket: number, currentSessionId: string, incoming?: number) {
      if (ticket !== epoch || currentSessionId !== sessionId) return false
      if (typeof incoming === 'number' && Number.isSafeInteger(incoming) && incoming > nextSequence) nextSequence = incoming
      return true
    },
    acceptCommand(ticket: number, result: OtaCloudBrowserView) {
      if (ticket !== epoch) {
        if (result.sessionId === sessionId) update(result)
        return false
      }
      if (older(result)) return false
      update(result); return true
    },
    observe: update,
    sync(result: OtaCloudBrowserView) { invalidateFrame(); update(result) },
    stop: invalidateFrame,
  }
}

function CloudFrame({ frame, active, label, handlers }: { frame: string; active: boolean; label: string;
  handlers?: { onPointerDown: React.PointerEventHandler<HTMLImageElement>;
    onPointerMove: React.PointerEventHandler<HTMLImageElement>;
    onPointerUp: React.PointerEventHandler<HTMLImageElement>;
    onPointerCancel: React.PointerEventHandler<HTMLImageElement> } }) {
  if (!active) return <p>交互窗口已失效。请重新连接后继续操作。</p>
  if (!frame) return <p>正在连接云端画面…</p>
  return <img src={frame} alt={`${label}官方登录交互画面`} draggable={false} {...handlers} />
}

function CloudStore({ context, initial, canConfigure, autoOpen, credentialsConfigured, onOpenAccountSettings, onChange }: { context: HotelContext; initial: OtaCloudBrowserView;
  canConfigure: boolean; autoOpen: boolean; credentialsConfigured?: boolean; onOpenAccountSettings?: () => void; onChange: () => void }) {
  const [view, setView] = useState(initial)
  const [opened, setOpened] = useState(false)
  const [frame, setFrame] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fillNotice, setFillNotice] = useState('')
  const [connectionLost, setConnectionLost] = useState(false)
  const [text, setText] = useState('')
  const [zoom, setZoom] = useState(false)
  const [now, setNow] = useState(Date.now())
  const responseGuardRef = useRef<ReturnType<typeof createCloudResponseGuard> | null>(null)
  const responseGuard = responseGuardRef.current ?? (responseGuardRef.current = createCloudResponseGuard(initial))
  const points = useRef<Point[]>([])
  const sending = useRef(false)
  const automaticallyOpened = useRef(false)
  const attemptedLoginFill = useRef(new Set<string>())
  const lastReported = useRef(initial.status)
  const hadInteractiveSession = useRef(false)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false; responseGuard.stop() } }, [responseGuard])
  useEffect(() => {
    if (opened && initial.sessionId === view.sessionId && cloudSessionActive(initial, Date.now())) {
      responseGuard.observe(initial)
      return
    }
    responseGuard.sync(initial)
    setView(initial)
    if (opened) { setOpened(false); setFrame(''); setText(''); setConnectionLost(true); points.current = [] }
  }, [initial, responseGuard])
  const { tenantId, hotelId } = context
  const sessionId = view.sessionId
  const sessionActive = cloudSessionActive(view, now)
  const interactionReady = cloudInteractionReady(view, opened, canConfigure, now)
  const meituan = view.platformCode === 'MEITUAN'
  useEffect(() => {
    if (!meituan || !opened || busy || lastReported.current === view.status) return
    lastReported.current = view.status
    onChange()
  }, [meituan, opened, busy, view.status, onChange])
  const needsReconnect = connectionLost || (hadInteractiveSession.current && !sessionActive)
    || ['SESSION_EXPIRED', 'OWN_SESSION_REQUIRED'].includes(view.status)
  useEffect(() => {
    if (!opened) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [opened])
  useEffect(() => {
    if (!opened || sessionActive) return
    setOpened(false); setFrame(''); setText(''); points.current = []
    setConnectionLost(true)
    setError('交互窗口已失效，请重新连接后继续操作。')
  }, [opened, sessionActive])
  useEffect(() => {
    if (canConfigure || !opened) return
    setOpened(false); setFrame(''); setText(''); points.current = []
  }, [canConfigure, opened])
  useEffect(() => {
    if (!opened || !sessionId || !canConfigure) return
    const controller = new AbortController()
    let timer = 0
    let currentTicket: CloudFrameTicket | null = null
    const refresh = async () => {
      try {
        if (!sending.current && !document.hidden) {
          currentTicket = responseGuard.beginFrame(sessionId)
          const result = await commandOtaCloudBrowser({ tenantId, hotelId }, {
            platformCode: initial.platformCode, action: 'frame', sessionId,
          }, currentTicket.controller.signal)
          if (!controller.signal.aborted && responseGuard.acceptFrame(currentTicket, result)) {
            setView(result)
            if (cloudSessionActive(result, Date.now())) setFrame(result.frame ?? '')
            else { setFrame(''); setText(''); setOpened(false); setConnectionLost(true); points.current = [] }
          }
        }
      } catch (cause) {
        if (controller.signal.aborted) return
        if (!currentTicket?.controller.signal.aborted) {
          const code = cause instanceof Error ? cause.message : ''
          if (code !== 'OTA_CLOUD_BUSY') {
            setError(ERRORS[code] ?? '画面连接暂时中断，请重新打开云端窗口。')
            setOpened(false); setFrame(''); setConnectionLost(true); return
          }
        }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(() => void refresh(), 1200)
    }
    void refresh()
    return () => { controller.abort(); currentTicket?.controller.abort(); window.clearTimeout(timer) }
  }, [tenantId, hotelId, initial.platformCode, opened, sessionId, canConfigure, responseGuard])

  async function command(action: string, input?: unknown) {
    if (sending.current) return
    if (action === 'collect' && view.platformCode === 'FLIGGY'
      && (!cloudInteractionReady(view, opened, canConfigure, Date.now()) || !canReadFliggyTraffic(view))) return
    if (action === 'collect' && view.platformCode === 'DOUYIN'
      && (!cloudInteractionReady(view, opened, canConfigure, Date.now()) || !canReadDouyinHome(view))) return
    if (action === 'input' && !interactionReady) {
      setFrame(''); setText(''); setError('交互窗口已失效，请重新连接后继续操作。'); return
    }
    const ticket = responseGuard.beginCommand()
    sending.current = true; setBusy(true); setError('')
    try {
      let result = await commandOtaCloudBrowser(context, {
        platformCode: view.platformCode, action, ...(action !== 'open' && sessionId ? { sessionId } : {}),
        ...(input ? { input, sequence: responseGuard.nextSequence } : {}),
      })
      if (!alive.current || result.platformCode !== view.platformCode || !responseGuard.acceptCommand(ticket, result)) return
      if (action === 'open') {
        hadInteractiveSession.current = cloudSessionActive(result, Date.now())
        setConnectionLost(!hadInteractiveSession.current)
        setNow(Date.now()); setOpened(hadInteractiveSession.current)
      }
      let next = meituan ? nextMeituanAction(action, result) : null
      setView(next === 'inspect' ? { ...result, status: 'CHECKING_LOGIN' } : result)
      let waitingForRedirect = next === 'inspect'
      while (next && result.sessionId) {
        const currentSessionId = result.sessionId
        result = await commandOtaCloudBrowser(context, {
          platformCode: 'MEITUAN', action: next, sessionId: currentSessionId,
        })
        if (!alive.current || result.platformCode !== 'MEITUAN' || result.sessionId !== currentSessionId
          || !responseGuard.acceptCommand(ticket, result)) return
        // The official workbench iframe may still be loading after a saved login redirects.
        if (waitingForRedirect && result.status === 'LOGIN_REQUIRED' && !result.busy && cloudSessionActive(result, Date.now())) {
          waitingForRedirect = false
          await new Promise(resolve => window.setTimeout(resolve, 1800))
          if (!alive.current || !responseGuard.acceptPartial(ticket, currentSessionId)) return
          continue
        }
        setView(result)
        next = nextMeituanAction(next, result)
      }
      if (action === 'close') {
        hadInteractiveSession.current = false
        points.current = []
        setOpened(false); setFrame(''); setText(''); setFillNotice(''); setConnectionLost(false)
      }
      if (action !== 'close' && action !== 'open' && !cloudSessionActive(result, Date.now())) {
        setOpened(false); setFrame(''); setText(''); setConnectionLost(true); points.current = []
      }
      if (action !== 'input' && (!meituan || action === 'close')) onChange()
    } catch (cause) {
      if (alive.current) {
        const code = cause instanceof Error ? cause.message : ''
        setError(ERRORS[code] ?? `操作未完成（${code || '连接失败'}）`)
        if (meituan && action !== 'input') {
          setView(current => current.status === 'CHECKING_LOGIN' ? { ...current, status: 'STORE_UNVERIFIED' } : current)
          onChange()
        }
        if (['OTA_CLOUD_SESSION_EXPIRED', 'OTA_CLOUD_OWN_SESSION_REQUIRED', 'OTA_CLOUD_UNAVAILABLE'].includes(code)) {
          setOpened(false); setFrame(''); setText(''); setConnectionLost(true); points.current = []
        }
      }
    } finally { sending.current = false; if (alive.current) setBusy(false) }
  }
  async function fillSavedLogin(automatic = false) {
    if (sending.current || !interactionReady || !sessionId || view.status !== 'LOGIN_REQUIRED') return
    const ticket = responseGuard.beginCommand()
    sending.current = true; setBusy(true); setError(''); setFillNotice('')
    try {
      const filled = await fillOtaCloudLogin(context, view.platformCode, sessionId)
      if (!alive.current || !responseGuard.acceptPartial(ticket, sessionId, filled.nextSequence)) return
      const fillStatus = filled.loginFillStatus ?? filled.status
      if (fillStatus !== 'CREDENTIALS_FILLED' && fillStatus !== 'USERNAME_STAGE_FILLED') {
        setError(fillStatus === 'FORM_UNVERIFIED' ? '未识别到已核验的官方账号密码表单，请切换到官方账号密码登录页后手动再试。'
          : `填写未完成（${fillStatus}），请检查官方登录页面。`)
        return
      }
      const fresh = await commandOtaCloudBrowser(context, { platformCode: view.platformCode, action: 'frame', sessionId })
      if (!alive.current || !responseGuard.acceptCommand(ticket, fresh)) return
      setView(fresh)
      if (cloudSessionActive(fresh, Date.now())) setFrame(fresh.frame ?? '')
      else { setOpened(false); setFrame(''); setText(''); setConnectionLost(true); points.current = [] }
      setFillNotice(fillStatus === 'USERNAME_STAGE_FILLED'
        ? '已填写保存的账号。官方密码页出现后，可再点“填写已保存账号”；登录验证由您完成。'
        : '已填写保存的账号和密码。请在官方页面完成验证码及登录。')
      onChange()
    } catch (cause) {
      if (alive.current) {
        const code = cause instanceof Error ? cause.message : ''
        if (meituan && automatic && code === 'OTA_CLOUD_LOGIN_FORM_UNVERIFIED') {
          setFillNotice('暂未识别账号登录表单，将继续核对本店登录。也可在官方页面手动登录。')
          return
        }
        setError(ERRORS[code] ?? `填写未完成（${code || '连接失败'}），请检查官方登录页面。`)
        if (['OTA_CLOUD_SESSION_EXPIRED', 'OTA_CLOUD_OWN_SESSION_REQUIRED', 'OTA_CLOUD_UNAVAILABLE'].includes(code)) {
          setOpened(false); setFrame(''); setText(''); setConnectionLost(true); points.current = []
        }
      }
    } finally { sending.current = false; if (alive.current) setBusy(false) }
  }
  useEffect(() => {
    if (!interactionReady || busy || view.status !== 'LOGIN_REQUIRED' || credentialsConfigured !== true
      || !sessionId || attemptedLoginFill.current.has(sessionId)) return
    attemptedLoginFill.current.add(sessionId)
    void fillSavedLogin(true)
  }, [interactionReady, busy, view.status, credentialsConfigured, sessionId])
  useEffect(() => {
    if (!meituan || !interactionReady || busy || view.busy || error || view.status !== 'LOGIN_REQUIRED') return
    const timer = window.setInterval(() => {
      if (!document.hidden && !sending.current && !points.current.length) void command('inspect')
    }, 5000)
    return () => window.clearInterval(timer)
  }, [meituan, interactionReady, busy, view.busy, error, view.status, sessionId])
  useEffect(() => {
    if (!autoOpen || !canConfigure || automaticallyOpened.current || initial.controlledByOther || initial.busy
      || initial.status === 'UNAVAILABLE') return
    const timer = window.setTimeout(() => {
      automaticallyOpened.current = true
      void command('open')
    }, 0)
    return () => window.clearTimeout(timer)
  }, [autoOpen, canConfigure, initial.controlledByOther, initial.status, initial.busy])
  const point = (event: React.PointerEvent<HTMLImageElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: Math.max(0, Math.min(1279, Math.round((event.clientX - rect.left) * 1280 / rect.width))),
      y: Math.max(0, Math.min(799, Math.round((event.clientY - rect.top) * 800 / rect.height))) }
  }
  const remainingSeconds = view.expiresAt && Number.isFinite(Date.parse(view.expiresAt))
    ? Math.max(0, Math.ceil((Date.parse(view.expiresAt) - now) / 1000)) : null
  const remainingLabel = remainingSeconds == null ? '剩余时间待获取'
    : `${Math.floor(remainingSeconds / 60)}分${String(remainingSeconds % 60).padStart(2, '0')}秒`
  const fliggyTrial = view.platformCode === 'FLIGGY' && view.fliggyTrafficEnabled === true
  return <section className="ota-cloud-store">
    <div className="ota-cloud-heading"><h4>{view.label}</h4><span role="status">{LABELS[view.status] ?? '等待核对'}</span></div>
    {meituan ? <MeituanProgress view={view} /> : null}
    {view.platformCode === 'FLIGGY' && !fliggyTrial ? <p>登录接入测试中，经营数据采集待适配。可以在官方页面完成登录与门店核对。</p> : null}
    {view.binding ? <p>已绑定官方门店「{view.binding.propertyName}」。{view.status === 'STORE_MISMATCH'
      ? '请在官方页面切换回该店后重新核对。'
      : view.platformCode === 'DOUYIN' || view.platformCode === 'FLIGGY' ? ''
      : view.automationEnabled ? '关闭交互窗口后按计划采集。登录失效时请重新登录。' : '可在云端窗口发起手动采集。'}</p> : null}
    {view.controlledByOther ? <p role="status">另一位管理员正在操作本店，请等待对方关闭窗口。</p> : null}
    <AutomaticAttempt view={view} />
    {canConfigure ? <div className="ota-cloud-actions">
      <button type="button" disabled={busy || (opened && sessionActive) || view.busy || view.controlledByOther} onClick={() => void command('open')}>{needsReconnect ? '重新连接云端窗口' : meituan ? '核对本店并试采' : '打开云端官方登录'}</button>
      {view.status === 'UNAVAILABLE' ? <button type="button" disabled={busy} onClick={onChange}>刷新云端状态</button> : null}
      {interactionReady ? <>
        <button type="button" disabled={busy || view.busy} onClick={() => void command('inspect')}>{meituan ? '重新核对并试采' : '核对登录与门店'}</button>
        {view.status === 'LOGIN_REQUIRED' && credentialsConfigured !== false ? <button type="button" disabled={busy || view.busy} onClick={() => void fillSavedLogin()}>填写已保存账号</button> : null}
        {view.platformCode === 'CTRIP' ? <button type="button" disabled={busy || view.busy || !view.binding || !['READY', 'PARTIAL', 'COLLECTION_FAILED'].includes(view.status)} onClick={() => void command('collect')}>立即云端采集</button> : null}
        {fliggyTrial && view.binding?.propertyName?.trim() ? <button type="button" disabled={busy || !canReadFliggyTraffic(view)} onClick={() => void command('collect')}>读取飞猪流量</button> : null}
        {view.platformCode === 'DOUYIN' && view.binding ? <button type="button" disabled={busy || !canReadDouyinHome(view)} onClick={() => void command('collect')}>{view.douyinOrdersEnabled === true ? '读取抖音经营汇总与订单' : '读取抖音经营汇总'}</button> : null}
        <button type="button" disabled={busy || (meituan && view.busy)} onClick={() => void command('close')}>关闭云端窗口</button>
      </> : null}
    </div> : <p>请由平台管理员完成首次登录；您可以查看本门店采集结果。</p>}
    {needsReconnect ? <p role="status">交互窗口已失效，旧画面不能继续操作。{canConfigure ? '点击“重新连接云端窗口”恢复操作。' : '请联系平台管理员重新连接。'}</p> : null}
    {interactionReady && view.expiresAt ? <p role="status">交互窗口至 {new Date(view.expiresAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} 有效 · {remainingLabel}</p> : null}
    {view.status === 'LOGIN_REQUIRED' && credentialsConfigured === false ? <p role="status">{meituan ? '请在美团官方页面登录或完成验证，随后将自动核对本店。' : <>当前门店尚未保存平台账号密码。{onOpenAccountSettings ? <button className="text-link" type="button" onClick={onOpenAccountSettings}>前往账号设置</button> : '请先到采集设置填写。'}</>}</p> : null}
    {canConfigure && interactionReady && view.status === 'STORE_CONFIRMATION_REQUIRED' && view.candidate?.propertyName ? (
      <div className="ota-cloud-remote">
        <p>官方页面识别到「{view.candidate.propertyName}」。请核对它是否对应当前后台的「{view.label}」。</p>
        <div className="ota-cloud-actions">
          <button type="button" disabled={busy || view.busy} onClick={() => void command('bind')}>{meituan ? '确认同一家门店并试采' : '确认同一家门店'}</button>
        </div>
      </div>
    ) : null}
    {error ? <p className="error" role="alert">{error}</p> : null}
    {fillNotice && view.status === 'LOGIN_REQUIRED' ? <p role="status">{fillNotice}</p> : null}
    {view.lastErrorCode && !(meituan && view.status === 'STORE_MISMATCH') ? <p className="warning">{ERRORS[view.lastErrorCode] ?? `待处理：${view.lastErrorCode}`}</p> : null}
    {(view.platformCode === 'DOUYIN' || fliggyTrial) && <DataSummary view={view} />}
    {interactionReady ? <div className="ota-cloud-remote">
      <p>这是服务器上的官方页面。点击画面中的输入框后，在下方输入文字；验证码、扫码和滑块由您本人完成。仅用于登录与核对，勿进行订单或价格操作。</p>
      {view.platformCode === 'FLIGGY' && view.status === 'LOGIN_REQUIRED' && <p>飞猪分两步登录。点击「下一步」后，可再次点「填写已保存账号」。如验证框无响应，请先关闭云端窗口再重新打开，避免连续提交。看到酒店工作台后点「核对登录与门店」。</p>}
      <div className="ota-cloud-actions"><button type="button" onClick={() => setZoom(value => !value)}>{zoom ? '适应屏幕' : '放大画面'}</button>
        <button type="button" disabled={busy || view.busy || !interactionReady} onClick={() => void command('input', { type: 'scroll', delta: -500 })}>页面上翻</button>
        <button type="button" disabled={busy || view.busy || !interactionReady} onClick={() => void command('input', { type: 'scroll', delta: 500 })}>页面下翻</button></div>
      <div className={`ota-cloud-screen ${zoom ? 'zoomed' : ''}`}>
        <CloudFrame frame={frame} active={interactionReady} label={view.label} handlers={{
          onPointerDown: event => { if (!interactionReady || busy || view.busy) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); points.current = [point(event)] },
          onPointerMove: event => { if (!interactionReady) { points.current = []; return }; if (points.current.length && points.current.length < 99) points.current.push(point(event)) },
          onPointerUp: event => { if (!interactionReady) { points.current = []; return }; if (!points.current.length) return; const path = [...points.current, point(event)]; points.current = []; void command('input', { type: 'pointer', points: path }) },
          onPointerCancel: () => { points.current = [] },
        }} />
      </div>
      <div className="ota-cloud-input">
        <label>向已选中的官方输入框输入<input type="password" autoComplete="off" disabled={!interactionReady || busy || view.busy} value={text} maxLength={256}
          onChange={event => setText(event.target.value)} placeholder="账号、密码或验证码（发送后清空）" /></label>
        <button type="button" disabled={busy || view.busy || !interactionReady || !text} onClick={() => { const value = text; setText(''); void command('input', { type: 'text', text: value }) }}>输入到官方页面</button>
        {(['Tab', 'Enter', 'Backspace', 'Control+A'] as const).map(key => <button key={key} type="button" disabled={busy || view.busy || !interactionReady}
          onClick={() => void command('input', { type: 'key', key })}>{({ Tab: '下一个输入框', Enter: '回车', Backspace: '退格', 'Control+A': '全选当前输入框' })[key]}</button>)}
      </div>
      <small>交互窗口最长20分钟；关闭网页不会删除云端登录资料。遇到验证码不自动绕过。</small>
    </div> : null}
    {view.platformCode !== 'DOUYIN' && !fliggyTrial && <>
      <DataSummary view={view} />
      <small>昨日 / 当月好评转化率、可比竞对报价及自动预警，须完成真实数据验收后启用；缺失数据不会显示为0。</small>
    </>}
  </section>
}

export function OtaCloudBrowserPanel({ context, canConfigure, platformFilter, autoOpen = false,
  credentialsConfigured, onOpenAccountSettings, onStatusChanged }: {
  context: HotelContext; canConfigure: boolean; platformFilter?: OtaCloudPlatformCode; autoOpen?: boolean;
  credentialsConfigured?: boolean; onOpenAccountSettings?: () => void; onStatusChanged?: () => void
}) {
  const [views, setViews] = useState<OtaCloudBrowserView[]>([])
  const [meituanAccount, setMeituanAccount] = useState<OtaCloudAccountView>()
  const [accountError, setAccountError] = useState(false)
  const [enabling, setEnabling] = useState(false)
  const [enableError, setEnableError] = useState('')
  const [startMeituan, setStartMeituan] = useState(false)
  const activating = useRef<AbortController | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [revision, setRevision] = useState(0)
  const { tenantId, hotelId } = context
  const showMeituan = !platformFilter || platformFilter === 'MEITUAN'
  const changed = () => {
    setStartMeituan(false)
    setRevision(value => value + 1)
    onStatusChanged?.()
  }
  useEffect(() => () => { activating.current?.abort() }, [tenantId, hotelId])
  async function enableMeituan() {
    if (!canConfigure || accountError || loadError || activating.current || meituanAccount?.enabled
      || views.some(view => view.platformCode === 'MEITUAN')) return
    const controller = new AbortController()
    activating.current = controller
    setEnabling(true); setEnableError('')
    try {
      await saveOtaCloudAccount({ tenantId, hotelId }, {
        action: 'upsert', platformCode: 'MEITUAN', enabled: true, expectedRowVersion: meituanAccount?.rowVersion ?? 0,
      }, controller.signal)
      if (controller.signal.aborted) return
      setStartMeituan(true)
      setRevision(value => value + 1)
      onStatusChanged?.()
    } catch (cause) {
      if (!controller.signal.aborted) {
        setEnableError(ERRORS[cause instanceof Error ? cause.message : ''] ?? '未能启用美团 OTA，请刷新状态后重试。')
        setRevision(value => value + 1)
      }
    } finally {
      activating.current = null
      if (!controller.signal.aborted) setEnabling(false)
    }
  }
  useEffect(() => {
    const controller = new AbortController()
    const refresh = () => {
      if (document.hidden) return
      void Promise.all([
        loadOtaCloudBrowsers({ tenantId, hotelId }, controller.signal),
        canConfigure && showMeituan ? listOtaCloudAccounts({ tenantId, hotelId }, controller.signal).catch(() => null) : [],
      ]).then(([data, accounts]) => {
        if (controller.signal.aborted) return
        const account = accounts?.find(row => row.platformCode === 'MEITUAN')
        setMeituanAccount(account)
        setAccountError(accounts === null)
        if (account?.enabled === false) setStartMeituan(false)
        setViews(data.filter(view => view.platformCode !== 'MEITUAN' || account?.enabled !== false))
        setLoadError(false); setLoaded(true)
      }).catch(() => { if (!controller.signal.aborted) { setLoadError(true); setLoaded(true) } })
    }
    refresh()
    const timer = window.setInterval(refresh, 60_000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [tenantId, hotelId, revision, canConfigure, showMeituan])
  const visible = platformFilter ? views.filter(view => view.platformCode === platformFilter) : views
  if (!loaded) return <p role="status">正在读取云端登录状态…</p>
  return <section className="ota-cloud-panel" id="ota-cloud-browser" aria-label="云端浏览器采集">
    <h3>云端浏览器采集</h3>
    {loadError ? <p role="status">暂时无法读取云端采集状态。<button className="secondary" type="button" onClick={() => setRevision(value => value + 1)}>重试</button></p> : null}
    {!loadError && showMeituan && !visible.some(view => view.platformCode === 'MEITUAN') ? (
      <section className="ota-cloud-store">
        <div className="ota-cloud-heading"><h4>美团 OTA</h4><span role="status">
          {accountError ? '状态读取失败' : meituanAccount?.enabled || startMeituan ? '等待云端入口' : '未启用'}
        </span></div>
        <p>使用美团酒店商家标准接口，启用后先核对本店云端登录。此操作不影响别样红 PMS 和自定义来源。</p>
        {canConfigure ? <div className="ota-cloud-actions">
          {accountError || meituanAccount?.enabled || startMeituan
            ? <button type="button" onClick={() => setRevision(value => value + 1)}>刷新云端状态</button>
            : <button type="button" disabled={enabling} onClick={() => void enableMeituan()}>{enabling ? '正在启用…' : '启用并核对本店'}</button>}
        </div> : <p>请由平台管理员启用本店美团 OTA。</p>}
        {enableError ? <p role="alert" className="error">{enableError}</p> : null}
      </section>
    ) : null}
    {!loadError && !showMeituan && !visible.length ? <p>当前平台尚无云端会话入口，不能按已配置或已采集处理。</p> : null}
    {!loadError && visible.map(view => <CloudStore key={`${tenantId}:${hotelId}:${view.platformCode}`} context={context} initial={view}
      canConfigure={canConfigure} autoOpen={autoOpen || (view.platformCode === 'MEITUAN' && startMeituan)}
      credentialsConfigured={view.platformCode === 'MEITUAN' ? meituanAccount?.credentialsConfigured ?? credentialsConfigured ?? false : credentialsConfigured}
      onOpenAccountSettings={onOpenAccountSettings} onChange={changed} />)}
  </section>
}
