import type { ChatMessage } from './types.ts'

type Json = any

/** Pull a JSON object that follows `marker` out of an HTML page (brace-matched, string-aware). */
export function extractJsonAfter(html: string, marker: string): Json | null {
  const i = html.indexOf(marker)
  if (i < 0) return null
  const start = html.indexOf('{', i + marker.length)
  if (start < 0) return null
  let depth = 0
  let inStr = false
  let esc = false
  for (let p = start; p < html.length; p++) {
    const c = html[p]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, p + 1))
        } catch {
          return null
        }
      }
    }
  }
  return null
}

export function extractConfig(html: string): { apiKey: string; clientVersion: string } | null {
  const key = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1]
  const ver = html.match(/"INNERTUBE_CONTEXT_CLIENT_VERSION":"([^"]+)"/)?.[1] ?? '2.20240101.00.00'
  return key ? { apiKey: key, clientVersion: ver } : null
}

export type Next = { continuation: string; timeoutMs: number } | null

export function pickContinuation(continuations: Json[] | undefined): Next {
  for (const c of continuations ?? []) {
    const d =
      c.invalidationContinuationData ?? c.timedContinuationData ?? c.reloadContinuationData
    if (d?.continuation) return { continuation: d.continuation, timeoutMs: Number(d.timeoutMs) || 2000 }
  }
  return null
}

export function initialContinuation(initialData: Json): Next {
  return pickContinuation(initialData?.contents?.liveChatRenderer?.continuations)
}

export function isChatDisabled(initialData: Json): boolean {
  return !initialData?.contents?.liveChatRenderer
}

function runsToText(runs: Json[] | undefined): string {
  return (runs ?? []).map((r) => (typeof r.text === 'string' ? r.text : r.emoji?.shortcuts?.[0] ?? '')).join('')
}

/** Converts one polling response into normalized messages + next continuation. */
const KNOWN_ITEMS = ['liveChatTextMessageRenderer', 'liveChatPaidMessageRenderer', 'liveChatPaidStickerRenderer', 'liveChatMembershipItemRenderer', 'liveChatViewerEngagementMessageRenderer', 'liveChatPlaceholderItemRenderer', 'liveChatSponsorshipsGiftPurchaseAnnouncementRenderer', 'liveChatSponsorshipsGiftRedemptionAnnouncementRenderer', 'liveChatModeChangeMessageRenderer']

/** `readable` is false when the reply no longer looks like a chat reply, or chat items arrive in a shape we do not know. */
export function parseChatResponse(resp: Json): { messages: ChatMessage[]; next: Next; readable: boolean } {
  const lc = resp?.continuationContents?.liveChatContinuation
  const messages: ChatMessage[] = []
  let unknown = 0
  for (const a of lc?.actions ?? []) {
    const item = a?.addChatItemAction?.item ?? a?.replayChatItemAction?.actions?.[0]?.addChatItemAction?.item
    if (item && !Object.keys(item).some((k) => KNOWN_ITEMS.includes(k))) unknown++
    const r = item?.liveChatTextMessageRenderer ?? item?.liveChatPaidMessageRenderer
    if (!r?.id) continue
    const usec = Number(r.timestampUsec)
    const photos = r.authorPhoto?.thumbnails
    const avatar = Array.isArray(photos) ? photos[0]?.url : undefined
    messages.push({
      id: String(r.id),
      channelId: String(r.authorExternalChannelId ?? ''),
      name: String(r.authorName?.simpleText ?? 'Unknown'),
      ...(typeof avatar === 'string' && /^https:\/\/(?:yt3\.ggpht\.com|yt3\.googleusercontent\.com)\//i.test(avatar) && avatar.length <= 2048 ? { avatar } : {}),
      text: runsToText(r.message?.runs),
      at: Number.isFinite(usec) && usec > 0 ? Math.floor(usec / 1000) : Date.now()
    })
  }
  const readable = !!lc && !(unknown > 0 && messages.length === 0)
  return { messages, next: pickContinuation(lc?.continuations), readable }
}
