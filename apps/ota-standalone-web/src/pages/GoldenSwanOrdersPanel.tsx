import type { GoldenSwanOrdersView } from '../api/business'

const channelNames: Record<string, string> = {
  CTRIP: '携程', ELONG: '艺龙', QUNAR: '去哪儿', FEIZHU: '飞猪', TONGCHENG: '同程',
  MEITUAN: '美团', DOUYIN: '抖音', WECHAT: '微订房', GOLDEN_SWAN_RESALE: '金天鹅代销',
  LVZHI_RESALE: '速卖房', FRONT_DESK: '前台', UNCLASSIFIED: '未归类',
}

const quantity = (value: number | null | undefined) => value == null ? '—' : value
const date = (value: string) => value.slice(0, 10)
const time = (value: string) => value.slice(11, 19)
const failureText = (code: string) => /SESSION_EXPIRED/.test(code) ? '登录会话失效，请到登录修复更新'
  : /PAGINATION|ROW_LIMIT/.test(code) ? '本次订单未能完整读取，未显示不完整统计'
  : /DATE|PRICE/.test(code) ? '订单日期或计划间夜未通过核验'
  : '本次来源读取未完成，请重新采集'

export function GoldenSwanOrdersPanel({ summary }: { summary: GoldenSwanOrdersView }) {
  const reservations = summary.reservations
  const channels = [...new Set([
    ...Object.keys(reservations?.createdByChannel ?? {}),
    ...Object.keys(reservations?.roomOrdersByChannel ?? {}),
    ...Object.keys(summary.arrivals?.byChannel ?? {}),
  ])]
  return <section className="console-panel native-pms-report" aria-label="金天鹅订单汇报">
    <header className="section-heading"><div><h2>订单汇报</h2>
      <p>统计日 {summary.businessDate}（北京时间自然日），截至 {time(summary.coverage.createdThrough)}。预订单按创建时间统计，计划到店范围 {summary.coverage.plannedFrom} 至 {summary.coverage.plannedThrough}。</p>
    </div></header>
    <div className="metric-table">
      <div><span>新建预订单</span><strong>{quantity(reservations?.createdOrders)} 单</strong><small>预订单母单数</small></div>
      <div><span>有效房单</span><strong>{quantity(reservations?.activeRoomOrders)} 房单</strong><small>已排除当前取消的房单{reservations?.hourlyRoomOrders ? `，含时租 ${reservations.hourlyRoomOrders} 房单` : ''}</small></div>
      <div><span>有效计划间夜</span><strong>{quantity(reservations?.plannedRoomNights)} 间夜</strong><small>当日到店 {quantity(reservations?.todayPlannedRoomNights)} · 远期到店 {quantity(reservations?.futurePlannedRoomNights)}</small></div>
      <div><span>登记入住</span><strong>{quantity(summary.arrivals?.registeredRoomOrders)} 房单</strong><small>按登记时间去重，统计在住、历史及走结记录，未纳入反结</small></div>
      <div><span>取消预订事件</span><strong>{quantity(summary.cancellations?.events)} 次</strong><small>涉及 {quantity(summary.cancellations?.affectedOrders)} 张母单，包含此前创建的订单</small></div>
      <div><span>统计窗口新建预订</span><strong>{quantity(reservations?.newOrdersInWindow)} 单</strong><small>{date(summary.coverage.hourFrom)} {time(summary.coverage.hourFrom)} 至 {time(summary.coverage.hourThrough)} · 取消 {quantity(summary.cancellations?.eventsInWindow)} 次</small></div>
    </div>
    <div className="table-scroll"><table><thead><tr>
      <th>渠道</th><th>新建预订单</th><th>有效房单</th><th>其中时租</th><th>计划间夜</th><th>当日到店房单</th><th>远期到店房单</th><th>当前取消房单</th><th>登记入住房单</th>
    </tr></thead><tbody>{channels.map(channel => {
      const rooms = reservations?.roomOrdersByChannel?.[channel]
      return <tr key={channel}><td>{channelNames[channel] ?? '未归类'}</td>
        <td>{quantity(reservations ? reservations.createdByChannel[channel] ?? 0 : null)}</td>
        <td>{quantity(reservations?.roomOrdersByChannel ? rooms?.active ?? 0 : null)}</td>
        <td>{quantity(reservations?.hourlyRoomOrders == null ? null : rooms?.hourly ?? 0)}</td>
        <td>{quantity(reservations?.plannedRoomNights == null ? null : rooms?.plannedRoomNights ?? 0)}</td>
        <td>{quantity(reservations?.plannedTodayRoomOrders == null ? null : rooms?.today ?? 0)}</td>
        <td>{quantity(reservations?.plannedFutureRoomOrders == null ? null : rooms?.future ?? 0)}</td>
        <td>{quantity(reservations?.roomOrdersByChannel ? rooms?.canceled ?? 0 : null)}</td>
        <td>{quantity(summary.arrivals ? summary.arrivals.byChannel[channel] ?? 0 : null)}</td>
      </tr>
    })}</tbody></table></div>
    {channels.length === 0 && reservations && summary.arrivals ? <p>本次统计范围内暂无预订及登记入住记录。</p> : null}
    <p>计划间夜按有效房单的逐日价格日期核验，不等同于已执行间夜。已核验的同日时租房单单独统计，不计过夜间夜。取消事件数与取消房单数分别统计，无法核验的值显示“—”。</p>
    {Object.entries(summary.failures).map(([kind, code]) => <p className="field-error" role="alert" key={kind}>{kind === 'reservations' ? '预订' : kind === 'arrivals' ? '登记入住' : '取消事件'}：{failureText(code!)}</p>)}
  </section>
}
