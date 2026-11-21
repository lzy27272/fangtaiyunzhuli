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
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '48bc55e5-c57c-4b4c-bda0-2d4f8bb81be8',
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
      useRef: () => ({ current: 0 }),
    } : id === '../api/business' ? { loadZhuzheShadowStatus: async () => status }
      : id === '../ui/businessDisplay' ? { businessErrorMessage: () => 'error' }
        : require(id),
  })
  const html = renderToStaticMarkup(exports.ZhuzheShadowStatusPanel({
    context: { tenantId: status.tenantId, hotelId: status.hotelId },
  }))
  assert.match(html, /样本已过期/u)
  assert.match(html, /可售 14 间/u)
  assert.match(html, /入住日期字段/u)
  assert.match(html, /暂不用于好评率或 KPI/u)
  assert.match(html, /夜审固化状态仍待核验/u)
  assert.match(html, /云端隔离浏览器重新登录/u)
  assert.doesNotMatch(html, /LOGIN_REQUIRED|SHADOW_REPORT_CANDIDATE/u)
})

test('failed 016 manual collection shows its failure code without a previous sample', () => {
  const exports = {}
  let index = 0
  runInNewContext(output, {
    exports, Date, window: {},
    require: id => id === 'react' ? {
      ...React,
      useState: () => [[{
        state: 'NOT_RUN',
        request: {
          id: 'request-016', state: 'FAILED',
          requestedAt: '2026-11-21T06:00:00.000Z',
          errorCode: 'LOGIN_REQUIRED',
        },
      }, false, ''][index++], () => {}],
      useCallback: fn => fn,
      useEffect: () => {},
      useRef: () => ({ current: 0 }),
    } : id === '../api/business' ? { loadZhuzheShadowStatus: async () => ({}) }
      : id === '../ui/businessDisplay' ? { businessErrorMessage: () => 'error' }
        : require(id),
  })
  const html = renderToStaticMarkup(exports.ZhuzheShadowStatusPanel({
    context: { tenantId: status.tenantId, hotelId: status.hotelId },
  }))
  assert.match(html, /本次失败/u)
  assert.match(html, /LOGIN_REQUIRED/u)
  assert.match(html, /云端隔离浏览器重新登录/u)
  assert.match(html, /暂无可展示的试点采集结果/u)
})

function renderPanel(view, { overview = true, error = '' } = {}) {
  let index = 0
  const exports = {}
  runInNewContext(output, {
    exports, Date, window: {},
    require: id => id === 'react' ? {
      ...React,
      useState: () => [[view, false, error][index++], () => {}],
      useRef: () => ({ current: 0 }),
      useCallback: fn => fn,
      useEffect: () => {},
    } : id === '../api/business' ? { loadZhuzheShadowStatus: async () => view }
      : id === '../ui/businessDisplay' ? { businessErrorMessage: () => 'error' }
        : require(id),
  })
  return renderToStaticMarkup(exports.ZhuzheShadowStatusPanel({
    context: { tenantId: status.tenantId, hotelId: status.hotelId },
    overview,
  }))
}

test('an older capture only shows the historical report and labels missing live metrics', () => {
  const html = renderPanel({
    ...status,
    roomstate: { ...status.roomstate, sellableRooms: 0 },
    businessDaily: { ...status.businessDaily, occupancyRateUnit: 'UNVERIFIED' },
  })
  assert.match(html, /当前营业日实时经营.*暂无实时经营数据/u)
  assert.match(html, /房态快照.*2026-11-21.*上次记录，已过期.*剩余可售房<\/span><strong>0 间/u)
  assert.match(html, /历史经营日报.*营业日 2026-11-20.*待核对夜审.*房费收入<\/span><strong>2800.00 元/u)
  assert.match(html, /房晚<\/span><strong>18 间夜/u)
  assert.match(html, /出租率（OCC）<\/span><strong>单位待核验/u)
  assert.doesNotMatch(html, /预计房费|预计间夜|43\.9%/u)
})

