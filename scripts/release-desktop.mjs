#!/usr/bin/env node
/** 在本机打包和验签。产物供本人验收后手动上传，脚本不访问 GitHub。 */
import { execSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { assertKongjieUpdater, findSigningKey, verifyUpdaterFile } from './updater-signature.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const has = (name) => args.includes(name)
const assetName = (version) => `kongjie_${version}_x64-setup.exe`

function readVersions() {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const conf = JSON.parse(readFileSync(path.join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8'))
  const cargo = readFileSync(path.join(ROOT, 'src-tauri/Cargo.toml'), 'utf8')
  const cargoVersion = /^\s*version\s*=\s*"([^"]+)"/m.exec(cargo.split('[dependencies]')[0])?.[1] ?? null
  return { pkg: pkg.version, conf: conf.version, cargo: cargoVersion, conf_json: conf }
}

function assertVersionsAligned({ pkg, conf, cargo }) {
  const all = [pkg, conf, cargo]
  if (all.some((v) => !v)) {
    throw new Error(`版本号读不全：package.json=${pkg} tauri.conf.json=${conf} Cargo.toml=${cargo}`)
  }
  if (new Set(all).size !== 1) {
    throw new Error(
      `三处版本号不一致：package.json=${pkg} / tauri.conf.json=${conf} / Cargo.toml=${cargo}\n` +
        '先统一（发版时一起升），否则安装包版本、界面显示、更新比较会各说各话。',
    )
  }
  return pkg
}

function runBuild(key) {
  if (typeof key === 'string' && path.isAbsolute(key) && !existsSync(key)) {
    throw new Error('找不到签名私钥；请检查本机密钥文件或 TAURI_SIGNING_PRIVATE_KEY。')
  }
  console.log('[release] 构建中（前端 + Rust + NSIS 安装包 + 签名）…')
  execSync('npm run tauri build -- --bundles nsis', {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: key },
  })
}

/**
 * Tauri updater 的 Ed25519 `.sig` 不是 Windows Authenticode。两者互不替代：
 * 前者保证更新包由本项目私钥签名，后者决定 Windows 是否显示「未知发布者」。
 * 只有发布机显式给出 signtool 和证书条件时才签；未提供就保持未签名并如实记录。
 */
function signAuthenticode(setupPath) {
  if (process.platform !== 'win32') return false
  const tool = process.env.QH_SIGNTOOL?.trim()
  const subject = process.env.QH_SIGNTOOL_SUBJECT?.trim()
  const thumbprint = process.env.QH_SIGNTOOL_THUMBPRINT?.trim()
  if (!tool || (!subject && !thumbprint)) {
    console.log('[release] 未配置 QH_SIGNTOOL 证书条件：Windows Authenticode 保持未签名')
    return false
  }
  const args = [
    'sign',
    '/fd',
    'SHA256',
    '/td',
    'SHA256',
    '/tr',
    process.env.QH_SIGNTOOL_TIMESTAMP?.trim() || 'http://timestamp.digicert.com',
    ...(thumbprint ? ['/sha1', thumbprint] : ['/n', subject]),
    setupPath,
  ]
  const result = spawnSync(tool, args, { cwd: ROOT, stdio: 'inherit' })
  if (result.status !== 0) {
    throw new Error(`Windows Authenticode 签名失败（退出码 ${result.status}）`)
  }
  console.log('[release] Windows Authenticode 签名完成')
  return true
}

const versions = readVersions()
const version = assertVersionsAligned(versions)
const updater = versions.conf_json.plugins.updater
assertKongjieUpdater(versions.conf_json)
console.log(`[release] 空界 ${version}：双轨在线更新（整包 + 前端热更）`)
if (!has('--skip-build')) runBuild(findSigningKey(ROOT))
else console.log('[release] --skip-build：复用已有构建产物')

/**
 * 发布门禁：`dist/` 里不该有"清数据 / 重置"这类**危险的一次性页面**。
 *
 * 背景：`public/` 会被原样拷进 `dist` ⇒ 一个临时做来清库的 `__cleanup_195.html`
 * （点一下删 nodes / edges / assets / …）会**跟着安装包发出去**。它没有界面入口，
 * 但没必要让用户机器上多一个"清库按钮"。
 * 这里**不替谁删文件**（开发期可能还要用）——只在发布时拦住，并说清怎么处理。
 */
const RISKY_PAGE = /cleanup|reset|wipe|清库|清空|清理/i
const riskyPages = []
for (const dir of ['public', 'dist']) {
  const abs = path.join(ROOT, dir)
  if (!existsSync(abs)) continue
  for (const f of readdirSync(abs)) if (RISKY_PAGE.test(f)) riskyPages.push(`${dir}/${f}`)
}
if (riskyPages.length > 0) {
  throw new Error(
    `这些页面不该随包发布：${riskyPages.join(' / ')}\n` +
      '理由：`public/` 会被原样拷进 dist，再被打进安装包；“清库 / 重置”这类一次性工具会让用户机器上' +
      '多一个按钮一点就删数据的入口（它不在界面上暴露，但没必要带着发货）。\n' +
      '处理办法：把它移出 public/（挪到 scripts/ 或项目根都行），确认无用就直接删掉；然后重新构建再发版。',
  )
}

