import { useEffect, useState, type FormEvent } from 'react'
import {
  savePmsLoginConfig, type HotelContext, type PmsLoginConfigView, type PmsSystemCode,
} from '../api/business'
import {
  emptyPmsAuthDraft, PmsAuthFields, pmsAuthDraftError, pmsAuthModes,
} from '../components/PmsAuthFields'
import { businessErrorMessage } from '../ui/businessDisplay'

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
  useEffect(() => {
    setDraft({ ...emptyPmsAuthDraft(),
      authMode: config?.authMode ?? (config?.configured ? 'PASSWORD' : 'NONE'),
      portalUrl: config?.portalUrl ?? defaultPortalUrl,
    })
    setError('')
    setNotice('')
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
    setSaving(true)
    try {
      const portal = draft.authMode === 'PASSWORD' && pmsSystemCode === 'OTHER' && draft.portalUrl.trim()
        ? { portalUrl: draft.portalUrl.trim() } : {}
      const saved = await savePmsLoginConfig(context,
        draft.authMode === 'PASSWORD' && draft.password
          ? { action: 'REPLACE', authMode: 'PASSWORD', username: draft.username.trim(), password: draft.password, ...portal }
          : draft.authMode === 'COOKIE' && draft.cookie.trim()
            ? { action: 'REPLACE', authMode: 'COOKIE', cookie: draft.cookie.trim(), ...portal }
            : { action: 'KEEP', authMode: draft.authMode, ...portal })
      setDraft({ ...emptyPmsAuthDraft(), authMode: saved.authMode ?? draft.authMode,
        portalUrl: saved.portalUrl ?? draft.portalUrl })
      onSaved(saved)
      setNotice('本店登录配置已保存。可到门店概览发起采集并查看验证结果。')
    } catch (cause) {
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
    {config?.adapterReady === false ? <p className="form-note">登录资料可加密保存，厂家采集适配仍待完成。</p> : null}
    {error ? <p className="field-error" role="alert">{error}</p> : null}
    {notice ? <p className="success-note" role="status">{notice}</p> : null}
    <footer><span>凭据按门店加密保存；验证结果以本店实际采集为准。</span>
      {canConfigure ? <button disabled={saving || !config} type="submit">{saving ? '正在保存…' : '保存本店登录配置'}</button> : null}
    </footer>
  </form>
}
