import type { HotelContext, MonitorView, PmsSystemCode } from '../api/business'

type PmsHotel = HotelContext & { pmsSystemCode: PmsSystemCode; pmsSystemName: string }

export const isGoldenSwanVendor = (hotel: Pick<PmsHotel, 'pmsSystemCode' | 'pmsSystemName'>) =>
  hotel.pmsSystemCode === 'OTHER' && hotel.pmsSystemName.trim() === '金天鹅'

export const hasGoldenSwanSnapshot = (hotel: PmsHotel, monitor: MonitorView | null) =>
  isGoldenSwanVendor(hotel)
  && monitor?.tenantId === hotel.tenantId
  && monitor.hotelId === hotel.hotelId
  && monitor.sourceSystem === 'OTHER'
  && monitor.vendorKey === 'OTHER:金天鹅'
  && monitor.simulationMode === false
  && Boolean(monitor.collectionRunId)
  && Number.isFinite(Date.parse(monitor.cutoffAt ?? ''))
