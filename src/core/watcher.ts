import type { ChatMessage, WatcherStatus } from './types.ts'
import { parseVideoId } from './url.ts'
import { extractConfig, extractJsonAfter, initialContinuation, isChatDisabled, parseChatResponse } from './parse.ts'

export type FetchLike = (url: string, init?: any) => Promise<{ ok: boolean; status: number; text(): Promise<string>; json(): Promise<any> }>

export type WatcherDeps = {
  fetch: FetchLike
  onMessage: (m: ChatMessage) => void
  onStatus: (s: WatcherStatus) => void
  sleep?: (ms: number) => Promise<void>
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const MAX_FAILS = 8

/**
 * Reads public live chat WITHOUT the official API or any sign-in.
 * Uses YouTube's own web chat endpoint (unofficial: may change without notice).
 */
export class ChatWatcher {
  private deps: WatcherDeps
  private run = 0
  private seen = new Set<string>()
  stats = { received: 0, duplicates: 0, polls: 0, reconnects: 0, badPolls: 0, startedAt: 0 }

  constructor(deps: WatcherDeps) {
    this.deps = deps
  }

  private sleep(ms: number) {
    return (this.deps.sleep ?? ((n) => new Promise((r) => setTimeout(r, n))))(ms)
  }

  stop() {
    this.run++
    this.deps.onStatus({ state: 'idle' })
  }

  async start(urlOrId: string) {
    const videoId = parseVideoId(urlOrId)
    const me = ++this.run
    if (!videoId) return this.deps.onStatus({ state: 'error', message: 'Invalid Link. Paste The Full YouTube Live Link.' })
    this.seen.clear()
    this.stats = { received: 0, duplicates: 0, polls: 0, reconnects: 0, badPolls: 0, startedAt: Date.now() }
    this.deps.onStatus({ state: 'connecting' })

    let cfg: ReturnType<typeof extractConfig> = null
    let next: { continuation: string; timeoutMs: number } | null = null
    try {
      const res = await this.deps.fetch(`https://www.youtube.com/live_chat?is_popout=1&v=${videoId}`, {
        headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' }
      })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const html = await res.text()
      cfg = extractConfig(html)
      const data = extractJsonAfter(html, 'window["ytInitialData"] =') ?? extractJsonAfter(html, 'var ytInitialData =') ?? extractJsonAfter(html, 'ytInitialData =')
      if (!cfg || !data) throw new Error('Could Not Read The Chat Page (YouTube May Have Changed Its Format)')
      if (isChatDisabled(data)) {
        return this.deps.onStatus({ state: 'error', message: 'Live Chat Is Not Available For This Video (Chat Is Off, Or The Video Is Not Live).' })
      }
      next = initialContinuation(data)
      if (!next) throw new Error('Could Not Find The Chat Start Token')
    } catch (e: any) {
      return this.deps.onStatus({ state: 'error', message: String(e?.message ?? e) })
    }
    if (me !== this.run) return
    this.deps.onStatus({ state: 'connected', videoId })

    let fails = 0
    let firstBatch = true // chat history sent right after connecting is not a live answer
    while (me === this.run && next) {
      try {
        const res = await this.deps.fetch(`https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key=${cfg!.apiKey}&prettyPrint=false`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
          body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: cfg!.clientVersion, hl: 'en' } }, continuation: next.continuation })
        })
        if (!res.ok) throw new Error('HTTP ' + res.status)
        const body = await res.json()
        if (me !== this.run) return
        const out = parseChatResponse(body)
        this.stats.polls++
        if (out.readable) this.stats.badPolls = 0
        else {
          this.stats.badPolls++
          if (!out.next) out.next = next // keep trying: an unreadable reply is not the end of the stream
        }
        if (fails > 0) {
          fails = 0
          this.deps.onStatus({ state: 'connected', videoId })
        }
        for (const m of out.messages) {
          if (this.seen.has(m.id)) {
            this.stats.duplicates++
            continue
          }
          this.seen.add(m.id)
          this.stats.received++
          this.deps.onMessage(firstBatch ? { ...m, backlog: true } : m)
        }
        if (out.readable) firstBatch = false
        if (!out.next) {
          return this.deps.onStatus({ state: 'ended' })
        }
        next = out.next
        await this.sleep(Math.min(Math.max(next.timeoutMs, 800), 5000))
      } catch (e: any) {
        fails++
        this.stats.reconnects++
        if (fails > MAX_FAILS) return this.deps.onStatus({ state: 'error', message: 'Lost Connection To Chat: ' + String(e?.message ?? e) })
        this.deps.onStatus({ state: 'reconnecting', reason: String(e?.message ?? e) })
        await this.sleep(Math.min(1000 * fails, 5000))
      }
    }
  }
}
