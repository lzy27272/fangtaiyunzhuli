import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { CTRIP_DATA_RECIPES, inventoryQuery, normalizeCtripCatalog, normalizeCtripInventory, shiftDay } from './ctrip-data-contract.mjs'
import { fetchCtripData, rediscoverCtripData } from './ctrip-data-engine.mjs'
import { MEITUAN_DATA_RECIPES, assertMeituanScope, normalizeMeituanInventory } from './meituan-data-contract.mjs'
import { readMeituanRoomLog } from './meituan-room-log.mjs'

// Only names and scoped opaque codes leave the account. A Ctrip master room
// calendar covers its products collectively. Never clone its quantity onto
// each rate plan, or interpret FULL as a deliberate closure.
export const roomProductCode = (profileId, nativeHotelId, roomId) =>
  'OTA-' + createHash('sha256').update([profileId, nativeHotelId, roomId].join('\0')).digest('hex').slice(0, 24)
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null
const clean = value => typeof value === 'string' && value.trim().length <= 80
  && !/[\u0000-\u001f\u007f<>@]|https?:|www\.|(?:密码|令牌|验证码|住客|身份证|订单号|cookie|token|secret)|\d{8,}/iu.test(value)
  ? value.trim() : ''
export const ctripRoomProducts = (rooms, profileId, binding, dates) => rooms.flatMap(room => {
  const name = clean(room.name)
  if (!name || !/^\d+$/.test(room.id) || !Array.isArray(room.days)) return []
  const days = room.days.filter(day => dates.includes(day.date)).map(day => {
    const available = count(day.available)
    const status = day.status === 'FULL' && !(available > 0) ? 'SOLD_OUT'
      : day.status === 'ROOMED' && available > 0 ? 'OPEN' : 'UNKNOWN'
    return { date: day.date, status, available, basis: 'BASIC_ROOM', updatedAt: null }
  })
  return [{ code: roomProductCode(profileId, binding.hotelId, room.id), name, days }]
})

const fatal = error => /^(OTA_CLOUD_|CTRIP_DATA_(?:LOGIN|SCOPE|CANCELLED))/.test(error?.message)
async function readCtrip({ page, profileId, binding, dates, today, productCodes, assertScope,
  read = fetchCtripData, discover = rediscoverCtripData, pace = () => delay(300) }) {
  // Keep the existing D0–D13 range independent. A short or unsupported
  // D14 response must not invalidate already verified dates.
  const last = shiftDay(today, 14)
  const windows = [dates.filter(d => d < last), dates.filter(d => d === last)]
    .filter(group => group.length).map(group => ({ startDate: group[0], endDate: group.at(-1) }))
  const readChecked = async (recipe, payload, normalize) => {
    await assertScope(true)
    const raw = await read(page, recipe, payload)
    await assertScope(true)
    return normalize(raw)
  }
  let catalog
  try {
    catalog = await readChecked(CTRIP_DATA_RECIPES.catalog, null, normalizeCtripCatalog)
  } catch (error) {
    if (fatal(error)) throw error
    const candidate = await discover(page, CTRIP_DATA_RECIPES.catalog, assertScope, null)
    await assertScope(true)
    catalog = candidate?.root ? normalizeCtripCatalog(candidate.root)
      : await readChecked(CTRIP_DATA_RECIPES.catalog, null, normalizeCtripCatalog)
  }
  const rooms = []
  let partial = false
  for (const room of catalog.rooms) {
    if (productCodes && !productCodes.includes(roomProductCode(profileId, binding.hotelId, room.id))) continue
    const days = []
    for (const window of windows) {
      try {
        const result = await readChecked(CTRIP_DATA_RECIPES.inventory, inventoryQuery(room, window),
          root => normalizeCtripInventory(root, room, window))
        days.push(...result.days)
      } catch (error) {
        if (fatal(error)) throw error
        partial = true
      }
      await pace()
    }
    rooms.push({ id: room.id, name: room.name, days })
  }
  return { products: ctripRoomProducts(rooms, profileId, binding, dates), partial }
}

// A current state and the reason for it are separate facts. In particular,
// “手动关房” alone may be the name of a command. Only attribute a closure
// when the dated cell explicitly states the outcome or labels the reason.
const closureCause = reason => /^(?:商家|酒店|门店)?(?:手动|人工|主动)关房$/.test(reason) ? 'MERCHANT'
  : /^(?:系统|平台)?自动关房$/.test(reason) ? 'AUTOMATIC' : null
