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
function component(name, imports = {}, expose = []) {
  const { outputText } = ts.transpileModule(`${source(name)}\nexport { ${expose.join(', ')} }`, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  runInNewContext(outputText, { exports, Error, URL, Date,
    require: id => imports[id] ?? require(id) })
  return exports
}
const context = { tenantId: 'synthetic-tenant', hotelId: 'synthetic-017' }
const challenge = { state: 'WAITING_FOR_CAPTCHA', challengeId: 'synthetic-challenge',
  expiresAt: '2030-01-01T00:00:00.000Z', captchaImage: 'data:image/png;base64,c3ludGhldGlj' }

function find(element, predicate) {
  if (!React.isValidElement(element)) return null
  if (predicate(element)) return element
  for (const child of React.Children.toArray(element.props.children)) {
    const match = find(child, predicate)
    if (match) return match
  }
  return null
}
function panel({ initial = { state: 'NOT_STARTED' }, canConfigure = true, submitResult = { state: 'AUTHENTICATED' },
  loadLogin = async () => initial, prepareLogin = async () => challenge,
  collectionResult = { status: 'SUCCEEDED', successfulSourceCount: 3, sourceCount: 3 } } = {}) {
  const state = [initial, '', false, '', ''], calls = [], effects = []
  let index = 0, changed = 0, ref
  const { GoldenSwanLoginPanel } = component('pages/GoldenSwanLoginPanel.tsx', {
    react: { ...React, useEffect: effect => effects.push(effect), useRef: value => ref ??= { current: value }, useState(initial) {
      const position = index++
      if (!(position in state)) state[position] = initial
      return [state[position], value => {
        state[position] = typeof value === 'function' ? value(state[position]) : value
      }]
    } },
    '../api/business': {
      loadGoldenSwanLogin: loadLogin,
      prepareGoldenSwanLogin: async (scope, expectedChallengeId) => {
        calls.push({ action: 'PREPARE', scope, expectedChallengeId })
        return prepareLogin(scope, expectedChallengeId)
      },
      submitGoldenSwanLogin: async (scope, challengeId, captcha) => {
        calls.push({ action: 'SUBMIT', scope, challengeId, captcha }); return submitResult
      },
      triggerLiveCollection: async scope => {
        calls.push({ action: 'COLLECT', scope }); return collectionResult
      },
    },
    '../ui/businessDisplay': { businessErrorMessage: () => '需要重新验证' },
  })
  const render = (scope = context) => {
    index = 0
    effects.length = 0
    return GoldenSwanLoginPanel({ context: scope, canConfigure, onStatusChanged: () => { changed += 1 } })
  }
  const click = async name => {
    const button = find(render(), element => element.type === 'button' && element.props.children === name)
    assert.ok(button, `missing ${name}`)
    button.props.onClick()
    await new Promise(resolve => setImmediate(resolve))
  }
  const mount = scope => {
    render(scope)
    return effects[0]()
  }
  return { state, calls, render, click, mount, changed: () => changed }
}

test('Golden Swan CAPTCHA step has one action that submits the code and collects once', async () => {
  const view = panel()
  await view.click('获取验证码')
  assert.equal(view.calls.length, 1)
  assert.equal(view.calls[0].scope.hotelId, context.hotelId)
  let tree = view.render()
  assert.ok(find(tree, element => element.type === 'img' && element.props.src === challenge.captchaImage))
  assert.equal(find(tree, element => element.type === 'button' && element.props.children === '验证并采集').props.disabled, true)
  assert.equal(find(tree, element => element.type === 'button' && element.props.children === '获取验证码'), null)
  assert.equal(find(tree, element => element.type === 'button' && element.props.children === '重新获取验证码').props.className, 'secondary')
  find(tree, element => element.type === 'input').props.onChange({ target: { value: 'aB12' } })
  await view.click('验证并采集')
  assert.equal(view.calls[1].challengeId, challenge.challengeId)
  assert.equal(view.calls[1].captcha, 'aB12')
  assert.equal(view.calls.filter(call => call.action === 'PREPARE').length, 1)
  assert.equal(view.calls.filter(call => call.action === 'COLLECT').length, 1)
  tree = view.render()
  assert.doesNotMatch(renderToStaticMarkup(tree), /aB12/u)
  assert.match(renderToStaticMarkup(tree), /本次采集已完成/u)
  await view.click('立即采集')
  assert.equal(view.calls.filter(call => call.action === 'COLLECT').length, 2)
  assert.match(renderToStaticMarkup(view.render()), /3\/3 个来源可用/u)
})

test('failed, expired and missing CAPTCHA states require a new manual connection', async () => {
  const view = panel({ initial: challenge, submitResult: { state: 'FAILED', errorCode: 'GOLDEN_SWAN_CAPTCHA_INVALID' } })
  find(view.render(), element => element.type === 'input').props.onChange({ target: { value: 'bad1' } })
  await view.click('验证并采集')
  assert.equal(view.calls.length, 1)
  assert.equal(view.calls.filter(call => call.action === 'COLLECT').length, 0)
  assert.match(renderToStaticMarkup(view.render()), /需要重新验证/u)
  assert.equal(find(view.render(), element => element.type === 'input'), null)
  const expired = panel({ initial: { state: 'EXPIRED' } })
  assert.match(renderToStaticMarkup(expired.render()), /验证码已过期/u)
  assert.equal(find(expired.render(), element => element.type === 'button' && element.props.children === '验证并采集'), null)
  const invalidImage = panel({ initial: { ...challenge, captchaImage: 'https://external.example/captcha.png' } })
  assert.equal(find(invalidImage.render(), element => element.type === 'img'), null)
  assert.equal(find(invalidImage.render(), element => element.type === 'button' && element.props.children === '验证并采集').props.disabled, true)
  await invalidImage.click('重新获取验证码')
  assert.equal(invalidImage.calls[0].expectedChallengeId, challenge.challengeId)
})

test('refreshes the current CAPTCHA and drops the answer for the previous image', async () => {
  const next = { ...challenge, challengeId: 'replacement-challenge' }
  const view = panel({ initial: challenge, prepareLogin: async () => next })
  find(view.render(), element => element.type === 'input').props.onChange({ target: { value: 'aB12' } })
  await view.click('重新获取验证码')
  assert.deepEqual(view.calls, [{ action: 'PREPARE', scope: context, expectedChallengeId: challenge.challengeId }])
  assert.equal(view.state[0].challengeId, next.challengeId)
  assert.equal(find(view.render(), element => element.type === 'input').props.value, '')
})

test('ignores late status and action responses, and resets pending controls when switching hotels', async () => {
  const { promise: initialRead, resolve: statusArrived } = Promise.withResolvers()
  const { promise: nextCode, resolve: codeArrived } = Promise.withResolvers()
  const saved = { state: 'SESSION_SAVED' }
  const nextHotel = { ...context, hotelId: 'synthetic-018' }
  const view = panel({
    loadLogin: scope => scope === context ? initialRead : Promise.resolve(saved),
    prepareLogin: (_, expectedChallengeId) => expectedChallengeId ? nextCode : challenge,
  })
  const unmount = view.mount()
  await view.click('获取验证码')
  statusArrived(saved)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(view.state[0].challengeId, challenge.challengeId)
  await view.click('重新获取验证码')
  assert.equal(view.state[2], true)
  unmount()
  view.mount(nextHotel)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(view.state[2], false)
  codeArrived({ ...challenge, challengeId: 'old-hotel-replacement' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(view.state[0], saved)
})

test('shows preparation and verification progress without exposing a stale CAPTCHA form', () => {
  for (const [state, label] of [['PREPARING', '正在获取验证码'], ['VERIFYING', '正在验证验证码']]) {
    const view = panel({ initial: { ...challenge, state } })
    const tree = view.render()
    assert.match(renderToStaticMarkup(tree), new RegExp(label, 'u'))
    assert.equal(find(tree, element => element.type === 'img' || element.type === 'input' || element.type === 'button'), null)
  }
})

test('pressing Enter verifies the entered code and reports a partial collection accurately', async () => {
  const view = panel({ initial: challenge, collectionResult: { status: 'PARTIAL', successfulSourceCount: 2, sourceCount: 3 } })
  find(view.render(), element => element.type === 'input').props.onChange({ target: { value: 'aB12' } })
  let prevented = false
  find(view.render(), element => element.type === 'input').props.onKeyDown({ key: 'Enter', preventDefault() { prevented = true } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(prevented, true)
  assert.deepEqual(view.calls.map(call => call.action), ['SUBMIT', 'COLLECT'])
  assert.match(renderToStaticMarkup(view.render()), /本次采集部分完成，2\/3 个来源可用/u)
})

test('read-only users have no authentication or collection actions', () => {
  const view = panel({ initial: challenge, canConfigure: false })
  assert.equal(find(view.render(), element => element.type === 'button'), null)
  assert.equal(find(view.render(), element => element.type === 'input').props.disabled, true)
  assert.equal(view.calls.length, 0)
})

test('a saved session can collect without starting a new CAPTCHA challenge', async () => {
  const view = panel({ initial: { state: 'SESSION_SAVED' },
    collectionResult: { status: 'PARTIAL', successfulSourceCount: 3, sourceCount: 3 } })
  assert.match(renderToStaticMarkup(view.render()), /登录会话已保存/u)
  assert.equal(find(view.render(), element => element.type === 'input'), null)
  await view.click('立即采集')
  assert.deepEqual(view.calls.map(call => call.action), ['COLLECT'])
  assert.match(renderToStaticMarkup(view.render()), /本次采集部分完成/u)
})

test('the repair introduction defers to the real Golden Swan session state', () => {
  function repairView(sessionState, canConfigure = true, pmsSystemName = '金天鹅') {
    let index = 0
    const login = panel({ initial: { state: sessionState }, canConfigure })
    const { StoreRepairPanel } = component('pages/StoreRepairPanel.tsx', {
      react: { ...React, useEffect() {}, useCallback: callback => callback, useState(initial) {
        const position = index++
        return [position === 6 ? false : initial, () => {}]
      } },
      '../api/business': {}, '../api/trustedDevice': {},
      '../domain/goldenSwan': component('domain/goldenSwan.ts'),
      '../domain/zhuzheCloud': component('domain/zhuzheCloud.ts'),
      '../components/ConsoleUi': {
        Icon: () => null, LoadingState: () => null,
        Status: ({ children }) => React.createElement('span', null, children),
      },
      './TrustedDevicePanel': {}, './BieyanghongCookieRepairPanel': {},
      './GoldenSwanLoginPanel': { GoldenSwanLoginPanel: () => login.render() },
      './GoldenSwanMobileRepairLink': { GoldenSwanMobileRepairLink: () => null },
      '../ui/businessDisplay': {},
    })
    return renderToStaticMarkup(StoreRepairPanel({ context, hotelCode: '017',
      pmsSystemCode: 'OTHER', pmsSystemName, canConfigure, onStatusChanged() {} }))
  }
  for (const [state, expected] of [
    ['SESSION_SAVED', '登录会话已保存'], ['AUTHENTICATED', '登录已验证'],
    ['WAITING_FOR_CAPTCHA', '等待填写验证码'], ['FAILED', '本次验证未完成'],
  ]) {
    const html = repairView(state)
    assert.match(html, /登录状态见下方/u)
    assert.ok(html.includes(expected), `missing actual state ${state}`)
    assert.doesNotMatch(html, /等待登录验证/u)
  }
  const readOnly = repairView('SESSION_SAVED', false)
  assert.match(readOnly, /请联系管理员核对登录状态/u)
  assert.doesNotMatch(readOnly, /登录状态见下方|登录已验证/u)
  assert.match(repairView('SESSION_SAVED', true, '其他厂家'), /待适配/u)
})

test('native room counts retain their room label without changing room-night metrics', () => {
  const { metricLabel } = component('ui/businessDisplay.ts')
  assert.equal(metricLabel('soldRooms', 'ROOM'), '当日已售房间')
  assert.equal(metricLabel('soldRooms', 'ROOM_NIGHT'), '当日已售间夜')
})

test('native order panels keep failed date coverage unknown and preserve verified zero', () => {
  const { GoldenSwanOrdersPanel } = component('pages/GoldenSwanOrdersPanel.tsx')
  const summary = {
    businessDate: '2026-12-01', coverage: { createdThrough: '2026-12-01 23:59:59', plannedFrom: '2026-12-01', plannedThrough: '2027-06-01',
      hourFrom: '2026-12-01 23:00:00', hourThrough: '2026-12-01 23:59:59' },
    reservations: { createdOrders: 1, activeRoomOrders: 1, createdByChannel: { CTRIP: 1 },
      plannedRoomNights: null, plannedTodayRoomOrders: null, plannedFutureRoomOrders: null,
      roomOrdersByChannel: { CTRIP: { active: 1, canceled: 0, today: null, future: null, plannedRoomNights: null } } },
    arrivals: null, cancellations: null, failures: { arrivals: 'GOLDEN_SWAN_ORDER_REQUEST_TIMEOUT' },
  }
  const tree = GoldenSwanOrdersPanel({ summary })
  const row = find(tree, element => element.type === 'tr' && React.Children.toArray(element.props.children)[0]?.props?.children === '携程')
  const cells = React.Children.toArray(row.props.children).map(cell => cell.props.children)
  assert.deepEqual(cells, ['携程', 1, 1, '—', '—', '—', '—', 0, '—'])
  const text = renderToStaticMarkup(tree)
  assert.match(text, /2027-06-01/u)
  assert.match(text, /不等同于已执行间夜/u)
  assert.match(text, /登记入住：本次来源读取未完成/u)
})

test('verified hourly rooms stay visible separately from planned overnight nights', () => {
  const { GoldenSwanOrdersPanel } = component('pages/GoldenSwanOrdersPanel.tsx')
  const summary = { businessDate: '2026-12-02', coverage: {
    createdThrough: '2026-12-02 11:28:58', plannedFrom: '2026-12-02', plannedThrough: '2027-06-02',
    hourFrom: '2026-12-02 10:28:59', hourThrough: '2026-12-02 11:28:58',
  }, reservations: { createdOrders: 6, activeRoomOrders: 9, hourlyRoomOrders: 1,
    createdByChannel: { CTRIP: 4, MEITUAN: 2 }, plannedRoomNights: 8,
    plannedTodayRoomOrders: 6, plannedFutureRoomOrders: 3,
    todayPlannedRoomNights: 5, futurePlannedRoomNights: 3,
    roomOrdersByChannel: { CTRIP: { active: 7, hourly: 1, plannedRoomNights: 6, today: 4, future: 3, canceled: 0 } },
  }, failures: {} }
  const tree = GoldenSwanOrdersPanel({ summary })
  const row = find(tree, element => element.type === 'tr' && React.Children.toArray(element.props.children)[0]?.props?.children === '携程')
  const cells = React.Children.toArray(row.props.children).map(cell => cell.props.children)
  assert.deepEqual(cells.slice(0, 5), ['携程', 4, 7, 1, 6])
  const text = renderToStaticMarkup(tree)
  assert.match(text, /含时租 1 房单/u)
  assert.match(text, /8 间夜/u)
  assert.match(text, /不计过夜间夜/u)
})

test('Golden Swan readiness requires real current-store provenance and preserves incomplete or stale states', () => {
  const golden = component('domain/goldenSwan.ts')
  const repair = component('domain/pmsRepair.ts')
  const { pmsState } = component('pages/StoreConsolePage.tsx', {
    react: { lazy: () => null },
    '../domain/goldenSwan': golden,
    '../domain/zhuzheCloud': component('domain/zhuzheCloud.ts'),
    '../domain/zhuzhePilot': { isZhuzhePilotStore: () => false },
    '../domain/pmsRepair': repair,
    './otaOperatingData': {}, '../api/business': {}, '../api/hourlyForecast': {},
    '../api/trustedDevice': {}, '../components/ConsoleUi': {}, '../ui/businessDisplay': {},
    './StoreForecastOverview': {}, './StoreDirectory': {}, './MeituanPeerEntry': {},
    './HistoryPage': {}, './HotSellingRoomConfigPanel': {}, './MappingTargetPage': {},
    './MeituanCloudPilotSummary': {}, './OtaCloudBrowserPanel': {}, '../domain/ctripCloud': {},
    '../domain/cloudOperatingData': {}, './CloudOperatingDataPanel': {}, './FliggyTrafficPanel': {},
    './GoldenSwanOrdersPanel': {}, './GoldenSwanForecastPanel': {},
    './OtaOperatingDataPanel': {}, './ReportSourceConfigPage': {},
    './OtaSourceConfigPanel': {}, './StoreRepairPanel': {}, './ZhuzheShadowStatusPanel': {}, './StoreDeletionButton': {}, './StoreSettingsButton': {},
  }, ['pmsState'])
  const hotel = { ...context, pmsSystemCode: 'OTHER', pmsSystemName: '金天鹅' }
  const monitor = { ...context, sourceSystem: 'OTHER', vendorKey: 'OTHER:金天鹅',
    simulationMode: false, businessDateBasis: 'PMS_CONFIRMED', collectionRunId: 'synthetic-run',
    completeness: 'COMPLETE', cutoffAt: new Date().toISOString() }
  const summary = { hotel, monitor, incidents: [], trustedDeviceStatus: { eligible: false } }
  assert.equal(pmsState(summary).label, '正常')
  assert.equal(pmsState({ ...summary, monitor: { ...monitor, completeness: 'PARTIAL' } }).label, '部分数据可用')
  assert.equal(pmsState({ ...summary, monitor: { ...monitor, completeness: 'PARTIAL', businessDateBasis: 'CALENDAR_FALLBACK' } }).label, '部分数据可用')
  assert.equal(pmsState({ ...summary, monitor: { ...monitor, businessDateBasis: 'CALENDAR_FALLBACK' } }).label, '营业日待核验')
  assert.equal(pmsState({ ...summary, monitor: { ...monitor, cutoffAt: '2020-01-01T00:00:00.000Z' } }).tone, 'error')
  assert.equal(pmsState({ ...summary, monitor: { ...monitor, cutoffAt: '2020-01-01T00:00:00.000Z', completeness: 'PARTIAL' } }).tone, 'error')
  for (const change of [{ hotelId: 'another-hotel' }, { simulationMode: true }, { vendorKey: 'OTHER:另一家' }, { collectionRunId: '' }]) {
    assert.equal(golden.hasGoldenSwanSnapshot(hotel, { ...monitor, ...change }), false)
    assert.equal(pmsState({ ...summary, monitor: { ...monitor, ...change } }).label, '待接入')
  }
})
