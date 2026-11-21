import type { PmsReadOnlyHealthView, SimulationHotelView } from '../api/business'
import type { Tone } from '../components/ConsoleUi'

export const isZhuzhePilotStore = (hotel: SimulationHotelView) =>
  hotel.tenantId === '10000000-0000-4000-8000-000000000001'
  && hotel.hotelId === '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8'
  && hotel.hotelCode === '016'
  && hotel.pmsSystemCode === 'OTHER'
  && /住哲|旅智云/u.test(hotel.pmsSystemName)

export function zhuzheReportStatus(health?: PmsReadOnlyHealthView): { tone: Tone; label: string } {
  switch (health?.state) {
    case 'READY': return { tone: 'ok', label: '住哲只读采集正常' }
    case 'STALE': return { tone: 'warning', label: '住哲实时数据已过期' }
    case 'FAILED': return { tone: 'error', label: '住哲实时采集异常' }
    case 'UNVERIFIED': return { tone: 'info', label: '住哲待首次采集' }
    default: return { tone: 'info', label: '住哲只读采集' }
  }
}
