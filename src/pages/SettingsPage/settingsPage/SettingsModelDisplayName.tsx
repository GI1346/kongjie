import { useRef, useState } from 'react'
import { Icon, Pencil, RotateCcw } from '../../../ui/icon'
import { settingsPageStyles as styles } from './settingsPageStyles'

export function SettingsModelDisplayName({ id, label, onSave }: {
  id: string
  label: string
  onSave?: (id: string, label: string) => Promise<void>
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState(false)
  const [resetting, setResetting] = useState(false)
  const editing = useRef(false)
  const saving = useRef(false)
  const isCustomized = label !== id

  const start = () => {
    editing.current = true
    setError(false)
    setDraft(isCustomized ? label : '')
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
  const restore = async () => {
    if (saving.current || resetting || !onSave) return
    setResetting(true)
    setError(false)
    try {
      await onSave(id, '')
      if (editing.current) cancel()
    } catch { setError(true) }
    finally { setResetting(false) }
  }

  return (
    <div className={styles.modelDisplayWrap}>
      <div className={styles.modelDisplayTop}>
        {draft !== null ? (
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
        ) : (
          <>
            <span className={styles.modelDisplayText} onDoubleClick={onSave ? start : undefined}>{label}</span>
            {isCustomized && (
              <span className={styles.modelCustomTag} data-model-display-customized={id}>已自定义</span>
            )}
            {onSave && (
              <button
                type="button"
                className={styles.chipX}
                data-model-display-edit={id}
                aria-label={`编辑 ${id} 的显示名`}
                title="编辑显示名"
                onClick={start}
              >
                <Icon icon={Pencil} px={12} />
              </button>
            )}
            {onSave && isCustomized && (
              <button
                type="button"
                className={styles.modelRestoreBtn}
                data-model-display-reset={id}
                disabled={resetting}
                aria-label={`恢复 ${id} 的原名`}
                title="恢复原名"
                onClick={() => void restore()}
              >
                <Icon icon={RotateCcw} px={11} />
                <span>恢复原名</span>
              </button>
            )}
          </>
        )}
      </div>
      {isCustomized && <span className={styles.modelRawId} data-model-raw-id={id} title={id}>原名：{id}</span>}
    </div>
  )
}
