import type { PmsAuthMode, PmsSystemCode } from '../api/business'

export interface PmsAuthDraft {
  authMode: PmsAuthMode
  portalUrl: string
  username: string
  password: string
  cookie: string
}

export const emptyPmsAuthDraft = (): PmsAuthDraft => ({
  authMode: 'NONE', portalUrl: '', username: '', password: '', cookie: '',
})

export function pmsAuthModes(code: PmsSystemCode): Array<'PASSWORD' | 'COOKIE'> {
  if (code === 'MEITUAN_BIEYANGHONG') return []
  return code === 'OTHER' ? ['PASSWORD', 'COOKIE'] : ['PASSWORD']
}

export function pmsAuthDraftError(draft: PmsAuthDraft, configured = false): string | null {
  if (draft.authMode === 'PASSWORD') {
    if (Boolean(draft.username.trim()) !== Boolean(draft.password)) return '请同时填写登录账号和密码。'
    if (!configured && (!draft.username.trim() || !draft.password)) return '请填写登录账号和密码，或选择稍后配置。'
  }
  if (draft.authMode === 'COOKIE' && !configured && !draft.cookie.trim()) return '请填写本店 Cookie，或选择稍后配置。'
  return null
}

export function pmsAuthCreationInput(draft: PmsAuthDraft) {
  if (draft.authMode === 'NONE') return { pmsAuthMode: 'NONE' as const }
  return {
    pmsAuthMode: draft.authMode,
    ...(draft.authMode === 'PASSWORD' && draft.portalUrl.trim() ? { pmsPortalUrl: draft.portalUrl.trim() } : {}),
    ...(draft.authMode === 'PASSWORD'
      ? { pmsUsername: draft.username.trim(), pmsPassword: draft.password }
      : { pmsCookie: draft.cookie.trim() }),
  }
}

interface Props {
  draft: PmsAuthDraft
  onChange: (draft: PmsAuthDraft) => void
  modes: Array<'PASSWORD' | 'COOKIE'>
  disabled?: boolean
  portalReadOnly?: boolean
  passwordConfigured?: boolean
  cookieConfigured?: boolean
}

export function PmsAuthFields({
  draft, onChange, modes, disabled = false, portalReadOnly = false,
  passwordConfigured = false, cookieConfigured = false,
}: Props) {
  function changeMode(authMode: PmsAuthMode) {
    onChange({ ...draft, authMode, username: '', password: '', cookie: '' })
  }
  return <div className="form-grid two compact-form">
    <label>登录方式
      <select aria-label="PMS 登录方式" disabled={disabled} value={draft.authMode}
        onChange={(event) => changeMode(event.target.value as PmsAuthMode)}>
        <option value="NONE">稍后配置</option>
        {modes.includes('PASSWORD') ? <option value="PASSWORD">账号密码登录</option> : null}
        {modes.includes('COOKIE') ? <option value="COOKIE">输入 Cookie</option> : null}
      </select>
    </label>
    {draft.authMode === 'PASSWORD' && (!portalReadOnly || draft.portalUrl) ? <label>登录网址
      <input aria-label="PMS 登录网址" autoComplete="url" disabled={disabled} readOnly={portalReadOnly}
        maxLength={2048} placeholder="https://" type="url" value={draft.portalUrl}
        onChange={(event) => onChange({ ...draft, portalUrl: event.target.value })} />
    </label> : null}
    {draft.authMode === 'PASSWORD' ? <>
      <label>登录账号
        <input aria-label="PMS 登录账号" autoComplete="off" disabled={disabled} maxLength={256}
          placeholder={passwordConfigured ? '已保存，更新时填写' : '请输入本店登录账号'}
          value={draft.username} onChange={(event) => onChange({ ...draft, username: event.target.value })} />
      </label>
      <label>登录密码
        <input aria-label="PMS 登录密码" autoComplete="new-password" disabled={disabled} maxLength={4096}
          placeholder={passwordConfigured ? '已保存，留空沿用' : '请输入登录密码'} type="password"
          value={draft.password} onChange={(event) => onChange({ ...draft, password: event.target.value })} />
      </label>
    </> : null}
    {draft.authMode === 'COOKIE' ? <label className="wide-field cookie-field">本店 Cookie
      <textarea aria-label="PMS Cookie" autoComplete="off" disabled={disabled} maxLength={16384} rows={4}
        placeholder={cookieConfigured ? '已保存，留空沿用' : '粘贴本店当前登录会话的 Cookie'} value={draft.cookie}
        onChange={(event) => onChange({ ...draft, cookie: event.target.value })} />
    </label> : null}
  </div>
}
