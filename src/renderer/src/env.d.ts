/// <reference types="vite/client" />
declare global {
  type NotesTab = 'notes' | 'gift'
  type NoteItem = {
    id: string; tab: NotesTab; name: string; size: number
    state: 'added' | 'queued' | 'compressing' | 'ready' | 'sending' | 'sent' | 'error'
    done: number; total: number; out: number; nParts: number; sentParts: number
    choice?: 'original' | 'lossless' | 'image'; err?: string; stage?: string
  }
  type NotesState = { items: NoteItem[]; sending: NotesTab[] }
  type TgState = { state: 'ready' | 'none' | 'offline' | 'not_setup'; title: string; link: string; ok: boolean; polls: number; sentAt: number; sentPolls: number }
  type CardData = import('../../core/dailyCard').CardData
  interface Window {
    api: {
      state(): Promise<any>
      onState(cb: (s: any) => void): () => void
      watchStart(url: string): Promise<void>
      watchStop(): Promise<void>
      setMode(m: string | null): Promise<void>
      pollStart(seconds: number): Promise<void>
      pollEnd(): Promise<void>
      pollAddTime(sec: number): Promise<boolean>
      pollReveal(o: string): Promise<void>
      pollRespondents(query:string,offset:number): Promise<{rows:{key:string;name:string;avatar?:string;changes?:number}[];more:boolean}>
      pollHistory(key: string): Promise<{name:string;avatar?:string;changes:number;omitted:number;entries:{answer:string;secs:number}[]}|null>
      bubbleDown(x:number,y:number): void
      bubbleMove(x:number,y:number): void
      bubbleUp(x:number,y:number,cancel:boolean): void
      pollReset(): Promise<void>
      sessionReset(): Promise<void>
      csv(): Promise<void>
      maxToggle(): Promise<void>
      resizeStart(x: number, y: number): void
      resizeMove(x: number, y: number): void
      autoSize(): void
      resizeEnd(): void
      contactOpen(what: 'mail' | 'insta', plan?: string, name?: string): Promise<boolean>
      updateCheck(): Promise<boolean>
      updateInstall(): Promise<boolean>
      readClipboard(): Promise<string>
      contactCopy(): Promise<boolean>
      lockSize(tall: boolean): void
      fitContent(view: string, height: number, measuredWidth?: number): void
      hofSelectGroup(id: string): Promise<boolean>
      hofHideGroup(id: string): Promise<boolean>
      tgGet(): Promise<TgState | null>
      notesGet(): Promise<NotesState | null>
      onNotes(cb: (s: NotesState) => void): () => void
      notesPick(tab: NotesTab): Promise<{ added: number; skipped: number }>
      notesAdd(tab: NotesTab, paths: string[]): Promise<{ added: number; skipped: number }>
      notesRemove(id: string): Promise<boolean>
      notesCompress(tab: NotesTab, ids: string[]): Promise<number>
      notesWarm(): Promise<boolean>
      notesSend(tab: NotesTab, title: string): Promise<{ ok: boolean; error?: string }>
      notesClearSent(tab: NotesTab): Promise<boolean>
      filePath(f: File): string
      tgData(): Promise<CardData | null>
      tgSend(png: string): Promise<{ ok: boolean; error?: string; wait?: number; sentAt?: number }>
      hofAddGroup(label: string): Promise<string | null>
      hofRefresh(): Promise<boolean>
      collapse(): Promise<void>
      expand(): Promise<void>
      login(username: string, pw: string): Promise<{ r: 'ok' | 'bad' | 'badname' | 'wait' | 'offline' | 'error'; wait: number; status: string }>
      brandLookup(username: string): Promise<boolean>
      logout(): Promise<boolean>
      changePassword(username: string, current: string, next: string): Promise<{ r: 'ok' | 'bad' | 'badname' | 'short' | 'wait' | 'offline' | 'error'; wait: number }>
      analyticsOpen(): Promise<boolean>
      analyticsMeta(): Promise<{group:string;current:boolean;error:boolean;history:{id:string;started:number;status:string}[]}|null>
      analyticsValues(id:string,keys:string[]): Promise<Record<string,number|null>|null>
      analyticsSample(data:object): Promise<boolean>
      analyticsExport(id:string): Promise<boolean>
      close(): Promise<void>
    }
  }
}
export {}
