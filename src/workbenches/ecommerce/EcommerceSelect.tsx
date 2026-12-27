import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { matchesChoiceQuery } from '../../features/shared/choicePicker/optionSearch'
import { Check, ChevronDown, Icon } from '../../ui/icon'
import styles from './EcommerceSelect.module.css'

export interface EcommerceSelectOption {
  value: string
  label: string
  title?: string
  icon?: ReactNode
  disabled?: boolean
}

interface EcommerceSelectProps {
  ariaLabel: string
  value: string
  options: readonly EcommerceSelectOption[]
  onChange: (value: string) => void
  name: string
  disabled?: boolean
  placeholder?: string
  menuMinWidth?: number
  variant?: 'default' | 'bare'
  searchable?: boolean
  dataAttributes?: Record<string, string | number | boolean | undefined>
}

interface MenuPosition {
  left: number
  top?: number
  bottom?: number
  width: number
  maxHeight: number
}

const POPUP_GAP = 6
const POPUP_EDGE = 12
const POPUP_MAX_HEIGHT = 420

export function EcommerceSelect({
  ariaLabel,
  value,
  options,
  onChange,
  name,
  disabled = false,
  placeholder = '',
  menuMinWidth = 220,
  variant = 'default',
  searchable = false,
  dataAttributes,
}: EcommerceSelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(-1)
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()
  const current = options.find((option) => option.value === value)

  const visible = searchable && query ? options.filter((option) => matchesChoiceQuery(query, option.label, option.value)) : options
  const selectedIndex = options.findIndex(
    (option) => option.value === value && !option.disabled,
  )

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const viewportW = window.innerWidth
    const viewportH = window.innerHeight
    const width = Math.min(Math.max(rect.width, menuMinWidth), viewportW - POPUP_EDGE * 2)
    const below = viewportH - rect.bottom - POPUP_EDGE - POPUP_GAP
    const above = rect.top - POPUP_EDGE - POPUP_GAP
    const placementBelow = below >= Math.min(POPUP_MAX_HEIGHT, 180) || below >= above
    const available = Math.max(72, placementBelow ? below : above)
    const left = Math.max(
      POPUP_EDGE,
      Math.min(rect.left, viewportW - width - POPUP_EDGE),
    )
    setPosition({
      left,
      width,
      maxHeight: Math.min(POPUP_MAX_HEIGHT, available),
      ...(placementBelow
        ? { top: rect.bottom + POPUP_GAP }
        : { bottom: viewportH - rect.top + POPUP_GAP }),
    })
  }, [menuMinWidth])

  const openMenu = useCallback(() => {
    if (disabled || options.length === 0) return
    setQuery('')
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0)
    setOpen(true)
  }, [disabled, options.length, selectedIndex])

  const closeMenu = useCallback(
    (restoreFocus = false) => {
      setOpen(false)
      setActiveIndex(-1)
      if (restoreFocus) triggerRef.current?.focus()
    },
    [],
  )

  const choose = useCallback(
    (index: number) => {
      const option = visible[index]
      if (!option || option.disabled) return
      onChange(option.value)
      closeMenu(true)
    },
    [closeMenu, onChange, visible],
  )

  useLayoutEffect(() => {
    if (!open) return
    updatePosition()
  }, [open, updatePosition])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      closeMenu()
    }
    const onViewportChange = () => updatePosition()
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
    }
  }, [closeMenu, open, updatePosition])

  useEffect(() => {
    if (disabled && open) closeMenu()
  }, [closeMenu, disabled, open])

  const moveActive = (direction: 1 | -1) => {
    if (visible.length === 0) return
    let next = activeIndex
    for (let step = 0; step < visible.length; step += 1) {
      next = (next + direction + visible.length) % visible.length
      if (!visible[next]?.disabled) {
        setActiveIndex(next)
        return
      }
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        openMenu()
      }
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeMenu(true)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      moveActive(1)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      moveActive(-1)
      return
    }
    if (event.key === 'Home') {
      event.preventDefault()
      const first = visible.findIndex((option) => !option.disabled)
      if (first >= 0) setActiveIndex(first)
      return
    }
    if (event.key === 'End') {
      event.preventDefault()
      for (let index = visible.length - 1; index >= 0; index -= 1) {
        if (!visible[index]?.disabled) {
          setActiveIndex(index)
          break
        }
      }
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      choose(activeIndex)
    }
  }

  const menu =
    open && position ? (
      <div
        ref={menuRef}
        id={listboxId}
        className={styles.menu}
        role="listbox"
        aria-label={ariaLabel}
        data-ecommerce-menu={name}
        style={{
          left: position.left,
          top: position.top,
          bottom: position.bottom,
          width: position.width,
          maxHeight: position.maxHeight,
        }}
      >
        {searchable && <input type="search" className={styles.search} aria-label="搜索模型" value={query}
          onChange={(event) => { setQuery(event.target.value); setActiveIndex(0) }}
          onKeyDown={(event) => { if (['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) onKeyDown(event) }} />}
        {searchable && visible.length === 0 && <span className={styles.noMatches}>没有匹配的模型</span>}
        {visible.map((option, index) => {
          const selected = option.value === value
          const active = index === activeIndex
          return (
            <button
              key={`${option.value}\u0000${index}`}
              id={`${listboxId}-option-${index}`}
              type="button"
              role="option"
              aria-selected={selected}
              className={[
                styles.option,
                selected ? styles.optionSelected : '',
                active ? styles.optionActive : '',
              ]
                .filter(Boolean)
                .join(' ')}
              data-ecommerce-select-option={option.value}
              data-ecommerce-select-option-on={selected ? 'true' : undefined}
              title={option.title}
              disabled={option.disabled}
              onPointerEnter={() => {
                if (!option.disabled) setActiveIndex(index)
              }}
              onClick={() => choose(index)}
            >
              {option.icon ? <span className={styles.optionIcon}>{option.icon}</span> : null}
              <span className={styles.optionLabel}>{option.label}</span>
              {selected ? (
                <Icon icon={Check} px={16} className={styles.check} />
              ) : null}
            </button>
          )
        })}
      </div>
    ) : null

  return (
    <span className={variant === 'bare' ? [styles.wrap, styles.wrapBare].join(' ') : styles.wrap} data-ecommerce-select={name}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        className={variant === 'bare' ? [styles.trigger, styles.triggerBare].join(' ') : styles.trigger}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-expanded={open}
        aria-activedescendant={
          open && activeIndex >= 0 ? `${listboxId}-option-${activeIndex}` : undefined
        }
        title={current?.title}
        data-value={value}
        disabled={disabled}
        onClick={() => {
          if (open) closeMenu()
          else openMenu()
        }}
        onKeyDown={onKeyDown}
        {...dataAttributes}
      >
        {current?.icon ? <span className={styles.currentIcon}>{current.icon}</span> : null}
        <span className={styles.currentLabel}>{current?.label ?? placeholder}</span>
        <Icon icon={ChevronDown} px={14} className={styles.chevron} />
      </button>
      {menu && typeof document !== 'undefined' ? createPortal(menu, document.body) : null}
    </span>
  )
}
