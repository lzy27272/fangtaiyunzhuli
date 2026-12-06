import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
function component(name, imports = {}) {
  const source = readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
  })
  const exports = {}
  runInNewContext(outputText, { exports, Error, URL,
    require: id => imports[id] ?? (id === '../domain/zhuzheCloud' ? component('domain/zhuzheCloud.ts') : require(id)) })
  return exports
}
const fields = component('components/PmsAuthFields.tsx')
const config = {
  configured: false, authMode: 'NONE', availableAuthModes: ['PASSWORD', 'COOKIE'],
  passwordConfigured: false, cookieConfigured: false, portalUrl: null,
  adapterReady: false, loginMode: 'CONTROLLED_BROWSER', loginExecutionEnabled: false,
}
const context = { tenantId: 'synthetic-tenant', hotelId: 'synthetic-017' }

test('Zhuzhe Cloud requires an independent native hotel declaration, then keeps the binding read-only', async () => {
  const view = panel({ ...config, availableAuthModes: ['COOKIE'], adapterReady: true }, true, '住哲云PMS')
  view.edit({ authMode: 'COOKIE', cookie: 'example-session=example-cookie' })
  await view.submit()
  assert.equal(view.calls.length, 0)
  const idInput = () => find(view.render(), el => el.type === 'input' && el.props['aria-label'] === 'PMS酒店编号（首次核对）')
  idInput().props.onChange({ target: { value: '123456' } })
  await view.submit()
  assert.equal(view.calls.length, 0)
  find(view.render(), el => el.type === 'input' && el.props.type === 'checkbox').props.onChange({ target: { checked: true } })
  await view.submit()
  assert.equal(view.calls.length, 1)
  assert.equal(view.calls[0].payload.expectedNativeHotelId, '123456')
  assert.equal(view.calls[0].payload.confirmStoreBinding, true)
  const bound = panel({ ...config, availableAuthModes: ['COOKIE'], adapterReady: true, nativeHotelId: '123456' }, true, '住哲云PMS')
  bound.edit({ authMode: 'COOKIE', cookie: 'example-session=example-new-cookie' })
  const locked = find(bound.render(), el => el.type === 'input' && el.props['aria-label'] === 'PMS酒店编号（首次核对）')
  assert.equal(locked.props.readOnly, true)
  assert.equal(locked.props.value, '123456')
  await bound.submit()
  assert.equal(bound.calls[0].payload.expectedNativeHotelId, undefined)
})

const copy = value => JSON.parse(JSON.stringify(value))

function find(element, predicate) {
  if (!React.isValidElement(element)) return null
  if (predicate(element)) return element
  for (const child of React.Children.toArray(element.props.children)) {
    const match = find(child, predicate)
    if (match) return match
  }
  return null
}

function panel(current = config, canConfigure = true, vendorName = 'Synthetic PMS') {
  const state = [], calls = [], saved = []
  let index = 0
  const { PmsLoginConfigPanel } = component('pages/PmsLoginConfigPanel.tsx', {
    react: { ...React, useEffect() {}, useState(initial) {
      const position = index++
      if (!(position in state)) state[position] = typeof initial === 'function' ? initial() : initial
      return [state[position], value => {
        state[position] = typeof value === 'function' ? value(state[position]) : value
      }]
    } },
    '../api/business': { savePmsLoginConfig: async (scope, payload) => {
      calls.push({ scope, payload })
      return { ...current, configured: payload.authMode !== 'NONE', authMode: payload.authMode }
    } },
    '../components/PmsAuthFields': fields,
    '../ui/businessDisplay': { businessErrorMessage: error => String(error) },
  })
  const render = () => {
    index = 0
    return PmsLoginConfigPanel({ context, canConfigure, pmsSystemCode: 'OTHER',
      vendorName, config: current, onSaved: value => saved.push(value) })
  }
  const edit = values => {
    const control = find(render(), element => element.type === fields.PmsAuthFields)
    control.props.onChange({ ...control.props.draft, ...values })
  }
  const submit = () => render().props.onSubmit({ preventDefault() {} })
  return { render, edit, submit, calls, saved }
}

test('create authentication is optional, and selected vendor modes only send the chosen credential', () => {
  assert.deepEqual(copy(fields.pmsAuthModes('OTHER')), ['PASSWORD', 'COOKIE'])
  assert.deepEqual(copy(fields.pmsAuthModes('LUOPAN_CLOUD')), ['PASSWORD'])
  assert.deepEqual(copy(fields.pmsAuthModes('YILIAN_CLOUD')), ['PASSWORD'])
  assert.deepEqual(copy(fields.pmsAuthModes('MEITUAN_BIEYANGHONG')), [])
  const empty = fields.emptyPmsAuthDraft()
  assert.equal(fields.pmsAuthDraftError(empty), null)
  assert.deepEqual(copy(fields.pmsAuthCreationInput(empty)), { pmsAuthMode: 'NONE' })
  assert.match(fields.pmsAuthDraftError({ ...empty, authMode: 'PASSWORD' }), /账号和密码/u)
  const password = { ...empty, authMode: 'PASSWORD', portalUrl: 'https://pms.example/',
    username: 'synthetic-user', password: 'example-synthetic-password', cookie: 'old-ignored=value' }
  const passwordInput = fields.pmsAuthCreationInput(password)
  assert.equal(passwordInput.pmsUsername, 'synthetic-user')
  assert.equal(passwordInput.pmsPassword, 'example-synthetic-password')
  assert.equal(passwordInput.pmsCookie, undefined)
  const cookieInput = fields.pmsAuthCreationInput({ ...password, authMode: 'COOKIE', cookie: 'sid=synthetic-cookie' })
  assert.equal(cookieInput.pmsCookie, 'sid=synthetic-cookie')
  assert.equal(cookieInput.pmsPassword, undefined)
  assert.equal(cookieInput.pmsPortalUrl, undefined)
})

