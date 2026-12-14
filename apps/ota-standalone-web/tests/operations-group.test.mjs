import assert from 'node:assert/strict'
import test from 'node:test'
import { buildGroup } from '../../../tools/uat/operations/group.mjs'
import { at, day, DAY, iso, MIN } from '../../../tools/uat/operations/shared.mjs'

const date='2026-12-15', now=at(date,21.5)
const mark=m=>iso(now+m*MIN)
const store=(code,extra={})=>({hotelId:'hotel-'+code,hotelCode:code,hotelName:'示例店',
  config:{forecast:true,targets:[{date:'2026-12',revenue:31000}]},
  pms:{businessDate:date,observedAt:mark(-4),rooms:10,sold:5,available:5,revenue:500,target:1000,
    forecast:1200,forecastOcc:90,remaining:4,...extra},tasks:[],trend:[],channels:[],days:[],audits:[]})
const audited=(n,extra={})=>({date:day(now+n*DAY),rooms:10,sold:9,revenue:900,target:1000,...extra})
const rows=(count,fn=n=>audited(n))=>Array.from({length:count},(_,i)=>fn(-i-1))
const signal=(id,gap,extra={})=>({id,gap,sourceUpdatedAt:mark(-5),freshness:'FRESH',...extra})
const channel=(platformCode,metrics)=>({platformCode,status:'FRESH',metrics})
const task=(extra={})=>({status:'IN_PROGRESS',level:'P2',title:'主力房关闭',kind:'CLOSED',ownerRole:'运营',
  createdAt:mark(-110),handleDueAt:mark(-80),handledAt:mark(-100),...extra})

test('group uses ratios of sums, preserves surplus offsets separately and deduplicates store scope', () => {
  const a=store('001')
  const b=store('002',{rooms:90,sold:75,available:15,revenue:13500,target:15000,forecast:14200,
    forecastOcc:88.89,remaining:5})
  const input=[a,b,a]
  const original=structuredClone(input)
  const {summary:s,covered,netGap,deficit,focus,rankings,briefs}=buildGroup(input,now)
  assert.deepEqual(input,original)
  assert.equal(covered,2)
  assert.equal(s.rooms,100)
  assert.equal(s.occ,80)
  assert.equal(s.revenue,14000)
  assert.equal(s.adr,175)
  assert.equal(s.revpar,140)
  assert.equal(s.available,20)
  assert.equal(s.completion,87.5)
  assert.equal(s.target,16000)
  assert.equal(s.gap,2000)
  assert.equal(s.forecast,15400)
  assert.equal(s.forecastOcc,89)
  assert.equal(s.forecastAdr,173.03)
  assert.equal(s.forecastRevpar,154)
  assert.equal(s.remaining,9)
  assert.equal(netGap,600)
  assert.equal(deficit,800)
  assert.deepEqual(focus,[b.hotelId])
  assert.equal(rankings.length,6)
  assert.equal(rankings[0].rows[0].hotelId,b.hotelId)
  assert.match(briefs.noon,/净缺口 600 元，未达标店缺口合计 800 元/)
  assert.match(briefs.noon,/002 800 元/)
  assert.equal(buildGroup([a],now).netGap,0)
  assert.equal(buildGroup([a],now).deficit,0)
})

test('exclude old, future and wrong-day PMS; missing goals and forecasts use independent paired cohorts', () => {
  const a=store('001',{target:null}), b=store('002',{forecast:null}),
    stale=store('003',{observedAt:mark(-61)}), future=store('004',{observedAt:mark(5)}),
    past=store('005',{businessDate:'2026-12-14'}), partial=store('006',{rooms:null})
  const g=buildGroup([a,b,stale,future,past,partial],now)
  assert.equal(g.covered,2)
  assert.equal(g.summary.revenue,1000)
  assert.equal(g.summary.completion,50)
  assert.equal(g.summary.gap,500)
  assert.equal(g.summary.forecast,1200)
  assert.equal(g.netGap,null)
  assert.equal(g.deficit,null)
  assert.equal(g.summary.selloutAdr,null)
  assert.match(g.briefs.noon,/2\/6 家，缺数或超时 003、004、005、006，目标待核 001/)
  assert.match(g.briefs.noon,/预测待核 002/)
  const empty=buildGroup([],now)
  assert.equal(empty.summary.revenue,null)
  assert.equal(empty.summary.occ,null)
  assert.equal(empty.summary.forecast,null)
  assert.deepEqual(empty.focus,[])
  assert.doesNotMatch(JSON.stringify(empty.briefs),/NaN|undefined|Infinity/)
})

