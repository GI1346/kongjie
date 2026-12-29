# CanvasFlow 不变量详表

## 执行 prompt、循环与批量结果投影（2026-11-11）
- 最终发送文案只能由 `actualPromptOf(task, request)` / `applyCallOrdinal(task, request)` 计算。渠道请求、RunRecord 的 `params.prompt`、日志显示和结果节点 `lastRunPrompt` 必须来自同一份结果，禁止任一层再补序号或重新拼接。
- 循环节点的上游提示词每轮都保留为共享上下文；本节点 `prompts` 按轮次取模后追加。`generationSpec.collectInputs` 按最终文本去重，循环文本已含某条直连提示词时不能二次发送。
- 循环最近一轮事实写入 `lastRoundIndex / lastRoundPrompt / lastRoundAssets`；`__roundPrompt / __roundAssets` 只允许是当轮执行瞬态，不能当持久记录。
- 批量运行的历史承载节点必须保留真实产物；内部生成子项只能写展示态 `batchResultHash`，批量容器写 `batchResultHashes`。禁止用结果覆盖子项 `assetHash`，否则会破坏下一次图生图输入。
- `lastRunPrompt`、`lastRound*`、`batchResultHash(es)` 都是产物/展示态，必须排除在节点输入指纹之外，否则生成成功会立刻把自己标成陈旧。
- Agent 面板恢复历史宽度范围 `360–720px`；左侧拖拽柄默认半透明可见，`aria`/键盘与 localStorage 持久化保留。1024×700 下仍要给画布保留可用宽度。
- 65535 的 502/503/504 是上游瞬时失败：同步和流式入口各允许两次退避重试。只有服务端明确返回 Gemini native migration 错误时才切换 `generateContent`；普通 5xx 不得切换协议。

## 开放调研分源与套件上下文（2026-11-11）
- 套件进入 Agent 必须保留一枚稳定 reference chip，但 `assets[]` 要携带完整图片集合；读取时 Logo 优先、按 hash 去重、缺图只跳过并 warning。任何入口不得只把套件主图当完整套件。
- 参考栏、套件详情和我的素材的筛选必须共用 `ReferenceFilterControl` / `referenceSourceFilter` / `referenceKindFilter`；新增入口只允许传选项与禁用项。
- 开放联网调研是分源的：Openverse、Wikipedia、Internet Archive、Art Institute、Cleveland、Met、SearXNG 各自失败各自 warning，不能因一个来源超时、429 或 Cloudflare 就把整轮判断成无结果。
- Cleveland Museum 只能接受 `share_license_status === 'CC0'` 的条目；Met 必须使用 `/public/collection/v1.1/search`，旧 v1 search 已 retired，并只接受 `isPublicDomain === true`。
- 新增 `ResearchProvider` 值必须同时更新领域标题/排序、`saveResearchItem` 标签、Agent 来源显示和候选转参考映射；否则会导致可搜索但保存/展示降级。
- Lovart 式过程只显示真实事件来源；不得把页面搜索命中、模型正文或内部思考伪装成“参考分析完成”或“思考完成”。

## Clipper 真实图片与花瓣 Pin 适配（2026-11-11）
- 网页 Clipper 的“成功”只以真实图片字节落库为准，不以 `/clip` 返回 200、队列已发送或页面有 `og:image` 为准。单图必须经 `validateClipperImage`，网页多图必须经 `validateClipperImageCandidates` 后才能 upsert。
- `cdn.dancf.com/fe-assets/*` 是花瓣站点界面/分享资源，不得作为收藏主图或备用原图。`normalizeClipperItems` 必须继续过滤该域路径，避免历史错误卡片重新出现。
- 花瓣 Pin 适配只允许从当前卡片对应的 `/pins/{id}` 或 `data-pin-id` 取 ID，再请求同源 `/v3/pins/{id}`。`credentials:include` 只使用当前用户已有页面会话，不读取 Cookie、不导出 token、不跨站复用。
- Pin API 的 `file.url` 优先，`file.key` 生成的边缘 CDN 作为后备；API 失败时只允许使用经过占位图/UI 图过滤的 DOM 候选，不能退回整页分享图。
- 图片两侧都小于 64 时拒绝导入，按站点图标/占位图处理。若确需小图标，走本地上传；不得为少数场景放宽网页采集门禁。
- 永久无效的占位图应作为不可重试失败 ack 清理；临时网络错误和 5xx/567 抗爬响应才保留重试。不能把所有失败都留成每 3 秒循环。
- 扩展文件复制到稳定目录不等于 Chrome 已重载旧代码。浏览器安全边界要求用户在扩展页点击一次“重新加载”；应用不得宣称静默完成。

## Clipper 全站注入与待收确认（2026-11-11）
- 普通 HTTP/HTTPS 全站访问必须是固定 `host_permissions`，不能退回 `optional_host_permissions` 逐站授权。全局开关打开后，已打开标签页立即注入，新标签页通过持久 content script 自动注入。
- `chrome://`、`edge://`、扩展商店等浏览器保护页永远不属于可注入范围；UI/文档不得承诺“所有 URL 无一例外”。
- 待收队列读取必须无副作用：`clipper_pending_snapshot` 只复制，`clipper_ack_pending` 只删除成功导入 id。禁止恢复“先 take 清空、失败就丢”的链路。
- 收藏页必须先完成 `loadState()` 再轮询待收队列。成功导入先刷新卡片，再 ack；ack 失败只提示重试，不能把已落库收藏重新显示为空。
- 真实证据必须覆盖切换前未注入、切换后两个不同域名均注入，以及四组 UI 的 `items=1 / ack id / overflow=false / errors=[]`。当前基线 `.playwright-verify/clipper-all-pages/` 与 `.playwright-verify/ui-seven-after/`。

## Agent 调研候选进入参考（2026-11-10）
- 调研候选只有点击真实“加入项目参考”动作后才能进入项目台账；搜索结果本身不得自动入库。图片候选必须先过 `saveDesignResearchItem` 的公开 URL、MIME、文件头、尺寸和像素上限门禁；文字候选写为 `kind=text`。
- 项目参考写入后必须同时追加当前会话 `referenceIds` 并应用当前快照；只写台账不挂会话，下一轮生成不会把它当显式参考。同图按 asset hash 去重，文字按 URL 去重。
- 来源映射固定：Pinterest → `pinterest`，Behance → `webFetch`，Openverse / Wikipedia / Google / Web → `search`；来源、作者、许可和权利提示写入参考 `what`。
- UI 证据必须覆盖四组桌面视口和明暗，回读 `referenceItems` 与 `agentSessions.referenceIds`，并断言 `overflowX=false / errors=[]`。当前基线 `.playwright-verify/agent-research-selection-four/`。

## 生成历史首屏分页（2026-11-10）
- 生成历史页面只能从 `AssetHistoryRepository.listPage({offset:0,limit:30})` 进入；首屏不得调用全量 `list()` 或整表扫 `runRecords`。
- 每页素材元数据必须按该页 `outputHashes` 用 `queryPage('assets', {}, {ids})` 批量点查，`includePayload:false`，不能读图片字节。sqlite-v2 只允许 id/projectId 过滤与 hash 排序，其他条件要明确报错。
- `AssetLibraryStore.load()` 必须用 `loading/loaded` 做并发幂等，StrictMode 下只能发一套 runRecords + assets 请求。`loadMoreHistory()` 每次 +30，同 hash 跨页合并时保留较新的 `createdAt`。
- 生成历史路由必须空闲预热，侧栏 `/assets` 在 pointerenter/focus 再预取；真实导航仍要能重试失败 chunk。
- 性能证据使用 sqlite-v2 和 600 条历史：首屏 30 条、加载更多 60 条；最终四组 1440×900 / 1024×700 × 明暗首屏 133–922ms（后三组 132–275ms）、加载更多 72–223ms，`pageOverflowX=false / errors=[]`。

## Agent 媒体 chip 与套件卡片动作（2026-11-10）
- `node` 与 `reference` 是同一类媒体引用：只能从 `MentionEditor.mentionChipViewOf` 取描述，正文用 `MentionChipView`；禁止任一入口单独写图标/名称结构。两类都显示真实缩略图时，基准尺寸为 144×26px、缩略图 18×18px，四组 UI 证据必须同时比较 class 与几何。
- 套件图片、颜色、字体三点必须在主视觉下方的同一 `mediaMeta` 行：标签 `flex:1`，按钮 `flex:0 0 22px`，按钮 `position:static`。禁止用 `absolute` 三点覆盖色块、字体卡或描述。
- 套件描述 textarea 必须 `box-sizing:border-box` 且 `max-width:100%`；编辑态左右边界必须完全落在所在 section 内。

## 生成历史导入画布状态（2026-11-10）
- `sendToActiveCanvas` 必须复用 `canvasStoreFor(projectId)`，不得创建临时 store；缓存未水合时只读一次 nodes/edges 后标记 hydrated。
- 项目/素材存在性检查只取 `includePayload:false` 的元数据；新节点从当前 store viewport 向内 120 屏幕像素落位，不得沿整张图最右侧放置。
- 写入后必须 `await store.flush()` 并 `broadcastWrite(projectId)`；验收要在同一 SPA 会话中从画布切到生成历史再返回，节点计数增加且图片完成解码，刷新不算通过。

## 参考右键菜单与套件详情直编（2026-11-10）

- 项目参考卡必须同时支持 `contextmenu` 与 `Shift+F10`；菜单项复制/剪切/粘贴/创建副本/打开/加对话/重命名/导出/删除都必须有真实动作，不能放死菜单。
- 套件详情编辑只能走 `ContextRepository.saveKitVersion`。Logo/照片上传复用 `importAssetFile`，颜色复用 `ColorPickerPopover`，字体选择只消费本机 `fonts` 表；不能在详情里另建平行存储。
- 图片资源以 hash 去重；新增相同 hash 必须拒绝。单图卡右上角只添加该图到 Agent，右下角三点菜单负责重新上传/删除。
- 参考菜单、字体选择器和颜色面板的 Esc 必须捕获阶段 `stopPropagation`，否则会冒泡关闭整个“我的素材”抽屉。
- UI 探针必须记录菜单项、描述保存、颜色面板、字体库选项、图片 `上传→重传→删除` 数量和单图 Agent chip；四组均要求 `pageOverflowX=false / childrenOutsideX=0 / errors=[]`。
- 套件图片卡结构固定为图片缩略层 + 下方元信息行：`+` 在图片右上内侧（当前 7px），描述占剩余宽度，三点按钮固定占 22px 并排在描述右侧；禁止再用 absolute 三点覆盖图片或描述。
- 套件图片/颜色/字体菜单必须走 `ReferenceCardActionMenu` 的 viewport portal（状态 `{key,x,y}`），不能留在抽屉滚动容器内。菜单 Esc 仍要捕获阶段拦截。
- Agent `reference` chip 必须从项目参考台账取真实 `assetHash` 并显示缩略图；只处理 `kind=image`。chip 最大 160px，当前基线 144×26px、缩略图 18×18px；`node` 和 `reference` 的正文只读渲染都要复用同一 `thumbOf`。

## 画布“我的素材”抽屉动效边界（2026-11-10）

- 我的素材开关不能放在 `CanvasProject` 的 React state 里。`myAssetsDockStore` 是外部订阅源，
  `MyAssetsDockButton` 与 `MyAssetsDock` 各自订阅；开关变化不得重绘 React Flow 或整张画布页。
- 抽屉必须通过 portal 挂到 AppShell 的 `[data-my-assets-shell-slot]` 左侧 flex 插槽，和 Agent 的
  右侧壳层一样由壳层宽度变化挤压 workspace。不能在画布页内部再放一份宽度过渡槽。
- 左侧插槽与 Agent 共用 `--shell-gap=15px`：上/下间距常驻，打开时同时补齐左/右 margin；
  关闭时左/右 margin 必须回到 0。抽屉表面使用 `--radius-node=14px`、1px `--stroke` 和 `--bg-app`，
  不能贴住侧栏、标题栏或画布。
- 展开先解除 `hidden`，再经过两个 `requestAnimationFrame` 后开启壳层宽度；懒加载内容用同底色占位。
  收起只把 `data-my-assets-shell-active` 置空并隐藏 `panelFrame`，**不能卸载 `MyAssetsDrawer`**，
  否则会再次引入整棵内容清理抖动。
- 真实性能探针必须记录 `openLatencyMs / maxFrameGapMs / closeLatencyMs / framesOver25Ms / longTasks /
  panelStillMounted / targetHidden`。当前基线为展开 `21.6ms`、最大帧间隔 `6.1ms`；收起 `207.3ms`、
  最大帧间隔 `12.2ms`、超过 25ms 的帧为 0。
- UI 证据必须覆盖 1440×900 / 1024×700 × 明暗，记录 `slotWidth / drawerWidth / canvasWidthDelta /
  slotTransitionDuration / drawerTransitionDuration / drawerOpacity / pageOverflowX /
  drawerGapLeft / drawerGapTop / drawerGapRight / drawerGapBottom / drawerRadius /
  childrenOutsideX / errors`，并保留展开中与稳定态截图。当前基线四边间距为 15px，
  圆角 14px；默认抽屉宽度与 Agent 同为 420px，标题统一使用 `--fs-title`。
- 两侧同时打开时，`.body:has(...)` 必须给两边分配同一宽度，并至少给画布保留 240px。
  当前基线：1440 为 420/420、画布 476px；1024 为 330/330、画布 240px。

## Clipper 分类与多选边界（2026-11-10）

- `clipper:collection:v1` 同时保存 `items` 与 `categories`。分类名必须去空白、限长 24；空名、
  “全部”和“未分类”不能创建。空分类不能因当前没有条目而丢失。
- 顶部只允许两个真实动作：新建分类和多选。多选卡片只显示勾选与选中边框；底部左侧显示
  “已选 N 项”，右侧固定为取消、删除、移动分组，禁止用假按钮或仅改 UI 状态。
- 批量删除和移动分组必须调用 `ClipperCollectionRepository.removeMany / moveMany`；移动目标包含
  “未分类”和所有自定义分类，目标分类不存在时应补入分类列表。
- 多选 UI 证据必须覆盖：真实图片、选中 2 项、移动分类后分类内数量、批量删除后剩余数量、
  移动菜单和 `errors=[]`；截图与 `report.json` 放在 `.playwright-verify/clipper-multiselect/`。

## Agent 运行确认闭环（2026-11-10）

- 模型用普通正文问“要不要运行”不等于确认卡。执行层必须用 `agentRunConfirmationGuard.ts` 检查最近一次成功 `applyPlan` 的 `resolvedNodes`，
  只对 `created=true + type=generation` 的真实 nodeId 构造 `runNode` 请求；同回合问句直接转 `confirm`。
- 下一回合用户只回 `允许 / 同意 / 确认 / 继续` 时，也必须从上一轮问题前的成功 `applyPlan` 找回节点，不得先重新调用模型或重新分析参考。
- 自动构造 `runNode` 必须同时满足：本回合工具白名单包含 `runNode`，并且 `precheck` 没有失败。任一不满足时不得伪造确认卡，
  也不能静默执行。
- `referenceAnalysis` 阶段事件只在过程区显示标题摘要，不渲染完整 `what/howToUse`；完整参考明细留在可折叠的
  `curateReferences` 步骤中。`User approved. Run the node.`、`Ask user to confirm` 等内部英文 reasoning 前缀不得进入用户可见正文。
- `agentLoop.ts` 继续受 840 行预算约束；自动确认识别、applyPlan 目标提取和确认请求构造只能放在独立小模块，并登记 module governance。
- UI 证据必须覆盖 1440×900 / 1024×700 × 明暗，记录 `hasReferenceSummary / leaksReferenceDetail / leaksInternalReasoning /
  overflowX / panelInside / errors`；确认请求本身还必须由 AgentLoop 集成测试证明，不靠截图猜。

## 节点选中描边与缩放手柄边界（2026-11-10）

- 节点选中框必须画在节点内部：`.frame.selected` 固定 `outline:none`，由 `::after` 使用 `inset:0`、
  `border:2px solid var(--stroke-focus)`、`border-radius:inherit`、`pointer-events:none` 绘制。
  禁止改回节点外侧 `outline`：React Flow / WebView2 的变换与包含层会裁出角弧伪影；标题外置不等于选中框也要外扩。
- 普通生成节点只有右下 1 个缩放手柄；四角黄色矩形是旧选中描边的渲染伪影，不是“四个手柄”。
  不要据此扩展或删除真实手柄。
- 缩放手柄是纯指针命中层，必须带 `aria-hidden="true"`、`tabIndex={-1}`、`outline:none`、
  `appearance:none`，不得进入焦点或辅助技术顺序。`NodeFrame.test.ts` 必须同时覆盖 `nodrag` 和 presentation-only。
- UI 探针必须记录 `frameOutlineStyle / selectionBorderWidth / selectionBorderStyle / frameBorderRadius /
  wrapperContentVisibility / resizeHandles / hiddenResizeHandles`，并保留四个桌面视口、明暗和选中节点截图。

## 浏览器扩展双商店与拖拽收藏边界（2026-11-10）

- Chrome 与 Edge 共用同一份 MV3 包，版本至少 0.4.1。固定权限只能是 `storage + scripting` 和本机
  loopback host；全部网页能力必须通过 `optional_host_permissions` 的 `http://*/*`、`https://*/*`
  在用户开关动作中申请，不使用 `<all_urls>`、Cookie 或历史权限。
- 开关开启后，后台用 `chrome.scripting.registerContentScripts` 给所有 HTTP/HTTPS 页面注册持久
  `drop-target.js`，并注入已打开的匹配标签页；关闭时注销脚本并通知页面移除监听。投放区使用封闭 Shadow DOM。
- 旧扩展的 `Only permissions specified in the manifest may be requested.` 是旧 manifest 不含可选网页权限。
  用户可见文案必须提示在扩展管理页重新加载；不能把英文原句直接当产品状态。
- 应用内“轻画插件”面板不再渲染安装卡、配对卡、商店 URL 或令牌说明。面板只保留全部/未分类筛选、
  “所有网页”空态、接收轮询和收藏动作；安装说明由 `README.md` 与本地安装脚本承担。
- UI 证据必须覆盖 1440×900 / 1024×700 × 明暗，断言 `installCards=0 / pairingCards=0 / filters=2 /
  empty=1 / overflowX=false / errors=[]`；扩展 Chromium 证据必须覆盖开关亮暗、离线、旧权限错误和
  拖拽投放区，且 `capture-clipper-extension.mjs` 的页面 URL 不得用 `about:blank` 冒充。
- 本地辅助安装脚本只能复制到系统“文档”目录下的 `QinghuaClipper\extension`，不得使用隐藏的
  `%LOCALAPPDATA%`（Chrome 文件选择器会报“位置不可用”），也不得写浏览器用户数据目录；脚本可以打开
  扩展页、Explorer 和复制路径，但最终“加载未打包的扩展程序”必须由用户确认。

## 创作面板视图边界（2026-11-06）

- `CreationPanel.tsx` 持有 React state/refs/hooks、DOM 测量、Store、节点动作和所有 handler；`creation/` 视图
  只接 props/callbacks，不得直接调用 Store/Platform，不得新增布局 wrapper 或重写 CSS。
