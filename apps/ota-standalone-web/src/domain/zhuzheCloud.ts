import type { HotelContext, MonitorView, PmsSystemCode } from '../api/business'

type PmsHotel = HotelContext & { pmsSystemCode: PmsSystemCode; pmsSystemName: string }

export const isZhuzheCloudVendor = (hotel: Pick<PmsHotel, 'pmsSystemCode' | 'pmsSystemName'>) =>
  hotel.pmsSystemCode === 'OTHER'
  && hotel.pmsSystemName.normalize('NFKC').trim().toLowerCase() === '住哲云pms'

export const hasZhuzheCloudSnapshot = (hotel: PmsHotel, monitor: MonitorView | null) =>
  isZhuzheCloudVendor(hotel)
  && monitor?.tenantId === hotel.tenantId
  && monitor.hotelId === hotel.hotelId
  && monitor.sourceSystem === 'OTHER'
  && monitor.vendorKey === 'OTHER:住哲云pms'
  && monitor.simulationMode === false
  && Boolean(monitor.collectionRunId)
  && Number.isFinite(Date.parse(monitor.cutoffAt ?? ''))

