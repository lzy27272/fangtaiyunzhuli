import { shanghaiScheduleParts } from './report-schedule.mjs'
import { assertZhuzhe016Pilot } from './zhuzhe-cloud-shadow-collector.mjs'

const FORECAST_DAYS = 15
const MAX_MESSAGE_BYTES = 1900
const DAY_MS = 24 * 60 * 60_000
const CHANGE_COLUMNS = [
  { baseline: 'hourlyBaselineAt', metric: 'hourlyNetRoomNights', label: '上时' },
  { baseline: 'cumulativeBaselineAt', metric: 'cumulativeNetRoomNights', label: '累起' },
  { baseline: 'previousDayEndAt', metric: 'previousDayNetRoomNights', label: '昨末' },
]

const validRoomCount = value => Number.isSafeInteger(value) && value >= 0 && value <= 100_000
const headerText = value => typeof value === 'string'
  ? value.replace(/[\s\u0000-\u001f\u007f-\u009f|｜]+/gu, ' ').trim()
  : ''

const beijingTime = date => {
  const { hourKey, minute } = shanghaiScheduleParts(date)
  return `${hourKey.replace('T', ' ')}:${String(minute).padStart(2, '0')}`
}

const verifiedBaselineTime = (value, observed) => {
  if (typeof value !== 'string') return null
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value && date < observed
    ? beijingTime(date) : null
}

const displayNetChange = (value, baselineTime) => baselineTime
  && Number.isSafeInteger(value) && Math.abs(value) <= 100_000
  ? `${value > 0 ? '+' : ''}${value}` : '—'

const displayAdr = row => row.bookedRooms > 0 && typeof row.adr === 'string'
  && /^(?:0|[1-9]\d{0,8})(?:\.\d{1,4})?$/u.test(row.adr)
  ? `¥${row.adr}` : '—'

export const createZhuzhe016FutureWeComPayloads = ({ hotel, snapshot, messagePrefix }) => {
  assertZhuzhe016Pilot(hotel, snapshot?.vendorHotelCode)
  const { businessDate, observedAt, futureRoomstate } = snapshot ?? {}
  const name = headerText(hotel.hotelName).slice(0, 40)
  const start = Date.parse(`${businessDate}T00:00:00Z`)
  const observed = new Date(observedAt)
  const rawPhysicalRooms = futureRoomstate?.physicalRooms
  const physicalRooms = validRoomCount(rawPhysicalRooms) && rawPhysicalRooms > 0 ? rawPhysicalRooms : null
  const rows = futureRoomstate?.rows
  if (!name || snapshot?.tenantId !== hotel.tenantId
    || snapshot?.hotelId !== hotel.hotelId || snapshot?.hotelCode !== hotel.hotelCode
    || !Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== businessDate
    || !Number.isFinite(observed.getTime()) || observed.toISOString() !== observedAt
    || !Array.isArray(rows) || rows.length !== FORECAST_DAYS) {
    throw new Error('WECOM_ZHUZHE_FUTURE_SNAPSHOT_INVALID')
  }

  const baselineTimes = CHANGE_COLUMNS.map(({ baseline }) =>
    verifiedBaselineTime(futureRoomstate.baselines?.[baseline], observed))
  const days = Array.from(rows, (row, index) => {
    const date = new Date(start + index * DAY_MS).toISOString().slice(0, 10)
    if (row?.stayDate !== date || !validRoomCount(row.bookedRooms) || !validRoomCount(row.sellableRooms)) {
      throw new Error('WECOM_ZHUZHE_FUTURE_SNAPSHOT_INVALID')
    }
    const bookingRate = physicalRooms ? `${(row.bookedRooms / physicalRooms * 100).toFixed(1)}%` : '—'
    const changes = CHANGE_COLUMNS.map(({ metric }, column) => displayNetChange(row[metric], baselineTimes[column]))
    return [date.slice(5), `${row.bookedRooms}/${row.sellableRooms}`, bookingRate, displayAdr(row), ...changes].join('｜')
  })
  const prefix = headerText(messagePrefix).slice(0, 7)
  const baselineLine = CHANGE_COLUMNS.map(({ label }, index) => `${label} ${baselineTimes[index] ?? '待建立'}`).join('｜')
  const content = [
    `${name}｜远期房态｜住哲${prefix ? `·${prefix}` : ''}`,
    `⏰采集 ${beijingTime(observed)}（北京时间）${physicalRooms === null ? '' : `｜实体 ${physicalRooms} 间`}`,
    baselineLine,
    '📊当日+未来14天',
    '日期｜预订/可售｜预订率｜ADR｜时｜累｜昨',
    ...days,
    'ADR 为预计平均房价。预订率按预订间数除以实体房间数计算。时/累/昨为同一入住日的预订间数净变化。— 表示缺少核验值或基线。',
  ].join('\n')
  if (Buffer.byteLength(content, 'utf8') > MAX_MESSAGE_BYTES) {
    throw new Error('WECOM_ZHUZHE_FUTURE_MESSAGE_TOO_LARGE')
  }
  return [{ msgtype: 'text', text: { content, mentioned_list: [] } }]
}
