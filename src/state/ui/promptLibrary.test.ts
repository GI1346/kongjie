import { describe, expect, it } from 'vitest'
import { FIXED_PROMPTS, appendPrompt } from '../../domain/canvas/layout/promptTemplates'
import { changeLibrary, readLibrary } from './promptLibrary'

function store(raw: string | null = null) {
  return {
    getItem: () => raw,
    setItem: (_: string, next: string) => { raw = next },
  }
}
const sample = { name: '自定义', text: '商品图\n\n白色背景' }

describe('生成节点提示词库', () => {
  it('保留五条固定原文和长文中的负面提示词', () => {
    expect(FIXED_PROMPTS.map(p => p.name)).toEqual(['精修', '主图/详情', '人物横版四视图', '进阶竖版四视图', '保持参考图构图四视图'])
    expect(FIXED_PROMPTS[1].text).toContain('图0是咱们的产品（微型电动葫芦）')
    expect(FIXED_PROMPTS[3].text).toContain('负面提示词\n每格非纯白底')
    expect(FIXED_PROMPTS[4].text).toContain('负向提示词：\n五官崩坏')
  })
  it('保留原文和素材引用，重复点击不叠加', () => {
    for (const {text} of FIXED_PROMPTS) {
      expect(appendPrompt('', text)).toBe(text)
      const result = appendPrompt('@图1\n', text)
      expect(result).toBe('@图1\n' + text)
      expect(appendPrompt(result, text)).toBe(result)
    }
  })
  it('跨次打开保留编辑，删除不改变已插入的正文', () => {
    const storage = store()
    const [saved] = changeLibrary(null, sample, storage)
    const text = appendPrompt('前文',saved.text)
    const renamed = { name: '新名称', text: '新内容' }
    changeLibrary(saved,renamed,storage)
    expect(readLibrary(storage)).toEqual([renamed])
    expect(() => changeLibrary(saved,null,storage)).toThrow('变更')
    expect(changeLibrary(renamed,null,storage)).toEqual([])
    expect(text).toBe('前文\n商品图\n\n白色背景')
  })
  it('拒绝同名、空白和损坏存储，保留原始数据', () => {
    const storage = store()
    changeLibrary(null,sample,storage)
    for (const name of ['精修',' 自定义 ',' ']) expect(() => changeLibrary(null,{...sample,name},storage)).toThrow()
    expect(() => changeLibrary(sample,{...sample,text:' '},storage)).toThrow()
    expect(readLibrary(storage)).toEqual([sample])
    const broken = store('[null]')
    expect(() => changeLibrary(null, sample, broken)).toThrow()
    expect(broken.getItem()).toBe('[null]')
  })
})
