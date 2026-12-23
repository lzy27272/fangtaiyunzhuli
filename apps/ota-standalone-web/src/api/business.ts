import { refreshSession } from './auth'
import { clearSession, getSession, setSession } from '../auth/session'

const API_BASE_URL = (import.meta.env.VITE_OTA_API_BASE_URL ?? '/api/v1').replace(/\/$/, '')

export interface AdapterSummary {
  code: string
  displayName: string
  sourceSystem: 'PMS' | 'CTRIP' | 'MEITUAN' | 'OFFICIAL_EXPORT'
  simulationOnly: boolean
  streams: string[]
}

export type ConnectorSourceCode = 'PMS' | 'CTRIP' | 'MEITUAN'

export type ConnectorConnectionMethod =
  | 'OFFICIAL_API'
  | 'READ_ONLY_DATABASE'
  | 'AUTOMATED_REPORT'
  | 'LOCAL_AGENT'
  | 'CONTROLLED_BROWSER'

export interface ConnectorOnboardingTemplate {
  templateCode: 'PMS_INTAKE' | 'CTRIP_INTAKE' | 'MEITUAN_INTAKE'
  displayName: string
  sourceCode: ConnectorSourceCode
  implementationStatus: 'DRAFT_INTAKE_ONLY'
  connectionMethods: ConnectorConnectionMethod[]
  allowedPollIntervalsMinutes: number[]
  acceptedFields: string[]
  executable: false
}

export interface ConnectorSecretBindingStatus {
  purpose: string
  providerCode: string
  configured: boolean
  status: 'NOT_CONFIGURED' | 'CONFIGURED' | 'ROTATION_REQUIRED' | 'REVOKED'
}

export interface ConnectorOnboardingView {
  connectorId: string
  templateCode: ConnectorOnboardingTemplate['templateCode']
  sourceCode: ConnectorSourceCode
  vendorCode: string
  vendorName: string
  productName: string
  productVersion: string
  connectionMethod: ConnectorConnectionMethod
  externalHotelCode: string
  accountAlias: string
  networkRouteCode: string
  pollIntervalMinutes: number
  lifecycle: 'DRAFT'
  readinessCode: 'DRAFT_INCOMPLETE' | 'CONFIGURATION_CAPTURED_RUNTIME_BLOCKED'
  runtimeBlocked: true
  blockers: string[]
  rowVersion: number
  secretBindings: ConnectorSecretBindingStatus[]
}

export type BrowserAuthorizationRehearsalStatus =
  | 'WAITING_FOR_OPERATOR'
  | 'OFFLINE_REHEARSAL_COMPLETE'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'FAILED'

export interface BrowserAuthorizationRehearsalView {
  tenantId: string
  hotelId: string
  connectorId: string
  connectorVersionId: string
  configVersion: number
  adapterCode: string
  adapterVersion: string
  authorizationAttemptId: string
  mode: 'OFFLINE_REHEARSAL'
  state: BrowserAuthorizationRehearsalStatus
  authorizationState: 'AUTH_REQUIRED'
  runtimeBlocked: true
  pmsConnected: false
  browserStarted: false
  credentialsRead: false
  requestedAt: string
  changedAt: string
  expiresAt: string
  terminalAt?: string | null
  rowVersion: number
  replayed: boolean
}

export interface ConnectorContractAdmissionView {
  tenantId: string
  hotelId: string
  connectorId: string
  connectorVersionId: string
  sourceCode: ConnectorSourceCode
  templateCode: ConnectorOnboardingTemplate['templateCode']
  adapterVersion: string
  admissionState: 'CANDIDATE_UNAVAILABLE'
  candidateAvailable: false
  approvalAvailable: false
  revocationAvailable: false
  runtimeBlocked: true
  admissionRowVersion: 0
  blockers: string[]
}

export interface ConnectorSecretBindingInput {
  purpose: string
  providerCode: string
  secretReference: string
  secretVersion: string
}

export interface ConnectorOnboardingInput {
  connectorId: string
  expectedRowVersion: number
  reasonCode: string
  templateCode: ConnectorOnboardingTemplate['templateCode']
  sourceCode: ConnectorSourceCode
  vendorCode: string
  vendorName: string
  productName: string
  productVersion: string
  connectionMethod: ConnectorConnectionMethod
  externalHotelCode: string
  accountAlias: string
  networkRouteCode: string
  pollIntervalMinutes: number
  secretBindings: ConnectorSecretBindingInput[]
}

export type ReportType =
  | 'ORDER_DETAIL'
  | 'ROOM_REVENUE'
  | 'PHYSICAL_INVENTORY'
  | 'OTA_PRODUCT_INVENTORY'
  | 'BUSINESS_DAY'
  | 'CUSTOM_REPORT'

export type CalculationRole =
  | 'PRIMARY_CALCULATION'
  | 'AUXILIARY_CALCULATION'

export interface ReportSourceView {
  sourceId: string
  displayName: string
  endpointUrl: string
  reportType: ReportType
  calculationRole: CalculationRole
  pollIntervalMinutes: number
  credentialAlias: string
  requestPayloadJson: string
  cookieConfigured: boolean
  cookieUpdatedAt: string | null
  definitionLocked: boolean
  definitionTemplateHotelCode: string
  enabledToggleOnly: boolean
  enabled: boolean
  validationStatus: 'NOT_TESTED' | 'FORMAT_VALID'
  rowVersion: number
}

export type ReportSourceCookieUpdate =
  | { action: 'KEEP' }
  | { action: 'CLEAR' }
  | { action: 'REPLACE'; value: string }

export interface ReportSourceInput {
  sourceId: string
  displayName: string
  endpointUrl: string
  reportType: ReportType
  calculationRole: CalculationRole
  pollIntervalMinutes: number
  credentialAlias: string
  requestPayloadJson: string
  cookieUpdate: ReportSourceCookieUpdate
  enabled: boolean
  rowVersion: number
}

export type PmsAuthMode = 'PASSWORD' | 'COOKIE' | 'NONE'

export interface PmsLoginConfigView {
  nativeHotelId?: string | null
  configured: boolean
  updatedAt: string | null
  portalUrl?: string | null
  authMode?: PmsAuthMode
  availableAuthModes?: Array<Exclude<PmsAuthMode, 'NONE'>>
  passwordConfigured?: boolean
  cookieConfigured?: boolean
  adapterReady?: boolean
  loginMode:
    | 'CONTROLLED_BROWSER'
    | 'CONTROLLED_BROWSER_CREDENTIALS_THEN_SMS_AUTHORIZATION'
    | 'CLOUD_PASSWORD_AUTO_REAUTH'
    | 'STORE_TRUSTED_DEVICE'
    | 'SERVER_COOKIE'
  loginExecutionEnabled: boolean
}

export interface GoldenSwanLoginView {
  state: 'NOT_STARTED' | 'SESSION_SAVED' | 'PREPARING' | 'WAITING_FOR_CAPTCHA' | 'VERIFYING' | 'AUTHENTICATED' | 'FAILED' | 'EXPIRED'
  challengeId?: string
  expiresAt?: string
  captchaImage?: string | null
  errorCode?: string | null
}

export interface GoldenSwanMobileRepairLinkView {
  path: string
  expiresAt: string
  hotelCode: string
  hotelName: string
}

export interface ZhuzheShadowStatusView {
  state: 'NOT_RUN' | 'INVALID' | 'SHADOW_ONLY'
  request?: ZhuzheShadowRequestView | null
  tenantId?: string
  hotelId?: string
  updatedAt?: string
  failures?: Partial<Record<'liveKpi' | 'roomstate' | 'orders' | 'businessDaily' | 'nightAudit', {
    at: string
    code: string
  }>>
  liveKpi?: {
    state: 'SHADOW_LIVE_KPI'
    observedAt: string
    stale: boolean
    businessDate: string
    metrics: {
      estimatedRoomRevenue: string
      estimatedRoomNights: string
      avgDailyRate: string
      occupancyRate: string
      revpar: string
    }
  }
  roomstate?: {
    state: 'SHADOW_ROOMSTATE_ONLY'
    observedAt: string
    stale: boolean
    reportDate: string
    roomTypeCount: number
    physicalRooms: number
    sellableRooms: number
    occupiedRooms: number
  }
  orders?: {
    state: 'SHADOW_READ_ONLY'
    observedAt: string
    stale: boolean
    yesterday: {
      date: string
      bookedOrderCount: number
      checkinDateStatusQualifiedOrderCount: number
    }
    monthToYesterday: {
      startDate: string
      endDate: string | null
      bookedOrderCount: number
      checkinDateStatusQualifiedOrderCount: number
    }
  }
  businessDaily?: {
    state: 'SHADOW_REPORT_CANDIDATE' | 'SHADOW_NIGHT_AUDIT_CONFIRMED'
    finality: 'UNVERIFIED' | 'NIGHT_AUDIT_CONFIRMED'
    observedAt: string
    stale: boolean
    businessDate: string
    occupancyRateUnit: 'PERCENT' | 'UNVERIFIED'
    metrics: {
      roomNights: string
      occupancyRate: string
      totalRevenue: string
      roomRevenue: string
      avgDailyRate: string
      revpar: string
    }
  }
  nightAudit?: {
    state: 'SHADOW_NIGHT_AUDIT_READ_ONLY'
    observedAt: string
    stale: boolean
    businessDate: string
    currentBusinessDate: string
    recordCount: number
    stateCounts: { completed: number; failed: number; inProgress: number; unknown: number }
    uniqueCompletedRecord: boolean
  }
}

export interface ZhuzheShadowRequestView {
  id: string
  state: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'PARTIAL' | 'FAILED'
  requestedAt: string
  completedAt?: string
  errorCode?: string
}

export type PmsLoginCredentialUpdate =
  | { action: 'KEEP'; authMode?: PmsAuthMode; portalUrl?: string; expectedNativeHotelId?: string; confirmStoreBinding?: boolean }
  | { action: 'CLEAR'; authMode?: PmsAuthMode }
  | { action: 'REPLACE'; authMode?: 'PASSWORD'; username: string; password: string; portalUrl?: string }
  | { action: 'REPLACE'; authMode: 'COOKIE'; cookie: string; portalUrl?: string; expectedNativeHotelId?: string; confirmStoreBinding?: boolean }

