import { randomUUID } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { normalizeZhuzhe016CurrentOrders } from './zhuzhe-016-order-activity.mjs'

const SCOPE = Object.freeze({
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016',
  vendorHotelCode: '8061028',
})
const SECTIONS = ['liveKpi', 'roomstate', 'orders', 'businessDaily', 'nightAudit']
const DECIMAL = /^(?:0|[1-9]\d{0,8})(?:\.\d{1,4})?$/u
const FORECAST_MIN_DAYS = 15
const FORECAST_MAX_DAYS = 17
const FORECAST_HISTORY_MAX_AGE_MS = 72 * 60 * 60_000
const FORECAST_HISTORY_MAX_ENTRIES = 144
const STATUS_FILE_MAX_BYTES = 256 * 1024
const DAILY_METRIC_KEYS = [
  'roomNights', 'occupancyRate', 'totalRevenue',
  'roomRevenue', 'avgDailyRate', 'revpar',
]
const LIVE_KPI_KEYS = [
  'estimatedRoomRevenue', 'estimatedRoomNights', 'avgDailyRate', 'occupancyRate', 'revpar',
]
const fail = () => { throw new Error('ZHUZHE_SHADOW_STATUS_INVALID') }
const day = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) fail()
  const parsed = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) fail()
  return value
}
const integer = value => {
  if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000) fail()
  return value
}
const normalizeMetrics = (source, keys) => {
  const metrics = {}
  for (const key of keys) {
    const value = source?.[key]
    if (typeof value !== 'string'
      || !DECIMAL.test(value)) fail()
    metrics[key] = value
  }
  return metrics
}
const observedAt = (value, now) => {
  const parsed = new Date(value)
  if (typeof value !== 'string' || Number.isNaN(parsed.getTime())
    || parsed.toISOString() !== value
    || parsed.getTime() > now.getTime() + 5 * 60_000) fail()
  return value
}
const shanghaiDate = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
})
const todayInChina = now => {
  const fields = Object.fromEntries(shanghaiDate.formatToParts(now)
    .filter(part => part.type !== 'literal').map(part => [part.type, part.value]))
  return `${fields.year}-${fields.month}-${fields.day}`
}
const assertScope = (value, requireVendorCode = true) => {
  if (!value || value.tenantId !== SCOPE.tenantId
    || value.hotelId !== SCOPE.hotelId || value.hotelCode !== SCOPE.hotelCode
    || (requireVendorCode && value.vendorHotelCode !== SCOPE.vendorHotelCode)) fail()
}

const hasForecastWindow = value => Array.isArray(value)
  && value.length >= FORECAST_MIN_DAYS && value.length <= FORECAST_MAX_DAYS

const compactForecastHistory = (history, now) => {
  const oldest = now.getTime() - FORECAST_HISTORY_MAX_AGE_MS
  const hours = new Map()
  for (const entry of history) {
    if (Date.parse(entry.observedAt) < oldest) continue
    // UTC and Beijing clock hours have the same minute boundaries.
    const hour = entry.observedAt.slice(0, 13)
    const retained = hours.get(hour) ?? {}
    retained.latest = entry
    if (Number(entry.observedAt.slice(14, 16)) <= 5) retained.scheduled = entry
    hours.set(hour, retained)
  }
  return [...hours.values()]
    .flatMap(({ scheduled, latest }) => scheduled && scheduled !== latest ? [scheduled, latest] : [latest])
    .slice(-FORECAST_HISTORY_MAX_ENTRIES)
}

const normalizeForecastHistory = (input, roomstate, now) => {
  if (!Array.isArray(input) || input.length > FORECAST_HISTORY_MAX_ENTRIES || !roomstate) fail()
  let previous = ''
  const history = Array.from(input, sample => {
    const at = observedAt(sample?.observedAt, now)
    const timestamp = new Date(at)
    const reportDate = day(sample?.reportDate)
    if (at <= previous || at > roomstate.observedAt || timestamp > now
      || reportDate !== todayInChina(timestamp)
      || !hasForecastWindow(sample.bookedRooms)) fail()
    previous = at
    return { reportDate, observedAt: at, bookedRooms: Array.from(sample.bookedRooms, integer) }
  })
  return compactForecastHistory(history, now)
}

