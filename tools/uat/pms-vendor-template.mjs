import { createHash, randomUUID } from 'node:crypto'
import { ZHUZHE_CLOUD_VENDOR_KEY } from './zhuzhe-cloud-cookie-collector.mjs'
import { ZHUZHE_CLOUD_DEFINITIONS } from './zhuzhe-cloud-snapshot.mjs'
import {
  GOLDEN_SWAN_REPORT_ORIGIN, GOLDEN_SWAN_REPORT_PATHS, GOLDEN_SWAN_VENDOR_KEY, goldenSwanReportContract,
} from './golden-swan-collector.mjs'

const BIEYANGHONG = 'MEITUAN_BIEYANGHONG'
const YILIAN = 'YILIAN_CLOUD'
const ZHUZHE = 'OTHER:住哲'
const BIEYANGHONG_LEGACY_REVENUE = 'https://pms.meituan.com/hotelpms/api/v2/report/jy09'
const BIEYANGHONG_BUSINESS_OVERVIEW = 'https://pms.meituan.com/hotelpms/api/v1/report/home/workbench/businessOverview'
const BIEYANGHONG_ROOM_FORECAST = 'https://pms.meituan.com/hotelpms/api/v2/report/roomState/batchSearchBaseRoomForcasting'
const GOLDEN_SWAN_CALENDAR = `${GOLDEN_SWAN_REPORT_ORIGIN}${GOLDEN_SWAN_REPORT_PATHS.calendar}`

const vendorPortals = {
  [ZHUZHE_CLOUD_VENDOR_KEY]: 'https://hotel.zhuzher.com/',
  [BIEYANGHONG]: 'https://pms.meituan.com/',
  [YILIAN]: 'https://pms.ygjpms.com/',
  [ZHUZHE]: 'https://sso.zhuzher.com/',
  [GOLDEN_SWAN_VENDOR_KEY]: 'https://pms.tianehui.cn/pms/',
}

const implementedVendors = [
  { vendorKey: ZHUZHE_CLOUD_VENDOR_KEY, pmsSystemCode: 'OTHER', pmsSystemName: '住哲云PMS', displayName: '住哲云 PMS' },
  { vendorKey: BIEYANGHONG, pmsSystemCode: BIEYANGHONG, pmsSystemName: '美团别样红 PMS', displayName: '美团别样红 PMS' },
  { vendorKey: 'LUOPAN_CLOUD', pmsSystemCode: 'LUOPAN_CLOUD', pmsSystemName: '罗盘 PMS', displayName: '罗盘 PMS' },
  { vendorKey: YILIAN, pmsSystemCode: YILIAN, pmsSystemName: '驿联云 PMS', displayName: '驿联云 PMS' },
  { vendorKey: ZHUZHE, pmsSystemCode: 'OTHER', pmsSystemName: '住哲', displayName: '住哲（旅智云） PMS' },
  { vendorKey: GOLDEN_SWAN_VENDOR_KEY, pmsSystemCode: 'OTHER', pmsSystemName: '金天鹅', displayName: '金天鹅 PMS' },
]

