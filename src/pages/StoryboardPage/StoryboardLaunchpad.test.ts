import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { PlatformProvider } from '../../app/providers/PlatformProvider'
import {
  buildStoryboardLaunchDoc,
  clearWindowStoryboardHandoffState,
  consumeStoryboardLaunchHandoff,
  estimateStoryboardLaunchStats,
  formatScriptFileSize,
  stripScriptExtension,
} from './storyboardLaunchHandoff'
import { StoryboardLaunchpad } from './StoryboardLaunchpad'

const SAMPLE_MULTI_CHAPTER = `第一章 雨夜拾剑
暴雨倾盆的青石巷尾，衣衫褴褛的少年阿尘在破庙檐下躲雨，意外拾起一柄铭刻暗金古纹的断剑。

第二章 剑灵初醒
官兵火把逼近，断剑凌空划出一道青色剑气，阿尘第一次见识到尘封千年的灵脉世界。

第三章 青石巷死战
黑衣执事踏雨而来，断剑展开灵纹结界，少年握紧剑柄迎向命运的第一战。`

describe('storyboardLaunchHandoff', () => {
  it('strips script extensions and formats file sizes cleanly', () => {
    expect(stripScriptExtension('雨夜拾剑.txt')).toBe('雨夜拾剑')
    expect(stripScriptExtension('剧本大纲.MD')).toBe('剧本大纲')
    expect(stripScriptExtension('分集设定.markdown')).toBe('分集设定')
    expect(stripScriptExtension('无后缀片名')).toBe('无后缀片名')
    expect(formatScriptFileSize(0)).toBe('0 B')
    expect(formatScriptFileSize(512)).toBe('512 B')
    expect(formatScriptFileSize(2048)).toBe('2.0 KB')
    expect(formatScriptFileSize(2 * 1024 * 1024)).toBe('2.0 MB')
  })

  it('estimates episode count via real splitSource in split mode and single in single mode', () => {
    expect(estimateStoryboardLaunchStats('', 'split')).toEqual({
      chars: 0,
      chunks: 0,
      label: '0 字 · 待载入剧本',
    })
    const splitStats = estimateStoryboardLaunchStats(SAMPLE_MULTI_CHAPTER, 'split')
    expect(splitStats.chunks).toBe(3)
    expect(splitStats.label).toContain('预计切分 3 集')

    const singleStats = estimateStoryboardLaunchStats(SAMPLE_MULTI_CHAPTER, 'single')
    expect(singleStats.chunks).toBe(1)
    expect(singleStats.label).toContain('单集剧本')
  })

  it('builds split vs single launch documents without inventing unknown fields', () => {
    const splitDoc = buildStoryboardLaunchDoc({
      projectId: 'p-split',
      title: '雨夜拾剑',
      text: SAMPLE_MULTI_CHAPTER,
      mode: 'split',
      now: 100,
    })
    expect(splitDoc.script.title).toBe('雨夜拾剑')
    expect(splitDoc.sourceText).toBe(SAMPLE_MULTI_CHAPTER)
    expect(splitDoc.episodes).toHaveLength(0)

    const singleDoc = buildStoryboardLaunchDoc({
      projectId: 'p-single',
      title: '单集短片',
      text: '一场雨夜对峙。',
      mode: 'single',
      now: 200,
    })
    expect(singleDoc.script.title).toBe('单集短片')
    expect(singleDoc.script.body).toBe('一场雨夜对峙。')
    expect(singleDoc.sourceText).toBe('')
    expect(singleDoc.episodes).toHaveLength(1)
    expect(singleDoc.episodes[0]?.title).toBe('单集短片')
  })

  it('consumes and clears one-shot storyboard handoff strictly by projectId', () => {
    const state = {
      storyboardLaunchHandoff: { projectId: 'p-1', autoSplit: true },
    }
    expect(consumeStoryboardLaunchHandoff(state, 'p-other')).toBeNull()
    expect(consumeStoryboardLaunchHandoff(state, 'p-1')).toEqual({
      projectId: 'p-1',
      autoSplit: true,
    })

    const replaceState = vi.fn()
    const origWindow = globalThis.window
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        history: {
          state: { usr: { storyboardLaunchHandoff: state.storyboardLaunchHandoff, keep: 1 } },
          replaceState,
        },
      },
    })
    try {
      clearWindowStoryboardHandoffState()
      expect(replaceState).toHaveBeenCalledWith({ usr: { keep: 1 } }, '')
    } finally {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow })
    }
  })

  it('renders director slate launchpad preserving required anchors', () => {
    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(
          PlatformProvider,
          { create: () => ({ storage: {} }) as never },
          createElement(StoryboardLaunchpad),
        ),
      ),
    )
    expect(html).toContain('data-storyboard-empty-page')
    expect(html).toContain('data-storyboard-create')
    expect(html).toContain('data-storyboard-launch-title')
    expect(html).toContain('data-storyboard-launch-mode="split"')
    expect(html).toContain('data-storyboard-launch-mode="single"')
    expect(html).toContain('data-storyboard-launch-file-input')
    expect(html).toContain('data-storyboard-launch-text')
    expect(html).toContain('data-storyboard-launch-stats')
    expect(html).toContain('data-storyboard-launch-run')
    expect(html).toContain('0 字 · 待载入剧本')
    expect(html).toContain('创建空白漫剧项目')
  })
})
