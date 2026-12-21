import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { listOtaCloudAccounts, loadOtaCloudBrowsers, saveOtaCloudAccount,
  type OtaCloudAccountView, type OtaCloudBrowserView, type OtaCloudPlatformCode,
  type SimulationHotelView } from '../api/business'
import { PlatformIcon } from '../components/ConsoleUi'
import { cloudOperatingState, currentCloudDataView, verifiedMeituanToday } from '../domain/cloudOperatingData'
import { OtaCloudBrowserPanel } from './OtaCloudBrowserPanel'
import { ChannelHistoryPanel } from './ChannelHistoryPanel'
import { previousDayGoodCount } from './otaReviewDashboard'

const CompetitionPage = lazy(() => import('./CompetitionPage'))
export type CollectionTab = 'overview' | 'competition' | 'config' | 'records' | 'settings'
const PLATFORMS: OtaCloudPlatformCode[] = ['CTRIP', 'MEITUAN', 'FLIGGY', 'DOUYIN']
const NAMES: Record<OtaCloudPlatformCode, string> = { CTRIP: '携程', MEITUAN: '美团', FLIGGY: '飞猪', DOUYIN: '抖音' }
const loginOnlyPlatform = (platformCode: OtaCloudPlatformCode) => platformCode === 'FLIGGY' || platformCode === 'DOUYIN'
const DATASETS: Record<string, string> = { TODAY: '今日经营', YESTERDAY: '昨日经营', LAST_7_DAYS: '近7天',
  LAST_30_DAYS: '近30天', BOOKING_HOURS: '预订时段', inventory: '房态', reviews: '评价', traffic: '流量',
  ordersByBooking: '预订订单', ordersByArrival: '入住订单', orders: '订单', REVIEW: '评价', ORDER: '订单' }
const TABS: { key: CollectionTab; label: string }[] = [
  { key: 'overview', label: '采集总览' }, { key: 'competition', label: '竞争圈分析' },
  { key: 'config', label: '采集配置' },
  { key: 'records', label: '采集记录' }, { key: 'settings', label: '采集设置' },
]
type HotelSnapshot = { hotel: SimulationHotelView; accounts: OtaCloudAccountView[] | null;
  views: OtaCloudBrowserView[] | null; accountError: boolean; cloudError: boolean }
type ChannelRow = { hotel: SimulationHotelView; platformCode: OtaCloudPlatformCode;
  account?: OtaCloudAccountView; view?: OtaCloudBrowserView; accountError: boolean; cloudError: boolean }
type Selection = { hotelId: string; platformCode: OtaCloudPlatformCode }

const context = (hotel: SimulationHotelView) => ({ tenantId: hotel.tenantId, hotelId: hotel.hotelId })
const historyKey = (row: ChannelRow) => [row.hotel.tenantId, row.hotel.hotelId, row.platformCode].join(':')
const hasHistory = (row: ChannelRow) => !loginOnlyPlatform(row.platformCode) && row.view?.binding?.propertyName?.trim()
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
  if (!view?.binding?.propertyName?.trim() || !Number.isFinite(nowMs) || loginOnlyPlatform(view.platformCode)) return []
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
  if (loginOnlyPlatform(row.platformCode)) return { text: '登录接入测试中', tone: 'warning' }
  if (row.account?.enabled === false) return { text: '账号已停用', tone: 'muted' }
  if (row.view?.status === 'STORE_MISMATCH') return { text: '门店不匹配', tone: 'error' }
  if (row.view?.status === 'STORE_UNVERIFIED' || row.view?.status === 'STORE_CONFIRMATION_REQUIRED') return { text: '门店待核对', tone: 'warning' }
  if (row.view?.status === 'LOGIN_REQUIRED') return { text: '等待官方验证', tone: 'warning' }
  if (row.view?.status === 'UNAVAILABLE') return { text: '云端暂不可用', tone: 'error' }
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

type CollectionProps = {
  hotels: SimulationHotelView[]; canConfigure: boolean; tab: CollectionTab; onTabChange: (tab: CollectionTab) => void
  competitionHotel?: string
}

