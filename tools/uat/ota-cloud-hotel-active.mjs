import { setTimeout as delay } from 'node:timers/promises'

const RETRYABLE_STATUSES = new Set([502, 503, 504])

export const queryCloudHotelActive = async ({ tenantId, hotelId, platformCode }, { request = fetch, timeoutMs = 2000, wait = delay } = {}) => {
  const body = JSON.stringify({ tenantId, hotelId, ...(platformCode ? { platformCode } : {}) })
  for (let attempt = 0; attempt < 3; attempt++) {
    let response, retryable = false
    try {
      response = await request('http://127.0.0.1:8091/internal/ota-cloud/hotel-active', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
        signal: AbortSignal.timeout(timeoutMs), redirect: 'manual',
      })
    } catch { retryable = true }
    const status = response?.status
    try { await response?.body?.cancel() } catch { /* A failed body cleanup cannot change hotel activity. */ }
    if (status === 204) return true
    if (status === 404) return false
    if (!retryable && !RETRYABLE_STATUSES.has(status)) break
    if (attempt < 2) await wait((attempt + 1) * 150)
  }
  throw new Error('OTA_CLOUD_UNAVAILABLE')
}
