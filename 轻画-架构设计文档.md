# 轻画 · 架构设计文档

> **这是一份索引，不是正文。** 2026-11-14 起，架构设计文档按章分卷到 `docs/arch/`：
> 原文逐字未改，章号（`## 6.`）与小节号（`### 6.8`）**保持不变**，所以代码注释 / 其它文档里的
> 「架构文档 §6.8」这类引用仍然有效——按下面的表找文件，再在文件里搜 `### 6.8`。

## 哪条 § 在哪份文件

| 文件 | 覆盖的 § | 行数 |
| --- | --- | --- |
| `docs/arch/01-架构目标.md` | §1.1 – §1.3 | 34 |
| `docs/arch/02-分层与依赖方向.md` | §2.1 – §2.3 | 74 |
| `docs/arch/03-目录结构.md` | §3 | 266 |
| `docs/arch/04-层职责与核心契约.md` | §4.1 – §4.8 | 684 |
| `docs/arch/05-核心机制-1.md` | §5.1 – §5.12 | 524 |
| `docs/arch/05-核心机制-2.md` | §5.1 – §5.12 | 510 |
| `docs/arch/06-事件与错误.md` | §6.1 – §6.2 | 51 |
| `docs/arch/07-依赖治理.md` | §7.1 – §7.3 | 143 |
| `docs/arch/08-测试策略.md` | §8 | 21 |
| `docs/arch/09-操作手册.md` | §9.1 – §9.4 | 273 |
| `docs/arch/10-落地顺序.md` | §10 | 31 |
| `docs/arch/11-与-堆一起-写法的对照.md` | §11 | 24 |
| `docs/arch/12-修订记录.md` | §12 | 78 |

## 开头的变更记录（原文件的日期化前言）

分卷前这两份文档的开头有大量按日期追加的变更说明，现按月份归档：

| 文件 | 月份 | 行数 |
| --- | --- | --- |
| `docs/arch/00-变更记录-2026-10.md` | 2026-10 | 764 |
| `docs/arch/00-变更记录-2026-11-1.md` | 2026-11 | 751 |
| `docs/arch/00-变更记录-2026-11-2.md` | 2026-11 | 777 |
| `docs/arch/00-变更记录-2026-11-3.md` | 2026-11 | 92 |

## 维护规则

1. **改哪一节就改哪个文件**：先在本表查到文件，再改该文件里对应的 `### x.y`；
2. **章号 / 小节号是跨文档的公共契约**，不许重排、不许复用；新增小节接在当前章末尾；
3. **新增一章就新增一个文件**并在本表登记；单文件超过 700 行就按 `###` 边界再切一份；
4. 体积上限与其它文档一样受 `scripts/check-doc-size.mjs` 管；文件清单由 `scripts/check-doc-index.mjs` 看住。

#### 高密度画布的美工刀连线绘制（#1159）
命中、事务和撤销由 useEdgeCut 维护；至少 200 条同坐标系普通三次曲线时，knifeEdgeOverlay 在首次命中后用 WebGL2 临时绘制未切线。SVG 仍是几何和选择的来源；无法初始化或上下文丢失时恢复 SVG，不影响切断。刀光、火花和断线预览不进入该层。

#### 真实图片画布的节点内容跳过（#1021 / #971）
`FlowNodeViewportCulling` 保留全部 React Flow 节点挂载，只对顶层提示词 / 生成节点命令式设置 `content-visibility`：空闲时按 320px 屏幕预热边距同步，手势期间暂停属性写入并交给原生 `content-visibility:auto`，松手后再恢复精确预热窗口。容器、循环、融合和子节点继续走原 `content-visibility:auto` 路径；节点坐标判定归 `nodeViewportCulling` 纯函数，DOM 属性写入归组件。禁止改成卸载节点、减少 300/500/150 负载或放宽 20ms 门禁。

#### 单节点拖动性能（#1178）
此节的旧策略已被 #1181 取代：不再在单节点拖动期间切换 `onlyRenderVisibleElements`，也不卸载端口 / 子边命中层。节点拖动位置由 `useFlowNodeDragDomFollow` 按 pointer 帧直接写 DOM，store 只在松手结算；`flowSurfaceRenderModel` 继续复用未变化节点的投影和拖动中节点的内容 `data`。

