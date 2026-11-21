// Read only the 016 hotel's night-audit record and current business date.
// The caller has selected hotel 8061028 and supplies its verified business date.
const HOTEL = Object.freeze({
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016', vendorHotelCode: '8061028',
})
const PMS = 'https://pmsplus.zhuzher.com'
const BUSINESS = 'https://bapi.zktsoft.com/pms-gateway/hotel/business/get'
const AUDIT = 'https://bapi.zktsoft.com/pms-gateway/hotel/night/audit/pageRecords'
const PAGE_SIZE = 30
const MAX_PAGES = 20
const MAX_BYTES = 1024 * 1024
const fail = code => { throw new Error(code) }
const validDay = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}
const previousDay = now => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).filter(part => part.type !== 'literal')
    .map(part => [part.type, Number(part.value)]))
  return new Date(Date.UTC(p.year, p.month - 1, p.day) - 86_400_000)
    .toISOString().slice(0, 10)
}
const postBody = (request, endpoint) => {
  if (!request || typeof request.url !== 'function'
    || typeof request.method !== 'function'
    || typeof request.postDataJSON !== 'function') {
    fail('AUDIT_REQUEST_CONTRACT_MISMATCH')
  }
  let url
  let method
  try { url = request.url(); method = request.method() }
  catch { fail('AUDIT_REQUEST_CONTRACT_MISMATCH') }
  if (url !== endpoint || method !== 'POST') fail('AUDIT_REQUEST_CONTRACT_MISMATCH')
  let body
  try { body = request.postDataJSON() }
  catch { fail('AUDIT_REQUEST_CONTRACT_MISMATCH') }
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || String(body.hotelCode ?? '') !== HOTEL.vendorHotelCode) {
    fail('ZHUZHE_HOTEL_SCOPE_MISMATCH')
  }
  return body
}
const rootOf = async (response, source = 'AUDIT') => {
  if (!response || typeof response.status !== 'function'
    || typeof response.body !== 'function') fail(`${source}_RESPONSE_INVALID`)
  let status
  try { status = response.status() }
  catch { fail(`${source}_RESPONSE_INVALID`) }
  if (status !== 200) fail(`${source}_HTTP_FAILED`)
  let bytes
  try { bytes = await response.body() }
  catch { fail(`${source}_BODY_UNAVAILABLE`) }
  if (!Buffer.isBuffer(bytes)) fail(`${source}_BODY_INVALID`)
  try {
    if (bytes.length > MAX_BYTES) fail(`${source}_RESPONSE_TOO_LARGE`)
    let root
    try { root = JSON.parse(bytes.toString('utf8')) }
    catch { fail(`${source}_JSON_INVALID`) }
    if (String(root?.code) !== '200') fail(`${source}_BUSINESS_ERROR`)
    return root
  } finally { bytes.fill(0) }
}

// Capture only the verified business date while the response body is still
// available. Playwright can discard the body after later page navigations.
export const captureZhuzhe016BusinessContext = async ({ response, hotel }) => {
  if (!hotel || Object.entries(HOTEL).some(([key, value]) => hotel[key] !== value)) {
    fail('AUDIT_SCOPE_INVALID')
  }
  let request
  try { request = response?.request?.() }
  catch { fail('AUDIT_REQUEST_CONTRACT_MISMATCH') }
  postBody(request, BUSINESS)
  const root = await rootOf(response, 'AUDIT_BUSINESS_CONTEXT')
  const businessDate = root?.data?.businessDate
  if (!validDay(businessDate)) fail('AUDIT_BUSINESS_DATE_INVALID')
  return {
    state: 'ZHUZHE_BUSINESS_CONTEXT_VERIFIED', ...HOTEL, businessDate,
  }
}
const auditModifiedAt = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/u.test(value)) {
    fail('AUDIT_MODIFIED_AT_INVALID')
  }
  const parsed = new Date(`${value.replace(' ', 'T')}+08:00`)
  if (Number.isNaN(parsed.getTime())) fail('AUDIT_MODIFIED_AT_INVALID')
  return parsed.toISOString()
}

