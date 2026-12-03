import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const context = { tenantId: 'synthetic-tenant', hotelId: 'synthetic-017' }
const token = 'x'.repeat(43)
const path = '/api/v1/ota-console/golden-swan-repair#' + token
const origin = 'https://console.example.com'
const link = { path, expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
  hotelCode: '017', hotelName: '合成门店' }
const flush = async () => { await new Promise(resolve => setImmediate(resolve)) }
const source = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8')
function compile(name, imports = {}, globals = {}) {
  const { outputText } = ts.transpileModule(source(name).replaceAll('import.meta.env', '{}'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  runInNewContext(outputText, { exports, Error, URL, Date, ...globals,
    require: id => imports[id] ?? require(id) })
  return exports
}
function find(element, predicate) {
  if (!React.isValidElement(element)) return null
  if (predicate(element)) return element
  for (const child of React.Children.toArray(element.props.children)) {
    const match = find(child, predicate)
    if (match) return match
  }
  return null
}
function panel({ issue = async () => link, clipboard = async () => {}, canConfigure = true } = {}) {
  const state = [], calls = [], copied = [], effects = [], timers = []
  let index = 0, ref, props = { context, hotelCode: '017', canConfigure }
  const { GoldenSwanMobileRepairLink } = compile('pages/GoldenSwanMobileRepairLink.tsx', {
    react: { ...React, useEffect: callback => effects.push(callback), useRef: value => ref ??= { current: value },
      useState(initial) {
        const position = index++
        if (!(position in state)) state[position] = initial
        return [state[position], value => {
          state[position] = typeof value === 'function' ? value(state[position]) : value
        }]
      } },
    '../api/business': { issueGoldenSwanMobileRepairLink: scope => { calls.push(scope); return issue(scope) } },
    '../ui/businessDisplay': { businessErrorMessage: (_, fallback) => fallback },
  }, { window: { location: { origin }, setTimeout: callback => { timers.push(callback); return timers.length }, clearTimeout() {} },
    navigator: { clipboard: { writeText: async value => { copied.push(value); await clipboard(value) } } } })
  const render = next => {
    if (next) props = { ...props, ...next }
    index = 0
    effects.length = 0
    return GoldenSwanMobileRepairLink(props)
  }
  const click = async name => {
    const button = find(render(), element => element.type === 'button' && element.props.children === name)
    assert.ok(button, `missing ${name}`)
    button.props.onClick()
    await flush()
  }
  const mount = next => { render(next); return effects[0]() }
  return { state, calls, copied, timers, render, click, mount,
    expire() { render(); effects[1]?.(); timers.at(-1)?.() } }
}

test('issuing mobile repair uses the current scoped admin endpoint and does not request a CAPTCHA', async () => {
  const calls = []
  const api = compile('api/business.ts', {
    './auth': {}, '../auth/session': { getSession: () => ({ accessToken: 'synthetic-admin-session' }) },
  }, { fetch: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ data: link }) } } })
  assert.deepEqual(await api.issueGoldenSwanMobileRepairLink(context), link)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/api/v1/ota/tenants/synthetic-tenant/hotels/synthetic-017/golden-swan-login')
  assert.equal(calls[0].init.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    action: 'ISSUE_MOBILE_LINK', reasonCode: 'ISSUE_GOLDEN_SWAN_MOBILE_REPAIR',
  })
})

test('mobile link requires an explicit action, then exposes only the exact same-origin repair URL', async () => {
  const view = panel()
  view.mount()
  assert.equal(view.calls.length, 0)
  assert.equal(find(view.render(), element => element.type === 'a'), null)
  await view.click('生成手机修复链接')
  assert.equal(view.calls.length, 1)
  assert.equal(view.calls[0], context)
  const tree = view.render()
  const anchor = find(tree, element => element.type === 'a')
  assert.equal(anchor.props.href, origin + path)
  assert.equal(anchor.props.target, '_blank')
  assert.equal(anchor.props.rel, 'noopener noreferrer')
  const field = find(tree, element => element.type === 'input')
  assert.equal(field.props.readOnly, true)
  assert.equal(field.props.value, origin + path)
  const html = renderToStaticMarkup(tree)
  assert.match(html, /30 分钟内有效/u)
  assert.match(html, /尚未获取验证码或验证登录/u)
  assert.doesNotMatch(html, /登录已验证|synthetic-admin-session|accessToken/u)
  await view.click('复制到手机')
  assert.deepEqual(view.copied, [origin + path])
  assert.match(renderToStaticMarkup(view.render()), /已复制/u)
})

