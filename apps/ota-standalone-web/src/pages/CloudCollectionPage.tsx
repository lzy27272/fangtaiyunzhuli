import { useEffect, useRef, useState, type FormEvent } from 'react'
import { listOtaCloudAccounts, loadOtaCloudBrowsers, saveOtaCloudAccount,
  type OtaCloudAccountView, type OtaCloudBrowserView, type OtaCloudPlatformCode,
  type SimulationHotelView } from '../api/business'
import { Icon, PlatformIcon } from '../components/ConsoleUi'
import { cloudOperatingState, currentCloudDataView, douyinHome, douyinOrders, fliggyTraffic, verifiedMeituanToday } from '../domain/cloudOperatingData'
import { OtaCloudBrowserPanel } from './OtaCloudBrowserPanel'
import { ChannelHistoryPanel } from './ChannelHistoryPanel'
import { previousDayGoodCount } from './otaReviewDashboard'

export type CollectionTab = 'overview' | 'config' | 'records' | 'settings'
const PLATFORMS: OtaCloudPlatformCode[] = ['CTRIP', 'MEITUAN', 'FLIGGY', 'DOUYIN']
const NAMES: Record<OtaCloudPlatformCode, string> = { CTRIP: '携程', MEITUAN: '美团', FLIGGY: '飞猪', DOUYIN: '抖音' }
const loginOnlyPlatform = (platformCode: OtaCloudPlatformCode, view?: OtaCloudBrowserView) =>
  platformCode === 'FLIGGY' && view?.fliggyTrafficEnabled !== true
const DATASETS: Record<string, string> = { TODAY: '今日经营', YESTERDAY: '昨日经营', LAST_7_DAYS: '近7天',
  LAST_30_DAYS: '近30天', BOOKING_HOURS: '预订时段', inventory: '房态', reviews: '评价', traffic: '流量',
  ordersByBooking: '预订订单', ordersByArrival: '入住订单', orders: '订单', REVIEW: '评价', ORDER: '订单' }
const TABS: { key: CollectionTab; label: string }[] = [
  { key: 'overview', label: '采集总览' }, { key: 'records', label: '采集记录' },
]
type HotelSnapshot = { hotel: SimulationHotelView; accounts: OtaCloudAccountView[] | null;
  views: OtaCloudBrowserView[] | null; accountError: boolean; cloudError: boolean }
type ChannelRow = { hotel: SimulationHotelView; platformCode: OtaCloudPlatformCode;
  account?: OtaCloudAccountView; view?: OtaCloudBrowserView; accountError: boolean; cloudError: boolean }
type Selection = { hotelId: string; platformCode: OtaCloudPlatformCode }

const context = (hotel: SimulationHotelView) => ({ tenantId: hotel.tenantId, hotelId: hotel.hotelId })
const historyKey = (row: ChannelRow) => [row.hotel.tenantId, row.hotel.hotelId, row.platformCode].join(':')
const hasHistory = (row: ChannelRow) => (row.platformCode === 'MEITUAN' || row.platformCode === 'CTRIP') && row.view?.binding?.propertyName?.trim()
  && row.hotel.lifecycleStatus !== 'DELETED'
