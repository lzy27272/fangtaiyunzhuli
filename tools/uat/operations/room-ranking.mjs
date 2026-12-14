import { asRows, count, nameOf, positive, signed } from './room-sources.mjs'
import { DAY, day, mean, unique } from './shared.mjs'

const safeCode = code => typeof code === 'string' && /^[A-Za-z0-9_.-]{1,96}$/.test(code)
export const roomRows = (rows, date = null) => {
  const result = new Map()
  const duplicate = new Set()
  for (const row of asRows(rows)) {
    if (date && row.stayDate !== date) continue
    const code = row.physicalRoomTypeCode
    const name = nameOf(row.displayName)
    if (!name || !safeCode(code)) continue
    if (result.has(code)) duplicate.add(code)
    const conversion = row.platformConversion
    result.set(code, { code, name, available: signed(row.primaryAvailableRooms),
      capacity: count(row.physicalRoomCount), sold: count(row.estimatedRoomNights),
      adr: positive(row.estimatedAdr), fee: Number.isFinite(row.estimatedRoomFee) ? row.estimatedRoomFee : null,
      conversion: Number.isFinite(conversion) && conversion >= 0 && conversion <= 100 ? conversion : null })
  }
  for (const code of duplicate) result.delete(code)
  return result
}

const norm = value => value.normalize('NFKC').toLowerCase().replace(/[\s·（）()【】\[\]「」_\-]+/gu, '')
const specs = value => ({
  bed: value.match(/双床|大床|单床|单人床|双人床|子母床|三床|榻榻米/)?.[0],
  guests: value.match(/(?:可住|入住|适住)?(\d+)(?:人入住|人|位)/)?.[1],
  area: value.match(/(\d{1,3})(?:[~至-]\d{1,3})?(?:㎡|m²|m2|平米|平方米)/i)?.[1],
})
function similarity(a, b) {
  const left = norm(a), right = norm(b)
  if (left === right) return 100
  const grams = s => new Set(Array.from(s.slice(1), (_, i) => s.slice(i, i + 2)))
  const l = grams(left), r = grams(right)
  const matches = [...l].filter(x => r.has(x)).length
  const terms = [[2 * matches / Math.max(l.size + r.size, 1), 50]]
  const x = specs(a), y = specs(b)
  for (const [key, weight] of [['bed', 25], ['area', 15], ['guests', 10]]) {
    if (x[key] && y[key]) {
      if (key === 'bed' && x[key] !== y[key]) return 0
      terms.push([Number(x[key] === y[key]), weight])
    }
  }
  return Math.round(terms.reduce((s, [value, weight]) => s + weight * value, 0)
    * 100 / terms.reduce((s, [, weight]) => s + weight, 0))
}

// A suggestion can never enable inventory decisions by itself, even at 100%.
export function roomSuggestions(rooms, sources, mappings) {
  const rows = []
  for (const [platformCode, source] of Object.entries(sources)) {
    const catalog = new Map()
    for (const value of Object.values(source.dates)) {
      for (const product of asRows(value.products)) {
        const previous = catalog.get(product.code)
        if (!previous || product.observedAt > previous.observedAt) catalog.set(product.code, product)
      }
    }
    for (const [productCode, product] of catalog) {
      const selected = mappings.find(m => m.platformCode === platformCode && m.productCode === productCode)
      const choices = [...rooms.values()].map(room => ({ code: room.code, score: similarity(room.name, product.name) }))
        .sort((a,b) => b.score - a.score)
      const confirmed = Boolean(selected && rooms.has(selected.roomCode))
      const candidate = choices[0]?.score >= 30 && choices[0].score !== choices[1]?.score ? choices[0].code : null
      rows.push({ platformCode, productCode, productName: product.name,
        score: confirmed ? choices.find(c => c.code === selected.roomCode).score : choices[0]?.score ?? 0,
        roomCode: confirmed ? selected.roomCode : candidate, confirmed })
    }
  }
  return rows
}

export const roomWeights = { occupancy: 25, pace: 20, net: 20, revpar: 15, conversion: 10, early: 10 }
const sample = (rows, pick, min) => {
  const xs = rows.map(pick).filter(Number.isFinite)
  return xs.length < min ? null : mean(xs)
}
const per = (value, denominator) => Number.isFinite(value) && denominator > 0 ? value / denominator : null

