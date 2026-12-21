// Conditional estimates only. The platform supplies relative scores and competition
// ranks, not peer counts. Daily and live samples differ in conversion precision.
const METRICS = ['P_LL_EXPOSE', 'P_LL_VIEW', 'P_ZH_VIEW', 'P_ZH_PAY']
const NO_MATCH = '榜单分值或名次与本店基准不一致'
const TOO_MANY = '候选范围过大，无法可靠推算'
const missing = reason => ({ value: null, reason })
const count = n => Number.isSafeInteger(n) && n >= 0
const idOf = v => typeof v === 'string' || Number.isSafeInteger(v) ? String(v).trim() : ''
const numeric = v => typeof v === 'number' || (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim())) ? Number(v) : NaN

function readBoard(fields, metric, names) {
  const matches = fields.filter(f => f?.aiMetricName === metric)
  const rows = matches[0]?.roundRanks
  const entries = new Map()
  const groups = []
  const board = { entries, groups }
  if (!Array.isArray(rows) || !rows.length) return { ...board, issue: '缺少榜单' }
  if (matches.length !== 1 || rows.length > 500) return { ...board, issue: '榜单重复或行数异常' }
  for (const row of rows) {
    const id = idOf(row?.poiId)
    const rank = numeric(row?.rank)
    const pct = numeric(row?.percent)
    const score = Math.round(pct * 100)
    if (!id || entries.has(id) || !Number.isInteger(rank) || rank < 1 || rank > rows.length ||
        !Number.isFinite(pct) || pct < 0 || pct > 100 || Math.abs(pct * 100 - score) > 1e-6) {
      board.issue = '榜单门店、名次或分值异常'
      continue
    }
    entries.set(id, { id, rank, score })
    if (!names.has(id)) names.set(id, String(row.poiName || id).trim().slice(0, 180))
  }
  const sorted = [...entries.values()].sort((a, b) => a.rank - b.rank)
  for (const [index, item] of sorted.entries()) {
    const previous = groups.at(-1)
    if (previous?.rank === item.rank) {
      if (item.score !== previous.score) board.issue = '并列名次的分值不一致'
      previous.ids.push(item.id)
    } else {
      if (item.rank !== index + 1 || previous?.score < item.score) board.issue = '名次与榜单顺序不一致'
      groups.push({ rank: item.rank, score: item.score, ids: [item.id] })
    }
  }
  if (!board.issue && groups[0]?.score !== 10000) board.issue = '缺少有效榜首'
  return board
}

// Rational arithmetic avoids binary rounding at a displayed half-unit boundary.
// For a conversion rounded to 5 decimal places the common scale cancels.
function rate(n, d, rounded) {
  if (rounded) return [(200000n * n + d) / (2n * d), 1n]
  return [n, d]
}
const cmp = ([a, b], [c, d]) => a * d - b * c
const ceil = (n, d) => (n + d - 1n) / d
function fractionKey([a, b]) {
  let x = a, y = b
  while (y) [x, y] = [y, x % y]
  return `${a / x}/${b / x}`
}

// Invert the optional 5-place rounding, then the relative score constraint
// (2s-1) * leader <= 20000 * value < (2s+1) * leader. s is in 0.01 points.
function counts(lo, hi, d, rounded) {
  if (!rounded) return [lo, hi]
  return [lo > 0n ? ceil((2n * lo - 1n) * d, 200000n) : 0n, ceil((2n * hi + 1n) * d, 200000n) - 1n]
}
function leaderRange([a, b], score, d, rounded) {
  const scaled = a * 20000n * (rounded ? 1n : d)
  const s = BigInt(2 * score)
  return counts(scaled / ((s + 1n) * b) + 1n, scaled / ((s - 1n) * b), d, rounded)
}
function rowRange([a, b], score, d, rounded) {
  const scaled = a * (rounded ? 1n : d)
  const s = BigInt(2 * score)
  return counts(s ? ceil((s - 1n) * scaled, 20000n * b) : 0n, ceil((s + 1n) * scaled, 20000n * b) - 1n, d, rounded)
}

