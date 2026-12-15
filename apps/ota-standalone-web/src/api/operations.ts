import { authenticatedRequest } from './business'
import type { ChannelSnapshot } from './channelHistory'

type N = number | null
export type Platform = 'CTRIP' | 'MEITUAN' | 'PMS'
export type Ota = Exclude<Platform, 'PMS'>
export type Pms = Record<'revenue' | 'target' | 'gap' | 'completion' | 'rooms' | 'sold' | 'available'
  | 'adr' | 'occ' | 'revpar' | 'forecast' | 'remaining' | 'requiredAdr' | 'selloutAdr' | 'forecastGap'
  | 'forecastOcc' | 'forecastAdr' | 'forecastRevpar', N> & {
    businessDate: string; observedAt: string | null; basis: string; explanation: string; paired?:number
    roomNightNote?: string | null
  }
export type Traffic = ChannelSnapshot['metrics'][number] & {
  growth: N; peerGrowth: N; gap: N; peerGap: N; deterioration: N; positionDrop: N
  change: N; average7: N; index: N; reason: string
}
export type Channel = {
  platformCode: Ota; status: string; metrics: Traffic[]; daily: Traffic[]
  coverage: ChannelSnapshot['coverage']; observedAt: string | null
  quality?: {expected:number;attempted:number;onTime:number;validAuth:number;unknownAuth:number;invalidAuth:number
    success:number;retries:number;firstSlot:string|null;lastSlot:string|null}|null
}
export type Signal = {
  key: string; platform: Platform; kind: string; title: string; level: 'P1' | 'P2' | 'P3'
  evidence: string; action: string; stayDate?: string; roomType?: string
  observedAt: string; status: 'RISK' | 'OK' | 'UNKNOWN'; urgent?: boolean
}
export type Task = {
  id: string; hotelId: string; hotelCode: string; hotelName: string
  level: string; kind: string; platform: Platform; title: string; evidence: string; action: string
  stayDate?: string; roomType?: string
  status: 'PENDING' | 'IN_PROGRESS' | 'RECHECK' | 'OBSERVING' | 'WAITING_DATA' | 'EXCEPTION' | 'RECOVERED'
  ownerRole: string; createdAt: string; acceptedAt?: string; handledAt?: string; acceptDueAt: string
  handleDueAt: string; nextCheckAt?: string; recoveredAt?: string; extensionPending: boolean; overdue: boolean
  urgent?: boolean; extended?: boolean
  recoveryCount: number; events: { at: string; type: string; text: string }[]
}
type Product = { code: string; name: string; status: string; available: N }
type Room = {
  code: string; name: string; tags: string[]; available: N; capacity: N
  channels: { platformCode: Ota; status: string; available: N; products: Product[]; controlled?:boolean
    observedAt?:string|null; updatedAt?:string|null }[]
}
export type Rooms = {
  dates: { date: string; offset: number; intervalMinutes: number; available: N; sold: N; capacity: N; adr: N; rooms: Room[] }[]
  suggestions: { platformCode: Ota; productCode: string; productName: string; roomCode: string | null; score: number; confirmed: boolean }[]
  alerts: Signal[]; signals?:Signal[]; summary: string; observedAt: string | null
}
type RoomRule = { roomCode:string; platformCode:Ota; stayDate:string; quantity:number; reason:string; owner:string; expiresAt:string }
export type RoomConfig = {
  mappings: { roomCode: string; platformCode: Ota; productCode: string; mode: 'SHARED' | 'QUOTA' | 'MANUAL'; quota?: number }[]
  tags: { roomCode: string; labels: string[] }[]
  controls: RoomRule[]
  overbook?: RoomRule[]
  holidays: string[]
}
export type Threshold = 'traffic' | 'orders' | 'click' | 'conversion' | 'rank'
export type Config = {
  enabled: boolean; alerts: boolean; briefs: boolean; forecast: boolean; inventory: boolean
  quietStart: number; quietEnd: number; send23: boolean; region: string
  owners: Record<string, string | string[]>; roomConfig: RoomConfig; thresholds: Record<Threshold, number[]>
  targets: {date: string; revenue?: number; adr?: number; occ?: number; revpar?: number}[]
  competitors: {name: string; tier: 'direct' | 'similar' | 'circle'}[]
  prices: {roomType: string; min: number; max: number; normal: number}[]
  disabledMetrics: string[]; disabledPlatforms: string[]; circles: Record<Ota, string>; holidays: string[]
}
export type Store = {
  hotelId: string; hotelCode: string; hotelName: string; region: string
  config: Config; overrides: Partial<Config>; pms: Pms; channels: Channel[]
  signals: Signal[]; advice: string[]; rooms: Rooms; tasks: Task[]; brief: string; review: string[]
  scenarios: {label: string; nights: number; price: number; net: N}[]
  history: {at: string; action: string; summary: string}[]
  trend: {at: string; revenue: N; occ: N; forecast: N; forecastOcc: N}[]
  orders: {
    added: N; cancelled: N; net: N; basis: string
    channels: {name: string; added:N; cancelled:N; net: N; revenue: N; adr: N; createdOrders?: N; cancellationEvents?: N}[]
    events?: {
      summary: string; createdOrders: N; cancellationEvents: N; cancelledOrders: N
      details: {sequence:number; kind:'CREATED'|'CANCELLED'; occurredAt:string; timePrecision:'SECOND'|'MINUTE'; channel:string; roomNights:N}[]
    }
  }
}
export type Operations = {
  now: string; date: string; admin: boolean; deliveryEnabled: boolean; revision: number; stores: Store[]
  defaults: Config; regions: Record<string, Partial<Config>>
  group: {
    trend: (Store['trend'][number] & { covered?: number })[]
    summary: Pms; netGap: N; deficit: N; covered: number; focus: string[]
    rankings: {label: string; rows: {hotelId: string; value: number; unit: string}[]}[]
    briefs: Record<'morning' | 'noon' | 'evening' | 'weekly' | 'monthly', string>
  }
}
export type Entry =
  | { type:'promotion'; platform:Ota; campaign:string; restrictions:string; attributedOrders?:number; organicVisitors?:number }
  | { type: 'audit'; date: string; rooms: number; sold: number; revenue: number; confirmed: true }
  | { type: 'action'; summary: string; platform: Platform }
  | { type: 'price'; platform: Platform; stayDate: string; roomType: string; competitor: string
    price: number; ownPrice: number; conditions: string; comparable: boolean }
  | { type: 'cost'; platform: Platform; fee: number; subsidy: number; spend: number
    attributedRevenue: number; revenue: number; refund: number }
  | { type: 'scenario'; label: string; nights: number; price: number; fee: number }

export type Command = 'ACCEPT' | 'HANDLED' | 'RECHECK' | 'HELP' | 'EXTEND' | 'APPROVE' | 'REJECT' | 'EXCEPTION' | 'RESUME'
export type Operation =
  | { action: 'configure'; scope: 'group' | 'region' | 'store'; region?: string; hotelId?: string
    patch: { [K in keyof Config]?: Config[K] | null }; revision: number }
  | { action: 'task'; hotelId: string; taskId: string; command: Command; note?: string }
  | { action: 'record'; hotelId: string; entry: Entry }
export type Update = (command: Operation) => Promise<boolean>

const path = '/ota/operations'
export const loadOperations = (signal: AbortSignal) => authenticatedRequest<Operations>(path, { signal })
export const updateOperations = (command: Operation) => authenticatedRequest<Operations>(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json',
    'Idempotency-Key': globalThis.crypto?.randomUUID?.() ?? 'web-'+Date.now()+'-'+Math.random().toString(16).slice(2) },
  body: JSON.stringify(command),
})
