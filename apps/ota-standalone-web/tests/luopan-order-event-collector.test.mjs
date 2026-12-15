import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { applyLuopanCreationDetails, collectLuopanOrderEvents } from '../../../tools/uat/luopan-order-event-collector.mjs'
import { readLuopanCancellations } from '../../../tools/uat/luopan-cancellation-report.mjs'
import { monitorFromSnapshot } from '../../../tools/uat/live-report-collector.mjs'

const url = 'http://bj.chinapms.com:8880/pms-web/room_order/room_order_search.do'
const businessDate = '2026-12-15'
const scope = {
  tenantId:'test-tenant', hotelId:'test-hotel', sourceScopeFingerprint:'1234567890abcdef',
  hotelValue:'internal-hotel-code', secretKey:'test-only-secret-for-luopan',
  businessDate, observedAt:businessDate+'T13:03:25+08:00',
  verifyScope:async()=>true,
}
const event = n => ({
  orderId:'private-id-'+n, eventId:'CREATED:private-id-'+n,
  occurredAt:businessDate+'T12:00:00+08:00', kind:'CREATED',
})
test('creation enrichments require a unique order/minute/stay match and never copy booked nights to cancellations',()=>{
  const booked = {...event(1),arrival:'2026-12-31',departure:'2027-01-02'}
  const cancelled = {...booked,kind:'CANCELLED',channel:'UNKNOWN'}
  const input = [booked,cancelled,{...cancelled,channel:'MEITUAN'},event(2)]
  const item = {orderId:booked.orderId,createdMinute:'2026-12-15T12:00',
    arrival:booked.arrival,departure:booked.departure,quantity:2,channel:'CTRIP'}
  const out = applyLuopanCreationDetails(input,[item])
  assert.deepEqual(out.map(e=>[e.channel,e.roomNights]),[
    ['CTRIP',4],['CTRIP',undefined],['MEITUAN',undefined],[undefined,undefined],
  ])
  for (const items of [
    [],[item,item],[{...item,orderId:'unrelated'}],[{...item,createdMinute:'2026-12-15T12:01'}],
    [{...item,arrival:'2027-01-01'}],[{...item,departure:'2027-01-03'}],
  ]) assert.deepEqual(applyLuopanCreationDetails(input,items),input)
  for (const quantity of [0,null,1.2,-1,999999]) {
    assert.equal(applyLuopanCreationDetails(input,[{...item,quantity}])[0].roomNights,null)
  }
  assert.equal(applyLuopanCreationDetails([{...booked,departure:booked.arrival}],
    [{...item,departure:item.arrival}])[0].roomNights,null)
})
const collect = (change, extra={}) => {
  let calls = 0
  const page = {
    goto:async actual=>assert.equal(actual,url),
    url:()=>url,
    evaluate:async(_, {kind, number})=>{
      assert.equal(kind,'CREATED')
      const result = {
        kind, number, total:3, pageSize:2, rows:number===1?[event(1), event(2)]:[event(3)],
        hotelValue:scope.hotelValue, from:businessDate, through:businessDate,
      }
      return change(result, ++calls)
    },
  }
  return collectLuopanOrderEvents({ ...scope, page, ...extra })
}

test('rebuilding a Luopan delivery monitor excludes the auxiliary pilot’s source and order details',()=>{
  const saved={
    sourceSystem:'LUOPAN_CLOUD', completeness:'COMPLETE', businessDate, observedAt:scope.observedAt,
    physicalInventory:[], overview:{roomCount:10,roomNights:2,availableRooms:8},
    sources:[{sourceCode:'LUOPAN_ROOM_FORECAST',completeness:'COMPLETE'},
      {sourceCode:'LUOPAN_ORDER_EVENTS',completeness:'PARTIAL'}],
    luopanOrderEvents:{events:[{orderKey:'private-pilot-order'}]},
  }
  const monitor=monitorFromSnapshot(saved,{hotelId:scope.hotelId,tenantId:scope.tenantId})
  assert.equal(monitor.completeness,'COMPLETE')
  assert.deepEqual(monitor.sources.map(x=>x.sourceCode),['LUOPAN_ROOM_FORECAST'])
  assert.equal(saved.sources.length,2)
  assert.doesNotMatch(JSON.stringify(monitor),/private-pilot-order/)
})

