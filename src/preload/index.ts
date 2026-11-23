import { contextBridge, ipcRenderer } from 'electron'

// Only these safe actions are exposed to the UI.
contextBridge.exposeInMainWorld('api', {
  state: () => ipcRenderer.invoke('state'),
  onState: (cb: (s: any) => void) => {
    const h = (_e: unknown, s: any) => cb(s)
    ipcRenderer.on('state', h)
    return () => ipcRenderer.removeListener('state', h)
  },
  watchStart: (url: string) => ipcRenderer.invoke('watch:start', url),
  watchStop: () => ipcRenderer.invoke('watch:stop'),
  setMode: (m: string | null) => ipcRenderer.invoke('mode:set', m),
  pollStart: (seconds: number) => ipcRenderer.invoke('poll:start', seconds),
  pollEnd: () => ipcRenderer.invoke('poll:end'),
  pollAddTime: (sec: number) => ipcRenderer.invoke('poll:addTime', sec) as Promise<boolean>,
  pollReveal: (o: string) => ipcRenderer.invoke('poll:reveal', o),
  pollReset: () => ipcRenderer.invoke('poll:reset'),
  sessionReset: () => ipcRenderer.invoke('session:reset'),
  csv: () => ipcRenderer.invoke('poll:csv'),
  maxToggle: () => ipcRenderer.invoke('win:maxToggle'),
  resizeStart: (x: number, y: number) => ipcRenderer.send('win:resizeStart', x, y),
  resizeMove: (x: number, y: number) => ipcRenderer.send('win:resizeMove', x, y),
  resizeEnd: () => ipcRenderer.send('win:resizeEnd'),
  boardSize: (on: boolean | 'hof') => ipcRenderer.send('win:board', on),
  hofRefresh: () => ipcRenderer.invoke('hof:refresh') as Promise<boolean>,
  collapse: () => ipcRenderer.invoke('win:collapse'),
  expand: () => ipcRenderer.invoke('win:expand'),
  login: (username: string, pw: string) => ipcRenderer.invoke('auth:login', username, pw),
  brandLookup: (username: string) => ipcRenderer.invoke('brand:lookup', username) as Promise<boolean>,
  logout: () => ipcRenderer.invoke('auth:logout'),
  changePassword: (username: string, current: string, next: string) => ipcRenderer.invoke('auth:change', username, current, next),
  contactOpen: (what: 'mail' | 'insta', plan?: string, name?: string) => ipcRenderer.invoke('contact:open', what, plan, name),
  updateCheck: () => ipcRenderer.invoke('update:check') as Promise<boolean>,
  updateInstall: () => ipcRenderer.invoke('update:install') as Promise<boolean>,
  readClipboard: () => ipcRenderer.invoke('clipboard:readText') as Promise<string>,
  contactCopy: () => ipcRenderer.invoke('contact:copy'),
  lockSize: (tall: boolean) => ipcRenderer.send('win:lockSize', tall),
  close: () => ipcRenderer.invoke('win:close')
})
