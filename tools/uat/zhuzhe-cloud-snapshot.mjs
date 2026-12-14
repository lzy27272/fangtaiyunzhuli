import { randomUUID } from 'node:crypto'
import { collectZhuzheCloudReports, parseZhuzheCloudContext, readZhuzheCloudText, ZHUZHE_CLOUD_VENDOR_KEY } from './zhuzhe-cloud-cookie-collector.mjs'
import { readZhuzheCloudOrderRows, summarizeZhuzheCloudOrderRows, compareZhuzheCloudOrderRows } from './zhuzhe-cloud-orders.mjs'
import { readZhuzheCloudCancellationEvents } from './zhuzhe-cloud-audit.mjs'
import { finalizeLiveSnapshot, monitorFromSnapshot } from './live-report-collector.mjs'

export const ZHUZHE_CLOUD_DEFINITIONS = [
  { path: '/getExpTodayBusinessData.html', kind: 'REVENUE', displayName: '实时与远期经营指标', requestMethod: 'GET', reportType: 'ROOM_REVENUE' },
  { path: '/getRealtimeRoomStatusData.html', kind: 'INVENTORY', displayName: '实时与远期分房型房态', requestMethod: 'GET', reportType: 'PHYSICAL_INVENTORY' },
  { path: '/queryCheckinData.html', kind: 'ORDERS', displayName: '下单日期与抵店日期房单', requestMethod: 'POST', reportType: 'ORDER_DETAIL' },
  { path: '/logManager.html', kind: 'CANCELLATIONS', displayName: '取消操作日志', requestMethod: 'POST', reportType: 'CUSTOM_REPORT' },
]
export const defaultZhuzheCloudSources = () => ZHUZHE_CLOUD_DEFINITIONS.map(def => ({
  sourceId: randomUUID(), endpointUrl: 'https://hotel.zhuzher.com' + def.path, displayName: def.displayName,
  requestMethod: def.requestMethod, reportType: def.reportType, calculationRole: 'PRIMARY_CALCULATION',
  pollIntervalMinutes: 60, credentialAlias: '', requestPayloadJson: '', enabled: true,
  validationStatus: 'FORMAT_VALID', rowVersion: 1,
}))
const observed = now => new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 19) + '+08:00'
const fail = code => { throw new Error('ZHUZHE_CLOUD_' + code) }

const financialDelta = (current, comparable) => {
  const fields = ['roomFee', 'adr', 'revPar', 'roomNights']
  const candidate = comparable.filter(previous => previous.businessDate === current.businessDate)
    .map(previous => ({ previous, elapsed: Date.parse(current.observedAt) - Date.parse(previous.observedAt) }))
    .filter(({ previous, elapsed }) => elapsed >= 45 * 60000 && elapsed <= 135 * 60000
      && fields.some(key => Number.isFinite(current.overview?.[key]) && Number.isFinite(previous.overview?.[key])))
    .sort((left, right) => left.elapsed - right.elapsed)[0]
  if (!candidate) return null
  const { previous, elapsed } = candidate
  const metricDelta = Object.fromEntries(fields.map(key => [key,
    Number.isFinite(current.overview?.[key]) && Number.isFinite(previous.overview?.[key])
      ? Number((current.overview[key] - previous.overview[key]).toFixed(2)) : null]))
  return { basis: 'HOURLY_SNAPSHOT_DIFF', aggregationWindow: elapsed >= 90 * 60000 ? 'TWO_HOUR' : 'HOURLY',
    intervalStartAt: previous.observedAt, intervalEndAt: current.observedAt, totals: null, byChannel: null, metricDelta }
}

