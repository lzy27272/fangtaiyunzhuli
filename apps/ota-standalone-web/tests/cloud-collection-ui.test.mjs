import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
function load(path, rewrites = []) {
  let source = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  for (const [before, after] of rewrites) source = source.replace(before, after)
  const exports = {}
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
  }).outputText, { exports, Date, Intl, AbortController, require: id => id.startsWith('.') ? {} : require(id) })
  return exports
}
const { verifiedDatasets, rowState, accountUpsertFields } = load('pages/CloudCollectionPage.tsx', [
  ['const verifiedDatasets =', 'export const verifiedDatasets ='],
  ['const rowState =', 'export const rowState ='],
  ['const accountUpsertFields =', 'export const accountUpsertFields ='],
])
const { DataSummary, CloudFrame, cloudSessionActive, cloudInteractionReady, createCloudResponseGuard } = load('pages/OtaCloudBrowserPanel.tsx', [
  ['function DataSummary(', 'export function DataSummary('],
  ['function CloudFrame(', 'export function CloudFrame('],
  ['function createCloudResponseGuard(', 'export function createCloudResponseGuard('],
  ['const cloudSessionActive =', 'export const cloudSessionActive ='],
  ['const cloudInteractionReady =', 'export const cloudInteractionReady ='],
])
const hotel = { hotelCode: '003', hotelName: '测试店', collectionEnabled: true, lifecycleStatus: 'ACTIVE' }
const view = { platformCode: 'MEITUAN', status: 'READY', binding: { propertyName: '测试店' },
  latest: { status: 'PARTIAL', completedAt: '2026-12-10T07:00:00Z', datasets: {
    reviews: { status: 'COMPLETE', observedAt: '2026-12-10T07:00:00Z', reviewMetrics: { monthlyGoodCount: 3, paginationComplete: true } },
    orders: { status: 'PARTIAL', providerDataset: { nonCanceledCount: 20, paginationComplete: false } },
  } } }

test('channel list only credits complete datasets with a verified hotel binding', () => {
  assert.equal(verifiedDatasets(view).join(','), '评价')
  assert.equal(verifiedDatasets({ ...view, binding: null }).length, 0)
  assert.equal(verifiedDatasets({ ...view, latest: { ...view.latest, datasets: {
    reviews: { status: 'COMPLETE', publicationStatus: 'SOURCE_DATE_CONFIRMATION_REQUIRED' },
  } } }).length, 0)
})

const todayClock = Date.parse('2026-12-10T12:00:00Z')
// Same shape as the cloud worker's verified live projection: no status field.
const todayDataset = {
  provider: 'MEITUAN', period: 'TODAY', businessDate: '2026-12-10',
  observedAt: '2026-12-10T11:59:00Z', sourceUpdatedAt: '2026-12-10T11:58:59Z',
  publicationStatus: 'VERIFIED_LIVE', readyForAlerts: false,
  cards: [
    { id: 'EXPOSURE_UV', value: 200, displayValue: '200' },
    { id: 'BROWSE_UV', value: 20, displayValue: '20' },
    { id: 'PAID_ORDER_COUNT', value: 0, displayValue: '0' },
  ],
}
const todayView = dataset => ({ ...view, status: 'SESSION_SAVED',
  latest: { ...view.latest, datasets: { TODAY: dataset } } })

test('verified live Meituan today counts without status credit only business while total stays partial', () => {
  const onlyBusiness = todayView(todayDataset)
  assert.equal(Object.hasOwn(todayDataset, 'status'), false)
  assert.equal(verifiedDatasets(onlyBusiness, todayClock).join(','), '今日经营')
  assert.equal(rowState({ hotel, platformCode: 'MEITUAN', view: onlyBusiness, accountError: false, cloudError: false }, todayClock).text, '部分已核验')
  assert.equal(onlyBusiness.latest.status, 'PARTIAL')
  const zeroCounts = { ...todayDataset, cards: todayDataset.cards.map(card => ({ ...card, value: 0, displayValue: '0' })) }
  assert.equal(verifiedDatasets(todayView(zeroCounts), todayClock).join(','), '今日经营')
})

test('today live credit requires a binding, matching provider and period, and verified publication', () => {
  const current = todayView(todayDataset)
  for (const invalid of [
    { ...current, binding: null },
    { ...current, platformCode: 'CTRIP' },
    todayView({ ...todayDataset, provider: 'CTRIP' }),
    todayView({ ...todayDataset, period: 'YESTERDAY' }),
    todayView({ ...todayDataset, status: 'COMPLETE', publicationStatus: 'SOURCE_DATE_CONFIRMATION_REQUIRED' }),
    todayView({ ...todayDataset, publicationStatus: undefined }),
  ]) assert.equal(verifiedDatasets(invalid, todayClock).length, 0)
})

