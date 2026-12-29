import { useState } from 'react'
import { FIXED_PROMPTS, type PromptTemplate } from '../../../domain/canvas/layout/promptTemplates'
import { changeLibrary, readLibrary } from '../../../state/ui/promptLibrary'
import { ChevronLeft, Copy, Icon, Pencil, Plus, Trash2 } from '../../../ui/icon'
import s from './PromptLibrary.module.css'

interface Draft {
  before: PromptTemplate | null
  value: PromptTemplate
}

export interface LibraryActions {
  current: string
  insert: (text: string) => void
}

function loadRows() {
  try { return readLibrary() } catch { return null }
}

export function PromptLibrary({ current, insert, back }: LibraryActions & { back: () => void }) {
  const [mine, setMine] = useState(loadRows)
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState<Draft | null>(null)
  const [removing, setRemoving] = useState<PromptTemplate | null>(null)
  const [error, setError] = useState('')
  const open = (next: Draft | null) => {
    setError('')
    setRemoving(null)
    setDraft(next)
  }
  const save = (before: PromptTemplate | null, next: PromptTemplate | null) => {
    try {
      setMine(changeLibrary(before, next))
      setQuery('')
      open(null)
    } catch (e) {
      setError(e instanceof Error && !(e instanceof DOMException) && !(e instanceof SyntaxError)
        ? e.message : '保存失败，请检查本机存储空间或权限')
    }
  }
  const section = (items: readonly PromptTemplate[], fixed: boolean) => {
    const filter = query.trim().toLowerCase()
    const rows = items.filter(p => (p.name + '\n' + p.text).toLowerCase().includes(filter))
    if (!rows.length) return null
    return <section>
      <h4>{fixed ? '固定提示词' : '我的提示词'}</h4>
      {rows.map(p => (
        <div className={s.row} key={p.name}>
          {removing === p ? <>
            <span className={s.name}>删除「{p.name}」？</span>
            <button type="button" onClick={() => setRemoving(null)}>取消</button>
            <button type="button" className={s.danger} onClick={() => save(p, null)}>确认删除</button>
          </> : <>
            <button type="button" className={s.name} title={p.text} data-template={p.name}
              onClick={() => insert(p.text)}>{p.name}</button>
            {fixed
              ? <button type="button" title="查看并另存为自定义" aria-label={'另存为自定义 ' + p.name}
                  onClick={() => open({ before: null, value: { ...p, name: p.name + ' 副本' } })}>
                  <Icon icon={Copy} size="md" />
                </button>
              : <>
                  <button type="button" title="编辑" aria-label={'编辑 ' + p.name}
                    onClick={() => open({ before: p, value: p })}><Icon icon={Pencil} size="md" /></button>
                  <button type="button" title="删除" aria-label={'删除 ' + p.name}
                    onClick={() => { setRemoving(p); setError('') }}><Icon icon={Trash2} size="md" /></button>
                </>}
          </>}
        </div>
      ))}
    </section>
  }
  const custom = section(mine ?? [], false)
  const fixed = section(FIXED_PROMPTS, true)
  const update = (patch: Partial<PromptTemplate>) => {
    if (draft) open({ ...draft, value: { ...draft.value, ...patch } })
  }
  return (
    <div data-prompt-library className={s.library} onWheel={e => e.stopPropagation()}
      onKeyDown={e => {
        e.stopPropagation()
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          if (removing || draft) open(null)
          else back()
        }
      }}>
      <div className={s.bar}>
        <button type="button" aria-label="返回" onClick={() => draft ? open(null) : back()}>
          <Icon icon={ChevronLeft} size="md" />
        </button>
        <strong>{draft ? draft.before ? '编辑提示词' : '新增提示词' : '提示词库'}</strong>
        {!draft && <button type="button" disabled={!mine} className={s.primary}
          onClick={() => open({ before: null, value: { name: '', text: '' } })}>
          <Icon icon={Plus} size="md" />新增
        </button>}
      </div>
      {draft ? <>
        <input aria-label="提示词名称" placeholder="提示词名称" value={draft.value.name}
          onChange={e => update({ name: e.target.value })} />
        <textarea aria-label="提示词正文" placeholder="输入或粘贴提示词，可换行"
          value={draft.value.text} onChange={e => update({ text: e.target.value })} />
        <div className={s.bar}>
          <span>{draft.value.text.length} 字</span>
          <button type="button" onClick={() => open(null)}>取消</button>
          <button type="button" className={s.primary} disabled={!draft.value.name.trim() || !draft.value.text.trim()}
            onClick={() => save(draft.before, draft.value)}>保存</button>
        </div>
      </> : <>
        <input type="search" aria-label="搜索提示词" placeholder="搜索名称或正文" value={query}
          onChange={e => { setQuery(e.target.value); setRemoving(null) }} />
        <div className={s.list} key={query}>
          {custom}{fixed}
          {!custom && !fixed && <p>没有匹配的提示词</p>}
        </div>
        <div className={s.bar}>
          <span>{current.trim() ? '点击名称换行追加' : '点击名称填入提示词'}</span>
          <button type="button" disabled={!mine || !current.trim()}
            onClick={() => open({ before: null, value: { name: '', text: current } })}>保存当前提示词</button>
        </div>
      </>}
      {(error || !mine) && <div role="alert" className={s.danger}>{error || '本机提示词库读取失败，暂时无法保存'}</div>}
    </div>
  )
}
