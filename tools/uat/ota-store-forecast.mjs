import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { cloudProfileId } from './ota-cloud-browser-policy.mjs'
import { storeOccupancy } from './ota-store-occupancy-model.mjs'
import { shanghaiDate } from './occupancy-review.mjs'

const start = '2026-12-15', end = '2027-01-11'
const nonnegative = n => Number.isFinite(n) && n >= 0 ? n : null
const numeric = n => Number.isFinite(n) ? n : null
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null
const delta = (a, b) => a == null || b == null ? null : Math.round((a - b) * 10000) / 10000
const readOnly = (directory, name, project) => {
  let id, cached
  return () => {
    if (!directory) return null
    const file = join(directory, name)
    try {
      const stat = statSync(file)
      if (!stat.isFile() || stat.size > 32 * 1024 ** 2) return null
      const version = [stat.ino, stat.mtimeMs, stat.size].join('/')
      if (version !== id) {
        cached = project(JSON.parse(readFileSync(file, 'utf8')))
        id = version
      }
      return cached
    } catch { return null }
  }
}

function byStore({points}) {
  const result = new Map()
  for (const point of points) {
    if (!Array.isArray(point) || point.length !== 9) continue
    const [tenantId, hotelId, businessDate, observedAt, sourceSystem, completeness, roomCount, roomNights, availableRooms] = point
    if (!result.has(hotelId)) result.set(hotelId, [])
    result.get(hotelId).push({tenantId, hotelId, businessDate, observedAt, sourceSystem, completeness,
      businessDateBasis: 'PMS_CONFIRMED', retained: true,
      overview:{stayDate: businessDate, roomCount, roomNights, availableRooms}})
  }
  return result
}

function trialIndex(input) {
  if (!['roster', 'rows', 'closes', 'scores'].every(k => Array.isArray(input[k]))) return null
  const records = new Map()
  for (const r of input.roster) {
    if (!r || typeof r.key !== 'string') continue
    // Trial reports are keyed by code/platform. Discard ambiguous matches.
    const matches = v => v?.code === r.code && v.platform === r.platform
    const selected = v => matches(v) && v.key === r.key
    const score = input.roster.filter(matches).length === 1 ? input.scores.find(matches) : null
    records.set(r.key, { ...r, rows: input.rows.filter(selected), closes: input.closes.filter(selected), score })
  }
  return records
}

function scoreView(s) {
  return {n: count(s?.n) ?? 0, captured: count(s?.captured) ?? 0, expected: count(s?.expected) ?? 0,
    score: numeric(s?.score), eveningScore: numeric(s?.eveningScore), hitPct: nonnegative(s?.hitPct),
    mae: nonnegative(s?.mae), orderScore: numeric(s?.orderScore)}
}

function channelFor(record, date, now, today, summary) {
  const {platform} = record
  const mt = platform === 'MEITUAN'
  const day = Date.parse(date + 'T00:00:00+08:00')
  const close = record.closes.findLast(c => c.date === date && Date.parse(c.verifiedAt) >= day + 86400000 &&
    Date.parse(c.verifiedAt) <= +now)
  const finalUv = count(close?.finalUv), finalOrders = count(mt ? close?.finalPaid : close?.finalOrders)
  const slots = new Map()
  for (const r of record.rows) {
    if (r.date !== date || count(r.hour) == null || r.hour < 11 || r.hour > 23 || count(r.uv) == null) continue
    const at = Date.parse(r.observedAt), slot = day + r.hour * 3600000
    if (!(slot <= at && at < slot + 23 * 60000 && at <= +now) || typeof r.observedAt !== 'string') continue
    const paid = mt ? count(r.paid) : null
    const actualUv = nonnegative(delta(finalUv, r.uv))
    const actualOrders = mt ? nonnegative(delta(finalOrders, paid)) : finalOrders
    const orders = nonnegative(mt ? r.orders : r.estimatedDailyOrders)
    const remainingUv = nonnegative(r.combined)
    slots.set(r.hour, {hour:r.hour, observedAt:new Date(at).toISOString(), uv:r.uv,
      exp:mt ? count(r.exp) : null, paid, peer:nonnegative(r.peer), rank:count(r.rank),
      price:nonnegative(r.price), peerPrice:nonnegative(r.peerPrice), remainingUv, orders,
      n:count(r.n) ?? 0, temp:numeric(r.temp), mm:nonnegative(r.mm), warmup:r.warmup === true,
      actualUv, actualOrders, uvBias:delta(remainingUv, actualUv), orderBias:delta(orders, actualOrders)})
  }
  const rows = [...slots.values()].sort((a,b) => a.hour - b.hour)
  const latest = rows.at(-1) ?? null
  const issue = !latest ? date < '2026-12-14' || date > end ? '所选日期在本轮试验范围外'
    : date === today && +now < day + 11 * 3600000 ? '11 点开始采样，12 点起逐小时预测。可查看昨日明细。'
    : '本营业日暂无有效的渠道采样'
    : date === today && +now - Date.parse(latest.observedAt) > 90 * 60000 ? '超过 90 分钟未更新，显示上次采样'
    : latest.hour < 12 ? '11 点为基线，12 点起逐小时预测'
    : latest.remainingUv == null ? '历史样本不足，暂未生成访客预测'
    : latest.orders == null ? '订单转化样本不足，暂未生成订单预测' : null
  return {platform, latest, rows:summary ? [] : rows, score:scoreView(record.score), finalUv, finalOrders, issue}
}

export function createStoreForecastService({directory, clock = () => new Date()}) {
  const pmsIndex = readOnly(directory, 'forecast-pms.json', byStore)
  const trial = readOnly(directory, 'forecast-channels.json', trialIndex)
  return {
    view(hotel, {date, snapshots = [], scopes = [], summary = false, now = clock()} = {}) {
      const today = shanghaiDate(now)
      date ??= today
      const {tenantId, hotelId, hotelCode, hotelName} = hotel
      const pms = storeOccupancy({hotel, date, now,
        snapshots:[...snapshots, ...(pmsIndex()?.get(hotelId) ?? [])]})
      if (summary) pms.hours = []
      const records = trial(), channels = []
      if (records) for (const platform of ['MEITUAN','CTRIP']) {
        const scope = scopes.find(s => s.tenantId === tenantId && s.hotelId === hotelId && s.platformCode === platform)
        if (!scope) continue
        const record = records.get(cloudProfileId(scope))
        if (record?.code === hotelCode && record.platform === platform) {
          channels.push(channelFor(record, date, now, today, summary))
        }
      }
      const status = !records ? 'UNAVAILABLE' : !channels.length ? 'NOT_ENROLLED'
        : today < start ? 'WARMUP' : today > end ? 'ENDED' : 'ACTIVE'
      const updatedAt = [pms.observedAt, ...channels.map(c => c.latest?.observedAt)]
        .filter(Boolean).sort((a,b) => Date.parse(b) - Date.parse(a))[0] ?? null
      return {tenantId, hotelId, hotelCode, hotelName, date, today, start, end, status, updatedAt, pms, channels}
    }
  }
}