export interface PmsVendorTemplateView {
  template: {
    vendorKey: string
    pmsSystemCode: PmsSystemCode
    pmsSystemName: string
    version: string
    verifiedAt: string
    portalUrl?: string
    sources: Array<{ displayName: string }>
  } | null
  sourcesSignature: string
}

export interface PmsCookieValidationView {
  status: 'SUCCEEDED'
  validatedAt: string
  businessDate: string
  sourceCount: number
  successfulSourceCount: number
  replacedSourceCount: number
  outboundDeliveryAttempted: false
  initialStoreBindingAccepted?: true
  identityBasis?: 'ADMIN_OFFICIAL_NAME_CONFIRMATION' | 'ADMIN_INDEPENDENT_ID_CONFIRMATION'
  declaredPmsHotelName?: string
  vendorNameVerified?: false
}

export interface PmsCookieBindingStatusView {
  status: 'NOT_BOUND' | 'BOUND' | 'CONFLICT'
  firstTimeSetupRequired: boolean
  canInitialize: boolean
  hotelRowVersion: number
  hotelCode: string
  hotelName: string
  collectionEnabled: boolean
  automaticHourlyCollectionEnabled: boolean
  enabledSourceCount: number
  roomForecastConfigured: boolean
  forecastSetup?: {
    status: 'PENDING' | 'CONFIRMATION_REQUIRED' | 'NOT_READY' | 'CONFIGURED' | 'CUSTOM' | 'PAUSED' | 'AUTH_REQUIRED'
    reasonCode: string | null
    canVerify: boolean
    sourceCount: number
    successfulSourceCount: number | null
    successfulSourceIds: string[]
    sourcesSignature: string
  }
  expectedPmsHotelId?: string
}

export type PmsInitialStoreBinding = {
  confirmStoreIdentity: true
  expectedRowVersion: number
} & (
  | { independentExpectedPmsHotelName: string; independentExpectedPmsHotelId?: never }
  | { independentExpectedPmsHotelId: string; independentExpectedPmsHotelName?: never }
)

export interface LuopanBrowserConfigView {
  providerCode: 'LUOPAN_CLOUD'
  portalUrl: string
  enabled: boolean
  profileRef: string
  hotelFingerprintConfigured: boolean
  scopeStatus: 'NOT_VALIDATED' | 'SINGLE_HOTEL_CONFIRMED'
  pollIntervalMinutes: 60
  lastValidatedAt: string | null
  lastBusinessDate: string | null
  lastCollectionStatus: 'NEVER' | 'COMPLETE' | 'PARTIAL' | 'FAILED'
  lastCollectionAt: string | null
  lastErrorCode: string | null
  loginMode: 'CONTROLLED_BROWSER_MANUAL_SESSION'
  automaticCredentialLoginEnabled: false
  rowVersion: number
}

export interface LuopanBrowserRepairView {
  providerCode: 'LUOPAN_CLOUD'
  portalUrl: string
  enabled: boolean
  profileConfigured: boolean
  scopeStatus: 'NOT_VALIDATED' | 'SINGLE_HOTEL_CONFIRMED'
  lastValidatedAt: string | null
  lastBusinessDate: string | null
  lastCollectionStatus: 'NEVER' | 'COMPLETE' | 'PARTIAL' | 'FAILED'
  lastCollectionAt: string | null
  lastErrorCode: string | null
  quickRepair: {
    available: boolean
    repairRequired: boolean
    managerNotificationReady: boolean
    managerRecipientCount: number
    groupRepairLinkReady: boolean
    state:
      | 'IDLE'
      | 'PREPARING'
      | 'WAITING_FOR_CAPTCHA'
      | 'SUBMITTED'
      | 'VERIFYING'
      | 'COMPLETE'
      | 'FAILED'
      | 'EXPIRED'
    challengeId: string | null
    createdAt: string | null
    updatedAt: string | null
    expiresAt: string | null
    attemptsRemaining: number
    captchaImageDataUrl: string | null
    reasonCode: string | null
  }
}

export interface YilianCloudRepairView {
  providerCode: 'YILIAN_CLOUD'
  portalUrl: string
  automationEnabled: boolean
  credentialsConfigured: boolean
  managerNotificationReady: boolean
  managerRecipientCount: number
  active: boolean
  state:
    | 'DISABLED'
    | 'CREDENTIALS_REQUIRED'
    | 'IDLE'
    | 'RUNNING'
    | 'SUCCEEDED'
    | 'HUMAN_AUTHORIZATION_REQUIRED'
    | 'FAILED'
  lastAttemptAt: string | null
  lastCompletedAt: string | null
  lastValidatedAt: string | null
  lastSucceededAt: string | null
  lastBusinessDate: string | null
  lastErrorCode: string | null
  sourceCount: number
  successfulSourceCount: number
  outboundDeliveryAttempted: false
}

export type OtaPlatformCode =
  | 'CTRIP'
  | 'MEITUAN'
  | 'FLIGGY'
  | 'DOUYIN'
  | 'QUNAR'
  | 'TONGCHENG'
  | 'OTHER'

export type OtaPeerRankMetricCode =
  | 'OVERALL'
  | 'ORDER_COUNT'
  | 'REVIEW_SCORE'
  | 'STAY_ROOM_NIGHTS'
  | 'ROOM_REVENUE'
  | 'SOLD_ROOM_NIGHTS'
  | 'GMV'
  | 'EXPOSURE'
  | 'VIEWS'
  | 'VIEW_CONVERSION'
  | 'PAYMENT_CONVERSION'

export interface OtaPeerRankMetric {
  code: OtaPeerRankMetricCode
  rank: number | null
}

export interface OtaPeerRankingSummary {
  provider: 'MEITUAN' | 'FLIGGY'
  metrics: OtaPeerRankMetric[]
}

export interface OtaReviewMetricsSummary {
  provider: 'MEITUAN' | 'DOUYIN' | 'FLIGGY'
  metricBasis?:
    | 'MEITUAN_STAR_THRESHOLDS'
    | 'DOUYIN_NATIVE_ATTITUDE'
    | 'FLIGGY_STAR_THRESHOLDS'
  businessDate: string
  businessDateBasis: 'PMS_CONFIRMED' | 'SYSTEM_DATE_FALLBACK' | 'CLOUD_REQUESTED_DATE'
  previousBusinessDate: string
  monthStart: string
  monthlyGoodCount: number
  monthlyNegativeCount: number
  yesterdayGoodCount?: number | null
  yesterdayNegativeCount: number
  goodCountThroughPreviousBusinessDate: number
  negativeCountThroughPreviousBusinessDate: number
  validStayedOrderCountThroughPreviousBusinessDate: number | null
  eligibleOtaOrderCountThroughPreviousBusinessDate?: number | null
  goodRatePercent: number | null
  negativeRatePermille: number | null
  denominatorSource?: 'MATCHED_OTA_ORDER_SOURCE'
  denominatorStatus:
    | 'PMS_VALID_STAYED_ORDER_COUNT_UNAVAILABLE'
    | 'AVAILABLE'
    | 'ZERO_DENOMINATOR'
    | 'ORDER_SOURCE_MISSING'
    | 'ORDER_DATA_INCOMPLETE'
    | 'ORDER_DEFINITION_UNVERIFIED'
    | 'REVIEW_SCORE_METRICS_UNAVAILABLE'
    | 'PERIOD_MISMATCH'
  totalAllTime: number | null
  fetchedRowCount: number
  fetchedPageCount: number
  paginationComplete: boolean
  aggregationVersion?: number
}

export interface OtaProviderDatasetSummary {
  provider: 'CTRIP' | 'MEITUAN' | 'DOUYIN' | 'FLIGGY'
  dataset: 'ORDER' | 'REVIEW'
  scope: 'BUSINESS_MONTH_TO_DATE' | 'ENDPOINT_TOTAL_AND_CURRENT_PAGE'
  periodBasis?:
    | 'THROUGH_PREVIOUS_BUSINESS_DATE'
    | 'THROUGH_CURRENT_BUSINESS_DATE'
  rangeStart?: string
  rangeEnd?: string
  totalCount: number | null
  returnedCount: number
  canceledCount?: number
  nonCanceledCount?: number
  hasMore?: boolean
  duplicateCount?: number
  aggregationVersion?: number
  safeDiagnosticsVersion?: number
  scoreFieldProfiles?: Array<{
    fieldPath: string
    observedCount: number
    distinctValues: number[]
  }>
  paginationFieldTypes?: Record<string, string>
  fetchedPageCount?: number
  paginationComplete?: boolean
  oldestObservedDate?: string | null
  attitudeCounts?: Record<string, number>
  monthlyAttitudeCounts?: Record<string, number>
  throughPreviousBusinessDateAttitudeCounts?: Record<string, number>
  yesterdayAttitudeCounts?: Record<string, number>
  schemaDiagnosticsVersion?: number
  identityFieldProfiles?: Array<{
    fieldPath: string
    observedCount: number
    distinctCount: number
  }>
  dateFieldProfiles?: Array<{
    fieldPath: string
    observedCount: number
    earliestDate: string
    latestDate: string
  }>
  classificationMetadata?: Array<{
    fieldPath: string
    value: string
  }>
  classificationFieldProfiles?: Array<{
    attitude: number
    fieldPath: string
    value: string
    count: number
  }>
  attitudeSignalProfiles?: Array<{
    attitude: number
    count: number
    scoreTagSubTypes: Record<string, number>
    reviewSources: Record<string, number>
    complainStatuses: Record<string, number>
  }>
}

export interface OtaReviewOrderPairingSummary {
  provider: 'MEITUAN' | 'DOUYIN' | 'FLIGGY'
  orderSourceId: string | null
  orderCountDefinition: 'NON_CANCELED_OTA_ORDERS'
  periodStart: string | null
  periodEnd: string | null
  denominatorCount: number | null
  orderDataComplete: boolean
  scoreMetricsAvailable: boolean
  status:
    | 'AVAILABLE'
    | 'ZERO_DENOMINATOR'
    | 'ORDER_SOURCE_MISSING'
    | 'ORDER_DATA_INCOMPLETE'
    | 'ORDER_DEFINITION_UNVERIFIED'
    | 'REVIEW_SCORE_METRICS_UNAVAILABLE'
    | 'PERIOD_MISMATCH'
}

