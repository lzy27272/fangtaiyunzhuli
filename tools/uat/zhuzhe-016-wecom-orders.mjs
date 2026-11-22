import { DAILY_ORDER_CHANNELS, DAILY_ORDER_CHANNEL_LABELS } from './daily-order-summary.mjs'

const CHANNELS = [...DAILY_ORDER_CHANNELS.filter((channel) => channel !== 'OTHER'), 'TONGCHENG', 'TMC', 'OTHER']
const LABELS = { ...DAILY_ORDER_CHANNEL_LABELS, FRONT_DESK: '前台散客', TONGCHENG: '同程', TMC: '中央商旅TMC' }
const MAX_ORDER_BLOCK_BYTES = 640
const PENDING_DAILY = '渠道订单｜待核验｜入住订单｜待核验'
const PENDING_HOURLY = '小时订单｜新增待核验｜取消待核验'
const beijingClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
const validCount = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000

const clockParts = (value) => {
  if (typeof value !== 'string') return null
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== value) return null
  const parts = Object.fromEntries(beijingClock.formatToParts(timestamp).map(({ type, value: text }) => [type, text]))
  return { timestamp, date: `${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

const countMap = (value) => {
  if (!record(value)) return null
  const entries = Object.entries(value)
  if (entries.some(([channel, count]) => !CHANNELS.includes(channel) || !validCount(count))) return null
  return new Map(entries)
}

const populatedChannels = (maps) => CHANNELS.filter((channel) => maps.some((counts) => counts?.get(channel) > 0))
const channelLine = (channels) => `渠道顺序｜${channels.map((channel) => LABELS[channel]).join('/')}`

const countText = (counts, channels) => {
  if (counts === null) return '待核验'
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0)
  const tuple = channels.length > 0 ? `（${channels.map((channel) => counts.get(channel) ?? 0).join('/')}）` : ''
  return `${total}单${tuple}`
}

export const zhuzhe016OrderBriefLines = (orderActivity) => {
  const observed = clockParts(orderActivity?.observedAt)
  if (!observed || !record(orderActivity.byChannel)) {
    return { dailyOrders: [PENDING_DAILY], hourlyOrders: [PENDING_HOURLY] }
  }

  const dailyCounts = (field) => countMap(Object.fromEntries(Object.entries(orderActivity.byChannel)
    .map(([channel, bucket]) => [channel, bucket?.[field]])))
  const active = dailyCounts('active')
  const today = dailyCounts('today')
  const future = dailyCounts('future')
  const canceled = dailyCounts('canceled')
  const arrived = orderActivity.arrivalsVerified === true ? dailyCounts('arrived') : null
  const dailyChannels = populatedChannels([active, today, future, canceled, arrived])

  const hourly = orderActivity.hourly
  const start = clockParts(hourly?.startAt)
  const end = clockParts(hourly?.endAt)
  const hourlyVerified = start && end && start.timestamp < end.timestamp && end.timestamp <= observed.timestamp
  const newOrders = hourlyVerified ? countMap(hourly.newByChannel) : null
  const hourlyCanceled = hourlyVerified ? countMap(hourly.canceledByChannel) : null
  const hourlyChannels = populatedChannels([newOrders, hourlyCanceled])

  const render = (includeChannels) => {
    const dayChannels = includeChannels ? dailyChannels : []
    const hourChannels = includeChannels ? hourlyChannels : []
    const dailyOrders = [
      `房单采集｜${observed.date} ${observed.time}（北京时间）`,
      ...(dayChannels.length > 0 ? [channelLine(dayChannels)] : []),
      `今日有效预订｜${countText(active, dayChannels)}｜今日预订已取消｜${countText(canceled, dayChannels)}`,
      `当日到店预订｜${countText(today, dayChannels)}｜远期到店预订｜${countText(future, dayChannels)}`,
      `今日住哲登记入住｜${countText(arrived, dayChannels)}`,
    ]
    if (!hourlyVerified) return { dailyOrders, hourlyOrders: [PENDING_HOURLY] }
    const window = start.date === end.date ? `${start.time}→${end.time}` : `${start.date} ${start.time}→${end.date} ${end.time}`
    return { dailyOrders, hourlyOrders: [
      `✅小时进单｜${window}`,
      ...(hourChannels.length > 0 ? [channelLine(hourChannels)] : []),
      `小时新增预订｜${countText(newOrders, hourChannels)}｜观察取消（今日下单）｜${countText(hourlyCanceled, hourChannels)}`,
    ] }
  }

  const lines = render(true)
  return Buffer.byteLength([...lines.dailyOrders, ...lines.hourlyOrders].join('\n'), 'utf8') <= MAX_ORDER_BLOCK_BYTES
    ? lines
    : render(false)
}
