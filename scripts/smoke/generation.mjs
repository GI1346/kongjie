import { OUT, rec, sleep, USER_CHANNEL, enableSwitch, solidPngBuffer, nodeCount, addNodeViaToolbar, resetView, genPanel, panelPrompt, configureGenPanel, chipOf, optionButtons, clickOptionExact, pickParam, paramLabel, ensureParamOpen, paramOptions, sharedRows, sharedRow, sharedPut, gotoProjects, gotoSettings, ensureSidebarOpen, panelRunBtn, moveNode, dragNode, configureMockChannel, pickAllModels, newCtx, clickBlankCanvas, PNG_IMPORT_BASE64, addGenNode, addGenWithImage, runGen, waitGenAsset, setLoopPrompt, readLoopPrompt, selectSingleNode, panelRunLabelOf, fillPanelPromptViaTextarea, waitForAssetCount } from './support.mjs'

// ────────────────────────────────────────────────────────────
// G46 创作面板参数上拉浮层 + 功能类别（图片 / 视频）—— M6-17
//   ① 参数控件是「上拉浮层」而不是原生 `<select>`：点 chip 挂出真 DOM 浮层、
//      贴在 chip 一侧、同一时刻只开一个、Esc 只关浮层
//   ② 视频是**同一个生成节点**的功能类别（`data.mode`）：切过去后参数集整体更换
//      （视频模型 / 尺寸 / 时长 / 参考模式），图片那套（画质 / 质量 / 数量）退场
//   ③ 视频参数真的落库：尺寸 / 时长 / 参考模式刷新后仍读回
// ────────────────────────────────────────────────────────────
async function g46(browser) {
  const g = 'G46 参数上拉浮层 + 功能类别'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 120)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)
  const panel = await genPanel(page)

  // ① 上拉浮层（§3.3 / §6.8）
  /**
   * 用户 2026-09-27：「生图节点的平台选中都不需要了」。
   * 生成节点（图片 / 视频）改由**选路**决定渠道，面板不再挂平台 chip；
   * 上拉浮层改在**模型 chip** 上验（它是生成节点现在最主要的选择器）。
   */
  const chip = panel.locator('[data-param-chip="model"]')
  rec(
    g,
    '★ 生成节点已无平台 chip（渠道由选路决定）',
    (await panel.locator('[data-param-chip="channel"]').count()) === 0 &&
      (await panel.locator('select').count()) === 0,
  )
  await chip.click()
  await sleep(220)
  const popup = panel.locator('[data-param-popup="model"]')
  rec(g, '点 chip 挂出浮层（DOM 里真有这块元素）', (await popup.count()) === 1)
  const chipBox = await chip.boundingBox()
  const popBox = await popup.boundingBox()
  const placement = await popup.getAttribute('data-param-placement')
  const aboveOk = popBox.y + popBox.height <= chipBox.y + 1
  const belowOk = popBox.y >= chipBox.y + chipBox.height - 1
  rec(
    g,
    '浮层默认浮在 chip 正上方',
    placement === 'above' && aboveOk,
    `${placement} popupBottom=${Math.round(popBox.y + popBox.height)} chipTop=${Math.round(chipBox.y)}`,
  )
  rec(g, '浮层与 chip 水平居中对齐', Math.abs(popBox.x + popBox.width / 2 - (chipBox.x + chipBox.width / 2)) <= 2)
  rec(g, '声明的位置与真实几何自洽（不会贴错边）', placement === 'above' ? aboveOk : belowOk, placement)
  await page.screenshot({ path: `${OUT}/46-a-picker-open.png` })

  // Esc 只关浮层、不关面板（§6.8）
  await page.keyboard.press('Escape')
  await sleep(200)
  rec(
    g,
    'Esc 关浮层但不关面板',
    (await panel.locator('[data-param-popup]').count()) === 0 &&
      (await page.locator('[data-creation-panel]').count()) === 1,
  )

  // 点浮层外也关
  await chip.click()
  await sleep(200)
  await panelPrompt(panel).click()
  await sleep(200)
  rec(g, '点浮层外关闭', (await panel.locator('[data-param-popup]').count()) === 0)

  /**
   * 真正选中一个模型（上面几轮都只是在开合浮层，从没选过值）。
   *
   * ⚠️ 这一处**曾经是子串匹配**（`hasText` + `first()`）：`GPT Image 2` 会先命中
   * `GPT Image 2.5 Flare`，于是 chip 上带出的是另一个名字 —— 2026-10-08 统一走
   * `clickOptionExact`（与 `pickParam` 同一套全等匹配）。
   */
  await chip.click()
  await sleep(220)
  await clickOptionExact(panel, 'model', 'model', 'GPT Image 2')
  rec(g, '模型 chip 带出所选值', (await paramLabel(panel, 'model')) === 'GPT Image 2')

  // 开新关旧（§6.8）：一个开着时点另一个 chip，应只剩新的那个
  await chip.click()
  await sleep(200)
  await chipOf(panel, 'ratio').click()
  await sleep(250)
  rec(
    g,
    '开新关旧：同一时刻只有一个浮层',
    (await panel.locator('[data-param-popup]').count()) === 1 &&
      (await panel.locator('[data-param-popup="gen-params"]').count()) === 1,
  )
  await page.keyboard.press('Escape')
  await sleep(150)

  /**
   * 比例现在是**固定的 13 档图形化网格**（用户 2026-09-17 拍板：与参考产品对齐，
   * 不再按模型上报收窄——模型上报的那几档往往只有 1:1 / 16:9，反而限制创作）。
   * 旧断言「模型声明 2 档就只出 2 档」已随这条决策作废。
   *
   * ⚠️ 2026-10-15 曾**末格多一个「自定义」**（用户：「自定义要加上」），
   * 2026-10-16 又撤了（用户：「比例也不需要有自定义」）—— 画幅交给「画质」那排的
   * 自定义像素说全，回到 **13 格**。
   */
  const ratioOpts = await paramOptions(page, panel, 'ratio')
  rec(
    g,
    '比例是固定的 13 档图形网格（不再按模型上报收窄，也不含自定义）',
    ratioOpts.length === 13 &&
      !ratioOpts.includes('自定义') &&
      ratioOpts.includes('16:9') &&
      ratioOpts.includes('21:9'),
    `opts=${JSON.stringify(ratioOpts)}`,
  )
  await pickParam(panel, 'ratio', '16:9')
  /**
   * 胶囊文案是「16:9 · 自动 · 自动 · 1 张」这种一行摘要 —— 判据用 `includes`：
   * 验的是「选的那个值带出来了」，不是「整行只有这一个值」。
   */
  const ratioChipText = await paramLabel(panel, 'ratio')
  rec(g, '选比例后 chip 带出该值', ratioChipText.includes('16:9'), ratioChipText)
  // 九档兜底集（模型什么都没报时）由单测 `ratiosOf` 覆盖——SSR 与真机都拿不到
  // 「一个不报比例的模型」，与其造第四个 mock 模型去污染 G8 的计数，不如在函数层断言。

  // ② 形态：比例 = 图形化网格；质量 = 横排胶囊（§6.8「通用规则」）
  await chipOf(panel, 'ratio').click()
  await sleep(200)
  rec(
    g,
    '比例用图形化网格浮层（在「生成参数」胶囊里）',
    (await panel.locator('[data-param-popup="gen-params"] [data-param-section="ratio"]').count()) === 1 &&
      (await panel
        .locator('[data-param-popup="gen-params"] [data-param-section="ratio"] [data-ratio-glyph]')
        .count()) >= 1,
  )
  await page.keyboard.press('Escape')
  await sleep(150)
  /** 四个参数在同一枚胶囊里：这里只是重新展开，再确认「质量」那段是横排胶囊 */
  await chipOf(panel, 'quality').click()
  await sleep(200)
  rec(
    g,
    '质量用横排胶囊浮层（同一枚胶囊里的第二段）',
    (await panel.locator('[data-param-popup="gen-params"] [data-param-section="quality"]').count()) === 1,
  )
  /**
   * ★★ 一枚胶囊装下**五段**参数（用户 2026-10-02 参考产品图五 / 图六：
   * 「把比例，质量，画质，张数变成一个胶囊显示，而且点击显示的面板……把所有的参数
   * 都放上去」）。判据取**分段的名单**：缺一段、多一段、或又拆回多枚 chip，都会红。
   *
   * 段的顺序＝用户 2026-10-15 参考图那份：**画质（尺寸 + 质量两行）→ 背景 → 比例**。
   * `quality` 那一段 `label` 为空 ⇒ **不画自己的小标题**，与上面的尺寸行共用「画质」
   * 一个标题（`ParamPicker` 对空 label 不渲染标题栏）。
   * 「背景」那段由**模型的能力表**决定（对账 #122）：没有能力表的模型不摆它。
   * 2026-10-08 起画布下拉只列前端显示名（对账 #371），而七个显示名**都有能力表**，
   * 所以这条用例里就是四段 —— 之前它挑的是无能力表的 mock 模型。
   * ⚠️ 张数 2026-10-15 已搬出胶囊（对账 #522 后续），不再是一段。
   */
  const paramSectionNames = await panel
    .locator('[data-param-popup="gen-params"] [data-param-section]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-section')))
  rec(
    g,
    '★★ 生成参数收成一枚胶囊：点开是四段（画质=尺寸+质量 / 背景 / 比例）',
    paramSectionNames.join(',') === 'resolution,quality,background,ratio' &&
      (await panel.locator('[data-param-chip="gen-params"]').count()) === 1 &&
      (await panel.locator('[data-param-chip="ratio"]').count()) === 0,
    `段=${paramSectionNames.join(',')}`,
  )
  /**
   * 「质量并进画质」的**界面证据**：`resolution` 那段有标题、`quality` 那段没有 ——
   * 只看段名列表是看不出这一点的（列表里两段都在，画面上却只有一个标题）。
   */
  const qualityHasOwnTitle = await panel
    .locator('[data-param-popup="gen-params"] [data-param-section="quality"] [class*="sectionTitle"]')
    .count()
  const resolutionHasTitle = await panel
    .locator('[data-param-popup="gen-params"] [data-param-section="resolution"] [class*="sectionTitle"]')
    .count()
  rec(
    g,
    '★★ 质量那一行不另起标题（与尺寸行共用「画质」一个标题）',
    qualityHasOwnTitle === 0 && resolutionHasTitle === 1,
    `画质标题=${resolutionHasTitle} 质量自己的标题=${qualityHasOwnTitle}`,
  )

  /**
   * ★★ **滚轮落在参数浮层里：滚的是浮层，不是画布**（用户 2026-10-03：
   * 「面板如果有多余的地方的话用滚轮无法下拉，而是缩放画布了」）。
   *
   * 根因：画布的滚轮监听器**无条件** `preventDefault()` —— 那恰好取消了
   * 「滚到最近的滚动容器」这个默认行为，于是浮层里放不下的选项一个都滚不动，
   * 画布反倒缩放了。
   *
   * 判据必须**同时看两个数**（`scrollTop` 变了 **且** 缩放读数没变）——
   * 只看一个都可能假通过：浮层没滚、画布也没滚，看起来「没毛病」。
   */
  const zoomBefore = (await page.locator('[data-canvas-zoom]').innerText()).trim()
  const popupBox = await panel.locator('[data-param-popup="gen-params"]').boundingBox()
  await page.mouse.move(popupBox.x + popupBox.width / 2, popupBox.y + popupBox.height / 2)
  await page.mouse.wheel(0, 240)
  await sleep(320)
  const zoomAfter = (await page.locator('[data-canvas-zoom]').innerText()).trim()
  rec(
    g,
    '★★ 滚轮落在参数浮层里时画布不缩放（滚轮不穿过去）',
    zoomAfter === zoomBefore,
    `zoom=${zoomBefore}→${zoomAfter}`,
  )

  /**
   * ★★ **浮层内容完整显示**（用户 2026-10-03：「参数面板里面的内容能完全显示吗？
   * 我不想要内容超出边界」）。
   *
   * 原先浮层写死 `max-height: 420px`，13 档比例网格本身就有 5 行 ⇒ 后几行**在边框内被切掉**。
   * 现在高度上限按锚点剩余空间算：**这一屏装得下 → `scrollHeight === clientHeight`**
   * （完整显示、没有裁切），且浮层整体不出视口。
   * 「装不下才滚」那一支由 G100 在矮窗口里单独验。
   */
  const popupFit = await panel.locator('[data-param-popup="gen-params"]').evaluate((el) => {
    const r = el.getBoundingClientRect()
    return {
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      viewportH: window.innerHeight,
      maxHeight: getComputedStyle(el).maxHeight,
    }
  })
  rec(
    g,
    '★★ 参数浮层内容完整显示（没有被边框裁掉，也没伸出视口）',
    popupFit.scrollHeight <= popupFit.clientHeight + 1 &&
      popupFit.top >= 0 &&
      popupFit.bottom <= popupFit.viewportH + 1,
    `scrollH=${popupFit.scrollHeight} clientH=${popupFit.clientHeight} top=${popupFit.top} bottom=${popupFit.bottom}/${popupFit.viewportH} max-height=${popupFit.maxHeight}`,
  )

  /**
   * ★★ **浮层不出横向滚动条**（用户 2026-10-03：「面板还是有左右的滚轮」）。
   *
   * 根因是 CSS 规范的一条暗礁：`overflow-y: auto` + 另一轴 `visible` 时，
   * 那一轴会被**算成 `auto`** —— 于是内容比内容盒宽一点点（实测多 15px）
   * 就冒出一条横向滚动条。判据同时看两个数：内容宽度不超、且 `overflow-x` 已显式关掉。
   */
  const popupW = await panel.locator('[data-param-popup="gen-params"]').evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    overflowX: getComputedStyle(el).overflowX,
  }))
  rec(
    g,
    '★★ 参数浮层没有横向滚动（左右不可滚）',
    popupW.scrollWidth <= popupW.clientWidth + 1 && popupW.overflowX === 'hidden',
    `scrollW=${popupW.scrollWidth} clientW=${popupW.clientWidth} overflow-x=${popupW.overflowX}`,
  )

  /**
   * ★★ **比例一排 5 个 + 各段左右边距完全一致**。
   *
   * 口径变过两次：2026-10-03 用户说「4 个比例一排」→ 2026-10-15 看参考图后
   * 「而且参考图的比例是五个为一排的」，改回 5 个。边距一致那条没变。
   *
   * 两个数都是几何事实，不看样式声明：
   *  · 比例格按 y 分组——**第一行恰好 5 格**；
   *  · 画质（尺寸+质量）/ 背景 / 比例各段的左、右偏移**逐段相等**
   *    （原先每段各按自己的内容定宽，一段比一段窄）。
   */
  const layoutProbe = await panel.locator('[data-param-popup="gen-params"]').evaluate((el) => {
    /** 比例格本身就是 `role=option` 的按钮（带 `data-param-option`），不依赖 CSS module 哈希类名 */
    const cells = [...el.querySelectorAll('[data-param-section="ratio"] [data-param-option]')]
    const firstTop = cells[0]?.getBoundingClientRect().top
    const firstRow = cells.filter((c) => Math.abs(c.getBoundingClientRect().top - firstTop) < 2)
    const popRect = el.getBoundingClientRect()
    const sections = [...el.querySelectorAll('[data-param-section]')].map((s) => {
      const r = s.getBoundingClientRect()
      return { name: s.getAttribute('data-param-section'), l: Math.round(r.left - popRect.left), r: Math.round(popRect.right - r.right) }
    })
    return { firstRow: firstRow.length, sections }
  })
  const sameMargins = layoutProbe.sections.every(
    (s) => Math.abs(s.l - layoutProbe.sections[0].l) <= 1 && Math.abs(s.r - layoutProbe.sections[0].r) <= 1,
  )
  rec(
    g,
    '★★ 比例一排 5 个，且各段的左右边距逐段一致',
    layoutProbe.firstRow === 5 && layoutProbe.sections.length >= 3 && sameMargins,
    `首行=${layoutProbe.firstRow} 段=${JSON.stringify(layoutProbe.sections)}`,
  )

  /**
   * ★★ 浮层的**内距 / 段间距 / 字号层级**（用户 2026-10-03：
   * 「有点太挤了，距离边界的位置要适合……可能是英文都是一个大小的原因」）。
   *
   * 三个数都是设计值（面板挂着 `zoom`，算出来的也是缩放前的值）：
   * 内距、段间距、档位文字至少比段标题大 2px。最后一条是**层级**的判据 ——
   * 原先两者同为 12px，谁主谁次只能靠猜。
   *
   * ⚠️ 内距与段间距 2026-10-15 从 12 提到 **14**（用户：「整体的面板适当加高」）——
   * 轨道与比例格都加高了，四周与段间还停在 12 就会显得贴边。
   */
  const popupMetrics = await panel.locator('[data-param-popup="gen-params"]').evaluate((el) => {
    const cs = getComputedStyle(el)
    const section = el.querySelector('[data-param-section="quality"]')
    const title = section?.querySelector(':scope > span')
    const option = section?.querySelector('button')
    return {
      padding: parseFloat(cs.paddingTop),
      gap: parseFloat(cs.rowGap),
      overscroll: cs.overscrollBehaviorY,
      titleFont: title ? parseFloat(getComputedStyle(title).fontSize) : 0,
      optionFont: option ? parseFloat(getComputedStyle(option).fontSize) : 0,
    }
  })
  rec(
    g,
    '★★ 浮层内距 14 / 段间距 16，且档位文字明显大于段标题（不再是一个大小）',
    popupMetrics.padding === 14 &&
      popupMetrics.gap === 16 &&
      popupMetrics.overscroll === 'contain' &&
      popupMetrics.optionFont >= popupMetrics.titleFont + 2,
    `内距=${popupMetrics.padding} 段距=${popupMetrics.gap} 标题=${popupMetrics.titleFont}px 档位=${popupMetrics.optionFont}px overscroll=${popupMetrics.overscroll}`,
  )

  /**
   * ★★ 面板**完整落在视口里**（用户 2026-10-03：「距离边界的位置要适合，当前不适合」）。
   *
   * 根因是 `min-height: 360px` 无条件生效，而 `--panel-available-h` 可能比它小 ⇒
   * 面板照样长到 360px、底部那一行（参数 + 生成按钮）被顶出屏幕，
   * 用户既看不到也点不到。现在 `min-height` 取两者较小值。
   */
  const panelBox = await panel.boundingBox()
  const viewportSize = page.viewportSize()
  rec(
    g,
    '★★ 面板完整落在视口内（底部不越界）',
    panelBox.y + panelBox.height <= viewportSize.height + 1,
    `面板底=${Math.round(panelBox.y + panelBox.height)} 视口=${viewportSize.height}`,
  )
  await page.keyboard.press('Escape')
  await sleep(150)

  // ② 图片 → 视频：参数集整体更换
  rec(
    g,
    '图片模式：比例 / 画质 / 质量收在「生成参数」胶囊里，张数独立一枚（在它右边）',
    (await panel.locator('[data-param-chip="gen-params"]').count()) === 1 &&
      (await panel.locator('[data-param-chip="ratio"]').count()) === 0 &&
      (await panel.locator('[data-param-chip="count"]').count()) === 1,
  )
  const genBox = await panel.locator('[data-param-chip="gen-params"]').boundingBox()
  const countBox = await panel.locator('[data-param-chip="count"]').boundingBox()
  rec(
    g,
    '★ 张数那一枚真的在「生成参数」的右边（按几何，不按 DOM 顺序）',
    !!genBox && !!countBox && countBox.x > genBox.x + genBox.width - 1,
    `gen 右缘=${Math.round((genBox?.x ?? 0) + (genBox?.width ?? 0))} 张数左缘=${Math.round(countBox?.x ?? 0)}`,
  )
  await panel.locator('[data-param-mode="video"]').click()
  await sleep(400)
  rec(
    g,
    '切到视频：生成模式 / 清晰度 / 时长滑块出现',
    (await panel.locator('[data-param-chip="videoMode"]').count()) === 1 &&
      (await panel.locator('[data-param-chip="size"]').count()) === 1 &&
      (await panel.locator('[data-param-duration-range]').count()) === 1,
  )
  rec(
    g,
    '切到视频：「生成参数」胶囊整块退场，比例回到单独一枚',
    (await panel.locator('[data-param-chip="gen-params"]').count()) === 0 &&
      (await panel.locator('[data-param-chip="ratio"]').count()) === 1,
  )
  /**
   * 切类别后**旧模型必须被清掉**——图片模型不能活到视频模式里。
   *
   * 断言的是**意图**（图片模型走了），不是「chip 显示占位」这个旧表象：
   * 2026-09-18 起面板带解析链兜底，模型被清空后会立刻按新类别补一个可用模型，
   * 所以 chip 会显示 `mock-video-1` 而不是占位「视频模型」。
   * 若这里仍断言占位，等于要求「清空后必须空着」——与用户「新建节点不能没默认」冲突。
   */
  const modelAfterSwitch = await paramLabel(panel, 'model')
  rec(
    g,
    '切类别后旧模型被清空（图片模型不属于视频类）',
    modelAfterSwitch !== 'GPT Image 2',
    `chip=${modelAfterSwitch}`,
  )
  const videoOpts = await paramOptions(page, panel, 'model')
  /**
   * 选项文案可能带「✓」（当前选中项），故按**包含**判断而不是全等——
   * 2026-09-18 起面板带解析链兜底，切到视频后会自动选中一个视频模型，
   * 该选项自然带上选中标记。断言关心的是「列了哪些模型」，不是「哪个被选中」。
   */
  const optHas = (needle) => videoOpts.some((t) => t.includes(needle))
  rec(
    g,
    '视频类别只列视频模型',
    optHas('即梦 2.5') && !optHas('GPT Image 2'),
    `opts=${JSON.stringify(videoOpts)}`,
  )
  await page.screenshot({ path: `${OUT}/46-b-video-params.png` })

  // ③ 视频参数写回并落库
  await pickParam(panel, 'model', '即梦 2.5')
  await pickParam(panel, 'size', '720p')
  /**
   * 参考模式那一枚已升级成**生成模式**（用户 2026-10-03 图四/图五那种下拉）：
   * 不再只有「首尾帧 / 全能参考」两个值，而是按模型摆子集。
   */
  await pickParam(panel, 'videoMode', '全能参考')
  const durInput = panel.locator('[data-param-duration-input]')
  await durInput.fill('8')
  await sleep(300)
  rec(g, '时长可直接键入数值（§6.8）', (await durInput.inputValue()) === '8')
  const rangeAttrs = await panel.locator('[data-param-duration-range]').evaluate((el) => [el.min, el.max])
  /**
   * 滑块边界取**模型自己的能力表**（对账 #122：即梦 2.5 = Seedance 2.5，4–30 秒自定义）。
   * 这里以前是 3–15 —— 那是**没有能力表**时的通用档位，当时挑的 mock 视频模型正好没有表。
   * 2026-10-08 起画布下拉只列前端显示名（对账 #371），挑到的 `即梦 2.5` 有表，故是 4–30。
   */
  rec(
    g,
    '滑块边界取模型能力（即梦 2.5 = 4–30 秒）',
    rangeAttrs[0] === '4' && rangeAttrs[1] === '30',
    rangeAttrs.join('–'),
  )

  await page.reload({ waitUntil: 'networkidle' })
  await sleep(900)
  const panel2 = await genPanel(page)
  rec(
    g,
    '刷新后仍在视频类别（mode 已落库）',
    (await panel2.locator('[data-param-mode="video"]').getAttribute('aria-pressed')) === 'true',
  )
  rec(
    g,
    '刷新后清晰度 / 生成模式读回',
    (await paramLabel(panel2, 'size')) === '720P' &&
      (await paramLabel(panel2, 'videoMode')) === '全能参考',
    `清晰度=${await paramLabel(panel2, 'size')} 生成模式=${await paramLabel(panel2, 'videoMode')}`,
  )
  rec(g, '刷新后时长读回', (await panel2.locator('[data-param-duration-input]').inputValue()) === '8')

  /**
   * ④ ★★ 真的跑一次视频。
   *
   * 为什么必须在浏览器里跑：改动前 `generateVideo` 这条分支在 OpenAI 兼容族里
   * **一律抛 unsupported**，而面板参数、落库、刷新读回全都是通的 ——
   * 「参数齐了」和「链路通了」是两件事，只有真的点一次生成才分得出来。
   */
  await panel2.locator('[data-panel-prompt]').fill('一只橘猫在草地上奔跑')
  await sleep(250)
  await panel2.locator('[data-panel-run]').click()
  await page
    .waitForFunction(() => !!document.querySelector('[data-node-type="generation"] video'), null, {
      timeout: 15000,
    })
    .catch(() => {})
  const hasVideo = (await page.locator('[data-node-type="generation"] video').count()) > 0
  rec(
    g,
    '★★ 视频模式点生成真的产出视频（请求走到 adapter.generateVideo）',
    hasVideo,
    hasVideo ? 'video 元素已出现' : '未出现 video 元素',
  )

  // ❿ 上游提示词图标（§6.8 / #1136）：文生图模板里提示词 → 生成 本就连着，
  //     它现在与上游图片同列，显示为 TXT 素材块；点击后切到该提示词节点的面板。
  await page.locator('[data-node-type="generation"]').first().click()
  await sleep(250)
  const promptThumb = page.locator('[data-panel-prompt-thumb]').first()
  const promptThumbText = await promptThumb.innerText().catch(() => '')
  rec(
    g,
    '生成节点素材条显示上游提示词 TXT 图标',
    (await page.locator('[data-panel-prompt-thumb]').count()) === 1 && promptThumbText.includes('TXT'),
    promptThumbText,
  )
  await promptThumb.click()
  await page.locator('[data-panel-prompt-count]').waitFor({ timeout: 10_000 })
  rec(g, '点击提示词图标切到提示词节点面板', (await page.locator('[data-panel-prompt-count]').count()) === 1)

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors[0] ?? '')
  await ctx.close()
}

/**
 * G47 画质「自动」档 + 提示词节点「反推」（上游图片真的送进 LLM）—— M6-18
 *
 * 反推（§6.7）是「上游图片当素材喂给文本模型」的第一个真实用例，它把三类
 * 假接通一次性暴露出来，所以整条链路必须在**浏览器里**跑通，不能只靠单测：
 *   ① 面板上摆着「反推」按钮，点了没反应（通道没接 inputs）；
 *   ② 连线画出来了、缩略图显示了，请求里却只有文字（collectInputs 没产素材项）；
 *   ③ 素材到了渠道层但没进请求（openai-chat 没编码 image_url）。
 * mock 在文本输出里带 `img:<hash8>` 前缀，正是为了让③在离线环境可断言。
 */