test('clipboard refusal retains a selectable read-only URL with a manual copy instruction', async () => {
  const view = panel({ clipboard: async () => { throw new Error('synthetic denied') } })
  await view.click('生成手机修复链接')
  await view.click('复制到手机')
  assert.match(renderToStaticMarkup(view.render()), /选中下方链接手动复制到手机/u)
  const field = find(view.render(), element => element.type === 'input')
  assert.equal(field.props.readOnly, true)
  let selected = false
  field.props.onFocus({ currentTarget: { select() { selected = true } } })
  assert.equal(selected, true)
})

test('read-only users cannot issue or see a mobile capability link', async () => {
  const view = panel({ canConfigure: false })
  assert.equal(view.render(), null)
  assert.equal(view.calls.length, 0)
  const allowed = panel()
  await allowed.click('生成手机修复链接')
  assert.equal(allowed.render({ canConfigure: false }), null)
})

test('unsafe, expired or mismatched hotel links are rejected rather than rendered or copied', async () => {
  const variants = [
    { path: 'https://other.example' + path }, { path: '//other.example' + path },
    { path: path.replace('#', '?accessToken=synthetic-secret#') },
    { path: path.slice(0, -1) }, { path: path + 'x' },
    { path: path.replace('repair#', 'repair/#') }, { path: '/ota-console/#' + token },
    { hotelCode: '018' }, { expiresAt: '2000-01-01T00:00:00Z' }, { expiresAt: 'invalid' },
  ]
  for (const change of variants) {
    const view = panel({ issue: async () => ({ ...link, ...change }) })
    await view.click('生成手机修复链接')
    const tree = view.render()
    assert.equal(find(tree, element => element.type === 'a' || element.type === 'input'), null)
    assert.match(renderToStaticMarkup(tree), /生成手机修复链接失败/u)
    assert.doesNotMatch(renderToStaticMarkup(tree), /synthetic-secret|other\.example|GOLDEN_SWAN_MOBILE_LINK_INVALID/u)
  }
})

test('double clicks issue once and late results never appear after changing hotels', async () => {
  const { promise, resolve } = Promise.withResolvers()
  const view = panel({ issue: () => promise })
  const unmount = view.mount()
  const button = find(view.render(), element => element.type === 'button')
  button.props.onClick()
  button.props.onClick()
  assert.equal(view.calls.length, 1)
  assert.equal(find(view.render(), element => element.type === 'button').props.disabled, true)
  const next = { context: { ...context, hotelId: 'synthetic-018' }, hotelCode: '018' }
  assert.doesNotMatch(renderToStaticMarkup(view.render(next)), /golden-swan-repair#/u)
  unmount()
  view.mount(next)
  resolve(link)
  await flush()
  assert.equal(find(view.render(), element => element.type === 'a' || element.type === 'input'), null)
  assert.equal(find(view.render(), element => element.type === 'button').props.disabled, false)
})

test('an existing link hides immediately on a new hotel render and expires without persisting the capability', async () => {
  const view = panel()
  await view.click('生成手机修复链接')
  const html = renderToStaticMarkup(view.render({ context: { ...context, hotelId: 'synthetic-018' }, hotelCode: '018' }))
  assert.doesNotMatch(html, /golden-swan-repair#|合成门店/u)
  const active = panel()
  await active.click('生成手机修复链接')
  active.expire()
  assert.equal(find(active.render(), element => element.type === 'a' || element.type === 'input'), null)
  assert.match(renderToStaticMarkup(active.render()), /链接已过期/u)
  assert.doesNotMatch(source('pages/GoldenSwanMobileRepairLink.tsx'), /localStorage|sessionStorage|document\.cookie|console\./u)
})