function extend(bounds, id, low, high) {
  const prev = bounds.get(id)
  bounds.set(id, prev ? [Math.min(prev[0], low), Math.max(prev[1], high)] : [low, high])
}

// A tied group must share one rate. Retain every possible count, including
// different integers rounding to the same rate. Do not truncate an enumeration.
function matchGroup(group, leader, rounded, work) {
  let common
  for (const { id, d, fixed } of group.members) {
    const candidates = new Map()
    let [lo, hi] = rowRange(leader, group.score, d, rounded)
    if (fixed !== undefined) {
      if (fixed < lo || fixed > hi) return []
      lo = hi = fixed
    }
    if (hi > Number.MAX_SAFE_INTEGER || hi - lo + 1n > work.left) throw new RangeError(TOO_MANY)
    for (let n = lo; n <= hi; n++) {
      work.left--
      const r = rate(n, d, rounded)
      if (group.rank === 1 && cmp(r, leader) !== 0n) continue
      const key = fractionKey(r)
      if (common && !common.has(key)) continue
      const candidate = candidates.get(key) || common?.get(key) || { r, values: new Map() }
      extend(candidate.values, id, Number(n), Number(n))
      candidates.set(key, candidate)
    }
    if (!candidates.size) return []
    common = candidates
  }
  return [...common.values()] // Increasing rate
}

// Ranks form a chain of strictly decreasing group rates. Keep exactly those
// options that can be extended to both a feasible prefix and a feasible suffix.
function matchRanks(groups, leader, rounded, work, bounds) {
  const levels = []
  for (const group of groups) {
    const previous = levels.at(-1)?.at(-1)
    const options = matchGroup(group, leader, rounded, work)
      .filter(o => !previous || cmp(o.r, previous.r) < 0n)
    if (!options.length) return
    levels.push(options)
  }
  let lower
  for (const options of levels.reverse()) {
    const valid = options.filter(o => !lower || cmp(o.r, lower) > 0n)
    lower = valid[0].r
    for (const option of valid) {
      for (const [id, [lo, hi]] of option.values) extend(bounds, id, lo, hi)
    }
  }
}

function solve(board, ownId, ownCount, denominator = () => 1, rounded = false) {
  if (board.issue) return { issue: board.issue }
  const own = board.entries.get(ownId)
  if (!own) return { issue: '本店未入榜' }
  if (!own.score || !ownCount || !denominator(ownId)) return { issue: '本店基准不足' }
  const base = rate(BigInt(ownCount), BigInt(denominator(ownId)), rounded)
  if (!base[0]) return { issue: '本店转化基准不足' }
  const groups = []
  for (const group of board.groups) {
    const members = []
    for (const id of group.ids) {
      const d = denominator(id)
      if (d === 0 && group.score > 0) return { issue: NO_MATCH }
      if (d) members.push({ id, d: BigInt(d), fixed: id === ownId ? BigInt(ownCount) : undefined })
    }
    if (members.length) groups.push({ ...group, members })
  }
  if (groups[0]?.rank !== 1) return { issue: '榜首浏览人数不确定' }
  const d = groups[0].members[0].d
  const bounds = new Map()
  const work = { left: 50000n }
  try {
    if (own.rank === 1) {
      matchRanks(groups, base, rounded, work, bounds)
    } else {
      const [lo, hi] = leaderRange(base, own.score, d, rounded)
      if (hi - lo + 1n > work.left) return { issue: TOO_MANY }
      for (let n = lo; n <= hi; n++) {
        if (--work.left < 0n) return { issue: TOO_MANY }
        matchRanks(groups, rate(n, d, rounded), rounded, work, bounds)
      }
    }
  } catch (error) {
    if (error.message !== TOO_MANY) throw error
    return { issue: TOO_MANY }
  }
  return bounds.size ? { bounds } : { issue: NO_MATCH }
}

