import assert from 'node:assert/strict'
import test from 'node:test'
import Module, {createRequire} from 'node:module'
import {dirname,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const app=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const require=createRequire(import.meta.url)
const {build}=createRequire(require.resolve('vite/package.json'))('esbuild')
const hotels=['010','002'].map(hotelCode=>({
  tenantId:'org',hotelId:'id-'+hotelCode,hotelCode,hotelName:'门店'+hotelCode,collectionEnabled:true,
}))
const date='2026-12-22'
const fixture=(day,missing=false)=>[10,12,14,16,18,...(missing?[19]:[])].map((hour,round)=>{
  const issue=hour===19?'本轮同行榜未通过核验':undefined
  return {day,series:hour%2?'joint':'regular',hour,issue,capturedAt:day+'T'+hour+':30:00+08:00',
    rows:Array.from({length:issue?1:21},(_,i)=>{
      const metric=n=>({value:n*round,delta:round?n:null,growth:round>1?100/(round-1):null})
      return {poiId:String(501+i),own:!i,name:i?'同行'+i:'本店',exposure:metric(100+i),
        browse:metric(13+i),paid:metric(i%5),ranks:[1,2,3,4],totals:[21,21,21,20]}
    })}
})
const report=businessDate=>({businessDate,hotelId:'1',status:'SUCCESS',rows:[1,2,3].map(i=>({
  hotelId:i,hotelName:'同业'+i,amount:12000/i,quantity:18,bookOrderNum:22,totalDetailNum:270,
  amountRank:i,totalDetailNumRank:i,qunarDetailVisitors:0,qunarDetailVisitorsRank:1,
}))})

async function bundle(source,server=false) {
  return build({stdin:{contents:source,resolveDir:resolve(app,'src'),loader:'tsx'},
    bundle:true,write:false,outdir:'unused',jsx:'automatic',platform:server?'node':'browser',packages:server?'external':'bundle',
    plugins:[{name:'offline',setup(b){
      b.onResolve({filter:/\/business$/},a=>({path:a.path,namespace:'mock'}))
      b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:[
        'export const authenticatedRequest=path=>window.request(path)',
        'export const scopedPath=(hotel,suffix)=>"/"+hotel.tenantId+"/"+hotel.hotelId+suffix',
      ].join('\n')}))
    }}]})
}

test('competition hub scopes the selected store and distinguishes missing boards from zero orders',async()=>{
  const built=await bundle([
    "import {renderToStaticMarkup as html} from 'react-dom/server'",
    "import Hub from './pages/CompetitionHub'",
    "import {PeerScreen} from './pages/operations/PeerMonitor'",
    "export const render=props=>html(<Hub {...props}/>)",
    "export const peers=props=>html(<PeerScreen {...props} standalone/>)",
  ].join('\n'),true)
  const loaded=new Module('competition-hub')
  loaded.paths=Module._nodeModulePaths(app)
  loaded._compile(built.outputFiles.find(f=>f.path.endsWith('.js')).text,resolve(app,'test-competition-hub.cjs'))
  const {render,peers}=loaded.exports
  const sameCode={...hotels[0],tenantId:'elsewhere'}
  for(const args of [{hotels,initialHotelCode:'004'},{hotels,hotel:sameCode},{hotels:[...hotels,sameCode],initialHotelCode:'010'},
    {hotels:[{...hotels[0],lifecycleStatus:'DELETED'},hotels[1]],initialHotelCode:'010'}]){
    assert.match(render(args),/门店未获授权或编号不唯一/)
    assert.doesNotMatch(render(args),/正在读取/)
  }
  assert.match(render({hotels,initialChannel:'daily'}),/正在读取竞争圈日报/)
  assert.match(render({hotels,hotel:hotels[0]}),/正在读取美团竞对记录/)
  const props={storeName:'测试店',today:date,day:date}
  const normal=peers({...props,snapshots:fixture(date)})
  assert.match(normal,/21 家酒店 4 个时段的浏览人数净增/)
  assert.match(normal,/筛选竞对 20\/20/)
  assert.match(normal,/支付订单数<\/span><strong>0<\/strong>/)
  const unavailable=peers({...props,snapshots:fixture(date,true)})
  assert.match(unavailable,/本轮同行榜未通过核验/)
  assert.match(unavailable,/查看常规采集 18:00/)
  assert.match(unavailable,/浏览人数<\/span><strong>65<\/strong>/)
  assert.doesNotMatch(unavailable,/pm-plot|筛选竞对|同行1/)
})

