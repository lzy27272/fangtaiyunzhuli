import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { inspectMeituanBinding, observeMeituanBinding } from '../../../tools/labs/ota-browser/meituan-store-binding.mjs'

const origin = 'https://eb.meituan.com'
const shell = 'https://me.meituan.com/ebooking/merchant/ebIframe'
const workbench = '/ebooking/new-workbench/index.html'
const dataCenter = '/newhb-sub-app/data-center-pc/home/index.html'
const directoryPath = '/api/v1/ebooking/common/pois'
const businessPath = '/api/v1/ebooking/home/businessData'
const modulesPath = '/api/v1/ebooking/workbench/v2/getModuleList'
const property = { poiId: '98765', partnerId: '12345', propertyName: '合成酒店（江边店）' }
const row = { poiId: 98765, poiIdStr: '98765', partnerId: 12345, poiName: property.propertyName }

function fixture({ pagePath = workbench, top = `${shell}?partnerId=12345` } = {}) {
  let response
  const page = { url: () => top, frames: () => [frame], on: (event, handler) => {
    assert.equal(event, 'response')
    response = handler
  } }
  const frame = {
    path: pagePath, origin, documentTime: 1,
    names: ['合成酒店(江边店)'],
    timing: [`${modulesPath}?poiId=98765`],
    frameVisible: true,
    parentFrame: () => ({ url: () => top, parentFrame: () => null }),
    frameElement: async () => ({ isVisible: async () => frame.frameVisible, dispose: async () => {} }),
    url: () => frame.origin + frame.path,
    evaluate: async (fn, input) => runInNewContext(`(${fn})(input)`, {
      input, URL, location: new URL(frame.url()),
      document: { querySelectorAll: () => frame.names.map(textContent => ({ textContent, getClientRects: () => [1] })) },
      getComputedStyle: () => ({ visibility: 'visible' }),
      performance: { timeOrigin: frame.documentTime, getEntriesByType: () => frame.timing.map(path => ({
        responseStatus: 200, initiatorType: 'xmlhttprequest', name: frame.origin + path,
      })) },
    }),
  }
  observeMeituanBinding(page)
  const sendDirectory = async ({
    path = directoryPath, rows = [row], status = 200, code = 0, method = 'GET', host = origin,
  } = {}) => response({
    url: () => host + path, status: () => status, headers: () => ({}),
    request: () => ({ method: () => method, frame: () => frame }),
    body: async () => Buffer.from(JSON.stringify({ status: code, data: { poiList: rows } })),
  })
  return { page, frame, sendDirectory }
}

test('first bindings require both official directory evidence and a successful scoped selected-store read', async () => {
  const { page, frame, sendDirectory } = fixture()
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'LOGIN_REQUIRED' })
  await sendDirectory({ host: 'https://eb.meituan.com.invalid' })
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'LOGIN_REQUIRED' })
  await sendDirectory({ status: 403 })
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'LOGIN_REQUIRED' })
  await sendDirectory({ code: -1 })
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'LOGIN_REQUIRED' })
  await sendDirectory()
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'READY', ...property })
  frame.frameVisible = false
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'LOGIN_REQUIRED' })
  frame.frameVisible = true
  frame.timing = []
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'LOGIN_REQUIRED' })
})

test('ambiguous properties, mismatched selected scope and duplicate query values fail closed', async () => {
  const { page, frame, sendDirectory } = fixture()
  await sendDirectory()
  frame.timing = [`${modulesPath}?poiId=98765&poiId=98765`]
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'STORE_MISMATCH' })
  frame.timing = [`${modulesPath}?poiId=1234`]
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'STORE_MISMATCH' })
  frame.timing = [`${modulesPath}?poiId=98765`]
  await sendDirectory({ rows: [{ ...row, poiId: 1234, poiIdStr: '1234' }] })
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'STORE_MISMATCH' })
})

test('stale document evidence is unavailable after navigation and authenticated data center can re-verify', async () => {
  const { page, frame, sendDirectory } = fixture({ top: shell })
  await sendDirectory()
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'READY', ...property })
  frame.path = dataCenter
  frame.documentTime++
  frame.timing = [`${businessPath}?poiId=98765&partnerId=12345`]
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'LOGIN_REQUIRED' })
  await sendDirectory({ path: `${directoryPath}New?partnerId=12345` })
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'READY', ...property })
  frame.timing.push(`${businessPath}?poiId=98765&partnerId=99999`)
  assert.deepEqual(await inspectMeituanBinding(page), { state: 'STORE_MISMATCH' })
})