test('hourly trend retains observed coverage, one latest value per store, room-weighted figures, no interpolation', () => {
  const a=store('001'), b=store('002',{rooms:90})
  a.trend=[{at:iso(at(date,9)),occ:20,revenue:250},
    {at:iso(at(date,15)),occ:30,revenue:350},{at:iso(at(date,15.1)),occ:50,revenue:500,forecast:700,forecastOcc:70},
    {at:iso(at(date)-MIN),occ:66,revenue:99},{at:mark(1),occ:70,revenue:1000}]
  b.trend=[{at:iso(at(date,15.2)),occ:80,revenue:15000,forecast:18000,forecastOcc:90}]
  const {trend,briefs}=buildGroup([a,b],now)
  assert.equal(trend.length,2)
  assert.equal(trend[0].covered,1)
  assert.equal(trend[0].forecast,null)
  assert.equal(trend[1].covered,2)
  assert.equal(trend[1].revenue,15500)
  assert.equal(trend[1].occ,77)
  assert.equal(trend[1].forecastOcc,88)
  assert.equal(trend[1].forecast,18700)
  assert.match(briefs.evening,/较 15 点同店预计房费/)
})

test('market table never mixes platforms or metrics and excludes non-fresh comparisons', () => {
  const [a,b,c,d]=['001','002','003','004'].map(k=>store(k))
  a.channels=[channel('MEITUAN',[signal('EXPOSURE_UV',4),signal('PAY_ORDER_CNT_UV',null,{deterioration:2})])]
  b.channels=[channel('MEITUAN',[signal('EXPOSURE_UV',-20)])]
  c.channels=[channel('CTRIP',[signal('APP_VISITORS',40)]),channel('MEITUAN',[signal('EXPOSURE_UV',8,{freshness:'STALE'})])]
  d.channels=[channel('MEITUAN',[signal('EXPOSURE_UV',33,{sourceUpdatedAt:mark(-31)})])]
  const g=buildGroup([a,b,c,d],now)
  assert.match(g.rankings[3].label,/市场竞争 · 美团 曝光增长差 · 2\/4 家/)
  assert.deepEqual(g.rankings[3].rows.map(r=>r.value),[4,-20])
  assert.match(g.briefs.noon,/正向 1 家，负向 1 家，持平 0 家，无可比样本 2 家/)
  assert.ok(g.focus.includes(b.hotelId))
  a.channels[0].metrics.shift()
  assert.equal(buildGroup([a],now).rankings[3].rows[0].value,-2)
})

test('improvement compares complete prior periods, execution excludes technical delays, focus prioritizes unresolved P1', () => {
  const stores=Array.from({length:7},(_,i)=>store('00'+i,{forecast:900+i}))
  const a=stores[6], b=stores[5]
  a.audits=rows(14,n=>audited(n,{revenue:n<-7?700:900}))
  b.audits=rows(13)
  a.tasks=[task({level:'P1'}),task({kind:'TECHNICAL',handledAt:null}),
    task({handledAt:mark(-75),overdue:true}),task({status:'EXCEPTION',handledAt:null})]
  b.tasks=[task({kind:'AUTH',handledAt:null})]
  const g=buildGroup(stores,now)
  assert.deepEqual(g.rankings[4].rows.map(r=>r.value),[20])
  assert.deepEqual(g.rankings[5].rows.map(r=>r.value),[50])
  assert.equal(g.focus.length,5)
  assert.equal(g.focus[0],a.hotelId)
  assert.match(g.briefs.noon,/主力房关闭/)
})

