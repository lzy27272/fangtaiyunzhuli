import { useEffect, useRef, useState } from 'react'
import {
  issueGoldenSwanMobileRepairLink,
  type GoldenSwanMobileRepairLinkView,
  type HotelContext,
} from '../api/business'
import { businessErrorMessage } from '../ui/businessDisplay'

type IssuedLink = GoldenSwanMobileRepairLinkView & { scope: string; url: string }
type Message = { scope: string; text: string } | null
const safePath = /^\/api\/v1\/ota-console\/golden-swan-repair#[A-Za-z0-9_-]{43}$/

export function GoldenSwanMobileRepairLink({ context, hotelCode, canConfigure }: {
  context: HotelContext
  hotelCode: string
  canConfigure: boolean
}) {
  const scope = JSON.stringify([context.tenantId, context.hotelId])
  const [issued, setIssued] = useState<IssuedLink | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<Message>(null)
  const [notice, setNotice] = useState<Message>(null)
  const action = useRef({ version: 0, pending: false })
  const current = canConfigure && issued?.scope === scope ? issued : null

  useEffect(() => {
    action.current.version += 1
    action.current.pending = false
    setIssued(null)
    setWorking(false)
    setError(null)
    setNotice(null)
    return () => { action.current.version += 1 }
  }, [context.tenantId, context.hotelId, canConfigure])

  useEffect(() => {
    if (!current) return
    const timer = window.setTimeout(() => {
      setIssued(null)
      setNotice({ scope, text: '手机修复链接已过期，请重新生成。' })
    }, Math.max(0, Date.parse(current.expiresAt) - Date.now()))
    return () => window.clearTimeout(timer)
  }, [current, scope])

  async function issue() {
    if (!canConfigure || action.current.pending) return
    const version = ++action.current.version
    action.current.pending = true
    setWorking(true)
    setIssued(null)
    setError(null)
    setNotice(null)
    try {
      const result = await issueGoldenSwanMobileRepairLink(context)
      if (version !== action.current.version) return
      if (!result || !safePath.test(result.path) || result.hotelCode !== hotelCode
        || typeof result.hotelName !== 'string' || !Number.isFinite(Date.parse(result.expiresAt))
        || Date.parse(result.expiresAt) <= Date.now()) {
        throw new Error('GOLDEN_SWAN_MOBILE_LINK_INVALID')
      }
      const url = new URL(result.path, window.location.origin)
      if (url.origin !== window.location.origin) throw new Error('GOLDEN_SWAN_MOBILE_LINK_INVALID')
      setIssued({ ...result, scope, url: url.href })
      setNotice({ scope, text: '手机修复链接已生成，尚未获取验证码或验证登录。' })
    } catch (cause) {
      if (version === action.current.version) {
        setError({ scope, text: businessErrorMessage(cause, '生成手机修复链接失败，请稍后重试。') })
      }
    } finally {
      if (version === action.current.version) {
        action.current.pending = false
        setWorking(false)
      }
    }
  }

  async function copy() {
    if (!current || !canConfigure) return
    if (Date.now() >= Date.parse(current.expiresAt)) {
      setIssued(null)
      setNotice({ scope, text: '手机修复链接已过期，请重新生成。' })
      return
    }
    const version = action.current.version
    try {
      await navigator.clipboard.writeText(current.url)
      if (version === action.current.version) setNotice({ scope, text: '已复制，请在手机上打开链接完成修复。' })
    } catch {
      if (version === action.current.version) setNotice({ scope, text: '无法自动复制，请选中下方链接手动复制到手机。' })
    }
  }

  if (!canConfigure) return null
  return <section className="content-panel repair-credential-card" aria-label="手机验证码修复">
    <div className="section-heading small">
      <div><h2>手机验证码修复</h2><p>生成当前门店的修复链接，在手机填写金天鹅验证码；无需登录管理后台。链接 30 分钟内有效。</p></div>
    </div>
    <div className="button-row heading-actions" style={{ flexWrap: 'wrap' }}>
      <button className="primary-button" disabled={working} type="button" onClick={() => void issue()}>{working ? '正在生成手机修复链接…' : '生成手机修复链接'}</button>
      {current ? <>
        <a className="button-link secondary" href={current.url} target="_blank" rel="noopener noreferrer">打开手机修复页</a>
        <button className="quiet-button" type="button" onClick={() => void copy()}>复制到手机</button>
      </> : null}
    </div>
    {current ? <>
      <p>{current.hotelCode} · {current.hotelName} · 有效至 {new Date(current.expiresAt).toLocaleString('zh-CN')}</p>
      <div className="report-source-form"><label style={{ gridColumn: '1 / -1' }}>手机修复链接<input readOnly autoComplete="off" value={current.url} onFocus={event => event.currentTarget.select()} /></label></div>
    </> : null}
    {notice?.scope === scope ? <p className="inline-message" role="status">{notice.text}</p> : null}
    {error?.scope === scope ? <p className="inline-message error" role="alert">{error.text}</p> : null}
  </section>
}
