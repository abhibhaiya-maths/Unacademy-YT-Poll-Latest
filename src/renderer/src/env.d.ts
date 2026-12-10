/// <reference types="vite/client" />
declare global {
  type TgState = { hasToken: boolean; bot: string; chatId: string; chatTitle: string; auto: boolean; ready: boolean; sent: boolean; polls: number }
  type ReportData = {
    brand: string; logo: string | null; teacher: string; group: string; date: string
    polls: number; students: number; answers: number; accuracy: number
    fastest: { name: string; secs: number } | null; streak: { name: string; n: number } | null
    board: { rank: number; name: string; correct: number; polls: number; secs: number }[]
  }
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
      tgToken(token: string): Promise<{ ok: boolean; bot?: string; error?: string }>
      tgChats(): Promise<{ ok: boolean; chats?: { id: string; title: string; type: string }[]; error?: string }>
      tgChat(id: string, title: string): Promise<boolean>
      tgAuto(on: boolean): Promise<boolean>
      tgForget(): Promise<boolean>
      tgData(): Promise<ReportData | null>
      tgSend(png: string, kind: 'manual' | 'auto'): Promise<{ ok: boolean; skipped?: boolean; error?: string }>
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
