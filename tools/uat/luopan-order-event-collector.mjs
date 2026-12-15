import { normalizeLuopanOrderEvents } from './luopan-order-events.mjs'
import { readLuopanCancellations, readLuopanCreationDetails } from './luopan-cancellation-report.mjs'
import { validMetricDay } from './ota-channel-metrics.mjs'

const SEARCH_URL = 'http://bj.chinapms.com:8880/pms-web/room_order/room_order_search.do'
const INVALID = 'LUOPAN_ORDER_EVENTS_UNVERIFIED'
const invalid = () => { throw new Error(INVALID) }
const MAX_PAGES = 100

// Run inside Chromium. Only IDs, event/stay dates and page metadata leave the DOM.
// In particular the search results contain guest names, notes and card data.
async function readCreationPage({ url, number, businessDate, hotelValue, timeout }) {
  const fail = () => { throw Error('LUOPAN_ORDER_SEARCH_INVALID') }
  if (location.href !== url) fail()
  const controls = (root, echo) => {
    const forms = [...root.forms].filter(f => f.method.toLowerCase() === 'post'
      && new URL(f.getAttribute('action'), url).href === url)
    if (forms.length !== 1) fail()
    const body = new URLSearchParams(new FormData(forms[0]))
    for (const name of ['hotel_id','start_create_date','end_create_date','pageNo','pageSize']) {
      if (body.getAll(name).length !== 1) fail()
    }
    if (body.get('hotel_id') !== hotelValue) fail()
    // LuoPan remembers the previous search, including "已取消". Build a
    // fresh all-status request in memory. Reject filters in the actual
    // returned report, even if they were absent from our request.
    if (!echo) {
      body.delete('order_status_list')
      for (const field of ['order_id','company_id','living_date','commission_company_id',
        'channel_order_id','guest_market_id','biz_source_id','member_card_no','start_checkin_date',
        'end_checkin_date','start_checkout_date','end_checkout_date','guest_name','mobile',
        'booker_name','rate_promotion_id']) {
        if (body.has(field)) body.set(field,'')
      }
    }
    const allowed = ['hotel_id','pageNo','pageSize','order_by','start_create_date','end_create_date']
    if ([...body].some(([k,v]) => v && !allowed.includes(k))) fail()
    if (echo && (body.get('start_create_date') !== businessDate
      || body.get('end_create_date') !== businessDate || body.get('pageNo') !== String(number)
      || body.get('pageSize') !== '10')) fail()
    return body
  }
  const body = controls(document, false)
  body.set('start_create_date', businessDate)
  body.set('end_create_date', businessDate)
  body.set('pageNo', String(number))
  body.set('pageSize', '10')
  const response = await fetch(url, {
    method: 'POST', body, credentials: 'same-origin', mode: 'same-origin',
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeout),
  })
  if (!response.ok || response.url !== url) fail()
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html')
  const echoed = controls(doc, true)
  const text = el => el.textContent.replace(/\s+/g,' ').trim()
  const tables = [...doc.querySelectorAll('table')].filter(t => {
    const titles = [...t.querySelectorAll('th')].map(text)
    return titles.filter(x => x === '订单号').length === 1
      && titles.filter(x => x === '创建时间').length === 1
  })
  if (tables.length !== 1) fail()
  const table = tables[0]
  const titles = [...table.querySelectorAll('th')].map(text)
  const counts = [...text(doc.body).matchAll(/共\s*(\d+)\s*页\s*[,，]\s*(\d+)\s*条记录/g)]
  if (counts.length !== 1) fail()
  const total = Number(counts[0][2])
  if (Number(counts[0][1]) !== Math.ceil(total / 10)
    && !(total === 0 && counts[0][1] === '1')) fail()
  const rows = []
  const stayDate = (cells, header) => {
    const index = titles.indexOf(header)
    if (index < 0 || titles.lastIndexOf(header) !== index) return null
    const value = text(cells[index])
    return /^\d{4}-\d\d-\d\d$/.test(value) ? value : null
  }
  for (const tr of table.rows) {
    const cells = [...tr.cells]
    if (!cells.some(c => c.tagName === 'TD')) continue
    if (total === 0 && cells.length === 1 && /^(?:暂无数据|无记录|没有记录)$/.test(text(tr))) continue
    if (cells.length !== titles.length) fail()
    const links = [...cells[titles.indexOf('订单号')].querySelectorAll('a[href]')].filter(a => {
      const target = new URL(a.getAttribute('href'), url)
      return target.origin === location.origin && target.pathname === '/pms-web/room_order/order_detail.do'
        && target.searchParams.getAll('id').length === 1 && target.searchParams.get('id')
    })
    if (links.length !== 1) fail()
    // The cancellation report uses the visible order number, not the URL's ID.
    const orderId = text(links[0])
    const created = text(cells[titles.indexOf('创建时间')])
    if (!/^\d{1,24}$/.test(orderId) || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(created)) fail()
    rows.push({
      orderId, eventId: 'CREATED:' + orderId, kind: 'CREATED',
      occurredAt: created.replace(' ', 'T') + '+08:00',
      arrival: stayDate(cells,'预抵日期'), departure: stayDate(cells,'离店日期'),
    })
  }
  return {
    number, total, pageSize: 10, rows, kind: 'CREATED', hotelValue: echoed.get('hotel_id'),
    from: echoed.get('start_create_date'), through: echoed.get('end_create_date'),
  }
}

