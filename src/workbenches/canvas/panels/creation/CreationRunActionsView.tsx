import type { LibraryActions } from '../PromptLibrary'
import type { PanelModel } from '../panelModel'
import { IconPreset, IconSpinner } from '../../toolbar/icons'
import { PresetMenu, PresetOptions, PromptLibraryMenu } from '../PresetMenu'
import type { OutputActions } from './creationPanelTypes'
import { ArrowUp, CircleStop, Icon } from '../../../../ui/icon'
import { creationStyles as styles } from './creationStyles'

interface CreationRunActionsViewProps {
  library?: LibraryActions
  /** 工作流模式隐藏预设入口。 */
  hidePreset?: boolean
  promptMode: boolean
  activePreset: { id: string } | undefined
  presetOptionsAvailable: boolean
  presetOpen: boolean
  presetOptionsOpen: boolean
  model: PanelModel
  emotionOn: boolean
  running: boolean
  busyGlobal: boolean
  runDisabled: boolean
  runLabel: string
  runTitle: string
  blockedReason: string | null
  disabled: boolean
  onTogglePreset: () => void
  onPickPreset: (id: string) => void
  onPickEmotion: () => void
  onPickPresetOption: (group: string, choice: string) => void
  outputActions?: OutputActions
  onRunAction: () => void
}

export function CreationRunActionsView({
  library,
  hidePreset = false,
  promptMode,
  activePreset,
  presetOptionsAvailable,
  presetOpen,
  presetOptionsOpen,
  model,
  emotionOn,
  running,
  busyGlobal,
  runDisabled,
  runLabel,
  runTitle,
  blockedReason,
  disabled,
  onTogglePreset,
  onPickPreset,
  onPickEmotion,
  onPickPresetOption,
  outputActions,
  onRunAction,
}: CreationRunActionsViewProps) {
  return (
    <>
      {promptMode && library && (
        <span className={styles.presetAnchor}>
          <button type="button" className={styles.toolBtn} data-panel-library
            aria-expanded={presetOpen} onClick={onTogglePreset}>提示词库</button>
          {presetOpen && <PromptLibraryMenu library={library} back={onTogglePreset} />}
        </span>
      )}
      {!promptMode && !hidePreset && (
        <span className={styles.presetAnchor}>
          <button
            type="button"
            className={activePreset ? `${styles.presetBtn} ${styles.presetBtnOn}` : styles.presetBtn}
            data-panel-preset
            aria-label="预设"
            aria-haspopup="menu"
            aria-expanded={presetOpen}
            title="预设与提示词库"
            onClick={onTogglePreset}
          >
            <IconPreset size={28} />
          </button>
          {presetOpen && (
            <PresetMenu
              library={library}
              activeId={model.preset}
              emotionOn={emotionOn}
              onPick={onPickPreset}
              onPickEmotion={onPickEmotion}
            />
          )}
          {presetOptionsOpen && activePreset && presetOptionsAvailable && (
            <PresetOptions
              presetId={activePreset.id}
              options={model.presetOptions}
              onPick={onPickPresetOption}
            />
          )}
        </span>
      )}
      {outputActions && !running && (
        <button
          type="button"
          className={styles.sameSource}
          title="同源再抽 · 复用输入和参数，保留原图"
          data-same-source
          disabled={runDisabled}
          onPointerEnter={() => outputActions.preview('repeat')}
          onFocus={() => outputActions.preview('repeat')}
          onPointerLeave={() => outputActions.preview(null)}
          onBlur={() => outputActions.preview(null)}
          onClick={() => outputActions.repeat()}
        >
          同源再抽
        </button>
      )}
      <button
        onPointerEnter={() => !running && outputActions?.preview('run')}
        onFocus={() => !running && outputActions?.preview('run')}
        onPointerLeave={() => outputActions?.preview(null)}
        onBlur={() => outputActions?.preview(null)}
        className={[
          styles.run,
          running ? styles.runCancel : '',
          busyGlobal ? styles.runBusy : '',
        ]
          .filter(Boolean)
          .join(' ')}
        disabled={runDisabled}
        data-panel-run
        data-panel-run-blocked={blockedReason ?? undefined}
        title={runTitle}
        aria-label={runLabel}
        onClick={() => { outputActions?.preview(null); onRunAction() }}
      >
        {running ? (
          <Icon icon={CircleStop} px={53} strokePx={1.5} className={styles.runStopIcon} />
        ) : busyGlobal ? (
          <IconSpinner size={20} />
        ) : (
          <Icon icon={ArrowUp} px={18} className={styles.runArrow} />
        )}
      </button>
      {disabled && (
        <span className={styles.disabledNotice} data-panel-disabled>
          节点已禁用：不参与执行，它的内容（含已生成的图）也不会作为上游输入
        </span>
      )}
    </>
  )
}
