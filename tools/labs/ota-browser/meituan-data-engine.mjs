import { createHmac, randomBytes } from 'node:crypto'
import { MEITUAN_DATA_RECIPES, assertMeituanScope, normalizeMeituanBusiness,
  normalizeMeituanReviewPage } from './meituan-data-contract.mjs'
import { summarizeMeituanCommentPages } from '../../uat/meituan-comment-browser-collector.mjs'

// Uses the provider's already-authenticated page. No cookie export, injected
// credentials, signature extraction, hidden login, or automatic 403 retries.
export const collectMeituanBusiness = async ({ frame, scope, period = 'LAST_7_DAYS', now = () => new Date() }) => {
  const range = { YESTERDAY: '1', LAST_7_DAYS: '7', LAST_30_DAYS: '30' }[period]
  if (!range) throw new Error('MEITUAN_DATA_PERIOD_REQUIRED')
  const recipe = MEITUAN_DATA_RECIPES.business
  const query = { ...assertMeituanScope(scope, scope), dateRange: range, dataScope: 'vpoi', deviceType: '1' }
  if (typeof scope.propertyName !== 'string' || scope.propertyName.trim().length < 2) throw new Error('MEITUAN_DATA_SCOPE_REQUIRED')
  const assertVisibleScope = async () => {
    const url = new URL(frame.url())
    if (url.origin !== recipe.origin || !url.pathname.startsWith('/newhb-sub-app/data-center-pc/')) {
      throw new Error('MEITUAN_DATA_PAGE_REQUIRED')
    }
    const content = await frame.locator('body').innerText()
    const compact = text => text.replace(/\s+/g, '').replace(/[()]/g, c => c === '(' ? '（' : '）')
    if (!compact(content).includes(compact(scope.propertyName))) throw new Error('MEITUAN_DATA_SCOPE_MISMATCH')
  }
  await assertVisibleScope()
  const response = await frame.evaluate(async ({ recipe, query }) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    try {
      if (location.origin !== recipe.origin) return { httpStatus: null, issue: 'PAGE_CHANGED' }
      const url = new URL(recipe.path, recipe.origin)
      for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
      const response = await fetch(url.href, { method: 'GET', credentials: 'same-origin', redirect: 'error',
        headers: { Accept: 'application/json' }, signal: controller.signal })
      if (response.status !== 200) return { httpStatus: response.status }
      if (!/json/i.test(response.headers.get('content-type') ?? '')) return { httpStatus: 200, issue: 'NOT_JSON' }
      if (!response.body) return { httpStatus: 200, issue: 'EMPTY_RESPONSE' }
      const reader = response.body.getReader(), chunks = []
      let size = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          size += value.byteLength
          if (size > 1024 * 1024) { await reader.cancel(); return { httpStatus: 200, issue: 'TOO_LARGE' } }
          chunks.push(value)
        }
      } finally { reader.releaseLock() }
      const bytes = new Uint8Array(size)
      let offset = 0
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
      return { httpStatus: 200, root: JSON.parse(new TextDecoder().decode(bytes)) }
    } catch { return { httpStatus: null, issue: 'BROWSER_READ_FAILED' } }
    finally { clearTimeout(timer) }
  }, { recipe: { origin: recipe.origin, path: recipe.path }, query })
  if (response.httpStatus !== 200) throw new Error(Number.isInteger(response.httpStatus)
    ? `MEITUAN_DATA_HTTP_${response.httpStatus}` : 'MEITUAN_DATA_BROWSER_READ_FAILED')
  if (response.issue || !response.root) throw new Error('MEITUAN_DATA_RESPONSE_UNAVAILABLE')
  await assertVisibleScope()
  return normalizeMeituanBusiness(response.root, query, scope, { period, observedAt: now().toISOString() })
}

