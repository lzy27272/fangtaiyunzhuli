import { useEffect, useRef, useState, type FormEvent } from 'react'
import { loadPmsSystem, renameHotel, type SimulationHotelView } from '../api/business'
import { Icon } from '../components/ConsoleUi'
import { businessErrorMessage } from '../ui/businessDisplay'

interface Props {
  hotel: SimulationHotelView
  onSaved: (hotel: SimulationHotelView) => void
  onConfigureCollection: () => void
}

export function StoreSettingsButton({ hotel, onSaved, onConfigureCollection }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const sequence = useRef(0)
  const pending = useRef(false)
  const [original, setOriginal] = useState(hotel)
  const [name, setName] = useState(hotel.hotelName)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  useEffect(() => () => { sequence.current += 1 }, [hotel.tenantId, hotel.hotelId])

  const trimmed = name.trim()
  const valid = trimmed.length > 0 && trimmed.length <= 80
    && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)
  const changed = trimmed !== original.hotelName
  const ready = changed && valid && !busy && !conflict

  function reset(target: SimulationHotelView) {
    setOriginal(target)
    setName(target.hotelName)
    setConflict(false)
    setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || (!conflict && !ready)) return
    const operation = ++sequence.current
    pending.current = true
    setBusy(true)
    setError('')
    const context = { tenantId: hotel.tenantId, hotelId: hotel.hotelId }
    try {
      const updated = conflict
        ? await loadPmsSystem(context)
        : await renameHotel(context, trimmed, original.rowVersion)
      if (operation !== sequence.current) return
      if (updated.tenantId !== context.tenantId || updated.hotelId !== context.hotelId
        || updated.hotelCode !== hotel.hotelCode || (!conflict && updated.hotelName !== trimmed)) {
        throw new Error('返回的门店资料不一致，请重新核对。')
      }
      if (conflict) reset(updated)
      else {
        dialog.current?.close()
        onSaved(updated)
      }
    } catch (cause) {
      if (operation !== sequence.current) return
      if (cause instanceof Error && cause.message === 'HOTEL_NAME_VERSION_CONFLICT') setConflict(true)
      setError(businessErrorMessage(cause, '门店资料未能确认，请稍后重试。'))
    } finally {
      pending.current = false
      if (operation === sequence.current) setBusy(false)
    }
  }

  return <>
    <button className="quiet-button" type="button" onClick={() => {
      reset(hotel)
      dialog.current?.showModal()
    }}><Icon name="settings" />门店设置</button>
    <dialog className="store-settings-dialog" ref={dialog} aria-labelledby="store-settings-title"
      onCancel={event => { if (pending.current) event.preventDefault() }}>
      <form className="form-stack" onSubmit={submit}>
        <div>
          <p className="section-kicker">门店设置 · 门店编号 {hotel.hotelCode}</p>
          <h2 id="store-settings-title">基本信息</h2>
        </div>
        <label>门店名称
          <input autoFocus autoComplete="off" required maxLength={80} value={name}
            disabled={busy || conflict} aria-invalid={!valid} aria-describedby="store-name-help"
            onChange={event => { setName(event.target.value); setError('') }} />
          <small id="store-name-help">{valid
            ? '只修改后台和后续播报的显示名称。门店编号、平台绑定和历史数据保持不变。'
            : '请输入 1 至 80 个字符，不可只填空格或含不可见字符。'}</small>
        </label>
        {error ? <div className="inline-message error" role="alert">{error}</div> : null}
        <div className="store-settings-actions">
          <button className="text-link" type="button" disabled={busy || changed} onClick={() => {
            dialog.current?.close()
            onConfigureCollection()
          }}>采集配置<Icon name="chevron" /></button>
          <button className="quiet-button" type="button" disabled={busy} onClick={() => dialog.current?.close()}>取消</button>
          <button className="primary-button" type="submit" disabled={conflict ? busy : !ready}>
            {conflict ? busy ? '正在读取…' : '读取最新资料' : busy ? '正在保存…' : '保存名称'}
          </button>
        </div>
      </form>
    </dialog>
  </>
}
