import { useEffect, useRef, useState, type FormEvent } from 'react'
import { deleteHotel, loadPmsSystem, type SimulationHotelView } from '../api/business'
import { businessErrorMessage } from '../ui/businessDisplay'

export function StoreDeletionButton({ hotel, canDelete, onDeleted }: {
  hotel: SimulationHotelView
  canDelete: boolean
  onDeleted: (hotel: SimulationHotelView) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const sequence = useRef(0)
  const submitting = useRef(false)
  const [current, setCurrent] = useState<SimulationHotelView | null>(null)
  const [code, setCode] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => () => { sequence.current += 1 }, [hotel.tenantId, hotel.hotelId, canDelete])

  async function refresh() {
    if (!canDelete || submitting.current) return
    const operation = ++sequence.current
    setCurrent(null); setCode(''); setConfirmed(false); setError(''); setLoading(true)
    try {
      const latest = await loadPmsSystem({ tenantId: hotel.tenantId, hotelId: hotel.hotelId })
      if (operation !== sequence.current) return
      if (latest.hotelId !== hotel.hotelId || latest.tenantId !== hotel.tenantId) throw new Error('HOTEL_SCOPE_MISMATCH')
      setCurrent(latest)
    } catch (cause) {
      if (operation === sequence.current) setError(businessErrorMessage(cause, '无法读取门店状态，请返回总览刷新后重试。'))
    } finally {
      if (operation === sequence.current) setLoading(false)
    }
  }

  function close() {
    if (submitting.current) return
    sequence.current += 1
    dialog.current?.close()
  }

  const ready = canDelete && current !== null && confirmed && code === current.hotelCode && !busy && !loading

  async function remove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || !current || submitting.current) return
    const operation = ++sequence.current
    submitting.current = true; setBusy(true); setError('')
    try {
      const receipt = await deleteHotel({ tenantId: current.tenantId, hotelId: current.hotelId }, {
        expectedRowVersion: current.rowVersion, confirmHotelCode: code,
      })
      if (operation !== sequence.current) return
      if (receipt.hotelId !== current.hotelId) throw new Error('HOTEL_SCOPE_MISMATCH')
      dialog.current?.close()
      onDeleted(current)
    } catch (cause) {
      if (operation !== sequence.current) return
      setCurrent(null); setConfirmed(false)
      setError(businessErrorMessage(cause, '未能确认删除结果，请返回门店总览刷新确认。'))
    } finally {
      submitting.current = false
      if (operation === sequence.current) setBusy(false)
    }
  }

  if (!canDelete) return null
  const target = current ?? hotel
  return <>
    <button className="quiet-button store-delete-trigger" type="button" onClick={() => {
      dialog.current?.showModal()
      void refresh()
    }}>删除门店</button>
    <dialog className="store-delete-dialog" ref={dialog} aria-labelledby="store-delete-title"
      aria-describedby="store-delete-description" onCancel={(event) => {
        if (submitting.current) event.preventDefault()
        else sequence.current += 1
      }}>
      <form className="form-stack" onSubmit={(event) => void remove(event)}>
        <h2 id="store-delete-title">删除门店</h2>
        <strong>{target.hotelCode} · {target.hotelName}</strong>
        <p id="store-delete-description">删除后将从门店总览移除，并停止后续采集和播报。历史经营数据及删除操作记录保留。</p>
        {loading ? <p role="status">正在核对门店状态…</p> : null}
        <label>输入门店编号 {target.hotelCode} 确认
          <input aria-label="确认删除的门店编号" autoComplete="off" inputMode={/^\d+$/.test(target.hotelCode) ? 'numeric' : 'text'} maxLength={16}
            value={code} required disabled={busy || loading || !current} onChange={(event) => setCode(event.target.value)} />
        </label>
        <label className="store-delete-confirm"><input type="checkbox" checked={confirmed}
          disabled={busy || loading || !current} onChange={(event) => setConfirmed(event.target.checked)} />
          确认删除 {target.hotelCode} · {target.hotelName}，并停止采集和播报
        </label>
        {error ? <p className="inline-message error" role="alert">{error}</p> : null}
        <div className="store-delete-actions">
          <button className="quiet-button" type="button" disabled={busy} onClick={close}>取消</button>
          <button className="quiet-button" type="button" disabled={busy || loading} onClick={() => void refresh()}>刷新门店状态</button>
          <button className="primary-button store-delete-submit" type="submit" disabled={!ready}>{busy ? '正在删除…' : '确认删除门店'}</button>
        </div>
      </form>
    </dialog>
  </>
}