const REVIEW_PAGE = '/ebooking/merchant/comment-manage-react'
const REVIEW_LIMIT = 10
const REVIEW_MAX_PAGES = 100
const REVIEW_MAX_RESPONSE = 1024 * 1024
const reviewFrame = response => {
  try {
    const frame = response.request().frame()
    const url = new URL(frame.url())
    return url.origin === MEITUAN_DATA_RECIPES.reviews.origin && url.pathname === REVIEW_PAGE ? frame : null
  } catch { return null }
}
const reviewQuery = (response, scope, offset, replyType = '0') => {
  try {
    const recipe = MEITUAN_DATA_RECIPES.reviews
    const url = new URL(response.url())
    if (url.origin !== recipe.origin || url.pathname !== recipe.path || response.request().method() !== 'GET'
      || !reviewFrame(response)) return null
    const expected = { poiId: scope.poiId, partnerId: scope.partnerId,
      offset: String(offset), limit: String(REVIEW_LIMIT) }
    const filters = url.searchParams.getAll('replyType')
    if (filters.length !== 1 || !/^[0-7]$/u.test(filters[0])
      || (replyType !== null && filters[0] !== replyType)) return null
    for (const [key, value] of Object.entries(expected)) {
      const actual = url.searchParams.getAll(key)
      if (actual.length !== 1 || actual[0] !== String(value)) return null
    }
    return Object.fromEntries(url.searchParams)
  } catch { return null }
}
const readReviewResponse = async (response, scope, offset) => {
  if (response.status() !== 200) throw new Error(`MEITUAN_DATA_HTTP_${response.status()}`)
  const query = reviewQuery(response, scope, offset)
  if (!query) throw new Error('MEITUAN_DATA_REVIEW_SCOPE_UNVERIFIED')
  const size = Number(response.headers()['content-length'])
  if (size > REVIEW_MAX_RESPONSE) throw new Error('MEITUAN_DATA_REVIEW_RESPONSE_TOO_LARGE')
  const body = await response.body()
  if (!body || body.length > REVIEW_MAX_RESPONSE) throw new Error('MEITUAN_DATA_REVIEW_RESPONSE_UNAVAILABLE')
  let root
  try { root = JSON.parse(body.toString('utf8')) }
  catch { throw new Error('MEITUAN_DATA_REVIEW_RESPONSE_UNAVAILABLE') }
  const normalized = normalizeMeituanReviewPage(root, query, scope)
  if (normalized.page !== offset || normalized.limit !== REVIEW_LIMIT || normalized.replyFilter !== '0') {
    throw new Error('MEITUAN_DATA_REVIEW_PAGINATION_UNVERIFIED')
  }
  return { normalized, rawRows: root.data.commentList }
}
const timestampForDate = day => Date.parse(`${day}T12:00:00+08:00`)
const clickReviewPage = async (page, scope, offset, click) => {
  let clickedRequest
  const [response] = await Promise.all([
    page.waitForResponse(next => next.request() === clickedRequest
      && Boolean(reviewQuery(next, scope, offset)), { timeout: 10_000 }),
    page.waitForRequest(request => {
      // Match a request that starts with this click, not a late startup response.
      if (!reviewQuery({ url: () => request.url(), request: () => request }, scope, offset)) return false
      clickedRequest = request
      return true
    }, { timeout: 10_000 }),
    click(),
  ])
  return response
}
const allReviewTab = frame => frame.locator('.mtd-prime-tabs-nav-item')
  .filter({ hasText: /^全部评价[（(][0-9]+[)）]$/u })
const assertAllReviews = async frame => {
  if (!frame) throw new Error('MEITUAN_DATA_REVIEW_PAGE_REQUIRED')
  if (!/\bmtd-prime-tabs-nav-item-active\b/u.test(await allReviewTab(frame).getAttribute('class', { timeout: 4_000 }) ?? '')) {
    throw new Error('MEITUAN_DATA_REVIEW_FILTER_UNVERIFIED')
  }
}
const selectAllReviews = async (page, frame, scope) => {
  // The page can replace its startup "all" response with remembered unreplied
  // reviews. Switch read-only tabs to request a fresh, explicit all-review page.
  const pictures = frame.locator('.mtd-prime-tabs-nav-item')
    .filter({ hasText: /^有图评价[（(][0-9]+[)）]$/u })
  try { await pictures.click({ timeout: 4_000 }) }
  catch (error) {
    // The official feature announcement can cover the review tabs on first visit.
    const close = frame.locator('.mtd-prime-modal-wrapper:visible button.mtd-prime-modal-close')
    if (error?.name !== 'TimeoutError' || await close.count() !== 1) throw error
    await close.click({ timeout: 2_000 })
    await pictures.click({ timeout: 4_000 })
  }
  await frame.locator('.mtd-prime-tabs-nav-item-active')
    .filter({ hasText: /^有图评价[（(][0-9]+[)）]$/u }).waitFor({ state: 'visible', timeout: 4_000 })
  const response = await clickReviewPage(page, scope, 1,
    () => allReviewTab(frame).click({ timeout: 4_000 }))
  await assertAllReviews(frame)
  return response
}
const nextReviewResponse = async (page, frame, scope, offset) => {
  await assertAllReviews(frame)
  const advance = () => clickReviewPage(page, scope, offset + 1,
    () => frame.locator('li.mtd-prime-pagination-next[title="下一页"]').click({ timeout: 4_000 }))
  try { return await advance() }
  catch (error) {
    // The official review page sometimes opens a visible feature announcement
    // over its pager. Close only that observed modal and retry the same page.
    const close = frame.locator('.mtd-prime-modal-wrapper:visible button.mtd-prime-modal-close')
    if (await close.count() !== 1) throw error
    const active = await frame.locator('.mtd-prime-pagination-item-active').getAttribute('title')
    if (active !== String(offset)) throw new Error('MEITUAN_DATA_REVIEW_PAGINATION_UNVERIFIED')
    await close.click({ timeout: 2_000 })
    return advance()
  }
}

