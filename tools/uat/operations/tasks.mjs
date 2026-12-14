import { createHash } from 'node:crypto'
import { otaAlertNotificationRoute } from '../wecom/src/ota-alert-notification-policy.mjs'
import { MIN as MINUTE, DAY, iso as stamp, clock, time as hour, platformName, quiet } from './shared.mjs'

const time = iso => clock(Date.parse(iso))
const subject = id => createHash('sha256').update(id).digest('hex')
const fail = reason => { throw new Error('OPERATIONS_TASK_' + reason) }
const person = id => typeof id === 'string' && /^[^\s\x00-\x1f\x7f]{1,128}$/u.test(id)
const sensitive = /(?:cookie|token|webhook|secret|password|bearer|https?:|www\.|账号|帐号|密码|令牌|验证码|住客|客人姓名|手机号|联系方式|订单(?:号|编号|ID)|身份证|\d{7,}|[a-z0-9_-]{32,}|[@<>\[\]\x00-\x1f\x7f])/iu
const safe = (text, max = 180) => typeof text === 'string' && !sensitive.test(text)
  ? text.trim().slice(0, max) : ''
const date = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)
  && Number.isFinite(Date.parse(d)) && stamp(Date.parse(d)).slice(0, 10) === d ? d : null
const stages = {
  PENDING: '待处理', IN_PROGRESS: '处理中', RECHECK: '待复查', OBSERVING: '持续观察',
  WAITING_DATA: '等待数据', EXCEPTION: '策略保留', RECOVERED: '已恢复',
}
const headings = {
  INITIAL: '新任务', REOPENED: '异常复发', ESCALATED: '风险加重', ACK_OVERDUE: '接单超时',
  OVERDUE: '首次处理超时', GROUP: '持续风险升级', RECOVERED: '已恢复',
  WAITING_DATA: '等待数据核验', HELP: '申请协助', EXTEND: '延期待审批', RESUME: '策略到期复查',
  MORNING: '夜间任务汇总', EVIDENCE: '新增风险证据',
}
const roles = {
  manager: '店长', frontDesk: '当班前台和店长', ota: 'OTA 运营', revenue: '收益负责人',
  marketing: '推广负责人', repair: '授权修复人员', technical: '技术人员',
}
const responsibilities = {
  OVERSOLD: 'frontDesk', ALL_CLOSED: 'frontDesk', CLOSED: 'ota',
  AUTH: 'repair', TECHNICAL: 'technical', INTERFACE: 'technical',
  TARGET: 'manager', PRICE: 'revenue', PROMOTION: 'marketing', SPEND: 'marketing',
}
const emergency = task => ['OVERSOLD', 'ALL_CLOSED'].includes(task.kind)
const trend = task => !emergency(task) && !['CLOSED', 'AUTH', 'INTERFACE', 'TECHNICAL', 'INVENTORY',
  'PACKAGE', 'MAPPING', 'QUOTA', 'MANUAL', 'ENTRY', 'RATE'].includes(task.kind)
const limits = task => emergency(task) ? [5, 15, 5]
  : task.kind === 'CLOSED' ? [10, 30, 15]
    : !trend(task) ? [15, 30, 15] : task.level === 'P1' ? [15, 30, 120] : [30, 120, 120]
const reviewAt = (task, now) => stamp(now + limits(task)[2] * MINUTE)
const open = task => task.status !== 'RECOVERED'
const list = value => (Array.isArray(value) ? value : [value]).filter(person)
const quietHours = ({ quietStart = 23, quietEnd = 9 }, now) => quiet(hour(now), { quietStart, quietEnd })
const disabled = (config, task) => config?.disabledPlatforms?.includes(task.platform)
  || config?.disabledMetrics?.includes(task.key.split('.')[0])

function event(task, now, type, text, { notify = false, actor } = {}) {
  task.events.push({ at: stamp(now), type, text, ...(actor ? { actor } : {}) })
  task.updatedAt = stamp(now)
  if (notify && !task.pending.includes(type)) task.pending.push(type)
}

