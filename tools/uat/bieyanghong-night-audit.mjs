// The same-day order reconciliation uses only the four reports from this run.
// It never changes the PMS revenue, rate, available inventory or order delta.
const count = n => Number.isSafeInteger(n) && n >= 0
const localTime = value => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}[ T](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value)

// Return only counts. In particular, do not put order IDs, times or customer
// attributes into the reconciliation or the operational brief.
export function sameDayRoomCounts(rows, date) {
  const counts = new Map(), seen = new Set()
  for (const r of rows) {
    if (!r || typeof r !== 'object') return null
    if (['取消','NoShow'].includes(r.orderStatus)) continue
    const start = r.estArriveTime, end = r.estDepatureTime
    if (typeof start !== 'string' || start.slice(0,10) !== date) continue
    if (!localTime(start) || !localTime(end) || end.slice(0,10) < date) return null
    if (end.slice(0,10) !== date) continue
    const id = typeof r.orderNo === 'string' ? r.orderNo.trim()
      : Number.isSafeInteger(r.orderNo) && r.orderNo > 0 ? String(r.orderNo) : null
    const name = typeof r.roomType === 'string' && r.roomType.trim()
    const rooms = typeof r.roomCount === 'string' && /^\d+$/.test(r.roomCount) ? Number(r.roomCount) : r.roomCount
    if (!id || seen.has(id) || !name || !count(rooms) || rooms === 0 ||
        end.slice(11) <= start.slice(11) || !['完成','预订中'].includes(r.orderStatus)) return null
    seen.add(id)
    counts.set(name, (counts.get(name) ?? 0) + rooms)
  }
  return counts
}

export function reconcileRoomNights({overview, physical, forecast, sameDay}) {
  if (!count(overview?.roomNights) || !count(overview.roomCount) ||
      !physical?.length || forecast?.length !== physical.length) return null
  const calendar = new Map(forecast.map(row=>[row.physicalRoomTypeCode,row]))
  const names = new Set(), differences = []
  let capacity = 0, nights = 0, occupied = 0, matched = sameDay instanceof Map
  for (const row of physical) {
    const other = calendar.get(row.physicalRoomTypeCode)
    if (!row.displayName || names.has(row.displayName) || !other || row.displayName !== other.displayName ||
        !count(row.physicalRoomCount) || other.physicalRoomCount !== row.physicalRoomCount ||
        !count(row.estimatedRoomNights) || !count(other.estimatedRoomNights)) return null
    calendar.delete(row.physicalRoomTypeCode)
    names.add(row.displayName)
    capacity += row.physicalRoomCount
    nights += row.estimatedRoomNights
    occupied += other.estimatedRoomNights
    const gap = row.estimatedRoomNights - other.estimatedRoomNights
    if (gap) differences.push({roomType:row.displayName, nights:row.estimatedRoomNights,
      occupied:other.estimatedRoomNights, gap})
    if (gap !== (sameDay?.get(row.displayName) ?? 0) ||
        other.forecastOverbookingCount !== 0 || other.forecastMaintainingCount !== 0) matched = false
  }
  if (capacity !== overview.roomCount || nights !== overview.roomNights || !differences.length) return null
  const gap = nights - occupied
  const sameDayMatched = matched && gap > 0 && [...sameDay.keys()].every(name=>names.has(name))
  return {nights, occupied, gap, differences, sameDayRooms:sameDayMatched ? gap : null}
}

export function roomNightNote(s) {
  const a = s?.roomNightReconciliation
  if (!a || s.sourceSystem !== 'MEITUAN_BIEYANGHONG' || s.completeness !== 'COMPLETE' ||
      a.nights !== s.overview?.roomNights || !count(a.nights) || !count(a.occupied) ||
      a.nights - a.occupied !== a.gap || !Array.isArray(a.differences) || !a.differences.length) return null
  const label = a.differences.length === 1 ? a.differences[0].roomType : a.differences.length+' 个房型'
  const reason = a.gap > 0 && a.sameDayRooms === a.gap
    ? label+'差额与当日到离的 '+a.gap+' 间次相符'
    : label+'差额待核对'
  return '经营预计 '+a.nights+' 间夜，日历占用 '+a.occupied+' 间。'+reason+'，可售以日历为准。'
}
