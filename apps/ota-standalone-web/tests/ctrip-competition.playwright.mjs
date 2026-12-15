// Explicit offline integration check. Set OTA_CLOUD_CHROME_PATH to a Chrome
// executable and run node --test tests/ctrip-competition.playwright.mjs.
import { createRequire } from 'node:module'
import test from 'node:test'
import assert from 'node:assert/strict'
import { collectCtripData } from '../../../tools/labs/ota-browser/ctrip-data-engine.mjs'

const { chromium } = createRequire(new URL('../../../tools/uat/package.json', import.meta.url))('playwright')
const header = id => '<a class="he-ctrip-hotel-title-link" href="https://hotels.ctrip.com/hotels/' + id + '.html">模拟酒店</a>'
const menu = '<nav><a href="/datacenter/mock">竞争圈概览</a></nav>'
const flow = '<section><header><h2>APP 流量转化对比</h2><button class="tab-active">昨日</button><button>近7天</button></header>'
  + '<table><tr><th>指标</th><th>列表曝光</th><th>曝光转化率</th><th>下单转化率</th></tr>'
  + '<tr><td>本店</td><td>1,366</td><td>15.30%</td><td>7.66%</td></tr>'
  + '<tr><td>竞争圈均值</td><td>906</td><td>15.67%</td><td>2.31%</td></tr>'
  + '<tr><td>本店排名</td><td>第6</td><td>第10</td><td>第19</td></tr></table></section>'
const comparison = '<section><header><h2>经营对比</h2><button id="live" aria-selected="false">实时</button><button>昨日</button></header>'
  + '<table><tr><th>指标</th><th>本店</th><th>竞争圈均值</th><th>排名</th></tr>'
  + '<tr><td>APP访客</td><td>230</td><td>178</td><td>第11名</td></tr>'
  + '<tr><td>APP详情页转化率</td><td id="rate">12.45%</td><td>4.67%</td><td>第16名</td></tr></table></section>'
  + '<script>document.querySelector("#live").onclick = function(){ this.setAttribute("aria-selected", "true");'
  + 'setTimeout(() => document.querySelector("#rate").textContent="3.91%", 600) }</script>'
const cards = '<section><h2>经营对比</h2><button aria-selected="true">实时</button>'
  + '<div><strong>APP 详情页转化率</strong><p>本店：3.91%</p><p>竞争圈均值：4.67%</p><p>排名：16</p></div>'
  + '<div><strong>APP 访客</strong><p>本店：230</p><p>排名：11</p></div></section>'