- 提示词编辑器的 ref/anchor、`@` 菜单、预设/情绪菜单、参数浮层、生成按钮顺序、`data-panel-*`、aria/title、
  可见文案和事件接线必须逐字保持；条件渲染仍返回 null/Fragment，不能改变兄弟顺序。
- UI 验证必须使用独立 1440×900 / 1024×700 明暗场景，不能靠先建大视口再缩窗来制造面板锚点；确认面板在视口内、
  无横向溢出、焦点/悬停/滚动一致。G23/G46 失败必须与基线同集合，不能把既有夹具失败算作通过或回归。
- 宿主预算不得回涨到 1000 行以上。

## 电商 Studio 视图边界（2026-11-06）

- `EcommerceStudio.tsx` 持有 React state/refs、Store/Platform、动作和扣费确认；`studio/EcommerceStudio*.tsx`
  视图组件只接 props/children，不存储业务状态，不直接导入 Store/Platform 或发请求。
- 视图拆分不得新增布局 wrapper，不得改 DOM 标签层级、className 组合、data-* 锚点、aria/role、输入 id/htmlFor、
  可见文案、按钮顺序、焦点/禁用/滚动或事件顺序。条件视图继续在原位置返回 null 或用 Fragment 保持兄弟顺序。
- UI 验收必须有 1440×900 / 1024×700 × 明暗四组改前/改后证据、几何/焦点/悬停/溢出/滚动和页面错误检查；隔离端口
  不得写共享 store。像素差只能作为辅助，DOM 锚点和几何必须逐项一致。
- smoke 隔离库代理必须使用 Node 侧 fetch + fulfill 并补 loopback CORS；不得 `route.continue` 让浏览器直连不同端口，
  也不得在失败时回退到共享 18765。宿主预算不得回涨到 730 行以上。

## FlowSurface 交互、动作与渲染模型边界（2026-11-06）

- `flowSurfaceInteractionCoordinator.ts`、`flowSurfaceFlowActionCoordinator.ts`、`flowSurfaceRenderModel.ts`
  不得 import React/React Flow hooks；React state/refs、DOM rect、Store dispatch、Execution 和 JSX 仍归 `FlowSurface`。
- 容器子节点 Shift 点击只做选择切换，`beginDrag=false` 且 `reparent=null`；只有普通 pointerdown 才允许 batchSlot
  归位和 `drag.begin`。空格平移优先于节点分支，Alt 复制必须阻断 RF 原生拖动。
- 拖拽固定 begin→move/alignment→end→setDragging(false)→snap 清空→panel dismiss→drop/reparent；删除固定
  edge→node→clear selection→undo bar；边选择必须先同值抑制，再受节点选择 stamp 抑制。
- 拆分必须保持 `FlowSurfaceInner` 主渲染段 222 行及
  `FCE6F4A6C443DE0177D30D1F656AC64D909DD7BD7D7EA98BC4C38F942A5BC46E` 不变；改 JSX/DOM/CSS/文案时立即转
  「涉及 UI」门禁。宿主预算不得回涨到 1000 行以上。

## 灯箱编辑与媒体投影边界（2026-11-06）

- `lightboxEditorProjection.ts` / `lightboxMediaProjection.ts` 只处理只读投影，不得 import React、DOM、Store 或
  Platform；编辑动作、保存链路与 JSX 仍归 `LightboxLayer`。投影模块不得写回节点或触发副作用。
- owner 取当前素材命中的第一个节点；显式 crop/face/rotate/annotate 目标优先；视频禁用所有图片编辑与对比。
  `cropPlainRequested` 与当前 `plainCrop` 必须分开，媒体框/旋转/裁剪几何继续复用既有数学。
- 投影拆分必须保持 render-after 689 行及
  `D543B6D0D584B8A7D9610DD123F358949A7A0D53ECB3FC249C582BF344FE4067` 不变；改 JSX/DOM/CSS/文案时立即转
  「涉及 UI」门禁。宿主预算不得回涨到 1000 行以上。

## 灯箱视口手势与命令边界（2026-11-06）

- `lightboxViewportGestureCoordinator.ts` 不得 import React/DOM/Store；只接收 stage rect、subscribe、setter 和
  显式回调。`lightboxCommandLifecycle.ts` 不得持有 Store/Platform；下载、键盘、旋转和标注保存都经显式端口。
- 框选模式左键必须先走 crop，中键仍负责平移并 preventDefault；平移与分割线拖拽只能有一个 active pointer
  subscription，替换前必须释放旧监听。媒体加载后只有 preserve flag 为 true 且尚无视口时才补一次 fit。
- 下载提示计时器必须被替换/清理；旋转保存失败只能解锁 busy，不得 close；标注删除只在有选中文字且未编辑时抢键。
- 灯箱拆分必须保持 render-after 689 行及
  `D543B6D0D584B8A7D9610DD123F358949A7A0D53ECB3FC249C582BF344FE4067` 不变；改 JSX/DOM/CSS/文案时立即转
  「涉及 UI」门禁。宿主预算不得回涨到 1200 行以上。

## 电商草稿动作边界（2026-11-06）

- `pageDraftActionCoordinator.ts` 只拥有草稿/节点恢复、上传引用清理和 500ms 自动保存；React state/refs、
  预览 JSX、Store 与平台实例仍归宿主。纯模块只返回 `{nodeId, hash, kind}`，不得 import React 或拼 JSX。
- 恢复必须并行读草稿和节点；节点有 assetHash 时优先，节点缺失才查 assets；清理后才能回写，引用没有变化不得写。
  自动保存只能有一个 timer owner：替换输入先取消旧 timer，`pagehide` flush，卸载 dispose 并保存最新草稿。
- 草稿拆分必须保持 `EcommercePage` render-after 89 行及
  `A0F3C6A34DC95A5B3002C0980132290991C5501CBF6907DE7D6AB600035E1972` 不变；改 JSX/DOM/CSS/文案时立即转
  「涉及 UI」门禁。宿主预算不得回涨到 1000 行以上。

## 电商生成动作边界（2026-11-06）

- `pageGenerationActionCoordinator.ts` 只拥有生成计划、分镜请求、渠道选路、任务/RunPlan、后台 reconcile/轮询、
  刷新顺序和结果动作入口；React state/refs、DOM/JSX、Store、平台与执行器实例仍归 `EcommercePage`。
- lease 顺序固定为 acquire→refresh workbench→execute→立即 warnings/失败日志→reconcile/results/stage/wait→
  refresh task/history/workbench→finally release。`exec.run(plan).then(...)` 的 warnings 必须随执行完成立即记录，
  失败必须由 `.catch` 立即记录，不得等轮询结束后补记；轮询仍先 reconcile 再读结果。
- 生成动作拆分必须保持 `EcommercePage` render-after 89 行及
  `A0F3C6A34DC95A5B3002C0980132290991C5501CBF6907DE7D6AB600035E1972` 不变；改 JSX/DOM/CSS/文案时立即转
  「涉及 UI」门禁。协调器预算不得超过 450 行，宿主预算不得回涨。

## 电商结果重跑归属（2026-11-06）

- 已有结果的重跑/原地替换必须继续归 `pageResultActionCoordinator.ts`，不得另造第二个结果动作层。
  React state/refs、Store、平台与执行器归宿主，协调器只接收快照和显式 prepare/target/input/lease/refresh 端口。
- sourceTask 先 activeTask 后 taskHistory；非 inPlace 才 append 并切任务；sourceAssetHash 补入前去重；
  lease 固定 acquire→execute→warnings→refresh→finally release，失败也不得泄漏 lease。
- 重跑拆分必须保持 `EcommercePage` render-after 哈希不变，协调器总行数仍受 <=450 预算约束。

## 电商方案与分镜动作边界（2026-11-06）

- `pagePlanningActionCoordinator.ts` 不得 import React、DOM 或 Store 实例；React state/refs、会话 Store、平台实例
  与工作台 props 仍归 `EcommercePage`。协调器只接收显式 session/AI/asset/logger/state 端口。
- 意图解析成功才能创建并保存方案；删除固定 remove→refresh；分镜先读素材并投影视觉输入，再做两轮请求；
  `preparingShots` 在成功、无素材、失败全部 finally 解锁，失败不得提交半成品。
- 方案/分镜拆分必须保持 `EcommercePage` render-after 哈希不变；改 JSX/DOM/CSS/文案时立即转「涉及 UI」门禁。

## 设置页交互控制边界（2026-11-06）

- 设置页渲染前控制必须按领域拆开：选路、渠道/协议展示、交互生命周期、状态文案、动作委托不得重新合成一个大协调器。
  React state/refs、Store、DOM 查询和 listener 注册仍归 `SettingsPage`；协调模块只接收只读快照与显式端口。
- 选路空集合和失效候选不得写 policy；选渠道先撤旧 panel/menu/mapping 草稿与 timers 再初始化新表单；渠道菜单和资料抽屉
  必须保留 focus/Esc/Tab/resize/scroll/cleanup/return-focus 语义；notice timer cleanup 必须清掉。
- 新增展示 helper 必须有生产调用，不能靠测试维持死代码。设置页控制拆分必须保持 render-after 哈希不变。

## 设置页视图边界（2026-11-06）

- `SettingsPage.tsx` 继续持有 React state/refs/hooks、Store、DOM 查询、listener 和页面异步动作；
  `settingsPage/Settings*View.tsx` 只接收快照与回调，不得复制业务状态或持久化事务。既有
  `SettingsChannelTokenField` 的令牌状态与读写是明确保留的封装例外，不能据此扩散出新的 Store 持有型视图。
- 视图根节点必须直接是原来的 `section/aside/div/Fragment`，不得新增布局 wrapper；`data-channel-*`、
  `data-settings-*`、`data-route-*`、aria/title、输入 id/htmlFor、按钮顺序和可见文案必须保真。
- `settingsPageStyles.ts` 必须保留 `item: baseStyles.item`。任何向 facade 增加的新 CSS Module 都要检查同名导出，
  因为对象展开会整体替换而不是 CSS 层叠；渠道行默认 42px，若出现 94px 先查这里。
- 设置页 UI 拆分必须在 1440×900、1024×700 和明暗四组下对比几何、焦点、悬停、滚动与溢出；仅跑 jsdom 或 tsc
  不能替代真实页面门禁。

## 灯箱裁剪动作边界（2026-11-06）

- `lightboxCropActionCoordinator.ts` 不得 import React、DOM 或 Store 实例；React state/refs、DOM rect、window
  适配器、Store 与平台仍归 `LightboxLayer`，协调器只接收显式 state/rect/pointer/业务端口。
- 框选/搬框/改手柄只认左键；pointerdown 的 cropRect 是整段拖拽 base；参与框选必须标记 moved；pointer drag
  替换前释放旧订阅。脸部框写入顺序为 update→close→notify；crop 失败不得 close，成功先解锁 busy 再 close/notify。
- 裁剪动作拆分必须保持 `LightboxLayer` render-after 哈希不变；改 JSX/DOM/CSS/文案或可见交互时立即转「涉及 UI」门禁。

## 画布变更决策边界（2026-11-06）

- `flowSurfaceChangeCoordinator.ts` 不得 import React、React Flow hooks 或 CanvasStore 实例；React Flow 回调壳、refs、
  microtask 戳、Store dispatch 与 JSX 仍归 `FlowSurface`。协调器只处理只读快照与显式端口。
- 节点选择按顶层 RF 节点 baseline 和框选过滤；边选择必须**先判 same、再判 nodeSelectStamp**；删除顺序固定为
  edge→node→clear selection→undo bar，输入框中的 Delete/Backspace 必须放行。位置增量为零时不得下发 move。
- 画布变更拆分必须保持 `FlowSurfaceInner` 主渲染段哈希不变；改 JSX/DOM/CSS/文案时立即转「涉及 UI」门禁。

## 电商 Studio 动作边界（2026-11-06）

- `studioActionCoordinator.ts` 不得 import React、DOM 或 Store；React state/refs、DOM 事件对象、平台上传端口和
  子组件 props 仍归 `EcommerceStudio`。协调器只接收状态快照与显式 action ports。
- 模式切换只有跨 mediaKind 才清模型；上传必须按剩余容量逐张 await；编辑/批编辑/超清的错误分支不得关闭层，
  成功分支的字段清理保持一致，所有 busy 都必须在 finally 解锁。
- Studio 动作拆分必须保持 `EcommerceStudio` render-after 哈希不变；改 JSX、DOM、CSS 或可见文案时立即转「涉及 UI」门禁。

## 电商结果动作边界（2026-11-06）

- `pageResultActionCoordinator.ts` 不得 import React、DOM 或 Store；结果投影、hooks、平台实例与工作台 props 仍归
  `EcommercePage`。协调器只接收结果快照、渠道快照与显式 generate/retry/download/logger 端口。
- 批量编辑必须逐张串行且首错即停；下载只允许 done+imageHash，按结果顺序使用 1-based 文件名并在每张后等待 250ms；
  失败重试必须按既有 `retryableResultIdsOf` 顺序，空集合不得调用端口。
- 结果动作拆分必须保持 `EcommercePage` render-after 哈希不变；改 JSX、结果卡结构或可见文案时立即转「涉及 UI」门禁。

## 创作面板提示词动作边界（2026-11-06）

- `creationPromptCoordinator.ts` 不得 import React、DOM 或 Store；`CreationPanel` 继续拥有 state/refs、DOM 测量、
  window 监听器、Store dispatch 与 JSX。协调器只接收显式快照和动作端口。
- `promptToolTarget` 必须在 render 时由 `resolveTextRoute` 解析；点击只消费同一快照，禁止在点击时重新解析当前渠道。
  提示词防抖只允许一个 scheduler owner，替换输入先取消旧计时器，外部草稿同步和卸载都走 cancel。
- 任何涉及提示词/模型动作的拆分必须保持 `CreationPanel` render-after 哈希不变；出现 JSX、文案、菜单结构变化即转「涉及 UI」取证。

## 灯箱标注动作边界（2026-11-06）

- `lightboxAnnotationCoordinator.ts` 不得 import React、DOM、CanvasStore 或素材烘焙实现；它只能经显式端口读写状态与副作用。
  React state/refs、Canvas 重绘、节点存在性与 Store 写入仍由 `LightboxLayer` 持有，保存失败仍由宿主 `finally` 语义解锁。
- 纯动作拆分必须保持 `LightboxLayer` render-after 源码哈希不变；若需要改 JSX/DOM/CSS/文案或可见交互，立即转「涉及 UI」四组取证门禁。
- 全量测试必须串行复跑作为最终证据：并行跑全仓导致的无关超时只说明资源竞争，不能作为代码通过或失败结论。

## 结构治理 · 总管2 交接边界（2026-11-06）

- 第五批「涉及 UI」拆分不能让多个子线程同时写同一工作树：未接线视图、半截 JSX 替换与 0 字节测试必须在验收前归零。
  清理后若 8 个超千行文件仍在，对账清单的 `M-P0-SPLIT-5` 必须保持 🧩，不能因稳定树 `tsc/check/build` 全绿改 ✅。
- 单页面小批次的完成证据缺一不可：宿主真实 import/render 新视图、目标 TSX `<1000`、兄弟测试、定向 Vitest/ESLint/tsc、
  1440×900 与 1024×700 × 明暗四组改前/改后截图与几何/焦点/悬停/禁用/滚动/冒烟证据、治理登记、legacy 预算收紧、本地 commit。
- Agent 长任务续跑：`modelMessageWindow` 固定保留首条有效用户需求并维持 assistant(tool_calls)/tool 成对；`agentSessionBrief` 只补紧凑 system 事实，
  不重放已执行或付费工具；`continueTask` 必须按目标会话 `messagesFor` 回读，不能拿界面当前会话列表当历史。

> `MEMORY.md` 放不下，本文件是完整版。**改动 canvas / comic 内部前必读**（由 MEMORY.md 顶部指引到此）。
> 排序：canvas 通用 → 结果组/容器 → 生成与执行 → 复制粘贴 → 渠道与协议 → comic。

## 结构治理 · 第二批（2026-11-05）

- **第四批职责登记与预算收口（2026-11-06）**：`check-module-governance.mjs` 的 CLI 判定必须用
  `fileURLToPath(import.meta.url)`，Windows 中文路径下不能用 URL pathname 字符串比较，否则语义校验会静默跳过。
  语义门禁拒绝占位 responsibility / owns / doesNotOwn / publicApi / test：TS 公共 API 必须是 AST 能查到的真实导出，
  CSS 必须声明样式域且类名真实存在，测试路径和脚本锚点必须存在；`NO_EXPORT:` 必须与源码无导出相符。
  未完成接线的新模块和测试孤岛不得登记或留在工作树；无法在不改渲染树时继续下降的视图体量必须转「涉及 UI」门禁。

- **全代码治理收口**：新增生产模块必须登记 owner / responsibility / owns / doesNotOwn / publicApi /
  test / budget；`removedModules` / `moduleMoves` 是删除、改名、搬目录的唯一台账；生产目录预算递归覆盖
  `src/**`。并行拆分时各组只跑定向门禁，最终稳定工作树必须统一跑全仓 tsc / test / check / build，
  任何组不得把中间态红当完成。`node:fs` / `node:url` 类型桩不得进入浏览器页面目录。
- **长任务上下文窗口**：`contextFor` 与 `persistAgentUserTurnBeforeRequest` 共用 `modelMessageWindow`。
  模型窗口固定保留首条有效用户需求，按用户轮和成对 assistant(tool_calls)/tool 结果有界裁剪；
  纯尾部 `slice(-N)` 不得回流。`继续 / 下一步 / internalControl / active taskPlan / paused /
  pendingConfirmation / 未完成生成 / 502 后继续` 必须按完整档处理；检查点续跑用 `messagesFor(sessionId)`
  校验持久消息，并用 `agentSessionBrief` 注入原始需求、计划、工具账本摘要，禁止伪造生成成功或重放付费请求。
  `AGENT_CONTEXT_WINDOW` 只在 `modelMessageWindow.ts` 定义；`sessionStore.ts` 只 re-export，不能保留第二份默认值。

- **删除/改名/挪目录不是自由动作**：基线生产文件消失必须写入 `removedModules` 或
  `moduleMoves {from,to,reason}`；搬家起点必须消失、目标必须存在且已登记，旧登记不得继续悬空。
  生产目录预算递归覆盖 `src/**` 的所有嵌套层级，排除 `src` 根本身；新增目录、挪进深层目录
  或把逻辑塞进 fixtures 都不能绕过 `architecture/module-governance.json`。删除/改名后的
  legacy 预算仍只许下降，登记项指向不存在的文件必须红。

- **渠道请求编排不能复制真相**：`channelRequestOrchestration.ts` 只接收 thunk / 端口并编排
  `completeWithTools`、语音、视频直连；`ChannelStore` 仍拥有渠道状态和全部公共 action，
  `GenerationClient` 仍是唯一生成客户端，运行态 Key 仍只经 `ChannelRepository.credentials.load(ref)`。
  上下文冲突先于网络请求；素材按调用方输入顺序追加一次；RunRecord 终态与 route success 顺序不可交换。