function value(result, id) {
  const range = result.bounds?.get(id)
  if (!range) return missing(result.issue || '该门店未入榜')
  return range[0] === range[1] ? { value: range[0] } : { value: null, range, reason: '存在多个可行值' }
}

// An independent check against the browse conversion board. A missing row
// cannot stand in for a zero. Test only determinable ratios.
function supportsView(board, exposure, browse, rounded) {
  if (board.issue) return true
  let leader, previous
  for (const group of board.groups) {
    let current
    for (const id of group.ids) {
      const e = exposure(id), b = browse(id)
      if (e === 0 && group.score > 0) return false
      if (!e || b == null) continue
      const r = rate(BigInt(b), BigInt(e), rounded)
      if (current && cmp(current, r) !== 0n) return false
      current = r
    }
    if (!current) continue
    if (previous && cmp(previous, current) <= 0n) return false
    previous = current
    if (group.rank === 1) leader = current
    if (leader) {
      const [a, b] = current, [c, d] = leader
      if (!c || (20000n * a * d + b * c) / (2n * b * c) !== BigInt(group.score)) return false
    }
  }
  return true
}

// fields must come from the same owner and date as the verified funnel. Only
// traffic counts anchor the view check. Never pick one conversion precision
// when both fit, or substitute an estimated count for a missing observation.
export function estimatePeers({ poiId, name, exposure, browse, paid, fields }) {
  const owner = idOf(poiId)
  if (!owner) throw new Error('缺少本店标识')
  const names = new Map([[owner, String(name || owner).slice(0, 180)]])
  const boards = METRICS.map(metric => readBoard(Array.isArray(fields) ? fields : [], metric, names))
  const [exposures, visits, views, payments] = boards
  const source = [exposure, browse, paid].map(n => count(n) ? n : null)
  let exp = solve(exposures, owner, source[0])
  let uv = solve(visits, owner, source[1])
  const getExp = id => id === owner ? source[0] : value(exp, id).value
  const getUv = id => id === owner ? source[1] : value(uv, id).value
  const modes = [false, true].filter(rounded => supportsView(views, getExp, getUv, rounded))
  let model = 'traffic-only'
  let orders = { issue: '无法校验支付转化榜' }
  if (!modes.length) {
    exp = uv = orders = { issue: '浏览转化榜与流量榜不一致' }
    model = 'conflict'
  } else {
    const trials = modes.map(rounded => ({ rounded, ...solve(payments, owner, source[2], getUv, rounded) }))
    const supported = trials.filter(t => t.bounds)
    const incomplete = trials.find(t => t.issue && t.issue !== NO_MATCH)
    if (incomplete || !supported.length) {
      orders = incomplete || trials[0]
    } else {
      orders = { bounds: new Map() }
      for (const trial of supported) {
        for (const [id, [lo, hi]] of trial.bounds) extend(orders.bounds, id, lo, hi)
      }
      model = supported.length > 1 ? 'both' : supported[0].rounded ? 'rounded5' : 'direct'
    }
  }
  const ownValue = n => n == null ? missing('本店漏斗缺数') : { value: n }
  return [...names].map(([id, poiName]) => {
    const own = id === owner
    const entries = boards.map(b => b.entries.get(id))
    const visitors = getUv(id)
    return {
      poiId: id, name: poiName, own, model,
      exposure: own ? ownValue(source[0]) : value(exp, id),
      browse: own ? ownValue(source[1]) : value(uv, id),
      paid: own ? ownValue(source[2]) : !visitors ? missing(visitors === 0 ? '零浏览不能推断订单数' : '浏览人数不确定') : value(orders, id),
      ranks: entries.map(e => e?.rank ?? null),
      scores: entries.map(e => e ? e.score / 100 : null),
      totals: boards.map(b => b.entries.size),
    }
  })
}