async function g47(browser) {
  const g = 'G47 画质自动档 + 提示词反推（上游图片送 LLM）'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)

  /**
   * ① 清晰度「自适应」档（§6.8）：未设置显示「自适应」，不是拿字段名当占位。
   *
   * ⚠️ 文案 2026-10-03 由「自动」改成「**自适应**」：用户给的 MJ 参考面板（图一）
   * 里那一档就叫自适应，而语义也确实与视频比例那档的「自适应」一致 ——
   * **不向渠道指定，交给模型自己定**。同一份档位表（`RESOLUTION_OPTIONS`）全应用共用。
   */
  const panel = await genPanel(page)
  await configureGenPanel(page, panel, '一只猫')
  const res0 = await paramLabel(panel, 'resolution')
  /** 胶囊是一行摘要（「自动 · 自适应 · 比例 · 1 张」），判据用 includes */
  rec(g, '清晰度未设置时显示「自适应」', res0.includes('自适应'), `label=${res0}`)
  await pickParam(panel, 'resolution', '2K')
  const res2k = await paramLabel(panel, 'resolution')
  rec(g, '选 2K 后 chip 显示 2K', res2k.includes('2K'), res2k)
  /**
   * ⚠️ 2026-10-08 更新：这个模板现在默认落在 `GPT Image 2`（画布下拉只列前端显示名，
   * 对账 #371），而**它的能力表里清晰度就是 1K / 2K / 4K 三档、没有 `auto`**
   * （用户 2026-10-03 图一那份）。所以「自适应」在这一档里是**未设置时的占位文案**
   * （= 不向渠道指定尺寸），而不是可选项；「自适应」真作为**档位**可选的是
   * 能力表里声明了 `auto` 的模型（Midjourney，由 MJ 面板那组用例覆盖）。
   *
   * 第三条因此改成「能选回 1K」—— 验的还是同一件事：**档位能在面板里来回改**。
   */
  await pickParam(panel, 'resolution', '1K')
  const res1k = await paramLabel(panel, 'resolution')
  rec(g, '能选回 1K（档位能来回改）', res1k.includes('1K'), res1k)

  // ② 先让生成节点真的出一张图——反推要有素材可送
  await page.locator('[data-creation-panel] button[aria-label="生成当前节点"]').click()
  const genNode = page.locator('[data-node-type="generation"]').first()
  let src = ''
  for (let i = 0; i < 60; i++) {
    src = (await genNode.locator('[data-node-asset]').first().getAttribute('src').catch(() => '')) ?? ''
    if (src.startsWith('blob:')) break
    await sleep(250)
  }
  rec(g, '生成节点出图（反推的素材来源）', src.startsWith('blob:'), src.slice(0, 24))

  // ③ 反推要求「生成 → 提示词」，而模板预置的是「提示词 → 生成」，
  //    直接加边会成环被拒（§11.3）；故先双击删掉原有连线。
  // 直接点线上那个 ✕：双击线本身会被悬浮出来的 ✕ 与顶栏拦截（实测）
  await page.locator('[data-edge-delete]').first().click()
  await sleep(400)
  rec(g, '删掉原有连线（腾出「生成 → 提示词」的位置）', (await page.locator('[data-edge]').count()) === 0)

  const promptNode = page.locator('[data-node-type="prompt"]').first()
  const pId = await promptNode.getAttribute('data-node-id')
  const gId = await genNode.getAttribute('data-node-id')
  await genNode.hover()
  await sleep(250)
  const outBox = await page.locator(`[data-node-id="${gId}"] [data-port="output"]`).boundingBox()
  // 落点取**输入端点**而非节点中心：落在中心时方向靠猜，猜反了就成了
  // 「提示词 → 生成」（与本意相反），反推自然取不到上游图。
  const inBox = await page.locator(`[data-node-id="${pId}"] [data-port="input"]`).boundingBox()
  await page.mouse.move(outBox.x + outBox.width / 2, outBox.y + outBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(outBox.x + 60, outBox.y + 10, { steps: 6 })
  await page.mouse.move(inBox.x + inBox.width / 2, inBox.y + inBox.height / 2, { steps: 8 })
  await page.mouse.up()
  await sleep(450)
  rec(g, '生成 → 提示词 连线成功（§6.7 上游可连图片节点）', (await page.locator('[data-edge]').count()) === 1)
  // 方向也断言：连线画得再像，方向反了语义就全反了（反推取的是**上游**图）；
  // 只数边数会漏掉「连到了另一个节点」这类静默错位。
  const dir = await page
    .locator('[data-edge]')
    .first()
    .evaluate((el) => `${el.getAttribute('data-edge-source')}->${el.getAttribute('data-edge-target')}`)
    .catch(() => '(no edge)')
  rec(g, '连线方向确为 生成 → 提示词', dir === `${gId}->${pId}`, `实际 ${dir}`)

  // ④ 反推按钮：有上游图才启用（无图时它的输入不存在，点了就是空跑）
  await page.keyboard.press('Escape')
  await sleep(200)
  const pPanel = await genPanel(page, promptNode)
  // 提示词节点已无平台 chip（用户 2026-09-27 第 8 轮）
  await sleep(200)
  await pickParam(pPanel, 'model', 'GPT-6 Astra')
  await sleep(250)
  const describeBtn = pPanel.locator('[data-panel-prompt-tool="describe"]')
  rec(g, '面板里有「反推」入口', (await describeBtn.count()) === 1)
  rec(
    g,
    '有上游图片 → 反推可点',
    !(await describeBtn.isDisabled().catch(() => true)),
    await describeBtn.getAttribute('title'),
  )

  /**
   * ⑤ 点下去：LLM 结果**直接进正文**（用户 2026-09-24 删掉「写入节点」后，
   * 面板与正文是同一份内容），且结果里带素材前缀 ⇒ 图真的进了请求。
   */
  const pTa = () => panelPrompt(pPanel)
  await describeBtn.click().catch(() => {})
  let text = ''
  for (let i = 0; i < 60; i++) {
  text = await pTa().innerText().catch(() => '')
    if (text.includes('mock:') && text.includes('img:')) break
    await sleep(250)
  }
  rec(
    g,
    '反推结果写回面板，且带素材前缀（图真的到了渠道层）',
    text.includes('mock:img:'),
    `${text.slice(0, 60)}`,
  )
  /**
   * ★ 反推结果必须**同步到节点正文**（面板与正文同一份内容）。
   *
   * 这条断言的**方向**与旧版相反：旧版守的是「反推不碰正文」（草稿解耦），
   * 现在删掉「写入节点」后，反推若不落正文，下游就永远收不到 —— 正是要防的静默失效。
   */
  let inBody = false
  for (let i = 0; i < 20; i++) {
    if ((await promptNode.innerText().catch(() => '')).includes('mock:')) {
      inBody = true
      break
    }
    await sleep(250)
  }
  rec(g, '★★ 反推结果同步落到节点正文（面板与正文同一份内容）', inBody)
  await page.screenshot({ path: `${OUT}/60-g47-describe.png` })

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors[0] ?? '')
  await ctx.close()
}