- **操作锁只拥有占用**：`ProjectOperationLockToken` 只能有 id、projectIds、opaque owner，
  不得携带 `operation` / phase / prepared / shutdown state。Registry 按 owner 在 WeakMap 中持有唯一
  `ProjectOperation`，并独占 registration、prepare、commit、rollback、recovery、completion 与 dispose。
  claim 对去重后的全部 projectId 全有或全无；release 只删仍指向同一 token 的占用；空 claim 不占项目；
  迟到注册、retry、recovery 和快照都经同一锁实例查询，快照不得成为占用真相。
- **画布预检不能提交半批**：`canvasRunPreflight` 在令牌、节点路由、generation route、适配器和
  渠道删除复核全部成功后，才返回 adapters / taskChannels。任一失败收集全批失败并由 Provider 统一把
  整批节点置 failed；程序化调用方收到 `CanvasRunPreflightError`，无 signal 的手工路径仍以节点状态与
  提示收口，不产生未处理 rejection。预检不排队、不启动 runEngine、不写 RunRecord、不提交资产。
- **取消信号单一且贯通**：`runNode` / `runGroup` / `completeText` 链接调用方 signal 与项目运行态
  controllers，项目关闭必须中止准备阶段 LLM；loop、batch、prompt skill、compose、付费适配器调用
  全部沿用这条链接信号。已取消或 runtime closing 时立即取消，只对真实订阅过的 parent 移除监听。
  `CanvasExecutionApi` 八项、宿主 getter、`completeText.signal` 必填契约与正常
  runEngine / placement / flush / RunRecord / launch / cancel 顺序不变。
- **预算只许下降**：第二批新模块必须登记 owner / responsibility / owns / doesNotOwn / publicApi /
  test / budget；legacy 预算按拆分后的实测行数收紧，不允许因接线代码、测试或临时需求上调。

## 结构治理 · 第一批（2026-11-05）

- **凭证只有一个读口**：用户操作走 `ChannelStore` 公共 action；运行态走
  `ChannelRepository.credentials.load(ref)`。执行宿主不得直接创建仓储读 Key，也不得把明文写入 UI/日志。
- **凭证清理顺序不可交换**：渠道删除必须保持“撤路由并中断在飞 → 停用行 → 清所有 refs → 删行”；
  保存 Key 先密文后元数据，删除分组先移行再删密文。失败不能被吞成成功。
- **快照不是事务 owner**：`projectRuntimeSnapshots.ts` 只做只读投影、稳定排序和订阅异常隔离；
  Registry 独占 phase、锁、注册表、commit/recovery/rollback。`committing` 和 `cleanup_failed` 不得 rollback 回旧阶段。
- **runRecorder 不改变执行顺序**：`useCanvasRunRecorder.ts` 只追加引擎外 RunRecord、维护版本账本和构造融合记录；
  正常 `runEngine/placement` 的资产、节点、RunRecord flush 批次和 launch/cancel 顺序不能移入。
- **门禁预算只许下降**：legacy 预算可以低于基线，绝不能高于基线；测试文件不能成为生产逻辑的绕过通道。

## 发布 · GitHub 与自动更新

- **canonical 仓库名是 `heyu1084916812/qinghua-canvas`**：旧 `qinhua-canvas` 只可能由 GitHub
  重定向兜底，不能写进 remote、README、应用内链接或 Tauri updater endpoint。更新检查地址固定为
  `https://github.com/heyu1084916812/qinghua-canvas/releases/latest/download/latest.json`，
  不得带版本号。

## Agent · 过程与落位

- **能力断言与完成声明都必须有确定性证据**：画布动作在承诺“我可以做”或声称“已改好 / 已删除 /
  已生成”之前，必须有本回合 `readCapabilities` / 对应成功工具的账。改名 / 标题 / 名称查询返回
  `supported:false, loaded:[]`，`updateNode` 只改节点参数、不能冒充改名；只读工具不算执行证据，
  `problems` 非空不算成功，`applyPlan` 建图不能冒充“已生成”。带 tool_calls 的同批正文也受同一
  门禁约束，被拒流式草稿必须清掉。动作词表、证据表、补查状态只住
  `agentCanvasClaimGuard.ts`；`agentLoop.ts` 只接线，结构护栏钉住主循环 `≤ 840`、门禁模块 `≤ 420`。

- **展开过程区实时帧与历史帧必须去重**：同一段 reasoning 既可能在 `liveProcess`，也可能已进入
  `processEntriesOf`。只保留更靠后的一帧；实时是历史续写时替换，历史领先时丢弃实时，
  绝不允许上下两块同时显示相同内容。

- **流式内容不能用“状态占位 → 整段结果”的两帧切换**：真实 SSE 分片要边到边追加；
  若渠道最后一次性返回完整过程，最终消息 `messageReveal` 期间也要让最新过程文本继续逐字 reveal。
  不能伪造模型没有返回的思考内容，但也不能把已经返回的整块内容一次铺满。

- **过程行的可见文字与读屏副本不能同时显示**：`TypewriterActivity` 的 `srOnly` 副本必须保持
  `position:absolute + 1px + clip`；CSS 模块拆分后要验证该类真的被导出。视觉验收看文字只出现一次，
  G769 几何判据看读屏副本 `width/height <= 1px`。

- **`applyPlan` 不允许“提交后再报失败”留下半成品**：dispatch 之后的自检失败必须立即回滚，
  并回读画布确认恢复原状。`attach` 复用现有节点时，计划里的 `type` 以画布真实节点类型为准；
  模型把图片写成 `prompt` 不能因此把合法变体流程判失败。工具参数只做确定性的控制字符修复，
  其它 JSON 结构错误仍然拒绝。

- **确认执行 / 检查点继续在续跑模型前必须重新确保对话路由**：`ensureRoute` 成功后要把返回的 route
  显式传给 `AgentLoopDeps`，不能只写缓存再让装配层回头读。工具执行是异步过程，期间渠道表或路由
  缓存可能变化；缓存失效时会退化成空 `channelId`，最终被误报成“渠道已删除（missingChannel）”，
  即使图片 RunRecord 已经成功。

- **生成配方上下文每次调用重建**：`agentToolRecipeContext.ts` 是无 React 纯构建器，优先级
  explicit > planned > sessionPicked > sticky > selected；渠道只按**启用渠道**反查并跟随最终模型；sticky 只在
  最终模型变化时才写（先 remember 到 ref 再落库）；上下文素材只留 `image/*`。`toolCtx()` 必须每次重建，
  任何 per-session 缓存都会让「批准后才执行」的工具看到发消息那一刻的旧快照。

- **"自动续跑失败"的三条调用方都必须转 Job 状态**：发送中 / 用户确认 / 「继续任务」。
  漏掉任何一条，Job 会停在 `waiting_generation` + `pendingCallId`，而不刷新就继续发时 `jobIds` 映射还在，
  `ensureJob` 会**复用**它，把"可能已扣费"静默带过。转态要单独 try/catch，**settle 无条件执行**。
- **`pendingAssetIds` 只许原子追加**：`appendPendingAssetIds`（事务内 load → 去重 → 写回）。
  控制器里**不许**再拼"旧快照 + 新 id"的整份列表写回——那会覆盖掉用户刚删的 id。

- **`queuedTurns` 只放等待项，活动回合必须独立成快照**：`claimNextQueuedTurn` 在同一事务里把队首移出
  `queuedTurns`、写入 `activeTurnId + activeTurn.id`；`AgentQueuePanel` 直接渲染 waiting queue，不再在
  UI 里临时过滤在飞项。完成清活动快照；失败 / 中断 / 恢复把快照原子放回队首。任何队列动作仍要按
  `activeTurnId === turnId` 兜旧快照和迟到点击，否则「引导」会让同一句话执行两遍、双倍扣费。
- **收口顺序：transition 要兜底，settle 无条件执行**。`transitionSessionJob` 抛错会打崩整个收口函数、连返回值都拿不到；
  而 error 态下停止按钮不可用 ⇒ 活动锁泄漏 = 会话永久 busy，无手动恢复路径。
- **`pendingAssetIds` 可以丢写，但附件不会丢**：发送真相是正文 chip（`visualNodeIds = union(pendingAssetIds, mentions)`）。
  **不许**在控制器里加本地写链修它（会把用户刚删的 id 复活）；正解是 store 级原子 append。

- **队列结算失败必须有兜底**：`finishQueuedTurn(false)` 抛错会让活动快照残留，而
  `claimNextQueuedTurn` 在 `activeTurnId / activeTurn` 非空时返回 null ⇒ 该会话队列永久停摆。必须
  "重试一次 → `releaseActiveTurn` 把快照放回队首并清活动标记 → 无论成败 `clearQueueDrain`"，并验证
  **随后真的能再领到**那条 turn；失败后不得在 idle 窗口自动重领。
- **切走会话后不许再推进**：`advanceTaskPlan` 等长流程要在**所有 await 之后、落库之前**复检
  "目标仍是 current"，切走就静默整单退出；`isCurrentSession` 不传时兜底 true（兼容老调用），
  但必须有一条接线护栏防止面板侧把它删了。

- **收口 revision 走三层回退**：`persistedTurn.messageRevision → session.messageRevision → ref`，
  第一层优先是因为收口要绑**落库成功那一次**的 revision；换成"发消息那一刻"会与存储层 CAS 对不上。
- **提交/报数前必须在干净 checkout 验**：`gate-run.ps1 -HeadCheck <hash>`；**并发中间态的绿不算绿**，
  且新工具必须用"已知红 + 已知绿"两个样本校准过才可信。

- **`prepareTurn` 的快照口径**：`session/text/internalControl/signal` 点击瞬间值；`graph/projectId` 每次现取
  （一次调用会取两次快照）；其余依赖是渲染快照；`prepareRoute` 必须 `fresh=true`。
- **浮球 clamp 只允许拖动时看到"含面板的 area"**：激活 / 重新激活 / window resize / ResizeObserver 一律用纯 surface；
  面板开合必须保持 orb 同一引用（`toBe` 断言）。窄视口遮住浮球是设计，不是 bug。
- **拆表后 `session.messages` 恒为空**（`sessionStore.ts:147`）：比对必须走 `messagesFor(sessionId)`，
  并且要反向断言列表行确实为空。

- **初始加载三个守卫**：`alive` / `currentIdRef` / `selectionVersionRef` 必须在 `await loadChannels()` **之后**重判；
  `createSession` 必须用实时渠道（渲染闭包里的渠道可能是空的）；effect 依赖只能 `[projectId, trackRun]`。
- **smoke 截图判定不许用文件名差集**：固定文件名覆盖会让差集永远为空，必须按 mtime/hash 比对或跑前清空目录。

- **启动清理是旁路**：孤儿会话清理做有界重试，全失败也只发**一条** error 提示 + **一条**结构化日志，
  然后照常加载会话。日志只能有一个来源（端口接上后必须删掉面板内联 `logger.log`）。
- **`loopDeps` 的三个端口决定 `visualReview` 补丁不丢**：`toolCtx` 同一引用传入（不许包新箭头）、
  `canvasReviewEnabled` 透传、`nodeRunStates` 是 thunk；六张 per-session 数据全部 thunk 现取。

- **浮球几何：只比宽度的 clamp 会漏掉纯高度变化**。`clampAgentOrbY(point, area, size)` 只夹 Y、X 原样带过；
  `resizeAgentShellForAreaChange` 的 `area` 参数**可选**——不传（面板开合 / 同视口重新激活）就**完全不夹**，
  orb 连引用都不换；传了才夹，且只在 Y 真变时换对象。clamp 必须幂等，`NaN` 不许往下传。
- **compose 层不许有"能力端口"**：`composeAgentToolContext` 只收已建好的 builder 结果，条件键用
  `...(cond ? {k} : {})` 展开，不许写成 `k: maybe`。

- **`taskPlan.save` 的落库投影顺序不可换**：`updateFields → setList → setCurrent`，`updateFields` 返回 null
  时一个投影都不做，非当前会话只 `setList` 不 `setCurrent`，整段必须在 `trackRun` 内。
- **可选键的"存在性"是契约**：`signal` / `perImage` / `taskPlan` 在不存在时**不出键**，不是出 `undefined`。
  写成 `signal: undefined` 会让 `'signal' in input` 由 false 变 true，下游行为漂移。
- **乐观写的回滚目标**是"最后一次成功落库的值"，不是"进入本次写入前的内存值"；并且只有最新意图
  （序号守卫）能修改实时值，旧请求的失败不许冲掉用户后来的点击。

- **四个动作控制器的顺序不在控制器里**：stop / cancel / continueTask / confirm 的编排顺序由
  `agentInterruptSettlement` / `agentContinuationRun` / `agentConfirmationRun` 承载。控制器只负责守卫
  （`stoppingRef` / `confirmingRef` / `inFlightConfirmationRef`，同步占、`finally` 释放）与调用时快照
  （`request` / `target` / `messages`）、thunk 现取（`toolMode()` / `turnTools()` / `turnOrigin`）。
- **`cleanupError` 有两层提示语义**：settlement 控制器发 error「停止任务时清理状态失败：…」，
  stop / cancel 自己的成功提示必须被抑制。出现一条错误提示是正确行为，不要误判为重复提示，也不要"优化"成静默。
- **队列摘掉后失败必须回收消息**：`removeQueuedTurn` 成功后，`cancelQueuedJob` / `settle` / `sendText`
  任一失败或 `sendText` 返回 `undefined`，都要把文本写回草稿（当前会话 `setDraft` 合并、已切走
  `writeDraftForSession`）并发一次 error。只有 send 成功才不写。

- **工具账本调度只认端口**：`agentToolExecution.ts` 的 `createAgentToolExecution` 不读 React、不读单例，
  错误类由 `createBlockedError` 端口传入。语义铁律：无 `jobId` 直接执行且**不查会话**；
  `resolveJobId` 返回同步串时**不触发**回落查询；`pending` 一律 `needs_attention` + 原 outcome 透传；
  `conflict` 取 `reason`、其余失败取 `error`；账本自身异常原对象上抛、不包装。
- **中断收口 origin 必须现场组装**：`interruptOriginFor` 的三元回退要在任何 `await` 之前算完，
  且 `session.messageRevision` 优先于 ref；`clearTurnRefs` 必须清满 6 张 per-session 表
  （abort / deliveredSteers / inFlightConfirmation / currentTurnId / currentTurnJobId / currentTurnRevision）。
  少一张就是"停止无效 / 确认卡复活 / 迟到 steer 串轮 / revision 屏障失效"。
- **素材过滤只许一份实现**：`imageContextAssets()` 是 `image/*` 的唯一规则来源，
  `contextAssetsForGenerated` 与 `runNodes` 都必须调它，不许再写内联 filter。

- **outcome CAS 的生产接口不得带测试钩子**：`applyAgentOutcome()` 只在存储事务内检查 expected
  `messageRevision`。确定性并发测试必须包装测试侧 `StoragePort.transaction` 延迟旧写进入事务，
  期间让新回合 `saveMessages()` 递增版本；旧写放行后只能返回 `conflict`，不得覆盖新消息、
  `pendingConfirmation / continuation / allowedToolNames` 或另一会话历史。

- **中断收口必须 owner-only**：`agentInterruptSettlement.ts` 只在活动锁仍属于本回合时 abort /
  clear drain；最终再判定一次 owner，只有 owner 才删除 per-session refs、应用 snapshot、setMessages、
  清 live 和置 idle。store 的 revision 屏障、原 turnOrigin Job 和 queue token 匹配必须保留。
  store / transition / removeSteers / finishQueuedTurn 任一步失败都不能阻断后续 cleanup，协调器返回
  `{session, cleanupError}`。调用方有 cleanupError 时不得再发“已取消/已停止”成功提示，也不能继续
  引导或直接下一步；否则用户实际看不到失败。Tauri 复验要求 error notice 至少 2 秒仍可见。
- **确认执行只收端口**：`agentConfirmationRun.ts` 自己创建本回合 `AbortController`，begin / finish /
  settlement 必须共用开始时固定的 jobId / turnId / queueTurnId / messageRevision origin；abort 只看
  本地 controller，不能按 session 现找。执行顺序固定为 begin → executing → 账本执行 → 同一
  loopDeps → 生成类 finish → thinking → resume → 自动确认 → outcome → settle。工具副作用未决必须保留
  `needs_attention + pendingCallId`；revision 冲突只能按原 queue + turn token 尝试结算，不能碰新回合。
- **检查点继续只收端口**：`agentContinuationRun.ts` 先复用已有活动锁；需要领取时只有原
  continuation queue token 等于队首才 claim，领取成功后必须用真实 turnId 同时绑定 queueTurnId +
  turnId。origin 固定后必须先 `ensureRoute(session)`，页面重载后的空内存缓存不能直接进 loopDeps；
  路由失败或抛错时显示真实原因，按原 origin 落 failed + `phase: continuation_route`，不得创建
  loopDeps、请求模型或遗留活动锁。路由成功后才迁 planning，后续模型、自动确认、outcome 与错误
  settlement 全部沿用该 origin。自动过程消息只在 `isCurrentSession()` 时写当前 `messages`；
  中止时不得补错误态或结算。
- **重载恢复必须有 Job 身份**：`AgentController.refresh()` 看到仍可恢复的 paused /
  waiting-confirmation 会话时，必须从 `recoverSession()` 按 UI 状态精确回填 jobId + turnId：
  pendingConfirmation 只认 waiting_confirmation，continuation 只认 paused，有 queuedTurnId 时优先
  匹配该 turn，禁止取 `recovered[0]`。direct checkpoint 不得生成一个查不到原 Job 的新 turn。路由失败
  统一走 error outcome，原子清持久 continuation / 工具白名单、迁 Job、清 UI 与活动锁；明确 jobId 但
  `transition()` 返回 null 时必须显式失败，不能把静默漏迁当 applied。
- **自动确认循环只收端口**：`agentAutoConfirmations.ts` 不读取 React refs/state；手动模式或
  显式批准工具原样返回 confirm。自动路径顺序固定为 transition（仅生成类）→ setStatus → execute →
  onMessages → finish（仅生成类）→ resume，resume 必须沿用同一 `AgentLoopDeps`。turnOrigin 每次通过
  provider 取当前回合 jobId / turnId / queueTurnId，不能按 session 现找新 Job；execute 抛错原样上抛，
  不吞、不 onMessages、不 resume。达到 maxSteps 返回原 `max_steps` checkpoint 文案。
- **结果收口只认 controller 身份**：发送、确认执行、检查点继续必须在创建回合时把同一个
  `AbortController` 显式传给 outcome；hook 不得在迟到时从 `abortRefs` 临时取。非当前界面只落库，
  不写 `messages / messageReveal`。迟到 confirm 必须走
  `settleInterruptedConfirmation()` 原子读取最新历史，只给仍存在的 tool call 补 interrupted /
  notStarted，结果插回原 assistant 工具批次；只有旧 `callId` 仍匹配时才清
  `pendingConfirmation / continuation / allowedToolNames`，不写 UI、不迁移 Job 成功。