export interface OtaRefreshSummary {
  observedAt: string
  httpStatus: number
  rootType: string
  recordPath: string | null
  recordCount: number
  detectedDimensions: string[]
  detectedFields: string[]
  peerRanking?: OtaPeerRankingSummary
  reviewMetrics?: OtaReviewMetricsSummary
  providerDataset?: OtaProviderDatasetSummary
  reviewOrderPairing?: OtaReviewOrderPairingSummary
}

export interface OtaSourceView {
  sourceId: string
  displayName: string
  platformCode: OtaPlatformCode
  portalUrl: string
  dataEndpointUrl: string
  requestMethod: 'GET' | 'POST'
  requestPayloadJson: string
  pollIntervalMinutes: number
  enabled: boolean
  cookieConfigured: boolean
  cookieUpdatedAt: string | null
  credentialsConfigured: boolean
  credentialsUpdatedAt: string | null
  loginMode:
    | 'CONTROLLED_LOGIN_PENDING'
    | 'CONTROLLED_BROWSER_CREDENTIALS'
  loginExecutionEnabled: boolean
  autoLoginEnabled?: boolean
  lastLoginStatus?: OtaControlledLoginStatus
  lastLoginAttemptAt?: string | null
  lastLoginAt?: string | null
  lastLoginErrorCode?: string | null
  lastRefreshStatus: 'NEVER' | 'COMPLETE' | 'FAILED'
  lastRefreshAt: string | null
  lastErrorCode: string | null
  lastSummary: OtaRefreshSummary | null
  rowVersion: number
}

export type OtaControlledLoginStatus =
  | 'NEVER'
  | 'RUNNING'
  | 'AUTHENTICATED'
  | 'VERIFICATION_REQUIRED'
  | 'EXTERNAL_VERIFICATION_REQUIRED'
  | 'FAILED'
  | 'RATE_LIMITED'

export interface OtaControlledLoginProfile {
  platformCode: 'FLIGGY'
  loginMode: 'CONTROLLED_BROWSER_CREDENTIALS'
  supported: true
  credentialSourceCount: number
  credentialsConfigured: boolean
  sessionSourceCount: number
  sessionConfigured: boolean
  autoRenewEnabled: boolean
  status: OtaControlledLoginStatus
  lastAttemptAt: string | null
  lastAuthenticatedAt: string | null
  lastErrorCode: string | null
  nextAttemptAt: string | null
  attemptCount: number
  maxAttempts: number
  challengeActive: boolean
  challengeAttemptId: string | null
  challengeType: 'CODE' | 'IMAGE_CODE' | 'SLIDER' | 'QR' | null
  captchaImageDataUrl: string | null
  challengeExpiresAt: string | null
  repairUrl: string
}

export interface OtaControlledLoginResult {
  profile: OtaControlledLoginProfile | null
  status:
    | 'AUTHENTICATED'
    | 'VERIFICATION_REQUIRED'
    | 'EXTERNAL_VERIFICATION_REQUIRED'
    | 'FAILED'
  reasonCode: string | null
  attemptId: string | null
  challengeType: 'CODE' | 'IMAGE_CODE' | 'SLIDER' | 'QR' | null
  captchaImageDataUrl: string | null
  refreshedSources: OtaSourceView[]
}

export type OtaCookieUpdate =
  | { action: 'KEEP' }
  | { action: 'CLEAR' }
  | { action: 'REPLACE'; value: string }

export type OtaCredentialUpdate =
  | { action: 'KEEP' }
  | { action: 'CLEAR' }
  | { action: 'REPLACE'; account: string; password: string }

export interface OtaSourceInput {
  sourceId: string
  displayName: string
  platformCode: OtaPlatformCode
  portalUrl: string
  dataEndpointUrl: string
  requestMethod: 'GET' | 'POST'
  requestPayloadJson: string
  pollIntervalMinutes: number
  enabled: boolean
  cookieUpdate: OtaCookieUpdate
  credentialUpdate: OtaCredentialUpdate
  rowVersion: number
}

export interface SourceHealth {
  sourceId: string
  sourceCode: string
  reportType: ReportType
  completeness: 'COMPLETE' | 'PARTIAL' | 'UNAVAILABLE'
  sourceObservedAt?: string
  ingestedAt?: string
  errorCode?: string | null
}

export interface MetricValue {
  value?: string | number | null
  unit: string
  state: 'AVAILABLE' | 'NOT_APPLICABLE' | 'NOT_CONFIGURED' | 'UNAVAILABLE'
}

export interface InventoryLine {
  inventoryPoolId: string
  physicalRoomTypeCode: string
  displayName: string
  primaryAvailableRooms?: number | null
  otaAvailableRooms: Record<string, number>
  state: 'MATCHED' | 'P1_RISK' | 'UNAVAILABLE'
  hotSelling?: boolean
  hotSellingAlertState?: 'SOLD_OUT' | 'AVAILABLE' | 'UNAVAILABLE' | null
}

export interface PmsReadOnlyHealthView {
  state: 'READY' | 'STALE' | 'FAILED' | 'UNVERIFIED'
  observedAt: string | null
  businessDate: string | null
  failureAt?: string | null
}

export interface GoldenSwanOrdersView {
  businessDate: string
  observedAt: string
  dateBasis: 'SHANGHAI_CALENDAR_DATE'
  coverage: {
    createdFrom: string
    createdThrough: string
    plannedFrom: string
    plannedThrough: string
    hourFrom: string
    hourThrough: string
  }
  reservations: {
    createdOrders: number
    createdByChannel: Record<string, number>
    activeRoomOrders: number | null
    hourlyRoomOrders?: number | null
    canceledRoomOrders: number | null
    plannedTodayRoomOrders: number | null
    plannedFutureRoomOrders: number | null
    plannedRoomNights: number | null
    todayPlannedRoomNights: number | null
    futurePlannedRoomNights: number | null
    newPlannedRoomNightsInWindow: number | null
    newOrdersInWindow: number
    newByChannel: Record<string, number>
    roomOrdersByChannel: Record<string, {
      active: number
      hourly?: number
      canceled: number
      today: number | null
      future: number | null
      plannedRoomNights: number | null
      todayPlannedRoomNights: number | null
      futurePlannedRoomNights: number | null
      newPlannedRoomNightsInWindow: number | null
    }> | null
  } | null
  arrivals: { registeredRoomOrders: number; byChannel: Record<string, number> } | null
  cancellations: {
    events: number
    affectedOrders: number
    eventsInWindow: number
    affectedOrdersInWindow: number
  } | null
  failures: Partial<Record<'reservations' | 'arrivals' | 'cancellations', string>>
}

export interface MonitorView {
  bieyanghongReports?: { sourceCount: number; successfulSourceCount: number }
  tenantId: string
  hotelId: string
  hotelName: string
  businessDate?: string
  cutoffAt?: string
  completeness: 'COMPLETE' | 'PARTIAL' | 'UNAVAILABLE'
  simulationMode: boolean
  sourceSystem?: PmsSystemCode
  vendorKey?: string
  sources: SourceHealth[]
  metrics: Record<string, MetricValue>
  inventory: InventoryLine[]
  pmsReadOnlyHealth?: PmsReadOnlyHealthView
  nativeOrders?: GoldenSwanOrdersView | null
  nativeForecast?: Array<{
    stayDate: string
    availableRooms: number | null
    occupiedRooms: number | null
    sellableCapacity: number | null
    occupancyRate: number | null
    roomFee: number | null
    adr: number | null
    revPar: number | null
  }>
  hotSellingAlerts?: Array<{
    physicalRoomTypeCode: string
    displayName: string
    availableRooms: number | null
    state: 'SOLD_OUT' | 'AVAILABLE' | 'UNAVAILABLE'
    shouldNotify: boolean
    message: string
  }>
  businessDateBasis?: 'PMS_CONFIRMED' | 'CALENDAR_FALLBACK'
  revenueSemantics?: 'REPORT_ESTIMATED_ROOM_FEE'
  collectionRunId?: string
  hourlyDelta?: {
    basis: 'HOURLY_SNAPSHOT_DIFF' | 'BASELINE_PENDING'
    aggregationWindow: 'HOURLY' | 'PAUSE_TO_FIRST_BRIEF' | null
    intervalStartAt: string | null
    intervalEndAt: string | null
    totals: {
      newRoomNights: number
      todayRoomNights: number
      futureRoomNights: number
      canceledRoomNights: number
    } | null
    byChannel: Record<string, {
      newRoomNights: number
      todayRoomNights: number
      futureRoomNights: number
      canceledRoomNights: number
    }> | null
    metricDelta: {
      roomFee: number | null
      adr: number | null
      revPar: number | null
      roomNights: number | null
    } | null
  }
}

export interface LiveCollectionRunView {
  runId: string
  status: 'SUCCEEDED' | 'PARTIAL' | 'FAILED'
  requestedAt: string
  completedAt: string
  businessDate: string
  sourceCount: number
  successfulSourceCount: number
  outboundDeliveryAttempted: false
  monitor: MonitorView
  otaRefreshes?: OtaSourceView[]
}

export interface BusinessDayControlView {
  businessDate: string | null
  mode: 'PMS_CONFIRMED' | 'UNCONFIRMED'
  source?:
    | 'PMS_NIGHT_AUDIT_API'
    | 'LUOPAN_CLOUD'
    | 'YILIAN_RATE_CALENDAR'
    | 'GOLDEN_SWAN_NATIVE_API'
    | 'MANUAL_SEED'
    | null
  businessDateStartedAt?: string | null
  updatedAt: string | null
}

export interface HotSellingRoomTypeConfigView {
  roomTypeCodes: string[]
  rowVersion: number
  updatedAt: string | null
}

export interface ObservedOtaRoomTypeView {
  roomTypeCode: string
  displayName: string
}

export interface RoomTypeCatalogSourceView {
  sourceId: string
  displayName: string
  platformCode: OtaPlatformCode
  observedAt: string | null
  refreshStatus: 'NEVER' | 'COMPLETE' | 'FAILED'
  roomTypes: ObservedOtaRoomTypeView[]
}

export interface PmsRoomTypeCatalogItemView {
  physicalRoomTypeCode: string
  displayName: string
  primaryAvailableRooms: number | null
}

