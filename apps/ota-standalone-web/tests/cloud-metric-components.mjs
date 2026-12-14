import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

export const metricComponents = {}
for (const name of ['MeituanMetricCards', 'CtripTrafficSummary']) {
  const source = readFileSync(new URL('../src/pages/' + name + '.tsx', import.meta.url), 'utf8')
  const exports = {}
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
  }).outputText, { exports, Date, Intl, require: createRequire(import.meta.url) })
  metricComponents['./' + name] = exports
}
