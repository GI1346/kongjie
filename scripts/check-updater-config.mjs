import { readFileSync } from 'node:fs'
import { assertKongjieUpdater } from './updater-signature.mjs'

try {
  const conf = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'))
  const keyid = assertKongjieUpdater(conf)
  console.log(`✔ 双轨在线更新已启用；更新源 GI1346/kongjie；安装模式 quiet；本地签名公钥 ${keyid}`)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