test('Luopan reads verified creation pages, checks the first page again and omits post-cutoff orders',async()=>{
  const pages=[]
  const { report }=await collect(result=>{
    pages.push(result.number)
    if (result.number===2) result.rows[0].occurredAt=businessDate+'T13:03:26+08:00'
    return result
  })
  assert.deepEqual(pages,[1,2,1])
  assert.deepEqual(report.coveredKinds,['CREATED'])
  assert.equal(report.events.length,2)
  assert.equal(report.events[0].roomNights,null)
  assert.equal(report.events[0].channel,'UNKNOWN')
  assert.doesNotMatch(JSON.stringify(report),/private-id|internal-hotel-code|secret/)
})

test('Luopan refuses mismatched scope, stale dates, incomplete or unstable pagination and provider error details',async()=>{
  for (const invalid of [
    {hotelValue:'other'}, {through:'2026-12-14'}, {from:'2026-12-14'},
    {number:1}, {total:4}, {pageSize:1}, {rows:[]}, {rows:[event(1)]},
    {rows:[{...event(3), occurredAt:'2026-12-14T12:00:00+08:00'}]},
    {rows:[{...event(3), occurredAt:'2026-12-15T12:00+08:00'}]},
  ]) {
    const result=await collect(row=>row.number===2 ? {...row,...invalid} : row)
    assert.equal(result.report,null)
  }
  assert.equal((await collect((r,n)=>n===3 ? {...r,rows:[event(4),event(5)]}:r)).report,null)
  assert.equal((await collect(r=>({...r,total:10001}))).report,null)
  let checks=0
  assert.equal((await collect(r=>r, {verifyScope:async()=>++checks===1})).report,null)
  const failure=await collect(()=>{ throw Error('sensitive input') })
  assert.deepEqual(failure,{report:null,errorCode:'LUOPAN_ORDER_EVENTS_UNVERIFIED'})
  const zero=await collect(r=>({...r,total:0,rows:[]}))
  assert.equal(zero.report.totalRows,0)
  assert.deepEqual(zero.report.coveredKinds,['CREATED'])
})

test('offline Luopan order form selects the creation date only, includes cancelled orders and rejects unexpected filters',
  {skip:!process.env.OPS_BROWSER_EXECUTABLE},async t=>{
    const {chromium}=createRequire(new URL('../../../tools/uat/package.json',import.meta.url))(
      process.env.UAT_PLAYWRIGHT_MODULE ?? 'playwright')
    const browser=await chromium.launch({executablePath:process.env.OPS_BROWSER_EXECUTABLE,headless:true})
    t.after(()=>browser.close())
    const page=await browser.newPage({offline:true})
    const posts=[]
    let extra=''
    await page.route('**/*',async route=>{
      const req=route.request()
      if (req.url()!==url) return route.abort()
      const post=req.method()==='POST'
      if (post) posts.push(new URLSearchParams(req.postData()))
      const date=post ? businessDate : ''
      const body='<form action="/pms-web/room_order/room_order_search.do" method="post">'
        +'<input name="hotel_id" value="'+scope.hotelValue+'"><input name="pageSize" value="10"><input name="pageNo" value="1">'
        +'<input name="start_create_date" value="'+date+'"><input name="end_create_date" value="'+date+'">'
        +(post ? extra : '<input name="order_status_list" value="cancelled"><input name="living_date" value="2026-12-14">')+'</form>'
        +'<table><tr><th>订单号</th><th>入住人</th><th>状态</th><th>创建时间</th></tr>'
        +'<tr><td><a href="/pms-web/room_order/order_detail.do?id=internal-order">123</a></td>'
        +'<td>合成住客</td><td>已取消</td><td>2026-12-15 12:34:56</td></tr></table><span>共1页，1条记录</span>'
      return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body})
    })
    const result=await collectLuopanOrderEvents({...scope,page})
    assert.equal(posts.length,1)
    assert.equal(posts[0].get('start_create_date'),businessDate)
    assert.equal(posts[0].get('end_create_date'),businessDate)
    assert.equal(posts[0].has('order_status_list'),false)
    assert.equal(posts[0].get('living_date'),'')
    assert.deepEqual(result.report.coveredKinds,['CREATED'])
    assert.equal(result.report.events[0].occurredAt,'2026-12-15T12:34:56+08:00')
    assert.doesNotMatch(JSON.stringify(result),/合成住客|internal-order/)
    extra='<input name="order_status_list" value="hidden-filter">'
    assert.equal((await collectLuopanOrderEvents({...scope,page})).report,null)
  })