const addForecastHistory = (history, previousRoomstate, roomstate, now) => {
  if (!roomstate) return history
  const samples = new Map(history.map(sample => [sample.observedAt, sample]))
  for (const sample of [previousRoomstate, roomstate]) {
    if (!hasForecastWindow(sample?.forecast)) continue
    assertScope(sample)
    const at = observedAt(sample.observedAt, now)
    const timestamp = new Date(at)
    const { reportDate } = sample
    if (at > roomstate.observedAt || timestamp > now || reportDate !== todayInChina(timestamp)) continue
    samples.set(at, {
      reportDate,
      observedAt: at,
      bookedRooms: Array.from(sample.forecast, row => integer(row?.bookedRooms)),
    })
  }
  return compactForecastHistory([...samples.values()].sort((a, b) => a.observedAt.localeCompare(b.observedAt)), now)
}
export const zhuzhe016ShadowStatusPath = dataPath =>
  dataPath ? join(dirname(dataPath), 'zhuzhe-016-shadow-status.json') : null

export const normalizeZhuzhe016ShadowStatus = (source, now = new Date()) => {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())
    || source?.schemaVersion !== 1) fail()
  assertScope(source)
  const result = {
    schemaVersion: 1,
    tenantId: SCOPE.tenantId,
    hotelId: SCOPE.hotelId,
    hotelCode: SCOPE.hotelCode,
    vendorHotelCode: SCOPE.vendorHotelCode,
    updatedAt: observedAt(source.updatedAt, now),
  }
  const failures = {}
  for (const section of SECTIONS) {
    const failure = source.failures?.[section]
    if (!failure) continue
    if (typeof failure.code !== 'string'
      || !/^[A-Z][A-Z0-9_]{2,63}$/u.test(failure.code)) fail()
    failures[section] = {
      at: observedAt(failure.at, now), code: failure.code,
    }
  }
  if (Object.keys(failures).length) result.failures = failures
  for (const section of SECTIONS) {
    const item = source[section]
    if (item === null || item === undefined) continue
    const seenAt = observedAt(item.observedAt, now)
    if (section === 'liveKpi') {
      assertScope(item)
      if (item.state !== 'SHADOW_LIVE_KPI') fail()
      const metrics = normalizeMetrics(item.metrics, LIVE_KPI_KEYS)
      result.liveKpi = {
        ...SCOPE, state: 'SHADOW_LIVE_KPI', observedAt: seenAt,
        businessDate: day(item.businessDate), metrics,
      }
    } else if (section === 'roomstate') {
      assertScope({ ...item, hotelCode: item.hotelCode ?? SCOPE.hotelCode })
      if (item.state !== 'SHADOW_ROOMSTATE_ONLY') fail()
      const physicalRooms = integer(item.physicalRooms)
      const sellableRooms = integer(item.sellableRooms)
      const occupiedRooms = integer(item.occupiedRooms)
      const roomTypeCount = integer(item.roomTypeCount)
      if (!physicalRooms || !roomTypeCount || roomTypeCount > physicalRooms) fail()
      result.roomstate = {
        ...SCOPE,
        state: 'SHADOW_ROOMSTATE_ONLY', observedAt: seenAt,
        reportDate: day(item.reportDate),
        roomTypeCount, physicalRooms, sellableRooms, occupiedRooms,
      }
      if (item.forecast !== undefined) {
        if (!hasForecastWindow(item.forecast)) fail()
        const start = Date.parse(`${result.roomstate.reportDate}T00:00:00Z`)
        const forecast = Array.from(item.forecast, (entry, offset) => {
          const stayDate = day(entry?.stayDate)
          if (Date.parse(`${stayDate}T00:00:00Z`) !== start + offset * 86_400_000) fail()
          const bookedRooms = integer(entry.bookedRooms)
          const { adr } = entry
          return {
            stayDate,
            sellableRooms: integer(entry.sellableRooms),
            bookedRooms,
            ...(bookedRooms > 0 && typeof adr === 'string' && DECIMAL.test(adr) ? { adr } : {}),
          }
        })
        if (forecast[0].sellableRooms !== sellableRooms
          || forecast[0].bookedRooms !== occupiedRooms) fail()
        result.roomstate.forecast = forecast
      }
    } else if (section === 'orders') {
      assertScope(item)
      if (item.state !== 'SHADOW_READ_ONLY' || item.persisted !== false
        || item.schema?.checkinDateMeaning !== 'UNVERIFIED'
        || item.schema?.refundAndTerminationExclusion !== 'UNVERIFIED') fail()
      const yesterday = item.yesterday
      const month = item.monthToYesterday
      const date = day(yesterday?.date)
      const startDate = day(month?.startDate)
      const endDate = month?.endDate === null ? null : day(month?.endDate)
      if (endDate === null ? date >= startDate
        || month?.bookedOrderCount !== 0
        || month?.checkinDateStatusQualifiedOrderCount !== 0
        : startDate > endDate || endDate !== date
        || startDate.slice(0, 7) !== endDate.slice(0, 7)) fail()
      result.orders = {
        ...SCOPE,
        state: 'SHADOW_READ_ONLY', observedAt: seenAt,
        persisted: false,
        yesterday: {
          date,
          bookedOrderCount: integer(yesterday.bookedOrderCount),
          checkinDateStatusQualifiedOrderCount:
            integer(yesterday.checkinDateStatusQualifiedOrderCount),
        },
        monthToYesterday: {
          startDate, endDate,
          bookedOrderCount: integer(month.bookedOrderCount),
          checkinDateStatusQualifiedOrderCount:
            integer(month.checkinDateStatusQualifiedOrderCount),
        },
        schema: {
          checkinDateMeaning: 'UNVERIFIED',
          refundAndTerminationExclusion: 'UNVERIFIED',
        },
      }
      if (item.currentDay !== undefined) {
        const currentDay = normalizeZhuzhe016CurrentOrders(item.currentDay, now)
        if (currentDay.observedAt > seenAt) fail()
        result.orders.currentDay = currentDay
        if (item.orderBaseline !== undefined) {
          const baseline = normalizeZhuzhe016CurrentOrders(item.orderBaseline, now)
          if (baseline.observedAt >= currentDay.observedAt
            || baseline.businessDate !== currentDay.businessDate
            || baseline.orderKeyVersion !== currentDay.orderKeyVersion) fail()
          result.orders.orderBaseline = baseline
        }
      }
      if (item.currentDayFailure !== undefined) {
        const { at, code } = item.currentDayFailure ?? {}
        if (typeof code !== 'string' || !/^[A-Z][A-Z0-9_]{2,63}$/u.test(code)) fail()
        const failedAt = observedAt(at, now)
        if (failedAt > seenAt) fail()
        result.orders.currentDayFailure = { at: failedAt, code }
      }
    } else if (section === 'businessDaily') {
      assertScope(item)
      const confirmed = item.state === 'SHADOW_NIGHT_AUDIT_CONFIRMED'
        && item.finality === 'NIGHT_AUDIT_CONFIRMED'
      if (!confirmed && (item.state !== 'SHADOW_REPORT_CANDIDATE'
        || item.source !== 'ZHUZHE_BUSINESS_DAILY'
        || item.finality !== 'UNVERIFIED')) fail()
      if (item.source !== 'ZHUZHE_BUSINESS_DAILY') fail()
      const metrics = normalizeMetrics(item.metrics, DAILY_METRIC_KEYS)
      result.businessDaily = {
        ...SCOPE,
        state: confirmed ? 'SHADOW_NIGHT_AUDIT_CONFIRMED' : 'SHADOW_REPORT_CANDIDATE',
        source: 'ZHUZHE_BUSINESS_DAILY',
        finality: confirmed ? 'NIGHT_AUDIT_CONFIRMED' : 'UNVERIFIED',
        occupancyRateUnit: item.occupancyRateUnit === 'PERCENT'
          ? 'PERCENT' : 'UNVERIFIED',
        observedAt: seenAt,
        businessDate: day(item.businessDate), metrics,
      }
      if (confirmed) {
        result.businessDaily.reportObservedAt = observedAt(item.reportObservedAt, now)
        result.businessDaily.confirmedAt = observedAt(item.confirmedAt, now)
        result.businessDaily.nightAuditDate = day(item.nightAuditDate)
        result.businessDaily.nightAuditModifiedAt = observedAt(item.nightAuditModifiedAt, now)
        result.businessDaily.currentBusinessDate = day(item.currentBusinessDate)
      }
    } else {
      assertScope(item)
      if (item.state !== 'SHADOW_NIGHT_AUDIT_READ_ONLY'
        || item.scopeVerified !== true || item.paginationVerified !== true
        || item.businessDate !== item.requestedBusinessDate
        || item.stateCounts?.completed === undefined) fail()
      const recordCount = integer(item.recordCount)
      const completed = integer(item.stateCounts.completed)
      const failed = integer(item.stateCounts.failed)
      const inProgress = integer(item.stateCounts.inProgress)
      const unknown = integer(item.stateCounts.unknown)
      if (recordCount !== completed + failed + inProgress + unknown) fail()
      result.nightAudit = {
        ...SCOPE,
        state: 'SHADOW_NIGHT_AUDIT_READ_ONLY', observedAt: seenAt,
        scopeVerified: true, paginationVerified: true,
        businessDate: day(item.businessDate),
        requestedBusinessDate: day(item.requestedBusinessDate),
        currentBusinessDate: day(item.currentBusinessDate),
        recordCount, stateCounts: { completed, failed, inProgress, unknown },
        uniqueCompletedRecord: item.uniqueCompletedRecord === true,
        completedAuditModifiedAt: completed === 1
          ? observedAt(item.completedAuditModifiedAt, now) : null,
        completedAuditModifiedAtFormat: completed === 1
          ? item.completedAuditModifiedAtFormat : null,
      }
      if (completed === 1 && item.completedAuditModifiedAtFormat !== 'LOCAL_SHANGHAI') fail()
    }
  }
  if (source.forecastHistory !== undefined) {
    const history = normalizeForecastHistory(source.forecastHistory, result.roomstate, now)
    if (history.length) result.forecastHistory = history
  }
  if (result.businessDaily?.finality === 'NIGHT_AUDIT_CONFIRMED') {
    const daily = result.businessDaily
    const audit = result.nightAudit
    if (!audit || audit.businessDate < daily.businessDate
      || daily.nightAuditDate !== daily.businessDate
      || daily.currentBusinessDate <= daily.businessDate
      || Date.parse(daily.reportObservedAt) <= Date.parse(daily.nightAuditModifiedAt)
      || Date.parse(daily.confirmedAt) < Date.parse(daily.reportObservedAt)) fail()
    if (audit.businessDate === daily.businessDate
      && (daily.currentBusinessDate !== audit.currentBusinessDate
        || audit.stateCounts.completed !== 1 || !audit.uniqueCompletedRecord
        || audit.completedAuditModifiedAt !== daily.nightAuditModifiedAt)) fail()
  }
  if (!SECTIONS.some(section => result[section]) && !result.failures) fail()
  return result
}

