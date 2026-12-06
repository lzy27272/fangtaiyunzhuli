import { createHmac } from 'node:crypto'

const ORIGIN = 'https://hotel.zhuzher.com'
const ACTIONS = ['预订取消', '取消订单', '担保订单自动取消']
const HEADERS = ['时间', '操作员', '行为', '详细', 'IP', '结果']
const fail = code => { throw new Error(`ZHUZHE_CLOUD_AUDIT_${code}`) }
const text = value => value.replace(/<[^>]*>/gu, '').replace(/&nbsp;|&#160;/gu, ' ')
  .replace(/&amp;/gu, '&').trim()
const validDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value)
  && Number.isFinite(Date.parse(value + 'T00:00:00Z'))
  && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value

export function parseZhuzheCloudAuditPage(html, { action, date, hash }) {
  if (typeof html !== 'string' || Buffer.byteLength(html) > 2 * 1024 * 1024
    || !ACTIONS.includes(action) || !validDay(date) || typeof hash !== 'function') fail('RESPONSE_INVALID')
  const table = html.match(/<table\b[^>]*class=["']table["'][^>]*>([\s\S]*?)<\/table>/iu)?.[1]
  if (!table) fail('RESPONSE_INVALID')
  const headers = [...table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/giu)].map(match => text(match[1]))
  if (JSON.stringify(headers) !== JSON.stringify(HEADERS)) fail('RESPONSE_INVALID')
  for (const [id, expected] of [['sdate', date], ['edate', date]]) {
    const field = [...html.matchAll(/<input\b[^>]*>/giu)]
      .map(match => match[0]).find(tag => new RegExp(`\\bid=["']${id}["']`, 'u').test(tag))
    if (!field || field.match(/\bvalue\s*=\s*["']([^"']*)["']/iu)?.[1] !== expected) fail('DATE_MISMATCH')
  }
  const dataRows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/giu)]
    .map(match => [...match[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/giu)].map(cell => text(cell[1])))
    .filter(cells => cells.length > 0)
  const declared = html.match(/共计(\d+)条/u)?.[1]
  if (declared === undefined) {
    if (!html.includes('未查询到记录') || dataRows.some(cells => cells.length === 6)) fail('RESPONSE_INVALID')
    return { total: 0, events: [] }
  }
  const total = Number(declared)
  if (!Number.isSafeInteger(total) || total < 0 || total > 1000) fail('PAGINATION_INVALID')
  const events = dataRows.map(cells => {
    if (cells.length !== 6 || cells[2] !== action
      || !/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/u.test(cells[0])
      || cells[0].slice(0, 10) !== date || !['成功', '失败'].includes(cells[5])) fail('ROW_INVALID')
    return { key: hash(JSON.stringify(cells)), occurredAt: cells[0].replace(' ', 'T') + '+08:00',
      action, success: cells[5] === '成功' }
  })
  return { total, events }
}

export async function readZhuzheCloudCancellationEvents({ cookie, scope, date, secretKey,
  fetchImpl = fetch, now = new Date() }) {
  if (!validDay(date) || !scope?.tenantId || !scope?.hotelId || !/^\d{1,20}$/u.test(scope.vendorHotelCode ?? '')
    || typeof secretKey !== 'string' || secretKey.length < 16 || !Number.isFinite(now?.getTime?.())) fail('SCOPE_INVALID')
  if (typeof cookie !== 'string' || !cookie.trim() || /[\u0000-\u001f\u007f]/u.test(cookie)
    || Buffer.byteLength(cookie) > 16384) fail('SESSION_REQUIRED')
  const hash = value => createHmac('sha256', secretKey)
    .update(JSON.stringify(['ZHUZHE_CLOUD_AUDIT_V1', scope.tenantId, scope.hotelId, scope.vendorHotelCode, value])).digest('hex')
  const chinaDay = value => new Date(value.getTime() + 8 * 3600000).toISOString().slice(0, 10)
  const scanDates = [...new Set([date, chinaDay(now), chinaDay(new Date(now.getTime() - 3600000))])]
  const events = []
  for (const sourceDate of scanDates) for (const action of ACTIONS) {
    const readPage = async page => {
      const response = await fetchImpl(ORIGIN + '/logManager.html', {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(12000),
        headers: { Cookie: cookie, 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: new URLSearchParams({ 'systemLogSearch.person': '', 'systemLogSearch.simpleid': '',
          'systemLogSearch.actions': action, 'systemLogSearch.startDate': sourceDate, 'systemLogSearch.endDate': sourceDate,
          'systemLogSearch.ip': '', 'systemLogSearch.roomNum': '', page: String(page), pageSize: '50',
          searchFlag: '1', searchUuid: '' }),
      })
      if (response.status >= 300 && response.status < 400 || [401, 403].includes(response.status)) fail('SESSION_REQUIRED')
      if (!response.ok || !response.body) fail('READ_FAILED')
      const reader = response.body.getReader(), chunks = []
      let bytes = 0
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          bytes += value.byteLength
          if (bytes > 2 * 1024 * 1024) { await reader.cancel().catch(() => {}); fail('RESPONSE_TOO_LARGE') }
          chunks.push(value)
        }
      } finally { reader.releaseLock() }
      return parseZhuzheCloudAuditPage(Buffer.concat(chunks).toString('utf8'), { action, date: sourceDate, hash })
    }
    const first = await readPage(1), rows = [...first.events]
    if (rows.length !== Math.min(50, first.total)) fail('PAGINATION_INVALID')
    for (let page = 2; page <= Math.ceil(first.total / 50); page += 1) {
      const result = await readPage(page)
      if (result.total !== first.total || result.events.length !== Math.min(50, first.total - (page - 1) * 50)) fail('PAGINATION_CHANGED')
      rows.push(...result.events)
    }
    if (rows.length !== first.total || new Set(rows.map(row => row.key)).size !== rows.length) fail('PAGINATION_INVALID')
    if (first.total > 50 && JSON.stringify((await readPage(1)).events) !== JSON.stringify(first.events)) fail('PAGINATION_CHANGED')
    events.push(...rows)
  }
  const completed = events.filter(event => event.success && Date.parse(event.occurredAt) <= now.getTime())
  return { basis: 'NATIVE_SUCCESSFUL_CANCELLATION_ACTIONS', unit: 'AUDIT_EVENT', date,
    observedAt: new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 19) + '+08:00',
    coveredDates: scanDates, totalActions: completed.filter(event => event.occurredAt.slice(0, 10) === date).length,
    lastHourActions: completed.filter(event => Date.parse(event.occurredAt) > now.getTime() - 3600000).length,
    events: completed }
}