export const pmsVendorCatalog = ({ tenantId, hotels, templateFor }) => {
  const options = new Map(implementedVendors.map(option => [option.vendorKey, {
    ...option, verificationStatus: 'SUPPORTED',
    ...(vendorPortals[option.vendorKey] ? { portalUrl: vendorPortals[option.vendorKey] } : {}),
  }]))
  const candidates = new Map(implementedVendors.map(option => [option.vendorKey, option]))
  for (const hotel of hotels) {
    if (hotel.tenantId !== tenantId || hotel.pmsSystemCode !== 'OTHER') continue
    const key = pmsVendorKey(hotel)
    if (key && !candidates.has(key)) candidates.set(key, {
      vendorKey: key, pmsSystemCode: 'OTHER', pmsSystemName: hotel.pmsSystemName.trim(),
      displayName: hotel.pmsSystemName.trim(),
    })
  }
  for (const [key, option] of candidates) {
    if (!options.has(key)) options.set(key, { ...option, verificationStatus: 'UNADAPTED' })
    // A manufacturer preview has no target hotel, so its sole verified donor remains eligible.
    const template = templateFor({ tenantId, pmsSystemCode: option.pmsSystemCode, pmsSystemName: option.pmsSystemName })
    if (!template || template.vendorKey !== key || !template.sources?.length) continue
    options.set(key, { ...option, verificationStatus: 'VERIFIED',
      ...(vendorPortals[key] ? { portalUrl: vendorPortals[key] } : {}),
    })
  }
  return [...options.values(), { vendorKey: 'OTHER', pmsSystemCode: 'OTHER', pmsSystemName: '',
    displayName: '其他 PMS 厂家', verificationStatus: 'UNADAPTED' }]
}

const definitions = new Map([
  ['https://pms.meituan.com/hotelpms/api/v1/report/jd01',
    [BIEYANGHONG, 'POST', '订单明细报表', 'REPORT_ORDER']],
  [BIEYANGHONG_LEGACY_REVENUE,
    [BIEYANGHONG, 'POST', '远期经营概览', 'REPORT_REVENUE']],
  [BIEYANGHONG_BUSINESS_OVERVIEW,
    [BIEYANGHONG, 'POST', '经营概览', 'REPORT_REVENUE']],
  ['https://pms.meituan.com/hotelpms/api/v1/report/lion/manager/workbench/room',
    [BIEYANGHONG, 'POST', '实体房型库存报表', 'REPORT_INVENTORY']],
  [BIEYANGHONG_ROOM_FORECAST,
    [BIEYANGHONG, 'POST', '分房型可售房态', 'REPORT_ROOM_FORECAST']],
  ['https://pms.ygjpms.com/newPms/reportAPP/nowRoomStateReport',
    [YILIAN, 'GET', '实时房态', 'YILIAN_REALTIME']],
  ['https://pms.ygjpms.com/newPms/orderManage/selectAll',
    [YILIAN, 'GET', '订单明细', 'YILIAN_ORDER']],
  ['https://pms.ygjpms.com/newPms/reportAPP/rateCalendarReport',
    [YILIAN, 'GET', '远期房态', 'YILIAN_FORECAST']],
])

// Shadow evidence only applies to the contracts actually exercised by the 016 worker.
const zhuzheDefinitions = [
  ['roomstate', 'SHADOW_ROOMSTATE_ONLY', '远期房态', 'PHYSICAL_INVENTORY',
    '/pms-gateway/roomState/diagram/queryLaterRoomStateDetail'],
  ['orders', 'SHADOW_READ_ONLY', '订单明细', 'ORDER_DETAIL',
    '/pms-gateway/hotel/booking/page'],
  ['liveKpi', 'SHADOW_LIVE_KPI', '实时经营指标', 'ROOM_REVENUE',
    '/pms-report-gateway/dailyLive/kpiDetail'],
  ['businessDaily', 'SHADOW_NIGHT_AUDIT_CONFIRMED', '夜审经营日报', 'ROOM_REVENUE',
    '/pms-report-gateway/businessAnalysis/businessDaily'],
]

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export const pmsVendorKey = hotel => {
  if (hotel?.pmsSystemCode !== 'OTHER') return hotel?.pmsSystemCode ?? null
  const name = hotel.pmsSystemName?.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
  if (!name) return null
  if (['住哲', '旅智云', '住哲(旅智云)', '住哲 pms', '旅智云 pms', '住哲(旅智云) pms'].includes(name)) {
    return ZHUZHE
  }
  return `OTHER:${name}`
}

const sourceIdentity = value => {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null
    return `${url.origin}${url.pathname}`
  } catch {
    return null
  }
}