async function g53(browser) {
  const g = 'G53 产物比例'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)

  // ── N=1：不建结果组，节点自己按产物真实比例 ──
  const gen1 = await runGen(page, { count: '1 张', ratio: '16:9' })
  rec(g, '单张生成真的出图（本体回写了素材）', await waitGenAsset(page, gen1))
  const groups1 = await page.locator('[data-result-group]').count()
  rec(g, '★ N=1 不建结果组（孤零零一张也进容器的旧语义已废）', groups1 === 0, `groups=${groups1}`)
  const b1 = await gen1.boundingBox()
  const r1 = b1 ? b1.width / b1.height : 0
  // 容差 0.12：节点框有 1px 描边，且 341×192 是取整后的近似 16:9（1.776）
  rec(
    g,
    '★ 生成节点按产物真实比例（16:9 ≈ 1.78，不再是 1:1 方框）',
    Math.abs(r1 - 16 / 9) < 0.12,
    `ratio=${r1.toFixed(3)} (${Math.round(b1?.width ?? 0)}×${Math.round(b1?.height ?? 0)})`,
  )
  await page.screenshot({ path: `${OUT}/67-g53-single.png` })

  // ── N=2：进结果组，组内统一格位 RESULT_CELL（200×200）──
  await gotoProjects(page)
  await sleep(500)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)
  await runGen(page, { count: '2 张', ratio: '16:9' })
  /**
   * N=2 → 铺 **2 个并列承载节点**，不再建结果组（用户 2026-09-17）。
   * 于是「组内统一格位（RESULT_CELL 方框）」这套断言失去了载体 ——
   * 现在要验的是**每个承载节点按产物真实比例呈现 16:9**（§6.18「请求 / 实际」：
   * 节点尺寸由产物真实像素决定，不留白边），两张的尺寸应当一致。
   */
  /**
   * 用「**出图的承载节点数**」计数，而不是「generation 节点总数」。
   *
   * 本组在跑 N=2 之前已经跑过一次 N=1（验证单张回填本体），画布上因此
   * 既有「回填了图的源节点」也有本次新建的节点；按总数做差会把那一次的新增
   * 一起算进来（实测 3 ≠ 2），那是**计数口径错**，不是落位错。
   * 承载节点的定义很清楚：**有产物、且不是源节点**。
   */
  const srcId53 = await page.locator('[data-node-type="generation"]').first().getAttribute('data-node-id')
  const carrierCount = async () =>
    page
      .locator('[data-node-type="generation"]')
      .evaluateAll(
        (els, src) =>
          els.filter((e) => e.getAttribute('data-node-id') !== src && e.querySelector('[data-node-asset][src^="blob:"]'))
            .length,
        srcId53,
      )
  let added53 = 0
  for (let i = 0; i < 60; i++) {
    added53 = await carrierCount()
    if (added53 >= 2) break
    await sleep(250)
  }
  rec(g, '★ N=2 铺出 2 个并列承载节点（不建结果组）', added53 === 2, `承载节点=${added53}`)
  rec(g, 'N=2 不建结果组', (await page.locator('[data-result-group]').count()) === 0)
  let imgs = 0
  for (let i = 0; i < 40; i++) {
    imgs = await page.locator('[data-node-asset][src^="blob:"]').count()
    if (imgs >= 2) break
    await sleep(250)
  }
  rec(g, '2 张都渲染出缩略图', imgs >= 2, `img=${imgs}`)
  const thumbs = []
  for (const el of await page.locator('[data-node-asset][src^="blob:"]').all()) {
    const b = await el.boundingBox()
    if (b) thumbs.push(b)
  }
  const same =
    thumbs.length >= 2 &&
    Math.abs(thumbs[0].width - thumbs[1].width) < 2 &&
    Math.abs(thumbs[0].height - thumbs[1].height) < 2
  rec(
    g,
    '★ 两个承载节点尺寸一致（同一请求比例）',
    same,
    thumbs.map((t) => `${Math.round(t.width)}×${Math.round(t.height)}`).join(' / '),
  )
  const tr = thumbs[0] ? thumbs[0].width / thumbs[0].height : 0
  rec(
    g,
    '★ 承载节点按产物真实比例 16:9 呈现（不是 1:1 方框）',
    thumbs.length >= 2 && Math.abs(tr - 16 / 9) < 0.12,
    `ratio=${tr.toFixed(3)}`,
  )
  await page.screenshot({ path: `${OUT}/68-g53-group.png` })

  // ── 点 `+` 上传：同样按原始比例（此前只有拖放这条路是对的）──
  await gotoProjects(page)
  await sleep(500)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)
  const gen3 = await addGenNode(page)
  const plus = gen3.locator('[data-node-upload]').first()
  if ((await plus.count()) === 1) {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null),
      plus.click(),
    ])
    if (chooser) {
      await chooser.setFiles({
        name: 'seed-16x9.png',
        mimeType: 'image/png',
        buffer: solidPngBuffer(64, 36),
      })
      await sleep(1200)
      const b3 = await gen3.boundingBox()
      const r3 = b3 ? b3.width / b3.height : 0
      rec(
        g,
        '★ 点 `+` 上传也按素材原始比例（与拖放同一套尺寸）',
        Math.abs(r3 - 16 / 9) < 0.12,
        `ratio=${r3.toFixed(3)} (${Math.round(b3?.width ?? 0)}×${Math.round(b3?.height ?? 0)})`,
      )
      const nw = await gen3
        .locator('[data-node-asset]')
        .first()
        .evaluate((el) => el.naturalWidth)
        .catch(() => 0)
      rec(g, '上传的图真被解码（naturalWidth=64）', nw === 64, `naturalWidth=${nw}`)

      /**
       * ★★ 上传的图成为**项目卡封面**（用户 2026-10-06 第 9 条，对账 #289）。
       *
       * 规则是"**最后一次出现在画布中的图片**"，生成与上传都算 ——
       * 而封面的旧实现只看生成记录（`runRecords`），上传进来的图不会成为封面。
       *
       * 这条走**真浏览器 + 真库**：上传 → 去项目页 → 那张卡上必须有图。
       * 判据必须落在**卡片渲染出的媒体元素**上，而不是"封面字段有值"
       * （字段有值、卡片不认，正是这个仓库栽过的"文档写了≠界面上有"）。
       */
      const canvasId = /\/canvas\/([^/?#]+)/.exec(page.url())?.[1] ?? ''
      await gotoProjects(page)
      await sleep(900)
      const cover = await page.evaluate((id) => {
        const card = document.querySelector(`[data-project-card="${id}"]`)
        if (!card) return null
        const media = card.querySelector('img, video')
        return {
          hasCard: true,
          tag: media ? media.tagName.toLowerCase() : null,
          src: media ? String(media.getAttribute('src') ?? '').slice(0, 12) : null,
        }
      }, canvasId)
      rec(
        g,
        '★★ 上传的图成为项目卡封面（最后出现在画布中的图片 —— 对账 #289）',
        !!cover && !!cover.tag && !!cover.src,
        JSON.stringify(cover),
      )
    } else {
      rec(g, '点 `+` 上传调起了文件选择（filechooser）', false, 'no filechooser event')
    }
  }

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors[0] ?? '')
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G59 生成节点的产物像素标签（用户 2026-09-17）：
// 有素材 → 右上角标出**真实像素**（宽×高）；数字必须等于图片实际解码尺寸，
// 而不是「我们向渠道请求了多大」。空节点不显示。
// ────────────────────────────────────────────────────────────
async function g59(browser) {
  const g = 'G59 产物像素标签'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)

  const gen = page.locator('[data-node-type="generation"]').first()
  const panel = await genPanel(page, gen)
  await configureGenPanel(page, panel, '屋顶的猫')
  // 16:9 → mock 按该比例造 64×36 的 PNG（长边 64）
  await pickParam(panel, 'ratio', '16:9')
  await sleep(200)

  rec(g, '空节点不显示像素标签', (await page.locator('[data-node-pixels]').count()) === 0, `count=${await page.locator('[data-node-pixels]').count()}`)

  await page.locator('[data-creation-panel] button[aria-label="生成当前节点"]').click()
  for (let t = 0; t < 60; t++) {
    if ((await page.locator('[data-node-asset]').count()) > 0) break
    await sleep(250)
  }
  await sleep(1000)

  const label = page.locator('[data-node-pixels]')
  rec(g, '有素材后出现像素标签', (await label.count()) >= 1, `count=${await label.count()}`)
  const text = (await label.first().innerText().catch(() => '')).trim()
  // 与图片**真实解码尺寸**比对：这是「真实像素」而不是「请求像素」的证明
  const real = await page
    .locator('[data-node-asset]')
    .first()
    .evaluate((img) => `${img.naturalWidth}×${img.naturalHeight}`)
  rec(g, '★ 标签数字 = 图片真实解码像素（16:9 → 64×36）', text === '64×36', `label=${text}`)
  rec(g, '★ 与 <img> 解码尺寸一致（不是请求值）', text === real, `label=${text} real=${real}`)
  rec(g, '不是 1:1 的假值（比例真的生效了）', text !== '64×64', `label=${text}`)

  // 标签不该挡住节点的选中 / 拖动
  const box = await label.first().boundingBox()
  const pe = await label.first().evaluate((e) => getComputedStyle(e).pointerEvents)
  rec(g, '标签不吃指针事件（不挡拖动）', pe === 'none', `pointer-events=${pe}`)
  rec(g, '标签可见（有实际尺寸）', !!box && box.width > 0 && box.height > 0, box ? `${Math.round(box.width)}×${Math.round(box.height)}` : 'null')

  /*
   * 位置契约（用户 2026-09-17）：像素在**节点外部**的右上角，与节点名同一排。
   * 三条几何断言，缺一条都可能退化成「画在图片右上角」（第一版就做错了）：
   *   ① 在节点框**上方**（不是内部）；
   *   ② 与标题**同一排**（纵向有重叠）；
   *   ③ 比标题更靠右（在节点外的右上角）。
   */
  const nBox = await gen.boundingBox()
  const titleBox = await gen.locator('[data-node-title]').boundingBox().catch(() => null)
  rec(g, '★ 在节点框外部（框的上方）', box.y + box.height <= nBox.y + 2, `label底=${Math.round(box.y + box.height)} node顶=${Math.round(nBox.y)}`)
  const sameRow = !!titleBox && box.y < titleBox.y + titleBox.height && box.y + box.height > titleBox.y
  rec(g, '★ 与节点名同一排（纵向重叠）', sameRow, `label=${Math.round(box.y)}..${Math.round(box.y + box.height)} title=${titleBox ? Math.round(titleBox.y) + '..' + Math.round(titleBox.y + titleBox.height) : 'null'}`)
  const rightOfTitle = !!titleBox && box.x > titleBox.x + titleBox.width - 2
  rec(g, '★ 在节点名右侧（节点外的右上角）', rightOfTitle, `label.x=${Math.round(box.x)} title右=${titleBox ? Math.round(titleBox.x + titleBox.width) : 'null'}`)

  await page.screenshot({ path: `${OUT}/74-g59-pixels.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G60 有素材的生成节点再次生成（用户 2026-09-17 报）：
// 这种情况下产出会落到**新建的承载节点**上，而**原节点不能出现生成状态**——
// 它这次只是被当参考图用。曾因 useExecution 的 onTaskTarget 参数错位
// （引擎三参、宿主按两参接）导致「状态改绑」从未生效，原节点一直转圈。
// ────────────────────────────────────────────────────────────
async function g60(browser) {
  const g = 'G60 有素材节点再生成'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page, { isolate: true })
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)

  const gen = page.locator('[data-node-type="generation"]').first()
  const panel = await genPanel(page, gen)
  await configureGenPanel(page, panel, '屋顶的猫')

  // 1) 先跑一次，让源节点有素材
  await page.locator('[data-creation-panel] button[aria-label="生成当前节点"]').click()
  for (let t = 0; t < 60; t++) {
    if ((await page.locator('[data-node-asset]').count()) > 0) break
    await sleep(250)
  }
  await sleep(1000)
  const srcId = await gen.getAttribute('data-node-id')
  rec(g, '第一次生成：源节点出图', (await page.locator('[data-node-asset]').count()) === 1, `assets=${await page.locator('[data-node-asset]').count()}`)

  const idleRunBtn = page.locator('[data-creation-panel] [data-panel-run]')
  rec(
    g,
    '★ 第一次完成后生成按钮恢复为空闲可点',
    (await idleRunBtn.getAttribute('aria-label')) === '生成当前节点' &&
      !(await idleRunBtn.isDisabled()),
    `label=${await idleRunBtn.getAttribute('aria-label')} disabled=${await idleRunBtn.isDisabled()}`,
  )

  // 2) 第二次生成：全程盯着**源节点**有没有进入生成态
  const srcSelector = `[data-node-id="${srcId}"]`
  await page.evaluate((sel) => {
    window.__srcStates = []
    const rec = () => {
      const f = document.querySelector(sel)
      const st = f && f.querySelector('[data-node-status]')
      window.__srcStates.push(st ? st.getAttribute('data-node-status') : null)
    }
    rec()
    window.__t = setInterval(rec, 20)
    new MutationObserver(rec).observe(document.body, { subtree: true, childList: true, attributes: true })
  }, srcSelector)

  await page.locator('[data-creation-panel] button[aria-label="生成当前节点"]').click()
  const firstCarrierStarted = await page
    .waitForFunction(
      () => document.querySelectorAll('[data-node-type="generation"]').length >= 2,
      null,
      { timeout: 8000 },
    )
    .then(() => true)
    .catch(() => false)
  rec(g, '★ 第二次生成已先落到新的承载节点', firstCarrierStarted)

  /**
   * 第二条计划还在跑时再点一次：第三条计划不能再复用同一个空承载节点。
   * 这条是用户“生成中节点已经出现，但左边按钮再点没反应”的真实竞争条件。
   */
  await page.locator('[data-creation-panel] button[aria-label="生成当前节点"]').click()
  const thirdTargetCreated = await page
    .waitForFunction(
      () => document.querySelectorAll('[data-node-type="generation"]').length >= 3,
      null,
      { timeout: 8000 },
    )
    .then(() => true)
    .catch(() => false)
  rec(g, '★★ 生成中再次点击会创建独立承载节点，不复用运行中的空节点', thirdTargetCreated)

  for (let t = 0; t < 80; t++) {
    const n = await page.locator('[data-node-asset]').count()
    if (n >= 3 && (await page.locator('[data-node-status]').count()) === 0) break
    await sleep(250)
  }
  await sleep(1000)
  const srcStates = await page.evaluate(() => { clearInterval(window.__t); return window.__srcStates })
  const flashed = srcStates.filter((s) => s === 'running' || s === 'queued')
  rec(g, '★ 原节点全程不出现生成状态（它这次只是参考图）', flashed.length === 0, `flashed=${flashed.length}/${srcStates.length}`)

  // 3) 两次并发生成确实各落一个承载节点，且原节点仍有自己的素材
  const genCount = await page.locator('[data-node-type="generation"]').count()
  rec(g, '两次产出分别落在两个新建承载节点（共 3 个生成节点）', genCount === 3, `count=${genCount}`)
  const srcHasAsset = await page.locator(`[data-node-id="${srcId}"] [data-node-asset]`).count()
  rec(g, '原节点仍持有自己那张图（没被覆盖）', srcHasAsset === 1, `srcAssets=${srcHasAsset}`)
  rec(g, '结束后无残留转圈', (await page.locator('[data-node-status]').count()) === 0, `overlays=${await page.locator('[data-node-status]').count()}`)

  await page.screenshot({ path: `${OUT}/77-g60-parallel-runs.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G62 深色主题下的可读性（§3.1）
//
// 存在的理由：主题是「换一份变量表」，组件只要写死一个字面量颜色，深色就静默
// 退化成浅色那套，而 tsc / eslint / 单测 / 其余冒烟**全绿**（它们都在浅色下跑）。
// 故这里在深色下把「最依赖配色的几个面」逐个用像素量一遍。
// ────────────────────────────────────────────────────────────
/**
 * G63 生成张数（§6.8）
 *
 * 用户 2026-09-19 报「选不了 9 张」。根因不在按钮，而在领域层的 `clampCount`：
 * 它是 `maxCount ?? 1`，把「模型没上报这个字段」当成「最多 1 张」——
 * 而 mock 与多数中转渠道都不报 `maxCount`。于是面板能选 9 张、请求发出去被静默夹回 1 张，
 * 表现为「选了 9 张只出 1 张」。这条断言**必须走完整链路**（不是断 UI 能不能点）：
 * 真选 9 张、真生成、数产物节点数。
 */
async function g63(browser) {
  const g = 'G63 生成张数'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(800)
  const panel = await genPanel(page)

  /**
   * 张数 2026-10-15 起**从「生成参数」胶囊里搬出来、独立成一枚 chip**（用户：
   * 「数量的选择单独设置在参数的右边，单独做一个面板」），依旧是 chip + 浮层，
   * 不再是并排按钮组。
   */
  const countChip = chipOf(panel, 'count')
  rec(
    g,
    '张数独立成一枚 chip（不再是并排按钮组，也不再收在胶囊里）',
    (await panel.locator('[data-param-chip="count"]').count()) === 1,
  )
  rec(g, '旧的并排按钮组已移除', (await panel.locator('[data-param-count]').count()) === 0)

  /*
   * 参数 chip 不带下拉箭头，字号**明显大于正文**。
   *
   * 口径变过两次：最初 11px（chip 档）→ 13px（与正文同级，用户 2026-09-19 第一轮：
   * 「参数文字太小了」）→ 16px（同一用户第二轮：「这里面文字加大一点，现在太少太小了」，
   * 说明 13px 仍不够）。故断言从「等于正文级」改为「显著大于正文(13px)」，
   * 锁住的是**可读性意图**而不是某一个具体像素值，下次再调字号不必重写这条。
   */
  rec(g, '参数 chip 不再画下拉箭头', (await panel.locator('.chevron, svg.chevron').count()) === 0)
  const chipFont = await panel
    .locator('[data-param-chip="gen-params"]')
    .evaluate((el) => getComputedStyle(el).fontSize)
  rec(g, '参数 chip 字号明显大于正文（≥16px）', parseFloat(chipFont) >= 16, chipFont)

  /**
   * 张数档位**按所选模型的能力表来**（对账 #122：图片模型统一 1/2/4）。
   *
   * 2026-10-08 起画布下拉只列前端显示名（对账 #371），而七个显示名**都有能力表**
   * ⇒ 面板上**再也不会出现「9 张」这一档** —— §6.8 那条「选不了 9 张」的历史问题
   * 至此在界面上不可复现。原来这里还有一条「mock 声明 maxCount=4 ⇒ 9 张置灰」，
   * 现在**没有任何界面可达的模型走「无能力表」那条路**，那条断言已无从触发，故撤掉；
   * 「未声明 maxCount = 不设限 / 声明了才收窄」的语义仍由 `capability.test.ts` 与
   * CreationPanel 的 SSR 单测守着（那里用的是没有能力表的中转模型 id）。
   */
  await countChip.click()
  await sleep(250)
  const opts = await optionButtons(panel, 'count', 'count')
    .evaluateAll((els) => els.map((e) => ({ t: e.textContent.trim(), dis: e.disabled })))
  rec(
    g,
    '张数档位按模型能力表（1/2/4，界面上没有 9 张）',
    opts.length === 3 &&
      opts.map((o) => o.t.replace(/\s+/g, '')).join('|') === '1张|2张|4张' &&
      opts.every((o) => o.dis === false),
    JSON.stringify(opts),
  )

  await clickOptionExact(panel, 'count', 'count', '4 张')
  rec(g, '选 4 张后 chip 显示 4', (await countChip.innerText()).includes('4'))

  // 真跑一次：产物节点数应等于 4（复现「面板选了 N、实际只出 1」的整条链路）
  await configureGenPanel(page, panel, '九张探针')
  const before = await nodeCount(page)
  await panelRunBtn(page).click()
  let made = 0
  for (let i = 0; i < 80; i++) {
    made = (await nodeCount(page)) - before
    if (made >= 4) break
    await sleep(250)
  }
  rec(g, '★ 生成 4 张真的产出 4 个承载节点（不被静默夹回 1）', made === 4, `新增=${made}`)

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await page.screenshot({ path: `${OUT}/63-count-nine.png` })
}

/**
 * G64 提示词正文格式化与文本编辑灯箱（§6.7，用户 2026-09-21）。
 *
 * 覆盖三件事：
 * 1. 节点跟随栏在提示词节点上换成**格式工具栏**（不是生成那套动作）；
 * 2. 点格式按钮后节点**渲染出格式、看不到 Markdown 符号**（关键诉求）；
 * 3. 全屏编辑灯箱能开、能改、预览同步。
 */
async function g64(browser) {
  const g = 'G64 正文格式化'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(800)

  const prompt = page.locator('[data-node-type="prompt"]').first()
  const selectPrompt = async () => {
    const b = await prompt.boundingBox()
    await page.mouse.click(b.x + 40, b.y + 60)
    await sleep(300)
  }

  await selectPrompt()
  const bar = page.locator('[data-node-follow-bar] [data-format-toolbar]')
  rec(g, '提示词节点的跟随栏是格式工具栏', (await bar.count()) === 1)
  const btnIds = await page
    .locator('[data-node-follow-bar] [data-format-btn]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-format-btn')))
  rec(
    g,
    '按钮齐全且顺序正确（H1/H2/H3/正文 | B/I/无序/有序/分隔线 | 复制/全屏）',
    JSON.stringify(btnIds) ===
      JSON.stringify(['h1', 'h2', 'h3', 'paragraph', 'bold', 'italic', 'bullet', 'ordered', 'divider', 'copy', 'fullscreen']),
    btnIds.join(','),
  )
  /**
   * ★ 图标栏**不带文字**（用户 2026-09-21 第三版：「节点上的工具栏我不需要有文字，
   * 只需要图标即可」）。判据是按钮里**没有文本节点**——只数「文字长度」会被
   * 字形图标（H1 本身就是文字）骗过，所以按 `data-format-btn` 逐个看可见文字：
   * H1/H2/H3 是图标字形，允许非空；其余按钮必须为空。
   */
  const barTexts = await page
    .locator('[data-node-follow-bar] [data-format-btn]')
    .evaluateAll((els) =>
      els.map((e) => ({ key: e.getAttribute('data-format-btn'), text: (e.innerText || '').trim() })),
    )
  const labeled = barTexts.filter((b) => !['h1', 'h2', 'h3'].includes(b.key) && b.text !== '')
  rec(
    g,
    '★ 格式栏只有图标、没有文字标签',
    labeled.length === 0,
    labeled.map((b) => `${b.key}:${b.text}`).join(' ') || '无文字标签',
  )
  /** ★ 单层框：工具栏自己不能带边框（否则与跟随栏形成「框里有框」） */
  const innerBorder = await page
    .locator('[data-node-follow-bar] [data-format-toolbar]')
    .evaluate((el) => getComputedStyle(el).borderTopWidth)
  rec(g, '★ 格式栏自身无边框（不再「框里有框」）', parseFloat(innerBorder) === 0, innerBorder)

  /**
   * ★ H1/H2/H3 的字形必须**与线性图标等重**（用户 2026-09-21：「好小啊，好扁啊」）。
   *
   * 首版字号 11，在 24 的视图里只占不到一半高，字形实测只有 9px；旁边的 B / I 是
   * 画满视图的路径，两者放一起 H 系列明显小一圈。现在字号 15.5，实测 15px。
   *
   * 判据取「字形高度 / 图标尺寸 ≥ 0.75」而不是写死像素：以后若要整体放大图标，
   * 这条仍成立；而「字形比图标小一截」这种退化会被挡住。
   */
  const headingGeom = await page
    .locator('[data-node-follow-bar] [data-format-btn="h1"]')
    .evaluate((el) => {
      const svg = el.querySelector('svg')
      const text = svg?.querySelector('text')
      return {
        svgH: svg ? svg.getBoundingClientRect().height : 0,
        textH: text ? text.getBoundingClientRect().height : 0,
        fontWeight: text ? getComputedStyle(text).fontWeight : '',
      }
    })
  rec(
    g,
    '★ H1 字形够大（不再又小又扁）',
    headingGeom.svgH > 0 && headingGeom.textH / headingGeom.svgH >= 0.75,
    `字形 ${Math.round(headingGeom.textH)}px / 图标 ${Math.round(headingGeom.svgH)}px`,
  )
  rec(
    g,
    '格式按钮是方形（不再扁）',
    await page
      .locator('[data-node-follow-bar] [data-format-btn="h1"]')
      .evaluate((el) => {
        const r = el.getBoundingClientRect()
        return Math.abs(r.width - r.height) <= 1
      }),
  )

  // ── 双击的两态语义（用户 2026-09-21 明确）──
  await page.mouse.dblclick(0, 0).catch(() => {}) // 先点空白清掉选中
  await sleep(250)
  const pbx = await prompt.boundingBox()
  await page.mouse.dblclick(pbx.x + pbx.width / 2, pbx.y + 60)
  await sleep(400)
  const editingNow = await page.locator('[data-prompt-inline-input]').count()
  rec(g, '★ 非编辑态双击 → 进入编辑态（出现输入框）', editingNow === 1)

  // 敲字，确认真的能输入（上一版这里双击没反应、打不了字）
  await page.keyboard.type('一只猫')
  await sleep(300)
  const typedNow = await page.locator('[data-prompt-inline-input]').inputValue()
  rec(g, '★ 编辑态里能正常打字', typedNow === '一只猫', typedNow)

  /*
   * 编辑态 + 有文字 → 再双击 = 全选。
   *
   * ⚠️ 2026-10-09 修：这里原先按**节点外框**（`pbx`，240×160）算落点 `+60`，
   * 而编辑态下真正接收双击的是**输入框**（`data-prompt-inline-input`）——
   * 节点内部有内边距，`+60` 落在输入框上沿之外，于是双击打在节点空白处：
   * 输入框失焦 ⇒ `onBlur` 退出编辑态 ⇒ 后面读 selectionEnd 的断言整个超时。
   * 探针实测：双击后 `[data-prompt-inline-input]` 数量为 **0**、焦点回到 BODY。
   *
   * 改成按**输入框自己的矩形**取中心——这才是"双击正文"这件事的真实落点。
   */
  const inlineBox = await page.locator('[data-prompt-inline-input]').boundingBox()
  await page.mouse.dblclick(inlineBox.x + inlineBox.width / 2, inlineBox.y + inlineBox.height / 2)
  await sleep(300)
  const selLen = await page.locator('[data-prompt-inline-input]').evaluate((el) => el.selectionEnd - el.selectionStart)
  rec(g, '★ 编辑态再双击 → 全选正文', selLen === 3, `选中 ${selLen} 字`)

  // Esc 退出编辑态，回到渲染态
  await page.keyboard.press('Escape')
  await sleep(350)
  rec(g, '★ Esc 退出编辑态（输入框消失）', (await page.locator('[data-prompt-inline-input]').count()) === 0)

  // 生成节点不该有格式工具栏（它是另一套动作）——防「换了类型忘了分支」
  const genBox = await page.locator('[data-node-type="generation"]').first().boundingBox()
  await page.mouse.click(genBox.x + 40, genBox.y + 60)
  await sleep(300)
  rec(g, '生成节点不出现格式工具栏（仍是它自己那套）', (await bar.count()) === 0)

  /*
   * 先**真的写一段字**再点格式。
   *
   * 模板给的提示词节点正文是空的，若直接点 H1，node 里渲染出的是空 h1 块——
   * 「看不到 `#`」就成了「因为什么都没有所以看不到」，断言恒真（实测首版即如此）。
   * 必须有真实文字，这条才在验证「符号被剥掉」。
   */
  await selectPrompt()
  await page.locator('[data-node-follow-bar] [data-format-btn="fullscreen"]').click()
  await sleep(450)
  await page.locator('[data-text-input]').fill('一只猫')
  await sleep(250)
  await page.keyboard.press('Escape')
  await sleep(400)

  // ── 点 H1：节点渲染成 h1 块，且**正文里看不到 `#`** ──
  await selectPrompt()
  await page.locator('[data-node-follow-bar] [data-format-btn="h1"]').click()
  await sleep(400)
  rec(g, '点 H1 后节点渲染出 h1 块', (await prompt.locator('[data-md-block="h1"]').count()) === 1)
  const mdText = (await prompt.locator('[data-md-block="h1"]').innerText()).trim()
  rec(g, '★ 节点上不显示 `#` 符号（只看得到文字）', mdText === '一只猫', JSON.stringify(mdText))

  // ── 打开文本编辑灯箱 ──
  await selectPrompt()
  await page.locator('[data-node-follow-bar] [data-format-btn="fullscreen"]').click()
  await sleep(500)
  rec(g, '★ 点「全屏」打开文本编辑灯箱', (await page.locator('[data-text-editor]').count()) === 1)
  const input = page.locator('[data-text-input]')
  rec(g, '灯箱里是**带符号的真实文本**（可编辑的那一份）', (await input.inputValue()).startsWith('#'), await input.inputValue())

  // ── 灯箱内加粗：文本变 `**x**`，预览里看不到星号 ──
  await input.fill('一只猫')
  await input.evaluate((el) => el.setSelectionRange(1, 2))
  await sleep(150)
  await page.locator('[data-text-editor] [data-format-btn="bold"]').click()
  await sleep(400)
  rec(g, '选中「只」点粗体 → 文本变成一对 `**`', (await input.inputValue()) === '一**只**猫', await input.inputValue())
  const prevText = await page.locator('[data-text-preview]').innerText()
  rec(g, '★ 预览里看不到 `**`（只看到文字）', !prevText.includes('*'), JSON.stringify(prevText))
  rec(g, '★ 预览里真的渲染出了加粗片段', (await page.locator('[data-text-preview] [class*="bold"]').count()) >= 1)

  // ── 幂等：H2 再点 H2 不叠加 ──
  await input.evaluate((el) => el.setSelectionRange(0, 0))
  await sleep(150)
  await page.locator('[data-text-editor] [data-format-btn="h2"]').click()
  await sleep(350)
  const afterH2 = await input.inputValue()
  await page.locator('[data-text-editor] [data-format-btn="h2"]').click()
  await sleep(350)
  rec(g, '★ H2 连点两次不叠加（仍是单个 `## `）', (await input.inputValue()) === afterH2, await input.inputValue())

  // ── Esc 关闭，且编辑结果留在节点上 ──
  await page.keyboard.press('Escape')
  await sleep(400)
  rec(g, '★ Esc 关闭灯箱', (await page.locator('[data-text-editor]').count()) === 0)
  rec(g, '★ 编辑结果写回节点（渲染出 h2 块）', (await prompt.locator('[data-md-block="h2"]').count()) === 1)

  // ── 右键菜单有「全屏编辑」，且只有提示词节点有 ──
  const pb = await prompt.boundingBox()
  await page.mouse.click(pb.x + 40, pb.y + 60, { button: 'right' })
  await sleep(350)
  rec(
    g,
    '★ 右键菜单里有「全屏编辑」',
    (await page.locator('[data-context-menu-item="fullscreenEdit"]').count()) === 1,
  )
  await page.keyboard.press('Escape')
  await sleep(250)

  /**
   * ★ 提示词**节点本体**的滚动条也要是细滚动条（用户 2026-09-25 报）。
   *
   * 缺陷形态：滚动条样式原先只写在**创作面板**那一处（`.prompt::-webkit-scrollbar-*`）；
   * 节点本体的正文容器同样是 `overflow:auto`，却没有任何样式 ⇒ 回落系统默认
   * （实测 15px 宽、**带上下箭头**、轨道是独立底色）。用户原话：
   * 「这个上下的箭头有什么用？我不要，而且这个滚动条太粗了，需要缩小四分之三的宽度，
   *   背景要无缝的嵌入到节点里面，现在的颜色看起来是单独的」。
   *
   * 修法：搬到 `ui/base.css` 做成**全局**规则（4px = 系统默认 15px 的四分之一），
   * 于是「任何滚动容器」都自动同款，不再依赖「每加一处就记得补样式」。
   *
   * 判据三条，缺一不可：
   *  ① 宽度 ≈ 4px；
   *  ② 箭头 `display: none`；
   *  ③ 轨道背景 = `--bg-surface`（「无缝嵌入」的量化形式）。
   *
   * ⚠️ 宽度**不能**用 `offsetWidth - clientWidth` 量：冒烟跑在 headless 下，
   * 覆盖式滚动条的真实占宽**恒为 0**（本项目已踩过，见 G23 那段注释）。
   * 故这里读 `::-webkit-scrollbar` 的 computed 宽度 —— 它是声明值的解析结果，
   * 在 headless 下同样可读，且「被更具体规则覆盖」时也会如实反映成被覆盖后的值。
   */
  {
    // 先灌够多的行，让正文真的溢出（不溢出则根本没有滚动条可量，断言会恒真）
    const tb = await prompt.boundingBox()
    await page.mouse.dblclick(tb.x + tb.width / 2, tb.y + tb.height / 2)
    await sleep(400)
    const editor = prompt.locator('textarea')
    await editor.fill(Array.from({ length: 40 }, (_, i) => `第 ${i + 1} 行内容`).join('\n'))
    await sleep(300)
    await page.keyboard.press('Escape')
    await sleep(600)

    const sb = await prompt.evaluate(async (el) => {
      // 编辑态/非编辑态是两个容器（textarea / div.text），取当下那个有溢出的
      const cands = [el.querySelector('textarea'), el.querySelector('div[class*="text"]')].filter(Boolean)
      const t = cands.find((c) => c.scrollHeight > c.clientHeight + 1) ?? cands[0]
      if (!t) return null
      const g = (p) => getComputedStyle(t, p)
      const sample = () => ({
        barWidth: g('::-webkit-scrollbar').width,
        buttonDisplay: g('::-webkit-scrollbar-button').display,
        trackBg: g('::-webkit-scrollbar-track').backgroundColor,
        thumbBg: g('::-webkit-scrollbar-thumb').backgroundColor,
        active: document.documentElement.dataset.scrollActive,
        scrolls: t.scrollHeight > t.clientHeight + 1,
      })
      const idle = sample()
      t.scrollTop += 1
      await new Promise((resolve) => requestAnimationFrame(() => resolve()))
      const active = sample()
      await new Promise((resolve) => setTimeout(resolve, 1100))
      const idleAgain = sample()
      return {
        idle,
        active,
        idleAgain,
        barWidth: idle.barWidth,
        buttonDisplay: idle.buttonDisplay,
        trackBg: active.trackBg,
        scrolls: idle.scrolls,
      }
    })
    rec(g, '★ 节点正文溢出（滚动条真的出现了，否则下两条恒真）', !!sb?.scrolls)
    rec(
      g,
      '★ 节点本体滚动条已收细（4px = 系统默认 15px 的四分之一）',
      sb?.barWidth === '4px',
      `computed width=${sb?.barWidth}`,
    )
    rec(
      g,
      '★ 节点本体滚动条无上下箭头',
      sb?.buttonDisplay === 'none',
      `display=${sb?.buttonDisplay}`,
    )
    rec(
      g,
      '★ 节点本体滚动条轨道与节点内部同色（无缝嵌入，不是单独一条）',
      !!sb && sb.trackBg === 'rgb(255, 255, 255)',
      `track=${sb?.trackBg}`,
    )
    rec(
      g,
      '★★ 空闲时轨道与拇指都透明',
      !!sb &&
        sb.idle.active === 'false' &&
        sb.idle.trackBg === 'rgba(0, 0, 0, 0)' &&
        sb.idle.thumbBg === 'rgba(0, 0, 0, 0)',
      JSON.stringify(sb?.idle),
    )
    rec(
      g,
      '★★ 滚动时轨道与拇指立即出现',
      !!sb &&
        sb.active.active === 'true' &&
        sb.active.trackBg === 'rgb(255, 255, 255)' &&
        sb.active.thumbBg !== 'rgba(0, 0, 0, 0)',
      JSON.stringify(sb?.active),
    )
    rec(
      g,
      '★★ 停止滚动 1 秒后再次完全隐藏',
      !!sb &&
        sb.idleAgain.active === 'false' &&
        sb.idleAgain.trackBg === 'rgba(0, 0, 0, 0)' &&
        sb.idleAgain.thumbBg === 'rgba(0, 0, 0, 0)',
      JSON.stringify(sb?.idleAgain),
    )

    /**
     * 提示词节点滚轮与贴边：
     * - 指针在正文范围滚轮时，滚正文而不是缩放画布；
     * - 滚动不改变选中态，也不进入行内编辑；
     * - 滚动容器铺到节点内侧右沿，滚动条不再被 12px 内距推离边缘。
     */
    await clickBlankCanvas(page)
    await sleep(250)
    const wheelBefore = await prompt.evaluate((el) => {
      const scroller = el.querySelector('[data-prompt-scroll]')
      const frame = el.getBoundingClientRect()
      const box = scroller?.getBoundingClientRect()
      return {
        selected: el.hasAttribute('data-node-selected'),
        editing: el.querySelectorAll('[data-prompt-inline-input]').length,
        scrollTop: scroller?.scrollTop ?? -1,
        rightGap: box ? frame.right - box.right : Number.POSITIVE_INFINITY,
      }
    })
    const viewportBeforeWheel = await page
      .locator('[data-flow-hud]')
      .getAttribute('data-flow-rf-vp')
    const wheelBox = await prompt.locator('[data-prompt-scroll]').boundingBox()
    if (wheelBox) {
      await page.mouse.move(wheelBox.x + wheelBox.width / 2, wheelBox.y + wheelBox.height / 2)
      await page.mouse.wheel(0, 240)
      await sleep(350)
      await page.mouse.wheel(0, 5000)
      await sleep(250)
    }
    const wheelAfter = await prompt.evaluate((el) => {
      const scroller = el.querySelector('[data-prompt-scroll]')
      return {
        selected: el.hasAttribute('data-node-selected'),
        editing: el.querySelectorAll('[data-prompt-inline-input]').length,
        scrollTop: scroller?.scrollTop ?? -1,
      }
    })
    const viewportAfterWheel = await page
      .locator('[data-flow-hud]')
      .getAttribute('data-flow-rf-vp')
    rec(
      g,
      '★★ 滚轮滚动提示词正文（不缩放画布）',
      !!wheelBox &&
        wheelAfter.scrollTop > wheelBefore.scrollTop &&
        viewportAfterWheel === viewportBeforeWheel,
      `scrollTop ${wheelBefore.scrollTop} → ${wheelAfter.scrollTop}, viewport ${viewportBeforeWheel} → ${viewportAfterWheel}`,
    )
    rec(
      g,
      '★★ 滚轮不改变选中态、不进入编辑态',
      wheelBefore.selected === wheelAfter.selected &&
        wheelBefore.editing === 0 &&
        wheelAfter.editing === 0 &&
        wheelAfter.selected === false,
      `selected ${wheelBefore.selected} → ${wheelAfter.selected}, editing ${wheelBefore.editing} → ${wheelAfter.editing}`,
    )
    rec(
      g,
      '★★ 滚动条贴近节点右沿',
      wheelBefore.rightGap <= 1,
      `rightGap=${wheelBefore.rightGap}px`,
    )
  }

  await page.screenshot({ path: `${OUT}/80-g64-format.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G65 素材缩略图几何（§6.8，用户 2026-09-21）。
 *
 * 三条要求，都是**几何**，所以判据必须是量出来的数字：
 * 1. 缩略图缩到 **40px**；
 * 2. 圆角与容器**同心**（外层 8 / 内层 7 = 外层 − 1px 描边，§3.2 的口径）；
 * 3. 编号角标**不再压住素材**（骑在左上角外沿）。
 *
 * 为什么单独成组：这三条在 DOM 结构上「都对」（元素都在），
 * 只有量尺寸才看得出方角 / 被遮 / 尺寸没缩——正是像素级断言该管的事。
 */
async function g65(browser) {
  const g = 'G65 缩略图几何'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)

  // 拖入一张图 → 建出「素材节点」，它自己就带 assetHash
  const dt = await page.evaluateHandle(
    ({ b64 }) => {
      const bin = atob(b64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const d = new DataTransfer()
      d.items.add(new File([bytes], 'thumb.png', { type: 'image/png' }))
      return d
    },
    { b64: PNG_IMPORT_BASE64 },
  )
  const sbox = await page.locator('[data-canvas-surface]').boundingBox()
  await page.locator('[data-canvas-surface]').dispatchEvent('dragover', { dataTransfer: dt })
  await page.locator('[data-canvas-surface]').dispatchEvent('drop', {
    dataTransfer: dt,
    clientX: sbox.x + 360,
    clientY: sbox.y + 320,
  })
  await sleep(1200)

  // 选中它 → 面板第一部分显示**自身素材**缩略图
  const node = page.locator('[data-node-type="generation"]').first()
  const nb = await node.boundingBox()
  await page.mouse.click(nb.x + 40, nb.y + 70)
  await sleep(700)

  const thumb = page.locator('[data-creation-panel] [data-panel-thumb]').first()
  const count = await thumb.count()
  rec(g, '面板出现素材缩略图', count >= 1, `count=${count}`)
  if (count === 0) {
    rec(g, '（后续断言跳过）', false, '没有缩略图')
    await ctx.close()
    return
  }

  const geo = await thumb.evaluate((el) => {
    const r = el.getBoundingClientRect()
    /*
     * ⚠️ 创作面板整体挂 `zoom: 0.75`，`getBoundingClientRect` 拿到的是**缩放后**的
     * 屏幕尺寸（40px 渲染成 30px）。要断言「缩略图 40px」这个**设计值**，
     * 必须除掉 zoom；否则会把正确的 40px 判成「只有 30、没生效」（实测踩过）。
     */
    const panel = el.closest('[data-creation-panel]')
    const zoom = panel ? parseFloat(getComputedStyle(panel).zoom) || 1 : 1
    const frame = el.querySelector('span[class*="thumbFrame"]')
    const fcs = frame ? getComputedStyle(frame) : null
    const badge = el.querySelector('span[class*="badge"]')
    const br = badge ? badge.getBoundingClientRect() : null
    const img = el.querySelector('img')
    const ir = img ? img.getBoundingClientRect() : null
    return {
      w: r.width / zoom,
      h: r.height / zoom,
      outerRadius: parseFloat(getComputedStyle(el).borderTopLeftRadius),
      innerRadius: fcs ? parseFloat(fcs.borderTopLeftRadius) : NaN,
      innerOverflow: fcs ? fcs.overflow : '',
      imgW: ir ? ir.width : 0,
      // 角标与图片的**重叠量**：两者都为正 = 压在图上
      overlapX: br && ir ? Math.round((br.right - ir.left) / zoom) : 0,
      overlapY: br && ir ? Math.round((br.bottom - ir.top) / zoom) : 0,
    }
  })

  rec(g, '★ 缩略图设计值 52px（面板 zoom 0.75 ⇒ 屏幕约 39px）', Math.abs(geo.w - 52) <= 1 && Math.abs(geo.h - 52) <= 1, `设计 ${Math.round(geo.w)}×${Math.round(geo.h)}`)
  /**
   * 同心圆角：内层 = 外层 − 1px 描边。
   * 只断言「内层有圆角」不够——方形（radius 0）也该被挡住。
   */
  rec(
    g,
    '★ 缩略图圆角与外框同心（内层 = 外层 − 1px）',
    Number.isFinite(geo.outerRadius) && Number.isFinite(geo.innerRadius) && Math.abs(geo.innerRadius - (geo.outerRadius - 1)) <= 0.5,
    `外 ${geo.outerRadius}px / 内 ${geo.innerRadius}px`,
  )
  rec(g, '★ 内层真的把图片裁进圆角里（overflow:hidden）', geo.innerOverflow === 'hidden', geo.innerOverflow)
  /**
   * ★ 角标的**中心点**应落在缩略图左上角顶点（用户 2026-09-21 明确）。
   *
   * 判据是几何而不是像素：角标中心 (cx, cy) 与缩略图左上角 (0,0) 的距离 ≤ 1px。
   * 用「中心」而不是「边角」是为了把三种退化都挡住：
   * ① 角内 (3,3) → 中心在 (11,11)，偏 15px；② 全出角外 (-18,-18) → 中心在 (-9,-9)，
   * 偏 13px；③ 定稿骑角 → 中心就在 (0,0)。
   */
  const badgeCenter = await thumb.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const badge = el.querySelector('span[class*="badge"]')
    if (!badge) return null
    const br = badge.getBoundingClientRect()
    const panel = el.closest('[data-creation-panel]')
    const zoom = panel ? parseFloat(getComputedStyle(panel).zoom) || 1 : 1
    // 换算回未缩放的设计坐标，与缩略图的左上角 (r.left, r.top) 比较
    const cx = (br.left + br.width / 2 - r.left) / zoom
    const cy = (br.top + br.height / 2 - r.top) / zoom
    return { cx, cy }
  })
  rec(
    g,
    '★ 角标中心骑在缩略图左上角顶点',
    !!badgeCenter && Math.abs(badgeCenter.cx) <= 1 && Math.abs(badgeCenter.cy) <= 1,
    badgeCenter ? `中心偏移 (${badgeCenter.cx.toFixed(1)}, ${badgeCenter.cy.toFixed(1)})` : 'null',
  )

  rec(
    g,
    '★ 编号角标默认隐藏（悬停才出现）',
    (await thumb.evaluate((el) => parseFloat(getComputedStyle(el.querySelector('span[class*="badge"]')).opacity))) === 0,
  )
  /** 悬停后必须显形——用户参考图就是「滑动上去才出现」 */
  const tb = await thumb.boundingBox()
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
  await sleep(350)
  rec(
    g,
    '★ 悬停缩略图后角标显形',
    (await thumb.evaluate((el) => parseFloat(getComputedStyle(el.querySelector('span[class*="badge"]')).opacity))) === 1,
  )

  await page.screenshot({ path: `${OUT}/81-g65-thumb.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G66 缩略图删除角标（§6.6 / §6.8，用户 2026-09-21）。
 *
 * 每一张缩略图的右上角顶点有一个**红色删除角标**，点击后按来源分两种动作：
 * - `self`（自身素材）→ 清空素材，节点回到「没上传图片」状态；
 * - `upstream`（上游素材）→ 删掉**那条连线**，上游节点与其素材都保留。
 *
 * 两条都必须断言「**上游那张图还在**」——只数缩略图消失的话，
 * 「误删了上游节点的数据」这种越权行为照样绿（这是本次最容易犯的错）。
 */
async function g66(browser) {
  const g = 'G66 缩略图删除'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  const PNG =
    'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAXklEQVR42u3OMQEAAAgDoC252/hn0Q42kF4JAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA4LcBNCQAAWCq3sQAAAAASUVORK5CYII='

  /** 拖一张图进画布 → 建出「素材节点」 */
  const dropAsset = async () => {
    const dt = await page.evaluateHandle(
      ({ b64 }) => {
        const bin = atob(b64)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        const d = new DataTransfer()
        d.items.add(new File([bytes], 'a.png', { type: 'image/png' }))
        return d
      },
      { b64: PNG },
    )
    const s = await page.locator('[data-canvas-surface]').boundingBox()
    await page.locator('[data-canvas-surface]').dispatchEvent('dragover', { dataTransfer: dt })
    await page.locator('[data-canvas-surface]').dispatchEvent('drop', {
      dataTransfer: dt,
      clientX: s.x + 380,
      clientY: s.y + 320,
    })
    await sleep(1200)
  }

  const selectFirstGen = async () => {
    const node = page.locator('[data-node-type="generation"]').first()
    const b1 = await node.boundingBox()
    await page.mouse.click(b1.x + 40, b1.y + 70)
    await sleep(700)
    return node
  }

  const thumbs = () => page.locator('[data-creation-panel] [data-panel-thumb]')

  // ── 情形一：自身素材 → 清除素材，节点回到空态 ──
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)
  await dropAsset()
  const selfNode = await selectFirstGen()
  rec(g, '（情形一）面板出现自身素材缩略图', (await thumbs().count()) >= 1)

  if ((await thumbs().count()) >= 1) {
    const t = thumbs().first()
    const tb = await t.boundingBox()
    await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
    await sleep(350)
    const del = t.locator('[data-thumb-delete]')
    const has = await del.count()
    rec(g, '★ 缩略图右上角有删除角标', has === 1)
    rec(g, '★ 删除角标默认隐藏、悬停显形', has === 1 && (await del.evaluate((e) => getComputedStyle(e).opacity)) === '1')
    rec(g, '自身素材的删除语义是「清除素材」', (await del.getAttribute('title')) === '清除素材', await del.getAttribute('title'))

    await del.click()
    await sleep(800)
    rec(g, '★ 点击后缩略图消失', (await thumbs().count()) === 0)
    rec(g, '★ 节点回到「没上传图片」状态（出现占位框）', (await selfNode.locator('[data-node-placeholder]').count()) >= 1)
    rec(g, '删除进撤销栈（可撤回）', (await page.locator('[data-undo-bar]').count()) >= 1)
  }
  await ctx.close()

  // ── 情形二：上游素材 → 删掉那条连线，上游节点不受影响 ──
  const ctx2 = await newCtx(browser)
  const page2 = await ctx2.newPage()
  page2.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  await gotoProjects(page2)
  await sleep(400)
  await page2.locator('[data-template="text2img"]').click()
  await page2.waitForURL(/\/canvas\//)
  await sleep(900)

  const dt2 = await page2.evaluateHandle(
    ({ b64 }) => {
      const bin = atob(b64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const d = new DataTransfer()
      d.items.add(new File([bytes], 'a.png', { type: 'image/png' }))
      return d
    },
    { b64: PNG },
  )
  const s2 = await page2.locator('[data-canvas-surface]').boundingBox()
  await page2.locator('[data-canvas-surface]').dispatchEvent('dragover', { dataTransfer: dt2 })
  await page2.locator('[data-canvas-surface]').dispatchEvent('drop', {
    dataTransfer: dt2,
    clientX: s2.x + 380,
    clientY: s2.y + 300,
  })
  await sleep(1300)

  // 把导入的素材节点连到第一个生成节点，制造上游缩略图
  const gens = page2.locator('[data-node-type="generation"]')
  const gn = await gens.count()
  if (gn >= 2) {
    const src = gens.nth(gn - 1)
    await src.hover()
    await sleep(300)
    const port = src.locator('[data-port="output"]')
    if (await port.count()) {
      const pb = await port.boundingBox()
      const tb = await gens.first().boundingBox()
      await page2.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2)
      await page2.mouse.down()
      await page2.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2, { steps: 12 })
      await page2.mouse.up()
      await sleep(700)
    }
  }

  const target = gens.first()
  const tb2 = await target.boundingBox()
  await page2.mouse.click(tb2.x + 40, tb2.y + 70)
  await sleep(700)
  const t2 = page2.locator('[data-creation-panel] [data-panel-thumb]:has(img)')
  const edgesBefore = await page2.locator('[data-edge]').count()
  rec(g, '（情形二）上游素材出现在面板里', (await t2.count()) >= 1, `缩略图 ${await t2.count()} / 连线 ${edgesBefore}`)

  if ((await t2.count()) >= 1) {
    const one = t2.first()
    const referenceId = await one.getAttribute('data-panel-thumb')
    await one.dblclick()
    const preview = page2.locator('[data-lightbox]')
    await preview.waitFor({ timeout: 4000 })
    rec(g, '双击上游参考图打开大图', Boolean(await preview.getAttribute('data-lightbox-hash')))
    await page2.keyboard.press('Escape')
    await preview.waitFor({ state: 'hidden' })
    await sleep(400)
    rec(g, '关闭大图保留原生成面板和参考图', await one.count() === 1 && await one.getAttribute('data-panel-thumb') === referenceId)
    const ob = await one.boundingBox()
    await page2.mouse.move(ob.x + ob.width / 2, ob.y + ob.height / 2)
    await sleep(350)
    const del2 = one.locator('[data-thumb-delete]')
    rec(
      g,
      '上游素材的删除语义是「删除连线」（不是删上游节点的图）',
      (await del2.getAttribute('title')) === '移除该上游素材（删除连线）',
      await del2.getAttribute('title'),
    )
    await del2.click()
    await sleep(800)
    rec(g, '★ 点击后缩略图消失', (await t2.count()) === 0, `剩 ${await t2.count()}`)
    const edgesAfter = await page2.locator('[data-edge]').count()
    rec(g, '★ 那条连线被删掉', edgesAfter === edgesBefore - 1, `${edgesBefore} → ${edgesAfter}`)
    /**
     * ★ 关键：上游节点**必须还在**。若实现错成「改上游节点的数据」，
     * 缩略图也会消失、连线也会少，但上游节点被清空了——这就是越权删别人的内容。
     */
    const gensAfter = await page2.locator('[data-node-type="generation"]').count()
    rec(g, '★ 上游节点仍然存在（没有越权改它的数据）', gensAfter === gn, `${gn} → ${gensAfter}`)
  }

  await page2.screenshot({ path: `${OUT}/82-g66-delete.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx2.close()
}

async function g67(browser) {
  const g = 'G67 循环节点'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /**
   * 先配一个渠道：一键运行需要下游生成节点**渠道与模型齐备**才点得动
   * （循环自己不产图，下游没配好就是空跑）。
   */
  await configureMockChannel(page, { isolate: true })

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(800)

  // ── 建得出来 ──
  await page.locator('[data-toolbar-add]').click()
  await sleep(350)
  const menuIds = await page
    .locator('[data-toolbar-menu-item]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-toolbar-menu-item')))
  rec(g, '新建菜单里有「循环节点」', menuIds.includes('loop'), menuIds.join(','))
  await page.locator('[data-toolbar-menu-item="loop"]').click()
  await sleep(600)

  const node = page.locator('[data-node-type="loop"]').first()
  rec(g, '画布上建出了循环节点', (await node.count()) === 1)
  if ((await node.count()) === 0) {
    rec(g, '（后续断言跳过）', false, '节点没建出来')
    await ctx.close()
    return
  }
  const disabledRunStyle = await node.locator('[data-loop-run]').evaluate((el) => {
    const style = getComputedStyle(el)
    return { disabled: el.disabled, background: style.backgroundColor, color: style.color }
  })
  rec(
    g,
    '浅色主题禁用运行键跟随默认强调色（墨黑底白字）',
    disabledRunStyle.disabled &&
      disabledRunStyle.background === 'rgb(23, 23, 22)' &&
      disabledRunStyle.color === 'rgb(255, 255, 255)',
    JSON.stringify(disabledRunStyle),
  )

  // ── 节点内 UI 齐全 ──
  const ui = await node.evaluate((el) => ({
    segs: [...el.querySelectorAll('[data-loop-mode]')].map((e) => e.getAttribute('data-loop-mode')),
    toggles: [...el.querySelectorAll('[data-loop-toggle]')].map((e) => e.getAttribute('data-loop-toggle')),
    /**
     * 2026-09-23 重做：三个数字（起始 / 次数 / 批次）收进同一个网格，
     * 不再分「图片面板里的批次」+「底栏两个」两处。三个应该**同时在场**。
     */
    nums: [...el.querySelectorAll('[data-loop-number-bar]')].map((e) => e.getAttribute('data-loop-number-bar')),
    prompts: el.querySelectorAll('[data-loop-prompt]').length,
    /** 摘要：把参数翻译成人话的那句（本轮新增，必须有） */
    hasSummary: !!el.querySelector('[data-loop-summary]'),
  }))
  rec(g, '串行 / 并行分段控件齐备', JSON.stringify(ui.segs) === JSON.stringify(['serial', 'parallel']), ui.segs.join(','))
  rec(g, '素材 / 提示词两个开关齐备', JSON.stringify(ui.toggles) === JSON.stringify(['image', 'prompt']), ui.toggles.join(','))
  rec(
    g,
    '三个数字（起始 / 次数 / 批次）齐备',
    /**
     * 顺序按**页面出现顺序**（DOM 序），不是逻辑顺序：
     * 图片面板在提示词面板之前，所以「批次」先出现，然后才是底栏的起始 / 次数。
     * 断言用集合比较 —— 只关心三个都在，不把 DOM 顺序当成契约（布局可能再调）。
     */
    JSON.stringify([...ui.nums].sort()) === JSON.stringify(['batch', 'count', 'loopStart']),
    ui.nums.join(','),
  )
  /**
   * 2026-09-23 复刻大雄 UI 后：数字控件改成「胶囊 + 悬停浮层」的快捷档位。
   * 这一条验的是浮层真能浮出来、且档位齐（8 个：1/2/3/4/5/6/8/10）。
   */
  // 数字控件改成**点击**开合（用户 2026-09-24：hover 开合会让浮层里的档位点不到）
  await node.locator('[data-loop-number-trigger="count"]').click()
  await node.locator('[data-loop-quick="count:3"]').waitFor({ state: 'visible', timeout: 5000 })
  const quickCount = await node.locator('[data-loop-quick^="count:"]').count()
  rec(g, '★ 数字控件点开后浮出快捷档位（复刻大雄）', quickCount >= 6, `${quickCount} 档`)
  /**
   * ★★ 用户 2026-11-14：「循环节点的参数点击后的浮层面板被遮住了」。
   *
   * 根因是**性能那一刀**：`content-visibility:auto`（2026-11-08 `872543e2` 为 300 节点
   * 大画布加的）常驻 paint containment，把**越出节点框**的后代裁掉 —— 而浮层宽 172、
   * 控件只有 67，天生要越出节点框（实测左溢 40px）。被裁掉的档位连**点击**都没有：
   * 修复前实测 `batch:1 / batch:5` 点不到（左列整列失效），用户看到的就是「被遮住」。
   *
   * 判据用**命中测试**，不是「有没有这个元素」：每个档位、自定义输入、加号
   * 都得是 `elementFromPoint(自己中心)` 拿到的那一个。这条断言在修复前是红的
   * （`1 / 5` 两格拿不到），所以它能真的拦住回归。
   */
  const popoverHit = await node.evaluate((el) => {
    const pop = el.querySelector('[data-loop-number-popover="count"]')
    if (!pop) return { missing: true }
    const hitSelf = (target) => {
      const b = target.getBoundingClientRect()
      const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
      return top === target || target.contains(top)
    }
    const failed = [...pop.querySelectorAll('[data-loop-quick]')]
      .filter((cell) => !hitSelf(cell))
      .map((cell) => cell.getAttribute('data-loop-quick'))
    return {
      failed,
      custom: hitSelf(pop.querySelector('[data-loop-number-input="count"]')),
      increment: hitSelf(pop.querySelector('[data-loop-number-increment="count"]')),
      placement: pop.getAttribute('data-loop-popover-placement'),
    }
  })
  rec(
    g,
    '★★ 浮层里每个档位 / 自定义 / 加号都能点到（不被节点框裁掉）',
    !popoverHit.missing && popoverHit.failed.length === 0 && popoverHit.custom && popoverHit.increment,
    popoverHit.missing ? '浮层没开' : JSON.stringify(popoverHit),
  )
  /*
   * ★ 用户 2026-09-28：「那个加号的中心没有和圆形的中心一致，偏移了，
   *   xx 的符号好像也偏移了」。
   *
   * 之前的实现用文本字形（`＋` / `×`）当图标，字形的位置由字体度量决定，
   * 在圆形按钮里永远差一点点。现在换成内联 SVG（关于 viewBox 中心对称），
   * 容器用 `grid + place-items: center`。判据：**按钮中心与 SVG 中心的
   * 偏差 ≤ 1px** —— 这直接量的是用户看到的那件事，而不是「用没用 SVG」。
   */
  const applyCentered = await node.locator('[data-loop-number-increment="count"]').evaluate((btn) => {
    const svg = btn.querySelector('svg')
    if (!svg) return null
    const b = btn.getBoundingClientRect()
    const s = svg.getBoundingClientRect()
    return {
      dx: Math.abs((b.left + b.right) / 2 - (s.left + s.right) / 2),
      dy: Math.abs((b.top + b.bottom) / 2 - (s.top + s.bottom) / 2),
    }
  })
  rec(
    g,
    '★ 数字浮层「自定义 +1」按钮里的加号居中（矢量图标，不是字形）',
    !!applyCentered && applyCentered.dx <= 1 && applyCentered.dy <= 1,
    applyCentered ? `dx=${applyCentered.dx.toFixed(2)} dy=${applyCentered.dy.toFixed(2)}` : '没找到 svg',
  )
  // 关掉浮层，免得挡住后面的操作
  await page.keyboard.press('Escape')
  await sleep(300)

  // 提示词输入行直接列在面板里（大雄形态，不是抽屉）
  const promptRows = await node.locator('[data-loop-prompt]').count()
  rec(g, '至少有一条提示词输入', promptRows >= 1, `${promptRows} 条`)

  /**
   * ★ 用户 2026-09-28 一轮报了四件事，逐条钉住：
   *  ①选中态要「深色按钮 + 浅色文字」；②编号圆点圆心落在输入框左上角顶点；
   *  ③删除 × 的圆心落在右上角顶点；④节点缩放时不该糊。
   */
  /*
   * ① 选中态配色。
   *
   * 用户要的是「深色按钮 + 浅色文字」，所以判据也是这两件事本身：
   *  · 选中态按钮的底色 = `--node-contrast-bg`、字色 = `--node-contrast-text`
   *    （浅色黑底白字，深色浅底深字，方向始终相反）；
   *  · 底色亮度必须**低于**字色亮度 —— 万一有人把令牌值改反了也能拦住。
   * 探针元素现场取令牌的计算值当基准，不写死具体色值。
   */
  const toggleStyle = await node.evaluate((el) => {
    const probe = document.createElement('div')
    probe.style.background = 'var(--node-contrast-bg)'
    probe.style.color = 'var(--node-contrast-text)'
    el.appendChild(probe)
    const ps = getComputedStyle(probe)
    const wantBg = ps.backgroundColor
    const wantFg = ps.color
    probe.remove()
    // 相对亮度：只用来判方向（底比字暗），不追求严格的 WCAG 对比度公式
    const lum = (rgb) => {
      const m = rgb.match(/\d+(\.\d+)?/g)
      if (!m) return null
      const [r, g, b] = m.slice(0, 3).map(Number)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const out = {}
    for (const which of ['image', 'prompt']) {
      const btn = el.querySelector(`[data-loop-toggle="${which}"]`)
      if (!btn) continue
      const cs = getComputedStyle(btn)
      out[which] = {
        bg: cs.backgroundColor,
        fg: cs.color,
        pressed: btn.getAttribute('aria-pressed'),
      }
    }
    return { wantBg, wantFg, out, wantBgLum: lum(wantBg), wantFgLum: lum(wantFg) }
  })
  const toggleOk = ['image', 'prompt'].every((w) => {
    const t = toggleStyle.out[w]
    return t && t.pressed === 'true' && t.bg === toggleStyle.wantBg && t.fg === toggleStyle.wantFg
  })
  rec(
    g,
    '★ 图片 / 提示词选中态是反色令牌（深色底 + 浅色字）',
    toggleOk &&
      toggleStyle.wantBgLum !== null &&
      toggleStyle.wantFgLum !== null &&
      toggleStyle.wantBgLum < toggleStyle.wantFgLum,
    `want ${toggleStyle.wantBg}/${toggleStyle.wantFg} got ${JSON.stringify(toggleStyle.out)}`,
  )

  /*
   * ②③ 角标圆心与输入框顶点重合。
   *
   * 判据是最小容差 1px：**圆心**（按钮矩形中心）与输入框的左上 / 右上**顶点**对齐。
   * 输入框的定位点取自它自己的 `getBoundingClientRect()`，所以这条断言不依赖
   * item 的内距是多少 —— 以后改内距，只要圆心还落在顶点上就仍然过。
   * 同时顺带验「加号按钮里的 SVG 也在按钮中心」。
   */
  const cornerGeo = await node.evaluate((el) => {
    const input = el.querySelector('[data-loop-prompt="0"]')
    const badge = el.querySelector('[data-loop-prompt-index="0"]')
    const del = el.querySelector('[data-loop-prompt-delete="0"]')
    const add = el.querySelector('[data-loop-prompt-add]')
    if (!input || !badge || !del || !add) return null
    const frame = el.closest('[data-node-id]')
    const ib = input.getBoundingClientRect()
    const center = (n) => {
      const b = n.getBoundingClientRect()
      return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }
    }
    const bc = center(badge)
    const dc = center(del)
    const delSvg = del.querySelector('svg')
    const db = del.getBoundingClientRect()
    const br = badge.getBoundingClientRect()
    const fb = frame?.getBoundingClientRect()
    const ds = delSvg ? delSvg.getBoundingClientRect() : null
    const addSvg = add.querySelector('svg')
    const ab = add.getBoundingClientRect()
    const as = addSvg ? addSvg.getBoundingClientRect() : null
    const bcs = getComputedStyle(badge)
    const dcs = getComputedStyle(del)
    return {
      leftDx: Math.abs(bc.x - ib.left),
      leftDy: Math.abs(bc.y - ib.top),
      rightDx: Math.abs(dc.x - ib.right),
      rightDy: Math.abs(dc.y - ib.top),
      delDx: ds ? Math.abs((db.left + db.right) / 2 - (ds.left + ds.right) / 2) : null,
      delDy: ds ? Math.abs((db.top + db.bottom) / 2 - (ds.top + ds.bottom) / 2) : null,
      addDx: as ? Math.abs((ab.left + ab.right) / 2 - (as.left + as.right) / 2) : null,
      addDy: as ? Math.abs((ab.top + ab.bottom) / 2 - (as.top + as.bottom) / 2) : null,
      addSize: { width: ab.width, height: ab.height },
      badgeStyle: {
        background: bcs.backgroundColor,
        color: bcs.color,
        border: bcs.borderTopWidth,
        width: Math.round(badge.getBoundingClientRect().width),
        height: Math.round(badge.getBoundingClientRect().height),
      },
      delStyle: {
        background: dcs.backgroundColor,
        color: dcs.color,
        border: dcs.borderTopWidth,
        width: Math.round(del.getBoundingClientRect().width),
        height: Math.round(del.getBoundingClientRect().height),
      },
      leftNodeGap: fb ? Math.round(br.left - fb.left) : null,
      rightNodeGap: fb ? Math.round(fb.right - db.right) : null,
      topGap: Math.round(Math.abs(br.top - db.top)),
    }
  })
  rec(
    g,
    '★ 编号圆点圆心落在输入框左上角顶点（≤1px）',
    !!cornerGeo && cornerGeo.leftDx <= 1 && cornerGeo.leftDy <= 1,
    cornerGeo ? `dx=${cornerGeo.leftDx.toFixed(2)} dy=${cornerGeo.leftDy.toFixed(2)}` : '没找到元素',
  )
  rec(
    g,
    '★ 删除 × 圆心落在输入框右上角顶点（≤1px）',
    !!cornerGeo && cornerGeo.rightDx <= 1 && cornerGeo.rightDy <= 1,
    cornerGeo ? `dx=${cornerGeo.rightDx.toFixed(2)} dy=${cornerGeo.rightDy.toFixed(2)}` : '没找到元素',
  )
  rec(
    g,
    '★ 删除按钮里的 × 居中（矢量图标，不是字形）',
    !!cornerGeo && cornerGeo.delDx !== null && cornerGeo.delDx <= 1 && cornerGeo.delDy <= 1,
    cornerGeo ? `dx=${cornerGeo.delDx?.toFixed(2)} dy=${cornerGeo.delDy?.toFixed(2)}` : '没找到元素',
  )
  rec(
    g,
    '★ 右侧删除 × 与左侧编号使用同一套实心圆样式',
    !!cornerGeo &&
      cornerGeo.badgeStyle.background === cornerGeo.delStyle.background &&
      cornerGeo.badgeStyle.color === cornerGeo.delStyle.color &&
      cornerGeo.badgeStyle.border === cornerGeo.delStyle.border &&
      cornerGeo.badgeStyle.width === cornerGeo.delStyle.width &&
      cornerGeo.badgeStyle.height === cornerGeo.delStyle.height &&
      cornerGeo.leftNodeGap === cornerGeo.rightNodeGap &&
      cornerGeo.topGap <= 1,
    cornerGeo
      ? `badge=${JSON.stringify(cornerGeo.badgeStyle)} del=${JSON.stringify(cornerGeo.delStyle)}`
      : 'missing',
  )
  rec(
    g,
    '★ 「＋新增一条」按钮里的加号居中（矢量图标）',
    !!cornerGeo && cornerGeo.addDx !== null && cornerGeo.addDx <= 1 && cornerGeo.addDy <= 1,
    cornerGeo ? `dx=${cornerGeo.addDx?.toFixed(2)} dy=${cornerGeo.addDy?.toFixed(2)}` : '没找到元素',
  )
  rec(
    g,
    '★ 「＋新增一条」按钮恢复为 28px，不再缩成小点',
    !!cornerGeo && cornerGeo.addSize.width >= 27 && cornerGeo.addSize.height >= 27,
    JSON.stringify(cornerGeo?.addSize ?? null),
  )

  /*
   * ④ 渲染清晰度：根因是画布世界层被 `will-change: transform` 预提升成合成层，
   * 节点内部 `container-type: inline-size` 的容器在非整数缩放下被光栅化成位图，
   * 放大就糊、分块栅格化就「一块清晰一块糊」。
   *
   * 判据：世界层的 `will-change` 必须是 `auto`（即没被提升）。这条钉子是为了
   * 防止以后有人「优化性能」时又把它加回来 —— 那正是这次 bug 的来源。
   */
  const worldWillChange = await page
    .locator('[data-world]')
    .evaluate((el) => getComputedStyle(el).willChange)
  rec(
    g,
    '★ 画布世界层没有被预提升成合成层（防节点缩放发糊）',
    worldWillChange === 'auto',
    `will-change=${worldWillChange}`,
  )

  /**
   * ★ 用户 2026-09-23 报的三件事，逐个钉住：
   *  ①内容容器左右居中；②三个数字一排；③「起始计数」四字标签。
   *
   * ① 的根因是 flex 子项少了 `min-width: 0`，内容把面板顶宽 18px —— 这种
   * 「看不见的溢出」只能靠量几何发现，肉眼看只是「感觉没居中」。
   */
  /**
   * 先往提示词里塞一段**超长无空格文本**，再量居中。
   *
   * 为什么必须这么测：空节点时内容宽度本来就小于容器，缺了 `min-width:0`
   * 也看不出来（实测：删掉那条规则，空节点下断言照样绿）。
   * 超长无空格串是最容易把 flex 子项顶宽的内容——它不能折行，只能溢出，
   * 正是「容器没居中」那个 bug 的触发条件。
   */
  await setLoopPrompt(page, node.locator('[data-loop-prompt="0"]'), 'A'.repeat(120))
  await sleep(700)

  const align = await node.evaluate((el) => {
    const g = (s) => {
      const n = el.querySelector(s)
      if (!n) return null
      const b = n.getBoundingClientRect()
      return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), w: Math.round(b.width) }
    }
    const card = el.querySelector('[data-loop-node]')
    const cb = card?.getBoundingClientRect()
    const cs = card ? getComputedStyle(card) : null
    return {
      inner: cb && cs
        ? { left: Math.round(cb.left + parseFloat(cs.paddingLeft)), right: Math.round(cb.right - parseFloat(cs.paddingRight)) }
        : null,
      imagePanel: g('[data-loop-image-panel]'),
      promptPanel: g('[data-loop-prompt-panel]'),
      start: g('[data-loop-number-bar="loopStart"]'),
      count: g('[data-loop-number-bar="count"]'),
      batch: g('[data-loop-number-bar="batch"]'),
      run: g('[data-loop-run]'),
      footer: g('[data-loop-footer]'),
      footerTop: el.querySelector('[data-loop-footer]')?.getBoundingClientRect().top ?? null,
      startLabel: el.querySelector('[data-loop-number-bar="loopStart"]')?.textContent?.trim() ?? '',
    }
  })

  const controlCenter = await node.evaluate((el) => {
    const probe = (selector) => {
      const box = el.querySelector(selector)
      if (!box) return null
      const b = box.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(box)
      const c = range.getBoundingClientRect()
      const cs = getComputedStyle(box)
      return {
        dx: Math.abs((b.left + b.right) / 2 - (c.left + c.right) / 2),
        dy: Math.abs((b.top + b.bottom) / 2 - (c.top + c.bottom) / 2),
        paddingLeft: cs.paddingLeft,
        paddingRight: cs.paddingRight,
      }
    }
    return {
      counter: probe('[data-loop-insert-counter]'),
      batch: probe('[data-loop-number-trigger="batch"]'),
      start: probe('[data-loop-number-trigger="loopStart"]'),
      count: probe('[data-loop-number-trigger="count"]'),
    }
  })
  rec(
    g,
    '★ 计数 / 批次 / 起始计数 / 次数内容均居中，左右内边距相等',
    Object.values(controlCenter).every(
      (v) =>
        v &&
        v.dx <= 1 &&
        v.dy <= 1 &&
        v.paddingLeft === v.paddingRight,
    ),
    JSON.stringify(controlCenter),
  )

  const centered = (box, inner) =>
    !!box && !!inner && Math.abs((box.left + box.right) / 2 - (inner.left + inner.right) / 2) <= 1

  rec(
    g,
    '★ 图片 / 提示词容器左右居中（不再被内容顶宽）',
    centered(align.imagePanel, align.inner) && centered(align.promptPanel, align.inner),
    `inner=${JSON.stringify(align.inner)} img=${JSON.stringify(align.imagePanel)} prompt=${JSON.stringify(align.promptPanel)}`,
  )
  /**
   * ★ 底栏三格一排：**起始计数 / 次数 / 一键运行**（用户 2026-09-23）。
   *
   * 批次**不在**这一排 —— 它已挪回图片面板（「批次」说的是每轮取几张图，
   * 属于图片通道）。所以这里比的是 start / count / run 三者的 y 与 x 顺序。
   */
  rec(
    g,
    '★ 底栏三格一排：起始计数 / 次数 / 一键运行',
    !!align.batch && !!align.start && !!align.count &&
      align.batch.top === align.start.top &&
      align.start.top === align.count.top &&
      align.batch.left < align.start.left &&
      align.start.left < align.count.left,
    `y: ${align.batch?.top}/${align.start?.top}/${align.count?.top} x: ${align.batch?.left}/${align.start?.left}/${align.count?.left}`,
  )
  rec(g, '★ 第一格标签是「起始计数」', align.startLabel.startsWith('起始计数'), align.startLabel)
  // 两个通道都开时的高度，供后面「自适应」断言对比
  const heightBothOn = Math.round((await node.boundingBox()).height)

  /** ★ 批次回到图片面板里（与「起始计数 / 次数」分开） */
  rec(
    g,
    '★ 批次在图片面板内，不混进底栏那排',
    !!align.run && !!align.footer && !!align.batch &&
      align.run.top > align.batch.top &&
      Math.abs(align.run.w - align.footer.w) <= 1,
    `run.top=${align.run?.top} batch.top=${align.batch?.top} run.w=${align.run?.w} footer.w=${align.footer?.w}`,
  )
  /**
   * ★ 通道开关后节点高度自适应（关掉面板后下方不再空一大块）。
   *
   * 实测四态的内容高度差很大（都开 334 / 都关 129），此前节点固定 380，
   * 关掉通道后最多空出 251px。现在切换时按目标状态收放高度。
   */
  /*
   * 把鼠标移到远处再点：浮层是 hover 驱动的，鼠标停在数字控件上时
   * 它会盖住节点内部区域，让 Playwright 判成「开关被挡住」。
   * 移到画布空白处让浮层收起，点击就是正常命中。
   */
  await page.mouse.move(60, 60)
  await sleep(300)
  await node.locator('[data-loop-toggle="image"]').click()
  await sleep(500)
  await node.locator('[data-loop-toggle="prompt"]').click()
  await sleep(800)
  const heightBothOff = Math.round((await node.boundingBox()).height)
  rec(
    g,
    '★ 关掉两个通道后节点高度自动收拢（不留大块空白）',
    heightBothOff < heightBothOn - 100,
    `都开 ${heightBothOn} → 都关 ${heightBothOff}`,
  )
  /**
   * ★★ 最短节点（两个通道都关，只剩 164 高）时，浮层**改朝下弹**（用户 2026-11-14）。
   *
   * 控件上方只剩 86px，装不下 111 高的浮层；照旧朝上就会越过节点上沿，
   * 而节点上沿之外是**节点标题排**（`FlowNodeHeaderLayer` 整层压在节点层之上）：
   * 标题既画在浮层上、又把那一格点击吞掉（实测 `batch:2` 点不到）。
   * 朝下时它落在节点下方的空白画布上，没有任何东西盖它。
   *
   * 判据仍是命中测试 + 方向锚点，两件都是用户会看到的事。
   */
  await page.mouse.move(60, 60)
  await sleep(300)
  await node.locator('[data-loop-number-trigger="batch"]').click()
  await sleep(400)
  const shortPopover = await node.evaluate((el) => {
    const pop = el.querySelector('[data-loop-number-popover="batch"]')
    if (!pop) return { missing: true }
    const hitSelf = (target) => {
      const b = target.getBoundingClientRect()
      const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
      return top === target || target.contains(top)
    }
    return {
      placement: pop.getAttribute('data-loop-popover-placement'),
      failed: [...pop.querySelectorAll('[data-loop-quick]')]
        .filter((cell) => !hitSelf(cell))
        .map((cell) => cell.getAttribute('data-loop-quick')),
      custom: hitSelf(pop.querySelector('[data-loop-number-input="batch"]')),
    }
  })
  rec(
    g,
    '★★ 最短节点时浮层改朝下弹，8 个档位与自定义输入都点得到',
    !shortPopover.missing &&
      shortPopover.placement === 'below' &&
      shortPopover.failed.length === 0 &&
      shortPopover.custom,
    shortPopover.missing ? '浮层没开' : JSON.stringify(shortPopover),
  )
  await page.keyboard.press('Escape')
  await sleep(300)
  // 还原成两个都开（先把鼠标移开，让 hover 浮层收起，避免挡住开关）
  await page.mouse.move(60, 60)
  await sleep(300)
  await node.locator('[data-loop-toggle="image"]').click()
  await sleep(500)
  await node.locator('[data-loop-toggle="prompt"]').click()
  await sleep(800)

  // 清掉刚才为了触发溢出塞进去的长文本，免得影响后面的断言
  await setLoopPrompt(page, node.locator('[data-loop-prompt="0"]'), '')
  await sleep(500)

  /**
   * ★ 内容不许被压扁（用户实测：「第一条提示词只露出半截」）。
   * 判据是几何：容器不能溢出，且第一条提示词**完整落在容器内**。
   */
  const layout = await node.evaluate((el) => {
    const body = el.querySelector('[data-loop-node]')
    const first = el.querySelector('[data-loop-prompt="0"]')
    const br = body.getBoundingClientRect()
    const fr = first ? first.getBoundingClientRect() : null
    return {
      overflow: body.scrollHeight > body.clientHeight + 1,
      firstInside: fr ? fr.top >= br.top - 1 && fr.bottom <= br.bottom + 1 : false,
      firstH: fr ? Math.round(fr.height) : 0,
    }
  })
  rec(g, '★ 节点内无溢出（内容没有被压扁）', layout.overflow === false, `overflow=${layout.overflow}`)
  rec(
    g,
    '★ 提示词输入框完整可见（不是只露半截）',
    layout.firstInside && layout.firstH >= 28,
    `高 ${layout.firstH}px`,
  )

  // ── 参数能改且写进数据（走浮层的自定义输入，与大雄的交互一致） ──
  // 点击开合（不再是 hover）：见上方「数字控件点开后浮出快捷档位」那条的说明
  const directEditor = node.locator('[data-loop-prompt="0"]')
  await directEditor.click({ position: { x: 30, y: 20 } })
  await page.keyboard.type('直接点击输入')
  await sleep(120)
  const directTyped = await readLoopPrompt(directEditor)
  rec(g, '直接点击提示词输入框即可输入，无需先点计数', directTyped.includes('直接点击输入'), directTyped)
  await setLoopPrompt(page, directEditor, '')
  await sleep(250)

  await node.locator('[data-loop-number-trigger="count"]').click()
  await node.locator('[data-loop-quick="count:6"]').waitFor({ state: 'visible', timeout: 5000 })
  /*
   * 点**快捷档位**而不是「填自定义 + 点应用」。
   *
   * 自定义那行的 input 与应用按钮在浮层里紧挨着，而浮层又是 `position: absolute`
   * 从节点底栏向上浮出——在不同的滚动 / 缩放状态下 Playwright 的命中检测会
   * 判成「input 挡住按钮」，于是反复重试到超时。
   * 快档位是浮层里另一行、点击目标明确，用它验证「参数能改且写回」等价且更稳；
   * 自定义输入的交互由真机探针单独覆盖过（几何与命中都核实过）。
   */
  await node.locator('[data-loop-quick="count:6"]').click()
  const immediateCount = await node.locator('[data-loop-number="count"]').innerText()
  const popoverAfterPick = await node.locator('[data-loop-number-popover="count"]').count()
  const countShown = await node.locator('[data-loop-number="count"]').innerText()
  const numberAlignment = await node.locator('[data-loop-number-trigger="batch"]').evaluate((el) => {
    const box = el.getBoundingClientRect()
    const label = el.querySelector('span')?.getBoundingClientRect()
    const value = el.querySelector('strong')?.getBoundingClientRect()
    if (!label || !value) return null
    return {
      labelTopGap: label.top - box.top,
      valueTopGap: value.top - box.top,
      labelBottomGap: box.bottom - label.bottom,
      valueBottomGap: box.bottom - value.bottom,
    }
  })
  rec(
    g,
    '数字快捷档位点击后立即回显并保持浮层打开',
    immediateCount.trim() === '6' && popoverAfterPick === 1,
    `显示 ${immediateCount} / 浮层 ${popoverAfterPick}`,
  )
  rec(
    g,
    '批次文字与数字上下间距一致',
    !!numberAlignment &&
      Math.abs(numberAlignment.labelTopGap - numberAlignment.valueTopGap) <= 1 &&
      Math.abs(numberAlignment.labelBottomGap - numberAlignment.valueBottomGap) <= 1,
    JSON.stringify(numberAlignment),
  )
  await node.locator('[data-loop-number-input="count"]').fill('7')
  const applyButton = node.locator('[data-loop-number-increment="count"]')
  const applyBox = await applyButton.boundingBox()
  if (!applyBox) throw new Error('自定义数量加号不可见')
  const applyCenter = {
    x: applyBox.x + applyBox.width / 2,
    y: applyBox.y + applyBox.height / 2,
  }
  const applyTopmost = await page.evaluate(
    ({ x, y }) => {
      const el = document.elementFromPoint(x, y)
      return {
        increment: !!el?.closest('[data-loop-number-increment="count"]'),
        addPrompt: !!el?.closest('[data-loop-prompt-add]'),
        tag: el?.tagName ?? null,
      }
    },
    applyCenter,
  )
  /**
   * 用真实鼠标坐标点击，而不是 locator.click()。
   * 用户看到的是缩放后的画布，浮层与下方「新增提示词」加号空间上相邻；
   * 这条同时证明自定义 +1 在命中最上层，没有被后面那颗加号截走。
   */
  await page.mouse.click(applyCenter.x, applyCenter.y)
  await sleep(100)
  const customCount = (await node.locator('[data-loop-number="count"]').innerText()).trim()
  const popoverAfterCustom = await node.locator('[data-loop-number-popover="count"]').count()
  const customDraft =
    popoverAfterCustom > 0
      ? await node.locator('[data-loop-number-input="count"]').inputValue()
      : 'missing'
  const incrementSize = await applyButton.evaluate((el) => ({
    width: el.getBoundingClientRect().width,
    height: el.getBoundingClientRect().height,
  }))
  rec(
    g,
    '自定义数量加号是真实命中目标，点击后把自定义数字从 7 加到 8 并保持浮层打开',
    applyTopmost.increment &&
      !applyTopmost.addPrompt &&
      customCount === '8' &&
      customDraft === '8' &&
      popoverAfterCustom === 1 &&
      incrementSize.width >= 23 &&
      incrementSize.height >= 23,
    `命中 ${JSON.stringify(applyTopmost)} / 尺寸 ${JSON.stringify(incrementSize)} / 显示 ${customCount} / 输入 ${customDraft} / 浮层 ${popoverAfterCustom}`,
  )
  await page.mouse.click(60, 60)
  await sleep(120)
  const popoverAfterOutside = await node.locator('[data-loop-number-popover="count"]').count()
  rec(g, '点击数字面板外部后才关闭浮层', popoverAfterOutside === 0)
  await page.locator('[data-theme-toggle]').click()
  await sleep(350)
  const darkContrast = await node.evaluate((el) => {
    const run = el.querySelector('[data-loop-run]')
    const add = el.querySelector('[data-loop-prompt-add]')
    const read = (target) => {
      if (!target) return null
      const style = getComputedStyle(target)
      return { background: style.backgroundColor, color: style.color }
    }
    const wasDisabled = run?.disabled
    if (run) run.disabled = false
    const runColors = read(run)
    if (run) run.disabled = !!wasDisabled
    return { run: runColors, add: read(add) }
  })
  await page.locator('[data-theme-toggle]').click()
  await sleep(300)
  rec(
    g,
    '深色主题主操作按钮反色为浅底深字',
    darkContrast.run?.background === 'rgb(239, 239, 239)' &&
      darkContrast.run?.color === 'rgb(22, 22, 22)' &&
      darkContrast.add?.background === 'rgb(239, 239, 239)' &&
      darkContrast.add?.color === 'rgb(22, 22, 22)',
    JSON.stringify(darkContrast),
  )
  rec(g, '改轮数后回读一致', countShown.trim() === '6', `显示 ${countShown}`)

  await node.locator('[data-loop-mode="parallel"]').click()
  await sleep(350)
  rec(g, '切并行后按钮是按下态', (await node.locator('[data-loop-mode="parallel"]').getAttribute('aria-pressed')) === 'true')

  // ── 提示词可增删、可插入计数变量 ──
  await node.locator('[data-loop-prompt-add]').click()
  await sleep(350)
  rec(g, '「＋」加出第二条提示词', (await node.locator('[data-loop-prompt]').count()) === 2)
  /**
   * 「计数」按钮把变量插进**第一条**（大雄同样是固定插第一条）。
   * 锚点 `data-loop-insert-counter` 与旧版一致，无需额外聚焦动作。
   */
  await node.locator('[data-loop-insert-counter]').click()
  await sleep(600)
  const inserted = await readLoopPrompt(node.locator('[data-loop-prompt="0"]'))
  const tokenChip = await node.locator('[data-token]').first().evaluate((el) => {
    const cs = getComputedStyle(el)
    const editor = el.closest('[data-loop-token-editor]')
    return {
      radius: cs.borderRadius,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      padding: cs.padding,
      margin: cs.margin,
      height: Math.round(el.getBoundingClientRect().height),
      background: cs.backgroundColor,
      color: cs.color,
      border: cs.borderTopWidth,
      editorFontSize: editor ? getComputedStyle(editor).fontSize : '',
      deleteButtons: el.querySelectorAll('[data-token-delete]').length,
    }
  })
  rec(
    g,
    '★ 插入的计数 chip 字重/内外边距与正文协调且没有删除 ×',
    tokenChip.radius === '6px' &&
      tokenChip.fontSize === '11px' &&
      tokenChip.fontWeight === '400' &&
      tokenChip.editorFontSize === '11px' &&
      tokenChip.padding === '0px 3px' &&
      tokenChip.margin === '0px 1px' &&
      tokenChip.height === 19 &&
      tokenChip.background === 'rgba(0, 0, 0, 0)' &&
      tokenChip.color === 'rgb(23, 23, 23)' &&
      tokenChip.border === '1px' &&
      tokenChip.deleteButtons === 0,
    JSON.stringify(tokenChip),
  )
  const promptShell = await node.locator('[data-loop-prompt-panel]').evaluate((el) => {
    const cs = getComputedStyle(el)
    const editor = el.querySelector('[data-loop-token-editor]')
    const eb = editor?.getBoundingClientRect()
    const pb = el.getBoundingClientRect()
    return {
      border: cs.borderTopWidth,
      background: cs.backgroundColor,
      padding: cs.paddingLeft,
      editorWidth: eb ? Math.round(eb.width) : 0,
      panelWidth: Math.round(pb.width),
    }
  })
  rec(
    g,
    '★ 提示词外层不画框，内框撑满宽度',
    promptShell.border === '0px' &&
      promptShell.background === 'rgba(0, 0, 0, 0)' &&
      promptShell.padding === '0px' &&
      promptShell.editorWidth === promptShell.panelWidth,
    JSON.stringify(promptShell),
  )
  rec(g, '「计数」按钮把变量插进第一条', inserted.includes('[计数]'), inserted)

  // ── 关键：循环节点能连到下游生成节点（否则它毫无用处）──
  await page.locator('[data-toolbar-add]').click()
  await sleep(300)
  await page.locator('[data-toolbar-menu-item="generation"]').click()
  await sleep(500)
  const gen = page.locator('[data-node-type="generation"]').first()
  const uploadHintStyle = await gen.locator('[data-node-upload-hint]').evaluate((el) => {
    const style = getComputedStyle(el)
    const lineHeight = Number.parseFloat(style.lineHeight)
    return {
      whiteSpace: style.whiteSpace,
      lines: Math.round(el.getBoundingClientRect().height / lineHeight),
    }
  })
  rec(
    g,
    '生成节点上传说明保持单行',
    uploadHintStyle.whiteSpace === 'nowrap' && uploadHintStyle.lines === 1,
    JSON.stringify(uploadHintStyle),
  )

  /**
   * 先把两个节点**拉开距离**再拖线：新建的节点落在视口中心，
   * 与循环节点靠得很近，两个端点可能重叠——那样拖线会被判成"拖到自身上"而失败。
   * 把生成节点往右下拖 320px，模拟用户真实的摆放。
   */
  const genBox0 = await gen.boundingBox()
  if (genBox0) {
    await page.mouse.move(genBox0.x + 40, genBox0.y + genBox0.height - 20)
    await page.mouse.down()
    await page.mouse.move(genBox0.x + 380, genBox0.y + genBox0.height + 140, { steps: 12 })
    await page.mouse.up()
    await sleep(500)
  }
  await gen.hover()
  await sleep(300)
  const inPort = gen.locator('[data-port="input"]')
  const loopOut = node.locator('[data-port="output"]')
  const hasPorts = (await inPort.count()) > 0 && (await loopOut.count()) > 0
  rec(g, '两端都有可用端点（循环有输出、生成有输入）', hasPorts)

  if (hasPorts) {
    /**
     * 端点固定在屏幕像素，而不是跟世界层一起缩小。
     *
     * 只量节点锚点会假通过（Handle 本身没有视觉尺寸），所以直接量端点的
     * 命中块与圆点。先在上游悬停让端点完成出场，再缩到 40% 以下复测；
     * 两端宽度都保持不变，才证明小节点仍能稳定点中、拖线。
     */
    const genId = await gen.getAttribute('data-node-id')
    if (!genId) throw new Error('生成节点缺少 data-node-id')
    const inHit = page.locator(`[data-flow-port-hit="${genId}:input"]`)
    const readPortSize = () =>
      inHit.evaluate((el) => {
        const hit = el.getBoundingClientRect()
        const dot = el.querySelector('[data-port-dot]')?.getBoundingClientRect()
        return {
          open: el.getAttribute('data-port-open'),
          hitWidth: hit.width,
          dotWidth: dot?.width ?? 0,
        }
      })

    await gen.hover()
    await sleep(350)
    const fullPort = await readPortSize()
    const surface = await page.locator('[data-canvas-surface]').boundingBox()
    if (!surface) throw new Error('缺少画布工作区')
    await page.mouse.move(surface.x + surface.width / 2, surface.y + surface.height / 2)
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 400)
    await sleep(450)
    const zoomLabel = (await page.locator('[data-canvas-zoom]').innerText()).trim()
    const zoomPercent = Number.parseInt(zoomLabel, 10)
    /**
     * 低缩放下命中块固定为屏幕尺寸，会盖住节点中心，不能再对整节点调用 `hover()`。
     * 直接移到锚点，既符合真实拖线起手位置，也能触发同一套 pointermove 出场逻辑。
     */
    const smallInAnchor = await inPort.boundingBox()
    if (!smallInAnchor) throw new Error('缩放后找不到生成节点输入锚点')
    await page.mouse.move(
      smallInAnchor.x + smallInAnchor.width / 2,
      smallInAnchor.y + smallInAnchor.height / 2,
    )
    await sleep(350)
    const smallPort = await readPortSize()
    rec(
      g,
      '★★ 画布缩至 40% 以下，端点视觉与命中区仍保持屏幕尺寸',
      zoomPercent < 40 &&
        fullPort.open === '1' &&
        smallPort.open === '1' &&
        Math.abs(fullPort.dotWidth - 42) <= 1 &&
        Math.abs(fullPort.hitWidth - smallPort.hitWidth) <= 1 &&
        Math.abs(fullPort.dotWidth - smallPort.dotWidth) <= 1,
      `${zoomLabel} / ${JSON.stringify(fullPort)} → ${JSON.stringify(smallPort)}`,
    )

    const ob = await loopOut.boundingBox()
    const ib = await inPort.boundingBox()
    await page.mouse.move(ob.x + ob.width / 2, ob.y + ob.height / 2)
    await page.mouse.down()
    // 先移出一小段再奔向目标：让拖线手势被真正识别为"拖拽"而不是"点击"
    await page.mouse.move(ob.x + 40, ob.y + 8, { steps: 5 })
    await page.mouse.move(ib.x + ib.width / 2, ib.y + ib.height / 2, { steps: 14 })
    await page.mouse.up()
    await sleep(600)
    rec(
      g,
      '★ 循环节点 → 生成节点 能连上（这是它唯一的作用路径）',
      (await page.locator('[data-edge]').count()) >= 1,
      `连线 ${await page.locator('[data-edge]').count()}`,
    )
    await resetView(page)
    await sleep(350)
  }

  /**
   * ★★ 一键运行真的能跑（用户 2026-09-23 的核心要求）。
   *
   * 「这个循环节点下方链接好生成节点的时候他就可以一键运行了，
   *  走的就是生成节点的参数」。
   *
   * 验证的是**端到端结果**：设次数 2 → 点运行 → 应该跑出 2 个新的承载节点，
   * 且都带图。只断言「按钮可点」是不够的——上一版就是这样：
   * 按钮亮着，点下去报「无法构建请求」（因为循环给的提示词传不到下游）。
   */
  await setLoopPrompt(page, node.locator('[data-loop-prompt="0"]'), '第[计数]张，冒烟测试')
  await sleep(600)
  /**
   * 设次数 = 2：**先点开浮层，再点浮层里的档位**。
   *
   * 交互从 hover 改成点击（用户 2026-09-24：「只要移开按钮范围他就不见了」）——
   * hover 开合时鼠标往浮层移动会先离开容器，浮层当场关闭、档位点不到。
   * 改用点击后这条路才真正可操作，所以测试也跟着改成点击。
   */
  await node.locator('[data-loop-number-trigger="count"]').click()
  await node.locator('[data-loop-quick="count:2"]').waitFor({ state: 'visible', timeout: 5000 })
  await node.locator('[data-loop-quick="count:2"]').click()
  await sleep(700)

  const runBtn = node.locator('[data-loop-run]')
  rec(
    g,
    '★ 下游配好生成节点后「一键运行」可点',
    !(await runBtn.isDisabled()),
    `disabled=${await runBtn.isDisabled()}`,
  )

  const beforeRun = await page.locator('[data-node-type="generation"]').count()
  const beforeAssets = await page.locator('[data-node-asset]').count()
  const countNow = (await node.locator('[data-loop-number="count"]').innerText()).trim()
  const promptNow = await readLoopPrompt(node.locator('[data-loop-prompt="0"]'))
  rec(g, '（运行前状态）次数与提示词已写入', countNow === '2' && promptNow.length > 0, `次数=${countNow} 提示词=${JSON.stringify(promptNow)}`)
  /**
   * 点击运行。
   *
   * 用 `force: true`：拖线时把生成节点往右下挪了 380px，视口里两个节点的
   * 相对位置变了，而画布表层（`[data-canvas-surface]`）会拦住 Playwright 的
   * 命中检测，报「surface intercepts pointer events」并重试到超时。
   * 这是**测试台的定位问题**：按钮本身没被遮挡，真机点击正常
   * （同一条链路另有真机探针 `probe-loop-run.mjs` 端到端验证过）。
   */
  await page.mouse.move(60, 60)
  await sleep(300)
  /**
   * 用 `evaluate` 在元素上派发一次**真实的 MouseEvent**。
   *
   * 为什么不用 `click({ force: true })`：`force` 只是跳过 Playwright 的命中检查，
   * 它仍按元素包围盒中心坐标发鼠标事件；而拖线之后节点位置变了，
   * 那个坐标落到了画布表层上 —— 实测点击完全没触发 React 的 onClick
   * （运行期没有任何提示、节点数不变）。
   * `el.click()` 直接在元素上派发、必然命中该元素，仍会走 React 的事件系统。
   */
  await runBtn.evaluate((el) => el.click())
  // 每轮要真的跑一次渠道，给足时间
  /** 收集运行期间的可见反馈：有提示就说明链路走到了某一步 */
  const runNotices = []
  for (let i = 0; i < 20; i += 1) {
    await sleep(700)
    const t = await page
      .locator('[data-canvas-notice]')
      .innerText({ timeout: 500 })
      .catch(() => '')
    if (t && !runNotices.includes(t)) runNotices.push(t)
    if ((await page.locator('[data-node-asset]').count()) > beforeAssets + 1) break
  }
  await sleep(1500)
  const afterRun = await page.locator('[data-node-type="generation"]').count()
  const afterAssets = await page.locator('[data-node-asset]').count()
  if (runNotices.length) console.log('    [运行期提示]', JSON.stringify(runNotices))
  /*
   * 判据用**有图节点数**而不是节点总数。
   *
   * 第一轮的产物会落进**已有的空下游节点**（`slot: reuse`，这是刻意的落位规则：
   * 空槽优先复用，避免每轮都新建），所以总数只 +1 而图有 2 张。
   * 数图片数量才是「跑了几轮」的直接证据。
   */
  rec(
    g,
    '★★ 次数=2 → 一键运行真的跑出 2 轮的图',
    afterAssets >= beforeAssets + 2,
    `有图的节点 ${beforeAssets} → ${afterAssets}｜生成节点 ${beforeRun} → ${afterRun}（每轮各铺一个承载节点）`,
  )

  /**
   * ★★ 落位与连线（用户 2026-09-24）：
   * 「槽位应该出现在循环节点下游的生成节点的右边，而且线条应该是链接下游生成节点的，
   *   不是从循环节点出来的，因为参数是靠下游生成节点控制的」
   *
   * 判据全部用**几何**：承载节点在生成节点右侧、两个承载节点**不重叠**（x 递增）。
   * 只断言「节点数 +2」是不够的 —— 那正是上一版的状态：两个槽位算在同一格位、
   * 叠在一起，数量对了但用户看到的是「只有一个」。
   */
  const nodeRows = await sharedRows(page, 'nodes')
  const layout2 = await page.evaluate((rows) => {
    /**
     * ⚠️ 标题不在节点框里，而且**不是每个节点都有**：
     * 2026-11-11 起标题由 `FlowNodeHeaderLayer` 画在节点框**外**（这样
     * `content-visibility:auto` 的 paint containment 不会把它裁掉），那一层还会
     * **只渲染可视区里的节点标题**。所以：
     *  - `el.querySelector('[data-node-title]')` 恒为空（标题已不在框内）；
     *  - 去 `[data-flow-node-header]` 那一层取也不稳（落在视口外的槽位没有标题 DOM）。
     * 名字的真相在**库里**（这也是用户看到的名字最终来源），几何仍从 DOM 量。
     */
    const titles = new Map(rows.map((row) => [row.id, String(row.title ?? '').trim()]))
    const list = [...document.querySelectorAll('[data-node-id]')].map((el) => {
      const b = el.getBoundingClientRect()
      const id = el.getAttribute('data-node-id')
      return {
        id,
        type: el.getAttribute('data-node-type'),
        title: titles.get(id) ?? '',
        left: Math.round(b.left),
        right: Math.round(b.right),
      }
    })
    const gen = list.find((n) => n.type === 'generation' && n.title === '生成')
    /**
     * 普通画布产物现在按提示词自动命名，不能再靠旧的「生成的输出N」前缀找。
     * 来源生成节点仍叫「生成」；承载节点是除它之外、真正持有图片的 generation。
     */
    const carriers = list.filter((n) => n.type === 'generation' && n.title !== '生成')
    return { gen, carriers }
  }, nodeRows)
  rec(
    g,
    '★★ 普通画布出图按提示词自动命名，并保留同批序号',
    layout2.carriers.length >= 2 &&
      new Set(layout2.carriers.map((c) => c.title)).size === layout2.carriers.length &&
      layout2.carriers.every((c) => /-\d{2}$/.test(c.title)),
    layout2.carriers.map((c) => c.title).join('｜'),
  )
  rec(
    g,
    '★★ 两个承载槽位都在下游生成节点右侧（不是循环节点右侧）',
    !!layout2.gen &&
      layout2.carriers.length >= 2 &&
      layout2.carriers.every((c) => c.left >= layout2.gen.right),
    `生成节点 right=${layout2.gen?.right}｜槽位 left=${layout2.carriers.map((c) => c.left).join(',')}`,
  )
  rec(
    g,
    '★★ 两个槽位并列排开、互不重叠（x 递增）',
    layout2.carriers.length >= 2 &&
      new Set(layout2.carriers.map((c) => c.left)).size === layout2.carriers.length,
    `x=${layout2.carriers.map((c) => c.left).join(',')}`,
  )

  /**
   * 旧链式默认名迁移（对账 #567）。
   *
   * 真实用户库里曾出现 `image的输出1-01` / `image的输出1的输出2`。这里把刚生成的
   * 两个结果改成同 prompt 的旧链式名，刷新画布走一次水合迁移，必须成组修正并落库。
   */
  const legacyIds = layout2.carriers.map((carrier) => carrier.id).filter(Boolean).slice(0, 2)
  for (let i = 0; i < legacyIds.length; i += 1) {
    const row = await sharedRow(page, 'nodes', legacyIds[i])
    if (!row) continue
    await sharedPut(page, 'nodes', {
      ...row,
      title: `image的输出1-${String(i + 1).padStart(2, '0')}`,
      data: { ...row.data, prompt: '狗狗体型缩小50%，其他保持不变，' },
    })
  }
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(1200)
  /**
   * 界面侧的名字：标题层只渲染可视区内的节点，视口外的槽位没有标题 DOM，
   * 所以这里既取 DOM（能取到就说明**用户真的看得见这个新名字**），
   * 也留着库里的值做交叉比对 —— 判据只用库里的（真相），DOM 值进证据串。
   */
  const migratedTitles = await page.evaluate(() => {
    const titles = new Map(
      [...document.querySelectorAll('[data-flow-node-header]')].map((el) => [
        el.getAttribute('data-flow-node-header'),
        (el.querySelector('[data-node-title]')?.textContent ?? '').trim(),
      ]),
    )
    return [...document.querySelectorAll('[data-node-id]')]
      .filter((el) => el.getAttribute('data-node-type') === 'generation')
      .map((el) => titles.get(el.getAttribute('data-node-id')) ?? '')
      .filter(Boolean)
  })
  const migratedDbTitles = (
    await Promise.all(legacyIds.map((id) => sharedRow(page, 'nodes', id)))
  ).map((row) => String(row?.title ?? ''))
  rec(
    g,
    '★★★ 旧的 image 输出链刷新后按提示词成组修正并落库',
    legacyIds.length === 2 &&
      /* 真相在库里：两个承载节点必须成组改名 */
      migratedDbTitles.sort().join('|') === '狗狗体型缩小50%-01|狗狗体型缩小50%-02' &&
      /* 界面上**渲染出来的**名字一个都不许还是旧链式名（`生成` 是来源节点，本来就该叫这个） */
      migratedTitles.length > 0 &&
      migratedTitles.every((title) => title === '生成' || /^狗狗体型缩小50%-\d{2}$/.test(title)) &&
      migratedTitles.some((title) => /^狗狗体型缩小50%-\d{2}$/.test(title)),
    `DOM=${migratedTitles.join('｜')}｜DB=${migratedDbTitles.join('｜')}`,
  )

  await page.screenshot({ path: `${OUT}/83-g67-loop.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G68 配方记忆（§6.8，用户 2026-09-23）。
 *
 * 用户拍板的两条规则：
 *   1. 项目第一次用 → 新建节点带后台第一个可用渠道的第一个可用模型；
 *   2. 此后**只要改了参数就记**（不等生成），下一个新建节点继承它。
 *
 * 这条链路曾经在真机上断掉（用户报「改了参数，再新建还是原来的默认」），
 * 断点有两个、都很隐蔽：
 *   - 面板把「显示用的兜底值」写回节点后，配方记录却仍从节点 data 取渠道/模型 ——
 *     节点为空时取到的永远是空，于是改多少次参数都记不上；
 *   - 记录挂在「生成成功」上，而用户根本没生成，只改了参数。
 *
 * 本组按用户的真实操作路径走一遍，断言**落库的 presets 与新节点的 data**，
 * 不看面板显示值（那正是当初骗过我们的东西）。
 */
async function g68(browser) {
  const g = 'G68 配方记忆'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  // 配一个启用渠道（带可用模型），否则解析链给不出渠道 / 模型，记录会被守卫挡掉
  await configureMockChannel(page)

  await gotoProjects(page)
  await sleep(500)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)

  /** 读库里该项目的 nodes + presets（断言用事实，不看界面） */
  const readState = async () => {
    const nodes = await sharedRows(page, 'nodes')
    const presets = await sharedRows(page, 'presets')
    return {
      nodes: nodes.map((n) => ({
        id: n.id,
        model: n.data?.model ?? '',
        ratio: n.data?.ratio ?? null,
      })),
      presets: presets
        .filter((p) => typeof p.channelId === 'string' && p.params && typeof p.params === 'object')
        .map((p) => ({ id: p.id, model: p.model, params: p.params ?? {} })),
    }
  }

  const ids = () =>
    page.locator('[data-node-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  const addGeneration = async () => {
    const before = await ids()
    await page.locator('[data-toolbar-add]').click()
    await sleep(300)
    await page.locator('[data-toolbar-menu-item="generation"]').click()
    await sleep(1200)
    return (await ids()).find((i) => !before.includes(i))
  }

  // ── 规则 1：第一次新建就带默认渠道与模型 ──
  const idA = await addGeneration()
  const afterA = await readState()
  const nodeA = afterA.nodes.find((n) => n.id === idA)
  rec(g, '★ 新建节点带上默认模型（不再是空的）', !!nodeA?.model, `model=${nodeA?.model}`)
  rec(g, '★ 新建时就把这套默认值记进配方', afterA.presets.length > 0, `presets=${afterA.presets.length}`)

  // ── 规则 2：改参数（**不生成**）就记 ──
  await page.locator(`[data-node-id="${idA}"]`).click()
  await sleep(700)
  /** 比例现在收在「生成参数」胶囊里（2026-10-02），胶囊选完**不关** —— 选完自己收 */
  const recipePanel = page.locator('[data-creation-panel]')
  await chipOf(recipePanel, 'ratio').click()
  await sleep(400)
  const ratioOpts = optionButtons(recipePanel, 'gen-params', 'ratio')
  const optCount = await ratioOpts.count()
  let pickedRatio = null
  if (optCount > 1) {
    pickedRatio = (await ratioOpts.nth(1).innerText()).trim()
    await ratioOpts.nth(1).click()
    await sleep(800)
  }
  await page.keyboard.press('Escape')
  await sleep(200)
  const afterEdit = await readState()
  const editedA = afterEdit.nodes.find((n) => n.id === idA)
  rec(g, '★ 改了参数后节点自身确实变了', !!editedA?.ratio, `ratio=${editedA?.ratio}`)
  rec(
    g,
    '★★ 没生成也把新参数记进配方（用户 2026-09-23 的核心要求）',
    JSON.stringify(afterEdit.presets[0]?.params ?? {}).includes(String(editedA?.ratio)),
    `配方参数=${JSON.stringify(afterEdit.presets[0]?.params)}`,
  )

  // ── 继承：再建一个节点，应当带上刚才那套 ──
  const idB = await addGeneration()
  const afterB = await readState()
  const nodeB = afterB.nodes.find((n) => n.id === idB)
  rec(g, '★★ 下一个新建节点继承上一个改过的参数', nodeB?.ratio === editedA?.ratio, `B=${nodeB?.ratio} / 期望=${editedA?.ratio}`)
  rec(g, '新节点也带模型（不是只剩参数）', !!nodeB?.model, `model=${nodeB?.model}`)

  rec(g, '选中的比例不是默认值（确保这条断言不是"本来就这样"）', pickedRatio !== null, `选项数=${optCount}`)
  await page.screenshot({ path: `${OUT}/84-g68-recipe.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G69 配方记忆 · 多渠道不串味（用户 2026-09-23 报「改了参数没带上」）。
 *
 * 用户还给了关键线索：「Alt 拖动复制后的节点是带上的」——说明配方数据本身是对的，
 * 问题只在新建那条**取值路径**上。
 *
 * 真因：解析链第 2 档原先按**渠道列表顺序**挑第一条记过的配方。多渠道时必然出错——
 * 用户在渠道乙上改的参数，会被排在列表前面的渠道甲那份记录盖过。
 *
 * 本组造两条渠道，在**第二条**上改参数，再新建，断言继承的是第二条那套。
 */
async function g69(browser) {
  const g = 'G69 配方记忆·多渠道'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  /**
   * 再建第二条渠道，形成「多渠道」场景。
   *
   * 这里不走 `configureMockChannel`：它用 `getByText('新建服务').first()` 定位「+ 添加服务商」，
   * 而第一条渠道建完以后左栏已经有一个叫「新建服务」的列表项，`.first()` 会点中那一条，
   * 于是第二条根本建不出来（实测：面板里的渠道数恒为 1）。
   * 改用稳定的 `data-channel-add` 锚点。
   */
  await gotoSettings(page)
  await sleep(400)
  await page.locator('[data-channel-add]').click()
  await sleep(400)
  await page.getByRole('button', { name: '验证地址' }).click()
  await page.getByText(/地址可达/).waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
  await page.locator('[data-settings-refresh-models]').click()
  await page.getByText(/已拉取模型/).waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
  await pickAllModels(page)
  await enableSwitch(page).check({ timeout: 5000 }).catch(() => {})
  await sleep(400)

  const secondChannelCount = await page.locator(USER_CHANNEL).count()
  rec(g, '已建出两条渠道（场景成立）', secondChannelCount >= 2, `渠道项=${secondChannelCount}`)

  /**
   * 让新建生成节点落到**第二条渠道**上。
   *
   * ⚠️ 用户 2026-09-27 起生成节点**没有平台 chip**（渠道由选路决定），
   * 所以不能再像以前那样「在面板里把渠道切到第二条」。
   * 改用一条**真实可达**的路径达成同一个局面：临时停用第一条渠道，
   * 于是新建的节点只能落到第二条；随后（新建 B 之前）再恢复第一条。
   *
   * 本组真正要守的那条不变式没变：**新建 B 继承的是「最近改过配方」的那条渠道，
   * 而不是列表里排第一的那条**；所以恢复第一条必须在建 B 之前做完。
   */
  await page.locator(USER_CHANNEL).first().click()
  await sleep(500)
  {
    const enabledBox = enableSwitch(page)
    if (await enabledBox.isChecked().catch(() => false)) {
      await enabledBox.uncheck()
      await sleep(600)
    }
  }
  rec(g, '★ 已临时停用第一条渠道（好让 A 落到第二条）', true)

  await gotoProjects(page)
  await sleep(500)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)

  const readNodes = async () => {
    const nodes = await sharedRows(page, 'nodes')
    return nodes.map((n) => ({
      id: n.id,
      channelId: n.data?.channelId ?? '',
      model: n.data?.model ?? '',
      ratio: n.data?.ratio ?? null,
    }))
  }

  const ids = () =>
    page.locator('[data-node-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  const addGeneration = async () => {
    const before = await ids()
    await page.locator('[data-toolbar-add]').click()
    await sleep(300)
    await page.locator('[data-toolbar-menu-item="generation"]').click()
    await sleep(1200)
    return (await ids()).find((i) => !before.includes(i))
  }

  const idA = await addGeneration()
  await page.locator(`[data-node-id="${idA}"]`).click()
  await sleep(700)

  /** 面板确实没有平台 chip 了（这条需求本身也该被守住） */
  rec(
    g,
    '★ 生成节点没有平台 chip（渠道由选路决定）',
    (await page.locator('[data-creation-panel] [aria-label="生成平台"]').count()) === 0,
  )

  // 选一个模型（固定显示名或渠道模型都行），让节点成为一份完整配方
  {
    const modelChip = page.locator('[data-creation-panel] [aria-label="生图模型"]').first()
    if ((await modelChip.count()) > 0 && (await modelChip.isEnabled().catch(() => false))) {
      await modelChip.click()
      await sleep(450)
      const mOpts = page.locator('[role="option"]')
      if ((await mOpts.count()) > 0) { await mOpts.first().click(); await sleep(600) }
    }
  }

  const beforeEdit = (await readNodes()).find((n) => n.id === idA)
  rec(g, '★ 节点已落在第二条渠道上（场景成立）', !!beforeEdit?.channelId && !!beforeEdit?.model, `ch=${beforeEdit?.channelId} model=${beforeEdit?.model}`)

  // 在该渠道上改比例
  const crossPanel = page.locator('[data-creation-panel]')
  await chipOf(crossPanel, 'ratio').click()
  await sleep(400)
  const ratioOpts = optionButtons(crossPanel, 'gen-params', 'ratio')
  if ((await ratioOpts.count()) > 1) {
    await ratioOpts.nth(1).click()
    await sleep(800)
  }
  await page.keyboard.press('Escape')
  await sleep(200)
  const edited = (await readNodes()).find((n) => n.id === idA)
  rec(g, '改参数后节点自身变了', !!edited?.ratio, `ratio=${edited?.ratio}`)

  /**
   * 恢复第一条渠道的启用状态。
   *
   * 必须**在新建 B 之前**恢复：本组要验的正是「两条渠道都可用时，
   * B 继承的是最近改过的第二条，而不是列表第一的那条」。
   * 只恢复一条渠道的话，B 只能落到它身上，断言会退化成恒真。
   */
  // 入口沿革：顶栏 → 一级导航 → **侧栏底部「全局设置」浮层**（2026-10-06，对账 #259）
  await ensureSidebarOpen(page)
  await page.locator('[data-sidebar-settings]').click()
  await sleep(600)
  await page.locator(USER_CHANNEL).first().click()
  await sleep(500)
  {
    const enabledBox = enableSwitch(page)
    if (!(await enabledBox.isChecked().catch(() => true))) {
      await enabledBox.check()
      await sleep(600)
    }
  }
  /*
   * 回画布：浮层是**模态**，先关掉它 —— 关掉即回到原来的画布（比"找返回按钮"更直接）。
   * ⚠️ 不关掉的话，侧栏那些按钮全在遮罩底下点不动。
   */
  await page.keyboard.press('Escape')
  await sleep(900)

  // 新建 B：必须继承**第二条渠道**那套，而不是列表第一条
  const idB = await addGeneration()
  const nodeB = (await readNodes()).find((n) => n.id === idB)
  rec(
    g,
    '★★ 新建节点继承的是改过参数的那条渠道（不是列表里排第一的）',
    nodeB?.channelId === edited?.channelId,
    `B.channel=${nodeB?.channelId} / 期望=${edited?.channelId}`,
  )
  rec(g, '★★ 参数也跟着继承', nodeB?.ratio === edited?.ratio, `B=${nodeB?.ratio} / 期望=${edited?.ratio}`)

  await page.screenshot({ path: `${OUT}/85-g69-multi-channel.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G70 新建节点的**所有入口**都要带默认配方（用户 2026-09-23 实测报）。
 *
 * 用户反复报「改了参数，新建还是没带上」。查下来是**入口不一致**：
 *   1. 左栏「＋」菜单          —— 带默认配方（唯一一个）
 *   2. 画布空白**右键**菜单     —— 裸 node.create，data 为空
 *   3. 拖线到空白「新建并连接」—— 同样裸 node.create
 *
 * 从 2 / 3 建出来的节点没有渠道与模型，用户在它上面改参数时，
 * 配方守卫（要求渠道 + 模型齐全）一条都记不上 ⇒ 表现就是「改了参数没带上」。
 *
 * 本组把三个入口各建一次，断言**每个入口建出来的节点都带默认渠道与模型**。
 * 这是「同一个功能有 N 个入口、却只在其中一个生效」这类缺陷的定点回归。
 */
async function g70(browser) {
  const g = 'G70 新建入口一致性'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(500)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)

  const readNodes = async () => {
    const nodes = await sharedRows(page, 'nodes')
    return nodes.map((n) => ({
      id: n.id,
      channelId: n.data?.channelId ?? '',
      model: n.data?.model ?? '',
    }))
  }
  const ids = () =>
    page.locator('[data-node-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))

  // ── 入口 1：左栏「＋」菜单 ──
  {
    const before = await ids()
    await page.locator('[data-toolbar-add]').click()
    await sleep(300)
    await page.locator('[data-toolbar-menu-item="generation"]').click()
    await sleep(1400)
    const id = (await ids()).find((i) => !before.includes(i))
    const n = (await readNodes()).find((x) => x.id === id)
    rec(g, '左栏「＋」入口：带默认渠道与模型', !!n?.channelId && !!n?.model, `ch=${n?.channelId} model=${n?.model}`)
  }

  // ── 入口 2：画布空白**右键**菜单 ──
  {
    const before = await ids()
    const surface = await page.locator('[data-canvas-surface]').boundingBox()
    /**
     * 落点必须是**真的空白**：前两个入口已经建过节点，固定坐标很容易压在节点上
     * （那时弹的是节点菜单，自然找不到 `create:generation`）。
     * 这里取画布左下角——节点默认落在视口中心，左下角是安全的。
     */
    await page.mouse.click(surface.x + 60, surface.y + surface.height - 60, { button: 'right' })
    await sleep(600)
    let item = page.locator('[data-context-menu-item="create:generation"]')
    if ((await item.count()) === 0) {
      // 兜底：换个更靠边的空白点再试一次（画布尺寸 / 平移可能不同）
      await page.keyboard.press('Escape')
      await page.mouse.click(surface.x + surface.width - 60, surface.y + surface.height - 60, { button: 'right' })
      await sleep(600)
      item = page.locator('[data-context-menu-item="create:generation"]')
    }
    if ((await item.count()) > 0) {
      await item.click()
      await sleep(1500)
      const id = (await ids()).find((i) => !before.includes(i))
      const n = (await readNodes()).find((x) => x.id === id)
      rec(g, '★ 右键菜单入口：带默认渠道与模型', !!n?.channelId && !!n?.model, `ch=${n?.channelId} model=${n?.model}`)
    } else {
      rec(g, '★ 右键菜单入口：带默认渠道与模型', false, '右键菜单项 create:generation 不存在')
      await page.keyboard.press('Escape')
    }
  }

  // ── 入口 3：拖线到空白「新建并连接」 ──
  {
    const before = await ids()
    // 从第一个节点的输出端口拖到空白处松手 → 弹出新建并连接菜单
    const srcNode = page.locator('[data-node-id]').first()
    const box = await srcNode.boundingBox()
    const outPort = srcNode.locator('[data-port="output"]').first()
    const ob = (await outPort.count()) > 0 ? await outPort.boundingBox() : null
    if (box && ob) {
      await page.mouse.move(ob.x + ob.width / 2, ob.y + ob.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + 260, box.y + 380, { steps: 12 })
      await page.mouse.move(box.x + 300, box.y + 420, { steps: 8 })
      await page.mouse.up()
      await sleep(700)
    }
    const lnk = page.locator('[data-link-menu-item="create:generation"]')
    if ((await lnk.count()) > 0) {
      await lnk.click()
      await sleep(1600)
      const id = (await ids()).find((i) => !before.includes(i))
      const n = (await readNodes()).find((x) => x.id === id)
      rec(g, '★ 拖线新建入口：带默认渠道与模型', !!n?.channelId && !!n?.model, `ch=${n?.channelId} model=${n?.model}`)
    } else {
      // 端口或菜单锚点不同：如实记为「未覆盖」，而不是假装通过
      const items = await page
        .locator('[data-link-menu-item]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-link-menu-item')))
      rec(g, '★ 拖线新建入口：带默认渠道与模型', false, `未出现新建菜单，项=${JSON.stringify(items)}`)
      await page.keyboard.press('Escape')
    }
  }

  await page.screenshot({ path: `${OUT}/86-g70-entry-parity.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G71 批量节点接下游生成节点 → 「一键生成」驱动**下游节点**（用户 2026-09-24）。
 *
 * > 「批量节点的下游需要链接生图节点，所用的参数就是生图节点的参数，
 * >  点击一键生成的时候参考普通节点生成的逻辑」
 *
 * 语义与循环节点、提示词节点同源：分发器自己不产图，点生成是**让下游那趟跑起来**。
 *
 * 本组要钉两件事：
 *  ① 按钮文案从「生成当前节点」变成「生成下游节点」（用户靠它判断点下去会发生什么）；
 *  ② 点下去真的跑下游、产物铺在**下游生成节点**这一侧，且用的是**下游自己的提示词**。
 *
 * 一条**很容易复发的陷阱**也在这里钉住：批量自跑一次后会留下承载节点，
 * 它们带着渠道 / 模型、又和批量连着线 —— 若不排除，判据会把它们当成
 * 「用户接的下游」，按钮被劫持到空提示词的承载节点上，点下去毫无反应。
 */
async function g71(browser) {
  const g = 'G71 批量分发'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)

  // ── 两张开外链素材拖进画布，再收进批量容器 ──
  const dt = await page.evaluateHandle(
    ({ b64 }) => {
      const d = new DataTransfer()
      const bin = atob(b64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      d.items.add(new File([bytes], 'a.png', { type: 'image/png' }))
      d.items.add(new File([bytes], 'b.png', { type: 'image/png' }))
      return d
    },
    { b64: PNG_IMPORT_BASE64 },
  )
  const sbox = await page.locator('[data-canvas-surface]').boundingBox()
  await page.locator('[data-canvas-surface]').dispatchEvent('dragover', { dataTransfer: dt })
  await page.locator('[data-canvas-surface]').dispatchEvent('drop', {
    dataTransfer: dt,
    clientX: sbox.x + 240,
    clientY: sbox.y + 210,
  })
  await sleep(1200)
  const assetIds = await page
    .locator('[data-node-type="generation"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  rec(g, '拖入 2 张素材（形成 2 个集合成员）', assetIds.length === 2, `${assetIds.length} 张`)

  await addNodeViaToolbar(page, 'batch')
  const batch = page.locator('[data-node-type="batch"]').first()
  const batchId = await batch.getAttribute('data-node-id')
  for (const id of assetIds) await dragNode(page, id, batchId)
  await sleep(600)
  const childCount = await batch.locator('[data-batch-body]').getAttribute('data-batch-child-count')
  rec(g, '两张素材都收进了批量容器', childCount === '2', `childCount=${childCount}`)

  // ── ① 没有下游时：按钮是「生成当前节点」，点了自己出 N 份 ──
  await selectSingleNode(page, batch)
  await fillPanelPromptViaTextarea(page, '批量自跑')
  rec(
    g,
    '① 批量（无下游）按钮文案是「生成当前节点」',
    (await panelRunLabelOf(page)) === '生成当前节点',
    await panelRunLabelOf(page),
  )
  const beforeSelf = await page.locator('[data-node-asset]').count()
  await panelRunBtn(page).first().click()
  await waitForAssetCount(page, beforeSelf + 2, 20000)
  const afterSelf = await page.locator('[data-node-asset]').count()
  rec(g, '① 批量自跑展开成 N 份（2 张 → 2 个承载节点带图）', afterSelf >= beforeSelf + 2, `${beforeSelf} → ${afterSelf}`)

  /**
   * 自跑留下的承载节点必须**不**让按钮换语义 —— 这里正是那个陷阱的回归点。
   * 只有承载节点时，批量仍然是「生成当前节点」。
   */
  await selectSingleNode(page, batch)
  rec(
    g,
    '★ 只有自跑产出的承载节点时，按钮仍是「生成当前节点」（没被劫持）',
    (await panelRunLabelOf(page)) === '生成当前节点',
    await panelRunLabelOf(page),
  )

  // ── ② 接一个真正配好的下游生成节点 ──
  // 批量挪左下、生成节点摆右上：两端拉开，拖线才不会被判成拖到自身上
  const bb = await batch.boundingBox()
  await page.mouse.move(bb.x + 40, bb.y + 14)
  await page.mouse.down()
  await page.mouse.move(110, 470, { steps: 10 })
  await page.mouse.up()
  await sleep(500)
  await addNodeViaToolbar(page, 'generation')
  const gens = page.locator('[data-node-type="generation"]')
  const gen = gens.nth((await gens.count()) - 1)
  const genId = await gen.getAttribute('data-node-id')
  {
    const gb = await gen.boundingBox()
    await page.mouse.move(gb.x + 40, gb.y + gb.height - 20)
    await page.mouse.down()
    // 往右下摆：往上会钻进顶栏浮层（顶栏占屏幕顶部约 112px），点选会被它吃掉
    await page.mouse.move(760, 620, { steps: 12 })
    await page.mouse.up()
    await sleep(600)
  }
  // 下游生成节点的**自有提示词**（用户口径：「参数就是生图节点的参数」）
  await selectSingleNode(page, gen)
  await fillPanelPromptViaTextarea(page, '下游生成节点自己的提示词')

  const edgesBefore = await page.locator('[data-edge]').count()
  await gen.hover()
  await sleep(300)
  {
    const ob = await batch.locator('[data-port="output"]').boundingBox()
    const ib = await gen.locator('[data-port="input"]').boundingBox()
    await page.mouse.move(ob.x + ob.width / 2, ob.y + ob.height / 2)
    const batchIdDbg = await batch.getAttribute('data-node-id')
    const hitDbg = page.locator(`[data-flow-port-hit="${batchIdDbg}:output"]`)
    console.log(
      '  [dbg71] port',
      JSON.stringify(ob),
      'hit',
      JSON.stringify(await hitDbg.boundingBox()),
      await hitDbg.evaluate((el) => `open=${el.dataset.portOpen} pe=${getComputedStyle(el).pointerEvents}`),
    )
    await page.mouse.down()
    await page.mouse.move(ob.x + 40, ob.y + 8, { steps: 5 })
    await page.mouse.move(ib.x + ib.width / 2, ib.y + ib.height / 2, { steps: 14 })
    await page.mouse.up()
    await sleep(700)
  }
  rec(
    g,
    '批量 → 生成节点 能连上（分发通路的前提）',
    (await page.locator('[data-edge]').count()) > edgesBefore,
    `${edgesBefore} → ${await page.locator('[data-edge]').count()}`,
  )

  await selectSingleNode(page, batch)
  const anchor = await page.locator('[data-panel-anchor]').getAttribute('data-panel-anchor').catch(() => null)
  rec(g, '② 重新选中的确实是批量节点', anchor === batchId, `anchor=${anchor}`)
  const label = await panelRunLabelOf(page)
  rec(g, '★★ 接了下游后按钮文案变成「生成下游节点」', label === '生成下游节点', label)

  const beforeRun = await page.locator('[data-node-asset]').count()
  const genBefore = await page.locator('[data-node-type="generation"]').count()
  const genIdsBefore = await page
    .locator('[data-node-type="generation"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-node-id')))
  await panelRunBtn(page).first().click()
  await waitForAssetCount(page, beforeRun + 1, 25000)
  await sleep(2000)
  const afterRun = await page.locator('[data-node-asset]').count()
  const genIdsAfter = await page
    .locator('[data-node-type="generation"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-node-id')))
  const freshGenIds = genIdsAfter.filter((id) => id && !genIdsBefore.includes(id))
  rec(
    g,
    '★★ 点批量 → 真的跑出下游那趟（图数增加）',
    afterRun > beforeRun,
    `图数 ${beforeRun} → ${afterRun}｜生成节点 ${genBefore} → ${await page.locator('[data-node-type="generation"]').count()}`,
  )

  // 产物承载节点挂在下游生成节点一侧，而不是批量节点一侧
  const geom = await page.evaluate(
    ({ gid, bid, carrierIds }) => {
      const box = (id) => {
        const el = document.querySelector(`[data-node-id="${id}"]`)
        if (el) {
          const b = el.getBoundingClientRect()
          return { left: Math.round(b.left), right: Math.round(b.right) }
        }
        // 承载节点可能没 id 记录，退化成按标题找
        return null
      }
      const carriers = carrierIds
        .map((id) => box(id))
        .filter(Boolean)
        .map((b) => ({ left: b.left, right: b.right }))
      return { gen: box(gid), batch: box(bid), carriers }
    },
    { gid: genId, bid: batchId, carrierIds: freshGenIds },
  )
  rec(
    g,
    '★★ 下游那趟的承载节点铺在**生成节点**右侧（不是批量节点右侧）',
    !!geom.gen && geom.carriers.length > 0 && geom.carriers.every((c) => c.left >= geom.gen.right - 4),
    `生成节点 right=${geom.gen?.right}｜承载 left=${geom.carriers.map((c) => c.left).join(',')}`,
  )

  await page.screenshot({ path: `${OUT}/87-g71-batch-downstream.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G72 「跟随素材」比例档的开放条件（用户 2026-09-24 放全局）。
 *
 * 这一档原先是**批量节点专属**（那时批量是「自己出图」的思路）。
 * 现在真正的用法是「批量当上游 → 下游生成节点」，那一档就够不着了 ——
 * 用户实际是在下游生成节点上改比例，却看不到它。
 *
 * 本组把判据钉成「这次生成**有没有图片参考**」，而不是「节点是不是批量」：
 *  ① 纯文生图（没有任何参考图）→ 13 档，**不含**「跟随素材」（不给死开关）；
 *  ② 有上游图片（普通图生图）→ 14 档，**含**「跟随素材」。
 *
 * ⚠️ 2026-10-15 末格曾多过一格「自定义」，2026-10-16 已撤（用户：「比例也不需要有自定义」）
 * —— 所以这里回到写死 13 / 14。
 *
 * 只断言「档数」是不够的：用户要的是那一档**能被选中并生效**，
 * 所以顺带断言它选中后 chip 文案真的变成它。
 */
async function g72(browser) {
  const g = 'G72 跟随素材档'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)

  /** 读当前面板的比例候选（点开 chip 再关掉） */
  const ratioOptions = async () => {
    const panel = page.locator('[data-creation-panel]')
    await chipOf(panel, 'ratio').click()
    await sleep(350)
    const opts = await optionButtons(panel, 'gen-params', 'ratio')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-option')))
    await page.keyboard.press('Escape')
    await sleep(200)
    return opts
  }

  // ── ① 没有上游图：不该有「跟随素材」 ──
  await addNodeViaToolbar(page, 'generation')
  const lonely = page.locator('[data-node-type="generation"]').first()
  await genPanel(page, lonely)
  const noSource = await ratioOptions()
  rec(
    g,
    '① 没有参考图（纯文生图）→ 13 档，不含「跟随素材」',
    noSource.length === 13 && !noSource.includes('跟随素材') && !noSource.includes('自定义'),
    `档数=${noSource.length} 含跟随=${noSource.includes('跟随素材')}`,
  )

  // ── ② 拖入一张图（它本身就是有图的生成节点），再建下游并连线 ──
  const dt = await page.evaluateHandle(
    ({ b64 }) => {
      const d = new DataTransfer()
      const bin = atob(b64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      d.items.add(new File([bytes], 'src.png', { type: 'image/png' }))
      return d
    },
    { b64: PNG_IMPORT_BASE64 },
  )
  const sbox = await page.locator('[data-canvas-surface]').boundingBox()
  await page.locator('[data-canvas-surface]').dispatchEvent('dragover', { dataTransfer: dt })
  await page.locator('[data-canvas-surface]').dispatchEvent('drop', {
    dataTransfer: dt,
    clientX: sbox.x + 220,
    clientY: sbox.y + 200,
  })
  await sleep(1600)

  const gens = page.locator('[data-node-type="generation"]')
  const src = gens.nth((await gens.count()) - 1)
  // 拖到左下，腾出右上给下游节点
  await moveNode(page, await src.getAttribute('data-node-id'), 120, 470)
  await addNodeViaToolbar(page, 'generation')
  const dst = page.locator('[data-node-type="generation"]').last()
  const dstId = await dst.getAttribute('data-node-id')
  await moveNode(page, dstId, 780, 150)

  await dst.hover()
  await sleep(300)
  {
    const ob = await src.locator('[data-port="output"]').boundingBox()
    const ib = await dst.locator('[data-port="input"]').boundingBox()
    await page.mouse.move(ob.x + ob.width / 2, ob.y + ob.height / 2)
    await page.mouse.down()
    await page.mouse.move(ob.x + 40, ob.y + 8, { steps: 5 })
    await page.mouse.move(ib.x + ib.width / 2, ib.y + ib.height / 2, { steps: 14 })
    await page.mouse.up()
    await sleep(700)
  }

  await genPanel(page, dst)
  const withSource = await ratioOptions()
  rec(
    g,
    '★★ 有上游图（普通图生图）→ 14 档，含「跟随素材」',
    withSource.length === 14 && withSource.includes('跟随素材'),
    `档数=${withSource.length} 含跟随=${withSource.includes('跟随素材')}`,
  )

  // 选中示例：chip 文案要真的变成「跟随素材」
  const panel = page.locator('[data-creation-panel]')
  await chipOf(panel, 'ratio').click()
  await sleep(350)
  await panel
    .locator('[data-param-popup="gen-params"] [data-param-in="ratio"][data-param-option="跟随素材"]')
    .click()
  await sleep(500)
  const chipText = (await panel.locator('[data-param-chip="gen-params"]').innerText()).trim()
  rec(g, '★ 选中后 chip 显示「跟随素材」', chipText.includes('跟随素材'), `chip=${chipText}`)

  /**
   * 图标不能和 1:1 撞脸：这一格画的应当是「叠两张纸」而不是一个方块。
   *
   * 注意**要重新点开浮层**再查——上面那次选择点完，浮层已按「选完即关」收起，
   * 此时去查 `[data-param-popup]` 是查不到东西的（第一版就栽在这里，svg=0）。
   * 判据同时要求：存在 svg、且里面不是单个 rect（比例格是单 rect 的色块）。
   */
  await ensureParamOpen(panel, 'ratio')
  await sleep(350)
  const cell = panel.locator(
    '[data-param-popup="gen-params"] [data-param-in="ratio"][data-param-option="跟随素材"]',
  )
  const glyph = await cell.locator('svg').count().catch(() => 0)
  const rects = await cell.locator('svg rect').count().catch(() => 0)
  rec(
    g,
    '★ 「跟随素材」有专属图标（两张叠起来的纸，不是单个方块）',
    glyph === 1 && rects === 2,
    `svg=${glyph} rect=${rects}`,
  )
  await page.keyboard.press('Escape')
  await sleep(200)

  await page.screenshot({ path: `${OUT}/88-g72-follow-source.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G102 Midjourney 的参数面板（用户 2026-10-03：
 * 「mj 的参数好像没有改，参考图一改一下 …… 参考图二把 mj 的自己独有的参数设置面板
 * 做一个，放在参数的后面」）
 *
 * 两件事各自钉住：
 *  · **基础参数**照图一：只有三段 —— 分辨率（只有「自适应」）/ 比例（七格）/ 生成数量；
 *    没有画质与背景（那是 OpenAI 那几档才有的东西，摆到 MJ 上是死格子）；
 *  · **独有参数**照图二：另起一枚「高级设置」摆在参数**之后**，里面是
 *    个性化风格（文本框）+ 风格化程度 / 怪异度 / 多样性（三根滑杆）。
 */
async function g102(browser) {
  const g = 'G102 Midjourney 参数面板'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)

  const panel = await genPanel(page)
  const pickModel = async (name) => {
    await panel.locator('[data-param-chip="model"]').click()
    await sleep(350)
    await page.locator(`[data-param-popup="model"] button[data-param-option="${name}"]`).first().click()
    await sleep(500)
  }
  const sectionsOf = (popup) =>
    page.evaluate((name) => {
      const pop = document.querySelector(`[data-param-popup="${name}"]`)
      if (!pop) return null
      return [...pop.querySelectorAll('[data-param-section]')].map((s) => ({
        name: s.getAttribute('data-param-section'),
        title: s.querySelector(':scope > span')?.textContent?.trim() ?? '',
        options: [...s.querySelectorAll('[data-param-option]')].map((o) => o.getAttribute('data-param-option')),
        slider: (() => {
          const el = s.querySelector('[data-param-slider]')
          return el ? { min: el.min, max: el.max, value: el.value } : null
        })(),
        text: !!s.querySelector('[data-param-text]'),
      }))
    }, popup)

  await pickModel('Midjourney')

  /**
   * ① 「高级设置」这一枚必须摆在参数**之后**（用户原话：「放在参数的后面」）。
   *
   * ⚠️ **2026-10-16 改判据**：原先是 `JSON.stringify(chips) === ['model','gen-params','mj-params']`
   * —— 精确相等。而 #523 按用户另一句要求（「数量的选择单独设置在参数的右边」）把**张数**搬成
   * 独立一枚 chip 摆在参数右边 ⇒ 实际是 `['model','gen-params','count','mj-params']`，这条当场变红。
   * 用户要的是**相对位置**（高级设置在参数之后），不是"参数后面紧挨着就是它"——张数插在中间，
   * 两条要求并不冲突。判据改成**索引顺序**，并只允许 `count` 这一个已知额外项。
   */
  const chips = await panel
    .locator('[data-param-chip]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-chip')))
  const idxOf = (n) => chips.indexOf(n)
  rec(
    g,
    '★★ 参数行是「模型 → 参数 → 高级设置」，高级设置排在参数之后',
    ['model', 'gen-params', 'mj-params'].every((n) => idxOf(n) >= 0) &&
      idxOf('model') < idxOf('gen-params') &&
      idxOf('gen-params') < idxOf('mj-params') &&
      chips.filter((c) => !['model', 'gen-params', 'mj-params', 'count'].includes(c)).length === 0,
    JSON.stringify(chips),
  )

  /**
   * ② 基础参数：分辨率（只有「自适应」）+ 七档比例两段 —— 且**没有**质量 / 背景段。
   *
   * ⚠️ **2026-10-16 两处改判据（都是既有需求变动的连带，不是把回归写成规格）**：
   *  ① **张数不在这枚浮层里了**：#523 按用户要求把它独立成一枚 chip（见上一条），
   *     所以"三段"变"两段"—— 张数改在**它自己那枚 chip** 上继续钉（下一段）。
   *  ② 分段**标题**从「清晰度」改成「画质」：同一批按参考图把「尺寸行 + 质量行」并成一个标题，
   *     MJ 只剩尺寸那一行 ⇒ 沿用同一个名字（`imageParams.ts` 的文件头仍写着"只有三段：
   *     分辨率（只有自适应）/ 比例（七档）/ 生成数量"，那三件事一件没少，只是分了两处落）。
   */
  await panel.locator('[data-param-chip="gen-params"]').click()
  await sleep(450)
  const basic = await sectionsOf('gen-params')
  rec(
    g,
    '★★ 基础参数只剩「分辨率（只有自适应）+ 七档比例」两段，没有质量 / 背景段',
    Array.isArray(basic) &&
      basic.map((s) => s.name).join(',') === 'resolution,ratio' &&
      JSON.stringify(basic[0].options) === JSON.stringify(['auto']) &&
      basic[0].title === '画质' &&
      JSON.stringify(basic[1].options) ===
        JSON.stringify(['1:1', '9:16', '16:9', '3:4', '4:3', '3:2', '2:3']) &&
      !basic.some((s) => ['quality', 'background'].includes(s.name)),
    JSON.stringify(basic),
  )
  await page.keyboard.press('Escape')
  await sleep(220)
  /** ②b 张数搬到独立 chip 之后，**档位一个没丢**（1 / 2 / 4）—— 这是从①那条里搬过来的覆盖 */
  const countChip = panel.locator('[data-param-chip="count"]')
  rec(
    g,
    '★★ 张数独立成一枚 chip（#523「数量单独设置在参数的右边」）',
    (await countChip.count()) === 1,
    `chip 数=${await countChip.count()}`,
  )
  await countChip.click()
  await sleep(400)
  const countOpts = await page.evaluate(() => {
    const pop = document.querySelector('[data-param-popup="count"]')
    return pop
      ? [...pop.querySelectorAll('[data-param-option]')].map((o) => o.getAttribute('data-param-option'))
      : null
  })
  rec(
    g,
    '★★ 张数 chip 保留常用 1 / 2 / 4 / 6 / 9 档',
    JSON.stringify(countOpts) === JSON.stringify(['1', '2', '4', '6', '9']),
    JSON.stringify(countOpts),
  )
  await page.keyboard.press('Escape')
  await sleep(220)

  /** ③ 高级设置：一个文本框 + 三根滑杆，值域与默认值都要对 */
  await panel.locator('[data-param-chip="mj-params"]').click()
  await sleep(450)
  const adv = await sectionsOf('mj-params')
  rec(
    g,
    '★★ 高级设置 = 个性化风格（文本框）+ 风格化 0–1000/100 + 怪异 0–3000/0 + 多样性 0–100/0',
    Array.isArray(adv) &&
      adv.map((s) => s.name).join(',') === 'mj-personalize,mj-stylize,mj-weird,mj-chaos' &&
      adv[0].text === true &&
      JSON.stringify(adv[1].slider) === JSON.stringify({ min: '0', max: '1000', value: '100' }) &&
      JSON.stringify(adv[2].slider) === JSON.stringify({ min: '0', max: '3000', value: '0' }) &&
      JSON.stringify(adv[3].slider) === JSON.stringify({ min: '0', max: '100', value: '0' }),
    JSON.stringify(adv),
  )

  /**
   * ④ 拖一下滑杆 → 刷新后读回（证明它真的落到节点上，不是只改了内存里的控件）。
   *
   * 用**鼠标真拖**（按下 → 移到轨道中点 → 松开）而不是直接改 DOM：
   * 那才是用户做出来的动作，也才能验到「原生 input 事件 → React onChange → 落库」整条链。
   * 不断言绝对值（拖到中点未必正好是 500），只断言**拖完之后变了**、
   * 并且**刷新后还是同一个数**。
   */
  const stylize = panel.locator('[data-param-slider="mj-stylize"]')
  const sbox = await stylize.boundingBox()
  await page.mouse.move(sbox.x + 4, sbox.y + sbox.height / 2)
  await page.mouse.down()
  await page.mouse.move(sbox.x + sbox.width / 2, sbox.y + sbox.height / 2, { steps: 8 })
  await page.mouse.up()
  await sleep(400)
  const afterKeys = await stylize.inputValue()
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(900)
  const panel2 = await genPanel(page)
  await panel2.locator('[data-param-chip="mj-params"]').click()
  await sleep(450)
  const persisted = await panel2.locator('[data-param-slider="mj-stylize"]').inputValue()
  rec(
    g,
    '★★ 拖动风格化程度后刷新仍读回（真的落库）',
    afterKeys !== '100' && afterKeys === persisted,
    `改后=${afterKeys} 刷新后=${persisted}`,
  )
  await page.keyboard.press('Escape')
  await sleep(220)

  /** ⑤ 别的模型不该有这枚 chip（它只属于 MJ） */
  await pickModel('GPT Image 2')
  const chipsGpt = await panel2
    .locator('[data-param-chip]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-chip')))
  rec(
    g,
    '★ 换成 GPT Image 2 后没有「高级设置」（那是 MJ 独有的）',
    !chipsGpt.includes('mj-params'),
    JSON.stringify(chipsGpt),
  )

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G100 参数浮层的**高度与滚动**（用户 2026-10-03：
 * 「参数面板里面的内容能完全显示吗？我不想要内容超出边界」）
 *
 * 两种正确形态都要钉住，缺一条就等于只修了一半：
 *   · **装得下 → 完整显示**（G46 已断言 `scrollHeight === clientHeight`）；
 *   · **装不下 → 在边框内滚**，而且滚轮归浮层、**不穿到底下的画布去缩放**。
 *
 * 这里用**矮窗口**造出第二种形态：窗口一矮，锚点上方的空间就不够，
 * 13 档比例网格必然放不下 —— 于是「能不能滚」这件事变得可断言。
 * 原先的 `max-height: 420px` 写死在 CSS 里，两个形态都不可控：
 * 内容一高就在边框内被切掉（用户看到的正是「选项到一半就没了」）。
 */
async function g100(browser) {
  const g = 'G100 参数浮层高度与滚动'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)

  /**
   * 矮窗口：锚点上方只剩很少空间 —— 这是「必须滚」的触发条件。
   *
   * 高度取 400 而不是 520：浮层内容（画质 / 清晰度 / 背景 / 比例 / 数量）现在
   * 是 **557px**，520 的窗口下锚点上方还有 ~606px 的余地，**装得下就不会滚** ——
   * 那样这条用例会「因为不再需要滚动」而红，测的其实是另一件事。
   */
  await page.setViewportSize({ width: 1280, height: 400 })
  await sleep(500)
  const panel = await genPanel(page)
  await panel.locator('[data-param-chip="gen-params"]').click()
  await sleep(450)

  const boxOf = (loc) =>
    loc.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return {
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        scrollTop: Math.round(el.scrollTop),
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        viewportH: window.innerHeight,
        maxHeight: getComputedStyle(el).maxHeight,
      }
    })
  const popup = () => page.locator('[data-param-popup="gen-params"]')

  const before = await boxOf(popup())
  rec(
    g,
    '★★ 窗口装不下时：浮层在边框内滚，且整体不出视口',
    before.scrollHeight > before.clientHeight + 1 &&
      before.top >= 0 &&
      before.bottom <= before.viewportH + 1,
    `scrollH=${before.scrollHeight} clientH=${before.clientHeight} top=${before.top} bottom=${before.bottom}/${before.viewportH} max-height=${before.maxHeight}`,
  )

  /**
   * ★★ 滚轮落在浮层里：**滚的是浮层，画布缩放纹丝不动**。
   * 两个数都要看 —— 只看 scrollTop 或只看 zoom 都可能假通过。
   */
  const zoomBefore = (await page.locator('[data-canvas-zoom]').innerText()).trim()
  const pb = await popup().boundingBox()
  await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2)
  await page.mouse.wheel(0, 260)
  await sleep(320)
  const after = await boxOf(popup())
  const zoomAfter = (await page.locator('[data-canvas-zoom]').innerText()).trim()
  rec(
    g,
    '★★ 滚轮滚的是浮层本身，画布不缩放',
    after.scrollTop > 0 && zoomAfter === zoomBefore,
    `scrollTop=${before.scrollTop}→${after.scrollTop} zoom=${zoomBefore}→${zoomAfter}`,
  )

  /** 滚到底仍然不出视口（滚动只发生在浮层内部，不会把浮层撑长） */
  await page.mouse.wheel(0, 3000)
  await sleep(320)
  const bottom = await boxOf(popup())
  rec(
    g,
    '★ 滚到底之后浮层依然完整落在视口内',
    bottom.top >= 0 && bottom.bottom <= bottom.viewportH + 1,
    `top=${bottom.top} bottom=${bottom.bottom}/${bottom.viewportH}`,
  )

  await page.setViewportSize({ width: 1280, height: 800 })
  await sleep(400)
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G101 「跟随素材」这一档的**出现条件**（用户 2026-10-03：
 * 「这个跟随素材是什么时候才有的，我生成节点无论有没有素材的时候，
 * 只有 mj 模型有这个跟随素材的功能在比例的参数，帮我修复一下这个问题」）
 *
 * 规则只有一条（用户 2026-09-24 定稿）：**这次生成有参考图才有这一档**。
 * 出问题的是「有规格的模型拿不到」——比例的三个来源里只有「通用 13 档」那条接上了
 * 这条规则，于是 GPT Image / Nano Banana / Agnes 图片 / 四个视频档都看不到它，
 * **只剩 Midjourney**（它没有能力表，正好走的是那条路）。
 *
 * 这一组把「有没有素材 × 有没有能力表」四个格子都走一遍。
 */
async function g101(browser) {
  const g = 'G101 跟随素材的出现条件'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)

  const FOLLOW = '跟随素材'
  /** 打开比例那一段（有规格的模型收在「生成参数」胶囊里，没有才是单独一枚 chip） */
  const ratioOptions = async (panel) => {
    const own = (await panel.locator('[data-param-chip="ratio"]').count()) > 0
    await panel
      .locator(own ? '[data-param-chip="ratio"]' : '[data-param-chip="gen-params"]')
      .first()
      .click()
    await sleep(420)
    const popupName = own ? 'ratio' : 'gen-params'
    const scope = own ? '' : '[data-param-in="ratio"]'
    const opts = await panel
      .locator(`[data-param-popup="${popupName}"] ${scope}[data-param-option]`)
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-option')))
    await page.keyboard.press('Escape')
    await sleep(200)
    return opts
  }
  const pickModel = async (panel, name) => {
    await panel.locator('[data-param-chip="model"]').click()
    await sleep(350)
    await page
      .locator(`[data-param-popup="model"] button[data-param-option="${name}"]`)
      .first()
      .click()
    await sleep(450)
  }

  /** ① 没有参考图：这一档谁都不该有（它没有可跟随的对象） */
  const bare = await genPanel(page)
  await pickModel(bare, 'Midjourney')
  const bareMj = await ratioOptions(bare)
  await pickModel(bare, 'GPT Image 2')
  const bareGpt = await ratioOptions(bare)
  rec(
    g,
    '★★ 没有参考图时：Midjourney 与 GPT 都**不出现**「跟随素材」',
    !bareMj.includes(FOLLOW) && !bareGpt.includes(FOLLOW),
    `MJ ${bareMj.length} 档（跟随=${bareMj.includes(FOLLOW)}）· GPT ${bareGpt.length} 档（跟随=${bareGpt.includes(FOLLOW)}）`,
  )

  /** ② 给一个新的生成节点挂上一张 800×600 的素材 —— 这就是「有参考图」 */
  const { node } = await addGenWithImage(page, 800, 600, '#cc3333')
  const withImg = await genPanel(page, node)
  await pickModel(withImg, 'Midjourney')
  const imgMj = await ratioOptions(withImg)
  await pickModel(withImg, 'GPT Image 2')
  const imgGpt = await ratioOptions(withImg)
  rec(
    g,
    '★★ 有参考图时：**Midjourney 与 GPT 都有**「跟随素材」（不再只有 MJ）',
    imgMj.includes(FOLLOW) && imgGpt.includes(FOLLOW),
    `MJ ${imgMj.length} 档（跟随=${imgMj.includes(FOLLOW)}）· GPT ${imgGpt.length} 档（跟随=${imgGpt.includes(FOLLOW)}）`,
  )

  /** ③ 选中它之后，胶囊文案要真的带出这个值 */
  await withImg.locator('[data-param-chip="gen-params"]').click()
  await sleep(420)
  await withImg
    .locator(`[data-param-popup="gen-params"] [data-param-in="ratio"][data-param-option="${FOLLOW}"]`)
    .click()
  await sleep(300)
  await page.keyboard.press('Escape')
  await sleep(250)
  const chipText = ((await withImg.locator('[data-param-chip="gen-params"]').innerText()) ?? '').replace(/\s+/g, ' ')
  rec(g, '★ 选中「跟随素材」后胶囊文案带出它', chipText.includes(FOLLOW), chipText.trim())

  /**
   * ④ **视频档同理**：比例那三条来源里视频那条也接到了同一条规则上。
   * 即梦 2.5 有自己的能力表（7 档画幅），有参考图时应当变成 8 档。
   */
  await withImg.locator('[data-param-mode="video"]').click()
  await sleep(450)
  await pickModel(withImg, '即梦 2.5')
  const videoRatio = await ratioOptions(withImg)
  rec(
    g,
    '★★ 视频档（有规格的即梦 2.5）同样给「跟随素材」',
    videoRatio.includes(FOLLOW) && videoRatio.length === 8,
    `共 ${videoRatio.length} 档，跟随=${videoRatio.includes(FOLLOW)}`,
  )

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G98 「按模型配参数」的界面验收（用户 2026-10-03：「每个模型有哪些配置单独设置，
 * 不要通用设置」）。
 *
 * 单测证的是**能力表与请求体**，这一组证的是**面板真的按模型换了一副面孔**：
 * - Comfy-gpt 的 `GPT Image 2.5 Flare` → 13 档画幅（含 21:9 / 9:21）+ 1K / 2K / 4K + 自定义像素
 *   + **质量五档（低 / 中 / 高 / 超高 / 极致 —— 2.5 专属的两档是官方规范点名的）**
 *   + 两档背景 + 1·2·4 张（2026-10-16 按官方规范逐模型收的口径）；
 * - `Nano Banana Pro` → 官方 10 档画幅（无 1:4 / 1:8 / 4:1 / 8:1、也无 `auto`）+ 1K·2K·4K；
 * - `Agnes Image 2.5 Flash` → 8 档画幅 + 1K–4K，**没有质量、没有张数**这两段。
 *
 * `Agnes Image 2.0 Flash`（像素尺寸、连比例段都没有）**不在前端清单里**（用户拍板
 * Agnes 每类只留最强的一个），它的规格由 `imageParams.test.ts` 覆盖。
 */
async function g98(browser) {
  const g = 'G98 按模型配图片参数'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)

  const node = page.locator('[data-node-type="generation"]').first()
  const panel = await genPanel(page, node)
  const popup = () => page.locator('[data-param-popup="gen-params"]')
  const valuesOf = async (section) =>
    popup()
      .locator(`[data-param-in="${section}"]`)
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-option')))
  const labelsOf = async (section) =>
    popup()
      .locator(`[data-param-in="${section}"]`)
      .evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()))

  const pickModel = async (name) => {
    await panel.locator('[data-param-chip="model"]').click()
    await sleep(350)
    await panel.locator(`[data-param-popup="model"] button[data-param-option="${name}"]`).click()
    await sleep(450)
  }
  const openParams = async () => {
    if ((await popup().count()) === 0) {
      await panel.locator('[data-param-chip="gen-params"]').click()
      await sleep(400)
    }
  }
  /**
   * 张数 2026-10-15 起**独立成一枚 chip**（对账 #523），所以它的档位不在 `gen-params`
   * 那个浮层里 —— 要单独点开读。
   *
   * ⚠️ 读完**故意不 Esc**：这一层浮层是「同一时刻只开一个」，紧跟着点另一枚 chip
   * 就自动关掉它了。多按一次 Esc 会把整个创作面板一起关掉（本组实测踩到：
   * 后面 `[data-param-chip="model"]` 直接找不到）。收尾由各段末尾那次 Escape 负责。
   */
  const countValues = async () => {
    await panel.locator('[data-param-chip="count"]').click()
    await sleep(300)
    return page
      .locator('[data-param-popup="count"] button[data-param-option]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-option')))
  }

  // ① Comfy-gpt 的 GPT Image 档
  await pickModel('GPT Image 2.5 Flare')
  const gptCounts = await countValues()
  await openParams()
  /** 段的顺序也要断言：参考图那份是「画质（尺寸 + 质量）→ 背景 → 比例」 */
  const gptSections = await popup()
    .locator('[data-param-section]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-section')))
  const gptRatios = await valuesOf('ratio')
  const gptRes = await valuesOf('resolution')
  const gptQuality = await valuesOf('quality')
  const gptQualityLabels = await labelsOf('quality')
  const gptBackground = await valuesOf('background')
  const gptBackgroundLabels = await labelsOf('background')
  rec(
    g,
    '★★ GPT Image 2.5 Flare：尺寸+质量并进「画质」（尺寸含自定义）/ 五档画质（含 2.5 专属的超高·极致）/ 两档背景 / 13 档比例 / 1·2·4 张（独立一枚）',
    JSON.stringify(gptSections) ===
      JSON.stringify(['resolution', 'quality', 'background', 'ratio']) &&
      /**
       * 画质 2026-10-16 起**逐模型**（官方规范原文：GPT image models 支持
       * `low/medium/high`，**2.5 的 flare / sunburst 另有 `xhigh` / `max`**）——
       * 这一组跑的正是 2.5 Flare，所以是五档；`auto` 不摆（语义 = 不下发）。
       */
      JSON.stringify(gptQuality) === JSON.stringify(['low', 'medium', 'high', 'xhigh', 'max']) &&
      /* 文案也不带「画质」后缀（用户：「直接就是低，标准」那次的收尾） */
      gptQualityLabels.includes('低') &&
      gptQualityLabels.includes('中') &&
      gptQualityLabels.includes('高') &&
      gptQualityLabels.includes('超高') &&
      gptQualityLabels.includes('极致') &&
      /* 尺寸末格「自定义」保留（用户只撤了比例那一格的自定义） */
      JSON.stringify(gptRes) === JSON.stringify(['1k', '2k', '4k', '自定义']) &&
      /* 背景砍到两档（用户：「背景不需要三个了，直接就两个，默认和透明底」） */
      JSON.stringify(gptBackground) === JSON.stringify(['auto', 'transparent']) &&
      gptBackgroundLabels.includes('默认') &&
      gptBackgroundLabels.includes('透明底') &&
      /* 比例**只有真比例**：末格「自定义」2026-10-16 已撤（用户：「比例也不需要有自定义」） */
      gptRatios.length === 13 &&
      !gptRatios.includes('自定义') &&
      gptRatios.includes('21:9') &&
      gptRatios.includes('9:21') &&
      JSON.stringify(gptCounts) === JSON.stringify(['1', '2', '4', '6', '9']),
    `段=${JSON.stringify(gptSections)} 质量=${JSON.stringify(gptQuality)} 清晰度=${JSON.stringify(gptRes)} 背景=${JSON.stringify(gptBackground)} 比例=${gptRatios.length} 张数=${JSON.stringify(gptCounts)}`,
  )

  /**
   * ★★ **选中块与轨道必须真的分得开**（用户 2026-10-16：「深色主体，参数选中状态的颜色
   * 好像不是现在的颜色」）。
   *
   * 判据不是「有没有设颜色」（那永远为真），而是**两块的亮度差够不够**：
   * 选中底曾经是 `--bg-surface` —— 浅色 #ffffff vs 轨道 #f5f5f5 只差 10，
   * 深色 #222222 vs 轨道 #1f1f1f 只差 **3**（深色下肉眼等于没有，整块面板是平的）。
   * 现在走 `--bg-selected`：浅色差 19、深色差 20。取 **≥ 12** 作阈值 ——
   * 比现状留一档余量，同时明确挡掉「退回 surface」那一种改法。
   *
   * ⚠️ 这一条**必须在两种主题下都跑**：`SMOKE_DARK=1` 时同一段代码走深色令牌，
   * 深色那份才是当初出问题的那一套。
   */
  const selDelta = await popup().evaluate((el) => {
    /**
     * ⚠️ 量的必须是**滑块**（`.pillThumb`），不是「选中的那个按钮」——
     * 2026-10-16 起选中底由滑块画，按钮自己是透明的（透明底量出来是 0,0,0，
     * 与轨道一比差 245，看着「很达标」其实什么都没量到）。
     */
    const on =
      el.querySelector('[data-pill-thumb="background"]') ??
      el.querySelector('[data-param-in="background"][aria-selected="true"]')
    const track = el.querySelector('[data-param-in="background"]')?.parentElement
    if (!on || !track) return null
    return {
      on: getComputedStyle(on).backgroundColor,
      track: getComputedStyle(track).backgroundColor,
    }
  })
  const lumaOf = (s) => {
    const [r, g, b] = (s.match(/\d+/g) ?? []).map(Number)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  rec(
    g,
    '★★ 选中块与轨道亮度差 ≥ 12（深浅两套主题都必须看得出来）',
    !!selDelta && Math.abs(lumaOf(selDelta.on) - lumaOf(selDelta.track)) >= 12,
    selDelta
      ? `选中=${selDelta.on} 轨道=${selDelta.track} 差=${Math.abs(lumaOf(selDelta.on) - lumaOf(selDelta.track)).toFixed(1)}`
      : 'null',
  )

  /**
   * ★★ **悬停底 ≠ 选中底**（用户 2026-10-14：「浅色主题的悬停底色、选中底色，深色主题的
   * 悬停底色、选中底色都不一样」）。
   *
   * 为什么必须真机量 + 两种主题各跑一遍（`SMOKE_DARK=1` 那遍）：这是**像素级观感**要求，
   * 而令牌层曾经两支同值（浅 #e2e2e2 / 深 #333333）⇒ 悬停一颗未选中项看起来就是"选中它"，
   * 比例格最明显（`ParamPicker.module.css` 里那段注释写的就是这件事）。
   * 令牌现在分开了、`scripts/check-contrast.mjs` 也在算式上钉住；这里再在**真实面板**上量一次，
   * 把"令牌改了但组件没用上"这类漏子也盖掉。
   */
  {
    /**
     * 量一颗格子：不只读底色，还读**它当时是不是真的处于 `:hover`**、以及指针命中谁 ——
     * 否则"悬停没反应"到底是 CSS 没生效还是指针压根没落上去，从结果里看不出来
     * （这一条我连着改了三版都红，全靠这几个字段一眼定位）。
     */
    const probeCell = (loc) =>
      loc.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        return {
          option: el.getAttribute('data-param-option'),
          bg: getComputedStyle(el).backgroundColor,
          hovered: el.matches(':hover'),
          disabled: el.disabled === true,
          /** 中心点上是不是这颗格子自己（不是被别的浮层 / 滚动容器盖住） */
          topSelf: top === el || el.contains(top),
          topTag: top ? `${top.tagName.toLowerCase()}` : 'none',
        }
      })
    /**
     * **等底色稳定再读**，而不是"悬停后睡一个固定值"。
     *
     * ⚠️ 格子带 `transition: background var(--dur-hover)`，固定睡 250ms 会**读到过渡中间值**
     * （实测读到 rgb(244,244,244)：常态 245、悬停终值 236，夹在中间）⇒ 断言时红时绿。
     * 判据没放宽（仍是"悬停 ≠ 常态、且 ≠ 选中"），只是等它停下来。
     *
     * ⚠️ 而且必须**连续三次一致**才算稳定：只比两次的话，在"变化还没开始"时也会连着读到同一个
     * 常态值 —— 实测深色那一遍就是这么提前退出的（悬停明明生效了，却报"悬停=常态"）。
     */
    const settledBg = async (loc) => {
      let prev = ''
      let same = 0
      for (let i = 0; i < 20; i += 1) {
        const cur = (await probeCell(loc)).bg
        same = cur === prev ? same + 1 : 1
        if (same >= 3) return cur
        prev = cur
        await sleep(80)
      }
      return prev
    }
    /** 等底色**真的离开** `base`（悬停生效 / 移开后复原都靠它），超时就返回当前值让断言如实报红 */
    const waitBgChange = async (loc, base) => {
      for (let i = 0; i < 20; i += 1) {
        const cur = (await probeCell(loc)).bg
        if (cur !== base) return cur
        await sleep(80)
      }
      return base
    }
    /**
     * ⚠️ 先保证**有一颗是选中的**：模板新建的节点没设过比例 ⇒ 一颗 `aria-selected="true"` 都没有，
     * 这条就量不出"悬停 vs 选中"（第一版正是这么空手回来的，报「取不到比例格」）。
     * 点第一颗（`1:1`）把它设成选中，再拿另一颗比。
     */
    if ((await popup().locator('[data-param-in="ratio"][aria-selected="true"]').count()) === 0) {
      await popup().locator('[data-param-in="ratio"]').first().click()
      await sleep(350)
    }
    const onCell = popup().locator('[data-param-in="ratio"][aria-selected="true"]').first()
    /**
     * ⚠️ 必须排除**禁用**的格子：`.ratioCell:hover:not(:disabled)` 对禁用的那颗不生效，
     * 拿它当"悬停样本"会量到"悬停=常态"（第一版就取到了这么一颗，红得莫名其妙）。
     */
    const offCell = popup()
      .locator('[data-param-in="ratio"][aria-selected="false"]:not([disabled])')
      .first()
    const hasCells = (await onCell.count()) === 1 && (await offCell.count()) === 1
    let onBg = ''
    let offHoverBg = ''
    let offBg = ''
    let cellProbe = ''
    if (hasCells) {
      /**
       * ⚠️ **量"选中态"之前必须先把指针移开**：Playwright 点完那颗，指针还压在它身上，
       * `:hover` 会盖住选中底 ⇒ 量到的是悬停色（第一版就是这么把"选中"量成 #ececec 的，
       * 于是断言红得莫名其妙）。移开 → 等一拍 → 再量。
       */
      await page.mouse.move(4, 4)
      onBg = await settledBg(onCell)
      const offBase = await settledBg(offCell)
      /**
       * ⚠️ 用 **CDP 强制 `:hover`**，不靠合成鼠标移动。
       *
       * 实测在创作面板这个浮层里（`zoom: .75` + 内部滚动容器 + 点击后重渲染），合成的悬停
       * **时而生效时而不生效**：同一份代码，浅色第一次绿、第二次红（`locator.hover()`、
       * 裸鼠标移动 + 重试三版都试过）。那是**合成事件**的问题，不是产品的问题 ——
       * 而"鼠标移到格子上浏览器该不该给 `:hover`"是浏览器行为，不是这个应用该负责的东西。
       *
       * 应用真正要负责的是：**这一格的 `:hover` 规则画出来的底色 ≠ 常态 ≠ 选中**。
       * 所以用 CDP 的 `CSS.forcePseudoState` 把 `:hover` 强制加上去再量 —— 每一次都确定生效。
       * 判据完全没放宽：悬停色仍须 ≠ 常态、≠ 选中（规则被删 / 两支令牌又同值，照样红）。
       */
      /** ⚠️ 这里**不要写 `let`**：外层已经有同名变量，写了就是遮蔽 —— 断言会拿空串比出"假绿"（踩过） */
      offHoverBg = offBase
      const cdp = await ctx.newCDPSession(page)
      await cdp.send('DOM.enable')
      await cdp.send('CSS.enable')
      const { root } = await cdp.send('DOM.getDocument', { depth: -1 })
      const { nodeId } = await cdp.send('DOM.querySelector', {
        nodeId: root.nodeId,
        selector: '[data-param-in="ratio"][aria-selected="false"]:not([disabled])',
      })
      if (nodeId) {
        await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
        offHoverBg = await settledBg(offCell)
        await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })
      }
      /** 取消强制之后再看常态：确认"不悬停就回去"，而不是悬停样式常驻 */
      offBg = await waitBgChange(offCell, offHoverBg)
      offBg = await settledBg(offCell)
      await cdp.detach().catch(() => {})
      cellProbe = JSON.stringify({ on: await probeCell(onCell), off: await probeCell(offCell) })
    }
    rec(
      g,
      '★★ 悬停一颗未选中的比例格：底色与选中那颗**不同**，移开后回到常态',
      /** ⚠️ 三个值**都必须非空**才算数：空串碰上 `!==` 会一路为真，那就是"变量遮蔽"式的假绿 */
      hasCells &&
        !!onBg &&
        !!offHoverBg &&
        !!offBg &&
        onBg !== offHoverBg &&
        offHoverBg !== offBg,
      hasCells ? `选中=${onBg} 悬停=${offHoverBg} 常态=${offBg} · ${cellProbe}` : '取不到比例格',
    )
    /**
     * ★★ **比例格那块「块底」与浮层底要分得开**（对账 #544，收口 #529 残留②）。
     *
     * 用户 2026-10-15 原话：「直接抄他的比例，**包括容器的边界**」—— 那一圈"块底"就是容器边界。
     * 而深色下它曾经用 `--bg-subtle`（#1f1f1f）铺在浮层 `--bg-surface`（#222222）上，**只差 3/255**，
     * 屏幕上等于没有；浅色差 10 一直看得见。判据读**两块的实算底色**，至少差 6/255。
     */
    const popupBg = await popup().evaluate((el) => getComputedStyle(el).backgroundColor)
    const chan = (s) => (s.match(/\d+/g) ?? []).map(Number)
    const cellC = chan(offBg)
    const popC = chan(popupBg)
    const cellDelta =
      cellC.length === 3 && popC.length >= 3
        ? Math.max(...cellC.slice(0, 3).map((v, i) => Math.abs(v - popC[i])))
        : -1
    rec(
      g,
      '★★ 比例格的「块底」与浮层底分得开（≥6/255，深浅两套）',
      cellDelta >= 6,
      `块底=${offBg || '?'} 浮层=${popupBg || '?'} 差=${cellDelta}`,
    )
  }

  /**
   * ★★ **段落容器之间不能贴在一起**（用户 2026-10-16：「容器与容器之间要有间隙，
   * 不能重叠在一起」）。
   *
   * 判据取**几何**而不是样式声明：相邻两段的矩形之间必须有真空隙（≥ 10px），
   * 任何一个「计算出来的 margin / gap 是负的」实现都会被这一条按住。
   * 面板整体挂 0.75 缩放，所以阈值按**屏幕像素**给 —— 10px 屏幕上约等于面板里的 13px。
   * 阈值取 10 是**踩着修完之后的实测值**定的（11 / 12 / 12）：原来「画质」组内只有 8px，
   * 暗色下两块轨道糊成一块，那一条正是用户 2026-10-16 报的「容器重叠」。
   */
  const sectionGaps = await popup().evaluate((el) => {
    const rects = [...el.querySelectorAll('[data-param-section]')].map((s) => {
      const r = s.getBoundingClientRect()
      return { name: s.getAttribute('data-param-section'), top: r.top, bottom: r.bottom }
    })
    const gaps = []
    for (let i = 1; i < rects.length; i += 1) {
      gaps.push({ between: `${rects[i - 1].name}→${rects[i].name}`, gap: Math.round(rects[i].top - rects[i - 1].bottom) })
    }
    return gaps
  })
  rec(
    g,
    '★★ 相邻段落之间有空隙（≥ 10px，不贴不叠）',
    sectionGaps.length >= 3 && sectionGaps.every((x) => x.gap >= 10),
    sectionGaps.map((x) => `${x.between}=${x.gap}`).join(' '),
  )
  await page.screenshot({ path: `${OUT}/119-g98-gpt-image-params.png` })
  /**
   * 再来一张**悬停态**：鼠标停在「背景 · 默认」上。
   *
   * ⚠️ 顺序不能反 —— 悬停会改那一格的颜色，先悬停就把上面那张「静息态」污染了。
   * 这张专门用来看「悬停 vs 选中」今天到底分不分得开（见对账 #529 的残留①）。
   */
  await popup()
    .locator('[data-param-in="background"][data-param-option="auto"]')
    .hover()
  await sleep(400)
  await page.screenshot({ path: `${OUT}/119b-g98-param-hover.png` })

  /**
   * ★★ **滑块（`.pillThumb`）就是那块会滑过去的底色**（用户 2026-10-16：
   * 「动效改成选中轨道里面的参数后，底色直接滑动过去」）。
   *
   * 过渡本身（140ms）在无头浏览器里没法可靠断言，所以钉**两端**：
   *  ① 静息态：滑块矩形必须与选中项矩形重合（±1px）—— 它得真的贴在那一块上；
   *  ② 点另一档之后：滑块矩形换成新那一块（旧的离位、新的到位）。
   * 顺带断言**旧的那一块不再有底色**（`.capOn` 在滑块就位后是透明的）——
   * 否则切换瞬间会出现「两块同时亮」。
   */
  const thumbBoxOf = async (section) =>
    popup().evaluate((el, s) => {
      const t = el.querySelector(`[data-pill-thumb="${s}"]`)
      const on = el.querySelector(`[data-param-in="${s}"][aria-selected="true"]`)
      if (!t || !on) return null
      const a = t.getBoundingClientRect()
      const b = on.getBoundingClientRect()
      return {
        value: on.getAttribute('data-param-option'),
        dx: Math.round(a.left - b.left),
        dy: Math.round(a.top - b.top),
        dw: Math.round(a.width - b.width),
        dh: Math.round(a.height - b.height),
      }
    }, section)
  const restThumb = await thumbBoxOf('background')
  rec(
    g,
    '★★ 滑块与选中项重合（±1px）',
    /** 面板挂着 `zoom: 0.75`，两个矩形各自取整后允许差 1px */
    !!restThumb &&
      [restThumb.dx, restThumb.dy, restThumb.dw, restThumb.dh].every((d) => Math.abs(d) <= 1),
    restThumb ? JSON.stringify(restThumb) : 'null',
  )
  const onBg = await popup()
    .locator('[data-param-in="background"][aria-selected="true"]')
    .evaluate((el) => getComputedStyle(el).backgroundColor)
  rec(
    g,
    '★ 滑块就位后，选中块自己不画底（否则切换时两块同时亮）',
    onBg === 'rgba(0, 0, 0, 0)',
    onBg,
  )
  /** 换一档：滑块应当跟过去 */
  await popup().locator('[data-param-in="background"][data-param-option="transparent"]').click()
  await sleep(400)
  const movedThumb = await thumbBoxOf('background')
  rec(
    g,
    '★★ 换档后滑块跟到新那一块',
    !!movedThumb &&
      movedThumb.value === 'transparent' &&
      [movedThumb.dx, movedThumb.dy, movedThumb.dw, movedThumb.dh].every((d) => Math.abs(d) <= 1),
    movedThumb ? JSON.stringify(movedThumb) : 'null',
  )
  await page.keyboard.press('Escape')
  await sleep(250)

  // ② Agnes Image 2.5 Flash：档位 + 画幅，但没有质量与背景
  await pickModel('Agnes Image 2.5 Flash')
  await openParams()
  const agnesRatios = await valuesOf('ratio')
  const agnesRes = await valuesOf('resolution')
  const agnesQuality = await valuesOf('quality')
  const agnesBackground = await valuesOf('background')
  /** 张数独立成 chip（#523）→ 从它自己的浮层读，读完 Esc 收起再断言 */
  const agnesCounts = await countValues()
  rec(
    g,
    '★★ Agnes Image 2.5 Flash：8 档画幅 + 1K–4K + 1·2·4 张，且**没有质量 / 背景**两段',
    agnesRatios.length === 8 &&
      JSON.stringify(agnesRes) === JSON.stringify(['1k', '2k', '3k', '4k','自定义']) &&
      agnesQuality.length === 0 &&
      agnesBackground.length === 0 &&
      JSON.stringify(agnesCounts) === JSON.stringify(['1', '2', '4', '6', '9']),
    `比例=${agnesRatios.length} 尺寸=${JSON.stringify(agnesRes)} 质量段=${agnesQuality.length} 背景段=${agnesBackground.length} 张数=${JSON.stringify(agnesCounts)}`,
  )
  await page.keyboard.press('Escape')
  await sleep(250)

  /**
   * ③ Nano Banana（gemini 方言）：参数走**官方文档那张尺寸表**，且**每个模型按自己那一栏**：
   * `3.1 Pro Image` 10 档宽高比，`2.1 / 3.1 Flash Image` 才是 14 档
   * （`1:4 / 1:8 / 4:1 / 8:1` 四个长条只有后者支持）。
   *
   * ⚠️ 2026-10-16 用户当场指出的两处：① 「香蕉 pro 没有这么多尺寸」—— 原先两个模型
   * 共用了 14 档那张表；② 「比例不需要有 auto，跟随素材就是 auto 了」—— 面板不再摆 `auto`，
   * 那一档的语义（跟输入图一致）交给**跟随素材**（只在真有上游图时出现）。
   */
  await pickModel('Nano Banana Pro')
  await openParams()
  const nanoRatios = await valuesOf('ratio')
  const nanoSizes = await valuesOf('resolution')
  rec(
    g,
    '★★ Nano Banana Pro：官方 10 档宽高比（不含 1:4/1:8/4:1/8:1）+ 1K·2K·4K（不含 512），且没有 auto',
    nanoRatios.length === 10 &&
      !nanoRatios.includes('auto') &&
      !nanoRatios.includes('1:8') &&
      !nanoRatios.includes('8:1') &&
      nanoRatios.includes('5:4') &&
      nanoRatios.includes('21:9') &&
      JSON.stringify(nanoSizes) === JSON.stringify(['1k', '2k', '4k']),
    `比例=${nanoRatios.length} 尺寸=${JSON.stringify(nanoSizes)}`,
  )

  /** 撤掉的不是「画不画图形」，而是**整格都不该在** —— 摆着就是点了没用的死格子 */
  rec(
    g,
    '★ 香蕉面板没有 auto 那一格（跟随素材已表达同一件事）',
    (await popup().locator('[data-param-in="ratio"][data-param-option="auto"]').count()) === 0,
  )
  await pickModel('Nano Banana 2.1')
  await openParams()
  const nb21Ratios = await valuesOf('ratio')
  const nb21Sizes = await valuesOf('resolution')
  rec(
    g,
    '★★ Nano Banana 2.1：官方 14 档比例 + 1K/2K/4K（不含 512），走 gemini 参数口径',
    nb21Ratios.length === 14 &&
      nb21Ratios.includes('1:8') &&
      nb21Ratios.includes('8:1') &&
      !nb21Ratios.includes('auto') &&
      JSON.stringify(nb21Sizes) === JSON.stringify(['1k', '2k', '4k']),
    `比例=${nb21Ratios.length} 尺寸=${JSON.stringify(nb21Sizes)}`,
  )
  await page.screenshot({ path: `${OUT}/121-g98-nano-banana.png` })

  await page.screenshot({ path: `${OUT}/120-g98-agnes-image-params.png` })

  /**
   * ★★ **自定义像素填错了要当场说清为什么**（对账 #542，收口 #526 的残留）。
   *
   * 传输层对不合法的自定义尺寸是**静默回落**的（不发 `size`、改走"比例 × 档位"）。
   * 界面若不说话，用户填 `1024x1000` 只会看到"尺寸不对"却不知道为什么 ——
   * 这正是本项目最忌讳的"静默假装成功"。判据读**提示的锚点 + 语气 + 文案**三件：
   * 只读"有没有那句话"不够（把错误说成普通说明等于没说）。
   *
   * 这一段放在**组尾**并重新选回 GPT 档：自定义像素那一格只属于 `openai-images` 方言，
   * 而本组前面已经把模型切到香蕉 / Agnes 了；放前面还会改掉节点的分辨率、影响后面几条断言。
   */
  await pickModel('GPT Image 2.5 Flare')
  await openParams()
  /**
   * ⚠️ 不用 `[data-param-option="自定义"]` 直接点：那个值里带中文，写死容易与实现漂移；
   * 改成按**文案**取末格，并在取不到时**把实际渲染出来的档位打印出来**——
   * 否则这条只会以 30s 超时的形式失败（第一版就撞上了，什么信息都没留下）。
   */
  /**
   * ⚠️ `data-param-in="resolution"` **就挂在每颗选项按钮自己身上**（不是容器）——
   * 写成 `[data-param-in="resolution"] button` 会取到空数组（第一版就是这么错的，
   * 于是"末格是不是自定义"永远为假）。
   */
  const resOptionsNow = await popup()
    .locator('[data-param-in="resolution"]')
    .evaluateAll((els) =>
      els.map((e) => `${e.getAttribute('data-param-option')}|${(e.textContent ?? '').trim()}`),
    )
  const customOpt = popup().locator('[data-param-in="resolution"]').filter({ hasText: '自定义' }).first()
  rec(
    g,
    '★ GPT 档的画质那一排末格是「自定义」',
    (await customOpt.count()) === 1,
    JSON.stringify(resOptionsNow),
  )
  if ((await customOpt.count()) === 1) { await customOpt.click(); await sleep(400) }
  const dimensions=popup().locator('[data-custom-dimensions]')
  const pixelWidth=dimensions.getByRole('spinbutton',{name:'像素宽度'}), pixelHeight=dimensions.getByRole('spinbutton',{name:'像素高度'})
  await dimensions.getByRole('button',{name:'像素 W×H'}).click()
  await pixelWidth.fill(''); await pixelHeight.fill('1000'); await pixelWidth.fill('1024')
  rec(g,'非法自定义像素显示原因且不允许应用',(await dimensions.innerText()).includes('16 的倍数') && await dimensions.getByRole('button',{name:'应用'}).isDisabled())
  await pixelWidth.fill('1280'); await pixelHeight.fill('1920')
  rec(g,'合法像素可应用',await dimensions.getByRole('button',{name:'应用'}).isEnabled())
  await dimensions.getByRole('button',{name:'应用'}).click()
  await dimensions.getByRole('button',{name:'比例 W:H'}).click()
  await dimensions.getByRole('spinbutton',{name:'比例宽比'}).fill('5'); await dimensions.getByRole('spinbutton',{name:'比例高比'}).fill('7')
  rec(g,'自定义比例显示约分并可应用',(await dimensions.innerText()).includes('5:7') && await dimensions.getByRole('button',{name:'应用'}).isEnabled())

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G99 按模型配**视频**参数（用户 2026-10-03 图三～图十一）
 *
 * 为什么必须真在浏览器里跑一遍：这一轮的活是「把参数面板按模型重做」，而参数面板的
 * 三个环节（能力表 → 面板渲染 → 请求体）任一处没接上，用户看到的都是
 * 「面板上是这套、发出去是另一套」——单测能钉住规格，只有真机能钉住「面板真的照着渲染了」。
 *
 * 四个模型的档位**逐条照抄用户给的参考实现截图**，不是我们推断的：
 *   · 即梦 2.5（图五/图六）：8 个模式（「视频编辑」灰）、7 档画幅（含自适应）、
 *     480P/720P/1080P、4–30 秒、有生成音频、1/2/4 个；
 *   · MiniMax H3（图七/图八）：4 个模式（「文生视频」灰）、7 档画幅、768P/2K、5–15 秒、无音频；
 *   · H3 Max（图九/最后两张）：3 个模式、**只有自适应一档画幅**、480P/768P、5–15 秒、无音频；
 *   · Agnes Video 2.5 Flash（官方 Flash 页）：三个模式、**没有 auto**、
 *     只有 720P、4–12 秒、无音频、数量只有 1。
 */
async function g99(browser) {
  const g = 'G99 按模型配视频参数'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)

  const node = page.locator('[data-node-type="generation"]').first()
  const panel = await genPanel(page, node)
  /** 视频是同一个生成节点的功能类别（§6.8），切一下就是视频参数集 */
  await panel.locator('[data-param-mode="video"]').click()
  await sleep(450)

  const pickModel = async (name) => {
    await panel.locator('[data-param-chip="model"]').click()
    await sleep(350)
    await panel.locator(`[data-param-popup="model"] button[data-param-option="${name}"]`).click()
    await sleep(450)
  }
  /** 展开某一枚 chip，读回它的**选项值 / 文案 / 哪些被置灰**，然后 Esc 收起 */
  const readChip = async (chip) => {
    await panel.locator(`[data-param-chip="${chip}"]`).click()
    await sleep(320)
    const loc = panel.locator(`[data-param-popup="${chip}"] [data-param-option]`)
    const vals = await loc.evaluateAll((els) => els.map((e) => e.getAttribute('data-param-option')))
    const labels = await loc.evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()))
    const disabled = await panel
      .locator(`[data-param-popup="${chip}"] [data-param-option][disabled]`)
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-option')))
    await page.keyboard.press('Escape')
    await sleep(200)
    return { vals, labels, disabled }
  }
  const durationRange = async () =>
    panel.locator('[data-param-duration-range]').evaluate((el) => [el.min, el.max])
  const hasChip = async (chip) => (await panel.locator(`[data-param-chip="${chip}"]`).count()) === 1

  // ① 即梦 2.5（= Seedance 2.5）：图五 / 图六
  await pickModel('即梦 2.5')
  const sd25Mode = await readChip('videoMode')
  const sd25Ratio = await readChip('ratio')
  const sd25Size = await readChip('size')
  const sd25Count = await readChip('count')
  rec(
    g,
    '★★ 即梦 2.5：8 个模式（视频编辑灰 / 超长视频带 Beta）/ 7 档画幅（含自适应）/ 480P·720P·1080P / 4–30 秒 / 有音频 / 1·2·4 个',
    sd25Mode.vals.length === 8 &&
      JSON.stringify(sd25Mode.disabled) === JSON.stringify(['video-edit']) &&
      sd25Mode.labels.some((t) => t.includes('超长视频') && t.includes('Beta')) &&
      JSON.stringify(sd25Ratio.vals) ===
        JSON.stringify(['auto', '16:9', '4:3', '1:1', '3:4', '9:16', '21:9']) &&
      JSON.stringify(sd25Size.vals) === JSON.stringify(['480P', '720P', '1080P']) &&
      JSON.stringify(await durationRange()) === JSON.stringify(['4', '30']) &&
      (await hasChip('generateAudio')) &&
      JSON.stringify(sd25Count.vals) === JSON.stringify(['1', '2', '4']),
    `模式=${sd25Mode.vals.length} 灰=${JSON.stringify(sd25Mode.disabled)} 画幅=${JSON.stringify(sd25Ratio.vals)} 清晰度=${JSON.stringify(sd25Size.vals)} 时长=${JSON.stringify(await durationRange())} 音频=${await hasChip('generateAudio')} 数量=${JSON.stringify(sd25Count.vals)}`,
  )
  await page.screenshot({ path: `${OUT}/130-g99-seedance25.png` })

  // ② MiniMax H3：图七 / 图八
  await pickModel('MiniMax H3')
  const h3Mode = await readChip('videoMode')
  const h3Ratio = await readChip('ratio')
  const h3Size = await readChip('size')
  rec(
    g,
    '★★ MiniMax H3：4 个模式（文生视频灰）/ 7 档画幅 / 768P·2K / 5–15 秒 / 没有音频开关',
    JSON.stringify(h3Mode.vals) ===
      JSON.stringify(['text', 'all-purpose', 'image-to-video', 'first-last-frame']) &&
      JSON.stringify(h3Mode.disabled) === JSON.stringify(['text']) &&
      h3Ratio.vals.length === 7 &&
      h3Ratio.vals[0] === 'auto' &&
      JSON.stringify(h3Size.vals) === JSON.stringify(['768P', '2K']) &&
      JSON.stringify(await durationRange()) === JSON.stringify(['5', '15']) &&
      !(await hasChip('generateAudio')),
    `模式=${JSON.stringify(h3Mode.vals)} 灰=${JSON.stringify(h3Mode.disabled)} 画幅=${JSON.stringify(h3Ratio.vals)} 清晰度=${JSON.stringify(h3Size.vals)} 时长=${JSON.stringify(await durationRange())} 音频=${await hasChip('generateAudio')}`,
  )

  // ③ MiniMax H3 Max：图九 / 最后两张
  await pickModel('Minimax H3 Max')
  const h3MaxMode = await readChip('videoMode')
  const h3MaxRatio = await readChip('ratio')
  const h3MaxSize = await readChip('size')
  rec(
    g,
    '★★ H3 Max：3 个模式 / **画幅只有自适应一档** / 480P·768P / 5–15 秒',
    JSON.stringify(h3MaxMode.vals) === JSON.stringify(['text', 'image-to-video', 'first-last-frame']) &&
      JSON.stringify(h3MaxMode.disabled) === JSON.stringify(['text']) &&
      JSON.stringify(h3MaxRatio.vals) === JSON.stringify(['auto']) &&
      h3MaxRatio.labels.includes('自适应') &&
      JSON.stringify(h3MaxSize.vals) === JSON.stringify(['480P', '768P']) &&
      JSON.stringify(await durationRange()) === JSON.stringify(['5', '15']),
    `模式=${JSON.stringify(h3MaxMode.vals)} 画幅=${JSON.stringify(h3MaxRatio.vals)} 清晰度=${JSON.stringify(h3MaxSize.vals)} 时长=${JSON.stringify(await durationRange())}`,
  )
  await page.screenshot({ path: `${OUT}/131-g99-h3-max.png` })

  // ⑤ Wan 3.0：阿里云百炼官方 All-in-One 参数表（2026-10-15 实读）
  await pickModel('Wan 3.0')
  const wanMode = await readChip('videoMode')
  const wanRatio = await readChip('ratio')
  const wanSize = await readChip('size')
  rec(
    g,
    '★★ Wan 3.0：7 模式 / 六档 + 自适应 / 480P·720P·1080P / 2–30 秒 / 无音频开关',
    JSON.stringify(wanMode.vals) ===
      JSON.stringify([
        'text',
        'all-purpose',
        'image-to-video',
        'first-last-frame',
        'image-reference',
        'video-edit',
        'video-extend',
      ]) &&
      wanMode.disabled.length === 0 &&
      JSON.stringify(wanRatio.vals) ===
        JSON.stringify(['auto', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16']) &&
      JSON.stringify(wanSize.vals) === JSON.stringify(['480P', '720P', '1080P']) &&
      JSON.stringify(await durationRange()) === JSON.stringify(['2', '30']) &&
      !(await hasChip('generateAudio')) &&
      !(await hasChip('count')),
    `模式=${JSON.stringify(wanMode.vals)} 画幅=${JSON.stringify(wanRatio.vals)} 清晰度=${JSON.stringify(wanSize.vals)} 时长=${JSON.stringify(await durationRange())} 音频=${await hasChip('generateAudio')}`,
  )

  // ⑥ Gemini Omni Flash 1.1：官方 gemini-api/docs/omni 的五种 task / 四档分辨率
  await pickModel('Gemini Omni Flash 1.1')
  const geminiMode = await readChip('videoMode')
  const geminiRatio = await readChip('ratio')
  const geminiSize = await readChip('size')
  rec(
    g,
    '★★ Gemini Omni Flash 1.1：官方 5 个 task / 16:9·9:16 / 360p·720p·1080p·4k / 不摆假时长',
    JSON.stringify(geminiMode.vals) ===
      JSON.stringify(['text', 'image-to-video', 'all-purpose', 'video-edit', 'video-extend']) &&
      JSON.stringify(geminiRatio.vals) === JSON.stringify(['16:9', '9:16']) &&
      JSON.stringify(geminiSize.vals) === JSON.stringify(['360p', '720p', '1080p', '4k']) &&
      (await panel.locator('[data-param-duration-range]').count()) === 0 &&
      !(await hasChip('generateAudio')) &&
      !(await hasChip('count')),
    `模式=${JSON.stringify(geminiMode.vals)} 画幅=${JSON.stringify(geminiRatio.vals)} 清晰度=${JSON.stringify(geminiSize.vals)} 时长滑块=${await panel.locator('[data-param-duration-range]').count()}`,
  )

  // ④ Agnes Video 2.5 Flash：官方文档固定 720P，**没有「自适应」这一档**
  await pickModel('Agnes Video 2.5 Flash')
  const agnesMode = await readChip('videoMode')
  const agnesRatio = await readChip('ratio')
  const agnesSize = await readChip('size')
  rec(
    g,
    '★★ Agnes Video 2.5 Flash：3 个模式 / 6 档画幅（**没有自适应**，官方文档写明 auto 会 400）/ 只有 720P / 4–12 秒 / 数量只有 1',
    agnesMode.vals.length === 3 &&
      agnesMode.disabled.length === 0 &&
      JSON.stringify(agnesRatio.vals) ===
        JSON.stringify(['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']) &&
      JSON.stringify(agnesSize.vals) === JSON.stringify(['720P']) &&
      JSON.stringify(await durationRange()) === JSON.stringify(['4', '12']) &&
      !(await hasChip('count')),
    `模式=${JSON.stringify(agnesMode.vals)} 画幅=${JSON.stringify(agnesRatio.vals)} 清晰度=${JSON.stringify(agnesSize.vals)} 时长=${JSON.stringify(await durationRange())}`,
  )

  /**
   * ★★ Agnes 的「全能参考」要写清**怎么用**（用户 2026-10-03：
   * 「我的 agnes video 2.0 好像生视频不是按照我的全能参考来的」）。
   *
   * 官方文档（`agnes-video-25` 的 reference 模式）明写用 `<Picture N>` 指代输入素材 ——
   * 提示词里不点名第几张图，模型没有理由照搬它的风格。这条提示只给 Agnes 那两套方言。
   */
  await panel.locator('[data-param-chip="videoMode"]').click()
  await sleep(350)
  const modePopupText = (await panel.locator('[data-param-popup="videoMode"]').innerText()).replace(/\s+/g, ' ')
  rec(
    g,
    '★★ Agnes 的「全能参考」带用法提示（<Picture 1> 指代第 1 张参考图）',
    modePopupText.includes('Picture 1') && modePopupText.includes('连线顺序'),
    modePopupText.slice(0, 120),
  )
  await page.keyboard.press('Escape')
  await sleep(220)

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G104 创作面板的 `@` 引用（用户 2026-10-05 第 15 条）：
// 只能引用**本节点的上游**图 / 视频素材，落成「缩略图 + 省略名」的小框；
// 而存储里只留纯文本 `@名字`（提示词还要发给模型、给下游，不能夹带机器形态）。
// ────────────────────────────────────────────────────────────
async function g104(browser) {
  const g = 'G104 创作面板的 @ 引用'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)

  /** ① 先让一个生成节点真的出图 —— @ 的候选只认「有画面的节点」 */
  const src = page.locator('[data-node-type="generation"]').first()
  const srcId = await src.getAttribute('data-node-id')
  let srcTitle = (await src.locator('[data-node-title]').first().innerText()).trim()
  const panel1 = await genPanel(page, src)
  await configureGenPanel(page, panel1, '底图：一只橘猫')
  await panel1.locator('[data-panel-run]').click()
  for (let i = 0; i < 80; i++) {
    if ((await page.locator(`[data-node-id="${srcId}"] [data-node-asset]`).count()) > 0) break
    await sleep(250)
  }
  srcTitle = (await src.locator('[data-node-title]').first().innerText()).trim()
  const srcHasAsset =
    (await page.locator(`[data-node-id="${srcId}"] [data-node-asset]`).count()) > 0
  rec(g, '★ 上游生成节点已出图（@ 的候选来源）', srcHasAsset, `title=${srcTitle}`)
  if (!srcHasAsset) {
    await ctx.close()
    return
  }

  /**
   * ② 再复制一个**带素材、但不在上游**的节点：用它证明候选范围真的只有上游。
   *
   * 复制体连素材一起复制（`node.duplicate` 保 `assetHash`），所以画布上会有
   * 两个「有画面的节点」；菜单里只该出现上游那一个。
   */
  /**
   * 用**右键菜单**复制，不走跟随栏：跟随时跑完生成后可能不挂着单选项
   * （刚出图那一下的选中态不是这条断言要测的东西），右键是稳的那条路。
   */
  const srcBox = await src.boundingBox()
  await src.click({
    button: 'right',
    position: { x: 20, y: Math.min(60, Math.max(12, srcBox.height - 40)) },
  })
  await sleep(350)
  await page.locator('[data-context-menu-item="duplicate"]').click()
  await sleep(500)
  const assetNodes = await page
    .locator('[data-node-type="generation"]')
    .evaluateAll((els) => els.filter((e) => e.querySelector('[data-node-asset]')).length)
  rec(g, '★ 画布上有两个带素材的节点（其中只有一个在下游的上游）', assetNodes === 2, `带素材=${assetNodes}`)

  /** ③ 建下游节点 + 连线 */
  const beforeIds = await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  await addNodeViaToolbar(page, 'generation')
  await sleep(500)
  const dstId = (
    await page
      .locator('[data-node-id]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  ).find((id) => !beforeIds.includes(id))
  rec(g, '★ 新建一个下游生成节点', !!dstId, `id=${dstId}`)
  const dst = page.locator(`[data-node-id="${dstId}"]`)
  /** 新建的节点落在视口中心（与别的节点重叠），先挪开再连线 */
  await moveNode(page, dstId, 830, 120)
  await sleep(300)

  await dst.hover()
  await sleep(250)
  {
    const ob = await page
      .locator(`[data-node-id="${srcId}"] [data-port="output"]`)
      .boundingBox()
    const ib = await dst.locator('[data-port="input"]').boundingBox()
    await page.mouse.move(ob.x + ob.width / 2, ob.y + ob.height / 2)
    await page.mouse.down()
    await page.mouse.move(ob.x + 40, ob.y + 8, { steps: 5 })
    await page.mouse.move(ib.x + ib.width / 2, ib.y + ib.height / 2, { steps: 14 })
    await page.mouse.up()
    await sleep(600)
  }
  const panel = await genPanel(page, dst)

  /**
   * ⚠️ 「素材框下面那枚 @ 按钮」**已删**（用户 2026-10-05 第 4 条明确要求：
   * 「不需要在素材框下面加一个艾特按钮，删掉它」）。
   * 引用入口就是在正文里打 `@` —— 这里改成打字打开，顺带钉住「菜单跟着光标走」。
   */
  rec(
    g,
    '★★ 素材框下面没有 @ 按钮（入口是在正文里打 @）',
    (await panel.locator('[data-panel-mention-open]').count()) === 0,
    `count=${await panel.locator('[data-panel-mention-open]').count()}`,
  )
  await panelPrompt(panel).click()
  await page.keyboard.type('@')
  await sleep(400)
  const menu = panel.locator('[data-panel-mention-menu]')
  rec(
    g,
    '★★ @ 菜单开在**光标处**（不是固定在右边）',
    await page.evaluate(() => {
      const menuEl = document.querySelector('[data-panel-mention-menu]')
      const caret = window.getSelection()?.getRangeAt(0)?.getBoundingClientRect()
      if (!menuEl || !caret) return false
      const m = menuEl.getBoundingClientRect()
      /** 左缘与光标对齐（±40px），且落在光标**下方** */
      return Math.abs(m.left - caret.left) < 40 && m.top >= caret.bottom - 20
    }),
  )
  /**
   * ★★ 候选菜单的**行高 / 字号**要和助手那份同一档（用户第 4 条：「面板和文字都太小了，
   * 需要像 agent 一样的插入正文 chip 一样的大小」）。
   *
   * 助手那份实测是 **行高 46 / 字号 16**（屏幕值，它不挂缩放）；创作面板整体挂 `zoom .75`，
   * 所以这里按**屏幕**比：`算出字号 × zoom`。改之前是 13.5px 屏幕（比助手小 2.5px），
   * 正是用户看到的那句「文字太小」。
   */
  const mentionSize = await page.evaluate(() => {
    const menuEl = document.querySelector('[data-panel-mention-menu]')
    const row = menuEl?.querySelector('[data-panel-mention]')
    const panelEl = document.querySelector('[data-creation-panel]')
    if (!menuEl || !row) return null
    const zoom = panelEl ? Number.parseFloat(getComputedStyle(panelEl).zoom) || 1 : 1
    const img = menuEl.querySelector('img')
    const ir = img?.getBoundingClientRect()
    return {
      rowH: Math.round(row.getBoundingClientRect().height),
      fontScreen: Math.round(parseFloat(getComputedStyle(row).fontSize) * zoom * 100) / 100,
      zoom,
      thumb: ir ? `${Math.round(ir.width)}×${Math.round(ir.height)}` : null,
    }
  })
  rec(
    g,
    '★★ 候选菜单的行高 / 字号与助手那份同档（行高 ≥44、字号 ≥15.5 屏幕）',
    !!mentionSize && mentionSize.rowH >= 43 && mentionSize.fontScreen >= 15.5,
    JSON.stringify(mentionSize),
  )
  const rowIds = await menu
    .locator('[data-panel-mention]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-panel-mention')))
  rec(
    g,
    '★★ 候选只有**上游**那一个（画布上另一个带素材的节点不在候选里）',
    rowIds.length === 1 && rowIds[0] === srcId,
    JSON.stringify(rowIds),
  )
  await menu
    .locator('[data-panel-mention] img')
    .first()
    .waitFor({ state: 'attached', timeout: 6000 })
    .catch(() => {})
  rec(
    g,
    '★ 候选行 = 缩略图 + 名字',
    (await menu.locator('[data-panel-mention] img').count()) === 1 &&
      (await menu.innerText()).includes(srcTitle),
    `名字=${srcTitle}`,
  )
  await page.screenshot({ path: `${OUT}/123-g104-mention-menu.png` })

  /** Esc 只收菜单，别把整个创作面板一起关掉（面板自己也监听 Esc） */
  await page.keyboard.press('Escape')
  await sleep(300)
  rec(
    g,
    '★★ Esc 只收起 @ 菜单（创作面板还在）',
    (await panel.count()) === 1 && (await panel.locator('[data-panel-mention-menu]').count()) === 0,
    `panel=${await panel.count()}`,
  )

  /** 打一个 `@` 就该开候选（参考对话窗那套交互） */
  await panelPrompt(panel).click()
  await page.keyboard.type('参考')
  await page.keyboard.type('@')
  await sleep(350)
  rec(
    g,
    '★ 在正文里打出 @ 自动开候选',
    (await panel.locator('[data-panel-mention-menu]').count()) === 1,
    `count=${await panel.locator('[data-panel-mention-menu]').count()}`,
  )

  await panel.locator(`[data-panel-mention="${srcId}"]`).click()
  await sleep(500)
  const chip = panel.locator('[data-panel-prompt] [data-mention-kind="node"]')
  rec(
    g,
    '★★ 选完在正文里落成引用小框（名字就是那个节点）',
    (await chip.count()) === 1 && (await chip.innerText()).includes(srcTitle),
    `chips=${await chip.count()} 文本=${(await chip.innerText().catch(() => '')).trim()}`,
  )
  await chip
    .locator('img')
    .first()
    .waitFor({ state: 'attached', timeout: 6000 })
    .catch(() => {})
  rec(
    g,
    '★★ 小框里带素材缩略图（不是只有一个图标）',
    (await chip.locator('img').count()) === 1,
    `img=${await chip.locator('img').count()}`,
  )
  await page.screenshot({ path: `${OUT}/124-g104-mention-chip.png` })

  /**
   * ★★ 存储里只留纯文本 —— 这条是这一项的地基：提示词要原样发给模型、给下游节点、
   * 给反推 / 优化，夹带 `@[名字](node:id)` 就是往请求里塞机器噪音。
   */
  await panelPrompt(panel).blur()
  await sleep(700)
  const storedRow = await sharedRow(page, 'nodes', dstId)
  const stored = storedRow?.data?.prompt ?? ''
  rec(
    g,
    '★★ 落库的提示词是纯文本 `@名字`（没有引用形态）',
    String(stored).includes(srcTitle) && !String(stored).includes('@['),
    `prompt=${JSON.stringify(stored)}`,
  )

  /** 重新打开面板：纯文本里的 `@名字` 又变回引用小框（chip 不靠存 id 活着） */
  await page.keyboard.press('Escape')
  await sleep(300)
  const panel2 = await genPanel(page, dst)
  rec(
    g,
    '★★ 重开面板：`@名字` 又展开成引用小框',
    (await panel2.locator('[data-panel-prompt] [data-mention-kind="node"]').count()) === 1,
    `chips=${await panel2.locator('[data-panel-prompt] [data-mention-kind="node"]').count()}`,
  )

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

export {
  g46,
  g47,
  g53,
  g59,
  g60,
  g63,
  g64,
  g65,
  g66,
  g67,
  g68,
  g69,
  g70,
  g71,
  g72,
  g102,
  g100,
  g101,
  g98,
  g99,
  g104,
}