function start(task, info, signal, now) {
  const previous = task.status === 'RECOVERED'
  const role = Object.hasOwn(responsibilities, signal.kind) ? responsibilities[signal.kind] : 'ota'
  Object.assign(task, {
    ...info, kind: signal.kind, level: signal.level, ownerRole: roles[role], ownerKey: role,
    title: safe(signal.title, 60) || '经营异常', action: safe(signal.action) || '请核查平台最新数据。',
    evidence: safe(signal.evidence) || '请在门店工作台核验。', createdAt: stamp(now),
    observedAt: signal.observedAt, urgent: signal.urgent === true || emergency(signal),
    status: 'PENDING', acceptedAt: null, handledAt: null, recoveredAt: null, acceptedBy: null,
    lastActionAt: null, lastCheckAt: null, lastHelpAt: null, p1Since: signal.level === 'P1' ? stamp(now) : null,
    extensionPending: false, extensionRequestedBy: null, extended: false, exceptionUntil: null,
    overdue: false, acceptOverdue: false, handleOverdue: false, escalated: false,
    recoveryCount: 0, lastRecoveryAt: null, pending: [], deferred: false,
    recurrences: (task.recurrences ?? 0) + Number(previous),
  })
  const [accept, handle] = limits(task)
  task.acceptDueAt = stamp(now + accept * MINUTE)
  task.handleDueAt = stamp(now + handle * MINUTE)
  task.nextCheckAt = reviewAt(task, now)
  event(task, now, previous ? 'REOPENED' : 'INITIAL', task.evidence, { notify: true })
}

function waiting(task, now) {
  if (task.status !== 'WAITING_DATA') {
    task.status = 'WAITING_DATA'
    task.recoveryCount = 0
    task.lastRecoveryAt = null
    event(task, now, 'WAITING_DATA', '缺少新的有效报表，保留原风险并请授权人员核验。', { notify: true })
  }
}

// A button only requests a new observation. An old, unavailable or incomplete
// report cannot close an incident or count as a second recovery period.
function observe(task, signal, now) {
  const observed = Date.parse(signal.observedAt)
  if (signal.status === 'UNKNOWN' || !Number.isFinite(observed) || observed > now
    || now - observed > 60 * MINUTE || signal.complete === false) {
    waiting(task, now)
    return
  }
  if (observed <= Date.parse(task.observedAt) || observed <= Date.parse(task.lastActionAt)) {
    if (now >= Date.parse(task.nextCheckAt) || observed <= Date.parse(task.lastCheckAt)) waiting(task, now)
    return
  }
  const proof = safe(signal.evidence)
  if (signal.status === 'OK') {
    if (trend(task)) {
      const previous = Date.parse(task.lastRecoveryAt)
      const interval = signal.period === 'YESTERDAY' ? DAY : 120 * MINUTE
      // Polling a newly refreshed page within the same operating cycle does
      // not provide an independent second observation.
      if (observed - previous < interval - 15 * MINUTE) return
      task.recoveryCount = observed - previous <= interval + 15 * MINUTE ? task.recoveryCount + 1 : 1
      task.lastRecoveryAt = signal.observedAt
      if (task.recoveryCount < 2) {
        task.status = 'OBSERVING'
        task.observedAt = signal.observedAt
        task.nextCheckAt = stamp(now + interval)
        event(task, now, 'OBSERVING', '已恢复一轮，等待下一有效周期。' + proof)
        return
      }
    }
    Object.assign(task, { status: 'RECOVERED', observedAt: signal.observedAt, recoveredAt: stamp(now),
      nextCheckAt: null, extensionPending: false, pending: [], evidence: proof || '新数据已确认恢复。' })
    event(task, now, 'RECOVERED', task.evidence, { notify: true })
    return
  }
  if (signal.status !== 'RISK') return
  const escalated = task.level === 'P2' && signal.level === 'P1'
  if (escalated) {
    task.level = 'P1'
    task.p1Since = stamp(now)
    const [accept, handle] = limits(task)
    task.acceptDueAt = stamp(Math.min(Date.parse(task.acceptDueAt), now + accept * MINUTE))
    task.handleDueAt = stamp(Math.min(Date.parse(task.handleDueAt), now + handle * MINUTE))
  }
  const changed = proof && proof !== task.evidence && (signal.worsened || signal.expanded || signal.newEvidence)
  if (['WAITING_DATA', 'RECHECK', 'OBSERVING'].includes(task.status)) {
    task.status = task.acceptedAt ? 'IN_PROGRESS' : 'PENDING'
    event(task, now, 'PERSISTS', '异常仍存在，继续排查。' + proof)
  }
  task.observedAt = signal.observedAt
  task.nextCheckAt = reviewAt(task, now)
  task.recoveryCount = 0
  task.lastRecoveryAt = null
  task.evidence = proof || task.evidence
  task.action = safe(signal.action) || task.action
  if (escalated || changed) event(task, now, escalated ? 'ESCALATED' : 'EVIDENCE', task.evidence, { notify: true })
}

