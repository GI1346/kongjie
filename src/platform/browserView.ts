/**
 * 原生网页视图端口（2026-11-13，画布浏览器换原生 webview）。
 *
 * 为什么要有它：iframe 版画布浏览器被 X-Frame-Options / CSP 挡掉一大半设计站，
 * 跨域也读不到 DOM，Agent 用不上。桌面壳改成 Tauri 2 子 webview（Windows = WebView2，
 * macOS = WKWebView），所有视图共用一份**独立的浏览器数据目录**（app 数据目录下
 * `browser-profile`），用户在里面登录一次，重启后仍在，Agent 之后也能复用同一份登录。
 *
 * 形态约定：
 * - 一个视图用 `id` 标识（只允许 `[a-z0-9-]`），画布浏览器用 `canvas`；下一步 Agent 的
 *   隐藏视图用别的 id（如 `agent`），**同一端口、同一 profile**，不再另起一套。
 * - `bounds` 是主窗口内容区里的 CSS 像素（= Tauri 逻辑像素），直接取 DOM 的
 *   `getBoundingClientRect()`；原生层永远画在 DOM 之上，被 DOM 浮层盖住的时候要 `hide`。
 * - 事件只从 Rust 往前端推：地址变化、标题、开始 / 结束加载。前进 / 后退能否用由前端
 *   导航 reducer 按地址事件推算（webview 本身不回报 history 长度）。
 *
 * **可选端口**：只有桌面壳有；浏览器开发版缺席时画布浏览器退回 iframe。
 */
export interface BrowserViewBounds {
  x: number
  y: number
  width: number
  height: number
}

export type BrowserViewEvent =
  | { kind: 'navigated'; url: string }
  | { kind: 'loadStarted'; url: string }
  | { kind: 'loadFinished'; url: string }
  | { kind: 'title'; title: string }

export interface BrowserViewOpenOptions {
  url: string
  bounds: BrowserViewBounds
  /** 打开时是否可见；后台初始化或探测传 false */
  visible?: boolean
  /** 网页内容缩放倍率（0.5–2.0） */
  zoom?: number
  /** 已存在同站点视图时保持当前页面状态不重载（避免切标签或再次打开打断 Flow/豆包） */
  preserveIfExists?: boolean
}

export interface BrowserViewPort {
  open(id: string, options: BrowserViewOpenOptions): Promise<void>
  navigate(id: string, url: string): Promise<void>
  back(id: string): Promise<void>
  forward(id: string): Promise<void>
  reload(id: string): Promise<void>
  stop(id: string): Promise<void>
  setBounds(id: string, bounds: BrowserViewBounds): Promise<void>
  setZoom?(id: string, zoom: number): Promise<void>
  show(id: string): Promise<void>
  hide(id: string): Promise<void>
  close(id: string): Promise<void>
  /**
   * 在当前页执行提取脚本（脚本须同步返回 `JSON.stringify(...)`），原样交回脚本结果。
   * 画布浏览器「交给 Agent」用它带上当前网页的图片（#1089）。可选：旧实现 / 测试替身可缺。
   */
  extract?(id: string, script: string): Promise<string>
  /**
   * 在标签页视图中运行异步网页渠道脚本，轮询 `window.__qhBridge.result` 返回结果；
   * 期间页面可请 Rust 代发原生可信输入（点击 / 按键 / 打字 / 选文件 / 接管下载）。
   * `options.fresh`：先刷新当前页（Flow「异常活动」自动恢复用）。
   * `options.navigate`：即使同站点也打开 `url`，用于进入指定的历史列表或每日会话。
   */
  runAsync?(id: string, url: string, script: string, timeoutMs?: number, options?: { fresh?: boolean; navigate?: boolean }): Promise<string>
  /**
   * 网页渠道账号池：删除某个账号的独立浏览器数据（cookie / 存储 / 缓存）。
   * 会先关掉用这份数据的视图；`profileKey` 形如 `flow-a1b2c3d4`，共享的默认数据不能删。
   */
  deleteProfile?(profileKey: string): Promise<void>
  /** 订阅某个视图的事件；返回取消函数（同步可调，内部异步解绑） */
  subscribe(id: string, listener: (event: BrowserViewEvent) => void): () => void
}

export const CANVAS_BROWSER_VIEW_ID = 'canvas'

const VIEW_ID = /^[a-z0-9-]{1,32}$/

export function isBrowserViewId(id: string): boolean {
  return VIEW_ID.test(id)
}

/** 坐标取整并夹到非负：WebView2 对小数 / 负尺寸的处理不一致，统一在端口外收口 */
export function roundBrowserViewBounds(bounds: BrowserViewBounds): BrowserViewBounds {
  const x = Math.round(bounds.x)
  const y = Math.round(bounds.y)
  return {
    x,
    y,
    width: Math.max(0, Math.round(bounds.x + bounds.width) - x),
    height: Math.max(0, Math.round(bounds.y + bounds.height) - y),
  }
}

export function sameBrowserViewBounds(a: BrowserViewBounds | null, b: BrowserViewBounds): boolean {
  return Boolean(a) && a!.x === b.x && a!.y === b.y && a!.width === b.width && a!.height === b.height
}
