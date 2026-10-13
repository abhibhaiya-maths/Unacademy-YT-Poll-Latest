import { app, ipcMain, session, Menu } from 'electron'
import { isTrustedUrl } from '../core/trust.ts'

const devUrl = () => process.env['ELECTRON_RENDERER_URL'] ?? null

/** Wrap ipcMain so only our own pages can call the main process. Call BEFORE registering handlers. */
export function guardIpc() {
  const ok = (e: any) => isTrustedUrl(e?.senderFrame?.url, devUrl())
  const handle = ipcMain.handle.bind(ipcMain)
  const on = ipcMain.on.bind(ipcMain)
  ;(ipcMain as any).handle = (ch: string, fn: (e: any, ...a: any[]) => any) =>
    handle(ch, (e, ...a) => (ok(e) ? fn(e, ...a) : undefined))
  ;(ipcMain as any).on = (ch: string, fn: (e: any, ...a: any[]) => void) =>
    on(ch, (e, ...a) => {
      if (ok(e)) fn(e, ...a)
    })
}

/** Block navigation / new windows / permission prompts. Our windows never need them. */
export function lockDownWebContents() {
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-navigate', (ev, url) => {
      if (!isTrustedUrl(url, devUrl())) ev.preventDefault()
    })
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-attach-webview', (ev) => ev.preventDefault())
    // Right-click / touch long-press on a text box: Cut, Copy, Paste, Select All (Electron shows nothing by default)
    wc.on('context-menu', (_ev, params) => {
      if (!params.isEditable && !params.selectionText) return
      const f = params.editFlags
      const items: Electron.MenuItemConstructorOptions[] = params.isEditable
        ? [
            { label: 'Cut', role: 'cut', enabled: f.canCut },
            { label: 'Copy', role: 'copy', enabled: f.canCopy },
            { label: 'Paste', role: 'paste', enabled: f.canPaste },
            { type: 'separator' },
            { label: 'Select All', role: 'selectAll', enabled: f.canSelectAll }
          ]
        : [{ label: 'Copy', role: 'copy', enabled: f.canCopy }]
      Menu.buildFromTemplate(items).popup()
    })
  })
  const s = session.defaultSession
  s.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  s.setPermissionCheckHandler(() => false)
}

/** Only one copy of the app; a second launch just brings the first to front. */
export function singleInstance(focus: () => void): boolean {
  if (!app.requestSingleInstanceLock()) return false
  app.on('second-instance', () => focus())
  return true
}
