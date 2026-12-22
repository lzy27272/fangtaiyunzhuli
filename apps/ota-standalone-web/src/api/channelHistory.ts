import { authenticatedRequest, scopedPath, type HotelContext } from './business'

export type HistoryPlatform = 'CTRIP' | 'MEITUAN'
export type HistoryPeriod = 'TODAY' | 'YESTERDAY'
type Field = 'value' | 'peer' | 'rank'
export interface ChannelSnapshot {
  collectedAt: string
  slotKey: string | null
  coverage: {
    success: number; expected: number
    fields: { id: string; field: Field; status: 'SUCCESS' | 'READ_FAILED' | 'DISABLED' | 'NOT_PROVIDED' }[]
  }
  metrics: {
    id: string; period: HistoryPeriod; businessDate: string; collectedAt: string; sourceUpdatedAt: string | null
    unit: 'PEOPLE' | 'ORDERS' | 'PERCENT'; value: number | null; peer: number | null; rank: number | null; rankTotal: number | null
    freshness: 'FRESH' | 'DELAYED' | 'STALE' | 'HISTORICAL' | 'INVALID' | 'COLLECTION_TIME_ONLY'
  }[]
}
export interface PeerValue {
  value: number | null
  range?: [number, number]
  delta: number | null
  deltaRange?: [number, number]
  growth: number | null
  reason?: string
}
export interface PeerRow {
  poiId: string
  name: string
  own: boolean
  exposure: PeerValue
  browse: PeerValue
  paid: PeerValue
  ranks: (number | null)[]
  totals: number[]
}
export interface PeerSnapshot {
  day: string
  series: 'regular' | 'joint'
  hour: number
  capturedAt: string
  sourceUpdatedAt?: string | null
  issue?: string
  rows: PeerRow[]
}
export interface ChannelHistory {
  platformCode: HistoryPlatform
  businessDate: string
  status: 'AVAILABLE' | 'WRITE_FAILED' | 'NOT_BOUND' | 'UNAVAILABLE'
  live: ChannelSnapshot[]
  daily: ChannelSnapshot[]
  peerMonitor?: { enabled: boolean; snapshots: PeerSnapshot[]; issue?: string }
}

export async function loadChannelHistory(context: HotelContext, platform: HistoryPlatform, date: string, signal: AbortSignal,
  { optionalChannel = false } = {}): Promise<ChannelHistory> {
  const path = scopedPath(context, '/ota-channel-history') + '?' + new URLSearchParams({ date })
  const rows = await authenticatedRequest<ChannelHistory[]>(path, { signal })
  // A store without this platform has no entry in the scoped history response.
  if (optionalChannel && !rows.some(row => row.platformCode === platform)) {
    return { platformCode: platform, businessDate: date, status: 'NOT_BOUND', live: [], daily: [] }
  }
  const matches = rows.filter(row => row.platformCode === platform && row.businessDate === date)
  if (matches.length !== 1 || !Array.isArray(matches[0].live) || !Array.isArray(matches[0].daily)) {
    throw new Error('当前门店的渠道记录暂不可用')
  }
  return matches[0]
}
