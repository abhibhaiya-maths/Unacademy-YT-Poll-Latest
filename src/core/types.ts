export type ChatMessage = {
  id: string
  channelId: string
  name: string
  avatar?: string
  text: string
  /** epoch ms (from YouTube timestamp, falls back to receive time) */
  at: number
  /** true for chat history delivered in the first batch after connecting (never counted as a vote) */
  backlog?: boolean
}

export type Option = 'A' | 'B' | 'C' | 'D'
export const OPTIONS: Option[] = ['A', 'B', 'C', 'D']

export type WatcherStatus =
  | { state: 'idle' }
  | { state: 'connecting' }
  | { state: 'connected'; videoId: string }
  | { state: 'reconnecting'; reason: string }
  | { state: 'error'; message: string }
  | { state: 'ended' }

/** The four poll types the teacher can run. */
export type Mode = 'single' | 'multi' | 'tf' | 'int'