- **整份历史写库必须有版本门禁**：`messageRevision` 每次真正替换消息递增，普通 outcome 只能通过
  `applyAgentOutcome()` 按 expected revision 同事务写消息 / 确认字段 / steer 删除；冲突不得写 UI 或 Job。
  stop/cancel 必须用 `settleInterruptedSession()` 基于最新历史结算，并推进停止屏障 revision。
  `settleSessionOutcome` 必须绑定 originating queueTurnId + turnId，`sessionActivity` 也只允许完全匹配
  的旧 flow 释放锁。旧 send flow catch 若活动锁已被新回合接管，不得删除 delivered steer、清 live
  状态或覆盖新状态；不能把入口 controller 检查当成整个异步写事务安全。
- **结果收口职责单一**：纯协调器负责消息合并、确认 / 检查点持久化、steer 清理、Job / status 与
  abort 生命周期；`useAgentOutcomeCoordinator` 只装配 refs、SessionStore 和 React 回调。
  只有 message / error / 无 checkpoint stopped 删除 abort，confirm / paused 保留；delivered steers
  只在当前 outcome 收口后移除。确认 / 停止 / 继续执行 UI 不属于该模块。
- **请求准备只产出快照**：`agentTurnRequest.ts` 先落库目标会话用户消息，再准备路由；
- **AgentLoop 依赖装配只能收端口**：`agentLoopInputs.ts` / `agentLoopTrace.ts` /
  `agentLoopDeps.ts` 不持有 React state，不复制 Controller / SessionStore / AgentLoop。
  路由以会话路由缓存为准：`onRouteSucceeded` 后写回缓存并立即生效，不能复用装配闭包里的旧 route 对象；
  候选提升是纯函数，选中项没有 `credentialGroupId` 时必须删除旧分组。`loopDeps` 的
  `turnController` 必须由入口（初次发送 / 确认 / 检查点继续）显式传入，不得按 sessionId 现取。
  `nodeRunStates()` 必须每次读取当前 `execution.nodeStates`（失败态是 AppError），不能捕获 render Map；
  `readResult` 持久失败优先，旧 loopDeps 和 Provider 卸载后仍要看到 live 失败态。
  `applyPlan` 工具结果必须返回 `applied.resolvedNodes`，`agentLoopDeps` 只从这份真实
  localId → nodeId 映射写别名；不得按标题猜测。测试必须同时钉住工具返回字段和别名表写回，
  真实回合碰巧用真实 nodeId 成功不构成别名契约证明。已由 `a25c767` 补链，并用真实工具消息
  `alias_probe → node_ebdbf0a9…1098e` + 同回合 runNode 同 id 验收。
  `onRouteReady` 只在路由成功后触发，由宿主创建 planning Job。它承接上下文、工具探测 / JSON 降级、
  技能 chip、媒体模型、每图拆分、请求分类、工具裁剪和系统提示词，但不得持有 React refs、运行模型循环、
  执行确认或处理结果。`AgentPanel` 继续是 per-session abort / toolMode / turnTools / autoRun /
  explicitMediaModels / contextTrace 的所有者。
- **发送协调不能复制会话真相**：`agentSendFlow` 只负责活动锁、队列结算与异常收口，
  `useAgentSendController` 只装配当前会话、滚动和已有 ports/refs；不得新建第二份 Session、队列或工具执行状态。
  用户消息按目标 `sessionId` 先落库；preclaimed/queueTurnId 成功、空结果或异常结束都必须按原语义释放活动锁。
- **发送收尾必须二次失败安全**：`finishQueuedTurn` 每次发送最多一次；普通成功、空结果、业务异常、
  Job transition 抛错、finish 抛错都必须从 finally 释放活动锁一次。只有 confirm / checkpoint 保留锁。
  清理失败写回错误态，不能因 `void sendText()` 产生未处理 Promise。
- **工具 schema 只有一份**：`toolCatalog.ts` 是工具声明、能力发现和请求裁剪的唯一来源；
  `tools.ts` 只能 re-export 和单向 import，不能为了兼容复制 schema 或 capability 关键词。
- **只读结果只有一份**：画布摘要、素材 MIME、readResult 失败状态和 `asRecord / asStringArray`
  由 `canvasReadTools.ts` 提供；执行层可依赖它，它不得反向依赖 `tools.ts`。
- **展示拆分不得改行为**：活动、生成任务、状态、排队列表迁到独立组件后，`data-agent-*`、className、
  文案、按钮顺序、portal 和键盘行为必须原样；不能借搬家重写交互。
- **AgentPanel 三块视图壳只渲染**：`AgentPanelHeader`、`AgentConversationPane`、`AgentComposerPane`
  不得直接调用 SessionStore、队列 pump、工具执行或持久化；只接收状态与回调。重命名、两步删除、
  共享 `openPicker`、滚动 ref、Composer 高度和发送/停止互斥仍由 `AgentPanel` 协调。
- **AgentPanelView 只组合视图壳**：`AgentPanelView` 只保留外层 `aside`、`data-agent-panel`、Esc 浮层关闭、
  drag/drop 和 Header / Conversation / Composer 顺序；不得读 Store、执行工具、请求模型或持有业务 state。
  props 必须由 AgentPanel 装配，迁移不得改 JSX 结构、className、文案、布局或 CSS。
- **AgentSkillsController 不拥有技能正文或 Job**：`useAgentSkillsController` 只接收显式端口；
  handoff 必须复用 `parseMentions` / `mentionToken`，导入复用 `parseSkillMarkdown` + SkillStore，
  SkillStore 仍是技能正文真相。收藏落库失败不得伪造成功；不得请求模型、修改 Job/队列/确认。
- **AgentAttachmentsController 不拥有节点或附件真相**：`useAgentAttachmentsController` 只能经显式端口
  读写 CanvasStore / AgentSession；handoff 必须先缓冲、过滤已不存在节点、去重后补引用；本地文件与素材库
  必须走同一落位链路；缩略图 objectURL 必须 unmount 回收。不得发送消息、请求模型或修改 Job。
- **AgentChatRouting 只拥有回合内路由派生状态**：`useAgentChatRouting` 不得 import/复制 SessionStore、
  AgentController、JobStore 或 CanvasStore。fresh 计划必须 per-session 单调，旧计划只能返回自身结果，不能写
  cache；`commitChatRoute` 必须同时校验 expected route 对象身份与 allChannels source。缓存项必须保存
  `{route, source}` 并在读取时对同步更新的 source ref 比较，禁止依赖 passive effect 清理来防止旧渠道命中。
  `useLayoutEffect` 只做清场，模型切换、shutdown、渠道变化后的旧 prepare/onRouteSucceeded 均不得复活。
- **AgentTaskPlanController 只拥有直接下一步的 in-flight**：`useAgentTaskPlanController` 只持 per-session
  advancing Set / Promise Map，不复制 Session/Job/Canvas 真相。同一 session 重复调用必须复用同一 Promise；
  确认卡必须用 `statusFor(target.id)` + target，A/B busy 隔离。活动等待最多 60×100ms；`trackRun` 同步 throw
  必须清 advancing 并返回 rejected Promise。`updateSessionFields` 返回 null 时不得 fallback、提前清成功或发送
  隐藏控制消息；只有落库成功后才清 live/status 并 sendText。切会话不取消旧目标，unmount 后停止后续写/发送。
- **AgentModelSelectionController 只拥有模型派生与选择动作**：`useAgentModelSelectionController` 不得复制
  Channel/Session/Canvas/sticky 真相；selectedModelOf 必须每次经 `getCanvasNodes()` + selection 实时读取。
  pickModel/setModelKind 必须捕获 target sessionId，current 为空直接 no-op；写入按 `${sessionId}:${field}` 串行，
  保证快速 A→B 最终 B，旧失败/晚回不能覆盖 B。pickModel 只清目标 route；setModelKind 只有 patch 返回非 null
  成功后才 rememberStickyModel，失败/null 不写 sticky。模型目录、mention、shown/logical/default 只能有单份实现。
- **AgentAutoRunController 只拥有实时 autoRun Map**：`useAgentAutoRunController` 不得复制 Session/Job/确认真相。
  setAutoRun 先乐观写实时值，patch reject/null 必须回滚且不 confirm；成功后必须重查目标仍 current、最新 status
  仍 awaitingConfirm 且显式审批=false，才 confirmLatest。A→B 不得确认 B；确认失败只走既有 status error，
  不得新增不可达专用提示或误报保存失败。
- **AgentSteeringController 只做引导编排**：`useAgentSteeringController` 不得复制 pendingSteers/queuedTurns/
  pendingConfirmation/Job 真相，也不得修改 sendText、queue pump、Job transition 或 SessionStore 事务语义。确认卡路径
  必须保持 remove→apply→cancel→settle→send；草稿路径保持附件回落 queue、settle 后 send、正常 enqueueSteer 后 apply，
  且仅在目标仍是 current 时清草稿。`sessionForQueuedTurn` 必须传递冻结 model/imageModel/videoModel/skill/autoRun；
  sendText 至多一次。事务失败补偿未实现，不得在文档中写成已保证。
- **AgentToolRecipeContext 只做纯构建**：`agentToolRecipeContext.ts` 不得读 React 状态、Store 或闭包快照，
  所有状态必须经调用方传入的 getter 现取；`AgentPanel` 每次 `toolCtx()` 创建一份，禁止按 session 缓存。
  优先级固定 explicit > planned > sessionPicked > sticky > selected（`planned` 不能被跳过）；渠道只按启用渠道
  反查并跟随最终模型；sticky 仅模型变化时写，先 `rememberStickyModel` 再落库，无会话对象只记 ref；上下文素材
  只留 `image/*`；音频/未知类别仍必须返回 undefined。
- **Agent 浮球只在视口变化时按 surface 夹取**：首次激活或 viewport 宽度真实变化才 surface-only clamp；同视口面板
  开合/设置页返回只能重算 panel width，orb 对象与坐标不得移动。viewport token 跨 activation cleanup 保留；
  activation settle 必须按激活时捕获的 shouldClampFinal 决定，不得无条件清 token 或无条件 surface clamp。
- **AgentSessionActionsController 不绕过 lifecycle**：新建会话创建后必须走 `switchTo`，禁止直接
  `setCurrent`；改名和删除晚返回只在目标仍是当前时自动切换。两步删除必须保留活动/队列/确认中门禁；
  `sessions.remove` 成功前不得清 draft/runtime，删除落库后的 refresh / switch / fallback 失败必须清失效选择
  并准确提示一次；无剩余会话时走新建兜底。Hook 只持有编辑态，不得复制 SessionStore / AgentController / Job 真相。
- **AgentComposerController 不拥有业务真相**：`useAgentComposerController` 只管理 draft、mention、
  picker、composer 高度以及 pendingAsset 同步端口；不得 import SessionStore / AgentController /
  ToolRegistry / 队列实现，不得发送消息、请求模型、推进确认或修改 Job。160ms 待发送素材 timer
  必须在切会话和 unmount 清理，旧会话 timer 不得写新会话；draft 与高度算法继续复用
  `agentDraft.ts` / `agentComposerLayout.ts`。
- **AgentConversationController 不拥有业务真相**：`useAgentConversationController` 只管理 reveal、
  步骤展开、滚动跟随、jump reset 和 `visibleItems` 派生；不得 import SessionStore / AgentController /
  ToolRegistry / 队列实现，不得请求模型、改 Job、落库或推进确认。定时与滚动算法只调用
  `agentOutputReveal.ts` / `agentConversationScroll.ts`，迁移不得改 JSX、DOM、data 属性、className、
  文案、布局或 CSS。
- **AgentSessionLifecycle 不拥有会话真相**：`useAgentSessionLifecycle` 只持有一套 React 投影
  `list / current / messages / listRef / currentIdRef / selectionVersionRef`；SessionStore 与 AgentController
  仍是唯一真相，AgentPanel 不得再保留第二套同名 state/ref。`refresh` 必须返回 `{ rows, applied }`，只有最新
  refresh 能写 list；旧 rows 不得驱动 current/自动切换。`switchTo` 必须用 latest-request 序号拒绝慢返回旧结果，
  成功删除写 discarded tombstone，refresh / setList / applySessionSnapshot / pending switch 都不得复活已删行。
  patch/snapshot 必须同步 list/current；切会话先清 Composer 旧输入与 timer，再按新会话 `pendingAssetIds`
  恢复已存草稿；异步改名、保存、切换晚返回都不得把用户当前选择强行切回旧会话。
- **agentInitialLoad 只在仍拥有选择时提交**：初始会话恢复由 `agentInitialLoad.ts` 协调，必须以 selection
  version + `currentIdRef` 在 channels/presets/sessions.get/兜底创建各异步恢复点校验所有权；失去 ownership
  后不得写 list/current/messages。已创建但未展示的初始 session 必须经 lifecycle remove 清理并写 tombstone；
  清理持续失败只允许保留 `cleanupError` + warn，不得伪造成功。
- **队列 hook 不拥有队列真相**：`useAgentQueueController` 只做 React 适配；Session/Controller 是唯一真相，
  队列领取后必须绑定真实 `turnId`，附件在入队事务内冻结并消费，不能因为拆 hook 产生第二份队列。
- **画布执行模块不能重试付费请求**：`agentCanvasRun` 必须保持 preflight → 同波并发 → `store.flush()`
  → RunRecord 对账；“没有留下记录”只允许延迟读取/报错，不能重发 runNode。`agentVisualReview`
  无路由、读图失败或无目标图时必须返回不可验收，不能伪造通过。
- **ChannelError 不得先取 Error.message**：渠道错误是带结构化 `appError` 的 Error；AgentLoop、画布 Agent
  运行、记忆写入和所有错误展示必须走 `errText` / `asAppError`，先翻 HTTP status + body，禁止把
  `[channel] http` 调试串泄漏到 Job 或 UI。
- **release gate 才可绕过单实例**：仅 `QINGHUA_RELEASE_GATE=1` 跳过 single-instance 并使用独立端口；
  正常用户启动固定 18765、保留单实例。gate 的 store、maintenance、WebView、health 和安装器端口必须一致。
  Canvas 网关正常版固定 18766；gate 默认 18768，并支持 `QINGHUA_CANVAS_GATEWAY_PORT`，配置/info/MCP
  命令必须读取同一端口。
- **启动迁移只能有界重试**：共享库刚启动时 Agent 消息拆表迁移可短重试 3 次（250/500ms），最终失败必须
  原样抛出并记录；不得无限重试或把真实存储错误吞成成功。
- **AgentHost 必须跨路由常驻**：AppShell 只能渲染通用 `AgentHostOutlet`，不得 import
  `workbenches/canvas/*`。每 projectId 一个 stable host record；CanvasPage bridge 卸载时只 deactivate，
  非活动 panel 仅 `hidden`，不能 remove / 卸载 AgentPanel。StrictMode cleanup 同样只 deactivate；HMR 才
  显式 abort/dispose 全部项目 runtime。
- **关闭先拒新工作，再 abort，再等完整 Promise**：共享 `taskLifecycle` 标记 closing 必须先于 abort。
  ExecutionRuntime 同时等待 engine 与画布 operations；AgentPanel 还等待 queue enqueue/remove/edit/claim/
  finish/pump、Session create/rename/delete/patch、任务计划、引导、附件、技能、收藏与 sticky 模型写。
  draft / composer 同步写走 `runSync`；fire-and-forget 必须注册并 catch。lifecycle idle 与最终 flush
  必须合成同一个关闭屏障和同一个 timeout：flush pending 时不能 reopen / finalize，超时也不取消 flush。
  AgentPanel 使用 `agentPanelShutdown`，不得再写成“先 lifecycle 超时、后屏障外 flush”。
- **slot 只能有一个 owner**：只有 active host 能写 `data-agent-shell-active`、宽度和 resize 属性；
  inactive host / 旧 cleanup 不得删除或覆盖新 owner。离开画布后 slot 宽必须回到 0；A/B 项目并存时
  未打开 Agent 的 active host 也让 slot 保持 0。
- **执行 runtime 不跟 Provider ref 死**：`useExecution` 的 controller registry、running plans、取消索引
  和 version baseline 由项目级 runtime 持有。常驻 host 的 execution adapter 可复用捕获闭包，但
  `nodeStates / nodeStateOf / isRunning` 必须每次读 live state；禁止把 render 快照冻结后跨路由使用，
  否则后台失败态、取消和版本连续性都会失效。runtime tombstone 阻止旧 runNode / 生成入口复活；
  只有合法 CanvasPage 激活能建立新代际。
- **handoff 与 panel id 按项目隔离**：`agentHandoff` / `agentSkillHandoff` 必须带 projectId 分桶，
  panel id 必须 project-scoped。多 host 并存时，后台 Agent 不能消费当前项目的节点引用或技能交接。
- **项目删除必须 prepare → 仓储 → commit**：prepare 先同步阻断并等待 idle；只有仓储成功才 finalize /
  purge。调用前必须一次性 claim 全部 projectId；任一已持锁时整体抛 `ProjectRuntimeBusyError`，不允许
  部分项目进入 draining。失败 rollback；有在途 Promise / flush 时不能假装重开，真正 idle 并恢复后才释放
  项目锁。`commit()` 必须返回 `cleanup_complete / cleanup_failed` 结构化结果；仓储 work 成功而 cleanup
  失败时保留 registration、项目锁与未完成 finalize，抛 `ProjectRuntimeCleanupError`，禁止当普通成功，
  也禁止说成仓储删除失败。同一 projectId 集合再次操作只重试 cleanup，返回先前 work 结果，不重复删除。
  成功后清 activeCanvas / handoff / store；当前画布 replace `/projects`，失败保留原路由。
- **shutdown 中的注册只能复用或加入**：同 project/key 的 `registerProjectRuntime` 必须返回现有旧 generation，
  绝不能覆盖 map；不同 key 注册也必须立即加入同一 shutdown 并被 commit 扫描。commit 要循环吸收迟到
  generation、等待 idle 后一起 finalize。work 成功后清理异常不得让 UI 反向误报仓储删除失败。
- **late control 要有真实状态与边界**：每个 prepared control 记录 idle / finalized / error；
  prepare、recovery、commit 的等待全部经过统一 shutdown timeout。resolve 后才允许 finalize；reject 或
  pending/timeout 一律 cleanup_failed，不得 finalize、删注册或释放锁，之后仍可用同一 disposal 重试。
- **recovery 不得冒充 cleanup**：prepare / rollback 失败进入 `recovering / recovery_failed`，对应
  `workCommitted=false`。恢复失败保留锁与 registration，但重新执行删除时必须先 reopen 旧 runtime，
  再重新跑 prepare 与仓储 work。只有仓储 work 已成功后的 finalize 失败才是 `cleanup_failed` /
  `workCommitted=true`。
- **pending 快照只能由 registry 产生**：AppShell 全局入口和页面局部按钮都从同一可订阅快照读取
  operationId、projectIds、status、workCommitted、retryable、work/recovery reason。页面不得自行保存
  projectIds 作为重试真相。子集、混合集合或包含其他 active operation 的 retry 抛
  `ProjectRuntimeRetryScopeError`，完全不相关集合才 no-op。