function schedule(task, now, rechecks) {
  if (!task.acceptedAt && !task.acceptOverdue && now >= Date.parse(task.acceptDueAt)) {
    task.overdue = task.acceptOverdue = true
    event(task, now, 'ACK_OVERDUE', '接单超时，提醒备用人员。', { notify: true })
  }
  if (!task.handledAt && !task.handleOverdue && now >= Date.parse(task.handleDueAt)) {
    task.overdue = task.handleOverdue = true
    event(task, now, 'OVERDUE', '首次处理超时，升级店长和区域督办。', { notify: true })
  }
  if (task.level === 'P1' && !task.escalated && now >= Date.parse(task.p1Since ?? task.createdAt) + 60 * MINUTE) {
    task.escalated = true
    event(task, now, 'GROUP', '重大风险持续一小时，升级集团跟进。', { notify: true })
  }
  if (now >= Date.parse(task.nextCheckAt)) {
    const { hotelId, id, kind, platform, key, stayDate, roomType } = task
    rechecks.push({ hotelId, taskId: id, kind, platform, key, stayDate, roomType })
    task.nextCheckAt = reviewAt(task, now)
    task.lastCheckAt = stamp(now)
  }
}

function notify(task, now, config, notifications) {
  if (!task.pending.length) return
  if (config.alerts !== true) {
    task.pending = []
    task.deferred = false
    return
  }
  const quiet = quietHours(config, now)
  if (quiet && !emergency(task)) {
    task.deferred = true
    return
  }
  const stage = task.deferred ? 'MORNING' : task.pending.at(-1)
  const target = new Set([task.ownerKey, 'delegate'])
  if (task.level === 'P1' || emergency(task) || task.handleOverdue || task.pending.includes('EXTEND')) target.add('manager')
  if (task.level === 'P1' || task.handleOverdue) target.add('area')
  if (task.escalated) target.add('group')
  if (task.acceptOverdue || task.pending.includes('HELP')) target.add('backup')
  if (task.status === 'WAITING_DATA') target.add('repair')
  const selected = quiet ? ['night'] : [...target]
  const recipients = [...new Set(selected.flatMap(role => list(config.owners?.[role])))]
  const ref = task.hotelCode + '-' + task.id
  const message = [
    task.hotelCode + ' ' + task.hotelName + ' ' + task.level + ' ' + headings[stage] + ' 任务 ' + task.id,
    [time(task.observedAt), platformName(task.platform), task.stayDate, task.roomType, task.title].filter(Boolean).join(' '),
    task.evidence,
    open(task) ? task.action : '新数据已确认恢复，任务关闭。',
  ]
  if (open(task)) {
    message.push(task.ownerRole + ' ' + (task.acceptedAt ? time(task.acceptedAt) + ' 已接收，' : time(task.acceptDueAt) + ' 前接收，')
      + (task.handledAt ? time(task.handledAt) + ' 已首次处理。' : time(task.handleDueAt) + ' 前首次处理。'))
    if (task.nextCheckAt) message.push(time(task.nextCheckAt) + ' 复查。')
    if (task.kind === 'AUTH') message.push('请私聊发送“修复' + task.hotelCode + '”，完成后复查报表。')
    message.push('回复“' + (task.acceptedAt ? '复查 ' : '接单 ') + ref + '”或“协助 ' + ref + '”。')
  }
  task.noticeNo = (task.noticeNo || 0) + 1
  notifications.push({ id: 'operations:' + task.hotelId + ':' + task.id + ':' + task.noticeNo,
    hotelId: task.hotelId, taskId: task.id, level: task.level, stage, roles: selected, recipients,
    text: message.join('\n') })
  task.deferred = false
  task.pending = []
}