test('old, missing, inconsistent or future live dates cannot be credited as today', () => {
  for (const invalid of [
    { ...todayDataset, businessDate: '2026-12-09', observedAt: '2026-12-09T11:59:00Z', sourceUpdatedAt: '2026-12-09T11:58:59Z' },
    { ...todayDataset, businessDate: '2026-12-09' },
    { ...todayDataset, businessDate: undefined },
    { ...todayDataset, observedAt: undefined },
    { ...todayDataset, sourceUpdatedAt: undefined },
    { ...todayDataset, sourceUpdatedAt: 'invalid' },
    { ...todayDataset, sourceUpdatedAt: '2026-12-09T11:58:59Z' },
    { ...todayDataset, sourceUpdatedAt: '2026-12-10T12:00:00Z' },
    { ...todayDataset, observedAt: '2026-12-10T12:00:01Z' },
  ]) assert.equal(verifiedDatasets(todayView(invalid), todayClock).length, 0)
  assert.equal(verifiedDatasets(todayView(todayDataset), Date.parse('2026-12-10T16:00:00Z')).length, 0,
    'Shanghai midnight retires the previous business day even before UTC date changes')
  const shanghaiMorning = { ...todayDataset, businessDate: '2026-12-11', observedAt: '2026-12-10T16:00:00Z', sourceUpdatedAt: '2026-12-10T16:00:00Z' }
  assert.equal(verifiedDatasets(todayView(shanghaiMorning), Date.parse('2026-12-10T16:00:01Z')).join(','), '今日经营')
})

test('live cards require all three unique, integral counts and matching displayed values', () => {
  for (const cards of [
    undefined, [], todayDataset.cards.slice(0, 2),
    [todayDataset.cards[0], todayDataset.cards[0], todayDataset.cards[2]],
    todayDataset.cards.map((card, index) => index === 0 ? { ...card, value: -1, displayValue: '-1' } : card),
    todayDataset.cards.map((card, index) => index === 0 ? { ...card, value: 0.5, displayValue: '0.5' } : card),
    todayDataset.cards.map((card, index) => index === 0 ? { ...card, displayValue: '999' } : card),
  ]) assert.equal(verifiedDatasets(todayView({ ...todayDataset, cards }), todayClock).length, 0)
})

test('read failure and disabled hotel remain explicit even with a previous successful dataset', () => {
  const row = { hotel, platformCode: 'MEITUAN', view, accountError: false, cloudError: false }
  assert.equal(rowState(row).text, '部分已核验')
  assert.equal(rowState({ ...row, cloudError: true }).text, '状态读取失败')
  assert.equal(rowState({ ...row, hotel: { ...hotel, collectionEnabled: false } }).text, '采集已停用')
})

test('Fliggy and Douyin login trials never claim business collection is complete', () => {
  for (const platformCode of ['FLIGGY', 'DOUYIN']) {
    const trial = { ...view, platformCode }
    assert.equal(verifiedDatasets(trial).length, 0)
    assert.equal(rowState({ hotel, platformCode, view: trial, accountError: false, cloudError: false }).text, '登录接入测试中')
    const html = renderToStaticMarkup(createElement(DataSummary, { view: trial }))
    assert.match(html, /经营数据采集待适配/u)
    assert.doesNotMatch(html, /本月好评 3 条|非取消订单 20 笔|该来源已核验/u)
  }
})

test('account credential changes require both username and password; blank fields only re-enable', () => {
  assert.equal(accountUpsertFields('account', '', { enabled: true }), null)
  assert.equal(accountUpsertFields('', 'password', { enabled: true }), null)
  assert.equal(accountUpsertFields('', '', { enabled: true }), null)
  assert.equal(accountUpsertFields('', '', undefined), null)
  const pair = accountUpsertFields('  account  ', 'password', { enabled: true })
  assert.equal(pair.username, 'account')
  assert.equal(pair.password, 'password')
  assert.equal(Object.keys(accountUpsertFields('', '', { enabled: false })).length, 0)
})

test('expired, missing and other-owned sessions cannot accept interaction', () => {
  const now = Date.parse('2026-12-10T08:00:00Z')
  const session = { ...view, sessionId: 'test-session', expiresAt: '2026-12-10T08:05:00Z' }
  assert.equal(cloudInteractionReady(session, true, true, now), true)
  assert.equal(cloudInteractionReady(session, true, false, now), false)
  assert.equal(cloudInteractionReady(session, false, true, now), false)
  for (const inactive of [
    { ...session, sessionId: null },
    { ...session, status: 'SESSION_EXPIRED' },
    { ...session, status: 'OWN_SESSION_REQUIRED' },
    { ...session, status: 'UNAVAILABLE' },
    { ...session, controlledByOther: true },
    { ...session, expiresAt: '2026-12-10T07:59:59Z' },
  ]) assert.equal(cloudSessionActive(inactive, now), false)
})

test('a retained CAPTCHA frame is hidden when the interaction session expires', () => {
  const frame = 'data:image/png;base64,AAAA'
  const stale = renderToStaticMarkup(createElement(CloudFrame, { frame, active: false, label: '004 测试店' }))
  assert.match(stale, /交互窗口已失效/u)
  assert.doesNotMatch(stale, /<img|data:image\/png/u)
  const live = renderToStaticMarkup(createElement(CloudFrame, { frame, active: true, label: '004 测试店' }))
  assert.match(live, /<img/u)
})

