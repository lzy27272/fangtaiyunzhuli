type CtripTrafficDay = { date: string; pageViews: number | null; visitors: number | null;
  orders: number | null; conversionPercent: number | null }
export const ctripNumber = (value: unknown, digits = 0) => typeof value === 'number' && Number.isFinite(value) && value >= 0
  ? value.toLocaleString('zh-CN', { maximumFractionDigits: digits }) : '—'
const ctripDay = (value?: string) => value && Number.isFinite(Date.parse(value))
  ? new Date(Date.parse(value) + 8 * 3600_000).toISOString().slice(0, 10) : null

type CompetitionMetric = {
  date: string; observedAt: string; sourceUpdatedAt?: string | null
  value: number; peer: number | null; rank: number | null
}
type CompetitionRead = 'COMPLETE' | 'NOT_PROVIDED' | 'NOT_REQUESTED' | 'READ_FAILED'
type TrafficData = {
  platform?: string
  live?: { scope?: string; date?: string; observedAt?: string; sourceUpdatedAt?: string | null; visitors?: number; competitorVisitors?: number
    rank?: number; previousVisitors?: number; detailConversion?: CompetitionMetric }
  yesterdayExposure?: CompetitionMetric & { conversionPercent?: number | null; peerConversionPercent?: number | null
    conversionRank?: number | null; conversionRankUnavailable?: boolean }
  competitionStatus?: { detailConversion?: CompetitionRead; yesterdayExposure?: CompetitionRead }
  endDate?: string; own?: unknown; competitorAverage?: unknown
}
const validPercent = (value?: number | null): value is number => typeof value === 'number' && value >= 0 && value <= 100
const percentage = (value?: number | null) => validPercent(value)
  ? value.toFixed(2) + '%' : '未提供'
const position = (value?: number | null, fallback = '未提供') =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? ctripNumber(value) : fallback
const issue = (status?: CompetitionRead) => status === 'NOT_PROVIDED' ? '平台未提供'
  : status === 'READ_FAILED' ? '读取失败' : status === 'NOT_REQUESTED' ? '尚未读取' : '本次未核验'
const timeText = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
const timing = (observedAt: string, sourceUpdatedAt?: string | null) => <small>采集于 {timeText(observedAt)} · 平台更新时间{sourceUpdatedAt
  ? ' ' + timeText(sourceUpdatedAt) : '未提供'}（北京时间）</small>

function CtripCompetition({ data, completedAt }: { data: TrafficData; completedAt: string }) {
  const { live, competitionStatus } = data
  const day = ctripDay(completedAt)
  if (!day) return <p>采集日期待核验。</p>
  const previous = new Date(Date.parse(day) - 86400_000).toISOString().slice(0, 10)
  const observedToday = (observedAt: string, updatedAt?: string | null, reportDate = day) =>
    ctripDay(observedAt) === day && Date.parse(observedAt) <= Date.parse(completedAt)
    && (updatedAt == null || (Date.parse(updatedAt) <= Date.parse(observedAt)
      && [reportDate, day].includes(ctripDay(updatedAt) ?? '')))
  const matches = (metric: CompetitionMetric, date: string, status?: CompetitionRead) =>
    (status === undefined || status === 'COMPLETE') && metric.date === date
    && observedToday(metric.observedAt, metric.sourceUpdatedAt, date)
  const liveScope = live?.scope === 'TODAY_LIVE' && (live.date === undefined || live.date === day)
  // Older visitor snapshots carry only the collection completion time.
  const visitors = liveScope && typeof live.visitors === 'number' && Number.isSafeInteger(live.visitors) && live.visitors >= 0
    && ((live.date === undefined && live.observedAt === undefined) ||
      (live.observedAt !== undefined && observedToday(live.observedAt, live.sourceUpdatedAt)))
  const detail = liveScope ? live.detailConversion : undefined
  const exposure = data.yesterdayExposure
  return <>
    {visitors ? <section><h6>平台实时访客 · 采集日 {day} · APP</h6><dl>
      <div><dt>浏览访客人数</dt><dd>{ctripNumber(live.visitors)}人</dd></div>
      <div><dt>竞争圈平均访客人数</dt><dd>{ctripNumber(live.competitorVisitors, 2)}人</dd></div>
      <div><dt>平台访客排名</dt><dd>{position(live.rank, '—')}</dd></div>
      <div><dt>平台前值（日期待核）</dt><dd>{ctripNumber(live.previousVisitors)}人</dd></div>
    </dl>{live.observedAt ? timing(live.observedAt, live.sourceUpdatedAt) : null}</section>
      : <p>APP 实时访客数据待核验。</p>}
    <section><h6>APP 实时转化 · 采集日 {day}</h6>
      {detail && matches(detail, day, competitionStatus?.detailConversion) && validPercent(detail.value)
        ? <><dl>
          <div><dt>APP 详情页转化率</dt><dd>{percentage(detail.value)}</dd></div>
          <div><dt>竞争圈平均详情页转化率</dt><dd>{percentage(detail.peer)}</dd></div>
          <div><dt>详情页转化率排名</dt><dd>{position(detail.rank)}</dd></div>
        </dl>{timing(detail.observedAt, detail.sourceUpdatedAt)}</> : <p>详情页转化率 · {issue(competitionStatus?.detailConversion)}</p>}
    </section>
    <section><h6>APP 列表曝光 · 采集日前一天 {previous}</h6>
      {exposure && matches(exposure, previous, competitionStatus?.yesterdayExposure)
        && Number.isSafeInteger(exposure.value) && exposure.value >= 0
        ? <><dl>
          <div><dt>列表曝光人数</dt><dd>{ctripNumber(exposure.value)}人</dd></div>
          <div><dt>竞争圈平均曝光人数</dt><dd>{ctripNumber(exposure.peer, 2)}人</dd></div>
          <div><dt>列表曝光排名</dt><dd>{position(exposure.rank)}</dd></div>
          <div><dt>曝光至详情页转化率</dt><dd>{percentage(exposure.conversionPercent)}</dd>
            <p><small>竞争圈 {percentage(exposure.peerConversionPercent)}</small></p></div>
          <div><dt>曝光至详情页转化率排名</dt><dd>{exposure.conversionRankUnavailable ? '未提供'
            : validPercent(exposure.conversionPercent) ? position(exposure.conversionRank, '待核验') : '待核验'}</dd></div>
        </dl>{timing(exposure.observedAt, exposure.sourceUpdatedAt)}</> : <p>列表曝光 · {issue(competitionStatus?.yesterdayExposure)}</p>}
      <p><small>列表曝光按日更新，不用于实时曝光预警。</small></p>
    </section>
  </>
}

