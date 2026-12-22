import assert from 'node:assert/strict'
import test from 'node:test'
import Module, {createRequire} from 'node:module'
import {dirname,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createOperations} from '../../../tools/uat/operations/service.mjs'
import {runTasks,actOnTask} from '../../../tools/uat/operations/tasks.mjs'

const app=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const require=createRequire(import.meta.url)
const {build}=createRequire(require.resolve('vite/package.json'))('esbuild')
const date='2026-12-15', at=date+'T15:00:00+08:00', now=Date.parse(at)
const hotels=[1,2].map(i=>({tenantId:'test',hotelId:'test-'+i,hotelCode:'00'+i,hotelName:'示例门店'+i,pmsSystemCode:'MEITUAN_BIEYANGHONG'}))
function metricSource({platformCode,action,businessDate}) {
  if(action==='status') return {platformCode,binding:{hotelId:'demo',poiId:'demo',partnerId:'demo'}}
  assert.equal(action,'metric-history')
  const live=businessDate===date
  const row=(id,value,unit,rank,peer)=>({id,period:live?'TODAY':'YESTERDAY',businessDate,unit,value,peer,rank,
    rankTotal:null,collectedAt:at,sourceUpdatedAt:at,freshness:live?'FRESH':'HISTORICAL'})
  const metrics=platformCode==='CTRIP'?(live?[row('APP_VISITORS',390,'PEOPLE',23,420),row('APP_DETAIL_CONVERSION',4.33,'PERCENT',51,null)]:
    [row('APP_LIST_EXPOSURE',4010,'PEOPLE',12,3990)]):[row('PAID_ORDER_COUNT',14,'ORDERS',36,16),row('PAY_ORDER_CNT_UV',8.3,'PERCENT',null,7)]
  const fields=metrics.map(m=>({id:m.id,field:'value',status:'SUCCESS'}))
  return {businessDate,platformCode,status:'AVAILABLE',[live?'live':'daily']:[{collectedAt:at,metrics,coverage:{fields}}]}
}

function example() {
  const auth={admin:true,actorId:'tester',allowed:()=>true}
  const service=createOperations({
    hotels:()=>hotels,clock:()=>now,scopes:h=>['CTRIP','MEITUAN'].map(platformCode=>({...h,platformCode})),
    request:async q=>metricSource(q),snapshots:h=>h===hotels[0]?[{...h,sourceSystem:h.pmsSystemCode,
      businessDate:date,businessDateBasis:'PMS_CONFIRMED',observedAt:at,completeness:'COMPLETE',
      overview:{roomCount:40,roomNights:20,availableRooms:20,roomFee:2300}}]:[],
  })
  service.update({action:'configure',scope:'group',revision:0,patch:{enabled:true,inventory:true,targets:[{date,revenue:3500}]}},auth)
  const state={}
  runTasks(state,{...hotels[0],now,signals:[{key:'CLOSED:001',kind:'CLOSED',platform:'MEITUAN',level:'P1',title:'热销房型关房',
    status:'RISK',evidence:'平台停售，PMS 可售 8 间',action:'请核对产品开关',observedAt:at}],config:{enabled:true}})
  return async function request(cmd) {
    if(cmd?.action==='task')actOnTask(state,{...auth,...cmd,action:cmd.command,now})
    else if(cmd) service.update(cmd,auth)
    const data=await service.view(auth.allowed,auth.admin)
    data.stores[0].tasks=state.tasks
    return data
  }
}

