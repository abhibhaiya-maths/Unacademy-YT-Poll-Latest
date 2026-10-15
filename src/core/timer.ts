/** Rules for adding time to a poll that is already running. Pure functions, so they can be tested. */
export const ADD_MIN_SEC = 5
export const ADD_MAX_SEC = 300 // per request
export const POLL_MAX_MS = 30 * 60 * 1000 // a poll can never be stretched beyond 30 minutes from now

/** New end time / total length after adding `addSec`, or null when the request is not acceptable. */
export function extendPoll(endsAt: number, totalMs: number, addSec: unknown, now: number): { endsAt: number; totalMs: number } | null {
  const s = Math.round(Number(addSec))
  if (!Number.isFinite(s) || s < ADD_MIN_SEC || s > ADD_MAX_SEC) return null
  if (!(endsAt > now)) return null // the poll has already ended
  if (endsAt - now + s * 1000 > POLL_MAX_MS) return null
  return { endsAt: endsAt + s * 1000, totalMs: totalMs + s * 1000 }
}
