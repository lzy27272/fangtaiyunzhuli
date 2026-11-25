import { authenticatedRequest, scopedPath, type HotelContext } from './business'

export const isHourlyForecastPilot = ({ hotelId, tenantId }: HotelContext) =>
  hotelId === '6a3cc0e8-7915-45dd-abe2-52aba7ae6ab9' && tenantId === '10000000-0000-4000-8000-000000000001'

export interface HourlyPmsSnapshot {
  sold: number
  capacity: number
  available: number | null
  observedAt: string
  occupancy?: number | null
}

export interface HourlyForecastNumbers {
  remainingBrowse: number | null
  remainingPaid: number | null
  remainingRooms: number | null
  expectedSold: number | null
  expectedOccupancy: number | null
  nextHourRooms?: number | null
  nextHourPaid?: number | null
  browseBasis?: string | null
  confidence?: string
  missing?: string[]
}

export interface HourlyForecastCheck {
  hour: number
  predictedRooms: number | null
  actualRooms: number | null
  errorRooms: number | null
  predictedPaid?: number | null
  actualPaid?: number | null
  errorPaid?: number | null
}

export interface HourlyForecastSlot {
  hour: number
  issuedAt?: string
  inputStatus: string
  current: { exposure: number; browse: number; paid: number; sourceAt: string } | null
  roomNights?: { sold: number; stayed: number; sourceAt: string } | null
  roomNightsIssue?: string | null
  roomNightInterval?: { sold: number; stayed: number; gapChange: number; fromAt: string; toAt: string } | null
  interval: {
    exposure: number | null
    browse: number | null
    paid: number | null
    exposureRate: number | null
    paidRate: number | null
    status: string
    fromAt?: string
    toAt?: string
  } | null
  pms: HourlyPmsSnapshot | null
  pmsPreviousBusinessDate?: string | null
  pmsRecoveredForStayDate?: boolean
  pmsBasisCorrected?: boolean
  weather: {
    asOf: string | null
    observedAt: string | null
    condition: string | null
    temperature: number | null
    remainingRain?: boolean | null
    remaining?: { at: string; rainMm?: number | null; rainProbability?: number | null }[]
    attributions?: string[]
  } | null
  forecast: HourlyForecastNumbers | null
  variants: Record<string, HourlyForecastNumbers | null>
  priceChangesInInterval?: unknown[]
  nextCheck?: HourlyForecastCheck | null
}

interface PriceChangeInput {
  roomType: string
  oldPrice: number
  newPrice: number
  effectiveAt: string
}

export interface HourlyForecastView {
  businessDate: string
  state: 'READY' | 'WARMING_UP' | 'DISABLED'
  slots: HourlyForecastSlot[]
  operatingCheck?: {
    hour: number
    cutoffAt: string
    funnel: { exposure: number; browse: number; paid: number; exposureRate: number | null; paidRate: number | null }
    reference: { date: string; exposure: number; browse: number; paid: number; exposureRate: number | null; paidRate: number | null } | null
    comparableDays: number
    roomsToFull: number | null
    sellableToFull: number | null
    remainingRoomGap: number | null
    paidOrdersNeeded: number | null
    requiredPaidRate: number | null
    lowSample: boolean
    browseProxy: boolean
  } | null
  priceChanges: (PriceChangeInput & { id: string; recordedAt: string })[]
  close: { midnight: HourlyPmsSnapshot | null; final: HourlyPmsSnapshot | null }
  closingCheck?: HourlyForecastCheck | null
  closingInterval?: HourlyForecastSlot['interval']
  closingRoomNightInterval?: HourlyForecastSlot['roomNightInterval']
  roomNightGapTotals?: (NonNullable<HourlyForecastSlot['roomNightInterval']> & { fromHour: number; toHour: number })[]
  roomActivity?: Partial<Record<number, number | null>> | null
  metrics: {
    pairedDays: number
    pairedSamples: number
    models: { key: string; maeRooms: number | null; maeOccupancy: number | null; biasRooms: number | null; biasOccupancy: number | null }[]
  } | null
  capabilities: { automaticCapture: boolean; weatherConfigured: boolean; wecomEnabled: boolean; roomCalibrationConfigured?: boolean }
}

export function loadHourlyForecast(context: HotelContext, date?: string, signal?: AbortSignal) {
  const query = date ? `?date=${encodeURIComponent(date)}` : ''
  return authenticatedRequest<HourlyForecastView>(scopedPath(context, '/ota-hourly-forecast') + query, { signal })
}

export function saveForecastPriceChange(context: HotelContext, input: PriceChangeInput, signal?: AbortSignal) {
  return authenticatedRequest<unknown>(scopedPath(context, '/ota-hourly-forecast'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'record-price', ...input }),
    signal,
  })
}
