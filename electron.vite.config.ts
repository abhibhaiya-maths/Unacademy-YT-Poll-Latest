import { defineConfig, externalizeDepsPlugin, bytecodePlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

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
    build: { sourcemap: false, minify: 'esbuild', rollupOptions: { input: { index: 'src/preload/index.ts' } } }
  },
  renderer: {
    root: 'src/renderer',
    build: { sourcemap: false, minify: 'esbuild', rollupOptions: { input: 'src/renderer/index.html' } },
    plugins: [react()]
  }
})
