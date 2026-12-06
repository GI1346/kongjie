import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

const UPSTREAM_KEYID = 'bf821b25e198ec7c'
const UNSAFE_UPSTREAM = /heyu1084916812\/qinghua-canvas/i

/** Respect a supplied key; otherwise find the existing key outside this checkout. */
export function findSigningKey(repoRoot, explicit = process.env.TAURI_SIGNING_PRIVATE_KEY, profile = homedir()) {
  if (explicit?.trim()) return explicit
  const keyName = 'kongjie-updater.key'
  const candidates = [
    path.join(path.dirname(repoRoot), '.tauri', keyName),
    path.join(profile, '.tauri', keyName),
  ]
  const key = candidates.find((file) => statSync(file, { throwIfNoEntry: false })?.isFile())
  if (!key) throw new Error('未找到空界签名私钥。请检查仓库父目录或用户主目录的 .tauri/kongjie-updater.key，或设置 TAURI_SIGNING_PRIVATE_KEY。')
  return key
}

function decodeBase64(text) {
  const value = Buffer.from(text, 'base64')
  if (!text || value.toString('base64') !== text) throw new Error('Minisign Base64 格式无效')
  return value
}

function minisignLines(text) {
  const lines = decodeBase64(String(text ?? '').trim()).toString('utf8').trimEnd().split(/\r?\n/)
  if (!lines[0]?.startsWith('untrusted comment: ')) throw new Error('Minisign 格式无效')
  return lines
}

function readPublicKey(text) {
  const lines = minisignLines(text)
  const pub = decodeBase64(lines[1] ?? '')
  if (lines.length !== 2 || pub.length !== 42 || pub.subarray(0, 2).toString() !== 'Ed') {
    throw new Error('需要 Tauri Minisign 格式的 42 字节 Ed25519 公钥')
  }
  return pub
}

const keyId = (bytes) => Buffer.from(bytes.subarray(2, 10)).reverse().toString('hex')

const ALLOWED_ENDPOINT = /^https:\/\/github\.com\/GI1346\/kongjie\/releases\/(?:latest\/download|download\/[^/]+)\/latest\.json$/

export function assertKongjieUpdater(conf) {
  if (!/^com\.[a-z0-9][a-z0-9-]*\.kongjie$/.test(conf?.identifier ?? '')) {
    throw new Error('空界必须使用自己的 Tauri identifier，不能使用 com.qinghua.canvas')
  }
  const updater = conf.plugins?.updater
  if (UNSAFE_UPSTREAM.test(JSON.stringify(updater ?? {}))) throw new Error('禁止沿用上游更新地址')
  if (!Array.isArray(updater?.endpoints) || updater.endpoints.length === 0) {
    throw new Error('在线更新的 updater.endpoints 不能为空')
  }
  for (const endpoint of updater.endpoints) {
    if (typeof endpoint !== 'string' || !ALLOWED_ENDPOINT.test(endpoint)) {
      throw new Error(`updater.endpoints 只允许指向 GI1346/kongjie Releases 的 latest.json：${endpoint}`)
    }
  }
  if (updater.windows?.installMode !== 'quiet') throw new Error('更新安装模式必须为 quiet')
  if (conf.bundle?.createUpdaterArtifacts !== true) throw new Error('必须生成安装包签名')
  const id = keyId(readPublicKey(updater.pubkey))
  if (id === UPSTREAM_KEYID) throw new Error('禁止沿用上游的签名公钥')
  return id
}

/** 兼容旧引用别名 */
export const assertOfflineUpdater = assertKongjieUpdater

export function verifyUpdaterFile(pubkey, file, signature, version) {
  const pub = readPublicKey(pubkey)
  const lines = minisignLines(readFileSync(signature, 'utf8'))
  const sig = decodeBase64(lines[1] ?? '')
  const id = keyId(pub)
  if (lines.length !== 4 || !lines[2]?.startsWith('trusted comment: ') ||
    sig.length !== 74 || sig.subarray(0, 2).toString() !== 'ED' || keyId(sig) !== id) {
    throw new Error('安装包签名的算法或 keyid 与配置不符')
  }
  const comment = lines[2].slice('trusted comment: '.length)
  const payload = sig.subarray(10)
  const key = createPublicKey({
    key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), pub.subarray(10)]),
    format: 'der',
    type: 'spki',
  })
  const digest = createHash('blake2b512').update(readFileSync(file)).digest()
  if (!verify(null, digest, key, payload) ||
    !verify(null, Buffer.concat([payload, Buffer.from(comment)]), key, decodeBase64(lines[3]))) {
    throw new Error('安装包或签名的可信注释验签失败')
  }
  if (version && !comment.split('\t').includes(`version:${version}`)) {
    throw new Error(`Tauri 签名未绑定空界版本 ${version}`)
  }
  return id
}
