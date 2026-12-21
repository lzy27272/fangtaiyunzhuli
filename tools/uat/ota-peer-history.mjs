import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { cloudProfileId } from './ota-cloud-browser-policy.mjs'
import { validMetricDay } from './ota-channel-metrics.mjs'
import { estimatePeers } from './ota-peer-model.mjs'
import { readPeerBoards } from './ota-peer-boards.mjs'

const metrics = ['exposure','browse','paid']
const version = 'relative-v2'
const limit = 1536 * 1024
const localDay = ms => new Date(ms + 8 * 3600_000).toISOString().slice(0,10)
const invalid = () => { throw new Error('MEITUAN_DATA_PEER_HISTORY_INVALID') }
const num = value => Number.isSafeInteger(value) && value >= 0
const bounds = v => num(v?.value) ? [v.value,v.value] : v?.range
const validSlot = (hour, series) => Number.isInteger(hour) && hour >= 9 && hour <= 23
  && series === (hour % 2 ? 'joint' : 'regular')
const owned = st => process.platform === 'win32' || (!(st.mode & 0o077) && st.uid === process.getuid())

// A profile identifies the tenant/store/channel. A new Meituan binding starts a new history.
export function peerKey(pilot, binding) {
  if (pilot.platformCode !== 'MEITUAN' || binding?.state !== 'READY'
    || ![binding.poiId,binding.partnerId].every(v => typeof v === 'string' && /^[1-9]\d{0,15}$/.test(v))) invalid()
  return createHash('sha256').update([cloudProfileId(pilot),binding.poiId,binding.partnerId].join('\0')).digest('hex')
}

export function peerChange(current, previous, skip) {
  const { value,range,reason } = current
  const out = { value, ...(range ? { range } : {}), delta:null, growth:null }
  const before = bounds(previous), after = bounds(current)
  if (skip || !before || !after) return { ...out, reason:reason || skip || '上轮缺数' }
  if (range || previous.range) return { ...out, deltaRange:[after[0]-before[1],after[1]-before[0]], reason:'区间推算' }
  out.delta = value - previous.value
  if (previous.value === 0) out.reason = '无基数'
  else out.growth = Number((out.delta * 100 / previous.value).toFixed(2))
  if (out.delta < 0) out.reason = '数据回调待核'
  return out
}

export function compareRounds(snapshots) {
  return snapshots.map(s => {
    const prev = snapshots.find(p => p.day === s.day && p.series === s.series && p.hour === s.hour - 2)
    const owner = s.rows.find(r => r.own)
    const comparable = prev && prev.rows.some(r => r.own && r.poiId === owner?.poiId) && s.algorithm === prev.algorithm
      && Date.parse(s.sourceUpdatedAt) > Date.parse(prev.sourceUpdatedAt)
    const prior = new Map(prev?.rows.map(row => [row.poiId,row]))
    return { ...s, rows:s.rows.map(row => {
      const old = prior.get(row.poiId)
      const skip = !prev ? (s.hour < 11 ? '首轮基准' : '上轮缺采') : !comparable ? '上轮不可比' : !old ? '上轮未入榜' : ''
      const result = { ...row }
      for (const k of metrics) {
        const changed = !row.own && k === 'paid' && ['direct','rounded5'].includes(row.model)
          && ['direct','rounded5'].includes(old?.model) && old.model !== row.model
        result[k] = peerChange(row[k],old?.[k],skip || (changed ? '推算口径变化' : ''))
      }
      return result
    }) }
  })
}

function privateJson(path, max) {
  if (!existsSync(path)) return null
  const st = lstatSync(path)
  if (!st.isFile() || st.nlink !== 1 || !owned(st) || st.size > max || realpathSync(path) !== resolve(path)) invalid()
  return JSON.parse(readFileSync(path,'utf8'))
}
function folder(parent, name) {
  const path = join(parent,name)
  if (!existsSync(path)) mkdirSync(path,{ mode:0o700 })
  const st = lstatSync(path)
  if (!st.isDirectory() || !owned(st) || realpathSync(path) !== resolve(path)) invalid()
  return path
}
function validate(snapshots,day,poiId) {
  if (!Array.isArray(snapshots) || snapshots.length > 15) invalid()
  const slots = new Set()
  for (const s of snapshots) {
    if (s.day !== day || !validSlot(s.hour,s.series) || slots.has(s.hour) || localDay(Date.parse(s.capturedAt)) !== day
      || !Array.isArray(s.rows) || s.rows.length > 100 || s.rows.filter(r => r.own && r.poiId === poiId).length !== 1
      || s.rows.filter(r => r.own).length !== 1 || new Set(s.rows.map(r=>r.poiId)).size !== s.rows.length) invalid()
    slots.add(s.hour)
    for (const r of s.rows) {
      if (!/^[1-9]\d{0,15}$/.test(r.poiId) || !r.name || !Array.isArray(r.ranks) || !Array.isArray(r.totals)) invalid()
      for (const k of metrics) {
        const v = r[k]
        if (v.value !== null && !num(v.value)) invalid()
        if (v.range && (!Array.isArray(v.range) || v.range.length !== 2 || !v.range.every(num) || v.range[0] > v.range[1])) invalid()
      }
    }
  }
  return snapshots
}

