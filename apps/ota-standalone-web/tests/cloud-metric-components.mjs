import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

export const metricComponents = {}
// These summary tests transpile the panel outside the app bundler.
const cloud = {}
runInNewContext(ts.transpileModule(readFileSync(new URL('../src/domain/cloudOperatingData.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: cloud, Date, require: id => id === './ctripCloud' ? {} : createRequire(import.meta.url)(id) })
metricComponents['../domain/cloudOperatingData'] = cloud
for (const name of ['MeituanMetricCards', 'CtripTrafficSummary']) {
  const source = readFileSync(new URL('../src/pages/' + name + '.tsx', import.meta.url), 'utf8')
  const exports = {}
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
  }).outputText, { exports, Date, Intl, require: createRequire(import.meta.url) })
  metricComponents['./' + name] = exports
}
