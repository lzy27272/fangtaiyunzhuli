import { setTimeout as delay } from 'node:timers/promises'

const LIVE_GROUP = ['今日实时', '昨日', '近7天', '近30天']
const BOOKING_GROUP = ['近7天', '近30天', '自定义']
const HOUR = 60 * 60 * 1000
const clockDay = ms => new Date(ms + 8 * HOUR).toISOString().slice(0, 10)
const text = (scope, label) => scope.getByText(label, { exact: true }).filter({ visible: true })

const requireOne = async (scope, label, issue = 'MEITUAN_DATA_FORECAST_PAGE_REQUIRED') => {
  const element = text(scope, label)
  if (await element.count() !== 1) throw new Error(issue)
  return element
}

const controlGroup = async (heading, labels) => {
  let section = heading
  for (let depth = 0; depth < 8; depth++) {
    section = section.locator('..')
    const counts = await Promise.all(labels.map(label => text(section, label).count()))
    if (counts.every(count => count === 1)) return section
  }
  throw new Error('MEITUAN_DATA_FORECAST_CONTROLS_UNVERIFIED')
}

const selectPeriod = async (section, label) => {
  const option = await requireOne(section, label, 'MEITUAN_DATA_FORECAST_PERIOD_UNVERIFIED')
  const isSelected = () => option.evaluate(node => {
    let candidate = node
    // The selected marker may live on the text's control or its radio wrapper.
    for (let depth = 0; candidate && depth < 4; depth++, candidate = candidate.parentElement) {
      if (candidate.matches('[aria-selected="true"],[aria-pressed="true"],[aria-checked="true"],[aria-current="true"],[data-state="active"],[data-state="checked"],.ant-radio-button-wrapper-checked')) return true
      if (candidate.matches('.mtd-btn-group.time-select > button.mtd-btn-primary')
        && candidate.parentElement.querySelectorAll(':scope > button.mtd-btn-primary').length === 1) return true
      if ([...candidate.classList].some(name => /(?:^|[-_])(?:selected|active|checked)(?:$|[-_])/i.test(name))) return true
      if (candidate.querySelector('input[type="radio"]:checked') && candidate.innerText.trim() === node.innerText.trim()) return true
    }
    return false
  }, undefined, { timeout: 4000 })
  if (await isSelected()) return
  await option.click({ timeout: 4000 })
  for (let n = 0; n < 8; n++) {
    if (await isSelected()) return
    await delay(250)
  }
  throw new Error('MEITUAN_DATA_FORECAST_PERIOD_UNVERIFIED')
}

export const meituanRealtimeTimestamp = (raw, observedAt) => {
  const match = /数据更新时间\s*[:：]\s*(\d{4})[/-](\d{1,2})[/-](\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?!\d)/u.exec(raw)
  if (!match) throw new Error('MEITUAN_DATA_FORECAST_UPDATE_UNVERIFIED')
  const [, year, month, day, hour, minute, second = '00'] = match
  const pad = value => value.padStart(2, '0')
  const stamp = `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${minute}:${second}`
  const ms = Date.parse(`${stamp}+08:00`), observed = Date.parse(observedAt)
  if (!Number.isFinite(ms) || new Date(ms + 8 * HOUR).toISOString().slice(0, 19) !== stamp) {
    throw new Error('MEITUAN_DATA_FORECAST_UPDATE_UNVERIFIED')
  }
  if (!Number.isFinite(observed) || clockDay(ms) !== clockDay(observed)) {
    throw new Error('MEITUAN_DATA_FORECAST_DATE_MISMATCH')
  }
  if (ms > observed || observed - ms > 70 * 60 * 1000) throw new Error('MEITUAN_DATA_FORECAST_UPDATE_STALE')
  return { businessDate: clockDay(ms), sourceUpdatedAt: new Date(ms).toISOString(), observedAt }
}

