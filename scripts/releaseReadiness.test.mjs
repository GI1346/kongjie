import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assertKongjieUpdater } from './updater-signature.mjs'

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')
const config = () => JSON.parse(read('src-tauri/tauri.conf.json'))

describe('kongjie online dual-track release configuration', () => {
  it('enables online updater strictly on GI1346/kongjie public releases', () => {
    expect(assertKongjieUpdater(config())).toMatch(/^[a-f0-9]{16}$/)
    const release = JSON.parse(read('.codex/project-release.json'))
    expect(release.github.visibility).toBe('public')
    expect(release.github.repository).toBe('GI1346/kongjie')
    expect(release.post_publish).toBeUndefined()
  })

  it('rejects empty endpoints, the upstream endpoint, and untrusted domains', () => {
    const conf = config()
    conf.plugins.updater.endpoints = []
    expect(() => assertKongjieUpdater(conf)).toThrow('不能为空')
    conf.plugins.updater.endpoints = ['https://github.com/heyu1084916812/qinghua-canvas/releases/latest/download/latest.json']
    expect(() => assertKongjieUpdater(conf)).toThrow('上游更新地址')
    conf.plugins.updater.endpoints = ['https://example.test/latest.json']
    expect(() => assertKongjieUpdater(conf)).toThrow('GI1346/kongjie')
  })

  it('rejects the upstream app identity and keyid, regardless of the comment', () => {
    const conf = config()
    conf.identifier = 'com.qinghua.canvas'
    expect(() => assertKongjieUpdater(conf)).toThrow('identifier')
    conf.identifier = config().identifier
    const [comment, encoded] = Buffer.from(conf.plugins.updater.pubkey.trim(), 'base64').toString().split(/\r?\n/)
    const key = Buffer.from(encoded, 'base64')
    Buffer.from('bf821b25e198ec7c', 'hex').reverse().copy(key, 2)
    conf.plugins.updater.pubkey = Buffer.from(`${comment}\n${key.toString('base64')}\n`).toString('base64')
    expect(() => assertKongjieUpdater(conf)).toThrow('上游的签名公钥')
    conf.plugins.updater.pubkey = '%%%'
    expect(() => assertKongjieUpdater(conf)).toThrow('Base64')
  })
})