export function CloudCollectionPage(props: CollectionProps) {
  const { hotels, tab, onTabChange, competitionHotel } = props
  return <div className="console-page cloud-collection-page">
    <nav className="cloud-collection-tabs" aria-label="采集功能">{TABS.map(item => <button key={item.key} className={tab === item.key ? 'active' : ''} type="button" onClick={() => onTabChange(item.key)}>{item.label}</button>)}</nav>
    {tab === 'competition'
      ? <Suspense fallback={<p role="status">正在打开竞争圈分析…</p>}><CompetitionPage hotels={hotels} initialHotelCode={competitionHotel} /></Suspense>
      : <CollectionChannels {...props} />}
  </div>
}

function CollectionChannels({ hotels, canConfigure, tab, onTabChange }: CollectionProps) {
  const [snapshots, setSnapshots] = useState<HotelSnapshot[]>([])
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const [hotelFilter, setHotelFilter] = useState('')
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
  }, [hotels, revision])
  const rows = snapshots.flatMap(({ hotel, accounts, views, accountError, cloudError }) => {
    const available = new Set<OtaCloudPlatformCode>(canConfigure ? PLATFORMS : [])
    for (const item of accounts ?? []) available.add(item.platformCode)
    for (const item of views ?? []) available.add(item.platformCode)
    return [...available].map(platformCode => ({ hotel, platformCode,
      account: accounts?.find(item => item.platformCode === platformCode),
      view: views?.find(item => item.platformCode === platformCode), accountError, cloudError }))
  })
  const shown = rows.filter(row => (!hotelFilter || row.hotel.hotelId === hotelFilter)
    && (!platformFilter || row.platformCode === platformFilter))
  const archived = tab === 'records' && history ? shown.find(row => historyKey(row) === history && hasHistory(row)
    && hotels.some(hotel => hotel.tenantId === row.hotel.tenantId && hotel.hotelId === row.hotel.hotelId)) : null
  useEffect(() => { setHistory(null) }, [tab, hotelFilter, platformFilter])
  const active = selected && rows.find(row => row.hotel.hotelId === selected.hotelId && row.platformCode === selected.platformCode)
  const editor = editing && rows.find(row => row.hotel.hotelId === editing.hotelId && row.platformCode === editing.platformCode)
  const waiting = rows.find(row => row.hotel.collectionEnabled && !row.accountError && !row.cloudError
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
    if (active?.platformCode === 'MEITUAN') setRevision(value => value + 1)
    setSelected(null); setEditing(null)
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
    <div className="cloud-collection-heading"><div><p className="section-kicker">采集 / 多门店渠道</p><h1>多门店渠道接入</h1><p>统一查看已授权门店的官方登录、核对与采集结果。未核验数据保持待处理。</p></div>
      <div className="cloud-collection-summary"><span>{hotels.length} 家授权门店</span><span>{loading ? '正在读取渠道' : `${rows.length} 个渠道入口`}</span><span>采集结果逐项核验</span></div></div>
    {waiting && tab !== 'records' ? <div className="cloud-collection-attention" role="status"><strong>当前需要处理：{waiting.hotel.hotelCode} {waiting.hotel.hotelName} · {NAMES[waiting.platformCode]}</strong><span>{rowState(waiting).text}，完成官方验证后再核对门店。</span>
      {canConfigure ? <button className="quiet-button" type="button" onClick={() => open(waiting)}>继续处理</button> : null}</div> : null}
    {readFailed ? <p className="inline-message warning" role="status">部分门店渠道状态读取失败，现有数据仍按原状态显示；请刷新状态后重试。</p> : null}
    <div className="cloud-collection-toolbar"><label>门店<select value={hotelFilter} onChange={event => setHotelFilter(event.target.value)}><option value="">全部门店</option>{hotels.map(hotel => <option key={hotel.hotelId} value={hotel.hotelId}>{hotel.hotelCode} {hotel.hotelName}</option>)}</select></label>
      <label>平台<select value={platformFilter} onChange={event => setPlatformFilter(event.target.value as OtaCloudPlatformCode | '')}><option value="">全部平台</option>{PLATFORMS.map(platform => <option key={platform} value={platform}>{NAMES[platform]}</option>)}</select></label>
      <button className="quiet-button" type="button" onClick={() => setRevision(value => value + 1)}>刷新状态</button></div>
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
    {!loading && tab === 'records' ? <section className="cloud-collection-card"><h2>最近一轮采集</h2><p>下表显示各渠道最近一次自动任务。已绑定的美团、携程渠道可按日期查看指标历史。</p>
      <div className="cloud-collection-table-wrap"><table><thead><tr><th>门店 / 平台</th><th>最近任务</th><th>结果</th><th>来源状态</th><th>操作</th></tr></thead><tbody>{shown.map(row => { const attempt = row.view?.lastAutomaticAttempt
        const joint = jointMetricStatus(row.view)
        return <tr key={`${row.hotel.hotelId}:${row.platformCode}`}><td>{row.hotel.hotelCode} {row.hotel.hotelName} · {NAMES[row.platformCode]}</td><td>{row.cloudError ? '读取失败' : timestamp(attempt?.finishedAt ?? attempt?.attemptedAt)}</td>
          <td>{row.cloudError ? '状态待确认' : loginOnlyPlatform(row.platformCode) ? '登录接入测试中' : attempt ? ({ SUCCESS: '本轮成功', PARTIAL: '本轮部分成功', FAILED: '本轮失败', RUNNING: '正在运行' } as const)[attempt.status] : '暂无最近一轮任务'}
            {joint ? <small className="cloud-collection-code">{joint}</small> : null}</td>
          <td>{loginOnlyPlatform(row.platformCode) ? '经营数据采集待适配' : attempt?.errorCode ?? (attempt?.sources ? Object.entries(attempt.sources).map(([key, value]) => `${DATASETS[key] ?? key}：${value?.status ?? '待核'}`).join('；') : '—')}</td>
          <td><button className="row-action" type="button" onClick={() => open(row)}>查看来源</button>
            {hasHistory(row) ? <button className="row-action" type="button" aria-expanded={archived === row}
              onClick={event => { historyTrigger.current = event.currentTarget; setHistory(archived === row ? null : historyKey(row)) }}>
              {archived === row ? '收起历史' : '指标历史'}</button> : null}</td></tr> })}</tbody></table></div></section>
      : !loading ? <section className="cloud-collection-card"><div className="cloud-collection-card-head"><div><h2>{tab === 'settings' ? '渠道账号与启用状态' : '渠道采集状态'}</h2><p>读取失败与未配置分别显示；账号密码不回显。</p></div>
        <a href="https://www.sfgzt.cn/ota-collector/" target="_blank" rel="noopener noreferrer">打开原采集助手</a></div>
        <div className="cloud-collection-table-wrap"><table><thead><tr><th>门店</th><th>平台</th><th>登录与门店</th><th>已核验数据</th><th>当前状态</th><th>操作</th></tr></thead><tbody>{shown.map(row => {
          const state = rowState(row), verified = verifiedDatasets(row.view)
          return <tr key={`${row.hotel.hotelId}:${row.platformCode}`}><td><strong>{row.hotel.hotelCode} {row.hotel.hotelName}</strong></td>
            <td><span className="cloud-collection-platform"><PlatformIcon name={row.platformCode} size={22} />{NAMES[row.platformCode]}</span></td>
            <td>{row.cloudError ? '连接状态读取失败' : row.view?.binding ? `已核对 · ${row.view.binding.propertyName}` : row.view ? '待官方登录或核对' : '尚无云端会话'}
              {tab === 'settings' && !row.accountError ? <small className="cloud-collection-code">{row.account?.credentialsConfigured ? '账号资料已保存' : '账号资料未保存'}</small> : null}</td>
            <td>{row.cloudError ? '状态待确认' : loginOnlyPlatform(row.platformCode) ? '经营数据采集待适配' : verified.length ? [...new Set(verified)].join('、') : '—'}
              {!loginOnlyPlatform(row.platformCode) && row.view?.latest?.completedAt ? <small className="cloud-collection-code">最近采集 {timestamp(row.view.latest.completedAt)}</small> : null}</td>
            <td><span className={`cloud-collection-state ${state.tone}`}>{state.text}</span>{row.view?.lastErrorCode ? <small className="cloud-collection-code">{row.view.lastErrorCode}</small> : null}</td>
            <td><button className="row-action" type="button" onClick={() => open(row)}>{row.view?.binding ? '查看结果' : canConfigure ? '继续接入' : '查看状态'}</button>
              {canConfigure ? <button className="row-action" type="button" onClick={() => edit(row)}>账号设置</button> : null}</td></tr> })}</tbody></table></div>
        {!shown.length ? <p className="empty-state">{readFailed ? '渠道状态读取失败，暂不能判断是否已配置。' : '当前筛选条件下没有渠道入口。'}</p> : null}</section> : null}
  </>
}
