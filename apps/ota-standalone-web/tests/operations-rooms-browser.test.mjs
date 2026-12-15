import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { createCloudBrowserManager } from '../../../tools/uat/ota-cloud-browser.mjs'
import { cloudProfileId, CLOUD_PILOTS, CLOUD_SOURCE_ACTOR_ID, validateCloudEnvelope } from '../../../tools/uat/ota-cloud-browser-policy.mjs'
import { collectRoomInventory, meituanRoomProducts, readVisibleRoomCell, roomProductCode } from '../../../tools/labs/ota-browser/room-inventory.mjs'
import { readMeituanRoomLog, reconcileMeituanRoomLog } from '../../../tools/labs/ota-browser/meituan-room-log.mjs'
import { day, MIN, DAY, iso } from '../../../tools/uat/operations/shared.mjs'

const pilot=CLOUD_PILOTS[0], profileId=cloudProfileId(pilot)
const time=Date.parse('2026-12-15T11:17:00+08:00'), today=day(time)
const binding={state:'READY',hotelId:'1234567',propertyName:pilot.propertyName}
const request=(action,extra={})=>({tenantId:pilot.tenantId,hotelId:pilot.hotelId,platformCode:'CTRIP',
  actorId:CLOUD_SOURCE_ACTOR_ID,action,...extra})
const user='90000000-0000-4000-8000-000000000003'
test('background actions reject foreign actors, sessions, extra parameters, invalid dates or unscoped product IDs',()=>{
  for(const [action,fields] of [['metric-recheck',{}],['room-inventory',{dates:[today]}]]) {
    assert.doesNotThrow(()=>validateCloudEnvelope(request(action,fields)))
    for(const extra of [{actorId:user},{sessionId:user},{credentials:{}},{path:'https://external.test'}]) {
      assert.throws(()=>validateCloudEnvelope(request(action,{...fields,...extra})))
    }
  }
  for(const extra of [{dates:[]},{dates:['2026-02-30']},{dates:[today,today]},
    {dates:[today],productCodes:['12345']},{dates:[today],productCodes:[]}]) {
    assert.throws(()=>validateCloudEnvelope(request('room-inventory',extra)))
  }
})
test('Ctrip verifies D14 independently without losing earlier dates, removes native IDs and leaves disabled quantities unknown',async()=>{
  const calls=[]
  const options={platformCode:'CTRIP',profileId,binding,today,dates:[today,day(time+14*DAY)],now:()=>time,
    assertScope:async()=>{},pace:async()=>{},productCodes:[roomProductCode(profileId,binding.hotelId,'100')],
    read:async(_page,recipe,body)=>{
      calls.push(recipe.id)
      if(recipe.id==='catalog') return {code:200,data:[100,101].map(id=>({basicRoomTypeID:id,roomName:'合成房型',
        sonBasicRoomIDList:[id],enableBasicRoomQuantity:false,
        roomInfos:[{hotelID:7654321,roomTypeID:200,roomClass:200,payType:'PP'}]}))}
      assert.ok([today,day(time+14*DAY)].includes(body.startDate))
      assert.equal(body.endDate,body.startDate)
      return {code:200,otherData:[{effectDate:body.startDate,roomTypeID:100,roomStatus:'ROOMED',enableBasicRoomQuantity:false,
        canUsedQuantity:0,soldRoomQuantity:null,roomQuantity:5}]}
    }}
  const result=await collectRoomInventory(options)
  assert.deepEqual(calls,['catalog','inventory','inventory'])
  assert.deepEqual(result.covered,[today,day(time+14*DAY)])
  assert.equal(result.status,'PARTIAL')
  assert.equal(result.products[0].days[0].available,null)
  assert.equal(result.products[0].days[0].status,'UNKNOWN')
  assert.doesNotMatch(JSON.stringify(result),/1234567|7654321|roomTypeID/)
  const partial=await collectRoomInventory({...options,read:async(...args)=>{
    if(args[2]?.startDate===day(time+14*DAY))return {code:200,otherData:[]}
    return options.read(...args)
  }})
  assert.deepEqual(partial.covered,[today])
  assert.equal(partial.status,'PARTIAL')
  assert.equal((await collectRoomInventory({...options,dates:[day(time+15*DAY)]})).status,'NOT_COVERED')
  await assert.rejects(collectRoomInventory({...options,read:async(...args)=>{
    const data=await options.read(...args)
    if(data.otherData)data.otherData[0].roomTypeID=110
    return data
  }}),/SCOPE_MISMATCH/)
})

