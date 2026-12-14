type MetricCard = {
  id: string; label: string; value?: number; displayValue: string | null; scale?: string | null; suffix?: string | null
  rank?: { position: number; peers: number } | null
  comparisons?: { kind: string; label: string; values: string[]; scale?: string }[]
  peerSourceUpdatedAt?: string
}

export type MeituanCardDataset = {
  provider?: string
  period?: string
  businessDate?: string
  observedAt?: string
  sourceUpdatedAt?: string
  sourceUpdatedAtText?: string
  publicationStatus?: string
  cards?: MetricCard[]
  rates?: (MetricCard & { source: 'PLATFORM' | 'CALCULATED' })[]
}

const sameMinute = (a?: string, b?: string) =>
  Math.floor(Date.parse(a ?? '') / 60_000) === Math.floor(Date.parse(b ?? '') / 60_000)
const comparisonText = (item: NonNullable<MetricCard['comparisons']>[number], suffix?: string | null) => {
  const raw = item.values.join(' ')
  return item.label === '同行均值' && item.values.length === 1 && /^-?\d[\d,]*(?:\.\d+)?$/.test(item.values[0])
    ? raw + (item.scale ?? '') + (suffix ?? '') : raw
}
const validRank = (rank: MetricCard['rank']) => rank && Number.isSafeInteger(rank.position)
  && Number.isSafeInteger(rank.peers) && rank.position > 0 && rank.peers >= rank.position

const liveRates = [
  { id: 'EXPOSURE_TO_BROWSE', label: '曝光至浏览转化率', source: 'CALCULATED' },
  { id: 'PAY_ORDER_CNT_UV', label: '支付转化率', source: 'PLATFORM' },
] as const

function LiveRate({ dataset, metric }: { dataset: MeituanCardDataset; metric: typeof liveRates[number] }) {
  const candidates = Array.isArray(dataset.rates) ? dataset.rates.filter(rate => rate?.id === metric.id) : []
  const rate = candidates.length === 1 ? candidates[0] : null
  const platform = metric.source === 'PLATFORM'
  if (rate?.label !== metric.label || rate.source !== metric.source || rate.suffix !== '%' || rate.scale
    || typeof rate.value !== 'number' || !Number.isFinite(rate.value) || rate.value < 0 || rate.value > 100
    || typeof rate.displayValue !== 'string' || !/^\d+(?:\.\d+)?$/.test(rate.displayValue)
    || Number(rate.displayValue) !== rate.value
    || (platform && !sameMinute(rate.peerSourceUpdatedAt, dataset.sourceUpdatedAt))) {
    return <div><dt>{metric.label}</dt><dd>—</dd><p><small>本次未核验</small></p></div>
  }
  // Calculated rates have no platform rank. Never borrow the adjacent volume card's rank.
  const peers = platform && Array.isArray(rate.comparisons)
    ? rate.comparisons.filter(item => item?.label === '同行均值') : []
  const peer = peers.length === 1 && !peers[0].scale && Array.isArray(peers[0].values)
    && peers[0].values.length === 1 ? peers[0].values[0] : null
  const showPeer = typeof peer === 'string' && /^\d+(?:\.\d+)?$/.test(peer) && Number(peer) <= 100
  return <div><dt>{metric.label}</dt><dd>{rate.displayValue}%</dd>
    <p><small>{platform ? '平台提供' : '按浏览人数 ÷ 曝光人数计算'}</small></p>
    <p><small>同行排名 {platform && validRank(rate.rank) ? rate.rank!.position + '/' + rate.rank!.peers : '未提供'}</small></p>
    {platform ? <p><small>同行均值 {showPeer ? peer + '%' : '未提供'}</small></p> : null}
  </div>
}

export function MeituanMetricCards({ dataset, today, className }: {
  dataset: MeituanCardDataset; today: boolean; className?: string
}) {
  const updated = Date.parse(dataset.sourceUpdatedAt ?? ''), observed = Date.parse(dataset.observedAt ?? '')
  const day = (ms: number) => new Date(ms + 8 * 3600_000).toISOString().slice(0, 10)
  const verified = today && dataset.provider === 'MEITUAN' && dataset.period === 'TODAY'
    && dataset.publicationStatus === 'VERIFIED_LIVE' && updated <= observed
    && day(updated) === dataset.businessDate && day(observed) === dataset.businessDate
  return <dl className={className}>
    {dataset.cards?.map(card => {
      const peerVerified = !today || sameMinute(card.peerSourceUpdatedAt, dataset.sourceUpdatedAt)
      const comparisons = peerVerified ? card.comparisons?.filter(item => item.label === '同行均值' || item.label === '较上期') : undefined
      return <div key={card.id}><dt>{card.label}</dt><dd>{card.displayValue ?? '—'}{card.scale}{card.suffix}</dd>
        {peerVerified && validRank(card.rank) ? <p><small>同行排名 {card.rank!.position}/{card.rank!.peers}</small></p>
          : today ? <p><small>同行排名待采集</small></p> : null}
        {comparisons?.map(item => <p key={item.kind + ':' + item.label}><small>{item.label} {comparisonText(item, card.suffix)}</small></p>)}
      </div>
    })}
    {verified ? liveRates.map(metric => <LiveRate key={metric.id} dataset={dataset} metric={metric} />) : null}
  </dl>
}
