import assert from 'node:assert/strict'
import test from 'node:test'
import Module, { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const app = resolve(here, '..')
const require = createRequire(resolve(app, 'package.json'))
const viteRequire = createRequire(require.resolve('vite/package.json'))
const { build } = await import(pathToFileURL(viteRequire.resolve('esbuild')).href)
const compiled = await build({ stdin: { contents: `
  import React from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { BrowseTrialReport } from './pages/BrowseTrialReport'
  export const render = (trial, selectedDate) => renderToStaticMarkup(
    <BrowseTrialReport trial={trial} selectedDate={selectedDate} />)
`, loader: 'tsx', resolveDir: resolve(app, 'src') }, bundle: true, write: false,
format: 'cjs', platform: 'node', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } })
const loaded = new Module(resolve(here, 'compiled-browse-trial-test.cjs'))
loaded.filename = resolve(here, 'compiled-browse-trial-test.cjs')
loaded.paths = Module._nodeModulePaths(app)
loaded._compile(compiled.outputFiles[0].text, loaded.filename)
const { render } = loaded.exports

const trial = {
  startDate: '2026-12-01', endDate: '2026-12-14', businessDays: 14,
  elapsedDays: 2, verifiedDays: 1, completeDays: 0, status: 'RUNNING',
  day: { date: '2026-12-02', actualBrowse: 123, verifiedAt: '2026-12-03T00:30:00+08:00', rows: [
    { hour: 12, issuedAt: '2026-12-02T12:00:00+08:00', baseline: 90, candidate: 85, actualRemaining: 80, baselineError: 10, candidateError: 5 },
    { hour: 15, issuedAt: '2026-12-02T15:00:00+08:00', baseline: 80, candidate: 75, actualRemaining: 70, baselineError: 10, candidateError: 5 },
  ] },
  metrics: { overall: { pairs: 2, baselineMae: 10, candidateMae: 5, baselineBias: 10, candidateBias: -5 },
    byHour: [{ hour: 12, pairs: 1, baselineMae: 10, candidateMae: 5, baselineBias: 10, candidateBias: -5 }] },
}

test('shows trial progress, official closing browse and the selected hour', () => {
  const html = render(trial, '2026-12-02')
  assert.match(html, /浏览预测试跑/)
  assert.match(html, /终值已核验营业日/)
  assert.match(html, /12 个整点均完成对账/)
  assert.match(html, /已核验官方收盘浏览 <strong>123 人<\/strong>/)
  assert.match(html, /15:00 原方案预计剩余浏览<\/dt><dd>80 人/)
  assert.match(html, /15:00 试跑方案预计剩余浏览<\/dt><dd>75 人/)
  assert.match(html, /15:00 实际剩余浏览<\/dt><dd>70 人/)
  assert.match(html, /试跑方案有符号偏差/)
  assert.match(html, /-5 人/)
  assert.match(html, /试跑结果用于后台对账/)
})

test('missing official verification or out-of-range day cannot appear as verified actuals', () => {
  const unverified = render({ ...trial, day: { ...trial.day, verifiedAt: null } }, '2026-12-02')
  assert.match(unverified, /官方收盘浏览待核验 <strong>—<\/strong>/)
  assert.match(unverified, /终值待核验/)
  const outside = render(trial, '2026-11-30')
  assert.match(outside, /所选营业日不在试跑日期内/)
  assert.doesNotMatch(outside, /123 人/)
})

test('an absent trial shows an explicit pending state', () => {
  const html = render(null, '2026-12-02')
  assert.match(html, /尚未收到试跑配置或对账数据/)
  assert.doesNotMatch(html, /已完成 14 日对账/)
})
