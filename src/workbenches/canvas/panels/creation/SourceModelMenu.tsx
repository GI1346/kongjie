import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { useModelDisplayName } from '../../../../app/providers/ChannelStoreProvider'
import { matchesChoiceQuery, modelDisplayOption } from '../../../../features/shared/choicePicker/optionSearch'
import type { GenerationSource } from '../../../../domain/canvas/model/generationSource'
import type { PresetVendor } from '../../../../domain/project/modelVendor'
import { ChannelIcon } from '../../../../features/shared/channelIcon/ChannelIcon'
import { ModelIcon } from '../../../../features/shared/modelIcon/ModelIcon'
import { ChevronDown, ChevronRight, Icon, Lock, Search, Settings } from '../../../../ui/icon'
import { ParamPicker } from '../ParamPicker'
import picker from '../ParamPicker.module.css'
import styles from './SourceModelMenu.module.css'
import {
  cliStatusText,
  type SourceSettingsAction,
  type SourceMenuIcon,
  type SourceMenuRow,
  type SourceMenuTab,
} from './sourceMenuModel'

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** 创作面板模型菜单（紧凑两栏：工作流 / CLI / API ↓ 各中转站树形结构 + 右栏单行搜索与中转站小胶囊）。 */
export interface SourceModelMenuProps {
  name?: string
  size?: 'panel' | 'compact'
  tabs: SourceMenuTab[]
  ariaLabel?: string
  source: GenerationSource
  /** 左侧精准选中标签 id（例如 `api:<channelId>`）；不传时回落 `source`。 */
  activeTabId?: string
  selected: Partial<Record<GenerationSource, string>>
  selectedValues?: ReadonlySet<string>
  label: string
  /** 当前 API 模型所属中转站名（用于触发胶囊紧凑角标与悬停提示） */
  providerLabel?: string
  modelId?: string
  icon?: ReactNode
  iconFor: (icon: SourceMenuIcon) => ReactNode
  open: boolean
  onToggle: () => void
  onClose: () => void
  onPick: (row: SourceMenuRow) => void
  onSettings: (action: SourceSettingsAction) => void
  disabled?: boolean
}

const tabKeyOf = (tab: SourceMenuTab): string => tab.id ?? tab.source