test('current live figures show their own business date before the historical report', () => {
  const liveKpi = {
    state: 'SHADOW_LIVE_KPI', stale: false, businessDate: '2026-11-21',
    observedAt: '2026-11-21T09:34:00.000Z',
    metrics: {
      estimatedRoomRevenue: '2881.76', estimatedRoomNights: '28',
      occupancyRate: '68.29', avgDailyRate: '102.92', revpar: '70.29',
    },
  }
  const html = renderPanel({ ...status, liveKpi })
  const liveSection = html.match(/<section class="zhuzhe-live-metrics".*?<\/section>/u)?.[0]
  assert.ok(liveSection)
  assert.match(liveSection, /当前营业日实时经营.*营业日 2026-11-21.*采集于 2026\/11\/21 17:34:00/u)
  for (const value of ['2881.76 元', '28 间夜', '68.29%', '102.92 元', '70.29 元']) {
    assert.ok(liveSection.includes(`<strong>${value}</strong>`), value)
  }
  assert.doesNotMatch(liveSection, /2026-11-20|2800\.00 元/u)
  assert.match(html.slice(html.indexOf(liveSection) + liveSection.length), /历史经营日报.*营业日 2026-11-20/u)

  const retry = renderPanel({
    ...status,
    liveKpi: { ...liveKpi, stale: true, metrics: { ...liveKpi.metrics, estimatedRoomRevenue: '0' } },
    failures: { liveKpi: { at: '2026-11-21T10:34:00.000Z', code: 'ZH_HOME_TIMEOUT' } },
  })
  assert.match(retry, /实时经营（上次记录）.*上次记录，已过期.*最近一次实时采集未完成.*平台暂时没有及时返回/u)
  assert.match(retry, /预计房费<\/span><strong>0 元/u)
})

test('the report configuration shows only fresh store-scoped results as verified', () => {
  const liveKpi = {
    state: 'SHADOW_LIVE_KPI', stale: false, businessDate: '2026-11-21',
    observedAt: '2026-11-21T09:34:00.000Z',
    metrics: {
      estimatedRoomRevenue: '2500.00', estimatedRoomNights: '20',
      occupancyRate: '50', avgDailyRate: '125.00', revpar: '62.50',
    },
  }
  const config = { overview: false }
  const html = renderPanel({ ...status, liveKpi }, config)
  assert.match(html, /报表真实校验.*实时经营已校验.*营业日 2026-11-21.*2500\.00 元/u)
  assert.match(html, /62\.50 元/u)
  const cases = [
    [{ ...status, liveKpi: { ...liveKpi, stale: true } }, config, /实时记录已过期/u],
    [{ ...status, liveKpi, failures: { liveKpi: {
      at: '2026-11-21T10:34:00.000Z', code: 'LOGIN_REQUIRED',
    } } }, config, /最近实时采集失败/u],
    [{ ...status, liveKpi }, { ...config, error: '无法读取采集结果' }, /读取校验结果失败/u],
    [{ state: 'NOT_RUN' }, config, /暂无实时校验结果/u],
    [{ ...status, liveKpi, hotelId: 'wrong-hotel' }, config, /正在读取校验结果/u],
  ]
  for (const [view, options, expected] of cases) {
    const result = renderPanel(view, options)
    assert.match(result, expected)
    assert.doesNotMatch(result, /实时经营已校验/u)
  }
})

