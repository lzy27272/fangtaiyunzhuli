import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const source = name => readFileSync(new URL(`../src/pages/${name}.tsx`, import.meta.url), 'utf8')
const entry = {}
runInNewContext(ts.transpileModule(source('MeituanPeerEntry'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  exports: entry,
  require: id => {
    if (id === '../components/ConsoleUi') return { PlatformIcon: () => null }
    if (id === 'react/jsx-runtime') return jsxRuntime
    throw new Error(`Unexpected dependency: ${id}`)
  },
})
const { hasPeerMonitor, PeerEntryButton } = entry
const consolePage = source('StoreConsolePage')

test('only an explicit Meituan pilot flag on the same view authorizes the entry', () => {
  const enabled = { platformCode: 'MEITUAN', peerMonitorEnabled: true }
  const other = { platformCode: 'CTRIP', peerMonitorEnabled: true }
  assert.equal(hasPeerMonitor([other, enabled]), true)
  assert.equal(hasPeerMonitor(undefined), false)
  assert.equal(hasPeerMonitor([]), false)
  assert.equal(hasPeerMonitor([other]), false)
  assert.equal(hasPeerMonitor([{ ...enabled, status: 'UNAVAILABLE' }]), false)
  for (const flag of [false, undefined, null, 'true', 1]) {
    assert.equal(hasPeerMonitor([other, { platformCode: 'MEITUAN', peerMonitorEnabled: flag }]), false)
  }
})

test('overview shortcut and compact row button both open the selected hotel peer tab', () => {
  for (const compact of [false, true]) {
    const hotel = { hotelCode: '010', hotelName: '语舍', hotelId: 'pilot-hotel' }
    const calls = []
    const button = PeerEntryButton({ hotel, compact, onOpen: (...args) => calls.push(args) })
    const html = renderToStaticMarkup(button)
    assert.match(html, /^<button\b/)
    assert.match(html, /aria-label="(?=[^"]*010)(?=[^"]*美团竞对)[^"]+"/)
    assert.equal(html.replace(/<[^>]+>/g, '').trim(), compact ? '美团竞对' : '010 · 美团竞对')
    assert.equal(calls.length, 0)
    button.props.onClick()
    assert.deepEqual(calls, [[hotel, 'meituan-peers']])
  }
})

test('overview mounts a gated shortcut in the header and a compact entry on the eligible hotel row', () => {
  const overview = consolePage.slice(consolePage.indexOf('export function StoreOverviewPage'), consolePage.indexOf('export function StoreDetailPage'))
  const [header, rows] = overview.split('className="store-list"')
  const filter = header.match(/const monitored = (summaries\.filter\([\s\S]*?\))\s*\n\s*const /)?.[1]
  assert.ok(filter, 'missing overview pilot filter')
  const pilot = { tenantId: 'tenant', hotelId: '010' }
  const regular = { tenantId: 'tenant', hotelId: '009' }
  const deleted = { tenantId: 'tenant', hotelId: '011', lifecycleStatus: 'DELETED' }
  const summaries = [pilot, regular, deleted, { ...pilot, tenantId: 'another' }].map(hotel => ({
    hotel, cloudViews: [{ platformCode: 'MEITUAN', peerMonitorEnabled: hotel !== regular }],
  }))
  const visible = hotels => runInNewContext(filter, { hotels, summaries, hasPeerMonitor })
  assert.deepEqual(visible([pilot, regular, deleted]), [summaries[0]])
  assert.deepEqual(visible([regular]), [])
  summaries[0].cloudReadError = true
  assert.deepEqual(visible([pilot]), [])
  assert.match(header, /monitored\.length === 1 && <PeerEntryButton hotel=\{monitored\[0\]\.hotel\} onOpen=\{onOpen\}/)
  assert.match(header, /monitored\.length > 1 && <select[\s\S]*?onOpen\(match\.hotel, 'meituan-peers'\)/)
  assert.match(rows, /monitored\.includes\(summary\) && <PeerEntryButton hotel=\{summary\.hotel\} onOpen=\{onOpen\} compact/)
})

test('store workbench offers the authorized peer tab second and mounts the monitor for it', () => {
  const detail = consolePage.slice(consolePage.indexOf('export function StoreDetailPage'))
  assert.match(detail, /hasPeerMonitor\(data\.cloudViews\)/)
  assert.match(detail, /\['overview', '门店概览'\],\s*\.\.\.\([^?]+\?\s*\[\['meituan-peers', '美团竞对'\][\s\S]*?\['store-forecast', '出租率预测'\]/)
  assert.match(detail, /tab === 'meituan-peers' && <Suspense[^\n]*\s*<MeituanPeerPanel [^>]*hotel=\{hotel\} refresh=\{peerRevision\}/)
  assert.match(source('MeituanPeerPanel'), /<PeerMonitor context=\{hotel\}/)
  assert.match(source('operations/PeerMonitor'), /!history\.peerMonitor\?\.enabled/)
  assert.match(source('MeituanPeerPanel'), /refresh=\{refresh\} standalone/)
})

test('overview bounds concurrent hotels, retries unavailable Meituan once and cancels obsolete work', async () => {
  const fn = consolePage.slice(consolePage.indexOf('async function loadOverviewRows'),consolePage.indexOf('export function StoreOverviewPage'))
  const hotels = Array.from({ length:20 }, (_,i) => ({ hotelId:String(i), collectionEnabled:true }))
  let count = 0, inFlight = 0, peak = 0, retries = 0
  const load = runInNewContext(ts.transpileModule(fn, {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText+';loadOverviewRows', {
    loadHotelSummary:async hotel => {
      count++
      peak = Math.max(peak, ++inFlight)
      await new Promise(resolve => setImmediate(resolve))
      inFlight--
      return {hotel, cloudViews:[{platformCode:'MEITUAN', status:hotel === hotels[9]?'UNAVAILABLE':'OK'}]}
    },
    loadOtaCloudBrowsers:async hotel => {
      assert.equal(hotel,hotels[9])
      retries++
      return [{platformCode:'MEITUAN',status:'OK',peerMonitorEnabled:true}]
    },
  })
  const rows = await load(hotels,new AbortController().signal)
  assert.equal(peak,2)
  assert.equal(retries,1)
  assert.equal(hasPeerMonitor(rows[9].cloudViews),true)
  assert.deepEqual(Array.from(rows,row=>row.hotel),hotels)
  const controller = new AbortController()
  const aborted = load(hotels,controller.signal)
  controller.abort()
  assert.equal((await aborted).length,0)
  assert.equal(count,22)
})
