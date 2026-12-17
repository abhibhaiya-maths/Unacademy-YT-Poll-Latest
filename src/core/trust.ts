/** Pure check: is this URL one of OUR renderer pages (packaged file, or the dev server)? */
export function isTrustedUrl(url: string | undefined | null, devUrl?: string | null): boolean {
  if (!url) return false
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (devUrl) {
    try {
      const d = new URL(devUrl)
      if (u.protocol === d.protocol && u.host === d.host) return true
    } catch {
      /* ignore bad dev url */
    }
  }
  if (u.protocol === 'file:') return /\/renderer\/(index|compressor)\.html$/.test(decodeURIComponent(u.pathname))
  return false
}
