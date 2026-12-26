import { defineConfig, externalizeDepsPlugin, bytecodePlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { readdirSync, readFileSync } from 'node:fs'

// pdf.js needs its fonts, character maps and image decoders at run time (class-notes PDF compressor).
// They are copied next to the renderer as plain files; the main process hands them to the hidden
// compressor window, so nothing is ever fetched from the internet.
const pdfjsDir = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
const pdfjsAssets = () => ({
  name: 'pdfjs-assets',
  apply: 'build' as const,
  generateBundle(this: any) {
    for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
      for (const f of readdirSync(join(pdfjsDir, dir))) {
        if (/^quickjs/i.test(f)) continue // JavaScript-in-PDF engine: never needed for printing pages
        this.emitFile({ type: 'asset', fileName: `pdfjs/${dir}/${f}`, source: readFileSync(join(pdfjsDir, dir, f)) })
      }
    }
  }
})

// Anti-copying hardening (all free):
//  - no source maps anywhere (nobody can map the shipped code back to our source)
//  - main process + preload are minified
//  - main process is compiled to V8 bytecode (the shipped file is not readable JavaScript).
//    PV_BYTECODE=0 switches only that one step off, if a build ever misbehaves; the CI sets it to 1.
const bytecode = process.env.PV_BYTECODE === '1'

export default defineConfig({
  main: {
    plugins: [...(bytecode ? [bytecodePlugin()] : []), externalizeDepsPlugin()],
    build: { sourcemap: false, minify: 'esbuild', rollupOptions: { input: { index: 'src/main/index.ts' } } }
  },
  preload: {
    // the preload runs in a sandbox, where bytecode cannot be loaded, so it is only minified
    plugins: [externalizeDepsPlugin()],
    build: { sourcemap: false, minify: 'esbuild', rollupOptions: { input: { index: 'src/preload/index.ts', compress: 'src/preload/compress.ts' } } }
  },
  renderer: {
    root: 'src/renderer',
    build: { sourcemap: false, minify: 'esbuild', rollupOptions: { input: { index: 'src/renderer/index.html', compressor: 'src/renderer/compressor.html' } } },
    // dev only: pre-bundle the PDF engines at start-up. Otherwise the first Class Notes tab (which starts the
    // hidden compressor) makes Vite find them late and reload every open page - the Telegram panel then vanished.
    optimizeDeps: { entries: ['index.html', 'compressor.html'], include: ['pdf-lib', 'pdfjs-dist/legacy/build/pdf.mjs'] },
    plugins: [react(), pdfjsAssets()]
  }
})
