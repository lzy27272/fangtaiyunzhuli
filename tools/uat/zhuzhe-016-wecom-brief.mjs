import { createHash } from 'node:crypto'
import {
  briefingCycleStartForConfig,
  isBriefDeliveryTimeForConfig,
  pmsCollectionSlotFor,
  shanghaiScheduleParts,
} from './report-schedule.mjs'
import { hourlyDeliveryMessageKey } from './wecom/src/hourly-delivery-candidates.mjs'
import { createTodayRevenueWeComPayload } from './wecom/src/report-monitor-brief.mjs'
import { assertZhuzhe016Pilot } from './zhuzhe-cloud-shadow-collector.mjs'
import { summarizeZhuzhe016OrderActivity } from './zhuzhe-016-order-activity.mjs'
import { zhuzhe016OrderBriefLines } from './zhuzhe-016-wecom-orders.mjs'

const SOURCE = 'ZHUZHE_016_REALTIME'
const HOURLY_SUFFIX = 'HOURLY_UAT_V1'
const MAX_AGE_MS = 3 * 60 * 60_000
const MAX_HOURLY_BASELINE_AGE_MS = 135 * 60_000
const DAY_MS = 86_400_000
const METRIC_KEYS = ['estimatedRoomRevenue', 'estimatedRoomNights', 'avgDailyRate', 'occupancyRate', 'revpar']

const isPilot = (hotel, vendorHotelCode) => {
  try {
    assertZhuzhe016Pilot(hotel, vendorHotelCode)
    return true
  } catch {
    return false
  }
}

const sameStore = (record, scope) =>
  record?.tenantId === scope.tenantId
  && record?.hotelId === scope.hotelId
  && record?.hotelCode === scope.hotelCode
  && record?.vendorHotelCode === scope.vendorHotelCode

const isoMs = value => {
  if (typeof value !== 'string') return Number.NaN
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value
    ? date.getTime() : Number.NaN
}

const freshAt = (report, nowMs, pmsChangedAtMs) => {
  const observedAtMs = isoMs(report?.observedAt)
  return report?.stale !== true
    && observedAtMs >= pmsChangedAtMs
    && observedAtMs <= nowMs
    && nowMs - observedAtMs <= MAX_AGE_MS
    ? observedAtMs : Number.NaN
}

const hasCurrentFailure = (failure, observedAtMs) => {
  if (!failure) return false
  const failureAtMs = isoMs(failure.at)
  return !Number.isFinite(failureAtMs) || failureAtMs >= observedAtMs
}

const verifiedMetrics = metrics =>
  METRIC_KEYS.every(key => typeof metrics?.[key] === 'string'
    && /^(?:0|[1-9]\d{0,8})(?:\.\d{1,4})?$/u.test(metrics[key]))
    ? Object.fromEntries(METRIC_KEYS.map(key => [key, metrics[key]]))
    : null

const isPilotSnapshot = (snapshot, hotel) =>
  snapshot?.source === SOURCE
  && snapshot.sourceSystem === hotel?.pmsSystemCode
  && isPilot(hotel, snapshot.vendorHotelCode)
  && sameStore(snapshot, { ...hotel, vendorHotelCode: snapshot.vendorHotelCode })

const collectionRunIdFor = snapshot => {
  // The same visible data always reproduces the same preview/replay identifier.
  const hash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex').slice(0, 32)
  const chunks = [hash.slice(0, 8), hash.slice(8, 12), '8' + hash.slice(13, 16),
    '8' + hash.slice(17, 20), hash.slice(20)]
  return chunks.join('-')
}

