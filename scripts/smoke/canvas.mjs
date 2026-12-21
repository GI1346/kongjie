import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import { BASE, STORE_BASE, OUT, rec, sleep, solidPngBuffer, readViewport, addNodeViaToolbar, resetView, sharedRows, sharedRow, sharedPut, sharedBulkPut, gotoProjects, moveNode, dragNode, createProject, configureMockChannel, newCtx, newDarkCtx, countEdgeInk, edgeClip, EDGE_INK_MIN, countMinimapInk, blankPoint, clickBlankCanvas } from './support.mjs'

// ────────────────────────────────────────────────────────────
// G12 连线交互（§6.14）：单击选中变色 / 节点选中时上下游高亮+删除按钮 / 删除按钮删除 / 双击删除
// ────────────────────────────────────────────────────────────
async function g12(browser) {
  const g = 'G12 连线'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  // 文生图模板：提示词 → 图片生成，预置 1 条连线
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  /**
   * 等模板那条连线真的画出来再数（2026-10-10 全量第九轮实测 `连线=0`；同组单跑是绿的）。
   * 本机模板节点与连线在 **476–695ms** 出现，正好压住原来那个固定 `sleep(700)`；
   * 下面的判据一个字没改（`=== 1`）—— 等待只把「还没画出来」与「没有」分开。
   */
  await page
    .waitForFunction(() => document.querySelectorAll('[data-edge]').length >= 1, null, { timeout: 8000 })
    .catch(() => {})

  const edgeCount = () => page.locator('[data-edge]').count()
  rec(g, '模板预置 1 条连线', (await edgeCount()) === 1, `连线=${await edgeCount()}`)

  // 0) 像素级可见性：DOM 有 ≠ 画面有（0×0 的 <svg> 根会被 Chrome 整块跳过绘制，
  //    此时连线相关的 DOM 断言全绿、屏幕上却没有线）
  const box0 = await page.locator('[data-edge]').first().boundingBox()
  const clip0 = await edgeClip(page)
  const ink0 = clip0 ? await countEdgeInk(page, clip0) : 0
  rec(g, '连线在画面上真的被绘制（像素采样）', ink0 >= EDGE_INK_MIN, `墨迹像素=${ink0}`)

  // 平移：世界变换挂在内层 <g> 上，连线应随视口一起移动并照常绘制
  // 起终点都走 blankPoint：小地图占着左下角，写死坐标可能把「平移」变成「跳转视口」
  const panFrom = await blankPoint(page, { dx: -100, dy: -50 })
  await page.mouse.move(panFrom.x, panFrom.y)
  await page.mouse.down()
  await page.mouse.move(panFrom.x - 100, panFrom.y - 50, { steps: 8 })
  await page.mouse.up()
  await sleep(300)
  const clip1 = await edgeClip(page)
  const ink1 = clip1 ? await countEdgeInk(page, clip1) : 0
  rec(g, '平移后连线仍随视口位移且照常绘制', ink1 >= EDGE_INK_MIN, `墨迹像素=${ink1}`)

  // 单独 Z = 复位视图（§6.20）→ 连线回到原位
  await page.keyboard.press('z')
  await sleep(300)
  const box2 = await page.locator('[data-edge]').first().boundingBox()
  const clip2 = await edgeClip(page)
  const ink2 = clip2 ? await countEdgeInk(page, clip2) : 0
  rec(
    g,
    '视图复位后连线回原位且仍绘制',
    ink2 >= EDGE_INK_MIN && !!box0 && !!box2 && Math.abs(box2.x - box0.x) <= 2 && Math.abs(box2.y - box0.y) <= 2,
    `墨迹像素=${ink2} x:${box0 ? box0.x.toFixed(0) : '?'}→${box2 ? box2.x.toFixed(0) : '?'}`,
  )

  // 1) 单击连线 → 进入选中态（出现删除按钮）
  await page.locator('[data-edge-hit]').first().click()
  await sleep(250)
  const delBtnAfterClick = await page.locator('[data-edge-delete]').count()
  rec(g, '单击连线出现删除按钮（进入可删除态）', delBtnAfterClick >= 1, `btn=${delBtnAfterClick}`)
  await page.screenshot({ path: `${OUT}/19-g12-edge-selected.png` })

  // 2) 单击节点 → 其上下游连线高亮并出现删除按钮
  await page.locator('[data-node-type="prompt"]').first().click()
  await sleep(300)
  const delBtnAfterNodeSelect = await page.locator('[data-edge-delete]').count()
  rec(g, '节点选中时相关连线出现删除按钮', delBtnAfterNodeSelect >= 1, `btn=${delBtnAfterNodeSelect}`)

  // 3) 删除按钮点击 → 连线消失
  await page.locator('[data-edge-delete]').first().click()
  await sleep(300)
  rec(g, '点击删除按钮删除连线', (await edgeCount()) === 0, `连线=${await edgeCount()}`)
  await page.screenshot({ path: `${OUT}/20-g12-edge-deleted.png` })

  // 4) 撤销恢复连线，双击连线直接删除
  await page.getByRole('button', { name: '撤销' }).click()
  await sleep(300)
  rec(g, '撤销恢复连线', (await edgeCount()) === 1, `连线=${await edgeCount()}`)
  // 先取消选择（空白单击），使删除按钮不遮挡连线中点，再双击
  await page.locator('[data-canvas-surface]').click({ position: { x: 900, y: 500 } })
  await sleep(250)
  await page.locator('[data-edge-hit]').first().dispatchEvent('dblclick')
  await sleep(300)
  rec(g, '双击连线直接删除', (await edgeCount()) === 0, `连线=${await edgeCount()}`)

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G13 拖线建连（§6.14）：端点拖出贝塞尔 / 落点建边 / 非法目标拒绝 / 反向拖入
// ────────────────────────────────────────────────────────────
async function g13(browser) {
  const g = 'G13 拖线'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  await gotoProjects(page)
  await sleep(400)
  await createProject(page)
  await sleep(500)
  // 文生图模板给出「提示词 → 生成」一对合法连线起点，并自带 1 条边
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  /*
   * 同 G2 / G37：**等模板灌进去**（节点 + 那条自带边），不要死等 700ms ——
   * 路由级 lazy chunk + hydrate 之后才 seedTemplate，机器一忙就两步都没跑完，
   * 于是"连线=0"这条本来是**模板对不对**的断言，变成了"这 700ms 够不够"。
   */
  await page
    .locator('[data-edge]')
    .first()
    .waitFor({ state: 'attached', timeout: 10000 })
    .catch(() => {})
  await sleep(700)
  rec(g, '模板已带 1 条连线', (await page.locator('[data-edge]').count()) === 1, `连线=${await page.locator('[data-edge]').count()}`)

  // 加一个对比节点（生成 → 对比 是合法连接）
  await addNodeViaToolbar(page, 'compare')
  await sleep(400)
  const cmpNode = page.locator('[data-node-type="compare"]').first()
  const cmpId = await cmpNode.getAttribute('data-node-id')

  // 错开对比节点，避免与生成节点重叠
  const cmp0 = await cmpNode.boundingBox()
  await page.mouse.move(cmp0.x + cmp0.width / 2, cmp0.y + 10)
  await page.mouse.down()
  await page.mouse.move(cmp0.x + cmp0.width / 2 + 380, cmp0.y + 150, { steps: 10 })
  await page.mouse.up()
  await sleep(350)

  const gen = page.locator('[data-node-type="generation"]').first()
  const genId = await gen.getAttribute('data-node-id')
  const genNode = page.locator(`[data-node-id="${genId}"]`)
  await genNode.hover()
  await sleep(250)
  const outPort = genNode.locator('[data-port="output"]')
  const outBox = await outPort.boundingBox()
  const cmpBox = await cmpNode.boundingBox()

  // 拖线：生成 → 对比 → 建边（此时共 2 条）
  await page.mouse.move(outBox.x + outBox.width / 2, outBox.y + outBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(outBox.x + 60, outBox.y + 10, { steps: 6 })
  rec(g, '拖线中出现草稿曲线', (await page.locator('[data-edge-draft]').count()) === 1)
  await page.screenshot({ path: `${OUT}/21-g13-draft.png` })
  await page.mouse.move(cmpBox.x + cmpBox.width / 2, cmpBox.y + cmpBox.height / 2, { steps: 8 })
  await page.mouse.up()
  await sleep(400)
  rec(g, '落点在目标节点范围内即建边', (await page.locator('[data-edge]').count()) === 2, `连线=${await page.locator('[data-edge]').count()}`)
  rec(g, '草稿曲线在松手后消失', (await page.locator('[data-edge-draft]').count()) === 0)
  await page.screenshot({ path: `${OUT}/22-g13-connected.png` })

  // 重复连线（同向）被拒绝
  await genNode.hover()
  await sleep(250)
  const outBox2 = await outPort.boundingBox()
  await page.mouse.move(outBox2.x + outBox2.width / 2, outBox2.y + outBox2.height / 2)
  await page.mouse.down()
  await page.mouse.move(cmpBox.x + cmpBox.width / 2, cmpBox.y + cmpBox.height / 2, { steps: 8 })
  await page.mouse.up()
  await sleep(350)
  rec(g, '重复连线不产生第二条边', (await page.locator('[data-edge]').count()) === 2, `连线=${await page.locator('[data-edge]').count()}`)

  // 类型不匹配被拒绝：提示词 → 对比（compare 只接受 generation/compare）
  const promptNode = page.locator('[data-node-type="prompt"]').first()
  await promptNode.hover()
  await sleep(250)
  const pId = await promptNode.getAttribute('data-node-id')
  const pOut = page.locator(`[data-node-id="${pId}"] [data-port="output"]`)
  const pOutBox = await pOut.boundingBox()
  const cmpBox2 = await page.locator(`[data-node-id="${cmpId}"]`).boundingBox()
  await page.mouse.move(pOutBox.x + pOutBox.width / 2, pOutBox.y + pOutBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(cmpBox2.x + cmpBox2.width / 2, cmpBox2.y + cmpBox2.height / 2, { steps: 8 })
  await page.mouse.up()
  await sleep(350)
  rec(g, '类型不匹配连线被拒绝（§11.3）', (await page.locator('[data-edge]').count()) === 2, `连线=${await page.locator('[data-edge]').count()}`)

  // 空白松手 → 不建边，但**要在指针处弹出可连接菜单**（§6.14「空白松手菜单」）。
  // 这里曾经是 `if (!hovered) return`：拖了半天线松在空白上就什么也不发生，
  // 文档从一开始就写了这个菜单，代码里却一直没有消费者。
  await genNode.hover()
  await sleep(250)
  const outBox3 = await outPort.boundingBox()
  await page.mouse.move(outBox3.x + outBox3.width / 2, outBox3.y + outBox3.height / 2)
  await page.mouse.down()
  const blankDrop = await blankPoint(page)
  await page.mouse.move(blankDrop.x, blankDrop.y, { steps: 8 })
  await page.mouse.up()
  await sleep(350)
  rec(g, '空白处松手不建边', (await page.locator('[data-edge]').count()) === 2, `连线=${await page.locator('[data-edge]').count()}`)

  const linkMenu = page.locator('[data-link-menu]')
  rec(g, '空白处松手弹出可连接菜单（不是无声取消）', (await linkMenu.count()) === 1, `菜单=${await linkMenu.count()}`)
  if ((await linkMenu.count()) === 1) {
    rec(g, '菜单方向 = 被拖的那一端（output）', (await linkMenu.getAttribute('data-link-menu-side')) === 'output')
    const mb = await linkMenu.boundingBox()
    // 锚点是「指针右侧 12px」，不是指针本身（右键菜单才是 +4/+4）
    rec(g, '菜单锚在指针右侧 12px', Math.abs(mb.x - blankDrop.x - 12) < 2, `Δx=${(mb.x - blankDrop.x).toFixed(1)}`)
    rec(g, '菜单含「新建并连接」分区', (await page.locator('[data-link-menu-section="create"]').count()) === 1)
    rec(
      g,
      '端点菜单不再提供“连接已有节点”',
      (await page.locator('[data-link-menu-section="connect"]').count()) === 0 &&
        (await page.locator('[data-link-menu-item^="connect:"]').count()) === 0,
    )
    /**
     * 菜单项图标（用户 2026-09-19 第 5 条：拉线后的这个菜单也要有图标）。
     *
     * 断言「每一项都画出了 SVG」且**不是零尺寸**——只数元素个数会被空壳骗过
     * （老教训：连线 DOM 存在但屏幕上没有）。故连盒模型一起量。
     */
    const menuIconStats = await page.locator('[data-link-menu-item]').evaluateAll((items) =>
      items.map((it) => {
        const svg = it.querySelector('svg')
        const r = svg?.getBoundingClientRect()
        return { id: it.getAttribute('data-link-menu-item'), has: !!svg, w: r ? Math.round(r.width) : 0, h: r ? Math.round(r.height) : 0 }
      }),
    )
    rec(
      g,
      '★ 菜单项都带线性图标（与工具栏同一套，非零尺寸 SVG）',
      menuIconStats.length > 0 && menuIconStats.every((s) => s.has && s.w >= 12 && s.h >= 12),
      menuIconStats.map((s) => `${s.id}:${s.w}×${s.h}`).join(' '),
    )
    await page.screenshot({ path: `${OUT}/22b-g13-link-menu.png` })
    // Esc 关闭，且关闭本身不动已有连线（§6.14「菜单关闭不改变已有节点和连线」）
    await page.keyboard.press('Escape')
    await sleep(250)
    rec(g, 'Esc 关闭菜单', (await page.locator('[data-link-menu]').count()) === 0)
    rec(g, '开关菜单不产生连线', (await page.locator('[data-edge]').count()) === 2, `连线=${await page.locator('[data-edge]').count()}`)
  }

  // 自连被拒绝
  await genNode.hover()
  await sleep(250)
  const outBox4 = await outPort.boundingBox()
  const gBox = await genNode.boundingBox()
  await page.mouse.move(outBox4.x + outBox4.width / 2, outBox4.y + outBox4.height / 2)
  await page.mouse.down()
  await page.mouse.move(gBox.x + gBox.width / 2, gBox.y + gBox.height / 2, { steps: 8 })
  await page.mouse.up()
  await sleep(350)
  rec(g, '自连被拒绝', (await page.locator('[data-edge]').count()) === 2, `连线=${await page.locator('[data-edge]').count()}`)

  // 「新建并连接」：建节点 + 建连线合成**一步撤销**（§6.3）。
  // 一律用**物理鼠标点击**，不用 btn.click()：菜单渲染在 surface 内部，pointerdown 会
  // 冒泡到 surface，若它一见菜单开着就关菜单，菜单会在 click 到达前被卸载——表现为
  // 「点了只关菜单、什么都不建」，而程序化 click 不产生 pointerdown，恰好把这类 bug 测漏。
  await promptNode.hover()
  await sleep(250)
  const pOutBox2 = await pOut.boundingBox()
  await page.mouse.move(pOutBox2.x + pOutBox2.width / 2, pOutBox2.y + pOutBox2.height / 2)
  await page.mouse.down()
  const blankDrop2 = await blankPoint(page)
  await page.mouse.move(blankDrop2.x, blankDrop2.y, { steps: 8 })
  await page.mouse.up()
  await sleep(350)
  const createItem = page.locator('[data-link-menu-item^="create:"]').first()
  rec(g, '菜单含可新建且连得上的类型', (await createItem.count()) >= 1)
  if ((await createItem.count()) >= 1) {
    const n0 = await page.locator('[data-node-id]').count()
    const e0 = await page.locator('[data-edge]').count()
    await createItem.click()
    await sleep(450)
    const n1 = await page.locator('[data-node-id]').count()
    const e1 = await page.locator('[data-edge]').count()
    rec(g, '「新建并连接」建出新节点', n1 === n0 + 1, `节点 ${n0} → ${n1}`)
    rec(g, '「新建并连接」同时建出连线', e1 === e0 + 1, `连线 ${e0} → ${e1}`)
    await page.keyboard.press('Control+z')
    await sleep(450)
    const n2 = await page.locator('[data-node-id]').count()
    const e2 = await page.locator('[data-edge]').count()
    rec(g, '新建并连接 = 一步撤销（不留孤立节点）', n2 === n0 && e2 === e0, `节点 ${n2}(期望 ${n0}) 连线 ${e2}(期望 ${e0})`)
  }
  await page.screenshot({ path: `${OUT}/22c-g13-create-link.png` })

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G14 对比节点（§6.10）：上游 2 张图 → A/B 叠放 + 可拖动分割线 + 比例持久化
// ────────────────────────────────────────────────────────────
async function g14(browser) {
  const g = 'G14 对比'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  // 配 mock 渠道并启用（生成两张图作为对比素材）
  await configureMockChannel(page)

  // 到画布：新建项目 → 工具栏「＋ 提示词」→「＋ 对比」，验证空态与类型拒绝
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await sleep(400)
  await createProject(page)
  await sleep(500)

  await addNodeViaToolbar(page, 'prompt')
  await sleep(300)
  const promptId = await page.locator('[data-node-type="prompt"]').first().getAttribute('data-node-id')
  await addNodeViaToolbar(page, 'compare')
  await sleep(400)
  const compareCount = await page.locator('[data-node-type="compare"]').count()
  rec(g, '工具栏「＋ 对比」创建对比节点', compareCount === 1, `对比节点=${compareCount}`)

  if (compareCount === 1) {
    const cmp = page.locator('[data-node-type="compare"]').first()
    const cmpId = await cmp.getAttribute('data-node-id')

    // 错开对比节点，避免与提示词节点重叠导致拖线取不到端点
    const cmp0 = await cmp.boundingBox()
    await page.mouse.move(cmp0.x + cmp0.width / 2, cmp0.y + 10)
    await page.mouse.down()
    await page.mouse.move(cmp0.x + cmp0.width / 2 + 360, cmp0.y + 180, { steps: 10 })
    await page.mouse.up()
    await sleep(400)

    rec(g, '对比节点空态占位（上游不足 2 张）', (await cmp.locator('img').count()) === 0)
    rec(g, '空态不出现分割线手柄', (await cmp.locator('[data-compare-handle]').count()) === 0)
    const compareEmptyText = await cmp.locator('[data-compare-empty]').innerText()
    rec(
      g,
      '对比空态包含功能说明，与批量空态同一信息层级',
      compareEmptyText.includes('拖入两张图片素材') &&
        compareEmptyText.includes('拖动分割线查看细节'),
      compareEmptyText.replace(/\s+/g, ' | '),
    )
    await page.screenshot({ path: `${OUT}/23-g14-compare-empty.png` })

    // 拖线：提示词 → 对比（compare 只接受 generation/compare）→ 应被拒绝
    const promptNode = page.locator(`[data-node-id="${promptId}"]`)
    await promptNode.hover()
    await sleep(250)
    const outBox = await page.locator(`[data-node-id="${promptId}"] [data-port="output"]`).boundingBox()
    const cmpBox = await page.locator(`[data-node-id="${cmpId}"]`).boundingBox()
    await page.mouse.move(outBox.x + outBox.width / 2, outBox.y + outBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(cmpBox.x + cmpBox.width / 2, cmpBox.y + cmpBox.height / 2, { steps: 8 })
    await page.mouse.up()
    await sleep(350)
    rec(
      g,
      '提示词 → 对比 类型不匹配被拒绝（§11.3）',
      (await page.locator('[data-edge]').count()) === 0,
      `连线=${await page.locator('[data-edge]').count()}`,
    )
  }

  // 空态下不出现分割线手柄
  rec(g, '空态不出现分割线手柄', (await page.locator('[data-compare-handle]').count()) === 0)

  /**
   * ★★ **两个上游 → 对比节点出 A/B → 双击进灯箱「对比」档**（用户 2026-10-16）。
   *
   * 为什么必须真机跑：这条链路经过**四层** —— 节点视图 `onDoubleClick` → `emit` →
   * `useCanvasPageEvents` → store → 灯箱那条「换素材就复位成结果档」的效果。
   * 任何一层断了，用户看到的都只有「双击没反应」一个表象；而下面陈列室那条路
   * `emit` 是**空实现**，根本覆盖不到它（这就是它能反复溜过去的原因）。
   *
   * 素材不跑渠道：直接往画布丢两张 PNG，它们就是两个**有图**的生成节点。
   *
   * ⚠️ **这一段的夹具原先有两处错，把「功能是好的」误记成了「只连得上一张」**（对账 #537）：
   * ① 取新节点用 `.last()` —— DOM 里节点的先后**不等于**创建先后（实测新节点排在前面），
   *    于是丢两次拿到的是**同一个节点**，第二根线成了「同一个上游连两次」被去重规则正当地拒掉；
   * ② 两张图用的是**同一份字节** —— 素材内容寻址，同字节 = 同 hash，而
   *    `upstreamImagesOf` 会**按 hash 去重**，所以就算节点取对了，A/B 也只剩一张。
   * 现在两处都改成「按内容取」：新节点用**集合差**认，两张图用**不同颜色**现造。
   */
  {
    const surface = page.locator('[data-canvas-surface]')
    /** 丢一张**指定颜色**的图，返回这次**新增**的那个生成节点（按集合差认，不看 DOM 先后） */
    const dropPng = async (dx, dy, color) => {
      const before = await page
        .locator('[data-node-type="generation"]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
      const dt = await page.evaluateHandle(
        ({ b64 }) => {
          const d = new DataTransfer()
          const bin = atob(b64)
          const bytes = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          d.items.add(new File([bytes], 'src.png', { type: 'image/png' }))
          return d
        },
        { b64: solidPngBuffer(320, 240, color).toString('base64') },
      )
      const sbox = await surface.boundingBox()
      await surface.dispatchEvent('dragover', { dataTransfer: dt })
      await surface.dispatchEvent('drop', { dataTransfer: dt, clientX: sbox.x + dx, clientY: sbox.y + dy })
      await sleep(1600)
      const after = await page
        .locator('[data-node-type="generation"]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
      const fresh = after.filter((id) => !before.includes(id))
      return page.locator(`[data-node-id="${fresh[fresh.length - 1]}"]`)
    }

    const srcA = await dropPng(180, 160, [220, 70, 70])
    const srcB = await dropPng(520, 200, [70, 90, 220])
    /* 先把两个素材排到左侧上下、互不重叠，再放对比节点 —— 否则拖线时端口被别的节点压住，
       第二张图根本连不上（实测：只连上一张，双击就成了「单图灯箱」） */
    await moveNode(page, await srcA.getAttribute('data-node-id'), 110, 110)
    await moveNode(page, await srcB.getAttribute('data-node-id'), 110, 430)
    await addNodeViaToolbar(page, 'compare')
    const lbCmp = page.locator('[data-node-type="compare"]').last()
    const lbCmpId = await lbCmp.getAttribute('data-node-id')
    await moveNode(page, lbCmpId, 520, 220)

    for (const srcNode of [srcA, srcB]) {
      await srcNode.hover()
      await sleep(250)
      const outPort = await srcNode.locator('[data-port="output"]').boundingBox()
      await lbCmp.hover()
      await sleep(250)
      /**
       * 落点取**目标节点的输入端点**而不是节点中心：中心在连上第一张图之后会被
       * 那张图覆盖（`.base img` 虽然 `pointer-events: none`，但外层还有别的层），
       * 实测第二根线会静默连不上（`连线=1`）。
       */
      const inPort =
        (await lbCmp.locator('[data-port="input"]').boundingBox()) ?? (await lbCmp.boundingBox())
      const target = await lbCmp.boundingBox()
      if (!outPort || !target || !inPort) continue
      await page.mouse.move(outPort.x + outPort.width / 2, outPort.y + outPort.height / 2)
      await page.mouse.down()
      await page.mouse.move(inPort.x + inPort.width / 2, inPort.y + inPort.height / 2, { steps: 10 })
      await page.mouse.up()
      await sleep(500)
    }

    let lbImgs = 0
    for (let i = 0; i < 20; i += 1) {
      lbImgs = await lbCmp.locator('img').count()
      if (lbImgs >= 2) break
      await sleep(250)
    }
    const edgeCount = await page.locator('[data-edge]').count()
    rec(g, '★★ 两个上游**都**连上了对比节点', edgeCount === 2, `连线=${edgeCount}`)
    rec(g, '★★ A/B 两张都在（两个上游各一张）', lbImgs === 2, `对比 img=${lbImgs}`)

    const compareLeftLabel = (
      (await lbCmp.locator('[data-compare-label="left"]').innerText().catch(() => '')) ?? ''
    ).trim()
    const compareRightLabel = (
      (await lbCmp.locator('[data-compare-label="right"]').innerText().catch(() => '')) ?? ''
    ).trim()
    rec(
      g,
      '★★ 对比节点写清左右来源：A=先连接，B=后连接',
      compareLeftLabel.includes('先连接') && compareRightLabel.includes('后连接'),
      `left=${compareLeftLabel} right=${compareRightLabel}`,
    )
    await lbCmp.locator('[data-compare-ratio]').dblclick()
    await sleep(900)
    const lbStage = page.locator('[data-lightbox-stage]')
    rec(g, '★★ 双击对比节点打开灯箱', (await lbStage.count()) === 1)
    /**
     * ★★★ **双击直接进「对比」档**（用户 2026-10-16：「双击能灯箱进行对比」）。
     *
     * ⚠️ 判据读**根节点上那个属性**（`[data-lightbox][data-lightbox-compare="split"]`），
     * **不要**写成 `[data-lightbox-compare="split"]` —— 那个选择器同时命中**根**与**三档里的按钮**
     *（同一套 `data-lightbox-compare` 既表达"当前是哪一档"、又是每颗按钮的 id），
     * strict mode 下会在两个元素上抛错，`catch` 一吞就变成"没进对比档"的**假红**（#537 实测）。
     */
    const inSplit = await page.locator('[data-lightbox][data-lightbox-compare="split"]').count()
    const compareGroup = await page.locator('[data-lightbox-compare-group]').count()
    const pairKind = await page.locator('[data-lightbox]').getAttribute('data-lightbox-compare-kind')
    const pairAssetHash = await page.locator('[data-lightbox]').getAttribute('data-lightbox-hash')
    const pairLeftHash = await page
      .locator('[data-lightbox]')
      .getAttribute('data-lightbox-compare-left-hash')
    const pairRightHash = await page
      .locator('[data-lightbox]')
      .getAttribute('data-lightbox-compare-right-hash')
    const pairTabs = await page
      .locator('[data-lightbox-compare-group] [data-lightbox-compare]')
      .evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()))
    const pairTags = await page
      .locator('[data-lightbox-compare-tags] [data-lightbox-compare-tag]')
      .evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()))
    rec(
      g,
      '★★ 对比节点灯箱使用 A/B 语义，不再写“原图/结果”',
      pairKind === 'pair' &&
        pairTabs.join(',') === 'A · 左,对比,B · 右' &&
        pairTags.join(',') === 'A · 左,B · 右' &&
        !pairTabs.some((x) => x.includes('原图') || x.includes('结果')),
      `kind=${pairKind} tabs=${pairTabs.join(',')} tags=${pairTags.join(',')}`,
    )
    rec(
      g,
      '★★ 对比节点左画面对应 A（第一条连线），右画面对应 B（第二条连线）',
      !!pairAssetHash &&
        pairLeftHash === pairAssetHash &&
        !!pairRightHash &&
        pairRightHash !== pairLeftHash,
      `asset=${pairAssetHash} left=${pairLeftHash} right=${pairRightHash}`,
    )
    await page.locator('[data-lightbox-compare="first"]').click()
    await sleep(250)
    const firstShown = await page.locator('[data-lightbox]').getAttribute('data-lightbox-shown-hash')
    await page.locator('[data-lightbox-compare="second"]').click()
    await sleep(250)
    const secondShown = await page.locator('[data-lightbox]').getAttribute('data-lightbox-shown-hash')
    await page.locator('[data-lightbox-compare="split"]').click()
    await sleep(250)
    rec(
      g,
      '★★ 切换到 A / B 单图时显示的也是对应那一边',
      firstShown === pairLeftHash && secondShown === pairRightHash,
      `A=${firstShown} B=${secondShown}`,
    )
    rec(
      g,
      '★★★ 双击进来**直接**是「对比」档（不用再手点一下）',
      inSplit === 1 && compareGroup === 1,
      `根上 split=${inSplit} 对比组=${compareGroup}`,
    )
    rec(
      g,
      '★★ 对比节点的 B 画面真的叠在 A 基图上',
      (await page.locator('[data-lightbox-compare-media]').count()) === 1,
    )
    await page.screenshot({ path: `${OUT}/23b-g14-lightbox-compare.png` })

    /** 拖灯箱里的分割线：比例跟着走，而且**松手那一下不许把灯箱关掉**（用户 2026-10-16 报过） */
    const divider = page.locator('[data-lightbox-compare-divider]')
    const dividerBox = await divider.boundingBox().catch(() => null)
    if (dividerBox) {
      const ratioOf = async () => Number(await divider.getAttribute('data-lightbox-compare-ratio'))
      const ratioBefore = await ratioOf()
      const from = { x: dividerBox.x + dividerBox.width / 2, y: dividerBox.y + dividerBox.height / 2 }
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(from.x - 80, from.y, { steps: 10 })
      await page.mouse.up()
      await sleep(400)
      const ratioAfter = await ratioOf()
      rec(
        g,
        '★★ 拖灯箱里的分割线真的改比例',
        ratioAfter < ratioBefore - 0.05,
        `${ratioBefore} → ${ratioAfter}`,
      )
      rec(
        g,
        '★★ 松手之后灯箱还在（拖对比线不关灯箱）',
        (await page.locator('[data-lightbox]').count()) === 1,
      )
    } else {
      rec(g, '★★ 拖灯箱里的分割线真的改比例', false, '取不到分割线矩形')
    }

    const lbMedia = page.locator('[data-lightbox-media]')
    const mediaBefore = await lbMedia.boundingBox()
    const stageBox = await lbStage.boundingBox()
    if (mediaBefore && stageBox) {
      /**
       * ⚠️ 起手点取**图片本身的正中**（不是舞台留白）—— 这才是用户实际会按的地方，
       * 也正是之前被 `<img onPointerDown={stopPropagation}>` 挡掉的那一处
       * （旧版只有按在图片外的留白上才拖得动，冒烟当时恰好按在留白上，所以「通过了」）。
       */
      const from = { x: mediaBefore.x + mediaBefore.width / 2, y: mediaBefore.y + mediaBefore.height / 2 }
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(from.x - 70, from.y - 50, { steps: 12 })
      await page.mouse.up()
      await sleep(350)
      const mediaAfter = await lbMedia.boundingBox()
      const dx = mediaAfter ? Math.round(mediaAfter.x - mediaBefore.x) : 0
      const dy = mediaAfter ? Math.round(mediaAfter.y - mediaBefore.y) : 0
      rec(g, '★★ 灯箱内按住拖动能平移视图（B 侧也能拖）', Math.abs(dx) > 20 && Math.abs(dy) > 20, `Δx=${dx} Δy=${dy}`)
    } else {
      rec(g, '★★ 灯箱内按住拖动能平移视图（B 侧也能拖）', false, '取不到舞台/图片矩形')
    }
    await page.keyboard.press('Escape')
    await sleep(300)
  }

  // 换成陈列室验证双图叠放 + 拖动分割线（内存 assets 表预置了两张 PNG）
  await page.goto(`${BASE}/_preview`, { waitUntil: 'networkidle' })
  await sleep(1500)
  const cards = page.locator('[data-node-type="compare"]')
  const cardCount = await cards.count()
  rec(g, '陈列室渲染对比节点状态矩阵', cardCount >= 4, `卡片=${cardCount}`)

  if (cardCount >= 4) {
    // 陈列室第 1、2 张是空态，第 3 张起是双图叠放：按「有手柄」挑第一张有素材的卡
    let card = null
    for (let i = 0; i < cardCount; i++) {
      const c = cards.nth(i)
      if ((await c.locator('[data-compare-handle]').count()) > 0) {
        card = c
        break
      }
    }
    rec(g, '存在双图叠放的对比节点卡片', card !== null)

    if (card) {
      let imgs = 0
      for (let i = 0; i < 20; i++) {
        imgs = await card.locator('img').count()
        if (imgs >= 2) break
        await sleep(250)
      }
      rec(g, '双图叠放态渲染 2 张上游素材', imgs >= 2, `img=${imgs}`)
      rec(g, '双图叠放态出现分割线手柄', (await card.locator('[data-compare-handle]').count()) === 1)
      await page.screenshot({ path: `${OUT}/23-g14-compare.png` })

      // 拖动分割线 → data-compare-ratio 改变
      // 陈列室是长页滚动布局，手柄可能在视口下方：先滚到卡片再取坐标，否则鼠标事件不落在元素上
      await card.scrollIntoViewIfNeeded()
      await sleep(400)
      const ratioEl = card.locator('[data-compare-ratio]')
      const ratioBefore = await ratioEl.getAttribute('data-compare-ratio')
      const handle = card.locator('[data-compare-handle]')
      const hBox = await handle.boundingBox()
      const stageBox = await card.locator('[data-compare-ratio] > div').first().boundingBox()
      if (hBox && stageBox) {
        await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2)
        await page.mouse.down()
        await page.mouse.move(stageBox.x + stageBox.width * 0.25, hBox.y + hBox.height / 2, { steps: 10 })
        await page.mouse.up()
        await sleep(300)
        const ratioAfter = await ratioEl.getAttribute('data-compare-ratio')
        rec(g, '拖动分割线改变对比比例', ratioBefore !== ratioAfter, `${ratioBefore} → ${ratioAfter}`)
        await page.screenshot({ path: `${OUT}/24-g14-compare-dragged.png` })
      } else {
        rec(g, '拖动分割线改变对比比例', false, '未取到手柄坐标')
      }
    }
  }

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G15 分组节点（§6.11）：拖入 / 拖出容器、3×3 网格、端点隐藏、清连线
// ────────────────────────────────────────────────────────────
async function g15(browser) {
  const g = 'G15 分组'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  // 建项目 → 分组 + 提示词
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await sleep(400)
  await createProject(page)
  await sleep(500)

  /*
   * 分组**不再能"新建"**（用户 2026-10-06 第 13 批第 5 条）⇒ 唯一入口是"打组"。
   * 这一组因此从"建空组再拖入"改成"选两个 → 打组 → 再拖第三个进/出一个"。
   */
  await page.locator('[data-toolbar-add]').click()
  await sleep(250)
  rec(
    g,
    '★ 新建节点菜单里没有「分组节点」（分组只从「打组」来）',
    (await page.locator('[data-toolbar-menu-item="group"]').count()) === 0,
    `菜单项=${await page.locator('[data-toolbar-menu-item]').count()}`,
  )
  await page.keyboard.press('Escape')
  await sleep(250)

  // 两个提示词，错开摆放（新建的节点都落视口中心，会完全重叠）
  for (let k = 0; k < 2; k += 1) {
    await addNodeViaToolbar(page, 'prompt')
    await sleep(450)
    const list = await page.locator('[data-node-type="prompt"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
    const nb = await page.locator(`[data-node-id="${list[list.length - 1]}"]`).boundingBox()
    await page.mouse.move(nb.x + nb.width / 2, nb.y + 10)
    await page.mouse.down()
    await page.mouse.move(220 + k * 380, 220, { steps: 10 })
    await page.mouse.up()
    await sleep(350)
  }
  await page.keyboard.press('Escape')
  await sleep(250)
  const promptList = page.locator('[data-node-type="prompt"]')
  await promptList.nth(0).click({ position: { x: 20, y: 20 } })
  await sleep(250)
  await page.keyboard.down('Shift')
  await promptList.nth(1).click({ position: { x: 20, y: 20 } })
  await page.keyboard.up('Shift')
  await sleep(350)
  await page.locator('[data-multi-action="group"]').click()
  await sleep(600)

  const groupCount = await page.locator('[data-node-type="group"]').count()
  rec(g, '★★ 打组生成分组节点（新建入口已撤，只剩这一条路）', groupCount === 1, `分组=${groupCount}`)
  if (groupCount !== 1) {
    await ctx.close()
    return
  }

  const group = page.locator('[data-node-type="group"]').first()
  const groupId = await group.getAttribute('data-node-id')
  const groupBody = group.locator('[data-group-body]')
  const childCount = () => groupBody.getAttribute('data-group-child-count')
  rec(g, '打组把两个提示词都收进去了（子节点计数 2）', (await childCount()) === '2', `childCount=${await childCount()}`)
  rec(g, '有内容时不显示空态提示', (await group.locator('[data-group-empty]').count()) === 0)
  /**
   * ★★ 组框**贴着内容**（用户 2026-10-06 第 14 批第 1 条：「打组其实就是一个背景板而已」）。
   *
   * 口径在 #14-1 改过：组内子节点**保持它们在画布上的位置与尺寸**（不排 3×3 网格、
   * 不缩放），所以贴合尺寸只能按**内容包围盒 + 四边 20** 算 —— 不再是"2 个单元 = 456×200"。
   * 这里验的是**不变量**：`data-group-min`（视图按内容算出的贴合尺寸）与组框本身
   * 的世界尺寸一致 ⇒ 框既不裁内容、也不空一圈。
   */
  const minAttr15 = ((await groupBody.getAttribute('data-group-min')) ?? '').split('x').map(Number)
  const groupBox15 = await group.boundingBox()
  const vp15 = await readViewport(page)
  rec(
    g,
    '★★ 组框贴着内容：世界尺寸 = 内容包围盒 + 四边 20（= data-group-min）',
    !!groupBox15 &&
      Number.isFinite(vp15.zoom) &&
      Math.abs(groupBox15.width / vp15.zoom - minAttr15[0]) <= 1.5 &&
      Math.abs(groupBox15.height / vp15.zoom - minAttr15[1]) <= 1.5,
    `min=${minAttr15.join('x')} 框=${groupBox15?.width.toFixed(0)}×${groupBox15?.height.toFixed(0)} zoom=${vp15.zoom}`,
  )
  /*
   * 组的观感（用户 2026-10-06 第 13 批第 5 条：**常显背景 + 标题 + 四角可缩放**）。
   * 三条都在这里钉住 —— 它们全是"看得见但摸不着"的东西，没有断言就只能靠眼睛。
   */
  rec(
    g,
    '★★ 组四角都有缩放手柄（#5「四角可缩放」）',
    (await group.locator('[data-node-resize-corner]').count()) === 4,
    `手柄=${await group.locator('[data-node-resize-corner]').count()}`,
  )
  /**
   * 底色**不在分组节点自己身上**，而在 `FlowGroupBoardLayer` 那一层（画在连线**之下**，
   * 用户第 14 批第 1 条：「显示优先级要低于连线」）⇒ 断言要看背景板元素。
   */
  const board = page.locator(`[data-group-board="${groupId}"]`)
  const groupBg = await board.getAttribute('data-group-bg')
  rec(g, '★★ 组有常显背景板（默认档 slate）', groupBg === 'slate', `档位=${groupBg}`)
  const bgColor = await board.evaluate((el) => getComputedStyle(el).backgroundColor)
  rec(g, '背景真的画出来了（不是 transparent）', !/rgba?\(0, 0, 0, 0\)/.test(bgColor), bgColor)
  const groupTitle = page.locator(`[data-flow-node-header="${groupId}"] [data-node-title]`)
  const titleBox = await groupTitle.boundingBox()
  const frameBox = await group.boundingBox()
  rec(g, '组标题在（§6.6 标题浮在框外左上）', Boolean(titleBox && frameBox && titleBox.y < frameBox.y))
  /**
   * 组框四边到「组内成员包围盒」的留白（世界单位，与 §6.11 的 `CONTAINER_PADDING = 20` 同口径）。
   * 用**几何**判：DOM 的框与子节点都换算回世界坐标再相减，不依赖任何实现细节。
   */
  const groupPaddings = (gid) =>
    page.evaluate((g) => {
      const style = document.querySelector('[data-world]')?.getAttribute('style') ?? ''
      const t = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(style)
      const s = /scale\(([-\d.]+)\)/.exec(style)
      const vp = { x: t ? +t[1] : 0, y: t ? +t[2] : 0, zoom: s ? +s[1] : 1 }
      const surface = document.querySelector('[data-canvas-surface]').getBoundingClientRect()
      const world = (el) => {
        const r = el.getBoundingClientRect()
        return {
          x: (r.left - surface.left) / vp.zoom + vp.x,
          y: (r.top - surface.top) / vp.zoom + vp.y,
          w: r.width / vp.zoom,
          h: r.height / vp.zoom,
        }
      }
      const frame = document.querySelector(`[data-node-id="${g}"]`)
      const kids = [...document.querySelectorAll(`[data-node-id="${g}"] [data-node-id]`)].map(world)
      if (!frame || kids.length === 0) return null
      const f = world(frame)
      return {
        左: Math.round(Math.min(...kids.map((k) => k.x)) - f.x),
        上: Math.round(Math.min(...kids.map((k) => k.y)) - f.y),
        右: Math.round(f.x + f.w - Math.max(...kids.map((k) => k.x + k.w))),
        下: Math.round(f.y + f.h - Math.max(...kids.map((k) => k.y + k.h))),
      }
    }, gid)
  /**
   * ★★ 六档背景**各不相同**（用户：「背景色给六档」）——逐档改写属性、读算出来的颜色，
   * 六个值必须互不相同。这样"档位名 → 令牌"的映射漏一条（两档同色）会被当场逮住。
   */
  const toneColors = await page.evaluate(() => {
    const el = document.querySelector('[data-group-board]')
    const out = {}
    for (const t of ['slate', 'blue', 'green', 'amber', 'rose', 'violet']) {
      el.setAttribute('data-group-bg', t)
      out[t] = getComputedStyle(el).backgroundColor
    }
    el.setAttribute('data-group-bg', 'slate')
    return out
  })
  rec(
    g,
    '★★ 背景色六档互不相同（六档都接上了令牌）',
    new Set(Object.values(toneColors)).size === 6,
    Object.entries(toneColors)
      .map(([k, v]) => `${k}:${v}`)
      .join(' '),
  )

  /*
   * 组的功能栏（用户 2026-10-06 第 13 批第 5 条）：
   * **改背景色（六档）/ 整理节点 / 整组执行 / 解组 / 下载**，且**不做生成**。
   */
  const groupBar = page.locator('[data-group-actions]')
  rec(g, '★★ 组有自己那条功能栏（不是通用那套）', (await groupBar.count()) === 1)
  const barActions = await groupBar.locator('[data-follow-action]').evaluateAll((els) => els.map((e) => e.getAttribute('data-follow-action')))
  rec(
    g,
    '★★ 功能栏 = 背景色 / 整理节点 / 整组执行 / 解组 / 下载',
    ['group-bg', 'group-arrange', 'group-run', 'group-ungroup', 'group-download'].every((a) => barActions.includes(a)),
    barActions.join(','),
  )
  rec(
    g,
    '★★ 组不做生成：栏里没有「生成 / 渠道设置」（用户：就不是把他当成生成节点了）',
    !barActions.includes('run') && !barActions.includes('settings'),
    barActions.join(','),
  )

  // 背景色：六档菜单 + 点一档真的换色（档位进数据、色值走令牌）
  await page.locator('[data-follow-action="group-bg"]').click()
  await sleep(350)
  const toneItems = await page.locator('[data-group-bg-tone]').evaluateAll((els) => els.map((e) => e.getAttribute('data-group-bg-tone')))
  rec(g, '★ 背景色菜单是六档', toneItems.length === 6, toneItems.join(','))
  await page.locator('[data-group-bg-tone="blue"]').click()
  await sleep(400)
  const bgAfter = await page.locator(`[data-group-board="${groupId}"]`).evaluate((el) => ({
    attr: el.getAttribute('data-group-bg'),
    color: getComputedStyle(el).backgroundColor,
  }))
  rec(
    g,
    '★★ 点「蓝」真的换了底色（档位写进节点数据）',
    bgAfter.attr === 'blue' && bgAfter.color !== 'rgb(245, 245, 245)',
    `${bgAfter.attr} ${bgAfter.color}`,
  )

  // 整组执行：组里只有提示词 ⇒ 如实提示（不是点了没反应）
  await page.locator('[data-follow-action="group-run"]').click()
  await sleep(500)
  const runNotice = await page.locator('[data-canvas-notice]').innerText().catch(() => '')
  rec(
    g,
    '★ 组内没有能跑的节点时给提示（不静默）',
    runNotice.includes('没有配好提示词或可用上游'),
    runNotice,
  )

  /**
   * 「排列与整理」（用户 2026-10-06 第 14 批第 1 条：「功能需要有**排列与整理**，
   * 不单单是整理功能」）：
   * ① 菜单里必须是**三档排列 + 一条整理节点**；
   * ② 「整理节点」= 把组框贴回内容（组内不建边 ⇒ 没有依赖可排，见 `arrangeGroupMembers`）。
   *
   * ⚠️ 顺序有讲究：**先**把框拖大（打组给的框本来就贴着内容，不拖大就没有可收的），
   * 拖完跟随栏会按 §6.15 隐藏 ⇒ 要再点一下组把它唤回来，菜单才点得到。
   */
  {
    const hb = await page.locator(`[data-node-id="${groupId}"] [data-node-resize-corner="se"]`).boundingBox()
    if (hb) {
      await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2)
      await page.mouse.down()
      await page.mouse.move(hb.x + 180, hb.y + 130, { steps: 8 })
      await page.mouse.up()
      await sleep(400)
    }
    /** 点组框的**空白处**（右下角那圈留白）把组重新选中 ⇒ 跟随栏回来 */
    const gb0 = await page.locator(`[data-node-id="${groupId}"]`).boundingBox()
    if (gb0) {
      await page.mouse.click(gb0.x + gb0.width - 8, gb0.y + gb0.height / 2)
      await sleep(400)
    }
  }
  await page.locator('[data-follow-action="group-arrange"]').click()
  await sleep(300)
  const arrangeItems = await page
    .locator('[data-group-arrange]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-group-arrange')))
  rec(
    g,
    '★★「排列与整理」菜单 = 宫格 / 水平 / 垂直 + 整理节点',
    ['grid', 'row', 'column', 'tidy'].every((m) => arrangeItems.includes(m)),
    arrangeItems.join(','),
  )
  const beforeTidy = await page.locator(`[data-node-id="${groupId}"]`).boundingBox()
  await page.locator('[data-group-arrange="tidy"]').click()
  await sleep(600)
  const afterTidy = await page.locator(`[data-node-id="${groupId}"]`).boundingBox()
  rec(
    g,
    '★★ 整理节点：组框收回到"内容 + 四边 20"，位置不动',
    !!beforeTidy &&
      !!afterTidy &&
      Math.abs(afterTidy.width / vp15.zoom - minAttr15[0]) <= 2 &&
      Math.abs(afterTidy.height / vp15.zoom - minAttr15[1]) <= 2 &&
      Math.abs(afterTidy.x - beforeTidy.x) <= 1 &&
      Math.abs(afterTidy.y - beforeTidy.y) <= 1,
    beforeTidy && afterTidy
      ? `${beforeTidy.width.toFixed(0)}×${beforeTidy.height.toFixed(0)} → ${afterTidy.width.toFixed(0)}×${afterTidy.height.toFixed(0)}（期望 ${minAttr15.join('x')}×${vp15.zoom}）`
      : 'null',
  )
  rec(g, '组内节点端点隐藏（§6.11）', (await group.locator('[data-node-id] [data-port]').count()) === 0)
  await page.screenshot({ path: `${OUT}/25-g15-group-filled.png` })

  /**
   * ★★ **排列之后，组的留白也要按规则**（用户第 18 批：
   * 「这个bug排列的时候分组留白没有按照规则来」—— 宫格排列后框留在旧宽度上，
   * 左右留白实测 **219 / 217**，而规格是四边等距 20）。
   *
   * 根因是排完走的是「只长不缩」的 `hug`（框永远缩不回新内容）。这里钉住"排完必须贴合"：
   * 宫格排列把 3 个节点重排成更窄的形状 ⇒ 框也该跟着变窄。
   */
  {
    const gb1 = await page.locator(`[data-node-id="${groupId}"]`).boundingBox()
    if (gb1) {
      await page.mouse.click(gb1.x + gb1.width - 8, gb1.y + gb1.height / 2)
      await sleep(350)
    }
    await page.locator('[data-follow-action="group-arrange"]').click()
    await sleep(300)
    await page.locator('[data-group-arrange="grid"]').click()
    await sleep(700)
    const pads = await groupPaddings(groupId)
    rec(
      g,
      '★★ 宫格排列后四边留白仍是 20（框跟着新内容一起缩回来）',
      !!pads && Object.values(pads).every((v) => Math.abs(v - 20) <= 3),
      JSON.stringify(pads),
    )
  }

  // 再拖一个进组：子节点计数 → 3
  await addNodeViaToolbar(page, 'prompt')
  await sleep(450)
  const all3 = await page.locator('[data-node-type="prompt"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  const thirdId = all3[all3.length - 1]
  {
    const nb = await page.locator(`[data-node-id="${thirdId}"]`).boundingBox()
    await page.mouse.move(nb.x + nb.width / 2, nb.y + 10)
    await page.mouse.down()
    const cb = await page.locator(`[data-node-id="${groupId}"]`).boundingBox()
    await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2, { steps: 12 })
    await page.mouse.up()
    await sleep(600)
  }
  rec(g, '再拖一个进组（子节点计数 → 3）', (await childCount()) === '3', `childCount=${await childCount()}`)

  // 拖出：把刚拖进去的那个拖到画布空白
  {
    const cb0 = await page.locator(`[data-node-id="${thirdId}"]`).first().boundingBox()
    await page.mouse.move(cb0.x + cb0.width / 2, cb0.y + 10)
    await page.mouse.down()
    await page.mouse.move(980, 700, { steps: 12 })
    await page.mouse.up()
    await sleep(600)
  }
  rec(g, '拖出后分组子节点计数回到 2（§6.11 拖出）', (await childCount()) === '2', `childCount=${await childCount()}`)
  rec(g, '拖出的节点仍在画布上', (await page.locator(`[data-node-id="${thirdId}"]`).count()) === 1)
  await page.screenshot({ path: `${OUT}/26-g15-group-dragout.png` })

  /**
   * ⑤ 组右端点拉线 = **组内成员各连一条**（用户第 13 批第 5 条：
   * 「打组后的组右边有端点，拉端点后是把组内的下游都拉一条线出来，就和多选节点的拉线功能一样」）。
   * 一并验**画得出来**：容器子节点不是 RF 节点，这类边由 `FlowChildEdgeLayer` 补画
   *（`data-child-edge`）—— 只建不画等于"拖了一下什么都没发生"。
   */
  await addNodeViaToolbar(page, 'generation')
  await sleep(550)
  const targetId = await page.locator('[data-node-type="generation"]').last().getAttribute('data-node-id')
  {
    const tb = await page.locator(`[data-node-id="${targetId}"]`).boundingBox()
    await page.mouse.move(tb.x + tb.width / 2, tb.y + 10)
    await page.mouse.down()
    await page.mouse.move(980, 430, { steps: 10 })
    await page.mouse.up()
    await sleep(450)
  }
  const groupPort = page.locator(`[data-flow-port-hit="${groupId}:output"]`)
  const gpb = await groupPort.boundingBox()
  const tb2 = await page.locator(`[data-node-id="${targetId}"]`).boundingBox()
  await page.mouse.move(gpb.x + gpb.width / 2, gpb.y + gpb.height / 2)
  await sleep(150)
  /**
   * 端点**要"看见"才收手势**（用户 2026-10-06 第 14 批第 4 条：0-50 才展开）⇒
   * 靠近之后先轻微挪一下，等它真的展开再按下；顺手把这一刻的状态带进断言信息里，
   * 免得下次"没连上"时只能靠猜（是没展开，还是展开了但不收手势）。
   */
  await page.mouse.move(gpb.x + gpb.width / 2 + 1, gpb.y + gpb.height / 2)
  await sleep(180)
  const portState = await groupPort.evaluate(
    (el) => `open=${el.dataset.portOpen} pe=${getComputedStyle(el).pointerEvents}`,
  )
  await page.mouse.down()
  await page.mouse.move(tb2.x + tb2.width / 2, tb2.y + tb2.height / 2, { steps: 12 })
  await sleep(250)
  const draftN = await page.locator('[data-edge-draft]').count()
  await page.mouse.up()
  await sleep(700)
  const childEdgeN = await page.locator('[data-child-edge]').count()
  const edgeN = await page.locator('[data-edge]').count()
  rec(
    g,
    '★★ 从组右端点拖出：**每个成员各一条**草稿线（2 条）',
    draftN === 2,
    `draft=${draftN} ${portState}`,
  )
  rec(
    g,
    '★★ 松手落成 2 条边（成员 → 目标）且都画得出来',
    childEdgeN === 2 && edgeN === 2,
    `child=${childEdgeN} 全部=${edgeN}`,
  )
  await page.screenshot({ path: `${OUT}/28b-g15-group-link.png` })
  /**
   * 收尾：撤销这 2 条边 + 刚建的那个目标节点。
   *
   * ⚠️ **别写死撤销几次**：一次拖线落成几条边、它们是否被合并成一个撤销单元，
   * 都是实现细节（改一次就红）。这里按**目标状态**收敛：
   * "没有边了、节点数回到 4（组 + 组内 2 个 + 前面拖出的那 1 个；`[data-node-id]`
   *  把容器子节点也数进去）"就停。
   */
  for (let i = 0; i < 6; i += 1) {
    if (
      (await page.locator('[data-edge]').count()) === 0 &&
      (await page.locator('[data-node-id]').count()) === 4
    ) {
      break
    }
    await page.keyboard.press('Control+z')
    await sleep(600)
  }

  /*
   * 解组（用户第 13 批第 5 条）：组消失、节点留下，**一步撤销**。
   * 放在最后：前面几段都要组还在。
   * ⚠️ 拖出子节点之后**选中集合已经变了**（那次拖动选了子节点）⇒ 组的功能栏不在，
   *    必须先重新选中组（点它左内边距那一带：8px 处还在 padding 里，不会落在子节点上）。
   */
  /* 点框内留白，避开子节点、框角缩放手柄和侧边端点。 */
  await group.click({ position: { x: 10, y: 32 } })
  await sleep(400)
  rec(g, '★ 重新点选后组的功能栏回来了', (await page.locator('[data-group-actions]').count()) === 1)
  await page.locator('[data-follow-action="group-ungroup"]').click()
  await sleep(700)
  const groupsLeft = await page.locator('[data-node-type="group"]').count()
  const nodesLeft = await page.locator('[data-node-id]').count()
  /** 3 = 组内 2 个 + 前面拖出去那个（解组不该动它） */
  rec(g, '★★ 解组：组消失、节点都留在画布上', groupsLeft === 0 && nodesLeft === 3, `组=${groupsLeft} 节点=${nodesLeft}`)
  await page.keyboard.press('Control+z')
  await sleep(700)
  rec(g, '★★ 解组可一步撤销', (await page.locator('[data-node-type="group"]').count()) === 1)
  rec(
    g,
    '撤销后组内仍是 2 个子节点',
    (await groupBody.getAttribute('data-group-child-count')) === '2',
    `childCount=${await groupBody.getAttribute('data-group-child-count')} 节点=${await page.locator('[data-node-id]').count()}`,
  )

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G16 批量节点（§6.12）：建节点 / 拖入 / 二选一互斥弱提示 / 集合卡 / 批量生成 N 结果
// ────────────────────────────────────────────────────────────
async function g16(browser) {
  const g = 'G16 批量'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  // 先配一个 mock 渠道（批量生成要靠它产出素材）
  await configureMockChannel(page)

  // 建项目 → 批量节点
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await sleep(400)
  await createProject(page)
  await sleep(500)

  await addNodeViaToolbar(page, 'batch')
  await sleep(400)
  const batchCount = await page.locator('[data-node-type="batch"]').count()
  rec(g, '工具栏「＋ 批量」创建批量节点', batchCount === 1, `批量=${batchCount}`)
  if (batchCount !== 1) {
    await ctx.close()
    return
  }

  const batch = page.locator('[data-node-type="batch"]').first()
  const batchId = await batch.getAttribute('data-node-id')
  const body = batch.locator('[data-batch-body]')
  rec(g, '空容器显示空态提示', (await batch.locator('[data-batch-empty]').count()) === 1)
  rec(g, '空容器子节点计数为 0', (await body.getAttribute('data-batch-child-count')) === '0')
  rec(g, '批量容器本体有输入输出端点', (await batch.locator('[data-port]').count()) === 2)

  // 拖到左上，腾出空间
  const bb0 = await batch.boundingBox()
  await page.mouse.move(bb0.x + bb0.width / 2, bb0.y + 10)
  await page.mouse.down()
  await page.mouse.move(120, 120, { steps: 8 })
  await page.mouse.up()
  await sleep(400)

  // 先放提示词（把集合定为 prompt 类型）
  await addNodeViaToolbar(page, 'prompt')
  await sleep(400)
  const p1Id = await page.locator('[data-node-type="prompt"]').first().getAttribute('data-node-id')
  await dragNode(page, p1Id, batchId)
  await sleep(500)

  const count1 = await body.getAttribute('data-batch-child-count')
  rec(g, '提示词拖入批量（子节点计数 → 1）', count1 === '1', `childCount=${count1}`)
  rec(g, '拖入后空态提示消失', (await batch.locator('[data-batch-empty]').count()) === 0)
  await page.screenshot({ path: `${OUT}/27-g16-batch-prompt.png` })

  // ── 同类可继续拖入：新建的提示词节点默认与上一个**完全重叠**（都落在视口中心），
  //    重叠时鼠标只能抓到上层那个，必须先把它挪开再拖 ──
  await addNodeViaToolbar(page, 'prompt')
  await sleep(450)
  const promptCount = await page.locator('[data-node-type="prompt"]').count()
  rec(g, '再建一个提示词节点（用于同类拖入用例）', promptCount >= 2, `提示词=${promptCount}`)
  if (promptCount >= 2) {
    const p2Id = await page.locator('[data-node-type="prompt"]').nth(1).getAttribute('data-node-id')
    await moveNode(page, p2Id, 620, 620)
    await dragNode(page, p2Id, batchId)
    await sleep(600)
    const countSame = await body.getAttribute('data-batch-child-count')
    rec(g, '同类内容可继续拖入（提示词计数 → 2）', countSame === '2', `childCount=${countSame}`)
    // 容器应随子节点数量长大（§6.12「有内容时按当前网格动态提高最小尺寸」）
    const minAfter = await body.getAttribute('data-batch-min')
    rec(g, '批量容器随内容长大（最小尺寸 > 240x192）', minAfter !== '240x192', `min=${minAfter}`)
    /*
     * ★★ #319：容器**贴住内容**（四边留白相等）＋ 缩小时**停在留白上、不遮住子节点**。
     * 用户原话：「节点素材进入批量节点的时候批量节点没有自适应，下方空出很多位置；
     * 缩小的时候会掩盖一些节点（可以规则为保持四周的边距…右边和下方没有保持）」。
     * 旧口径把容器撑成 5:4（2 个单元 → 456×365，下方空 183px），且最小尺寸是固定的
     * 240×192（能一直往里拖到盖住子节点）。
     */
    const gaps = () =>
      page.evaluate((bid) => {
        const c = document.querySelector(`[data-node-id="${bid}"]`)
        const kids = [...c.querySelectorAll('[data-node-id]')]
        const r = c.getBoundingClientRect()
        const bs = kids.map((k) => k.getBoundingClientRect())
        return {
          w: Math.round(r.width),
          h: Math.round(r.height),
          left: Math.round(Math.min(...bs.map((b) => b.left)) - r.left),
          top: Math.round(Math.min(...bs.map((b) => b.top)) - r.top),
          right: Math.round(r.right - Math.max(...bs.map((b) => b.right))),
          bottom: Math.round(r.bottom - Math.max(...bs.map((b) => b.bottom))),
          /* 子节点各自的渲染尺寸：E2E-16 要的是"**内部单元**始终 200×160"，
             只量容器总尺寸证明不了它（容器对、格子错也可能） */
          kids: bs.map((b) => `${Math.round(b.width)}x${Math.round(b.height)}`),
        }
      }, batchId)
    const gap1 = await gaps()
    rec(
      g,
      '★★ 容器贴住内容：下方不再空一大块（#319）',
      gap1.h <= 240 && Math.abs(gap1.bottom - gap1.top) <= 6 && Math.abs(gap1.bottom - gap1.left) <= 8,
      `容器 ${gap1.w}×${gap1.h}；四边留白 上${gap1.top} 下${gap1.bottom} 左${gap1.left} 右${gap1.right}`
    )

    // 往内猛拖缩放手柄：必须停在"内容 + 四边留白"上，子节点一个都不许被盖住
    const hnd = await page.locator(`[data-node-id="${batchId}"] [data-node-resize-handle]`).boundingBox()
    await page.mouse.move(hnd.x + hnd.width / 2, hnd.y + hnd.height / 2)
    await page.mouse.down()
    await page.mouse.move(hnd.x + hnd.width / 2 - 300, hnd.y + hnd.height / 2 - 240, { steps: 14 })
    await page.mouse.up()
    await sleep(400)
    const gap2 = await gaps()
    rec(
      g,
      '★★ 缩到最小仍保持四边留白（不遮住子节点，#319）',
      gap2.bottom >= 12 && gap2.left >= 12 && gap2.right >= 12 && gap2.top >= 12 && Math.abs(gap2.bottom - gap2.right) <= 8,
      `缩后 容器 ${gap2.w}×${gap2.h}；四边 上${gap2.top} 下${gap2.bottom} 左${gap2.left} 右${gap2.right}`
    )
    /**
     * ★ E2E-16（产品文档 §14.1）：「内部单元始终 200×160；外部容器停在内容 + 四边等距 20px」。
     *
     * 上面那条判据是**范围**（留白 ≥12、上下左右大致相等），抓得住"被盖住"，抓不住"撑高"。
     * 这一条把两个设计常量钉成**等式**：单元 `PACKED_CELL = 200×160`、四边 `CONTAINER_PADDING = 20`
     * （`domain/canvas/layout/constants.ts`），2 个成员一排时的算式就是
     *   宽 = 2×200 + 1×16(单元间距) + 2×20 = **456**；高 = 160 + 2×20 = **200**。
     * 旧口径把容器撑成 5:4（456×365、下方空 183px）—— 这条一加，那种回退当场红。
     */
    rec(
      g,
      '★★ 容器尺寸 =「2 个单元 + 间距 + 四边 20px」= 456×200（E2E-16）',
      gap2.w === 456 && gap2.h === 200,
      `容器 ${gap2.w}×${gap2.h}（期望 456×200）`
    )
    rec(
      g,
      '★★ 内部单元各是 200×160（E2E-16 的另一半）',
      gap2.kids.length === 2 && gap2.kids.every((k) => k === '200x160'),
      `单元=${gap2.kids.join(' / ')}`
    )
  }
  await page.screenshot({ path: `${OUT}/28-g16-batch-filled.png` })

  // ── 集合卡：批量节点连到生成节点后，生成节点面板第一部分显示集合卡 ──
  // 生成节点来自文生图模板；本页没有，用顶栏没有「＋ 生成」，
  // 因此走首页模板另开项目验证集合卡（见 G9/G10 路径），
  // 本组只验证「批量 → 生成」这条连线被 canConnect 接受。
  /**
   * 这条对照用**新开的一页**，不沿用上面那一页的 React 运行时。
   * 上面那一页已经在另一个项目里做了一堆交互；同页再切模板会把这条对照
   * 拖进无关的进程内状态，开新页只保留 IndexedDB。
   */
  const tplPage = await ctx.newPage()
  await tplPage.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await tplPage.locator('[data-template="text2img"]').click()
  await tplPage.waitForURL(/\/canvas\//)
  await tplPage
    .waitForFunction(() => document.querySelectorAll('[data-edge]').length >= 1, null, {
      timeout: 15000,
    })
    .catch(() => {})
  await sleep(200)
  // 模板里已有「提示词 → 生成」一条边
  const tplEdges = await tplPage.locator('[data-edge]').count()
  rec(g, '文生图模板预置连线（对照）', tplEdges >= 1, `edges=${tplEdges}`)

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G17 框选 / 多选 / Alt 复制 / 工具栏对齐整理（§4.2 §6.5 §6.15 / M3-4）
// ────────────────────────────────────────────────────────────
async function g17(browser) {
  const g = 'G17 框选对齐'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, 'no pageerror', false, String(e).slice(0, 120)))
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await createProject(page)
  await sleep(600)

  // 造 3 个提示词节点：都落在视口中心，必须挨个挪开（顶栏新建的坑，见 moveNode 注释）。
  // 横向排开：单选弹出的创作面板浮在节点下方（§6.8），纵向排布会被面板挡住点击。
  const ids = []
  for (let i = 0; i < 3; i += 1) {
    await addNodeViaToolbar(page, 'prompt')
    await sleep(400)
    const id = await page.locator('[data-node-type="prompt"]').last().getAttribute('data-node-id')
    ids.push(id)
    await moveNode(page, id, 380 + i * 330, 260)
  }
  rec(g, '建立 3 个提示词节点（横向排开）', ids.length === 3, `ids=${ids.length}`)

  /** 读取某个节点的 world 坐标（节点 style 的 left/top 即世界坐标） */
  const posOf = async (id) => {
    const el = page.locator(`[data-node-id="${id}"]`)
    const box = await el.boundingBox()
    return box ? { x: Math.round(box.x), y: Math.round(box.y) } : null
  }

  // ── 1. Ctrl/Cmd + 空白拖拽 = 框选（替换选中） ──
  await page.keyboard.down('Control')
  await page.mouse.move(120, 120)
  await page.mouse.down()
  await page.mouse.move(1100, 700, { steps: 16 })
  const marqueeShown = (await page.locator('[data-marquee]').count()) === 1
  await page.mouse.up()
  await page.keyboard.up('Control')
  await sleep(300)
  rec(g, 'Ctrl+拖拽时出现框选矩形', marqueeShown)
  const selAfterMarquee = await page.evaluate(() =>
    document.querySelectorAll('[data-node-id].selected, [class*="selected"]').length,
  )
  /**
   * 选中态没有 data-selected 钩子，用「框选后工具栏的 ≥2 类按钮启用」间接验证。
   *
   * 8 种对齐已于 2026-09-19 下线，改用**排列**按钮当这个探针：
   * 它与整理节点同为「≥ 2 个节点选中才可用」，门槛完全一致。
   */
  const alignEnabled = await page.locator('[data-toolbar-arrange-modes]').isEnabled()
  rec(g, '框选命中后排列按钮启用（说明选中 ≥ 2）', alignEnabled, `sel=${selAfterMarquee}`)

  // ── 2. Shift + 单击 = 增减选中（§6.15） ──
  // 注意：单选会弹出创作参数面板，面板浮在节点**下方**（§6.8），
  // 会挡住正下方节点的点击 —— 因此节点一律**横向排开**，
  // 且对齐/整理这类会把节点摞到一起的操作放到最后。
  // 点空白清选中：左下角已被小地图占用，必须走 blankPoint（见其注释）
  await clickBlankCanvas(page)
  const alignDisabledAfterClear = !(await page.locator('[data-toolbar-arrange-modes]').isEnabled())
  rec(g, '空白单击清空选中（对齐按钮禁用）', alignDisabledAfterClear)

  await page.locator(`[data-node-id="${ids[0]}"]`).click({ position: { x: 60, y: 10 } })
  await sleep(200)
  await page
    .locator(`[data-node-id="${ids[1]}"]`)
    .click({ position: { x: 60, y: 10 }, modifiers: ['Shift'] })
  await sleep(250)
  const twoSelected = await page.locator('[data-toolbar-arrange-modes]').isEnabled()
  rec(g, 'Shift+单击增减选中（选中 2 个）', twoSelected)

  // 再 Shift 点一次 → 取消该节点，回到 1 个
  await page
    .locator(`[data-node-id="${ids[1]}"]`)
    .click({ position: { x: 60, y: 10 }, modifiers: ['Shift'] })
  await sleep(250)
  const oneSelected = !(await page.locator('[data-toolbar-arrange-modes]').isEnabled())
  rec(g, 'Shift+单击可取消选中（回到 1 个）', oneSelected)

  // ── 5. 多选整体拖动：选区内所有节点一起位移 ──
  await page.locator(`[data-node-id="${ids[1]}"]`).click({ position: { x: 60, y: 10 }, modifiers: ['Shift'] })
  await sleep(250)
  const beforeGroup = await Promise.all(ids.slice(0, 2).map(posOf))
  const grabBox = await page.locator(`[data-node-id="${ids[0]}"]`).boundingBox()
  await page.mouse.move(grabBox.x + 60, grabBox.y + 10)
  await page.mouse.down()
  await page.mouse.move(grabBox.x + 160, grabBox.y + 60, { steps: 12 })
  await page.mouse.up()
  await sleep(400)
  const afterGroup = await Promise.all(ids.slice(0, 2).map(posOf))
  const movedTogether =
    afterGroup[0].x - beforeGroup[0].x > 0 &&
    afterGroup[1].x - beforeGroup[1].x > 0 &&
    Math.abs(afterGroup[0].x - beforeGroup[0].x - (afterGroup[1].x - beforeGroup[1].x)) <= 2
  rec(
    g,
    '多选整体拖动（位移一致）',
    movedTogether,
    `d0=${afterGroup[0].x - beforeGroup[0].x} d1=${afterGroup[1].x - beforeGroup[1].x}`,
  )
  await page.screenshot({ path: `${OUT}/29-g17-multi-drag.png` })

  // ── 6. Alt + 拖动 = 原地复制（节点数 +1，原节点不动） ──
  const countBefore = await page.locator('[data-node-type="prompt"]').count()
  const target = await posOf(ids[2])
  const grab2 = await page.locator(`[data-node-id="${ids[2]}"]`).boundingBox()
  /**
   * 从节点中部起手，不要贴着标题栏。
   * 多选浮层会压在选中区域上方；贴着节点顶边按会先命中浮层按钮，碰不到节点本身。
   */
  const altGrabY = grab2.y + Math.min(72, grab2.height / 2)
  await page.keyboard.down('Alt')
  await page.mouse.move(grab2.x + 60, altGrabY)
  await page.mouse.down()
  await page.mouse.move(grab2.x + 260, altGrabY + 100, { steps: 14 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await sleep(500)
  const countAfter = await page.locator('[data-node-type="prompt"]').count()
  const originStill = await posOf(ids[2])
  rec(
    g,
    'Alt+拖动复制出新节点（§4.2）',
    countAfter === countBefore + 1,
    `${countBefore} → ${countAfter}`,
  )
  rec(
    g,
    'Alt 复制后原节点留在原地',
    Math.abs(originStill.x - target.x) <= 2 && Math.abs(originStill.y - target.y) <= 2,
    `origin ${target.x},${target.y} → ${originStill.x},${originStill.y}`,
  )
  await page.screenshot({ path: `${OUT}/30-g17-alt-copy.png` })

  // ── 7. 工具栏存在且新建菜单可展开 ──
  const toolbarExists = (await page.locator('[data-canvas-toolbar]').count()) === 1
  rec(g, '画布底部水平工具栏存在（§6.1 / §6.5）', toolbarExists)

  /**
   * 底部工具栏的锚点是画布工作区，不是整个窗口。必须同时量：
   * 水平中心、底边距离、工具排列方向，避免只改 flex 方向却没有真正居中。
   */
  const tbRect = await page.evaluate(() => {
    const el = document.querySelector('[data-canvas-toolbar]')
    const btn = el?.querySelector('[data-toolbar-icon]')
    if (!el || !btn) return null
    const surface = document.querySelector('[data-canvas-surface]')?.getBoundingClientRect()
    const style = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    const br = btn.getBoundingClientRect()
    const btns = [...el.querySelectorAll('[data-toolbar-icon]')]
    const last = btns[btns.length - 1].getBoundingClientRect()
    return {
      w: Math.round(r.width),
      h: Math.round(r.height),
      btnW: Math.round(br.width),
      padTop: Math.round(br.top - r.top),
      padBottom: Math.round(r.bottom - br.bottom),
      padLeft: Math.round(br.left - r.left),
      padRight: Math.round(r.right - last.right),
      toolbarCx: (r.left + r.right) / 2,
      surfaceCx: surface ? (surface.left + surface.right) / 2 : null,
      surfaceBottom: surface?.bottom ?? null,
      barBottom: r.bottom,
      cssBottom: parseFloat(style.bottom),
      firstLeft: br.left,
      lastLeft: last.left,
      firstTop: br.top,
      lastTop: last.top,
      barLeft: r.left,
      barRight: r.right,
      viewportWidth: window.innerWidth,
    }
  })
  rec(
    g,
    '★ 工具栏水平居中对齐画布工作区',
    !!tbRect &&
      tbRect.surfaceCx !== null &&
      Math.abs(tbRect.toolbarCx - tbRect.surfaceCx) <= 1,
    tbRect ? `工具栏=${tbRect.toolbarCx.toFixed(1)} 画布=${tbRect.surfaceCx?.toFixed(1)}` : 'null',
  )
  rec(
    g,
    '★ 工具栏贴画布底部且按钮横向排列',
    !!tbRect &&
      tbRect.surfaceBottom !== null &&
      Math.abs(tbRect.surfaceBottom - tbRect.barBottom - tbRect.cssBottom) <= 1 &&
      tbRect.lastLeft > tbRect.firstLeft &&
      Math.abs(tbRect.lastTop - tbRect.firstTop) <= 1 &&
      tbRect.barLeft >= 0 &&
      tbRect.barRight <= tbRect.viewportWidth,
    tbRect
      ? `底距=${(tbRect.surfaceBottom - tbRect.barBottom).toFixed(1)} 期望=${tbRect.cssBottom} 横向跨度=${Math.round(tbRect.lastLeft - tbRect.firstLeft)}`
      : 'null',
  )
  rec(
    g,
    '★ 底部工具栏是 1× 尺寸（按钮 36px；用户第 13 批 #6「缩小三分之一」）',
    !!tbRect && Math.abs(tbRect.btnW - 36) <= 1,
    tbRect ? `${tbRect.w}×${tbRect.h} 按钮=${tbRect.btnW}` : 'null',
  )
  /**
   * ★ 首个按钮四边间距必须**相等**（用户 2026-09-19：「第一个按钮看起来和顶部的
   *   距离偏大」）。此前上下用 --space-3(12px)、左右 6px，圆角同心了但间距不匀，
   *   肉眼读成「偏下 / 顶得太多」。同心与间距匀是两件事，这里把后者也钉住。
   */
  rec(
    g,
    '★ 工具项到工具栏四边的内距相等',
    !!tbRect &&
      Math.abs(tbRect.padTop - tbRect.padLeft) <= 1 &&
      Math.abs(tbRect.padTop - tbRect.padRight) <= 1 &&
      Math.abs(tbRect.padTop - tbRect.padBottom) <= 1,
    tbRect ? `上=${tbRect.padTop} 下=${tbRect.padBottom} 左=${tbRect.padLeft} 右=${tbRect.padRight}` : 'null',
  )

  /**
   * ★ 新建按钮是**矢量图标**，且旋转绕**图标自己的中心**（用户 2026-09-22）。
   *
   * 旧版用文本 `＋`：字形的实际位置由**字体**决定（全角加号在字体盒里偏上偏左），
   * 实测文字盒 36×46 而字形只占其中一部分，于是 `rotate(45deg)` 绕的是一颗
   * **偏心的点**，看起来「没绕自己中心转」。
   *
   * 两条判据缺一不可：
   * ① 按钮里**没有文本节点**、只有 `<svg>` —— 证明真的换成了矢量图（不是换了个字符）；
   * ② 图标盒中心与按钮中心**重合**，且旋转中心是 `center` —— 证明绕的是图标几何中心。
   *    只断言「转了 45°」不够：偏心旋转同样能转出 45°（旧版就转得出来）。
   */
  const addIcon = await page.locator('[data-toolbar-add]').evaluate((el) => {
    const r = el.getBoundingClientRect()
    const svg = el.querySelector('svg')
    const sr = svg ? svg.getBoundingClientRect() : null
    const spin = el.querySelector('span')
    const scs = spin ? getComputedStyle(spin) : null
    return {
      /*
       * 必须在**图标容器内部**找文本：图标包在 `<span>` 里，
       * 只查按钮的直接子节点会漏掉（注入文本图标时实测 hasTextNode 仍为 false，
       * 那条断言会假绿）。用 textContent 更直接：真矢量图标没有任何文字。
       */
      iconText: (spin?.textContent ?? el.textContent ?? '').trim(),
      svgW: sr ? sr.width : 0,
      offsetX: sr ? (sr.left + sr.width / 2) - (r.left + r.width / 2) : NaN,
      offsetY: sr ? (sr.top + sr.height / 2) - (r.top + r.height / 2) : NaN,
      spinOrigin: scs ? scs.transformOrigin : '',
    }
  })
  rec(
    g,
    '★ 新建按钮用矢量图标（不是文本符号）',
    addIcon.iconText === '' && addIcon.svgW > 0,
    `图标内文字=${JSON.stringify(addIcon.iconText)} svg=${Math.round(addIcon.svgW)}px`,
  )
  /**
   * 悬停时校验「**旋转的是图标本体、不是按钮**」。
   *
   * 只在静止态读 class 是不够的——那时本来就没有旋转类，判不出挂在哪。
   * 必须真的 hover 起来，再分别看「图标有没有转」与「按钮有没有转」：
   * 期望 = 图标转了 45°、而按钮**没有** transform（否则就是绕按钮中心转的旧实现）。
   */
  await page.locator('[data-toolbar-add]').hover()
  await sleep(450)
  const rot = await page.locator('[data-toolbar-add]').evaluate((el) => {
    const spin = el.querySelector('span')
    return {
      icon: spin ? getComputedStyle(spin).transform : 'none',
      iconOrigin: spin ? getComputedStyle(spin).transformOrigin : '',
      button: getComputedStyle(el).transform,
    }
  })
  /** 矩阵前两位是 cos/sin：45° 时都约等于 0.707 */
  const is45 = (m) => m.startsWith('matrix(0.707')
  await page.mouse.move(760, 760)
  await sleep(450)
  rec(
    g,
    '★ 图标与按钮中心重合（几何上绕自己中心）',
    Math.abs(addIcon.offsetX) <= 0.5 && Math.abs(addIcon.offsetY) <= 0.5,
    `图标中心偏移 (${addIcon.offsetX.toFixed(2)}, ${addIcon.offsetY.toFixed(2)})`,
  )
  rec(
    g,
    '★ 悬停时是**图标**在转 45°、按钮本身不转（绕图标中心而非按钮中心）',
    is45(rot.icon) && rot.button === 'none',
    `图标=${rot.icon.slice(0, 24)} 按钮=${rot.button}`,
  )

  /**
   * ★★ 像素级：字形质心必须与按钮圆心**重合**（用户 2026-09-22 二轮）。
   *
   * 为什么必须落到像素：DOM 三层都没问题（按钮 54×54、图标 39×39、
   * `transform-origin` 也报在中心）——**但字形仍然偏 0.54px**。
   * 根因是「26 ÷ 2 = 13 的设计值在 `zoom:1.5` 下落在半像素上」，取整后整体偏一档。
   * 只看 DOM 数字永远查不出来，只有量像素质心才露馅。
   *
   * 判据：白字形质心 − 深色圆质心，两个方向都 ≤ 1 个物理像素。
   */
  const addBox = await page.locator('[data-toolbar-add]').boundingBox()
  const addShot = await page.screenshot({
    clip: { x: addBox.x, y: addBox.y, width: addBox.width, height: addBox.height },
  })
  const centroid = await page.evaluate(async (b64) => {
    const img = new Image()
    await new Promise((res) => {
      img.onload = res
      img.src = 'data:image/png;base64,' + b64
    })
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')
    ctx.drawImage(img, 0, 0)
    const d = ctx.getImageData(0, 0, c.width, c.height).data
    let lx = 0, ly = 0, ln = 0, cx = 0, cy = 0, cn = 0
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4
        if (d[i + 3] < 200) continue
        const lum = (d[i] + d[i + 1] + d[i + 2]) / 3
        if (lum > 200) { lx += x; ly += y; ln++ } else if (lum < 90) { cx += x; cy += y; cn++ }
      }
    }
    return { dx: lx / ln - cx / cn, dy: ly / ln - cy / cn }
  }, addShot.toString('base64'))
  /**
   * 阈值取 **0.05px**（不是 1px，也不是 0.25px）。
   *
   * 实测过的三档（把图标改回 26 做故障注入）：
   * - 正确实现（24px）：偏移 **0.00**；
   * - 旧值（26px）：本组视口（DPR=1）偏移 **0.13**，4× 设备像素比下 **0.54**；
   * - 用 ≤1px 甚至 ≤0.25px 的阈值，0.13 全都照样绿——**断言形同虚设**。
   *
   * 这个缺陷**依赖设备像素比**，本组跑在 DPR=1 上漂得最小，所以阈值必须卡到
   * 亚像素才拦得住。定 0.05：正确实现是精确的 0，留 0.05 只是给渲染抖动一点余量。
   */
  rec(
    g,
    '★★ 加号字形质心与按钮圆心重合（像素级，≤0.05px）',
    Math.abs(centroid.dx) <= 0.05 && Math.abs(centroid.dy) <= 0.05,
    `偏移 dx=${centroid.dx.toFixed(2)} dy=${centroid.dy.toFixed(2)}`,
  )

  /**
   * ★ 尺寸只对**新建按钮**生效，不许误伤其它图标（用户 2026-09-22 实测报障：
   * 「你怎么把我工具栏的其他图标也放大了」）。
   *
   * 根因是上一版把尺寸规则写成 `.iconSpin > svg`，而 `.iconSpin` 是
   * **所有按钮图标的公共类**——整条工具栏的图标被一起撑到按钮大小。
   * 修法是加 `.solid` 限定，只命中第一个实色按钮。
   *
   * 判据：新建按钮的图标明显大于其它按钮的图标（否则说明两者被同一规则命中）；
   * 同时其它图标必须**远小于按钮**（没被撑满）。
   */
  const iconSizes = await page.locator('[data-toolbar-icon]').evaluateAll((els) =>
    els.map((e) => {
      const svg = e.querySelector('svg')
      const sr = svg ? svg.getBoundingClientRect() : null
      return {
        isAdd: e.hasAttribute('data-toolbar-add'),
        icon: sr ? Math.max(sr.width, sr.height) : 0,
        btn: e.getBoundingClientRect().width,
      }
    }),
  )
  const addBtnIcon = iconSizes.find((s) => s.isAdd)
  const others = iconSizes.filter((s) => !s.isAdd)
  rec(
    g,
    '★ 放大只作用于新建按钮，其它工具栏图标未被误伤',
    !!addBtnIcon &&
      others.length > 0 &&
      addBtnIcon.icon > Math.max(...others.map((o) => o.icon)) &&
      /*
   * 阈值取 **0.7**（不是 0.5）：正常比例就是 0.5（图标 18 / 按钮 36），
       * 用 `< 0.5` 会把**正确实现**判失败（实测踩过）。
       * 要拦的是「被撑满成 1.0」那种失误，0.7 留足余量。
       */
      others.every((o) => o.icon < o.btn * 0.7),
    `新建 ${Math.round(addBtnIcon?.icon ?? 0)}px；其它 ${others.map((o) => Math.round(o.icon)).join('/')}px（按钮 ${Math.round(others[0]?.btn ?? 0)}px）`,
  )

  /**
   * ★ 图标 / 按钮的**比例**必须还是 0.5（用户 2026-09-22 报「其他按钮变得太小」）。
   *
   * 背景：原设计是「图标 18 + 工具栏 `zoom: 1.5`」⇒ 渲染 27；按钮 36 ⇒ 渲染 54，
   * 比例 0.5。我为修半像素偏移取消了 zoom、把按钮换算成 54，**却漏了图标**——
   * 它仍是 18，比例掉到 1/3，肉眼立刻看出"图标变小了"。
   *
   * 判据用**比例**而不是写死 27：以后若再调整整体尺寸，只要比例不变，
   * 这条仍然成立；而"换算漏了一半导致比例失衡"会被逮住。
   */
  const ratio = others.length > 0 ? others[0].icon / others[0].btn : 0
  rec(
    g,
    '★ 普通图标 / 按钮比例保持 0.5（取消 zoom 时没漏换算）',
    Math.abs(ratio - 0.5) <= 0.03,
    `实测 ${ratio.toFixed(3)}（图标 ${Math.round(others[0]?.icon ?? 0)} / 按钮 ${Math.round(others[0]?.btn ?? 0)}）`,
  )

  /**
   * ★ 工具栏里的**文字**也要跟着放大（用户 2026-09-22：「这个地方的文字太小了，
   * 是因为左边按钮的 zoom:1.5 的原因吗？」——正是）。
   *
   * 取消 `.bar` 的 `zoom: 1.5` 时，这是**第二处漏换算**：按钮（36→54）与图标
   * （18→27）换了，**文字没换** ⇒ 名称标签与菜单项从 `12 × 1.5 = 18` 掉回 12。
   *
   * 判据用「字号 ≥ 12」而不是写死字号：这条要锁的是**可读性意图**
   * （文字不再跟着 1.5 倍走，而是回到设计系统那一档 `--fs-label` = 13px），以后微调字号不必重写。
   */
  await page.locator('[data-toolbar-reset]').hover()
  await sleep(450)
  const tipFont = await page
    .locator('[data-toolbar-tip]')
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    .catch(() => 0)
  rec(
    g,
    '★ 按钮名称标签的字号回到设计系统那一档（--fs-label，不再跟 1.5 倍）',
    tipFont >= 12,
    `${tipFont}px（= --fs-label；×1.5 那版渲染 18px）`,
  )

  await page.locator('[data-toolbar-arrange-modes]').hover()
  await sleep(500)
  const menuFont = await page
    .locator('[data-toolbar-arrange-menu] button')
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    .catch(() => 0)
  rec(
    g,
    '★ 弹出菜单项的字号同上（≥12px）',
    menuFont >= 12,
    `${menuFont}px`,
  )
  await page.mouse.move(760, 760)
  await sleep(300)

  await page.locator('[data-toolbar-add]').click()
  await sleep(250)
  const menuItems = await page.locator('[data-toolbar-menu-item]').count()
  // 7 项：提示词 / 生成 / 对比 / 分组 / 批量 / 循环 / 融合（画板节点已下线）
  rec(g, '新建节点菜单展开 6 项（分组节点已撤，第 13 批 #317）', menuItems === 6, `items=${menuItems}`)
  await page.keyboard.press('Escape')
  await sleep(200)
  rec(g, 'Esc 关闭新建菜单', (await page.locator('[data-toolbar-menu]').count()) === 0)

  // ── 6.5 重置视图（§6.3「Z 键或工具栏按钮，缩放至全部节点可见」）──
  // 断言按文档口径写：不是「回到 100%」（那是把浮层遮挡当成规格的实现细节），
  // 而是**全部顶层节点落进可视区、且不被顶栏/工具栏浮层压住**。
  await page.mouse.move(640, 400)
  await page.mouse.wheel(0, -240)
  await sleep(300)
  const zoomed = await readViewport(page)
  await page.locator('[data-toolbar-reset]').click()
  await sleep(350)
  const reset = await readViewport(page)
  const surfBox = await page.locator('[data-canvas-surface]').boundingBox()
  const nodeBoxes = []
  for (const el of await page.locator('[data-node-id]').all()) {
    const bx = await el.boundingBox()
    if (bx) nodeBoxes.push(bx)
  }
  const allInside =
    nodeBoxes.length > 0 &&
    nodeBoxes.every(
      (bx) =>
        bx.x >= surfBox.x - 1 &&
        bx.y >= surfBox.y - 1 &&
        bx.x + bx.width <= surfBox.x + surfBox.width + 1 &&
        bx.y + bx.height <= surfBox.y + surfBox.height + 1,
    )
  rec(
    g,
    '重置视图把全部节点收进可视区（§6.3）',
    allInside,
    `zoom ${zoomed.zoom} → ${reset.zoom} / 节点 ${nodeBoxes.length} 个`,
  )
  /**
   * 适配后节点（连同浮在框外的标题）不能被**常驻控件**压住。
   *
   * ⚠️ 判据在 2026-09-27 换过对象：原先量的是**画布顶部悬浮栏**的下沿，
   * 而那个顶栏已按 §6.2 整体去除。继续拿它当判据会**恒真**
   * （查询恒返回兜底值 56，节点当然都在 56 之下）——
   * 一条「看起来在守、其实什么都没守」的假断言，比没有更危险。
   *
   * 现在改量**应用壳侧栏的右沿**：它才是当前布局里真正可能压住画布内容的
   * 常驻控件（`FIT_PADDING` 要保证适配后节点落在它右边）。
   */
  const SIDEBAR_R = await page
    .evaluate(() => {
      const el = document.querySelector('[data-app-sidebar]')
      return el ? el.getBoundingClientRect().right : 0
    })
    .catch(() => 0)
  const notOccluded = nodeBoxes.length > 0 && nodeBoxes.every((bx) => bx.x >= SIDEBAR_R - 1)
  rec(
    g,
    '★ 重置视图后节点不被应用壳侧栏遮挡（§5.10）',
    notOccluded,
    `最左节点 x=${nodeBoxes.length ? Math.min(...nodeBoxes.map((b) => b.x)).toFixed(0) : 'n/a'} 侧栏右沿=${SIDEBAR_R}`,
  )

  // ── 7. 左对齐：选中集合 x 归一（§6.5 ②）──
  // 放在最后：对齐会把节点摞到一起，之后再点节点就会被面板 / 重叠干扰。
  await page.keyboard.down('Control')
  await page.mouse.move(120, 120)
  await page.mouse.down()
  await page.mouse.move(1180, 760, { steps: 16 })
  await page.mouse.up()
  await page.keyboard.up('Control')
  await sleep(300)
  /**
   * 8 种对齐已下线（2026-09-19），这里改验**垂直排列**——
   * 它同样把一组散开的节点归一到一个方向（x 全部相同），是同一类「整理布局」的证明。
   * 排列面板现在由指针进入按钮范围展开，故先 hover 再点具体模式。
   */
  const beforeAlign = await Promise.all(ids.map(posOf))
  await page.locator('[data-toolbar-arrange-modes]').hover()
  await sleep(250)
  await page.locator('[data-toolbar-arrange-mode="column"]').click()
  await sleep(500)
  const afterAlign = await Promise.all(ids.map(posOf))
  const xs = afterAlign.map((p) => p.x)
  rec(
    g,
    '垂直排列后 x 归一（§6.5 ②）',
    new Set(xs).size === 1 && new Set(beforeAlign.map((p) => p.x)).size > 1,
    `before=${beforeAlign.map((p) => p.x).join(',')} after=${xs.join(',')}`,
  )

  /**
   * ── 8. 整理节点：同层纵向等距（§6.5 ②）──
   *
   * 整理节点已于 2026-09-19 并入「排列与整理」面板（不再有独立按钮），
   * 且面板由**指针进入按钮范围**展开，故这里必须重新 hover 把那面板挂出来。
   */
  await page.locator('[data-toolbar-arrange-modes]').hover()
  await sleep(300)
  await page.locator('[data-toolbar-arrange]').click()
  await sleep(400)
  const afterArrange = await Promise.all(ids.map(posOf))
  const ys = afterArrange.map((p) => p.y).sort((a, b) => a - b)
  const gaps = ys.slice(1).map((y, i) => y - ys[i])
  rec(
    g,
    '整理后同层纵向等距（§6.5 ③：间距恒定；24 那条由单测钉住）',
    /**
     * 判据是**等距**，容差 1px —— 24 这个数字由 `arrange.test.ts` 的纯函数单测钉住，
     * 这里量的是 DOM 的整数 y。
     *
     * ⚠️ 容差是**必需**的（对账 #348）：节点高度是小数（实测 151.12），
     * 而 `posOf` 把每个节点的 y 各自四舍五入 ⇒ 两个本来完全相等的 173.79
     * 会被读成 174 / 173。早先写成"必须逐字相等"，这条于是常年红着 ——
     * 那是**量的精度**问题，不是间距真的不均（同一帧量到的两个 delta 都是 173.79）。
     */
    gaps.length >= 2 && Math.max(...gaps) - Math.min(...gaps) <= 1,
    `gaps=${gaps.join(',')}`,
  )
  await page.screenshot({ path: `${OUT}/31-g17-align-arrange.png` })

  /**
   * 窄窗口不是桌面壳的常态（minWidth=1024），但网页端仍可能打开。
   * 工具栏居中后必须先占住底部操作带，HUD 与小地图再向上让位；
   * 判据取每个按钮圆心处的真实命中元素，不能只看矩形是否在视口内。
   */
  await page.setViewportSize({ width: 800, height: 800 })
  await sleep(350)
  const narrowToolbar = await page.evaluate(() => {
    const box = (selector) => {
      const el = document.querySelector(selector)
      const r = el?.getBoundingClientRect()
      return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null
    }
    const bar = document.querySelector('[data-canvas-toolbar]')
    const surface = box('[data-canvas-surface]')
    const toolbar = box('[data-canvas-toolbar]')
    const hud = box('[data-flow-hud]')
    const minimap = box('[data-canvas-minimap]')
    const overlaps = (a, b) =>
      !!a && !!b && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0
    const hitToolbar = [...(bar?.querySelectorAll('[data-toolbar-icon]') ?? [])].every((el) => {
      const r = el.getBoundingClientRect()
      return !!document
        .elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
        ?.closest('[data-canvas-toolbar]')
    })
    return {
      surface,
      toolbar,
      hitToolbar,
      centerDelta:
        surface && toolbar
          ? Math.abs((surface.left + surface.right) / 2 - (toolbar.left + toolbar.right) / 2)
          : Infinity,
      collision: overlaps(toolbar, hud) || overlaps(toolbar, minimap),
    }
  })
  rec(
    g,
    '★ 窄窗口下工具栏仍居中且每个按钮可命中',
    !!narrowToolbar.toolbar &&
      narrowToolbar.centerDelta <= 1 &&
      narrowToolbar.hitToolbar,
    `中心差=${narrowToolbar.centerDelta.toFixed(1)} 命中=${narrowToolbar.hitToolbar}`,
  )
  rec(
    g,
    '★ 窄窗口下状态条 / 小地图为底部工具栏让位',
    !!narrowToolbar.toolbar && !narrowToolbar.collision,
  )
  await page.locator('[data-toolbar-add]').hover()
  await sleep(250)
  const narrowMenu = await page.evaluate(() => {
    const menu = document.querySelector('[data-toolbar-menu]')
    const first = menu?.querySelector('[data-toolbar-menu-item]')
    const r = first?.getBoundingClientRect()
    const hit = r
      ? document
          .elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
          ?.closest('[data-toolbar-menu]')
      : null
    return { visible: !!menu, firstHit: !!hit }
  })
  rec(
    g,
    '★ 窄窗口下弹出菜单压过小地图且菜单项可点击',
    narrowMenu.visible && narrowMenu.firstHit,
    `visible=${narrowMenu.visible} hit=${narrowMenu.firstHit}`,
  )
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1280, height: 800 })
  await sleep(250)

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G18 右键菜单 + 节点删除（§4.1 / §6.20）
// ────────────────────────────────────────────────────────────
async function g18(browser) {
  const g = 'G18 右键菜单与删除'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  await page.goto(BASE, { waitUntil: 'networkidle' })
  await createProject(page)
  await sleep(400)

  const nodeCenter = async (id) => {
    const b = await page.locator(`[data-node-id="${id}"]`).boundingBox()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }
  const rightClickNode = async (id) => {
    const c = await nodeCenter(id)
    await page.mouse.click(c.x, c.y, { button: 'right' })
    await sleep(250)
  }
  const menuItems = async () =>
    page.locator('[data-context-menu] [data-context-menu-item]').allInnerTexts()

  // 1. 工具栏新建「生成」节点（落视口中心）
  await page.locator('[data-toolbar-add]').click()
  await sleep(200)
  await page.locator('[data-toolbar-menu-item="generation"]').click()
  await sleep(400)
  const genId = await page.locator('[data-node-type="generation"]').last().getAttribute('data-node-id')
  rec(g, '新建生成节点', !!genId, `id=${genId}`)

  // 2. 右键节点 → 含 生成/复制/重命名/删除
  await rightClickNode(genId)
  const nodeMenu = await menuItems()
  const nodeSet = new Set(nodeMenu)
  rec(
    g,
    '节点右键菜单含 生成/复制/重命名/删除（§4.1）',
    ['生成', '复制', '重命名', '删除'].every((t) => nodeSet.has(t)),
    `items=${JSON.stringify(nodeMenu)}`,
  )
  rec(g, '★ 节点右键菜单含「禁用」（§4.1 / §9.3）', nodeSet.has('禁用'), `items=${JSON.stringify(nodeMenu)}`)

  /**
   * ★ 节点右键菜单每一项都要有矢量图标（用户 2026-10-16：#550 报
   * 「生成 / 复制 / 重命名 / 删除」四项空一档）。
   *
   * 与下面「新建项」检查同一判据：取 `<svg>` 逐项比，不抽查单项——
   * 「少一个」的缺陷肉眼与抽查都容易漏。
   */
  const nodeIconState = await page.evaluate(() =>
    [...document.querySelectorAll('[data-context-menu] [data-context-menu-item]')].map((el) => {
      const svg = el.querySelector('svg')
      const box = svg?.getBoundingClientRect()
      // 只查「有没有 svg」会漏掉 0×0 / 未渲染的图标，故连几何一起量
      const visible = !!box && box.width > 0 && box.height > 0
      return { id: el.getAttribute('data-context-menu-item'), visible }
    }),
  )
  const nodeMissingIcons = nodeIconState.filter((i) => !i.visible).map((i) => i.id)
  await page.screenshot({ path: `${OUT}/32-g18-node-menu-icons.png` })
  rec(
    g,
    '★ 节点右键菜单每一项都有矢量图标（生成 / 复制 / 重命名 / 删除）',
    nodeIconState.length === 5 && nodeMissingIcons.length === 0,
    `带图标 ${nodeIconState.length - nodeMissingIcons.length}/${nodeIconState.length}${
      nodeMissingIcons.length ? ` 缺=${nodeMissingIcons.join(',')}` : ''
    }`,
  )

  /**
   * 禁用 / 启用（§9.3 数据流不变量 5）：禁用后不参与执行，已有内容仍可作上游。
   *
   * 这里量的是**用户能看到的闭环**：菜单切到另一侧、节点带禁用态与徽标、面板写明不运行。
   * 执行层"禁用节点不进计划、下游仍拿缓存"由 `execution.test.ts` 的纯函数用例钉住。
   */
  await page.locator('[data-context-menu-item="disable"]').click()
  await sleep(300)
  const disabledFlag = await page.locator(`[data-node-id="${genId}"]`).getAttribute('data-node-disabled')
  const disabledBadge = await page.locator(`[data-node-id="${genId}"] [data-node-disabled-badge]`).count()
  rec(
    g,
    '★★ 禁用后：节点带禁用状态 + 「已禁用」徽标',
    disabledFlag === 'true' && disabledBadge === 1,
    `flag=${disabledFlag} badge=${disabledBadge}`,
  )
  const disabledBlocked = await page.locator('[data-panel-run]').getAttribute('data-panel-run-blocked')
  const disabledNotice = await page.locator('[data-panel-disabled]').count()
  rec(
    g,
    '★★ 禁用后：生成按钮被拦下，面板写明「本次不会运行」',
    disabledBlocked === '节点已禁用' && disabledNotice === 1,
    `blocked=${disabledBlocked} notice=${disabledNotice}`,
  )

  await rightClickNode(genId)
  const disabledMenu = await menuItems()
  rec(
    g,
    '★★ 已禁用节点的菜单只列「启用」、不列「生成」',
    disabledMenu.includes('启用') && !disabledMenu.includes('生成'),
    `items=${JSON.stringify(disabledMenu)}`,
  )
  await page.locator('[data-context-menu-item="enable"]').click()
  await sleep(300)
  const enabledFlag = await page.locator(`[data-node-id="${genId}"]`).getAttribute('data-node-disabled')
  rec(g, '★ 启用后：禁用标记消失', enabledFlag === null, `flag=${enabledFlag}`)

  // 3. Esc 关闭菜单
  await page.keyboard.press('Escape')
  await sleep(200)
  rec(g, 'Esc 关闭右键菜单', (await page.locator('[data-context-menu]').count()) === 0)

  // 4. 右键节点 → 复制 → 生成节点数 +1
  await rightClickNode(genId)
  await page.locator('[data-context-menu-item="duplicate"]').click()
  await sleep(400)
  const genAfterDup = await page.locator('[data-node-type="generation"]').count()
  rec(g, '右键复制节点数 +1（§4.1 复制）', genAfterDup === 2, `count=${genAfterDup}`)

  // 5. 右键节点 → 删除 → 节点消失
  // 注意：上一步复制出的新节点偏移 +24,+24，与原节点中心重叠并盖在上层；
  // 改点原节点左上角（避开重叠区），确保右键命中的是 genId 本身。
  {
    const b = await page.locator(`[data-node-id="${genId}"]`).boundingBox()
    await page.mouse.click(b.x + 6, b.y + 6, { button: 'right' })
    await sleep(250)
  }
  await page.locator('[data-context-menu-item="delete"]').click()
  await sleep(400)
  rec(g, '右键删除移除节点（§4.1 删除）', (await page.locator(`[data-node-id="${genId}"]`).count()) === 0)

  // 6. 右键画布空白 → 含 6 个新建项 + 重置视图
  //    坐标走 blankPoint：小地图在左下角，写死坐标仍可能发给导航浮层
  //    （它只吃左键、事件会冒泡到画布，所以断言仍过——但那是巧合，不是覆盖）
  const blankRight = await blankPoint(page)
  await page.mouse.click(blankRight.x, blankRight.y, { button: 'right' })
  await sleep(250)
  const canvasMenu = await menuItems()
  const canvasSet = new Set(canvasMenu)
  rec(
    g,
    // 6 新建（含循环节点 §6.22、融合节点 §6.23）+ 重置视图 = 7 项（分组节点已撤，第 13 批 #317）
    '画布空白右键含 6 新建 + 重置视图（§4.1）',
    canvasSet.size === 7 && canvasSet.has('重置视图'),
    `items=${JSON.stringify(canvasMenu)}`,
  )

  /**
   * ★ 每个「新建 X 节点」都必须有矢量图标（用户 2026-09-25 报：循环节点没有）。
   *
   * 漏的是右键菜单 `MENU_ICON` 里的 `create:loop` —— 左侧「＋」菜单有、右键没有，
   * 六个类型里唯独它空一档。**这类「少一个」的缺陷读代码很难发现**，
   * 必须逐项比：可建类型集合 ↔ 实际带图标的项。
   *
   * 判据取 `<svg>` 而不是「有没有 span」：图标是 SVG 矢量（§「不要用文本字形当图标」），
   * 只查容器会漏。
   */
  const iconState = await page.evaluate(() =>
    [...document.querySelectorAll('[data-context-menu] [data-context-menu-item]')].map((el) => {
      const svg = el.querySelector('svg')
      const box = svg?.getBoundingClientRect()
      return {
        id: el.getAttribute('data-context-menu-item'),
        visible: !!box && box.width > 0 && box.height > 0,
      }
    }),
  )
  const missing = iconState.filter((i) => !i.visible).map((i) => i.id)
  rec(
    g,
    '★ 每个新建项都有矢量图标（含循环 / 融合节点；图标两侧菜单同源），画布菜单其它项同理',
    iconState.filter((i) => (i.id || '').startsWith('create:')).length === 6 && missing.length === 0,
    `带图标 ${iconState.length - missing.length}/${iconState.length}${missing.length ? ` 缺=${missing.join(',')}` : ''}`,
  )
  await page.keyboard.press('Escape')
  await sleep(150)

  // 7. 选中节点 + Delete 键删除（§6.20）
  await page.locator('[data-toolbar-add]').click()
  await sleep(200)
  await page.locator('[data-toolbar-menu-item="prompt"]').click()
  await sleep(400)
  const pId = await page.locator('[data-node-type="prompt"]').last().getAttribute('data-node-id')
  await page.locator(`[data-node-id="${pId}"]`).click({ position: { x: 30, y: 10 } })
  await sleep(200)
  await page.keyboard.press('Delete')
  await sleep(300)
  rec(g, 'Delete 键删除选中节点（§6.20）', (await page.locator(`[data-node-id="${pId}"]`).count()) === 0)

  // 8. 重命名：右键 → 重命名 → 出现编辑输入框
  await page.locator('[data-toolbar-add]').click()
  await sleep(200)
  /*
   * 这里只需要"随便一个节点"来验重命名 —— 原本用分组节点建，而分组已不能新建
   * （用户 2026-10-06 第 13 批第 5 条）⇒ 改成提示词节点，验的东西没变。
   */
  await page.locator('[data-toolbar-menu-item="prompt"]').click()
  await sleep(400)
  const grId = await page.locator('[data-node-type="prompt"]').last().getAttribute('data-node-id')
  // 把重复节点挪开，确保右键命中原节点而非重叠副本
  await moveNode(page, grId, 480, 300)
  await rightClickNode(grId)
  await page.locator('[data-context-menu-item="rename"]').click()
  await sleep(300)
  rec(g, '右键重命名进入编辑态（§4.1 重命名）', (await page.locator(`[data-node-id="${grId}"] input`).count()) >= 1)
  await page.keyboard.press('Escape') // 取消编辑

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G19 撤销重做键盘 + 撤销条 + Tab 空间导航（M4-0）
// ────────────────────────────────────────────────────────────
async function g19(browser) {
  const g = 'G19 撤销重做与导航'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  await page.goto(BASE, { waitUntil: 'networkidle' })
  await createProject(page)
  await sleep(500)

  // 建 2 个提示词节点，错开位置（顶栏新建落视口中心，必须挪开，见 moveNode 注释）
  await addNodeViaToolbar(page, 'prompt')
  await sleep(400)
  const id1 = await page.locator('[data-node-type="prompt"]').last().getAttribute('data-node-id')
  await moveNode(page, id1, 360, 260)
  await addNodeViaToolbar(page, 'prompt')
  await sleep(400)
  const id2 = await page.locator('[data-node-type="prompt"]').last().getAttribute('data-node-id')
  await moveNode(page, id2, 760, 480)

  const count = () => page.locator('[data-node-type="prompt"]').count()
  rec(g, '建立 2 个提示词节点', (await count()) === 2, `n=${await count()}`)

  // ── 1. Delete 键删除选中 → 撤销条出现 ──
  await page.locator(`[data-node-id="${id1}"]`).click({ position: { x: 30, y: 10 } })
  await sleep(200)
  await page.keyboard.press('Delete')
  await sleep(350)
  rec(g, 'Delete 键删除选中节点', (await count()) === 1, `n=${await count()}`)

  const barShown = await page.locator('[data-undo-bar]').isVisible().catch(() => false)
  rec(g, '删除后弹出撤销条', barShown)
  if (barShown) {
    const barText = await page.locator('[data-undo-bar]').innerText()
    rec(g, '撤销条文案含「已删除节点」', barText.includes('已删除节点'), barText.replace(/\n/g, ' '))
  }

  // ── 2. Ctrl+Z 撤销 → 节点恢复 ──
  await page.keyboard.press('Control+z')
  await sleep(350)
  rec(g, 'Ctrl+Z 撤销恢复被删节点', (await count()) === 2, `n=${await count()}`)

  // ── 3. Ctrl+Shift+Z 重做 → 再次删除 ──
  await page.keyboard.press('Control+Shift+Z')
  await sleep(350)
  rec(g, 'Ctrl+Shift+Z 重做再次删除', (await count()) === 1, `n=${await count()}`)

  // ── 4. 撤销回到 2 节点，清空选中，测 Tab 空间导航 ──
  await page.keyboard.press('Control+z')
  await sleep(350)
  await clickBlankCanvas(page)
  const beforeTab = await count()
  // Tab 进入画布选中首个（按视觉顺序最靠上的节点）；Delete 应只删 1 个
  await page.keyboard.press('Tab')
  await sleep(250)
  await page.keyboard.press('Delete')
  await sleep(350)
  rec(g, 'Tab 选中节点后 Delete 删掉 1 个', (await count()) === beforeTab - 1, `${beforeTab} → ${await count()}`)

  // ── 5. 撤销条「撤销」按钮恢复 ──
  const bar2 = await page.locator('[data-undo-bar]').isVisible().catch(() => false)
  if (bar2) {
    await page.locator('[data-undo-bar] button').first().click()
    await sleep(350)
    rec(g, '撤销条「撤销」按钮恢复节点', (await count()) === beforeTab, `n=${await count()}`)
  } else {
    rec(g, '撤销条「撤销」按钮恢复节点', false, '撤销条未出现')
  }

  await ctx.close()
}

/**
 * G48 Ctrl+C/V 复制粘贴（§4.2「复制与粘贴」/ §4.1 画布空白菜单「粘贴」）—— M6-19
 *
 * 单测覆盖了剪贴板的纯函数（快照、几何归一、id 重映射）与 reducer，但有三件事
 * 只有浏览器里才验得到：
 *   ① **落位在鼠标位置**——纯函数算得再准，「当前光标在哪」这段接线没通也是白搭；
 *   ② **剪贴板是快照**——删掉原件后照样粘得出来（这是它存在的理由，也最易被写成「记一组 id」）；
 *   ③ **文本框内的 Ctrl+C 归浏览器**——节点里常驻输入框，用户在那是想复制自己写的字。
 */
async function g48(browser) {
  const g = 'G48 Ctrl+C/V 复制粘贴'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)

  const ids = () => page.$$eval('[data-node-id]', (els) => els.map((e) => e.getAttribute('data-node-id')))
  const edgeCount = () => page.locator('[data-edge]').count()
  const surfaceBox = await page.locator('[data-canvas-surface]').boundingBox()
  /** 画布右侧空白带：模板节点在左上，创作面板浮在节点下方，日志面板收在底部 */
  const blankAt = (dy) => ({
    x: Math.round(surfaceBox.x + surfaceBox.width - 130),
    y: Math.round(surfaceBox.y + surfaceBox.height / 2 + dy),
  })
  const clickBlank = async (p) => {
    await page.mouse.click(p.x, p.y)
    await sleep(220)
  }
  /** 右键空白，数一下菜单里有没有「粘贴」，然后关掉 */
  const pasteMenuCount = async () => {
    await page.mouse.click(blankAt(-40).x, blankAt(-40).y, { button: 'right' })
    await sleep(260)
    const n = await page.locator('[data-context-menu-item="paste"]').count()
    await page.keyboard.press('Escape')
    await sleep(160)
    return n
  }
  /** 节点框自身的中心（.header 绝对定位到框外，故不能用 boundingBox 的中心） */
  const centerOf = async (id) =>
    page.locator(`[data-node-id="${id}"]`).evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { x: Math.round(r.x + el.offsetWidth / 2), y: Math.round(r.y + el.offsetHeight / 2) }
    })

  const before = await ids()
  rec(g, '模板预置提示词 + 生成两个节点', before.length === 2, `实际 ${before.length}`)

  // ── ① 空剪贴板：菜单不列「粘贴」（列出点了没反应的死项比不列更糟） ──
  rec(g, '空剪贴板时画布菜单不列「粘贴」', (await pasteMenuCount()) === 0, `count=${await pasteMenuCount()}`)

  // ── ② 文本框内 Ctrl+C 归浏览器：此时剪贴板仍为空，粘不出东西才是对的 ──
  await page.locator('[data-node-type="prompt"]').first().click({ position: { x: 60, y: 10 } })
  await sleep(300)
  const ta = page.locator('[data-creation-panel] [data-panel-prompt]').first()
  await ta.click()
  await sleep(200)
  await page.keyboard.press('Control+c')
  await sleep(200)
  const p1 = blankAt(-180)
  await clickBlank(p1)
  await page.mouse.move(p1.x, p1.y)
  await page.keyboard.press('Control+v')
  await sleep(400)
  rec(g, '文本框内 Ctrl+C 不复制节点（归浏览器）', (await ids()).length === 2, `节点数 ${(await ids()).length}`)

  // ── ③ 复制单个节点：菜单亮起 + Ctrl+V 落在光标处 ──
  const promptNode = page.locator(`[data-node-id="${before[0]}"]`)
  await promptNode.click({ position: { x: 60, y: 10 } })
  await sleep(250)
  await page.keyboard.press('Control+c')
  await sleep(220)
  rec(g, '复制后画布菜单出现「粘贴」', (await pasteMenuCount()) === 1)

  await page.mouse.move(p1.x, p1.y)
  await page.keyboard.press('Control+v')
  await sleep(450)
  const after1 = await ids()
  const added1 = after1.filter((id) => !before.includes(id))
  rec(g, 'Ctrl+V 粘出一个新节点', added1.length === 1, `新增 ${added1.length}`)
  if (added1.length === 1) {
    const c = await centerOf(added1[0])
    const off = Math.round(Math.hypot(c.x - p1.x, c.y - p1.y))
    rec(g, '落位在当前鼠标位置（包围盒中心对齐光标）', off <= 14, `偏差 ${off}px：中心(${c.x},${c.y}) 光标(${p1.x},${p1.y})`)
  }
  rec(g, '单节点复制不牵外部连线（§4.2 外部连线不复制）', (await edgeCount()) === 1, `edges=${await edgeCount()}`)

  // ── ④ 整链复制（Shift 加选）：集合**内部**的连线跟着走 ──
  await clickBlank(blankAt(200))
  await page.locator(`[data-node-id="${before[0]}"]`).click({ position: { x: 60, y: 10 } })
  await sleep(200)
  await page
    .locator(`[data-node-id="${before[1]}"]`)
    .click({ position: { x: 60, y: 10 }, modifiers: ['Shift'] })
  await sleep(250)
  await page.keyboard.press('Control+c')
  await sleep(220)
  const n0 = (await ids()).length
  const e0 = await edgeCount()
  const p2 = blankAt(60)
  await page.mouse.move(p2.x, p2.y)
  await page.keyboard.press('Control+v')
  await sleep(450)
  rec(g, '整链复制：两个节点一起粘出来', (await ids()).length === n0 + 2, `${n0} → ${(await ids()).length}`)
  rec(g, '整链复制：集合内连线也复制', (await edgeCount()) === e0 + 1, `${e0} → ${await edgeCount()}`)

  // ── ⑤ 剪贴板是快照：删掉原件后照样粘得出来 ──
  await clickBlank(blankAt(-300))
  await page.locator(`[data-node-id="${before[0]}"]`).click({ position: { x: 60, y: 10 } })
  await sleep(220)
  await page.keyboard.press('Control+c')
  await sleep(220)
  const nBeforeDel = (await ids()).length
  await page.keyboard.press('Delete')
  await sleep(450)
  const nAfterDel = (await ids()).length
  rec(g, '删除原件（连同它的连线）', nAfterDel === nBeforeDel - 1, `${nBeforeDel} → ${nAfterDel}`)
  const p3 = blankAt(-70)
  await page.mouse.move(p3.x, p3.y)
  await page.keyboard.press('Control+v')
  await sleep(450)
  rec(
    g,
    '原件已删仍能粘出（剪贴板存的是快照而非 id）',
    (await ids()).length === nBeforeDel,
    `${nAfterDel} → ${(await ids()).length}（期望回到 ${nBeforeDel}）`,
  )

  await page.screenshot({ path: `${OUT}/61-g48-paste.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors[0] ?? '')
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G56 小地图：左下角导航浮层（节点状态条上方）—— 点 / 拖跳转，方向键平移，Home 复位
// ────────────────────────────────────────────────────────────
async function g56(browser) {
  const g = 'G56 小地图'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)

  const host = page.locator('[data-canvas-minimap]')
  /**
   * ⚠️ **别拿固定等待赌渲染**（2026-10-12 全量第 2 轮实测）：这一组紧跟 G55（连传 3 张大图）跑，
   * 机器还在忙的时候 `sleep(700)` 之后小地图**还没挂上** ⇒ 第一条断言 `count=0` 红，
   * **而紧接着那条"尺寸 200×140"却是绿的** —— 同一组里前后矛盾就说明是"读得太早"，不是产品没画。
   * 改成等元素出现再数（判据一个字没改）。
   */
  await host.first().waitFor({ state: 'attached', timeout: 10000 }).catch(() => {})
  // 模板水合与节点首帧比小地图晚一拍；等节点真正出现再测投影，避免把空图当产品缺陷。
  await page.waitForFunction(() => document.querySelectorAll('[data-node-id]').length >= 2, null, {
    timeout: 10000,
  })
  const hostCount = await host.count()
  rec(g, '画布左下角有小地图', hostCount === 1, `count=${hostCount}`)
  const box = await host.boundingBox()
  const hudBox = await page.locator('[data-flow-hud]').boundingBox()
  rec(
    g,
    '★ 小地图与节点状态条左对齐，并位于状态条上方',
    !!box &&
      !!hudBox &&
      Math.abs(box.x - hudBox.x) < 3 &&
      box.y + box.height <= hudBox.y - 4,
    box && hudBox ? `小地图底=${Math.round(box.y + box.height)} 状态条顶=${Math.round(hudBox.y)}` : 'null',
  )
  rec(
    g,
    '尺寸 200 × 140（§6.4）',
    !!box && Math.abs(box.width - 200) < 2 && Math.abs(box.height - 140) < 2,
    box ? `${Math.round(box.width)}×${Math.round(box.height)}` : 'null',
  )

  /**
   * 同心圆角（用户 2026-09-19「描边不是同一个圆角、有东西被遮住」）：
   *
   * 外框是 10px 圆角 + `overflow:hidden`，视口框此前写死 `rx=2`。当视口比内容大、
   * 视口框铺满整框时，那个近似直角正好顶在外框圆弧上 —— 角上看起来「里面的方框
   * 戳出圆角」。修法是让视口框半径按它到外框的留白算（同心），铺满时必须等于外框
   * 半径。这条断言直接读**计算样式**的 `rx`，不是看截图，故障注入可复现。
   */
  const radii = await page.evaluate(() => {
    const h = document.querySelector('[data-canvas-minimap]')
    const v = h && h.querySelector('[data-minimap-view]')
    return {
      outer: h ? parseFloat(getComputedStyle(h).borderTopLeftRadius) : NaN,
      inner: v ? parseFloat(v.getAttribute('rx')) : NaN,
    }
  })
  rec(
    g,
    '★ 视口框铺满整框时圆角与外框同心（不再是方角戳出圆弧）',
    Number.isFinite(radii.outer) && Number.isFinite(radii.inner) && Math.abs(radii.inner - radii.outer) < 0.5,
    `外框=${radii.outer}px 视口框=${radii.inner}px`,
  )

  // 小地图内部的矩形坐标（相对左上角），不用世界坐标：世界坐标测不出「有没有被裁掉」
  const viewRect = () =>
    page.evaluate(() => {
      const h = document.querySelector('[data-canvas-minimap]')
      const v = h && h.querySelector('[data-minimap-view]')
      if (!v) return null
      const hb = h.getBoundingClientRect()
      const vb = v.getBoundingClientRect()
      return { x: vb.left - hb.left, y: vb.top - hb.top, w: vb.width, h: vb.height }
    })
  const nodeRects = () =>
    page.evaluate(() => {
      const hb = document.querySelector('[data-canvas-minimap]').getBoundingClientRect()
      return [...document.querySelectorAll('[data-minimap-node]')].map((el) => {
        const rb = el.getBoundingClientRect()
        return {
          id: el.getAttribute('data-minimap-node'),
          x: rb.left - hb.left,
          y: rb.top - hb.top,
          w: rb.width,
          h: rb.height,
        }
      })
    })

  const nodeIds = await page.$$eval('[data-node-id]', (els) =>
    els.map((e) => e.getAttribute('data-node-id')).sort(),
  )
  const miniIds = (await nodeRects()).map((r) => r.id).sort()
  rec(
    g,
    '每个顶层节点在小地图上都有矩形（不多不少）',
    miniIds.length > 0 && JSON.stringify(miniIds) === JSON.stringify(nodeIds),
    `minimap=[${miniIds}] nodes=[${nodeIds}]`,
  )

  // 像素：DOM 有 ≠ 屏幕有（连线就是这么漏的）
  const ink0 = box ? await countMinimapInk(page, box) : 0
  rec(g, '★ 节点矩形在画面上真的被绘制（像素采样）', ink0 >= 200, `墨迹像素=${ink0}`)
  /**
   * 故障注入：抹掉填充，墨迹必须塌下去 —— 否则上一条量的根本不是节点矩形。
   *
   * ⚠️ 主题化之后必须改注入手法：点阵颜色已从 SVG `fill` **属性**挪到 CSS 类
   * （Minimap.module.css 的 `.node`），而 **CSS 的优先级高于表现属性**——
   * 再写 `setAttribute('fill','none')` 会被 CSS 盖掉，注入无效、墨迹纹丝不动，
   * 于是「这一条在量节点矩形」的证明变成了假的（实测注入前后都是 10853）。
   * 改为直接改 `style.fill`（内联样式优先级最高，稳稳盖过类选择器）。
   */
  await page.evaluate(() =>
    document.querySelectorAll('[data-minimap-node]').forEach((el) => {
      el.style.fill = 'none'
    }),
  )
  const inkNone = box ? await countMinimapInk(page, box) : -1
  await page.evaluate(() =>
    document.querySelectorAll('[data-minimap-node]').forEach((el) => {
      el.style.fill = ''
    }),
  )
  rec(
    g,
    '★ 像素断言确实在量节点矩形（抹掉填充后塌掉）',
    inkNone >= 0 && inkNone < 50,
    `抹掉后=${inkNone}（注入前 ${ink0}）`,
  )
  await page.screenshot({ path: `${OUT}/71-g56-minimap.png` })

  // 放大若干档：视口框要小于小地图，否则它一直铺满整框、读不出「看的是哪一块」
  await page.mouse.move(640, 400)
  for (let i = 0; i < 3; i += 1) {
    await page.mouse.wheel(0, -300)
    await sleep(150)
  }
  await sleep(300)
  const v1 = await viewRect()
  rec(
    g,
    '放大后视口框小于小地图（能读出「看的是哪一块」）',
    !!v1 && v1.w > 0 && v1.w <= 160 && v1.h <= 120,
    v1 ? `${Math.round(v1.w)}×${Math.round(v1.h)}` : 'null',
  )

  /*
   * 平移画布 → 视口框跟着动。
   *
   * ⚠️ 起点必须落在**空白处**：2026-09-27 起画布右侧多了应用壳侧栏，
   * 而模板节点也随之整体右移，原先写死的 (600,500) 可能正好压在节点上 ——
   * 那样拖的是节点、画布没动，视口框自然「没跟着动」（实测就是这条挂了）。
   * 改为按画布矩形取一个偏右下的空白点。小地图已迁到左下，
   * 左下方不能再当默认平移起点。
   */
  /**
   * ⚠️ 平移起点必须离左侧栏远一点（`+160`，不是 `+40`）。
   *
   * 2026-10-09 探针实测：起点取 `surface.x + 40` 时，向左拖 100px 会把指针送进
   * 侧栏悬停区（收起态侧栏 0–64px）⇒ 悬停展开（推挤 140ms）把画布表面从 1201
   * 挤到 1025，随后点击时它又在回弹路上（实测 1156.9）⇒ `centerViewportOn` 用的是
   * 中间态的宽度，等测量时布局已经落定，视口框中心于是差 6.3px（120 → 126.3）。
   * 这曾被记成「钳制规则与判据冲突」（第 48 批），**那个结论是错的** ——
   * 视口框宽 115.8 时中心可达 [57.9, 142.1]，120 本来就在可达区内。
   */
  const surfaceBox = await page.locator('[data-canvas-surface]').boundingBox()
  const panFrom = { x: surfaceBox.x + surfaceBox.width - 120, y: surfaceBox.y + surfaceBox.height - 80 }
  await page.mouse.move(panFrom.x, panFrom.y)
  await page.mouse.down()
  await page.mouse.move(panFrom.x - 100, panFrom.y - 70, { steps: 8 })
  await page.mouse.up()
  await sleep(300)
  const v2 = await viewRect()
  rec(
    g,
    '平移画布后视口框跟着移动',
    !!v1 && !!v2 && (Math.abs(v2.x - v1.x) > 1 || Math.abs(v2.y - v1.y) > 1),
    v1 && v2 ? `(${Math.round(v1.x)},${Math.round(v1.y)}) → (${Math.round(v2.x)},${Math.round(v2.y)})` : 'null',
  )
  rec(
    g,
    '视口框始终钉在小地图边界内（§6.4）',
    !!v2 && v2.x >= -0.5 && v2.y >= -0.5 && v2.x + v2.w <= 200.5 && v2.y + v2.h <= 140.5,
    v2 ? `x=${Math.round(v2.x)} y=${Math.round(v2.y)} ${Math.round(v2.w)}×${Math.round(v2.h)}` : 'null',
  )

  /**
   * 等画布表面尺寸连续两拍不变再测。
   *
   * 侧栏展开/收起是 140ms 推挤动画，量的过程中容器宽度还在变 —— 那时视口框的
   * 投影基准（容器宽 / zoom）也跟着变，量到的中心是动画的中间值，不是落点算法的结果。
   */
  const waitSurfaceStable = async () => {
    const measure = () =>
      page.evaluate(() => {
        const b = document.querySelector('[data-canvas-surface]').getBoundingClientRect()
        return { w: Math.round(b.width), h: Math.round(b.height) }
      })
    let prev = await measure()
    for (let i = 0; i < 20; i += 1) {
      await sleep(120)
      const cur = await measure()
      if (cur.w === prev.w && cur.h === prev.h) return cur
      prev = cur
    }
    return prev
  }

  // 点哪儿，视口中心就到哪儿：跳完之后视口框中心应当落在点击点
  const at = (px, py) => ({ x: box.x + px, y: box.y + py })
  await waitSurfaceStable()
  const p1 = at(120, 85)
  await page.mouse.click(p1.x, p1.y)
  await waitSurfaceStable()
  const v3 = await viewRect()
  const c3 = v3 ? { x: v3.x + v3.w / 2, y: v3.y + v3.h / 2 } : null
  rec(
    g,
    '★ 点击小地图：视口中心跳到点击处（±3px）',
    !!c3 && Math.abs(c3.x - 120) <= 3 && Math.abs(c3.y - 85) <= 3,
    c3 && v3
      ? `视口框中心=(${c3.x.toFixed(1)},${c3.y.toFixed(1)}) 期望=(120,85) 框=${Math.round(v3.x)},${Math.round(v3.y)} ${Math.round(v3.w)}×${Math.round(v3.h)}`
      : 'null',
  )

  // 拖拽：跟手（未松手就已经在跟），松手落在终点。
  // 注意别指望测到「每一个中间帧」——指针移动走 rAF 合帧，同一帧内的中间位置是**有意**丢掉的
  const p2 = at(70, 50)
  const pMid = at(100, 71)
  await page.mouse.move(p1.x, p1.y)
  await page.mouse.down()
  await page.mouse.move(pMid.x, pMid.y)
  await sleep(150)
  const vMid = await viewRect()
  const cMid = vMid ? { x: vMid.x + vMid.w / 2, y: vMid.y + vMid.h / 2 } : null
  rec(
    g,
    '★ 拖拽小地图：未松手时视口已跟到中途点（±3px，且与终点不同）',
    !!cMid &&
      Math.abs(cMid.x - 100) <= 3 &&
      Math.abs(cMid.y - 71) <= 3 &&
      (Math.abs(cMid.x - 70) > 3 || Math.abs(cMid.y - 50) > 3),
    cMid ? `视口框中心=(${cMid.x.toFixed(1)},${cMid.y.toFixed(1)}) 期望=(100,71)` : 'null',
  )
  await page.mouse.move(p2.x, p2.y)
  await sleep(150)
  await page.mouse.up()
  await sleep(250)
  const v4 = await viewRect()
  const c4 = v4 ? { x: v4.x + v4.w / 2, y: v4.y + v4.h / 2 } : null
  rec(
    g,
    '★ 松手后视口中心落在终点（±3px）',
    !!c4 && Math.abs(c4.x - 70) <= 3 && Math.abs(c4.y - 50) <= 3,
    c4 ? `视口框中心=(${c4.x.toFixed(1)},${c4.y.toFixed(1)}) 期望=(70,50)` : 'null',
  )

  // 键盘导航：方向键平移、Home 复位（焦点在小地图内时，画布那套导航必须让位）
  await host.focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await sleep(300)
  const v5 = await viewRect()
  rec(
    g,
    '★ 键盘：方向键平移视口（焦点在小地图内）',
    !!v4 && !!v5 && v5.x - v4.x > 5,
    v4 && v5 ? `x ${Math.round(v4.x)} → ${Math.round(v5.x)}` : 'null',
  )

  await page.keyboard.press('Home')
  await sleep(300)
  const v6 = await viewRect()
  const rects = await nodeRects()
  const outside = v6
    ? rects.filter(
        (r) =>
          r.x < v6.x - 0.5 ||
          r.y < v6.y - 0.5 ||
          r.x + r.w > v6.x + v6.w + 0.5 ||
          r.y + r.h > v6.y + v6.h + 0.5,
      )
    : rects
  rec(
    g,
    '★ 键盘：Home 复位视图（全部节点回到视野内）',
    !!v6 && rects.length > 0 && outside.length === 0,
    `框外节点=${outside.length}/${rects.length}`,
  )

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G57 缩放锁比（§6.16）+ 同心圆角（§3.2）
// ────────────────────────────────────────────────────────────
async function g57(browser) {
  const g = 'G57 缩放锁比与同心圆角'
  const ctx = await newCtx(browser, { viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)

  const ids = () => page.$$eval('[data-node-id]', (els) => els.map((e) => e.getAttribute('data-node-id')))
  const addNode = async (t) => {
    const before = await ids()
    await page.locator('[data-toolbar-add]').click()
    await page.locator(`[data-toolbar-menu-item="${t}"]`).click()
    await sleep(350)
    return (await ids()).find((i) => !before.includes(i))
  }
  const boxOf = (id) => page.locator(`[data-node-id="${id}"]`).boundingBox()

  /** 拖右下缩放手柄（zoom=1：屏幕位移=世界位移），返回松手瞬间与 400ms 后两拍尺寸 */
  const dragResize = async (id, dx, dy) => {
    /*
     * 右下那一角：容器有**四只**手柄（用户 2026-10-06 第 13 批第 5 条），
     * 这里按"哪一角"取，别用 `[class*="resizeHandle"]`（那会命中四只 ⇒ 严格模式报错）。
     */
    const h = await page.locator(`[data-node-id="${id}"] [data-node-resize-corner="se"]`).boundingBox()
    if (!h) throw new Error('resize handle 不可见')
    const sx = h.x + h.width / 2
    const sy = h.y + h.height / 2
    await page.mouse.move(sx, sy)
    await page.mouse.down()
    await page.mouse.move(sx + dx, sy + dy, { steps: 12 })
    await page.mouse.up()
    const just = await boxOf(id)
    await sleep(400)
    return { just, settled: await boxOf(id) }
  }
  /**
   * 打组造一个组（分组**不再能"新建"**：用户 2026-10-06 第 13 批第 5 条撤掉了那个入口，
   * 只保留"选一批节点 → 打组"这一条路）。选两个既有节点 → 多选工具栏「打组」。
   */
  const makeGroup = async () => {
    await page.keyboard.press('Escape')
    await sleep(250)
    const all = await ids()
    await page.locator(`[data-node-id="${all[0]}"]`).click({ position: { x: 20, y: 20 } })
    await sleep(250)
    await page.keyboard.down('Shift')
    await page.locator(`[data-node-id="${all[1]}"]`).click({ position: { x: 20, y: 20 } })
    await page.keyboard.up('Shift')
    await sleep(350)
    await page.locator('[data-multi-action="group"]').click()
    await sleep(600)
    return page.locator('[data-node-type="group"]').first().getAttribute('data-node-id')
  }
  const ratioOk = (box, want) => Math.abs(box.width / box.height - want) < 0.01
  const noRebound = (a, b) => Math.abs(a.width - b.width) <= 0.6 && Math.abs(a.height - b.height) <= 0.6

  /*
   * 分组 / 批量：**自由缩放 + 位置不动**（2026-10-06 第 13 批第 7 条）。
   *
   * 这两条以前锁的是"5:4 固定比例"（§6.16）。那个口径把容器撑成 5:4、内容挂在左上角，
   * 用户报「批量节点没有自适应，下方空出很多位置」；现在容器**贴住内容**
   * （内容 + 四边等距 20px，见 `packContainer.ts`），比例不再锁。
   *
   * 更要紧的是**位置**：缩放手柄算出的矩形 x/y 曾经恒为 0（调用方把坐标归零交给
   * NodeFrame 用的），于是每次缩放都把节点**写回世界原点** —— 用户说的「缩放的时候
   * 会位移」就是它。当时所有断言都只看尺寸，所以它一直是绿的。
   */
  const groupId = await makeGroup()
  let id = groupId
  const g0 = await boxOf(id)
  let r = await dragResize(id, 80, 10)
  rec(
    g,
    '★★ 缩放不位移（#319：手柄的矩形曾把节点写回世界原点）',
    !!g0 && !!r.settled && Math.abs(r.settled.x - g0.x) <= 1 && Math.abs(r.settled.y - g0.y) <= 1,
    g0 && r.settled
      ? `左上 (${g0.x.toFixed(0)},${g0.y.toFixed(0)}) → (${r.settled.x.toFixed(0)},${r.settled.y.toFixed(0)})；尺寸 ${g0.width.toFixed(0)}×${g0.height.toFixed(0)} → ${r.settled.width.toFixed(0)}×${r.settled.height.toFixed(0)}`
      : 'null',
  )
  rec(
    g,
    '★ 分组自由缩放：两轴各跟各的（不再锁 5:4）',
    !!g0 && !!r.settled && Math.abs(r.settled.width - (g0.width + 80)) <= 2 && Math.abs(r.settled.height - (g0.height + 10)) <= 2,
    g0 && r.settled ? `${g0.width.toFixed(0)}×${g0.height.toFixed(0)} → ${r.settled.width.toFixed(0)}×${r.settled.height.toFixed(0)}` : 'null',
  )
  rec(
    g,
    '★ 松手不回弹（end 曾回传起手矩形 → 松手即弹回原尺寸）',
    !!r.just && !!r.settled && noRebound(r.just, r.settled),
    r.just && r.settled ? `${r.just.width.toFixed(0)}×${r.just.height.toFixed(0)} → ${r.settled.width.toFixed(0)}×${r.settled.height.toFixed(0)}` : 'null',
  )
  const g1 = await boxOf(id)
  r = await dragResize(id, 10, 80)
  rec(
    g,
    '分组纵向拖动同样自由（宽只跟 10、高跟 80）',
    !!g1 && !!r.settled && Math.abs(r.settled.height - (g1.height + 80)) <= 2 && Math.abs(r.settled.width - (g1.width + 10)) <= 2,
    g1 && r.settled ? `${g1.width.toFixed(0)}×${g1.height.toFixed(0)} → ${r.settled.width.toFixed(0)}×${r.settled.height.toFixed(0)}` : 'null',
  )

  // 'current'：对比节点锁按下瞬间的比例
  id = await addNode('compare')
  const c0 = await boxOf(id)
  r = await dragResize(id, 70, 5)
  rec(
    g,
    '对比节点保持按下时比例（lockAspect=current）',
    !!c0 && !!r.settled && ratioOk(r.settled, c0.width / c0.height),
    c0 && r.settled ? `${(c0.width / c0.height).toFixed(3)} → ${(r.settled.width / r.settled.height).toFixed(3)}` : 'null',
  )

  // 自由：提示词 / 空态生成节点两轴各改各的
  id = await addNode('prompt')
  const p0 = await boxOf(id)
  r = await dragResize(id, 80, 10)
  rec(
    g,
    '提示词节点自由缩放（宽高独立）',
    !!p0 && !!r.settled && Math.abs(r.settled.width - p0.width - 80) < 2 && Math.abs(r.settled.height - p0.height - 10) < 2,
    p0 && r.settled ? `${p0.width.toFixed(0)}×${p0.height.toFixed(0)} → ${r.settled.width.toFixed(0)}×${r.settled.height.toFixed(0)}` : 'null',
  )
  id = await addNode('generation')
  const n0 = await boxOf(id)
  r = await dragResize(id, 60, 40)
  rec(
    g,
    '空态生成节点自由缩放',
    !!n0 && !!r.settled && Math.abs(r.settled.width - n0.width - 60) < 2 && Math.abs(r.settled.height - n0.height - 40) < 2,
    n0 && r.settled ? `${n0.width.toFixed(0)}×${n0.height.toFixed(0)} → ${r.settled.width.toFixed(0)}×${r.settled.height.toFixed(0)}` : 'null',
  )

  // 同心圆角：内层半径 = 外框 14px − 几何内缩（§3.2；此前沿用 10px，角上有两条弧）
  const radiusOf = (id, sel) =>
    page.evaluate(
      ({ id, sel }) => {
        const root = document.querySelector(`[data-node-id="${id}"]`)
        const el = sel === ':root' ? root : root && root.querySelector(sel)
        return el ? getComputedStyle(el).borderTopLeftRadius : null
      },
      { id, sel },
    )
  // 半径断言复用同一个组（分组不再能新建）
  id = groupId
  /**
   * ⚠️ 组的圆角**搬到背景板上了**（用户 2026-10-06 第 14 批第 1 条：底色要画在**连线之下**，
   * 所以底色从分组节点挪去了 `FlowGroupBoardLayer`）。分组节点本体从此是透明的 ——
   * 读它的 `[data-container-body]` 得到 0px 是**对的**（那层已经不画圆角了），
   * 圆角在背景板元素上。
   */
  const groupRadius = await page.evaluate((gid) => {
    const el = document.querySelector(`[data-group-board="${gid}"]`)
    return el ? getComputedStyle(el).borderTopLeftRadius : null
  }, groupId)
  rec(g, '分组背景板圆角 14px（--radius-node）', groupRadius === '14px', String(groupRadius))
  id = await addNode('compare')
  rec(g, '对比节点舞台圆角 7px（14 − 1px 描边 − 6px 内边距）', (await radiusOf(id, '[class*="stage"]')) === '7px', await radiusOf(id, '[class*="stage"]'))
  id = await addNode('generation')
  rec(g, '生成节点素材容器圆角 13px', (await radiusOf(id, '[class*="media"]')) === '13px', await radiusOf(id, '[class*="media"]'))

  await page.screenshot({ path: `${OUT}/72-g57-resize-lock.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G58 节点跟随功能栏（用户 2026-09-16 需求）：
// 单选出现、锚在节点上方且水平居中、缩放只改位置不改尺寸、
// 拖动时跟随（不消失）、多选隐藏、删除按钮真的删掉节点
// ────────────────────────────────────────────────────────────
async function g58(browser) {
  const g = 'G58 节点跟随栏'
  const evidenceSuffix = `${process.env.SMOKE_DARK === '1' ? 'dark' : 'light'}-${process.env.SMOKE_VIEWPORT === '1024' ? '1024x700' : '1440x900'}`
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(800)

  const bar = page.locator('[data-node-follow-bar]')
  rec(g, '未选中时没有跟随栏', (await bar.count()) === 0, `count=${await bar.count()}`)

  // 1) 单选生成节点 → 栏出现在节点上方、水平居中
  const gen = page.locator('[data-node-type="generation"]').first()
  const n0 = await gen.boundingBox()
  await gen.click({
    position: {
      x: Math.max(8, Math.min(40, n0.width / 2 - 30)),
      /*
       * 顶部已无遮挡物（画布顶栏按 §6.2 去除），取 16px 边距即可。
       * 原先这里要「落在顶栏下沿之下」，那次查询现在恒返回 0。
       */
      y: Math.min(Math.max(16, 16), n0.height - 14),
    },
  })
  await sleep(300)
  rec(g, '单选生成节点出现跟随栏', (await bar.count()) === 1, `count=${await bar.count()}`)
  const b0 = await bar.boundingBox()
  // 翻转语义已移除（用户 2026-09-17）：栏恒在节点上方，改用真实几何断言
  rec(g, '默认挂在节点上方', b0.y + b0.height <= n0.y + 2, `bar底=${Math.round(b0.y + b0.height)} node顶=${Math.round(n0.y)}`)
  const nodeCenter0 = n0.x + n0.width / 2
  const barCenter0 = b0.x + b0.width / 2
  rec(g, '水平中心与节点对齐', Math.abs(barCenter0 - nodeCenter0) < 2, `Δ=${(barCenter0 - nodeCenter0).toFixed(2)}`)
  rec(g, '栏在节点顶边之上（不压节点）', b0.y + b0.height <= n0.y + 2, `bar底=${(b0.y + b0.height).toFixed(1)} node顶=${n0.y.toFixed(1)}`)
  const actions = await page
    .locator('[data-follow-action]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-follow-action')))
  rec(g, '动作齐全（生成/重命名/复制/删除/关闭）', ['run', 'rename', 'duplicate', 'delete', 'close'].every((a) => actions.includes(a)), actions.join(','))
  /**
   * 图标必须是**内联 SVG**（用户 2026-09-30：「节点功能栏的图标我不要符号，我要真正的矢量图」）。
   * 判据落在图标位那一格：里面有且只有一个 `svg`、且**没有文本** —— 塞回 `▶ ✎ ⧉`
   * 这类字形就会当场变红（字形的问题不是好看，而是落点由用户机器上的字体决定）。
   */
  const iconAudit = await page.locator('[data-follow-action]').evaluateAll((els) =>
    els.map((e) => {
      const icon = e.firstElementChild
      return {
        action: e.getAttribute('data-follow-action'),
        svg: icon ? icon.querySelectorAll('svg').length : 0,
        text: (icon?.textContent ?? '').trim(),
      }
    }),
  )
  rec(
    g,
    '★★ 功能栏图标全是内联 SVG（图标位里没有文本字形）',
    iconAudit.length > 0 && iconAudit.every((x) => x.svg === 1 && x.text === ''),
    JSON.stringify(iconAudit),
  )
  /**
   * 栏下方不再挂装饰小三角（用户 2026-09-30：「我不想要功能栏下方的小三角」）。
   * 判据是**几何**：栏内所有非零尺寸子元素都不越出栏的底边 —— 再挂一个小三角就会越界。
   */
  const barOverflowBottom = await bar.evaluate((el) => {
    const b = el.getBoundingClientRect()
    let worst = 0
    for (const kid of el.querySelectorAll('*')) {
      const r = kid.getBoundingClientRect()
      if (r.width === 0 || r.height === 0) continue
      worst = Math.max(worst, r.bottom - b.bottom)
    }
    return worst
  })
  rec(
    g,
    '★★ 功能栏下方没有伸出的小三角（子元素不越出底边）',
    barOverflowBottom <= 0.5,
    `越出 ${barOverflowBottom.toFixed(1)}px`,
  )
  /**
   * ★★ 图标与文字**贴住**（用户 2026-09-30 第 2 轮：「功能栏上图标和名称靠的太远了」）。
   *
   * 旧版图标位是个 26px 的格子，而图标墨迹只有 16px ⇒ 左右各 5px 死区，
   * 视觉上「图标↔文字」被顶到 9px（比文字到右边缘还宽）。判据两条：
   * 图标位宽度 == 图标宽度；图标右边缘到文字左边缘 ≤ 6px。
   */
  const spacingAudit = await page.locator('[data-follow-action]').evaluateAll((els) =>
    els.map((b) => {
      const glyph = b.firstElementChild
      const label = b.lastElementChild
      const g = glyph.getBoundingClientRect()
      const s = glyph.querySelector('svg').getBoundingClientRect()
      const l = label.getBoundingClientRect()
      return {
        action: b.getAttribute('data-follow-action'),
        slot: +g.width.toFixed(1),
        icon: +s.width.toFixed(1),
        gap: +(l.left - g.right).toFixed(1),
      }
    }),
  )
  rec(
    g,
    '★★ 图标位贴住图标、到文字 ≤6px（不再浮在 26px 格子里）',
    spacingAudit.length > 0 && spacingAudit.every((x) => Math.abs(x.slot - x.icon) <= 0.5 && x.gap <= 6),
    JSON.stringify(spacingAudit),
  )
  /*
   * 中文**常驻**（用户 2026-09-17）：不 hover 时中文就得看得见，
   * 且 hover 前后按钮宽度不变（中文藏起来再展开会让整条栏抖一下）。
   * 这条断言锁住的是「中文不依赖 hover」，也锁住「宽度不跳」。
   */
  const labelOf = async (action) => {
    const el = page.locator(`[data-follow-label="${action}"]`)
    if ((await el.count()) === 0) return null
    return await el.evaluate((e) => {
      const cs = getComputedStyle(e)
      return {
        text: e.textContent?.trim() ?? '',
        visible: cs.opacity !== '0' && cs.maxWidth !== '0px' && e.getBoundingClientRect().width > 0,
      }
    })
  }
  const renameLabel = await labelOf('rename')
  rec(g, '★ 中文常驻可见（不 hover 也在）', !!renameLabel?.visible && renameLabel.text === '重命名', JSON.stringify(renameLabel))
  const wIdle = (await page.locator('[data-follow-action="rename"]').boundingBox()).width
  const rb0 = await page.locator('[data-follow-action="rename"]').boundingBox()
  await page.mouse.move(rb0.x + rb0.width / 2, rb0.y + rb0.height / 2)
  await sleep(300)
  const rb1 = await page.locator('[data-follow-action="rename"]').boundingBox()
  rec(g, 'hover 只变色不变宽（中文常驻 ⇒ 宽度稳定）', Math.abs(rb1.width - wIdle) < 1, `${Math.round(wIdle)} → ${Math.round(rb1.width)}`)
  const hovered = await page
    .locator('[data-follow-action="rename"]')
    .evaluate((e) => getComputedStyle(e).backgroundColor)
  /*
   * 判据改成**读令牌**，不写死十六进制。
   * 2026-09-27 定色把 `--bg-hover` 由 #f0f0ee 改成 #e2e2e2，
   * 原先写死的 `rgb(240, 240, 238)` 立刻变红 —— 那是配色改了，不是 hover 坏了。
   * 断言关心的是「hover 用的是 hover 令牌且带底色」，那就拿令牌来比：
   * `--bg-hover` 换值时断言跟着走，而「hover 没变色」这一类真回归照样抓得住。
   */
  const hoverToken = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--bg-hover').trim(),
  )
  const hoverTokenRgb = await page.evaluate((hex) => {
    const c = document.createElement('canvas')
    c.width = c.height = 1
    const ctx = c.getContext('2d')
    ctx.fillStyle = hex
    ctx.fillRect(0, 0, 1, 1)
    return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)).join(', ')
  }, hoverToken)
  rec(
    g,
    'hover 变实色块（= --bg-hover 令牌，与创作面板参数 chip 同款）',
    hovered === `rgb(${hoverTokenRgb})` && hovered !== 'rgba(0, 0, 0, 0)',
    `${hovered} vs --bg-hover ${hoverToken}`,
  )
  await page.mouse.move(640, 700)
  await sleep(200)
  await page.screenshot({ path: `${OUT}/73-g58-follow-bar.png` })

  // 2) 缩放：位置跟着变，栏自身高度不变（§6.8 缩放独立性）
  const h0 = b0.height
  await page.mouse.move(640, 400)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, 300)
  await page.keyboard.up('Control')
  await sleep(400)
  const b1 = await bar.boundingBox()
  const n1 = await gen.boundingBox()
  rec(g, '缩放后栏高不变（尺寸不随画布缩放）', Math.abs(b1.height - h0) < 1, `${h0} → ${b1.height}`)
  const barCenter1 = b1.x + b1.width / 2
  const nodeCenter1 = n1.x + n1.width / 2
  rec(g, '缩放后仍与节点水平居中对齐', Math.abs(barCenter1 - nodeCenter1) < 2, `Δ=${(barCenter1 - nodeCenter1).toFixed(2)}`)
  await page.screenshot({ path: `${OUT}/73-g58-follow-bar-zoom.png` })

  /*
   * 3) 拖动节点：与创作面板**同一套规则**（用户 2026-09-17）
   *   §6.15：拖动中立即隐藏；真实位移的拖动松手后保持隐藏，直到下一次显式选中。
   * 断言「创作面板也一起隐藏」：两者同源（都读 dragging / panelDismissed），
   * 若哪天只有一个隐藏，用户会看到「面板没了但按钮条还在」的割裂感。
   */
  const creationPanel = page.locator('[data-creation-panel]')
  const sourceNode = page.locator('[data-node-type="prompt"]').first()
  const sourceId = await sourceNode.getAttribute('data-node-id')
  const genId = await gen.getAttribute('data-node-id')
  await sourceNode.click({ position: { x: 30, y: 30 } })
  await sleep(250)
  const edgePathSelector = `path[data-edge][data-edge-source="${sourceId}"][data-edge-target="${genId}"]`
  const edgeBeforeDrag = await page.locator(edgePathSelector).getAttribute('d')
  const grab = { x: Math.round(n1.x + 14), y: Math.round(n1.y + n1.height - 14) }
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  await page.mouse.move(grab.x + 80, grab.y + 30, { steps: 10 })
  await sleep(200)
  const edgeDuringDrag = await page.locator(edgePathSelector).getAttribute('d')
  rec(g, '★ 拖动中跟随栏隐藏（与创作面板同款）', (await bar.count()) === 0, `count=${await bar.count()}`)
  rec(g, '拖动中创作面板也隐藏（两者同源）', (await creationPanel.count()) === 0, `count=${await creationPanel.count()}`)
  rec(
    g,
    '★★ 选中上游后拖动下游，连接线路径同帧更新',
    !!edgeBeforeDrag && !!edgeDuringDrag && edgeBeforeDrag !== edgeDuringDrag,
    `before=${edgeBeforeDrag?.slice(0, 36) ?? '无'} during=${edgeDuringDrag?.slice(0, 36) ?? '无'}`,
  )
  await page.screenshot({ path: `${OUT}/1194-edge-follow-${evidenceSuffix}.png` })
  await page.mouse.up()
  await sleep(300)
  rec(g, '★ 拖动结束后仍不显示（等下一次显式选中）', (await bar.count()) === 0, `count=${await bar.count()}`)
  rec(g, '拖动结束后创作面板也不显示', (await creationPanel.count()) === 0, `count=${await creationPanel.count()}`)
  await page.screenshot({ path: `${OUT}/73-g58-follow-bar-drag.png` })

  // 拖后首次点击另一个节点：旧节点浮层不得借 pointerdown 复活一帧
  const draggedId = genId
  const otherNode = sourceNode
  const otherId = sourceId
  rec(g, '拖动后存在另一个可点击的节点', !!draggedId && !!otherId && draggedId !== otherId, `${draggedId} → ${otherId}`)
  await page.evaluate(() => {
    window.__g58CrossNodeSamples = []
    window.__g58StopCrossNodeSampling = false
    const sample = () => {
      if (window.__g58StopCrossNodeSampling) return
      window.__g58CrossNodeSamples.push({
        bar: document.querySelector('[data-node-follow-bar]')?.getAttribute('data-node-follow-bar') ?? null,
        panel: document.querySelector('[data-panel-anchor]')?.getAttribute('data-panel-anchor') ?? null,
      })
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
  const otherBox = await otherNode.boundingBox()
  const otherClick = {
    x: otherBox.x + Math.max(8, Math.min(48, otherBox.width / 2)),
    y: otherBox.y + Math.max(8, Math.min(32, otherBox.height / 2)),
  }
  await page.mouse.move(otherClick.x, otherClick.y)
  await page.mouse.down()
  await sleep(120)
  const duringCrossNodeDown = await page.evaluate(() => ({
    bar: document.querySelector('[data-node-follow-bar]')?.getAttribute('data-node-follow-bar') ?? null,
    panel: document.querySelector('[data-panel-anchor]')?.getAttribute('data-panel-anchor') ?? null,
  }))
  rec(
    g,
    '★ 跨节点按住期间旧浮层保持隐藏',
    duringCrossNodeDown.bar !== draggedId && duringCrossNodeDown.panel !== draggedId,
    JSON.stringify(duringCrossNodeDown),
  )
  await page.screenshot({ path: `${OUT}/73-g58-cross-node-down-${evidenceSuffix}.png` })
  await page.mouse.up()
  await sleep(500)
  const crossNodeTrace = await page.evaluate(() => {
    window.__g58StopCrossNodeSampling = true
    return {
      samples: window.__g58CrossNodeSamples ?? [],
      finalBar: document.querySelector('[data-node-follow-bar]')?.getAttribute('data-node-follow-bar') ?? null,
      finalPanel: document.querySelector('[data-panel-anchor]')?.getAttribute('data-panel-anchor') ?? null,
    }
  })
  const oldOverlaySamples = crossNodeTrace.samples.filter(
    (sample) => sample.bar === draggedId || sample.panel === draggedId,
  )
  rec(
    g,
    '★★ 拖动后点击另一个节点，旧节点浮层不会先闪出',
    oldOverlaySamples.length === 0,
    JSON.stringify({
      oldOverlaySampleCount: oldOverlaySamples.length,
      oldOverlaySampleHead: oldOverlaySamples.slice(0, 4),
    }),
  )
  rec(
    g,
    '★ 跨节点点击结束后，功能栏与创作面板指向新节点',
    crossNodeTrace.finalBar === otherId && crossNodeTrace.finalPanel === otherId,
    JSON.stringify({ finalBar: crossNodeTrace.finalBar, finalPanel: crossNodeTrace.finalPanel }),
  )
  await page.screenshot({ path: `${OUT}/73-g58-cross-node-final-${evidenceSuffix}.png` })
  await page.keyboard.press('Escape')
  await sleep(240)

  // 再次点击节点 → 两者一起回来
  const nAgain = await gen.boundingBox()
  const clickPosAgain = { x: 14, y: Math.max(16, nAgain.height - 14) }
  await gen.click({ position: clickPosAgain })
  await sleep(400)
  rec(g, '★ 再次点击后跟随栏回来', (await bar.count()) === 1, `count=${await bar.count()}`)
  rec(g, '再次点击后创作面板也回来', (await creationPanel.count()) === 1, `count=${await creationPanel.count()}`)

  // 原地单击（无位移）不算拖动 → 栏照常出现
  const nTap = await gen.boundingBox()
  await gen.click({ position: { x: 14, y: Math.max(16, nTap.height - 14) } })
  await sleep(300)
  rec(g, '原地单击（无位移）不算拖动，栏照常出现', (await bar.count()) === 1, `count=${await bar.count()}`)

  // 3.5) ★ 节点拖到画布**顶端**时栏**不翻到下方**（用户 2026-09-17）
  const nTop = await gen.boundingBox()
  const gTop = { x: Math.round(nTop.x + 14), y: Math.round(nTop.y + nTop.height - 14) }
  /*
   * 只拖到「画布顶端之下一点」：拖出可视区后节点点不中，后续断言会全部落空。
   *
   * 这个值曾经跟着**画布顶部悬浮栏**的下沿走（先写死 70，后来顶栏放大到 112
   * 又改成运行时量）。那个顶栏已按 §6.2 整体去除，画布顶部不再有遮挡物，
   * 于是取一个小的固定边距即可 —— 目的只剩「别拖出可视区」。
   */
  const TOP_SAFE = 16
  await page.mouse.move(gTop.x, gTop.y)
  await page.mouse.down()
  await page.mouse.move(gTop.x, TOP_SAFE, { steps: 14 })
  await page.mouse.up()
  await sleep(400)
  // 拖动会隐藏跟随栏（新规则）→ 先重新点选让它出现，再量位置
  rec(g, '拖到顶端后跟随栏处于隐藏态（等再次点击）', (await bar.count()) === 0, `count=${await bar.count()}`)
  /*
   * 跟随栏浮在节点**上方**，会挡住节点上半部分 → 从下半部分点选。
   *
   * ⚠️ 2026-10-09 修：这一步原来是 `y: Math.max(10, height - 20)`，而节点此时被拖到了
   * **顶端之外**（实测 rect.y = -128）。按节点自身高度算出来的落点换算到屏幕是 y = 10，
   * 而工作区从 y = 15 起 —— 那一下**点进了壳层的 15px 留白里**，永远点不到，
   * Playwright 只能一直重试到超时（报「被某元素拦截」，指不到真正原因）。
   *
   * 修法是按**屏幕可见范围**夹一次：优先落节点下半部，但绝不越出工作区上沿。
   * 这不是放宽断言 —— "节点顶到顶端时跟随栏仍在其上方"那条判据一点没动。
   */
  const nAfter0 = await gen.boundingBox()
  const surfaceBoxTop = 15 // 壳层留白（--shell-gap）；工作区从这条线往下
  const lowerHalfY = Math.min(nAfter0.height - 20, nAfter0.height - 8)
  const safeY = Math.max(surfaceBoxTop + 4 - nAfter0.y, lowerHalfY)
  await gen.click({ position: { x: 14, y: safeY } })
  await sleep(400)
  const bTop = await bar.boundingBox().catch(() => null)
  const nAfter = await gen.boundingBox()
  rec(
    g,
    '★ 节点顶到画布顶端时栏仍在其上方（不自动翻下）',
    !!bTop && bTop.y + bTop.height <= nAfter.y + 2,
    bTop ? `bar底=${Math.round(bTop.y + bTop.height)} node顶=${Math.round(nAfter.y)}` : 'bar=null',
  )
  await page.screenshot({ path: `${OUT}/73-g58-follow-bar-top.png` })
  // 把节点拖回画布可视区：拖到顶端后它有一部分在画布外，后续点击会落空
  const nBack = await gen.boundingBox()
  const gBack = { x: Math.round(nBack.x + 14), y: Math.max(8, Math.round(nBack.y + nBack.height - 14)) }
  await page.mouse.move(gBack.x, gBack.y)
  await page.mouse.down()
  await page.mouse.move(gBack.x, gBack.y + 320, { steps: 14 })
  await page.mouse.up()
  await sleep(400)

  // 4) 多选 → 隐藏（这一栏属于谁有歧义）。
  //    用跟随栏自己的「复制」造出第二个节点（它带 24px 偏移，不会与原件重叠），
  //    再 Shift + 点击原件加选（§6.15：Shift + 按下 = 增减选中）。
  await page.locator('[data-node-type="generation"]').first().click({ position: { x: 20, y: 60 } })
  await sleep(300)
  const idsBeforeDup = await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  await page.locator('[data-follow-action="duplicate"]').click()
  await sleep(500)
  const genCount2 = await page.locator('[data-node-type="generation"]').count()
  rec(g, '跟随栏「复制」真的多出一个节点', genCount2 === 2, `count=${genCount2}`)
  /**
   * ★★ **副本不许压在别的节点上**（用户 2026-10-05 第 3 批：「创建副本……不要遮住
   * 画布上的节点，当前复制节点是遮住了的」）。
   *
   * 判据是**几何**：把副本与画布上其余每个节点的屏幕矩形求交集，总面积必须是 0。
   * 改前写死 `+24/+24` —— 240×240 的生成节点会重叠 216×216 = **46656 px²**，
   * 用户看到的就是「点完复制好像什么都没发生」。
   */
  const dupId = (
    await page.locator('[data-node-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  ).find((id) => !idsBeforeDup.includes(id))
  const dupOverlap = await page.evaluate((id) => {
    const el = document.querySelector(`[data-node-id="${id}"]`)
    const r = el?.getBoundingClientRect()
    if (!r) return null
    let area = 0
    for (const other of document.querySelectorAll('[data-node-id]')) {
      if (other.getAttribute('data-node-id') === id) continue
      const o = other.getBoundingClientRect()
      const w = Math.max(0, Math.min(r.right, o.right) - Math.max(r.left, o.left))
      const h = Math.max(0, Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top))
      area += w * h
    }
    return Math.round(area)
  }, dupId)
  rec(g, '★★ 副本不覆盖画布上任何节点（重叠面积 = 0）', dupOverlap === 0, `重叠=${dupOverlap}px²`)
  const copyBox = await page.locator('[data-node-type="generation"]').nth(1).boundingBox()
  await page.keyboard.down('Shift')
  await page.locator('[data-node-type="generation"]').nth(1).click({ position: { x: 20, y: Math.min(60, copyBox.height - 14) } })
  await page.keyboard.up('Shift')
  await sleep(400)
  const selectedFrames = await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.filter((e) => e.className.includes('selected')).length)
  rec(g, 'Shift+点击加选成多选', selectedFrames >= 2, `selected=${selectedFrames}`)
  rec(g, '多选时隐藏跟随栏', (await bar.count()) === 0, `count=${await bar.count()}`)

  // 5) 删除按钮：真的删掉节点，且撤销可恢复
  const before = await page.locator('[data-node-type="generation"]').count()
  // 先把两个节点**拉开**：复制体只偏 24px、与原件重叠 216px，
  // 重叠区里点击一律命中上层节点（探针实测：点了但选中态不变）。
  // 取消多选 → 单选复制体 → 拖到空白处 → 再单选它，才是一个能稳定点中的目标。
  // Esc = 取消选中（画布既定键位）；左下角压着小地图，「点空白」在那儿清不掉选中
  await page.keyboard.press('Escape')
  await sleep(300)
  rec(g, 'Esc 取消选中后跟随栏消失', (await bar.count()) === 0, `count=${await bar.count()}`)
  const victim = page.locator('[data-node-type="generation"]').nth(1)
  const vb = await victim.boundingBox()
  await victim.click({ position: { x: 14, y: Math.max(16, vb.height - 14) } })
  await sleep(300)
  const grab2 = { x: Math.round(vb.x + 14), y: Math.round(vb.y + vb.height - 14) }
  await page.mouse.move(grab2.x, grab2.y)
  await page.mouse.down()
  await page.mouse.move(grab2.x - 260, grab2.y + 160, { steps: 12 })
  await page.mouse.up()
  await sleep(400)
  const vb2 = await page.locator('[data-node-type="generation"]').nth(1).boundingBox()
  await page.locator('[data-node-type="generation"]').nth(1).click({ position: { x: 14, y: Math.max(16, vb2.height - 14) } })
  await sleep(300)
  rec(g, '重新单选后跟随栏回来', (await bar.count()) === 1, `count=${await bar.count()}`)
  await page.locator('[data-follow-action="delete"]').click()
  await sleep(400)
  const after = await page.locator('[data-node-type="generation"]').count()
  rec(g, '跟随栏「删除」真的删掉节点', after === before - 1, `${before} → ${after}`)
  await page.keyboard.press('Control+z')
  await sleep(400)
  rec(
    g,
    '删除可撤销（节点回来）',
    (await page.locator('[data-node-type="generation"]').count()) === before,
    `count=${await page.locator('[data-node-type="generation"]').count()}`,
  )

  /**
   * ★★ **Ctrl / Cmd + G 把选中的节点打成一组**（用户 2026-10-05 第 10 条）。
   *
   * 判据取「画布上真的多出一个分组节点」，并顺带确认**一步撤销**能把组与归属一起回退
   * （打组是「建组 + 逐个收进去」两条以上命令，必须合成一个撤销单元）。
   */
  await page.locator('[data-node-type="generation"]').first().click({ position: { x: 16, y: 16 } })
  await sleep(300)
  const groupsBefore = await page.locator('[data-node-type="group"]').count()
  await page.keyboard.press('Control+g')
  await sleep(400)
  const groupsAfter = await page.locator('[data-node-type="group"]').count()
  rec(
    g,
    '★★ Ctrl+G 把选中的节点打成一组',
    groupsAfter === groupsBefore + 1,
    `分组 ${groupsBefore} → ${groupsAfter}`,
  )
  await page.keyboard.press('Control+z')
  await sleep(400)
  rec(
    g,
    '★★ 打组可一步撤销（建组与归属一起回退）',
    (await page.locator('[data-node-type="group"]').count()) === groupsBefore,
    `撤销后分组=${await page.locator('[data-node-type="group"]').count()}`,
  )

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G87 画布去网格 + Logo 容器不裁剪（用户 2026-09-28 两条）。
 *
 *  1) 画布背景**没有任何网格**：既没有网格层组件，`[data-canvas-surface]`
 *     的计算样式上也不该再挂任何网格背景图（repeating / linear-gradient 网格）。
 *     只查「有没有 GridLayer 元素」不够——网格也可能是纯 CSS 背景画出来的。
 *  2) 动态猫画 Logo 有缩放动画、会越过容器边界：壳层若在纵向上 `overflow: hidden`
 *     会把动画帧切平。这里断言壳层纵向不裁切，且 Logo 横向能够溢出其父容器
 *     （即它的 overflow 约定允许动画帧露出来）。
 */
async function g87(browser) {
  const g = 'G87 画布去网格 + Logo 容器不裁剪'
  const ctx = await newDarkCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  // ── ① 画布无网格 ──
  await createProject(page)
  await page
    .waitForSelector('[data-canvas-surface]', { state: 'attached', timeout: 15000 })
    .catch(() => {})
  await sleep(200)

  const grid = await page.evaluate(() => {
    const surface = document.querySelector('[data-canvas-surface]')
    if (!surface) return { surface: false }
    const cs = getComputedStyle(surface)
    const bg = `${cs.backgroundImage} ${cs.background}`
    return {
      surface: true,
      // 网格通常来自带 gradient 的背景图；纯色背景不含 gradient
      hasGradientBg: bg.includes('gradient'),
      hasGridLayer: !!document.querySelector('[data-canvas-grid], [class*="GridLayer"]'),
      bgImage: cs.backgroundImage,
    }
  })
  rec(g, '画布表面存在', grid.surface === true, JSON.stringify(grid))
  rec(g, '★ 画布没有网格层', grid.hasGridLayer === false, JSON.stringify(grid))
  rec(
    g,
    '★ 画布背景不含任何网格渐变',
    grid.hasGradientBg === false,
    grid.bgImage,
  )

  // ── ② Logo 不裁剪 ──
  await gotoProjects(page)
  await sleep(600)

  const overflow = await page.evaluate(() => {
    const shell = document.querySelector('[data-app-shell]') ?? document.querySelector('#root > div')
    const sidebar = document.querySelector('[data-app-sidebar]')
    const logo = document.querySelector('[data-sidebar-logo]')
    if (!shell || !logo) return null
    const cs = getComputedStyle(shell)
    const sidebarCs = sidebar ? getComputedStyle(sidebar) : null
    const shellRect = shell.getBoundingClientRect()
    const logoRect = logo.getBoundingClientRect()
    return {
      shellOverflowY: cs.overflowY,
      sidebarOverflowY: sidebarCs?.overflowY ?? null,
      // Logo 顶边若被容器切平，会恰好等于或低于壳层顶边；动画帧应让它能越出
      logoTop: Math.round(logoRect.top),
      shellTop: Math.round(shellRect.top),
    }
  })
  rec(
    g,
    '★ 壳层纵向不裁切（overflow-y: visible）',
    overflow?.shellOverflowY === 'visible',
    JSON.stringify(overflow),
  )
  rec(
    g,
    '★ 侧栏纵向不裁切（overflow-y: visible）',
    overflow?.sidebarOverflowY === 'visible',
    JSON.stringify(overflow),
  )

  await page.screenshot({ path: `${OUT}/102-g87-no-grid-unclipped-logo.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G93 节点缩放：三类语义 + 「松手不再变」不变式（§6.16 · 2026-09-30）
 *
 * 用户口径：「好像节点的缩放都会出现一些问题」。逐类型实测后，真正的缺陷只有一处
 * （循环节点：内容高度写回与手动拉高度互相顶 ⇒ 拖到 332、松手跳到 380，而且再也回不来）。
 * 这一组把三类缩放语义一起钉住，免得以后再改一处、坏另一处：
 *  - `free`   —— 尺寸严格跟指针（提示词 / 空态生成 / 融合）；
 *  - `locked` —— 等比（分组 / 批量 5:4、对比节点按当前比例、有产物的生成节点按产物比例）；
 *  - `width`  —— 只跟横向、高度由内容写回（循环节点）。
 * 三类共同的不变式：**松手之后尺寸不再变化**（历史两次「跳动」都出在这里）。
 */
async function g93(browser) {
  const g = 'G93 节点缩放'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(800)

  /**
   * ⚠️ 「分组节点」**已从新建菜单撤掉**（用户第 21 批第 5 条、对账 #317：
   * 「我不想要分组节点了，我想要打组功能」）—— 组框从此只能从「多选 → 打组」来。
   * 本组原先把 `group` 当菜单项，菜单项没了就卡在点击上（实测 30s 超时、整组作废）。
   * 改成按**真实入口**先打一个组，再把它当成本组的一个用例（组框的手柄锚点是
   * `data-node-resize-corner`，与其它类型的 `data-node-resize-handle` 不是同一个）。
   */
  for (let k = 0; k < 2; k += 1) {
    await addNodeViaToolbar(page, 'prompt')
    await sleep(450)
  }
  /* 新建的节点都落视口中心、会完全重叠 ⇒ 先把后一个挪开，否则 Shift 多选点到的永远是同一个 */
  {
    const ids2 = await page
      .locator('[data-node-type="prompt"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
    const nb = await page.locator(`[data-node-id="${ids2[ids2.length - 1]}"]`).boundingBox()
    await page.mouse.move(nb.x + nb.width / 2, nb.y + 10)
    await page.mouse.down()
    await page.mouse.move(nb.x + nb.width / 2 + 460, nb.y + 40, { steps: 10 })
    await page.mouse.up()
    await sleep(400)
  }
  await page.keyboard.press('Escape')
  await sleep(250)
  const twoPrompts = page.locator('[data-node-type="prompt"]')
  await twoPrompts.nth(0).click({ position: { x: 20, y: 20 } })
  await sleep(250)
  await page.keyboard.down('Shift')
  await twoPrompts.nth(1).click({ position: { x: 20, y: 20 } })
  await page.keyboard.up('Shift')
  await sleep(350)
  await page.locator('[data-multi-action="group"]').click()
  await sleep(700)
  rec(g, '★ 组框已按真实入口（多选 → 打组）建出', (await page.locator('[data-node-type="group"]').count()) === 1)

  const cases = [
    { type: 'prompt', mode: 'free' },
    { type: 'generation', mode: 'free' },
    { type: 'fusion', mode: 'free' },
    { type: 'batch', mode: 'locked' },
    /*
     * 组框**不锁比**（2026-10-08 实测：拖角 (+100,+60) ⇒ 宽高比 3.217 → 2.897）。
     * 原来这一档写的是 `locked`，那是「分组节点从新建菜单来」那个年代的口径；
     * 现在组框就是一块可自由拉的背景板（§6.11 口径：「打组其实就是个背景板」）。
     */
    { type: 'group', mode: 'free' },
    { type: 'compare', mode: 'locked' },
    { type: 'loop', mode: 'width' },
  ]

  for (const c of cases) {
    if (c.type !== 'group') {
      await page.locator('[data-toolbar-add]').click()
      await sleep(250)
      await page.locator(`[data-toolbar-menu-item="${c.type}"]`).click()
      await sleep(650)
    }
    const node = page.locator(`[data-node-type="${c.type}"]`).last()
    const id = await node.getAttribute('data-node-id')
    const before = await page.locator(`[data-node-id="${id}"]`).boundingBox()
    const handleSel =
      c.type === 'group' ? '[data-node-resize-corner="se"]' : '[data-node-resize-handle]'
    const hb = await page.locator(`[data-node-id="${id}"] ${handleSel}`).boundingBox()
    if (!before || !hb) {
      rec(g, `${c.type}：缩放手柄可点`, false, `before=${!!before} handle=${!!hb}`)
      continue
    }
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2)
    await page.mouse.down()
    await page.mouse.move(hb.x + hb.width / 2 + 100, hb.y + hb.height / 2 + 60, { steps: 8 })
    await sleep(220)
    const during = await page.locator(`[data-node-id="${id}"]`).boundingBox()
    await page.mouse.up()
    await sleep(500)
    const after = await page.locator(`[data-node-id="${id}"]`).boundingBox()

    rec(
      g,
      `★★ ${c.type}：松手之后尺寸不再变化（不跳动）`,
      Math.abs(after.width - during.width) <= 2 && Math.abs(after.height - during.height) <= 2,
      `拖动中 ${during.width.toFixed(0)}×${during.height.toFixed(0)} → 松手后 ${after.width.toFixed(0)}×${after.height.toFixed(0)}`,
    )
    if (c.mode === 'free') {
      rec(
        g,
        `★ ${c.type}：自由缩放严格跟指针（+100/+60）`,
        Math.abs(after.width - before.width - 100) <= 3 && Math.abs(after.height - before.height - 60) <= 3,
        `实际 +${(after.width - before.width).toFixed(0)}/+${(after.height - before.height).toFixed(0)}`,
      )
    } else if (c.mode === 'locked') {
      const r0 = before.width / before.height
      const r1 = after.width / after.height
      rec(
        g,
        `★ ${c.type}：锁比缩放保持比例`,
        Math.abs(r1 - r0) < 0.03 && after.width - before.width > 40,
        `${r0.toFixed(3)} → ${r1.toFixed(3)}（宽 +${(after.width - before.width).toFixed(0)}）`,
      )
    } else {
      rec(
        g,
        `★★ ${c.type}：只跟横向、高度由内容决定（纵向位移整份丢掉）`,
        Math.abs(after.width - before.width - 100) <= 3 && Math.abs(after.height - before.height) < 40,
        `宽 +${(after.width - before.width).toFixed(0)} / 高 ${(after.height - before.height).toFixed(0)}`,
      )
    }
    await page.keyboard.press('Delete')
    await sleep(350)
  }

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await page.screenshot({ path: `${OUT}/109-g93-resize.png` })
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G103 多选浮层（用户 2026-10-05 第 11 / 12 条，参考图四）：
// 上方六枚动作 + 左右两个「共有端点」（拖一次把每个选中节点都连上）
// ────────────────────────────────────────────────────────────
async function g103(browser) {
  const g = 'G103 多选浮层'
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
  await resetView(page)

  /**
   * 再补两个节点：**两个提示词 + 一个生成**才能验「拖一次端点多条线」——
   * 模板自带的提示词→生成那条边已经在了，若拿它当目标，落点只会多出一条，
   * 分不清「每个源各连一条」和「只连了被拖的那个」。
   *
   * 用**右键菜单在指定的空白点**建，而不是左侧「＋」菜单：后者的落点由
   * `findFreeRect` 自己挑，实测两个新节点会叠在一起，后面点谁都点不中
   * （先踩了这个坑：点击被另一个节点的占位层吃掉，30s 超时）。
   */
  await page.keyboard.press('Escape')
  await sleep(250)
  /** 找**当下**的空白点（每次重算：新节点自己也算障碍物，落点之间还要留够 340px） */
  const freeSpots = async (count) => {
    const rects = await page.locator('[data-node-id]').evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect()
        return { x: r.x, y: r.y, w: r.width, h: r.height }
      }),
    )
    const found = []
    for (let y = 150; y <= 620 && found.length < count; y += 30) {
      for (let x = 240; x <= 1000 && found.length < count; x += 30) {
        /**
         * 新节点是以落点为**中心**建出来的（约 240×180），所以「离节点 30px」
         * 不够 —— 那样新节点会压到旁边的节点上，后面点谁都点不中（踩过一次）。
         * 留出半个节点 + 边距。
         */
        const clash = rects.some(
          (r) => x > r.x - 150 && x < r.x + r.w + 150 && y > r.y - 110 && y < r.y + r.h + 110,
        )
        if (clash) continue
        if (!found.every((s) => Math.hypot(s.x - x, s.y - y) > 340)) continue
        found.push({ x, y })
      }
    }
    return found
  }
  const spots = await freeSpots(2)
  rec(g, '★ 找到两个空白点放新节点', spots.length === 2, JSON.stringify(spots))
  const createAt = async (type, spot) => {
    await page.mouse.click(spot.x, spot.y, { button: 'right' })
    await sleep(300)
    await page.locator(`[data-context-menu-item="create:${type}"]`).click()
    await sleep(450)
  }
  for (const [i, type] of ['prompt', 'generation'].entries()) await createAt(type, spots[i])
  /**
   * 新建的节点会被自动选中 → 创作面板弹在它下方，而那块面板是**浮层**、
   * 会吃掉后面的点击（实测：点提示词节点的左上角被它拦下，30s 超时）。
   * 先 Esc 清掉选中，让面板收起来再开始点选。
   */
  await page.keyboard.press('Escape')
  await sleep(400)
  rec(
    g,
    '新建节点后 Esc 收起创作面板',
    (await page.locator('[data-creation-panel]').count()) === 0,
    `panel=${await page.locator('[data-creation-panel]').count()}`,
  )

  const overlay = page.locator('[data-multi-select]')
  const bar = page.locator('[data-multi-select-bar]')
  /**
   * ⚠️ 只认**根层**节点：容器（分组 / 批量）的子节点也带 `[data-node-type]`，
   * 但它们在 DOM 里排在容器的框里、位置由容器决定 —— 拿它们凑"两个提示词"会点到
   * 组里的节点（点下去选中的是**组**），甚至点在屏幕外（实测：⑦ 之后 `nth(1)`
   * 落在画布之外，点击直接超时）。根层节点的直接父级是 React Flow 的节点外壳，
   * 容器子节点的父级是容器内部的落位盒 ⇒ 用 `>` 就能只取根层。
   */
  const prompts = page.locator('.react-flow__node > [data-node-type="prompt"]')
  const gens = page.locator('.react-flow__node > [data-node-type="generation"]')
  const edges = () => page.locator('[data-edge]').count()

  /** 连点两个提示词节点 = 多选两个（点一、Shift 点二） */
  const selectTwo = async () => {
    await page.keyboard.press('Escape')
    await sleep(200)
    await prompts.nth(0).click({ position: { x: 20, y: 20 } })
    await sleep(250)
    await page.keyboard.down('Shift')
    await prompts.nth(1).click({ position: { x: 20, y: 20 } })
    await page.keyboard.up('Shift')
    await sleep(350)
  }

  rec(g, '未多选时没有浮层', (await overlay.count()) === 0, `count=${await overlay.count()}`)
  await prompts.nth(0).click({ position: { x: 20, y: 20 } })
  await sleep(300)
  rec(
    g,
    '单选时不出多选浮层（跟随栏的地盘）',
    (await overlay.count()) === 0 && (await page.locator('[data-node-follow-bar]').count()) === 1,
    `overlay=${await overlay.count()} 跟随栏=${await page.locator('[data-node-follow-bar]').count()}`,
  )

  await selectTwo()
  const selCount = await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.filter((e) => e.className.includes('selected')).length)
  rec(g, 'Shift+点击加选成两个', selCount >= 2, `selected=${selCount}`)
  rec(
    g,
    '★★ 多选出现虚线框、功能栏 + 同款左右端点',
    (await overlay.count()) === 1 &&
      (await page.locator('[data-multi-frame]').count()) === 1 &&
      (await bar.count()) === 1 &&
      (await page.locator('[data-multi-endpoint="input"]').count()) === 1 &&
      (await page.locator('[data-multi-endpoint="output"]').count()) === 1 &&
      (await page.locator('[data-node-follow-bar]').count()) === 0,
    `overlay=${await overlay.count()} box=${await page.locator('[data-multi-frame]').count()} bar=${await bar.count()}`,
  )

  const actions = await page
    .locator('[data-multi-action]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-multi-action')))
  rec(
    g,
    '★★ 功能栏七枚动作齐全（排列整理 / 保存到资产 / 创建副本 / 打组 / 灯箱 / 下载 / 添加到 agent）',
    JSON.stringify(actions) ===
      JSON.stringify(['arrange', 'library', 'duplicate', 'group', 'gallery', 'download', 'agent']),
    actions.join(','),
  )

  /**
   * 图标同样是**内联 SVG**（与跟随栏同一条口径：字形图标由机器上的字体决定落点）。
   */
  const iconAudit = await page.locator('[data-multi-action]').evaluateAll((els) =>
    els.map((e) => {
      const icon = e.firstElementChild
      return {
        action: e.getAttribute('data-multi-action'),
        svg: icon ? icon.querySelectorAll('svg').length : 0,
        text: (icon?.textContent ?? '').trim(),
      }
    }),
  )
  rec(
    g,
    /* 判据按"每一枚都合规"写，不写死枚数：加一枚动作（如「批量」）时这条不该红 */
    '★ 每一枚动作的图标都是内联 SVG（图标位里没有字形）',
    iconAudit.length >= 6 && iconAudit.every((x) => x.svg === 1 && x.text === ''),
    JSON.stringify(iconAudit),
  )

  /**
   * 几何：多选 HUD 的容器覆盖整个选区（不是只覆盖其中一个节点），
   * 两个端点落在选区左右外沿的纵向中点。
   */
  const boxGeom = await overlay.boundingBox()
  const p0 = await prompts.nth(0).boundingBox()
  const p1 = await prompts.nth(1).boundingBox()
  const union = {
    left: Math.min(p0.x, p1.x),
    top: Math.min(p0.y, p1.y),
    right: Math.max(p0.x + p0.width, p1.x + p1.width),
    bottom: Math.max(p0.y + p0.height, p1.y + p1.height),
  }
  rec(
    g,
    '★★ 多选 HUD 覆盖整个选区（两个节点都在范围内）',
    !!boxGeom &&
      boxGeom.x <= union.left + 1 &&
      boxGeom.y <= union.top + 1 &&
      boxGeom.x + boxGeom.width >= union.right - 1 &&
      boxGeom.y + boxGeom.height >= union.bottom - 1,
    `box=${JSON.stringify(boxGeom)} union=${JSON.stringify(union)}`,
  )
  const inEp = await page.locator('[data-multi-endpoint="input"]').boundingBox()
  const outEp = await page.locator('[data-multi-endpoint="output"]').boundingBox()
  const mid = boxGeom.y + boxGeom.height / 2
  rec(
    g,
    '★ 左右端点落在选区外沿的纵向中点（左在左外、右在右外）',
    Math.abs(inEp.y + inEp.height / 2 - mid) <= 2 &&
      Math.abs(outEp.y + outEp.height / 2 - mid) <= 2 &&
      inEp.x + inEp.width / 2 < union.left &&
      outEp.x + outEp.width / 2 > union.right,
    `mid=${mid.toFixed(1)} in=${(inEp.y + inEp.height / 2).toFixed(1)} out=${(outEp.y + outEp.height / 2).toFixed(1)}`,
  )
  await page.screenshot({ path: `${OUT}/120-g103-multi-select.png` })

  /** ① 排列与整理：二级菜单能开、选一项后收起 */
  await page.locator('[data-multi-action="arrange"]').click()
  await sleep(300)
  const arrangeMenu = page.locator('[data-multi-arrange-menu]')
  rec(g, '★ 排列与整理展开二级菜单', (await arrangeMenu.count()) === 1, `count=${await arrangeMenu.count()}`)
  await page.locator('[data-multi-arrange="tidy"]').click()
  await sleep(400)
  rec(
    g,
    '★ 选一项后二级菜单收起',
    (await page.locator('[data-multi-arrange-menu]').count()) === 0,
    `count=${await page.locator('[data-multi-arrange-menu]').count()}`,
  )
  rec(g, '整理节点不抛异常', pageErrors.length === 0, pageErrors.join(' | '))
  /** 整理会把节点挪位置，撤销回去 —— 否则后面的点击落点全变（一次整理 = 一个撤销单元） */
  await page.keyboard.press('Control+z')
  await sleep(400)

  /** ② 保存到资产：这两个节点没有素材 → 如实提示，不许静默 */
  await selectTwo()
  await page.locator('[data-multi-action="library"]').click()
  await sleep(400)
  const notice = (await page.locator('[data-canvas-notice]').innerText().catch(() => '')).trim()
  rec(g, '★ 保存到资产：没有素材时如实提示', notice.includes('素材'), `notice=${notice}`)

  /** ③ 创建副本：选中的**每个**节点各复制一份，且一步撤销 */
  await selectTwo()
  const beforeDup = await page.locator('[data-node-id]').count()
  await page.locator('[data-multi-action="duplicate"]').click()
  await sleep(500)
  const afterDup = await page.locator('[data-node-id]').count()
  rec(g, '★★ 创建副本：选中的每个节点各复制一份', afterDup === beforeDup + 2, `${beforeDup} → ${afterDup}`)
  await page.keyboard.press('Control+z')
  await sleep(500)
  rec(
    g,
    '★★ 副本可一步撤销',
    (await page.locator('[data-node-id]').count()) === beforeDup,
    `count=${await page.locator('[data-node-id]').count()} 期望=${beforeDup}`,
  )

  /** ④ 打组：与 Ctrl+G 同一个实现（建组 + 逐个收进去，一步撤销） */
  await selectTwo()
  const groupsBefore = await page.locator('[data-node-type="group"]').count()
  await page.locator('[data-multi-action="group"]').click()
  await sleep(500)
  const groupsAfter = await page.locator('[data-node-type="group"]').count()
  rec(g, '★★ 打组：多选打成一个分组', groupsAfter === groupsBefore + 1, `分组 ${groupsBefore} → ${groupsAfter}`)
  await page.keyboard.press('Control+z')
  await sleep(500)
  rec(
    g,
    '★★ 打组可一步撤销（建组与归属一起回退）',
    (await page.locator('[data-node-type="group"]').count()) === groupsBefore,
    `撤销后分组=${await page.locator('[data-node-type="group"]').count()}`,
  )

  /**
   * ⑥ 批量：把选中的收进一个**批量节点**（用户 2026-10-06 第 13 批第 5 条：
   * 「需要加一个批量的功能」——「点了把这些变成批量节点」）。
   * 与打组同一份实现（`wrapSelection`），差别只在容器类型与二选一校验。
   */
  await selectTwo()
  const batchesBefore = await page.locator('[data-node-type="batch"]').count()
  await page.locator('[data-multi-action="batch"]').click()
  await sleep(600)
  const batchesAfter = await page.locator('[data-node-type="batch"]').count()
  const batchKids = batchesAfter > batchesBefore ? await page.locator(`[data-batch-child-count]`).first().getAttribute('data-batch-child-count') : null
  rec(
    g,
    '★★ 批量：多选收进一个批量节点（子节点计数 2）',
    batchesAfter === batchesBefore + 1 && batchKids === '2',
    `批量 ${batchesBefore} → ${batchesAfter} childCount=${batchKids}`,
  )
  await page.keyboard.press('Control+z')
  await sleep(600)
  rec(
    g,
    '★★ 批量可一步撤销（容器与归属一起回退）',
    (await page.locator('[data-node-type="batch"]').count()) === batchesBefore,
    `撤销后批量=${await page.locator('[data-node-type="batch"]').count()}`
  )

  /**
   * ⑦ 组与节点**同时多选**（用户第 13 批第 5 条：「打组后的分组同样可以被多选，
   * 例如一个分组和一个节点同时选中的时候，出现的也是多选节点时候的工具栏」）。
   *
   * 用**根层节点**配组，别用组内子节点：容器子节点点下去选中的是**容器**
   * （分组在这里就是"一个整体"，与 Figma 的 group 语义一致 —— 实测：点组内子节点
   * 选中的是组本身）。所以要凑"组 + 节点"，另一个节点得在组外。
   */
  await selectTwo()
  await page.locator('[data-multi-action="group"]').click()
  await sleep(700)
  const mixedGid = await page.locator('[data-node-type="group"]').first().getAttribute('data-node-id')
  /** 再建一个根层提示词（新建后它自己被选中） */
  await page.locator('[data-toolbar-add]').click()
  await sleep(250)
  await page.locator('[data-toolbar-menu-item="prompt"]').click()
  await sleep(500)
  /**
   * Shift 点**组本体**把组加进选中集合。落点取**左下角那圈留白**：
   * 四角手柄只在四个角上（各 14×14），端点骑在**左右边缘的纵向中点**上
   *（第 15 批起**两侧都有**端点）—— 底下这条 20px 的留白带、往内 30px 处是干净的。
   *
   * ⚠️ 两个别改回去的位置：① "底边中间"会撞上**创作面板**（屏幕坐标浮层压在画布上，
   * 实测命中的是面板里的 `<section>`）；② "左边中点"会撞上**左端点**（第 15 批加的，
   * 命中它 = 从端点拉线，组压根没被选中）。
   */
  const gb7 = await page.locator(`[data-node-id="${mixedGid}"]`).boundingBox()
  await page.keyboard.down('Shift')
  await page.mouse.click(gb7.x + 30, gb7.y + gb7.height - 10)
  await page.keyboard.up('Shift')
  await sleep(450)
  const mixedSel = await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.filter((e) => e.className.includes('selected')).map((e) => e.getAttribute('data-node-id')))
  rec(
    g,
    '★★ 组与节点同时多选：仍走多选工具栏（不是跟随栏）',
    mixedSel.includes(mixedGid) &&
      mixedSel.length >= 2 &&
      (await page.locator('[data-multi-select-bar]').count()) === 1 &&
      (await page.locator('[data-node-follow-bar]').count()) === 0,
    `选中=${mixedSel.join(',')}`,
  )
  /** 收尾：撤销上面新建的那个节点 + 打组（后面几段还要用"根层两个提示词"这个前提） */
  for (let i = 0; i < 2; i += 1) {
    await page.keyboard.press('Control+z')
    await sleep(600)
  }
  await page.keyboard.press('Escape')
  await sleep(400)

  /** ⑤ 下载：没有素材的节点点了不许抛异常（有素材那条在 G96） */
  await selectTwo()
  await page.locator('[data-multi-action="download"]').click()
  await sleep(300)
  rec(g, '★ 下载按钮对无素材节点不抛异常', pageErrors.length === 0, pageErrors.join(' | '))

  /**
   * ⑥ **左右共有端点**（用户 2026-10-05 第 12 条）：从选区拉一条线落到某个节点，
   * **每个**选中节点都要连上它 —— 这才是「共有端点」与「节点自己的端点」的区别。
   *
   * 判据取**连线数**：两个源 → 一个目标 = 2 条（只连被拖的那个只会 +1）。
   */
  await selectTwo()
  const beforeEdges = await edges()
  const outGeom = await page.locator('[data-multi-endpoint="output"]').boundingBox()
  const target = await gens.nth(1).boundingBox()
  await page.mouse.move(outGeom.x + outGeom.width / 2, outGeom.y + outGeom.height / 2)
  await page.mouse.down()
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 })
  await sleep(250)
  /**
   * ★★ 草稿线**每个选中节点各一条**（用户 2026-10-05 第 3 批：「框选多个节点的时候
   * 进行连线的时候里面的节点不是全都有拉出线条」）。两个源 ⇒ 两条草稿；终点是同一个指针位置。
   * 改之前只画一条（功能上照样 +2，但过程看着像「只连了一个」）。
   */
  rec(
    g,
    '★★ 从共有端点拖出时：每个选中节点各一条草稿线（2 条）',
    (await page.locator('[data-edge-draft]').count()) === 2,
    `draft=${await page.locator('[data-edge-draft]').count()}`,
  )
  await page.mouse.up()
  await sleep(500)
  const afterEdges = await edges()
  rec(
    g,
    '★★ 端点落在目标节点上：每个选中节点各连一条（2 条）',
    afterEdges === beforeEdges + 2,
    `${beforeEdges} → ${afterEdges}`,
  )
  await page.screenshot({ path: `${OUT}/121-g103-multi-endpoint.png` })

  /**
   * **左侧端点 = 连上游**（用户 2026-10-05 第 12 条要的正是「左右各一个」）。
   *
   * 判据取连线数：现建一个**没连过任何东西**的提示词节点当上游，两个选中的生成节点
   * 都往它身上连 ⇒ 恰好 +2。这条能同时排除两种退化实现：只连被拖的那个（+1）、
   * 因为被拖的那个不合法就整次放弃（+0，见 `useEdgeDrag` 里那段注释）。
   */
  const idsBefore = await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  const [upSpot] = await freeSpots(1)
  await createAt('prompt', upSpot)
  const upId = (
    await page
      .locator('[data-node-id]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  ).find((id) => !idsBefore.includes(id))
  rec(g, '★ 另建一个干净的上游提示词节点', !!upId, `id=${upId}`)

  await page.keyboard.press('Escape')
  await sleep(200)
  await gens.nth(0).click({ position: { x: 20, y: 60 } })
  await sleep(250)
  await page.keyboard.down('Shift')
  await gens.nth(1).click({ position: { x: 20, y: 60 } })
  await page.keyboard.up('Shift')
  await sleep(350)
  const beforeIn = await edges()
  const inGeom = await page.locator('[data-multi-endpoint="input"]').boundingBox()
  const upTarget = await page.locator(`[data-node-id="${upId}"]`).boundingBox()
  await page.mouse.move(inGeom.x + inGeom.width / 2, inGeom.y + inGeom.height / 2)
  await page.mouse.down()
  await page.mouse.move(upTarget.x + upTarget.width / 2, upTarget.y + upTarget.height / 2, { steps: 12 })
  await page.mouse.up()
  await sleep(500)
  const afterIn = await edges()
  rec(
    g,
    '★★ 左端点连上游：每个选中节点各连一条（只连被拖的那个只会 +1）',
    afterIn === beforeIn + 2,
    `${beforeIn} → ${afterIn}`,
  )

  /**
   * ⑧ **多选拖到空白 → 菜单里「新建节点并连接」**：新节点要连上**整个选区**。
   *
   * 与上面那条是两条不同的代码路径：拖到**已有节点**上由 `useEdgeDrag` 直接连；
   * 空白松手要先把这次拖拽交给 `LinkMenu`（菜单在另一个组件里建边）。
   * 用户 2026-10-05 第 4 批报的正是后者：「框选多个节点新建节点然后连接，
   * 新建的节点只连接了一个上游」—— 根因是 `also` 压根没传进菜单。
   */
  await page.keyboard.press('Escape')
  await sleep(200)
  await gens.nth(0).click({ position: { x: 20, y: 60 } })
  await sleep(250)
  await page.keyboard.down('Shift')
  await gens.nth(1).click({ position: { x: 20, y: 60 } })
  await page.keyboard.up('Shift')
  await sleep(350)
  const [dropSpot] = await freeSpots(1)
  const linkEp = await page.locator('[data-multi-endpoint="output"]').boundingBox()
  await page.mouse.move(linkEp.x + linkEp.width / 2, linkEp.y + linkEp.height / 2)
  await page.mouse.down()
  await page.mouse.move(dropSpot.x, dropSpot.y, { steps: 12 })
  await page.mouse.up()
  await sleep(450)
  rec(
    g,
    '★ 多选拖到空白 → 冒出「可连接菜单」',
    (await page.locator('[data-link-menu]').count()) === 1,
    `menu=${await page.locator('[data-link-menu]').count()}`,
  )
  const idsBeforeLink = await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  await page.locator('[data-link-menu-item="create:generation"]').click()
  await sleep(800)
  const newLinkedId = (
    await page
      .locator('[data-node-id]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  ).find((id) => !idsBeforeLink.includes(id))
  const incoming = newLinkedId
    ? await page.locator(`[data-edge-target="${newLinkedId}"]`).count()
    : 0
  rec(
    g,
    '★★ 菜单里「新建生成节点并连接」：新节点连上**两个**选中节点（不是只连一个）',
    incoming === 2,
    `入边=${incoming}`,
  )
  await page.screenshot({ path: `${OUT}/121b-g103-linkmenu-multi.png` })

  /**
   * ⑦ 添加到 agent：面板自己弹出来，两个节点落成**正文里的引用 chip**
   * （与「取选中当素材」同一条口径 —— 用户 2026-10-02 定过：都在正文里）。
   */
  await selectTwo()
  await page.locator('[data-multi-action="agent"]').click()
  await sleep(900)
  const chips = page.locator('[data-agent-input] [data-mention-kind="node"]')
  rec(g, '★★ 添加到 agent：对话窗自己打开', (await page.locator('[data-agent-panel]').count()) === 1)
  rec(
    g,
    '★★ 添加的两个节点落成正文里的引用 chip',
    (await chips.count()) >= 2,
    `chips=${await chips.count()}`,
  )
  await page.screenshot({ path: `${OUT}/122-g103-multi-agent.png` })

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G113 节点吸附对齐（对账 #257）。
 *
 * 用户口径（同日答复）：吸附对象 = **边缘**；提示形式 = **参考线 + 间距数字都要**；
 * 触发距离 = **默认 8px**；**容器内不做吸附**。
 *
 * 这一组刻意复刻用户那张参考图：两个节点横向并排、顶边差一点点，
 * 松手后应当 **顶边对齐 + 中间出现"108"**（那个数就是他截图里的数）。
 *
 * 判据里的每一个数都是**先算好再断言**的（种子坐标 + 拖动位移 ⇒ 期望值）：
 * 只断言"有参考线"会被"吸错 3px 也算过"蒙过去。
 */
async function g113(browser) {
  const g = 'G113 节点吸附对齐'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(500)

  await page.evaluate(async () => {
    const put = async (table, rows) => {
      const response = await fetch(`${STORE_BASE}/tx`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ops: [{ kind: 'bulkPut', table, rows }] }),
      })
      if (!response.ok) throw new Error(`seed ${table}: HTTP ${response.status}`)
      return true
    }
    const now = Date.now()
    await put('projects', [
      { id: 'p-snap', name: '吸附', workbench: 'canvas', createdAt: now, updatedAt: now },
    ])
    const node = (id, x, y) => ({
      id,
      projectId: 'p-snap',
      type: 'generation',
      parentId: null,
      x,
      y,
      w: 240,
      h: 240,
      title: id,
      disabled: false,
      data: {
        mode: 'image',
        prompt: '',
        linkedPromptNodeIds: [],
        ratio: '1:1',
        count: 1,
        thumbOrder: [],
        upstreamHidden: [],
      },
    })
    /**
     * A 在 (200,200)；B 在 (700,206) —— B 的顶边比 A 低 6px，**在 8px 阈值内**。
     * 把 B 水平拖到 x = 548 ⇒ 与 A 的右沿（440）相距 **108**（用户参考图里那个数）。
     */
    await put('nodes', [node('n-a', 200, 200), node('n-b', 700, 206)])
  })

  await page.goto(`${BASE}/canvas/p-snap`, { waitUntil: 'networkidle' })
  await sleep(1500)

  const boxA = await page.locator('[data-node-id="n-a"]').boundingBox()
  const boxB = await page.locator('[data-node-id="n-b"]').boundingBox()
  rec(g, '两个节点都装载了（吸附要有邻居可吸）', !!boxA && !!boxB)
  if (!boxA || !boxB) {
    await ctx.close()
    return
  }

  /** 起点取节点左上角内侧一点（正中间是"上传素材"按钮，会吃掉这次按下） */
  const from = { x: boxB.x + 24, y: boxB.y + 18 }
  const to = { x: from.x - 152, y: from.y }

  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await sleep(250)

  /** 拖动**进行中**（还没松手）就该看到提示 */
  const during = await page.evaluate(() => {
    const layer = document.querySelector('[data-snap-layer]')
    if (!layer) return null
    const guides = [...layer.querySelectorAll('[data-snap-guide]')].map((el) => ({
      axis: el.getAttribute('data-snap-guide'),
      x1: Number(el.getAttribute('x1')),
      y1: Number(el.getAttribute('y1')),
      x2: Number(el.getAttribute('x2')),
      y2: Number(el.getAttribute('y2')),
    }))
    const gaps = [...layer.querySelectorAll('[data-snap-gap]')].map((el) => ({
      axis: el.getAttribute('data-snap-gap'),
      text: (el.textContent ?? '').trim(),
    }))
    return { guides, gaps }
  })

  rec(
    g,
    '★★ 拖动中画出了参考线（用户："参考线 + 间距数字都要"）',
    !!during && during.guides.length >= 1,
    JSON.stringify(during?.guides ?? null),
  )
  rec(
    g,
    '★★ 参考线落在 A 的**顶边**（吸的是边缘，且线要横跨两个节点）',
    await (async () => {
      /**
       * 参考线是**表面局部坐标**（`FlowSnapLayer` 自己换算），节点矩形是**页面坐标** ——
       * 拿两者直接比会差出一个外壳偏移（第一版就这么错了一次）。所以先统一到表面坐标系。
       */
      const rel = await page.evaluate(() => {
        const surface = document.querySelector('[data-canvas-surface]')?.getBoundingClientRect()
        const a = document.querySelector('[data-node-id="n-a"]')?.getBoundingClientRect()
        const b = document.querySelector('[data-node-id="n-b"]')?.getBoundingClientRect()
        if (!surface || !a || !b) return null
        return { top: a.top - surface.top, right: a.right - surface.left, span: b.right - a.left }
      })
      const line = during?.guides.find((x) => x.axis === 'y')
      if (!rel || !line) return false
      return Math.abs(line.y1 - rel.top) <= 1.5 && line.x2 - line.x1 >= rel.span - 2
    })(),
    `guideY=${during?.guides.find((x) => x.axis === 'y')?.y1}`,
  )
  rec(
    g,
    /*
     * ★★ 数字必须是**真话**：徽标上的值要等于那一刻两节点的真实间隙。
     *
     * 为什么不直接断言"拖动中是 108"：React Flow 的拖动位置按 pointermove 增量推进，
     * 自动化里成串的 move 会被合帧、末尾那一格要等松手时的"终点对齐"才补上
     * （实测拖动中读到 121 而松手后是 108）—— 那是**采样时刻**的差别，不是吸附错了。
     * "参考图里那个 108"由下面松手后的几何断言（间隙 108 + 顶边对齐）钉住。
     */
    '★★ 间距数字 == 当时两节点的真实间隙（不是估的）',
    await (async () => {
      const live = await page.evaluate(() => {
        const surface = document.querySelector('[data-canvas-surface]')?.getBoundingClientRect()
        const a = document.querySelector('[data-node-id="n-a"]')?.getBoundingClientRect()
        const b = document.querySelector('[data-node-id="n-b"]')?.getBoundingClientRect()
        const badge = document.querySelector('[data-snap-gap="x"]')?.textContent?.trim() ?? null
        if (!surface || !a || !b) return null
        return { gap: Math.round(b.left - a.right), badge }
      })
      return !!live && live.badge !== null && Math.abs(Number(live.badge) - live.gap) <= 1
    })(),
    JSON.stringify(during?.gaps ?? null),
  )
  /** 拖动**进行中**存一张图：参考线 + 间距徽标同框（用户要的就是这个观感） */
  await page.screenshot({ path: `${OUT}/113-g113-snap-during.png` })

  await page.mouse.up()
  await sleep(700)

  const boxA2 = await page.locator('[data-node-id="n-a"]').boundingBox()
  const boxB2 = await page.locator('[data-node-id="n-b"]').boundingBox()
  rec(
    g,
    '★★ 松手后**顶边对齐**（差 6px 被吸成 0）—— 吸附结果真的落库了',
    !!boxA2 && !!boxB2 && Math.abs(boxA2.y - boxB2.y) <= 1,
    `A.y=${boxA2?.y} B.y=${boxB2?.y}`,
  )
  rec(
    g,
    '★ 横向间距落成 108（拖到哪儿就是哪儿，没被横向吸附挪走）',
    !!boxA2 && !!boxB2 && Math.abs(boxB2.x - (boxA2.x + boxA2.width) - 108) <= 1,
    `间隙=${boxB2 && boxA2 ? Math.round(boxB2.x - (boxA2.x + boxA2.width)) : '?'}`,
  )
  rec(g, '★ 松手后提示层撤掉（不留残影）', (await page.locator('[data-snap-layer]').count()) === 0)

  /**
   * ★★ 差分检查：**离得远就不该吸**（阈值 8px 是用户点的"默认"，不该悄悄放宽）。
   * 把 B 拖到离 A 明显很远的位置，顶边差 6px 也不该被拉齐。
   */
  const boxB3 = await page.locator('[data-node-id="n-b"]').boundingBox()
  await page.mouse.move(boxB3.x + 24, boxB3.y + 18)
  await page.mouse.down()
  await page.mouse.move(boxB3.x + 24, boxB3.y + 18 + 400, { steps: 10 })
  await sleep(200)
  const layerFar = await page.locator('[data-snap-layer]').count()
  await page.mouse.up()
  await sleep(500)
  rec(
    g,
    '★★ 拖到没有邻居的地方 ⇒ 不吸、也不画提示（"不吸"同样是正确结果）',
    layerFar === 0,
    `layer=${layerFar}`,
  )

  await page.screenshot({ path: `${OUT}/113-g113-snap.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G138 画布节点聚焦（对账 #424）：从别的工作台「改这一张」跳到画布上的**独立副本**
//   ① 电商结果卡上有「复制到画布并编辑」，点了生成副本并带上 `?focus=<copyId>`
//   ② 落地后那一个节点**被选中 + 居中**（量屏幕矩形，不看"按钮在不在"）
//   ③ 找不到的节点（已删 / id 写错）⇒ 什么都不做，也不崩
//   ④ 漫剧某一镜的节点在画布上时也有同一个入口，且指向**这一镜的节点**
// ────────────────────────────────────────────────────────────
async function g138(browser) {
  const g = 'G138 画布节点聚焦'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /**
   * 画布上某个节点的屏幕矩形 + 画布可视区（判"居中没有"要靠它俩算，不靠感觉）。
   * `selected` 读的是 `data-node-selected` —— 那才是选中态本身（class 是哈希）。
   */
  const nodeBox = (nodeId) =>
    page.evaluate((id) => {
      const el = document.querySelector(`[data-node-id="${id}"]`)
      const surface = document.querySelector('[data-canvas-surface]')
      if (!el || !surface) return null
      const r = el.getBoundingClientRect()
      const s = surface.getBoundingClientRect()
      return {
        cx: Math.round(r.x + r.width / 2),
        cy: Math.round(r.y + r.height / 2),
        scx: Math.round(s.x + s.width / 2),
        scy: Math.round(s.y + s.height / 2),
        inside:
          r.x > s.x && r.y > s.y && r.right < s.right && r.bottom < s.bottom,
        selected: el.hasAttribute('data-node-selected'),
      }
    }, nodeId)

  /**
   * ① 电商：出一批**多张**（详情页 3 张），结果卡上就有那条入口。
   *
   * ⚠️ 为什么非要"多张"：生成那一步会 `store.setSelection([最后一个新节点])`，
   * 而画布与电商页**共用同一个 store 实例**（对账 #411）—— 也就是说跳过去时
   * "最后一个节点是选中的"是**上一页带过来的**，与聚焦无关。
   * 只出一张的话，"落地后被选中"这条断言会被这个残留满足（实测：把聚焦里的
   * `setSelection` 摘掉，它照样绿）。改成 3 张、聚焦**第 1 张**，
   * 选中就必须真的**从第 3 张换到第 1 张**。
   */
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(600)
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await sleep(900)
  const projectId = page.url().split('/').pop()
  const now = Date.now()
  const resultIds = ['g138-node-a', 'g138-node-b', 'g138-node-c']
  const resultHashes = ['g138-hash-a', 'g138-hash-b', 'g138-hash-c']
  for (let i = 0; i < resultIds.length; i += 1) {
    await sharedPut(page, 'assets', {
      id: resultHashes[i],
      hash: resultHashes[i],
      mime: 'image/png',
      bytes: {
        __qhType: 'u8',
        base64: solidPngBuffer(320, 180, [80 + i * 40, 120, 220 - i * 30]).toString('base64'),
      },
      width: 320,
      height: 180,
      createdAt: now,
      projectId,
    })
    await sharedPut(page, 'nodes', {
      id: resultIds[i],
      projectId,
      type: 'generation',
      parentId: null,
      x: 320 + i * 300,
      y: 220,
      w: 260,
      h: 220,
      title: `电商结果 ${i + 1}`,
      disabled: false,
      data: {
        mode: 'image',
        count: 1,
        ratio: '16:9',
        assetHash: resultHashes[i],
        naturalSize: { width: 320, height: 180 },
        prompt: `第 ${i + 1} 张`,
        model: 'GPT Image 2',
        thumbOrder: [resultHashes[i]],
      },
    })
  }
  await sharedPut(page, 'ecommerceTasks', {
    id: 'g138-task',
    projectId,
    batchId: 'g138-batch',
    createdAt: now,
    updatedAt: now,
    status: 'done',
    request: {
      count: 3,
      usage: 'detail',
      platformId: 'amazon',
      language: 'en',
      ratio: '16:9',
      note: '',
      productNodeId: resultIds[0],
      referenceNodeIds: [],
    },
    nodeIds: resultIds,
  })
  for (let i = 0; i < resultIds.length; i += 1) {
    await sharedPut(page, 'ecommerceResults', {
      id: `g138-result-${i}`,
      taskId: 'g138-task',
      projectId,
      nodeId: resultIds[i],
      position: i,
      createdAt: now,
      updatedAt: now,
      status: 'done',
      assetHash: resultHashes[i],
      width: 320,
      height: 180,
      prompt: `第 ${i + 1} 张`,
      model: 'GPT Image 2',
    })
  }
  await page.reload({ waitUntil: 'networkidle' })
  const shot = await page
    .waitForFunction(
      () =>
        document.querySelectorAll('[data-ecommerce-result][data-status="done"]').length === 3,
      null,
      { timeout: 15000 },
    )
    .then(() => true)
    .catch(() => false)
  const domResultIds = await page
    .locator('[data-ecommerce-result]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-ecommerce-result-id') ?? ''))
  const nodeId = domResultIds[0] ?? ''
  const lastNodeId = domResultIds[domResultIds.length - 1] ?? ''
  rec(
    g,
    '★ 电商结果卡上有「复制到画布并编辑」',
    shot &&
      domResultIds.length === 3 &&
      (await page.locator('[data-ecommerce-focus-canvas]').count()) === 3,
    `出图=${shot} 结果=${domResultIds.length} 聚焦目标=${nodeId}`,
  )

  // ② 点它 → 画布带 `?focus=` 落地，那一个节点被选中 + 居中
  await page.locator('[data-ecommerce-focus-canvas]').first().click()
  await page.waitForURL(/\/canvas\//, { timeout: 15000 })
  let copyNodeId = ''
  for (let i = 0; i < 30 && !copyNodeId; i += 1) {
    const resultCopies = await sharedRows(page, 'ecommerceResults')
    const copiedResult = resultCopies.find((row) => row.nodeId === nodeId)
    copyNodeId =
      typeof copiedResult?.canvasCopyNodeId === 'string' ? copiedResult.canvasCopyNodeId : ''
    if (!copyNodeId) await sleep(100)
  }
  await page.waitForSelector(`[data-node-id="${copyNodeId}"]`, { timeout: 15000 }).catch(() => {})
  const url2 = page.url()
  let box2 = null
  for (let i = 0; i < 30; i += 1) {
    box2 = await nodeBox(copyNodeId)
    if (
      box2 &&
      Math.abs(box2.cx - box2.scx) <= 3 &&
      Math.abs(box2.cy - box2.scy) <= 3
    ) {
      break
    }
    await sleep(100)
  }
  rec(
    g,
    '★★★ 跳过去带的是 `?focus=<独立副本>`（不是内部执行节点、也不是只打开项目）',
    !!copyNodeId &&
      copyNodeId !== nodeId &&
      url2.includes(`/canvas/${projectId}`) &&
      url2.includes(`focus=${encodeURIComponent(copyNodeId)}`),
    url2.replace(BASE, ''),
  )
  let copyRow = null
  let sourceRow = null
  for (let i = 0; i < 30; i += 1) {
    const copyRows = await sharedRows(page, 'nodes')
    copyRow = copyRows.find((row) => row.id === copyNodeId) ?? null
    sourceRow = copyRows.find((row) => row.id === nodeId) ?? null
    if (
      copyRow?.data?.assetHash === sourceRow?.data?.assetHash &&
      !copyRow?.data?.ecommerceBatch
    ) {
      break
    }
    await sleep(100)
  }
  rec(
    g,
    '★★★ 画布副本带着结果图，电商批次标记已清掉（内部执行节点未被改名 / 改参数）',
    !!copyRow &&
      !!sourceRow &&
      copyRow.data?.assetHash === sourceRow.data?.assetHash &&
      !copyRow.data?.ecommerceBatch,
    `copy=${copyNodeId} source=${nodeId} asset=${copyRow?.data?.assetHash ?? 'n/a'}`,
  )
  rec(
    g,
    '★★★ 落地后**居中**：节点中心与画布可视区中心之差 ≤ 3px',
    !!box2 && Math.abs(box2.cx - box2.scx) <= 3 && Math.abs(box2.cy - box2.scy) <= 3,
    box2 ? `节点中心=(${box2.cx},${box2.cy}) 可视区中心=(${box2.scx},${box2.scy})` : '找不到节点',
  )
  rec(
    g,
    '★★★ 落地后**选中它、且不再是原来那个**（选中从最后一张换到聚焦的那一张）',
    !!box2 &&
      box2.selected &&
      (await page.locator('[data-creation-panel]').count()) === 1 &&
      (await page.locator(`[data-node-id="${lastNodeId}"][data-node-selected]`).count()) === 0,
    box2
      ? `选中=${box2.selected} 面板=${await page.locator('[data-creation-panel]').count()} 旧选中还在=${await page.locator(`[data-node-id="${lastNodeId}"][data-node-selected]`).count()}`
      : '找不到节点',
  )
  rec(
    g,
    '★ 聚焦后节点整块都在可视区里（没被顶部浮层压住 / 没跑出屏幕）',
    !!box2 && box2.inside,
    box2 ? `inside=${box2.inside}` : '找不到节点',
  )

  // ③b 裁剪这一张：电商结果卡 → 画布直接打开裁剪灯箱（复用画布已有的提取选区）
  await page.goto(`${BASE}/ecommerce/${projectId}`, { waitUntil: 'networkidle' })
  await page
    .locator('[data-ecommerce-result][data-status="done"]')
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
    .catch(() => {})
  await page.locator('[data-ecommerce-crop-canvas]').first().click()
  await page.waitForURL(/\/canvas\//, { timeout: 15000 })
  const cropUrl = page.url()
  const cropBar = await page
    .locator('[data-lightbox-crop-bar]')
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  rec(
    g,
    '★★ 电商结果卡「裁剪这一张」→ 画布直接打开裁剪灯箱（复用提取选区）',
    cropUrl.includes(`/canvas/${projectId}`) &&
      cropUrl.includes(`focus=${encodeURIComponent(copyNodeId)}`) &&
      cropUrl.includes('crop=1') &&
      (await page.locator('[data-lightbox][data-lightbox-mode="crop"]').count()) === 1 &&
      cropBar,
    `url=${cropUrl.replace(BASE, '')} 模式=${await page.locator('[data-lightbox]').getAttribute('data-lightbox-mode')} 裁剪条=${cropBar}`,
  )
  await page.keyboard.press('Escape')
  await sleep(250)

  /**
   * ③b2 局部重绘：复制副本 → 直接进入“提取选区”模式。
   * 后续改图与融合仍在画布完成，不复用 plain 裁剪，也不另造一个假的重绘端点。
   */
  await page.goto(`${BASE}/ecommerce/${projectId}`, { waitUntil: 'networkidle' })
  await page
    .locator('[data-ecommerce-result][data-status="done"]')
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
    .catch(() => {})
  await page.locator('[data-ecommerce-extract-canvas]').first().click()
  await page.waitForURL(/\/canvas\//, { timeout: 15000 })
  const extractUrl = page.url()
  const extractBar = await page
    .locator('[data-lightbox-crop-bar]')
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  rec(
    g,
    '★★ 电商结果卡「局部重绘」→ 画布直接进入带上下文的提取选区',
    extractUrl.includes(`/canvas/${projectId}`) &&
      extractUrl.includes(`focus=${encodeURIComponent(copyNodeId)}`) &&
      extractUrl.includes('extract=1') &&
      (await page.locator('[data-lightbox][data-lightbox-mode="extract"]').count()) === 1 &&
      extractBar,
    `url=${extractUrl.replace(BASE, '')} 模式=${await page.locator('[data-lightbox]').getAttribute('data-lightbox-mode')} 选区块=${extractBar}`,
  )
  await page.keyboard.press('Escape')
  await sleep(250)

  /**
   * ③c 加文字/标注：同一个结果节点，直接打开标注编辑器。
   *
   * ⚠️ 2026-10-16：标注与旋转都已搬进**灯箱**（见 G107 那段的说明），所以判据是
   * 「灯箱在 + 里面有那一层」。`[data-annotate-layer]` 现在就是灯箱里那层画布。
   */
  await page.goto(`${BASE}/ecommerce/${projectId}`, { waitUntil: 'networkidle' })
  await page
    .locator('[data-ecommerce-result][data-status="done"]')
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
    .catch(() => {})
  await page.locator('[data-ecommerce-annotate-canvas]').first().click()
  await page.waitForURL(/\/canvas\//, { timeout: 15000 })
  const annotateLayer = await page
    .locator('[data-lightbox] [data-annotate-layer]')
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  rec(
    g,
    '★★ 电商结果卡「加文字/标注」→ 画布直接打开标注编辑器（灯箱里的标注画布）',
    page.url().includes('annotate=1') && annotateLayer,
    `url=${page.url().replace(BASE, '')} 标注层=${annotateLayer}`,
  )
  await page.keyboard.press('Escape')
  await sleep(250)

  /**
   * ③d 旋转：同一个结果节点，直接打开旋转与镜像编辑器。
   *
   * ⚠️ 锚点原先是 `[data-rotate-layer]`（那个独立全屏层 2026-10-16 已删除，旋转进了灯箱）。
   * 搬家时漏改这一条 —— 实测过它当时是**红的**（`旋转层=false`，10/11），改到
   * `[data-rotate-toolbar]` 后才对得上真实实现。
   */
  await page.goto(`${BASE}/ecommerce/${projectId}`, { waitUntil: 'networkidle' })
  await page
    .locator('[data-ecommerce-result][data-status="done"]')
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
    .catch(() => {})
  await page.locator('[data-ecommerce-rotate-canvas]').first().click()
  await page.waitForURL(/\/canvas\//, { timeout: 15000 })
  const rotateLayer = await page
    .locator('[data-lightbox] [data-rotate-toolbar]')
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  rec(
    g,
    '★★ 电商结果卡「旋转」→ 画布直接打开旋转与镜像编辑器（灯箱里的旋转条）',
    page.url().includes('rotate=1') && rotateLayer,
    `url=${page.url().replace(BASE, '')} 旋转层=${rotateLayer}`,
  )
  await page.keyboard.press('Escape')
  await sleep(250)

  /**
   * ③ 找不到的节点：**什么都不做**，也不崩。
   *
   * 为什么不许"甩到 (0,0)"或报错：这个 id 随时可能是被删掉的旧节点
   * （漫剧那一镜的 `nodeId` 是缓存不是真相），用户看到的应当是一个正常打开的画布。
   */
  /**
   * ⚠️ 判据要**同条件对照**，不能拿"聚焦之后那一刻"比。
   *
   * 第一次写的是"先在聚焦状态下量一次，再 goto 带假 focus 的地址量一次，两次位置必须相同" ——
   * 它红了（665,400 → 604,195），但**红的理由不对**：`page.goto` 是整页重载，
   * 视口本来就会回到"按项目存储的那一份"。那样量的是**视口持久化**，不是"空 focus 做没做事"。
   * 正确的对照：**两次同样条件的加载**（一次不带 focus、一次带假 focus）表现必须一致。
   */
  await page.goto(`${BASE}/canvas/${projectId}`, { waitUntil: 'networkidle' })
  await page.waitForSelector(`[data-node-id="${nodeId}"]`, { timeout: 15000 }).catch(() => {})
  await sleep(900)
  const boxPlain = await nodeBox(nodeId)
  const panelPlain = await page.locator('[data-creation-panel]').count()

  await page.goto(`${BASE}/canvas/${projectId}?focus=no-such-node-g138`, {
    waitUntil: 'networkidle',
  })
  await page.waitForSelector(`[data-node-id="${nodeId}"]`, { timeout: 15000 }).catch(() => {})
  await sleep(900)
  const boxBogus = await nodeBox(nodeId)
  rec(
    g,
    '★★ 找不到那个节点时什么都不做：与"不带 focus 打开"表现**完全一致**（不崩、不乱选中、不乱动视口）',
    (await page.locator('[data-canvas-surface]').count()) === 1 &&
      (await page.locator('[data-creation-panel]').count()) === panelPlain &&
      !!boxPlain &&
      !!boxBogus &&
      boxBogus.cx === boxPlain.cx &&
      boxBogus.cy === boxPlain.cy &&
      pageErrors.length === 0,
    boxPlain && boxBogus
      ? `不带 focus=${boxPlain.cx},${boxPlain.cy}（面板 ${panelPlain}） · 假 focus=${boxBogus.cx},${boxBogus.cy}（面板 ${await page.locator('[data-creation-panel]').count()}）`
      : pageErrors.join(' | '),
  )

  // ④ 漫剧：某一镜的节点在画布上时，卡片上也有同一个入口，且指向这一镜
  const sbProjectId = 'proj-g138-storyboard'
  const sbNodeId = 'node-g138-shot'
  const seededG138 = await page.evaluate(
    ({ projectId: pid, nodeId: nid }) => {
      const now = Date.now()
      const nodes = [
        {
          id: nid,
          projectId: pid,
          type: 'generation',
          parentId: null,
          x: 520,
          y: 360,
          w: 240,
          h: 240,
          title: '第一镜',
          disabled: false,
          data: { mode: 'image', prompt: '雨夜街道', ratio: '16:9', count: 1 },
        },
      ]
      const storyboards = [
        {
          id: pid,
          projectId: pid,
          updatedAt: now,
          doc: {
            projectId: pid,
            sourceText: '',
            script: { title: '聚焦测试', logline: '', body: '' },
            characters: [],
            scenes: [],
            episodes: [{ id: 'ep-g138', title: '第一集', summary: '' }],
            shots: [
              {
                id: 'shot-g138',
                episodeId: 'ep-g138',
                scene: '雨夜街道',
                dialogue: '',
                durationSec: 3,
                prompt: 'rainy street',
                nodeId: nid,
              },
            ],
            updatedAt: now,
          },
        },
      ]
      return { nodes, storyboards }
    },
    { projectId: sbProjectId, nodeId: sbNodeId },
  )
  await sharedBulkPut(page, 'nodes', seededG138.nodes)
  await sharedBulkPut(page, 'storyboards', seededG138.storyboards)
  await page.goto(`${BASE}/storyboard/${sbProjectId}`, { waitUntil: 'networkidle' })
  await sleep(1200)
  const locateCount = await page.locator('[data-storyboard-shot-locate]').count()
  await page
    .locator('[data-storyboard-shot-locate]')
    .first()
    .click()
    .catch(() => {})
  await page.waitForURL(/\/canvas\//, { timeout: 15000 }).catch(() => {})
  await page.waitForSelector(`[data-node-id="${sbNodeId}"]`, { timeout: 20000 }).catch(() => {})
  await sleep(300)
  const url4 = page.url()
  const box4 = await nodeBox(sbNodeId)
  rec(
    g,
    '★★★ 漫剧每一镜也有「在画布里定位」，点了同样是"带 focus 跳过去 + 居中选中"',
    locateCount === 1 &&
      url4.includes(`/canvas/${sbProjectId}`) &&
      url4.includes('focus=node-g138-shot') &&
      !!box4 &&
      box4.selected &&
      Math.abs(box4.cx - box4.scx) <= 3 &&
      Math.abs(box4.cy - box4.scy) <= 3,
    `按钮=${locateCount} 落地=${url4.replace(BASE, '')} ${box4 ? `中心差=(${box4.cx - box4.scx},${box4.cy - box4.scy})` : '找不到节点'}`,
  )

  await page.screenshot({ path: `${OUT}/138-g138-focus-node.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G152 键盘微移与键盘改尺寸（§4.5「拖拽替代」/ §6.20；对账 #449）：
//   ① 基础：点一下节点 = 选中 + 开箱 240×192
//   ② **普通方向键只换选中、坐标一像素都不动**（这条是既有缺陷的回归锚点：
//      修前 React Flow 自带那套会顺手挪 5px —— 见 `.playwright-verify/probe-rf-arrow-move.mjs`）
//   ③ `Alt + 方向键` 微移**正好 1px**（修前实测 6px = 我们的 1 + RF 的 5），
//      且**仍然是同一个节点被选中**（没落到普通方向键那条分支）
//   ④ `Shift` 档一次 10px；⑤ 页面**没有被导航走**（Chromium 把 Alt+←/→ 当后退 / 前进）
//   ⑥ 两下微移合并成**一步撤销**（coalesce 的事务边界）
//   ⑦ `Ctrl + Alt + 方向键` 改尺寸：宽 ±1px、位置一动不动（修前位置会 +5）
//   ⑧ 放大后一路收回：**正好停在最小宽度 240**（§6.6），不派发空命令
//
//   量的是**库里持久化的 x/y/w/h**，不是屏幕坐标 —— 屏幕坐标会被视口平移污染
//   （第一版就是这么误判成"+6px"的：其中 5px 其实是节点自己真被挪了，
//   但也只有读库才能把"节点动了"和"视口动了"分开）。
// ────────────────────────────────────────────────────────────
async function g152(browser) {
  const g = 'G152 键盘微移与改尺寸'
  const ctx = await newCtx(browser, { viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await sleep(400)
  // 模板「文生图」：提示词 + 图片生成两个节点，生成节点默认就是最小尺寸 240×192
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)
  const projectUrl = page.url()

  const selectedIds = () =>
    page.$$eval('[data-node-selected]', (els) => els.map((e) => e.getAttribute('data-node-id')))
  /** 库里那一行（权威值）。落库走 800ms 防抖 ⇒ 每次读之前先等过它 */
  const rowOf = async (id) => {
    const row = await sharedRow(page, 'nodes', id)
    return row ? { x: row.x, y: row.y, w: row.w, h: row.h } : null
  }
  const settle = () => sleep(1100)
  const waitPersistedWidth = async (nodeId, expected, timeoutMs = 10000) => {
    const started = Date.now()
    let row = await rowOf(nodeId)
    while (row?.w !== expected && Date.now() - started < timeoutMs) {
      await sleep(250)
      row = await rowOf(nodeId)
    }
    return row
  }
  const memoryRect = (nodeId) =>
    page.evaluate((id) => {
      const read = window.__canvasDebug
      if (typeof read !== 'function') return null
      const node = read().nodes.find((entry) => entry.id === id)
      return node ? { x: node.x, y: node.y, w: node.w, h: node.h } : null
    }, nodeId)

  const genId = await page
    .locator('[data-node-type="generation"]')
    .first()
    .getAttribute('data-node-id')
  const promptId = await page
    .locator('[data-node-type="prompt"]')
    .first()
    .getAttribute('data-node-id')
  await page.locator(`[data-node-id="${genId}"]`).click({ position: { x: 20, y: 20 } })
  await settle()
  const sel0 = await selectedIds()
  rec(
    g,
    '★ 基础：点一下节点 = 选中（后面每条判据的前提）',
    sel0.length === 1 && sel0[0] === genId,
    `选中=${JSON.stringify(sel0)}`,
  )

  const base = await rowOf(genId)
  rec(
    g,
    '★ 开箱尺寸 = 最小尺寸 240×192（下面的"收回"才有明确终点）',
    base.w === 240 && base.h === 192,
    `${base.w}×${base.h}`,
  )

  // ② 普通方向键：只换选中，坐标不许动（既有缺陷的回归锚点）
  await page.locator(`[data-node-id="${promptId}"]`).click({ position: { x: 20, y: 20 } })
  await settle()
  const promptBefore = await rowOf(promptId)
  await page.keyboard.press('ArrowRight')
  await settle()
  const promptAfter = await rowOf(promptId)
  const selAfterNav = await selectedIds()
  rec(
    g,
    '★★★ 普通方向键只换选中，**坐标一个像素都不动**（修前 React Flow 会顺手挪 5px）',
    promptBefore.x === promptAfter.x &&
      promptBefore.y === promptAfter.y &&
      selAfterNav.length === 1 &&
      selAfterNav[0] !== promptId,
    `x ${promptBefore.x}→${promptAfter.x} y ${promptBefore.y}→${promptAfter.y} 选中=${selAfterNav.join(',')}`,
  )

  // ③ 微移：Alt + →（正好 1px）
  await page.locator(`[data-node-id="${genId}"]`).click({ position: { x: 20, y: 20 } })
  await settle()
  const moveBase = await rowOf(genId)
  await page.keyboard.press('Alt+ArrowRight')
  await settle()
  const afterRight = await rowOf(genId)
  const selAfterMove = await selectedIds()
  rec(
    g,
    '★★★ `Alt + →` 微移**正好 1px**（修前实测 6px），而且选中的还是同一个节点',
    afterRight.x - moveBase.x === 1 &&
      afterRight.y === moveBase.y &&
      selAfterMove.length === 1 &&
      selAfterMove[0] === genId,
    `x ${moveBase.x}→${afterRight.x}（期望 +1）选中=${selAfterMove.join(',')}`,
  )

  // ④ 加速档：Shift + Alt + ↓
  await page.keyboard.press('Shift+Alt+ArrowDown')
  await settle()
  const afterDown = await rowOf(genId)
  rec(
    g,
    '★★ `Shift + Alt + ↓` 一次正好 10px',
    afterDown.y - afterRight.y === 10,
    `y ${afterRight.y}→${afterDown.y}（期望 +10）`,
  )

  // ⑤ 页面没有被导航走
  rec(
    g,
    '★★★ 页面没有被导航走（`Alt + ←/→` 在 Chromium 里是后退 / 前进）',
    page.url() === projectUrl,
    `url=${page.url()}`,
  )

  // ⑥ 两步微移合并成一步撤销
  await page.keyboard.press('Control+z')
  await settle()
  const afterUndo = await rowOf(genId)
  rec(
    g,
    '★★★ 两下微移合并成**一步撤销**（按一次 Ctrl+Z 就回到原位）',
    afterUndo.x === moveBase.x && afterUndo.y === moveBase.y,
    `(${moveBase.x},${moveBase.y}) → (${afterUndo.x},${afterUndo.y})`,
  )

  // ⑦ 键盘改尺寸：宽 +1，位置不动
  const beforeResize = await rowOf(genId)
  await page.keyboard.press('Control+Alt+ArrowRight')
  await settle()
  const wider = await rowOf(genId)
  rec(
    g,
    '★★★ `Ctrl + Alt + →` 宽度 +1px，**位置一动不动**（修前位置会 +5px）',
    wider.w - beforeResize.w === 1 && wider.x === beforeResize.x && wider.y === beforeResize.y,
    `w ${beforeResize.w}→${wider.w} 位置 (${beforeResize.x},${beforeResize.y})→(${wider.x},${wider.y})`,
  )

  await page.keyboard.press('Control+z')
  await settle()
  const afterResizeUndo = await rowOf(genId)
  rec(
    g,
    '★★★ 撤销一步回到原尺寸',
    afterResizeUndo.w === beforeResize.w,
    `w ${wider.w} → ${afterResizeUndo.w}（原本 ${beforeResize.w}）`,
  )

  // ⑧ 放大 200 再一路收回：正好停在最小宽度
  const growMemory = []
  for (let i = 0; i < 20; i += 1) {
    await page.keyboard.press('Shift+Control+Alt+ArrowRight')
    await sleep(20)
    growMemory.push((await memoryRect(genId))?.w ?? null)
  }
  const grownMemory = growMemory.at(-1)
  const grown = await waitPersistedWidth(genId, grownMemory ?? NaN)
  const shrinkMemory = []
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press('Shift+Control+Alt+ArrowLeft')
    await sleep(20)
    shrinkMemory.push((await memoryRect(genId))?.w ?? null)
  }
  const floored = await waitPersistedWidth(genId, 240)
  rec(
    g,
    '★★★ 放大 200 后一路收回：**正好停在最小宽度 240**（再按也不动）',
    grown.w === beforeResize.w + 200 &&
      floored.w === 240 &&
      growMemory.at(-1) === beforeResize.w + 200 &&
      shrinkMemory.at(-1) === 240,
    `放大后=${grown.w}/${growMemory.at(-1)} 收到=${floored.w}/${shrinkMemory.at(-1)} 下限期望=240`,
  )

  /**
   * ★ E2E-12 的另一半：**只靠键盘**把节点连起来（对账 #472）。
   *
   * 为什么补在这组：E2E-12 的 Then 要求"仅键盘完成 建节点 → **连接** → 生成"。
   * 实测（`probe-keyboard-connect.mjs`）建节点与键盘选中都是通的，唯独"连接"断掉 ——
   * 端点是 `tabIndex=-1`、空白松手菜单只能由拖拽触发。现在 `L` 复用同一个 `LinkMenu`。
   */
  const beforeNodes = await page.locator('[data-node-id]').count()
  const beforeEdges = await page.locator('[data-edge]').count()
  await page.keyboard.press('KeyL')
  const menuShown = await page
    .locator('[data-link-menu]')
    .waitFor({ state: 'visible', timeout: 3000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '★ 按 L 打开「可连接菜单」（拉端点连线的键盘替代操作）', menuShown)
  const firstFocused = await page.evaluate(
    () => document.activeElement?.getAttribute('role') === 'menuitem',
  )
  rec(g, '★ 焦点被收进菜单的第一项（方向键才会作用在菜单上）', menuShown && firstFocused)
  // 用方向键走到「新建并连接」那一段（不赌它是第几项）
  let onSection = false
  for (let i = 0; i < 8 && !onSection; i += 1) {
    onSection = await page.evaluate(
      () => !!document.activeElement?.closest('[data-link-menu-section="create"]'),
    )
    if (!onSection) {
      await page.keyboard.press('ArrowDown')
      await sleep(120)
    }
  }
  rec(g, '★ 方向键能在菜单项之间移动（走到「新建并连接」段）', onSection)
  await page.keyboard.press('Enter')
  await sleep(1000)
  const afterNodes = await page.locator('[data-node-id]').count()
  const afterEdges = await page.locator('[data-edge]').count()
  rec(
    g,
    '★★ 回车就"建出来并连上"（键盘把连接这一步走完）',
    afterNodes === beforeNodes + 1 && afterEdges === beforeEdges + 1,
    `节点 ${beforeNodes}→${afterNodes}｜连线 ${beforeEdges}→${afterEdges}`,
  )
  const focusBack = await page.evaluate(
    () => !document.activeElement?.closest('[data-link-menu]'),
  )
  rec(g, '★ 菜单关掉后焦点不在已卸载的菜单里', focusBack)

  await page.screenshot({ path: `${OUT}/152-g152-boxkeys.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

async function g170(browser) {
  const g = 'G170 平移缩放后挥刀'
  const ctx = await newCtx(browser, { viewport: { width: 1440, height: 900 } })
  try {
    const page = await ctx.newPage()
    await gotoProjects(page)
    await page.locator('[data-template="text2img"]').click()
    await page.waitForURL(/\/canvas\//)
    await page.locator('[data-node-id]').first().waitFor()
    const pid = page.url().split('/canvas/')[1]
    if (process.env.KNIFE_PHOTO_BENCH) {
      const { knifePhotoBench } = await import('../knifePhotoBench.mjs')
      await knifePhotoBench(page, pid, process.env.KNIFE_PHOTO_BENCH)
      rec(g, `16 张不同真图 + ${process.env.KNIFE_EDGE_COUNT ?? 50} 条线：三轮空划、命中与撤销`, true)
      return
    }
    await page.evaluate(async pid => {
      const { createSharedStorage } = await import('/src/platform/web/sharedStorage.ts')
      const db = createSharedStorage()
      const prefix = `${pid}-knife-`
      for (let i = 0; i < 4; i++) {
        for (const [side, x] of [['a', 150], ['b', 750]]) {
          await db.put('nodes', { id: prefix + side + i, projectId: pid, type: 'prompt', parentId: null,
            x, y: 60 + 170 * i, w: 200, h: 120, title: side + i, disabled: false, data: { text: 'test' } })
        }
        await db.put('edges', { id: prefix + i, projectId: pid, source: prefix + 'a' + i, target: prefix + 'b' + i })
      }
    }, pid)
    await page.reload()
    await page.locator(`[data-edge="${pid}-knife-3"]`).waitFor({ state: 'attached' })
    const ids = () => page.locator('[data-edge]').evaluateAll(es => es.map(e => e.dataset.edge).sort())
    const initial = await ids()
    if (process.env.KNIFE_UI_EVIDENCE) {
      const dir=process.env.KNIFE_UI_EVIDENCE; mkdirSync(dir,{recursive:true})
      for(const [width,height] of [[1440,900],[1024,700]]) for(const theme of ['light','dark']) {
        await page.setViewportSize({width,height}); await page.evaluate(t=>localStorage.setItem('flow:theme',t),theme)
        await page.reload(); await page.locator(`[data-edge="${pid}-knife-0"]`).waitFor({state:'attached'})
        await page.mouse.move(610,320);await page.keyboard.down('Space');await page.locator('[data-knife-cursor]').waitFor({state:'attached'})
        const bounds=await page.locator(`[data-edge^="${pid}-knife-"]`).evaluateAll(es=>es.map(e=>e.getBoundingClientRect().top).sort((a,b)=>a-b))
        await page.mouse.move(650,bounds[0]-8);await page.mouse.down();await page.mouse.move(650,bounds[2]+8,{steps:1})
        const layer=page.locator('[data-edge-cut]');await layer.waitFor({state:'attached'})
        const preview=await layer.evaluate(el=>({cuts:Number(el.dataset.edgeCut), paths:el.querySelectorAll('path').length, subpaths:[...el.querySelectorAll('path')].reduce((n,p)=>n+(p.getAttribute('d').match(/M/g)||[]).length,0)}))
        rec(g,'三条线保留六段残影 '+width+theme,preview.cuts===3 && preview.subpaths===6,JSON.stringify(preview))
        await page.screenshot({path:`${dir}/${width}-${theme}.png`});await page.mouse.up();await page.keyboard.up('Space');await page.keyboard.press('Control+z');await sleep(600)
      }
      rec(g,'四种视口/主题刀具态留证',true);return
    }
    const realLoad = process.env.KNIFE_REAL_IMAGES === '1'
    const imported = []
    if (realLoad) {
      const surface = page.locator('[data-canvas-surface]')
      for (const [file, mime, y] of [
        ['scripts/fixtures/mediapipe-portrait.jpg', 'image/jpeg', 160],
        ['review/2026-11-18-multi-drag-release/fixture-calligraphy.png', 'image/png', 480],
      ]) {
        const before = await page.locator('[data-node-id]').evaluateAll(es => es.map(e => e.dataset.nodeId))
        const dt = await page.evaluateHandle(({b64, mime, file}) => {
          const d = new DataTransfer()
          d.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], file, {type:mime}))
          return d
        }, {b64:readFileSync(file).toString('base64'), mime, file:file.split('/').pop()})
        await surface.dispatchEvent('drop', { dataTransfer:dt, clientX:1060, clientY:y })
        await dt.dispose()
        const img = await page.waitForFunction(before => [...document.querySelectorAll('[data-node-id] img')].find(i =>
          !before.includes(i.closest('[data-node-id]').dataset.nodeId) && i.complete && i.naturalWidth > 0), before)
        imported.push(await img.evaluate(i => i.closest('[data-node-id]').dataset.nodeId))
      }
    }
    const v0 = await readViewport(page)
    await page.mouse.move(680, 420)
    await page.mouse.wheel(0, 260)
    await sleep(350)
    const v1 = await readViewport(page)
    await page.mouse.move(460, 160)
    await page.mouse.down({ button: 'middle' })
    await page.mouse.move(530, 195, { steps: 8 })
    await page.mouse.up({ button: 'middle' })
    await sleep(250)
    const v2 = await readViewport(page)
    rec(g, '滚轮真实缩小且中键平移', v1.zoom < v0.zoom && Math.abs(v2.x-v1.x)>30 && Math.abs(v2.y-v1.y)>15, JSON.stringify([v0,v1,v2]))
    const points = await page.locator(`[data-edge^="${pid}-knife-"]`).evaluateAll(es => es.map(e => {
      const p = e.getPointAtLength(e.getTotalLength()/2).matrixTransform(e.getScreenCTM())
      return { x:p.x, y:p.y, id:e.dataset.edge }
    }).sort((a,b) => a.y-b.y))
    const [first,,third] = points
    const hit = new Set(points.slice(0,3).map(p => p.id))
    const remaining = initial.filter(id => !hit.has(id))
    if (realLoad) {
      const evidence = await page.evaluate(ids => ids.map(id => {
        const img = document.querySelector(`[data-node-id="${id}"] img`)
        const r = img.getBoundingClientRect()
        return { width:img.naturalWidth, height:img.naturalHeight, visible: img.complete && r.width>0 && r.height>0 &&
          document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('[data-node-id]')?.dataset.nodeId===id }
      }), imported)
      rec(g,'两张不同真实素材均解码且中心可见', evidence.length===2 && evidence.every(i=>i.visible && i.width>0), JSON.stringify(evidence))
      for (let round=1; round<=3; round++) {
        await page.mouse.move(first.x, first.y-18)
        await page.keyboard.down('Space')
        await page.mouse.down()
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(t => {
          window.knifeFrames = []; let last=t
          const tick = now => { window.knifeFrames.push(now-last); last=now; window.knifeRaf=requestAnimationFrame(tick) }
          window.knifeRaf=requestAnimationFrame(tick); resolve()
        })))
        await page.mouse.move(third.x, third.y+18, {steps:48})
        await page.mouse.up()
        const ms = await page.evaluate(() => { cancelAnimationFrame(window.knifeRaf); return window.knifeFrames })
        await page.keyboard.up('Space')
        const sorted=[...ms].sort((a,b)=>a-b)
        const actual=await ids()
        rec(g,`真图挥刀第 ${round} 轮：采样且只切三线`,ms.length>=10 && JSON.stringify(actual)===JSON.stringify(remaining),
          JSON.stringify({frames:ms.length,p95:sorted[Math.ceil(ms.length*.95)-1],max:sorted.at(-1),ms}))
        await page.keyboard.press('Control+z'); await sleep(350)
      }
    }
    await page.mouse.move(first.x, first.y-18)
    await page.keyboard.down('Space')
    await page.locator('[data-knife-cursor]').waitFor({state:'attached'})
    await page.mouse.down()
    // Moving focus between controls in this document is not leaving the window.
    const focusMoved=await page.evaluate(()=>{const buttons=[...document.querySelectorAll('button:not(:disabled)')].filter(el=>el.getClientRects().length>0);buttons[0].focus({preventScroll:true});buttons[1].focus({preventScroll:true});const moved=document.activeElement===buttons[1] && document.hasFocus();buttons[1].blur();return moved})
    rec(g,'挥刀期间焦点在同一窗口内移动',focusMoved)
    await page.mouse.move(third.x, third.y+18, { steps: 5 })
    await page.mouse.up()
    await page.keyboard.up('Space')
    const check = async (label, expected) => {
      await sleep(350)
      const actual = await ids()
      rec(g, label, JSON.stringify(actual) === JSON.stringify(expected), JSON.stringify(actual))
    }
    await check('一刀只命中前三条', remaining)
    await page.keyboard.press('Control+z')
    await check('一次撤销恢复全部原线', initial)
    await page.keyboard.press('Control+Shift+z')
    await check('一次重做仍保留原第四条', remaining)
    for (const reason of ['松开空格', '窗口失焦事件', '指针取消', ...(process.env.KNIFE_WINDOW_CHECK === '1' ? ['真实切窗'] : [])]) {
      await page.keyboard.press('Control+z')
      await page.mouse.move(first.x, first.y-18)
      await page.keyboard.down('Space')
      await page.locator('[data-knife-cursor]').waitFor({state:'attached'})
      await page.mouse.down()
      await page.mouse.move(first.x, first.y+18, {steps:3})
      const pending = page.locator(`[data-edge="${first.id}"][data-knife-pending]`)
      rec(g,reason+'前原边保留但预览已隐藏',await pending.count()===1 && !(await pending.isVisible()) && (await ids()).length===initial.length)
      if (reason === '松开空格') await page.keyboard.up('Space')
      else if (reason === '指针取消') await page.locator('[data-canvas-surface]').dispatchEvent('pointercancel', {pointerId:1, pointerType:'mouse'})
      else if (reason === '真实切窗') {
        const pageCDP=await ctx.newCDPSession(page)
        await pageCDP.send('Emulation.setFocusEmulationEnabled',{enabled:false}); await page.bringToFront()
        await page.waitForFunction(()=>document.hasFocus(),null,{timeout:5000})
        await page.evaluate(() => { window.knifeTrustedBlur=false; window.addEventListener('blur',e=>{window.knifeTrustedBlur=e.isTrusted},{once:true}) })
        const cdp=await browser.newBrowserCDPSession()
        const {targetId}=await cdp.send('Target.createTarget',{url:'about:blank',newWindow:true})
        try {
          await cdp.send('Target.activateTarget',{targetId})
          await page.waitForFunction(()=>window.knifeTrustedBlur && !document.hasFocus(),null,{timeout:8000})
          rec(g,'切换到独立窗口产生可信失焦',true)
        } finally { await cdp.send('Target.closeTarget',{targetId}); await cdp.detach(); await page.bringToFront(); await pageCDP.detach() }
      }
      else await page.evaluate(() => window.dispatchEvent(new Event('blur')))
      if (reason !== '指针取消') await page.locator('[data-knife-cursor]').waitFor({state:'detached'})
      await page.mouse.move(third.x, third.y+18, {steps:5})
      await page.mouse.up()
      await page.keyboard.up('Space')
      const onlyFirst = initial.filter(id => id !== first.id)
      await check(reason + '后按住鼠标划过其它线不继续切', onlyFirst)
      await page.keyboard.down('Space')
      await page.locator('[data-knife-cursor]').waitFor({state:'attached'})
      await page.mouse.move(first.x,first.y-18,{steps:8})
      await page.keyboard.up('Space')
      await check(reason + '后不按左键重新拿刀不能误切',onlyFirst)
      await page.keyboard.press('Control+z')
      await check(reason + '前的切线可一次撤销', initial)
      // 恢复本轮中断前的历史状态，下一轮再次从完整夹具开始。
      await page.keyboard.press('Control+Shift+z')
    }

  } finally { await ctx.close() }
}

async function g171(browser) {
  const g = 'G171 美工刀切容器子边'
  const ctx = await newCtx(browser, { viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error)))
  try {
    await gotoProjects(page)
    await page.locator('[data-new-card]').first().click()
    await page.locator('[data-new-project-choice="canvas"]').first().click()
    await page.waitForURL(/\/canvas\//)
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'attached', timeout: 20_000 })
    const pid = page.url().split('/canvas/')[1]
    await page.evaluate(async (projectId) => {
      const { createSharedStorage } = await import('/src/platform/web/sharedStorage.ts')
      const db = createSharedStorage()
      await db.put('nodes', {
        id: 'knife-group', projectId, type: 'group', parentId: null,
        x: 180, y: 200, w: 500, h: 300, title: 'Group', disabled: false, data: { label: 'Group' },
      })
      await db.put('nodes', {
        id: 'knife-child', projectId, type: 'generation', parentId: 'knife-group',
        x: 24, y: 24, w: 260, h: 200, title: 'Child', disabled: false,
        data: { mode: 'image', prompt: 'child', linkedPromptNodeIds: [], channelId: 'mock', model: 'mock-image' },
      })
      await db.put('nodes', {
        id: 'knife-external', projectId, type: 'generation', parentId: null,
        x: 920, y: 320, w: 260, h: 200, title: 'External', disabled: false,
        data: { mode: 'image', prompt: 'external', linkedPromptNodeIds: [], channelId: 'mock', model: 'mock-image' },
      })
      await db.put('edges', {
        id: 'edge-child-external', projectId, source: 'knife-child', target: 'knife-external',
        sourcePort: 'output', targetPort: 'input',
      })
    }, pid)
    await page.reload({ waitUntil: 'domcontentloaded' })
    const childEdge = page.locator('[data-child-edge="edge-child-external"]')
    await childEdge.waitFor({ state: 'attached', timeout: 20_000 })
    rec(g, '子边视觉路径携带真实边 ID', (await childEdge.getAttribute('data-edge')) === 'edge-child-external')

    const cut = await page.evaluate(() => {
      const path = document.querySelector('[data-child-edge="edge-child-external"]')
      if (!(path instanceof SVGPathElement)) return null
      const matrix = path.getScreenCTM()
      if (!matrix) return null
      const total = path.getTotalLength()
      for (let index = 3; index < 18; index += 1) {
        const t = index / 20
        const point = path.getPointAtLength(total * t)
        const nearby = path.getPointAtLength(total * Math.min(0.99, t + 0.01))
        const screen = {
          x: matrix.a * point.x + matrix.c * point.y + matrix.e,
          y: matrix.b * point.x + matrix.d * point.y + matrix.f,
        }
        const next = {
          x: matrix.a * nearby.x + matrix.c * nearby.y + matrix.e,
          y: matrix.b * nearby.x + matrix.d * nearby.y + matrix.f,
        }
        if (document.elementFromPoint(screen.x, screen.y)?.closest('[data-node-id]')) continue
        const dx = next.x - screen.x
        const dy = next.y - screen.y
        const length = Math.hypot(dx, dy) || 1
        const nx = -dy / length
        const ny = dx / length
        return {
          start: { x: screen.x - nx * 38, y: screen.y - ny * 38 },
          end: { x: screen.x + nx * 38, y: screen.y + ny * 38 },
        }
      }
      return null
    })
    if (!cut) {
      rec(g, '找到未被节点覆盖的子边横切位置', false)
    } else {
      await page.mouse.move(cut.start.x, cut.start.y)
      await page.keyboard.down('Space')
      await page.locator('[data-knife-cursor]').waitFor({ state: 'attached', timeout: 5000 })
      await page.mouse.down()
      await page.mouse.move(cut.end.x, cut.end.y, { steps: 18 })
      const pending = await page.locator('[data-edge="edge-child-external"][data-knife-pending]').count()
      const preview = await page.locator('[data-edge-cut-id="edge-child-external"]').count()
      rec(g, '子边进入美工刀命中与断线预览', pending === 1 && preview === 1, JSON.stringify({ pending, preview }))
      await page.mouse.up()
      await page.keyboard.up('Space')
      await sleep(450)
      rec(g, '松开后真实删除子边', (await page.locator('[data-child-edge="edge-child-external"]').count()) === 0)
      await page.keyboard.press('Control+z')
      await sleep(450)
      rec(g, '一次撤销恢复子边', (await page.locator('[data-child-edge="edge-child-external"]').count()) === 1)
    }
    rec(g, '无未捕获异常', errors.length === 0, errors.join(' | '))
  } finally {
    await ctx.close()
  }
}
// ────────────────────────────────────────────────────────────
// G169 框选多节点拖动：**松手那一刻不许再有人挪**（用户 2026-11-18 偶发：
//      「框选多个节点，移动的时候松开鼠标会有一张图片移动了位置，好像多了一个步骤」）
// ────────────────────────────────────────────────────────────
async function g169(browser) {
  const g = 'G169 框选拖动松手不再跳'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, 'no pageerror', false, String(e).slice(0, 120)))
  /** `createProject()` 2026-11-18 已失效（#1147），走模板再清场 */
  await gotoProjects(page)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await page.locator('[data-node-id]').first().waitFor({ state: 'attached', timeout: 20000 })
  await sleep(900)
  for (const id of await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-node-id')))) {
    await page.locator('[data-node-id="' + id + '"]').click({ position: { x: 40, y: 10 } })
    await sleep(250)
    await page.keyboard.press('Delete')
    await sleep(250)
  }

  const posOf = async (id) => {
    const box = await page.locator('[data-node-id="' + id + '"]').boundingBox()
    return box ? { x: Math.round(box.x), y: Math.round(box.y) } : null
  }
  /**
   * 抖动（`SMOKE_JITTER=1` 才开）：偶发问题常躲在"恰好某个像素/某个时序"上。
   * 每次跑随一点位移，20 次连跑就等于扫一片几何 + 时序的组合；断言全是相对量，不受影响。
   */
  const jitter = () => (process.env.SMOKE_JITTER === '1' ? Math.round((Math.random() - 0.5) * 40) : 0)

  /* 2×2 紧挨的四张（截图那种二十来像素的缝，拖动会触发吸附）+ 一张「半进框」的邻居 */
  const ids = []
  let cell = { w: 260, h: 170 }
  for (let i = 0; i < 4; i += 1) {
    await addNodeViaToolbar(page, 'prompt')
    await sleep(350)
    const id = await page.locator('[data-node-type="prompt"]').last().getAttribute('data-node-id')
    ids.push(id)
    const box = await page.locator('[data-node-id="' + id + '"]').boundingBox()
    cell = { w: Math.round(box.width), h: Math.round(box.height) }
    await moveNode(page, id, 250 + (i % 2) * (cell.w + 20), 140 + Math.floor(i / 2) * (cell.h + 20))
  }
  await addNodeViaToolbar(page, 'prompt')
  await sleep(350)
  const neighbour = await page.locator('[data-node-type="prompt"]').last().getAttribute('data-node-id')
  await moveNode(page, neighbour, 250 + cell.w + 20 + cell.w + 40, 140)
  await clickBlankCanvas(page)
  await sleep(300)

  const read = async (nodeIds = ids, sideId = neighbour) => {
    const out = []
    for (const id of nodeIds) out.push(await posOf(id))
    if (sideId) out.push(await posOf(sideId))
    return out
  }

  const marquee = async (x2, y2, from = { x: 170, y: 100 }) => {
    await page.keyboard.down('Control')
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(x2, y2, { steps: 16 })
    await page.mouse.up()
    await page.keyboard.up('Control')
  }

  /** 一轮：框选 →（可选停顿）→ 拖 → 鼠标还按着量一次 → 松手再量一次 */
  const runVariant = async (
    label,
    { settle = 400, marqueeTo, marqueeFrom, drag, nodeIds = ids, sideId = neighbour },
  ) => {
    await clickBlankCanvas(page)
    await sleep(250)
    await marquee(marqueeTo.x + jitter(), marqueeTo.y + jitter(), marqueeFrom)
    if (settle) await sleep(settle)
    const before = await read(nodeIds, sideId)
    const grab = await page.locator('[data-node-id="' + nodeIds[0] + '"]').boundingBox()
    /* 抓点按节点尺寸取比例：低缩放下节点可能只有几十像素宽，写死 60 会落到节点外面 */
    const from = {
      x: Math.round(grab.x + grab.width / 2),
      y: Math.round(grab.y + Math.min(14, grab.height * 0.35)),
    }
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    const dragDx = drag.dx + jitter()
    const dragDy = drag.dy + jitter()
    await page.mouse.move(from.x + dragDx, from.y + dragDy, { steps: 14 })
    await sleep(280)
    const during = await read(nodeIds, sideId)
    await page.mouse.up()
    await sleep(500)
    const after = await read(nodeIds, sideId)
    const moveDeltas = during.map((point, index) => ({
      dx: point.x - before[index].x,
      dy: point.y - before[index].y,
    }))
    const releaseJumps = after.map((point, index) => ({
      dx: point.x - during[index].x,
      dy: point.y - during[index].y,
    }))
    rec(
      g,
      label + '：四张同步位移',
      moveDeltas.slice(0, 4).every((delta) => Math.abs(delta.dx) > 60) &&
        new Set(moveDeltas.slice(0, 4).map((delta) => delta.dx + ',' + delta.dy)).size === 1,
      JSON.stringify(moveDeltas),
    )
    rec(
      g,
      '★★ ' + label + '：松手那一刻谁都不许再动',
      releaseJumps.every((jump) => Math.abs(jump.dx) <= 1 && Math.abs(jump.dy) <= 1),
      JSON.stringify(releaseJumps),
    )
    return { moveDeltas, releaseJumps, after }
  }

  const insideRight = 250 + (cell.w + 20) * 2 - 30
  const insideBottom = 140 + (cell.h + 20) * 2 - 30

  /* V1：框完立刻拖（用户最常干的事） */
  await runVariant('V1 框完立刻拖', {
    settle: 0,
    marqueeTo: { x: insideRight, y: insideBottom },
    drag: { dx: 150, dy: 110 },
  })

  /* V2：框完停一下再拖（对照组） */
  await runVariant('V2 停顿后拖', {
    settle: 1200,
    marqueeTo: { x: insideRight, y: insideBottom },
    drag: { dx: -120, dy: -90 },
  })

  /* V3：框压住右邻居**一半**再拖 —— 邻居没被选中就必须一动不动 */
  const partialRight = 250 + cell.w + 20 + Math.round(cell.w / 2)
  const partial = await runVariant('V3 框压住半张邻居', {
    settle: 400,
    marqueeTo: { x: partialRight, y: insideBottom },
    drag: { dx: 140, dy: 100 },
  })
  rec(
    g,
    '★★ V3：只压住一半的邻居不许被带走',
    Math.abs(partial.moveDeltas[4].dx) <= 1 &&
      Math.abs(partial.moveDeltas[4].dy) <= 1 &&
      Math.abs(partial.releaseJumps[4].dx) <= 1 &&
      Math.abs(partial.releaseJumps[4].dy) <= 1,
    JSON.stringify({ during: partial.moveDeltas[4], release: partial.releaseJumps[4] }),
  )

  /**
   * ── 第二段：换成**真图片节点**（用户那批是 1672×941 的图）再走一遍 ──
   * 提示词节点是"标准件"，图片节点的尺寸/渲染/解码时机都不一样，偶发问题常藏在这儿。
   */
  /* 先点空白清掉多选（多选浮层的 selection-rect 会拦住节点点击） */
  await clickBlankCanvas(page)
  await sleep(300)
  for (const id of [...ids, neighbour]) {
    await page.locator('[data-node-id="' + id + '"]').click({ position: { x: 40, y: 10 } })
    await sleep(200)
    await page.keyboard.press('Delete')
    await sleep(200)
  }
  await clickBlankCanvas(page)
  await sleep(250)

  const surface = page.locator('[data-canvas-surface]')
  /**
   * 真图：用**用户给的那张截图**（真实 PNG 字节、真实纹理与尺寸）当素材丢进画布，
   * 而不是脚本画的纯色块 —— 解码耗时、纹理、宽高比都跟真实现场一致。
   * 找不到文件时退回纯色 PNG，保证组不会因为缺文件而假绿/假红。
   */
  /** 仓库内固定素材（用户给的那张书法图，已随 review 目录入库），换机器也跑得出来 */
  const REAL_IMAGE_FIXTURE = resolvePath('review/2026-11-18-multi-drag-release/fixture-calligraphy.png')
  const realImageB64 = existsSync(REAL_IMAGE_FIXTURE)
    ? readFileSync(REAL_IMAGE_FIXTURE).toString('base64')
    : null
  rec(g, '第二段：真图素材来源', true, realImageB64 ? REAL_IMAGE_FIXTURE : '退化为纯色 PNG')
  const dropImage = async (screenX, screenY, color) => {
    const beforeIds = await page
      .locator('[data-node-id]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-node-id')))
    const dt = await page.evaluateHandle(
      ({ b64 }) => {
        const d = new DataTransfer()
        const bin = atob(b64)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
        d.items.add(new File([bytes], 'src.png', { type: 'image/png' }))
        return d
      },
      {
        b64: realImageB64 ?? solidPngBuffer(1672, 941, color).toString('base64'),
      },
    )
    const sbox = await surface.boundingBox()
    await surface.dispatchEvent('dragover', { dataTransfer: dt })
    await surface.dispatchEvent('drop', {
      dataTransfer: dt,
      clientX: Math.round(sbox.x) + screenX,
      clientY: Math.round(sbox.y) + screenY,
    })
    await sleep(1700)
    const afterIds = await page
      .locator('[data-node-id]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-node-id')))
    const fresh = afterIds.filter((id) => !beforeIds.includes(id))
    return fresh[fresh.length - 1]
  }

  const imageIds = []
  const colors = [
    [210, 90, 70],
    [70, 120, 210],
    [90, 180, 120],
    [200, 160, 70],
  ]
  for (let i = 0; i < 4; i += 1) {
    const id = await dropImage(300 + (i % 2) * 360, 200 + Math.floor(i / 2) * 280, colors[i])
    imageIds.push(id)
  }
  rec(g, '第二段：四张真图片节点已就位', imageIds.every(Boolean), JSON.stringify(imageIds))
  if (imageIds.every(Boolean)) {
    /* 摆成 2×2 紧挨（和用户截图一致） */
    let imageCell = { w: 320, h: 220 }
    for (let i = 0; i < 4; i += 1) {
      const box = await page.locator('[data-node-id="' + imageIds[i] + '"]').boundingBox()
      imageCell = { w: Math.round(box.width), h: Math.round(box.height) }
      await moveNode(
        page,
        imageIds[i],
        230 + (i % 2) * (imageCell.w + 18),
        140 + Math.floor(i / 2) * (imageCell.h + 18),
      )
    }
    await clickBlankCanvas(page)
    await sleep(300)
    const imageRight = 230 + (imageCell.w + 18) * 2 - 30
    const imageBottom = 140 + (imageCell.h + 18) * 2 - 30
    await runVariant('图片 V1 框完立刻拖', {
      settle: 0,
      marqueeTo: { x: imageRight, y: imageBottom },
      drag: { dx: 150, dy: 110 },
      nodeIds: imageIds,
      sideId: null,
    })
    await runVariant('图片 V2 停顿后拖', {
      settle: 1000,
      marqueeTo: { x: imageRight, y: imageBottom },
      drag: { dx: -120, dy: -90 },
      nodeIds: imageIds,
      sideId: null,
    })
    // Scale around the selection, then measure the actual screen bounds rather than reusing 1x coordinates.
    await clickBlankCanvas(page)
    const boxes = () => Promise.all(imageIds.map(id => page.locator(`[data-node-id="${id}"]`).boundingBox()))
    const initial = await boxes()
    await page.mouse.move(initial[0].x + initial[0].width, initial[0].y + initial[0].height)
    for (let i = 0; i < 12 && (await boxes())[0].width > initial[0].width * 0.45; i++) {
      await page.mouse.wheel(0, 200)
      await sleep(150)
    }
    const small = await boxes()
    const ratio = small[0].width / initial[0].width
    rec(g, '图片 V3：真实素材且已缩至原宽 45% 以下', Boolean(realImageB64) && ratio <= 0.45, String(ratio))
    await runVariant('图片 V3 低缩放', {
      marqueeFrom: { x: Math.min(...small.map(b => b.x)) - 15, y: Math.min(...small.map(b => b.y)) - 15 },
      marqueeTo: { x: Math.max(...small.map(b => b.x + b.width)) + 25, y: Math.max(...small.map(b => b.y + b.height)) + 25 },
      drag: { dx: 130, dy: 80 }, nodeIds: imageIds, sideId: null,
    })
  }


  await page.screenshot({ path: OUT + '/g169-release-jump.png' })
  await ctx.close()
}

export {
  g12,
  g13,
  g14,
  g15,
  g16,
  g17,
  g18,
  g19,
  g48,
  g56,
  g57,
  g58,
  g87,
  g93,
  g103,
  g113,
  g138,
  g152,
  g170,
  g171,
  g169,
}