export async function collectZhuzheCloudSnapshot({ hotel, cookie, expectedNativeHotelId, secretKey,
  sources, previousSnapshots = [], fetchImpl = fetch, now = new Date() }) {
  if (!Array.isArray(sources) || sources.length !== ZHUZHE_CLOUD_DEFINITIONS.length
    || new Set(sources.map(source => source.sourceId)).size !== sources.length) fail('REPORT_CONFIG_INVALID')
  const enabled = ZHUZHE_CLOUD_DEFINITIONS.map(def => {
    const matches = sources.filter(source => source.endpointUrl === 'https://hotel.zhuzher.com' + def.path
      && (!source.requestMethod || source.requestMethod === def.requestMethod) && !source.requestPayloadJson
      && source.reportType === def.reportType && source.enabled === true)
    if (matches.length !== 1) fail('REPORT_CONFIG_INVALID')
    return { ...def, source: matches[0] }
  })
  const report = await collectZhuzheCloudReports({ hotel, cookie, expectedNativeHotelId, secretKey, fetchImpl, now })
  const scope = { tenantId: hotel.tenantId, hotelId: hotel.hotelId, vendorHotelCode: expectedNativeHotelId }
  const read = (filter, from) => readZhuzheCloudOrderRows({ cookie, scope, filter, from,
    through: report.businessDate, secretKey, fetchImpl, cutoffAt: now })
  const [daily, arrivals, monthly, cancellations] = await Promise.all([
    read('ORDER_DATE', report.businessDate), read('ARRIVAL_DATE', report.businessDate),
    read('ORDER_DATE', report.businessDate.slice(0, 8) + '01'),
    readZhuzheCloudCancellationEvents({ cookie, scope, date: report.businessDate, secretKey, fetchImpl, now }),
  ])
  const after = parseZhuzheCloudContext(await readZhuzheCloudText(fetchImpl, cookie, '/top.html'))
  if (after.nativeHotelId !== expectedNativeHotelId) fail('STORE_SCOPE_MISMATCH')
  if (after.businessDate !== report.businessDate) fail('BUSINESS_DATE_CHANGED')
  const comparable = previousSnapshots.filter(previous => previous.tenantId === hotel.tenantId
    && previous.hotelId === hotel.hotelId && previous.vendorKey === ZHUZHE_CLOUD_VENDOR_KEY
    && previous.nativeScopeFingerprint === report.scopeFingerprint && previous.nativeContractVersion === 1
    && previous.completeness === 'COMPLETE' && previous.businessDateBasis === 'PMS_CONFIRMED')
  const previous = [...comparable].reverse().find(previous => previous.businessDate === report.businessDate
    && Date.parse(report.observedAt) > Date.parse(previous.observedAt))
  const orderDelta = compareZhuzheCloudOrderRows(previous?.nativeOrderRows, daily)
  const snapshot = finalizeLiveSnapshot({ snapshot: {
    tenantId: hotel.tenantId, hotelId: hotel.hotelId, hotelName: hotel.hotelName, sourceSystem: 'OTHER',
    vendorKey: ZHUZHE_CLOUD_VENDOR_KEY, nativeScopeFingerprint: report.scopeFingerprint, nativeContractVersion: 1,
    businessDate: report.businessDate, businessDateBasis: 'PMS_CONFIRMED',
    businessDateSource: 'ZHUZHE_CLOUD_NATIVE_CONTEXT', observedAt: report.observedAt, completeness: 'COMPLETE',
    collectionRunId: randomUUID(), overview: report.overview, physicalInventory: report.physicalInventory,
    forecastOverview: report.forecastDaily[0], futureDaily: report.forecastDaily.slice(1),
    roomInventoryByDate: report.roomInventoryByDate ?? [],
    forecastSemantics: 'PROJECTED_OCCUPIED_ROOMS_AND_CHARGEABLE_NIGHTS',
    nativeOrderRows: daily,
    nativeOrders: { provider: ZHUZHE_CLOUD_VENDOR_KEY, date: report.businessDate, unit: 'ROOM_ORDER',
      daily: summarizeZhuzheCloudOrderRows(daily), arrivals: summarizeZhuzheCloudOrderRows(arrivals),
      monthly: summarizeZhuzheCloudOrderRows(monthly), cancellations, interval: orderDelta },
    sources: enabled.map(({ kind, source }) => ({ sourceId: source.sourceId,
      sourceCode: `ZHUZHE_CLOUD_${kind}_${source.sourceId.slice(0, 8)}`, reportType: source.reportType,
      observedAt: report.observedAt, ingestedAt: report.observedAt, completeness: 'COMPLETE', errorCode: null })),
  }, previousSnapshots: comparable, now })
  snapshot.hourlyDelta = financialDelta(snapshot, comparable) ?? snapshot.hourlyDelta
  return { snapshot, monitor: monitorFromSnapshot(snapshot, hotel),
    run: { runId: snapshot.collectionRunId, status: 'SUCCEEDED', businessDate: snapshot.businessDate,
      requestedAt: report.observedAt, completedAt: observed(now), outboundDeliveryAttempted: false, sourceCount: enabled.length,
      successfulSourceCount: enabled.length, failedSourceCount: 0 } }
}