const timestamp = (value?: string | null) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '尚无记录'
const jointMetricStatus = (view?: OtaCloudBrowserView) => {
  if (view?.metricHistoryError) return '指标历史保存失败'
  if (!view?.jointMetricsEnabled) return null
  const attempt = view.lastMetricAttempt
  if (!attempt) return '联合指标 · 尚无记录'
  const state = { RUNNING: '读取中', SUCCESS: '已更新', PARTIAL: '部分已更新', FAILED: '读取失败',
    RETRY: '等待重试', WRITE_FAILED: '保存失败' }[attempt.status]
  return '联合指标 · ' + state + ' · ' + timestamp(attempt.finishedAt ?? attempt.attemptedAt)
}
const shanghaiDay = (ms: number) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10)
const verifiedDatasets = (view?: OtaCloudBrowserView, nowMs = Date.now()) => {
  if (!view?.binding?.propertyName?.trim() || !Number.isFinite(nowMs) || loginOnlyPlatform(view.platformCode, view)) return []
  if (view.platformCode === 'FLIGGY') return fliggyTraffic(view) ? ['手动读取飞猪流量'] : []
  if (view.platformCode === 'DOUYIN') {
    const orders = douyinOrders(view, nowMs)
    if (orders) return ['手动读取经营汇总', orders.historical ? '历史预订订单' : '预订订单（按申请时间）']
    return douyinHome(view) ? ['手动读取经营汇总'] : []
  }
  const completed = Date.parse(view.latest?.completedAt ?? '')
  if (!Number.isFinite(completed) || completed > nowMs + 60_000
    || nowMs - completed > 3 * 3600_000 || shanghaiDay(completed) !== shanghaiDay(nowMs)) return []
  const datasets = currentCloudDataView(view, nowMs).latest?.datasets ?? {}
  return Object.entries(datasets).filter(([key, raw]) => {
    const dataset = raw as { status?: string; sourceUpdatedAt?: string;
      reviewMetrics?: Parameters<typeof previousDayGoodCount>[0] }
    if (view.platformCode === 'CTRIP') return ['inventory', 'reviews', 'traffic', 'ordersByBooking', 'ordersByArrival'].includes(key)
      && dataset?.status === 'COMPLETE'
    if (view.platformCode !== 'MEITUAN') return false
    if (key === 'TODAY') return verifiedMeituanToday(view, nowMs)
      && nowMs - Date.parse(dataset.sourceUpdatedAt ?? '') <= 70 * 60_000
    if (key === 'reviews') return dataset?.status === 'COMPLETE'
      && previousDayGoodCount(dataset.reviewMetrics) !== null
    return key === 'BOOKING_HOURS' && dataset?.status === 'COMPLETE'
  }).map(([key]) => DATASETS[key] ?? '').filter(Boolean)
}
const rowState = (row: ChannelRow, nowMs = Date.now()) => {
  if (row.hotel.lifecycleStatus === 'DELETED' || !row.hotel.collectionEnabled) return { text: '采集已停用', tone: 'muted' }
  if (row.accountError || row.cloudError) return { text: '状态读取失败', tone: 'error' }
  if (row.account?.enabled === false) return { text: '账号已停用', tone: 'muted' }
  if (row.view?.status === 'STORE_MISMATCH') return { text: '门店不匹配', tone: 'error' }
  if (row.view?.status === 'STORE_UNVERIFIED' || row.view?.status === 'STORE_CONFIRMATION_REQUIRED') return { text: '门店待核对', tone: 'warning' }
  if (row.view?.status === 'LOGIN_REQUIRED') return { text: '等待官方验证', tone: 'warning' }
  if (row.view?.status === 'UNAVAILABLE') return { text: '云端暂不可用', tone: 'error' }
  if (loginOnlyPlatform(row.platformCode, row.view)) return { text: '登录接入测试中', tone: 'warning' }
  const completed = Date.parse(row.view?.latest?.completedAt ?? '')
  const failed = Date.parse(row.view?.lastAutomaticAttempt?.finishedAt ?? row.view?.lastAutomaticAttempt?.attemptedAt ?? '')
  if (row.view?.lastAutomaticAttempt?.status === 'FAILED'
    && (!Number.isFinite(completed) || !Number.isFinite(failed) || failed >= completed))
    return { text: '最近一轮失败', tone: 'error' }
  if (row.view?.status === 'COLLECTION_FAILED') return { text: '采集未完成', tone: 'warning' }
  if (row.view?.binding?.propertyName?.trim()) {
    const state = cloudOperatingState(row.view, nowMs)
    if (state) return { text: state.label.replace(/^登录采集 · /, ''), tone: state.tone }
  }
  if (row.platformCode === 'MEITUAN' && (row.account?.enabled || row.view)) return { text: '待核对本店', tone: 'warning' }
  if (row.account?.enabled && row.account.credentialsConfigured === false) return { text: '等待账号资料', tone: 'warning' }
  if (row.account || row.view) return { text: '待登录', tone: 'muted' }
  return { text: '待接入', tone: 'muted' }
}

