const catalog = 'http://bj.chinapms.com:8880/pms-web/report/index.do'
const cancellation = {
  title:'所有失败订单总览(按取消日期搜索)', reportName:'norder/general_order_fails_2.rptdesign',
  dateFields:['today_date'],
}
const creation = {
  title:'散客预订创建时间段报表', reportName:'norder/order_creates.rptdesign',
  dateFields:['start_date','end_date'],
}
const invalid = () => { throw Error('LUOPAN_ORDER_REPORT_UNVERIFIED') }

// The official download dialog generates one authorized report URL. Do not
// construct or reuse access parameters independently of that dialog.
async function downloadUrl({ catalog, businessDate, hotelValue, reportName, dateFields, timeout }) {
  const fail = () => { throw Error('LUOPAN_REPORT_FORM_INVALID') }
  const endpoint = location.origin + '/pms-web/report/show_report.do'
  const forms = [...document.forms].filter(f => f.method === 'post' && f.action === endpoint)
  if (location.href !== catalog || forms.length !== 1) fail()
  const form = forms[0]
  const data = new URLSearchParams(new FormData(form))
  for (const k of ['hotel_id', ...dateFields, 'report_file_name', 'doc_type']) {
    if (data.getAll(k).length !== 1) fail()
  }
  const options = [...form.querySelector('select[name=hotel_id]').options]
  if (options.filter(o => o.value === hotelValue).length !== 1
    || data.get('doc_type') !== 'xls' || data.get('report_file_name') !== reportName) fail()
  for (const key of dateFields) data.set(key, businessDate)
  data.set('hotel_id', hotelValue)
  const response = await fetch(endpoint, {
    method:'POST', body:data, mode:'same-origin', credentials:'same-origin',
    redirect:'error', cache:'no-store', signal:AbortSignal.timeout(timeout),
  })
  if (!response.ok || response.url !== endpoint
    || !response.headers.get('content-type')?.includes('text/html')) fail()
  const doc = new DOMParser().parseFromString(await response.text(), 'text/html')
  const frames = [...doc.querySelectorAll('iframe[src]')]
  if (frames.length !== 1) fail()
  return new URL(frames[0].getAttribute('src'), endpoint).href
}

// The native XLS is XML Spreadsheet 2003. Physical cell indexes are merged;
// use the sequence of Cell elements and compare every header before projecting.
function reportRows({ xml, businessDate, creations }) {
  const fail = () => { throw Error('LUOPAN_REPORT_XML_INVALID') }
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) fail()
  const doc = new DOMParser().parseFromString(xml,'application/xml')
  const all = (node,tag) => [...node.getElementsByTagNameNS('*',tag)]
  if (doc.documentElement.localName !== 'Workbook' || all(doc,'parsererror').length
    || all(doc,'Worksheet').length !== 1) fail()
  const rows = all(doc,'Row').map(r => all(r,'Cell').map(c => c.textContent.trim()))
  const headers = creations
    ? ['订单号','创建时间','预抵日期','预离日期','房型(数量)','预付款','预订人','手机号','客源','来源','状态','操作员']
    : ['订单号','类型','创建时间','销售','预抵日期','预离日期','描述','联系人','业务来源','客源','取消时间','创建人','状态','备注']
  if (creations) {
    const dates = rows[2]?.[3]?.match(/\d{4}-\d\d-\d\d/g)
    if (!rows[1]?.[0]?.includes('预订创建时间段') || dates?.length !== 2
      || dates.some(date => date !== businessDate)) fail()
  } else if (!rows[1]?.[0]?.includes('按取消日期搜索') || rows[2]?.[2] !== '营业日'
    || rows[2]?.[3] !== businessDate) fail()
  if (rows[4]?.length !== headers.length || !headers.every((v,i) => rows[4][i] === v)) fail()
  const totals = rows.filter(r => r[0] === '合计')
  if (totals.length !== 1 || !/^\d{1,5}$/.test(totals[0][1])) fail()
  const end = rows.indexOf(totals[0])
  const total = Number(totals[0][1])
  const footer = rows.slice(end+1).filter(r => r.some(Boolean))
  const pages = footer[0]?.filter(Boolean)
  if (total !== end - 5 || total > 10000 || footer.length !== 1
    || pages.length !== 3 || pages[0] !== '1' || pages[1] !== '/' || pages[2] !== '1') fail()
  const channels = new Map([
    ['携程','CTRIP'],['美团','MEITUAN'],['飞猪','FEIZHU'],['去哪儿','QUNAR'],
    ['抖音','DOUYIN'],['前台','FRONT_DESK'],['前台电话','FRONT_DESK'],
  ])
  const seen = new Set()
  const result = []
  const validDay = date => /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date))
    && new Date(date).toISOString().slice(0,10) === date
  for (const row of rows.slice(5,end)) {
    if (row.length !== headers.length || !/^\d{1,24}$/.test(row[0])) fail()
    if (creations) {
      const minute = /^(?:(\d{4})-)?(\d\d-\d\d) ((?:[01]\d|2[0-3]):[0-5]\d)$/.exec(row[1])
      const stayDate = value => /^(?:\d{4}-)?\d\d-\d\d$/.test(value) ? value : null
      const units = /^[^()（）\r\n]+\(([1-9]\d{0,3})\)$/.exec(row[4])
      result.push({
        orderId:row[0], channel:channels.get(row[9]) ?? 'UNKNOWN',
        createdMinute:minute && minute[2] === businessDate.slice(5)
          && (!minute[1] || minute[1] === businessDate.slice(0,4)) ? businessDate+'T'+minute[3] : null,
        arrival:stayDate(row[2]), departure:stayDate(row[3]), quantity:units ? Number(units[1]) : null,
      })
      continue
    }
    // Failed orders also include no-shows. Unknown outcomes invalidate coverage.
    if (/^(?:no\s*show|未到)$/i.test(row[12])) continue
    if (row[12] !== '取消' || row[1] !== '客房订单'
      || row[10].slice(0,5) !== businessDate.slice(5)
      || !/^\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d$/.test(row[10])) fail()
    const orderId = row[0]
    const occurredAt = businessDate + 'T' + row[10].slice(6) + ':00+08:00'
    const eventId = 'CANCELLED:' + orderId + ':' + occurredAt
    if (seen.has(eventId)) fail()
    seen.add(eventId)
    // Use the cancelled reservation itself, including reservations created
    // earlier. A mixed description, day-use stay or late cancellation does
    // not prove how many nights were cancelled. Never infer released stock.
    const units = /^([1-9]\d{0,3})间[^\d,，;；、+\/\r\n]+$/u.exec(row[6])
    const nights = units && validDay(row[4]) && validDay(row[5])
      && row[4] >= businessDate && row[5] > row[4]
      ? Number(units[1]) * ((Date.parse(row[5])-Date.parse(row[4])) / 86400000) : null
    result.push({
      orderId, eventId, kind:'CANCELLED', occurredAt, timePrecision:'MINUTE',
      roomNights:Number.isSafeInteger(nights) && nights > 0 && nights <= 1000000 ? nights : null,
      channel:channels.get(row[8]) ?? 'UNKNOWN',
    })
  }
  return result
}