// The raw PMS store rolls over after 50 collections. Retain only the last
// complete room numbers and the following day's booking baseline per day.
// No raw orders, labels, credentials, or guest fields enter this history.
export function captureRoomHistory(state, snapshots, now) {
  const first = day(now-31*DAY)
  const days = new Map(asRows(state.roomHistory).filter(item => item.date >= first && item.date <= day(now))
    .map(item => [item.date,item]))
  for (const snapshot of snapshots) {
    const date = snapshot.businessDate
    if (date < first || snapshot.completeness !== 'COMPLETE'
      || Date.parse(days.get(date)?.observedAt) >= Date.parse(snapshot.observedAt)) continue
    const current = [...roomRows(snapshot.physicalInventory).values()]
    if (!current.length) continue
    const next = [...roomRows(snapshot.roomInventoryByDate,day(Date.parse(date)+DAY)).values()]
    days.set(date,{ date,observedAt:snapshot.observedAt,
      current:current.map(({code,capacity,sold,fee,adr,conversion}) => ({code,capacity,sold,fee,adr,conversion})),
      next:next.map(({code,capacity,available,sold}) => ({code,capacity,available,sold})) })
  }
  state.roomHistory = [...days.values()].sort((a,b) => b.date.localeCompare(a.date)).slice(0,32)
  return state.roomHistory
}

// Compare final same-day sales against the prior day's snapshot for that
// stay date. Divide pickup by inventory available at the start of the period.
export function rankRooms(days, rooms, now, config, existing) {
  const byCode = rows => new Map(rows.map(row => [row.code,row]))
  const history = new Map(days.map(row => [row.date,{current:byCode(row.current),next:byCode(row.next)}]))
  const rankings = [...rooms.values()].map(({ code }) => {
    const stats = Array.from({ length: 30 }, (_, index) => {
      const end = history.get(day(now - (index+1)*DAY))?.current.get(code)
      const start = history.get(day(now - (index+2)*DAY))?.next.get(code)
      const pickup = Number.isFinite(end?.sold) && Number.isFinite(start?.sold) ? end.sold - start.sold : null
      return { occupancy: per(end?.sold, end?.capacity), pace: per(pickup, start?.available), net: pickup,
        revpar: per(end?.fee, end?.capacity), adr: end?.adr, conversion: end?.conversion,
        early: Number.isFinite(start?.available) ? Number(start.available === 0 && start.sold > 0 && start.sold >= start.capacity && start.capacity > 0) : null }
    })
    const measures = {
      occupancy: sample(stats, x => x.occupancy, 15), pace: sample(stats.slice(0,14), x => x.pace, 7),
      net: sample(stats.slice(0,7), x => x.net, 4), revpar: sample(stats, x => x.revpar, 15),
      conversion: sample(stats, x => x.conversion, 15), early: sample(stats, x => x.early, 15),
    }
    return { code, measures, adr: sample(stats, x => x.adr, 15) }
  })
  const out = new Map()
  for (const row of rankings) {
    let used = 0, points = 0
    const percentile = {}
    for (const [key, weight] of Object.entries(roomWeights)) {
      const value = row.measures[key]
      const peers = rankings.map(r => r.measures[key]).filter(Number.isFinite)
      if (value == null || peers.length < 2 || Math.max(...peers) === Math.min(...peers)) continue
      const rank = (peers.filter(x => x < value).length + (peers.filter(x => x === value).length-1)/2) / (peers.length-1)
      points += rank * weight
      used += weight
      percentile[key] = rank
    }
    const score = used >= 60 ? Math.round(points / used * 100) : null
    const rates = rankings.map(r => r.adr).filter(Number.isFinite)
    const labels = []
    if (score !== null) {
      if (score >= 75) labels.push('热销')
      if (score <= 25 && percentile.occupancy <= .25) labels.push('滞销')
      if (percentile.revpar >= .75 && row.measures.revpar > 0) labels.push('高收益')
      if (percentile.occupancy >= .5 && row.measures.occupancy >= .5) labels.push('主力')
      if (percentile.pace >= .75 && percentile.occupancy < .5) labels.push('潜力')
      if (rates.length > 1 && row.adr === Math.min(...rates) && row.adr < mean(rates) && percentile.occupancy >= .5) labels.push('引流')
    }
    if (asRows(existing?.roomTypeCodes).includes(row.code)) labels.push('热销')
    const manual = config.tags.find(item => item.roomCode === row.code)
    out.set(row.code, { score, tags: unique([...labels, ...asRows(manual?.labels)]) })
  }
  return out
}