const forecastChanges = (roomstate, history, pmsChangedAtMs, config) => {
  const observed = new Date(roomstate.observedAt)
  const observedMs = observed.getTime()
  const cycleStartMs = Date.parse(briefingCycleStartForConfig(observed, config))
  const previousDay = new Date(Date.parse(`${roomstate.reportDate}T00:00:00Z`) - DAY_MS)
    .toISOString().slice(0, 10)
  const prior = [...(history ?? [])].reverse().filter(entry => {
    const seenMs = isoMs(entry.observedAt)
    return seenMs >= pmsChangedAtMs && seenMs < observedMs
  })
  const hourly = prior.find(entry => observedMs - Date.parse(entry.observedAt) <= MAX_HOURLY_BASELINE_AGE_MS
    && pmsCollectionSlotFor(new Date(entry.observedAt)) !== null)
  const cumulative = prior.find(entry => Date.parse(entry.observedAt) < cycleStartMs
    && pmsCollectionSlotFor(new Date(entry.observedAt)) !== null)
  const yesterday = prior.find(entry => entry.reportDate === previousDay)
  const difference = (row, baseline) => {
    if (!baseline) return null
    const offset = (Date.parse(`${row.stayDate}T00:00:00Z`) - Date.parse(`${baseline.reportDate}T00:00:00Z`))
      / DAY_MS
    const booked = baseline.bookedRooms[offset]
    return Number.isSafeInteger(booked) ? row.bookedRooms - booked : null
  }
  return {
    baselines: {
      hourlyBaselineAt: hourly?.observedAt ?? null,
      cumulativeBaselineAt: cumulative?.observedAt ?? null,
      previousDayEndAt: yesterday?.observedAt ?? null,
    },
    rows: roomstate.forecast.slice(0, 15).map(row => ({
      ...row,
      hourlyNetRoomNights: difference(row, hourly),
      cumulativeNetRoomNights: difference(row, cumulative),
      previousDayNetRoomNights: difference(row, yesterday),
    })),
  }
}

export const zhuzhe016WeComForecastSnapshot = (status, hotel, now = new Date(), config = {}) => {
  if (status?.state !== 'SHADOW_ONLY'
    || !isPilot(hotel, status.vendorHotelCode)
    || !sameStore(status, { ...hotel, vendorHotelCode: status.vendorHotelCode })
    || !(now instanceof Date) || !Number.isFinite(now.getTime())) return null

  const roomstate = status.roomstate
  const { dateKey } = shanghaiScheduleParts(now)
  if (!sameStore(roomstate, status)
    || roomstate.state !== 'SHADOW_ROOMSTATE_ONLY'
    || roomstate.reportDate !== dateKey
    || !Array.isArray(roomstate.forecast)
    || roomstate.forecast.length < 15 || roomstate.forecast.length > 17) return null
  const pmsChangedAtMs = hotel.pmsChangedAt == null ? 0 : Date.parse(hotel.pmsChangedAt)
  const observedAtMs = freshAt(roomstate, now.getTime(), pmsChangedAtMs)
  if (!Number.isFinite(observedAtMs)
    || hasCurrentFailure(status.failures?.roomstate, observedAtMs)) return null

  const snapshot = {
    source: SOURCE, sourceSystem: hotel.pmsSystemCode,
    tenantId: hotel.tenantId, hotelId: hotel.hotelId, hotelCode: hotel.hotelCode,
    vendorHotelCode: status.vendorHotelCode,
    businessDate: roomstate.reportDate, observedAt: roomstate.observedAt,
    futureRoomstate: {
      physicalRooms: roomstate.physicalRooms,
      ...forecastChanges(roomstate, status.forecastHistory, pmsChangedAtMs, config),
    },
  }
  return { ...snapshot, collectionRunId: collectionRunIdFor(snapshot) }
}