const built=await build({stdin:{contents:[
  "import {renderToStaticMarkup as html} from 'react-dom/server'",
  "import {Analysis,Inventory,Coverage} from './StoreAnalysis'",
  "export {roundsFor,participants,median,labelsFor} from './peerSeries'",
  "import {Overview} from './Overview'",
  "import {Revenue} from './Revenue'",
  "import {TaskDetail} from './Tasks'",
  "import {Policy} from './Policy'",
  "export const renderEntry=store=>html(<Analysis store={store} monitor={<section id='peer-monitor'/>}/>)",
  "export const render=(data,admin)=>{const store=data.stores[0];return {",
  "coverage:html(<Coverage stores={data.stores}/>),",
  "overview:html(<Overview data={data}/>), channels:html(<Analysis store={store}/>),",
  "rooms:html(<Inventory store={store} date={data.date}/>), revenue:html(<Revenue store={store} date={data.date} admin={admin}/>),",
  "policy:html(<Policy store={store} data={data}/>), task:html(<TaskDetail admin={admin} task={store.tasks[0]} now={data.now}/>)}}",
].join('\n'),loader:'tsx',resolveDir:resolve(app,'src/pages/operations')},bundle:true,write:false,
  format:'cjs',platform:'node',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}})
const loaded=new Module(resolve(app,'tests/operations-render.cjs'))
loaded.filename=resolve(app,'tests/operations-render.cjs')
loaded.paths=Module._nodeModulePaths(app)
loaded._compile(built.outputFiles[0].text,loaded.filename)
const {render}=loaded.exports

test('the Meituan pilot is queried independently of general analysis and respects platform opt-outs',async()=>{
  const service=createOperations({hotels:()=>hotels,clock:()=>now,scopes:()=>[],snapshots:()=>[]})
  for(const admin of [true,false]) {
    const store=(await service.view(h=>h.hotelId===hotels[0].hotelId,admin)).stores[0]
    assert.equal(store.config.enabled,false)
    assert.deepEqual(store.channels,[])
    assert.match(loaded.exports.renderEntry(store),/id="peer-monitor"/)
    const disabled={...store,config:{...store.config,disabledPlatforms:['MEITUAN']}}
    assert.doesNotMatch(loaded.exports.renderEntry(disabled),/id="peer-monitor"/)
    const active=(await example()()).stores[0]
    const mt=active.channels.find(c=>c.platformCode==='MEITUAN')
    assert.doesNotMatch(loaded.exports.renderEntry({...store,channels:[{...mt,status:'DISABLED'}]}),/id="peer-monitor"/)
    assert.equal(loaded.exports.renderEntry({...active,channels:[mt]}).match(/id="peer-monitor"/g)?.length,1)
  }
})

function monitorFixture() {
  return [10,12,14,16,18,9,11].map(hour=>({
    day:date,hour,series:hour%2?'joint':'regular',capturedAt:date+'T'+String(hour).padStart(2,'0')+':30:00+08:00',
    rows:Array.from({length:21},(_,i)=>{
      const value=20+i
      const metric={value:value*hour,delta:2*value,growth:200/(hour-2)}
      return {poiId:'hotel-'+i,own:i===0,name:i?'同行'+i:'本店',ranks:[1,1,20,5],totals:[21,21,21,17],
        exposure:metric,browse:i===1?{value:20,delta:-2,growth:-9.09}:metric,
        paid:i===2?{value:null,range:[2,3],delta:null,deltaRange:[-1,1],growth:null}:metric}
    }),
  }))
}

test('peer comparison excludes other series and days, missing slots and changed owners',()=>{
  const {roundsFor,participants,median,labelsFor}=loaded.exports
  const sample=monitorFixture()
  const rows=roundsFor(sample,date,'regular')
  assert.deepEqual(rows.map(s=>s.hour),[10,12,14,16,18])
  assert.equal(roundsFor(sample,'2026-12-14','regular').length,0)
  assert.equal(rows[0].rows[1].browse.delta,null)
  assert.equal(rows[1].rows[1].browse.delta,-2)
  assert.equal(participants(rows,'001')[0].name,'001')
  assert.equal(median(rows[1].rows.slice(1),'paid').n,19)
  assert.equal(roundsFor([sample[0],sample[2]],date,'regular')[1].rows[1].browse.delta,null)
  sample[1].rows[0].poiId='changed'
  sample[0].rows[2].name=sample[0].rows[1].name
  assert.equal(participants(rows,'001').length,21)
  const names=['酒店品牌（火车站店）','酒店品牌（购物中心店）','酒店品牌（会展中心店）']
  assert.equal(new Set(labelsFor(names.map(name=>({name})))).size,3)
  const reBound=roundsFor(sample,date,'regular')
  assert.equal(reBound[0].hour,14)
  assert.equal(reBound[0].rows[1].exposure.delta,null)
})

