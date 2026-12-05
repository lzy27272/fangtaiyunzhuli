import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import {
  renderGoldenSwanMobileRepairPage,
  renderGoldenSwanMobileRepairClientScript,
} from '../../../tools/uat/golden-swan-mobile-repair-page.mjs'

const prefix = '/api/v1/ota-console/golden-swan-repair'
const token = 'synthetic-repair-token-'.padEnd(43, 'x')
const initialTime = Date.parse('2030-01-01T00:00:00Z')
const base = { state: 'IDLE', hotelCode: '017', hotelName: '合成门店',
  expiresAt: '2030-01-01T00:30:00Z', attemptsRemaining: 3 }
const waiting = { ...base, state: 'WAITING_FOR_CAPTCHA', challengeId: 'synthetic-challenge-1',
  captchaImage: 'data:image/png;base64,c3ludGhldGlj', captchaExpiresAt: '2030-01-01T00:10:00Z' }
const complete = { ...base, state: 'COMPLETE',
  collection: { status: 'SUCCEEDED', successfulSourceCount: 3, sourceCount: 3 } }
const flush = async () => { await new Promise(resolve => setImmediate(resolve)) }

class Element {
  constructor(id) {
    this.id = id
    this.hidden = ['prepare', 'form', 'retry'].includes(id)
    this.disabled = false
    this.value = ''
    this.textContent = ''
    this.listeners = {}
    this.attributes = {}
    this.classes = new Set()
    this.classList = {
      remove: name => this.classes.delete(name),
      toggle: name => {
        if (this.classes.has(name)) { this.classes.delete(name); return false }
        this.classes.add(name)
        return true
      },
    }
  }
  addEventListener(type, callback) { this.listeners[type] = callback }
  setAttribute(name, value) { this.attributes[name] = value }
  removeAttribute(name) { delete this.attributes[name]; if (name === 'src') delete this.src }
  emit(type) { this.listeners[type]?.({ preventDefault() {} }) }
}

function client({ fragment = token } = {}) {
  const nodes = Object.fromEntries(['store', 'status', 'expiry', 'prepare', 'form', 'answer',
    'submit', 'retry', 'captcha', 'zoom', 'zoom-label'].map(id => [id, new Element(id)]))
  const calls = [], historyCalls = [], timeouts = new Map(), intervals = new Map()
  let now = initialTime, timerId = 0
  class Clock extends Date { static now() { return now } }
  runInNewContext(renderGoldenSwanMobileRepairClientScript(), {
    location: { hash: fragment ? '#' + fragment : '', pathname: prefix },
    history: { replaceState: (...args) => historyCalls.push(args) },
    document: { getElementById: id => nodes[id] },
    Date: Clock,
    setTimeout(callback, delay) { timeouts.set(++timerId, { callback, time: now + delay }); return timerId },
    clearTimeout: id => timeouts.delete(id),
    setInterval(callback) { intervals.set(++timerId, callback); return timerId },
    clearInterval: id => intervals.delete(id),
    fetch(url, options) {
      return new Promise((resolve, reject) => calls.push({ url, options, resolve, reject }))
    },
  })
  const respond = async (index, data, status = 200) => {
    assert.ok(calls[index], `missing request ${index}`)
    calls[index].resolve({ status, ok: status >= 200 && status < 300,
      json: async () => ({ data }) })
    await flush()
  }
  const advance = async milliseconds => {
    now += milliseconds
    for (const callback of [...intervals.values()]) callback()
    for (const [id, timer] of [...timeouts]) {
      if (timer.time <= now) { timeouts.delete(id); timer.callback() }
    }
    await flush()
  }
  const type = value => { nodes.answer.value = value; nodes.answer.emit('input') }
  return { nodes, calls, historyCalls, respond, advance, type,
    async click(id, event = 'click') { nodes[id].emit(event); await flush() },
    async reject(index) { calls[index].reject(new Error('synthetic failure')); await flush() },
  }
}

