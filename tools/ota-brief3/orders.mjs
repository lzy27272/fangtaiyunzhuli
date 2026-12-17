import { luopanOrderActivity } from '../uat/luopan-order-events.mjs'
import { HOUR, MIN, at, clock, iso } from '../uat/operations/shared.mjs'

// The pilot uses observations from the hour leading up to each report. A
// missing slot must not silently turn a three-hour comparison into six hours.
const slots = [8, 11, 14, 17, 20, 23]
const inSlot = (stamp, cutoff) => stamp >= cutoff - HOUR && stamp <= cutoff

// The caller supplies adjacent observations of the same authorized store.
// Only the latest report is counted, since it covers the whole business day.
export function orderSummary({ pms, from, to } = {}) {
  if (typeof pms?.observedAt !== 'string' || typeof from !== 'string' || typeof to !== 'string') return null
  const stamp = Date.parse(pms.observedAt)
  if (!Number.isFinite(stamp) || (to !== pms.observedAt && to !== iso(stamp))) return null
  const activity = luopanOrderActivity([pms], stamp, 0, from)
  if (!activity || Date.parse(activity.end) !== Math.floor(stamp / MIN) * MIN) return null
  const midnight = at(pms.businessDate)
  const slot = slots.find(h => inSlot(stamp, midnight + h * HOUR))
  const previous = Date.parse(from)
  if (!slot || (slot === 8 ? previous !== midnight : !inSlot(previous, midnight + (slot - 3) * HOUR))) return null
  // Cancellation reports count events. Multiple cancellations of one booking
  // must not be labelled as distinct orders. Never copy event details or keys.
  return {
    from: clock(previous),
    to: clock(stamp),
    created: activity.events.createdOrders,
    cancelled: activity.events.cancellationEvents,
    addedNights: activity.added,
    cancelledNights: activity.cancelled,
    channels: activity.channels.map(({ name, createdOrders, cancellationEvents }) => ({
      name, created: createdOrders, cancelled: cancellationEvents,
    })),
  }
}
