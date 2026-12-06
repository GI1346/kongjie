#!/usr/bin/env node
/**
 * 打包前端轻量热更新包（`dist/` → `.tar.gz` + Minisign Ed25519 `.sig` + `hot-manifest.json`）。
 * 仅重编前端（~2 秒），无需重新编译 Rust 壳或下发完整安装包；使用与整包更新相同的空界私钥验签。
 */
import { execSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { gzipSync } from 'node:zlib'
import { assertKongjieUpdater, findSigningKey, verifyUpdaterFile } from './updater-signature.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const has = (name) => args.includes(name)
const argValue = (name) => {
  const idx = args.indexOf(name)
  return idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('--') ? args[idx + 1].trim() : null
}

function readVersions() {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const conf = JSON.parse(readFileSync(path.join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8'))
  const cargo = readFileSync(path.join(ROOT, 'src-tauri/Cargo.toml'), 'utf8')
  const cargoVersion = /^\s*version\s*=\s*"([^"]+)"/m.exec(cargo.split('[dependencies]')[0])?.[1] ?? null
  if (!pkg.version || pkg.version !== conf.version || pkg.version !== cargoVersion) {
    throw new Error(`三处版本号不一致：package.json=${pkg.version} / tauri.conf.json=${conf.version} / Cargo.toml=${cargoVersion}`)
  }
  return { shellVersion: pkg.version, conf }
}

/** 构造标准 POSIX ustar 512 字节文件头（纯 Node，零外部 tar 工具依赖，路径恒为 `/`） */
function createTarHeader(relPath, size, mtimeSec) {
  const header = Buffer.alloc(512, 0)
  const pathBytes = Buffer.from(relPath, 'utf8')
  if (pathBytes.length <= 100) {
    pathBytes.copy(header, 0)
  } else {
    const slash = relPath.lastIndexOf('/', 155)
    if (slash < 0) throw new Error(`热更文件路径过长无法写入 ustar：${relPath}`)
    const prefix = Buffer.from(relPath.slice(0, slash), 'utf8')
    const name = Buffer.from(relPath.slice(slash + 1), 'utf8')
    if (prefix.length > 155 || name.length > 100) {
      throw new Error(`热更文件路径超出 ustar 上限：${relPath}`)
    }
    name.copy(header, 0)
    prefix.copy(header, 345)
  }
  Buffer.from('0000644\0', 'ascii').copy(header, 100)
  Buffer.from('0000000\0', 'ascii').copy(header, 108)
  Buffer.from('0000000\0', 'ascii').copy(header, 116)
  Buffer.from(`${size.toString(8).padStart(11, '0')}\0`, 'ascii').copy(header, 124)
  Buffer.from(`${mtimeSec.toString(8).padStart(11, '0')}\0`, 'ascii').copy(header, 136)
  header.fill(0x20, 148, 156)
  header[156] = 0x30 // '0' regular file
  Buffer.from('ustar\0', 'ascii').copy(header, 257)
  Buffer.from('00', 'ascii').copy(header, 263)

  let checksum = 0
  for (let i = 0; i < 512; i += 1) checksum += header[i]
  Buffer.from(`${checksum.toString(8).padStart(6, '0')}\0 `, 'ascii').copy(header, 148)
  return header
}

function collectFiles(dir, prefix = '') {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = path.join(dir, entry.name)
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      out.push(...collectFiles(abs, rel))
    } else if (entry.isFile()) {
      out.push({ abs, rel })
    }
  }
  return out
}

function buildDistTarGz(distDir) {
  const files = collectFiles(distDir)
  if (!files.some((f) => f.rel === 'index.html')) {
    throw new Error(`dist 目录缺少 index.html：${distDir}`)
  }
  const chunks = []
  const nowSec = Math.floor(Date.now() / 1000)
  for (const file of files) {
    const data = readFileSync(file.abs)
    chunks.push(createTarHeader(file.rel, data.length, nowSec))
    chunks.push(data)
    const rem = data.length % 512
    if (rem !== 0) chunks.push(Buffer.alloc(512 - rem, 0))
  }
  chunks.push(Buffer.alloc(1024, 0))
  return gzipSync(Buffer.concat(chunks), { level: 9 })
}

