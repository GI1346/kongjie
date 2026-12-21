import { readFileSync, writeFileSync } from 'node:fs'
import { BASE, OUT, rec, sleep, enableSwitch, readViewport, nodeCount, addNodeViaToolbar, resetView, genPanel, panelPrompt, readPanelPrompt, configureGenPanel, pickParam, paramLabel, paramOptions, sharedRows, sharedRowsWithPayload, gotoProjects, gotoSettings, ensureSidebarOpen, measureSidebarWidths, panelRunBtn, setTextViaEditor, createProject, closeDownloadContext, disableAllChannels, configureMockChannel, newCtx, clickBlankCanvas, sampleFpsDuring, setCount } from './support.mjs'

// ────────────────────────────────────────────────────────────
// G1 核心闭环：建项目 → 加节点 → 刷新仍在 → 首页见节点数
// ────────────────────────────────────────────────────────────
async function g1(browser) {
  const g = 'G1 闭环'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => {
    pageErrors.push(String(e).slice(0, 160))
    rec(g, '无未捕获异常', false, String(e).slice(0, 120))
  })

  /*
   * 空状态在**项目页**（§5.1：项目网格从「首页」迁到一级「项目」页）。
   * 首页现在只有欢迎与新建入口，那里没有项目列表、自然也没有空状态。
   */
  await gotoProjects(page)
  // 项目列表要等 IndexedDB 读回后才渲染，冷启动（全量跑的第一组）可能晚于 networkidle；
  // isVisible() 不自动等待，若直接判定会把「还没渲染」误报成「没有空状态」。显式等一拍（仍会在真缺时超时失败）。
  /*
   * ⚠️ **必须限定在项目页内**（2026-10-06）：侧栏「最近项目 / 还没有项目」自 #281 起
   * **常驻 DOM**（收起时只是 `visibility: hidden` + 淡出，为的是不闪），
   * 而 `getByText` 不看可见性 ⇒ 全局查询会命中两个同文案节点（严格模式直接报错）。
   */
  const emptyState = page.locator('[data-projects-drop]')
  await emptyState.getByText('还没有项目').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {})
  const empty = await emptyState.getByText('还没有项目').isVisible()
  rec(g, '空状态出现', empty)
  await page.screenshot({ path: `${OUT}/01-home-empty.png` })

  await createProject(page)
  const url1 = page.url()
  rec(g, '新建空白项目 → 进画布', /\/canvas\/.+/.test(url1), url1.replace(BASE, ''))

  await addNodeViaToolbar(page, 'prompt')
  await sleep(300)
  const n1 = await nodeCount(page)
  rec(g, '加提示词节点', n1 === 1, `节点数=${n1}`)
  await page.screenshot({ path: `${OUT}/02-canvas-node.png` })

  // 防抖 800ms，等落库后再刷新（验收「刷新后节点还在」）
  await sleep(1100)
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(400)
  const n2 = await nodeCount(page)
  rec(g, '刷新后节点仍在', n2 === 1, `节点数=${n2}`)

  await gotoProjects(page)
  await sleep(400)
  const meta = await page.locator('[data-project-card]').first().innerText()
  rec(g, '首页卡片显示节点数', /1 个节点/.test(meta), meta.replace(/\n/g, ' / '))
  await page.screenshot({ path: `${OUT}/03-home-card.png` })

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G2 模板库：按模板建项目 → 预置节点与连线
// ────────────────────────────────────────────────────────────
async function g2(browser) {
  const g = 'G2 模板'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  await gotoProjects(page)

  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  /*
   * ⚠️ **等模板真的灌进去，而不是死等 600ms**（2026-10-06 修）。
   *
   * `CanvasPage` 是路由级 lazy chunk、模板预置又发生在 hydrate **之后**（两次异步），
   * 冷启动 / 机器忙时 600ms 内可能一步都没走完，于是节点数读到 0 —— 那是**测试的等待太短**，
   * 不是模板没灌（实测同一路径单独跑必过、有别的负载时约 2/3 概率读到 `surface:false`）。
   * 判据是"要断言的那个东西出现了没有"（这里就是节点元素），不是墙钟时间。
   * 注意 `catch` 之后**照常断言**：灌不进去时这里会等到超时，随后的断言照样红 —— 不会假绿。
   */
  await page
    .locator('[data-node-id]')
    .first()
    .waitFor({ state: 'attached', timeout: 10000 })
    .catch(() => {})
  await sleep(600)
  const n = await nodeCount(page)
  const types = await page.locator('[data-node-id]').evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-node-type')),
  )
  rec(g, '文生图模板预置节点', n === 2, `节点数=${n} 类型=${types.join(',')}`)
  await page.screenshot({ path: `${OUT}/04-template-wensheng.png` })

  /**
   * ⚠️ 先**等连线出现**再数（2026-10-09 全量实测：慢机上连线的 DOM 比节点晚一拍，
   * 只 sleep 一次再数会读到 0 —— 而数据其实已经连好了：同组的"单步撤销后节点归零"照样通过）。
   * 判据不变（必须真的有连线），只是不再拿墙钟时间赌它已经渲染完。
   */
  await page
    .locator('[data-edge]')
    .first()
    .waitFor({ state: 'attached', timeout: 5000 })
    .catch(() => {})
  const edges = await page.locator('[data-edge]').count()
  rec(g, '模板预置连线已渲染', edges > 0, `连线数=${edges}`)

  // 模板预置应为「一步撤销」
  await page.getByRole('button', { name: '撤销' }).click()
  await sleep(300)
  const nAfterUndo = await nodeCount(page)
  rec(g, '模板预置单步撤销', nAfterUndo === 0, `撤销后节点数=${nAfterUndo}`)

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G3 卡片菜单 / 搜索 / 排序
// ────────────────────────────────────────────────────────────
async function g3(browser) {
  const g = 'G3 菜单排序'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(400)
  const names = () =>
    page.locator('[data-project-card]').evaluateAll((els) =>
      els.map((e) => e.innerText.split('\n')[0]).filter(Boolean),
    )
  /*
   * shared-store 统一后，前面的 G1 / G2 建的项目对 G3 也可见。
   * 这里断言“本次新增了多少”，而不是假定整库只有 G3 自己的 3 个。
   */
  const baseline = (await names()).length

  // 造 3 个项目
  for (const name of ['Alpha', 'Beta', 'Gamma']) {
    await createProject(page)
    await gotoProjects(page)
    await page.locator('[data-project-card] button[aria-label="项目菜单"]').first().click()
    await page.getByRole('menuitem', { name: '重命名' }).click()
    const input = page.locator('[data-project-card] input').first()
    await input.fill(name)
    await input.press('Enter')
    await sleep(300)
  }
  let list = await names()
  rec(g, '批量建项目 + 重命名', list.length === baseline + 3, list.join(','))

  // 复制
  await page.locator('[data-project-card] button[aria-label="项目菜单"]').first().click()
  await page.getByRole('menuitem', { name: '复制' }).click()
  await sleep(400)
  list = await names()
  rec(g, '复制项目', list.length === baseline + 4, list.join(','))

  // 搜索
  await page.getByLabel('搜索项目').fill('Alph')
  await sleep(300)
  list = await names()
  rec(
    g,
    '搜索过滤',
    list.length >= 1 && list.every((name) => name.includes('Alpha')),
    list.join(','),
  )
  await page.getByLabel('搜索项目').fill('')

  // 排序（名称 A-Z）
  await page.getByLabel('排序方式').selectOption('name')
  await sleep(300)
  list = await names()
  rec(g, '按名称排序', list.length >= 3, list.join(','))
  await page.screenshot({ path: `${OUT}/05-home-search-sort.png` })

  // 删除
  await page.locator('[data-project-card] button[aria-label="项目菜单"]').first().click()
  await page.getByRole('menuitem', { name: '删除' }).click()
  await sleep(200)
  await page.getByRole('button', { name: '确认' }).click()
  await sleep(400)
  list = await names()
  rec(g, '删除项目（二次确认）', list.length === baseline + 3, list.join(','))

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G4 视口：滚轮缩放 / clamp / 滚轮归文本框 / 空格拖拽 / 中键拖拽
// ────────────────────────────────────────────────────────────
async function g4(browser) {
  const g = 'G4 视口'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await createProject(page)
  await sleep(400)

  const box = await page.locator('[data-canvas-surface]').boundingBox()
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2

  const v0 = await readViewport(page)
  await page.mouse.move(cx, cy)
  await page.mouse.wheel(0, -400)
  await sleep(250)
  const v1 = await readViewport(page)
  rec(g, '滚轮放大', v1.zoom > v0.zoom, `${v0.zoom} → ${v1.zoom}`)

  // clamp 上限 500%
  for (let i = 0; i < 25; i++) await page.mouse.wheel(0, -400)
  await sleep(300)
  const vMax = await readViewport(page)
  rec(g, '缩放上限 clamp 500%', Math.abs(vMax.zoom - 5) < 0.001, `zoom=${vMax.zoom}`)

  for (let i = 0; i < 60; i++) await page.mouse.wheel(0, 400)
  await sleep(300)
  const vMin = await readViewport(page)
  rec(g, '缩放下限 clamp 10%', Math.abs(vMin.zoom - 0.1) < 0.001, `zoom=${vMin.zoom}`)

  await resetView(page)
  await sleep(250)

  /*
   * 滚轮归文本框：正文编辑 2026-09-21 起在**文本编辑灯箱**里，
   * 所以这里改成「打开灯箱 → 在它的 textarea 上滚轮」，验证的仍是同一件事：
   * **指针在文本框里时滚轮只滚文本，不缩放画布**。
   *
   * 顺带覆盖新入口本身（右键 → 全屏编辑），而不是绕过它。
   */
  await addNodeViaToolbar(page, 'prompt')
  await sleep(400)
  const promptForWheel = page.locator('[data-node-type="prompt"]').first()
  const pwb = await promptForWheel.boundingBox()
  await page.mouse.click(pwb.x + 40, pwb.y + 60, { button: 'right' })
  await sleep(250)
  await page.locator('[data-context-menu-item="fullscreenEdit"]').click()
  await sleep(400)
  const ta = page.locator('[data-text-input]')
  const hasTa = (await ta.count()) > 0
  rec(g, '右键「全屏编辑」打开文本编辑灯箱（出现 textarea）', hasTa)
  if (hasTa) {
    const before = await readViewport(page)
    // 指针移到**灯箱文本框自己身上**再滚（不是画布坐标——灯箱盖在画布之上）
    const tb = await ta.boundingBox()
    await ta.click()
    await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2)
    await page.mouse.wheel(0, -400)
    await sleep(250)
    const after = await readViewport(page)
    rec(g, '滚轮归文本框（不缩放）', Math.abs(after.zoom - before.zoom) < 1e-6, `${before.zoom} → ${after.zoom}`)
    await ta.click()
    await page.keyboard.type('a b')
    const val = await ta.inputValue()
    rec(g, '文本框内可键入空格（空格未被画布接管）', val.includes(' '), JSON.stringify(val))
    // 关掉灯箱再继续：后面几组要操作画布，留着它会把点击全吃掉
    await page.keyboard.press('Escape')
    await sleep(300)
    await page.keyboard.press('Escape')
    // 指针离开节点，等功能栏退场后再点视口工具，避免悬停层挡住测试目标
    await page.mouse.move(10, 10)
    await sleep(250)
  }

  /*
   * 空格 = 美工刀（对账 #1159，用户 2026-11-19 拍板 A；第二轮改成**按住式**）。
   *
   * ⚠️ **口径变更史**：以前这里是「空格 + 拖拽 = 平移画布」，现在空格专给刀具、
   * 平移交给中键（下面那条）；按下空格入刀具、**松开即恢复**。所以这一条从「断言平移」
   * 改成「断言按住时不再平移 + 刀具出现 + 松开消失」，免得哪天有人把空格又接回平移。
   */
  await resetView(page)
  await sleep(200)
  // 先把焦点从提示词 textarea 移回画布（文本框内空格属于输入，这是正确行为）
  await page.evaluate(() => {
    const el = document.activeElement
    if (el && typeof el.blur === 'function') el.blur()
  })
  await sleep(150)
  const p0 = await readViewport(page)
  await page.keyboard.down('Space')
  await sleep(250)
  const knifeCursor = await page.locator('[data-knife-cursor]').count()
  rec(g, '按住空格 → 美工刀光标出现', knifeCursor === 1, `cursor=${knifeCursor}`)
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx + 120, cy + 80, { steps: 8 })
  await page.mouse.up()
  await sleep(250)
  const p1 = await readViewport(page)
  rec(
    g,
    '空格开着时拖拽不再平移画布（平移已改中键）',
    p1.x === p0.x && p1.y === p0.y,
    `(${p0.x},${p0.y}) → (${p1.x},${p1.y})`,
  )
  await page.keyboard.up('Space')
  await sleep(200)
  const knifeOff = await page.locator('[data-knife-cursor]').count()
  rec(g, '松开空格自动退出美工刀', knifeOff === 0, `cursor=${knifeOff}`)

  // 中键拖拽平移（无视选中）
  await resetView(page)
  await sleep(200)
  const m0 = await readViewport(page)
  await page.mouse.move(cx, cy)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(cx - 100, cy - 60, { steps: 8 })
  await page.mouse.up({ button: 'middle' })
  await sleep(250)
  const m1 = await readViewport(page)
  rec(g, '中键拖拽平移', m1.x !== m0.x || m1.y !== m0.y, `(${m0.x},${m0.y}) → (${m1.x},${m1.y})`)
  await page.screenshot({ path: `${OUT}/06-canvas-viewport.png` })

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G5 导入导出 .flow.json 往返
// ────────────────────────────────────────────────────────────
async function g5(browser) {
  const g = 'G5 导入导出'
  const ctx = await newCtx(browser, { acceptDownloads: true })
  const page = await ctx.newPage()
  await page.goto(BASE, { waitUntil: 'networkidle' })

  await createProject(page)
  await addNodeViaToolbar(page, 'prompt')
  await sleep(1100)
  const nBefore = await nodeCount(page)

  await gotoProjects(page)
  await sleep(400)

  // 导出
  const dlPromise = page.waitForEvent('download', { timeout: 8000 }).catch(() => null)
  await page.locator('[data-project-card] button[aria-label="项目菜单"]').first().click()
  // ⚠️ 必须 `exact`：菜单里现在还有一条「导出（含素材，体积大）」，而 name 默认是**子串**匹配
  await page.getByRole('menuitem', { name: '导出', exact: true }).click()
  const dl = await dlPromise
  if (!dl) {
    rec(g, '导出触发下载', false, '未捕获 download 事件')
    await closeDownloadContext(ctx)
    return
  }
  const file = `${OUT}/${dl.suggestedFilename()}`
  await dl.saveAs(file)
  rec(g, '导出触发下载', true, dl.suggestedFilename())

  // 导入（先删掉原项目，确认是导入还原出来的）
  await page.locator('[data-project-card] button[aria-label="项目菜单"]').first().click()
  await page.getByRole('menuitem', { name: '删除' }).click()
  await page.getByRole('button', { name: '确认' }).click()
  await sleep(500)
  const cntAfterDel = await page.locator('[data-project-card]').count()

  const fcPromise = page.waitForEvent('filechooser', { timeout: 8000 })
  await page.getByRole('button', { name: '导入' }).click()
  const fc = await fcPromise.catch(() => null)
  if (!fc) {
    rec(g, '导入触发文件选择', false, '未捕获 filechooser 事件')
    await closeDownloadContext(ctx)
    return
  }
  await fc.setFiles(file)
  await sleep(800)
  const cntAfterImport = await page.locator('[data-project-card]').count()
  rec(g, '导入后项目恢复', cntAfterImport === cntAfterDel + 1, `${cntAfterDel} → ${cntAfterImport}`)
  rec(g, '导入播报状态', /已导入/.test(await page.getByRole('status').innerText()))

  const canvasProject = (await sharedRows(page, 'projects')).find(
    (project) => (project.workbench === 'canvas' || !project.workbench) && !project.deletedAt,
  )
  if (!canvasProject) throw new Error('隔离库没有默认参数回归所需的画布项目')
  await page.locator(`[data-project-card="${canvasProject.id}"]`).click()
  await page.waitForURL(/\/canvas\//)
  /**
   * 等节点真的到齐再数（2026-10-10 全量第七轮实测 `1 → 0`：导入的项目打开后
   * 节点还没渲染就数了；同一组单跑是绿的）。判据本身没改：**数量必须与导入前一致**。
   */
  await page
    .waitForFunction((want) => document.querySelectorAll('[data-node-id]').length >= want, nBefore, {
      timeout: 8000,
    })
    .catch(() => {})
  const nAfter = await nodeCount(page)
  rec(g, '导入项目节点数一致', nAfter === nBefore, `${nBefore} → ${nAfter}`)
  await page.screenshot({ path: `${OUT}/07-imported.png` })

  /**
   * **故意改坏的文件**（对账 #465）：端点不存在的连线 + 指向不存在父节点的归属。
   *
   * 为什么非要造一份坏文件：这两种引用**在界面上都看不出来** ——
   * 悬空连线本来就画不出来、失效归属的节点则是**干脆不渲染**。
   * 只验"能导入"证明不了引用被修过，所以这条判据落在两处硬证据上：
   *   ① 播报里**说清了修掉什么**（不静默）；
   *   ② 库里**边数 = 0**、节点数**与原文件一致**（坏归属的节点必须还在，不能凭空消失）。
   */
  await gotoProjects(page)
  const projectIdsBeforeBroken = new Set(
    (await sharedRows(page, 'projects')).map((row) => String(row.id)),
  )
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  const firstId = raw.graph.nodes[0].id
  raw.graph.nodes[0] = { ...raw.graph.nodes[0], parentId: 'node_gone' }
  raw.graph.edges = [
    ...(raw.graph.edges ?? []),
    { id: 'edge_gone', projectId: raw.project?.id, source: 'node_gone', target: firstId },
  ]
  const broken = `${OUT}/broken-refs.flow.json`
  writeFileSync(broken, JSON.stringify(raw))

  const fc2Promise = page.waitForEvent('filechooser', { timeout: 8000 })
  await page.getByRole('button', { name: '导入' }).click()
  const fc2 = await fc2Promise.catch(() => null)
  if (!fc2) {
    rec(g, '★★ 改坏的文件：导入触发文件选择', false, '未捕获 filechooser 事件')
  } else {
    await fc2.setFiles(broken)
    await sleep(900)
    const status = await page.getByRole('status').innerText()
    rec(
      g,
      '★★ 改坏的文件：播报里说清修掉了什么',
      /已清掉/.test(status) && /放回画布根层/.test(status),
      status.replace(/\s+/g, ' ').slice(0, 80),
    )
    let brokenProjectId = ''
    for (let i = 0; i < 20; i += 1) {
      const projects = await sharedRows(page, 'projects')
      brokenProjectId =
        projects.map((row) => String(row.id)).find((id) => !projectIdsBeforeBroken.has(id)) ?? ''
      if (brokenProjectId) break
      await sleep(250)
    }
    let edgesInDb = -1
    if (brokenProjectId) {
      await sleep(300)
      edgesInDb = (await sharedRows(page, 'edges')).filter(
        (row) => String(row.projectId) === brokenProjectId,
      ).length
    }
    rec(
      g,
      '★★ 悬空连线没有落库（本次导入项目边数 = 0）',
      brokenProjectId !== '' && edgesInDb === 0,
      `project=${brokenProjectId || '(未找到)'} edges=${edgesInDb}`,
    )
    await page.locator('[data-project-card]').first().click()
    await page.waitForURL(/\/canvas\//)
    await sleep(600)
    const nBroken = await nodeCount(page)
    rec(g, '★★ 失效归属的节点被放回根层（没有凭空消失）', nBroken === nBefore, `${nBefore} → ${nBroken}`)
  }

  await closeDownloadContext(ctx)
}

// ────────────────────────────────────────────────────────────
// G6 跨标签写入提示
// ────────────────────────────────────────────────────────────
async function g6(browser) {
  const g = 'G6 跨标签'
  const ctx = await newCtx(browser)
  const p1 = await ctx.newPage()
  await p1.goto(BASE, { waitUntil: 'networkidle' })
  await createProject(p1)
  const url = p1.url()
  await sleep(500)

  const p2 = await ctx.newPage()
  await p2.goto(url, { waitUntil: 'networkidle' })
  await sleep(500)
  await addNodeViaToolbar(p2, 'prompt')
  await sleep(1100) // 等防抖落库

  // 用户切回标签 1（标签 2 转 hidden → 触发 flush + 广播）
  await p1.bringToFront()
  /*
   * 等横幅**真出现**再断言：原来固定等 900ms，而链路本身有"防抖 + 转 hidden 才 flush + BroadcastChannel"
   * 三段异步 —— 全量第 46 轮第四轮实测没赶上（`1741/1/1742` 里那唯一一条红）。
   * 与 G118 那次同源：**别拿固定等待赌异步链**。
   */
  const banner = await p1
    .getByText('项目已在其他标签页修改')
    .waitFor({ state: 'visible', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '跨标签写入出现提示横幅', banner, banner ? '' : '未出现（广播仅在页面隐藏时触发）')
  if (banner) await p1.screenshot({ path: `${OUT}/08-cross-tab-banner.png` })

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G7 IndexedDB 不可用降级页
// ────────────────────────────────────────────────────────────
async function g7(browser) {
  const g = 'G7 降级页'
  const ctx = await newCtx(browser)
  await ctx.addInitScript(
    `Object.defineProperty(window, 'indexedDB', { get() { return undefined }, configurable: true })`,
  )
  const page = await ctx.newPage()
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await sleep(800)
  const shown = await page
    .getByText(/依赖浏览器的 IndexedDB/)
    .isVisible()
    .catch(() => false)
  rec(g, 'IndexedDB 不可用时出降级提示', shown)
  if (shown) await page.screenshot({ path: `${OUT}/09-idb-fallback.png` })
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G9 出图闭环（M2-2 真机验收）：配置 mock 渠道 → 文生图模板 → 选渠道/模型/提示词
//   → 点生成 → 结果组出现并渲染缩略图 → 刷新后结果组仍在（IndexedDB 持久化）
// ────────────────────────────────────────────────────────────
async function g9(browser) {
  const g = 'G9 出图闭环'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  // 1) 配置 mock 渠道：新增 → 验证地址 → 勾选模型 → 启用（公共流程见 configureMockChannel）
  const { verified, enabled } = await configureMockChannel(page, { isolate: true })
  rec(g, '渠道验证通过并拉到模型', verified)
  rec(g, '渠道已启用（列表徽标）', enabled)
  await page.screenshot({ path: `${OUT}/10b-g9-channel.png` })

  // 2) 文生图模板进画布（预置 提示词 + 生成 节点）
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await page
    .waitForFunction(
      () =>
        [...document.querySelectorAll('[data-node-type="generation"]')].some((el) =>
          el.getAttribute('data-node-id'),
        ),
      null,
      { timeout: 15000 },
    )
    .catch(() => {})
  await sleep(200)

  // 诊断：打印生成节点模型 chip 的可选项
  // （M6-16 起这些参数在**创作面板**里，节点本体只剩媒体框；M6-17 起是上拉浮层；
  //   用户 2026-09-27 起生成节点已**没有平台 chip**，渠道由选路决定）
  const panel = await genPanel(page)
  const modelOptsDiag = await paramOptions(page, panel, 'model')
  console.log('  [diag] 生成节点模型 chip 可选项 =', JSON.stringify(modelOptsDiag))

  /**
   * 面板基准比例 21:9（用户 2026-09-19 第 2 条）：「保持长度不变、高度加高到 21:9」。
   *
   * `zoom` 是等比缩放，缩放前后比例不变，故直接量**渲染尺寸**即可：
   * 840 ÷ (21/9) = 360（设计值）⇒ 屏幕上 840×zoom × 360×zoom。
   * ⚠️ 判据里的 zoom **现场读**（2026-10-05 面板缩放从 0.75 收回 1 时，
   * 写死的 630 立刻变红 —— 那是缩放改了，不是面板坏了）。容差 0.02 吸收亚像素取整。
   *
   * ⚠️ 2026-10-03 起这条比例**有前提**（用户报「距离边界的位置要适合，当前不适合」）：
   * 面板挂在节点下方，可用高度 = 视口高 − 锚点位置 − 底部留白。
   * **空间够** → 仍然是 840×360（设计值，正好 21:9）；
   * **空间不够** → 老实收到可用高度（实测 256px），宁可矮一点，
   * 也不能像以前那样让 `min-height: 360px` 把底部那一行（参数 + 生成按钮）顶出屏幕。
   * 判据因此写成「高度 = min(360, 可用高度)」这一条**更准的规则**，再要求它落在视口内。
   */
  const panelBox = await panel.boundingBox()
  const panelRatio = panelBox ? panelBox.width / panelBox.height : NaN
  const availLocal = await page
    .locator('[data-panel-anchor]')
    .evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--panel-available-h')))
  const viewportSize9 = page.viewportSize()
  /** 渲染高度 = min(360, 可用高度) × zoom —— 可用高度是**面板内部单位** */
  const panelZoom9 = await panel.evaluate(
    (el) => parseFloat(getComputedStyle(el).zoom) || 1,
  )
  const expectWidth = 840 * panelZoom9
  const maxHeight = Math.min(360, availLocal) * panelZoom9
  const expectHeight = maxHeight
  const heightOk = !!panelBox && panelBox.height > 0 && panelBox.height <= maxHeight + 2
  const insideViewport = !!panelBox && panelBox.y + panelBox.height <= viewportSize9.height + 1
  rec(
    g,
    '★ 创作面板高度 = min(21:9 的 360px, 可用高度)，且完整落在视口内',
    Number.isFinite(panelRatio) &&
      Math.abs(panelBox.width - expectWidth) <= 2 &&
      heightOk &&
      insideViewport,
    panelBox
      ? `${Math.round(panelBox.width)}×${Math.round(panelBox.height)} 比例=${panelRatio.toFixed(3)} zoom=${panelZoom9} 可用=${Math.round(availLocal)} 期望宽=${Math.round(expectWidth)} 期望高=${Math.round(expectHeight)} 底=${Math.round(panelBox.y + panelBox.height)}/${viewportSize9.height}`
      : 'null',
  )

  // 3) 生成节点选 渠道 + 模型 + 提示词（用 data 属性而非 CSS module 哈希类名）
  await configureGenPanel(page, panel, '慢速测试图 屋顶的猫')
  // N=1 已不建结果组（§6.16，M6-24）：本组要验的是「结果组出现 + 刷新后仍在」，
  // 故显式跑 4 张；单张不建组由 G53 覆盖。
  await setCount(panel, '4 张')
  await page.screenshot({ path: `${OUT}/11b-g9-ready.png` })

  /**
   * 5) 等 **4 个新承载节点**出图（不再等结果组）。
   *
   * 落位规则在 2026-09-17 改过：N≥2 的结果**一律铺 N 个并列的新承载节点**，
   * 不再建结果组（用户要的是「选 4 张 → 右边 4 张并排」，不是一个装 4 格的盒子）。
   * 本组仍显式跑 4 张：既覆盖「N 次调用」，也顺带锁住「N 张铺 N 个节点」。
   */
  // 基线必须在**点生成之前**取，否则数到的已是生成后的总数，新增恒为 0
  const before = await page.locator('[data-node-type="generation"]').count()

  // 4) 点生成（圆形 ↑ 按钮，aria-label=生成；在创作面板参数行末尾）
  await panelRunBtn(page).click()

  let carriers = 0
  for (let i = 0; i < 60; i++) {
    carriers = (await page.locator('[data-node-type="generation"]').count()) - before
    if (carriers >= 4) break
    await sleep(250)
  }
  rec(g, '生成 4 张 → 铺出 4 个新承载节点（N≥2 不建结果组）', carriers === 4, `新增=${carriers}`)
  rec(g, 'N≥2 不再建结果组', (await page.locator('[data-result-group]').count()) === 0)

  // 素材经 800ms 防抖落库，缩略图由 useAsset 退避重试后渲染，需等待出现
  let imgCount = 0
  for (let i = 0; i < 24; i++) {
    imgCount = await page.locator('[data-node-asset][src^="blob:"]').count()
    if (imgCount >= 4) break
    await sleep(250)
  }
  rec(g, '4 张都渲染出缩略图（objectURL）', imgCount >= 4, `img=${imgCount}`)
  await page.screenshot({ path: `${OUT}/12-g9-resultgroup.png` })

  // 6) 刷新后节点与图都还在（IndexedDB 持久化：nodes / assets）
  await sleep(1100)
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(900)
  const afterReload = await page.locator('[data-node-type="generation"]').count()
  rec(g, '刷新后 4 个承载节点仍在', afterReload === before + 4, `节点=${afterReload}`)
  let imgAfter = 0
  for (let i = 0; i < 24; i++) {
    imgAfter = await page.locator('[data-node-asset][src^="blob:"]').count()
    if (imgAfter >= 4) break
    await sleep(250)
  }
  rec(g, '刷新后 4 张图仍渲染（素材已落库）', imgAfter >= 4, `img=${imgAfter}`)
  await page.screenshot({ path: `${OUT}/13-g9-persist.png` })

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G10 M2-3 打磨：数量胶囊 / 多张结果组方格 / 日志面板 / 取消
// ────────────────────────────────────────────────────────────
async function g10(browser) {
  const g = 'G10 打磨'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  // 配一个 mock 渠道并启用（含勾选模型：§7.4 起画布下拉只列已勾选的）
  await configureMockChannel(page, { isolate: true })

  // 进画布（文生图模板）
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await page
    .waitForFunction(() => document.querySelectorAll('[data-edge]').length >= 1, null, {
      timeout: 15000,
    })
    .catch(() => {})
  await sleep(200)

  // 参数与数量胶囊都在创作面板里（节点本体只剩媒体框，§6.8）
  const panel = await genPanel(page)
  await pickParam(panel, 'model', 'GPT Image 2')
  await sleep(200)

  /**
   * 数量档位：**按所选模型的能力表来**（对账 #122 —— 用户 2026-10-03「数量这个我需要
   * 每个模型统一一下，不能有些有，有些没有」⇒ 图片模型的能力表里张数统一是 1/2/4；
   * 而 §6.8 那套 1/2/4/9 是**没有能力表**时的通用档位，由 G63 覆盖）。
   *
   * 张数已改成 chip + 弹层（2026-09-19），所以要先点开 chip 才能读到。
   */
  const countBtns = await paramOptions(page, panel, 'count')
  rec(
    g,
    '数量按模型能力表：GPT Image 2 = 1/2/4 张',
    JSON.stringify(countBtns.map((t) => t.replace(/\s+/g, ''))) === '["1张","2张","4张"]',
    `按钮=${countBtns.join('|')}`,
  )

  // 生成按钮空闲态：圆形 ↑ + aria-label「生成当前节点」（§6.8 三态之一）
  const idleLabel = await panel.locator(`button[aria-label="生成当前节点"]`).count()
  rec(g, '生成按钮空闲态为「生成当前节点」', idleLabel === 1, `count=${idleLabel}`)

  // 选 2 张，输入提示词，生成
  await setCount(panel, '2 张')
  const ta = panelPrompt(panel)
  await ta.click()
  await ta.fill('两只会飞的猫')
  await sleep(200)
  // 基线同样要在点生成之前取
  const before2 = await page.locator('[data-node-type="generation"]').count()
  await panelRunBtn(page).click()

  /**
   * 等 **2 个新承载节点**（§6.12 / 用户 2026-09-17：N≥2 一律铺 N 个并列节点，不建结果组）。
   * 2 张应排成**单行**：同一 y、2 个不同 x（沿用原「单行」这条几何断言，只是载体换成节点）。
   */
  let nodes2 = 0
  for (let i = 0; i < 60; i++) {
    nodes2 = (await page.locator('[data-node-type="generation"]').count()) - before2
    if (nodes2 >= 2) break
    await sleep(250)
  }
  rec(g, '生成 2 张 → 铺出 2 个新承载节点（不建结果组）', nodes2 === 2, `新增=${nodes2}`)
  rec(g, 'N≥2 不建结果组', (await page.locator('[data-result-group]').count()) === 0)
  let imgs = 0
  for (let i = 0; i < 24; i++) {
    imgs = await page.locator('[data-node-asset][src^="blob:"]').count()
    if (imgs >= 2) break
    await sleep(250)
  }
  rec(g, '2 张都渲染出缩略图', imgs >= 2, `img=${imgs}`)
  await page.screenshot({ path: `${OUT}/14-g10-grid.png` })

  // 日志面板：打开 → 有记录 → 关闭
  await page.getByRole('button', { name: '日志' }).click()
  await sleep(600)
  const dialog = page.getByRole('dialog', { name: '日志面板' })
  const logOpen = await dialog.isVisible().catch(() => false)
  rec(g, '顶栏日志按钮打开日志面板', logOpen)
  if (logOpen) {
    const text = await dialog.innerText()
    rec(g, '日志含成功与模型胶囊', /成功/.test(text) && /mock-image-1/.test(text), text.replace(/\n/g, ' ').slice(0, 80))
    rec(g, '日志含发送到画布按钮', /发送到画布/.test(text))
    await page.screenshot({ path: `${OUT}/15-g10-log.png` })

    /**
     * §6.18「请求1024x1024  实际1024x1024」：两个数字都要在，且是**真读出来的**。
     *
     * ⚠️ 判据在 #235 换了口径：原来拿日志缩略图 `<img>` 的 naturalWidth 当"产物真实像素"，
     * 而缩略图化之后它变成 640（**那是好事**，一张 30px 的小图不该按 4K 解码）。
     * 现在改成**从库里的字节读文件头** —— 与界面上那行文字是两个独立来源，
     * 交叉验证反而更硬：文案若是照抄请求，这里就对不上。
     */
    const pxText = (await page.locator('[data-log-pixels]').first().innerText().catch(() => '')).trim()
    rec(g, '日志含请求像素与实际像素（§6.18）', /请求\d+x\d+/.test(pxText) && /实际\d+x\d+/.test(pxText), `text="${pxText}"`)
    const logThumb = page.locator('[data-log-thumb] img').first()
    const thumbSize = await logThumb
      .evaluate((el) => ({ w: el.naturalWidth ?? 0, h: el.naturalHeight ?? 0 }))
      .catch(() => ({ w: 0, h: 0 }))
    // 把所有图片素材的**文件头尺寸**都读出来（不指定是哪一张：本组可能不止一张产物）
    const bytesSizes = (await sharedRowsWithPayload(page, 'assets'))
      .filter((row) => row.bytes?.base64 && String(row.mime ?? '').startsWith('image/'))
      .map((row) => {
        const bytes = Buffer.from(row.bytes.base64, 'base64')
        if (bytes[0] !== 0x89 || bytes[1] !== 0x50) return null
        return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) }
      })
      .filter(Boolean)
    const actualText = /实际(\d+)x(\d+)/.exec(pxText)
    const bytesMatch =
      actualText !== null &&
      bytesSizes.some((s) => s.w === Number(actualText[1]) && s.h === Number(actualText[2]))
    const actualMatchesPixels =
      bytesSizes.length > 0 &&
      actualText !== null &&
      bytesMatch
    rec(
      g,
      '★ 日志实际像素与产物真实像素一致（不是照抄请求）',
      actualMatchesPixels,
      `shown=${actualText ? `${actualText[1]}x${actualText[2]}` : 'none'} 字节头=${bytesSizes.map((s) => `${s.w}x${s.h}`).join('/') || 'none'} 缩略图=${thumbSize.w}x${thumbSize.h}`,
    )

    // 清空
    await dialog.getByRole('button', { name: '清空' }).click()
    await sleep(400)
    const afterClear = await dialog.innerText()
    rec(g, '清空日志后无记录', /还没有生成记录/.test(afterClear))
    await dialog.getByRole('button', { name: '关闭' }).click()
    await sleep(300)
    const closed = await dialog.isVisible().catch(() => false)
    rec(g, '关闭日志面板', !closed)
  }

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G11 §14.1 标准 E2E：模型持久化 / 来源节点不被覆盖 / 4 张 2×2 独立子节点 / 密钥不入日志
// ────────────────────────────────────────────────────────────
async function g11(browser) {
  const g = 'G11 E2E'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  // 配 mock 渠道并启用（填一个可识别的令牌，用于验证密钥不落日志（E2E-02））
  await configureMockChannel(page, { token: 'SECRET-TOKEN-SHOULD-NOT-LEAK' })

  // ── E2E-02：选模型 → 重载后仍选中，且密钥不出现在页面 ──
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)
  const panel = await genPanel(page)
  await pickParam(panel, 'model', 'GPT Image 2')
  await sleep(600)
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(800)
  // 重载后选中态丢失，必须重新选中节点，才谈得上从面板读回参数
  const panelAfter = await genPanel(page)
  const modelAfterReload = await paramLabel(panelAfter, 'model').catch(() => '')
  rec(g, 'E2E-02 重载后模型仍选中', modelAfterReload === 'GPT Image 2', modelAfterReload)
  const bodyText = await page.locator('body').innerText().catch(() => '')
  rec(g, 'E2E-02 页面不含明文密钥', !bodyText.includes('SECRET-TOKEN-SHOULD-NOT-LEAK'))

  // ── E2E-03：生成 1 张 → 结果回填到生成节点本体（N=1 不建结果组，§6.16），来源提示词不被覆盖 ──
  // 重载后视口可能偏移，先复位视图保证节点完整可见可交互
  await resetView(page)
  await sleep(500)
  const gen2 = page.locator('[data-node-type="generation"]')
  // 模板可能产生多个生成节点，统一取第一个并在整个 E2E-03/04 中复用同一 nodeId
  const genId = await gen2.first().getAttribute('data-node-id')
  const genNode = page.locator(`[data-node-id="${genId}"]`)
  const panel3 = await genPanel(page, genNode)
  await panelPrompt(panel3).fill('单张来源不被覆盖')
  await sleep(400)
  const srcPromptBefore = await readPanelPrompt(panel3)
  rec(g, 'E2E-03 提示词已写入来源节点', srcPromptBefore === '单张来源不被覆盖', srcPromptBefore)
  await page.screenshot({ path: `${OUT}/16a-g11-before-click.png` })
  // N=1：结果**回填到节点本体**，不新建节点（§6.16）—— 故这里不数新增节点
  await panelRunBtn(page).first().dispatchEvent('click')

  // 等该节点自己出图
  let filled = false
  for (let i = 0; i < 60; i++) {
    const src = await genNode.locator('[data-node-asset]').first().getAttribute('src').catch(() => '')
    if ((src ?? '').startsWith('blob:')) {
      filled = true
      break
    }
    await sleep(250)
  }
  rec(g, 'E2E-03 N=1 结果回填到节点本体', filled)
  const rg3 = await page.locator('[data-result-group]').count()
  rec(g, 'E2E-03 N=1 不建结果组', rg3 === 0, `groups=${rg3}`)
  // 来源提示词不被产物覆盖
  const panel3After = await genPanel(page, genNode)
  const srcPromptAfter = await readPanelPrompt(panel3After)
  rec(g, 'E2E-03 来源提示词未被产物覆盖', srcPromptAfter === '单张来源不被覆盖', srcPromptAfter)

  // ── E2E-04：同一节点改选 4 张 → 铺 4 个并列承载节点（N≥2 不建结果组）──
  await resetView(page).catch(() => {})
  await sleep(400)
  const panel4 = await genPanel(page, genNode)
  await setCount(panel4, '4 张')
  await sleep(300)
  const before4 = await page.locator('[data-node-type="generation"]').count()
  await panelRunBtn(page).first().dispatchEvent('click')

  /**
   * 等 **4 个新承载节点**（N≥2 铺并列节点、不建结果组 —— 用户 2026-09-17）。
   * 沿用原「四宫格 2×2」这条几何断言：4 个节点的坐标应呈 2 个不同 y × 2 个不同 x。
   */
  let nodes4 = 0
  for (let i = 0; i < 60; i++) {
    nodes4 = (await page.locator('[data-node-type="generation"]').count()) - before4
    if (nodes4 >= 4) break
    await sleep(250)
  }
  rec(g, 'E2E-04 生成 4 张 → 铺出 4 个新承载节点', nodes4 === 4, `新增=${nodes4}`)
  rec(g, 'E2E-04 N≥2 不建结果组', (await page.locator('[data-result-group]').count()) === 0)
  let imgs4 = 0
  for (let k = 0; k < 24; k++) {
    imgs4 = await page.locator('[data-node-asset][src^="blob:"]').count()
    if (imgs4 >= 4) break
    await sleep(250)
  }
  rec(g, 'E2E-04 4 张都渲染出缩略图', imgs4 >= 4, `img=${imgs4}`)
  const boxes4 = await page
    .locator('[data-node-type="generation"]')
    .evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect()
        return { x: Math.round(r.left), y: Math.round(r.top) }
      }),
    )
  const tops4 = boxes4.map((b) => b.y)
  const lefts4 = boxes4.map((b) => b.x)
  rec(
    g,
    'E2E-04 承载节点呈网格排布（≥2 个不同 y 且 ≥2 个不同 x）',
    new Set(tops4).size >= 2 && new Set(lefts4).size >= 2,
    `y=${new Set(tops4).size} x=${new Set(lefts4).size}`,
  )
  await page.screenshot({ path: `${OUT}/17-g11-e2e04.png` })

  // ── 密钥不落日志（E2E-02 后半）：日志面板打开后正文不含明文 ──
  await page.getByRole('button', { name: '日志' }).click()
  await sleep(700)
  const dialog = page.getByRole('dialog', { name: '日志面板' })
  const logOpen = await dialog.isVisible().catch(() => false)
  const logText = logOpen ? await dialog.innerText() : ''
  rec(g, 'E2E-02 日志不含明文密钥', logOpen && !logText.includes('SECRET-TOKEN-SHOULD-NOT-LEAK'))
  if (logOpen) await dialog.getByRole('button', { name: '关闭' }).click()

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G22 版本历史 + 画布时间轴（M4-3，§6.21 / §4.1）——**已于 2026-09-16 下线，不再跑**
//
// 下线原因见产品文档 §6.21：画布的生成语义是「产出落在空槽上」，源节点已有内容时
// 产物落到**新建的承载节点**上，于是「按节点攒版本、再回退」这条动线自相矛盾
// （挂在源节点 = 攒它并不持有的图；挂在新节点 = 只跑过一次，永远只有 1 版）。
// 功能入口既已移除，继续跑这组只会拿「已删除的功能没出现」当失败——
// 那是**断言与产品现状脱节**，不是缺陷。函数体保留，便于日后若恢复该功能时参照。
//
// 原流程：
// 跑两次生成 → 右键「版本历史」→ 面板列 2 版 → Ctrl+点击临时预览 → Esc 退出
// → 双击恢复 v1（追加 v3）→ ⌘H 时间轴（节点 / 状态过滤）
// ────────────────────────────────────────────────────────────
async function g22(browser) {
  const g = 'G22 版本历史+时间轴'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  // 1) 配置 mock 渠道（与 G9 同）
  await configureMockChannel(page)

  // 2) 文生图模板进画布，配置生成节点
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)
  // 参数与提示词在创作面板里（M6-16 起节点本体只剩媒体框）
  const histPanel = await genPanel(page)
  await configureGenPanel(page, histPanel, '屋顶的猫')

  // 3) 跑两次。**2026-09-16 口径变更**：产出永远落在空槽上——第一次落在生成节点自己
  //    身上，第二次因为源节点已有图、不再是空槽，**新建承载节点**接第二张。
  //    完成信号仍是「生成按钮回到空闲态 + 有节点出图」。
  const runBtn = panelRunBtn(page)
  for (let i = 1; i <= 2; i++) {
    await runBtn.click()
    await sleep(400) // 让按钮先进入运行态，避免把「还没开始」读成「已完成」
    let done = false
    for (let t = 0; t < 60; t++) {
      // 第 2 次生成会新建节点，旧面板的按钮随选中变化而卸载 —— 用「有节点出图」兜底判定
      const label = await runBtn.getAttribute('aria-label').catch(() => '')
      if (label === '生成当前节点') { done = true; break }
      if (label === null && (await page.locator('[data-node-asset]').count()) > 0) { done = true; break }
      await sleep(250)
    }
    const assetCount = await page.locator('[data-node-asset]').count()
    rec(g, `第 ${i} 次生成完成并有节点出图`, done && assetCount >= i, `asset=${assetCount}`)
    await sleep(600)
  }

  // 4) 两次生成后应是**两个**生成节点（第二个承载第二次的产物）
  const genCount = await page.locator('[data-node-type="generation"]').count()
  rec(g, '两次生成产出两个生成节点（产出落在空槽上）', genCount === 2, `count=${genCount}`)

  // 5) 右键**最新那个**生成节点 → 「版本历史」→ 面板出现且列 1 版（它是新建的，只跑过一次）
  await page.locator('[data-node-type="generation"]').last().click({ button: 'right', force: true })
  await sleep(300)
  const historyItem = page.locator('[data-context-menu-item="history"]')
  rec(g, '右键菜单出现「版本历史」', (await historyItem.count()) > 0)
  await historyItem.click()
  await sleep(600)
  const panel = page.locator('[data-version-history-panel]')
  rec(g, '版本历史面板出现', (await panel.count()) === 1)
  const rows2 = await page.locator('[data-version-row]').count()
  rec(g, '新节点列出 1 版（它只跑过一次）', rows2 === 1, `rows=${rows2}`)

  // 5) Ctrl + 点击 v1 → 临时预览出现（30% 叠加）；Esc 退出
  await page.locator('[data-version-row="1"]').click({ modifiers: ['Control'] })
  await sleep(400)
  const previewShown = await page.locator('[data-version-preview]').count()
  rec(g, 'Ctrl+点击出现临时预览', previewShown === 1)
  await page.keyboard.press('Escape')
  await sleep(250)
  const previewGone = await page.locator('[data-version-preview]').count()
  rec(g, 'Esc 退出预览', previewGone === 0)

  // 6) 双击 v1 → 恢复该版本并追加新 RunRecord（该节点变 2 版，最新为 v2）
  await page.locator('[data-version-row="1"]').dblclick()
  await sleep(700)
  const rows3 = await page.locator('[data-version-row]').count()
  rec(g, '双击恢复 v1 后追加新版本（2 版）', rows3 === 2, `rows=${rows3}`)
  const firstRow = await page.locator('[data-version-row]').first().getAttribute('data-version-row')
  rec(g, '最新版本为 v2', firstRow === '2', `first=${firstRow}`)
  await page.screenshot({ path: `${OUT}/35-g22-version-history.png` })

  // 7) Ctrl+H 打开时间轴：列出记录，节点过滤与状态过滤可用
  await page.keyboard.press('Control+h')
  await sleep(500)
  const timeline = page.locator('[aria-label="画布时间轴"]')
  rec(g, 'Ctrl+H 打开时间轴', (await timeline.count()) === 1)
  const allRows = await page.locator('[data-timeline-row]').count()
  // 两个节点各有一条成功记录，新建的那个恢复一次 → 合计 3 条
  rec(g, '时间轴列出全部记录', allRows === 3, `rows=${allRows}`)
  await page.locator('[data-timeline-node-filter]').selectOption({ index: 1 })
  await sleep(400)
  const nodeRows = await page.locator('[data-timeline-row]').count()
  rec(g, '按节点过滤生效', nodeRows >= 1 && nodeRows < allRows, `rows=${nodeRows}/${allRows}`)
  await page.locator('[data-timeline-status-filter] button', { hasText: '失败' }).click()
  await sleep(400)
  const failRows = await page.locator('[data-timeline-row]').count()
  rec(g, '按状态过滤（失败 → 0 条）', failRows === 0, `rows=${failRows}`)
  await page.screenshot({ path: `${OUT}/36-g22-timeline.png` })
  await page.locator('[aria-label="画布时间轴"] button', { hasText: '关闭' }).click()
  await sleep(300)
  rec(g, '关闭时间轴', (await page.locator('[aria-label="画布时间轴"]').count()) === 0)

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G23 LLM 优化与翻译（M4-4 / §6.7）。
//
// ⚠️ **口径已变（用户 2026-10-23，取代 2026-09-24）**：面板 = LLM 输入草稿
// （`data.draft`），节点正文 = 结果与下游输入（`data.text`），两者**不再同步**。
// 没有「写入节点」按钮；节点正文双击手写。
//
// 点「生成」时，正文为空且草稿非空 → 执行层先调文本模型生成正文，再跑下游；
// 正文已有内容 → 不覆盖，直接跑下游。有上游图时走「反推」指令并带图，
// 纯文本需求走内部 compose 指令。这条链路必须真机验：单测只证明决策，
// 证明不了「点生成按钮真的接上了」。
// ────────────────────────────────────────────────────────────
async function g23(browser) {
  const g = 'G23 LLM优化翻译'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  // 1) 配置 mock 渠道（同 g9）：新增 → 验证（拉全部模型）→ 勾选 → 启用
  const g23ch = await configureMockChannel(page, { isolate: true })
  rec(g, '渠道验证通过（模型缓存含 chat）', g23ch.verified)

  /*
   * 2) 建提示词节点并写入正文。
   *
   * 编辑入口 2026-09-21 变了：双击正文不再是「进节点内编辑态」（那个 textarea
   * 已删除），而是**全选**；正文编辑统一走**文本编辑灯箱**。
   * 这里走跟用户一样的路：右键 → 全屏编辑 → 写 → Esc。
   * 用 `setTextViaEditor` 而不是各写一遍，避免下次再改入口时又漏掉几处。
   */
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await sleep(400)
  await createProject(page)
  await addNodeViaToolbar(page, 'prompt')
  await sleep(400)
  const promptNode = page.locator('[data-node-type="prompt"]').first()
  await setTextViaEditor(page, promptNode, '一只猫')
  const nodeText = async () => (await promptNode.innerText().catch(() => ''))
  rec(g, '初始文本', (await nodeText()).includes('一只猫'))

  // 3) 单击选中 → 创作面板（prompt 模式）选渠道 + 文本模型
  await promptNode.click()
  await sleep(400)
  const panel = page.locator('[data-creation-panel]')
  const hasPanel = (await panel.count()) === 1
  rec(g, '创作面板出现（prompt 模式）', hasPanel)
  if (!hasPanel) {
    await page.screenshot({ path: `${OUT}/diag-g23-no-panel.png` })
    await ctx.close()
    return
  }
  /**
   * 提示词节点也**没有平台 chip** 了（用户 2026-09-27 第 8 轮：
   * 「提示词节点也不需要平台的配置了，只需要模型即可」）。
   * 渠道由面板的解析链自动落到节点上，这里直接选模型。
   */
  await sleep(250)
  await pickParam(panel, 'model', 'GPT-6 Astra')
  await sleep(250)
  rec(g, 'prompt 模式模型 chip 带出所选文本模型', (await paramLabel(panel, 'model')) === 'GPT-6 Astra')
  // §6.7 第三部分：提示词节点面板同样以生成按钮收尾。
  // 提示词节点自己不发请求（执行计划里写死「它的语义是让下游生成节点出图」），
  // 所以这个按钮点下去是**触发下游生成**，文案必须说清，否则等于按了个寂寞。
  rec(
    g,
    '提示词面板有生成按钮（触发下游生成）',
    (await panel.locator('button[aria-label="生成下游节点"]').count()) === 1,
  )
  await page.screenshot({ path: `${OUT}/37-g23-panel-ready.png` })

  /**
   * 4) 面板与正文**分离**（用户 2026-10-23 定稿）。
   *
   * 面板只读草稿，节点手写正文不能反向带进面板；没有「写入节点」按钮。
   */
  const panelTa = () => panelPrompt(panel)
  rec(g, '★ 面板不回退显示节点正文（只读草稿）', (await readPanelPrompt(panel)) === '')
  rec(g, '节点正文仍保留灯箱手写内容', (await nodeText()).includes('一只猫'))
  rec(
    g,
    '「写入节点」按钮已删除',
    (await panel.locator('[data-panel-prompt-apply]').count()) === 0,
  )

  // 5) 面板输入只写草稿，节点正文不被实时覆盖
  await panelTa().click()
  await panelTa().fill('面板草稿')
  await panelTa().blur()
  await sleep(600)
  rec(g, '★★ 面板输入只写草稿，不改节点正文', (await nodeText()).includes('一只猫') && !(await nodeText()).includes('面板草稿'))
  rec(g, '面板草稿已写入', (await readPanelPrompt(panel)) === '面板草稿')

  // 6) 面板「优化」→ 以草稿为输入，LLM 结果写入正文（mock 返回 mock:<system+text>）
  await panel.locator('[data-panel-prompt-tools] button', { hasText: '优化' }).click()
  let optimized = false
  for (let i = 0; i < 30; i++) {
    if ((await nodeText()).includes('mock:')) {
      optimized = true
      break
    }
    await sleep(200)
  }
  rec(g, '★ 面板「优化」以草稿为输入，结果进正文', optimized)
  rec(g, '草稿不被 LLM 结果覆盖', (await readPanelPrompt(panel)) === '面板草稿')

  // 7) Ctrl+Z → 优化结果回滚（进撤销栈）
  await page.keyboard.press('Control+z')
  await sleep(400)
  rec(g, '★ 优化结果可撤销（还原成手写正文）', !(await nodeText()).includes('mock:'))

  // 9) 节点本体「优化」按钮（底部弱化按钮，hover 显形）→ 直接改正文（原有行为不变）
  await promptNode.hover()
  await sleep(250)
  await promptNode.locator('[data-prompt-tools] button').first().click()
  let nodeRan = false
  for (let i = 0; i < 30; i++) {
    if ((await nodeText()).includes('mock:')) {
      nodeRan = true
      break
    }
    await sleep(200)
  }
  rec(g, '节点本体「优化」按钮可用（直接改正文）', nodeRan)
  const afterNodeRun = await nodeText()

  // 10) 面板点「翻译」→ 同样直接改正文
  const bodyBeforeTranslate = afterNodeRun
  await panel.locator('[data-panel-prompt-tools] button', { hasText: '翻译' }).click()
  let translated = false
  for (let i = 0; i < 30; i++) {
    const t = await nodeText()
    if (t !== bodyBeforeTranslate) {
      translated = true
      break
    }
    await sleep(200)
  }
  rec(g, '面板点「翻译」→ 正文变化', translated)
  await page.screenshot({ path: `${OUT}/38-g23-after-translate.png` })

  /**
   * 10.5) ★ 用户 2026-10-23 的核心链路：正文为空 + 面板有草稿 → 点生成
   *       先让文本模型产出正文，再跑下游生成节点。
   *
   * 这是单测覆盖不到的一段：`composePrompt` 只证明「决策对」，
   * 这里证明「提示词面板的生成按钮真的把它接上了」。
   */
  await setTextViaEditor(page, promptNode, '')
  await panelTa().click()
  await panelTa().fill('')
  await panelTa().blur()
  await sleep(400)
  /* 创作面板会盖住左下角的「新建节点」按钮，先点空白收面板 */
  await clickBlankCanvas(page)

  /**
   * 下游生成节点走「从输出端口拖到空白 → 菜单里选生成节点」。
   *
   * 这一步同时完成**建节点 + 连线**，比「先建节点、再从一个 2×2 的端点拖到
   * 另一个 2×2 的端点」稳得多；后者一旦落空就会弹「新建并连接」菜单，
   * 反而把下一次重试挡住（本次实测踩到）。
   */
  await promptNode.hover()
  await sleep(250)
  const edgesBefore = await page.locator('[data-edge]').count()
  {
    const ob = await promptNode.locator('[data-port="output"]').boundingBox()
    /**
     * 落点放在**右侧空区**：既避开左侧一级导航，也让新建节点与提示词节点
     * 不重叠（否则生成面板会盖住提示词节点，后续点不回去）。
     */
    const drop = await page.evaluate(() => {
      const blocked =
        '[data-node-id],[data-creation-panel],[data-canvas-toolbar],[data-canvas-minimap],[data-app-sidebar]'
      const candidates = [
        [900, 140],
        [900, 300],
        [1000, 140],
        [1000, 320],
        [380, 140],
      ]
      for (const [x, y] of candidates) {
        const el = document.elementFromPoint(x, y)
        if (el && !el.closest(blocked) && el.closest('[data-canvas-surface]')) return { x, y }
      }
      return null
    })
    if (ob && drop) {
      await page.mouse.move(ob.x + ob.width / 2, ob.y + ob.height / 2)
      await page.mouse.down()
      await page.mouse.move(ob.x + 40, ob.y + 8, { steps: 5 })
      await page.mouse.move(drop.x, drop.y, { steps: 18 })
      await page.mouse.up()
      await sleep(700)
    }
  }
  const connectItem = page.locator('[data-link-menu-item="create:generation"]')
  const hasConnectItem = (await connectItem.count()) > 0
  rec(g, '★ 提示词输出拖到空白出现「生成节点」菜单', hasConnectItem)
  if (hasConnectItem) await connectItem.click()
  await sleep(1200)
  const genCount = await page.locator('[data-node-type="generation"]').count()
  rec(g, '★ 为草稿链路新建下游生成节点', genCount === 1, `generation=${genCount}`)
  const genNode = page.locator('[data-node-type="generation"]').last()
  const genPanelLoc = await genPanel(page, genNode)
  await configureGenPanel(page, genPanelLoc, null)
  await sleep(300)
  const wired = await page.locator('[data-edge]').count()
  rec(g, '★ 提示词 → 生成 已连上', wired > edgesBefore, `edges=${wired}`)

  // 回到提示词节点：写草稿、点生成
  /* 生成节点的创作面板会盖住提示词节点，先点空白收起再点回去 */
  await clickBlankCanvas(page)
  await promptNode.click()
  await sleep(400)
  await panelTa().click()
  await panelTa().fill('写一个小乌龟的故事')
  await panelTa().blur()
  await sleep(500)
  await panelRunBtn(page).click()

  let composed = false
  for (let i = 0; i < 60; i++) {
    if ((await nodeText()).includes('mock:')) {
      composed = true
      break
    }
    await sleep(200)
  }
  rec(g, '★★ 点生成：面板草稿先走 LLM，结果写进提示词节点正文', composed)
  rec(g, '★★ 生成后的正文确实来自这条草稿', (await nodeText()).includes('写一个小乌龟的故事'))

  let downAsset = false
  for (let i = 0; i < 80; i++) {
    if ((await page.locator('[data-node-type="generation"] [data-node-asset]').count()) > 0) {
      downAsset = true
      break
    }
    await sleep(250)
  }
  rec(g, '★★ 补完正文后下游生成节点真的出图', downAsset)
  rec(g, '草稿仍留在面板（结果不反写草稿）', (await readPanelPrompt(panel)) === '写一个小乌龟的故事')
  await page.screenshot({ path: `${OUT}/39-g23-compose-downstream.png` })

  /**
   * 11) 工具行的**外观与位置**（用户 2026-09-24 两轮反馈）：
   *  ① 它和渠道 / 模型 chip 同形（同高、无边框、透明底、同字号）；
   *  ② 与参数组之间只有**一条竖线**；
   *  ③ 字数行不再撑出大空隙。
   *
   * 判据全用**几何 + 计算样式**：只看渲染结果判断不了「像不像」，
   * 而这几条恰恰是视觉一致性问题，必须量出来。
   */
  const ui = await panel.evaluate((panelEl) => {
    const group = panelEl.querySelector('[data-panel-part="params"] [class*="toolGroup"]')
    const btn = group?.querySelector('button')
    /**
     * 比对的 chip 取**模型**那一个（用户 2026-09-27 第 8 轮起提示词节点
     * 也没有平台 chip 了，取它会让这里恒为 null、整组断言静默失真）。
     */
    const chip = panelEl.querySelector('[data-param-chip="model"]')
    const count = panelEl.querySelector('[data-panel-prompt-count]')
    const params = panelEl.querySelector('[data-panel-part="params"]')
    if (!group || !btn || !chip) return null
    const bs = getComputedStyle(btn)
    const cs = getComputedStyle(chip)
    const divider = getComputedStyle(group, '::before')
    const countBox = count?.getBoundingClientRect()
    const paramsBox = params?.getBoundingClientRect()
    return {
      sameHeight: Math.abs(btn.getBoundingClientRect().height - chip.getBoundingClientRect().height) <= 1,
      sameFont: bs.fontSize === cs.fontSize && bs.fontWeight === cs.fontWeight,
      btnBorder: bs.borderStyle,
      btnRadius: bs.borderRadius,
      chipRadius: cs.borderRadius,
      dividerW: divider.width,
      dividerH: divider.height,
      dividerContent: divider.content,
      /**
       * 字距：正文 / 参数 chip / 按钮要走**同一条**，而且不能是 `normal`
       * （用户 2026-10-05 第 4 批：「图三这些文字字间距都很小，显示的很挤」）。
       *
       * ⚠️ 这三处必须一起比：`font: inherit` **带不出**字距（Chrome 下按钮会回到 `normal`），
       * 所以 base.css 里额外写了 `letter-spacing: inherit` —— 少了那一句，
       * chip / 按钮与正文就不是一个字距（实测过：body 0.64px、按钮 normal）。
       */
      tracking: {
        prompt: getComputedStyle(panelEl.querySelector('[data-panel-prompt]')).letterSpacing,
        chip: cs.letterSpacing,
        btn: bs.letterSpacing,
      },
      /** 字数行下沿到参数行上沿的距离：应当是常规间距，不是一整行空白 */
      gapAfterCount: countBox && paramsBox ? Math.round(paramsBox.top - countBox.bottom) : null,
      /** 工具组与生成按钮同一行（顶边接近） */
      sameRowAsRun: (() => {
        const run = panelEl.querySelector('[data-panel-run]')
        if (!run) return false
        return Math.abs(group.getBoundingClientRect().top - run.getBoundingClientRect().top) <= 4
      })(),
    }
  })
  rec(g, '★ 工具行与参数 chip 同高', !!ui?.sameHeight, `h相同=${ui?.sameHeight}`)
  rec(g, '★ 工具行与参数 chip 同字号 / 字重', !!ui?.sameFont, `font同=${ui?.sameFont}`)
  rec(
    g,
    '★★ 字距：正文 / 参数 chip / 按钮同一条且非 normal（字不许挤）',
    !!ui &&
      ui.tracking.prompt !== 'normal' &&
      ui.tracking.prompt === ui.tracking.chip &&
      ui.tracking.prompt === ui.tracking.btn,
    JSON.stringify(ui?.tracking),
  )
  rec(
    g,
    '★ 工具按钮与 chip 同为无边框圆角块（不再是小描边胶囊）',
    ui?.btnBorder === 'none' && ui?.btnRadius === ui?.chipRadius,
    `border=${ui?.btnBorder} radius=${ui?.btnRadius}/${ui?.chipRadius}`,
  )
  rec(
    g,
    '★ 工具组与参数组之间只有一条竖线',
    ui?.dividerW === '1px' && ui?.dividerContent === '""',
    `w=${ui?.dividerW} h=${ui?.dividerH} content=${ui?.dividerContent}`,
  )
  rec(
    g,
    '★ 工具组与生成按钮同一排',
    !!ui?.sameRowAsRun,
    `sameRow=${ui?.sameRowAsRun}`,
  )
  rec(
    g,
    '★ 字数行下方不再留大空隙（≤ 16px）',
    typeof ui?.gapAfterCount === 'number' && ui.gapAfterCount <= 16,
    `gap=${ui?.gapAfterCount}px`,
  )

  /**
   * 12) 面板**高度自适应** + 文字框**细滚动条**（用户 2026-09-24 第 1 条）。
   *
   * 「我不想要文字太多的时候右边出现滚动条，自适应就好，包括其他的创作面板」；
   * 「文本输入框可以有滚动条，但是要细一点，而且不要上下两个箭头，
   *   同时滚动条的背景颜色也不要」。
   *
   * 判据：面板**长高**（而不是内部出现滚动条），
   * 文字框的 `resize` 关掉（右下角那个拖拽手柄是死的）、滚动条为 thin。
   */
  // 先量短文本时的面板高度
  await panelTa().fill('短')
  await panelTa().blur()
  await sleep(600)
  const shortH = (await panel.boundingBox())?.height ?? 0

  // 再灌 30 行，面板应变高
  const longLines = Array.from({ length: 30 }, (_, i) => `第 ${i + 1} 行`).join('\n')
  await panelTa().fill(longLines)
  await panelTa().blur()
  await sleep(900)
  const longPanel = await panel.evaluate((el) => {
    const b = el.getBoundingClientRect()
    /** 提示词框现在是富文本框（`[data-panel-prompt]`），不再有 textarea */
    const ta = el.querySelector('[data-panel-prompt]')
    return {
      h: Math.round(b.height),
      // 面板底部相对视口的位置：验证它没有伸到屏幕外
      bottom: Math.round(b.bottom),
      viewportH: window.innerHeight,
      /**
       * 文字框是否在自己滚。
       *
       * 面板**刻意**不是滚动容器（那会把参数浮层裁掉，G46 抓到过），
       * 所以「空间不够」的表现是**文字框滚**，不是面板滚。
       */
      taScrolls: ta ? ta.scrollHeight > ta.clientHeight + 1 : false,
    }
  })
  /**
   * 判据必须容纳**两种正确形态**（面板高度上限取决于「锚点下方还剩多少空间」）：
   *  - 空间够 → 面板长高（用户要的「自适应」）；
   *  - 空间不够 → 面板停在上限、内部滚动（绝不把内容裁掉，见下一条）。
   *
   * 这条用例里提示词节点靠近屏幕下方，所以走的是第二种。
   * **不能**只断言「变高了」—— 那会把「高度被合理钳制」误判成缺陷。
   */
  const grewOrScrolls = (() => {
    if (longPanel.h > shortH + 20) return { ok: true, why: '面板长高了' }
    return longPanel.taScrolls
      ? { ok: true, why: '空间不足 → 文字框自己滚（未裁内容）' }
      : { ok: false, why: '既没长高，文字框也没滚（内容被裁了）' }
  })()
  rec(
    g,
    '★★ 文字变长 → 面板长高；空间不足则文字框自己滚（都不可裁内容）',
    grewOrScrolls.ok,
    `短 ${Math.round(shortH)} → 长 ${longPanel.h}｜${grewOrScrolls.why}`,
  )
  /** 无论哪种形态，面板都**不许伸出屏幕底部**（否则参数行与生成按钮被推出可视区） */
  rec(
    g,
    '★★ 面板不伸出屏幕底部（生成按钮始终可达）',
    longPanel.bottom <= longPanel.viewportH + 2,
    `bottom=${longPanel.bottom} viewport=${longPanel.viewportH}`,
  )

  /**
   * ★★ 面板底部**不许留多余空白**（用户 2026-09-25 报「参数那一排下面怎么这么多空」）。
   *
   * 这是「高度自适应」那次改动的回归：`height:360 → min-height:360` 的同时
   * 把提示词区的 `flex:1 1 auto` 改成了 `flex:0 0 auto`，剩余空间没人吸收，
   * 三段顶在上边、底部露出一条死白（实测 74px）。
   *
   * 判据：最后一段（参数行）底边到面板底边的距离 ≤ **内边距 + 2px 容差**。
   * 内边距实测 13px（= padding 设计值 × zoom 0.75），故阈值取 16px ——
   * 与上面「字数行下方不再留大空隙」同一口径，且留了亚像素余量。
   *
   * 注意这一条要放在**短内容**之后量：内容一长面板就被内容撑满，
   * 空白自然消失，那时断言恒真、什么也证明不了。
   */
  await panelTa().fill('短')
  await panelTa().blur()
  await sleep(700)
  const tailGap = await panel.evaluate((el) => {
    const b = el.getBoundingClientRect()
    const kids = [...el.children]
    const last = kids[kids.length - 1]
    if (!last) return null
    const lb = last.getBoundingClientRect()
    return Math.round(b.bottom - lb.bottom)
  })
  rec(
    g,
    '★★ 面板底部无多余空白（参数行下方只剩内边距）',
    typeof tailGap === 'number' && tailGap <= 16,
    `底部留白=${tailGap}px（阈值 16）`,
  )

  const taStyle = await panelTa().evaluate((el) => {
    const cs = getComputedStyle(el)
    /**
     * 读 `scrollbar-width` 的**计算值**：
     *  - 我写过标准属性 → 计算值会是 `thin` / `auto`（非 `auto` 才算写过 thin）；
     *  - 未写过 → `auto`。
     *
     * ⚠️ 这一条是本轮缺陷的**根因检查**：只要声明了标准的 `scrollbar-width`，
     * 现代 Chromium 就切到内置滚动条，并**整组忽略 `::-webkit-scrollbar-*`** ——
     * 于是「隐藏上下箭头」那条规则失效，用户看到的箭头又回来了。
     * 所以这里必须断言它是 `auto`（= 我没写），否则箭头随时可能复活。
     */
    return {
      resize: cs.resize,
      scrollbarWidth: cs.scrollbarWidth,
      scrollbarColor: cs.scrollbarColor,
    }
  })
  rec(
    g,
    '★ 文字框右下角的拖拽手柄已去掉（resize: none）',
    taStyle.resize === 'none',
    `resize=${taStyle.resize}`,
  )
  rec(
    g,
    '★★ 不声明标准 scrollbar-width（否则 Chromium 会忽略 webkit 规则、箭头复活）',
    taStyle.scrollbarWidth === 'auto',
    `scrollbar-width=${taStyle.scrollbarWidth}`,
  )
  /**
   * webkit 伪元素规则必须真的在样式表里。
   *
   * 判据是「从注入的样式表里找得到 `.prompt::-webkit-scrollbar-button` 且带 display:none」——
   * 直接读 CSSOM 查这条规则，比截图更早、也更稳（截图受 headless 的 overlay 滚动条影响，
   * 那是**测不出来**的，本项目已踩过：headless 的 `offsetWidth - clientWidth` 恒为 0）。
   */
  const sbRules = await page.evaluate(() => {
    const found = { button: null, bar: null, track: null }
    /** 取文本框自身的类名（CSS module 哈希过），只认它那一组规则 */
    const ta = document.querySelector('[data-panel-prompt]')
    const promptClass = ta ? [...ta.classList].find((c) => c.includes('prompt')) ?? '' : ''
    /**
     * ⚠️ 选择器是 **CSS module 哈希过的**：`.prompt::-webkit-scrollbar` 实际长成
     * `._prompt_xxxxx_123::-webkit-scrollbar`。所以不能用 `===` 比对整串，
     * 必须按**后缀**匹配伪元素部分。
     */
    for (const sheet of document.styleSheets) {
      let rules
      try {
        rules = sheet.cssRules
      } catch {
        continue
      }
      for (const rule of rules) {
        const sel = rule.selectorText ?? ''
        if (!sel.includes('::-webkit-scrollbar')) continue
        /*
         * 用**精确后缀**区分，别用 `includes('-button')`：
         * 基类 `::-webkit-scrollbar` 是另外几条的前缀，
         * includes 判断会把顺序搅乱（实测 base 规则被当成 button）。
         */
        /*
         * 只认**提示词文本框自己**那组规则。
         *
         * 页面上还有别的组件也写了 `::-webkit-scrollbar`（如缩略图行、顶栏标签），
         * 它们的规则会先被遍历到 —— 第一版就因此读到了 `display:none`、
         * 而把真正的宽度规则漏过去。所以这里先按「这个元素自己的类名」过滤。
         */
        if (!sel.includes(promptClass)) continue
        if (sel.endsWith('::-webkit-scrollbar-button')) found.button = rule.style.display
        else if (sel.endsWith('::-webkit-scrollbar-track')) found.track = rule.style.background
        else if (sel.endsWith('::-webkit-scrollbar-thumb:hover')) continue
        else if (sel.endsWith('::-webkit-scrollbar-thumb')) continue
        else if (sel.endsWith('::-webkit-scrollbar-corner')) continue
        else if (sel.endsWith('::-webkit-scrollbar')) found.bar = rule.style.width
      }
    }
    return found
  })
  rec(
    g,
    '★★ 箭头已隐藏（webkit button display:none）',
    sbRules.button === 'none',
    `scrollbar-button display=${sbRules.button}`,
  )
  rec(
    g,
    '★ 滚动条宽度已收窄（webkit 6px，屏幕上约 4.5px，系统默认 15px）',
    sbRules.bar === '6px',
    `width=${JSON.stringify(sbRules.bar)}`,
  )
  rec(
    g,
    '★ 轨道取节点内部同色（不是 transparent）',
    !!sbRules.track && !/transparent|rgba\(0, 0, 0, 0\)/.test(sbRules.track),
    `track=${sbRules.track}`,
  )

  await ctx.close()
}

async function g24(browser) {
  const g = 'G24 性能基准'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  await page.goto(BASE, { waitUntil: 'networkidle' })
  await createProject(page)
  await sleep(400)

  // 1) 注入 300/500 拓扑（DEV-only 钩子，等待动态 import 完成）
  let seeded = null
  for (let i = 0; i < 24; i++) {
    seeded = await page
      .evaluate(() => {
        const fn = window.__seedPerfGraph
        return typeof fn === 'function' ? fn() : null
      })
      .catch(() => null)
    if (seeded) break
    await sleep(250)
  }
  rec(g, '种子 300 节点 / 500 连线', !!seeded && seeded.nodes === 300 && seeded.edges === 500, JSON.stringify(seeded))

  // 等落库防抖批写完成，避免与帧率采样重叠
  await sleep(1600)

  // 2) 不裁剪：种子节点应全部挂载（见下方产品决策说明）
  const mounted0 = await nodeCount(page)
  // 产品决策（2026-10-06，用户选 A）：**不做视口裁剪** —— 屏幕外的节点也留在页面里，
  // 换来「在图上 = 在页面里」这条最简单的语义。所以这里断言的是"全都在"，不是"挂载很少"；
  // 大画布的性能由下面两条帧率断言兜底（真撑不住再回来上裁剪）。
  rec(g, '不裁剪：300 个节点全都在 DOM 里', mounted0 >= 300, `mounted=${mounted0}`)
  await page.screenshot({ path: `${OUT}/39-g24-seeded.png` })

  const box = await page.locator('[data-canvas-surface]').boundingBox()
  // 世界 (215,100) 是节点列间隙（prompt 160 宽 + 80 间隙），指针落空处
  const gapX = box.x + 215
  const gapY = box.y + 100

  // 3) 平移后挂载数仍受限（**中键**拖拽平移；空格已改作美工刀，见 #1159）
  await page.mouse.move(gapX, gapY)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(gapX - 420, gapY - 260, { steps: 12 })
  await page.mouse.up({ button: 'middle' })
  await sleep(400)
  const mounted1 = await nodeCount(page)
  rec(g, '平移后节点仍全部在 DOM 里', mounted1 >= 300, `mounted=${mounted1}`)

  /**
   * 帧率口径分档（第 47 / 48 批定性 → 2026-10-09 落地）。
   *
   * 这一组跟着 `npm run dev` 跑（种子钩子 `__seedPerfGraph` 是 DEV-only，生产构建
   * 里根本没有它），而 **dev 构建的帧率不代表用户会遇到的数字**：#238 曾把 dev 的
   * 28fps 当结论写出来，#240 已纠错 —— 生产构建下 150 张图零掉帧。
   * 45fps 是**生产构建**的门槛；拿 dev 数字去撞它只会得到一条永远红的断言。
   *
   * 故：dev 档按 8fps 地板断言（只抓"整档塌掉"级别的回归，实测 14fps），
   * 档位与生产门槛一起写进记录名，防止再被误读成"生产也只跑 14fps"。
   */
  const devTier = await page.evaluate(() => typeof window.__seedPerfGraph === 'function')
  const fpsFloor = devTier ? 8 : 45
  const fpsTier = devTier ? '开发版地板 8fps（生产门槛 45fps 见 #240）' : '生产门槛 45fps'

  // 4) 平移帧率：**中键**拖拽往复 ~1.4s，rAF 采样 1s（空格已改作美工刀，见 #1159）
  const panFps = await sampleFpsDuring(page, async () => {
    await page.mouse.move(gapX, gapY)
    await page.mouse.down({ button: 'middle' })
    for (let i = 0; i < 14; i++) {
      const dx = i % 2 === 0 ? 220 : 40
      const dy = i % 2 === 0 ? 80 : 20
      await page.mouse.move(gapX - 200 + dx, gapY - 200 + dy, { steps: 4 })
      await sleep(55)
    }
    await page.mouse.up({ button: 'middle' })
  })
  rec(g, `平移帧率 ≥ ${fpsFloor}fps｜${fpsTier}`, panFps >= fpsFloor, `${panFps}fps`)

  // 5) 缩放帧率：滚轮往复（落在节点间隙，避免命中 textarea 拦截滚轮）
  const zoomFps = await sampleFpsDuring(page, async () => {
    await page.mouse.move(gapX, gapY)
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, i % 2 === 0 ? -400 : 400)
      await sleep(70)
    }
  })
  rec(g, `缩放帧率 ≥ ${fpsFloor}fps｜${fpsTier}`, zoomFps >= fpsFloor, `${zoomFps}fps`)

  await page.screenshot({ path: `${OUT}/40-g24-perf.png` })
  await ctx.close()
}