test('Meituan needs explicit visible semantics plus unique room/date, never translates status numbers into a closure',()=>{
  const inventory={rooms:[{roomId:'555',name:'测试大床房',days:[{date:today,providerStatusCode:0,providerRemainCount:0}]}]}
  const table={header:['房型',today],rows:[['测试大床房','已关房']],updatedAt:iso(time)}
  const read=tables=>meituanRoomProducts(inventory,tables,profileId,{poiId:'67889'},[today])[0].days[0]
  assert.equal(read([]).status,'UNKNOWN')
  assert.equal(read([table,table]).status,'UNKNOWN')
  assert.equal(read([{...table,header:['房型',day(time+DAY)]}]).status,'UNKNOWN')
  assert.equal(read([table]).status,'CLOSED')
  assert.equal(read([table]).available,null)
  for(const text of ['关房','打开库存 0','可订 0间','0','--','不可预订'])assert.equal(readVisibleRoomCell(text).status,'UNKNOWN')
  assert.deepEqual(readVisibleRoomCell('可订 2间 ￥137.50'),{status:'OPEN',available:2,price:137.5})
  assert.deepEqual(readVisibleRoomCell('可订 0间 ￥137.50'),{status:'UNKNOWN',available:null,price:null})
  assert.equal(readVisibleRoomCell('已售罄').status,'SOLD_OUT')
  assert.equal(readVisibleRoomCell('限连住').status,'RESTRICTED')
  const offers={header:['房型','套餐名称',today],rows:[['测试大床房','无早','已关闭'],['测试大床房','双早','可订 2间']]}
  const products=meituanRoomProducts(inventory,[offers],profileId,{poiId:'67889'},[today])
  assert.equal(products.length,2)
  assert.notEqual(products[0].code,products[1].code)
  assert.deepEqual(products.map(p=>p.days[0].status),['CLOSED','OPEN'])
  assert.equal(read([{...offers,incomplete:true}]).status,'UNKNOWN')
  assert.equal(read([{...offers,rows:[offers.rows[0],offers.rows[0]]}]).status,'UNKNOWN')
})

test('Meituan attributes closure only to a current, consistent outcome on a verified date and room',()=>{
  const room={roomId:'555',name:'测试大床房',days:[{date:today,providerStatusCode:0,inventorySwitchCode:0}]}
  const read=(cell,patch={},rooms=[room])=>meituanRoomProducts({rooms},[{
    header:['房型',today],rows:[[room.name,cell]],...patch,
  }],profileId,{poiId:'67889'},[today],today)[0].days[0]
  for (const value of ['商家已主动关房','已手动关房','已关闭（酒店人工关房）','当前房态：主动关房',
    {text:'不限/8/0',state:'房态：已关闭',reason:'商家手动关房'},{text:'已关闭',state:'已手动关房'}]) {
    const row=read(value)
    assert.equal(row.status,'CLOSED')
    assert.equal(row.closureCause,'MERCHANT')
    assert.equal(row.available,null)
    assert.equal(row.updatedAt,null)
  }
  assert.equal(read('已关房 关房原因：系统自动关房').closureCause,'AUTOMATIC')
  assert.equal(read('已关房').closureCause,undefined)
  assert.equal(read('售罄').closureCause,undefined)
  for (const value of ['手动关房','主动关房','点击主动关房','关闭开关','不限/0/0','昨日已手动关房',
    {text:'不限/8/0',reason:'主动关房'},{text:'售罄',state:'已手动关房'},
    {text:'已手动关房',state:'系统已自动关房'},{text:'已手动关房',reason:'系统自动关房'},
    {text:'可售',reason:'主动关房'},{text:'已关闭',reason:'其他信息'}]) {
    const row=read(value)
    assert.equal(row.status,'UNKNOWN')
    assert.equal(row.closureCause,undefined)
  }
  for (const patch of [{incomplete:true},{header:['房型',day(time+DAY)]},{header:['房型',today,today]}]) {
    assert.equal(read('已主动关房',patch).closureCause,undefined)
  }
  for (const rooms of [[{...room,conflict:true}],[room,{...room,roomId:'556'}]]) {
    assert.equal(read('已主动关房',{},rooms).closureCause,undefined)
  }
})