const { shellVersion, conf } = readVersions()
assertKongjieUpdater(conf)

const hotVersion = argValue('--hot-version') ?? `${shellVersion}+hot.1`
if (!/^\d+\.\d+\.\d+\+hot\.\d+$/.test(hotVersion)) {
  throw new Error(`热更版本号必须形如 <壳版本>+hot.<序号>（例如 ${shellVersion}+hot.1），实际收到：${hotVersion}`)
}
const notes = argValue('--notes') ?? `空界前端热更新 ${hotVersion}`
const tag = argValue('--tag')
const safeFileVersion = hotVersion.replace(/\+/g, '-')
const assetFileName = `kongjie-frontend-${safeFileVersion}.tar.gz`

if (!has('--skip-build')) {
  console.log('[release:hot] 构建前端 dist/…')
  execSync('npm run build', { cwd: ROOT, stdio: 'inherit' })
} else {
  console.log('[release:hot] --skip-build：复用现有 dist/')
}

const distDir = path.join(ROOT, 'dist')
if (!existsSync(distDir)) throw new Error('找不到 dist/，请先执行 npm run build')

const RISKY_PAGE = /cleanup|reset|wipe|清库|清空|清理/i
for (const file of readdirSync(distDir)) {
  if (RISKY_PAGE.test(file)) throw new Error(`dist/ 存在不该随热更发布的页面：${file}`)
}

const outDir = path.join(ROOT, 'release', 'hot')
mkdirSync(outDir, { recursive: true })
const archivePath = path.join(outDir, assetFileName)
const archiveBytes = buildDistTarGz(distDir)
writeFileSync(archivePath, archiveBytes)

const key = findSigningKey(ROOT)
const env = { ...process.env }
delete env.TAURI_SIGNING_PRIVATE_KEY
delete env.TAURI_SIGNING_PRIVATE_KEY_PATH
env[existsSync(key) ? 'TAURI_SIGNING_PRIVATE_KEY_PATH' : 'TAURI_SIGNING_PRIVATE_KEY'] = key

const cli = path.join(ROOT, 'node_modules/@tauri-apps/cli/tauri.js')
const signResult = spawnSync(process.execPath, [cli, 'signer', 'sign', archivePath], {
  cwd: ROOT,
  env,
  stdio: 'inherit',
})
if (signResult.status !== 0) throw new Error('前端热更包 Minisign 签名失败')

const sigPath = `${archivePath}.sig`
const keyid = verifyUpdaterFile(conf.plugins.updater.pubkey, archivePath, sigPath)
const sha256 = createHash('sha256').update(archiveBytes).digest('hex')
const signature = readFileSync(sigPath, 'utf8').trim()
const size = statSync(archivePath).size

const downloadUrl = tag
  ? `https://github.com/GI1346/kongjie/releases/download/${tag}/${assetFileName}`
  : `https://github.com/GI1346/kongjie/releases/latest/download/${assetFileName}`

const manifest = {
  schemaVersion: 1,
  bundleVersion: hotVersion,
  shellVersion,
  minShellVersion: shellVersion,
  pubDate: new Date().toISOString(),
  notes,
  url: downloadUrl,
  sha256,
  signature,
  size,
}

const manifestPath = path.join(outDir, 'hot-manifest.json')
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')

console.log(
  `[release:hot] 已生成前端热更包：release/hot/${assetFileName}（${(size / 1024 / 1024).toFixed(2)} MB，验签通过：${keyid}）`,
)
console.log(`[release:hot] 清单文件：release/hot/hot-manifest.json`)
console.log(`[release:hot] 上传这两个文件（${assetFileName} + hot-manifest.json）到最新 GitHub Release 即可触达全部在线客户端热更。`)
