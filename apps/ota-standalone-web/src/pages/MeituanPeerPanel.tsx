import type { SimulationHotelView } from '../api/business'
import { PeerMonitor } from './operations/PeerMonitor'
import './operations/operations.css'
import './operations/peerMonitor.css'

export default function MeituanPeerPanel({hotel}: { hotel:SimulationHotelView }) {
  const today=new Date(Date.now()+8*3600_000).toISOString().slice(0,10)
  return <div className="joint-ops">
    <PeerMonitor context={hotel} storeName={hotel.hotelCode+' · '+hotel.hotelName}
      today={today} refresh={0} standalone />
  </div>
}
