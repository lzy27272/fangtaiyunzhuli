import type { Operations, Pms } from '../api/operations'
import type { SimulationHotelView } from '../api/business'
import type { HotelSummary } from './StoreConsolePage'
import type { Tone } from '../components/ConsoleUi'

type State = { tone: Tone; label: string }
type Kind = 'FAULT' | 'SETUP' | 'PAUSED' | 'UNKNOWN'
export type Filter = 'ALL' | 'NORMAL' | Kind
export const filters: Record<Filter, string> = {
  ALL: '全部状态', NORMAL: '正常', FAULT: '运行异常', SETUP: '待配置', PAUSED: '已暂停', UNKNOWN: '状态待确认',
}

export type Health = { state: Exclude<Filter, 'ALL'>; label: string; flags: Set<Kind>; faults: number }

// Count distinct affected sources once, even when the same issue is present
// in both an open incident and the polling result. One hotel may have both
// an operational failure and a deliberately paused or unconfigured channel.
export function classify(summary: HotelSummary, pms: State, broadcast: State,
  channels: Array<{platformCode: string; state: State}>): Health {
  const flags = new Set<Kind>()
  const faults = new Map<string, string>()
  const fault = (key: string, label: string) => { flags.add('FAULT'); faults.set(key, label) }
  if (summary.unavailable || summary.cloudReadError || !summary.monitor || !summary.wecom ||
    summary.cloudViews?.some(v=>v.status==='UNAVAILABLE')) flags.add('UNKNOWN')
  if (!summary.hotel.collectionEnabled) flags.add('PAUSED')
  else if (pms.label === '待接入' || /首次采集/.test(pms.label)) flags.add('SETUP')
  else if (summary.monitor && !summary.unavailable) {
    if (pms.tone === 'error' || /过期|数据未齐|部分数据|已采集 /.test(pms.label)) fault('PMS', 'PMS ' + pms.label)
    else if (pms.tone !== 'ok') flags.add('UNKNOWN')
  }
  for (const {platformCode, state} of channels) {
    const view = summary.cloudViews?.find(v=>v.platformCode === platformCode)
    if ((summary.cloudReadError && view) || view?.status==='UNAVAILABLE' || /状态读取失败/.test(state.label)) flags.add('UNKNOWN')
    else if (state.tone==='muted' && /暂停|停用/.test(state.label)) flags.add('PAUSED')
    else if (state.tone==='error' || /待修复|未更新|待更新|未形成/.test(state.label) ||
      (state.tone!=='ok' && /部分数据/.test(state.label)) ||
      (view?.binding && ['LOGIN_REQUIRED','STORE_UNVERIFIED'].includes(view.status))) {
      const source = ({CTRIP:'携程',MEITUAN:'美团',FLIGGY:'飞猪',DOUYIN:'抖音',QUNAR:'去哪儿',TONGCHENG:'同程'} as Record<string,string>)[platformCode] || '渠道'
      fault(platformCode, source + (view?.status==='LOGIN_REQUIRED' ? '需登录' : '采集异常'))
    } else if (/待映射|待登录|待核对本店|待确认门店|首次采集|待适配/.test(state.label)) flags.add('SETUP')
    else if (state.tone!=='ok') flags.add('UNKNOWN')
  }
  if (broadcast.label==='已暂停') flags.add('PAUSED')
  else if (broadcast.label==='未配置') flags.add('SETUP')
  else if (broadcast.tone==='error' || broadcast.label==='上游数据待处理') fault('WECOM',broadcast.label)
  else if (broadcast.tone!=='ok') flags.add('UNKNOWN')
  for (const incident of summary.incidents) {
    const code=incident.type+' '+(incident.directionCode??'')
    if (/CLOSED|RESOLVED/i.test(incident.status) || /DEVICE.*OFFLINE|OFFLINE.*DEVICE/i.test(code)) continue
    const source=/BROADCAST|DELIVERY|WECOM|MESSAGE/i.test(code)?'WECOM':incident.sourceCode||'PMS'
    if (!faults.has(source)) fault(source,'有未处理异常')
  }
  const state = (['FAULT','SETUP','PAUSED','UNKNOWN'] as const).find(flag=>flags.has(flag)) ?? 'NORMAL'
  return { state, flags, faults: faults.size, label: faults.values().next().value ?? filters[state] }
}

export type DirectoryReport = {
  date: string; now: string; summary: Pms; covered: number; values: Map<string,Pms>
}
export function directoryReport(data: Operations, hotels: SimulationHotelView[]): DirectoryReport {
  const values = new Map<string,Pms>()
  const {date,now,group} = data
  if (!Number.isFinite(Date.parse(now)) || group.summary.businessDate!==date ||
    new Date(Date.parse(now)+8*3600000).toISOString().slice(0,10)!==date) throw Error('营业日不符')
  for (const store of data.stores) {
    const matches=hotels.filter(h=>h.hotelId===store.hotelId && h.hotelCode===store.hotelCode && h.lifecycleStatus!=='DELETED')
    if (matches.length!==1 || values.has(store.hotelId)) throw Error('门店范围已变更')
    values.set(store.hotelId,store.pms)
  }
  return {date,now,values,summary:group.summary,covered:group.covered}
}

export function pmsStatus(pms: Pms | undefined, date: string, now: string) {
  if (!pms || !Number.isFinite(Date.parse(pms.observedAt??''))) return '缺数'
  if (pms.businessDate!==date) return '跨日'
  const elapsed=Date.parse(now)-Date.parse(pms.observedAt!)
  return elapsed>3600000?'已过时':elapsed>=0?'':'待核验'
}
