// Same-store PMS only. Platform orders may include future nights and may already
// be present in the PMS, so they never enter the inventory balance here.
const HOUR = 3_600_000
const DAY = 24 * HOUR
const WINDOW = 10 * 60_000
const MAX_AGE = 90 * 60_000
const HISTORY_DAYS = 28
const MIN_DAYS = 3
const PMS = new Set(['MEITUAN_BIEYANGHONG', 'LUOPAN_CLOUD', 'YILIAN_CLOUD'])
const localDate = ms => Number.isFinite(ms) ? new Date(ms + 8 * HOUR).toISOString().slice(0, 10) : null
const midnight = date => {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(date)) return NaN
  const at = Date.parse(date + 'T00:00:00+08:00')
  return localDate(at) === date ? at : NaN
}
const timestamp = s => typeof s === 'string' && /T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/u.test(s) ? Date.parse(s) : NaN
const round = n => Math.round(n * 100) / 100
const rate = (sold, capacity) => round(100 * sold / capacity)
const median = sorted => (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2

// Bieyanghong may return a "sale" field equal to available inventory. Its
// estimatedRoomNights includes fractions, whereas Luopan maps 已售房 to
// roomNights and reports its native percentage in percentage points.
function measures(row, source) {
  const capacity = row?.roomCount, sold = row?.roomNights
  if (!Number.isSafeInteger(capacity) || capacity <= 0 ||
      !Number.isFinite(sold) || sold < 0 || sold > capacity) return null
  const available = Number.isSafeInteger(row.availableRooms) && row.availableRooms >= 0 &&
    row.availableRooms <= capacity ? row.availableRooms : null
  const value = row.occupancyRate
  const native = Number.isFinite(value) ? value * (source === 'LUOPAN_CLOUD' ? 1 : 100) : null
  const nativePct = native !== null && native >= 0 && native <= 100 ? round(native) : null
  const currentPct = rate(sold, capacity)
  const note = value != null && nativePct == null ? 'PMS 原报表比例异常，按间夜与物理房量计算'
    : nativePct !== null && Math.abs(nativePct - currentPct) > 0.015
      ? `PMS 原报表为 ${nativePct}%，此处按间夜 ÷ 物理总房量计算` : null
  return { capacity, sold, available, currentPct, nativePct, note }
}

// Compatibility projection for the existing current occupancy card.
export function normalizedCurrent(snapshot, now = new Date()) {
  const ms = +now, at = timestamp(snapshot?.observedAt)
  if (!PMS.has(snapshot?.sourceSystem) || snapshot.forecastVerificationOnly ||
      snapshot.completeness === 'UNAVAILABLE' || !(at <= ms) || localDate(at) !== snapshot.businessDate ||
      snapshot.businessDate !== localDate(ms) || snapshot.overview?.stayDate !== snapshot.businessDate) return null
  const values = measures(snapshot.overview, snapshot.sourceSystem)
  if (!values) return null
  return { date: snapshot.businessDate, occupancyPercent: values.currentPct,
    observedAt: snapshot.observedAt, stale: ms - at > MAX_AGE }
}

function indexSnapshots(hotel, snapshots, day, now) {
  const days = new Map()
  const changed = hotel.pmsChangedAt ? timestamp(hotel.pmsChangedAt) : -Infinity
  for (const s of snapshots) {
    if (!s || s.tenantId !== hotel.tenantId || s.hotelId !== hotel.hotelId ||
        s.sourceSystem !== hotel.pmsSystemCode || s.forecastVerificationOnly ||
        s.businessDateBasis !== 'PMS_CONFIRMED' || !['COMPLETE', 'PARTIAL'].includes(s.completeness)) continue
    const start = midnight(s.businessDate), at = timestamp(s.observedAt)
    if (!(start >= day - HISTORY_DAYS * DAY && start <= day && at >= start &&
          at <= start + DAY + WINDOW && at >= changed && at <= now) ||
        s.overview?.stayDate !== s.businessDate) continue
    const data = measures(s.overview, s.sourceSystem)
    if (!data) continue
    if (!days.has(start)) days.set(start, new Map())
    const points = days.get(start)
    const prev = points.get(at)
    // A retained copy and its live original are a single observation. Do not
    // choose between conflicting measurements from the same source and time.
    if (prev && (prev.sold !== data.sold || prev.capacity !== data.capacity ||
        (prev.available != null && data.available != null && prev.available !== data.available))) {
      points.set(at, null)
    } else if (!points.has(at) || (prev?.retained && !s.retained)) {
      points.set(at, { ...data, observedAt: s.observedAt, at, retained: s.retained === true })
    }
  }
  return new Map([...days].map(([start, points]) => [start, [...points.values()]
    .filter(Boolean).sort((a, b) => a.at - b.at)]))
}

function nearest(points, cutoff) {
  let result = null, diff = WINDOW + 1
  for (const p of points) {
    const delta = Math.abs(p.at - cutoff)
    if (delta < diff) { result = p; diff = delta }
  }
  return result
}

function empty(reason, actualPct = null) {
  return { observedAt: null, sold: null, capacity: null, available: null, currentPct: null, nativePct: null,
    predictedPct: null, addRooms: null, sampleDays: 0, reason, actualPct, biasPp: null }
}

function estimate(point, hour, history, close, issue) {
  const { observedAt, sold, capacity, available, nativePct, currentPct, note } = point
  const actualPct = close?.capacity === capacity ? close.currentPct : null
  const result = { ...empty(issue, actualPct), observedAt, sold, capacity, available, currentPct, nativePct }
  const reasons = [issue, note]
  if (close && actualPct === null) reasons.push('收盘房量有变，暂不计算偏差')
  if (!issue) {
    const deltas = []
    let previousCapacity = null
    for (const { start, points, final } of history) {
      if (!final || final.at >= point.at) continue
      if (final.capacity !== capacity) { previousCapacity = final.capacity; continue }
      const before = nearest(points, start + hour * HOUR)
      if (before?.capacity === capacity && before.at < final.at) deltas.push(final.sold - before.sold)
    }
    result.sampleDays = deltas.length
    if (available === null) reasons.push('缺少有效的剩余可售房数')
    if (deltas.length < MIN_DAYS && previousCapacity != null) {
      reasons.push(`当前总房量 ${capacity} 间，已排除房量不同的历史记录（如 ${previousCapacity} 间）`)
    }
    if (deltas.length < MIN_DAYS) reasons.push(`近 ${HISTORY_DAYS} 天可比样本 ${deltas.length} 天，至少需要 ${MIN_DAYS} 天`)
    if (available !== null && deltas.length >= MIN_DAYS) {
      // Negative net pickup is possible when cancellations exceed sales.
      const delta = median(deltas.sort((a, b) => a - b))
      const add = Math.max(-sold, Math.min(delta, available, capacity - sold))
      result.addRooms = round(add)
      result.predictedPct = rate(sold + add, capacity)
      if (actualPct !== null) result.biasPp = round(result.predictedPct - actualPct)
    }
  }
  result.reason = reasons.filter(Boolean).join('。') || null
  return result
}

export function storeOccupancy({ hotel, snapshots, date, now = new Date() }) {
  const day = midnight(date), ms = +now
  const unavailable = reason => ({ ...empty(reason), hours: [] })
  if (!Number.isFinite(day) || !Number.isFinite(ms) || day > ms) return unavailable('尚未到该营业日')
  if (!hotel?.hotelId || !hotel.tenantId) return unavailable('缺少门店信息')
  if (hotel.collectionEnabled === false && localDate(ms) === date) return unavailable('本店已暂停采集')
  if (hotel.pmsSystemCode === 'OTHER') {
    // A PMS-native rate alone is useful for display, never as a synthetic room-night count.
    const last = (Array.isArray(snapshots) ? snapshots : []).filter(s => s?.tenantId === hotel.tenantId &&
      s.hotelId === hotel.hotelId && s.sourceSystem === 'OTHER' && !s.forecastVerificationOnly &&
      ['OTHER:金天鹅', 'OTHER:住哲云pms'].includes(s.vendorKey) &&
      s.businessDateBasis === 'PMS_CONFIRMED' && ['PARTIAL', 'COMPLETE'].includes(s.completeness) &&
      localDate(timestamp(s.observedAt)) === date && timestamp(s.observedAt) <= ms &&
      (!hotel.pmsChangedAt || timestamp(s.observedAt) >= timestamp(hotel.pmsChangedAt)))
      .sort((a,b) => timestamp(a.observedAt) - timestamp(b.observedAt)).at(-1)
    if (!last || !Number.isFinite(midnight(last.businessDate))) return unavailable('缺少可核验的 PMS 当日房量')
    if (last.businessDate !== date) return unavailable(`PMS 返回的营业日为 ${last.businessDate}，请核对营业日`)
    const value = last.overview?.occupancyRate
    if (!Number.isFinite(value) || value < 0 || value > 1) return unavailable('PMS 未返回有效出租率')
    return { ...unavailable('仅显示 PMS 原报表出租率，未核验历史间夜口径，暂停预测'),
      currentPct: round(value * 100), observedAt: last.observedAt }
  }
  if (!PMS.has(hotel.pmsSystemCode)) return unavailable('暂未核验该 PMS 的房量口径')
  const days = indexSnapshots(hotel, Array.isArray(snapshots) ? snapshots : [], day, ms)
  const points = days.get(day) ?? []
  const close = ms >= day + DAY ? nearest(points, day + DAY) : null
  const history = [...days].filter(([start]) => start < day)
    .map(([start, points]) => ({ start, points, final: nearest(points, start + DAY) }))
  const hours = Array.from({ length: 12 }, (_, i) => {
    const hour = i + 12, cutoff = day + hour * HOUR
    if (cutoff > ms) return { hour, ...empty('未到预测时间') }
    const point = nearest(points, cutoff)
    return { hour, ...(!point ? empty('缺少该时段 PMS 房量快照', close?.currentPct ?? null)
      : estimate(point, hour, history, close, null)) }
  })

  // Historical days retain their last issued forecast. The midnight reading
  // settles it and is never used as an input for that day's prediction.
  const latest = points.filter(p => p.at < day + DAY - WINDOW).at(-1)
  const last = hours.findLast(r => r.observedAt)
  if (ms >= day + DAY && last) return { ...last, hours }
  let summary
  if (!latest) summary = empty('缺少当日 PMS 房量快照', close?.currentPct ?? null)
  else if (ms < day + DAY && ms - latest.at > MAX_AGE) {
    summary = estimate(latest, null, history, close, 'PMS 房量超过 90 分钟未更新，暂停预测')
  } else if (ms < day + 12 * HOUR) summary = estimate(latest, null, history, close, '12 点开始预测')
  else if (last && (ms >= day + DAY || ms - timestamp(last.observedAt) <= MAX_AGE)) summary = last
  else summary = estimate(latest, null, history, close, '缺少与整点对齐的 PMS 房量快照')
  return { ...summary, hours }
}
