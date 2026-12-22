import { setTimeout as delay } from 'node:timers/promises'
import { CTRIP_DATA_RECIPES, ctripDataWindow, dataAssert, isoDay } from './ctrip-data-contract.mjs'

// Only the visible eBooking reports have been verified for these two metrics.
// The live visitor query and historical order series have different scopes.
const origin = 'https://ebooking.ctrip.com'
const reports = {
  // The real-time 经营对比 tooltip for 携程APP转化率 specifies eligible
  // booked orders since midnight / detail visitors. The neighbouring
  // 预订订单量 has different exclusions and cannot supply the numerator.
  detailConversion: { title: '经营对比', periods: ['实时', '今日实时'], labels: ['APP详情页转化率', '携程APP转化率'] },
  yesterdayExposure: { title: 'APP流量转化对比', periods: ['昨日', '昨天'],
    labels: ['列表页曝光', '列表曝光', '列表曝光人数', 'APP列表曝光', 'APP列表曝光人数'] },
}
const exposureRate = ['列表页曝光转化', '曝光转化率', '列表曝光转化率', '曝光至详情页转化率']
const columns = {
  own: ['本店', '本店数据', '本酒店', '我的酒店', '您的酒店'],
  peer: ['竞争圈均值', '竞争圈平均值', '竞争圈平均', '同行均值', '同行平均'],
  rank: ['排名', '名次', '竞争圈排名', '本店排名', '本店在竞争圈排名'],
}
const blank = value => /^(?:—|--?|\u2013|暂无数据|暂无|未提供)$/.test(value)
const scalar = (text, percent, integer = false) => {
  if (typeof text !== 'string' || text.length > 32) return null
  const match = percent ? /^(\d+(?:\.\d+)?)\s*%$/.exec(text)
    : /^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)人?$/.exec(text)
  if (!match) return null
  const value = Number(match[1].replaceAll(',', ''))
  return value <= (percent ? 100 : Number.MAX_SAFE_INTEGER) && (!integer || Number.isSafeInteger(value)) ? value : null
}
const position = text => {
  const match = typeof text === 'string' && /^(?:第)?([1-9]\d{0,6})(?:名|位)?$/.exec(text)
  return match ? Number(match[1]) : null
}
const updatedAt = (stamp, date, observed, live) => {
  if (!stamp) return null
  const match = /^(?:(\d{4}-\d\d-\d\d) )?([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(stamp)
  dataAssert(match, 'CTRIP_DATA_DATE_MISMATCH')
  if (!live && !match[1]) return null
  const day = match[1] || date
  const value = new Date(day + 'T' + match[2] + ':' + match[3] + ':' + (match[4] || '00') + '+08:00')
  dataAssert(Number.isFinite(+value) && value <= observed && ctripDataWindow(value).today === day
    && (live ? day === date : day >= date), 'CTRIP_DATA_DATE_MISMATCH')
  return value.toISOString()
}

export const normalizeCtripCompetition = (report, { metric, hotelId, window, observed }) => {
  const spec = reports[metric], live = metric === 'detailConversion'
  dataAssert(spec && report?.title === spec.title && Array.isArray(report.rows))
  dataAssert(report.hotelId === hotelId && /^[1-9]\d{0,14}$/.test(hotelId), 'CTRIP_DATA_SCOPE_MISMATCH')
  const current = ctripDataWindow(observed), date = live ? current.today : current.endDate
  dataAssert(current.today === window.today && current.endDate === window.endDate
    && spec.periods.includes(report.period) && (!report.dates?.length || report.dates.every(day => day === date)),
  'CTRIP_DATA_DATE_MISMATCH')
  const sourceUpdatedAt = updatedAt(report.updated, date, observed, live)
  const matching = report.rows.filter(row => spec.labels.includes(row.label))
  dataAssert(matching.length === 1)
  const [row] = matching
  if (!live && (row.label === '列表页曝光' || report.platform != null)) dataAssert(report.platform === '携程')
  if (blank(row.own)) return null
  const value = scalar(row.own, live, !live)
  dataAssert(value != null)
  const result = { date, value, rank: position(row.rank), peer: scalar(row.peer, live),
    observedAt: observed.toISOString(), sourceUpdatedAt }
  const notProvided = ['peer', 'rank'].filter(key => blank(row[key]))
  if (notProvided.length) result.notProvided = notProvided
  if (!live) {
    const rates = report.rows.filter(item => exposureRate.includes(item.label))
    const rate = rates.length === 1 ? rates[0] : null
    result.conversionPercent = scalar(rate?.own, true)
    result.peerConversionPercent = scalar(rate?.peer, true)
    result.conversionRank = position(rate?.rank)
    if (blank(rate?.own)) result.conversionUnavailable = true
    if (blank(rate?.peer)) result.peerConversionUnavailable = true
    if (blank(rate?.rank)) result.conversionRankUnavailable = true
  }
  return result
}

// Runs in the report page. Only explicitly labelled scalar cells leave the
// browser. No whole table, document text, other hotels or links are returned.
function inspectReport(heading, { title, periods, labels, rates, columns, select, origin }) {
  const visible = node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden'
  const compact = node => (node.innerText?.replace(/\s+/gu, '') || '')
    .replace(/^竞争圈排名[>﹥＞›〉]$/, '竞争圈排名')
  const all = (node, css) => [...node.querySelectorAll(css)].filter(visible)
  if (location.origin !== origin || !(location.pathname.startsWith('/datacenter/')
    || location.pathname === '/ebkgrowth/datacenter/competition/competitionprofile') || compact(heading) !== title) return null
  const hotels = all(document, 'a.he-ctrip-hotel-title-link')
  const hotelId = hotels.length === 1 && /^https:\/\/hotels\.ctrip\.com\/hotels\/([1-9]\d{0,14})\.html(?:[?#]|$)/.exec(hotels[0].href)?.[1]
  if (!hotelId) return null
  const active = node => {
    for (let n = node; n && compact(n) === compact(node); n = n.parentElement) {
      if (n.matches('[aria-selected=true],[aria-pressed=true],[aria-checked=true],:checked')
        || /(?:^|[-_\s])(active|selected|checked|current|cur|on)(?:$|[-_\s])/.test(n.className)
        || n.querySelector('input:checked')) return true
    }
    return false
  }
  const elements = 'button,a,li,span,label,div,strong,td,th,p,b,em,dt,dd,h2,h3,h4,h5,h6,[role=tab],[role=radio]'
  const named = (root, names) => all(root, elements).filter(node => names.includes(compact(node))
    && ![...node.children].some(child => visible(child) && compact(child) === compact(node)))
  let region = heading.parentElement, controls
  for (; region && region !== document.body; region = region.parentElement) {
    controls = named(region, periods)
    if (controls.length) break
  }
  if (controls?.length !== 1 || region === document.body) return null
  const [period] = controls
  // Some eBooking selectors mark the current period only by its blue
  // border and text. Require a unique selected period in the same group.
  const blue = color => {
    const rgb = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(color)
    return rgb && +rgb[3] > +rgb[1] + 40 && +rgb[3] > +rgb[2] + 20
  }
  const highlighted = node => {
    if (!blue(getComputedStyle(node).color)) return false
    for (let n = node; n && compact(n) === compact(node); n = n.parentElement) {
      if (n.matches('[aria-selected=false],[aria-pressed=false],[aria-checked=false]')) return false
      const style = getComputedStyle(n)
      if (parseFloat(style.borderTopWidth) > 0 && blue(style.borderTopColor)) return true
    }
    return false
  }
  const tabs = named(region, ['实时', '今日实时', '昨日', '昨天', '上周', '上月', '自定义'])
  let chosen = tabs.filter(active)
  if (!chosen.length && tabs.length > 1) chosen = tabs.filter(highlighted)
  const selected = chosen.length === 1 && chosen[0] === period
  if (select) return selected ? null : period
  while (!named(region, labels).length) {
    region = region.parentElement
    if (!region || region === document.body || named(region, periods).length !== 1) return null
  }
  if (all(region, '[aria-busy=true],[role=progressbar]').length
    || named(region, ['去哪儿', '同程', '合计', '全部平台']).some(active)) return null
  let platform
  if (rates.length) {
    const platforms = named(region, ['携程', '去哪儿', '同程', '合计', '全部平台'])
    // The overview can switch between 携程 and 去哪儿. An unmarked tab
    // cannot prove which dataset is visible. Old single-platform flow
    // tables have no platform selector and no 列表页曝光 card.
    if (platforms.length || location.pathname === '/ebkgrowth/datacenter/competition/competitionprofile') {
      let current = platforms.filter(active)
      if (!current.length) current = platforms.filter(highlighted)
      if (current.length !== 1 || compact(current[0]) !== '携程') return null
      platform = '携程'
    }
  }
  const dates = all(region, 'input[type=date],input[type=text],input[readonly]').flatMap(n =>
    (n.value.match(/20\d\d[-/]\d\d[-/]\d\d/g) || []).map(d => d.replaceAll('/', '-')))
  const stamps = [...region.innerText.matchAll(/(?:数据更新至|更新时间|更新于|数据截至)[：:\s]*((?:20\d\d-\d\d-\d\d )?\d\d:\d\d(?::\d\d)?)/gu)]
  if (stamps.length > 1) return null
  const rows = [], accepted = [...labels, ...rates]
  const clean = value => /^(?:[第\d,.\-—–%人名位]{1,32}|暂无数据|暂无|未提供)$/.test(value) ? value : null
  // Support either metric rows or metric columns, always keyed by their own
  // header. Never take the next numeric cell or a neighbouring visitor rank.
  const scan = matrix => {
    const [header] = matrix
    const fields = Object.entries(columns).map(([key, aliases]) =>
      [key, header.flatMap((name, i) => aliases.includes(name) ? [i] : [])])
    if (fields[0][1].length !== 1) return
    for (const cells of matrix.slice(1)) {
      const labels = cells.filter(value => accepted.includes(value))
      if (labels.length !== 1) continue
      const row = { label: labels[0] }
      for (const [field, indexes] of fields) {
        if (indexes.length === 1) row[field] = clean(cells[indexes[0]])
      }
      rows.push(row)
    }
  }
  for (const table of all(region, 'table,[role=table],[role=grid]')) {
    const matrix = all(table, 'tr,[role=row]').map(n =>
      all(n, 'th,td,[role=columnheader],[role=rowheader],[role=cell],[role=gridcell]').map(compact))
    if (matrix.length < 2 || !matrix[0].length || matrix.some(row => row.length !== matrix[0].length)) continue
    scan(matrix)
    scan(matrix[0].map((_, col) => matrix.map(row => row[col])))
  }
  // Card variant: require one metric and explicitly labelled values within
  // the same card. Unlabelled positions are never assumed to be ranks.
  const columnValue = (card, aliases, field, metric) => {
    const headers = named(card, aliases)
    if (headers.length !== 1) return null
    const [header] = headers
    let label = header
    // The rank header contains a link chevron. Only strip it when it
    // belongs to the separate header, never parse a bound like ">4".
    while (label.parentElement !== card && compact(label.parentElement) === compact(header)) {
      label = label.parentElement
    }
    const col = label.parentElement
    if (col === card || !card.contains(col)) return null
    const raw = col.innerText.replace(/\s+/gu, '')
    const prefix = label.innerText.replace(/\s+/gu, '')
    if (!raw.startsWith(prefix)) return null
    // In the daily cards a second, smaller comparison figure can follow
    // the hotel's main value in the same column. Keep the text boundary
    // between the two numbers, including when the % has its own element.
    if (field === 'own' && rates.length) {
      const walker = document.createTreeWalker(col, NodeFilter.SHOW_TEXT)
      const parts = []
      while (walker.nextNode()) {
        const node = walker.currentNode
        if (!label.contains(node) && visible(node.parentElement)) {
          parts.push(...node.textContent.split(/\s+/gu).filter(Boolean))
        }
      }
      if (parts[0] === '：' || parts[0] === ':') parts.shift()
      let primary = parts.shift() ?? ''
      if (parts[0] === '%' || parts[0] === '人') primary += parts.shift()
      const unit = rates.includes(metric) ? /^\d+(?:\.\d+)?%$/ : /^(?:\d{1,3}(?:,\d{3})+|\d+)人?$/
      if (unit.test(primary) && /^[+\-−↑↓]?\d+\.\d+%?$/.test(parts.join(''))) return primary
    }
    return clean(raw.slice(prefix.length).replace(/^[:：]/u, ''))
  }
  for (const name of named(region, accepted)) {
    if (name.closest('table,[role=table],[role=grid]')) continue
    for (let card = name.parentElement; card && region.contains(card); card = card.parentElement) {
      if (named(card, accepted).length !== 1 || named(card, ['携程APP访客', 'APP访客', 'APP详情页访客', '预订订单量']).length) break
      const row = { label: compact(name) }
      const parts = card.innerText.split(/[\n\t：:]+/).map(s => s.replace(/\s+/gu, '')).filter(Boolean)
      for (const [field, aliases] of Object.entries(columns)) {
        const column = columnValue(card, aliases, field, row.label)
        if (column) { row[field] = column; continue }
        const matches = parts.flatMap((text, i) => {
          if (aliases.includes(text)) return [clean(parts[i + 1])]
          const prefix = aliases.find(alias => text.startsWith(alias) && clean(text.slice(alias.length)))
          return prefix ? [clean(text.slice(prefix.length))] : []
        })
        if (matches.length === 1) row[field] = matches[0]
      }
      if (row.own && (row.peer || row.rank)) { rows.push(row); break }
    }
  }
  return { hotelId, title, platform, period: selected ? compact(period) : null, rows, dates, updated: stamps[0]?.[1] || null }
}

const timeout = 4000
const text = (page, label) => page.getByText(label, { exact: true }).filter({ visible: true })
const waitForHotel = async (page, assertScope) => {
  await page.locator('a.he-ctrip-hotel-title-link:visible').waitFor({ state: 'visible', timeout: 8000 })
  await assertScope(true)
}
// This narrow notification can reappear after navigation. Never dismiss an
// unrelated dialog or follow the links for settings / replaying the audio.
const dismissVoiceNotice = async page => {
  const title = text(page, '语音通知自动播放失败')
  if (await title.count() !== 1) return false
  const box = title.locator('xpath=ancestor::*[not(self::body or self::html) and contains(., "知道了") and contains(., "再听一次")][1]')
  if (await box.count() !== 1) return false
  const message = (await box.innerText({ timeout })).replace(/\s+/gu, '')
  if (message.length > 180 || !message.includes('您可以尝试在浏览器设置') || !message.includes('打开设置')
    || await box.locator('form,input,textarea').count()) return false
  const close = text(box, '知道了')
  if (await close.count() !== 1 || await text(box, '再听一次').count() !== 1) return false
  await close.click({ timeout })
  return true
}
const selectReportControl = async (page, control) => {
  dataAssert(new URL(page.url()).origin === origin, 'CTRIP_DATA_SCOPE_MISMATCH')
  await dismissVoiceNotice(page)
  try { await control.click({ timeout }) }
  catch (error) {
    if (error.name !== 'TimeoutError' || !await dismissVoiceNotice(page)) throw error
    await control.click({ timeout })
  }
}
const competitionMenu = async (page, assertScope, name) => {
  const menu = text(page, name)
  const group = text(page, '竞争圈动态')
  if (!await menu.count() && !await group.count()) {
    const center = text(page, '数据中心')
    const icon = page.locator('a,button,[role=menuitem],nav *,aside *')
      .and(page.locator('[aria-label="数据中心"],[title="数据中心"]')).filter({ visible: true })
    await center.or(icon).or(group).or(menu).first().waitFor({ state: 'visible', timeout })
    if (!await menu.count() && !await group.count()) {
      await selectReportControl(page, await center.count() ? center : icon)
      await waitForHotel(page, assertScope)
      await group.or(menu).first().waitFor({ state: 'visible', timeout })
    }
  }
  if (!await menu.count()) {
    await selectReportControl(page, group)
    await waitForHotel(page, assertScope)
  }
  await menu.first().waitFor({state:'visible',timeout})
  const selected = await menu.count() === 1 && await menu.evaluate(n =>
    !!n.closest('[role="tab"][aria-selected="true"],.he-trip-ui-tabs-tab-active'))
  if (!selected) await selectReportControl(page, menu)
  await waitForHotel(page, assertScope)
}

export const readCtripCompetition = async ({ page, metric, assertScope, onStage = () => {} }) => {
  const spec = reports[metric], live = metric === 'detailConversion'
  dataAssert(spec && typeof page?.getByText === 'function')
  const url = new URL(page.url())
  dataAssert(url.origin === origin, 'CTRIP_DATA_SCOPE_MISMATCH')
  // Enter through the existing verified flow report. Discover the competition
  // overview from its visible navigation, never synthesize an API request.
  if (!live || !url.pathname.startsWith('/datacenter/')) {
    await page.goto(origin + CTRIP_DATA_RECIPES.traffic.page, { waitUntil: 'domcontentloaded', timeout: 12000 })
    await waitForHotel(page, assertScope)
  }
  const heading = text(page, live ? '经营对比' : /^APP\s*流量转化对比$/u)
  if (!live) await heading.waitFor({ state: 'visible', timeout }).catch(() => {})
  if (live || !await heading.isVisible()) {
    onStage('MENU')
    await competitionMenu(page, assertScope, '竞争圈概览')
    if (!live) {
      await heading.waitFor({ state: 'visible', timeout }).catch(() => {})
      // A traffic ranking page alone is never evidence of exposure. Accept
      // only the exact APP report with its own yesterday selector and row.
      if (!await heading.isVisible()) {
        await competitionMenu(page, assertScope, '竞争圈榜单')
        await selectReportControl(page, text(page, '流量排名'))
      }
    }
  }
  onStage('HEADING')
  await heading.waitFor({ state: 'visible', timeout })
  await text(page, live ? /^(?:今日)?实时$/u : /^(?:昨日|昨天)$/u).first().waitFor({ state: 'visible', timeout })
  await waitForHotel(page, assertScope)
  onStage('PERIOD')
  const options = { ...spec, columns, rates: live ? [] : exposureRate, origin }
  const before = await heading.evaluate(inspectReport, options, { timeout })
  const control = await heading.evaluateHandle(inspectReport, { ...options, select: true }, { timeout })
  const change = control.asElement()
  try {
    if (change) {
      await selectReportControl(page, change)
      await waitForHotel(page, assertScope)
    }
  } finally { await control.dispose() }
  let previous
  for (let i = 0; i < 16; i++) {
    await delay(250)
    const report = await heading.evaluate(inspectReport, options, { timeout })
    onStage(!report ? 'REPORT' : !report.period ? 'PERIOD' : !report.rows.length ? 'FIELDS' : 'STABLE')
    if (!report?.period || !report.rows.some(row => spec.labels.includes(row.label) && row.own)
      || (change && JSON.stringify(report.rows) === JSON.stringify(before?.rows))) {
      previous = null
      continue
    }
    const current = JSON.stringify(report)
    if (previous === current) return report
    previous = current
  }
  throw new Error('CTRIP_DATA_READ_FAILED')
}

// The daily hotel list has no date field. Even requests for different dates
// can return the exact same list. Use the current official daily report as an
// independent date and hotel check, never the requested date on its own.
const outline = '/datacenter/inland/businessreport/outline'
const marketPath = '/datacenter/api/dataCenter/sale/fetchMarketOverViewV2'
const flowPath = '/datacenter/api/inland/marketanalysis/flowanalysis/queryFlowTransforNewV1'
const dailyPath = '/datacenter/api/dataCenter/report/getDayReportCompeteHotelReport'
const rankPath = '/restapi/soa2/24588/getCompetingRank'
const emptyFlow = Symbol('empty-flow')
const maxBytes = 1024 * 1024
const metrics = ['amount', 'bookOrderNum', 'quantity', 'totalDetailNum', 'convertionRate',
  'commentScore', 'qunarCommentScore', 'qunarDetailVisitors', 'qunarDetailCR']

const checkOutline = page => {
  const url = new URL(page.url())
  dataAssert(url.origin === origin && !/^\/login(?:\/|$)/iu.test(url.pathname), 'CTRIP_DATA_LOGIN_REQUIRED')
  dataAssert(url.pathname.replace(/\/$/u, '') === outline, 'CTRIP_DATA_SCOPE_MISMATCH')
}

// During the Shanghai day rollover these requests can select different days.
// Retain only whether both date bounds match, never the request payload.
const matchesOutlineDay = (request, businessDate) => {
  try {
    const body = request.postData()
    if (!body) return false
    if (body.trimStart().startsWith('{')) {
      const { startDate, endDate } = JSON.parse(body)
      return startDate === businessDate && (endDate === undefined || endDate === businessDate)
    }
    const form = new URLSearchParams(body)
    const start = form.getAll('startDate'), end = form.getAll('endDate')
    return start.length === 1 && start[0] === businessDate &&
      (!end.length || (end.length === 1 && end[0] === businessDate))
  } catch { return false }
}

// Listen only for the two automatic requests from this new page load.
const readOutline = async (page, hotelId, businessDate, assertScope) => {
  const pending = new WeakMap()
  const evidence = new Map()
  let dayMismatch = false
  const onRequest = request => {
    const url = new URL(request.url())
    if (request.method() !== 'POST' || url.origin !== origin || ![marketPath, flowPath].includes(url.pathname)) return
    if (!matchesOutlineDay(request, businessDate)) dayMismatch = true
    else pending.set(request, url.pathname)
  }
  const onResponse = response => {
    const path = pending.get(response.request())
    if (!path || evidence.has(path) || response.status() !== 200) return
    const headers = response.headers()
    const json = /json/iu.test(headers['content-type'] || '')
    if (Number(headers['content-length']) > maxBytes || (!json && (path !== flowPath || headers['content-type']))) return
    evidence.set(path, response.body().then(bytes => {
      if (path === flowPath && !json && bytes.length === 0) return emptyFlow
      return json && bytes.length <= maxBytes ? JSON.parse(bytes.toString('utf8')) : null
    }).catch(() => null))
  }
  page.on('request', onRequest)
  page.on('response', onResponse)
  try {
    await page.goto(origin + outline, { waitUntil: 'domcontentloaded', timeout: 20000 })
    checkOutline(page)
    await page.locator('a.he-ctrip-hotel-title-link:visible').first().waitFor({ state: 'visible', timeout: 10000 })
    await assertScope(page)
    for (let i = 0; i < 40 && !dayMismatch && evidence.size < 2; i++) await delay(250)
    checkOutline(page)
    dataAssert(!dayMismatch && evidence.size === 2, 'CTRIP_DATA_NOT_READY')
    const market = await evidence.get(marketPath)
    const flow = await evidence.get(flowPath)
    dataAssert(flow != null, 'CTRIP_DATA_NOT_READY')
    const dates = await page.evaluate(() => Array.from((document.body?.innerText || '')
      .matchAll(/(\d{4})[年/-](\d{1,2})[月/-](\d{1,2})日?\s*的?\s*数据/gu),
    ([, y, m, d]) => [y, m.padStart(2, '0'), d.padStart(2, '0')].join('-')))
    const observations = Array.isArray(flow) ? flow : flow?.data
    if (Array.isArray(observations) && observations.length) {
      for (const row of observations) {
        dataAssert(String(row?.hotelId) === hotelId || String(row?.hotelId) === '-1', 'CTRIP_DATA_SCOPE_MISMATCH')
        if (String(row.hotelId) === hotelId) dates.push(row.date)
        else if (row.date != null) dataAssert(row.date === businessDate, 'CTRIP_DATA_NOT_READY')
      }
    }
    dataAssert(!dayMismatch && dates.length && dates.every(date => date === businessDate), 'CTRIP_DATA_NOT_READY')
    dataAssert(market?.rcode === 0 && market.data && !market.data.isNotReady, 'CTRIP_DATA_NOT_READY')
    // An explicit empty 200 can accompany an inactive hotel. This case
    // requires additional dated evidence, never a default for missing counts.
    const verifyRanks = flow === emptyFlow
    if (verifyRanks) dataAssert(market.data.amount === 0 && market.data.quantity === null &&
      market.data.bookOrderNum === null, 'CTRIP_DATA_NOT_READY')
    return { market: market.data, verifyRanks }
  } finally {
    page.off('request', onRequest)
    page.off('response', onResponse)
  }
}

// Run in the isolated signed-in tab, with a fixed same-origin form endpoint.
async function dailyRequest({ path, businessDate, maxBytes, rank = false }) {
  const response = await fetch(path, {
    method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'manual',
    referrer: 'https://ebooking.ctrip.com/',
    headers: { 'Content-Type': rank ? 'application/json; charset=UTF-8' : 'application/x-www-form-urlencoded; charset=UTF-8',
      'x-ctx-currency': 'CNY', 'x-ctx-locale': 'zh-CN' },
    body: rank ? JSON.stringify({ beginDate: businessDate, dateType: 2, endDate: businessDate, platform: 'WEB', type: 1 })
      : new URLSearchParams({ nodeId: '24588', startDate: businessDate, endDate: businessDate }).toString(),
    signal: AbortSignal.timeout(30000),
  })
  if (response.type === 'opaqueredirect' || [401, 403].includes(response.status)) return { error: 'CTRIP_DATA_LOGIN_REQUIRED' }
  if (response.status !== 200 || !/json/iu.test(response.headers.get('content-type') || '')) return { error: 'CTRIP_DATA_PROVIDER_REJECTED' }
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let size = 0, json = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) { await reader.cancel(); return { error: 'CTRIP_DATA_RESPONSE_TOO_LARGE' } }
    json += decoder.decode(value, { stream: true })
  }
  return { root: JSON.parse(json + decoder.decode()) }
}

const ownId = value => {
  dataAssert((typeof value === 'string' || typeof value === 'number') &&
    /^[1-9]\d{0,15}$/u.test(String(value)) && Number.isSafeInteger(Number(value)), 'CTRIP_DATA_SCOPE_MISMATCH')
  return String(value)
}

export const normalizeCtripCircleRows = (records, hotelId) => {
  hotelId = ownId(hotelId)
  dataAssert(Array.isArray(records) && records.length > 0 && records.length <= 1000)
  const ids = new Set()
  const rows = records.map(row => {
    dataAssert(Number.isSafeInteger(row?.hotelId) && row.hotelId > 0 && !ids.has(row.hotelId))
    ids.add(row.hotelId)
    dataAssert(typeof row.hotelName === 'string' && row.hotelName.trim().length > 0 &&
      row.hotelName.length <= 250 && !/[\u0000-\u001f\u007f]/u.test(row.hotelName))
    const result = { hotelId: row.hotelId, hotelName: row.hotelName.trim() }
    dataAssert((result.hotelName === '我的酒店') === (String(row.hotelId) === hotelId), 'CTRIP_DATA_SCOPE_MISMATCH')
    for (const key of metrics) {
      const value = row[key] ?? null, rank = row[key + 'Rank'] ?? null
      if (value !== null) {
        dataAssert(Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER)
        if (/Score$/u.test(key)) dataAssert(value <= 5)
        else if (/Rate$|CR$/u.test(key)) dataAssert(value <= 100)
        else if (key !== 'amount') dataAssert(Number.isSafeInteger(value))
      }
      dataAssert(rank === null || (Number.isInteger(rank) && rank >= 0 && rank <= records.length))
      result[key] = value
      result[key + 'Rank'] = value === null || rank === 0 ? null : rank
    }
    dataAssert(metrics.some(key => result[key] !== null))
    return result
  })
  dataAssert(ids.has(Number(hotelId)), 'CTRIP_DATA_SCOPE_MISMATCH')
  return rows
}

const normalizeDailyRows = (root, hotelId, market, verifyRanks) => {
  dataAssert(root?.rcode === 0, 'CTRIP_DATA_PROVIDER_REJECTED')
  dataAssert(!root.isNotReady && root.data != null, 'CTRIP_DATA_NOT_READY')
  dataAssert(Array.isArray(root.data))
  const count = root.data.length
  dataAssert(count && count === market.competitorNumber, 'CTRIP_DATA_NOT_READY')
  // The complete single-page response can report totalRecords = totalPage = 0.
  dataAssert(!(root.totalPage > 1) && (!root.totalRecords || root.totalRecords === count))
  const rows = normalizeCtripCircleRows(root.data, hotelId)
  // An unpopulated Ctrip traffic feed can coincide with a ready sales feed.
  // Qunar alone may be all-zero even in a published report.
  dataAssert(rows.some(row => row.totalDetailNum > 0), 'CTRIP_DATA_NOT_READY')
  const own = rows.find(row => String(row.hotelId) === hotelId)
  if (verifyRanks) {
    dataAssert(own.amount === 0 && own.quantity === 0 && own.bookOrderNum === 0 &&
      own.totalDetailNum === 0 && rows.some(r => r.bookOrderNum > 0), 'CTRIP_DATA_DATE_MISMATCH')
    return rows
  }
  dataAssert(Number.isFinite(market.amount) && own.amount !== null &&
    Math.round(market.amount * 100) === Math.round(own.amount * 100) &&
    own.quantity !== null && own.quantity === market.quantity &&
    own.bookOrderNum !== null && own.bookOrderNum === market.bookOrderNum, 'CTRIP_DATA_DATE_MISMATCH')
  return rows
}

// Compare the complete order leaderboard for the selected day. An undated
// report showing all zeroes for the owner cannot identify a day on its own.
const checkOrderRanks = (root, rows) => {
  const board = root?.sellRanksBO
  dataAssert(root?.ResponseStatus?.Ack === 'Success' && root?.resStatus?.rcode === 200 &&
    root.isNotReady === false && Array.isArray(board) && board.length === rows.length, 'CTRIP_DATA_NOT_READY')
  const ranks = new Map(board.map(item => [item?.masterHotelId, item?.bookingOrdersrank]))
  dataAssert(ranks.size === rows.length && new Set(ranks.values()).size > 1 &&
    rows.every(r => r.bookOrderNumRank > 0 && ranks.get(r.hotelId) === r.bookOrderNumRank),
    'CTRIP_DATA_DATE_MISMATCH')
}

export const collectCtripCompetition = async ({ page, hotelId, businessDate, assertScope }) => {
  try {
    hotelId = ownId(hotelId)
    dataAssert(isoDay(businessDate) === businessDate, 'CTRIP_DATA_DATE_MISMATCH')
    await assertScope(page)
    dataAssert(new URL(page.url()).origin === origin, 'CTRIP_DATA_SCOPE_MISMATCH')
    const { market, verifyRanks } = await readOutline(page, hotelId, businessDate, assertScope)
    await assertScope(page)
    checkOutline(page)
    const query = async (path, rank = false) => {
      const response = await page.evaluate(dailyRequest, { path, businessDate, maxBytes, rank })
      checkOutline(page)
      await assertScope(page)
      if (response?.error) throw new Error(response.error)
      return response?.root
    }
    const rows = normalizeDailyRows(await query(dailyPath), hotelId, market, verifyRanks)
    if (verifyRanks) checkOrderRanks(await query(rankPath, true), rows)
    return { businessDate, hotelId, rows }
  } catch (error) {
    const code = /^(?:CTRIP_DATA_|OTA_CLOUD_)[A-Z_]{1,60}$/u.test(error?.message)
      ? error.message : 'CTRIP_DATA_READ_FAILED'
    throw Object.assign(new Error(code), { code })
  }
}