async function loadSnapshots(hotels: SimulationHotelView[], signal: AbortSignal): Promise<HotelSnapshot[]> {
  const snapshots: HotelSnapshot[] = new Array(hotels.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(2, hotels.length) }, async () => {
    while (!signal.aborted && next < hotels.length) {
      const index = next++
      const hotel = hotels[index]
      if (hotel.lifecycleStatus === 'DELETED') {
        snapshots[index] = { hotel, accounts: [], views: [], accountError: false, cloudError: false }
        continue
      }
      const [accountResult, cloudResult] = await Promise.allSettled([
        listOtaCloudAccounts(context(hotel), signal), loadOtaCloudBrowsers(context(hotel), signal),
      ])
      snapshots[index] = { hotel,
        accounts: accountResult.status === 'fulfilled' ? accountResult.value : null,
        views: cloudResult.status === 'fulfilled' ? cloudResult.value : null,
        accountError: accountResult.status === 'rejected', cloudError: cloudResult.status === 'rejected' }
    }
  }))
  return snapshots.filter(Boolean)
}

const accountUpsertFields = (username: string, password: string, account?: OtaCloudAccountView) => {
  const trimmed = username.trim()
  if (trimmed && password) return { username: trimmed, password }
  if (!trimmed && !password && account?.enabled === false) return {}
  return null
}

function AccountEditor({ row, onSaved }: { row: ChannelRow; onSaved: () => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const disabled = row.hotel.lifecycleStatus === 'DELETED' || !row.hotel.collectionEnabled || row.accountError
  const upsertFields = accountUpsertFields(username, password, row.account)
  const credentialsComplete = Boolean(upsertFields && 'username' in upsertFields)
  const reenableOnly = Boolean(upsertFields && !credentialsComplete)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!upsertFields) { setError('更新凭据时请同时填写平台账号和密码。'); return }
    setSaving(true); setError(''); setNotice('')
    try {
      await saveOtaCloudAccount(context(row.hotel), { action: 'upsert', platformCode: row.platformCode,
        expectedRowVersion: row.account?.rowVersion ?? 0, enabled: true, ...upsertFields })
      setNotice(credentialsComplete ? '账号资料已保存。请在官方页面完成登录与门店核对。' : '该渠道账号已重新启用。')
      setUsername(''); onSaved()
    } catch (cause) { setError(cause instanceof Error ? cause.message : '保存未完成，请重试。') }
    finally { setPassword(''); setSaving(false) }
  }
  async function disable() {
    setSaving(true); setError(''); setNotice('')
    try {
      await saveOtaCloudAccount(context(row.hotel), { action: 'disable', platformCode: row.platformCode,
        expectedRowVersion: row.account?.rowVersion ?? 0 })
      setNotice('该渠道账号已停用。'); onSaved()
    } catch (cause) { setError(cause instanceof Error ? cause.message : '停用未完成，请重试。') }
    finally { setPassword(''); setSaving(false) }
  }
  return <form className="cloud-collection-editor" onSubmit={event => void submit(event)}>
    <h3>{row.hotel.hotelCode} {row.hotel.hotelName} · {NAMES[row.platformCode]}账号资料</h3>
    <p>更新凭据时请同时填写账号和密码；仅重新启用渠道时可都留空。官方验证仍在独立云端窗口完成。</p>
    <div className="cloud-collection-fields">
      <label>平台账号<input autoComplete="off" disabled={disabled || saving} value={username} onChange={event => setUsername(event.target.value)} placeholder="更新时填写完整账号" /></label>
      <label>平台密码<input autoComplete="new-password" disabled={disabled || saving} type="password" value={password} onChange={event => setPassword(event.target.value)} placeholder="更新时填写完整密码" /></label>
    </div>
    <div className="cloud-collection-actions">
      <button className="primary-button" disabled={disabled || saving || !upsertFields} type="submit">{saving ? '正在保存…' : reenableOnly ? '重新启用渠道' : '保存账号资料'}</button>
      {row.account?.enabled ? <button className="quiet-button" disabled={disabled || saving} onClick={() => void disable()} type="button">停用此渠道</button> : null}
    </div>
    {error ? <p className="inline-message error" role="alert">{error}</p> : null}
    {notice ? <p className="inline-message success" role="status">{notice}</p> : null}
  </form>
}