export function runTasks(state, { hotelId, hotelCode, hotelName, now, config, signals = [] }) {
  if (!hotelId || !Number.isFinite(now)) fail('INVALID')
  const notifications = [], rechecks = [], tasks = state.tasks ??= []
  if (tasks.some(t => t.hotelId !== hotelId)) fail('FORBIDDEN')
  if (config?.enabled === false || config?.analytics === false) return { tasks, notifications, rechecks }
  const byKey = new Map(tasks.map(t => [t.identity, t]))
  for (const task of tasks) {
    if (task.status !== 'EXCEPTION' || now < Date.parse(task.exceptionUntil)) continue
    Object.assign(task, { status: 'RECHECK', nextCheckAt: stamp(now), exceptionUntil: null })
    event(task, now, 'RESUME', '策略保留到期，重新核验。', { notify: true })
  }
  for (const signal of signals) {
    if (!signal || !['RISK', 'OK', 'UNKNOWN'].includes(signal.status)) continue
    const platform = safe(signal.platform, 24), kind = safe(signal.kind, 60)
    if (!['MEITUAN', 'CTRIP', 'PMS'].includes(platform) || !kind || typeof signal.key !== 'string' || !signal.key || signal.key.length > 240
      || /(?:cookie|token|webhook|secret|password|bearer|https?:|www\.|账号|密码|令牌|[@<>\x00-\x1f\x7f])/iu.test(signal.key)
      || disabled(config,signal)) continue
    const stayDate = date(signal.stayDate), roomType = safe(signal.roomType, 80)
    if ((signal.stayDate && !stayDate) || (signal.roomType && !roomType)) continue
    const identity = JSON.stringify([hotelId, platform, kind, signal.key, stayDate, roomType])
    let task = byKey.get(identity)
    if (task?.status === 'EXCEPTION') continue
    if (task && open(task)) {
      observe(task, signal, now)
      continue
    }
    const observed = Date.parse(signal.observedAt)
    if (signal.status !== 'RISK' || signal.complete === false || !Number.isFinite(observed)
      || observed > now || now - observed > 60 * MINUTE || (task && observed <= Date.parse(task.observedAt))
      || !['P1', 'P2'].includes(signal.level) || !otaAlertNotificationRoute(signal.level).createTask) continue
    if (!task) {
      state.taskSequence ??= tasks.reduce((max, t) => Math.max(max, Number(t.id)), 0)
      state.taskSequence += 1
      task = { id: String(state.taskSequence).padStart(3, '0'), events: [], identity }
      tasks.push(task)
      byKey.set(identity, task)
    }
    start(task, { hotelId, hotelCode: safe(hotelCode, 16), hotelName: safe(hotelName, 60),
      key: signal.key, platform, stayDate, roomType }, signal, now)
  }
  for (const task of tasks) {
    if (disabled(config,task)) {
      task.pending = []
      task.deferred = false
      continue
    }
    if (open(task) && task.status !== 'EXCEPTION') schedule(task, now, rechecks)
    notify(task, now, config ?? {}, notifications)
  }
  const cutoff = new Date(now)
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 3)
  state.tasks = tasks.filter(t => open(t) || Date.parse(t.recoveredAt) >= cutoff.getTime())
  return { tasks: state.tasks, notifications, rechecks }
}

