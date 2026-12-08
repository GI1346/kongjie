import { useMemo, useState } from 'react'
import {
  groupModelsByVendor,
  matchesModelSearch,
  type CategoryFilter,
} from '../../../domain/project/modelSelection'
import type { ChannelCredentialGroup } from '../../../domain/project/channel'
import type { ModelCapability } from '../../../domain/shared/capability'
import { ModelIcon } from '../../../features/shared/modelIcon/ModelIcon'
import { useModelDisplayName } from '../../../app/providers/ChannelStoreProvider'
import { SettingsModelDisplayName } from './SettingsModelDisplayName'
import { SettingsModelPickerPanel } from './SettingsModelPickerPanel'
import { settingsPageStyles as styles } from './settingsPageStyles'

type SelectedModelGroup = {
  category: string
  label: string
  models: { id: string }[]
}

export type SettingsModelsViewProps = {
  busy: boolean
  activeGroup: ChannelCredentialGroup | null
  activeModelCache: readonly ModelCapability[]
  selectedGroups: SelectedModelGroup[]
  panelOpen: boolean
  draftCategory: CategoryFilter
  draftChecked: ReadonlySet<string>
  draftList: ModelCapability[]
  onRefresh: () => void
  onOpenPanel: () => void
  onClosePanel: () => void
  onDraftCategoryChange: (category: CategoryFilter) => void
  onToggleDraft: (modelId: string, checked: boolean) => void
  onModelCategoryChange: (modelId: string, category: ModelCapability['category']) => void
  onDropSelectedModel: (modelId: string) => void
  onApplyDraft: () => void
  onSaveModelDisplayName?: (id: string, label: string) => Promise<void>
}