test('Meituan duplicate containers may supply a single physical room log but never a stock decision',()=>{
  const name='测试大床房', room={name,roomId:'555',conflict:true,days:[{date:today}]}
  const table={header:['房型',today],rows:[[name,'已主动关房'],[name,'可售']]}
  const logs=[]
  const [product]=meituanRoomProducts({rooms:[room]},[table],profileId,{poiId:'67889'},[today],today,logs)
  assert.equal(product.days[0].status,'UNKNOWN')
  assert.deepEqual(logs,[{name,roomId:'555',code:product.code}])
  const ambiguous=[]
  meituanRoomProducts({rooms:[room,{...room,roomId:'556'}]},[table],profileId,{poiId:'67889'},[today],today,ambiguous)
  assert.deepEqual(ambiguous,[])
})

test('Meituan switch closure needs both dated calendar evidence and a matching official reason',()=>{
  const name='测试大床房'
  const read=(roomSwitchClosed,cell={},conflict=false)=>meituanRoomProducts(
    {rooms:[{name,roomId:'555',conflict,days:[{date:today,roomSwitchClosed}]}]},
    [{header:['房型',today],rows:[[name,{text:'1/1/0',switchOff:true,...cell}]]}],
    profileId,{poiId:'67889'},[today],today)[0].days[0]
  assert.equal(read(true).status,'CLOSED')
  assert.equal(read(true).roomSwitchClosed,true)
  assert.equal(read(true).closureCause,undefined)
  assert.equal(read(false).status,'UNKNOWN')
  assert.equal(read(true,{switchOff:false}).status,'UNKNOWN')
  assert.equal(read(true,{text:'待核验'}).status,'UNKNOWN')
  assert.equal(read(true,{},true).status,'UNKNOWN')
})

test('Meituan short dates must agree with the verified calendar, including today, weekday and year rollover',()=>{
  const dates=['2026-12-31','2027-01-01']
  const inventory={rooms:[{roomId:'555',name:'测试大床房',days:dates.map(date=>({date}))}]}
  const read=(first,second,cell='已关闭')=>meituanRoomProducts(inventory,[{
    header:['',first,second,'操作'],rows:[['测试大床房',cell,'可售','已关房']],
  }],profileId,{poiId:'67889'},dates,dates[0])[0].days.map(d=>d.status)
  assert.deepEqual(read('今天\n12.31','周五 01.01'),['CLOSED','OPEN'])
  assert.deepEqual(read('周四12.31','周五 1.1'),['CLOSED','OPEN'])
  assert.deepEqual(read('周三 12.31','今天 01.01'),['UNKNOWN','UNKNOWN'])
  assert.deepEqual(read('今天 12.31','周四 12.31'),['UNKNOWN','UNKNOWN'])
  assert.deepEqual(read('01.03','昨日 01.01'),['UNKNOWN','UNKNOWN'])
  for(const cell of ['不限/10/0','不限/8/2',{text:'不限/8/2',state:''},
    {text:'已关闭',state:'可售'},{text:'',state:'开'},{text:'',state:'可订 2间'}]){
    assert.deepEqual(read('今天 12.31','周五 01.01',cell),['UNKNOWN','OPEN'])
  }
})

