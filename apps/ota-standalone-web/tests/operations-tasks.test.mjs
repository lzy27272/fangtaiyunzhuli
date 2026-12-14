import assert from 'node:assert/strict'
import test from 'node:test'
import { actOnTask, handleTaskMessage, runTasks } from '../../../tools/uat/operations/tasks.mjs'

const now = Date.parse('2026-12-15T15:00:00+08:00')
const when = minutes => now + minutes * 60_000
const stamp = minutes => new Date(when(minutes)).toISOString()
const hotel = { hotelId:'idA', hotelCode:'009', hotelName:'示例店' }
const config = { enabled:true, alerts:true,
  owners:{ ota:['alice','alice'], manager:'bob', backup:'backup', area:'area', night:'night', frontDesk:'desk', group:'hq', repair:'repair' } }
const risk = (t=0, extra={}) => ({ key:'MEITUAN:CLOSED:2026-12-15:T1', kind:'CLOSED', roomType:'大床',
  platform:'MEITUAN', level:'P1', status:'RISK', stayDate:'2026-12-15', title:'主力房关闭',
  evidence:'平台停售，PMS 可售 8 间', action:'核对开关及库存同步', observedAt:stamp(t), ...extra })
const tick = (state, t, signals=[], settings={}, store=hotel) =>
  runTasks(state, { ...store, now:when(t), config:{...config,...settings}, signals })
const act = (state, t, action, extra={}) => actOnTask(state,
  { hotelId:hotel.hotelId, actorId:'alice', now:when(t), taskId:'001', action, ...extra })

test('only fresh confirmed P1/P2 incidents create tasks; preview works with notices disabled', () => {
  const state={}
  assert.equal(tick(state,0,[risk(-61),risk(1),risk(0,{level:'P3'}),risk(0,{status:'UNKNOWN'}),
    risk(0,{status:'OK'}),risk(0,{complete:false}),risk(0,{key:'token=example'})]).tasks.length,0)
  assert.equal(tick(state,0,[risk()],{enabled:false}).tasks.length,0)
  assert.equal(tick(state,0,[risk()],{disabledPlatforms:['MEITUAN']}).tasks.length,0)
  const initial=tick(state,0,[risk()],{alerts:false})
  assert.equal(initial.notifications.length,0)
  assert.equal(initial.tasks.length,1)
  assert.equal(initial.tasks[0].status,'PENDING')
  assert.equal(tick(state,1).notifications.length,0)
  assert.throws(()=>tick(state,1,[],{}, {hotelId:'idB'}), /FORBIDDEN/)
})

test('dedup, SLA, 15-minute targeted checks and escalation to backup, area and group survive restart', () => {
  let state={}
  const first=tick(state,0,[risk(),risk()])
  assert.equal(first.tasks.length,1)
  assert.equal(first.notifications.length,1)
  assert.deepEqual(first.notifications[0].recipients,['alice','bob','area'])
  assert.match(first.notifications[0].text,/15:10.*15:30/)
  assert.match(first.notifications[0].text,/15:15 复查/)
  state = JSON.parse(JSON.stringify(state))
  assert.equal(tick(state,9).notifications.length,0)
  const late=tick(state,10).notifications[0]
  assert.equal(late.stage,'ACK_OVERDUE')
  assert.ok(late.recipients.includes('backup'))
  assert.equal(tick(state,10).notifications.length,0)
  assert.deepEqual(tick(state,15).rechecks,[{hotelId:'idA', taskId:'001', kind:'CLOSED', platform:'MEITUAN',
    key:risk().key, stayDate:'2026-12-15', roomType:'大床'}])
  assert.equal(tick(state,15).rechecks.length,0)
  const over=tick(state,30,[risk(30)])
  assert.equal(over.tasks[0].status,'PENDING')
  assert.equal(over.tasks[0].overdue,true)
  assert.equal(over.notifications[0].stage,'OVERDUE')
  assert.equal(tick(state,59).notifications.length,0)
  const escalation=tick(state,60).notifications[0]
  assert.equal(escalation.stage,'GROUP')
  assert.ok(escalation.recipients.includes('hq'))
  assert.equal(tick(state,61).notifications.length,0)
  assert.equal(tick(state,62,[risk(62,{roomType:'双床'}),risk(62,{stayDate:'2026-12-16'}),
    risk(62,{platform:'CTRIP'})]).tasks.length,4)
})