test('joint operations screens consume an offline response, keeping missing metrics and ranks distinct',async()=>{
  const data=await example()()
  const page=render(data,true)
  assert.match(page.overview,/¥2,300/)
  assert.match(page.overview,/¥3,500/)
  assert.doesNotMatch(page.overview,/NaN|undefined|Infinity/)
  const rows=page.channels.match(/<tr>.*?<\/tr>/g)
  assert.ok(rows.some(r=>r.includes('访客')&&r.includes('第 23 名')))
  assert.ok(rows.some(r=>r.includes('详情页转化率')&&r.includes('第 51 名')))
  assert.ok(rows.some(r=>r.includes('曝光')&&r.includes('第 12 名')&&r.includes('2026-12-14')))
  assert.equal((page.rooms.match(/aria-pressed/g)||[]).length,15)
  assert.match(page.task,/立即接单/)
  assert.match(page.policy,/竞争圈标识/)
  assert.match(page.revenue,/核准夜审/)
  assert.match(page.task,/保留策略 60 分钟/)
  data.stores[0].channels.reverse()
  const limited=render(data,false)
  assert.match(limited.channels,/第 36 名/)
  const conversion=limited.channels.match(/<tr>.*?<\/tr>/g).find(r=>r.includes('浏览至支付'))
  assert.match(conversion,/8.30%/)
  assert.doesNotMatch(conversion,/第 36 名/)
  assert.doesNotMatch(limited.task,/保留策略|批准延期/)
  assert.doesNotMatch(limited.revenue,/核准夜审|成本核算/)
})

test('Luopan events show only window-local sequence numbers and distinguish unknown nights from zero',async()=>{
  const data=await example()()
  data.stores[0].orders={added:null,cancelled:null,net:null,basis:'验证时段',channels:[
    {name:'携程',createdOrders:1,cancellationEvents:1,added:null,cancelled:null,net:null},
  ],events:{summary:'新增 1 单，取消 1 次，间夜待核验',details:[
    {sequence:1,occurredAt:'2026-12-15T06:23:12Z',timePrecision:'SECOND',kind:'CREATED',channel:'携程',roomNights:null},
    {sequence:1,occurredAt:'2026-12-15T06:24:00Z',timePrecision:'MINUTE',kind:'CANCELLED',channel:'携程',roomNights:null},
  ]}}
  const {revenue}=render(data,false)
  assert.match(revenue,/新增 1 单，取消 1 次，间夜待核验/)
  assert.match(revenue,/近两小时新增与取消明细/)
  assert.match(revenue,/14:23:12.*<td>1<\/td><td>新增<\/td><td>携程<\/td><td>—<\/td>/)
  assert.match(revenue,/14:24<\/td><td>1<\/td><td>取消<\/td>/)
  assert.doesNotMatch(revenue,/14:24:00/)
  assert.doesNotMatch(revenue,/取消 0|undefined|NaN/)
})

