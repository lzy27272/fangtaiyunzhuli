// Read the responses produced by the merchant's own visible controls. No request replay.
const endpoint = '/api/v1/ebooking/business/peer/rank/data/'
const types = ['P_LL_EXPOSE','P_LL_VIEW','P_ZH_VIEW','P_ZH_PAY']
const labels = ['曝光','浏览','浏览转化','支付转化']
const invalid = () => { throw new Error('MEITUAN_DATA_PEER_UNVERIFIED') }
const id = value => /^[1-9]\d{0,15}$/.test(String(value)) ? String(value) : invalid()
const requireFrame = frame => {
  if (!/^https:\/\/eb\.meituan\.com\/newhb-sub-app\/data-center-pc\//.test(frame.url())) invalid()
}
export function matchesPeerResponse(response, frame, scope, day, type) {
  try {
    const request = response.request(), url = new URL(response.url())
    const date = day.replaceAll('-', '')
    if (request.frame() !== frame || request.method() !== 'GET' || url.origin !== 'https://eb.meituan.com'
      || url.pathname !== endpoint + (type === 'ALL' ? 'result' : 'detail')) return false
    const params = { poiId:scope.poiId, partnerId:scope.partnerId, dateRange:'0', rankType:type, startDate:date, endDate:date }
    return Object.entries(params).every(([key,value]) => url.searchParams.getAll(key).length === 1 && url.searchParams.get(key) === value)
  } catch { return false }
}
export function verifyPeerBoards(scope, summary, traffic, conversions) {
  const size = Number(summary?.peerCnt)
  if (id(summary?.poiId) !== scope.poiId || !Number.isInteger(size) || size < 1 || size > 100
    || !Array.isArray(summary.peerRankResult)) invalid()
  const normalize = (source, index) => {
    const matches = source?.peerRankData?.filter(f => f.aiMetricName === types[index]) ?? []
    if (matches.length !== 1 || !Array.isArray(matches[0].roundRanks)) invalid()
    const ranks = matches[0].roundRanks
    if (ranks.length > size) invalid()
    const seen = new Set()
    const roundRanks = ranks.map(r => {
      const poiId = id(r.poiId), rank = Number(r.rank), percent = r.percent
      if (seen.has(poiId) || !Number.isInteger(rank) || rank < 1 || rank > size
        || !Number.isFinite(percent) || percent < 0 || percent > 100
        || typeof r.poiName !== 'string' || !r.poiName.trim() || r.poiName.length > 180
        || /[\u0000-\u001f\u007f]/u.test(r.poiName)) invalid()
      seen.add(poiId)
      return { poiId, poiName:r.poiName.trim(), rank, percent }
    })
    const own = roundRanks.find(r => r.poiId === scope.poiId)
    const checks = summary.peerRankResult.filter(r => r.metric === labels[index])
    if (checks.length !== 1) invalid()
    const rank = checks[0].rank
    if (rank != null && Number(rank) !== own?.rank) invalid()
    if (index < 2 && (!own || (rank == null && own.percent !== 0) || ranks.length !== size)) invalid()
    return { aiMetricName:types[index], roundRanks, publishedRank:rank == null ? null : Number(rank) }
  }
  const fields = [normalize(traffic,0),normalize(traffic,1)]
  const members = new Set(fields[0].roundRanks.map(r => r.poiId))
  if (fields[1].roundRanks.some(r => !members.has(r.poiId))) invalid()
  let issue
  try {
    const rates = [normalize(conversions,2),normalize(conversions,3)]
    if (rates.some(f => f.roundRanks.some(r => !members.has(r.poiId)))) invalid()
    fields.push(...rates)
  } catch { issue = '转化榜未通过核验，仅展示流量数据' }
  return { fields, issue }
}

export async function readPeerBoards({ page, frame, scope, day, assertScope, now = Date.now }) {
  const end = Date.now() + 18_000
  const timeout = () => {
    const remaining = end - Date.now()
    if (remaining <= 0) invalid()
    return Math.min(5000, remaining)
  }
  const label = s => frame.getByText(s,{ exact:true }).filter({ visible:true })
  const onResponse = type => page.waitForResponse(r => matchesPeerResponse(r,frame,scope,day,type),
    { timeout:timeout() }).then(async response => {
    const at = new Date(now()).toISOString()
    if (response.status() !== 200) invalid()
    const bytes = await response.body()
    if (bytes.length > 1024 * 1024) invalid()
    const root = JSON.parse(bytes.toString('utf8'))
    if (root?.status !== 0 || !root.data) invalid()
    return { at, data:root.data }
  }).catch(() => null)
  await assertScope()
  requireFrame(frame)
  // Initial page hydration resets the picker to yesterday. Wait for that request
  // to finish before switching dates. Its payload is never used for monitoring.
  const initial = page.waitForResponse(response => {
    try {
      const u = new URL(response.url())
      return response.request().frame() === frame && u.origin === 'https://eb.meituan.com'
        && u.pathname === endpoint + 'result' && u.searchParams.get('poiId') === scope.poiId
        && u.searchParams.get('partnerId') === scope.partnerId && u.searchParams.get('dateRange') === '1'
    } catch { return false }
  },{ timeout:timeout() }).catch(()=>null)
  await label('同行分析').click({ timeout:timeout() })
  // During route transitions the previous report can still expose its own date controls.
  await frame.locator('.mtd-tabs-item:visible').filter({ hasText:'流量榜' }).waitFor({ state:'visible', timeout:timeout() })
  await frame.getByPlaceholder('选择时间',{ exact:true }).first().waitFor({ state:'visible', timeout:timeout() })
  await label('今日实时').nth(1).waitFor({ state:'hidden',timeout:timeout() })
  if (!await initial) invalid()
  const settle = () => new Promise(resolve => setTimeout(resolve, 550))
  await settle()
  const summary = onResponse('ALL')
  await label('今日实时').click({ timeout:timeout() })
  const all = await summary
  if (!all) invalid()
  const select = async (title,type) => {
    await settle()
    requireFrame(frame)
    const tabs = frame.locator('.mtd-tabs-item:visible')
    const names = await tabs.evaluateAll(ns => ns.map(n => n.innerText.trim()))
    if (names.filter(v => v === title).length !== 1) invalid()
    const tab = tabs.nth(names.indexOf(title)), pending = onResponse(type)
    await tab.click({ timeout:timeout() })
    const result = await pending
    if (!result || !/\bmtd-tab-active\b/.test(await tab.getAttribute('class',{ timeout:timeout() }))) invalid()
    return result
  }
  const traffic = await select('流量榜','P_LL')
  const rates = await select('转化榜','P_ZH').catch(() => null)
  await assertScope()
  requireFrame(frame)
  return { ...verifyPeerBoards(scope,all.data,traffic.data,rates?.data),
    boardTimes:[all.at,traffic.at,...(rates ? [rates.at] : [])] }
}
