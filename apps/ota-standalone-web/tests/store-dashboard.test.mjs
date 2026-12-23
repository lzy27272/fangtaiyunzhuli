import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { createOperations } from '../../../tools/uat/operations/service.mjs'

const root=fileURLToPath(new URL('../src/pages/operations/',import.meta.url))
const require=createRequire(import.meta.url)
const {build}=createRequire(require.resolve('vite/package.json'))('esbuild')
const common={bundle:true,write:false,jsx:'automatic',define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'}}
const built=await build({...common,platform:'node',format:'cjs',stdin:{resolveDir:root,loader:'tsx',contents:[
  "export * from './storeMetrics'",
  "import {renderToStaticMarkup} from 'react-dom/server'",
  "import {Analysis} from './StoreAnalysis'",
  "export const render=(store,date,mode)=>renderToStaticMarkup(<Analysis store={store} date={date} mode={mode}/>)",
].join('\n')}})
const module={exports:{}}
new Function('module','require',built.outputFiles[0].text)(module,require)
const {render,channelSummary,scheduledChanges,scopedHistory,peerSummary}=module.exports

const date='2026-12-19'
const timestamp=h=>date+'T'+h+':20:00+08:00'
const field=(id,value,rank,unit='PEOPLE',rankTotal=null,hour=18)=>({
  id,value,rank,rankTotal,unit,businessDate:date,period:'TODAY',
  collectedAt:timestamp(hour),sourceUpdatedAt:timestamp(hour),freshness:'FRESH',
})
const coverage=metrics=>({fields:metrics.flatMap(m=>['value','rank'].map(key=>({
  id:m.id,field:key,status:m[key]==null?'NOT_PROVIDED':'SUCCESS',
})))})
const channel=(platformCode,metrics)=>({platformCode,status:'FRESH',observedAt:timestamp(18),coverage:coverage(metrics),daily:[],metrics})
const mt=channel('MEITUAN',[field('EXPOSURE_UV',4098,5,'PEOPLE',22),field('BROWSE_UV',301,8,'PEOPLE',22),
  field('PAID_ORDER_COUNT',0,null,'ORDERS'),field('PAY_ORDER_CNT_UV',0,12,'PERCENT',20)])
const ct=channel('CTRIP',[field('APP_VISITORS',238,3),field('APP_DETAIL_CONVERSION',5.1,7,'PERCENT')])
const store={hotelId:'shop',hotelCode:'001',hotelName:'样店',channels:[ct,mt],config:{enabled:true,disabledPlatforms:[],disabledMetrics:[]},
  pms:{businessDate:date,revenue:1450,rooms:21,sold:10,available:11,observedAt:timestamp(18)},tasks:[],trend:[],advice:[],orders:{},signals:[]}

test('without joint collection the scoped non-admin view still renders its own PMS and regular rankings',async()=>{
  const hotels=[1,2].map(i=>({tenantId:'test',hotelId:'test-'+i,hotelCode:'00'+i,hotelName:'示例门店'+i,pmsSystemCode:'MEITUAN_BIEYANGHONG'}))
  const service=createOperations({hotels:()=>hotels,clock:()=>Date.parse(timestamp(18)),scopes:()=>[],
    snapshots:h=>h===hotels[0]?[{...h,sourceSystem:h.pmsSystemCode,businessDate:date,businessDateBasis:'PMS_CONFIRMED',
      observedAt:timestamp(18),completeness:'COMPLETE',overview:{roomCount:40,roomNights:20,availableRooms:20,roomFee:2300}}]:[]})
  const all=await service.view(()=>true,true)
  const scoped=await service.view(h=>h.hotelId===hotels[0].hotelId,false)
  assert.deepEqual(scoped.stores.map(h=>h.hotelId),[hotels[0].hotelId])
  assert.equal(all.stores.length,2)
  const shop=scoped.stores[0]
  assert.equal(shop.config.enabled,false)
  assert.deepEqual(shop.channels,[])
  assert.match(render(shop,date,'overview'),/今日房费收入.*¥2,300.*当前出租率.*50%/)
  assert.doesNotMatch(render(all.stores[1],date,'overview'),/¥0|NaN|undefined|Infinity/)
  for(const source of [mt,ct]){
    const report={platformCode:source.platformCode,status:'AVAILABLE',businessDate:date,
      live:[{...source,collectedAt:timestamp(18)}],daily:[]}
    const summary=channelSummary(shop,source.platformCode,date,scopedHistory([report],source.platformCode,date))
    assert.deepEqual(summary.rows.map(r=>r.rank),source.metrics.map(m=>m.rank))
  }
  assert.deepEqual((await service.view(()=>false,false)).stores,[])
})

test('overview displays the same ranked fields under the appropriate channel in both layouts',()=>{
  const html=render(store,date,'overview')
  assert.match(html,/¥1,450.*美团渠道.*18:20 更新.*携程渠道/)
  assert.equal((html.match(/实时竞争圈排名<\/th>/g)||[]).length,4)
  const compact=html.match(/<table class="sd-narrow".*?<\/table>/g)
  assert.equal(compact.length,2)
  const text=compact.map(s=>s.replace(/<[^>]*>/g,''))
  assert.match(text[0],/曝光人数4,098 人5 \/ 22浏览人数301 人8 \/ 22支付订单数0 单未提供支付转化率0\.00%12 \/ 20/)
  assert.match(text[1],/APP 访客238 人第 3 名详情页转化率5\.10%第 7 名预订订单数未提供未提供/)
  assert.doesNotMatch(html,/NaN|undefined|Infinity/)
  assert.match(render(store,date,'ota'),/流量转化.*各时段新增浏览人数.*今日渠道汇总/)
})

test('live rankings exclude daily, stale, ambiguous, invalid and disabled entries',()=>{
  for(const delta of [{period:'YESTERDAY'},{businessDate:'2026-12-18'},{sourceUpdatedAt:null},
    {freshness:'STALE'},{freshness:'DELAYED'},{rank:0},{rankTotal:4},{value:null},{value:-2}]){
    const changed=channel('MEITUAN',[{...mt.metrics[0],...delta}])
    assert.equal(channelSummary({...store,channels:[changed]},'MEITUAN',date).rows[0].rank,null)
  }
  const closed={...store,config:{...store.config,disabledPlatforms:['MEITUAN']}}
  assert.equal(channelSummary(closed,'MEITUAN',date).rows[0].value,'已停用')
  const duplicate=channel('MEITUAN',[mt.metrics[0],mt.metrics[0]])
  assert.equal(channelSummary({...store,channels:[duplicate]},'MEITUAN',date).rows[0].rank,null)
  const failed=structuredClone(mt)
  failed.coverage.fields.find(f=>f.id==='EXPOSURE_UV'&&f.field==='rank').status='READ_FAILED'
  const row=channelSummary({...store,channels:[failed]},'MEITUAN',date).rows[0]
  assert.equal(row.number,4098)
  assert.equal(row.rank,null)
  assert.equal(row.reason,'读取失败')
})

function sample(hour,n) {
  const metrics=[field('BROWSE_UV',n,2,'PEOPLE',8,hour)]
  return {slotKey:date+'T'+hour,collectedAt:timestamp(hour),coverage:coverage(metrics),metrics}
}
test('the authorized regular archive works with joint analysis off and never combines slots',()=>{
  const off={...store,config:{...store.config,enabled:false},channels:[]}
  const history={platformCode:'MEITUAN',businessDate:date,status:'AVAILABLE',daily:[],
    live:[sample(10,20),sample(12,26),sample(13,29),sample(14,29),sample(18,45),{...sample(15,40),slotKey:null}]}
  assert.equal(scopedHistory([history],'CTRIP',date),undefined)
  assert.equal(scopedHistory([history],'MEITUAN','2026-12-18'),undefined)
  assert.equal(scopedHistory([history,history],'MEITUAN',date),undefined)
  const summary=channelSummary(off,'MEITUAN',date,history)
  assert.equal(summary.rows[1].value,'45 人')
  assert.equal(summary.rows[1].rank,2)
  assert.deepEqual(scheduledChanges(summary,date,false).map(r=>r.values[1]),[6,3,null])
  assert.deepEqual(scheduledChanges(summary,date,true),[])
  assert.equal(channelSummary(off,'MEITUAN',date,{...history,status:'WRITE_FAILED'}).rows[1].rank,null)
  assert.equal(channelSummary(off,'MEITUAN',date,{...history,live:[...history.live,{...sample(19,0),metrics:[]}]}).rows[1].rank,null)
})

test('peer summary requires a same-series adjacent exact increment and the latest valid store binding',()=>{
  const round=hour=>({day:date,series:'regular',capturedAt:timestamp(hour),hour,rows:[true,false].map(own=>({
    poiId:own?'self':'peer',own,name:own?'本店':'同行',ranks:[],totals:[],paid:{},exposure:{},browse:{delta:own?20:26},
  }))})
  const get=snapshots=>peerSummary({history:{status:'AVAILABLE',peerMonitor:{enabled:true,snapshots}}},date)
  assert.equal(get([round(10),round(12)]).other,26)
  assert.equal(get([round(10),round(14)]),undefined)
  const uncertain=round(12)
  uncertain.rows[1].browse.deltaRange=[22,30]
  assert.equal(get([round(10),uncertain]),undefined)
  assert.equal(get([round(10),round(12),{...round(14),issue:'缺少榜单'}]),undefined)
})

test('rankings remain aligned at phone and desktop widths, with scoped navigation', {skip:!process.env.OPS_BROWSER_EXECUTABLE}, async()=>{
  const {chromium}=createRequire(new URL('../../../tools/uat/package.json',import.meta.url))('playwright')
  const bundle=await build({...common,outdir:'unused',stdin:{resolveDir:root,loader:'tsx',contents:[
    "import {createRoot} from 'react-dom/client'",
    "import '../../styles.css';import '../../console.css';import './operations.css';import './storeDashboard.css'",
    "import '../../management-workspace.css'",
    "import {Analysis,Inventory} from './StoreAnalysis'",
    "import {Revenue} from './Revenue'",
    "import {TaskList} from './Tasks'",
    "import {PmsProjection} from '../StoreForecastPanel'",
    "const view=createRoot(document.getElementById('root'))",
    "window.project=pms=>view.render(<div className='workspace-forecast'><div className='store-forecast'><PmsProjection pms={pms} historical={false}/></div></div>)",
    "window.mount=mode=>view.render(<Analysis store={window.shop} date={window.day} mode={mode} jump={v=>window.marker=v}/>)",
    "window.manage=shop=>view.render(<><Inventory store={shop} date={window.day}/><Revenue store={shop} date={window.day}/><TaskList stores={[shop]} open={t=>window.marker=t.id}/></>)",
  ].join('\n')}})
  const browser=await chromium.launch({headless:true,executablePath:process.env.OPS_BROWSER_EXECUTABLE})
  try {
    const page=await browser.newPage({offline:true})
    page.setDefaultTimeout(4000)
    await page.route('**/*',r=>r.abort())
    await page.setContent('<main class="console-main"><div class="joint-ops" id="root"></div></main>')
    await page.evaluate(({store,date})=>{window.shop=store;window.day=date},{store,date})
    await page.addStyleTag({content:bundle.outputFiles.find(x=>x.path.endsWith('.css')).text})
    await page.addScriptTag({content:bundle.outputFiles.find(x=>x.path.endsWith('.js')).text})
    for(const mode of ['overview','ota']){
      await page.evaluate(mode=>window.mount(mode),mode)
      await page.waitForSelector(mode==='overview'?'.sd-rankings':'.sd-conversion')
      for (const width of [320,360,390,760,820,1220,1440]){
        await page.setViewportSize({width,height:860})
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,mode+' at '+width)
        if(mode==='overview'){
          const tables=page.locator('.sd-rankings table:visible')
          assert.equal(await tables.count(),2)
          assert.equal(await tables.evaluateAll(list=>list.every(t=>t.scrollWidth<=t.clientWidth+1)),true)
          assert.match(await tables.nth(0).innerText(),/5\s*\/\s*22/)
          assert.match(await tables.nth(1).innerText(),/第 7 名/)
          await page.getByText('分时对比',{exact:true}).click()
          assert.equal(await page.evaluate(()=>window.marker),'peers')
          await page.locator('.sd-source').nth(1).getByRole('button',{name:/日报/}).click()
          assert.equal(await page.evaluate(()=>window.marker),'daily')
        }
      }
    }
    const room={name:'商务双床房',code:'twin',available:0,capacity:5,channels:[],tags:[]}
    const task={id:'demo',hotelId:store.hotelId,hotelCode:store.hotelCode,hotelName:store.hotelName,level:'P1',title:'核对房量',
      status:'PENDING',ownerRole:'店长',handleDueAt:timestamp(20),evidence:'暂无可售',action:'现场核对'}
    const managed={...store,rooms:{alerts:[],dates:[{date,rooms:[room],available:0},{date:'2026-12-20',rooms:[{...room,available:2}],available:2}]},
      tasks:[task],pms:{...store.pms,completion:125,target:1160,gap:-290},
      orders:{channels:[],added:2,net:2,cancelled:0},review:[],scenarios:[]}
    await page.evaluate(s=>window.manage(s),managed)
    await page.waitForSelector('.mg-matrix')
    for (const width of [320,390,760,860,1220,1440]){
      await page.setViewportSize({width,height:860})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,'management at '+width)
    }
    assert.equal(await page.locator('.mg-matrix button[aria-pressed]').count(),15)
    assert.equal(await page.locator('.mg-matrix .none').innerText(),'0')
    assert.equal(await page.locator('.mg-matrix .missing').first().innerText(),'—')
    await page.locator('.mg-matrix .few').click()
    assert.match(await page.locator('.storeTable').first().innerText(),/2026-12-20/)
    assert.match(await page.locator('.mg-income').innerText(),/125%/)
    assert.match(await page.locator('.mg-orders').innerText(),/2 间夜/)
    await page.getByLabel('搜索门店或任务').fill('不存在')
    assert.equal(await page.locator('.mg-job').count(),0)
    await page.getByLabel('搜索门店或任务').fill('核对房量')
    await page.getByRole('button',{name:'处理任务',exact:true}).click()
    assert.equal(await page.evaluate(()=>window.marker),'demo')
    const hours=[12,13,14,15].map(hour=>({hour,observedAt:hour===14?null:timestamp(hour),currentPct:hour===14?null:75,
      predictedPct:hour===13?null:90,sampleDays:6}))
    await page.evaluate(pms=>window.project(pms),{hours,observedAt:timestamp(15),currentPct:75,predictedPct:90,sampleDays:6})
    await page.waitForSelector('.mg-plot')
    assert.equal(await page.locator('.mg-plot .currentPct i').count(),3)
    assert.equal(await page.locator('.mg-plot .currentPct line').count(),1)
    assert.equal(await page.locator('.mg-plot .predictedPct i').count(),2)
    assert.equal(await page.locator('.mg-plot .predictedPct line').count(),0)
    for(const width of [320,390,820,1220]){
      await page.setViewportSize({width,height:860})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width,'forecast at '+width)
    }
  } finally {await browser.close()}
})

