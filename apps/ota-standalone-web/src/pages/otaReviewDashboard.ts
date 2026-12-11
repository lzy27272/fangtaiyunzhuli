import type {
  OtaReviewMetricsSummary,
  OtaReviewOrderPairingSummary,
  OtaSourceView,
} from '../api/business'

export type OtaHotelReviewRateStatus =
  | 'AVAILABLE'
  | 'NO_REVIEW_DATA'
  | 'DENOMINATOR_UNAVAILABLE'
  | 'ORDER_DEFINITION_UNVERIFIED'
  | 'PERIOD_MISMATCH'
  | 'ZERO_DENOMINATOR'

export interface OtaChannelReviewDashboard {
  source: OtaSourceView
  metrics: OtaReviewMetricsSummary
  pairing: OtaReviewOrderPairingSummary | null
}

export interface OtaHotelReviewDashboard {
  channels: OtaChannelReviewDashboard[]
  monthlyGoodCount: number
  monthlyNegativeCount: number
  yesterdayNegativeCount: number
  goodRatePercent: number | null
  negativeRatePermille: number | null
  rateStatus: OtaHotelReviewRateStatus
  monthStart: string | null
  previousBusinessDate: string | null
  latestObservedAt: string | null
}

const observedAtTime = (source: OtaSourceView): number => {
  const value = Date.parse(source.lastSummary?.observedAt ?? '')
  return Number.isFinite(value) ? value : 0
}

export const previousDayGoodCount = (metrics?: Partial<OtaReviewMetricsSummary> | null): number | null => {
  if (metrics?.provider !== 'MEITUAN' || metrics.paginationComplete !== true
    || !Number.isSafeInteger(metrics.yesterdayGoodCount) || (metrics.yesterdayGoodCount ?? -1) < 0
    || !Number.isSafeInteger(metrics.fetchedRowCount)
    || metrics.yesterdayGoodCount! > metrics.fetchedRowCount!) return null
  const date = metrics.businessDate
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const time = Date.parse(`${date}T00:00:00Z`)
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date
    || new Date(time - 86400_000).toISOString().slice(0, 10) !== metrics.previousBusinessDate) return null
  return metrics.yesterdayGoodCount!
}

export const projectOtaReviewRates = (source: OtaSourceView): {
  goodRatePercent: number | null
  negativeRatePermille: number | null
  status: OtaReviewMetricsSummary['denominatorStatus']
} => {
  const metrics = source.lastSummary?.reviewMetrics
  const pairing = source.lastSummary?.reviewOrderPairing
  // Preserve an explicit server failure reason. The verified cloud review
  // projection intentionally omits metricBasis when only its denominator is missing.
  for (const status of [metrics?.denominatorStatus, pairing?.status]) {
    switch (status) {
      case 'PMS_VALID_STAYED_ORDER_COUNT_UNAVAILABLE':
      case 'ORDER_SOURCE_MISSING':
      case 'ORDER_DATA_INCOMPLETE':
      case 'ORDER_DEFINITION_UNVERIFIED':
      case 'REVIEW_SCORE_METRICS_UNAVAILABLE':
      case 'PERIOD_MISMATCH': return { goodRatePercent: null, negativeRatePermille: null, status }
    }
  }
  // The current pairing certifies non-cancelled orders, not ordinary stayed
  // orders excluding refunds/terminations. Cached AVAILABLE/ZERO rates or a bare
  // validStayed count cannot prove that definition, even with a known score basis.
  return { goodRatePercent: null, negativeRatePermille: null,
    status: metrics ? 'ORDER_DEFINITION_UNVERIFIED' : 'PMS_VALID_STAYED_ORDER_COUNT_UNAVAILABLE' }
}

export const isOtaDashboardSource = (source: OtaSourceView): boolean =>
  Boolean(
    source.lastSummary?.peerRanking
    || source.lastSummary?.reviewMetrics
    || source.lastSummary?.providerDataset?.dataset === 'REVIEW'
    || /(?:评价|点评|排名|review|comment|rank)/i.test(source.displayName),
  )

export const buildOtaHotelReviewDashboard = (
  sources: OtaSourceView[],
): OtaHotelReviewDashboard => {
  const latestByProvider = new Map<string, OtaChannelReviewDashboard>()
  for (const source of sources) {
    const metrics = source.lastSummary?.reviewMetrics
    if (!metrics) continue
    const rates = projectOtaReviewRates(source)
    const projectedMetrics = { ...metrics, goodRatePercent: rates.goodRatePercent,
      negativeRatePermille: rates.negativeRatePermille, denominatorStatus: rates.status }
    const pairing = source.lastSummary?.reviewOrderPairing ?? null
    const projectedPairing = pairing && (pairing.status === 'AVAILABLE' || pairing.status === 'ZERO_DENOMINATOR')
      ? { ...pairing, status: 'ORDER_DEFINITION_UNVERIFIED' as const } : pairing
    const candidate = {
      source: { ...source, lastSummary: { ...source.lastSummary!, reviewMetrics: projectedMetrics,
        ...(projectedPairing ? { reviewOrderPairing: projectedPairing } : {}) } },
      metrics: projectedMetrics,
      pairing: projectedPairing,
    }
    const current = latestByProvider.get(metrics.provider)
    if (!current || observedAtTime(source) > observedAtTime(current.source)) {
      latestByProvider.set(metrics.provider, candidate)
    }
  }

  const channels = [...latestByProvider.values()].sort((left, right) =>
    left.metrics.provider.localeCompare(right.metrics.provider))
  const monthlyGoodCount = channels.reduce(
    (sum, channel) => sum + channel.metrics.monthlyGoodCount,
    0,
  )
  const monthlyNegativeCount = channels.reduce(
    (sum, channel) => sum + channel.metrics.monthlyNegativeCount,
    0,
  )
  const yesterdayNegativeCount = channels.reduce(
    (sum, channel) => sum + channel.metrics.yesterdayNegativeCount,
    0,
  )
  const latestObservedAt = channels
    .map((channel) => channel.source.lastSummary?.observedAt ?? '')
    .filter(Boolean)
    .sort((left, right) => right.localeCompare(left))[0] ?? null
  const monthStarts = new Set(channels.map((channel) => channel.metrics.monthStart))
  const previousBusinessDates = new Set(
    channels.map((channel) => channel.metrics.previousBusinessDate),
  )
  const base = {
    channels,
    monthlyGoodCount,
    monthlyNegativeCount,
    yesterdayNegativeCount,
    monthStart: monthStarts.size === 1 ? [...monthStarts][0] : null,
    previousBusinessDate:
      previousBusinessDates.size === 1 ? [...previousBusinessDates][0] : null,
    latestObservedAt,
  }

  if (channels.length === 0) {
    return {
      ...base,
      goodRatePercent: null,
      negativeRatePermille: null,
      rateStatus: 'NO_REVIEW_DATA',
    }
  }
  if (monthStarts.size !== 1 || previousBusinessDates.size !== 1) {
    return {
      ...base,
      goodRatePercent: null,
      negativeRatePermille: null,
      rateStatus: 'PERIOD_MISMATCH',
    }
  }
  return {
    ...base,
    goodRatePercent: null,
    negativeRatePermille: null,
    rateStatus: channels.some(channel => channel.metrics.denominatorStatus === 'ORDER_DEFINITION_UNVERIFIED')
      ? 'ORDER_DEFINITION_UNVERIFIED' : 'DENOMINATOR_UNAVAILABLE',
  }
}