test('a delayed 016 response cannot overwrite status after switching hotels', async () => {
  const effects = []
  const pending = new Map()
  const written = []
  const ref = { current: 0 }
  let hookIndex = 0
  const exports = {}
  runInNewContext(output, {
    exports, Date,
    window: { setInterval: () => 1, clearInterval: () => {} },
    require: id => id === 'react' ? {
      ...React,
      useState: initial => {
        const index = hookIndex++
        return [initial, value => { if (index === 0) written.push(value) }]
      },
      useRef: () => ref,
      useCallback: fn => fn,
      useEffect: fn => effects.push(fn),
    } : id === '../api/business' ? {
      loadZhuzheShadowStatus: context => new Promise(resolve => {
        pending.set(context.hotelId, resolve)
      }),
    } : id === '../ui/businessDisplay' ? { businessErrorMessage: () => 'error' }
      : require(id),
  })
  const first = { tenantId: status.tenantId, hotelId: status.hotelId }
  const second = { tenantId: status.tenantId, hotelId: 'another-hotel' }
  renderToStaticMarkup(exports.ZhuzheShadowStatusPanel({ context: first }))
  const cleanup = effects.pop()()
  cleanup()
  hookIndex = 0
  renderToStaticMarkup(exports.ZhuzheShadowStatusPanel({ context: second }))
  effects.pop()()
  pending.get(first.hotelId)({ state: 'SHADOW_ONLY', ...first })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(written.filter(Boolean).length, 0)
  pending.get(second.hotelId)({ state: 'SHADOW_ONLY', ...second })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(written.filter(Boolean).length, 1)
  assert.equal(written.filter(Boolean)[0].hotelId, second.hotelId)
})

test('night audit confirmation is labelled as revisable and remains outside formal facts', () => {
  let index = 0
  const view = {
    ...status,
    businessDaily: { ...status.businessDaily, finality: 'NIGHT_AUDIT_CONFIRMED' },
    nightAudit: { stale: false, businessDate: '2026-11-20',
      observedAt: '2026-11-21T07:00:00.000Z', stateCounts: { completed: 1 } },
  }
  const exports = {}
  runInNewContext(output, {
    exports, Date, window: {},
    require: id => id === 'react' ? {
      ...React,
      useState: () => [[view, false, ''][index++], () => {}],
      useRef: () => ({ current: 0 }),
      useCallback: fn => fn,
      useEffect: () => {},
    } : id === '../api/business' ? { loadZhuzheShadowStatus: async () => view }
      : id === '../ui/businessDisplay' ? { businessErrorMessage: () => 'error' }
        : require(id),
  })
  const html = renderToStaticMarkup(exports.ZhuzheShadowStatusPanel({
    context: { tenantId: status.tenantId, hotelId: status.hotelId },
  }))
  assert.match(html, /夜审已核对报表值/u)
  assert.match(html, /后续调账可能修订/u)
  assert.match(html, /仍未进入正式经营事实/u)
})

test('login challenge, wrong credentials and backoff show distinct repair steps', () => {
  let index = 0
  const view = {
    ...status,
    failures: {
      roomstate: { at: '2026-11-21T08:00:00.000Z', code: 'ZHUZHE_CAPTCHA_REQUIRED' },
      orders: { at: '2026-11-21T08:00:00.000Z', code: 'ZHUZHE_CREDENTIALS_REJECTED' },
      businessDaily: { at: '2026-11-21T08:00:00.000Z', code: 'ZHUZHE_BACKOFF_ACTIVE' },
      nightAudit: { at: '2026-11-21T08:00:00.000Z', code: 'ZHUZHE_LOGIN_RETRY_BLOCKED' },
    },
  }
  const exports = {}
  runInNewContext(output, {
    exports, Date, window: {},
    require: id => id === 'react' ? {
      ...React,
      useState: () => [[view, false, ''][index++], () => {}],
      useRef: () => ({ current: 0 }),
      useCallback: fn => fn,
      useEffect: () => {},
    } : id === '../api/business' ? { loadZhuzheShadowStatus: async () => view }
      : id === '../ui/businessDisplay' ? { businessErrorMessage: () => 'error' }
        : require(id),
  })
  const html = renderToStaticMarkup(exports.ZhuzheShadowStatusPanel({
    context: { tenantId: status.tenantId, hotelId: status.hotelId },
  }))
  assert.match(html, /需要人工验证码/u)
  assert.match(html, /更新账号密码/u)
  assert.match(html, /退避时间后重试/u)
  assert.match(html, /可能是验证码、密码错误或短期退避/u)
})
