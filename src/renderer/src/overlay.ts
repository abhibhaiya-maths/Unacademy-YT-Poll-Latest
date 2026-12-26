import { useEffect } from 'react'

/**
 * Windows treats the title bar's drag area as "window frame" even when a full-panel overlay is drawn on top
 * of it, so taps there (e.g. the ✕ of a big QR in a maximised window) never reach the overlay.
 * While any overlay is open the title bar stops being a drag area. Reference-counted: several overlays may be open.
 */
let open = 0
const apply = () => document.documentElement.classList.toggle('nodrag', open > 0)
export function useNoDrag(active: boolean) {
  useEffect(() => {
    if (!active) return
    open++
    apply()
    return () => { open = Math.max(0, open - 1); apply() }
  }, [active])
}