test('Beijing daily summaries separate yesterday audit, current progress, next-day capacity, and verified action feedback', () => {
  const a=store('001'), b=store('002')
  a.audits=[audited(-1)]
  b.audits=[audited(-2)]
  a.rooms={observedAt:mark(-6),dates:[{date:day(now+DAY),capacity:10,sold:9}]}
  b.rooms={observedAt:mark(-4),dates:[{date:day(now+DAY),capacity:90,sold:41}]}
  a.tasks=[task({status:'RECOVERED',recoveredAt:mark(-10)})]
  const {briefs}=buildGroup([a,b],now)
  assert.match(briefs.morning,/夜审完整 1\/2 家。待补夜审 002。房费 900 元/)
  assert.match(briefs.noon,/当前房费 1000 元/)
  assert.match(briefs.evening,/下午首次处理 1 项，已验证恢复 1 项/)
  assert.match(briefs.evening,/明日预订率 50%，覆盖 2\/2 家/)
  assert.match(briefs.evening,/80% 的门店 001/)
  const cut=Date.parse('2027-01-03T16:01:00Z')
  const periods=buildGroup([],cut).briefs
  assert.match(periods.weekly,/2026-12-28 至 2027-01-03/)
  assert.match(periods.monthly,/2026-12-01 至 2026-12-31/)
})

test('review includes only past period entries, discloses missing audits, forecast error by slot and forward scenarios', () => {
  const a=store('001')
  a.audits=rows(100)
  a.days=[{date:'2026-12-08',hotCount:2,costs:[{platform:'CTRIP',spend:20,net:125}],
    channels:[{platformCode:'CTRIP',metrics:[{id:'APP_VISITORS',gap:-8}]}]},
    {date:'2026-12-15',hotCount:99,costs:[{platform:'CTRIP',spend:30,net:300}]}]
  a.forecasts=[{date:'2026-12-07',hour:15,error:-40},{date:'2026-12-08',hour:15,error:20}]
  const {weekly,monthly}=buildGroup([a],now).briefs
  assert.match(weekly,/2026-12-07 至 2026-12-13/)
  assert.match(weekly,/携程 1 个店日，净贡献 125 元，推广 20 元/)
  assert.match(weekly,/热销关房 2 个房型日/)
  assert.match(weekly,/15 点 30 元（2 次）/)
  assert.match(weekly,/负向 1 家/)
  assert.match(monthly,/2026-11-01 至 2026-11-30/)
  assert.match(monthly,/房费 27000 元/)
  assert.match(monthly,/本月目标与夜审可比 1\/1 家，目标 31000 元，已夜审 12600 元，余 17 天/)
  assert.match(monthly,/月末情景 27900 元 至 27900 元/)
  a.config.holidays=['2026-12-18']
  assert.match(buildGroup([a],now).briefs.monthly,/月末情景 样本不足/)
  a.audits=rows(2)
  assert.match(buildGroup([a],now).briefs.weekly,/待补夜审 001/)
})

test('daily digests retain only the verified current Beijing inspection; older originals never return to live rankings', () => {
  for (const [hour,report] of [[9,'morning'],[15,'noon'],[21,'evening']]) {
    const key=date+'T'+String(hour).padStart(2,'0')
    const start=at(date,hour), sent=start+30*MIN
    const a=store('001',{observedAt:iso(start)}), b=store('002',{observedAt:iso(start)})
    const one=signal('EXPOSURE_UV',-25,{sourceUpdatedAt:iso(start-20*MIN)})
    const two=signal('EXPOSURE_UV',12,{sourceUpdatedAt:iso(start-15*MIN)})
    a.inspection={key,channels:[{platformCode:'MEITUAN',metrics:[one]}]}
    b.inspection={key,channels:[channel('MEITUAN',[two])]}
    a.channels=[channel('MEITUAN',[one])]
    const group=buildGroup([a,b],sent)
    const text=group.briefs[report]
    assert.match(text,/点巡检留档 2\/2 家，平台原始截止时刻 \d+:40 至 \d+:45/)
    assert.match(text,/美团 曝光增长差，正向 1 家，负向 1 家/)
    assert.equal(group.rankings[3].rows.length,0)
    assert.equal(group.focus.length,0)
    b.inspection.key='2026-12-14T'+key.slice(11)
    for (const bad of [{freshness:'DELAYED'}, {businessDate:'2026-12-14'}, {sourceUpdatedAt:iso(start-100*MIN)},
      {sourceUpdatedAt:iso(sent+MIN)}, {sourceUpdatedAt:null},{reason:'样本不足'}]) {
      a.inspection.channels[0].metrics=[{...one,...bad}]
      assert.match(buildGroup([a,b],sent).briefs[report],/巡检留档暂无可比数据/)
    }
    a.inspection.channels[0].metrics=[one]
    a.config.disabledMetrics=['EXPOSURE_UV']
    assert.match(buildGroup([a,b],sent).briefs[report],/巡检留档暂无可比数据/)
  }
})
