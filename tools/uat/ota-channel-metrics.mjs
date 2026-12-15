// Archive only typed aggregate values. A ranking always comes from the same
// metric as its value, never from a different card or from a peer estimate.
const minute = 60_000
// Each pilot has a stable minute within the six-minute start window. Wait
// behind an interactive session, but do not start a late round after :25.
export function jointMetricSlot(now, profileId) {
  const local = new Date(now + 8 * 3600_000)
  const hour = local.getUTCHours(), min = local.getUTCMinutes()
  const target = hour % 2 ? hour : hour + 1
  if (target < 9 || target > 23) return null
  const offset = (hour - target) * 60 + min
  const stagger = parseInt(profileId.slice(0, 4), 16) % 6
  if (offset < -20 + stagger || offset > 25) return null
  return { key: day(now) + 'T' + String(target).padStart(2, '0'), onTime: offset <= -15 }
}

const day = ms => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10)
const timestamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
  ? Date.parse(value) : NaN
const positive = n => Number.isSafeInteger(n) && n > 0 ? n : null
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null
const decimal = (n, max = Number.MAX_SAFE_INTEGER) => Number.isFinite(n) && n >= 0 && n <= max ? n : null
const percent = n => decimal(n, 100)

export const validMetricDay = date => typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date)
  && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date

export function metricFreshness({ period, businessDate, collectedAt, sourceUpdatedAt }, now) {
  const collected = timestamp(collectedAt), updated = timestamp(sourceUpdatedAt)
  if (!Number.isFinite(collected) || collected > now) return 'INVALID'
  if (period === 'YESTERDAY') return 'HISTORICAL'
  if (day(now) !== businessDate || now - collected > 60 * minute) return 'STALE'
  if (sourceUpdatedAt == null) return 'COLLECTION_TIME_ONLY'
  if (!Number.isFinite(updated) || updated > collected || day(updated) !== businessDate) return 'INVALID'
  const age = now - updated
  return age > 60 * minute ? 'STALE' : age > 30 * minute ? 'DELAYED' : 'FRESH'
}

function average(card, rate) {
  const items = Array.isArray(card.comparisons) ? card.comparisons.filter(row => row?.label === '同行均值') : []
  if (items.length !== 1 || items[0].values?.length !== 1) return null
  const { values: [raw], scale } = items[0]
  if (typeof raw !== 'string' || !(rate ? /^\d+(?:\.\d+)?%?$/ : /^\d+(?:\.\d+)?$/).test(raw)) return null
  if (rate) return scale ? null : percent(Number(raw.replace(/%$/, '')))
  const factor = scale == null ? 1 : scale === '万' ? 10_000 : scale === '亿' ? 100_000_000 : NaN
  return decimal(Number(raw) * factor)
}

function metric(id, unit, source, input, now) {
  const { value, peer, rank, rankTotal, observedAt, sourceUpdatedAt, date, period = 'TODAY' } = input
  const collected = timestamp(observedAt), updated = timestamp(sourceUpdatedAt)
  if (!validMetricDay(date) || !Number.isFinite(collected) || collected > now
    || day(collected - (period === 'YESTERDAY' ? 86400_000 : 0)) !== date
    || day(collected) !== day(now) || (sourceUpdatedAt != null
      && (!Number.isFinite(updated) || updated > collected || day(updated) < date
        || (period === 'TODAY' && day(updated) !== date)))) return null
  const own = unit === 'PERCENT' ? percent(value) : count(value)
  const benchmark = id === 'PAY_ORDER_CNT_UV' && input.unpublished === true && value === null
    && percent(peer) != null && rank == null && Number.isFinite(updated)
  if (own == null && !benchmark) return null
  const validRank = positive(rank) && (rankTotal == null || (positive(rankTotal) && rankTotal >= rank))
  return { id, unit, source, businessDate: date, period, collectedAt: new Date(collected).toISOString(),
    sourceUpdatedAt: Number.isFinite(updated) ? new Date(updated).toISOString() : null,
    value: own, peer: unit === 'PERCENT' ? percent(peer) : decimal(peer),
    rank: validRank ? rank : null, rankTotal: validRank ? rankTotal ?? null : null }
}

