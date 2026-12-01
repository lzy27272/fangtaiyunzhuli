import { useEffect, useRef, useState } from 'react'
import {
  loadGoldenSwanLogin, prepareGoldenSwanLogin, submitGoldenSwanLogin, triggerLiveCollection,
  type GoldenSwanLoginView, type HotelContext,
} from '../api/business'
import { businessErrorMessage } from '../ui/businessDisplay'

const stateLabel: Record<GoldenSwanLoginView['state'], string> = {
  NOT_STARTED: '等待连接', SESSION_SAVED: '登录会话已保存', WAITING_FOR_CAPTCHA: '等待填写验证码',
  AUTHENTICATED: '登录已验证', FAILED: '本次验证未完成', EXPIRED: '验证码已过期',
}

export function GoldenSwanLoginPanel({ context, canConfigure, onStatusChanged }: {
  context: HotelContext
  canConfigure: boolean
  onStatusChanged: () => void
}) {
  const [view, setView] = useState<GoldenSwanLoginView | null>(null)
  const [captcha, setCaptcha] = useState('')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const scopeVersion = useRef(0)
  const captchaValid = /^[A-Za-z0-9]{1,8}$/.test(captcha.trim())
  const canCollect = view?.state === 'AUTHENTICATED' || view?.state === 'SESSION_SAVED'

  useEffect(() => {
    const version = ++scopeVersion.current
    setView(null)
    setCaptcha('')
    setError('')
    setNotice('')
    if (canConfigure) loadGoldenSwanLogin(context).then((next) => {
      if (version === scopeVersion.current) setView(next)
    }).catch((cause) => {
      if (version === scopeVersion.current) setError(businessErrorMessage(cause, '读取金天鹅登录状态失败'))
    })
    return () => { scopeVersion.current += 1 }
  }, [context.tenantId, context.hotelId, canConfigure])

  useEffect(() => {
    if (view?.state !== 'WAITING_FOR_CAPTCHA' || !view.expiresAt) return
    const delay = Date.parse(view.expiresAt) - Date.now()
    const timer = window.setTimeout(() => {
      setView((current) => current?.challengeId === view.challengeId ? { ...current, state: 'EXPIRED', captchaImage: undefined } : current)
      setCaptcha('')
    }, Math.max(0, delay))
    return () => window.clearTimeout(timer)
  }, [view?.state, view?.challengeId, view?.expiresAt])

  async function connect() {
    if (!canConfigure || working || view?.state === 'WAITING_FOR_CAPTCHA') return
    const version = scopeVersion.current
    setWorking(true)
    setError('')
    setNotice('')
    setCaptcha('')
    setView(null)
    try {
      const next = await prepareGoldenSwanLogin(context)
      if (version !== scopeVersion.current) return
      setView(next)
      if (next.errorCode) setError(businessErrorMessage(new Error(next.errorCode), '金天鹅连接未完成，请重新连接'))
    } catch (cause) {
      if (version === scopeVersion.current) {
        setView({ state: 'FAILED' })
        setError(businessErrorMessage(cause, '金天鹅连接未完成，请检查本店登录资料'))
      }
    } finally { if (version === scopeVersion.current) setWorking(false) }
  }

  async function verify() {
    if (!canConfigure || working || view?.state !== 'WAITING_FOR_CAPTCHA' || !view.challengeId || !captchaValid
      || !view.captchaImage?.startsWith('data:image/png;base64,')) return
    const version = scopeVersion.current
    setWorking(true)
    setError('')
    setNotice('')
    try {
      const next = await submitGoldenSwanLogin(context, view.challengeId, captcha.trim())
      if (version !== scopeVersion.current) return
      setView(next)
      setCaptcha('')
      if (next.state === 'AUTHENTICATED') {
        setNotice('金天鹅登录验证已完成，正在采集本店报表…')
        try {
          await readReports(version)
        } catch (cause) {
          if (version === scopeVersion.current) setError(businessErrorMessage(cause, '金天鹅登录已验证，采集未完成，请查看本店采集状态'))
        }
      } else if (next.errorCode) setError(businessErrorMessage(new Error(next.errorCode), '金天鹅登录流程未完成，请重新获取验证码后再试'))
    } catch (cause) {
      if (version === scopeVersion.current) {
        setCaptcha('')
        setView({ state: 'FAILED' })
        setError(businessErrorMessage(cause, '金天鹅验证未完成，请重新连接后填写验证码'))
      }
    } finally { if (version === scopeVersion.current) setWorking(false) }
  }

  async function readReports(version: number) {
    const result = await triggerLiveCollection(context)
    if (version !== scopeVersion.current) return
    setNotice(`本次采集${result.status === 'SUCCEEDED' ? '已完成' : result.status === 'PARTIAL' ? '部分完成' : '未完成'}，${result.successfulSourceCount}/${result.sourceCount} 个来源可用。`)
    onStatusChanged()
  }

  async function collect() {
    if (!canConfigure || working || !canCollect) return
    const version = scopeVersion.current
    setWorking(true)
    setError('')
    setNotice('')
    try {
      await readReports(version)
    } catch (cause) {
      if (version === scopeVersion.current) setError(businessErrorMessage(cause, '金天鹅采集未完成，请查看本店采集状态'))
    } finally { if (version === scopeVersion.current) setWorking(false) }
  }

  const captchaImage = view?.captchaImage?.startsWith('data:image/png;base64,') ? view.captchaImage : null
  return <article className="report-source-card" aria-label="金天鹅登录验证">
    <header><div><span>本店金天鹅 PMS</span><strong>登录验证与采集</strong></div>
      <span className="mode-chip">{view ? stateLabel[view.state] : '正在读取…'}</span></header>
    <p>{canCollect ? '可使用已保存的本店会话采集报表。会话失效时再获取验证码完成登录。' : '获取金天鹅图片验证码后填写，点击“验证并采集”读取本店报表。'}</p>
    {view?.state === 'WAITING_FOR_CAPTCHA' ? <div className="form-grid two compact-form">
      {captchaImage ? <img src={captchaImage} alt="金天鹅图片验证码" /> : <p className="field-error">未能显示验证码，请重新连接。</p>}
      <label>图片验证码<input aria-label="金天鹅图片验证码" autoComplete="off" maxLength={8}
        disabled={!canConfigure || working} value={captcha} onChange={(event) => setCaptcha(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') { event.preventDefault(); void verify() }
        }} /></label>
    </div> : null}
    {error ? <p className="field-error" role="alert">{error}</p> : null}
    {notice ? <p className="success-note" role="status">{notice}</p> : null}
    <footer><span>{view?.state === 'EXPIRED' ? '请重新获取验证码。' : '登录状态与报表采集结果分别验证。'}</span>
      {canConfigure ? <div className="heading-actions">
        {view?.state !== 'WAITING_FOR_CAPTCHA' ? <button className={canCollect ? 'secondary' : undefined} disabled={working} type="button" onClick={() => void connect()}>{view?.state === 'NOT_STARTED' || !view ? '获取验证码' : '重新获取验证码'}</button> : null}
        {view?.state === 'WAITING_FOR_CAPTCHA' ? <button disabled={working || !captchaValid || !captchaImage} type="button" onClick={() => void verify()}>验证并采集</button> : null}
        {canCollect ? <button disabled={working} type="button" onClick={() => void collect()}>立即采集</button> : null}
      </div> : null}
    </footer>
  </article>
}