test('competition hub filters, restores details and isolates daily and hourly data using the mock transport',
  {skip:!process.env.OPS_BROWSER_EXECUTABLE},async()=>{
  const {chromium}=createRequire(resolve(app,'../../tools/uat/package.json'))('playwright')
  const built=await bundle([
    "import {createRoot} from 'react-dom/client'",
    "import './styles.css'; import './console.css'",
    "import Hub from './pages/CompetitionHub'",
    "const root=createRoot(document.getElementById('root'))",
    "window.openBoard=props=>root.render(<Hub {...props}/>)",
  ].join('\n'))
  const browser=await chromium.launch({executablePath:process.env.OPS_BROWSER_EXECUTABLE,headless:true})
  try{
    const page=await browser.newPage({offline:true,viewport:{width:1440,height:900},timezoneId:'Asia/Shanghai'})
    page.setDefaultTimeout(4000)
    const errors=[],requests=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.route('**/*',route=>route.abort())
    await page.setContent('<!doctype html><main id="root" class="console-main"></main>')
    await page.exposeFunction('request',path=>{
      requests.push(path)
      const day=path.split('?date=')[1]
      if(path.includes('/ctrip-competition?')) return report(day)
      if(path.startsWith('/org/id-002/')) return []
      return [{platformCode:'MEITUAN',businessDate:day,status:'AVAILABLE',live:[],daily:[],
        peerMonitor:{enabled:true,snapshots:fixture(day,true)}}]
    })
    await page.addStyleTag({content:built.outputFiles.find(x=>x.path.endsWith('.css')).text})
    await page.addScriptTag({content:built.outputFiles.find(x=>x.path.endsWith('.js')).text})
    const mount=props=>page.evaluate(args=>window.openBoard(args),{hotels,...props})
    const click=name=>page.getByRole('button',{name,exact:true}).click()
    const plot=()=>page.locator('svg.pm-plot').getAttribute('aria-label')
    const sizes=async()=>{
      for(const width of [1440,810,390,320]){
        await page.setViewportSize({width,height:850})
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      }
    }
    await mount({initialHotelCode:'004'})
    await page.getByText(/门店未获授权/).waitFor()
    assert.equal(requests.length,0)
    await mount({initialHotelCode:'010'})
    await page.getByText(/本轮同行榜未通过核验/).waitFor()
    await sizes()
    await click('查看常规采集 18:00')
    await sizes()
    assert.equal(await plot(),'21 家酒店 4 个时段的浏览人数净增')
    await click('筛选竞对 20/20')
    await sizes()
    await click('清空竞对')
    await page.getByLabel('搜索竞对').fill('502')
    await page.getByLabel('同行1',{exact:true}).check()
    await page.getByLabel('搜索竞对').fill('')
    for(const i of [2,5])await page.getByLabel('同行'+i,{exact:true}).check()
    await click('查看对比')
    await click('支付订单数')
    assert.equal(await plot(),'4 家酒店 4 个时段的支付订单数净增')
    await click('同行1 详情')
    await sizes()
    assert.equal(await plot(),'2 家酒店 4 个时段的支付订单数净增')
    await click('‹ 返回多店对比')
    assert.equal(await plot(),'4 家酒店 4 个时段的支付订单数净增')
    await click('筛选竞对 3/20')
    await click('清空竞对')
    await page.keyboard.press('Escape')
    assert.equal(await plot(),'4 家酒店 4 个时段的支付订单数净增')
    await click('携程与去哪儿日报')
    await page.locator('.cb-grid').waitFor()
    await sizes()
    await click('去哪儿')
    assert.match(await page.locator('.cb-source').innerText(),/去哪儿访客与转化率待核验/)
    await mount({hotel:hotels[1]})
    await page.locator('.cb-grid.cb-qunar').waitFor()
    assert.match(requests.at(-1),/^\/org\/id-002\/ctrip-competition/)
    await mount({initialHotelCode:'010'})
    await page.locator('.cb-grid.cb-qunar').waitFor()
    assert.match(requests.at(-1),/^\/org\/id-010\/ctrip-competition/)
    await click('美团分时')
    await page.getByText(/本轮同行榜未通过核验/).waitFor()
    await page.getByLabel('竞争圈门店').selectOption(JSON.stringify(['org','id-002']))
    await page.getByText(/尚未绑定美团渠道/).waitFor()
    assert.equal(await page.locator('.pm-totals').count(),0)
    assert.match(requests.at(-1),/^\/org\/id-002\/ota-channel-history/)
    await mount({initialChannel:'qunar',initialHotelCode:'002'})
    await page.locator('.cb-grid.cb-qunar').waitFor()
    assert.match(requests.at(-1),/^\/org\/id-002\/ctrip-competition/)
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})
