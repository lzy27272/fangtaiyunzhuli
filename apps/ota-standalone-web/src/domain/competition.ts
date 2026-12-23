export const overviewKeys = ['amount', 'quantity', 'adr', 'bookOrderNum'] as const
export const ctripKeys = ['totalDetailNum', 'convertionRate', 'commentScore'] as const
export const qunarKeys = ['qunarDetailVisitors', 'qunarDetailCR', 'qunarCommentScore'] as const
export const tabs = {
  overall: { title: '综合经营', keys: overviewKeys },
  ctrip: { title: '携程', keys: ctripKeys },
  qunar: { title: '去哪儿', keys: qunarKeys },
  dual: { title: '双渠道对比', keys: [
    'totalDetailNum', 'convertionRate', 'ctripEstimatedOrders', 'commentScore',
    'qunarDetailVisitors', 'qunarDetailCR', 'qunarEstimatedOrders', 'qunarCommentScore',
  ] },
} as const
export type Tab = keyof typeof tabs
const keys = [...overviewKeys, ...tabs.dual.keys] as const
export type Metric = typeof keys[number]
const calculated = ['adr', 'ctripEstimatedOrders', 'qunarEstimatedOrders'] as const
type SourceMetric = Exclude<Metric, typeof calculated[number]>
export type CompetitionRecord = { hotelId: number; hotelName: string }
  & Record<SourceMetric | `${SourceMetric}Rank`, number | null>
export type Report = {
  businessDate: string; hotelId: string | null; collectedAt: string | null
  historical?: boolean
  status: 'SUCCESS' | 'PENDING' | 'NOT_READY' | 'NEEDS_LOGIN' | 'UNBOUND' | 'FAILED' | 'NOT_CONFIGURED' | 'DISABLED'
  rows: CompetitionRecord[]
}
export const titles: Record<Metric, string> = {
  amount: '离店销售额', quantity: '离店间夜', adr: '成交均价', bookOrderNum: '预订订单',
  ctripEstimatedOrders: '详情订单（估）', qunarEstimatedOrders: '详情订单（估）',
  totalDetailNum: '详情访客', convertionRate: '详情转化率', commentScore: '点评评分',
  qunarDetailVisitors: '详情访客', qunarDetailCR: '详情转化率', qunarCommentScore: '点评评分',
}
export const units: Partial<Record<Metric, string>> = { amount: '元', adr: '元', bookOrderNum: '单' }
export const channel = (key: Metric) => key.startsWith('qunar') ? '去哪儿'
  : key === 'ctripEstimatedOrders' || ctripKeys.some(k => k === key) ? '携程' : ''
export const isEstimatedOrder = (key: Metric) => key === 'ctripEstimatedOrders' || key === 'qunarEstimatedOrders'
export const isScore = (key: Metric) => key === 'commentScore' || key === 'qunarCommentScore'
export const isRate = (key: Metric) => key === 'convertionRate' || key === 'qunarDetailCR'

// Use the scheduled business day regardless of the operator's local time zone.
export function reportDates(now = Date.now()) {
  const beijing = new Date(now + 8 * 3600_000)
  const previous = (n: number) => new Date(beijing.getTime() - n * 86400_000).toISOString().slice(0, 10)
  return { latest: previous(beijing.getUTCHours() < 8 ? 2 : 1), yesterday: previous(1) }
}

type Metrics = Record<Metric, number | null>
export type HotelRow = {
  id: string; name: string; kind: 'own' | 'average' | 'peer'
  values: Metrics; ranks: Metrics
}

function metrics(fn: (key: Metric) => number | null): Metrics {
  return Object.fromEntries(keys.map(k => [k, fn(k)])) as Metrics
}
function mean(values: number[]) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
}
const numeric = (value: number | null): value is number => typeof value === 'number' && Number.isFinite(value)

// Only display an estimate if exactly one whole count produces the reported
// two-decimal percentage. The provider's combined orders have a different scope.
function estimateDetailOrders(visitors: number | null, rate: number | null) {
  if (!numeric(visitors) || !Number.isSafeInteger(visitors) || visitors <= 0 ||
      !numeric(rate) || rate < 0 || rate > 100) return null
  const basisPoints = Math.round(rate * 100)
  if (Math.abs(rate * 100 - basisPoints) > 1e-8) return null
  const count = Math.round(visitors * basisPoints / 10000)
  const matches = (n: number) => n >= 0 && n <= visitors && Math.round(n * 10000 / visitors) === basisPoints
  return matches(count) && !matches(count - 1) && !matches(count + 1) ? count : null
}

function rankCalculated(hotels: HotelRow[], key: typeof calculated[number]) {
  const values = hotels.map(row => row.values[key]).filter(numeric).sort((a, b) => b - a)
  const ranks = new Map<number, number>()
  values.forEach((v, i) => { if (!ranks.has(v)) ranks.set(v, i + 1) })
  for (const row of hotels) {
    const value = row.values[key]
    if (value != null) row.ranks[key] = ranks.get(value) ?? null
  }
  return values.length
}

