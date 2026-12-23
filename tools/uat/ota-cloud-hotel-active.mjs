import { setTimeout as delay } from 'node:timers/promises'

const RETRYABLE_STATUSES = new Set([502, 503, 504])

export const queryCloudHotelActive = async ({ tenantId, hotelId, platformCode }, { request = fetch, timeoutMs, wait = delay } = {}) => {
  const body = JSON.stringify({ tenantId, hotelId, ...(platformCode ? { platformCode } : {}) })
  for (let attempt = 0; attempt < 3; attempt++) {
    let response, retryable = false
    // Allow a slow local API one longer response window on the last interactive retry.
    // Never reuse an earlier 204. A missing or inconclusive reply still stops collection.
    const slowRetry = attempt === 2 && (platformCode === 'FLIGGY' || platformCode === 'DOUYIN')
    const budget = timeoutMs ?? (slowRetry ? 8000 : 2000)
    try {
      response = await request('http://127.0.0.1:8091/internal/ota-cloud/hotel-active', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
        signal: AbortSignal.timeout(budget), redirect: 'manual',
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
