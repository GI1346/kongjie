import { useEffect, useState } from 'react'

export const HOME_AUTO_EXAMPLES = [
  '把这两张参考图融合为 21:9 电影感雨夜海报，保留图一主角形象…',
  '为磨砂玻璃护肤瓶搭一套电商主图、微距水滴与暖光场景棚拍工作流…',
  '把这段 30 秒短片剧本拆成 6 格连贯漫剧分镜，并串联图生视频节点…',
  '先联网调研今年先锋平面字体排版趋势，贴到画布后再生成 4 组主视觉…',
] as const

export const HOME_PROMPT_SCENES = [
  { label: '分镜拆解', tag: '短片工作流', prompt: '把一段 30 秒品牌短片脚本拆成 6 个连贯分镜，配好景别、运镜与画面提示词，在画布中串成工作流' },
  { label: '商品棚拍', tag: '电商套图', prompt: '为一款极简磨砂玻璃护肤瓶策划 4 组商业棚拍视觉：主图白底、水滴微距、暖光场景与卖点特写' },
  { label: '参考融合', tag: '多参生图', prompt: '分析上传参考图的光影、材质与构图，提炼视觉设定并生成 3 组同系列延展画面' },
  { label: '漫剧角色', tag: '一致性三视图', prompt: '设计一位东方赛博风主角的三视图与 4 种关键表情，生成角色基准设定节点并连接分镜草案' },
] as const

export function deriveProjectTitle(text: string): string {
  const clean = text.trim().replace(/\s+/g, ' ')
  if (!clean) return 'Agent 创作画布'
  return clean.length > 20 ? `${clean.slice(0, 20)}…` : clean
}

function isReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  return (
    document.documentElement.getAttribute('data-motion') === 'reduced' ||
    (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  )
}

/** 首页 Agent 输入框为空时的自动轮播打字示例，尊重减弱动态效果设置。 */
export function useHomeComposerExample(hasText: boolean): { idx: number; text: string } {
  const [state, setState] = useState({ idx: 0, text: '' })

  useEffect(() => {
    if (typeof window === 'undefined' || hasText) return
    if (isReducedMotion()) {
      setState({ idx: 0, text: HOME_AUTO_EXAMPLES[0] })
      return
    }
    let idx = 0
    let charCount = 0
    let deleting = false
    let pause = 0
    const id = window.setInterval(() => {
      if (pause > 0) { pause -= 1; return }
      const target = HOME_AUTO_EXAMPLES[idx]
      if (!deleting) {
        charCount += 1
        setState({ idx, text: target.slice(0, charCount) })
        if (charCount >= target.length) { deleting = true; pause = 36 }
      } else {
        charCount = Math.max(0, charCount - 2)
        setState({ idx, text: target.slice(0, charCount) })
        if (charCount === 0) {
          deleting = false
          idx = (idx + 1) % HOME_AUTO_EXAMPLES.length
          pause = 8
        }
      }
    }, 60)
    return () => window.clearInterval(id)
  }, [hasText])

  return state
}
