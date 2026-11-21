import { createHash } from 'node:crypto'
import { isBriefDeliveryTimeForConfig, shanghaiScheduleParts } from './report-schedule.mjs'
import { hourlyDeliveryMessageKey } from './wecom/src/hourly-delivery-candidates.mjs'
import { assertZhuzhe016Pilot } from './zhuzhe-cloud-shadow-collector.mjs'

const SOURCE = 'ZHUZHE_016_REALTIME'
const HOURLY_SUFFIX = 'HOURLY_UAT_V1'
const MAX_AGE_MS = 3 * 60 * 60_000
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

export const zhuzhe016WeComSnapshot = (status, hotel, now = new Date()) => {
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
    ? { sellableRooms: roomstate.sellableRooms, observedAt: roomstate.observedAt }
    : null

  const snapshot = {
    source: SOURCE, sourceSystem: hotel.pmsSystemCode,
    tenantId: hotel.tenantId, hotelId: hotel.hotelId, hotelCode: hotel.hotelCode,
    vendorHotelCode: status.vendorHotelCode,
    businessDate: report.businessDate, observedAt: report.observedAt,
    metrics, roomstate: inventory,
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
  const lines = [
    hotelName + '｜今日收益分析｜' + description,
    '营业日 ' + snapshot.businessDate + '｜采集 ' + displayTime(snapshot.observedAt) + '（北京时间）',
    '预计房费 ' + metrics.estimatedRoomRevenue + ' 元｜预计房晚 ' + metrics.estimatedRoomNights + ' 间夜',
    '出租率 ' + metrics.occupancyRate + '%｜平均房价（ADR） ' + metrics.avgDailyRate + ' 元',
    'RevPAR ' + metrics.revpar + ' 元',
  ]
  const roomstate = snapshot.roomstate
  if (Number.isSafeInteger(roomstate?.sellableRooms) && roomstate.sellableRooms >= 0
    && Number.isFinite(isoMs(roomstate.observedAt))) {
    lines.push('剩余可售 ' + roomstate.sellableRooms + ' 间｜房态采集 ' + displayTime(roomstate.observedAt))
  }
  lines.push('来源：住哲 PMS 实时经营报表')
  return [{ msgtype: 'text', text: { content: lines.join('\n'), mentioned_list: [] } }]
}

export const selectZhuzhe016WeComScheduledCandidate = ({
  hotel, snapshot, now, config, processStartedAt, deliveredMessageKeys,
}) => {
  if (!isPilotSnapshot(snapshot, hotel) || config?.webhookConfigured !== true
    || !(now instanceof Date) || !Number.isFinite(now.getTime())
    || !isBriefDeliveryTimeForConfig(now, 6, config)) return null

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
    messageKeySuffix: HOURLY_SUFFIX,
  })
  if (!messageKey) return null

  for (const key of deliveredMessageKeys ?? []) {
    const [hotelId, , hour, suffix, ...rest] = String(key).split(':')
    if (rest.length === 0 && hotelId === hotel.hotelId && hour === snapshotHour
      && suffix === HOURLY_SUFFIX) return null
  }
  return { snapshot, snapshotHour, messageKey }
}

