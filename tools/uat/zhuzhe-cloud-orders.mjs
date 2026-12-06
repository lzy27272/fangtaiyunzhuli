import { createHmac } from 'node:crypto'

export const ZHUZHE_CLOUD_ORDER_URL = 'https://hotel.zhuzher.com/queryCheckinData.html'
const PAGE_SIZE = 20
const MAX_ROWS = 5000
const MAX_BODY = 4 * 1024 * 1024
const FILTER = { ORDER_DATE: 'orderDate', ARRIVAL_DATE: 'sdate' }
const STATUSES = { 0: 'RESERVED', 1: 'IN_HOUSE', 2: 'SETTLED', 4: 'DEPARTED_UNSETTLED',
  6: 'CANCELED', 8: 'NO_SHOW', 9: 'CHECKIN_REVERSED', '-2': 'RESTORED' }
const ARRIVED = new Set(['IN_HOUSE', 'SETTLED', 'DEPARTED_UNSETTLED', 'RESTORED'])
const CHANNEL = { 携程: 'CTRIP', 美团: 'MEITUAN', 飞猪: 'FEIZHU', 抖音: 'DOUYIN', 门店: 'FRONT_DESK',
  前台: 'FRONT_DESK', 同程: 'TONGCHENG', 艺龙: 'ELONG', 去哪儿: 'QUNAR', 去哪: 'QUNAR', 微信: 'WECHAT', 微订房: 'WECHAT' }
const fail = code => { throw new Error(`ZHUZHE_CLOUD_ORDERS_${code}`) }
const day = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
const sourceDay = value => {
  if (day(value)) return value
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/u.test(value)
    && day(value.slice(0, 10)) ? value.slice(0, 10) : null
}
const nativeKey = value => typeof value === 'string' && value.length >= 1 && value.length <= 100
  && value === value.trim() && !/[\u0000-\u001f\u007f-\u009f]/u.test(value)
const active = status => status === 'RESERVED' || ARRIVED.has(status)

export async function readZhuzheCloudOrderRows({ cookie, scope, filter, from, through,
  cutoffAt = new Date(), secretKey, fetchImpl = globalThis.fetch }) {
  if (!Object.hasOwn(FILTER, filter) || !day(from) || !day(through) || through < from
    || Date.parse(through) - Date.parse(from) > 30 * 86_400_000
    || !(cutoffAt instanceof Date) || !Number.isFinite(cutoffAt.getTime())
    || through > new Date(cutoffAt.getTime() + 8 * 3_600_000).toISOString().slice(0, 10)) fail('DATE_INVALID')
  if (typeof cookie !== 'string' || !cookie.trim() || Buffer.byteLength(cookie) > 16_384
    || /[\u0000-\u001f\u007f]/u.test(cookie) || /^cookie\s*:/iu.test(cookie)) fail('SESSION_REQUIRED')
  if (typeof secretKey !== 'string' || secretKey.length < 16
    || !scope?.tenantId || !scope?.hotelId || !/^\d{1,20}$/u.test(scope?.vendorHotelCode ?? '')) fail('SCOPE_INVALID')
  const hash = (kind, value) => createHmac('sha256', secretKey).update(JSON.stringify([
    'ZHUZHE_CLOUD_ROOM_ORDERS_V1', scope.tenantId, scope.hotelId, scope.vendorHotelCode, kind, value,
  ])).digest('hex')
  const project = input => {
    if (!input || !Object.hasOwn(STATUSES, input.sgStatus) || !Array.isArray(input.datalist)
      || input.datalist.length > 100 || !nativeKey(input.horderid) || !nativeKey(input.gid)) fail('ROW_INVALID')
    const selected = new Map()
    for (const cell of input.datalist) {
      if (!['comefrom_title', 'sdate', 'edate'].includes(cell?.id)) continue
      if (selected.has(cell.id)) fail('ROW_INVALID')
      selected.set(cell.id, cell.value)
    }
    const arrivalDate = sourceDay(selected.get('sdate')), departureDate = sourceDay(selected.get('edate'))
    if (!arrivalDate || !departureDate || departureDate < arrivalDate
      || filter === 'ARRIVAL_DATE' && (arrivalDate < from || arrivalDate > through)) fail('ROW_DATE_INVALID')
    const channel = input.simpleChannelName?.trim() || String(selected.get('comefrom_title') ?? '').trim()
    return { key: hash('room-order', input.horderid), groupKey: hash('group', input.gid),
      status: STATUSES[input.sgStatus], channel: Object.hasOwn(CHANNEL, channel) ? CHANNEL[channel] : 'UNCLASSIFIED',
      arrivalDate, departureDate }
  }
  const deadline = AbortSignal.timeout(90_000)
  const requestPage = async (page, expectedTotal) => {
    try {
      const response = await fetchImpl(ZHUZHE_CLOUD_ORDER_URL, {
        method: 'POST', redirect: 'manual',
        signal: AbortSignal.any([deadline, AbortSignal.timeout(12_000)]),
        headers: { Accept: 'application/json', Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: new URLSearchParams({ queryCheckinParam: JSON.stringify({ sgStatus: '',
          [FILTER[filter]]: `${from},${through}`, pageSize: PAGE_SIZE, currentPage: page }) }),
      })
      if ([401, 403].includes(response.status) || response.status >= 300 && response.status < 400) fail('SESSION_REQUIRED')
      if (!response.ok || !response.body) fail('REQUEST_FAILED')
      const reader = response.body.getReader(), chunks = []
      let size = 0
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          size += value.byteLength
          if (size > MAX_BODY) { await reader.cancel().catch(() => {}); fail('RESPONSE_TOO_LARGE') }
          chunks.push(value)
        }
      } finally { reader.releaseLock() }
      let payload
      try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { fail('RESPONSE_INVALID') }
      const result = payload?.resultObj, meta = result?.pageData, total = meta?.count
      if (payload?.stateCode !== '200' || !Array.isArray(result?.tableTitle)
        || !Array.isArray(result?.tableBody) || !meta) fail('RESPONSE_INVALID')
      if (!Number.isSafeInteger(total) || total < 0 || total > MAX_ROWS
        || !Number.isSafeInteger(meta.totalPage) || meta.currentPage !== String(page)) fail('PAGINATION_INVALID')
      if (expectedTotal !== undefined && total !== expectedTotal) fail('PAGINATION_CHANGED')
      const pages = Math.ceil(total / PAGE_SIZE)
      if ((meta.totalPage !== pages && !(total === 0 && meta.totalPage === 1))
        || result.tableBody.length !== Math.min(PAGE_SIZE, Math.max(0, total - (page - 1) * PAGE_SIZE))) fail('PAGINATION_INVALID')
      return { total, pages, rows: result.tableBody.map(project) }
    } catch (error) {
      if (/^ZHUZHE_CLOUD_ORDERS_[A-Z_]+$/u.test(error?.message ?? '')) throw error
      fail('REQUEST_FAILED')
    }
  }
  const first = await requestPage(1), rows = [...first.rows]
  for (let page = 2; page <= first.pages; page += 1) rows.push(...(await requestPage(page, first.total)).rows)
  if (rows.length !== first.total || new Set(rows.map(row => row.key)).size !== rows.length) fail('PAGINATION_DUPLICATE')
  if (first.pages > 1 && JSON.stringify((await requestPage(1, first.total)).rows) !== JSON.stringify(first.rows)) fail('PAGINATION_CHANGED')
  return { scopeSignature: hash('scope', null), filter, from, through,
    observedAt: new Date(cutoffAt.getTime() + 8 * 3_600_000).toISOString().slice(0, 19) + '+08:00', rows }
}

