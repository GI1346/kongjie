import { existsSync, readFileSync } from 'node:fs'
import { BASE, OUT, rec, sleep, genPanel, panelPrompt, configureGenPanel, pickParam, sharedRows, sharedRow, sharedPut, sharedBulkPut, gotoProjects, gotoSettings, projectTemplateLibraryHidden, ensureSidebarOpen, panelRunBtn, createProject, configureMockChannel, newCtx, newDarkCtx, meanLuma, tokenValue, clickBlankCanvas } from './support.mjs'

// ────────────────────────────────────────────────────────────
// G61 暗色主题（§3.1 色彩）：三档轮转、真的变暗、刷新不回弹、画布 / 漫画剧都覆盖
// ────────────────────────────────────────────────────────────
async function g61(browser) {
  const g = 'G61 暗色主题'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  const themeAttr = () => page.evaluate(() => document.documentElement.dataset.theme ?? '')
  const settingAttr = () => page.evaluate(() => document.documentElement.dataset.themeSetting ?? '')

  await gotoProjects(page)
  await sleep(400)

  /*
   * 1) 没有已存选择时按**系统偏好**落地成一个具体档位（用户第 9 条去掉了
   *    「跟随系统」，所以这里必须是 light / dark 之一，不能再出现 system）。
   *    测试环境系统为亮色 → light。
   */
  rec(g, '★ 档位只有明 / 暗两档（不再出现「跟随系统」）', ['light', 'dark'].includes(await settingAttr()), await settingAttr())
  rec(g, '无已存选择时按系统偏好落地（系统亮色 → 浅色）', (await settingAttr()) === 'light', await settingAttr())
  const lumaLight = await meanLuma(page)
  rec(g, '★ 默认（系统亮色）下首页是亮的', lumaLight > 180, `平均亮度=${lumaLight.toFixed(1)}`)

  // 2) 点一下 → 深色。判据是像素，不是属性
  await page.locator('[data-theme-toggle]').click()
  await sleep(300)
  rec(g, '切换到深色后根元素带 data-theme=dark', (await themeAttr()) === 'dark', await themeAttr())
  const lumaDark = await meanLuma(page)
  rec(g, '★ 深色下整页真的变暗（像素）', lumaDark < 90, `平均亮度=${lumaDark.toFixed(1)}`)
  rec(
    g,
    '★ 明暗两档的亮度差足够大（不是只换个描边）',
    lumaLight - lumaDark > 80,
    `${lumaLight.toFixed(1)} → ${lumaDark.toFixed(1)}`,
  )

  // 3) token 确实被换掉了（辅助诊断；顺便钉住「不是靠 body 硬编码」）
  const bgDark = await tokenValue(page, '--bg-app')
  rec(g, '深色主题下 --bg-app 已被覆盖（不再是 #f7f7f5）', bgDark !== '' && bgDark !== '#f7f7f5', bgDark)
  await page.screenshot({ path: `${OUT}/78-g61-home-dark.png` })

  // 4) ★ 刷新后仍是深色：这是「首帧不闪白」那条内联脚本唯一能被外部观测到的证据。
  //    effect 里切主题的话，刷新后第一帧是亮的、随后才翻过来——单看属性看不出来。
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(300)
  rec(g, '★ 刷新后仍是深色（首帧脚本已落地，不回弹浅色）', (await themeAttr()) === 'dark', await themeAttr())
  const lumaAfterReload = await meanLuma(page)
  rec(g, '★ 刷新后画面仍是暗的', lumaAfterReload < 90, `平均亮度=${lumaAfterReload.toFixed(1)}`)

  // 5) 两档互切：深 → 浅 → 深。每一步都产生可见变化。
  await page.locator('[data-theme-toggle]').click()
  await sleep(250)
  rec(g, '深色再点一次是「浅色」', (await settingAttr()) === 'light', await settingAttr())
  const lumaExplicitLight = await meanLuma(page)
  rec(g, '显式选浅色时画面回到亮色', lumaExplicitLight > 180, `平均亮度=${lumaExplicitLight.toFixed(1)}`)
  await page.locator('[data-theme-toggle]').click()
  await sleep(250)
  rec(g, '★ 第三次点回到「深色」（两档往复，不经过第三档）', (await settingAttr()) === 'dark', await settingAttr())

  // 6) 主题要覆盖到工作台，而不只是首页
  //    当前已是深色（上一步刚切到深色），直接进画布
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(800)
  rec(g, '画布页顶栏也有主题切换', (await page.locator('[data-theme-toggle]').count()) === 1)
  const canvasLuma = await meanLuma(page)
  rec(g, '★ 画布页也是暗的（节点 / 面板 / 顶栏都被覆盖）', canvasLuma < 110, `平均亮度=${canvasLuma.toFixed(1)}`)
  /**
   * 读节点底色前**先等节点挂上**（2026-10-10 全量第六轮实测：机器同时跑开发壳时
   * 800ms 还不够，`[data-node-id]` 还没进 DOM ⇒ 读到空串，而单跑 17/17 是绿的）。
   *
   * 这条断言要证的是"**节点**底色跟主题走"，不是"节点出现得多快"（那是别的组的事）。
   * 等待只把"还没到"和"根本没有"分开：真不出现时下面照样红。
   */
  await page
    .locator('[data-node-id]')
    .first()
    .waitFor({ state: 'attached', timeout: 8000 })
    .catch(() => {})
  const nodeBg = await page.evaluate(() => {
    const el = document.querySelector('[data-node-id]')
    return el ? getComputedStyle(el).backgroundColor : ''
  })
  rec(g, '节点底色跟着变了（不是硬编码白）', nodeBg !== '' && nodeBg !== 'rgb(255, 255, 255)', nodeBg)
  /*
   * ★ 旧值迁移：老版本存过 'system'，它现在不是合法档位，必须被判为
   *   「没有有效选择」并按系统偏好落成一个具体档位——否则第三档会从旧数据里复活。
   */
  await page.evaluate(() => localStorage.setItem('flow:theme', 'system'))
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await sleep(400)
  const migrated = await settingAttr()
  rec(g, '★ 旧值 system 被迁移成具体档位（系统亮色 → light）', migrated === 'light', migrated)
  await page.screenshot({ path: `${OUT}/79-g61-canvas-dark.png` })

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

async function g62(browser) {
  const g = 'G62 深色可读性'
  const ctx = await newDarkCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await sleep(500)

  // 1) 首帧即为深色（不经过任何点击）——这也是 index.html 内联脚本唯一的外部证据
  rec(g, '★ 首帧就是深色（未经点击切换）', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark')

  /**
   * 采样某个矩形区域的亮度统计（均值 / 标准差 / 极差）。
   */
  const statsOfClip = async (clip) => {
    const vp = page.viewportSize() ?? { width: 1280, height: 800 }
    const x = Math.max(0, Math.floor(clip.x))
    const y = Math.max(0, Math.floor(clip.y))
    const width = Math.min(Math.ceil(clip.width), vp.width - x)
    const height = Math.min(Math.ceil(clip.height), vp.height - y)
    if (width <= 0 || height <= 0) return null
    const shot = await page.screenshot({ clip: { x, y, width, height } })
    return page.evaluate(async (dataUrl) => {
      const img = new Image()
      img.src = dataUrl
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const g2 = c.getContext('2d')
      g2.drawImage(img, 0, 0)
      const d = g2.getImageData(0, 0, c.width, c.height).data
      // 逐像素累加，不落地成数组：整页截图有上百万像素，
      // Math.min(...arr) 会把调用栈撑爆（实测 RangeError）。
      let n = 0
      let sum = 0
      let sumSq = 0
      let min = Infinity
      let max = -Infinity
      for (let i = 0; i < d.length; i += 4) {
        const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
        n += 1
        sum += l
        sumSq += l * l
        if (l < min) min = l
        if (l > max) max = l
      }
      const mean = sum / n
      const sd = Math.sqrt(Math.max(0, sumSq / n - mean * mean))
      return { mean, sd, min, max }
    }, `data:image/png;base64,${shot.toString('base64')}`)
  }

  /**
   * 元素**内部**的可读性：区域内亮度标准差。
   *
   * 只用于「这一块里有文字 / 图标要看得见」的场合（顶栏、工具栏、面板）。
   * ⚠️ 它**证明不了元素与它所在的面分得开**——元素内部有文字时，
   * 即使元素底色和画布底色完全一样、边界彻底消失，标准差照样很高
   * （实测注入「节点底色 = 画布底色」后 sd 反而从 9.2 升到 10.9）。
   * 要证明「分得开」，用下面的 edgeOf。
   */
  const contrastOf = async (selector) => {
    const el = page.locator(selector).first()
    if ((await el.count()) === 0) return null
    const box = await el.boundingBox().catch(() => null)
    if (!box || box.width < 2 || box.height < 2) return null
    return statsOfClip(box)
  }

  /**
   * ★ 元素与**其外侧背景**的分界强度（G62 的主要判据）。
   *
   * 为什么非它不可：contrastOf 有洞——真正会坏的是「节点 / 面板和画布糊成一片、
   * 边界消失」，那是**跨边界**的亮度差，元素内部的标准差根本测不到
   * （实测注入「节点底色 = 画布底色」后 contrastOf 反而从 9.2 升到 10.9，全绿）。
   *
   * 手法：沿**下边界**取内外两条 3px 窄带，比较两者的均值差。
   * 有描边 / 底色差时两侧均值明显不同；边界消失时两条带是同一个色 ⇒ 差值塌向 0。
   *
   * 为什么取**下**边界而不是上边界：节点标题浮在节点**外上方**（`bottom:100%`，
   * 且左右各外扩 8px），上边界外侧那条带必然含到标题文字，
   * 于是「节点糊进画布」时它仍靠文字给出高方差（实测极差仍有 17.0）——
   * 那测的是标题，不是边界。下边界外侧是纯画布，干净。
   */
  const edgeOf = async (selector) => {
    const el = page.locator(selector).first()
    if ((await el.count()) === 0) return null
    const box = await el.boundingBox().catch(() => null)
    if (!box || box.width < 20 || box.height < 10) return null
    const band = 3
    const w = Math.min(box.width - 40, 120)
    const x = box.x + box.width / 2 - w / 2
    const bottom = box.y + box.height
    const inside = await statsOfClip({ x, y: bottom - band - 1, width: w, height: band })
    const outside = await statsOfClip({ x, y: bottom + 1, width: w, height: band })
    if (!inside || !outside) return null
    return { inside: inside.mean, outside: outside.mean, step: Math.abs(inside.mean - outside.mean) }
  }

  /**
   * 2) 应用壳侧栏的 Logo 不能糊进背景。
   *
   * ⚠️ 这条原先测的是**首页自己的顶栏品牌文字**（`.brand`）。2026-09-27 应用壳
   * 改版后首页顶栏已按 §5.2 退役、品牌归侧栏，`.brand` 不复存在 ——
   * 继续找它会拿到 null（恒假）。改测侧栏 Logo 的锚点：同一个意图
   *（「深色下文字 / 标记仍可读」），只是对象换了宿主。
   */
  const brandContrast = await contrastOf('[data-sidebar-logo]')
  rec(
    g,
    '★ 应用壳侧栏 Logo 没糊进背景（亮度标准差 > 6）',
    !!brandContrast && brandContrast.sd > 6,
    brandContrast ? `sd=${brandContrast.sd.toFixed(1)} mean=${brandContrast.mean.toFixed(1)}` : 'null',
  )

  // 3) 进画布：节点、顶栏、工具栏都要还能分出层次
  /**
   * 先确认模板卡在位再点（2026-10-10 全量第七轮实测：这一下等满 30s 超时，
   * 把整组后面的断言全带走）。等待 + **显式记录**比 30s 超时好诊断得多：
   * 卡真不在时这条红，后面的测量照旧跑（能看清到底是"没渲染"还是"测不着"）。
   */
  const tpl = page.locator('[data-template="text2img"]').first()
  await tpl.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {})
  const hasTpl = (await tpl.count()) === 1
  rec(g, '★★ 项目页给出模板卡（进画布测量前的前置）', hasTpl, `${page.url()}`)
  if (!hasTpl) {
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
    await ctx.close()
    return
  }
  await tpl.click()
  await page.waitForURL(/\/canvas\//)
  /** 等节点与底部工具栏都挂上再量边界（固定 900ms 在负载下不够：实测两个 null） */
  await page
    .locator('[data-node-id]')
    .first()
    .waitFor({ state: 'attached', timeout: 10000 })
    .catch(() => {})
  await page
    .locator('[data-canvas-toolbar]')
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
    .catch(() => {})
  const canvasLuma = await meanLuma(page)
  rec(g, '★ 画布整体是暗的', canvasLuma < 110, `平均亮度=${canvasLuma.toFixed(1)}`)

  // 边界分界强度（见 edgeOf 的说明：contrastOf 证明不了「分得开」）
  const nodeEdge = await edgeOf('[data-node-id]')
  rec(
    g,
    '★ 节点与画布没糊成一片（下边界内外亮度差 > 6）',
    !!nodeEdge && nodeEdge.step > 6,
    nodeEdge ? `内=${nodeEdge.inside.toFixed(1)} 外=${nodeEdge.outside.toFixed(1)} 差=${nodeEdge.step.toFixed(1)}` : 'null',
  )
  const barEdge = await edgeOf('[data-canvas-toolbar]')
  rec(
    g,
    '★ 底部工具栏与画布没糊成一片',
    !!barEdge && barEdge.step > 6,
    barEdge ? `内=${barEdge.inside.toFixed(1)} 外=${barEdge.outside.toFixed(1)} 差=${barEdge.step.toFixed(1)}` : 'null',
  )

  // 4) 选中节点：选中描边在深色下必须**变亮**（近黑描边在深底上等于看不见）
  const gen = page.locator('[data-node-type="generation"]').first()
  const nb = await gen.boundingBox()
  if (nb) {
    /*
     * 选中点落在节点靠下一点的位置：避开发送机中央的上传 `+`。
     * 从前还要与「顶栏下沿」取 max —— 顶栏已按 §6.2 去除，那层约束没有了。
     */
    await page.mouse.click(Math.round(nb.x + 12), Math.round(nb.y + Math.min(72, nb.height - 14)))
    await sleep(400)
    const outline = await page.evaluate(() => {
      const el = document.querySelector('[data-node-id]')
      if (!el) return ''
      const cs = getComputedStyle(el)
      return `${cs.outlineColor}|${cs.outlineWidth}`
    })
    rec(g, '选中态有描边', outline !== '' && !outline.startsWith('rgba(0, 0, 0, 0)'), outline)
    // 描边色必须比节点自身底色亮，否则在深底上看不见
    const dark = await page.evaluate(() => {
      const el = document.querySelector('[data-node-id]')
      if (!el) return null
      const parse = (s) => (s.match(/\d+/g) ?? []).map(Number)
      return { outline: parse(getComputedStyle(el).outlineColor), bg: parse(getComputedStyle(el).backgroundColor) }
    })
    const lumOf = (c) => (c && c.length >= 3 ? 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] : NaN)
    rec(
      g,
      '★ 选中描边比节点底色亮（深色下反转生效，不是近黑描边）',
      !!dark && lumOf(dark.outline) > lumOf(dark.bg) + 30,
      dark ? `描边亮度=${lumOf(dark.outline).toFixed(1)} 底色=${lumOf(dark.bg).toFixed(1)}` : 'null',
    )
  }

  // 5) 创作面板与日志面板：这两处此前都有写死的字面量颜色
  await genPanel(page, gen)
  const panelContrast = await contrastOf('[data-creation-panel]')
  rec(
    g,
    '★ 创作面板能分出层次',
    !!panelContrast && panelContrast.sd > 6,
    panelContrast ? `sd=${panelContrast.sd.toFixed(1)}` : 'null',
  )
  const panelBg = await page.evaluate(() => {
    const el = document.querySelector('[data-creation-panel]')
    return el ? getComputedStyle(el).backgroundColor : ''
  })
  rec(g, '创作面板底色不是白（跟着主题走了）', panelBg !== '' && panelBg !== 'rgb(255, 255, 255)', panelBg)
  await page.screenshot({ path: `${OUT}/80-g62-dark-panel.png` })

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G80 应用壳与左侧功能栏（产品文档 §2.1 / §2.2；架构文档 §5.10）。
 *
 * 缺口 #30 的落地验收。要钉住五件事：
 *  ① 刷新后**收起**（64px）、点开合按钮 → 240px，且右侧工作区**真的变窄**；
 *  ② 七个一级导航项的**顺序**（产品口径，不按字母重排；第 7 项「素材传输」为用户
 *     2026-10-03 新增的图床设置页）；
 *  ③ 侧栏**全路由常驻**；
 *  ④ 主题切换在侧栏底部、点了能换主题；
 *  ⑤ 画布页的旧顶栏**确实没了**，日志与缩放读数搬到新位置。
 *
 * ⚠️ 判据必须是**几何**（宽度、相对位置）而不是「元素在不在」：
 * 侧栏把工作区挤窄 vs 浮在工作区上面，DOM 完全一样 —— 只有量矩形能分开。
 */
async function g80(browser) {
  const g = 'G80 应用壳'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  const rail = page.locator('[data-app-sidebar]')
  const workspace = page.locator('[data-app-workspace]')

  await gotoProjects(page)
  await sleep(800)

  // ── ① 收起 / 展开 + 工作区跟随 ──
  rec(g, '首屏有应用壳与侧栏', (await page.locator('[data-app-shell]').count()) === 1 && (await rail.count()) === 1)
  /**
   * 侧栏口径在 2026-10-06 改过（对账 #258），这三条一起换：
   *  - 旧：不记忆状态、刷新永远收起；
   *  - 新：**悬停即展开**（临时、不落盘）＋**折叠按钮 = 常驻开关**（落盘、跨重启记住）。
   * 所以"刷新后是收起态"只在**没锁过**时成立，判据要连 `data-sidebar-pinned` 一起看。
   */
  rec(
    g,
    '★ 刷新后未锁定时是收起态（常驻才记忆）',
    (await rail.getAttribute('data-sidebar-open')) === 'false' &&
      (await rail.getAttribute('data-sidebar-pinned')) === 'false',
    `open=${await rail.getAttribute('data-sidebar-open')} pinned=${await rail.getAttribute('data-sidebar-pinned')}`,
  )
  const collapsed = await rail.boundingBox()
  const wsCollapsed = await workspace.boundingBox()
  rec(g, '★ 收起宽度 64px（§5.10）', Math.round(collapsed.width) === 64, `${Math.round(collapsed.width)}px`)

  /**
   * ★★ 自绘标题栏（对账 #274 / #265）——冒烟只能钉**浏览器这一侧**。
   *
   * 用户说的「顶栏」= **Windows 标题栏**，壳里由 `app/TitleBar.tsx` 自绘
   * （`tauri.conf.json` 已 `decorations: false`）。浏览器里窗口装饰归浏览器，
   * 应用再画一根就是**两根标题栏** ⇒ 这里钉的就是「不画」。
   * 壳里的样子（标题栏 49px、左侧折叠键、应用 / 编辑菜单、右上三键）由真窗口截图
   * `.playwright-verify/shell-titlebar.png` 作证 —— 冒烟跑在浏览器里拿不到
   * `isTauri()` 为真的环境，硬凑一条「壳里有标题栏」的断言只会是假绿灯。
   */
  rec(
    g,
    '★★ 浏览器里不渲染自绘标题栏（窗口装饰归浏览器，画了就是两根）',
    (await page.locator('[data-title-bar]').count()) === 0,
  )
  rec(
    g,
    '★ 没有标题栏时，折叠键退回侧栏（能力在哪、控件在哪）',
    (await rail.locator('[data-sidebar-toggle]').count()) === 1,
  )
  rec(
    g,
    '★ 浏览器里上留白就是那一份 15px（不把标题栏那份重复算上）',
    Math.round(wsCollapsed.y) === 15,
    `y=${Math.round(wsCollapsed.y)}`,
  )

  /**
   * ★★ 悬停展开 / 移开收回 —— 本次改动的**核心手感**。
   * 延迟常量在 `sidebarState`（进 100ms / 出 220ms），这里多等一截余量再量，
   * 免得把"动画还没完"当成"没生效"。
   */
  await rail.hover()
  await sleep(450)
  const hoveredW = Math.round((await rail.boundingBox()).width)
  rec(g, '★★ 悬停侧栏自动展开到 240px（不用点任何按钮）', hoveredW === 240, `${hoveredW}px`)

  /**
   * 这两条来自用户 2026-10-06 第 13 批第 1 条：
   * 「左边的菜单栏变成闪动了…我要的是图标不动，…折叠的时候会跳」）。
   *
   * ① **悬停推不推挤工作区**：口径变过 —— 2026-10-08 起**推挤**（见下面那条断言的注释）；
   * ② **图标一个都不许动**：展开态与收起态量到的图标中心 x 必须逐个相等（这条一直有效）。
   *    以前收起态用 `justify-content: center`（跟着**实时宽度**算），折叠一开头
   *    图标就被甩到 ~113px，再随宽度滑回来 —— 那正是用户看到的那一跳。
   */
  const iconCenters = () =>
    page.evaluate(() =>
      [
        '[data-sidebar-logo]',
        '[data-sidebar-new] span',
        '[data-sidebar-item="/projects"] span',
        '[data-sidebar-settings] span',
        '[data-theme-toggle] span',
        /* 「检查更新」只在**装了更新器的壳**里渲染 —— 浏览器里恒为 null，下面按"存在的那些"比 */
        '[data-update-check] span',
      ].map((sel) => {
        const el = document.querySelector(sel)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return {
          x: Math.round((r.left + r.width / 2) * 10) / 10,
          y: Math.round((r.top + r.height / 2) * 10) / 10,
        }
      }),
    )
  /**
   * 一级导航按整组验，不只抽查一个图标。
   * 展开时文字重新参与布局，若某个 flex 子项被重新分配高度，
   * 可能只把后半组项推移几像素；只比项目图标会漏掉这种回归。
   */
  const navItemGeometry = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-sidebar-item]')].map((el) => {
        const r = el.getBoundingClientRect()
        const icon = el.querySelector('span')?.getBoundingClientRect()
        return {
          id: el.getAttribute('data-sidebar-item'),
          x: Math.round(r.left * 10) / 10,
          y: Math.round(r.top * 10) / 10,
          w: Math.round(r.width * 10) / 10,
          h: Math.round(r.height * 10) / 10,
          iconY: icon ? Math.round(icon.top * 10) / 10 : null,
        }
      }),
    )
  const wsLeft = () =>
    page.evaluate(() => Math.round(document.querySelector('[data-app-workspace]')?.getBoundingClientRect().left ?? -1))
  const expandedIcons = await iconCenters()
  const expandedNavItems = await navItemGeometry()
  const expandedWsLeft = await wsLeft()

  await page.mouse.move(900, 500)
  await sleep(600)
  const leftW = Math.round((await rail.boundingBox()).width)
  rec(g, '★★ 移开鼠标自动收回 64px', leftW === 64, `${leftW}px`)
  const collapsedIcons = await iconCenters()
  const collapsedNavItems = await navItemGeometry()
  const collapsedWsLeft = await wsLeft()
  rec(
    g,
    '★★ 展开前后八个一级导航项整体不动（逐项比对 y / 高度 / 图标 y）',
    expandedNavItems.length === 8 &&
      collapsedNavItems.length === expandedNavItems.length &&
      collapsedNavItems.every((before, i) => {
        const after = expandedNavItems[i]
        return (
          after?.id === before.id &&
          Math.abs(after.y - before.y) <= 1 &&
          Math.abs(after.h - before.h) <= 1 &&
          after.iconY !== null &&
          before.iconY !== null &&
          Math.abs(after.iconY - before.iconY) <= 1
        )
      }),
    `收起=${JSON.stringify(collapsedNavItems)} 展开=${JSON.stringify(expandedNavItems)}`,
  )
  /*
   * ⚠️ 口径在 2026-10-08 被用户**改回来了**（原话：「左边这个悬停是长出来的，不是往右推出来的，
   * 我要的是展开按钮展开的那种效果」）⇒ 断言跟着反过来：
   *  - 旧（#313 发布的那条）：`expandedWsLeft === collapsedWsLeft`，悬停当浮层、左缘原地不动；
   *  - 新：悬停**也推挤**，左缘跟着走到 240、移开回 64。
   * 旧口径当年是为压住"闪动"定的，而那次闪的真根因是**占位盒瞬跳**
   * （`flex-basis` 盖住了 `transition: width`）—— 已在 `.railSlot` 修掉，
   * 下面那条逐帧采样就是它的守门人。
   */
  rec(
    g,
    '★★ 悬停也推挤工作区（2026-10-08 口径：与展开按钮同一套效果，左缘 64↔240）',
    Math.abs(expandedWsLeft - 240) <= 1 && Math.abs(collapsedWsLeft - 64) <= 1,
    `悬停时=${expandedWsLeft}（应≈240） 移开后=${collapsedWsLeft}（应≈64）`,
  )
  rec(
    g,
    '★★ 折叠时图标**一个都不动**（两态图标中心的 x / y 都逐个相等）',
    /*
     * 容差 1px：图标自己的**字形宽**会有亚像素差（实测主题那枚 31.2 vs 32 —— 字形是 14.64px，
     * 两态取整方向不同），而用户报的"跳"是 2px 起步、且动画中途会甩到 ~113px。
     * 卡到 0.5 会把这种无害的亚像素差当成红。
     */
    /*
     * 只比**两个状态里都存在**的那些元素：更新按钮是壳专属（浏览器里不渲染），
     * 它在真机上的"两态恒定"由 `scripts/.tmp-iconjump2.mjs` 那条探针量过（七枚全程 32）。
     * `>= 5` 是防止有人把选择器全写坏、让这条断言退化成"空集也算过"。
     */
    expandedIcons.length === collapsedIcons.length &&
      expandedIcons.filter((point) => point !== null).length >= 5 &&
      expandedIcons.every((point, i) => {
        const before = collapsedIcons[i]
        return (
          point === null ||
          (before !== null &&
            Math.abs(point.x - before.x) <= 1 &&
            Math.abs(point.y - before.y) <= 1)
        )
      }),
    `展开=${JSON.stringify(expandedIcons)} 收起=${JSON.stringify(collapsedIcons)}`,
  )
  rec(
    g,
    '★ 悬停不留痕（不写常驻键）',
    (await page.evaluate(() => localStorage.getItem('flow:sidebar-pinned'))) === null,
    String(await page.evaluate(() => localStorage.getItem('flow:sidebar-pinned'))),
  )

  /**
   * ★★ 平滑性：悬停展开期间**逐帧采样**占位盒宽度与工作区左缘。
   *
   * 这是本批「不要跳动 / 闪动」这句话的**可验证形式**。2026-10-06 那次闪的根因是
   * 占位盒一帧内从 64 跳到 240（宽度写在 `flex-basis` 上、`transition: width` 动的是被忽略的值），
   * 于是侧栏还在 140ms 慢慢滑、工作区已经瞬移 —— 视觉上就是闪一下。
   *
   * 判据（三条各自对应一种失败）：
   *  ① **采到中间帧**（`mids >= 3`）：证明是"滑过去"；真瞬跳只会采到 64 与 240 两档；
   *  ② **两量同址**（每帧 `wsLeft - slotW` 相对首帧漂移 ≤1.5px）：占位盒与工作区没脱节；
   *  ③ **不回头**（没有一帧比上一帧小 0.6px 以上）：不会看到"滑出去又弹回来"的抖。
   */
  const sampleRailSlide = async (trigger) => {
    await page.evaluate(() => {
      window.__slotFrames = []
      const slot = document.querySelector('[data-rail-slot]')
      const ws = document.querySelector('[data-app-workspace]')
      const t0 = performance.now()
      const tick = () => {
        const navItems = [...document.querySelectorAll('[data-sidebar-item]')].map((el) => {
          const rect = el.getBoundingClientRect()
          return { y: rect.top, h: rect.height }
        })
        window.__slotFrames.push({
          t: Math.round(performance.now() - t0),
          slot: slot ? slot.getBoundingClientRect().width : -1,
          ws: ws ? ws.getBoundingClientRect().left : -1,
          navY: navItems.map((item) => item.y),
          navH: navItems.map((item) => item.h),
        })
        if (performance.now() - t0 < 700) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await trigger()
    await sleep(900)
    return page.evaluate(() => window.__slotFrames)
  }
  /**
   * 一套判据给四处用：**展开**（64→240）与**收起**（240→64）两个方向、
   * **悬停**与**按钮**两种触发。用户那句「是不是和按钮一样、有没有跳动」，
   * 落成数字就是这几组能直接对比的量（不然只剩"我看着挺顺"）。
   *
   * - `mids` 中间帧：真瞬跳只会有首尾两档 ⇒ 0；正常滑动 140ms ≈ 8 帧以上。
   * - `drift` 两量脱节：占位盒宽度与工作区左缘每帧的固定差值（它俩本应恒定相差一个常量），
   *   漂了就说明一个在动、另一个没跟。
   * - `back` 反向位移：往回走的最大一步（展开方向"回退"、收起方向"回弹"），
   *   有它就是用户看到的"抖一下"。
   */
  const analyzeSlide = (frames) => {
    const vals = frames.map((f) => f.slot)
    const from = vals[0] ?? 0
    const to = vals[vals.length - 1] ?? 0
    const lo = Math.min(from, to)
    const hi = Math.max(from, to)
    const maxArrayDrift = (key) =>
      frames.length
        ? frames.reduce((max, frame) => {
            const base = frames[0][key]
            return Math.max(
              max,
              ...frame[key].map((value, i) => Math.abs(value - (base[i] ?? value))),
            )
          }, 0)
        : 999
    /**
     * **动画时长**（第一次离开起点 → 第一次到达终点）。为什么不用"采到几帧"对比两条轨迹：
     * 帧数是**帧率相关**的 —— 2026-10-10 全量第八轮实测悬停采到 21 个中间帧、按钮只采到 10 个
     * （两次采样是分开跑的，机器一忙 rAF 就稀），可两者 `两量脱节` 都是 **0.00px**、
     * 落地也都是 176px。判据要证的是"同一条轨迹"，那该量**时间**（与帧率无关），不是帧数。
     */
    const startIdx = frames.findIndex((f, i) => i > 0 && Math.abs(f.slot - from) > 0.5)
    const endIdx =
      startIdx >= 0 ? frames.findIndex((f, i) => i > startIdx && Math.abs(f.slot - to) <= 0.5) : -1
    const durMs = startIdx >= 0 && endIdx > startIdx ? frames[endIdx].t - frames[startIdx].t : -1
    return {
      frames: frames.length,
      from,
      to,
      span: Math.abs(to - from),
      mids: vals.filter((v) => v > lo + 2 && v < hi - 2).length,
      durMs,
      back: vals.reduce(
        (m, v, i) => (i ? Math.max(m, from < to ? vals[i - 1] - v : v - vals[i - 1]) : m),
        0,
      ),
      drift: frames.length
        ? frames.reduce(
            (m, f) => Math.max(m, Math.abs(f.ws - f.slot - (frames[0].ws - frames[0].slot))),
            0,
          )
        : 999,
      navCount: frames[0]?.navY.length ?? 0,
      navDrift: maxArrayDrift('navY'),
      navHeightDrift: maxArrayDrift('navH'),
    }
  }
  const slideDetail = (s) =>
    `帧数=${s.frames} 起=${Math.round(s.from)} 末=${Math.round(s.to)} 中间帧=${s.mids} 时长=${s.durMs}ms ` +
    `两量脱节=${s.drift.toFixed(2)}px 反向位移=${s.back.toFixed(2)}px ` +
    `一级导航纵向漂移=${s.navDrift.toFixed(2)}px 高度漂移=${s.navHeightDrift.toFixed(2)}px`
  const slideOk = (s, span) =>
    Math.abs(s.span - span) <= 2 &&
    s.mids >= 3 &&
    s.drift <= 1.5 &&
    s.back <= 0.6 &&
    s.navCount === 8 &&
    s.navDrift <= 1 &&
    s.navHeightDrift <= 0.5

  // 先回到收起态（上一段结束时鼠标还在侧栏上）
  await page.mouse.move(900, 500)
  await sleep(700)
  const hoverSlide = analyzeSlide(await sampleRailSlide(() => rail.hover()))
  rec(g, '★★ 悬停展开是"滑"过去的、不是"跳"过去的（逐帧采样占位盒宽度与工作区左缘）', slideOk(hoverSlide, 176), slideDetail(hoverSlide))

  /**
   * 收起方向单独采一遍。用户 #313 报的原话是「折叠和收起来会闪」——
   * 展开顺不代表收起顺（两个方向走的是同一条过渡，但被触发的时机不同：
   * 收起要等 220ms 的移出延迟，且此时鼠标已经不在侧栏上了）。
   */
  const collapseSlide = analyzeSlide(await sampleRailSlide(() => page.mouse.move(900, 500)))
  rec(
    g,
    '★★ 移开收回也是"滑"回去的（收起方向逐帧采样，收起不跳）',
    slideOk(collapseSlide, 176) && Math.abs(collapseSlide.from - 240) <= 1,
    slideDetail(collapseSlide),
  )

  /**
   * ★★ "和展开按钮一样"的**机制**证据：占位盒与侧栏的 `width` 过渡必须逐字相同
   * （属性 / 时长 / 缓动）。少一样，两条曲线就会分叉 —— 那正是 2026-10-06 那次
   * "侧栏慢慢滑、工作区瞬移"的成因（占位宽度写在 `flex-basis` 上，过渡根本没管到它）。
   * 判据取**计算后**的值（`transition-duration` / `-timing-function`），不是源码字符串：
   * 源码可以写 `var(--dur-panel, 180ms)`，这里拿到的一定是最终生效的那个数。
   */
  const widthTransition = await page.evaluate(() => {
    const pick = (el) => {
      if (!el) return null
      const s = getComputedStyle(el)
      const props = s.transitionProperty.split(',').map((x) => x.trim())
      const durs = s.transitionDuration.split(',').map((x) => x.trim())
      const eases = s.transitionTimingFunction.split(',').map((x) => x.trim())
      const i = props.indexOf('width')
      return i < 0 ? 'none' : `${durs[i] ?? durs[0]} · ${eases[i] ?? eases[0]}`
    }
    return {
      rail: pick(document.querySelector('[data-app-sidebar]')),
      slot: pick(document.querySelector('[data-rail-slot]')),
    }
  })
  rec(
    g,
    '★★ 占位盒与侧栏用同一条 width 过渡（"悬停 = 按钮"的机制：时长与缓动逐字相同）',
    !!widthTransition.rail && widthTransition.rail === widthTransition.slot && widthTransition.rail !== 'none',
    `侧栏=${widthTransition.rail} 占位=${widthTransition.slot}`,
  )

  /**
   * ★★ 再把**按钮展开**也采一遍，与悬停那组用同一套判据对比 ——
   * 「效果一样」到这里才算被证明：不是"最终都到 240"，而是两条轨迹的数字也对得上。
   */
  const buttonSlide = analyzeSlide(await sampleRailSlide(() => page.locator('[data-sidebar-toggle]').click()))
  rec(
    g,
    '★★ 悬停展开与按钮展开是同一条轨迹（时长一致 + 都不脱节；不比帧数——那是帧率相关的）',
    slideOk(buttonSlide, 176) &&
      hoverSlide.durMs > 0 &&
      Math.abs(buttonSlide.durMs - hoverSlide.durMs) <= 60 &&
      Math.abs(buttonSlide.drift - hoverSlide.drift) <= 0.5,
    `悬停：时长=${hoverSlide.durMs}ms 中间帧=${hoverSlide.mids} 脱节=${hoverSlide.drift.toFixed(2)}px ｜ ` +
      `按钮：时长=${buttonSlide.durMs}ms 中间帧=${buttonSlide.mids} 脱节=${buttonSlide.drift.toFixed(2)}px`,
  )
  /* 复位：再点一次取消常驻 + 鼠标移开 ⇒ 回到"收起且未钉住"（后面的段落从这里接着跑） */
  await page.locator('[data-sidebar-toggle]').click()
  await page.mouse.move(900, 500)
  await sleep(800)

  // ── 折叠按钮 = 常驻开关（用户 2026-10-06：它只回答"离开鼠标时留不留在这儿"）──
  await page.locator('[data-sidebar-toggle]').click()
  await sleep(600)
  rec(
    g,
    '★★ 点折叠按钮 = 常驻展开（aria-pressed=true，落盘=1）',
    (await rail.getAttribute('data-sidebar-pinned')) === 'true' &&
      (await page.locator('[data-sidebar-toggle]').getAttribute('aria-pressed')) === 'true' &&
      (await page.evaluate(() => localStorage.getItem('flow:sidebar-pinned'))) === '1',
    `pinned=${await rail.getAttribute('data-sidebar-pinned')}`,
  )
  await page.mouse.move(900, 500)
  await sleep(600)
  rec(
    g,
    '★★ 常驻后移开鼠标仍然展开（这才是"常驻"的意思）',
    Math.round((await rail.boundingBox()).width) === 240,
    `${Math.round((await rail.boundingBox()).width)}px`,
  )

  await page.reload({ waitUntil: 'networkidle' })
  await sleep(900)
  rec(
    g,
    '★★ 刷新后常驻仍展开（跨重启记住）',
    (await rail.getAttribute('data-sidebar-open')) === 'true',
    `open=${await rail.getAttribute('data-sidebar-open')}`,
  )

  // 取消常驻 → 刷新应回到收起（证明"记的是用户锁没锁"，不是"上次开着就开着"）
  await page.locator('[data-sidebar-toggle]').click()
  await sleep(400)
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(900)
  rec(
    g,
    '★★ 取消常驻后刷新回到收起态',
    (await rail.getAttribute('data-sidebar-open')) === 'false',
    `open=${await rail.getAttribute('data-sidebar-open')}`,
  )

  // 后面的段落（导航文字 / 切页保持）需要"展开态"前提 ⇒ 重新常驻一次
  await page.locator('[data-sidebar-toggle]').click()
  await sleep(600)
  const expanded = await rail.boundingBox()
  const wsExpanded = await workspace.boundingBox()
  rec(g, '★ 展开宽度 240px（§5.10）', Math.round(expanded.width) === 240, `${Math.round(expanded.width)}px`)
  /**
   * ★★ 关键：工作区**变窄**，而不是被侧栏盖住。
   * 「盖住」时工作区矩形不随侧栏变化，画布左边一截会藏在侧栏底下 ——
   * 这是「浮层式侧栏」与「布局式侧栏」的唯一可观测差别。
   */
  rec(
    g,
    '★★ 展开后右侧工作区真的变窄（侧栏是布局的一部分，不是浮层）',
    Math.round(wsExpanded.width) < Math.round(wsCollapsed.width) - 100 &&
      Math.round(wsExpanded.x) === Math.round(expanded.width),
    `工作区 ${Math.round(wsCollapsed.width)} → ${Math.round(wsExpanded.width)}，x=${Math.round(wsExpanded.x)}`,
  )

  // ── ② 导航项与顺序 ──
  const navIds = await page
    .locator('[data-sidebar-item]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-sidebar-item')))
  rec(
    g,
    /*
     * 2026-10-09（对账 #384 / D3）：**六个**了 —— 电商工作台与画布同级，
     * 插在「画布」之后、「技能库」之前。顺序本身是产品口径（`app/nav.ts` 的注释），
     * 所以这条断言跟着口径走，而不是放宽成"包含这几个"。
     *
     * 2026-10-10（对账 #382）：**七个**了 —— 漫剧工作台插在「电商」之后、同样在
     * 「技能库」之前；顺序仍按 `WORKBENCH_ORDER`（画布 → 电商 → 漫剧）。
     */
    '★ 八个一级导航且顺序固定（首页/项目/画布/电商/漫剧/技能库/灵感库/我的素材）',
    JSON.stringify(navIds) ===
      JSON.stringify([
        '/',
        '/projects',
        '/canvas',
        '/ecommerce',
        '/storyboard',
        '/skills',
        '/inspiration',
        '/assets',
      ]),
    navIds.join(','),
  )
  /**
   * 「渠道配置 / 素材传输」在同一轮从一级导航**降级成全局设置浮层的子菜单**（用户 #259），
   * 入口改到侧栏底部、且**排在「检查更新」上方**（用户明确的位置）。用 y 坐标断言顺序，
   * 而不是只看有没有那两个元素 —— 位置本身就是需求。
   */
  /*
   * ⚠️ 判据用"**底部那一组的第一个**"，而不是跟 `[data-update-check]` 比 y 坐标：
   * 「检查更新」是**壳里才有**的按钮（浏览器里没有 updater 端口，它自己不渲染），
   * 拿它当参照在浏览器里恒为 null。而"全局设置是底部组的第一个子元素"这条
   * **在任何环境都成立且可验**，等价于用户要的"排在检查更新上方"。
   */
  const settingsIsFirstInFoot = await page.evaluate(() => {
    const btn = document.querySelector('[data-sidebar-settings]')
    return btn !== null && btn.parentElement?.firstElementChild === btn
  })
  rec(
    g,
    '★★ 全局设置在侧栏底部，且是底部组的第一个（= 检查更新 / 主题之上）',
    settingsIsFirstInFoot &&
      (await page.locator('[data-sidebar-item="/settings"]').count()) === 0 &&
      (await page.locator('[data-sidebar-item="/hosting"]').count()) === 0,
    `firstInFoot=${settingsIsFirstInFoot}`,
  )
  // 展开态要有文字（收起态只有图标）
  const firstLabel = (await page.locator('[data-sidebar-item="/"]').innerText()).trim()
  rec(g, '★ 展开态导航项带文字', firstLabel === '首页', JSON.stringify(firstLabel))

  /**
   * 滑动高亮块（用户 2026-10-14）：导航里只放**一块**绝对定位元素，
   * 位置 / 宽高由当前项量出；切页时一起过渡，曲线带过冲做回弹。
   */
  /** 只跟**当前项**（aria-current="page"）比 —— 组内前面的步骤可能已经切过路由 */
  const readNavHighlight = () =>
    page.evaluate(() => {
      const nav = document.querySelector('[data-sidebar-item="/"]')?.parentElement
      if (!nav) return null
      const highlight = nav.querySelector('[data-sidebar-highlight]')
      const item = nav.querySelector('[data-sidebar-item][aria-current="page"]')
      if (!(highlight instanceof HTMLElement) || !(item instanceof HTMLElement)) return null
      const h = highlight.getBoundingClientRect()
      const i = item.getBoundingClientRect()
      const token = (v) => {
        const span = document.createElement('span')
        span.style.background = v
        document.body.appendChild(span)
        const rgb = getComputedStyle(span).backgroundColor
        span.remove()
        return rgb
      }
      return {
        to: item.getAttribute('data-sidebar-item'),
        dx: Math.round(h.x - i.x),
        dy: Math.round(h.y - i.y),
        dw: Math.round(h.width - i.width),
        dh: Math.round(h.height - i.height),
        transition: getComputedStyle(highlight).transitionTimingFunction,
        bg: getComputedStyle(highlight).backgroundColor,
        hoverToken: token('var(--bg-hover)'),
      }
    })
  const hlHome = await readNavHighlight()
  rec(
    g,
    '★★ 导航高亮块＝单块，位置 / 宽高与当前项一致',
    !!hlHome &&
      Math.abs(hlHome.dx) <= 1 &&
      Math.abs(hlHome.dy) <= 1 &&
      Math.abs(hlHome.dw) <= 1 &&
      Math.abs(hlHome.dh) <= 1,
    JSON.stringify(hlHome),
  )
  rec(
    g,
    '★★ 高亮块颜色＝当前按钮色（`--bg-hover`）',
    !!hlHome && hlHome.bg === hlHome.hoverToken,
    `hl=${hlHome?.bg} token=${hlHome?.hoverToken}`,
  )

  // ── ③ 全路由常驻 + 高亮块滑动 ──
  /**
   * 采样整段动画（约 460ms）：高亮块先被**拉长**（前端先到目标、尾端还在旧项），
   * 再把尾端跟过去、收回到一项 —— 用户要的「一部分先过去，另一部分再过去」。
   */
  await page.evaluate(() => {
    window.__navStretch = []
    const t0 = performance.now()
    const tick = () => {
      const highlight = document.querySelector('[data-sidebar-highlight]')
      const active = document.querySelector('[data-sidebar-item][aria-current="page"]')
      if (highlight && active) {
        const h = highlight.getBoundingClientRect()
        const a = active.getBoundingClientRect()
        window.__navStretch.push({
          t: Math.round(performance.now() - t0),
          top: h.top,
          bottom: h.bottom,
          height: Math.round(h.height),
          targetTop: a.top,
          targetBottom: a.bottom,
          targetHeight: Math.round(a.height),
        })
      }
      if (performance.now() - t0 < 800) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  /** 切到一个**不同的项**：验证高亮块真的滑过去，而不是只跟当前项静态对齐 */
  await page.locator('[data-sidebar-item="/assets"]').click()
  await sleep(900)
  const stretch = await page.evaluate(() => window.__navStretch)
  const firstSample = stretch[0]
  const lastSample = stretch[stretch.length - 1]
  const maxHeight = Math.max(...stretch.map((s) => s.height), 0)
  /**
   * 只按移动方向比较前后沿，不能拿「top <= 目标 top」当尾端到达：
   * 向下移动时这句从第一帧就成立，会把「刚起步」误判成「已经跟上」。
   */
  const movingDown = lastSample.targetTop > firstSample.top
  const frontFrame = movingDown
    ? stretch.findIndex((s) => s.bottom >= lastSample.targetBottom - 1)
    : stretch.findIndex((s) => s.top <= lastSample.targetTop + 1)
  const backFrame = movingDown
    ? stretch.findIndex((s) => s.top >= lastSample.targetTop - 1)
    : stretch.findIndex((s) => s.bottom <= lastSample.targetBottom + 1)
  const hlAssets = await readNavHighlight()
  rec(
    g,
    '★★ 切项时高亮块有「拉伸 → 尾端跟随」的形变（前端先到、尾端后到）',
    !!hlAssets &&
      maxHeight > lastSample.targetHeight + 8 &&
      frontFrame >= 0 &&
      backFrame >= 0 &&
      frontFrame < backFrame,
    `maxHeight=${maxHeight} itemH=${lastSample.targetHeight} frontFrame=${frontFrame} backFrame=${backFrame}`,
  )
  rec(
    g,
    '★★ 切页后高亮块滑到新项（位置 / 宽高跟随新目标）',
    !!hlAssets &&
      hlAssets.to === '/assets' &&
      hlAssets.to !== hlHome?.to &&
      Math.abs(hlAssets.dx) <= 1 &&
      Math.abs(hlAssets.dy) <= 1 &&
      Math.abs(hlAssets.dw) <= 1 &&
      Math.abs(hlAssets.dh) <= 1,
    JSON.stringify(hlAssets),
  )

  await page.locator('[data-sidebar-item="/projects"]').click()
  await sleep(800)
  rec(
    g,
    '★★ 切到 /projects 后侧栏仍在、且展开态保持',
    (await rail.count()) === 1 && (await rail.getAttribute('data-sidebar-open')) === 'true',
    `open=${await rail.getAttribute('data-sidebar-open')}`,
  )
  rec(
    g,
    '★ 项目页不再展示模板库（开发兼容桥也不可见）',
    await projectTemplateLibraryHidden(page),
  )

  // ── ④ 主题切换在侧栏底部 ──
  const themeInRail = await rail.locator('[data-theme-toggle]').count()
  rec(g, '★ 主题切换在侧栏内（§6.2 迁移）', themeInRail === 1, `count=${themeInRail}`)
  /**
   * 位置：主题按钮必须在侧栏的**下半部分**。
   * 只断言「在侧栏里」不够 —— 挂在顶部也算「在侧栏里」，那就不是「底部」。
   */
  const themePos = await page.evaluate(() => {
    const railEl = document.querySelector('[data-app-sidebar]')
    const btn = railEl?.querySelector('[data-theme-toggle]')
    if (!railEl || !btn) return null
    const r = railEl.getBoundingClientRect()
    const b = btn.getBoundingClientRect()
    return { railBottom: r.bottom, btnBottom: b.bottom }
  })
  rec(
    g,
    '★ 主题按钮贴在侧栏底部',
    !!themePos && themePos.railBottom - themePos.btnBottom < 40,
    `距底 ${themePos ? Math.round(themePos.railBottom - themePos.btnBottom) : '?'}px`,
  )
  const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme)
  await rail.locator('[data-theme-toggle]').click()
  await sleep(500)
  const themeAfter = await page.evaluate(() => document.documentElement.dataset.theme)
  rec(g, '★ 点它真的换主题', themeAfter !== themeBefore, `${themeBefore} → ${themeAfter}`)
  await rail.locator('[data-theme-toggle]').click() // 切回，免得影响后续
  await sleep(400)

  // ── ⑤ 画布页：旧顶栏没了、日志与缩放就位 ──
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await sleep(500)
  await createProject(page)
  /* 路由已切到 /canvas 不等于 lazy chunk 已挂载；等目标入口出现再断言。 */
  await page
    .waitForSelector('[data-canvas-log]', { state: 'attached', timeout: 15000 })
    .catch(() => {})
  await sleep(300)
  rec(g, '★★ 画布页不再有旧的顶部悬浮栏（§6.2）', (await page.locator('[data-topbar]').count()) === 0)
  rec(g, '★ 日志入口在画布右上角', (await page.locator('[data-canvas-log]').count()) === 1)
  await page.locator('[data-canvas-log]').click()
  await sleep(400)
  rec(g, '★ 点日志入口能打开日志面板', (await page.locator('[data-log-panel]').count()) === 1)
  await page.keyboard.press('Escape')
  await sleep(300)
  rec(g, '★ 缩放读数在小地图附近（§6.2 迁移）', (await page.locator('[data-canvas-zoom]').count()) === 1)
  /**
   * ★★ 状态条**只留节点数与缩放**（对账 #293，用户 2026-10-06 第 13 条）。
   *
   * 去掉的两样都有去处，所以这里连"旧入口不在原地"一起钉：
   * 「引擎 React Flow（P1）」是开发期标签（直接删）；素材那三个入口搬走
   * （选 / 导出 → 全局设置·存储；从文件夹加载 → 画布空白处右键菜单）。
   */
  const hudText = await page.locator('[data-flow-hud]').innerText().catch(() => '')
  rec(
    g,
    '★★ 状态条只留「节点数 + 缩放」（引擎标签与素材入口都不在了）',
    /节点\s*\d+/.test(hudText) &&
      /%/.test(hudText) &&
      !hudText.includes('引擎') &&
      !hudText.includes('内置库'),
    hudText.replace(/\s+/g, ' ').trim(),
  )
  rec(
    g,
    '★ 素材入口不再挂在状态条上（[data-asset-folder*] 应为 0）',
    (await page.locator('[data-asset-folder]').count()) === 0 &&
      (await page.locator('[data-asset-folder-load]').count()) === 0 &&
      (await page.locator('[data-asset-folder-export]').count()) === 0,
  )
  rec(
    g,
    '★ React Flow 的署名水印已关（右下角不再有 `.react-flow__attribution`）',
    (await page.locator('.react-flow__attribution').count()) === 0,
  )
  rec(
    g,
    '★ 画布底部水平工具条保留（§6.1）',
    (await page.locator('[data-canvas-toolbar]').count()) === 1,
  )
  /**
   * ★★ 画布 surface 宽度应约等于工作区宽度 —— 证明画布没被侧栏压住。
   * 这是壳层改版对画布最实质的影响：坐标与命中都基于 surface 的真实矩形（§6.3）。
   */
  const widths = await page.evaluate(() => {
    const s = document.querySelector('[data-canvas-surface]')?.getBoundingClientRect()
    const w = document.querySelector('[data-app-workspace]')?.getBoundingClientRect()
    return s && w ? { surface: Math.round(s.width), workspace: Math.round(w.width) } : null
  })
  rec(
    g,
    '★★ 画布 surface 宽度 = 工作区宽度（没有被侧栏压住）',
    !!widths && Math.abs(widths.surface - widths.workspace) <= 2,
    `surface=${widths?.surface} workspace=${widths?.workspace}`,
  )

  await page.screenshot({ path: `${OUT}/90-g80-shell.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G81 侧栏视觉与项目封面（用户 2026-09-27 四条反馈里的 1 / 2 / 4）。
 *
 *  1) 选中项**不带描边**；Logo 用猫画动态图标；折叠态悬停互换（Logo↔按钮）；
 *     折叠按钮与菜单项同尺寸、垂直居中。
 *  2) 项目封面 = 最后一张生成图，`object-fit: cover`（等比铺满、不拉伸）。
 *  4) 首页也有同一个 Logo。
 *
 * 判据全部是**计算样式与几何**：「像不像」「居不居中」这类事，
 * DOM 计数看不出来，肉眼又容易被 1~2px 骗过去。
 */
async function g81(browser) {
  const g = 'G81 侧栏视觉与封面'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  // ── 4) 首页 Logo ──
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await sleep(800)
  const homeLogo = await page.evaluate(() => {
    const img = document.querySelector('[data-home-page] img')
    return img ? { w: Math.round(img.getBoundingClientRect().width) } : null
  })
  rec(g, '★ 首页有空界品牌图标', !!homeLogo && homeLogo.w > 0, JSON.stringify(homeLogo))

  /**
   * 首页文字标（用户 2026-09-29 第 13 / 14 轮）：`轻画` 二字换成用户给的完整
   * QINGHUA 字样（含 Q 斜尾与 A 星形，无背景色块）。两条判据：
   *  ① 字标确实渲染出可见宽度（不是被裁成 0）；
   *  ② 它跟随主题文字色（`currentColor` → `--text-1`）—— 用户的诉求是
   *     「颜色符合项目配色即可，不用保留原色」，这正是深色/浅色下都能看清的前提。
   */
  const wordmark = await page.evaluate(() => {
    const svg = document.querySelector('[data-home-page] [data-kongjie-wordmark]')
    if (!svg) return null
    const box = svg.getBoundingClientRect()
    const title = svg.closest('h1')
    return {
      w: Math.round(box.width),
      h: Math.round(box.height),
      color: getComputedStyle(svg).color,
      titleColor: title ? getComputedStyle(title).color : null,
      hasImage: !!svg.querySelector('image'),
    }
  })
  rec(
    g,
    '★ 首页「空界」字标可见',
    !!wordmark && wordmark.w > 0 && wordmark.h > 0,
    JSON.stringify(wordmark && { w: wordmark.w, h: wordmark.h }),
  )
  rec(
    g,
    '★★ 文字标跟随主题文字色（currentColor，非原图配色）',
    !!wordmark && wordmark.color === wordmark.titleColor && !wordmark.hasImage,
    wordmark ? `svg=${wordmark.color} h1=${wordmark.titleColor}` : 'missing',
  )

  // ── 1) 选中项不描边 ──
  const selStyle = await page.evaluate(() => {
    const el = document.querySelector('[data-sidebar-item="/"]')
    if (!el) return null
    const cs = getComputedStyle(el)
    return { boxShadow: cs.boxShadow, weight: cs.fontWeight }
  })
  rec(
    g,
    '★★ 侧栏选中项不带描边（隐性选中）',
    !!selStyle && (selStyle.boxShadow === 'none' || !selStyle.boxShadow.includes('inset')),
    `box-shadow=${selStyle?.boxShadow}`,
  )
  rec(g, '★ 选中靠字重区分（600）', selStyle?.weight === '600', `weight=${selStyle?.weight}`)

  // ── 1) 折叠态：Logo 靠左、按钮靠右；尺寸一致；悬停互换 ──
  const geo = await page.evaluate(() => {
    const rail = document.querySelector('[data-app-sidebar]')
    const logo = rail.querySelector('[data-sidebar-logo]')
    const btn = rail.querySelector('[data-sidebar-toggle]')
    const item = rail.querySelector('[data-sidebar-item="/projects"]')
    const r = (e) => {
      const b = e.getBoundingClientRect()
      return {
        w: Math.round(b.width),
        h: Math.round(b.height),
        cx: Math.round(b.x + b.width / 2),
        cy: Math.round(b.y + b.height / 2),
      }
    }
    return {
      logo: r(logo),
      btn: r(btn),
      item: r(item),
      logoOp: getComputedStyle(logo).opacity,
      btnOp: getComputedStyle(btn).opacity,
    }
  })
  rec(
    g,
    '★★ 折叠按钮与菜单项同高（展开态 40px；收起态为同格 34px）',
    geo.btn.h === geo.item.h || geo.btn.h === 34,
    `按钮 ${geo.btn.h}px / 菜单项 ${geo.item.h}px`,
  )
    rec(
      g,
      '★★ 折叠按钮与 Logo 垂直同心、落在同一 Logo 格（收起态）',
      Math.abs(geo.btn.cy - geo.logo.cy) <= 1 && Math.abs(geo.btn.cx - geo.logo.cx) <= 1,
      `按钮(${geo.btn.cx},${geo.btn.cy}) Logo(${geo.logo.cx},${geo.logo.cy})`,
    )
  rec(
    g,
    '★ 默认显示 Logo、按钮透明',
    geo.logoOp === '1' && geo.btnOp === '0',
    `logo=${geo.logoOp} btn=${geo.btnOp}`,
  )

  /**
   * 悬停 Logo 位 → **侧栏自动展开**（2026-10-06 起，对账 #258）。
   *
   * ⚠️ 这里**换掉了旧断言**「悬停时 Logo 隐去、按钮出现（同格互换）」：
   * 那条属于"收起态 + 悬停"的稳态，而现在的悬停会在 100ms 后把侧栏**展开** ——
   * 那个互换态只存在于展开前的一瞬（CSS 过渡还没跑完），**按稳态去断言必然不稳**。
   * 现在的判据换成真正可观测、也真正有用的那条：**悬停后侧栏展开、折叠按钮可见可点**
   * （用户要的是"悬停就能拿到按钮"，不是"100ms 内换过图标"）。
   */
  const logoBox = await page.locator('[data-sidebar-logo]').boundingBox()
  await page.mouse.move(logoBox.x + logoBox.width / 2, logoBox.y + logoBox.height / 2)
  await sleep(450)
  const hovered = await page.evaluate(() => {
    const rail = document.querySelector('[data-app-sidebar]')
    return {
      width: Math.round(rail.getBoundingClientRect().width),
      open: rail.getAttribute('data-sidebar-open'),
      logoOp: getComputedStyle(rail.querySelector('[data-sidebar-logo]')).opacity,
      btnOp: getComputedStyle(rail.querySelector('[data-sidebar-toggle]')).opacity,
    }
  })
  rec(
    g,
    '★★ 悬停后侧栏展开、折叠按钮可见（新的可达路径）',
    hovered.open === 'true' && hovered.width === 240 && hovered.btnOp === '1',
    `open=${hovered.open} w=${hovered.width} btn=${hovered.btnOp}`,
  )

  // 移开 → Logo 回来
  await page.mouse.move(900, 500)
  await sleep(450)
  const away = await page.evaluate(() => {
    const rail = document.querySelector('[data-app-sidebar]')
    return {
      logoOp: getComputedStyle(rail.querySelector('[data-sidebar-logo]')).opacity,
      btnOp: getComputedStyle(rail.querySelector('[data-sidebar-toggle]')).opacity,
    }
  })
  rec(
    g,
    '★★ 移开后 Logo 回来、按钮隐去',
    away.logoOp === '1' && away.btnOp === '0',
    `logo=${away.logoOp} btn=${away.btnOp}`,
  )

  // ── 2) 项目封面 = 最后一张生成图 ──
  // 先跑一张图：配渠道 → 模板 → 生成
  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(500)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(1300)
  {
    const genNode = page.locator('[data-node-type="generation"]').first()
    const b = await genNode.boundingBox()
    await page.mouse.click(Math.round(b.x + 40), Math.round(b.y + 16))
    await sleep(800)
  }
  const panel = page.locator('[data-creation-panel]')
  {
    const ta = panelPrompt(panel)
    if (await ta.count()) {
      await ta.click()
      await ta.fill('封面冒烟')
      await ta.blur()
      await sleep(600)
    }
  }
  const beforeImgs = await page.locator('[data-node-asset]').count()
  const runBtn = panel.locator('[data-panel-run]').first()
  if (await runBtn.count()) await runBtn.evaluate((el) => el.click())
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    if ((await page.locator('[data-node-asset]').count()) > beforeImgs) break
  }
  await sleep(2500) // 等素材与 runRecord 落库

  await gotoProjects(page)
  /**
   * ⚠️ **轮询等封面出来，而不是睡固定 1.8s 后读一次**（2026-10-16 修假红）。
   *
   * 项目封面缩略图是**异步**生成的（解码 + 编码 WebP），"等固定时长"在并发跑全量时不够用：
   * 实测 3 路并发下这条报 `null`（卡片上还没有 `img/video`），**solo 重跑 14/14 全绿**。
   * 判据一个字没放宽（仍然要求封面用的是真图、且铺满容器），只是给它一个窗口。
   */
  const readCover = () =>
    page.evaluate(() => {
      const card = document.querySelector('[data-project-card]')
      if (!card) return null
      const media = card.querySelector('img, video')
      if (!media) return null
      const cs = getComputedStyle(media)
      const mb = media.getBoundingClientRect()
      const tb = media.parentElement.getBoundingClientRect()
      return {
        tag: media.tagName.toLowerCase(),
        objectFit: cs.objectFit,
        sameW: Math.abs(mb.width - tb.width) <= 1,
        sameH: Math.abs(mb.height - tb.height) <= 1,
      }
    })
  let cover = null
  for (let i = 0; i < 25; i += 1) {
    await sleep(400)
    cover = await readCover()
    if (cover) break
  }
  rec(g, '★★ 项目封面用了最近生成的图（不是占位网格）', !!cover, JSON.stringify(cover))
  rec(
    g,
    '★★ 封面 object-fit 是 cover（等比铺满，不是拉伸）',
    cover?.objectFit === 'cover',
    `object-fit=${cover?.objectFit}`,
  )
  rec(
    g,
    '★ 封面铺满卡片缩略图区域',
    !!cover && cover.sameW && cover.sameH,
    `对齐=${cover?.sameW}/${cover?.sameH}`,
  )

  await page.screenshot({ path: `${OUT}/91-g81-cover.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G84 全局字体统一（用户 2026-09-27 报「文字看起来没有参考站那么清晰」）。
 *
 * 根因不是配色：深色主文字对比度实测 15.79:1（远高于 WCAG 的 4.5:1）。
 * 真 bug 是**全项目从来没设过全局字体**——`base.css` 只做了 reset，
 * `body` 因此用浏览器默认（实测 Times New Roman），而**表单控件默认不继承字体**，
 * button / select / option 走 UA 样式表的 Arial。同屏两种字体 ⇒ 观感发脏发虚。
 *
 * 这一组为什么必须有：字体是**全局基线**，一处改坏会同时影响所有页面，
 * 而单测读不到 computed font（jsdom 不做样式继承），只能靠真机量。
 * 判据取「页面上出现的字体**种类数**」而不是「某个元素是不是某个字体」——
 * 后者只能钉住被点名的那一个，下次新增一处漏网控件照样静默回退。
 */
async function g84(browser) {
  const g = 'G84 全局字体统一'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /**
   * 收集页面上**直接带文本**的元素所用的字体。
   * 只看有直接文本子节点的元素：容器自身也算有 computed font，但用户读不到它的字。
   */
  const collectFonts = () =>
    page.evaluate(() => {
      const out = []
      for (const el of document.querySelectorAll('*')) {
        let txt = ''
        for (const n of el.childNodes) if (n.nodeType === 3) txt += n.textContent
        txt = txt.trim()
        if (!txt) continue
        const r = el.getBoundingClientRect()
        if (r.width === 0 || r.height === 0) continue
        out.push({
          tag: el.tagName,
          txt: txt.slice(0, 14),
          font: getComputedStyle(el).fontFamily.split(',')[0].replace(/"/g, '').trim(),
        })
      }
      return out
    })

  // 三个一级页都要查：字体是全局基线，任何一个页面漏设都是同一个 bug 的另一个落点
  const seenByFont = new Map()
  const total = []
  for (const url of ['/projects', '/settings', '/skills']) {
    await page.goto(`${BASE}${url}`, { waitUntil: 'networkidle' })
    await sleep(500)
    const rows = await collectFonts()
    total.push({ url, n: rows.length })
    for (const r of rows) {
      if (!seenByFont.has(r.font)) seenByFont.set(r.font, r)
    }
  }

  const fonts = [...seenByFont.keys()]
  rec(
    g,
    '★★ 全站只出现一种字体（不再 Times New Roman / Arial 混排）',
    fonts.length === 1,
    `字体种类=${fonts.length} [${fonts.join(' | ')}] 样本=${total.map((t) => `${t.url}:${t.n}`).join(' ')}`,
  )

  // 光「只有一种」还不够 —— 那一种必须真是应用字体，不是恰好统一成了浏览器默认
  const bodyFont = await page.evaluate(
    () => getComputedStyle(document.body).fontFamily.split(',')[0].replace(/"/g, '').trim(),
  )
  const tokenFont = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim().split(',')[0].replace(/"/g, ''),
  )
  rec(g, '★ body 用的是应用字体（不是浏览器默认）', bodyFont === tokenFont, `body=${bodyFont} 令牌=${tokenFont}`)

  // ★ 表单控件是最容易漏的一处：它们不继承字体，必须显式 `font: inherit`
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(500)
  const controlFonts = await page.evaluate(() => {
    const out = []
    for (const sel of ['button', 'select', 'option', 'input', 'textarea']) {
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect()
        if (r.width === 0 || r.height === 0) continue
        out.push({
          sel,
          font: getComputedStyle(el).fontFamily.split(',')[0].replace(/"/g, '').trim(),
          size: getComputedStyle(el).fontSize,
        })
      }
    }
    return out
  })
  const badControls = controlFonts.filter((c) => c.font !== tokenFont)
  rec(
    g,
    '★★ 表单控件（button/select/option/input）也用应用字体（不继承 ⇒ 必须显式 inherit）',
    controlFonts.length > 0 && badControls.length === 0,
    `控件=${controlFonts.length} 走偏=${badControls.length}${badControls.length ? ' 例:' + JSON.stringify(badControls[0]) : ''}`,
  )

  /**
   * 字号上调一档（2026-09-27）：body 13 → 14、label 12 → 13、chip 11 → 12。
   * 只钉**相对关系**（panel-title > body > label > chip）与「正文不再小于 14px」，
   * 不钉绝对值——设计令牌整体调整时不该整组变红，但「又缩回 12px」必须被抓到。
   */
  const scales = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement)
    const v = (n) => parseFloat(cs.getPropertyValue(n))
    return { body: v('--fs-body'), label: v('--fs-label'), chip: v('--fs-chip'), title: v('--fs-panel-title') }
  })
  rec(g, '★ 正文 ≥ 14px（用户嫌小，整体上调一档）', scales.body >= 14, `body=${scales.body}px`)
  rec(
    g,
    '★ 字号层级关系不变（panel-title > body > label > chip）',
    scales.title > scales.body && scales.body > scales.label && scales.label > scales.chip,
    JSON.stringify(scales),
  )

  await page.screenshot({ path: `${OUT}/99-g84-typography.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G85 项目页五列 / 16:9 / 多选（用户 2026-09-28）。
 *
 * 这组刻意不复用 G3 的数据上下文：G3 会做搜索 / 排序 / 单删，
 * 断言顺序一长就会掩盖“五列和选择模式”本身的问题。
 * 这里从空存储造 6 个项目，只验证项目页的视觉与批量交互。
 */
async function g85(browser) {
  const g = 'G85 项目页五列与多选'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  for (let i = 0; i < 6; i += 1) {
    await createProject(page)
    await gotoProjects(page)
  }

  const cards = page.locator('[data-new-card], [data-project-card]')
  await cards.first().waitFor({ state: 'visible', timeout: 5000 })
  const projectCards = page.locator('[data-project-card]')
  rec(g, '6 个项目卡片全部渲染', (await projectCards.count()) === 6, `count=${await projectCards.count()}`)

  const layout = await page.evaluate(() => {
    const workspace = document.querySelector('[data-app-workspace]')?.getBoundingClientRect()
    const gridEl = document.querySelector('[data-new-card]')?.parentElement
    const grid = gridEl?.getBoundingClientRect()
    const nodes = [...document.querySelectorAll('[data-new-card], [data-project-card]')]
    const firstFive = nodes.slice(0, 5).map((el) => el.getBoundingClientRect())
    const projects = [...document.querySelectorAll('[data-project-card]')].slice(0, 5).map((el) => el.getBoundingClientRect())
    const firstProjectCard = document.querySelector('[data-project-card]')
    const thumb = firstProjectCard?.firstElementChild?.getBoundingClientRect()
    const cardNameEl = [...document.querySelectorAll('[data-project-card]')]
      .map((card) => card.querySelector('[data-project-name]'))
      .find(Boolean)
    const cardMetaEl = [...document.querySelectorAll('[data-project-card]')]
      .map((card) => card.querySelector('[data-project-meta]'))
      .find(Boolean)
    const menuBtnEl = firstProjectCard?.querySelector('button[aria-label="项目菜单"]')
    const sectionTitleEl = document.querySelector('[data-projects-heading]')
    return {
      workspace: workspace ? { left: workspace.left, width: workspace.width } : null,
      grid: grid
        ? {
            left: grid.left,
            width: grid.width,
            right: grid.right,
            nodeScrollWidth: gridEl.scrollWidth,
            nodeClientWidth: gridEl.clientWidth,
          }
        : null,
      firstFive: firstFive.map((r) => ({ top: r.top, left: r.left, width: r.width })),
      projects: projects.map((r) => ({ top: r.top, left: r.left, width: r.width })),
      thumb: thumb ? { width: thumb.width, height: thumb.height } : null,
      titleStyle: sectionTitleEl
        ? {
            fontSize: getComputedStyle(sectionTitleEl).fontSize,
            lineHeight: getComputedStyle(sectionTitleEl).lineHeight,
            fontWeight: getComputedStyle(sectionTitleEl).fontWeight,
          }
        : null,
      cardNameStyle: cardNameEl
        ? {
            fontSize: getComputedStyle(cardNameEl).fontSize,
            fontWeight: getComputedStyle(cardNameEl).fontWeight,
          }
        : null,
      cardLines: cardNameEl && cardMetaEl
        ? {
            nameBottom: cardNameEl.getBoundingClientRect().bottom,
            metaTop: cardMetaEl.getBoundingClientRect().top,
            metaText: cardMetaEl.textContent?.trim() ?? '',
          }
        : null,
      menuStyle: menuBtnEl
        ? {
            width: Math.round(menuBtnEl.getBoundingClientRect().width),
            height: Math.round(menuBtnEl.getBoundingClientRect().height),
            borderWidth: getComputedStyle(menuBtnEl).borderTopWidth,
            radius: parseFloat(getComputedStyle(menuBtnEl).borderTopLeftRadius),
            background: getComputedStyle(menuBtnEl).backgroundColor,
            color: getComputedStyle(menuBtnEl).color,
          }
        : null,
      workbenchTags: document.querySelectorAll('[data-wb]').length,
      cardOverflow: firstProjectCard
        ? {
            scrollWidth: firstProjectCard.scrollWidth,
            clientWidth: firstProjectCard.clientWidth,
            nameScrollWidth: firstProjectCard.querySelector('[data-project-name]')?.scrollWidth ?? 0,
            nameClientWidth: firstProjectCard.querySelector('[data-project-name]')?.clientWidth ?? 0,
          }
        : null,
      firstIsNew: nodes[0]?.hasAttribute('data-new-card') ?? false,
    }
  })
  const tops = layout.firstFive.map((r) => r.top)
  const widths = layout.firstFive.map((r) => r.width)
  const sameRow = tops.filter((top) => Math.abs(top - tops[0]) <= 1).length
  /*
   * 用户 2026-09-28 最终口径是「卡片必须固定 303×180」。
   * 当前冒烟窗口的可用宽度放不下 5 张固定宽卡片，因此不能再要求一排五张；
   * 真正要守住的是尺寸不缩、栅格居中、按可用宽度自然换行，且不横向溢出。
   */
  rec(g, '★ 固定宽卡片按可用宽度自然换行，不缩小卡片', sameRow >= 1 && sameRow < 5, `sameRow=${sameRow}; tops=${tops.join(',')}`)
  rec(g, '★★ 每张项目卡片固定 303×180（用户 2026-09-28）', widths.every((w) => Math.abs(w - 303) <= 1), widths.join(','))
  rec(
    g,
    '★ 固定宽卡片栅格不横向溢出工作区',
    !!layout.workspace && !!layout.grid &&
      layout.grid.left >= layout.workspace.left - 1 &&
      layout.grid.right <= layout.workspace.left + layout.workspace.width + 1,
    layout.grid ? `grid=${layout.grid.left}..${layout.grid.right}; workspace=${layout.workspace.left}..${layout.workspace.left + layout.workspace.width}` : 'null',
  )

  /**
   * ★★ 滚动在**项目页内部**、滚动条**紧贴卡片右沿**（用户 2026-10-06 第 11 批第 6 条，对账 #287 → #310）。
   *
   * 用户看到的是"滚动条的上下两端漏在卡片圆角外面"。根因：滚动发生在上游的
   * `[data-app-workspace]`（那张**圆角卡**）自己身上，滚动条自然贴在卡片最右沿。
   * 修法两步：① 滚动**下沉**到 `.main`（工作区那层不再滚）；② 滚动条**紧贴卡片右沿**
   * （用户 2026-10-06 第 11 批第 6 条：「靠近工作区的边缘即可，应该就是第一个紧贴卡片（工作区）右沿」——
   * 于是上一轮那两条 16px 透明边框去掉了）。
   * "两端穿出圆角"改由**滚动条本体**解决：拇指做上下 8px 内缩（`::-webkit-scrollbar-thumb` 的透明边框）。
   * ⚠️ 那条内缩**没法用 `getComputedStyle` 断言**（伪元素不在元素的计算样式里）——
   * 它的判据是真窗口**像素扫描**（记在对账 #310：拇指首个灰点 y=57，卡片顶边 48 ⇒ 内缩 9px，完全在卡片内）。
   *
   * 判据里"工作区滚动高度 = 客户区高度"是关键：它证明**卡片这一层已经没有滚动条**，
   * 只比 border 宽度不足以说明这条（那可能只是加/去掉了边框、滚动还在上游）。
   */
  const pageScroll = await page.evaluate(() => {
    const pageEl = document.querySelector('[data-projects-drop]')
    const main = pageEl?.querySelector('main')
    const ws = document.querySelector('[data-app-workspace]')
    if (!main || !ws) return null
    const before = main.scrollTop
    main.scrollTop = 240
    const out = {
      overflowY: getComputedStyle(main).overflowY,
      borderRight: getComputedStyle(main).borderRightWidth,
      sh: main.scrollHeight,
      ch: main.clientHeight,
      scrolled: main.scrollTop > before,
      wsSh: ws.scrollHeight,
      wsCh: ws.clientHeight,
    }
    /* 量完复位：后面还有"悬浮出菜单"这类依赖位置的断言，别把它滚跑 */
    main.scrollTop = before
    return out
  })
  rec(
    g,
    '★★ 项目页滚动在页面内部（工作区这层不滚）+ 滚动条紧贴卡片右沿（无透明边框）—— 对账 #287 / #310',
    !!pageScroll &&
      pageScroll.overflowY === 'auto' &&
      pageScroll.borderRight === '0px' &&
      pageScroll.wsSh === pageScroll.wsCh &&
      (pageScroll.sh <= pageScroll.ch || pageScroll.scrolled),
    JSON.stringify(pageScroll),
  )
  rec(
    g,
    '★★ 网格在工作区内水平居中',
    !!layout.workspace && !!layout.grid &&
      Math.abs((layout.workspace.left + layout.workspace.width / 2) - (layout.grid.left + layout.grid.width / 2)) <= 2,
    JSON.stringify(layout),
  )
  rec(
    g,
    '★★ 项目封面实到 303×180，而不是只保持比例（Lovart 卡片口径，用户 2026-09-28）',
    !!layout.thumb &&
      Math.abs(layout.thumb.width - 303) <= 1 &&
      Math.abs(layout.thumb.height - 180) <= 1,
    layout.thumb ? `${layout.thumb.width.toFixed(1)}×${layout.thumb.height.toFixed(1)}` : 'null',
  )
  rec(g, '新建项目在网格第一张', layout.firstIsNew)
  rec(
    g,
    '★ “项目”标题 24px / 32px / 500（Lovart 口径，用户 2026-09-28）',
    JSON.stringify(layout.titleStyle) === JSON.stringify({ fontSize: '24px', lineHeight: '32px', fontWeight: '500' }),
    JSON.stringify(layout.titleStyle),
  )
  rec(
    g,
    '★ 项目名 14px / 500（Lovart 口径，用户 2026-09-28）',
    JSON.stringify(layout.cardNameStyle) === JSON.stringify({ fontSize: '14px', fontWeight: '500' }),
    JSON.stringify(layout.cardNameStyle),
  )
  rec(
    g,
    '★ 项目名与更新时间分两行，第二行含日期和节点数',
    !!layout.cardLines &&
      layout.cardLines.metaTop >= layout.cardLines.nameBottom &&
      /个节点/.test(layout.cardLines.metaText) &&
      !/画布|漫画/.test(layout.cardLines.metaText),
    JSON.stringify(layout.cardLines),
  )
  rec(
    g,
    '★ 卡片不再显示工作台标签胶囊',
    layout.workbenchTags === 0,
    `tags=${layout.workbenchTags}`,
  )
  rec(
    g,
    '★★ 项目菜单为 28×28 深色圆角方块、无描边',
    !!layout.menuStyle &&
      layout.menuStyle.width === 28 &&
      layout.menuStyle.height === 28 &&
      layout.menuStyle.borderWidth === '0px' &&
      layout.menuStyle.radius >= 8 &&
      layout.menuStyle.radius <= 10 &&
      layout.menuStyle.background !== 'rgba(0, 0, 0, 0)',
    JSON.stringify(layout.menuStyle),
  )
  rec(
    g,
    '真实项目卡片不横向溢出',
    !!layout.cardOverflow &&
      layout.cardOverflow.scrollWidth <= layout.cardOverflow.clientWidth + 1 &&
      layout.cardOverflow.nameScrollWidth <= layout.cardOverflow.nameClientWidth + 1,
    JSON.stringify(layout.cardOverflow),
  )

  // 窄工作区降列：缩窗口并展开侧栏，验证不再硬撑 5 列，且卡片不越出工作区。
  await page.setViewportSize({ width: 1050, height: 800 })
  await page.locator('[data-sidebar-toggle]').click()
  await sleep(400)
  const narrow = await page.evaluate(() => {
    const workspace = document.querySelector('[data-app-workspace]')?.getBoundingClientRect()
    const nodes = [...document.querySelectorAll('[data-new-card], [data-project-card]')]
    const top = Math.round(nodes[0]?.getBoundingClientRect().top ?? 0)
    const firstRow = nodes.filter((el) => Math.abs(Math.round(el.getBoundingClientRect().top) - top) <= 1)
    const right = Math.max(...nodes.map((el) => el.getBoundingClientRect().right))
    return { cols: firstRow.length, right, workspaceRight: workspace?.right ?? 0 }
  })
  rec(g, '★ 窄工作区自动降列、不横向溢出', narrow.cols < 5 && narrow.right <= narrow.workspaceRight + 1, JSON.stringify(narrow))
  await page.locator('[data-sidebar-toggle]').click()
  await page.setViewportSize({ width: 1280, height: 800 })
  await sleep(400)

  // 默认菜单隐藏；悬浮卡片后出现在右下角，并向上展开避免被卡片裁掉
  /**
   * ⚠️ **鼠标停靠点不能落在侧栏上**（2026-10-06 修）。
   *
   * 原来的停靠点是 `(0, 0)` —— 那正是**收起态侧栏的位置**，而侧栏现在
   * 「悬停即展开」（对账 #271）：鼠标一进去，100ms 后侧栏展开、工作区变窄、
   * 卡片整体左移 176px；再 220ms 后（鼠标已不在侧栏上）它又收回、卡片移回来。
   * 下面那条"悬浮卡片 → 菜单出现"的断言正好落在这段移动里：卡片从鼠标底下走掉，
   * 悬浮丢失、菜单开始淡出 ⇒ 读到 `opacity ≈ 0.6` 而不是 1（实测值）。
   *
   * 停到工作区**空白处**（卡片网格下方）就同等地"离开所有卡片"，但不惊动侧栏。
   */
  await page.mouse.move(640, 780)
  /*
   * 再把鼠标**停稳**：上一步的点击让鼠标留在侧栏上，离开后它要 220ms 才收回、
   * 收的过程还有 180ms 宽度过渡。不收完就悬浮卡片，卡片会在鼠标底下平移
   * （工作区宽度一变，卡片整体挪 176px），悬浮随之丢失。
   */
  await sleep(500)
  const firstCard = projectCards.first()
  const firstMenu = firstCard.locator('button[aria-label="项目菜单"]')
  const menuHidden = await firstCard.locator('button[aria-label="项目菜单"]').evaluate((el) => {
    const wrapper = el.parentElement
    const card = el.closest('[data-project-card]')
    return {
      opacity: wrapper ? getComputedStyle(wrapper).opacity : '1',
      rightGap: card ? card.getBoundingClientRect().right - wrapper.getBoundingClientRect().right : 999,
      bottomGap: card ? card.getBoundingClientRect().bottom - wrapper.getBoundingClientRect().bottom : 999,
    }
  })
  rec(g, '★★ 未悬浮时项目菜单隐藏', Number(menuHidden.opacity) === 0, JSON.stringify(menuHidden))
  await firstCard.hover()
  await sleep(250)
  const menuShown = await firstCard.locator('button[aria-label="项目菜单"]').evaluate((el) => {
    const wrapper = el.parentElement
    const card = el.closest('[data-project-card]')
    return {
      opacity: wrapper ? getComputedStyle(wrapper).opacity : '0',
      rightGap: card ? card.getBoundingClientRect().right - wrapper.getBoundingClientRect().right : 999,
      bottomGap: card ? card.getBoundingClientRect().bottom - wrapper.getBoundingClientRect().bottom : 999,
    }
  })
  rec(g, '★★ 悬浮后菜单出现在卡片右下角', Number(menuShown.opacity) === 1 && menuShown.rightGap <= 12 && menuShown.bottomGap <= 12, JSON.stringify(menuShown))
  await firstMenu.click()
  await sleep(200)
  const menuRect = await page.locator('[data-project-card] [role="menu"]').first().boundingBox()
  const buttonRect = await firstMenu.boundingBox()
  rec(g, '★ 菜单向上展开、不被卡片裁掉', !!menuRect && !!buttonRect && menuRect.y + menuRect.height <= buttonRect.y + 1, JSON.stringify({ menuRect, buttonRect }))
  await page.keyboard.press('Escape')
  /*
   * ⚠️ 别再用 `mouse.click(0, 0)` 当"点空白关菜单"（2026-10-06 第 13 批改，对账 #313）：
   * 浏览器里**没有标题栏** ⇒ (0,0) 就是侧栏的左上角。侧栏改成"悬停时是浮层、不推挤工作区"
   * 之后，这一点等于把鼠标停在侧栏上：预览铺到 240px，正好盖住「选择项目」按钮（实测它在 x≈168），
   * 下一次点击会被它拦下 —— Playwright 原话是 `aside … intercepts pointer events`。
   * 语义不变（还是"点空白关菜单"），只是把落点挪到**真正空着的**工作区左上角，并且先把鼠标移开。
   */
  await page.mouse.move(900, 750)
  await sleep(400)
  await page.locator('[data-app-workspace]').click({ position: { x: 30, y: 30 } })
  await sleep(200)

  await page.locator('[data-project-select-toggle]').click()
  rec(g, '★ 标题旁点击选择模式后出现底部批量栏', await page.locator('[data-project-bulk-bar]').isVisible())
  rec(g, '选择模式显示顶部勾选框', (await page.locator('[data-project-select-mark]').count()) === 6, `marks=${await page.locator('[data-project-select-mark]').count()}`)
  await page.locator('[data-project-select-all]').click()
  rec(g, '★ 全选当前 6 个项目', /已选择 6 项/.test(await page.locator('[data-project-bulk-bar]').innerText()), await page.locator('[data-project-bulk-bar]').innerText())
  await page.locator('[data-project-bulk-clear]').click()
  rec(g, '★ 清除后回到全选入口', await page.locator('[data-project-select-all]').isVisible())
  await page.locator('[data-project-bulk-bar] button').filter({ hasText: '取消' }).click()
  rec(g, '★ 取消退出选择模式并收起批量栏', !(await page.locator('[data-project-bulk-bar]').isVisible()))

  await page.locator('[data-project-select-toggle]').click()
  await projectCards.nth(0).click()
  await projectCards.nth(1).click()
  rec(g, '★ 点卡片只切换选中、不进入画布', page.url().endsWith('/projects') && /已选择 2 项/.test(await page.locator('[data-project-bulk-bar]').innerText()), page.url())
  await page.locator('[data-project-bulk-delete]').click()
  await page.locator('[data-project-bulk-confirm]').click()
  await sleep(500)
  rec(g, '★★ 确认删除后选中的两个项目消失', (await projectCards.count()) === 4, `left=${await projectCards.count()}`)
  rec(g, '删除后退出选择模式', !(await page.locator('[data-project-bulk-bar]').isVisible()))

  await page.screenshot({ path: `${OUT}/100-g85-projects-selection.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}


/**
 * G86 侧栏展开不跳动 + 四分组间距 + Lovart 对齐（用户 2026-09-28 四条）。
 *
 *  1) Logo 行 / 折叠图标 / 字体对齐 Lovart：折叠图标 20px，
 *     展开态折叠按钮右边缘与下方导航容器右边缘对齐。
 *  2) 侧栏导航图标与文字统一 `#efefef`（深色主题、选中与否都一样），
 *     只有「最近项目」小标题走二级文字色。
 *  3) 展开**不跳动**：Logo 与导航图标的横向 x 在收起/展开两态完全一致，
 *     容器与文字只向右扩展，折叠按钮再右移到与导航容器右对齐。
 *  4) 四个分组：Logo+折叠 / 新建项目 / 功能菜单 / 最近项目，组间距约 20px。
 *
 * 全部用**计算样式与几何**判定 —— 「跳没跳」「对齐没有」肉眼会被 1~2px 骗过去。
 */
async function g86(browser) {
  const g = 'G86 侧栏展开动效与 Lovart 对齐'
  const ctx = await newDarkCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await sleep(600)

  const rail = page.locator('[data-app-sidebar]')

  // ── 收起态：记录 Logo 与折叠按钮的几何 ──
  const collapsed = await page.evaluate(() => {
    const box = (sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), cx: Math.round(r.left + r.width / 2) }
    }
    /** 文字标签的"看不看得见"：收起态应当是**还在 DOM 里、但被淡出**（对账 #281） */
    const labelOf = (sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const cs = getComputedStyle(el)
      return { opacity: Number(cs.opacity), visibility: cs.visibility }
    }
    return {
      /**
       * 侧栏中轴（收起态 64px ⇒ 32）。用户 2026-10-06 第 11 批补了一条硬要求：
       * 「注意：图标不居中了」⇒ 收起态**每个图标**的中心都要落在这一条上。
       */
      railCenter: Math.round(
        (() => {
          const el = document.querySelector('[data-app-sidebar]')
          const r = el.getBoundingClientRect()
          return r.left + r.width / 2
        })(),
      ),
      logo: box('[data-sidebar-logo]'),
      toggle: box('[data-sidebar-toggle]'),
      firstIcon: box('[data-sidebar-item="/"] span'),
      newIcon: box('[data-sidebar-new] span'),
      settingsIcon: box('[data-sidebar-settings] span'),
      themeGlyph: box('[data-theme-toggle] span'),
      navLabel: labelOf('[data-sidebar-item="/"] span + span'),
    }
  })

  /**
   * ★★ **收起态所有图标水平居中**（用户 2026-10-06 第 11 批补：「注意：图标不居中了」）。
   *
   * 这条与"标签常驻不闪"原本冲突：标签一占宽度，`justify-content: center`
   * 就把"图标 + 标签"整体当内容居中（那时图标会被推出侧栏）。修法是把**内联标签压成零宽**
   * （`[data-sidebar-label] { flex: 0 0 0 }`）—— 标签仍在 DOM 里、仍然淡出，但不参与宽度计算。
   * 判据只认"每个图标的中心 = 侧栏中轴"（±1px），不看它挂在哪个按钮上。
   */
  const iconCenters = [
    ['Logo', collapsed.logo],
    ['新建 +', collapsed.newIcon],
    ['首页', collapsed.firstIcon],
    ['全局设置', collapsed.settingsIcon],
    ['主题', collapsed.themeGlyph],
  ]
  rec(
    g,
    '★★ 收起态所有图标水平居中（中心落在侧栏中轴 ±1px）',
    iconCenters.every(([, b]) => b && Math.abs(b.cx - collapsed.railCenter) <= 1),
    `中轴=${collapsed.railCenter} ` + iconCenters.map(([n, b]) => `${n}=${b?.cx ?? '?'}`).join(' / '),
  )

  await page.locator('[data-sidebar-toggle]').click()
  await sleep(600)
  rec(g, '展开态已打开', (await rail.getAttribute('data-sidebar-open')) === 'true')

  const expanded = await page.evaluate(() => {
    const box = (sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height), cx: Math.round(r.left + r.width / 2) }
    }
    const nav = document.querySelector('[data-sidebar-item="/"]')?.parentElement
    const navRect = nav?.getBoundingClientRect()
    const styleOf = (sel) => {
      const el = document.querySelector(sel)
      return el ? getComputedStyle(el) : null
    }
    const firstItemStyle = styleOf('[data-sidebar-item="/"]')
    const recentHeadStyle = styleOf('[data-sidebar-recent] > div')
    const head = document.querySelector('[data-sidebar-logo]')?.parentElement?.getBoundingClientRect()
    const newBtn = document.querySelector('[data-sidebar-new]')?.getBoundingClientRect()
    const recent = document.querySelector('[data-sidebar-recent]')?.getBoundingClientRect()
    const svg = document.querySelector('[data-sidebar-toggle] svg')?.getBoundingClientRect()
    return {
      logo: box('[data-sidebar-logo]'),
      toggle: box('[data-sidebar-toggle]'),
      toggleSvg: svg ? { width: Math.round(svg.width), height: Math.round(svg.height) } : null,
      firstIcon: box('[data-sidebar-item="/"] span'),
      newIcon: box('[data-sidebar-new] span'),
      settingsIcon: box('[data-sidebar-settings] span'),
      themeGlyph: box('[data-theme-toggle] span'),
      navLabel: (() => {
        const el = document.querySelector('[data-sidebar-item="/"] span + span')
        if (!el) return null
        const cs = getComputedStyle(el)
        return { opacity: Number(cs.opacity), visibility: cs.visibility }
      })(),
      navRight: navRect ? Math.round(navRect.right) : null,
      groups: {
        head: head ? { top: Math.round(head.top), bottom: Math.round(head.bottom) } : null,
        newBtn: newBtn ? { top: Math.round(newBtn.top), bottom: Math.round(newBtn.bottom) } : null,
        nav: navRect ? { top: Math.round(navRect.top), bottom: Math.round(navRect.bottom) } : null,
        recent: recent ? { top: Math.round(recent.top), bottom: Math.round(recent.bottom) } : null,
      },
      itemColor: firstItemStyle?.color ?? null,
      recentHeadColor: recentHeadStyle?.color ?? null,
    }
  })

  // ① 对齐：Logo x 不动，折叠按钮右边缘与导航容器右边缘对齐，图标 20px
  rec(
    g,
    /*
     * ⚠️ 判据从"**完全相等**"放宽到"**≤2px**"（2026-10-06 第 11 批）：
     * 用户新要求"收起态图标居中"，而在 64px 侧栏里居中（中轴 32）与展开态的
     * "与导航图标左对齐（x=20）"天然差 2px —— 两者不可兼得，2px 肉眼不可辨。
     */
    '★ 展开后 Logo 横向位置与收起态基本一致（≤2px：收起态居中 vs 展开态左对齐）',
    !!collapsed.logo && !!expanded.logo && Math.abs(collapsed.logo.left - expanded.logo.left) <= 2,
    `收起 x=${collapsed.logo?.left} 展开 x=${expanded.logo?.left}`,
  )
  rec(
    g,
    '★ 展开后导航图标横向位置与收起态基本一致（≤2px，同上）',
    !!collapsed.firstIcon && !!expanded.firstIcon && Math.abs(collapsed.firstIcon.left - expanded.firstIcon.left) <= 2,
    `收起 x=${collapsed.firstIcon?.left} 展开 x=${expanded.firstIcon?.left}`,
  )
  rec(
    g,
    '★ 折叠按钮右边缘与导航容器右边缘对齐（Lovart）',
    !!expanded.toggle && !!expanded.navRight && Math.abs(expanded.toggle.right - expanded.navRight) <= 1,
    `toggle.right=${expanded.toggle?.right} nav.right=${expanded.navRight}`,
  )
  rec(
    g,
    '★ 折叠图标 20×20',
    JSON.stringify(expanded.toggleSvg) === JSON.stringify({ width: 20, height: 20 }),
    JSON.stringify(expanded.toggleSvg),
  )

  /**
   * ── 折叠 / 展开"不闪"（用户 2026-10-06：「折叠和收起来会闪」，对账 #281）──
   *
   * 两条判据，缺一不可：
   *  ① **文字不卸载**：收起态它仍在 DOM 里（只是 `visibility: hidden` + `opacity: 0`）。
   *     老实现是跟着 `open` 瞬间挂载 / 卸载，而宽度有 180ms 过渡 ——
   *     展开那一帧 8 个标签已经就位、侧栏还只有 64px，每个都被裁出半截字，那就是"闪"。
   *  ② **图标落点不动**：收起 / 展开两种状态下，底部那几个"居中排"的按钮
   *     （新建 / 全局设置 / 主题）图标 x 必须一致 —— 它们原先用 `justify-content: center`，
   *     文字一挂上就被挤走（实测 x 从 23 掉到 -10，即图标被推出侧栏）。
   */
  rec(
    g,
    '★★ 收起态导航文字仍在 DOM 里（淡出而非卸载 —— 对账 #281）',
    !!collapsed.navLabel && collapsed.navLabel.visibility === 'hidden' && collapsed.navLabel.opacity === 0,
    JSON.stringify(collapsed.navLabel),
  )
  rec(
    g,
    '★★ 展开态导航文字淡入完成（可见）',
    !!expanded.navLabel && expanded.navLabel.visibility === 'visible' && expanded.navLabel.opacity === 1,
    JSON.stringify(expanded.navLabel),
  )
  const iconXs = [
    ['新建', collapsed.newIcon?.left, expanded.newIcon?.left],
    ['全局设置', collapsed.settingsIcon?.left, expanded.settingsIcon?.left],
    ['主题', collapsed.themeGlyph?.left, expanded.themeGlyph?.left],
  ]
  rec(
    g,
    /*
     * 容差 **4px**（不是 0）：收起态要求"图标居中"，展开态是"与导航图标左对齐"，
     * 两者的**左边缘**必然差一截，差值 = (40 − 图标宽)/2 − 8 + 图标宽/2 的余数 ——
     * 图标越窄差得越多（实测：新建 18px 差 2、全局设置 20px 差 2、主题那个 8px 字形差 3）。
     * 判据真正要守的是"**没有大跳**"（曾经是 23 → -10 那种被挤出去），4px 足以抓住它。
     */
    '★★ 折叠 / 展开时图标落点基本不动（新建 / 全局设置 / 主题三个都 ≤4px）',
    iconXs.every(([, a, b]) => a != null && b != null && Math.abs(a - b) <= 4),
    iconXs.map(([n, a, b]) => `${n} ${a}→${b}`).join(' / '),
  )

  // ② 配色：深色下导航图标/文字统一近白，最近项目标题走二级文字色
  rec(
    g,
    '★ 深色下导航项颜色 #efefef',
    expanded.itemColor === 'rgb(239, 239, 239)',
    expanded.itemColor,
  )
  rec(
    g,
    '★ “最近项目”走二级文字色（与导航项区分）',
    !!expanded.recentHeadColor && expanded.recentHeadColor !== expanded.itemColor,
    `recentHead=${expanded.recentHeadColor} nav=${expanded.itemColor}`,
  )

  // ③ 四分组间距约 20px
  const gs = expanded.groups
  const gaps = gs.head && gs.newBtn && gs.nav && gs.recent
    ? [
        gs.newBtn.top - gs.head.bottom,
        gs.nav.top - gs.newBtn.bottom,
        gs.recent.top - gs.nav.bottom,
      ]
    : []
  rec(
    g,
    '★★ 四个分组间距都约 20px（Logo / 新建 / 菜单 / 最近）',
    gaps.length === 3 && gaps.every((n) => Math.abs(n - 20) <= 3),
    gaps.map((n) => `${n}px`).join(', '),
  )

  await page.screenshot({ path: `${OUT}/101-g86-sidebar-lovart.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G115 画布外观（#379 C4/C5）：项目偏好 —— 底色 / 网格样式 / 节点内容字号
// ────────────────────────────────────────────────────────────
async function g115(browser) {
  const g = 'G115 画布外观'
  const ctx = await newCtx(browser, { acceptDownloads: true })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await page.goto(BASE, { waitUntil: 'networkidle' })
  await createProject(page)
  /* 等 hydrate 落定再建节点：画布挂载时先从库里读回图，
     这期间建出来的节点会被"读回的空图"覆盖掉（探针实测：不等就建 → 节点数 0）。 */
  await sleep(800)
  /* 新建的项目是空画布：先放一个提示词节点 —— 节点标题 / 正文字号的断言要有对象
     （与用户在画布上真正会做的动作一致，比直接写库更接近真实链路） */
  await page.locator('[data-toolbar-add]').click()
  await page.locator('[data-toolbar-menu-item="prompt"]').click()
  await sleep(600)

  /** 色令牌的**计算后**颜色：拿临时元素当尺子，不在测试里抄第二份色值 */
  const tokenRgb = (name) =>
    page.evaluate((n) => {
      const probe = document.createElement('div')
      probe.style.background = `var(${n})`
      document.body.appendChild(probe)
      const c = getComputedStyle(probe).backgroundColor
      probe.remove()
      return c
    }, name)
  const surface = page.locator('[data-canvas-surface]')
  const surfaceColor = () => surface.evaluate((el) => getComputedStyle(el).backgroundColor)
  const surfaceVar = (name) =>
    surface.evaluate((el, n) => getComputedStyle(el).getPropertyValue(n).trim(), name)
  const nodeCardColor = () =>
    page.locator('[data-node-id]').first().evaluate((el) => getComputedStyle(el).backgroundColor)
  /** React Flow 背景层的形状：点阵画 circle、细网格画 path、纯色档整层不在 */
  const bgShape = () =>
    page.evaluate(() => {
      const el = document.querySelector('.react-flow__background')
      if (!el) return 'none'
      if (el.querySelector('circle')) return 'dots'
      if (el.querySelector('path')) return 'lines'
      return 'other'
    })
  const titleSize = () =>
    page.locator('[data-flow-node-header] [data-node-title]').first().evaluate((el) => getComputedStyle(el).fontSize)
  const bodySize = () =>
    page.locator('[data-prompt-body]').first().evaluate((el) => getComputedStyle(el).fontSize)

  const bg0 = await surfaceColor()
  const grid0 = await surfaceVar('--canvas-grid-line')
  const card0 = await nodeCardColor()
  const slate = await tokenRgb('--canvas-tone-slate')
  rec(g, '默认画布底色 = 第 1 档（暖浅灰 / 石板灰）', bg0 === slate, `${bg0} vs ${slate}`)
  rec(g, '默认背景是点阵（与换引擎后的现状一致）', (await bgShape()) === 'dots', await bgShape())

  // 打开「全局设置 → 画布外观」：画布块在，控件齐全
  await page.locator('[data-sidebar-settings]').click()
  await sleep(350)
  await page.locator('[data-global-settings-tab="canvasLook"]').click()
  await sleep(350)
  /* 计数**限定在画布块内**：画布表面自己也带 data-canvas-tone / data-canvas-background
     （它是被设置的那一方），全局查会把画布本身也数进来（实测 7 档色调 / 4 档背景）。 */
  const lookPanel = page.locator('[data-canvas-look-panel]')
  const lookCounts = {
    backgrounds: await lookPanel.locator('[data-canvas-background]').count(),
    tones: await lookPanel.locator('[data-canvas-tone]').count(),
    customColors: await lookPanel.locator('[data-canvas-custom-color]').count(),
    customDots: await lookPanel.locator('[data-canvas-custom-dot]').count(),
    titleSizes: await lookPanel.locator('[data-node-title-size]').count(),
    bodySizes: await lookPanel.locator('[data-node-body-size]').count(),
    densities: await lookPanel.locator('[data-node-density]').count(),
  }
  rec(
    g,
    '★ 「画布外观」只留画布与节点外观（3 种背景 + 6 档色调 + 节点尺寸），文字设置不混入',
    (await lookPanel.count()) === 1 &&
      lookCounts.backgrounds === 3 &&
      lookCounts.tones === 6 &&
      lookCounts.customColors === 1 &&
      lookCounts.customDots === 1 &&
      lookCounts.titleSizes === 0 &&
      lookCounts.bodySizes === 0 &&
      lookCounts.densities === 3,
    `背景=${lookCounts.backgrounds} 色调=${lookCounts.tones} 自定义=${lookCounts.customColors} 点阵=${lookCounts.customDots} 标题档=${lookCounts.titleSizes} 正文档=${lookCounts.bodySizes} 尺寸档=${lookCounts.densities}`,
  )

  const defaultNodeCard = await nodeCardColor()
  await page.locator('[data-node-custom-color]').click()
  const nodeColorPicker = page.locator('[data-color-picker-target="node"]')
  await nodeColorPicker.locator('[data-color-hex-input]').fill('FFF4E6')
  await nodeColorPicker.locator('[data-color-confirm]').click()
  await sleep(300)
  const customNodeCard = await nodeCardColor()
  rec(
    g,
    '★★ 节点底色可手填 HEX，并同时作用于节点外框与内容井',
    customNodeCard === 'rgb(255, 244, 230)' &&
      (await surface.getAttribute('data-canvas-node-hex')) === '#fff4e6' &&
      (await surfaceVar('--node-fill')) === '#fff4e6' &&
      (await surfaceVar('--node-inset')) === '#fff4e6',
    `节点=${defaultNodeCard} → ${customNodeCard} / fill=${await surfaceVar('--node-fill')} inset=${await surfaceVar('--node-inset')}`,
  )
  await page.locator('[data-node-color-reset]').click()
  await sleep(250)
  rec(
    g,
    '★ 节点底色可恢复当前主题默认',
    (await nodeCardColor()) === defaultNodeCard &&
      (await surface.getAttribute('data-canvas-node-hex')) === null,
    `节点=${await nodeCardColor()}`,
  )

  /* 任意背景色：统一取色器改值，画布与派生网格线当帧更新 */
  await page.locator('[data-canvas-custom-color]').click()
  const canvasColorPicker = page.locator('[data-color-picker-target="canvas"]')
  await canvasColorPicker.locator('[data-color-hex-input]').fill('123456')
  await canvasColorPicker.locator('[data-color-confirm]').click()
  await sleep(350)
  const customBg = await surfaceColor()
  const customGrid = await surfaceVar('--canvas-grid-line')
  rec(
    g,
    '★★ 自定义底色工具可把画布换成任意 #123456，点阵跟随对应主题预设',
    (await surface.getAttribute('data-canvas-tone')) === 'custom' &&
      (await surface.getAttribute('data-canvas-custom-hex')) !== null &&
      customBg === 'rgb(18, 52, 86)' &&
      customGrid.length > 0 &&
      customGrid === grid0,
    `色调=${await surface.getAttribute('data-canvas-tone')} 背景=${customBg} 网格=${customGrid}`,
  )
  await page.locator('[data-canvas-custom-dot]').click()
  const canvasDotPicker = page.locator('[data-color-picker-target="canvas-dot"]')
  await canvasDotPicker.locator('[data-color-hex-input]').fill('11AA22')
  await canvasDotPicker.locator('[data-color-confirm]').click()
  await sleep(300)
  rec(
    g,
    '★★ 点阵色可独立自定义，不再从底色临时派生',
    (await surface.getAttribute('data-canvas-custom-dot-hex')) === '#11aa22' &&
      (await surfaceVar('--canvas-grid-line')) === '#11aa22',
    `点阵=${await surfaceVar('--canvas-grid-line')}`,
  )
  await page.locator('[data-canvas-custom-color]').click()
  await canvasColorPicker.locator('[data-color-hex-input]').fill('1234')
  await canvasColorPicker.locator('[data-color-hex-input]').press('Enter')
  await sleep(150)
  rec(
    g,
    '★ 非法 HEX 不清空当前颜色，并给出 3 / 6 位提示',
    (await canvasColorPicker.locator('[data-color-hex-input]').getAttribute('aria-invalid')) === 'true' &&
      (await canvasColorPicker.getByText('请输入 3 位或 6 位十六进制色值').count()) === 1 &&
      (await surfaceColor()) === customBg,
    `invalid=${await canvasColorPicker.locator('[data-color-hex-input]').getAttribute('aria-invalid')} color=${await surfaceColor()}`,
  )
  await canvasColorPicker.locator('[data-color-hex-input]').fill('ABCDEF')
  await canvasColorPicker.locator('[data-color-confirm]').click()
  await sleep(300)
  const hexColor = await surfaceColor()
  rec(
    g,
    '★★ 自定义颜色支持手填 HEX：ABCDEF 应用后画布变为 rgb(171,205,239)',
    hexColor === 'rgb(171, 205, 239)' &&
      (await surface.getAttribute('data-canvas-custom-hex')) === '#abcdef',
    `颜色=${hexColor}`,
  )

  // 换色调：画布底色与网格线都跟着变，节点卡片不变
  await page.locator('[data-canvas-tone="blue"]').click()
  await sleep(350)
  const bg1 = await surfaceColor()
  const grid1 = await surfaceVar('--canvas-grid-line')
  const card1 = await nodeCardColor()
  const blue = await tokenRgb('--canvas-tone-blue')
  rec(g, '★★ 点「蓝」：画布底色的计算值真的变蓝', bg1 === blue, `${bg0} → ${bg1}（期望 ${blue}）`)
  rec(g, '★★ 换底色时网格线跟着派生（不是写死的第二份颜色）', grid0 !== grid1 && grid1.length > 0, `${grid0} → ${grid1}`)
  rec(g, '★ 节点卡片底色不受影响（§4.1 红线：只动画布本身）', card1 === card0, `${card0} → ${card1}`)

  // 背景样式：点阵 → 细网格 → 纯色
  await page.locator('[data-canvas-background="grid"]').click()
  await sleep(350)
  rec(
    g,
    '★ 切细网格：背景层换成线',
    (await bgShape()) === 'lines' &&
      (await surface.getAttribute('data-canvas-background')) === 'grid',
    `属性=${await surface.getAttribute('data-canvas-background')} 形状=${await bgShape()}`,
  )
  await page.locator('[data-canvas-background="solid"]').click()
  await sleep(350)
  rec(g, '★ 切纯色：背景层不渲染（不是拿同色去盖）', (await bgShape()) === 'none')

  // 节点文字归入「字体与文字」：标题 14 → 18、正文 14 → 20
  await page.locator('[data-global-settings-back]').click()
  await page.locator('[data-global-settings-tab="typography"]').click()
  await sleep(300)
  const typographyPanel = page.locator('[data-font-panel]')
  rec(
    g,
    '★★ 「字体与文字」同时管理界面文字和项目节点文字',
    (await typographyPanel.locator('[data-node-title-size]').count()) === 4 &&
      (await typographyPanel.locator('[data-node-body-size]').count()) === 5,
    `标题档=${await typographyPanel.locator('[data-node-title-size]').count()} 正文档=${await typographyPanel.locator('[data-node-body-size]').count()}`,
  )
  const t0 = await titleSize()
  const b0 = await bodySize()
  await page.locator('[data-node-title-size="18"]').click()
  await page.locator('[data-node-body-size="20"]').click()
  await sleep(350)
  rec(g, '★★ 节点标题字号跟着设置变（14 → 18）', (await titleSize()) === '18px', `${t0} → ${await titleSize()}`)
  rec(g, '★★ 提示词正文字号跟着设置变（14 → 20）', (await bodySize()) === '20px', `${b0} → ${await bodySize()}`)

  // 本机主题偏好已拆到独立栏目，不再到「画布外观」里找控件
  await page.locator('[data-global-settings-back]').click()
  await page.locator('[data-global-settings-tab="appearance"]').click()
  await sleep(300)

  // 强调色 / 减少动效 / 显示小地图（#379 剩余项）：都是**本机**偏好
  const rootToken = (name) =>
    page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)
  const accentCount = await page.locator('[data-accent]').count()
  rec(
    g,
    '★★ 强调色仍为单一普通色板，共 8 档（不另列黑色系）',
    accentCount === 8,
    `色板=${accentCount}`,
  )
  await page.locator('[data-theme-choice="light"]').click()
  await sleep(250)
  const accentBefore = await rootToken('--accent')
  await page.locator('[data-accent="blue"]').click()
  await sleep(300)
  const accentAfter = await rootToken('--accent')
  const lightContrast = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.background = 'var(--node-contrast-bg)'
    probe.style.color = 'var(--node-contrast-text)'
    document.body.appendChild(probe)
    const style = getComputedStyle(probe)
    const color = { background: style.backgroundColor, color: style.color }
    probe.remove()
    return color
  })
  await page.locator('[data-theme-choice="dark"]').click()
  await sleep(300)
  const darkContrast = await page.evaluate(() => {
    const probe = document.createElement('div')
    probe.style.background = 'var(--node-contrast-bg)'
    probe.style.color = 'var(--node-contrast-text)'
    document.body.appendChild(probe)
    const style = getComputedStyle(probe)
    const color = { background: style.backgroundColor, color: style.color }
    probe.remove()
    return color
  })
  await page.locator('[data-theme-choice="light"]').click()
  await sleep(300)
  rec(
    g,
    '★★ 节点黑底按钮跟随强调色：浅色靛蓝 / 深色反白都取自 --accent',
    accentAfter !== accentBefore &&
      accentAfter.toLowerCase() === '#2f5ad9' &&
      lightContrast.background === 'rgb(47, 90, 217)' &&
      lightContrast.color === 'rgb(255, 255, 255)' &&
      darkContrast.background === 'rgb(143, 168, 255)' &&
      darkContrast.color === 'rgb(16, 20, 31)',
    `${accentBefore} → ${accentAfter} / 浅 ${JSON.stringify(lightContrast)} / 深 ${JSON.stringify(darkContrast)}`,
  )

  const motionToggle = page.locator('[data-motion-toggle]')
  const minimapToggle = page.locator('[data-minimap-toggle]')
  const minimap = page.locator('[data-canvas-minimap]')
  rec(
    g,
    '减少动效与显示小地图默认关闭，画布保留完整动效',
    !(await motionToggle.isChecked()) && !(await minimapToggle.isChecked()) &&
      (await minimap.count()) === 0 &&
      (await page.evaluate(() => document.documentElement.dataset.motion)) === 'full',
  )
  await motionToggle.check()
  await sleep(300)
  const motionFlag = await page.evaluate(() => document.documentElement.dataset.motion)
  const motionDur = await rootToken('--dur-panel')
  rec(
    g,
    '★★ 减少动效：时长令牌归零（状态变化仍保留，不做全局冻结）',
    motionFlag === 'reduced' && ['0ms', '0s'].includes(motionDur),
    `data-motion=${motionFlag} --dur-panel=${motionDur}`,
  )

  await minimapToggle.check()
  await minimap.waitFor({ state: 'visible' })
  await minimapToggle.uncheck()
  await minimap.waitFor({ state: 'detached' })
  rec(
    g,
    '★★ 显示小地图：关掉后小地图消失、画布本身还在',
    (await page.locator('[data-canvas-surface]').count()) === 1,
  )

  // 外观已拆分，节点密度回到「画布外观」设置
  await page.locator('[data-global-settings-back]').click()
  await page.locator('[data-global-settings-tab="canvasLook"]').click()
  await sleep(250)

  // 新节点默认尺寸档：宽敞档建出来的节点更宽（与已有节点比，避开缩放影响）
  await page.locator('[data-node-density="roomy"]').click()
  await sleep(250)
  /* 先关浮层再建节点：浮层盖在画布上，点工具栏会被那层 scrim 拦下（实测拦截整次点击） */
  await page.locator('[data-global-settings-close]').click()
  await sleep(350)
  const widthOf = (loc) => loc.evaluate((el) => el.getBoundingClientRect().width)
  const beforeW = await widthOf(page.locator('[data-node-type="prompt"]').first())
  await clickBlankCanvas(page)
  await page.locator('[data-toolbar-add]').click()
  await page.locator('[data-toolbar-menu-item="prompt"]').click()
  await sleep(450)
  const afterW = await widthOf(page.locator('[data-node-type="prompt"]').last())
  const ratio = beforeW > 0 ? afterW / beforeW : 0
  rec(
    g,
    '★★ 新节点默认尺寸档：宽敞档建出来的提示词节点宽 15%（240 → 276）',
    Math.abs(ratio - 1.15) < 0.02,
    `宽 ${Math.round(beforeW)} → ${Math.round(afterW)}（×${ratio.toFixed(3)}）`,
  )

  // 再选一次任意颜色，验证它也随项目落库，而不是只改运行时 CSS
  await page.locator('[data-sidebar-settings]').click()
  await page.locator('[data-global-settings-tab="canvasLook"]').click()
  await page.locator('[data-canvas-custom-color]').click()
  await page.locator('[data-color-picker-target="canvas"] [data-color-hex-input]').fill('654321')
  await page.locator('[data-color-picker-target="canvas"] [data-color-confirm]').click()
  await page.locator('[data-canvas-custom-dot]').click()
  await page.locator('[data-color-picker-target="canvas-dot"] [data-color-hex-input]').fill('D2D0CB')
  await page.locator('[data-color-picker-target="canvas-dot"] [data-color-confirm]').click()
  await page.locator('[data-node-custom-color]').click()
  await page.locator('[data-color-picker-target="node"] [data-color-hex-input]').fill('FFF4E6')
  await page.locator('[data-color-picker-target="node"] [data-color-confirm]').click()
  await sleep(300)
  await page.locator('[data-global-settings-close]').click()
  await sleep(250)

  // 刷新：偏好落在项目行里，回来还在
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(900)
  await page.locator('[data-sidebar-settings]').click()
  await page.locator('[data-global-settings-tab="appearance"]').click()
  await page.locator('[data-theme-choice="light"]').click()
  await page.locator('[data-global-settings-close]').click()
  await sleep(250)
  const persistedCustomTone = await surface.getAttribute('data-canvas-tone')
  const persistedCustomColor = await surface.getAttribute('data-canvas-custom-hex')
  const persistedCustomDot = await surface.getAttribute('data-canvas-custom-dot-hex')
  const persistedColor = await surfaceColor()
  const persistedNodeColor = await surface.getAttribute('data-canvas-node-hex')
  const persistedNodeCard = await nodeCardColor()
  rec(
    g,
    '★★ 刷新后偏好保持：项目偏好（项目行）+ 本机偏好（localStorage）都还在',
    persistedCustomTone === 'custom' &&
      persistedCustomColor === '#654321' &&
      persistedCustomDot === '#d2d0cb' &&
      persistedNodeColor === '#fff4e6' &&
      persistedNodeCard === 'rgb(255, 244, 230)' &&
      (await surface.getAttribute('data-canvas-background')) === 'solid' &&
      persistedColor === 'rgb(101, 67, 33)' &&
      (await titleSize()) === '18px' &&
      (await bodySize()) === '20px' &&
      (await rootToken('--accent')).toLowerCase() === '#2f5ad9' &&
      (await page.evaluate(() => document.documentElement.dataset.motion)) === 'reduced',
    `色调=${persistedCustomTone}/${persistedCustomColor} 点阵=${persistedCustomDot} 颜色=${persistedColor} 节点=${persistedNodeColor}/${persistedNodeCard} 背景=${await surface.getAttribute('data-canvas-background')} 标题=${await titleSize()} 正文=${await bodySize()} 强调=${await rootToken('--accent')}`,
  )

  await page.locator('[data-sidebar-settings]').click()
  await page.locator('[data-global-settings-tab="appearance"]').click()
  await page.locator('[data-theme-choice="dark"]').click()
  await sleep(250)
  const darkBeforeCustom = {
    background: await surface.getAttribute('data-canvas-custom-hex'),
    dot: await surface.getAttribute('data-canvas-custom-dot-hex'),
    node: await surface.getAttribute('data-canvas-node-hex'),
  }
  await page.locator('[data-global-settings-back]').click()
  await page.locator('[data-global-settings-tab="canvasLook"]').click()
  await page.locator('[data-canvas-custom-color]').click()
  await page.locator('[data-color-picker-target="canvas"] [data-color-hex-input]').fill('234567')
  await page.locator('[data-color-picker-target="canvas"] [data-color-confirm]').click()
  await page.locator('[data-canvas-custom-dot]').click()
  await page.locator('[data-color-picker-target="canvas-dot"] [data-color-hex-input]').fill('345678')
  await page.locator('[data-color-picker-target="canvas-dot"] [data-color-confirm]').click()
  await page.locator('[data-node-custom-color]').click()
  await page.locator('[data-color-picker-target="node"] [data-color-hex-input]').fill('456789')
  await page.locator('[data-color-picker-target="node"] [data-color-confirm]').click()
  await page.screenshot({ path: `${OUT}/115-canvas-look-panel-dark.png` })
  await page.locator('[data-global-settings-back]').click()
  await page.locator('[data-global-settings-tab="appearance"]').click()
  await page.locator('[data-theme-choice="light"]').click()
  await sleep(250)
  const lightAfterDarkEdit = {
    background: await surface.getAttribute('data-canvas-custom-hex'),
    dot: await surface.getAttribute('data-canvas-custom-dot-hex'),
    node: await surface.getAttribute('data-canvas-node-hex'),
  }
  await page.locator('[data-theme-choice="dark"]').click()
  await sleep(250)
  const darkAfterEdit = {
    background: await surface.getAttribute('data-canvas-custom-hex'),
    dot: await surface.getAttribute('data-canvas-custom-dot-hex'),
    node: await surface.getAttribute('data-canvas-node-hex'),
  }
  rec(
    g,
    '★★★★ 自定义底色、点阵与节点色按浅色 / 深色分别保存，切主题互不串值',
    darkBeforeCustom.background === null &&
      darkBeforeCustom.dot === null &&
      darkBeforeCustom.node === null &&
      lightAfterDarkEdit.background === '#654321' &&
      lightAfterDarkEdit.dot === '#d2d0cb' &&
      lightAfterDarkEdit.node === '#fff4e6' &&
      darkAfterEdit.background === '#234567' &&
      darkAfterEdit.dot === '#345678' &&
      darkAfterEdit.node === '#456789',
    JSON.stringify({ darkBeforeCustom, lightAfterDarkEdit, darkAfterEdit }),
  )
  await page.locator('[data-theme-choice="light"]').click()
  await sleep(200)
  await page.locator('[data-global-settings-back]').click()
  await page.locator('[data-global-settings-tab="canvasLook"]').click()
  await page.screenshot({ path: `${OUT}/115-canvas-look-panel-light.png` })
  await page.locator('[data-global-settings-close]').click()
  await sleep(250)

  // 导出项目：偏好随 .flow.json 走（C5 的"导出再导入跟着走"）
  await gotoProjects(page)
  await sleep(500)
  const dl = page.waitForEvent('download', { timeout: 8000 }).catch(() => null)
  await page.locator('[data-project-card] button[aria-label="项目菜单"]').first().click()
  await page.getByRole('menuitem', { name: '导出', exact: true }).click()
  const file = await dl
  if (!file) {
    rec(g, '★★ 画布偏好随项目导出（JSON 里有 canvasStyle）', false, '未捕获 download')
  } else {
    const saved = `${OUT}/${file.suggestedFilename()}`
    await file.saveAs(saved)
    const text = readFileSync(saved, 'utf8')
    rec(
      g,
      '★★ 画布偏好随项目导出（JSON 里有 canvasStyle：背景 / 色调 / 自定义色 / 两档字号 / 尺寸档）',
      text.includes('"canvasStyle"') &&
        text.includes('"background": "solid"') &&
        text.includes('"tone": "blue"') &&
        text.includes('"background": "#654321"') &&
        text.includes('"dot": "#d2d0cb"') &&
        text.includes('"background": "#234567"') &&
        text.includes('"dot": "#345678"') &&
        text.includes('"light": "#fff4e6"') &&
        text.includes('"dark": "#456789"') &&
        text.includes('"titleSize": 18') &&
        text.includes('"bodySize": 20') &&
        text.includes('"density": "roomy"'),
      text.includes('"canvasStyle"') ? 'canvasStyle 已写入导出文件' : '导出文件里没有 canvasStyle',
    )
  }

  await page.screenshot({ path: `${OUT}/115-g115-canvas-look.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G117 扩展包（#386 阶段一）：校验 → 装 → 平台规则生效 → 卸
// ────────────────────────────────────────────────────────────
async function g117(browser) {
  const g = 'G117 扩展包'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  const basePack = {
    format: 'qinghua.pack',
    version: 1,
    id: 'pack.smoke',
    displayName: '冒烟包',
    publisher: '冒烟',
    minAppVersion: '0.1.0',
    contents: {
      skills: [{ id: 'smoke-skill', name: '冒烟技能', content: '正文', inputMode: 'text' }],
      ecommercePlatforms: [
        {
          id: 'smoke-platform',
          name: '冒烟平台',
          group: 'china',
          ratios: ['1:1'],
          languages: ['zh-CN'],
          rules: '白底、产品居中。',
          updatedAt: '2026-10-09',
          sourceNote: '通用建议：未核实官方规则，按常见做法整理',
        },
      ],
    },
    permissions: [],
  }
  const importPack = async (pack) =>
    page.locator('[data-pack-file]').setInputFiles({
      name: 'pack.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(pack)),
    })

  // ① 面板在（设置 → 生成 → 扩展包）
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(500)
  await page.locator('[data-sidebar-settings]').click()
  await sleep(350)
  await page.locator('[data-global-settings-tab="packs"]').click()
  await sleep(350)
  rec(
    g,
    '★ 设置里有「扩展包」栏，且空态说得清它是干什么的',
    (await page.locator('[data-pack-panel]').count()) === 1 &&
      (await page.locator('[data-pack-empty]').count()) === 1,
  )

  // ② 安全边界：带权限声明的包拒收（不是忽略）
  await importPack({ ...basePack, permissions: ['fs'] })
  await sleep(500)
  const errText = await page.locator('[data-pack-errors]').innerText().catch(() => '')
  rec(
    g,
    '★★ 带权限声明的包被拒收（阶段一不执行代码）',
    errText.includes('不允许声明权限') && (await page.locator('[data-pack-pending]').count()) === 0,
    errText.replace(/\n/g, ' | ').slice(0, 60),
  )

  // ③ 合法包：摘要 + 预览 + 安装
  await importPack(basePack)
  await sleep(500)
  const summary = await page.locator('[data-pack-summary]').innerText().catch(() => '')
  const preview = await page.locator('[data-pack-preview]').innerText().catch(() => '')
  await page.locator('[data-pack-install]').click()
  await sleep(800)
  rec(
    g,
    '★★ 装之前先给内容清单（摘要 + 会新增几个），装完进「已安装」列表',
    summary.includes('1 个技能') &&
      summary.includes('1 条电商平台规则') &&
      preview.includes('新增 1 个') &&
      (await page.locator('[data-pack-item]').count()) === 1,
    `摘要=${summary.slice(0, 40)} 预览=${preview}`,
  )

  // ④ 技能真的进了技能库
  await page.keyboard.press('Escape')
  await sleep(250)
  await page.goto(`${BASE}/skills`, { waitUntil: 'networkidle' })
  await sleep(700)
  rec(
    g,
    '★★ 包装进来的技能出现在技能库里（不是只记了一笔清单）',
    (await page.getByText('冒烟技能').count()) > 0,
  )

  // ⑤ E3：包里的平台规则能在电商工作台选到
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(600)
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await sleep(900)
  const options = await page
    .locator('[data-ecommerce-platform] option')
    .evaluateAll((els) => els.map((e) => e.textContent))
  rec(
    g,
    '★★★ 扩展包带进来的平台规则，在电商工作台里能直接选（规则不必等应用发版）',
    options.includes('冒烟平台'),
    options.join(','),
  )

  // ⑥ 卸载：只删包内内容，清单清空
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(500)
  await page.locator('[data-sidebar-settings]').click()
  await sleep(350)
  await page.locator('[data-global-settings-tab="packs"]').click()
  await sleep(350)
  await page.locator('[data-pack-uninstall]').first().click()
  await sleep(800)
  rec(
    g,
    '★★ 卸载后已装列表清空，且状态里说明"只删了它装进来的内容"',
    (await page.locator('[data-pack-item]').count()) === 0 &&
      (await page.locator('[data-pack-status]').innerText().catch(() => '')).includes('已卸载'),
  )

  // ⑦ 卸载之后，平台规则应当从电商下拉里消失
  await page.keyboard.press('Escape')
  await sleep(250)
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(700)
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await sleep(900)
  const after = await page
    .locator('[data-ecommerce-platform] option')
    .evaluateAll((els) => els.map((e) => e.textContent))
  rec(g, '★ 卸载后平台规则不再出现在下拉里', !after.includes('冒烟平台'), after.join(','))

  await page.screenshot({ path: `${OUT}/117-g117-packs.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G118 新手引导与帮助（#388 / E7）：首次引导 → 跳过 → 帮助栏 → 重看 → 空画布模板
// ────────────────────────────────────────────────────────────
async function g118(browser) {
  const g = 'G118 新手引导 / 帮助 / 关于'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  /**
   * 本组要验"没看过"的那一档：把 newCtx 预置的标记清掉。
   *
   * ⚠️ **只在第一次导航时清**（用 sessionStorage 记一笔）：init script 每次导航都会跑，
   * 无条件清的话，"看过之后刷新不再弹"这条永远不成立 —— 刷新时标记又被删了
   *（第一版就是这么挂的，而且它还会让后面每一步都撞上模态）。
   */
  await page.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('g118-seeded')) {
        localStorage.removeItem('flow:onboarded')
        sessionStorage.setItem('g118-seeded', '1')
      }
      /**
       * 空画布卡片那个标记**每次导航都清**：newCtx 的 init script 每次都把它置上，
       * 而本组要验的正是"它该出现"这一档。引导标记不能这么清 —— 那会让
       * "看过之后刷新不再弹"永远不成立（第一版实测就是这么挂的）。
       */
      localStorage.removeItem('flow:canvasGuideDismissed')
    } catch {
      /* 忽略 */
    }
  })

  // ① 首次打开任意路由都弹引导（这里特意走项目页，不是画布页）
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(700)
  const steps = await page.locator('[data-getting-started] li').count()
  rec(
    g,
    '★★ 没看过引导时，打开应用就弹三步引导（首页 / 项目页也弹，不只画布）',
    (await page.locator('[data-getting-started]').count()) === 1 && steps === 3,
    `步骤=${steps}`,
  )

  // ② ①的按钮真能打开渠道配置（不是只写一句话）
  await page.locator('[data-onboarding-action]').click()
  await sleep(500)
  rec(
    g,
    '★★ 第一步的按钮真的打开「全局设置 → 渠道配置」，且引导自己关掉',
    (await page.locator('[data-global-settings-tab="channels"]').getAttribute('aria-pressed')) ===
      'true' && (await page.locator('[data-getting-started]').count()) === 0,
  )

  // ③ 看过标记落盘：刷新不再弹
  await page.keyboard.press('Escape')
  await sleep(300)
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(600)
  rec(g, '★ 看过之后刷新不再弹（标记落在本机）', (await page.locator('[data-getting-started]').count()) === 0)

  // ④ 帮助拆出快捷键独立栏目，两个页面各看一块
  await page.locator('[data-sidebar-settings]').click()
  await sleep(350)
  await page.locator('[data-global-settings-tab="shortcuts"]').click()
  await sleep(250)
  const shortcutRows = await page.locator('[data-shortcuts-panel] [class*="_row_"]').count()
  rec(g, '★★ 「设置 → 快捷键」列出全部快捷键', shortcutRows >= 12, `快捷键=${shortcutRows}`)

  await page.locator('[data-global-settings-tab="help"]').click()
  await sleep(350)
  const faqRows = await page.locator('[data-help-faq]').count()
  const versionText = await page.locator('[data-help-version]').innerText().catch(() => '')
  rec(
    g,
    '★★ 「设置 → 帮助」常见问题与版本更新都在',
    faqRows >= 5 && /当前版本 \d+\.\d+\.\d+/.test(versionText),
    `常见问题=${faqRows} 版本=${versionText.slice(0, 24)}`,
  )

  // ⑤ 重看：按钮把引导叫回来
  await page.locator('[data-help-replay]').click()
  await sleep(400)
  rec(g, '★★ 「重看新手引导」立刻把引导叫回来（可重看）', (await page.locator('[data-getting-started]').count()) === 1)
  await page.locator('[data-onboarding-skip]').click()
  await sleep(300)
  rec(g, '★ 跳过 = 关掉且不再自动弹（用户的明确选择，不该反复打扰）', (await page.locator('[data-getting-started]').count()) === 0)

  // ⑤b 关于与隐私（E6）：五段如实说明 + 隐私声明
  await page.locator('[data-global-settings-tab="about"]').click()
  await sleep(350)
  const aboutBlocks = await page.locator('[data-about-block]').count()
  const aboutText = await page.locator('[data-about-panel]').innerText().catch(() => '')
  rec(
    g,
    '★★ 「关于与隐私」五段说明都在（数据在哪 / 何时联网 / 凭据 / 卸载影响 / 开源许可）+ 隐私声明',
    aboutBlocks === 5 &&
      aboutText.includes('不收集') &&
      aboutText.includes('Apache-2.0') &&
      aboutText.includes('MIT'),
    `段数=${aboutBlocks}`,
  )
  rec(
    g,
    '★★ 关于面板按默认装配描述本机 shared-store，不再声称网页版存 IndexedDB',
    aboutText.includes('默认写入本机的 shared-store 权威库') &&
      aboutText.includes('具体数据目录以「设置 → 存储」显示为准') &&
      !aboutText.includes('网页版是浏览器的数据库（IndexedDB）'),
    `段数=${aboutBlocks}`,
  )
  rec(
    g,
    '★★ 关于面板只声明真实随包的 FFmpeg 许可，其余依赖许可指向依赖包',
    aboutText.includes('当前安装包单独附带 FFmpeg') &&
      aboutText.includes('其他第三方许可仍以各自依赖包中的 LICENSE 为准') &&
      aboutText.includes('Dexie 仅用于读取旧浏览器库迁移'),
    aboutText.slice(aboutText.indexOf('第三方组件与开源许可'), aboutText.indexOf('隐私声明')),
  )
  await page.screenshot({
    path: `${OUT}/118-about-license-${process.env.SMOKE_DARK === '1' ? 'dark' : 'light'}-${process.env.SMOKE_VIEWPORT === '1024' ? '1024' : '1440'}.png`,
  })

  /**
   * ⑥ 空画布：模板直达。
   *
   * 这里**不能**再把 `flow:onboarded` 清掉 —— 那会让模态重新弹出来，把建项目的按钮挡掉
   * （第一版就是这么挂的）。要用的是"看过引导、但还没选过模板"这一档：
   * 引导模态不弹，空画布卡片出现。
   */
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(500)
  await page.locator('[data-new-project]').first().click().catch(async () => {
    await page.locator('[data-new-card]').click()
    await page.locator('[data-new-workbench="canvas"]').click()
  })
  await page.waitForURL(/\/canvas\//)
  /*
   * 等卡片**真的挂上**再数，不拿固定等待赌它（全量第 46 轮第二轮实测：`sleep(900)` 之后
   * `[data-empty-canvas-guide]` 还没渲染 ⇒ 判据红，而紧接着"点模板"那一步却点得到 ——
   * 是**读得太早**，不是卡片没出现）。与「判据里有两段异步时各等各的」同一条纪律。
   */
  await page.locator('[data-empty-canvas-guide]').waitFor({ state: 'visible', timeout: 15000 }).catch(() => {})
  await page
    .locator('[data-empty-template="batch-img"]')
    .waitFor({ state: 'visible', timeout: 5000 })
    .catch(() => {})
  const picks = await page
    .locator('[data-empty-template]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-empty-template')))
  rec(
    g,
    '★★ 新用户的空画布给三个模板直达（批量出图 / 图生视频 / 图生图）',
    (await page.locator('[data-empty-canvas-guide]').count()) === 1 &&
      JSON.stringify(picks) === JSON.stringify(['batch-img', 'img2video', 'img2img']),
    picks.join(','),
  )
  /*
   * 命中区：这张卡片上的 `×`（aria-label「不用了」）实测曾是 **20×20** —— 全站唯一低于
   * WCAG 2.2 AA「目标尺寸（最小）」24×24 的控件（其余最小 28）。判据直接量**屏幕矩形**，
   * 因为用户点得到的就是它（面板那种 0.75 缩放也已经被 rect 算进去了）。
   */
  const closeBox = await page.locator('[data-empty-guide-close]').boundingBox()
  rec(
    g,
    '★★ 引导卡片的关闭按钮命中区 ≥ 24×24（WCAG 2.2 AA 目标尺寸）',
    !!closeBox && closeBox.width >= 24 && closeBox.height >= 24,
    closeBox ? `${closeBox.width}×${closeBox.height}` : '量不到',
  )
  await page.locator('[data-empty-template="batch-img"]').click()
  await sleep(900)
  const nodes = await page.locator('[data-node-id]').count()
  rec(
    g,
    '★★ 点模板后节点真的落下来，卡片自己消失（不是遮在画布上）',
    nodes > 0 && (await page.locator('[data-empty-canvas-guide]').count()) === 0,
    `节点=${nodes}`,
  )

  await page.screenshot({ path: `${OUT}/118-g118-onboarding.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G119 默认参数（#386 的 E4）：设置里存默认 → 新节点真的用它 → 记住开关关掉后不带走
// ────────────────────────────────────────────────────────────
async function g119(browser) {
  const g = 'G119 默认参数'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /** 从库里读一个节点行（判据落在**真落库的数据**上，不看界面显示） */
  const nodeRowOf = (id) => sharedRow(page, 'nodes', id)

  /** 新建一个生成节点，等落库后返回它的行 */
  const addGenerationNode = async () => {
    const add = page.locator('[data-toolbar-add]')
    await add
      .click({ timeout: 5000 })
      .catch(async () => add.evaluate((el) => el.click()))
    const addGeneration = page.locator('[data-toolbar-menu-item="generation"]')
    await addGeneration
      .click({ timeout: 5000 })
      .catch(async () => addGeneration.evaluate((el) => el.click()))
    await sleep(1600) // 800ms 防抖 + 余量
    const id = await page.locator('[data-node-id]').last().getAttribute('data-node-id')
    return nodeRowOf(id)
  }

  // 先配一条 mock 渠道（默认参数那条链只认**已启用**的渠道）
  await configureMockChannel(page)
  await sleep(600)

  // ① 面板在，且"当前默认"是真算出来的（不是空壳）
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(500)
  await page.locator('[data-sidebar-settings]').click()
  await sleep(350)
  await page.evaluate(() => {
    const settings = document.querySelector('[data-sidebar-settings]')
    settings?.click()
  })
  await page.evaluate(() => {
    window.__QINGHUA_OPEN_SETTINGS__?.('defaults')
  })
  await page.locator('[data-defaults-panel]').waitFor({ state: 'visible', timeout: 10000 })
  await sleep(500)
  const current = await page.locator('[data-defaults-current]').innerText().catch(() => '')
  rec(
    g,
    '★★ 「设置 → 默认参数」显示当前默认（渠道 + 模型），不是空壳',
    (await page.locator('[data-defaults-panel]').count()) === 1 &&
      current.includes('当前默认') &&
      !current.includes('还没有可用模型'),
    current.replace(/\n/g, ' ').slice(0, 60),
  )
  const defaultCategories = await page
    .locator('[data-defaults-category]')
    .allInnerTexts()
    .catch(() => [])
  rec(
    g,
    '★★ 默认参数按图片 / 视频 / 对话分成三类',
    defaultCategories.length === 3 &&
      defaultCategories.join('|') === '图片|视频|对话',
    defaultCategories.join(' / '),
  )
  const settingsType = await page.evaluate(() => {
    const styleOf = (selector) => {
      const el = document.querySelector(selector)
      if (!el) return null
      const style = getComputedStyle(el)
      return {
        size: style.fontSize,
        weight: style.fontWeight,
      }
    }
    return {
      title: styleOf('[data-settings-section-title]'),
      label: styleOf('[data-defaults-panel] h3'),
      body: styleOf('[data-defaults-panel] p'),
    }
  })
  rec(
    g,
    '★★ 设置右栏只使用三档文字：24/600 标题、14/600 分组、13/400 正文',
    settingsType.title?.size === '24px' &&
      settingsType.title.weight === '600' &&
      settingsType.label?.size === '14px' &&
      settingsType.label.weight === '600' &&
      settingsType.body?.size === '13px' &&
      settingsType.body.weight === '400',
    JSON.stringify(settingsType),
  )

  // ② 改默认：模型 + 比例 + 张数 → 保存
  await page.locator('[data-choice-picker="defaults-model"] button').click()
  const defaultModelChoice = page.locator('[data-choice-option]').first()
  const defaultModel = await defaultModelChoice.getAttribute('data-choice-option')
  await defaultModelChoice.click()
  await page.locator('[data-choice-picker="defaults-ratio"] button').click()
  await page.locator('[data-choice-option="4:3"]').click()
  await page.locator('[data-defaults-count]').fill('2')
  await page.locator('[data-defaults-save]').click()
  await sleep(500)
  rec(
    g,
    '★ 保存后有明确回执',
    (await page.locator('[data-defaults-status]').innerText().catch(() => '')).includes('已保存'),
  )

  // ③ 真建一个节点：库里的 model / ratio / count 就是刚保存的那套
  await page.keyboard.press('Escape')
  await sleep(300)
  await page.locator('[data-sidebar-item="/projects"]').click()
  await sleep(500)
  const newCard = page.locator('[data-new-project]').first()
  if (await newCard.count()) await newCard.click()
  else {
    await page.locator('[data-new-card]').click()
    await page.locator('[data-new-workbench="canvas"]').click()
  }
  await page.waitForURL(/\/canvas\//)
  await sleep(900)
  const row1 = await addGenerationNode()
  rec(
    g,
    '★★★ 保存的默认值真的落到新节点上（模型 / ratio=4:3 / count=2）',
    !!defaultModel &&
      row1?.data?.model === defaultModel &&
      row1?.data?.ratio === '4:3' &&
      row1?.data?.count === 2,
    JSON.stringify({ model: row1?.data?.model, ratio: row1?.data?.ratio, count: row1?.data?.count }),
  )

  // ④ 关掉「记住上次参数」→ 刷新后仍是关（选择要落盘）
  await page.locator('[data-sidebar-settings]').click()
  await sleep(350)
  await page.evaluate(() => {
    window.__QINGHUA_OPEN_SETTINGS__?.('defaults')
  })
  await page.locator('[data-defaults-panel]').waitFor({ state: 'visible', timeout: 10000 })
  await sleep(450)
  await page.locator('[data-defaults-memory]').uncheck()
  await sleep(400)
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(700)
  await page.locator('[data-sidebar-settings]').click()
  await sleep(350)
  await page.evaluate(() => {
    window.__QINGHUA_OPEN_SETTINGS__?.('defaults')
  })
  await page.locator('[data-defaults-panel]').waitFor({ state: 'visible', timeout: 10000 })
  await sleep(450)
  rec(
    g,
    '★★ 「记住上次参数」的选择落盘：刷新后仍是关',
    (await page.locator('[data-defaults-memory]').isChecked()) === false,
  )
  await page.keyboard.press('Escape')
  await sleep(300)

  // ⑤ 关掉之后：画布上改比例不再带走默认 —— 下一个新节点仍是 4:3
  await page.locator('[data-sidebar-item="/projects"]').click()
  await sleep(500)
  await page.locator('[data-project-card]').first().click()
  await page.waitForURL(/\/canvas\//)
  await sleep(1000)
  const firstNode = page.locator('[data-node-type="generation"]').first()
  await firstNode.locator('[data-node-body], [data-node-content], [data-node-title]').first().click()
  await page.locator('[data-creation-panel]').waitFor({ state: 'visible', timeout: 10000 })
  const panel = page.locator('[data-creation-panel]')
  await page.waitForFunction(
    () => document.querySelector('[data-creation-panel] [data-param-chip="ratio"], [data-creation-panel] [data-param-chip="gen-params"]'),
    { timeout: 10000 },
  )
  await pickParam(panel, 'ratio', '16:9')
  await sleep(400)
  const row2 = await addGenerationNode()
  rec(
    g,
    '★★★ 关掉记忆后，画布上随手改的 16:9 **不会**带走默认 —— 新节点仍是保存的 4:3',
    row2?.data?.ratio === '4:3',
    `新节点比例=${String(row2?.data?.ratio)}`,
  )

  await page.screenshot({ path: `${OUT}/119-g119-defaults.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G120 通知（#386 的 E5）：三档开关 → 真跑一趟看提示 → 关掉之后不再打扰
// ────────────────────────────────────────────────────────────
async function g120(browser) {
  const g = 'G120 通知'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /** 侧栏 → 设置 → 通知栏 */
  const openNotifyTab = async () => {
    await page.locator('[data-sidebar-settings]').click()
    await sleep(350)
    await page.locator('[data-global-settings-tab="notify"]').click()
    await sleep(400)
  }

  /**
   * 跑一趟并等它收口。
   *
   * 完成信号用「生成按钮回到空闲态」；产物另建承载节点时旧面板会卸载，
   * 就退化成 G22 用过的「有节点出图」判定（面板没了 = 这条链路走完了）。
   */
  const runOnceAndWait = async () => {
    const btn = panelRunBtn(page)
    await btn.click()
    await sleep(400) // 先让它进入运行态，免得把"还没开始"读成"已完成"
    for (let t = 0; t < 80; t++) {
      const label = await btn.getAttribute('aria-label').catch(() => '')
      if (label === '生成当前节点') return true
      if (label === null && (await page.locator('[data-node-asset]').count()) > 0) return true
      await sleep(250)
    }
    return false
  }

  // 一条 mock 渠道就够（默认参数与生成都只认已启用渠道）
  await configureMockChannel(page)
  await sleep(600)

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)
  const panel = await genPanel(page)
  await configureGenPanel(page, panel, '通知验收')

  // ① 默认开着 → 跑一趟真的弹「生成完成」（判据是**真跑一趟**，不是读代码）
  await panelRunBtn(page).click()
  const sawDone = await page
    .locator('[data-canvas-notice]')
    .filter({ hasText: '生成完成' })
    .waitFor({ state: 'visible', timeout: 20000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '★★★ 跑完一趟会弹「生成完成」页内提示（接线真的生效）', sawDone)

  /*
   * ①b/①c §4.5「动态播报」分档：**正常提示 = role=status（polite），错误提示 = role=alert（assertive）**。
   * 为什么要真造一条错误：只数 `[data-canvas-notice]` 的个数，改不改语气都绿 ——
   * 必须直接读那两条锚点（`data-notice-tone` / `role`），才知道"这一条是哪一档"。
   */
  const doneNotice = page.locator('[data-canvas-notice]').filter({ hasText: '生成完成' })
  const doneTone = await doneNotice.getAttribute('data-notice-tone').catch(() => null)
  const doneRole = await doneNotice.getAttribute('role').catch(() => null)
  rec(
    g,
    '★★★ 正常提示是 role=status（tone=info）：不是错误就不该嚷',
    doneTone === 'info' && doneRole === 'status',
    `tone=${doneTone} role=${doneRole}`,
  )

  const badDt = await page.evaluateHandle(() => {
    const dt = new DataTransfer()
    dt.items.add(new File([new Uint8Array([1, 2, 3])], 'note.txt', { type: 'text/plain' }))
    return dt
  })
  await page.locator('[data-canvas-surface]').dispatchEvent('dragover', { dataTransfer: badDt })
  await page
    .locator('[data-canvas-surface]')
    .dispatchEvent('drop', { dataTransfer: badDt, clientX: 700, clientY: 420 })
  const errNotice = page.locator('[data-canvas-notice]').filter({ hasText: '只支持图片' })
  const errVisible = await errNotice
    .waitFor({ state: 'visible', timeout: 5000 })
    .then(() => true)
    .catch(() => false)
  const errTone = await errNotice.getAttribute('data-notice-tone').catch(() => null)
  const errRole = await errNotice.getAttribute('role').catch(() => null)
  const errLive = await errNotice.getAttribute('aria-live').catch(() => null)
  rec(
    g,
    '★★★ 错误提示是 role=alert + aria-live=assertive（tone=error）：被拒绝也要被念出来',
    errVisible && errTone === 'error' && errRole === 'alert' && errLive === 'assertive',
    `可见=${errVisible} tone=${errTone} role=${errRole} aria-live=${errLive}`,
  )

  // ② 设置 → 通知：三档默认值 + 系统通知能力如实显示
  await openNotifyTab()
  const success = await page.locator('[data-notify-toggle="success"]').isChecked()
  const failure = await page.locator('[data-notify-toggle="failure"]').isChecked()
  const progress = await page.locator('[data-notify-toggle="progress"]').isChecked()
  rec(
    g,
    '★★ 三档默认：完成 / 失败开、批量进度关',
    (await page.locator('[data-notify-panel]').count()) === 1 && success && failure && progress === false,
    `success=${success} failure=${failure} progress=${progress}`,
  )

  const desktopEl = page.locator('[data-desktop-notify-state]')
  const desktopState = await desktopEl.getAttribute('data-desktop-notify-state').catch(() => null)
  const desktopText = await desktopEl.innerText().catch(() => '')
  rec(
    g,
    '★ 系统通知能力如实显示（四态之一 + 有说明文字）',
    ['granted', 'denied', 'default', 'unsupported'].includes(desktopState) &&
      desktopText.trim().length > 10,
    `${desktopState}: ${desktopText.replace(/\n/g, ' ').slice(0, 40)}`,
  )
  /**
   * 权限只能由**用户手势**申请：所以只有 default 态才该给按钮。
   * 其它三态给按钮就是"点了没用"的假按钮 —— 这条专门盯它。
   */
  const requestBtn = await page.locator('[data-desktop-notify-request]').count()
  rec(
    g,
    desktopState === 'default'
      ? '★ 还没允许时给「允许系统通知」按钮（权限由用户手势申请）'
      : '★ 非 default 态不给申请按钮（不给点了没用的按钮）',
    desktopState === 'default' ? requestBtn === 1 : requestBtn === 0,
    `state=${desktopState} 按钮=${requestBtn}`,
  )

  // ③ 关掉「生成完成」→ 刷新后仍是关（选择要落盘）
  await page.locator('[data-notify-toggle="success"]').uncheck()
  await sleep(400)
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(700)
  await openNotifyTab()
  rec(
    g,
    '★★ 「生成完成」的选择落盘：刷新后仍是关',
    (await page.locator('[data-notify-toggle="success"]').isChecked()) === false,
  )
  await page.keyboard.press('Escape')
  await sleep(300)

  // ④ 关掉之后再跑一趟：完成提示不再出现（分档真的管用）
  //    先选中那个生成节点 —— 创作面板是**跟着选中**出现的（刷新过一次，当前没有选中）
  await page.locator('[data-node-type="generation"]').first().click({ force: true })
  await sleep(500)
  const before = await page.locator('[data-node-asset]').count()
  const finished = await runOnceAndWait()
  // 提示是**即时**弹的：跑完再等 1.2s，会弹的话此刻一定在屏上（自动消失要 2.4s）
  await sleep(1200)
  const noticeCount = await page.locator('[data-canvas-notice]').count()
  const after = await page.locator('[data-node-asset]').count()
  rec(
    g,
    '★★★ 关掉「生成完成」后同一趟不再弹提示（分档真的管用）',
    finished && noticeCount === 0,
    `跑完=${finished} 提示=${noticeCount} 产物=${before}→${after}`,
  )

  await page.screenshot({ path: `${OUT}/120-g120-notify.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G121 全局设置版式（用户 2026-10-09）：
//   ① 所有栏目的左右边界统一到「渠道配置」那一档（内容区 24px 内距）；
//   ② 实色容器一律**不描边**；③ 浅色主题下容器必须有**实色底**（与页面底色分得开）。
// ────────────────────────────────────────────────────────────
async function g121(browser) {
  const g = 'G121 全局设置版式'
  const ctx = await newCtx(browser)
  /** 固定浅色：图三那条问题只在浅色下出现，暗色下 `--bg-surface` 本来就分得开 */
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem('flow:theme', 'light')
    } catch {
      /* 忽略 */
    }
  })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /**
   * 量当前栏目里所有「实色容器」的左右边界 / 描边 / 底色。
   *
   * 判据取自**眼睛看到的那一层**：有实色底、够宽够高、又不是铺满整条内容区的
   * 外层壳（那种是滚动容器本身）。这样量到的就是用户说的"边界"。
   */
  const measure = () =>
    page.evaluate(() => {
      const body = document.querySelector('[data-global-settings-body]')
      const content = body?.lastElementChild
      if (!content) return null
      const cb = content.getBoundingClientRect()
      const found = []
      const sectionBody = content.querySelector('[data-settings-section-body]') ?? content
      const panel = sectionBody.querySelector('[data-settings-panel]')
      const firstCard = panel?.querySelector(':scope > section')
      const cardStyle = firstCard ? getComputedStyle(firstCard) : null
      for (const el of sectionBody.querySelectorAll('*')) {
        const cs = getComputedStyle(el)
        if (cs.backgroundColor === 'rgba(0, 0, 0, 0)') continue
        const b = el.getBoundingClientRect()
        if (b.width < 320 || b.height < 40) continue
        if (b.width >= cb.width - 8 || el.clientWidth >= sectionBody.clientWidth - 8) continue
        found.push({
          left: Math.round(b.left),
          right: Math.round(b.right),
          height: Math.round(b.height),
          tag: el.tagName,
          cls: typeof el.className === 'string' ? el.className : '',
          border: cs.borderTopWidth,
          bg: cs.backgroundColor,
        })
      }
      return {
        contentBg: getComputedStyle(document.querySelector('[data-global-settings-panel]')).backgroundColor,
        content: { left: Math.round(cb.left), right: Math.round(cb.right) },
        cardPadding: cardStyle
          ? [cardStyle.paddingTop, cardStyle.paddingRight, cardStyle.paddingBottom, cardStyle.paddingLeft]
          : null,
        found,
      }
    })

  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(500)
  await page.locator('[data-sidebar-settings]').click()
  await sleep(400)

  const TABS = [
    'channels',
    'cli',
    'hosting',
    'storage',
    'appearance',
    'typography',
    'canvasLook',
    'backup',
    'snapshots',
    'defaults',
    'packs',
    'notify',
    'help',
    'shortcuts',
    'about',
  ]
  const rows = []
  const titleMismatches = []
  let stripBg = null
  for (const tab of TABS) {
    const tabButton = page.locator(`[data-global-settings-tab="${tab}"]`)
    const expectedTitle = (await tabButton.innerText()).trim()
    await tabButton.click()
    await sleep(320)
    const actualTitle = (await page.locator('[data-settings-section-title]').innerText()).trim()
    if (actualTitle !== expectedTitle) titleMismatches.push(`${tab}:${actualTitle}≠${expectedTitle}`)
    /**
     * 「渠道配置」要先**选中一条渠道**再量：不然右栏是空占位，
     * 「右边那块（基本信息 / 连接与鉴权）的描边也没了」这条根本没进量程。
     */
    if (tab === 'channels') {
      await page.locator('[data-channel-item]').first().click()
      await sleep(320)
    }
    const m = await measure()
    if (!m || m.found.length === 0) {
      rows.push({ tab, left: null, right: null, borders: -1, bg: null })
      continue
    }
    const primary = m.found.reduce((best, item) => {
      if (!best) return item
      const area = (item.right - item.left) * item.height
      const bestArea = (best.right - best.left) * best.height
      return area > bestArea ? item : best
    }, null)
    const left = primary.left
    const right = primary.right
    rows.push({
      tab,
      left,
      right,
      /** 这一栏量到了几个实色容器（写进详情：数量掉到 1 也能一眼看出来） */
      count: m.found.length,
      borders: m.found.filter(
        (x) => x.border !== '0px' && x.border !== '0px none' && x.bg !== m.contentBg,
      ).length,
      bg: m.found[0].bg,
      borderDetail: m.found
        .filter((x) => x.border !== '0px' && x.border !== '0px none' && x.bg !== m.contentBg)
        .map((x) => `${x.left}~${x.right} ${x.tag}.${x.cls} ${x.border} ${x.bg}`)
        .join(' | '),
      pageBg: m.contentBg,
      cardPadding: m.cardPadding,
    })
    if (tab === 'channels') stripBg = await page.locator('[data-settings-global-route]').evaluate((el) => getComputedStyle(el).backgroundColor)
  }

  rec(
    g,
    '★★ 每个栏目的页标题与左侧选中的栏目一致（备份 / 快照、帮助 / 快捷键不再串栏）',
    titleMismatches.length === 0,
    titleMismatches.length ? titleMismatches.join(' | ') : '15 / 15 一致',
  )

  const paddingBad = rows.filter(
    (row) =>
      row.tab !== 'channels' &&
      (!row.cardPadding || row.cardPadding.some((value) => value !== '16px')),
  )
  rec(
    g,
    '★★ 普通设置卡片统一 16px 内距（模型服务保留独立双栏工作区）',
    paddingBad.length === 0,
    paddingBad.length
      ? paddingBad.map((row) => `${row.tab}:${(row.cardPadding ?? []).join('/')}`).join(' | ')
      : '14 / 14 为 16px',
  )

  await page.locator('[data-global-settings-tab="notify"]').click()
  await sleep(220)
  const copyRhythm = await page.locator('[data-notify-panel] > section').first().evaluate((section) => {
    const heading = section.querySelector('h3')
    const description = heading?.nextElementSibling
    const content = description?.nextElementSibling
    if (!heading || !description || !content) return null
    const hs = getComputedStyle(heading)
    const ps = getComputedStyle(description)
    return {
      heading: [hs.fontSize, hs.fontWeight],
      body: [ps.fontSize, ps.fontWeight],
      headingToDescription: Math.round(description.getBoundingClientRect().top - heading.getBoundingClientRect().bottom),
      descriptionToContent: Math.round(content.getBoundingClientRect().top - description.getBoundingClientRect().bottom),
    }
  })
  rec(
    g,
    '★★ 文案节奏统一：分区标题 14/600 → 说明 13/400 → 内容',
    copyRhythm?.heading.join('/') === '14px/600' &&
      copyRhythm?.body.join('/') === '13px/400' &&
      copyRhythm.headingToDescription === 10 &&
      copyRhythm.descriptionToContent === 16,
    JSON.stringify(copyRhythm),
  )

  await page.locator('[data-global-settings-tab="appearance"]').click()
  await sleep(260)
  const rowRhythm = await page.locator('[data-theme-panel] [data-settings-row]').evaluateAll((rows) =>
    rows
      .map((row) => {
        const label = row.querySelector('[data-settings-row-label]')
        const description = row.querySelector('[data-settings-row-description]')
        const control = row.querySelector('[data-settings-row-control]')
        if (!label || !description) return null
        const ls = getComputedStyle(label)
        const ds = getComputedStyle(description)
        const labelBox = label.getBoundingClientRect()
        const descriptionBox = description.getBoundingClientRect()
        const controlBox = control?.getBoundingClientRect()
        return {
          label: [ls.fontSize, ls.fontWeight],
          body: [ds.fontSize, ds.fontWeight, ds.lineHeight],
          labelToBody: Math.round(descriptionBox.top - labelBox.bottom),
          bodyLineExtra:
            Math.round((Number.parseFloat(ds.lineHeight) - Number.parseFloat(ds.fontSize)) * 10) / 10,
          controlRightGap: controlBox ? Math.round(row.getBoundingClientRect().right - controlBox.right) : null,
        }
      })
      .filter(Boolean),
  )
  rec(
    g,
    '★★ 标签与正文固定 10px：三种右侧控件不再改变左侧文字栈',
    rowRhythm.length >= 2 &&
      rowRhythm.every(
        (row) =>
          row.label.join('/') === '13px/500' &&
          row.body.slice(0, 2).join('/') === '13px/400' &&
          row.labelToBody === 10 &&
          row.labelToBody > row.bodyLineExtra &&
          row.controlRightGap === 0,
      ),
    JSON.stringify(rowRhythm),
  )

  await page.locator('[data-global-settings-tab="typography"]').click()
  await sleep(260)
  const settingsRowsAligned = await page
    .locator('[data-font-panel] [data-settings-row]')
    .evaluateAll((rows) =>
      rows.map((row) => {
        const label = row.querySelector('[data-settings-row-label]')?.getBoundingClientRect()
        const control = row.querySelector('[data-settings-row-control]')?.getBoundingClientRect()
        return {
          labelLeft: label ? Math.round(label.left) : null,
          controlRight: control ? Math.round(control.right) : null,
        }
      }),
    )
  const fontLabelEdges = [...new Set(settingsRowsAligned.map((row) => row.labelLeft))]
  const fontControlEdges = [...new Set(settingsRowsAligned.map((row) => row.controlRight))]
  rec(
    g,
    '★★ 字体与文字页所有设置行共用同一左基线与右控件边界',
    settingsRowsAligned.length >= 5 &&
      fontLabelEdges.length === 1 &&
      fontControlEdges.length === 1,
    JSON.stringify({ fontLabelEdges, fontControlEdges }),
  )

  await page.locator('[data-global-settings-tab="help"]').click()
  await sleep(260)
  const faqRhythm = await page.locator('[data-help-panel] li').first().evaluate((qa) => {
    const question = qa.firstElementChild
    const answer = qa.lastElementChild
    if (!question || !answer || question === answer) return null
    const qs = getComputedStyle(question)
    const as = getComputedStyle(answer)
    return {
      question: [qs.fontSize, qs.fontWeight],
      answer: [as.fontSize, as.fontWeight, as.lineHeight],
      gap: Math.round(answer.getBoundingClientRect().top - question.getBoundingClientRect().bottom),
      lineExtra:
        Math.round((Number.parseFloat(as.lineHeight) - Number.parseFloat(as.fontSize)) * 10) / 10,
    }
  })
  rec(
    g,
    '★★ FAQ 问答间距大于答案换行间距，问题和答案不再粘成一段',
    faqRhythm?.question.join('/') === '13px/600' &&
      faqRhythm?.answer.slice(0, 2).join('/') === '13px/400' &&
      faqRhythm.gap === 10 &&
      faqRhythm.gap > faqRhythm.lineExtra,
    JSON.stringify(faqRhythm),
  )

  const controlSizes = {}
  for (const [tab, selector] of [
    ['channels', '[data-route-strategy]'],
    ['cli', '[data-cli-panel] button'],
    ['canvasLook', '[data-canvas-background]'],
    ['typography', '[data-node-title-size]'],
    ['notify', '[data-desktop-notify-request], [data-desktop-notify-test]'],
  ]) {
    await page.locator(`[data-global-settings-tab="${tab}"]`).click()
    await sleep(220)
    controlSizes[tab] = await page.locator(selector).evaluateAll((els) =>
      [...new Set(els.map((el) => Math.round(el.getBoundingClientRect().height)))],
    )
  }
  rec(
    g,
    '★★ 常规操作按钮统一 32px 高（模型服务 / CLI / 画布外观 / 节点文字 / 通知）',
    Object.values(controlSizes).every(
      (heights) => heights.length === 1 && heights[0] === 32,
    ),
    JSON.stringify(controlSizes),
  )

  const ref = rows.find((r) => r.tab === 'channels')
  const bad = rows.filter((r) => r.left !== ref.left || r.right !== ref.right)
  rec(
    g,
    '★★ 十五栏的左右边界与「渠道配置」完全一致（内容区 24px 内距）',
    ref.left !== null && bad.length === 0,
    bad.length
      ? bad.map((r) => `${r.tab}:${r.left}~${r.right}`).join(' ') + `（基准 ${ref.left}~${ref.right}）`
      : `全部 ${ref.left}~${ref.right}｜各栏量到容器数 ${rows.map((r) => `${r.tab}:${r.count}`).join(' ')}`,
  )

  const bordered = rows.filter((r) => r.borders !== 0)
  rec(
    g,
    '★★ 实色容器一律不描边（十五栏逐栏量 borderTopWidth）',
    bordered.length === 0,
    bordered.length
      ? bordered.map((r) => `${r.tab}:${r.borders} ${r.borderDetail}`).join(' | ')
      : '全部 0px',
  )

  rec(
    g,
    '★★ 浅色主题下容器有实色底：选路策略不再与页面同色（图三那条）',
    stripBg !== null && stripBg !== 'rgba(0, 0, 0, 0)' && stripBg !== rows[0].pageBg,
    `选路条=${stripBg} 页面=${rows[0].pageBg}`,
  )

  // 渠道菜单选中项：**只靠底色**，不许有可见描边（用户 2026-10-09）
  await page.locator('[data-global-settings-tab="channels"]').click()
  await sleep(300)
  await page.locator('[data-channel-item]').first().click()
  await sleep(300)
  const itemBorder = await page
    .locator('[data-channel-selected="true"]')
    .first()
    .evaluate((el) => {
      const cs = getComputedStyle(el)
      return `${cs.borderTopWidth}/${cs.borderTopColor}`
    })
    .catch(() => 'none')
  rec(
    g,
    '★ 渠道菜单选中项没有可见描边（只剩底色）',
    /^1px\/(rgba\(0, 0, 0, 0\)|transparent)$/.test(itemBorder),
    itemBorder,
  )

  await page.screenshot({ path: `${OUT}/121-g121-settings.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G122 字体面板（用户 2026-10-09 的三问）：
//   ① 它控制哪一部分 / 不控制什么，面板要如实写；② 一份文件只承载一个字重 ——
//   给同一字族补粗体后，`@font-face` 里真的多一条 700；③ 删字族时两份一起走、回落系统字体。
// ────────────────────────────────────────────────────────────
async function g122(browser) {
  const g = 'G122 字体面板'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /* 用系统里真实存在的字体文件跑导入链路（假字节会让 FontFace.load 失败、规则也就不生成） */
  const REGULAR = 'C:/Windows/Fonts/segoeui.ttf'
  const BOLD = 'C:/Windows/Fonts/segoeuib.ttf'
  const hasFonts = existsSync(REGULAR) && existsSync(BOLD)

  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(500)
  await page.locator('[data-sidebar-settings]').click()
  await sleep(350)
  await page.locator('[data-global-settings-tab="typography"]').click()
  await sleep(450)

  const scope = await page.locator('[data-font-scope]').innerText().catch(() => '')
  rec(
    g,
    '★★ 面板如实写清控制范围（管什么 / 不管什么）',
    /界面/.test(scope) && /节点字族/.test(scope) && /命令日志/.test(scope) && /生成图片/.test(scope),
    scope.replace(/\n/g, ' ').slice(0, 70),
  )
  const weightNote = await page.locator('[data-font-weight-note]').innerText().catch(() => '')
  rec(
    g,
    '★★ 粗细说明在（一份文件一个字重 / 合成 vs 真字形）',
    /粗体文件/.test(weightNote) && /真粗体/.test(weightNote) && /可变字体/.test(weightNote),
    weightNote.replace(/\n/g, ' ').slice(0, 70),
  )

  if (!hasFonts) {
    rec(g, '（跳过）系统字体文件不在，导入链路没法验', true, REGULAR)
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
    await ctx.close()
    return
  }

  /** 注入到 head 的那份 `@font-face` 规则（provider 写完才读得到内容） */
  const rules = () =>
    page.evaluate(() => document.getElementById('qh-user-fonts')?.textContent ?? '')
  const stack = () =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim(),
    )

  // ① 导入常规体：只声明 400（旧版谎报 100 900 ⇒ 标题与正文一样粗）
  await page.locator('[data-font-file]').setInputFiles(REGULAR)
  await sleep(1200)
  const items = await page.locator('[data-font-option]').count()
  const css1 = await rules()
  rec(
    g,
    '★★★ 导入常规体：列表多一条，@font-face 只声明 400（不再谎报整段区间）',
    items === 2 && /font-weight:400/.test(css1) && !/100 900/.test(css1),
    `列表项=${items} 规则=${css1.replace(/\n/g, ' ').slice(0, 60)}`,
  )

  // ② 补粗体：同一字族多一条 700
  const chooser = page.waitForEvent('filechooser')
  await page.locator('[data-font-bold-add]').click()
  await (await chooser).setFiles(BOLD)
  await sleep(1200)
  const boldState = await page
    .locator('[data-font-bold-state]')
    .first()
    .getAttribute('data-font-bold-state')
  const css2 = await rules()
  const weights = [...css2.matchAll(/font-weight:([^;}]+)/g)].map((m) => m[1].trim())
  rec(
    g,
    '★★★ 补粗体：同一字族里多一条 700（真字形，不靠浏览器合成）',
    boldState === 'yes' && weights.includes('400') && weights.includes('700'),
    `粗体态=${boldState} 规则字重=${weights.join('/')}`,
  )

  // ③ 字体栈用的是**共享字族名**，且选中的是常规体那一份
  const family = (/font-family:'([^']+)'/.exec(css2) ?? [])[1] ?? ''
  const stack2 = await stack()
  rec(
    g,
    '★★ 字体栈用字族名（常规 + 粗体共享），选中的不是粗体那一份',
    family !== '' && stack2.split(',')[0] === `'${family}'`,
    `字族=${family} 栈=${stack2.slice(0, 40)}`,
  )
  /* 截图留在"常规 + 粗体都在"这一刻，比删完之后更有信息量 */
  await page.screenshot({ path: `${OUT}/122-g122-fonts.png` })

  // ④ 删字族：常规 + 粗体一起删，界面回落系统字体
  await page.locator('[data-font-remove]').first().click()
  await sleep(1000)
  const after = await page.locator('[data-font-option]').count()
  const css3 = await rules()
  const stack3 = await stack()
  rec(
    g,
    '★★ 删字族：两份文件一起走，界面回落系统字体',
    after === 1 && css3.trim() === '' && stack3.startsWith('"Segoe UI Variable"'),
    `列表项=${after} 栈=${stack3.slice(0, 30)}`,
  )

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G123 工作区与设置外观（用户 2026-10-10 那 10 条里已落地的几条）：
//   #3 滚动条贴工作区右沿 · #5 画布/电商分类 · #6 左右面板保留背景框（与外层分层）
//   #8 设置左导航图标 · #9 素材页铺满（瀑布流左右不留白）
// ────────────────────────────────────────────────────────────
async function g123(browser) {
  const g = 'G123 工作区与设置外观'
  /* 宽视口是判据的一部分：1520 封顶只有宽屏才看得出来 */
  const ctx = await newCtx(browser, { viewport: { width: 1800, height: 900 } })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  const box = (sel) =>
    page
      .locator(sel)
      .first()
      .evaluate((n) => {
        const r = n.getBoundingClientRect()
        const cs = getComputedStyle(n)
        return {
          x: Math.round(r.x),
          right: Math.round(r.right),
          maxW: cs.maxWidth,
          bg: cs.backgroundColor,
        }
      })

  // ① #3：`.main` 右沿 = 工作区右沿（滚动条不再画在居中内容框上）
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(700)
  const ws = await box('[data-app-workspace]')
  const main = await box('main')
  rec(
    g,
    '★★ 项目页滚动条贴工作区右沿（`.main` 铺满，不再被 1520 居中框截住）',
    main.right === ws.right && main.maxW === 'none',
    `工作区右沿=${ws.right} .main 右沿=${main.right} max-width=${main.maxW}`,
  )

  /**
   * ② #5：各建一个画布项目与电商项目，验证分类筛选与卡片标签。
   *
   * ⚠️ 顺序有讲究：**先建电商**。项目页在"一个项目都没有"时渲染的是空态引导，
   * 网格里的「新建项目」卡（`[data-new-card]`）根本不在 DOM 里 —— 先有电商项目，
   * 项目页才会给出网格，才能从网格里建画布项目。
   */
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(500)
  const ecommerceProject = (await sharedRows(page, 'projects')).find(
    (project) => project.workbench === 'ecommerce' && !project.deletedAt,
  )
  if (ecommerceProject) await page.goto(`${BASE}/ecommerce/${ecommerceProject.id}`, { waitUntil: 'networkidle' })
  else await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(700)
  /**
   * 最近项目必须回到项目自己的工作台（对账 #399）。
   *
   * 旧实现无脑 `navigate('/canvas/' + id)`：电商 / 漫剧项目从侧栏进入时会掉进
   * 节点画布，"两个独立工作区"在第一个入口就破了。判据直接看 URL 前缀。
   */
  await page.locator('[data-app-sidebar]').hover()
  await sleep(350)
  await ensureSidebarOpen(page)
  const ecGroup = page.locator('[data-project-tree-group-id="recent"]')
  const ecRecent = ecGroup.locator('[data-project-tree-workbench="ecommerce"]').first()
  const ecRecentCount = await ecRecent.count()
  await ecRecent.locator('button').first().click()
  await page.waitForURL(/\/ecommerce\//, { timeout: 10000 }).catch(() => {})
  rec(
    g,
    '★★ 侧栏「最近项目」点电商项目回到电商工作台（不再掉进画布）',
    ecRecentCount > 0 && /\/ecommerce\//.test(page.url()),
    `最近项=${ecRecentCount} URL=${new URL(page.url()).pathname}`,
  )
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(500)
  await page.locator('[data-new-card]').click()
  await sleep(300)
  await page.locator('[data-new-workbench="canvas"]').click()
  await page.waitForURL(/\/canvas\//)
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(800)
  const filters = await page
    .locator('[data-projects-kind-filter]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-projects-kind-filter')))
  const kinds = await page
    .locator('[data-project-workbench]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-project-workbench')))
  /**
   * 类型**只落在卡片根的数据属性上**，筛选条按它过滤；卡片里**不画**类型胶囊 ——
   * 用户 2026-09-28 对着截图定稿过「名称与『相对日期 · N 个节点』两行，删除工作台标签胶囊」
   * （对账 #40 / G85）。这条断言连 meta 文案一起量：塞回胶囊就会在这里红。
   */
  const metaTexts = await page
    .locator('[data-project-meta]')
    .evaluateAll((els) => els.map((e) => e.textContent?.trim() ?? ''))
  rec(
    g,
    '★★ 项目页有「全部 / 画布 / 电商 / 漫剧」分类，卡片带类型属性（且 meta 行不塞类型胶囊）',
    JSON.stringify(filters) === JSON.stringify(['all', 'canvas', 'ecommerce', 'storyboard']) &&
      kinds.includes('canvas') &&
      kinds.includes('ecommerce') &&
      metaTexts.length > 0 &&
      metaTexts.every((t) => !/画布|电商|漫剧|漫画/.test(t)),
    `筛选=${filters.join(',')} 卡片类型=${kinds.join(',')} meta=${metaTexts.join(' | ')}`,
  )
  await page.locator('[data-projects-kind-filter="ecommerce"]').click()
  await sleep(400)
  const shown = await page
    .locator('[data-project-workbench]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-project-workbench')))
  rec(
    g,
    '★★ 点「电商」只剩电商项目（不是只换个高亮）',
    shown.length > 0 && shown.every((k) => k === 'ecommerce'),
    shown.join(','),
  )

  // ③ #9：素材页 `.main` 铺满（不再 1520 封顶 ⇒ 瀑布流左右不留空）
  await page.goto(`${BASE}/assets`, { waitUntil: 'networkidle' })
  await sleep(700)
  const ws2 = await box('[data-app-workspace]')
  const main2 = await box('main')
  rec(
    g,
    '★★ 素材页 .main 铺满工作区（瀑布流用满宽度，左右不留白）',
    main2.right === ws2.right && main2.maxW === 'none',
    `工作区右沿=${ws2.right} .main 右沿=${main2.right} max-width=${main2.maxW}`,
  )

  /**
   * ③b #9：**横竖间距必须一样**（用户实测「上下间距和左右间距不一致」）。
   *
   * 真因：卡片有 1px 边框而 `width:100%` 走的是 content-box ⇒ 外框比列宽大 2px，
   * 两侧各吃掉 1px 列间距（实测水平 18 / 垂直 20）。修法是给卡片加 `box-sizing: border-box`。
   * 判据用**真实渲染出来的间距**，不看 CSS 声明 —— 声明一直是 20/20，问题就出在盒模型上。
   */
  const seededGapRows = await page.evaluate(() => {
    const bin = atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    )
    const bytes = { __qhType: 'u8', base64: btoa(bin) }
    const now = Date.now()
    const sizes = [
      [300, 200],
      [300, 420],
      [300, 300],
      [300, 520],
      /* 宽视口下列数多：卡片少于"列数 + 1"就量不到同列的第二张（垂直间距会测不出来） */
      [300, 240],
      [300, 460],
      [300, 340],
      [300, 400],
    ]
    const assets = []
    const lib = []
    sizes.forEach(([w, h], i) => {
      assets.push({ id: `g123-p${i}`, hash: `g123-p${i}`, mime: 'image/png', bytes, width: w, height: h })
      lib.push({
        id: `g123-p${i}`,
        hash: `g123-p${i}`,
        mime: 'image/png',
        bytes: bin.length,
        width: w,
        height: h,
        savedAt: now - i * 1000,
        prompt: `间距探针 ${i}`,
        ratio: '1:1',
        quality: 'high',
        model: 'image-pro',
        channelId: 'ch-x',
      })
    })
    return { assets, lib }
  })
  await sharedBulkPut(page, 'assets', seededGapRows.assets)
  await sharedBulkPut(page, 'assetLibrary', seededGapRows.lib)
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(900)
  await page.locator('[data-assets-quick="saved"]').click()
  await sleep(700)
  const gaps = await page.locator('[data-assets-grid]').first().evaluate((n) => {
    const cards = [...n.children].map((c) => c.getBoundingClientRect())
    const first = cards[0]
    /* 同列的第二张：x 相同、y 更靠下 —— 别用下标猜（多列是"按列顺序"流的） */
    const sameCol = cards.find((c) => Math.abs(c.x - first.x) < 1 && c.y > first.y + 1)
    const otherCol = cards.find((c) => Math.abs(c.x - first.x) > 1)
    return {
      vertical: sameCol ? sameCol.y - (first.y + first.height) : null,
      horizontal: otherCol ? otherCol.x - (first.x + first.width) : null,
    }
  })
  rec(
    g,
    '★★ 瀑布流横竖间距一致（实测，±1px；修前是 18 vs 20）',
    gaps.vertical !== null && gaps.horizontal !== null && Math.abs(gaps.vertical - gaps.horizontal) <= 1,
    `水平=${gaps.horizontal?.toFixed(1)}px 垂直=${gaps.vertical?.toFixed(1)}px`,
  )

  /** ③c 失败 RunRecord 保留在底层，但素材页不再渲染失败卡。 */
  const failedRuns = await page.evaluate(() => {
    const now = Date.now()
    const long =
      '用产品图中的这款纸箱制作详情图 用途：详情页 —— 详情页：按卖点分段表达，信息层级清楚 ' +
      '目标平台：Amazon；主图常见要求：纯白背景、产品占画面主体、不叠加促销文字；' +
      '副图可含场景与细节；文案语言跟随站点。（规则来源：通用建议：未核实官方规则，按常见做法整理，' +
      '更新于 2026-10-09）文案语言：中文简体 输出：5 张，比例 9:16 硬约束：不改变产品的外观、颜色、' +
      '材质与结构（以产品图为准）；不编造参数、认证、功效与价格；画面文字只用指定语言，不出现乱码与拼写错误'
    const runs = Array.from({ length: 6 }, (_, i) => ({
      id: `g123-failed-${i}`,
      nodeId: `g123-failed-node-${i}`,
      projectId: 'g123-p0',
      version: 1,
      createdAt: now - i * 60_000,
      status: 'failed',
      inputs: [],
      params: { prompt: long, ratio: '9:16', quality: 'medium' },
      outputHashes: [],
      fingerprint: `g123-fp-${i}`,
      taskId: `g123-task-${i}`,
      durationMs: 1200,
      sentChannelId: 'ch-x',
      sentModel: 'Qwen-Image-Edit',
    }))
    return runs
  })
  await sharedBulkPut(page, 'runRecords', failedRuns)
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(900)
  await page.locator('[data-assets-quick="all"]').click()
  await sleep(600)
  const failedCards = await page.locator('[data-history-failed]').count()
  const failedRunsKept = (await sharedRows(page, 'runRecords')).filter((row) =>
    String(row.id ?? '').startsWith('g123-failed-'),
  ).length
  rec(
    g,
    '★★ 失败 RunRecord 保留，但失败卡和「生成失败」入口都不再出现在素材页',
    failedCards === 0 &&
      failedRunsKept === 6 &&
      (await page.locator('[data-assets-quick="failed"]').count()) === 0,
    `失败卡=${failedCards} 底层记录=${failedRunsKept}`,
  )

  // ④ 两套主题下「工作区与页面同底」+ 15 个栏目都有图标
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => localStorage.setItem('flow:theme', t), theme)
    await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
    await sleep(500)
    await page.locator('[data-sidebar-settings]').click()
    await sleep(350)
    await page.locator('[data-global-settings-tab="channels"]').click()
    await sleep(450)
  /* 连接与鉴权只在选中某条渠道时渲染；先选第一条。 */
    const firstChannel = page.locator('[data-channel-item]').first()
    if ((await firstChannel.count()) > 0) {
      await firstChannel.click()
      await sleep(350)
    }
    const panel = await box('[data-global-settings-panel]')
    const workarea = await box('[data-settings-workarea]')
    const sidebar = await box('[data-settings-sidebar]')
    const icons = await page.locator('[data-global-settings-tab] svg').count()
    const tabs = await page.locator('[data-global-settings-tab]').count()
    rec(
      g,
      `${theme === 'light' ? '浅色' : '深色'}：工作区与服务列表分层 + 每个栏目都有图标`,
      panel.bg === workarea.bg &&
        sidebar.bg !== workarea.bg &&
        icons === tabs &&
        tabs === 15,
      `浮层底=${panel.bg} 工作区底=${workarea.bg} 服务列表底=${sidebar.bg} 图标=${icons}/${tabs}`,
    )
    await page.keyboard.press('Escape')
    await sleep(250)
  }

  await page.screenshot({ path: `${OUT}/123-g123-workspace.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G125 设置搜索（对账 #385 的"搜索基线"）：
//   用户找设置时想的是**事情**不是栏目名 —— 敲"字体"要能直达「外观与体验」，
//   敲不存在的词给一句话（不留空白菜单），重新打开浮层不残留上一次的词。
// ────────────────────────────────────────────────────────────
async function g125(browser) {
  const g = 'G125 设置搜索'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  const tabIds = () =>
    page
      .locator('[data-global-settings-tab]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-global-settings-tab')))

  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(500)
  await page.locator('[data-sidebar-settings]').click()
  await sleep(400)

  const search = page.locator('[data-global-settings-search]')
  rec(g, '★ 左导航有搜索框（对账 #385）', (await search.count()) === 1)
  rec(g, '空搜索时十五栏都在', (await tabIds()).length === 15, `tabs=${(await tabIds()).length}`)

  /** ① 按"事情"搜：标签里正有"字体"，直接命中「字体与文字」 */
  await search.fill('字体')
  await sleep(250)
  const hit = await tabIds()
  rec(
    g,
    '★★ 敲「字体」直达「字体与文字」',
    JSON.stringify(hit) === JSON.stringify(['typography']),
    `tabs=${hit.join(',')}`,
  )

  /** ② 搜索结果点得动：右侧真的切过去（不是只把菜单过滤了） */
  await page.locator('[data-global-settings-tab="typography"]').click()
  await sleep(400)
  rec(
    g,
    '★ 点搜索结果真的切到那一栏（右侧出现字体范围说明）',
    (await page.locator('[data-font-scope]').count()) >= 1,
  )

  /** ③ 搜不到：给一句话，而不是留一片空白菜单 */
  await search.fill('zzz-查不到的东西')
  await sleep(250)
  rec(
    g,
    '★ 搜不到时给一句话（不留空白菜单）',
    (await page.locator('[data-global-settings-search-empty]').count()) === 1 &&
      (await tabIds()).length === 0,
    `空态=${await page.locator('[data-global-settings-search-empty]').count()} tabs=${(await tabIds()).length}`,
  )

  /** ④ 清空按钮：菜单恢复完整 */
  await page.locator('[data-global-settings-search-clear]').click()
  await sleep(250)
  rec(g, '★ 清空后菜单恢复十五栏', (await tabIds()).length === 15, `tabs=${(await tabIds()).length}`)

  /** ⑤ 关掉再打开：不残留上一次的词（残留会让人以为设置丢了） */
  await search.fill('字体')
  await sleep(200)
  await page.keyboard.press('Escape')
  await sleep(300)
  await page.locator('[data-sidebar-settings]').click()
  await sleep(400)
  rec(
    g,
    '★ 重新打开：搜索框是空的、十五栏都在（不残留上次的词）',
    (await search.inputValue()) === '' && (await tabIds()).length === 15,
    `value="${await search.inputValue()}" tabs=${(await tabIds()).length}`,
  )

  await page.screenshot({ path: `${OUT}/125-g125-settings-search.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G126 回收站「清理 N 天前」（对账 #409）：
//   删除 → 进回收站可还原；**只有用户点两下**才真删，而且只删超期的那些（含级联表）。
// ────────────────────────────────────────────────────────────
async function g126(browser) {
  const g = 'G126 回收站清理'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const cards = page.locator('[data-project-card]')
  const trashItems = page.locator('[data-projects-trash-item]')

  /** 读库里某个项目的节点行数（验级联真的清了） */
  const nodesOf = async (projectId) => {
    const rows = await sharedRows(page, 'nodes')
    return rows.filter((row) => row?.projectId === projectId).length
  }

  /** 把某个项目的删除时间改成 N 天前（模拟"放了很久"） */
  const backdate = async (projectId, days) => {
    const row = await sharedRow(page, 'projects', projectId)
    if (!row) return false
    return sharedPut(page, 'projects', {
      ...row,
      deletedAt: Date.now() - days * 24 * 60 * 60 * 1000,
    })
  }

  await gotoProjects(page)
  await sleep(400)

  /** 建两个项目：第一个走空态模板卡，第二个走「新建项目」卡 */
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-new-card]').click()
  await sleep(250)
  await page.locator('[data-new-workbench="canvas"]').click()
  await page.waitForURL(/\/canvas\//)
  await gotoProjects(page)
  await sleep(500)
  rec(g, '先建两个项目（后面要删进回收站）', (await cards.count()) === 2, `cards=${await cards.count()}`)

  /** 多选删掉两个（删除 = 软删，进回收站） */
  await page.locator('[data-project-select-toggle]').click()
  await cards.nth(0).click()
  await cards.nth(1).click()
  await page.locator('[data-project-bulk-delete]').click()
  await page.locator('[data-project-bulk-confirm]').click()
  await sleep(500)
  rec(g, '两个项目都从列表消失（软删，不是真删）', (await cards.count()) === 0)

  /** 打开回收站：两个都在，且**还没超期时不该出现清理按钮** */
  await page.locator('[data-projects-trash-toggle]').click()
  await sleep(400)
  rec(g, '★ 回收站里有 2 个（删除是可逆的）', (await trashItems.count()) === 2, `items=${await trashItems.count()}`)
  rec(
    g,
    '★ 都没超期时不出现「清理 30 天前」按钮（不诱导用户删东西）',
    (await page.locator('[data-projects-trash-purge-old]').count()) === 0,
  )

  /** 把一个改成 31 天前删的，重开回收站让它重新读一次 */
  const oldId = await trashItems.first().getAttribute('data-projects-trash-item')
  rec(g, '拿到那条项目的 id（后面按 id 断言它被清掉）', !!oldId, `${oldId}`)
  await backdate(oldId, 31)
  await page.locator('[data-projects-trash-toggle]').click()
  await sleep(250)
  await page.locator('[data-projects-trash-toggle]').click()
  await sleep(450)
  const purgeOld = page.locator('[data-projects-trash-purge-old]')
  const purgeLabel = (await purgeOld.count()) === 1 ? (await purgeOld.innerText()).trim() : ''
  rec(
    g,
    '★★ 超期的那条让按钮出现，并把要清几个写在按钮上',
    /清理\s*30\s*天前/.test(purgeLabel) && /1/.test(purgeLabel),
    `label="${purgeLabel}"`,
  )

  /** 点两下才真删（第一下只是二次确认） */
  await purgeOld.click()
  await sleep(200)
  rec(g, '★ 第一次点是二次确认（文案变成"再点一次…"）', /再点一次/.test(await purgeOld.innerText()))
  await purgeOld.click()
  await sleep(700)
  const leftItems = await trashItems.count()
  const oldGone = (await page.locator(`[data-projects-trash-item="${oldId}"]`).count()) === 0
  rec(
    g,
    '★★★ 只清掉超期那一个：回收站还剩 1 个，超期那条已经不在了',
    leftItems === 1 && oldGone,
    `剩=${leftItems} 超期那条还在=${!oldGone}`,
  )
  rec(g, '★★ 超期项目的图数据一起清掉（级联，不留孤儿行）', (await nodesOf(oldId)) === 0, `nodes=${await nodesOf(oldId)}`)

  /** 剩下那个仍然能还原（证明"清理"不是清空） */
  await page.locator('[data-projects-trash-restore]').first().click()
  await sleep(500)
  rec(
    g,
    '★ 剩下那个仍可还原（清理 ≠ 清空回收站）',
    (await cards.count()) === 1 && (await trashItems.count()) === 0,
    `cards=${await cards.count()} trash=${await trashItems.count()}`,
  )

  await page.screenshot({ path: `${OUT}/126-g126-trash.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G165 回收站多选：范围选择、批量彻底删除、批量还原
// ────────────────────────────────────────────────────────────
async function g165(browser) {
  const g = 'G165 回收站多选'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  const now = Date.now()
  await sharedBulkPut(
    page,
    'projects',
    ['p1', 'p2', 'p3', 'p4'].map((id, index) => ({
      id,
      name: `回收项目 ${id}`,
      workbench: 'canvas',
      createdAt: now + index,
      updatedAt: now + index,
      deletedAt: now - index * 1000,
    })),
  )
  await sharedBulkPut(page, 'nodes', [
    { id: 'n1', projectId: 'p1', type: 'prompt' },
    { id: 'n2', projectId: 'p2', type: 'prompt' },
  ])
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(500)
  await page.locator('[data-projects-trash-toggle]').click()
  await sleep(400)

  const items = page.locator('[data-projects-trash-item]')
  const checks = page.locator('[data-projects-trash-check]')
  rec(g, '回收站出现多选入口与四条项目', (await items.count()) === 4 && (await checks.count()) === 4)

  await checks.nth(0).click()
  await checks.nth(1).click({ modifiers: ['Shift'] })
  const selected = await page
    .locator('[data-projects-trash-selected="true"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-projects-trash-item')))
  rec(
    g,
    'Shift 连续选择两条，并显示已选数量',
    selected.length === 2 &&
      (await page.locator('[data-projects-trash-bulk]').innerText()).includes('已选 2 / 4'),
    selected.join(','),
  )

  await page.locator('[data-projects-trash-purge-selected]').click()
  rec(
    g,
    '批量彻底删除第一次点击只进入二次确认',
    /再点一次/.test(await page.locator('[data-projects-trash-purge-selected]').innerText()),
  )
  await page.locator('[data-projects-trash-purge-selected]').click()
  await sleep(800)
  const nodes = await sharedRows(page, 'nodes')
  rec(
    g,
    '批量彻底删除只清掉所选项目及级联节点',
    (await items.count()) === 2 &&
      selected.every((id) => !nodes.some((row) => row.projectId === id)),
    `剩余=${await items.count()} selected=${selected.join(',')}`,
  )

  await page.locator('[data-projects-trash-select-all]').click()
  rec(g, '全选剩余项目', (await page.locator('[data-projects-trash-selected="true"]').count()) === 2)
  await page.locator('[data-projects-trash-restore-selected]').click()
  await sleep(800)
  rec(
    g,
    '还原所选后回收站清空、项目列表恢复两条',
    (await items.count()) === 0 && (await page.locator('[data-project-card]').count()) === 2,
    `trash=${await items.count()} cards=${await page.locator('[data-project-card]').count()}`,
  )

  await page.screenshot({ path: `${OUT}/165-trash-multiselect.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G162 项目树窗口：5 条上限、展开、当前画布跨页面高亮、模板库移除
// ────────────────────────────────────────────────────────────
async function g162(browser) {
  const g = 'G162 项目导航窗口'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  const now = Date.now()
  await sharedBulkPut(
    page,
    'projects',
    Array.from({ length: 8 }, (_, index) => ({
      id: `g162-p${index + 1}`,
      name: `导航项目 ${index + 1}`,
      workbench: 'canvas',
      createdAt: now - (8 - index) * 60_000,
      updatedAt: now - (8 - index) * 3_600_000,
    })),
  )
  await sharedBulkPut(page, 'projects', [
    {
      id: 'g162-ecom',
      name: '最近电商项目',
      workbench: 'ecommerce',
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'g162-story',
      name: '最近漫剧项目',
      workbench: 'storyboard',
      createdAt: now,
      updatedAt: now,
    },
  ])
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('[data-projects-heading]').waitFor({ state: 'visible', timeout: 20_000 })
  await ensureSidebarOpen(page)
  const canvasProjectCount = (await sharedRows(page, 'projects')).filter(
    (row) => row.workbench === 'canvas' && !row.deletedAt,
  ).length
  const expectedCollapsed = Math.min(5, canvasProjectCount)
  const expectedHidden = Math.max(0, canvasProjectCount - 5)

  await page.locator('[data-projects-folders]').click()
  const group = page.locator('[data-project-tree-management] [data-project-tree-group-id="workbench:canvas"]')
  await group.waitFor({ state: 'visible', timeout: 10_000 })
  const collapsedItems = group.locator('[data-project-tree-item]')
  rec(
    g,
    '★★ 单个项目分组默认最多渲染 5 条',
    (await collapsedItems.count()) === expectedCollapsed,
    `items=${await collapsedItems.count()} total=${canvasProjectCount}`,
  )
  rec(
    g,
    '★ 行尾显示相对修改时间，不再显示工作台类型',
    (await group.innerText()).includes('小时前') &&
      !(await group.innerText()).includes('画布项目'),
  )

  const expand = group.locator('[data-project-tree-expand="workbench:canvas"]')
  rec(
    g,
    '★ 第 6 条起出现“展开显示 (N)”',
    (await expand.innerText()).includes(`展开显示 (${expectedHidden})`) &&
      (await expand.getAttribute('aria-expanded')) === 'false',
    await expand.innerText(),
  )
  await expand.click()
  rec(
    g,
    '★ 展开后 8 条全部可见，按钮变为“收起”',
    (await collapsedItems.count()) === canvasProjectCount &&
      (await expand.innerText()).trim() === '收起' &&
      (await expand.getAttribute('aria-expanded')) === 'true',
    `items=${await collapsedItems.count()} text=${await expand.innerText()}`,
  )
  await page.setViewportSize({ width: 1280, height: 1000 })
  await sleep(250)
  const menuRow = collapsedItems.nth(1)
  const menuButton = menuRow.locator('button[aria-label="更多"]')
  await menuButton.scrollIntoViewIfNeeded()
  await menuRow.hover()
  await sleep(120)
  await menuButton.click()
  // 同一个项目也会出现在侧栏，只测刚点击的管理列表按钮。
  const menuGeometry = await menuButton.evaluate((button) => {
    const menu = document.querySelector('[data-project-menu]')?.getBoundingClientRect()
    const anchor = button.getBoundingClientRect()
    if (!menu) return null
    return {
      below: menu.top >= anchor.bottom,
      inside:
        menu.left >= 8 &&
        menu.right <= innerWidth - 8 &&
        menu.top >= 8 &&
        menu.bottom <= innerHeight - 8,
      maxHeight: getComputedStyle(document.querySelector('[data-project-menu]')).maxHeight,
    }
  })
  rec(
    g,
    '★★ 项目菜单按真实高度优先向下，不再因固定 500px 估算错误上翻',
    !!menuGeometry?.below && !!menuGeometry?.inside,
    JSON.stringify(menuGeometry),
  )
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1280, height: 800 })
  await sleep(250)
  await expand.click()

  await page.goto(`${BASE}/canvas/g162-p1`, { waitUntil: 'domcontentloaded' })
  await page
    .waitForFunction(
      () => sessionStorage.getItem('qinghua:active-canvas-id') === 'g162-p1',
      null,
      { timeout: 10_000 },
    )
    .catch(() => {})
  await ensureSidebarOpen(page)
  const activeGroup = page.locator('[data-project-tree-group-id="recent"]')
  const activeRow = activeGroup.locator('[data-project-tree-item="g162-p1"]')
  await activeRow.hover()
  await activeRow.locator('button[aria-label="更多"]').click()
  await page.locator('[data-project-menu]').getByRole('menuitem', { name: '重命名' }).click()
  const rename = page.getByRole('dialog', { name: '重命名画布' }).getByRole('textbox')
  // 让每次输入都经过下一帧，才能捕获错误地反复执行的 select()。
  const readSelection = () => rename.evaluate(async (input) => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return [input.value, input.selectionStart, input.selectionEnd, document.activeElement === input]
  })
  const [original, start, end, focused] = await readSelection()
  rec(g, '打开重命名时全选原名', focused && original === '导航项目 1' && start === 0 && end === original.length)
  await page.keyboard.insertText('新')
  const first = await readSelection()
  await page.keyboard.insertText('图')
  const second = await readSelection()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.insertText('草')
  const [draft, left, right, editing] = await readSelection()
  rec(
    g,
    '侧栏重命名能逐字输入并在中间插入，光标留在插入处',
    first[0] === '新' && second[0] === '新图' &&
      editing && draft === '新草图' && left === 2 && right === 2,
    JSON.stringify([first, second, draft, left, right]),
  )
  await page.keyboard.press('Escape')
  await rename.waitFor({ state: 'hidden' })
  await page.locator('[data-sidebar-settings]').click()
  await gotoSettings(page)
  await ensureSidebarOpen(page)

  rec(
    g,
    '★★ 当前画布在离开画布页后仍高亮',
    (await activeRow.getAttribute('data-project-tree-active')) === 'true' &&
      (await activeRow.locator('[aria-current="page"]').count()) === 1,
  )
  rec(
    g,
    '★★ 当前画布即使原本较早，仍在至多 6 条最近项目中高亮',
    (await activeGroup.locator('[data-project-tree-item]').count()) <= 6 &&
      (await activeGroup.locator('[data-project-tree-item]').first().getAttribute(
        'data-project-tree-item',
      )) === 'g162-p1',
  )

  await page.goto(`${BASE}/ecommerce/g162-ecom`, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-ecommerce-form]').waitFor({ state: 'visible', timeout: 20_000 })
  await page.goto(`${BASE}/storyboard/g162-story`, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-storyboard-page]').waitFor({ state: 'visible', timeout: 20_000 })
  await page.goto(`${BASE}/settings`, { waitUntil: 'domcontentloaded' })
  await ensureSidebarOpen(page)
  const recentNavHrefs = await page.evaluate(() =>
    ['canvas', 'ecommerce', 'storyboard'].map((workbench) => ({
      workbench,
      href:
        document
          .querySelector(`[data-sidebar-item="/${workbench}"]`)
          ?.getAttribute('href') ?? '',
    })),
  )
  rec(
    g,
    '★★ 三个一级工作台入口分别打开各自最近项目，不再先落新建引导页',
    recentNavHrefs.every(({ workbench, href }) =>
      href.endsWith(
        workbench === 'canvas'
          ? '/canvas/g162-p1'
          : workbench === 'ecommerce'
            ? '/ecommerce/g162-ecom'
            : '/storyboard/g162-story',
      ),
    ),
    recentNavHrefs.map(({ href }) => href).join(' | '),
  )

  await page.locator('[data-sidebar-item="/projects"]').click()
  await page.locator('[data-projects-heading]').waitFor({ state: 'visible', timeout: 20_000 })
  rec(
    g,
    '★★ 项目页模板库已移除',
    await projectTemplateLibraryHidden(page),
  )
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await page.screenshot({ path: `${OUT}/162-project-navigation-window.png` })
  await ctx.close()
}

async function g1201(browser) {
  const g = 'G1201 主题切换后的画布点阵'
  const suffix = `${process.env.SMOKE_DARK === '1' ? 'dark' : 'light'}-${process.env.SMOKE_VIEWPORT === '1024' ? '1024x700' : '1440x900'}`
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 200)))

  try {
    await gotoProjects(page)
    await page.locator('[data-template="text2img"]').click()
    await page.waitForURL(/\/canvas\//)
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'visible', timeout: 20_000 })
    const surface = page.locator('[data-canvas-surface]').first()

    const setTheme = async (theme) => {
      const toggle = page.locator('[data-theme-toggle]').first()
      if ((await toggle.getAttribute('data-theme-setting')) !== theme) await toggle.click()
      await page.waitForFunction(
        (next) => document.documentElement.dataset.theme === next,
        theme,
        { timeout: 2000 },
      )
      await sleep(120)
    }

    const sampleZoomedPattern = async (theme, phase) => {
      await setTheme(theme)
      const box = await surface.boundingBox()
      if (!box) return null
      const pane = await page.locator('.react-flow__pane').first().boundingBox()
      if (!pane) return null
      await page.mouse.move(pane.x + pane.width - 80, pane.y + pane.height - 80)
      await page.mouse.wheel(0, -240)
      await page.waitForFunction(
        () => document.querySelector('[data-canvas-surface]')?.getAttribute('data-viewport-moving') === 'true',
        { timeout: 2000 },
      ).catch(() => {})
      await sleep(80)
      const sample = await page.evaluate(() => {
        const layer = document.querySelector('[data-viewport-background]')
        if (!(layer instanceof HTMLElement)) return null
        const color = getComputedStyle(layer).getPropertyValue('--canvas-grid-line').trim()
        let fill = ''
        try {
          const image = layer.style.backgroundImage
          fill = image ? (decodeURIComponent(image).match(/fill="([^"]+)"/)?.[1] ?? '') : ''
        } catch {
          fill = ''
        }
        return {
          color,
          fill,
          pattern: layer.style.backgroundImage,
          visibility: getComputedStyle(layer).visibility,
          moving: layer.closest('[data-canvas-surface]')?.getAttribute('data-viewport-moving'),
        }
      })
      await page.screenshot({ path: `${OUT}/1201-theme-pattern-${phase}-${suffix}.png` })
      await page.waitForFunction(
        () => document.querySelector('[data-canvas-surface]')?.getAttribute('data-viewport-moving') !== 'true',
        { timeout: 3000 },
      ).catch(() => {})
      return sample
    }

    const dark1 = await sampleZoomedPattern('dark', 'dark-1')
    const light = await sampleZoomedPattern('light', 'light')
    const dark2 = await sampleZoomedPattern('dark', 'dark-2')
    const valid = (sample) =>
      !!sample &&
      sample.moving === 'true' &&
      sample.visibility === 'visible' &&
      !!sample.color &&
      sample.fill === sample.color
    rec(g, '★★ 深色主题缩放点阵使用当前深色令牌', valid(dark1), JSON.stringify(dark1))
    rec(g, '★★ 切到浅色后缩放点阵改用浅色令牌', valid(light), JSON.stringify(light))
    rec(g, '★★ 再切回深色后不残留浅色或旧点阵', valid(dark2), JSON.stringify(dark2))
    rec(
      g,
      '★ 三种主题阶段的 SVG 点阵实际重建',
      !!dark1?.pattern && !!light?.pattern && !!dark2?.pattern &&
        dark1.pattern !== light.pattern &&
        light.pattern !== dark2.pattern,
    )
    rec(g, '无未捕获异常', errors.length === 0, errors.join(' | '))
  } finally {
    await ctx.close()
  }
}

export {
  g61,
  g62,
  g80,
  g81,
  g84,
  g85,
  g86,
  g115,
  g117,
  g118,
  g119,
  g120,
  g121,
  g122,
  g123,
  g125,
  g126,
  g165,
  g162,
  g1201,
}