const privateFile = (path, maxBytes) => {
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes
    || (process.platform !== 'win32' && (
      stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0
    ))) fail()
}

export const loadZhuzhe016ShadowStatus = (path, hotel, now = new Date()) => {
  assertScope({ ...hotel, vendorHotelCode: SCOPE.vendorHotelCode })
  if (!path) return { state: 'NOT_RUN' }
  try {
    privateFile(path, STATUS_FILE_MAX_BYTES)
    const normalized = normalizeZhuzhe016ShadowStatus(
      JSON.parse(readFileSync(path, 'utf8')), now,
    )
    const staleAfter = {
      liveKpi: 3 * 60 * 60_000,
      roomstate: 3 * 60 * 60_000,
      orders: 36 * 60 * 60_000,
      businessDaily: 36 * 60 * 60_000,
      nightAudit: 36 * 60 * 60_000,
    }
    const today = todayInChina(now)
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000)
      .toISOString().slice(0, 10)
    for (const section of SECTIONS) {
      if (normalized[section]) {
        const datum = normalized[section]
        const expectedDay = section === 'roomstate' ? today : yesterday
        const actualDay = section === 'roomstate' ? datum.reportDate
          : section === 'orders' ? datum.yesterday.date : datum.businessDate
        // The PMS business date can stay open after local midnight until night audit.
        const wrongDay = section === 'liveKpi'
          ? actualDay < (normalized.nightAudit?.currentBusinessDate ?? actualDay)
          : actualDay !== expectedDay
        const recentFailureAt = Math.max(
          Date.parse(normalized.failures?.[section]?.at ?? '') || 0,
          section === 'businessDaily'
            ? Date.parse(normalized.failures?.nightAudit?.at ?? '') || 0 : 0,
        )
        datum.stale = wrongDay || now.getTime()
          - Date.parse(datum.observedAt) > staleAfter[section]
          || recentFailureAt > Date.parse(datum.observedAt)
      }
    }
    return { state: 'SHADOW_ONLY', ...normalized }
  } catch (error) {
    if (error?.code === 'ENOENT') return { state: 'NOT_RUN' }
    return { state: 'INVALID' }
  }
}