export const zhuzhe016WeComSnapshot = (status, hotel, now = new Date(), config = {}) => {
  if (status?.state !== 'SHADOW_ONLY'
    || !isPilot(hotel, status.vendorHotelCode)
    || !sameStore(status, { ...hotel, vendorHotelCode: status.vendorHotelCode })
    || !(now instanceof Date) || !Number.isFinite(now.getTime())) return null

  const nowMs = now.getTime()
  const pmsChangedAtMs = hotel.pmsChangedAt == null ? 0 : Date.parse(hotel.pmsChangedAt)
  const report = status.liveKpi
  const reportAtMs = freshAt(report, nowMs, pmsChangedAtMs)
  const metrics = verifiedMetrics(report?.metrics)
  if (!sameStore(report, status) || report.state !== 'SHADOW_LIVE_KPI'
    || !Number.isFinite(reportAtMs) || !metrics
    || hasCurrentFailure(status.failures?.liveKpi, reportAtMs)) return null

  const { dateKey: today } = shanghaiScheduleParts(now)
  const yesterday = new Date(Date.parse(today + 'T00:00:00.000Z') - 86_400_000).toISOString().slice(0, 10)
  const audit = status.nightAudit
  const auditAtMs = freshAt(audit, nowMs, pmsChangedAtMs)
  const auditVerified = sameStore(audit, status)
    && audit.state === 'SHADOW_NIGHT_AUDIT_READ_ONLY'
    && audit.scopeVerified === true && audit.paginationVerified === true
    && Number.isFinite(auditAtMs)
    && !hasCurrentFailure(status.failures?.nightAudit, auditAtMs)

  // The live report was requested with the verified vendor business date. After
  // local midnight, a same-day audit read must corroborate a still-open prior day.
  if (auditVerified && (
    audit.currentBusinessDate > report.businessDate
    || (auditAtMs >= reportAtMs && audit.currentBusinessDate !== report.businessDate)
  )) return null
  if (report.businessDate !== today && (
    report.businessDate !== yesterday
    || !auditVerified || auditAtMs < reportAtMs
    || shanghaiScheduleParts(new Date(auditAtMs)).dateKey !== today
    || audit.currentBusinessDate !== report.businessDate
  )) return null

  const roomstate = status.roomstate
  const roomstateAtMs = freshAt(roomstate, nowMs, pmsChangedAtMs)
  const inventory = sameStore(roomstate, status)
    && roomstate.state === 'SHADOW_ROOMSTATE_ONLY'
    && roomstate.reportDate === report.businessDate
    && Number.isFinite(roomstateAtMs)
    && !hasCurrentFailure(status.failures?.roomstate, roomstateAtMs)
    && Number.isSafeInteger(roomstate.sellableRooms) && roomstate.sellableRooms >= 0
    ? {
        physicalRooms: roomstate.physicalRooms,
        sellableRooms: roomstate.sellableRooms,
        observedAt: roomstate.observedAt,
      }
    : null

  const futureSnapshot = zhuzhe016WeComForecastSnapshot(status, hotel, now, config)
  const orderActivity = summarizeZhuzhe016OrderActivity(status, report, now, pmsChangedAtMs)
  const snapshot = {
    source: SOURCE, sourceSystem: hotel.pmsSystemCode,
    tenantId: hotel.tenantId, hotelId: hotel.hotelId, hotelCode: hotel.hotelCode,
    vendorHotelCode: status.vendorHotelCode,
    businessDate: report.businessDate, observedAt: report.observedAt,
    metrics, roomstate: inventory,
    ...(futureSnapshot ? { futureSnapshot } : {}),
    ...(orderActivity ? { orderActivity } : {}),
  }
  return { ...snapshot, collectionRunId: collectionRunIdFor(snapshot) }
}

const headingText = value => typeof value === 'string'
  ? value.replace(/[\s\u0000-\u001f\u007f-\u009f|｜]+/gu, ' ').trim()
  : ''

const displayTime = observedAt => {
  const { hourKey, minute } = shanghaiScheduleParts(new Date(observedAt))
  return hourKey.replace('T', ' ') + ':' + String(minute).padStart(2, '0')
}

