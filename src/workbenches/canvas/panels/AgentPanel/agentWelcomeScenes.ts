export type WelcomeSceneId = 'creative' | 'ecommerce' | 'video'

export interface WelcomeCard {
  id: string
  tag: string
  text: string
}

export interface WelcomeScene {
  id: WelcomeSceneId
  label: string
  cards: readonly WelcomeCard[]
}

/** 欢迎页场景分类与 1:1 提示词卡片（点「试试」原样填入输入框，所见即所得，#1233）。 */
export const WELCOME_SCENES: readonly WelcomeScene[] = [
  {
    id: 'creative',
    label: '创意视觉',
    cards: [
      { id: 'image', tag: '单图创作', text: '画一张新中式赛博茶馆海报，暖灯映雨夜石阶，出 3:4 竖版主视觉' },
      { id: 'workflow', tag: '搭建工作流', text: '把我的想法拆成「提示词 → 生图 → 批量对比」自动化画布流程' },
      { id: 'skill', tag: '调用 Skill', text: '帮我挑选最合适的 Skill，按专业规范生成一套完整品牌主视觉' },
      { id: 'research', tag: '灵感调研', text: '先帮我联网调研今年流行的先锋平面字体排版参考图，贴到画布后再生成海报' },
    ],
  },
  {
    id: 'ecommerce',
    label: '电商套图',
    cards: [
      { id: 'ecom-suite', tag: '电商套图', text: '使用「电商产品套图设计与生图」Skill，生成白底精修图与居家氛围场景图流程' },
      { id: 'ecom-detail', tag: '详情页', text: '使用「电商详情页策划」Skill，按核心卖点搭一套可直接排版的详情页流' },
      { id: 'ecom-scene', tag: '批量换景', text: '保持画布选中产品主体不变，批量生成极简水泥、原木、大理石三种台面场景' },
      { id: 'ecom-hero', tag: '横版首图', text: '帮我做一张高对比度 16:9 横版首图海报，突出材质细节与质感光影' },
    ],
  },
  {
    id: 'video',
    label: '分镜视频',
    cards: [
      { id: 'video-board', tag: '四格分镜', text: '把“橘猫在雨夜屋檐避雨”拆成 4 格连贯分镜，并串联图生视频节点' },
      { id: 'video-motion', tag: '图生视频', text: '基于画布里选中的主视觉图，设计自然运镜提示词并连接视频生成节点' },
      { id: 'video-ad', tag: '广告短片', text: '按「开场钩子 → 卖点特写 → 结尾定格」搭一套 15 秒产品短片工作流' },
      { id: 'video-trans', tag: '风格转场', text: '生成首尾帧两张高对比概念图，再用首尾帧模式合成流畅转场视频' },
    ],
  },
]

export function welcomeCardPosition(index: number, active: number, total: number) {
  const diff = (index - active + total) % total
  return diff === 0 ? 'active' : diff === 1 ? 'next' : diff === total - 1 ? 'prev' : 'far'
}
