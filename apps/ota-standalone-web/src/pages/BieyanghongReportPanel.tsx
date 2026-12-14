import { useEffect, useRef, useState } from 'react'
import {
  loadPmsCookieBindingStatus, verifyBieyanghongForecast,
  type HotelContext, type PmsCookieBindingStatusView, type ReportSourceView,
} from '../api/business'
import { businessCodeLabel, businessErrorMessage } from '../ui/businessDisplay'

type ForecastSetup = NonNullable<PmsCookieBindingStatusView['forecastSetup']>

const guidance: Record<ForecastSetup['status'], string> = {
  PENDING: '下次采集会自动匹配本店房型，也可以现在核对并补齐房态预测。',
  CONFIRMATION_REQUIRED: '本店曾修改过报表。点击「核对并补齐」将读取本店房型，并在核验通过后启用房态预测。',
  NOT_READY: '房态预测尚未通过核验，其他已启用的报表继续采集。',
  CONFIGURED: '已配置本店房态预测。各项采集结果以最近一次读取为准。',
  CUSTOM: '本店有自定义报表，已保留现有配置。',
  PAUSED: '本店或部分报表已暂停，保留原配置。',
  AUTH_REQUIRED: '请先核对本店授权，完成后系统会自动匹配房型。',
}

export function BieyanghongReportPanel({ context, hotelCode, sources, canConfigure, onVerified, refreshVersion }: {
  canConfigure: boolean
  context: HotelContext
  hotelCode: string
  sources: ReportSourceView[]
  onVerified: () => Promise<void>
  refreshVersion: number
}) {
  const [binding, setBinding] = useState<PmsCookieBindingStatusView | null>(null)
  const [error, setError] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [revision, setRevision] = useState(0)
  const sequence = useRef(0)
  const pending = useRef(false)
  const setup = binding?.forecastSetup
  const canVerify = canConfigure && binding?.status === 'BOUND' && setup?.canVerify && Boolean(setup.sourcesSignature)

  useEffect(() => {
    const id = ++sequence.current
    setBinding(null)
    loadPmsCookieBindingStatus(context).then(value => {
      if (id !== sequence.current) return
      if (value.hotelCode !== hotelCode) throw new Error('门店编号不匹配，请重新核对。')
      setBinding(value)
    }).catch(cause => {
      if (id === sequence.current) setError(businessErrorMessage(cause, '无法读取本店报表状态，请稍后刷新。'))
    })
    return () => { sequence.current += 1 }
  }, [context, hotelCode, refreshVersion, revision])

  async function verify() {
    if (pending.current || !binding || !canVerify || !setup) return
    pending.current = true
    const id = sequence.current
    setVerifying(true)
    setError('')
    try {
      await verifyBieyanghongForecast(context, binding.hotelRowVersion, setup.sourcesSignature)
      if (id === sequence.current) await onVerified()
    } catch (cause) {
      if (id === sequence.current) {
        setError(businessErrorMessage(cause, '本次核验结果未确认，请刷新状态后重试。'))
        setRevision(value => value + 1)
      }
    } finally {
      pending.current = false
      setVerifying(false)
    }
  }

  return <article className="report-source-card pms-endpoint-card">
    <header>
      <div><span>{hotelCode} · 美团别样红 PMS</span><strong>本店报表</strong></div>
      <span className="mode-chip">{setup?.successfulSourceCount != null
        ? `已采集 ${setup.successfulSourceCount}/${setup.sourceCount}`
        : binding ? '待采集验证' : error ? '状态读取失败' : '正在读取…'}</span>
    </header>
    <p>标准报表自动沿用厂家接口，使用本店的授权和房型，无需填写地址。</p>
    <div className="pms-endpoint-list">
      {sources.map(source => {
        const success = source.enabled && setup?.successfulSourceIds.includes(source.sourceId)
        const awaiting = !source.enabled && setup && ['PENDING', 'CONFIRMATION_REQUIRED', 'NOT_READY'].includes(setup.status)
        return <div className="pms-endpoint-row byh-source-row" key={source.sourceId}>
          <strong>{source.displayName}</strong>
          <span className={`endpoint-state ${success ? 'enabled' : 'disabled'}`}>{success ? '已采集'
            : awaiting ? setup.status === 'CONFIRMATION_REQUIRED' ? '待确认启用' : '待核验房型'
            : !source.enabled ? '已停用' : !source.cookieConfigured ? '待授权'
            : setup?.successfulSourceCount != null ? '采集未完成' : '待采集验证'}</span>
        </div>
      })}
      {!sources.length ? <span>未读取到本店报表，请刷新配置。</span> : null}
    </div>
    {error ? <p className="field-error" role="alert">{error}</p> : null}
    <footer>
      <span role="status">{verifying ? '正在核对本店房型、库存和预测日期…'
        : binding?.status === 'CONFLICT' ? '门店授权存在冲突，请核对本店登录。'
        : binding?.status === 'NOT_BOUND' ? guidance.AUTH_REQUIRED
        : setup ? businessCodeLabel(setup.reasonCode, guidance[setup.status]) : ''}</span>
      {canVerify ? <button type="button" disabled={verifying} onClick={() => void verify()}>
        {verifying ? '正在核验…' : setup?.status === 'NOT_READY' ? '重新核验' : '核对并补齐'}
      </button> : error ? <button type="button" onClick={() => {
        setError('')
        setRevision(value => value + 1)
      }}>刷新报表状态</button> : null}
    </footer>
  </article>
}
