const FLIGGY_ORIGIN = 'https://hotel.fliggy.com'
const TRAFFIC_PATH = '/ebooking/operation/board/queryTrafficInfo.do'
const LATEST_TIME_PATH = '/ebooking/operation/data/queryDataLatestTime.do'
const DATE_PERIODS = ['TODAY', 'YESTERDAY', 'LAST_7_DAYS', 'LAST_30_DAYS']
const MAX_METRIC_ROWS = 50

const COUNTS = [
  { index: 1, label: '列表页曝光人数', code: 'LIST_EXPOSURE' },
  { index: 2, label: '详情页曝光人数', code: 'DETAIL_EXPOSURE' },
  { index: 3, label: '线上预订人数', code: 'ONLINE_BOOKING_PEOPLE' },
]
const CONVERSIONS = [
  { label: '浏览转化率', code: 'BROWSE_CONVERSION' },
  { label: '预订转化率', code: 'BOOKING_CONVERSION' },
]

const hotelId = value => typeof value === 'string' && /^[1-9]\d{0,15}$/u.test(value)
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const rows = value => Array.isArray(value) && value.length <= MAX_METRIC_ROWS
const shapeError = () => { throw new Error('FLIGGY_DATA_SHAPE_UNVERIFIED') }

function operatingScope(requestUrl, method, httpStatus, expectedNativeHotelId) {
  if (!hotelId(expectedNativeHotelId)) throw new Error('FLIGGY_DATA_SCOPE_INVALID')
  if (method !== 'GET' || httpStatus !== 200 || typeof requestUrl !== 'string'
    || requestUrl.length > 1024 || /[\s#]/u.test(requestUrl)) {
    throw new Error('FLIGGY_DATA_RESPONSE_UNVERIFIED')
  }
  const queryAt = requestUrl.indexOf('?')
  const endpoint = queryAt > 0 ? requestUrl.slice(0, queryAt) : null
  let kind
  if (endpoint === FLIGGY_ORIGIN + TRAFFIC_PATH) kind = 'TRAFFIC'
  else if (endpoint === FLIGGY_ORIGIN + LATEST_TIME_PATH) kind = 'LATEST_TIME'
  else throw new Error('FLIGGY_DATA_RESPONSE_UNVERIFIED')

  const parameters = new URL(requestUrl).searchParams
  const allowed = new Set(['hid', 'dateSelectorType', '_input_charset'])
  if (kind === 'LATEST_TIME') allowed.add('dataType')
  const periodToken = parameters.get('dateSelectorType')
  if ([...parameters.keys()].some(key => !allowed.has(key) || parameters.getAll(key).length !== 1)
    || !hotelId(parameters.get('hid')) || !/^[0-3]$/u.test(periodToken ?? '')
    || (parameters.has('_input_charset') && parameters.get('_input_charset') !== 'UTF-8')
    || (kind === 'LATEST_TIME' && parameters.get('dataType') !== '2')) {
    throw new Error('FLIGGY_DATA_SCOPE_UNVERIFIED')
  }
  if (parameters.get('hid') !== expectedNativeHotelId) {
    throw new Error('FLIGGY_DATA_SCOPE_MISMATCH')
  }
  return { kind, period: DATE_PERIODS[Number(periodToken)], nativeHotelId: expectedNativeHotelId }
}

function countValues(entries, integerRequired) {
  const metrics = new Map()
  for (const entry of entries) {
    if (!record(entry)) continue
    const metric = COUNTS.find(candidate => candidate.index === entry.indexCode)
    if (!metric) continue
    if (metrics.has(metric.code)) shapeError()
    const value = entry.indexValue
    const valid = entry.indexText === metric.label && entry.invalid === false
      && typeof value === 'number' && Number.isFinite(value)
      && value >= 0 && value <= Number.MAX_SAFE_INTEGER
      && (!integerRequired || Number.isSafeInteger(value))
    metrics.set(metric.code, valid ? value : null)
  }
  return metrics
}

function conversionValues(entries) {
  const metrics = new Map()
  for (const entry of entries) {
    if (!record(entry)) continue
    const metric = CONVERSIONS.find(candidate => candidate.label === entry.conversionRateName)
    if (!metric) continue
    if (metrics.has(metric.code)) shapeError()
    const raw = entry.conversionRateValue
    const percentage = typeof raw === 'string' && /^(?:0|[1-9]\d{0,2})(?:\.\d{1,10})?%$/u.test(raw)
      ? Number(raw.slice(0, -1)) : null
    metrics.set(metric.code, percentage !== null && percentage <= 100 ? percentage : null)
  }
  return metrics
}

function pairedMetrics(specification, own, peer) {
  return specification.flatMap(({ code }) => {
    const ownValue = own.get(code)
    const peerValue = peer.get(code)
    return ownValue == null || peerValue == null ? [] : [{ code, own: ownValue, peer: peerValue }]
  })
}

function trafficMetrics(data) {
  const moduleData = record(data) ? data.moduleData : null
  if (!record(moduleData)) shapeError()
  const { selfIndexInfoList, opponentIndexInfoList, selfCRList, opponentCRList } = moduleData
  if (![selfIndexInfoList, opponentIndexInfoList, selfCRList, opponentCRList].every(rows)) shapeError()
  const metrics = [
    ...pairedMetrics(COUNTS, countValues(selfIndexInfoList, true), countValues(opponentIndexInfoList, false)),
    ...pairedMetrics(CONVERSIONS, conversionValues(selfCRList), conversionValues(opponentCRList)),
  ]
  if (!metrics.length) shapeError()
  return metrics
}

function latestTime(value) {
  const match = typeof value === 'string'
    && /^(\d{4})([/-])(\d{2})\2(\d{2})(?: ([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?)?$/u.exec(value)
  if (!match) shapeError()
  const [, year, , month, date, hour, minute, second = '00'] = match
  const dataDate = [year, month, date].join('-')
  const time = Date.parse(dataDate)
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== dataDate) shapeError()
  return { dataDate, updatedAt: hour ? dataDate + 'T' + [hour, minute, second].join(':') + '+08:00' : null }
}

/** Projects an observed official read response. The native hotel ID comes from a separately verified binding. */
export function projectFliggyOperatingResponse({ requestUrl, method, httpStatus, root, expectedNativeHotelId }) {
  const scope = operatingScope(requestUrl, method, httpStatus, expectedNativeHotelId)
  if (!record(root) || root.success !== true || root.status !== '200') {
    throw new Error('FLIGGY_DATA_BUSINESS_UNVERIFIED')
  }
  return scope.kind === 'TRAFFIC'
    ? { ...scope, metrics: trafficMetrics(root.data) }
    : { ...scope, ...latestTime(root.data) }
}
