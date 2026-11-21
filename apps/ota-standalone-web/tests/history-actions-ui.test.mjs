import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const transpile = (file) => ts.transpileModule(
  readFileSync(new URL(file, import.meta.url), 'utf8'),
  { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } },
).outputText
const historySource = transpile('../src/pages/HistoryPage.tsx')
const statePanel = { exports: {}, require }
runInNewContext(transpile('../src/components/StatePanel.tsx'), statePanel)

function findControl(tree, type, matches) {
  if (!React.isValidElement(tree)) return undefined
  if (tree.type === type && matches(tree.props)) return tree.props
  for (const child of React.Children.toArray(tree.props.children)) {
    const control = findControl(child, type, matches)
    if (control) return control
  }
  return undefined
}

async function loadPage(formalBroadcastPending) {
  const states = []
  const refs = []
  const effects = []
  let stateIndex = 0
  let refIndex = 0
  let testCalls = 0
  const config = {
    enabled: true, webhookConfigured: true, endpointSha256: 'example-fingerprint',
    broadcastStartHour: 8, broadcastQuietHour: 22, broadcastIntervalHours: 1,
    broadcastScheduleMode: 'CUSTOM_V1',
  }
  const scope = { exports: {}, window: { confirm: () => true } }
  scope.require = (id) => {
    if (id === 'react') return {
      ...React,
      useState(initial) {
        const index = stateIndex++
        if (!(index in states)) states[index] = initial
        return [states[index], (value) => { states[index] = value }]
      },
      useRef(initial) {
        const index = refIndex++
        refs[index] ??= { current: initial }
        return refs[index]
      },
      useCallback: (fn) => fn,
      useEffect: (fn) => effects.push(fn),
    }
    if (id === '../components/StatePanel') return statePanel.exports
    if (id === './WeComStoreRepairSummary') return { WeComStoreRepairSummary: () => null }
    if (id === '../ui/businessDisplay') return {
      businessCodeLabel: (code, fallback) => code ?? fallback,
      businessErrorMessage: (error) => error.message,
      safeBusinessText: (value) => value,
      formatBusinessTime: (value) => value,
    }
    if (id === '../api/business') return {
      loadBriefs: async () => [],
      loadIncidents: async () => [],
      loadOutboxPreview: async () => [{
        messageKey: 'fixture-message', messageType: 'TODAY_REVENUE',
        deliveryStatus: 'DELIVERED', bodyPreview: '已有发送记录', createdAt: '2026-11-21T08:30:00Z',
      }],
      loadWeComConfig: async () => config,
      sendWeComTestSuite: async () => {
        testCalls++
        throw new Error('测试发送失败的已知原因')
      },
    }
    return require(id)
  }
  runInNewContext(historySource, scope)
  const render = () => {
    stateIndex = 0
    refIndex = 0
    return scope.exports.HistoryPage({
      context: { tenantId: 'test-tenant', hotelId: 'test-store' },
      canConfigure: true, formalBroadcastPending,
    })
  }
  render()
  for (const mount of effects.splice(0)) mount()
  await new Promise(setImmediate)
  return { render, testCalls: () => testCalls }
}

const button = (tree, title) => findControl(tree, 'button', (props) => props.children === title)

test('failed test delivery leaves saved settings and previous send records visible', async () => {
  const page = await loadPage(false)
  const testButton = button(page.render(), '采集并发送安全测试模板')
  assert.equal(testButton.disabled, false)
  await testButton.onClick()
  assert.equal(page.testCalls(), 1)
  const html = renderToStaticMarkup(page.render())
  assert.match(html, /测试发送失败的已知原因/u)
  assert.match(html, /保存播报设置/u)
  assert.match(html, /已有发送记录/u)
})

test('store awaiting formal broadcasts keeps its saved plan while delivery actions are unavailable', async () => {
  const page = await loadPage(true)
  let tree = page.render()
  assert.equal(button(tree, '采集并发送安全测试模板').disabled, true)
  assert.equal(button(tree, '补发最新正式播报').disabled, true)
  await button(tree, '采集并发送安全测试模板').onClick()
  assert.equal(page.testCalls(), 0)
  const autoBroadcast = (view) => findControl(view, 'input', (props) =>
    props['aria-label'] === '启用当前门店自动播报')
  assert.equal(autoBroadcast(tree).checked, true)
  autoBroadcast(tree).onChange({ target: { checked: false } })
  tree = page.render()
  assert.equal(autoBroadcast(tree).checked, false)
  assert.equal(autoBroadcast(tree).disabled, false)
  autoBroadcast(tree).onChange({ target: { checked: true } })
  assert.equal(autoBroadcast(page.render()).checked, true)
  const html = renderToStaticMarkup(page.render())
  assert.match(html, /正式企微播报待接入/u)
  assert.match(html, /已有发送记录/u)
  assert.doesNotMatch(html, /企业微信群会按计划收到播报/u)
})
