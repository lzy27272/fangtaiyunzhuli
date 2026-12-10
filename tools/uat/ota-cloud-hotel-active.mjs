export const queryCloudHotelActive = async ({ tenantId, hotelId, platformCode }, { request = fetch, timeoutMs = 2000 } = {}) => {
  let response
  try {
    response = await request('http://127.0.0.1:8091/internal/ota-cloud/hotel-active', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantId, hotelId, ...(platformCode ? { platformCode } : {}) }),
      signal: AbortSignal.timeout(timeoutMs), redirect: 'error',
    })
  } catch { throw new Error('OTA_CLOUD_UNAVAILABLE') }
  if (response?.status === 204) return true
  if (response?.status === 404) return false
  throw new Error('OTA_CLOUD_UNAVAILABLE')
}