const closedCell = cause => ({ status:'CLOSED', available:null, price:null, ...(cause && { closureCause:cause }) })
export const readVisibleRoomCell = text => {
  const label = String(text ?? '').trim().replace(/\s+/gu, ' ')
  const line = label.replace(/^(?:当前)?房态[：:]\s*/u, '')
  const outcome = /^(商家|酒店|门店|系统|平台)?已((?:手动|人工|主动|自动)关房)$/.exec(line)
  const reason = /^(?:已关房|已关闭|已停售)(?:\s+关房原因[：:]\s*(.+)|[（(]([^）)]+)[）)])$/u.exec(line)
  const cause = closureCause(outcome ? (outcome[1] ?? '') + outcome[2]
    : reason?.[1] ?? reason?.[2] ?? (label !== line ? line : ''))
  if (cause) return closedCell(cause)
  const status = /^(?:已关房|关房中|已关闭|已停售)$/.test(line) ? 'CLOSED'
    : /^(?:售罄|已售罄|满房|已满房)$/.test(line) ? 'SOLD_OUT'
    : /^(?:限售|无有效价格|限连住|限制预订)$/.test(line) ? 'RESTRICTED'
    : /^(?:可订|可售|可预订)(?:\s*[:：]?\s*\d{1,5}\s*间)?(?:\s+[¥￥]\d+(?:\.\d{1,2})?)?$/.test(line) ? 'OPEN' : 'UNKNOWN'
  const quantity = line.match(/(\d{1,5})\s*间/)
  const price = line.match(/[¥￥](\d+(?:\.\d{1,2})?)$/)
  const available = status === 'OPEN' && quantity ? Number(quantity[1]) : null
  if (available === 0) return { status: 'UNKNOWN', available: null, price: null }
  return { status, available,
    price: status === 'OPEN' && Number(price?.[1]) > 0 ? Number(price[1]) : null }
}

// Short headers carry no year. Match the complete day on the verified API
// room, including a possible year boundary, and reject contradictory labels.
function calendarDay(label, days, today) {
  const title = label.trim().replace(/\s+/gu, ' ')
  const full = title.replace(/^(\d{4})[/.](\d\d)[/.](\d\d)$/, '$1-$2-$3')
  if (/^\d{4}-\d\d-\d\d$/.test(full)) return full
  const short = /^(今天|周[日一二三四五六])?\s*(\d{1,2})\.(\d{1,2})$/.exec(title)
  if (!short) return null
  const [, prefix, month, day] = short
  const matches = days.filter(row => row.date.slice(5) === month.padStart(2, '0') + '-' + day.padStart(2, '0'))
  if (matches.length !== 1) return null
  const date = matches[0].date
  if (prefix === '今天' && date !== today) return null
  if (prefix?.startsWith('周') && prefix[1] !== '日一二三四五六'[new Date(date).getUTCDay()]) return null
  return date
}

function calendarCell(cell) {
  if (typeof cell === 'string') return readVisibleRoomCell(cell)
  const unknown = readVisibleRoomCell('')
  // Never use a switch's colour, checked flag or quantity triplet as state.
  const visible = readVisibleRoomCell(cell?.text)
  if (!cell?.state && !cell?.reason) return visible
  let result = visible
  if (cell.state) {
    const state = readVisibleRoomCell(cell.state)
    if (state.status === 'UNKNOWN' || state.available != null || state.price != null) return unknown
    if (visible.status !== 'UNKNOWN') {
      if (visible.status !== state.status
        || (state.closureCause && visible.closureCause && state.closureCause !== visible.closureCause)) return unknown
      if (state.closureCause) result = state
    } else if (!cell.text || /^(?:不限|\d+)\s*\/\s*\d+\s*\/\s*\d+$/.test(cell.text)) result = state
    else return unknown
  }
  if (!cell.reason) return result
  const cause = closureCause(cell.reason)
  if (result.status !== 'CLOSED' || !cause || (result.closureCause && result.closureCause !== cause)) return unknown
  return closedCell(cause)
}

