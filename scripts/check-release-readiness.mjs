#!/usr/bin/env node
/** 只读检查本地安装包；不 push、不打 tag、不创建 Release。 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { assertOfflineUpdater, verifyUpdaterFile } from './updater-signature.mjs'

const root = path.resolve(import.meta.dirname, '..')
const readJson = (file) => JSON.parse(readFileSync(path.join(root, file), 'utf8'))
const { version } = readJson('package.json')
const conf = readJson('src-tauri/tauri.conf.json')
const asset = `kongjie_${version}_x64-setup.exe`
const relative = `release/${version}/${asset}`
const installer = path.join(root, relative)

function getAuthenticode() {
  if (process.platform !== 'win32') return 'not-checked'
  // Let Windows PowerShell load its own modules even when invoked from PowerShell 7.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'psmodulepath'))
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command',
    `(Get-AuthenticodeSignature -LiteralPath '${relative.replaceAll("'", "''")}').Status.ToString()`],
  { cwd: root, env, encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() : 'check-failed'
}

try {
  assertOfflineUpdater(conf)
  if (conf.version !== version) throw new Error('包版本与 Tauri 配置不一致')
  const keyid = verifyUpdaterFile(conf.plugins.updater.pubkey, installer, `${installer}.sig`, version)
  console.log(JSON.stringify({
    ok: true,
    version,
    installer: relative,
    bytes: statSync(installer).size,
    sha256: createHash('sha256').update(readFileSync(installer)).digest('hex'),
    keyid,
    authenticode: getAuthenticode(),
  }, null, 2))
} catch (error) {
  console.error(JSON.stringify({ ok: false, version, installer: relative, error: error.message }, null, 2))
  process.exitCode = 1
}
