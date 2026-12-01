import type { MonitorView } from '../api/business'

const value = (number: number | null) => number == null ? '—' : number
const money = (number: number | null) => number == null ? '—' : number.toFixed(2)

export function GoldenSwanForecastPanel({ rows, businessDate, basis }: {
  rows: NonNullable<MonitorView['nativeForecast']>
  businessDate?: string
  basis?: MonitorView['businessDateBasis']
}) {
  return <section className="console-panel native-pms-report" aria-label="金天鹅未来14天房态">
    <header className="section-heading"><div><h2>未来 14 天房态</h2>
      <p>以{basis === 'PMS_CONFIRMED' ? ' PMS 营业日' : '北京时间自然日（营业日待核验）'} {businessDate ?? '—'} 为基准，使用厂家远期房态报表口径。</p>
    </div></header>
    <div className="table-scroll"><table><thead><tr>
      <th>日期</th><th>可订</th><th>预计占用</th><th>出租率</th><th>预计房费</th><th>ADR</th><th>RevPAR</th>
    </tr></thead><tbody>{rows.map(row => <tr key={row.stayDate}>
      <td>{row.stayDate}</td><td>{value(row.availableRooms)} 间</td><td>{value(row.occupiedRooms)} 间</td>
      <td>{row.occupancyRate == null ? '—' : `${(row.occupancyRate * 100).toFixed(2)}%`}</td>
      <td>{money(row.roomFee)}</td><td>{money(row.adr)}</td><td>{money(row.revPar)}</td>
    </tr>)}</tbody></table></div>
    <p>可售容量已扣除维修房，预计占用按可售容量减可订及锁房数计算，包含续住。无法核验的值显示“—”。金额单位为元。</p>
  </section>
}
