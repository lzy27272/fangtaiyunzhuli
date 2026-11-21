import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = readFileSync(new URL('../src/pages/ZhuzheShadowStatusPanel.tsx', import.meta.url), 'utf8')
const output = ts.transpileModule(source, {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
}).outputText

const status = {
  state: 'SHADOW_ONLY',
  roomstate: { stale: true, reportDate: '2026-11-21', observedAt: '2026-11-21T06:00:00.000Z',
    roomTypeCount: 7, physicalRooms: 41, sellableRooms: 14, occupiedRooms: 27 },
  orders: { stale: false, observedAt: '2026-11-21T06:00:00.000Z',
    yesterday: { date: '2026-11-20', bookedOrderCount: 8,
      checkinDateStatusQualifiedOrderCount: 5 },
    monthToYesterday: { startDate: '2026-11-01', endDate: '2026-11-20',
      bookedOrderCount: 80, checkinDateStatusQualifiedOrderCount: 57 } },
  businessDaily: { stale: false, observedAt: '2026-11-21T06:00:00.000Z',
    businessDate: '2026-11-20', occupancyRateUnit: 'PERCENT',
    metrics: { roomNights: '18', occupancyRate: '43.9', totalRevenue: '4000.00',
      roomRevenue: '2800.00', avgDailyRate: '155.56', revpar: '68.29' } },
  failures: { roomstate: { at: '2026-11-21T08:00:00.000Z', code: 'LOGIN_REQUIRED' } },
}

test('the 016 card labels stale and unverified values and gives a login repair step', () => {
  let index = 0
  const states = [status, false, '']
  const exports = {}
  runInNewContext(output, {
    exports, Date, window: {},
    require: id => id === 'react' ? {
      ...React,
      useState: () => [states[index++], () => {}],
      useCallback: fn => fn,
      useEffect: () => {},
    } : id === '../api/business' ? { loadZhuzheShadowStatus: async () => status }
      : id === '../ui/businessDisplay' ? { businessErrorMessage: () => 'error' }
        : require(id),
  })
  const html = renderToStaticMarkup(exports.ZhuzheShadowStatusPanel({
    context: { tenantId: 'tenant', hotelId: 'hotel' },
  }))
  assert.match(html, /样本已过期/u)
  assert.match(html, /可售 14 间/u)
  assert.match(html, /入住日期字段/u)
  assert.match(html, /暂不用于好评率或 KPI/u)
  assert.match(html, /夜审固化状态仍待核验/u)
  assert.match(html, /官方住哲页面重新登录/u)
  assert.doesNotMatch(html, /LOGIN_REQUIRED|SHADOW_REPORT_CANDIDATE/u)
})