export interface RoomTypeMappingView {
  physicalRoomTypeCode: string
  sourceId: string
  platformCode: OtaPlatformCode
  otaRoomTypeCode: string
  otaRoomTypeName: string
  matchMethod: 'AUTO_NAME' | 'MANUAL'
}

export interface RoomTypeConfigurationView {
  rowVersion: number
  updatedAt: string | null
  pmsObservedAt: string | null
  pmsRoomTypes: PmsRoomTypeCatalogItemView[]
  otaSources: RoomTypeCatalogSourceView[]
  mappings: RoomTypeMappingView[]
  hotSellingRoomTypeCodes: string[]
}

export interface BriefView {
  briefId: string
  templateCode?: 'TODAY_REVENUE' | 'FUTURE_14D'
  businessDate: string
  cutoffAt: string
  revisionNo: number
  completenessCode: string
  content: string
  publishedAt: string
  simulationRunId: string
  deliveryStatus: string
  simulationMode: boolean
}

export interface IncidentView {
  incidentId: string
  type: string
  status: string
  sourceCode?: string
  directionCode?: string
  openedAt: string
  lastObservedAt: string
  taskId?: string
}

export interface OutboxPreview {
  eventId: string
  messageKey: string
  messageType: string
  createdAt: string
  deliveryBlocked: boolean
  deliveryStatus:
    | 'SENDING'
    | 'DELIVERED'
    | 'REJECTED'
    | 'AMBIGUOUS'
    | 'PARTIAL'
    | 'FAILED'
  reasonCode: string
  httpStatus: number | null
  weComCode: number | null
  networkAttempted: boolean | null
  partCount: number
  deliveredPartCount: number
  retryEligible: boolean
  bodyPreview: string
}

export interface WeComDeliveryView {
  deliveryId: string
  messageKey: string
  deliveryType: string
  hotelId: string
  businessDate: string
  cutoffAt: string
  attemptedAt: string
  completedAt: string | null
  deliveryStatus:
    | 'SENDING'
    | 'DELIVERED'
    | 'REJECTED'
    | 'AMBIGUOUS'
    | 'PARTIAL'
    | 'FAILED'
  reasonCode: string
  endpointSha256: string
  messageSha256: string
  httpStatus: number | null
  weComCode: number | null
  automaticRetryAttempted: boolean
  networkAttempted?: boolean | null
  partCount?: number
  deliveredPartCount?: number
  parts?: Array<{
    partNo: number
    messageSha256: string
    deliveryStatus: 'DELIVERED' | 'REJECTED' | 'AMBIGUOUS'
    reasonCode: string
    httpStatus: number | null
    weComCode: number | null
    networkAttempted?: boolean | null
  }>
  bodyPreview: string
}

export interface WeComTestSuiteTemplateResult {
  templateCode: string
  reasonCode: string
}

export interface WeComTestSuiteView {
  collectionRun: LiveCollectionRunView | null
  requestedTemplateCount: number
  deliveries: WeComDeliveryView[]
  skippedTemplates: WeComTestSuiteTemplateResult[]
  failedTemplates: WeComTestSuiteTemplateResult[]
}

export interface WeComManualReplayDeliveryView {
  deliveryType: string
  deliveryStatus: WeComDeliveryView['deliveryStatus']
  reasonCode: string
  attemptedAt?: string | null
  completedAt?: string | null
  partCount: number
  deliveredPartCount: number
}

export interface WeComManualReplayView {
  operationKey: string
  collectionRunId: string
  cutoffAt: string
  replayed: boolean
  overallStatus: 'COMPLETE' | 'PARTIAL'
  deliveries: WeComManualReplayDeliveryView[]
  skippedTemplates: WeComTestSuiteTemplateResult[]
  failedTemplates: WeComTestSuiteTemplateResult[]
}

export interface WeComHotSellingRetryView {
  operationKey: string
  sourceDeliveryId: string
  collectionRunId: string | null
  cutoffAt: string
  replayed: boolean
  overallStatus:
    | 'SENDING'
    | 'DELIVERED'
    | 'REJECTED'
    | 'AMBIGUOUS'
    | 'PARTIAL'
    | 'FAILED'
    | 'SKIPPED'
  skippedReasonCode: string | null
  delivery: Pick<
    WeComDeliveryView,
    | 'deliveryId'
    | 'messageKey'
    | 'deliveryType'
    | 'hotelId'
    | 'businessDate'
    | 'cutoffAt'
    | 'attemptedAt'
    | 'completedAt'
    | 'deliveryStatus'
    | 'reasonCode'
    | 'httpStatus'
    | 'weComCode'
    | 'networkAttempted'
    | 'partCount'
    | 'deliveredPartCount'
  > | null
}

export type BroadcastIntervalHours = 0 | 1 | 2 | 3 | 4

export interface WeComConfigView {
  enabled: boolean
  groupRepairLinkEnabled: boolean
  broadcastStartHour: number
  broadcastQuietHour: number
  broadcastIntervalHours: BroadcastIntervalHours
  broadcastScheduleMode: 'LEGACY_DYNAMIC' | 'CUSTOM_V1'
  broadcastScheduleEffectiveAt: string | null
  sendMinute: 6
  futureBriefSendMinute: 8
  hotSellingSoldOutAlertSendMinute: 9
  deliveryMode: 'UAT_SANITIZED_AT_ALL'
  deliveryLedgerReady: boolean
  deliveryLedgerReasonCode: string | null
  webhookConfigured: boolean
  endpointSha256: string | null
  updatedAt: string | null
  lastDelivery: WeComDeliveryView | null
}

export interface WeComRepairBotConfigView {
  rowVersion: number
  enabled: boolean
  allowGlobalRepairActions: boolean
  credentialConfigured: boolean
  paired: boolean
  pairedUserCount: number
  pairedUserCapacity: 2
  hotelPairedUserCount: number
  hotelBindings: Array<{
    hotelId: string
    hotelCode: string
    displayName: string
    pairedUserCount: number
    pairedUserCapacity: number
    userFingerprints: string[]
  }>
  botIdFingerprint: string | null
  allowedUserFingerprint: string | null
  allowedUserFingerprints: string[]
  updatedAt: string | null
  connectionStatus:
    | 'DISABLED'
    | 'STARTING'
    | 'NOT_CONFIGURED'
    | 'CONNECTING'
    | 'AUTHENTICATED'
    | 'DISCONNECTED'
    | 'ERROR'
  connected: boolean
  lastAuthenticatedAt: string | null
  lastDisconnectedAt: string | null
  lastErrorCode: string | null
  pairing: {
    active: boolean
    expiresAt: string | null
    attemptsRemaining: number
    scope?: { type: 'GLOBAL' } | { type: 'HOTEL'; hotelId: string }
  }
}

export type WeComRepairBotCredentialUpdate =
  | { action: 'KEEP' }
  | { action: 'CLEAR' }
  | { action: 'REPLACE'; botId: string; secret: string }

export interface WeComRepairAdmin {
  memberId: string
  userId: string
  displayName: string
  nameSource: 'ADMIN_REMARK' | 'APPLICANT_PROVIDED' | 'UNSET'
  wecomName: string | null
  wecomNameMatch: 'LINKED_ACCOUNT' | 'EXACT_ACCOUNT' | 'UNMATCHED'
  role: 'STORE_MANAGER' | 'OPERATIONS_MANAGER'
  globalRecipient: boolean
  hotelIds: string[]
  hotels: Array<{ hotelId: string; hotelCode: string; displayName: string }>
  active: boolean
  activationStatus: 'ACTIVE' | 'PENDING' | 'REQUESTED' | 'REVOKED' | 'UNASSIGNED'
  registrationRequestedAt: string | null
  registrationCurrent: boolean
  pendingHotelIds: string[]
  identityReviewRequired: boolean
  pendingHotels: Array<{ hotelId: string; hotelCode: string; displayName: string }>
  preauthorizedAt: string | null
  activatedAt: string | null
  directoryUserId: string
  offboardingLinked: boolean
  boundAt: string | null
  revokedAt: string | null
  revokeReason: 'MANUAL' | 'MEMBER_DELETED' | 'MEMBER_DISABLED' | null
}

export interface WeComRepairAdminsView {
  rowVersion: number
  connected: boolean
  credentialConfigured: boolean
  members: WeComRepairAdmin[]
  directoryRead: {
    configured: boolean; enabled: boolean; corpId: string; memberCount: number
    lastSyncedAt: string | null; lastAttemptAt: string | null; lastErrorCode: string | null
    syncing: boolean; matchedCount: number; unmatchedCount: number
  }
  bindingApproval: {
    enabled: boolean
    approverMemberIds: string[]
    eligibleMemberIds: string[]
    maximumApprovers: number
    pendingCount: number
    requests: Array<{
      id: string; userId: string; claimedName: string; hotels: string
      status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED'
      createdAt: string; expiresAt: string; decidedAt: string | null; decidedBy: string | null
      cardCount: number; deliveredCount: number; deliveryUncertain: boolean
    }>
  }
  pairing: { active: boolean; expiresAt: string | null }
  hotels: Array<{ hotelId: string; hotelCode: string; displayName: string }>
  directory: {
    configured: boolean
    enabled: boolean
    corpId: string
    verifiedAt: string | null
    lastEventAt: string | null
    lastEventResult: 'REVOKED' | 'UPDATED' | 'UNMATCHED' | 'IGNORED' | null
    linkedCount: number
    unlinkedCount: number
    callbackPath: string
  }
  createdPairing?: { pairingCode: string; expiresAt: string; attemptsRemaining: number }
}

export type WeComRepairAdminCommand =
  | { action: 'SYNC_DIRECTORY_NAMES' }
  | { action: 'DIRECTORY_READ'; directoryReadUpdate: { action: 'DISABLE' }
      | { action: 'REPLACE'; corpId: string; appSecret: string } }
  | { action: 'APPROVE_REGISTRATION'; memberId: string; hotelIds: string[]; displayName: string;
      role: WeComRepairAdmin['role']; identityConfirmed: boolean }
  | { action: 'APPROVAL_CONFIG'; approvalEnabled: boolean; approverMemberIds: string[] }
  | { action: 'AUTHORIZE'; userId: string; hotelIds: string[]; displayName: string;
      role: WeComRepairAdmin['role']; directoryUserId: string; directoryIdentityConfirmed: boolean }
  | { action: 'PAIR'; hotelIds: string[]; displayName: string; role: WeComRepairAdmin['role'] }
  | { action: 'EDIT'; memberId: string; hotelIds: string[]; displayName: string;
      role: WeComRepairAdmin['role']; directoryUserId: string; directoryIdentityConfirmed: boolean }
  | { action: 'REVOKE'; memberId: string }
  | { action: 'DIRECTORY'; directoryUpdate: { action: 'DISABLE' }
      | { action: 'REPLACE'; corpId: string; token: string; encodingAesKey: string } }