const readCount = async (section, label, suffix) => {
  const metric = await requireOne(section, label, 'MEITUAN_DATA_FORECAST_COUNT_UNVERIFIED')
  const values = await metric.evaluate((node, { label, suffix }) => {
    const normalize = value => value.replace(/\s+/gu, ' ').trim()
    let card = node.parentElement
    for (let depth = 0; card && depth < 6; depth++, card = card.parentElement) {
      const content = normalize(card.innerText)
      if (!content.startsWith(label)) continue
      const amount = content.slice(label.length).trim()
      const match = /^([0-9]{1,3}(?:,[0-9]{3}){1,3}|[0-9]{1,12})\s*/u.exec(amount)
      if (!match) continue
      if (!amount.slice(match[0].length).startsWith(suffix)) continue
      const number = Number(match[1].replaceAll(',', ''))
      if (Number.isSafeInteger(number) && number >= 0) return number
    }
    return null
  }, { label, suffix }, { timeout: 4000 })
  if (!Number.isSafeInteger(values)) throw new Error('MEITUAN_DATA_FORECAST_COUNT_UNVERIFIED')
  return values
}

const verifyFrame = frame => {
  const url = new URL(frame.url())
  if (url.origin !== 'https://eb.meituan.com' || url.username || url.password
    || !url.pathname.startsWith('/newhb-sub-app/data-center-pc/')) {
    throw new Error('MEITUAN_DATA_FORECAST_PAGE_REQUIRED')
  }
}

export const readMeituanRealtime = async ({ frame, now = () => new Date() }) => {
  verifyFrame(frame)
  const home = await requireOne(frame, '首页')
  await home.click({ timeout: 4000 })
  const title = text(frame, '基础经营')
  await title.waitFor({ timeout: 8000 }).catch(() => { throw new Error('MEITUAN_DATA_FORECAST_PAGE_REQUIRED') })
  const heading = await requireOne(frame, '基础经营')
  await selectPeriod(await controlGroup(heading, LIVE_GROUP), '今日实时')
  // Date controls render ahead of the metric cards. Wait for the full
  // snapshot without mixing cumulative values from successive provider updates.
  const deadline = Date.now() + 12_000
  for (;;) {
    verifyFrame(frame)
    try {
      const section = await controlGroup(heading, [...LIVE_GROUP, '曝光人数', '浏览人数', '支付订单数'])
      const before = await section.innerText({ timeout: 4000 })
      const [exposure, browse, paid] = await Promise.all([
        readCount(section, '曝光人数', '次'),
        readCount(section, '浏览人数', '人'),
        readCount(section, '支付订单数', '单'),
      ])
      const observedAt = now().toISOString()
      const after = await section.innerText({ timeout: 4000 })
      verifyFrame(frame)
      const timed = meituanRealtimeTimestamp(after, observedAt)
      if (before !== after) throw new Error('MEITUAN_DATA_FORECAST_UPDATE_CHANGED')
      return { ...timed, exposure, browse, paid }
    } catch (error) {
      if (Date.now() >= deadline || !['MEITUAN_DATA_FORECAST_CONTROLS_UNVERIFIED',
        'MEITUAN_DATA_FORECAST_COUNT_UNVERIFIED', 'MEITUAN_DATA_FORECAST_UPDATE_CHANGED',
        'MEITUAN_DATA_FORECAST_UPDATE_UNVERIFIED'].includes(error?.message)) throw error
      await delay(350)
    }
  }
}

const findChart = async heading => {
  let section = heading
  for (let depth = 0; depth < 5; depth++) {
    section = section.locator('..')
    const surfaces = section.locator('canvas, svg').filter({ visible: true })
    const usable = await surfaces.evaluateAll(elements => elements.flatMap((element, index) => {
      const rect = element.getBoundingClientRect()
      return rect.width >= 250 && rect.height >= 120
        ? [{ index, box: [rect.x, rect.y, rect.width, rect.height].join(',') }] : []
    }))
    if (usable.length && new Set(usable.map(element => element.box)).size === 1) return surfaces.nth(usable[0].index)
    if (usable.length > 1) break
  }
  throw new Error('MEITUAN_DATA_BOOKING_CHART_UNVERIFIED')
}