const collected=(m,hour=18)=>({...m,freshness:'COLLECTION_TIME_ONLY',sourceUpdatedAt:null,collectedAt:timestamp(hour)})
const capture=(hour,metrics)=>({collectedAt:timestamp(hour),coverage:coverage(metrics),metrics})
const archive=live=>({platformCode:'CTRIP',businessDate:date,status:'AVAILABLE',live,daily:[]})

test('Ctrip shows collected ranks and Beijing times in both layouts, preserving real-time priority per metric',()=>{
  const [visits,conversion]=ct.metrics
  const shop={...store,channels:[mt,channel('CTRIP',[collected(visits),{...collected(conversion),collectedAt:date+'T10:15:00Z'}])]}
  const tables=s=>render(s,date,'overview').match(/<table class="sd-(?:wide|narrow)".*?<\/table>/g)
    .filter(t=>t.includes('APP 访客')).map(t=>t.replace(/<[^>]*>/g,''))
  const sampled=tables(shop)
  assert.equal(sampled.length,2)
  for(const t of sampled){
    assert.match(t,/最近采集排名/)
    assert.doesNotMatch(t,/实时竞争圈排名/)
    assert.match(t,/第 3 名.*18:20.*第 7 名.*18:15/)
  }
  const mixed={...shop,channels:[mt,channel('CTRIP',[visits,collected(conversion)])]}
  const both=tables(mixed)
  assert.equal(both.length,2)
  for(const t of both){
    assert.match(t,/竞争圈排名/)
    assert.doesNotMatch(t,/实时竞争圈排名|最近采集排名/)
    assert.match(t,/实时/)
    assert.match(t,/采集/)
    assert.match(t,/第 3 名.*第 7 名.*18:20/)
  }
  const newer=archive([capture(20,[collected({...visits,rank:1},20)])])
  const row=channelSummary(mixed,'CTRIP',date,newer).rows[0]
  assert.equal(row.rank,3)
  assert.equal(row.collectedRank,null)
  assert.equal(channelSummary({...store,channels:[channel('MEITUAN',mt.metrics.map(m=>collected(m)))]},'MEITUAN',date).rows[0].collectedRank,null)
})

