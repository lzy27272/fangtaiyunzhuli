import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'

function loadModule(file, imports = {}, expose = []) {
  const source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')
  const code = ts.transpileModule(`${source}\nexport { ${expose.join(', ')} }\n`, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  runInNewContext(code, { exports, require: (name) => imports[name] ?? {} })
  return exports
}

const zhuzhe = loadModule('domain/zhuzhePilot.ts')
const repair = loadModule('domain/pmsRepair.ts')
const goldenSwan = loadModule('domain/goldenSwan.ts')
const hotel = {
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
  hotelCode: '016',
  pmsSystemCode: 'OTHER',
  pmsSystemName: '住哲旅智云',
}

function monitorFor(state) {
  return {
    completeness: 'UNAVAILABLE',
    pmsReadOnlyHealth: state ? {
      state,
      observedAt: '2026-11-21T10:50:06.000Z',
      businessDate: '2026-11-21',
      failureAt: state === 'FAILED' ? '2026-11-21T11:00:10.000Z' : null,
    } : undefined,
  }
}

test('the 016 badge and repair destination use monitored read-only health', () => {
  const { pmsState, directTarget } = loadModule('pages/StoreConsolePage.tsx', {
    react: { lazy: () => null },
    '../domain/pmsRepair': repair,
    '../domain/zhuzhePilot': zhuzhe,
    '../domain/goldenSwan': goldenSwan,
    '../domain/zhuzheCloud': loadModule('domain/zhuzheCloud.ts'),
    './otaOperatingData': { groupOtaOperatingSources: () => [] },
  }, ['pmsState', 'directTarget'])
  const summary = { hotel, monitor: monitorFor('READY'), incidents: [], otaSources: [], briefs: [] }
  assert.equal(pmsState(summary).label, '住哲只读采集正常')
  assert.equal(directTarget(summary), null)
  const failed = { ...summary, monitor: monitorFor('FAILED') }
  assert.equal(pmsState(failed).label, '住哲实时采集异常')
  assert.equal(directTarget(failed).tab, 'overview')
  assert.equal(pmsState({ ...summary, monitor: monitorFor('STALE') }).tone, 'warning')
  assert.equal(pmsState({ ...summary, hotel: { ...hotel, hotelId: 'another-store' } }).label, '待接入')
})

test('016 exception fallback reports a real failed read rather than a missing formal snapshot', async () => {
  let monitor = monitorFor('READY')
  const { loadIssuesForHotel } = loadModule('pages/ExceptionCenterPage.tsx', {
    '../api/business': {
      loadMonitor: async () => monitor,
      loadOtaSources: async () => [],
      loadWeComConfig: async () => ({}),
      loadIncidents: async () => [],
    },
    '../api/trustedDevice': { loadTrustedDeviceStatus: async () => ({ eligible: false }) },
    '../domain/pmsRepair': repair,
    '../domain/zhuzhePilot': zhuzhe,
  }, ['loadIssuesForHotel'])
  assert.equal((await loadIssuesForHotel(hotel)).length, 0)
  monitor = monitorFor(undefined)
  assert.equal((await loadIssuesForHotel(hotel)).length, 0)
  monitor = monitorFor('FAILED')
  const [actual] = await loadIssuesForHotel(hotel)
  assert.equal(actual.kind, 'COLLECTION')
  assert.equal(actual.zhuzheReport, true)
  assert.equal(actual.observedAt, monitor.pmsReadOnlyHealth.failureAt)
  const [other] = await loadIssuesForHotel({ ...hotel, hotelId: 'another-store' })
  assert.equal(other.kind, 'PMS_REPAIR')
  assert.match(other.detail, /PMS快照不完整/u)
})