export const summarizeZhuzhe016NightAudit = ({
  hotel, businessDate, requestedBusinessDate, roots, now = new Date(),
}) => {
  if (!hotel || Object.entries(HOTEL).some(([key, value]) => hotel[key] !== value)
    || !validDay(businessDate) || !validDay(requestedBusinessDate)
    || requestedBusinessDate !== previousDay(now)
    || !Array.isArray(roots) || roots.length < 1 || roots.length > MAX_PAGES) {
    fail('AUDIT_SCOPE_INVALID')
  }
  const counts = { completed: 0, failed: 0, inProgress: 0, unknown: 0 }
  const seen = new Set()
  let total
  let totalPage
  let completedAt = null
  let rowHotelCodePresent = 0
  for (let index = 0; index < roots.length; index += 1) {
    const root = roots[index]
    const data = root?.data
    if (String(root?.code) !== '200' || !data
      || !Number.isSafeInteger(data.total) || data.total < 0
      || data.total > MAX_PAGES * PAGE_SIZE
      || !Number.isSafeInteger(data.totalPage) || data.totalPage < 0
      || data.totalPage > MAX_PAGES
      || !Array.isArray(data.datas) || data.datas.length > PAGE_SIZE) {
      fail('AUDIT_PAGINATION_INVALID')
    }
    if (total === undefined) {
      total = data.total
      totalPage = data.totalPage
      if (total === 0 ? ![0, 1].includes(totalPage)
        : totalPage !== Math.ceil(total / PAGE_SIZE)) fail('AUDIT_PAGINATION_INVALID')
      if (roots.length !== Math.max(1, totalPage)) fail('AUDIT_PAGINATION_INCOMPLETE')
    } else if (total !== data.total || totalPage !== data.totalPage) {
      fail('AUDIT_PAGINATION_CHANGED')
    }
    if (data.currPage !== undefined && data.currPage !== index + 1) {
      fail('AUDIT_PAGINATION_INVALID')
    }
    for (const row of data.datas) {
      if (row?.businessDate !== requestedBusinessDate) fail('AUDIT_DATE_MISMATCH')
      if (row.hotelCode !== undefined) {
        rowHotelCodePresent += 1
        if (String(row.hotelCode) !== HOTEL.vendorHotelCode) fail('AUDIT_HOTEL_MISMATCH')
      }
      const id = row?.nightAuditNo
      if ((typeof id !== 'string' && typeof id !== 'number')
        || seen.has(String(id))) fail('AUDIT_RECORD_ID_INVALID')
      seen.add(String(id))
      if (row.state === 1) {
        counts.completed += 1
        completedAt = auditModifiedAt(row.gmtModified)
      } else if (row.state === 2) counts.failed += 1
      else if (row.state === 0) counts.inProgress += 1
      else fail('AUDIT_STATE_UNKNOWN')
    }
  }
  if (seen.size !== total) fail('AUDIT_PAGINATION_INCOMPLETE')
  const observedAt = new Date().toISOString()
  if (completedAt && completedAt > observedAt) fail('AUDIT_MODIFIED_AT_IN_FUTURE')
  return {
    state: 'SHADOW_NIGHT_AUDIT_READ_ONLY', ...HOTEL,
    scopeVerified: true, businessDate: requestedBusinessDate,
    requestedBusinessDate, currentBusinessDate: businessDate,
    observedAt, currentBusinessDateAdvanced: businessDate > requestedBusinessDate,
    recordCount: total, stateCounts: counts,
    uniqueCompletedRecord: counts.completed === 1,
    completedAuditModifiedAt: counts.completed === 1 ? completedAt : null,
    completedAuditModifiedAtFormat: counts.completed === 1 ? 'LOCAL_SHANGHAI' : null,
    paginationVerified: true, rowHotelCodePresent,
    responseCode: '200', persisted: false,
  }
}

export const probeZhuzhe016NightAuditInContext = async ({
  context, page, businessContext, hotel, now = new Date(),
}) => {
  if (!context?.request?.post || !page?.goto || !page?.waitForRequest) {
    fail('AUDIT_BROWSER_CONTEXT_REQUIRED')
  }
  if (!businessContext
    || businessContext.state !== 'ZHUZHE_BUSINESS_CONTEXT_VERIFIED'
    || Object.entries(HOTEL).some(([key, value]) => businessContext[key] !== value)
    || !validDay(businessContext.businessDate)) {
    fail('AUDIT_BUSINESS_CONTEXT_INVALID')
  }
  const businessDate = businessContext.businessDate
  const date = previousDay(now)
  const pending = page.waitForRequest(request => request.url() === AUDIT
    && request.method() === 'POST', { timeout: 20_000 })
  void pending.catch(() => {})
  await page.goto(`${PMS}/operation/nightaudit/log`, {
    waitUntil: 'domcontentloaded', timeout: 30_000,
  })
  const location = new URL(page.url())
  if (location.origin !== PMS || location.pathname !== '/operation/nightaudit/log') {
    fail('AUDIT_PAGE_UNAVAILABLE')
  }
  const request = await pending
  const body = postBody(request, AUDIT)
  const allowed = new Set(['hotelCode', 'geBusinessDate', 'leBusinessDate',
    'createUser', 'index', 'size'])
  if (Object.keys(body).some(key => !allowed.has(key))) fail('AUDIT_UI_FILTER_UNEXPECTED')
  const headers = Object.fromEntries(Object.entries(await request.allHeaders())
    .filter(([key]) => !['host', 'content-length', 'accept-encoding', 'connection']
      .includes(key.toLowerCase())))
  const roots = []
  let totalPages
  for (let index = 1; index <= (totalPages ?? 1); index += 1) {
    if (index > MAX_PAGES) fail('AUDIT_PAGE_LIMIT')
    const response = await context.request.post(AUDIT, {
      headers,
      data: { ...body, hotelCode: HOTEL.vendorHotelCode,
        geBusinessDate: date, leBusinessDate: date,
        createUser: '', index, size: PAGE_SIZE },
      timeout: 15_000, failOnStatusCode: false,
    })
    const root = await rootOf(response)
    roots.push(root)
    totalPages = root?.data?.totalPage
    if (totalPages === 0) break
  }
  return summarizeZhuzhe016NightAudit({
    hotel, businessDate, requestedBusinessDate: date, roots, now,
  })
}