test('the latest valid same-day Ctrip rank is selected per metric without copying archived values',()=>{
  const [visits,conversion]=ct.metrics
  const off={...store,config:{...store.config,enabled:false},channels:[]}
  const failed=capture(20,[collected({...visits,rank:1},20)])
  failed.coverage.fields.find(f=>f.field==='rank').status='READ_FAILED'
  const history=archive([capture(18,[collected({...visits,rankTotal:20})]),failed,
    capture(16,[collected({...visits,rank:5},16),collected(conversion,16)])])
  const rows=channelSummary(off,'CTRIP',date,history).rows
  assert.deepEqual(rows.map(r=>r.collectedRank),[
    {rank:3,total:20,collectedAt:timestamp(18)},{rank:7,total:null,collectedAt:timestamp(16)},
  ])
  assert.ok(rows.every(r=>r.rank===null && r.number===null))
  for(const freshness of ['STALE','DELAYED']){
    const source=channel('CTRIP',[{...visits,freshness,sourceUpdatedAt:timestamp(15)}])
    const row=channelSummary({...store,channels:[source]},'CTRIP',date).rows[0]
    assert.equal(row.rank,null)
    assert.equal(row.collectedRank.collectedAt,timestamp(18))
  }
})

test('Ctrip rank fallback rejects unverified, ambiguous, disabled and out-of-scope records',()=>{
  const m=collected(ct.metrics[0])
  const sample=capture(18,[m]),history=archive([sample])
  const off={...store,config:{...store.config,enabled:false},channels:[]}
  const read=(h,shop=off)=>channelSummary(shop,'CTRIP',date,scopedHistory([h],'CTRIP',date)).rows[0].collectedRank
  for(const delta of [{period:'YESTERDAY'},{businessDate:'2026-12-18'},{collectedAt:'2026-12-18T15:50:00Z'},
    {collectedAt:'invalid'},{freshness:'INVALID'},{unit:'PERCENT'},{rank:0},{rank:1.5},{rankTotal:2}]){
    assert.equal(read(archive([capture(18,[{...m,...delta}])])),null,JSON.stringify(delta))
  }
  for(const delta of [{status:'WRITE_FAILED'},{status:'NOT_BOUND'},{status:'UNAVAILABLE'},{businessDate:'2026-12-18'},
    {platformCode:'MEITUAN'},{live:[],daily:[sample]},{live:[capture(18,[m,m])]},
    {live:[sample,capture(18,[{...m,rank:6}])]},{live:[{...sample,coverage:{fields:[]}}]}]){
    assert.equal(read({...history,...delta}),null,JSON.stringify(delta))
  }
  const joint={...store,channels:[channel('CTRIP',[m])]}
  assert.equal(read({...history,status:'NOT_BOUND'},joint),null)
  assert.equal(read(history,{...joint,channels:[...joint.channels,...joint.channels]}),null)
  const disabledLater={...capture(19,[]),coverage:{fields:[{id:m.id,field:'rank',status:'DISABLED'}]}}
  assert.equal(read(archive([disabledLater,sample]),joint),null)
  for(const disabled of [{disabledPlatforms:['CTRIP']},{disabledMetrics:[m.id]}]){
    assert.equal(read(history,{...off,config:{...off.config,...disabled}}),null)
  }
})
