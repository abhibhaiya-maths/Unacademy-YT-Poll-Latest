/// <reference types="vite/client" />
declare global {
  interface Window {
    api: {
      state(): Promise<any>
      onState(cb: (s: any) => void): () => void
      watchStart(url: string): Promise<void>
      watchStop(): Promise<void>
      setMode(m: string | null): Promise<void>
      pollStart(seconds: number): Promise<void>
      pollEnd(): Promise<void>
      pollReveal(o: string): Promise<void>
      pollReset(): Promise<void>
      sessionReset(): Promise<void>
      csv(): Promise<void>
      maxToggle(): Promise<void>
      resizeStart(x: number, y: number): void
      resizeMove(x: number, y: number): void
      resizeEnd(): void
      bubbleDragStart(x: number, y: number): void
      bubbleDragMove(x: number, y: number): void
      bubbleDragEnd(): void
      contactOpen(what: 'mail' | 'insta', plan?: string, name?: string): Promise<boolean>
      updateCheck(): Promise<boolean>
      updateInstall(): Promise<boolean>
      readClipboard(): Promise<string>
      contactCopy(): Promise<boolean>
      lockSize(tall: boolean): void
      collapse(): Promise<void>
      expand(): Promise<void>
      login(username: string, pw: string): Promise<{ r: 'ok' | 'bad' | 'badname' | 'wait' | 'offline' | 'error'; wait: number; status: string }>
      logout(): Promise<boolean>
      changePassword(username: string, current: string, next: string): Promise<{ r: 'ok' | 'bad' | 'badname' | 'short' | 'wait' | 'offline' | 'error'; wait: number }>
      close(): Promise<void>
    }
  }
}
export {}