async function orderPageReader(page, deadline) {
  if (deadline <= Date.now()) invalid()
  await page.goto(SEARCH_URL, {
    waitUntil:'domcontentloaded', timeout:Math.max(1,Math.min(10000,deadline-Date.now())),
  })
  if (page.url() !== SEARCH_URL) invalid()
  return async input => {
    // The status of today's bookings says nothing about cancellations today
    // of orders created earlier. Never use it as a cancellation event source.
    const timeout = Math.min(7000,deadline - Date.now())
    if (input.kind !== 'CREATED' || timeout < 1) invalid()
    return page.evaluate(readCreationPage, { ...input, url: SEARCH_URL, timeout })
  }
}

// A result page is accepted only when the PMS echoes the requested event-date
// filter, selected hotel, current page and authoritative total. A "last"
// navigation link alone cannot prove that every event has been returned.
async function readEventPages({ readPage, kind, businessDate, hotelValue, observedAt }) {
  const rows = []
  const seen = new Set()
  let total, pageSize, pages, first
  const read = async number => {
    const result = await readPage({ kind, number, businessDate, hotelValue })
    if (result?.hotelValue !== hotelValue || result?.kind !== kind
      || result?.from !== businessDate || result?.through !== businessDate
      || result?.number !== number || !Array.isArray(result?.rows)
      || !Number.isSafeInteger(result.total) || result.total < 0 || result.total > 10000
      || !Number.isSafeInteger(result.pageSize) || result.pageSize < 1) invalid()
    if (total === undefined) {
      total = result.total
      pageSize = result.pageSize
      pages = Math.max(1, Math.ceil(total / pageSize))
      if (pages > MAX_PAGES) invalid()
    }
    if (result.total !== total || result.pageSize !== pageSize
      || result.rows.length !== Math.min(pageSize, total - (number - 1) * pageSize)) invalid()
    return result.rows
  }
  for (let number = 1; number === 1 || number <= pages; number++) {
    const page = await read(number)
    if (number === 1) first = JSON.stringify(page)
    for (const row of page) {
      if (!row?.orderId || !row.eventId || seen.has(row.eventId)
        || row.kind !== kind || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\+08:00$/.test(row.occurredAt)
        || row.occurredAt.slice(0,10) !== businessDate) invalid()
      seen.add(row.eventId)
      // An order can arrive after the forecast cutoff but before the last page.
      if (Date.parse(row.occurredAt) <= Date.parse(observedAt)) rows.push(row)
    }
  }
  if (seen.size !== total || (pages > 1 && JSON.stringify(await read(1)) !== first)) invalid()
  return rows
}