const CHANNEL_FILTERS = { ALL: '全部', ATTENTION: '需处理', READY: '正常', SETUP: '待配置', OTHER: '其他' }
const RESULTS = { SUCCESS: '成功', PARTIAL: '部分成功', FAILED: '失败', RUNNING: '正在运行', RETRY: '等待重试', WRITE_FAILED: '保存失败', UNKNOWN: '待确认', NONE: '暂无记录' }
type Result = keyof typeof RESULTS
type ChannelFilter = keyof typeof CHANNEL_FILTERS
const sourceStatus = { NOT_RUN: '未执行', CAPTURED_UNVERIFIED: '待核验', NO_SAMPLE: '暂无可用样本', SUCCESS: '成功', SKIPPED_CURRENT: '仍有效', PARTIAL: '部分成功', FAILED: '失败' }

function channelGroup(row: ChannelRow, state: ReturnType<typeof rowState>): ChannelFilter {
  if (state.tone === 'ok') return 'READY'
  if (state.tone === 'error') return 'ATTENTION'
  if (state.tone === 'info' || /已停用/.test(state.text)) return 'OTHER'
  if (loginOnlyPlatform(row.platformCode, row.view) || (!row.view?.binding && row.view?.status !== 'COLLECTION_FAILED')
    || /首次采集/.test(state.text)) return 'SETUP'
  return 'ATTENTION'
}

function lastTask(row: ChannelRow, joint: boolean) {
  const view = row.view
  const fliggyTrial = row.platformCode === 'FLIGGY' && view?.fliggyTrafficEnabled === true
  if ((row.platformCode === 'DOUYIN' || fliggyTrial) && !joint && !row.cloudError && view?.status !== 'UNAVAILABLE') {
    const summary = fliggyTrial ? fliggyTraffic(view) : douyinHome(view)
    const label = fliggyTrial ? '手动读取飞猪流量' : douyinOrders(view) ? '手动读取经营汇总与订单' : '手动读取经营汇总'
    const result: Result = view?.status === 'COLLECTING' ? 'RUNNING' : view?.status === 'COLLECTION_FAILED' ? 'FAILED'
      : summary ? 'PARTIAL' : 'NONE'
    return { result, slot: '', tone: result === 'FAILED' ? 'error' : result === 'PARTIAL' ? 'warning' : 'muted',
      at: result === 'PARTIAL' ? view?.latest?.completedAt : undefined,
      detail: result === 'PARTIAL' ? label : '仅支持' + label }
  }
  const attempt = joint ? view?.lastMetricAttempt : view?.lastAutomaticAttempt
  const result: Result = row.cloudError || view?.status === 'UNAVAILABLE' ? 'UNKNOWN'
    : attempt?.status ?? 'NONE'
  const slot = attempt && 'slotKey' in attempt && typeof attempt.slotKey === 'string'
    && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3])$/.test(attempt.slotKey) ? attempt.slotKey : ''
  const tone = result === 'SUCCESS' ? 'ok' : result === 'PARTIAL' || result === 'RETRY' ? 'warning'
    : result === 'FAILED' || result === 'WRITE_FAILED' ? 'error' : 'muted'
  const at = attempt?.finishedAt ?? attempt?.attemptedAt
  const normal = view?.lastAutomaticAttempt
  const detail = result === 'UNKNOWN' ? '读取失败' : loginOnlyPlatform(row.platformCode, view) ? '经营数据采集待适配'
    : joint ? jointMetricStatus(view) ?? '未启用联合采集'
    : normal?.errorCode ?? (normal?.sources && Object.entries(normal.sources).map(([key, value]) =>
      (DATASETS[key] ?? key) + ' · ' + (sourceStatus[value?.status] ?? '待核验')).join('，'))
  return { result, slot, tone, at, detail }
}

function shortTime(at?: string) {
  if (!at || !Number.isFinite(Date.parse(at))) return '尚无记录'
  const local = new Date(Date.parse(at) + 8 * 3600_000).toISOString()
  return (local.slice(0, 10) === shanghaiDay(Date.now()) ? '' : local.slice(5, 10) + ' ') + local.slice(11, 16)
}

type CollectionProps = {
  hotels: SimulationHotelView[]; canConfigure: boolean; tab: CollectionTab; onTabChange: (tab: CollectionTab) => void
  initialHotelId?: string
}