export function buildCompetition(report: Report, storeName: string) {
  const { rows, hotelId } = report
  if (report.status !== 'SUCCESS' || !hotelId || !Array.isArray(rows) || rows.length < 2 ||
    new Set(rows.map(r => r.hotelId)).size !== rows.length) return null
  const size = rows.length
  // The feed can send a column of zeroes and tied rank 1 when Qunar has no traffic feed.
  const qunarPending = !rows.some(r => numeric(r.qunarDetailVisitors) && r.qunarDetailVisitors > 0)
  const hotels: HotelRow[] = rows.map(r => {
    const own = String(r.hotelId) === hotelId
    const values = metrics(k => {
      if (k === 'adr') return numeric(r.amount) && numeric(r.quantity) && r.quantity > 0 ? r.amount / r.quantity : null
      if (k === 'ctripEstimatedOrders') return estimateDetailOrders(r.totalDetailNum, r.convertionRate)
      if (k === 'qunarEstimatedOrders') return qunarPending ? null : estimateDetailOrders(r.qunarDetailVisitors, r.qunarDetailCR)
      if (qunarPending && (k === 'qunarDetailVisitors' || k === 'qunarDetailCR')) return null
      return numeric(r[k]) ? r[k] : null
    })
    const ranks = metrics(k => {
      if (values[k] == null || k === 'adr' || isEstimatedOrder(k)) return null
      const rank = r[`${k}Rank`]
      return numeric(rank) && Number.isInteger(rank) && rank > 0 && rank <= size ? rank : null
    })
    return { id: String(r.hotelId), name: own ? storeName : r.hotelName, kind: own ? 'own' : 'peer', values, ranks }
  })
  const own = hotels.find(r => r.kind === 'own')
  if (!own) return null
  const peers = hotels.filter(r => r.kind === 'peer')
  const priceCount = rankCalculated(hotels, 'adr')
  rankCalculated(hotels, 'ctripEstimatedOrders')
  rankCalculated(hotels, 'qunarEstimatedOrders')
  const priced = peers.filter(r => r.values.adr != null)
  const nights = priced.reduce((sum, r) => sum + r.values.quantity!, 0)
  const average: HotelRow = {
    id: 'average', name: '同行平均', kind: 'average', ranks: metrics(() => null),
    values: metrics(k => k === 'adr'
      ? nights ? priced.reduce((sum, r) => sum + r.values.amount!, 0) / nights : null
      : mean(peers.map(r => r.values[k]).filter(numeric))),
  }
  return { own, average, peers, size, priceCount, qunarPending }
}
export type Comparison = NonNullable<ReturnType<typeof buildCompetition>>

export function gap({ own, average }: Comparison, key: Metric) {
  const self = own.values[key], other = average.values[key]
  if (self == null || other == null) return null
  if (isScore(key) || isRate(key)) return self - other
  return other === 0 ? null : (self / other - 1) * 100
}

export function format(row: HotelRow, key: Metric) {
  const n = row.values[key]
  const digits = row.kind === 'average' || units[key] === '元' || isRate(key) ? 2 : isScore(key) ? 1 : 0
  return n == null ? '—' : n.toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + (isRate(key) ? '%' : '')
}

export function sortedPeers(peers: HotelRow[], search: string, key: Metric, descending: boolean) {
  const q = search.trim().toLowerCase()
  return peers.filter(r => r.name.toLowerCase().includes(q) || r.id.includes(q)).sort((a, b) => {
    const av = a.values[key], bv = b.values[key], ar = a.ranks[key], br = b.ranks[key]
    if (av == null || bv == null) return Number(av == null) - Number(bv == null)
    const delta = ar != null && br != null ? ar - br : bv - av
    return (descending ? delta : -delta) || a.id.localeCompare(b.id)
  })
}

function spreadsheetSafe(value: string) {
  const clean = value.replace(/[\r\n\t]/g, ' ')
  return /^[\s\u200B]*[=+@\-＝＋＠－]/u.test(clean) ? "'" + clean : clean
}

// One hotel per row. Never include the mean as an additional competitor.
export function exportTable(date: string, tab: Tab, rows: HotelRow[]) {
  const fields = tabs[tab].keys
  const table = [
    ['营业日', '酒店编号', '酒店名称', '类型', ...fields.flatMap(k => {
      const name = channel(k) + titles[k]
      return [name + (units[k] ? '（' + units[k] + '）' : ''), name + '排名']
    })],
    ...rows.map(row => [date, row.id, spreadsheetSafe(row.name), row.kind === 'own' ? '本店' : '同行',
      ...fields.flatMap(k => [format(row, k).replace(/,/g, ''), String(row.ranks[k] ?? '—')])]),
  ]
  return {
    tsv: table.map(r => r.join('\t')).join('\r\n'),
    csv: '\ufeff' + table.map(r => r.map(v => '"' + v.replace(/"/g, '""') + '"').join(',')).join('\r\n'),
  }
}
