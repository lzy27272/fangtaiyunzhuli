import { authenticatedRequest, scopedPath, type HotelContext } from './business'

export interface OccupancyPoint {
  hour: number
  observedAt: string | null
  sold: number | null
  capacity: number | null
  available: number | null
  currentPct: number | null
  predictedPct: number | null
  addRooms: number | null
  sampleDays: number
  reason: string | null
  actualPct: number | null
  biasPp: number | null
}
export type OccupancyForecast = Omit<OccupancyPoint, 'hour'> & { hours: OccupancyPoint[] }
export interface TrialScore {
  n: number
  expected: number
  captured: number
  score: number | null
  eveningScore: number | null
  hitPct: number | null
  mae: number | null
  orderScore: number | null
}
export interface TrialRow {
  hour: number
  observedAt: string
  uv: number
  exp: number | null
  paid: number | null
  peer: number | null
  rank: number | null
  price: number | null
  peerPrice: number | null
  remainingUv: number | null
  orders: number | null
  n: number
  temp: number | null
  mm: number | null
  warmup: boolean
  actualUv: number | null
  actualOrders: number | null
  uvBias: number | null
  orderBias: number | null
}
export interface TrialChannel {
  platform: 'MEITUAN' | 'CTRIP'
  latest: TrialRow | null
  rows: TrialRow[]
  score: TrialScore
  finalUv: number | null
  finalOrders: number | null
  issue: string | null
}
export interface StoreForecast {
  hotelId: string
  tenantId: string
  hotelCode: string
  hotelName: string
  date: string
  today: string
  start: string
  end: string
  updatedAt: string | null
  status: 'ACTIVE' | 'WARMUP' | 'NOT_ENROLLED' | 'UNAVAILABLE' | 'ENDED'
  pms: OccupancyForecast
  channels: TrialChannel[]
}
export function loadStoreForecast(context: HotelContext, date?: string, signal?: AbortSignal): Promise<StoreForecast> {
  const query = date ? '?' + new URLSearchParams({ date }).toString() : ''
  return authenticatedRequest(scopedPath(context, '/store-forecast') + query, { signal })
}
export function loadStoreForecasts(signal?: AbortSignal): Promise<{date: string; stores: StoreForecast[]}> {
  return authenticatedRequest('/ota/store-forecasts', { signal })
}
