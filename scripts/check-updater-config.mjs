import { readFileSync } from 'node:fs'
import { assertOfflineUpdater } from './updater-signature.mjs'

try {
  const conf = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'))
  const keyid = assertOfflineUpdater(conf)
  console.log(`✔ 自动更新已停用；安装模式 quiet；本地签名公钥 ${keyid}`)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
