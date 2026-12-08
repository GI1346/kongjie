import { Fragment, type ReactNode } from 'react'
import { CATEGORY_FILTERS, type ModelVendorGroup } from '../../../domain/project/modelSelection'
import type { ModelVendorGroupKey } from '../../../domain/project/modelVendor'
import type { ModelCapability } from '../../../domain/shared/capability'
import { ChoicePicker } from '../../../features/shared/choicePicker/ChoicePicker'
import { modelDisplayOption } from '../../../features/shared/choicePicker/optionSearch'
import { ModelIcon } from '../../../features/shared/modelIcon/ModelIcon'
import { settingsPageStyles as styles } from './settingsPageStyles'

const GROUP_INITIAL_LIMIT = 80
const GROUP_EXPAND_STEP = 150
const CATEGORY_PICKER_OPTIONS = CATEGORY_FILTERS.filter((c) => c.value !== 'all').map((c) => ({
  value: c.value,
  label: c.label,
}))

function highlightMatch(text: string, query: string): ReactNode {
  const tokens = query.trim().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return text
  const escaped = tokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const parts = text.split(new RegExp(`(${escaped.join('|')})`, 'ig'))
  if (parts.length <= 1) return text
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className={styles.searchMark}>{part}</mark>
    ) : (
      <Fragment key={idx}>{part}</Fragment>
    ),
  )
}

export interface SettingsModelPickerListProps {
  activeModelCacheCount: number
  visibleGroups: readonly ModelVendorGroup<ModelCapability>[]
  singleGroup: ModelVendorGroup<ModelCapability> | undefined
  draftChecked: ReadonlySet<string>
  collapsedVendors: ReadonlySet<ModelVendorGroupKey>
  groupLimits: ReadonlyMap<ModelVendorGroupKey, number>
  searchQuery: string
  displayNameOf: (id: string) => string
  onToggleDraft: (modelId: string, checked: boolean) => void
  onModelCategoryChange: (modelId: string, category: ModelCapability['category']) => void
  onToggleCollapsed: (vendor: ModelVendorGroupKey) => void
  onToggleGroupSelection: (models: readonly ModelCapability[], checked: boolean) => void
  onExpandGroupLimit: (vendor: ModelVendorGroupKey, nextLimit: number) => void
}

export function SettingsModelPickerList({
  activeModelCacheCount,
  visibleGroups,
  singleGroup,
  draftChecked,
  collapsedVendors,
  groupLimits,
  searchQuery,
  displayNameOf,
  onToggleDraft,
  onModelCategoryChange,
  onToggleCollapsed,
  onToggleGroupSelection,
  onExpandGroupLimit,
}: SettingsModelPickerListProps) {
  const renderRows = (vendor: ModelVendorGroupKey, models: readonly ModelCapability[], flat: boolean) => {
    const limit = groupLimits.get(vendor) ?? GROUP_INITIAL_LIMIT
    const visibleModels = models.length > limit ? models.slice(0, limit) : models
    const remain = models.length - visibleModels.length
    return (
      <ul className={flat ? `${styles.optionList} ${styles.optionListFlat}` : styles.optionList}>
        {visibleModels.map((model) => {
          const checked = draftChecked.has(model.id)
          const display = displayNameOf(model.id)
          const hasCustom = display !== model.id
          return (
            <li key={model.id}>
              <div
                className={checked ? `${styles.option} ${styles.optionChecked}` : styles.option}
                data-model-option={model.id}
              >
                <label className={styles.optionLabel}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => onToggleDraft(model.id, e.target.checked)}
                  />
                  <span className={styles.optionName} title={modelDisplayOption(model.id, displayNameOf).title}>
                    <span className={styles.optionDisplayText}>{highlightMatch(display, searchQuery)}</span>
                    {hasCustom && <span className={styles.optionRawId}>{highlightMatch(model.id, searchQuery)}</span>}
                  </span>
                </label>
                <ChoicePicker
                  name={`model-category-${model.id}`}
                  value={model.category}
                  ariaLabel={`${model.id} 的模型分类`}
                  compact
                  alignEnd
                  className={styles.categorySelect}
                  options={CATEGORY_PICKER_OPTIONS}
                  onChange={(next) => onModelCategoryChange(model.id, next as ModelCapability['category'])}
                />
              </div>
            </li>
          )
        })}
        {remain > 0 && (
          <li className={styles.showMoreRow}>
            <button
              type="button"
              className={styles.showMoreBtn}
              data-vendor-show-more={vendor}
              onClick={() => onExpandGroupLimit(vendor, limit + GROUP_EXPAND_STEP)}
            >
              显示更多（本组还有 {remain} 个模型）
            </button>
            <button
              type="button"
              className={styles.showMoreAllBtn}
              data-vendor-show-all={vendor}
              onClick={() => onExpandGroupLimit(vendor, models.length)}
            >
              展开全部
            </button>
          </li>
        )}
      </ul>
    )
  }

  if (singleGroup) {
    return (
      <div data-model-vendor-group={singleGroup.vendor}>
        {renderRows(singleGroup.vendor, singleGroup.models, true)}
      </div>
    )
  }

  if (visibleGroups.length === 0) {
    return (
      <div className={styles.optionEmpty}>
        {activeModelCacheCount === 0
          ? '没有可选的模型，先「拉取模型」'
          : '没有匹配的模型，试试切换分类或清空搜索词'}
      </div>
    )
  }

  return (
    <>
      {visibleGroups.map((group) => {
        const checkedCount = group.models.filter((m) => draftChecked.has(m.id)).length
        const allChecked = checkedCount === group.models.length && group.models.length > 0
        const collapsed = collapsedVendors.has(group.vendor)
        return (
          <div
            key={group.vendor}
            className={styles.vendorGroup}
            data-model-vendor-group={group.vendor}
            data-collapsed={collapsed ? 'true' : 'false'}
          >
            <div className={collapsed ? `${styles.vendorGroupHead} ${styles.vendorGroupHeadCollapsed}` : styles.vendorGroupHead}>
              <button
                type="button"
                className={styles.vendorGroupToggle}
                aria-expanded={!collapsed}
                data-vendor-toggle={group.vendor}
                onClick={() => onToggleCollapsed(group.vendor)}
              >
                <span className={styles.vendorChevron}>{collapsed ? '▸' : '▾'}</span>
                {group.vendor !== 'other' && <ModelIcon vendor={group.vendor} size={16} />}
                <span className={styles.vendorGroupName}>{group.label}</span>
                <span className={checkedCount > 0 ? `${styles.vendorGroupStat} ${styles.vendorGroupStatOn}` : styles.vendorGroupStat}>
                  已选 {checkedCount} / {group.models.length}
                </span>
              </button>
              <button
                type="button"
                className={styles.vendorGroupSelectBtn}
                data-vendor-select-all={group.vendor}
                onClick={() => onToggleGroupSelection(group.models, !allChecked)}
              >
                {allChecked ? '取消本组' : '全选本组'}
              </button>
            </div>
            {!collapsed && renderRows(group.vendor, group.models, false)}
          </div>
        )
      })}
    </>
  )
}