export const repairAdminLabel = (member: Pick<WeComRepairAdmin, 'displayName' | 'wecomName' | 'nameSource'>) =>
  member.wecomName || (member.nameSource !== 'UNSET' ? member.displayName : '企微名称待匹配')

export function loadWeComRepairAdmins(): Promise<WeComRepairAdminsView> {
  return authenticatedRequest('/ota/wecom-repair-admins')
}

export function manageWeComRepairAdmins(
  command: WeComRepairAdminCommand, expectedRowVersion: number,
): Promise<WeComRepairAdminsView> {
  return postCommand('/ota/wecom-repair-admins', {
    ...command, expectedRowVersion, reasonCode: 'MANAGE_WECOM_REPAIR_ADMINS',
  })
}

export interface WeComRepairBotPairingView {
  pairingCode: string
  expiresAt: string
  attemptsRemaining: number
  hotelId: string
  hotelCode: string
  displayName: string
  pairedUserCount: number
  pairedUserCapacity: number
}

export type WeComWebhookUpdate =
  | { action: 'KEEP' }
  | { action: 'CLEAR' }
  | { action: 'REPLACE'; value: string }

export interface WeComConfigUpdate {
  groupRepairLinkEnabled: boolean
  broadcastStartHour: number
  broadcastQuietHour: number
  broadcastIntervalHours: BroadcastIntervalHours
  webhookUpdate: WeComWebhookUpdate
}

export interface TenantView {
  tenantId: string
  tenantCode: string
  displayName: string
  timezone: string
  status: string
  rowVersion: number
}

export interface HotelView {
  tenantId: string
  hotelId: string
  hotelCode: string
  displayName: string
  timezone: string
  lifecycleStatus: string
  collectionEnabled: boolean
  messageEnabled: false
  rowVersion: number
}

export interface ConnectorView {
  connectorId: string
  adapterCode: string
  sourceCode: string
  enabled: boolean
  fixtureScenarioCode: string
  pollIntervalMinutes: number
  rowVersion: number
  secret: {
    referenceConfigured: boolean
    referenceFingerprint?: string
    authorizationStatus?: string
    lastCheckedAt?: string
  }
}

export interface InventoryPoolView {
  inventoryPoolId: string
  physicalRoomTypeCode: string
  displayName: string
  physicalRoomCount: number
  rowVersion: number
}

export interface SellableProductView {
  productId: string
  connectorId: string
  sourceCode: string
  externalProductCode: string
  displayName: string
  mealPlanCode: 'ROOM_ONLY' | 'BREAKFAST_INCLUDED'
  rowVersion: number
}

export interface ProductMappingView {
  mappingVersionId: string
  productId: string
  inventoryPoolId: string
  validFrom: string
  validUntil?: string
  rowVersion: number
}

export interface RevenueTargetView {
  targetVersionId: string
  businessDate: string
  roomRevenueTarget: string
  targetAdr: string
  rowVersion: number
}

export interface PaceCurveView {
  paceCurveVersionId: string
  curveCode: string
  validFrom: string
  validUntil?: string
  points: Array<{
    cutoffLocalTime: string
    revenueProgressPercent: string
    soldProgressPercent: string
  }>
  rowVersion: number
}

export interface SimulationConfiguration {
  tenant: TenantView
  hotel: HotelView
  connectors: ConnectorView[]
  inventoryPools: InventoryPoolView[]
  products: SellableProductView[]
  productMappings: ProductMappingView[]
  targets: RevenueTargetView[]
  paceCurves: PaceCurveView[]
  simulationMode: boolean
  outboundDeliveryBlocked: boolean
}

export interface SimulationRunView {
  runId: string
  scenarioCode: string
  status: 'REQUESTED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED'
  fixedClockAt: string
  scheduledFor: string
  startedAt?: string
  completedAt?: string
  briefId?: string
  incidentIds?: string[]
  rowVersion: number
}

export interface SimulationHotelView {
  tenantId: string
  hotelId: string
  tenantCode: string
  tenantName: string
  hotelCode: string
  hotelName: string
  ownershipType: HotelOwnershipType
  pmsSystemCode: PmsSystemCode
  pmsSystemName: string
  timezone: string
  lifecycleStatus: string
  collectionEnabled: boolean
  messageEnabled: false
  configuredMockConnectors: number
  simulationOnly: boolean
  rowVersion: number
}

export type HotelOwnershipType = 'DIRECT' | 'NON_DIRECT'

export type PmsSystemCode =
  | 'MEITUAN_BIEYANGHONG'
  | 'LUOPAN_CLOUD'
  | 'YILIAN_CLOUD'
  | 'OTHER'

export interface PmsVendorOption {
  vendorKey: string
  pmsSystemCode: PmsSystemCode
  pmsSystemName: string
  displayName: string
  verificationStatus: 'SUPPORTED' | 'VERIFIED' | 'UNADAPTED'
  portalUrl?: string
}

export interface PmsVendorCatalog {
  tenantId: string
  vendors: PmsVendorOption[]
}

export interface SimulationHotelDirectory {
  coverage: string
  hotels: SimulationHotelView[]
  failedTenantIds: string[]
}

export interface CommandReceipt {
  commandId: string
  resourceId: string
  resultingRowVersion: number
  replayed: boolean
}

export interface HotelContext {
  tenantId: string
  hotelId: string
}

export function scopedPath(context: HotelContext, suffix: string): string {
  const tenantId = encodeURIComponent(context.tenantId)
  const hotelId = encodeURIComponent(context.hotelId)
  return `/ota/tenants/${tenantId}/hotels/${hotelId}${suffix}`
}

function requestId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `web-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

async function parseFailure(response: Response): Promise<string> {
  try {
    const body = await response.json() as { detail?: string; title?: string; code?: string }
    return body.detail ?? body.title ?? body.code ?? `请求失败（${response.status}）`
  } catch {
    return `请求失败（${response.status}）`
  }
}

export async function authenticatedRequest<T>(
  path: string,
  init: RequestInit = {},
  allowRefresh = true,
): Promise<T> {
  const session = getSession()
  if (!session) throw new Error('会话已失效，请重新登录')

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${session.accessToken}`,
      'X-Correlation-ID': requestId(),
      ...init.headers,
    },
  })

  if (response.status === 401 && allowRefresh) {
    try {
      const refreshed = await refreshSession()
      setSession(refreshed)
      return authenticatedRequest<T>(path, init, false)
    } catch (cause) {
      clearSession()
      throw cause
    }
  }
  if (!response.ok) throw new Error(await parseFailure(response))
  if (response.status === 204) return undefined as T
  const body = await response.json() as { data?: T }
  if (!Object.prototype.hasOwnProperty.call(body, 'data')) {
    throw new Error('服务响应缺少data字段')
  }
  return body.data as T
}

function writeHeaders(): HeadersInit {
  return {
    'Content-Type': 'application/json',
    'Idempotency-Key': requestId(),
  }
}

export function listAdapters(): Promise<AdapterSummary[]> {
  return authenticatedRequest('/ota/connector-adapters')
}

export type OtaCloudPlatformCode = 'CTRIP' | 'MEITUAN' | 'FLIGGY' | 'DOUYIN'

export interface OtaCloudAccountView {
  platformCode: OtaCloudPlatformCode
  enabled?: boolean
  credentialsConfigured?: boolean
  updatedAt?: string
  rowVersion?: number
}

export interface OtaCloudBrowserView {
  platformCode: OtaCloudPlatformCode
  label: string
  status: string
  sessionId: string | null
  nextSequence?: number | null
  controlledByOther?: boolean
  expiresAt?: string | null
  busy?: boolean
  lastErrorCode?: string | null
  progress?: { phase?: string } | null
  frame?: string
  binding?: { propertyName: string } | null
  fliggyTrafficEnabled?: boolean
  douyinOrdersEnabled?: boolean
  candidate?: { propertyName: string } | null
  latest?: {
    status: string
    completedAt?: string
    datasets: Record<string, unknown>
    sourceIssues?: Record<string, string>
  } | null
  lastAutomaticAttempt?: {
    slotKey: string
    attemptedAt: string
    finishedAt?: string
    status: 'RUNNING' | 'SUCCESS' | 'PARTIAL' | 'FAILED'
    errorCode?: string
    sources?: Record<string, { status: 'NOT_RUN' | 'CAPTURED_UNVERIFIED' | 'NO_SAMPLE' | 'SUCCESS' | 'SKIPPED_CURRENT' | 'PARTIAL' | 'FAILED'; errorCode?: string; updatedAt?: string }>
  } | null
  jointMetricsEnabled?: boolean
  peerMonitorEnabled?: boolean
  metricHistoryError?: boolean
  lastMetricAttempt?: {
    attemptedAt: string
    finishedAt?: string
    status: 'RUNNING' | 'SUCCESS' | 'PARTIAL' | 'FAILED' | 'RETRY' | 'WRITE_FAILED'
  } | null
  automationEnabled: boolean
  alertsEnabled: boolean
}
export function loadOtaCloudBrowsers(context: HotelContext, signal?: AbortSignal): Promise<OtaCloudBrowserView[]> {
  return authenticatedRequest(scopedPath(context, '/ota-cloud-browser'), { signal })
}

export type FliggyTrafficPeriod = 'TODAY' | 'YESTERDAY' | 'LAST_7_DAYS' | 'LAST_30_DAYS'
type FliggyConversionCode = 'BROWSE_CONVERSION' | 'BOOKING_CONVERSION'
type FliggyTrafficCode = FliggyConversionCode | 'LIST_EXPOSURE' | 'DETAIL_EXPOSURE' | 'ONLINE_BOOKING_PEOPLE'

export interface FliggyTrafficMetric<T extends FliggyTrafficCode = FliggyTrafficCode> {
  code: T
  own: number
  peer: number
}

