import { Fragment, useMemo, useState, type ReactNode } from 'react'
import {
  CATEGORY_FILTERS,
  groupModelsByVendor,
  matchesModelSearch,
  type CategoryFilter,
} from '../../../domain/project/modelSelection'
import type { ModelVendorGroupKey } from '../../../domain/project/modelVendor'
import type { ModelCapability } from '../../../domain/shared/capability'
import { ChoicePicker } from '../../../features/shared/choicePicker/ChoicePicker'
import { ModelIcon } from '../../../features/shared/modelIcon/ModelIcon'
import { modelDisplayOption } from '../../../features/shared/choicePicker/optionSearch'
import { settingsPageStyles as styles } from './settingsPageStyles'

export interface SettingsModelPickerPanelProps {
  busy: boolean
  activeModelCacheCount: number
  draftCategory: CategoryFilter
  draftChecked: ReadonlySet<string>
  draftList: ModelCapability[]
  displayNameOf: (id: string) => string
  onClosePanel: () => void
  onDraftCategoryChange: (category: CategoryFilter) => void
  onToggleDraft: (modelId: string, checked: boolean) => void
  onModelCategoryChange: (modelId: string, category: ModelCapability['category']) => void
  onApplyDraft: () => void
}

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

const shortVendorLabel = (label: string) => label.split(' · ')[0] ?? label

