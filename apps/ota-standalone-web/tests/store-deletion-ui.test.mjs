import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
function load(file, imports = {}, globals = {}) {
  const source = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8').replaceAll('import.meta.env', '{}')
  const code = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } }).outputText
  const exports = {}
  runInNewContext(code, { exports, Error, URL, ...globals, require: name => imports[name] ?? require(name) })
  return exports
}
const display = load('ui/businessDisplay.ts')
const hotel = { tenantId: 'synthetic-tenant', hotelId: 'synthetic-991', hotelCode: '991', hotelName: 'Synthetic hotel', rowVersion: 7 }
const flush = async () => await new Promise(resolve => setImmediate(resolve))
function find(element, predicate) {
  if (!React.isValidElement(element)) return null
  if (predicate(element)) return element
  for (const child of React.Children.toArray(element.props.children)) {
    const match = find(child, predicate)
    if (match) return match
  }
  return null
}
function view({ canDelete = true, remove = async context => ({ hotelId: context.hotelId }), target = hotel } = {}) {
  const state = [], cleanup = [], calls = [], deleted = []
  let index = 0, effectMounted = false
  const { StoreDeletionButton } = load('pages/StoreDeletionButton.tsx', {
    react: { ...React, useRef(initial) { const position = index++; return state[position] ??= { current: initial } },
      useState(initial) { const position = index++; if (!(position in state)) state[position] = initial
        return [state[position], value => { state[position] = typeof value === 'function' ? value(state[position]) : value }] },
      useEffect(effect) { if (!effectMounted) { cleanup.push(effect()); effectMounted = true } } },
    '../api/business': { loadPmsSystem: async () => target,
      deleteHotel: async (context, input) => { calls.push({ context, input }); return remove(context, input) } },
    '../ui/businessDisplay': display,
  })
  const render = () => { index = 0; return StoreDeletionButton({ hotel: target, canDelete, onDeleted: row => deleted.push(row) }) }
  const control = (type, predicate = () => true) => {
    const result = find(render(), element => element.type === type && predicate(element.props))
    assert.ok(result, 'missing ' + type); return result
  }
  async function open() {
    control('dialog').props.ref.current = { showModal() {}, close() {} }
    control('button', props => props.children === '删除门店').props.onClick()
    await flush()
  }
  function confirm(code = target.hotelCode) {
    control('input', props => props.type !== 'checkbox').props.onChange({ target: { value: code } })
    control('input', props => props.type === 'checkbox').props.onChange({ target: { checked: true } })
  }
  const submit = () => control('form').props.onSubmit({ preventDefault() {} })
  return { render, control, open, confirm, submit, calls, deleted, unmount: () => cleanup.forEach(fn => fn?.()) }
}

test('only an administrator with both exact code and explicit confirmation can submit deletion', async () => {
  const reader = view({ canDelete: false })
  assert.equal(reader.render(), null)
  assert.equal(reader.calls.length, 0)
  const ui = view()
  await ui.open()
  assert.match(renderToStaticMarkup(ui.render()), /历史经营数据及删除操作记录保留/u)
  assert.equal(ui.control('button', props => props.type === 'submit').props.disabled, true)
  ui.confirm('992'); ui.submit(); await flush()
  assert.equal(ui.calls.length, 0)
  ui.confirm()
  assert.equal(ui.control('button', props => props.type === 'submit').props.disabled, false)
  ui.submit(); await flush()
  assert.equal(ui.calls.length, 1)
  assert.equal(ui.calls[0].context.hotelId, hotel.hotelId)
  assert.equal(ui.calls[0].input.expectedRowVersion, hotel.rowVersion)
  assert.equal(ui.calls[0].input.confirmHotelCode, hotel.hotelCode)
  assert.equal(ui.deleted[0].hotelId, hotel.hotelId)
  const legacy = view({ target: { ...hotel, hotelCode: 'LEGACY_009' } })
  await legacy.open(); legacy.confirm(); legacy.submit(); await flush()
  assert.equal(legacy.calls[0].input.confirmHotelCode, 'LEGACY_009')
})

test('pending deletion is singleflight, and unmounted responses cannot remove a later store', async () => {
  const deferred = Promise.withResolvers()
  const ui = view({ remove: () => deferred.promise })
  await ui.open(); ui.confirm(); ui.submit(); ui.submit()
  assert.equal(ui.calls.length, 1)
  let cancelled = false
  ui.control('dialog').props.onCancel({ preventDefault() { cancelled = true } })
  assert.equal(cancelled, true)
  ui.unmount()
  deferred.resolve({ hotelId: hotel.hotelId }); await flush()
  assert.equal(ui.deleted.length, 0)
})

test('a conflict or a mismatched receipt leaves the store intact and requires a fresh confirmation', async () => {
  for (const remove of [async () => { throw new Error('HOTEL_DELETE_VERSION_CONFLICT') }, async () => ({ hotelId: 'another-hotel' })]) {
    const ui = view({ remove })
    await ui.open(); ui.confirm(); ui.submit(); await flush()
    assert.equal(ui.deleted.length, 0)
    assert.equal(ui.calls.length, 1)
    assert.equal(ui.control('button', props => props.type === 'submit').props.disabled, true)
    assert.ok(ui.control('p', props => props.role === 'alert'))
    ui.submit(); await flush(); assert.equal(ui.calls.length, 1)
    ui.control('button', props => props.children === '刷新门店状态').props.onClick(); await flush()
    assert.equal(ui.control('input', props => props.type !== 'checkbox').props.value, '')
    assert.equal(ui.control('input', props => props.type === 'checkbox').props.checked, false)
  }
})
