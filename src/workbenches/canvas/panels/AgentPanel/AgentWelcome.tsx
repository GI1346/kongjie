import { useRef, useState } from 'react'
import { CatLogo } from '../../../../app/CatLogo'
import { IconChat, IconChevronLeft, IconChevronRight } from '../../toolbar/icons'
import styles from './AgentConversationMessages.module.css'

const CARDS = [
  { id: 'image', tag: '单图创作', text: '帮我把这句灵感润色成专业提示词，直接出不同风格主视觉', prompt: '帮我生成一张图片：' },
  { id: 'workflow', tag: '搭建工作流', text: '把我的想法拆成「提示词 → 生图 → 批量对比」画布流程', prompt: '帮我把这个想法搭成画布工作流：' },
  { id: 'skill', tag: '调用 Skill', text: '用电商套图或分镜导演 Skill，按专业规范一次性产出全套素材', prompt: '使用一个合适的 Skill，帮我完成：' },
  { id: 'research', tag: '联网灵感板', text: '先联网调研最新视觉参考图贴到画布，再延展同风格海报', prompt: '先帮我联网调研相关视觉参考图贴到画布上，再生成：' },
] as const

function cardPos(index: number, active: number, total: number) {
  const diff = (index - active + total) % total
  return diff === 0 ? 'active' : diff === 1 ? 'next' : diff === total - 1 ? 'prev' : 'far'
}

export function AgentWelcome({ skillCount, onUseSuggestion }: { skillCount: number; onUseSuggestion: (text: string) => void }) {
  const [active, setActive] = useState(0)
  const dragX = useRef<number | null>(null)
  const step = (delta: number) => setActive((cur) => (cur + delta + CARDS.length) % CARDS.length)

  return (
    <section className={styles.welcome} data-agent-welcome>
      <div className={styles.welcomeLogoWrap}>
        <CatLogo size={72} className={styles.welcomeLogo} />
      </div>
      <h2 className={styles.welcomeTitle} data-agent-welcome-title>“今天想画点什么？”</h2>
      <div
        className={styles.welcomeDeckViewport}
        data-agent-welcome-deck
        onPointerDown={(e) => { dragX.current = e.clientX }}
        onPointerUp={(e) => {
          const start = dragX.current
          dragX.current = null
          if (start !== null && Math.abs(e.clientX - start) > 36) step(e.clientX < start ? 1 : -1)
        }}
        onPointerCancel={() => { dragX.current = null }}
      >
        {CARDS.map((card, i) => (
          <div
            key={card.id}
            className={styles.welcomeCard}
            data-card-pos={cardPos(i, active, CARDS.length)}
            data-agent-welcome-card={card.id}
            onClick={() => { if (i !== active) setActive(i) }}
          >
            <div>
              <div className={styles.welcomeCardQuote} aria-hidden="true">“</div>
              <p className={styles.welcomeCardText}>{card.text}</p>
            </div>
            <div className={styles.welcomeCardFoot}>
              <span className={styles.welcomeCardTag}>{card.tag}</span>
              <button
                type="button"
                className={styles.welcomeTryBtn}
                data-agent-welcome-suggestion={card.id}
                onClick={(e) => { e.stopPropagation(); onUseSuggestion(card.prompt) }}
              >
                <IconChat size={13} />
                <span>试试</span>
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className={styles.welcomeDeckControls}>
        <button type="button" className={styles.welcomeNavArrow} aria-label="上一张推荐卡片" onClick={() => step(-1)}>
          <IconChevronLeft size={13} />
        </button>
        <div className={styles.welcomeDots} role="tablist" aria-label="切换推荐场景">
          {CARDS.map((card, i) => (
            <button
              key={card.id} type="button" role="tab" aria-selected={i === active} aria-label={card.tag}
              className={i === active ? `${styles.welcomeDot} ${styles.welcomeDotOn}` : styles.welcomeDot}
              onClick={() => setActive(i)}
            />
          ))}
        </div>
        <button type="button" className={styles.welcomeNavArrow} aria-label="下一张推荐卡片" onClick={() => step(1)}>
          <IconChevronRight size={13} />
        </button>
      </div>
      <div className={styles.welcomeMeta} data-agent-welcome-capabilities>
        <span>Skill {skillCount}</span><span>画布节点</span><span>参考素材</span><span>自动执行</span>
      </div>
    </section>
  )
}