test('quiet hours route only emergency inventory issues to night duty, others defer until morning', () => {
  const state={}
  const alerts=tick(state,480,[risk(480),risk(480,{kind:'OVERSOLD'}),risk(480,{kind:'ALL_CLOSED'})])
  assert.equal(alerts.notifications.length,2)
  for(const n of alerts.notifications) assert.deepEqual(n.recipients,['night'])
  assert.equal(state.tasks[1].acceptDueAt,stamp(485))
  assert.equal(state.tasks[1].handleDueAt,stamp(495))
  assert.equal(tick(state,485).rechecks.length,2)
  assert.throws(()=>act(state,486,'EXCEPTION',{taskId:'002',admin:true,note:'保留销售策略'}),/FORBIDDEN/)
  assert.equal(tick(state,1079).notifications.some(n=>n.taskId==='001'),false)
  const release=tick(state,1080).notifications
  assert.equal(release.length,1)
  assert.equal(release[0].stage,'MORNING')
  assert.equal(release[0].taskId,'001')
  assert.equal(tick(state,1081).notifications.length,0)
})

test('handling needs a concrete measure and new evidence; stale data transfers to repair without closure', () => {
  const state={}
  tick(state,0,[risk()])
  assert.throws(()=>act(state,1,'HANDLED',{note:'已复查库存同步'}),/CONFLICT/)
  act(state,1,'ACCEPT')
  act(state,1,'ACCEPT')
  assert.equal(state.tasks[0].events.length,2)
  assert.throws(()=>act(state,2,'ACCEPT',{actorId:'other'}),/CONFLICT/)
  assert.throws(()=>act(state,2,'HANDLED',{actorId:'other',note:'已复查库存同步'}),/FORBIDDEN/)
  for(const note of ['', '已处理', '处理完毕', '具体措施', '账号 1234', 'cookie=private', '住客信息', '13800001111']) {
    assert.throws(()=>act(state,2,'HANDLED',{note}),/NOTE_REQUIRED/)
  }
  const task=act(state,3,'HANDLED',{note:'已复查库存同步'})
  assert.equal(task.status,'RECHECK')
  assert.equal(task.handledAt,stamp(3))
  assert.equal(tick(state,3).rechecks.length,1)
  const stale=tick(state,4,[risk(2,{status:'OK'})])
  assert.equal(task.status,'WAITING_DATA')
  assert.ok(stale.notifications[0].recipients.includes('repair'))
  assert.equal(tick(state,5,[risk(5,{status:'UNKNOWN'})]).notifications.length,0)
  tick(state,6,[risk(6)])
  assert.equal(task.status,'IN_PROGRESS')
  act(state,7,'HANDLED',{note:'已修复库存配置'})
  assert.equal(task.handledAt,stamp(3))
  assert.equal(task.lastActionAt,stamp(7))
  tick(state,7,[risk(7,{status:'OK'})])
  assert.equal(task.status,'WAITING_DATA')
  const success=tick(state,8,[risk(8,{status:'OK',evidence:'平台已恢复可售'})])
  assert.equal(task.status,'RECOVERED')
  assert.equal(success.notifications[0].stage,'RECOVERED')
  assert.equal(tick(state,9,[risk(1)]).notifications.length,0)
  const again=tick(state,10,[risk(10)])
  assert.equal(again.notifications[0].stage,'REOPENED')
  assert.equal(again.tasks.length,1)
  assert.equal(task.id,'001')
  assert.equal(task.recurrences,1)
  assert.equal(task.handledAt,null)
  assert.ok(task.events.some(e=>e.type==='RECOVERED'))
  assert.ok(!JSON.stringify(task).includes('alice'))
})

test('trend closure needs two consecutive valid periods; duplicates and a missing period do not qualify', () => {
  const state={}
  const sample=(t,status='OK',extra={})=>risk(t,{kind:'CONVERSION',key:'PAY_ORDER_CNT_UV.value',level:'P2',status,...extra})
  const task=tick(state,0,[sample(0,'RISK')]).tasks[0]
  assert.equal(task.acceptDueAt,stamp(30))
  assert.equal(task.handleDueAt,stamp(120))
  act(state,4,'ACCEPT')
  act(state,6,'HANDLED',{note:'已调整早餐套餐'})
  tick(state,120,[sample(120)])
  assert.equal(task.status,'OBSERVING')
  tick(state,121,[sample(120),sample(121)])
  assert.equal(task.recoveryCount,1)
  tick(state,240,[sample(240,'UNKNOWN')])
  assert.equal(task.status,'WAITING_DATA')
  tick(state,360,[sample(360)])
  tick(state,600,[sample(600)])
  assert.equal(task.status,'OBSERVING')
  tick(state,720,[sample(720)])
  assert.equal(task.status,'RECOVERED')
  assert.equal(task.recoveryCount,2)
})

