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
    title: '当前画布读取与能力发现',
    detail: 'readGraph 精简摘要 / 节点详情 / 模型目录（8K·分层·Seedream 5.5）/ 预设 / 技能库',
    requiresWrite: false,
  },
  {
    id: 'params',
    title: '全参数建图与精准调参',
    detail: 'applyPlan / updateNode 支持 8K · 双分层 · 自定义像素 · 透明底 · 张数 1–20 · 预设 · Skill',
    requiresWrite: true,
  },
  {
    id: 'orchestrate',
    title: '素材导入、打组切图与并发运行',
    detail: '导入本机图文音 / 移动缩放排版 / 连线删改 / 打组解组 / 对比裁剪切宫格 / 整组并发',
    requiresWrite: true,
  },
  {
    id: 'inspect',
    title: '缩略图视觉抽检与实时状态',
    detail: 'readImage 默认 640px 缩略图抽检（原图尺寸元信息）/ getRunStatus 实时轮询 / Ctrl+Z',
    requiresWrite: false,
  },
]

export function AgentCapabilityPanel({ allowWrite }: { allowWrite: boolean }) {
  return (
    <div className={styles.panel} data-bridge-capabilities>
      <div className={styles.heading}>
        当前画布能力 · 共 {MCP_ALL_TOOLS.length} 项（只读 {MCP_READ_TOOLS.length} / 操控 {MCP_WRITE_TOOLS.length}，仅当前画布）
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
