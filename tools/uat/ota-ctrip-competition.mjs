import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeCtripCircleRows } from '../labs/ota-browser/ctrip-competition.mjs'
import { validMetricDay } from './ota-channel-metrics.mjs'
import { cloudError, cloudProfileId, CLOUD_SOURCE_ACTOR_ID } from './ota-cloud-browser-policy.mjs'

const minute = 60_000, day = 24 * 60 * minute
// Shanghai 08:00 coincides with UTC midnight. Before then the last scheduled
// report is two local calendar days back. A read never changes the job date.
export const latestCircleDay = ms => new Date(ms - day).toISOString().slice(0, 10)
export const emptyCircle = (businessDate, status, hotelId = null) => ({
  businessDate, status, hotelId, collectedAt: null, rows: [],
})
export const hasQunarTraffic = rows => rows.some(r => r.qunarDetailVisitors > 0)
export const circleReceipt = entry => ({
  status: entry.status === 'SUCCESS' && !hasQunarTraffic(entry.rows) ? 'QUNAR_PENDING' : entry.status,
  count: entry.rows.length,
})
const noReport = code => {
  if (/LOGIN|AUTH/.test(code)) return 'NEEDS_LOGIN'
  if (/NOT_READY|DATE_MISMATCH/.test(code)) return 'NOT_READY'
  return 'FAILED'
}

export function circleEligibility(hotel, scope) {
  if (!hotel.collectionEnabled || !['PILOT','ACTIVE'].includes(hotel.lifecycleStatus) || hotel.deletedAt) return 'DISABLED'
  if (!scope) return 'NOT_CONFIGURED'
  return null
}

// One private, atomically published snapshot per tenant, local hotel, platform
// binding and business date. A later failed read cannot erase a verified day.
export function createCircleArchive(root, privateDirectory) {
  function location(scope, hotelId, date) {
    if (scope.platformCode !== 'CTRIP' || !validMetricDay(date) || typeof hotelId !== 'string'
      || !/^[1-9]\d{0,14}$/.test(hotelId)) throw new Error('OTA_CLOUD_SCOPE_INVALID')
    const key = cloudProfileId(scope)
    const dir = join(root, 'ctrip-circle')
    privateDirectory(dir)
    return { file: join(dir, key + '-' + hotelId + '-' + date + '.json'), key }
  }
  function read(scope, hotelId, businessDate) {
    const { file, key } = location(scope, hotelId, businessDate)
    if (!existsSync(file)) return emptyCircle(businessDate, 'PENDING', hotelId)
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 1024 * 1024
      || (process.platform !== 'win32' && (stat.uid !== process.getuid() || (stat.mode & 0o077)))) {
      throw new Error('OTA_CLOUD_SNAPSHOT_INVALID')
    }
    const v = JSON.parse(readFileSync(file, 'utf8'))
    if (v.version !== 1 || v.profile !== key || v.hotelId !== hotelId || v.businessDate !== businessDate
      || !Number.isFinite(Date.parse(v.at)) || !['SUCCESS','FAILED','NEEDS_LOGIN','NOT_READY'].includes(v.status)) {
      throw new Error('OTA_CLOUD_SNAPSHOT_INVALID')
    }
    if (v.status !== 'SUCCESS') return emptyCircle(businessDate, v.status, hotelId)
    return { businessDate, hotelId, status: 'SUCCESS', collectedAt: v.at, rows: normalizeCtripCircleRows(v.rows, hotelId),
      ...(v.historical === true ? { historical: true } : {}) }
  }
  function save(scope, hotelId, businessDate, ms, result, error) {
    const previous = read(scope, hotelId, businessDate)
    // Some daily reports initially carry all-zero Qunar placeholders. Keep
    // the first Ctrip snapshot unless the whole verified report improves.
    if (previous.status === 'SUCCESS' && (error || hasQunarTraffic(previous.rows))) return previous
    const { file, key } = location(scope, hotelId, businessDate)
    if (!error && (result?.businessDate !== businessDate || result?.hotelId !== hotelId)) {
      throw new Error('CTRIP_DATA_SCOPE_MISMATCH')
    }
    const status = error ? noReport(cloudError(error)) : 'SUCCESS'
    const rows = error ? [] : normalizeCtripCircleRows(result.rows, hotelId)
    if (previous.status === 'SUCCESS' && !hasQunarTraffic(rows)) return previous
    const next = { version: 1, profile: key, hotelId, businessDate, status, rows, at: new Date(ms).toISOString() }
    if (!error && result.historical === true) next.historical = true
    const temp = file + '.' + randomUUID() + '.tmp'
    writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600 })
    renameSync(temp, file)
    return read(scope, hotelId, businessDate)
  }
  return { read, save }
}

// The main API owns the live hotel directory. Only the cloud worker can open
// a profile. A serialized queue leaves each profile lock available to the
// existing hourly reads; a busy profile is retried without touching its session.
export function createCircleSchedule({ targets, request, now = Date.now, paused = () => false, report = () => {} }) {
  let running = false, activeDay
  const due = new Map()
  return async function tick() {
    if (running || paused() || new Date(now() + 8 * 3600000).getUTCHours() < 8) return
    running = true
    try {
      const businessDate = latestCircleDay(now())
      if (activeDay !== businessDate) { due.clear(); activeDay = businessDate }
      for (const { hotel, scope } of targets()) {
        if (paused() || latestCircleDay(now()) !== businessDate || new Date(now() + 8 * 3600000).getUTCHours() < 8) break
        if (circleEligibility(hotel, scope) || scope.platformCode !== 'CTRIP') continue
        const id = cloudProfileId(scope), prior = due.get(id)
        if (prior && prior.at > now()) continue
        let status, code
        try {
          const result = await request({ ...scope, actorId: CLOUD_SOURCE_ACTOR_ID, action: 'circle-collect', businessDate },
            { timeoutMs: 250_000 })
          status = result.status
          code = result.code
        } catch (error) {
          code = cloudError(error)
          status = /BUSY|IN_USE|CAPACITY/.test(code) ? 'BUSY' : 'FAILED'
        }
        const attempt = status === 'BUSY' ? prior?.attempt ?? 0 : (prior?.attempt ?? 0) + 1
        const wait = status === 'SUCCESS' ? Infinity : status === 'BUSY' ? 1
          : ['UNBOUND','DISABLED'].includes(status) ? 5 : ['NEEDS_LOGIN','QUNAR_PENDING'].includes(status) ? 60
            : [10, 20, 30][attempt - 1] ?? 60
        due.set(id, { at: now() + wait * minute, attempt, status })
        if (status !== prior?.status || !['UNBOUND','BUSY','DISABLED'].includes(status)) {
          report({ event: 'CTRIP_CIRCLE_DAILY', hotelCode: hotel.hotelCode, businessDate, status, code, attempt })
        }
      }
    } finally { running = false }
  }
}
