import { setTimeout as delay } from 'node:timers/promises'
import { MEITUAN_DATA_RECIPES, assertMeituanScope } from './meituan-data-contract.mjs'

// The room log describes *past actions*. Only a verified current calendar
// can establish a room's status. No operator name or free text is published.
const validDay = date => /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date))
  && new Date(date).toISOString().slice(0,10) === date
function actionTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value)
    || !validDay(value.slice(0,10))) return null
  return Date.parse(value.replace(' ','T') + '+08:00')
}

function parseChanges(row) {
  if (typeof row.content !== 'string' || row.content.length > 500) return null
  const parts = /^([^：:\r\n]{1,80}[：:])([\s\S]+)$/u.exec(row.content)
  if (!parts) return null
  // One action can adjust a range of quantities and a separate day's
  // status. Never apply the last state to the entire range.
  const changes = parts[2].split(/(?<=】)\s*(?=\d{4}-\d\d-\d\d)/u).map(segment =>
    parseChange({...row,content:parts[1]+segment}))
  return changes.every(Boolean) ? changes : null
}

function parseChange(row) {
  const time = actionTime(row.at)
  if (time == null || typeof row.content !== 'string' || row.content.length > 500) return null
  const parts = /^([^：:\r\n]{1,80})[：:]\s*(\d{4}-\d\d-\d\d)(?:\s*(?:至|~|～|到|—|-)\s*(\d{4}-\d\d-\d\d))?\s*(.+)$/u.exec(row.content)
  if (!parts) return null
  const [,name,start,end=start,change] = parts
  if (!validDay(start) || !validDay(end) || end < start || /\d{4}-\d\d-\d\d/.test(change)) return null
  const [state,...rest] = change.split('，')
  const inventory = text => /^(?:预留房库存由【\d+间】调整为【\d+间】|调整总库存为【(?:\d+间|无限量超售)】)$/.test(text)
  const action = !rest.every(inventory) ? 'UNKNOWN'
    : state === '更新为【满房】' ? 'FULL'
    : state === '更新为【有房】' ? 'OPEN'
    : /^房态由【(?:开房|开启|开放)】调整为【(?:关房|关闭)】$/.test(state) ? 'CLOSED'
    : /^房态由【(?:关房|关闭)】调整为【(?:开房|开启|开放)】$/.test(state) ? 'OPEN'
    : inventory(state) ? 'QUANTITY' : 'UNKNOWN'
  const cause = row.operator === '商家' && row.systemNote === false ? 'MERCHANT'
    : row.operator === '系统' ? 'AUTOMATIC' : null
  return { name:name.trim(), start, end, time, action, cause, merchant:row.operator === '商家',
    merchantConsole:row.merchantConsole === true }
}

// Caller verifies both provider IDs, filters, ordering and page boundaries
// before marking the log complete. A later unrecognized change for the same
// stay, a tie, or a newer update than the calendar prevents attribution.
export function reconcileMeituanRoomLog(products, log, calendarAt) {
  if (!Number.isSafeInteger(calendarAt) || log?.complete !== true || !Array.isArray(log.rows)
    || log.rows.length > 1000) return products
  const changes = new Map()
  for (const row of log.rows) {
    if (row?.type === '钟点房') continue
    if (row?.type !== '全日房') return products
    const parsed = parseChanges(row)
    if (!parsed) return products
    for (const change of parsed) {
      if (change.action === 'QUANTITY') continue
      const room = changes.get(change.name) ?? []
      room.push(change)
      changes.set(change.name,room)
    }
  }
  return products.map(product => {
    const room = changes.get(product.name)
    if (!room || products.filter(p => p.name === product.name).length !== 1) return product
    return { ...product, days:product.days.map(day => {
      if (day.basis !== 'BASIC_ROOM' || !['CLOSED','UNKNOWN'].includes(day.status) || !validDay(day.date)) return day
      const matches = room.filter(r => r.start <= day.date && day.date <= r.end).sort((a,b) => b.time-a.time)
      const latest = matches[0]
      if (!latest) return day
      const asOf = day.updatedAt ? Date.parse(day.updatedAt) : calendarAt
      const { closureCause,closureAt,lastClosure,merchantFullAt, ...unattributed } = day
      if (matches[1]?.time === latest.time || !Number.isFinite(asOf)
        || asOf > calendarAt || latest.time > asOf) return unattributed
      // An operation timestamp must not be repurposed as a freshness clock.
      const at = new Date(latest.time).toISOString()
      // A merchant marking a room full may reflect genuine sellout. The
      // source often says 系统, so this is not evidence of manual closure.
      if (latest.action === 'FULL' && latest.merchant) {
        // Only the exact merchant console action plus an independently
        // verified room-level switch can establish a merchant-marked closure.
        if (latest.merchantConsole && !closureCause && day.status === 'CLOSED' && day.roomSwitchClosed)
          return { ...unattributed, closureCause:'MERCHANT_FULL', closureAt:at }
        return { ...unattributed, merchantFullAt:at }
      }
      if (latest.action !== 'CLOSED' || !latest.cause || (closureCause && closureCause !== latest.cause)) return unattributed
      if (day.status === 'UNKNOWN') return { ...unattributed, lastClosure:{ cause:latest.cause, at } }
      return { ...day, closureCause:latest.cause, closureAt:at }
    }) }
  })
}