export function CtripTrafficSummary({ data, completedAt }: {
  data: TrafficData; completedAt?: string
}) {
  if (data.platform && data.platform !== 'Ctrip') return <p>携程流量来源待核验。</p>
  const endDate = typeof data.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.endDate) ? data.endDate : null
  const metrics = [{ field: 'pageViews', label: '浏览次数', unit: '次' },
    { field: 'visitors', label: '浏览访客人数', unit: '人' }, { field: 'orders', label: '平台订单数', unit: '单' }] as const
  return <>
    <p>携程平台口径，与美团曝光/支付口径不同。访客、转化率、曝光分别使用平台公布的名次。</p>
    <CtripCompetition data={data} completedAt={completedAt ?? ''} />
    {endDate && (Array.isArray(data.own) || Array.isArray(data.competitorAverage)) ? ([1, 7, 30] as const).map(days => {
      const last = Date.parse(`${endDate}T00:00:00Z`)
      if (!Number.isFinite(last)) return null
      const dates = Array.from({ length: days }, (_, i) => new Date(last - (days - 1 - i) * 86400_000).toISOString().slice(0, 10))
      const select = (series: unknown) => {
        if (!Array.isArray(series)) return []
        return series.filter((row): row is CtripTrafficDay => row && typeof row === 'object' && dates.includes(row.date))
          .sort((a, b) => a.date.localeCompare(b.date))
      }
      const own = select(data.own), peers = select(data.competitorAverage)
      const total = (rows: CtripTrafficDay[], field: typeof metrics[number]['field']) =>
        rows.length === dates.length && rows.every((row, i) => row.date === dates[i]
          && typeof row[field] === 'number' && Number.isFinite(row[field]) && row[field]! >= 0)
          ? rows.reduce((sum, row) => sum + row[field]!, 0) : null
      const singleRate = (rows: CtripTrafficDay[]) => days === 1 && rows.length === 1 && rows[0].date === endDate
        ? ctripNumber(rows[0].conversionPercent, 2) : '—'
      return <section key={days}><h6>{days === 1 ? '采集日前一天' : `采集日前${days}天`} · {dates[0]} 至 {endDate}</h6><dl>
        {metrics.map(metric => {
          const ownTotal = total(own, metric.field), peerTotal = total(peers, metric.field)
          return <div key={metric.field}><dt>{metric.label}</dt><dd>{ctripNumber(ownTotal, 2)}{metric.unit}</dd>
            <p><small>本店日均 {ctripNumber(ownTotal == null ? null : ownTotal / days, 2)}{metric.unit} · 竞争圈日均 {ctripNumber(peerTotal == null ? null : peerTotal / days, 2)}{metric.unit}</small></p>
          </div>
        })}
        <div><dt>平台转化率</dt><dd>{singleRate(own)}{singleRate(own) === '—' ? '' : '%'}</dd>
          {days === 1 ? <p><small>竞争圈 {singleRate(peers)}{singleRate(peers) === '—' ? '' : '%'}</small></p> : <p><small>未核验跨日口径，不平均每日转化率。</small></p>}
        </div>
      </dl><small>整段日期或数值有缺失时显示 —；浏览访客跨日累计不代表去重人数。</small></section>
    }) : null}
  </>
}
