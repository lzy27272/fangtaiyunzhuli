import { useState } from 'react'
import type { SimulationHotelView } from '../api/business'
import type { Tab } from '../domain/competition'
import { Icon, PlatformIcon } from '../components/ConsoleUi'
import MeituanPeerPanel from './MeituanPeerPanel'
import CompetitionPage from './CompetitionPage'
import './competition.css'

export type CompetitionChannel = 'meituan' | 'ctrip' | 'qunar' | 'daily'

type Props = {
  hotels: SimulationHotelView[]
  hotel?: SimulationHotelView | null
  initialChannel?: CompetitionChannel
  initialHotelCode?: string
  onHotelChange?: (hotel: SimulationHotelView) => void
  refreshKey?: number
  hideHotelPicker?: boolean
  onCollectionHistory?: (hotel: SimulationHotelView) => void
}

const scope = (hotel: SimulationHotelView) => JSON.stringify([hotel.tenantId, hotel.hotelId])

function initialScope(choices: SimulationHotelView[], code: string | undefined, daily: boolean) {
  // A store number is not a cross-tenant identifier. Never guess between two matches.
  const matches = choices.filter(h => h.hotelCode === (code || (daily ? '002' : '010')))
  if (matches.length === 1) return scope(matches[0])
  if (code || matches.length > 1) return ''
  if (daily && choices.length) return scope(choices.find(h => h.collectionEnabled) ?? choices[0])
  return choices.length === 1 ? scope(choices[0]) : ''
}

export default function CompetitionHub(props: Props) {
  return <CompetitionSelection key={props.initialChannel} {...props} />
}

function CompetitionSelection({
  hotels, hotel, initialChannel = 'meituan', initialHotelCode, onHotelChange,
  refreshKey, hideHotelPicker, onCollectionHistory,
}: Props) {
  const [daily, setDaily] = useState(initialChannel !== 'meituan')
  const [tab, setTab] = useState<Tab>(initialChannel === 'meituan' || initialChannel === 'daily' ? 'overall' : initialChannel)
  const [picked, setPicked] = useState<{ code?: string; scope: string }>()
  const [revision, refresh] = useState(0)
  const choices = hotels.filter(h => h.lifecycleStatus !== 'DELETED')
  const selected = hotel ? scope(hotel)
    : picked && picked.code === initialHotelCode ? picked.scope
    : initialScope(choices, initialHotelCode, initialChannel !== 'meituan')
  const current = choices.find(h => scope(h) === selected)
  const canChoose = (!hideHotelPicker || !current) && (!hotel || onHotelChange)
  const onPick = (value: string) => {
    const next = choices.find(h => scope(h) === value)
    if (!next) return
    setPicked({ code: initialHotelCode, scope: value })
    onHotelChange?.(next)
  }
  return <section className="competition-hub" aria-label="竞争圈分析">
    <div className="hub-bar">
      {canChoose && <label className="hub-store">
        <Icon name="hotel" size={18} />
        <select aria-label="竞争圈门店" value={current ? selected : ''} onChange={e => onPick(e.target.value)}>
          {!current && <option value="">选择门店</option>}
          {choices.map(h => <option key={scope(h)} value={scope(h)}>{h.hotelCode} · {h.hotelName}</option>)}
        </select>
      </label>}
      <div className="hub-switch" role="group" aria-label="竞争圈渠道">
        <button type="button" aria-pressed={!daily} onClick={() => setDaily(false)}>
          <PlatformIcon name="MEITUAN" size={20} />美团分时
        </button>
        <button type="button" aria-pressed={daily} onClick={() => setDaily(true)}>
          <PlatformIcon name="CTRIP" size={20} />携程与去哪儿日报
        </button>
      </div>
      {current && !daily && refreshKey == null && <button type="button" className="hub-refresh" aria-label="刷新美团竞对" title="刷新美团竞对"
        onClick={() => refresh(n => n + 1)}><Icon name="refresh" /></button>}
    </div>
    {!current
      ? <p role="status" className="hub-missing">{!choices.length ? '暂无已授权门店。'
        : hotel || picked || initialHotelCode ? '门店未获授权或编号不唯一，请重新选择。' : '请选择要查看竞争圈的门店。'}</p>
      : daily
        ? <CompetitionPage key={selected} hotel={current} refreshKey={refreshKey} tab={tab} onTabChange={setTab}/>
        : <MeituanPeerPanel key={selected} hotel={current} refresh={refreshKey ?? revision}
            onCollectionHistory={onCollectionHistory && (() => onCollectionHistory(current))}/>}
  </section>
}
