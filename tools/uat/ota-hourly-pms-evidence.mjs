const DAY = 86_400_000
const CHINA_OFFSET = 8 * 3_600_000
const chinaDate = timestamp => new Date(timestamp + CHINA_OFFSET).toISOString().slice(0, 10)

export function projectHourlyPmsByStayDate(snapshot, date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const target = Date.parse(`${date}T00:00:00+08:00`)
  const observedAt = snapshot?.observedAt
  if (typeof observedAt !== 'string' || !/T\d{2}:\d{2}.*(?:Z|[+-]\d{2}:\d{2})$/.test(observedAt)) return null
  const observed = Date.parse(observedAt)
  if (!Number.isFinite(target) || chinaDate(target) !== date || !Number.isFinite(observed)
    || observed < target || observed >= target + 2 * DAY) return null

  let row
  if (snapshot.businessDate === date) {
    row = snapshot.overview
  } else if (snapshot.businessDate === chinaDate(target - DAY) && observed < target + DAY) {
    // Before night audit rollover, the new calendar date is still in the PMS future report.
    const matches = Array.isArray(snapshot.futureDaily)
      ? snapshot.futureDaily.filter(item => item?.stayDate === date)
      : []
    if (matches.length === 1) row = matches[0]
  }
  if (row?.stayDate !== date) return null

  const { roomCount: capacity, roomNights: sold, availableRooms: available, occupancyRate } = row
  if (![capacity, sold, available].every(Number.isSafeInteger) || capacity <= 0 || sold < 0
    || sold > capacity || available > capacity || !Number.isFinite(occupancyRate)
    || occupancyRate < 0 || occupancyRate > 1 || Math.abs(occupancyRate - sold / capacity) > 0.0001) return null

  return { sold, capacity, available: Math.max(0, available), observedAt }
}