const recipe = MEITUAN_DATA_RECIPES.roomChangeLog
const logPath = '/ebooking/roomstatus-record/index.html'
const maxBytes = 256 * 1024
const isLog = response => {
  const url = new URL(response.url())
  return url.origin === recipe.origin && url.pathname === recipe.path && response.request().method() === recipe.method
}
function assertLogScope(url,binding,origin,path) {
  if (url.origin !== origin || url.pathname !== path || url.username || url.password)
    throw new Error('MEITUAN_DATA_SCOPE_MISMATCH')
  for (const key of ['poiId','partnerId']) {
    const values = url.searchParams.getAll(key)
    if (values.length && (values.length !== 1 || values[0] !== String(binding[key])))
      throw new Error('MEITUAN_DATA_SCOPE_MISMATCH')
  }
}
function checkQuery(response,binding,today) {
  const url = new URL(response.url())
  assertLogScope(url,binding,recipe.origin,recipe.path)
  const query = Object.fromEntries(url.searchParams)
  assertMeituanScope(query,binding)
  const start = new Date(Date.parse(today) - 29 * 86400000).toISOString().slice(0,10)
  const expected = { modifyStartDate:start.replaceAll('-',''), modifyEndDate:today.replaceAll('-',''),
    rsDateStart:'',rsDateEnd:'',operateType:'1',currentPage:'1',roomCategory:'3' }
  // Copy only the calendar filters. Do not carry browser-specific,
  // per-request tracking parameters into a subsequent read.
  for (const [key,value] of [['limit','10'],['isSourceTrade','false']]) {
    if (url.searchParams.has(key)) expected[key] = value
  }
  const keys = [...Object.keys(expected),'poiId','partnerId','roomId','login_type']
  if (keys.some(k=>url.searchParams.getAll(k).length !== 1)
    || Object.entries(expected).some(([key,v]) => query[key] !== v)
    || !/^\d+$/.test(query.roomId) || !query.login_type || query.login_type.length > 80) return null
  return Object.fromEntries(keys.map(k=>[k,query[k]]))
}

// Subsequent reads vary only the verified room ID, stay window and page.
// Never navigate via a response URL or carry request headers to another host.
async function logPage(frame, query) {
  return frame.evaluate(async ({ origin,path,logPath,query,maxBytes }) => {
    if (location.origin !== origin || location.pathname !== logPath) return null
    const url = new URL(path,origin)
    url.search = new URLSearchParams(query).toString()
    const timer = new AbortController()
    const handle = setTimeout(() => timer.abort(),3500)
    try {
      const res = await fetch(url.href,{ method:'GET',credentials:'same-origin',redirect:'error',signal:timer.signal })
      if (res.status !== 200 || !/json/i.test(res.headers.get('content-type') ?? '')
        || Number(res.headers.get('content-length')) > maxBytes || !res.body) return null
      const reader = res.body.getReader(), decoder = new TextDecoder()
      let size = 0, text = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if ((size += value.byteLength) > maxBytes) { await reader.cancel(); return null }
        text += decoder.decode(value,{stream:true})
      }
      return JSON.parse(text + decoder.decode())
    } catch { return timer.signal.aborted ? { timedOut:true } : null } finally { clearTimeout(handle) }
  },{origin:recipe.origin,path:recipe.path,logPath,query,maxBytes})
}

function projectLogRow(item) {
  // The combined calendar log includes both categories. Hourly rows
  // count for pagination and ordering only, never for full-day states.
  if (item?.roomCategory === 2) return {type:'钟点房',at:item.operateTime}
  if (item?.roomCategory !== 1 || typeof item.operateSource !== 'string' || typeof item.operateName !== 'string') return null
  const merchant = /^商家(?:（[^（）\r\n]+）|\([^()\r\n]+\))?$/u.test(item.operateName)
  const operator = merchant ? '商家' : /^系统(?:、自动)?$/.test(item.operateName) ? '系统' : null
  return { type:'全日房', content:item.content, at:item.operateTime, operator,
    merchantConsole:item.operateSource === 'ME系统' && merchant && item.operateName !== '商家',
    systemNote:/系统|自动|同步|PMS/i.test(item.operateSource) }
}