async function readReport({page, businessDate, hotelValue, deadline}, contract) {
  const {reportName,title,dateFields} = contract
  const budget = max => {
    const remaining = deadline - Date.now()
    if (remaining <= 0) invalid()
    return Math.min(max, remaining)
  }
  await page.goto(catalog, {waitUntil:'domcontentloaded', timeout:budget(8000)})
  if (page.url() !== catalog) invalid()
  const tab = page.locator('li > a').filter({hasText:/预订\s*\d+/,visible:true})
  await tab.click({timeout:budget(4000)})
  const row = page.getByText(title,{exact:true}).locator('xpath=ancestor::tr[1]')
  await row.getByText('下载',{exact:true}).click({timeout:budget(4000)})
  await page.locator('form[action*="show_report.do"] select[name="hotel_id"]')
    .waitFor({state:'attached',timeout:budget(4000)})
  const src = await page.evaluate(downloadUrl, {
    catalog, businessDate, hotelValue, reportName, dateFields, timeout:budget(7000),
  })
  const url = new URL(src)
  if (url.origin !== 'http://report.chinapms.com:8081' || url.pathname !== '/report/run'
    || url.username || url.password || url.hash) invalid()
  const expected = {__report:'pms-report/'+reportName,__format:'xls',hotel_id:hotelValue}
  for (const key of dateFields) expected[key] = businessDate
  for (const [name,value] of Object.entries(expected)) {
    if (url.searchParams.getAll(name).length !== 1 || url.searchParams.get(name) !== value) invalid()
  }
  const stream = await page.request.get(url.href,{maxRedirects:0,timeout:budget(12000)})
  try {
    if (stream.status() !== 200 || !/^application\/vnd\.ms-excel(?:;|$)/i.test(stream.headers()['content-type'])) invalid()
    const bytes = await stream.body()
    if (!bytes.length || bytes.length > 5*1024*1024) invalid()
    const xml = new TextDecoder('utf-8',{fatal:true}).decode(bytes)
    return await page.evaluate(reportRows, {xml,businessDate,creations:contract===creation})
  } finally {
    await stream.dispose()
  }
}

export async function readLuopanCancellations(options) {
  const events = await readReport(options,cancellation)
  return events.filter(e => Date.parse(e.occurredAt) <= Date.parse(options.observedAt))
}

export const readLuopanCreationDetails = options => readReport(options,creation)