test('late frame after input cannot overwrite the newer session sequence or frame', async () => {
  const session = { ...view, sessionId: 'session-1', nextSequence: 7 }
  const guard = createCloudResponseGuard(session)
  const frameTicket = guard.beginFrame(session.sessionId)
  let resolveFrame
  const lateFrame = new Promise(resolve => { resolveFrame = resolve })
    .then(result => guard.acceptFrame(frameTicket, result))
  const inputTicket = guard.beginCommand()
  assert.equal(frameTicket.controller.signal.aborted, true)
  assert.equal(guard.acceptCommand(inputTicket, { ...session, nextSequence: 8 }), true)
  resolveFrame({ ...session, frame: 'old-frame', nextSequence: 7 })
  assert.equal(await lateFrame, false)
  assert.equal(guard.nextSequence, 8)
  const staleTicket = guard.beginFrame(session.sessionId)
  assert.equal(guard.acceptFrame(staleTicket, { ...session, frame: 'old-frame', nextSequence: 7 }), false)
  assert.equal(guard.nextSequence, 8)
  const freshTicket = guard.beginFrame(session.sessionId)
  assert.equal(guard.acceptFrame(freshTicket, { ...session, frame: 'new-frame', nextSequence: 8 }), true)
})

test('late expired response from a previous session cannot replace a reopened session', () => {
  const first = { ...view, sessionId: 'session-1', nextSequence: 8 }
  const guard = createCloudResponseGuard(first)
  const oldFrame = guard.beginFrame(first.sessionId)
  const openTicket = guard.beginCommand()
  assert.equal(guard.acceptCommand(openTicket, { ...first, sessionId: 'session-2', nextSequence: 1 }), true)
  assert.equal(guard.acceptFrame(oldFrame, { ...first, status: 'SESSION_EXPIRED', sessionId: null }), false)
  assert.equal(guard.nextSequence, 1)
})

test('new server snapshot invalidates an older frame without losing a later same-session input sequence', () => {
  const first = { ...view, sessionId: 'session-1', nextSequence: 7 }
  const guard = createCloudResponseGuard(first)
  const frameTicket = guard.beginFrame(first.sessionId)
  const inputTicket = guard.beginCommand()
  guard.sync({ ...first, nextSequence: 7 })
  assert.equal(guard.acceptCommand(inputTicket, { ...first, nextSequence: 8 }), false)
  assert.equal(guard.nextSequence, 8)
  assert.equal(guard.acceptFrame(frameTicket, { ...first, nextSequence: 7 }), false)
  guard.sync({ ...first, sessionId: 'session-2', nextSequence: 1 })
  assert.equal(guard.nextSequence, 1)
})

test('fill-login partial response advances sequence only for its current session', () => {
  const session = { ...view, sessionId: 'session-1', nextSequence: 7 }
  const guard = createCloudResponseGuard(session)
  const oldFrame = guard.beginFrame(session.sessionId)
  const fillTicket = guard.beginCommand()
  guard.observe({ ...session, nextSequence: 7 })
  assert.equal(guard.acceptPartial(fillTicket, session.sessionId, 8), true)
  assert.equal(guard.nextSequence, 8)
  assert.equal(guard.acceptFrame(oldFrame, { ...session, nextSequence: 7 }), false)
  assert.equal(guard.acceptCommand(fillTicket, { ...session, nextSequence: 8, frame: 'fresh' }), true)
  const newTicket = guard.beginCommand()
  assert.equal(guard.acceptPartial(newTicket, 'another-session', 99), false)
  assert.equal(guard.nextSequence, 8)
})

test('fill-login request sends only the scoped platform and session action', async () => {
  const source = readFileSync(new URL('../src/api/business.ts', import.meta.url), 'utf8')
  const start = source.indexOf('export function fillOtaCloudLogin(')
  const end = source.indexOf('\nexport ', start + 1)
  assert.ok(start >= 0)
  const helper = source.slice(start, end < 0 ? undefined : end)
  const exports = {}
  let submitted
  runInNewContext(ts.transpileModule(helper, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, {
    exports,
    scopedPath: ({ hotelId }, path) => `/${hotelId}${path}`,
    writeHeaders: () => ({ 'Content-Type': 'application/json' }),
    authenticatedRequest: (path, init) => { submitted = { path, init }; return Promise.resolve({ status: 'SUCCESS', loginFillStatus: 'USERNAME_STAGE_FILLED', nextSequence: 8 }) },
  })
  const response = await exports.fillOtaCloudLogin({ hotelId: 'hotel-003', tenantId: 'tenant' }, 'FLIGGY', 'session-1')
  assert.equal(submitted.path, '/hotel-003/ota-cloud-browser')
  assert.equal(submitted.init.method, 'POST')
  assert.equal(JSON.stringify(JSON.parse(submitted.init.body)), JSON.stringify({ platformCode: 'FLIGGY', action: 'fill-login', sessionId: 'session-1' }))
  assert.equal(response.loginFillStatus, 'USERNAME_STAGE_FILLED')
})