export function SourceModelMenu(props: SourceModelMenuProps) {
  const { tabs, source, open } = props
  const displayNameOf = useModelDisplayName()
  const current = props.modelId ? modelDisplayOption(props.modelId, displayNameOf) : undefined
  const preferredKey = props.activeTabId ?? source
  const [active, setActive] = useState<string>(preferredKey)
  const [apiExpanded, setApiExpanded] = useState(true)
  const [query, setQuery] = useState('')

  const hasApiProviders = useMemo(
    () => tabs.some((item) => item.treeRole === 'api-provider'),
    [tabs],
  )

  useIsoLayoutEffect(() => {
    if (open) {
      setActive(preferredKey)
      setQuery('')
      if (preferredKey.startsWith('api:')) setApiExpanded(true)
    }
  }, [open, preferredKey])

  const visibleTabs = useMemo(
    () => tabs.filter((item) => item.treeRole !== 'api-provider' || apiExpanded),
    [tabs, apiExpanded],
  )

  const tab = tabs.find((item) => tabKeyOf(item) === active) ?? tabs[0]!
  const trimmed = query.trim().toLowerCase()
  const groups = useMemo(() => {
    if (!trimmed) return tab.groups
    return tab.groups
      .map((group) => ({
        ...group,
        rows: group.rows.filter((row) =>
          matchesChoiceQuery(
            trimmed,
            row.label,
            row.hint,
            row.providerBadge ?? '',
            row.pick.model,
            displayNameOf(row.pick.model),
          ),
        ),
      }))
      .filter((group) => group.rows.length > 0)
  }, [displayNameOf, tab.groups, trimmed])

  const selectTab = (item: SourceMenuTab) => {
    const key = tabKeyOf(item)
    if (item.treeRole === 'api-root' && hasApiProviders && key === active) {
      setApiExpanded((prev) => !prev)
      return
    }
    setActive(key)
    setQuery('')
  }
  const pick = (row: SourceMenuRow) => {
    props.onPick(row)
    props.onClose()
  }
  const openSettings = (action: SourceSettingsAction) => {
    props.onClose()
    props.onSettings(action)
  }

  const searchPlaceholder = tab.searchPlaceholder ?? `搜索 ${tab.label}…`
  const footerSettings = { label: '模型设置', action: 'channels' as const }

  const body = (
    <div
      className={props.size === 'compact' ? `${styles.menu} ${styles.menuCompact}` : styles.menu}
      data-source-menu={active}
    >
      <div className={styles.tabs}>
        <div
          className={styles.tabList + ' nowheel'}
          data-wheel-owner="1"
          onWheel={(e) => e.stopPropagation()}
          role="tablist"
          aria-label="生成来源"
          aria-orientation="vertical"
        >
          {visibleTabs.map((item) => {
            const key = tabKeyOf(item)
            const isProvider = item.treeRole === 'api-provider'
            const isApiRoot = item.treeRole === 'api-root'
            const btnClass = [
              styles.tab,
              isProvider ? styles.providerTab : '',
              key === active ? styles.tabOn : '',
            ]
              .filter(Boolean)
              .join(' ')
            const button = (
              <button
                type="button"
                role="tab"
                aria-selected={key === active}
                aria-expanded={isApiRoot && hasApiProviders ? apiExpanded : undefined}
                className={btnClass}
                data-source-tab={key}
                data-source-provider={isProvider ? 'true' : undefined}
                data-source-tab-locked={item.locked ? 'true' : undefined}
                disabled={Boolean(item.locked)}
                title={item.locked ?? item.label}
                onClick={() => selectTab(item)}
              >
                <span className={styles.tabLead}>
                  {isApiRoot && hasApiProviders ? (
                    <span className={styles.treeChevron} aria-hidden="true">
                      <Icon icon={apiExpanded ? ChevronDown : ChevronRight} px={13} />
                    </span>
                  ) : null}
                  {isProvider ? <span className={styles.providerDot} aria-hidden="true" /> : null}
                  <span className={styles.tabLabel}>{item.label}</span>
                </span>
                {item.locked ? <Icon icon={Lock} px={13} /> : <span className={styles.count}>{item.count}</span>}
              </button>
            )
            return (
              <span key={key}>
                {item.dividerBefore ? <div className={styles.tabDivider} role="separator" aria-hidden="true" /> : null}
                {isProvider ? <div className={styles.providerBranch}>{button}</div> : button}
              </span>
            )
          })}
        </div>
        <div className={styles.railFooter}>
          <button
            type="button"
            className={`${styles.tab} ${styles.settings}`}
            data-source-settings={footerSettings.action}
            aria-label={footerSettings.label}
            title={footerSettings.label}
            onClick={() => openSettings(footerSettings.action)}
          >
            <Icon icon={Settings} px={14} />
            <span className={styles.settingsText}>{footerSettings.label}</span>
          </button>
        </div>
      </div>

      <div className={styles.content}>
        {tab.count > 0 && (
          <div className={styles.searchWrap}>
            <span className={styles.searchIcon} aria-hidden="true">
              <Icon icon={Search} px={14} />
            </span>
            <input
              type="text"
              className={styles.searchInput}
              data-source-search
              value={query}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              onChange={(event) => setQuery(event.target.value)}
            />
            {query && (
              <button type="button" className={styles.searchClear} aria-label="清空搜索" onClick={() => setQuery('')}>
                ×
              </button>
            )}
          </div>
        )}
        <div key={active} className={styles.contentBody}>
          {tab.count === 0 ? (
            <div className={styles.empty} data-source-empty={tab.source}>
              <span>{tab.empty}</span>
              <button
                type="button"
                className={styles.emptyGo}
                data-source-empty-go={tab.settings.action}
                onClick={() => openSettings(tab.settings.action)}
              >
                去设置
              </button>
            </div>
          ) : groups.length === 0 ? (
            <div className={styles.empty} data-source-search-empty>
              <span>没有匹配的 {tab.label} 项</span>
              <button type="button" className={styles.emptyGo} onClick={() => setQuery('')}>
                清空搜索
              </button>
            </div>
          ) : (
            <div className={styles.groups + ' nowheel'} data-wheel-owner="1" onWheel={(e) => e.stopPropagation()}>
              {groups.map((group) => (
                <div key={group.label || 'all'} className={styles.group} data-source-group={group.label}>
                  {group.label ? <span className={picker.sectionTitle}>{group.label}</span> : null}
                  {group.rows.map((row) => {
                    const { label, title } =
                      row.pick.source === 'api'
                        ? modelDisplayOption(row.pick.model, displayNameOf)
                        : { label: row.label, title: row.title ?? row.pick.model }
                    const selectedKey = props.selected[tab.source]
                    const on = props.selectedValues
                      ? props.selectedValues.has(row.pick.model)
                      : selectedKey === row.value ||
                        (row.pick.source === 'api' && selectedKey === `api::${row.pick.model}`)
                    const fullTitle =
                      row.providerBadge ? `${row.providerBadge} · ${title}` : title
                    return (
                      <button
                        key={row.value}
                        type="button"
                        role="option"
                        aria-selected={on}
                        className={[
                          picker.row,
                          on ? picker.rowOn : '',
                          row.status === 'missing' ? styles.rowMissing : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        data-source-option={row.value}
                        disabled={row.disabled}
                        title={fullTitle}
                        onClick={() => pick(row)}
                      >
                        <span className={picker.rowIcon}>{props.iconFor(row.icon)}</span>
                        {row.hint ? (
                          <span className={picker.rowBody}>
                            <span className={`${picker.rowText} ${styles.modelLabel}`}>{label}</span>
                            <span className={picker.rowHint}>{row.hint}</span>
                          </span>
                        ) : (
                          <span className={`${picker.rowText} ${styles.modelLabel}`}>{label}</span>
                        )}
                        {row.providerBadge ? (
                          <span className={styles.providerBadge} data-source-provider-badge>
                            {row.providerBadge}
                          </span>
                        ) : null}
                        {row.status ? (
                          <span className={styles.status} data-cli-status={row.status}>
                            <span className={styles.dot} aria-hidden="true" />
                            {cliStatusText(row.status)}
                          </span>
                        ) : on ? (
                          <span className={picker.check} aria-hidden="true">
                            ✓
                          </span>
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )

  const triggerLabel = current?.label ?? props.label
  const triggerTitle =
    props.providerLabel && triggerLabel
      ? `${props.providerLabel} · ${current?.title ?? triggerLabel}`
      : current?.title

  return (
    <ParamPicker
      name={props.name ?? 'model'}
      size={props.size}
      ariaLabel={props.ariaLabel ?? '模型与来源'}
      label={triggerLabel}
      triggerBadge={props.providerLabel}
      triggerTitle={triggerTitle}
      fitViewport
      triggerIcon={props.icon}
      body={body}
      open={open}
      onToggle={props.onToggle}
      onClose={props.onClose}
      disabled={props.disabled === true}
    />
  )
}

export function channelIconFor(protocol: string): ReactNode {
  return <ChannelIcon protocol={protocol} size={18} />
}

export function vendorIconFor(vendor: PresetVendor): ReactNode {
  return <ModelIcon vendor={vendor} size={18} />
}
