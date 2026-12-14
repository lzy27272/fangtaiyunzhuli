import { validMetricDay } from '../ota-channel-metrics.mjs'
import { validateRoomConfig } from './rooms.mjs'
import { invalid, labels, safeText, unique, day, iso } from './shared.mjs'

export const defaults = {
  enabled:false, alerts:false, briefs:false, forecast:false, inventory:false,
  quietStart:23, quietEnd:9, send23:false, region:'', owners:{}, circles:{}, holidays:[],
  roomConfig:{mappings:[],tags:[],controls:[],overbook:[],holidays:[]},
  thresholds:{traffic:[10,20,30], orders:[15,25,40], click:[1,2,3], conversion:[0.5,1,2], rank:[10,20,30]},
  targets:[], competitors:[], prices:[], disabledMetrics:[], disabledPlatforms:[],
}
const roles = ['ota','frontDesk','manager','revenue','marketing','repair','technical','backup','area','group','night','delegate']
const text = (v,n) => safeText(v,n)
const number = (v,max = 1e9) => Number.isFinite(v) && v >= 0 && v <= max ? v : invalid()
const pick = (v, options) => options.includes(v) ? v : invalid()
const date = v => validMetricDay(v) ? v : invalid()
const list = (xs,fn,limit = 500) => Array.isArray(xs) && xs.length <= limit ? xs.map(x => fn(x)) : invalid()
const obj = x => x && Object.getPrototypeOf(x) === Object.prototype ? x : invalid()
const subset = (x,keys,project) => Object.fromEntries(Object.entries(obj(x)).map(([k,v])=>[pick(k, keys), project(v,k)]))
const owner = v => typeof v === 'string' && /^[\w.\-@]{1,64}$/u.test(v) ? v : invalid()
const platform = v => pick(v,['MEITUAN','CTRIP','PMS'])
const idx = v => typeof v === 'string' && /^[\p{L}\p{N} ._\-（）()]{1,40}$/u.test(v) && !Object.hasOwn(Object.prototype,v) ? v.trim() || invalid() : invalid()
function target(row) {
  const {date:d,...values} = obj(row)
  if (!Object.keys(values).length || typeof d !== 'string' || !(validMetricDay(d) || /^(?:weekday|weekend|20\d\d(?:-(?:0[1-9]|1[0-2]))?)$/.test(d))) invalid()
  return {date:d,...subset(values,['occ','revenue','adr','revpar'], (v,k) => number(v,k === 'occ' ? 100 : 1e12))}
}
const choices = {
  region:v => v === '' ? '' : idx(v),
  owners:v => subset(v,roles,x=> Array.isArray(x) ? unique(list(x,owner,32)) : owner(x)),
  circles:v => subset(v,['MEITUAN','CTRIP'],x=>text(x,60)),
  holidays:v => unique(list(v,date)),
  targets:v => {
    const rows = list(v,target,1500)
    if (unique(rows.map(r=>r.date)).length !== rows.length) invalid()
    return rows
  },
  thresholds:v => subset(v,Object.keys(defaults.thresholds), x => {
    const a = list(x,t=>number(t,1000),3)
    if (a.length !== 3 || !(0 < a[0] && a[0] < a[1] && a[1] < a[2])) invalid()
    return a
  }),
  disabledMetrics:v => unique(list(v,x=>pick(x,Object.keys(labels)))),
  disabledPlatforms:v => unique(list(v,x=>pick(x,['MEITUAN','CTRIP']))),
  roomConfig:v => { try { return validateRoomConfig(obj(v)) } catch { invalid() } },
  competitors:v => list(v,x=>({name:text(x.name,60),tier:pick(x.tier,['direct','similar','circle'])}),50),
  prices:v => list(v,x=>{
    if (!(x.min <= x.normal && x.normal <= x.max)) invalid()
    return {roomType:text(x.roomType,60),min:number(x.min),max:number(x.max),normal:number(x.normal)}
  },100),
}
function checked(k,v) {
  if (!Object.hasOwn(defaults,k)) invalid()
  if (typeof defaults[k] === 'boolean') return typeof v === 'boolean' ? v : invalid()
  if (k === 'quietStart' || k === 'quietEnd') return Number.isInteger(v) ? number(v,23) : invalid()
  return choices[k](v)
}
function layer(base,patch) {
  const merged = {...base,...patch}
  for (const k of ['thresholds','owners','circles']) merged[k] = {...base[k],...patch?.[k]}
  return merged
}
export const groupDefaults = cfg => layer(defaults,cfg.base)
export function effective(cfg, id) {
  const own = cfg.stores[id], region = own?.region
  const value = layer(layer(groupDefaults(cfg),region ? cfg.regions[region] : {}),own)
  if (value.quietStart === value.quietEnd) invalid()
  return value
}
export function configure(cfg, body, stores, actor, now) {
  if (cfg.revision !== body.revision) invalid('CONFLICT')
  const {scope,hotelId,patch} = body
  const target = scope === 'group' ? cfg.base : scope === 'region' ? (cfg.regions[idx(body.region)] ??= {})
    : scope === 'store' && stores.some(s=>s.hotelId === hotelId) ? (cfg.stores[hotelId] ??= {}) : invalid()
  const keys = Object.keys(obj(patch))
  if (!keys.length) invalid()
  for (const k of keys) {
    if (!Object.hasOwn(defaults,k) || (scope !== 'store' && ['region','roomConfig','circles'].includes(k))) invalid()
    if (patch[k] === null) delete target[k]
    else target[k] = checked(k, patch[k])
  }
  for (const s of stores) {
    const config = effective(cfg,s.hotelId)
    if (scope === 'store' && s.hotelId !== hotelId || scope === 'region' && config.region !== body.region.trim()) continue
    const history = cfg.changes[s.hotelId] ??= []
    history.push({at:iso(now),actor,action:'configure',scope,summary:({group:'集团',store:'门店',region:'区域'})[scope]+'调整 '+keys.join('、'),
      values:Object.fromEntries(keys.map(k=>[k,config[k]]))})
    cfg.changes[s.hotelId] = history.filter(x=>Date.parse(x.at) >= now - 1096*86400000)
  }
  cfg.revision++
}
export function entryFor(input, config, now, admin) {
  const {type} = obj(input)
  if (!admin && type !== 'action') invalid('FORBIDDEN')
  if (type === 'scenario') return {type,label:text(input.label,30),nights:number(input.nights,10000),price:number(input.price),fee:number(input.fee)}
  if (type === 'audit') {
    const d = date(input.date)
    if (d >= day(now) || !(number(input.rooms,100000) > 0) || !Number.isInteger(input.rooms) ||
      number(input.sold,100000) > input.rooms || input.confirmed !== true) invalid()
    return {type,date:d,rooms:input.rooms,sold:input.sold,revenue:number(input.revenue),source:'MANUAL_NIGHT_AUDIT'}
  }
  const base = {type,platform:platform(input.platform)}
  if (type === 'action') return {...base,summary:text(input.summary,160)}
  if (type === 'promotion') {
    if (base.platform==='PMS') invalid()
    const result={...base,campaign:text(input.campaign,80),restrictions:text(input.restrictions,100)}
    for (const k of ['attributedOrders','organicVisitors']) {
      if(input[k]!=null) result[k]=Number.isSafeInteger(input[k]) ? number(input[k]) : invalid()
    }
    return result
  }
  if (type === 'price') {
    if (typeof input.comparable !== 'boolean' || !config.competitors.some(c=>c.name===input.competitor)
      || date(input.stayDate)<day(now) || !(input.price>0 && input.ownPrice>0)) invalid()
    return {...base,stayDate:input.stayDate,roomType:text(input.roomType,60),competitor:input.competitor,
      price:number(input.price),ownPrice:number(input.ownPrice),conditions:text(input.conditions,150),comparable:input.comparable}
  }
  if (type === 'cost') return {...base, ...Object.fromEntries(['fee','subsidy','spend','attributedRevenue','revenue','refund'].map(k=>[k,number(input[k])]))}
  invalid()
}