test('Meituan full-day room changes cannot substitute for a current, unique and matching calendar cell',()=>{
  const name='测试双床房'
  const fixture={name,days:[{date:today,basis:'BASIC_ROOM',status:'CLOSED',updatedAt:null}]}
  const change={at:'2026-12-15 10:21:13',operator:'商家',type:'全日房',systemNote:false,
    content:name+'：2026-12-14至2026-12-15房态由【开房】调整为【关房】'}
  const read=(rows,patch={},complete=true,extra=[])=>reconcileMeituanRoomLog(
    [{name,days:[{...fixture.days[0],...patch}]},...extra],{rows,complete},time)[0].days[0]
  const attributed=read([change])
  assert.equal(attributed.closureCause,'MERCHANT')
  assert.equal(attributed.closureAt,'2026-12-15T02:21:13.000Z')
  assert.equal(attributed.updatedAt,null)
  const historic=read([change],{status:'UNKNOWN'})
  assert.deepEqual(historic.lastClosure,{cause:'MERCHANT',at:attributed.closureAt})
  assert.equal(historic.status,'UNKNOWN')
  assert.equal(historic.closureCause,undefined)
  const system={...change,operator:'系统',at:'2026-12-15 11:01:13'}
  assert.equal(read([system,change]).closureCause,'AUTOMATIC')
  assert.equal(read([change,system]).closureCause,'AUTOMATIC')
  assert.equal(read([system],{closureCause:'MERCHANT'}).closureCause,undefined)
  assert.equal(read([change],{},false).closureCause,undefined)
  assert.equal(read([change],{},true,[fixture]).closureCause,undefined)
  for (const patch of [{status:'OPEN'},{status:'UNKNOWN'},{status:'SOLD_OUT'},{status:'RESTRICTED'},
    {basis:'PRODUCT'},{date:'2026-12-16'},{updatedAt:'2026-12-15T10:00:00+08:00'}]) {
    const result=read([change],patch)
    assert.equal(result.status,patch.status??'CLOSED')
    assert.equal(result.closureCause,undefined)
  }
  const quantity={...change,content:name+'：2026-12-15预留房库存由【8间】调整为【0间】'}
  const full={...change,content:name+'：2026-12-12至2026-12-15更新为【满房】',systemNote:true}
  const marked=read([full],{status:'UNKNOWN'})
  assert.equal(marked.merchantFullAt,attributed.closureAt)
  assert.equal(marked.status,'UNKNOWN')
  assert.equal(marked.closureCause,undefined)
  assert.equal(read([{...full,operator:'系统'}]).merchantFullAt,undefined)
  const reopened={...system,content:name+'：2026-12-15至2027-01-01更新为【有房】，预留房库存由【0间】调整为【10间】，调整总库存为【无限量超售】'}
  assert.equal(read([full,reopened]).merchantFullAt,undefined)
  assert.equal(read([full,{...reopened,at:full.at}]).merchantFullAt,undefined)
  assert.equal(read([full,{...system,content:name+'：2026-12-15调整总库存为【5间】'}]).merchantFullAt,attributed.closureAt)
  for (const patch of [quantity,{type:'钟点房'},{systemNote:true},{operator:'PRIVATE'},{at:'2026-12-15 10:21'},
    {at:'2026-12-15 11:17:01'},{at:'2026-02-30 10:00:00'},{content:'别的'+change.content},
    {content:name+'：2026-12-15至2026-12-14房态由【开房】调整为【关房】'}]) {
    const result=read([{...change,...patch}])
    assert.equal(result.closureCause,undefined)
    assert.doesNotMatch(JSON.stringify(result),/PRIVATE/)
  }
  for (const later of [{...system,at:change.at},{...system,content:name+'：2026-12-15房态由【关房】调整为【开房】'},
    {...system,content:name+'：2026-12-15未知变更'}]) assert.equal(read([change,later]).closureCause,undefined)
})

