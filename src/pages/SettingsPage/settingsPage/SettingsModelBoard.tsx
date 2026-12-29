import { useState } from 'react'
import { groupModelsByVendor, matchesModelSearch, MODEL_CATEGORIES, type ModelCategory } from '../../../domain/project/modelSelection'
import { ChoicePicker } from '../../../features/shared/choicePicker/ChoicePicker'
import { ModelIcon } from '../../../features/shared/modelIcon/ModelIcon'
import { SettingsModelDisplayName } from './SettingsModelDisplayName'
import type { SettingsModelsViewProps } from './SettingsModelsView'
import { settingsPageStyles as styles } from './settingsPageStyles'

const modalities = ['chat', 'image', 'video', 'audio'] as const
const labels = { chat: '文本', image: '图片', video: '视频', audio: '音频', unknown: '未分类' }
const initialLimit = 16
type Row = { id: string; category: ModelCategory }
type Props = SettingsModelsViewProps & { displayNameOf: (id: string) => string }

export function SettingsModelBoard(props: Props) {
  const { activeModelCache, selectedGroups, busy, inlineDraft, draftChecked, displayNameOf } = props
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<ModelCategory | 'all'>('all')
  const [expanded, setExpanded] = useState<Partial<Record<ModelCategory, boolean>>>({})
  // 缓存里暂时消失的已选模型也要可见。按已保存的顺序排在前面，勾选时行位置不跳动。
  const rows = new Map<string, Row>()
  for (const group of selectedGroups) {
    for (const { id } of group.models) rows.set(id, { id, category: group.category as ModelCategory })
  }
  const saved = new Set(rows.keys())
  for (const model of activeModelCache) rows.set(model.id, model)
  const checked = inlineDraft ? draftChecked : saved
  const all = Array.from(rows.values())
  const tabs: ModelCategory[] = [...modalities]
  if (all.some(m => m.category === 'unknown')) tabs.push('unknown')
  const visible = mode === 'all' || !tabs.includes(mode) ? modalities : [mode]
  const count = (list: Row[]) => list.filter(m => checked.has(m.id)).length + '/' + list.length

  function cell(category: ModelCategory) {
    const list = all.filter(m => m.category === category && matchesModelSearch(m.id, query.trim(), displayNameOf(m.id)))
    const open = expanded[category]
    const groups = groupModelsByVendor(open ? list : list.slice(0, initialLimit))
    return (
      <section key={category} className={styles.boardCell} data-board-cell={category}>
        <header><strong>{labels[category]}</strong><span>{count(list)}</span></header>
        <div className={styles.boardScroll} key={query} tabIndex={0} aria-label={labels[category] + '模型'}>
          {!list.length && <p className={styles.modelsEmpty}>{query ? '没有匹配的模型' : '暂无模型'}</p>}
          {groups.map(group => (
            <div key={group.vendor} data-board-vendor={group.vendor}>
              <div className={styles.boardVendor}>{group.label.split(' · ')[0]}</div>
              {group.models.map(({ id }) => (
                <div className={styles.boardModel} key={id} data-model-chip data-model-id={id} title={id}
                  onClick={event => {
                    // 分类弹层与改名控件也在行内，交给各自的处理器，复选框只走 onChange。
                    if ((event.target as Element).closest('button, input, [data-choice-picker]')) {
                      event.stopPropagation()
                      return
                    }
                    if (!busy) props.onToggleDraft(id, !checked.has(id))
                  }}
                >
                  {group.vendor !== 'other' ? <ModelIcon vendor={group.vendor} size={15} /> : <span>·</span>}
                  <SettingsModelDisplayName id={id} label={displayNameOf(id)} onSave={props.onSaveModelDisplayName} />
                  {saved.has(id) !== checked.has(id) && <small title="待保存">待保存</small>}
                  <ChoicePicker name={'model-category-' + id} value={category} ariaLabel={id + ' 的模型分类'}
                    compact alignEnd options={MODEL_CATEGORIES} disabled={busy}
                    onChange={next => props.onModelCategoryChange(id, next as ModelCategory)} />
                  <input type="checkbox" checked={checked.has(id)} aria-label={'选择 ' + id}
                    disabled={busy} onChange={event => props.onToggleDraft(id, event.target.checked)} />
                </div>
              ))}
            </div>
          ))}
          {list.length > initialLimit && <button className={styles.moreModels} aria-expanded={!!open}
            onClick={() => setExpanded(prev => ({ ...prev, [category]: !open }))}>
            {open ? '收起模型 ▲' : '更多模型 (' + (list.length - initialLimit) + ') ▼'}
          </button>}
        </div>
      </section>
    )
  }

  return (
    <>
      <div className={styles.boardHead}>
        <strong>模型拉取</strong><span>已选 {count(all)}</span>
        {props.keyTabs}
        <input className={styles.selectedSearch} type="search" aria-label="搜索模型" placeholder="搜索名称或模型 ID"
          value={query} onChange={event => setQuery(event.target.value)} />
        <button className={styles.ghostBtn} disabled={busy} data-settings-refresh-models onClick={props.onRefresh}>
          {activeModelCache.length ? '刷新' : '拉取模型'}
        </button>
      </div>
      <div className={styles.boardFilters}>
        <button aria-pressed={visible.length > 1} onClick={() => setMode('all')}>全部模态</button>
        {tabs.map(category => <button key={category} data-board-tab={category} aria-pressed={mode === category}
          onClick={() => setMode(category)}>{labels[category]} {count(all.filter(m => m.category === category))}</button>)}
        <span>{inlineDraft ? '未保存' : '已选 ' + saved.size}</span>
        <button disabled={busy || !rows.size} title="管理已选模型与按厂商批量筛选" onClick={props.onOpenPanel}>高级筛选</button>
        {inlineDraft && <button disabled={busy} onClick={props.onClosePanel}>取消</button>}
        <button data-board-save disabled={busy || !inlineDraft} onClick={props.onApplyDraft}>保存选择</button>
      </div>
      <div className={styles.boardGrid} data-single={visible.length === 1}>{visible.map(cell)}</div>
    </>
  )
}
