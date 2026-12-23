import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const compiled = file => ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022 },
}).outputText
const ctrip = {}
runInNewContext(compiled('../src/domain/ctripCloud.ts'), { exports: ctrip, Date })
const cloud = {}
runInNewContext(compiled('../src/domain/cloudOperatingData.ts'), {
  exports: cloud, Date, Object, require: id => id === './ctripCloud' ? ctrip : {},
})
const component = {}
runInNewContext(compiled('../src/pages/CloudOperatingDataPanel.tsx'), {
  exports: component, Date, Intl,
  require: id => id === '../domain/cloudOperatingData' ? cloud
    : id === '../domain/ctripCloud' ? ctrip
      : id === '../components/ConsoleUi' ? {
        PlatformIcon: ({ name }) => createElement('span', null, name),
        Status: ({ children }) => createElement('span', null, children),
      }
        : id === './OtaCloudBrowserPanel' ? {
          DataSummary: ({ view }) => createElement('p', null, `datasets:${Object.keys(view.latest?.datasets ?? {}).join(',')}`),
        } : require(id),
})
const hotel = { hotelCode: '001', tenantId: 'example-tenant', hotelId: 'example-hotel' }
const view = () => ({ platformCode: 'MEITUAN', status: 'SESSION_SAVED', binding: { propertyName: 'Example Hotel' },
  latest: { status: 'PARTIAL', completedAt: '2026-12-10T04:00:00Z', datasets: {
    TODAY: { observedAt: '2026-12-09T04:00:00Z', businessDate: '2026-12-09' },
    YESTERDAY: { provider: 'MEITUAN', period: 'YESTERDAY', observedAt: '2026-12-10T04:00:00Z',
      publicationStatus: 'SOURCE_DATE_CONFIRMATION_REQUIRED', cards: [{ id: 'BROWSE_UV', displayValue: '12' }] },
  } },
})
const render = (views, options = {}) => renderToStaticMarkup(createElement(component.CloudOperatingDataPanel, {
  hotel: options.hotel ?? hotel, views, readError: options.readError ?? false, onOpenCollection: () => {},
  nowMs: Date.parse('2026-12-10T06:00:00Z'),
}))

test('all nonpilot stores show bound cloud channel while previous-day TODAY data is withheld', () => {
  const html = render([view()])
  assert.match(html, /云端登录采集数据/u)
  assert.match(html, /Example Hotel/u)
  assert.match(html, /datasets:YESTERDAY/u)
  assert.doesNotMatch(html, /datasets:TODAY/u)
  assert.match(html, /不计入 PMS 总指标、KPI 和播报/u)
})

test('unverified and login-only channels cannot display business datasets', () => {
  const unbound = { ...view(), binding: null }
  const fliggy = { ...view(), platformCode: 'FLIGGY' }
  const html = render([unbound, fliggy])
  assert.match(html, /尚未完成官方门店核对/u)
  assert.match(html, /订单、评价、房态和流量尚未完成采集验收/u)
  assert.doesNotMatch(html, /datasets:/u)
})

test('Fliggy trial traffic appears in the operating panel only for a bound enabled store', () => {
  const pilot = { ...view(), platformCode: 'FLIGGY', fliggyTrafficEnabled: true, latest: { status: 'PARTIAL', datasets: { FLIGGY_TRAFFIC: {} } } }
  assert.match(render([pilot], { hotel: { ...hotel, hotelCode: '009' } }), /datasets:FLIGGY_TRAFFIC/u)
  assert.doesNotMatch(render([{ ...pilot, binding: null }]), /datasets:/u)
  assert.doesNotMatch(render([{ ...pilot, fliggyTrafficEnabled: false }]), /datasets:/u)
})

test('only a bound Douyin store can display its home summary in the operating panel', () => {
  const douyin = { ...view(), platformCode: 'DOUYIN', latest: { status: 'PARTIAL', datasets: { DOUYIN_HOME: {} } } }
  assert.match(render([douyin]), /datasets:DOUYIN_HOME/u)
  assert.doesNotMatch(render([{ ...douyin, binding: null }]), /datasets:/u)
})

test('002 Ctrip and 009 Meituan retain their existing dedicated panels without duplicate cloud cards', () => {
  const ctripHotel = { hotelCode: '002', tenantId: '10000000-0000-4000-8000-000000000001',
    hotelId: '20000000-0000-4000-8000-000000000002' }
  assert.equal(render([{ ...view(), platformCode: 'CTRIP' }], { hotel: ctripHotel }), '')
  assert.equal(render([view()], { hotel: { ...hotel, hotelCode: '009' } }), '')
})

test('unknown cloud read state is visible and retained data is labelled possibly stale', () => {
  const html = render([view()], { readError: true })
  assert.match(html, /云端状态本次读取失败/u)
  assert.match(html, /状态读取失败/u)
})
