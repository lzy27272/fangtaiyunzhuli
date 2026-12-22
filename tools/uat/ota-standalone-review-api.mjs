#!/usr/bin/env node

import { createServer } from 'node:http'
import {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { createConnection } from 'node:net'
import { dirname, extname, join, resolve, sep } from 'node:path'
import {
  decryptCookie,
  encryptCookie,
} from './report-source-cookie-crypto.mjs'
import {
  loadZhuzhe016ShadowStatus,
  zhuzhe016ShadowStatusPath,
} from './zhuzhe-016-shadow-status.mjs'
import {
  loadZhuzhe016ShadowRequest,
  queueZhuzhe016ShadowRequest,
  zhuzhe016ShadowRequestPaths,
} from './zhuzhe-016-shadow-request.mjs'
import {
  createZhuzhe016WeComPayloads,
  selectZhuzhe016WeComScheduledCandidate,
  zhuzhe016WeComForecastSnapshot,
  zhuzhe016WeComSnapshot,
} from './zhuzhe-016-wecom-brief.mjs'
import { createZhuzhe016FutureWeComPayloads } from './zhuzhe-016-wecom-future.mjs'
import { createGoldenSwanLoginManager } from './golden-swan-login.mjs'
import { createGoldenSwanMobileRepair } from './golden-swan-mobile-repair.mjs'
import { createGoldenSwanWeComRepair, resolveGoldenSwanCaptchaTarget } from './golden-swan-wecom-repair.mjs'
import { renderGoldenSwanMobileRepairPage, renderGoldenSwanMobileRepairClientScript } from './golden-swan-mobile-repair-page.mjs'
import { collectGoldenSwanOrders } from './golden-swan-orders.mjs'
import { isZhuzheCloudHotel, parseZhuzheCloudContext, readZhuzheCloudText, ZHUZHE_CLOUD_VENDOR_KEY } from './zhuzhe-cloud-cookie-collector.mjs'
import { collectZhuzheCloudSnapshot, defaultZhuzheCloudSources } from './zhuzhe-cloud-snapshot.mjs'
import {
  collectGoldenSwanReports,
  goldenSwanStoreFor,
  goldenSwanRepairCollection,
  isGoldenSwanHotel,
  normalizeGoldenSwanTicket,
} from './golden-swan-collector.mjs'
import {
  applyPmsVendorReportTemplate,
  pmsReportSourceProof,
  pmsVendorCatalog,
  pmsVendorReportTemplate,
} from './pms-vendor-template.mjs'
import { createReviewAuthStore } from './review-auth-store.mjs'
import { createOtaCloudAccountStore } from './ota-cloud-account-store.mjs'
import { CLOUD_FORECAST_ACTOR_ID, cloudScopesForHotel, cloudError } from './ota-cloud-browser-policy.mjs'
import { validateFliggyTrafficSample } from './fliggy-traffic-sample.mjs'
import { fliggyTrafficBindingFor } from './fliggy-traffic-bindings.mjs'
import { cloudBrowserRequest } from './ota-cloud-browser-client.mjs'
import { circleEligibility, createCircleSchedule, emptyCircle, latestCircleDay } from './ota-ctrip-competition.mjs'
import { createOperations } from './operations/service.mjs'
import { collectMeituanLoginReview, isMeituanLoginReviewSource } from './meituan-login-review.mjs'
import { createHourlyForecastPilot, createHourlyWeatherReader, HOURLY_FORECAST_HOTEL_ID,
  HOURLY_FORECAST_TENANT_ID, verifiedMeituanDayClose } from './ota-hourly-forecast-pilot.mjs'
import { projectHourlyPmsByStayDate } from './ota-hourly-pms-evidence.mjs'
import { createBrowseShadowTrial } from './ota-browse-shadow-trial.mjs'
import { collectOtaSource } from './ota-source-collector.mjs'
import {
  mergeRoomTypeCatalogs,
  mergeRoomTypeCatalogsPreserving,
  normalizeStoredRoomTypeMappings,
  validateRoomTypeMappings,
} from './room-type-catalog.mjs'
import {
  builtInFliggyEndpointUrl,
  fliggyBuiltInFallbackSource,
  sanitizeFliggyEndpointUrl,
} from './fliggy-source-collector.mjs'
import {
  fliggyControlledLoginPolicy,
  fliggyCookieHeaderForHost,
  fliggyLoginRateLimitState,
  fliggyMtopTokenAvailable,
  startFliggyControlledLogin,
  withFliggyControlledLoginTimeout,
} from './fliggy-controlled-login.mjs'
import {
  pairOtaReviewAndOrderSources,
} from './ota-review-order-pairing.mjs'
import {
  OTA_DEFAULT_POLL_INTERVAL_MINUTES,
  OTA_POLL_INTERVAL_OPTIONS_MINUTES,
  otaSourcePollingDue,
  otaSourceSchedulerReady,
} from './ota-source-schedule.mjs'
import {
  collectLuopanControlledBrowser,
  validateLuopanBrowserSession,
} from './luopan-controlled-browser-collector.mjs'
import {
  normalizeLuopanSessionState,
} from './luopan-session-state.mjs'
import { startLuopanAssistedLogin } from './luopan-assisted-login.mjs'
import {
  createLuopanRepairChallengeStore,
  luopanRepairLink,
  validateLuopanRepairPublicBaseUrl,
} from './luopan-repair-challenge.mjs'
import {
  renderLuopanRepairClientScript,
  renderLuopanRepairPage,
} from './luopan-repair-page.mjs'
import { startBieyanghongAssistedLogin } from './bieyanghong-assisted-login.mjs'
import {
  bieyanghongBrowserBrokerConfig,
  bieyanghongBrowserBrokerReady,
  startBieyanghongBrokeredLogin,
} from './bieyanghong-browser-broker-client.mjs'
import {
  bieyanghongRepairLink,
  createBieyanghongRepairChallengeStore,
  validateBieyanghongRepairPublicBaseUrl,
} from './bieyanghong-repair-challenge.mjs'
import {
  renderBieyanghongOfficialLoginClientScript,
  renderBieyanghongOfficialLoginPage,
  renderBieyanghongRepairClientScript,
  renderBieyanghongRepairPage,
} from './bieyanghong-repair-page.mjs'
import {
  BIEYANGHONG_RECOVERY_HOTEL_CODES,
  normalizeBieyanghongRecoveryRequest,
  recoveryDeliveryDecision,
  resolveBieyanghongRecoveryTargets,
  safeBieyanghongRecoveryReason,
} from './bieyanghong-targeted-recovery.mjs'
import {
  appendAndPersistSnapshot,
  collectLiveReports,
  loadSnapshotStore,
  monitorFromSnapshot,
} from './live-report-collector.mjs'
import {
  ANALYTICS_RETENTION_POLICY,
  createAnalyticsRetentionStore,
} from './analytics-retention.mjs'
import { createOccupancyReviewService, shanghaiDate as forecastBusinessDate, validDate as validForecastDate } from './occupancy-review.mjs'
import { createStoreForecastService } from './ota-store-forecast.mjs'
import {
  normalizeBieyanghongCookieHeader,
  validateBieyanghongCookieAccess,
} from './bieyanghong-cookie-validation.mjs'
import {
  BIEYANGHONG_FORECAST_ENDPOINT, defaultBieyanghongReportSources as defaultReportSources, bieyanghongForecastSetupCandidate,
  bieyanghongForecastSetupView, bieyanghongForecastSignature, bieyanghongReportProgress, prepareBieyanghongForecastSources,
  safeBieyanghongForecastSetupError, createBieyanghongForecastSetupScheduler, bieyanghongForecastRepairTickAllowed,
} from './bieyanghong-forecast-autoconfig.mjs'
import {
  collectYilianCloudReports,
} from './yilian-cloud-collector.mjs'
import {
  startYilianPasswordLogin,
  YILIAN_LOGIN_URL,
} from './yilian-assisted-login.mjs'
import {
  buildStoreRepairConsoleUrl,
  pmsRepairIncidentFor,
  pmsRepairNoticeContent,
  pmsRepairNoticeMessageKey,
  yilianPmsRepairGuidance,
} from './pms-repair-alert.mjs'
import {
  createTrustedDeviceIntakeStore,
  readApprovedTrustedDevicePmsHotelId,
  stableJson,
  TRUSTED_DEVICE_PILOT_HOTEL_CODE,
  validateTrustedDeviceSnapshot,
} from './trusted-device-intake.mjs'
import { renderTrustedDeviceBootstrapCommand } from './trusted-device-bootstrap.mjs'
import {
  briefingCycleSnapshotsForConfig,
  briefingSnapshotsObservedAfter,
  isBriefDeliveryTimeForConfig,
  isBroadcastWindowOpenForConfig,
  pmsCollectionSlotFor,
  shanghaiScheduleParts,
} from './report-schedule.mjs'
import {
  hourlyDeliveryMessageKey,
  selectHourlyDeliveryCandidates,
} from './wecom/src/hourly-delivery-candidates.mjs'
import {
  automaticHotSellingRetryDecision,
  HOT_SELLING_AUTOMATIC_RETRY_BACKOFF_MS,
  HOT_SELLING_AUTOMATIC_RETRY_OPERATION_KEY,
  hotSellingRetryDecision,
  markAutomaticHotSellingRetryPreflight,
  migrateLegacyHotSellingNetworkEvidence,
  preciseWeComDeliveryFailure,
  reconcileInterruptedWeComDelivery,
  summarizeWeComBundleDelivery,
} from './wecom/src/delivery-state.mjs'
import {
  acquireMessageKeyDeliveryClaim,
} from './wecom/src/delivery-claim.mjs'
import {
  createFutureBookingWeComPayloads,
  createFutureBookingWeComPayloadsWithAi,
} from './wecom/src/future-booking-brief.mjs'
import {
  futureBookingAiConfigFromEnv,
  futureBookingAiPublicStatus,
} from './wecom/src/future-booking-ai-advice.mjs'
import {
  createFutureDemandP1WeComPayloads,
  futureDemandRiskStateAfterDelivery,
  reconcileFutureDemandRiskStates,
  selectFutureDemandP1DeliveryChannels,
  selectFutureDemandRiskCandidates,
} from './wecom/src/future-demand-risk.mjs'
import {
  createHotSellingSoldOutWeComPayloads,
  hourlyBriefBundleDelivered,
  selectHotSellingSoldOutAlerts,
} from './wecom/src/hot-selling-sold-out-alert.mjs'
import { createReportMonitorWeComPayloads } from './wecom/src/report-monitor-brief.mjs'
import {
  fingerprintWeComWebhook,
  sendWeComGroupRobotMessage,
  sha256,
} from './wecom/src/wecom-group-robot.mjs'
import { createWeComTestSuitePlan } from './wecom/src/wecom-test-suite.mjs'
import {
  MANUAL_REPLAY_MESSAGE_PREFIX,
  manualReplayDeliveryDecision,
  manualReplayDeliveryView,
  manualReplayMessageKey,
  normalizeManualReplayRequest,
  safeManualReplayFailureReason,
  selectLatestAuthoritativeCompleteSnapshot,
} from './wecom-manual-replay.mjs'
import {
  acquireHotSellingRetryClaim,
  coordinateHotSellingRetry,
  hotSellingRetryMessageKey,
  normalizeHotSellingRetryRequest,
} from './wecom-hot-selling-retry.mjs'
import {
  P1_MANUAL_REPLAY_OPERATION_KEY,
  normalizeP1ManualReplayRequest,
  p1ManualReplayDeliveryDecision,
  p1ManualReplayDeliveryView,
  p1ManualReplayMessageKey,
} from './wecom-p1-manual-replay.mjs'
import {
  auditBriefingStore,
  dailyBriefingAuditSlot,
  dailyBriefingRepairSlot,
  isNightlyRepairDeferred,
} from './wecom/src/briefing-delivery-audit.mjs'
import {
  createWeComRepairBotPairingStore,
  createWeComRepairBotRuntime,
  consumeWeComRepairTemplateCardAction,
  deliverWeComRepairBotToAllowedUsers,
  fingerprintWeComRepairBotValue,
  normalizeWeComRepairBotCredentials,
  parseWeComRepairBotText,
  planYilianRepairCardDelivery,
  planWeComRepairNoticeDeliveries,
  selectWeComRepairBotCaptchaRecipients,
  selectWeComRepairNoticeChannels,
  shouldFanOutWeComRepairNotice,
  WECOM_REPAIR_BOT_MAX_ALLOWED_USERS,
  WECOM_REPAIR_BOT_MAX_STORE_USERS,
  weComRepairBotCanRepairHotel,
  weComRepairBotRecipientsForHotel,
  yilianRepairCardDeliveryActive,
} from './wecom/src/wecom-repair-bot.mjs'
import {
  repairAdminRoster,
  preauthorizeRepairAdmin,
  activatePreauthorizedRepairAdmin,
  registerRepairAdmin, approveRepairAdminRegistration,
  bindRepairAdminToHotels,
  updateRepairAdmin,
  normalizeRepairDirectory,
  normalizeRepairAdminHotelIds,
  normalizeRepairAdminName,
  decryptRepairDirectoryCallback,
  repairDirectoryXmlField,
  applyRepairDirectoryEvent,
} from './wecom/src/wecom-repair-admins.mjs'
import {
  normalizeDirectoryRead, directoryReadView, directoryReadDue, readDirectoryNames, directoryReadErrorCode,
} from './wecom/src/wecom-directory-read.mjs'
import {
  configureRepairApprovals, repairApprovalView, reconcileRepairApprovals,
  parseRepairApprovalText, submitRepairApproval, ownRepairApproval,
  cancelRepairApproval, decideRepairApproval, repairApprovalStatusText,
  repairApprovalErrorText, createRepairApprovalOutbox,
} from './wecom/src/wecom-repair-approvals.mjs'

const host = '127.0.0.1'
const port = Number.parseInt(process.env.OTA_REVIEW_API_PORT ?? '8091', 10)
const bootstrapUsername = process.env.OTA_REVIEW_USERNAME
const bootstrapPassword = process.env.OTA_REVIEW_PASSWORD
const bootstrapAccessToken = process.env.OTA_REVIEW_ACCESS_TOKEN
const dataPath = process.env.OTA_REVIEW_DATA_PATH?.trim()
const cookieSecretsPath =
  process.env.OTA_REVIEW_COOKIE_SECRETS_PATH?.trim()
const cookieSecretKey = process.env.OTA_REVIEW_SECRET_KEY?.trim()
const pseudonymSecretKey =
  process.env.OTA_REVIEW_PSEUDONYM_SECRET_KEY?.trim()
const analyticsRetentionEnabled =
  process.env.OTA_ANALYTICS_RETENTION_ENABLED === 'true'
const analyticsRawRetentionDays = Number.parseInt(
  process.env.OTA_ANALYTICS_RAW_RETENTION_DAYS
    ?? String(ANALYTICS_RETENTION_POLICY.rawEvidenceDefaultDays),
  10,
)
const analyticsRetention = analyticsRetentionEnabled
  ? createAnalyticsRetentionStore({
      rootPath:
        process.env.OTA_ANALYTICS_RETENTION_ROOT?.trim()
        || (dataPath ? join(dirname(dataPath), 'analytics-retention') : ''),
      encryptionKey:
        process.env.OTA_ANALYTICS_RAW_EVIDENCE_KEY?.trim(),
      rawRetentionDays: analyticsRawRetentionDays,
    })
  : null
const automaticHourlyCollectionEnabled =
  process.env.OTA_REVIEW_AUTO_COLLECTION_ENABLED === 'true'
const occupancyReviews = createOccupancyReviewService({
  historyPath: process.env.OTA_OCCUPANCY_HISTORY_PATH?.trim()
    || (dataPath ? join(process.env.OTA_ANALYTICS_RETENTION_ROOT?.trim() || join(dirname(dataPath), 'analytics-retention'), 'occupancy-history.json') : null),
  targetPath: dataPath ? join(dirname(dataPath), 'occupancy-targets.json') : null,
})
const runtimeMode =
  process.env.OTA_REVIEW_RUNTIME_MODE === 'LOCAL_LIVE_LONG_RUNNING'
    ? 'LOCAL_LIVE_LONG_RUNNING'
    : 'LOCAL_LIVE_PILOT'
const yilianAssistedRepairEnabled =
  process.env.OTA_REVIEW_YILIAN_ASSISTED_REAUTH_ENABLED === 'true'
  || (
    process.env.OTA_REVIEW_YILIAN_ASSISTED_REAUTH_ENABLED === undefined
    && runtimeMode === 'LOCAL_LIVE_LONG_RUNNING'
  )
const futureBookingAiConfig = futureBookingAiConfigFromEnv(process.env)
const futureBookingAiStatus =
  futureBookingAiPublicStatus(futureBookingAiConfig)
const luopanAssistedRepairEnabled =
  process.env.OTA_REVIEW_LUOPAN_ASSISTED_REAUTH_ENABLED === 'true'
let luopanRepairPublicBaseUrl = null
let luopanWebRepairConfigurationReason =
  luopanAssistedRepairEnabled
    ? 'LUOPAN_REPAIR_PUBLIC_URL_REQUIRED'
    : 'LUOPAN_REPAIR_DISABLED'
try {
  luopanRepairPublicBaseUrl = validateLuopanRepairPublicBaseUrl(
    process.env.OTA_REVIEW_REPAIR_PUBLIC_BASE_URL,
  )
  if (luopanAssistedRepairEnabled && luopanRepairPublicBaseUrl) {
    luopanWebRepairConfigurationReason = null
  }
} catch {
  luopanWebRepairConfigurationReason = 'LUOPAN_REPAIR_PUBLIC_URL_INVALID'
}
const luopanWebRepairReady =
  luopanAssistedRepairEnabled
  && Boolean(luopanRepairPublicBaseUrl)
  && !luopanWebRepairConfigurationReason
const BIEYANGHONG_REPAIR_PILOT_HOTEL_CODE = '001'
const BIEYANGHONG_ADMIN_WORKSPACE_TTL_MS = 45 * 60_000
const bieyanghongAssistedRepairEnabled =
  process.env.OTA_REVIEW_BIEYANGHONG_ASSISTED_REAUTH_ENABLED === 'true'
let bieyanghongRepairPublicBaseUrl = null
let bieyanghongRepairConfigurationReason =
  bieyanghongAssistedRepairEnabled
    ? 'BIEYANGHONG_REPAIR_PUBLIC_URL_REQUIRED'
    : 'BIEYANGHONG_REPAIR_DISABLED'
try {
  bieyanghongRepairPublicBaseUrl =
    validateBieyanghongRepairPublicBaseUrl(
      process.env.OTA_REVIEW_BIEYANGHONG_REPAIR_PUBLIC_BASE_URL,
    )
  if (bieyanghongAssistedRepairEnabled && bieyanghongRepairPublicBaseUrl) {
    bieyanghongRepairConfigurationReason = null
  }
} catch {
  bieyanghongRepairConfigurationReason =
    'BIEYANGHONG_REPAIR_PUBLIC_URL_INVALID'
}
const bieyanghongWebRepairReady =
  bieyanghongAssistedRepairEnabled
  && Boolean(bieyanghongRepairPublicBaseUrl)
  && !bieyanghongRepairConfigurationReason
const trustedDeviceEnabled =
  process.env.OTA_REVIEW_TRUSTED_DEVICE_ENABLED !== 'false'
  && process.env.OTA_REVIEW_TRUSTED_DEVICE_001_ENABLED !== 'false'
const bieyanghongCollectionMode =
  process.env.OTA_REVIEW_BIEYANGHONG_COLLECTION_MODE
    === 'STORE_TRUSTED_DEVICE'
    ? 'STORE_TRUSTED_DEVICE'
    : 'SERVER_COOKIE'
const bieyanghongServerCookieModeEnabled =
  bieyanghongCollectionMode === 'SERVER_COOKIE'
const trustedDeviceFixedHotelCodes = new Set(['001', '003', '013'])
const trustedDeviceAllowedHotelCodes = new Set(
  String(
    process.env.OTA_REVIEW_TRUSTED_DEVICE_HOTEL_CODES ?? '001,003,013',
  ).split(',').map((value) => value.trim().toUpperCase()).filter((value) =>
    trustedDeviceFixedHotelCodes.has(value)),
)
const liveSnapshotPath = dataPath
  ? join(dirname(dataPath), 'live-report-snapshots.json')
  : null
const zhuzhe016ShadowPath = zhuzhe016ShadowStatusPath(dataPath)
const zhuzhe016ShadowRequestFilePaths = zhuzhe016ShadowRequestPaths(dataPath)
const businessDayControlPath = dataPath
  ? join(dirname(dataPath), 'business-day-controls.json')
  : null
const hotSellingRoomTypePath = dataPath
  ? join(dirname(dataPath), 'hot-selling-room-types.json')
  : null
const roomTypeMappingPath = dataPath
  ? join(dirname(dataPath), 'room-type-mappings.json')
  : null
const otaRoomTypeCatalogPath = dataPath
  ? join(dirname(dataPath), 'ota-room-type-catalogs.json')
  : null
const simulationHotelPath = dataPath
  ? join(dirname(dataPath), 'simulation-hotels.json')
  : null
const pmsSystemChangeJournalPath = dataPath
  ? join(dirname(dataPath), 'pms-system-change-transaction.json')
  : null
const pmsLoginSecretPath = dataPath
  ? join(dirname(dataPath), 'pms-login-secrets.json')
  : null
const yilianRepairStatusPath = dataPath
  ? join(dirname(dataPath), 'yilian-cloud-repair-statuses.json')
  : null
const fliggyTrafficRoot = dataPath ? dirname(dataPath) : null
const fliggyTrafficBindingsPath = fliggyTrafficRoot
  ? join(fliggyTrafficRoot, 'fliggy-traffic-verified-bindings.json')
  : null
const otaSourceConfigPath = dataPath
  ? join(dirname(dataPath), 'ota-source-configs.json')
  : null
const otaSourceSecretPath = dataPath
  ? join(dirname(dataPath), 'ota-source-secrets.json')
  : null
const luopanBrowserConfigPath = dataPath
  ? join(dirname(dataPath), 'luopan-browser-configs.json')
  : null
const luopanSessionSecretPath = dataPath
  ? join(dirname(dataPath), 'luopan-session-secrets.json')
  : null
const bieyanghongBrowserProfileBase =
  process.env.BIEYANGHONG_BROWSER_PROFILE_BASE?.trim()
  || (dataPath ? join(dirname(dataPath), 'bieyanghong-browser-profiles') : null)
const trustedDeviceStateDirectory = dataPath
  ? dirname(dataPath)
  : null
const trustedDevicePublicOrigin = (() => {
  const configured =
    process.env.OTA_REVIEW_TRUSTED_DEVICE_PUBLIC_BASE_URL?.trim()
    || 'https://www.sfgzt.cn'
  try {
    const parsed = new URL(configured)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      throw new Error('TRUSTED_DEVICE_SERVER_ORIGIN_INVALID')
    }
    return parsed.origin
  } catch {
    process.stderr.write('TRUSTED_DEVICE_SERVER_ORIGIN_INVALID\n')
    process.exit(2)
  }
})()
const storeRepairConsoleUrlFor = (hotel) => buildStoreRepairConsoleUrl({
  publicOrigin: trustedDevicePublicOrigin,
  hotelCode: hotel.hotelCode,
})
const bieyanghongRemoteDesktopConfig = Object.freeze({
  enabled: process.env.BIEYANGHONG_REMOTE_DESKTOP_ENABLED === 'true',
  display: process.env.BIEYANGHONG_REMOTE_DESKTOP_DISPLAY?.trim() || ':91',
  width: process.env.BIEYANGHONG_REMOTE_DESKTOP_WIDTH,
  height: process.env.BIEYANGHONG_REMOTE_DESKTOP_HEIGHT,
  vncPort: process.env.BIEYANGHONG_REMOTE_DESKTOP_VNC_PORT,
  webSocketPort: process.env.BIEYANGHONG_REMOTE_DESKTOP_WEBSOCKET_PORT,
  xvfbExecutable:
    process.env.BIEYANGHONG_XVFB_EXECUTABLE?.trim() || '/usr/bin/Xvfb',
  x11vncExecutable:
    process.env.BIEYANGHONG_X11VNC_EXECUTABLE?.trim() || '/usr/bin/x11vnc',
  websockifyExecutable:
    process.env.BIEYANGHONG_WEBSOCKIFY_EXECUTABLE?.trim()
    || '/usr/bin/websockify',
})
const bieyanghongNoVncRoot =
  process.env.BIEYANGHONG_NOVNC_ROOT?.trim() || '/usr/share/novnc'
const bieyanghongRemoteDesktopReady = () =>
  !bieyanghongRemoteDesktopConfig.enabled
  || (
    existsSync(bieyanghongNoVncRoot)
    && bieyanghongBrowserBrokerConfig.enabled
    && bieyanghongBrowserBrokerReady()
  )
const weComConfigPath = dataPath
  ? join(dirname(dataPath), 'wecom-configs.json')
  : null
const weComSecretPath = dataPath
  ? join(dirname(dataPath), 'wecom-webhook-secrets.json')
  : null
const weComDeliveryPath = dataPath
  ? join(dirname(dataPath), 'wecom-deliveries.json')
  : null
const weComHotSellingRetryClaimsPath = dataPath
  ? join(dirname(dataPath), 'wecom-hot-selling-retry-claims')
  : null
const weComDeliveryClaimsPath = dataPath
  ? join(dirname(dataPath), 'wecom-delivery-message-claims')
  : null
const weComDeliveryClaimsWorkspacePath = dataPath ? dirname(dataPath) : null
const briefingHealthAuditPath = dataPath
  ? join(dirname(dataPath), 'briefing-health-audits.json')
  : null
const futureDemandRiskStatePath = dataPath
  ? join(dirname(dataPath), 'future-demand-risk-states.json')
  : null
const weComRepairBotConfigPath = dataPath
  ? join(dirname(dataPath), 'wecom-repair-bot-config.json')
  : null
const weComRepairBotSecretPath = dataPath
  ? join(dirname(dataPath), 'wecom-repair-bot-secrets.json')
  : null
const weComRepairBotTransactionPath = dataPath
  ? join(dirname(dataPath), 'wecom-repair-bot-transaction.json')
  : null
const authStatePath =
  process.env.OTA_REVIEW_AUTH_STATE_PATH?.trim()
  || (
    dataPath || cookieSecretsPath
      ? join(
        dirname(dataPath || cookieSecretsPath),
        'review-auth-state.json',
      )
      : null
  )
const authRefreshStatePath =
  process.env.OTA_REVIEW_AUTH_REFRESH_STATE_PATH?.trim()
  || (authStatePath ? join(dirname(authStatePath), 'review-auth-sessions.json') : null)
const securityAuditPath =
  process.env.OTA_REVIEW_SECURITY_AUDIT_PATH?.trim()
  || (dataPath ? join(dirname(dataPath), 'security-audit.jsonl') : null)
const authCookiePath =
  process.env.OTA_REVIEW_AUTH_COOKIE_PATH?.trim()
  || '/api/v1/auth'
const authCookieSecure =
  process.env.OTA_REVIEW_AUTH_COOKIE_SECURE !== 'false'
const allowedBrowserOrigins = new Set(
  (process.env.OTA_REVIEW_ALLOWED_ORIGINS
    ?? 'https://www.sfgzt.cn,http://127.0.0.1:15180')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean),
)

if (
  !Number.isInteger(port)
  || port < 1024
  || port > 65535
  || !bootstrapUsername
  || !bootstrapPassword
  || !bootstrapAccessToken
  || !authStatePath
  || !authRefreshStatePath
  || !securityAuditPath
  || !authCookiePath.startsWith('/')
  || authCookiePath.includes('..')
  || !cookieSecretsPath
  || !cookieSecretKey
  || Buffer.from(pseudonymSecretKey ?? '', 'base64url').length !== 32
) {
  process.stderr.write('REVIEW_API_CONFIGURATION_INVALID\n')
  process.exit(2)
}

const authStore = createReviewAuthStore({
  statePath: authStatePath,
  refreshStatePath: authRefreshStatePath,
  bootstrapUsername,
  bootstrapPassword,
  bootstrapAccessToken,
})

const tenantId = '10000000-0000-4000-8000-000000000001'
const hotels = [
  {
    tenantId,
    hotelId: '20000000-0000-4000-8000-000000000001',
    tenantCode: '001',
    tenantName: '四方馆酒店管理',
    hotelCode: '001',
    hotelName: '喷水池态六酒店',
    ownershipType: 'DIRECT',
    pmsSystemCode: 'MEITUAN_BIEYANGHONG',
    pmsSystemName: '美团别样红 PMS',
    timezone: 'Asia/Shanghai',
    lifecycleStatus: 'PILOT',
    collectionEnabled: true,
    messageEnabled: false,
    configuredMockConnectors: 2,
    simulationOnly: true,
    rowVersion: 3,
  },
  {
    tenantId,
    hotelId: '20000000-0000-4000-8000-000000000002',
    tenantCode: '001',
    tenantName: '四方馆酒店管理',
    hotelCode: '002',
    hotelName: '解放路MOOODSHIFT酒店',
    ownershipType: 'DIRECT',
    pmsSystemCode: 'LUOPAN_CLOUD',
    pmsSystemName: '罗盘 PMS',
    timezone: 'Asia/Shanghai',
    lifecycleStatus: 'PILOT',
    collectionEnabled: true,
    messageEnabled: false,
    configuredMockConnectors: 2,
    simulationOnly: true,
    rowVersion: 2,
  },
]

const deletedHotelsById = new Map()
const registeredHotels = () => [...hotels, ...deletedHotelsById.values()]
const registeredHotelFor = hotelId => deletedHotelsById.get(hotelId)
  ?? hotels.find(hotel => hotel.hotelId === hotelId)

const adapters = [
  {
    code: 'CTRIP_SIM',
    displayName: '携程辅助报表（可选）',
    sourceSystem: 'CTRIP',
    simulationOnly: true,
    streams: ['订单间夜', '取消间夜', '售卖产品库存'],
  },
  {
    code: 'MEITUAN_SIM',
    displayName: '美团辅助报表（可选）',
    sourceSystem: 'MEITUAN',
    simulationOnly: true,
    streams: ['订单间夜', '取消间夜', '售卖产品库存'],
  },
]

const onboardingTemplates = [
  {
    templateCode: 'CTRIP_INTAKE',
    displayName: '携程接入资料',
    sourceCode: 'CTRIP',
    implementationStatus: 'DRAFT_INTAKE_ONLY',
    connectionMethods: ['OFFICIAL_API', 'CONTROLLED_BROWSER'],
    allowedPollIntervalsMinutes: [5, 10, 15],
    acceptedFields: ['externalHotelCode', 'accountAlias'],
    executable: false,
  },
  {
    templateCode: 'MEITUAN_INTAKE',
    displayName: '美团接入资料',
    sourceCode: 'MEITUAN',
    implementationStatus: 'DRAFT_INTAKE_ONLY',
    connectionMethods: ['OFFICIAL_API', 'CONTROLLED_BROWSER'],
    allowedPollIntervalsMinutes: [5, 10, 15],
    acceptedFields: ['externalHotelCode', 'accountAlias'],
    executable: false,
  },
]

const simulationRuns = new Map()
const reportSourcesByHotel = new Map()
const reportSourceHotelIdsRestoredAtStartup = new Set()
let reportSourceStoreInvalid = false
const cookieSecretsByHotel = new Map()
const invalidCookieSecretHotelIds = new Set()
const unreadableCookieSecretsByHotel = new Map()
let cookieSecretStoreInvalid = false
const pmsLoginSecretsByHotel = new Map()
const otaSourcesByHotel = new Map()
const otaSourceSecretsByHotel = new Map()
const otaSourceRefreshLocks = new Map()
const otaControlledLoginLocks = new Map()
const otaControlledLoginCleanupLocks = new Map()
const activeOtaControlledLoginAttempts = new Map()
const luopanBrowserConfigsByHotel = new Map()
const luopanSessionStatesByHotel = new Map()
const liveCollectionLocks = new Map()
const pmsCookieValidationLocks = new Map()
const pmsSystemChangeBlockedHotelIds = new Set()
const pmsHotelWriteRequestsByHotel = new Map()
const bieyanghongTargetedRecoveryLocks = new Map()
const bieyanghongTargetedRecoveryResults = new Map()
const liveSnapshotStore = loadSnapshotStore(liveSnapshotPath)
const storeForecasts = createStoreForecastService({
  directory: process.env.OTA_STORE_FORECAST_ROOT?.trim() || (dataPath && process.platform === 'linux'
    ? '/var/lib/sifangguan-ota-forecast' : null),
})
const storeForecastFor = (hotel, date, now, summary = false) => storeForecasts.view(hotel, {
  date, now, summary, snapshots: liveSnapshotStore[hotel.hotelId] ?? [], scopes: cloudScopesForSelectedHotel(hotel),
})
const businessDayControlsByHotel = new Map()
const hotSellingRoomTypesByHotel = new Map()
const otaRoomTypeCatalogsByHotel = new Map()
const weComConfigsByHotel = new Map()
const weComSecretsByHotel = new Map()
const weComDeliveriesByKey = new Map()
let weComDeliveryLedgerReady = Boolean(weComDeliveryPath)
let weComDeliveryLedgerReasonCode = weComDeliveryPath
  ? null
  : 'WECOM_DELIVERY_LEDGER_PATH_REQUIRED'
const weComDeliveryLocks = new Map()
const weComManualReplayLocks = new Map()
const weComHotSellingRetryLocks = new Map()
const weComHotSellingRetryResults = new Map()
const futureDemandRiskDeliveryQueues = new Map()
const futureDemandRiskStates = {}
const briefingHealthAudits = []
const lastScheduledCollectionSlotByHotel = new Map()
let scheduledCollectionRunning = false
let scheduledHotSellingDeliveryWorkflowRunning = false
let lastAnalyticsRawSweepAt = 0
const luopanRepairChallengeStore = createLuopanRepairChallengeStore()
const activeLuopanRepairsByHotel = new Map()
const latestLuopanRepairChallengeHashByHotel = new Map()
const yilianRepairStatusesByHotel = new Map()
let yilianRepairStatusStoreInvalid = false
const activeYilianRepairsByHotel = new Map()
const activeYilianWeComResultDeliveriesByHotel = new Map()
const bieyanghongRepairChallengeStore =
  createBieyanghongRepairChallengeStore()
const activeBieyanghongRepairsByHotel = new Map()
const weComRepairBotPairingStore = createWeComRepairBotPairingStore()
const seenWeComRepairBotMessageHashes = new Map()
const lastScheduledLuopanRecoveryAtByHotel = new Map()
let scheduledLuopanRecoveryRunning = false
const lastScheduledYilianRecoveryAtByHotel = new Map()
let scheduledYilianRecoveryRunning = false
let weComRepairBotConfig = {
  rowVersion: 0,
  enabled: false,
  allowGlobalRepairActions: false,
  botIdSha256: null,
  allowedUserIdSha256: null,
  allowedUserIdSha256s: [],
  hotelAllowedUserIdSha256s: {},
  updatedAt: null,
}
let weComRepairBotCredentials = null
let weComRepairBotRuntime = null
const lastDailyBriefingAuditKeyByHotel = new Map()
const lastDailyBriefingRepairKeyByHotel = new Map()
const schedulerStartedAt = new Date()
const deploymentSchedulerPausePath =
  '/run/sifangguan-ota/deployment-scheduler.pause'
const REPORT_POLL_INTERVAL_MINUTES = 60
const WECOM_DELIVERY_RETENTION_LIMIT = 5_000
const BRIEFING_HEALTH_AUDIT_RETENTION_MS = 366 * 24 * 60 * 60_000
const LUOPAN_AUTO_RECOVERY_RETRY_MS = 30 * 60_000
const YILIAN_AUTO_RECOVERY_RETRY_MS = 30 * 60_000
const YILIAN_WECOM_REPAIR_COOLDOWN_MS = 5 * 60_000
const YILIAN_WECOM_RESULT_RETRY_MS = 5 * 60_000
const YILIAN_WECOM_RESULT_OUTBOX_LIMIT = 20
const YILIAN_COLLECTION_DRAIN_TIMEOUT_MS = 2 * 60_000
const YILIAN_WECOM_CARD_TTL_MS = 24 * 60 * 60_000
const YILIAN_WECOM_CARD_DELIVERY_RETRY_MS = 5 * 60_000
const YILIAN_WECOM_CARD_DELIVERY_MAX_ATTEMPTS = 3
const YILIAN_WECOM_CARD_MAX_GENERATIONS = 30
const LUOPAN_REPAIR_SUBMISSION_TIMEOUT_MS = 45_000
const BIEYANGHONG_REPAIR_SUBMISSION_TIMEOUT_MS = 45_000
const BIEYANGHONG_VNC_COOKIE = 'sfg_bieyanghong_vnc'
const BIEYANGHONG_VNC_COOKIE_PATH = '/api/v1/bieyanghong-repair/vnc'
const BIEYANGHONG_NOVNC_ROUTE_PREFIX =
  '/api/v1/bieyanghong-repair/novnc/'
const BIEYANGHONG_VNC_SESSION_TTL_MS = 10 * 60_000
const BIEYANGHONG_NOVNC_CONTENT_TYPES = Object.freeze({
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
})

const SIMULATION_HOTEL_CODE = /^[A-Z0-9][A-Z0-9_-]{0,15}$/
const SIMULATION_HOTEL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const PMS_SYSTEM_CODES = new Set([
  'MEITUAN_BIEYANGHONG',
  'LUOPAN_CLOUD',
  'YILIAN_CLOUD',
  'OTHER',
])
const HOTEL_OWNERSHIP_TYPES = new Set(['DIRECT', 'NON_DIRECT'])
const PMS_SYSTEM_NAMES = Object.freeze({
  MEITUAN_BIEYANGHONG: '美团别样红 PMS',
  LUOPAN_CLOUD: '罗盘 PMS',
  YILIAN_CLOUD: '驿联云 PMS',
})

const isLegacyYilianPms = (systemCode, systemName) =>
  systemCode === 'OTHER'
  && /^(?:驿联云(?:\s*PMS)?|YILIAN(?:\s*CLOUD)?(?:\s*PMS)?)$/iu.test(
    String(systemName ?? '').trim(),
  )

const inferredPmsSystemCode = ({ tenantCode, hotelCode }) =>
  tenantCode === '001' && hotelCode === '002'
    ? 'LUOPAN_CLOUD'
    : 'MEITUAN_BIEYANGHONG'

const validHotelDisplayName = value => typeof value === 'string'
  && value.trim().length >= 1 && value.trim().length <= 80
  && !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)

// Yilian uses a name to select a company at login. Keep that selector private
// and independent of later changes to the display name of an active store.
const publicSimulationHotel = ({ yilianSelectionName, ...view }) => view

const normalizeSimulationHotel = (candidate) => {
  if (!candidate || typeof candidate !== 'object') return null
  const tenantCode = typeof candidate.tenantCode === 'string'
    ? candidate.tenantCode.trim().toUpperCase()
    : ''
  const hotelCode = typeof candidate.hotelCode === 'string'
    ? candidate.hotelCode.trim().toUpperCase()
    : ''
  const tenantName = typeof candidate.tenantName === 'string'
    ? candidate.tenantName.trim()
    : ''
  const hotelName = typeof candidate.hotelName === 'string'
    ? candidate.hotelName.trim()
    : ''
  const timezone = typeof candidate.timezone === 'string'
    ? candidate.timezone.trim()
    : ''
  const pmsSystemCode = isLegacyYilianPms(
    candidate.pmsSystemCode,
    candidate.pmsSystemName,
  )
    ? 'YILIAN_CLOUD'
    : PMS_SYSTEM_CODES.has(candidate.pmsSystemCode)
      ? candidate.pmsSystemCode
    : inferredPmsSystemCode({ tenantCode, hotelCode })
  const pmsSystemName = typeof candidate.pmsSystemName === 'string'
    && candidate.pmsSystemName.trim()
    ? candidate.pmsSystemName.trim()
    : PMS_SYSTEM_NAMES[pmsSystemCode]
  const ownershipType = HOTEL_OWNERSHIP_TYPES.has(candidate.ownershipType)
    ? candidate.ownershipType
    : 'DIRECT'
  const deleted = candidate.lifecycleStatus === 'DELETED' || Object.hasOwn(candidate, 'deletedAt')
    || Object.hasOwn(candidate, 'deletedByAccountId') || Object.hasOwn(candidate, 'deleteReasonCode')
  if (
    !SIMULATION_HOTEL_ID.test(candidate.tenantId)
    || !SIMULATION_HOTEL_ID.test(candidate.hotelId)
    || !SIMULATION_HOTEL_CODE.test(tenantCode)
    || !SIMULATION_HOTEL_CODE.test(hotelCode)
    || tenantName.length < 1
    || tenantName.length > 80
    || hotelName.length < 1
    || hotelName.length > 80
    || typeof pmsSystemName !== 'string'
    || pmsSystemName.length < 1
    || pmsSystemName.length > 80
    || !timezone
  ) {
    return null
  }
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone })
  } catch {
    return null
  }
  return {
    tenantId: candidate.tenantId,
    hotelId: candidate.hotelId,
    tenantCode,
    tenantName,
    hotelCode,
    hotelName,
    ...(pmsSystemCode === 'YILIAN_CLOUD' && validHotelDisplayName(candidate.yilianSelectionName)
      ? { yilianSelectionName: candidate.yilianSelectionName.trim() } : {}),
    ownershipType,
    pmsSystemCode,
    pmsSystemName,
    timezone,
    lifecycleStatus: deleted ? 'DELETED' :
      typeof candidate.lifecycleStatus === 'string'
      && /^[A-Z][A-Z0-9_]{2,39}$/.test(candidate.lifecycleStatus)
        ? candidate.lifecycleStatus
        : 'PILOT',
    collectionEnabled: !deleted && candidate.collectionEnabled !== false,
    messageEnabled: false,
    configuredMockConnectors: Number.isInteger(candidate.configuredMockConnectors)
      ? Math.min(Math.max(candidate.configuredMockConnectors, 0), 3)
      : 2,
    simulationOnly: true,
    rowVersion: Number.isInteger(candidate.rowVersion) && candidate.rowVersion > 0
      ? candidate.rowVersion
      : 1,
    ...(typeof candidate.pmsChangedAt === 'string'
      && Number.isFinite(Date.parse(candidate.pmsChangedAt))
      ? { pmsChangedAt: candidate.pmsChangedAt }
      : {}),
    ...(deleted ? {
      deletedAt: typeof candidate.deletedAt === 'string' && Number.isFinite(Date.parse(candidate.deletedAt)) ? candidate.deletedAt : null,
      deletedByAccountId: typeof candidate.deletedByAccountId === 'string' ? candidate.deletedByAccountId : null,
      deleteReasonCode: candidate.deleteReasonCode === 'DELETE_HOTEL_FROM_CONSOLE' ? candidate.deleteReasonCode : null,
    } : {}),
  }
}

const normalizeSimulationHotelInput = (body) => {
  if (!body || typeof body !== 'object') return null
  const tenantCode = typeof body.tenantCode === 'string'
    ? body.tenantCode.trim().toUpperCase()
    : null
  const hotelCode = typeof body.hotelCode === 'string' && body.hotelCode.trim()
    ? body.hotelCode.trim().toUpperCase()
    : null
  const tenantName = typeof body.tenantDisplayName === 'string'
    ? body.tenantDisplayName.trim()
    : null
  const hotelName = typeof body.hotelDisplayName === 'string'
    ? body.hotelDisplayName.trim()
    : ''
  const timezone = typeof body.timezone === 'string'
    ? body.timezone.trim()
    : ''
  const pmsSystemCode = PMS_SYSTEM_CODES.has(body.pmsSystemCode)
    ? body.pmsSystemCode
    : null
  const ownershipType = HOTEL_OWNERSHIP_TYPES.has(body.ownershipType)
    ? body.ownershipType
    : 'DIRECT'
  const suppliedPmsSystemName = typeof body.pmsSystemName === 'string'
    ? body.pmsSystemName.trim()
    : ''
  const pmsSystemName = pmsSystemCode === 'OTHER'
    ? suppliedPmsSystemName
    : PMS_SYSTEM_NAMES[pmsSystemCode]
  if (
    (tenantCode !== null && !SIMULATION_HOTEL_CODE.test(tenantCode))
    || (tenantName !== null && (tenantName.length < 1 || tenantName.length > 80))
    || ((tenantCode === null) !== (tenantName === null))
    || (hotelCode !== null && !SIMULATION_HOTEL_CODE.test(hotelCode))
    || !validHotelDisplayName(body.hotelDisplayName)
    || typeof body.reasonCode !== 'string'
    || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(body.reasonCode)
    || !pmsSystemCode
    || typeof pmsSystemName !== 'string'
    || pmsSystemName.length < 1
    || pmsSystemName.length > 80
  ) {
    return null
  }
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone })
  } catch {
    return null
  }
  const hasPassword = body.pmsUsername !== undefined || body.pmsPassword !== undefined
  const authMode = body.pmsAuthMode ?? (hasPassword ? 'PASSWORD' : 'NONE')
  const hasCredential = hasPassword || body.pmsCookie !== undefined
  const pmsCredentials = applyPmsLoginUpdate(
    { hotelCode, pmsSystemCode, pmsSystemName },
    null,
    {
      action: hasCredential ? 'REPLACE' : 'KEEP',
      authMode,
      ...(hasPassword ? { username: body.pmsUsername, password: body.pmsPassword } : {}),
      ...(body.pmsCookie === undefined ? {} : { cookie: body.pmsCookie }),
      ...(body.pmsPortalUrl === undefined ? {} : { portalUrl: body.pmsPortalUrl }),
    },
  )
  return {
    tenantCode,
    tenantName,
    hotelCode,
    hotelName,
    ownershipType,
    pmsSystemCode,
    pmsSystemName,
    pmsCredentials,
    timezone,
  }
}

const nextSimulationHotelCode = () => {
  const highest = registeredHotels().reduce((maximum, hotel) => {
    if (!/^\d{3}$/.test(hotel.hotelCode)) return maximum
    return Math.max(maximum, Number(hotel.hotelCode))
  }, 0)
  if (highest >= 999) throw new Error('SIMULATION_HOTEL_CODE_EXHAUSTED')
  return String(highest + 1).padStart(3, '0')
}

const persistSimulationHotels = (records = registeredHotels()) => {
  if (!simulationHotelPath) return
  mkdirSync(dirname(simulationHotelPath), { recursive: true })
  const temporaryPath = `${simulationHotelPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(records, null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, simulationHotelPath)
}

if (simulationHotelPath && existsSync(simulationHotelPath)) {
  const persistedHotels = JSON.parse(readFileSync(simulationHotelPath, 'utf8'))
  if (!Array.isArray(persistedHotels)) throw new Error('REVIEW_SIMULATION_HOTEL_STORE_INVALID')
  const restored = persistedHotels.map(normalizeSimulationHotel)
  if (restored.some(hotel => !hotel)) throw new Error('REVIEW_SIMULATION_HOTEL_STORE_INVALID')
  for (const hotel of restored) {
    if (hotel.lifecycleStatus === 'DELETED') deletedHotelsById.set(hotel.hotelId, hotel)
  }
  hotels.splice(0, hotels.length, ...restored.filter(hotel => !deletedHotelsById.has(hotel.hotelId)).slice(0, 100))
}

const otaCloudAccounts = createOtaCloudAccountStore({
  path: process.env.OTA_CLOUD_ACCOUNTS_FILE?.trim()
    || (process.platform === 'win32' && dataPath
      ? join(dirname(dataPath), 'ota-cloud-accounts.json') : '/var/lib/sifangguan-ota/ota-cloud-accounts.json'),
  secretKey: cookieSecretKey,
  hotels,
})
const cloudAvailablePlatformsForHotel = hotel => {
  const accounts = otaCloudAccounts.listForHotel(hotel)
  const accountByPlatform = new Map(accounts.map(account => [account.platformCode, account]))
  const platforms = new Set(accounts.filter(account => account.enabled).map(account => account.platformCode))
  for (const source of otaSourcesByHotel.get(hotel.hotelId) ?? []) {
    if (source.enabled && accountByPlatform.get(source.platformCode)?.enabled !== false) platforms.add(source.platformCode)
  }
  return [...platforms]
}
// The local display name may change. The platform identity and cloud profile stay bound to their IDs.
const cloudDisplayLabel = (hotel, platformCode) => {
  const name = { MEITUAN: '美团', CTRIP: '携程', FLIGGY: '飞猪', DOUYIN: '抖音' }[platformCode]
  return `${hotel.hotelCode} ${hotel.hotelName} · ${name ?? platformCode}`
}
const cloudScopesForSelectedHotel = hotel => {
  const disabled = new Set(otaCloudAccounts.listForHotel(hotel)
    .filter(account => !account.enabled).map(account => account.platformCode))
  return cloudScopesForHotel({ ...hotel, availablePlatforms: cloudAvailablePlatformsForHotel(hotel) })
    .filter(scope => !disabled.has(scope.platformCode))
}

const trustedDeviceEligible = (hotel) =>
  trustedDeviceEnabled
  && !pmsSystemChangeBlockedHotelIds.has(hotel?.hotelId)
  && !bieyanghongServerCookieModeEnabled
  && hotel?.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
  && trustedDeviceAllowedHotelCodes.has(hotel.hotelCode)
  && hotels.filter((candidate) =>
    candidate.hotelCode === hotel.hotelCode
    && candidate.pmsSystemCode === 'MEITUAN_BIEYANGHONG').length === 1
const trustedDeviceIntakeStores = new Map()
const trustedDeviceStatePathFor = (hotel) => {
  if (!trustedDeviceStateDirectory) return null
  // A PMS change creates a fresh device authorization generation. Returning
  // to an old manufacturer must not reactivate a previously enrolled device.
  if (hotel.pmsChangedAt) return join(
    trustedDeviceStateDirectory,
    `trusted-device-registry-${hotel.hotelCode.toLowerCase()}-${createHash('sha256').update(hotel.pmsChangedAt).digest('hex').slice(0, 12)}.json`,
  )
  return hotel.hotelCode === TRUSTED_DEVICE_PILOT_HOTEL_CODE
    ? join(trustedDeviceStateDirectory, 'trusted-device-registry.json')
    : join(
        trustedDeviceStateDirectory,
        `trusted-device-registry-${hotel.hotelCode.toLowerCase()}.json`,
      )
}
const trustedDeviceStoreScopeSecretScope = (hotel) =>
  `trusted-device-store-scope:${hotel.tenantId}:${hotel.hotelId}`
const trustedDeviceProofKeySecretScope = (hotel, deviceId) =>
  `trusted-device-proof-key:${hotel.tenantId}:${hotel.hotelId}:${deviceId}`
const approvedTrustedDeviceIdentityFor = (hotel) => {
  if (hotel?.pmsSystemCode !== 'MEITUAN_BIEYANGHONG') return null
  return readApprovedTrustedDevicePmsHotelId({
    path: trustedDeviceStatePathFor(hotel),
    openStoreScope: record => decryptCookie(record, cookieSecretKey, trustedDeviceStoreScopeSecretScope(hotel)),
  })
}
const trustedDeviceStoreFor = (hotel) => {
  if (!trustedDeviceEligible(hotel)) return null
  const existing = trustedDeviceIntakeStores.get(hotel.hotelId)
  if (existing) return existing
  const created = createTrustedDeviceIntakeStore({
    path: trustedDeviceStatePathFor(hotel),
    hotel,
    sealStoreScope: (value) => encryptCookie(
      value,
      cookieSecretKey,
      trustedDeviceStoreScopeSecretScope(hotel),
    ),
    openStoreScope: (record) => decryptCookie(
      record,
      cookieSecretKey,
      trustedDeviceStoreScopeSecretScope(hotel),
    ),
    sealDeviceScopeProofKey: (value, deviceId) => encryptCookie(
      value,
      cookieSecretKey,
      trustedDeviceProofKeySecretScope(hotel, deviceId),
    ),
    openDeviceScopeProofKey: (record, deviceId) => decryptCookie(
      record,
      cookieSecretKey,
      trustedDeviceProofKeySecretScope(hotel, deviceId),
    ),
  })
  trustedDeviceIntakeStores.set(hotel.hotelId, created)
  return created
}
const trustedDeviceCutoverReady = (hotel) =>
  Boolean(trustedDeviceStoreFor(hotel)?.status().device?.cutoverReady)
const trustedDeviceLegacyCollectionBlocked = (hotel) =>
  Boolean(trustedDeviceStoreFor(hotel)?.legacyCollectionBlocked())
const trustedDeviceHotelCodeFromBody = (body) => {
  if (
    !body
    || typeof body !== 'object'
    || Array.isArray(body)
    || typeof body.hotelCode !== 'string'
    || !/^[A-Z0-9][A-Z0-9_-]{0,15}$/u.test(body.hotelCode)
  ) throw new Error('TRUSTED_DEVICE_HOTEL_SCOPE_INVALID')
  return body.hotelCode
}
const trustedDeviceHotelForCode = (hotelCode) => {
  const matches = hotels.filter((hotel) =>
    trustedDeviceEligible(hotel) && hotel.hotelCode === hotelCode)
  if (matches.length !== 1) {
    throw new Error(
      matches.length === 0
        ? 'TRUSTED_DEVICE_HOTEL_NOT_FOUND'
        : 'TRUSTED_DEVICE_HOTEL_SCOPE_AMBIGUOUS',
    )
  }
  return matches[0]
}
const trustedDeviceNotApplicableStatus = (hotel) => ({
  eligible: false,
  mode:
    hotel?.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
    && bieyanghongServerCookieModeEnabled
      ? 'SERVER_COOKIE'
      : 'NOT_APPLICABLE',
  hotelCode: hotel?.hotelCode ?? '',
  hotelName: hotel?.hotelName ?? '',
  enrollmentTtlMinutes: 15,
  enrollmentPending: false,
  enrollmentExpiresAt: null,
  device: null,
})
for (const hotel of hotels.filter(trustedDeviceEligible)) {
  trustedDeviceStoreFor(hotel)
}

const defaultYilianReportSources = () => [
  {
    sourceId: '34000000-0000-4000-8000-000000000001',
    displayName: '实时房态',
    endpointUrl:
      'https://pms.ygjpms.com/newPms/reportAPP/nowRoomStateReport',
    reportType: 'CUSTOM_REPORT',
    calculationRole: 'PRIMARY_CALCULATION',
    pollIntervalMinutes: REPORT_POLL_INTERVAL_MINUTES,
    credentialAlias: '',
    requestPayloadJson: '',
    cookieConfigured: false,
    cookieUpdatedAt: null,
    enabled: true,
    validationStatus: 'FORMAT_VALID',
    rowVersion: 1,
  },
  {
    sourceId: '27f5ead0-11a3-4131-87ce-7ba9d7ff0ce0',
    displayName: '订单明细',
    endpointUrl:
      'https://pms.ygjpms.com/newPms/orderManage/selectAll?pageNum=1&pageSize=100&recState=2',
    reportType: 'ORDER_DETAIL',
    calculationRole: 'AUXILIARY_CALCULATION',
    pollIntervalMinutes: REPORT_POLL_INTERVAL_MINUTES,
    credentialAlias: '',
    requestPayloadJson: '',
    cookieConfigured: false,
    cookieUpdatedAt: null,
    enabled: true,
    validationStatus: 'FORMAT_VALID',
    rowVersion: 1,
  },
  {
    sourceId: '94c0b6ee-2ee4-421f-a9e8-d1fa38a352a9',
    displayName: '远期房态',
    endpointUrl:
      'https://pms.ygjpms.com/newPms/reportAPP/rateCalendarReport?startDate=2020-01-01&endDate=2020-01-02',
    reportType: 'PHYSICAL_INVENTORY',
    calculationRole: 'PRIMARY_CALCULATION',
    pollIntervalMinutes: REPORT_POLL_INTERVAL_MINUTES,
    credentialAlias: '',
    requestPayloadJson: '',
    cookieConfigured: false,
    cookieUpdatedAt: null,
    enabled: true,
    validationStatus: 'FORMAT_VALID',
    rowVersion: 1,
  },
]

const primaryReportSourceHotel = () =>
  hotels.find((hotel) =>
    hotel.tenantCode === '001' && hotel.hotelCode === '001')
  ?? hotels[0]

const cloneReportSourceDefinitions = (
  sources,
  hotelSources = [],
  { preserveEnabled = false } = {},
) => {
  const hotelSourcesBySourceId = new Map(
    hotelSources.map((source) => [source.sourceId, source]),
  )
  return sources.map((source) => ({
    sourceId: source.sourceId,
    displayName: source.displayName,
    endpointUrl: source.endpointUrl,
    reportType: source.reportType,
    calculationRole: source.calculationRole,
    pollIntervalMinutes: source.pollIntervalMinutes,
    credentialAlias: source.credentialAlias,
    requestPayloadJson: hotelSourcesBySourceId.has(source.sourceId)
      ? hotelSourcesBySourceId.get(source.sourceId).requestPayloadJson
      : '',
    enabled:
      preserveEnabled && hotelSourcesBySourceId.has(source.sourceId)
        ? hotelSourcesBySourceId.get(source.sourceId).enabled
        : source.enabled,
    validationStatus: source.validationStatus,
    rowVersion: source.rowVersion,
  }))
}

const ensurePrimaryReportSourceTemplate = () => {
  const primary = primaryReportSourceHotel()
  if (!primary) throw new Error('REPORT_SOURCE_TEMPLATE_HOTEL_NOT_FOUND')
  const primaryUsesReportTemplate = primary.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
  if (
    primaryUsesReportTemplate
    && !reportSourcesByHotel.has(primary.hotelId)
  ) {
    reportSourcesByHotel.set(primary.hotelId, defaultReportSources())
  }
  return {
    primary,
    sources: primaryUsesReportTemplate
      ? reportSourcesByHotel.get(primary.hotelId)
      : defaultReportSources(),
  }
}

const ensureReportSourcesForEveryHotel = () => {
  if (hotels.length === 0) return
  const { primary, sources } = ensurePrimaryReportSourceTemplate()
  for (const hotel of hotels) {
    if (isZhuzheCloudHotel(hotel) && !(reportSourcesByHotel.get(hotel.hotelId)?.length)) {
      reportSourcesByHotel.set(hotel.hotelId, defaultZhuzheCloudSources())
    }
    if (reportSourcesByHotel.has(hotel.hotelId)) continue
    // A missing Yilian entry is migration evidence, not permission to create a
    // contract. Keep it absent until migrateEmptyYilianReportSources has
    // established explicit, per-hotel activation intent.
    if (hotel.pmsSystemCode === 'YILIAN_CLOUD') continue
    reportSourcesByHotel.set(
      hotel.hotelId,
      hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
        ? hotel.hotelId === primary.hotelId
          ? sources
          : cloneReportSourceDefinitions(sources)
        : [],
    )
  }
}

const allowedReportTypes = new Set([
  'ORDER_DETAIL',
  'ROOM_REVENUE',
  'PHYSICAL_INVENTORY',
  'OTA_PRODUCT_INVENTORY',
  'BUSINESS_DAY',
  'CUSTOM_REPORT',
])
const allowedCalculationRoles = new Set([
  'PRIMARY_CALCULATION',
  'AUXILIARY_CALCULATION',
])
const allowedReportPollIntervals = new Set([5, 10, 15, 30, 60])
const allowedOtaPollIntervals = new Set(
  OTA_POLL_INTERVAL_OPTIONS_MINUTES,
)
const sensitiveQueryKey =
  /(?:token|cookie|password|passwd|secret|session|authorization|api[_-]?key|sign(?:ature)?)/i
const requestPayloadContainsSensitiveKey = (value, depth = 0) => {
  if (depth > 12 || value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) {
    return value.some((item) =>
      requestPayloadContainsSensitiveKey(item, depth + 1))
  }
  return Object.entries(value).some(
    ([key, child]) =>
      sensitiveQueryKey.test(key)
      || requestPayloadContainsSensitiveKey(child, depth + 1),
  )
}

const normalizeReportSources = (input) => {
  if (!Array.isArray(input) || input.length > 20) {
    throw new Error('REPORT_SOURCES_INVALID')
  }
  const normalized = input.map((source) => {
    const cookieUpdate = source?.cookieUpdate ?? { action: 'KEEP' }
    const requestPayloadJson =
      typeof source?.requestPayloadJson === 'string'
        ? source.requestPayloadJson.trim()
        : ''
    let requestPayload = null
    if (requestPayloadJson) {
      if (requestPayloadJson.length > 20_000) {
        throw new Error('REPORT_SOURCE_REQUEST_PAYLOAD_INVALID')
      }
      try {
        requestPayload = JSON.parse(requestPayloadJson)
      } catch {
        throw new Error('REPORT_SOURCE_REQUEST_PAYLOAD_INVALID')
      }
      if (
        requestPayload === null
        || typeof requestPayload !== 'object'
        || Array.isArray(requestPayload)
        || requestPayloadContainsSensitiveKey(requestPayload)
      ) {
        throw new Error('REPORT_SOURCE_REQUEST_PAYLOAD_INVALID')
      }
    }
    if (
      source === null
      || typeof source !== 'object'
      || typeof source.sourceId !== 'string'
      || !/^[0-9a-f-]{36}$/i.test(source.sourceId)
      || typeof source.displayName !== 'string'
      || source.displayName.trim().length < 1
      || source.displayName.trim().length > 80
      || typeof source.endpointUrl !== 'string'
      || source.endpointUrl.length > 500
      || !allowedReportTypes.has(source.reportType)
      || !allowedCalculationRoles.has(source.calculationRole)
      || !allowedReportPollIntervals.has(source.pollIntervalMinutes)
      || typeof source.credentialAlias !== 'string'
      || (
        source.credentialAlias.length > 0
        && !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(source.credentialAlias)
      )
      || typeof source.enabled !== 'boolean'
      || !Number.isInteger(source.rowVersion)
      || source.rowVersion < 0
      || cookieUpdate === null
      || typeof cookieUpdate !== 'object'
      || !['KEEP', 'REPLACE', 'CLEAR'].includes(cookieUpdate.action)
      || (
        cookieUpdate.action === 'REPLACE'
        && typeof cookieUpdate.value !== 'string'
      )
      || (
        cookieUpdate.action !== 'REPLACE'
        && Object.hasOwn(cookieUpdate, 'value')
      )
    ) {
      throw new Error('REPORT_SOURCE_SCHEMA_INVALID')
    }
    const endpoint = new URL(source.endpointUrl)
    if (
      endpoint.protocol !== 'https:'
      || endpoint.username
      || endpoint.password
      || endpoint.hash
      || [...endpoint.searchParams.keys()].some((key) =>
        sensitiveQueryKey.test(key))
    ) {
      throw new Error('REPORT_SOURCE_ENDPOINT_UNSAFE')
    }
    return {
      sourceId: source.sourceId,
      displayName: source.displayName.trim(),
      endpointUrl: endpoint.toString(),
      reportType: source.reportType,
      calculationRole: source.calculationRole,
      pollIntervalMinutes: REPORT_POLL_INTERVAL_MINUTES,
      credentialAlias: source.credentialAlias,
      enabled: source.enabled,
      requestPayloadJson:
        requestPayload === null ? '' : JSON.stringify(requestPayload),
      validationStatus: 'FORMAT_VALID',
      rowVersion: source.rowVersion + 1,
    }
  })
  if (
    normalized.some((source) => source.enabled)
    && !normalized.some((source) =>
      source.enabled
      && source.calculationRole === 'PRIMARY_CALCULATION')
  ) {
    throw new Error('REPORT_SOURCE_PRIMARY_REQUIRED')
  }
  return normalized
}

const cookieScope = (hotelId, sourceId) => `${hotelId}:${sourceId}`

const secretsForHotel = (hotelId) =>
  cookieSecretsByHotel.get(hotelId) ?? {}

const decorateReportSources = (hotelId, sources) => {
  const secrets = secretsForHotel(hotelId)
  const hotel = hotels.find((candidate) => candidate.hotelId === hotelId)
  return sources.map((source) => {
    const secret = isZhuzheCloudHotel(hotel) && pmsLoginSecretFor(hotelId)?.cookie
      ? pmsLoginSecretsByHotel.get(hotelId) : secrets[source.sourceId]
    return {
      ...source,
      cookieConfigured: Boolean(secret),
      cookieUpdatedAt: secret?.updatedAt ?? null,
      definitionLocked: false,
      definitionTemplateHotelCode:
        `${hotel?.tenantCode ?? ''}/${hotel?.hotelCode ?? ''}`,
      enabledToggleOnly: false,
    }
  })
}

const applyCookieUpdates = (hotelId, input) => {
  const nextSecrets = { ...secretsForHotel(hotelId) }
  const retainedSourceIds = new Set(input.map((source) => source.sourceId))
  for (const sourceId of Object.keys(nextSecrets)) {
    if (!retainedSourceIds.has(sourceId)) delete nextSecrets[sourceId]
  }
  for (const source of input) {
    const update = source.cookieUpdate ?? { action: 'KEEP' }
    if (update.action === 'REPLACE') {
      nextSecrets[source.sourceId] = encryptCookie(
        update.value,
        cookieSecretKey,
        cookieScope(hotelId, source.sourceId),
      )
    } else if (update.action === 'CLEAR') {
      delete nextSecrets[source.sourceId]
    }
  }
  cookieSecretsByHotel.set(hotelId, nextSecrets)
}

const persistReportSources = () => {
  if (!dataPath) return
  mkdirSync(dirname(dataPath), { recursive: true })
  const serializable = Object.fromEntries(reportSourcesByHotel)
  const temporaryPath = `${dataPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(serializable, null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, dataPath)
}

const persistCookieSecrets = () => {
  if (cookieSecretStoreInvalid) throw new Error('COOKIE_SECRET_STORE_INVALID')
  mkdirSync(dirname(cookieSecretsPath), { recursive: true })
  const temporaryPath = `${cookieSecretsPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(Object.fromEntries([...cookieSecretsByHotel, ...unreadableCookieSecretsByHotel]), null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, cookieSecretsPath)
}

const pmsLoginScope = (hotelId) => `pms-login:${hotelId}`

const normalizePmsLoginCredentials = (credentials) => {
  if (!credentials || typeof credentials !== 'object') {
    throw new Error('PMS_LOGIN_CREDENTIALS_INVALID')
  }
  const username = typeof credentials.username === 'string'
    ? credentials.username.trim()
    : ''
  const password = typeof credentials.password === 'string'
    ? credentials.password
    : ''
  if (
    username.length < 1
    || username.length > 256
    || password.length < 1
    || password.length > 4096
    || /[\r\n\u0000]/.test(username)
    || /[\r\n\u0000]/.test(password)
  ) {
    throw new Error('PMS_LOGIN_CREDENTIALS_INVALID')
  }
  return { username, password }
}

const isZhuzhePmsPilot = (hotel) =>
  hotel?.hotelCode === '016'
  && hotel?.pmsSystemCode === 'OTHER'
  && /住哲|旅智云/u.test(hotel?.pmsSystemName ?? '')

const isZhuzhe016ShadowScope = hotel =>
  hotel?.tenantId === '10000000-0000-4000-8000-000000000001'
  && hotel?.hotelId === '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8'
  && isZhuzhePmsPilot(hotel)

const zhuzhe016ReadOnlyHealthFor = hotel => {
  const status = loadZhuzhe016ShadowStatus(zhuzhe016ShadowPath, hotel)
  const report = status.liveKpi
  const failureAt = status.failures?.liveKpi?.at ?? null
  const currentFailure = failureAt && (!report || failureAt >= report.observedAt)
  return {
    state: status.state === 'INVALID' || currentFailure ? 'FAILED'
      : report?.stale ? 'STALE'
      : report ? 'READY' : 'UNVERIFIED',
    observedAt: report?.observedAt ?? null,
    businessDate: report?.businessDate ?? null,
    failureAt: currentFailure ? failureAt : null,
  }
}

const zhuzhe016BroadcastSnapshotFor = (hotel, now = new Date()) =>
  zhuzhe016WeComSnapshot(
    loadZhuzhe016ShadowStatus(zhuzhe016ShadowPath, hotel, now),
    hotel,
    now,
    storedWeComConfig(weComConfigsByHotel.get(hotel.hotelId)),
  )

const zhuzhe016ForecastSnapshotFor = (hotel, now = new Date()) =>
  zhuzhe016WeComForecastSnapshot(
    loadZhuzhe016ShadowStatus(zhuzhe016ShadowPath, hotel, now),
    hotel,
    now,
    storedWeComConfig(weComConfigsByHotel.get(hotel.hotelId)),
  )

const normalizeZhuzhePortalUrl = (value) => {
  if (
    typeof value !== 'string'
    || !/^https:\/\/sso\.zhuzher\.com\/?$/u.test(value.trim())
  ) {
    throw new Error('PMS_LOGIN_PORTAL_URL_INVALID')
  }
  return 'https://sso.zhuzher.com/'
}

const pmsAuthModesFor = (hotel) => {
  if (hotel?.pmsSystemCode === 'MEITUAN_BIEYANGHONG' || isZhuzheCloudHotel(hotel)) return ['COOKIE']
  if (hotel?.pmsSystemCode === 'OTHER' && !isZhuzhePmsPilot(hotel)) {
    return ['PASSWORD', 'COOKIE']
  }
  return ['PASSWORD']
}

const normalizePmsLoginCookie = (value) => {
  const cookie = typeof value === 'string' ? value.trim() : ''
  if (!cookie || Buffer.byteLength(cookie, 'utf8') > 16 * 1024
    || /[\r\n\u0000]/u.test(value) || /^cookie\s*:/iu.test(cookie)) {
    throw new Error('PMS_LOGIN_COOKIE_INVALID')
  }
  return cookie
}

const normalizeDraftPmsLoginPortalUrl = (value) => {
  try {
    const supplied = typeof value === 'string' ? value.trim() : ''
    if (!/^https?:\/\//iu.test(supplied) || supplied.length > 2048
      || /[\u0000-\u001f\u007f\\]/u.test(value)) {
      throw new Error()
    }
    const url = new URL(supplied)
    const fragment = url.hash.slice(1)
    const queryStart = fragment.indexOf('?')
    const fragmentQuery = queryStart >= 0 ? fragment.slice(queryStart + 1)
      : fragment.includes('=') ? fragment : ''
    const keys = [...url.searchParams.keys(), ...new URLSearchParams(fragmentQuery).keys()]
    if (url.username || url.password || keys.some((key) =>
      sensitiveQueryKey.test(key) || /^user[_-]?name$/iu.test(key))) {
      throw new Error()
    }
    return url.href
  } catch {
    throw new Error('PMS_LOGIN_PORTAL_URL_INVALID')
  }
}

const readPmsLoginSecret = (hotelId, record) => {
  const value = JSON.parse(decryptCookie(record, cookieSecretKey, pmsLoginScope(hotelId)))
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('PMS_LOGIN_CONFIG_INVALID')
  }
  const password = value.username !== undefined || value.password !== undefined
    ? normalizePmsLoginCredentials(value) : null
  const cookie = value.cookie === undefined ? null : normalizePmsLoginCookie(value.cookie)
  const authMode = value.authMode ?? (password ? 'PASSWORD' : cookie ? 'COOKIE' : 'NONE')
  if (!['NONE', 'PASSWORD', 'COOKIE'].includes(authMode)) {
    throw new Error('PMS_LOGIN_CONFIG_INVALID')
  }
  return {
    authMode, password, cookie,
    zhuzheCloudNativeHotelId: typeof value.zhuzheCloudNativeHotelId === 'string' && /^\d{1,20}$/u.test(value.zhuzheCloudNativeHotelId) ? value.zhuzheCloudNativeHotelId : null,
    portalUrl: typeof value.portalUrl === 'string' ? value.portalUrl : null,
  }
}

const pmsLoginSecretFor = (hotelId) => {
  const record = pmsLoginSecretsByHotel.get(hotelId)
  return record ? readPmsLoginSecret(hotelId, record) : null
}

const goldenSwanLoginManager = createGoldenSwanLoginManager()
const goldenSwanSavedChallenges = new Map()
const goldenSwanReauthSignatures = new Map()
const goldenSwanMobileNoticeLocks = new Map()
const goldenSwanMobileNoticeTimes = new Map()

const goldenSwanConfigSignature = hotel => createHash('sha256').update(JSON.stringify({
  tenantId: hotel.tenantId,
  hotelId: hotel.hotelId,
  pmsSystemName: hotel.pmsSystemName,
  pmsSystemCode: hotel.pmsSystemCode,
  pmsChangedAt: hotel.pmsChangedAt ?? null,
  credentials: pmsLoginSecretsByHotel.get(hotel.hotelId) ?? null,
  sources: reportSourcesByHotel.get(hotel.hotelId) ?? [],
})).digest('hex')

const prepareGoldenSwanLogin = async (hotel, { refresh = false, expectedChallengeId } = {}) => {
  const credentials = pmsLoginSecretFor(hotel.hotelId)
  if (credentials?.authMode !== 'PASSWORD' || !credentials.password) {
    throw new Error('PMS_LOGIN_CREDENTIALS_MISSING')
  }
  return goldenSwanLoginManager.prepare({
    hotel,
    credentials: credentials.password,
    portalUrl: credentials.portalUrl ?? 'https://pms.tianehui.cn/pms/',
    store: goldenSwanStoreFor(reportSourcesByHotel.get(hotel.hotelId) ?? []),
    configSignature: goldenSwanConfigSignature(hotel),
    refresh, expectedChallengeId,
  })
}

const goldenSwanTicketFor = (hotel, sources, store) => {
  const credentials = pmsLoginSecretFor(hotel.hotelId)
  if (credentials?.authMode === 'COOKIE') {
    return normalizeGoldenSwanTicket(credentials.cookie)
  }
  if (credentials?.authMode !== 'PASSWORD') return null
  for (const source of sources) {
    const record = secretsForHotel(hotel.hotelId)[source.sourceId]
    if (!record) continue
    const plaintext = decryptCookie(record, cookieSecretKey, cookieScope(hotel.hotelId, source.sourceId))
    if (!plaintext.startsWith('{')) return plaintext
    let session
    try { session = JSON.parse(plaintext) } catch {
      throw new Error('GOLDEN_SWAN_CREDENTIAL_INVALID')
    }
    if (session.version === 1 && session.vendorKey === 'OTHER:金天鹅'
      && session.tenantId === hotel.tenantId && session.hotelId === hotel.hotelId
      && session.hotelCode === store.hotelCode && session.groupCode === store.groupCode
      && typeof session.ticket === 'string') return session.ticket
  }
  return null
}

const saveGoldenSwanSession = (hotel, session) => {
  const sources = reportSourcesByHotel.get(hotel.hotelId) ?? []
  const store = goldenSwanStoreFor(sources)
  if (session.hotelCode !== store.hotelCode || session.groupCode !== store.groupCode) {
    throw new Error('GOLDEN_SWAN_STORE_SCOPE_MISMATCH')
  }
  const previous = cookieSecretsByHotel.get(hotel.hotelId)
  const next = { ...secretsForHotel(hotel.hotelId) }
  const value = JSON.stringify({ version: 1, vendorKey: 'OTHER:金天鹅',
    tenantId: hotel.tenantId, hotelId: hotel.hotelId,
    ticket: session.ticket, hotelCode: session.hotelCode, groupCode: session.groupCode })
  for (const source of sources.filter(source => source.enabled)) {
    next[source.sourceId] = encryptCookie(value, cookieSecretKey, cookieScope(hotel.hotelId, source.sourceId))
  }
  cookieSecretsByHotel.set(hotel.hotelId, next)
  try { persistCookieSecrets() } catch (error) {
    if (previous) cookieSecretsByHotel.set(hotel.hotelId, previous)
    else cookieSecretsByHotel.delete(hotel.hotelId)
    throw error
  }
}

const goldenSwanMobileScope = hotelId => {
  const hotel = hotels.find(candidate => candidate.hotelId === hotelId)
  if (!hotel || !isGoldenSwanHotel(hotel) || pmsSystemChangeBlockedHotelIds.has(hotelId)) throw new Error('GOLDEN_SWAN_SCOPE_INVALID')
  const credentials = pmsLoginSecretFor(hotelId)
  if (credentials?.authMode !== 'PASSWORD' || !credentials.password) throw new Error('PMS_LOGIN_CREDENTIALS_MISSING')
  goldenSwanStoreFor(reportSourcesByHotel.get(hotelId) ?? [])
  return { tenantId: hotel.tenantId, hotelId, hotelCode: hotel.hotelCode, hotelName: hotel.hotelName,
    vendorKey: 'OTHER:金天鹅', configSignature: goldenSwanConfigSignature(hotel) }
}

const goldenSwanMobileHotel = scope => {
  const current = goldenSwanMobileScope(scope.hotelId)
  if (current.tenantId !== scope.tenantId || current.configSignature !== scope.configSignature) {
    throw new Error('GOLDEN_SWAN_LOGIN_CONFIG_CHANGED')
  }
  return hotels.find(hotel => hotel.hotelId === scope.hotelId)
}

const submitGoldenSwanLoginAndSave = async (hotel, { challengeId, captcha }) => {
  if (pmsSystemChangeBlockedHotelIds.has(hotel.hotelId)) throw new Error('GOLDEN_SWAN_LOGIN_CONFIG_CHANGED')
  const signature = goldenSwanConfigSignature(hotel)
  const state = await goldenSwanLoginManager.submit({ hotel, challengeId, captcha, configSignature: signature,
    onAuthenticated: session => {
      if (pmsSystemChangeBlockedHotelIds.has(hotel.hotelId)
        || goldenSwanConfigSignature(selectedHotel(hotel.hotelId)) !== signature) {
        throw new Error('GOLDEN_SWAN_LOGIN_CONFIG_CHANGED')
      }
      saveGoldenSwanSession(hotel, session)
      goldenSwanSavedChallenges.set(hotel.hotelId, challengeId)
      goldenSwanReauthSignatures.delete(hotel.hotelId)
    },
  })
  if (goldenSwanConfigSignature(selectedHotel(hotel.hotelId)) !== signature) throw new Error('GOLDEN_SWAN_LOGIN_CONFIG_CHANGED')
  if (state.state === 'AUTHENTICATED' && goldenSwanSavedChallenges.get(hotel.hotelId) !== challengeId) {
    throw new Error('GOLDEN_SWAN_LOGIN_CHALLENGE_CHANGED')
  }
  return state
}


const collectGoldenSwanForRepair = async scope => {
  goldenSwanMobileHotel(scope)
  const result = await collectLiveFor(scope.hotelId, { goldenSwanRepairOnly: true, goldenSwanRepairScope: scope })
  goldenSwanMobileHotel(scope)
  if (result.snapshot?.hotelId !== scope.hotelId || result.snapshot?.tenantId !== scope.tenantId) {
    throw new Error('GOLDEN_SWAN_SCOPE_INVALID')
  }
  return { ...result, run: { ...result.run, ...goldenSwanRepairCollection({
    sources: reportSourcesByHotel.get(scope.hotelId) ?? [], snapshot: result.snapshot, run: result.run,
  }) } }
}

const goldenSwanMobileRepair = createGoldenSwanMobileRepair({
  resolveScope: goldenSwanMobileScope,
  prepareLogin: (scope, options) => prepareGoldenSwanLogin(goldenSwanMobileHotel(scope), options),
  submitLogin: (scope, body) => submitGoldenSwanLoginAndSave(goldenSwanMobileHotel(scope), body),
  collectPms: collectGoldenSwanForRepair,
})

const goldenSwanMobileLink = hotelId => {
  const issued = goldenSwanMobileRepair.issue(hotelId)
  return { path: `/api/v1/ota-console/golden-swan-repair#${issued.token}`, expiresAt: issued.expiresAt,
    hotelCode: issued.hotelCode, hotelName: issued.hotelName }
}

const goldenSwanWeComRepair = createGoldenSwanWeComRepair({
  repair: goldenSwanMobileRepair,
  recipientsFor: hotelId => weComRepairBotActionRecipientsForHotel(hotelId).map(fingerprintWeComRepairBotValue),
  deliver: ({ hotelId, recipientSha256, captcha, challengeId }) => {
    const hotel = selectedHotel(hotelId)
    return deliverWeComRepairBotDirectMessage({ hotelId,
      messageKey: hotelId + ':GOLDEN_SWAN_CAPTCHA:' + challengeId + ':' + randomUUID(),
      deliveryType: 'GOLDEN_SWAN_REPAIR_CAPTCHA', captcha, requireActionAuthorization: true,
      recipientSha256s: [recipientSha256],
      content: hotel.hotelCode + ' · ' + hotel.hotelName + '\n金天鹅登录需要图片验证码。\n请直接回复最新图片中的字母或数字；多店同时待验证时回复“' + hotel.hotelCode + ' 验证码”。\n图片10分钟内有效，最多提交3次。通过后自动重新采集并回复结果，不自动群发。',
    })
  },
})

const goldenSwanWeComResultText = (hotelCode, result) => {
  if (result?.state === 'COOKIE_MODE') return hotelCode + ' · 本店使用Cookie授权，失效时需更新本店Cookie，不发送账号登录验证码；数据缺项仍需独立核验。'
  if (result?.state === 'COMPLETE' || result?.state === 'PARTIAL') {
    const run = result.collection
    return hotelCode + (run?.status === 'SUCCEEDED' ? ' · 登录授权有效，本次PMS采集完成。' : ' · 登录已通过，但修复尚未完成；无需重复填写验证码。')
      + (run ? run.successfulSourceCount + '/' + run.sourceCount + '个来源完整。' : '')
      + (run?.missingSources?.length ? '待补齐：' + run.missingSources.join('、') + '。' : '')
      + '本次未自动群发。'
  }
  if (result?.state === 'WAITING_FOR_CAPTCHA' && result.deliveredCount > 0) {
    return hotelCode + ' · 验证码图片已通过私聊发送。直接回复图片中的验证码即可；多店同时等待时请带门店编号。'
  }
  if (result?.state === 'FAILED' && result.loginVerified) return hotelCode + ' · 登录已通过，但采集未完成。请发送“修复' + hotelCode + '”继续补采，无需再次验证码。'
  if (result?.state === 'FAILED') {
    return hotelCode + ' · 本次修复未完成，请先检查本店已保存的登录资料和门店绑定；系统未认定采集恢复。'
  }
  if (['BUSY', 'PREPARING', 'VERIFYING', 'COLLECTING'].includes(result?.state)) return hotelCode + ' · 正在处理，请勿重复提交。'
  return hotelCode + ' · 未确认验证码图片送达，请稍后重新发送“修复' + hotelCode + '”。'
}

const notifyGoldenSwanMobileRepair = async (hotel, { requesterSha256 = null, requestKey = null } = {}) => {
  if (!weComRepairBotReady()) return null
  const allRecipients = weComRepairBotActionRecipientsForHotel(hotel.hotelId).map(fingerprintWeComRepairBotValue)
  const preferred = selectWeComRepairBotCaptchaRecipients({ credentials: weComRepairBotCredentials ?? {},
    hotelId: hotel.hotelId, allowGlobalRepairActions: weComRepairBotConfig.allowGlobalRepairActions === true,
  }).userIds.map(fingerprintWeComRepairBotValue)
  const recipients = (requesterSha256 ? [requesterSha256] : preferred).filter(value => allRecipients.includes(value))
  if (!recipients.length) return null
  if (pmsLoginSecretFor(hotel.hotelId)?.authMode === 'COOKIE') return { state: 'COOKIE_MODE' }
  const scope = goldenSwanMobileScope(hotel.hotelId)
  const last = goldenSwanMobileNoticeTimes.get(hotel.hotelId)
  if (!requestKey && last?.signature === scope.configSignature && Date.now() - last.at < 30 * 60_000) return { state: 'ALREADY_DELIVERED' }
  if (goldenSwanMobileNoticeLocks.has(hotel.hotelId)) return { state: 'BUSY' }
  const operation = (async () => {
    // Data gaps are not an authentication diagnosis: try the existing session first.
    if (goldenSwanReauthSignatures.get(hotel.hotelId) !== scope.configSignature) {
      try {
        const result = await collectGoldenSwanForRepair(scope)
        return { state: result.run.status === 'SUCCEEDED' ? 'COMPLETE' : 'PARTIAL', collection: { status: result.run.status,
          sourceCount: result.run.sourceCount, successfulSourceCount: result.run.successfulSourceCount, missingSources: result.run.missingSources } }
      } catch (error) {
        if (!['GOLDEN_SWAN_HUMAN_AUTHORIZATION_REQUIRED', 'GOLDEN_SWAN_SESSION_REAUTH_REQUIRED',
          'GOLDEN_SWAN_SESSION_EXPIRED', 'GOLDEN_SWAN_ORDER_SESSION_EXPIRED'].includes(error?.message)) throw error
      }
    }
    const result = await goldenSwanWeComRepair.start(hotel.hotelId, { recipientSha256s: recipients })
    if (result.deliveredCount > 0) goldenSwanMobileNoticeTimes.set(hotel.hotelId, { signature: scope.configSignature, at: Date.now() })
    return result
  })()
  goldenSwanMobileNoticeLocks.set(hotel.hotelId, operation)
  try { return await operation } finally { goldenSwanMobileNoticeLocks.delete(hotel.hotelId) }
}

const applyPmsLoginUpdate = (hotel, secret, update) => {
  let nativeHotelId = secret?.zhuzheCloudNativeHotelId ?? null
  if (Object.hasOwn(update, 'expectedNativeHotelId') || Object.hasOwn(update, 'confirmStoreBinding')) {
    if (!isZhuzheCloudHotel(hotel) || !['KEEP', 'REPLACE'].includes(update.action)
      || update.confirmStoreBinding !== true || typeof update.expectedNativeHotelId !== 'string' || !/^\d{1,20}$/u.test(update.expectedNativeHotelId)
      || nativeHotelId && nativeHotelId !== update.expectedNativeHotelId) throw new Error('ZHUZHE_CLOUD_STORE_SCOPE_MISMATCH')
    nativeHotelId = update.expectedNativeHotelId
  }
  const { action } = update
  const requestedMode = update.authMode ?? (action === 'REPLACE' ? 'PASSWORD' : null)
  const previousMode = secret?.authMode ?? 'NONE'
  const modes = pmsAuthModesFor(hotel)
  const mode = requestedMode ?? (modes.includes(previousMode) ? previousMode : 'NONE')
  if (!['NONE', ...modes].includes(mode)
    || (action === 'REPLACE' && mode === 'NONE')
    || (action === 'CLEAR' && requestedMode === 'NONE')
    || (Object.hasOwn(update, 'cookie') && (action !== 'REPLACE' || mode !== 'COOKIE'))
    || ((Object.hasOwn(update, 'username') || Object.hasOwn(update, 'password'))
      && (action !== 'REPLACE' || mode !== 'PASSWORD'))) {
    if (hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG' && mode === 'PASSWORD') {
      throw new Error('TRUSTED_DEVICE_CREDENTIAL_UPLOAD_REJECTED')
    }
    throw new Error('PMS_LOGIN_CONFIG_INVALID')
  }
  const zhuzhe = isZhuzhePmsPilot(hotel)
  const draftVendor = hotel.pmsSystemCode === 'OTHER' && !zhuzhe
  if (hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG' && action === 'REPLACE') {
    throw new Error('PMS_LOGIN_CONFIG_INVALID')
  }
  let password = secret?.password ?? null
  let cookie = secret?.cookie ?? null
  let portalUrl = secret?.portalUrl ?? null
  if (Object.hasOwn(update, 'portalUrl')) {
    if (mode !== 'PASSWORD' || action === 'CLEAR' || (!zhuzhe && !draftVendor)
      || (draftVendor && update.authMode !== 'PASSWORD')) {
      throw new Error('PMS_LOGIN_PORTAL_URL_INVALID')
    }
    portalUrl = zhuzhe ? normalizeZhuzhePortalUrl(update.portalUrl)
      : normalizeDraftPmsLoginPortalUrl(update.portalUrl)
  }
  if (action === 'REPLACE' && mode === 'PASSWORD') {
    password = normalizePmsLoginCredentials(update)
    if (zhuzhe) portalUrl = normalizeZhuzhePortalUrl(update.portalUrl)
  } else if (action === 'REPLACE' && mode === 'COOKIE') {
    cookie = normalizePmsLoginCookie(update.cookie)
  } else if (action === 'CLEAR') {
    if (requestedMode === 'COOKIE' || (!requestedMode && mode === 'COOKIE')) {
      cookie = null
    } else {
      password = null
      portalUrl = null
    }
  }
  const authMode = action === 'CLEAR' ? (mode === previousMode ? 'NONE' : previousMode) : mode
  if (!password && !cookie && !portalUrl && !nativeHotelId && authMode === 'NONE') return null
  return {
    ...(password ?? {}),
    ...(cookie ? { cookie } : {}),
    ...(isZhuzheCloudHotel(hotel) && nativeHotelId ? { zhuzheCloudNativeHotelId: nativeHotelId } : {}),
    ...(portalUrl ? { portalUrl } : {}),
    // Keep existing password records readable by existing browser workers.
    ...(authMode === (password ? 'PASSWORD' : cookie ? 'COOKIE' : 'NONE') ? {} : { authMode }),
  }
}

const pmsLoginConfigFor = (hotelId) => {
  const record = pmsLoginSecretsByHotel.get(hotelId)
  const hotel = hotels.find((candidate) => candidate.hotelId === hotelId)
  const serverCookieMode =
    hotel?.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
    && bieyanghongServerCookieModeEnabled
  const bieyanghongPilot =
    hotel?.hotelCode === BIEYANGHONG_REPAIR_PILOT_HOTEL_CODE
    && hotel?.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
  const yilianCloudMode = hotel?.pmsSystemCode === 'YILIAN_CLOUD'
  const zhuzhePmsPilot = isZhuzhePmsPilot(hotel)
  const trustedDeviceMode = trustedDeviceEligible(hotel)
  const secret = pmsLoginSecretFor(hotelId)
  const cookieRecords = Object.values(secretsForHotel(hotelId))
  const cookieUpdatedAt = cookieRecords
    .map((candidate) => candidate?.updatedAt)
    .filter((candidate) => typeof candidate === 'string')
    .sort()
    .at(-1) ?? null
  let portalUrl = null
  if (hotel?.pmsSystemCode === 'LUOPAN_CLOUD') {
    portalUrl = luopanBrowserConfigRecordFor(hotelId).portalUrl
  } else if (yilianCloudMode) {
    portalUrl = YILIAN_LOGIN_URL
  } else if (secret?.portalUrl) {
    try {
      portalUrl = zhuzhePmsPilot ? normalizeZhuzhePortalUrl(secret.portalUrl)
        : normalizeDraftPmsLoginPortalUrl(secret.portalUrl)
    } catch {
      // An old address should be re-entered before the credential is used.
    }
  }
  const passwordConfigured = Boolean(secret?.password)
    && (!zhuzhePmsPilot || Boolean(portalUrl))
  const cookieConfigured = serverCookieMode ? cookieRecords.length > 0 : Boolean(secret?.cookie)
  const authMode = serverCookieMode ? (cookieConfigured ? 'COOKIE' : 'NONE')
    : secret?.authMode ?? 'NONE'
  return {
    portalUrl,
    authMode,
    availableAuthModes: pmsAuthModesFor(hotel),
    ...(isZhuzheCloudHotel(hotel) ? { nativeHotelId: secret?.zhuzheCloudNativeHotelId ?? null } : {}),
    passwordConfigured,
    cookieConfigured,
    adapterReady: hotel?.pmsSystemCode !== 'OTHER' || isZhuzhe016ShadowScope(hotel) || isGoldenSwanHotel(hotel) || isZhuzheCloudHotel(hotel),
    configured: !trustedDeviceMode && (authMode === 'PASSWORD' && passwordConfigured
      || authMode === 'COOKIE' && cookieConfigured),
    updatedAt: serverCookieMode
      ? cookieUpdatedAt
      : trustedDeviceMode
        ? null
        : record?.updatedAt ?? null,
    loginMode: serverCookieMode
      ? 'SERVER_COOKIE'
      : trustedDeviceMode
        ? 'STORE_TRUSTED_DEVICE'
        : yilianCloudMode
          ? 'CLOUD_PASSWORD_AUTO_REAUTH'
        : bieyanghongPilot
          ? 'CONTROLLED_BROWSER_CREDENTIALS_THEN_SMS_AUTHORIZATION'
          : 'CONTROLLED_BROWSER',
    loginExecutionEnabled:
      yilianCloudMode
        ? yilianAssistedRepairEnabled
        : !serverCookieMode
          && !trustedDeviceMode
          && bieyanghongPilot
          && bieyanghongAssistedRepairEnabled,
  }
}

const pmsLoginCredentialsFor = (hotelId) => {
  const secret = pmsLoginSecretFor(hotelId)
  if (secret?.authMode !== 'PASSWORD' || !secret.password) {
    throw new Error('PMS_LOGIN_CREDENTIALS_MISSING')
  }
  return secret.password
}

const pmsLoginCredentialsAvailable = (hotelId) => {
  const secret = pmsLoginSecretFor(hotelId)
  return secret?.authMode === 'PASSWORD' && Boolean(secret.password)
}

const persistPmsLoginSecrets = () => {
  if (!pmsLoginSecretPath) return
  mkdirSync(dirname(pmsLoginSecretPath), { recursive: true })
  const temporaryPath = `${pmsLoginSecretPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(Object.fromEntries(pmsLoginSecretsByHotel), null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, pmsLoginSecretPath)
}

const YILIAN_REPAIR_STATES = new Set([
  'IDLE',
  'RUNNING',
  'SUCCEEDED',
  'HUMAN_AUTHORIZATION_REQUIRED',
  'FAILED',
])

const defaultYilianRepairStatus = () => ({
  state: 'IDLE',
  trigger: null,
  lastAttemptAt: null,
  lastCompletedAt: null,
  lastValidatedAt: null,
  lastSucceededAt: null,
  lastBusinessDate: null,
  lastErrorCode: null,
  sourceCount: 0,
  successfulSourceCount: 0,
  outboundDeliveryAttempted: false,
  weComResult: null,
  weComResultOutbox: [],
  weComResultDeadLetters: [],
})

const normalizeYilianRepairStatus = (candidate) => {
  const fallback = defaultYilianRepairStatus()
  if (!candidate || typeof candidate !== 'object') return fallback
  const safeTime = (value) => {
    if (typeof value !== 'string') return null
    const parsed = new Date(value)
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
  }
  const safeDate = typeof candidate.lastBusinessDate === 'string'
    && /^\d{4}-\d{2}-\d{2}$/u.test(candidate.lastBusinessDate)
    ? candidate.lastBusinessDate
    : null
  const safeReason = typeof candidate.lastErrorCode === 'string'
    && /^YILIAN_[A-Z0-9_]{2,80}$/u.test(candidate.lastErrorCode)
    ? candidate.lastErrorCode
    : null
  const normalizeWeComResult = (candidateResult) => {
    const operationIdSha256 =
      typeof candidateResult?.operationIdSha256 === 'string'
      && /^[a-f0-9]{64}$/u.test(candidateResult.operationIdSha256)
        ? candidateResult.operationIdSha256
        : null
    return operationIdSha256
      ? {
      operationIdSha256,
      requesterSha256:
        typeof candidateResult.requesterSha256 === 'string'
        && /^[a-f0-9]{64}$/u.test(candidateResult.requesterSha256)
          ? candidateResult.requesterSha256
          : null,
      pending: candidateResult.pending === true,
      deliveryState: ['PENDING', 'DELIVERED', 'DEAD_LETTER'].includes(
        candidateResult.deliveryState,
      )
        ? candidateResult.deliveryState
        : candidateResult.pending === true
          ? 'PENDING'
          : 'DELIVERED',
      deliveryFailureCode:
        typeof candidateResult.deliveryFailureCode === 'string'
        && /^WECOM_[A-Z0-9_]{2,100}$/u.test(
          candidateResult.deliveryFailureCode,
        )
          ? candidateResult.deliveryFailureCode
          : null,
      actionSource: ['TEXT_COMMAND', 'TEMPLATE_CARD'].includes(
        candidateResult.actionSource,
      )
        ? candidateResult.actionSource
        : 'TEXT_COMMAND',
      startedAt: safeTime(candidateResult.startedAt),
      state: YILIAN_REPAIR_STATES.has(candidateResult.state)
        ? candidateResult.state
        : 'FAILED',
      completedAt: safeTime(candidateResult.completedAt),
      lastErrorCode:
        typeof candidateResult.lastErrorCode === 'string'
        && /^YILIAN_[A-Z0-9_]{2,80}$/u.test(
          candidateResult.lastErrorCode,
        )
          ? candidateResult.lastErrorCode
          : null,
      lastBusinessDate:
        typeof candidateResult.lastBusinessDate === 'string'
        && /^\d{4}-\d{2}-\d{2}$/u.test(
          candidateResult.lastBusinessDate,
        )
          ? candidateResult.lastBusinessDate
          : null,
      sourceCount: Number.isInteger(candidateResult.sourceCount)
        ? Math.max(0, Math.min(20, candidateResult.sourceCount))
        : 0,
      successfulSourceCount: Number.isInteger(
        candidateResult.successfulSourceCount,
      )
        ? Math.max(
          0,
          Math.min(20, candidateResult.successfulSourceCount),
        )
        : 0,
      deliveryAttempt: Number.isInteger(candidateResult.deliveryAttempt)
        ? Math.max(0, Math.min(20, candidateResult.deliveryAttempt))
        : 0,
      lastDeliveryAttemptAt: safeTime(
        candidateResult.lastDeliveryAttemptAt,
      ),
    }
      : null
  }
  const weComResult = normalizeWeComResult(candidate.weComResult)
  const outboxOperationIds = new Set()
  const weComResultOutbox = (Array.isArray(candidate.weComResultOutbox)
    ? candidate.weComResultOutbox
    : [])
    .map(normalizeWeComResult)
    .filter((result) => {
      if (
        !result?.pending
        || result.operationIdSha256 === weComResult?.operationIdSha256
        || outboxOperationIds.has(result.operationIdSha256)
      ) return false
      outboxOperationIds.add(result.operationIdSha256)
      return true
    })
    .slice(-20)
  const deadLetterOperationIds = new Set()
  const weComResultDeadLetters = (
    Array.isArray(candidate.weComResultDeadLetters)
      ? candidate.weComResultDeadLetters
      : []
  )
    .map(normalizeWeComResult)
    .filter((result) => {
      if (
        !result
        || result.deliveryState !== 'DEAD_LETTER'
        || deadLetterOperationIds.has(result.operationIdSha256)
      ) return false
      deadLetterOperationIds.add(result.operationIdSha256)
      return true
    })
    .slice(-20)
  return {
    state: YILIAN_REPAIR_STATES.has(candidate.state)
      ? candidate.state
      : 'IDLE',
    trigger: typeof candidate.trigger === 'string'
      && /^[A-Z0-9][A-Z0-9_-]{1,63}$/u.test(candidate.trigger)
      ? candidate.trigger
      : null,
    lastAttemptAt: safeTime(candidate.lastAttemptAt),
    lastCompletedAt: safeTime(candidate.lastCompletedAt),
    lastValidatedAt: safeTime(candidate.lastValidatedAt),
    lastSucceededAt: safeTime(candidate.lastSucceededAt),
    lastBusinessDate: safeDate,
    lastErrorCode: safeReason,
    sourceCount: Number.isInteger(candidate.sourceCount)
      ? Math.max(0, Math.min(20, candidate.sourceCount))
      : 0,
    successfulSourceCount: Number.isInteger(candidate.successfulSourceCount)
      ? Math.max(0, Math.min(20, candidate.successfulSourceCount))
      : 0,
    outboundDeliveryAttempted: false,
    weComResult,
    weComResultOutbox,
    weComResultDeadLetters,
  }
}

const yilianRepairStatusRecordFor = (hotelId) =>
  yilianRepairStatusesByHotel.get(hotelId) ?? defaultYilianRepairStatus()

const persistYilianRepairStatuses = () => {
  if (!yilianRepairStatusPath) return
  mkdirSync(dirname(yilianRepairStatusPath), { recursive: true })
  const temporaryPath = `${yilianRepairStatusPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(
      Object.fromEntries(yilianRepairStatusesByHotel),
      null,
      2,
    )}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, yilianRepairStatusPath)
}

const updateYilianRepairStatus = (hotelId, patch) => {
  const hadPrevious = yilianRepairStatusesByHotel.has(hotelId)
  const previous = yilianRepairStatusesByHotel.get(hotelId)
  const next = normalizeYilianRepairStatus({
    ...yilianRepairStatusRecordFor(hotelId),
    ...patch,
  })
  yilianRepairStatusesByHotel.set(hotelId, next)
  try {
    persistYilianRepairStatuses()
  } catch (error) {
    if (hadPrevious) yilianRepairStatusesByHotel.set(hotelId, previous)
    else yilianRepairStatusesByHotel.delete(hotelId)
    throw error
  }
  return next
}

const yilianWeComResultsForRecord = (record) => [
  ...(record.weComResultOutbox ?? []),
  ...(record.weComResult ? [record.weComResult] : []),
]

const yilianWeComResultForOperation = (record, operationIdSha256) =>
  yilianWeComResultsForRecord(record).find((result) =>
    result.operationIdSha256 === operationIdSha256) ?? null

const updateYilianWeComResultForOperation = (
  hotelId,
  operationIdSha256,
  update,
) => {
  const record = yilianRepairStatusRecordFor(hotelId)
  let weComResult = record.weComResult
  let weComResultOutbox = [...(record.weComResultOutbox ?? [])]
  let weComResultDeadLetters = [...(record.weComResultDeadLetters ?? [])]
  const archiveDeadLetter = (result) => {
    if (
      result.deliveryState === 'DEAD_LETTER'
      && !weComResultDeadLetters.some((candidate) =>
        candidate.operationIdSha256 === result.operationIdSha256)
    ) {
      weComResultDeadLetters = [
        ...weComResultDeadLetters,
        result,
      ].slice(-YILIAN_WECOM_RESULT_OUTBOX_LIMIT)
    }
  }
  if (weComResult?.operationIdSha256 === operationIdSha256) {
    weComResult = update(weComResult)
    archiveDeadLetter(weComResult)
  } else {
    const index = weComResultOutbox.findIndex((result) =>
      result.operationIdSha256 === operationIdSha256)
    if (index < 0) return null
    const nextResult = update(weComResultOutbox[index])
    archiveDeadLetter(nextResult)
    if (nextResult.pending) weComResultOutbox[index] = nextResult
    else weComResultOutbox.splice(index, 1)
  }
  return updateYilianRepairStatus(hotelId, {
    weComResult,
    weComResultOutbox,
    weComResultDeadLetters,
  })
}

const startYilianWeComResultOperation = (hotelId, nextResult) => {
  const record = yilianRepairStatusRecordFor(hotelId)
  const current = record.weComResult
  const weComResultOutbox = [...(record.weComResultOutbox ?? [])]
  if (
    current?.pending
    && current.operationIdSha256 !== nextResult.operationIdSha256
  ) {
    if (current.state === 'RUNNING') {
      throw new Error('YILIAN_WECOM_RESULT_IN_PROGRESS')
    }
    if (
      !weComResultOutbox.some((result) =>
        result.operationIdSha256 === current.operationIdSha256)
    ) weComResultOutbox.push(current)
  }
  if (weComResultOutbox.length > YILIAN_WECOM_RESULT_OUTBOX_LIMIT) {
    throw new Error('YILIAN_WECOM_RESULT_OUTBOX_FULL')
  }
  return updateYilianRepairStatus(hotelId, {
    weComResult: {
      ...nextResult,
      deliveryState: 'PENDING',
      deliveryFailureCode: null,
    },
    weComResultOutbox,
  })
}

const YILIAN_SOURCE_CONTRACT_MIGRATION_TRIGGER =
  'STARTUP_SOURCE_CONTRACT_MIGRATION'
const YILIAN_INITIAL_ACTIVATION_TRIGGER = 'INITIAL_ACTIVATION_PENDING'
const YILIAN_WECOM_REPAIR_TRIGGER = 'WECOM_MANAGER_REPAIR'
const YILIAN_INTERACTIVE_REPAIR_TRIGGERS = new Set([
  'MANUAL_REPAIR',
  YILIAN_WECOM_REPAIR_TRIGGER,
])
const YILIAN_ACTIVATION_INTENT_TRIGGERS = new Set([
  YILIAN_INITIAL_ACTIVATION_TRIGGER,
  YILIAN_SOURCE_CONTRACT_MIGRATION_TRIGGER,
  'SCHEDULED_INITIAL_ACTIVATION',
  'MANUAL_REPAIR',
  YILIAN_WECOM_REPAIR_TRIGGER,
])

const yilianInitialActivationPending = (hotel, status) =>
  !hotel.collectionEnabled
  && YILIAN_ACTIVATION_INTENT_TRIGGERS.has(status.trigger)

const migratedYilianReportSources = (sources) => {
  const previousBySourceId = new Map(
    (Array.isArray(sources) ? sources : [])
      .map((source) => [source.sourceId, source]),
  )
  return defaultYilianReportSources().map((source) => {
    const previous = previousBySourceId.get(source.sourceId)
    if (!previous) return source
    return {
      ...source,
      enabled: previous.enabled,
      rowVersion: Number.isInteger(previous.rowVersion)
        ? previous.rowVersion + 1
        : source.rowVersion,
    }
  })
}

const migrateEmptyYilianReportSources = () => {
  if (reportSourceStoreInvalid) {
    throw new Error('REPORT_SOURCE_STORE_INVALID')
  }
  if (yilianRepairStatusStoreInvalid) {
    throw new Error('YILIAN_REPAIR_STATUS_STORE_INVALID')
  }
  const migrated = []
  for (const hotel of hotels.filter(
    (candidate) => candidate.pmsSystemCode === 'YILIAN_CLOUD',
  )) {
    const sources = reportSourcesByHotel.get(hotel.hotelId)
    const status = yilianRepairStatusRecordFor(hotel.hotelId)
    const sourceContractUnavailableAtStartup =
      !reportSourceHotelIdsRestoredAtStartup.has(hotel.hotelId)
      || (Array.isArray(sources) && sources.length === 0)
    const outdatedRealtimeContract = Array.isArray(sources)
      && sources.some((source) => {
        try {
          return new URL(source.endpointUrl).pathname
            === '/newPms/forwardRoomState/nowRoomState'
        } catch {
          return false
        }
      })
    const outdatedOrderPagination = Array.isArray(sources)
      && sources.some((source) => {
        try {
          const endpoint = new URL(source.endpointUrl)
          return endpoint.pathname === '/newPms/orderManage/selectAll'
            && endpoint.searchParams.get('pageSize') !== '100'
        } catch {
          return false
        }
      })
    const outdatedSourceContract =
      outdatedRealtimeContract || outdatedOrderPagination
    const failedOnMissingContract =
      status.state === 'FAILED'
      && status.lastErrorCode === 'YILIAN_SOURCE_CONTRACT_INVALID'
    const legacyInitialActivationPending =
      !hotel.collectionEnabled
      && pmsLoginCredentialsAvailable(hotel.hotelId)
      && status.state === 'IDLE'
      && status.trigger === null
      && status.lastAttemptAt === null
      && status.lastErrorCode === null
      && status.sourceCount === 0
    const interruptedMigration =
      status.state === 'IDLE'
      && status.trigger === YILIAN_SOURCE_CONTRACT_MIGRATION_TRIGGER
      && status.lastErrorCode === null
    if (
      !outdatedSourceContract
      && (
        !sourceContractUnavailableAtStartup
        || (
          !failedOnMissingContract
          && !legacyInitialActivationPending
          && !interruptedMigration
        )
      )
    ) continue

    reportSourcesByHotel.set(
      hotel.hotelId,
      outdatedSourceContract
        ? migratedYilianReportSources(sources)
        : defaultYilianReportSources(),
    )
    yilianRepairStatusesByHotel.set(
      hotel.hotelId,
      normalizeYilianRepairStatus({
        ...status,
        state: 'IDLE',
        trigger: YILIAN_SOURCE_CONTRACT_MIGRATION_TRIGGER,
        lastAttemptAt: null,
        lastCompletedAt: null,
        lastErrorCode: null,
        sourceCount: 3,
        successfulSourceCount: 0,
      }),
    )
    migrated.push({
      hotelId: hotel.hotelId,
      hotelCode: hotel.hotelCode,
      reason: outdatedRealtimeContract
        ? 'OUTDATED_REALTIME_ENDPOINT'
        : outdatedOrderPagination
          ? 'OUTDATED_ORDER_PAGINATION'
        : failedOnMissingContract
        ? 'FAILED_SOURCE_CONTRACT'
        : interruptedMigration
          ? 'INTERRUPTED_MIGRATION'
          : 'LEGACY_INITIAL_ACTIVATION',
    })
  }
  if (migrated.length === 0) return

  try {
    // Persist the marker first. If the second atomic write fails, the marker
    // makes the empty-source migration safely resumable on the next startup.
    persistYilianRepairStatuses()
    persistReportSources()
  } catch {
    process.stderr.write(`${JSON.stringify({
      event: 'YILIAN_SOURCE_CONTRACT_MIGRATION_FAILED',
      hotelIds: migrated.map((item) => item.hotelId),
      reasonCode: 'YILIAN_SOURCE_CONTRACT_MIGRATION_PERSIST_FAILED',
    })}\n`)
    throw new Error('YILIAN_SOURCE_CONTRACT_MIGRATION_PERSIST_FAILED')
  }
  for (const item of migrated) {
    process.stdout.write(`${JSON.stringify({
      event: 'YILIAN_SOURCE_CONTRACT_MIGRATED',
      migrationVersion: 3,
      ...item,
      sourceCount: 3,
    })}\n`)
  }
}

const yilianRepairStatusFor = (hotelId) => {
  const record = yilianRepairStatusRecordFor(hotelId)
  const credentialsConfigured = pmsLoginCredentialsAvailable(hotelId)
  const active = activeYilianRepairsByHotel.has(hotelId)
  const managerRecipientCount = weComRepairBotRecipientsForHotel(
    weComRepairBotCredentials ?? {},
    hotelId,
  ).length
  return {
    providerCode: 'YILIAN_CLOUD',
    portalUrl: YILIAN_LOGIN_URL,
    automationEnabled: yilianAssistedRepairEnabled,
    credentialsConfigured,
    managerNotificationReady:
      weComRepairBotReady() && managerRecipientCount > 0,
    managerRecipientCount,
    active,
    state: !yilianAssistedRepairEnabled
      ? 'DISABLED'
      : !credentialsConfigured
        ? 'CREDENTIALS_REQUIRED'
        : active
          ? 'RUNNING'
          : record.state,
    lastAttemptAt: record.lastAttemptAt,
    lastCompletedAt: record.lastCompletedAt,
    lastValidatedAt: record.lastValidatedAt,
    lastSucceededAt: record.lastSucceededAt,
    lastBusinessDate: record.lastBusinessDate,
    lastErrorCode: record.lastErrorCode,
    sourceCount: record.sourceCount,
    successfulSourceCount: record.successfulSourceCount,
    outboundDeliveryAttempted: false,
  }
}

const YILIAN_AUTOMATIC_RETRYABLE_ERRORS = new Set([
  'YILIAN_SESSION_REAUTH_REQUIRED',
  // Releases before the collector distinguished vendor code 202 persisted the
  // same expired-session response under this generic code. Keep that bounded
  // historical state eligible for the normal 30-minute reauthentication path;
  // new responses are classified as YILIAN_SESSION_REAUTH_REQUIRED above.
  'YILIAN_REPORT_CODE_REJECTED',
  'YILIAN_LOGIN_TIMEOUT',
  'YILIAN_CONFIRM_LOGIN_TIMEOUT',
  'YILIAN_BROWSER_LOGIN_FAILED',
  'YILIAN_REQUEST_TIMEOUT',
  'YILIAN_REQUEST_FAILED',
  'YILIAN_HTTP_ERROR',
  'YILIAN_EMPTY_RESPONSE',
  'YILIAN_RESPONSE_JSON_INVALID',
  'YILIAN_ORDER_PAGINATION_INCOMPLETE',
  'YILIAN_SHADOW_VALIDATION_FAILED',
  'YILIAN_TOKEN_PERSIST_FAILED',
  'YILIAN_SNAPSHOT_PERSIST_FAILED',
  'YILIAN_COLLECTION_DRAIN_TIMEOUT',
  'YILIAN_REPAIR_CONFIG_CHANGED',
  'YILIAN_REPAIR_INTERRUPTED',
])

const yilianRepairRetryAllowed = (record) =>
  !record.lastErrorCode
  || YILIAN_AUTOMATIC_RETRYABLE_ERRORS.has(record.lastErrorCode)

const yilianAutomaticRecoveryDue = (record, now = Date.now()) => {
  if (!yilianRepairRetryAllowed(record)) return false
  const lastActivityAt = Date.parse(
    record.lastCompletedAt ?? record.lastAttemptAt ?? '',
  )
  return !Number.isFinite(lastActivityAt)
    || now - lastActivityAt >= YILIAN_AUTO_RECOVERY_RETRY_MS
}

const LUOPAN_PROFILE_REF = /^[a-z0-9][a-z0-9_-]{0,39}$/
const LUOPAN_FINGERPRINT = /^[a-f0-9]{16}$/
const luopanSessionScope = (hotelId) => `luopan-session:${hotelId}`

const defaultLuopanBrowserConfig = () => ({
  providerCode: 'LUOPAN_CLOUD',
  portalUrl: 'http://bj.chinapms.com:8880/pms-web/login/login.do',
  enabled: false,
  profileRef: '',
  expectedHotelFingerprint: null,
  scopeStatus: 'NOT_VALIDATED',
  pollIntervalMinutes: REPORT_POLL_INTERVAL_MINUTES,
  lastValidatedAt: null,
  lastBusinessDate: null,
  lastCollectionStatus: 'NEVER',
  lastCollectionAt: null,
  lastErrorCode: null,
  rowVersion: 0,
})

const normalizeLuopanBrowserConfig = (value) => {
  const fallback = defaultLuopanBrowserConfig()
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return fallback
  }
  const profileRef =
    typeof value.profileRef === 'string'
    && LUOPAN_PROFILE_REF.test(value.profileRef)
      ? value.profileRef
      : ''
  const expectedHotelFingerprint =
    typeof value.expectedHotelFingerprint === 'string'
    && LUOPAN_FINGERPRINT.test(value.expectedHotelFingerprint)
      ? value.expectedHotelFingerprint
      : null
  const scopeStatus =
    expectedHotelFingerprint
    && value.scopeStatus === 'SINGLE_HOTEL_CONFIRMED'
      ? 'SINGLE_HOTEL_CONFIRMED'
      : 'NOT_VALIDATED'
  return {
    ...fallback,
    enabled:
      value.enabled === true
      && Boolean(profileRef)
      && scopeStatus === 'SINGLE_HOTEL_CONFIRMED',
    profileRef,
    expectedHotelFingerprint,
    scopeStatus,
    lastValidatedAt:
      typeof value.lastValidatedAt === 'string'
        ? value.lastValidatedAt
        : null,
    lastBusinessDate:
      typeof value.lastBusinessDate === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(value.lastBusinessDate)
        ? value.lastBusinessDate
        : null,
    lastCollectionStatus:
      ['NEVER', 'COMPLETE', 'PARTIAL', 'FAILED'].includes(
        value.lastCollectionStatus,
      )
        ? value.lastCollectionStatus
        : 'NEVER',
    lastCollectionAt:
      typeof value.lastCollectionAt === 'string'
        ? value.lastCollectionAt
        : null,
    lastErrorCode:
      typeof value.lastErrorCode === 'string'
        ? value.lastErrorCode
        : null,
    rowVersion:
      Number.isInteger(value.rowVersion) && value.rowVersion >= 0
        ? value.rowVersion
        : 0,
  }
}

const luopanRepairProfileReady = (config) => Boolean(
  config?.profileRef
  && (
    config.enabled === true
    || (
      config.lastErrorCode === 'LUOPAN_REAUTH_REQUIRED'
      && typeof config.expectedHotelFingerprint === 'string'
      && LUOPAN_FINGERPRINT.test(config.expectedHotelFingerprint)
      && typeof config.lastValidatedAt === 'string'
      && config.lastValidatedAt.length > 0
    )
  ),
)

const luopanBrowserConfigRecordFor = (hotelId) =>
  luopanBrowserConfigsByHotel.get(hotelId)
  ?? defaultLuopanBrowserConfig()

const luopanBrowserConfigFor = (hotelId) => {
  const config = luopanBrowserConfigRecordFor(hotelId)
  return {
    providerCode: config.providerCode,
    portalUrl: config.portalUrl,
    enabled: config.enabled,
    profileRef: config.profileRef,
    hotelFingerprintConfigured:
      Boolean(config.expectedHotelFingerprint),
    scopeStatus: config.scopeStatus,
    pollIntervalMinutes: REPORT_POLL_INTERVAL_MINUTES,
    lastValidatedAt: config.lastValidatedAt,
    lastBusinessDate: config.lastBusinessDate,
    lastCollectionStatus: config.lastCollectionStatus,
    lastCollectionAt: config.lastCollectionAt,
    lastErrorCode: config.lastErrorCode,
    loginMode: 'CONTROLLED_BROWSER_MANUAL_SESSION',
    automaticCredentialLoginEnabled: false,
    encryptedSessionConfigured:
      luopanSessionStatesByHotel.has(hotelId),
    rowVersion: config.rowVersion,
  }
}

const luopanBrowserRepairFor = (hotelId) => {
  const config = luopanBrowserConfigRecordFor(hotelId)
  return {
    providerCode: config.providerCode,
    portalUrl: config.portalUrl,
    enabled: config.enabled,
    profileConfigured: Boolean(config.profileRef),
    scopeStatus: config.scopeStatus,
    lastValidatedAt: config.lastValidatedAt,
    lastBusinessDate: config.lastBusinessDate,
    lastCollectionStatus: config.lastCollectionStatus,
    lastCollectionAt: config.lastCollectionAt,
    lastErrorCode: config.lastErrorCode,
  }
}

const persistLuopanBrowserConfigs = () => {
  if (!luopanBrowserConfigPath) return
  mkdirSync(dirname(luopanBrowserConfigPath), { recursive: true })
  const temporaryPath = `${luopanBrowserConfigPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(
      Object.fromEntries(luopanBrowserConfigsByHotel),
      null,
      2,
    )}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, luopanBrowserConfigPath)
}

const persistLuopanSessionStates = () => {
  if (!luopanSessionSecretPath) return
  mkdirSync(dirname(luopanSessionSecretPath), { recursive: true })
  const encrypted = Object.fromEntries(
    [...luopanSessionStatesByHotel.entries()].map(
      ([hotelId, sessionState]) => [
        hotelId,
        encryptCookie(
          JSON.stringify(normalizeLuopanSessionState(sessionState)),
          cookieSecretKey,
          luopanSessionScope(hotelId),
        ),
      ],
    ),
  )
  const temporaryPath = `${luopanSessionSecretPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(encrypted, null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, luopanSessionSecretPath)
}

const allowedOtaPlatforms = new Set([
  'CTRIP',
  'MEITUAN',
  'FLIGGY',
  'DOUYIN',
  'QUNAR',
  'TONGCHENG',
  'OTHER',
])

const otaSecretScope = (hotelId, sourceId, kind) =>
  `ota-source:${hotelId}:${sourceId}:${kind}`

const normalizeOtaCredentials = (credentials) => {
  if (!credentials || typeof credentials !== 'object') {
    throw new Error('OTA_LOGIN_CREDENTIALS_INVALID')
  }
  const account = typeof credentials.account === 'string'
    ? credentials.account.trim()
    : ''
  const password = typeof credentials.password === 'string'
    ? credentials.password
    : ''
  if (
    account.length < 1
    || account.length > 256
    || password.length < 1
    || password.length > 4096
    || /[\r\n\u0000]/.test(account)
    || /[\r\n\u0000]/.test(password)
  ) {
    throw new Error('OTA_LOGIN_CREDENTIALS_INVALID')
  }
  return { account, password }
}

const normalizeOtaUrl = (value) => {
  let url
  try {
    url = new URL(value)
    if (url.hostname.toLowerCase() === 'h5api.m.fliggy.com') {
      url = new URL(sanitizeFliggyEndpointUrl(url))
    }
  } catch {
    throw new Error('OTA_SOURCE_URL_INVALID')
  }
  if (
    url.protocol !== 'https:'
    || url.username
    || url.password
    || url.hash
    || [...url.searchParams.keys()].some((key) =>
      sensitiveQueryKey.test(key)
      && !(
        url.hostname.toLowerCase() === 'h5api.m.fliggy.com'
        && key.toLowerCase() === 'appkey'
      ))
  ) {
    throw new Error('OTA_SOURCE_URL_UNSAFE')
  }
  return url.toString()
}

const normalizeOptionalOtaUrl = (value) => {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') {
    throw new Error('OTA_SOURCE_URL_INVALID')
  }
  const normalized = value.trim()
  return normalized ? normalizeOtaUrl(normalized) : ''
}

const otaUpdateValid = (update, kind) => {
  if (
    !update
    || typeof update !== 'object'
    || !['KEEP', 'REPLACE', 'CLEAR'].includes(update.action)
  ) {
    return false
  }
  if (kind === 'COOKIE') {
    return update.action === 'REPLACE'
      ? typeof update.value === 'string'
      : !Object.hasOwn(update, 'value')
  }
  return update.action === 'REPLACE'
    ? typeof update.account === 'string'
      && typeof update.password === 'string'
    : !Object.hasOwn(update, 'account')
      && !Object.hasOwn(update, 'password')
}

const normalizeOtaSources = (
  input,
  previousSources = [],
  { persisted = false } = {},
) => {
  if (!Array.isArray(input) || input.length > 10) {
    throw new Error('OTA_SOURCES_INVALID')
  }
  const previousById = new Map(
    previousSources.map((source) => [source.sourceId, source]),
  )
  const normalized = input.map((source) => {
    const previous = previousById.get(source?.sourceId)
    const cookieUpdate = source?.cookieUpdate ?? { action: 'KEEP' }
    const credentialUpdate =
      source?.credentialUpdate ?? { action: 'KEEP' }
    const requestPayloadJson =
      typeof source?.requestPayloadJson === 'string'
        ? source.requestPayloadJson.trim()
        : ''
    let requestPayload = null
    if (requestPayloadJson) {
      if (requestPayloadJson.length > 20_000) {
        throw new Error('OTA_REQUEST_PAYLOAD_INVALID')
      }
      try {
        requestPayload = JSON.parse(requestPayloadJson)
      } catch {
        throw new Error('OTA_REQUEST_PAYLOAD_INVALID')
      }
      if (
        requestPayload === null
        || typeof requestPayload !== 'object'
        || Array.isArray(requestPayload)
        || requestPayloadContainsSensitiveKey(requestPayload)
      ) {
        throw new Error('OTA_REQUEST_PAYLOAD_INVALID')
      }
    }
    if (
      !source
      || typeof source !== 'object'
      || typeof source.sourceId !== 'string'
      || !SIMULATION_HOTEL_ID.test(source.sourceId)
      || typeof source.displayName !== 'string'
      || source.displayName.trim().length < 1
      || source.displayName.trim().length > 80
      || !allowedOtaPlatforms.has(source.platformCode)
      || !['GET', 'POST'].includes(source.requestMethod)
      || (
        source.requestMethod === 'GET'
        && requestPayload !== null
      )
      || (
        !allowedOtaPollIntervals.has(source.pollIntervalMinutes)
        && !(
          persisted
          && source.pollIntervalPolicyVersion !== 1
          && [5, 10, 15].includes(source.pollIntervalMinutes)
        )
      )
      || typeof source.enabled !== 'boolean'
      || !Number.isInteger(source.rowVersion)
      || source.rowVersion < 0
      || !otaUpdateValid(cookieUpdate, 'COOKIE')
      || !otaUpdateValid(credentialUpdate, 'CREDENTIALS')
    ) {
      throw new Error('OTA_SOURCE_SCHEMA_INVALID')
    }
    if (
      !persisted
      && (
        (previous && source.rowVersion !== previous.rowVersion)
        || (!previous && source.rowVersion !== 0)
      )
    ) {
      throw new Error('OTA_SOURCE_VERSION_CONFLICT')
    }
    const lastState = persisted ? source : previous
    const pollIntervalMinutes =
      persisted && source.pollIntervalPolicyVersion !== 1
        ? OTA_DEFAULT_POLL_INTERVAL_MINUTES
        : source.pollIntervalMinutes
    const normalizedPortalUrl = normalizeOptionalOtaUrl(source.portalUrl)
    const normalizedDataEndpointUrl = normalizeOptionalOtaUrl(
      source.dataEndpointUrl,
    )
    const normalizedRequestPayloadJson =
      requestPayload === null ? '' : JSON.stringify(requestPayload)
    const sourceConfigurationChanged = !previous || [
      ['displayName', source.displayName.trim()],
      ['platformCode', source.platformCode],
      ['portalUrl', normalizedPortalUrl],
      ['dataEndpointUrl', normalizedDataEndpointUrl],
      ['requestMethod', source.requestMethod],
      ['requestPayloadJson', normalizedRequestPayloadJson],
      ['pollIntervalMinutes', pollIntervalMinutes],
      ['enabled', source.enabled],
    ].some(([key, value]) => previous?.[key] !== value)
      || cookieUpdate.action !== 'KEEP'
      || credentialUpdate.action !== 'KEEP'
    return {
      sourceId: source.sourceId,
      displayName: source.displayName.trim(),
      platformCode: source.platformCode,
      portalUrl: normalizeOptionalOtaUrl(source.portalUrl),
      dataEndpointUrl: normalizeOptionalOtaUrl(source.dataEndpointUrl),
      requestMethod: source.requestMethod,
      requestPayloadJson: normalizedRequestPayloadJson,
      pollIntervalMinutes,
      pollIntervalPolicyVersion: 1,
      enabled: source.enabled,
      lastRefreshStatus:
        ['NEVER', 'COMPLETE', 'FAILED'].includes(
          lastState?.lastRefreshStatus,
        )
          ? lastState.lastRefreshStatus
          : 'NEVER',
      lastRefreshAt:
        typeof lastState?.lastRefreshAt === 'string'
          ? lastState.lastRefreshAt
          : null,
      lastErrorCode:
        typeof lastState?.lastErrorCode === 'string'
          ? lastState.lastErrorCode
          : null,
      lastSummary:
        lastState?.lastSummary
        && typeof lastState.lastSummary === 'object'
        && !Array.isArray(lastState.lastSummary)
          ? lastState.lastSummary
          : null,
      autoLoginEnabled:
        source.platformCode === 'FLIGGY'
        && Boolean(lastState?.autoLoginEnabled),
      lastLoginStatus:
        source.platformCode === 'FLIGGY'
        && [
          'NEVER',
          'RUNNING',
          'AUTHENTICATED',
          'VERIFICATION_REQUIRED',
          'EXTERNAL_VERIFICATION_REQUIRED',
          'FAILED',
          'RATE_LIMITED',
        ].includes(lastState?.lastLoginStatus)
          ? lastState.lastLoginStatus
          : 'NEVER',
      lastLoginAttemptAt:
        typeof lastState?.lastLoginAttemptAt === 'string'
          ? lastState.lastLoginAttemptAt
          : null,
      lastLoginAt:
        typeof lastState?.lastLoginAt === 'string'
          ? lastState.lastLoginAt
          : null,
      lastLoginErrorCode:
        typeof lastState?.lastLoginErrorCode === 'string'
          ? lastState.lastLoginErrorCode
          : null,
      loginAttemptWindowStartedAt:
        typeof lastState?.loginAttemptWindowStartedAt === 'string'
          ? lastState.loginAttemptWindowStartedAt
          : null,
      loginAttemptCount:
        Number.isInteger(lastState?.loginAttemptCount)
        && lastState.loginAttemptCount >= 0
        && lastState.loginAttemptCount
          <= fliggyControlledLoginPolicy.maxAttemptsPerWindow
          ? lastState.loginAttemptCount
          : 0,
      rowVersion: persisted
        ? source.rowVersion
        : sourceConfigurationChanged
          ? (previous?.rowVersion ?? 0) + 1
          : previous.rowVersion,
    }
  })
  if (
    new Set(normalized.map((source) => source.sourceId)).size
    !== normalized.length
  ) {
    throw new Error('OTA_SOURCE_DUPLICATE')
  }
  return normalized
}

const assertOtaSourceDeletions = (
  input,
  previousSources,
  remainingSources,
) => {
  if (!Array.isArray(input) || input.length > 10) {
    throw new Error('OTA_SOURCE_VERSION_CONFLICT')
  }
  const remainingIds = new Set(remainingSources.map(
    (source) => source.sourceId,
  ))
  const previousById = new Map(previousSources.map(
    (source) => [source.sourceId, source],
  ))
  const omittedIds = previousSources
    .filter((source) => !remainingIds.has(source.sourceId))
    .map((source) => source.sourceId)
  const deletionIds = new Set()
  for (const deletion of input) {
    const previous = previousById.get(deletion?.sourceId)
    if (
      !deletion
      || typeof deletion !== 'object'
      || !previous
      || remainingIds.has(deletion.sourceId)
      || !Number.isInteger(deletion.expectedRowVersion)
      || deletion.expectedRowVersion !== previous.rowVersion
      || deletionIds.has(deletion.sourceId)
    ) {
      throw new Error('OTA_SOURCE_VERSION_CONFLICT')
    }
    deletionIds.add(deletion.sourceId)
  }
  if (
    deletionIds.size !== omittedIds.length
    || omittedIds.some((sourceId) => !deletionIds.has(sourceId))
  ) {
    throw new Error('OTA_SOURCE_VERSION_CONFLICT')
  }
}

const otaSecretsForHotel = (hotelId) =>
  otaSourceSecretsByHotel.get(hotelId) ?? {}

const otaSecretValuesFor = (hotelId, sourceId) => {
  const records = otaSecretsForHotel(hotelId)[sourceId] ?? {}
  const values = {}
  if (records.cookie) {
    values.cookie = decryptCookie(
      records.cookie,
      cookieSecretKey,
      otaSecretScope(hotelId, sourceId, 'cookie'),
    )
  }
  if (records.credentials) {
    values.credentials = normalizeOtaCredentials(JSON.parse(decryptCookie(
      records.credentials,
      cookieSecretKey,
      otaSecretScope(hotelId, sourceId, 'credentials'),
    )))
  }
  return values
}

const applyOtaSecretUpdates = (hotelId, input) => {
  const current = otaSecretsForHotel(hotelId)
  const next = {}
  for (const source of input) {
    const records = { ...(current[source.sourceId] ?? {}) }
    const cookieUpdate = source.cookieUpdate ?? { action: 'KEEP' }
    const credentialUpdate =
      source.credentialUpdate ?? { action: 'KEEP' }
    if (cookieUpdate.action === 'REPLACE') {
      records.cookie = encryptCookie(
        cookieUpdate.value,
        cookieSecretKey,
        otaSecretScope(hotelId, source.sourceId, 'cookie'),
      )
    } else if (cookieUpdate.action === 'CLEAR') {
      delete records.cookie
    }
    if (credentialUpdate.action === 'REPLACE') {
      records.credentials = encryptCookie(
        JSON.stringify(normalizeOtaCredentials(credentialUpdate)),
        cookieSecretKey,
        otaSecretScope(hotelId, source.sourceId, 'credentials'),
      )
    } else if (credentialUpdate.action === 'CLEAR') {
      delete records.credentials
    }
    if (records.cookie || records.credentials) {
      next[source.sourceId] = records
    }
  }
  otaSourceSecretsByHotel.set(hotelId, next)
}

const decorateOtaSources = (hotelId, sources) => {
  const secrets = otaSecretsForHotel(hotelId)
  return sources.map((source) => {
    const { pollIntervalPolicyVersion: _policyVersion, ...view } = source
    return {
      ...view,
      cookieConfigured: Boolean(secrets[source.sourceId]?.cookie),
      cookieUpdatedAt:
        secrets[source.sourceId]?.cookie?.updatedAt ?? null,
      credentialsConfigured:
        Boolean(secrets[source.sourceId]?.credentials),
      credentialsUpdatedAt:
        secrets[source.sourceId]?.credentials?.updatedAt ?? null,
      loginMode: source.platformCode === 'FLIGGY'
        ? 'CONTROLLED_BROWSER_CREDENTIALS'
        : 'CONTROLLED_LOGIN_PENDING',
      loginExecutionEnabled: source.platformCode === 'FLIGGY',
    }
  })
}

const persistOtaSources = () => {
  if (!otaSourceConfigPath) return
  mkdirSync(dirname(otaSourceConfigPath), { recursive: true })
  const temporaryPath = `${otaSourceConfigPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(Object.fromEntries(otaSourcesByHotel), null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, otaSourceConfigPath)
}

const persistOtaSecrets = () => {
  if (!otaSourceSecretPath) return
  mkdirSync(dirname(otaSourceSecretPath), { recursive: true })
  const temporaryPath = `${otaSourceSecretPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(
      Object.fromEntries(otaSourceSecretsByHotel),
      null,
      2,
    )}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, otaSourceSecretPath)
}

const recoverInterruptedOtaControlledLoginStates = () => {
  let recovered = false
  for (const [hotelId, sources] of otaSourcesByHotel) {
    const updated = sources.map((source) => {
      if (
        source.platformCode !== 'FLIGGY'
        || !['RUNNING', 'VERIFICATION_REQUIRED'].includes(
          source.lastLoginStatus,
        )
      ) return source
      recovered = true
      return {
        ...source,
        lastLoginStatus: 'FAILED',
        lastLoginErrorCode: 'OTA_FLIGGY_LOGIN_INTERRUPTED',
      }
    })
    otaSourcesByHotel.set(hotelId, updated)
  }
  if (!recovered) return
  try {
    persistOtaSources()
  } catch {
    process.stderr.write(
      'REVIEW_OTA_CONTROLLED_LOGIN_RECOVERY_PERSIST_FAILED\n',
    )
  }
}

if (dataPath && existsSync(dataPath)) {
  try {
    const persisted = JSON.parse(readFileSync(dataPath, 'utf8'))
    if (persisted && typeof persisted === 'object' && !Array.isArray(persisted)) {
      const restored = new Map()
      for (const [hotelId, sources] of Object.entries(persisted)) {
        if (!registeredHotelFor(hotelId)) continue
        const normalized = normalizeReportSources(
          sources.map((source) => ({
            ...source,
            // Legacy rows without version evidence must not become an untouched v1 preset.
            rowVersion: source.endpointUrl === BIEYANGHONG_FORECAST_ENDPOINT
              && !(Number.isSafeInteger(source.rowVersion) && source.rowVersion > 0)
              ? 1 : Math.max(0, Number(source.rowVersion ?? 1) - 1),
          })),
        )
        restored.set(hotelId, normalized)
      }
      for (const [hotelId, sources] of restored) {
        reportSourcesByHotel.set(hotelId, sources)
        reportSourceHotelIdsRestoredAtStartup.add(hotelId)
      }
    }
  } catch {
    reportSourceStoreInvalid = true
    process.stderr.write('REVIEW_REPORT_SOURCE_STORE_IGNORED\n')
  }
}

ensureReportSourcesForEveryHotel()

if (existsSync(cookieSecretsPath)) {
  try {
    const persistedSecrets = JSON.parse(
      readFileSync(cookieSecretsPath, 'utf8'),
    )
    if (!persistedSecrets || typeof persistedSecrets !== 'object' || Array.isArray(persistedSecrets)) {
      throw new Error('COOKIE_SECRET_STORE_INVALID')
    }
    {
      for (const [hotelId, sourceSecrets] of Object.entries(persistedSecrets)) {
        if (!registeredHotelFor(hotelId)) continue
        if (!sourceSecrets || typeof sourceSecrets !== 'object' || Array.isArray(sourceSecrets)) {
          invalidCookieSecretHotelIds.add(hotelId)
          unreadableCookieSecretsByHotel.set(hotelId, sourceSecrets)
          continue
        }
        const verified = {}
        try {
          for (const [sourceId, record] of Object.entries(sourceSecrets)) {
            decryptCookie(record, cookieSecretKey, cookieScope(hotelId, sourceId))
            verified[sourceId] = record
          }
          cookieSecretsByHotel.set(hotelId, verified)
        } catch {
          invalidCookieSecretHotelIds.add(hotelId)
          unreadableCookieSecretsByHotel.set(hotelId, sourceSecrets)
          process.stderr.write('REVIEW_COOKIE_SECRET_HOTEL_STORE_IGNORED\n')
        }
      }
    }
  } catch {
    cookieSecretStoreInvalid = true
    process.stderr.write('REVIEW_COOKIE_SECRET_STORE_IGNORED\n')
  }
}

if (pmsLoginSecretPath && existsSync(pmsLoginSecretPath)) {
  try {
    const persistedCredentials = JSON.parse(
      readFileSync(pmsLoginSecretPath, 'utf8'),
    )
    if (
      persistedCredentials
      && typeof persistedCredentials === 'object'
      && !Array.isArray(persistedCredentials)
    ) {
      for (const [hotelId, record] of Object.entries(persistedCredentials)) {
        if (!registeredHotelFor(hotelId)) continue
        try {
          readPmsLoginSecret(hotelId, record)
          pmsLoginSecretsByHotel.set(hotelId, record)
        } catch {
          process.stderr.write('REVIEW_PMS_LOGIN_SECRET_RECORD_IGNORED\n')
        }
      }
    }
  } catch {
    process.stderr.write('REVIEW_PMS_LOGIN_SECRET_STORE_IGNORED\n')
  }
}

if (yilianRepairStatusPath && existsSync(yilianRepairStatusPath)) {
  try {
    const persistedStatuses = JSON.parse(
      readFileSync(yilianRepairStatusPath, 'utf8'),
    )
    if (
      persistedStatuses
      && typeof persistedStatuses === 'object'
      && !Array.isArray(persistedStatuses)
    ) {
      let recoveredInterruptedStatus = false
      for (const [hotelId, status] of Object.entries(persistedStatuses)) {
        const hotel = registeredHotelFor(hotelId)
        if (hotel?.pmsSystemCode !== 'YILIAN_CLOUD') continue
        const normalized = normalizeYilianRepairStatus(status)
        const pendingRunningResult =
          normalized.weComResult?.pending === true
          && normalized.weComResult.state === 'RUNNING'
        const resultStartedAt = Date.parse(
          normalized.weComResult?.startedAt ?? '',
        )
        const topLevelCompletedAt = Date.parse(
          normalized.lastCompletedAt ?? '',
        )
        const completedResultEvidence = pendingRunningResult
          && ['SUCCEEDED', 'FAILED', 'HUMAN_AUTHORIZATION_REQUIRED'].includes(
            normalized.state,
          )
          && Number.isFinite(resultStartedAt)
          && Number.isFinite(topLevelCompletedAt)
          && topLevelCompletedAt >= resultStartedAt
        const topLevelInterrupted = normalized.state === 'RUNNING'
        const resultInterrupted =
          pendingRunningResult && !completedResultEvidence
        const interrupted = topLevelInterrupted || resultInterrupted
        const interruptedAt = interrupted
          ? new Date().toISOString()
          : null
        const recovered = interrupted
          ? normalizeYilianRepairStatus({
            ...normalized,
            state: 'FAILED',
            lastCompletedAt: interruptedAt,
            lastErrorCode: 'YILIAN_REPAIR_INTERRUPTED',
            weComResult: resultInterrupted
              ? {
                ...normalized.weComResult,
                state: 'FAILED',
                completedAt: interruptedAt,
                lastErrorCode: 'YILIAN_REPAIR_INTERRUPTED',
              }
              : normalized.weComResult,
          })
          : completedResultEvidence
            ? normalizeYilianRepairStatus({
              ...normalized,
              weComResult: {
                ...normalized.weComResult,
                state: normalized.state,
                completedAt: normalized.lastCompletedAt,
                lastErrorCode: normalized.lastErrorCode,
                lastBusinessDate: normalized.lastBusinessDate,
                sourceCount: normalized.sourceCount,
                successfulSourceCount: normalized.successfulSourceCount,
              },
            })
            : normalized
        yilianRepairStatusesByHotel.set(hotelId, recovered)
        recoveredInterruptedStatus ||= interrupted || completedResultEvidence
      }
      if (recoveredInterruptedStatus) {
        persistYilianRepairStatuses()
      }
    }
  } catch {
    yilianRepairStatusStoreInvalid = true
    process.stderr.write('REVIEW_YILIAN_REPAIR_STATUS_STORE_IGNORED\n')
  }
}

migrateEmptyYilianReportSources()

if (luopanBrowserConfigPath && existsSync(luopanBrowserConfigPath)) {
  try {
    const persistedConfigs = JSON.parse(
      readFileSync(luopanBrowserConfigPath, 'utf8'),
    )
    if (
      persistedConfigs
      && typeof persistedConfigs === 'object'
      && !Array.isArray(persistedConfigs)
    ) {
      for (const [hotelId, config] of Object.entries(persistedConfigs)) {
        if (!registeredHotelFor(hotelId)) continue
        luopanBrowserConfigsByHotel.set(
          hotelId,
          normalizeLuopanBrowserConfig(config),
        )
      }
    }
  } catch {
    process.stderr.write('REVIEW_LUOPAN_BROWSER_CONFIG_STORE_IGNORED\n')
  }
}

if (luopanSessionSecretPath && existsSync(luopanSessionSecretPath)) {
  try {
    const persistedSessions = JSON.parse(
      readFileSync(luopanSessionSecretPath, 'utf8'),
    )
    if (
      persistedSessions
      && typeof persistedSessions === 'object'
      && !Array.isArray(persistedSessions)
    ) {
      for (const [hotelId, record] of Object.entries(persistedSessions)) {
        if (!registeredHotelFor(hotelId)) continue
        const plaintext = decryptCookie(
          record,
          cookieSecretKey,
          luopanSessionScope(hotelId),
        )
        luopanSessionStatesByHotel.set(
          hotelId,
          normalizeLuopanSessionState(JSON.parse(plaintext)),
        )
      }
    }
  } catch {
    process.stderr.write('REVIEW_LUOPAN_SESSION_SECRET_STORE_IGNORED\n')
  }
}

if (otaSourceConfigPath && existsSync(otaSourceConfigPath)) {
  try {
    const persistedConfigs = JSON.parse(
      readFileSync(otaSourceConfigPath, 'utf8'),
    )
    if (
      persistedConfigs
      && typeof persistedConfigs === 'object'
      && !Array.isArray(persistedConfigs)
    ) {
      for (const [hotelId, sources] of Object.entries(persistedConfigs)) {
        if (!registeredHotelFor(hotelId)) continue
        otaSourcesByHotel.set(
          hotelId,
          pairOtaReviewAndOrderSources(
            normalizeOtaSources(sources, [], { persisted: true }),
          ),
        )
      }
    }
  } catch {
    process.stderr.write('REVIEW_OTA_SOURCE_STORE_IGNORED\n')
  }
}

recoverInterruptedOtaControlledLoginStates()

const otaRoomTypeCatalogFingerprint = (hotelId, source) => {
  return createHash('sha256')
    .update(JSON.stringify({
      hotelId,
      sourceId: source.sourceId,
      platformCode: source.platformCode,
      dataEndpointUrl: source.dataEndpointUrl,
      requestMethod: source.requestMethod,
      requestPayloadJson: source.requestPayloadJson,
    }))
    .digest('hex')
}

const otaRoomTypeCatalogMatchesSource = (hotelId, catalog, source) => (
  Boolean(catalog)
  && catalog.platformCode === source.platformCode
  && (
    typeof catalog.sourceFingerprint === 'string'
      ? catalog.sourceFingerprint
        === otaRoomTypeCatalogFingerprint(hotelId, source)
      : catalog.sourceRowVersion === source.rowVersion
  )
)

if (otaRoomTypeCatalogPath && existsSync(otaRoomTypeCatalogPath)) {
  try {
    const persistedCatalogs = JSON.parse(
      readFileSync(otaRoomTypeCatalogPath, 'utf8'),
    )
    if (
      persistedCatalogs
      && typeof persistedCatalogs === 'object'
      && !Array.isArray(persistedCatalogs)
    ) {
      for (const [hotelId, sourceCatalogs] of Object.entries(
        persistedCatalogs,
      )) {
        if (
          !registeredHotelFor(hotelId)
          || !sourceCatalogs
          || typeof sourceCatalogs !== 'object'
          || Array.isArray(sourceCatalogs)
        ) continue
        const configuredSources = new Map(
          (otaSourcesByHotel.get(hotelId) ?? [])
            .map((source) => [source.sourceId, source]),
        )
        const normalized = {}
        for (const [sourceId, catalog] of Object.entries(sourceCatalogs)) {
          const source = configuredSources.get(sourceId)
          if (
            !source
            || !catalog
            || typeof catalog !== 'object'
            || Array.isArray(catalog)
          ) continue
          normalized[sourceId] = {
            sourceId,
            platformCode: source.platformCode,
            displayName: source.displayName,
            sourceRowVersion:
              Number.isInteger(catalog.sourceRowVersion)
                ? catalog.sourceRowVersion
                : null,
            sourceFingerprint:
              typeof catalog.sourceFingerprint === 'string'
              && /^[a-f0-9]{64}$/.test(catalog.sourceFingerprint)
                ? catalog.sourceFingerprint
                : null,
            observedAt:
              typeof catalog.observedAt === 'string'
                ? catalog.observedAt
                : null,
            roomTypes: mergeRoomTypeCatalogs(catalog.roomTypes),
          }
        }
        otaRoomTypeCatalogsByHotel.set(hotelId, normalized)
      }
    }
  } catch {
    process.stderr.write('REVIEW_OTA_ROOM_TYPE_CATALOG_STORE_IGNORED\n')
  }
}

const replaceMapContents = (target, replacement) => {
  target.clear()
  for (const [key, value] of replacement) target.set(key, value)
}

const persistOtaRoomTypeCatalogs = (
  catalogsByHotel = otaRoomTypeCatalogsByHotel,
) => {
  if (!otaRoomTypeCatalogPath) return
  mkdirSync(dirname(otaRoomTypeCatalogPath), { recursive: true })
  const temporaryPath = `${otaRoomTypeCatalogPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(
      Object.fromEntries(catalogsByHotel),
      null,
      2,
    )}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, otaRoomTypeCatalogPath)
}

const updateOtaRoomTypeCatalog = ({
  hotelId,
  source,
  roomTypes,
  observedAt,
}) => {
  const current = { ...(otaRoomTypeCatalogsByHotel.get(hotelId) ?? {}) }
  const observedRoomTypes = mergeRoomTypeCatalogs(roomTypes)
  if (observedRoomTypes.length === 0) return false
  const existing = current[source.sourceId]
  const sameConnectorVersion = otaRoomTypeCatalogMatchesSource(
    hotelId,
    existing,
    source,
  )
  const pinnedRoomTypeCodes = sameConnectorVersion
    ? hotSellingRoomTypesFor(hotelId).mappings
      .filter((mapping) => mapping.sourceId === source.sourceId)
      .map((mapping) => mapping.otaRoomTypeCode)
    : []
  const normalizedRoomTypes = mergeRoomTypeCatalogsPreserving(
    [sameConnectorVersion ? existing.roomTypes : [], observedRoomTypes],
    pinnedRoomTypeCodes,
  )
  current[source.sourceId] = {
    sourceId: source.sourceId,
    platformCode: source.platformCode,
    displayName: source.displayName,
    sourceRowVersion: source.rowVersion,
    sourceFingerprint: otaRoomTypeCatalogFingerprint(hotelId, source),
    observedAt,
    roomTypes: normalizedRoomTypes,
  }
  const nextCatalogs = new Map(otaRoomTypeCatalogsByHotel)
  nextCatalogs.set(hotelId, current)
  persistOtaRoomTypeCatalogs(nextCatalogs)
  replaceMapContents(otaRoomTypeCatalogsByHotel, nextCatalogs)
  return true
}

if (otaSourceSecretPath && existsSync(otaSourceSecretPath)) {
  try {
    const persistedSecrets = JSON.parse(
      readFileSync(otaSourceSecretPath, 'utf8'),
    )
    if (
      persistedSecrets
      && typeof persistedSecrets === 'object'
      && !Array.isArray(persistedSecrets)
    ) {
      for (const [hotelId, sourceSecrets] of Object.entries(
        persistedSecrets,
      )) {
        if (
          !registeredHotelFor(hotelId)
          || !sourceSecrets
          || typeof sourceSecrets !== 'object'
          || Array.isArray(sourceSecrets)
        ) {
          continue
        }
        otaSourceSecretsByHotel.set(hotelId, sourceSecrets)
        for (const sourceId of Object.keys(sourceSecrets)) {
          otaSecretValuesFor(hotelId, sourceId)
        }
      }
    }
  } catch {
    otaSourceSecretsByHotel.clear()
    process.stderr.write('REVIEW_OTA_SECRET_STORE_IGNORED\n')
  }
}

if (businessDayControlPath && existsSync(businessDayControlPath)) {
  try {
    const persistedControls = JSON.parse(
      readFileSync(businessDayControlPath, 'utf8'),
    )
    for (const [hotelId, control] of Object.entries(persistedControls)) {
      if (
        !registeredHotelFor(hotelId)
        || !control
        || typeof control !== 'object'
        || !/^\d{4}-\d{2}-\d{2}$/.test(control.businessDate)
      ) {
        continue
      }
      businessDayControlsByHotel.set(hotelId, {
        businessDate: control.businessDate,
        mode: 'PMS_CONFIRMED',
        source:
          typeof control.source === 'string' ? control.source : null,
        businessDateStartedAt:
          typeof control.businessDateStartedAt === 'string'
            && Number.isFinite(
              new Date(control.businessDateStartedAt).getTime(),
            )
            ? control.businessDateStartedAt
            : null,
        updatedAt:
          typeof control.updatedAt === 'string' ? control.updatedAt : null,
      })
    }
  } catch {
    process.stderr.write('REVIEW_BUSINESS_DAY_STORE_IGNORED\n')
  }
}

const businessDayControlFor = (hotelId) =>
  businessDayControlsByHotel.get(hotelId) ?? {
    businessDate: null,
    mode: 'UNCONFIRMED',
    source: null,
    businessDateStartedAt: null,
    updatedAt: null,
  }

const persistBusinessDayControls = () => {
  if (!businessDayControlPath) return
  mkdirSync(dirname(businessDayControlPath), { recursive: true })
  const temporaryPath = `${businessDayControlPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(
      Object.fromEntries(businessDayControlsByHotel),
      null,
      2,
    )}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, businessDayControlPath)
}

const normalizePersistedRoomTypeMappingsFor = (hotelId, input) => {
  const mappings = []
  let invalidMappingCount = 0
  for (const mapping of Array.isArray(input) ? input : []) {
    try {
      const [normalizedMapping] = normalizeStoredRoomTypeMappings([
        mapping,
      ])
      const ownerConflict = mappings.some((current) => (
        current.sourceId === normalizedMapping.sourceId
        && current.otaRoomTypeCode === normalizedMapping.otaRoomTypeCode
        && current.physicalRoomTypeCode
          !== normalizedMapping.physicalRoomTypeCode
      ))
      if (ownerConflict) throw new Error('ROOM_TYPE_MAPPING_CONFLICT')
      if (!mappings.some((current) => (
        current.physicalRoomTypeCode
          === normalizedMapping.physicalRoomTypeCode
        && current.sourceId === normalizedMapping.sourceId
        && current.otaRoomTypeCode === normalizedMapping.otaRoomTypeCode
      ))) mappings.push(normalizedMapping)
    } catch {
      invalidMappingCount += 1
    }
  }
  if (invalidMappingCount > 0) {
    process.stderr.write(
      `REVIEW_HOT_ROOM_MAPPING_ITEMS_IGNORED:${hotelId}:${invalidMappingCount}\n`,
    )
  }
  return mappings
}

if (hotSellingRoomTypePath && existsSync(hotSellingRoomTypePath)) {
  try {
    const persistedHotRooms = JSON.parse(
      readFileSync(hotSellingRoomTypePath, 'utf8'),
    )
    for (const [hotelId, config] of Object.entries(persistedHotRooms)) {
      if (
        !registeredHotelFor(hotelId)
        || !config
        || typeof config !== 'object'
        || !Array.isArray(config.roomTypeCodes)
      ) {
        continue
      }
      const roomTypeCodes = [
        ...new Set(
          config.roomTypeCodes.filter(
            (code) =>
              typeof code === 'string'
              && /^[A-Za-z0-9:_-]{3,100}$/.test(code),
          ),
        ),
      ].slice(0, 30)
      const mappings = normalizePersistedRoomTypeMappingsFor(
        hotelId,
        config.mappings,
      )
      hotSellingRoomTypesByHotel.set(hotelId, {
        roomTypeCodes,
        mappings,
        rowVersion:
          Number.isInteger(config.rowVersion) && config.rowVersion >= 0
            ? config.rowVersion
            : 0,
        updatedAt:
          typeof config.updatedAt === 'string' ? config.updatedAt : null,
      })
    }
  } catch {
    process.stderr.write('REVIEW_HOT_ROOM_STORE_IGNORED\n')
  }
}

if (roomTypeMappingPath && existsSync(roomTypeMappingPath)) {
  try {
    const persistedMappings = JSON.parse(
      readFileSync(roomTypeMappingPath, 'utf8'),
    )
    for (const [hotelId, mappingConfig] of Object.entries(
      persistedMappings,
    )) {
      if (
        !registeredHotelFor(hotelId)
        || !mappingConfig
        || typeof mappingConfig !== 'object'
      ) continue
      const current = hotSellingRoomTypesByHotel.get(hotelId) ?? {
        roomTypeCodes: [],
        mappings: [],
        rowVersion: 0,
        updatedAt: null,
      }
      const mappingUpdatedAt =
        typeof mappingConfig.updatedAt === 'string'
          ? mappingConfig.updatedAt
          : null
      const mappingIsCurrent = Boolean(
        mappingUpdatedAt
        && (
          !current.updatedAt
          || mappingUpdatedAt.localeCompare(current.updatedAt) >= 0
        ),
      )
      const journalRoomTypeCodes = Array.isArray(
        mappingConfig.roomTypeCodes,
      )
        ? [...new Set(mappingConfig.roomTypeCodes.filter((code) => (
          typeof code === 'string'
          && /^[A-Za-z0-9:_-]{3,100}$/.test(code)
        )))].slice(0, 30)
        : null
      const canonicalRowVersion =
        Number.isInteger(mappingConfig.rowVersion)
        && mappingConfig.rowVersion >= 0
          ? mappingConfig.rowVersion
          : current.rowVersion
      const legacySelectionIsNewer = Boolean(
        current.updatedAt
        && (
          !mappingUpdatedAt
          || current.updatedAt.localeCompare(mappingUpdatedAt) > 0
        ),
      )
      hotSellingRoomTypesByHotel.set(hotelId, {
        ...current,
        roomTypeCodes:
          mappingIsCurrent && journalRoomTypeCodes
            ? journalRoomTypeCodes
            : current.roomTypeCodes,
        mappings: normalizePersistedRoomTypeMappingsFor(
          hotelId,
          mappingConfig.mappings,
        ),
        rowVersion: legacySelectionIsNewer
          ? Math.max(current.rowVersion, canonicalRowVersion) + 1
          : canonicalRowVersion,
        updatedAt: mappingIsCurrent
          ? mappingUpdatedAt
          : current.updatedAt,
      })
    }
  } catch {
    process.stderr.write('REVIEW_ROOM_TYPE_MAPPING_STORE_IGNORED\n')
  }
}

const hotSellingRoomTypesFor = (hotelId) =>
  hotSellingRoomTypesByHotel.get(hotelId) ?? {
    roomTypeCodes: [],
    mappings: [],
    rowVersion: 0,
    updatedAt: null,
  }

const persistHotSellingRoomTypes = (
  configsByHotel = hotSellingRoomTypesByHotel,
) => {
  if (!hotSellingRoomTypePath) return
  mkdirSync(dirname(hotSellingRoomTypePath), { recursive: true })
  const temporaryPath = `${hotSellingRoomTypePath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(
      Object.fromEntries([...configsByHotel].map(([hotelId, config]) => [
        hotelId,
        {
          roomTypeCodes: config.roomTypeCodes,
          updatedAt: config.updatedAt,
        },
      ])),
      null,
      2,
    )}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, hotSellingRoomTypePath)
}

const persistRoomTypeMappings = (
  configsByHotel = hotSellingRoomTypesByHotel,
) => {
  if (!roomTypeMappingPath) return
  mkdirSync(dirname(roomTypeMappingPath), { recursive: true })
  const temporaryPath = `${roomTypeMappingPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(
      Object.fromEntries([...configsByHotel].map(([hotelId, config]) => [
        hotelId,
        {
          schemaVersion: 1,
          roomTypeCodes: config.roomTypeCodes,
          mappings: config.mappings,
          rowVersion: config.rowVersion,
          updatedAt: config.updatedAt,
        },
      ])),
      null,
      2,
    )}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, roomTypeMappingPath)
}

const commitHotSellingRoomTypes = (hotelId, config) => {
  const previousConfigs = new Map(hotSellingRoomTypesByHotel)
  const nextConfigs = new Map(hotSellingRoomTypesByHotel)
  nextConfigs.set(hotelId, config)
  // Canonical state is one atomic file; the legacy file is a rollback mirror.
  try {
    persistRoomTypeMappings(nextConfigs)
  } catch (error) {
    process.stderr.write(
      `REVIEW_HOT_ROOM_CANONICAL_WRITE_FAILED:${hotelId}\n`,
    )
    throw new Error('HOT_SELLING_ROOM_TYPES_PERSIST_FAILED', {
      cause: error,
    })
  }
  try {
    persistHotSellingRoomTypes(nextConfigs)
  } catch (error) {
    process.stderr.write(
      `REVIEW_HOT_ROOM_LEGACY_MIRROR_FAILED:${hotelId}\n`,
    )
    try {
      persistRoomTypeMappings(previousConfigs)
    } catch {
      process.stderr.write(
        `REVIEW_HOT_ROOM_CANONICAL_ROLLBACK_FAILED:${hotelId}\n`,
      )
    }
    throw new Error('HOT_SELLING_ROOM_TYPES_PERSIST_FAILED', {
      cause: error,
    })
  }
  replaceMapContents(hotSellingRoomTypesByHotel, nextConfigs)
}

const stripTrustedPseudonymAliases = (snapshot) => {
  snapshot.orders = snapshot.orders.map(({ legacyKey: _legacyKey, ...order }) =>
    order)
  snapshot.physicalInventory = snapshot.physicalInventory.map(({
    legacyPhysicalRoomTypeCode: _legacyCode,
    ...room
  }) => room)
  snapshot.roomForecast = snapshot.roomForecast.map(({
    legacyPhysicalRoomTypeCode: _legacyCode,
    ...room
  }) => room)
  return snapshot
}

const migrateTrustedPseudonymAliases = (hotel, snapshot) => {
  const aliases = []
  for (const room of [
    ...snapshot.physicalInventory,
    ...snapshot.roomForecast,
  ]) {
    if (
      typeof room.legacyPhysicalRoomTypeCode === 'string'
      && room.legacyPhysicalRoomTypeCode !== room.physicalRoomTypeCode
    ) aliases.push([
      room.legacyPhysicalRoomTypeCode,
      room.physicalRoomTypeCode,
    ])
  }
  const previous = (liveSnapshotStore[hotel.hotelId] ?? []).at(-1)
  if (previous) {
    const oldByName = new Map()
    for (const room of previous.physicalInventory ?? []) {
      const values = oldByName.get(room.displayName) ?? new Set()
      values.add(room.physicalRoomTypeCode)
      oldByName.set(room.displayName, values)
    }
    const newByName = new Map()
    for (const room of snapshot.physicalInventory ?? []) {
      const values = newByName.get(room.displayName) ?? new Set()
      values.add(room.physicalRoomTypeCode)
      newByName.set(room.displayName, values)
    }
    for (const [displayName, oldCodes] of oldByName) {
      const newCodes = newByName.get(displayName)
      if (oldCodes.size === 1 && newCodes?.size === 1) {
        const oldCode = [...oldCodes][0]
        const newCode = [...newCodes][0]
        if (oldCode !== newCode) aliases.push([oldCode, newCode])
      }
    }
  }
  const aliasMap = new Map()
  for (const [oldCode, newCode] of aliases) {
    if (aliasMap.has(oldCode) && aliasMap.get(oldCode) !== newCode) {
      throw new Error('TRUSTED_DEVICE_PSEUDONYM_MIGRATION_AMBIGUOUS')
    }
    aliasMap.set(oldCode, newCode)
  }
  const current = hotSellingRoomTypesFor(hotel.hotelId)
  const roomTypeCodes = current.roomTypeCodes.map((code) =>
    aliasMap.get(code) ?? code)
  const mappings = current.mappings.map((mapping) => ({
    ...mapping,
    physicalRoomTypeCode:
      aliasMap.get(mapping.physicalRoomTypeCode)
      ?? mapping.physicalRoomTypeCode,
  }))
  if (
    stableJson(roomTypeCodes) !== stableJson(current.roomTypeCodes)
    || stableJson(mappings) !== stableJson(current.mappings)
  ) {
    commitHotSellingRoomTypes(hotel.hotelId, {
      ...current,
      roomTypeCodes: [...new Set(roomTypeCodes)],
      mappings,
      rowVersion: current.rowVersion + 1,
      updatedAt: new Date().toISOString(),
    })
  }
  return stripTrustedPseudonymAliases(snapshot)
}

const latestPhysicalInventorySnapshotFor = (hotelId) => {
  const snapshots = liveSnapshotStore[hotelId] ?? []
  for (let index = snapshots.length - 1; index >= 0; index -= 1) {
    const candidate = snapshots[index]
    if (
      Array.isArray(candidate?.physicalInventory)
      && candidate.physicalInventory.length > 0
    ) return candidate
  }
  return null
}

const currentRoomTypeMappingsFor = (hotelId) => {
  const config = hotSellingRoomTypesFor(hotelId)
  const sourceById = new Map(
    (otaSourcesByHotel.get(hotelId) ?? [])
      .filter((source) => source.enabled)
      .map((source) => [source.sourceId, source]),
  )
  const sourceCatalogs = otaRoomTypeCatalogsByHotel.get(hotelId) ?? {}
  return config.mappings.flatMap((mapping) => {
    const source = sourceById.get(mapping.sourceId)
    const catalog = sourceCatalogs[mapping.sourceId]
    if (
      !source
      || !catalog
      || !otaRoomTypeCatalogMatchesSource(hotelId, catalog, source)
    ) return []
    const roomType = (catalog.roomTypes ?? []).find((candidate) => (
      candidate.roomTypeCode === mapping.otaRoomTypeCode
    ))
    return roomType
      ? [{ ...mapping, otaRoomTypeName: roomType.displayName }]
      : []
  })
}

const roomTypeConfigurationFor = (hotelId) => {
  const snapshot = latestPhysicalInventorySnapshotFor(hotelId)
  const config = hotSellingRoomTypesFor(hotelId)
  const sourceCatalogs = otaRoomTypeCatalogsByHotel.get(hotelId) ?? {}
  const otaSources = (otaSourcesByHotel.get(hotelId) ?? [])
    .filter((source) => source.enabled)
    .map((source) => {
      const catalog = sourceCatalogs[source.sourceId]
      const catalogMatchesSource = otaRoomTypeCatalogMatchesSource(
        hotelId,
        catalog,
        source,
      )
      return {
        sourceId: source.sourceId,
        displayName: source.displayName,
        platformCode: source.platformCode,
        observedAt: catalogMatchesSource
          ? catalog.observedAt ?? null
          : null,
        refreshStatus: source.lastRefreshStatus,
        roomTypes: catalogMatchesSource ? catalog.roomTypes ?? [] : [],
      }
    })
  const currentOtaRoomNames = new Map(
    currentRoomTypeMappingsFor(hotelId).map((mapping) => [
      `${mapping.sourceId}:${mapping.otaRoomTypeCode}`,
      mapping.otaRoomTypeName,
    ]),
  )
  return {
    rowVersion: config.rowVersion,
    updatedAt: config.updatedAt,
    pmsObservedAt: snapshot?.observedAt ?? null,
    pmsRoomTypes: (snapshot?.physicalInventory ?? []).map((room) => ({
      physicalRoomTypeCode: room.physicalRoomTypeCode,
      displayName: room.displayName,
      primaryAvailableRooms: room.primaryAvailableRooms ?? null,
    })),
    otaSources,
    mappings: config.mappings.map((mapping) => ({
      ...mapping,
      otaRoomTypeName:
        currentOtaRoomNames.get(
          `${mapping.sourceId}:${mapping.otaRoomTypeCode}`,
        ) ?? mapping.otaRoomTypeName,
    })),
    hotSellingRoomTypeCodes: config.roomTypeCodes,
  }
}

const weComSecretScope = (hotelId) => `wecom-webhook:${hotelId}`

const DEFAULT_BROADCAST_START_HOUR = 9
const DEFAULT_BROADCAST_QUIET_HOUR = 2
const BROADCAST_INTERVAL_OPTIONS = new Set([0, 1, 2, 3, 4])
const GROUP_REPAIR_LINK_DELIVERY_TYPES = new Set([
  'PMS_REPAIR_REQUIRED',
  'LUOPAN_REPAIR_REQUIRED',
  'LUOPAN_REPAIR_FAILED',
  'YILIAN_REPAIR_REQUIRED',
  'DAILY_MORNING_REPAIR_FAILED',
])
const GROUP_REPAIR_WORKFLOW_DELIVERY_TYPES = new Set([
  ...GROUP_REPAIR_LINK_DELIVERY_TYPES,
  'LUOPAN_REPAIR_COMPLETE',
  'DAILY_MORNING_REPAIR_COMPLETE',
])

const validBroadcastHour = (value) =>
  Number.isInteger(value) && value >= 0 && value <= 23

const storedWeComConfig = (config = {}) => {
  const enabled = config.enabled === true
  const intervalHours = BROADCAST_INTERVAL_OPTIONS.has(
    config.broadcastIntervalHours,
  )
    ? config.broadcastIntervalHours
    : enabled
      ? 1
      : 0
  return {
    enabled: intervalHours > 0,
    groupRepairLinkEnabled: config.groupRepairLinkEnabled === true,
    broadcastScheduleMode:
      config.broadcastScheduleMode === 'CUSTOM_V1'
        ? 'CUSTOM_V1'
        : 'LEGACY_DYNAMIC',
    broadcastStartHour: validBroadcastHour(config.broadcastStartHour)
      ? config.broadcastStartHour
      : DEFAULT_BROADCAST_START_HOUR,
    broadcastQuietHour: validBroadcastHour(config.broadcastQuietHour)
      ? config.broadcastQuietHour
      : DEFAULT_BROADCAST_QUIET_HOUR,
    broadcastIntervalHours: intervalHours,
    broadcastScheduleEffectiveAt:
      typeof config.broadcastScheduleEffectiveAt === 'string'
        ? config.broadcastScheduleEffectiveAt
        : null,
    sendMinute: 6,
    endpointSha256:
      typeof config.endpointSha256 === 'string'
      && /^[a-f0-9]{64}$/i.test(config.endpointSha256)
        ? config.endpointSha256.toLowerCase()
        : null,
    updatedAt:
      typeof config.updatedAt === 'string' ? config.updatedAt : null,
  }
}

const publicWeComDeliveryView = (delivery) => {
  if (!delivery) return null
  return {
    ...delivery,
    parts: Array.isArray(delivery.parts)
      ? delivery.parts.map((part) => {
        const publicPart = { ...part }
        delete publicPart.templateCardAction
        return publicPart
      })
      : [],
  }
}

const weComConfigFor = (hotelId) => {
  const config = storedWeComConfig(weComConfigsByHotel.get(hotelId))
  const secret = weComSecretsByHotel.get(hotelId)
  const deliveries = [...weComDeliveriesByKey.values()]
    .filter((delivery) => delivery.hotelId === hotelId)
    .sort((left, right) =>
      String(right.attemptedAt).localeCompare(String(left.attemptedAt)))
  return {
    enabled: config.enabled,
    groupRepairLinkEnabled: config.groupRepairLinkEnabled,
    broadcastScheduleMode: config.broadcastScheduleMode,
    broadcastStartHour: config.broadcastStartHour,
    broadcastQuietHour: config.broadcastQuietHour,
    broadcastIntervalHours: config.broadcastIntervalHours,
    broadcastScheduleEffectiveAt: config.broadcastScheduleEffectiveAt,
    sendMinute: 6,
    futureBriefSendMinute: 8,
    hotSellingSoldOutAlertSendMinute: 9,
    futureDemandP1Immediate: true,
    deliveryMode: 'UAT_SANITIZED_AT_ALL',
    deliveryLedgerReady: weComDeliveryLedgerReady,
    deliveryLedgerReasonCode: weComDeliveryLedgerReasonCode,
    webhookConfigured: Boolean(secret),
    endpointSha256:
      secret ? config.endpointSha256 ?? null : null,
    updatedAt: config.updatedAt ?? null,
    lastDelivery: publicWeComDeliveryView(deliveries[0] ?? null),
  }
}

const persistWeComConfigs = () => {
  if (!weComConfigPath) return
  mkdirSync(dirname(weComConfigPath), { recursive: true })
  const temporaryPath = `${weComConfigPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(Object.fromEntries(weComConfigsByHotel), null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, weComConfigPath)
}

const persistWeComSecrets = () => {
  if (!weComSecretPath) return
  mkdirSync(dirname(weComSecretPath), { recursive: true })
  const temporaryPath = `${weComSecretPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(Object.fromEntries(weComSecretsByHotel), null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, weComSecretPath)
}

const persistWeComDeliveries = () => {
  if (!weComDeliveryPath) {
    weComDeliveryLedgerReady = false
    weComDeliveryLedgerReasonCode = 'WECOM_DELIVERY_LEDGER_PATH_REQUIRED'
    throw new Error('WECOM_DELIVERY_LEDGER_UNAVAILABLE')
  }
  try {
    mkdirSync(dirname(weComDeliveryPath), { recursive: true })
    const deliveries = [...weComDeliveriesByKey.values()]
      .sort((left, right) =>
        String(left.attemptedAt).localeCompare(String(right.attemptedAt)))
      .slice(-WECOM_DELIVERY_RETENTION_LIMIT)
    const temporaryPath = `${weComDeliveryPath}.${process.pid}.tmp`
    writeFileSync(
      temporaryPath,
      `${JSON.stringify(deliveries, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 },
    )
    renameSync(temporaryPath, weComDeliveryPath)
  } catch (error) {
    weComDeliveryLedgerReady = false
    weComDeliveryLedgerReasonCode = 'WECOM_DELIVERY_LEDGER_PERSIST_FAILED'
    throw new Error('WECOM_DELIVERY_LEDGER_UNAVAILABLE', { cause: error })
  }
}

const assertWeComDeliveryLedgerReady = () => {
  if (!weComDeliveryLedgerReady) {
    throw new Error('WECOM_DELIVERY_LEDGER_UNAVAILABLE')
  }
}

const acquireWeComMessageClaim = async ({
  hotelId,
  messageKey,
  deliveryType,
  messageSha256,
}) => {
  assertWeComDeliveryLedgerReady()
  if (!weComDeliveryClaimsPath || !weComDeliveryClaimsWorkspacePath) {
    throw new Error('WECOM_DELIVERY_MESSAGE_KEY_CLAIM_STORE_REQUIRED')
  }
  return acquireMessageKeyDeliveryClaim({
    claimsRoot: weComDeliveryClaimsPath,
    workspaceRoot: weComDeliveryClaimsWorkspacePath,
    hotelId,
    messageKey,
    deliveryType,
    messageSha256,
  })
}

const persistBriefingHealthAudits = () => {
  if (!briefingHealthAuditPath) return
  const cutoffAt = Date.now() - BRIEFING_HEALTH_AUDIT_RETENTION_MS
  const retained = briefingHealthAudits
    .filter((audit) => {
      const auditedAt = new Date(audit?.auditedAt ?? '').getTime()
      return Number.isFinite(auditedAt) && auditedAt >= cutoffAt
    })
    .sort((left, right) =>
      String(left.auditedAt).localeCompare(String(right.auditedAt)))
  briefingHealthAudits.splice(0, briefingHealthAudits.length, ...retained)
  mkdirSync(dirname(briefingHealthAuditPath), { recursive: true })
  const temporaryPath = `${briefingHealthAuditPath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(briefingHealthAudits, null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, briefingHealthAuditPath)
}

const upsertBriefingHealthAudit = (record) => {
  const index = briefingHealthAudits.findIndex(
    (candidate) => candidate.auditId === record.auditId,
  )
  if (index >= 0) briefingHealthAudits[index] = record
  else briefingHealthAudits.push(record)
  persistBriefingHealthAudits()
  return record
}

const updateBriefingHealthAudit = (auditId, patch) => {
  const existing = briefingHealthAudits.find(
    (candidate) => candidate.auditId === auditId,
  )
  if (!existing) return null
  return upsertBriefingHealthAudit({
    ...existing,
    ...patch,
    updatedAt: new Date().toISOString(),
  })
}

const updateLatestPendingBriefingHealthAudit = (hotelId, patch) => {
  const existing = briefingHealthAudits
    .filter((candidate) =>
      candidate.hotelId === hotelId
      && ['PENDING', 'WAITING_CAPTCHA', 'REPAIRING'].includes(
        candidate.resolutionStatus,
      ))
    .sort((left, right) =>
      String(left.auditedAt).localeCompare(String(right.auditedAt)))
    .at(-1)
  return existing
    ? updateBriefingHealthAudit(existing.auditId, patch)
    : null
}

const weComRepairBotSecretScope = () => 'wecom-repair-bot:v1'
const SHA256_PATTERN = /^[a-f0-9]{64}$/iu

const weComRepairBotHotelUserFingerprints = (hotelAllowedUserIds = {}) =>
  Object.fromEntries(
    Object.entries(hotelAllowedUserIds)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([hotelId, userIds]) => [
        hotelId,
        userIds.map(fingerprintWeComRepairBotValue),
      ]),
  )

const weComRepairBotActionAuthorizedForHotel = (userId, hotelId) => {
  return weComRepairBotCanRepairHotel({
    credentials: weComRepairBotCredentials ?? {},
    userId,
    hotelId,
    allowGlobalRepairActions:
      weComRepairBotConfig.allowGlobalRepairActions === true,
  })
}

const weComRepairBotActionRecipientsForHotel = (hotelId) =>
  weComRepairBotRecipientsForHotel(
    weComRepairBotCredentials ?? {},
    hotelId,
  ).filter((userId) =>
    weComRepairBotActionAuthorizedForHotel(userId, hotelId))

const WECOM_REPAIR_BOT_TRANSACTION_VERSION = 1
const WECOM_REPAIR_BOT_TRANSACTION_KEYS = new Set([
  'version',
  'transactionId',
  'preparedAt',
  'configDocument',
  'secretDocument',
])
const WECOM_REPAIR_BOT_CONFIG_DOCUMENT_KEYS = new Set([
  'rowVersion',
  'enabled',
  'allowGlobalRepairActions',
  'botIdSha256',
  'allowedUserIdSha256',
  'allowedUserIdSha256s',
  'hotelAllowedUserIdSha256s',
  'updatedAt',
])
const WECOM_REPAIR_BOT_SECRET_RECORD_KEYS = new Set([
  'version',
  'algorithm',
  'iv',
  'ciphertext',
  'authTag',
  'updatedAt',
])

const objectHasOnlyKeys = (candidate, allowedKeys) =>
  candidate
  && typeof candidate === 'object'
  && !Array.isArray(candidate)
  && Object.keys(candidate).every((key) => allowedKeys.has(key))

const normalizeStoredWeComRepairBotConfig = (
  persisted,
  { strictKeys = false } = {},
) => {
  if (
    !persisted
    || typeof persisted !== 'object'
    || Array.isArray(persisted)
    || (strictKeys
      && !objectHasOnlyKeys(
        persisted,
        WECOM_REPAIR_BOT_CONFIG_DOCUMENT_KEYS,
      ))
  ) {
    throw new Error('WECOM_REPAIR_BOT_CONFIG_INVALID')
  }
  const legacyAllowedUserIdSha256 =
    SHA256_PATTERN.test(String(persisted.allowedUserIdSha256 ?? ''))
      ? String(persisted.allowedUserIdSha256).toLowerCase()
      : null
  const allowedUserIdSha256s = [...new Set([
    ...(Array.isArray(persisted.allowedUserIdSha256s)
      ? persisted.allowedUserIdSha256s
        .map((value) => String(value).toLowerCase())
        .filter((value) => SHA256_PATTERN.test(value))
      : []),
    ...(legacyAllowedUserIdSha256 ? [legacyAllowedUserIdSha256] : []),
  ])]
  if (allowedUserIdSha256s.length > WECOM_REPAIR_BOT_MAX_ALLOWED_USERS) {
    throw new Error('WECOM_REPAIR_BOT_ALLOWED_USERS_INVALID')
  }
  const persistedHotelFingerprints =
    persisted.hotelAllowedUserIdSha256s == null
      ? {}
      : persisted.hotelAllowedUserIdSha256s
  if (
    !persistedHotelFingerprints
    || typeof persistedHotelFingerprints !== 'object'
    || Array.isArray(persistedHotelFingerprints)
  ) {
    throw new Error('WECOM_REPAIR_BOT_HOTEL_ALLOWED_USERS_INVALID')
  }
  const hotelAllowedUserIdSha256s = Object.fromEntries(
    Object.entries(persistedHotelFingerprints)
      .filter(([hotelId]) => registeredHotelFor(hotelId))
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([hotelId, values]) => {
        const fingerprints = [...new Set(
          (Array.isArray(values) ? values : [])
            .map((value) => String(value).toLowerCase()),
        )]
        if (
          !Array.isArray(values)
          || fingerprints.length > WECOM_REPAIR_BOT_MAX_STORE_USERS
          || fingerprints.some((value) => !SHA256_PATTERN.test(value))
        ) {
          throw new Error('WECOM_REPAIR_BOT_HOTEL_ALLOWED_USERS_INVALID')
        }
        return [hotelId, fingerprints]
      }),
  )
  return {
    rowVersion:
      Number.isInteger(persisted.rowVersion) && persisted.rowVersion >= 0
        ? persisted.rowVersion
        : 0,
    enabled: persisted.enabled === true,
    allowGlobalRepairActions: persisted.allowGlobalRepairActions === true,
    botIdSha256:
      SHA256_PATTERN.test(String(persisted.botIdSha256 ?? ''))
        ? String(persisted.botIdSha256).toLowerCase()
        : null,
    allowedUserIdSha256: allowedUserIdSha256s[0] ?? null,
    allowedUserIdSha256s,
    hotelAllowedUserIdSha256s,
    updatedAt:
      typeof persisted.updatedAt === 'string' ? persisted.updatedAt : null,
  }
}

const weComRepairBotSecretDocumentFor = (credentials) => {
  const record = credentials
    ? encryptCookie(
      JSON.stringify(credentials),
      cookieSecretKey,
      weComRepairBotSecretScope(),
    )
    : null
  return record ? { record } : {}
}

const atomicWritePrivateJson = (targetPath, value) => {
  mkdirSync(dirname(targetPath), { recursive: true })
  const temporaryPath =
    `${targetPath}.${process.pid}.${randomUUID()}.tmp`
  try {
    writeFileSync(
      temporaryPath,
      `${JSON.stringify(value, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 },
    )
    renameSync(temporaryPath, targetPath)
  } catch (error) {
    try {
      if (existsSync(temporaryPath)) unlinkSync(temporaryPath)
    } catch {}
    throw error
  }
}

const verifiedFliggyTrafficBinding = (hotel) => {
  const records = fliggyTrafficBindingsPath && existsSync(fliggyTrafficBindingsPath)
    ? JSON.parse(readFileSync(fliggyTrafficBindingsPath, 'utf8')) : []
  return fliggyTrafficBindingFor(hotel, records)
}

const fliggyTrafficUsesLegacy = (binding) => binding.hotelId === '6a3cc0e8-7915-45dd-abe2-52aba7ae6ab9'
  && binding.tenantId === '10000000-0000-4000-8000-000000000001' && binding.nativeHotelId === '5628079554'

const fliggyTrafficPathFor = (binding) => {
  if (!fliggyTrafficRoot) throw new Error('FLIGGY_TRAFFIC_UNAVAILABLE')
  // The verified registry uses canonical UUIDs and digit-only native hotel IDs.
  return fliggyTrafficUsesLegacy(binding)
    ? join(fliggyTrafficRoot, 'fliggy-traffic-sample.json')
    : join(fliggyTrafficRoot, 'fliggy-traffic-samples', binding.tenantId, binding.hotelId, binding.nativeHotelId + '.json')
}

const fliggyTrafficValidationFor = (binding) => ({ expectedNativeHotelId: binding.nativeHotelId })

const readFliggyTrafficSample = (binding) => {
  const file = fliggyTrafficPathFor(binding)
  if (!existsSync(file)) return null
  const stored = JSON.parse(readFileSync(file, 'utf8'))
  if (stored?.hotelId !== binding.hotelId
    || (stored.tenantId !== binding.tenantId && !(stored.tenantId == null && fliggyTrafficUsesLegacy(binding)))
    || typeof stored.importedAt !== 'string' || !Number.isFinite(Date.parse(stored.importedAt))) {
    throw new Error('FLIGGY_TRAFFIC_UNAVAILABLE')
  }
  return {
    sample: validateFliggyTrafficSample(stored.sample, fliggyTrafficValidationFor(binding)),
    importedAt: stored.importedAt,
  }
}

const readFliggyTrafficView = (hotel, binding) => {
  if (binding) return {
    state: 'VERIFIED',
    binding: { nativeHotelId: binding.nativeHotelId, propertyName: binding.propertyName, verifiedAt: binding.verifiedAt },
    snapshot: readFliggyTrafficSample(binding),
  }
  return {
    state: hotel.collectionEnabled && cloudAvailablePlatformsForHotel(hotel).includes('FLIGGY')
      ? 'WAITING_FOR_BINDING' : 'NOT_CONFIGURED',
    binding: null,
    snapshot: null,
  }
}

const fliggyTrafficSourceTime = (sample) => {
  const times = [sample.interfaceUpdatedAt, ...sample.overview.map(period => period.updatedAt)]
    .map(value => Date.parse(value))
    .filter(Number.isFinite)
  return Math.max(-Infinity, ...times)
}

const fliggySampleTimeGoesBack = (previous, next) =>
  previous !== null && (next === null || Date.parse(next) < Date.parse(previous))

const fliggySampleLosesMetrics = (previous, next) =>
  previous.some(metric => !next.some(candidate => candidate.code === metric.code))

const fliggySampleLosesExistingData = (previous, next) => {
  const losesOverview = previous.overview.some(period => {
    const updated = next.overview.find(candidate => candidate.period === period.period)
    return !updated || fliggySampleTimeGoesBack(period.updatedAt, updated.updatedAt)
      || fliggySampleLosesMetrics(period.metrics, updated.metrics)
  })
  const losesTraffic = previous.traffic && (!next.traffic
    || fliggySampleLosesMetrics(previous.traffic.metrics, next.traffic.metrics))
  const losesTrend = previous.trend.some(point => !next.trend.some(candidate => candidate.date === point.date))
  return losesOverview || losesTraffic || losesTrend
    || fliggySampleTimeGoesBack(previous.interfaceUpdatedAt, next.interfaceUpdatedAt)
}

const importFliggyTrafficSample = (sample, binding) => {
  const existing = readFliggyTrafficSample(binding)
  if (existing && JSON.stringify(existing.sample) === JSON.stringify(sample)) {
    return { snapshot: existing, changed: false }
  }
  if (existing) {
    const sameDate = sample.businessDate === existing.sample.businessDate
    const olderDate = sample.businessDate < existing.sample.businessDate
    if (olderDate || (sameDate && (
      fliggySampleLosesExistingData(existing.sample, sample)
      || fliggyTrafficSourceTime(sample) <= fliggyTrafficSourceTime(existing.sample)
    ))) {
      throw new Error('FLIGGY_TRAFFIC_SAMPLE_STALE')
    }
  }
  const snapshot = { sample, importedAt: new Date().toISOString() }
  atomicWritePrivateJson(fliggyTrafficPathFor(binding), {
    tenantId: binding.tenantId, hotelId: binding.hotelId, ...snapshot,
  })
  return { snapshot, changed: true }
}

const assertWeComRepairBotDocumentsMatch = ({
  configDocument,
  secretDocument,
}) => {
  if (
    !secretDocument
    || typeof secretDocument !== 'object'
    || Array.isArray(secretDocument)
    || Object.keys(secretDocument).some((key) => key !== 'record')
  ) {
    throw new Error('WECOM_REPAIR_BOT_TRANSACTION_SECRET_INVALID')
  }
  if (!secretDocument.record) {
    if (
      configDocument.enabled
      || configDocument.botIdSha256
      || configDocument.allowedUserIdSha256s.length > 0
      || Object.keys(configDocument.hotelAllowedUserIdSha256s).length > 0
    ) {
      throw new Error('WECOM_REPAIR_BOT_TRANSACTION_STATE_MISMATCH')
    }
    return
  }
  if (
    !objectHasOnlyKeys(
      secretDocument.record,
      WECOM_REPAIR_BOT_SECRET_RECORD_KEYS,
    )
    || Object.keys(secretDocument.record).length
      !== WECOM_REPAIR_BOT_SECRET_RECORD_KEYS.size
  ) {
    throw new Error('WECOM_REPAIR_BOT_TRANSACTION_SECRET_INVALID')
  }
  const credentials = normalizeWeComRepairBotCredentials(JSON.parse(
    decryptCookie(
      secretDocument.record,
      cookieSecretKey,
      weComRepairBotSecretScope(),
    ),
  ))
  const botIdSha256 = fingerprintWeComRepairBotValue(credentials.botId)
  const allowedUserIdSha256s = credentials.allowedUserIds
    .map(fingerprintWeComRepairBotValue)
  const hotelAllowedUserIdSha256s =
    weComRepairBotHotelUserFingerprints(credentials.hotelAllowedUserIds)
  if (
    configDocument.botIdSha256 !== botIdSha256
    || configDocument.allowedUserIdSha256
      !== (allowedUserIdSha256s[0] ?? null)
    || JSON.stringify(configDocument.allowedUserIdSha256s)
      !== JSON.stringify(allowedUserIdSha256s)
    || JSON.stringify(configDocument.hotelAllowedUserIdSha256s)
      !== JSON.stringify(hotelAllowedUserIdSha256s)
  ) {
    throw new Error('WECOM_REPAIR_BOT_TRANSACTION_STATE_MISMATCH')
  }
}

const normalizeWeComRepairBotTransaction = (candidate) => {
  if (
    !objectHasOnlyKeys(candidate, WECOM_REPAIR_BOT_TRANSACTION_KEYS)
    || Object.keys(candidate).length !== WECOM_REPAIR_BOT_TRANSACTION_KEYS.size
    || candidate.version !== WECOM_REPAIR_BOT_TRANSACTION_VERSION
    || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(
      candidate.transactionId ?? '',
    )
    || !Number.isFinite(Date.parse(candidate.preparedAt ?? ''))
  ) {
    throw new Error('WECOM_REPAIR_BOT_TRANSACTION_INVALID')
  }
  const configDocument = normalizeStoredWeComRepairBotConfig(
    candidate.configDocument,
    { strictKeys: true },
  )
  const secretDocument = candidate.secretDocument
  assertWeComRepairBotDocumentsMatch({ configDocument, secretDocument })
  return {
    transactionId: candidate.transactionId,
    configDocument,
    secretDocument,
  }
}

const writeWeComRepairBotStateDocuments = ({
  configDocument,
  secretDocument,
}) => {
  atomicWritePrivateJson(weComRepairBotSecretPath, secretDocument)
  atomicWritePrivateJson(weComRepairBotConfigPath, configDocument)
}

const persistWeComRepairBotStateTransaction = ({ credentials, config }) => {
  if (
    !weComRepairBotConfigPath
    && !weComRepairBotSecretPath
    && !weComRepairBotTransactionPath
  ) return
  if (
    !weComRepairBotConfigPath
    || !weComRepairBotSecretPath
    || !weComRepairBotTransactionPath
  ) {
    throw new Error('WECOM_REPAIR_BOT_TRANSACTION_PATH_REQUIRED')
  }
  const configDocument = normalizeStoredWeComRepairBotConfig(
    config,
    { strictKeys: true },
  )
  const secretDocument = weComRepairBotSecretDocumentFor(credentials)
  assertWeComRepairBotDocumentsMatch({ configDocument, secretDocument })
  const journal = {
    version: WECOM_REPAIR_BOT_TRANSACTION_VERSION,
    transactionId: randomUUID(),
    preparedAt: new Date().toISOString(),
    configDocument,
    secretDocument,
  }
  atomicWritePrivateJson(weComRepairBotTransactionPath, journal)
  writeWeComRepairBotStateDocuments({ configDocument, secretDocument })
  unlinkSync(weComRepairBotTransactionPath)
}

const recoverWeComRepairBotStateTransaction = () => {
  if (!weComRepairBotTransactionPath) return
  if (!existsSync(weComRepairBotTransactionPath)) return
  try {
    if (!weComRepairBotConfigPath || !weComRepairBotSecretPath) {
      throw new Error('WECOM_REPAIR_BOT_TRANSACTION_PATH_REQUIRED')
    }
    const journal = normalizeWeComRepairBotTransaction(JSON.parse(
      readFileSync(weComRepairBotTransactionPath, 'utf8'),
    ))
    writeWeComRepairBotStateDocuments(journal)
    unlinkSync(weComRepairBotTransactionPath)
    process.stdout.write(`${JSON.stringify({
      event: 'WECOM_REPAIR_BOT_TRANSACTION_RECOVERED',
      transactionId: journal.transactionId,
    })}\n`)
  } catch (error) {
    process.stderr.write(
      'REVIEW_WECOM_REPAIR_BOT_TRANSACTION_RECOVERY_BLOCKED\n',
    )
    throw new Error('WECOM_REPAIR_BOT_TRANSACTION_RECOVERY_FAILED', {
      cause: error,
    })
  }
}

const commitWeComRepairBotState = ({ credentials, config }) => {
  const previousCredentials = weComRepairBotCredentials
  const previousConfig = weComRepairBotConfig
  weComRepairBotCredentials = credentials
  weComRepairBotConfig = config
  try {
    persistWeComRepairBotStateTransaction({ credentials, config })
  } catch (error) {
    weComRepairBotCredentials = previousCredentials
    weComRepairBotConfig = previousConfig
    try {
      persistWeComRepairBotStateTransaction({
        credentials: previousCredentials,
        config: previousConfig,
      })
    } catch {
      process.stderr.write(
        'REVIEW_WECOM_REPAIR_BOT_CONFIG_ROLLBACK_INCOMPLETE\n',
      )
    }
    throw new Error('WECOM_REPAIR_BOT_CONFIG_PERSIST_FAILED', {
      cause: error,
    })
  }
}

const weComRepairBotStatus = () => {
  const runtimeStatus = weComRepairBotRuntime?.status() ?? {
    connectionStatus:
      weComRepairBotConfig.enabled ? 'STARTING' : 'DISABLED',
    connected: false,
    lastAuthenticatedAt: null,
    lastDisconnectedAt: null,
    lastErrorCode: null,
  }
  const allowedUserIds = weComRepairBotCredentials?.allowedUserIds ?? []
  const allowedUserFingerprints =
    weComRepairBotConfig.allowedUserIdSha256s
      .map((fingerprint) => fingerprint.slice(0, 16))
  const hotelBindings = hotels
    .map((hotel) => {
      const userIds =
        weComRepairBotCredentials?.hotelAllowedUserIds?.[hotel.hotelId] ?? []
      const fingerprints =
        weComRepairBotConfig.hotelAllowedUserIdSha256s?.[hotel.hotelId] ?? []
      return {
        hotelId: hotel.hotelId,
        hotelCode: hotel.hotelCode,
        displayName: hotel.hotelName,
        pairedUserCount: userIds.length,
        pairedUserCapacity: WECOM_REPAIR_BOT_MAX_STORE_USERS,
        userFingerprints: fingerprints.map((value) => value.slice(0, 16)),
      }
    })
    .sort((left, right) => left.hotelCode.localeCompare(right.hotelCode))
  const hotelPairedUserCount = hotelBindings.reduce(
    (sum, binding) => sum + binding.pairedUserCount,
    0,
  )
  return {
    rowVersion: weComRepairBotConfig.rowVersion,
    enabled: weComRepairBotConfig.enabled === true,
    allowGlobalRepairActions:
      weComRepairBotConfig.allowGlobalRepairActions === true,
    credentialConfigured: Boolean(weComRepairBotCredentials),
    paired: allowedUserIds.length > 0 || hotelPairedUserCount > 0,
    pairedUserCount: allowedUserIds.length,
    pairedUserCapacity: WECOM_REPAIR_BOT_MAX_ALLOWED_USERS,
    hotelPairedUserCount,
    hotelBindings,
    botIdFingerprint:
      weComRepairBotConfig.botIdSha256?.slice(0, 16) ?? null,
    allowedUserFingerprint:
      weComRepairBotConfig.allowedUserIdSha256?.slice(0, 16) ?? null,
    allowedUserFingerprints,
    updatedAt: weComRepairBotConfig.updatedAt,
    pairing: weComRepairBotPairingStore.status(),
    ...runtimeStatus,
  }
}

const weComRepairBotStatusForHotel = (
  hotelId,
  { redactGlobalDetails = false } = {},
) => {
  const status = weComRepairBotStatus()
  const hotelBindings = status.hotelBindings.filter(
    (binding) => binding.hotelId === hotelId,
  )
  const pairingMatchesHotel = status.pairing.active
    && status.pairing.scope?.type === 'HOTEL'
    && status.pairing.scope.hotelId === hotelId
  const scopedStatus = {
    ...status,
    hotelPairedUserCount:
      hotelBindings[0]?.pairedUserCount ?? 0,
    hotelBindings,
    pairing: pairingMatchesHotel
      ? status.pairing
      : {
        active: false,
        expiresAt: null,
        attemptsRemaining: 0,
      },
  }
  if (!redactGlobalDetails) return scopedStatus
  const redactedHotelBindings = hotelBindings.map((binding) => ({
    ...binding,
    userFingerprints: [],
  }))
  return {
    rowVersion: status.rowVersion,
    enabled: status.enabled,
    allowGlobalRepairActions: false,
    credentialConfigured: status.credentialConfigured,
    paired: (redactedHotelBindings[0]?.pairedUserCount ?? 0) > 0,
    pairedUserCount: 0,
    pairedUserCapacity: status.pairedUserCapacity,
    hotelPairedUserCount:
      redactedHotelBindings[0]?.pairedUserCount ?? 0,
    hotelBindings: redactedHotelBindings,
    botIdFingerprint: null,
    allowedUserFingerprint: null,
    allowedUserFingerprints: [],
    updatedAt: status.updatedAt,
    pairing: {
      active: false,
      expiresAt: null,
      attemptsRemaining: 0,
    },
    connectionStatus: status.connectionStatus,
    connected: status.connected,
    lastAuthenticatedAt: status.lastAuthenticatedAt,
    lastDisconnectedAt: status.lastDisconnectedAt,
    lastErrorCode: status.lastErrorCode,
  }
}

const weComRepairBotPublicStatus = () => {
  const status = weComRepairBotStatus()
  return {
    enabled: status.enabled,
    credentialConfigured: status.credentialConfigured,
    paired: status.paired,
    connected: status.connected,
    connectionStatus: status.connectionStatus,
    lastAuthenticatedAt: status.lastAuthenticatedAt,
    lastDisconnectedAt: status.lastDisconnectedAt,
    lastErrorCode: status.lastErrorCode,
    updatedAt: status.updatedAt,
  }
}

const weComRepairBotReady = () => {
  const status = weComRepairBotStatus()
  return status.enabled
    && status.credentialConfigured
    && status.paired
    && status.connectionStatus === 'AUTHENTICATED'
    && status.connected
}

const luopanAssistedRepairReady = () =>
  luopanAssistedRepairEnabled
  && (luopanWebRepairReady || weComRepairBotReady())

const luopanRepairReasonCode = () => {
  if (!luopanAssistedRepairEnabled) return 'LUOPAN_REPAIR_DISABLED'
  if (luopanWebRepairReady || weComRepairBotReady()) return null
  const bot = weComRepairBotStatus()
  if (!bot.enabled || !bot.credentialConfigured) {
    return luopanWebRepairConfigurationReason
      === 'LUOPAN_REPAIR_PUBLIC_URL_INVALID'
      ? luopanWebRepairConfigurationReason
      : 'WECOM_REPAIR_BOT_CONFIGURATION_REQUIRED'
  }
  if (!bot.paired) return 'WECOM_REPAIR_BOT_PAIRING_REQUIRED'
  if (bot.connectionStatus !== 'AUTHENTICATED' || !bot.connected) {
    return bot.lastErrorCode ?? 'WECOM_REPAIR_BOT_NOT_CONNECTED'
  }
  return 'LUOPAN_REPAIR_NOT_READY'
}

const bieyanghongPilotHotel = () => hotels.find((hotel) =>
  hotel.hotelCode === BIEYANGHONG_REPAIR_PILOT_HOTEL_CODE
  && hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG') ?? null

const bieyanghongAssistedRepairReady = () => {
  const hotel = bieyanghongPilotHotel()
  return bieyanghongAssistedRepairEnabled
    && bieyanghongWebRepairReady
    && Boolean(bieyanghongBrowserProfileBase)
    && bieyanghongRemoteDesktopReady()
    && Boolean(hotel)
    && weComRepairBotReady()
}

const bieyanghongRepairReasonCode = () => {
  if (!bieyanghongAssistedRepairEnabled) {
    return 'BIEYANGHONG_REPAIR_DISABLED'
  }
  if (!bieyanghongPilotHotel()) {
    return 'BIEYANGHONG_REPAIR_PILOT_HOTEL_NOT_FOUND'
  }
  if (!bieyanghongWebRepairReady) {
    return bieyanghongRepairConfigurationReason
  }
  if (!bieyanghongBrowserProfileBase) {
    return 'BIEYANGHONG_BROWSER_PROFILE_BASE_REQUIRED'
  }
  if (!bieyanghongRemoteDesktopReady()) {
    return bieyanghongRemoteDesktopConfig.enabled
      ? 'BIEYANGHONG_BROWSER_BROKER_UNAVAILABLE'
      : 'BIEYANGHONG_REMOTE_DESKTOP_RUNTIME_UNAVAILABLE'
  }
  if (!weComRepairBotReady()) {
    return 'WECOM_REPAIR_BOT_NOT_CONNECTED'
  }
  return null
}

recoverWeComRepairBotStateTransaction()

if (weComRepairBotConfigPath && existsSync(weComRepairBotConfigPath)) {
  try {
    const persisted = JSON.parse(
      readFileSync(weComRepairBotConfigPath, 'utf8'),
    )
    weComRepairBotConfig = normalizeStoredWeComRepairBotConfig(persisted)
  } catch {
    process.stderr.write('REVIEW_WECOM_REPAIR_BOT_CONFIG_STORE_IGNORED\n')
  }
}

if (weComRepairBotSecretPath && existsSync(weComRepairBotSecretPath)) {
  try {
    const persisted = JSON.parse(
      readFileSync(weComRepairBotSecretPath, 'utf8'),
    )
    if (!persisted?.record) throw new Error('WECOM_REPAIR_BOT_SECRET_MISSING')
    const credentials = normalizeWeComRepairBotCredentials(JSON.parse(
      decryptCookie(
        persisted.record,
        cookieSecretKey,
        weComRepairBotSecretScope(),
      ),
    ))
    const botIdSha256 = fingerprintWeComRepairBotValue(credentials.botId)
    const allowedUserIdSha256s = credentials.allowedUserIds
      .map(fingerprintWeComRepairBotValue)
    const allowedUserIdSha256 = allowedUserIdSha256s[0] ?? null
    const hotelAllowedUserIdSha256s =
      weComRepairBotHotelUserFingerprints(credentials.hotelAllowedUserIds)
    if (
      (weComRepairBotConfig.botIdSha256
        && weComRepairBotConfig.botIdSha256 !== botIdSha256)
      || (weComRepairBotConfig.allowedUserIdSha256s.length > 0
        && JSON.stringify(weComRepairBotConfig.allowedUserIdSha256s)
          !== JSON.stringify(allowedUserIdSha256s))
      || (Object.keys(weComRepairBotConfig.hotelAllowedUserIdSha256s).length > 0
        && JSON.stringify(weComRepairBotConfig.hotelAllowedUserIdSha256s)
          !== JSON.stringify(hotelAllowedUserIdSha256s))
    ) {
      throw new Error('WECOM_REPAIR_BOT_SECRET_FINGERPRINT_MISMATCH')
    }
    weComRepairBotCredentials = credentials
    weComRepairBotConfig = {
      ...weComRepairBotConfig,
      botIdSha256,
      allowedUserIdSha256,
      allowedUserIdSha256s,
      hotelAllowedUserIdSha256s,
    }
  } catch {
    weComRepairBotCredentials = null
    process.stderr.write('REVIEW_WECOM_REPAIR_BOT_SECRET_STORE_IGNORED\n')
  }
}

const applyWeComRepairBotConfigUpdate = (body) => {
  const credentialUpdate = body?.credentialUpdate ?? { action: 'KEEP' }
  if (
    typeof body?.enabled !== 'boolean'
    || !Number.isInteger(body?.expectedRowVersion)
    || body.expectedRowVersion < 0
    || typeof body?.reasonCode !== 'string'
    || (Object.hasOwn(body ?? {}, 'allowGlobalRepairActions')
      && typeof body.allowGlobalRepairActions !== 'boolean')
    || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/u.test(body.reasonCode)
    || !credentialUpdate
    || typeof credentialUpdate !== 'object'
    || !['KEEP', 'REPLACE', 'CLEAR'].includes(credentialUpdate.action)
    || (credentialUpdate.action !== 'REPLACE'
      && (Object.hasOwn(credentialUpdate, 'botId')
        || Object.hasOwn(credentialUpdate, 'secret')))
  ) {
    throw new Error('WECOM_REPAIR_BOT_CONFIG_INVALID')
  }
  if (body.expectedRowVersion !== weComRepairBotConfig.rowVersion) {
    throw new Error('WECOM_REPAIR_BOT_CONFIG_VERSION_CONFLICT')
  }

  let nextCredentials = weComRepairBotCredentials
  let nextBotIdSha256 = weComRepairBotConfig.botIdSha256
  let nextAllowedUserIdSha256 = weComRepairBotConfig.allowedUserIdSha256
  let nextAllowedUserIdSha256s =
    weComRepairBotConfig.allowedUserIdSha256s
  let nextHotelAllowedUserIdSha256s =
    weComRepairBotConfig.hotelAllowedUserIdSha256s
  let clearPairingAfterCommit = false
  let nextAllowGlobalRepairActions =
    Object.hasOwn(body, 'allowGlobalRepairActions')
      ? body.allowGlobalRepairActions
      : weComRepairBotConfig.allowGlobalRepairActions
  if (credentialUpdate.action === 'REPLACE') {
    const candidateBotId = String(credentialUpdate.botId ?? '').trim()
    const candidateBotIdSha256 = fingerprintWeComRepairBotValue(candidateBotId)
    if (candidateBotIdSha256 !== weComRepairBotConfig.botIdSha256) {
      nextAllowGlobalRepairActions = false
    }
    const preservePairing =
      candidateBotIdSha256 === weComRepairBotConfig.botIdSha256
        ? weComRepairBotCredentials?.allowedUserIds ?? []
        : []
    const preserveHotelPairing =
      candidateBotIdSha256 === weComRepairBotConfig.botIdSha256
        ? weComRepairBotCredentials?.hotelAllowedUserIds ?? {}
        : {}
    nextCredentials = normalizeWeComRepairBotCredentials({
      ...(candidateBotIdSha256 === weComRepairBotConfig.botIdSha256
        ? weComRepairBotCredentials : {}),
      botId: candidateBotId,
      secret: credentialUpdate.secret,
      allowedUserIds: preservePairing,
      hotelAllowedUserIds: preserveHotelPairing,
    })
    nextBotIdSha256 = candidateBotIdSha256
    nextAllowedUserIdSha256s = preservePairing
      .map(fingerprintWeComRepairBotValue)
    nextAllowedUserIdSha256 = nextAllowedUserIdSha256s[0] ?? null
    nextHotelAllowedUserIdSha256s =
      weComRepairBotHotelUserFingerprints(preserveHotelPairing)
    if (
      preservePairing.length === 0
      && Object.keys(preserveHotelPairing).length === 0
    ) clearPairingAfterCommit = true
  } else if (credentialUpdate.action === 'CLEAR') {
    nextCredentials = null
    nextBotIdSha256 = null
    nextAllowedUserIdSha256 = null
    nextAllowedUserIdSha256s = []
    nextHotelAllowedUserIdSha256s = {}
    nextAllowGlobalRepairActions = false
    clearPairingAfterCommit = true
  }

  if (body.enabled && !nextCredentials) {
    throw new Error('WECOM_REPAIR_BOT_CREDENTIALS_REQUIRED')
  }

  const nextConfig = {
    rowVersion: weComRepairBotConfig.rowVersion + 1,
    enabled: body.enabled,
    allowGlobalRepairActions: nextAllowGlobalRepairActions,
    botIdSha256: nextBotIdSha256,
    allowedUserIdSha256: nextAllowedUserIdSha256,
    allowedUserIdSha256s: nextAllowedUserIdSha256s,
    hotelAllowedUserIdSha256s: nextHotelAllowedUserIdSha256s,
    updatedAt: new Date().toISOString(),
  }
  commitWeComRepairBotState({
    credentials: nextCredentials,
    config: nextConfig,
  })
  if (clearPairingAfterCommit) weComRepairBotPairingStore.clear()
  weComRepairBotRuntime?.configure({
    enabled: weComRepairBotConfig.enabled,
    credentials: weComRepairBotCredentials,
  })
  return weComRepairBotStatus()
}

const startWeComRepairBotPairing = (hotelId) => {
  const status = weComRepairBotStatus()
  if (
    !status.enabled
    || !status.credentialConfigured
    || status.connectionStatus !== 'AUTHENTICATED'
    || !status.connected
  ) {
    throw new Error('WECOM_REPAIR_BOT_NOT_CONNECTED')
  }
  const hotel = hotels.find((candidate) => candidate.hotelId === hotelId)
  if (!hotel) {
    throw new Error('WECOM_REPAIR_BOT_PAIRING_HOTEL_INVALID')
  }
  const hotelUserCount =
    weComRepairBotCredentials?.hotelAllowedUserIds?.[hotel.hotelId]?.length ?? 0
  if (hotelUserCount >= WECOM_REPAIR_BOT_MAX_STORE_USERS) {
    throw new Error('WECOM_REPAIR_BOT_PAIRING_LIMIT_REACHED')
  }
  return {
    ...weComRepairBotPairingStore.start({
      scope: { type: 'HOTEL', hotelId: hotel.hotelId },
    }),
    hotelId: hotel.hotelId,
    hotelCode: hotel.hotelCode,
    displayName: hotel.hotelName,
    pairedUserCount: hotelUserCount,
    pairedUserCapacity: WECOM_REPAIR_BOT_MAX_STORE_USERS,
  }
}

const repairAdminView = () => {
  const status = weComRepairBotStatus()
  const directory = weComRepairBotCredentials?.directorySync
  const members = repairAdminRoster(weComRepairBotCredentials, hotels)
  return {
    rowVersion: weComRepairBotConfig.rowVersion,
    connected: status.enabled && status.credentialConfigured
      && status.connectionStatus === 'AUTHENTICATED' && status.connected,
    credentialConfigured: Boolean(weComRepairBotCredentials),
    members,
    directoryRead: { ...directoryReadView(weComRepairBotCredentials?.directoryRead),
      syncing: directoryNamesSyncing,
      matchedCount: members.filter((m) => m.active && m.wecomName).length,
      unmatchedCount: members.filter((m) => m.active && !m.wecomName).length },
    bindingApproval: repairApprovalView(weComRepairBotCredentials, hotels),
    pairing: weComRepairBotPairingStore.status(),
    hotels: hotels.map(({ hotelId, hotelCode, hotelName }) => ({
      hotelId, hotelCode, displayName: hotelName,
    })).sort((a, b) => a.hotelCode.localeCompare(b.hotelCode)),
    directory: {
      configured: Boolean(directory), enabled: directory?.enabled === true,
      corpId: directory?.corpId ?? '',
      verifiedAt: directory?.verifiedAt ?? null,
      lastEventAt: directory?.lastEventAt ?? null,
      lastEventResult: directory?.lastEventResult ?? null,
      linkedCount: members.filter((m) => m.active && m.offboardingLinked).length,
      unlinkedCount: members.filter((m) => m.active && !m.offboardingLinked).length,
      callbackPath: '/api/v1/ota-console/wecom-repair-directory/callback',
    },
  }
}

const commitRepairAdminCredentials = (candidate) => {
  const credentials = normalizeWeComRepairBotCredentials(candidate)
  const allowedUserIdSha256s = credentials.allowedUserIds.map(fingerprintWeComRepairBotValue)
  commitWeComRepairBotState({ credentials, config: {
    ...weComRepairBotConfig,
    rowVersion: weComRepairBotConfig.rowVersion + 1,
    allowedUserIdSha256: allowedUserIdSha256s[0] ?? null,
    allowedUserIdSha256s,
    hotelAllowedUserIdSha256s: weComRepairBotHotelUserFingerprints(credentials.hotelAllowedUserIds),
    updatedAt: new Date().toISOString(),
  } })
}

let directoryNamesSyncing = false
const syncRepairDirectoryNames = async () => {
  if (directoryNamesSyncing) throw new Error('WECOM_DIRECTORY_READ_BUSY')
  const start = weComRepairBotCredentials?.directoryRead
  if (!start?.enabled) throw new Error('WECOM_DIRECTORY_READ_NOT_CONFIGURED')
  if (start.corpId !== weComRepairBotCredentials?.directorySync?.corpId) {
    throw new Error('WECOM_DIRECTORY_READ_CORP_MISMATCH')
  }
  directoryNamesSyncing = true
  try {
    let members, lastErrorCode = null
    try { members = await readDirectoryNames(start) }
    catch (error) { lastErrorCode = directoryReadErrorCode(error) }
    const current = weComRepairBotCredentials?.directoryRead
    // A concurrent edit/revoke must survive the awaited network operation.
    // Discard results if the read configuration or enterprise changed.
    if (!current?.enabled || current.corpId !== start.corpId || current.appSecret !== start.appSecret
      || current.corpId !== weComRepairBotCredentials?.directorySync?.corpId) {
      throw new Error('WECOM_REPAIR_BOT_CONFIG_VERSION_CONFLICT')
    }
    const finished = new Date().toISOString()
    commitRepairAdminCredentials({ ...weComRepairBotCredentials, directoryRead: { ...current,
      lastAttemptAt: finished, lastErrorCode,
      ...(lastErrorCode ? {} : { members, lastSyncedAt: finished }),
    } })
  } finally { directoryNamesSyncing = false }
}

const applyRepairAdminCommand = async (body) => {
  if (body?.reasonCode !== 'MANAGE_WECOM_REPAIR_ADMINS'
    || !Number.isInteger(body.expectedRowVersion)) throw new Error('WECOM_REPAIR_ADMIN_REQUEST_INVALID')
  if (body.expectedRowVersion !== weComRepairBotConfig.rowVersion) {
    throw new Error('WECOM_REPAIR_BOT_CONFIG_VERSION_CONFLICT')
  }
  if (!weComRepairBotCredentials) throw new Error('WECOM_REPAIR_BOT_CREDENTIALS_REQUIRED')
  if (body.action === 'PAIR') {
    if (!repairAdminView().connected) throw new Error('WECOM_REPAIR_BOT_NOT_CONNECTED')
    const hotelIds = normalizeRepairAdminHotelIds(body.hotelIds)
    const displayName = normalizeRepairAdminName(body.displayName)
    if (!hotelIds.length || !displayName || hotelIds.some((id) => !hotels.some((h) => h.hotelId === id))) {
      throw new Error('WECOM_REPAIR_ADMIN_HOTELS_INVALID')
    }
    if (hotelIds.some((id) => (weComRepairBotCredentials.hotelAllowedUserIds[id]?.length ?? 0) >= WECOM_REPAIR_BOT_MAX_STORE_USERS)) {
      throw new Error('WECOM_REPAIR_ADMIN_CAPACITY_REACHED')
    }
    const pairing = weComRepairBotPairingStore.start({ scope: {
      type: 'HOTELS', hotelIds, displayName, role: body.role,
    } })
    return { ...repairAdminView(), createdPairing: pairing }
  }
  if (body.action === 'DIRECTORY_READ') {
    const previous = weComRepairBotCredentials.directoryRead
    const update = body.directoryReadUpdate
    let next
    if (update?.action === 'DISABLE' && previous) next = { ...previous, enabled: false }
    else if (update?.action === 'REPLACE') {
      next = normalizeDirectoryRead({ ...(previous?.corpId === update.corpId ? previous : {}),
        enabled: true, corpId: update.corpId, appSecret: update.appSecret,
        lastAttemptAt: null, lastErrorCode: null })
      if (next.corpId !== weComRepairBotCredentials.directorySync?.corpId) {
        throw new Error('WECOM_DIRECTORY_READ_CORP_MISMATCH')
      }
    } else throw new Error('WECOM_DIRECTORY_READ_CONFIG_INVALID')
    if (directoryNamesSyncing) throw new Error('WECOM_DIRECTORY_READ_BUSY')
    commitRepairAdminCredentials({ ...weComRepairBotCredentials, directoryRead: next })
    if (next.enabled) await syncRepairDirectoryNames()
  } else if (body.action === 'SYNC_DIRECTORY_NAMES') {
    await syncRepairDirectoryNames()
  } else if (body.action === 'AUTHORIZE') {
    commitRepairAdminCredentials(preauthorizeRepairAdmin({ ...body,
      credentials: weComRepairBotCredentials, hotels }))
    weComRepairBotPairingStore.clear()
  } else if (body.action === 'APPROVE_REGISTRATION') {
    commitRepairAdminCredentials(approveRepairAdminRegistration({ ...body,
      credentials: weComRepairBotCredentials, hotels }))
    weComRepairBotPairingStore.clear()
  } else if (body.action === 'APPROVAL_CONFIG') {
    commitRepairAdminCredentials(configureRepairApprovals({
      credentials: weComRepairBotCredentials,
      enabled: body.approvalEnabled, approverMemberIds: body.approverMemberIds,
    }))
  } else if (body.action === 'DIRECTORY') {
    const previous = weComRepairBotCredentials.directorySync
    const update = body.directoryUpdate
    let next
    if (update?.action === 'DISABLE' && previous) next = { ...previous, enabled: false }
    else if (update?.action === 'REPLACE') {
      next = normalizeRepairDirectory({ ...update, enabled: true, verifiedAt: null,
        lastEventAt: null, lastEventResult: null })
      if (previous && next.corpId !== previous.corpId
        && Object.values(weComRepairBotCredentials.userProfiles).some((p) => p.directoryUserId && !p.revokedAt)) {
        throw new Error('WECOM_REPAIR_ADMIN_CORP_CHANGE_REQUIRES_UNLINK')
      }
    } else throw new Error('WECOM_REPAIR_ADMIN_DIRECTORY_CONFIG_INVALID')
    commitRepairAdminCredentials({ ...weComRepairBotCredentials, directorySync: next })
  } else {
    commitRepairAdminCredentials(updateRepairAdmin({
      ...body, credentials: weComRepairBotCredentials, hotels,
    }))
    // An outstanding code must not undo a newly revoked or changed permission.
    weComRepairBotPairingStore.clear()
  }
  return repairAdminView()
}

if (weComConfigPath && existsSync(weComConfigPath)) {
  try {
    const persisted = JSON.parse(readFileSync(weComConfigPath, 'utf8'))
    for (const [hotelId, config] of Object.entries(persisted)) {
      if (
        !registeredHotelFor(hotelId)
        || !config
        || typeof config !== 'object'
      ) {
        continue
      }
      weComConfigsByHotel.set(hotelId, storedWeComConfig(config))
    }
  } catch {
    process.stderr.write('REVIEW_WECOM_CONFIG_STORE_IGNORED\n')
  }
}

if (weComSecretPath && existsSync(weComSecretPath)) {
  try {
    const persisted = JSON.parse(readFileSync(weComSecretPath, 'utf8'))
    for (const [hotelId, record] of Object.entries(persisted)) {
      if (!registeredHotelFor(hotelId)) continue
      const webhook = decryptCookie(
        record,
        cookieSecretKey,
        weComSecretScope(hotelId),
      )
      const fingerprint = fingerprintWeComWebhook(webhook)
      const config = weComConfigsByHotel.get(hotelId)
      if (config?.endpointSha256 && config.endpointSha256 !== fingerprint) {
        continue
      }
      weComSecretsByHotel.set(hotelId, record)
      weComConfigsByHotel.set(hotelId, {
        ...storedWeComConfig(config),
        endpointSha256: fingerprint,
      })
    }
  } catch {
    process.stderr.write('REVIEW_WECOM_SECRET_STORE_IGNORED\n')
  }
}

if (weComDeliveryPath && !existsSync(weComDeliveryPath)) {
  const priorWeComStateExists = [weComConfigPath, weComSecretPath]
    .some((path) => path && existsSync(path))
  if (priorWeComStateExists) {
    weComDeliveryLedgerReady = false
    weComDeliveryLedgerReasonCode = 'WECOM_DELIVERY_LEDGER_MISSING'
    process.stderr.write('REVIEW_WECOM_DELIVERY_LEDGER_MISSING_BLOCKED\n')
  } else {
    try {
      // A genuinely new runtime receives an explicit durable empty ledger.
      // Once any WeCom state exists, disappearance is treated as data loss.
      persistWeComDeliveries()
    } catch {
      process.stderr.write('REVIEW_WECOM_DELIVERY_LEDGER_PERSIST_BLOCKED\n')
    }
  }
}

if (weComDeliveryPath && existsSync(weComDeliveryPath)) {
  let ledgerRewriteRequired = false
  const legacyNetworkEvidenceMigrations = []
  try {
    const persisted = JSON.parse(readFileSync(weComDeliveryPath, 'utf8'))
    if (!Array.isArray(persisted)) {
      throw new Error('WECOM_DELIVERY_LEDGER_FORMAT_INVALID')
    }
    const seenMessageKeys = new Set()
    for (const delivery of persisted.slice(-WECOM_DELIVERY_RETENTION_LIMIT)) {
      if (
        !delivery
        || typeof delivery !== 'object'
        || typeof delivery.messageKey !== 'string'
        || delivery.messageKey.trim() === ''
        || typeof delivery.hotelId !== 'string'
        || delivery.hotelId.trim() === ''
        || seenMessageKeys.has(delivery.messageKey)
      ) {
        throw new Error('WECOM_DELIVERY_LEDGER_RECORD_INVALID')
      }
      seenMessageKeys.add(delivery.messageKey)
      const cutoffAt = new Date(delivery.cutoffAt ?? '')
      const canonicalMessageKey = Number.isFinite(cutoffAt.getTime())
        ? hourlyDeliveryMessageKey({
            hotelId: delivery.hotelId,
            businessDate: delivery.businessDate,
            snapshotHour: shanghaiScheduleParts(cutoffAt).hourKey,
            messageKeySuffix: 'HOT_SELLING_SOLD_OUT_V1',
          })
        : null
      const migrated = migrateLegacyHotSellingNetworkEvidence({
        delivery,
        canonicalMessageKey,
        retryChildExists: persisted.some(
          (candidate) =>
            candidate?.retrySourceDeliveryId === delivery.deliveryId,
        ),
      })
      const migrationInput = migrated ?? delivery
      if (migrated) {
        ledgerRewriteRequired = true
        legacyNetworkEvidenceMigrations.push({
          deliveryId: migrated.deliveryId,
          messageKey: migrated.messageKey,
          inference: migrated.networkAttemptedInference,
        })
      }
      const reconciled = reconcileInterruptedWeComDelivery(migrationInput)
      const failure = preciseWeComDeliveryFailure(reconciled)
      weComDeliveriesByKey.set(reconciled.messageKey, {
        ...reconciled,
        reasonCode:
          reconciled.deliveryStatus === 'DELIVERED'
            ? reconciled.reasonCode
            : failure.reasonCode,
      })
      if (reconciled !== migrationInput) ledgerRewriteRequired = true
    }
  } catch {
    weComDeliveriesByKey.clear()
    weComDeliveryLedgerReady = false
    weComDeliveryLedgerReasonCode = 'WECOM_DELIVERY_LEDGER_INVALID'
    process.stderr.write('REVIEW_WECOM_DELIVERY_LEDGER_BLOCKED\n')
  }
  if (weComDeliveryLedgerReady && ledgerRewriteRequired) {
    let rewritePersisted = false
    try {
      persistWeComDeliveries()
      rewritePersisted = true
    } catch {
      process.stderr.write('REVIEW_WECOM_DELIVERY_LEDGER_PERSIST_BLOCKED\n')
    }
    if (rewritePersisted) {
      for (const migration of legacyNetworkEvidenceMigrations) {
        process.stdout.write(`${JSON.stringify({
          event: 'WECOM_LEGACY_NETWORK_EVIDENCE_MIGRATED',
          ...migration,
        })}\n`)
      }
    }
  }
}

if (briefingHealthAuditPath && existsSync(briefingHealthAuditPath)) {
  try {
    const persisted = JSON.parse(
      readFileSync(briefingHealthAuditPath, 'utf8'),
    )
    const cutoffAt = Date.now() - BRIEFING_HEALTH_AUDIT_RETENTION_MS
    if (Array.isArray(persisted)) {
      for (const audit of persisted) {
        const auditedAt = new Date(audit?.auditedAt ?? '').getTime()
        if (
          audit
          && typeof audit === 'object'
          && typeof audit.auditId === 'string'
          && typeof audit.hotelId === 'string'
          && Number.isFinite(auditedAt)
          && auditedAt >= cutoffAt
        ) {
          briefingHealthAudits.push(audit)
        }
      }
    }
  } catch {
    process.stderr.write('REVIEW_BRIEFING_HEALTH_AUDIT_STORE_IGNORED\n')
  }
}

if (futureDemandRiskStatePath && existsSync(futureDemandRiskStatePath)) {
  try {
    const persisted = JSON.parse(
      readFileSync(futureDemandRiskStatePath, 'utf8'),
    )
    if (persisted && typeof persisted === 'object' && !Array.isArray(persisted)) {
      for (const [key, state] of Object.entries(persisted)) {
        if (
          typeof key === 'string'
          && state
          && typeof state === 'object'
          && typeof state.stayDate === 'string'
        ) {
          futureDemandRiskStates[key] = state
        }
      }
    }
  } catch {
    process.stderr.write('REVIEW_FUTURE_DEMAND_RISK_STORE_IGNORED\n')
  }
}

const persistFutureDemandRiskStates = () => {
  if (!futureDemandRiskStatePath) return
  mkdirSync(dirname(futureDemandRiskStatePath), { recursive: true })
  const temporaryPath =
    `${futureDemandRiskStatePath}.${process.pid}.tmp`
  writeFileSync(
    temporaryPath,
    `${JSON.stringify(futureDemandRiskStates, null, 2)}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
  renameSync(temporaryPath, futureDemandRiskStatePath)
}

const json = (response, status, body, headers = {}) => {
  const content = JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(content),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-ota-review-mode': 'local-live-pilot',
    ...headers,
  })
  response.end(content)
}

const empty = (response, status = 204, headers = {}) => {
  response.writeHead(status, {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-ota-review-mode': 'local-live-pilot',
    ...headers,
  })
  response.end()
}

const attachment = (response, fileName, content, headers = {}) => {
  const body = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
  response.writeHead(200, {
    'content-type': 'application/octet-stream',
    'content-length': body.length,
    'content-disposition': `attachment; filename="${fileName}"`,
    'cache-control': 'no-store, max-age=0',
    'x-content-type-options': 'nosniff',
    'x-ota-review-mode': 'local-live-pilot',
    ...headers,
  })
  response.end(body)
}

const repairHtml = (response) => {
  const content = renderLuopanRepairPage()
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(content),
    'cache-control': 'no-store, max-age=0',
    'content-security-policy':
      `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; `
      + `form-action 'self'; img-src 'self' blob:; connect-src 'self'; `
      + `style-src 'unsafe-inline'; script-src 'self'`,
    'permissions-policy':
      'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
  })
  response.end(content)
}

const goldenSwanMobileAsset = (response, script = false) => {
  const content = script ? renderGoldenSwanMobileRepairClientScript() : renderGoldenSwanMobileRepairPage()
  response.writeHead(200, {
    'content-type': script ? 'application/javascript; charset=utf-8' : 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(content), 'cache-control': 'no-store, max-age=0',
    'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
    ...(script ? {} : { 'content-security-policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; img-src 'self' data:; connect-src 'self'; style-src 'unsafe-inline'; script-src 'self'",
      'permissions-policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=()' }),
  })
  response.end(content)
}

const repairClientScript = (response) => {
  const content = renderLuopanRepairClientScript()
  response.writeHead(200, {
    'content-type': 'application/javascript; charset=utf-8',
    'content-length': Buffer.byteLength(content),
    'cache-control': 'no-store, max-age=0',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  })
  response.end(content)
}

const bieyanghongRepairHtml = (response) => {
  const content = renderBieyanghongRepairPage()
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(content),
    'cache-control': 'no-store, max-age=0',
    'content-security-policy':
      `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; `
      + `form-action 'self'; img-src 'self' blob:; connect-src 'self'; `
      + `style-src 'unsafe-inline'; `
      + `script-src 'self'`,
    'permissions-policy':
      'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
  })
  response.end(content)
}

const bieyanghongRepairClientScript = (response) => {
  const content = renderBieyanghongRepairClientScript()
  response.writeHead(200, {
    'content-type': 'application/javascript; charset=utf-8',
    'content-length': Buffer.byteLength(content),
    'cache-control': 'no-store, max-age=0',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  })
  response.end(content)
}

const bieyanghongOfficialLoginHtml = (response) => {
  const content = renderBieyanghongOfficialLoginPage()
  response.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(content),
    'cache-control': 'no-store, max-age=0',
    'content-security-policy':
      `default-src 'none'; base-uri 'none'; frame-ancestors 'none'; `
      + `form-action 'self'; img-src 'self' blob:; `
      + `connect-src 'self'; frame-src 'self'; `
      + `style-src 'unsafe-inline'; script-src 'self'`,
    'permissions-policy':
      'camera=(), geolocation=(), microphone=(), payment=(), usb=()',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
  })
  response.end(content)
}

const bieyanghongOfficialLoginClientScript = (response) => {
  const content = renderBieyanghongOfficialLoginClientScript()
  response.writeHead(200, {
    'content-type': 'application/javascript; charset=utf-8',
    'content-length': Buffer.byteLength(content),
    'cache-control': 'no-store, max-age=0',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  })
  response.end(content)
}

const serveBieyanghongNoVncAsset = (response, requestPath) => {
  if (
    !requestPath.startsWith(BIEYANGHONG_NOVNC_ROUTE_PREFIX)
    || !existsSync(bieyanghongNoVncRoot)
  ) return false
  let relativePath
  try {
    relativePath = decodeURIComponent(
      requestPath.slice(BIEYANGHONG_NOVNC_ROUTE_PREFIX.length),
    )
  } catch {
    return false
  }
  if (!relativePath) relativePath = 'vnc.html'
  if (
    relativePath.includes('\0')
    || relativePath.includes('\\')
    || relativePath.startsWith('/')
    || !(
      relativePath === 'vnc.html'
      || relativePath === 'vnc_lite.html'
      || relativePath === 'vnc_lite_bootstrap.js'
      || relativePath.startsWith('app/')
      || relativePath.startsWith('core/')
      || relativePath.startsWith('vendor/')
    )
  ) return false
  try {
    const root = realpathSync(bieyanghongNoVncRoot)
    const sourcePath = relativePath === 'vnc_lite_bootstrap.js'
      ? 'vnc_lite.html'
      : relativePath
    const candidate = resolve(root, sourcePath)
    if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) {
      return false
    }
    const actual = realpathSync(candidate)
    if (actual !== root && !actual.startsWith(`${root}${sep}`)) return false
    const stats = statSync(actual)
    if (!stats.isFile() || stats.size > 8 * 1024 * 1024) return false
    let content = readFileSync(actual)
    const inlineModulePattern =
      /<script\b((?![^>]*\bsrc\s*=)[^>]*\btype=["']module["'][^>]*)>([\s\S]*?)<\/script>/iu
    if (relativePath === 'vnc_lite_bootstrap.js') {
      const match = content.toString('utf8').match(inlineModulePattern)
      if (!match || !match[2].trim()) return false
      content = Buffer.from(match[2], 'utf8')
    } else if (relativePath === 'vnc_lite.html') {
      const html = content.toString('utf8')
      const match = html.match(inlineModulePattern)
      if (!match) return false
      content = Buffer.from(
        html.replace(
          inlineModulePattern,
          `<script${match[1]} src="./vnc_lite_bootstrap.js"></script>`,
        ),
        'utf8',
      )
    }
    const contentType =
      BIEYANGHONG_NOVNC_CONTENT_TYPES[extname(relativePath).toLowerCase()]
      ?? 'application/octet-stream'
    const headers = {
      'content-type': contentType,
      'content-length': content.length,
      'cache-control': 'no-store, max-age=0',
      'cross-origin-resource-policy': 'same-origin',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    }
    if (contentType.startsWith('text/html')) {
      headers['content-security-policy'] =
        `default-src 'self'; base-uri 'none'; object-src 'none'; `
        + `frame-ancestors 'self'; connect-src 'self'; `
        + `img-src 'self' data:; style-src 'self' 'unsafe-inline'; `
        + `script-src 'self'; font-src 'self'`
    }
    response.writeHead(200, headers)
    response.end(content)
    return true
  } catch {
    return false
  }
}

const bieyanghongVisualFrame = (response, image) => {
  response.writeHead(200, {
    'content-type': 'image/png',
    'content-length': image.length,
    'cache-control': 'no-store, max-age=0',
    'vary': 'authorization',
    'content-disposition': 'inline; filename="meituan-verification.png"',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  })
  response.end(image)
}

const repairCaptcha = (response, captcha) => {
  response.writeHead(200, {
    'content-type': 'image/png',
    'content-length': captcha.length,
    'cache-control': 'no-store, max-age=0',
    'content-disposition': 'inline; filename="captcha.png"',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  })
  response.end(captcha)
}

const repairTokenFrom = (request) => {
  const authorization = String(request.headers.authorization ?? '')
  return authorization.startsWith('Repair ')
    ? authorization.slice('Repair '.length).trim()
    : ''
}

const loopbackPilotTriggerAuthorized = (request) => {
  const remoteAddress = String(request.socket?.remoteAddress ?? '')
  const forwarded =
    request.headers['x-forwarded-for']
    || request.headers['x-real-ip']
    || request.headers.forwarded
  const authorization = String(request.headers.authorization ?? '')
  const supplied = authorization.startsWith('Pilot ')
    ? authorization.slice('Pilot '.length).trim()
    : ''
  if (
    forwarded
    || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress)
    || !supplied
    || !bootstrapAccessToken
  ) return false
  const suppliedHash = createHash('sha256').update(supplied).digest()
  const expectedHash = createHash('sha256')
    .update(bootstrapAccessToken)
    .digest()
  return timingSafeEqual(suppliedHash, expectedHash)
}

const readBody = async (request) => {
  const chunks = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > 512 * 1024) throw new Error('REQUEST_TOO_LARGE')
    chunks.push(chunk)
  }
  if (request.pmsSystemWriteScope) {
    const { hotelId, changedAt } = request.pmsSystemWriteScope
    if ((selectedHotel(hotelId).pmsChangedAt ?? null) !== changedAt) {
      throw new Error('PMS_SYSTEM_VERSION_CONFLICT')
    }
  }
  if (chunks.length === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

const selectedHotel = (hotelId) => {
  if (pmsSystemChangeBlockedHotelIds.has(hotelId)) {
    throw new Error('PMS_SYSTEM_CHANGE_RECOVERY_REQUIRED')
  }
  const hotel = hotelId == null ? hotels[0] : hotels.find(candidate => candidate.hotelId === hotelId)
  if (!hotel) throw new Error('REVIEW_HOTEL_NOT_FOUND')
  return hotel
}

const assertCurrentPmsSnapshot = (hotelId, snapshot) => {
  const hotel = selectedHotel(hotelId)
  if (isZhuzheCloudHotel(hotel) && snapshot?.vendorKey !== ZHUZHE_CLOUD_VENDOR_KEY) throw new Error('PMS_SYSTEM_SNAPSHOT_OBSOLETE')
  if (hotel.pmsChangedAt && (
    snapshot?.sourceSystem !== hotel.pmsSystemCode
    || !Number.isFinite(Date.parse(snapshot?.observedAt ?? ''))
    || Date.parse(snapshot.observedAt) < Date.parse(hotel.pmsChangedAt)
  )) throw new Error('PMS_SYSTEM_SNAPSHOT_OBSOLETE')
}

const activateChangedPmsFromCompleteSnapshot = (hotelId, snapshot) => {
  const hotel = selectedHotel(hotelId)
  if (!hotel.pmsChangedAt || hotel.collectionEnabled || snapshot?.completeness !== 'COMPLETE') return
  assertCurrentPmsSnapshot(hotelId, snapshot)
  const previousVersion = hotel.rowVersion
  hotel.collectionEnabled = true
  hotel.rowVersion += 1
  try { persistSimulationHotels() } catch {
    hotel.collectionEnabled = false
    hotel.rowVersion = previousVersion
    throw new Error('PMS_SYSTEM_CHANGE_PERSIST_FAILED')
  }
}

const bieyanghongProfileDirectoryFor = (hotelId, hotelCode) => {
  const hotel = selectedHotel(hotelId)
  const generation = hotel.pmsChangedAt
    ? `-${sha256(hotel.pmsChangedAt).slice(0, 12)}` : ''
  return join(bieyanghongBrowserProfileBase, `hotel-${hotelCode}${generation}`)
}

const configurationFor = (hotelId) => {
  const selected = selectedHotel(hotelId)
  const suffix = selected.hotelId.endsWith('2') ? '2' : '1'
  const connectors = [
    {
      connectorId: `31000000-0000-4000-8000-00000000000${suffix}`,
      adapterCode: 'CTRIP_SIM',
      sourceCode: 'CTRIP',
      enabled: true,
      fixtureScenarioCode: 'BASELINE',
      pollIntervalMinutes: 5,
      rowVersion: 1,
      secret: { referenceConfigured: false },
    },
    {
      connectorId: `32000000-0000-4000-8000-00000000000${suffix}`,
      adapterCode: 'MEITUAN_SIM',
      sourceCode: 'MEITUAN',
      enabled: true,
      fixtureScenarioCode: 'BASELINE',
      pollIntervalMinutes: 5,
      rowVersion: 1,
      secret: { referenceConfigured: false },
    },
  ]
  const pools = [
    {
      inventoryPoolId: `40000000-0000-4000-8000-0000000000${suffix}1`,
      physicalRoomTypeCode: 'VIEW_TWIN',
      displayName: '景观双床房',
      physicalRoomCount: 18,
      rowVersion: 1,
    },
    {
      inventoryPoolId: `40000000-0000-4000-8000-0000000000${suffix}2`,
      physicalRoomTypeCode: 'LUXURY_KING',
      displayName: '轻奢大床房',
      physicalRoomCount: 16,
      rowVersion: 1,
    },
  ]
  const products = [
    {
      productId: `50000000-0000-4000-8000-0000000000${suffix}1`,
      connectorId: connectors[0].connectorId,
      sourceCode: 'CTRIP',
      externalProductCode: 'CTRIP-VIEW-RO',
      displayName: '景观双床房·无早',
      mealPlanCode: 'ROOM_ONLY',
      rowVersion: 1,
    },
    {
      productId: `50000000-0000-4000-8000-0000000000${suffix}2`,
      connectorId: connectors[0].connectorId,
      sourceCode: 'CTRIP',
      externalProductCode: 'CTRIP-VIEW-BF',
      displayName: '景观双床房·双早',
      mealPlanCode: 'BREAKFAST_INCLUDED',
      rowVersion: 1,
    },
    {
      productId: `50000000-0000-4000-8000-0000000000${suffix}3`,
      connectorId: connectors[1].connectorId,
      sourceCode: 'MEITUAN',
      externalProductCode: 'MT-LUXURY-RO',
      displayName: '轻奢大床房·无早',
      mealPlanCode: 'ROOM_ONLY',
      rowVersion: 1,
    },
  ]
  return {
    tenant: {
      tenantId: selected.tenantId,
      tenantCode: selected.tenantCode,
      displayName: selected.tenantName,
      timezone: selected.timezone,
      status: 'ACTIVE',
      rowVersion: 1,
    },
    hotel: {
      tenantId: selected.tenantId,
      hotelId: selected.hotelId,
      hotelCode: selected.hotelCode,
      displayName: selected.hotelName,
      timezone: selected.timezone,
      lifecycleStatus: selected.lifecycleStatus,
      collectionEnabled: selected.collectionEnabled,
      messageEnabled: false,
      rowVersion: selected.rowVersion,
    },
    connectors,
    inventoryPools: pools,
    products,
    productMappings: [
      {
        mappingVersionId: `60000000-0000-4000-8000-0000000000${suffix}1`,
        productId: products[0].productId,
        inventoryPoolId: pools[0].inventoryPoolId,
        validFrom: '2026-07-01T00:00:00+08:00',
        rowVersion: 1,
      },
      {
        mappingVersionId: `60000000-0000-4000-8000-0000000000${suffix}2`,
        productId: products[1].productId,
        inventoryPoolId: pools[0].inventoryPoolId,
        validFrom: '2026-07-01T00:00:00+08:00',
        rowVersion: 1,
      },
      {
        mappingVersionId: `60000000-0000-4000-8000-0000000000${suffix}3`,
        productId: products[2].productId,
        inventoryPoolId: pools[1].inventoryPoolId,
        validFrom: '2026-07-01T00:00:00+08:00',
        rowVersion: 1,
      },
    ],
    targets: [
      {
        targetVersionId: `70000000-0000-4000-8000-00000000000${suffix}`,
        businessDate: '2026-07-25',
        roomRevenueTarget: '10000.00',
        targetAdr: '200.00',
        rowVersion: 1,
      },
    ],
    paceCurves: [
      {
        paceCurveVersionId: `71000000-0000-4000-8000-00000000000${suffix}`,
        curveCode: 'PEAK_SEASON',
        validFrom: '2026-07-01T00:00:00+08:00',
        points: [
          {
            cutoffLocalTime: '12:00',
            revenueProgressPercent: '52.0',
            soldProgressPercent: '50.0',
          },
          {
            cutoffLocalTime: '18:00',
            revenueProgressPercent: '88.2',
            soldProgressPercent: '88.2',
          },
          {
            cutoffLocalTime: '22:00',
            revenueProgressPercent: '98.0',
            soldProgressPercent: '97.0',
          },
        ],
        rowVersion: 1,
      },
    ],
    simulationMode: true,
    outboundDeliveryBlocked: true,
  }
}

const monitorFor = (hotelId) => {
  const selected = selectedHotel(hotelId)
  return {
    tenantId: selected.tenantId,
    hotelId: selected.hotelId,
    hotelName: selected.hotelName,
    businessDate: '2026-07-25',
    cutoffAt: '2026-07-25T18:00:00+08:00',
    completeness: 'COMPLETE',
    simulationMode: true,
    sources: [
      {
        sourceCode: 'REPORT_ORDER',
        completeness: 'COMPLETE',
        sourceObservedAt: '2026-07-25T18:00:02+08:00',
        ingestedAt: '2026-07-25T18:00:04+08:00',
      },
      {
        sourceCode: 'REPORT_REVENUE',
        completeness: 'COMPLETE',
        sourceObservedAt: '2026-07-25T18:00:03+08:00',
        ingestedAt: '2026-07-25T18:00:05+08:00',
      },
      {
        sourceCode: 'REPORT_INVENTORY',
        completeness: 'COMPLETE',
        sourceObservedAt: '2026-07-25T18:00:03+08:00',
        ingestedAt: '2026-07-25T18:00:05+08:00',
      },
    ],
    metrics: {
      totalRevenue: { value: 7849, unit: 'CURRENCY', state: 'AVAILABLE' },
      adr: { value: 201.26, unit: 'CURRENCY', state: 'AVAILABLE' },
      revPar: { value: 156.98, unit: 'CURRENCY', state: 'AVAILABLE' },
      soldRooms: { value: 39, unit: 'ROOM', state: 'AVAILABLE' },
      availableRooms: { value: 11, unit: 'ROOM', state: 'AVAILABLE' },
      targetProgress: { value: 78.5, unit: 'PERCENT', state: 'AVAILABLE' },
      sellProgress: { value: 78, unit: 'PERCENT', state: 'AVAILABLE' },
    },
    inventory: [
      {
        inventoryPoolId: '40000000-0000-4000-8000-000000000011',
        physicalRoomTypeCode: 'VIEW_TWIN',
        displayName: '景观双床房',
        primaryAvailableRooms: 2,
        otaAvailableRooms: {
          'CTRIP-VIEW-RO': 2,
          'CTRIP-VIEW-BF': 2,
          'MEITUAN-VIEW-RO': 1,
        },
        state: 'P1_RISK',
      },
      {
        inventoryPoolId: '40000000-0000-4000-8000-000000000012',
        physicalRoomTypeCode: 'LUXURY_KING',
        displayName: '轻奢大床房',
        primaryAvailableRooms: 4,
        otaAvailableRooms: {
          'CTRIP-LUXURY-RO': 4,
          'MEITUAN-LUXURY-RO': 4,
        },
        state: 'MATCHED',
      },
    ],
  }
}

const withBieyanghongReportCounts = (monitor, hotel, sources, snapshot) => {
  const progress = bieyanghongReportProgress(hotel, sources, snapshot)
  if (!progress) return monitor
  const { sourceCount, successfulSourceCount } = progress
  return { ...monitor, bieyanghongReports: { sourceCount, successfulSourceCount } }
}

const liveMonitorFor = (hotelId) => {
  const hotel = selectedHotel(hotelId)
  const snapshots = liveSnapshotStore[hotelId] ?? []
  const snapshot = snapshots.at(-1) ?? null
  const monitor = monitorFromSnapshot(
    snapshot,
    hotel,
    null,
    hotSellingRoomTypesFor(hotelId).roomTypeCodes,
  )
  return withBieyanghongReportCounts(monitor, hotel, reportSourcesByHotel.get(hotelId), snapshot)
}

const otaControlledLoginKey = (hotelId, platformCode) =>
  `${hotelId}:${platformCode}`

const otaPlatformSourcesFor = (hotelId, platformCode) =>
  (otaSourcesByHotel.get(hotelId) ?? [])
    .filter((source) => source.platformCode === platformCode)

const latestOtaLoginStateSource = (sources) => [...sources]
  .sort((left, right) =>
    new Date(right.lastLoginAttemptAt ?? 0).getTime()
    - new Date(left.lastLoginAttemptAt ?? 0).getTime())[0] ?? null

const otaControlledLoginRevisionFor = (hotelId, platformCode) => {
  const secrets = otaSecretsForHotel(hotelId)
  const bindings = otaPlatformSourcesFor(hotelId, platformCode)
    .map((source) => ({
      sourceId: source.sourceId,
      rowVersion: source.rowVersion,
      credentials: secrets[source.sourceId]?.credentials ?? null,
    }))
    .sort((left, right) => left.sourceId.localeCompare(right.sourceId))
  return createHash('sha256')
    .update(JSON.stringify(bindings))
    .digest('hex')
}

const assertOtaControlledLoginRevision = (
  hotelId,
  platformCode,
  expectedRevision,
) => {
  if (
    otaControlledLoginRevisionFor(hotelId, platformCode)
    !== expectedRevision
  ) {
    throw new Error('OTA_CHANNEL_CREDENTIALS_CHANGED')
  }
}

const otaControlledLoginOperationSignal = (
  timeoutSignal,
  abortController,
) => AbortSignal.any([timeoutSignal, abortController.signal])

const otaControlledLoginFailureCode = (
  error,
  hotelId,
  platformCode,
  expectedRevision,
) => {
  if (
    otaControlledLoginRevisionFor(hotelId, platformCode)
    !== expectedRevision
  ) return 'OTA_CHANNEL_CREDENTIALS_CHANGED'
  const errorCode = safeOtaRefreshErrorCode(error)
  return errorCode === 'OTA_FLIGGY_LOGIN_ABORTED'
    ? 'OTA_FLIGGY_LOGIN_INTERRUPTED'
    : errorCode
}

const updateOtaPlatformLoginState = (
  hotelId,
  platformCode,
  patch,
) => {
  const sources = otaSourcesByHotel.get(hotelId) ?? []
  const updated = sources.map((source) =>
    source.platformCode === platformCode ? { ...source, ...patch } : source)
  otaSourcesByHotel.set(hotelId, updated)
  persistOtaSources()
  return updated.filter((source) => source.platformCode === platformCode)
}

const cleanExpiredOtaControlledLogin = async (hotelId, platformCode) => {
  const key = otaControlledLoginKey(hotelId, platformCode)
  const cleanup = otaControlledLoginCleanupLocks.get(key)
  if (cleanup) return cleanup
  if (otaControlledLoginLocks.has(key)) return null
  const active = activeOtaControlledLoginAttempts.get(key)
  if (!active) return null
  const configurationChanged =
    active.configurationRevision
    !== otaControlledLoginRevisionFor(hotelId, platformCode)
  if (!configurationChanged && active.expiresAt > Date.now()) return null
  activeOtaControlledLoginAttempts.delete(key)
  clearTimeout(active.expiryTimer)
  const errorCode = configurationChanged
    ? 'OTA_CHANNEL_CREDENTIALS_CHANGED'
    : 'OTA_FLIGGY_VERIFICATION_EXPIRED'
  let updateError = null
  try {
    updateOtaPlatformLoginState(hotelId, platformCode, {
      lastLoginStatus: 'FAILED',
      lastLoginErrorCode: errorCode,
    })
  } catch (error) {
    updateError = error
  }
  const operation = Promise.resolve()
    .then(() => active.login.close())
    .catch(() => {})
    .then(() => {
      if (updateError) throw updateError
      return errorCode
    })
  otaControlledLoginCleanupLocks.set(key, operation)
  try {
    return await operation
  } finally {
    if (otaControlledLoginCleanupLocks.get(key) === operation) {
      otaControlledLoginCleanupLocks.delete(key)
    }
  }
}

const invalidateChangedOtaControlledLogin = async (
  hotelId,
  platformCode,
) => {
  const key = otaControlledLoginKey(hotelId, platformCode)
  const revision = otaControlledLoginRevisionFor(hotelId, platformCode)
  const running = otaControlledLoginLocks.get(key)
  let invalidated = false
  if (running && running.configurationRevision !== revision) {
    invalidated = true
    running.abortController.abort()
  }
  const active = activeOtaControlledLoginAttempts.get(key)
  let closeOperation = null
  if (active && active.configurationRevision !== revision) {
    invalidated = true
    activeOtaControlledLoginAttempts.delete(key)
    clearTimeout(active.expiryTimer)
    closeOperation = Promise.resolve()
      .then(() => active.login.close())
      .catch(() => {})
    otaControlledLoginCleanupLocks.set(key, closeOperation)
  }
  let updateError = null
  if (invalidated) {
    try {
      updateOtaPlatformLoginState(hotelId, platformCode, {
        lastLoginStatus: 'FAILED',
        lastLoginErrorCode: 'OTA_CHANNEL_CREDENTIALS_CHANGED',
      })
    } catch (error) {
      updateError = error
    }
  }
  if (closeOperation) {
    try {
      await closeOperation
    } finally {
      if (otaControlledLoginCleanupLocks.get(key) === closeOperation) {
        otaControlledLoginCleanupLocks.delete(key)
      }
    }
  }
  if (updateError) throw updateError
}

const storeOtaControlledLoginChallenge = (
  hotelId,
  platformCode,
  attempt,
) => {
  const key = otaControlledLoginKey(hotelId, platformCode)
  const expiresAt =
    Date.now()
    + fliggyControlledLoginPolicy.challengeTtlMinutes * 60_000
  const expiryTimer = setTimeout(() => {
    const active = activeOtaControlledLoginAttempts.get(key)
    if (!active || active.attemptId !== attempt.attemptId) return
    if (otaControlledLoginLocks.has(key)) return
    activeOtaControlledLoginAttempts.delete(key)
    void active.login.close().catch(() => {})
    updateOtaPlatformLoginState(hotelId, platformCode, {
      lastLoginStatus: 'FAILED',
      lastLoginErrorCode: 'OTA_FLIGGY_VERIFICATION_EXPIRED',
    })
  }, Math.max(1, expiresAt - Date.now()))
  expiryTimer.unref()
  activeOtaControlledLoginAttempts.set(key, {
    ...attempt,
    expiresAt,
    expiryTimer,
  })
}

const otaControlledLoginProfilesFor = (hotelId) => {
  const platformCode = 'FLIGGY'
  const sources = otaPlatformSourcesFor(hotelId, platformCode)
  if (sources.length < 1) return []
  const state = latestOtaLoginStateSource(sources)
  const secrets = otaSecretsForHotel(hotelId)
  const credentialSourceCount = sources.filter(
    (source) => Boolean(secrets[source.sourceId]?.credentials),
  ).length
  const cookieSourceCount = sources.filter(
    (source) => Boolean(secrets[source.sourceId]?.cookie),
  ).length
  const rateLimit = fliggyLoginRateLimitState({
    windowStartedAt: state?.loginAttemptWindowStartedAt,
    attemptCount: state?.loginAttemptCount,
  })
  const expiredPersistedRateLimit = Boolean(
    !rateLimit.rateLimited
    && state?.lastLoginStatus === 'RATE_LIMITED',
  )
  const active = activeOtaControlledLoginAttempts.get(
    otaControlledLoginKey(hotelId, platformCode),
  )
  const interruptedPersistedLogin = Boolean(
    ['RUNNING', 'VERIFICATION_REQUIRED'].includes(
      state?.lastLoginStatus,
    )
    && !active
    && !otaControlledLoginLocks.has(
      otaControlledLoginKey(hotelId, platformCode),
    ),
  )
  return [{
    platformCode,
    loginMode: 'CONTROLLED_BROWSER_CREDENTIALS',
    supported: true,
    credentialSourceCount,
    credentialsConfigured: credentialSourceCount > 0,
    sessionSourceCount: cookieSourceCount,
    sessionConfigured: cookieSourceCount > 0,
    autoRenewEnabled: sources.some((source) => source.autoLoginEnabled),
    status: rateLimit.rateLimited
      ? 'RATE_LIMITED'
      : active
        ? 'VERIFICATION_REQUIRED'
        : expiredPersistedRateLimit
          ? 'FAILED'
          : interruptedPersistedLogin
            ? 'FAILED'
            : state?.lastLoginStatus ?? 'NEVER',
    lastAttemptAt: state?.lastLoginAttemptAt ?? null,
    lastAuthenticatedAt: state?.lastLoginAt ?? null,
    lastErrorCode: rateLimit.rateLimited
      ? 'OTA_FLIGGY_LOGIN_RATE_LIMITED'
      : expiredPersistedRateLimit
        ? null
        : interruptedPersistedLogin
          ? 'OTA_FLIGGY_LOGIN_INTERRUPTED'
          : state?.lastLoginErrorCode ?? null,
    nextAttemptAt: rateLimit.nextAttemptAt,
    attemptCount: rateLimit.attemptCount,
    maxAttempts: rateLimit.maxAttempts,
    challengeActive: Boolean(active),
    challengeAttemptId: active?.attemptId ?? null,
    challengeType: active?.login?.challengeType ?? null,
    captchaImageDataUrl: active?.login?.captcha
      ? `data:image/png;base64,${active.login.captcha.toString('base64')}`
      : null,
    challengeExpiresAt: active?.expiresAt
      ? new Date(active.expiresAt).toISOString()
      : null,
    repairUrl: fliggyControlledLoginPolicy.portalUrl,
  }]
}

const otaCredentialsForPlatform = (hotelId, platformCode) => {
  const sources = otaPlatformSourcesFor(hotelId, platformCode)
  const configured = sources
    .filter((source) =>
      Boolean(otaSecretsForHotel(hotelId)[source.sourceId]?.credentials))
    .map((source) => otaSecretValuesFor(hotelId, source.sourceId).credentials)
  if (configured.length < 1) {
    throw new Error('OTA_CHANNEL_CREDENTIALS_MISSING')
  }
  const selected = configured[0]
  if (configured.some((credentials) =>
    credentials.account !== selected.account
    || credentials.password !== selected.password)) {
    throw new Error('OTA_CHANNEL_CREDENTIALS_CONFLICT')
  }
  return selected
}

const beginOtaControlledLoginAttempt = (
  hotelId,
  platformCode,
  now = new Date(),
) => {
  const sources = otaPlatformSourcesFor(hotelId, platformCode)
  if (sources.length < 1) throw new Error('OTA_CHANNEL_NOT_CONFIGURED')
  const state = latestOtaLoginStateSource(sources)
  const currentWindowStartedAt = new Date(
    state?.loginAttemptWindowStartedAt ?? 0,
  )
  const windowExpired = !Number.isFinite(currentWindowStartedAt.getTime())
    || now.getTime() - currentWindowStartedAt.getTime()
      >= fliggyControlledLoginPolicy.attemptWindowMinutes * 60_000
  const windowStartedAt = windowExpired ? now : currentWindowStartedAt
  const attemptCount = windowExpired ? 0 : state?.loginAttemptCount ?? 0
  if (attemptCount >= fliggyControlledLoginPolicy.maxAttemptsPerWindow) {
    updateOtaPlatformLoginState(hotelId, platformCode, {
      lastLoginStatus: 'RATE_LIMITED',
      lastLoginErrorCode: 'OTA_FLIGGY_LOGIN_RATE_LIMITED',
    })
    throw new Error('OTA_FLIGGY_LOGIN_RATE_LIMITED')
  }
  updateOtaPlatformLoginState(hotelId, platformCode, {
    lastLoginStatus: 'RUNNING',
    lastLoginAttemptAt: now.toISOString(),
    lastLoginErrorCode: null,
    loginAttemptWindowStartedAt: windowStartedAt.toISOString(),
    loginAttemptCount: attemptCount + 1,
  })
}

const applyFliggyAuthenticatedSession = (
  hotelId,
  login,
  configurationRevision,
  now = new Date(),
) => {
  assertOtaControlledLoginRevision(
    hotelId,
    'FLIGGY',
    configurationRevision,
  )
  const sources = otaPlatformSourcesFor(hotelId, 'FLIGGY')
  const needsMtop = sources.some((source) => {
    const endpointUrl = source.dataEndpointUrl
      || builtInFliggyEndpointUrl(source)
    try {
      return new URL(endpointUrl).hostname.toLowerCase()
        === 'h5api.m.fliggy.com'
    } catch {
      return false
    }
  })
  if (needsMtop && !fliggyMtopTokenAvailable(login.sessionState)) {
    throw new Error('OTA_FLIGGY_MTOP_SESSION_UNAVAILABLE')
  }
  const currentSecrets = otaSecretsForHotel(hotelId)
  const nextSecrets = { ...currentSecrets }
  for (const source of sources) {
    const endpointUrl = source.dataEndpointUrl
      || builtInFliggyEndpointUrl(source)
    if (!endpointUrl) continue
    const host = new URL(endpointUrl).hostname.toLowerCase()
    const cookie = fliggyCookieHeaderForHost(login.sessionState, host)
    if (!cookie) throw new Error('OTA_FLIGGY_SESSION_INCOMPLETE')
    const records = { ...(nextSecrets[source.sourceId] ?? {}) }
    records.cookie = encryptCookie(
      cookie,
      cookieSecretKey,
      otaSecretScope(hotelId, source.sourceId, 'cookie'),
    )
    nextSecrets[source.sourceId] = records
  }
  otaSourceSecretsByHotel.set(hotelId, nextSecrets)
  persistOtaSecrets()
  updateOtaPlatformLoginState(hotelId, 'FLIGGY', {
    autoLoginEnabled: true,
    lastLoginStatus: 'AUTHENTICATED',
    lastLoginAt: now.toISOString(),
    lastLoginErrorCode: null,
  })
}

const otaControlledLoginPublicResult = (
  hotelId,
  login,
  { attemptId = null } = {},
) => ({
  profile: otaControlledLoginProfilesFor(hotelId)[0] ?? null,
  status: login.status,
  reasonCode: login.reasonCode ?? null,
  attemptId,
  challengeType: login.challengeType ?? null,
  captchaImageDataUrl: login.captcha
    ? `data:image/png;base64,${login.captcha.toString('base64')}`
    : null,
})

const finalizeOtaControlledLogin = async (
  hotelId,
  platformCode,
  login,
  configurationRevision,
) => {
  assertOtaControlledLoginRevision(
    hotelId,
    platformCode,
    configurationRevision,
  )
  if (login.status === 'AUTHENTICATED') {
    try {
      applyFliggyAuthenticatedSession(
        hotelId,
        login,
        configurationRevision,
      )
      return otaControlledLoginPublicResult(hotelId, login)
    } finally {
      await login.close().catch(() => {})
    }
  }
  if (login.status === 'VERIFICATION_REQUIRED' && login.submit) {
    const attemptId = randomUUID()
    updateOtaPlatformLoginState(hotelId, platformCode, {
      lastLoginStatus: 'VERIFICATION_REQUIRED',
      lastLoginErrorCode: login.reasonCode,
    })
    storeOtaControlledLoginChallenge(hotelId, platformCode, {
      attemptId,
      hotelId,
      platformCode,
      login,
      answerCount: 0,
      configurationRevision,
    })
    return otaControlledLoginPublicResult(
      hotelId,
      login,
      { attemptId },
    )
  }
  updateOtaPlatformLoginState(hotelId, platformCode, {
    lastLoginStatus: login.status === 'EXTERNAL_VERIFICATION_REQUIRED'
      ? 'EXTERNAL_VERIFICATION_REQUIRED'
      : 'FAILED',
    lastLoginErrorCode: login.reasonCode ?? 'OTA_FLIGGY_LOGIN_FAILED',
  })
  await login.close().catch(() => {})
  return otaControlledLoginPublicResult(hotelId, login)
}

const startOtaControlledLoginFor = async (
  hotelId,
  platformCode,
  { allowInteractiveChallenge = true } = {},
) => {
  if (shuttingDown) {
    throw new Error('OTA_CONTROLLED_LOGIN_SERVICE_SHUTTING_DOWN')
  }
  if (platformCode !== 'FLIGGY') {
    throw new Error('OTA_CONTROLLED_LOGIN_UNSUPPORTED')
  }
  await cleanExpiredOtaControlledLogin(hotelId, platformCode)
  if (shuttingDown) {
    throw new Error('OTA_CONTROLLED_LOGIN_SERVICE_SHUTTING_DOWN')
  }
  const key = otaControlledLoginKey(hotelId, platformCode)
  if (activeOtaControlledLoginAttempts.has(key)) {
    throw new Error('OTA_CONTROLLED_LOGIN_ALREADY_RUNNING')
  }
  const running = otaControlledLoginLocks.get(key)
  if (running) return running.promise
  const credentials = otaCredentialsForPlatform(hotelId, platformCode)
  const configurationRevision = otaControlledLoginRevisionFor(
    hotelId,
    platformCode,
  )
  beginOtaControlledLoginAttempt(hotelId, platformCode)
  const abortController = new AbortController()
  const operation = Promise.resolve().then(async () => {
    let login
    try {
      login = await withFliggyControlledLoginTimeout(
        (timeoutSignal) => startFliggyControlledLogin({
          credentials,
          signal: otaControlledLoginOperationSignal(
            timeoutSignal,
            abortController,
          ),
        }),
      )
      assertOtaControlledLoginRevision(
        hotelId,
        platformCode,
        configurationRevision,
      )
      if (!allowInteractiveChallenge && login.status !== 'AUTHENTICATED') {
        updateOtaPlatformLoginState(hotelId, platformCode, {
          lastLoginStatus: login.status === 'EXTERNAL_VERIFICATION_REQUIRED'
            || login.status === 'VERIFICATION_REQUIRED'
            ? 'VERIFICATION_REQUIRED'
            : 'FAILED',
          lastLoginErrorCode:
            login.reasonCode ?? 'OTA_FLIGGY_LOGIN_FAILED',
        })
        await login.close().catch(() => {})
        return otaControlledLoginPublicResult(hotelId, login)
      }
      return await finalizeOtaControlledLogin(
        hotelId,
        platformCode,
        login,
        configurationRevision,
      )
    } catch (error) {
      await login?.close?.().catch(() => {})
      const errorCode = otaControlledLoginFailureCode(
        error,
        hotelId,
        platformCode,
        configurationRevision,
      )
      updateOtaPlatformLoginState(hotelId, platformCode, {
        lastLoginStatus: errorCode === 'OTA_FLIGGY_LOGIN_RATE_LIMITED'
          ? 'RATE_LIMITED'
          : 'FAILED',
        lastLoginErrorCode: errorCode,
      })
      throw new Error(errorCode)
    }
  })
  const handle = {
    promise: operation,
    abortController,
    configurationRevision,
  }
  otaControlledLoginLocks.set(key, handle)
  try {
    return await operation
  } finally {
    if (otaControlledLoginLocks.get(key) === handle) {
      otaControlledLoginLocks.delete(key)
    }
  }
}

const submitOtaControlledLoginAnswer = async (
  hotelId,
  platformCode,
  attemptId,
  answer,
) => {
  if (shuttingDown) {
    throw new Error('OTA_CONTROLLED_LOGIN_SERVICE_SHUTTING_DOWN')
  }
  const staleReason = await cleanExpiredOtaControlledLogin(
    hotelId,
    platformCode,
  )
  if (shuttingDown) {
    throw new Error('OTA_CONTROLLED_LOGIN_SERVICE_SHUTTING_DOWN')
  }
  if (staleReason) throw new Error(staleReason)
  const key = otaControlledLoginKey(hotelId, platformCode)
  if (otaControlledLoginLocks.has(key)) {
    throw new Error('OTA_CONTROLLED_LOGIN_ALREADY_RUNNING')
  }
  const active = activeOtaControlledLoginAttempts.get(key)
  if (!active || active.attemptId !== attemptId) {
    throw new Error('OTA_FLIGGY_VERIFICATION_ATTEMPT_INVALID')
  }
  const { configurationRevision } = active
  const abortController = new AbortController()
  const operation = Promise.resolve().then(async () => {
    let login
    try {
      assertOtaControlledLoginRevision(
        hotelId,
        platformCode,
        configurationRevision,
      )
      if (
        active.answerCount
        >= fliggyControlledLoginPolicy.maxVerificationAnswers
      ) {
        throw new Error('OTA_FLIGGY_VERIFICATION_LIMIT_REACHED')
      }
      clearTimeout(active.expiryTimer)
      active.answerCount += 1
      login = await withFliggyControlledLoginTimeout(
        (timeoutSignal) => active.login.submit(answer, {
          signal: otaControlledLoginOperationSignal(
            timeoutSignal,
            abortController,
          ),
        }),
      )
      assertOtaControlledLoginRevision(
        hotelId,
        platformCode,
        configurationRevision,
      )
      if (activeOtaControlledLoginAttempts.get(key) === active) {
        activeOtaControlledLoginAttempts.delete(key)
      }
      if (login.status === 'VERIFICATION_REQUIRED' && login.submit) {
        updateOtaPlatformLoginState(hotelId, platformCode, {
          lastLoginStatus: 'VERIFICATION_REQUIRED',
          lastLoginErrorCode: login.reasonCode,
        })
        storeOtaControlledLoginChallenge(hotelId, platformCode, {
          attemptId,
          hotelId,
          platformCode,
          login,
          answerCount: active.answerCount,
          configurationRevision,
        })
        return otaControlledLoginPublicResult(
          hotelId,
          login,
          { attemptId },
        )
      }
      return await finalizeOtaControlledLogin(
        hotelId,
        platformCode,
        login,
        configurationRevision,
      )
    } catch (error) {
      if (activeOtaControlledLoginAttempts.get(key) === active) {
        activeOtaControlledLoginAttempts.delete(key)
      }
      clearTimeout(active.expiryTimer)
      await login?.close?.().catch(() => {})
      await active.login.close().catch(() => {})
      const errorCode = otaControlledLoginFailureCode(
        error,
        hotelId,
        platformCode,
        configurationRevision,
      )
      updateOtaPlatformLoginState(hotelId, platformCode, {
        lastLoginStatus: 'FAILED',
        lastLoginErrorCode: errorCode,
      })
      throw new Error(errorCode)
    }
  })
  const handle = {
    promise: operation,
    abortController,
    configurationRevision,
  }
  otaControlledLoginLocks.set(key, handle)
  try {
    return await operation
  } finally {
    if (otaControlledLoginLocks.get(key) === handle) {
      otaControlledLoginLocks.delete(key)
    }
  }
}

const safeOtaRefreshErrorCode = (error) => {
  const code = typeof error?.message === 'string' ? error.message : ''
  return /^(?:OTA_|MEITUAN_DATA_)[A-Z0-9_]{1,100}$/u.test(code) ? code : 'OTA_REFRESH_FAILED'
}

const hasEnabledMeituanReviewSource = (hotelId) =>
  (otaSourcesByHotel.get(hotelId) ?? []).some((source) => {
    if (!source.enabled || source.platformCode !== 'MEITUAN') return false
    try {
      const endpoint = new URL(source.dataEndpointUrl)
      return endpoint.hostname.toLowerCase() === 'me.meituan.com'
        && endpoint.pathname
          === '/api/gw/v1/base/comments/queryGeneralCommentInfo'
    } catch {
      return false
    }
  })

const refreshOtaSourceFor = async (hotelId, sourceId) => {
  const lockKey = `${hotelId}:${sourceId}`
  const running = otaSourceRefreshLocks.get(lockKey)
  if (running) return running
  const operation = (async () => {
    const sources = otaSourcesByHotel.get(hotelId) ?? []
    const sourceIndex = sources.findIndex(
      (candidate) => candidate.sourceId === sourceId,
    )
    if (sourceIndex < 0) throw new Error('OTA_SOURCE_NOT_FOUND')
    const source = sources[sourceIndex]
    try {
      let observedRoomTypes = []
      const collectSource = async (candidateSource) => {
        observedRoomTypes = []
        if (isMeituanLoginReviewSource(candidateSource)) {
          const hotel = selectedHotel(hotelId)
          if (!cloudAvailablePlatformsForHotel(hotel).includes('MEITUAN')) throw new Error('OTA_CLOUD_SCOPE_INVALID')
          return collectMeituanLoginReview({ hotel,
            businessDate: (liveSnapshotStore[hotelId] ?? []).at(-1)?.businessDate
              ?? new Date(Date.now() + 8 * 60 * 60_000).toISOString().slice(0, 10) })
        }
        return collectOtaSource({
          source: candidateSource,
          cookie: otaSecretValuesFor(hotelId, sourceId).cookie,
          businessDate: (liveSnapshotStore[hotelId] ?? []).at(-1)
            ?.businessDate,
          validStayedOrderCountThroughPreviousBusinessDate: null,
          onRoomTypeCatalog: (roomTypes) => {
            observedRoomTypes = mergeRoomTypeCatalogs(roomTypes)
          },
          roomTypeCatalogScope: `${hotelId}:${sourceId}`,
          roomTypeCatalogHmacKey: cookieSecretKey,
        })
      }
      const collect = async () => {
        try {
          return await collectSource(source)
        } catch (error) {
          const fallbackSource = fliggyBuiltInFallbackSource({
            source,
            errorCode: safeOtaRefreshErrorCode(error),
          })
          if (!fallbackSource) throw error
          return collectSource(fallbackSource)
        }
      }
      let summary
      try {
        summary = await collect()
      } catch (firstError) {
        const firstErrorCode = safeOtaRefreshErrorCode(firstError)
        const sessionInvalid = source.platformCode === 'FLIGGY'
          && source.autoLoginEnabled
          && [
            'OTA_FLIGGY_SESSION_INVALID',
            'OTA_SESSION_INVALID',
          ].includes(firstErrorCode)
        if (!sessionInvalid) throw firstError
        const renewed = await startOtaControlledLoginFor(
          hotelId,
          'FLIGGY',
          { allowInteractiveChallenge: false },
        )
        if (renewed.status !== 'AUTHENTICATED') {
          throw new Error(
            renewed.reasonCode ?? 'OTA_FLIGGY_VERIFICATION_REQUIRED',
          )
        }
        summary = await collect()
      }
      const activeSources = otaSourcesByHotel.get(hotelId) ?? []
      const activeSourceIndex = activeSources.findIndex(
        (candidate) => candidate.sourceId === sourceId,
      )
      const activeSource = activeSources[activeSourceIndex]
      if (
        !activeSource
        || activeSource.rowVersion !== source.rowVersion
        || activeSource.platformCode !== source.platformCode
      ) {
        throw new Error('OTA_SOURCE_CHANGED_DURING_REFRESH')
      }
      const updated = {
        ...activeSource,
        lastRefreshStatus: 'COMPLETE',
        lastRefreshAt: summary.observedAt,
        lastErrorCode: null,
        lastSummary: summary,
      }
      updateOtaRoomTypeCatalog({
        hotelId,
        source: updated,
        roomTypes: observedRoomTypes,
        observedAt: summary.observedAt,
      })
      const nextSources = [...activeSources]
      nextSources[activeSourceIndex] = updated
      const pairedSources = pairOtaReviewAndOrderSources(nextSources)
      analyticsRetention?.recordOtaSource({
        tenantId: selectedHotel(hotelId).tenantId,
        hotelId,
        source: updated,
      })
      otaSourcesByHotel.set(hotelId, pairedSources)
      persistOtaSources()
      return decorateOtaSources(hotelId, [
        pairedSources.find((candidate) => candidate.sourceId === sourceId)
          ?? updated,
      ])[0]
    } catch (error) {
      const errorCode = safeOtaRefreshErrorCode(error)
      const activeSources = otaSourcesByHotel.get(hotelId) ?? []
      const activeSourceIndex = activeSources.findIndex(
        (candidate) => candidate.sourceId === sourceId,
      )
      const activeSource = activeSources[activeSourceIndex]
      const sourceUnchanged = Boolean(
        activeSource
        && activeSource.rowVersion === source.rowVersion
        && activeSource.platformCode === source.platformCode,
      )
      if (!sourceUnchanged) {
        process.stderr.write(
          `${JSON.stringify({
            event: 'OTA_SOURCE_REFRESH_DISCARDED',
            hotelId,
            sourceId,
            errorCode,
          })}\n`,
        )
        throw new Error('OTA_SOURCE_CHANGED_DURING_REFRESH')
      }
      const updated = {
        ...activeSource,
        lastRefreshStatus: 'FAILED',
        lastRefreshAt: new Date().toISOString(),
        lastErrorCode: errorCode,
        lastSummary: null,
      }
      const nextSources = [...activeSources]
      nextSources[activeSourceIndex] = updated
      const pairedSources = pairOtaReviewAndOrderSources(nextSources)
      analyticsRetention?.recordOtaSource({
        tenantId: selectedHotel(hotelId).tenantId,
        hotelId,
        source: updated,
      })
      otaSourcesByHotel.set(hotelId, pairedSources)
      persistOtaSources()
      process.stderr.write(
        `${JSON.stringify({
          event: 'OTA_SOURCE_REFRESH_FAILED',
          hotelId,
          sourceId,
          errorCode,
        })}\n`,
      )
      throw new Error(errorCode)
    }
  })()
  otaSourceRefreshLocks.set(lockKey, operation)
  try {
    return await operation
  } finally {
    otaSourceRefreshLocks.delete(lockKey)
  }
}

const refreshOtaPlatformSourcesFor = async (hotelId, platformCode) => {
  const sourceIds = (otaSourcesByHotel.get(hotelId) ?? [])
    .filter((source) => source.enabled && source.platformCode === platformCode)
    .filter((source) => Boolean(
      source.dataEndpointUrl || builtInFliggyEndpointUrl(source) || isMeituanLoginReviewSource(source),
    ))
    .map((source) => source.sourceId)
  const results = []
  for (const sourceId of sourceIds) {
    try {
      results.push(await refreshOtaSourceFor(hotelId, sourceId))
    } catch {
      const current = (otaSourcesByHotel.get(hotelId) ?? [])
        .find((source) => source.sourceId === sourceId)
      if (current) results.push(decorateOtaSources(hotelId, [current])[0])
    }
  }
  return results
}

const refreshEnabledOtaSourcesFor = async (
  hotelId,
  { dueOnly = false, now = new Date() } = {},
) => {
  const validStayedOrderCountThroughPreviousBusinessDate =
    (liveSnapshotStore[hotelId] ?? []).at(-1)
      ?.validStayedOrderSummary?.validStayedOrderCount ?? null
  const enabled = (otaSourcesByHotel.get(hotelId) ?? [])
    .filter((source) =>
      source.enabled
      && typeof source.dataEndpointUrl === 'string'
      && Boolean(
        source.dataEndpointUrl.trim()
        || builtInFliggyEndpointUrl(source) || isMeituanLoginReviewSource(source),
      )
      && (!dueOnly || otaSourcePollingDue(source, now, {
        validStayedOrderCountThroughPreviousBusinessDate,
      })))
  const results = []
  for (const source of enabled) {
    try {
      results.push(await refreshOtaSourceFor(hotelId, source.sourceId))
    } catch {
      const current = (otaSourcesByHotel.get(hotelId) ?? [])
        .find((candidate) => candidate.sourceId === source.sourceId)
      if (current) {
        results.push(decorateOtaSources(hotelId, [current])[0])
      }
    }
  }
  return results
}

const analyticsRawArchiverFor = (hotel) => analyticsRetention
  ? ({ sourceId, sourceSystem, observedAt, payload }) =>
      analyticsRetention.archiveRawResponse({
        tenantId: hotel.tenantId,
        hotelId: hotel.hotelId,
        sourceId,
        sourceSystem,
        observedAt,
        payload,
      })
  : null

const recordAnalyticsSnapshot = (snapshot) => {
  if (!analyticsRetention) return []
  return analyticsRetention.recordSnapshot({
    snapshot,
    previousSnapshots: liveSnapshotStore[snapshot.hotelId] ?? [],
  })
}

const analyticsImportHealth = () => {
  if (!analyticsRetention) return { status: 'DISABLED' }
  const statusPath = join(analyticsRetention.rootPath, 'import-status.json')
  if (!existsSync(statusPath)) return { status: 'IMPORT_PENDING' }
  try {
    const persisted = JSON.parse(readFileSync(statusPath, 'utf8'))
    const importedAt = new Date(persisted.lastImportedAt)
    if (!Number.isFinite(importedAt.getTime())) throw new Error('INVALID_DATE')
    const stale = Date.now() - importedAt.getTime() > 15 * 60_000
    return {
      status: stale ? 'IMPORT_STALE' : 'READY',
      lastImportedAt: importedAt.toISOString(),
      hourlyFactCount: Number(persisted.hourlyFactCount) || 0,
      dailyFactCount: Number(persisted.dailyFactCount) || 0,
      rollupCount: Number(persisted.rollupCount) || 0,
      ingestErrorCount: Number(persisted.ingestErrorCount) || 0,
    }
  } catch {
    return { status: 'IMPORT_STATUS_INVALID' }
  }
}

const collectLuopanLiveFor = async (
  hotelId,
  config,
  { otaRefreshDueOnly = false, publishSnapshot = true } = {},
) => {
  const hotel = selectedHotel(hotelId)
  try {
    const result = await collectLuopanControlledBrowser({
      hotel,
      profileRef: config.profileRef,
      expectedHotelFingerprint: config.expectedHotelFingerprint,
      previousSnapshots: liveSnapshotStore[hotelId] ?? [],
      secretKey: cookieSecretKey,
      sessionState: luopanSessionStatesByHotel.get(hotelId) ?? null,
      target: null,
      hotSellingRoomTypeCodes:
        hotSellingRoomTypesFor(hotelId).roomTypeCodes,
      collectValidStayedOrders: hasEnabledMeituanReviewSource(hotelId),
      // The optional event reports are restricted to the two participating
      // LuoPan properties. Still require the verified single-hotel profile.
      collectOrderEvents: hotel.tenantId === '10000000-0000-4000-8000-000000000001'
        && hotel.collectionEnabled === true && (
          (hotel.hotelCode === '002' && hotelId === '20000000-0000-4000-8000-000000000002')
          || (hotel.hotelCode === '010' && hotelId === 'aba13cd5-9129-4aa7-8f24-d294f8f2d896')
        ),
      onSourceResponse: analyticsRawArchiverFor(hotel),
    })
    if (!publishSnapshot) {
      return {
        ...result,
        otaRefreshes: [],
      }
    }
    recordAnalyticsSnapshot(result.snapshot)
    appendAndPersistSnapshot(
      liveSnapshotStore,
      liveSnapshotPath,
      result.snapshot,
    )
    const updatedAt = new Date().toISOString()
    luopanBrowserConfigsByHotel.set(hotelId, {
      ...config,
      lastBusinessDate: result.snapshot.businessDate,
      lastCollectionStatus: result.snapshot.completeness,
      lastCollectionAt: result.snapshot.observedAt,
      lastErrorCode: null,
      rowVersion: config.rowVersion + 1,
    })
    persistLuopanBrowserConfigs()
    businessDayControlsByHotel.set(hotelId, {
      businessDate: result.snapshot.businessDate,
      mode: 'PMS_CONFIRMED',
      source: 'LUOPAN_CLOUD',
      businessDateStartedAt: null,
      updatedAt,
    })
    persistBusinessDayControls()
    const otaRefreshes = await refreshEnabledOtaSourcesFor(
      hotelId,
      { dueOnly: otaRefreshDueOnly },
    )
    return {
      ...result,
      otaRefreshes,
    }
  } catch (error) {
    const errorCode =
      typeof error?.message === 'string'
      && error.message.startsWith('LUOPAN_')
        ? error.message
        : 'LUOPAN_COLLECTION_FAILED'
    if (publishSnapshot) {
      luopanBrowserConfigsByHotel.set(hotelId, {
        ...config,
        lastCollectionStatus: 'FAILED',
        lastCollectionAt: new Date().toISOString(),
        lastErrorCode: errorCode,
        rowVersion: config.rowVersion + 1,
      })
      persistLuopanBrowserConfigs()
      if (
        errorCode === 'LUOPAN_REAUTH_REQUIRED'
        && !isNightlyRepairDeferred()
      ) {
        void startLuopanRepairChallenge(
          hotelId,
          'SCHEDULED_COLLECTION_FAILURE',
        )
      }
    }
    throw new Error(errorCode)
  }
}

const collectGoldenSwanLiveFor = async (hotelId, { publishSnapshot, otaRefreshDueOnly, goldenSwanRepairOnly = false }) => {
  const hotel = selectedHotel(hotelId)
  const sources = reportSourcesByHotel.get(hotelId) ?? []
  const store = goldenSwanStoreFor(sources)
  const signature = goldenSwanConfigSignature(hotel)
  const credentials = pmsLoginSecretFor(hotelId)
  const ticket = goldenSwanTicketFor(hotel, sources, store)
  const requireLogin = async () => {
    const currentHotel = selectedHotel(hotelId)
    if (goldenSwanConfigSignature(currentHotel) !== signature) throw new Error('REPORT_SOURCE_CHANGED_DURING_VALIDATION')
    const currentSources = reportSourcesByHotel.get(hotelId) ?? []
    if (goldenSwanTicketFor(currentHotel, currentSources, goldenSwanStoreFor(currentSources)) !== ticket) {
      throw new Error('GOLDEN_SWAN_SESSION_CHANGED_DURING_COLLECTION')
    }
    if (publishSnapshot) goldenSwanReauthSignatures.set(hotelId, signature)
    if (credentials?.authMode === 'PASSWORD') {
      if (publishSnapshot && !goldenSwanRepairOnly) void notifyGoldenSwanMobileRepair(hotel).catch(() => {})
      throw new Error('GOLDEN_SWAN_HUMAN_AUTHORIZATION_REQUIRED')
    }
    throw new Error('GOLDEN_SWAN_SESSION_REAUTH_REQUIRED')
  }
  if (!ticket) return requireLogin()
  let result
  try {
    result = await collectGoldenSwanReports({ hotel, sources, ticket, store,
      previousSnapshots: liveSnapshotStore[hotelId] ?? [],
      collectOrderSummary: ({ businessDate, now }) => collectGoldenSwanOrders({
        hotel, store, ticket, businessDate, now, secretKey: pseudonymSecretKey,
      }),
    })
  } catch (error) {
    if (['GOLDEN_SWAN_SESSION_REAUTH_REQUIRED', 'GOLDEN_SWAN_SESSION_EXPIRED',
      'GOLDEN_SWAN_ORDER_SESSION_EXPIRED'].includes(error.message)) return requireLogin()
    throw error
  }
  if (goldenSwanConfigSignature(selectedHotel(hotelId)) !== signature) {
    throw new Error('REPORT_SOURCE_CHANGED_DURING_VALIDATION')
  }
  if (publishSnapshot) goldenSwanReauthSignatures.delete(hotelId)
  if (publishSnapshot) {
    result.snapshot.pmsReportSourceProof = pmsReportSourceProof(sources, result.snapshot)
    appendAndPersistSnapshot(liveSnapshotStore, liveSnapshotPath, result.snapshot)
    recordAnalyticsSnapshot(result.snapshot)
    if (result.snapshot.businessDateBasis === 'PMS_CONFIRMED') {
      businessDayControlsByHotel.set(hotelId, { businessDate: result.snapshot.businessDate,
        mode: 'PMS_CONFIRMED', source: 'GOLDEN_SWAN_NATIVE_API', businessDateStartedAt: null,
        updatedAt: new Date().toISOString() })
      persistBusinessDayControls()
    }
    if (!goldenSwanRepairOnly && result.snapshot.completeness === 'COMPLETE' && !hotel.collectionEnabled) {
      hotel.collectionEnabled = true
      hotel.rowVersion += 1
      try { persistSimulationHotels() } catch (error) {
        hotel.collectionEnabled = false
        hotel.rowVersion -= 1
        throw error
      }
    }
  }
  const otaRefreshes = publishSnapshot && !goldenSwanRepairOnly
    ? await refreshEnabledOtaSourcesFor(hotelId, { dueOnly: otaRefreshDueOnly }) : []
  return { ...result, otaRefreshes }
}

const collectZhuzheCloudLiveFor = async (hotelId, { publishSnapshot, otaRefreshDueOnly }) => {
  const hotel = selectedHotel(hotelId), credentials = pmsLoginSecretFor(hotelId)
  if (credentials?.authMode !== 'COOKIE' || !credentials.cookie) throw new Error('ZHUZHE_CLOUD_SESSION_REQUIRED')
  const version = hotel.rowVersion, record = pmsLoginSecretsByHotel.get(hotelId)
  const previousSources = reportSourcesByHotel.get(hotelId)
  const sources = previousSources?.length ? previousSources : defaultZhuzheCloudSources()
  const signature = pmsSourcesSignature(hotelId)
  const assertUnchanged = () => {
    if (selectedHotel(hotelId) !== hotel || hotel.rowVersion !== version
      || !isZhuzheCloudHotel(hotel) || pmsSourcesSignature(hotelId) !== signature
      || pmsLoginSecretsByHotel.get(hotelId) !== record || pmsSystemChangeBlockedHotelIds.has(hotelId)) {
      throw new Error('REPORT_SOURCE_CHANGED_DURING_VALIDATION')
    }
  }
  const nativeHotelId = credentials.zhuzheCloudNativeHotelId
  if (!nativeHotelId) throw new Error('ZHUZHE_CLOUD_STORE_BINDING_REQUIRED')
  const result = await collectZhuzheCloudSnapshot({ hotel, sources, cookie: credentials.cookie,
    expectedNativeHotelId: nativeHotelId, secretKey: pseudonymSecretKey,
    previousSnapshots: liveSnapshotStore[hotelId] ?? [] })
  assertUnchanged()
  if (publishSnapshot) {

    {
      reportSourcesByHotel.set(hotelId, sources)
      try { persistReportSources() } catch {
        if (previousSources) reportSourcesByHotel.set(hotelId, previousSources)
        else reportSourcesByHotel.delete(hotelId)
        throw new Error('REPORT_SOURCE_PERSIST_FAILED')
      }
    }
    result.snapshot.pmsReportSourceProof = pmsReportSourceProof(sources, result.snapshot)
    appendAndPersistSnapshot(liveSnapshotStore, liveSnapshotPath, result.snapshot)
    recordAnalyticsSnapshot(result.snapshot)
    businessDayControlsByHotel.set(hotelId, { businessDate: result.snapshot.businessDate,
      mode: 'PMS_CONFIRMED', source: 'ZHUZHE_CLOUD_NATIVE_CONTEXT', businessDateStartedAt: null,
      updatedAt: new Date().toISOString() })
    persistBusinessDayControls()
    if (!hotel.collectionEnabled && result.snapshot.completeness === 'COMPLETE') {
      hotel.collectionEnabled = true
      hotel.rowVersion += 1
      try { persistSimulationHotels() } catch {
        hotel.collectionEnabled = false
        hotel.rowVersion -= 1
        throw new Error('PMS_SYSTEM_CHANGE_PERSIST_FAILED')
      }
    }
  }
  const otaRefreshes = publishSnapshot
    ? await refreshEnabledOtaSourcesFor(hotelId, { dueOnly: otaRefreshDueOnly }) : []
  return { ...result, otaRefreshes }
}

const collectLiveFor = async (
  hotelId,
  { otaRefreshDueOnly = false, publishSnapshot = true, forecastRepairOnly = false, forecastConfirmation = null, goldenSwanRepairOnly = false,
    goldenSwanRepairScope = null } = {},
) => {
  if (forecastConfirmation) {
    if (liveCollectionLocks.has(hotelId) || liveCollectionLocks.has(`${hotelId}:ISOLATED_NON_PUBLISHING`)
      || pmsCookieValidationLocks.has(hotelId) || activeBieyanghongRepairsByHotel.has(hotelId)
      || pmsSystemChangeBlockedHotelIds.has(hotelId)) throw new Error('PMS_FORECAST_SETUP_BUSY')
    const binding = bieyanghongStoreBindingFor(hotelId)
    if (binding.hotelRowVersion !== forecastConfirmation.expectedRowVersion
      || binding.forecastSetup?.sourcesSignature !== forecastConfirmation.expectedSourcesSignature) {
      throw new Error('PMS_FORECAST_SETUP_VERSION_CONFLICT')
    }
    if (!binding.forecastSetup?.canVerify) throw new Error('PMS_FORECAST_SETUP_NOT_ELIGIBLE')
  }
  if (activeLuopanRepairsByHotel.has(hotelId)) {
    throw new Error('LUOPAN_REAUTH_IN_PROGRESS')
  }
  if (activeBieyanghongRepairsByHotel.has(hotelId)) {
    throw new Error('BIEYANGHONG_REAUTH_IN_PROGRESS')
  }
  if (activeYilianRepairsByHotel.has(hotelId)) {
    throw new Error('YILIAN_REAUTH_IN_PROGRESS')
  }
  const collectionLockKey = publishSnapshot
    ? hotelId
    : `${hotelId}:ISOLATED_NON_PUBLISHING`
  if (goldenSwanRepairOnly) {
    while (liveCollectionLocks.has(collectionLockKey)) {
      await liveCollectionLocks.get(collectionLockKey).catch(() => {})
    }
    if (goldenSwanRepairScope?.hotelId !== hotelId) throw new Error('GOLDEN_SWAN_LOGIN_CONFIG_CHANGED')
    goldenSwanMobileHotel(goldenSwanRepairScope)
  }
  const running = liveCollectionLocks.get(collectionLockKey)
  if (running) {
    const result = await running
    // A regular collection must never reuse a verification run for delivery or OTA refresh.
    if (!result?.snapshot?.forecastVerificationOnly || forecastRepairOnly) return result
    return collectLiveFor(hotelId, { otaRefreshDueOnly, publishSnapshot })
  }

  const operation = (async () => {
    const hotel = selectedHotel(hotelId)
    if (isGoldenSwanHotel(hotel)) {
      return collectGoldenSwanLiveFor(hotelId, { publishSnapshot, otaRefreshDueOnly, goldenSwanRepairOnly })
    }
    if (isZhuzheCloudHotel(hotel)) return collectZhuzheCloudLiveFor(hotelId, { publishSnapshot, otaRefreshDueOnly })
    if (hotel.pmsSystemCode === 'OTHER') {
      throw new Error('PMS_ADAPTER_NOT_READY')
    }
    if (trustedDeviceLegacyCollectionBlocked(hotel)) {
      throw new Error('TRUSTED_DEVICE_COLLECTION_REQUIRED')
    }
    const luopanConfig = luopanBrowserConfigRecordFor(hotelId)
    if (hotel.pmsSystemCode === 'LUOPAN_CLOUD' && luopanConfig.enabled) {
      return collectLuopanLiveFor(
        hotelId,
        luopanConfig,
        { otaRefreshDueOnly, publishSnapshot },
      )
    }
    if (hotel.pmsSystemCode === 'YILIAN_CLOUD') {
      if (!reportSourcesByHotel.has(hotelId)) {
        ensureReportSourcesForEveryHotel()
      }
      const sources = reportSourcesByHotel.get(hotelId) ?? []
      const encryptedSecrets = secretsForHotel(hotelId)
      const accessTokensBySourceId = {}
      for (const source of sources) {
        const record = encryptedSecrets[source.sourceId]
        if (!record) continue
        accessTokensBySourceId[source.sourceId] = decryptCookie(
          record,
          cookieSecretKey,
          cookieScope(hotelId, source.sourceId),
        )
      }
      const businessDayControl = businessDayControlFor(hotelId)
      const result = await collectYilianCloudReports({
        hotel,
        sources,
        accessTokensBySourceId,
        previousSnapshots: liveSnapshotStore[hotelId] ?? [],
        secretKey: pseudonymSecretKey,
        target: null,
        hotSellingRoomTypeCodes:
          hotSellingRoomTypesFor(hotelId).roomTypeCodes,
        configuredReportDate: businessDayControl.businessDate,
        onSourceResponse: analyticsRawArchiverFor(hotel),
      })
      result.snapshot.pmsReportSourceProof = pmsReportSourceProof(sources, result.snapshot)
      if (
        publishSnapshot
        && (
          businessDayControl.businessDate !== result.snapshot.businessDate
          || businessDayControl.mode !== 'PMS_CONFIRMED'
        )
      ) {
        businessDayControlsByHotel.set(hotelId, {
          businessDate: result.snapshot.businessDate,
          mode: 'PMS_CONFIRMED',
          source: 'YILIAN_RATE_CALENDAR',
          businessDateStartedAt: null,
          updatedAt: new Date().toISOString(),
        })
        persistBusinessDayControls()
      }
      if (publishSnapshot) {
        recordAnalyticsSnapshot(result.snapshot)
        appendAndPersistSnapshot(
          liveSnapshotStore,
          liveSnapshotPath,
          result.snapshot,
        )
      }
      const otaRefreshes = publishSnapshot
        ? await refreshEnabledOtaSourcesFor(
            hotelId,
            { dueOnly: otaRefreshDueOnly },
          )
        : []
      return { ...result, otaRefreshes }
    }
    const businessDayControl = businessDayControlFor(hotelId)
    if (!reportSourcesByHotel.has(hotelId)) {
      ensureReportSourcesForEveryHotel()
    }
    let sources = reportSourcesByHotel.get(hotelId)
    const encryptedSecrets = secretsForHotel(hotelId)
    const rawSecretsBeforeForecast = cookieSecretsByHotel.get(hotelId)
    const hotelVersionBeforeForecast = hotel.rowVersion
    const cookiesBySourceId = {}
    for (const source of sources) {
      const record = encryptedSecrets[source.sourceId]
      if (!record) continue
      cookiesBySourceId[source.sourceId] = decryptCookie(
        record,
        cookieSecretKey,
        cookieScope(hotelId, source.sourceId),
      )
    }
    const enabledSources = sources.filter((source) => source.enabled)
    if (enabledSources.length === 0) {
      throw new Error('REPORT_SOURCE_ENABLED_REQUIRED')
    }
    if (
      !enabledSources.some((source) =>
        typeof cookiesBySourceId[source.sourceId] === 'string')
    ) {
      throw new Error('REPORT_SOURCE_COOKIE_REQUIRED')
    }
    let forecastSetup = null
    const confirmed = Boolean(forecastConfirmation)
    let assertUnchanged
    if (publishSnapshot && bieyanghongForecastSetupCandidate(hotel, sources, { confirmed })) {
      assertUnchanged = () => {
        if (reportSourcesByHotel.get(hotelId) !== sources || selectedHotel(hotelId) !== hotel
          || hotel.rowVersion !== hotelVersionBeforeForecast || pmsSystemChangeBlockedHotelIds.has(hotelId)) {
          throw new Error('REPORT_SOURCE_CHANGED_DURING_VALIDATION')
        }
        if (cookieSecretsByHotel.get(hotelId) !== rawSecretsBeforeForecast || pmsCookieValidationLocks.has(hotelId)
          || activeBieyanghongRepairsByHotel.has(hotelId)) throw new Error('PMS_COOKIE_CHANGED_DURING_VALIDATION')
      }
      assertUnchanged()
      const binding = bieyanghongStoreBindingFor(hotelId)
      // Never fall through to the three-source read with mixed store authorizations.
      if (binding.status === 'CONFLICT') throw new Error('BIEYANGHONG_STORE_SCOPE_INVALID')
      try {
        if (binding.status !== 'BOUND' || sources.some(source => typeof cookiesBySourceId[source.sourceId] !== 'string')) {
          throw new Error('PMS_FORECAST_SETUP_BINDING_NOT_READY')
        }
        const prepared = await prepareBieyanghongForecastSources({ hotel, sources, cookiesBySourceId, confirmed,
          expectedHotelId: binding.expectedPmsHotelId, reportDate: businessDayControl.businessDate,
          secretKey: trustedDevicePseudonymKeyFor(hotel), legacySecretKey: cookieSecretKey })
        assertUnchanged()
        const previousSources = sources
        reportSourcesByHotel.set(hotelId, prepared.sources)
        try { persistReportSources() } catch {
          reportSourcesByHotel.set(hotelId, previousSources)
          throw new Error('PMS_FORECAST_SETUP_PERSIST_FAILED')
        }
        sources = prepared.sources
        forecastSetup = { status: 'CONFIGURED', roomTypeCount: prepared.roomTypeCount,
          physicalRoomCount: prepared.physicalRoomCount, verifiedFutureDays: prepared.verifiedFutureDays }
      } catch (error) {
        assertUnchanged()
        forecastSetup = { status: 'NOT_READY', reasonCode: safeBieyanghongForecastSetupError(error) }
      }
      process.stdout.write(`${JSON.stringify({ event: 'PMS_ROOM_FORECAST_AUTOCONFIG', hotelId, ...forecastSetup })}\n`)
    }
    // The repair tick must never create a snapshot in the normal broadcast
    // acquisition slot, including when discovery/shadow requests crossed it.
    if (forecastRepairOnly && !bieyanghongForecastRepairTickAllowed(Date.now())) {
      throw new Error('PMS_FORECAST_SETUP_REPAIR_WINDOW_CLOSED')
    }
    const result = await collectLiveReports({
      hotel,
      includeRoomCalendar: operationsCalendarFor(hotel),
      sources,
      cookiesBySourceId,
      previousSnapshots: liveSnapshotStore[hotelId] ?? [],
      secretKey: hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
        ? trustedDevicePseudonymKeyFor(hotel)
        : cookieSecretKey,
      legacySecretKey: hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
        ? cookieSecretKey
        : null,
      target: null,
      hotSellingRoomTypeCodes:
        hotSellingRoomTypesFor(hotelId).roomTypeCodes,
      reportDate: businessDayControl.businessDate,
      onSourceResponse: analyticsRawArchiverFor(hotel),
    })
    assertUnchanged?.()
    result.snapshot.pmsReportSourceProof = pmsReportSourceProof(sources, result.snapshot)
    if (forecastSetup) {
      result.run.forecastSetup = forecastSetup
      result.snapshot.forecastSetup = forecastSetup
    }
    if (hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG') {
      if (confirmed || forecastRepairOnly) result.snapshot.forecastVerificationOnly = true
      result.snapshot.forecastSourcesSignature = bieyanghongForecastSignature(hotel, sources)
      if (publishSnapshot) {
        migrateTrustedPseudonymAliases(hotel, result.snapshot)
      } else {
        stripTrustedPseudonymAliases(result.snapshot)
      }
      result.monitor = withBieyanghongReportCounts(monitorFromSnapshot(
        result.snapshot,
        hotel,
        null,
        hotSellingRoomTypesFor(hotelId).roomTypeCodes,
      ), hotel, sources, result.snapshot)
    }
    if (trustedDeviceLegacyCollectionBlocked(hotel)) {
      throw new Error('TRUSTED_DEVICE_COLLECTION_REQUIRED')
    }
    if (
      publishSnapshot
      && (
        businessDayControl.businessDate !== result.snapshot.businessDate
        || businessDayControl.mode !== 'PMS_CONFIRMED'
        || businessDayControl.businessDateStartedAt
          !== result.snapshot.businessDateStartedAt
      )
    ) {
      const previousBusinessDate = businessDayControl.businessDate
      businessDayControlsByHotel.set(hotelId, {
        businessDate: result.snapshot.businessDate,
        mode: 'PMS_CONFIRMED',
        source: 'PMS_NIGHT_AUDIT_API',
        businessDateStartedAt: result.snapshot.businessDateStartedAt,
        updatedAt: new Date().toISOString(),
      })
      persistBusinessDayControls()
      process.stdout.write(
        `${JSON.stringify({
          event: 'PMS_BUSINESS_DAY_CONFIRMED',
          hotelId,
          previousBusinessDate,
          businessDate: result.snapshot.businessDate,
        })}\n`,
      )
    }
    if (publishSnapshot) {
      recordAnalyticsSnapshot(result.snapshot)
      appendAndPersistSnapshot(
        liveSnapshotStore,
        liveSnapshotPath,
        result.snapshot,
      )
    }
    const otaRefreshes = publishSnapshot && !confirmed && !forecastRepairOnly
      ? await refreshEnabledOtaSourcesFor(
          hotelId,
          { dueOnly: otaRefreshDueOnly },
        )
      : []
    return {
      ...result,
      otaRefreshes,
    }
  })().catch((error) => {
    const hotel = selectedHotel(hotelId)
    if (
      publishSnapshot
      && (
        !forecastConfirmation && !forecastRepairOnly
        && error?.message === 'PMS_SESSION_REAUTH_REQUIRED'
        && hotel.hotelCode === BIEYANGHONG_REPAIR_PILOT_HOTEL_CODE
        && hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
        && !bieyanghongServerCookieModeEnabled
        && !isNightlyRepairDeferred()
      )
    ) {
      void startBieyanghongRepairChallenge(
        hotelId,
        'SCHEDULED_COLLECTION_FAILURE',
      ).catch(() => {})
    }
    if (
      publishSnapshot
      && (
        error?.message === 'YILIAN_SESSION_REAUTH_REQUIRED'
        && hotel.pmsSystemCode === 'YILIAN_CLOUD'
      )
    ) {
      const previousStatus = yilianRepairStatusRecordFor(hotelId)
      if (yilianRepairRetryAllowed(previousStatus)) {
        updateYilianRepairStatus(hotelId, {
          state: 'FAILED',
          lastErrorCode: 'YILIAN_SESSION_REAUTH_REQUIRED',
        })
        if (yilianAssistedRepairEnabled && !isNightlyRepairDeferred()) {
          void startYilianCloudRecovery(
            hotelId,
            'SCHEDULED_COLLECTION_FAILURE',
          ).catch(() => {})
        }
      }
    }
    throw error
  })
  liveCollectionLocks.set(collectionLockKey, operation)
  try {
    const result = await operation
    const hotel = selectedHotel(hotelId)
    if (publishSnapshot && !goldenSwanRepairOnly && hotel.pmsChangedAt && !hotel.collectionEnabled
      && result?.run?.status === 'SUCCEEDED'
      && result.run.sourceCount > 0
      && result.run.successfulSourceCount === result.run.sourceCount
      && result?.snapshot?.completeness === 'COMPLETE') {
      activateChangedPmsFromCompleteSnapshot(hotelId, result.snapshot)
    }
    return result
  } finally {
    liveCollectionLocks.delete(collectionLockKey)
  }
}

const scheduledCollectionTick = async () => {
  if (!automaticHourlyCollectionEnabled || scheduledCollectionRunning) return
  const slot = pmsCollectionSlotFor()
  if (!slot) return
  scheduledCollectionRunning = true
  try {
    for (const hotel of hotels.filter((item) => item.collectionEnabled)) {
      if (trustedDeviceCutoverReady(hotel)) {
        continue
      }
      const luopanConfig = luopanBrowserConfigRecordFor(hotel.hotelId)
      if (
        Object.keys(secretsForHotel(hotel.hotelId)).length === 0
        && !luopanConfig.enabled
        && !(isZhuzheCloudHotel(hotel) && pmsLoginSecretFor(hotel.hotelId)?.cookie)
      ) {
        continue
      }
      if (
        lastScheduledCollectionSlotByHotel.get(hotel.hotelId) === slot.slotKey
      ) {
        continue
      }
      const latest = (liveSnapshotStore[hotel.hotelId] ?? []).findLast(snapshot => !snapshot.forecastVerificationOnly)
      if (latest?.observedAt?.startsWith(slot.slotKey)) {
        lastScheduledCollectionSlotByHotel.set(hotel.hotelId, slot.slotKey)
        continue
      }
      lastScheduledCollectionSlotByHotel.set(hotel.hotelId, slot.slotKey)
      try {
        const result = await collectLiveFor(
          hotel.hotelId,
          { otaRefreshDueOnly: true },
        )
        if (result.snapshot.forecastVerificationOnly) {
          lastScheduledCollectionSlotByHotel.delete(hotel.hotelId)
          continue
        }
        try {
          await deliverFutureDemandRisks(hotel.hotelId, result.snapshot)
        } catch (error) {
          process.stderr.write(
            `${JSON.stringify({
              event: 'FUTURE_DEMAND_P1_EVALUATION_FAILED',
              hotelId: hotel.hotelId,
              collectionRunId: result.snapshot.collectionRunId,
              reasonCode:
                error?.message ?? 'FUTURE_DEMAND_P1_EVALUATION_FAILED',
            })}\n`,
          )
        }
        process.stdout.write(
          `${JSON.stringify({
            event: 'SCHEDULED_COLLECTION_COMPLETED',
            hotelId: hotel.hotelId,
            collectionSlot: slot.slotKey,
          })}\n`,
        )
      } catch {
        process.stderr.write(
          `${JSON.stringify({
            event: 'SCHEDULED_COLLECTION_FAILED',
            hotelId: hotel.hotelId,
            collectionSlot: slot.slotKey,
          })}\n`,
        )
      }
    }
  } finally {
    scheduledCollectionRunning = false
  }
}

const ctripScopeFor = hotel => cloudScopesForSelectedHotel(hotel).find(scope => scope.platformCode === 'CTRIP')
const scheduledCircleTick = createCircleSchedule({
  targets: () => hotels.filter(hotel => !pmsSystemChangeBlockedHotelIds.has(hotel.hotelId))
    .map(hotel => ({ hotel, scope: ctripScopeFor(hotel) })),
  request: cloudBrowserRequest,
  paused: () => !automaticHourlyCollectionEnabled || existsSync(deploymentSchedulerPausePath),
  report: event => process.stdout.write(JSON.stringify(event) + '\n'),
})

const scheduledOtaSourceTick = async () => {
  if (!automaticHourlyCollectionEnabled) return
  const now = new Date()
  if (!otaSourceSchedulerReady(schedulerStartedAt, now)) return
  for (const hotel of hotels) {
    const validStayedOrderCountThroughPreviousBusinessDate =
      (liveSnapshotStore[hotel.hotelId] ?? []).at(-1)
        ?.validStayedOrderSummary?.validStayedOrderCount ?? null
    const dueSources = (otaSourcesByHotel.get(hotel.hotelId) ?? [])
      .filter((source) => otaSourcePollingDue(source, now, {
        validStayedOrderCountThroughPreviousBusinessDate,
      }))
    if (dueSources.length === 0) continue
    const results = await refreshEnabledOtaSourcesFor(
      hotel.hotelId,
      { dueOnly: true, now },
    )
    process.stdout.write(
      `${JSON.stringify({
        event: 'SCHEDULED_OTA_SOURCE_POLL_COMPLETED',
        hotelId: hotel.hotelId,
        dueSourceCount: dueSources.length,
        completedSourceCount: results.filter(
          (source) => source.lastRefreshStatus === 'COMPLETE',
        ).length,
      })}\n`,
    )
  }
}

const scheduledAnalyticsRetentionTick = () => {
  if (!analyticsRetention) return
  const now = Date.now()
  if (now - lastAnalyticsRawSweepAt < 24 * 60 * 60_000) return
  const removed = analyticsRetention.sweepRawEvidence({ now: new Date(now) })
  lastAnalyticsRawSweepAt = now
  if (removed.length > 0) {
    process.stdout.write(`${JSON.stringify({
      event: 'ANALYTICS_RAW_RETENTION_COMPLETED',
      removedFileCount: removed.length,
      retentionDays: analyticsRetention.rawRetentionDays,
    })}\n`)
  }
}

const hasFutureInventory = snapshot => {
  const businessDateMs = Date.parse(`${snapshot?.businessDate}T00:00:00Z`)
  return Array.isArray(snapshot?.futureDaily) && snapshot.futureDaily.some(row => {
    const stayDate = row?.stayDate
    if (typeof stayDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(stayDate)) return false
    const stayDateMs = Date.parse(`${stayDate}T00:00:00Z`)
    const dayOffset = (stayDateMs - businessDateMs) / 86_400_000
    return Number.isInteger(dayOffset) && dayOffset >= 1 && dayOffset <= 14
      && new Date(stayDateMs).toISOString().slice(0, 10) === stayDate
      && Number.isFinite(row.roomCount) && row.roomCount > 0
      && Number.isFinite(row.soldRooms) && row.soldRooms >= 0
      && Number.isFinite(row.availableRooms)
  })
}

const deliverWeComSnapshot = async ({
  hotelId,
  snapshot,
  messageKey,
  messagePrefix,
  payloadFactory = null,
  deliveryType = 'TODAY_REVENUE',
  allowDisabled = false,
  retrySourceDeliveryId = null,
  retryOperationKey = null,
  beforeNetwork = null,
}) => {
  if (snapshot?.forecastVerificationOnly) throw new Error('PMS_SYSTEM_SNAPSHOT_OBSOLETE')
  assertCurrentPmsSnapshot(hotelId, snapshot)
  if (isZhuzheCloudHotel(selectedHotel(hotelId)) && (snapshot?.completeness !== 'COMPLETE'
    || snapshot.businessDateBasis !== 'PMS_CONFIRMED' || snapshot.nativeContractVersion !== 1)) throw new Error('ZHUZHE_CLOUD_BRIEF_NOT_READY')
  if (isGoldenSwanHotel(selectedHotel(hotelId))
    && (snapshot?.vendorKey !== 'OTHER:金天鹅' || snapshot.completeness !== 'COMPLETE'
      || snapshot.businessDateBasis !== 'PMS_CONFIRMED')) {
    throw new Error('GOLDEN_SWAN_BRIEF_NOT_READY')
  }
  if ((selectedHotel(hotelId).pmsChangedAt || selectedHotel(hotelId).pmsSystemCode === 'MEITUAN_BIEYANGHONG')
    && ['FUTURE_14D', 'FUTURE_14D_TEST'].includes(deliveryType)
    && !(isZhuzhe016ShadowScope(selectedHotel(hotelId))
      && payloadFactory === createZhuzhe016FutureWeComPayloads)) {
    if (!hasFutureInventory(snapshot)) throw new Error('PMS_FUTURE_DATA_NOT_READY')
  }
  assertWeComDeliveryLedgerReady()
  const existing = weComDeliveriesByKey.get(messageKey)
  if (existing) return existing
  const running = weComDeliveryLocks.get(messageKey)
  if (running) return running

  let durableDeliveryClaim = null
  const operation = (async () => {
    const config = weComConfigFor(hotelId)
    const encryptedSecret = weComSecretsByHotel.get(hotelId)
    if (
      (!config.enabled && !allowDisabled)
      || !encryptedSecret
      || !config.endpointSha256
    ) {
      throw new Error('WECOM_DELIVERY_NOT_CONFIGURED')
    }
    const webhook = decryptCookie(
      encryptedSecret,
      cookieSecretKey,
      weComSecretScope(hotelId),
    )
    const hotel = selectedHotel(hotelId)
    const payloads =
      typeof payloadFactory === 'function'
        ? await payloadFactory({ hotel, snapshot, messagePrefix })
        : createReportMonitorWeComPayloads(
            monitorFromSnapshot(
              snapshot,
              hotel,
              null,
              hotSellingRoomTypesFor(hotelId).roomTypeCodes,
            ),
            {
              messagePrefix,
              snapshot,
              briefId: snapshot.collectionRunId,
              orderDataRedacted:
                hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG',
            },
          )
    const messageSha256 = sha256(JSON.stringify(payloads))
    // Payload generation may await an AI response. Recheck after that await
    // so a previously queued old-PMS snapshot cannot be sent after cutover.
    assertCurrentPmsSnapshot(hotelId, snapshot)
    const partMessageSha256s = payloads.map((payload) =>
      sha256(JSON.stringify(payload)))
    const attemptedAt = new Date().toISOString()
    const delivery = {
      deliveryId: randomUUID(),
      messageKey,
      deliveryType,
      hotelId,
      businessDate: snapshot.businessDate,
      cutoffAt: snapshot.observedAt,
      attemptedAt,
      completedAt: null,
      deliveryStatus: 'SENDING',
      reasonCode: 'WECOM_BUNDLE_SENDING',
      endpointSha256: config.endpointSha256,
      messageSha256,
      httpStatus: null,
      weComCode: null,
      networkAttempted: false,
      automaticRetryAttempted: false,
      retrySourceDeliveryId,
      retryOperationKey,
      partCount: payloads.length,
      deliveredPartCount: 0,
      parts: [],
      bodyPreview:
        payloads.map((payload) => payload.text.content).join('\n\n——\n\n'),
    }
    durableDeliveryClaim = await acquireWeComMessageClaim({
      hotelId,
      messageKey,
      deliveryType,
      messageSha256,
    })
    weComDeliveriesByKey.set(messageKey, delivery)
    persistWeComDeliveries()
    await durableDeliveryClaim.markLedgerPersisted(delivery.deliveryId)
    if (typeof beforeNetwork === 'function') await beforeNetwork(delivery)
    for (let index = 0; index < payloads.length; index += 1) {
      selectedHotel(hotelId)
      let result
      try {
        result = await sendWeComGroupRobotMessage({
          rawWebhook: webhook,
          payload: payloads[index],
          deliveryType,
          expectedEndpointSha256: config.endpointSha256,
          fetchImpl: globalThis.fetch,
          networkAuthorized: true,
        })
      } catch (error) {
        result = {
          deliveryStatus: 'REJECTED',
          reasonCode:
            typeof error?.reasonCode === 'string'
              ? error.reasonCode
              : 'WECOM_SEND_FAILED_CLOSED',
          endpointSha256: config.endpointSha256,
          httpStatus: null,
          weComCode: null,
          networkAttempted: false,
        }
      }
      delivery.parts.push({
        partNo: index + 1,
        messageSha256: partMessageSha256s[index],
        deliveryStatus: result.deliveryStatus,
        reasonCode: result.reasonCode,
        httpStatus: result.httpStatus,
        weComCode: result.weComCode,
        networkAttempted: result.networkAttempted,
      })
      if (result.deliveryStatus === 'DELIVERED') {
        delivery.deliveredPartCount += 1
      }
      delivery.httpStatus = result.httpStatus
      delivery.weComCode = result.weComCode
      delivery.networkAttempted =
        delivery.networkAttempted || result.networkAttempted === true
      delivery.reasonCode = result.reasonCode
      persistWeComDeliveries()
      if (result.deliveryStatus !== 'DELIVERED') break
    }
    const deliverySummary = summarizeWeComBundleDelivery({
      parts: delivery.parts,
      expectedPartCount: payloads.length,
    })
    delivery.deliveryStatus = deliverySummary.deliveryStatus
    delivery.reasonCode = deliverySummary.reasonCode
    delivery.completedAt = new Date().toISOString()
    persistWeComDeliveries()
    await durableDeliveryClaim.complete({
      deliveryStatus: delivery.deliveryStatus,
      reasonCode: delivery.reasonCode,
    })
    process.stdout.write(
      `${JSON.stringify({
        event: 'WECOM_DELIVERY_COMPLETED',
        hotelId,
        messageKey,
        deliveryStatus: delivery.deliveryStatus,
        reasonCode: delivery.reasonCode,
      })}\n`,
    )
    return delivery
  })()
  weComDeliveryLocks.set(messageKey, Object.assign(operation, { hotelId }))
  try {
    return await operation
  } finally {
    weComDeliveryLocks.delete(messageKey)
    try { await durableDeliveryClaim?.close() } catch {}
  }
}

const deliverWeComAuditNotice = async ({
  hotelId,
  messageKey,
  deliveryType,
  content,
  bodyPreview,
}) => {
  selectedHotel(hotelId)
  assertWeComDeliveryLedgerReady()
  const existing = weComDeliveriesByKey.get(messageKey)
  if (existing) return existing
  const running = weComDeliveryLocks.get(messageKey)
  if (running) return running
  let durableDeliveryClaim = null
  const operation = (async () => {
    const config = weComConfigFor(hotelId)
    const encryptedSecret = weComSecretsByHotel.get(hotelId)
    const deliveryEnabled = GROUP_REPAIR_LINK_DELIVERY_TYPES.has(deliveryType)
      ? config.groupRepairLinkEnabled
      : GROUP_REPAIR_WORKFLOW_DELIVERY_TYPES.has(deliveryType)
        ? config.enabled || config.groupRepairLinkEnabled
        : config.enabled
    if (
      !deliveryEnabled
      || !encryptedSecret
      || !config.endpointSha256
    ) {
      throw new Error('WECOM_DELIVERY_NOT_CONFIGURED')
    }
    const webhook = decryptCookie(
      encryptedSecret,
      cookieSecretKey,
      weComSecretScope(hotelId),
    )
    const attemptedAt = new Date().toISOString()
    const messageSha256 = sha256(content)
    const delivery = {
      deliveryId: randomUUID(),
      messageKey,
      deliveryType,
      hotelId,
      businessDate: null,
      cutoffAt: attemptedAt,
      attemptedAt,
      completedAt: null,
      deliveryStatus: 'SENDING',
      reasonCode: 'WECOM_AUDIT_NOTICE_SENDING',
      endpointSha256: config.endpointSha256,
      messageSha256,
      httpStatus: null,
      weComCode: null,
      networkAttempted: false,
      automaticRetryAttempted: false,
      partCount: 1,
      deliveredPartCount: 0,
      parts: [],
      bodyPreview,
      deliveryChannel: 'WECOM_GROUP_WEBHOOK',
    }
    durableDeliveryClaim = await acquireWeComMessageClaim({
      hotelId,
      messageKey,
      deliveryType,
      messageSha256,
    })
    weComDeliveriesByKey.set(messageKey, delivery)
    persistWeComDeliveries()
    await durableDeliveryClaim.markLedgerPersisted(delivery.deliveryId)
    let result
    try {
      selectedHotel(hotelId)
      result = await sendWeComGroupRobotMessage({
        rawWebhook: webhook,
        payload: {
          msgtype: 'text',
          text: {
            content,
            mentioned_list: [],
          },
        },
        deliveryType,
        expectedEndpointSha256: config.endpointSha256,
        fetchImpl: globalThis.fetch,
        networkAuthorized: true,
      })
    } catch (error) {
      result = {
        deliveryStatus: 'REJECTED',
        reasonCode:
          typeof error?.reasonCode === 'string'
            ? error.reasonCode
            : 'WECOM_SEND_FAILED_CLOSED',
        endpointSha256: config.endpointSha256,
        httpStatus: null,
        weComCode: null,
        networkAttempted: false,
      }
    }
    delivery.parts.push({
      partNo: 1,
      messageSha256: sha256(content),
      deliveryStatus: result.deliveryStatus,
      reasonCode: result.reasonCode,
      httpStatus: result.httpStatus,
      weComCode: result.weComCode,
      networkAttempted: result.networkAttempted,
    })
    delivery.deliveredPartCount =
      result.deliveryStatus === 'DELIVERED' ? 1 : 0
    delivery.deliveryStatus = result.deliveryStatus
    delivery.reasonCode = result.reasonCode
    delivery.httpStatus = result.httpStatus
    delivery.weComCode = result.weComCode
    delivery.networkAttempted = result.networkAttempted
    delivery.completedAt = new Date().toISOString()
    persistWeComDeliveries()
    await durableDeliveryClaim.complete({
      deliveryStatus: delivery.deliveryStatus,
      reasonCode: delivery.reasonCode,
    })
    process.stdout.write(
      `${JSON.stringify({
        event: 'WECOM_AUDIT_NOTICE_COMPLETED',
        hotelId,
        deliveryType,
        deliveryStatus: delivery.deliveryStatus,
        reasonCode: delivery.reasonCode,
      })}\n`,
    )
    return delivery
  })()
  weComDeliveryLocks.set(messageKey, Object.assign(operation, { hotelId }))
  try {
    return await operation
  } finally {
    weComDeliveryLocks.delete(messageKey)
    try { await durableDeliveryClaim?.close() } catch {}
  }
}

const deliverWeComRepairBotDirectMessage = async ({
  hotelId,
  messageKey,
  deliveryType,
  content,
  captcha = null,
  templateCard = null,
  templateIncidentId = null,
  recipientSha256s = null,
  requireActionAuthorization = false,
  businessDate = null,
  cutoffAt = null,
}) => {
  selectedHotel(hotelId)
  assertWeComDeliveryLedgerReady()
  const existing = weComDeliveriesByKey.get(messageKey)
  if (existing) return existing
  const running = weComDeliveryLocks.get(messageKey)
  if (running) return running
  let durableDeliveryClaim = null
  const operation = (async () => {
    if (!weComRepairBotReady()) {
      throw new Error('WECOM_REPAIR_BOT_NOT_CONNECTED')
    }
    const requestedRecipientSha256s = recipientSha256s == null
      ? null
      : [...new Set(recipientSha256s)]
    if (
      requestedRecipientSha256s
      && (
        requestedRecipientSha256s.length === 0
        || requestedRecipientSha256s.some((value) =>
          typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value))
      )
    ) throw new Error('WECOM_REPAIR_BOT_RECIPIENT_SCOPE_INVALID')
    const allowedUserIds = weComRepairBotRecipientsForHotel(
      weComRepairBotCredentials ?? {},
      hotelId,
    ).filter((userId) =>
      (
        !requestedRecipientSha256s
        || requestedRecipientSha256s.includes(
          fingerprintWeComRepairBotValue(userId),
        )
      )
      && (
        requireActionAuthorization !== true
        || weComRepairBotActionAuthorizedForHotel(userId, hotelId)
      ))
    if (allowedUserIds.length === 0) {
      throw new Error('WECOM_REPAIR_BOT_PAIRING_REQUIRED')
    }
    const attemptedAt = new Date().toISOString()
    const resolvedBusinessDate =
      /^\d{4}-\d{2}-\d{2}$/u.test(String(businessDate ?? ''))
        ? businessDate
        : null
    const resolvedCutoffAt =
      typeof cutoffAt === 'string'
      && !Number.isNaN(new Date(cutoffAt).getTime())
        ? cutoffAt
        : attemptedAt
    const messageSha256 = sha256(
      templateCard
        ? `${content}\n${JSON.stringify(templateCard)}`
        : content,
    )
    if (
      templateCard
      && (
        !Array.isArray(templateCard.button_list)
        || templateCard.button_list.length !== 1
        || !/^YILIAN_REPAIR_\d{3}$/u.test(
          String(templateCard.button_list[0]?.key ?? ''),
        )
        || typeof templateIncidentId !== 'string'
        || !templateIncidentId.startsWith('pms-repair-')
      )
    ) throw new Error('WECOM_REPAIR_BOT_TEMPLATE_CARD_INVALID')
    const cardDeliveries = templateCard
      ? allowedUserIds.map((userId, partIndex) => {
        const actionAuthorized =
          weComRepairBotActionAuthorizedForHotel(userId, hotelId)
        if (!actionAuthorized) return null
        const taskId = `sfg_${sha256(
          `${messageKey}|${attemptedAt}|${partIndex}|${randomUUID()}`,
        ).slice(0, 48)}`
        const issuedAt = attemptedAt
        return {
          taskId,
          card: { ...templateCard, task_id: taskId },
          action: {
            version: 1,
            eventKey: String(templateCard.button_list?.[0]?.key ?? ''),
            taskIdSha256: sha256(taskId),
            recipientSha256: fingerprintWeComRepairBotValue(userId),
            incidentId:
              typeof templateIncidentId === 'string'
                ? templateIncidentId
                : null,
            status: 'ISSUING',
            issuedAt,
            expiresAt: new Date(
              Date.parse(issuedAt) + YILIAN_WECOM_CARD_TTL_MS,
            ).toISOString(),
            consumedAt: null,
            callbackMessageSha256: null,
            operationState: null,
            operationIdSha256: null,
          },
        }
      })
      : []
    const delivery = {
      deliveryId: randomUUID(),
      messageKey,
      deliveryType,
      hotelId,
      businessDate: resolvedBusinessDate,
      cutoffAt: resolvedCutoffAt,
      attemptedAt,
      completedAt: null,
      deliveryStatus: 'SENDING',
      reasonCode: 'WECOM_REPAIR_BOT_MESSAGE_SENDING',
      endpointSha256: weComRepairBotConfig.botIdSha256,
      messageSha256,
      httpStatus: null,
      weComCode: null,
      automaticRetryAttempted: false,
      partCount: allowedUserIds.length,
      deliveredPartCount: 0,
      parts: allowedUserIds.map((userId, partIndex) => ({
        partIndex,
        deliveryStatus: 'SENDING',
        reasonCode: 'WECOM_REPAIR_BOT_MESSAGE_SENDING',
        httpStatus: null,
        weComCode: null,
        ...(cardDeliveries[partIndex]
          ? { templateCardAction: cardDeliveries[partIndex].action }
          : {}),
      })),
      bodyPreview: '企业微信智能机器人私聊通知（内容已隐藏）',
      deliveryChannel: 'WECOM_LONG_CONNECTION',
    }
    durableDeliveryClaim = await acquireWeComMessageClaim({
      hotelId,
      messageKey,
      deliveryType,
      messageSha256,
    })
    weComDeliveriesByKey.set(messageKey, delivery)
    persistWeComDeliveries()
    await durableDeliveryClaim.markLedgerPersisted(delivery.deliveryId)
    const results = await deliverWeComRepairBotToAllowedUsers({
      credentials: weComRepairBotCredentials,
      allowedUserIds,
      deliver: (userId, partIndex) => {
        selectedHotel(hotelId)
        if (captcha) {
          return weComRepairBotRuntime.sendCaptcha({
            userId,
            captcha,
            content,
          })
        }
        if (templateCard && cardDeliveries[partIndex]) {
          return weComRepairBotRuntime.sendTemplateCard(
            userId,
            cardDeliveries[partIndex].card,
          )
        }
        return weComRepairBotRuntime.sendText(userId, content)
      },
    })
    for (const [partIndex, result] of results.entries()) {
      const part = delivery.parts[partIndex]
      if (result.status === 'fulfilled') {
        const weComCode = Number.isInteger(result.value?.errcode)
          ? result.value.errcode
          : null
        delivery.deliveredPartCount += 1
        Object.assign(part, {
          deliveryStatus: 'DELIVERED',
          reasonCode: 'WECOM_REPAIR_BOT_MESSAGE_DELIVERED',
          httpStatus: null,
          weComCode,
        })
        if (
          part.templateCardAction
          && part.templateCardAction.status === 'ISSUING'
        ) part.templateCardAction.status = 'ACTIVE'
      } else {
        const cardDeliveryUnknown = Boolean(part.templateCardAction)
        Object.assign(part, {
          deliveryStatus: cardDeliveryUnknown ? 'AMBIGUOUS' : 'REJECTED',
          reasonCode: cardDeliveryUnknown
            ? 'WECOM_REPAIR_BOT_MESSAGE_DELIVERY_UNKNOWN'
            : safeLuopanRepairReason(result.reason),
          httpStatus: null,
          weComCode: null,
        })
        if (
          part.templateCardAction
          && part.templateCardAction.status === 'ISSUING'
        ) part.templateCardAction.status = 'DELIVERY_UNKNOWN'
      }
    }
    const hasAmbiguousPart = delivery.parts.some(
      (part) => part.deliveryStatus === 'AMBIGUOUS',
    )
    delivery.deliveryStatus =
      delivery.deliveredPartCount === delivery.partCount
        ? 'DELIVERED'
        : delivery.deliveredPartCount > 0
          ? 'PARTIAL'
          : hasAmbiguousPart
            ? 'AMBIGUOUS'
            : 'REJECTED'
    delivery.reasonCode =
      delivery.deliveryStatus === 'DELIVERED'
        ? 'WECOM_REPAIR_BOT_MESSAGE_DELIVERED'
        : delivery.deliveryStatus === 'PARTIAL'
          ? 'WECOM_REPAIR_BOT_MESSAGE_PARTIAL'
          : delivery.deliveryStatus === 'AMBIGUOUS'
            ? 'WECOM_REPAIR_BOT_MESSAGE_DELIVERY_UNKNOWN'
            : 'WECOM_REPAIR_BOT_MESSAGE_REJECTED'
    delivery.completedAt = new Date().toISOString()
    persistWeComDeliveries()
    await durableDeliveryClaim.complete({
      deliveryStatus: delivery.deliveryStatus,
      reasonCode: delivery.reasonCode,
    })
    process.stdout.write(
      `${JSON.stringify({
        event: 'WECOM_REPAIR_BOT_DELIVERY_COMPLETED',
        hotelId,
        deliveryType,
        deliveryStatus: delivery.deliveryStatus,
        reasonCode: delivery.reasonCode,
      })}\n`,
    )
    return delivery
  })()
  weComDeliveryLocks.set(messageKey, Object.assign(operation, { hotelId }))
  try {
    return await operation
  } finally {
    weComDeliveryLocks.delete(messageKey)
    try { await durableDeliveryClaim?.close() } catch {}
  }
}

const safeLuopanRepairReason = (error) => {
  const candidate = String(error?.message ?? '')
  return /^[A-Z][A-Z0-9_]{2,80}$/u.test(candidate)
    ? candidate
    : 'LUOPAN_REPAIR_FAILED'
}

const finishLuopanRepair = async ({
  hotelId,
  tokenSha256,
  sessionState,
}) => {
  const handle = activeLuopanRepairsByHotel.get(hotelId)
  if (!handle || handle.tokenSha256 !== tokenSha256) {
    throw new Error('LUOPAN_REPAIR_CHALLENGE_NOT_FOUND')
  }
  luopanRepairChallengeStore.markVerifying(tokenSha256)
  await handle.login?.close().catch(() => {})
  activeLuopanRepairsByHotel.delete(hotelId)
  try {
    const config = luopanBrowserConfigRecordFor(hotelId)
    const normalizedSession = sessionState
      ? normalizeLuopanSessionState(sessionState)
      : null
    const validation = await validateLuopanBrowserSession({
      profileRef: config.profileRef,
      expectedHotelFingerprint: config.expectedHotelFingerprint,
      sessionState: normalizedSession,
    })
    if (validation.scopeStatus !== 'SINGLE_HOTEL_CONFIRMED') {
      throw new Error('LUOPAN_STORE_SCOPE_INVALID')
    }
    if (normalizedSession) {
      luopanSessionStatesByHotel.set(hotelId, normalizedSession)
    } else {
      luopanSessionStatesByHotel.delete(hotelId)
    }
    persistLuopanSessionStates()
    luopanBrowserConfigsByHotel.set(hotelId, {
      ...config,
      enabled: true,
      expectedHotelFingerprint: validation.hotelFingerprint,
      scopeStatus: validation.scopeStatus,
      lastValidatedAt: validation.validatedAt,
      lastBusinessDate: validation.businessDate,
      lastErrorCode: null,
      rowVersion: config.rowVersion + 1,
    })
    persistLuopanBrowserConfigs()
    const collection = await collectLiveFor(hotelId)
    const weComConfig = weComConfigFor(hotelId)
    if (weComConfig.enabled && weComConfig.webhookConfigured) {
      const today = await deliverWeComSnapshot({
        hotelId,
        snapshot: collection.snapshot,
        messageKey:
          `${hotelId}:RECOVERY:${collection.snapshot.collectionRunId}:TODAY`,
        messagePrefix: '会话修复后补发简报',
        deliveryType: 'TODAY_REVENUE',
      })
      const future = await deliverWeComSnapshot({
        hotelId,
        snapshot: collection.snapshot,
        messageKey:
          `${hotelId}:RECOVERY:${collection.snapshot.collectionRunId}:FUTURE_14D_V1`,
        messagePrefix: '会话修复后补发远期房态',
        deliveryType: 'FUTURE_14D',
        payloadFactory: ({ hotel: selected, snapshot: current }) =>
          futureBookingPayloads({
            hotel: selected,
            snapshot: current,
            messagePrefix: '会话修复后补发远期房态',
          }),
      })
      if (
        today.deliveryStatus !== 'DELIVERED'
        || future.deliveryStatus !== 'DELIVERED'
      ) {
        throw new Error('LUOPAN_REPAIR_DELIVERY_NOT_CONFIRMED')
      }
    }
    luopanRepairChallengeStore.complete(tokenSha256)
    updateLatestPendingBriefingHealthAudit(hotelId, {
      resolutionStatus: 'RESOLVED',
      resolvedAt: new Date().toISOString(),
      reasonCode: 'LUOPAN_REPAIR_VERIFIED',
    })
    const hotel = selectedHotel(hotelId)
    await deliverWeComAuditNotice({
      hotelId,
      messageKey:
        `${hotelId}:LUOPAN_REPAIR_COMPLETE:${collection.snapshot.collectionRunId}`,
      deliveryType: 'LUOPAN_REPAIR_COMPLETE',
      content: [
        '【罗盘简报自动修复完成】',
        `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
        weComConfig.enabled && weComConfig.webhookConfigured
          ? '结果：重新登录、采集和两类简报补发均已完成。'
          : '结果：重新登录和数据采集已完成；本店播报处于暂停状态，未补发群简报。',
      ].join('\n'),
      bodyPreview:
        `罗盘简报自动修复完成 · ${hotel.hotelCode} · ${hotel.hotelName}`,
    }).catch(() => {})
    if (handle.channel === 'WECOM_LONG_CONNECTION') {
      await deliverWeComRepairBotDirectMessage({
        hotelId,
        messageKey:
          `${hotelId}:LUOPAN_REPAIR_BOT_COMPLETE:${collection.snapshot.collectionRunId}`,
        deliveryType: 'LUOPAN_REPAIR_BOT_COMPLETE',
        content: [
          '### 罗盘简报修复完成',
          `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
          weComConfig.enabled && weComConfig.webhookConfigured
            ? '重新登录、采集及两类简报补发均已完成。'
            : '重新登录和数据采集已完成；本店播报已暂停，未补发群简报。',
        ].join('\n'),
      }).catch(() => {})
    }
  } catch (error) {
    const reasonCode = safeLuopanRepairReason(error)
    luopanRepairChallengeStore.fail(tokenSha256, reasonCode)
    updateLatestPendingBriefingHealthAudit(hotelId, {
      resolutionStatus: 'FAILED',
      reasonCode,
    })
    const hotel = selectedHotel(hotelId)
    await deliverWeComAuditNotice({
      hotelId,
      messageKey:
        `${hotelId}:LUOPAN_REPAIR_FAILED:${tokenSha256.slice(0, 16)}`,
      deliveryType: 'LUOPAN_REPAIR_FAILED',
      content: [
        '【罗盘简报自动修复未完成】',
        `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
        `状态码：${reasonCode}`,
        '系统已停止本次尝试，不会继续提交验证码。',
        `修复后台（需登录）：${storeRepairConsoleUrlFor(hotel)}`,
      ].join('\n'),
      bodyPreview:
        `罗盘简报自动修复未完成 · ${hotel.hotelCode} · ${reasonCode}`,
    }).catch(() => {})
    if (handle.channel === 'WECOM_LONG_CONNECTION') {
      await deliverWeComRepairBotDirectMessage({
        hotelId,
        messageKey:
          `${hotelId}:LUOPAN_REPAIR_BOT_FAILED:${tokenSha256.slice(0, 16)}`,
        deliveryType: 'LUOPAN_REPAIR_BOT_FAILED',
        content: [
          '### 罗盘简报修复未完成',
          `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
          `状态码：${reasonCode}`,
          '系统已停止本次尝试，不会继续提交验证码。',
        ].join('\n'),
      }).catch(() => {})
    }
  }
}

const startLuopanRepairChallenge = async (
  hotelId,
  trigger = 'SCHEDULED_AUDIT',
) => {
  const skip = (reasonCode) => {
    process.stdout.write(`${JSON.stringify({
      event: 'LUOPAN_REPAIR_CHALLENGE_SKIPPED',
      hotelId,
      trigger,
      reasonCode,
    })}\n`)
    return null
  }
  if (!luopanAssistedRepairReady()) {
    return skip(luopanRepairReasonCode() ?? 'LUOPAN_REPAIR_NOT_READY')
  }
  const active = activeLuopanRepairsByHotel.get(hotelId)
  if (active) {
    const activeChallenge = luopanRepairChallengeStore.getInternalByHash(
      active.tokenSha256,
    )
    if (
      activeChallenge
      && !['COMPLETE', 'FAILED', 'EXPIRED'].includes(activeChallenge.status)
    ) return activeChallenge
    await active.login?.close().catch(() => {})
    activeLuopanRepairsByHotel.delete(hotelId)
  }
  const hotel = selectedHotel(hotelId)
  const config = luopanBrowserConfigRecordFor(hotelId)
  const weComConfig = weComConfigFor(hotelId)
  const captchaRecipients = selectWeComRepairBotCaptchaRecipients({
    credentials: weComRepairBotCredentials ?? {},
    hotelId,
    allowGlobalRepairActions:
      weComRepairBotConfig.allowGlobalRepairActions === true,
  })
  const managerRepairReady =
    weComRepairBotReady()
    && captchaRecipients.userIds.length > 0
  const repairChannel = managerRepairReady
    ? 'WECOM_LONG_CONNECTION'
    : luopanWebRepairReady
      ? 'WECOM_SECURE_LINK'
      : null
  const groupRepairLinkReady =
    weComConfig.groupRepairLinkEnabled
    && weComConfig.webhookConfigured
  if (
    !repairChannel
    ||
    hotel.pmsSystemCode !== 'LUOPAN_CLOUD'
    || !luopanRepairProfileReady(config)
    || (!managerRepairReady && !groupRepairLinkReady)
  ) {
    return skip(hotel.pmsSystemCode !== 'LUOPAN_CLOUD'
      ? 'LUOPAN_PMS_SCOPE_INVALID'
      : !luopanRepairProfileReady(config)
        ? 'LUOPAN_REPAIR_PROFILE_REQUIRED'
        : 'LUOPAN_REPAIR_NOTICE_CHANNEL_UNAVAILABLE')
  }
  const created = luopanRepairChallengeStore.create({
    hotelId,
    hotelCode: hotel.hotelCode,
    hotelName: hotel.hotelName,
  })
  latestLuopanRepairChallengeHashByHotel.set(
    hotelId,
    created.tokenSha256,
  )
  const handle = {
    hotelId,
    tokenSha256: created.tokenSha256,
    challengeId: created.record.challengeId,
    channel: repairChannel,
    login: null,
  }
  activeLuopanRepairsByHotel.set(hotelId, handle)
  let directDelivery = null
  try {
    const credentials = pmsLoginCredentialsFor(hotelId)
    handle.login = await startLuopanAssistedLogin({
      profileRef: config.profileRef,
      credentials,
    })
    if (handle.login.alreadyAuthenticated) {
      void finishLuopanRepair({
        hotelId,
        tokenSha256: created.tokenSha256,
        sessionState: handle.login.sessionState,
      })
      return created.record
    }
    luopanRepairChallengeStore.setWaiting(
      created.tokenSha256,
      handle.login.captcha,
    )
    const repairMessageKey =
      `${hotelId}:LUOPAN_REPAIR_REQUIRED:${created.record.challengeId}`
    let deliveredPartCount = 0
    if (repairChannel === 'WECOM_LONG_CONNECTION') {
      directDelivery = await deliverWeComRepairBotDirectMessage({
        hotelId,
        messageKey: repairMessageKey,
        deliveryType: 'LUOPAN_REPAIR_REQUIRED',
        captcha: handle.login.captcha,
        recipientSha256s: captchaRecipients.userIds.map(
          fingerprintWeComRepairBotValue,
        ),
        requireActionAuthorization: true,
        content: [
          '### 罗盘简报需要人工验证码',
          `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
          '请查看上方验证码图片，并直接回复：',
          `**${hotel.hotelCode} 验证码**`,
          '有效期10分钟，最多提交3次。',
        ].join('\n'),
      })
      if (!(directDelivery?.deliveredPartCount >= 1)) {
        throw new Error('LUOPAN_REPAIR_CAPTCHA_NOT_DELIVERED')
      }
      deliveredPartCount += directDelivery.deliveredPartCount
    }
    if (groupRepairLinkReady) {
      const groupDelivery = await deliverWeComAuditNotice({
        hotelId,
        messageKey: repairChannel === 'WECOM_LONG_CONNECTION'
          ? `${repairMessageKey}:WECOM_GROUP_WEBHOOK`
          : repairMessageKey,
        deliveryType: 'LUOPAN_REPAIR_REQUIRED',
        content: repairChannel === 'WECOM_LONG_CONNECTION'
          ? [
            '【罗盘简报需要人工验证】',
            `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
            '原因：罗盘登录会话已失效，自动简报已暂停。',
            `处理：修复机器人收到向${captchaRecipients.scope === 'HOTEL' ? '本店' : '全局'}授权修复人员发送验证码私聊的接口确认（${directDelivery.deliveredPartCount}/${directDelivery.partCount}）；请在机器人私聊查看并回复“${hotel.hotelCode} 验证码”。`,
            '未收到私聊时，请联系管理员在修复后台核对机器人可见范围、门店绑定与发送记录。',
            `修复后台（需登录）：${storeRepairConsoleUrlFor(hotel)}`,
          ].join('\n')
          : [
            '【罗盘简报需要人工验证码】',
            `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
            '原因：罗盘登录会话已失效，自动简报已暂停。',
            '处理：点击一次性链接填写验证码，或登录后台查看修复指引。',
            '有效期：10分钟，最多提交3次。',
            luopanRepairLink(luopanRepairPublicBaseUrl, created.token),
            `修复后台（需登录）：${storeRepairConsoleUrlFor(hotel)}`,
          ].join('\n'),
        bodyPreview:
          `罗盘简报需要人工验证码 · ${hotel.hotelCode} · 安全链接已隐藏`,
      }).catch((error) => {
        if (repairChannel === 'WECOM_SECURE_LINK') throw error
        process.stderr.write(`${JSON.stringify({
          event: 'LUOPAN_REPAIR_GROUP_NOTICE_FAILED',
          hotelId,
          trigger,
          reasonCode: safeLuopanRepairReason(error),
        })}\n`)
        return null
      })
      deliveredPartCount += groupDelivery?.deliveredPartCount ?? 0
    }
    if (deliveredPartCount < 1) {
      throw new Error('LUOPAN_REPAIR_NOTICE_NOT_DELIVERED')
    }
    process.stdout.write(
      `${JSON.stringify({
        event: 'LUOPAN_REPAIR_CHALLENGE_STARTED',
        hotelId,
        trigger,
        channel: repairChannel,
        privateRecipientScope: repairChannel === 'WECOM_LONG_CONNECTION'
          ? captchaRecipients.scope
          : null,
        privateDeliveryStatus: directDelivery?.deliveryStatus ?? null,
        privateDeliveredPartCount: directDelivery?.deliveredPartCount ?? 0,
        privatePartCount: directDelivery?.partCount ?? 0,
        expiresAt: created.record.expiresAt,
      })}\n`,
    )
    return created.record
  } catch (error) {
    const reasonCode = safeLuopanRepairReason(error)
    await handle.login?.close().catch(() => {})
    activeLuopanRepairsByHotel.delete(hotelId)
    luopanRepairChallengeStore.fail(created.tokenSha256, reasonCode)
    process.stderr.write(
      `${JSON.stringify({
        event: 'LUOPAN_REPAIR_CHALLENGE_FAILED',
        hotelId,
        trigger,
        reasonCode,
        privateRecipientScope: repairChannel === 'WECOM_LONG_CONNECTION'
          ? captchaRecipients.scope
          : null,
        privateDeliveryStatus: directDelivery?.deliveryStatus ?? null,
        privateDeliveredPartCount: directDelivery?.deliveredPartCount ?? 0,
        privatePartCount: directDelivery?.partCount ?? 0,
      })}\n`,
    )
    return null
  }
}

// A collection failure already starts this repair flow. This extra recovery
// pass closes the gap where the process restarts (or a prior scheduler run is
// interrupted) after the session has been marked as needing re-authentication.
// It is intentionally limited to a single pending repair per hotel and a
// thirty-minute retry window, so a failed browser start cannot flood the
// assigned WeCom managers with captcha messages.
const scheduledLuopanRecoveryTick = async () => {
  if (
    !automaticHourlyCollectionEnabled
    || !luopanAssistedRepairReady()
    || scheduledLuopanRecoveryRunning
    || isNightlyRepairDeferred()
  ) return
  scheduledLuopanRecoveryRunning = true
  try {
    const now = Date.now()
    for (const hotel of hotels.filter(
      (item) => item.pmsSystemCode === 'LUOPAN_CLOUD',
    )) {
      const config = luopanBrowserConfigRecordFor(hotel.hotelId)
      if (
        !config.enabled
        || config.lastErrorCode !== 'LUOPAN_REAUTH_REQUIRED'
      ) continue
      const lastAttemptAt =
        lastScheduledLuopanRecoveryAtByHotel.get(hotel.hotelId) ?? 0
      if (now - lastAttemptAt < LUOPAN_AUTO_RECOVERY_RETRY_MS) continue
      lastScheduledLuopanRecoveryAtByHotel.set(hotel.hotelId, now)
      try {
        const challenge = await startLuopanRepairChallenge(
          hotel.hotelId,
          'SCHEDULED_STALE_SESSION_RECOVERY',
        )
        process.stdout.write(
          `${JSON.stringify({
            event: 'LUOPAN_STALE_SESSION_RECOVERY_ATTEMPTED',
            hotelId: hotel.hotelId,
            challengeStarted: Boolean(challenge),
          })}\n`,
        )
      } catch (error) {
        process.stderr.write(
          `${JSON.stringify({
            event: 'LUOPAN_STALE_SESSION_RECOVERY_FAILED',
            hotelId: hotel.hotelId,
            reasonCode: safeLuopanRepairReason(error),
          })}\n`,
        )
      }
    }
  } finally {
    scheduledLuopanRecoveryRunning = false
  }
}

const safeYilianRepairReason = (error) => {
  const reasonCode = typeof error?.message === 'string' ? error.message : ''
  if (reasonCode.startsWith('YILIAN_')) return reasonCode
  if (reasonCode === 'PMS_LOGIN_CREDENTIALS_MISSING') {
    return 'YILIAN_CREDENTIALS_REQUIRED'
  }
  if (reasonCode.startsWith('PMS_LOGIN_')) {
    return 'YILIAN_CREDENTIALS_INVALID'
  }
  return 'YILIAN_AUTO_REAUTH_FAILED'
}

const yilianHumanAuthorizationRequired = (reasonCode) => [
  'YILIAN_HUMAN_AUTHORIZATION_REQUIRED',
  'YILIAN_RISK_CONTROL_REQUIRED',
  'YILIAN_AUTHENTICATION_NOT_COMPLETED',
  'YILIAN_HOTEL_SELECTION_AMBIGUOUS',
  'YILIAN_DEPARTMENT_SELECTION_AMBIGUOUS',
  'YILIAN_SHIFT_SELECTION_UNAVAILABLE',
].includes(reasonCode)

const replaceYilianAccessToken = (hotelId, sources, accessToken) => {
  const previous = { ...secretsForHotel(hotelId) }
  const next = { ...previous }
  for (const source of sources.filter((candidate) => candidate.enabled)) {
    next[source.sourceId] = encryptCookie(
      accessToken,
      cookieSecretKey,
      cookieScope(hotelId, source.sourceId),
    )
  }
  cookieSecretsByHotel.set(hotelId, next)
  try {
    persistCookieSecrets()
  } catch {
    cookieSecretsByHotel.set(hotelId, previous)
    throw new Error('YILIAN_TOKEN_PERSIST_FAILED')
  }
  return previous
}

const notifyYilianRepairRequired = async (hotelId, reasonCode) => {
  const hotel = selectedHotel(hotelId)
  const attemptHour = (
    yilianRepairStatusRecordFor(hotelId).lastAttemptAt
    ?? new Date().toISOString()
  ).slice(0, 13)
  const groupNotice = deliverWeComAuditNotice({
    hotelId,
    messageKey:
      `${hotelId}:YILIAN_REPAIR_REQUIRED:${reasonCode}:${attemptHour}`,
    deliveryType: 'YILIAN_REPAIR_REQUIRED',
    content: [
      '【驿联云登录需要人工处理】',
      `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
      reasonCode === 'YILIAN_CREDENTIALS_REJECTED'
        ? '原因：厂家拒绝了当前账号或密码，系统已停止自动重试。'
        : reasonCode === 'YILIAN_AUTHENTICATION_NOT_COMPLETED'
          ? '原因：厂家官网未建立有效会话，可能出现了新的验证步骤；系统已停止自动重试。'
          : '原因：厂家要求短信、验证码或额外安全确认，系统已停止自动重试。',
      reasonCode === 'YILIAN_CREDENTIALS_REJECTED'
        ? '处理：请在门店后台更新登录凭据后重试。'
        : `处理：请先在驿联云官网完成验证，再私聊修复助手发送“恢复 ${hotel.hotelCode}”，无需登录本系统。`,
      `驿联云官网：${YILIAN_LOGIN_URL}`,
      `修复后台（需登录）：${storeRepairConsoleUrlFor(hotel)}`,
    ].join('\n'),
    bodyPreview:
      `驿联云登录需要人工处理 · ${hotel.hotelCode} · ${reasonCode}`,
  })
  const managerNotice = deliverWeComRepairBotDirectMessage({
    hotelId,
    messageKey:
      `${hotelId}:YILIAN_REPAIR_BOT_REQUIRED:${reasonCode}:${attemptHour}`,
    deliveryType: 'YILIAN_REPAIR_REQUIRED',
    content: [
      '### 驿联云需要人工修复',
      `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
      reasonCode === 'YILIAN_CREDENTIALS_REJECTED'
        ? '当前账号或密码已被厂家拒绝，请在修复后台更新后再次一键恢复。'
        : '厂家当前要求短信、滑块或手机确认；系统无法代收厂家发送的短信验证码。',
      ...(reasonCode === 'YILIAN_CREDENTIALS_REJECTED'
        ? [
          `请进入备用修复后台处理：${storeRepairConsoleUrlFor(hotel)}`,
          '更新后可回到企业微信重新发起恢复。',
        ]
        : [
          `驿联云官网：${YILIAN_LOGIN_URL}`,
          `完成厂家确认后，发送“恢复 ${hotel.hotelCode}”重新校验三个接口，无需登录本系统。`,
        ]),
    ].join('\n'),
  })
  const outcomes = await Promise.allSettled([groupNotice, managerNotice])
  const delivered = outcomes.some((outcome) =>
    outcome.status === 'fulfilled'
    && ['DELIVERED', 'PARTIAL'].includes(
      outcome.value?.deliveryStatus,
    ))
  if (!delivered) {
    process.stderr.write(`${JSON.stringify({
      event: 'YILIAN_REPAIR_REQUIRED_NOTICE_FAILED',
      hotelId,
      reasonCode,
    })}\n`)
  }
}

const startYilianCloudRecovery = async (
  hotelId,
  trigger = 'MANUAL_REPAIR',
  { notifyOnActionRequired = true } = {},
) => {
  if (!yilianAssistedRepairEnabled) {
    throw new Error('YILIAN_AUTO_REAUTH_DISABLED')
  }
  if (
    !YILIAN_INTERACTIVE_REPAIR_TRIGGERS.has(trigger)
    && !yilianAutomaticRecoveryDue(yilianRepairStatusRecordFor(hotelId))
  ) return yilianRepairStatusFor(hotelId)
  const active = activeYilianRepairsByHotel.get(hotelId)
  if (active) {
    await active
    return yilianRepairStatusFor(hotelId)
  }
  const hotel = selectedHotel(hotelId)
  if (hotel.pmsSystemCode !== 'YILIAN_CLOUD') {
    throw new Error('YILIAN_PMS_SCOPE_INVALID')
  }

  const operation = (async () => {
    const attemptedAt = new Date().toISOString()
    updateYilianRepairStatus(hotelId, {
      state: 'RUNNING',
      trigger,
      lastAttemptAt: attemptedAt,
      lastErrorCode: null,
      sourceCount: 0,
      successfulSourceCount: 0,
    })
    let credentials = null
    let login = null
    let accessTokensBySourceId = null
    let previousSecrets = null
    let tokenCommitted = false
    let activationCommitted = false
    let hadBusinessDayControl = false
    let previousBusinessDayControl = null
    let previousCollectionEnabled = hotel.collectionEnabled
    let previousHotelRowVersion = hotel.rowVersion
    try {
      const inFlightCollections = [
        liveCollectionLocks.get(hotelId),
        liveCollectionLocks.get(`${hotelId}:ISOLATED_NON_PUBLISHING`),
      ].filter(Boolean)
      if (inFlightCollections.length > 0) {
        let drainTimeoutId
        try {
          await Promise.race([
            Promise.allSettled(inFlightCollections),
            new Promise((resolve, reject) => {
              drainTimeoutId = setTimeout(
                () => reject(new Error('YILIAN_COLLECTION_DRAIN_TIMEOUT')),
                YILIAN_COLLECTION_DRAIN_TIMEOUT_MS,
              )
              drainTimeoutId.unref?.()
            }),
          ])
        } finally {
          if (drainTimeoutId) clearTimeout(drainTimeoutId)
        }
      }
      hadBusinessDayControl = businessDayControlsByHotel.has(hotelId)
      previousBusinessDayControl = hadBusinessDayControl
        ? { ...businessDayControlsByHotel.get(hotelId) }
        : null
      previousCollectionEnabled = hotel.collectionEnabled
      previousHotelRowVersion = hotel.rowVersion
      const recoveryConfigFingerprint = () => sha256(stableJson({
        pmsLoginSecret: pmsLoginSecretsByHotel.get(hotelId) ?? null,
        reportSources: reportSourcesByHotel.get(hotelId) ?? [],
        businessDayControl: businessDayControlsByHotel.get(hotelId) ?? null,
        collectionEnabled: hotel.collectionEnabled,
        hotelRowVersion: hotel.rowVersion,
      }))
      const initialConfigFingerprint = recoveryConfigFingerprint()
      credentials = pmsLoginCredentialsFor(hotelId)
      const sources = reportSourcesByHotel.get(hotelId) ?? []
      const enabledSources = sources.filter((source) => source.enabled)
      if (enabledSources.length !== 3) {
        throw new Error('YILIAN_SOURCE_CONTRACT_INVALID')
      }
      login = await startYilianPasswordLogin({
        credentials,
        expectedHotelName: hotel.yilianSelectionName ?? hotel.hotelName,
      })
      accessTokensBySourceId = Object.fromEntries(
        enabledSources.map((source) => [source.sourceId, login.accessToken]),
      )
      const businessDayControl = businessDayControlFor(hotelId)
      const shadow = await collectYilianCloudReports({
        hotel,
        sources,
        accessTokensBySourceId,
        previousSnapshots: liveSnapshotStore[hotelId] ?? [],
        secretKey: pseudonymSecretKey,
        target: null,
        hotSellingRoomTypeCodes:
          hotSellingRoomTypesFor(hotelId).roomTypeCodes,
        configuredReportDate: businessDayControl.businessDate,
      })
      if (
        shadow.run.status !== 'SUCCEEDED'
        || shadow.run.sourceCount !== 3
        || shadow.run.successfulSourceCount !== 3
        || shadow.snapshot.completeness !== 'COMPLETE'
        || shadow.run.outboundDeliveryAttempted !== false
      ) throw new Error('YILIAN_SHADOW_VALIDATION_FAILED')
      if (recoveryConfigFingerprint() !== initialConfigFingerprint) {
        throw new Error('YILIAN_REPAIR_CONFIG_CHANGED')
      }

      previousSecrets = replaceYilianAccessToken(
        hotelId,
        enabledSources,
        login.accessToken,
      )
      tokenCommitted = true
      const updatedAt = new Date().toISOString()
      businessDayControlsByHotel.set(hotelId, {
        businessDate: shadow.snapshot.businessDate,
        mode: 'PMS_CONFIRMED',
        source: 'YILIAN_RATE_CALENDAR',
        businessDateStartedAt: null,
        updatedAt,
      })
      persistBusinessDayControls()
      if (!hotel.collectionEnabled) {
        hotel.collectionEnabled = true
        hotel.rowVersion += 1
        persistSimulationHotels()
      }
      activationCommitted = true
      try {
        recordAnalyticsSnapshot(shadow.snapshot)
        appendAndPersistSnapshot(
          liveSnapshotStore,
          liveSnapshotPath,
          shadow.snapshot,
        )
      } catch {
        throw new Error('YILIAN_SNAPSHOT_PERSIST_FAILED')
      }
      updateYilianRepairStatus(hotelId, {
        state: 'SUCCEEDED',
        lastCompletedAt: updatedAt,
        lastValidatedAt: updatedAt,
        lastSucceededAt: updatedAt,
        lastBusinessDate: shadow.snapshot.businessDate,
        lastErrorCode: null,
        sourceCount: shadow.run.sourceCount,
        successfulSourceCount: shadow.run.successfulSourceCount,
      })
      process.stdout.write(`${JSON.stringify({
        event: 'YILIAN_AUTO_REAUTH_COMPLETED',
        hotelId,
        trigger,
        sourceCount: shadow.run.sourceCount,
        successfulSourceCount: shadow.run.successfulSourceCount,
        businessDate: shadow.snapshot.businessDate,
        snapshotPersisted: true,
        outboundDeliveryAttempted: false,
      })}\n`)
      return null
    } catch (error) {
      if (tokenCommitted && !activationCommitted && previousSecrets) {
        cookieSecretsByHotel.set(hotelId, previousSecrets)
        try {
          persistCookieSecrets()
        } catch {
          process.stderr.write(`${JSON.stringify({
            event: 'YILIAN_TOKEN_ROLLBACK_FAILED',
            hotelId,
          })}\n`)
        }
        if (hadBusinessDayControl) {
          businessDayControlsByHotel.set(
            hotelId,
            previousBusinessDayControl,
          )
        } else {
          businessDayControlsByHotel.delete(hotelId)
        }
        hotel.collectionEnabled = previousCollectionEnabled
        hotel.rowVersion = previousHotelRowVersion
        try {
          persistBusinessDayControls()
          persistSimulationHotels()
        } catch {
          process.stderr.write(`${JSON.stringify({
            event: 'YILIAN_ACTIVATION_ROLLBACK_FAILED',
            hotelId,
          })}\n`)
        }
      }
      const reasonCode = safeYilianRepairReason(error)
      const completedAt = new Date().toISOString()
      const state = yilianHumanAuthorizationRequired(reasonCode)
        ? 'HUMAN_AUTHORIZATION_REQUIRED'
        : 'FAILED'
      updateYilianRepairStatus(hotelId, {
        state,
        lastCompletedAt: completedAt,
        lastErrorCode: reasonCode,
      })
      if (
        notifyOnActionRequired
        && (
          yilianHumanAuthorizationRequired(reasonCode)
          || reasonCode === 'YILIAN_CREDENTIALS_REJECTED'
        )
      ) void notifyYilianRepairRequired(hotelId, reasonCode)
      process.stderr.write(`${JSON.stringify({
        event: 'YILIAN_AUTO_REAUTH_FAILED',
        hotelId,
        trigger,
        reasonCode,
      })}\n`)
      return null
    } finally {
      if (credentials) {
        credentials.username = ''
        credentials.password = ''
      }
      if (login) login.accessToken = ''
      if (accessTokensBySourceId) {
        for (const sourceId of Object.keys(accessTokensBySourceId)) {
          accessTokensBySourceId[sourceId] = ''
        }
      }
    }
  })()
  activeYilianRepairsByHotel.set(hotelId, operation)
  try {
    await operation
  } finally {
    activeYilianRepairsByHotel.delete(hotelId)
  }
  return yilianRepairStatusFor(hotelId)
}

const scheduledYilianRecoveryTick = async () => {
  if (
    !automaticHourlyCollectionEnabled
    || !yilianAssistedRepairEnabled
    || scheduledYilianRecoveryRunning
  ) return
  scheduledYilianRecoveryRunning = true
  try {
    const now = Date.now()
    for (const hotel of hotels.filter(
      (candidate) => candidate.pmsSystemCode === 'YILIAN_CLOUD',
    )) {
      if (!pmsLoginCredentialsAvailable(hotel.hotelId)) {
        continue
      }
      const status = yilianRepairStatusRecordFor(hotel.hotelId)
      if (isNightlyRepairDeferred()) continue
      const activationPending = yilianInitialActivationPending(hotel, status)
      const migratedSourceContractPending =
        status.state === 'IDLE'
        && status.trigger === YILIAN_SOURCE_CONTRACT_MIGRATION_TRIGGER
        && status.lastErrorCode === null
      const staleSessionRecoveryPending =
        hotel.collectionEnabled
        && (
          Boolean(status.lastErrorCode)
          || migratedSourceContractPending
        )
        && status.state !== 'SUCCEEDED'
      const manualRecoveryPending =
        hotel.collectionEnabled
        && status.state === 'IDLE'
        && YILIAN_INTERACTIVE_REPAIR_TRIGGERS.has(status.trigger)
        && status.lastAttemptAt === null
        && status.lastErrorCode === null
      if (
        (
          !activationPending
          && !staleSessionRecoveryPending
          && !manualRecoveryPending
        )
        || !yilianRepairRetryAllowed(status)
      ) continue
      const statusLastActivityAt = Date.parse(
        status.lastCompletedAt ?? status.lastAttemptAt ?? '',
      )
      const lastActivityAt = Math.max(
        lastScheduledYilianRecoveryAtByHotel.get(hotel.hotelId) ?? 0,
        Number.isFinite(statusLastActivityAt) ? statusLastActivityAt : 0,
      )
      if (
        !yilianAutomaticRecoveryDue(status, now)
        || now - lastActivityAt < YILIAN_AUTO_RECOVERY_RETRY_MS
      ) continue
      lastScheduledYilianRecoveryAtByHotel.set(hotel.hotelId, now)
      await startYilianCloudRecovery(
        hotel.hotelId,
        activationPending
          ? 'SCHEDULED_INITIAL_ACTIVATION'
          : manualRecoveryPending
            ? status.trigger
            : 'SCHEDULED_STALE_SESSION_RECOVERY',
      )
    }
  } finally {
    scheduledYilianRecoveryRunning = false
  }
}

const processSubmittedLuopanRepair = (submitted) => {
  const challenge = luopanRepairChallengeStore.getInternalByHash(
    submitted.tokenSha256,
  )
  const handle = activeLuopanRepairsByHotel.get(challenge.hotelId)
  if (!handle || handle.tokenSha256 !== submitted.tokenSha256) {
    luopanRepairChallengeStore.fail(
      submitted.tokenSha256,
      'LUOPAN_REPAIR_SESSION_UNAVAILABLE',
    )
    throw new Error('LUOPAN_REPAIR_SESSION_UNAVAILABLE')
  }
  luopanRepairChallengeStore.markVerifying(submitted.tokenSha256)
  process.stdout.write(
    `${JSON.stringify({
      event: 'LUOPAN_REPAIR_CAPTCHA_SUBMITTED',
      hotelId: challenge.hotelId,
      challengeId: challenge.challengeId,
    })}\n`,
  )
  void (async () => {
    let answer = submitted.answer
    try {
      let timeoutId = null
      const result = await Promise.race([
        handle.login.submit(answer),
        new Promise((_, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error('LUOPAN_REPAIR_SUBMISSION_TIMEOUT')),
            LUOPAN_REPAIR_SUBMISSION_TIMEOUT_MS,
          )
          timeoutId.unref?.()
        }),
      ]).finally(() => {
        if (timeoutId) clearTimeout(timeoutId)
      })
      answer = null
      if (!result.authenticated) {
        if (
          result.captcha
          && challenge.attemptsUsed < challenge.maxAttempts
        ) {
          luopanRepairChallengeStore.setWaiting(
            submitted.tokenSha256,
            result.captcha,
            result.reasonCode,
          )
          if (handle.channel === 'WECOM_LONG_CONNECTION') {
            const hotel = selectedHotel(challenge.hotelId)
            const retryDelivery = await deliverWeComRepairBotDirectMessage({
              hotelId: challenge.hotelId,
              messageKey:
                `${challenge.hotelId}:LUOPAN_REPAIR_CAPTCHA_RETRY:${challenge.challengeId}:${challenge.attemptsUsed}`,
              deliveryType: 'LUOPAN_REPAIR_CAPTCHA_RETRY',
              captcha: result.captcha,
              content: [
                '### 验证码未通过，请重新填写',
                `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
                `请回复：**${hotel.hotelCode} 新验证码**`,
                `剩余次数：${Math.max(0, challenge.maxAttempts - challenge.attemptsUsed)}`,
              ].join('\n'),
            })
            if (retryDelivery.deliveredPartCount < 1) {
              throw new Error('LUOPAN_REPAIR_NOTICE_NOT_DELIVERED')
            }
          }
          return
        }
        throw new Error(
          result.reasonCode === 'CAPTCHA_REJECTED'
            ? 'LUOPAN_REPAIR_ATTEMPTS_EXHAUSTED'
            : result.reasonCode,
        )
      }
      await finishLuopanRepair({
        hotelId: challenge.hotelId,
        tokenSha256: submitted.tokenSha256,
        sessionState: result.sessionState,
      })
    } catch (error) {
      answer = null
      const reasonCode = safeLuopanRepairReason(error)
      await handle.login?.close().catch(() => {})
      activeLuopanRepairsByHotel.delete(challenge.hotelId)
      luopanRepairChallengeStore.fail(submitted.tokenSha256, reasonCode)
      process.stderr.write(
        `${JSON.stringify({
          event: 'LUOPAN_REPAIR_SUBMISSION_FAILED',
          hotelId: challenge.hotelId,
          challengeId: challenge.challengeId,
          reasonCode,
        })}\n`,
      )
      if (handle.channel === 'WECOM_LONG_CONNECTION') {
        const hotel = selectedHotel(challenge.hotelId)
        await deliverWeComRepairBotDirectMessage({
          hotelId: challenge.hotelId,
          messageKey:
            `${challenge.hotelId}:LUOPAN_REPAIR_BOT_SUBMISSION_FAILED:${challenge.challengeId}:${challenge.attemptsUsed}`,
          deliveryType: 'LUOPAN_REPAIR_BOT_FAILED',
          content: [
            '### 罗盘简报修复未完成',
            `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
            `状态码：${reasonCode}`,
            '系统已停止本次尝试，稍后会重新发送新的验证码。',
          ].join('\n'),
        }).catch(() => {})
      }
    }
  })()
  return submitted.record
}

const processLuopanRepairSubmission = ({ token, captcha }) =>
  processSubmittedLuopanRepair(
    luopanRepairChallengeStore.submit(token, captcha),
  )

const processLuopanRepairSubmissionByHash = ({ tokenSha256, captcha }) =>
  processSubmittedLuopanRepair(
    luopanRepairChallengeStore.submitByHash(tokenSha256, captcha),
  )

const luopanQuickRepairFor = (hotelId) => {
  const hotel = selectedHotel(hotelId)
  const config = luopanBrowserConfigRecordFor(hotelId)
  const managerRecipientCount = selectWeComRepairBotCaptchaRecipients({
    credentials: weComRepairBotCredentials ?? {},
    hotelId,
    allowGlobalRepairActions:
      weComRepairBotConfig.allowGlobalRepairActions === true,
  }).userIds.length
  const managerNotificationReady =
    weComRepairBotReady() && managerRecipientCount > 0
  const weComConfig = weComConfigFor(hotelId)
  const groupRepairLinkReady =
    weComConfig.groupRepairLinkEnabled
    && weComConfig.webhookConfigured
    && luopanWebRepairReady
  const challengeHash =
    activeLuopanRepairsByHotel.get(hotelId)?.tokenSha256
    ?? latestLuopanRepairChallengeHashByHotel.get(hotelId)
    ?? null
  const challenge = challengeHash
    ? luopanRepairChallengeStore.getInternalByHash(challengeHash)
    : null
  const configured =
    hotel.pmsSystemCode === 'LUOPAN_CLOUD'
    && luopanRepairProfileReady(config)
    && pmsLoginCredentialsAvailable(hotelId)
  const challengeActive = Boolean(
    challenge
    && !['COMPLETE', 'FAILED', 'EXPIRED'].includes(challenge.status),
  )
  const repairRequired =
    config.lastErrorCode === 'LUOPAN_REAUTH_REQUIRED'
    || challengeActive
  const available =
    configured
    && repairRequired
    && luopanAssistedRepairReady()
    && (managerNotificationReady || groupRepairLinkReady)
  const unavailableReasonCode = available
    ? null
    : hotel.pmsSystemCode !== 'LUOPAN_CLOUD'
      ? 'LUOPAN_PMS_SCOPE_INVALID'
      : !luopanRepairProfileReady(config)
        ? 'LUOPAN_REPAIR_PROFILE_REQUIRED'
        : !pmsLoginCredentialsAvailable(hotelId)
          ? 'PMS_LOGIN_CREDENTIALS_MISSING'
          : !repairRequired
            ? 'LUOPAN_QUICK_REPAIR_NOT_REQUIRED'
            : !managerNotificationReady && !groupRepairLinkReady
              ? 'WECOM_REPAIR_BOT_PAIRING_REQUIRED'
              : luopanRepairReasonCode()
  return {
    available,
    repairRequired,
    managerNotificationReady,
    managerRecipientCount,
    groupRepairLinkReady,
    state: challenge?.status ?? 'IDLE',
    challengeId: challenge?.challengeId ?? null,
    createdAt: challenge?.createdAt ?? null,
    updatedAt: challenge?.updatedAt ?? null,
    expiresAt: challenge?.expiresAt ?? null,
    attemptsRemaining: challenge?.attemptsRemaining ?? 0,
    captchaImageDataUrl:
      challenge?.status === 'WAITING_FOR_CAPTCHA'
      && Buffer.isBuffer(challenge.captcha)
        ? `data:image/png;base64,${challenge.captcha.toString('base64')}`
        : null,
    reasonCode: challenge?.reasonCode ?? unavailableReasonCode,
  }
}

const luopanBrowserRepairConsoleFor = (hotelId) => ({
  ...luopanBrowserRepairFor(hotelId),
  quickRepair: luopanQuickRepairFor(hotelId),
})

const safeBieyanghongRepairReason = (error) => {
  const candidate = String(error?.message ?? '')
  return /^[A-Z][A-Z0-9_]{2,80}$/u.test(candidate)
    ? candidate
    : 'BIEYANGHONG_REPAIR_FAILED'
}

const pmsCookieValue = (cookieHeader, name) => {
  const values = []
  for (const part of String(cookieHeader ?? '').split(';')) {
    const [candidate, ...value] = part.trim().split('=')
    if (candidate === name) values.push(value.join('=').trim())
  }
  if (values.length === 0) return null
  if (
    values.some((value) => !/^(?:0|[1-9][0-9]{0,63})$/u.test(value))
    || new Set(values).size !== 1
  ) throw new Error('BIEYANGHONG_STORE_SCOPE_INVALID')
  return values[0]
}

const validBieyanghongDeclaredPmsHotelName = (value) => typeof value === 'string'
  && value.length >= 1 && value.length <= 80 && value === value.trim()
  && !/^[0-9]+$/u.test(value)
  && !/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u.test(value)

const assertInitialBieyanghongStoreNotClaimed = (hotelId, expectedHotelId) => {
  for (const otherHotel of hotels) {
    if (otherHotel.hotelId === hotelId || otherHotel.pmsSystemCode !== 'MEITUAN_BIEYANGHONG') continue
    let approvedTrustedHotelId
    try { approvedTrustedHotelId = approvedTrustedDeviceIdentityFor(otherHotel) } catch {
      // An unreadable other-store identity remains CONFLICT for that store,
      // but must not block all unrelated setup. Still inspect its readable
      // Cookie claims below; duplicate protection covers confirmed claims.
      approvedTrustedHotelId = null
    }
    if (approvedTrustedHotelId === expectedHotelId) {
      throw new Error('BIEYANGHONG_STORE_ALREADY_BOUND')
    }
    // Inspect every readable active record, not just stores whose complete
    // set is BOUND. A mixed/orphan record can still claim this candidate ID.
    const unreadableDocument = unreadableCookieSecretsByHotel.get(otherHotel.hotelId)
    const activeRecords = Object.entries(secretsForHotel(otherHotel.hotelId))
    if (unreadableDocument && typeof unreadableDocument === 'object' && !Array.isArray(unreadableDocument)) {
      activeRecords.push(...Object.entries(unreadableDocument))
    }
    for (const [sourceId, record] of activeRecords) {
      let claimedHotelId
      try {
        claimedHotelId = pmsCookieValue(decryptCookie(record, cookieSecretKey,
          cookieScope(otherHotel.hotelId, sourceId)), 'hotelpms_login_hotel_id')
      } catch { continue }
      if (claimedHotelId === expectedHotelId) throw new Error('BIEYANGHONG_STORE_ALREADY_BOUND')
    }
  }
}

const bieyanghongStoreBindingFor = (hotelId) => {
  const hotel = selectedHotel(hotelId)
  if (hotel.pmsSystemCode !== 'MEITUAN_BIEYANGHONG') {
    throw new Error('BIEYANGHONG_PMS_SCOPE_INVALID')
  }
  const sources = reportSourcesByHotel.get(hotelId) ?? []
  const encryptedSecrets = secretsForHotel(hotelId)
  const expectedHotelIds = new Set()
  const positiveHotelId = /^[1-9][0-9]{0,63}$/u
  let invalidExistingScope = cookieSecretStoreInvalid || invalidCookieSecretHotelIds.has(hotelId)
  try {
    const approvedTrustedScope = approvedTrustedDeviceIdentityFor(hotel)
    if (approvedTrustedScope) {
      if (positiveHotelId.test(approvedTrustedScope)) expectedHotelIds.add(approvedTrustedScope)
      else invalidExistingScope = true
    }
    // Every existing authorization must be understood. Orphan, malformed, or
    // mixed records must never be mistaken for an unbound store.
    const sourceIds = new Set(sources.map(source => source.sourceId))
    for (const [sourceId, record] of Object.entries(encryptedSecrets)) {
      const existingCookie = decryptCookie(record, cookieSecretKey, cookieScope(hotelId, sourceId))
      const expectedHotelId = pmsCookieValue(existingCookie, 'hotelpms_login_hotel_id')
      if (!sourceIds.has(sourceId) || !positiveHotelId.test(expectedHotelId ?? '')) invalidExistingScope = true
      else expectedHotelIds.add(expectedHotelId)
    }
  } catch { invalidExistingScope = true }
  const hasExistingCredentials = Object.keys(encryptedSecrets).length > 0
    || pmsLoginSecretsByHotel.has(hotelId) || luopanSessionStatesByHotel.has(hotelId)
  const status = !invalidExistingScope && expectedHotelIds.size === 1
    ? 'BOUND' : invalidExistingScope || hasExistingCredentials || expectedHotelIds.size > 0
      ? 'CONFLICT' : 'NOT_BOUND'
  const roomForecastConfigured = sources.some(source => {
    if (!source.enabled) return false
    try {
      const endpoint = new URL(source.endpointUrl)
      if (endpoint.hostname !== 'pms.meituan.com'
        || endpoint.pathname !== '/hotelpms/api/v2/report/roomState/batchSearchBaseRoomForcasting') return false
      const payload = JSON.parse(source.requestPayloadJson)
      return Array.isArray(payload?.roomTypes) && payload.roomTypes.length > 0 && payload.roomTypes.length <= 100
        && payload.roomTypes.every(room => typeof room?.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/u.test(room.id)
          && typeof room.roomTypeName === 'string' && room.roomTypeName.trim().length > 0 && room.roomTypeName.trim().length <= 80)
    } catch { return false }
  })
  return {
    status, firstTimeSetupRequired: status === 'NOT_BOUND',
    canInitialize: status === 'NOT_BOUND' && bieyanghongServerCookieModeEnabled
      && !pmsCookieValidationLocks.has(hotelId),
    hotelRowVersion: hotel.rowVersion, hotelCode: hotel.hotelCode, hotelName: hotel.hotelName,
    collectionEnabled: hotel.collectionEnabled,
    automaticHourlyCollectionEnabled,
    enabledSourceCount: sources.filter(source => source.enabled).length,
    roomForecastConfigured,
    ...(status === 'BOUND' ? { forecastSetup: bieyanghongForecastSetupView({
      hotel, sources, snapshot: (liveSnapshotStore[hotelId] ?? []).at(-1), roomForecastConfigured,
      authorized: !trustedDeviceLegacyCollectionBlocked(hotel) && sources.every(source => Boolean(encryptedSecrets[source.sourceId])),
    }) } : {}),
    ...(status === 'BOUND' ? { expectedPmsHotelId: [...expectedHotelIds][0] } : {}),
  }
}

const expectedBieyanghongHotelScope = (hotelId) => {
  const binding = bieyanghongStoreBindingFor(hotelId)
  if (binding.status === 'CONFLICT') throw new Error('BIEYANGHONG_STORE_SCOPE_INVALID')
  if (binding.status !== 'BOUND') {
    throw new Error('BIEYANGHONG_EXPECTED_STORE_SCOPE_UNAVAILABLE')
  }
  return binding.expectedPmsHotelId
}

const replaceBieyanghongReportCookies = (hotelId, cookieHeader, validatedInitialExpectedHotelId = null) => {
  const hotel = selectedHotel(hotelId)
  if (hotel.pmsSystemCode !== 'MEITUAN_BIEYANGHONG') {
    throw new Error('BIEYANGHONG_PMS_SCOPE_INVALID')
  }
  const expectedHotelId = validatedInitialExpectedHotelId ?? expectedBieyanghongHotelScope(hotelId)
  const authenticatedHotelId = pmsCookieValue(
    cookieHeader,
    'hotelpms_login_hotel_id',
  )
  if (!authenticatedHotelId || authenticatedHotelId !== expectedHotelId) {
    throw new Error('BIEYANGHONG_STORE_SCOPE_INVALID')
  }
  const sources = reportSourcesByHotel.get(hotelId) ?? []
  const hadPrevious = cookieSecretsByHotel.has(hotelId)
  const previousRecord = cookieSecretsByHotel.get(hotelId)
  const previous = { ...secretsForHotel(hotelId) }
  const next = { ...previous }
  let replaced = 0
  for (const source of sources) {
    let endpoint
    try {
      endpoint = new URL(source.endpointUrl)
    } catch {
      continue
    }
    if (endpoint.hostname !== 'pms.meituan.com') continue
    next[source.sourceId] = encryptCookie(
      cookieHeader,
      cookieSecretKey,
      cookieScope(hotelId, source.sourceId),
    )
    replaced += 1
  }
  if (replaced < 1) {
    throw new Error('BIEYANGHONG_REPORT_SOURCE_NOT_CONFIGURED')
  }
  cookieSecretsByHotel.set(hotelId, next)
  try { persistCookieSecrets() } catch {
    if (hadPrevious) cookieSecretsByHotel.set(hotelId, previousRecord)
    else cookieSecretsByHotel.delete(hotelId)
    throw new Error('PMS_COOKIE_PERSIST_FAILED')
  }
  return { previous, replaced }
}

const validateAndReplaceBieyanghongReportCookies = async (
  hotelId,
  cookieHeader,
  initialStoreBinding,
) => {
  if (pmsCookieValidationLocks.has(hotelId)) {
    throw new Error('PMS_COOKIE_VALIDATION_IN_PROGRESS')
  }
  const operation = (async () => {
    const normalizedCookieHeader = normalizeBieyanghongCookieHeader(cookieHeader)
    const hotel = selectedHotel(hotelId)
    if (hotel.pmsSystemCode !== 'MEITUAN_BIEYANGHONG') {
      throw new Error('BIEYANGHONG_PMS_SCOPE_INVALID')
    }
    if (!reportSourcesByHotel.has(hotelId)) {
      ensureReportSourcesForEveryHotel()
    }
    const sources = reportSourcesByHotel.get(hotelId) ?? []
    // Use the raw Map reference: secretsForHotel creates a new {} each call
    // when no authorization has ever been stored for this hotel.
    const secretsBeforeValidation = cookieSecretsByHotel.get(hotelId)
    const binding = bieyanghongStoreBindingFor(hotelId)
    let initialExpectedHotelId = null
    let initialIdentityBasis = null
    let declaredPmsHotelName = null
    if (initialStoreBinding !== undefined) {
      const bindingKeys = initialStoreBinding && typeof initialStoreBinding === 'object'
        ? Object.keys(initialStoreBinding).sort().join(',') : ''
      const nameConfirmation = bindingKeys === 'confirmStoreIdentity,expectedRowVersion,independentExpectedPmsHotelName'
      const independentIdConfirmation = bindingKeys === 'confirmStoreIdentity,expectedRowVersion,independentExpectedPmsHotelId'
      if (!initialStoreBinding || typeof initialStoreBinding !== 'object' || Array.isArray(initialStoreBinding)
        || (!nameConfirmation && !independentIdConfirmation)
        || initialStoreBinding.confirmStoreIdentity !== true
        || (nameConfirmation && !validBieyanghongDeclaredPmsHotelName(initialStoreBinding.independentExpectedPmsHotelName))
        || (independentIdConfirmation && (typeof initialStoreBinding.independentExpectedPmsHotelId !== 'string'
          || !/^[1-9][0-9]{0,63}$/u.test(initialStoreBinding.independentExpectedPmsHotelId)))
        || !Number.isInteger(initialStoreBinding.expectedRowVersion) || initialStoreBinding.expectedRowVersion < 1) {
        throw new Error('BIEYANGHONG_INITIAL_BINDING_INVALID')
      }
      if (binding.status !== 'NOT_BOUND' || !binding.canInitialize) {
        throw new Error('BIEYANGHONG_INITIAL_BINDING_NOT_ALLOWED')
      }
      if (initialStoreBinding.expectedRowVersion !== hotel.rowVersion) {
        throw new Error('BIEYANGHONG_INITIAL_BINDING_VERSION_CONFLICT')
      }
      const enabledPaths = new Set(sources.filter(source => source.enabled).map(source => {
        const endpoint = new URL(source.endpointUrl)
        return endpoint.hostname === 'pms.meituan.com' ? endpoint.pathname : ''
      }))
      if (!enabledPaths.has('/hotelpms/api/v1/report/jd01')
        || !enabledPaths.has('/hotelpms/api/v1/report/lion/manager/workbench/room')
        || !enabledPaths.has('/hotelpms/api/v1/report/home/workbench/businessOverview')) {
        throw new Error('BIEYANGHONG_INITIAL_SOURCE_CONTRACT_INVALID')
      }
      if (nameConfirmation) {
        // The administrator confirms the visible official name independently.
        // The Cookie supplies only the scope to pin after the read checks;
        // neither it nor our local hotel directory proves the vendor name.
        declaredPmsHotelName = initialStoreBinding.independentExpectedPmsHotelName
        initialIdentityBasis = 'ADMIN_OFFICIAL_NAME_CONFIRMATION'
        initialExpectedHotelId = pmsCookieValue(normalizedCookieHeader, 'hotelpms_login_hotel_id')
        if (!/^[1-9][0-9]{0,63}$/u.test(initialExpectedHotelId ?? '')) {
          throw new Error('BIEYANGHONG_STORE_SCOPE_INVALID')
        }
      } else {
        initialIdentityBasis = 'ADMIN_INDEPENDENT_ID_CONFIRMATION'
        initialExpectedHotelId = initialStoreBinding.independentExpectedPmsHotelId
      }
      assertInitialBieyanghongStoreNotClaimed(hotelId, initialExpectedHotelId)
    }
    const expectedHotelId = initialExpectedHotelId ?? expectedBieyanghongHotelScope(hotelId)
    // Existing bindings and the legacy independent-ID setup must match their
    // pinned scope. Reject ambiguous duplicate context before provider access.
    if (pmsCookieValue(normalizedCookieHeader, 'hotelpms_login_hotel_id') !== expectedHotelId) {
      throw new Error('BIEYANGHONG_STORE_SCOPE_INVALID')
    }
    const businessDayControl = businessDayControlFor(hotelId)
    const validation = await validateBieyanghongCookieAccess({
      hotel,
      sources,
      cookieHeader: normalizedCookieHeader,
      expectedHotelId,
      secretKey: hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
        ? trustedDevicePseudonymKeyFor(hotel)
        : cookieSecretKey,
      legacySecretKey: hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
        ? cookieSecretKey
        : null,
      reportDate: businessDayControl.businessDate,
    })
    if (reportSourcesByHotel.get(hotelId) !== sources) {
      throw new Error('REPORT_SOURCE_CHANGED_DURING_VALIDATION')
    }
    if (cookieSecretsByHotel.get(hotelId) !== secretsBeforeValidation) {
      throw new Error('PMS_COOKIE_CHANGED_DURING_VALIDATION')
    }
    if (selectedHotel(hotelId) !== hotel || hotel.rowVersion !== binding.hotelRowVersion) {
      throw new Error('BIEYANGHONG_INITIAL_BINDING_VERSION_CONFLICT')
    }
    // Per-hotel validation locks cannot prevent two different unbound hotels
    // selecting the same PMS scope. Recheck after await; replacement and its
    // atomic persistence below are synchronous, with no interleaving point.
    if (initialExpectedHotelId) assertInitialBieyanghongStoreNotClaimed(hotelId, initialExpectedHotelId)
    const replacement = replaceBieyanghongReportCookies(
      hotelId,
      normalizedCookieHeader,
      initialExpectedHotelId,
    )
    return {
      ...validation,
      replacedSourceCount: replacement.replaced,
      ...(initialExpectedHotelId ? {
        initialStoreBindingAccepted: true, identityBasis: initialIdentityBasis,
        vendorNameVerified: false,
        ...(declaredPmsHotelName ? { declaredPmsHotelName } : {}),
      } : {}),
    }
  })()
  pmsCookieValidationLocks.set(hotelId, operation)
  try {
    return await operation
  } finally {
    if (pmsCookieValidationLocks.get(hotelId) === operation) {
      pmsCookieValidationLocks.delete(hotelId)
    }
  }
}

const finishBieyanghongRepair = async ({
  hotelId,
  tokenSha256,
  cookieHeader: inputCookieHeader,
}) => {
  const handle = activeBieyanghongRepairsByHotel.get(hotelId)
  if (!handle || handle.tokenSha256 !== tokenSha256) {
    throw new Error('BIEYANGHONG_REPAIR_CHALLENGE_NOT_FOUND')
  }
  bieyanghongRepairChallengeStore.markVerifying(tokenSha256)
  revokeBieyanghongVncSession(handle)
  await handle.login?.close().catch(() => {})
  activeBieyanghongRepairsByHotel.delete(hotelId)
  let cookieHeader = inputCookieHeader
  let previousSecrets = null
  let collectionSucceeded = false
  try {
    const replacement = replaceBieyanghongReportCookies(hotelId, cookieHeader)
    previousSecrets = replacement.previous
    cookieHeader = null
    const collection = await collectLiveFor(hotelId)
    collectionSucceeded = true
    const today = await deliverWeComSnapshot({
      hotelId,
      snapshot: collection.snapshot,
      messageKey:
        `${hotelId}:BIEYANGHONG_RECOVERY:${collection.snapshot.collectionRunId}:TODAY`,
      messagePrefix: '别样红会话修复后补发简报',
      deliveryType: 'TODAY_REVENUE',
    })
    const future = await deliverWeComSnapshot({
      hotelId,
      snapshot: collection.snapshot,
      messageKey:
        `${hotelId}:BIEYANGHONG_RECOVERY:${collection.snapshot.collectionRunId}:FUTURE_14D_V1`,
      messagePrefix: '别样红会话修复后补发远期房态',
      deliveryType: 'FUTURE_14D',
      payloadFactory: ({ hotel: selected, snapshot: current }) =>
        futureBookingPayloads({
          hotel: selected,
          snapshot: current,
          messagePrefix: '别样红会话修复后补发远期房态',
        }),
    })
    if (
      today.deliveryStatus !== 'DELIVERED'
      || future.deliveryStatus !== 'DELIVERED'
    ) {
      throw new Error('BIEYANGHONG_REPAIR_DELIVERY_NOT_CONFIRMED')
    }
    bieyanghongRepairChallengeStore.complete(tokenSha256)
    updateLatestPendingBriefingHealthAudit(hotelId, {
      resolutionStatus: 'RESOLVED',
      resolvedAt: new Date().toISOString(),
      reasonCode: 'BIEYANGHONG_REPAIR_VERIFIED',
    })
    const hotel = selectedHotel(hotelId)
    await deliverWeComRepairBotDirectMessage({
      hotelId,
      messageKey:
        `${hotelId}:BIEYANGHONG_REPAIR_COMPLETE:${collection.snapshot.collectionRunId}`,
      deliveryType: 'BIEYANGHONG_REPAIR_COMPLETE',
      content: [
        '### 别样红简报授权修复完成',
        `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
        '短信授权、会话刷新、数据采集及两类简报补发均已完成。',
      ].join('\n'),
    }).catch(() => {})
  } catch (error) {
    cookieHeader = null
    if (previousSecrets && !collectionSucceeded) {
      cookieSecretsByHotel.set(hotelId, previousSecrets)
      persistCookieSecrets()
    }
    const reasonCode = safeBieyanghongRepairReason(error)
    bieyanghongRepairChallengeStore.fail(tokenSha256, reasonCode)
    updateLatestPendingBriefingHealthAudit(hotelId, {
      resolutionStatus: 'FAILED',
      reasonCode,
    })
    const hotel = selectedHotel(hotelId)
    await deliverWeComRepairBotDirectMessage({
      hotelId,
      messageKey:
        `${hotelId}:BIEYANGHONG_REPAIR_FAILED:${tokenSha256.slice(0, 16)}`,
      deliveryType: 'BIEYANGHONG_REPAIR_FAILED',
      content: [
        '### 别样红简报授权修复未完成',
        `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
        `状态码：${reasonCode}`,
        '系统已停止本次尝试，未向其他门店写入任何会话。',
      ].join('\n'),
    }).catch(() => {})
  }
}

const startBieyanghongRepairChallenge = async (
  hotelId,
  trigger = 'MANUAL_PILOT',
  replaceActive = false,
  {
    notifyManager = true,
    challengeTtlMs,
    includeWorkspaceUrl = false,
  } = {},
) => {
  if (bieyanghongServerCookieModeEnabled) {
    throw new Error('BIEYANGHONG_SERVER_COOKIE_MODE')
  }
  if (trustedDeviceEnabled) {
    throw new Error('BIEYANGHONG_TRUSTED_DEVICE_MODE')
  }
  if (includeWorkspaceUrl && notifyManager) {
    throw new Error('BIEYANGHONG_WORKSPACE_MODE_INVALID')
  }
  if (!bieyanghongAssistedRepairReady()) return null
  const active = activeBieyanghongRepairsByHotel.get(hotelId)
  if (active) {
    if (!replaceActive) {
      return bieyanghongRepairChallengeStore
        .getByHash(active.tokenSha256)
    }
    revokeBieyanghongVncSession(active)
    await active.login?.close().catch(() => {})
    bieyanghongRepairChallengeStore.fail(
      active.tokenSha256,
      'BIEYANGHONG_REPAIR_CHALLENGE_REPLACED',
    )
    activeBieyanghongRepairsByHotel.delete(hotelId)
    process.stdout.write(
      `${JSON.stringify({
        event: 'BIEYANGHONG_REPAIR_CHALLENGE_REPLACED',
        hotelId,
        previousChallengeId: active.challengeId,
        trigger,
      })}\n`,
    )
  }
  const hotel = selectedHotel(hotelId)
  if (
    hotel.hotelCode !== BIEYANGHONG_REPAIR_PILOT_HOTEL_CODE
    || hotel.pmsSystemCode !== 'MEITUAN_BIEYANGHONG'
  ) return null

  const created = bieyanghongRepairChallengeStore.create({
    hotelId,
    hotelCode: hotel.hotelCode,
    hotelName: hotel.hotelName,
    challengeTtlMs,
  })
  const handle = {
    hotelId,
    tokenSha256: created.tokenSha256,
    challengeId: created.record.challengeId,
    login: null,
    vncSessionSha256: null,
    vncSessionExpiresAt: 0,
    vncViewerConnected: false,
    vncConnectionsUsed: 0,
    vncSocket: null,
    visualOperation: null,
    visualFrameLastAt: 0,
    finishing: false,
  }
  activeBieyanghongRepairsByHotel.set(hotelId, handle)
  try {
    bieyanghongRepairChallengeStore.setWaitingForCredentials(
      created.tokenSha256,
    )
    if (notifyManager) {
      const delivery = await deliverWeComRepairBotDirectMessage({
        hotelId,
        messageKey:
          `${hotelId}:BIEYANGHONG_REPAIR_REQUIRED:${created.record.challengeId}`,
        deliveryType: 'BIEYANGHONG_REPAIR_REQUIRED',
        content: [
          '### 001别样红简报需要管理员授权',
          `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
          '请由本次处理管理员点击一次性链接，直接在美团官方页面完成登录：',
          bieyanghongRepairLink(
            bieyanghongRepairPublicBaseUrl,
            created.token,
          ),
          '有效期10分钟，官方窗口最多启动2次；请勿转发或由多人同时操作。',
        ].join('\n'),
      })
      if (delivery.deliveredPartCount < 1) {
        throw new Error('BIEYANGHONG_REPAIR_NOTICE_NOT_DELIVERED')
      }
    }
    process.stdout.write(
      `${JSON.stringify({
        event: 'BIEYANGHONG_REPAIR_CHALLENGE_STARTED',
        hotelId,
        trigger,
        expiresAt: created.record.expiresAt,
      })}\n`,
    )
    return {
      ...created.record,
      ...(includeWorkspaceUrl
        ? {
            workspaceUrl: bieyanghongRepairLink(
              bieyanghongRepairPublicBaseUrl,
              created.token,
            ),
          }
        : {}),
    }
  } catch (error) {
    const reasonCode = safeBieyanghongRepairReason(error)
    revokeBieyanghongVncSession(handle)
    await handle.login?.close().catch(() => {})
    activeBieyanghongRepairsByHotel.delete(hotelId)
    bieyanghongRepairChallengeStore.fail(created.tokenSha256, reasonCode)
    process.stderr.write(
      `${JSON.stringify({
        event: 'BIEYANGHONG_REPAIR_CHALLENGE_FAILED',
        hotelId,
        trigger,
        reasonCode,
      })}\n`,
    )
    throw new Error(reasonCode)
  }
}

const processBieyanghongRepairCodeRequest = ({
  token,
  phone: inputPhone,
}) => {
  let phone = inputPhone
  const requested = bieyanghongRepairChallengeStore.requestCode(token, {
    phone,
  })
  phone = null
  const challenge = bieyanghongRepairChallengeStore.getInternalByHash(
    requested.tokenSha256,
  )
  const handle = activeBieyanghongRepairsByHotel.get(challenge.hotelId)
  if (!handle || handle.tokenSha256 !== requested.tokenSha256) {
    requested.credentials.phone = ''
    bieyanghongRepairChallengeStore.fail(
      requested.tokenSha256,
      'BIEYANGHONG_REPAIR_SESSION_UNAVAILABLE',
    )
    throw new Error('BIEYANGHONG_REPAIR_SESSION_UNAVAILABLE')
  }
  process.stdout.write(
    `${JSON.stringify({
      event: 'BIEYANGHONG_REPAIR_CODE_REQUEST_STARTED',
      hotelId: challenge.hotelId,
      challengeId: challenge.challengeId,
      credentialRequest: challenge.credentialRequestsUsed,
    })}\n`,
  )
  void (async () => {
    let credentials = requested.credentials
    try {
      handle.login = await startBieyanghongAssistedLogin({
        profileRoot: bieyanghongProfileDirectoryFor(challenge.hotelId, challenge.hotelCode),
        phone: credentials.phone,
      })
      credentials.phone = ''
      credentials = null
      if (handle.login.alreadyAuthenticated) {
        await finishBieyanghongRepair({
          hotelId: challenge.hotelId,
          tokenSha256: requested.tokenSha256,
          cookieHeader: handle.login.cookieHeader,
        })
        return
      }
      if (handle.login.interactiveVerificationRequired) {
        bieyanghongRepairChallengeStore
          .setWaitingForInteractiveVerification(
            requested.tokenSha256,
            handle.login.interactiveReasonCode,
          )
        process.stdout.write(
          `${JSON.stringify({
            event: 'BIEYANGHONG_INTERACTIVE_VERIFICATION_REQUIRED',
            hotelId: challenge.hotelId,
            challengeId: challenge.challengeId,
            reasonCode: handle.login.interactiveReasonCode,
          })}\n`,
        )
        return
      }
      bieyanghongRepairChallengeStore.setWaitingForCode(
        requested.tokenSha256,
      )
      process.stdout.write(
        `${JSON.stringify({
          event: 'BIEYANGHONG_REPAIR_CODE_REQUESTED',
          hotelId: challenge.hotelId,
          challengeId: challenge.challengeId,
        })}\n`,
      )
    } catch (error) {
      if (credentials) {
        credentials.phone = ''
        credentials = null
      }
      await handle.login?.close().catch(() => {})
      handle.login = null
      const reasonCode = safeBieyanghongRepairReason(error)
      process.stderr.write(
        `${JSON.stringify({
          event: 'BIEYANGHONG_REPAIR_CODE_REQUEST_FAILED',
          hotelId: challenge.hotelId,
          challengeId: challenge.challengeId,
          credentialRequest: challenge.credentialRequestsUsed,
          reasonCode,
        })}\n`,
      )
      const current = bieyanghongRepairChallengeStore.getInternalByHash(
        requested.tokenSha256,
      )
      if (
        reasonCode === 'BIEYANGHONG_LOGIN_ACCOUNT_REJECTED'
        && current
        && current.credentialRequestsUsed < current.maxCredentialRequests
      ) {
        bieyanghongRepairChallengeStore.setWaitingForCredentials(
          requested.tokenSha256,
          reasonCode,
        )
        return
      }
      activeBieyanghongRepairsByHotel.delete(challenge.hotelId)
      bieyanghongRepairChallengeStore.fail(
        requested.tokenSha256,
        reasonCode,
      )
      const hotel = selectedHotel(challenge.hotelId)
      await deliverWeComRepairBotDirectMessage({
        hotelId: challenge.hotelId,
        messageKey:
          `${challenge.hotelId}:BIEYANGHONG_REPAIR_CODE_REQUEST_FAILED:${challenge.challengeId}:${challenge.credentialRequestsUsed}`,
        deliveryType: 'BIEYANGHONG_REPAIR_FAILED',
        content: [
          '### 别样红管理员授权未完成',
          `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
          `状态码：${reasonCode}`,
          '系统已停止本次尝试，请等待新的授权链接。',
        ].join('\n'),
      }).catch(() => {})
    }
  })()
  return requested.record
}

const processBieyanghongOfficialLoginStart = ({ token }) => {
  const started = bieyanghongRepairChallengeStore.startOfficialLogin(token)
  const challenge = bieyanghongRepairChallengeStore.getInternalByHash(
    started.tokenSha256,
  )
  const handle = activeBieyanghongRepairsByHotel.get(challenge.hotelId)
  if (!handle || handle.tokenSha256 !== started.tokenSha256) {
    bieyanghongRepairChallengeStore.fail(
      started.tokenSha256,
      'BIEYANGHONG_REPAIR_SESSION_UNAVAILABLE',
    )
    throw new Error('BIEYANGHONG_REPAIR_SESSION_UNAVAILABLE')
  }
  process.stdout.write(
    `${JSON.stringify({
      event: 'BIEYANGHONG_OFFICIAL_LOGIN_WINDOW_STARTED',
      hotelId: challenge.hotelId,
      challengeId: challenge.challengeId,
      windowAttempt: challenge.credentialRequestsUsed,
    })}\n`,
  )
  void (async () => {
    try {
      revokeBieyanghongVncSession(handle)
      await handle.login?.close().catch(() => {})
      handle.login = bieyanghongRemoteDesktopConfig.enabled
        ? await startBieyanghongBrokeredLogin()
        : await startBieyanghongAssistedLogin({
            profileRoot: bieyanghongProfileDirectoryFor(challenge.hotelId, challenge.hotelCode),
            officialLogin: true,
            remoteDesktopConfig: bieyanghongRemoteDesktopConfig,
          })
      if (handle.login.alreadyAuthenticated) {
        await finishBieyanghongRepair({
          hotelId: challenge.hotelId,
          tokenSha256: started.tokenSha256,
          cookieHeader: handle.login.cookieHeader,
        })
        return
      }
      bieyanghongRepairChallengeStore.setWaitingForInteractiveVerification(
        started.tokenSha256,
        'BIEYANGHONG_OFFICIAL_LOGIN_REQUIRED',
      )
      process.stdout.write(
        `${JSON.stringify({
          event: 'BIEYANGHONG_OFFICIAL_LOGIN_WINDOW_READY',
          hotelId: challenge.hotelId,
          challengeId: challenge.challengeId,
        })}\n`,
      )
    } catch (error) {
      revokeBieyanghongVncSession(handle)
      await handle.login?.close().catch(() => {})
      handle.login = null
      const reasonCode = safeBieyanghongRepairReason(error)
      const current = bieyanghongRepairChallengeStore.getInternalByHash(
        started.tokenSha256,
      )
      process.stderr.write(
        `${JSON.stringify({
          event: 'BIEYANGHONG_OFFICIAL_LOGIN_WINDOW_FAILED',
          hotelId: challenge.hotelId,
          challengeId: challenge.challengeId,
          reasonCode,
        })}\n`,
      )
      if (
        current
        && current.credentialRequestsUsed < current.maxCredentialRequests
      ) {
        bieyanghongRepairChallengeStore.setWaitingForCredentials(
          started.tokenSha256,
          reasonCode,
        )
        return
      }
      activeBieyanghongRepairsByHotel.delete(challenge.hotelId)
      bieyanghongRepairChallengeStore.fail(started.tokenSha256, reasonCode)
    }
  })()
  return started.record
}

const bieyanghongInteractiveHandleFor = (token) => {
  const challenge = bieyanghongRepairChallengeStore.getInternal(token)
  if (!challenge) {
    throw new Error('BIEYANGHONG_REPAIR_CHALLENGE_NOT_FOUND')
  }
  if (challenge.status !== 'WAITING_FOR_INTERACTIVE_VERIFICATION') {
    throw new Error('BIEYANGHONG_INTERACTIVE_VERIFICATION_NOT_READY')
  }
  const handle = activeBieyanghongRepairsByHotel.get(challenge.hotelId)
  if (
    !handle
    || handle.tokenSha256 !== challenge.tokenSha256
    || !handle.login?.captureVisualState
    || !handle.login?.interactVisually
  ) {
    throw new Error('BIEYANGHONG_REPAIR_SESSION_UNAVAILABLE')
  }
  return { challenge, handle }
}

const queueBieyanghongVisualOperation = (handle, operation) => {
  const previous = handle.visualOperation ?? Promise.resolve()
  const current = previous.catch(() => {}).then(operation)
  handle.visualOperation = current
  return current.finally(() => {
    if (handle.visualOperation === current) handle.visualOperation = null
  })
}

const bieyanghongVncCookieValue = (request) => {
  const header = String(request.headers.cookie ?? '')
  if (!header || header.length > 4_096) return ''
  for (const segment of header.split(';')) {
    const separator = segment.indexOf('=')
    if (separator < 1) continue
    if (segment.slice(0, separator).trim() !== BIEYANGHONG_VNC_COOKIE) continue
    const value = segment.slice(separator + 1).trim()
    return /^[A-Za-z0-9_-]{40,96}$/u.test(value) ? value : ''
  }
  return ''
}

const bieyanghongVncHashMatches = (left, right) => {
  if (
    typeof left !== 'string'
    || typeof right !== 'string'
    || !/^[a-f0-9]{64}$/u.test(left)
    || !/^[a-f0-9]{64}$/u.test(right)
  ) return false
  return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'))
}

const revokeBieyanghongVncSession = (handle) => {
  if (!handle) return
  handle.vncSessionSha256 = null
  handle.vncSessionExpiresAt = 0
  handle.vncViewerConnected = false
  handle.vncConnectionsUsed = 0
  handle.vncSocket?.destroy()
  handle.vncSocket = null
}

const releaseBieyanghongVncViewer = (handle, socket) => {
  if (!handle || handle.vncSocket !== socket) return
  handle.vncViewerConnected = false
  handle.vncSocket = null
}

const bieyanghongRemoteDesktopHandleFor = (token) => {
  const challenge = bieyanghongRepairChallengeStore.getInternal(token)
  if (!challenge) {
    throw new Error('BIEYANGHONG_REPAIR_CHALLENGE_NOT_FOUND')
  }
  if (challenge.status !== 'WAITING_FOR_INTERACTIVE_VERIFICATION') {
    throw new Error('BIEYANGHONG_INTERACTIVE_VERIFICATION_NOT_READY')
  }
  const handle = activeBieyanghongRepairsByHotel.get(challenge.hotelId)
  if (
    !handle
    || handle.tokenSha256 !== challenge.tokenSha256
    || !handle.login?.remoteDesktop?.webSocketPort
    || !handle.login?.detectAuthentication
  ) {
    throw new Error('BIEYANGHONG_REMOTE_DESKTOP_SESSION_UNAVAILABLE')
  }
  return { challenge, handle }
}

const createBieyanghongVncSession = (token) => {
  const { challenge, handle } = bieyanghongRemoteDesktopHandleFor(token)
  const now = Date.now()
  const challengeExpiresAt = new Date(challenge.expiresAt).getTime()
  const expiresAt = Math.min(
    challengeExpiresAt,
    now + BIEYANGHONG_VNC_SESSION_TTL_MS,
  )
  if (!Number.isFinite(expiresAt) || expiresAt <= now + 1_000) {
    throw new Error('BIEYANGHONG_REPAIR_CHALLENGE_EXPIRED')
  }
  revokeBieyanghongVncSession(handle)
  let sessionToken = randomBytes(32).toString('base64url')
  handle.vncSessionSha256 = createHash('sha256')
    .update(sessionToken)
    .digest('hex')
  handle.vncSessionExpiresAt = expiresAt
  handle.vncConnectionsUsed = 0
  return {
    sessionToken,
    maxAgeSeconds: Math.max(1, Math.floor((expiresAt - now) / 1_000)),
    clear() {
      sessionToken = null
    },
  }
}

const bieyanghongVncHandleForRequest = (request) => {
  const cookieValue = bieyanghongVncCookieValue(request)
  if (!cookieValue) {
    throw new Error('BIEYANGHONG_REMOTE_DESKTOP_SESSION_REQUIRED')
  }
  const suppliedHash = createHash('sha256').update(cookieValue).digest('hex')
  const now = Date.now()
  for (const handle of activeBieyanghongRepairsByHotel.values()) {
    if (
      !bieyanghongVncHashMatches(handle.vncSessionSha256, suppliedHash)
      || handle.vncSessionExpiresAt <= now
      || !handle.login?.remoteDesktop?.webSocketPort
    ) continue
    const challenge = bieyanghongRepairChallengeStore.getInternalByHash(
      handle.tokenSha256,
    )
    if (
      challenge
      && challenge.hotelId === handle.hotelId
      && challenge.status === 'WAITING_FOR_INTERACTIVE_VERIFICATION'
    ) return { challenge, handle }
  }
  throw new Error('BIEYANGHONG_REMOTE_DESKTOP_SESSION_REQUIRED')
}

const processBieyanghongRemoteAuthenticationCheck = async (request) => {
  const { challenge, handle } = bieyanghongVncHandleForRequest(request)
  const result = await queueBieyanghongVisualOperation(
    handle,
    () => handle.login.detectAuthentication(),
  )
  if (!result.authenticated) {
    return { authenticationDetected: false, status: challenge.status }
  }
  revokeBieyanghongVncSession(handle)
  beginBieyanghongInteractiveFinish({
    challenge,
    handle,
    cookieHeader: result.cookieHeader,
  })
  result.cookieHeader = null
  return { authenticationDetected: true, status: 'VERIFYING' }
}

const beginBieyanghongInteractiveFinish = ({ challenge, handle, cookieHeader }) => {
  if (handle.finishing) return
  handle.finishing = true
  let scopedCookieHeader = cookieHeader
  void finishBieyanghongRepair({
    hotelId: challenge.hotelId,
    tokenSha256: challenge.tokenSha256,
    cookieHeader: scopedCookieHeader,
  }).finally(() => {
    scopedCookieHeader = null
  })
}

const captureBieyanghongInteractiveFrame = async (token) => {
  const { challenge, handle } = bieyanghongInteractiveHandleFor(token)
  const now = Date.now()
  if (now - handle.visualFrameLastAt < 750) {
    throw new Error('BIEYANGHONG_VISUAL_FRAME_RATE_LIMITED')
  }
  handle.visualFrameLastAt = now
  const result = await queueBieyanghongVisualOperation(
    handle,
    () => handle.login.captureVisualState(),
  )
  if (result.authenticated) {
    beginBieyanghongInteractiveFinish({
      challenge,
      handle,
      cookieHeader: result.cookieHeader,
    })
    result.cookieHeader = null
    return { authenticated: true, image: null }
  }
  return { authenticated: false, image: result.image }
}

const processBieyanghongInteractiveAction = async ({ token, input }) => {
  const { challenge, handle } = bieyanghongInteractiveHandleFor(token)
  const result = await queueBieyanghongVisualOperation(
    handle,
    () => handle.login.interactVisually(input),
  )
  if (result.authenticated) {
    beginBieyanghongInteractiveFinish({
      challenge,
      handle,
      cookieHeader: result.cookieHeader,
    })
    result.cookieHeader = null
  }
  return {
    accepted: true,
    authenticationDetected: result.authenticated,
  }
}

const processBieyanghongRepairSubmission = ({ token, code }) => {
  const submitted = bieyanghongRepairChallengeStore.submit(token, code)
  const challenge = bieyanghongRepairChallengeStore.getInternalByHash(
    submitted.tokenSha256,
  )
  const handle = activeBieyanghongRepairsByHotel.get(challenge.hotelId)
  if (!handle || handle.tokenSha256 !== submitted.tokenSha256) {
    bieyanghongRepairChallengeStore.fail(
      submitted.tokenSha256,
      'BIEYANGHONG_REPAIR_SESSION_UNAVAILABLE',
    )
    throw new Error('BIEYANGHONG_REPAIR_SESSION_UNAVAILABLE')
  }
  bieyanghongRepairChallengeStore.markVerifying(submitted.tokenSha256)
  process.stdout.write(
    `${JSON.stringify({
      event: 'BIEYANGHONG_REPAIR_CODE_SUBMITTED',
      hotelId: challenge.hotelId,
      challengeId: challenge.challengeId,
    })}\n`,
  )
  void (async () => {
    let answer = submitted.answer
    try {
      let timeoutId = null
      const result = await Promise.race([
        handle.login.submit(answer),
        new Promise((_, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error('BIEYANGHONG_REPAIR_SUBMISSION_TIMEOUT')),
            BIEYANGHONG_REPAIR_SUBMISSION_TIMEOUT_MS,
          )
          timeoutId.unref?.()
        }),
      ]).finally(() => {
        if (timeoutId) clearTimeout(timeoutId)
      })
      answer = null
      if (!result.authenticated) {
        if (
          result.reasonCode === 'BIEYANGHONG_SMS_CODE_REJECTED'
          && challenge.attemptsUsed < challenge.maxAttempts
        ) {
          bieyanghongRepairChallengeStore.setWaitingForCode(
            submitted.tokenSha256,
            result.reasonCode,
          )
          return
        }
        throw new Error(result.reasonCode)
      }
      await finishBieyanghongRepair({
        hotelId: challenge.hotelId,
        tokenSha256: submitted.tokenSha256,
        cookieHeader: result.cookieHeader,
      })
    } catch (error) {
      answer = null
      const reasonCode = safeBieyanghongRepairReason(error)
      await handle.login?.close().catch(() => {})
      activeBieyanghongRepairsByHotel.delete(challenge.hotelId)
      bieyanghongRepairChallengeStore.fail(
        submitted.tokenSha256,
        reasonCode,
      )
      const hotel = selectedHotel(challenge.hotelId)
      await deliverWeComRepairBotDirectMessage({
        hotelId: challenge.hotelId,
        messageKey:
          `${challenge.hotelId}:BIEYANGHONG_REPAIR_SUBMISSION_FAILED:${challenge.challengeId}:${challenge.attemptsUsed}`,
        deliveryType: 'BIEYANGHONG_REPAIR_FAILED',
        content: [
          '### 别样红短信授权未完成',
          `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
          `状态码：${reasonCode}`,
          '系统已停止本次尝试，请等待新的授权链接。',
        ].join('\n'),
      }).catch(() => {})
    }
  })()
  return submitted.record
}

const consumeWeComRepairBotMessage = (messageId) => {
  const normalizedMessageId = typeof messageId === 'string'
    ? messageId.trim()
    : ''
  if (!normalizedMessageId) {
    return { accepted: false, messageHash: null }
  }
  const now = Date.now()
  for (const [messageHash, seenAt] of seenWeComRepairBotMessageHashes) {
    if (now - seenAt > 60 * 60 * 1000) {
      seenWeComRepairBotMessageHashes.delete(messageHash)
    }
  }
  const messageHash = fingerprintWeComRepairBotValue(normalizedMessageId)
  if (seenWeComRepairBotMessageHashes.has(messageHash)) {
    return { accepted: false, messageHash }
  }
  seenWeComRepairBotMessageHashes.set(messageHash, now)
  while (seenWeComRepairBotMessageHashes.size > 1_000) {
    seenWeComRepairBotMessageHashes.delete(
      seenWeComRepairBotMessageHashes.keys().next().value,
    )
  }
  return { accepted: true, messageHash }
}

const YILIAN_WECOM_CREDENTIAL_ERRORS = new Set([
  'YILIAN_CREDENTIALS_REJECTED',
  'YILIAN_CREDENTIALS_REQUIRED',
  'YILIAN_CREDENTIALS_INVALID',
])

const currentPmsRepairIncidentForHotel = (hotel, now = new Date()) => {
  // This store's verified reports are tracked outside the formal snapshot stream.
  if (isZhuzhe016ShadowScope(hotel)) return null
  const trustedDeviceStatus = trustedDeviceEligible(hotel)
    ? trustedDeviceStoreFor(hotel).status(now)
    : trustedDeviceNotApplicableStatus(hotel)
  return pmsRepairIncidentFor({
    hotel,
    monitor: liveMonitorFor(hotel.hotelId),
    trustedDeviceStatus,
    now,
  })
}

const yilianWeComRecoveryPlan = (hotel, now = new Date()) => {
  const status = yilianRepairStatusFor(hotel.hotelId)
  if (!status.automationEnabled) {
    return {
      shouldRun: false,
      message: '驿联云后台自动恢复尚未启用，请联系系统管理员。',
    }
  }
  if (!status.credentialsConfigured) {
    return {
      shouldRun: false,
      message: '未配置本门店驿联云凭据，请先在备用修复后台安全更新。',
    }
  }
  const enabledSourceCount = (reportSourcesByHotel.get(hotel.hotelId) ?? [])
    .filter((source) => source.enabled).length
  if (enabledSourceCount !== 3) {
    return {
      shouldRun: false,
      message: '三个报表接口配置不完整，请先在备用修复后台核对。',
    }
  }
  if (YILIAN_WECOM_CREDENTIAL_ERRORS.has(status.lastErrorCode)) {
    return {
      shouldRun: false,
      message: '厂家已拒绝当前账号或密码，请先在备用修复后台更新凭据。',
    }
  }
  if (status.active) {
    return {
      shouldRun: false,
      message: '该门店已在后台恢复中，本次不会重复登录；请发送“状态”查看结果。',
    }
  }
  const statusRecord = yilianRepairStatusRecordFor(hotel.hotelId)
  if (
    statusRecord.weComResult?.pending
    && statusRecord.weComResult.state !== 'RUNNING'
    && statusRecord.weComResultOutbox.length
      >= YILIAN_WECOM_RESULT_OUTBOX_LIMIT
  ) {
    return {
      shouldRun: false,
      message: '历史恢复结果仍在等待企业微信送达，请稍后发送“状态”重试。',
    }
  }
  const incident = currentPmsRepairIncidentForHotel(hotel, now)
  if (!incident && !yilianInitialActivationPending(hotel, statusRecord)) {
    return {
      shouldRun: false,
      message: '当前PMS数据正常，无需重复登录；系统会继续自动监测。',
    }
  }
  const lastActivityAt = Date.parse(
    status.lastCompletedAt ?? status.lastAttemptAt ?? '',
  )
  const elapsed = Number.isFinite(lastActivityAt)
    ? now.getTime() - lastActivityAt
    : Number.POSITIVE_INFINITY
  if (Number.isFinite(elapsed) && elapsed < YILIAN_WECOM_REPAIR_COOLDOWN_MS) {
    if (status.state === 'SUCCEEDED') {
      return {
        shouldRun: false,
        message: `最近一次恢复已成功，接口 ${status.successfulSourceCount}/${status.sourceCount}${status.lastBusinessDate
          ? `，营业日 ${status.lastBusinessDate}`
          : ''}。无需重复登录。`,
      }
    }
    const waitMinutes = elapsed < 0
      ? 5
      : Math.max(
        1,
        Math.ceil(
          (YILIAN_WECOM_REPAIR_COOLDOWN_MS - elapsed) / 60_000,
        ),
      )
    return {
      shouldRun: false,
      message: `为避免连续登录触发厂家风控，请 ${waitMinutes} 分钟后重试。`,
    }
  }
  return {
    shouldRun: true,
    message: '已受理：正在后台自动重登并只读校验3个接口，无需登录修复后台。',
  }
}

const yilianWeComRecoveryResultContent = (hotel, status) => {
  if (status.state === 'SUCCEEDED') {
    return [
      `### ${hotel.hotelCode} 快速恢复成功`,
      `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
      `接口校验：${status.successfulSourceCount}/${status.sourceCount}`,
      ...(status.lastBusinessDate
        ? [`营业日：${status.lastBusinessDate}`]
        : []),
      '采集已恢复；本次仅更新会话与快照，未触发经营简报播报。',
    ].join('\n')
  }
  if (status.state === 'HUMAN_AUTHORIZATION_REQUIRED') {
    return [
      `### ${hotel.hotelCode} 需要厂家安全确认`,
      '驿联云要求短信、滑块或手机确认，此环节不能安全绕过。',
      `先在驿联云官网完成确认：${YILIAN_LOGIN_URL}`,
      `完成后回到企业微信发送“恢复 ${hotel.hotelCode}”，仍无需登录本系统。`,
      `状态码：${status.lastErrorCode ?? 'YILIAN_HUMAN_AUTHORIZATION_REQUIRED'}`,
    ].join('\n')
  }
  if (YILIAN_WECOM_CREDENTIAL_ERRORS.has(status.lastErrorCode)) {
    return [
      `### ${hotel.hotelCode} 快速恢复未完成`,
      '厂家拒绝了当前账号或密码，需要更新加密凭据。',
      `备用修复后台：${storeRepairConsoleUrlFor(hotel)}`,
      `状态码：${status.lastErrorCode}`,
    ].join('\n')
  }
  if (status.lastErrorCode === 'YILIAN_SNAPSHOT_PERSIST_FAILED') {
    return [
      `### ${hotel.hotelCode} 会话已恢复，快照保存待重试`,
      '新会话与接口配置已保留，但本次快照未能持久化；系统会自动重试，不会回退到旧会话。',
      `状态码：${status.lastErrorCode}`,
    ].join('\n')
  }
  return [
    `### ${hotel.hotelCode} 快速恢复未完成`,
    '后台已停止本次尝试，旧令牌和接口配置均已保留。',
    `状态码：${status.lastErrorCode ?? 'YILIAN_AUTO_REAUTH_FAILED'}`,
    `备用修复后台：${storeRepairConsoleUrlFor(hotel)}`,
  ].join('\n')
}

const flushYilianWeComResult = async (
  hotelId,
  requestedOperationIdSha256 = null,
) => {
  const initialRecord = yilianRepairStatusRecordFor(hotelId)
  const result = requestedOperationIdSha256
    ? yilianWeComResultForOperation(
      initialRecord,
      requestedOperationIdSha256,
    )
    : yilianWeComResultsForRecord(initialRecord).find((candidate) =>
      candidate.pending
      && candidate.state !== 'RUNNING'
      && candidate.requesterSha256) ?? null
  if (
    !result?.pending
    || result.state === 'RUNNING'
    || !result.requesterSha256
  ) return false
  const deliveryLockKey = `${hotelId}:${result.operationIdSha256}`
  const running = activeYilianWeComResultDeliveriesByHotel.get(deliveryLockKey)
  if (running) return running
  const operation = (async () => {
    const hotel = hotels.find((candidate) => candidate.hotelId === hotelId)
    if (!hotel || !weComRepairBotReady()) return false

    let currentResult = yilianWeComResultForOperation(
      yilianRepairStatusRecordFor(hotelId),
      result.operationIdSha256,
    )
    if (!currentResult?.pending || currentResult.state === 'RUNNING') {
      return false
    }
    const deadLetter = (deliveryFailureCode) => {
      updateYilianWeComResultForOperation(
        hotelId,
        currentResult.operationIdSha256,
        (candidate) => ({
          ...candidate,
          pending: false,
          deliveryState: 'DEAD_LETTER',
          deliveryFailureCode,
        }),
      )
      process.stderr.write(`${JSON.stringify({
        event: 'WECOM_YILIAN_REPAIR_RESULT_DEAD_LETTERED',
        hotelId,
        operationIdSha256: currentResult.operationIdSha256.slice(0, 16),
        reasonCode: deliveryFailureCode,
      })}\n`)
      return false
    }
    const currentRecipientSha256s = new Set(
      weComRepairBotActionRecipientsForHotel(hotelId)
        .map(fingerprintWeComRepairBotValue),
    )
    if (!currentRecipientSha256s.has(currentResult.requesterSha256)) {
      return deadLetter('WECOM_REPAIR_RESULT_RECIPIENT_REVOKED')
    }
    const completedAttempt = currentResult.deliveryAttempt
    const messageKeyForAttempt = (attempt) =>
      `${hotelId}:YILIAN_WECOM_REPAIR_RESULT_V1:${currentResult.operationIdSha256}:${currentResult.state}:${attempt}`
    const prior = completedAttempt > 0
      ? weComDeliveriesByKey.get(messageKeyForAttempt(completedAttempt))
      : null
    if (['DELIVERED', 'PARTIAL'].includes(prior?.deliveryStatus)) {
      updateYilianWeComResultForOperation(
        hotelId,
        currentResult.operationIdSha256,
        (candidate) => ({
          ...candidate,
          pending: false,
          deliveryState: 'DELIVERED',
          deliveryFailureCode: null,
        }),
      )
      return true
    }
    const lastDeliveryAttemptAt = Date.parse(
      currentResult.lastDeliveryAttemptAt ?? '',
    )
    if (
      Number.isFinite(lastDeliveryAttemptAt)
      && Date.now() - lastDeliveryAttemptAt < YILIAN_WECOM_RESULT_RETRY_MS
    ) return false
    if (completedAttempt >= 20) {
      return deadLetter('WECOM_REPAIR_RESULT_DELIVERY_EXHAUSTED')
    }
    const deliveryAttempt = completedAttempt + 1
    const messageKey = messageKeyForAttempt(deliveryAttempt)
    const updatedRecord = updateYilianWeComResultForOperation(
      hotelId,
      currentResult.operationIdSha256,
      (candidate) => ({
        ...candidate,
        deliveryAttempt,
        deliveryState: 'PENDING',
        deliveryFailureCode: null,
        lastDeliveryAttemptAt: new Date().toISOString(),
      }),
    )
    currentResult = updatedRecord
      ? yilianWeComResultForOperation(
        updatedRecord,
        currentResult.operationIdSha256,
      )
      : null
    if (!currentResult?.pending) return false
    const delivery = await deliverWeComRepairBotDirectMessage({
      hotelId,
      messageKey,
      deliveryType: 'YILIAN_WECOM_REPAIR_RESULT',
      content: yilianWeComRecoveryResultContent(hotel, currentResult),
      businessDate: currentResult.lastBusinessDate,
      cutoffAt: currentResult.completedAt,
      recipientSha256s: [currentResult.requesterSha256],
      requireActionAuthorization: true,
    })
    const delivered = ['DELIVERED', 'PARTIAL'].includes(
      delivery.deliveryStatus,
    )
    if (delivered) {
      updateYilianWeComResultForOperation(
        hotelId,
        currentResult.operationIdSha256,
        (candidate) => ({
          ...candidate,
          pending: false,
          deliveryState: 'DELIVERED',
          deliveryFailureCode: null,
        }),
      )
    }
    return delivered
  })()
  activeYilianWeComResultDeliveriesByHotel.set(deliveryLockKey, operation)
  try {
    return await operation
  } finally {
    activeYilianWeComResultDeliveriesByHotel.delete(deliveryLockKey)
  }
}

const runYilianWeComRecovery = async ({
  hotel,
  messageHash,
  requesterSha256,
  actionSource,
}) => {
  const startedAt = new Date().toISOString()
  startYilianWeComResultOperation(hotel.hotelId, {
    operationIdSha256: messageHash,
    requesterSha256,
    pending: true,
    actionSource,
    startedAt,
    state: 'RUNNING',
    completedAt: null,
    lastErrorCode: null,
    lastBusinessDate: null,
    sourceCount: 0,
    successfulSourceCount: 0,
    deliveryAttempt: 0,
    lastDeliveryAttemptAt: null,
  })
  const recovery = startYilianCloudRecovery(
    hotel.hotelId,
    YILIAN_WECOM_REPAIR_TRIGGER,
    { notifyOnActionRequired: false },
  )
  let status
  try {
    status = await recovery
  } catch (error) {
    status = {
      ...yilianRepairStatusFor(hotel.hotelId),
      state: 'FAILED',
      lastErrorCode: safeYilianRepairReason(error),
    }
  }
  const completedAt = status.lastCompletedAt ?? new Date().toISOString()
  updateYilianWeComResultForOperation(
    hotel.hotelId,
    messageHash,
    (candidate) => ({
      ...candidate,
      state: status.state,
      completedAt,
      lastErrorCode: status.lastErrorCode,
      lastBusinessDate: status.lastBusinessDate,
      sourceCount: status.sourceCount,
      successfulSourceCount: status.successfulSourceCount,
      deliveryAttempt: 0,
      lastDeliveryAttemptAt: null,
    }),
  )
  const resultDelivered = await flushYilianWeComResult(
    hotel.hotelId,
    messageHash,
  )
    .catch(() => false)
  process.stdout.write(`${JSON.stringify({
    event: 'WECOM_YILIAN_REPAIR_COMPLETED',
    hotelId: hotel.hotelId,
    actionSource,
    messageSha256: messageHash,
    requesterSha256: requesterSha256.slice(0, 16),
    state: status.state,
    reasonCode: status.lastErrorCode,
    sourceCount: status.sourceCount,
    successfulSourceCount: status.successfulSourceCount,
    resultDelivered,
  })}\n`)
}

const scheduledYilianWeComResultTick = async () => {
  if (!weComRepairBotReady()) return
  const pendingResults = [...yilianRepairStatusesByHotel.entries()]
    .flatMap(([hotelId, status]) =>
      yilianWeComResultsForRecord(status)
        .filter((result) =>
          result.pending === true
          && result.state !== 'RUNNING')
        .map((result) => ({
          hotelId,
          operationIdSha256: result.operationIdSha256,
        })))
  await Promise.allSettled(
    pendingResults.map(({ hotelId, operationIdSha256 }) =>
      flushYilianWeComResult(hotelId, operationIdSha256)),
  )
}

const updateYilianWeComCardOperationState = (
  operationIdSha256,
  operationState,
) => {
  const matches = []
  for (const delivery of weComDeliveriesByKey.values()) {
    for (const part of delivery.parts ?? []) {
      if (
        part?.templateCardAction?.operationIdSha256 === operationIdSha256
      ) matches.push(part.templateCardAction)
    }
  }
  if (matches.length !== 1) {
    throw new Error('WECOM_REPAIR_BOT_CARD_OPERATION_INVALID')
  }
  const action = matches[0]
  const previousState = action.operationState
  action.operationState = operationState
  try {
    persistWeComDeliveries()
  } catch (error) {
    action.operationState = previousState
    throw error
  }
}

const scheduledYilianWeComCardOperationTick = () => {
  try {
    for (const delivery of weComDeliveriesByKey.values()) {
      if (
        delivery.deliveryType !== 'PMS_REPAIR_REQUIRED'
        || delivery.deliveryChannel !== 'WECOM_LONG_CONNECTION'
      ) continue
      for (const part of delivery.parts ?? []) {
        const action = part?.templateCardAction
        if (
          action?.version !== 1
          || action.status !== 'CONSUMED'
          || !['PENDING', 'RUNNING'].includes(action.operationState)
          || !/^[a-f0-9]{64}$/u.test(action.operationIdSha256 ?? '')
          || !/^[a-f0-9]{64}$/u.test(action.recipientSha256 ?? '')
        ) continue
        const hotel = hotels.find((candidate) =>
          candidate.hotelId === delivery.hotelId
          && candidate.pmsSystemCode === 'YILIAN_CLOUD')
        if (!hotel) continue
        const currentRecipientSha256s = new Set(
          weComRepairBotActionRecipientsForHotel(hotel.hotelId)
            .map(fingerprintWeComRepairBotValue),
        )
        if (!currentRecipientSha256s.has(action.recipientSha256)) {
          updateYilianWeComCardOperationState(
            action.operationIdSha256,
            'REVOKED',
          )
          continue
        }
        const status = yilianRepairStatusRecordFor(hotel.hotelId)
        const existingResult = yilianWeComResultForOperation(
          status,
          action.operationIdSha256,
        )
        if (existingResult) {
          const operationState = existingResult.state === 'RUNNING'
            ? 'RUNNING'
            : 'DONE'
          if (action.operationState !== operationState) {
            updateYilianWeComCardOperationState(
              action.operationIdSha256,
              operationState,
            )
          }
          continue
        }
        if (activeYilianRepairsByHotel.has(hotel.hotelId)) continue
        const incident = currentPmsRepairIncidentForHotel(hotel)
        if (!incident || incident.incidentId !== action.incidentId) {
          updateYilianWeComCardOperationState(
            action.operationIdSha256,
            'NOT_REQUIRED',
          )
          continue
        }
        const plan = yilianWeComRecoveryPlan(hotel)
        if (!plan.shouldRun) {
          updateYilianWeComCardOperationState(
            action.operationIdSha256,
            'NOT_REQUIRED',
          )
          continue
        }
        updateYilianWeComCardOperationState(
          action.operationIdSha256,
          'RUNNING',
        )
        const recovery = runYilianWeComRecovery({
          hotel,
          messageHash: action.operationIdSha256,
          requesterSha256: action.recipientSha256,
          actionSource: 'TEMPLATE_CARD',
        })
        void recovery.catch(() => {})
      }
    }
  } catch (error) {
    process.stderr.write(`${JSON.stringify({
      event: 'WECOM_YILIAN_CARD_OPERATION_TICK_FAILED',
      reasonCode: safeLuopanRepairReason(error),
    })}\n`)
  }
}

const authorizedYilianHotelForWeCom = (userId, hotelCode) => {
  const candidates = hotels.filter((candidate) =>
    candidate.hotelCode === hotelCode
    && candidate.pmsSystemCode === 'YILIAN_CLOUD'
    && weComRepairBotActionAuthorizedForHotel(userId, candidate.hotelId))
  return candidates.length === 1 ? candidates[0] : null
}

let repairApprovalOutbox = null
const flushRepairApprovals = () => {
  if (existsSync(deploymentSchedulerPausePath)) return
  void repairApprovalOutbox?.flush().catch(() => {
    process.stderr.write(`${JSON.stringify({ event: 'WECOM_REPAIR_APPROVAL_OUTBOX_FAILED' })}\n`)
  })
}
const reconcileCurrentRepairApprovals = (restarting = false) => {
  const next = reconcileRepairApprovals(weComRepairBotCredentials, new Date(), restarting)
  if (next !== weComRepairBotCredentials) commitRepairAdminCredentials(next)
}

const handleWeComRepairBotText = async (frame, replyText) => {
  const body = frame?.body
  const userId = typeof body?.from?.userid === 'string'
    ? body.from.userid.trim()
    : ''
  if (body?.chattype !== 'single' || !userId) {
    await replyText(frame, '请在与机器人的单聊中完成门店修复接手。')
    return
  }

  const consumed = consumeWeComRepairBotMessage(body?.msgid)
  if (!consumed.messageHash) {
    await replyText(frame, '消息格式无效，请重新发送。')
    return
  }
  if (!consumed.accepted) {
    await replyText(frame, '本条消息已接收，请勿重复提交。')
    return
  }

  const approvalCommand = parseRepairApprovalText(body?.text?.content)
  if (approvalCommand) {
    let message
    try {
      reconcileCurrentRepairApprovals()
      // Identity validation is also required for status and malformed commands.
      ownRepairApproval({ credentials: weComRepairBotCredentials, frame })
      if (approvalCommand.type === 'APPLY') {
        const result = submitRepairApproval({ credentials: weComRepairBotCredentials,
          frame, hotels, command: approvalCommand })
        if (result.credentials !== weComRepairBotCredentials) commitRepairAdminCredentials(result.credentials)
        message = `${result.duplicate ? '申请已登记，无需重复提交。' : '申请已登记，审批通过前不会授予权限。'}\n${repairApprovalStatusText(result.request, hotels)}`
      } else if (approvalCommand.type === 'CANCEL') {
        const next = cancelRepairApproval({ credentials: weComRepairBotCredentials, frame })
        message = next === weComRepairBotCredentials ? '当前没有待审批申请可取消。' : '待审批申请已取消，旧卡片不再授权。可重新发送“申请 003 你的姓名”。'
        if (next !== weComRepairBotCredentials) commitRepairAdminCredentials(next)
      } else if (approvalCommand.type === 'STATUS') {
        message = repairApprovalStatusText(ownRepairApproval({ credentials: weComRepairBotCredentials, frame }), hotels)
      } else message = '请发送“申请 003 你的姓名”；一次申请多店可发送“申请 003,005 你的姓名”。也可发送“申请状态”或“取消申请”。'
    } catch (error) { message = repairApprovalErrorText(error) }
    // Persist first; network failures do not roll back or replay the application.
    flushRepairApprovals()
    await replyText(frame, message)
    return
  }

  const activation = activateWeComRepairAdmin(frame)
  if (activation) {
    await replyText(frame, activation)
    return
  }

  const opsReply = operations.mobile(frame)
  if (opsReply !== null) {
    await replyText(frame, opsReply)
    return
  }
  const command = parseWeComRepairBotText(body?.text?.content)
  if (/^激活(?:\s|$)/u.test(String(body?.text?.content ?? '').trim())) {
    let message
    try {
      const result = registerRepairAdmin({ credentials: weComRepairBotCredentials, frame })
      if (result.credentials !== weComRepairBotCredentials) commitRepairAdminCredentials(result.credentials)
      message = result.status === 'ACTIVE'
        ? '你的账号已绑定，无需重复激活。发送“状态”可查看负责门店的待处理任务。'
        : result.status === 'PREAUTHORIZED'
          ? '已有预授权，但本次尚未完成激活。请管理员核对企业身份和授权配置，未新增权限。'
          : result.status === 'APPROVAL_PENDING'
            ? '你已有企微待审批申请，无需重复登记。请发送“申请状态”查看进度。'
            : '已自动识别你的企微账号并登记到待授权名单，目前还没有门店权限。请管理员进入“人员与权限 → 企微管理与审批 → 待授权人员”，选择你并勾选门店批准；无需输入账号或配对码。批准后发送“状态”即可查看。未填写姓名可再发送“激活 你的姓名”。'
    } catch (error) {
      message = ({
        WECOM_REPAIR_ADMIN_MEMBER_REVOKED: '你的修复权限已撤销，请联系平台管理员核对人员状态，不能重新激活。',
        WECOM_REPAIR_ADMIN_REGISTRATION_IDENTITY_INVALID: '无法核验本条消息身份，请在本企业正确机器人的单聊中重新发送“激活”。',
        WECOM_REPAIR_ADMIN_REGISTRATION_INVALID: '请发送“激活”或“激活 你的姓名”，不需要填写账号。',
        WECOM_REPAIR_ADMIN_NAME_INVALID: '姓名格式不正确，请发送“激活”或“激活 你的真实姓名”（最多60字）。',
        WECOM_REPAIR_ADMIN_REGISTRATION_CAPACITY_REACHED: '待授权名单已满，请联系平台管理员处理。',
      })[error?.message] ?? '登记未完成，请稍后重新发送“激活”；本次不会新增权限。'
    }
    await replyText(frame, message)
    return
  }
  if (command.type === 'PAIR') {
    try {
      if (!weComRepairBotCredentials) {
        throw new Error('WECOM_REPAIR_BOT_CREDENTIALS_REQUIRED')
      }
      if (weComRepairBotCredentials.userProfiles?.[userId]?.revokedAt) {
        throw new Error('WECOM_REPAIR_ADMIN_MEMBER_REVOKED')
      }
      const pairing = weComRepairBotPairingStore.submit({
        pairingCode: command.pairingCode,
        userId,
      })
      const existingAllowedUserIds = weComRepairBotCredentials.allowedUserIds
      let allowedUserIds = existingAllowedUserIds
      let hotelAllowedUserIds = {
        ...weComRepairBotCredentials.hotelAllowedUserIds,
      }
      let userProfiles = weComRepairBotCredentials.userProfiles
      let reply
      if (pairing.scope?.type === 'HOTELS') {
        const candidate = bindRepairAdminToHotels({
          credentials: weComRepairBotCredentials, userId: pairing.userId,
          hotelIds: pairing.scope.hotelIds, displayName: pairing.scope.displayName,
          role: pairing.scope.role, hotels,
        })
        hotelAllowedUserIds = candidate.hotelAllowedUserIds
        userProfiles = candidate.userProfiles
        const labels = hotels.filter((h) => pairing.scope.hotelIds.includes(h.hotelId))
          .map((h) => `${h.hotelCode} ${h.hotelName}`).join('、')
        reply = `绑定成功。你已获授权处理 ${labels}（共${pairing.scope.hotelIds.length}家门店）。发送“状态”可查看负责门店的待处理任务。`
      } else if (pairing.scope?.type === 'HOTEL') {
        const hotel = hotels.find((candidate) =>
          candidate.hotelId === pairing.scope.hotelId)
        if (!hotel) {
          throw new Error('WECOM_REPAIR_BOT_PAIRING_HOTEL_INVALID')
        }
        const existingHotelUserIds = hotelAllowedUserIds[hotel.hotelId] ?? []
        const hotelUserIds = existingHotelUserIds.includes(pairing.userId)
          ? existingHotelUserIds
          : [...existingHotelUserIds, pairing.userId]
        if (hotelUserIds.length > WECOM_REPAIR_BOT_MAX_STORE_USERS) {
          throw new Error('WECOM_REPAIR_BOT_PAIRING_LIMIT_REACHED')
        }
        hotelAllowedUserIds = {
          ...hotelAllowedUserIds,
          [hotel.hotelId]: hotelUserIds,
        }
        reply = `绑定成功。你已获授权处理 ${hotel.hotelCode} ${hotel.hotelName}；该门店当前已绑定${hotelUserIds.length}名管理人员。发送“状态”可查看该门店待处理修复任务。`
      } else {
        allowedUserIds = existingAllowedUserIds.includes(pairing.userId)
          ? existingAllowedUserIds
          : [...existingAllowedUserIds, pairing.userId]
        if (allowedUserIds.length > WECOM_REPAIR_BOT_MAX_ALLOWED_USERS) {
          throw new Error('WECOM_REPAIR_BOT_PAIRING_LIMIT_REACHED')
        }
        reply = weComRepairBotConfig.allowGlobalRepairActions
          ? `绑定成功。当前已绑定${allowedUserIds.length}/2名全局接收人，并已显式允许处理所有门店修复任务。发送“状态”可查看待处理任务。`
          : `绑定成功。当前已绑定${allowedUserIds.length}/2名全局接收人；默认仅接收通知，需由平台管理员显式开启跨门店处理权限。`
      }
      if (userProfiles?.[pairing.userId]?.pendingHotelIds?.length) {
        userProfiles = { ...userProfiles, [pairing.userId]: {
          ...userProfiles[pairing.userId], pendingHotelIds: [],
        } }
      }
      const nextCredentials = normalizeWeComRepairBotCredentials({
        ...weComRepairBotCredentials,
        allowedUserIds,
        hotelAllowedUserIds,
        userProfiles,
      })
      const allowedUserIdSha256s = nextCredentials.allowedUserIds
        .map(fingerprintWeComRepairBotValue)
      const nextConfig = {
        ...weComRepairBotConfig,
        rowVersion: weComRepairBotConfig.rowVersion + 1,
        allowedUserIdSha256: allowedUserIdSha256s[0] ?? null,
        allowedUserIdSha256s,
        hotelAllowedUserIdSha256s:
          weComRepairBotHotelUserFingerprints(hotelAllowedUserIds),
        updatedAt: new Date().toISOString(),
      }
      try {
        commitWeComRepairBotState({
          credentials: nextCredentials,
          config: nextConfig,
        })
      } catch {
        throw new Error('WECOM_REPAIR_BOT_PAIRING_PERSIST_FAILED')
      }
      await replyText(
        frame,
        reply,
      )
    } catch (error) {
      await replyText(
        frame,
        error?.message === 'WECOM_REPAIR_BOT_PAIRING_LIMIT_REACHED'
          || error?.message === 'WECOM_REPAIR_ADMIN_CAPACITY_REACHED'
          ? '该门店绑定人员已达到安全上限。'
          : error?.message === 'WECOM_REPAIR_ADMIN_MEMBER_REVOKED'
            ? '该账号的修复权限已撤销，请联系平台管理员核对人员状态。'
          : error?.message === 'WECOM_REPAIR_BOT_PAIRING_PERSIST_FAILED'
            ? '绑定信息保存失败，请在后台重新生成配对码后重试。'
          : '配对码无效或已过期，请在后台重新生成。',
      )
    }
    return
  }

  const globalAllowedUserIds = weComRepairBotCredentials?.allowedUserIds ?? []
  const hotelAllowedUserIds =
    weComRepairBotCredentials?.hotelAllowedUserIds ?? {}
  const userHotelIds = Object.entries(hotelAllowedUserIds)
    .filter(([, userIds]) => userIds.includes(userId))
    .map(([hotelId]) => hotelId)
  if (!globalAllowedUserIds.includes(userId) && userHotelIds.length === 0) {
    await replyText(frame, weComRepairBotCredentials?.userProfiles?.[userId]?.revokedAt
      ? '你的修复权限已撤销，请联系平台管理员核对人员状态。'
      : weComRepairBotCredentials?.bindingApproval?.enabled
        ? '当前账号尚未绑定。请发送“申请 003 你的姓名”（将003换为负责门店编号）；管理员会在企微收到审批卡片，同意后自动绑定。多店示例：“申请 003,005 你的姓名”。也可使用已有预授权或备用配对码。'
        : '当前账号尚未获得门店权限。发送“激活 你的姓名”即可自动登记账号，管理员在“人员与权限 → 企微管理与审批 → 待授权人员”中选择门店批准，无需手填账号或配对码。')
    return
  }

  if (String(body?.text?.content ?? '').trim() === '激活') {
    await replyText(frame, '你的账号已绑定，无需重复激活。发送“状态”可查看负责门店的待处理任务。')
    return
  }

  if (command.type === 'MOBILE_REPAIR' || command.type === 'YILIAN_REPAIR'
    && hotels.some(hotel => hotel.hotelCode === command.hotelCode && isGoldenSwanHotel(hotel)
      && weComRepairBotActionAuthorizedForHotel(userId, hotel.hotelId))) {
    const matches = hotels.filter(candidate => candidate.hotelCode === command.hotelCode && isGoldenSwanHotel(candidate)
      && weComRepairBotActionAuthorizedForHotel(userId, candidate.hotelId))
    const hotel = matches.length === 1 ? matches[0] : null
    if (!hotel) {
      await replyText(frame, '当前账号未获该门店的手机修复权限。'); return
    }
    try {
      const result = await notifyGoldenSwanMobileRepair(hotel, {
        requesterSha256: fingerprintWeComRepairBotValue(userId), requestKey: consumed.messageHash,
      })
      await replyText(frame, goldenSwanWeComResultText(hotel.hotelCode, result))
    } catch (error) {
      await replyText(frame, error?.message === 'GOLDEN_SWAN_MOBILE_REPAIR_BUSY'
        ? '本店修复正在处理，请勿重复提交。'
        : '本次企微修复未能启动，请核对本店登录资料、门店绑定和机器人连接后重试。')
    }
    return
  }
  if (command.type === 'YILIAN_REPAIR') {
    const hotel = authorizedYilianHotelForWeCom(
      userId,
      command.hotelCode,
    )
    if (!hotel) {
      await replyText(
        frame,
        '未找到可由当前账号处理的驿联云门店。',
      )
      return
    }
    if (
      yilianWeComResultForOperation(
        yilianRepairStatusRecordFor(hotel.hotelId),
        consumed.messageHash,
      )
    ) {
      await replyText(frame, '本条恢复请求已经处理，请发送“状态”查看最新结果。')
      return
    }
    const plan = yilianWeComRecoveryPlan(hotel)
    const recovery = plan.shouldRun
      ? runYilianWeComRecovery({
        hotel,
        messageHash: consumed.messageHash,
        requesterSha256: fingerprintWeComRepairBotValue(userId),
        actionSource: 'TEXT_COMMAND',
      })
      : null
    if (recovery) void recovery.catch(() => {})
    await replyText(frame, plan.message)
    return
  }

  if (command.type === 'HELP') {
    const authorizedForUser = (hotelId) =>
      weComRepairBotActionAuthorizedForHotel(userId, hotelId)
    const activeCaptchaHotelIds = new Set(
      [...activeLuopanRepairsByHotel.values()]
        .filter((handle) => handle.channel === 'WECOM_LONG_CONNECTION')
        .map((handle) => handle.hotelId),
    )
    const visibleHotelIds = new Set([
      ...activeCaptchaHotelIds,
      ...briefingHealthAudits
        .filter((audit) =>
          ['PENDING', 'WAITING_CAPTCHA', 'REPAIRING', 'FAILED'].includes(
            audit.resolutionStatus,
          ))
        .filter((audit) => {
          const auditedAt = new Date(audit.auditedAt ?? '').getTime()
          return Number.isFinite(auditedAt)
            && Date.now() - auditedAt <= 48 * 60 * 60_000
        })
        .map((audit) => audit.hotelId),
    ])
    const pendingCodes = [...visibleHotelIds]
      .filter((hotelId) =>
        hotels.some((candidate) => candidate.hotelId === hotelId))
      .filter(authorizedForUser)
      .map((hotelId) => selectedHotel(hotelId).hotelCode)
      .sort()
    const captchaCodes = [...activeCaptchaHotelIds]
      .filter((hotelId) =>
        hotels.some((candidate) => candidate.hotelId === hotelId))
      .filter(authorizedForUser)
      .map((hotelId) => selectedHotel(hotelId).hotelCode)
      .sort()
    const statusLines = []
    if (pendingCodes.length > 0) {
      statusLines.push(`待处理门店：${pendingCodes.join('、')}。`)
    }
    if (captchaCodes.length > 0) {
      statusLines.push(
        `等待验证码：${captchaCodes.join('、')}。请发送“门店编号 验证码”。`,
      )
    } else if (pendingCodes.length > 0) {
      statusLines.push('驿联云门店可发送“恢复 门店编号”；罗盘门店按验证码提示处理。')
    }
    const yilianStatusLines = hotels
      .filter((hotel) =>
        hotel.pmsSystemCode === 'YILIAN_CLOUD'
        && authorizedForUser(hotel.hotelId))
      .map((hotel) => ({
        hotel,
        status: yilianRepairStatusFor(hotel.hotelId),
      }))
      .filter(({ status }) =>
        status.active
        || status.state !== 'IDLE'
        || status.lastErrorCode)
      .map(({ hotel, status }) => {
        if (status.active) return `${hotel.hotelCode}：恢复处理中。`
        if (status.state === 'SUCCEEDED') {
          return `${hotel.hotelCode}：最近恢复成功，接口 ${status.successfulSourceCount}/${status.sourceCount}${status.lastBusinessDate
            ? `，营业日 ${status.lastBusinessDate}`
            : ''}。`
        }
        if (status.state === 'HUMAN_AUTHORIZATION_REQUIRED') {
          return `${hotel.hotelCode}：等待厂家安全确认，完成后发送“恢复 ${hotel.hotelCode}”。`
        }
        return `${hotel.hotelCode}：恢复未完成，状态码 ${status.lastErrorCode ?? status.state}。`
      })
    statusLines.push(...yilianStatusLines)
    const goldenCodes = hotels.filter(hotel => isGoldenSwanHotel(hotel) && authorizedForUser(hotel.hotelId))
      .map(hotel => hotel.hotelCode)
    if (goldenCodes.length) statusLines.push(`金天鹅可发送“修复 ${goldenCodes[0]}”；确认失登后会私聊图片验证码，直接回复验证码即可，无需登录后台。`)
    await replyText(
      frame,
      statusLines.length > 0
        ? `已安全连接。${statusLines.join('')}`
        : '已安全连接，目前没有待处理的门店修复任务。',
    )
    return
  }

  let goldenCaptchaHotelId = null
  if (command.type === 'CAPTCHA_ONLY') {
    const waiting = goldenSwanWeComRepair.waitingFor(fingerprintWeComRepairBotValue(userId))
    if (waiting.length !== 1) {
      command.captcha = ''
      await replyText(frame, waiting.length > 1 ? '多家门店正在等待验证码，请回复“门店编号 验证码”。' : '当前没有已送达给你的金天鹅验证码；请先发送“修复017”，将017换为本店编号。')
      return
    }
    goldenCaptchaHotelId = waiting[0]
    command.hotelCode = selectedHotel(waiting[0]).hotelCode
    command.type = 'CAPTCHA'
  }
  if (command.type === 'CAPTCHA') {
    const goldenWaiting = goldenSwanWeComRepair.waitingFor(fingerprintWeComRepairBotValue(userId))
      .map(id => hotels.find(hotel => hotel.hotelId === id)).filter(Boolean)
    const luopanWaiting = hotels.filter(hotel => hotel.pmsSystemCode === 'LUOPAN_CLOUD'
      && activeLuopanRepairsByHotel.get(hotel.hotelId)?.channel === 'WECOM_LONG_CONNECTION'
      && weComRepairBotActionAuthorizedForHotel(userId, hotel.hotelId))
    const target = resolveGoldenSwanCaptchaTarget({ hotelCode: command.hotelCode, goldenHotelId: goldenCaptchaHotelId,
      goldenWaiting, luopanWaiting })
    if (target.kind === 'NONE' || target.kind === 'AMBIGUOUS') {
      command.captcha = ''
      await replyText(frame, target.kind === 'AMBIGUOUS' ? '门店编号对应多项验证码任务，请管理员核对授权范围后再处理。'
        : '当前没有已送达给你的待填验证码。请发送“修复' + command.hotelCode + '”重新检查。')
      return
    }
    if (target.kind === 'GOLDEN_SWAN') {
      try {
        const result = await goldenSwanWeComRepair.submit(target.hotelId, fingerprintWeComRepairBotValue(userId), command.captcha)
        await replyText(frame, goldenSwanWeComResultText(command.hotelCode, result))
      } catch {
        await replyText(frame, '本次验证码未被接收：可能已过期、未确认向你送达或正在验证。请发送“修复' + command.hotelCode + '”重新检查；本次未认定修复成功。')
      } finally { command.captcha = '' }
      return
    }
    if (!/^[A-Za-z0-9]{4,8}$/u.test(command.captcha)) {
      command.captcha = ''
      await replyText(frame, '罗盘验证码须为4至8位字母或数字，请按最新图片填写。')
      return
    }
    const hotel = hotels.find(hotel => hotel.hotelId === target.hotelId)
    const handle = hotel
      ? activeLuopanRepairsByHotel.get(hotel.hotelId)
      : null
    if (
      hotel
      && !weComRepairBotActionAuthorizedForHotel(userId, hotel.hotelId)
    ) {
      await replyText(frame, '当前账号未获该门店授权。')
      return
    }
    if (!hotel || !handle || handle.channel !== 'WECOM_LONG_CONNECTION') {
      await replyText(frame, '该门店当前没有等待填写的验证码。')
      return
    }
    try {
      processLuopanRepairSubmissionByHash({
        tokenSha256: handle.tokenSha256,
        captcha: command.captcha,
      })
      await replyText(frame, '验证码已提交，系统正在验证并恢复简报。')
    } catch {
      await replyText(frame, '验证码未被接收，可能已过期或次数已用完。')
    }
    return
  }

  await replyText(
    frame,
    '可发送“状态”查看待处理门店；金天鹅发送“修复017”，收到图片后直接回复验证码；驿联云发送“恢复015”；罗盘请回复“门店编号 验证码”。',
  )
}

const consumeYilianWeComTemplateCard = ({
  userId,
  taskId,
  eventKey,
  callbackMessageId,
  now = new Date(),
}) => {
  assertWeComDeliveryLedgerReady()
  const result = consumeWeComRepairTemplateCardAction({
    deliveries: weComDeliveriesByKey.values(),
    userId,
    taskId,
    eventKey,
    callbackMessageId,
    now,
    canRepairHotel: (hotelId) => {
      const hotel = hotels.find((candidate) =>
        candidate.hotelId === hotelId
        && candidate.pmsSystemCode === 'YILIAN_CLOUD')
      return Boolean(hotel)
        && weComRepairBotActionAuthorizedForHotel(userId, hotelId)
    },
    currentIncidentIdForHotel: (hotelId) => {
      const hotel = hotels.find((candidate) => candidate.hotelId === hotelId)
      return hotel
        ? currentPmsRepairIncidentForHotel(hotel, now)?.incidentId ?? null
        : null
    },
    lastSucceededAtForHotel: (hotelId) =>
      yilianRepairStatusRecordFor(hotelId).lastSucceededAt,
    persist: persistWeComDeliveries,
  })
  const hotel = result.hotelId
    ? hotels.find((candidate) => candidate.hotelId === result.hotelId) ?? null
    : null
  return { ...result, hotel }
}

const handleWeComRepairBotTemplateCard = async (
  frame,
  updateTemplateCard,
) => {
  const body = frame?.body
  const userId = typeof body?.from?.userid === 'string'
    ? body.from.userid.trim()
    : ''
  const eventKey = String(body?.event?.event_key ?? '')
  const taskId = String(body?.event?.task_id ?? '')
  if (taskId.startsWith('bind_')) {
    if (!/^[^\s\x00-\x1f\x7f]{1,128}$/u.test(userId) || !/^bind_[a-f0-9]{48}$/u.test(taskId)) return
    let title = '审批未完成', description
    try {
      reconcileCurrentRepairApprovals()
      const result = decideRepairApproval({ credentials: weComRepairBotCredentials, frame, hotels })
      // No await between current permission checks, grant and durable decision.
      if (result.changed) commitRepairAdminCredentials(result.credentials)
      title = { APPROVED: '已同意绑定', REJECTED: '已拒绝申请', CANCELLED: '申请已取消', EXPIRED: '申请已过期' }[result.request.status]
      description = `${result.changed ? '处理已保存。' : '本申请已处理，无需重复操作。'}\n${repairApprovalStatusText(result.request, hotels)}`
    } catch (error) { description = repairApprovalErrorText(error) }
    try {
      await updateTemplateCard(frame, { card_type: 'text_notice', task_id: taskId,
        main_title: { title, desc: description } }, userId ? [userId] : undefined)
    } catch {
      process.stderr.write(`${JSON.stringify({ event: 'WECOM_REPAIR_APPROVAL_CARD_ACK_FAILED' })}\n`)
    } finally { flushRepairApprovals() }
    return
  }
  if (
    (body?.chattype && body.chattype !== 'single')
    || !userId
    || !/^YILIAN_REPAIR_\d{3}$/u.test(eventKey)
    || !/^sfg_[a-f0-9]{48}$/u.test(taskId)
  ) {
    if (taskId) {
      await updateTemplateCard(frame, {
        card_type: 'text_notice',
        main_title: {
          title: '未能受理本次操作',
          desc: '卡片已失效，请在机器人单聊中发送“恢复 门店编号”。',
        },
        task_id: taskId,
      }, userId ? [userId] : undefined)
    }
    return
  }
  const consumed = consumeYilianWeComTemplateCard({
    userId,
    taskId,
    eventKey,
    callbackMessageId: body?.msgid,
  })
  if (consumed.status !== 'ACCEPTED') {
    const resultText = {
      ALREADY_CONSUMED: {
        title: '恢复请求已接收',
        desc: '无需重复点击；可发送“状态”查看最新结果。',
      },
      RESOLVED: {
        title: '该问题已恢复',
        desc: '当前PMS数据正常，本卡片不会再次触发登录。',
      },
      EXPIRED: {
        title: '卡片已过期',
        desc: '请在机器人单聊中发送“恢复 门店编号”。',
      },
      FORBIDDEN: {
        title: '当前账号无法处理',
        desc: '请使用本店管理员账号，或由平台管理员显式授权。',
      },
      INVALID: {
        title: '未能受理本次操作',
        desc: '卡片无效或未由系统签发，请发送“恢复 门店编号”。',
      },
    }[consumed.status]
    await updateTemplateCard(frame, {
      card_type: 'text_notice',
      main_title: resultText,
      task_id: taskId,
    }, [userId])
    return
  }
  const hotel = consumed.hotel
  const plan = yilianWeComRecoveryPlan(hotel)
  updateYilianWeComCardOperationState(
    consumed.messageHash,
    plan.shouldRun ? 'RUNNING' : 'NOT_REQUIRED',
  )
  const recovery = plan.shouldRun
    ? runYilianWeComRecovery({
      hotel,
      messageHash: consumed.messageHash,
      requesterSha256: fingerprintWeComRepairBotValue(userId),
      actionSource: 'TEMPLATE_CARD',
    })
    : null
  if (recovery) void recovery.catch(() => {})
  try {
    await updateTemplateCard(frame, {
      card_type: 'text_notice',
      main_title: {
        title: plan.shouldRun ? '后台恢复已受理' : '本次未重复发起恢复',
        desc: plan.message,
      },
      task_id: taskId,
    }, [userId])
  } catch (error) {
    process.stderr.write(`${JSON.stringify({
      event: 'WECOM_YILIAN_REPAIR_CARD_ACK_FAILED',
      hotelId: hotel.hotelId,
      reasonCode: safeLuopanRepairReason(error),
    })}\n`)
  }
}

const activateWeComRepairAdmin = (frame) => {
  const result = activatePreauthorizedRepairAdmin({
    credentials: weComRepairBotCredentials, frame, hotels,
  })
  if (!result.activated) return null
  // Persist before acknowledging activation; a failed write grants nothing in memory.
  commitRepairAdminCredentials(result.credentials)
  const labels = hotels.filter((h) => result.hotelIds.includes(h.hotelId))
    .map((h) => `${h.hotelCode} ${h.hotelName}`).join('、')
  return `自动绑定成功。你已获授权处理 ${labels}（共${result.hotelIds.length}家门店），无需配对码。发送“状态”可查看任务。`
}

weComRepairBotRuntime = createWeComRepairBotRuntime({
  canSendBindingMessage: (job) => repairApprovalOutbox?.allowed(job) === true,
  canSendToUser: (userId) => !weComRepairBotCredentials?.userProfiles?.[userId]?.revokedAt
    && ((weComRepairBotCredentials?.allowedUserIds ?? []).includes(userId)
      || Object.values(weComRepairBotCredentials?.hotelAllowedUserIds ?? {}).some((ids) => ids.includes(userId))),
  onTextMessage: handleWeComRepairBotText,
  onEnterChat: (frame) => activateWeComRepairAdmin(frame)
    ?? (weComRepairBotCredentials?.userProfiles?.[frame?.body?.from?.userid]?.revokedAt
      ? '你的修复权限已撤销，请联系平台管理员核对人员状态。'
      : weComRepairBotCredentials?.bindingApproval?.enabled
        ? '欢迎使用门店修复助手。新人员发送“申请 003 你的姓名”（多店用逗号分隔），由指定管理员在企微同意后自动绑定。发送“申请状态”查询进度。已有预授权可发送“激活”，也可使用备用绑定码；已绑定人员发送“状态”查看任务。'
        : '欢迎使用门店修复助手。新人员发送“激活 你的姓名”自动登记账号，管理员选择门店批准后即绑定，不需要手填账号或配对码。已有预授权会自动激活；已绑定人员发送“状态”查看任务。'),
  onTemplateCardEvent: handleWeComRepairBotTemplateCard,
})
// Failed persistence stops startup rather than replaying an ambiguous send.
reconcileCurrentRepairApprovals(true)
repairApprovalOutbox = createRepairApprovalOutbox({
  getCredentials: () => weComRepairBotCredentials, commit: commitRepairAdminCredentials,
  getHotels: () => hotels, runtime: () => weComRepairBotRuntime,
  enabled: () => weComRepairBotConfig.enabled && !shuttingDown,
})
weComRepairBotRuntime.configure({
  enabled: weComRepairBotConfig.enabled,
  credentials: weComRepairBotCredentials,
})

const expireLuopanRepairSessions = async () => {
  luopanRepairChallengeStore.cleanupExpired()
  for (const [hotelId, handle] of activeLuopanRepairsByHotel) {
    const challenge = luopanRepairChallengeStore.getInternalByHash(
      handle.tokenSha256,
    )
    if (!challenge || challenge.status === 'EXPIRED') {
      await handle.login?.close().catch(() => {})
      activeLuopanRepairsByHotel.delete(hotelId)
    }
  }
  bieyanghongRepairChallengeStore.cleanupExpired()
  for (const [hotelId, handle] of activeBieyanghongRepairsByHotel) {
    const challenge = bieyanghongRepairChallengeStore.getInternalByHash(
      handle.tokenSha256,
    )
    if (!challenge || challenge.status === 'EXPIRED') {
      revokeBieyanghongVncSession(handle)
      await handle.login?.close().catch(() => {})
      activeBieyanghongRepairsByHotel.delete(hotelId)
    }
  }
}

const briefingHealthAuditFor = (hotel, date, snapshotHourKey = null) =>
  auditBriefingStore({
    hotel,
    luopanConfig: luopanBrowserConfigRecordFor(hotel.hotelId),
    weComConfig: weComConfigFor(hotel.hotelId),
    snapshots: liveSnapshotStore[hotel.hotelId] ?? [],
    deliveries: [...weComDeliveriesByKey.values()],
    date,
    snapshotHourKey,
  })

const recordNightlyBriefingHealthAudit = ({ hotel, slot, date }) => {
  const auditId = `${hotel.hotelId}:${slot.auditKey}`
  const existing = briefingHealthAudits.find(
    (candidate) => candidate.auditId === auditId,
  )
  if (existing) return existing
  const audit = briefingHealthAuditFor(hotel, date, slot.snapshotHourKey)
  const record = upsertBriefingHealthAudit({
    auditId,
    auditKey: slot.auditKey,
    dateKey: slot.dateKey,
    hotelId: hotel.hotelId,
    hotelCode: hotel.hotelCode,
    status: audit.status,
    snapshotObservedAt: audit.snapshotObservedAt ?? null,
    todayRevenueDelivered: audit.todayRevenueDelivered ?? false,
    future14dDelivered: audit.future14dDelivered ?? false,
    auditedAt: date.toISOString(),
    resolutionStatus:
      ['HEALTHY', 'NOT_REQUIRED'].includes(audit.status)
        ? 'NOT_REQUIRED'
        : 'PENDING',
    repairKey: null,
    repairStartedAt: null,
    resolvedAt: null,
    reasonCode: null,
    updatedAt: date.toISOString(),
  })
  process.stdout.write(
    `${JSON.stringify({
      event: 'NIGHTLY_BRIEFING_HEALTH_AUDITED',
      hotelId: hotel.hotelId,
      auditKey: slot.auditKey,
      status: record.status,
      notificationSent: false,
    })}\n`,
  )
  return record
}

const repairNoticeChannelsFor = (hotel) => {
  const config = weComConfigFor(hotel.hotelId)
  const repairBotReady = weComRepairBotReady()
  const recipientCount = repairBotReady
    ? weComRepairBotRecipientsForHotel(
      weComRepairBotCredentials ?? {},
      hotel.hotelId,
    ).length
    : 0
  return selectWeComRepairNoticeChannels({
    repairBotReady,
    recipientCount,
    groupWebhookEnabled: config.groupRepairLinkEnabled,
    groupWebhookConfigured: config.webhookConfigured,
  })
}

const yilianQuickRepairTemplateCard = ({ hotel }) => ({
  card_type: 'button_interaction',
  main_title: {
    title: `${hotel.hotelCode} · ${hotel.hotelName}需要恢复`,
    desc: '无需登录网页；后台将自动重登并校验3个接口。',
  },
  button_list: [{
    text: '一键快速恢复',
    key: `YILIAN_REPAIR_${hotel.hotelCode}`,
    style: 1,
  }],
})

const planMorningRepairNoticeDeliveries = ({
  messageKey,
  channels,
}) => planWeComRepairNoticeDeliveries({
  messageKey,
  channels,
  deliveryForKey: (key) => weComDeliveriesByKey.get(key),
})

const planYilianCardDeliveryAttempt = (
  item,
  hotelId,
  now = new Date(),
) => {
  return planYilianRepairCardDelivery({
    messageKey: item.messageKey,
    deliveries: weComDeliveriesByKey.values(),
    now,
    retryMs: YILIAN_WECOM_CARD_DELIVERY_RETRY_MS,
    generationTtlMs: YILIAN_WECOM_CARD_TTL_MS,
    maxAttempts: YILIAN_WECOM_CARD_DELIVERY_MAX_ATTEMPTS,
    maxGenerations: YILIAN_WECOM_CARD_MAX_GENERATIONS,
    authorizedRecipientSha256s: new Set(
      weComRepairBotActionRecipientsForHotel(hotelId)
        .map(fingerprintWeComRepairBotValue),
    ),
  })
}

const deliverMorningRepairNotice = async ({
  hotel,
  auditRecord,
  deliveryType,
  content,
  messageKey = null,
  templateCard = null,
  plannedDeliveries = null,
}) => {
  const resolvedMessageKey = messageKey
    ?? `${hotel.hotelId}:${deliveryType}:${auditRecord.auditKey}`
  const availableChannels = repairNoticeChannelsFor(hotel)
  const channels = shouldFanOutWeComRepairNotice(deliveryType)
    ? availableChannels
    : availableChannels.slice(0, 1)
  if (channels.length === 0) {
    throw new Error('MORNING_REPAIR_NOTICE_NOT_CONFIGURED')
  }
  const plan = plannedDeliveries ?? planMorningRepairNoticeDeliveries({
    messageKey: resolvedMessageKey,
    channels,
  })
  const outcomes = await Promise.allSettled(plan.map((item) =>
    item.channel === 'WECOM_LONG_CONNECTION'
      ? deliverWeComRepairBotDirectMessage({
        hotelId: hotel.hotelId,
        messageKey: item.messageKey,
        deliveryType,
        content,
        templateCard,
        templateIncidentId: templateCard ? auditRecord.auditKey : null,
      })
      : deliverWeComAuditNotice({
        hotelId: hotel.hotelId,
        messageKey: item.messageKey,
        deliveryType,
        content,
       bodyPreview:
          `${deliveryType} · ${hotel.hotelCode} · ${auditRecord.status}`,
      })))
  const cardDeliveryIndex = templateCard
    ? plan.findIndex((item) => item.channel === 'WECOM_LONG_CONNECTION')
    : -1
  if (
    cardDeliveryIndex >= 0
    && (
      outcomes[cardDeliveryIndex]?.status !== 'fulfilled'
      || !yilianRepairCardDeliveryActive(
        outcomes[cardDeliveryIndex].value,
        new Date(),
      )
    )
  ) {
    process.stderr.write(`${JSON.stringify({
      event: 'YILIAN_WECOM_CARD_DELIVERY_FAILED',
      hotelId: hotel.hotelId,
      incidentId: auditRecord.auditKey,
    })}\n`)
  }
  const succeeded = outcomes.some((outcome) =>
    outcome.status === 'fulfilled'
    && ['DELIVERED', 'PARTIAL'].includes(
      outcome.value?.deliveryStatus,
    ))
  if (!succeeded) {
    throw new Error('MORNING_REPAIR_NOTICE_DELIVERY_FAILED')
  }
  return outcomes
}

const pmsRepairNoticeAvailableFor = (hotel) =>
  repairNoticeChannelsFor(hotel).length > 0

const scheduledPmsRepairAlertTick = async (now = new Date()) => {
  const attempts = hotels.map(async (hotel) => {
    if (!pmsRepairNoticeAvailableFor(hotel)) return null
    const incident = currentPmsRepairIncidentForHotel(hotel, now)
    if (!incident) return null
    const goldenReauth = isGoldenSwanHotel(hotel)
      && goldenSwanReauthSignatures.get(hotel.hotelId) === goldenSwanConfigSignature(hotel)
    if (goldenReauth && pmsLoginSecretFor(hotel.hotelId)?.authMode === 'PASSWORD') {
      try {
        const result = await notifyGoldenSwanMobileRepair(hotel)
        if (result?.deliveredCount > 0 || ['BUSY', 'COMPLETE', 'PARTIAL', 'ALREADY_DELIVERED'].includes(result?.state)) return result
      } catch { /* Keep a safe fallback notice when private delivery is unavailable. */ }
    }
    const providerLastErrorCode = hotel.pmsSystemCode === 'LUOPAN_CLOUD'
      ? luopanBrowserConfigRecordFor(hotel.hotelId).lastErrorCode
      : hotel.pmsSystemCode === 'YILIAN_CLOUD'
        ? yilianRepairStatusRecordFor(hotel.hotelId).lastErrorCode
        : goldenReauth ? pmsLoginSecretFor(hotel.hotelId)?.authMode === 'COOKIE'
          ? 'GOLDEN_SWAN_COOKIE_REAUTH_REQUIRED' : 'GOLDEN_SWAN_HUMAN_AUTHORIZATION_REQUIRED' : null
    const guidance = hotel.pmsSystemCode === 'YILIAN_CLOUD'
      ? yilianPmsRepairGuidance(
        providerLastErrorCode,
        hotel.hotelCode,
      )
      : null
    const weComQuickRecoveryReady =
      guidance?.weComQuickRecoveryAvailable === true
      && weComRepairBotReady()
      && weComRepairBotActionRecipientsForHotel(hotel.hotelId).length > 0
    const templateCard = weComQuickRecoveryReady
      ? yilianQuickRepairTemplateCard({ hotel })
      : null
    const messageKey = pmsRepairNoticeMessageKey({
      hotel,
      incident,
      providerLastErrorCode,
    })
    const baseDeliveryPlan = planMorningRepairNoticeDeliveries({
      messageKey,
      channels: repairNoticeChannelsFor(hotel),
    })
    const deliveryPlan = baseDeliveryPlan.flatMap((item) => {
      if (item.channel === 'WECOM_LONG_CONNECTION' && templateCard) {
        const cardAttempt = planYilianCardDeliveryAttempt(
          item,
          hotel.hotelId,
          now,
        )
        return cardAttempt.due
          ? [{ ...item, messageKey: cardAttempt.messageKey }]
          : []
      }
      return weComDeliveriesByKey.has(item.messageKey) ? [] : [item]
    })
    if (deliveryPlan.length === 0) return null
    try {
      return await deliverMorningRepairNotice({
        hotel,
        auditRecord: {
          auditKey: incident.incidentId,
          status: 'PMS_REPAIR_REQUIRED',
        },
        messageKey,
        deliveryType: 'PMS_REPAIR_REQUIRED',
        templateCard,
        plannedDeliveries: deliveryPlan,
        content: pmsRepairNoticeContent({
          hotel,
          incident,
          publicOrigin: trustedDevicePublicOrigin,
          providerLastErrorCode,
          weComQuickRecoveryReady,
          sourceSummary: isGoldenSwanHotel(hotel) ? (liveSnapshotStore[hotel.hotelId] ?? []).at(-1)?.sources : null,
        }),
      })
    } catch (error) {
      process.stderr.write(`${JSON.stringify({
        event: 'PMS_REPAIR_NOTICE_SKIPPED',
        hotelId: hotel.hotelId,
        reasonCode:
          typeof error?.message === 'string'
            ? safeLuopanRepairReason(error.message)
            : 'PMS_REPAIR_NOTICE_FAILED_CLOSED',
      })}\n`)
      return null
    }
  })
  return Promise.allSettled(attempts)
}

const repairNightlyBriefingHealthAudit = async ({
  hotel,
  auditRecord,
  repairSlot,
}) => {
  updateBriefingHealthAudit(auditRecord.auditId, {
    repairKey: repairSlot.repairKey,
    repairStartedAt: new Date().toISOString(),
    resolutionStatus: 'REPAIRING',
    reasonCode: null,
  })
  try {
    if (auditRecord.status === 'REAUTH_REQUIRED') {
      if (
        hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
        && bieyanghongServerCookieModeEnabled
      ) {
        updateBriefingHealthAudit(auditRecord.auditId, {
          resolutionStatus: 'WAITING_COOKIE_UPDATE',
          reasonCode: 'BIEYANGHONG_COOKIE_UPDATE_REQUIRED',
        })
        return
      }
      if (hotel.pmsSystemCode === 'YILIAN_CLOUD') {
        const recovery = await startYilianCloudRecovery(
          hotel.hotelId,
          'DAILY_07_30_REPAIR',
        )
        if (recovery.state === 'HUMAN_AUTHORIZATION_REQUIRED') {
          updateBriefingHealthAudit(auditRecord.auditId, {
            resolutionStatus: 'WAITING_CAPTCHA',
            reasonCode: 'YILIAN_REPAIR_WAITING_HUMAN_AUTHORIZATION',
          })
          return
        }
        if (recovery.state !== 'SUCCEEDED') {
          throw new Error(
            recovery.lastErrorCode ?? 'YILIAN_AUTO_REAUTH_FAILED',
          )
        }
        // The cloud repair never broadcasts. Continue into the normal
        // collection-and-delivery path so the morning audit is only marked
        // resolved after both briefings are confirmed delivered.
      } else {
        const bieyanghongPilot =
          hotel.hotelCode === BIEYANGHONG_REPAIR_PILOT_HOTEL_CODE
          && hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
        const challenge = bieyanghongPilot
          ? await startBieyanghongRepairChallenge(
            hotel.hotelId,
            'DAILY_07_30_REPAIR',
          )
          : await startLuopanRepairChallenge(
            hotel.hotelId,
            'DAILY_07_30_REPAIR',
          )
        if (!challenge) {
          throw new Error(
            bieyanghongPilot
              ? 'BIEYANGHONG_REPAIR_NOT_STARTED'
              : 'LUOPAN_REPAIR_NOT_STARTED',
          )
        }
        updateBriefingHealthAudit(auditRecord.auditId, {
          resolutionStatus: 'WAITING_CAPTCHA',
          reasonCode: bieyanghongPilot
            ? 'BIEYANGHONG_REPAIR_WAITING_MANAGER_AUTHORIZATION'
            : 'LUOPAN_REPAIR_WAITING_CAPTCHA',
        })
        return
      }
    }
    if (
      auditRecord.status === 'COLLECTION_DISABLED'
      || auditRecord.status === 'DELIVERY_DISABLED'
    ) {
      throw new Error(`${auditRecord.status}_MANUAL_CONFIGURATION_REQUIRED`)
    }

    const collection = await collectLiveFor(hotel.hotelId)
    const today = await deliverWeComSnapshot({
      hotelId: hotel.hotelId,
      snapshot: collection.snapshot,
      messageKey:
        `${hotel.hotelId}:DAILY_MORNING_RECOVERY:${auditRecord.auditKey}:${collection.snapshot.collectionRunId}:TODAY`,
      messagePrefix: '凌晨自检修复补发',
      deliveryType: 'TODAY_REVENUE',
    })
    const future = await deliverWeComSnapshot({
      hotelId: hotel.hotelId,
      snapshot: collection.snapshot,
      messageKey:
        `${hotel.hotelId}:DAILY_MORNING_RECOVERY:${auditRecord.auditKey}:${collection.snapshot.collectionRunId}:FUTURE_14D_V1`,
      messagePrefix: '凌晨自检修复补发',
      deliveryType: 'FUTURE_14D',
      payloadFactory: ({ hotel: selected, snapshot: current }) =>
        futureBookingPayloads({
          hotel: selected,
          snapshot: current,
          messagePrefix: '凌晨自检修复补发',
        }),
    })
    if (
      today.deliveryStatus !== 'DELIVERED'
      || future.deliveryStatus !== 'DELIVERED'
    ) {
      throw new Error('MORNING_REPAIR_DELIVERY_NOT_CONFIRMED')
    }
    updateBriefingHealthAudit(auditRecord.auditId, {
      resolutionStatus: 'RESOLVED',
      resolvedAt: new Date().toISOString(),
      reasonCode: 'MORNING_REPAIR_VERIFIED',
    })
    await deliverMorningRepairNotice({
      hotel,
      auditRecord,
      deliveryType: 'DAILY_MORNING_REPAIR_COMPLETE',
      content: [
        '【门店晨间修复完成】',
        `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
        `凌晨状态：${auditRecord.status}`,
        '结果：已重新采集、补发两类简报并确认送达。',
      ].join('\n'),
    }).catch(() => {})
  } catch (error) {
    if (
      activeLuopanRepairsByHotel.has(hotel.hotelId)
      || activeBieyanghongRepairsByHotel.has(hotel.hotelId)
      || activeYilianRepairsByHotel.has(hotel.hotelId)
    ) {
      updateBriefingHealthAudit(auditRecord.auditId, {
        resolutionStatus: 'WAITING_CAPTCHA',
        reasonCode: activeYilianRepairsByHotel.has(hotel.hotelId)
          ? 'YILIAN_REPAIR_IN_PROGRESS'
          : activeBieyanghongRepairsByHotel.has(hotel.hotelId)
            ? 'BIEYANGHONG_REPAIR_WAITING_MANAGER_AUTHORIZATION'
            : 'LUOPAN_REPAIR_WAITING_CAPTCHA',
      })
      return
    }
    const reasonCode = safeLuopanRepairReason(error)
    const yilianRepairStatus = hotel.pmsSystemCode === 'YILIAN_CLOUD'
      ? yilianRepairStatusRecordFor(hotel.hotelId)
      : null
    const retryMessage = yilianRepairStatus
      ? yilianRepairRetryAllowed(yilianRepairStatus)
        ? '驿联云会按冷却策略自动重试；重复失败或厂家要求验证时会转人工处理。'
        : '系统已停止自动重试，请先完成人工验证或更新后台登录凭据。'
      : '请由OTA运营人员进入后台处理；系统不会重复登录。'
    updateBriefingHealthAudit(auditRecord.auditId, {
      resolutionStatus: 'FAILED',
      reasonCode,
    })
    await deliverMorningRepairNotice({
      hotel,
      auditRecord,
      deliveryType: 'DAILY_MORNING_REPAIR_FAILED',
      content: [
        '【门店晨间修复未完成】',
        `门店：${hotel.hotelCode} · ${hotel.hotelName}`,
        `凌晨状态：${auditRecord.status}`,
        `状态码：${reasonCode}`,
        retryMessage,
        `修复后台（需登录）：${storeRepairConsoleUrlFor(hotel)}`,
      ].join('\n'),
    }).catch(() => {})
  }
}

const scheduledBriefingAuditTick = async () => {
  await expireLuopanRepairSessions()
  const now = new Date()
  const briefingHotels = hotels.filter(hotel => !isZhuzhe016ShadowScope(hotel))
  for (const hotel of briefingHotels) {
    const auditSlot = dailyBriefingAuditSlot(
      now,
      weComConfigFor(hotel.hotelId),
    )
    if (auditSlot) {
      if (
        lastDailyBriefingAuditKeyByHotel.get(hotel.hotelId)
        === auditSlot.auditKey
      ) continue
      lastDailyBriefingAuditKeyByHotel.set(hotel.hotelId, auditSlot.auditKey)
      recordNightlyBriefingHealthAudit({ hotel, slot: auditSlot, date: now })
    }
  }

  for (const hotel of briefingHotels) {
    const repairSlot = dailyBriefingRepairSlot(
      now,
      weComConfigFor(hotel.hotelId),
    )
    if (!repairSlot) continue
    if (
      lastDailyBriefingRepairKeyByHotel.get(hotel.hotelId)
      === repairSlot.repairKey
    ) continue
    lastDailyBriefingRepairKeyByHotel.set(hotel.hotelId, repairSlot.repairKey)
    const auditRecord = recordNightlyBriefingHealthAudit({
      hotel,
      slot: {
        ...repairSlot,
        auditKey: repairSlot.auditKey,
        dateKey: repairSlot.auditDateKey,
      },
      date: now,
    })
    if (
      auditRecord.resolutionStatus === 'NOT_REQUIRED'
      || auditRecord.resolutionStatus === 'RESOLVED'
      || auditRecord.repairKey === repairSlot.repairKey
    ) continue
    await repairNightlyBriefingHealthAudit({
      hotel,
      auditRecord,
      repairSlot,
    })
  }
}

const futureBookingPayloads = ({
  hotel,
  snapshot,
  messagePrefix,
}) => createFutureBookingWeComPayloadsWithAi(
  hotel,
  snapshot,
  {
    messagePrefix,
    aiConfig: futureBookingAiConfig,
    onAiApplied: () => {
      process.stdout.write(
        `${JSON.stringify({
          event: 'FUTURE_BOOKING_AI_ADVICE_APPLIED',
          businessDate: snapshot.businessDate,
        })}\n`,
      )
    },
    onAiFallback: (reasonCode) => {
      const safeReasonCode =
        typeof reasonCode === 'string'
        && /^[A-Z0-9][A-Z0-9_]{1,63}$/.test(reasonCode)
          ? reasonCode
          : 'AI_ADVICE_FALLBACK'
      process.stderr.write(
        `${JSON.stringify({
          event: 'FUTURE_BOOKING_AI_ADVICE_FALLBACK',
          businessDate: snapshot.businessDate,
          reasonCode: safeReasonCode,
        })}\n`,
      )
    },
  },
)

const manualReplayFailureForDecision = (decision) => {
  if (decision === 'MANUAL_RECONCILIATION_REQUIRED') {
    return 'WECOM_MANUAL_REPLAY_MANUAL_RECONCILIATION_REQUIRED'
  }
  if (decision === 'OPERATION_SCOPE_CONFLICT') {
    return 'WECOM_MANUAL_REPLAY_OPERATION_SCOPE_CONFLICT'
  }
  return 'WECOM_MANUAL_REPLAY_REJECTED_NO_AUTOMATIC_RETRY'
}

const runWeComManualReplay = async ({ hotelId, body }) => {
  assertWeComDeliveryLedgerReady()
  const request = normalizeManualReplayRequest(body)
  const hotel = selectedHotel(hotelId)
  const zhuzheRealtime = isZhuzhe016ShadowScope(hotel)
  const snapshot = zhuzheRealtime
    ? zhuzhe016BroadcastSnapshotFor(hotel)
    : selectLatestAuthoritativeCompleteSnapshot({
        snapshots: liveSnapshotStore[hotelId] ?? [],
        expectedCollectionRunId: request.expectedCollectionRunId,
        trustedDeviceStatus: trustedDeviceEligible(hotel)
          ? trustedDeviceStoreFor(hotel).status()
          : null,
      })
  if (zhuzheRealtime) {
    if (!snapshot) throw new Error('WECOM_MANUAL_REPLAY_SNAPSHOT_REQUIRED')
    if (snapshot.collectionRunId !== request.expectedCollectionRunId) {
      throw new Error('WECOM_MANUAL_REPLAY_LATEST_SNAPSHOT_CHANGED')
    }
  }
  const templates = [
    {
      templateCode: 'TODAY_REVENUE',
      snapshot,
      messageKey: manualReplayMessageKey({
        hotelId,
        operationKey: request.operationKey,
        deliveryType: 'TODAY_REVENUE',
      }),
      delivery: () => deliverWeComSnapshot({
        hotelId,
        snapshot,
        messageKey: manualReplayMessageKey({
          hotelId,
          operationKey: request.operationKey,
          deliveryType: 'TODAY_REVENUE',
        }),
        messagePrefix: MANUAL_REPLAY_MESSAGE_PREFIX,
        deliveryType: 'TODAY_REVENUE',
        payloadFactory: zhuzheRealtime ? createZhuzhe016WeComPayloads : null,
      }),
    },
  ]
  const skippedTemplates = []
  const futureSnapshot = zhuzheRealtime
    ? snapshot.futureSnapshot
    : Array.isArray(snapshot.futureBookingChanges?.daily)
      && snapshot.futureBookingChanges.daily.length > 0 ? snapshot : null
  if (futureSnapshot) {
    const messageKey = manualReplayMessageKey({
      hotelId,
      operationKey: request.operationKey,
      deliveryType: 'FUTURE_14D',
    })
    templates.push({
      templateCode: 'FUTURE_14D',
      messageKey,
      snapshot: futureSnapshot,
      delivery: () => deliverWeComSnapshot({
        hotelId,
        snapshot: futureSnapshot,
        messageKey,
        messagePrefix: MANUAL_REPLAY_MESSAGE_PREFIX,
        deliveryType: 'FUTURE_14D',
        payloadFactory: zhuzheRealtime ? createZhuzhe016FutureWeComPayloads
          : ({ hotel: selected, snapshot: current }) =>
          futureBookingPayloads({
            hotel: selected,
            snapshot: current,
            messagePrefix: MANUAL_REPLAY_MESSAGE_PREFIX,
          }),
      }),
    })
  } else {
    skippedTemplates.push({
      templateCode: 'FUTURE_14D',
      reasonCode: 'FUTURE_BOOKING_SNAPSHOT_REQUIRED',
    })
  }

  const operationLockKey = templates[0].messageKey
  const running = weComManualReplayLocks.get(operationLockKey)
  if (running) {
    const result = await running
    return { ...result, replayed: true }
  }

  const operation = (async () => {
    const existingBefore = new Map(templates.map((template) => [
      template.messageKey,
      weComDeliveriesByKey.get(template.messageKey) ?? null,
    ]))
    const result = {
      operationKey: request.operationKey,
      collectionRunId: snapshot.collectionRunId,
      cutoffAt: snapshot.observedAt,
      replayed: templates.every((template) =>
        existingBefore.get(template.messageKey) !== null),
      overallStatus: 'COMPLETE',
      deliveries: [],
      skippedTemplates,
      failedTemplates: [],
    }

    const hasOperationScopeConflict = templates.some((template) =>
      manualReplayDeliveryDecision({
        delivery: existingBefore.get(template.messageKey),
        hotelId,
        snapshot: template.snapshot,
      }) === 'OPERATION_SCOPE_CONFLICT')
    if (hasOperationScopeConflict) {
      for (const template of templates) {
        const existing = existingBefore.get(template.messageKey)
        if (existing) {
          result.deliveries.push(manualReplayDeliveryView(existing))
        }
        result.failedTemplates.push({
          templateCode: template.templateCode,
          reasonCode: 'WECOM_MANUAL_REPLAY_OPERATION_SCOPE_CONFLICT',
        })
      }
      result.overallStatus = 'PARTIAL'
      return result
    }

    for (const template of templates) {
      const existing = existingBefore.get(template.messageKey)
      const decision = manualReplayDeliveryDecision({
        delivery: existing,
        hotelId,
        snapshot: template.snapshot,
      })
      if (existing) {
        result.deliveries.push(manualReplayDeliveryView(existing))
        if (decision !== 'ALREADY_DELIVERED') {
          result.failedTemplates.push({
            templateCode: template.templateCode,
            reasonCode: manualReplayFailureForDecision(decision),
          })
          result.overallStatus = 'PARTIAL'
        }
        continue
      }
      try {
        const delivery = await template.delivery()
        const deliveredView = manualReplayDeliveryView(delivery)
        result.deliveries.push(deliveredView)
        if (delivery.deliveryStatus !== 'DELIVERED') {
          result.failedTemplates.push({
            templateCode: template.templateCode,
            reasonCode: manualReplayFailureForDecision(
              manualReplayDeliveryDecision({ delivery, hotelId, snapshot: template.snapshot }),
            ),
          })
          result.overallStatus = 'PARTIAL'
        }
      } catch (error) {
        result.failedTemplates.push({
          templateCode: template.templateCode,
          reasonCode: safeManualReplayFailureReason(error),
        })
        result.overallStatus = 'PARTIAL'
      }
    }
    return result
  })()
  weComManualReplayLocks.set(operationLockKey, operation)
  try {
    return await operation
  } finally {
    weComManualReplayLocks.delete(operationLockKey)
  }
}

const hotSellingRetryDeliveryView = (delivery) => {
  const failure = preciseWeComDeliveryFailure(delivery)
  return {
    deliveryId: delivery.deliveryId,
    messageKey: delivery.messageKey,
    deliveryType: delivery.deliveryType,
    hotelId: delivery.hotelId,
    businessDate: delivery.businessDate,
    cutoffAt: delivery.cutoffAt,
    attemptedAt: delivery.attemptedAt,
    completedAt: delivery.completedAt,
    deliveryStatus: delivery.deliveryStatus,
    reasonCode:
      delivery.deliveryStatus === 'DELIVERED'
        ? delivery.reasonCode
        : failure.reasonCode,
    httpStatus: failure.httpStatus,
    weComCode: failure.weComCode,
    networkAttempted: failure.networkAttempted,
    partCount: Number.isInteger(delivery.partCount) ? delivery.partCount : 0,
    deliveredPartCount: Number.isInteger(delivery.deliveredPartCount)
      ? delivery.deliveredPartCount
      : 0,
  }
}

const hotSellingCurrentHourMessageKey = ({ hotelId, snapshot }) => {
  const { hourKey } = shanghaiScheduleParts(new Date(snapshot.observedAt))
  return hourlyDeliveryMessageKey({
    hotelId,
    businessDate: snapshot.businessDate,
    snapshotHour: hourKey,
    messageKeySuffix: 'HOT_SELLING_SOLD_OUT_V1',
  })
}

const hotSellingRetryResultFor = ({
  request,
  sourceDelivery,
  delivery = null,
  snapshot = null,
  replayed = false,
  skippedReasonCode = null,
}) => ({
  operationKey: request.operationKey,
  sourceDeliveryId: sourceDelivery.deliveryId,
  collectionRunId: snapshot?.collectionRunId
    ?? delivery?.collectionRunId
    ?? sourceDelivery.hotSellingRetryResolution?.collectionRunId
    ?? null,
  cutoffAt: snapshot?.observedAt ?? delivery?.cutoffAt ?? sourceDelivery.cutoffAt,
  replayed,
  overallStatus: skippedReasonCode
    ? 'SKIPPED'
    : delivery?.deliveryStatus ?? 'REJECTED',
  skippedReasonCode,
  delivery: delivery ? hotSellingRetryDeliveryView(delivery) : null,
})

const runHotSellingRetryUnlocked = async ({
  hotelId,
  request,
  sourceDelivery,
  requestKey,
  messagePrefix = '人工复核重试',
  retryMode = 'MANUAL',
}) => {
  let retryClaim = null
  let recoveringPreflight = false
  const acquireRetryClaim = (allowStalePreflightRecovery) => {
    if (retryClaim) return
    if (!weComHotSellingRetryClaimsPath) {
      throw new Error('WECOM_HOT_SELLING_RETRY_CLAIM_STORE_REQUIRED')
    }
    retryClaim = acquireHotSellingRetryClaim({
      claimsRoot: weComHotSellingRetryClaimsPath,
      hotelId,
      sourceDeliveryId: sourceDelivery.deliveryId,
      operationKey: request.operationKey,
      requestKey,
      allowStalePreflightRecovery,
    })
  }
  const persistedResolution = sourceDelivery.hotSellingRetryResolution
  if (persistedResolution && typeof persistedResolution === 'object') {
    const recoverablePreflightMarker =
      persistedResolution.status === 'SENDING'
      && persistedResolution.deliveryId === null
    if (persistedResolution.requestKey !== requestKey) {
      throw new Error('WECOM_HOT_SELLING_RETRY_ALREADY_ATTEMPTED')
    }
    if (
      typeof persistedResolution.retryOperationKey === 'string'
      && persistedResolution.retryOperationKey !== request.operationKey
    ) {
      throw new Error('WECOM_HOT_SELLING_RETRY_ALREADY_ATTEMPTED')
    }
    if (persistedResolution.status === 'SKIPPED') {
      return {
        operationKey: request.operationKey,
        sourceDeliveryId: sourceDelivery.deliveryId,
        collectionRunId: persistedResolution.collectionRunId ?? null,
        cutoffAt: persistedResolution.cutoffAt ?? sourceDelivery.cutoffAt,
        replayed: true,
        overallStatus: 'SKIPPED',
        skippedReasonCode: persistedResolution.skippedReasonCode,
        delivery: null,
      }
    }
    const persistedDelivery = [...weComDeliveriesByKey.values()].find(
      (delivery) =>
        delivery.deliveryId === persistedResolution.deliveryId
        || (
          delivery.retrySourceDeliveryId === sourceDelivery.deliveryId
          && delivery.retryOperationKey === request.operationKey
        ),
    )
    if (persistedDelivery) {
      if (
        persistedResolution.deliveryId !== persistedDelivery.deliveryId
        || persistedResolution.status !== persistedDelivery.deliveryStatus
        || persistedResolution.completedAt !== persistedDelivery.completedAt
      ) {
        sourceDelivery.hotSellingRetryResolution = {
          ...persistedResolution,
          status: persistedDelivery.deliveryStatus,
          deliveryId: persistedDelivery.deliveryId,
          completedAt: persistedDelivery.completedAt,
        }
        persistWeComDeliveries()
      }
      return hotSellingRetryResultFor({
        request,
        sourceDelivery,
        delivery: persistedDelivery,
        replayed: true,
      })
    }
    if (recoverablePreflightMarker) {
      // The child delivery is atomically persisted before its first HTTP call.
      // The durable claim also proves the previous owner is no longer alive.
      acquireRetryClaim(true)
      recoveringPreflight = true
    } else {
      throw new Error(
        'WECOM_HOT_SELLING_MANUAL_RECONCILIATION_REQUIRED',
      )
    }
  }

  const priorRetry = [...weComDeliveriesByKey.values()].find(
    (delivery) => delivery.retrySourceDeliveryId === sourceDelivery.deliveryId,
  )
  if (priorRetry) {
    if (priorRetry.retryOperationKey !== request.operationKey) {
      throw new Error('WECOM_HOT_SELLING_RETRY_ALREADY_ATTEMPTED')
    }
    return hotSellingRetryResultFor({
      request,
      sourceDelivery,
      delivery: priorRetry,
      replayed: true,
    })
  }

  const decision = recoveringPreflight
    ? 'RETRY_ALLOWED'
    : hotSellingRetryDecision(sourceDelivery)
  if (decision !== 'RETRY_ALLOWED') {
    throw new Error(`WECOM_HOT_SELLING_${decision}`)
  }
  const completed = weComHotSellingRetryResults.get(requestKey)
  if (completed) return { ...completed, replayed: true }

  acquireRetryClaim(true)
  try {
  if (retryMode === 'AUTOMATIC') {
    markAutomaticHotSellingRetryPreflight({
      delivery: sourceDelivery,
      requestKey,
      persist: persistWeComDeliveries,
    })
  }
  const config = weComConfigFor(hotelId)
  if (!config.enabled || !config.webhookConfigured) {
    throw new Error('WECOM_HOT_SELLING_RETRY_NOT_CONFIGURED')
  }

  const collection = await collectLiveFor(hotelId, {
    publishSnapshot: false,
  })
  const snapshot = collection.snapshot
  const hotel = selectedHotel(hotelId)
  const monitor = monitorFromSnapshot(
    snapshot,
    hotel,
    null,
    hotSellingRoomTypesFor(hotelId).roomTypeCodes,
  )
  if (retryMode === 'AUTOMATIC') {
    const snapshotHour = shanghaiScheduleParts(
      new Date(snapshot.observedAt),
    ).hourKey
    if (
      snapshot.businessDate !== sourceDelivery.businessDate
      || !hourlyBriefBundleDelivered({
        hotelId,
        candidate: { snapshot, snapshotHour },
        deliveriesByKey: weComDeliveriesByKey,
        now: new Date(),
      })
    ) {
      throw new Error(
        'WECOM_HOT_SELLING_AUTOMATIC_RETRY_PREREQUISITES_PENDING',
      )
    }
  }
  if (selectHotSellingSoldOutAlerts(monitor).length === 0) {
    const result = hotSellingRetryResultFor({
      request,
      sourceDelivery,
      snapshot,
      skippedReasonCode: 'HOT_SELLING_SOLD_OUT_NONE',
    })
    sourceDelivery.hotSellingRetryResolution = {
      requestKey,
      retryMode,
      retryOperationKey: request.operationKey,
      status: 'SKIPPED',
      skippedReasonCode: result.skippedReasonCode,
      collectionRunId: result.collectionRunId,
      cutoffAt: result.cutoffAt,
      completedAt: new Date().toISOString(),
    }
    persistWeComDeliveries()
    retryClaim.complete('SKIPPED')
    weComHotSellingRetryResults.set(requestKey, result)
    return result
  }

  const currentHourKey = hotSellingCurrentHourMessageKey({
    hotelId,
    snapshot,
  })
  const currentHourDelivery = currentHourKey
    ? weComDeliveriesByKey.get(currentHourKey)
    : null
  if (
    currentHourDelivery
    && currentHourDelivery.deliveryId !== sourceDelivery.deliveryId
  ) {
    const result = hotSellingRetryResultFor({
      request,
      sourceDelivery,
      snapshot,
      skippedReasonCode: 'HOT_SELLING_CURRENT_HOUR_ALREADY_ATTEMPTED',
    })
    sourceDelivery.hotSellingRetryResolution = {
      requestKey,
      retryMode,
      retryOperationKey: request.operationKey,
      status: 'SKIPPED',
      skippedReasonCode: result.skippedReasonCode,
      collectionRunId: result.collectionRunId,
      cutoffAt: result.cutoffAt,
      completedAt: new Date().toISOString(),
    }
    persistWeComDeliveries()
    retryClaim.complete('SKIPPED')
    weComHotSellingRetryResults.set(requestKey, result)
    return result
  }

  const messageKey = currentHourDelivery ? requestKey : currentHourKey
  if (!messageKey) throw new Error('WECOM_HOT_SELLING_RETRY_SLOT_INVALID')
  sourceDelivery.hotSellingRetryResolution = {
    requestKey,
    retryMode,
    retryOperationKey: request.operationKey,
    status: 'SENDING',
    skippedReasonCode: null,
    collectionRunId: snapshot.collectionRunId,
    cutoffAt: snapshot.observedAt,
    deliveryId: null,
    completedAt: null,
  }
  persistWeComDeliveries()
  let delivery
  try {
    delivery = await deliverWeComSnapshot({
      hotelId,
      snapshot,
      messageKey,
      messagePrefix,
      deliveryType: 'HOT_SELLING_SOLD_OUT',
      retrySourceDeliveryId: sourceDelivery.deliveryId,
      retryOperationKey: request.operationKey,
      beforeNetwork: (startedDelivery) => {
        retryClaim.markChildPersisted(startedDelivery.deliveryId)
      },
      payloadFactory: () => createHotSellingSoldOutWeComPayloads(
        monitor,
        {
          messagePrefix,
          roomTypeMappings: currentRoomTypeMappingsFor(hotelId),
        },
      ),
    })
  } catch (error) {
    const startedDelivery = [...weComDeliveriesByKey.values()].find(
      (candidate) =>
        candidate.retrySourceDeliveryId === sourceDelivery.deliveryId
        && candidate.retryOperationKey === request.operationKey,
    )
    if (!startedDelivery && retryMode === 'MANUAL') {
      delete sourceDelivery.hotSellingRetryResolution
      persistWeComDeliveries()
    }
    throw error
  }
  delivery.collectionRunId = snapshot.collectionRunId
  sourceDelivery.hotSellingRetryResolution = {
    ...sourceDelivery.hotSellingRetryResolution,
    status: delivery.deliveryStatus,
    deliveryId: delivery.deliveryId,
    completedAt: delivery.completedAt,
  }
  persistWeComDeliveries()
  retryClaim.complete(delivery.deliveryStatus)
  const result = hotSellingRetryResultFor({
    request,
    sourceDelivery,
    delivery,
    snapshot,
  })
  weComHotSellingRetryResults.set(requestKey, result)
  process.stdout.write(`${JSON.stringify({
    event: 'WECOM_HOT_SELLING_RETRY_COMPLETED',
    hotelId,
    sourceDeliveryId: sourceDelivery.deliveryId,
    deliveryStatus: delivery.deliveryStatus,
  })}\n`)
  return result
  } catch (error) {
    if (
      retryMode === 'AUTOMATIC'
      && retryClaim?.stage === 'PREFLIGHT'
      && sourceDelivery.hotSellingRetryResolution?.requestKey === requestKey
      && sourceDelivery.hotSellingRetryResolution?.deliveryId === null
    ) {
      sourceDelivery.hotSellingRetryResolution = {
        ...sourceDelivery.hotSellingRetryResolution,
        nextPreflightAttemptAt: new Date(
          Date.now() + HOT_SELLING_AUTOMATIC_RETRY_BACKOFF_MS,
        ).toISOString(),
      }
      try { persistWeComDeliveries() } catch {}
    }
    retryClaim?.releasePreflight()
    throw error
  } finally {
    retryClaim?.close()
  }
}

const runHotSellingRetry = async ({
  hotelId,
  body,
  messagePrefix = '人工复核重试',
  retryMode = 'MANUAL',
}) => {
  assertWeComDeliveryLedgerReady()
  const request = normalizeHotSellingRetryRequest(body)
  if (
    (retryMode === 'AUTOMATIC')
      !== (request.operationKey === HOT_SELLING_AUTOMATIC_RETRY_OPERATION_KEY)
  ) {
    throw new Error('WECOM_HOT_SELLING_RETRY_OPERATION_KEY_RESERVED')
  }
  const sourceDelivery = [...weComDeliveriesByKey.values()].find(
    (delivery) => delivery.deliveryId === request.expectedDeliveryId,
  )
  if (!sourceDelivery || sourceDelivery.hotelId !== hotelId) {
    throw new Error('WECOM_HOT_SELLING_RETRY_DELIVERY_NOT_FOUND')
  }
  const requestKey = hotSellingRetryMessageKey({
    hotelId,
    expectedDeliveryId: sourceDelivery.deliveryId,
    operationKey: request.operationKey,
  })
  const coordinated = coordinateHotSellingRetry({
    locksByHotel: weComHotSellingRetryLocks,
    hotelId,
    sourceDeliveryId: sourceDelivery.deliveryId,
    operationKey: request.operationKey,
    run: () => runHotSellingRetryUnlocked({
      hotelId,
      request,
      sourceDelivery,
      requestKey,
      messagePrefix,
      retryMode,
    }),
  })
  const result = await coordinated.operation
  return coordinated.joined ? { ...result, replayed: true } : result
}

const recoveryDeliveryView = (delivery) => ({
  messageKey: delivery.messageKey,
  deliveryType: delivery.deliveryType,
  deliveryStatus: delivery.deliveryStatus,
  reasonCode: delivery.reasonCode,
  partCount: delivery.partCount,
  deliveredPartCount: delivery.deliveredPartCount,
  decision: recoveryDeliveryDecision(delivery),
})

const canonicalRecoveryMessageKeys = ({ hotelId, snapshot }) => {
  const snapshotHour = shanghaiScheduleParts(
    new Date(snapshot.observedAt),
  ).hourKey
  const common = {
    hotelId,
    businessDate: snapshot.businessDate,
    snapshotHour,
  }
  const keys = {
    today: hourlyDeliveryMessageKey(common),
    future: hourlyDeliveryMessageKey({
      ...common,
      messageKeySuffix: 'FUTURE_14D_V1',
    }),
    hotSelling: hourlyDeliveryMessageKey({
      ...common,
      messageKeySuffix: 'HOT_SELLING_SOLD_OUT_V1',
    }),
  }
  if (Object.values(keys).some((messageKey) => !messageKey)) {
    throw new Error('BIEYANGHONG_RECOVERY_SNAPSHOT_SLOT_INVALID')
  }
  return { ...keys, snapshotHour }
}

const deliverMissingRecoveryMessage = async ({
  messageKey,
  delivery,
}) => {
  const existing = weComDeliveriesByKey.get(messageKey)
  if (existing) return recoveryDeliveryView(existing)
  return recoveryDeliveryView(await delivery())
}

const scheduleRecoveryHotSellingDelivery = ({
  operationResult,
  hotelResult,
  hotelId,
  snapshot,
  snapshotHour,
  messageKey,
}) => {
  const candidate = { snapshot, snapshotHour, messageKey }
  const attempt = async () => {
    if (!hourlyBriefBundleDelivered({
      hotelId,
      candidate,
      deliveriesByKey: weComDeliveriesByKey,
      now: new Date(),
    })) {
      hotelResult.hotSelling = {
        messageKey,
        decision: 'POLICY_DELAY_NOT_SATISFIED',
        deliveryStatus: 'SKIPPED',
        reasonCode: 'HOT_SELLING_POLICY_DELAY_NOT_SATISFIED',
      }
      hotelResult.status = 'DELIVERY_BLOCKED'
      operationResult.status = 'PARTIAL'
      return
    }
    try {
      hotelResult.hotSelling = await deliverMissingRecoveryMessage({
        messageKey,
        delivery: () => deliverWeComSnapshot({
          hotelId,
          snapshot,
          messageKey,
          messagePrefix: '补发售罄预警',
          deliveryType: 'HOT_SELLING_SOLD_OUT',
          payloadFactory: ({ hotel: selected, snapshot: current }) =>
            createHotSellingSoldOutWeComPayloads(
              monitorFromSnapshot(
                current,
                selected,
                null,
                hotSellingRoomTypesFor(selected.hotelId).roomTypeCodes,
              ),
              {
                messagePrefix: '补发售罄预警',
                roomTypeMappings:
                  currentRoomTypeMappingsFor(selected.hotelId),
              },
            ),
        }),
      })
      hotelResult.status = hotelResult.hotSelling.deliveryStatus === 'DELIVERED'
        ? 'COMPLETE'
        : 'DELIVERY_BLOCKED'
    } catch (error) {
      hotelResult.hotSelling = {
        messageKey,
        decision: 'FAILED_CLOSED',
        deliveryStatus: 'REJECTED',
        reasonCode: safeBieyanghongRecoveryReason(error),
      }
      hotelResult.status = 'DELIVERY_BLOCKED'
    }
    operationResult.status = operationResult.hotels.every(
      (hotel) => hotel.status === 'COMPLETE',
    ) ? 'COMPLETE' : 'PARTIAL'
  }
  const timer = setTimeout(() => void attempt(), 65_000)
  timer.unref()
}

const runBieyanghongTargetedRecovery = async (body) => {
  const request = normalizeBieyanghongRecoveryRequest({
    operationKey: body?.operationKey,
    hotelCodes: BIEYANGHONG_RECOVERY_HOTEL_CODES,
  })
  const completed = bieyanghongTargetedRecoveryResults.get(
    request.operationKey,
  )
  if (completed) return { ...completed, replayed: true }
  const running = bieyanghongTargetedRecoveryLocks.get(request.operationKey)
  if (running) return running

  const operation = (async () => {
    const preflightHotels = hotels.map((hotel) => {
      const weComConfig = weComConfigFor(hotel.hotelId)
      return {
        ...hotel,
        cookieConfigured: Object.keys(secretsForHotel(hotel.hotelId)).length > 0,
        weComEnabled: weComConfig.enabled,
        weComWebhookConfigured: weComConfig.webhookConfigured,
      }
    })
    const targets = resolveBieyanghongRecoveryTargets({
      hotels: preflightHotels,
      hotelCodes: request.hotelCodes,
    })
    const operationResult = {
      operationKey: request.operationKey,
      requestedHotelCodes: request.hotelCodes,
      excludedHotelCodes: [],
      startedAt: new Date().toISOString(),
      completedAt: null,
      status: 'RUNNING',
      replayed: false,
      hotels: [],
    }
    for (const target of targets) {
      const hotelResult = {
        hotelId: target.hotelId,
        hotelCode: target.hotelCode,
        status: 'RUNNING',
      }
      operationResult.hotels.push(hotelResult)
      try {
        const collection = await collectLiveFor(target.hotelId)
        const snapshot = collection.snapshot
        const keys = canonicalRecoveryMessageKeys({
          hotelId: target.hotelId,
          snapshot,
        })
        hotelResult.collection = {
          collectionRunId: snapshot.collectionRunId,
          observedAt: snapshot.observedAt,
          businessDate: snapshot.businessDate,
          completeness: snapshot.completeness,
        }
        hotelResult.today = await deliverMissingRecoveryMessage({
          messageKey: keys.today,
          delivery: () => deliverWeComSnapshot({
            hotelId: target.hotelId,
            snapshot,
            messageKey: keys.today,
            messagePrefix: '补发小时简报',
            deliveryType: 'TODAY_REVENUE',
          }),
        })

        const futureAvailable =
          Array.isArray(snapshot?.futureBookingChanges?.daily)
          && snapshot.futureBookingChanges.daily.length > 0
        hotelResult.future = futureAvailable
          ? await deliverMissingRecoveryMessage({
              messageKey: keys.future,
              delivery: () => deliverWeComSnapshot({
                hotelId: target.hotelId,
                snapshot,
                messageKey: keys.future,
                messagePrefix: '补发远期房态',
                deliveryType: 'FUTURE_14D',
                payloadFactory: ({ hotel: selected, snapshot: current }) =>
                  futureBookingPayloads({
                    hotel: selected,
                    snapshot: current,
                    messagePrefix: '补发远期房态',
                  }),
              }),
            })
          : {
              messageKey: keys.future,
              decision: 'SKIPPED_NO_FUTURE_DATA',
              deliveryStatus: 'SKIPPED',
              reasonCode: 'FUTURE_BOOKING_SNAPSHOT_REQUIRED',
            }

        const monitor = monitorFromSnapshot(
          snapshot,
          target,
          null,
          hotSellingRoomTypesFor(target.hotelId).roomTypeCodes,
        )
        const alerts = selectHotSellingSoldOutAlerts(monitor)
        const bundleDelivered =
          hotelResult.today.deliveryStatus === 'DELIVERED'
          && hotelResult.future.deliveryStatus === 'DELIVERED'
        if (alerts.length === 0) {
          hotelResult.hotSelling = {
            messageKey: keys.hotSelling,
            decision: 'SKIPPED_NO_RELIABLE_ALERT',
            deliveryStatus: 'SKIPPED',
            reasonCode: 'HOT_SELLING_SOLD_OUT_NONE',
          }
          hotelResult.status = bundleDelivered || !futureAvailable
            ? 'COMPLETE'
            : 'DELIVERY_BLOCKED'
        } else if (!bundleDelivered) {
          hotelResult.hotSelling = {
            messageKey: keys.hotSelling,
            decision: 'SKIPPED_BRIEF_BUNDLE_NOT_DELIVERED',
            deliveryStatus: 'SKIPPED',
            reasonCode: 'HOT_SELLING_BRIEF_BUNDLE_REQUIRED',
          }
          hotelResult.status = 'DELIVERY_BLOCKED'
        } else {
          const existingHot = weComDeliveriesByKey.get(keys.hotSelling)
          if (existingHot) {
            hotelResult.hotSelling = recoveryDeliveryView(existingHot)
            hotelResult.status = existingHot.deliveryStatus === 'DELIVERED'
              ? 'COMPLETE'
              : 'DELIVERY_BLOCKED'
          } else {
            hotelResult.hotSelling = {
              messageKey: keys.hotSelling,
              decision: 'PENDING_POLICY_DELAY',
              deliveryStatus: 'PENDING',
              reasonCode: 'HOT_SELLING_POLICY_DELAY_PENDING',
            }
            hotelResult.status = 'PENDING_HOT_SELLING'
            scheduleRecoveryHotSellingDelivery({
              operationResult,
              hotelResult,
              hotelId: target.hotelId,
              snapshot,
              snapshotHour: keys.snapshotHour,
              messageKey: keys.hotSelling,
            })
          }
        }
      } catch (error) {
        hotelResult.status = 'FAILED'
        hotelResult.reasonCode = safeBieyanghongRecoveryReason(error)
      }
    }
    operationResult.completedAt = new Date().toISOString()
    operationResult.status = operationResult.hotels.every(
      (hotel) => hotel.status === 'COMPLETE',
    )
      ? 'COMPLETE'
      : operationResult.hotels.some(
          (hotel) => hotel.status === 'PENDING_HOT_SELLING',
        )
        ? 'PENDING'
        : 'PARTIAL'
    bieyanghongTargetedRecoveryResults.set(
      request.operationKey,
      operationResult,
    )
    process.stdout.write(`${JSON.stringify({
      event: 'BIEYANGHONG_TARGETED_RECOVERY_COMPLETED',
      operationKey: request.operationKey,
      requestedHotelCodes: request.hotelCodes,
      excludedHotelCodes: [],
      status: operationResult.status,
    })}\n`)
    return operationResult
  })()
  bieyanghongTargetedRecoveryLocks.set(request.operationKey, operation)
  try {
    return await operation
  } finally {
    bieyanghongTargetedRecoveryLocks.delete(request.operationKey)
  }
}

const queueFutureDemandRiskDelivery = async (hotelId, task) => {
  const previous = futureDemandRiskDeliveryQueues.get(hotelId)
    ?? Promise.resolve()
  const operation = previous.catch(() => undefined).then(task)
  futureDemandRiskDeliveryQueues.set(hotelId, operation)
  try {
    return await operation
  } finally {
    if (futureDemandRiskDeliveryQueues.get(hotelId) === operation) {
      futureDemandRiskDeliveryQueues.delete(hotelId)
    }
  }
}

const futureDemandP1DeliveryChannelsFor = (hotelId, config) => {
  const managerRecipientCount = weComRepairBotRecipientsForHotel(
    weComRepairBotCredentials ?? {},
    hotelId,
  ).length
  return selectFutureDemandP1DeliveryChannels({
    groupWebhookConfigured:
      config.enabled === true && config.webhookConfigured === true,
    managerBotReady: weComRepairBotReady(),
    managerRecipientCount,
  })
}

const deliverFutureDemandRisks = async (
  hotelId,
  snapshot,
  { messageKey = null } = {},
) => queueFutureDemandRiskDelivery(hotelId, async () => {
  assertCurrentPmsSnapshot(hotelId, snapshot)
  const config = weComConfigFor(hotelId)
  const observedAt = new Date(snapshot?.observedAt ?? '')
  const scheduleTime = Number.isNaN(observedAt.getTime())
    ? new Date()
    : observedAt
  if (!isBroadcastWindowOpenForConfig(scheduleTime, config)) return []
  const stateChanged = reconcileFutureDemandRiskStates({
    hotelId,
    snapshot,
    riskStates: futureDemandRiskStates,
  })
  if (stateChanged) persistFutureDemandRiskStates()
  const channels = futureDemandP1DeliveryChannelsFor(hotelId, config)
  if (channels.length === 0) return []

  const candidates = selectFutureDemandRiskCandidates({
    hotelId,
    snapshot,
    riskStates: futureDemandRiskStates,
  })
  if (candidates.length === 0) return []
  const baseMessageKey = messageKey
    ?? `${hotelId}:P1_FUTURE_DEMAND:${snapshot.collectionRunId}`
  const [managerPayload] = createFutureDemandP1WeComPayloads(
    selectedHotel(hotelId),
    snapshot,
    candidates,
  )
  const outcomes = await Promise.allSettled(channels.map((channel) =>
    channel === 'WECOM_GROUP_WEBHOOK'
      ? deliverWeComSnapshot({
        hotelId,
        snapshot,
        messageKey: baseMessageKey,
        deliveryType: 'P1_FUTURE_DEMAND',
        payloadFactory: ({ hotel: selected, snapshot: current }) =>
          createFutureDemandP1WeComPayloads(
            selected,
            current,
            candidates,
          ),
      })
      : deliverWeComRepairBotDirectMessage({
        hotelId,
        messageKey: `${baseMessageKey}:WECOM_LONG_CONNECTION`,
        deliveryType: 'P1_FUTURE_DEMAND',
        content: managerPayload.text.content,
        businessDate: snapshot.businessDate,
        cutoffAt: snapshot.observedAt,
      })))
  const deliveries = outcomes
    .filter((outcome) => outcome.status === 'fulfilled')
    .map((outcome) => outcome.value)
  if (deliveries.length === 0) throw outcomes[0].reason
  const anyChannelDelivered = deliveries.some((delivery) =>
    delivery.deliveryStatus === 'DELIVERED'
    || delivery.deliveryStatus === 'PARTIAL'
    || Number(delivery.deliveredPartCount ?? 0) > 0)
  if (anyChannelDelivered) {
    for (const candidate of candidates) {
      futureDemandRiskStates[candidate.stateKey] =
        futureDemandRiskStateAfterDelivery(candidate, snapshot)
    }
    persistFutureDemandRiskStates()
  }
  return deliveries
})

const deliverWeComManagerP1Test = async ({
  hotel,
  messageKeyNonce = randomUUID(),
}) => {
  const hotelId = hotel.hotelId
  if (!weComRepairBotReady()) {
    throw new Error('WECOM_REPAIR_BOT_NOT_CONNECTED')
  }
  const recipientCount = weComRepairBotRecipientsForHotel(
    weComRepairBotCredentials ?? {},
    hotelId,
  ).length
  if (recipientCount === 0) {
    throw new Error('WECOM_REPAIR_BOT_PAIRING_REQUIRED')
  }
  const now = new Date()
  const { dateKey } = shanghaiScheduleParts(now)
  const observedAt = new Date(now.getTime() + (8 * 60 * 60 * 1000))
    .toISOString()
    .replace('Z', '+08:00')
  const stayDateValue = new Date(`${dateKey}T00:00:00Z`)
  stayDateValue.setUTCDate(stayDateValue.getUTCDate() + 15)
  const stayDate = stayDateValue.toISOString().slice(0, 10)
  const snapshot = {
    businessDate: dateKey,
    observedAt,
    collectionRunId: `manager-p1-test-${messageKeyNonce}`,
  }
  const candidate = {
    stateKey: `${hotelId}:${stayDate}`,
    stayDate,
    dayOffset: 15,
    reasons: ['CROSS_20_PERCENT'],
    row: {
      stayDate,
      bookedRoomNights: 12,
      availableRooms: 18,
      roomCount: 30,
      occupancyPercent: 40,
      hourlyNetRoomNights: 3,
    },
  }
  const [payload] = createFutureDemandP1WeComPayloads(
    hotel,
    snapshot,
    candidate,
    { testMode: true },
  )
  const delivery = await deliverWeComRepairBotDirectMessage({
    hotelId,
    messageKey:
      `${hotelId}:P1_FUTURE_DEMAND_TEST:`
      + `${snapshot.collectionRunId}:WECOM_LONG_CONNECTION`,
    deliveryType: 'P1_FUTURE_DEMAND_TEST',
    content: payload.text.content,
    businessDate: dateKey,
    cutoffAt: observedAt,
  })
  return {
    deliveryId: delivery.deliveryId,
    deliveryStatus: delivery.deliveryStatus,
    reasonCode: delivery.reasonCode,
    recipientCount: delivery.partCount,
    deliveredRecipientCount: delivery.deliveredPartCount,
    attemptedAt: delivery.attemptedAt,
    completedAt: delivery.completedAt,
  }
}

const p1ManualReplayFailureForDecision = (decision) => {
  if (decision === 'MANUAL_RECONCILIATION_REQUIRED') {
    return 'WECOM_P1_MANUAL_REPLAY_MANUAL_RECONCILIATION_REQUIRED'
  }
  if (decision === 'OPERATION_SCOPE_CONFLICT') {
    return 'WECOM_P1_MANUAL_REPLAY_OPERATION_SCOPE_CONFLICT'
  }
  return 'WECOM_P1_MANUAL_REPLAY_REJECTED_NO_AUTOMATIC_RETRY'
}

const runP1ManualReplay001 = async (body) => {
  assertWeComDeliveryLedgerReady()
  const request = normalizeP1ManualReplayRequest(body)
  const matches = hotels.filter((hotel) => hotel.hotelCode === '001')
  if (matches.length !== 1) {
    throw new Error('WECOM_P1_MANUAL_REPLAY_FIXED_HOTEL_UNAVAILABLE')
  }
  const hotel = matches[0]
  const snapshot = selectLatestAuthoritativeCompleteSnapshot({
    snapshots: liveSnapshotStore[hotel.hotelId] ?? [],
    expectedCollectionRunId: request.expectedCollectionRunId,
    trustedDeviceStatus: trustedDeviceEligible(hotel)
      ? trustedDeviceStoreFor(hotel).status()
      : null,
  })
  const config = weComConfigFor(hotel.hotelId)
  const observedAt = new Date(snapshot.observedAt)
  if (!isBroadcastWindowOpenForConfig(observedAt, config)) {
    throw new Error('WECOM_P1_MANUAL_REPLAY_BROADCAST_WINDOW_CLOSED')
  }
  if (!config.enabled || !config.webhookConfigured) {
    throw new Error('WECOM_DELIVERY_NOT_CONFIGURED')
  }

  const messageKey = p1ManualReplayMessageKey({ hotelId: hotel.hotelId })
  const existingBefore = weComDeliveriesByKey.get(messageKey) ?? null
  const existingDecision = p1ManualReplayDeliveryDecision({
    delivery: existingBefore,
    hotelId: hotel.hotelId,
    snapshot,
  })
  if (existingBefore) {
    const alreadyDelivered = existingDecision === 'ALREADY_DELIVERED'
    return {
      operationKey: P1_MANUAL_REPLAY_OPERATION_KEY,
      collectionRunId: snapshot.collectionRunId,
      cutoffAt: snapshot.observedAt,
      replayed: true,
      overallStatus: alreadyDelivered ? 'COMPLETE' : 'BLOCKED',
      delivery: p1ManualReplayDeliveryView(existingBefore),
      skippedReasonCode: null,
      failedReasonCode: alreadyDelivered
        ? null
        : p1ManualReplayFailureForDecision(existingDecision),
    }
  }

  const deliveries = await deliverFutureDemandRisks(
    hotel.hotelId,
    snapshot,
    { messageKey },
  )
  const delivery = deliveries[0]
    ?? weComDeliveriesByKey.get(messageKey)
    ?? null
  if (!delivery) {
    return {
      operationKey: P1_MANUAL_REPLAY_OPERATION_KEY,
      collectionRunId: snapshot.collectionRunId,
      cutoffAt: snapshot.observedAt,
      replayed: false,
      overallStatus: 'SKIPPED',
      delivery: null,
      skippedReasonCode: 'WECOM_P1_MANUAL_REPLAY_NO_CURRENT_RISK',
      failedReasonCode: null,
    }
  }
  const decision = p1ManualReplayDeliveryDecision({
    delivery,
    hotelId: hotel.hotelId,
    snapshot,
  })
  const delivered = decision === 'ALREADY_DELIVERED'
  return {
    operationKey: P1_MANUAL_REPLAY_OPERATION_KEY,
    collectionRunId: snapshot.collectionRunId,
    cutoffAt: snapshot.observedAt,
    replayed: false,
    overallStatus: delivered ? 'COMPLETE' : 'BLOCKED',
    delivery: p1ManualReplayDeliveryView(delivery),
    skippedReasonCode: null,
    failedReasonCode: delivered
      ? null
      : p1ManualReplayFailureForDecision(decision),
  }
}

const postStartupBriefingSnapshots = (snapshots) =>
  briefingSnapshotsObservedAfter(snapshots.filter(snapshot => !snapshot.forecastVerificationOnly), schedulerStartedAt)

const applyPeerMonitorPolicy = (hotel, platformCode, result) => {
  if (platformCode !== 'MEITUAN' || (!result.peerMonitorEnabled && !result.peerMonitor)) return
  try {
    if (!operations.rule(hotel).disabledPlatforms.includes('MEITUAN')) return
  } catch { /* Hide peer data if the hotel policy cannot be read. */ }
  if ('peerMonitorEnabled' in result) result.peerMonitorEnabled = false
  delete result.peerMonitor
}
const operationsCalendarFor = hotel => {
  try {
    const c = operations.rule(hotel)
    return c.enabled && c.inventory
  } catch { return false }
}
const operationsSnapshots = (hotel, now) => {
  if (pmsSystemChangeBlockedHotelIds.has(hotel.hotelId)) return []
  if (isZhuzhe016ShadowScope(hotel)) {
    const current = zhuzhe016BroadcastSnapshotFor(hotel, new Date(now))
    return current ? [current] : []
  }
  return liveSnapshotStore[hotel.hotelId] ?? []
}
const operations = createOperations({
  root: dataPath ? join(dirname(dataPath), 'operations') : null,
  scheduled: automaticHourlyCollectionEnabled && Boolean(dataPath),
  deliveryEnabled: process.env.OTA_JOINT_DELIVERY_ENABLED === 'true' && Boolean(dataPath) && automaticHourlyCollectionEnabled,
  aiEnabled: process.env.OTA_JOINT_AI_ENABLED === 'true',
  hotels: () => hotels, snapshots: operationsSnapshots,
  scopes: h => pmsSystemChangeBlockedHotelIds.has(h.hotelId) ? [] : cloudScopesForSelectedHotel(h),
  roomConfig: h => ({ ...hotSellingRoomTypesFor(h.hotelId), mappings: currentRoomTypeMappingsFor(h.hotelId) }),
  audit: (h, now) => {
    if (!isZhuzhe016ShadowScope(h)) return null
    const row = loadZhuzhe016ShadowStatus(zhuzhe016ShadowPath, h, new Date(now))?.businessDaily
    const rooms = zhuzhe016BroadcastSnapshotFor(h, new Date(now))?.roomstate?.physicalRooms
    if (row?.finality !== 'NIGHT_AUDIT_CONFIRMED' || row.hotelId !== h.hotelId || row.tenantId !== h.tenantId
      || !Number.isSafeInteger(rooms) || rooms < 1 || !row.metrics || !Number.isFinite(Number(row.metrics.roomRevenue))
      || !Number.isFinite(Number(row.metrics.roomNights)) || Number(row.metrics.roomNights) > rooms
      || Math.abs(Number(row.metrics.roomNights) * 100 / rooms - Number(row.metrics.occupancyRate)) > 0.015) return null
    return {date:row.businessDate, at:row.confirmedAt, source:row.source, rooms,
      revenue:Number(row.metrics.roomRevenue),sold:Number(row.metrics.roomNights)}
  },
  request: cloudBrowserRequest,
  refreshPms: h => h.collectionEnabled && !trustedDeviceCutoverReady(h) && !isZhuzhe016ShadowScope(h)
    && !pmsSystemChangeBlockedHotelIds.has(h.hotelId) && !existsSync(deploymentSchedulerPausePath)
    ? collectLiveFor(h.hotelId, { otaRefreshDueOnly:true }) : null,
  authorize: (uid,id) => Boolean(uid && weComRepairBotCredentials && !weComRepairBotCredentials.userProfiles?.[uid]?.revokedAt
    && weComRepairBotActionAuthorizedForHotel(uid,id)
    && Object.values(operations.rule(selectedHotel(id)).owners).flat().includes(uid)),
  sendPrivate: (uid,text) => weComRepairBotRuntime.sendText(uid,text),
  canBroadcast: h => weComConfigFor(h.hotelId).enabled && weComConfigFor(h.hotelId).webhookConfigured,
  deliverExtra: async (hotel,pms,slot,payloads) => {
    const snapshot = operationsSnapshots(hotel,Date.now()).findLast(row => row.observedAt === pms.observedAt)
    if (!snapshot || existsSync(deploymentSchedulerPausePath)) return
    return deliverWeComSnapshot({hotelId:hotel.hotelId,snapshot,messageKey:'OTA_JOINT_EXTRA:'+hotel.hotelId+':'+slot,
      messagePrefix:null,payloadFactory:()=>payloads})
  },
  log: (event,hotelId) => process.stderr.write(JSON.stringify({event,hotelId})+'\n'),
})

const scheduledWeComDeliveryTick = async () => {
  const now = new Date()
  const { hourKey } = shanghaiScheduleParts(now)
  for (const hotel of hotels) {
    const config = weComConfigFor(hotel.hotelId)
    if (
      !config.webhookConfigured
      || !isBriefDeliveryTimeForConfig(now, 6, config)
    ) continue
    const zhuzheRealtime = isZhuzhe016ShadowScope(hotel)
    const deliveredMessageKeys = new Set(weComDeliveriesByKey.keys())
    const candidates = zhuzheRealtime
      ? [selectZhuzhe016WeComScheduledCandidate({
          hotel,
          snapshot: zhuzhe016BroadcastSnapshotFor(hotel, now),
          now,
          config,
          processStartedAt: schedulerStartedAt,
          deliveredMessageKeys,
        })].filter(Boolean)
      : selectHourlyDeliveryCandidates({
          hotelId: hotel.hotelId,
          snapshots: postStartupBriefingSnapshots(briefingCycleSnapshotsForConfig(
            liveSnapshotStore[hotel.hotelId] ?? [],
            now,
            config,
          )),
          deliveredMessageKeys,
          businessDayControl: businessDayControlFor(hotel.hotelId),
          limit: 4,
        })
    for (const candidate of candidates) {
      const messagePrefix =
        candidate.snapshotHour === hourKey ? null : '补发小时简报'
      try {
        let joint = null
        try {
          joint = operations.joint(hotel,candidate.snapshot,+now)
        } catch { /* Keep the original hourly report when analysis is unavailable. */ }
        if (joint?.silent) continue
        const delivery = await deliverWeComSnapshot({
          hotelId: hotel.hotelId,
          snapshot: candidate.snapshot,
          messageKey: candidate.messageKey,
          messagePrefix,
          payloadFactory: joint ? () => joint.payloads : zhuzheRealtime ? createZhuzhe016WeComPayloads : null,
        })
        if (joint && delivery?.deliveryStatus === 'DELIVERED') joint.commit()
      } catch (error) {
        process.stderr.write(
          `${JSON.stringify({
            event: 'WECOM_DELIVERY_FAILED_CLOSED',
            hotelId: hotel.hotelId,
            messageKey: candidate.messageKey,
            reasonCode: error?.message ?? 'WECOM_DELIVERY_FAILED_CLOSED',
          })}\n`,
        )
      }
    }
  }
}

const scheduledFutureBookingDeliveryTick = async () => {
  const now = new Date()
  const { hourKey } = shanghaiScheduleParts(now)
  for (const hotel of hotels) {
    const config = weComConfigFor(hotel.hotelId)
    if (
      !config.webhookConfigured
      || !isBriefDeliveryTimeForConfig(now, 8, config)
    ) continue
    const zhuzheRealtime = isZhuzhe016ShadowScope(hotel)
    const deliveredMessageKeys = new Set(weComDeliveriesByKey.keys())
    const candidates = zhuzheRealtime
      ? [selectZhuzhe016WeComScheduledCandidate({
          hotel,
          snapshot: zhuzhe016ForecastSnapshotFor(hotel, now),
          now,
          config,
          processStartedAt: schedulerStartedAt,
          deliveredMessageKeys,
          sendMinute: 8,
          messageKeySuffix: 'FUTURE_14D_V1',
        })].filter(Boolean)
      : selectHourlyDeliveryCandidates({
          hotelId: hotel.hotelId,
          snapshots: postStartupBriefingSnapshots(briefingCycleSnapshotsForConfig(
            liveSnapshotStore[hotel.hotelId] ?? [],
            now,
            config,
          ).filter((snapshot) => Array.isArray(snapshot?.futureBookingChanges?.daily)
            && snapshot.futureBookingChanges.daily.length > 0
            && (hotel.pmsSystemCode !== 'MEITUAN_BIEYANGHONG' || hasFutureInventory(snapshot)))),
          deliveredMessageKeys,
          businessDayControl: businessDayControlFor(hotel.hotelId),
          messageKeySuffix: 'FUTURE_14D_V1',
          limit: 4,
        })
    for (const candidate of candidates) {
      const messagePrefix =
        candidate.snapshotHour === hourKey ? null : '补发远期房态'
      try {
        await deliverWeComSnapshot({
          hotelId: hotel.hotelId,
          snapshot: candidate.snapshot,
          messageKey: candidate.messageKey,
          messagePrefix,
          deliveryType: 'FUTURE_14D',
          payloadFactory: zhuzheRealtime ? createZhuzhe016FutureWeComPayloads
            : ({ hotel: selected, snapshot: current }) =>
            futureBookingPayloads({
              hotel: selected,
              snapshot: current,
              messagePrefix,
            }),
        })
      } catch (error) {
        process.stderr.write(
          `${JSON.stringify({
            event: 'FUTURE_BOOKING_WECOM_DELIVERY_FAILED_CLOSED',
            hotelId: hotel.hotelId,
            messageKey: candidate.messageKey,
            reasonCode:
              error?.message ?? 'FUTURE_BOOKING_WECOM_DELIVERY_FAILED_CLOSED',
          })}\n`,
        )
      }
    }
  }
}

const scheduledHotSellingSoldOutDeliveryTick = async () => {
  const now = new Date()
  const { hourKey } = shanghaiScheduleParts(now)
  for (const hotel of hotels) {
    const config = weComConfigFor(hotel.hotelId)
    if (
      !config.webhookConfigured
      || !isBriefDeliveryTimeForConfig(now, 9, config)
    ) continue
    const cycleSnapshots = briefingCycleSnapshotsForConfig(
      liveSnapshotStore[hotel.hotelId] ?? [],
      now,
      config,
    ).filter((snapshot) => {
      const monitor = monitorFromSnapshot(
        snapshot,
        hotel,
        null,
        hotSellingRoomTypesFor(hotel.hotelId).roomTypeCodes,
      )
      return selectHotSellingSoldOutAlerts(monitor).length > 0
    })
    const candidates = selectHourlyDeliveryCandidates({
      hotelId: hotel.hotelId,
      snapshots: postStartupBriefingSnapshots(cycleSnapshots),
      deliveredMessageKeys: new Set(weComDeliveriesByKey.keys()),
      businessDayControl: businessDayControlFor(hotel.hotelId),
      messageKeySuffix: 'HOT_SELLING_SOLD_OUT_V1',
      limit: 4,
    }).filter((candidate) => hourlyBriefBundleDelivered({
      hotelId: hotel.hotelId,
      candidate,
      deliveriesByKey: weComDeliveriesByKey,
      now,
    }))
    for (const candidate of candidates) {
      const messagePrefix =
        candidate.snapshotHour === hourKey ? null : '补发售罄预警'
      try {
        await deliverWeComSnapshot({
          hotelId: hotel.hotelId,
          snapshot: candidate.snapshot,
          messageKey: candidate.messageKey,
          messagePrefix,
          deliveryType: 'HOT_SELLING_SOLD_OUT',
          payloadFactory: ({ hotel: selected, snapshot: current }) =>
            createHotSellingSoldOutWeComPayloads(
              monitorFromSnapshot(
                current,
                selected,
                null,
                hotSellingRoomTypesFor(selected.hotelId).roomTypeCodes,
              ),
              {
                messagePrefix,
                roomTypeMappings:
                  currentRoomTypeMappingsFor(selected.hotelId),
              },
            ),
        })
      } catch (error) {
        process.stderr.write(
          `${JSON.stringify({
            event: 'HOT_SELLING_SOLD_OUT_WECOM_DELIVERY_FAILED_CLOSED',
            hotelId: hotel.hotelId,
            messageKey: candidate.messageKey,
            reasonCode:
              error?.message ?? 'HOT_SELLING_SOLD_OUT_DELIVERY_FAILED_CLOSED',
          })}\n`,
        )
      }
    }
  }
}

const latestOriginalHotSellingDeliveryFor = (hotelId) =>
  [...weComDeliveriesByKey.values()]
    .filter((delivery) =>
      delivery.hotelId === hotelId
      && delivery.deliveryType === 'HOT_SELLING_SOLD_OUT'
      && !delivery.retrySourceDeliveryId)
    .sort((left, right) =>
      String(left.attemptedAt).localeCompare(String(right.attemptedAt)))
    .at(-1) ?? null

const canonicalHotSellingSourceDelivery = (hotelId, delivery) => {
  const cutoff = new Date(delivery?.cutoffAt ?? '')
  if (
    !delivery
    || !Number.isFinite(cutoff.getTime())
    || typeof delivery.businessDate !== 'string'
  ) return false
  const expectedMessageKey = hourlyDeliveryMessageKey({
    hotelId,
    businessDate: delivery.businessDate,
    snapshotHour: shanghaiScheduleParts(cutoff).hourKey,
    messageKeySuffix: 'HOT_SELLING_SOLD_OUT_V1',
  })
  return delivery.messageKey === expectedMessageKey
}

const currentAutomaticRetryBriefCandidate = ({ hotelId, now }) => {
  const snapshot = (liveSnapshotStore[hotelId] ?? []).findLast(item => !item.forecastVerificationOnly)
  if (!snapshot) return null
  try {
    const observedAt = new Date(snapshot.observedAt)
    if (!Number.isFinite(observedAt.getTime())) return null
    const snapshotHour = shanghaiScheduleParts(observedAt).hourKey
    if (snapshotHour !== shanghaiScheduleParts(now).hourKey) return null
    return { snapshot, snapshotHour }
  } catch {
    return null
  }
}

const closeExpiredAutomaticRetryPreflight = (delivery, now) => {
  const resolution = delivery?.hotSellingRetryResolution
  if (
    resolution?.retryMode !== 'AUTOMATIC'
    || resolution.status !== 'SENDING'
    || resolution.deliveryId !== null
  ) return
  delivery.hotSellingRetryResolution = {
    ...resolution,
    status: 'SKIPPED',
    skippedReasonCode: 'AUTOMATIC_RETRY_WINDOW_CLOSED',
    completedAt: now.toISOString(),
  }
  persistWeComDeliveries()
}

const scheduledHotSellingAutomaticRetryTick = async () => {
  const now = new Date()
  for (const hotel of hotels) {
    const sourceDelivery = latestOriginalHotSellingDeliveryFor(hotel.hotelId)
    const decision = automaticHotSellingRetryDecision(sourceDelivery, now)
    if (decision === 'AUTOMATIC_RETRY_WINDOW_CLOSED') {
      closeExpiredAutomaticRetryPreflight(sourceDelivery, now)
      continue
    }
    if (!automaticHourlyCollectionEnabled) continue
    const config = weComConfigFor(hotel.hotelId)
    if (
      !config.webhookConfigured
      || !isBriefDeliveryTimeForConfig(now, 9, config)
    ) continue
    if (
      decision !== 'AUTOMATIC_RETRY_ALLOWED'
      && decision !== 'AUTOMATIC_RETRY_RECOVERY_REQUIRED'
    ) continue
    const candidate = currentAutomaticRetryBriefCandidate({
      hotelId: hotel.hotelId,
      now,
    })
    if (
      !candidate
      || candidate.snapshot.businessDate !== sourceDelivery.businessDate
      || !canonicalHotSellingSourceDelivery(
        hotel.hotelId,
        sourceDelivery,
      )
      || !hourlyBriefBundleDelivered({
        hotelId: hotel.hotelId,
        candidate,
        deliveriesByKey: weComDeliveriesByKey,
        now,
      })
    ) continue

    try {
      const result = await runHotSellingRetry({
        hotelId: hotel.hotelId,
        body: {
          expectedDeliveryId: sourceDelivery.deliveryId,
          operationKey: HOT_SELLING_AUTOMATIC_RETRY_OPERATION_KEY,
          reasonCode: 'RETRY_HOT_SELLING_SOLD_OUT',
        },
        messagePrefix: '系统安全补偿',
        retryMode: 'AUTOMATIC',
      })
      process.stdout.write(`${JSON.stringify({
        event: 'WECOM_HOT_SELLING_AUTOMATIC_RETRY_COMPLETED',
        hotelId: hotel.hotelId,
        sourceDeliveryId: sourceDelivery.deliveryId,
        overallStatus: result.overallStatus,
        skippedReasonCode: result.skippedReasonCode,
      })}\n`)
    } catch (error) {
      process.stderr.write(`${JSON.stringify({
        event: 'WECOM_HOT_SELLING_AUTOMATIC_RETRY_FAILED_CLOSED',
        hotelId: hotel.hotelId,
        sourceDeliveryId: sourceDelivery.deliveryId,
        reasonCode:
          error?.message ?? 'WECOM_HOT_SELLING_AUTOMATIC_RETRY_FAILED_CLOSED',
      })}\n`)
    }
  }
}

const scheduledHotSellingDeliveryWorkflowTick = async () => {
  if (scheduledHotSellingDeliveryWorkflowRunning) return
  scheduledHotSellingDeliveryWorkflowRunning = true
  try {
    await scheduledHotSellingAutomaticRetryTick()
    await scheduledHotSellingSoldOutDeliveryTick()
  } finally {
    scheduledHotSellingDeliveryWorkflowRunning = false
  }
}

const briefFor = (hotelId, { forecast = false } = {}) => {
  const hotel = selectedHotel(hotelId)
  const zhuzheRealtime = isZhuzhe016ShadowScope(hotel)
  const snapshot = zhuzheRealtime
    ? forecast ? zhuzhe016ForecastSnapshotFor(hotel) : zhuzhe016BroadcastSnapshotFor(hotel)
    : (liveSnapshotStore[hotelId] ?? []).at(-1)
  if (!snapshot) return null
  if (isGoldenSwanHotel(hotel)
    && (snapshot.vendorKey !== 'OTHER:金天鹅' || snapshot.completeness !== 'COMPLETE'
      || snapshot.businessDateBasis !== 'PMS_CONFIRMED')) return null
  const payloads = zhuzheRealtime
    ? (forecast ? createZhuzhe016FutureWeComPayloads : createZhuzhe016WeComPayloads)({ hotel, snapshot })
    : forecast && isZhuzheCloudHotel(hotel) ? createFutureBookingWeComPayloads(hotel, snapshot)
    : createReportMonitorWeComPayloads(
        monitorFromSnapshot(snapshot, hotel, null, hotSellingRoomTypesFor(hotelId).roomTypeCodes),
        {
          snapshot,
          briefId: snapshot.collectionRunId,
          orderDataRedacted: hotel.pmsSystemCode === 'MEITUAN_BIEYANGHONG',
        },
      )
  const delivery = [...weComDeliveriesByKey.values()]
    .filter(
      (item) =>
        item.hotelId === hotelId
        && item.cutoffAt === snapshot.observedAt
        && (!zhuzheRealtime || item.deliveryType === (forecast ? 'FUTURE_14D' : 'TODAY_REVENUE')),
    )
    .sort((left, right) =>
      String(right.attemptedAt).localeCompare(String(left.attemptedAt)))[0]
  return {
    briefId: snapshot.collectionRunId,
    ...(forecast ? { templateCode: 'FUTURE_14D' } : {}),
    businessDate: snapshot.businessDate,
    cutoffAt: snapshot.observedAt,
    revisionNo: 1,
    completenessCode: zhuzheRealtime ? 'COMPLETE' : snapshot.completeness,
    content:
      payloads.map((payload) => payload.text.content).join('\n\n——\n\n'),
    publishedAt: snapshot.observedAt,
    simulationRunId: snapshot.collectionRunId,
    deliveryStatus:
      delivery?.deliveryStatus
      ?? (weComConfigFor(hotelId).enabled
        ? 'WAITING_FOR_SCHEDULE'
        : 'DELIVERY_DISABLED'),
    simulationMode: false,
  }
}

const trustedDeviceReportContractByPath = new Map([
  ['/hotelpms/api/v1/report/jd01', 'ORDER_DETAIL'],
  ['/hotelpms/api/v2/report/jy09', 'FUTURE_OVERVIEW'],
  [
    '/hotelpms/api/v1/report/home/workbench/businessOverview',
    'BUSINESS_OVERVIEW',
  ],
  [
    '/hotelpms/api/v1/report/lion/manager/workbench/room',
    'PHYSICAL_INVENTORY',
  ],
  [
    '/hotelpms/api/v2/report/roomState/batchSearchBaseRoomForcasting',
    'ROOM_FORECAST',
  ],
])

const trustedDeviceSourceCodeFor = (source) => {
  let contract = null
  try {
    contract = trustedDeviceReportContractByPath.get(
      new URL(source.endpointUrl).pathname,
    ) ?? null
  } catch {
    contract = null
  }
  const prefix =
    contract === 'ORDER_DETAIL'
      ? 'REPORT_ORDER'
      : ['FUTURE_OVERVIEW', 'BUSINESS_OVERVIEW'].includes(contract)
        ? 'REPORT_REVENUE'
        : contract === 'ROOM_FORECAST'
          ? 'REPORT_ROOM_FORECAST'
          : contract === 'PHYSICAL_INVENTORY'
            ? 'REPORT_INVENTORY'
            : 'REPORT_UNKNOWN'
  return `${prefix}_${String(source.sourceId).slice(0, 8)}`
}

const trustedDevicePseudonymKeyFor = (hotel) => createHmac(
  'sha256',
  Buffer.from(pseudonymSecretKey, 'base64url'),
).update([
  'SFG_TRUSTED_DEVICE_PSEUDONYM_V1',
  hotel.tenantId,
  hotel.hotelId,
].join('\n')).digest('base64url')

const trustedDeviceConfigMaterial = (hotel) => {
  if (!trustedDeviceEligible(hotel)) {
    throw new Error('TRUSTED_DEVICE_DISABLED')
  }
  if (!reportSourcesByHotel.has(hotel.hotelId)) {
    ensureReportSourcesForEveryHotel()
  }
  const sources = (reportSourcesByHotel.get(hotel.hotelId) ?? []).map((source) => ({
    sourceId: source.sourceId,
    displayName: source.displayName,
    endpointUrl: source.endpointUrl,
    reportType: source.reportType,
    calculationRole: source.calculationRole,
    pollIntervalMinutes: source.pollIntervalMinutes,
    requestPayloadJson: source.requestPayloadJson,
    enabled: source.enabled,
  }))
  const requiredSourceContracts = sources
    .filter((source) => source.enabled)
    .map((source) => ({
      sourceId: source.sourceId,
      sourceCode: trustedDeviceSourceCodeFor(source),
      reportType: source.reportType,
    }))
    .sort((left, right) => left.sourceId.localeCompare(right.sourceId))
  const config = {
    schemaVersion: 2,
    phase: 'COLLECTION_CONFIG',
    hotel: {
      tenantId: hotel.tenantId,
      hotelId: hotel.hotelId,
      hotelCode: hotel.hotelCode,
      hotelName: hotel.hotelName,
      timezone: hotel.timezone,
    },
    sources,
    requiredSourceContracts,
    pseudonymKey: trustedDevicePseudonymKeyFor(hotel),
    hotSellingRoomTypeCodes:
      hotSellingRoomTypesFor(hotel.hotelId).roomTypeCodes,
    schedule: 'PMS_HOURLY_V1',
  }
  const encryptedSecrets = secretsForHotel(hotel.hotelId)
  const credentialEpochs = sources.map((source) => ({
    sourceId: source.sourceId,
    updatedAt: encryptedSecrets[source.sourceId]?.updatedAt ?? null,
  }))
  return {
    config,
    requiredSourceContracts,
    configDigest: createHash('sha256')
      .update(stableJson({ config, credentialEpochs }))
      .digest('hex'),
  }
}

const trustedDeviceCollectionConfig = (hotel, scopeReceipt, material = null) => {
  const resolved = material ?? trustedDeviceConfigMaterial(hotel)
  return {
    ...resolved.config,
    scopeReceipt,
  }
}

const trustedDeviceSnapshotHash = (snapshot) => createHash('sha256')
  .update(stableJson(snapshot))
  .digest('hex')

const acceptTrustedDeviceSnapshot = ({
  hotel,
  deviceId,
  snapshot,
  requiredSourceContracts,
}) => {
  if (!trustedDeviceEligible(hotel)) {
    throw new Error('TRUSTED_DEVICE_DISABLED')
  }
  validateTrustedDeviceSnapshot({
    snapshot,
    hotel,
    requiredSourceContracts,
    requiredPseudonymKey: trustedDevicePseudonymKeyFor(hotel),
  })
  const intakeStore = trustedDeviceStoreFor(hotel)
  const snapshotHash = trustedDeviceSnapshotHash(snapshot)
  const prior = liveSnapshotStore[hotel.hotelId] ?? []
  const pending = intakeStore.pendingCutover()
  const persistedPending = pending
    ? prior.find((candidate) =>
        candidate?.collectionRunId === pending.collectionRunId)
    : null
  if (persistedPending) {
    if (trustedDeviceSnapshotHash(persistedPending) !== pending.snapshotHash) {
      throw new Error('TRUSTED_DEVICE_CUTOVER_COMMIT_INVALID')
    }
    intakeStore.completeCutover({
      deviceId: pending.deviceId,
      collectionRunId: pending.collectionRunId,
      snapshotHash: pending.snapshotHash,
    })
  }
  const existing = prior.find((candidate) =>
    candidate?.collectionRunId === snapshot.collectionRunId)
  if (
    existing
    && trustedDeviceSnapshotHash(existing) !== snapshotHash
  ) throw new Error('TRUSTED_DEVICE_SNAPSHOT_ID_CONFLICT')
  const statusBefore = intakeStore.status().device
  const cutoverWasReady = Boolean(statusBefore?.cutoverReady)
  const beginsCutover =
    !cutoverWasReady && snapshot.completeness === 'COMPLETE'
  if (!cutoverWasReady && !beginsCutover) {
    if (existing) return { duplicate: true, authoritative: false }
    intakeStore.acceptSnapshot({ deviceId, snapshot })
    process.stdout.write(`${JSON.stringify({
      event: 'TRUSTED_DEVICE_SHADOW_SNAPSHOT_ACCEPTED',
      hotelId: hotel.hotelId,
      deviceId,
      collectionRunId: snapshot.collectionRunId,
      completeness: snapshot.completeness,
    })}\n`)
    return { duplicate: false, authoritative: false }
  }
  if (existing && !statusBefore?.cutoverPending) {
    activateChangedPmsFromCompleteSnapshot(hotel.hotelId, snapshot)
    return { duplicate: true, authoritative: true }
  }
  if (!existing) {
    migrateTrustedPseudonymAliases(hotel, snapshot)
  }
  if (beginsCutover) {
    intakeStore.beginCutover({
      deviceId,
      snapshot,
      snapshotHash,
      allowPendingReplacement: Boolean(pending && !persistedPending),
    })
  }
  if (!existing) {
    recordAnalyticsSnapshot(snapshot)
    appendAndPersistSnapshot(
      liveSnapshotStore,
      liveSnapshotPath,
      snapshot,
    )
  }
  intakeStore.acceptSnapshot({ deviceId, snapshot })
  if (beginsCutover) intakeStore.completeCutover({
    deviceId,
    collectionRunId: snapshot.collectionRunId,
    snapshotHash,
  })
  const currentControl = businessDayControlFor(hotel.hotelId)
  if (
    currentControl.businessDate !== snapshot.businessDate
    || currentControl.mode !== 'PMS_CONFIRMED'
    || currentControl.businessDateStartedAt !== snapshot.businessDateStartedAt
  ) {
    businessDayControlsByHotel.set(hotel.hotelId, {
      businessDate: snapshot.businessDate,
      mode: 'PMS_CONFIRMED',
      source: 'PMS_NIGHT_AUDIT_API',
      businessDateStartedAt: snapshot.businessDateStartedAt ?? null,
      updatedAt: new Date().toISOString(),
    })
    persistBusinessDayControls()
  }
  activateChangedPmsFromCompleteSnapshot(hotel.hotelId, snapshot)
  process.stdout.write(`${JSON.stringify({
    event: existing
      ? 'TRUSTED_DEVICE_SNAPSHOT_REPLAYED'
      : 'TRUSTED_DEVICE_SNAPSHOT_ACCEPTED',
    hotelId: hotel.hotelId,
    deviceId,
    collectionRunId: snapshot.collectionRunId,
    completeness: snapshot.completeness,
  })}\n`)
  return { duplicate: Boolean(existing), authoritative: true }
}

const bearerTokenFor = (request) => {
  const authorization = request.headers.authorization ?? ''
  return authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : ''
}

const parseCookies = (request) => Object.fromEntries(
  String(request.headers.cookie ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const separator = part.indexOf('=')
      if (separator <= 0) return ['', '']
      const name = part.slice(0, separator)
      const rawValue = part.slice(separator + 1)
      try {
        return [name, decodeURIComponent(rawValue)]
      } catch {
        return [name, '']
      }
    })
    .filter(([name]) => name),
)

const browserOriginAllowed = (request) => {
  const origin = String(request.headers.origin ?? '').trim()
  return !origin || allowedBrowserOrigins.has(origin)
}

const clientAddressFor = (request) => {
  const remoteAddress = String(request.socket?.remoteAddress ?? '')
  const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1']
    .includes(remoteAddress)
  const forwarded = loopback
    ? String(request.headers['x-forwarded-for'] ?? '')
      .split(',')[0]
      .trim()
    : ''
  const candidate = forwarded || remoteAddress || 'unknown'
  return candidate.slice(0, 96)
}

const auditSecurityEvent = ({
  action,
  outcome,
  request,
  principal = null,
  hotelId = null,
  targetAccountId = null,
  reasonCode = null,
  username = null,
  storeScopeConfirmation = null,
  hotelNameChange = null,
}) => {
  mkdirSync(dirname(securityAuditPath), { recursive: true })
  const sourceFingerprint = createHash('sha256')
    .update(clientAddressFor(request), 'utf8')
    .digest('hex')
    .slice(0, 24)
  const usernameFingerprint = username
    ? createHash('sha256')
      .update(String(username).trim().toLocaleLowerCase(), 'utf8')
      .digest('hex')
      .slice(0, 24)
    : null
  appendFileSync(
    securityAuditPath,
    `${JSON.stringify({
      occurredAt: new Date().toISOString(),
      action: String(action).slice(0, 96),
      outcome: String(outcome).slice(0, 32),
      actorAccountId: principal?.id ?? null,
      targetAccountId,
      hotelId,
      reasonCode,
      usernameFingerprint,
      sourceFingerprint,
      ...(hotelNameChange ? { hotelNameChange } : {}),
      ...(storeScopeConfirmation
        && ['ADMIN_OFFICIAL_NAME_CONFIRMATION', 'ADMIN_INDEPENDENT_ID_CONFIRMATION'].includes(storeScopeConfirmation.basis)
        && /^[a-f0-9]{64}$/u.test(storeScopeConfirmation.pmsHotelIdFingerprint ?? '')
        && (storeScopeConfirmation.basis !== 'ADMIN_OFFICIAL_NAME_CONFIRMATION'
          || validBieyanghongDeclaredPmsHotelName(storeScopeConfirmation.declaredPmsHotelName))
        ? { storeScopeConfirmation: {
          basis: storeScopeConfirmation.basis,
          pmsHotelIdFingerprint: storeScopeConfirmation.pmsHotelIdFingerprint,
          ...(storeScopeConfirmation.basis === 'ADMIN_OFFICIAL_NAME_CONFIRMATION'
            ? { declaredPmsHotelName: storeScopeConfirmation.declaredPmsHotelName } : {}),
        } } : {}),
    })}\n`,
    { encoding: 'utf8', mode: 0o600 },
  )
}

const secureCookieAttribute = authCookieSecure ? '; Secure' : ''
const authCookieHeaders = (bundle) => ({
  'set-cookie': [
    `ota_refresh=${encodeURIComponent(bundle.refreshToken)}; `
      + `Path=${authCookiePath}; `
      + `Max-Age=${bundle.refreshExpiresInSeconds}; HttpOnly; `
      + `SameSite=Strict${secureCookieAttribute}`,
    `ota_csrf=${encodeURIComponent(bundle.csrfToken)}; `
      + `Path=/; Max-Age=${bundle.refreshExpiresInSeconds}; `
      + `SameSite=Strict${secureCookieAttribute}`,
  ],
})

const expiredAuthCookieHeaders = () => ({
  'set-cookie': [
    `ota_refresh=; Path=${authCookiePath}; Max-Age=0; HttpOnly; `
      + `SameSite=Strict${secureCookieAttribute}`,
    `ota_csrf=; Path=/; Max-Age=0; SameSite=Strict${secureCookieAttribute}`,
  ],
})

const publicAuthSession = (bundle) => {
  const {
    refreshToken: _refreshToken,
    csrfToken: _csrfToken,
    refreshExpiresInSeconds: _refreshExpiresInSeconds,
    ...session
  } = bundle
  return session
}

const refreshInputFor = (request) => {
  const cookies = parseCookies(request)
  const csrfHeader = String(request.headers['x-csrf-token'] ?? '')
  const csrfCookie = String(cookies.ota_csrf ?? '')
  const csrfMatches = csrfHeader.length > 0
    && csrfHeader.length === csrfCookie.length
    && timingSafeEqual(
      Buffer.from(csrfHeader, 'utf8'),
      Buffer.from(csrfCookie, 'utf8'),
    )
  return {
    refreshToken: cookies.ota_refresh ?? '',
    csrfToken: csrfMatches ? csrfHeader : '',
  }
}

const LOGIN_RATE_WINDOW_MS = 15 * 60_000
const LOGIN_RATE_BLOCK_MS = 15 * 60_000
const LOGIN_RATE_ACCOUNT_MAX_FAILURES = 5
const LOGIN_RATE_SOURCE_MAX_FAILURES = 25
const loginRateState = new Map()

const loginRateKeysFor = (request, username) => {
  const source = clientAddressFor(request)
  const normalizedUsername = String(username).trim().toLocaleLowerCase()
  const keyFor = (scope) => createHash('sha256')
    .update(scope, 'utf8')
    .digest('hex')
  return [
    {
      key: keyFor(`ACCOUNT:${source}:${normalizedUsername}`),
      maxFailures: LOGIN_RATE_ACCOUNT_MAX_FAILURES,
    },
    {
      key: keyFor(`SOURCE:${source}`),
      maxFailures: LOGIN_RATE_SOURCE_MAX_FAILURES,
    },
  ]
}

const loginRateLimited = ({ key, maxFailures }) => {
  const current = loginRateState.get(key)
  if (!current) return false
  const now = Date.now()
  if (current.blockedUntil > now) return true
  if (current.windowStartedAt + LOGIN_RATE_WINDOW_MS <= now) {
    loginRateState.delete(key)
    return false
  }
  return current.failures >= maxFailures
}

const recordLoginFailure = ({ key, maxFailures }) => {
  const now = Date.now()
  const current = loginRateState.get(key)
  const active = current && current.windowStartedAt + LOGIN_RATE_WINDOW_MS > now
    ? current
    : { failures: 0, windowStartedAt: now, blockedUntil: 0 }
  active.failures += 1
  if (active.failures >= maxFailures) {
    active.blockedUntil = now + LOGIN_RATE_BLOCK_MS
  }
  loginRateState.set(key, active)
}

const requireAuth = (request, response) => {
  const principal = authStore.principal(bearerTokenFor(request))
  if (!principal) {
    json(response, 401, { code: 'REVIEW_SESSION_REQUIRED' })
    return null
  }
  return principal
}

const isPlatformAdmin = (principal) =>
  Boolean(principal?.roles?.includes('PLATFORM_ADMIN'))

const canConfigureHotels = (principal) => isPlatformAdmin(principal)

const canConfigureRevenue = (principal) =>
  canConfigureHotels(principal)
  || Boolean(principal?.roles?.includes('OTA_OPERATION_MANAGER'))

const REVENUE_WRITE_SUFFIXES = new Set([
  '/occupancy-targets',
  '/hot-selling-room-types',
  '/room-type-configuration',
])

const isRevenueWriteSuffix = (suffix) => {
  if (REVENUE_WRITE_SUFFIXES.has(suffix)) return true
  const targetMatch = suffix.match(/^\/configuration\/targets\/([^/]+)$/u)
  return Boolean(targetMatch && SIMULATION_HOTEL_ID.test(targetMatch[1]))
}

const ASSIGNABLE_REVIEW_ROLES = new Set([
  'PLATFORM_ADMIN',
  'GENERAL_MANAGER',
  'OTA_OPERATION_MANAGER',
  'OTA_OPERATION_ASSISTANT',
  'CEO',
  'REGIONAL_MANAGER',
])

const REPAIR_WRITE_SUFFIXES = new Set([
  '/bieyanghong-workspace',
  '/bieyanghong-repair',
  '/ota-controlled-logins',
  '/ota-controlled-login-verifications',
  '/luopan-browser-session-validations',
  '/pms-login-config',
  '/yilian-cloud-repair',
  '/trusted-device/bootstrap',
  '/trusted-device/enrollment',
  '/trusted-device/scope-approval',
])

const assignableReviewRoles = (roles) =>
  roles.length > 0 && roles.every((role) => ASSIGNABLE_REVIEW_ROLES.has(role))

const canAccessHotel = (principal, hotelId) =>
  isPlatformAdmin(principal)
  || Boolean(principal?.hotelIds?.includes(hotelId))

const rejectForbidden = (response) => {
  json(response, 403, { code: 'REVIEW_ACCOUNT_SCOPE_FORBIDDEN' })
}

const pmsSystemSourceTemplate = (code) => code === 'MEITUAN_BIEYANGHONG'
  ? defaultReportSources({ forecastEnabled: false })
  : code === 'YILIAN_CLOUD' ? defaultYilianReportSources() : []

const pmsVendorTemplateFor = hotel => pmsVendorReportTemplate({
  hotel,
  hotels,
  reportSourcesByHotel,
  sourceProofsFor: donor => (liveSnapshotStore[donor.hotelId] ?? [])
    .map(snapshot => snapshot.pmsReportSourceProof).filter(Boolean),
  legacySnapshotsFor: donor => liveSnapshotStore[donor.hotelId] ?? [],
  legacyDefinitionsFor: donor => pmsSystemSourceTemplate(donor.pmsSystemCode),
  zhuzheShadowFor: donor => isZhuzhe016ShadowScope(donor)
    ? loadZhuzhe016ShadowStatus(zhuzhe016ShadowPath, donor) : null,
})

const pmsSourcesSignature = hotelId => createHash('sha256')
  .update(JSON.stringify(reportSourcesByHotel.get(hotelId) ?? [])).digest('hex')

const pmsVendorTemplateView = hotel => ({
  template: pmsVendorTemplateFor(hotel),
  sourcesSignature: pmsSourcesSignature(hotel.hotelId),
})

const pmsSystemChangeBusy = (hotelId) => {
  const scopedLocks = [
    liveCollectionLocks, pmsCookieValidationLocks, activeLuopanRepairsByHotel,
    activeBieyanghongRepairsByHotel, activeYilianRepairsByHotel,
    activeYilianWeComResultDeliveriesByHotel, weComDeliveryLocks,
    otaSourceRefreshLocks, otaControlledLoginLocks, otaControlledLoginCleanupLocks,
    futureDemandRiskDeliveryQueues,
  ]
  return (pmsHotelWriteRequestsByHotel.get(hotelId) ?? 0) > 0
    || [...weComDeliveryLocks.values()].some(operation => operation.hotelId === hotelId)
    || [...weComDeliveryLocks.keys()].some(key => String(key).startsWith(`ota-hourly-forecast:${hotelId}:`))
    || scopedLocks.some((locks) => [...locks.keys()].some((key) =>
    key === hotelId || String(key).startsWith(`${hotelId}:`)))
    // These operations use client operation keys rather than hotel keys.
    || weComManualReplayLocks.size > 0 || weComHotSellingRetryLocks.size > 0
    || bieyanghongTargetedRecoveryLocks.size > 0
    || scheduledHotSellingDeliveryWorkflowRunning
}

const renameHotelFromConsole = (hotel, body, request, principal) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).sort().join(',') !== 'expectedRowVersion,hotelName'
    || !validHotelDisplayName(body.hotelName)
    || !Number.isSafeInteger(body.expectedRowVersion) || body.expectedRowVersion < 1) {
    throw new Error('HOTEL_NAME_INVALID')
  }
  const { hotelId, hotelName: previousName, rowVersion } = hotel
  if (selectedHotel(hotelId) !== hotel || rowVersion !== body.expectedRowVersion) {
    throw new Error('HOTEL_NAME_VERSION_CONFLICT')
  }
  const hotelName = body.hotelName.trim()
  if (previousName === hotelName) return hotel
  // Avoid invalidating in-flight row-version checks for this hotel's login or collection.
  if (liveCollectionLocks.has(hotelId) || liveCollectionLocks.has(hotelId + ':ISOLATED_NON_PUBLISHING')
    || pmsCookieValidationLocks.has(hotelId) || activeYilianRepairsByHotel.has(hotelId)) {
    throw new Error('HOTEL_NAME_BUSY')
  }
  if (!simulationHotelPath) throw new Error('HOTEL_NAME_PERSIST_FAILED')
  const updated = { ...hotel, hotelName, rowVersion: rowVersion + 1 }
  if (hotel.pmsSystemCode === 'YILIAN_CLOUD' && !hotel.yilianSelectionName
    && (hotel.collectionEnabled || yilianRepairStatusRecordFor(hotelId).lastSucceededAt)) {
    updated.yilianSelectionName = previousName
  }
  try {
    persistSimulationHotels(registeredHotels().map(row => row === hotel ? updated : row))
  } catch {
    throw new Error('HOTEL_NAME_PERSIST_FAILED')
  }
  Object.assign(hotel, updated)
  try {
    auditSecurityEvent({ request, principal, hotelId, action: 'HOTEL_NAME_CHANGED', outcome: 'SUCCEEDED',
      hotelNameChange: { previousName, hotelName, resultingRowVersion: updated.rowVersion } })
  } catch {
    process.stderr.write('REVIEW_HOTEL_NAME_AUDIT_APPEND_FAILED\n')
  }
  return hotel
}

const deleteHotelFromConsole = ({ hotelId, tenantId, body, principal }) => {
  const index = hotels.findIndex(hotel => hotel.hotelId === hotelId && hotel.tenantId === tenantId)
  if (index < 0) throw new Error('REVIEW_HOTEL_NOT_FOUND')
  const hotel = hotels[index]
  if (!body || typeof body !== 'object' || Array.isArray(body) || body.confirmDelete !== true
    || body.confirmHotelCode !== hotel.hotelCode || body.reasonCode !== 'DELETE_HOTEL_FROM_CONSOLE'
    || !Number.isSafeInteger(body.expectedRowVersion) || body.expectedRowVersion < 1) {
    throw new Error('HOTEL_DELETE_CONFIRMATION_INVALID')
  }
  if (hotel.rowVersion !== body.expectedRowVersion) throw new Error('HOTEL_DELETE_VERSION_CONFLICT')
  const goldenLogin = isGoldenSwanHotel(hotel) ? goldenSwanLoginManager.status({ hotel })?.state : null
  if (pmsSystemChangeBlockedHotelIds.has(hotelId) || pmsSystemChangeBusy(hotelId) || goldenSwanMobileNoticeLocks.has(hotelId)
    || ['PREPARING', 'VERIFYING'].includes(goldenLogin)) throw new Error('HOTEL_DELETE_BUSY')
  if (!simulationHotelPath) throw new Error('HOTEL_DELETE_PERSIST_FAILED')
  const deletedAt = new Date().toISOString()
  const tombstone = { ...hotel, lifecycleStatus: 'DELETED', collectionEnabled: false, messageEnabled: false,
    deletedAt, deletedByAccountId: principal.id, deleteReasonCode: body.reasonCode, rowVersion: hotel.rowVersion + 1 }
  try { persistSimulationHotels(registeredHotels().map(record => record.hotelId === hotelId ? tombstone : record)) }
  catch { throw new Error('HOTEL_DELETE_PERSIST_FAILED') }
  deletedHotelsById.set(hotelId, tombstone)
  hotels.splice(index, 1)
  goldenSwanMobileRepair.revokeHotel(hotelId)
  if (isGoldenSwanHotel(hotel)) goldenSwanLoginManager.revokeHotel(hotel)
  goldenSwanReauthSignatures.delete(hotelId)
  goldenSwanSavedChallenges.delete(hotelId)
  goldenSwanMobileNoticeTimes.delete(hotelId)
  luopanRepairChallengeStore.revokeHotel(hotelId)
  bieyanghongRepairChallengeStore.revokeHotel(hotelId)
  trustedDeviceIntakeStores.delete(hotelId)
  return { hotelId, deletedAt, resultingRowVersion: tombstone.rowVersion }
}

const applyPmsSystemChangeState = (transaction) => {
  const { hotelId, nextHotel, changedAt, roomTypeRowVersion } = transaction
  const index = hotels.findIndex((hotel) => hotel.hotelId === hotelId)
  if (index < 0 || hotels[index].tenantId !== nextHotel.tenantId) {
    throw new Error('PMS_SYSTEM_CHANGE_TRANSACTION_INVALID')
  }
  pmsSystemChangeBlockedHotelIds.add(hotelId)
  hotels[index] = { ...nextHotel }
  reportSourcesByHotel.set(hotelId,
    transaction.nextReportSources ?? pmsSystemSourceTemplate(nextHotel.pmsSystemCode))
  cookieSecretsByHotel.delete(hotelId)
  invalidCookieSecretHotelIds.delete(hotelId)
  unreadableCookieSecretsByHotel.delete(hotelId)
  pmsLoginSecretsByHotel.delete(hotelId)
  luopanBrowserConfigsByHotel.delete(hotelId)
  luopanSessionStatesByHotel.delete(hotelId)
  if (nextHotel.pmsSystemCode === 'LUOPAN_CLOUD') {
    luopanBrowserConfigsByHotel.set(hotelId, defaultLuopanBrowserConfig())
  }
  yilianRepairStatusesByHotel.delete(hotelId)
  if (nextHotel.pmsSystemCode === 'YILIAN_CLOUD') {
    yilianRepairStatusesByHotel.set(hotelId, {
      ...defaultYilianRepairStatus(),
      trigger: YILIAN_INITIAL_ACTIVATION_TRIGGER,
      sourceCount: 3,
    })
  }
  // The encrypted archive retains all former PMS snapshots. Remove them from
  // active state so every current-data consumer (including manual replay and
  // physical-room catalogs) starts with the new manufacturer's first read.
  liveSnapshotStore[hotelId] = []
  businessDayControlsByHotel.delete(hotelId)
  hotSellingRoomTypesByHotel.set(hotelId, {
    roomTypeCodes: [], mappings: [], rowVersion: roomTypeRowVersion,
    updatedAt: changedAt,
  })
  trustedDeviceIntakeStores.delete(hotelId)
  latestLuopanRepairChallengeHashByHotel.delete(hotelId)
  lastScheduledCollectionSlotByHotel.delete(hotelId)
  lastScheduledLuopanRecoveryAtByHotel.delete(hotelId)
  lastScheduledYilianRecoveryAtByHotel.delete(hotelId)
  for (const key of Object.keys(futureDemandRiskStates)) {
    if (key.startsWith(`${hotelId}:`)) delete futureDemandRiskStates[key]
  }
  // Write the cleared authorization documents before the new hotel record.
  // A durable pending journal replays this exact per-hotel reset on restart
  // if any write fails, preserving other hotels' most recent documents.
  persistCookieSecrets()
  persistPmsLoginSecrets()
  persistLuopanSessionStates()
  persistLuopanBrowserConfigs()
  persistYilianRepairStatuses()
  persistBusinessDayControls()
  persistRoomTypeMappings()
  persistHotSellingRoomTypes()
  persistFutureDemandRiskStates()
  atomicWritePrivateJson(liveSnapshotPath, liveSnapshotStore)
  persistReportSources()
  persistSimulationHotels()
}

const normalizePmsSystemChangeTransaction = (candidate) => {
  const nextHotel = normalizeSimulationHotel(candidate?.nextHotel)
  if (candidate?.version !== 1 || !SIMULATION_HOTEL_ID.test(candidate?.transactionId ?? '')
    || !nextHotel || candidate.hotelId !== nextHotel.hotelId
    || candidate.changedAt !== nextHotel.pmsChangedAt
    || nextHotel.collectionEnabled !== false
    || !Number.isInteger(candidate.roomTypeRowVersion) || candidate.roomTypeRowVersion < 1) {
    throw new Error('PMS_SYSTEM_CHANGE_TRANSACTION_INVALID')
  }
  const nextReportSources = candidate.nextReportSources === undefined ? undefined
    : normalizeReportSources(candidate.nextReportSources.map(source => ({
      ...source, rowVersion: source.rowVersion - 1,
    })))
  return { ...candidate, nextHotel, nextReportSources }
}

const recoverPmsSystemChangeTransaction = () => {
  if (!pmsSystemChangeJournalPath || !existsSync(pmsSystemChangeJournalPath)) return
  try {
    const transaction = normalizePmsSystemChangeTransaction(JSON.parse(
      readFileSync(pmsSystemChangeJournalPath, 'utf8'),
    ))
    applyPmsSystemChangeState(transaction)
    unlinkSync(pmsSystemChangeJournalPath)
    pmsSystemChangeBlockedHotelIds.delete(transaction.hotelId)
    process.stdout.write('PMS_SYSTEM_CHANGE_TRANSACTION_RECOVERED\n')
  } catch {
    // Never start HTTP handlers or schedulers with partially switched files.
    throw new Error('PMS_SYSTEM_CHANGE_RECOVERY_REQUIRED')
  }
}

const changeHotelPmsSystem = (hotelId, body) => {
  const hotel = selectedHotel(hotelId)
  const code = body?.pmsSystemCode
  const name = code === 'OTHER' && typeof body?.pmsSystemName === 'string'
    ? body.pmsSystemName.trim() : PMS_SYSTEM_NAMES[code]
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || body.reasonCode !== 'CHANGE_HOTEL_PMS_SYSTEM' || body.confirmChange !== true
    || !PMS_SYSTEM_CODES.has(code) || typeof name !== 'string' || !name || name.length > 80
    || !Number.isInteger(body.expectedRowVersion) || body.expectedRowVersion < 1) {
    throw new Error('PMS_SYSTEM_CHANGE_INVALID')
  }
  if (hotel.rowVersion !== body.expectedRowVersion) {
    throw new Error('PMS_SYSTEM_VERSION_CONFLICT')
  }
  if (hotel.pmsSystemCode === code && (code !== 'OTHER' || hotel.pmsSystemName === name)) return hotel
  if (pmsSystemChangeJournalPath && existsSync(pmsSystemChangeJournalPath)) {
    throw new Error('PMS_SYSTEM_CHANGE_RECOVERY_REQUIRED')
  }
  if (pmsSystemChangeBusy(hotelId)) throw new Error('PMS_SYSTEM_CHANGE_BUSY')
  const transactionId = randomUUID()
  const changedAt = new Date().toISOString()
  const transaction = {
    version: 1, transactionId, hotelId, changedAt,
    roomTypeRowVersion: hotSellingRoomTypesFor(hotelId).rowVersion + 1,
    nextHotel: {
      ...publicSimulationHotel(hotel), pmsSystemCode: code, pmsSystemName: name, pmsChangedAt: changedAt,
      collectionEnabled: false, configuredMockConnectors: 0,
      rowVersion: hotel.rowVersion + 1,
    },
  }
  const sourceTemplate = pmsSystemSourceTemplate(code)
  const verifiedTemplate = pmsVendorTemplateFor(transaction.nextHotel)
  const nextReportSources = verifiedTemplate
    ? applyPmsVendorReportTemplate(sourceTemplate, verifiedTemplate) : sourceTemplate
  transaction.nextReportSources = normalizeReportSources(nextReportSources
    .map(source => ({ ...source, rowVersion: source.rowVersion - 1 })))
  if (!pmsSystemChangeJournalPath || !liveSnapshotPath) {
    throw new Error('PMS_SYSTEM_CHANGE_PERSIST_FAILED')
  }
  let persistPhase = 'PREPARE_ARCHIVE'
  let archivePlaintextBytes = null
  try {
    const archivePath = join(dirname(pmsSystemChangeJournalPath), 'pms-system-history',
      hotelId, `${transactionId}.json`)
    const formerPmsState = {
      hotel, reportSources: reportSourcesByHotel.get(hotelId) ?? [],
      cookieSecrets: cookieSecretsByHotel.get(hotelId) ?? {},
      unreadableCookieSecretDocument: unreadableCookieSecretsByHotel.get(hotelId) ?? null,
      pmsLoginSecret: pmsLoginSecretsByHotel.get(hotelId) ?? null,
      luopanBrowserConfig: luopanBrowserConfigsByHotel.get(hotelId) ?? null,
      luopanSession: luopanSessionStatesByHotel.get(hotelId) ?? null,
      yilianRepairStatus: yilianRepairStatusesByHotel.get(hotelId) ?? null,
      snapshots: liveSnapshotStore[hotelId] ?? [],
      businessDayControl: businessDayControlsByHotel.get(hotelId) ?? null,
      hotSellingRoomTypes: hotSellingRoomTypesFor(hotelId),
      futureDemandRiskStates: Object.fromEntries(Object.entries(futureDemandRiskStates)
        .filter(([key]) => key.startsWith(`${hotelId}:`))),
    }
    persistPhase = 'SERIALIZE_ARCHIVE'
    const archivePlaintext = JSON.stringify(formerPmsState)
    archivePlaintextBytes = Buffer.byteLength(archivePlaintext, 'utf8')
    persistPhase = 'ENCRYPT_ARCHIVE'
    const archiveRecord = encryptCookie(archivePlaintext, cookieSecretKey,
      `pms-system-archive:${hotelId}:${transactionId}`)
    persistPhase = 'WRITE_ARCHIVE'
    atomicWritePrivateJson(archivePath, {
      version: 1, transactionId, archivedAt: changedAt,
      record: archiveRecord,
    })
    persistPhase = 'WRITE_JOURNAL'
    atomicWritePrivateJson(pmsSystemChangeJournalPath, transaction)
    persistPhase = 'APPLY_ACTIVE_STATE'
    applyPmsSystemChangeState(transaction)
    persistPhase = 'REMOVE_JOURNAL'
    unlinkSync(pmsSystemChangeJournalPath)
    pmsSystemChangeBlockedHotelIds.delete(hotelId)
    return hotels.find((candidate) => candidate.hotelId === hotelId)
  } catch (error) {
    const allowedFailureCodes = new Set([
      'COOKIE_VALUE_INVALID', 'COOKIE_SECRET_KEY_INVALID', 'COOKIE_SECRET_SCOPE_INVALID',
      'EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'EIO', 'ENOENT', 'EISDIR', 'ENOTDIR',
      'EMFILE', 'ENFILE', 'ENAMETOOLONG', 'EEXIST',
    ])
    const rawFailureCode = error?.code ?? error?.message
    process.stderr.write(`${JSON.stringify({
      event: 'PMS_SYSTEM_CHANGE_PERSIST_FAILED', hotelId, phase: persistPhase,
      reasonCode: allowedFailureCodes.has(rawFailureCode) ? rawFailureCode : 'PERSISTENCE_ERROR',
      archivePlaintextBytes,
    })}\n`)
    // If preparation failed no live state was changed. Once the journal was
    // committed, keep this hotel blocked until recovery completes on restart.
    if (existsSync(pmsSystemChangeJournalPath)) pmsSystemChangeBlockedHotelIds.add(hotelId)
    throw new Error('PMS_SYSTEM_CHANGE_PERSIST_FAILED')
  }
}

recoverPmsSystemChangeTransaction()

const forecastWeather = createHourlyWeatherReader({
  host: process.env.OTA_009_FORECAST_WEATHER_HOST?.trim(),
  apiKey: process.env.OTA_009_FORECAST_WEATHER_API_KEY?.trim(),
})
const forecastHotel = () => hotels.find(hotel => hotel.hotelId === HOURLY_FORECAST_HOTEL_ID
  && hotel.tenantId === HOURLY_FORECAST_TENANT_ID && hotel.hotelCode === '009')
const forecastPms = (snapshot, hotel, date = snapshot?.businessDate) => {
  if (!snapshot || snapshot.forecastVerificationOnly || snapshot.hotelId !== hotel?.hotelId || snapshot.tenantId !== hotel.tenantId
    || snapshot.sourceSystem !== hotel.pmsSystemCode || snapshot.businessDateBasis !== 'PMS_CONFIRMED'
    || snapshot.completeness === 'UNAVAILABLE') return null
  try { assertCurrentPmsSnapshot(hotel.hotelId, snapshot) } catch { return null }
  const evidence = projectHourlyPmsByStayDate(snapshot, date)
  return evidence ? { ...evidence, snapshot, sourceBusinessDate: snapshot.businessDate } : null
}
const forecastPmsRows = (hotel, date, includeFutureDaily = false) => (liveSnapshotStore[hotel?.hotelId] ?? [])
  .filter(snapshot => snapshot.businessDate === date || (includeFutureDaily && snapshot.businessDate < date))
  .map(snapshot => forecastPms(snapshot, hotel, date)).filter(Boolean)
const nearestForecastPmsRow = (rows, cutoff) => {
  const distance = row => Math.abs(Date.parse(row.observedAt) - cutoff)
  return rows.filter(row => distance(row) <= 10 * 60_000).sort((a, b) => distance(a) - distance(b))[0] ?? null
}
const forecastProofPath = process.env.OTA_009_FORECAST_RECONCILIATION_PATH?.trim()
  || (dataPath ? join(dirname(dataPath), 'ota-009-meituan-reconciliation.json') : null)
const forecastProofDays = () => {
  if (!forecastProofPath) return null
  try {
    const stat = statSync(forecastProofPath)
    if (!stat.isFile() || stat.size > 1_000_000) return null
    const evidence = JSON.parse(readFileSync(forecastProofPath, 'utf8'))
    if (evidence?.version !== 1 || evidence.hotelId !== HOURLY_FORECAST_HOTEL_ID
      || evidence.tenantId !== HOURLY_FORECAST_TENANT_ID || evidence.source !== 'VERIFIED_MEITUAN_REPORT') return null
    return evidence.days && typeof evidence.days === 'object' && !Array.isArray(evidence.days) ? evidence.days : null
  } catch { return null }
}
const finalizedForecastProof = (row, date, asOf) => {
  if (row?.businessDate !== date || row.final?.verified !== true) return null
  const cutover = Date.parse(`${date}T00:00:00+08:00`) + 86_400_000
  const verifiedAt = Date.parse(row.final.verifiedAt)
  return verifiedAt >= cutover && verifiedAt <= asOf ? row.final : null
}
const forecastPlatformProof = (date) => {
  const row = forecastProofDays()?.[date]
  if (row?.businessDate !== date) return null
  const beginning = Date.parse(`${date}T00:00:00+08:00`)
  const now = Date.now()
  const final = finalizedForecastProof(row, date, now)
  const evidenceAt = Date.parse(row.evidence?.observedAt)
  const hourly = Object.fromEntries(Array.from({ length: 24 }, (_, index) => index + 1).flatMap(hour => {
    if (row.evidence?.source === 'MEITUAN_OFFICIAL_ORDER_EXPORT'
      && evidenceAt >= beginning + hour * 3_600_000 && evidenceAt <= now
      && Array.isArray(row.evidence.pendingHours) && row.evidence.pendingHours.includes(hour)) {
      return [[hour, null]]
    }
    const value = row.hourly?.[hour]
    const verifiedAt = Date.parse(value?.verifiedAt)
    return value?.verified === true && value.hour === hour && Number.isSafeInteger(value.netRooms)
      && Math.abs(value.netRooms) <= 10_000 && verifiedAt >= beginning + hour * 3_600_000 && verifiedAt <= now
      ? [[hour, value.netRooms]] : []
  }))
  return { final, hourly }
}
const forecastAutomatic = process.env.OTA_009_FORECAST_CAPTURE_ENABLED === 'true'
const forecastWeCom = forecastAutomatic && process.env.OTA_009_FORECAST_WECOM_ENABLED === 'true'
const forecastBrowseTrial = createBrowseShadowTrial({
  path: dataPath ? join(dirname(dataPath), 'ota-009-browse-trial.json') : null,
  readClose({ date }) {
    if (!forecastHotel()) throw new Error('OTA_CLOUD_FORECAST_BINDING_REQUIRED')
    return cloudBrowserRequest({ tenantId: HOURLY_FORECAST_TENANT_ID, hotelId: HOURLY_FORECAST_HOTEL_ID,
      platformCode: 'MEITUAN', actorId: CLOUD_FORECAST_ACTOR_ID, action: 'forecast-day-close',
      businessDate: date }, { timeoutMs: 130_000 })
  },
  onError(error) {
    const code = /^(?:OTA_CLOUD|MEITUAN_DATA|OTA_BROWSE)_[A-Z0-9_]{1,80}$/.test(error?.message ?? '')
      ? error.message : 'OTA_BROWSE_TRIAL_CLOSE_FAILED'
    process.stderr.write(`${JSON.stringify({ event: 'OTA_009_BROWSE_TRIAL_CLOSE_FAILED', code })}\n`)
  },
})
const hourlyForecastPilot = createHourlyForecastPilot({
  readHotelName: () => forecastHotel()?.hotelName,
  browseTrial: forecastBrowseTrial,
  path: dataPath ? join(dirname(dataPath), 'ota-009-hourly-forecast.json') : null,
  automaticCapture: forecastAutomatic,
  captureRoomNights: true,
  wecomEnabled: forecastWeCom,
  weatherConfigured: Boolean(forecastWeather),
  roomCalibrationConfigured: Boolean(forecastProofDays()),
  readWeather: forecastWeather,
  async readMeituan({ includeBooking, includeRoomNights, roomNightsOnly }) {
    if (!forecastHotel()) throw new Error('OTA_HOURLY_SCOPE_UNAVAILABLE')
    return cloudBrowserRequest({ tenantId: HOURLY_FORECAST_TENANT_ID, hotelId: HOURLY_FORECAST_HOTEL_ID,
      platformCode: 'MEITUAN', actorId: CLOUD_FORECAST_ACTOR_ID, action: 'forecast-source',
      includeBooking, includeRoomNights, ...(roomNightsOnly ? { roomNightsOnly: true } : {}) }, { timeoutMs: 130_000 })
  },
  readRoomCalibration({ date, asOf }) {
    const days = forecastProofDays()
    if (!days) return undefined
    return Object.entries(days).flatMap(([businessDate, row]) => {
      if (businessDate >= date) return []
      const final = finalizedForecastProof(row, businessDate, Date.parse(asOf))
      return final ? [{ businessDate, paidOrders: final.paidOrders, sameNightNetRooms: final.sameNightNetRooms,
        verifiedAt: final.verifiedAt }] : []
    })
  },
  readRoomActivity: ({ date }) => forecastPlatformProof(date)?.hourly ?? null,
  readRoomNightEvidence({ date }) {
    const row = forecastProofDays()?.[date]
    return row?.businessDate === date ? row.roomNights ?? null : null
  },
  readMeituanDayClose({ date }) {
    return forecastProofDays()?.[date]?.meituanDayClose ?? null
  },
  readPmsEvidence({ date, slots, close }) {
    const hotel = forecastHotel()
    if (!hotel) return null
    const rows = forecastPmsRows(hotel, date, true)
    const byTime = new Map(rows.map(row => [Date.parse(row.observedAt), row]))
    const beginning = Date.parse(`${date}T00:00:00+08:00`)
    const atSample = sample => sample ? byTime.get(Date.parse(sample.observedAt)) : null
    return {
      hours: Object.fromEntries(slots.map(slot => [slot.hour, slot.pms ? atSample(slot.pms)
        : nearestForecastPmsRow(rows, beginning + slot.hour * 3_600_000)])),
      midnight: atSample(close.midnight), final: atSample(close.final),
    }
  },
  async readPms({ date, cutoff, mode }) {
    const hotel = forecastHotel()
    if (!hotel?.collectionEnabled) return null
    const cached = nearestForecastPmsRow(forecastPmsRows(hotel, date, mode === 'hourly'), cutoff)
    if (cached || mode !== 'midnight') return cached ?? null
    const collected = await collectLiveFor(hotel.hotelId, { publishSnapshot: false })
    return collected?.snapshot?.businessDate === date ? forecastPms(collected.snapshot, hotel) : null
  },
  readFinal({ date, cutoff }) {
    const hotel = forecastHotel()
    if (!hotel) return null
    const candidates = liveSnapshotStore[hotel.hotelId] ?? []
    const rolled = candidates.some(snapshot => snapshot.businessDate > date && forecastPms(snapshot, hotel)
      && Date.parse(snapshot.observedAt) >= cutoff)
    const pms = forecastPmsRows(hotel, date)
      .filter(row => Date.parse(row.observedAt) >= cutoff)
      .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt))[0]
    if (!rolled) return null
    const proof = forecastPlatformProof(date)
    const dayClose = verifiedMeituanDayClose(forecastProofDays()?.[date]?.meituanDayClose, date, Date.now())
    return { verified: true, pms, browse: dayClose?.browse ?? proof?.final?.browse, paidOrders: dayClose?.paid ?? proof?.final?.paidOrders,
      outcomeVerified: Boolean(proof?.final), sameNightNetRooms: proof?.final?.sameNightNetRooms,
      hourlyNetRooms: proof?.hourly }
  },
  async send({ date, hour, message, pmsSource }) {
    const hotel = forecastHotel()
    if (!hotel || !pmsSource.snapshot || !isBroadcastWindowOpenForConfig(new Date(), weComConfigFor(hotel.hotelId))) return
    const previewUrl = new URL('https://www.sfgzt.cn/ota-console/')
    previewUrl.searchParams.set('forecastPilot', '009')
    await deliverWeComSnapshot({
      hotelId: hotel.hotelId, snapshot: pmsSource.snapshot, deliveryType: 'OTA_HOURLY_FORECAST',
      messageKey: `ota-hourly-forecast:${hotel.hotelId}:${date}:${hour}`,
      payloadFactory: () => [{ msgtype: 'text', text: { content: `${message}\n查看预测与复核：${previewUrl}` } }],
    })
  },
  onError(code) { process.stderr.write(`${JSON.stringify({ event: 'OTA_009_FORECAST_TICK_FAILED', code })}\n`) },
})

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', `http://${host}:${port}`)
    const path = url.pathname

    if (path === '/internal/ota-cloud/hotel-active') {
      const peer = request.socket.remoteAddress
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer)
        || Object.keys(request.headers).some(name => name === 'forwarded' || name.startsWith('x-forwarded-')
          || ['x-real-ip', 'origin', 'referer'].includes(name))) {
        response.writeHead(404, { 'Cache-Control': 'no-store' }); response.end(); return
      }
      if (request.method !== 'POST' || url.search || request.headers['content-type'] !== 'application/json') {
        response.writeHead(400, { 'Cache-Control': 'no-store' }); response.end(); return
      }
      const body = await readBody(request)
      const keys = Object.keys(body ?? {}).sort().join(',')
      const valid = body && typeof body === 'object' && !Array.isArray(body)
        && (keys === 'hotelId,tenantId' || keys === 'hotelId,platformCode,tenantId')
        && typeof body.tenantId === 'string' && typeof body.hotelId === 'string'
        && SIMULATION_HOTEL_ID.test(body.tenantId) && SIMULATION_HOTEL_ID.test(body.hotelId)
        && (!Object.hasOwn(body, 'platformCode')
          || ['CTRIP', 'MEITUAN', 'FLIGGY', 'DOUYIN'].includes(body.platformCode))
      const hotel = valid && hotels.find(row => row.hotelId === body.hotelId && row.tenantId === body.tenantId)
      const active = hotel?.collectionEnabled === true && hotel.lifecycleStatus !== 'DELETED'
        && (!body.platformCode || cloudScopesForSelectedHotel(hotel).some(scope => scope.platformCode === body.platformCode))
      response.writeHead(!valid ? 400 : active ? 204 : 404, { 'Cache-Control': 'no-store' }); response.end(); return
    }

    // Public only for WeCom's signed, encrypted contact-change protocol; not a login bypass.
    if (path === '/api/v1/wecom-repair-directory/callback'
      && ['GET', 'POST'].includes(request.method)) {
      if (!weComRepairBotCredentials?.directorySync?.enabled) {
        json(response, 404, { code: 'WECOM_REPAIR_ADMIN_DIRECTORY_DISABLED' })
        return
      }
      let encrypted = url.searchParams.get('echostr')
      if (request.method === 'POST') {
        const chunks = []
        let size = 0
        for await (const chunk of request) {
          size += chunk.length
          if (size > 65_536) throw new Error('REQUEST_TOO_LARGE')
          chunks.push(chunk)
        }
        encrypted = repairDirectoryXmlField(Buffer.concat(chunks).toString('utf8'), 'Encrypt')
      }
      const message = decryptRepairDirectoryCallback({
        config: weComRepairBotCredentials.directorySync,
        encrypted, signature: url.searchParams.get('msg_signature'),
        timestamp: url.searchParams.get('timestamp'), nonce: url.searchParams.get('nonce'),
      })
      if (request.method === 'GET') {
        commitRepairAdminCredentials({ ...weComRepairBotCredentials, directorySync: {
          ...weComRepairBotCredentials.directorySync, verifiedAt: new Date().toISOString(),
        } })
        response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
        response.end(message)
        return
      }
      const result = applyRepairDirectoryEvent({ credentials: weComRepairBotCredentials, xml: message })
      if (result.changed) commitRepairAdminCredentials(result.credentials)
      if (result.revoked.length) {
        weComRepairBotPairingStore.clear()
        for (const memberId of result.revoked) auditSecurityEvent({
          action: 'WECOM_REPAIR_ADMIN_OFFBOARD', outcome: 'SUCCEEDED', request,
          targetAccountId: memberId, reasonCode: 'WECOM_SIGNED_CONTACT_EVENT',
        })
      }
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
      response.end('success')
      return
    }

    if (request.method === 'GET' && path === '/health') {
      const outboundDeliveryConfigured =
        [...weComConfigsByHotel.values()]
          .some((config) =>
            config.enabled === true
            || config.groupRepairLinkEnabled === true)
      json(response, 200, {
        status: weComDeliveryLedgerReady ? 'UP' : 'DEGRADED',
        mode: runtimeMode,
        automaticHourlyCollectionEnabled,
        outboundDeliveryConfigured,
        outboundDeliveryEnabled:
          weComDeliveryLedgerReady && outboundDeliveryConfigured,
        outboundDeliveryReady: weComDeliveryLedgerReady,
        outboundDeliveryBlockedReasonCode: weComDeliveryLedgerReasonCode,
        aiAdvice: futureBookingAiStatus,
        analyticsRetention: {
          enabled: Boolean(analyticsRetention),
          ...analyticsImportHealth(),
          hourlyMonths: ANALYTICS_RETENTION_POLICY.hourlyMonths,
          dailyYears: ANALYTICS_RETENTION_POLICY.dailyYears,
          aggregateYears: ANALYTICS_RETENTION_POLICY.aggregateYears,
          rawEvidenceDays: analyticsRetention?.rawRetentionDays ?? null,
          offsiteCopyRequired:
            ANALYTICS_RETENTION_POLICY.offsiteCopyRequired,
        },
        luopanAssistedRepair: {
          enabled: luopanAssistedRepairEnabled,
          ready: luopanAssistedRepairReady(),
          reasonCode: luopanRepairReasonCode(),
          webLinkReady: luopanWebRepairReady,
          weComRepairBot: weComRepairBotPublicStatus(),
        },
        yilianAssistedRepair: {
          enabled: yilianAssistedRepairEnabled,
          activeRepairCount: activeYilianRepairsByHotel.size,
          configuredHotelCount: hotels.filter((hotel) =>
            hotel.pmsSystemCode === 'YILIAN_CLOUD'
            && pmsLoginCredentialsAvailable(hotel.hotelId)).length,
          humanAuthorizationRequiredCount: hotels.filter((hotel) =>
            hotel.pmsSystemCode === 'YILIAN_CLOUD'
            && yilianRepairStatusRecordFor(hotel.hotelId).state
              === 'HUMAN_AUTHORIZATION_REQUIRED').length,
        },
        bieyanghongAssistedRepair: {
          enabled:
            bieyanghongAssistedRepairEnabled
            && !trustedDeviceEnabled
            && !bieyanghongServerCookieModeEnabled,
          ready:
            bieyanghongAssistedRepairReady()
            && !trustedDeviceEnabled
            && !bieyanghongServerCookieModeEnabled,
          reasonCode: bieyanghongServerCookieModeEnabled
            ? 'BIEYANGHONG_SERVER_COOKIE_MODE'
            : trustedDeviceEnabled
              ? 'BIEYANGHONG_TRUSTED_DEVICE_MODE'
              : bieyanghongRepairReasonCode(),
          collectionMode: bieyanghongCollectionMode,
          pilotHotelCode: BIEYANGHONG_REPAIR_PILOT_HOTEL_CODE,
          credentialInputMode: bieyanghongRemoteDesktopConfig.enabled
            ? 'REMOTE_NATIVE_OFFICIAL_LOGIN'
            : 'CLOUD_OFFICIAL_LOGIN_POPUP',
          remoteDesktop: {
            enabled: bieyanghongRemoteDesktopConfig.enabled,
            ready: bieyanghongRemoteDesktopReady(),
            isolatedBroker: {
              enabled: bieyanghongBrowserBrokerConfig.enabled,
              ready: bieyanghongBrowserBrokerReady(),
            },
          },
          webLinkReady:
            bieyanghongWebRepairReady
            && !trustedDeviceEnabled
            && !bieyanghongServerCookieModeEnabled,
          adminWorkspaceReady:
            bieyanghongAssistedRepairReady()
            && !trustedDeviceEnabled
            && !bieyanghongServerCookieModeEnabled,
          adminWorkspaceTtlMinutes:
            BIEYANGHONG_ADMIN_WORKSPACE_TTL_MS / 60_000,
          activeChallengeCount: activeBieyanghongRepairsByHotel.size,
        },
        trustedDevices: hotels.filter(trustedDeviceEligible).map((hotel) => ({
          enabled: true,
          ...trustedDeviceStoreFor(hotel).status(),
        })),
        trustedDevice001: (() => {
          const hotel = hotels.find((candidate) =>
            candidate.hotelCode === TRUSTED_DEVICE_PILOT_HOTEL_CODE
            && trustedDeviceEligible(candidate))
          return hotel
            ? { enabled: true, ...trustedDeviceStoreFor(hotel).status() }
            : {
                enabled: false,
                ...trustedDeviceNotApplicableStatus(
                  hotels.find((candidate) =>
                    candidate.hotelCode === TRUSTED_DEVICE_PILOT_HOTEL_CODE),
                ),
              }
        })(),
      })
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/trusted-device/enroll'
    ) {
      if (url.search) throw new Error('TRUSTED_DEVICE_REQUEST_QUERY_INVALID')
      if (!trustedDeviceEnabled) {
        throw new Error('TRUSTED_DEVICE_PILOT_DISABLED')
      }
      const body = await readBody(request)
      const hotel = trustedDeviceHotelForCode(
        trustedDeviceHotelCodeFromBody(body),
      )
      const intakeStore = trustedDeviceStoreFor(hotel)
      const device = intakeStore.enroll({
        hotelCode: body.hotelCode,
        enrollmentCode: body.enrollmentCode,
        publicKeyPem: body.publicKeyPem,
        label: body.label,
      })
      process.stdout.write(`${JSON.stringify({
        event: 'TRUSTED_DEVICE_ENROLLED',
        hotelCode: hotel.hotelCode,
        deviceId: device.deviceId,
      })}\n`)
      json(response, 201, { data: device })
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/trusted-device/config'
    ) {
      if (url.search) throw new Error('TRUSTED_DEVICE_REQUEST_QUERY_INVALID')
      const body = await readBody(request)
      const hotel = trustedDeviceHotelForCode(
        trustedDeviceHotelCodeFromBody(body),
      )
      const intakeStore = trustedDeviceStoreFor(hotel)
      const device = intakeStore.verifyRequest({
        method: request.method,
        path,
        body,
        headers: request.headers,
      })
      const keys = Object.keys(body).sort()
      if (keys.length === 1 && keys[0] === 'hotelCode') {
        const challenge = intakeStore.issueScopeChallenge({
          deviceId: device.deviceId,
        })
        json(response, 200, {
          data: {
            schemaVersion: 2,
            phase: 'SCOPE_CHALLENGE',
            hotelCode: hotel.hotelCode,
            scopeChallenge: challenge,
          },
        })
        return
      }
      if (
        keys.join(',') !== 'hotelCode,scopeChallengeId,scopeProof'
        || typeof body.scopeChallengeId !== 'string'
        || typeof body.scopeProof !== 'string'
      ) throw new Error('TRUSTED_DEVICE_COLLECTION_CONFIG_INVALID')
      const configMaterial = trustedDeviceConfigMaterial(hotel)
      const verifiedScope = intakeStore.verifyScopeProof({
        deviceId: device.deviceId,
        challengeId: body.scopeChallengeId,
        proof: body.scopeProof,
        expectedPmsLoginHotelId:
          intakeStore.hasBoundStoreScope({ deviceId: device.deviceId })
            ? null
            : expectedBieyanghongHotelScope(hotel.hotelId),
        configDigest: configMaterial.configDigest,
      })
      json(response, 200, {
        data: trustedDeviceCollectionConfig(
          hotel,
          verifiedScope.scopeReceipt,
          configMaterial,
        ),
      })
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/trusted-device/snapshots'
    ) {
      if (url.search) throw new Error('TRUSTED_DEVICE_REQUEST_QUERY_INVALID')
      const body = await readBody(request)
      const hotel = trustedDeviceHotelForCode(
        trustedDeviceHotelCodeFromBody(body),
      )
      if (
        Object.keys(body).sort().join(',') !== 'hotelCode,scopeReceipt,snapshot'
        || typeof body.scopeReceipt !== 'string'
      ) throw new Error('TRUSTED_DEVICE_SNAPSHOT_REQUEST_INVALID')
      const intakeStore = trustedDeviceStoreFor(hotel)
      const device = intakeStore.verifyRequest({
        method: request.method,
        path,
        body,
        headers: request.headers,
      })
      const inFlightLegacyCollection = liveCollectionLocks.get(hotel.hotelId)
      if (inFlightLegacyCollection) {
        await inFlightLegacyCollection.catch(() => {})
      }
      if (selectedHotel(hotel.hotelId) !== hotel) throw new Error('TRUSTED_DEVICE_SCOPE_NOT_APPROVED')
      const configMaterial = trustedDeviceConfigMaterial(hotel)
      intakeStore.consumeScopeReceipt({
        deviceId: device.deviceId,
        scopeReceipt: body.scopeReceipt,
        configDigest: configMaterial.configDigest,
      })
      const result = acceptTrustedDeviceSnapshot({
        hotel,
        deviceId: device.deviceId,
        snapshot: body.snapshot,
        requiredSourceContracts: configMaterial.requiredSourceContracts,
      })
      json(response, result.duplicate ? 200 : 202, {
        data: {
          accepted: true,
          authoritative: result.authoritative,
          replayed: result.duplicate,
          collectionRunId: body.snapshot.collectionRunId,
          device: intakeStore.status().device,
        },
      })
      return
    }

    if (request.method === 'GET' && ['/api/v1/golden-swan-repair', '/api/v1/golden-swan-repair/client.js'].includes(path)) {
      goldenSwanMobileAsset(response, path.endsWith('/client.js'))
      return
    }
    if (['/api/v1/golden-swan-repair/status', '/api/v1/golden-swan-repair/prepare', '/api/v1/golden-swan-repair/submit', '/api/v1/golden-swan-repair/collect'].includes(path)) {
      const statusRequest = path.endsWith('/status')
      if (request.method !== (statusRequest ? 'GET' : 'POST')) { json(response, 405, { code: 'METHOD_NOT_ALLOWED' }); return }
      const token = repairTokenFrom(request)
      if (!goldenSwanMobileRepair.status(token)) {
        json(response, 404, { code: 'GOLDEN_SWAN_MOBILE_REPAIR_LINK_UNAVAILABLE' }); return
      }
      if (statusRequest) { json(response, 200, { data: goldenSwanMobileRepair.status(token) }); return }
      const origin = request.headers.origin
      if (origin && origin !== trustedDevicePublicOrigin) {
        json(response, 403, { code: 'GOLDEN_SWAN_MOBILE_REPAIR_ORIGIN_INVALID' }); return
      }
      const body = await readBody(request)
      const allowed = path.endsWith('/submit') ? ['challengeId', 'captcha'] : []
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) {
        json(response, 400, { code: 'GOLDEN_SWAN_MOBILE_REPAIR_REQUEST_INVALID' }); return
      }
      try {
        const data = path.endsWith('/submit')
          ? await goldenSwanMobileRepair.submit(token, { challengeId: body.challengeId, captcha: body.captcha })
          : path.endsWith('/collect') ? await goldenSwanMobileRepair.collect(token)
            : await goldenSwanMobileRepair.prepare(token)
        json(response, 200, { data })
      } catch (error) {
        const code = /^GOLDEN_SWAN_MOBILE_REPAIR_[A-Z_]+$/u.test(error?.message ?? '')
          ? error.message : 'GOLDEN_SWAN_MOBILE_REPAIR_REQUEST_FAILED'
        json(response, /LINK_UNAVAILABLE/.test(code) ? 404 : /BUSY/.test(code) ? 409
          : /LIMIT|THROTTLED/.test(code) ? 429 : 400, { code })
      } finally { body.captcha = null }
      return
    }
    if (
      request.method === 'GET'
      && path === '/api/v1/luopan-repair'
    ) {
      repairHtml(response)
      return
    }

    if (
      request.method === 'GET'
      && path === '/api/v1/luopan-repair/client.js'
    ) {
      repairClientScript(response)
      return
    }

    if (
      request.method === 'GET'
      && path === '/api/v1/luopan-repair/status'
    ) {
      const challenge = luopanRepairChallengeStore.get(
        repairTokenFrom(request),
      )
      if (!challenge) {
        json(response, 404, { code: 'LUOPAN_REPAIR_CHALLENGE_NOT_FOUND' })
        return
      }
      json(response, 200, { data: challenge })
      return
    }

    if (
      request.method === 'GET'
      && path === '/api/v1/luopan-repair/captcha'
    ) {
      const captcha = luopanRepairChallengeStore.captcha(
        repairTokenFrom(request),
      )
      if (!captcha) {
        json(response, 404, { code: 'LUOPAN_REPAIR_CAPTCHA_NOT_FOUND' })
        return
      }
      repairCaptcha(response, captcha)
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/luopan-repair/submit'
    ) {
      const token = repairTokenFrom(request)
      const body = await readBody(request)
      const accepted = processLuopanRepairSubmission({
        token,
        captcha: body.captcha,
      })
      json(response, 202, { data: accepted })
      return
    }

    if (
      request.method === 'GET'
      && path === '/api/v1/bieyanghong-repair'
    ) {
      bieyanghongRepairHtml(response)
      return
    }

    if (
      request.method === 'GET'
      && path === '/api/v1/bieyanghong-repair/client.js'
    ) {
      bieyanghongRepairClientScript(response)
      return
    }

    if (
      request.method === 'GET'
      && path === '/api/v1/bieyanghong-repair/official'
    ) {
      bieyanghongOfficialLoginHtml(response)
      return
    }

    if (
      request.method === 'GET'
      && path === '/api/v1/bieyanghong-repair/official.js'
    ) {
      bieyanghongOfficialLoginClientScript(response)
      return
    }

    if (
      request.method === 'GET'
      && path.startsWith(BIEYANGHONG_NOVNC_ROUTE_PREFIX)
    ) {
      if (!serveBieyanghongNoVncAsset(response, path)) {
        json(response, 404, { code: 'BIEYANGHONG_NOVNC_ASSET_NOT_FOUND' })
      }
      return
    }

    if (
      request.method === 'GET'
      && path === '/api/v1/bieyanghong-repair/status'
    ) {
      const challenge = bieyanghongRepairChallengeStore.get(
        repairTokenFrom(request),
      )
      if (!challenge) {
        json(response, 404, {
          code: 'BIEYANGHONG_REPAIR_CHALLENGE_NOT_FOUND',
        })
        return
      }
      json(response, 200, { data: challenge })
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/bieyanghong-repair/official/start'
    ) {
      const accepted = processBieyanghongOfficialLoginStart({
        token: repairTokenFrom(request),
      })
      json(response, 202, { data: accepted })
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/bieyanghong-repair/vnc/session'
    ) {
      const session = createBieyanghongVncSession(repairTokenFrom(request))
      try {
        empty(response, 204, {
          'set-cookie':
            `${BIEYANGHONG_VNC_COOKIE}=${session.sessionToken}; `
            + `Path=${BIEYANGHONG_VNC_COOKIE_PATH}; `
            + `Max-Age=${session.maxAgeSeconds}; HttpOnly; Secure; `
            + `SameSite=Strict`,
        })
      } finally {
        session.clear()
      }
      return
    }

    if (
      request.method === 'GET'
      && path === '/api/v1/bieyanghong-repair/vnc/check'
    ) {
      try {
        const result = await processBieyanghongRemoteAuthenticationCheck(request)
        json(
          response,
          result.authenticationDetected ? 200 : 202,
          { data: result },
          result.authenticationDetected
            ? {
                'set-cookie':
                  `${BIEYANGHONG_VNC_COOKIE}=; `
                  + `Path=${BIEYANGHONG_VNC_COOKIE_PATH}; Max-Age=0; `
                  + `HttpOnly; Secure; SameSite=Strict`,
              }
            : {},
        )
      } catch (error) {
        if (
          error?.message
          === 'BIEYANGHONG_REMOTE_DESKTOP_SESSION_REQUIRED'
        ) {
          json(
            response,
            401,
            { code: error.message },
            {
              'set-cookie':
                `${BIEYANGHONG_VNC_COOKIE}=; `
                + `Path=${BIEYANGHONG_VNC_COOKIE_PATH}; Max-Age=0; `
                + `HttpOnly; Secure; SameSite=Strict`,
            },
          )
          return
        }
        throw error
      }
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/bieyanghong-repair/request-code'
    ) {
      const token = repairTokenFrom(request)
      const body = await readBody(request)
      let phone = body.phone
      body.phone = null
      body.password = null
      try {
        const accepted = processBieyanghongRepairCodeRequest({
          token,
          phone,
        })
        json(response, 202, { data: accepted })
      } finally {
        phone = null
      }
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/bieyanghong-repair/submit'
    ) {
      const token = repairTokenFrom(request)
      const body = await readBody(request)
      const accepted = processBieyanghongRepairSubmission({
        token,
        code: body.code,
      })
      json(response, 202, { data: accepted })
      return
    }

    if (
      request.method === 'GET'
      && path === '/api/v1/bieyanghong-repair/visual/frame'
    ) {
      const captured = await captureBieyanghongInteractiveFrame(
        repairTokenFrom(request),
      )
      if (captured.authenticated) {
        json(response, 202, { data: { authenticationDetected: true } })
      } else {
        bieyanghongVisualFrame(response, captured.image)
      }
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/bieyanghong-repair/visual/interact'
    ) {
      const token = repairTokenFrom(request)
      const body = await readBody(request)
      let interaction = body
      try {
        const result = await processBieyanghongInteractiveAction({
          token,
          input: interaction,
        })
        json(response, 202, { data: result })
      } finally {
        if (interaction && typeof interaction === 'object') {
          interaction.value = null
        }
        interaction = null
      }
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/bieyanghong-repair/start'
    ) {
      if (!loopbackPilotTriggerAuthorized(request)) {
        json(response, 404, { code: 'REVIEW_ROUTE_NOT_FOUND' })
        return
      }
      const hotel = bieyanghongPilotHotel()
      const challenge = hotel
        ? await startBieyanghongRepairChallenge(
          hotel.hotelId,
          'LOOPBACK_PILOT_TEST',
          true,
        )
        : null
      if (!challenge) {
        throw new Error(
          bieyanghongRepairReasonCode()
          ?? 'BIEYANGHONG_REPAIR_NOT_STARTED',
        )
      }
      json(response, 202, { data: challenge })
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/internal/bieyanghong-cookie-recovery'
    ) {
      if (!loopbackPilotTriggerAuthorized(request)) {
        json(response, 404, { code: 'REVIEW_ROUTE_NOT_FOUND' })
        return
      }
      const body = await readBody(request)
      if (Object.prototype.hasOwnProperty.call(body, 'hotelCodes')) {
        throw new Error('BIEYANGHONG_RECOVERY_SCOPE_IS_SERVER_FIXED')
      }
      const result = await runBieyanghongTargetedRecovery(body)
      json(response, result.status === 'PENDING' ? 202 : 200, {
        data: result,
      })
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/internal/p1-future-demand-replay-001'
    ) {
      if (!loopbackPilotTriggerAuthorized(request)) {
        json(response, 404, { code: 'REVIEW_ROUTE_NOT_FOUND' })
        return
      }
      const result = await runP1ManualReplay001(await readBody(request))
      auditSecurityEvent({
        action: 'WECOM_P1_MANUAL_REPLAY',
        outcome: result.overallStatus === 'BLOCKED'
          ? 'BLOCKED'
          : 'SUCCEEDED',
        request,
        hotelId: '20000000-0000-4000-8000-000000000001',
        reasonCode:
          result.failedReasonCode
          ?? result.skippedReasonCode
          ?? 'WECOM_P1_MANUAL_REPLAY_DELIVERED',
      })
      json(response, 200, { data: result })
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/internal/wecom-manager-p1-test-011'
    ) {
      if (!loopbackPilotTriggerAuthorized(request)) {
        json(response, 404, { code: 'REVIEW_ROUTE_NOT_FOUND' })
        return
      }
      const body = await readBody(request)
      if (
        !body
        || typeof body !== 'object'
        || Array.isArray(body)
        || Object.keys(body).sort().join(',')
          !== 'confirmRealWeComSend,reasonCode'
        || body.reasonCode !== 'SEND_WECOM_MANAGER_P1_TEST_011'
        || body.confirmRealWeComSend !== true
      ) {
        throw new Error('WECOM_MANAGER_P1_TEST_CONFIRMATION_REQUIRED')
      }
      const matches = hotels.filter((hotel) => hotel.hotelCode === '011')
      if (matches.length !== 1) {
        throw new Error('WECOM_MANAGER_P1_TEST_FIXED_HOTEL_UNAVAILABLE')
      }
      const result = await deliverWeComManagerP1Test({
        hotel: matches[0],
        messageKeyNonce: 'MANAGER_P1_TEST_011_20260912_V1',
      })
      auditSecurityEvent({
        action: 'WECOM_MANAGER_P1_TEST',
        outcome: result.deliveryStatus === 'DELIVERED'
          ? 'SUCCEEDED'
          : 'BLOCKED',
        request,
        hotelId: matches[0].hotelId,
        reasonCode: result.reasonCode,
      })
      json(response, 200, { data: result })
      return
    }

    if (request.method === 'POST' && path === '/api/v1/auth/login') {
      if (!browserOriginAllowed(request)) {
        auditSecurityEvent({
          action: 'AUTH_LOGIN',
          outcome: 'DENIED',
          request,
          reasonCode: 'REVIEW_AUTH_ORIGIN_FORBIDDEN',
        })
        json(response, 403, { code: 'REVIEW_AUTH_ORIGIN_FORBIDDEN' })
        return
      }
      const body = await readBody(request)
      const username = String(body.username ?? '')
      const rateKeys = loginRateKeysFor(request, username)
      if (rateKeys.some(loginRateLimited)) {
        auditSecurityEvent({
          action: 'AUTH_LOGIN',
          outcome: 'RATE_LIMITED',
          request,
          reasonCode: 'REVIEW_AUTH_LOGIN_RATE_LIMITED',
          username,
        })
        json(response, 429, { code: 'REVIEW_AUTH_LOGIN_RATE_LIMITED' })
        return
      }
      const authSession = authStore.loginWithRefresh(
        username,
        String(body.password ?? ''),
      )
      if (!authSession) {
        rateKeys.forEach(recordLoginFailure)
        auditSecurityEvent({
          action: 'AUTH_LOGIN',
          outcome: 'DENIED',
          request,
          reasonCode: 'REVIEW_LOGIN_FAILED',
          username,
        })
        json(response, 401, { code: 'REVIEW_LOGIN_FAILED' })
        return
      }
      loginRateState.delete(rateKeys[0].key)
      const principal = authStore.principal(authSession.accessToken)
      auditSecurityEvent({
        action: 'AUTH_LOGIN',
        outcome: 'SUCCEEDED',
        request,
        principal,
      })
      json(
        response,
        200,
        publicAuthSession(authSession),
        authCookieHeaders(authSession),
      )
      return
    }

    if (request.method === 'POST' && path === '/api/v1/auth/refresh') {
      if (!browserOriginAllowed(request)) {
        json(response, 403, { code: 'REVIEW_AUTH_ORIGIN_FORBIDDEN' })
        return
      }
      const refreshed = authStore.refreshSession(refreshInputFor(request))
      if (!refreshed) {
        auditSecurityEvent({
          action: 'AUTH_REFRESH',
          outcome: 'DENIED',
          request,
          reasonCode: 'REVIEW_AUTH_REFRESH_INVALID',
        })
        json(
          response,
          401,
          { code: 'REVIEW_AUTH_REFRESH_INVALID' },
          expiredAuthCookieHeaders(),
        )
        return
      }
      const principal = authStore.principal(refreshed.accessToken)
      auditSecurityEvent({
        action: 'AUTH_REFRESH',
        outcome: 'SUCCEEDED',
        request,
        principal,
      })
      json(
        response,
        200,
        publicAuthSession(refreshed),
        authCookieHeaders(refreshed),
      )
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/auth/credentials'
    ) {
      const principal = requireAuth(request, response)
      if (!principal) return
      const body = await readBody(request)
      try {
        const authSession = authStore.changeCredentials({
          accessToken: bearerTokenFor(request),
          currentPassword: String(body.currentPassword ?? ''),
          newUsername: String(body.newUsername ?? ''),
          newPassword: String(body.newPassword ?? ''),
        })
        const refreshSession = authStore.attachRefresh(authSession.accessToken)
        const bundle = { ...authSession, ...refreshSession }
        auditSecurityEvent({
          action: 'AUTH_CREDENTIALS_CHANGE',
          outcome: 'SUCCEEDED',
          request,
          principal: authStore.principal(authSession.accessToken),
        })
        json(
          response,
          200,
          publicAuthSession(bundle),
          authCookieHeaders(bundle),
        )
      } catch (reason) {
        const code = reason instanceof Error ? reason.message : ''
        if (code === 'REVIEW_AUTH_CURRENT_PASSWORD_INVALID') {
          json(response, 403, { code })
          return
        }
        if (
          code === 'REVIEW_AUTH_USERNAME_INVALID'
          || code === 'REVIEW_AUTH_PASSWORD_WEAK'
          || code === 'REVIEW_AUTH_CREDENTIALS_UNCHANGED'
        ) {
          json(response, 400, { code })
          return
        }
        throw reason
      }
      return
    }

    if (
      request.method === 'GET'
      && path === '/api/v1/auth/accounts'
    ) {
      const principal = requireAuth(request, response)
      if (!principal) return
      if (!isPlatformAdmin(principal)) {
        rejectForbidden(response)
        return
      }
      json(response, 200, { data: authStore.listAccounts() })
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/auth/accounts'
    ) {
      const principal = requireAuth(request, response)
      if (!principal) return
      if (!isPlatformAdmin(principal)) {
        rejectForbidden(response)
        return
      }
      const body = await readBody(request)
      const roles = Array.isArray(body.roles) ? body.roles : []
      const hotelIds = Array.isArray(body.hotelIds) ? body.hotelIds : []
      if (
        !assignableReviewRoles(roles)
        || hotelIds.some((hotelId) =>
          !hotels.some((hotel) => hotel.hotelId === hotelId))
      ) throw new Error('REVIEW_AUTH_HOTEL_SCOPE_INVALID')
      const account = authStore.createAccount({
        username: body.username,
        displayName: body.displayName,
        password: body.password,
        roles,
        hotelIds,
      })
      auditSecurityEvent({
        action: 'AUTH_ACCOUNT_CREATE',
        outcome: 'SUCCEEDED',
        request,
        principal,
        targetAccountId: account.id,
      })
      json(response, 201, { data: account })
      return
    }

    const managedAccountMatch = path.match(
      /^\/api\/v1\/auth\/accounts\/([0-9a-f-]{36})$/iu,
    )
    if (request.method === 'PATCH' && managedAccountMatch) {
      const principal = requireAuth(request, response)
      if (!principal) return
      if (!isPlatformAdmin(principal)) {
        rejectForbidden(response)
        return
      }
      const body = await readBody(request)
      const roles = Array.isArray(body.roles) ? body.roles : []
      const hotelIds = Array.isArray(body.hotelIds) ? body.hotelIds : []
      const existing = authStore.listAccounts().find((account) =>
        account.id === managedAccountMatch[1])
      if (!existing) throw new Error('REVIEW_AUTH_ACCOUNT_NOT_FOUND')
      if (
        !assignableReviewRoles(roles)
        || hotelIds.some((hotelId) =>
          !hotels.some((hotel) => hotel.hotelId === hotelId))
      ) throw new Error('REVIEW_AUTH_HOTEL_SCOPE_INVALID')
      const account = authStore.updateAccount({
        accountId: managedAccountMatch[1],
        displayName: body.displayName,
        roles,
        hotelIds,
        enabled: body.enabled,
        newPassword: body.newPassword,
      })
      auditSecurityEvent({
        action: 'AUTH_ACCOUNT_UPDATE',
        outcome: 'SUCCEEDED',
        request,
        principal,
        targetAccountId: account.id,
      })
      json(response, 200, { data: account })
      return
    }

    if (request.method === 'POST' && path === '/api/v1/auth/logout') {
      if (!browserOriginAllowed(request)) {
        json(response, 403, { code: 'REVIEW_AUTH_ORIGIN_FORBIDDEN' })
        return
      }
      const loggedOut = authStore.logoutRefresh(refreshInputFor(request))
      if (!loggedOut) {
        json(response, 403, { code: 'REVIEW_AUTH_CSRF_INVALID' })
        return
      }
      auditSecurityEvent({
        action: 'AUTH_LOGOUT',
        outcome: 'SUCCEEDED',
        request,
        principal: loggedOut,
      })
      empty(response, 204, expiredAuthCookieHeaders())
      return
    }

    let requestPrincipal = null
    if (path.startsWith('/api/v1/ota/')) {
      requestPrincipal = requireAuth(request, response)
      if (!requestPrincipal) return
    }

    if (
      request.method === 'GET'
      && path === '/api/v1/ota/wecom-repair-bot-config'
    ) {
      if (!isPlatformAdmin(requestPrincipal)) {
        rejectForbidden(response)
        return
      }
      json(response, 200, { data: weComRepairBotStatus() })
      return
    }

    if (path === '/api/v1/ota/wecom-repair-admins' && ['GET', 'POST'].includes(request.method)) {
      if (!isPlatformAdmin(requestPrincipal)) {
        rejectForbidden(response)
        return
      }
      if (request.method === 'GET') json(response, 200, { data: repairAdminView() })
      else {
        const body = await readBody(request)
        const result = await applyRepairAdminCommand(body)
        auditSecurityEvent({ action: `WECOM_REPAIR_ADMIN_${body.action}`, outcome: 'SUCCEEDED',
          request, principal: requestPrincipal, targetAccountId: body.memberId ?? null,
          reasonCode: 'MANAGE_WECOM_REPAIR_ADMINS' })
        json(response, 200, { data: result })
      }
      return
    }

    if (
      request.method === 'POST'
      && path === '/api/v1/ota/wecom-repair-bot-config'
    ) {
      if (!isPlatformAdmin(requestPrincipal)) {
        rejectForbidden(response)
        return
      }
      const status = applyWeComRepairBotConfigUpdate(await readBody(request))
      json(response, 200, { data: status })
      return
    }

    if (
      request.method === 'GET'
      && path === '/api/v1/ota/connector-adapters'
    ) {
      json(response, 200, { data: adapters })
      return
    }
    if (
      request.method === 'GET'
      && path === '/api/v1/ota/connector-onboarding/templates'
    ) {
      json(response, 200, { data: onboardingTemplates })
      return
    }
    if (
      request.method === 'GET'
      && path === '/api/v1/ota/pms-vendors'
    ) {
      if (!canConfigureHotels(requestPrincipal)) { rejectForbidden(response); return }
      const catalogTenantId = url.searchParams.get('tenantId') ?? registeredHotels()[0]?.tenantId
      if ([...url.searchParams.keys()].some(key => key !== 'tenantId')
        || url.searchParams.getAll('tenantId').length > 1
        || !registeredHotels().some(hotel => hotel.tenantId === catalogTenantId)) {
        json(response, 400, { code: 'PMS_VENDOR_CATALOG_TENANT_INVALID' }); return
      }
      json(response, 200, { data: { tenantId: catalogTenantId,
        vendors: pmsVendorCatalog({ tenantId: catalogTenantId, hotels, templateFor: pmsVendorTemplateFor }) } })
      return
    }
    if (path === '/api/v1/ota/operations' && ['GET','POST'].includes(request.method)) {
      const allowed = h => canAccessHotel(requestPrincipal,h.hotelId)
      const admin = isPlatformAdmin(requestPrincipal)
      if (url.searchParams.size) { json(response,400,{code:'OPERATIONS_INVALID'}); return }
      try {
        if (request.method === 'POST') {
          const body = await readBody(request)
          operations.update(body,{allowed,admin,actorId:requestPrincipal.id})
          auditSecurityEvent({ action:'OPERATIONS_'+body.action.toUpperCase(), outcome:'SUCCEEDED',request,
            principal:requestPrincipal,hotelId:body.hotelId??null,reasonCode:'JOINT_OPERATIONS' })
        }
        const data = await operations.view(allowed,admin)
        json(response,200,{data})
      } catch (error) {
        const code = /^OPERATIONS_[A-Z_]+$/.test(error?.message) ? error.message : 'OPERATIONS_UNAVAILABLE'
        json(response,code.endsWith('FORBIDDEN') ? 403 : code.endsWith('CONFLICT') ? 409 :
          ['OPERATIONS_UNAVAILABLE','OPERATIONS_STORAGE'].includes(code) ? 503 : 400,{code})
      }
      return
    }
    if (request.method === 'GET' && path === '/api/v1/ota/store-forecasts') {
      if (url.searchParams.size) { json(response, 400, { code: 'STORE_FORECAST_QUERY_INVALID' }); return }
      const now = new Date(), date = forecastBusinessDate(now)
      const stores = hotels.filter(hotel => canAccessHotel(requestPrincipal, hotel.hotelId)
        && !pmsSystemChangeBlockedHotelIds.has(hotel.hotelId))
        .map(hotel => storeForecastFor(hotel, date, now, true))
      json(response, 200, { data: { date, stores } })
      return
    }
    if (
      request.method === 'GET'
      && path === '/api/v1/ota/simulation/hotels'
    ) {
      const visibleHotels = hotels.filter((hotel) =>
        canAccessHotel(requestPrincipal, hotel.hotelId))
      json(response, 200, {
        data: {
          coverage: isPlatformAdmin(requestPrincipal)
            ? 'LOCAL_REVIEW'
            : 'ACCOUNT_HOTEL_SCOPE',
          hotels: visibleHotels.map(publicSimulationHotel),
          failedTenantIds: [],
        },
      })
      return
    }
    if (
      request.method === 'POST'
      && path === '/api/v1/ota/simulation/hotels'
    ) {
      if (!isPlatformAdmin(requestPrincipal)) {
        rejectForbidden(response)
        return
      }
      const body = await readBody(request)
      if (body.pmsSystemCode === 'OTHER' && body.pmsAuthMode === 'PASSWORD' && !body.pmsPortalUrl) {
        const tenant = body.tenantCode
          ? registeredHotels().find(hotel => hotel.tenantCode === body.tenantCode) : registeredHotels()[0]
        const template = pmsVendorTemplateFor({ tenantId: tenant?.tenantId,
          pmsSystemCode: body.pmsSystemCode, pmsSystemName: body.pmsSystemName })
        if (template?.portalUrl) body.pmsPortalUrl = template.portalUrl
      }
      const input = normalizeSimulationHotelInput(body)
      if (!input) throw new Error('SIMULATION_HOTEL_INVALID')
      const hotelCode = input.hotelCode ?? nextSimulationHotelCode()
      const requestedTenant = input.tenantCode === null
        ? null
        : registeredHotels().find((hotel) => hotel.tenantCode === input.tenantCode)
      const tenant = input.tenantCode === null
        ? registeredHotels()[0] ?? null
        : requestedTenant ?? null
      if (
        input.tenantCode !== null
        && requestedTenant
        && requestedTenant.tenantName !== input.tenantName
      ) {
        throw new Error('SIMULATION_TENANT_NAME_CONFLICT')
      }
      const existing = hotels.find(
        (hotel) =>
          hotel.hotelCode === hotelCode
          && (input.tenantCode === null || hotel.tenantCode === input.tenantCode),
      )
      if (existing) {
        if (
          existing.hotelName !== input.hotelName
          || existing.timezone !== input.timezone
          || existing.pmsSystemCode !== input.pmsSystemCode
          || existing.pmsSystemName !== input.pmsSystemName
          || existing.ownershipType !== input.ownershipType
        ) {
          throw new Error('SIMULATION_HOTEL_CODE_CONFLICT')
        }
        json(response, 200, {
          data: {
            commandId: randomUUID(),
            resourceId: existing.hotelId,
            resultingRowVersion: existing.rowVersion,
            replayed: true,
          },
        })
        return
      }
      if ([...deletedHotelsById.values()].some(hotel => hotel.hotelCode === hotelCode)) {
        throw new Error('SIMULATION_HOTEL_CODE_CONFLICT')
      }
      if (hotels.length >= 100) {
        throw new Error('SIMULATION_HOTEL_LIMIT_REACHED')
      }
      const created = {
        tenantId: tenant?.tenantId ?? randomUUID(),
        hotelId: randomUUID(),
        tenantCode: input.tenantCode ?? tenant?.tenantCode ?? 'INTERNAL',
        tenantName: input.tenantName ?? tenant?.tenantName ?? '四方馆酒店经营中心',
        hotelCode,
        hotelName: input.hotelName,
        ownershipType: input.ownershipType,
        pmsSystemCode: input.pmsSystemCode,
        pmsSystemName: input.pmsSystemName,
        timezone: input.timezone,
        lifecycleStatus: 'PILOT',
        collectionEnabled: !['OTHER', 'YILIAN_CLOUD'].includes(
          input.pmsSystemCode,
        ),
        messageEnabled: false,
        configuredMockConnectors:
          ['OTHER', 'YILIAN_CLOUD'].includes(input.pmsSystemCode) ? 0 : 2,
        simulationOnly: true,
        rowVersion: 1,
      }
      const encryptedPmsCredentials = input.pmsCredentials ? encryptCookie(
        JSON.stringify(input.pmsCredentials), cookieSecretKey, pmsLoginScope(created.hotelId),
      ) : null
      let clonedSources = []
      if (input.pmsSystemCode === 'MEITUAN_BIEYANGHONG') {
        clonedSources = pmsSystemSourceTemplate(input.pmsSystemCode)
      } else if (input.pmsSystemCode === 'YILIAN_CLOUD') {
        clonedSources = defaultYilianReportSources()
      }
      const verifiedTemplate = pmsVendorTemplateFor(created)
      if (verifiedTemplate) {
        clonedSources = applyPmsVendorReportTemplate(clonedSources, verifiedTemplate)
      }
      hotels.push(created)
      reportSourcesByHotel.set(created.hotelId, clonedSources)
      otaSourcesByHotel.set(created.hotelId, [])
      otaSourceSecretsByHotel.set(created.hotelId, {})
      if (encryptedPmsCredentials) {
        pmsLoginSecretsByHotel.set(created.hotelId, encryptedPmsCredentials)
      }
      if (['LUOPAN_CLOUD', 'YILIAN_CLOUD'].includes(input.pmsSystemCode)) {
        if (input.pmsSystemCode === 'LUOPAN_CLOUD') {
          luopanBrowserConfigsByHotel.set(
            created.hotelId,
            defaultLuopanBrowserConfig(),
          )
        } else {
          yilianRepairStatusesByHotel.set(
            created.hotelId,
            normalizeYilianRepairStatus({
              ...defaultYilianRepairStatus(),
              trigger: YILIAN_INITIAL_ACTIVATION_TRIGGER,
              sourceCount: clonedSources.filter((source) => source.enabled)
                .length,
            }),
          )
        }
      }
      persistSimulationHotels()
      persistReportSources()
      persistPmsLoginSecrets()
      persistYilianRepairStatuses()
      persistLuopanBrowserConfigs()
      persistOtaSources()
      persistOtaSecrets()
      json(response, 201, {
        data: {
          commandId: randomUUID(),
          resourceId: created.hotelId,
          resultingRowVersion: 1,
          replayed: false,
          copiedReportSourceCount: clonedSources.length,
          pmsSystemCode: input.pmsSystemCode,
          pmsCredentialsConfigured: pmsLoginConfigFor(created.hotelId).configured,
          otaConfigurationRequired: true,
        },
      })
      return
    }

    const scoped = path.match(
      /^\/api\/v1\/ota\/tenants\/([^/]+)\/hotels\/([^/]+)(\/.*)$/,
    )
    if (scoped) {
      const requestTenantId = decodeURIComponent(scoped[1])
      const hotelId = decodeURIComponent(scoped[2])
      const suffix = scoped[3]
      const selected = hotels.find((hotel) => hotel.hotelId === hotelId)
      if (
        !selected
        || selected.tenantId !== requestTenantId
        || !canAccessHotel(requestPrincipal, selected.hotelId)
      ) {
        auditSecurityEvent({
          action: 'HOTEL_SCOPE_ACCESS',
          outcome: 'DENIED',
          request,
          principal: requestPrincipal,
          hotelId,
          reasonCode: 'REVIEW_HOTEL_NOT_FOUND',
        })
        json(response, 404, { code: 'REVIEW_HOTEL_NOT_FOUND' })
        return
      }

      if (pmsSystemChangeBlockedHotelIds.has(hotelId)) {
        throw new Error('PMS_SYSTEM_CHANGE_RECOVERY_REQUIRED')
      }
      request.pmsSystemWriteScope = {
        hotelId, changedAt: selected.pmsChangedAt ?? null,
      }

      if (suffix === '/lifecycle/delete' && request.method === 'POST') {
        if (!isPlatformAdmin(requestPrincipal)) { rejectForbidden(response); return }
        const result = deleteHotelFromConsole({ hotelId, tenantId: requestTenantId, body: await readBody(request), principal: requestPrincipal })
        try { auditSecurityEvent({ action: 'HOTEL_DELETED', outcome: 'SUCCEEDED',
          request, principal: requestPrincipal, hotelId, reasonCode: 'DELETE_HOTEL_FROM_CONSOLE' }) }
        catch { process.stderr.write('REVIEW_HOTEL_DELETE_AUDIT_APPEND_FAILED\n') }
        json(response, 200, { data: result }); return
      }

      if (suffix === '/pms-system' && ['GET', 'POST'].includes(request.method)) {
        if (!isPlatformAdmin(requestPrincipal)) {
          rejectForbidden(response)
          return
        }
        if (request.method === 'GET') json(response, 200, { data: publicSimulationHotel(selected) })
        else {
          const updated = changeHotelPmsSystem(hotelId, await readBody(request))
          auditSecurityEvent({ action: 'HOTEL_PMS_SYSTEM_CHANGED', outcome: 'SUCCEEDED',
            request, principal: requestPrincipal, hotelId, reasonCode: 'CHANGE_HOTEL_PMS_SYSTEM' })
          json(response, 200, { data: publicSimulationHotel(updated) })
        }
        return
      }

      if (
        !['GET', 'HEAD'].includes(request.method ?? '')
        && !canConfigureHotels(requestPrincipal)
        && !REPAIR_WRITE_SUFFIXES.has(suffix)
        && !(
          canConfigureRevenue(requestPrincipal)
          && isRevenueWriteSuffix(suffix)
        )
      ) {
        auditSecurityEvent({
          action: 'HOTEL_WRITE',
          outcome: 'DENIED',
          request,
          principal: requestPrincipal,
          hotelId,
          reasonCode: 'REVIEW_ACCOUNT_SCOPE_FORBIDDEN',
        })
        rejectForbidden(response)
        return
      }

      if (!['GET', 'HEAD'].includes(request.method ?? '')) {
        pmsHotelWriteRequestsByHotel.set(hotelId,
          (pmsHotelWriteRequestsByHotel.get(hotelId) ?? 0) + 1)
        let released = false
        const releasePmsWrite = () => {
          if (released) return
          released = true
          const count = (pmsHotelWriteRequestsByHotel.get(hotelId) ?? 1) - 1
          if (count > 0) pmsHotelWriteRequestsByHotel.set(hotelId, count)
          else pmsHotelWriteRequestsByHotel.delete(hotelId)
        }
        response.once('finish', releasePmsWrite)
        response.once('close', releasePmsWrite)
        auditSecurityEvent({
          action: 'HOTEL_WRITE',
          outcome: 'REQUESTED',
          request,
          principal: requestPrincipal,
          hotelId,
        })
      }

      if (suffix === '/display-name' && request.method === 'POST') {
        const updated = renameHotelFromConsole(selected, await readBody(request), request, requestPrincipal)
        json(response, 200, { data: publicSimulationHotel(updated) })
        return
      }

      if (suffix === '/fliggy-traffic' && ['GET', 'POST'].includes(request.method)) {
        let binding
        try {
          binding = verifiedFliggyTrafficBinding(selected)
          if (request.method === 'GET') {
            json(response, 200, { data: readFliggyTrafficView(selected, binding) })
            return
          }
        } catch {
          json(response, 503, { code: 'FLIGGY_TRAFFIC_UNAVAILABLE' })
          return
        }
        if (!binding) {
          json(response, 409, { code: 'FLIGGY_TRAFFIC_BINDING_REQUIRED' })
          return
        }
        let sample
        try {
          sample = validateFliggyTrafficSample(await readBody(request), fliggyTrafficValidationFor(binding))
        } catch {
          json(response, 400, { code: 'FLIGGY_TRAFFIC_SAMPLE_INVALID' })
          return
        }
        try {
          const { snapshot, changed } = importFliggyTrafficSample(sample, binding)
          if (changed) {
            try {
              auditSecurityEvent({
                action: 'FLIGGY_TRAFFIC_SAMPLE_IMPORTED', outcome: 'SUCCEEDED', request, principal: requestPrincipal, hotelId,
              })
            } catch { process.stderr.write('FLIGGY_TRAFFIC_IMPORT_AUDIT_APPEND_FAILED\n') }
          }
          json(response, 200, { data: snapshot })
        } catch (error) {
          if (error?.message === 'FLIGGY_TRAFFIC_SAMPLE_STALE') {
            json(response, 409, { code: 'FLIGGY_TRAFFIC_SAMPLE_STALE' })
          } else {
            json(response, 503, { code: 'FLIGGY_TRAFFIC_UNAVAILABLE' })
          }
        }
        return
      }
      if (suffix === '/store-forecast' && request.method === 'GET') {
        const now = new Date(), today = forecastBusinessDate(now)
        const date = url.searchParams.get('date') ?? today
        if (url.searchParams.size > 1 || (url.searchParams.size && !url.searchParams.has('date'))
          || !validForecastDate(date) || date > today) {
          json(response, 400, { code: 'STORE_FORECAST_QUERY_INVALID' }); return
        }
        json(response, 200, { data: storeForecastFor(selected, date, now) })
        return
      }
      if (suffix === '/ota-hourly-forecast' && ['GET', 'POST'].includes(request.method)) {
        if (hotelId !== HOURLY_FORECAST_HOTEL_ID || selected.tenantId !== HOURLY_FORECAST_TENANT_ID || !forecastHotel()) {
          rejectForbidden(response); return
        }
        try {
          if (request.method === 'GET') {
            json(response, 200, { data: hourlyForecastPilot.view(url.searchParams.get('date') ?? undefined) })
          } else {
            if (!canConfigureHotels(requestPrincipal)) { rejectForbidden(response); return }
            const body = await readBody(request)
            const allowed = ['action', 'roomType', 'oldPrice', 'newPrice', 'effectiveAt']
            if (body?.action !== 'record-price' || Object.keys(body).some(key => !allowed.includes(key))) {
              json(response, 400, { code: 'OTA_HOURLY_REQUEST_INVALID' }); return
            }
            const data = hourlyForecastPilot.recordPrice(body)
            auditSecurityEvent({ action: 'OTA_HOURLY_PRICE_RECORDED', outcome: 'SUCCEEDED', request, principal: requestPrincipal, hotelId })
            json(response, 200, { data })
          }
        } catch (error) {
          const code = error?.message
          if (['OTA_HOURLY_DATE_INVALID', 'OTA_HOURLY_PRICE_INVALID', 'OTA_HOURLY_PRICE_LIMIT'].includes(code)) {
            json(response, 400, { code })
          } else json(response, 503, { code: 'OTA_HOURLY_UNAVAILABLE' })
        }
        return
      }
      if (suffix === '/ota-cloud-accounts' && ['GET', 'POST'].includes(request.method)) {
        if (request.method === 'GET') {
          const accounts = otaCloudAccounts.listForHotel(selected)
          json(response, 200, { data: isPlatformAdmin(requestPrincipal)
            ? accounts : accounts.filter(account => account.enabled)
              .map(account => ({ platformCode: account.platformCode, enabled: true })) })
          return
        }
        if (!isPlatformAdmin(requestPrincipal)) { rejectForbidden(response); return }
        const body = await readBody(request)
        const upsertKeys = new Set(['action', 'platformCode', 'username', 'password', 'enabled', 'expectedRowVersion'])
        const disableKeys = new Set(['action', 'platformCode', 'expectedRowVersion'])
        const validAction = body?.action === 'upsert' || body?.action === 'disable'
        if (!body || typeof body !== 'object' || Array.isArray(body) || !validAction
          || Object.keys(body).some(key => !(body.action === 'upsert' ? upsertKeys : disableKeys).has(key))) {
          json(response, 400, { code: 'OTA_CLOUD_ACCOUNT_INVALID' }); return
        }
        try {
          const input = { tenantId: selected.tenantId, hotelId: selected.hotelId,
            platformCode: body.platformCode, expectedRowVersion: body.expectedRowVersion,
            ...(Object.hasOwn(body, 'username') ? { username: body.username } : {}),
            ...(Object.hasOwn(body, 'password') ? { password: body.password } : {}),
            ...(Object.hasOwn(body, 'enabled') ? { enabled: body.enabled } : {}) }
          const result = body.action === 'disable'
            ? otaCloudAccounts.disable(input) : otaCloudAccounts.upsert(input)
          auditSecurityEvent({ action: 'OTA_CLOUD_ACCOUNT_UPDATED', outcome: 'SUCCEEDED', request,
            principal: requestPrincipal, hotelId, reasonCode: body.action.toUpperCase() })
          json(response, 200, { data: result })
        } catch (error) {
          const code = ['OTA_CLOUD_ACCOUNT_INVALID', 'OTA_CLOUD_ACCOUNT_LIMIT', 'OTA_CLOUD_ACCOUNT_HOTEL_INACTIVE',
            'OTA_CLOUD_ACCOUNT_VERSION_CONFLICT', 'OTA_CLOUD_ACCOUNT_STORE_INVALID'].includes(error?.message)
            ? error.message : 'OTA_CLOUD_ACCOUNT_STORE_INVALID'
          json(response, code === 'OTA_CLOUD_ACCOUNT_VERSION_CONFLICT' ? 409
            : code === 'OTA_CLOUD_ACCOUNT_STORE_INVALID' ? 503 : 400, { code })
        } finally {
          if (Object.hasOwn(body, 'password')) body.password = ''
        }
        return
      }
      if (request.method === 'GET' && suffix === '/ctrip-competition') {
        const businessDate = url.searchParams.get('date') ?? latestCircleDay(Date.now())
        if (url.searchParams.size > 1 || (url.searchParams.size && !url.searchParams.has('date'))
          || !validForecastDate(businessDate) || businessDate >= forecastBusinessDate(new Date())) {
          json(response, 400, { code: 'OTA_CLOUD_HISTORY_QUERY_INVALID' }); return
        }
        const scope = ctripScopeFor(selected)
        const unavailable = circleEligibility(selected, scope)
        try {
          const data = unavailable ? emptyCircle(businessDate, unavailable)
            : await cloudBrowserRequest({ ...scope, actorId: requestPrincipal.id, action: 'circle-view', businessDate },
              { timeoutMs: 5000 })
          json(response, 200, { data })
        } catch {
          json(response, 200, { data: emptyCircle(businessDate, 'FAILED') })
        }
        return
      }
      if (request.method === 'GET' && suffix === '/ota-channel-history') {
        const today = forecastBusinessDate(new Date())
        const businessDate = url.searchParams.get('date') ?? today
        if (url.searchParams.size > 1 || (url.searchParams.size && !url.searchParams.has('date'))
          || !validForecastDate(businessDate) || businessDate > today) {
          json(response, 400, { code: 'OTA_CLOUD_HISTORY_QUERY_INVALID' }); return
        }
        const scopes = cloudScopesForSelectedHotel(selected)
          .filter(scope => ['MEITUAN', 'CTRIP'].includes(scope.platformCode))
        const data = await Promise.all(scopes.map(async scope => {
          try {
            const result = await cloudBrowserRequest({ ...scope, actorId: requestPrincipal.id,
              action: 'metric-history', businessDate }, { timeoutMs: 5000 })
            applyPeerMonitorPolicy(selected, scope.platformCode, result)
            return result
          } catch {
            return { platformCode: scope.platformCode, businessDate, status: 'UNAVAILABLE', live: [], daily: [] }
          }
        }))
        json(response, 200, { data })
        return
      }
      if (request.method === 'GET' && suffix === '/ota-cloud-browser') {
        const scopes = cloudScopesForSelectedHotel(selected)
        const data = await Promise.all(scopes.map(async scope => {
          try {
            const result = await cloudBrowserRequest({ ...scope, actorId: requestPrincipal.id, action: 'status' }, { timeoutMs: 5000 })
            applyPeerMonitorPolicy(selected, scope.platformCode, result)
            if (!canConfigureHotels(requestPrincipal)) {
              result.sessionId = null; result.nextSequence = null; result.blockedOrigins = []
            }
            return { ...result, label: cloudDisplayLabel(selected, scope.platformCode) }
          } catch {
            return { platformCode: scope.platformCode,
              label: cloudDisplayLabel(selected, scope.platformCode), status: 'UNAVAILABLE',
              sessionId: null, latest: null, lastErrorCode: 'OTA_CLOUD_UNAVAILABLE',
              automationEnabled: false, alertsEnabled: false }
          }
        }))
        json(response, 200, { data })
        return
      }
      if (request.method === 'POST' && suffix === '/ota-cloud-browser') {
        // Interactive cloud browsers are administrator-only, in addition to the
        // existing tenant/hotel authorization above. Never accept actor IDs from clients.
        if (!canConfigureHotels(requestPrincipal)) { rejectForbidden(response); return }
        const body = await readBody(request)
        const allowed = new Set(['platformCode', 'action', 'sessionId', 'sequence', 'input'])
        const interactiveActions = new Set(['status', 'open', 'frame', 'input', 'inspect', 'bind', 'collect', 'close', 'forecast-source', 'fill-login'])
        const scope = cloudScopesForSelectedHotel(selected)
          .find(row => row.platformCode === body?.platformCode)
        if (!body || !interactiveActions.has(body.action) || Object.keys(body).some(key => !allowed.has(key))
          || (body.action === 'fill-login'
            && (Object.keys(body).sort().join(',') !== 'action,platformCode,sessionId'
              || typeof body.sessionId !== 'string' || !SIMULATION_HOTEL_ID.test(body.sessionId)))
          || !scope) {
          json(response, 400, { code: 'OTA_CLOUD_REQUEST_INVALID' }); return
        }
        let credentials = null
        try {
          if (body.action === 'fill-login') {
            credentials = otaCloudAccounts.credentialsFor({ tenantId: selected.tenantId,
              hotelId: selected.hotelId, platformCode: scope.platformCode })
            if (!credentials) throw new Error('OTA_CLOUD_LOGIN_CREDENTIALS_REQUIRED')
          }
          const data = await cloudBrowserRequest({ ...body, ...scope, actorId: requestPrincipal.id,
            ...(credentials ? { credentials } : {}) })
          if (body.action === 'status') applyPeerMonitorPolicy(selected, scope.platformCode, data)
          json(response, 200, { data: body.action === 'fill-login'
            ? { status: data.status, nextSequence: data.nextSequence,
              loginFillStatus: data.loginFillStatus ?? null }
            : { ...data, label: cloudDisplayLabel(selected, scope.platformCode) } })
        } catch (error) {
          const code = cloudError(error)
          json(response, ['OTA_CLOUD_BUSY', 'OTA_CLOUD_IN_USE'].includes(code) ? 409
            : code === 'OTA_CLOUD_UNAVAILABLE' ? 503 : 400, { code })
        } finally {
          if (body.input?.type === 'text') body.input.text = ''
          if (credentials) { credentials.username = ''; credentials.password = '' }
        }
        return
      }

      if (
        request.method === 'GET'
        && suffix === '/trusted-device'
      ) {
        const eligible = trustedDeviceEligible(selected)
        json(response, 200, {
          data: eligible
            ? trustedDeviceStoreFor(selected).status()
            : trustedDeviceNotApplicableStatus(selected),
        })
        return
      }

      if (
        request.method === 'POST'
        && suffix === '/trusted-device/enrollment'
      ) {
        if (
          !trustedDeviceEligible(selected)
        ) throw new Error('TRUSTED_DEVICE_SCOPE_INVALID')
        const body = await readBody(request)
        const enrollment = trustedDeviceStoreFor(selected).createEnrollment({
          label: body.label,
        })
        process.stdout.write(`${JSON.stringify({
          event: 'TRUSTED_DEVICE_ENROLLMENT_CREATED',
          hotelId: selected.hotelId,
          expiresAt: enrollment.expiresAt,
        })}\n`)
        json(response, 201, { data: enrollment })
        return
      }

      if (
        request.method === 'POST'
        && suffix === '/trusted-device/scope-approval'
      ) {
        if (!trustedDeviceEligible(selected)) {
          throw new Error('TRUSTED_DEVICE_SCOPE_INVALID')
        }
        const body = await readBody(request)
        if (
          Object.keys(body).sort().join(',') !== 'reasonCode'
          || body.reasonCode !== 'APPROVE_TRUSTED_DEVICE_STORE_SCOPE'
        ) throw new Error('TRUSTED_DEVICE_SCOPE_APPROVAL_INVALID')
        const device = trustedDeviceStoreFor(selected).approveStoreScope()
        process.stdout.write(`${JSON.stringify({
          event: 'TRUSTED_DEVICE_STORE_SCOPE_APPROVED',
          hotelId: selected.hotelId,
          deviceId: device.deviceId,
        })}\n`)
        json(response, 200, { data: { device } })
        return
      }

      if (
        request.method === 'POST'
        && suffix === '/trusted-device/bootstrap'
      ) {
        if (
          !trustedDeviceEligible(selected)
        ) throw new Error('TRUSTED_DEVICE_SCOPE_INVALID')
        const body = await readBody(request)
        const enrollment = trustedDeviceStoreFor(selected).createEnrollment({
          label: body.label,
        })
        const command = renderTrustedDeviceBootstrapCommand({
          enrollmentCode: enrollment.enrollmentCode,
          serverOrigin: trustedDevicePublicOrigin,
        })
        process.stdout.write(`${JSON.stringify({
          event: 'TRUSTED_DEVICE_BOOTSTRAP_DOWNLOADED',
          hotelId: selected.hotelId,
          expiresAt: enrollment.expiresAt,
        })}\n`)
        attachment(
          response,
          `Sifangguan-${selected.hotelCode}-Setup.cmd`,
          command,
          {
            'x-sfg-enrollment-expires-at': enrollment.expiresAt,
            'x-sfg-bootstrap-file-name': `Sifangguan-${selected.hotelCode}-Setup.cmd`,
          },
        )
        return
      }

      if (
        request.method === 'DELETE'
        && suffix === '/trusted-device'
      ) {
        if (
          !trustedDeviceEligible(selected)
        ) throw new Error('TRUSTED_DEVICE_SCOPE_INVALID')
        const intakeStore = trustedDeviceStoreFor(selected)
        const revoked = intakeStore.revoke()
        json(response, 200, {
          data: {
            revoked: Boolean(revoked),
            status: intakeStore.status(),
          },
        })
        return
      }

      if (
        request.method === 'GET'
        && suffix === '/bieyanghong-workspace'
      ) {
        const eligible =
          !bieyanghongServerCookieModeEnabled
          &&
          !trustedDeviceEnabled
          &&
          selected.hotelCode === BIEYANGHONG_REPAIR_PILOT_HOTEL_CODE
          && selected.pmsSystemCode === 'MEITUAN_BIEYANGHONG'
        json(response, 200, {
          data: {
            eligible,
            ready: eligible && bieyanghongAssistedRepairReady(),
            hotelCode: selected.hotelCode,
            hotelName: selected.hotelName,
            reasonCode: bieyanghongServerCookieModeEnabled
              ? 'BIEYANGHONG_SERVER_COOKIE_MODE'
              : trustedDeviceEnabled
                ? 'BIEYANGHONG_TRUSTED_DEVICE_MODE'
                : eligible
                  ? bieyanghongRepairReasonCode()
                  : 'BIEYANGHONG_WORKSPACE_HOTEL_NOT_ELIGIBLE',
            workspaceTtlMinutes:
              BIEYANGHONG_ADMIN_WORKSPACE_TTL_MS / 60_000,
          },
        })
        return
      }

      if (
        request.method === 'POST'
        && suffix === '/bieyanghong-workspace'
      ) {
        if (bieyanghongServerCookieModeEnabled) {
          throw new Error('BIEYANGHONG_SERVER_COOKIE_MODE')
        }
        if (trustedDeviceEnabled) {
          throw new Error('BIEYANGHONG_TRUSTED_DEVICE_MODE')
        }
        const workspace = await startBieyanghongRepairChallenge(
          hotelId,
          'ADMIN_FIXED_WORKSPACE',
          true,
          {
            notifyManager: false,
            challengeTtlMs: BIEYANGHONG_ADMIN_WORKSPACE_TTL_MS,
            includeWorkspaceUrl: true,
          },
        )
        if (!workspace || typeof workspace.workspaceUrl !== 'string') {
          throw new Error(
            bieyanghongRepairReasonCode()
            ?? 'BIEYANGHONG_WORKSPACE_NOT_STARTED',
          )
        }
        json(response, 201, { data: workspace })
        return
      }

      if (
        request.method === 'POST'
        && suffix === '/bieyanghong-repair'
      ) {
        const challenge = await startBieyanghongRepairChallenge(
          hotelId,
          'ADMIN_PILOT_TEST',
        )
        if (!challenge) {
          throw new Error(
            bieyanghongRepairReasonCode()
            ?? 'BIEYANGHONG_REPAIR_NOT_STARTED',
          )
        }
        json(response, 202, { data: challenge })
        return
      }

      if (request.method === 'GET' && suffix === '/occupancy-review') {
        json(response, 200, { data: occupancyReviews.view(
          { tenantId: selected.tenantId, hotelId },
          { type: url.searchParams.get('type') ?? 'WEEK', date: url.searchParams.get('date') ?? undefined,
            planWeek: url.searchParams.get('planWeek') ?? undefined,
            snapshot: (liveSnapshotStore[hotelId] ?? []).at(-1) },
        ) })
        return
      }
      if (request.method === 'POST' && suffix === '/occupancy-targets') {
        if (!canConfigureRevenue(requestPrincipal)) { rejectForbidden(response); return }
        const body = await readBody(request)
        if (body.reasonCode !== 'APPROVE_OCCUPANCY_TARGETS') throw new Error('OCCUPANCY_TARGET_INVALID')
        const decision = occupancyReviews.approve(
          { tenantId: selected.tenantId, hotelId }, body, requestPrincipal.username ?? requestPrincipal.userId,
        )
        auditSecurityEvent({ action: 'OCCUPANCY_TARGET_APPROVED', outcome: 'SUCCESS', request,
          principal: requestPrincipal, hotelId, reasonCode: 'APPROVE_OCCUPANCY_TARGETS' })
        json(response, 200, { data: decision })
        return
      }
      if (request.method === 'GET' && suffix === '/configuration') {
        if (!canConfigureRevenue(requestPrincipal)) {
          rejectForbidden(response)
          return
        }
        json(response, 200, { data: configurationFor(hotelId) })
        return
      }
      if (request.method === 'GET' && suffix === '/report-sources') {
        if (!canConfigureHotels(requestPrincipal)) {
          rejectForbidden(response)
          return
        }
        if (!reportSourcesByHotel.has(hotelId)) {
          ensureReportSourcesForEveryHotel()
        }
        json(response, 200, {
          data: decorateReportSources(
            hotelId,
            reportSourcesByHotel.get(hotelId) ?? [],
          ),
        })
        return
      }
      if (
        request.method === 'GET'
        && suffix === '/pms-cookie-validation'
      ) {
        if (!canConfigureHotels(requestPrincipal)) {
          rejectForbidden(response)
          return
        }
        json(response, 200, { data: bieyanghongStoreBindingFor(hotelId) })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/pms-cookie-validation'
      ) {
        if (!canConfigureHotels(requestPrincipal)) {
          rejectForbidden(response)
          return
        }
        const body = await readBody(request)
        if (body.reasonCode !== 'VALIDATE_AND_UPDATE_PMS_COOKIE') {
          throw new Error('REASON_CODE_INVALID')
        }
        const validation = await validateAndReplaceBieyanghongReportCookies(
          hotelId,
          body.cookieHeader,
          body.initialStoreBinding,
        )
        if (validation.initialStoreBindingAccepted) {
          auditSecurityEvent({ action: 'BIEYANGHONG_INITIAL_STORE_SCOPE_CONFIRMED', outcome: 'SUCCEEDED',
            request, principal: requestPrincipal, hotelId,
            reasonCode: 'ADMIN_INDEPENDENT_STORE_SCOPE_CONFIRMATION',
            storeScopeConfirmation: {
              basis: validation.identityBasis,
              declaredPmsHotelName: validation.declaredPmsHotelName,
              pmsHotelIdFingerprint: createHash('sha256')
                .update(pmsCookieValue(body.cookieHeader, 'hotelpms_login_hotel_id'), 'utf8').digest('hex'),
            } })
        }
        json(response, 200, { data: validation })
        return
      }
      if (request.method === 'POST' && suffix === '/report-sources') {
        const body = await readBody(request)
        if (
          typeof body.reasonCode !== 'string'
          || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(body.reasonCode)
        ) {
          throw new Error('REASON_CODE_INVALID')
        }
        const savedSources = normalizeReportSources(body.sources)
        // A manual save is never proof of a factory default, even if the client sends v0.
        if (selected.pmsSystemCode === 'MEITUAN_BIEYANGHONG') {
          for (const source of savedSources) {
            if (source.endpointUrl !== BIEYANGHONG_FORECAST_ENDPOINT) continue
            const previous = reportSourcesByHotel.get(hotelId)?.find(row => row.sourceId === source.sourceId)
            source.rowVersion = Math.max(source.rowVersion, (previous?.rowVersion ?? 1) + 1)
          }
        }
        reportSourcesByHotel.set(hotelId, savedSources)
        applyCookieUpdates(hotelId, body.sources)
        persistCookieSecrets()
        persistReportSources()
        if (selected.pmsSystemCode === 'YILIAN_CLOUD') {
          updateYilianRepairStatus(hotelId, {
            state: 'IDLE',
            trigger: 'SOURCE_CONFIG_UPDATED',
            lastAttemptAt: null,
            lastCompletedAt: null,
            lastErrorCode: null,
            sourceCount: savedSources.filter((source) => source.enabled).length,
            successfulSourceCount: 0,
          })
        }
        json(response, 200, {
          data: {
            commandId: randomUUID(),
            resourceId: hotelId,
            resultingRowVersion: Math.max(
              1,
              ...savedSources.map((source) => source.rowVersion),
            ),
            replayed: false,
          },
        })
        return
      }
      if (request.method === 'GET' && suffix === '/ota-sources') {
        const decorated = decorateOtaSources(
          hotelId,
          pairOtaReviewAndOrderSources(otaSourcesByHotel.get(hotelId) ?? []),
        )
        json(response, 200, {
          data: canConfigureHotels(requestPrincipal)
            ? decorated
            : decorated.map((source) => ({
                ...source,
                portalUrl: '',
                dataEndpointUrl: '',
                requestPayloadJson: '',
                pollIntervalMinutes: 0,
                cookieConfigured: false,
                cookieUpdatedAt: null,
                credentialsConfigured: false,
                credentialsUpdatedAt: null,
              })),
        })
        return
      }
      if (
        request.method === 'GET'
        && suffix === '/ota-controlled-logins'
      ) {
        await cleanExpiredOtaControlledLogin(hotelId, 'FLIGGY')
        json(response, 200, {
          data: otaControlledLoginProfilesFor(hotelId),
        })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/ota-controlled-logins'
      ) {
        const body = await readBody(request)
        if (
          body.platformCode !== 'FLIGGY'
          || typeof body.reasonCode !== 'string'
          || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(body.reasonCode)
        ) {
          throw new Error('OTA_CONTROLLED_LOGIN_REQUEST_INVALID')
        }
        const result = await startOtaControlledLoginFor(
          hotelId,
          body.platformCode,
        )
        json(response, 200, {
          data: { ...result, refreshedSources: [] },
        })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/ota-controlled-login-verifications'
      ) {
        const body = await readBody(request)
        if (
          body.platformCode !== 'FLIGGY'
          || typeof body.attemptId !== 'string'
          || !SIMULATION_HOTEL_ID.test(body.attemptId)
          || typeof body.answer !== 'string'
          || !/^[A-Za-z0-9]{4,8}$/.test(body.answer)
          || typeof body.reasonCode !== 'string'
          || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(body.reasonCode)
        ) {
          throw new Error('OTA_CONTROLLED_LOGIN_VERIFICATION_INVALID')
        }
        const result = await submitOtaControlledLoginAnswer(
          hotelId,
          body.platformCode,
          body.attemptId,
          body.answer,
        )
        json(response, 200, {
          data: { ...result, refreshedSources: [] },
        })
        return
      }
      if (request.method === 'POST' && suffix === '/ota-sources') {
        const body = await readBody(request)
        if (
          typeof body.reasonCode !== 'string'
          || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(body.reasonCode)
        ) {
          throw new Error('OTA_SOURCE_REASON_CODE_INVALID')
        }
        const previousSources = otaSourcesByHotel.get(hotelId) ?? []
        const normalized = normalizeOtaSources(
          body.sources,
          previousSources,
        )
        assertOtaSourceDeletions(
          body.deletedSources ?? [],
          previousSources,
          normalized,
        )
        applyOtaSecretUpdates(hotelId, body.sources)
        otaSourcesByHotel.set(hotelId, normalized)
        persistOtaSecrets()
        persistOtaSources()
        await invalidateChangedOtaControlledLogin(hotelId, 'FLIGGY')
        json(response, 200, {
          data: decorateOtaSources(
            hotelId,
            otaSourcesByHotel.get(hotelId) ?? [],
          ),
        })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/ota-source-refreshes'
      ) {
        const body = await readBody(request)
        if (
          typeof body.reasonCode !== 'string'
          || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(body.reasonCode)
          || typeof body.sourceId !== 'string'
          || !SIMULATION_HOTEL_ID.test(body.sourceId)
        ) {
          throw new Error('OTA_REFRESH_REQUEST_INVALID')
        }
        const refreshed = await refreshOtaSourceFor(
          hotelId,
          body.sourceId,
        )
        json(response, 200, { data: refreshed })
        return
      }
      if (
        request.method === 'GET'
        && suffix === '/luopan-browser-config'
      ) {
        if (!canConfigureHotels(requestPrincipal)) {
          rejectForbidden(response)
          return
        }
        json(response, 200, {
          data: luopanBrowserConfigFor(hotelId),
        })
        return
      }
      if (
        request.method === 'GET'
        && suffix === '/luopan-browser-repair'
      ) {
        json(response, 200, {
          data: luopanBrowserRepairConsoleFor(hotelId),
        })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/luopan-quick-repair'
      ) {
        if (selected.pmsSystemCode !== 'LUOPAN_CLOUD') {
          throw new Error('LUOPAN_PMS_SCOPE_INVALID')
        }
        const body = await readBody(request)
        if (
          Object.keys(body ?? {}).sort().join(',') !== 'reasonCode'
          || body.reasonCode !== 'START_LUOPAN_QUICK_REPAIR'
        ) {
          throw new Error('LUOPAN_QUICK_REPAIR_REQUEST_INVALID')
        }
        const before = luopanQuickRepairFor(hotelId)
        if (!before.available) {
          throw new Error(
            before.reasonCode ?? 'LUOPAN_REPAIR_NOT_READY',
          )
        }
        await startLuopanRepairChallenge(
          hotelId,
          'MANUAL_CONSOLE_QUICK_REPAIR',
        )
        json(response, 202, {
          data: luopanBrowserRepairConsoleFor(hotelId),
        })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/luopan-quick-repair/submissions'
      ) {
        if (selected.pmsSystemCode !== 'LUOPAN_CLOUD') {
          throw new Error('LUOPAN_PMS_SCOPE_INVALID')
        }
        const body = await readBody(request)
        if (
          Object.keys(body ?? {}).sort().join(',') !== 'captcha,reasonCode'
          || body.reasonCode !== 'SUBMIT_LUOPAN_QUICK_REPAIR_CAPTCHA'
          || typeof body.captcha !== 'string'
          || !/^[a-zA-Z0-9]{4,8}$/u.test(body.captcha.trim())
        ) {
          throw new Error('LUOPAN_QUICK_REPAIR_SUBMISSION_INVALID')
        }
        const handle = activeLuopanRepairsByHotel.get(hotelId)
        if (!handle) {
          throw new Error('LUOPAN_REPAIR_CHALLENGE_NOT_FOUND')
        }
        processLuopanRepairSubmissionByHash({
          tokenSha256: handle.tokenSha256,
          captcha: body.captcha,
        })
        json(response, 202, {
          data: luopanBrowserRepairConsoleFor(hotelId),
        })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/luopan-browser-config'
      ) {
        if (selected.pmsSystemCode !== 'LUOPAN_CLOUD') {
          throw new Error('LUOPAN_PMS_SCOPE_INVALID')
        }
        const body = await readBody(request)
        const existing = luopanBrowserConfigRecordFor(hotelId)
        const profileRef =
          typeof body.profileRef === 'string'
            ? body.profileRef.trim().toLowerCase()
            : ''
        if (
          typeof body.reasonCode !== 'string'
          || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(body.reasonCode)
          || typeof body.enabled !== 'boolean'
          || !LUOPAN_PROFILE_REF.test(profileRef)
          || !Number.isInteger(body.rowVersion)
          || body.rowVersion !== existing.rowVersion
        ) {
          throw new Error('LUOPAN_CONFIG_INVALID')
        }
        const profileChanged = profileRef !== existing.profileRef
        const expectedHotelFingerprint = profileChanged
          ? null
          : existing.expectedHotelFingerprint
        const scopeStatus = profileChanged
          ? 'NOT_VALIDATED'
          : existing.scopeStatus
        if (
          body.enabled
          && (
            scopeStatus !== 'SINGLE_HOTEL_CONFIRMED'
            || !expectedHotelFingerprint
          )
        ) {
          throw new Error('LUOPAN_SESSION_VALIDATION_REQUIRED')
        }
        luopanBrowserConfigsByHotel.set(hotelId, {
          ...existing,
          enabled: body.enabled,
          profileRef,
          expectedHotelFingerprint,
          scopeStatus,
          lastValidatedAt:
            profileChanged ? null : existing.lastValidatedAt,
          lastBusinessDate:
            profileChanged ? null : existing.lastBusinessDate,
          lastCollectionStatus:
            profileChanged ? 'NEVER' : existing.lastCollectionStatus,
          lastCollectionAt:
            profileChanged ? null : existing.lastCollectionAt,
          lastErrorCode: null,
          rowVersion: existing.rowVersion + 1,
        })
        persistLuopanBrowserConfigs()
        json(response, 200, {
          data: luopanBrowserConfigFor(hotelId),
        })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/luopan-browser-session-validations'
      ) {
        if (selected.pmsSystemCode !== 'LUOPAN_CLOUD') {
          throw new Error('LUOPAN_PMS_SCOPE_INVALID')
        }
        const body = await readBody(request)
        const existing = luopanBrowserConfigRecordFor(hotelId)
        if (
          typeof body.reasonCode !== 'string'
          || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(body.reasonCode)
          || !existing.profileRef
        ) {
          throw new Error('LUOPAN_VALIDATION_REQUEST_INVALID')
        }
        try {
          const validation = await validateLuopanBrowserSession({
            profileRef: existing.profileRef,
            expectedHotelFingerprint:
              existing.expectedHotelFingerprint,
            sessionState:
              luopanSessionStatesByHotel.get(hotelId) ?? null,
          })
          luopanBrowserConfigsByHotel.set(hotelId, {
            ...existing,
            expectedHotelFingerprint: validation.hotelFingerprint,
            scopeStatus: validation.scopeStatus,
            lastValidatedAt: validation.validatedAt,
            lastBusinessDate: validation.businessDate,
            lastErrorCode: null,
            rowVersion: existing.rowVersion + 1,
          })
          persistLuopanBrowserConfigs()
          json(response, 200, {
            data: canConfigureHotels(requestPrincipal)
              ? luopanBrowserConfigFor(hotelId)
              : luopanBrowserRepairConsoleFor(hotelId),
          })
          return
        } catch (error) {
          const errorCode =
            typeof error?.message === 'string'
            && error.message.startsWith('LUOPAN_')
              ? error.message
              : 'LUOPAN_SESSION_VALIDATION_FAILED'
          const preserveConfirmedScope =
            errorCode === 'LUOPAN_REAUTH_REQUIRED'
            && existing.scopeStatus === 'SINGLE_HOTEL_CONFIRMED'
            && typeof existing.expectedHotelFingerprint === 'string'
            && LUOPAN_FINGERPRINT.test(
              existing.expectedHotelFingerprint,
            )
          luopanBrowserConfigsByHotel.set(hotelId, {
            ...existing,
            enabled: false,
            scopeStatus: preserveConfirmedScope
              ? existing.scopeStatus
              : 'NOT_VALIDATED',
            lastErrorCode: errorCode,
            rowVersion: existing.rowVersion + 1,
          })
          persistLuopanBrowserConfigs()
          throw new Error(errorCode)
        }
      }
      if (request.method === 'GET' && suffix === '/pms-login-config') {
        const data = pmsLoginConfigFor(hotelId)
        if (selected.pmsSystemCode === 'OTHER' && !canConfigureHotels(requestPrincipal)) {
          data.portalUrl = null
        }
        json(response, 200, { data })
        return
      }
      if (request.method === 'GET' && suffix === '/zhuzhe-shadow-status') {
        if (!canConfigureHotels(requestPrincipal)) {
          rejectForbidden(response)
          return
        }
        if (!isZhuzhe016ShadowScope(selected)) {
          json(response, 404, { code: 'ZHUZHE_SHADOW_NOT_AVAILABLE' })
          return
        }
        const { forecastHistory, ...status } = loadZhuzhe016ShadowStatus(zhuzhe016ShadowPath, selected)
        if (status.orders) {
          const { currentDay, orderBaseline, ...historicalOrders } = status.orders
          status.orders = historicalOrders
        }
        json(response, 200, {
          data: {
            ...status,
            request: loadZhuzhe016ShadowRequest(zhuzhe016ShadowRequestFilePaths),
          },
        })
        return
      }
      if (request.method === 'POST' && suffix === '/zhuzhe-shadow-requests') {
        if (!canConfigureHotels(requestPrincipal)) {
          rejectForbidden(response)
          return
        }
        if (!isZhuzhe016ShadowScope(selected)) {
          json(response, 404, { code: 'ZHUZHE_SHADOW_NOT_AVAILABLE' })
          return
        }
        const body = await readBody(request)
        if (!body || typeof body !== 'object' || Array.isArray(body)
          || Object.keys(body).sort().join(',') !== 'reasonCode'
          || body.reasonCode !== 'MANUAL_ZHUZHE_SHADOW_REFRESH') {
          json(response, 400, { code: 'ZHUZHE_SHADOW_REQUEST_INVALID' })
          return
        }
        if (!zhuzhe016ShadowRequestFilePaths) {
          json(response, 503, { code: 'ZHUZHE_SHADOW_REQUEST_UNAVAILABLE' })
          return
        }
        let queued
        try {
          queued = queueZhuzhe016ShadowRequest(zhuzhe016ShadowRequestFilePaths)
        } catch (error) {
          json(response, 503, { code: error?.message === 'ZHUZHE_SHADOW_REQUEST_STORE_UNSAFE'
            ? 'ZHUZHE_SHADOW_REQUEST_STORE_UNSAFE'
            : 'ZHUZHE_SHADOW_REQUEST_UNAVAILABLE' })
          return
        }
        auditSecurityEvent({
          action: 'ZHUZHE_SHADOW_REFRESH_REQUESTED', outcome: 'SUCCEEDED',
          request, principal: requestPrincipal, hotelId,
          reasonCode: 'MANUAL_ZHUZHE_SHADOW_REFRESH',
        })
        json(response, 202, { data: { request: queued } })
        return
      }
      if (request.method === 'GET' && suffix === '/yilian-cloud-repair') {
        if (selected.pmsSystemCode !== 'YILIAN_CLOUD') {
          throw new Error('YILIAN_PMS_SCOPE_INVALID')
        }
        json(response, 200, { data: yilianRepairStatusFor(hotelId) })
        return
      }
      if (request.method === 'POST' && suffix === '/yilian-cloud-repair') {
        if (selected.pmsSystemCode !== 'YILIAN_CLOUD') {
          throw new Error('YILIAN_PMS_SCOPE_INVALID')
        }
        const body = await readBody(request)
        if (body.reasonCode !== 'TRIGGER_YILIAN_CLOUD_REAUTH') {
          throw new Error('REASON_CODE_INVALID')
        }
        const status = await startYilianCloudRecovery(
          hotelId,
          'MANUAL_REPAIR',
        )
        json(response, 200, { data: status })
        return
      }
      if (suffix === '/golden-swan-login' && ['GET', 'POST'].includes(request.method)) {
        if (!canConfigureHotels(requestPrincipal)) { rejectForbidden(response); return }
        if (!isGoldenSwanHotel(selected)) throw new Error('GOLDEN_SWAN_SCOPE_INVALID')
        if (request.method === 'GET') {
          const signature = goldenSwanConfigSignature(selected)
          let state = goldenSwanLoginManager.status({ hotel: selected, configSignature: signature })
          if (!state || ['FAILED', 'EXPIRED'].includes(state.state)) {
            const sources = reportSourcesByHotel.get(hotelId) ?? []
            let saved = false
            try { saved = Boolean(goldenSwanTicketFor(selected, sources, goldenSwanStoreFor(sources))) } catch { /* Invalid saved credentials still require login. */ }
            if (saved && goldenSwanReauthSignatures.get(hotelId) !== signature) state = { state: 'SESSION_SAVED' }
            else state ??= { state: 'NOT_STARTED' }
          }
          json(response, 200, { data: state })
          return
        }
        const body = await readBody(request)
        if (body.action === 'ISSUE_MOBILE_LINK' && body.reasonCode === 'ISSUE_GOLDEN_SWAN_MOBILE_REPAIR') {
          json(response, 200, { data: goldenSwanMobileLink(hotelId) })
          return
        }
        if (body.action === 'PREPARE' && body.reasonCode === 'PREPARE_GOLDEN_SWAN_LOGIN') {
          json(response, 200, { data: await prepareGoldenSwanLogin(selected,
            { refresh: body.refresh === true, expectedChallengeId: body.expectedChallengeId }) })
          return
        }
        if (body.action !== 'SUBMIT' || body.reasonCode !== 'SUBMIT_GOLDEN_SWAN_LOGIN') {
          throw new Error('GOLDEN_SWAN_LOGIN_REQUEST_INVALID')
        }
        try {
          json(response, 200, { data: await submitGoldenSwanLoginAndSave(selected,
            { challengeId: body.challengeId, captcha: body.captcha }) })
        } finally { body.captcha = null }
        return
      }
      if (suffix === '/pms-vendor-template' && ['GET', 'POST'].includes(request.method)) {
        if (!canConfigureHotels(requestPrincipal)) {
          rejectForbidden(response)
          return
        }
        if (request.method === 'POST') {
          const body = await readBody(request)
          if (body.reasonCode !== 'APPLY_PMS_VENDOR_TEMPLATE') {
            throw new Error('PMS_VENDOR_TEMPLATE_INVALID')
          }
          const template = pmsVendorTemplateFor(selected)
          if (!template) throw new Error('PMS_VENDOR_TEMPLATE_NOT_FOUND')
          if (template.version !== body.templateVersion
            || pmsSourcesSignature(hotelId) !== body.sourcesSignature) {
            throw new Error('PMS_VENDOR_TEMPLATE_CHANGED')
          }
          if (liveCollectionLocks.has(hotelId) || pmsCookieValidationLocks.has(hotelId)) {
            throw new Error('PMS_VENDOR_TEMPLATE_BUSY')
          }
          const previous = reportSourcesByHotel.get(hotelId) ?? []
          const sources = applyPmsVendorReportTemplate(previous, template)
          reportSourcesByHotel.set(hotelId, sources)
          try {
            persistReportSources()
          } catch (error) {
            reportSourcesByHotel.set(hotelId, previous)
            throw error
          }
        }
        json(response, 200, { data: pmsVendorTemplateView(selected) })
        return
      }
      if (request.method === 'POST' && suffix === '/pms-login-config') {
        const body = await readBody(request)
        const credentialUpdate = body.credentialUpdate ?? { action: 'KEEP' }
        if (
          typeof body.reasonCode !== 'string'
          || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(body.reasonCode)
          || !credentialUpdate
          || typeof credentialUpdate !== 'object'
          || !['KEEP', 'REPLACE', 'CLEAR'].includes(credentialUpdate.action)
        ) {
          throw new Error('PMS_LOGIN_CONFIG_INVALID')
        }
        if (
          !canConfigureHotels(requestPrincipal)
          && (
            selected.pmsSystemCode === 'OTHER'
            || body.reasonCode !== 'UPDATE_PMS_LOGIN_CREDENTIALS'
            || credentialUpdate.action !== 'REPLACE'
            || (credentialUpdate.authMode !== undefined && credentialUpdate.authMode !== 'PASSWORD')
          )
        ) {
          rejectForbidden(response)
          return
        }
        const current = pmsLoginSecretsByHotel.get(hotelId)
        const credentials = applyPmsLoginUpdate(selected, pmsLoginSecretFor(hotelId), credentialUpdate)
        const versionBeforeValidation = selected.rowVersion
        if (isZhuzheCloudHotel(selected) && credentials?.cookie && credentials.zhuzheCloudNativeHotelId) {
          const actual = parseZhuzheCloudContext(await readZhuzheCloudText(fetch, credentials.cookie, '/top.html'))
          if (actual.nativeHotelId !== credentials.zhuzheCloudNativeHotelId) throw new Error('ZHUZHE_CLOUD_STORE_SCOPE_MISMATCH')
          if (selectedHotel(hotelId) !== selected || selected.rowVersion !== versionBeforeValidation
            || pmsLoginSecretsByHotel.get(hotelId) !== current) throw new Error('REPORT_SOURCE_CHANGED_DURING_VALIDATION')
        }
        const changed = credentialUpdate.action !== 'KEEP'
          || credentialUpdate.authMode !== undefined || credentialUpdate.portalUrl !== undefined
        if (changed) {
          const next = credentials ? encryptCookie(
            JSON.stringify(credentials), cookieSecretKey, pmsLoginScope(hotelId),
          ) : null
          if (next) pmsLoginSecretsByHotel.set(hotelId, next)
          else pmsLoginSecretsByHotel.delete(hotelId)
          try {
            persistPmsLoginSecrets()
          } catch {
            if (current) pmsLoginSecretsByHotel.set(hotelId, current)
            else pmsLoginSecretsByHotel.delete(hotelId)
            throw new Error('PMS_LOGIN_CONFIG_PERSIST_FAILED')
          }
        }
        if (
          selected.pmsSystemCode === 'YILIAN_CLOUD'
          && changed
        ) {
          updateYilianRepairStatus(hotelId, {
            state: 'IDLE',
            trigger: 'CREDENTIALS_UPDATED',
            lastAttemptAt: null,
            lastCompletedAt: null,
            lastErrorCode: null,
          })
        }
        json(response, 200, { data: pmsLoginConfigFor(hotelId) })
        return
      }
      if (request.method === 'GET' && suffix === '/business-day-control') {
        json(response, 200, {
          data: businessDayControlFor(hotelId),
        })
        return
      }
      if (request.method === 'POST' && suffix === '/business-day-control') {
        const body = await readBody(request)
        if (
          typeof body.businessDate !== 'string'
          || !/^\d{4}-\d{2}-\d{2}$/.test(body.businessDate)
          || typeof body.reasonCode !== 'string'
          || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(body.reasonCode)
        ) {
          throw new Error('BUSINESS_DAY_CONTROL_INVALID')
        }
        const control = {
          businessDate: body.businessDate,
          mode: 'PMS_CONFIRMED',
          source: 'MANUAL_SEED',
          businessDateStartedAt: null,
          updatedAt: new Date().toISOString(),
        }
        businessDayControlsByHotel.set(hotelId, control)
        persistBusinessDayControls()
        json(response, 200, { data: control })
        return
      }
      if (
        request.method === 'GET'
        && suffix === '/room-type-configuration'
      ) {
        json(response, 200, {
          data: roomTypeConfigurationFor(hotelId),
        })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/room-type-configuration'
      ) {
        const body = await readBody(request)
        if (
          !Number.isInteger(body.expectedRowVersion)
          || body.expectedRowVersion < 0
          || !Array.isArray(body.hotSellingRoomTypeCodes)
          || body.hotSellingRoomTypeCodes.length > 30
          || typeof body.reasonCode !== 'string'
          || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(body.reasonCode)
        ) {
          throw new Error('ROOM_TYPE_CONFIGURATION_INVALID')
        }
        const current = hotSellingRoomTypesFor(hotelId)
        if (body.expectedRowVersion !== current.rowVersion) {
          throw new Error('ROOM_TYPE_CONFIGURATION_VERSION_CONFLICT')
        }
        const latestSnapshot = latestPhysicalInventorySnapshotFor(hotelId)
        const knownCodes = new Set(
          (latestSnapshot?.physicalInventory ?? [])
            .map((room) => room.physicalRoomTypeCode),
        )
        const roomTypeCodes = [...new Set(body.hotSellingRoomTypeCodes)]
        if (roomTypeCodes.some((code) => (
          typeof code !== 'string' || !knownCodes.has(code)
        ))) {
          throw new Error('ROOM_TYPE_CONFIGURATION_INVALID')
        }
        const sourceCatalogs = otaRoomTypeCatalogsByHotel.get(hotelId) ?? {}
        const configuredSources = otaSourcesByHotel.get(hotelId) ?? []
        const sourceById = new Map(
          configuredSources.map((source) => [source.sourceId, source]),
        )
        const catalogsBySourceId = new Map(
          Object.entries(sourceCatalogs)
            .map(([sourceId, catalog]) => {
              const source = sourceById.get(sourceId)
              const matches = Boolean(
                source
                && otaRoomTypeCatalogMatchesSource(
                  hotelId,
                  catalog,
                  source,
                ),
              )
              return [sourceId, matches ? catalog.roomTypes ?? [] : []]
            }),
        )
        const mappings = validateRoomTypeMappings({
          input: body.mappings,
          knownPhysicalRoomTypeCodes: knownCodes,
          otaSources: configuredSources,
          catalogsBySourceId,
        })
        const config = {
          roomTypeCodes,
          mappings,
          rowVersion: current.rowVersion + 1,
          updatedAt: new Date().toISOString(),
        }
        commitHotSellingRoomTypes(hotelId, config)
        json(response, 200, {
          data: roomTypeConfigurationFor(hotelId),
        })
        return
      }
      if (request.method === 'GET' && suffix === '/hot-selling-room-types') {
        json(response, 200, {
          data: hotSellingRoomTypesFor(hotelId),
        })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/hot-selling-room-types'
      ) {
        const body = await readBody(request)
        if (
          !Array.isArray(body.roomTypeCodes)
          || body.roomTypeCodes.length > 30
          || !Number.isInteger(body.expectedRowVersion)
          || body.expectedRowVersion < 0
          || typeof body.reasonCode !== 'string'
          || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(body.reasonCode)
        ) {
          throw new Error('HOT_SELLING_ROOM_TYPES_INVALID')
        }
        const latestSnapshot = latestPhysicalInventorySnapshotFor(hotelId)
        const knownCodes = new Set(
          (latestSnapshot?.physicalInventory ?? [])
            .map((room) => room.physicalRoomTypeCode),
        )
        const roomTypeCodes = [...new Set(body.roomTypeCodes)]
        if (
          roomTypeCodes.some(
            (code) =>
              typeof code !== 'string'
              || !knownCodes.has(code),
          )
        ) {
          throw new Error('HOT_SELLING_ROOM_TYPES_INVALID')
        }
        const current = hotSellingRoomTypesFor(hotelId)
        if (body.expectedRowVersion !== current.rowVersion) {
          throw new Error('ROOM_TYPE_CONFIGURATION_VERSION_CONFLICT')
        }
        const config = {
          roomTypeCodes,
          mappings: current.mappings,
          rowVersion: current.rowVersion + 1,
          updatedAt: new Date().toISOString(),
        }
        commitHotSellingRoomTypes(hotelId, config)
        json(response, 200, { data: config })
        return
      }
      if (
        request.method === 'GET'
        && suffix === '/wecom-repair-bot-config'
      ) {
        json(response, 200, {
          data: weComRepairBotStatusForHotel(hotelId, {
            redactGlobalDetails: !isPlatformAdmin(requestPrincipal),
          }),
        })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/wecom-repair-bot-pairing'
      ) {
        const body = await readBody(request)
        if (
          body?.reasonCode !== 'START_WECOM_REPAIR_BOT_PAIRING'
          || Object.hasOwn(body ?? {}, 'hotelId')
        ) {
          throw new Error('WECOM_REPAIR_BOT_PAIRING_REQUEST_INVALID')
        }
        json(response, 201, {
          data: startWeComRepairBotPairing(hotelId),
        })
        return
      }
      if (request.method === 'GET' && suffix === '/wecom-config') {
        json(response, 200, { data: weComConfigFor(hotelId) })
        return
      }
      if (request.method === 'POST' && suffix === '/wecom-config') {
        const body = await readBody(request)
        const webhookUpdate =
          body.webhookUpdate ?? { action: 'KEEP' }
        if (
          typeof body.enabled !== 'boolean'
          || typeof body.groupRepairLinkEnabled !== 'boolean'
          || !validBroadcastHour(body.broadcastStartHour)
          || !validBroadcastHour(body.broadcastQuietHour)
          || body.broadcastStartHour === body.broadcastQuietHour
          || !BROADCAST_INTERVAL_OPTIONS.has(
            body.broadcastIntervalHours,
          )
          || body.enabled !== (body.broadcastIntervalHours > 0)
          || typeof body.reasonCode !== 'string'
          || !/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(body.reasonCode)
          || !webhookUpdate
          || typeof webhookUpdate !== 'object'
          || !['KEEP', 'CLEAR', 'REPLACE'].includes(webhookUpdate.action)
        ) {
          throw new Error('WECOM_CONFIG_INVALID')
        }
        let endpointSha256 =
          weComConfigsByHotel.get(hotelId)?.endpointSha256 ?? null
        if (webhookUpdate.action === 'REPLACE') {
          endpointSha256 = fingerprintWeComWebhook(webhookUpdate.value)
          weComSecretsByHotel.set(
            hotelId,
            encryptCookie(
              webhookUpdate.value,
              cookieSecretKey,
              weComSecretScope(hotelId),
            ),
          )
        } else if (webhookUpdate.action === 'CLEAR') {
          weComSecretsByHotel.delete(hotelId)
          endpointSha256 = null
        }
        const webhookCleared = webhookUpdate.action === 'CLEAR'
        const enabled = webhookCleared ? false : body.enabled
        const groupRepairLinkEnabled = webhookCleared
          ? false
          : body.groupRepairLinkEnabled
        const broadcastIntervalHours = webhookCleared
          ? 0
          : body.broadcastIntervalHours
        if (
          (enabled || groupRepairLinkEnabled)
          && !weComSecretsByHotel.has(hotelId)
        ) {
          throw new Error('WECOM_WEBHOOK_REQUIRED')
        }
        weComConfigsByHotel.set(hotelId, {
          enabled,
          groupRepairLinkEnabled,
          broadcastScheduleMode: 'CUSTOM_V1',
          broadcastStartHour: body.broadcastStartHour,
          broadcastQuietHour: body.broadcastQuietHour,
          broadcastIntervalHours,
          broadcastScheduleEffectiveAt: new Date().toISOString(),
          sendMinute: 6,
          endpointSha256,
          updatedAt: new Date().toISOString(),
        })
        persistWeComSecrets()
        persistWeComConfigs()
        json(response, 200, { data: weComConfigFor(hotelId) })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/wecom-manual-replay-deliveries'
      ) {
        const result = await runWeComManualReplay({
          hotelId,
          body: await readBody(request),
        })
        auditSecurityEvent({
          action: 'WECOM_MANUAL_REPLAY',
          outcome: result.failedTemplates.length > 0 ? 'BLOCKED' : 'SUCCEEDED',
          request,
          principal: requestPrincipal,
          hotelId,
          reasonCode:
            result.failedTemplates[0]?.reasonCode
            ?? 'MANUAL_REPLAY_LATEST_COMPLETE',
        })
        json(response, 200, { data: result })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/wecom-hot-selling-retry-deliveries'
      ) {
        const result = await runHotSellingRetry({
          hotelId,
          body: await readBody(request),
        })
        auditSecurityEvent({
          action: 'WECOM_HOT_SELLING_RETRY',
          outcome:
            result.overallStatus === 'DELIVERED'
            || result.overallStatus === 'SKIPPED'
              ? 'SUCCEEDED'
              : 'BLOCKED',
          request,
          principal: requestPrincipal,
          hotelId,
          reasonCode:
            result.skippedReasonCode
            ?? result.delivery?.reasonCode
            ?? 'WECOM_HOT_SELLING_RETRY_COMPLETE',
        })
        json(response, 200, { data: result })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/wecom-manager-p1-test-deliveries'
      ) {
        const body = await readBody(request)
        if (
          !body
          || typeof body !== 'object'
          || Array.isArray(body)
          || Object.keys(body).sort().join(',')
            !== 'confirmRealWeComSend,expectedBotIdFingerprint,reasonCode'
          || body.reasonCode !== 'SEND_WECOM_MANAGER_P1_TEST'
          || body.confirmRealWeComSend !== true
        ) {
          throw new Error('WECOM_MANAGER_P1_TEST_CONFIRMATION_REQUIRED')
        }
        const botStatus = weComRepairBotStatusForHotel(hotelId)
        if (
          typeof body.expectedBotIdFingerprint !== 'string'
          || body.expectedBotIdFingerprint !== botStatus.botIdFingerprint
        ) {
          throw new Error('WECOM_MANAGER_P1_TEST_BOT_CHANGED')
        }
        const result = await deliverWeComManagerP1Test({ hotel: selected })
        json(response, 200, { data: result })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/wecom-test-suite-deliveries'
      ) {
        const body = await readBody(request)
        if (
          !body
          || typeof body !== 'object'
          || Array.isArray(body)
          || Object.keys(body).sort().join(',')
            !== 'confirmRealWeComSend,expectedEndpointSha256,reasonCode'
          || body.reasonCode !== 'SEND_WECOM_UAT_TEST_SUITE'
          || body.confirmRealWeComSend !== true
        ) {
          throw new Error('WECOM_TEST_SUITE_CONFIRMATION_REQUIRED')
        }
        const config = weComConfigFor(hotelId)
        if (!config.webhookConfigured) {
          throw new Error('WECOM_DELIVERY_NOT_CONFIGURED')
        }
        if (
          typeof body.expectedEndpointSha256 !== 'string'
          || body.expectedEndpointSha256 !== config.endpointSha256
        ) {
          throw new Error('WECOM_TEST_SUITE_ENDPOINT_CHANGED')
        }
        const zhuzheRealtime = isZhuzhe016ShadowScope(selected)
        const collection = zhuzheRealtime ? null : await collectLiveFor(hotelId, {
          publishSnapshot: false,
        })
        const snapshot = zhuzheRealtime
          ? zhuzhe016BroadcastSnapshotFor(selected)
          : collection.snapshot
        if (!snapshot) throw new Error('WECOM_ZHUZHE_LIVE_REPORT_NOT_READY')
        const suiteId = randomUUID()
        const deliveries = []
        const failedTemplates = []
        const suitePlan = zhuzheRealtime ? {
          requestedTemplateCount: 2,
          templates: [{
            templateCode: 'TODAY_REVENUE',
            deliveryType: 'TODAY_REVENUE_TEST',
            messagePrefix: '测试消息',
            payloadFactory: createZhuzhe016WeComPayloads,
          }, ...(snapshot.futureSnapshot ? [{
            templateCode: 'FUTURE_14D',
            deliveryType: 'FUTURE_14D_TEST',
            messagePrefix: '测试消息',
            payloadFactory: createZhuzhe016FutureWeComPayloads,
            snapshot: snapshot.futureSnapshot,
          }] : [])],
          skippedTemplates: snapshot.futureSnapshot ? [] : [{
            templateCode: 'FUTURE_14D',
            reasonCode: 'FUTURE_BOOKING_SNAPSHOT_REQUIRED',
          }],
        } : createWeComTestSuitePlan({ hotelId, snapshot })
        const deliverTemplate = async (templateCode, task) => {
          try {
            deliveries.push(await task())
          } catch (error) {
            failedTemplates.push({
              templateCode,
              reasonCode:
                typeof error?.message === 'string'
                  ? error.message
                  : 'WECOM_TEMPLATE_DELIVERY_FAILED',
            })
          }
        }

        for (const template of suitePlan.templates) {
          await deliverTemplate(template.templateCode, () =>
            deliverWeComSnapshot({
              hotelId,
              snapshot: template.snapshot ?? snapshot,
              messageKey:
                `${hotelId}:TEST_SUITE:${suiteId}:${template.templateCode}`,
              messagePrefix: template.messagePrefix,
              deliveryType: template.deliveryType,
              allowDisabled: true,
              payloadFactory: template.payloadFactory,
            }))
        }

        json(response, 200, {
          data: {
            collectionRun: collection ? {
              ...collection.run,
              monitor: collection.monitor,
            } : null,
            requestedTemplateCount: suitePlan.requestedTemplateCount,
            deliveries,
            skippedTemplates: suitePlan.skippedTemplates,
            failedTemplates,
          },
        })
        return
      }
      if (
        request.method === 'POST'
        && (
          suffix === '/wecom-test-deliveries'
          || suffix === '/wecom-future-test-deliveries'
        )
      ) {
        await readBody(request)
        throw new Error('WECOM_LEGACY_TEST_ENDPOINT_DISABLED')
      }
      if (request.method === 'GET' && suffix === '/monitor') {
        const monitor = liveMonitorFor(hotelId)
        const data = isZhuzhe016ShadowScope(selected)
          ? { ...monitor, pmsReadOnlyHealth: zhuzhe016ReadOnlyHealthFor(selected) }
          : monitor
        json(response, 200, { data })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/live-collection-runs'
      ) {
        const body = await readBody(request)
        const forecastConfirmation = body?.reasonCode === 'VERIFY_BIEYANGHONG_FORECAST' ? body : null
        const result = await collectLiveFor(hotelId, { forecastConfirmation })
        json(response, 200, {
          data: {
            ...result.run,
            monitor: result.monitor,
            otaRefreshes: result.otaRefreshes,
          },
        })
        return
      }
      if (request.method === 'GET' && suffix === '/briefs') {
        const brief = briefFor(hotelId)
        const forecast = isZhuzhe016ShadowScope(selected) || isZhuzheCloudHotel(selected) ? briefFor(hotelId, { forecast: true }) : null
        json(response, 200, { data: [brief, forecast].filter(Boolean) })
        return
      }
      if (request.method === 'GET' && suffix === '/incidents') {
        const pmsIncident = currentPmsRepairIncidentForHotel(selected)
        json(response, 200, { data: pmsIncident ? [pmsIncident] : [] })
        return
      }
      if (request.method === 'GET' && suffix === '/outbox-preview') {
        assertWeComDeliveryLedgerReady()
        const hotelDeliveries = [...weComDeliveriesByKey.values()]
          .filter((delivery) => delivery.hotelId === hotelId)
        const retriedDeliveryIds = new Set(
          hotelDeliveries
            .map((delivery) => delivery.retrySourceDeliveryId)
            .filter((deliveryId) => typeof deliveryId === 'string'),
        )
        const deliveries = hotelDeliveries
          .sort((left, right) =>
            String(right.attemptedAt)
              .localeCompare(String(left.attemptedAt)))
          .slice(0, 20)
        json(response, 200, {
          data: deliveries.map((delivery) => {
            const failure = preciseWeComDeliveryFailure(delivery)
            return {
              eventId: delivery.deliveryId,
              messageKey: delivery.messageKey,
              messageType: delivery.deliveryType
                ?? (
                  delivery.messageKey.includes(':TEST:')
                    ? 'WECOM_CHANNEL_TEST'
                    : 'HOURLY_REVENUE_BRIEF'
                ),
              createdAt: delivery.attemptedAt,
              deliveryBlocked: delivery.deliveryStatus !== 'DELIVERED',
              deliveryStatus: delivery.deliveryStatus,
              reasonCode:
                delivery.deliveryStatus === 'DELIVERED'
                  ? delivery.reasonCode
                  : failure.reasonCode,
              httpStatus: failure.httpStatus,
              weComCode: failure.weComCode,
              networkAttempted: failure.networkAttempted,
              partCount: Number.isInteger(delivery.partCount)
                ? delivery.partCount
                : 0,
              deliveredPartCount:
                Number.isInteger(delivery.deliveredPartCount)
                  ? delivery.deliveredPartCount
                  : 0,
              retryEligible:
                hotSellingRetryDecision(delivery) === 'RETRY_ALLOWED'
                && !retriedDeliveryIds.has(delivery.deliveryId),
              bodyPreview: delivery.bodyPreview,
            }
          }),
        })
        return
      }
      if (request.method === 'GET' && suffix === '/connector-onboarding') {
        json(response, 200, { data: [] })
        return
      }
      if (
        request.method === 'GET'
        && suffix === '/connector-contract-admissions'
      ) {
        json(response, 200, { data: [] })
        return
      }
      if (
        request.method === 'GET'
        && suffix.includes('/browser-authorization-attempts')
      ) {
        json(response, 200, { data: null })
        return
      }
      if (
        request.method === 'POST'
        && suffix === '/simulation-runs'
      ) {
        const body = await readBody(request)
        const runId = randomUUID()
        const run = {
          runId,
          scenarioCode: body.scenarioCode ?? 'BASELINE',
          status: 'SUCCEEDED',
          fixedClockAt: '2026-07-25T18:00:00+08:00',
          scheduledFor: '2026-07-25T18:00:00+08:00',
          startedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
          briefId: briefFor(hotelId).briefId,
          incidentIds: ['81000000-0000-4000-8000-000000000001'],
          rowVersion: 1,
        }
        simulationRuns.set(runId, run)
        json(response, 200, {
          data: {
            commandId: randomUUID(),
            resourceId: runId,
            resultingRowVersion: 1,
            replayed: false,
          },
        })
        return
      }
      const runMatch = suffix.match(/^\/simulation-runs\/([^/]+)$/)
      if (request.method === 'GET' && runMatch) {
        const run = simulationRuns.get(decodeURIComponent(runMatch[1]))
        if (!run) {
          json(response, 404, { code: 'REVIEW_RUN_NOT_FOUND' })
          return
        }
        json(response, 200, { data: run })
        return
      }
      if (request.method === 'POST') {
        await readBody(request)
        const resourceId =
          decodeURIComponent(suffix.split('/').filter(Boolean).at(-1) ?? '')
          || randomUUID()
        json(response, 200, {
          data: {
            commandId: randomUUID(),
            resourceId,
            resultingRowVersion: 2,
            replayed: false,
          },
        })
        return
      }
    }

    json(response, 404, { code: 'REVIEW_ROUTE_NOT_FOUND' })
  } catch (error) {
    const code =
      error instanceof SyntaxError
        ? 'REVIEW_REQUEST_JSON_INVALID'
        : error?.message === 'REQUEST_TOO_LARGE'
          ? 'REVIEW_REQUEST_TOO_LARGE'
          : error?.message === 'BUSINESS_DAY_UNCONFIRMED'
            ? 'BUSINESS_DAY_UNCONFIRMED'
            : error?.message === 'BUSINESS_DAY_CONTROL_INVALID'
              ? 'BUSINESS_DAY_CONTROL_INVALID'
           : error?.message === 'HOT_SELLING_ROOM_TYPES_INVALID'
                 ? 'HOT_SELLING_ROOM_TYPES_INVALID'
             : error?.message === 'HOT_SELLING_ROOM_TYPES_PERSIST_FAILED'
               ? 'HOT_SELLING_ROOM_TYPES_PERSIST_FAILED'
                : typeof error?.message === 'string'
                  && (
                    error.message.startsWith('SIMULATION_')
                    || error.message.startsWith('HOTEL_DELETE_')
                    || error.message.startsWith('HOTEL_NAME_')
                    || error.message === 'REVIEW_HOTEL_NOT_FOUND'
                    || error.message === 'PMS_ADAPTER_NOT_READY'
                    || error.message.startsWith('PMS_SYSTEM_')
                    || error.message.startsWith('PMS_FORECAST_SETUP_')
                    || error.message === 'PMS_SESSION_REAUTH_REQUIRED'
                    || error.message === 'PMS_FUTURE_DATA_NOT_READY'
                    || error.message.startsWith('PMS_LOGIN_')
                    || error.message.startsWith('PMS_VENDOR_')
                    || error.message.startsWith('GOLDEN_SWAN_')
                    || error.message.startsWith('ZHUZHE_CLOUD_')
                    || error.message.startsWith('PMS_BUSINESS_DATE_')
                    || error.message.startsWith('PMS_COOKIE_')
                    || error.message.startsWith('REPORT_SOURCE_')
                    || error.message.startsWith('WECOM_')
                    || error.message.startsWith('LIVE_')
                    || error.message.startsWith('FUTURE_')
                    || error.message.startsWith('OTA_')
                    || error.message.startsWith('ROOM_TYPE_')
                    || error.message.startsWith('LUOPAN_')
                    || error.message.startsWith('BIEYANGHONG_')
                    || error.message.startsWith('YILIAN_')
                    || error.message.startsWith('TRUSTED_DEVICE_')
                    || error.message.startsWith('REVIEW_AUTH_')
                    || error.message.startsWith('OCCUPANCY_')
                  )
                    ? error.message
           : 'REVIEW_API_FAILED_CLOSED'
    json(
      response,
      code === 'REVIEW_HOTEL_NOT_FOUND' ? 404 : [
        'OCCUPANCY_TARGET_VERSION_CONFLICT',
        'HOTEL_DELETE_VERSION_CONFLICT',
        'HOTEL_DELETE_BUSY',
        'HOTEL_NAME_VERSION_CONFLICT',
        'HOTEL_NAME_BUSY',
        'PMS_SYSTEM_VERSION_CONFLICT',
        'PMS_SYSTEM_CHANGE_BUSY',
        'PMS_FORECAST_SETUP_BUSY',
        'PMS_FORECAST_SETUP_VERSION_CONFLICT',
        'PMS_SYSTEM_SNAPSHOT_OBSOLETE',
        'PMS_FUTURE_DATA_NOT_READY',
        'BIEYANGHONG_INITIAL_BINDING_NOT_ALLOWED',
        'BIEYANGHONG_INITIAL_BINDING_VERSION_CONFLICT',
        'BIEYANGHONG_STORE_ALREADY_BOUND',
        'ROOM_TYPE_CONFIGURATION_VERSION_CONFLICT',
        'OTA_SOURCE_VERSION_CONFLICT',
        'OTA_SOURCE_CHANGED_DURING_REFRESH',
        'WECOM_REPAIR_BOT_CONFIG_VERSION_CONFLICT',
        'WECOM_MANUAL_REPLAY_AUTHORITATIVE_SNAPSHOT_REQUIRED',
        'WECOM_MANUAL_REPLAY_COMPLETE_SNAPSHOT_REQUIRED',
        'WECOM_MANUAL_REPLAY_LATEST_SNAPSHOT_CHANGED',
        'WECOM_MANUAL_REPLAY_SNAPSHOT_REQUIRED',
        'WECOM_ZHUZHE_LIVE_REPORT_NOT_READY',
      ].includes(code)
        ? 409
        : ['WECOM_DELIVERY_LEDGER_UNAVAILABLE', 'PMS_SYSTEM_CHANGE_RECOVERY_REQUIRED', 'HOTEL_NAME_PERSIST_FAILED'].includes(code)
          ? 503
        : [
          'HOTEL_DELETE_PERSIST_FAILED',
          'OCCUPANCY_TARGET_PERSIST_FAILED',
          'OCCUPANCY_TARGET_STORE_UNAVAILABLE',
          'HOT_SELLING_ROOM_TYPES_PERSIST_FAILED',
          'WECOM_REPAIR_BOT_CONFIG_PERSIST_FAILED',
          'PMS_SYSTEM_CHANGE_PERSIST_FAILED',
          'PMS_LOGIN_CONFIG_PERSIST_FAILED',
          'PMS_COOKIE_PERSIST_FAILED',
        ].includes(code)
          ? 500
          : 400,
      { code },
    )
  }
})

const rejectBieyanghongVncUpgrade = (socket, status = '401 Unauthorized') => {
  if (!socket.destroyed) {
    socket.end(
      `HTTP/1.1 ${status}\r\nConnection: close\r\n`
      + `Content-Length: 0\r\nCache-Control: no-store\r\n\r\n`,
    )
  }
}

const bieyanghongVncUpgradeOriginValid = (request) => {
  if (!bieyanghongRepairPublicBaseUrl) return false
  try {
    const expected = new URL(bieyanghongRepairPublicBaseUrl)
    const origin = new URL(String(request.headers.origin ?? ''))
    const hostHeader = String(request.headers.host ?? '').toLowerCase()
    return origin.origin === expected.origin
      && hostHeader === expected.host.toLowerCase()
  } catch {
    return false
  }
}

server.on('upgrade', (request, socket, head) => {
  let url
  try {
    url = new URL(request.url ?? '/', `http://${host}:${port}`)
  } catch {
    rejectBieyanghongVncUpgrade(socket, '400 Bad Request')
    return
  }
  if (
    url.pathname !== BIEYANGHONG_VNC_COOKIE_PATH
    || url.search
    || !bieyanghongVncUpgradeOriginValid(request)
  ) {
    rejectBieyanghongVncUpgrade(socket, '404 Not Found')
    return
  }
  const websocketKey = String(request.headers['sec-websocket-key'] ?? '')
  const websocketVersion = String(
    request.headers['sec-websocket-version'] ?? '',
  )
  const protocol = String(request.headers['sec-websocket-protocol'] ?? '')
  let decodedKey = null
  try {
    decodedKey = Buffer.from(websocketKey, 'base64')
  } catch {
    decodedKey = null
  }
  if (
    request.method !== 'GET'
    || String(request.headers.upgrade ?? '').toLowerCase() !== 'websocket'
    || !String(request.headers.connection ?? '').toLowerCase()
      .split(',')
      .map((value) => value.trim())
      .includes('upgrade')
    || websocketVersion !== '13'
    || decodedKey?.length !== 16
    || websocketKey.length > 64
    || (
      protocol
      && !['binary', 'base64'].includes(protocol)
    )
  ) {
    rejectBieyanghongVncUpgrade(socket, '400 Bad Request')
    return
  }
  let match
  try {
    match = bieyanghongVncHandleForRequest(request)
  } catch {
    rejectBieyanghongVncUpgrade(socket)
    return
  }
  const { handle } = match
  if (handle.vncViewerConnected || handle.vncSocket) {
    rejectBieyanghongVncUpgrade(socket, '409 Conflict')
    return
  }
  if (handle.vncConnectionsUsed >= 3) {
    rejectBieyanghongVncUpgrade(socket, '429 Too Many Requests')
    return
  }
  const targetPort = handle.login.remoteDesktop.webSocketPort
  const expectedTargetPort = Number.parseInt(
    String(bieyanghongRemoteDesktopConfig.webSocketPort ?? ''),
    10,
  )
  const upstreamAuthorization =
    handle.login.remoteDesktop.webSocketAuthorization
  if (
    !Number.isInteger(targetPort)
    || targetPort !== expectedTargetPort
    || targetPort < 1024
    || targetPort > 65535
    || typeof upstreamAuthorization !== 'string'
    || !/^Basic [A-Za-z0-9+/]{40,256}={0,2}$/u.test(upstreamAuthorization)
  ) {
    rejectBieyanghongVncUpgrade(socket)
    return
  }

  handle.vncViewerConnected = true
  handle.vncConnectionsUsed += 1
  handle.vncSocket = socket
  socket.pause()
  const upstream = createConnection({ host: '127.0.0.1', port: targetPort })
  let released = false
  let upstreamConnected = false
  const release = () => {
    if (released) return
    released = true
    upstream.destroy()
    releaseBieyanghongVncViewer(handle, socket)
  }
  socket.once('error', release)
  socket.once('close', release)
  upstream.once('error', () => {
    if (!upstreamConnected && !socket.destroyed) {
      rejectBieyanghongVncUpgrade(socket, '502 Bad Gateway')
    }
    release()
  })
  upstream.setTimeout(5_000, () => {
    if (!socket.destroyed) {
      rejectBieyanghongVncUpgrade(socket, '504 Gateway Timeout')
    }
    release()
  })
  upstream.once('connect', () => {
    upstreamConnected = true
    upstream.setTimeout(0)
    const lines = [
      'GET /websockify HTTP/1.1',
      `Host: 127.0.0.1:${targetPort}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${websocketKey}`,
      'Sec-WebSocket-Version: 13',
      `Authorization: ${upstreamAuthorization}`,
    ]
    if (protocol) lines.push(`Sec-WebSocket-Protocol: ${protocol}`)
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`)
    if (head?.length) upstream.write(head)
    socket.pipe(upstream)
    upstream.pipe(socket)
    socket.resume()
  })
})

const scheduledForecastSetupTick = createBieyanghongForecastSetupScheduler({
  enabled: () => automaticHourlyCollectionEnabled,
  hotels: () => hotels,
  eligible: hotel => {
    if (!bieyanghongForecastSetupCandidate(hotel, reportSourcesByHotel.get(hotel.hotelId))) return false
    try { return bieyanghongStoreBindingFor(hotel.hotelId).status === 'BOUND'
      && reportSourcesByHotel.get(hotel.hotelId).every(source => Boolean(secretsForHotel(hotel.hotelId)[source.sourceId])) } catch { return false }
  },
  fingerprint: hotel => createHash('sha256').update(JSON.stringify({ changedAt: hotel.pmsChangedAt,
    rowVersion: hotel.rowVersion, sources: reportSourcesByHotel.get(hotel.hotelId),
    cookieEpochs: Object.entries(secretsForHotel(hotel.hotelId)).map(([sourceId, record]) => [sourceId, record.updatedAt]),
  })).digest('hex'),
  busy: hotel => liveCollectionLocks.has(hotel.hotelId) || liveCollectionLocks.has(`${hotel.hotelId}:ISOLATED_NON_PUBLISHING`)
    || pmsCookieValidationLocks.has(hotel.hotelId) || activeBieyanghongRepairsByHotel.has(hotel.hotelId)
    || pmsSystemChangeBlockedHotelIds.has(hotel.hotelId),
  collect: hotel => collectLiveFor(hotel.hotelId, { otaRefreshDueOnly: true, forecastRepairOnly: true }),
  onFailure: (hotel, reasonCode) => process.stdout.write(`${JSON.stringify({ event: 'PMS_ROOM_FORECAST_AUTOCONFIG',
    hotelId: hotel.hotelId, status: 'NOT_READY', reasonCode })}\n`),
})

server.listen(port, host, () => {
  // Binding approvals must work even when scheduled PMS collection is disabled.
  const approvalTimer = setInterval(flushRepairApprovals, 5_000)
  approvalTimer.unref()
  process.stdout.write(
    `${JSON.stringify({
      status: 'READY',
      mode: runtimeMode,
      url: `http://${host}:${port}`,
    })}\n`,
  )
  const runScheduledTasks = () => {
    if (existsSync(deploymentSchedulerPausePath)) return
    if (!directoryNamesSyncing && directoryReadDue(weComRepairBotCredentials?.directoryRead)
      && weComRepairBotCredentials.directoryRead.corpId === weComRepairBotCredentials.directorySync?.corpId) {
      void syncRepairDirectoryNames().catch(() => {})
    }
    void scheduledLuopanRecoveryTick()
    void scheduledYilianRecoveryTick()
    scheduledYilianWeComCardOperationTick()
    void scheduledYilianWeComResultTick()
    void scheduledCollectionTick()
    void hourlyForecastPilot.tick()
    if (forecastAutomatic) void forecastBrowseTrial.tick()
    void scheduledForecastSetupTick()
    void scheduledOtaSourceTick()
    void scheduledCircleTick().catch(() => process.stderr.write('CTRIP_CIRCLE_TICK_FAILED\n'))
    scheduledAnalyticsRetentionTick()
    void operations.tick().catch(() => process.stderr.write('OPERATIONS_TICK_UNAVAILABLE\n'))
    void scheduledWeComDeliveryTick()
    void scheduledFutureBookingDeliveryTick()
    void scheduledHotSellingDeliveryWorkflowTick()
    void scheduledBriefingAuditTick()
    void scheduledPmsRepairAlertTick()
  }
  const scheduler = setInterval(runScheduledTasks, 30_000)
  scheduler.unref()
  const initialScheduler = setTimeout(runScheduledTasks, 2_000)
  initialScheduler.unref()
})

let shuttingDown = false
const shutdown = async () => {
  if (shuttingDown) return
  shuttingDown = true
  const forcedExit = setTimeout(() => process.exit(0), 2_000)
  const serverClosed = new Promise((resolveClose) => {
    server.close(resolveClose)
  })
  weComRepairBotRuntime?.disconnect()
  const closeOperations = []
  for (const handle of activeLuopanRepairsByHotel.values()) {
    closeOperations.push(handle.login?.close().catch(() => {}))
  }
  for (const handle of activeBieyanghongRepairsByHotel.values()) {
    revokeBieyanghongVncSession(handle)
    closeOperations.push(handle.login?.close().catch(() => {}))
  }
  for (const handle of otaControlledLoginLocks.values()) {
    handle.abortController.abort()
    closeOperations.push(handle.promise)
  }
  for (const cleanup of otaControlledLoginCleanupLocks.values()) {
    closeOperations.push(cleanup)
  }
  for (const active of activeOtaControlledLoginAttempts.values()) {
    clearTimeout(active.expiryTimer)
    closeOperations.push(active.login?.close().catch(() => {}))
  }
  activeOtaControlledLoginAttempts.clear()
  await Promise.allSettled(closeOperations.filter(Boolean))
  await serverClosed
  clearTimeout(forcedExit)
  process.exit(0)
}

process.once('SIGINT', () => { void shutdown() })
process.once('SIGTERM', () => { void shutdown() })