- **commit 阶段门不可绕过**：只有 `prepared / cleanup_failed / 同一 commitPromise 的 committing`
  可进入 commit。`preparing / recovering / recovery_failed` 抛 `ProjectRuntimeCommitStateError`，
  不得改 phase、`workCommitted`、锁、注册或 pending。并发 commit 必须返回同一 Promise，finalize /
  release / 注册移除各一次。`committing` 快照为 `retryable=false`，所有入口显示“清理中…”且禁用。
- **combined child 逐项 finalize**：组合控制必须记录每个 child 的 finalized 位，canFinalize/finalize
  只看未完成 child。部分失败后第二次只重试未完成项；全部成功后才能 releaseFinalized。releaseFinalized
  也必须逐 child 记录 released 位，抛错进入 cleanup_failed 后跳过已释放项。ProjectRuntimeRegistry 的
  prepared runtime 使用同一 released 契约，A 已成功不能因 B 失败而重复 release。
- **项目状态只由 cleanup completion 收尾**：registry 在 finalize / release / 注册移除 / 锁释放 /
  pending 清空后发出唯一 completion。AppShell 用最新 pathname 调
  `finalizeCommittedProjectRuntimes`，清 activeCanvas、两类 handoff、canvas store，仅当前路由正好是
  被删画布才 `replace('/projects')`。`workCommitted=false` 的 recovery 成功和 HMR runtime-only
  dispose 不触发破坏性清理；页面与全局重试不得各清一遍。
- **注册表按代际条件删除**：AgentHostRegistry 与 ProjectRuntimeRegistry 都带 generation。HMR 先同步失效
  旧代际，再异步等待；旧 cleanup 只能在 capture token 仍匹配时删除。新代际不能被迟到 dispose 抹掉。
- **shutdown 期间冻结 host generation**：项目操作开始即 freeze 当前 token；HMR 和 bridge 重挂载只能更新
  payload，不能换 generation。部分 finalize 成功但整体 cleanup 失败时，upsert 必须返回不落表的冻结句柄，
  不得重新长出 host；整体 commit 成功后才释放冻结，rollback 重开时也释放。StrictMode 只 deactivate。
- **激活重 clamp，面板开合不推球**：`active false -> true`、当前可见 surface 挂载与视口变化时按真实
  surface 重新 clamp；普通面板打开/收起只扩缩 shell，不能推动已有浮球坐标。
- **关闭 Agent 面板不能卸载运行宿主**：收起只给 `AgentDock` 的宿主加 `hidden`；状态、AbortController、
  队列、确认、草稿继续存在。壳层展开动画由独立 active 状态驱动，不能靠重新挂载制造首帧。
- **用户消息按 sessionId 先落库**：路由与模型请求之前保存；后台会话从自己的 `agentMessages` 读历史。
  路由失败仍保留消息，但不创建 Job。模型窗口裁剪不得改写完整历史。
- **工具调用必须唯一有序配对**：每个 `callId` 恰好一条 tool result。确认前当前调用不写结果；批准后按原顺序
  补当前真实结果和后续 `notStarted`；取消/中断一次补齐。任何已落结果分支都要登记 handled。
- **自动确认只认生成白名单**：只有 `runNode / runFrom` 可在自动模式免人工确认；删除、改节点、记忆写入必须人工点。
- **画布副作用先过持久化屏障**：applyPlan / updateNode / slice / split 等先 `store.flush()`，再完成工具账本。
  flush 失败保留待写批次；副作用结果未知时转 `needs_attention`，不能记成可重试 failed。
- **readResult 以 RunRecord 最近状态为准**：瞬时 `execution.nodeStates` 只兜底；最近失败必须优先于旧产物。
- **请求分档决定摘要与工具**：`simple_generate` 不扫描全图；`reference_edit` 只带引用节点和
  必要上游；`design_research` 不扫描画布；`canvas_operation / complex_plan` 才加载全量。
  工具声明必须用 `agentToolsForRequestMode()` 同步裁剪，不能只裁提示词。
- **工具白名单在执行层生效**：`agentLoop` 只接受本轮 `deps.tools` 中声明过的工具；JSON 降级、
  人工确认续跑和轮数继续都必须沿用同一份本轮工具集，不能退回全量工具。确认 / 检查点
  必须把 `allowedToolNames` 随会话落库，重载后恢复；名单缺失时失败关闭。
- **技能只认当前正文 chip**：presets 默认技能和旧会话 `skillId` 不得自动注入。技能库交接
  也必须落成正文 chip，不能靠隐藏默认值生效。
- **设计调研不越权**：只检索已启用本地灵感源和用户提供的公开 URL；不读取 Cookie / 私密
  Board，不把公开页面解析宣称为全站搜索。保存参考时先验证图片 MIME，再写 assets 与素材库。
- **调研出站必须 `publicOnly`**：字面量 URL 先过共享公网守卫；桌面请求必须由 Rust 解析 DNS
  并逐跳检查重定向，图片 URL 也走同一路径。每一跳必须绑定本次解析出的全部公开地址、禁用系统
  代理，图片离开视口后还要取消请求并释放 object URL。浏览器没有桌面校验时不得退回普通
  `fetch`，必须失败关闭；重定向后的最终 URL 必须回传给页面，相对图片地址按最终 URL 解析。
- **调研保存必须原子并回读**：`assets + assetLibrary + assetTags` 在一个事务里完成，回读
  hash / MIME / 字节 / 标签；任何一步失败不能留下半份收藏。最后报告可持久化，加载与新一轮运行
  之间必须用操作序号防旧数据回写。预览与保存共用 2000 万像素上限；关闭面板要 abort 保存，
  且取得字节后、事务开始前和事务每个异步写操作后都要再检查取消信号，抛错必须回滚整个事务。
- **Harness runtime 不属于产品范围**：画布 Agent 必须继续使用现有 `agentLoop`；不接
  DeepSeek Harness Worker、ACP/MCP sidecar、外部 runtime 或签名资源包，也不替换主循环。
  已完成的 Agent 面板、Controller、工具、路由和记忆端口只服务当前循环。
- **计划卡固定在滚动区外**：`TaskPlanCard` 放在 `planDock`，不能作为 `[data-agent-content]` 的子项。
- **流式过程不造内容**：只显示供应商公开返回的 reasoning/content/tool delta；收起行只保留最新一句。
- **已有输出的流不换渠道**：出现首个 delta 后任何错误都收口为 `execution/accepted`。
- **“直接下一步”走状态机**：调用 `advanceAgentTaskPlanAfterReview()`，内部指令必须 `hiddenFromConversation`。
- **视觉验收模型独立选路**：只保存逻辑模型名，运行时重新 RoutePlan。不能凭目录 `text-only` 提前拒绝；
  先读真实目标图，有图就按真实 route 发请求，无图报缺素材，上游拒图才报请求失败。
- **画布巡检默认关闭且按需触发**：`agent:canvas-review` 只保存开关偏好；开启才向模型提供
  `visualReview`，且只在当前消息明确要求巡检时调用。关闭时 native / JSON 工具声明和
  `AgentToolContext.visualReview` 必须同时移除；不得创建定时器、后台任务或离开页面后继续巡检。

- **子边分类必须复用节点索引**：不能在每处理一条边时重新 `indexNodes()`；子边集合按图缓存，视口变化只改路径坐标。
- **创作面板只有默认 / 展开两档**：`panelStandard` 固定 360px 设计值，`panelExpanded`
  取 640px 与 `--panel-available-h` 的较小值；内容不能撑出第三档，切节点 / 重开回默认档。
- **固定面板里的编辑器不能 autoGrow**：CreationPanel 使用 `autoGrow=false`，提示词区、
  提示词框、编辑器共同吃掉剩余高度，长文本只在编辑器内滚动，底部参数和生成按钮不得被挤出。
- **展开符号与滚动条共用右侧窄轨**：只有编辑器内容超出默认可视高度时才显示上下箭头。
  原生滚动条顶部保留一个透明起始格，符号叠在该格上，轨道从下方开始；文字区域不能被
  顶部横栏压短。顶部格只留 16px。短文本不渲染符号、不留空栏。滚动条保持 6px 设计宽度；
  右侧内边距要扣掉滚动条宽度，使两侧视觉留白一致，符号中心也必须对准滚动条轴线。
- **通用 MentionEditor 重挂载仍要补量**：需要 autoGrow 的编辑器必须先填内容，
  再按 `scrollHeight` 补一次高度；autoGrow 只依赖 value 变化会量到空编辑器的一行高度。
- **画布性能门禁看生产构建**：300/600/1000 节点需记录 DOM、端口 hit 数、长任务、p95 帧时间与堆占用；
  开发版帧率只能作为回归烟雾，不能当用户体验指标。
- **pointermove 不允许全图写样式**：端口层只更新当前活动节点；所有高频指针工作用 rAF 合并。
- **视口变化不能回灌主画布组件**：React Flow 自管 transform；`FlowViewportController` 只同步外部命令。
  `zoom` 不得进入节点 data，否则滚轮会重建全图节点。
- **低倍率必须走摘要层**：18% 进入 / 28% 退出的滞回不可删除；粗粒度节点不挂完整内容，
  主边由单层世界坐标 SVG 绘制。低倍率端口只保留选中节点，切回高倍率恢复完整节点与 RF 边。

- **结果耗时必须覆盖当前用户回合**：结果上方从当前用户回合最早 `startedAt` 算到当前回复；
  不能使用过程条目首次 `finishedAt`。
- **低倍率端点命中不能继续用 91px 整块**：视觉圆点固定屏幕尺寸，低于 35% 时只接受圆点附近命中；
  节点中央必须留给选择和移动。
- **组内参考图横向基准看容器**：`originBesideAttached()` 使用世界坐标，并把祖先容器右边界纳入横向基准。
- **端点空白菜单不再列已有节点**：`linkMenuSections()` 只返回 `create`；直接拖到已有节点的连线不受影响。

- **65535 对话请求不能从工具调用中间开窗**：`trimOrphanToolMessages()` 必须先回到完整
  user 回合；对话 Key 放主槽，502/503/504 仅允许同请求安全重试一次。
- **消息时间与操作不得塞进气泡**：用户和助手使用同一套 `msgMeta`，默认隐藏，
  hover / focus-within 才显示时间与复制；重试只属于助手。
- **过程实时态只属于最新回合**：历史过程块必须冻结，不能因当前会话新任务再次闪动或重播；
  运行中可展开，但展开列表只显示当前行之前的记录，避免重复。
- **任务时长从用户请求起算**：`startedAt` 优先取本轮用户消息时间，`finishedAt` 取最终回复时间；
  只有运行中的最新回合每秒更新，完成后保持静态。
- **落地自检必须使用世界坐标**：`toGraphView()` 要先调用 `toWorldRectInGraph()`；分组子节点
  的局部坐标不能直接与顶层节点比较，否则会误报重叠并触发不必要的移动。
- **普通移动就近，自动排列保持方向**：`avoidRectOverlap()` 默认 `nearest`；
  `arrangeNodes / resizeNodes` 显式传 `right`。用户可见文案只用节点标题，不展示内部 id。

## 渠道 · 模型选路

- **导入协议不能变成任意代码执行**：`qinghua.protocol/v1` 只允许固定鉴权、请求方法、
  相对路径、白名单模板变量和简化 JSONPath；禁止脚本、OAuth、WebSocket、跨域路径。
  `declarative-http` 适配器发送前必须再次拒绝绝对 URL 与 `..` 路径。提交付费请求后的
  网络超时 / 5xx 只能 `execution/accepted`，不得自动重发。
- **recipe 必须随自建协议持久化**：route 组装读取 `ProtocolDefinition.recipe`；reload、
  backup 或 catalog rebuild 丢失 recipe 会把已导入协议降成空的 OpenAI 兼容声明。
- **SoonStudio 异步错误要读内层**：`status=completed` 的响应仍可能在
  `response.body.error` 里给协议或分组错误。只有明确出现
  `gemini_native_request_required / Use POST /v1beta/models/...` 时，Gemini 图片才允许
  补发一次原生 `generateContent`；不得重发 `/images/generations`。其他错误直接保留原文，
  不能伪装成 `execution/accepted`。Gemini 异步请求不混发 GPT Image 的像素 `size`。
- **模型验证超时不能冒充生图超时**：`VERIFY_TIMEOUT_MS = 10s` 只给 verify / listModels；
  异步生图提交走 `IMAGE_GENERATE_TIMEOUT_MS`，单次任务查询走
  `IMAGE_TASK_POLL_TIMEOUT_MS`。提交请求超时只能显示“可能已被上游接收”，不得
  写成“已经提交”后再自动重发。
- **文本工具只认当前启用渠道的真实提供者**：`resolveTextRoute` 接收节点旧渠道作为“首选”，
  但只有该渠道确实提供模型时才保留；否则从其余启用渠道重新解析。全部不支持时返回 `null`，
  `completeText` 必须在本地报 `missingModel`，不得回退旧渠道再请求。
- **面板工具目标必须显式传入**：`usePromptTools.run` 的第三个参数是本次调用的
  `channelId + model`，面板按钮必须使用当前显示目标；无目标时传空串以清空后备值。
- **提示词状态 chip 不改语义**：节点和创作面板共用矩形图标 chip + “已链接 N 个”，
  样式对齐 `MentionEditor` 的 @ 引用 chip；不要退化为纯文字胶囊。
- **勾选优先于拉取缓存**：渠道 `models` 非空时，模型能力与选路只能从这份清单取；
  `modelCache` 仅用于勾选为空时的兼容兜底。显式 `modelMap` 仍是可路由声明，但执行分组
  不支持该模型时必须在本地报 `missingModel`。
- **文本节点渠道不是权威**：`completeText` 以逻辑模型重新解析启用渠道，旧节点
  `channelId` 只作偏好提示。这样可以先选模型、后改渠道勾选，不会把未启用模型发给旧渠道。
- **旧 `channelId` 回退只在画布执行层开启**：`resolveNodeRoute` 默认仍要求显式渠道硬成功；
  仅 `CanvasExecutionProvider` 传 `fallbackFromExplicit=true`。只有旧渠道缺 Key / 停用 /
  不支持模型，且其他启用渠道确有同一模型时才改走全局路由；否则保留原明确失败原因。
- **总日志跨项目筛选必须显式声明**：只有总日志查询带 `aggregate=true`；
  工作台私有日志仍必须绑定 `projectId + workbench`，不得为修筛选项放宽整个查询层。

## Canvas · 空槽与灯箱

- **画布预设是底色和点阵成对出现**：自定义画布色、点阵色、节点底色都必须按
  `light / dark` 分开存储；切换主题不能复用另一主题的自定义值。

- **运行中的空节点仍是“已占用”**：空槽判据除了 `assetHash` 为空，还必须排除
  `reservedNodeIds`。执行宿主把 `queued / running` 状态与所有活动计划的 `taskToNode`
  落点取并集；连续点击只能创建新的承载节点，不能把多条计划写到同一节点。
- **缩略图点击不能被舞台手势吞掉**：缩略图按钮在 pointerdown / click 两阶段阻止冒泡；
  缩略图条无边框、透明底、零内距。
- **同 gallery 换图不得先放大旧图**：URL 解码期间保留上一帧 `natural / vp`；
  新图 `onLoad` 后再一次性替换尺寸并重新 fit。
- **旋转绕图片中心**：旋转模式的灯光框 `transform-origin` 是 `50% 50%`；
  回归测试比较 `offsetWidth / offsetHeight` 的中心，不使用旋转后的 bounding rect。

## SoonStudio · 异步图片

- **completed 外层可能直接带图**：真实响应存在
  `response.body.data[].url` 这种最终产物直接返回的形态。图片遍历必须进入
  `response / body`；有直接 URL 就先下载，不能因为没有内层 task_id 立即报错。
- **媒体认证按同源边界发送**：只有下载 URL 与渠道 baseUrl 同源时才带渠道认证；
  第三方 CDN / 对象存储不得收到 API Key。
- **Gemini 参考图走任务接口**：SoonStudio 的 Gemini 图生图使用
  `images/edits?async=true` + `Prefer: respond-async`，结果从 `images/tasks/:id` 查询。
  不在带参考图的 4K 请求上直接调用原生 `generateContent`，避免长连接中断后无法恢复结果。
- **已受理响应先取任务号再轮询**：兼容 `task_id / taskId / jobId / job_id` 与顶层或 `data` 内嵌；
  有 `pollUrl / poll_url` 时按站点 origin 解析，没有时才回退 `images/tasks/:id`。历史失败记录
  不自动追改；提交后的请求仍不得因解析、轮询或重启风险自动重发。
- **外层 completed 还要查内层结果任务**：`/api/studio/async-responses/:jobId` 的
  `status=completed` 只表示代理任务结束；从 `response.body.task_id` 继续请求
  `/v1/images/tasks/:taskId` 才是最终图。最终结果可能位于 `data.data.data`，图片字段可能是
  `image_url / output_url / file_url`。
- **目录与灯箱状态各有唯一入口**：LibTV 目录缓存 URL 必须带版本键；多选灯箱缩略图直接使用
  gallery index，不重建 gallery、不复制第二份选中态。

## Agent · 确认与停止

- **Agent 投递偏好是全局持久偏好**：`queue | steer` 住 `presets/agent:delivery`，
  默认 `steer`；Agent 面板不得再出现第二套本地切换。`Ctrl/Cmd+Enter` 只对本次取反。
- **执行 Promise 必须覆盖落库**：`CanvasExecutionProvider.launch()` 在 `startRun()` 后
  `await store.flush()`，否则 Agent 会在一张图已经成功、RunRecord 仍在防抖队列时误报
  “没有留下记录”。Agent 对账前再 flush 一次；重试只读存储，不重发请求。
- **运行状态条只展示真实状态**：一行默认、最多展开五步；工具步骤取当前用户回合之后，
  不展示模型隐藏思维链，也不虚构生成步骤。
- **内容滚动与固定 footer 分层**：任务计划、消息、确认卡、待引导和队列都属于
  `[data-agent-content]`；对话模型行与 composer 留在滚动区外并禁止收缩。
  动态内容只让内容区滚动，不能把输入框挤出 Agent 浮窗。
- **自动模式只绕过付费生成确认**：`proposeTaskPlan`、`requestTaskConfirmation(review)`
  与 `clarification` 都必须由用户亲自确认；自动模式不能替用户验收步骤结果。
  达到自动执行上限时转检查点，不显示新的付费确认卡。
- **计划一次只推进一步**：`done` 不自动启动下一步；跨步骤启动、未开始就完成都必须拒绝。
  旧坏顺序读回时收回后续 pending，进度卡不得同时出现多个进行中。
- **结果待验收是硬门禁**：`runNode / runFrom` 成功后当前步骤写 `resultsReadyAt`；未写 `reviewApprovedAt` 前禁止
  `applyPlan / runNode / runFrom` 进入下一阶段。计划卡必须由 `resultsReadyAt` 直接显示 sticky“正在等你验收”，
  不能等模型补发确认。用户明确要求整组统一比例时，`applyPlan` 前写入全部新建图片生成节点，`runNode / runFrom` 前再校验。
- **验收默认关闭，只有显式 true 才开启**：旧计划缺少 `requiresConfirmation` 时不得
  默认要求验收。用户确认 review 时允许同时补写 `resultsReadyAt` 与
  `reviewApprovedAt`，避免非生成步骤因缺少产出时间而永久卡住。