// The official merchant UI issues each signed request. We observe its natural
// responses and click its pager; we never replay a signature or copy cookies.
export const collectMeituanReviews = async ({ page, scope, businessDate, assertScope,
  now = () => new Date() }) => {
  assertMeituanScope(scope, scope)
  const parsedDate = typeof businessDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(businessDate)
    ? new Date(`${businessDate}T00:00:00Z`) : null
  if (typeof scope.propertyName !== 'string' || !scope.propertyName.trim()
    || typeof assertScope !== 'function' || !parsedDate || !Number.isFinite(parsedDate.getTime())
    || parsedDate.toISOString().slice(0, 10) !== businessDate) {
    throw new Error('MEITUAN_DATA_REVIEW_INPUT_REQUIRED')
  }
  await assertScope(true)
  let primaryError = null
  try {
    const [startupResponse] = await Promise.all([
      page.waitForResponse(response => Boolean(reviewQuery(response, scope, 1, null)), { timeout: 10_000 }),
      (async () => {
        await page.getByText('评价管理', { exact: true }).filter({ visible: true }).first()
          .locator('..').click({ timeout: 4_000 })
        await page.getByText('评价管理', { exact: true }).filter({ visible: true }).last()
          .locator('..').click({ timeout: 4_000 })
      })(),
    ])
    if (startupResponse.status() !== 200) throw new Error(`MEITUAN_DATA_HTTP_${startupResponse.status()}`)
    const initialFrame = reviewFrame(startupResponse)
    if (!initialFrame) throw new Error('MEITUAN_DATA_REVIEW_PAGE_REQUIRED')
    let response = await selectAllReviews(page, initialFrame, scope)
    const pages = [], ids = new Set(), secret = randomBytes(32)
    const monthStart = `${businessDate.slice(0, 7)}-01`
    const previousBusinessDate = new Date(parsedDate.getTime() - 86_400_000).toISOString().slice(0, 10)
    const coverageFloor = previousBusinessDate < monthStart ? previousBusinessDate : monthStart
    let previousDate = null, total = null, rawCount = 0, complete = false
    for (let offset = 1; offset <= REVIEW_MAX_PAGES; offset++) {
      const { normalized, rawRows } = await readReviewResponse(response, scope, offset)
      await assertAllReviews(reviewFrame(response))
      if (total === null) total = normalized.totalAllTime
      if (normalized.totalAllTime !== total || (total === 0 && rawRows.length !== 0)
        || (total > 0 && rawRows.length === 0)) throw new Error('MEITUAN_DATA_REVIEW_PAGINATION_UNVERIFIED')
      const rows = []
      for (let index = 0; index < rawRows.length; index++) {
        const raw = rawRows[index], item = normalized.rows[index]
        const id = raw?.id
        if (!(typeof id === 'string' && id.length > 0 && id.length <= 100)
          && !(typeof id === 'number' && Number.isFinite(id) && id > 0)) {
          throw new Error('MEITUAN_DATA_REVIEW_ID_UNVERIFIED')
        }
        const digest = createHmac('sha256', secret).update(String(id)).digest('hex')
        if (ids.has(digest)) throw new Error('MEITUAN_DATA_REVIEW_DUPLICATE')
        ids.add(digest)
        if (!item.publishedDate || item.score === null || !Number.isFinite(timestampForDate(item.publishedDate))
          || (previousDate && item.publishedDate > previousDate)) {
          throw new Error('MEITUAN_DATA_REVIEW_DATE_OR_SCORE_UNVERIFIED')
        }
        previousDate = item.publishedDate
        rows.push({ commentTime: timestampForDate(item.publishedDate), score: item.score * 10 })
      }
      rawCount += rawRows.length
      pages.push({ total, rows })
      // On the first of a month, yesterday's reviews belong to the previous month.
      if (total === 0 || rawCount >= total || previousDate < coverageFloor) { complete = true; break }
      if (rawRows.length < REVIEW_LIMIT || offset === REVIEW_MAX_PAGES) break
      const frame = reviewFrame(response)
      if (!frame) throw new Error('MEITUAN_DATA_REVIEW_PAGE_REQUIRED')
      response = await nextReviewResponse(page, frame, scope, offset)
    }
    if (!complete) throw new Error('MEITUAN_DATA_REVIEW_PAGINATION_INCOMPLETE')
    const reviewMetrics = summarizeMeituanCommentPages({ pages, businessDate,
      businessDateBasis: 'CLOUD_REQUESTED_DATE',
      validStayedOrderCountThroughPreviousBusinessDate: null })
    if (total === 0) reviewMetrics.paginationComplete = true
    if (!reviewMetrics.paginationComplete) throw new Error('MEITUAN_DATA_REVIEW_PAGINATION_INCOMPLETE')
    return { observedAt: now().toISOString(), httpStatus: 200, rootType: 'OBJECT',
      recordPath: '$.data.commentList', recordCount: rawCount, reviewMetrics }
  } catch (error) {
    primaryError = error?.name === 'TimeoutError'
      ? new Error('MEITUAN_DATA_REVIEW_RESPONSE_TIMEOUT') : error
    throw primaryError
  } finally {
    try {
      await page.getByText('工作台', { exact: true }).filter({ visible: true }).first()
        .locator('..').click({ timeout: 4_000 })
      await assertScope(true)
    } catch {
      if (!primaryError) throw new Error('MEITUAN_DATA_REVIEW_RETURN_UNVERIFIED')
    }
  }
}
