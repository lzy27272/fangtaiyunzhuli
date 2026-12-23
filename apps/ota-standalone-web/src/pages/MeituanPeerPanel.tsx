import type { SimulationHotelView } from '../api/business'
import { PeerMonitor } from './operations/PeerMonitor'
import './operations/operations.css'
import './operations/peerMonitor.css'

export default function MeituanPeerPanel({hotel,refresh,onCollectionHistory}: { hotel:SimulationHotelView; refresh:number; onCollectionHistory?:()=>void }) {
  const today=new Date(Date.now()+8*3600_000).toISOString().slice(0,10)
  return <div className="joint-ops">
    <PeerMonitor context={hotel} storeName={hotel.hotelCode+' · '+hotel.hotelName}
      today={today} refresh={refresh} standalone onCollectionHistory={onCollectionHistory} />
  </div>
}
