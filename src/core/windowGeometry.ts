/** Coordinates are Electron display-independent pixels (DIP), never raw screen pixels. */
export type Rect = { x: number; y: number; width: number; height: number }
export type Size = { width: number; height: number }
export const EDGE_GAP = 16
export const MIN_PANEL_HEIGHT = 200
export const MIN_HISTORY_HEIGHT = 150
export const COMPACT_WIDTH = 300
/** Whole app drawn a little smaller (same layout, same look, just less screen): 300 CSS px -> 264 real px. Ctrl 0 returns here. */
export const UI_ZOOM = 0.88
export const MIN_PANEL_WIDTH = 280
/** A width the teacher chose by hand is kept down to this (the content scrolls below ~250). */
export const MIN_FIT_WIDTH = 180
// Compact default; leaderboard width is based on measured text, not the tab name.
export const FIT_WIDTH = { picker: COMPACT_WIDTH, hof: COMPACT_WIDTH, home: COMPACT_WIDTH, ready: COMPACT_WIDTH, running: COMPACT_WIDTH, closed: COMPACT_WIDTH, revealed: COMPACT_WIDTH, overall: COMPACT_WIDTH, analytics: COMPACT_WIDTH, history: COMPACT_WIDTH, close: COMPACT_WIDTH } as const
export type FitView = keyof typeof FIT_WIDTH
const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), Math.max(lo, hi))
/** Top-right corner of the screen, a little away from the edges: the panel then has the whole screen below it to grow into. */
export function topRight(area: Rect, size: Size, gap = EDGE_GAP): Rect {
  const r = bottomRight(area, size, gap)
  const gy = Math.min(gap, Math.max(0, Math.floor((area.height - r.height) / 2)))
  return { ...r, y: area.y + gy }
}

export function bottomRight(area: Rect, size: Size, gap = EDGE_GAP): Rect {
  const gx = Math.min(gap, Math.max(0, Math.floor((area.width - size.width) / 2)))
  const gy = Math.min(gap, Math.max(0, Math.floor((area.height - size.height) / 2)))
  const width = clamp(Math.round(size.width), 1, Math.max(1, area.width - gx * 2))
  const height = clamp(Math.round(size.height), 1, Math.max(1, area.height - gy * 2))
  return { x: area.x + area.width - gx - width, y: area.y + area.height - gy - height, width, height }
}
export const MAX_AUTO_WIDTH = 420
/** Measured full row width in CSS pixels, including rank, score and padding. */
export function contentWidth(view: FitView, measured = 0, zoom = 1): number {
  if (!['revealed', 'overall', 'hof'].includes(view) || !Number.isFinite(measured)) return COMPACT_WIDTH
  return clamp(Math.ceil(measured * zoom / 8) * 8, COMPACT_WIDTH, MAX_AUTO_WIDTH)
}
export function fitSize(area: Rect, view: FitView, contentHeight: number, zoom = 1, width: number = FIT_WIDTH[view]): Size {
  const maxW = Math.max(1, area.width - EDGE_GAP * 2)
  const maxH = Math.max(1, area.height - EDGE_GAP * 2)
  const minimum = view === 'history' ? MIN_HISTORY_HEIGHT : MIN_PANEL_HEIGHT
  // results lists may use more of the screen (more students visible at once); other screens stay compact
  const tall = view === 'revealed' || view === 'overall'
  const compactCap = Math.min(maxH, Math.max(minimum, tall ? Math.min(760, Math.floor(area.height * .86)) : Math.min(660, Math.floor(area.height * .78))))
  return { width: clamp(Math.round(width), Math.min(MIN_FIT_WIDTH, maxW), maxW), height: clamp(Math.ceil(contentHeight * zoom), Math.min(minimum, compactCap), compactCap) }
}
/** Resize keeping the top-right corner: the panel grows / shrinks DOWNWARD. Only if it would run off the bottom of the screen is it pushed up. */
export function resizeAtAnchor(area: Rect, current: Rect, size: Size): Rect {
  const width = clamp(Math.round(size.width), 1, area.width)
  const height = clamp(Math.round(size.height), 1, area.height)
  return { x: clamp(current.x + current.width - width, area.x, area.x + area.width - width), y: clamp(current.y, area.y, area.y + area.height - height), width, height }
}
export function clampRect(area: Rect, rect: Rect): Rect {
  const width = clamp(rect.width, 1, area.width), height = clamp(rect.height, 1, area.height)
  return { x: clamp(rect.x, area.x, area.x + area.width - width), y: clamp(rect.y, area.y, area.y + area.height - height), width, height }
}
