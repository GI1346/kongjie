import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import bubbleStyles from './pixelCatBubble.module.css'

export interface PixelCatBubbleProps {
  open: boolean
  children: ReactNode
  anchorClassName: string
  anchorOpenClassName: string
  anchorDataProps?: Record<string, string | boolean | undefined>
  buttonDataProps?: Record<string, string | boolean | undefined>
  ariaExpanded?: boolean
  title?: string
  asSpanButton?: boolean
  onClick?: (event: ReactMouseEvent<HTMLElement>) => void
}

/** 首页与画布像素猫共用的经典白底阶梯像素气泡 1 */
export function PixelCatBubble({
  open,
  children,
  anchorClassName,
  anchorOpenClassName,
  anchorDataProps,
  buttonDataProps,
  ariaExpanded,
  title,
  asSpanButton = false,
  onClick,
}: PixelCatBubbleProps) {
  const cls = open ? `${anchorClassName} ${anchorOpenClassName}` : anchorClassName
  const bubbleCls = `${bubbleStyles.pixelBubble} ${bubbleStyles.steppedClassic}`

  return (
    <div className={cls} {...anchorDataProps}>
      {asSpanButton ? (
        <span
          role="button"
          tabIndex={open ? 0 : -1}
          className={bubbleCls}
          title={title}
          {...buttonDataProps}
          onClick={onClick}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              event.stopPropagation()
              onClick?.(event as unknown as ReactMouseEvent<HTMLElement>)
            }
          }}
        >
          <span>{children}</span>
          <span className={bubbleStyles.tailPixels} aria-hidden="true" />
        </span>
      ) : (
        <button
          type="button"
          className={bubbleCls}
          aria-expanded={ariaExpanded}
          title={title}
          {...buttonDataProps}
          onClick={onClick}
        >
          {children}
          <span className={bubbleStyles.tailPixels} aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
