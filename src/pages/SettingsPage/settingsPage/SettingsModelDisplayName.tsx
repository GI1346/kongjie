import { useRef, useState } from 'react'
import { Icon, Pencil } from '../../../ui/icon'
import { settingsPageStyles as styles } from './settingsPageStyles'

export function SettingsModelDisplayName({ id, label, onSave }: {
  id: string
  label: string
  onSave?: (id: string, label: string) => Promise<void>
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const editing = useRef(false)
  const saving = useRef(false)

  const start = () => {
    editing.current = true
    setError(false)
    setDraft(label === id ? '' : label)
  }
  const cancel = () => {
    editing.current = false
    setError(false)
    setDraft(null)
  }
  const save = async (value: string) => {
    if (!editing.current || saving.current || !onSave) return
    saving.current = true
    try {
      await onSave(id, value)
      cancel()
    } catch { setError(true) }
    finally { saving.current = false }
  }

  if (draft !== null) return (
    <>
      <input
        autoFocus
        className={styles.modelDisplayInput}
        data-model-display-input={id}
        aria-label={`编辑 ${id} 的显示名`}
        aria-invalid={error || undefined}
        placeholder={id}
        value={draft}
        onChange={(event) => { setError(false); setDraft(event.target.value) }}
        onBlur={(event) => void save(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!saving.current) cancel() }
          if (event.key === 'Enter') { event.preventDefault(); void save(event.currentTarget.value) }
        }}
      />
      {error && <span role="alert" className={styles.modelDisplayError}>保存失败</span>}
    </>
  )

  return (
    <>
      <span className={styles.modelDisplayText} onDoubleClick={onSave ? start : undefined}>{label}</span>
      {onSave && <button type="button" className={styles.chipX} data-model-display-edit={id}
        aria-label={`编辑 ${id} 的显示名`} title="编辑显示名" onClick={start}>
        <Icon icon={Pencil} px={12} />
      </button>}
    </>
  )
}