export interface FliggyTrafficSample {
  version: 1
  nativeHotelId: string
  businessDate: string
  overview: {
    period: FliggyTrafficPeriod
    dataDate: string
    updatedAt: string | null
    metrics: FliggyTrafficMetric<FliggyConversionCode>[]
  }[]
  traffic: { dataDate: string; metrics: FliggyTrafficMetric[] } | null
  trend: { date: string; previousDate: string; own: number; peer: number; previous: number }[]
  interfaceUpdatedAt: string | null
}

export interface FliggyTrafficSnapshot {
  sample: FliggyTrafficSample
  importedAt: string
}

export interface FliggyTrafficBinding {
  nativeHotelId: string
  propertyName: string
  verifiedAt: string
}

export type FliggyTrafficView =
  | { state: 'VERIFIED'; binding: FliggyTrafficBinding; snapshot: FliggyTrafficSnapshot | null }
  | { state: 'NOT_CONFIGURED' | 'WAITING_FOR_BINDING'; binding: null; snapshot: null }

export function loadFliggyTraffic(context: HotelContext, signal?: AbortSignal): Promise<FliggyTrafficView> {
  return authenticatedRequest(scopedPath(context, '/fliggy-traffic'), { signal })
}

export function importFliggyTraffic(context: HotelContext, sample: unknown, signal?: AbortSignal): Promise<FliggyTrafficSnapshot> {
  return authenticatedRequest(scopedPath(context, '/fliggy-traffic'), {
    method: 'POST', headers: writeHeaders(), body: JSON.stringify(sample), signal,
  })
}

export function listOtaCloudAccounts(context: HotelContext, signal?: AbortSignal): Promise<OtaCloudAccountView[]> {
  return authenticatedRequest(scopedPath(context, '/ota-cloud-accounts'), { signal })
}
export function saveOtaCloudAccount(context: HotelContext, body: {
  action: 'upsert' | 'disable'; platformCode: OtaCloudPlatformCode; username?: string; password?: string;
  enabled?: boolean; expectedRowVersion: number
}, signal?: AbortSignal): Promise<unknown> {
  return authenticatedRequest(scopedPath(context, '/ota-cloud-accounts'), {
    method: 'POST', headers: writeHeaders(), body: JSON.stringify(body), signal,
  })
}
export function commandOtaCloudBrowser(context: HotelContext, body: {
  platformCode: OtaCloudPlatformCode; action: string; sessionId?: string; sequence?: number; input?: unknown
}, signal?: AbortSignal): Promise<OtaCloudBrowserView> {
  return authenticatedRequest(scopedPath(context, '/ota-cloud-browser'), {
    method: 'POST', headers: writeHeaders(), body: JSON.stringify(body), signal,
  })
}
export function fillOtaCloudLogin(context: HotelContext, platformCode: OtaCloudPlatformCode, sessionId: string): Promise<{
  status: string; loginFillStatus?: string; nextSequence?: number
}> {
  return authenticatedRequest(scopedPath(context, '/ota-cloud-browser'), {
    method: 'POST', headers: writeHeaders(), body: JSON.stringify({ platformCode, action: 'fill-login', sessionId }),
  })
}

export function listConnectorOnboardingTemplates(): Promise<ConnectorOnboardingTemplate[]> {
  return authenticatedRequest('/ota/connector-onboarding/templates')
}

export function loadConnectorOnboarding(
  context: HotelContext,
): Promise<ConnectorOnboardingView[]> {
  return authenticatedRequest(scopedPath(context, '/connector-onboarding'))
}

export function loadConnectorContractAdmissions(
  context: HotelContext,
): Promise<ConnectorContractAdmissionView[]> {
  return authenticatedRequest(
    scopedPath(context, '/connector-contract-admissions'),
  )
}

export function upsertConnectorOnboarding(
  context: HotelContext,
  input: ConnectorOnboardingInput,
): Promise<CommandReceipt> {
  const { connectorId, ...body } = input
  return postCommand(
    scopedPath(
      context,
      `/connector-onboarding/${encodeURIComponent(connectorId)}`,
    ),
    body,
  )
}

function browserAuthorizationAttemptPath(
  context: HotelContext,
  connectorId: string,
  authorizationAttemptId?: string,
  action?: 'confirm' | 'cancel' | 'reauthenticate',
): string {
  const attemptSuffix = authorizationAttemptId
    ? `/${encodeURIComponent(authorizationAttemptId)}`
    : ''
  const actionSuffix = action ? `/${action}` : ''
  return scopedPath(
    context,
    `/connector-onboarding/${encodeURIComponent(connectorId)}`
      + `/browser-authorization-attempts${attemptSuffix}${actionSuffix}`,
  )
}

function requireOfflineRehearsalBoundary(
  view: BrowserAuthorizationRehearsalView,
): BrowserAuthorizationRehearsalView {
  const allowedStates: BrowserAuthorizationRehearsalStatus[] = [
    'WAITING_FOR_OPERATOR',
    'OFFLINE_REHEARSAL_COMPLETE',
    'CANCELLED',
    'EXPIRED',
    'FAILED',
  ]
  if (
    view.mode !== 'OFFLINE_REHEARSAL'
    || !allowedStates.includes(view.state)
    || view.authorizationState !== 'AUTH_REQUIRED'
    || view.runtimeBlocked !== true
    || view.pmsConnected !== false
    || view.browserStarted !== false
    || view.credentialsRead !== false
  ) {
    throw new Error('离线授权演练响应违反安全边界，已拒绝展示')
  }
  return view
}

export function startBrowserAuthorizationRehearsal(
  context: HotelContext,
  connectorId: string,
  expectedConfigVersion: number,
  reasonCode: string,
): Promise<BrowserAuthorizationRehearsalView> {
  return postCommand<BrowserAuthorizationRehearsalView>(
    browserAuthorizationAttemptPath(context, connectorId),
    { expectedConfigVersion, reasonCode },
  ).then(requireOfflineRehearsalBoundary)
}

export function loadLatestBrowserAuthorizationRehearsal(
  context: HotelContext,
  connectorId: string,
): Promise<BrowserAuthorizationRehearsalView | null> {
  return authenticatedRequest<BrowserAuthorizationRehearsalView | null>(
    browserAuthorizationAttemptPath(context, connectorId),
  ).then((view) => view === null
    ? null
    : requireOfflineRehearsalBoundary(view))
}

export function loadBrowserAuthorizationRehearsal(
  context: HotelContext,
  connectorId: string,
  authorizationAttemptId: string,
): Promise<BrowserAuthorizationRehearsalView> {
  return authenticatedRequest<BrowserAuthorizationRehearsalView>(
    browserAuthorizationAttemptPath(
      context,
      connectorId,
      authorizationAttemptId,
    ),
  ).then(requireOfflineRehearsalBoundary)
}

function transitionBrowserAuthorizationRehearsal(
  context: HotelContext,
  connectorId: string,
  authorizationAttemptId: string,
  action: 'confirm' | 'cancel' | 'reauthenticate',
  expectedRowVersion: number,
  reasonCode: string,
): Promise<BrowserAuthorizationRehearsalView> {
  return postCommand<BrowserAuthorizationRehearsalView>(
    browserAuthorizationAttemptPath(
      context,
      connectorId,
      authorizationAttemptId,
      action,
    ),
    { expectedRowVersion, reasonCode },
  ).then(requireOfflineRehearsalBoundary)
}

export function confirmBrowserAuthorizationRehearsal(
  context: HotelContext,
  connectorId: string,
  authorizationAttemptId: string,
  expectedRowVersion: number,
  reasonCode: string,
): Promise<BrowserAuthorizationRehearsalView> {
  return transitionBrowserAuthorizationRehearsal(
    context,
    connectorId,
    authorizationAttemptId,
    'confirm',
    expectedRowVersion,
    reasonCode,
  )
}

export function cancelBrowserAuthorizationRehearsal(
  context: HotelContext,
  connectorId: string,
  authorizationAttemptId: string,
  expectedRowVersion: number,
  reasonCode: string,
): Promise<BrowserAuthorizationRehearsalView> {
  return transitionBrowserAuthorizationRehearsal(
    context,
    connectorId,
    authorizationAttemptId,
    'cancel',
    expectedRowVersion,
    reasonCode,
  )
}

export function reauthenticateBrowserAuthorizationRehearsal(
  context: HotelContext,
  connectorId: string,
  authorizationAttemptId: string,
  expectedRowVersion: number,
  reasonCode: string,
): Promise<BrowserAuthorizationRehearsalView> {
  return transitionBrowserAuthorizationRehearsal(
    context,
    connectorId,
    authorizationAttemptId,
    'reauthenticate',
    expectedRowVersion,
    reasonCode,
  )
}

export function loadConfiguration(context: HotelContext): Promise<SimulationConfiguration> {
  return authenticatedRequest(scopedPath(context, '/configuration'))
}

export function loadReportSources(
  context: HotelContext,
): Promise<ReportSourceView[]> {
  return authenticatedRequest(scopedPath(context, '/report-sources'))
}

export function saveReportSources(
  context: HotelContext,
  sources: ReportSourceInput[],
  reasonCode: string,
): Promise<CommandReceipt> {
  return postCommand(scopedPath(context, '/report-sources'), {
    sources,
    reasonCode,
  })
}

export function loadPmsLoginConfig(
  context: HotelContext,
): Promise<PmsLoginConfigView> {
  return authenticatedRequest(scopedPath(context, '/pms-login-config'))
}

export function loadGoldenSwanLogin(context: HotelContext): Promise<GoldenSwanLoginView> {
  return authenticatedRequest(scopedPath(context, '/golden-swan-login'))
}

export function issueGoldenSwanMobileRepairLink(context: HotelContext): Promise<GoldenSwanMobileRepairLinkView> {
  return postCommand(scopedPath(context, '/golden-swan-login'), {
    action: 'ISSUE_MOBILE_LINK', reasonCode: 'ISSUE_GOLDEN_SWAN_MOBILE_REPAIR',
  })
}

export function prepareGoldenSwanLogin(context: HotelContext, expectedChallengeId?: string): Promise<GoldenSwanLoginView> {
  return postCommand(scopedPath(context, '/golden-swan-login'), {
    action: 'PREPARE', reasonCode: 'PREPARE_GOLDEN_SWAN_LOGIN',
    ...(expectedChallengeId ? { refresh: true, expectedChallengeId } : {}),
  })
}

