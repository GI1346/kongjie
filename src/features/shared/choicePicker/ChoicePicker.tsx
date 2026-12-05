import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Icon } from '../../../ui/icon'
import styles from './ChoicePicker.module.css'
import { matchesChoiceQuery } from './optionSearch'

export interface ChoiceOption {
  value: string
  label: string
  hint?: string
  title?: string
  /** Optional selection key for choices with the same value but different targets. */
  selectionKey?: string
  disabled?: boolean
  group?: string
  actions?: readonly ChoiceOptionAction[]
}

export interface ChoiceOptionAction {
  key: string
  label: string
  title?: string
  icon: ReactNode
  danger?: boolean
  disabled?: boolean
  onSelect: () => void
}

export interface ChoicePickerProps {
  name: string
  value: string
  options: readonly ChoiceOption[]
  onChange: (value: string) => void
  ariaLabel: string
  placeholder?: string
  disabled?: boolean
  className?: string
  compact?: boolean
  triggerIcon?: ReactNode
  iconOnly?: boolean
  alignEnd?: boolean
  searchable?: boolean
}

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

export function ChoicePicker({
  name,
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = '请选择',
  disabled = false,
  className,
  compact = false,
  triggerIcon,
  iconOnly = false,
  alignEnd = false,
  searchable = false,
}: ChoicePickerProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [above, setAbove] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const optionKey = (option: ChoiceOption) => option.selectionKey ?? option.value
  const current = options.find((option) => optionKey(option) === value)
  const visible = searchable ? options.filter((option) => matchesChoiceQuery(query, option.label, option.value)) : options

  useIsoLayoutEffect(() => {
    if (!open) return
    const wrap = wrapRef.current
    const pop = popRef.current
    if (!wrap || !pop) return
    const anchor = wrap.getBoundingClientRect()
    const menuHeight = pop.getBoundingClientRect().height
    setAbove(
      window.innerHeight - anchor.bottom < menuHeight + 12 &&
        anchor.top > window.innerHeight - anchor.bottom,
    )
  }, [open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div
      ref={wrapRef}
      className={[styles.wrap, className].filter(Boolean).join(' ')}
      data-choice-picker={name}
      data-choice-value={value}
    >
      <button
        type="button"
        className={[
          styles.trigger,
          compact ? styles.compact : '',
          iconOnly ? styles.iconOnly : '',
          open ? styles.triggerOpen : '',
        ]
          .filter(Boolean)
          .join(' ')}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        title={current?.title ?? (iconOnly ? current?.label ?? ariaLabel : undefined)}
        onClick={() => { setQuery(''); setOpen((next) => !next) }}
      >
        {iconOnly && triggerIcon ? (
          <span className={styles.triggerIcon}>{triggerIcon}</span>
        ) : (
          <>
            <span className={styles.triggerLabel}>{current?.label ?? placeholder}</span>
            <Icon
              className={open ? `${styles.chevron} ${styles.chevronOpen}` : styles.chevron}
              icon={ChevronDown}
              size="sm"
            />
          </>
        )}
      </button>
      {open && (
        <div
          ref={popRef}
          className={[
            styles.popup,
            above ? styles.above : styles.below,
            alignEnd ? styles.alignEnd : '',
          ]
            .filter(Boolean)
            .join(' ')}
          role="listbox"
          aria-label={ariaLabel}
        >
          {searchable && <input className={styles.search} type="search" aria-label="搜索模型" value={query}
            onChange={(event) => setQuery(event.target.value)} />}
          {searchable && visible.length === 0 && <span className={styles.optionHint}>没有匹配的模型</span>}
          {visible.map((option, index) => {
            const previousGroup = visible[index - 1]?.group
            const showGroup = option.group && option.group !== previousGroup
            const hasActions = Boolean(option.actions?.length)
            return (
              <div key={`${option.group ?? ''}:${optionKey(option)}`}>
                {showGroup ? <div className={styles.groupLabel}>{option.group}</div> : null}
                <div className={styles.optionRow}>
                  <button
                  type="button"
                  role="option"
                  aria-selected={optionKey(option) === value}
                  className={[
                    styles.option,
                    hasActions ? styles.optionWithActions : '',
                    optionKey(option) === value ? styles.optionOn : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  data-choice-option={option.value}
                  title={option.title}
                  disabled={option.disabled}
                  onClick={() => {
                    if (option.disabled) return
                    onChange(optionKey(option))
                    setOpen(false)
                  }}
                >
                  <span className={styles.optionText}>
                    <span className={styles.optionLabel}>{option.label}</span>
                    {option.hint ? <span className={styles.optionHint}>{option.hint}</span> : null}
                  </span>
                  {optionKey(option) === value ? (
                    <span className={styles.check} aria-hidden>
                      ✓
                    </span>
                  ) : null}
                  </button>
                  {hasActions ? (
                    <span className={styles.optionActions}>
                      {option.actions!.map((action) => (
                        <button
                          key={action.key}
                          type="button"
                          className={[
                            styles.optionAction,
                            action.danger ? styles.optionActionDanger : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          data-choice-action={`${option.value}:${action.key}`}
                          aria-label={action.label}
                          title={action.title ?? action.label}
                          disabled={action.disabled}
                          onClick={(event) => {
                            event.stopPropagation()
                            if (action.disabled) return
                            action.onSelect()
                          }}
                        >
                          {action.icon}
                        </button>
                      ))}
                    </span>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