test('authentication requires a valid report and masks all credentials, payment or guest identifiers', () => {
  const state={}
  const auth=(t,extra)=>risk(t,{kind:'AUTH',platform:'PMS',evidence:'token=private',title:'https://example.test',
    action:'密码凭证',...extra})
  const start=tick(state,0,[auth(0)])
  assert.equal(start.tasks[0].ownerKey,'repair')
  assert.match(start.notifications[0].text,/修复009/)
  assert.doesNotMatch(JSON.stringify(start),/token|private|example|密码/)
  tick(state,1,[auth(1,{status:'OK',complete:false})])
  assert.equal(state.tasks[0].status,'WAITING_DATA')
  tick(state,2,[auth(2,{status:'OK',complete:true})])
  assert.equal(state.tasks[0].status,'RECOVERED')
})

test('only material deterioration sends new evidence; extension needs independent approval; exceptions expire', () => {
  const state={}
  tick(state,0,[risk(0,{level:'P2'})])
  assert.equal(tick(state,1,[risk(1,{level:'P2',evidence:'PMS 可售 7 间'})]).notifications.length,0)
  assert.equal(tick(state,2,[risk(2,{level:'P2',evidence:'变化已核实',worsened:true})]).notifications[0].stage,'EVIDENCE')
  assert.equal(tick(state,3,[risk(3)]).notifications[0].stage,'ESCALATED')
  const task=act(state,4,'EXTEND')
  assert.equal(task.handleDueAt,stamp(30))
  assert.throws(()=>act(state,5,'APPROVE'),/FORBIDDEN/)
  assert.throws(()=>act(state,5,'APPROVE',{admin:true}),/FORBIDDEN/)
  act(state,6,'APPROVE',{admin:true,actorId:'manager'})
  assert.equal(task.handleDueAt,stamp(60))
  assert.throws(()=>act(state,7,'EXTEND'),/CONFLICT/)
  assert.throws(()=>act(state,7,'EXCEPTION',{note:'临时控房安排'}),/FORBIDDEN/)
  act(state,7,'EXCEPTION',{admin:true,note:'临时控房安排'})
  assert.equal(tick(state,66,[risk(66,{status:'OK'})]).notifications.length,0)
  assert.equal(task.status,'EXCEPTION')
  assert.equal(tick(state,67).rechecks.length,1)
  assert.equal(task.status,'RECHECK')
  assert.ok(task.events.some(e=>e.type==='RESUME'))
})

test('WeCom private actions validate scope each time, isolate stores and require unambiguous task numbers', () => {
  const b={ hotelId:'idB',hotelCode:'010',hotelName:'其他门店' }
  const states={idA:{},idB:{}}
  tick(states.idA,0,[risk()])
  tick(states.idB,0,[risk()],{},b)
  const message=(content,authorized=()=>true,body={})=>handleTaskMessage({
    frame:{ body:{ chattype:'single', msgid:'sample', from:{ userid:'alice' }, text:{content}, ...body } },
    hotels:[hotel,b], authorized, getTasks:id=>states[id].tasks, now:when(1),
    act:input=>actOnTask(states[input.hotelId],input),
  })
  assert.equal(message('修复009'),null)
  assert.match(message('我的任务',()=>false),/没有可处理/)
  assert.doesNotMatch(message('我的任务',()=>false),/示例店|009|010/)
  assert.match(message('接单 009-001',()=>true,{chattype:'group'}),/单聊/)
  assert.match(message('任务009'),/009-001/)
  assert.doesNotMatch(message('任务009'),/010-001/)
  assert.match(message('接单 001'),/选择/)
  let valid=true
  assert.match(message('接单 009-001',(_,id)=>{const ok=id==='idA'&&valid;valid=false;return ok}),/没有可处理/)
  assert.equal(states.idA.tasks[0].acceptedAt,null)
  assert.match(message('接单 009-001'),/已接单/)
  const one=(_,id)=>id==='idA'
  assert.match(message('已处理 001',one),/补充脱敏措施/)
  assert.match(message('协助',one),/已登记协助/)
  assert.equal(tick(states.idA,2).notifications[0].stage,'HELP')
  assert.match(message('已处理 已核对库存同步',one),/等待新报表/)
  assert.equal(states.idA.tasks[0].status,'RECHECK')
  assert.equal(states.idB.tasks[0].status,'PENDING')
})