test('quality, positive deficit, gain, deterioration and missing rank have separate meanings',async()=>{
  const data=await example()()
  const store=data.stores[0], ctr=store.channels[0]
  ctr.quality={expected:22,attempted:20,onTime:17,validAuth:14,invalidAuth:2,unknownAuth:4,success:13,retries:3,
    firstSlot:'2026-12-13 09:00',lastSlot:'2026-12-15 15:00'}
  Object.assign(ctr.metrics[0],{gap:-14,growth:-10,peerGrowth:4,positionDrop:15,reason:''})
  Object.assign(ctr.metrics[1],{peerGap:-1,deterioration:2,reason:''})
  Object.assign(store.pms,{forecast:3000,forecastGap:500})
  Object.assign(data.group.summary,{forecast:3000,forecastGap:500})
  const page=render(data,true)
  assert.match(page.coverage,/近 7 日已结束/)
  assert.match(page.coverage,/17 \/ 22/)
  assert.match(page.coverage,/13 \/ 14/)
  assert.match(page.coverage,/2 \/ 3/)
  assert.match(page.channels,/恶化 2 个百分点/)
  assert.match(page.channels,/排名位置下降 15 个百分点/)
  assert.match(page.channels,/增长差 -14 个百分点/)
  assert.match(page.overview,/−¥500/)
  assert.doesNotMatch(page.overview,/NaN|Infinity/)
  Object.assign(data.group.summary,{forecast:3800,forecastGap:-300})
  const surplus=render(data,true).overview
  assert.match(surplus,/¥300/)
  assert.doesNotMatch(surplus,/−¥300/)
})