const counts = { EXPOSURE_UV: 'PEOPLE', BROWSE_UV: 'PEOPLE', PAID_ORDER_COUNT: 'ORDERS' }
function meituanMetrics(data, now) {
  if (data?.provider !== 'MEITUAN' || data.period !== 'TODAY' || data.publicationStatus !== 'VERIFIED_LIVE'
    || !Number.isFinite(timestamp(data.sourceUpdatedAt)) || !Array.isArray(data.cards)) return []
  const clock = { observedAt: data.observedAt, date: data.businessDate, sourceUpdatedAt: data.sourceUpdatedAt }
  const matched = id => data.cards.filter(row => row?.id === id)
  const [exposure] = matched('EXPOSURE_UV'), [browse] = matched('BROWSE_UV')
  const rows = [...Object.keys(counts), 'PAY_ORDER_CNT_UV', 'EXPOSURE_TO_BROWSE'].map(id => {
    const rate = !Object.hasOwn(counts, id)
    const cards = rate ? data.rates : data.cards
    const matches = Array.isArray(cards) ? cards.filter(c => c?.id === id) : []
    if (matches.length !== 1) return null
    const card = matches[0], calculated = id === 'EXPOSURE_TO_BROWSE'
    if (rate && (card.suffix !== '%' || card.source !== (calculated ? 'CALCULATED' : 'PLATFORM'))) return null
    if (calculated && (!positive(exposure?.value) || count(browse?.value) == null
      || matched('EXPOSURE_UV').length !== 1 || matched('BROWSE_UV').length !== 1
      || Math.round(browse.value * 10_000 / exposure.value) / 100 !== card.value)) return null
    const aligned = !calculated && Math.floor(timestamp(card.peerSourceUpdatedAt) / minute)
      === Math.floor(timestamp(data.sourceUpdatedAt) / minute)
    if (rate && !calculated && (!aligned || !positive(browse?.value)
      || ['BROWSE_UV', 'PAID_ORDER_COUNT'].some(key => matched(key).length !== 1
        || count(matched(key)[0]?.value) == null
        || matched(key)[0]?.peerSourceUpdatedAt !== card.peerSourceUpdatedAt))) return null
    return metric(id, counts[id] ?? 'PERCENT', calculated ? 'MEITUAN_FUNNEL_CALCULATED' : 'MEITUAN_LIVE',
      { ...clock, value: card.value,
        ...(rate && aligned ? { observedAt: data.comparisonObservedAt ?? clock.observedAt,
          sourceUpdatedAt: card.peerSourceUpdatedAt } : {}),
        ...(aligned ? { peer: average(card, rate),
        rank: card.rank?.position, rankTotal: card.rank?.peers } : {}) }, now)
  }).filter(Boolean)
  const peerAt = browse?.peerSourceUpdatedAt
  if (data.unpublishedPayment && Array.isArray(data.rates) && !data.rates.some(c => c?.id === 'PAY_ORDER_CNT_UV')
    && Math.floor(timestamp(peerAt) / minute) === Math.floor(timestamp(data.sourceUpdatedAt) / minute)
    && Object.keys(counts).every(id => matched(id).length === 1 && matched(id)[0].peerSourceUpdatedAt === peerAt)
    && matched('PAID_ORDER_COUNT')[0].value === 0 && positive(browse?.value) && browse.value <= exposure?.value) {
    const benchmark = metric('PAY_ORDER_CNT_UV', 'PERCENT', 'MEITUAN_LIVE',
      { ...clock, observedAt: data.comparisonObservedAt, sourceUpdatedAt: peerAt,
        unpublished: true, value: null, peer: data.unpublishedPayment.peer }, now)
    if (benchmark) rows.push(benchmark)
  }
  return rows
}

function ctripMetrics(data, today, now) {
  if (data?.platform !== 'Ctrip' || today !== day(now)) return []
  const { live, yesterdayExposure: exposure } = data
  const items = []
  if (live?.scope === 'TODAY_LIVE' && live.date === today) {
    items.push(metric('APP_VISITORS', 'PEOPLE', 'CTRIP_LIVE_VISITORS', { date: live.date,
      value: live.visitors, peer: live.competitorVisitors, rank: live.rank,
      observedAt: live.observedAt, sourceUpdatedAt: live.sourceUpdatedAt }, now))
    const conversion = live.detailConversion
    if (conversion?.date === today && data.competitionStatus?.detailConversion === 'COMPLETE') {
      items.push(metric('APP_DETAIL_CONVERSION', 'PERCENT', 'CTRIP_APP_COMPETITION',
        { ...conversion, period: 'TODAY', rankTotal: null }, now))
    }
  }
  if (exposure?.date === day(now - 86400_000) && data.competitionStatus?.yesterdayExposure === 'COMPLETE') {
    items.push(metric('APP_LIST_EXPOSURE', 'PEOPLE', 'CTRIP_APP_FUNNEL', { ...exposure, period: 'YESTERDAY', rankTotal: null }, now))
    // Only the separate conversion card supplies this rank. A previous
    // snapshot with just an exposure rank must not fill the gap.
    if (exposure.conversionUnavailable !== true) items.push(metric('APP_EXPOSURE_CONVERSION', 'PERCENT', 'CTRIP_APP_FUNNEL', {
      observedAt: exposure.observedAt, sourceUpdatedAt: exposure.sourceUpdatedAt, date: exposure.date,
      value: exposure.conversionPercent, peer: exposure.peerConversionUnavailable === true ? null : exposure.peerConversionPercent,
      rank: exposure.conversionRankUnavailable === true ? null : exposure.conversionRank, period: 'YESTERDAY' }, now))
  }
  return items.filter(Boolean)
}

