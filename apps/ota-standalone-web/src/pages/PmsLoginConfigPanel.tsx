import { useEffect, useState, type FormEvent } from 'react'
import {
  savePmsLoginConfig, type HotelContext, type PmsLoginConfigView, type PmsSystemCode,
} from '../api/business'
import {
  emptyPmsAuthDraft, PmsAuthFields, pmsAuthDraftError, pmsAuthModes,
} from '../components/PmsAuthFields'
import { businessErrorMessage } from '../ui/businessDisplay'
import { isZhuzheCloudVendor } from '../domain/zhuzheCloud'

interface Props {
  context: HotelContext
  canConfigure: boolean
  pmsSystemCode: PmsSystemCode
  vendorName: string
  config: PmsLoginConfigView | null
  defaultPortalUrl?: string
  onSaved: (config: PmsLoginConfigView) => void
}

export function PmsLoginConfigPanel({
  context, canConfigure, pmsSystemCode, vendorName, config, defaultPortalUrl = '', onSaved,
}: Props) {
  const [draft, setDraft] = useState(emptyPmsAuthDraft)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [nativeHotelId, setNativeHotelId] = useState('')
  const [confirmStoreBinding, setConfirmStoreBinding] = useState(false)
  const zhuzheCloud = isZhuzheCloudVendor({ pmsSystemCode, pmsSystemName: vendorName })
  const boundNativeHotelId = config?.nativeHotelId ?? ''
  const needsStoreBinding = zhuzheCloud && draft.authMode === 'COOKIE' && !boundNativeHotelId
  useEffect(() => {
    setDraft({ ...emptyPmsAuthDraft(),
      authMode: config?.authMode ?? (config?.configured ? 'PASSWORD' : 'NONE'),
      portalUrl: config?.portalUrl ?? defaultPortalUrl,
    })
    setError('')
    setNotice('')
    setNativeHotelId(config?.nativeHotelId ?? '')
    setConfirmStoreBinding(false)
  }, [context.tenantId, context.hotelId, config])
  useEffect(() => {
    if (defaultPortalUrl) setDraft((current) => current.portalUrl ? current : { ...current, portalUrl: defaultPortalUrl })
  }, [defaultPortalUrl])

  const modes = config?.availableAuthModes ?? pmsAuthModes(pmsSystemCode)
  const selectedConfigured = draft.authMode === 'COOKIE'
    ? config?.cookieConfigured ?? false
    : config?.passwordConfigured ?? config?.configured ?? false

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canConfigure || !config || saving) return
    setError('')
    setNotice('')
    const validationError = pmsAuthDraftError(draft, selectedConfigured)
    if (validationError) { setError(validationError); return }
    if (needsStoreBinding && (!/^\d{1,20}$/u.test(nativeHotelId.trim()) || !confirmStoreBinding)) {
      setError('请在已登录 PMS 的酒店页面核对酒店编号，并确认该编号属于当前门店。')
      return
    }
    setSaving(true)
    try {
      const portal = draft.authMode === 'PASSWORD' && pmsSystemCode === 'OTHER' && draft.portalUrl.trim()
        ? { portalUrl: draft.portalUrl.trim() } : {}
      const binding = needsStoreBinding
        ? { expectedNativeHotelId: nativeHotelId.trim(), confirmStoreBinding: true as const } : {}
      const saved = await savePmsLoginConfig(context,
        draft.authMode === 'PASSWORD' && draft.password
          ? { action: 'REPLACE', authMode: 'PASSWORD', username: draft.username.trim(), password: draft.password, ...portal }
          : draft.authMode === 'COOKIE' && draft.cookie.trim()
            ? { action: 'REPLACE', authMode: 'COOKIE', cookie: draft.cookie.trim(), ...portal, ...binding }
            : { action: 'KEEP', authMode: draft.authMode, ...portal, ...binding })
      setDraft({ ...emptyPmsAuthDraft(), authMode: saved.authMode ?? draft.authMode,
        portalUrl: saved.portalUrl ?? draft.portalUrl })
      setNativeHotelId(saved.nativeHotelId ?? '')
      setConfirmStoreBinding(false)
      onSaved(saved)
      setNotice('本店登录配置已保存。可到门店概览发起采集并查看验证结果。')
    } catch (cause) {
      setConfirmStoreBinding(false)
      setDraft((current) => ({ ...current, username: '', password: '', cookie: '' }))
      setError(businessErrorMessage(cause, '保存 PMS 登录配置失败'))
    } finally { setSaving(false) }
  }

  return <form className="report-source-card pms-login-card" onSubmit={submit} aria-label="PMS 登录配置">
    <header><div><span>{vendorName}</span><strong>PMS 登录配置</strong></div>
      <span className="mode-chip">{config ? config.configured ? '已保存' : '待配置' : '正在读取…'}</span></header>
    <PmsAuthFields draft={draft} onChange={setDraft} modes={modes}
      disabled={!canConfigure || saving || !config} portalReadOnly={pmsSystemCode !== 'OTHER'}
      passwordConfigured={config?.passwordConfigured ?? config?.configured}
      cookieConfigured={config?.cookieConfigured} />
    {zhuzheCloud ? <div className="form-grid two compact-form">
      <label className="wide-field">PMS酒店编号（首次核对）
        <input aria-label="PMS酒店编号（首次核对）" autoComplete="off" inputMode="numeric" maxLength={20}
          disabled={!canConfigure || saving || !config} readOnly={Boolean(boundNativeHotelId)}
          value={boundNativeHotelId || nativeHotelId}
          onChange={(event) => { setNativeHotelId(event.target.value); setConfirmStoreBinding(false) }} />
        <small>{boundNativeHotelId ? '本店酒店编号已绑定；更新或清除 Cookie 不会更改编号。'
          : '从已登录 PMS 的酒店页面独立核对编号，确认属于当前门店。'}</small>
      </label>
      {!boundNativeHotelId && draft.authMode === 'COOKIE' ? <label className="inline-toggle wide-field">
        <input type="checkbox" checked={confirmStoreBinding} disabled={!canConfigure || saving || !config}
          onChange={(event) => setConfirmStoreBinding(event.target.checked)} />
        我已在 PMS 酒店页面核对该编号属于当前门店
      </label> : null}
    </div> : null}
    {config?.adapterReady === false ? <p className="form-note">登录资料可加密保存，厂家采集适配仍待完成。</p> : null}
    {error ? <p className="field-error" role="alert">{error}</p> : null}
    {notice ? <p className="success-note" role="status">{notice}</p> : null}
    <footer><span>凭据按门店加密保存；验证结果以本店实际采集为准。</span>
      {canConfigure ? <button disabled={saving || !config} type="submit">{saving ? '正在保存…' : '保存本店登录配置'}</button> : null}
    </footer>
  </form>
}