const reportUrl = 'http://bj.chinapms.com:8880/pms-web/report/index.do'
const formAction = 'http://bj.chinapms.com:8880/pms-web/report/show_report.do'
const reportName = 'norder/general_order_fails_2.rptdesign'
const title = '所有失败订单总览(按取消日期搜索)'
const createsTitle = '散客预订创建时间段报表'
const createsName = 'norder/order_creates.rptdesign'
const createsHeaders = ['订单号','创建时间','预抵日期','预离日期','房型(数量)','预付款','预订人','手机号','客源','来源','状态','操作员']
const headers = ['订单号','类型','创建时间','销售','预抵日期','预离日期','描述','联系人','业务来源','客源','取消时间','创建人','状态','备注']
const cancellation = ['818181','客房订单','12-14 13:40','','','','','合成住客','携程','','12-15 12:47','','取消','private']
const xmlFor = (rows,total=rows.length,creation=false)=>{
  const all = [[],[creation?createsTitle:title],['','','营业日',creation?businessDate+' 至 '+businessDate:businessDate],
    [],creation?createsHeaders:headers,...rows,['合计',total],['','1','/','1','']]
  return '<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet><Table>'
    +all.map(row=>'<Row>'+row.map(c=>'<Cell><Data>'+c+'</Data></Cell>').join('')+'</Row>').join('')
    +'</Table></Worksheet></Workbook>'
}

