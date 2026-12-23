import { useState } from 'react'
import type { Command, Store, Task, Update } from '../../api/operations'
import { Icon } from '../../components/ConsoleUi'
import { Badge, ChannelName, levelColor, nameOf, Note, Pair, Segments, taskState, time } from './common'

export const byUrgency = (a: Task,b: Task) => a.level.localeCompare(b.level) ||
  Number(b.overdue)-Number(a.overdue) || Date.parse(a.handleDueAt)-Date.parse(b.handleDueAt)

export function Tasks({ tasks, open }: { tasks: Task[]; open: (t: Task) => void }) {
  if (!tasks.length) return <p className="empty">当前范围内暂无任务</p>
  return <div className="prior">{tasks.map(t =>
    <button key={t.hotelId + '/' + t.id} className="action" onClick={() => open(t)}>
      <span className="actTitle"><Badge color={levelColor(t.level)}>{t.level}</Badge>
        <strong>{t.hotelCode} · {t.hotelName}</strong><span>{t.title}</span></span>
      <span>{t.evidence}</span>
      <small>{taskState[t.status]} · {t.ownerRole} · {t.status === 'RECOVERED' ? '恢复 ' + time(t.recoveredAt)
        : t.handledAt || t.status === 'EXCEPTION' ? '复查 ' + time(t.nextCheckAt) : '处理时限 ' + time(t.handleDueAt)}
        {t.overdue && <b className="red"> · 超时</b>}{t.extensionPending && ' · 延期待审批'}</small>
      <Icon name="chevron" />
    </button>)}</div>
}

export function TaskList({ stores, open, store }: { stores:Store[]; open:(t:Task)=>void; store?:Store }) {
  const [filter,setFilter] = useState(0)
  const [id,setId] = useState(store?.hotelId ?? '')
  const [search,setSearch]=useState('')
  const [role,setRole]=useState('')
  const roles=Array.from(new Set(stores.flatMap(s=>s.tasks.map(t=>t.ownerRole)).filter(Boolean)))
  const tasks = stores.filter(s=>!id || id===s.hotelId).flatMap(s=>s.tasks)
    .filter(t=>(!role||role===t.ownerRole)&&[t.hotelCode,t.hotelName,t.title,t.roomType].join(' ').includes(search.trim()))
    .filter(t=>[t.status!=='RECOVERED',t.overdue,t.extensionPending,t.status==='RECOVERED'][filter]).sort(byUrgency)
  return <section className="box mg-tasks" aria-label="经营任务列表">
    <div className="spread wrap mg-filter">
      <div className="row wrap"><Segments options={['进行中','超时','延期审批','已恢复']} value={filter} select={setFilter} />
        <small aria-live="polite">{tasks.length} 项</small></div>
      <div className="mg-fields">
        <input type="search" aria-label="搜索门店或任务" placeholder="搜索门店或任务" value={search} onChange={e=>setSearch(e.target.value)}/>
        <select aria-label="筛选任务门店" value={id} onChange={e=>setId(e.target.value)}>
          <option value="">全部授权门店</option>
          {stores.map(s=><option key={s.hotelId} value={s.hotelId}>{nameOf(s)}</option>)}
        </select>
        <select aria-label="筛选责任岗位" value={role} onChange={e=>setRole(e.target.value)}>
          <option value="">全部责任岗位</option>{roles.map(r=><option key={r}>{r}</option>)}
        </select>
      </div>
    </div>
    {!tasks.length?<p className="empty">当前范围内暂无任务</p>:<div className="prior">
      <div className="mg-job mg-label"><span>任务</span><span>门店</span><span>责任岗位</span>
        <span>处理时间</span><span>状态</span><span>操作</span></div>
      {tasks.map((t,i)=>{
        const recovered=t.status==='RECOVERED'
        const due=recovered?'恢复 '+time(t.recoveredAt):t.handledAt||t.status==='EXCEPTION'
          ?'复查 '+time(t.nextCheckAt):time(t.handleDueAt)+' 前'
        const state=<Badge color={recovered?'green':t.overdue?'red':t.status==='PENDING'?'amber':'blue'}>
          {taskState[t.status]}{t.overdue&&' · 超时'}{t.extensionPending&&' · 延期待审批'}</Badge>
        return <details key={t.hotelId+'/'+t.id} open={i===0}>
          <summary className="mg-job">
            <span className="mg-subject"><Icon name="chevron" size={16}/><strong>{t.title}</strong></span>
            <span>{t.hotelCode} · {t.hotelName}</span><span>{t.ownerRole}</span><span>{due}</span>
            <span>{state}</span><span className="mg-toggle" aria-hidden="true"/>
          </summary>
          <div className="mg-evidence">
            <div><strong><Badge color={levelColor(t.level)}>{t.level}</Badge> {[t.stayDate,t.roomType].filter(Boolean).join(' · ')||'排查依据'}</strong>
              <p>{t.evidence}</p></div>
            <div><strong>排查建议</strong><p>{t.action}</p></div>
            <button className="action primary" onClick={()=>open(t)}>{recovered?'查看记录':'处理任务'}</button>
          </div>
        </details>
      })}
    </div>}
  </section>
}

