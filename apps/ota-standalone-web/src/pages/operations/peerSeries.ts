import type { PeerRow, PeerSnapshot, PeerValue } from '../../api/channelHistory'
import { fmt, sign, valid } from './common'

export const metrics = ['exposure','browse','paid'] as const
export type Metric = typeof metrics[number]
export const metricNames = {exposure:'曝光人数',browse:'浏览人数',paid:'支付订单数'}
export const unit = (key:Metric) => key==='paid' ? '单' : '人'
export const hourLabel = (h:number) => String(h).padStart(2,'0')+':00'
export const period = (h:number) => hourLabel(h-2)+'–'+hourLabel(h)
export const display = (v?:PeerValue, delta=false, signed=true) => {
  const n = delta ? v?.delta : v?.value
  const range = delta ? v?.deltaRange : v?.range
  const format = delta && signed ? sign : fmt
  if (range && range.every(valid)) return format(range[0])+' 至 '+format(range[1])
  return format(n)
}
export const exactDelta = (v?:PeerValue) => !v?.deltaRange && valid(v?.delta) ? v.delta : null
export const reason = (v:PeerValue) => {
  if (valid(v.delta) && v.delta<0) return '数据回调待核'
  return v.reason || (v.range || v.deltaRange ? '区间推算' : !valid(v.value) ? '无法推算' : '')
}

export function roundsFor(snapshots:PeerSnapshot[], day:string, series:PeerSnapshot['series']) {
  const entries = snapshots.filter(s=>s.day===day && s.series===series && Number.isInteger(s.hour) &&
    s.hour>=9 && s.hour<=23 && s.hour%2===(series==='joint'?1:0))
    .sort((a,b)=>a.hour-b.hour)
  const rounds:PeerSnapshot[] = []
  for(const entry of entries) {
    const {rows} = entry
    if(!Array.isArray(rows) || rows.filter(r=>r.own).length!==1 ||
      new Set(rows.map(r=>r.poiId)).size!==rows.length ||
      rows.some(r=>!r.poiId || !r.name || !r.ranks || !r.totals || metrics.some(k=>!r[k]))) {
      rounds.push({...entry, rows:[],issue:entry.issue || '本轮榜单不完整，暂停对比。'})
      continue
    }
    const owner = rows.find(r=>r.own)!
    if (rounds.some(s=>s.rows.some(r=>r.own && r.poiId!==owner.poiId))) rounds.length=0
    const previous = rounds.at(-1)
    const adjacent = previous?.hour===entry.hour-2 && previous.rows.find(r=>r.own)?.poiId===owner.poiId
    // Only show a server-provided change if both adjacent records belong to the same series and POI.
    rounds.push({...entry,rows:rows.map(row=>{
      const prior = adjacent && previous.rows.find(r=>r.poiId===row.poiId)
      if(prior) return row
      const missing = (v:PeerValue):PeerValue=>({...v,delta:null,deltaRange:undefined,growth:null,
        reason:v.reason || (!previous ? '首轮基准' : adjacent ? '上轮未入榜' : '上轮不可比')})
      return {...row,exposure:missing(row.exposure),browse:missing(row.browse),paid:missing(row.paid)}
    })})
  }
  return rounds
}

export function participants(rounds:PeerSnapshot[], storeName:string) {
  const own = rounds.at(-1)?.rows.find(row=>row.own)
  if(!own) return []
  const hotels = new Map<string,PeerRow>([[own.poiId,{...own,name:storeName}]])
  for(const s of rounds) {
    if(!s.rows.some(r=>r.own && r.poiId===own.poiId)) continue
    for(const r of s.rows) if(!r.own) hotels.set(r.poiId,r)
  }
  const rows=[...hotels.values()]
  return rows.map(r=>rows.some(other=>other.poiId!==r.poiId && other.name===r.name)
    ? {...r,name:r.name+' · '+r.poiId.slice(-5)} : r)
}

// A shared brand or city prefix can hide every branch name on a narrow axis.
export function labelsFor(hotels:PeerRow[]) {
  const names=hotels.map(r=>r.name.replace(/^\d+\s*·\s*/,'').replace(/[\s·（）()【】]/g,''))
  const labels=names.map(name=>[...name].slice(0,4).join(''))
  const used=new Set<string>()
  return names.map((name,i)=>{
    const peers=names.filter((_,k)=>k!==i && labels[k]===labels[i])
    const letters=[...name]
    let label=labels[i]
    if(peers.length) {
      const offset=letters.findIndex((_,k)=>peers.every(p=>!p.startsWith(letters.slice(0,k+1).join(''))))
      const start=Math.max(0,Math.min(offset-1,letters.length-4))
      label=letters.slice(start,start+4).join('')
    }
    if(!label || used.has(label)) label='店'+(i+1)
    used.add(label)
    return label
  })
}

export function median(rows:PeerRow[], key:Metric) {
  const values = rows.map(r=>exactDelta(r[key])).filter(valid).sort((a,b)=>a-b)
  const n = values.length, middle = Math.floor(n/2)
  return {n,value:n ? (values[middle]+values[n-1-middle])/2 : null}
}