test('read-only eBooking DOM replay with delayed identity, stale tab contents and independent ranks', async t => {
  const browser = await chromium.launch({ executablePath: process.env.OTA_CLOUD_CHROME_PATH, headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' })
  const page = await context.newPage()
  let overview = comparison, hotelId = '1234567'
  await context.route('**/*', route => {
    const path = new URL(route.request().url()).pathname
    const markup = path === '/home' ? header('1234567') : '<script>setTimeout(() => document.querySelector("main")'
      + '.insertAdjacentHTML("beforeend",' + JSON.stringify(header(hotelId)) + '), 300)</script>'
    return route.fulfill({ contentType: 'text/html;charset=UTF-8',
      body: '<html><main>' + markup + menu + (path === '/datacenter/mock' ? overview : flow) + '</main></html>' })
  })
  const run = async () => {
    await page.goto('https://ebooking.ctrip.com/home')
    return collectCtripData({ page, hotelId: '1234567', profileId: 'test', now: () => new Date('2026-12-14T12:52:00Z'),
      liveOnly: true, assertScope: async () => {
        if (await page.locator('a.he-ctrip-hotel-title-link').count() !== 1) throw new Error('CTRIP_DATA_SCOPE_MISMATCH')
      },
      read: async () => ({ visitorTotal: 230, competitorAvgNumber: 178, visitorRank: 11, lastVisitorTotal: 123 }) })
  }
  for (overview of [comparison, cards]) {
    const { live, yesterdayExposure } = (await run()).datasets.traffic.data
    assert.equal(live.rank, 11)
    assert.equal(live.detailConversion.value, 3.91)
    assert.equal(live.detailConversion.rank, 16)
    assert.equal(live.detailConversion.peer, 4.67)
    assert.equal(yesterdayExposure.date, '2026-12-13')
    assert.equal(yesterdayExposure.value, 1366)
    assert.equal(yesterdayExposure.rank, 6)
    assert.equal(yesterdayExposure.peer, 906)
    assert.equal(yesterdayExposure.conversionPercent, 15.3)
  }
  hotelId = '1111111'
  await assert.rejects(run(), /CTRIP_DATA_SCOPE_MISMATCH/)
})

// Replay the observed 002 layout with synthetic controls. No customer page,
// credentials, remote requests or pre-existing browser profile are required.
test('002 collapsed navigation, recurring audio notice and 上周 → 实时 three-column cards', async t => {
  const browser = await chromium.launch({ executablePath: process.env.OTA_CLOUD_CHROME_PATH, headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' })
  const page = await context.newPage()
  const metric = (name, own, peer, rank, unit = '') => '<section><h4><span>' + name + '</span><i title="指标说明"></i></h4>'
    + '<div class="columns"><div><div>您的酒店</div><b>' + own + '</b><small>' + unit + '</small></div>'
    + '<div><div>竞争圈平均</div><b>' + peer + '</b><small>' + unit + '</small></div>'
    + '<div><div><span>竞争圈排名</span><i>﹥</i></div><b>' + rank + '</b></div></div></section>'
  const dashboard = '<div class="columns">' + metric('携程APP访客', 32, 33, 10)
    + metric('携程APP转化率', '<span id="own">18.93</span>', '2.91', 4, '%')
    + metric('预订订单量', 5, 3, 2) + '</div>'
  let date = '', hotel = '1234567'
  await context.route('**/*', route => route.fulfill({ contentType: 'text/html;charset=UTF-8',
    body: '<style>.picked{color:#166dee;border:1px solid #166dee}.columns{display:flex;gap:16px;}'
      + '#notice{position:fixed;inset:0;background:#fffc;z-index:5}</style>'
      + '<main>' + header('1234567') + '<aside><button id="center" aria-label="数据中心">' + (date ? '📊' : '数据中心') + '</button>'
      + '<button id="group" hidden>竞争圈动态</button><button id="overview" hidden>竞争圈概览</button></aside>'
      + '<section id="report" hidden><header><h3>经营对比</h3><button id="live">实时</button><button>昨日</button>'
      + '<button id="week" class="picked">上周</button><button>上月</button><button>自定义</button>'
      + '<input type="text" placeholder="开始日期 - 结束日期" value="' + date + '"></header>' + dashboard + '</section>'
      + '<aside>其他确认<button onclick="events.push(999)">知道了</button></aside>'
      + '<div id="notice"><div>语音通知自动播放失败</div><div>您可以尝试在浏览器设置<button onclick="events.push(998)">打开设置</button></div>'
      + '<button onclick="events.push(0);notice.hidden=true">知道了</button><button onclick="events.push(997)">再听一次</button></div>'
      + '<script>const events=[];center.onclick=()=>{events.push(1);group.hidden=false;notice.hidden=false};'
      + 'group.onclick=()=>{events.push(2);overview.hidden=false;notice.hidden=false};'
      + 'overview.onclick=()=>{events.push(3);report.hidden=false;notice.hidden=false};'
      + 'live.onclick=()=>{events.push(4);live.className="picked";week.className="";'
      + 'setTimeout(()=>{own.textContent="6.25";document.querySelector("a").href="https://hotels.ctrip.com/hotels/'
      + hotel + '.html"},600)}</script></main>' }))
  const run = async () => {
    await page.goto('https://ebooking.ctrip.com/home')
    return collectCtripData({ page, hotelId: '1234567', profileId: 'test', now: () => new Date('2026-12-14T12:52:00Z'),
      liveOnly: true, includeYesterdayExposure: false, assertScope: async () => {
        const href = await page.locator('a.he-ctrip-hotel-title-link').getAttribute('href')
        if (href !== 'https://hotels.ctrip.com/hotels/1234567.html') throw new Error('CTRIP_DATA_SCOPE_MISMATCH')
      },
      read: async () => ({ visitorTotal: 32, competitorAvgNumber: 33, visitorRank: 10, lastVisitorTotal: 45 }) })
  }
  const { live, competitionStatus } = (await run()).datasets.traffic.data
  assert.deepEqual(await page.evaluate(() => events), [0, 1, 0, 2, 0, 3, 0, 4])
  assert.equal(competitionStatus.detailConversion, 'COMPLETE')
  assert.equal(live.rank, 10)
  assert.equal(live.detailConversion.value, 6.25)
  assert.equal(live.detailConversion.peer, 2.91)
  assert.equal(live.detailConversion.rank, 4)
  date = '2026-12-13'
  const stale = (await run()).datasets.traffic.data
  assert.deepEqual(await page.evaluate(() => events), [0, 1, 0, 2, 0, 3, 0, 4])
  assert.equal(stale.competitionStatus.detailConversion, 'READ_FAILED')
  assert.equal(stale.live.detailConversion, undefined)
  date = ''
  hotel = '7654321'
  await assert.rejects(run(), /CTRIP_DATA_SCOPE_MISMATCH/)
})

test('002 overview verifies the yesterday Ctrip tab and reads list exposure and conversion without the comparison decimals', async t => {
  const browser = await chromium.launch({ executablePath: process.env.OTA_CLOUD_CHROME_PATH, headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' })
  const page = await context.newPage()
  const clicks = []
  page.on('console', message => clicks.push(message.text()))
  const metric = (label, own, delta, peer, rank, unit = '') => '<section><h4>' + label + '</h4>'
    + '<div style="display:flex"><div><span>您的酒店</span><div><b>' + own + '</b><span>' + unit + '</span>'
    + '<small>' + delta + '</small></div></div><div><span>竞争圈平均</span><div>' + peer + unit + '</div></div>'
    + '<div><span>竞争圈排名 ﹥</span><div>' + rank + '</div></div></div></section>'
  const yesterday = metric('列表页曝光', '1,661', '0.76', '1,071', 6)
    + metric('APP详情页访客', '259', '0.21', '170', 5)
    + metric('列表页曝光转化', '15.59', '1.72%', '15.87', 16, '%')
  const previousWeek = metric('列表页曝光', '9,833', '0.13', '8,271', 8)
    + metric('列表页曝光转化', '24.93', '2.78%', '21.56', 12, '%')
  const path = '/ebkgrowth/datacenter/competition/competitionprofile'
  let ctrip = true
  await context.route('**/*', route => route.fulfill({ contentType: 'text/html;charset=UTF-8',
    body: '<main>' + header('1234567')
      + '<nav><button role="tab" aria-selected="true" onclick="console.log(999)"><span>竞争圈概览</span></button></nav>'
      + cards + '<section><header><h3>APP 流量转化对比</h3><button aria-selected="' + ctrip + '">携程</button>'
      + '<button aria-selected="' + !ctrip + '">去哪儿</button><button id="yday" aria-pressed="false">昨日</button>'
      + '<button id="week" aria-pressed="true">上周</button><button>上月</button><button>自定义</button></header>'
      + '<div id="stats">' + previousWeek + '</div></section>'
      + '<script>history.replaceState(null,"","' + path + '");yday.onclick=()=>{console.log(1);'
      + 'yday.setAttribute("aria-pressed","true");week.setAttribute("aria-pressed","false");'
      + 'setTimeout(()=>{stats.innerHTML=' + JSON.stringify(yesterday) + '},600)}</script></main>' }))
  const run = async () => {
    await page.goto('https://ebooking.ctrip.com/home')
    const result = await collectCtripData({ page, hotelId: '1234567', profileId: 'test', liveOnly: true,
      now: () => new Date('2026-12-14T12:52:00Z'), assertScope: async () => {
        if (new URL(page.url()).pathname !== path) throw new Error('CTRIP_DATA_SCOPE_MISMATCH')
      },
      read: async () => ({ visitorTotal: 32, competitorAvgNumber: 33, visitorRank: 10, lastVisitorTotal: 45 }) })
    return result.datasets.traffic.data
  }
  const data = await run()
  assert.deepEqual(clicks, ['1'])
  assert.deepEqual(data.competitionStatus, { yesterdayExposure: 'COMPLETE', detailConversion: 'COMPLETE' })
  assert.deepEqual(data.yesterdayExposure, { date: '2026-12-13', value: 1661, peer: 1071, rank: 6,
    conversionPercent: 15.59, peerConversionPercent: 15.87, conversionRank: 16,
    observedAt: '2026-12-14T12:52:00.000Z', sourceUpdatedAt: null })
  ctrip = false
  const other = await run()
  assert.equal(other.competitionStatus.yesterdayExposure, 'READ_FAILED')
  assert.equal(other.yesterdayExposure, undefined)
  assert.equal(other.live.rank, 10)
  assert.equal(other.live.detailConversion.value, 3.91)
})