export function actOnTask(state, { hotelId, now, actorId, admin, taskId, action, note }) {
  if (!person(actorId) || !hotelId || !Number.isFinite(now)) fail('FORBIDDEN')
  const task = state.tasks?.find(t => t.hotelId === hotelId && t.id === taskId)
  if (!task) fail('NOT_FOUND')
  const actor = subject(actorId)
  if (['APPROVE', 'REJECT', 'EXCEPTION', 'RESUME'].includes(action) && admin !== true) fail('FORBIDDEN')
  if (!open(task) || (task.status === 'EXCEPTION' && action !== 'RESUME')) fail('CONFLICT')
  const message = safe(note, 100)
  if (note && !message) fail('NOTE_REQUIRED')
  if (action === 'ACCEPT') {
    if (task.acceptedBy === actor) return task
    if (task.acceptedAt) fail('CONFLICT')
    if (now > Date.parse(task.acceptDueAt)) task.overdue = task.acceptOverdue = true
    task.acceptedAt = stamp(now)
    task.acceptedBy = actor
    if (task.status === 'PENDING') task.status = 'IN_PROGRESS'
    event(task, now, action, '责任人已接单。', { actor })
  } else if (action === 'HANDLED') {
    if (!task.acceptedAt || task.status === 'RECHECK') fail('CONFLICT')
    if (task.acceptedBy !== actor && admin !== true) fail('FORBIDDEN')
    if (message.length < 4 || /^(?:已处理|完成|处理完毕|已解决|具体措施)[。！!]*$/u.test(message)) fail('NOTE_REQUIRED')
    if (!task.handledAt && now > Date.parse(task.handleDueAt)) task.overdue = task.handleOverdue = true
    task.handledAt ??= stamp(now)
    task.lastActionAt = stamp(now)
    task.extensionPending = false
    task.recoveryCount = 0
    task.lastRecoveryAt = null
    task.status = 'RECHECK'
    task.nextCheckAt = stamp(now)
    event(task, now, action, message, { actor })
  } else if (action === 'RECHECK') {
    if (Date.parse(task.nextCheckAt) <= now || now - Date.parse(task.lastCheckAt) < MINUTE) return task
    task.nextCheckAt = stamp(now)
    event(task, now, action, '已申请定向复查。', { actor })
  } else if (action === 'HELP') {
    if (now - Date.parse(task.lastHelpAt) < 15 * MINUTE) return task
    task.lastHelpAt = stamp(now)
    event(task, now, action, '申请备用人员协助。', { actor, notify: true })
  } else if (action === 'EXTEND') {
    if (task.extensionPending || task.extended || task.handledAt || emergency(task)
      || now >= Date.parse(task.handleDueAt)) fail('CONFLICT')
    task.extensionRequestedBy = actor
    task.extensionPending = true
    event(task, now, action, '申请延长首次处理时限 30 分钟。' + message, { actor, notify: true })
  } else if (action === 'APPROVE' || action === 'REJECT') {
    if (!task.extensionPending || task.handledAt) fail('CONFLICT')
    if (task.extensionRequestedBy === actor) fail('FORBIDDEN')
    if (action === 'APPROVE') {
      if (now >= Date.parse(task.handleDueAt)) fail('CONFLICT')
      task.handleDueAt = stamp(Date.parse(task.handleDueAt) + 30 * MINUTE)
      task.extended = true
    }
    task.extensionPending = false
    task.pending = task.pending.filter(s => s !== 'EXTEND')
    event(task, now, action, action === 'APPROVE' ? '已批准延期 30 分钟。' : '未批准延期。', { actor })
  } else if (action === 'EXCEPTION') {
    if (emergency(task) || task.kind === 'AUTH') fail('FORBIDDEN')
    if (message.length < 4) fail('NOTE_REQUIRED')
    task.status = 'EXCEPTION'
    task.exceptionUntil = stamp(now + 60 * MINUTE)
    task.nextCheckAt = task.exceptionUntil
    task.pending = []
    task.deferred = false
    task.extensionPending = false
    event(task, now, action, '本任务范围内策略保留 60 分钟。' + message, { actor })
  } else if (action === 'RESUME') {
    if (task.status !== 'EXCEPTION') fail('CONFLICT')
    task.status = 'RECHECK'
    task.nextCheckAt = stamp(now)
    task.exceptionUntil = null
    event(task, now, action, '已解除策略保留，重新核验。', { actor })
  } else fail('INVALID')
  return task
}

