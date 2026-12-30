import { useMemo } from 'react'
import { buildAgentCategoryTabs } from '../../workbenches/canvas/panels/AgentPanel/agentModelMenuTabs'
import agent from '../../workbenches/canvas/panels/AgentPanel/AgentComposerPane.module.css'
import type { Channel } from '../../domain/project/channel'
import type { SkillEntity } from '../../domain/prompt/skill'
import { BookOpen, Icon } from '../../ui/icon'
import { AgentWebResearchToggle } from '../../workbenches/canvas/panels/AgentPanel/AgentWebResearchToggle'
import { ParamPicker } from '../../workbenches/canvas/panels/ParamPicker'
import { homeModelIcon, type HomeModelLookup } from './homeModelIcon'
import { SourceModelMenu } from '../../workbenches/canvas/panels/creation/SourceModelMenu'
import type { SourceSettingsAction } from '../../workbenches/canvas/panels/creation/sourceMenuModel'
import { IconAuto, IconManual, IconModelCube } from '../../workbenches/canvas/toolbar/icons'
import styles from './HomeAgentComposer.module.css'

const popupSize = { width: 522, height: 398 }

export type HomeOpenMenuKind = 'genModel' | 'autorun' | null

export interface HomeAgentToolsRowProps {
  openMenu: HomeOpenMenuKind
  setOpenMenu: (next: HomeOpenMenuKind | ((cur: HomeOpenMenuKind) => HomeOpenMenuKind)) => void
  enabledChannels: readonly Channel[]
  availableImageModels: readonly { id: string; label: string }[]
  availableVideoModels: readonly { id: string; label: string }[]
  genMediaTab: 'image' | 'video'
  setGenMediaTab: (next: 'image' | 'video') => void
  selectedImageModel: string
  selectedVideoModel: string
  mentionedModels: ReadonlySet<string>
  mentionedSkillIds: ReadonlySet<string>
  globalModelOf?: HomeModelLookup
  onPickGenModel: (value: string, label: string, siteLabel?: string) => void
  onOpenSettings: (action: SourceSettingsAction) => void
  skills: readonly SkillEntity[]
  selectedSkill: SkillEntity | null
  skillModalOpen: boolean
  setSkillModalOpen: (next: boolean) => void
  onSelectSkill: (skillId: string) => void
  onOpenSkillsPage: () => void
  autoRun: boolean
  onChangeAutoRun: (next: boolean) => void
  submitting: boolean
  onSubmit: () => void
}

