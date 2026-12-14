import { useEffect, useRef, type ReactNode } from 'react'
import type { Pms, Store, Task, Traffic } from '../../api/operations'
import { Icon, PlatformIcon } from '../../components/ConsoleUi'

export const valid = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
export const fmt = (n: unknown, suffix = '', digits = 2) => valid(n) ? n.toLocaleString('zh-CN', {maximumFractionDigits: digits}) + suffix : '—'
export const money = (n: unknown) => valid(n) ? (n < 0 ? '−¥' : '¥') + fmt(Math.abs(n)) : '—'
export const projectedDifference = (p:Pms) => valid(p.forecastGap) ? -p.forecastGap || 0 : null
export const pct = (n: unknown) => fmt(n, '%')
export const sign = (n: unknown, suffix = '') => valid(n) ? (n > 0 ? '+' : '') + fmt(n, suffix) : '—'
export const dateAt = (day: string, offset: number) => new Date(Date.parse(day) + offset * 86400_000).toISOString().slice(0, 10)
export const time = (at?: string | null, short = false) => at && Number.isFinite(Date.parse(at))
  ? new Date(at).toLocaleString('zh-CN', { timeZone:'Asia/Shanghai', month:short ? undefined : '2-digit', day: short ? undefined : '2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }) : '时间未提供'
export const platforms = { CTRIP: '携程', MEITUAN: '美团', PMS: 'PMS' }
export const labels: Record<string, string> = {
  EXPOSURE_UV:'曝光人数', BROWSE_UV:'浏览访客', EXPOSURE_TO_BROWSE:'曝光至浏览', PAID_ORDER_COUNT:'支付订单', PAY_ORDER_CNT_UV:'浏览至支付',
  APP_VISITORS:'APP 访客', APP_DETAIL_CONVERSION:'APP 详情页转化率', APP_LIST_EXPOSURE:'列表曝光', APP_EXPOSURE_CONVERSION:'曝光至详情页',
}
const freshness: Record<string,string> = { FRESH:'及时', DELAYED:'延迟', STALE:'已过时', READ_FAILED:'读取失败', DISABLED:'已停用',
  NOT_PROVIDED:'平台未提供', INVALID:'待核验', COLLECTION_TIME_ONLY:'仅有采集时间', HISTORICAL:'历史日报', PARTIAL:'部分可用' }
export const stateLabel = (value: string) => freshness[value] ?? '待核验'
export const metricValue = (m: Traffic, value: unknown) => !valid(value) ? '未提供' : m.unit === 'PERCENT' ? value.toFixed(2) + '%' : fmt(value, m.unit === 'PEOPLE' ? ' 人' : ' 单')
export const rank = (m: Traffic) => !valid(m.rank) || m.rank < 1 ? '未提供' : valid(m.rankTotal) ? m.rank + ' / ' + m.rankTotal : '第 ' + m.rank + ' 名'
export const nameOf = (s: Store) => s.hotelCode + ' · ' + s.hotelName
export const levelColor = (level?: string) => level === 'P1' ? 'red' : level === 'P2' ? 'amber' : 'blue'
export const openTasks = (store: Store) => store.tasks.filter(t => t.status !== 'RECOVERED')
export const taskState: Record<Task['status'], string> = {
  PENDING: '待接单', IN_PROGRESS: '处理中', RECHECK: '待复查', OBSERVING: '持续观察',
  WAITING_DATA: '待新数据', EXCEPTION: '策略保留', RECOVERED: '已恢复',
}
export function Badge({ children, color = '' }: { children: ReactNode; color?: string }) {
  return <span className={'badge ' + color}>{children}</span>
}
export function ChannelName({ code }: { code: keyof typeof platforms }) {
  return <span className="channel"><PlatformIcon name={code} size={21} />{platforms[code]}</span>
}
export function Table({ headers, rows, empty='暂无已核验数据' }: { headers: string[]; rows: ReactNode[][]; empty?: string }) {
  return rows.length ? <div className="tbl"><table>
    <thead><tr>{headers.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{rows.map((row,i) => <tr key={i}>{row.map((cell,k) => <td key={k}>{cell}</td>)}</tr>)}</tbody>
  </table></div> : <p className="empty">{empty}</p>
}
export function Pair({ name, children }: {name: string; children: ReactNode}) {
  return <div className="kv"><span>{name}</span><strong>{children}</strong></div>
}
export function Note({ children }: { children: ReactNode }) {
  return <div className="reason"><Icon name="radio" /><div>{children}</div></div>
}
export function Drawer({ title, close, children }: { title:string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return <dialog className="drawer" ref={ref} aria-labelledby="ops-heading" onCancel={close}
    onClick={e => { if (e.target === e.currentTarget && e.clientX < e.currentTarget.getBoundingClientRect().left) close() }}>
    <div className="drawHead spread"><h2 id="ops-heading">{title}</h2><button className="iconBtn" aria-label="关闭" onClick={close}><Icon name="close"/></button></div>
    <div className="drawBody">{children}</div>
  </dialog>
}
export function Segments({ options, value, select }: {options:string[]; value:number; select:(i:number)=>void}) {
  return <div className="segment">{options.map((text,i) => <button key={i} aria-pressed={value===i} className={value===i?'on':''} type="button" onClick={()=>select(i)}>{text}</button>)}</div>
}
export function Summary({ p, group, day }: { p: Pms; group?: { under:number; comparable:number }; day?:string }) {
  const current=!day || p.businessDate===day
  const difference=projectedDifference(p)
  const cards: [string,string,string,string?][] = [
    [current?'当前房费':'营业日房费', money(p.revenue), (current?'今日目标 ':'当日目标 ') + money(p.target)],
    ['目标完成率', pct(p.completion), valid(p.gap) ? (p.gap>0?'当前还差 ':'已超出 ') + money(Math.abs(p.gap)) : '缺口待核验'],
    group ? ['预计日终差额', money(difference), group.comparable ? group.under + ' / '+group.comparable+' 家预计未达标' : '暂无可比预测', valid(difference) && difference < 0 ? 'red':'']
      : ['日终预测', money(p.forecast), '预计差额 ' + money(difference), valid(difference) && difference < 0 ? 'amber':''],
    ['出租率',pct(p.occ), '已售 ' + fmt(p.sold) + ' / ' + fmt(p.rooms,' 间')],
    ['平均房价 ADR', money(p.adr), '剩余可售 ' + fmt(p.available,' 间')],
    ['单房收益 RevPAR', money(p.revpar), '预计日终 ' + money(p.forecastRevpar)],
  ]
  return <div className="summary">{cards.map(([label,value,note,col]) => <div className="metric" key={label}>
    <span>{label}</span><strong className={col}>{value}</strong><small>{note}</small></div>)}</div>
}
