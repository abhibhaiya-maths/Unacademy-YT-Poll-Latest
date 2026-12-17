import { contextBridge, ipcRenderer } from 'electron'

// The hidden PDF compressor window gets only these few calls (no app data, no network).
contextBridge.exposeInMainWorld('cmp', {
  hello: () => ipcRenderer.send('cmp:hello'),
  stage: (id: string, stage: string) => ipcRenderer.send('cmp:stage', id, stage),
  onJob: (cb: (j: unknown) => void) => ipcRenderer.on('cmp:job', (_e, j) => cb(j)),
  onCancel: (cb: (id: string) => void) => ipcRenderer.on('cmp:cancel', (_e, id) => cb(id)),
  readChunk: (id: string, offset: number, length: number) => ipcRenderer.invoke('cmp:readChunk', id, offset, length),
  asset: (kind: string, name: string) => ipcRenderer.invoke('cmp:asset', kind, name),
  progress: (id: string, done: number, total: number) => ipcRenderer.send('cmp:progress', id, done, total),
  part: (id: string, set: string, index: number, bytes: Uint8Array) => ipcRenderer.invoke('cmp:part', id, set, index, bytes),
  done: (id: string, r: unknown) => ipcRenderer.send('cmp:done', id, r),
  fail: (id: string, code: string) => ipcRenderer.send('cmp:fail', id, code)
})