export function SettingsModelsView({
  busy,
  activeGroup,
  activeModelCache,
  selectedGroups,
  panelOpen,
  draftCategory,
  draftChecked,
  draftList,
  onRefresh,
  onOpenPanel,
  onClosePanel,
  onDraftCategoryChange,
  onToggleDraft,
  onModelCategoryChange,
  onDropSelectedModel,
  onApplyDraft,
  onSaveModelDisplayName,
}: SettingsModelsViewProps) {
  const displayNameOf = useModelDisplayName()
  const [selectedViewMode, setSelectedViewMode] = useState<'category' | 'vendor'>('category')
  const [selectedQuery, setSelectedQuery] = useState('')

  const allSelectedModels = useMemo(
    () => selectedGroups.flatMap((group) => group.models),
    [selectedGroups],
  )
  const filteredCategoryGroups = useMemo(() => {
    const q = selectedQuery.trim()
    if (!q) return selectedGroups
    return selectedGroups
      .map((group) => ({
        ...group,
        models: group.models.filter((model) => matchesModelSearch(model.id, q, displayNameOf(model.id))),
      }))
      .filter((group) => group.models.length > 0)
  }, [displayNameOf, selectedGroups, selectedQuery])
  const filteredVendorGroups = useMemo(() => {
    const q = selectedQuery.trim()
    const list = q
      ? allSelectedModels.filter((model) => matchesModelSearch(model.id, q, displayNameOf(model.id)))
      : allSelectedModels
    return groupModelsByVendor(list)
  }, [allSelectedModels, displayNameOf, selectedQuery])

  const renderChip = (model: { id: string }) => (
    <span key={model.id} className={styles.chip} data-model-chip data-model-id={model.id} title={model.id}>
      <SettingsModelDisplayName id={model.id} label={displayNameOf(model.id)} onSave={onSaveModelDisplayName} />
      <button
        className={styles.chipX}
        aria-label={`移除模型 ${model.id}`}
        data-model-remove={model.id}
        onClick={() => onDropSelectedModel(model.id)}
      >
        ×
      </button>
    </span>
  )

  return (
    <section className={styles.editorSection} data-settings-models>
      <div className={styles.modelsHead}>
        <div className={styles.modelsTitleBox}>
          <span className={styles.cardTitle}>模型列表</span>
        </div>
        {allSelectedModels.length > 0 && (
          <div className={styles.selectedToolbar}>
            <input
              type="search"
              className={styles.selectedSearch}
              data-selected-model-search
              aria-label="筛选已选模型"
              placeholder="筛选已选模型…"
              value={selectedQuery}
              onChange={(event) => setSelectedQuery(event.target.value)}
            />
            <div className={styles.viewSwitch} role="group" aria-label="已选模型分组方式">
              <button
                type="button"
                className={selectedViewMode === 'category' ? `${styles.viewSwitchBtn} ${styles.viewSwitchBtnOn}` : styles.viewSwitchBtn}
                data-selected-view="category"
                onClick={() => setSelectedViewMode('category')}
              >
                按分类
              </button>
              <button
                type="button"
                className={selectedViewMode === 'vendor' ? `${styles.viewSwitchBtn} ${styles.viewSwitchBtnOn}` : styles.viewSwitchBtn}
                data-selected-view="vendor"
                onClick={() => setSelectedViewMode('vendor')}
              >
                按供应商
              </button>
            </div>
          </div>
        )}
        <button className={`${styles.ghostBtn} ${styles.connectionActionButton}`} data-settings-refresh-models disabled={busy} onClick={onRefresh}>
          拉取模型
        </button>
        <button className={`${styles.ghostBtn} ${styles.connectionActionButton}`} disabled={busy || activeModelCache.length === 0} onClick={onOpenPanel}>
          选择模型
        </button>
      </div>

      {activeModelCache.length === 0 && selectedGroups.length === 0 ? (
        <p className={styles.modelsEmpty} data-models-empty>
          还没有拉取过模型。点「拉取模型」从上游取回全部可用模型，再点「选择模型」勾选要用的。
        </p>
      ) : selectedGroups.length === 0 ? (
        <p className={styles.modelsEmpty} data-models-none>
          上游有 {activeModelCache.length} 个模型，但还没勾选任何一个——画布的模型下拉只列这里选中的。
          点「选择模型」去挑。
        </p>
      ) : (
        <div key={activeGroup?.id ?? 'legacy'} className={styles.selectedGroups} data-model-group-content={activeGroup?.id ?? 'legacy'}>
          {selectedViewMode === 'category' ? (
            filteredCategoryGroups.length > 0 ? (
              filteredCategoryGroups.map((group) => (
                <div key={group.category} className={styles.selectedRow}>
                  <span className={styles.selectedLabel}>{group.label}模型</span>
                  <div className={styles.chips}>{group.models.map(renderChip)}</div>
                </div>
              ))
            ) : <p className={styles.modelsEmpty}>没有匹配的已选模型</p>
          ) : filteredVendorGroups.length > 0 ? (
            filteredVendorGroups.map((group) => (
              <div key={group.vendor} className={styles.selectedRow} data-selected-vendor-group={group.vendor}>
                <span className={styles.selectedVendorLabel}>
                  {group.vendor !== 'other' && <ModelIcon vendor={group.vendor} size={15} />}
                  <span>{group.label.split(' · ')[0] ?? group.label}</span>
                </span>
                <div className={styles.chips}>{group.models.map(renderChip)}</div>
              </div>
            ))
          ) : <p className={styles.modelsEmpty}>没有匹配的已选模型</p>}
        </div>
      )}

      {panelOpen && (
        <SettingsModelPickerPanel
          busy={busy}
          activeModelCacheCount={activeModelCache.length}
          draftCategory={draftCategory}
          draftChecked={draftChecked}
          draftList={draftList}
          displayNameOf={displayNameOf}
          onClosePanel={onClosePanel}
          onDraftCategoryChange={onDraftCategoryChange}
          onToggleDraft={onToggleDraft}
          onModelCategoryChange={onModelCategoryChange}
          onApplyDraft={onApplyDraft}
        />
      )}
    </section>
  )
}
