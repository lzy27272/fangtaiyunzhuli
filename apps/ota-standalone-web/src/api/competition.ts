import { authenticatedRequest, scopedPath, type HotelContext } from './business'
import type { Report } from '../domain/competition'

export async function loadCompetition(context: HotelContext, date: string, signal: AbortSignal) {
  const path = scopedPath(context, '/ctrip-competition') + '?' + new URLSearchParams({ date })
  const result = await authenticatedRequest<Report>(path, { signal, cache: 'no-store' })
  if (!result || result.businessDate !== date) throw new Error('竞争圈营业日核对失败')
  return result
}