export const meituanRoomProducts = (inventory, tables, profileId, binding, dates, today, logRooms = []) => {
  const products = []
  for (const room of inventory.rooms) {
    const name = clean(room.name)
    if (!name) continue
    const uniqueName = inventory.rooms.filter(r => clean(r.name) === name).length === 1
    const matched = tables.filter(table => uniqueName && (/^(房型|房型名称|销售房型)$/.test(table.header[0])
      || (table.header[0] === '' && table.header.at(-1) === '操作'))
      && table.rows.some(row => row[0] === name)
      && table.header.some(label => calendarDay(label, room.days, today)))
    const table = matched.length === 1 ? matched[0] : null
    const columns = table?.header.map(label => calendarDay(label, room.days, today)) ?? []
    const candidates = table?.rows.filter(row => row[0] === name) ?? []
    const plans = /^(套餐|套餐名称|销售产品|产品名称)$/.test(table?.header[1])
    // A product row must carry its own room identity. Merged cells, truncated
    // tables and duplicate plans cannot prove all products are closed.
    const aligned = candidates.length > 0 && !table.incomplete && table.rows.every(r=>r.length === table.header.length)
    const valid = !room.conflict && aligned
      && (plans ? candidates.every(row => clean(row[1]) && clean(name + ' · ' + row[1]))
        && new Set(candidates.map(r=>r[1])).size === candidates.length : candidates.length === 1)
    for (const line of valid ? candidates : [null]) {
      const product = Boolean(line && plans)
      const days = room.days.filter(day => dates.includes(day.date)).map(({ date,roomSwitchClosed }) => {
        const col = columns.indexOf(date)
        const cell = line && col > (product ? 1 : 0) && col === columns.lastIndexOf(date) ? line[col] : null
        let value = calendarCell(cell)
        if (!product && roomSwitchClosed && cell?.switchOff && !cell.reason && !cell.state
          && /^(?:不限|\d+)\/\d+\/\d+$/u.test(cell.text) && value.status === 'UNKNOWN')
          value = { ...closedCell(), roomSwitchClosed:true }
        return { date,basis:product?'PRODUCT':'BASIC_ROOM',...value,updatedAt:line && table.updatedAt || null }
      })
      const id = product ? room.roomId + '\0' + line[1] : room.roomId
      const code = roomProductCode(profileId,binding.poiId,id)
      products.push({ code,name:product ? name + ' · ' + line[1] : name,days })
      // The log is keyed by physical room ID. Duplicate sales containers
      // block current stock attribution but not a verified historical action.
      if (aligned && !plans && days.length && days.every(({date}) => columns.indexOf(date) > 0
        && columns.lastIndexOf(date) === columns.indexOf(date))) logRooms.push({ roomId:room.roomId, name, code })
    }
  }
  return products
}

async function visibleTables(page) {
  const tables = []
  for (const frame of page.frames()) {
    if (new URL(frame.url(), page.url()).origin !== MEITUAN_DATA_RECIPES.inventory.origin) continue
    const visible = await frame.evaluate(() => {
      const shown = node => node.getClientRects().length && getComputedStyle(node).visibility === 'visible'
      const text = node => node.innerText.trim().slice(0, 120)
      const readCell = cell => {
        const selector = '[role="switch"], .room-status-switch'
        const toggles = [cell, ...cell.querySelectorAll(selector)].filter(node => node.matches(selector) && shown(node))
        if (!toggles.length) return text(cell)
        if (toggles.length !== 1) return null
        const toggle = toggles[0]
        const wrapper = toggle.closest('.room-status')
        const labels = [toggle, ...(wrapper && cell.contains(wrapper) ? [wrapper] : [])]
          .flatMap(node => [node.getAttribute('aria-label'), node.getAttribute('title')]).map(s => s?.trim())
        const states = [...new Set(labels.filter(s => /^(?:当前)?房态[：:]/u.test(s))
          .map(s => s.replace(/^(?:当前)?房态[：:]\s*/u, '房态：')))]
        const reasons = [...new Set(labels.map(s => s?.match(/^关房原因[：:]\s*(.+)$/u)?.[1]).filter(Boolean))]
        if (states.length > 1 || reasons.length > 1) return null
        const label = states[0]
        const value = toggle.getAttribute('aria-valuetext')?.trim()
        if (value && label && '房态：' + value !== label) return null
        if ((label || value || '').length > 80 || reasons[0]?.length > 80) return null
        // The visual switch is only corroboration for the native room-level
        // closure reason. Require the exact known, enabled control.
        const switchOff = toggle.className === 'lz-switch lz-switch-small room-status-switch'
          && !toggle.matches(':disabled,[disabled],[aria-disabled="true"],[aria-checked],[aria-busy="true"]')
        return { text: text(cell), state: label || value || '', reason: reasons[0], switchOff }
      }
      return [...document.querySelectorAll('table')].filter(shown).slice(0, 12).flatMap(table => {
        // The merchant calendar renders the dates and the rooms in two
        // tables. Only join one visible pair within the same grid.
        if (table.matches('.vxe-table--body')) return []
        const rows = [...table.rows].filter(shown)
        const grid = table.closest('.vxe-table')
        if (table.matches('.vxe-table--header')) {
          if (!grid || rows.length !== 1 || grid.closest('[aria-busy=true]')) return []
          const pair = [...grid.querySelectorAll('table')].filter(shown)
          if (pair.length !== 2 || pair[0] !== table || !pair[1].matches('.vxe-table--body')) return []
          rows.push(...[...pair[1].rows].filter(shown))
        }
        if (!rows.length || rows.length > 201 || !rows[0].cells[0] || rows.some(row => row.cells.length > 93)) return []
        const header = [...rows[0].cells].filter(shown).map(text)
        if (grid && header.at(-1) === '操作' && /^展开(?:全部|所有)房型\s+房型排序$/.test(header[0])) header[0] = '房型'
        if (!/^(房型|房型名称|销售房型)$/.test(header[0])
          && !(header[0] === '' && header.at(-1) === '操作')) return []
        const incomplete = rows.some(row => [...row.cells].some(cell => !shown(cell) || cell.rowSpan !== 1 || cell.colSpan !== 1))
          || Boolean(table.closest('[aria-busy=true]'))
          || Boolean((grid ?? table.parentElement)?.querySelector('[aria-label="下一页"]:not([disabled]):not([aria-disabled=true])'))
        const cells = rows.slice(1).map(row => [...row.cells].filter(shown).map((cell, col) =>
          header[col] === '操作' ? '' : col === 0 ? text(cell) : readCell(cell)))
        const stamp = table.caption?.innerText.match(/(?:房态|数据)更新时间[：: ]+(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)/)
        return [{ header, rows: cells, incomplete, updatedAt: stamp ? stamp[1] + 'T' + stamp[2] + '+08:00' : null }]
      })
    }).catch(() => [])
    tables.push(...visible)
  }
  return tables
}