test('Meituan room log checks scope, current filter, actor, complete pagination and exact room identity',async()=>{
  const binding={poiId:'111',partnerId:'222'}
  const rooms=[{roomId:'555',code:'a',name:'测试大床房'},{roomId:'556',code:'b',name:'测试双床房'}]
  const products=rooms.map(({code,name})=>({code,name,days:[{date:today,basis:'BASIC_ROOM',status:'CLOSED',updatedAt:null}]}))
  const query={...binding,modifyStartDate:'20261116',modifyEndDate:'20261215',rsDateStart:'',rsDateEnd:'',
    operateType:'1',roomId:'555',roomCategory:'3',currentPage:'1',login_type:'official',limit:'10',isSourceTrade:'false'}
  const logPage=(room,patch={})=>({status:0,data:{pageInfo:{currentPage:1,pageSize:10,totalPage:1,totalRecord:1},
    roomChangeLogModels:[{roomCategory:1,operateName:'商家',operateSource:'',operateTime:'2026-12-15 09:12:34',
      content:room.name+'：2026-12-15房态由【开房】调整为【关房】',...patch}]}})
  let first=logPage(rooms[0]),second=logPage(rooms[1],{operateName:'PRIVATE'}),calls=[]
  const main={}
  const frame={url:()=> 'https://eb.meituan.com/ebooking/roomstatus-record/index.html',parentFrame:()=>main,
    frameElement:async()=>({isVisible:async()=>true,dispose:async()=>{}}),
    evaluate:async(fn,submitted)=>{calls.push(submitted.query);return second}}
  const response={url:()=> 'https://eb.meituan.com/api/v1/ebooking/group/roomStatus/changeLog?'+new URLSearchParams({...query,tracking:'discard'}),
    request:()=>({method:()=> 'GET',frame:()=>frame}),status:()=>200,headers:()=>({'content-type':'application/json'}),
    body:async()=>Buffer.from(JSON.stringify(first))}
  const link={filter:()=>link,count:async()=>1,evaluate:async()=>true,click:async()=>{}}
  const page={getByText:label=>{assert.equal(label,'房态日志');return link},
    url:()=> 'https://me.meituan.com/ebooking/merchant/ebIframe',mainFrame:()=>main,
    waitForResponse:async f=>{assert.ok(f(response));return response}}
  const read=()=>readMeituanRoomLog({page,binding,rooms,calendarIds:['555','556'],products,calendarAt:time,today,assertActive:async()=>{}})
  const result=await read()
  assert.deepEqual(calls,[{...query,rsDateStart:'20261215',rsDateEnd:'20261229',roomId:'556'}])
  assert.equal(result[0].days[0].closureCause,'MERCHANT')
  assert.equal(result[1].days[0].closureCause,undefined)
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|555|556/)
  query.isSourceTrade='true'
  assert.deepEqual(await read(),products)
  query.isSourceTrade='false'
  query.currentPage='2'
  assert.deepEqual(await read(),products)
  query.currentPage='1'
  query.partnerId='333'
  await assert.rejects(read(),/SCOPE_MISMATCH/)
  query.partnerId=binding.partnerId
  first.data.pageInfo.totalRecord=2
  second=logPage(rooms[0])
  assert.deepEqual(await read(),products)
  first=logPage(rooms[0],{operateName:'商家（PRIVATE）',operateSource:'系统',
    content:rooms[0].name+'：2026-12-15更新为【满房】'})
  second={timedOut:true}
  const audit=await read()
  assert.deepEqual(audit.map(p => Boolean(p.roomLogChecked)),[true,false])
  assert.equal(audit[0].days[0].merchantFullAt,'2026-12-15T01:12:34.000Z')
  assert.equal(audit[0].days[0].closureCause,undefined)
  assert.doesNotMatch(JSON.stringify(audit),/PRIVATE/)
  first=logPage(rooms[0],{operateName:'商家（PRIVATE）',operateSource:'ME系统',
    content:rooms[0].name+'：2026-12-08至2026-12-15调整总库存为【1间】2026-12-15更新为【满房】'})
  assert.equal((await read())[0].days[0].closureCause,undefined)
  products[0].days[0].roomSwitchClosed=true
  const marked=(await read())[0].days[0]
  assert.equal(marked.closureCause,'MERCHANT_FULL')
  assert.equal(marked.closureAt,'2026-12-15T01:12:34.000Z')
  assert.doesNotMatch(JSON.stringify(marked),/PRIVATE/)
  first.data.roomChangeLogModels[0].roomCategory=2
  assert.equal((await read())[0].days[0].closureCause,undefined)
  first.data.roomChangeLogModels[0].roomCategory=4
  assert.equal((await read())[0].roomLogChecked,undefined)
  for (const empty of [{},[],undefined]) {
    frame.evaluate=async(fn,{query:q})=>q.rsDateStart ? {status:0,data:empty} : logPage(rooms[1])
    assert.equal((await read())[1].days[0].closureCause,'MERCHANT')
  }
  frame.evaluate=async()=>({status:0,data:{}})
  assert.equal((await read())[1].roomLogChecked,undefined)
})

