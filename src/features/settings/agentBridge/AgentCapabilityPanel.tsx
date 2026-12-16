import { Icon, Lock, Check } from '../../../ui/icon'
import styles from './AgentCapabilityPanel.module.css'

interface CapabilityItem {
  id: string
  title: string
  detail: string
  requiresWrite: boolean
}

const CAPABILITIES: readonly CapabilityItem[] = [
  {
    id: 'discover',
    title: '资产与模型发现',
    detail: 'list_models / 画布预设 / 780+ 技能库检索',
    requiresWrite: false,
  },
  {
    id: 'params',
    title: '全参数与张数 1–20',
    detail: '渠道 / 模型 / 比例 / 自定义像素 / 透明底 / 预设 / Skill',
    requiresWrite: true,
  },
  {
    id: 'orchestrate',
    title: '画布编排与并发生成',
    detail: '建节点 / 连线 / 打组 / 整组原地并发执行',
    requiresWrite: true,
  },
  {
    id: 'inspect',
    title: '读图质检与撤销保护',
    detail: 'read_asset_image 视觉验收 / Ctrl+Z 全事务回退',
    requiresWrite: false,
  },
]

export function AgentCapabilityPanel({ allowWrite }: { allowWrite: boolean }) {
  return (
    <div className={styles.panel} data-bridge-capabilities>
      <div className={styles.heading}>画布放开能力</div>
      <div className={styles.list}>
        {CAPABILITIES.map((cap) => {
          const unlocked = !cap.requiresWrite || allowWrite
          return (
            <div
              key={cap.id}
              className={`${styles.item} ${unlocked ? styles.unlocked : styles.locked}`}
              data-bridge-cap={cap.id}
              data-bridge-cap-state={unlocked ? 'unlocked' : 'locked'}
            >
              <span className={styles.statusIcon} aria-hidden="true">
                <Icon icon={unlocked ? Check : Lock} px={13} />
              </span>
              <div className={styles.copy}>
                <div className={styles.titleRow}>
                  <span className={styles.title}>{cap.title}</span>
                  <span className={styles.badge}>{unlocked ? '已放开' : '已锁定'}</span>
                </div>
                <p className={styles.detail}>{cap.detail}</p>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
