import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

test('responsive directory keeps every store discoverable and filters its status without changing the business totals', {
  skip: !process.env.OPS_BROWSER_EXECUTABLE,
}, async()=>{
  const app=fileURLToPath(new URL('../',import.meta.url))
  const require=createRequire(import.meta.url)
  const {build}=createRequire(require.resolve('vite/package.json'))('esbuild')
  const {chromium}=createRequire(resolve(app,'../../tools/uat/package.json'))('playwright')
  const bundle=await build({stdin:{contents:[
    "import {createRoot} from 'react-dom/client'",
    "import {StoreDirectory} from './pages/StoreDirectory'",
    "import './styles.css';import './console.css'",
    "const rows=Array.from({length:12},(_,i)=>{",
    " const code=String(i+1).padStart(3,'0')",
    " const state=['NORMAL','FAULT','UNKNOWN','SETUP'][i%4]",
    " return {hotel:{hotelId:code,hotelCode:code,hotelName:i===1?'长名称酒店（城市中心地铁口店）':'样例酒店'},",
    "  system:'罗盘',health:{state,label:['正常','携程需登录','状态待确认','待配置'][i%4],flags:new Set([state]),faults:state==='FAULT'?2:0},",
    "  action:state==='FAULT'?<button className='dir-action' title='处理'>处理</button>:null,detail:<button>打开渠道</button>}",
    "})",
    "const date='2026-12-23',now=date+'T11:00:00+08:00'",
    "const values=new Map(rows.slice(0,11).map(({hotel},i)=>[hotel.hotelId,{businessDate:date,observedAt:now,revenue:i===0?0:28000,available:12,occ:79.22,forecastOcc:91.25}]))",
    "const report={date,now,summary:{revenue:280000,occ:79.22,forecastOcc:91.25,completion:80,basis:'11/12 家'},values}",
    "createRoot(document.getElementById('root')).render(<StoreDirectory report={report} rows={rows} onOpen={h=>window.selected=h.hotelCode}/>)",
  ].join('\n'),resolveDir:resolve(app,'src'),loader:'tsx'},bundle:true,write:false,outdir:'unused',jsx:'automatic',
    define:{'import.meta.env':'{}'},plugins:[{name:'offline',setup(b){
      b.onResolve({filter:/\/business$/},a=>({path:a.path,namespace:'offline'}))
      b.onLoad({filter:/.*/,namespace:'offline'},()=>({contents:'export const authenticatedRequest=()=>{throw Error("No network")}' }))
    }}]})
  const browser=await chromium.launch({executablePath:process.env.OPS_BROWSER_EXECUTABLE,headless:true})
  try{
    const p=await browser.newPage({offline:true})
    p.setDefaultTimeout(2500)
    await p.route('**/*',r=>r.abort())
    await p.setContent('<!doctype html><main class="console-main"><section class="console-page store-overview-page"><div class="store-list" id="root"></div></section></main>')
    await p.addStyleTag({content:bundle.outputFiles.find(x=>x.path.endsWith('.css')).text})
    await p.addScriptTag({content:bundle.outputFiles.find(x=>x.path.endsWith('.js')).text})
    await p.locator('.dir-store').first().waitFor()
    for (const width of [1440,1024,901,820,701,600,390,360,320]){
      await p.setViewportSize({width,height:880})
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width)
      assert.ok(await p.locator('.dir-store span').evaluateAll(nodes=>nodes.length>0 && nodes.every(s=>s.clientHeight<30)))
      if(process.env.OTA_DIRECTORY_SCREENSHOTS && [1440,390,320].includes(width))await p.screenshot({path:resolve(process.env.OTA_DIRECTORY_SCREENSHOTS,'directory-'+width+'.png')})
    }
    assert.equal(await p.locator('.dir-store').count(),10)
    assert.match(await p.locator('.dir-entry').first().innerText(),/¥0/)
    await p.getByText('下一页',{exact:true}).click()
    assert.equal(await p.locator('.dir-store').count(),2)
    assert.doesNotMatch(await p.locator('.dir-entry').last().innerText(),/¥0/)
    await p.getByLabel('搜索门店').fill('010')
    await p.locator('.dir-store').click()
    assert.equal(await p.evaluate(()=>window.selected),'010')
    await p.locator('.dir-state').click()
    await p.getByText('打开渠道').waitFor()
    await p.getByText('运行异常',{exact:true}).first().click()
    assert.equal(await p.locator('.dir-store').count(),3)
    assert.match(await p.locator('.dir-kpis').innerText(),/280,000/)
  }finally{await browser.close()}
})