const reusableEndpointIdentity = value => {
  const endpoint = sourceIdentity(value)
  if (endpoint !== GOLDEN_SWAN_CALENDAR) return endpoint
  return `${endpoint}?isRoomTypeCount=${new URL(value).searchParams.get('isRoomTypeCount')}`
}

const sourceSignature = source => digest([
  source.sourceId, source.endpointUrl, source.requestPayloadJson ?? '', source.displayName, source.reportType,
  source.calculationRole, source.pollIntervalMinutes, source.rowVersion,
])

const nativeDefinition = (source, vendorKey) => {
  if (vendorKey === ZHUZHE_CLOUD_VENDOR_KEY) {
    const def = ZHUZHE_CLOUD_DEFINITIONS.find(def => source.endpointUrl === 'https://hotel.zhuzher.com' + def.path
      && (!source.requestMethod || source.requestMethod === def.requestMethod) && source.reportType === def.reportType)
    if (!def || source.requestPayloadJson) return null
    return { sourcePrefix: 'ZHUZHE_CLOUD_' + def.kind, definition: {
      displayName: def.displayName, endpointUrl: source.endpointUrl, requestMethod: def.requestMethod,
      reportType: def.reportType, calculationRole: source.calculationRole, pollIntervalMinutes: source.pollIntervalMinutes,
      credentialAlias: '', requestPayloadJson: '', enabled: true, requiresStoreBinding: true,
    } }
  }
  if (vendorKey === GOLDEN_SWAN_VENDOR_KEY) {
    try {
      const { kind, endpoint, isRoomTypeCount } = goldenSwanReportContract(source)
      const displayName = kind === 'calendar'
        ? isRoomTypeCount === '1' ? '远期房态（分房型）' : '远期房态（汇总）'
        : kind === 'realtime' ? '实时营业数据' : '数据汇报'
      return {
        sourcePrefix: `GOLDEN_SWAN_${kind.toUpperCase()}`,
        definition: {
          displayName, endpointUrl: kind === 'calendar' ? `${endpoint}?isRoomTypeCount=${isRoomTypeCount}` : endpoint,
          requestMethod: 'GET', reportType: source.reportType, calculationRole: source.calculationRole,
          pollIntervalMinutes: source.pollIntervalMinutes, credentialAlias: '', requestPayloadJson: '',
          enabled: true, requiresStoreBinding: true,
        },
      }
    } catch { return null }
  }
  const endpoint = sourceIdentity(source.endpointUrl)
  const definition = definitions.get(endpoint)
  if (definition?.[0] !== vendorKey) return null
  const [, requestMethod, displayName, sourcePrefix] = definition
  if (source.requestMethod && source.requestMethod !== requestMethod) return null
  const url = new URL(source.endpointUrl)
  const validQuery = sourcePrefix === 'YILIAN_ORDER'
    ? ['pageNum', 'pageSize', 'recState']
    : sourcePrefix === 'YILIAN_FORECAST' ? ['startDate', 'endDate'] : []
  if ([...url.searchParams.keys()].some(key => !validQuery.includes(key)
    || url.searchParams.getAll(key).length !== 1)) return null
  const requiresStoreBinding = sourcePrefix === 'REPORT_ROOM_FORECAST'
  let endpointUrl = endpoint
  let requestPayloadJson = ''
  if (sourcePrefix === 'YILIAN_ORDER') {
    const pageSize = Number(url.searchParams.get('pageSize'))
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 200
      || url.searchParams.get('recState') !== '2') return null
    endpointUrl += `?pageNum=1&pageSize=${pageSize}&recState=2`
  }
  if (requiresStoreBinding && source.requestPayloadJson) {
    try {
      const beginHour = JSON.parse(source.requestPayloadJson)?.beginHour
      if (typeof beginHour === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(beginHour)) {
        requestPayloadJson = JSON.stringify({ beginHour })
      }
    } catch {
      return null
    }
  }
  return {
    sourcePrefix,
    definition: {
      displayName, endpointUrl, requestMethod, reportType: source.reportType,
      calculationRole: source.calculationRole, pollIntervalMinutes: source.pollIntervalMinutes,
      credentialAlias: '', requestPayloadJson,
      enabled: !requiresStoreBinding, requiresStoreBinding,
    },
  }
}

