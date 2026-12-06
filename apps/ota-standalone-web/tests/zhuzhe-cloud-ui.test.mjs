import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'
const require = createRequire(import.meta.url)
function moduleFor(path, imports = {}, expose = []) {
  const source = readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')
  const exports = {}, omitted = new Proxy({}, { get: () => () => null })
  const { outputText } = ts.transpileModule(source + '\nexport { ' + expose.join(',') + ' }',
    { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  runInNewContext(outputText, { exports, Date, require: key => imports[key] ?? (key.startsWith('.') ? omitted : require(key)) })
  return exports
}
const cloud = moduleFor('domain/zhuzheCloud.ts')
const hotel = { tenantId: 'example-tenant', hotelId: 'example-hotel', hotelCode: '018', pmsSystemCode: 'OTHER', pmsSystemName: '住哲云PMS' }
const monitor = { ...hotel, sourceSystem: 'OTHER', vendorKey: 'OTHER:住哲云pms', collectionRunId: 'example-run',
  simulationMode: false, cutoffAt: new Date().toISOString(), completeness: 'COMPLETE', businessDateBasis: 'PMS_CONFIRMED' }

test('new provider has independent current-store provenance, excluding the 016 pilot', () => {
  assert.equal(cloud.hasZhuzheCloudSnapshot(hotel, monitor), true)
  for (const patch of [{ hotelId: 'other' }, { tenantId: 'other' }, { vendorKey: 'OTHER:住哲' },
    { sourceSystem: 'YILIAN_CLOUD' }, { collectionRunId: '' }, { simulationMode: true }]) {
    assert.equal(cloud.hasZhuzheCloudSnapshot(hotel, { ...monitor, ...patch }), false)
  }
  for (const name of ['住哲', '旅智云', '住哲（旅智云）', '金天鹅']) {
    assert.equal(cloud.isZhuzheCloudVendor({ ...hotel, pmsSystemName: name }), false)
  }
})

test('real complete data unlocks the badge but partial and unconfirmed data remain explicit', () => {
  const { pmsState } = moduleFor('pages/StoreConsolePage.tsx', {
    react: { lazy: () => null }, '../domain/zhuzheCloud': cloud,
    '../domain/goldenSwan': moduleFor('domain/goldenSwan.ts'),
    '../domain/pmsRepair': moduleFor('domain/pmsRepair.ts'),
    '../domain/zhuzhePilot': { isZhuzhePilotStore: () => false },
  }, ['pmsState'])
  const summary = { hotel, monitor, incidents: [], trustedDeviceStatus: { eligible: false } }
  assert.equal(pmsState(summary).label, '正常')
  assert.equal(pmsState({ ...summary, monitor: { ...monitor, completeness: 'PARTIAL' } }).label, '部分数据可用')
  assert.equal(pmsState({ ...summary, monitor: { ...monitor, businessDateBasis: 'CALENDAR_FALLBACK' } }).label, '营业日待核验')
  assert.equal(pmsState({ ...summary, monitor: { ...monitor, vendorKey: 'OTHER:住哲' } }).label, '待接入')
})

