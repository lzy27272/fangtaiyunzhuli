import test from 'node:test'
import assert from 'node:assert/strict'
import { fliggyTrafficBindingFor } from '../../../tools/uat/fliggy-traffic-bindings.mjs'

const tenant = '10000000-0000-4000-8000-000000000001'
const otherTenant = '10000000-0000-4000-8000-000000000002'
const pilot = {
  tenantId: tenant, hotelId: '6a3cc0e8-7915-45dd-abe2-52aba7ae6ab9',
  hotelCode: '009', collectionEnabled: true,
}
const second = {
  tenantId: tenant, hotelId: '20000000-0000-4000-8000-000000000003',
  hotelCode: '003', collectionEnabled: true,
}
const verified = {
  tenantId: second.tenantId, hotelId: second.hotelId, hotelCode: second.hotelCode,
  nativeHotelId: '7642389501', propertyName: '　经营验证  酒店　', verifiedAt: '2026-12-12T14:27:00+08:00',
}

test('keeps the independently verified original Flypig store readable', () => {
  assert.deepEqual(fliggyTrafficBindingFor(pilot), {
    tenantId: pilot.tenantId, hotelId: pilot.hotelId, hotelCode: pilot.hotelCode,
    nativeHotelId: '5628079554', propertyName: '四方馆·S酒店(贵阳花果园白宫店)', verifiedAt: '2026-12-12',
  })
  assert.equal(fliggyTrafficBindingFor({ ...pilot, collectionEnabled: false }), null)
})

test('registers a second verified store without accepting wrong scope or disabled stores', () => {
  assert.equal(fliggyTrafficBindingFor(second), null)
  assert.deepEqual(fliggyTrafficBindingFor(second, [verified]), {
    ...verified, propertyName: '经营验证 酒店', verifiedAt: '2026-12-12T06:27:00.000Z',
  })
  assert.equal(fliggyTrafficBindingFor({ ...second, tenantId: otherTenant }, [verified]), null)
  assert.equal(fliggyTrafficBindingFor({ ...second, hotelCode: '003A' }, [verified]), null)
  assert.equal(fliggyTrafficBindingFor({ ...second, collectionEnabled: false }, [verified]), null)
  assert.equal(fliggyTrafficBindingFor({ ...second, collectionEnabled: undefined }, [verified]), null)
  assert.equal(fliggyTrafficBindingFor({ ...second, nativeHotelId: '5628079554' }), null)
})

test('rejects conflicting official IDs, duplicate scopes and replacement of the original verification', () => {
  const competing = {
    ...verified, tenantId: otherTenant, hotelId: '20000000-0000-4000-8000-000000000004', hotelCode: '004',
  }
  assert.throws(() => fliggyTrafficBindingFor(second, [verified, competing]), /FLIGGY_TRAFFIC_BINDINGS_INVALID/u)
  assert.throws(() => fliggyTrafficBindingFor(second, [verified, { ...competing,
    tenantId: tenant, hotelCode: '003', nativeHotelId: '7642389502' }]), /FLIGGY_TRAFFIC_BINDINGS_INVALID/u)
  assert.throws(() => fliggyTrafficBindingFor(second, [verified, { ...competing,
    hotelId: second.hotelId, nativeHotelId: '7642389502' }]), /FLIGGY_TRAFFIC_BINDINGS_INVALID/u)
  assert.throws(() => fliggyTrafficBindingFor(pilot, [{ ...verified,
    nativeHotelId: '5628079554' }]), /FLIGGY_TRAFFIC_BINDINGS_INVALID/u)
  assert.throws(() => fliggyTrafficBindingFor(pilot, [{ ...verified, tenantId: pilot.tenantId,
    hotelId: pilot.hotelId, hotelCode: pilot.hotelCode }]), /FLIGGY_TRAFFIC_BINDINGS_INVALID/u)
})

test('a malformed entry invalidates the registry even when the requested store is the original pilot', () => {
  for (const row of [
    { ...verified, hotelId: '00000000-0000-0000-0000-000000000000' },
    { ...verified, nativeHotelId: '12345678901234567' },
    { ...verified, nativeHotelId: 'https://hotel.fliggy.com/ebooking/?hid=7642389501' },
    { ...verified, propertyName: '经营验证\u202E酒店' },
    { ...verified, verifiedAt: '2026-02-30T16:00:00+08:00' },
    { ...verified, verifiedAt: '2026-12-12 16:00:00' },
    { ...verified, accessToken: 'not-part-of-the-registry' },
  ]) {
    assert.throws(() => fliggyTrafficBindingFor(pilot, [row]), /FLIGGY_TRAFFIC_BINDINGS_INVALID/u)
  }
  assert.throws(() => fliggyTrafficBindingFor(pilot, { records: [verified] }), /FLIGGY_TRAFFIC_BINDINGS_INVALID/u)
})
