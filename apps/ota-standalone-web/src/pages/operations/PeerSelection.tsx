import { useEffect, useRef, useState } from 'react'
import type { PeerRow, PeerSnapshot } from '../../api/channelHistory'
import { Icon } from '../../components/ConsoleUi'
import { Badge } from './common'
import { display, exactDelta, metrics, metricNames, unit } from './peerSeries'

type Selection = {
  hotels: PeerRow[]
  selected: PeerRow[]
  change: (ids: Set<string> | null) => void
}

export function Choices({ hotels, selected, change }: Selection) {
  const [search, setSearch] = useState('')
  const peers = hotels.slice(1)
  const query = search.trim().toLowerCase()
  const visible = peers.filter(r => r.name.toLowerCase().includes(query) || r.poiId.includes(query))
  const ids = new Set(selected.slice(1).map(r => r.poiId))
  function toggle(id: string) {
    const next = new Set(ids)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    change(next.size === peers.length ? null : next)
  }
  return <section className="box padded">
    <div className="spread wrap">
      <div className="row wrap">
        <b className="green" aria-live="polite">已选 {ids.size} / {peers.length} 家</b>
        <Badge color="green">{hotels[0].name} · 本店固定</Badge>
      </div>
      <div className="row wrap">
        <label className="search"><Icon name="search" size={15}/>
          <input aria-label="搜索竞对" placeholder="搜索门店名称或编号" type="search" value={search} onChange={e => setSearch(e.target.value)}/></label>
        <button type="button" className="text" onClick={() => { change(null); setSearch('') }}>全选</button>
        <button type="button" className="text" onClick={() => { change(new Set()); setSearch('') }}>清空竞对</button>
      </div>
    </div>
    <div className="pm-choices">{visible.map(r => <label key={r.poiId} title={r.name} className={ids.has(r.poiId) ? 'pm-checked' : ''}>
      <input type="checkbox" checked={ids.has(r.poiId)} aria-label={r.name} onChange={() => toggle(r.poiId)}/>
      <span>{r.name}</span>
    </label>)}</div>
    {!visible.length && <small>{peers.length ? '没有匹配的竞对，已勾选的门店保持不变。' : '本轮暂无可用竞对，保留本店记录。'}</small>}
  </section>
}

function FilterDialog({ hotels, selected, change, close }: Selection & { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState<Set<string> | null>(() => selected.length === hotels.length
    ? null : new Set(selected.filter(r => !r.own).map(r => r.poiId)))
  const chosen = hotels.filter(r => r.own || !draft || draft.has(r.poiId))
  useEffect(() => {
    const modal = ref.current!
    modal.showModal()
    return () => modal.close()
  }, [])
  return <dialog ref={ref} aria-label="筛选竞对" className="pm-picker" onCancel={close}>
    <div className="spread"><h2>筛选竞对</h2>
      <button aria-label="关闭筛选" type="button" className="iconBtn" onClick={close}><Icon name="close" /></button></div>
    <Choices hotels={hotels} selected={chosen} change={setDraft} />
    <div className="spread"><span>已选 <b className="green">{chosen.length - 1}</b> / {hotels.length - 1} 家</span>
      <button type="button" className="primary" onClick={() => { change(draft); close() }}>查看对比</button>
    </div>
  </dialog>
}

export function PeerTotals({ hotels, selected, change, current, metric, select, comparison }: Selection & {
  current: PeerSnapshot; metric: number; select: (index: number) => void; comparison: boolean
}) {
  const [picking, setPicking] = useState(false)
  const owner = hotels[0]
  const comparable = current.rows.filter(row => !row.own && selected.some(h => h.poiId === row.poiId)
    && exactDelta(row[metrics[metric]]) != null).length
  return <section className="box padded pm-totals">
    <div className="spread wrap">
      <div className="row gap"><h2>本店累计</h2><small>{comparison ? (current.hour - 2) + '–' + current.hour + ' 时净增' : '当前时段'}</small></div>
      {comparison && <div className="row">
        <small>本店固定，本轮可比 {comparable} 家</small>
        <button type="button" className="smallBtn" aria-haspopup="dialog" onClick={() => setPicking(true)}>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" stroke="currentColor" fill="none" strokeWidth="1.6">
            <path d="M2 3h16l-6.3 7.6v5.1l-3.4 1.7v-6.8Z" /></svg>
          筛选竞对 {selected.length - 1}/{hotels.length - 1}
        </button>
      </div>}
    </div>
    <div className="pm-triplet">
      {metrics.map((k, i) =>
        <button key={k} type="button" aria-label={metricNames[k]} disabled={!comparison} aria-pressed={comparison && metric === i} onClick={() => select(i)}>
          <span>{metricNames[k]}</span><strong>{display(owner[k])}</strong>
          {comparison && <b className={Number(owner[k].delta) < 0 ? 'red' : 'green'}>
            {display(owner[k], true)} <small>{unit(k)}</small>
          </b>}
        </button>)}
    </div>
    {comparison && picking && <FilterDialog hotels={hotels} selected={selected} change={change} close={() => setPicking(false)}/>}
  </section>
}
