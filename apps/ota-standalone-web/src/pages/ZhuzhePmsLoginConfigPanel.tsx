import { useEffect, useState, type FormEvent } from 'react'
import {
  savePmsLoginConfig,
  type HotelContext,
  type PmsLoginConfigView,
} from '../api/business'
import { businessErrorMessage } from '../ui/businessDisplay'

const ZHUZHE_PORTAL_URL = 'https://sso.zhuzher.com/'

export function normalizeZhuzhePortalUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error('请填写完整的住哲登录网址。')
  }
  if (
    url.protocol !== 'https:'
    || url.hostname !== 'sso.zhuzher.com'
    || url.port
    || url.pathname !== '/'
    || url.search
    || url.hash
    || url.username
    || url.password
  ) {
    throw new Error('016 门店仅支持 https://sso.zhuzher.com/，不能包含路径、参数或账号密码。')
  }
  return ZHUZHE_PORTAL_URL
}

interface Props {
  context: HotelContext
  canConfigure: boolean
  config: PmsLoginConfigView | null
  onSaved: (config: PmsLoginConfigView) => void
}

export function ZhuzhePmsLoginConfigPanel({
  context,
  canConfigure,
  config,
  onSaved,
}: Props) {
  const [portalUrl, setPortalUrl] = useState(
    config?.portalUrl ?? ZHUZHE_PORTAL_URL,
  )
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (config?.portalUrl) setPortalUrl(config.portalUrl)
  }, [config?.portalUrl])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canConfigure || saving) return
    setError('')
    setNotice('')
    let normalizedPortalUrl: string
    try {
      normalizedPortalUrl = normalizeZhuzhePortalUrl(portalUrl)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '登录网址不正确。')
      return
    }
    if (!username.trim() || !password) {
      setError('请填写住哲登录账号和密码。')
      return
    }
    setSaving(true)
    try {
      const saved = await savePmsLoginConfig(context, {
        action: 'REPLACE',
        username: username.trim(),
        password,
        portalUrl: normalizedPortalUrl,
      })
      setUsername('')
      setPassword('')
      setPortalUrl(saved.portalUrl ?? normalizedPortalUrl)
      onSaved(saved)
      setNotice('登录资料已加密保存。住哲报表适配和真实采集校验尚未完成，当前仍不会自动采集。')
    } catch (cause) {
      setPassword('')
      setError(businessErrorMessage(cause, '保存住哲登录资料失败'))
    } finally {
      setSaving(false)
    }
  }

  const status = config === null
    ? '读取中'
    : config.configured
      ? config.portalUrl ? '已保存，待采集校验' : '需补全登录网址'
      : '未配置'

  return (
    <article className="report-source-card pms-login-card" id="zhuzhe-pms-login-config">
      <header>
        <div>
          <span>016 门店 · 住哲（旅智云）</span>
          <strong>PMS 登录资料</strong>
        </div>
        <span className="mode-chip">{status}</span>
      </header>
      <p>请在此填写登录网址和本店账号密码。报表接口仍在下方单独维护；保存登录资料不会启动采集。</p>
      <form className="report-source-form" id="zhuzhe-pms-login-form" onSubmit={submit}>
        <label className="wide-field">
          住哲登录网址
          <input
            autoComplete="url"
            disabled={!canConfigure || saving}
            maxLength={2048}
            placeholder={ZHUZHE_PORTAL_URL}
            required
            type="url"
            value={portalUrl}
            onChange={(event) => setPortalUrl(event.target.value)}
          />
        </label>
        <label className="wide-field">
          登录账号
          <input
            autoComplete="off"
            disabled={!canConfigure || saving}
            maxLength={256}
            placeholder={config?.configured ? '更新时重新填写账号' : '请输入本店登录账号'}
            required
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>
        <label className="wide-field">
          登录密码
          <input
            autoComplete="new-password"
            disabled={!canConfigure || saving}
            maxLength={4096}
            placeholder={config?.configured ? '更新时重新填写密码' : '请输入登录密码'}
            required
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
      </form>
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      {notice ? <p className="success-note" role="status">{notice}</p> : null}
      <footer>
        <span>账号密码保存后不回显；保存状态不代表登录成功或报表已采集。</span>
        {canConfigure ? (
          <button disabled={saving} form="zhuzhe-pms-login-form" type="submit">
            {saving ? '正在保存…' : '保存本店登录资料'}
          </button>
        ) : null}
      </footer>
    </article>
  )
}