test('offline Meituan menu opens only the exact read-only calendar and ignores unverified switches',
  {skip:!process.env.OPS_BROWSER_EXECUTABLE},async t=>{
    const {chromium}=createRequire(new URL('../../../tools/uat/package.json',import.meta.url))('playwright')
    const browser=await chromium.launch({executablePath:process.env.OPS_BROWSER_EXECUTABLE,headless:true})
    t.after(()=>browser.close())
    const page=await browser.newPage({offline:true})
    await page.route('**/*',route=>route.abort())
    const dates=Array.from({length:5},(_,n)=>day(time+n*DAY))
    const scope={poiId:'9999',partnerId:'7777'}
    const query={...scope,startDate:today,endDate:dates.at(-1),roomIds:['555']}
    const roomStatusMap=Object.fromEntries(dates.map(date=>[date,{date,roomStatus:0,invSwitch:1,limitType:0,remainCount:0}]))
    const raw={code:10000,success:true,data:[{roomBaseInfo:{roomId:'555',roomName:'测试大床房'},roomStatusMap}]}
    const origin='https://me.meituan.com'
    const response={url:()=>origin+'/api/gw/v1/product/goods/queryRoomStatusInfo',
      request:()=>({method:()=> 'POST',postDataJSON:()=>query,frame:()=>page.mainFrame()}),status:()=>200,
      headers:()=>({'content-type':'application/json'}),body:async()=>Buffer.from(JSON.stringify(raw))}
    // Keep the real Playwright DOM, all page content and the simulated response in memory.
    let url=origin,track,afterRead=false,invalid=false,ambiguous=false
    const offline={getByText:page.getByText.bind(page),url:()=>url,mainFrame:()=>page.mainFrame(),
      viewportSize:()=>page.viewportSize(),setViewportSize:size=>page.setViewportSize(size),
      on:(event,listener)=>{assert.equal(event,'response');track=listener},
      off:(event,listener)=>{assert.equal(listener,track);track=null},
      frames:()=>[{url:()=>origin,evaluate:page.evaluate.bind(page)}],
      waitForResponse:async match=>{assert.ok(match(response));track(response);if(ambiguous)track({...response});return response}}
    const read=()=>collectRoomInventory({platformCode:'MEITUAN',profileId,binding:scope,dates:[...dates,day(time+5*DAY)],
      today,now:()=>time,page:offline,assertActive:async()=>{afterRead=true},
      assertScope:async()=>{if(invalid&&afterRead)throw Error('OTA_CLOUD_LOGIN_OR_STORE_REQUIRED')}})
    const render=async links=>page.setContent(`
      <div class="lz-submenu-title" style="position:relative;width:148px" onclick="document.querySelector('nav').hidden=false"><span>产品管理</span><i class="vina-sub-menu__hot" style="position:absolute;inset:0"></i></div>
      <nav hidden>${links}</nav><button hidden>房价房量日历</button>
      <button>房价房量日历设置</button>
      <table><tr><th>房型</th><th>今天<br>12.15</th><th>周三 12.16</th><th>周四 12.17</th>
        <th>周五 12.18</th><th>周六 12.19</th><th>操作</th></tr>
        <tr><td>测试大床房</td>
          <td><button role="switch" aria-checked="true" style="background:blue"></button>不限/10/0</td>
          <td><button role="switch" aria-checked="false"></button>不限/8/2</td>
          <td><button role="switch" aria-label="当前房态：已关房"></button>不限/10/0</td>
          <td><button role="switch" aria-valuetext="可售"></button>不限/8/2</td>
          <td><button role="switch" aria-label="房态：已关房" aria-valuetext="可售"></button></td>
          <td><button>已关闭</button></td></tr></table>
      <script>window.clicks=[];document.onclick=e=>clicks.push(e.target.closest('.lz-submenu-title')?.innerText??e.target.innerText)</script>`)
    for(const entries of [['房价房量日历'],['房态管理'],['房价房量日历','房态管理']]){
      await render(entries.map(name=>'<button>'+name+'</button>').join(''))
      const result=await read()
      assert.equal(page.viewportSize().width,2660)
      assert.deepEqual(await page.evaluate(()=>window.clicks),['产品管理',entries[0]])
      assert.equal(result.status,'PARTIAL')
      assert.deepEqual(result.covered,dates)
      assert.deepEqual(result.products[0].days.map(d=>d.status),['UNKNOWN','UNKNOWN','CLOSED','OPEN','UNKNOWN'])
      assert.ok(result.products[0].days.every(d=>d.available===null && d.price===null))
    }
    await render('<button>房态管理</button>')
    await page.evaluate(()=>{document.querySelector('nav').hidden=false})
    await read()
    assert.deepEqual(await page.evaluate(()=>window.clicks),['房态管理'])
    for(const links of ['<button>房价房量日历</button><button>房价房量日历</button>',
      '<button role="switch">房价房量日历</button>']){
      await render(links)
      await assert.rejects(read(),/ROOM_MENU_UNVERIFIED/)
      assert.deepEqual(await page.evaluate(()=>window.clicks),['产品管理'])
    }
    await render('<button>房价房量日历</button>')
    query.partnerId='2222'
    await assert.rejects(read(),/SCOPE_MISMATCH/)
    query.partnerId=scope.partnerId
    url=origin+'/ebooking/merchant/product#/index'
    await render('<button>房价房量日历</button>')
    await page.evaluate(()=>{
      const table=document.querySelector('table'),head=document.createElement('table')
      head.className='vxe-table--header'
      head.appendChild(table.rows[0])
      head.rows[0].cells[0].innerText='展开全部房型 房型排序'
      table.className='vxe-table--body'
      const grid=document.createElement('div')
      grid.className='vxe-table'
      table.before(grid)
      grid.append(head,table)
      document.body.insertAdjacentHTML('beforeend','<li class="lz-menu-item"><a class="lz-menu-item-title">工作台</a></li>')
    })
    const split=await read()
    assert.deepEqual(split.products[0].days.map(d=>d.status),['UNKNOWN','UNKNOWN','CLOSED','OPEN','UNKNOWN'])
    assert.deepEqual(await page.evaluate(()=>window.clicks),['产品管理','房价房量日历','工作台'])
    assert.equal(track,null)
    await page.evaluate(()=>{
      const body=document.querySelector('table.vxe-table--body').rows[0]
      const entries=[
        '<span class="room-status-switch lz-switch-active"></span>',
        '<span class="room-status-switch" title="关房原因：手动关房"></span>',
        '<span class="room-status" title="关房原因：酒店手动关房"><span class="room-status-switch" aria-label="当前房态：已关闭"></span></span>',
        '<span class="room-status-switch" title="房态：系统已自动关房"></span>',
        '<span class="room-status-switch" title="房态：已手动关房" aria-label="当前房态：可订"></span>',
      ]
      entries.forEach((html,i)=>{body.cells[i+1].innerHTML=html+'不限/10/0'})
    })
    const reasons=await read()
    assert.deepEqual(reasons.products[0].days.map(d=>d.closureCause),[undefined,undefined,'MERCHANT','AUTOMATIC',undefined])
    assert.deepEqual(reasons.products[0].days.map(d=>d.status),['UNKNOWN','UNKNOWN','CLOSED','CLOSED','UNKNOWN'])
    assert.deepEqual(await page.evaluate(()=>window.clicks.slice(3)),['房价房量日历','工作台'])
    invalid=true
    afterRead=false
    await assert.rejects(read(),/LOGIN_OR_STORE_REQUIRED/)
    invalid=false
    ambiguous=true
    await assert.rejects(read(),/SCOPE_MISMATCH/)
    assert.equal(track,null)
    ambiguous=false
    // A wide calendar may return more than 15 days. Keep D14 even for a
    // sparse recheck, never treat extra dates or bare switches as evidence.
    const extended=Array.from({length:19},(_,n)=>day(time+n*DAY))
    for (const date of extended.slice(5)) roomStatusMap[date]={...roomStatusMap[today],date}
    query.endDate=extended.at(-1)
    const wideRead=dates=>collectRoomInventory({platformCode:'MEITUAN',profileId,binding:scope,dates,
      today,now:()=>time,page:offline,assertActive:async()=>{},assertScope:async()=>{}})
    const wide=await wideRead(extended)
    assert.deepEqual(wide.covered,extended.slice(0,15))
    assert.equal(wide.products[0].days.length,15)
    assert.equal(wide.products[0].days.at(-1).status,'UNKNOWN')
    await page.setViewportSize({width:1280,height:800})
    const tail=await wideRead([extended[14]])
    assert.deepEqual(tail.covered,[extended[14]])
    assert.equal(page.viewportSize().width,2660)
    await page.setViewportSize({width:1280,height:800})
    await wideRead([today])
    assert.equal(page.viewportSize().width,1280)
    query.roomIds.push('556','556')
    const extra=structuredClone(raw.data[0])
    extra.roomBaseInfo={roomId:'556',roomName:'多个套餐'}
    raw.data.push(extra,structuredClone(extra))
    raw.data[2].roomStatusMap[today].remainCount=9
    const conflict=await read()
    assert.equal(conflict.status,'PARTIAL')
    assert.equal(conflict.products.length,2)
    assert.equal(conflict.products[0].days[2].status,'CLOSED')
    assert.ok(conflict.products[1].days.every(d=>d.status==='UNKNOWN'))
    raw.data[2].roomBaseInfo.roomName='不同房型'
    await assert.rejects(read(),/CONFLICTING_INVENTORY/)
  })

