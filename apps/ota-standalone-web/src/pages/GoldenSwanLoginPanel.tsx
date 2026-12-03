import { useEffect, useRef, useState } from 'react'
import {
  loadGoldenSwanLogin, prepareGoldenSwanLogin, submitGoldenSwanLogin, triggerLiveCollection,
  type GoldenSwanLoginView, type HotelContext,
} from '../api/business'
import { businessErrorMessage } from '../ui/businessDisplay'

const stateLabel: Record<GoldenSwanLoginView['state'], string> = {
  NOT_STARTED: '等待连接', SESSION_SAVED: '登录会话已保存', PREPARING: '正在获取验证码',
  WAITING_FOR_CAPTCHA: '等待填写验证码', VERIFYING: '正在验证验证码',
  AUTHENTICATED: '登录已验证', FAILED: '本次验证未完成', EXPIRED: '验证码已过期',
}
const isBusy = (view: GoldenSwanLoginView | null) => view?.state === 'PREPARING' || view?.state === 'VERIFYING'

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
  const action = useRef({ version: 0, pending: false })
  const captchaValid = /^[A-Za-z0-9]{1,8}$/.test(captcha.trim())
  const canCollect = view?.state === 'AUTHENTICATED' || view?.state === 'SESSION_SAVED'
  const serverBusy = isBusy(view)

  useEffect(() => {
    const version = ++action.current.version
    action.current.pending = false
    setWorking(false)
    setView(null)
    setCaptcha('')
    setError('')
    setNotice('')
    if (canConfigure) loadGoldenSwanLogin(context).then((next) => {
      if (version === action.current.version) setView(next)
    }).catch((cause) => {
      if (version === action.current.version) setError(businessErrorMessage(cause, '读取金天鹅登录状态失败'))
    })
    return () => { action.current.version += 1 }
  }, [context.tenantId, context.hotelId, canConfigure])

  useEffect(() => {
    if (!canConfigure || !serverBusy || working) return
    const version = action.current.version
    let active = true
    let timer: number
    const poll = async () => {
      try {
        const next = await loadGoldenSwanLogin(context)
        if (!active || version !== action.current.version) return
        setView(next)
        setError(next.errorCode ? businessErrorMessage(new Error(next.errorCode), '金天鹅登录未完成') : '')
        if (!isBusy(next)) return
      } catch (cause) {
        if (!active || version !== action.current.version) return
        setError(businessErrorMessage(cause, '暂时无法读取金天鹅登录进度'))
      }
      timer = window.setTimeout(() => void poll(), 1500)
    }
    timer = window.setTimeout(() => void poll(), 1500)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [context.tenantId, context.hotelId, canConfigure, serverBusy, working])

  useEffect(() => {
    if (view?.state !== 'WAITING_FOR_CAPTCHA' || !view.expiresAt) return
    const version = action.current.version
    const delay = Date.parse(view.expiresAt) - Date.now()
    const timer = window.setTimeout(() => {
      if (version !== action.current.version) return
      setView((current) => current?.challengeId === view.challengeId ? { ...current, state: 'EXPIRED', captchaImage: undefined } : current)
      setCaptcha('')
    }, Math.max(0, delay))
    return () => window.clearTimeout(timer)
  }, [view?.state, view?.challengeId, view?.expiresAt])

  function beginAction() {
    if (!canConfigure || action.current.pending || serverBusy) return null
    const version = ++action.current.version
    action.current.pending = true
    setWorking(true)
    setError('')
    setNotice('')
    return version
  }

  function endAction(version: number) {
    if (version !== action.current.version) return
    action.current.pending = false
    setWorking(false)
  }

  async function reloadStatus(version: number) {
    if (version !== action.current.version) return
    try {
      const next = await loadGoldenSwanLogin(context)
      if (version === action.current.version) setView(next)
    } catch { /* Keep the current action error visible. */ }
  }

  async function connect() {
    const version = beginAction()
    if (version === null) return
    setCaptcha('')
    setView({ state: 'PREPARING' })
    try {
      const next = await prepareGoldenSwanLogin(context, view?.challengeId)
      if (version !== action.current.version) return
      setView(next)
      if (next.errorCode) setError(businessErrorMessage(new Error(next.errorCode), '金天鹅连接未完成，请重新连接'))
    } catch (cause) {
      if (version === action.current.version) {
        setView({ state: 'FAILED' })
        setError(businessErrorMessage(cause, '金天鹅连接未完成，请检查本店登录资料'))
        await reloadStatus(version)
      }
    } finally { endAction(version) }
  }

  async function verify() {
    if (view?.state !== 'WAITING_FOR_CAPTCHA' || !view.challengeId || !captchaValid
      || !view.captchaImage?.startsWith('data:image/png;base64,')) return
    const version = beginAction()
    if (version === null) return
    const answer = captcha.trim()
    setCaptcha('')
    setView({ state: 'VERIFYING' })
    try {
      const next = await submitGoldenSwanLogin(context, view.challengeId, answer)
      if (version !== action.current.version) return
      setView(next)
      if (next.state === 'AUTHENTICATED') {
        setNotice('金天鹅登录验证已完成，正在采集本店报表…')
        try {
          await readReports(version)
        } catch (cause) {
          if (version === action.current.version) setError(businessErrorMessage(cause, '金天鹅登录已验证，采集未完成，请查看本店采集状态'))
          await reloadStatus(version)
        }
      } else if (next.errorCode) setError(businessErrorMessage(new Error(next.errorCode), '金天鹅登录流程未完成，请重新获取验证码后再试'))
    } catch (cause) {
      if (version === action.current.version) {
        setCaptcha('')
        setView({ state: 'FAILED' })
        setError(businessErrorMessage(cause, '金天鹅验证未完成，请重新连接后填写验证码'))
        await reloadStatus(version)
      }
    } finally { endAction(version) }
  }

  async function readReports(version: number) {
    const result = await triggerLiveCollection(context)
    if (version !== action.current.version) return
    setNotice(`本次采集${result.status === 'SUCCEEDED' ? '已完成' : result.status === 'PARTIAL' ? '部分完成' : '未完成'}，${result.successfulSourceCount}/${result.sourceCount} 个来源可用。`)
    onStatusChanged()
  }

  async function collect() {
    if (!canCollect) return
    const version = beginAction()
    if (version === null) return
    try {
      await readReports(version)
    } catch (cause) {
      if (version === action.current.version) setError(businessErrorMessage(cause, '金天鹅采集未完成，请查看本店采集状态'))
      await reloadStatus(version)
    } finally { endAction(version) }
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
        {!serverBusy ? <button className={canCollect || captchaImage ? 'secondary' : undefined} disabled={working} type="button" onClick={() => void connect()}>{view?.state === 'NOT_STARTED' || !view ? '获取验证码' : '重新获取验证码'}</button> : null}
        {view?.state === 'WAITING_FOR_CAPTCHA' ? <button disabled={working || !captchaValid || !captchaImage} type="button" onClick={() => void verify()}>验证并采集</button> : null}
        {canCollect ? <button disabled={working} type="button" onClick={() => void collect()}>立即采集</button> : null}
      </div> : null}
    </footer>
  </article>
}