export function projectChannelMetrics(pilot, binding, result, profileId, now) {
  if (pilot.platformCode === 'MEITUAN') {
    const data = result?.datasets?.TODAY
    if (!binding?.poiId || !binding.partnerId || data?.scope?.poiId !== binding.poiId
      || data.scope.partnerId !== binding.partnerId || result?.sourceIssues?.TODAY
      || (!pilot.store && (pilot.poiId !== binding.poiId || pilot.partnerId !== binding.partnerId))) return []
    return meituanMetrics(data, now)
  }
  if (pilot.platformCode !== 'CTRIP' || result?.version !== 1 || result.profileId !== profileId
    || !binding?.hotelId || result.hotelId !== binding.hotelId
    || !['COMPLETE', 'PARTIAL'].includes(result.datasets?.traffic?.status)) return []
  return ctripMetrics(result.datasets.traffic.data, result.window?.today, now)
}

const liveIds = { MEITUAN: [...Object.keys(counts), 'PAY_ORDER_CNT_UV', 'EXPOSURE_TO_BROWSE'],
  CTRIP: ['APP_VISITORS', 'APP_DETAIL_CONVERSION'] }

function explicitGap(result, id, field) {
  const traffic = result?.datasets?.traffic?.data
  if (id === 'APP_EXPOSURE_CONVERSION') return traffic?.yesterdayExposure?.conversionUnavailable === true
    || (field === 'peer' && traffic?.yesterdayExposure?.peerConversionUnavailable === true)
    || (field === 'rank' && traffic?.yesterdayExposure?.conversionRankUnavailable === true)
  if (field === 'value') return false
  if (id === 'APP_DETAIL_CONVERSION') return traffic?.live?.detailConversion?.notProvided?.includes(field)
  if (id === 'APP_LIST_EXPOSURE') return traffic?.yesterdayExposure?.notProvided?.includes(field)
  const today = result?.datasets?.TODAY
  const cards = id === 'PAY_ORDER_CNT_UV' ? today?.rates : today?.cards
  const card = Array.isArray(cards) ? cards.find(item => item?.id === id) : null
  if (!card || Math.floor(timestamp(today.sourceUpdatedAt) / minute) !== Math.floor(timestamp(card.peerSourceUpdatedAt) / minute)) return false
  if (id === 'PAY_ORDER_CNT_UV') return card.notProvided?.includes(field)
  const label = field === 'peer' ? '同行均值' : '同行排名'
  const items = card.comparisons?.filter(item => item.label === label)
  return items?.length === 1 && items[0].values?.length === 1 && ['-', '—', '--'].includes(items[0].values[0])
}

// Only configured, observable fields count towards completeness. A verified
// zero is a success. Not offered, disabled and failed are distinct outcomes.
export function channelCoverage(platformCode, metrics, { enabled = true, result, yesterday = false, competitionEnabled = true } = {}) {
  const ids = yesterday ? ['APP_LIST_EXPOSURE', 'APP_EXPOSURE_CONVERSION'] : liveIds[platformCode]
  const availability = result?.datasets?.traffic?.data?.competitionStatus
  const fields = []
  for (const id of ids) {
    const row = metrics.find(metric => metric.id === id)
    const unavailable = (id === 'PAY_ORDER_CNT_UV' && row?.value === null && row.peer != null && row.rank == null
      && result?.datasets?.TODAY?.unpublishedPayment?.peer === row.peer)
      || (id === 'APP_DETAIL_CONVERSION' && availability?.detailConversion === 'NOT_PROVIDED')
      || (yesterday && availability?.yesterdayExposure === 'NOT_PROVIDED')
      || (id === 'EXPOSURE_TO_BROWSE' && metrics.some(m => m.id === 'EXPOSURE_UV' && m.value === 0))
      || (id === 'PAY_ORDER_CNT_UV' && metrics.some(m => m.id === 'BROWSE_UV' && m.value === 0))
    for (const field of ['value', 'peer', 'rank']) {
      const unsupported = field !== 'value' && id === 'EXPOSURE_TO_BROWSE'
      const disabled = !enabled || (!competitionEnabled && (id === 'APP_DETAIL_CONVERSION' || yesterday))
      const status = disabled ? 'DISABLED' : unsupported ? 'NOT_PROVIDED' : row?.[field] != null ? 'SUCCESS'
        : unavailable || (row || id === 'APP_EXPOSURE_CONVERSION') && explicitGap(result, id, field) ? 'NOT_PROVIDED' : 'READ_FAILED'
      fields.push({ id, field, status })
    }
  }
  const success = fields.filter(f => f.status === 'SUCCESS').length
  return { fields, success, expected: success + fields.filter(f => f.status === 'READ_FAILED').length }
}
