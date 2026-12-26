#!/usr/bin/env node
/**
 * Generates Tauri v2 `latest.json` updater manifest from signed NSIS / MSI artifacts
 * produced by `TAURI_SIGNING_PRIVATE_KEY=... npm run build`.
 *
 * Usage: node scripts/generate-updater-manifest.mjs [--out path/to/latest.json]
 */
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const version = pkg.version
const tag = `v${version}`
const repo = 'gsakkaf93/Nassila'
const baseUrl = `https://github.com/${repo}/releases/download/${tag}`

const nsisDir = path.join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis')
const msiDir = path.join(root, 'src-tauri', 'target', 'release', 'bundle', 'msi')

const nsisName = `Nassila_${version}_x64-setup.exe`
const msiName = `Nassila_${version}_x64_en-US.msi`

function readSig(dir, fileName) {
  const sigPath = path.join(dir, `${fileName}.sig`)
  if (!fs.existsSync(sigPath)) return null
  return fs.readFileSync(sigPath, 'utf8').trim()
}

const nsisSig = readSig(nsisDir, nsisName)
const msiSig = readSig(msiDir, msiName)

if (!nsisSig && !msiSig) {
  console.error(
    `No .sig files found for ${version}. Build with TAURI_SIGNING_PRIVATE_KEY set first.`
  )
  process.exit(1)
}

const platforms = {}
if (nsisSig) {
  platforms['windows-x86_64'] = { signature: nsisSig, url: `${baseUrl}/${nsisName}` }
  platforms['windows-x86_64-nsis'] = { signature: nsisSig, url: `${baseUrl}/${nsisName}` }
}
if (msiSig) {
  platforms['windows-x86_64-msi'] = { signature: msiSig, url: `${baseUrl}/${msiName}` }
  if (!platforms['windows-x86_64']) {
    platforms['windows-x86_64'] = { signature: msiSig, url: `${baseUrl}/${msiName}` }
  }
}

// Extract the matching release section from CHANGELOG.md
let notes = `Nassila ${tag}`
const changelogPath = path.join(root, 'CHANGELOG.md')
if (fs.existsSync(changelogPath)) {
  const raw = fs.readFileSync(changelogPath, 'utf8')
  const re = new RegExp(`## \\[${version.replace(/\./g, '\\.')}\\][^\\n]*\\n([\\s\\S]*?)(?=\\n## \\[|$)`)
  const m = raw.match(re)
  if (m) notes = m[1].trim()
}

const manifest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms
}

const outIdx = process.argv.indexOf('--out')
const outPath =
  outIdx >= 0 && process.argv[outIdx + 1]
    ? path.resolve(process.argv[outIdx + 1])
    : path.join(root, 'src-tauri', 'target', 'release', 'bundle', 'latest.json')

fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
console.log(`Wrote signed updater manifest (${Object.keys(platforms).join(', ')}) -> ${outPath}`)
