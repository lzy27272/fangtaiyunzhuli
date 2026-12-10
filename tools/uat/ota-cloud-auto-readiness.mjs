export const queryCloudApiReady = async ({ request = fetch, timeoutMs = 2000 } = {}) => {
  try {
    const response = await request('http://127.0.0.1:8091/health', {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
    })
    await response?.body?.cancel()
    return response?.status === 200
  } catch { return false }
}

export const createReadyCloudAutoTick = ({ autoTick, apiReady = queryCloudApiReady }) => {
  let startup = true, running = false
  return async () => {
    if (running) return false
    running = true
    try {
      if (!await apiReady()) return false
      const options = { startup }
      startup = false
      return await autoTick(options)
    } finally { running = false }
  }
}
