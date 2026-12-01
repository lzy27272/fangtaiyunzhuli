import { useEffect, useState } from 'react'
import {
  applyPmsVendorTemplate, loadPmsVendorTemplate, type HotelContext, type PmsVendorTemplateView,
} from '../api/business'
import { businessErrorMessage } from '../ui/businessDisplay'

export function PmsVendorTemplatePanel({ context, canConfigure, onApplied, onPortalLoaded }: {
  context: HotelContext
  canConfigure: boolean
  onApplied: () => Promise<void>
  onPortalLoaded: (url: string) => void
}) {
  const [view, setView] = useState<PmsVendorTemplateView | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let cancelled = false
    setView(null)
    setError('')
    loadPmsVendorTemplate(context).then((next) => {
      if (cancelled) return
      setView(next)
      onPortalLoaded(next.template?.portalUrl ?? '')
    }).catch((cause) => {
      if (!cancelled) setError(businessErrorMessage(cause, '读取厂家报表模板失败'))
    })
    return () => { cancelled = true }
  }, [context.tenantId, context.hotelId])

  async function apply() {
    if (!canConfigure || !view?.template || working) return
    setWorking(true)
    setError('')
    setNotice('')
    try {
      setView(await applyPmsVendorTemplate(context, view.template.version, view.sourcesSignature))
      await onApplied()
      setNotice('已沿用厂家验证报表。请使用本店登录资料进行采集验证。')
    } catch (cause) {
      setError(businessErrorMessage(cause, '沿用报表失败，请刷新配置后重试'))
    } finally { setWorking(false) }
  }

  return <article className="report-source-card">
    <header><div><span>厂家报表</span><strong>沿用已验证接口</strong></div>
      <span className="mode-chip">{view ? view.template ? '已有验证模板' : '待首次验证' : '正在读取…'}</span></header>
    <p>{view?.template
      ? `${view.template.pmsSystemName} · ${view.template.sources.length} 个已验证报表；会为本店补充缺少的接口。`
      : '厂家首次采集验证成功后，同厂家兼容版本的门店可沿用报表接口。'}</p>
    {error ? <p className="field-error" role="alert">{error}</p> : null}
    {notice ? <p className="success-note" role="status">{notice}</p> : null}
    {canConfigure && view?.template ? <footer><span>账号、密码和 Cookie 由各门店独立配置。</span>
      <button disabled={working} type="button" onClick={() => void apply()}>{working ? '正在沿用…' : '沿用已验证报表'}</button>
    </footer> : null}
  </article>
}