async function fixture(t,extra={}) {
  const root=await mkdtemp(join(tmpdir(),'room-ops-'))
  const build=()=>createCloudBrowserManager({root,now:()=>time,inspect:async()=>binding,
    launch:async()=>({page:{url:()=>pilot.portal},context:{on(){},async close(){}}}),...extra})
  const manager=build()
  t.after(async()=>{await manager.closeAll();await rm(root,{recursive:true,force:true})})
  const bind=async()=>{
    const {sessionId}=await manager.execute(request('open',{actorId:user}))
    await manager.execute(request('inspect',{actorId:user,sessionId}))
    await manager.execute(request('close',{actorId:user,sessionId}))
  }
  return {manager,build,bind}
}

test('scope is enforced again after inventory capture; no permission or store changes become a valid reading',async t=>{
  let active=binding,reads=0
  const {manager,bind}=await fixture(t,{inspect:async()=>active,readRoomInventory:async options=>{
    await options.assertScope()
    reads++
    if(reads===2)active={...binding,hotelId:'2222222'}
    return {observedAt:iso(time),status:'COMPLETE',products:[],covered:[today]}
  }})
  const command=request('room-inventory',{dates:[today]})
  await assert.rejects(manager.execute(command),/BINDING_REQUIRED/)
  await bind()
  await assert.rejects(manager.execute({...command,dates:[day(time+15*DAY)]}),/DATE_MISMATCH/)
  const result=await manager.execute(command)
  assert.equal(result.profileId,profileId)
  assert.equal(result.bindingKey,roomProductCode(profileId,binding.hotelId,'binding'))
  assert.equal((await manager.execute(request('status'))).latest,null)
  await assert.rejects(manager.execute(command),/LOGIN_OR_STORE_REQUIRED/)
})

