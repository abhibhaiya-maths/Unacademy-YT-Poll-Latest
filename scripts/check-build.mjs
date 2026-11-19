// Runs right after "electron-vite build": refuses to continue if the output is not hardened as intended.
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const files = []
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n)
    statSync(p).isDirectory() ? walk(p) : files.push(p)
  }
}
walk('out')
const maps = files.filter((f) => f.endsWith('.map'))
if (maps.length) {
  console.error('BUILD CHECK FAILED: source maps found:\n' + maps.join('\n'))
  process.exit(1)
}
if (process.env.PV_BYTECODE === '1' && !files.some((f) => f.startsWith(join('out', 'main')) && f.endsWith('.jsc'))) {
  console.error('BUILD CHECK FAILED: PV_BYTECODE=1 but no bytecode (.jsc) file in out/main')
  process.exit(1)
}
console.log(`Build check OK (${files.length} files, no source maps${process.env.PV_BYTECODE === '1' ? ', main process is bytecode' : ''})`)