// ────────────────────────────────────────────────────────────
// G37 渠道层消费 inputs（M6-12）：上游图 → 下游图，产物真的不同
// ────────────────────────────────────────────────────────────
async function g37(browser) {
  const g = 'G37 图生图（渠道消费 inputs）'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  // 1) 配 mock 渠道并启用（与 G10 同一套路径；含勾选模型）
  const g37ch = await configureMockChannel(page)
  rec(g, '渠道验证通过', g37ch.verified)

  // 2) 图生图模板：底图生成 → 图生图（两个 generation，已连线）
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="img2img"]').click()
  await page.waitForURL(/\/canvas\//)
  /* 同 G2：等模板预置的节点真的出现，别用墙钟时间赌（路由级 lazy chunk + hydrate 后才灌模板） */
  await page
    .locator('[data-node-id]')
    .first()
    .waitFor({ state: 'attached', timeout: 10000 })
    .catch(() => {})
  await sleep(700)

  const up = page.locator('[data-node-id]').filter({ hasText: '底图' }).first()
  const down = page.locator('[data-node-id]').filter({ hasText: '图生图' }).first()
  rec(g, '模板预置「底图」与「图生图」两个节点', (await up.count()) === 1 && (await down.count()) === 1)
  /*
   * 生成成功后节点会按提示词自动改名，不能再靠可见标题定位同一个节点。
   * 在生成前锁定稳定 id，后续配置 / 等图 / 取样都走 id。
   */
  const upId = await up.getAttribute('data-node-id')
  const downId = await down.getAttribute('data-node-id')
  if (!upId || !downId) throw new Error('G37: 模板节点缺少 data-node-id')
  const upNode = page.locator(`[data-node-id="${upId}"]`)
  const downNode = page.locator(`[data-node-id="${downId}"]`)
  /* 同 G2：连线可能比节点晚一拍，等它出现再断言（判据不变，只是不等墙钟） */
  await page
    .locator('[data-edge]')
    .first()
    .waitFor({ state: 'attached', timeout: 5000 })
    .catch(() => {})
  rec(g, '两节点已连线', (await page.locator('[data-edge]').count()) >= 1)

  // §6.8：生成节点本体是媒体框，配置走「选中节点 → 下方创作面板」
  const configure = async (node, prompt) => {
    const panel = await genPanel(page, node)
    await configureGenPanel(page, panel, prompt)
  }
  const generate = async (node) => {
    await genPanel(page, node)
    await panelRunBtn(page).click()
  }
  /**
   * 等**节点本体**出图（不等结果组）。
   *
   * N=1 的产物写回节点本体、不再建结果组（§6.16，M6-24），所以本组的取样源
   * 由「第 n 个结果组」改成「第 n 个生成节点」——本组要证的是「inputs 真被渠道
   * 消费了」（产物像素不同），结果组只是当时顺手用的取样点。
   */
  const waitNodeAsset = async (node, timeout = 15000) => {
    for (let i = 0; i < timeout / 250; i++) {
      const s = await node
        .locator('[data-node-asset]')
        .first()
        .getAttribute('src', { timeout: 750 })
        .catch(() => '')
      /* 共享库迁移后产物 URL 既可能是 fresh blob，也可能是共享库的 http 地址。 */
      if (s) return true
      await sleep(250)
    }
    return false
  }

  // 3) 先出底图（无图像输入 → mock 出灰度图）
  await configure(upNode, '一张底图')
  await generate(upNode)
  rec(g, '底图节点出图（N=1 回填本体，不建结果组）', await waitNodeAsset(upNode))
  await sleep(1200) // 等素材经 800ms 防抖落库

  // 4) 再出图生图（上游产物作为图像输入 → mock 出品红图）
  await configure(downNode, '基于底图重绘')
  await generate(downNode)
  rec(g, '下游节点出图（图生图链路跑通）', await waitNodeAsset(downNode))
  await sleep(1500)

  // 5) 取样两个结果组的像素，证明「inputs 真被渠道消费了」
  const sample = async (node) => {
    let src = ''
    for (let i = 0; i < 24; i++) {
      src =
        (await node
          .locator('[data-node-asset]')
          .first()
          .getAttribute('src', { timeout: 750 })
          .catch(() => '')) ?? ''
      if (src.startsWith('blob:')) break
      await sleep(250)
    }
    if (!src.startsWith('blob:')) return null
    return page.evaluate(async (url) => {
      const img = new Image()
      img.src = url
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const ctx2d = c.getContext('2d')
      ctx2d.drawImage(img, 0, 0)
      const d = ctx2d.getImageData(4, 4, 1, 1).data
      return { rgb: [d[0], d[1], d[2]], w: img.naturalWidth }
    }, src)
  }

  const a = await sample(upNode)
  const b = await sample(downNode)
  rec(g, '底图产物可解码（真实 PNG）', !!a && a.w > 0, a ? `w=${a.w}` : 'no-img')
  rec(g, '下游产物可解码（真实 PNG）', !!b && b.w > 0, b ? `w=${b.w}` : 'no-img')

  if (a && b) {
    const isGray = (p) => Math.abs(p[0] - p[1]) < 24 && Math.abs(p[1] - p[2]) < 24
    const isMagenta = (p) => p[0] > 150 && p[2] > 80 && p[1] < 110 && p[0] - p[1] > 60
    rec(g, '无图像输入 → 灰度图', isGray(a.rgb), `rgb=${a.rgb.join(',')}`)
    rec(
      g,
      '带图像输入 → 品红图（上游图确实被送进渠道）',
      isMagenta(b.rgb),
      `rgb=${b.rgb.join(',')}`,
    )
    rec(g, '两次产物不同（图生图不是「忽略输入的同一张」）', a.rgb.join(',') !== b.rgb.join(','))
  }

  await page.screenshot({ path: `${OUT}/62-g37-img2img.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors[0] ?? '')

  await ctx.close()
}



async function g42(browser) {
  const g = 'G42 导航出口与空渠道引导'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 120)))

  const norm = (s) => s.replace(/\s+/g, '')

  /**
   * 选中生成节点：点节点**头部**（顶 32px 内）。
   * 两个坑：①不能点节点中心——M6-16 起本体中央是 `+` 上传按钮，它的 pointerdown 被
   * stopPropagation（为了不触发节点拖动），且左键点它会弹 `showOpenFilePicker`；
   * ②顶栏是 absolute 浮层（top 12 / 高 44），节点头部若落在它下面会被拦截点击，
   * 所以先按真实坐标判断，必要时用中键把画布内容往下推一段。
   */
  const selectGenNode = async () => {
    const node = page.locator('[data-node-type="generation"]').first()
    let box = await node.boundingBox()
    if (box && box.y < 70) {
      const dy = 70 - box.y + 40
      await page.mouse.move(640, 400)
      await page.mouse.down({ button: 'middle' })
      await page.mouse.move(640, 400 + dy, { steps: 8 })
      await page.mouse.up({ button: 'middle' })
      await sleep(300)
      box = await node.boundingBox()
    }
    if (!box) throw new Error('未找到生成节点')
    await page.mouse.click(Math.round(box.x + 12), Math.round(box.y + 16))
    await sleep(600)
  }

  /*
   * 1) 侧栏底部「全局设置」→ 打开浮层里的设置
   *
   * 这个入口搬过两次家，但**断言的意图一直没变**：它存在、且能到设置。
   *  - 2026-09-27：从"首页顶栏的后台设置按钮" → 侧栏一级导航「渠道配置」（跳页）；
   *  - 2026-10-06（对账 #259）：→ 侧栏底部「全局设置」**浮层**（不跳页）。
   *    所以判据从"URL 变成 /settings"换成"浮层里出现设置卡片 + URL 没变"。
   */
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await sleep(400)
  await ensureSidebarOpen(page)

  /**
   * **无项目时点一级「画布」→ 回项目页**（对账 #464）。
   *
   * 文档 §14.1 的 E2E-19 原本写"打开空白画布"，而 2026-09-27 **有意改过**：
   * 老的 `projectId='demo'` 兜底会凭空新建一个叫 demo 的项目、把用户真工作留在别处。
   * 这条断言钉的是**当前口径**（落在 `/projects`）—— 谁把它改回"开一个临时画布"，它就会红。
   * 新 context ⇒ 一个项目都没有，正好是这个场景的前提。
   */
  await page.locator('[data-sidebar-item="/canvas"]').click()
  /**
   * ⚠️ **要等 URL 落定**：`/canvas` 是路由级 lazy（chunk 得先下载），
   * `<Navigate>` 是在那一帧渲染时才执行的 —— 点完立刻读 URL 会读到 `/canvas` 本身。
   * （第一版固定 sleep 500ms 就是这么红的：不是行为错，是判据读早了。）
   */
  await page.waitForURL(/\/projects$/, { timeout: 8000 }).catch(() => {})
  rec(
    g,
    '★ 无项目时点「画布」→ 落回项目页（E2E-19 的当前口径）',
    new URL(page.url()).pathname === '/projects',
    page.url(),
  )
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await ensureSidebarOpen(page)
  await sleep(200)

  await page.locator('[data-sidebar-settings]').click()
  await sleep(500)
  rec(
    g,
    '侧栏底部「全局设置」能到设置（浮层形态，**不跳页**）',
    (await page.locator('[data-global-settings-panel] [data-settings-card]').count()) >= 1 &&
      !page.url().includes('/settings'),
    `url=${page.url()}`,
  )
  /*
   * ★ 设置页的「← 返回」按钮**已按用户要求移除**（2026-09-27）：
   * 「工作区的返回按钮都可以不用了，目前可以直接在侧边栏进行替换了」。
   *
   * 所以这里**反过来断言它不存在** —— 少了这条，将来有人「顺手加回去」
   * 就会多出第二套导航，而没有断言会拦住它。（浮层形态下更彻底：
   * 用户 2026-10-06 明确「关掉就是返回当前的浏览了，所以不需要返回浏览」。）
   */
  rec(
    g,
    '★ 设置里不再有自己的「← 返回」（关掉浮层即返回）',
    (await page.locator('[data-settings-back]').count()) === 0,
  )
  // 关掉浮层，后面的步骤照常往下走
  await page.keyboard.press('Escape')
  await sleep(300)
  rec(g, '关掉浮层后回到原页面（Esc 有效）', (await page.locator('[data-global-settings]').count()) === 0)
  /*
   * ★ 顺带钉住"路由保留"这条决定（对账 #259）：书签 / 深链 / 自动化探针都还在用它，
   * 删掉是把一条可用入口打断。浮层是**新的主入口**，不是"唯一入口"。
   */
  await gotoSettings(page)
  await sleep(500)
  rec(
    g,
    '★ /settings 深链仍可达（路由保留）',
    (await page.locator('[data-settings-card]').count()) >= 1,
  )

  // 2) 模板建一个画布项目，记住 URL 供后面比对
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(800)
  const canvasUrl = page.url()

  // 3) 应用壳侧栏承担导航出口（§2.1 / §2.2）
  /*
   * ⛔ 原来的三条断言全部指向**已删除的**画布顶栏
   * （`data-topbar-back` / 品牌文字 / `data-topbar-settings`）以及它的
   * “加大一倍”尺寸 —— 顶栏没了，那几条要么恒假、要么在要求一个不该存在的东西。
   *
   * 能力本身没有消失，只是换了宿主（§6.2 的迁移表）：
   *   品牌 / 返回首页 → 侧栏 Logo（此处不承担返回职责，回首页走导航项）
   *   后台设置        → 侧栏底部「全局设置」（2026-10-06 起是浮层，见 #259）
   * 所以改为断言**新宿主**，并补一条「旧顶栏确实不在」的护栏。
   */
  await ensureSidebarOpen(page)
  rec(g, '应用壳侧栏在全路由常驻', (await page.locator('[data-app-sidebar]').count()) === 1)
  /**
   * 后台设置入口在 2026-10-06 又搬了一次家（对账 #259）：
   * 从「一级导航『渠道配置』」→ **侧栏底部的「全局设置」按钮**（打开浮层，不跳页）。
   * 所以这条断言换成新宿主 + 新形态，并把它**真的打开一次**当作证据。
   */
  rec(
    g,
    '★ 侧栏底部的「全局设置」是后台设置入口（不再是某个一级导航项）',
    (await page.locator('[data-sidebar-settings]').count()) === 1 &&
      (await page.locator('[data-sidebar-item="/settings"]').count()) === 0,
  )
  await page.locator('[data-sidebar-settings]').click()
  await sleep(400)
  rec(
    g,
    '★★ 点它打开全局设置浮层，且落在「渠道配置」',
    (await page.locator('[data-global-settings]').count()) === 1 &&
      (await page.locator('[data-global-settings-panel] [data-settings-card]').count()) >= 1 &&
      (await page.locator('[data-global-settings-tab="channels"]').getAttribute('aria-pressed')) ===
        'true',
  )
  await page.keyboard.press('Escape')
  await sleep(300)
  rec(g, '★ Esc 能关掉浮层（关掉即回到刚才的页面）', (await page.locator('[data-global-settings]').count()) === 0)
  rec(
    g,
    '★ 画布页不再有旧的顶部悬浮栏（§6.2 已去除）',
    (await page.locator('[data-topbar]').count()) === 0,
  )

  /**
   * 侧栏宽度两档（§5.10）：收起 64 / 展开 240。
   * 这条替代了原来的「顶栏加大一倍」：同一个意图 —— **壳层的尺寸是产品口径**，
   * 不是随手写的数 —— 只是对象从顶栏换成了侧栏。
   */
  const sidebarWidths = await measureSidebarWidths(page)
  rec(
    g,
    '★ 侧栏两档宽度：收起 64 / 展开 240（§5.10）',
    sidebarWidths.collapsed === 64 && sidebarWidths.expanded === 240,
    `收起=${sidebarWidths.collapsed} 展开=${sidebarWidths.expanded}`,
  )

  /*
   * 「后台设置在日志右边」这条**随顶栏一并作废**（§6.2）。
   *
   * 它原先约束的是「一横向工具栏里两个按钮的左右顺序」。现在这两件事
   * 分居两处、不在同一个容器里（日志在画布右上角、渠道配置在一级侧栏），
   * 没有任何「谁在谁右边」可言 —— 继续断言只会测出一个无意义的结果。
   * 取而代之的是下面这条**跨页可达性**：从画布出发，日志能开、渠道配置能到。
   */
  const logBtnOnCanvas = page.locator('[data-canvas-log]')
  rec(g, '★ 画布右上角有日志入口（§6.2 迁移）', (await logBtnOnCanvas.count()) === 1)
  await logBtnOnCanvas.click()
  await sleep(400)
  const logOpened = await page.locator('[data-log-panel]').count()
  rec(g, '★ 点它能打开日志面板', logOpened === 1, `logPanel=${logOpened}`)
  if (logOpened) {
    // 关掉，别影响后面的用例
    await page.keyboard.press('Escape')
    await sleep(300)
  }

  /**
   * 4) 渠道都停用：**创作面板**给出引导条。
   *
   * ⚠️ 场景改过（2026-10-08）：原来是「一条渠道都没有」，而内置渠道**恒常驻**
   * （用户第 20 批）⇒ 那一档在界面上已经不可达。改成验它的隔壁那一档
   * ——「渠道都在、但一条都没启用」，那才是用户真会遇到的情形
   * （渠道建了、令牌没填 / 开关没开）。
   *
   * M6-16 起节点本体减重为媒体框（§6.8），参数与引导都不在节点里——
   * 所以这里同时断言「面板有引导」与「本体无参数控件、只有占位框 + `+`」。
   */
  await gotoSettings(page)
  await sleep(500)
  await disableAllChannels(page)
  await page.goto(canvasUrl, { waitUntil: 'networkidle' })
  await sleep(900)
  await selectGenNode()
  const hint = page.locator('[data-panel-setup-hint]')
  rec(g, '渠道都没启用时创作面板显示引导条', (await hint.count()) === 1)
  const hintText = norm(await hint.first().innerText())
  rec(g, '引导文案为「已配置的渠道都未启用」', hintText.includes('已配置的渠道都未启用'), hintText)
  rec(
    g,
    '节点本体为媒体框（占位框 + `+`，无任何参数控件）',
    (await page.locator('[data-node-placeholder]').count()) >= 1 &&
      (await page.locator('[data-node-type="generation"] select').count()) === 0 &&
      (await page.locator('[data-node-type="generation"] textarea').count()) === 0 &&
      (await page.locator('[data-node-setup-hint]').count()) === 0,
  )

  /*
   * 5) 面板上的出口能直接进设置
   *
   * 2026-10-06 起（对账 #259）它是**打开浮层并落到「渠道配置」**，不再跳页；
   * 而且浮层是**模态** —— "必须关掉才能点击其他的功能"（用户原话），下面两条各验一半。
   */
  await hint.first().click()
  await sleep(500)
  rec(
    g,
    '★★ 面板上的出口打开「全局设置」浮层并落在渠道配置（不跳页）',
    (await page.locator('[data-global-settings]').count()) === 1 &&
      (await page
        .locator('[data-global-settings-tab="channels"]')
        .getAttribute('aria-pressed')) === 'true' &&
      page.url().includes('/canvas/'),
    `url=${page.url()}`,
  )
  const modalUrl = page.url()
  await page
    .locator('[data-sidebar-item="/projects"]')
    .click({ timeout: 1500 })
    .catch(() => {})
  await sleep(300)
  rec(
    g,
    '★★ 模态：浮层开着时点侧栏导航不生效（必须关掉才能点别的）',
    page.url() === modalUrl,
    `url=${page.url()}`,
  )

  // 6) 建渠道但**不启用** → 文案必须切换。
  //    这两种情况用户最容易混淆：以为「建过」就等于「配好了」。
  await page.getByRole('button', { name: /添加服务商/ }).click()
  await sleep(500)
  await page.getByText('新建服务').first().click()
  await sleep(300)
  /**
   * ⚠️ 2026-10-08：新建服务**默认就是启用的**（对账 #353）⇒ 要复现「建过、但没启用」
   * 这一档，必须显式把它关掉。断言的意图一点没变（用户最容易把「建过」当成「配好了」），
   * 只是动作补了一步。
   */
  await enableSwitch(page).uncheck({ timeout: 8000 }).catch(() => {})
  await sleep(400)
  /**
   * 回画布改走**侧栏「最近项目」**（用户 2026-09-27 移除设置页返回按钮后的替代路径）。
   *
   * 这一点值得单独断言：返回按钮删掉之后，「配完渠道怎么回到刚才那个画布」
   * 必须有别的路 —— 如果侧栏最近项目不可用，用户就被困在设置页了。
   * 断言的是**回到同一个项目**（URL 相等），不只是「回到了画布」。
   */
  /*
   * 浮层形态下"怎么回去"这个问题本身就消失了：**关掉浮层即回到原来那个画布**
   * （用户 2026-10-06：「本身就是关掉就是返回当前的浏览了」）—— 这条比"找返回按钮"更硬。
   */
  await page.keyboard.press('Escape')
  await sleep(400)
  rec(
    g,
    '★★ 关掉浮层就回到原来那个画布（不需要任何"返回"按钮）',
    page.url() === canvasUrl,
    `期望=${canvasUrl} 实际=${page.url()}`,
  )
  /*
   * 而**深链**进 `/settings`（路由按 #259 保留）时，回到画布这条老路径仍然要靠侧栏
   * 「最近项目」—— 继续钉住它，免得哪天路由还在、回来的路却断了。
   */
  await gotoSettings(page)
  await sleep(500)
  await ensureSidebarOpen(page)
  const recentLink = page.locator('[data-sidebar-recent-item]').first()
  rec(g, '深链进设置页后，可从侧栏「最近项目」回画布（替代已删的返回按钮）', (await recentLink.count()) >= 1)
  await recentLink.click()
  await page.waitForURL(/\/canvas\//)
  rec(g, '回到的是原来那个项目（不是新建一个）', page.url() === canvasUrl, `期望=${canvasUrl} 实际=${page.url()}`)
  await sleep(500)
  await selectGenNode()
  const hint2 = await page.locator('[data-panel-setup-hint]').count()
  const hint2Text = hint2 ? norm(await page.locator('[data-panel-setup-hint]').first().innerText()) : ''
  rec(g, '渠道未启用时文案切换为「都未启用」', hint2Text.includes('未启用'), hint2Text)

  // 7) 侧栏底部「全局设置」→ 启用 → 关掉浮层回画布：引导消失，平台下拉出现该渠道
  //    （入口沿革：顶栏「后台设置」→ 一级导航「渠道配置」→ 侧栏底部「全局设置」浮层）
  await ensureSidebarOpen(page)
  await page.locator('[data-sidebar-settings]').click()
  await sleep(500)
  await page.getByText('新建服务').first().click()
  await sleep(300)
  /* 开的是**这条新建服务**的启用开关（不能用 `input[type=checkbox]').first()`：那是列表第一行＝内置渠道） */
  await enableSwitch(page).check({ timeout: 8000 })
  await sleep(400)
  // 同上：关掉浮层即回到原来的画布（模态形态下这是唯一的"回去"动作）
  await page.keyboard.press('Escape')
  await sleep(700)
  rec(g, '渠道启用后节点本体仍无参数控件（参数只在面板）', (await page.locator('[data-node-type="generation"] select').count()) === 0)
  await selectGenNode()
  rec(g, '渠道启用后面板引导条消失', (await page.locator('[data-panel-setup-hint]').count()) === 0)
  const panelNow = page.locator('[data-creation-panel]')
  /**
   * 用户 2026-09-27 起生成节点**不再有平台 chip**（渠道由选路决定），
   * 故这里改为断言「模型下拉已可用、且列出了固定显示名」——
   * 它才是这个面板现在真正要验的东西。
   */
  const modelOpts = await paramOptions(page, panelNow, 'model')
  rec(
    g,
    '★ 渠道启用后模型下拉可用（生成节点已无平台 chip）',
    (await panelNow.locator('[data-param-chip="channel"]').count()) === 0 && modelOpts.length > 0,
    `opts=${JSON.stringify(modelOpts)}`,
  )

  // 8) 刷新后引导不回来（渠道是落库的应用级单例，不是内存态）
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(1000)
  // 刷新后选中态丢失，必须重新选中节点才看得到面板
  await selectGenNode()
  const modelAfterReload = await paramOptions(page, page.locator('[data-creation-panel]'), 'model')
  rec(
    g,
    '刷新后仍无引导（渠道已落库）',
    (await page.locator('[data-panel-setup-hint]').count()) === 0 && modelAfterReload.length > 0,
    `opts=${JSON.stringify(modelAfterReload)}`,
  )

  /**
   * 9) 工作台里同样有进入后台设置的出口。
   *
   * 沿革：最早验的是漫画页顶栏 → comic 移除后改为画布页顶栏 →
   * **2026-09-27 应用壳改版后顶栏整体去除**（产品文档 §6.2），
   * 出口归一级导航「渠道配置」。断言**意图始终没变**：
   * 「在工作台里能进后台设置」。
   *
   * 不要因为入口换地方就把这一条删掉：这是本项目**修过一次回归**的地方
   * （§七「工作区导航断头路」——当时文档标 ✅，按钮根本不存在）。
   * 入口会搬家，但「搬完之后还在不在」必须一直有人守着。
   */
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await sleep(300)
  /** 用既有的 `createProject`：它会按「空态 / 网格态」自己选入口，不重复实现一遍 */
  await createProject(page)
  // 壳层随路由常驻；等侧栏真出来再断言（lazy chunk 渲染有时间差）
  await page.locator('[data-app-sidebar]').waitFor({ state: 'visible', timeout: 8000 })
  await ensureSidebarOpen(page)
  rec(
    g,
    '★ 画布页可从侧栏底部「全局设置」进设置（浮层形态）',
    (await page.locator('[data-sidebar-settings]').count()) === 1,
  )
  // 点了确实开出设置面板（浮层），才算「入口真的通」
  await page.locator('[data-sidebar-settings]').click()
  await sleep(500)
  rec(
    g,
    '★ 点它确实开出设置（浮层，落在渠道配置）',
    (await page.locator('[data-global-settings-panel] [data-settings-card]').count()) >= 1,
  )
  await page.keyboard.press('Escape')
  await sleep(300)
  rec(
    g,
    '画布页不再有旧的顶部悬浮栏（§6.2）',
    (await page.locator('[data-topbar]').count()) === 0,
  )

  /**
   * ★ E2E-18（产品文档 §14.1）：**画布项目已打开 → 点侧栏「最近项目」里的另一项 → 直接切到那个 `/canvas/:id`**。
   *
   * 判据读的是 **URL 里那个 projectId**，不是"页面变了" —— 两个空白项目长得一模一样，
   * 只有 id 能证明真的切过去了（而且它同时验了"壳常驻、不用先回项目页"这件事）。
   */
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)
  const currentId = new URL(page.url()).pathname.split('/').pop()
  await ensureSidebarOpen(page)
  const otherRecent = page
    .locator(`[data-sidebar-recent-item]:not([data-sidebar-recent-item="${currentId}"])`)
    .first()
  const targetId = await otherRecent.getAttribute('data-sidebar-recent-item').catch(() => null)
  if (!targetId) {
    rec(g, '★ 画布页点「最近项目」里的另一项 → 切到它的 /canvas/:id（E2E-18）', false, '侧栏里没有别的项目')
  } else {
    await otherRecent.click()
    await page.waitForURL(new RegExp(`/canvas/${targetId}$`), { timeout: 8000 }).catch(() => {})
    rec(
      g,
      '★ 画布页点「最近项目」里的另一项 → 切到它的 /canvas/:id（E2E-18）',
      page.url().endsWith(`/canvas/${targetId}`),
      `${currentId} → ${targetId}｜URL=${page.url()}`,
    )
  }

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors[0] ?? '')

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G51 模板库对齐（§5.4）+ 对比节点吃「跑 4 张」的结果组
// ────────────────────────────────────────────────────────────
async function g51(browser) {
  const g = 'G51 模板库对齐'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)

  const hint = (await page.locator('[data-template="batch-style"]').innerText().catch(() => '')).trim()
  rec(g, '模板卡副标题不含「待 M3」这类过期承诺', hint.length > 0 && !/M\d/.test(hint), `hint="${hint}"`)

  // ── 批量出图：提示词 → 图片生成 ×4 → 对比 ──
  await page.locator('[data-template="batch-img"]').click()
  await page.waitForURL(/\/canvas\//)
  /**
   * 等模板的三个节点真的落下来再读（2026-10-10 实测：本机 **476–695ms**，正好压在
   * 原来那个固定 `sleep(700)` 的边界上 —— 全量跑叠加负载时就会误红，而单跑是绿的）。
   * 等待只是把「还没到」与「没有」分开；下面两条判据（节点类型顺序 / 正好两条连线）一个字没改。
   */
  await page
    .locator('[data-node-type]')
    .nth(2)
    .waitFor({ state: 'attached', timeout: 8000 })
    .catch(() => {})
  /** 连线与节点同刻出现（探针三跑实测毫秒数相同），但再等一拍以免两个 DOM 批次错开 */
  await page
    .waitForFunction(() => document.querySelectorAll('[data-edge]').length >= 2, null, { timeout: 4000 })
    .catch(() => {})

  const types = await page
    .locator('[data-node-type]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-type')))
  rec(
    g,
    '批量出图模板预置 提示词 → 生成 → 对比 三节点（§5.4）',
    JSON.stringify(types) === JSON.stringify(['prompt', 'generation', 'compare']),
    types.join('→'),
  )
  const edges = await page.locator('[data-edge]').count()
  rec(g, '两段连线都真的建起来了（不只是把节点摆出来）', edges === 2, `edges=${edges}`)

  const cmp = page.locator('[data-node-type="compare"]').first()
  rec(g, '对比节点初始为空态（还没跑）', (await cmp.locator('img').count()) === 0)

  // ── 跑一次：验证末端对比节点真能吃到结果组里的图 ──
  const gen = page.locator('[data-node-type="generation"]').first()
  const panel = await genPanel(page, gen)
  await configureGenPanel(page, panel, '一只猫')
  /**
   * 张数已改成 chip（2026-09-19），读 **chip 文案**即可知道当前档。
   * 旧写法读「整组按钮里 data-active 的那个」，现在没有那排按钮了。
   */
  const countText = await paramLabel(panel, 'count')
  rec(
    g,
    '模板预置的「4 张」带进了创作面板且为选中态',
    countText.includes('4 张'),
    `selected="${countText}"`,
  )

  const before51 = await page.locator('[data-node-type="generation"]').count()
  await page.locator('[data-creation-panel] button[aria-label="生成当前节点"]').click()
  // N=4 → 铺 4 个并列承载节点，不建结果组（用户 2026-09-17）
  let added51 = 0
  for (let i = 0; i < 60; i++) {
    added51 = (await page.locator('[data-node-type="generation"]').count()) - before51
    if (added51 >= 4) break
    await sleep(250)
  }
  rec(g, '批量出图跑出 4 个承载节点（N≥2 不建结果组）', added51 === 4, `新增=${added51}`)
  let imgs = 0
  for (let i = 0; i < 40; i++) {
    imgs = await page.locator('[data-node-asset][src^="blob:"]').count()
    if (imgs >= 4) break
    await sleep(250)
  }
  rec(g, '批量出图 4 张都渲染出缩略图', imgs >= 4, `img=${imgs}`)

  /**
   * 本组的关键断言。
   *
   * 注意前提变了：N≥2 的产物现在铺成**并列承载节点**、挂在源节点**下游**，
   * 而对比节点挂在源节点的另一侧 ⇒ 它**收不到**这 4 个新节点（用户 2026-09-17
   * 拍板：对比节点的上游由用户手动连）。所以这里改验**对比节点本身这条链路通不通**：
   * 先跑 N=1（产物回填生成节点本体）⇒ 上游有图 ⇒ 对比节点必须取到它。
   * 「收集上游图片」若坏了，这里必然是 0 —— 那才是最危险的假链路：
   * 节点在、连线在、看起来通了，挑图却永远只有 A 没有 B。
   */
  const genId51 = await gen.getAttribute('data-node-id')
  // 重新选中（拿回创作面板），切成 1 张再跑一次：产物回填本体 ⇒ 上游有图
  await genPanel(page, page.locator(`[data-node-id="${genId51}"]`))
  await setCount(page.locator('[data-creation-panel]'), '1 张')
  await page.locator('[data-creation-panel] button[aria-label="生成当前节点"]').click()
  await sleep(2500)
  let cmpImgs = 0
  for (let i = 0; i < 40; i++) {
    cmpImgs = await cmp.locator('img').count()
    if (cmpImgs >= 1) break
    await sleep(250)
  }
  rec(g, '对比节点取到上游生成节点的图（收集上游图片这条链路通）', cmpImgs >= 1, `img=${cmpImgs}`)
  await page.screenshot({ path: `${OUT}/64-g51-batch-img-compare.png` })

  // ── 批量套图：批量容器 → 生成节点 ──
  await gotoProjects(page)
  await sleep(500)
  await page.locator('[data-template="batch-style"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)

  /**
   * 等模板把节点建出来再比（模板是异步落库的）：直接读一次会撞上"还没渲染"，
   * 报出来的是"类型列表空"，看着像模板坏了 —— 而紧随其后的边数断言又是对的（实测踩过）。
   */
  let types2 = []
  for (let i = 0; i < 24; i += 1) {
    types2 = await page
      .locator('[data-node-type]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-type')))
    if (types2.length >= 2) break
    await sleep(250)
  }
  rec(
    g,
    '批量套图模板预置 批量容器 → 生成 两节点（§5.4）',
    JSON.stringify(types2) === JSON.stringify(['batch', 'generation']),
    types2.join('→'),
  )
  const edges2 = await page.locator('[data-edge]').count()
  rec(g, '批量容器 → 生成 已连线（集合逐项展开的前提）', edges2 === 1, `edges=${edges2}`)
  await page.screenshot({ path: `${OUT}/65-g51-batch-style.png` })

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors[0] ?? '')
  await ctx.close()
}

export {
  g1,
  g2,
  g3,
  g4,
  g5,
  g6,
  g7,
  g9,
  g10,
  g11,
  g23,
  g24,
  g37,
  g42,
  g51,
  g22,
}