/** 首页 Agent 启动框底部参数工具条与 Portal 技能库（完全复用画布公共控件）。 */
export function HomeAgentToolsRow(props: HomeAgentToolsRowProps) {
  const { enabledChannels, availableImageModels, availableVideoModels } = props
  const tabs = useMemo(() => ({
    image: buildAgentCategoryTabs({
      category: 'image', enabledChannels, fallbackModels: availableImageModels.map(model => model.id),
    }),
    video: buildAgentCategoryTabs({
      category: 'video', enabledChannels, fallbackModels: availableVideoModels.map(model => model.id),
    }),
  }), [enabledChannels, availableImageModels, availableVideoModels])
  const genTabs = tabs[props.genMediaTab]

  const selectedGenModels = useMemo(() => {
    if (props.mentionedModels.size > 0) return props.mentionedModels
    const out = new Set<string>()
    if (props.selectedImageModel) out.add(props.selectedImageModel)
    if (props.selectedVideoModel) out.add(props.selectedVideoModel)
    return out
  }, [props.mentionedModels, props.selectedImageModel, props.selectedVideoModel])

  const modelCount = props.mentionedModels.size
  const skillCount = props.mentionedSkillIds.size
  const hasActiveSkill = skillCount > 0 || Boolean(props.selectedSkill)

  return (
    <>
      <div className={styles.footer} data-home-agent-footer>
        <div className={styles.toolsLeft}>
          <SourceModelMenu
            name="home-gen-model"
            popupSize={popupSize}
            size="compact"
            tabs={genTabs}
            headerSlot={
              <div className={agent.genModeSwitch} role="group" aria-label="生成模型模态">
                {(['image', 'video'] as const).map(kind => (
                  <button key={kind} type="button" aria-pressed={props.genMediaTab === kind}
                    className={agent.genModeBtn + (props.genMediaTab === kind ? ' ' + agent.genModeBtnOn : '')}
                    data-agent-gen-mode={kind}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => props.setGenMediaTab(kind)}>
                    {kind === 'image' ? '图片' : '视频'} ({tabs[kind][0]?.count ?? 0})
                  </button>
                ))}
              </div>
            }
            ariaLabel={modelCount > 0 ? `指定图片或视频模型（已添加 ${modelCount} 枚）` : '指定图片或视频模型'}
            source="api"
            selected={{}}
            selectedValues={selectedGenModels}
            label={modelCount > 0 ? `生成模型 · ${modelCount}` : '生成模型'}
            icon={<IconModelCube size={16} />}
            iconFor={item => homeModelIcon(item, props.globalModelOf)}
            open={props.openMenu === 'genModel'}
            onToggle={() => props.setOpenMenu((m) => (m === 'genModel' ? null : 'genModel'))}
            onClose={() => props.setOpenMenu(null)}
            onPick={(row) => {
              const modelValue = row.pick.model || row.label
              const siteLabel =
                row.pick.source === 'web'
                  ? (genTabs.find((tab) => tab.id === row.pick.channelId)?.label ?? '')
                  : ''
              props.onPickGenModel(modelValue, row.label || modelValue, siteLabel)
            }}
            onSettings={props.onOpenSettings}
          />

          <button
            type="button"
            className={hasActiveSkill ? `${styles.paramBtn} ${styles.paramBtnActive}` : styles.paramBtn}
            data-home-skill-picker
            aria-label={skillCount > 0 ? `选择技能（已添加 ${skillCount} 枚）` : '选择技能'}
            aria-haspopup="dialog"
            onClick={() => {
              props.setOpenMenu(null)
              props.setSkillModalOpen(true)
            }}
          >
            <Icon icon={BookOpen} size="md" />
            <span>{skillCount > 0 ? `技能 · ${skillCount}` : '技能'}</span>
          </button>

          <ParamPicker
            name="home-autorun"
            ariaLabel={props.autoRun ? '自动生成：计划确认后自动执行' : '手动生成：每次生成前询问'}
            label={props.autoRun ? '自动生成' : '手动生成'}
            triggerIcon={props.autoRun ? <IconAuto size={16} /> : <IconManual size={16} />}
            size="compact"
            variant="list"
            options={[
              { value: 'manual', label: '手动生成', hint: '每次生成前询问', icon: <IconManual size={14} /> },
              { value: 'auto', label: '自动生成', hint: '计划需你确认，之后自动执行并扣费', icon: <IconAuto size={14} /> },
            ]}
            value={props.autoRun ? 'auto' : 'manual'}
            open={props.openMenu === 'autorun'}
            onToggle={() => props.setOpenMenu((m) => (m === 'autorun' ? null : 'autorun'))}
            onClose={() => props.setOpenMenu(null)}
            onSelect={(v) => props.onChangeAutoRun(v === 'auto')}
          />

          <AgentWebResearchToggle />
        </div>

        <button type="button" className={styles.submitBtn} data-home-agent-submit disabled={props.submitting} onClick={props.onSubmit}>
          {props.submitting ? '打开中...' : '开始创作'}
        </button>
      </div>

      {props.skillModalOpen && (
        <div className={styles.skillPicker} role="dialog" aria-label="选择技能">
          <button type="button" onClick={() => props.setSkillModalOpen(false)}>关闭</button>
          {props.skills.map(skill => <button type="button" key={skill.id} onClick={() => {
            props.onSelectSkill(skill.id)
            props.setSkillModalOpen(false)
          }}>{skill.name}</button>)}
          <button type="button" onClick={props.onOpenSkillsPage}>管理技能 →</button>
        </div>
      )}
    </>
  )
}
