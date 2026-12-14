import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { CTRIP_DATA_RECIPES, inventoryQuery, normalizeCtripCatalog, normalizeCtripInventory, shiftDay } from './ctrip-data-contract.mjs'
import { fetchCtripData, rediscoverCtripData } from './ctrip-data-engine.mjs'
import { MEITUAN_DATA_RECIPES, normalizeMeituanInventory } from './meituan-data-contract.mjs'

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

// Meituan numeric status/switch flags are deliberately not assigned meanings.
// Interpret only an explicit, uniquely dated, visible room cell of a verified
// room in the matching API response. Missing quantity is distinct from zero.
export const readVisibleRoomCell = text => {
  const line = String(text ?? '').trim().replace(/\s+/gu, ' ')
  const status = /^(?:已关房|关房中|已关闭|已停售)$/.test(line) ? 'CLOSED'
    : /^(?:售罄|已售罄|满房|已满房)$/.test(line) ? 'SOLD_OUT'
    : /^(?:限售|无有效价格|限连住|限制预订)$/.test(line) ? 'RESTRICTED'
    : /^(?:可订|可售|可预订)(?:\s*[:：]?\s*\d{1,5}\s*间)?(?:\s+[¥￥]\d+(?:\.\d{1,2})?)?$/.test(line) ? 'OPEN' : 'UNKNOWN'
  const quantity = line.match(/(\d{1,5})\s*间/)
  const price = line.match(/[¥￥](\d+(?:\.\d{1,2})?)$/)
  const available = status === 'OPEN' && quantity ? Number(quantity[1]) : null
  return { status: available === 0 ? 'UNKNOWN' : status, available,
    price: status === 'OPEN' && Number(price?.[1]) > 0 ? Number(price[1]) : null }
}

export const meituanRoomProducts = (inventory, tables, profileId, binding, dates) => {
  const products = []
  for (const room of inventory.rooms) {
    const name = clean(room.name)
    if (!name) continue
    const uniqueRoom = inventory.rooms.filter(r => clean(r.name) === name).length === 1
    const matched = tables.filter(table => uniqueRoom && /^(房型|房型名称|销售房型)$/.test(table.header[0])
      && table.rows.some(row => row[0] === name))
    const table = matched.length === 1 ? matched[0] : null
    const candidates = table?.rows.filter(row => row[0] === name) ?? []
    const plans = /^(套餐|套餐名称|销售产品|产品名称)$/.test(table?.header[1])
    // A product row must carry its own room identity. Merged cells, truncated
    // tables and duplicate plans cannot prove all products are closed.
    const valid = candidates.length > 0 && !table.incomplete && table.rows.every(r=>r.length === table.header.length)
      && (plans ? candidates.every(row => clean(row[1]) && clean(name + ' · ' + row[1]))
        && new Set(candidates.map(r=>r[1])).size === candidates.length : candidates.length === 1)
    for (const line of valid ? candidates : [null]) {
      const product = Boolean(line && plans)
      const days = room.days.filter(day => dates.includes(day.date)).map(({ date }) => {
        const col = table?.header.indexOf(date) ?? -1
        const value = line && col > (product ? 1 : 0) && col === table.header.lastIndexOf(date)
          ? readVisibleRoomCell(line[col]) : { status:'UNKNOWN',available:null }
        return { date,basis:product?'PRODUCT':'BASIC_ROOM',...value,updatedAt:line && table.updatedAt || null }
      })
      const id = product ? room.roomId + '\0' + line[1] : room.roomId
      products.push({ code:roomProductCode(profileId,binding.poiId,id),name:product ? name + ' · ' + line[1] : name,days })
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
      return [...document.querySelectorAll('table')].filter(shown).slice(0, 12).flatMap(table => {
        const rows = [...table.rows].filter(shown)
        if (!rows.length || rows.length > 201 || !rows[0].cells[0]
          || !/^(房型|房型名称|销售房型)$/.test(text(rows[0].cells[0]))) return []
        const incomplete = rows.some(row => [...row.cells].some(cell => cell.rowSpan !== 1 || cell.colSpan !== 1))
          || Boolean(table.closest('[aria-busy=true]'))
          || Boolean(table.parentElement?.querySelector('[aria-label="下一页"]:not([disabled]):not([aria-disabled=true])'))
        const cells = rows.map(row => [...row.cells].filter(shown).slice(0, 92).map(text))
        const header = cells.shift().map(label => label.replace(/^(\d{4})[/.](\d\d)[/.](\d\d)$/, '$1-$2-$3'))
        if (!header.some(value => /^\d{4}-\d\d-\d\d$/.test(value))) return []
        const stamp = table.caption?.innerText.match(/(?:房态|数据)更新时间[：: ]+(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)/)
        return [{ header, rows: cells, incomplete, updatedAt: stamp ? stamp[1] + 'T' + stamp[2] + '+08:00' : null }]
      })
    }).catch(() => [])
    tables.push(...visible)
  }
  return tables
}

async function readMeituan({ page, binding, profileId, dates, assertScope }) {
  const recipe = MEITUAN_DATA_RECIPES.inventory
  const matches = response => {
    const url = new URL(response.url())
    return url.origin === recipe.origin && url.pathname === recipe.path && response.request().method() === recipe.method
  }
  await assertScope(true)
  // Only the two read-only navigation entries, never a room status button.
  const roomLink = page.getByText('房态管理', { exact: true }).first()
  if (!await roomLink.isVisible()) {
    const products = page.getByText('产品管理', { exact: true }).first()
    await products.waitFor({ state: 'visible', timeout: 8000 })
    await assertScope(true)
    await products.click({ timeout: 3000 })
  }
  await roomLink.waitFor({ state: 'visible', timeout: 8000 })
  await assertScope(true)
  const [response] = await Promise.all([page.waitForResponse(matches, { timeout: 15000 }), roomLink.click({ timeout: 3000 })])
  await assertScope(true)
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
  const raw = await response.body()
  if (raw.length > 4 * 1024 * 1024) throw new Error('MEITUAN_DATA_READ_FAILED')
  const inventory = normalizeMeituanInventory(JSON.parse(raw.toString('utf8')), {
    ...query, poiId: query.poiId ?? params.get('poiId'), partnerId: query.partnerId ?? params.get('partnerId'),
  }, binding)
  let products = []
  for (let attempt = 0; attempt < 8; attempt++) {
    products = meituanRoomProducts(inventory, await visibleTables(page), profileId, binding, dates)
    if (products.some(p => p.days.some(day => day.status !== 'UNKNOWN'))) break
    await delay(250)
  }
  await assertScope(true)
  return { products, partial: products.some(p => p.days.some(day => day.status === 'UNKNOWN')) }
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
    || products.some(p => p.days.length < selected.length)
  return { observedAt: new Date(now()).toISOString(), covered, products,
    status: !selected.length ? 'NOT_COVERED' : !covered.length ? 'UNKNOWN' : partial ? 'PARTIAL' : 'COMPLETE' }
}
