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

async function loadPage({ zhuzheBroadcast = false, brief, futureBrief, canConfigure = true } = {}) {
  const states = []
  const refs = []
  const effects = []
  let stateIndex = 0
  let refIndex = 0
  let testCalls = 0
  let overviewOpened = false
  const confirmations = []
  const replayCalls = []
  const config = {
    enabled: true, webhookConfigured: true, endpointSha256: 'example-fingerprint',
    broadcastStartHour: 8, broadcastQuietHour: 22, broadcastIntervalHours: 1,
    broadcastScheduleMode: 'CUSTOM_V1',
  }
  const scope = { exports: {}, window: { confirm: (text) => {
    confirmations.push(text)
    return true
  } } }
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
      loadBriefs: async () => [brief, futureBrief].filter(Boolean),
      loadIncidents: async () => [],
      loadOutboxPreview: async () => [{
        messageKey: 'fixture-message', messageType: 'TODAY_REVENUE',
        deliveryStatus: 'DELIVERED', bodyPreview: '已有发送记录', createdAt: '2026-11-21T08:30:00Z',
      }],
      loadWeComConfig: async () => config,
      sendWeComTestSuite: async () => {
        testCalls++
        if (zhuzheBroadcast) return {
          collectionRun: null, requestedTemplateCount: 1,
          deliveries: [{ deliveryStatus: 'DELIVERED' }], skippedTemplates: [], failedTemplates: [],
        }
        throw new Error('测试发送失败的已知原因')
      },
      replayLatestWeComBrief: async (context, runId) => {
        replayCalls.push({ context, runId })
        return { deliveries: [], skippedTemplates: [], failedTemplates: [] }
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
      canConfigure, zhuzheBroadcast,
      onOpenOverview: () => { overviewOpened = true },
    })
  }
  render()
  for (const mount of effects.splice(0)) mount()
  await new Promise(setImmediate)
  return { render, testCalls: () => testCalls, overviewOpened: () => overviewOpened, confirmations, replayCalls }
}

const button = (tree, title) => findControl(tree, 'button', (props) => props.children === title)

test('failed test delivery leaves saved settings and previous send records visible', async () => {
  const page = await loadPage()
  const testButton = button(page.render(), '采集并发送安全测试模板')
  assert.equal(testButton.disabled, false)
  await testButton.onClick()
  assert.equal(page.testCalls(), 1)
  const html = renderToStaticMarkup(page.render())
  assert.match(html, /测试发送失败的已知原因/u)
  assert.match(html, /保存播报设置/u)
  assert.match(html, /已有发送记录/u)
})

test('016 keeps saved scheduling and blocks test and replay until a verified preview is available', async () => {
  const page = await loadPage({ zhuzheBroadcast: true })
  let tree = page.render()
  assert.equal(button(tree, '发送住哲测试简报').disabled, true)
  assert.equal(button(tree, '补发最新住哲简报').disabled, true)
  await button(tree, '发送住哲测试简报').onClick()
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
  button(page.render(), '前往门店概览').onClick()
  assert.equal(page.overviewOpened(), true)
  const html = renderToStaticMarkup(page.render())
  assert.match(html, /暂无通过时效校验的住哲简报/u)
  assert.match(html, /已有发送记录/u)
  assert.doesNotMatch(html, /企业微信群会按计划收到播报/u)
})

const verifiedZhuzheBrief = {
  briefId: 'zhuzhe-source-sample', simulationRunId: 'zhuzhe-source-sample', revisionNo: 1,
  businessDate: '2026-11-21', cutoffAt: '2026-11-21T08:29:00Z',
  completenessCode: 'COMPLETE', simulationMode: false,
  content: '预计房费 4220 元',
}

test('016 test uses the verified preview with no collection run and replay retains the verified ID', async () => {
  const page = await loadPage({ zhuzheBroadcast: true, brief: verifiedZhuzheBrief })
  const rendered = renderToStaticMarkup(page.render())
  assert.match(rendered, /预计房费 4220 元/u)
  assert.match(rendered, /2026-11-21T08:29:00Z/u)
  const sendTest = button(page.render(), '发送住哲测试简报')
  assert.equal(sendTest.disabled, false)
  await sendTest.onClick()
  assert.equal(page.testCalls(), 1)
  assert.match(page.confirmations[0], /最新核验的住哲经营数据/u)
  const tested = renderToStaticMarkup(page.render())
  assert.match(tested, /住哲测试简报送达 1\/1/u)
  assert.doesNotMatch(tested, /已重新采集/u)
  const replay = button(page.render(), '补发最新住哲简报')
  assert.equal(replay.disabled, false)
  replay.onClick()
  assert.equal(page.replayCalls[0]?.runId, verifiedZhuzheBrief.simulationRunId)
  assert.match(page.confirmations[1], /最新核验的住哲数据/u)
})

test('016 viewer can see the verified preview without delivery controls', async () => {
  const page = await loadPage({ zhuzheBroadcast: true, brief: verifiedZhuzheBrief, canConfigure: false })
  const tree = page.render()
  assert.equal(button(tree, '发送住哲测试简报').disabled, true)
  assert.equal(button(tree, '补发最新住哲简报'), undefined)
  assert.match(renderToStaticMarkup(tree), /预计房费 4220 元/u)
})

const verifiedZhuzheFutureBrief = {
  ...verifiedZhuzheBrief,
  briefId: 'zhuzhe-future-sample', simulationRunId: 'zhuzhe-future-sample',
  templateCode: 'FUTURE_14D', cutoffAt: '2026-11-21T08:39:00Z',
  content: '日期｜预订/可售',
}

test('016 forecast-only preview stays visible without enabling today send controls', async () => {
  const page = await loadPage({ zhuzheBroadcast: true, futureBrief: verifiedZhuzheFutureBrief })
  const tree = page.render()
  const html = renderToStaticMarkup(tree)
  assert.match(html, /当日\+未来14天房态/u)
  assert.match(html, /日期｜预订\/可售/u)
  assert.match(html, /暂无通过时效校验的当日经营简报/u)
  assert.equal(button(tree, '发送住哲测试简报').disabled, true)
  assert.equal(button(tree, '补发最新住哲简报').disabled, true)
})

test('016 replay stays pinned to the today brief when the forecast is newer', async () => {
  const page = await loadPage({ zhuzheBroadcast: true, brief: verifiedZhuzheBrief, futureBrief: verifiedZhuzheFutureBrief })
  const tree = page.render()
  const html = renderToStaticMarkup(tree)
  assert.match(html, /当日经营简报/u)
  assert.match(html, /当日\+未来14天房态/u)
  const replay = button(tree, '补发最新住哲简报')
  assert.equal(replay.disabled, false)
  replay.onClick()
  assert.equal(page.replayCalls[0]?.runId, verifiedZhuzheBrief.simulationRunId)
  assert.match(page.confirmations[0], /有已核验的远期房态时会一并发送/u)
})