test('017 password and Cookie saves use the current hotel and clear sensitive fields', async () => {
  for (const draft of [
    { authMode: 'PASSWORD', portalUrl: 'https://pms.example/', username: 'synthetic-user', password: 'example-synthetic-secret' },
    { authMode: 'COOKIE', cookie: 'sid=synthetic-secret' },
  ]) {
    const view = panel()
    view.edit(draft)
    await view.submit()
    assert.equal(view.calls.length, 1)
    assert.equal(view.calls[0].scope.hotelId, context.hotelId)
    assert.equal(view.calls[0].payload.action, 'REPLACE')
    assert.equal(view.calls[0].payload.authMode, draft.authMode)
    if (draft.authMode === 'COOKIE') assert.equal(view.calls[0].payload.portalUrl, undefined)
    assert.equal(view.saved.length, 1)
    assert.doesNotMatch(renderToStaticMarkup(view.render()), /synthetic-secret|synthetic-user/u)
  }
})

test('switching modes or pausing retains saved credentials through KEEP', async () => {
  for (const authMode of ['PASSWORD', 'COOKIE', 'NONE']) {
    const view = panel({ ...config, passwordConfigured: true, cookieConfigured: true })
    view.edit({ authMode, portalUrl: 'https://old-password-portal.example/' })
    await view.submit()
    assert.equal(view.calls[0].payload.action, 'KEEP')
    assert.equal(view.calls[0].payload.authMode, authMode)
    assert.equal(view.calls[0].payload.password, undefined)
    assert.equal(view.calls[0].payload.cookie, undefined)
    if (authMode !== 'PASSWORD') assert.equal(view.calls[0].payload.portalUrl, undefined)
  }
})

test('partial credentials and read-only users cannot save PMS secrets', async () => {
  const view = panel()
  view.edit({ authMode: 'PASSWORD', username: 'synthetic-user' })
  await view.submit()
  assert.equal(view.calls.length, 0)
  assert.match(renderToStaticMarkup(view.render()), /同时填写登录账号和密码/u)
  const readOnly = panel(config, false)
  readOnly.edit({ authMode: 'COOKIE', cookie: 'sid=synthetic-secret' })
  await readOnly.submit()
  assert.equal(readOnly.calls.length, 0)
  assert.equal(find(readOnly.render(), element => element.type === 'button'), null)
})

test('017 login repair opens the PMS credential configuration for administrators', () => {
  let opened = 0
  function render(canConfigure) {
    let index = 0
    const { StoreRepairPanel } = component('pages/StoreRepairPanel.tsx', {
      react: { ...React, useEffect() {}, useCallback: callback => callback, useState(initial) {
        const position = index++
        return [position === 6 ? false : initial, () => {}]
      } },
      '../api/business': {},
      '../api/trustedDevice': {},
      '../components/ConsoleUi': {
        Icon: () => null,
        LoadingState: () => null,
        Status: ({ children }) => React.createElement('span', null, children),
      },
      './TrustedDevicePanel': {},
      './BieyanghongCookieRepairPanel': {},
      './GoldenSwanLoginPanel': {},
      './GoldenSwanMobileRepairLink': { GoldenSwanMobileRepairLink: () => null },
      '../domain/goldenSwan': { isGoldenSwanVendor: () => false },
      '../domain/zhuzheCloud': component('domain/zhuzheCloud.ts'),
      '../ui/businessDisplay': {},
    })
    return StoreRepairPanel({ context, hotelCode: '017', pmsSystemCode: 'OTHER',
      canConfigure, onStatusChanged() {}, onConfigurePms: () => { opened += 1 } })
  }
  const editable = render(true)
  const button = find(editable, element => element.type === 'button')
  assert.ok(button)
  assert.match(button.props.children, /配置登录网址 \/ 账号密码 \/ Cookie/u)
  button.props.onClick()
  assert.equal(opened, 1)
  assert.doesNotMatch(renderToStaticMarkup(editable), /系统才会开放登录修复/u)
  assert.equal(find(render(false), element => element.type === 'button'), null)
  assert.match(renderToStaticMarkup(render(false)), /请联系平台管理员/u)
  const store = readFileSync(new URL('../src/pages/StoreConsolePage.tsx', import.meta.url), 'utf8')
  assert.match(store, /<StoreRepairPanel[^\n]*onConfigurePms=\{\(\) => openCollection\('pms'\)\}/u)
})