const actions = { 接单: 'ACCEPT', 已处理: 'HANDLED', 复查: 'RECHECK', 协助: 'HELP', 延期: 'EXTEND' }
const denied = '没有可处理的任务，请核对编号及门店授权。'
const taskLabel = task => task.hotelCode + '-' + task.id + ' ' + task.level + ' ' + task.title + ' ' + stages[task.status]

// The existing WeCom runtime handles message-ID replay protection, identity
// validation and private replies. Never take an actor or an admin flag from text.
export function handleTaskMessage({ frame, hotels, authorized, getTasks, act, now }) {
  const body = frame?.body
  const text = typeof body?.text?.content === 'string' ? body.text.content.trim() : ''
  const command = /^(我的任务|任务|接单|已处理|复查|协助|延期)\s*(.*)$/u.exec(text)
  if (!command) return null // Leave activation, repair and verification to the original handler.
  const userId = body.from?.userid
  if (body.chattype !== 'single' || body.chatid || !person(userId) || !body.msgid) return '请在企业微信单聊中处理任务。'
  const [, verb, rest] = command
  const args = /^(?:([A-Z0-9][A-Z0-9_-]{0,15})-)?(\d{3,12})?(?:\s+(.+))?$/u.exec(rest)
    ?? (verb === '已处理' && !/^[A-Z0-9_-]/u.test(rest) ? [rest, undefined, undefined, rest] : null)
  const listing = verb === '任务' || verb === '我的任务'
  if (!args || (args[1] && !args[2]) || (listing && args[3])) return '请发送“我的任务”或“接单 009-003”。'
  const [, hotelCode, id, note] = args
  const choices = []
  for (const hotel of hotels) {
    if (authorized(userId, hotel.hotelId) !== true || (hotelCode && hotel.hotelCode !== hotelCode)) continue
    if (listing && !hotelCode && id && hotel.hotelCode !== id) continue
    for (const task of getTasks(hotel.hotelId) ?? []) {
      if (task.hotelId !== hotel.hotelId || !open(task) || ((!listing || hotelCode) && id && task.id !== id)) continue
      choices.push(task)
    }
  }
  if (!choices.length) return denied
  if (listing || choices.length !== 1) {
    const heading = listing ? '待跟进任务' : '请用门店和任务编号选择，例如“接单 009-003”。'
    return [heading, ...choices.slice(0, 12).map(taskLabel),
      ...(choices.length > 12 ? ['更多任务可按门店查询，例如“任务009”。'] : [])].join('\n')
  }
  const task = choices[0]
  if (authorized(userId, task.hotelId) !== true) return denied
  try {
    const updated = act({ hotelId: task.hotelId, taskId: task.id, now, actorId: userId,
      admin: false, action: actions[verb], note })
    const confirmation = {
      接单: '已接单，首次处理时限 ' + time(updated.handleDueAt) + '。回复“已处理 ' + updated.hotelCode + '-' + updated.id + ' 具体措施”提交复查。',
      已处理: '措施已登记，等待新报表核验。',
      复查: '已登记复查请求，等待新报表。',
      协助: '已登记协助请求。',
      延期: '延期申请待管理员审批，原时限仍有效。',
    }
    return taskLabel(updated) + '\n' + confirmation[verb]
  } catch (error) {
    if (error.message === 'OPERATIONS_TASK_NOTE_REQUIRED') {
      return '请补充脱敏措施，例如“已处理 ' + task.id + ' 已核对库存同步”，请勿填写账号或住客资料。'
    }
    return error.message === 'OPERATIONS_TASK_CONFLICT' ? '当前状态不支持该操作，请先发送“我的任务”核对。' : denied
  }
}
