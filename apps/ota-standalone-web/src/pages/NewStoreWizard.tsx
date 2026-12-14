import { useEffect, useState } from 'react'
import {
  listManagedAccounts,
  updateManagedAccount,
  type ManagedAccount,
} from '../api/auth'
import {
  initializeSimulationHotel,
  listSimulationHotels,
  loadOtaSources,
  saveOtaCloudAccount,
  saveOtaSources,
  type OtaPlatformCode,
  type OtaSourceInput,
  type HotelOwnershipType,
  type PmsSystemCode,
  type SimulationHotelView,
} from '../api/business'
import type { AuthSession } from '../auth/session'
import { Icon, Status } from '../components/ConsoleUi'
import { businessErrorMessage } from '../ui/businessDisplay'
import {
  emptyPmsAuthDraft, PmsAuthFields, pmsAuthCreationInput, pmsAuthDraftError, pmsAuthModes,
} from '../components/PmsAuthFields'
import { pmsVendorDescription, pmsVendorStatus, usePmsVendorCatalog } from '../components/usePmsVendorCatalog'

const STEPS = ['门店信息', '酒店系统', '渠道平台', '管理人员', '校验启用'] as const
const OTA_OPTIONS: Array<{ code: OtaPlatformCode; name: string }> = [
  { code: 'CTRIP', name: '携程' }, { code: 'MEITUAN', name: '美团' },
  { code: 'FLIGGY', name: '飞猪' }, { code: 'DOUYIN', name: '抖音' },
  { code: 'QUNAR', name: '去哪儿' }, { code: 'TONGCHENG', name: '同程' },
]

interface CustomChannel {
  id: string
  name: string
  portalUrl: string
  dataEndpointUrl: string
}