- **确认卡不是长文墙**：编号项与长句必须拆成短行；计划前提进入 `assumptions`，
  不得把未经用户确认的审美判断写成事实。
- **Composer 投递模式必须可见**：忙碌默认 queue，可切 steer；`Ctrl/Cmd+Enter`
  对本次提交使用相反模式。普通运行中 steer 原子写 pending steer；停在确认卡时先取消
  未执行动作，再作为新回合立即发送；带新素材回落 queue。
- **确认卡与 pending steer 互斥**：旧数据冲突要转回排队项并补 `tool(canceled)`；
  队列满时整行保持原状，不做半恢复。刷新修复返回空时必须回库重读，避免并发刷新用旧快照复活确认卡。
- **编辑排队消息保序**：只更新同一 turnId 的正文，不重建队列项、不改冻结模型与技能。
- **浮球在浮窗展开时仍常驻**：`AgentDock` 不得用 `open ? null` 卸载入口；浮球保持原坐标，
  展开态点击即收起。展开态拖动浮球时，每步都要用 `openAgentPanel()` 重算浮窗，保持工作区间距与边界。
- **计划是一份持久数据**：复杂任务用 `AgentSession.taskPlan` 保存稳定 stepId、当前步骤与状态；
  `proposeTaskPlan` 必须用户确认，`updateTaskStep` 才是进度真相源，正文不能代替进度卡。
- **计划与中途确认不可自动代点**：自动生成模式也只自动扣费确认，不得越过
  `proposeTaskPlan / requestTaskConfirmation` 的用户批准。
- **验收步骤可打勾但验收后仍只读**：`visualReview` 后只允许 `updateTaskStep` 收口计划；
  其他写画布和付费工具必须停止同一轮自动执行。
- **未绑定套件不做套件验收**：无 `suiteContextAvailable` 时，品牌问题、套件 limitations、
  相关摘要都要过滤并重算 verdict；用户可见字段不得出现 `node_...`，无标题目标用“目标图片 N”。
- **确认批准固定两步**：`waiting_confirmation → planning → waiting_generation`。写操作不能
  直接从等待确认跳到等待生成；`rememberMemory` 只回到 `planning`。唯一迁移表在
  `domain/agent/confirmation#confirmationApprovalSteps`。
- **取消不续跑**：确认卡取消只补配对 `tool(canceled)` 结果并结束当前 AgentJob，不得调用
  `resumeAgentTurn`，否则模型会换方案继续建节点。
- **停止是一次完整收口**：先 abort，再清 `pendingConfirmation / continuation / pendingSteers`、
  取消 Job、结束队列活动锁；重开 Agent 或刷新后旧确认卡不能复活。
- **迟到回写必须有身份校验**：结果协调器（原 `handleOutcome`）只接受创建本轮时的同一个 AbortController；
  停止后的旧结果不能重新写确认卡、检查点或运行态。

## 全局设置 · 模型服务

- **#1320 服务商卡片横向排列**，搜索和筛选保留，末尾提供添加入口。仅启用渠道显示状态圆点。
  工作区自身滚动，弹窗按可见区域定位。四格各自滚动，选择单一模态后全宽查看。
- **资料浮层是模型服务区域里的草稿态弹窗**：定位矩形来自 `[data-settings-workarea]`，宽 360px、
  四周至少 24px；
  名称与头像只在“保存”时落库。取消、Esc、点遮罩都丢弃；抽屉打开时焦点进入，Tab 焦点留在抽屉内。
- **内置服务固定 id 与协议，不固定名称/头像**：`seedBuiltins()` 不得把用户改过的名称重置回预设值；
  删除仍由仓储硬拒绝。

## canvas · 通用

- **Agent 浮球与浮窗是两份坐标**：收起浮窗只把 `open` 置 false，禁止把球移动到面板右下角；
  展开时以球为锚点重新计算浮窗位置，并统一走 `clampAgentPanel()`。真实回归要求拖动后
  关闭再打开，球的 rect 前后一致。
- **执行引擎**：`runEngine<TTask,TCommand>` 对工作台命令零认知，**落位/写回全委托注入的 `ExecutionPlacement`**（canvas → `CanvasPlacement`，comic → `ComicPlacement`）。
- **生成节点本体 = 媒体框（§6.8）**：参数/提示词/生成按钮全在下方创作面板；节点框尺寸只等于内容，标题在左上外侧、像素在右上外侧。标签由 `FlowNodeHeaderLayer` 画在 React Flow 外层，不能塞回节点内部，也不能依赖被 paint containment 裁掉的卡外 DOM。**发现「两套 UI」时修法是减重，不是给旧的那套加壳。**
- **节点内部统一 `--node-fill`**：浅色 `#ececec`、深色 `#222222`；素材舞台用 `--node-inset`、控件用 `--node-control`，边框用 `--node-border` / `--node-border-inner`，主操作用 `--node-action`。不要让单个节点重新写 `--bg-surface`，否则同屏会出现白卡与灰卡两套语言。循环的开关使用中性控件，不是整块亮白主按钮。批量空态 / 边界用实线，不再画虚线。节点 UI 无投影、1px 细描边、选中黑边框（非蓝）、参数文字 600、`max-content`。
- **可拖动把手内的文字必须 `user-select:none`**：否则原生文本拖拽（`dragstart`→`pointercancel`）掐断自定义指针流（G15/G16/G17 根因）。判据：捕获事件流看有没有 `pointerup`。
- **`beginPlan/endPlan` 不可嵌套**（`activePlan` 是单个变量）⇒ 批量落节点由调用方整批开一次计划，且计划区间内不夹 `await`。
- **★★★ React Flow 自带的键盘无障碍必须关着（`disableKeyboardA11y`）**：它在"有选中节点"时会渲染自己的选择框并**自动 focus 它**，那个框的 `onKeyDown` 里有一整套**方向键移动选中节点**（`useMoveSelectedNodes`：每次 **5px**、`Shift` ×4 = 20px，**不看 Alt / Ctrl**）。本项目的键盘**从来是自己那一套**（窗口级监听 + 选中集合当 roving focus + 自己的 aria-live）⇒ 开着它就是**第二份实现**在偷偷改数据：按一下普通方向键（语义是"切换选中"）节点被挪 5px、`Alt+→` 变成 6px、`Ctrl+Alt+→` 改尺寸的同时位置被挪 5px。见对账 #449 与冒烟 **G152**。
- **★★★ 撤销 / 重做的落库不许再叠 `patch.changes`**：`toPersistPlan` 对 `patch` 一律**取 `after` 里那一行**。撤销走的是 `group.inverse`，它的 `changes` 装的是**改动前的旧值**，叠回去就是"内存退回了、库里停在改动后"（刷新一次撤销白做）。注意 `node.move` 每帧都带 **x 和 y 两个键**，所以症状常表现为"只错一轴"。判据必须读**库里的行**，只读内存 / DOM 永远绿着（对账 #449）。
- **★★★ 画布上有三份"位置"**：**内存（store）**、**库（IndexedDB，800ms 防抖）**、**React Flow 自己的内部位置**（节点的 `transform`）。三者会短时不一致，只看一份就会误判（第一版探针把"视口平移"读成了"节点被挪了"）。DEV 构建里挂了 `window.__canvasDebug()`（节点 id/type/parentId/坐标 + 选中集合 + 撤销 / 重做栈，生产构建不含）—— 量画布行为先拿它当权威，再按需对齐另外两份。
- **★★ 容器子节点不是"顶层节点"**：点分组内部命中的是**子节点**（`parentId` 非空），它的坐标是**局部**的、尺寸归容器布局 ⇒ 键盘微移 / 改尺寸**刻意不动它**。写探针 / 冒烟时"点谁就量谁"会得到一排 Δ=0 的假象，要按**应用真正选中的那个顶层节点**量（对账 #449）。
- **模板套用幂等**：判据必须落**持久数据**（hydrate 结果为空 = 新建项目），不能落内存 ref 或跨刷新存活的 `location.state`。**通则：任何「只做一次」的守卫，判据要落在持久数据上。**
- **创作面板**：ParamPicker 上拉浮层（父级单一 `openPicker` 保「只开一个」，Esc 只关浮层不关面板，点外关闭挂**捕获**阶段）；功能类别（图片/视频）= 同一节点 `data.mode`；比例九档兜底与协议能力表**同一套**。

## canvas · 浮层菜单与指针事件（2026-09-15 实测）

- **★★ 浮层菜单（ContextMenu / LinkMenu）渲染在 `[data-canvas-surface]` 内部** ⇒ 点菜单项的 `pointerdown` 会一路冒泡到 surface 的手势处理。**判定「这一下点在菜单上」必须落到 `e.target.closest('[data-link-menu], [data-context-menu]')`，绝不能只看「菜单是否开着」**——后者会让菜单在自己的 `click` 到达前被卸载，表现为「点了只关菜单、什么都不执行」，还不报错（这条规则原先实现在老画布的 `isInsideMenu`；老画布已随 P5 收口删除，规则本身对任何"渲染在 surface 内的浮层"都成立）。
- **★★ 测菜单项一律用物理鼠标点击，别用 `btn.click()`**：程序化 click 只派发 `click`、不产生 `pointerdown`，恰好绕开上面那类 bug。曾因此把「新建并连接点了没反应」测成「功能正常」。
- **`beginPlan` / `endPlan` 的合并靠 `activePlan` 非空** ⇒ `endPlan()` 必须写在**最后一个命令之后**。写在中间等于白开：撤销会分成两步，留下一个孤立新节点。（与「不可嵌套」并列的两条纪律。）
- **`canConnect` 的替身节点必须真的放进 `graph.nodes`**：它内部按 id 回溯父链（画板内外不建立边、容器内不外连）。替身不在表里 ⇒ `index.get(id)` 为 undefined ⇒ 被当成「无祖先」⇒ 画板内拖线时新建项整批消失。（`linkMenu.ts` 里造 `{...graph, nodes:[...graph.nodes, probe]}` 再判。）
- **React 的 `onWheel` 是 passive**，`preventDefault()` 被静默忽略（控制台 `Unable to preventDefault inside passive event listener invocation`）。要阻止页面滚动必须 `addEventListener('wheel', fn, { passive: false })`；顺带把 `useViewport.onWheel` 的参数类型改成 `WheelLike{ deltaY, clientX, clientY }`，原生事件才能直接喂进去。**症状是「缩放时固定浮层跟着往上跳」——看着像定位 bug，实则是文档在滚**（`body` 默认 8px 外边距 + `.page` 100vh = 16px 可滚区，已由 `ui/base.css` 归零）。

## canvas · React Flow 表面（2026-10-05，P5 第二批实测）

老表面的手势是**我们自己的 React 事件**；RF 面的手势**有一部分绑在原生 `pointerdown` 上**，
所以同一份组件的 `stopPropagation` 在两边不等价。以下四条是实测踩出来的（对账 #207 / 方案 §8.10.2）：

- **`resizeHandle` 必须带 `nodrag`**（RF 的 `noDragClassName` 默认值）：RF 的拖动绑在**原生** `pointerdown` 上，
  `NodeFrame` 里那句 React 的 `e.stopPropagation()` **挡不住它** ⇒ 「拖右下角缩放」会顺手发起一次节点拖动：
 节点边缩放边跟指针跑，松手还被当成一次落点判定（G57：提示词节点被"拖进"旁边容器、尺寸只读到格位大小）。
- **不许用 RF 的 `onNodeClick`**：传了它，RF 会给节点挂 DOM `onClick`，**「从端点拖出去连线」当场失效**
  （G71 实测边数 2 → 2）。要「普通单击 = 一次显式选中」（§6.15 面板复位）就在 surface 的
  **捕获阶段 `pointerdown`** 里做：只清 `panelDismissed`、不改选区、**不阻断事件**。
- **拖动起点锚只能在我们自己的 `pointerdown` 上记**（指针位置 + 该节点的**渲染位置** DOM rect）：
  RF 的 `onNodeDragStart` 触发时**指针已经走了一步、节点还没动**（拿它当基准实测偏 101px）；
  另外 RF 受控拖动会**丢最后一帧**（节点停在倒数第二个采样点），收尾要按"锚 + 指针位移"补一次 `node.move`。
- **`onNodesChange` 的选中基准只取顶层节点**：容器子节点不在 RF 的节点列表里 ⇒ RF **永远不为它发
  `select:false`** ⇒ 子节点拖进容器后选中集合恒 ≥2 ⇒ 只认单选的创作面板再也打不开。
- **容器子节点的拖动复用 `useNodeDrag`**（老表面那份控制器）：它们不是 RF 节点、RF 拖不动，
  而"拖出 / 拖入 / 松手归属"已经有一份实现，别再写第二份。

### 同一节 · P5 第三批补的四条（2026-10-05，对账 #208 / §8.10.4）

- **RF 的三个开关按老产品口径关掉，别按"默认值"用**：
  `connectOnClick={false}`（点两下建连会残留状态，把后续从端点起手的拖动吃掉）、
  `autoPanOnConnect / autoPanOnNodeDrag / autoPanOnSelection={false}`（贴边自动滚画布会毁掉"松在空白处"的落点判定）、
  不渲染 RF 自带 `<Controls>`（它默认停左下角，与 HUD、与"空白拖拽平移"的起点打架；老画布没有这套按钮）。
  三条**都不是优化，是行为纠偏**：换引擎不许顺手改用户的手感。
- **边的锚点与视觉规范的家 = `flow/FlowEdge.tsx` + `flow/FlowEdge.module.css`**：`data-edge` / `data-edge-hit` /
  `data-edge-delete` / `data-edge-source(-port)` / `data-edge-target(-port)` 与 1.5px 常态、2px 高亮、14px 命中区、
  删除按钮、草稿虚线都在这里。RF 的 `onClick` / `onDoubleClick` 挂在 `<g class="react-flow__edge">` 上 ⇒
  **只要补命中 path 与锚点，不要再接一套自己的点击处理**。
- **画布级快捷键只有一份：`workbenches/canvas/useCanvasKeyboard.ts`**（`Z` 复位视图 / `Ctrl+Z` 撤销重做 /
  `Tab` 与方向键导航 / `Ctrl+G` 打组）。RF 面已接；老表面收起前暂留自己那份 —— 加新键位时**两个表面都要能生效**，
  否则症状会以"完全无关"的面孔出现（G12 的复位失败一路伪装成"创作面板盖住了撤销按钮"）。
- **浮层不许压住端点**：端点被任何浮层盖住，用户就"拉不出线"，而且**当次拖拽连开始都不会开始**（`draft=0`）。
  已抓到的实例见对账 #209（跟随栏压邻节点端点，**老表面同样复现**）。排查手法：`elementFromPoint(端口中心)`。

### 同一节 · P5 收口批次：端口手势整体离开 React Flow（2026-10-05，对账 #214 / 方案 §8.10.7）

- **端口手势的唯一入口** = `flow/FlowPortLayer`（命中）→ `useEdgeDrag`（语义）→ `flow/FlowDraftLayer`（草稿）。
  RF 的 `Handle` 只留两个职责：① 给 RF 算边的端点位置 ② 给冒烟 / 探针留 `[data-port]` 几何锚点 ⇒
  它必须 `pointer-events: none`，**不要再给它接手势**。为什么：RF 的节点带 `transform`、**自身就是层叠上下文**，
  Handle 的 z-index 出不去，相邻节点会**整块盖住**它（实测两节点重叠 **17px** 端点就拖不出线，
  症状还是"拖出来的是覆盖它的那个节点"）。
- **`[data-node-type] [data-port]` 必须唯一**：`kind: 'both'`（融合节点 `patch`）在 RF 面要两只 Handle，
  但**只有 source 那只带 `data-port`**，且它必须在 DOM 里靠后（盖在上面）—— 从它按下往外拖 = 出
  （与老表面 `kind !== 'input'` 归"出"同一条）。
- **拖线控制器必须有三条出口**：`pointerup` 之外还要 `pointercancel`（清草稿）与 `dragstart`
  （捕获阶段 `preventDefault` 兜底）。少一条 = "草稿线永久残留 + 同一个端点第二次必挂" ——
  一次拖线里指针掠过别的节点内容时，浏览器可能判成**原生拖放** ⇒ 发 `pointercancel` 且**不再发 `pointerup`**。
- **端口命中层是屏幕坐标的一层**：换算只许 `屏幕 = (世界 − 视口) × zoom`（`viewportBridge.ts` 的口径），
  30px 圆点、随缩放、下限 10px；层 z=13（画布与 HUD 之上，工具栏 15 / 小地图 18 / 跟随栏与多选栏 19 / 菜单 40 之下）。
- **空格 + 拖拽平移要自己接**：RF 的 `panActivationKeyCode='Space'` 只放宽 d3-zoom 的过滤条件，
  落在节点上仍是节点拖动（节点自带 `nopan`，连冒泡到画布的机会都没有）。用
  `features/canvas/useSpaceHeld` + 捕获阶段接管 + `useViewport.beginPan`（与老表面同一支平移实现）。
- **"世界坐标 + 整层 transform"的浮层必须两层**（`.clip` 包 `.layer`）：外层 `inset: 0` + `overflow: hidden`
  把溢出收在自己身上，内层才挂 transform。单层会让 surface 有**可滚余量** —— `overflow: hidden` 只是
  "不显示滚动条"、依旧能被程序滚，浏览器把某个控件 `scrollIntoView` 时会顺手滚一下画布，
  画布上的一切整体平移（G76/G104 实测：节点矩形偏了一整个视口位移，而所有 transform 一个都没变）。

## canvas · 创作面板第一部分首行（2026-09-15，用户口径）

- **首行 = 素材条 / 空态框（左，flex:1） + 「图片 / 视频」类别切换（右，贴最右端）**，二者**同一行等高 30px**（`--assets-row-h`，定义在 `.panel` 上，子选择器继承）。空态时左边是「拖入素材」虚线框（吃满剩余宽度、文字居中）；有素材时左边是缩略图条（30×30 方块 + 集合卡改同高横向胶囊），素材多时条内换行、切换垂直居中。
- **钉死高度 + 有边框 ⇒ 必须 `box-sizing: border-box`**（`.assetEmpty` / `.thumb` / `.collection`）。踩过两次：漏写就被 1px 边框撑到 32px，比类别切换高 2px。**不要用 `align-items: stretch` 代替**——flex 拉伸按 content-box 算，同样多出 2px。
- 判据只能是**几何**（右边界 / 高度 Δ / 中心 Δ），DOM 结构「同一行」证明不了排版对。
- **mock 渠道出的是纯灰 64×64 PNG**（`mock.ts` `GRAY=0x8a8a8a`；带图输入才出品红）。探针/冒烟截图里看到灰块**不是渲染缺陷**，别去查 CSS——先 `img.complete && naturalWidth>0` 再对照 mock 源码。用户截图里的真人真图来自他自己的真渠道。

## canvas · 拖动性能剖析手法（2026-09-15）

