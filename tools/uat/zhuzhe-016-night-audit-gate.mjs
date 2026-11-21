// Combine two independently collected, fixed-scope shadow summaries.
// A passed gate confirms a recorded night audit; it does not make data immutable.
const SCOPE = Object.freeze({
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016', vendorHotelCode: '8061028',
})
const METRIC_KEYS = [
  'roomNights', 'occupancyRate', 'totalRevenue',
  'roomRevenue', 'avgDailyRate', 'revpar',
]
const fail = code => { throw new Error(code) }
const matchesScope = value => value && Object.entries(SCOPE)
  .every(([key, expected]) => value[key] === expected)
const isDay = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}
const isCount = value => Number.isSafeInteger(value) && value >= 0
const isInstant = value => typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  && !Number.isNaN(Date.parse(value))
  && new Date(value).toISOString() === value

/** Require one completed audit for the same day, with a fully checked result set. */
export const validateZhuzhe016NightAuditGate = ({ candidate, audit }) => {
  if (!matchesScope(candidate) || !matchesScope(audit)) fail('WRONG_HOTEL')
  if (candidate.state !== 'SHADOW_REPORT_CANDIDATE'
    || candidate.finality !== 'UNVERIFIED'
    || candidate.source !== 'ZHUZHE_BUSINESS_DAILY'
    || !isDay(candidate.businessDate)
    || !isInstant(candidate.observedAt)
    || !isDay(audit.requestedBusinessDate)
    || audit.businessDate !== audit.requestedBusinessDate
    || !isInstant(audit.observedAt)
    || candidate.businessDate !== audit.requestedBusinessDate) {
    fail('WRONG_REPORT_DAY')
  }
  if (audit.scopeVerified !== true || audit.paginationVerified !== true
    || !isCount(audit.recordCount)
    || !audit.stateCounts
    || !['completed', 'failed', 'inProgress', 'unknown']
      .every(key => isCount(audit.stateCounts[key]))
    || audit.recordCount !== ['completed', 'failed', 'inProgress', 'unknown']
      .reduce((sum, key) => sum + audit.stateCounts[key], 0)) {
    fail('AUDIT_RECORDS_INCOMPLETE')
  }
  if (audit.stateCounts.completed !== 1
    || audit.stateCounts.unknown !== 0
    || audit.uniqueCompletedRecord !== true) fail('AUDIT_NOT_UNIQUE_COMPLETE')
  if (!isDay(audit.currentBusinessDate)
    || audit.currentBusinessDate <= candidate.businessDate
    || audit.currentBusinessDateAdvanced !== true) fail('BUSINESS_DATE_NOT_ADVANCED')
  if (audit.completedAuditModifiedAtFormat !== 'LOCAL_SHANGHAI'
    || !isInstant(audit.completedAuditModifiedAt)
    || Date.parse(audit.completedAuditModifiedAt) >= Date.parse(candidate.observedAt)
    || Date.parse(audit.completedAuditModifiedAt) > Date.parse(audit.observedAt)) {
    fail('AUDIT_VERSION_ORDER_UNVERIFIED')
  }
  if (candidate.occupancyRateUnit !== 'PERCENT'
    || !candidate.metrics
    || !METRIC_KEYS.every(key => typeof candidate.metrics[key] === 'string'
      && /^(?:0|[1-9]\d{0,8})(?:\.\d{1,4})?$/.test(candidate.metrics[key]))) {
    fail('INVALID_REPORT_METRICS')
  }
  return {
    state: 'SHADOW_NIGHT_AUDIT_CONFIRMED',
    finality: 'NIGHT_AUDIT_CONFIRMED',
    source: 'ZHUZHE_BUSINESS_DAILY',
    tenantId: SCOPE.tenantId,
    hotelId: SCOPE.hotelId,
    hotelCode: SCOPE.hotelCode,
    vendorHotelCode: SCOPE.vendorHotelCode,
    businessDate: candidate.businessDate,
    observedAt: candidate.observedAt,
    reportObservedAt: candidate.observedAt,
    confirmedAt: audit.observedAt,
    nightAuditDate: audit.requestedBusinessDate,
    nightAuditModifiedAt: audit.completedAuditModifiedAt,
    currentBusinessDate: audit.currentBusinessDate,
    occupancyRateUnit: 'PERCENT',
    metrics: Object.fromEntries(METRIC_KEYS
      .map(key => [key, candidate.metrics[key]])),
  }
}