export const createZhuzhe016WeComPayloads = ({ hotel, snapshot, messagePrefix }) => {
  const hotelName = headingText(hotel?.hotelName).slice(0, 40)
  const metrics = verifiedMetrics(snapshot?.metrics)
  if (!isPilotSnapshot(snapshot, hotel) || !hotelName || !metrics
    || !Number.isFinite(isoMs(snapshot.observedAt))
    || !/^\d{4}-\d{2}-\d{2}$/u.test(snapshot.businessDate)) {
    throw new Error('WECOM_ZHUZHE_LIVE_SNAPSHOT_INVALID')
  }

  const prefix = headingText(messagePrefix).slice(0, 11)
  const description = prefix ? '住哲实时·' + prefix : '住哲实时'
  const observedTime = displayTime(snapshot.observedAt)
  const roomstate = snapshot.roomstate
  const sellable = Number.isSafeInteger(roomstate?.sellableRooms)
    && roomstate.sellableRooms >= 0 && Number.isFinite(isoMs(roomstate.observedAt))
    ? `${roomstate.sellableRooms}间` : '待核验'
  const physical = sellable !== '待核验'
    && Number.isSafeInteger(roomstate.physicalRooms) && roomstate.physicalRooms > 0
    ? `${roomstate.physicalRooms}间` : '待核验'
  return [createTodayRevenueWeComPayload({
    title: `${hotelName}｜今日收益分析｜${description}`,
    timing: `⏰截止 ${observedTime.slice(5, 13)}:00｜营业日 ${snapshot.businessDate.slice(5)}`
      + `｜采集 ${observedTime.slice(11)}（北京时间 · 住哲 PMS）`,
    businessDate: snapshot.businessDate,
    pressure: [`可售｜${sellable}｜差额目标｜待配置｜剩余均价｜待配置`],
    progress: [
      '目标任务｜待配置｜目标均价｜待配置',
      `完成指标｜待配置｜售卖进度｜待核验｜出租率｜${metrics.occupancyRate}%`,
    ],
    comparisonPeriod: '小时变化待核验',
    comparison: [
      `预计房费｜¥${metrics.estimatedRoomRevenue}｜ADR｜¥${metrics.avgDailyRate}`,
      `RevPAR｜¥${metrics.revpar}｜预计房晚｜${metrics.estimatedRoomNights}间夜`,
      `实体｜${physical}｜可售｜${sellable}`,
    ],
    judgment: [
      '旺季待配置/目标待配置｜组合｜待核验',
      `价格｜ADR ¥${metrics.avgDailyRate}，目标对比待配置`,
      '时速｜待核验｜分房型库存｜待核验',
      `P1｜待核验｜未来14天房态｜${snapshot.futureSnapshot ? '见远期房态简报' : '待核验'}`,
    ],
    ...zhuzhe016OrderBriefLines(snapshot.orderActivity),
    advice: '待核验经营目标与订单变化后生成。',
  })]
}

export const selectZhuzhe016WeComScheduledCandidate = ({
  hotel, snapshot, now, config, processStartedAt, deliveredMessageKeys,
  sendMinute = 6, messageKeySuffix = HOURLY_SUFFIX,
}) => {
  if (!isPilotSnapshot(snapshot, hotel) || config?.webhookConfigured !== true
    || !(now instanceof Date) || !Number.isFinite(now.getTime())
    || !isBriefDeliveryTimeForConfig(now, sendMinute, config)) return null

  const observedAtMs = isoMs(snapshot.observedAt)
  const processStartedAtMs = new Date(processStartedAt ?? Number.NaN).getTime()
  const scheduleEffectiveAtMs = config.broadcastScheduleEffectiveAt == null
    ? 0 : Date.parse(config.broadcastScheduleEffectiveAt)
  if (!(observedAtMs >= processStartedAtMs && observedAtMs >= scheduleEffectiveAtMs
    && observedAtMs <= now.getTime())) return null

  // The shadow worker writes UTC timestamps. Schedule and dedupe by the same
  // Beijing hour as the existing PMS path, including when the PMS day rolls over.
  const { hourKey: snapshotHour } = shanghaiScheduleParts(new Date(observedAtMs))
  if (snapshotHour !== shanghaiScheduleParts(now).hourKey) return null
  const messageKey = hourlyDeliveryMessageKey({
    hotelId: hotel.hotelId, businessDate: snapshot.businessDate, snapshotHour,
    messageKeySuffix,
  })
  if (!messageKey) return null

  for (const key of deliveredMessageKeys ?? []) {
    const [hotelId, , hour, suffix, ...rest] = String(key).split(':')
    if (rest.length === 0 && hotelId === hotel.hotelId && hour === snapshotHour
      && suffix === messageKeySuffix) return null
  }
  return { snapshot, snapshotHour, messageKey }
}