- **headless Chrome 没有 vsync**，rAF 帧间隔恒为 ~6ms，**用帧间隔判断卡顿毫无意义**。三种可靠的量法：① 每帧主线程工作耗时（`pointermove` 记 t0 → 双 rAF → t1）；② CDP `Profiler` 采样看热点函数；③ **headful**（`headless:false`）才有真实 vsync 帧间隔。
- **热点往往不是「渲染慢」而是「每帧重算」**：本次是 `NodeLayer` 每帧重建边索引（O(N·E)）与节点索引（O(N²)），外加小地图每帧全量重投影。缓存键要按**内容**（节点 id/type/parentId/data 的引用，不含坐标），平移且 zoom 不变时直接复用上一次可见列表；小地图把「内容投影」与「视口框」拆成两份 memo，节点表节流 8Hz。
- **A/B 法定位浮层开销最省事**：临时 `{false && <Minimap />}` 渲染/不渲染各跑一次同样的拖动，差值就是它的成本。
- 复测口径（headful、300 节点、60 步）：p50 6.1ms / p90 12.2 / p99 30.2 / >33ms **0** 次（修前 p50 34ms、>33ms 占 38/60）。

## canvas · 小地图（M6-27）

- **范围只由内容决定**：顶层节点 + 结果组；无内容才退化为视口。**千万别把视口并进范围**——一边拖一边改视口会反过来改 `scale`，同一光标位置映射到的世界坐标越拖越远（自我放大的回路）。范围与视口无关，映射恒定，拖拽天然稳定。
- **视口框越界「保尺寸、挪位置」钉回框内**：求交会让框变小、被读成「看得更少了」，而真正的含义是「已经偏出去了」；视口比内容还大（全图都在视野里）则铺满整框。
- **只画顶层节点与结果组**：容器内子节点 x/y 是局部坐标（与 `fitCanvasView` / 框选命中同一口径，混进来范围被拉偏）。
- **★★ 两个「框」不是一个东西（G56 曾因此 6 项挂掉）**：`container` = **画布可视区**尺寸，只喂 `viewWorldRect(vp, container)` 反算视口覆盖的世界范围；`MINIMAP_BOX`（200×140）= **小地图自身**尺寸，投影缩放与「钉回框内」都按它算。原实现 `buildMinimapModel({sources, view: viewWorldRect(viewport, box)})` 里投影框走默认值，重构时若顺手把同一个 `box` 也传给 `minimapProjection` / `minimapViewRect`，scale 会大好几倍 ⇒ 视口框撑爆小地图、点击跳不准。**性能探针和 domain 单测都发现不了**（只量耗时 / 函数是纯对的，错在接线）——必须跑全量冒烟。
- **焦点在小地图内时，画布那套 Tab/方向键导航整体让位**：否则一次按键同时改视口和选中节点。
- **指针处理读 ref 里的最新模型**：拖拽期间每拍都改视口并重渲染，闭包里的 model/viewport 会陈旧 ⇒ 落点越拖越偏。
- **测「拖拽跟手」别指望中间帧**：指针移动走 rAF 合帧，同帧内中间位置是**有意**丢掉的；断言写成「未松手即已跟到中途点」，别断言「中途 ≠ 终点」。
- `clickBlankCanvas` 已把 `[data-canvas-minimap]` 排除出「空白」候选——新增画布浮层时记得同步这个清单。
- **层叠 `z-index: 18`**：高于工具栏（15/16）、**低于创作面板（20）**与日志/参数/版本面板（30）。它与右下角的创作面板物理重叠，同级时后渲染的小地图会盖住面板「生成」按钮。规则：**常驻环境控件让位于临时作业面**。
- **`tabIndex={-1}`（刻意不进 Tab 序列）**：画布的 Tab 已被 §6.3「逐个选中节点」`preventDefault` 占用，挂 `tabIndex=0` 只是多一个走不到的停靠点，却会在焦点从顶栏进来时吃掉一站。键盘导航改为**点击后即聚焦**（`onPointerDown` 里 `focus()`），方向键 / Home 随即可用。
- **★★ 测试台陷阱：小地图是 `[data-canvas-surface]` 的后代** ⇒ Playwright 命中检查**不报** `intercepts pointer events`。写死的「右下角 = 空白」坐标会**静悄悄**把点击发给它（没清选中 + 顺带把视口带跑），断言连锁失败却不报点错。**凡是「点空白」一律走 `blankPoint(page,{dx,dy})` 运行时扫点，禁止写死坐标。**

## canvas · 素材读写与性能（2026-09-14 实测；**三处瓶颈已于 M6-26 修复**）

- **★★ `assets` 表插队立即落库，不等 800ms 防抖**（M6-26）：`useAsset` 只查 IndexedDB，而 `asset.put` 原先靠防抖才落库 ⇒ 上传后**必然** miss。更要命的是 `useAsset` 的重试窗口只有 12×250ms=3s，**多张连传时主线程被占、防抖计时器被推迟 ⇒ 落库晚于 3s ⇒ 那张图永久空白**（是显示失败，不是慢）。现在 `URGENT_TABLES = {assets}` 命中即 `flush()`；冲刷改为**串行链**防交错丢写。其余表仍走防抖（拖节点每帧一次 `node.move`，逐次落库才真卡）。
- **★★ `fingerprintBytes` 是异步的**（M6-26）：优先 `crypto.subtle.digest`（原生线程，7MB 实测 4ms），无 `crypto.subtle` 时回落纯 JS `sha1Bytes`。**原同步实现对全部字节跑 80 轮：3.5MB→120ms、7MB→233ms 主线程阻塞**（这才是用户说的「卡」）。**两条路径都是标准 SHA-1、哈希值一致**（固定向量单测钉住）——否则同图存两行、内容寻址失效。
- **宽高读文件头，不再全量解码**（M6-26）：`domain/shared/imageSize.ts#imageSizeFromHeader`（PNG IHDR / JPEG SOF / GIF / WebP VP8·VP8L·VP8X），读不出才回落 `createImageBitmap`。原先 6000×4000 要 114ms + 约 96MB 位图峰值，只为拿两个数字。
- **`useAsset` 重试窗口 3s → 约 20s**（前 3s 每 250ms、其后 500ms，上限 48 次）；且图一变更就重跑 effect 并把计数归零 ⇒ 不存在「重试完就永久空白」。
- **素材全程无降采样**（仍未做）：原图入库、原图渲染（节点 / 结果组 / 时间轴 / 日志 / 版本历史都直接挂原图 objectURL）。单张 4000×3000 解码后常驻约 48MB，多图会累积成内存压力。
- **已证伪的怀疑**：拖动 / 缩放 / 平移**不会**让 `useAsset` 重建 blob（`createObjectURL` 增量为 0，帧间隔 p50=6ms、零掉帧）。`useSyncGraph` 的 tick 只在 graph 变化时 +1，而 selection / viewport 不在 graph 里。别往这个方向查。
- **冒烟计时只认「应用侧时钟」**（M6-26 教训）：起点取页面里第一次 `blob.arrayBuffer()`。Node 侧点按钮那一刻含 Playwright 经 CDP 灌几 MB 字节的开销——同一张 5.4MB 图 drop 路径 270ms、`setFiles` 路径端到端多出约 1s（曾误测成 1249ms + 728ms 长任务，虚惊一场）。**能计数的就别计时**：G55 的「走 `crypto.subtle`」「未调 `createImageBitmap`」都改用探针计数断言。

## canvas · 导入（拖入 / 粘贴，2026-10-16 实测 → 对账 #551）

- **★★★ 判断"这是不是一次文件拖拽"只认 `dataTransfer.types.includes('Files')`**：
  `dragover` / `dragenter` 阶段浏览器**不给** `files`（恒为空），只有 `drop` 才有。
  用文件数判断 ⇒ 不 `preventDefault` ⇒ 浏览器认定这里不接收 ⇒ **`drop` 永不派发**。
  实现拆成两个函数正是为了堵住这个误用：`hasDraggedFiles`（任何阶段都能用）与
  `draggedFiles`（**只在 `drop` 里用**）。
- **★★ 测"从软件外面拖进来"必须走浏览器的真实拖放状态机**：合成
  `dispatchEvent('drop', { dataTransfer })` 自带文件列表，看不见上面那个 bug
  （冒烟全绿、真人零成功）。冒烟 G52 用 CDP `Input.dispatchDragEvent`；
  `dragData.files` 只认**绝对路径**，相对路径会以 `NotReadableError` 抛成页面异常。
- **★★ 系统剪贴板是**另一条**剪贴板**：应用内 `Ctrl+C/V` 走节点快照（模块级单例），
  系统剪贴板里的媒体文件走导入。两者判据不同、互不抢占：**没有媒体就放行**
  （别吞粘文字 / 粘路径）、**文本框内一律放行**。
- **两条入口共用一套收尾**（选中新节点 / 一次撤销 / 被拒要说一声）——`importFiles` 一处实现，
  与「下载」同一条纪律：两个入口各写一遍，迟早在其中一处漏掉修好的行为。

## canvas · 结果组与容器坐标

- **结果落位（§6.8 / §6.16）**：`shouldCollect` 四条 —— `assets>1` ‖ `callCount>1`（批量展开，逐次只看得见 1 张）‖ `containerKind`（容器运行）‖ `sourceType∈{group,batch}`。N=1 独立生成节点不建组、产物直接回填并按真实比例呈现；N≥2 进结果组、组内统一 `RESULT_CELL`（200×200）；**拖出 / 复制出**再按 `naturalSize` 恢复真实比例。
- **`naturalSize` 存在节点 data 上，不查库**：纯函数层（reducer / clipboard / 拖出）不必 `await` 素材库。**产物属性不是输入，绝不能进指纹**（否则「刚生成完就把自己标陈旧」，G41 实测）。
- **素材只在 `commit` 落库一次**（`finalize` 只负责建组；N=1 根本不走 finalize ⇒ 放 finalize 就永远不落库）。
- **容器运行必须显式声明**：画板运行传的是 `boardSubgraph`（**子图里没有容器自己**），故「是不是容器运行」推断不出来，由调用方在 `RunOrigin.subgraph.containerKind` 声明（`containerKindOf(node)` 只能覆盖分组/批量这类「父在子图内」的情形）。
- **容器内布局一律用局部坐标**：绝对定位子元素传世界坐标会二次累加（图整片飞到框外而 DOM 全绿）；折叠几何**现算不落库**（`resultGroupViewRect`）故往返无损；**派生 > 照抄没人写的字段**（`rg.summary` 从不回写）。
- **世界坐标换算：父级不一定是节点** —— 结果组子节点要回 `resultGroups` 表查原点，用 `toWorldRectInGraph(node, graph)`，不能 `toWorldRect(node, parent)`（M6-25 由此修掉两个坐标洞：`dropPointOf` 落点、`PanelLayer` 面板锚定飞到画布原点）。
- **组内子结果 = 真节点（M6-25）**：`NodeLayer.renderChild` 经 `renderChild` prop 注入 `ResultGroupLayer`；`.group` 整层 `pointer-events:none`，须 `.group [data-node-id]{pointer-events:auto}` 显式打开（继承属性）。组内子节点**不渲染端点**（`portsHidden`）。
- **拖动即取出**：越过 `EXTRACT_THRESHOLD = 4`（屏幕 px）即 `armExtractOnMove` 派发 `node.reparent`（监听注册在 `drag.begin` 之后 ⇒ 先改 local 再换算落库）。**单击不得误取出**：`resolveDropOutcome` 加「结果组子节点落点仍在组内 → `{kind:'none'}`」。**拖集合时组内子节点要剔除**（`resolveDragIds`，挪 local 会拖乱组内版面）。
- **取出 / 删除后剩余按格位前移补位**（`reflowResultGroup`，reducer 辅助；仅 patch 有位移的），**容器尺寸刻意不缩**。

## canvas · 生成与陈旧

- **陈旧判定**：`staleReport` 唯一式子「当前指纹 ≠ 最近一次成功生成的指纹」；无基线（从未成功）两边都不进；**清除依据是 `fresh` 集合**（「不在陈旧里」不构成清除理由）；手动清除记「清除那一刻的指纹」，指纹再变即失效。指纹排除 `assetHash` / `naturalSize` / `thumbOrder` / `upstreamHidden` / `hiddenIds` / `hiddenPromptIds`。
- **按范围重跑**：全图口径（仅刷新陈旧 / 全图重跑）只在顶栏，节点口径在右键菜单；「仅刷新陈旧」走**现算指纹**而非读 `node.stale`。
- **复制粘贴**：剪贴板存**快照**（可跨删除 / 跨项目），顶层包围盒归零 + `parentId:null`、后代保持 parentId 与 local；**id 列表字段必须重映射**（否则粘出的容器指向原件的孩子）；只复制两端都在集合内的连线。
- **所有新建承载节点都写 `__carrierOf`**：不只批量 / 循环。普通生成重跑同样会新铺节点，上层要靠这个字段认领产物；电商“重跑这一张”据此追加结果行，原地替换仍复用源节点。

## canvas · 渠道与协议

- **删除渠道与旧节点是硬失败，不是自动修复**：删除先把渠道置停用，再清主 / 备用全部凭据，最后删行；显式 `channelId` 缺失、停用、无 Key、模型缺失都在 `queued / running` 之前失败，禁止改走其他渠道。运行中删除按 plan 里真实的 `taskId → channelId` abort 受影响计划，监听必须由路由外的 `ChannelRemovalGuard` + 模块级运行登记表承担；已提交的上游付费请求不自动重发。
- **渠道内多 Key 分组是持久化单位**：每组独立保存凭据引用、模型集合与优先级；渠道级 `models / modelCache` 只是去重聚合。老主 / 备用槽读取时派生为分组，删除渠道必须清空全部组凭据。
- **分组降级不等于普通重试**：适配器键为 `channelId + credentialGroupId + kind`；只有 401 / 403 / 429 / 5xx 与 DNS / TLS / CORS 可切下一组。**timeout / aborted / 响应丢失不得换组重发**，上游可能已受理并计费。
- **模型分类允许 `unknown`**：站点原值保留在 `upstreamCategory`，用户手动覆盖写 `categoryManual`；重新拉取不得覆盖手动分类，也不能把未知模型默认塞进 chat。
- **自动选路只认“现在真能发请求”的渠道**：`credentialRef` 在新建时就分配，不能当令牌存在证明；统一走 `channelIsRoutable`，它用 `hasToken / hasAltToken` 判断 HTTP 凭据，并放行无需 HTTP 令牌的 mock / 本机 CLI 与无令牌 localhost。生成默认值、对话和配音必须共用这条规则。
- **`ChannelAdapter` 五方法**：`verify` / `listModels` / `generateImage` / `generateVideo` / `completeText`；依赖 `ChannelDeps = Pick<PlatformKit,'network'|'assets'>`。
- **媒体输入按 `NodeInput.mime` 分类，不按节点 mode 猜**：生成节点产物把真实类型写在 `GenerationData.assetMime`；上游收集时用 `assetMime ?? (mode === 'video' ? 'video/mp4' : 'image/png')`。RunningHub 的 `IMAGE / VIDEO / AUDIO` 槽由端点目录驱动，视频超清必须走 `videoInputsOf` + binary upload + `videoUrl`，不能复用图片上传路径。
- **生图按输入分叉**：`imageInputsOf(request.inputs)` 非空 → `/v1/images/edits`（multipart，重复 `image` 字段，≤4 张、按 hash 去重）；否则 `/v1/images/generations`。**素材读不到**才回落 generations；**端点不支持如实报错、不静默降级**（否则用户以为参考图生效了）。挑选规则收口在 `domain/shared/execution/inputs.ts`（`flattenInputs` / `imageInputsOf` / `MAX_IMAGE_INPUTS=4`）。
- **`models`（用户勾选）vs `modelCache`（拉回全部）双层**；**未声明能力 = 不设限，不能 `?? 1` 取最小值**（把「没有信息」渲染成「参数坏了」）。
- 设置页三按钮分问三个问题（验证地址 / 验证协议 / 拉取模型）；**「填一处 → 点另一处」的按钮必须先落库**（表单态 vs 落库态）。`asAppError`：平台层抛的不是 `Error`，用户可见面不许出现 `[object Object]`。
- **OpenAI 协议**：`normalizeBaseUrl`（剥 `/v1`）/ `openAiImageSize`（比例→像素，表外不发）/ `openAiImageQuality`（只放行 4 档）；`resolution` 刻意不发。**协议适配器不能只有 mock 一个联调对象**（mock 不看参数、不校验地址，会把整类缺陷挡在视野外）。

## comic

- **桌面合成必须自带可验证的 FFmpeg**：安装包使用固定版本与 SHA-256 的 Windows 二进制，`cli_which("ffmpeg")` 先解析 Tauri resource，再查开发目录与 PATH；release 门禁必须在临时安装布局里实际编码 H.264，不能只验证版本字符串。

- 模型 Project→Episode(话)→Page(页)→Panel(格)。页 = 切割树 `layout`（叶子只持 `panelId`）+ 内容池 `panels`（**版式与内容解耦**）；格 = `scene` / `shot` / `balloons`（对白贴纸，格内 0..1 相对坐标，**不烘进图**）。**几何与顺序彻底解耦**：h 切沿 y 分行、v 切沿 x 分列，`children[0]` 恒最上/最左；**RTL 只重排阅读序号、不动几何**。空 `layout` = 未排版。读回 `normalizeComicProject` 只补不删。
- **数字人口播是镜头级单一音轨**：同一角色多句先合成一条 WAV；多句必须显式同 `speakerId`，多角色镜头拒绝。逐句按钮只生成配音，整镜按钮才调用数字人模型。
- 阅读层：**页序 = 叙事序、不随方向翻转**（方向只管格内顺序与翻页手感，`rtl` 下 `←` 才前进）；双页 `spreadGroups`（`loneFirst`）/ `spreadNeighbor` / `spreadSlots`（定长 2、方向镜像）；**步进变「一组」但边界判定同源**；版式是 UI 态、刷新回落单页。
- **拖拽翻页 `dragNav`**（`dragAxis` / `dragTurnThreshold=clamp(48,120,w*0.28)` / `dragIntent` / `dragTurnOffset` 自由 0.55、撞边阻尼 0.22、上限 ±72 / `dragTurnVerdict`）**必须与 `readerNav` 共用同一套「屏幕方向→叙事增量」映射**，否则出现第二套翻页语义。纵向手势不劫持（`.stage` `touch-action:pan-y`）。reduced-motion 保留跟手、只去掉过场。
- 对白三纯函数（`movedBalloonRect` / `resizedBalloonRect` 左上角固定、尺寸夹 `[MIN,1]`、尾巴按相对比例跟随 / `movedTail` 夹 `[0,1]`、无尾巴返 `null`）：**气泡与尾巴一体参与平移缩放 ⇒ 唯一能改尾巴指向的是拖尾巴**（少了它会同时冒出「拖走气泡尾巴留原地」与「放大把尾巴吞进气泡」两个 bug）。三条命令 `balloon.move` / `balloon.resize` / `balloon.moveTail` 正交，刻意不合并成 patch。`BalloonLayer` 存**起点快照 `base` + 抓取偏移** ⇒ 预览与提交同源。手柄只在选中格渲染；**尾巴堆叠分两态**；尺寸手柄 `translate(-100%,-100%)` 落在贴纸内侧（格子 `overflow:hidden` 骑角会被裁）。
- 留痕与回退（M6-15）：留痕作为 `ComicPanel.runs` **住在格内**（单写通道，不给 comic 另开表 —— 开表立刻制造「两处真相要同步」）；**只增不减**（comic `canUndo()` 恒 false）；版本号由历史自身推出（载荷 `PanelRunInput = Omit<ComicPanelRun,'version'>` 把这条变成类型约束）；**回退本身追加为新版本**（不拨指针）。快照只记影响画面的字段，**不含对白与转场**。`assetHash`（画面真相）vs `livePanelRun`（历史真相），**唯一分叉 = 成功但渠道没回图**。`canRestorePanelRun` 只放行 `succeeded && outputHashes.length>0`（失败版本如实留痕但界面灰掉）。`panelRunFromRecord` 沿用引擎 `record.id` 作留痕 id（幂等）。
- 导出：页码走**页脚带不压画面**（每页下方延伸 4.5% 页高留白带）、**默认关**；锚点帖视觉槽位外侧（与页序无关）；`pageBadgeText` 上移到 `model/pageNumber`，缩略角标与导出页脚共用一个函数；`sheetSvg` 的 `pageNumbers` 收现成文案数组、**长度不匹配整体不打**（宁可缺号不打错号）。SVG 底色写死、折行按字宽估算（保纯函数）。跨页导出**复用 `spreadGroups`/`spreadSlots`**。缺素材不阻塞（跳底图、如实报 `emptyPages`）。
- 缩略（M6-9）：`overviewCells` 把 `layoutRects` → `{x,y,w,h,order,assetHash?}` 并**按阅读顺序输出**（DOM 顺序 = 阅读顺序，rtl 镜像是渲染自然结果）；`assetHash` 缺失即不挂 `useAsset`；**对白层不进缩略**。`pageBadgeText(i)` 是叙事页码，刻意不随方向镜像。