test('offline cancellation XLS counts events by cancellation minute, includes old bookings and checks scope, headers and totals',
  {skip:!process.env.OPS_BROWSER_EXECUTABLE},async t=>{
    const {chromium}=createRequire(new URL('../../../tools/uat/package.json',import.meta.url))(
      process.env.UAT_PLAYWRIGHT_MODULE ?? 'playwright')
    const browser=await chromium.launch({executablePath:process.env.OPS_BROWSER_EXECUTABLE,headless:true})
    t.after(()=>browser.close())
    const tab=await browser.newPage({offline:true})
    const parameters=new URLSearchParams({
      __report:'pms-report/'+reportName,__format:'xls',today_date:businessDate,hotel_id:scope.hotelValue,
    })
    const endpoint='http://report.chinapms.com:8081/report/run?'+parameters
    const createsEndpoint='http://report.chinapms.com:8081/report/run?'+new URLSearchParams({
      __report:'pms-report/'+createsName,__format:'xls',start_date:businessDate,end_date:businessDate,hotel_id:scope.hotelValue,
    })
    let frame=endpoint
    const posts=[]
    await tab.route('**/*',async route=>{
      const req=route.request()
      let body
      if (req.url()===url) {
        const date=req.method()==='POST'?businessDate:''
        body='<form action="/pms-web/room_order/room_order_search.do" method="post">'
          +'<input name="hotel_id" value="'+scope.hotelValue+'"><input name="pageSize" value="10"><input name="pageNo" value="1">'
          +'<input name="start_create_date" value="'+date+'"><input name="end_create_date" value="'+date+'"></form>'
          +'<table><tr><th>订单号</th><th>创建时间</th><th>预抵日期</th><th>离店日期</th></tr>'
          +'<tr><td><a href="/pms-web/room_order/order_detail.do?id=internal-order">817171</a></td>'
          +'<td>2026-12-15 12:47:15</td><td>2026-12-31</td><td>2027-01-02</td></tr></table><span>共1页，1条记录</span>'
      } else if (req.url()===reportUrl && req.method()==='GET') {
        body='<ul><li><a>预订 4</a></li></ul><table><tr><td>'+title+'</td><td>下载</td></tr>'
          +'<tr><td>'+createsTitle+'</td><td id="create">下载</td></tr></table>'
          +'<form method="post" action="'+formAction+'"><select name="hotel_id"><option value="'+scope.hotelValue+'">Test</option></select>'
          +'<input name="today_date" value="2026-11-10"><input name="report_file_name" value="'+reportName+'">'
          +'<input name="doc_type" value="xls"></form>'
          +'<script>document.getElementById("create").onclick=()=>{const f=document.forms[0];'
          +'f.report_file_name.value="'+createsName+'";f.today_date.name="start_date";'
          +'const end=document.createElement("input");end.name="end_date";f.append(end)}</script>'
      } else if (req.url()===formAction && req.method()==='POST') {
        posts.push(new URLSearchParams(req.postData()))
        const src=posts.at(-1).get('report_file_name')===createsName?createsEndpoint:frame
        body='<iframe src="'+src.replaceAll('&','&amp;')+'"></iframe>'
      } else return route.abort()
      return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body})
    })
    let xml=xmlFor([cancellation,cancellation.map(c=>c==='取消'?'NoShow':c)])
    let createsXml=xmlFor([['817171','12-15 12:47','12-31','01-02','合成双床房(2)','','合成住客','','','携程','','']],1,true)
    let downloads=0,disposed=0
    const page=Object.fromEntries(['goto','locator','url','getByText','evaluate'].map(k=>[k,tab[k].bind(tab)]))
    page.request={get:async (href,options)=>{
      downloads++
      assert.ok([endpoint,createsEndpoint].includes(href))
      assert.equal(options.maxRedirects,0)
      return {status:()=>200,headers:()=>({'content-type':'application/vnd.ms-excel'}),
        body:async()=>Buffer.from(href===createsEndpoint?createsXml:xml),dispose:async()=>{disposed++}}
    }}
    const read=()=>readLuopanCancellations({...scope,page,deadline:Date.now()+15000})
    const result=await read()
    assert.equal(posts[0].get('today_date'),businessDate)
    assert.equal(posts[0].get('hotel_id'),scope.hotelValue)
    assert.equal(result.length,1)
    assert.equal(result[0].occurredAt,'2026-12-15T12:47:00+08:00')
    assert.equal(result[0].timePrecision,'MINUTE')
    assert.equal(result[0].channel,'CTRIP')
    assert.doesNotMatch(JSON.stringify(result),/合成住客|private/)
    for (const [start,end,description,expected] of [
      ['2026-12-31','2027-01-02','2间豪华·双床房',4],
      ['2026-12-15','2026-12-16','1间普通房',1],
      ['2026-12-14','2026-12-16','1间普通房',null],
      ['2026-12-15','2026-12-16','1间大床房、2间双床房',null],
      ['2026-12-15','2026-12-15','1间大床房',null],
      ['2027-02-29','2027-03-02','1间大床房',null],
    ]) {
      xml=xmlFor([[...cancellation.slice(0,4),start,end,description,...cancellation.slice(7)]])
      const [cancel]=await read()
      assert.equal(cancel.roomNights,expected)
      assert.equal(cancel.kind,'CANCELLED')
    }
    xml=xmlFor([cancellation,cancellation.map(c=>c==='818181'?'817171':c)])
    const all=(await collectLuopanOrderEvents({...scope,page})).report
    assert.deepEqual(all.coveredKinds,['CREATED','CANCELLED'])
    assert.equal(all.timePrecision,'MINUTE')
    assert.equal(all.events.length,3)
    const created=all.events.find(e=>e.kind==='CREATED')
    assert.equal(created.roomNights,4)
    assert.equal(created.channel,'CTRIP')
    assert.ok(all.events.filter(e=>e.kind==='CANCELLED').every(e=>e.roomNights===null))
    assert.equal(posts.at(-1).get('start_date'),businessDate)
    assert.equal(posts.at(-1).get('end_date'),businessDate)
    assert.equal(all.events.filter(e=>e.orderKey===created.orderKey).length,2)
    assert.doesNotMatch(JSON.stringify(all),/合成住客|internal-order|private|817171|818181/)
    createsXml=createsXml.replace('房型(数量)','备注')
    xml=xmlFor([])
    assert.deepEqual(await read(),[])
    const zero=(await collectLuopanOrderEvents({...scope,page})).report
    assert.deepEqual(zero.coveredKinds,['CREATED','CANCELLED'])
    assert.equal(zero.timePrecision,'MINUTE')
    assert.equal(zero.events.length,1)
    assert.equal(zero.events[0].roomNights,null)
    for (xml of [
      xmlFor([cancellation],2),xmlFor([cancellation,cancellation]),
      xmlFor([cancellation]).replace('订单号','渠道订单号'),
      xmlFor([cancellation]).replace('12-15 12:47','12-14 12:47'),
      xmlFor([cancellation]).replace('>取消<','>待确认<'),
      xmlFor([cancellation]).replace('>/</Data></Cell><Cell><Data>1<','>/</Data></Cell><Cell><Data>2<'),
      xmlFor([cancellation]).replace(businessDate,'2026-12-14'),
    ]) await assert.rejects(read)
    assert.equal(disposed,downloads)
    const before=downloads
    for (frame of [
      endpoint.replace('report.chinapms.com','foreign.invalid'),
      endpoint.replace('xls','pdf'),endpoint.replace(scope.hotelValue,'other'),endpoint+'&hotel_id=other',
    ]) await assert.rejects(read)
    assert.equal(downloads,before)
  })
