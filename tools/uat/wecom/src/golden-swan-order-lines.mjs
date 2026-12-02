const CHANNEL_LABELS = Object.freeze({
  CTRIP: '携程', MEITUAN: '美团', FEIZHU: '飞猪', TONGCHENG: '同程', DOUYIN: '抖音',
  ELONG: '艺龙', QUNAR: '去哪儿', FRONT_DESK: '前台', WECHAT: '微订房',
  GOLDEN_SWAN_RESALE: '金天鹅代销', LVZHI_RESALE: '速卖房', UNCLASSIFIED: '未分类',
})

const record = value => value && typeof value === 'object' && !Array.isArray(value)
const count = value => Number.isSafeInteger(value) && value >= 0 && value <= 10_000_000 ? value : null
const text = value => count(value) ?? '—'
const day = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
const time = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/u.test(value)
  && day(value.slice(0, 10))

const countMap = value => record(value) && Object.keys(value).every(key => Object.hasOwn(CHANNEL_LABELS, key))
  ? value : null

const channelValue = (values, name, field) => {
  if (!values) return null
  if (!Object.hasOwn(values, name)) return 0
  return count(field === undefined ? values[name] : values[name]?.[field])
}

const channelLines = ({ reservations, arrivals, maxChannels }) => {
  const created = countMap(reservations?.createdByChannel)
  const rooms = countMap(reservations?.roomOrdersByChannel)
  const registered = countMap(arrivals?.byChannel)
  const rows = Object.entries(CHANNEL_LABELS).map(([key, label]) => {
    const values = [channelValue(created, key), channelValue(rooms, key, 'active'),
      count(reservations?.plannedRoomNights) === null ? null : channelValue(rooms, key, 'plannedRoomNights'),
      channelValue(registered, key)]
    return { name: label, values }
  }).filter(row => row.values.some(value => value > 0))
  if (!rows.length) return []
  const visible = rows.slice(0, maxChannels)
  const omitted = rows.length - visible.length
  if (!visible.length) return [`渠道明细｜${omitted}类未展开`]
  return [
    '渠道｜预订单/有效房单/计划间夜/登记',
    `${visible.map(row => `${row.name} ${row.values.map(text).join('/')}`).join('｜')}`
      + `${omitted ? `｜另${omitted}类` : ''}`,
  ]
}

const pendingOrders = () => ({ daily: ['订单数据｜待核验'], hourly: ['✅小时进单｜待核验'] })

export const goldenSwanOrderLines = (snapshot, { maxBytes = Infinity } = {}) => {
  if (snapshot?.vendorKey !== 'OTHER:金天鹅') return null
  const { nativeOrders } = snapshot
  if (!nativeOrders || nativeOrders.dateBasis !== 'SHANGHAI_CALENDAR_DATE'
    || !day(nativeOrders.businessDate) || nativeOrders.businessDate !== snapshot.businessDate) return pendingOrders()
  const { businessDate, coverage, reservations, arrivals, cancellations } = nativeOrders
  if (!coverage || !day(coverage.plannedFrom) || !day(coverage.plannedThrough)
    || coverage.plannedFrom !== businessDate || coverage.plannedThrough < businessDate
    || !time(coverage.createdFrom) || !time(coverage.createdThrough)
    || coverage.createdFrom !== `${businessDate} 00:00:00` || coverage.createdThrough.slice(0, 10) !== businessDate) {
    return pendingOrders()
  }
  const cutoff = coverage.createdThrough.slice(11)
  const checkedHours = time(coverage.hourFrom) && coverage.hourFrom >= coverage.createdFrom
    && coverage.hourFrom <= coverage.hourThrough && coverage.hourThrough === coverage.createdThrough
  const dailyTotals = [
    `自然日${businessDate}截至${cutoff}｜预订单预抵${coverage.plannedFrom}至${coverage.plannedThrough}`,
    `预订单${text(reservations?.createdOrders)}单｜有效${text(reservations?.activeRoomOrders)}房单｜计划${text(reservations?.plannedRoomNights)}间夜`,
    ...(count(reservations?.hourlyRoomOrders) > 0
      ? [`时租${text(reservations.hourlyRoomOrders)}房单另计，不计过夜间夜`] : []),
    `登记入住${text(arrivals?.registeredRoomOrders)}房单｜取消事件${text(cancellations?.events)}次，涉及${text(cancellations?.affectedOrders)}母单`,
  ]
  const hourly = checkedHours ? [
    `✅小时进单｜${coverage.hourFrom.slice(11)}→${coverage.hourThrough.slice(11)}`,
    `新增${text(reservations?.newOrdersInWindow)}预订单｜所含计划${text(reservations?.newPlannedRoomNightsInWindow)}间夜`
      + `｜取消${text(cancellations?.eventsInWindow)}次/${text(cancellations?.affectedOrdersInWindow)}母单`,
  ] : ['✅小时进单｜待核验']
  for (let maxChannels = 5; maxChannels >= 0; maxChannels -= 1) {
    const daily = [...dailyTotals, ...channelLines({ reservations, arrivals, maxChannels })]
    if ([...daily, ...hourly].some(line => line.includes('—'))) daily.push('— 待核验')
    if (maxChannels === 0 || Buffer.byteLength([...daily, ...hourly].join('\n'), 'utf8') <= maxBytes) {
      return { daily, hourly }
    }
  }
}
