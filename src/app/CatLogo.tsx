import logoUrl from '../assets/kongjie-logo.png'

/** 首页、侧栏和 Agent 共用同一张透明图标。 */
export function CatLogo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <img
      src={logoUrl}
      width={size}
      height={size}
      className={className}
      /*
       * 装饰性图形：它是品牌标记，旁边已有文字与 aria-label。
       * 留着默认 alt（= 文件名）会让读屏念出一串路径。
       */
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  )
}
