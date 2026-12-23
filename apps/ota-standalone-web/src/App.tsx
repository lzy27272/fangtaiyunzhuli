import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { hasRefreshContext, login, logout, refreshSession } from './api/auth'
import type { OtaPlatformCode, SimulationHotelView } from './api/business'
import { isHourlyForecastPilot } from './api/hourlyForecast'
import { clearSession, getSession, setSession, type AuthSession } from './auth/session'
import { Brand, Icon, LoadingState } from './components/ConsoleUi'
import AnalysisWorkspace, { HotelPicker, type Destination } from './pages/AnalysisWorkspace'
import { CollectionNavigation } from './components/CollectionNavigation'
import { CloudCollectionPage, type CollectionTab } from './pages/CloudCollectionPage'
import { ExceptionCenterPage } from './pages/ExceptionCenterPage'
import { NewStoreWizard } from './pages/NewStoreWizard'
import { PeoplePermissionsPage, type PeopleTab } from './pages/PeoplePermissionsPage'
import { PersonalSecurityPage } from './pages/PersonalSecurityPage'
import {
  loadAuthorizedHotels,
  StoreDetailPage,
  StoreOverviewPage,
  type CollectionSection,
  type StoreOpenOptions,
  type StoreTab,
} from './pages/StoreConsolePage'

const OperationsPage = lazy(() => import('./pages/operations/OperationsPage'))
type AppPage = 'stores' | 'operations' | 'collection' | 'exceptions' | 'people' | 'security' | 'store-detail' | 'new-store' | 'tasks' | 'policy' | 'settings'
function operationsLink() {
  const query = new URLSearchParams(window.location.search)
  const codes = query.getAll('operationsHotel'), tasks = query.getAll('operationsTask')
  if (codes.length !== 1 || !/^\d{3,12}$/.test(codes[0]) || tasks.length > 1
    || (tasks.length && !/^[A-Za-z0-9_-]{1,64}$/.test(tasks[0]))) return null
  return { code: codes[0], taskId: tasks[0] }
}
const REPAIR_HOTEL_QUERY_PARAM = 'repairHotel'
const FORECAST_PILOT_QUERY_PARAM = 'forecastPilot'

function competitionLink() {
  const query = new URLSearchParams(window.location.search)
  if (query.get('competition') !== '1') return null
  const codes = query.getAll('competitionHotel')
  const invalid = codes.length > 1 || (codes.length===1 && !/^\d{3,12}$/.test(codes[0]))
  return { code: invalid ? '' : codes[0] ?? '', invalid }
}

const forecastPilotFromLocation = () => {
  const values = new URLSearchParams(window.location.search).getAll(FORECAST_PILOT_QUERY_PARAM)
  return values.length === 1 && values[0] === '009'
}

const repairHotelCodeFromLocation = () => {
  const values = new URLSearchParams(window.location.search)
    .getAll(REPAIR_HOTEL_QUERY_PARAM)
  return values.length === 1 && /^[0-9]{3}$/u.test(values[0])
    ? values[0]
    : null
}

const clearRepairHotelFromLocation = () => {
  const current = new URL(window.location.href)
  current.searchParams.delete(REPAIR_HOTEL_QUERY_PARAM)
  window.history.replaceState(
    {},
    '',
    `${current.pathname}${current.search}${current.hash}`,
  )
}

function LoginPanel({ expired, repairHotelCode, forecastPilot, onAuthenticated }: { expired: boolean; repairHotelCode: string | null; forecastPilot: boolean; onAuthenticated: (session: AuthSession) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSubmitting(true); setError('')
    try {
      const session = await login(username.trim(), password)
      setSession(session); setPassword(''); onAuthenticated(session)
    } catch (cause) { setError(cause instanceof Error ? cause.message : '登录失败，请稍后重试') }
    finally { setSubmitting(false) }
  }

  return <main className="new-login-page">
    <div className="login-content">
      <section className="login-intro"><Brand/><h1>酒店经营中心</h1><p>统一查看门店经营、渠道表现与待办事项</p></section>
      <section className="new-login-panel"><form onSubmit={submit}>
        <div className="login-form-title"><div><h2>欢迎登录</h2><p>请使用盯盘助手管理账号</p></div></div>
        {repairHotelCode ? <div className="inline-message success" role="status">登录成功后将直接进入 {repairHotelCode} 门店的修复指引。</div>
          : forecastPilot ? <div className="inline-message success" role="status">使用 009 门店的已授权账号登录后查看整点预测。</div> : null}
        {expired ? <div className="session-expired"><Icon name="alert" /><span><strong>登录会话已过期</strong><small>请重新登录，未保存的账号密码不会被保留。</small></span></div> : null}
        <label>登录账号<input autoComplete="username" autoFocus required value={username} onChange={(event) => setUsername(event.target.value)} placeholder="请输入账号" /></label>
        <label>登录密码<input autoComplete="current-password" required type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="请输入密码" /></label>
        {error ? <div className="inline-message error" role="alert">{error}</div> : null}
        <button className="primary-button login-submit" disabled={submitting || !username.trim() || !password} type="submit">{submitting ? '正在安全验证…' : '登录'}<Icon name="arrow" /></button>
        <p className="login-help">忘记账号或密码，请联系平台管理员处理。</p>
      </form></section>
    </div>
    <footer className="login-footer">四方馆酒店经营中心</footer>
  </main>
}