// Only a validated, whitelisted aggregate may be written to the service user's private directory.
export const writeZhuzhe016ShadowStatus = (path, source, now = new Date(), { previousRoomstate } = {}) => {
  if (!path) fail()
  const directory = dirname(path)
  const stat = lstatSync(directory)
  if (!stat.isDirectory() || stat.isSymbolicLink()
    || (process.platform !== 'win32' && (
      stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0
    ))) fail()
  try {
    privateFile(path, STATUS_FILE_MAX_BYTES)
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  const normalized = normalizeZhuzhe016ShadowStatus(source, now)
  if (previousRoomstate !== undefined) {
    const history = addForecastHistory(normalized.forecastHistory ?? [], previousRoomstate, normalized.roomstate, now)
    if (history.length) normalized.forecastHistory = history
  }
  const temporary = join(directory, `.zhuzhe-016-shadow-${randomUUID()}.tmp`)
  try {
    writeFileSync(temporary, `${JSON.stringify(normalized)}\n`, {
      flag: 'wx', mode: 0o600,
    })
    renameSync(temporary, path)
  } finally {
    // The temporary path is unique and only ever contains whitelisted aggregates.
    try { if (lstatSync(temporary).isFile()) unlinkSync(temporary) } catch {}
  }
  return normalized
}
