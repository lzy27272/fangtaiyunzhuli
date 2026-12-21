import { useRef, useState, type CSSProperties } from 'react'
import { Icon, PlatformIcon } from '../components/ConsoleUi'
import {
  channel, ctripKeys, exportTable, format, gap, isRate, isScore, overviewKeys, qunarKeys,
  sortedPeers, tabs, titles, units, type Comparison, type HotelRow, type Metric, type Tab,
} from '../domain/competition'

function tone(rank: number | null, size: number) {
  return !rank || !size ? 'unranked' : rank / size <= .3 ? 'best' : rank / size <= .7 ? 'mid' : 'low'
}

function Gap({ data, metric }: { data: Comparison; metric: Metric }) {
  const n = gap(data, metric)
  if (n == null) return <span className="cb-gap">—</span>
  const v = Math.abs(n) < .005 ? 0 : n
  const suffix = isRate(metric) ? ' 个百分点' : isScore(metric) ? ' 分' : '%'
  return <span className={'cb-gap ' + (v > 0 ? 'up' : v < 0 ? 'down' : '')} title="与同行平均相比">
    {!channel(metric) && <small>较同行</small>}{v > 0 ? '+' : v < 0 ? '−' : ''}{Math.abs(v).toFixed(2)}{suffix}
  </span>
}

function Rank({ rank, size }: { rank: number | null; size: number }) {
  return <span className={'cb-rank ' + tone(rank, size)}>{rank ? <>{rank}<small>/ {size}</small></> : '—'}</span>
}

function Summary({ data }: { data: Comparison }) {
  const { own, average, size, priceCount, peers, qunarPending } = data
  return <section className="cb-panel">
    <div className="cb-bar">
      <div className="cb-heading"><h2>本店与同行</h2>携程后台综合经营 · {peers.length} 家同行</div>
      <div className="cb-legend"><span className="best">前 30%</span><span className="mid">中间 40%</span><span className="low">后 30%</span></div>
    </div>
    <div className="cb-cards">
      {overviewKeys.map(k => {
        const total = k === 'adr' ? priceCount : size
        return <article className={'cb-card ' + tone(own.ranks[k], total)} key={k}>
          <div className="cb-caption"><b>{titles[k]} <small>{units[k]}</small></b><Gap data={data} metric={k} /></div>
          <div className="cb-figures">
            <Rank rank={own.ranks[k]} size={total} />
            <div className="cb-pair">
              <div>本店<b>{format(own, k)}</b></div><div>同行<span>{format(average, k)}</span></div>
            </div>
          </div>
        </article>
      })}
    </div>
    <div className="cb-channels" aria-label="渠道对比">
      <div className="cb-channel-head">
        <b>渠道对比</b>
        {ctripKeys.map(k => <div key={k} className="cb-channel-values">
          <b>{titles[k]}</b><span>排名</span><span>本店</span><span>同行</span><span>差距</span>
        </div>)}
      </div>
      {(['ctrip', 'qunar'] as const).map(tab => <div className="cb-channel" key={tab}>
        <b><PlatformIcon name={tab === 'ctrip' ? 'CTRIP' : 'QUNAR'} />{tabs[tab].title}</b>
        {tabs[tab].keys.map(k => <div key={k} className="cb-channel-values">
          <span className="cb-mobile">{titles[k]}</span>
          {tab === 'qunar' && qunarPending && k !== 'qunarCommentScore'
            ? <span className="cb-pending">待核验</span>
            : <><Rank rank={own.ranks[k]} size={size} />
              <b><span className="cb-mobile">本店 </span>{format(own, k)}</b>
              <span><span className="cb-mobile">同行 </span>{format(average, k)}</span>
              <Gap data={data} metric={k} /></>}
        </div>)}
      </div>)}
    </div>
  </section>
}