export function NewStoreWizard({
  session,
  onCancel,
  onCreated,
}: {
  session: AuthSession
  onCancel: () => void
  onCreated: (hotel: SimulationHotelView) => void
}) {
  const [step, setStep] = useState(0)
  const [accounts, setAccounts] = useState<ManagedAccount[]>([])
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([])
  const [selectedOta, setSelectedOta] = useState<OtaPlatformCode[]>(['CTRIP', 'MEITUAN'])
  const [customChannels, setCustomChannels] = useState<CustomChannel[]>([])
  const [showCustom, setShowCustom] = useState(false)
  const [customDraft, setCustomDraft] = useState({ name: '', portalUrl: '', dataEndpointUrl: '' })
  const [draft, setDraft] = useState({
    hotelDisplayName: '', ownershipType: 'DIRECT' as HotelOwnershipType,
    timezone: 'Asia/Shanghai', pmsSystemCode: 'MEITUAN_BIEYANGHONG' as PmsSystemCode,
    pmsSystemName: '', pmsVendorKey: 'MEITUAN_BIEYANGHONG',
  })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<string[]>([])
  const [pmsAuth, setPmsAuth] = useState(emptyPmsAuthDraft)
  const [knownManufacturers, setKnownManufacturers] = useState<string[]>([])
  const [createdStore, setCreatedStore] = useState<SimulationHotelView | null>(null)
  const catalog = usePmsVendorCatalog(session.account.roles.includes('PLATFORM_ADMIN'))

  useEffect(() => {
    listManagedAccounts(session).then(setAccounts).catch(() => setAccounts([]))
  }, [session])

  useEffect(() => {
    let cancelled = false
    listSimulationHotels().then((directory) => {
      if (!cancelled) setKnownManufacturers([...new Set(directory.hotels
        .filter((hotel) => hotel.pmsSystemCode === 'OTHER')
        .map((hotel) => hotel.pmsSystemName.trim()).filter(Boolean))])
    }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  const manufacturerMissing = draft.pmsSystemCode === 'OTHER' && !draft.pmsSystemName.trim()
  const stepError = step === 0 && !draft.hotelDisplayName.trim() ? '请填写门店名称。'
    : step === 0 && /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(draft.hotelDisplayName) ? '门店名称不能包含不可见字符。'
    : step === 1 ? manufacturerMissing ? '请填写 PMS 厂家名称，或直接选择上方已有厂家。'
      : pmsAuthDraftError(pmsAuth) ?? '' : ''
  const canNext = !stepError

  function toggleOta(code: OtaPlatformCode) {
    setSelectedOta((current) => current.includes(code) ? current.filter((item) => item !== code) : [...current, code])
  }

  function toggleAccount(id: string) {
    setSelectedAccounts((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }

  function addCustomChannel() {
    if (!customDraft.name.trim() || !customDraft.portalUrl.trim()) {
      setError('新增渠道至少需要填写渠道名称和官方入口。')
      return
    }
    setCustomChannels((current) => [
      ...current,
      { ...customDraft, id: crypto.randomUUID() },
    ])
    setCustomDraft({ name: '', portalUrl: '', dataEndpointUrl: '' })
    setShowCustom(false)
    setError('')
  }

  async function finish() {
    if (createdStore) { onCreated(createdStore); return }
    setSubmitting(true); setError(''); setProgress(['正在创建门店基础档案…'])
    try {
      const receipt = await initializeSimulationHotel({
        hotelDisplayName: draft.hotelDisplayName.trim(),
        ownershipType: draft.ownershipType,
        pmsSystemCode: draft.pmsSystemCode,
        ...(draft.pmsSystemCode === 'OTHER'
          ? { pmsSystemName: draft.pmsSystemName.trim() }
          : {}),
        timezone: draft.timezone,
        reasonCode: 'CREATE_STORE_FROM_CONSOLE_WIZARD',
        ...pmsAuthCreationInput(pmsAuth),
      })
      setPmsAuth(emptyPmsAuthDraft())
      const directory = await listSimulationHotels()
      const created = directory.hotels.find((hotel) => hotel.hotelId === receipt.resourceId)
      if (!created) throw new Error('门店已创建，但目录回读未找到新门店。')
      setCreatedStore(created)
      const context = { tenantId: created.tenantId, hotelId: created.hotelId }

      setProgress((current) => [...current, '门店基础档案已创建', '正在保存 OTA 渠道启用状态…'])
      const existingSources = await loadOtaSources(context)
      const selected = new Set(selectedOta)
      let meituanEnrollmentFailed = false
      // Enroll a selected Meituan channel directly. A blank custom report has no data to poll.
      if (created.collectionEnabled && selected.has('MEITUAN') && !existingSources.some(source => source.platformCode === 'MEITUAN')) {
        selected.delete('MEITUAN')
        try {
          await saveOtaCloudAccount(context, {
            action: 'upsert', platformCode: 'MEITUAN', enabled: true, expectedRowVersion: 0,
          })
        } catch {
          // Keep the remaining channel and manager assignments independent of cloud enrollment.
          meituanEnrollmentFailed = true
        }
      }
      const inputs: OtaSourceInput[] = existingSources.map((source) => ({
        sourceId: source.sourceId,
        displayName: source.displayName,
        platformCode: source.platformCode,
        portalUrl: source.portalUrl,
        dataEndpointUrl: source.dataEndpointUrl,
        requestMethod: source.requestMethod,
        requestPayloadJson: source.requestPayloadJson,
        pollIntervalMinutes: source.pollIntervalMinutes,
        enabled: selected.has(source.platformCode),
        cookieUpdate: { action: 'KEEP' },
        credentialUpdate: { action: 'KEEP' },
        rowVersion: source.rowVersion,
      }))
      const existingPlatforms = new Set(existingSources.map((source) => source.platformCode))
      for (const option of OTA_OPTIONS.filter((item) => selected.has(item.code) && !existingPlatforms.has(item.code))) {
        inputs.push({
          sourceId: crypto.randomUUID(),
          displayName: `${option.name}经营数据`,
          platformCode: option.code,
          portalUrl: '',
          dataEndpointUrl: '',
          requestMethod: 'GET',
          requestPayloadJson: '',
          pollIntervalMinutes: 120,
          enabled: true,
          cookieUpdate: { action: 'KEEP' },
          credentialUpdate: { action: 'KEEP' },
          rowVersion: 0,
        })
      }
      for (const channel of customChannels) {
        inputs.push({
          sourceId: channel.id,
          displayName: channel.name,
          platformCode: 'OTHER',
          portalUrl: channel.portalUrl,
          dataEndpointUrl: channel.dataEndpointUrl || channel.portalUrl,
          requestMethod: 'GET', requestPayloadJson: '', pollIntervalMinutes: 60,
          enabled: true, cookieUpdate: { action: 'KEEP' }, credentialUpdate: { action: 'KEEP' }, rowVersion: 0,
        })
      }
      if (inputs.length) await saveOtaSources(context, inputs)

      if (selectedAccounts.length) {
        setProgress((current) => [...current, '正在分配管理人员门店权限…'])
        const selectedRows = accounts.filter((account) => selectedAccounts.includes(account.id) && !account.roles.includes('PLATFORM_ADMIN'))
        await Promise.all(selectedRows.map((account) => updateManagedAccount(session, account.id, {
          displayName: account.displayName,
          roles: account.roles,
          hotelIds: [...new Set([...(account.hotelIds ?? []), created.hotelId])],
          enabled: account.enabled,
        })))
      }
      if (meituanEnrollmentFailed) {
        setError('美团云端启用结果未确认，请在「采集配置 → OTA平台配置」核对美团状态。')
        return
      }
      setProgress((current) => [...current, '权限已分配', '门店已进入待校验状态'])
      onCreated(created)
    } catch (cause) {
      setError(businessErrorMessage(cause, '新增门店失败'))
    } finally { setSubmitting(false) }
  }

  return (
    <section className="console-page wizard-page">
      <button className="back-link" type="button" onClick={onCancel}>‹ 返回门店总览</button>
      <div className="page-title-row compact-title"><div><p className="section-kicker">门店建档</p><h1>新增门店</h1><p>按步骤创建档案并配置数据连接；播报在渠道校验通过前保持关闭。</p></div></div>

      <ol className="wizard-steps">
        {STEPS.map((label, index) => <li key={label} className={index === step ? 'active' : index < step ? 'done' : ''}><span>{index < step ? <Icon name="check" size={14} /> : index + 1}</span><strong>{label}</strong></li>)}
      </ol>

      <div className="wizard-panel">
        {step === 0 ? (
          <>
            <div className="section-heading"><div><h2>门店基本信息</h2><p>门店编号由系统按现有三位编号顺序自动生成，无需填写。</p></div></div>
            <div className="form-grid two">
              <label>门店名称<input placeholder="请输入门店名称" maxLength={80} value={draft.hotelDisplayName} onChange={(event) => setDraft({ ...draft, hotelDisplayName: event.target.value })} /></label>
              <label>所属组织<select value={draft.ownershipType} onChange={(event) => setDraft({ ...draft, ownershipType: event.target.value as HotelOwnershipType })}><option value="DIRECT">直营</option><option value="NON_DIRECT">非直营</option></select></label>
              <label>时区<select value={draft.timezone} onChange={(event) => setDraft({ ...draft, timezone: event.target.value })}><option value="Asia/Shanghai">中国标准时间（上海）</option></select></label>
            </div>
          </>
        ) : null}

        {step === 1 ? (
          <>
            <div className="section-heading"><div><h2>选择酒店系统厂家</h2><p>酒店系统厂家与采集方式分离，后续可以继续增加适配厂家。</p></div></div>
            <div className="choice-list">
              {catalog.options.map((option) => <button type="button" className={draft.pmsVendorKey === option.vendorKey ? 'selected' : ''} key={option.vendorKey} onClick={() => {
                if (draft.pmsVendorKey === option.vendorKey) return
                setDraft({ ...draft, pmsVendorKey: option.vendorKey, pmsSystemCode: option.pmsSystemCode, pmsSystemName: option.pmsSystemName })
                setPmsAuth({ ...emptyPmsAuthDraft(), portalUrl: option.portalUrl ?? '' })
              }}><span className="choice-radio" /><span><strong>{option.displayName}</strong><small>{pmsVendorDescription(option)}</small></span><Status tone={option.verificationStatus === 'VERIFIED' ? 'ok' : option.verificationStatus === 'UNADAPTED' ? 'warning' : 'info'}>{pmsVendorStatus(option)}</Status></button>)}
            </div>
            {catalog.error ? <p className="field-error" role="alert">{catalog.error}<button className="text-link" type="button" onClick={catalog.reload}>重试厂家目录</button></p> : null}
            {draft.pmsVendorKey === 'OTHER' ? <div className="form-grid two"><label>PMS 厂家名称（必填）
              <input aria-label="PMS 厂家名称" required aria-invalid={manufacturerMissing}
                aria-describedby={manufacturerMissing ? 'wizard-step-error' : undefined}
                list="new-store-pms-manufacturers" maxLength={80} placeholder="选择已有厂家或填写新厂家"
                value={draft.pmsSystemName} onChange={(event) => setDraft({ ...draft, pmsSystemName: event.target.value })} />
              <datalist id="new-store-pms-manufacturers">{knownManufacturers.map((name) => <option key={name} value={name} />)}</datalist>
            </label></div> : null}
            {draft.pmsSystemCode === 'MEITUAN_BIEYANGHONG' ? <p className="form-note">建店后在本店“Cookie 修复”页粘贴并验证 Cookie。</p> : <PmsAuthFields
              draft={pmsAuth} onChange={setPmsAuth} modes={pmsAuthModes(draft.pmsSystemCode)}
              portalReadOnly={draft.pmsSystemCode !== 'OTHER'} />}
            <p className="form-note">可先创建门店，之后补充登录资料。同厂家已有验证模板时会自动沿用报表接口，本店登录后独立验证。</p>
          </>
        ) : null}

        {step === 2 ? (
          <>
            <div className="section-heading"><div><h2>配置 OTA 渠道</h2><p>选择本店已开通的渠道。美团酒店商家登录后核对门店即可试采，无需填写报表地址。</p></div><button className="quiet-button" type="button" onClick={() => setShowCustom(true)}><Icon name="plus" />新增其他渠道</button></div>
            <div className="channel-table">
              {OTA_OPTIONS.map((option) => <label key={option.code}><input checked={selectedOta.includes(option.code)} type="checkbox" onChange={() => toggleOta(option.code)} /><strong>{option.name}</strong><span>{option.code === 'MEITUAN' ? '云端登录 · 自动沿用标准接口' : '登录与数据接口待校验'}</span><Status tone={selectedOta.includes(option.code) ? 'warning' : 'muted'}>{selectedOta.includes(option.code) ? '待核对' : '未启用'}</Status></label>)}
              {customChannels.map((channel) => <label key={channel.id}><input checked readOnly type="checkbox" /><strong>{channel.name}</strong><span>{channel.portalUrl}</span><Status tone="warning">待配置</Status></label>)}
            </div>
            {showCustom ? <div className="drawer-backdrop" onMouseDown={() => setShowCustom(false)}><aside className="side-drawer" onMouseDown={(event) => event.stopPropagation()}><header><div><p className="section-kicker">其他渠道设置</p><h2>新增其他 OTA 渠道</h2></div><button className="icon-button" onClick={() => setShowCustom(false)} type="button">×</button></header><div className="drawer-body form-stack"><label>渠道名称<input value={customDraft.name} onChange={(event) => setCustomDraft({ ...customDraft, name: event.target.value })} /></label><label>官方入口<input type="url" placeholder="https://" value={customDraft.portalUrl} onChange={(event) => setCustomDraft({ ...customDraft, portalUrl: event.target.value })} /></label><label>数据接口地址（可稍后配置）<input type="url" placeholder="https://" value={customDraft.dataEndpointUrl} onChange={(event) => setCustomDraft({ ...customDraft, dataEndpointUrl: event.target.value })} /></label></div><footer><button className="quiet-button" type="button" onClick={() => setShowCustom(false)}>取消</button><button className="primary-button" type="button" onClick={addCustomChannel}>加入渠道</button></footer></aside></div> : null}
          </>
        ) : null}

        {step === 3 ? (
          <>
            <div className="section-heading"><div><h2>分配管理人员</h2><p>账号只看见被分配的门店；平台管理员默认拥有全部门店。</p></div></div>
            <div className="account-choice-list">
              {accounts.map((account) => <label key={account.id} className={account.roles.includes('PLATFORM_ADMIN') ? 'fixed' : ''}><input checked={account.roles.includes('PLATFORM_ADMIN') || selectedAccounts.includes(account.id)} disabled={account.roles.includes('PLATFORM_ADMIN')} type="checkbox" onChange={() => toggleAccount(account.id)} /><span><strong>{account.displayName}</strong><small>{account.username}</small></span><Status tone={account.enabled ? 'ok' : 'muted'}>{account.roles.includes('PLATFORM_ADMIN') ? '全部门店' : account.enabled ? '启用' : '停用'}</Status></label>)}
              {!accounts.length ? <div className="empty-inline">未读取到可分配账号，创建后可在“人员与权限”中补充。</div> : null}
            </div>
          </>
        ) : null}

        {step === 4 ? (
          <>
            <div className="section-heading"><div><h2>校验并启用</h2><p>确认配置后创建门店。采集和播报仍需真实登录与数据校验，不会自动绕过平台风控。</p></div></div>
            <dl className="review-list">
              <div><dt>门店</dt><dd>系统自动编号 · {draft.hotelDisplayName}</dd></div>
              <div><dt>所属组织</dt><dd>{draft.ownershipType === 'DIRECT' ? '直营' : '非直营'}</dd></div>
              <div><dt>PMS</dt><dd>{draft.pmsSystemCode === 'OTHER' ? draft.pmsSystemName : catalog.options.find((item) => item.vendorKey === draft.pmsVendorKey)?.displayName}</dd></div>
              <div><dt>OTA 渠道</dt><dd>{[...selectedOta.map((code) => OTA_OPTIONS.find((item) => item.code === code)?.name), ...customChannels.map((item) => item.name)].filter(Boolean).join('、') || '暂不启用'}</dd></div>
              <div><dt>管理人员</dt><dd>{accounts.filter((account) => account.roles.includes('PLATFORM_ADMIN') || selectedAccounts.includes(account.id)).map((item) => item.displayName).join('、') || '仅平台管理员'}</dd></div>
              <div><dt>初始状态</dt><dd><Status tone="warning">待登录与数据校验</Status></dd></div>
              <div><dt>播报</dt><dd><Status tone="muted">校验前关闭</Status></dd></div>
            </dl>
            {progress.length ? <ol className="progress-list">{progress.map((item) => <li key={item}><Icon name="check" />{item}</li>)}</ol> : null}
          </>
        ) : null}

        {stepError ? <p id="wizard-step-error" className="inline-message error" role="alert">{stepError}</p> : null}
        {error ? <div className="inline-message error" role="alert">{createdStore ? '门店已创建，渠道或人员配置尚未完成。请进入门店核对，避免重复建店。' : ''}{error}</div> : null}
        <footer className="wizard-actions">
          <button className="quiet-button" disabled={step === 0 || submitting || Boolean(createdStore)} type="button" onClick={() => setStep((current) => Math.max(0, current - 1))}>上一步</button>
          {step < STEPS.length - 1 ? <button className="primary-button" disabled={!canNext} aria-describedby={stepError ? 'wizard-step-error' : undefined} type="button" onClick={() => { if (!canNext) return; setError(''); setStep((current) => current + 1) }}>下一步：{STEPS[step + 1]}<Icon name="arrow" /></button> : <button className="primary-button" disabled={submitting} type="button" onClick={() => void finish()}>{submitting ? '正在创建并校验…' : createdStore ? '进入已创建门店' : '创建门店'}</button>}
        </footer>
      </div>
    </section>
  )
}