#### 平移 / 缩放手势性能（#1179）
`useFlowGestureWindow` 在 pan / wheel zoom 的 `onMoveStart` 里只在画布根写 `data-viewport-moving` / `data-viewport-mode`，不触发 React 状态更新，也不替换节点列表。普通节点用 `contain: layout style` 和命中穿透，循环节点明确排除；500 个 React Flow 边组件由 CSS 隐藏，`FlowViewportEdgeLayer` 常驻绘制一条合并世界路径与少量高亮边，空闲时通过 `visibility:hidden` 隐藏。点阵替换层同样常驻，只在手势属性存在时参与显示。`FlowNodeViewportCulling` 在手势期间暂停属性写入，由原生内容裁剪接管；`FlowPortLayer` 同时暂停命中计算与子树更新，松手后恢复。wheel 在最后一次 `onMoveEnd` 后等待 180ms 清除手势属性，避免连续滚轮反复切换。

`FlowViewportBackground`（#1180）不得再用固定像素点半径。手势开始时从 `--canvas-grid-line` 生成 22px 间距、`r=0.7` 的同色 SVG 点阵 tile，作为普通 CSS `background-image`；`background-size` / `position` 随 zoom 与视口同步。这样点与间距一起缩放，并与 React Flow 原始 SVG 背景逐像素一致；不要改回固定 `1.4px` 渐变，也不要换成额外 mask 合成层。

#### 密集画布拖动与手势跟随（#1181）
React Flow 的 position 回调会比原生 `pointermove` 晚一拍，因此拖动期间不能等 store 投影后再移动节点。`useFlowNodeDragDomFollow` 在 pointermove 直接写活动节点 wrapper 的 transform，并由 `flowDragDomFollower` 同步相连贝塞尔视觉线与命中线；`pointerup` 用最终坐标补写一次，随后才由 store 统一结算、吸附、归属和拖后选中。拖动开始只通知 `subscribeDragging`，不触发整图语义订阅；拖后选中使用 `setSelectionAfterDrag`，保持创作面板关闭。

手势期间不得把真实节点替换成 coarse 灰卡，也不得隐藏非活动节点的内容或标题。`useFlowGestureWindow` 保留全部 React Flow 节点外壳；边和背景仍走轻量层。节点拖动继续由 DOM follower 直接跟手，其他节点保持正常缩略图外观。功能栏与创作面板必须通过 `subscribeDragging` 立即响应拖动开始；画布 pan / wheel 期间再由 `data-viewport-moving` 直接隐藏，松手恢复。正式 300/500/150 release 三轮 pan `12.1 / 12.1 / 12.2ms`、低倍率多图 pan `12.2 / 12.2 / 12.2ms`、zoom `12.1 / 12.2 / 12.1ms`、drag `6.2 / 6.2 / 6.2ms`；低倍率 pan 首帧 `240×140` 与鼠标完全一致，且全程 `coarse=0`、真实图片隐藏数为 0。

#### 低倍率提示词卡片的 Canvas 快照（#1183）
低倍率 pan 的主要绘制成本来自 150 个带 textarea / 工具按钮的提示词节点。pan 开始时只把这些提示词节点绘制到一张覆盖其完整世界包围盒的 Canvas（保持白底、边框、选中态、禁用透明度和正文），之后整张 Canvas 随视口平移；其他节点、图片、连线仍保持原 DOM。wheel zoom 不启用该快照，避免每级缩放重画。Canvas 只用于 pan 手势，松手立即隐藏并恢复完整编辑 DOM，因此不是 coarse 降级，也不是永久替换节点。

#### 真实拖动入口与灯箱首帧（#1182）
节点拖动锚点必须由画布表面的**原生** `pointerdown` capture 写入；不能只依赖 React 委托捕获，因为 WebView2 中 React Flow 的节点指针路径可能先截断它，导致 `useFlowNodeDragDomFollow` 直到 `onNodeDragStart` 才启动。参考线层保持 `pointer-events:none`，不是拖动状态的输入源。

灯箱在点击时把已解码缩略图 URL 和源素材 hash 写进 `sourceRect`。原图元数据尚未就绪时，该缩略图只作为同一 hash 的目标媒体首帧；hash 变了必须停止使用，避免多选切图显示上一张。退场是否播放只取决于 FLIP 克隆和源矩形，不能因为原图媒体暂时未挂载就同步关闭。
