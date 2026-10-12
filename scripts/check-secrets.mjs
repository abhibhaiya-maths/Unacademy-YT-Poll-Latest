// Scans the repo (and built output, if present) for things that must never be shipped.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = process.cwd()
const SKIP = new Set(['node_modules', '.git', 'release', 'dist'])
const BAD_NAMES = [/^\.env(\..*)?$/, /\.pem$/, /\.p12$/, /\.pfx$/, /\.key$/, /^id_rsa/]
const ALLOW_NAMES = [/^\.env\.example$/]
const PATTERNS = [
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['GitHub fine-grained token', /\bgithub_pat_[A-Za-z0-9_]{40,}\b/],
  ['Supabase secret key', /\bsb_secret_[A-Za-z0-9_-]{10,}\b/],
  ['Private key block', /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Service-role JWT', /service_role/i],
  ['Generic secret assignment', /\b(?:secret|password|passwd|token)\s*[:=]\s*['"][A-Za-z0-9+/_-]{24,}['"]/i]
]
// This file and the unit tests legitimately mention these words.
const SELF = new Set(['scripts/check-secrets.mjs'])
const found = []
let scanned = 0

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue
    const p = join(dir, name)
    const rel = relative(ROOT, p).split('\\').join('/')
    const st = statSync(p)
    if (st.isDirectory()) {
      walk(p)
      continue
    }
    if (BAD_NAMES.some((r) => r.test(name)) && !ALLOW_NAMES.some((r) => r.test(name))) found.push([rel, 'Forbidden file name'])
    if (SELF.has(rel) || st.size > 5_000_000 || /\.(png|ico|icns|zip|exe|woff2?)$/i.test(name)) continue
    scanned++
    const text = readFileSync(p, 'utf8')
    for (const [label, re] of PATTERNS) if (re.test(text)) found.push([rel, label])
  }
}
walk(ROOT)
if (found.length) {
  console.error('SECRET SCAN FAILED:')
  for (const [f, why] of found) console.error('  ' + f + ' -> ' + why)
  process.exit(1)
}
console.log(`Secret scan OK (${scanned} files checked, none flagged).`)