export function createPeerHistory(root, readBoards = readPeerBoards) {
  const enabled = (scope,binding) => {
    try {
      const key = peerKey(scope,binding)
      const config = privateJson(join(root,'peer-monitor.json'),64 * 1024)
      return Array.isArray(config?.profiles) && config.profiles.includes(key)
    } catch { return false }
  }
  const open = (scope,binding,day) => {
    if (!validMetricDay(day)) invalid()
    const key = peerKey(scope,binding)
    const file = join(folder(folder(root,'peer-monitor'),key),day+'.json')
    const data = privateJson(file,limit)
    if (data && (data.version !== 1 || data.key !== key || data.day !== day)) invalid()
    return { file,key,snapshots:data ? validate(data.snapshots,day,binding.poiId) : [] }
  }
  const view = (scope,binding,day) => {
    if (!enabled(scope,binding)) return {}
    try {
      const { snapshots } = open(scope,binding,day)
      return { peerMonitor:{ enabled:true,snapshots } }
    } catch { return { peerMonitor:{ enabled:true,snapshots:[],issue:'分时记录读取失败' } } }
  }
  const record = (scope,binding,snapshot) => {
    const { day } = snapshot
    if (!enabled(scope,binding)) return false
    const { file,key,snapshots } = open(scope,binding,day)
    const index = snapshots.findIndex(s => s.hour === snapshot.hour)
    // Keep the first verified capture. A retry may replace a failed board read only.
    if (index >= 0 && (!snapshots[index].issue || snapshot.issue)) return false
    if (index >= 0) snapshots[index] = snapshot
    else snapshots.push(snapshot)
    const rows = validate(snapshots,day,binding.poiId).sort((a,b) => a.hour-b.hour)
    const json = JSON.stringify({ version:1,key,day,snapshots:compareRounds(rows) })
    if (Buffer.byteLength(json) > limit) invalid()
    const tmp = file + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(tmp,json,{ flag:'wx',mode:0o600 })
      renameSync(tmp,file)
    } finally { if (existsSync(tmp)) rmSync(tmp) }
    return true
  }
  const capture = async ({ pilot,binding,slotKey,joint,today,page,frame,assertScope,now }) => {
    if (!slotKey || !enabled(pilot,binding) || !today) return false
    const day = slotKey.slice(0,10), hour = Number(slotKey.slice(11)), series = joint ? 'joint' : 'regular'
    if (!validSlot(hour,series) || !validMetricDay(day) || localDay(now()) !== day || today.businessDate !== day
      || today.provider !== 'MEITUAN' || today.period !== 'TODAY' || today.publicationStatus !== 'VERIFIED_LIVE'
      || today.scope?.poiId !== binding.poiId || today.scope?.partnerId !== binding.partnerId) return false
    const counts = ['EXPOSURE_UV','BROWSE_UV','PAID_ORDER_COUNT'].map(k=>today.cards.find(c=>c.id===k)?.value)
    if (!counts.every(num)) return false
    const { observedAt:capturedAt,sourceUpdatedAt } = today
    const observed = Date.parse(capturedAt), updated = Date.parse(sourceUpdatedAt)
    if (localDay(observed) !== day || localDay(updated) !== day || updated > observed || observed > now()) return false
    const [exposure,browse,paid] = counts
    const owner = { poiId:binding.poiId,name:binding.propertyName,exposure,browse,paid }
    let fields = [], boardTimes = [], issue
    try {
      const result = await readBoards({ page,frame,scope:binding,day,assertScope,now })
      boardTimes = result.boardTimes
      if (boardTimes.some(t=>localDay(Date.parse(t)) !== day || Date.parse(t) < observed || Date.parse(t) - observed > 60_000)
        || observed - updated > 10 * 60_000) issue = '漏斗和榜单时间未对齐，暂停推算'
      else { fields = result.fields; issue = result.issue }
    } catch { issue = '本轮同行榜未通过核验，仅保留本店漏斗' }
    await assertScope()
    if (localDay(now()) !== day) return false
    const rows = estimatePeers({ ...owner,fields })
    const self = rows.find(r=>r.own)
    fields.forEach((field,i)=>{ if (field.publishedRank === null) self.ranks[i] = null })
    return record(pilot,binding,{ day,series,hour,capturedAt,sourceUpdatedAt,boardTimes,algorithm:version,issue,rows })
  }
  return { enabled, view, record, capture }
}
