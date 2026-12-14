export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
export const iso = ms => new Date(ms).toISOString()
export const local = ms => iso(ms + 8 * HOUR)
export const day = ms => local(ms).slice(0, 10)
export const clock = ms => local(ms).slice(11, 16)
export const time = ms => new Date(ms + 8 * HOUR).getUTCHours()
export const at = (date, h = 0) => Date.parse(date + 'T00:00:00+08:00') + h * HOUR
export const jointHours = [9,11,13,15,17,19,21,23]
export const round = n => Number.isFinite(n) ? Math.round(n * 100) / 100 : null
export const nonnegative = n => Number.isFinite(n) && n >= 0 ? n : null
export const ratio = (n, d, scale = 1) => Number.isFinite(n) && Number.isFinite(d) && d > 0 ? round(n * scale / d) : null
export const difference = (a,b) => Number.isFinite(a) && Number.isFinite(b) ? round(a - b) : null
export const sum = ns => ns.length && ns.every(Number.isFinite) ? round(ns.reduce((a,b)=>a+b,0)) : null
export const mean = ns => ratio(sum(ns), ns.length)
export const value = (n, suffix = '') => Number.isFinite(n) ? round(n) + suffix : '待核验'
export const platformName = p => ({ MEITUAN:'美团',CTRIP:'携程',PMS:'酒店系统' }[p] ?? '渠道')
export const labels = {
  EXPOSURE_UV:'曝光', BROWSE_UV:'浏览', PAID_ORDER_COUNT:'支付订单', PAY_ORDER_CNT_UV:'支付转化率',
  EXPOSURE_TO_BROWSE:'曝光至浏览转化率', APP_VISITORS:'APP 访客', APP_DETAIL_CONVERSION:'APP 详情页转化率',
  APP_LIST_EXPOSURE:'APP 列表曝光', APP_EXPOSURE_CONVERSION:'APP 曝光至详情页转化率',
}
export const invalid = (reason='INVALID') => { throw new Error('OPERATIONS_' + reason) }
export const quiet = (h, {quietStart:s,quietEnd:e}) => s < e ? h >= s && h < e : h >= s || h < e
export const briefWindow = (now,c) => jointHours.includes(time(now)) && (time(now) === 23
  ? c.send23 && (c.quietStart === 23 || !quiet(23,c)) : !quiet(time(now),c))
export const unique = rows => [...new Set(rows)]
export function closest(rows, target, get, tolerance = 15 * MIN) {
  let found, distance = Infinity
  for (const row of rows) {
    const d = Math.abs(get(row) - target)
    if (d <= tolerance && d < distance) { found = row; distance = d }
  }
  return found
}
export const safeText = (s, limit=80) => typeof s === 'string' && s.trim().length > 0 && s.length <= limit &&
  !/[\u0000-\u001f<>@]|https?:|www\.|(?:密码|令牌|验证码|住客|身份证|订单号|cookie|token|secret|webhook|bearer)|\d{8,}/iu.test(s) ? s.trim() : invalid()