## 缺口速查（权威版见 `轻画-功能对账清单.md`）

| # | 缺口 | 性质 |
|---|---|---|
| ~~9~~ | ~~**小地图**（§6.4）~~ → **✅ 已交付（M6-27）** | `domain/canvas/minimap`（投影纯函数 16 项单测）+ `surface/Minimap.tsx`；范围只由内容决定（防拖拽自我放大）、视口框保尺寸钉回框内。冒烟 **G56 14 项**（含像素断言 + 抹掉填充塌零的故障注入） |
| ~~8~~ | ~~**日志「请求像素 / 实际像素」**~~ → **✅ 已交付** | §6.18 | 两组字段分开采集：`requestedWidth/Height`（渠道翻译比例后回填）与 `outputWidth/Height`（**从产物字节文件头读**，`imageSizeFromHeader`）。**两个数同源 = 缺口没填上**：照抄请求会让「请求 = 实际」恒成立。故障注入（把 `outputWidth` 改成 `requestedWidth` ⇒ ★ 单测红）是唯一的定性证明；engine 层那条两侧相等的 mock 用例**证明不了这一点**（两个数本就相等），故另配 `stubChannel`（请求 1024×1024 / 产物 7×3） |
| 11 | 右键菜单补项（禁用 / 改写提示词 / 全屏编辑）、画板内空白右键 | 未做 |
| ~~10~~ | ~~**无障碍**（aria-live、`Alt+方向键`、44×44 命中区）~~ → **✅ 已交付 4/4（#444 / #445 / #446 / #449）** | aria-live 分档（画布瞬时提示 + 四页状态行）· 命中区（AA 违规 20→28 已修，44 档记为触屏再做的例外）· `Alt+方向键` 微移与 `Ctrl+Alt+方向键` 改尺寸（冒烟 **G152** 11 项） |
| ~~14′~~ | ~~结果组**整体移动 / 解散 / 删除**的界面入口（`resultGroup.dissolve` 命令零调用方）~~ → **⛔ 已作废（2026-10-12 查实）** | 这一行**在说谎**：`resultGroup.dissolve` 这个命令**早就不存在了**（`rg "resultGroup\." src/state/commands` 零命中 —— 它随结果组折叠 UI 下线一起删掉了，见对账 #6 那行）。结果组**本体**还在（`N≥2` 仍建组，见 §6.9 / 子结果交互 M6-25），但"命令零调用方"这个说法已经没有对象 |
| ~~15~~ | ~~**上传性能**~~ → **✅ 已交付（M6-26）** | `assets` 插队落库 + `fingerprintBytes` 走 `crypto.subtle` + 宽高读文件头 + `useAsset` 重试窗口放宽。同一张 5.4MB 图：端到端 1067ms→230ms（应用侧）、最长长任务 728→62ms、连传 3 张全可见。冒烟 **G55 9 项** |

## 文档索引

产品文档（§15 里程碑、§11 渠道契约、§6.8 生成行为、§6.9 结果组）、架构文档（§5.5 执行引擎、§5.10/§9.4 新工作台）、功能对账清单。随代码同步更新。

## 存储面板计数与错误文案边界（2026-11-07 第十轮）

- `assetHistoryRepository` 的 `assets` 扫描必须 payloadless（`includePayload:false`），批量固定 128；优化请求数只能靠元数据页变大，不能回退成 `query('assets', {})` 或把字节带入历史计数数组。
- `storageOverviewReadDedup` 只复用同一 `StoragePort + area` 的进行中读取，完成/失败后立即释放；取消只影响当前订阅者，下一次刷新必须重新读库。
- 计数必须继续走「生成历史 ∪ 收藏、按 hash 去重、排除隐藏记录」的既有口径，不能改成估算；每项失败仍需隔离。
- HostingPage 的上传/测连通失败文案只经 `hostingErrorText -> errorTextOf`，禁止重新出现 `String(err)` 或 `[object Object]`。

## 发布门禁与冒烟隔离边界（2026-11-07 第十一轮）

- `smoke-matrix` 每组的 store 参数、health URL、`SMOKE_STORE_BASE` 必须指向同一独立端口和 `dataDir`；组结束必须确认端口释放，保留端口不得复用。
- G8 / G44 / G45 / G74 等冒烟必须在自己的独立库里构造所需页面数据，不得依赖 18765 共享库的残留提示词或历史渠道。
- CI 工作流只能做验证，不得自动 push / publish / release upload；静态测试必须覆盖 shared-store Rust 与 Windows MCP Inspector。远端运行结果需用户确认 push 后另行验收。
- release 壳自检的 Canvas MCP 适配夹具必须覆盖 dev、release-gate、正式版三个配置名；正式版配置缺失时 12/12 不得宣称通过。

## 3D 能力、真实图片性能与补图边界（2026-11-07 第十二轮）

- 3D 生成当前恒不支持；设置页 3D 筛选只是可见不可选的空态。`THREE_D_CAPABILITY_SPEC.status` 必须是 deferred，`threeDGenerationSupported()` 必须返回 false；任何 `ModelCapability.category` / `ProtocolCapability` 扩 `3d` 都必须先完成五项前提并更新静态测试。
- 大画布性能门禁必须使用真实可解码图片，300 节点 / 500 连线和 P95 ≤20ms 阈值不得缩减；报告必须记录 150 张 generation 图片的 rendered/decoded/thumbnail 数量，图片不足直接失败。真实图片负载未达标时保持缺口，不删图片或调阈值。
- `thumbBackfillRun` 只复用进行中的标记读取与补图；一个订阅者取消不得中断另一个活跃订阅者，全部退出才 abort，失败/中断不写标记且可重试，`ThumbBackfill` 组件永远 return null。

## 真实图片大画布视口订阅与档位稳定边界（2026-11-07 第十三轮）

- `CanvasStore.setViewport` 只能通知 `subscribeViewport`；`subscribe` 仍负责图、选中、菜单、重命名等语义变化。视口每帧唤醒全量订阅者，会让 150 张图片节点与所有 NodeFrame/面板一起重渲，属于性能回归。
- `useViewportState` 与 `useCanvasDetailMode` 只订阅视口；`FlowSurfaceInner` 的 nodes/edges 投影不得因视口变化重建，也不得依赖整个 `CanvasExecutionApi`。React Flow 自身滚轮缩放时，同 zoom 的平移不得由 `FlowViewportController` 反向 `setViewport`。
- full/coarse 切换是整批节点类型替换；`useCanvasDetailMode.ts` 必须保留稳定窗口和取消逻辑，`detailMode.ts` 只保留纯阈值规则。瞬时穿阈值不得让 150 张 `<img>` 反复卸载、解码和重挂载。
- 正式性能验收必须由 `npm run perf:canvas:production` 在 150 张图片全部解码、300/500 全挂载、P95 ≤20ms 下判定。`diagnose-canvas-images.mjs` 的逐层隐藏结果只用于根因定位，不得冒充验收；当前两刀修复后 P95 仍 >20ms，#971 保持未完成。

## 真实图片视口外内容与 CLI 残余边界（2026-11-08 第十四轮）

- `FlowSurface.module.css` 的 `.flow :global(.react-flow__node)` 必须保留 `content-visibility:auto` + `contain-intrinsic-size`。该属性同时建立 paint containment，所以标题 / 像素统一由 React Flow 外的 `FlowNodeHeaderLayer` 绘制：名称左上、像素右上，均位于节点框外；`NodeFrame` 不得再为标题预留内部 padding。顶层、批量/分组容器及其子节点必须共用同一套标签几何。**唯一例外（2026-11-14 #1100）**：会画出节点框的节点类型（`:has([data-loop-node])`）必须在同一份 CSS 里退出 `content-visibility` —— paint containment 是常驻的、被裁的后代连 `elementFromPoint` 都拿不到，循环节点数字浮层（宽 172 / 控件 67）因此整列点不到；给新节点类型加出框浮层时照此平级补一条带注释的规则，不要往例外清单里硬塞。
- 性能判定只看正式 `npm run perf:canvas:production`：150 张图片必须全部 rendered/decoded、300/500 全挂载、P95 ≤20ms、page/console error 0。两次当前 release 报告均已通过；隐藏元素/诊断探针不得写成正式验收。
- `diagnose-canvas-images.mjs` 必须每轮 reload 并只保留一条 style，避免 cumulative CSS 污染读数；`run-canvas-image-diagnosis.mjs` 只启动并清理自己的 app pid，端口保留集合是 1420/18765/18766/18791。
- CLI 死控件、cwd、运行 id、按 id `cli.kill` 和浏览器禁用提示已有证据；真实已登录 CLI、进程树终止、媒体导出、清空 `statusArgs` 后自动查状态以及窗口结束后自动重检仍属 #972，不得把图三判成全完成。

## CLI 进程树与可见窗口边界（2026-11-08 第十五轮）

- Windows CLI 停止、broken 清理和超时清理必须按本方持有的 `Child::id()` 使用 `/PID <pid> /T /F`，失败才回退直接 `child.kill()`；禁止 `/IM`、按进程名或全局匹配。测试只能终止自己创建的父子辅助进程。
- 登录、一键设置登录、单独安装窗口必须统一经 `cliWindowRequest.ts` 传 trimmed `cwd`；空串表示继承应用目录。页面回调不得重新拼第二套窗口请求。
- 本机进程树和 cwd 测试不能替代真实已登录 CLI、媒体导出、RunningHub 多产物、空 `statusArgs` 自动状态或窗口结束自动重检；这些继续留在 #972。

## CLI 空状态、toggle 与 release gate profile（2026-11-08 第十六轮）

- `cliKeyLoginResult` 必须在 `statusArgs.trim()` 为空时返回 `statusArgs:null`；配置型密钥登录成功后不得再调用 `runInto(tool,'status',[])` 去运行工具本体。非空状态命令才构造参数并反馈“下面立刻查一次状态”。
- `<details onToggle>` 禁止读取 `event.currentTarget.open`；React 19 下 `currentTarget` 可能为 `null`。必须从 `event.target` 判断 `HTMLDetailsElement.open`，否则“更多操作”会抛错并卸掉全局设置浮层。
- release gate 的 `shell-v2` 必须跟随临时数据目录的父目录；只隔离 store 端口/业务库仍会与用户实例争用 WebView2 profile。UI 自动化可设 `QINGHUA_DISABLE_UI_WATCHDOG=1`，但只能用于探针进程，不能改产品默认看门狗。
- CLI UI 探针只能操作隔离 release 并终止自己持有的 app pid；密钥文件必须留在 `.playwright-verify/.../localappdata`。四组截图还需同时证明空状态命令无状态按钮/输出、key 行宽高稳定、无横向/面板溢出、page/console error 0。

## 真实图片性能复验边界（2026-11-08 第十六轮）

- 当前 release 性能门禁仍必须固定 150 张唯一 PNG/WebP、300 节点、500 连线、P95 ≤20ms；首跑缩放 14.1/20.9/21.0ms 的边界失败必须保留。随后两次通过为平移 7.3/7.3/7.3ms、缩放 7.4/7.4/7.3ms，以及平移 7.3/7.3/7.4ms、缩放 7.4/7.3/13.9ms；不能因为一次抖动就删除失败报告或下调标准。

## CLI 可见窗口自动跟随边界（2026-11-08 第十七轮）

- `CliPort.spawnWindow` 必须返回可等待句柄 `{ id, wait() }`；壳用 `CliWindowRegistry` 持有自己的 `Child`，`cli_wait_window` 在阻塞线程池等待退出码。禁止只返回 void、按进程名猜结束或阻塞 IPC 线程。
- 安装窗口结束后必须自动重新 `which`：找到就继续登录，密钥型工具展开密钥输入，仍缺失则停止并显示错误；不得无限重开安装窗口。登录窗口结束后只有 `statusArgs` 非空才自动查状态，否则如实说明无法自动确认登录态。
- 面板的窗口回调必须使用 `busyRef`，不能依赖旧 render 的 `busy` state。等待失败必须显示错误，不能留下“正在等待”假状态。
- 真实 release 门禁至少用无害立即退出命令验证四组 1440×900 / 1024×700 × 明暗：窗口退出码被读到、状态命令自动执行、setup 几何稳定、无横向/面板溢出、page/console error 0。

## CLI 媒体输入与多产物边界（2026-11-08 第十八轮）

- CLI 输入素材只能通过 `CliPort.importAsset(hash,mime)` 导入。Rust 从本机 shared-store `/asset/<hash>` 拉字节，文件名固定为白名单 MIME 对应的 `<hash>.<ext>`，只能写 `<数据目录>/cli-in`；前端不得提供任意路径或 URL。
- `{image}` / `{video}` 只能填真实导入后的本地路径。模板缺对应占位符、图片/视频超过当前一格容量、未知 MIME 都必须起进程前拒绝；当前不支持多同类素材时不许静默只取第一张。
- RunningHub `results[]` 必须全部下载和算 hash。画布当前边界是主节点显示第一张、`thumbOrder` 保留完整顺序、assets 全部落库；不要为多产物恢复已下线的结果组。
- 验证必须覆盖图片导入、视频导入、缺占位符拒绝、多素材拒绝、RunningHub 两 URL、画布单任务两产物与 Rust 文件名白名单；真实付费账号返回仍是外部验收。

## 图四 hydrate 请求与项目树边界（2026-11-08 第十九轮）

- 渠道启动所需的隐藏协议、自定义模型、不常用模型、选路策略和配方记忆必须经 `loadChannelBootstrap()` 一次读取后分发；禁止在 `ChannelStore.load()` 里对同一 `presets` 小表拆成多个按 id 查询。
- 项目树列表只受打开状态和项目 revision 驱动。路由切换或 activeProjectId 高亮变化不得重新扫描 `projects/nodes/runRecords`；判定必须复用 `projectTree/reload.ts`。
- 存储素材计数必须使用 `storageOverviewAssetCount.ts` 的最小字段路径：`runRecords` 只取 `createdAt/outputHashes`，assets 只取元数据且批为 256；不得为了计数构造完整历史卡或查无关 projects 表。
- 内置渠道补齐必须用一次 `bulkPut` 写缺失行；已有行只补协议不回写凭据/名称。验证要同时覆盖幂等、改名保留和批写次数。
- 生产探针只能按“请求数下降”和“耗时波动”分开报告。当前总请求 288→247–275，但三段耗时仍约 1.1–1.2s / 0.19–0.36s / 0.38–0.56s，#966 不得标完成。

## 真实图片诊断扩展与当前 HEAD 交付边界（2026-11-08 第二十轮）

- 正式性能门禁必须继续使用 150 张唯一 PNG/WebP、300 节点、500 连线、P95 ≤20ms；报告必须同时证明 150 张图片 rendered / decoded / thumbnail / 64px。不能因为本次出现边界失败而删图、减节点、隐藏元素或放宽容差。
- `diagnose-canvas-images.mjs` 的隔离项必须覆盖背景、端口层、小地图、HUD 和画布浮层，并继续每轮 reload、只保留一条 style。诊断结果只能用于定位，不能替代 `npm run perf:canvas:production`。
- 当前 HEAD 的真实图片诊断中，基线缩放约 14.1ms；单独隐藏背景 / 端口层 / 小地图 / HUD / 浮层仍为 14.0–14.2ms，隐藏整个节点层约 13.9ms，`will-change` 反而不稳定。不能把这些隔离结果包装成正式达标，也不要重新引入强制分层候选。
- 当前 release 已生成 0.1.17 NSIS 包并通过 12/12 release 壳；安装器门禁在本机已有正式版时必须拒绝写注册表。干净机器安装、Authenticode、push、tag / Release 仍需外部条件或用户明确授权。

## 存储计数、CLI 窗口链与 Canvas 首载边界（2026-11-08 第二十一轮）

- 项目计数归 `storageOverviewProjectCount.ts`：生产优先 `queryPage` + `missingFields=['deletedAt']` + `limit=1` 取 total；旧后端才 scan/query。该逻辑必须排除回收站，不能为了快把已删除项目算进去。
- `storageOverviewRefresh.ts` 可让 usage 与分页项目数并行，但素材全量重统计仍必须在快速项之后；任何慢目录/缓存读取不得阻塞项目数发布。
- CLI 窗口流程必须由一个 await 链持有 busy 直到窗口关闭和后续动作完成；内部 status 续跑只能通过 `allowBusy` 受控重入。成功后自动收起高级区，且不得恢复重复的一键安装入口。
- CanvasPage 的灯箱、文本编辑器、日志和 AgentHost 必须保持真实 `React.lazy`/Suspense 边界；禁止用 manual chunks 把传递依赖聚成更大的块。当前所有 JS chunk 必须低于 500KB。
- `smoke:critical` 必须一次跑 G8/G44/G45/G74，并解析带或不带 `external skipped` 的摘要；计数为 null 或漏组都不能算通过。
- 真实图片性能只能按正式 `perf:canvas:production` 的 150 图 / 300 节点 / 500 连线 / P95≤20ms 判定。调试进程降优先级只可减少测量干扰，不能改阈值；当前仍不稳定。
- 桌面存储/日志验收必须走隔离 release/WebView2 且记录完整字段、资源目录、缓存、两类日志首行、release hash、错误与溢出；Chrome preview 不能替代桌面 storageAdmin 路径。
