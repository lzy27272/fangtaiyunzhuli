import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = name => readFileSync(new URL('../src/' + name, import.meta.url), 'utf8')
function compile(name, imports = {}, globals = {}) {
  const exports = {}
  const { outputText } = ts.transpileModule(source(name).replaceAll('import.meta.env', '{}'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  runInNewContext(outputText, { exports, Error, URL, Date, ...globals, require: id => imports[id] ?? require(id) })
  return exports
}
const pureCatalog = compile('components/usePmsVendorCatalog.ts', { '../api/business': {} })
const options = [...pureCatalog.PMS_VENDOR_FALLBACK.slice(0, 3),
  { vendorKey: 'OTHER:住哲', pmsSystemCode: 'OTHER', pmsSystemName: '住哲', displayName: '住哲（旅智云） PMS', verificationStatus: 'VERIFIED', portalUrl: 'https://sso.zhuzher.com/' },
  { vendorKey: 'OTHER:金天鹅', pmsSystemCode: 'OTHER', pmsSystemName: '金天鹅', displayName: '金天鹅 PMS', verificationStatus: 'VERIFIED', portalUrl: 'https://pms.tianehui.cn/pms/' },
  pureCatalog.PMS_VENDOR_FALLBACK.at(-1)]
const auth = compile('components/PmsAuthFields.tsx')
const session = { accessToken: 'synthetic-admin-session', account: { roles: ['PLATFORM_ADMIN'] } }
const hotel = { tenantId: 'synthetic-tenant', hotelId: 'synthetic-hotel', hotelCode: '016', hotelName: '合成门店',
  pmsSystemCode: 'OTHER', pmsSystemName: '住哲（旅智云）', rowVersion: 9, collectionEnabled: false }
const context = { tenantId: hotel.tenantId, hotelId: hotel.hotelId }
const flush = async () => { await new Promise(resolve => setImmediate(resolve)) }
function hooks(initial = []) {
  const state = initial, effects = []
  let index = 0
  return { state, effects, reset() { index = 0; effects.length = 0 }, react: { ...React,
    useEffect: effect => effects.push(effect), useCallback: callback => callback, useMemo: callback => callback(),
    useState(initial) {
      const position = index++
      if (!(position in state)) state[position] = typeof initial === 'function' ? initial() : initial
      return [state[position], value => { state[position] = typeof value === 'function' ? value(state[position]) : value }]
    } } }
}
function find(element, predicate) {
  if (!React.isValidElement(element)) return null
  if (predicate(element)) return element
  if (typeof element.type === 'function') return find(element.type(element.props), predicate)
  for (const child of React.Children.toArray(element.props.children)) {
    const found = find(child, predicate)
    if (found) return found
  }
  return null
}
const control = (tree, type, predicate = () => true) => {
  const element = find(tree, item => item.type === type && predicate(item.props))
  assert.ok(element, 'missing ' + type)
  return element
}
const catalogMock = calls => ({ ...pureCatalog,
  usePmsVendorCatalog: (...args) => { calls.push(args); return { options, error: '', reload() {} } } })
const ui = { Icon: () => null, Status: ({ children }) => React.createElement('span', null, children) }

test('catalog API has an optional encoded tenant and never issues a write', async () => {
  const requests = []
  const api = compile('api/business.ts', { './auth': {}, '../auth/session': { getSession: () => session } }, {
    fetch: async (url, init) => { requests.push({ url, init }); return { ok: true, status: 200,
      json: async () => ({ data: { tenantId: hotel.tenantId, vendors: options } }) } },
  })
  await api.listPmsVendors()
  await api.listPmsVendors('tenant/a b')
  assert.equal(requests[0].url, '/api/v1/ota/pms-vendors')
  assert.equal(requests[1].url, '/api/v1/ota/pms-vendors?tenantId=tenant%2Fa%20b')
  assert.equal(requests.some(item => item.init.method === 'POST'), false)
})

test('shared catalog keeps unique OTHER identities, current aliases and honest verification labels', () => {
  const merged = pureCatalog.mergePmsVendorOptions(options)
  assert.equal(merged.length, 6)
  assert.equal(merged.at(-1).vendorKey, 'OTHER')
  for (const alias of ['住哲', '住哲（旅智云）', '旅智云', '住哲 pms', '住哲(旅智云) PMS']) {
    assert.equal(pureCatalog.pmsVendorKey(merged, 'OTHER', alias), 'OTHER:住哲')
  }
  assert.equal(pureCatalog.pmsVendorKey(merged, 'OTHER', '金天鹅'), 'OTHER:金天鹅')
  assert.equal(pureCatalog.pmsVendorKey(merged, 'OTHER', '未验证厂家'), 'OTHER')
  assert.match(pureCatalog.pmsVendorDescription(options[3]), /已验证 016 试点接口.*本店授权和采集适配/u)
  assert.match(pureCatalog.pmsVendorDescription(options[4]), /本店门店范围并验证登录授权/u)
  assert.equal(pureCatalog.pmsVendorStatus(options[3]), '已验证厂家')
  assert.equal(pureCatalog.mergePmsVendorOptions([]).length, 6)
  assert.equal(pureCatalog.PMS_VENDOR_FALLBACK.some(option => option.verificationStatus === 'VERIFIED'), false)
})

test('catalog hook guards non-admin reads, fails back visibly and discards old tenant responses', async () => {
  const react = hooks(), calls = []
  let reject = false, pending
  const module = compile('components/usePmsVendorCatalog.ts', { react: react.react,
    '../api/business': { listPmsVendors: tenantId => {
      calls.push(tenantId)
      if (pending) return pending
      return reject ? Promise.reject(new Error('synthetic offline')) : Promise.resolve({ tenantId: tenantId ?? hotel.tenantId, vendors: options })
    } } })
  const render = (allowed, tenantId) => { react.reset(); return module.usePmsVendorCatalog(allowed, tenantId) }
  render(false); react.effects[0]()
  assert.equal(calls.length, 0)
  render(true); react.effects[0](); await flush()
  assert.equal(render(true).options.length, 6)
  reject = true
  render(true).reload(); render(true); react.effects[0](); await flush()
  const failed = render(true)
  assert.equal(failed.options.length, 6)
  assert.match(failed.error, /厂家目录暂时无法读取/u)
  const deferred = Promise.withResolvers(); pending = deferred.promise
  render(true, 'old-tenant'); const cleanup = react.effects[0]()
  cleanup()
  render(true, 'new-tenant')
  assert.equal(render(true, 'new-tenant').options.find(option => option.vendorKey === 'OTHER:金天鹅').verificationStatus, 'SUPPORTED')
  deferred.resolve({ tenantId: 'old-tenant', vendors: options }); await flush()
  assert.equal(render(true, 'new-tenant').options.find(option => option.vendorKey === 'OTHER:金天鹅').verificationStatus, 'SUPPORTED')
})

test('an administrator permission failure keeps known capability choices without claiming verified proof or retrying automatically', async () => {
  const react = hooks(), calls = []
  const module = compile('components/usePmsVendorCatalog.ts', { react: react.react,
    '../api/business': { listPmsVendors: async tenantId => { calls.push(tenantId); throw new Error('ACCESS_FORBIDDEN') } } })
  const render = () => { react.reset(); return module.usePmsVendorCatalog(true, hotel.tenantId) }
  render(); react.effects[0](); await flush()
  const result = render()
  assert.equal(calls.length, 1)
  assert.equal(result.options.length, 6)
  assert.equal(result.options.some(option => option.verificationStatus === 'VERIFIED'), false)
  assert.equal(result.options.some(option => option.vendorKey === 'OTHER:住哲'), true)
  assert.match(result.error, /厂家目录暂时无法读取/u)
  assert.doesNotMatch(result.error, /ACCESS_FORBIDDEN/u)
  await flush(); assert.equal(calls.length, 1)
})

test('new-store wizard selects both known OTHER vendors, clears previous secrets and submits canonical identity with optional login', async () => {
  const react = hooks(), catalogCalls = [], writes = []
  const { NewStoreWizard } = compile('pages/NewStoreWizard.tsx', { react: react.react,
    '../api/auth': {}, '../api/business': {
      initializeSimulationHotel: async input => { writes.push(input); return { resourceId: hotel.hotelId } },
      listSimulationHotels: async () => ({ hotels: [hotel], failedTenantIds: [] }),
      loadOtaSources: async () => [], saveOtaSources: async () => {},
    }, '../components/ConsoleUi': ui, '../components/PmsAuthFields': auth,
    '../components/usePmsVendorCatalog': catalogMock(catalogCalls),
    '../ui/businessDisplay': { businessErrorMessage: (_, fallback) => fallback },
  })
  const render = () => { react.reset(); return NewStoreWizard({ session, onCancel() {}, onCreated() {} }) }
  render(); react.state[0] = 1
  const select = name => control(render(), 'button', props => Boolean(find(props.children?.[1], el => el.type === 'strong' && el.props.children === name))).props.onClick()
  select('金天鹅 PMS')
  assert.equal(react.state[7].pmsSystemCode, 'OTHER')
  assert.equal(react.state[7].pmsSystemName, '金天鹅')
  assert.equal(react.state[11].authMode, 'NONE')
  assert.equal(react.state[11].portalUrl, 'https://pms.tianehui.cn/pms/')
  react.state[11] = { ...react.state[11], authMode: 'PASSWORD', username: 'synthetic-user', password: 'example-synthetic-password', cookie: 'synthetic-cookie' }
  select('住哲（旅智云） PMS')
  assert.equal(react.state[7].pmsSystemName, '住哲')
  assert.equal(react.state[11].username + react.state[11].password + react.state[11].cookie, '')
  assert.equal(control(render(), 'button', props => props.className === 'selected').props.children[1].props.children[0].props.children, '住哲（旅智云） PMS')
  select('其他 PMS 厂家')
  control(render(), 'input', props => props.list === 'new-store-pms-manufacturers').props.onChange({ target: { value: '金天鹅' } })
  assert.ok(find(render(), el => el.type === 'input' && el.props.list === 'new-store-pms-manufacturers'))
  select('住哲（旅智云） PMS')
  react.state[7] = { ...react.state[7], hotelDisplayName: '合成新店' }
  react.state[3] = []; react.state[0] = 4
  control(render(), 'button', props => props.children === '创建门店').props.onClick(); await flush()
  assert.equal(writes.length, 1)
  assert.equal(writes[0].pmsSystemCode, 'OTHER'); assert.equal(writes[0].pmsSystemName, '住哲')
  assert.equal(writes[0].pmsAuthMode, 'NONE')
  assert.equal(Object.hasOwn(writes[0], 'pmsVendorKey'), false)
  assert.equal(catalogCalls.every(args => args[0] === true && args[1] === undefined), true)
})

test('new Meituan stores enroll without manual report fields, repeated creation or skipped manager grants', async () => {
  const created = { ...hotel, collectionEnabled: true, pmsSystemCode: 'MEITUAN_BIEYANGHONG' }
  for (const fail of [false, true]) {
    const react = hooks(), enrolled = [], grants = [], opened = [], manual = []
    let creations = 0
    const { NewStoreWizard } = compile('pages/NewStoreWizard.tsx', { react: react.react,
      '../api/auth': { updateManagedAccount: async (_, id, input) => grants.push([id, ...input.hotelIds]) },
      '../api/business': {
        initializeSimulationHotel: async () => { creations++; return { resourceId: created.hotelId } },
        listSimulationHotels: async () => ({ hotels: [created], failedTenantIds: [] }),
        loadOtaSources: async () => [], saveOtaSources: async (...args) => manual.push(args),
        saveOtaCloudAccount: async (...args) => { enrolled.push(args); if (fail) throw new Error('timeout') },
      }, '../components/ConsoleUi': ui, '../components/PmsAuthFields': auth,
      '../components/usePmsVendorCatalog': catalogMock([]),
      '../ui/businessDisplay': { businessErrorMessage: (_, fallback) => fallback },
    })
    const render = () => { react.reset(); return NewStoreWizard({ session, onCancel() {}, onCreated: row => opened.push(row) }) }
    render()
    react.state[0] = 4
    react.state[1] = [{ id: 'manager', roles: ['HOTEL_ADMIN'], hotelIds: ['previous'] }]
    react.state[2] = ['manager']
    react.state[3] = ['MEITUAN']
    react.state[7] = { ...react.state[7], hotelDisplayName: '合成新店' }
    control(render(), 'button', props => props.children === '创建门店').props.onClick()
    await flush()
    assert.deepEqual(JSON.parse(JSON.stringify(enrolled)), [[context, {
      action: 'upsert', platformCode: 'MEITUAN', enabled: true, expectedRowVersion: 0,
    }]])
    assert.deepEqual(manual, [])
    assert.deepEqual(grants, [['manager', 'previous', created.hotelId]])
    if (fail) {
      assert.equal(opened.length, 0)
      assert.match(renderToStaticMarkup(render()), /美团云端启用结果未确认/)
      control(render(), 'button', props => props.children === '进入已创建门店').props.onClick()
      await flush()
    }
    assert.deepEqual(opened, [created])
    assert.equal(creations, 1)
  }
})

test('custom manufacturer validation explains the blocked step and keeps login details when its name is completed', () => {
  const react = hooks()
  const { NewStoreWizard } = compile('pages/NewStoreWizard.tsx', { react: react.react,
    '../api/auth': {}, '../api/business': {}, '../components/ConsoleUi': ui,
    '../components/PmsAuthFields': auth, '../components/usePmsVendorCatalog': catalogMock([]),
    '../ui/businessDisplay': {},
  })
  const render = () => { react.reset(); return NewStoreWizard({ session, onCancel() {}, onCreated() {} }) }
  const next = () => control(render(), 'button', props => props.className === 'primary-button')
  control(render(), 'input', props => props.placeholder === '请输入门店名称').props.onChange({ target: { value: '合成新店' } })
  next().props.onClick()
  control(render(), 'button', props => Boolean(find(props.children?.[1], el => el.type === 'strong' && el.props.children === '其他 PMS 厂家'))).props.onClick()
  const change = (label, value) => control(render(), label === 'PMS 登录方式' ? 'select' : 'input', props => props['aria-label'] === label).props.onChange({ target: { value } })
  change('PMS 登录方式', 'PASSWORD')
  change('PMS 登录网址', 'https://pms.example/')
  change('PMS 登录账号', 'example-user')
  change('PMS 登录密码', 'example-password')
  assert.equal(next().props.disabled, true)
  const notice = control(render(), 'p', props => props.id === 'wizard-step-error')
  assert.match(notice.props.children, /请填写 PMS 厂家名称/u)
  assert.equal(next().props['aria-describedby'], notice.props.id)
  assert.equal(control(render(), 'input', props => props['aria-label'] === 'PMS 厂家名称').props['aria-invalid'], true)
  next().props.onClick()
  assert.ok(find(render(), element => element.type === 'h2' && element.props.children === '选择酒店系统厂家'))
  change('PMS 厂家名称', '新厂家')
  change('PMS 厂家名称', '新厂家 PMS')
  assert.equal(control(render(), 'input', props => props['aria-label'] === 'PMS 登录账号').props.value, 'example-user')
  assert.equal(control(render(), 'input', props => props['aria-label'] === 'PMS 登录密码').props.value, 'example-password')
  assert.equal(control(render(), 'input', props => props['aria-label'] === 'PMS 登录网址').props.value, 'https://pms.example/')
  assert.equal(next().props.disabled, false)
  assert.equal(find(render(), element => element.props.id === 'wizard-step-error'), null)
  next().props.onClick()
  assert.ok(find(render(), element => element.type === 'h2' && element.props.children === '配置 OTA 渠道'))
  control(render(), 'button', props => props.children === '上一步').props.onClick()
  assert.equal(control(render(), 'input', props => props['aria-label'] === 'PMS 登录密码').props.value, 'example-password')
})

test('custom manufacturer still validates the selected login mode while allowing credentials to be configured later', () => {
  const react = hooks()
  const { NewStoreWizard } = compile('pages/NewStoreWizard.tsx', { react: react.react,
    '../api/auth': {}, '../api/business': {}, '../components/ConsoleUi': ui,
    '../components/PmsAuthFields': auth, '../components/usePmsVendorCatalog': catalogMock([]),
    '../ui/businessDisplay': {},
  })
  const render = () => { react.reset(); return NewStoreWizard({ session, onCancel() {}, onCreated() {} }) }
  render(); react.state[0] = 1
  control(render(), 'button', props => Boolean(find(props.children?.[1], el => el.type === 'strong' && el.props.children === '其他 PMS 厂家'))).props.onClick()
  control(render(), 'input', props => props['aria-label'] === 'PMS 厂家名称').props.onChange({ target: { value: '新厂家' } })
  const next = () => control(render(), 'button', props => props.className === 'primary-button')
  const mode = value => control(render(), 'select', props => props['aria-label'] === 'PMS 登录方式').props.onChange({ target: { value } })
  assert.equal(next().props.disabled, false)
  mode('PASSWORD')
  control(render(), 'input', props => props['aria-label'] === 'PMS 登录账号').props.onChange({ target: { value: 'example-user' } })
  assert.equal(next().props.disabled, true)
  assert.match(control(render(), 'p', props => props.id === 'wizard-step-error').props.children, /同时填写登录账号和密码/u)
  mode('COOKIE')
  assert.equal(next().props.disabled, true)
  assert.match(control(render(), 'p', props => props.id === 'wizard-step-error').props.children, /填写本店 Cookie/u)
  control(render(), 'textarea', props => props['aria-label'] === 'PMS Cookie').props.onChange({ target: { value: 'example-session=synthetic' } })
  assert.equal(next().props.disabled, false)
  control(render(), 'input', props => props['aria-label'] === 'PMS 厂家名称').props.onChange({ target: { value: '新厂家 PMS' } })
  assert.equal(control(render(), 'textarea', props => props['aria-label'] === 'PMS Cookie').props.value, 'example-session=synthetic')
  assert.equal(next().props.disabled, false)
  mode('NONE')
  assert.equal(next().props.disabled, false)
  control(render(), 'input', props => props['aria-label'] === 'PMS 厂家名称').props.onChange({ target: { value: '  ' } })
  assert.equal(next().props.disabled, true)
})

test('legacy create entry uses the same catalog and sends OTHER plus manufacturer without forcing credentials', async () => {
  const react = hooks(), catalogCalls = [], writes = []
  const { HotelContextBar } = compile('components/HotelContextBar.tsx', { react: react.react,
    '../api/business': { initializeSimulationHotel: async input => { writes.push(input); return { resourceId: hotel.hotelId } },
      listSimulationHotels: async () => ({ hotels: [hotel], failedTenantIds: [] }) },
    './PmsAuthFields': auth, './usePmsVendorCatalog': catalogMock(catalogCalls),
  })
  const render = () => { react.reset(); return HotelContextBar({ context: null, canCreate: true, onApply() {} }) }
  let tree = render()
  const select = control(tree, 'select', props => props.value === 'MEITUAN_BIEYANGHONG')
  assert.match(renderToStaticMarkup(select), /金天鹅 PMS|住哲（旅智云） PMS/u)
  select.props.onChange({ target: { value: 'OTHER:金天鹅' } })
  tree = render()
  assert.equal(react.state[6].pmsSystemCode, 'OTHER'); assert.equal(react.state[6].pmsSystemName, '金天鹅')
  assert.equal(react.state[5].authMode, 'NONE')
  react.state[6] = { ...react.state[6], hotelDisplayName: '合成新店' }
  await control(render(), 'button', props => props.children === '创建评审门店').props.onClick()
  assert.equal(writes.length, 1); assert.equal(writes[0].pmsSystemName, '金天鹅')
  assert.equal(writes[0].pmsAuthMode, 'NONE')
  assert.equal(catalogCalls.every(args => args[0] === true && args[1] === undefined), true)
})

test('manufacturer editor recognizes saved Zhuzhe alias without changing it, then confirms a genuine Golden Swan switch', async () => {
  const react = hooks([hotel, 'OTHER', hotel.pmsSystemName, false, false, false, '', null])
  const catalogCalls = [], writes = []
  const { PmsSystemSelectionPanel } = compile('pages/PmsSystemSelectionPanel.tsx', { react: react.react,
    '../api/business': { changePmsSystem: async (scope, input) => { writes.push({ scope, input }); return hotel } },
    '../ui/businessDisplay': {}, '../components/usePmsVendorCatalog': catalogMock(catalogCalls),
  })
  const render = () => { react.reset(); return PmsSystemSelectionPanel({ context, canConfigure: true, onSaved() {}, onRefreshed() {} }) }
  assert.equal(control(render(), 'select').props.value, 'OTHER:住哲')
  assert.equal(control(render(), 'button', props => props.type === 'submit').props.disabled, true)
  assert.equal(react.state[2], '住哲（旅智云）')
  control(render(), 'select').props.onChange({ target: { value: 'OTHER:金天鹅' } })
  assert.equal(control(render(), 'select').props.value, 'OTHER:金天鹅')
  control(render(), 'select').props.onChange({ target: { value: 'OTHER:住哲' } })
  assert.equal(react.state[2], '住哲（旅智云）')
  assert.equal(control(render(), 'button', props => props.type === 'submit').props.disabled, true)
  control(render(), 'select').props.onChange({ target: { value: 'OTHER:金天鹅' } })
  control(render(), 'input', props => props.type === 'checkbox').props.onChange({ target: { checked: true } })
  await render().props.onSubmit({ preventDefault() {} })
  assert.equal(writes.length, 1)
  assert.equal(writes[0].input.pmsSystemCode, 'OTHER'); assert.equal(writes[0].input.pmsSystemName, '金天鹅')
  assert.equal(writes[0].input.expectedRowVersion, 9)
  assert.equal(catalogCalls.every(args => args[0] === true && args[1] === hotel.tenantId), true)
  control(render(), 'select').props.onChange({ target: { value: 'OTHER' } })
  control(render(), 'input', props => props['aria-label'] === 'PMS 厂家名称').props.onChange({ target: { value: '住哲' } })
  assert.ok(find(render(), element => element.type === 'input' && element.props['aria-label'] === 'PMS 厂家名称'))
})
