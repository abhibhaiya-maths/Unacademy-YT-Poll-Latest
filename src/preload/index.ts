import { contextBridge, ipcRenderer, webUtils } from 'electron'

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
  pollRespondents: (query: string, offset: number) => ipcRenderer.invoke('poll:respondents', query, offset),
  pollHistory: (key: string) => ipcRenderer.invoke('poll:history', key),
  bubbleDown: (x: number, y: number) => ipcRenderer.send('bubble:down', x, y),
  bubbleMove: (x: number, y: number) => ipcRenderer.send('bubble:move', x, y),
  bubbleUp: (x: number, y: number, cancel: boolean) => ipcRenderer.send('bubble:up', x, y, cancel),
  pollReset: () => ipcRenderer.invoke('poll:reset'),
  sessionReset: () => ipcRenderer.invoke('session:reset'),
  csv: () => ipcRenderer.invoke('poll:csv'),
  maxToggle: () => ipcRenderer.invoke('win:maxToggle'),
  resizeStart: (x: number, y: number) => ipcRenderer.send('win:resizeStart', x, y),
  resizeMove: (x: number, y: number) => ipcRenderer.send('win:resizeMove', x, y),
  autoSize: () => ipcRenderer.send('win:autoSize'),
  resizeEnd: () => ipcRenderer.send('win:resizeEnd'),
  fitContent: (view: string, height: number, measuredWidth = 0) => ipcRenderer.send('win:fit', view, height, measuredWidth),
  hofSelectGroup: (id: string) => ipcRenderer.invoke('hof:selectGroup', id) as Promise<boolean>,
  tgGet: () => ipcRenderer.invoke('tg:get'),
  tgData: () => ipcRenderer.invoke('tg:data'),
  tgSend: (png: string) => ipcRenderer.invoke('tg:send', png),
  notesGet: () => ipcRenderer.invoke('notes:get'),
  onNotes: (cb: (s: any) => void) => {
    const h = (_e: unknown, s: any) => cb(s)
    ipcRenderer.on('notes:state', h)
    return () => ipcRenderer.removeListener('notes:state', h)
  },
  notesPick: (tab: string) => ipcRenderer.invoke('notes:pick', tab),
  notesAdd: (tab: string, paths: string[]) => ipcRenderer.invoke('notes:add', tab, paths),
  notesRemove: (id: string) => ipcRenderer.invoke('notes:remove', id),
  notesCompress: (tab: string, ids: string[]) => ipcRenderer.invoke('notes:compress', tab, ids),
  notesWarm: () => ipcRenderer.invoke('notes:warm'),
  notesSend: (tab: string, title: string) => ipcRenderer.invoke('notes:send', tab, title),
  notesClearSent: (tab: string) => ipcRenderer.invoke('notes:clearSent', tab),
  filePath: (f: File) => { try { return webUtils.getPathForFile(f) } catch { return '' } },
  hofHideGroup: (id: string) => ipcRenderer.invoke('hof:hideGroup', id) as Promise<boolean>,
  hofAddGroup: (label: string) => ipcRenderer.invoke('hof:addGroup', label) as Promise<string | null>,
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
  analyticsOpen: () => ipcRenderer.invoke('analytics:open'),
  analyticsMeta: () => ipcRenderer.invoke('analytics:meta'),
  analyticsValues: (id: string, keys: string[]) => ipcRenderer.invoke('analytics:values', id, keys),
  analyticsSample: (data: object) => ipcRenderer.invoke('analytics:sample', data),
  analyticsExport: (id: string) => ipcRenderer.invoke('analytics:export', id),
  close: () => ipcRenderer.invoke('win:close')
})
