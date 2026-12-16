import { Icon, Lock, Check } from '../../../ui/icon'
import { MCP_ALL_TOOLS, MCP_READ_TOOLS, MCP_WRITE_TOOLS } from '../../../workbenches/canvas/agent/mcpToolCatalog'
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
    title: '工作区与资产发现',
    detail: '项目列表 / 模型目录 / 预设 / 780+ 技能 / 灵感库 / 我的素材 / 默认值',
    requiresWrite: false,
  },
  {
    id: 'params',
    title: '全参数、默认值与张数 1–20',
    detail: '渠道 / 模型 / 比例 / 自定义像素 / 透明底 / 预设 / Skill / 面板默认值',
    requiresWrite: true,
  },
  {
    id: 'orchestrate',
    title: '项目管理、素材摆放与并发生成',
    detail: '新建与切换项目 / 投放我的素材 / 批量编排打组 / 整组原地并发',
    requiresWrite: true,
  },
  {
    id: 'inspect',
    title: '视图聚焦、读图质检与撤销保护',
    detail: '工作区跳转 / focus_node 聚焦 / read_asset_image 质检 / undo·redo',
    requiresWrite: false,
  },
]

export function AgentCapabilityPanel({ allowWrite }: { allowWrite: boolean }) {
  return (
    <div className={styles.panel} data-bridge-capabilities>
      <div className={styles.heading}>
        画布与工作区能力（共 {MCP_ALL_TOOLS.length} 项：只读 {MCP_READ_TOOLS.length} / 操控 {MCP_WRITE_TOOLS.length}）
      </div>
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