function ConsoleShell({ session, initialRepairHotelCode, initialForecastPilot, onSessionChange, onSignedOut }: { session: AuthSession; initialRepairHotelCode: string | null; initialForecastPilot: boolean; onSessionChange: (session: AuthSession) => void; onSignedOut: () => void }) {
  const [operationsTarget, setOperationsTarget] = useState<{code:string;taskId?:string}|null>(() =>
    initialRepairHotelCode || initialForecastPilot ? null : operationsLink())
  const [competitionTarget] = useState(() =>
    initialRepairHotelCode || initialForecastPilot || operationsTarget ? null : competitionLink())
  const [page, setPage] = useState<AppPage>(operationsTarget?.taskId?'tasks':operationsTarget||competitionTarget&&!competitionTarget.invalid?'operations':'stores')
  const [destination,setDestination]=useState<Destination>(()=>competitionTarget?
    {section:'peers',channel:'daily',code:competitionTarget.code}:operationsTarget?
    {section:'overview',code:operationsTarget.code}:{section:'group'})
  const [recordsHotel,setRecordsHotel]=useState('')
  const [mappingEditor,setMappingEditor]=useState(false)
  useEffect(() => {
    if (!operationsTarget) return
    const url = new URL(window.location.href)
    url.searchParams.delete('operationsHotel')
    url.searchParams.delete('operationsTask')
    window.history.replaceState({}, '', url.pathname + url.search + url.hash)
  }, [operationsTarget])
  useEffect(() => {
    if (!competitionTarget) return
    const url = new URL(window.location.href)
    url.searchParams.delete('competition')
    url.searchParams.delete('competitionHotel')
    window.history.replaceState({}, '', url.pathname + url.search + url.hash)
  }, [competitionTarget])
  const [collectionTab, setCollectionTab] = useState<CollectionTab>('overview')
  const [peopleTab, setPeopleTab] = useState<PeopleTab>('accounts')
  const [hotels, setHotels] = useState<SimulationHotelView[]>([])
  const [selectedHotel, setSelectedHotel] = useState<SimulationHotelView | null>(null)
  const [broadcastActive,setBroadcastActive]=useState(false)
  const [selectedTab, setSelectedTab] = useState<StoreTab>('overview')
  const [selectedCollectionSection, setSelectedCollectionSection] =
    useState<CollectionSection>('overview')
  const [selectedOtaAttentionSourceId, setSelectedOtaAttentionSourceId] =
    useState<string | null>(null)
  const [selectedOtaAttentionPlatformCode, setSelectedOtaAttentionPlatformCode] =
    useState<OtaPlatformCode | null>(null)
  const [storeNavigationSequence, setStoreNavigationSequence] = useState(0)
  const [loadingDirectory, setLoadingDirectory] = useState(true)
  const [linkError,setLinkError]=useState(competitionTarget?.invalid?'竞争圈链接的门店编号无效，请重新选择门店。':'')
  const [directoryError, setDirectoryError] = useState('')
  const [working, setWorking] = useState(false)
  const [accountMenu, setAccountMenu] = useState(false)

  const repairLinkHandled = useRef(false)
  const [peerCode, setPeerCode] = useState(() => {
    if (initialRepairHotelCode || initialForecastPilot || operationsTarget || competitionTarget) return ''
    const codes = new URLSearchParams(window.location.search).getAll('meituanPeers')
    return codes.length === 1 && /^[A-Z0-9][A-Z0-9_-]{0,15}$/.test(codes[0]) ? codes[0] : ''
  })
  const forecastLinkHandled = useRef(false)
  const directorySequence = useRef(0)

  const platformAdmin = session.account.roles.includes('PLATFORM_ADMIN')
  const canConfigure = platformAdmin
  const canRevenueConfigure = platformAdmin || session.account.roles.includes('OTA_OPERATION_MANAGER')

  const refreshHotels = useCallback(async () => {
    const sequence = ++directorySequence.current
    setLoadingDirectory(true); setDirectoryError('')
    try {
      const rows = await loadAuthorizedHotels()
      if (sequence !== directorySequence.current) return
      const allowed = session.account.hotelIds === null ? rows : rows.filter((hotel) => session.account.hotelIds?.includes(hotel.hotelId))
      setHotels(allowed)
      setSelectedHotel((current) => current ? allowed.find((hotel) => hotel.tenantId===current.tenantId && hotel.hotelId === current.hotelId) ?? null : null)
    } catch (cause) { if (sequence === directorySequence.current) setDirectoryError(cause instanceof Error ? cause.message : '门店目录读取失败') }
    finally { if (sequence === directorySequence.current) setLoadingDirectory(false) }
  }, [session.account.hotelIds])
  useEffect(() => { void refreshHotels() }, [refreshHotels])
  useEffect(() => {
    if (!peerCode || loadingDirectory || directoryError) return
    setPeerCode('')
    const clean = new URL(window.location.href)
    clean.searchParams.delete('meituanPeers')
    window.history.replaceState({},'',clean.pathname+clean.search+clean.hash)
    const matches = hotels.filter(h => h.hotelCode === peerCode && h.lifecycleStatus !== 'DELETED')
    if (matches.length !== 1) {
      setLinkError('当前账号无法查看该门店的美团竞对，请核对门店授权。')
      return
    }
    setSelectedHotel(matches[0])
    setDestination({section:'peers',channel:'meituan',code:peerCode})
    setPage('operations')
  }, [hotels,loadingDirectory,directoryError,peerCode])
  useEffect(() => {
    if (
      repairLinkHandled.current
      || !initialRepairHotelCode
      || loadingDirectory
      || directoryError
    ) return
    repairLinkHandled.current = true
    clearRepairHotelFromLocation()
    const matches=hotels.filter(hotel => hotel.hotelCode === initialRepairHotelCode && hotel.lifecycleStatus!=='DELETED')
    const target=matches.length===1?matches[0]:undefined
    if (!target) {
      setPage('stores')
      setLinkError(
        `当前账号没有 ${initialRepairHotelCode} 门店的修复权限，请使用已授权账号登录。`,
      )
      return
    }
    setSelectedHotel(target)
    setSelectedTab('repair')
    setPage('store-detail')
  }, [directoryError, hotels, initialRepairHotelCode, loadingDirectory])
  useEffect(() => {
    if (forecastLinkHandled.current || !initialForecastPilot || initialRepairHotelCode || loadingDirectory || directoryError) return
    forecastLinkHandled.current = true
    const current = new URL(window.location.href)
    current.searchParams.delete(FORECAST_PILOT_QUERY_PARAM)
    window.history.replaceState({}, '', `${current.pathname}${current.search}${current.hash}`)
    const pilots=hotels.filter(h=>h.lifecycleStatus!=='DELETED'&&isHourlyForecastPilot(h))
    const target=pilots.length===1?pilots[0]:undefined
    if (!target) {
      setLinkError('当前账号没有 009 门店的访问权限，请使用已授权账号登录。')
      return
    }
    setSelectedHotel(target)
    setDestination({section:'forecast',forecast:'hourly'})
    setPage('operations')
  }, [directoryError, hotels, initialForecastPilot, initialRepairHotelCode, loadingDirectory])

  const navigate = (next: AppPage) => {
    setLinkError(''); setOperationsTarget(null); setPage(next); setAccountMenu(false)
    window.scrollTo(0,0)
  }
  const available = hotels.filter(h=>h.lifecycleStatus!=='DELETED')
  const byCode = (code:string) => {
    const matches=available.filter(h=>h.hotelCode===code)
    return matches.length===1?matches[0]:undefined
  }
  useEffect(()=>{
    if(page!=='operations'||!destination.code||loadingDirectory||directoryError)return
    const matches=hotels.filter(h=>h.lifecycleStatus!=='DELETED'&&h.hotelCode===destination.code)
    setSelectedHotel(matches.length===1?matches[0]:null)
  },[page,destination.code,hotels,loadingDirectory,directoryError])
  const activeHotel = selectedHotel && available.find(h=>h.tenantId===selectedHotel.tenantId && h.hotelId===selectedHotel.hotelId)
  const openAnalysis = (next:Destination,requested?:SimulationHotelView)=>{
    if(next.section!=='group'){
      const h=requested??activeHotel??(next.section==='peers'?byCode('010'):available[0])
      setSelectedHotel(h??null)
    }
    setDestination(next)
    navigate('operations')
  }
  const openCollection = (tab:CollectionTab,hotel?:SimulationHotelView)=>{
    setCollectionTab(tab);setRecordsHotel(hotel?.hotelId??'');navigate('collection')
  }
  const openTasks=(code?:string,taskId?:string)=>{
    navigate('tasks')
    setOperationsTarget(code?{code,taskId}:null)
  }
  const openPolicy=(hotel?:SimulationHotelView,mappings=false)=>{
    if(!platformAdmin)return
    setSelectedHotel(hotel??null);setMappingEditor(mappings);navigate('policy')
  }
  const openPeople = (tab: PeopleTab = 'accounts') => {
    if (!platformAdmin) return
    setPeopleTab(tab)
    navigate('people')
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  const openSupport = (
    hotel: SimulationHotelView,
    tab: StoreTab = 'overview',
    options: StoreOpenOptions = {},
  ) => {
    setSelectedHotel(hotel)
    setSelectedTab(tab)
    setBroadcastActive(tab==='broadcast')
    setSelectedCollectionSection(options.collectionSection ?? 'overview')
    setSelectedOtaAttentionSourceId(options.otaAttentionSourceId ?? null)
    setSelectedOtaAttentionPlatformCode(
      options.otaAttentionPlatformCode ?? null,
    )
    setStoreNavigationSequence((current) => current + 1)
    navigate('store-detail')
    if (tab === 'meituan-peers') window.scrollTo({ top: 0, behavior: 'instant' })
  }
  const openHotel = (hotel:SimulationHotelView,tab:StoreTab='overview',options:StoreOpenOptions={})=>{
    switch(tab){
      case 'overview': return openAnalysis({section:'overview'},hotel)
      case 'meituan-peers': return openAnalysis({section:'peers',channel:'meituan'},hotel)
      case 'store-forecast': case 'hourly-forecast': case 'occupancy':
        return openAnalysis({section:'forecast',forecast:tab==='occupancy'?'review':tab==='hourly-forecast'?'hourly':undefined},hotel)
      default: return openSupport(hotel,tab,options)
    }
  }
  const inSettings=['settings','people','new-store','store-detail','policy'].includes(page)
  const inTasks=page==='exceptions'||page==='tasks'
  const settingsHotel=activeHotel??available[0]
  const openSettings=(tab:'overview'|'broadcast'='overview')=>{
    if(settingsHotel)openSupport(settingsHotel,tab)
    else navigate('settings')
  }
  const activeTopPage = inTasks?'exceptions':page

  async function signOut() {
    setWorking(true)
    try { await logout(); clearSession(); onSignedOut() }
    catch (reason) {
      setDirectoryError(reason instanceof Error ? `${reason.message}，当前会话仍保留。` : '退出失败，当前会话仍保留。')
    }
    finally { setWorking(false) }
  }


  return <div className="console-shell">
    <header className="console-header">
      <Brand />
      <nav aria-label="全局导航">
        <button className={page === 'stores' ? 'active' : ''} type="button" onClick={() => navigate('stores')}><Icon name="hotel" />门店总览</button>
        <button className={page === 'operations' ? 'active' : ''} type="button" onClick={() => openAnalysis({section:'group'})}><Icon name="chart" />经营分析</button>
        <CollectionNavigation active={activeTopPage === 'collection'} onOpen={openCollection} />
        <button className={inTasks ? 'active' : ''} type="button" onClick={() => navigate('exceptions')}><Icon name="alert" />待办中心</button>
      </nav>
      <div className="header-actions">
        {platformAdmin&&<button type="button" className={'settings-trigger'+(inSettings?' active':'')} aria-label="系统设置" onClick={()=>openSettings()}><Icon name="settings"/><span>系统设置</span></button>}
        <div className="account-menu-wrap"><button className="account-trigger" type="button" onClick={() => setAccountMenu((value) => !value)}><span>{session.account.displayName.slice(0, 1)}</span><b>{session.account.displayName}<small>{platformAdmin ? '管理员' : '门店管理账号'}</small></b><span className="caret">⌄</span></button>{accountMenu ? <div className="account-popover"><button type="button" onClick={() => navigate('security')}><Icon name="shield" />账号安全</button><button disabled={working} type="button" onClick={() => void signOut()}><Icon name="logout" />{working ? '正在退出…' : '退出登录'}</button></div> : null}</div>
      </div>
    </header>
    <main className="console-main">
      {loadingDirectory && page !== 'security' ? <LoadingState label="正在载入授权门店…" /> : null}
      {inTasks&&<><h1 className="section-title">待办中心</h1>
        <div className="workspace-switch">
          <button aria-pressed={page==='exceptions'} onClick={()=>navigate('exceptions')}>系统异常</button>
          <button aria-pressed={page==='tasks'} onClick={()=>openTasks()}>经营任务</button>
        </div></>}
      {inSettings&&platformAdmin&&<><div className="workspace-head"><h1>系统设置</h1>
        {page!=='people'&&page!=='new-store'&&<HotelPicker hotels={available} hotel={activeHotel??undefined}
          select={h=>page==='policy'?openPolicy(h):openSupport(h,broadcastActive?'broadcast':'overview')}/>}
        {page==='policy'&&<button className="text-link" onClick={()=>openPolicy()}>集团策略</button>}
        {page!=='new-store'&&<button className="quiet-button settings-add" onClick={()=>navigate('new-store')}>新增门店</button>}</div>
        <nav className="settings-tabs" aria-label="系统设置栏目">
          <button aria-pressed={page==='settings'||page==='new-store'||page==='store-detail'&&!broadcastActive} onClick={()=>openSettings()}><Icon name="hotel"/>门店管理</button>
          <button aria-pressed={page==='people'} onClick={()=>openPeople()}><Icon name="users"/>人员与权限</button>
          <button aria-pressed={page==='store-detail'&&broadcastActive} onClick={()=>openSettings('broadcast')}><Icon name="radio"/>播报设置</button>
          <button aria-pressed={page==='policy'} onClick={()=>openPolicy(activeHotel??undefined)}><Icon name="settings"/>经营策略</button>
        </nav>
        {page==='settings'&&<p>请选择门店或新增门店。</p>}</>}
      {linkError&&<p className="inline-message error" role="alert">{linkError}</p>}
      {directoryError&&page!=='stores'&&<p className="inline-message error" role="alert">{directoryError}</p>}
      {page === 'stores' && (!peerCode || directoryError) ? <StoreOverviewPage hotels={hotels} loadingDirectory={loadingDirectory} directoryError={directoryError} canCreate={platformAdmin} onCreate={() => navigate('new-store')} onOpen={openHotel} onGroup={()=>openAnalysis({section:'group'})} onCompetition={()=>openAnalysis({section:'peers',channel:'meituan'})} onOpenException={() => navigate('exceptions')} onRefreshDirectory={() => void refreshHotels()} /> : null}
      {page === 'collection' && !loadingDirectory ? <CloudCollectionPage hotels={hotels} canConfigure={canConfigure} tab={collectionTab} onTabChange={setCollectionTab} initialHotelId={recordsHotel} /> : null}
      {page === 'operations' && !loadingDirectory && !directoryError && <AnalysisWorkspace
        hotels={hotels} hotel={activeHotel??undefined} destination={destination} platformAdmin={platformAdmin}
        canRevenueConfigure={canRevenueConfigure} onNavigate={openAnalysis} onTask={openTasks} onPolicy={openPolicy}
        onSupport={openSupport} onRecords={h=>openCollection('records',h)}/>}
      {(page==='tasks'||page==='policy'&&platformAdmin)&&!loadingDirectory&&!directoryError&&<Suspense fallback={<LoadingState/>}>
        <OperationsPage key={JSON.stringify([page,operationsTarget,activeHotel?.hotelId,mappingEditor])}
          area={page==='tasks'?'tasks':'policy'} initialTarget={page==='tasks'?operationsTarget:activeHotel?{code:activeHotel.hotelCode}:null}
          hotels={hotels} platformAdmin={platformAdmin} editMappings={mappingEditor} onOpenHotel={openHotel}
          onOpenCollection={()=>openCollection('records')}/>
      </Suspense>}
      {page === 'store-detail' && selectedHotel ? <StoreDetailPage key={`${selectedHotel.hotelId}-${storeNavigationSequence}`} hotel={selectedHotel} onNavigate={openHotel} onAccounts={()=>openPeople('accounts')} onBroadcastChange={setBroadcastActive} initialTab={selectedTab} initialCollectionSection={selectedCollectionSection} initialOtaAttentionPlatformCode={selectedOtaAttentionPlatformCode} initialOtaAttentionSourceId={selectedOtaAttentionSourceId} canConfigure={canConfigure} canRevenueConfigure={canRevenueConfigure} canDelete={platformAdmin} onHotelDeleted={(removed) => {
        directorySequence.current += 1
        setHotels((current) => current.filter((hotel) => hotel.hotelId !== removed.hotelId || hotel.tenantId !== removed.tenantId))
        setSelectedHotel(null)
        navigate('stores')
        void refreshHotels()
      }} onBack={() => navigate('stores')} onOpenExceptions={() => navigate('exceptions')} onOpenPeoplePermissions={() => openPeople('wecom')} onHotelChanged={(updated) => {
        const applyUpdate = (hotel: SimulationHotelView) =>
          hotel.tenantId === updated.tenantId && hotel.hotelId === updated.hotelId && hotel.rowVersion <= updated.rowVersion
            ? updated : hotel
        setHotels((current) => current.map(applyUpdate))
        setSelectedHotel((current) => current && applyUpdate(current))
      }} /> : null}
      {page === 'new-store' && platformAdmin ? <NewStoreWizard session={session} onCancel={() => navigate('stores')} onCreated={(hotel) => { void refreshHotels(); openHotel(hotel, 'collection') }} /> : null}
      {page === 'exceptions' ? <ExceptionCenterPage hotels={hotels} onOpenStore={openHotel} onRecords={h=>openCollection('records',h)} /> : null}
      {page === 'people' && platformAdmin ? <PeoplePermissionsPage session={session} hotels={hotels} tab={peopleTab} onTabChange={setPeopleTab} /> : null}
      {page === 'security' ? <PersonalSecurityPage session={session} onSessionChange={onSessionChange} /> : null}
    </main>
  </div>
}

export default function App() {
  const initialSession = getSession()
  const [repairHotelCode] = useState(() => repairHotelCodeFromLocation())
  const [forecastPilot] = useState(() => forecastPilotFromLocation())
  const [session, updateSession] = useState<AuthSession | null>(initialSession)
  const [restoring, setRestoring] = useState(initialSession === null && hasRefreshContext())
  const [expired, setExpired] = useState(false)

  useEffect(() => {
    if (getSession() || !hasRefreshContext()) { setRestoring(false); return }
    let cancelled = false
    refreshSession().then((restored) => { if (!cancelled) { setSession(restored); updateSession(restored) } }).catch(() => { if (!cancelled) { clearSession(); updateSession(null); setExpired(true) } }).finally(() => { if (!cancelled) setRestoring(false) })
    return () => { cancelled = true }
  }, [])
  useEffect(() => {
    if (!session) return
    let cancelled = false
    const timer = window.setTimeout(() => { refreshSession().then((refreshed) => { if (!cancelled) { setSession(refreshed); updateSession(refreshed) } }).catch(() => { if (!cancelled) { clearSession(); updateSession(null); setExpired(true) } }) }, Math.max(1_000, (session.expiresInSeconds - 60) * 1_000))
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [session])

  if (restoring) return <main className="restore-screen"><Brand /><LoadingState label="正在安全恢复会话…" /></main>
  return session ? <ConsoleShell key={JSON.stringify([session.account.id,session.account.hotelIds,session.account.roles])} session={session} initialRepairHotelCode={repairHotelCode} initialForecastPilot={forecastPilot} onSessionChange={(next) => { setSession(next); updateSession(next) }} onSignedOut={() => updateSession(null)} /> : <LoginPanel expired={expired} repairHotelCode={repairHotelCode} forecastPilot={forecastPilot} onAuthenticated={(next) => { setExpired(false); updateSession(next) }} />
}
