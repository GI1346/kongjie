import { useMemo, useRef, useState } from 'react'
import {
  CATEGORY_FILTERS,
  groupModelsByVendor,
  matchesModelSearch,
  type CategoryFilter,
} from '../../../domain/project/modelSelection'
import type { ModelVendorGroupKey } from '../../../domain/project/modelVendor'
import type { ModelCapability } from '../../../domain/shared/capability'
import { ModelIcon } from '../../../features/shared/modelIcon/ModelIcon'
import { SettingsModelPickerList } from './SettingsModelPickerList'
import { settingsPageStyles as styles } from './settingsPageStyles'

export interface SettingsModelPickerPanelProps {
  busy: boolean
  activeModelCache: readonly ModelCapability[]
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

const AUTO_COLLAPSE_THRESHOLD = 120
const shortVendorLabel = (label: string) => label.split(' · ')[0] ?? label

function defaultCollapsedFor(
  models: readonly ModelCapability[],
  checked: ReadonlySet<string>,
): ReadonlySet<ModelVendorGroupKey> {
  if (models.length <= AUTO_COLLAPSE_THRESHOLD) return new Set()
  const next = new Set<ModelVendorGroupKey>()
  groupModelsByVendor(models).forEach((bucket, index) => {
    if (!bucket.models.some((m) => checked.has(m.id)) && index > 0) next.add(bucket.vendor)
  })
  return next
}

export function SettingsModelPickerPanel({
  busy,
  activeModelCache,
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
  const [collapsedVendors, setCollapsedVendors] = useState<ReadonlySet<ModelVendorGroupKey>>(() =>
    defaultCollapsedFor(draftList, draftChecked),
  )
  const [groupLimits, setGroupLimits] = useState<ReadonlyMap<ModelVendorGroupKey, number>>(() => new Map())
  const scrollRef = useRef<HTMLDivElement>(null)

  const categoryCounts = useMemo(() => {
    const counts = new Map<CategoryFilter, number>([['all', activeModelCache.length]])
    for (const model of activeModelCache) counts.set(model.category, (counts.get(model.category) ?? 0) + 1)
    return counts
  }, [activeModelCache])

  const baseFiltered = useMemo(
    () =>
      draftList.filter((m) => {
        if (onlyChecked && !draftChecked.has(m.id)) return false
        return matchesModelSearch(m.id, searchQuery, displayNameOf(m.id))
      }),
    [displayNameOf, draftChecked, draftList, onlyChecked, searchQuery],
  )
  const vendorBuckets = useMemo(() => groupModelsByVendor(baseFiltered), [baseFiltered])
  const activeVendor =
    vendorFilter !== 'all' && vendorBuckets.some((b) => b.vendor === vendorFilter) ? vendorFilter : 'all'
  const visibleGroups = useMemo(
    () => (activeVendor === 'all' ? vendorBuckets : vendorBuckets.filter((b) => b.vendor === activeVendor)),
    [activeVendor, vendorBuckets],
  )
  const visibleCount = useMemo(() => visibleGroups.reduce((s, g) => s + g.models.length, 0), [visibleGroups])
  const totalCheckedInFiltered = useMemo(
    () => baseFiltered.filter((m) => draftChecked.has(m.id)).length,
    [baseFiltered, draftChecked],
  )
  const showRail = vendorBuckets.length > 1
  const singleGroup = activeVendor !== 'all' || visibleGroups.length === 1 ? visibleGroups[0] : undefined
  const singleCheckedCount = singleGroup ? singleGroup.models.filter((m) => draftChecked.has(m.id)).length : 0
  const singleAllChecked = Boolean(
    singleGroup && singleGroup.models.length > 0 && singleCheckedCount === singleGroup.models.length,
  )
  const collapsedVisibleCount = visibleGroups.filter((g) => collapsedVendors.has(g.vendor)).length

  const resetScrollTop = () => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }
  const toggleCollapsed = (vendor: ModelVendorGroupKey) => {
    setCollapsedVendors((prev) => {
      const next = new Set(prev)
      if (next.has(vendor)) next.delete(vendor)
      else next.add(vendor)
      return next
    })
  }
  const toggleGroupSelection = (models: readonly ModelCapability[], checked: boolean) => {
    for (const m of models) if (draftChecked.has(m.id) !== checked) onToggleDraft(m.id, checked)
  }
  const expandGroupLimit = (vendor: ModelVendorGroupKey, nextLimit: number) => {
    setGroupLimits((prev) => new Map(prev).set(vendor, nextLimit))
  }

  return (
    <div className={styles.panel} data-model-panel>
      <div className={styles.pickerTop}>
        <div className={styles.searchWrap}>
          <input
            type="text"
            className={styles.searchInput}
            data-model-search
            aria-label="搜索模型"
            placeholder={`搜索 ${activeModelCache.length} 个模型（ID、自定义名称或供应商，如 gpt-2.5 / gemini 2.5）…`}
            value={searchQuery}
            onChange={(e) => {
              const next = e.target.value
              setSearchQuery(next)
              if (next.trim()) setCollapsedVendors(new Set())
              resetScrollTop()
            }}
          />
          {searchQuery && (
            <button type="button" className={styles.searchClear} aria-label="清空搜索" onClick={() => { setSearchQuery(''); resetScrollTop() }}>
              ×
            </button>
          )}
        </div>
        <button
          type="button"
          className={onlyChecked ? `${styles.panelToolBtn} ${styles.panelToolBtnOn}` : styles.panelToolBtn}
          data-model-only-checked
          onClick={() => {
            const next = !onlyChecked
            setOnlyChecked(next)
            if (next) { setVendorFilter('all'); setCollapsedVendors(new Set()) }
            resetScrollTop()
          }}
        >
          仅看已选 ({draftChecked.size})
        </button>
        <button className={styles.panelCloseBtn} aria-label="关闭选择模型" onClick={onClosePanel}>×</button>
      </div>

      <div className={styles.pickerTabsRow}>
        <div className={styles.tabs}>
          {CATEGORY_FILTERS.map((cat) => (
            <button
              key={cat.value}
              type="button"
              className={cat.value === draftCategory ? `${styles.tab} ${styles.tabOn}` : styles.tab}
              data-model-tab={cat.value}
              onClick={() => { onDraftCategoryChange(cat.value); resetScrollTop() }}
            >
              <span>{cat.label}</span>
              <span className={styles.tabCount}>{categoryCounts.get(cat.value) ?? 0}</span>
            </button>
          ))}
        </div>
        <span className={styles.panelStat} data-model-match-stat>
          匹配 {visibleCount} / 共 {draftList.length} 个 · 已选 {draftChecked.size}
        </span>
      </div>

      <div className={showRail ? styles.pickerSplit : `${styles.pickerSplit} ${styles.pickerSplitSingle}`}>
        {showRail && (
          <nav className={styles.vendorRail} aria-label="供应商分组导航" data-model-vendor-strip>
            <button
              type="button"
              className={activeVendor === 'all' ? `${styles.vendorRailItem} ${styles.vendorRailItemOn}` : styles.vendorRailItem}
              data-model-vendor-pill="all"
              onClick={() => {
                setVendorFilter('all')
                if (!searchQuery.trim() && !onlyChecked) setCollapsedVendors(defaultCollapsedFor(baseFiltered, draftChecked))
                resetScrollTop()
              }}
            >
              <span className={styles.vendorRailName}>全部供应商</span>
              <span className={totalCheckedInFiltered > 0 ? `${styles.vendorRailBadge} ${styles.vendorRailBadgeOn}` : styles.vendorRailBadge}>
                {totalCheckedInFiltered > 0 ? `${totalCheckedInFiltered}/${baseFiltered.length}` : baseFiltered.length}
              </span>
            </button>
            <div className={styles.vendorRailDivider} />
            {vendorBuckets.map((bucket) => {
              const checkedCount = bucket.models.filter((m) => draftChecked.has(m.id)).length
              return (
                <button
                  key={bucket.vendor}
                  type="button"
                  className={activeVendor === bucket.vendor ? `${styles.vendorRailItem} ${styles.vendorRailItemOn}` : styles.vendorRailItem}
                  data-model-vendor-pill={bucket.vendor}
                  onClick={() => { setVendorFilter(bucket.vendor); resetScrollTop() }}
                >
                  {bucket.vendor !== 'other' && <ModelIcon vendor={bucket.vendor} size={15} />}
                  <span className={styles.vendorRailName}>{shortVendorLabel(bucket.label)}</span>
                  <span className={checkedCount > 0 ? `${styles.vendorRailBadge} ${styles.vendorRailBadgeOn}` : styles.vendorRailBadge}>
                    {checkedCount > 0 ? `${checkedCount}/${bucket.models.length}` : bucket.models.length}
                  </span>
                </button>
              )
            })}
          </nav>
        )}

        <div className={styles.modelsPane}>
          <div className={styles.paneStickyBar}>
            {singleGroup ? (
              <>
                <div className={styles.paneScope}>
                  {singleGroup.vendor !== 'other' && <ModelIcon vendor={singleGroup.vendor} size={16} />}
                  <span>{singleGroup.label}</span>
                  <span className={styles.paneScopeSub}>共 {singleGroup.models.length} 个 · 已选 {singleCheckedCount}</span>
                </div>
                <div className={styles.paneActions}>
                  <button type="button" className={styles.paneBtn} data-vendor-select-all={singleGroup.vendor} onClick={() => toggleGroupSelection(singleGroup.models, !singleAllChecked)}>
                    {singleAllChecked ? `取消当前 (${singleGroup.models.length})` : `全选当前 (${singleGroup.models.length})`}
                  </button>
                </div>
              </>
            ) : visibleGroups.length > 0 ? (
              <>
                <div className={styles.paneScope}>
                  <span>全部供应商</span>
                  <span className={styles.paneScopeSub}>
                    {visibleGroups.length} 组 · 共 {visibleCount} 个{collapsedVisibleCount > 0 ? ` · 已折叠 ${collapsedVisibleCount} 组` : ''}
                  </span>
                </div>
                <div className={styles.paneActions}>
                  <button type="button" className={styles.paneBtn} data-model-expand-all onClick={() => setCollapsedVendors(new Set())}>全部展开</button>
                  <button type="button" className={styles.paneBtn} data-model-collapse-all onClick={() => setCollapsedVendors(new Set(visibleGroups.map((g) => g.vendor)))}>全部折叠</button>
                </div>
              </>
            ) : (
              <div className={styles.paneScope}><span>无匹配结果</span></div>
            )}
          </div>

          <div ref={scrollRef} className={styles.modelsScroll} data-model-vendor-groups>
            <SettingsModelPickerList
              activeModelCacheCount={activeModelCache.length}
              visibleGroups={visibleGroups}
              singleGroup={singleGroup}
              draftChecked={draftChecked}
              collapsedVendors={collapsedVendors}
              groupLimits={groupLimits}
              searchQuery={searchQuery}
              displayNameOf={displayNameOf}
              onToggleDraft={onToggleDraft}
              onModelCategoryChange={onModelCategoryChange}
              onToggleCollapsed={toggleCollapsed}
              onToggleGroupSelection={toggleGroupSelection}
              onExpandGroupLimit={expandGroupLimit}
            />
          </div>
        </div>
      </div>

      <div className={styles.panelFoot}>
        <span className={styles.panelFootSummary}>已勾选 {draftChecked.size} 个模型</span>
        <div className={styles.panelFootBtns}>
          <button className={styles.ghostBtn} onClick={onClosePanel}>取消</button>
          <button className={styles.primary} disabled={busy} data-model-apply onClick={onApplyDraft}>应用到模型列表</button>
        </div>
      </div>
    </div>
  )
}