// This report only covers individual reservations. It must never add or
// remove an event, even when the report contains more recent bookings.
export function applyLuopanCreationDetails(events, details) {
  const byOrder = new Map()
  for (const d of details) byOrder.set(d.orderId, byOrder.has(d.orderId) ? null : d)
  // Full stay dates always come from the primary table. A short MM-DD label
  // on the auxiliary sheet can corroborate them but never supplies a year.
  const matches = (date, label) => date === label || date.slice(5) === label
  const matched = new Map()
  for (const event of events) {
    if (event.kind !== 'CREATED') continue
    const d = byOrder.get(event.orderId)
    if (!d || !validMetricDay(event.arrival) || !validMetricDay(event.departure)
      || event.departure < event.arrival || event.occurredAt.slice(0,16) !== d.createdMinute
      || !matches(event.arrival,d.arrival) || !matches(event.departure,d.departure)) continue
    const nights = (Date.parse(event.departure) - Date.parse(event.arrival)) / 86400000
    const roomNights = Number.isSafeInteger(d.quantity) && d.quantity > 0
      && nights > 0 && d.quantity * nights <= 1000000 ? d.quantity * nights : null
    matched.set(event.orderId, {channel:d.channel, roomNights})
  }
  return events.map(event => {
    const detail = matched.get(event.orderId)
    if (!detail) return event
    if (event.kind === 'CREATED') return {...event,...detail}
    // The source may omit a cancellation channel. It provides no proof that
    // all nights on the original booking were actually cancelled.
    return event.channel === 'UNKNOWN' ? {...event,channel:detail.channel} : event
  })
}

export async function collectLuopanOrderEvents({
  page, hotelValue, verifyScope, tenantId, hotelId, sourceScopeFingerprint,
  businessDate, observedAt, secretKey,
}) {
  const unavailable = (errorCode = INVALID) => ({ report: null, errorCode })
  try {
    if (typeof hotelValue !== 'string' || !hotelValue.trim()
      || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$/.test(observedAt)
      || observedAt.slice(0,10) !== businessDate) return unavailable()
    const deadline = Date.now() + 40000
    if (await verifyScope(deadline) !== true) return unavailable('LUOPAN_ORDER_EVENTS_SCOPE_UNVERIFIED')
    let rows = []
    const coveredKinds = []
    try {
      const readPage = await orderPageReader(page, deadline - 20000)
      rows.push(...await readEventPages({ readPage, kind:'CREATED', businessDate, hotelValue, observedAt }))
      coveredKinds.push('CREATED')
    } catch {
      // Cancellations can still be independently verified, even for older orders.
    }
    try {
      rows.push(...await readLuopanCancellations({
        page, businessDate, hotelValue, observedAt, deadline:deadline-5000,
      }))
      coveredKinds.push('CANCELLED')
    } catch {
      // Keep complete creations, leaving the cancellation count unknown.
    }
    if (!coveredKinds.length) return unavailable()
    if (rows.some(e => e.kind === 'CREATED' && e.arrival && e.departure)
      && deadline - Date.now() >= 12000) {
      try {
        const details = await readLuopanCreationDetails({
          page, businessDate, hotelValue, deadline:Math.min(deadline-8000,Date.now()+10000),
        })
        rows = applyLuopanCreationDetails(rows,details)
      } catch {
        // Auxiliary data never controls order counts or the core report.
      }
    }
    if (await verifyScope(deadline) !== true) return unavailable('LUOPAN_ORDER_EVENTS_SCOPE_UNVERIFIED')
    const report = normalizeLuopanOrderEvents({
      tenantId, hotelId, sourceScopeFingerprint, businessDate, observedAt,
      secretKey, from: businessDate + 'T00:00:00+08:00', through: observedAt,
      coveredKinds, totalRows: rows.length, paginationComplete: true, rows,
      timePrecision:coveredKinds.includes('CANCELLED') ? 'MINUTE' : 'SECOND',
    })
    return { report, errorCode: null }
  } catch {
    // Playwright errors and provider responses can contain user input. Never
    // persist them as status/error details alongside the sanitized snapshot.
    return unavailable()
  }
}