export function CloudCollectionPage(props: CollectionProps) {
  const { tab, onTabChange } = props
  const [revision, setRevision] = useState(0)
  return <div className="console-page cloud-collection-page">
    <div className="workspace-head"><h1>采集管理</h1>
      <button type="button" className="quiet-button" onClick={() => setRevision(value => value + 1)}><Icon name="refresh" size={15}/>刷新状态</button>
    </div>
    <nav className="cloud-collection-tabs" aria-label="采集功能">{TABS.map(item => <button key={item.key} className={(tab === 'records' ? tab : 'overview') === item.key ? 'active' : ''} type="button" onClick={() => onTabChange(item.key)}>{item.label}</button>)}</nav>
    <CollectionChannels {...props} refresh={revision} />
  </div>
}

function CollectionChannels({ hotels, canConfigure, tab, onTabChange, initialHotelId, refresh }: CollectionProps & { refresh: number }) {
  const [snapshots, setSnapshots] = useState<HotelSnapshot[]>([])
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const [hotelFilter, setHotelFilter] = useState(initialHotelId ?? '')
  const [platformFilter, setPlatformFilter] = useState<OtaCloudPlatformCode | ''>('')
  const [selected, setSelected] = useState<Selection | null>(null)
  const [editing, setEditing] = useState<Selection | null>(null)
  const [history, setHistory] = useState<string | null>(null)
  const historyTrigger = useRef<HTMLButtonElement>(null)
  const detailRef = useRef<HTMLElement>(null)
  const editorRef = useRef<HTMLDivElement>(null)
  const returnScrollY = useRef<number | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    setSnapshots([]); setLoading(true)
    void loadSnapshots(hotels, controller.signal).then(rows => {
      if (!controller.signal.aborted) setSnapshots(rows)
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [hotels, revision, refresh])
  const rows = snapshots.flatMap(({ hotel, accounts, views, accountError, cloudError }) => {
    const available = new Set<OtaCloudPlatformCode>(canConfigure ? PLATFORMS : [])
    for (const item of accounts ?? []) available.add(item.platformCode)
    for (const item of views ?? []) available.add(item.platformCode)
    return [...available].map(platformCode => ({ hotel, platformCode,
      account: accounts?.find(item => item.platformCode === platformCode),
      view: views?.find(item => item.platformCode === platformCode), accountError, cloudError }))
  })
  const isRecords = tab === 'records'
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState<ChannelFilter>('ALL')
  const [result, setResult] = useState<Result | ''>('')
  const [joint, setJoint] = useState(false)
  const [slot, setSlot] = useState('')
  const [page, setPage] = useState(0)
  const [connecting, setConnecting] = useState(false)
  const q = query.trim().toLowerCase()
  const filtered = rows.filter(row => (!hotelFilter || row.hotel.hotelId === hotelFilter)
    && (!platformFilter || row.platformCode === platformFilter)
    && (!q || [row.hotel.hotelCode, row.hotel.hotelName, NAMES[row.platformCode]].some(text => text.toLowerCase().includes(q))))
    .map(row => {
      const state = rowState(row)
      return { ...row, state, group: channelGroup(row, state), task: lastTask(row, joint) }
    })
  const tasks = filtered.filter(row => !joint || row.view?.jointMetricsEnabled || row.view?.lastMetricAttempt || row.view?.metricHistoryError)
  const slots = [...new Set(tasks.map(row => row.task.slot).filter(Boolean))].sort().reverse()
  const activeSlot = slots.includes(slot) ? slot : ''
  const inPeriod = tasks.filter(row => !activeSlot || row.task.slot === activeSlot)
  const shown = isRecords
    ? inPeriod.filter(row => !result || row.task.result === result)
        .sort((a, b) => (Date.parse(b.task.at ?? '') || 0) - (Date.parse(a.task.at ?? '') || 0))
    : filtered.filter(row => group === 'ALL' || row.group === group)
        .sort((a, b) => Number(b.group === 'ATTENTION') - Number(a.group === 'ATTENTION'))
  const size = 8
  const lastPage = Math.max(0, Math.ceil(shown.length / size) - 1)
  const current = Math.min(page, lastPage)
  const visible = shown.slice(current * size, (current + 1) * size)
  const archived = isRecords && history ? visible.find(row => historyKey(row) === history && hasHistory(row)
    && hotels.some(hotel => hotel.tenantId === row.hotel.tenantId && hotel.hotelId === row.hotel.hotelId)) : null
  useEffect(() => { setHistory(null); setPage(0) }, [isRecords, hotelFilter, platformFilter, query, group, joint, slot, result])
  useEffect(() => { setHistory(null) }, [page])
  useEffect(() => { setSlot('') }, [joint, hotelFilter, platformFilter, query])
  const active = selected && rows.find(row => row.hotel.hotelId === selected.hotelId && row.platformCode === selected.platformCode)
  const editor = editing && rows.find(row => row.hotel.hotelId === editing.hotelId && row.platformCode === editing.platformCode)
  const waiting = shown.find(row => row.hotel.collectionEnabled && !row.accountError && !row.cloudError
    && ['STORE_UNVERIFIED', 'STORE_CONFIRMATION_REQUIRED', 'LOGIN_REQUIRED', 'STORE_MISMATCH'].includes(row.view?.status ?? ''))
  const readFailed = snapshots.some(item => item.accountError || item.cloudError)
  const open = (row: ChannelRow) => {
    returnScrollY.current = window.scrollY
    setSelected({ hotelId: row.hotel.hotelId, platformCode: row.platformCode }); onTabChange('config')
  }
  const edit = (row: ChannelRow) => {
    if (!selected || selected.hotelId !== row.hotel.hotelId || selected.platformCode !== row.platformCode)
      returnScrollY.current = window.scrollY
    setEditing({ hotelId: row.hotel.hotelId, platformCode: row.platformCode }); onTabChange('settings')
  }
  const backToList = () => {
    if (active?.platformCode === 'MEITUAN' || active?.platformCode === 'DOUYIN' || active?.platformCode === 'FLIGGY') setRevision(value => value + 1)
    setSelected(null); setEditing(null); onTabChange('overview')
    const previous = returnScrollY.current
    if (previous !== null) window.requestAnimationFrame(() => window.scrollTo({ top: previous, behavior: 'instant' }))
  }
  useEffect(() => {
    const target = tab === 'config' ? detailRef.current : tab === 'settings' ? editorRef.current : null
    if (!target) return
    target.scrollIntoView({ block: 'start' })
    target.focus({ preventScroll: true })
  }, [tab, active?.hotel.hotelId, active?.platformCode, editor?.hotel.hotelId, editor?.platformCode])
  return <>
    {waiting && tab === 'overview' && group !== 'ATTENTION' ? <div className="cloud-collection-attention" role="status"><strong>当前需要处理：{waiting.hotel.hotelCode} {waiting.hotel.hotelName} · {NAMES[waiting.platformCode]}</strong><span>{rowState(waiting).text}，完成官方验证后再核对门店。</span>
      {canConfigure ? <button className="quiet-button" type="button" onClick={() => open(waiting)}>继续处理</button> : null}</div> : null}
    {readFailed ? <p className="inline-message warning" role="status">部分门店渠道状态读取失败，现有数据仍按原状态显示；请刷新状态后重试。</p> : null}
    {loading ? <p className="loading-state" role="status">正在读取授权门店与渠道状态…</p> : null}
    {editor && canConfigure && tab === 'settings' ? <div ref={editorRef} className="cloud-collection-editor-focus" tabIndex={-1}>
      <button className="quiet-button" type="button" onClick={backToList}>返回列表</button>
      <AccountEditor key={`${editor.hotel.hotelId}:${editor.platformCode}`} row={editor} onSaved={() => setRevision(value => value + 1)} />
    </div> : null}
    {active && tab === 'config' ? <section ref={detailRef} tabIndex={-1} className="cloud-collection-detail"><div className="cloud-collection-detail-head"><div><p className="section-kicker">采集配置 / 平台验证</p><h2>{active.hotel.hotelCode} {active.hotel.hotelName} · {NAMES[active.platformCode]}</h2><p>官方页面登录、门店核对与采集结果按该门店独立保存。</p></div>
      <button className="quiet-button" type="button" onClick={backToList}>返回列表</button></div>
      {!active.hotel.collectionEnabled ? <p className="inline-message warning">本店采集已停用。请先在门店配置中核对启用状态。</p>
        : <OtaCloudBrowserPanel key={`${active.hotel.tenantId}:${active.hotel.hotelId}:${active.platformCode}`} context={context(active.hotel)} canConfigure={canConfigure}
            platformFilter={active.platformCode} autoOpen={canConfigure && active.platformCode !== 'MEITUAN'} credentialsConfigured={active.account?.credentialsConfigured}
            onOpenAccountSettings={() => edit(active)} />}</section> : null}
    {!loading && archived && (archived.platformCode === 'MEITUAN' || archived.platformCode === 'CTRIP')
      ? <ChannelHistoryPanel key={history} context={context(archived.hotel)} platform={archived.platformCode}
          title={archived.hotel.hotelCode + ' ' + archived.hotel.hotelName + ' · ' + NAMES[archived.platformCode]}
          onClose={() => { setHistory(null); historyTrigger.current?.focus() }} /> : null}
    {!loading && isRecords && <section className="cw-panel cw-periods">
      <div className="cw-bar">
        <h2>采集时段</h2>
        <div className="cw-toggle">{['常规采集', '联合采集'].map((label, index) =>
          <button type="button" key={label} aria-pressed={joint === Boolean(index)}
            onClick={() => { setJoint(Boolean(index)); setResult('') }}>{label}</button>)}</div>
      </div>
      <p>每个渠道仅统计最近一轮任务。已绑定的携程、美团可在“指标历史”按日期查看快照。</p>
      {slots.length > 0 && <div className="cw-slots">
        {['', ...slots].map(key => {
          const matches = tasks.filter(row => key ? row.task.slot === key : row.task.slot)
          const success = matches.filter(row => row.task.result === 'SUCCESS').length
          return <button type="button" key={key} aria-pressed={activeSlot === key} onClick={() => setSlot(key)}>
            <strong>{key ? key.slice(5).replace('T', ' ') + ':00' : '全部时段'}</strong>
            <i><b style={{width: 100 * success / matches.length + '%'}}/></i>
            <small>{success}/{matches.length} 成功</small>
          </button>
        })}
      </div>}
    </section>}
    {!loading && <section className="cw-panel">
      <div className="cw-bar cw-controls">
        {isRecords ? <h2>{activeSlot ? activeSlot.slice(5).replace('T', ' ') + ':00 时段' : '最近一轮采集'}</h2>
          : <div className="cw-counts">{(Object.keys(CHANNEL_FILTERS) as ChannelFilter[]).map(code => {
            const total = filtered.filter(row => code === 'ALL' || row.group === code).length
            return code !== 'OTHER' || total || group === code ? <button key={code} type="button" aria-pressed={group === code}
              onClick={() => setGroup(code)}>{CHANNEL_FILTERS[code]} <b>{total}</b></button> : null
          })}</div>}
        <div className="cw-search-tools">
          <label className="search-field"><Icon name="search" size={16}/><input type="search" aria-label="搜索门店"
            placeholder="搜索门店名称或编号" value={query} onChange={e => setQuery(e.target.value)}/></label>
          <select aria-label="选择门店" value={hotelFilter} onChange={e => setHotelFilter(e.target.value)}>
            <option value="">全部门店</option>{hotels.map(hotel => <option key={hotel.hotelId} value={hotel.hotelId}>{hotel.hotelCode} {hotel.hotelName}</option>)}
          </select>
          <select aria-label="选择平台" value={platformFilter} onChange={e => setPlatformFilter(e.target.value as OtaCloudPlatformCode | '')}>
            <option value="">全部平台</option>{PLATFORMS.map(platform => <option key={platform} value={platform}>{NAMES[platform]}</option>)}
          </select>
          {isRecords ? <select aria-label="筛选结果" value={result} onChange={e => setResult(e.target.value as Result | '')}>
            <option value="">全部结果</option>{(Object.keys(RESULTS) as Result[]).map(code => <option key={code} value={code}>{RESULTS[code]}</option>)}
          </select> : canConfigure && <button className="primary-button" type="button" aria-expanded={connecting}
            onClick={() => setConnecting(!connecting)}><Icon name="plus" size={15}/>接入渠道</button>}
        </div>
      </div>
      {!isRecords && connecting && canConfigure && <div className="cw-connect">
        <label>选择要接入的门店和渠道<select value="" onChange={e => {
          const row = filtered.find(item => historyKey(item) === e.target.value)
          if (row) { setConnecting(false); open(row) }
        }}>
          <option value="">请选择</option>{filtered.filter(row => row.hotel.collectionEnabled && row.hotel.lifecycleStatus !== 'DELETED')
            .map(row => <option key={historyKey(row)} value={historyKey(row)}>
              {row.hotel.hotelCode} {row.hotel.hotelName} · {NAMES[row.platformCode]} · {row.state.text}
            </option>)}
        </select></label>
      </div>}
      {isRecords && <div className="cw-results">{(['SUCCESS', 'PARTIAL', 'FAILED'] as const).map(code =>
        <button type="button" key={code} aria-pressed={result === code} onClick={() => setResult(result === code ? '' : code)}>
          {RESULTS[code]} {inPeriod.filter(row => row.task.result === code).length}
        </button>)}</div>}
      <div className="cw-line cw-header" aria-hidden="true">
        <span>门店</span><span>渠道</span><span>{isRecords ? '结果' : '运行状态'}</span><span>核验详情</span>
        <span>{isRecords ? '任务时间' : '最近采集'}</span><span>操作</span>
      </div>
      {visible.map(row => {
        const { task, state, hotel, platformCode, view } = row
        const verified = [...new Set(verifiedDatasets(view))].join('、')
        const at = isRecords ? task.at : loginOnlyPlatform(platformCode, view) ? undefined : view?.latest?.completedAt
        const detail = row.cloudError ? '状态待确认' : loginOnlyPlatform(platformCode, view) ? '经营数据采集待适配'
          : verified || (view?.binding ? '暂无已核验数据' : view ? '待官方登录或核对' : '尚无云端会话')
        const login = canConfigure && hotel.collectionEnabled && !row.cloudError && view?.status === 'LOGIN_REQUIRED'
        return <article key={historyKey(row)} className="cw-line">
          <div className="cw-hotel"><small>{hotel.hotelCode}</small> <strong>{hotel.hotelName}</strong></div>
          <div className="cw-platform"><PlatformIcon name={platformCode} size={22}/>{NAMES[platformCode]}</div>
          <div className="cw-state"><span className={'cw-tag ' + (isRecords ? task.tone : login ? 'error' : state.tone)}>
            {isRecords ? RESULTS[task.result] : state.text}</span></div>
          <div className="cw-detail">{isRecords ? <>
            {task.detail || '—'}{!joint && jointMetricStatus(view) && <small>{jointMetricStatus(view)}</small>}
          </> : <>
            {detail}{view?.binding && <small>已核对 · {view.binding.propertyName}</small>}
            {view?.lastErrorCode && <small>{view.lastErrorCode}</small>}
            {tab === 'settings' && !row.accountError && <small>{row.account?.credentialsConfigured ? '账号资料已保存' : '账号资料未保存'}</small>}
          </>}</div>
          <time className="cw-time" title={timestamp(at)}>{row.cloudError ? '读取失败' : shortTime(at)}</time>
          <div className="cw-actions"><button className="row-action" type="button" onClick={() => open(row)}>
            {isRecords ? '查看来源' : login ? '修复登录' : view?.binding ? '查看结果' : canConfigure ? '继续接入' : '查看状态'}
            <Icon name="chevron" size={14}/></button>
            {isRecords ? hasHistory(row) && <button className="row-action" type="button" aria-expanded={archived === row}
              onClick={event => { historyTrigger.current = event.currentTarget; setHistory(archived === row ? null : historyKey(row)) }}>
              {archived === row ? '收起历史' : '指标历史'}</button>
              : canConfigure && <button className="row-action" type="button" onClick={() => edit(row)}>账号设置</button>}
          </div>
        </article>
      })}
      {!shown.length && <p className="empty-state">{readFailed ? '渠道状态读取失败，暂不能判断是否已配置。' : '当前筛选条件下没有匹配的渠道。'}</p>}
      <footer className="cw-footer">
        <span>{shown.length ? '显示 ' + (current * size + 1) + '–' + (current * size + visible.length) + ' 条，' : ''}共 {shown.length} 条</span>
        {lastPage > 0 && <><button type="button" disabled={!current} onClick={() => setPage(current - 1)}>上一页</button>
          <span>{current + 1}/{lastPage + 1}</span>
          <button type="button" disabled={current === lastPage} onClick={() => setPage(current + 1)}>下一页</button></>}
      </footer>
    </section>}
    {!isRecords && <a className="cw-legacy" href="https://www.sfgzt.cn/ota-collector/" target="_blank" rel="noopener noreferrer">打开原采集助手</a>}
  </>
}
