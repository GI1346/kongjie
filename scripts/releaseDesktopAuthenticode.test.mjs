import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { findSigningKey } from './updater-signature.mjs'

const source = readFileSync(
  fileURLToPath(new URL('../scripts/release-desktop.mjs', import.meta.url)),
  'utf8',
)

describe('Windows Authenticode release support', () => {
  it('keeps updater signature and Authenticode as separate concepts', () => {
    expect(source).toContain('Ed25519 `.sig` 不是 Windows Authenticode')
    expect(source).toContain('QH_SIGNTOOL')
    expect(source).toContain('QH_SIGNTOOL_SUBJECT')
    expect(source).toContain('QH_SIGNTOOL_THUMBPRINT')
    expect(source).toContain('signAuthenticode(path.join(outDir, asset))')
  })

  it('does not fail unsigned local builds when no certificate is configured', () => {
    expect(source).toContain('Windows Authenticode 保持未签名')
    expect(source).toContain('return false')
  })
})


describe('local updater signing key discovery', () => {
  it('prefers the explicit key, then the checkout sibling, then the profile', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'kongjie-signing-'))
    const repo = path.join(dir, 'checkout')
    const profile = path.join(dir, 'profile')
    const siblingPath = path.join(dir, '.tauri', 'kongjie-updater.key')
    const profilePath = path.join(profile, '.tauri', 'kongjie-updater.key')
    try {
      mkdirSync(path.dirname(siblingPath))
      mkdirSync(path.dirname(profilePath), { recursive: true })
      writeFileSync(siblingPath, 'mock sibling')
      writeFileSync(profilePath, 'mock profile')
      expect(findSigningKey(repo, 'explicit-key-value', profile)).toBe('explicit-key-value')
      expect(findSigningKey(repo, '', profile)).toBe(siblingPath)
      unlinkSync(siblingPath)
      expect(findSigningKey(repo, '  ', profile)).toBe(profilePath)
      unlinkSync(profilePath)
      expect(() => findSigningKey(repo, '', profile)).toThrow('未找到空界签名私钥')
    } finally {
      for (const key of [siblingPath, profilePath]) {
        if (existsSync(key)) unlinkSync(key)
      }
      for (const folder of [path.dirname(siblingPath), path.dirname(profilePath), profile, dir]) {
        if (existsSync(folder)) rmdirSync(folder)
      }
    }
  })
})