function Export({ code, date, tab, rows }: { code: string; date: string; tab: Tab; rows: HotelRow[] }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const [copied, setCopied] = useState('')
  const [table, setTable] = useState({ tsv: '', csv: '' })
  const copy = async () => {
    area.current?.select()
    try {
      await navigator.clipboard.writeText(table.tsv)
      setCopied('已复制，请在 Excel 中粘贴。')
    } catch { setCopied('表格已选中，请按 Ctrl+C 或长按复制。') }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([table.csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = code + '-' + tabs[tab].title + '-' + date + '.csv'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <form id="cb-export" onSubmit={event => {
    event.preventDefault()
    setTable(exportTable(date, tab, rows)); setCopied('')
    dialog.current?.showModal()
  }}>
    <dialog ref={dialog} aria-label="导出明细">
      <h2>{tabs[tab].title} · {rows.length} 家酒店</h2>
      <p role="status">{copied || '包含本店及当前筛选的全部同行，可直接复制到 Excel。'}</p>
      <textarea ref={area} aria-label="表格数据" readOnly value={table.tsv} />
      <div className="cb-actions">
        <button type="button" className="cb-info" onClick={() => dialog.current?.close()}>关闭</button>
        <button type="button" className="cb-info" onClick={() => void copy()}>复制表格</button>
        <button type="button" className="cb-primary" onClick={download}>下载 CSV</button>
      </div>
    </dialog>
  </form>
}

function Pager({ page, total, change }: { page: number; total: number; change: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const start = Math.max(1, Math.min(page - 2, pages - 4))
  return <div className="cb-pager">
    <span>{total} 家同行</span>
    <button type="button" aria-label="上一页" disabled={page === 1} onClick={() => change(page - 1)}>‹</button>
    {Array.from({ length: Math.min(5, pages) }, (_, i) => start + i).map(p =>
      <button type="button" aria-current={page === p ? 'page' : undefined} key={p} onClick={() => change(p)}>{p}</button>)}
    <button type="button" aria-label="下一页" disabled={page >= pages} onClick={() => change(page + 1)}>›</button>
  </div>
}

const pageSize = 6
const labels: Record<Tab, string> = {
  overall: '综合数据未拆分渠道，均价按间夜加权', ctrip: '转化率采用携程详情页口径',
  qunar: '转化率采用去哪儿详情页口径', dual: '同一酒店双渠道并排展示',
}
const titlesWithChannel = (k: Metric, tab: Tab) => (tab === 'dual' ? channel(k) : '') + titles[k]

export function CompetitionResults({ data, code, date, collectedAt, historical }: {
  data: Comparison; code: string; date: string; collectedAt: string | null; historical?: boolean
}) {
  const [tab, setTab] = useState<Tab>('overall')
  const [sort, setSort] = useState<Metric>('amount')
  const [desc, setDesc] = useState(true)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const { own, average, peers, size, qunarPending } = data
  const columns = tabs[tab].keys
  const visible = sortedPeers(peers, search, sort, desc)
  const rows = [own, average, ...visible.slice((page - 1) * pageSize, page * pageSize)]
  const max = peers.reduce((v, r) => Math.max(v, r.values[sort] ?? 0), 0)
  const canSort = (k: Metric) => own.values[k] != null || peers.some(r => r.values[k] != null)
  function choose(next: Tab) {
    setTab(next)
    setSort(tabs[next].keys.find(canSort) ?? tabs[next].keys[0])
    setPage(1); setDesc(true); setSearch('')
  }
  function sortBy(k: Metric) {
    setSort(k); setDesc(k === sort ? !desc : true); setPage(1)
  }
  const note = qunarPending && (tab === 'qunar' || tab === 'dual') ? '去哪儿访客与转化率待核验' : labels[tab]
  return <>
    <Summary data={data} />
    <section className="cb-panel cb-details">
      <div className="cb-bar">
        <div className="cb-heading"><h2>同行明细</h2>共 {size} 家，含本店</div>
        <label className="cb-search">
          <Icon name="search" size={16} />
          <input type="search" value={search} placeholder="搜索酒店名称或编号" aria-label="搜索酒店名称或编号" onChange={event => { setSearch(event.target.value); setPage(1) }} />
        </label>
      </div>
      <div className="cb-tabs" aria-label="同行明细渠道">
        {(Object.keys(tabs) as Tab[]).map(id => <button type="button" key={id} aria-pressed={tab === id} onClick={() => choose(id)}>
          {id === 'overall' ? <Icon name="chart" size={16} /> : id === 'dual' ? <span aria-hidden="true">⇄</span>
            : <PlatformIcon name={id === 'ctrip' ? 'CTRIP' : 'QUNAR'} size={19} />}
          {tabs[id].title}
        </button>)}
        <span>{note}</span>
      </div>
      <label className="cb-mobile cb-sort">排名依据
        <select aria-label="排名依据" value={sort} onChange={e => sortBy(e.target.value as Metric)}>
          {columns.filter(canSort).map(k => <option key={k} value={k}>{titlesWithChannel(k, tab)}</option>)}
        </select>
      </label>
      <table className={'cb-grid cb-' + tab} aria-label={tabs[tab].title + '排行'}>
        <thead>
          <tr><th>排名</th><th>酒店名称</th>{columns.map(k => {
            const name = <>{tab === 'dual' && <span className={channel(k) === '携程' ? 'cb-ct' : 'cb-qn'}>{channel(k)}<br /></span>}{titles[k]}{units[k] && '（' + units[k] + '）'}</>
            return <th key={k} aria-sort={sort === k ? desc ? 'descending' : 'ascending' : undefined}>
              {canSort(k) ? <button type="button" onClick={() => sortBy(k)}>{name}<span aria-hidden="true">{sort === k ? desc ? ' ↓' : ' ↑' : ' ↕'}</span></button> : name}
            </th>
          })}</tr>
        </thead>
        <tbody>
          {rows.map(r => {
            const rank = r.ranks[sort]
            return <tr key={r.id} className={'cb-' + r.kind}>
              <td><span className={rank && rank <= 3 ? 'cb-top' + rank : ''}>{rank ?? '—'}</span></td>
              <td title={r.name + (r.kind !== 'average' ? ' · ' + r.id : '')}>
                <div><span>{r.name}</span>{r.kind === 'own' && <b>本店</b>}{r.kind === 'average' && <small> · {peers.length} 家</small>}</div>
              </td>
              {columns.map(k => {
                const bar = k === sort && r.kind === 'peer' && !isScore(k) && r.values[k] != null && max > 0
                return <td key={k} data-label={titlesWithChannel(k, tab)} className={sort === k ? 'cb-highlight' : undefined}>
                  <span className={bar ? 'cb-meter' : undefined}
                    style={bar ? { '--fraction': Math.max(0, (r.values[k] ?? 0) * 95 / max) + '%' } as CSSProperties : undefined}>
                    {isScore(k) && r.values[k] != null && <span className="cb-star" aria-hidden="true">★</span>}
                    {format(r, k)}
                  </span>
                </td>
              })}
            </tr>
          })}
        </tbody>
      </table>
      {!visible.length && <div className="cb-empty">未找到匹配的同行酒店</div>}
      <div className="cb-foot">
        <span>按{titlesWithChannel(sort, tab)}排名 · 本店及同行平均固定展示</span>
        <Pager page={page} total={visible.length} change={setPage} />
      </div>
    </section>
    <div className="cb-source">携程经营日报 · {date} 营业日
      {historical && ' · 已导入历史日报'}
      {collectedAt && Number.isFinite(Date.parse(collectedAt)) && ' · 采集于 ' + new Date(collectedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}
      。排名含本店，同行均值不含本店。{qunarPending && '去哪儿访客与转化率待核验，暂不参与比较。'}
    </div>
    <Export code={code} date={date} tab={tab} rows={[own, ...visible]} />
  </>
}
