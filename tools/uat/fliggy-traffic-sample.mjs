const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const PERIODS = ['TODAY', 'YESTERDAY', 'LAST_7_DAYS', 'LAST_30_DAYS']
const CONVERSIONS = ['BROWSE_CONVERSION', 'BOOKING_CONVERSION']
const TRAFFIC_METRICS = [
  'LIST_EXPOSURE',
  'DETAIL_EXPOSURE',
  'ONLINE_BOOKING_PEOPLE',
  ...CONVERSIONS,
]

const invalidSample = () => { throw new Error('FLIGGY_TRAFFIC_SAMPLE_INVALID') }

const hasExactFields = (value, fields) => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return false
  return Reflect.ownKeys(value).length === fields.length && fields.every(field =>
    Object.hasOwn(Object.getOwnPropertyDescriptor(value, field) ?? {}, 'value'))
}

const dateMillis = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) invalidSample()
  const milliseconds = Date.parse(value)
  if (!Number.isFinite(milliseconds) || new Date(milliseconds).toISOString().slice(0, 10) !== value) {
    invalidSample()
  }
  return milliseconds
}

const normalizedTimestamp = (value, dataDate, now) => {
  if (value === null) return null
  const timestamp = typeof value === 'string' &&
    /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?\+08:00$/u.exec(value)
  if (!timestamp || timestamp[1] !== dataDate) invalidSample()
  const [, date, hours, minutes, seconds = '00', millis = '000'] = timestamp
  const normalized = date + 'T' + hours + ':' + minutes + ':' + seconds + '.' + millis.padEnd(3, '0') + '+08:00'
  if (Date.parse(normalized) > now) invalidSample()
  return normalized
}

const validNonnegative = (value, max = Number.MAX_SAFE_INTEGER) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max

function validateMetrics(metrics, allowedCodes) {
  if (!Array.isArray(metrics) || metrics.length === 0 || metrics.length > allowedCodes.length) {
    invalidSample()
  }
  const byCode = new Map()
  for (const metric of metrics) {
    if (!hasExactFields(metric, ['code', 'own', 'peer'])) invalidSample()
    const { code, own, peer } = metric
    if (!allowedCodes.includes(code) || byCode.has(code)) invalidSample()
    if (CONVERSIONS.includes(code)) {
      if (!validNonnegative(own, 100) || !validNonnegative(peer, 100)) invalidSample()
    } else if (!Number.isSafeInteger(own) || own < 0 || !validNonnegative(peer)) {
      invalidSample()
    }
    byCode.set(code, { code, own, peer })
  }
  return allowedCodes.filter(code => byCode.has(code)).map(code => byCode.get(code))
}

/** Validate the manually captured business totals. No original responses or session data are stored. */
export function validateFliggyTrafficSample(raw, { expectedNativeHotelId = '5628079554', now = Date.now() } = {}) {
  if (!hasExactFields(raw, [
    'version', 'nativeHotelId', 'businessDate', 'overview', 'traffic', 'trend', 'interfaceUpdatedAt',
  ]) || raw.version !== 1 || typeof expectedNativeHotelId !== 'string' ||
    !/^[1-9]\d{0,15}$/u.test(expectedNativeHotelId) || raw.nativeHotelId !== expectedNativeHotelId) {
    invalidSample()
  }
  if (typeof now !== 'number' || !Number.isFinite(now)) invalidSample()
  const businessMillis = dateMillis(raw.businessDate)
  const todayMillis = Math.floor((now + SHANGHAI_OFFSET_MS) / DAY_MS) * DAY_MS
  if (businessMillis > todayMillis) invalidSample()
  if (!Array.isArray(raw.overview) || raw.overview.length > PERIODS.length ||
    !Array.isArray(raw.trend) || raw.trend.length > 31 ||
    (raw.overview.length === 0 && raw.traffic === null && raw.trend.length === 0)) {
    invalidSample()
  }

  const overviewByPeriod = new Map()
  for (const item of raw.overview) {
    if (!hasExactFields(item, ['period', 'dataDate', 'updatedAt', 'metrics']) ||
      !PERIODS.includes(item.period) || overviewByPeriod.has(item.period)) invalidSample()
    const latestDay = item.period === 'TODAY' ? businessMillis : businessMillis - DAY_MS
    if (dateMillis(item.dataDate) !== latestDay) invalidSample()
    overviewByPeriod.set(item.period, {
      period: item.period,
      dataDate: item.dataDate,
      updatedAt: normalizedTimestamp(item.updatedAt, item.dataDate, now),
      metrics: validateMetrics(item.metrics, CONVERSIONS),
    })
  }

  let traffic = null
  if (raw.traffic !== null) {
    if (!hasExactFields(raw.traffic, ['dataDate', 'metrics']) ||
      raw.traffic.dataDate !== raw.businessDate) invalidSample()
    traffic = { dataDate: raw.traffic.dataDate, metrics: validateMetrics(raw.traffic.metrics, TRAFFIC_METRICS) }
  }

  const trendByDate = new Map()
  for (const point of raw.trend) {
    if (!hasExactFields(point, ['date', 'previousDate', 'own', 'peer', 'previous'])) invalidSample()
    const { date, previousDate, own, peer, previous } = point
    const milliseconds = dateMillis(date)
    if (milliseconds > businessMillis || trendByDate.has(date) ||
      milliseconds - dateMillis(previousDate) !== 7 * DAY_MS ||
      !Number.isSafeInteger(own) || own < 0 || !validNonnegative(peer) ||
      !Number.isSafeInteger(previous) || previous < 0) invalidSample()
    trendByDate.set(date, { date, previousDate, own, peer, previous })
  }

  return {
    version: 1,
    nativeHotelId: raw.nativeHotelId,
    businessDate: raw.businessDate,
    overview: PERIODS.filter(period => overviewByPeriod.has(period)).map(period => overviewByPeriod.get(period)),
    traffic,
    trend: [...trendByDate.values()].sort((left, right) => left.date.localeCompare(right.date)),
    interfaceUpdatedAt: normalizedTimestamp(raw.interfaceUpdatedAt, raw.businessDate, now),
  }
}