export function SettingsModelPickerPanel({
  busy,
  activeModelCacheCount,
  draftCategory,
  draftChecked,
  draftList,
  displayNameOf,
  onClosePanel,
  onDraftCategoryChange,
  onToggleDraft,
  onModelCategoryChange,
  onApplyDraft,
}: SettingsModelPickerPanelProps) {
  const [searchQuery, setSearchQuery] = useState('')
  const [vendorFilter, setVendorFilter] = useState<'all' | ModelVendorGroupKey>('all')
  const [onlyChecked, setOnlyChecked] = useState(false)
  const [collapsedVendors, setCollapsedVendors] = useState<ReadonlySet<ModelVendorGroupKey>>(
    () => new Set(),
  )

  const baseFiltered = useMemo(
    () =>
      draftList.filter((model) => {
        if (onlyChecked && !draftChecked.has(model.id)) return false
        return matchesModelSearch(model.id, searchQuery, displayNameOf(model.id))
      }),
    [displayNameOf, draftChecked, draftList, onlyChecked, searchQuery],
  )
  const vendorBuckets = useMemo(() => groupModelsByVendor(baseFiltered), [baseFiltered])
  const activeVendor =
    vendorFilter !== 'all' && vendorBuckets.some((bucket) => bucket.vendor === vendorFilter)
      ? vendorFilter
      : 'all'
  const visibleGroups = useMemo(
    () =>
      activeVendor === 'all'
        ? vendorBuckets
        : vendorBuckets.filter((bucket) => bucket.vendor === activeVendor),
    [activeVendor, vendorBuckets],
  )
  const visibleCount = useMemo(
    () => visibleGroups.reduce((sum, group) => sum + group.models.length, 0),
    [visibleGroups],
  )
  const forceExpand = Boolean(searchQuery.trim() || activeVendor !== 'all' || onlyChecked)

  const toggleCollapsed = (vendor: ModelVendorGroupKey) => {
    setCollapsedVendors((prev) => {
      const next = new Set(prev)
      if (next.has(vendor)) next.delete(vendor)
      else next.add(vendor)
      return next
    })
  }
  const toggleGroupSelection = (models: readonly ModelCapability[], checked: boolean) => {
    for (const model of models) {
      if (draftChecked.has(model.id) !== checked) onToggleDraft(model.id, checked)
    }
  }

  return (
    <div className={styles.panel} data-model-panel>
      <div className={styles.panelHead}>
        <div className={styles.panelHeadLeft}>
          <span className={styles.panelTitle}>选择模型</span>
          <span className={styles.panelStat} data-model-match-stat>
            匹配 {visibleCount} / 共 {draftList.length} 个 · 已选 {draftChecked.size}
          </span>
        </div>
        <div className={styles.panelHeadActions}>
          <button
            type="button"
            className={onlyChecked ? `${styles.panelToolBtn} ${styles.panelToolBtnOn}` : styles.panelToolBtn}
            data-model-only-checked
            onClick={() => setOnlyChecked((v) => !v)}
          >
            仅看已选
          </button>
          <button type="button" className={styles.panelToolBtn} onClick={() => setCollapsedVendors(new Set())}>
            全部展开
          </button>
          <button
            type="button"
            className={styles.panelToolBtn}
            onClick={() => setCollapsedVendors(new Set(vendorBuckets.map((bucket) => bucket.vendor)))}
          >
            全部折叠
          </button>
          <button className={styles.chipX} aria-label="关闭选择模型" onClick={onClosePanel}>×</button>
        </div>
      </div>

      <div className={styles.panelSearchRow}>
        <div className={styles.searchWrap}>
          <input
            type="text"
            className={styles.searchInput}
            data-model-search
            aria-label="搜索模型"
            placeholder="搜索模型 ID、自定义名称或供应商，如 gpt-2.5 / gemini 2.5 / claude…"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
          />
          {searchQuery && (
            <button type="button" className={styles.searchClear} aria-label="清空搜索" onClick={() => setSearchQuery('')}>
              ×
            </button>
          )}
        </div>
        <div className={styles.tabs}>
          {CATEGORY_FILTERS.map((category) => (
            <button
              key={category.value}
              className={category.value === draftCategory ? `${styles.tab} ${styles.tabOn}` : styles.tab}
              data-model-tab={category.value}
              onClick={() => onDraftCategoryChange(category.value)}
            >
              {category.label}
            </button>
          ))}
        </div>
      </div>

      {vendorBuckets.length > 1 && (
        <div className={styles.vendorStrip} data-model-vendor-strip>
          <button
            type="button"
            className={activeVendor === 'all' ? `${styles.vendorPill} ${styles.vendorPillOn}` : styles.vendorPill}
            data-model-vendor-pill="all"
            onClick={() => setVendorFilter('all')}
          >
            <span>全部供应商</span>
            <span className={styles.vendorPillCount}>{baseFiltered.length}</span>
          </button>
          {vendorBuckets.map((bucket) => (
            <button
              key={bucket.vendor}
              type="button"
              className={activeVendor === bucket.vendor ? `${styles.vendorPill} ${styles.vendorPillOn}` : styles.vendorPill}
              data-model-vendor-pill={bucket.vendor}
              onClick={() => setVendorFilter(bucket.vendor)}
            >
              {bucket.vendor !== 'other' && <ModelIcon vendor={bucket.vendor} size={15} />}
              <span>{shortVendorLabel(bucket.label)}</span>
              <span className={styles.vendorPillCount}>{bucket.models.length}</span>
            </button>
          ))}
        </div>
      )}

      <div className={styles.vendorGroupsList} data-model-vendor-groups>
        {visibleGroups.map((group) => {
          const checkedCount = group.models.filter((m) => draftChecked.has(m.id)).length
          const allChecked = checkedCount === group.models.length && group.models.length > 0
          const collapsed = !forceExpand && collapsedVendors.has(group.vendor)
          return (
            <div key={group.vendor} className={styles.vendorGroup} data-model-vendor-group={group.vendor}>
              <div className={styles.vendorGroupHead}>
                <button
                  type="button"
                  className={styles.vendorGroupToggle}
                  aria-expanded={!collapsed}
                  onClick={() => toggleCollapsed(group.vendor)}
                >
                  <span className={styles.vendorChevron}>{collapsed ? '▸' : '▾'}</span>
                  {group.vendor !== 'other' && <ModelIcon vendor={group.vendor} size={16} />}
                  <span className={styles.vendorGroupName}>{group.label}</span>
                  <span className={styles.vendorGroupStat}>已选 {checkedCount} / {group.models.length}</span>
                </button>
                <button
                  type="button"
                  className={styles.vendorGroupSelectBtn}
                  data-vendor-select-all={group.vendor}
                  onClick={() => toggleGroupSelection(group.models, !allChecked)}
                >
                  {allChecked ? '取消本组' : '全选本组'}
                </button>
              </div>
              {!collapsed && (
                <ul className={styles.optionList}>
                  {group.models.map((model) => {
                    const display = displayNameOf(model.id)
                    const hasCustom = display !== model.id
                    return (
                      <li key={model.id}>
                        <label className={styles.option} data-model-option={model.id}>
                          <input
                            type="checkbox"
                            checked={draftChecked.has(model.id)}
                            onChange={(event) => onToggleDraft(model.id, event.target.checked)}
                          />
                          <span className={styles.optionName} title={modelDisplayOption(model.id, displayNameOf).title}>
                            {highlightMatch(display, searchQuery)}
                            {hasCustom && <span className={styles.optionRawId}>{highlightMatch(model.id, searchQuery)}</span>}
                          </span>
                          <ChoicePicker
                            name={`model-category-${model.id}`}
                            value={model.category}
                            ariaLabel={`${model.id} 的模型分类`}
                            compact
                            className={styles.categorySelect}
                            options={CATEGORY_FILTERS.filter((item) => item.value !== 'all').map((item) => ({
                              value: item.value,
                              label: item.label,
                            }))}
                            onChange={(next) => onModelCategoryChange(model.id, next as ModelCapability['category'])}
                          />
                        </label>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )
        })}
        {visibleGroups.length === 0 && (
          <div className={styles.optionEmpty}>
            {activeModelCacheCount === 0 ? '没有可选的模型，先「拉取模型」' : '没有匹配的模型'}
          </div>
        )}
      </div>

      <div className={styles.panelFoot}>
        <button className={styles.ghostBtn} onClick={onClosePanel}>取消</button>
        <button className={styles.primary} disabled={busy} data-model-apply onClick={onApplyDraft}>
          应用到模型列表
        </button>
      </div>
    </div>
  )
}