const nsisDir = path.join(ROOT, 'src-tauri/target/release/bundle/nsis')
if (!existsSync(nsisDir)) throw new Error(`没有构建产物：${nsisDir}`)
/**
 * ⚠️ 必须**按版本号**挑产物，不能"第一个 `*-setup.exe` 就是它"。
 *
 * makensis 不会清理上一次的输出 ⇒ `bundle/nsis/` 里会同时躺着 0.1.0 和 0.1.1 两个安装包。
 * 按第一个匹配拿，就会把**旧版本**的包装进新版本的 `latest.json`：
 * 客户端拉到"0.1.1 有新版本"、下下来却是 0.1.0 ⇒ 用户"升级"回了旧版，而且因为签名是真的，**验签也会通过**。
 * （这不是推演：本地演练第二次发版时就拿到了 0.1.0 的包与签名，是签名里的 `file:`/`version:` 把它暴露出来的。）
 */
const candidates = readdirSync(nsisDir).filter((f) => f.endsWith('-setup.exe'))
const setupName = candidates.find((f) => f.includes(`_${version}_`))
if (!setupName) {
  throw new Error(
    `bundle/nsis 里没有 ${version} 的安装包（现有：${candidates.join(' / ') || '（空）'}）。\n` +
      '先确认这次构建真的成功了、且三处版本号一致 —— **别拿上一次的旧产物当新版本发**。',
  )
}
const setupPath = path.join(nsisDir, setupName)
const sigPath = `${setupPath}.sig`
verifyUpdaterFile(updater.pubkey, setupPath, sigPath, version)

const outDir = path.join(ROOT, 'release', version)
mkdirSync(outDir, { recursive: true })
const asset = assetName(version)
const output = path.join(outDir, asset)
copyFileSync(setupPath, output)
if (signAuthenticode(path.join(outDir, asset))) {
  // Authenticode 修改了文件字节，必须对最终安装包重新生成独立签名。
  const key = findSigningKey(ROOT)
  const env = { ...process.env }
  delete env.TAURI_SIGNING_PRIVATE_KEY
  delete env.TAURI_SIGNING_PRIVATE_KEY_PATH
  env[existsSync(key) ? 'TAURI_SIGNING_PRIVATE_KEY_PATH' : 'TAURI_SIGNING_PRIVATE_KEY'] = key
  const cli = path.join(ROOT, 'node_modules/@tauri-apps/cli/tauri.js')
  const result = spawnSync(process.execPath, [cli, 'signer', 'sign', '--app-version', version, output], { cwd: ROOT, env, stdio: 'inherit' })
  if (result.status !== 0) throw new Error('最终安装包的 Tauri 签名失败')
} else {
  copyFileSync(sigPath, `${output}.sig`)
}
const keyid = verifyUpdaterFile(updater.pubkey, output, `${output}.sig`, version)
const notesFlag = args.indexOf('--notes')
const notes = notesFlag >= 0 && args[notesFlag + 1] ? args[notesFlag + 1] : `空界 v${version}`
const latestManifest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    'windows-x86_64': {
      signature: readFileSync(`${output}.sig`, 'utf8').trim(),
      url: `https://github.com/GI1346/kongjie/releases/download/v${version}/${asset}`,
    },
  },
}
writeFileSync(path.join(outDir, 'latest.json'), `${JSON.stringify(latestManifest, null, 2)}\n`, 'utf8')
console.log(`[release] 本地出品：release/${version}/${asset}、.sig 及 latest.json（验签通过：${keyid}）`)

/**
 * 交付门禁（对账 #438）：**产物生成出来 ≠ 装上去能打开**。
 *
 * 这一道把"要交给用户的那个二进制"真的启动一次：拷进临时布局跑起来，用 CDP 断言
 * 内嵌前端 / 平台判定 / 首屏 / 版本号 / mediapipe wasm / 同级 `data\` 与迁移 / 无运行时报错。
 * 它只看**磁盘与页面里的真值**，跑完自动清掉临时 profile（详见 `check-release-shell.mjs` 头部注释）。
 *
 * 为什么放在发版脚本里而不是留给人工：这是唯一一个"必须真启动"的判据 ——
 * 漏了它，安装包看着一切正常（有大小、有签名、清单也对），用户双击却可能什么都不弹。
 */
if (!has('--no-shell-check')) {
  console.log('\n[release] 交付门禁：release 产物真机启动自检')
  const gate = spawnSync(process.execPath, [path.join(ROOT, 'scripts/check-release-shell.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env,
  })
  if (gate.error) throw new Error(`启动自检没跑起来：${gate.error.message}`)
  if (gate.status !== 0) {
    throw new Error(
      `release 产物启动自检没过（退出码 ${gate.status}）⇒ 这一版**不算打好了，别上传**。\n` +
        '  单独复跑看细节：node scripts/check-release-shell.mjs\n' +
        '  真要跳过这一道（不推荐）：node scripts/release-desktop.mjs --no-shell-check',
    )
  }
} else {
  console.log('\n[release] ⚠️ 已跳过启动自检（--no-shell-check）：这一版没被真启动验证过。')
}

console.log(`验收后可将 release/${version}/${asset}、.sig 及 latest.json 上传至 GI1346/kongjie 的 v${version} Release。`)
