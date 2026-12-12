const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u
const STORE_CODE = /^[A-Z0-9][A-Z0-9_-]{0,15}$/u
const NATIVE_HOTEL_ID = /^[1-9]\d{0,15}$/u
const DATE = /^\d{4}-\d{2}-\d{2}$/u
const ZONED_TIME = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-3]):[0-5]\d|[+-]14:00)$/u
const FIELDS = ['tenantId', 'hotelId', 'hotelCode', 'nativeHotelId', 'propertyName', 'verifiedAt']

const fixedBinding = Object.freeze({
  tenantId: '10000000-0000-4000-8000-000000000001',
  hotelId: '6a3cc0e8-7915-45dd-abe2-52aba7ae6ab9',
  hotelCode: '009',
  nativeHotelId: '5628079554',
  propertyName: '四方馆·S酒店(贵阳花果园白宫店)',
  verifiedAt: '2026-12-12',
})

const invalidBindings = () => { throw new Error('FLIGGY_TRAFFIC_BINDINGS_INVALID') }

function normalizeVerifiedAt(value) {
  if (typeof value !== 'string') invalidBindings()
  const date = DATE.test(value) ? value : ZONED_TIME.exec(value)?.[1]
  const day = Date.parse(date)
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== date) invalidBindings()
  if (date === value) return value
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) invalidBindings()
  return new Date(timestamp).toISOString()
}

function normalizeRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)
    || Reflect.ownKeys(record).length !== FIELDS.length
    || FIELDS.some(key => !Object.hasOwn(Object.getOwnPropertyDescriptor(record, key) ?? {}, 'value'))) {
    invalidBindings()
  }
  const { tenantId, hotelId, hotelCode, nativeHotelId, verifiedAt } = record
  if (typeof tenantId !== 'string' || !UUID.test(tenantId)
    || typeof hotelId !== 'string' || !UUID.test(hotelId)
    || typeof hotelCode !== 'string' || !STORE_CODE.test(hotelCode)
    || typeof nativeHotelId !== 'string' || !NATIVE_HOTEL_ID.test(nativeHotelId)
    || typeof record.propertyName !== 'string' || /[\p{C}\p{Zl}\p{Zp}<>]/u.test(record.propertyName)) {
    invalidBindings()
  }
  const propertyName = record.propertyName.normalize('NFC').trim().replace(/\p{Zs}+/gu, ' ')
  if (propertyName.length < 2 || propertyName.length > 160) invalidBindings()
  return { tenantId, hotelId, hotelCode, nativeHotelId, propertyName, verifiedAt: normalizeVerifiedAt(verifiedAt) }
}

const tenantStoreKey = ({ tenantId, hotelCode }) => tenantId + ':' + hotelCode

// Only pass records loaded from the trusted server registry. A future registrar
// may use an independently verified, persisted cloud binding for the same store.
// Values from a user URL, an unverified cloud candidate or a data sample are not bindings.
export function fliggyTrafficBindingFor(hotel, verifiedRecords = []) {
  if (!Array.isArray(verifiedRecords)) invalidBindings()
  const byHotel = new Map([[fixedBinding.hotelId, fixedBinding]])
  const storeKeys = new Set([tenantStoreKey(fixedBinding)])
  const nativeIds = new Set([fixedBinding.nativeHotelId])
  for (const raw of verifiedRecords) {
    const record = normalizeRecord(raw)
    const storeKey = tenantStoreKey(record)
    if (byHotel.has(record.hotelId) || storeKeys.has(storeKey) || nativeIds.has(record.nativeHotelId)) {
      invalidBindings()
    }
    byHotel.set(record.hotelId, record)
    storeKeys.add(storeKey)
    nativeIds.add(record.nativeHotelId)
  }
  if (hotel?.collectionEnabled !== true) return null
  const record = byHotel.get(hotel.hotelId)
  if (!record || record.tenantId !== hotel.tenantId || record.hotelCode !== hotel.hotelCode) return null
  return { ...record }
}