async function readMeituan({ page, binding, profileId, dates, today, assertScope, assertActive, productCodes, now = Date.now }) {
  const recipe = MEITUAN_DATA_RECIPES.inventory
  const matches = response => {
    const url = new URL(response.url())
    return url.origin === recipe.origin && url.pathname === recipe.path && response.request().method() === recipe.method
  }
  await assertScope(true)
  // The merchant calendar chooses its server window from the initial viewport.
  // At 1280px it requests only five days. Size this background page before
  // opening the calendar, so a resize never triggers a second inventory request.
  // Keep the user's selected dates as the only dates returned to the caller.
  if (dates.some(date => date > shiftDay(today, 4))) {
    const viewport = page.viewportSize()
    if (viewport && viewport.width < 2660) {
      await page.setViewportSize({ width: 2660, height: Math.max(1000, viewport.height) })
      await assertScope(true)
    }
  }
  // Only exact, visible navigation entries. Never interact with the calendar.
  const entry = label => page.getByText(label, { exact: true }).filter({ visible: true })
  const checkMenu = async locator => {
    if (await locator.count() !== 1 || await locator.evaluate(node =>
      Boolean(node.closest('table, [role="grid"], [role="switch"], [aria-checked], input, label')))) {
      throw new Error('MEITUAN_DATA_ROOM_MENU_UNVERIFIED')
    }
    await assertScope(true)
  }
  const calendar = entry('房价房量日历'), legacy = entry('房态管理')
  const roomLinks = calendar.or(legacy), productsMenu = entry('产品管理')
  await productsMenu.or(roomLinks).first().waitFor({ state: 'visible', timeout: 8000 })
  if (!await roomLinks.count()) {
    await checkMenu(productsMenu)
    // The red dot can cover the label. Click the exact enclosing navigation
    // title so Playwright can still enforce visibility and hit testing.
    const title = productsMenu.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," lz-submenu-title ")][1]')
    if (await title.count() === 1 && await title.evaluate(n => n.innerText.trim() === '产品管理')) {
      await checkMenu(title)
      await title.click({ timeout: 3000 })
    } else await productsMenu.click({ timeout: 3000 })
  }
  await roomLinks.first().waitFor({ state: 'visible', timeout: 8000 })
  const roomLink = await calendar.count() ? calendar : legacy
  await checkMenu(roomLink)
  const responses = new Set()
  const track = r => { if (matches(r)) responses.add(r) }
  page.on('response', track)
  try {
    const [response] = await Promise.all([page.waitForResponse(matches, { timeout: 15000 }), roomLink.click({ timeout: 3000 })])
    // The standalone product page replaces the workbench iframe. Require
    // its own scoped response and re-check the original workbench both sides.
    const merchant = page.url() === recipe.origin + '/ebooking/merchant/product#/index'
    const verifyPage = async () => {
      if (!merchant) return assertScope(true)
      await assertActive()
      if (page.url() !== recipe.origin + '/ebooking/merchant/product#/index'
        || response.request().frame() !== page.mainFrame() || responses.size !== 1 || !responses.has(response)) {
        throw new Error('MEITUAN_DATA_SCOPE_MISMATCH')
      }
    }
    await verifyPage()
    const calendarAt = now()
    const result = await readCalendar({ response, page, binding, profileId, dates, today })
    let products = result.products
    await verifyPage()
    if (merchant) {
      const rooms = result.logRooms.filter(room => !productCodes || productCodes.includes(room.code))
      if (rooms.length) products = await readMeituanRoomLog({
        page,binding,rooms,calendarIds:result.calendarIds,products,calendarAt,today,assertActive,
      })
      const home = entry('工作台')
      if (await home.count() !== 1 || !await home.evaluate(n => !!n.closest('li.lz-menu-item > a.lz-menu-item-title')
        && !n.closest('table, [role="grid"], [role="switch"], [aria-checked], input, label'))) {
        throw new Error('MEITUAN_DATA_ROOM_MENU_UNVERIFIED')
      }
      await home.click({ timeout: 3000 })
      await assertScope(true)
      if (responses.size !== 1) throw new Error('MEITUAN_DATA_SCOPE_MISMATCH')
    }
    return { products }
  } finally {
    page.off('response', track)
  }
}

