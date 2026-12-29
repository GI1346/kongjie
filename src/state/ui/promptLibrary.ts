import { FIXED_PROMPTS, type PromptTemplate } from '../../domain/canvas/layout/promptTemplates'

const key = 'kongjie:promptLibrary:v1'
type StoragePort = Pick<Storage, 'getItem' | 'setItem'>

export function readLibrary(storage: StoragePort = window.localStorage): PromptTemplate[] {
  const rows: unknown = JSON.parse(storage.getItem(key) ?? '[]')
  if (!Array.isArray(rows) || !rows.every(row =>
    typeof row?.name === 'string' && row.name.trim() && typeof row.text === 'string' && row.text.trim()
  )) throw new Error('提示词库格式异常')
  return rows
}

/** Re-read before writing so stale edits never silently discard newer changes. */
export function changeLibrary(
  before: PromptTemplate | null, draft: PromptTemplate | null, storage: StoragePort = window.localStorage,
): PromptTemplate[] {
  const rows = readLibrary(storage)
  const i = before ? rows.findIndex(p => p.name === before.name && p.text === before.text) : -1
  if (before && i < 0) throw new Error('这条提示词已变更，请重新打开提示词库')
  if (i >= 0) rows.splice(i, 1)
  if (draft) {
    const name = draft.name.trim()
    if (!name || !draft.text.trim()) throw new Error('请填写名称和提示词')
    if ([...rows, ...FIXED_PROMPTS].some(p => p.name === name)) throw new Error('已有同名提示词，请更换名称')
    rows.unshift({ name, text: draft.text })
  }
  storage.setItem(key, JSON.stringify(rows))
  return rows
}