const actions:Record<Command,string> = {
  ACCEPT:'立即接单',HANDLED:'已处理，申请复查',RECHECK:'申请复查',HELP:'请求协助',EXTEND:'申请延期',
  APPROVE:'批准延期 30 分钟',REJECT:'驳回延期',EXCEPTION:'保留策略 60 分钟',RESUME:'解除保留并复查',
}
export function TaskDetail({ task:t, admin, busy, update, investigate, now }: {
  task:Task; admin:boolean; busy:boolean; update:Update; investigate:()=>void; now:string
}) {
  const [note,setNote] = useState('')
  const [result,setResult] = useState('')
  const active = t.status !== 'RECOVERED' && t.status !== 'EXCEPTION'
  const emergency = t.kind==='OVERSOLD'||t.kind==='ALL_CLOSED'
  const beforeLimit = Date.parse(t.handleDueAt) > Date.parse(now)
  const reason = note.trim()
  async function act(command:Command) {
    if (['HANDLED','EXCEPTION'].includes(command) && reason.length<4) {
      setResult('请先填写具体措施或保留理由，至少 4 个字。')
      return
    }
    const useNote = ['HANDLED','EXCEPTION','EXTEND'].includes(command)
    const ok = await update({action:'task',hotelId:t.hotelId,taskId:t.id,command,note:useNote && reason ? reason : undefined})
    if (ok && useNote) setNote('')
    setResult(ok ? '操作已受理，请以任务状态与记录为准。' : '未能完成操作，请核对任务权限、时限与最新状态。')
  }
  const button = (command:Command,primary=false) => <button disabled={busy} className={primary?'primary':'btn'} onClick={()=>act(command)}>{actions[command]}</button>
  return <article className="taskPage box padded">
    <div className="row wrap"><Badge color={levelColor(t.level)}>{t.level}</Badge><ChannelName code={t.platform} />
      {t.hotelCode} · {t.hotelName} · 任务 {t.id}<Badge color={t.overdue?'red':'blue'}>{taskState[t.status]}{t.overdue && ' · 超时'}</Badge></div>
    <h1 className="below">{t.title}</h1>
    <p>{[t.stayDate,t.roomType].filter(Boolean).join(' · ')}</p>
    <Note>{t.evidence}</Note>
    <h2>排查建议</h2><p>{t.action}</p>
    <button className="text" onClick={investigate}>查看门店数据与分析 <Icon name="arrow"/></button>
    <Pair name="责任岗位">{t.ownerRole}</Pair>
    <Pair name="接单">{t.acceptedAt ? time(t.acceptedAt) : time(t.acceptDueAt) + ' 前'}</Pair>
    <Pair name="首次处理">{t.handledAt ? time(t.handledAt) : time(t.handleDueAt) + ' 前'}</Pair>
    {t.nextCheckAt && <Pair name="下次复查">{time(t.nextCheckAt)}</Pair>}
    {t.extensionPending && <Note>延期申请待其他管理员审批，批准后延长 30 分钟。</Note>}
    <h3>处理记录</h3>
    {t.events.map((e,i)=><div className="event" key={i}><b>{time(e.at)}</b><p>{e.text}</p></div>)}
    {active && <label className="setting">处理措施或申请理由
      <textarea maxLength={100} value={note} onChange={e=>setNote(e.target.value)}
        placeholder="请写明具体调整。请勿填写住客信息、账号或密码。" /></label>}
    {active && <p className="note">请使用原接单账号及接单渠道提交处理，或由管理员操作。系统核对新数据后再结案。</p>}
    {result && <p className="feedback" role="status">{result}</p>}
    {active && <div className="taskActions">
      {!t.acceptedAt ? button('ACCEPT',true) : t.status !== 'RECHECK' && button('HANDLED',true)}
      {button('RECHECK')}{button('HELP')}
      {!t.handledAt && !t.extensionPending && !t.extended && !emergency && beforeLimit && button('EXTEND')}
      {admin && t.extensionPending && beforeLimit && button('APPROVE')}
      {admin && t.extensionPending && button('REJECT')}
      {admin && !emergency && t.kind!=='AUTH' && button('EXCEPTION')}
    </div>}
    {admin && t.status==='EXCEPTION' && <div className="taskActions">{button('RESUME',true)}</div>}
  </article>
}