test('authorized and restricted mobile flows use only the mock transport', {skip:!process.env.OPS_BROWSER_EXECUTABLE}, async()=>{
  const {chromium}=createRequire(resolve(app,'../../tools/uat/package.json'))('playwright')
  const bundle=await build({stdin:{contents:[
    "import {createRoot} from 'react-dom/client'",
    "import './styles.css';import './console.css'",
    "import Page from './pages/operations/OperationsPage'",
    "createRoot(document.getElementById('root')).render(<Page {...window.props}/>)",
  ].join('\n'),resolveDir:resolve(app,'src'),loader:'tsx'},bundle:true,write:false,outdir:'unused',jsx:'automatic',
    plugins:[{name:'offline',setup(b){
      b.onResolve({filter:/\/business$/},a=>({path:a.path,namespace:'offline'}))
      b.onLoad({filter:/.*/,namespace:'offline'},()=>({contents:[
        'export const authenticatedRequest=(path,init)=>window.request(path,init?.body)',
        'export const scopedPath=(hotel,suffix)=>"/"+hotel.tenantId+"/"+hotel.hotelId+suffix',
      ].join('\n')}))
    }}]})
  const browser=await chromium.launch({executablePath:process.env.OPS_BROWSER_EXECUTABLE,headless:true})
  try {
    const page=await browser.newPage({viewport:{width:1370,height:950},timezoneId:'Asia/Shanghai'})
    const requests=[],errors=[],api=example()
    let admin=true, generalOff=false, peerStatus='AVAILABLE', peerEnabled=true
    page.setDefaultTimeout(3000)
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await page.route('**/*',route=>route.abort())
    await page.route('https://offline.test/',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}))
    await page.goto('https://offline.test/')
    await page.exposeFunction('request',async(path,body)=>{
      if(path==='/test/test-1/ota-channel-history?date='+date) return [{
        platformCode:'MEITUAN',businessDate:date,status:peerStatus,live:[],daily:[],
        ...(peerEnabled&&peerStatus==='AVAILABLE'?{peerMonitor:{enabled:true,snapshots:monitorFixture()}}:{}),
      }]
      if(path==='/test/test-2/ota-channel-history?date='+date) return []
      assert.equal(path,'/ota/operations')
      const command=body&&JSON.parse(body)
      if(command)requests.push(command)
      const data=await api(command)
      if(generalOff)for(const store of data.stores){store.config.enabled=false;store.channels=[]}
      return {...data,admin}
    })
    async function mount(initialTarget=null) {
      await page.setContent('<main id="root" class="console-main"></main>')
      await page.evaluate(props=>{window.props=props},{hotels,platformAdmin:admin,initialTarget})
      await page.addStyleTag({content:bundle.outputFiles.find(x=>x.path.endsWith('.css')).text})
      await page.addScriptTag({content:bundle.outputFiles.find(x=>x.path.endsWith('.js')).text})
      await page.waitForSelector('.joint-ops[aria-busy="false"]')
    }
    const button=name=>page.getByRole('button',{name,exact:true})
    const click=name=>button(name).first().click()
    async function widths() {
      for(const width of [1370,820,390,320]) {
        await page.setViewportSize({width,height:850})
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      }
    }
    await mount()
    await widths()
    await click('简报预览');await click('月报');await click('关闭')
    await click('分析设置')
    await page.getByLabel('异常提醒',{exact:true}).check()
    await page.locator('dialog .space .check input').check()
    await click('保存经营策略')
    await page.getByText(/已保存集团默认策略/).waitFor()
    assert.deepEqual(requests[0].patch,{alerts:true})
    await click('关闭')
    await page.locator('.cardsMobile .action').first().click()
    await widths()
    await click('美团')
    const monitor=page.getByRole('region',{name:'竞对分时监测'})
    await monitor.getByText('已选 20 / 20 家').waitFor()
    assert.equal(await monitor.locator('svg.pm-plot').getAttribute('aria-label'),'21 家酒店 4 个时段的浏览人数净增')
    await widths()
    await click('清空竞对')
    await monitor.getByLabel('搜索竞对').fill('同行2')
    await monitor.getByLabel('同行2',{exact:true}).check()
    await monitor.getByLabel('搜索竞对').fill('')
    await monitor.getByLabel('同行1',{exact:true}).check()
    await click('按时段');await click('支付')
    assert.match(await monitor.innerText(),/已选 2 \/ 20 家/)
    assert.match(await monitor.locator('svg.pm-plot').textContent(),/-1至1/)
    await click('联合采集')
    assert.equal(await monitor.locator('svg.pm-plot').getAttribute('aria-label'),'3 家酒店 1 个时段的支付订单数净增')
    await click('常规采集');await click('全选');await click('查看分时明细 ›')
    await widths()
    await click('同行1 详情')
    assert.match(await monitor.innerText(),/支付转化率\s*5 \/ 17/)
    await widths()
    await click('‹ 返回竞对列表');await click('‹ 返回多店对比')
    await click('核对数据');await click('关闭')
    await click('房型与未来 14 天');await widths()
    await click('配置房型映射');await widths()
    await click('＋ 添加映射')
    const policy=page.locator('.joint-ops form')
    await policy.getByLabel('PMS 房型编码',{exact:true}).fill('A01')
    await policy.getByLabel('平台',{exact:true}).selectOption('MEITUAN')
    await policy.getByLabel('平台产品编码',{exact:true}).fill('M01')
    await policy.getByLabel('库存方式',{exact:true}).selectOption('QUOTA')
    await policy.getByLabel('配额数量',{exact:true}).fill('3')
    await click('＋ 添加已授权超售额度')
    const limits=policy.locator('fieldset').filter({hasText:'已授权超售额度'})
    await limits.getByLabel('PMS 房型编码',{exact:true}).fill('A01')
    await limits.getByLabel('平台',{exact:true}).selectOption('MEITUAN')
    await limits.getByLabel('入住日期').fill('2026-12-16')
    await limits.getByLabel('间数').fill('1')
    await limits.getByLabel('原因').fill('已核准临时额度')
    await limits.getByLabel('责任人').fill('测试经理')
    await limits.getByLabel('到期时间（北京）').fill('2026-12-16T18:00')
    assert.equal(await button('保存经营策略').isDisabled(),true)
    await policy.locator('.space .check input').check()
    await click('保存经营策略')
    await page.getByText(/已保存001/).waitFor()
    assert.deepEqual(requests.at(-1).patch.roomConfig.mappings,
      [{roomCode:'A01',productCode:'M01',platformCode:'MEITUAN',mode:'QUOTA',quota:3}])
    assert.equal(requests.at(-1).hotelId,'test-1')
    assert.deepEqual(requests.at(-1).patch.roomConfig.overbook,[{
      roomCode:'A01',platformCode:'MEITUAN',stayDate:'2026-12-16',quantity:1,reason:'已核准临时额度',owner:'测试经理',
      expiresAt:'2026-12-16T10:00:00.000Z',
    }])
    await page.getByLabel('切换门店').selectOption('test-2')
    await click('经营策略')
    assert.equal(await policy.getByLabel('PMS 房型编码',{exact:true}).count(),0)
    await page.getByLabel('切换门店').selectOption('test-1')
    await click('订单与收益');await widths()
    await page.locator('[name=summary]').fill('已核对展示图片')
    await click('保存记录调整')
    await page.getByText(/已保存，可查看/).waitFor()
    assert.equal(requests.at(-1).entry.type,'action')
    await click('活动与限制')
    await page.locator('[name=platform]').selectOption('CTRIP')
    await page.locator('[name=campaign]').fill('已确认冬季套餐')
    await page.locator('[name=restrictions]').fill('没有违规通知')
    await page.locator('[name=attributedOrders]').fill('0')
    await click('保存活动与限制')
    await page.getByText(/已保存，可查看/).waitFor()
    assert.deepEqual(requests.at(-1).entry,{type:'promotion',platform:'CTRIP',campaign:'已确认冬季套餐',restrictions:'没有违规通知',attributedOrders:0})
    await click('核准夜审')
    await page.locator('[name=date]').fill('2026-12-14')
    await page.locator('[name=rooms]').fill('40')
    await page.locator('[name=sold]').fill('38')
    await page.locator('[name=revenue]').fill('5020')
    await page.locator('[name=confirmed]').check()
    await click('保存核准夜审')
    await page.getByText(/已保存，可查看/).waitFor()
    assert.deepEqual(requests.at(-1).entry,{type:'audit',date:'2026-12-14',sold:38,rooms:40,revenue:5020,confirmed:true})
    await click('经营分析');await click('本店任务')
    await page.locator('.prior .action').first().click()
    await widths();await click('立即接单')
    await page.locator('textarea').fill('重新核对库存同步')
    await click('已处理，申请复查')
    await page.getByText('待复查',{exact:true}).waitFor()
    assert.deepEqual(requests.slice(-2).map(c=>c.command),['ACCEPT','HANDLED'])
    admin=false
    await mount({code:'002',taskId:'001'})
    await page.getByText(/任务不存在或当前账号/).waitFor()
    assert.equal(await button('分析设置').count(),0)
    await mount({code:'001',taskId:'001'})
    await page.getByText('待复查',{exact:true}).waitFor()
    assert.equal(await button('保留策略 60 分钟').count(),0)
    generalOff=true
    await mount({code:'001'})
    await monitor.getByText('已选 20 / 20 家').waitFor()
    await monitor.getByRole('heading',{name:'美团竞对分时监测'}).waitFor()
    assert.equal(await button('美团').count(),0)
    await widths()
    peerStatus='UNAVAILABLE'
    await click('刷新')
    await page.getByText('美团渠道记录暂不可用，请刷新后重试。').waitFor()
    assert.equal(await monitor.count(),0)
    peerStatus='AVAILABLE'
    await click('刷新')
    await monitor.getByText('已选 20 / 20 家').waitFor()
    await page.getByLabel('切换门店',{exact:true}).selectOption('test-2')
    await monitor.waitFor({state:'detached'})
    peerEnabled=false
    await mount({code:'001'})
    await page.getByText('本店未开启常规渠道分析。',{exact:false}).waitFor()
    assert.equal(await monitor.count(),0)
    assert.deepEqual(errors,[])
  } finally {await browser.close()}
})