test('light metric recheck is independent of full report and scheduled slots, cooldown survives a restart',async t=>{
  let current=time,reads=0
  const {manager,build,bind}=await fixture(t,{now:()=>current,collect:async options=>{
    assert.equal(options.liveOnly,true)
    assert.equal(options.includeYesterdayExposure,false)
    await options.assertScope()
    reads++
    return {version:1,profileId,hotelId:binding.hotelId,window:{today},status:'COMPLETE',
      datasets:{traffic:{status:'COMPLETE',data:{platform:'Ctrip',live:{scope:'TODAY_LIVE',date:today,visitors:123,
        competitorVisitors:130,rank:7,observedAt:iso(current),sourceUpdatedAt:iso(current)}}}}}
  }})
  const command=request('metric-recheck')
  await assert.rejects(manager.execute(command),/BINDING_REQUIRED/)
  await bind()
  assert.equal((await manager.execute(command)).updated,true)
  const status=await manager.execute(request('status'))
  assert.equal(status.latest,null)
  assert.equal(status.lastAutomaticAttempt,null)
  assert.equal(status.lastMetricAttempt,null)
  assert.equal(status.lastMetricRecheck.finishedAt,iso(current))
  assert.equal(status.lastMetricRecheck.slotKey,null)
  const history=await manager.execute(request('metric-history',{businessDate:today}))
  assert.equal(history.live.length,1)
  assert.equal(history.live[0].slotKey,null)
  assert.equal(history.live[0].metrics[0].value,123)
  await manager.closeAll()
  const restarted=build()
  try{
    current+=9*MIN
    assert.equal((await restarted.execute(command)).status,'COOLDOWN')
    assert.equal(reads,1)
    current+=MIN
    assert.equal((await restarted.execute(command)).updated,true)
    assert.equal(reads,2)
  } finally {await restarted.closeAll()}
})