const successfulSource = (snapshot, source, prefix) => snapshot.sources?.some(result =>
  result.sourceId === source.sourceId && result.reportType === source.reportType
  && result.sourceCode === `${prefix}_${String(source.sourceId).slice(0, 8)}`
  && result.completeness === 'COMPLETE' && !result.errorCode)

const successfulSnapshot = snapshot => (snapshot?.completeness === 'COMPLETE'
  && snapshot.businessDateBasis === 'PMS_CONFIRMED'
  || snapshot?.completeness === 'PARTIAL' && snapshot.sourceSystem === 'OTHER'
  && snapshot.vendorKey === GOLDEN_SWAN_VENDOR_KEY
  && ['CALENDAR_FALLBACK', 'PMS_CONFIRMED'].includes(snapshot.businessDateBasis))
  && typeof snapshot.collectionRunId === 'string' && Boolean(snapshot.collectionRunId)
  && Number.isFinite(Date.parse(snapshot.observedAt))

export const pmsReportSourceProof = (sources, snapshot) => {
  if (!successfulSnapshot(snapshot)) return null
  const signatures = []
  for (const source of sources) {
    const native = nativeDefinition(source, snapshot.vendorKey ?? snapshot.sourceSystem)
    if (source.enabled && native && successfulSource(snapshot, source, native.sourcePrefix)) {
      signatures.push({ sourceId: source.sourceId, signature: sourceSignature(source) })
    }
  }
  return signatures.length ? {
    tenantId: snapshot.tenantId, hotelId: snapshot.hotelId,
    sourceSystem: snapshot.sourceSystem, observedAt: snapshot.observedAt,
    ...(snapshot.vendorKey ? { vendorKey: snapshot.vendorKey } : {}),
    definitions: signatures,
  } : null
}