test('mobile repair page uses same-origin script and supports zoom and touch controls without admin login', () => {
  const html = renderGoldenSwanMobileRepairPage()
  assert.match(html, /金天鹅采集修复/u)
  assert.match(html, /无需登录管理后台/u)
  assert.match(html, /min-height:48px/u)
  assert.match(html, /viewport-fit=cover/u)
  assert.doesNotMatch(html, /maximum-scale|user-scalable=no/u)
  assert.match(html, new RegExp(prefix + '/client\\.js', 'u'))
  assert.match(html, /aria-live="polite"/u)
  assert.doesNotMatch(html, /DELIVERED|登录后台|https?:\/\//u)
  const script = renderGoldenSwanMobileRepairClientScript()
  assert.doesNotMatch(script, /localStorage|sessionStorage|document\.cookie|console\./u)
})

test('fragment stays only in closure and IDLE never starts vendor login automatically', async () => {
  const ui = client()
  assert.deepEqual(ui.historyCalls, [[null, '', prefix]])
  assert.equal(ui.calls.length, 1)
  assert.equal(ui.calls[0].url, prefix + '/status')
  assert.equal(ui.calls[0].options.headers.Authorization, 'Repair ' + token)
  assert.equal(ui.calls[0].options.credentials, 'omit')
  await ui.respond(0, base)
  await ui.advance(5000)
  assert.equal(ui.calls.length, 1)
  assert.equal(ui.nodes.prepare.hidden, false)
  assert.equal(ui.nodes.form.hidden, true)
  await ui.click('prepare')
  assert.equal(ui.calls[1].url, prefix + '/prepare')
  assert.deepEqual(JSON.parse(ui.calls[1].options.body), {})
  await ui.respond(1, waiting)
  assert.equal(ui.nodes.form.hidden, false)
  assert.equal(ui.nodes.prepare.hidden, true)
  assert.equal(ui.nodes.submit.disabled, true)
  assert.equal(ui.nodes.captcha.src, waiting.captchaImage)
  await ui.click('zoom')
  assert.equal(ui.nodes.zoom.attributes['aria-pressed'], 'true')
  assert.equal(ui.nodes['zoom-label'].textContent, '点图缩小')
})

test('human CAPTCHA accepts 1–8 ASCII letters/digits, Enter path submits once and never prepares again', async t => {
  for (const value of ['A', 'aB12cd34']) {
    await t.test(value.length + ' characters', async () => {
      const ui = client()
      await ui.respond(0, waiting)
      ui.type(value)
      assert.equal(ui.nodes.submit.disabled, false)
      await ui.click('form', 'submit')
      await ui.click('form', 'submit')
      await ui.advance(4000)
      assert.equal(ui.calls.length, 2)
      assert.equal(ui.calls[1].url, prefix + '/submit')
      assert.deepEqual(JSON.parse(ui.calls[1].options.body), { challengeId: waiting.challengeId, captcha: value })
      assert.equal(ui.nodes.answer.value, '')
      await ui.respond(1, complete)
      assert.match(ui.nodes.status.textContent, /PMS 采集已完成/u)
      assert.match(ui.nodes.status.textContent, /3\/3 个来源可用/u)
      assert.match(ui.nodes.status.textContent, /未发送群消息/u)
      await ui.advance(10000)
      assert.equal(ui.calls.length, 2)
    })
  }
  for (const value of ['', 'abcdefghi', 'Ａ1', 'a b', '1!']) {
    const ui = client()
    await ui.respond(0, waiting)
    ui.type(value)
    await ui.click('form', 'submit')
    assert.equal(ui.calls.length, 1)
    assert.match(ui.nodes.status.textContent, /1–8 位/u)
  }
})

test('captcha expiry allows manual renewal while the longer link is still valid and clears old answer', async () => {
  const ui = client()
  await ui.respond(0, { ...waiting, captchaExpiresAt: '2030-01-01T00:00:01Z' })
  ui.type('old1')
  await ui.advance(1100)
  assert.equal(ui.nodes.form.hidden, true)
  assert.equal(ui.nodes.prepare.hidden, false)
  assert.match(ui.nodes.status.textContent, /验证码已过期，修复链接仍有效/u)
  assert.equal(ui.nodes.answer.value, '')
  await ui.click('prepare')
  assert.equal(ui.calls[1].url, prefix + '/prepare')
  await ui.respond(1, { ...waiting, challengeId: 'synthetic-challenge-2',
    captchaImage: 'data:image/png;base64,bmV3LWltYWdl' })
  assert.equal(ui.nodes.form.hidden, false)
  assert.equal(ui.nodes.answer.value, '')
  assert.equal(ui.nodes.captcha.src, 'data:image/png;base64,bmV3LWltYWdl')
})

test('late status response cannot overwrite a newer submit result or re-enable the form', async () => {
  const ui = client()
  await ui.respond(0, waiting)
  await ui.advance(1500)
  assert.equal(ui.calls[1].url, prefix + '/status')
  ui.type('x7')
  await ui.click('form', 'submit')
  assert.equal(ui.calls[2].url, prefix + '/submit')
  await ui.respond(2, complete)
  await ui.respond(1, waiting)
  assert.equal(ui.nodes.form.hidden, true)
  assert.match(ui.nodes.status.textContent, /PMS 采集已完成/u)
  await ui.click('form', 'submit')
  assert.equal(ui.calls.length, 3)
})

test('even a late rejected status cannot replace a newer completed result', async () => {
  const ui = client()
  await ui.respond(0, waiting)
  await ui.advance(1500)
  ui.type('x7')
  await ui.click('form', 'submit')
  await ui.respond(2, complete)
  await ui.respond(1, null, 410)
  assert.match(ui.nodes.status.textContent, /PMS 采集已完成/u)
  assert.doesNotMatch(ui.nodes.status.textContent, /链接已失效/u)
})

test('unknown submission outcome requires checking status, never silently resubmits or prepares', async () => {
  const ui = client()
  await ui.respond(0, waiting)
  ui.type('a7')
  await ui.click('form', 'submit')
  await ui.reject(1)
  assert.equal(ui.nodes.form.hidden, true)
  assert.equal(ui.nodes.retry.hidden, false)
  assert.match(ui.nodes.status.textContent, /未能确认提交结果/u)
  await ui.advance(5000)
  await ui.click('form', 'submit')
  assert.equal(ui.calls.length, 2)
  await ui.click('retry')
  assert.equal(ui.calls[2].url, prefix + '/status')
  await ui.respond(2, { ...base, state: 'COLLECTING' })
  assert.match(ui.nodes.status.textContent, /正在重新采集/u)
  assert.equal(ui.nodes.form.hidden, true)
})

test('rejected CAPTCHA offers renewal only when server returns IDLE; FAILED stays terminal and hides reason codes', async () => {
  const ui = client()
  await ui.respond(0, { ...base, reasonCode: 'GOLDEN_SWAN_CAPTCHA_REJECTED', attemptsRemaining: 2 })
  assert.equal(ui.nodes.prepare.hidden, false)
  assert.match(ui.nodes.status.textContent, /验证码未通过/u)
  assert.match(ui.nodes.status.textContent, /2 次/u)
  await ui.click('prepare')
  await ui.respond(1, { ...base, state: 'FAILED', reasonCode: 'GOLDEN_SWAN_LOGIN_RESPONSE_INVALID' })
  assert.equal(ui.nodes.prepare.hidden, true)
  assert.equal(ui.nodes.form.hidden, true)
  assert.match(ui.nodes.status.textContent, /企业微信发送“修复017”/u)
  assert.doesNotMatch(ui.nodes.status.textContent, /GOLDEN_SWAN|密码错误/u)
  await ui.advance(5000)
  assert.equal(ui.calls.length, 2)
})

test('partial collection remains incomplete and offers a data retry rather than another CAPTCHA', async () => {
  const ui = client()
  await ui.respond(0, { ...complete, state: 'PARTIAL', loginVerified: true, collectionAttemptsRemaining: 2,
    collection: { status: 'PARTIAL', successfulSourceCount: 2, sourceCount: 3 } })
  assert.match(ui.nodes.status.textContent, /修复尚未完成/u)
  assert.match(ui.nodes.status.textContent, /2\/3个来源完整/u)
  assert.match(ui.nodes.status.textContent, /未自动群发/u)
  assert.equal(ui.nodes.prepare.hidden, false)
  assert.equal(ui.nodes.form.hidden, true)
  assert.doesNotMatch(ui.nodes.status.textContent, /采集已完成|全部成功|DELIVERED|确认送达/u)
})

test('a failed initial read can recover internally without reloading the erased fragment', async () => {
  const ui = client()
  await ui.reject(0)
  assert.equal(ui.nodes.retry.hidden, false)
  assert.equal(ui.nodes.prepare.hidden, true)
  await ui.click('retry')
  assert.equal(ui.calls[1].options.headers.Authorization, 'Repair ' + token)
  await ui.respond(1, base)
  assert.equal(ui.nodes.retry.hidden, true)
  assert.equal(ui.nodes.prepare.hidden, false)
  assert.equal(ui.historyCalls.length, 1)
})

test('external CAPTCHA images are rejected and cannot silently enable submitting', async () => {
  const ui = client()
  await ui.respond(0, { ...waiting, captchaImage: 'https://external.example/synthetic.png' })
  assert.equal(ui.nodes.form.hidden, true)
  assert.equal(ui.nodes.captcha.src, undefined)
  assert.equal(ui.nodes.retry.hidden, false)
  assert.match(ui.nodes.status.textContent, /图片尚未就绪/u)
  ui.type('A')
  await ui.click('form', 'submit')
  assert.equal(ui.calls.length, 1)
})

test('missing, invalid or expired link gives phone recovery guidance and stops requests', async t => {
  const missing = client({ fragment: '' })
  assert.equal(missing.calls.length, 0)
  assert.match(missing.nodes.status.textContent, /企业微信发送“修复017”/u)
  for (const status of [401, 404, 410]) {
    await t.test(String(status), async () => {
      const ui = client()
      await ui.respond(0, null, status)
      assert.match(ui.nodes.status.textContent, /链接已失效/u)
      assert.equal(ui.nodes.prepare.hidden, true)
      await ui.advance(5000)
      assert.equal(ui.calls.length, 1)
    })
  }
  const expired = client()
  await expired.respond(0, { ...waiting, expiresAt: '2030-01-01T00:00:01Z' })
  await expired.advance(1100)
  assert.match(expired.nodes.status.textContent, /链接已失效/u)
  assert.equal(expired.nodes.prepare.hidden, true)
  assert.equal(expired.nodes.form.hidden, true)
})

test('incomplete collection retries use the saved authorization instead of preparing or submitting another CAPTCHA', async () => {
  const ui = client()
  await ui.respond(0, { ...base, state: 'PARTIAL', loginVerified: true, collectionAttemptsRemaining: 2,
    collection: { status: 'PARTIAL', successfulSourceCount: 6, sourceCount: 7, missingSources: ['预订单统计'] } })
  assert.equal(ui.nodes.form.hidden, true)
  assert.equal(ui.nodes.prepare.hidden, false)
  assert.match(ui.nodes.status.textContent, /预订单统计/)
  await ui.click('prepare')
  assert.equal(ui.calls[1].url, prefix + '/collect')
  assert.deepEqual(JSON.parse(ui.calls[1].options.body), {})
  await ui.respond(1, { ...complete, collection: { status: 'SUCCEEDED', successfulSourceCount: 7, sourceCount: 7 } })
  assert.match(ui.nodes.status.textContent, /采集已完成/)
  assert.equal(ui.calls.length, 2)
})

test('an uncertain data retry checks status without asking for another CAPTCHA', async () => {
  const ui = client()
  await ui.respond(0, { ...base, state: 'PARTIAL', loginVerified: true, collectionAttemptsRemaining: 2,
    collection: { status: 'PARTIAL', successfulSourceCount: 6, sourceCount: 7 } })
  await ui.click('prepare')
  await ui.reject(1)
  assert.match(ui.nodes.status.textContent, /未能确认补采结果/)
  assert.doesNotMatch(ui.nodes.status.textContent, /无法获取验证码/)
  assert.equal(ui.nodes.retry.hidden, false)
  assert.equal(ui.calls.length, 2)
})
