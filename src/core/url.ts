/** Extracts an 11-char YouTube video id from a URL or a bare id. Returns null if invalid. */
export function parseVideoId(input: string): string | null {
  const s = (input || '').trim()
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s
  let u: URL
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s)
  } catch {
    return null
  }
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, '')
  let id: string | null = null
  if (host === 'youtu.be') id = u.pathname.split('/')[1] || null
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v')
    else {
      const m = u.pathname.match(/^\/(?:live|embed|shorts|v)\/([^/?#]+)/)
      if (m) id = m[1]
    }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null
}
