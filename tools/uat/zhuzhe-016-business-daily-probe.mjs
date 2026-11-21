import { parseZhuzhe016BusinessDailyCandidate } from './zhuzhe-016-final-fact.mjs'

const REPORT_PAGE = 'https://pmsplus.zhuzher.com/report/business/daily'
const REPORT_ENDPOINT = 'https://bapi.zktsoft.com/pms-report-gateway/businessAnalysis/businessDaily'
const fail = code => { throw new Error(code) }

/**
 * Read the official report in an already authenticated, 016-scoped browser.
 * No login, profile creation, file write, console output, or outbound delivery.
 * The returned aggregate is a shadow candidate until finalization is verified.
 */
export const probeZhuzhe016FinalFact = async ({
  context, page: providedPage = null, hotel, now = new Date(), timeoutMs = 20_000,
}) => {
  if (!context || typeof context.pages !== 'function'
    || typeof context.newPage !== 'function') fail('INVALID_BROWSER_CONTEXT')
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 60_000) {
    fail('INVALID_TIMEOUT')
  }
  if (providedPage && providedPage.context() !== context) fail('INVALID_BROWSER_PAGE')
  const page = providedPage ?? context.pages()[0] ?? await context.newPage()
  if (typeof page.waitForResponse !== 'function' || typeof page.goto !== 'function') {
    fail('INVALID_BROWSER_PAGE')
  }
  const responsePending = page.waitForResponse(response =>
    response.url() === REPORT_ENDPOINT
    && response.request().method() === 'POST', { timeout: timeoutMs })
  // Suppress a late timeout if navigation fails before the awaited response.
  void responsePending.catch(() => {})
  try {
    await page.goto(REPORT_PAGE, { waitUntil: 'domcontentloaded', timeout: timeoutMs })
  } catch { fail('REPORT_PAGE_UNAVAILABLE') }
  if (typeof page.url === 'function'
    && !page.url().startsWith('https://pmsplus.zhuzher.com/')) {
    fail('PMS_LOGIN_REQUIRED')
  }
  let response
  try { response = await responsePending }
  catch { fail('REPORT_RESPONSE_NOT_SEEN') }

  const postData = response.request().postData()
  if (typeof postData !== 'string' || postData.length > 100_000) fail('REPORT_REQUEST_UNSAFE')
  let requestBody
  try { requestBody = JSON.parse(postData) }
  catch { fail('REPORT_REQUEST_INVALID') }
  let responseBody
  try {
    const bytes = await response.body()
    if (!bytes || bytes.length > 2_000_000) fail('REPORT_RESPONSE_OVERSIZED')
    responseBody = JSON.parse(bytes.toString('utf8'))
  } catch (error) {
    if (error?.message === 'REPORT_RESPONSE_OVERSIZED') throw error
    fail('REPORT_RESPONSE_INVALID')
  }
  return parseZhuzhe016BusinessDailyCandidate({
    hotel, requestUrl: response.url(), requestMethod: response.request().method(),
    requestBody, httpStatus: response.status(), responseBody, now,
  })
}
