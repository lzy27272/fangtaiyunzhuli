const LABELS = { CTRIP: '携程', MEITUAN: '美团', FEIZHU: '飞猪', DOUYIN: '抖音', FRONT_DESK: '门店',
  WECHAT: '微信', TONGCHENG: '同程', ELONG: '艺龙', QUNAR: '去哪儿', UNCLASSIFIED: '其他' }
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : '待核验'
export function zhuzheCloudOrderLines(snapshot, { maxBytes = 1050 } = {}) {
  if (snapshot?.vendorKey !== 'OTHER:住哲云pms' || snapshot.sourceSystem !== 'OTHER') return null
  const orders = snapshot.nativeOrders
  if (orders?.provider !== snapshot.vendorKey || orders.date !== snapshot.businessDate
    || orders.daily?.filter !== 'ORDER_DATE' || orders.arrivals?.filter !== 'ARRIVAL_DATE') {
    return { daily: ['订单汇报｜来源待核验'], hourly: ['小时变化｜基线待建立'] }
  }
  const { daily, arrivals, monthly, cancellations, interval } = orders
  const channel = Object.entries(daily.byChannel ?? {}).filter(([, v]) => v.roomOrders > 0)
    .map(([key, value]) => `${LABELS[key] ?? '其他'}${count(value.roomOrders)}`).join('／')
  const rows = [
    `下单日${orders.date.slice(5)}｜新增${count(daily.totals?.roomOrders)}房单／${count(daily.totals?.groupOrders)}组单`,
    `渠道房单｜${channel || '0'}`,
    `抵店日｜登记入住${count(arrivals.totals?.arrived)}房单｜预抵待入住${count(arrivals.totals?.active - arrivals.totals?.arrived)}房单`,
    `本月下单｜${count(monthly.totals?.roomOrders)}房单｜当前取消${count(monthly.totals?.canceled)}房单`,
    `统计日成功取消操作｜${count(cancellations?.totalActions)}次（操作次数，非房数）`,
  ]
  const hourly = interval ? [
    `采集变化｜${interval.intervalStartAt.slice(11, 16)}→${interval.intervalEndAt.slice(11, 16)}｜新增可见${count(interval.totals?.additionalVisible)}房单`,
    `近60分钟｜成功取消操作${count(cancellations?.lastHourActions)}次`,
  ] : ['采集变化｜同口径基线待建立，下轮自动比较', `近60分钟｜成功取消操作${count(cancellations?.lastHourActions)}次`]
  while (Buffer.byteLength([...rows, ...hourly].join('\n'), 'utf8') > maxBytes && rows.length > 3) rows.splice(2, 1)
  return { daily: rows, hourly }
}

