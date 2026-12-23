import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'

const require = createRequire(import.meta.url)
const source = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')
function component(name, imports = {}) {
  const { outputText } = ts.transpileModule(source(name), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
  })
  const exports = {}
  runInNewContext(outputText, {
    exports,
    require: (id) => imports[id] ?? require(id),
  })
  return exports
}
const ui = component('components/ConsoleUi.tsx')
const { CollectionNavigation } = component('components/CollectionNavigation.tsx', {
  './ConsoleUi': ui,
})

test('collection is a direct authenticated entry with two tabs and keeps the collector tool', () => {
  const opened=[]
  const props={active:true,onOpen:tab=>opened.push(tab)}
  const button=CollectionNavigation(props)
  button.props.onClick()
  assert.deepEqual(opened,['overview'])
  assert.match(renderToStaticMarkup(createElement(CollectionNavigation,props)),/class="active".*采集管理/u)
  const content=source('pages/CloudCollectionPage.tsx')
  const tabs=content.slice(content.indexOf('const TABS:'),content.indexOf('type HotelSnapshot'))
  assert.deepEqual([...tabs.matchAll(/label: '([^']+)'/g)].map(m=>m[1]),['采集总览','采集记录'])
  assert.doesNotMatch(content,/competition|竞争圈分析/i)
  assert.ok(content.includes('https://www.sfgzt.cn/ota-collector/'))
  assert.match(content,/canConfigure && tab === 'settings'/)
  assert.match(content,/onTabChange\('config'\)/)
})

test('four primary destinations, settings permissions and deep link compatibility',()=>{
  const app=source('App.tsx')
  const nav=app.slice(app.indexOf('aria-label="全局导航"'),app.indexOf('</nav>'))
  assert.match(nav,/门店总览[\s\S]*经营分析[\s\S]*<CollectionNavigation active=[\s\S]*待办中心/)
  assert.doesNotMatch(nav,/platformAdmin|人员与权限|竞争圈分析/)
  assert.match(app,/platformAdmin&&<button[^>]*settings-trigger/)
  assert.match(app,/page === 'people' && platformAdmin/)
  assert.match(app,/section:'peers',channel:'daily',code:competitionTarget.code/)
  assert.match(app,/section:'peers',channel:'meituan',code:peerCode/)
  assert.match(app,/case 'overview': return openAnalysis/)
  assert.match(app,/page === 'collection'[\s\S]*<CloudCollectionPage hotels=\{hotels\}/u)
  const analysis=source('pages/AnalysisWorkspace.tsx')
  assert.match(analysis,/经营概览[\s\S]*OTA 渠道[\s\S]*竞争圈分析[\s\S]*预测与复盘[\s\S]*房型房态[\s\S]*订单与收益/)
  assert.match(analysis,/badTarget\?[\s\S]*peer\?<CompetitionHub/)
  assert.match(analysis,/named.length===1/)
  assert.doesNotMatch(source('components/CollectionNavigation.tsx'),/fetch\(|window\.open|localStorage|sessionStorage|token|password/u)
})
