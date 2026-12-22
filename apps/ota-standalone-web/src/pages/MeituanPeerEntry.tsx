import type { OtaCloudBrowserView, SimulationHotelView } from '../api/business'
import { PlatformIcon } from '../components/ConsoleUi'

export function hasPeerMonitor(views?: readonly Pick<OtaCloudBrowserView, 'platformCode'|'peerMonitorEnabled'|'status'>[]) {
  return views?.some(view => view.platformCode === 'MEITUAN' && view.status !== 'UNAVAILABLE' && view.peerMonitorEnabled === true) ?? false
}

export function PeerEntryButton({hotel,onOpen,compact=false}: {
  hotel: SimulationHotelView
  onOpen: (hotel:SimulationHotelView, tab:'meituan-peers')=>void
  compact?: boolean
}) {
  return <button type="button" className={compact ? 'peer-entry peer-entry-small' : 'primary-button peer-entry'}
    aria-label={hotel.hotelCode+' · 美团竞对'} title={hotel.hotelCode+' · '+hotel.hotelName+' · 美团竞对分时监测'}
    onClick={()=>onOpen(hotel,'meituan-peers')}>
    <PlatformIcon name="MEITUAN" />{compact ? '美团竞对' : hotel.hotelCode+' · 美团竞对'}
  </button>
}