const readTooltip = (frame, hour) => frame.evaluate(hour => {
  const visible = element => {
    const rect = element.getBoundingClientRect(), style = getComputedStyle(element)
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0
      && rect.top < innerHeight && rect.left < innerWidth
      && style.visibility === 'visible' && style.display !== 'none' && Number(style.opacity) > 0
  }
  const candidates = new Set()
  for (const label of document.querySelectorAll('div, span')) {
    if (label.childElementCount || label.textContent.trim() !== hour || !visible(label)) continue
    let parent = label.parentElement
    for (let depth = 0; parent && depth < 4; depth++, parent = parent.parentElement) {
      const value = parent.innerText.trim().replace(/\s+/gu, ' ')
      if (!value.startsWith(hour) || value.length > 160 || !visible(parent)) continue
      const own = /我的酒店\s*([0-9]{1,3}(?:\.[0-9]{1,4})?)\s*%/u.exec(value)
      const peer = /同行均值\s*([0-9]{1,3}(?:\.[0-9]{1,4})?)\s*%/u.exec(value)
      if (own && peer) candidates.add(JSON.stringify([Number(own[1]), Number(peer[1])]))
    }
  }
  if (candidates.size !== 1) return null
  const [ownPercent, peerPercent] = JSON.parse([...candidates][0])
  return ownPercent <= 100 && peerPercent <= 100 ? { ownPercent, peerPercent } : null
}, hour)

export const readMeituanBookingHours = async ({ frame, page, now = () => new Date() }) => {
  verifyFrame(frame)
  const audience = await requireOne(frame, '人群分析', 'MEITUAN_DATA_BOOKING_PAGE_REQUIRED')
  await audience.click({ timeout: 4000 })
  await text(frame, '人群画像').waitFor({ timeout: 4000 })
  const group = await controlGroup(await requireOne(frame, '人群画像'), BOOKING_GROUP)
  await selectPeriod(group, '近7天')
  await text(frame, '24小时预订时间段').waitFor({ timeout: 8000 })
    .catch(() => { throw new Error('MEITUAN_DATA_BOOKING_CHART_UNVERIFIED') })
  const heading = await requireOne(frame, '24小时预订时间段', 'MEITUAN_DATA_BOOKING_CHART_UNVERIFIED')
  const chart = await findChart(heading)
  await chart.scrollIntoViewIfNeeded({ timeout: 4000 })
  const box = await chart.boundingBox({ timeout: 4000 }), viewport = page.viewportSize()
  if (!box || !viewport) throw new Error('MEITUAN_DATA_BOOKING_CHART_UNVERIFIED')
  const edge = Math.max(0, box.x - 3)
  const chartY = Math.min(viewport.height - 2, box.y + box.height * 0.79)
  if (chartY <= 0 || edge >= viewport.width) throw new Error('MEITUAN_DATA_BOOKING_CHART_UNVERIFIED')
  const hours = []
  const deadline = Date.now() + 20_000
  for (let hour = 0; hour < 24; hour++) {
    const expected = `${String(hour).padStart(2, '0')}:00`
    let values = null
    for (const adjustment of [0, -0.012, 0.012, -0.025, 0.025]) {
      if (Date.now() >= deadline) throw new Error('MEITUAN_DATA_BOOKING_CHART_TIMEOUT')
      const x = box.x + box.width * (0.039 + 0.94 * ((hour + 0.5) / 24) + adjustment)
      if (x <= edge || x >= viewport.width - 1) continue
      await page.mouse.move(edge, chartY)
      await delay(55)
      await page.mouse.move(x, chartY)
      await delay(220)
      values = await readTooltip(frame, expected)
      if (values) break
    }
    if (!values) throw new Error('MEITUAN_DATA_BOOKING_HOUR_UNVERIFIED')
    hours.push({ hour, ...values })
  }
  verifyFrame(frame)
  for (const key of ['ownPercent', 'peerPercent']) {
    const total = hours.reduce((sum, row) => sum + row[key], 0)
    if (Math.abs(total - 100) > 0.55) throw new Error('MEITUAN_DATA_BOOKING_DISTRIBUTION_UNVERIFIED')
  }
  return { period: 'LAST_7_DAYS', observedAt: now().toISOString(), hours }
}