const emptyCounts = () => ({ roomOrders: 0, active: 0, arrived: 0, canceled: 0, noShow: 0, checkinReversed: 0 })
export function summarizeZhuzheCloudOrderRows(result) {
  const totals = emptyCounts(), byChannel = {}
  for (const { channel, status } of result.rows) {
    for (const bucket of [totals, byChannel[channel] ??= emptyCounts()]) {
      bucket.roomOrders += 1
      if (active(status)) bucket.active += 1
      if (ARRIVED.has(status)) bucket.arrived += 1
      if (status === 'CANCELED') bucket.canceled += 1
      if (status === 'NO_SHOW') bucket.noShow += 1
      if (status === 'CHECKIN_REVERSED') bucket.checkinReversed += 1
    }
  }
  return { unit: 'ROOM_ORDER', filter: result.filter, from: result.from, through: result.through,
    observedAt: result.observedAt, totals: { ...totals, groupOrders: new Set(result.rows.map(row => row.groupKey)).size }, byChannel }
}

export function compareZhuzheCloudOrderRows(previous, current) {
  const elapsed = Date.parse(current?.observedAt) - Date.parse(previous?.observedAt)
  if (!Array.isArray(previous?.rows) || !Array.isArray(current?.rows) || current.filter !== 'ORDER_DATE'
    || previous.filter !== current.filter || previous.from !== current.from || previous.through !== current.through
    || current.from !== current.through || !current.scopeSignature || previous.scopeSignature !== current.scopeSignature
    || !(elapsed > 0 && elapsed <= 135 * 60_000)) return null
  const prior = new Map(previous.rows.map(row => [row.key, row]))
  const byChannel = {}, totals = { additionalVisible: 0, transitionedToCanceled: 0 }
  const increment = (key, channel) => {
    totals[key] += 1
    const bucket = byChannel[channel] ??= { additionalVisible: 0, transitionedToCanceled: 0 }
    bucket[key] += 1
  }
  for (const row of current.rows) {
    if (!prior.has(row.key)) increment('additionalVisible', row.channel)
    else if (row.status === 'CANCELED' && active(prior.get(row.key).status)) increment('transitionedToCanceled', row.channel)
  }
  return { unit: 'ROOM_ORDER', basis: 'SAME_ORDER_DATE_SNAPSHOT_DIFF', orderDate: current.from,
    intervalStartAt: previous.observedAt, intervalEndAt: current.observedAt, totals, byChannel }
}