async function readCalendar({ response, page, binding, profileId, dates, today }) {
  if (response.status() === 401 || response.status() === 403) throw new Error('OTA_CLOUD_LOGIN_OR_STORE_REQUIRED')
  if (response.status() !== 200 || !/json/i.test(response.headers()['content-type'] ?? '')
    || Number(response.headers()['content-length']) > 4 * 1024 * 1024) throw new Error('MEITUAN_DATA_READ_FAILED')
  const query = response.request().postDataJSON()
  const params = new URL(response.url()).searchParams
  for (const key of ['poiId', 'partnerId']) {
    if (params.has(key) && (params.getAll(key).length !== 1 || params.get(key) !== String(binding[key]))) {
      throw new Error('MEITUAN_DATA_SCOPE_MISMATCH')
    }
  }
  const scoped = { ...query, poiId: query.poiId ?? params.get('poiId'), partnerId: query.partnerId ?? params.get('partnerId') }
  assertMeituanScope(scoped, binding)
  const raw = await response.body()
  if (raw.length > 4 * 1024 * 1024) throw new Error('MEITUAN_DATA_READ_FAILED')
  const inventory = normalizeMeituanInventory(JSON.parse(raw.toString('utf8')), scoped, binding, { isolateConflicts: true })
  let products = [], logRooms = []
  for (let attempt = 0; attempt < 8; attempt++) {
    logRooms = []
    products = meituanRoomProducts(inventory, await visibleTables(page), profileId, binding, dates, today, logRooms)
    if (products.some(p => p.days.some(day => day.status !== 'UNKNOWN'))) break
    await delay(250)
  }
  // normalizeMeituanInventory rejects conflicting names for the same ID.
  const calendarIds = [...new Set(scoped.roomIds.map(String))]
  return { products, calendarIds, logRooms }
}

export async function collectRoomInventory(options) {
  const { dates, platformCode, productCodes, today, now = Date.now } = options
  const selected = dates.filter(date => date >= today && date <= shiftDay(today, 14)).sort()
  const result = !selected.length ? { products: [] }
    : platformCode === 'CTRIP' ? await readCtrip({ ...options, dates: selected })
      : await readMeituan({ ...options, dates: selected })
  const products = result.products.filter(p => !productCodes || productCodes.includes(p.code))
  const covered = selected.filter(date => products.some(p => p.days.some(day => day.date === date)))
  const partial = result.partial || productCodes?.some(code => !products.some(p => p.code === code))
    || products.some(p => p.days.length < selected.length || p.days.some(day => day.status === 'UNKNOWN'))
  return { observedAt: new Date(now()).toISOString(), covered, products,
    ...(platformCode === 'MEITUAN' && { roomLog:{ checked:products.filter(p=>p.roomLogChecked).length, total:products.length } }),
    status: !selected.length ? 'NOT_COVERED' : !covered.length ? 'UNKNOWN' : partial ? 'PARTIAL' : 'COMPLETE' }
}