export function submitGoldenSwanLogin(
  context: HotelContext,
  challengeId: string,
  captcha: string,
): Promise<GoldenSwanLoginView> {
  return postCommand(scopedPath(context, '/golden-swan-login'), {
    action: 'SUBMIT', challengeId, captcha, reasonCode: 'SUBMIT_GOLDEN_SWAN_LOGIN',
  })
}

export function loadPmsVendorTemplate(context: HotelContext): Promise<PmsVendorTemplateView> {
  return authenticatedRequest(scopedPath(context, '/pms-vendor-template'))
}

export function applyPmsVendorTemplate(
  context: HotelContext,
  templateVersion: string,
  sourcesSignature: string,
): Promise<PmsVendorTemplateView> {
  return postCommand(scopedPath(context, '/pms-vendor-template'), {
    templateVersion,
    sourcesSignature,
    reasonCode: 'APPLY_PMS_VENDOR_TEMPLATE',
  })
}

export function loadZhuzheShadowStatus(
  context: HotelContext,
  options: { signal?: AbortSignal } = {},
): Promise<ZhuzheShadowStatusView> {
  return authenticatedRequest(scopedPath(context, '/zhuzhe-shadow-status'), {
    signal: options.signal,
  })
}

export function triggerZhuzheShadowCollection(
  context: HotelContext,
  options: { signal?: AbortSignal } = {},
): Promise<{ request: ZhuzheShadowRequestView }> {
  return postCommand(scopedPath(context, '/zhuzhe-shadow-requests'), {
    reasonCode: 'MANUAL_ZHUZHE_SHADOW_REFRESH',
  }, options)
}

export function savePmsLoginConfig(
  context: HotelContext,
  credentialUpdate: PmsLoginCredentialUpdate,
): Promise<PmsLoginConfigView> {
  return postCommand(scopedPath(context, '/pms-login-config'), {
    credentialUpdate,
    reasonCode: 'UPDATE_PMS_LOGIN_CREDENTIALS',
  })
}

export function loadYilianCloudRepair(
  context: HotelContext,
): Promise<YilianCloudRepairView> {
  return authenticatedRequest(scopedPath(context, '/yilian-cloud-repair'))
}

export function triggerYilianCloudRepair(
  context: HotelContext,
): Promise<YilianCloudRepairView> {
  return postCommand(scopedPath(context, '/yilian-cloud-repair'), {
    reasonCode: 'TRIGGER_YILIAN_CLOUD_REAUTH',
  })
}

export function validateAndUpdatePmsCookie(
  context: HotelContext,
  cookieHeader: string,
  initialStoreBinding?: PmsInitialStoreBinding,
): Promise<PmsCookieValidationView> {
  return postCommand(scopedPath(context, '/pms-cookie-validation'), {
    cookieHeader,
    ...(initialStoreBinding ? { initialStoreBinding } : {}),
    reasonCode: 'VALIDATE_AND_UPDATE_PMS_COOKIE',
  })
}

export function loadPmsCookieBindingStatus(context: HotelContext): Promise<PmsCookieBindingStatusView> {
  return authenticatedRequest(scopedPath(context, '/pms-cookie-validation'))
}

export function loadLuopanBrowserConfig(
  context: HotelContext,
): Promise<LuopanBrowserConfigView> {
  return authenticatedRequest(
    scopedPath(context, '/luopan-browser-config'),
  )
}

export function saveLuopanBrowserConfig(
  context: HotelContext,
  input: {
    enabled: boolean
    profileRef: string
    rowVersion: number
  },
): Promise<LuopanBrowserConfigView> {
  return postCommand(
    scopedPath(context, '/luopan-browser-config'),
    {
      ...input,
      reasonCode: 'UPDATE_LUOPAN_BROWSER_CONFIG',
    },
  )
}

export function validateLuopanBrowserConfig(
  context: HotelContext,
): Promise<LuopanBrowserConfigView> {
  return postCommand(
    scopedPath(context, '/luopan-browser-session-validations'),
    {
      reasonCode: 'VALIDATE_LUOPAN_BROWSER_SESSION',
    },
  )
}

export function loadLuopanBrowserRepair(
  context: HotelContext,
): Promise<LuopanBrowserRepairView> {
  return authenticatedRequest(
    scopedPath(context, '/luopan-browser-repair'),
  )
}

export function validateLuopanBrowserRepair(
  context: HotelContext,
): Promise<LuopanBrowserRepairView> {
  return postCommand(
    scopedPath(context, '/luopan-browser-session-validations'),
    {
      reasonCode: 'VALIDATE_LUOPAN_BROWSER_SESSION',
    },
  )
}

export function startLuopanQuickRepair(
  context: HotelContext,
): Promise<LuopanBrowserRepairView> {
  return postCommand(
    scopedPath(context, '/luopan-quick-repair'),
    { reasonCode: 'START_LUOPAN_QUICK_REPAIR' },
  )
}

export function submitLuopanQuickRepairCaptcha(
  context: HotelContext,
  captcha: string,
): Promise<LuopanBrowserRepairView> {
  return postCommand(
    scopedPath(context, '/luopan-quick-repair/submissions'),
    {
      captcha,
      reasonCode: 'SUBMIT_LUOPAN_QUICK_REPAIR_CAPTCHA',
    },
  )
}

export function loadOtaSources(
  context: HotelContext,
): Promise<OtaSourceView[]> {
  return authenticatedRequest(scopedPath(context, '/ota-sources'))
}

export function saveOtaSources(
  context: HotelContext,
  sources: OtaSourceInput[],
  deletedSources: Array<{
    sourceId: string
    expectedRowVersion: number
  }> = [],
): Promise<OtaSourceView[]> {
  return postCommand<OtaSourceView[]>(
    scopedPath(context, '/ota-sources'),
    {
      sources,
      deletedSources,
      reasonCode: 'UPDATE_OTA_SOURCE_CONFIG',
    },
  )
}

export function refreshOtaSource(
  context: HotelContext,
  sourceId: string,
  options: { signal?: AbortSignal } = {},
): Promise<OtaSourceView> {
  return postCommand<OtaSourceView>(
    scopedPath(context, '/ota-source-refreshes'),
    {
      sourceId,
      reasonCode: 'MANUAL_OTA_SOURCE_REFRESH',
    },
    options,
  )
}

export function loadOtaControlledLogins(
  context: HotelContext,
): Promise<OtaControlledLoginProfile[]> {
  return authenticatedRequest(scopedPath(context, '/ota-controlled-logins'))
}

export function startOtaControlledLogin(
  context: HotelContext,
  platformCode: 'FLIGGY',
  options: { signal?: AbortSignal } = {},
): Promise<OtaControlledLoginResult> {
  return postCommand<OtaControlledLoginResult>(
    scopedPath(context, '/ota-controlled-logins'),
    {
      platformCode,
      reasonCode: 'MANUAL_OTA_CONTROLLED_LOGIN',
    },
    options,
  )
}

export function submitOtaControlledLoginVerification(
  context: HotelContext,
  platformCode: 'FLIGGY',
  attemptId: string,
  answer: string,
  options: { signal?: AbortSignal } = {},
): Promise<OtaControlledLoginResult> {
  return postCommand<OtaControlledLoginResult>(
    scopedPath(context, '/ota-controlled-login-verifications'),
    {
      platformCode,
      attemptId,
      answer,
      reasonCode: 'SUBMIT_OTA_LOGIN_VERIFICATION',
    },
    options,
  )
}

export function postCommand<T>(
  path: string,
  body: Record<string, unknown>,
  options: { signal?: AbortSignal } = {},
): Promise<T> {
  return authenticatedRequest(path, {
    method: 'POST',
    headers: writeHeaders(),
    body: JSON.stringify(body),
    signal: options.signal,
  })
}

export function updateHotel(
  context: HotelContext,
  hotel: HotelView,
  reasonCode: string,
): Promise<CommandReceipt> {
  return postCommand(scopedPath(context, '/configuration/hotel'), {
    expectedRowVersion: hotel.rowVersion,
    reasonCode,
    hotelCode: hotel.hotelCode,
    displayName: hotel.displayName,
    timezone: hotel.timezone,
    lifecycleStatus: hotel.lifecycleStatus,
    collectionEnabled: hotel.collectionEnabled,
    messageEnabled: false,
  })
}

export function upsertConnector(
  context: HotelContext,
  connector: Omit<ConnectorView, 'secret'>,
  reasonCode: string,
): Promise<CommandReceipt> {
  return postCommand(scopedPath(context, `/configuration/connectors/${encodeURIComponent(connector.connectorId)}`), {
    expectedRowVersion: connector.rowVersion,
    reasonCode,
    adapterCode: connector.adapterCode,
    sourceCode: connector.sourceCode,
    enabled: connector.enabled,
    fixtureScenarioCode: connector.fixtureScenarioCode,
    pollIntervalMinutes: connector.pollIntervalMinutes,
  })
}

export function upsertInventoryPool(
  context: HotelContext,
  pool: InventoryPoolView,
  reasonCode: string,
): Promise<CommandReceipt> {
  return postCommand(scopedPath(context, `/configuration/inventory-pools/${encodeURIComponent(pool.inventoryPoolId)}`), {
    expectedRowVersion: pool.rowVersion,
    reasonCode,
    physicalRoomTypeCode: pool.physicalRoomTypeCode,
    displayName: pool.displayName,
    physicalRoomCount: pool.physicalRoomCount,
  })
}

export function upsertProduct(
  context: HotelContext,
  product: SellableProductView,
  reasonCode: string,
): Promise<CommandReceipt> {
  return postCommand(scopedPath(context, `/configuration/products/${encodeURIComponent(product.productId)}`), {
    expectedRowVersion: product.rowVersion,
    reasonCode,
    connectorId: product.connectorId,
    sourceCode: product.sourceCode,
    externalProductCode: product.externalProductCode,
    displayName: product.displayName,
    mealPlanCode: product.mealPlanCode,
  })
}

export function upsertProductMapping(
  context: HotelContext,
  mapping: ProductMappingView,
  reasonCode: string,
): Promise<CommandReceipt> {
  return postCommand(scopedPath(context, `/configuration/product-mappings/${encodeURIComponent(mapping.mappingVersionId)}`), {
    expectedRowVersion: mapping.rowVersion,
    reasonCode,
    productId: mapping.productId,
    inventoryPoolId: mapping.inventoryPoolId,
  })
}

