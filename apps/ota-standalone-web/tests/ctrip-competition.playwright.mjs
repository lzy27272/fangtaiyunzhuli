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
