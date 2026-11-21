import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')

function component(name, imports = {}) {
  const { outputText } = ts.transpileModule(source(name), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
  })
  const exports = {}
  runInNewContext(outputText, { exports, Error, URL,
    require: id => imports[id] ?? require(id) })
  return exports
}

const context = { tenantId: 'synthetic-tenant', hotelId: 'synthetic-hotel-016' }
const savedConfig = { configured: true, updatedAt: '2026-11-21T02:00:00.000Z',
  portalUrl: 'https://sso.zhuzher.com/', loginMode: 'CLOUD_PASSWORD_AUTO_REAUTH',
  loginExecutionEnabled: false }

function panel({ canConfigure = true, config = null } = {}) {
  const state = [], calls = [], saved = []
  let index = 0
  const { ZhuzhePmsLoginConfigPanel } = component('pages/ZhuzhePmsLoginConfigPanel.tsx', {
    react: { ...React, useEffect() {}, useState(initial) {
      const position = index++
      if (!(position in state)) state[position] = initial
      return [state[position], value => {
        state[position] = typeof value === 'function' ? value(state[position]) : value
      }]
    } },
    '../api/business': { savePmsLoginConfig: async (scope, payload) => {
      calls.push({ scope, payload })
      return savedConfig
    } },
    '../ui/businessDisplay': { businessErrorMessage: error => String(error) },
  })
  return { calls, saved, render() {
    index = 0
    return ZhuzhePmsLoginConfigPanel({ context, canConfigure, config,
      onSaved: value => saved.push(value) })
  } }
}

function find(element, predicate) {
  if (!React.isValidElement(element)) return null
  if (predicate(element)) return element
  for (const child of React.Children.toArray(element.props.children)) {
    const result = find(child, predicate)
    if (result) return result
  }
  return null
}

function control(tree, type, predicate = () => true) {
  const result = find(tree, element => element.type === type && predicate(element.props))
  assert.ok(result, `missing ${type}`)
  return result
}

test('016 portal validation refuses external hosts, unsafe URLs, and embedded credentials', () => {
  const { normalizeZhuzhePortalUrl } = component('pages/ZhuzhePmsLoginConfigPanel.tsx', {
    '../api/business': {},
    '../ui/businessDisplay': {},
  })
  assert.equal(normalizeZhuzhePortalUrl(' HTTPS://SSO.ZHUZHER.COM/ '),
    'https://sso.zhuzher.com/')
  for (const url of [
    'http://sso.zhuzher.com/',
    'https://sso.zhuzher.com.evil.example/',
    'https://sso.zhuzher.com/login',
    'https://sso.zhuzher.com/?token=secret',
    'https://user:pass@sso.zhuzher.com/',
  ]) {
    assert.throws(() => normalizeZhuzhePortalUrl(url), /仅支持/u, url)
  }
})

test('016 form saves URL and credentials once, then clears account and password without triggering collection', async () => {
  const view = panel({ config: savedConfig })
  let tree = view.render()
  assert.match(renderToStaticMarkup(tree), /保存状态不代表登录成功或报表已采集/u)
  assert.doesNotMatch(renderToStaticMarkup(tree), /synthetic-secret/u)
  control(tree, 'input', props => props.type === 'url').props.onChange({
    target: { value: 'https://sso.zhuzher.com/' },
  })
  tree = view.render()
  control(tree, 'input', props => props.type !== 'url' && props.type !== 'password')
    .props.onChange({ target: { value: 'synthetic-account' } })
  tree = view.render()
  control(tree, 'input', props => props.type === 'password')
    .props.onChange({ target: { value: 'synthetic-secret' } })
  await control(view.render(), 'form').props.onSubmit({ preventDefault() {} })
  assert.equal(view.calls.length, 1)
  assert.equal(view.calls[0].scope.hotelId, context.hotelId)
  assert.equal(view.calls[0].payload.action, 'REPLACE')
  assert.equal(view.calls[0].payload.portalUrl, 'https://sso.zhuzher.com/')
  assert.equal(view.calls[0].payload.username, 'synthetic-account')
  assert.equal(view.calls[0].payload.password, 'synthetic-secret')
  assert.equal(view.saved.length, 1)
  tree = view.render()
  assert.equal(control(tree, 'input', props => props.type === 'password').props.value, '')
  assert.doesNotMatch(renderToStaticMarkup(tree), /synthetic-account|synthetic-secret/u)
  assert.match(renderToStaticMarkup(tree), /可到门店概览发起采集，再查看报表校验结果/u)
})

test('invalid portal, missing password and read-only mode cannot submit credentials', async () => {
  const view = panel()
  let tree = view.render()
  control(tree, 'input', props => props.type === 'url').props.onChange({
    target: { value: 'https://sso.zhuzher.com.evil.example/' },
  })
  await control(view.render(), 'form').props.onSubmit({ preventDefault() {} })
  assert.equal(view.calls.length, 0)
  assert.match(renderToStaticMarkup(view.render()), /仅支持/u)
  tree = view.render()
  control(tree, 'input', props => props.type === 'url').props.onChange({
    target: { value: 'https://sso.zhuzher.com/' },
  })
  await control(view.render(), 'form').props.onSubmit({ preventDefault() {} })
  assert.equal(view.calls.length, 0)
  assert.match(renderToStaticMarkup(view.render()), /请填写住哲登录账号和密码/u)
  const readOnly = panel({ canConfigure: false, config: savedConfig })
  tree = readOnly.render()
  assert.equal(control(tree, 'input', props => props.type === 'password').props.disabled, true)
  assert.equal(find(tree, element => element.type === 'button'), null)
})

test('PMS page exposes the form only for 016 住哲 and keeps OTHER report source definitions', () => {
  const page = source('pages/ReportSourceConfigPage.tsx')
  assert.match(page, /hotelCode === '016'[\s\S]*?pmsSystemCode === 'OTHER'[\s\S]*?住哲\|旅智云/u)
  assert.match(page, /<ZhuzhePmsLoginConfigPanel/u)
  assert.match(page, /<ZhuzheShadowStatusPanel context=\{context\}/u)
  assert.doesNotMatch(page, /待真实校验|采集仍不可用/u)
  assert.match(page, /collectionSection === 'pms' && pmsSystemCode === 'OTHER'[\s\S]*?report-source-list/u)
})
