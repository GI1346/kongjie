import { useRef, useState } from 'react'
import { CatLogo } from '../../../../app/CatLogo'
import { IconChat, IconChevronLeft, IconChevronRight } from '../../toolbar/icons'
import { AgentWelcomeWordmark } from './AgentWelcomeWordmark'
import { WELCOME_SCENES, welcomeCardPosition, type WelcomeSceneId } from './agentWelcomeScenes'
import styles from './AgentConversationMessages.module.css'

export function AgentWelcome({ onUseSuggestion }: { skillCount: number; onUseSuggestion: (text: string) => void }) {
  const [sceneId, setSceneId] = useState<WelcomeSceneId>('creative')
  const [active, setActive] = useState(0)
  const dragX = useRef<number | null>(null)
  const cards = (WELCOME_SCENES.find((s) => s.id === sceneId) ?? WELCOME_SCENES[0]!).cards
  const step = (delta: number) => setActive((cur) => (cur + delta + cards.length) % cards.length)
  const switchScene = (nextId: WelcomeSceneId) => { setSceneId(nextId); setActive(0) }

  return (
    <section className={styles.welcome} data-agent-welcome>
      <div className={styles.welcomeHero}>
        <div className={styles.welcomeLogoWrap}><CatLogo size={88} className={styles.welcomeLogo} /></div>
        <h2 className={styles.welcomeTitle} data-agent-welcome-title aria-label="今天想画点什么？">
          <AgentWelcomeWordmark className={styles.welcomeWordmark} />
        </h2>
        <p className={styles.welcomeSubtitle}>点卡片「试试」直接填入对话框，或拖入参考图开始</p>
      </div>
      <div className={styles.welcomeScenes} data-agent-welcome-scenes role="tablist" aria-label="推荐创作场景">
        {WELCOME_SCENES.map((s) => (
          <button
            key={s.id} type="button" role="tab" aria-selected={s.id === sceneId} data-agent-welcome-scene={s.id}
            className={s.id === sceneId ? `${styles.welcomeSceneBtn} ${styles.welcomeSceneBtnOn}` : styles.welcomeSceneBtn}
            onClick={() => switchScene(s.id)}
          >{s.label}</button>
        ))}
      </div>
      <div
        className={styles.welcomeDeckViewport} data-agent-welcome-deck
        onPointerDown={(e) => { dragX.current = e.clientX }}
        onPointerUp={(e) => {
          const start = dragX.current
          dragX.current = null
          if (start !== null && Math.abs(e.clientX - start) > 36) step(e.clientX < start ? 1 : -1)
        }}
        onPointerCancel={() => { dragX.current = null }}
      >
        {cards.map((card, i) => (
          <div
            key={`${sceneId}:${card.id}`} className={styles.welcomeCard}
            data-card-pos={welcomeCardPosition(i, active, cards.length)} data-agent-welcome-card={card.id}
            onClick={() => { if (i !== active) setActive(i) }}
          >
            <div>
              <div className={styles.welcomeCardQuote} aria-hidden="true">“</div>
              <p className={styles.welcomeCardText}>{card.text}</p>
            </div>
            <div className={styles.welcomeCardFoot}>
              <span className={styles.welcomeCardTag}>{card.tag}</span>
              <button
                type="button" className={styles.welcomeTryBtn} data-agent-welcome-suggestion={card.id}
                onClick={(e) => { e.stopPropagation(); onUseSuggestion(card.text) }}
              >
                <IconChat size={14} /><span>试试</span>
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className={styles.welcomeDeckControls}>
        <button type="button" className={styles.welcomeNavArrow} aria-label="上一张推荐卡片" onClick={() => step(-1)}>
          <IconChevronLeft size={14} />
        </button>
        <div className={styles.welcomeDots} role="tablist" aria-label="切换推荐卡片">
          {cards.map((card, i) => (
            <button
              key={card.id} type="button" role="tab" aria-selected={i === active} aria-label={card.tag}
              className={i === active ? `${styles.welcomeDot} ${styles.welcomeDotOn}` : styles.welcomeDot}
              onClick={() => setActive(i)}
            />
          ))}
        </div>
        <button type="button" className={styles.welcomeNavArrow} aria-label="下一张推荐卡片" onClick={() => step(1)}>
          <IconChevronRight size={14} />
        </button>
      </div>
      <div className={styles.welcomeHint} data-agent-welcome-hint>
        支持直接拖入参考图，或点下方 @ 引用画布素材与 Skill
      </div>
    </section>
  )
}