export function upsertRevenueTarget(
  context: HotelContext,
  target: RevenueTargetView,
  reasonCode: string,
): Promise<CommandReceipt> {
  return postCommand(scopedPath(context, `/configuration/targets/${encodeURIComponent(target.targetVersionId)}`), {
    expectedRowVersion: target.rowVersion,
    reasonCode,
    businessDate: target.businessDate,
    roomRevenueTarget: target.roomRevenueTarget,
    targetAdr: target.targetAdr,
  })
}

export function upsertPaceCurve(
  context: HotelContext,
  curve: PaceCurveView,
  reasonCode: string,
): Promise<CommandReceipt> {
  return postCommand(scopedPath(context, `/configuration/pace-curves/${encodeURIComponent(curve.paceCurveVersionId)}`), {
    expectedRowVersion: curve.rowVersion,
    reasonCode,
    curveCode: curve.curveCode,
    validFrom: curve.validFrom,
    validUntil: curve.validUntil,
    points: curve.points,
  })
}

export function listSimulationHotels(): Promise<SimulationHotelDirectory> {
  return authenticatedRequest('/ota/simulation/hotels')
}

export function listPmsVendors(tenantId?: string): Promise<PmsVendorCatalog> {
  return authenticatedRequest(`/ota/pms-vendors${tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : ''}`)
}

export function loadPmsSystem(context: HotelContext): Promise<SimulationHotelView> {
  return authenticatedRequest(scopedPath(context, '/pms-system'))
}

export function renameHotel(context: HotelContext, hotelName: string, expectedRowVersion: number): Promise<SimulationHotelView> {
  return postCommand(scopedPath(context, '/display-name'), { hotelName, expectedRowVersion })
}

export function deleteHotel(context: HotelContext, input: {
  expectedRowVersion: number
  confirmHotelCode: string
}): Promise<{ hotelId: string; deletedAt: string; resultingRowVersion: number }> {
  return postCommand(scopedPath(context, '/lifecycle/delete'), {
    ...input,
    confirmDelete: true,
    reasonCode: 'DELETE_HOTEL_FROM_CONSOLE',
  })
}

export function changePmsSystem(context: HotelContext, input: {
  pmsSystemCode: PmsSystemCode
  pmsSystemName?: string
  expectedRowVersion: number
}): Promise<SimulationHotelView> {
  return postCommand(scopedPath(context, '/pms-system'), {
    ...input,
    confirmChange: true,
    reasonCode: 'CHANGE_HOTEL_PMS_SYSTEM',
  })
}

export function initializeSimulationHotel(input: {
  hotelDisplayName: string
  ownershipType: HotelOwnershipType
  pmsSystemCode: PmsSystemCode
  pmsSystemName?: string
  pmsUsername?: string
  pmsPassword?: string
  pmsAuthMode?: PmsAuthMode
  pmsPortalUrl?: string
  pmsCookie?: string
  timezone: string
  reasonCode: string
}): Promise<CommandReceipt> {
  return postCommand('/ota/simulation/hotels', {
    ...input,
    expectedRowVersion: 0,
  })
}

export function loadMonitor(context: HotelContext): Promise<MonitorView> {
  return authenticatedRequest(scopedPath(context, '/monitor'))
}

export function loadBusinessDayControl(
  context: HotelContext,
): Promise<BusinessDayControlView> {
  return authenticatedRequest(scopedPath(context, '/business-day-control'))
}

export function saveBusinessDayControl(
  context: HotelContext,
  businessDate: string,
): Promise<BusinessDayControlView> {
  return postCommand<BusinessDayControlView>(
    scopedPath(context, '/business-day-control'),
    {
      businessDate,
      reasonCode: 'CONFIRM_PMS_BUSINESS_DAY',
    },
  )
}

export function loadHotSellingRoomTypes(
  context: HotelContext,
): Promise<HotSellingRoomTypeConfigView> {
  return authenticatedRequest(
    scopedPath(context, '/hot-selling-room-types'),
  )
}

export function saveHotSellingRoomTypes(
  context: HotelContext,
  roomTypeCodes: string[],
  expectedRowVersion: number,
): Promise<HotSellingRoomTypeConfigView> {
  return postCommand<HotSellingRoomTypeConfigView>(
    scopedPath(context, '/hot-selling-room-types'),
    {
      roomTypeCodes,
      expectedRowVersion,
      reasonCode: 'UPDATE_HOT_SELLING_ROOM_TYPES',
    },
  )
}

export function loadRoomTypeConfiguration(
  context: HotelContext,
): Promise<RoomTypeConfigurationView> {
  return authenticatedRequest(
    scopedPath(context, '/room-type-configuration'),
  )
}

export function saveRoomTypeConfiguration(
  context: HotelContext,
  input: {
    expectedRowVersion: number
    mappings: RoomTypeMappingView[]
    hotSellingRoomTypeCodes: string[]
  },
): Promise<RoomTypeConfigurationView> {
  return postCommand<RoomTypeConfigurationView>(
    scopedPath(context, '/room-type-configuration'),
    {
      ...input,
      reasonCode: 'UPDATE_ROOM_TYPE_CONFIGURATION',
    },
  )
}

export function triggerLiveCollection(
  context: HotelContext,
): Promise<LiveCollectionRunView> {
  return postCommand<LiveCollectionRunView>(
    scopedPath(context, '/live-collection-runs'),
    { reasonCode: 'MANUAL_LIVE_COLLECTION' },
  )
}

export function verifyBieyanghongForecast(
  context: HotelContext, expectedRowVersion: number, expectedSourcesSignature: string,
): Promise<LiveCollectionRunView> {
  return postCommand(scopedPath(context, '/live-collection-runs'), {
    reasonCode: 'VERIFY_BIEYANGHONG_FORECAST', expectedRowVersion, expectedSourcesSignature,
  })
}

export function loadBriefs(context: HotelContext): Promise<BriefView[]> {
  return authenticatedRequest(scopedPath(context, '/briefs'))
}

export function loadIncidents(context: HotelContext): Promise<IncidentView[]> {
  return authenticatedRequest(scopedPath(context, '/incidents'))
}

export function loadOutboxPreview(context: HotelContext): Promise<OutboxPreview[]> {
  return authenticatedRequest(scopedPath(context, '/outbox-preview'))
}

export function loadWeComConfig(
  context: HotelContext,
): Promise<WeComConfigView> {
  return authenticatedRequest(scopedPath(context, '/wecom-config'))
}

export function loadWeComRepairBotConfig(
  context: HotelContext,
): Promise<WeComRepairBotConfigView> {
  return authenticatedRequest(
    scopedPath(context, '/wecom-repair-bot-config'),
  )
}

export function loadGlobalWeComRepairBotConfig(): Promise<WeComRepairBotConfigView> {
  return authenticatedRequest('/ota/wecom-repair-bot-config')
}

export function saveWeComRepairBotConfig(
  enabled: boolean,
  allowGlobalRepairActions: boolean,
  credentialUpdate: WeComRepairBotCredentialUpdate,
  expectedRowVersion: number,
): Promise<WeComRepairBotConfigView> {
  return postCommand<WeComRepairBotConfigView>(
    '/ota/wecom-repair-bot-config',
    {
      enabled,
      allowGlobalRepairActions,
      credentialUpdate,
      expectedRowVersion,
      reasonCode: 'UPDATE_WECOM_REPAIR_BOT_CONFIG',
    },
  )
}

export function startWeComRepairBotPairing(
  context: HotelContext,
): Promise<WeComRepairBotPairingView> {
  return postCommand<WeComRepairBotPairingView>(
    scopedPath(context, '/wecom-repair-bot-pairing'),
    { reasonCode: 'START_WECOM_REPAIR_BOT_PAIRING' },
  )
}

export function saveWeComConfig(
  context: HotelContext,
  input: WeComConfigUpdate,
): Promise<WeComConfigView> {
  return postCommand<WeComConfigView>(
    scopedPath(context, '/wecom-config'),
    {
      ...input,
      enabled: input.broadcastIntervalHours > 0,
      reasonCode: 'UPDATE_WECOM_UAT_AUTOMATION',
    },
  )
}

export function sendWeComTestSuite(
  context: HotelContext,
  expectedEndpointSha256: string,
): Promise<WeComTestSuiteView> {
  return postCommand<WeComTestSuiteView>(
    scopedPath(context, '/wecom-test-suite-deliveries'),
    {
      confirmRealWeComSend: true,
      expectedEndpointSha256,
      reasonCode: 'SEND_WECOM_UAT_TEST_SUITE',
    },
  )
}

export function replayLatestWeComBrief(
  context: HotelContext,
  expectedCollectionRunId: string,
  operationKey: string,
): Promise<WeComManualReplayView> {
  return postCommand<WeComManualReplayView>(
    scopedPath(context, '/wecom-manual-replay-deliveries'),
    {
      expectedCollectionRunId,
      operationKey,
      reasonCode: 'MANUAL_REPLAY_LATEST_COMPLETE',
    },
  )
}

export function retryHotSellingSoldOutAlert(
  context: HotelContext,
  expectedDeliveryId: string,
  operationKey: string,
): Promise<WeComHotSellingRetryView> {
  return postCommand<WeComHotSellingRetryView>(
    scopedPath(context, '/wecom-hot-selling-retry-deliveries'),
    {
      expectedDeliveryId,
      operationKey,
      reasonCode: 'RETRY_HOT_SELLING_SOLD_OUT',
    },
  )
}

export function triggerSimulationRun(
  context: HotelContext,
  scenarioCode: 'BASELINE' | 'INVENTORY_MISMATCH' | 'SOURCE_UNAVAILABLE' | 'LATE_BRIEF_REPLAY',
): Promise<SimulationRunView> {
  return postCommand<CommandReceipt>(scopedPath(context, '/simulation-runs'), {
    scenarioCode,
    expectedRowVersion: 0,
    reasonCode: 'RUN_SPRINT1_SIMULATION',
  }).then((receipt) => authenticatedRequest(
    scopedPath(context, `/simulation-runs/${encodeURIComponent(receipt.resourceId)}`),
  ))
}
