/**
 * Ref callback for scrolling lists: sets data-fade="top|bottom|both" while there is more to scroll,
 * so the CSS can fade that edge (a soft "more below" hint instead of a row cut in half).
 */
const watched = new WeakSet<Element>()
export function fadeRef(el: HTMLElement | null) {
  if (!el || watched.has(el)) return
  watched.add(el)
  const update = () => {
    const more = el.scrollHeight - el.clientHeight > 2
    const top = more && el.scrollTop > 2
    const bottom = more && el.scrollTop + el.clientHeight < el.scrollHeight - 2
    const v = top && bottom ? 'both' : top ? 'top' : bottom ? 'bottom' : ''
    if (el.dataset.fade !== v) el.dataset.fade = v
  }
  el.addEventListener('scroll', update, { passive: true })
  new ResizeObserver(update).observe(el)
  new MutationObserver(update).observe(el, { childList: true, subtree: true })
  update()
}