export const pmsVendorReportTemplate = ({
  hotel, hotels, reportSourcesByHotel, sourceProofsFor = () => [],
  legacySnapshotsFor = () => [], legacyDefinitionsFor = () => [], zhuzheShadowFor = () => null,
}) => {
  const vendorKey = pmsVendorKey(hotel)
  if (!vendorKey || !hotel?.tenantId) return null
  const verified = new Map()
  const retain = (source, observedAt) => {
    const key = reusableEndpointIdentity(source.endpointUrl)
    if (!key || !Number.isFinite(Date.parse(observedAt))) return
    if (verified.has(key) && Date.parse(verified.get(key).observedAt) >= Date.parse(observedAt)) return
    verified.set(key, { source, observedAt })
  }

  for (const donor of hotels) {
    if (donor.tenantId !== hotel.tenantId || donor.hotelId === hotel.hotelId
      || pmsVendorKey(donor) !== vendorKey) continue
    const inScope = proof => proof?.tenantId === donor.tenantId && proof.hotelId === donor.hotelId
      && proof.sourceSystem === donor.pmsSystemCode
      && (donor.pmsSystemCode !== 'OTHER' || proof.vendorKey === vendorKey)
      && (!donor.pmsChangedAt || Date.parse(proof.observedAt) >= Date.parse(donor.pmsChangedAt))

    if (vendorKey === ZHUZHE && donor.hotelCode === '016') {
      const shadow = zhuzheShadowFor(donor)
      if (shadow?.state !== 'SHADOW_ONLY') continue
      for (const [section, state, displayName, reportType, path] of zhuzheDefinitions) {
        const item = shadow[section]
        if (item?.state !== state || item.stale !== false || item.tenantId !== donor.tenantId
          || item.hotelId !== donor.hotelId || item.hotelCode !== donor.hotelCode) continue
        retain({
          displayName, endpointUrl: `https://bapi.zktsoft.com${path}`, requestMethod: 'POST',
          reportType, calculationRole: section === 'businessDaily' ? 'AUXILIARY_CALCULATION' : 'PRIMARY_CALCULATION',
          pollIntervalMinutes: 60, credentialAlias: '', requestPayloadJson: '',
          enabled: true, requiresStoreBinding: true,
        }, item.observedAt)
      }
      continue
    }

    const proofs = sourceProofsFor(donor).filter(inScope)
    const legacySnapshots = legacySnapshotsFor(donor).filter(snapshot =>
      !snapshot.pmsReportSourceProof && inScope(snapshot) && successfulSnapshot(snapshot))
    const legacyDefinitions = legacyDefinitionsFor(donor)
    for (const source of reportSourcesByHotel.get(donor.hotelId) ?? []) {
      if (!source.enabled) continue
      const native = nativeDefinition(source, vendorKey)
      if (!native) continue
      const signature = sourceSignature(source)
      let matchedPinned = false
      for (const proof of proofs) {
        if (!proof.definitions?.some(item => item.sourceId === source.sourceId && item.signature === signature)) continue
        retain(native.definition, proof.observedAt)
        matchedPinned = true
      }
      // Historic results only prove fixed built-ins whose collector code distinguishes the endpoint.
      if (matchedPinned || native.sourcePrefix === 'REPORT_REVENUE') continue
      const builtIn = legacyDefinitions.find(item => item.sourceId === source.sourceId
        && item.endpointUrl === source.endpointUrl && item.reportType === source.reportType)
      if (!builtIn) continue
      const canonical = nativeDefinition(builtIn, vendorKey)
      if (!canonical) continue
      for (const snapshot of legacySnapshots) {
        if (successfulSource(snapshot, builtIn, canonical.sourcePrefix)) {
          retain(canonical.definition, snapshot.observedAt)
        }
      }
    }
  }

  if (!verified.size) return null
  const entries = [...verified.values()].sort((a, b) => a.source.endpointUrl.localeCompare(b.source.endpointUrl))
  const sources = entries.map(entry => entry.source)
  const verifiedAt = entries.reduce((latest, entry) =>
    !latest || Date.parse(entry.observedAt) > Date.parse(latest) ? entry.observedAt : latest, null)
  return {
    vendorKey, pmsSystemCode: hotel.pmsSystemCode, pmsSystemName: hotel.pmsSystemName,
    version: digest([vendorKey, sources]), verifiedAt,
    ...(vendorPortals[vendorKey] ? { portalUrl: vendorPortals[vendorKey] } : {}),
    sources,
  }
}

export const applyPmsVendorReportTemplate = (current, template) => {
  const existing = new Set(current.map(source => reusableEndpointIdentity(source.endpointUrl)))
  // Native room-type discovery depends on the standard four-source contract.
  const hasStandardForecast = existing.has(BIEYANGHONG_BUSINESS_OVERVIEW) && existing.has(BIEYANGHONG_ROOM_FORECAST)
  const additions = []
  for (const { requiresStoreBinding, ...source } of template.sources) {
    const endpoint = reusableEndpointIdentity(source.endpointUrl)
    if (!endpoint || existing.has(endpoint)) continue
    if (hasStandardForecast && endpoint === BIEYANGHONG_LEGACY_REVENUE) continue
    existing.add(endpoint)
    additions.push({
      ...source, sourceId: randomUUID(), validationStatus: 'FORMAT_VALID', rowVersion: 1,
    })
  }
  if (current.length + additions.length > 20) throw new Error('PMS_VENDOR_TEMPLATE_SOURCE_LIMIT')
  return additions.length ? [...current, ...additions] : current
}
