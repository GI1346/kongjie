// @ts-expect-error -- tests read CSS source without adding Node types
import fs from 'node:fs'
import { describe, expect, it } from 'vitest'

const PART_NAMES = [
  'SettingsChannelList',
  'SettingsChannelListDetails',
  'SettingsRoutePolicy',
  'SettingsChannelForm',
  'SettingsChannelWorkspace',
  'SettingsModels',
  'SettingsAppearanceSystem',
] as const
const rawModules = import.meta.glob('./*.module.css', {
  eager: true,
  query: '?inline',
}) as Record<string, unknown>
const sourceOf = (path: string): string => {
  const value = rawModules[path]
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    for (const nested of Object.values(value)) {
      if (typeof nested === 'string') return nested
    }
  }
  return ''
}
const PART_SOURCES = Object.fromEntries(
  PART_NAMES.map((name) => [`./${name}.module.css`, sourceOf(`./${name}.module.css`)]),
)
const STYLE_FACADE = (
  import.meta.glob('./settingsPage/settingsPageStyles.ts', {
    eager: true,
    query: '?raw',
    import: 'default',
  }) as Record<string, string>
)['./settingsPage/settingsPageStyles.ts']

const countLines = (source: string) =>
  source.endsWith('\n') ? source.split('\n').length - 1 : source.split('\n').length

describe('SettingsPage CSS 模块结构护栏', () => {
  it('渠道行主类保留 facade 组合，不被后展开的 Details 模块覆盖', () => {
    const FACADE = (sourceOf('./SettingsPage.module.css') as string)
    expect(STYLE_FACADE).toMatch(
      /\.\.\.settingsChannelListDetailsStyles,\s*[\s\S]*?item:\s*baseStyles\.item/,
    )
    expect(FACADE).toBeTypeOf('string')
  })

  it('主模块只保留类名组合门面', () => {
    for (const source of Object.values(PART_SOURCES)) {
      expect(source).not.toContain('System.Object[]')
    }
  })

  it('组件样式保留七份且每份不超过预算', () => {
    expect(Object.keys(PART_SOURCES)).toHaveLength(7)
    for (const [path, source] of Object.entries(PART_SOURCES)) {
      expect(source, path).toBeTypeOf('string')
      if (source) {
        expect(countLines(source), path).toBeLessThanOrEqual(600)
        expect(source.match(/\{/g)?.length ?? 0).toBe(source.match(/\}/g)?.length ?? 0)
        expect(source).not.toContain('System.Object[]')
      }
    }
  })

  it('样式门面继续合并全部组件样式模块', () => {
    for (const name of PART_NAMES) {
      expect(STYLE_FACADE, name).toContain(`../${name}.module.css`)
      expect(STYLE_FACADE, name).toContain(`${name[0].toLowerCase()}${name.slice(1)}Styles`)
    }
  })

  it('uses global color and control-radius tokens', () => {
    for (const name of [...PART_NAMES, '../../app/GlobalSettingsOverlay']) {
      const path = './' + name + '.module.css'
      const source = fs.readFileSync(new URL(path, import.meta.url), 'utf8') as string
      const declarations = source.replace(/\/\*[\s\S]*?\*\//g, '')
      expect(declarations, path).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i)
      expect(declarations, path).not.toMatch(/border-radius:\s*\d+px\b/)
    }
  })

  it('keeps model picker scroll containers in block flow without clipping vendor groups', () => {
    const modelsCss = fs.readFileSync(new URL('./SettingsModels.module.css', import.meta.url), 'utf8') as string
    expect(modelsCss).toMatch(/\.boardGrid\s*\{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/)
    expect(modelsCss).toMatch(/@media \(max-width: 760px\)\s*\{\s*\.boardGrid\s*\{[^}]*repeat\(2, minmax\(0, 1fr\)\)/)
    expect(modelsCss).toMatch(/@media \(max-width: 520px\)\s*\{\s*\.boardGrid\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\)/)
    expect(modelsCss).toMatch(/\.boardScroll\s*\{[^}]*overflow-y: auto;[^}]*min-height: 410px;[^}]*max-height: 500px;/)
    expect(modelsCss).toMatch(/\.boardModel\s*\{[^}]*cursor: pointer;/)
    expect(modelsCss).toMatch(/\.boardModel \.chipX\s*\{[^}]*width: 0;/)
    expect(modelsCss).toContain('.boardModel:is(:hover, :focus-within) .chipX')
    expect(modelsCss).toMatch(/\.modelsScroll\s*\{[^}]*overflow-y:\s*auto;[^}]*display:\s*block;/)
    expect(modelsCss).toMatch(/\.vendorRail\s*\{[^}]*overflow-y:\s*auto;[^}]*display:\s*block;/)
    const vendorGroupRule = modelsCss.match(/\.vendorGroup\s*\{[^}]*\}/)?.[0] ?? ''
    expect(vendorGroupRule).not.toMatch(/overflow:\s*hidden/)
    expect(modelsCss).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i)
    expect(modelsCss).not.toMatch(/border-radius:\s*\d+px\b/)
  })
})