async function collectChanges(room,read,query,filtered=true) {
  const rows = []
  let total
  for (let page=1; page <= 4; page++) {
    const root = await read(room,page,filtered)
    if (root?.timedOut) return {complete:false}
    if (!root || root.status !== 0) return null
    const info = root.data?.pageInfo, source = root.data?.roomChangeLogModels
    // Missing or empty data has no pagination proof. Retry the official default
    // range for the same room, retaining the same request/time limits.
    if (filtered && page === 1 && (root.data == null ||
      (typeof root.data === 'object' && !Object.keys(root.data).length)))
      return collectChanges(room,read,query,false)
    if (info?.currentPage !== page || info.pageSize !== 10 || !Array.isArray(source)
      || !Number.isSafeInteger(info.totalRecord) || info.totalRecord < 0
      || (info.totalPage !== Math.ceil(info.totalRecord / 10) && !(info.totalRecord === 0 && info.totalPage === 1))
      || source.length !== Math.min(10,info.totalRecord-rows.length)
      || (page > 1 && info.totalRecord !== total)) return {complete:false}
    total = info.totalRecord
    if (info.totalPage > 4) return {complete:false}
    const boundary = rows.at(-1)?.at
    for (const item of source) {
      const row = projectLogRow(item)
      if (!row || actionTime(row.at) == null) return {complete:false}
      if (row.type === '全日房' && !parseChanges(row)?.every(change => change.name === room.name))
        return {complete:false}
      const date = row.at.slice(0,10).replaceAll('-','')
      if (date < query.modifyStartDate || date > query.modifyEndDate || boundary === row.at
        || (rows.length && rows.at(-1).at < row.at)) return {complete:false}
      rows.push(row)
    }
    if (rows.length === total) return {complete:true,rows}
  }
  return {complete:false}
}

export async function readMeituanRoomLog({page,binding,rooms,calendarIds,products,calendarAt,today,assertActive}) {
  const link = page.getByText('房态日志',{exact:true}).filter({visible:true})
  if (await link.count() !== 1 || !await link.evaluate(node =>
    node.matches('span.vina-title-text') && node.innerText.trim() === '房态日志'
    && !node.closest('table, [role="grid"], [role="switch"], [aria-checked], .room-status-switch, input, label'))) return products
  await assertActive()
  const [response] = await Promise.all([
    page.waitForResponse(isLog,{timeout:7000}).catch(() => null),
    link.click({timeout:3000}),
  ])
  if (!response) return products
  const query = checkQuery(response,binding,today)
  if (!query || !calendarIds.includes(query.roomId) || new Set(rooms.map(r => r.roomId)).size !== rooms.length
    || !rooms.every(r => calendarIds.includes(r.roomId) && calendarIds.indexOf(r.roomId) === calendarIds.lastIndexOf(r.roomId))) return products
  const frame = response.request().frame()
  const verify = async () => {
    await assertActive()
    assertLogScope(new URL(page.url()),binding,MEITUAN_DATA_RECIPES.inventory.origin,'/ebooking/merchant/ebIframe')
    assertLogScope(new URL(frame.url()),binding,recipe.origin,logPath)
    if (frame.parentFrame() !== page.mainFrame()) throw new Error('MEITUAN_DATA_SCOPE_MISMATCH')
    const owner = await frame.frameElement()
    try {
      if (!await owner.isVisible()) throw new Error('MEITUAN_DATA_SCOPE_MISMATCH')
    } finally { await owner.dispose() }
  }
  await verify()
  if (response.status() !== 200 || !/json/i.test(response.headers()['content-type'] ?? '')
    || Number(response.headers()['content-length']) > maxBytes) return products
  const body = await response.body().catch(() => null)
  if (!body || body.length > maxBytes) return products
  let first
  try { first = JSON.parse(body.toString('utf8')) } catch { return products }
  if (first?.status !== 0 || first.data?.pageInfo?.currentPage !== 1 || !Array.isArray(first.data.roomChangeLogModels))
    return products
  const stayFilter = { rsDateStart:today.replaceAll('-',''),
    rsDateEnd:new Date(Date.parse(today) + 14 * 86400000).toISOString().slice(0,10).replaceAll('-','') }
  const deadline = Date.now()+15_000
  let budget = 16
  const read = async (room,pageNumber,filtered) => {
    // The initial unfiltered reply is usable only when the entire log fits.
    if (query.roomId === room.roomId && pageNumber === 1 && first.data.pageInfo.totalPage === 1) return first
    if (--budget < 0 || Date.now() >= deadline) return null
    await delay(300)
    await verify()
    return logPage(frame,{...query,...(filtered && stayFilter),roomId:room.roomId,currentPage:String(pageNumber)})
  }
  let result = products
  for (const room of rooms.slice(0,12)) {
    const log = await collectChanges(room,read,query)
    if (log?.complete) {
      result = reconcileMeituanRoomLog(result,log,calendarAt).map(p => p.code === room.code
        ? { ...p, roomLogChecked:true } : p)
    }
    if (budget <= 0 || Date.now() >= deadline) break
  }
  await verify()
  return result
}
