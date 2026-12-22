import { readFileSync } from 'node:fs'
import { STORE_BASE, OUT, rec, sleep, gradientPngBuffer, nodeCount, addNodeViaToolbar, genPanel, panelPrompt, configureGenPanel, pickParam, readNodeData, sharedRow, gotoProjects, moveNodeVia, moveNode, configureMockChannel, newCtx, blankPoint, addGenWithImage } from './support.mjs'

/**
 * G91 融合节点（产品文档 §6.23，2026-09-29）
 *
 * 这一组只测**浏览器里才成立**的东西，纯逻辑（几何、比例校验、计划组织）
 * 已经在 `domain/canvas/fusion/fusionPlan.test.ts`（25 项）里逐条钉过：
 *   - **两只口**（左原图 + 右侧一只共用口）的几何位置与「共用」属性；
 *   - 局部图的线落在共用口上、结果也从共用口出（`data-edge-target-port`）；
 *   - 框选能产出选区、选区编号与补丁编号对得上；
 *   - 点「融合」真的产出一张图（本地像素合成走完整条落库链路）；
 *   - 没输入时按钮禁用、且**说得出为什么**（不留「点了没反应」）。
 */
async function g91(browser) {
  const g = 'G91 融合节点'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(800)

  /** 从一个端点拖到某个屏幕点（§6.14 拖线建连） */
  const dragFromPortTo = async (portLocator, to) => {
    const b = await portLocator.boundingBox()
    if (!b) return false
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    /* 端点要"看见"才收手势（第 14 批第 4 条起）：先靠近、等它展开，再按下 */
    await sleep(180)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 10 })
    await page.mouse.up()
    await sleep(450)
    return true
  }

  // ── ① 建得出来 ──
  await page.locator('[data-toolbar-add]').click()
  await sleep(350)
  const menuIds = await page
    .locator('[data-toolbar-menu-item]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-toolbar-menu-item')))
  rec(g, '新建菜单里有「融合节点」', menuIds.includes('fusion'), menuIds.join(','))
  await page.locator('[data-toolbar-menu-item="fusion"]').click()
  await sleep(600)

  const fusion = page.locator('[data-node-type="fusion"]').first()
  rec(g, '画布上建出了融合节点', (await fusion.count()) === 1)
  if ((await fusion.count()) === 0) {
    rec(g, '（后续断言跳过）', false, '节点没建出来')
    await ctx.close()
    return
  }
  /**
   * 融合节点靠右放：它 280×420，左边留给两个上游生成节点。
   *
   * ⚠️ 位置必须**不重叠**：`nodeAtPoint` 取最上层命中的节点，若上游生成节点
   * 压在融合节点上，拖线的落点会被**上游自己**吃掉（表现为「连不上、也不报错」）。
    * 上传 64×36 的图后生成节点会自动变成 341×192（`assetNodeSize` 放大到盖住最小框），
   * 比它看上去宽得多。
   */
  const fusionId = await fusion.getAttribute('data-node-id')
  await moveNodeVia(page, fusion, page.locator('[data-fusion-chips]'), 840, 240)
  await sleep(250)

  // ── ② 两只口：左原图 + 右侧一只共用口 ──
  const portGeo = await fusion.evaluate((el) => {
    const nr = el.getBoundingClientRect()
    return {
      left: nr.left,
      right: nr.right,
      cy: nr.top + nr.height / 2,
      ports: [...el.querySelectorAll('[data-port]')].map((p) => {
        const r = p.getBoundingClientRect()
        return {
          id: p.getAttribute('data-port'),
          kind: p.getAttribute('data-port-kind'),
          cx: r.left + r.width / 2,
          cy: r.top + r.height / 2,
        }
      }),
    }
  })
  const portById = Object.fromEntries(portGeo.ports.map((p) => [p.id, p]))
  rec(
    g,
    '★ 只有两只口：左原图 `input` + 右共用口 `patch`',
    portGeo.ports.length === 2 && !!portById.input && !!portById.patch,
    portGeo.ports.map((p) => p.id).join(','),
  )
  rec(
    g,
    '★★ 右端口是**共用口**（`kind=both`，入 / 出同一锚点）且圆心就在右边缘上',
    portById.patch?.kind === 'both' &&
      /** 端点圆心骑在节点边缘上（第 15 批：线从节点边缘起步，端点是动效点） */
      Math.abs(portById.patch.cx - portGeo.right) <= 2 &&
      Math.abs(portById.patch.cy - portGeo.cy) <= 2,
    `kind=${portById.patch?.kind} cx=${portById.patch?.cx?.toFixed(1)} right=${portGeo.right.toFixed(1)} cy=${portById.patch?.cy?.toFixed(1)} mid=${portGeo.cy.toFixed(1)}`,
  )
  rec(
    g,
    '★ 原图口的圆心在**左边缘**上（左入的口径没被挪走）',
    Math.abs(portById.input?.cx - portGeo.left) <= 2 &&
      Math.abs(portById.input?.cy - portGeo.cy) <= 2,
    `in=(${portById.input?.cx?.toFixed(1)},${portById.input?.cy?.toFixed(1)}) left=${portGeo.left.toFixed(1)} mid=${portGeo.cy.toFixed(1)}`,
  )

  // ── ③ 空输入时：按钮禁用 + 说得出为什么 ──
  rec(g, '★ 没有原图时「融合」按钮禁用（不留点了没反应的入口）', await page.locator('[data-fusion-run]').isDisabled())
  const emptyTitle = await page.locator('[data-fusion-run]').getAttribute('title')
  const emptyReason = (
    (await page.locator('[data-fusion-reason]').innerText().catch(() => '')) ?? ''
  ).trim()
  const emptyReasonCount = await page.locator('[data-fusion-reason]').count()
  rec(
    g,
    '★ 空输入时节点里直接显示下一步，而不是只在 tooltip 里',
    emptyReasonCount === 0 && emptyReason === '',
    emptyReason,
  )
  rec(g, '★ 禁用时说清了先接什么', /原图|局部修改图/.test(emptyTitle ?? ''), emptyTitle ?? '')

  // ── ④ 原图：拖生成节点的输出口，落在融合节点**左半边** → 应该进 input ──
  /**
   * 素材用 **640×360**（16:9）而不是 64×36。
   *
   * 两个原因：① 选区有 32px 的最小边长，64px 宽的图上根本框不出合规的选区；
   * ② 下面要验证「按模型比例提取」——选区吸附到 16:9 之后，补丁（同样是 16:9）
   * 才过得了比例校验。图太小会把「功能正常」测成「功能不可用」。
   */
  const src = await addGenWithImage(page, 640, 360, [200, 120, 60])
  await moveNode(page, src.id, 150, 240)
  await sleep(300)
  const fBox = await fusion.boundingBox()
  const srcPort = src.node.locator('[data-port="output"]').first()
  const srcPortBox = await srcPort.boundingBox()
  rec(
    g,
    '★ 上游生成节点的输出口有可点的几何位置',
    !!srcPortBox && srcPortBox.width > 0,
    JSON.stringify(srcPortBox),
  )
  if (srcPortBox) {
    await page.mouse.move(srcPortBox.x + srcPortBox.width / 2, srcPortBox.y + srcPortBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(fBox.x + 30, fBox.y + fBox.height / 2, { steps: 10 })
    await sleep(120)
    rec(
      g,
      '★ 端点按下后拖出草稿曲线（说明 pointerdown 真的命中了端点）',
      (await page.locator('[data-edge-draft]').count()) === 1,
      `draft=${await page.locator('[data-edge-draft]').count()}`,
    )
    await page.mouse.up()
    await sleep(450)
  }
  const inputEdge = page.locator('[data-edge-target-port="input"]')
  rec(g, '★ 拖到左半边 → 边落在 input 口', (await inputEdge.count()) === 1, `count=${await inputEdge.count()}`)

  // ── ⑤ 入方向：上游出线、落在融合节点**右半边** → 应该落共用口 ──
  /**
   * 补丁用**另一种差别很大的纯色**（蓝）—— 见下面「色彩匹配」那几条像素断言：
   * 若两边同色，色彩匹配做没做、羽化做没做，读出来都一样。
   */
  const patchSrc = await addGenWithImage(page, 640, 360, [60, 60, 200])
  await moveNode(page, patchSrc.id, 150, 520)
  await sleep(300)
  /**
   * 落点选**右半边**：节点可能有两只输入口（左原图 / 右共用口），松手时按
   * 「离指针最近的输入口」判定 —— 这也是共用口作为**入口**的唯一接法。
   */
  await dragFromPortTo(patchSrc.node.locator('[data-port="output"]').first(), {
    x: fBox.x + fBox.width - 30,
    y: fBox.y + fBox.height / 2,
  })
  const patchEdge = page.locator('[data-edge-target-port="patch"]')
  rec(
    g,
    '★★ 上游落在右半边 → 边落在共用口（左半边落原图口，各归各的）',
    (await patchEdge.count()) === 1,
    `count=${await patchEdge.count()}`,
  )
  rec(
    g,
    '★ 共用口上的边记的是上游生成节点 → 融合节点',
    (await page.locator(`[data-edge-target-port="patch"][data-edge-source="${patchSrc.id}"]`).count()) === 1,
    `source=${patchSrc.id}`,
  )

  /**
   * ── ⑤b 出方向：从**共用口**拖到另一个节点 → 生成的是「融合 → 那个节点」 ──
   *
   * 参考实现里这就是「结果会通过连线生成在融合节点右侧」（README 第 6 条）。
   * 判据落在边的两端与**源端口**上：`data-edge-source-port="patch"`、
   * source = 融合节点、target = 被拖到的那个节点。
   */
  await page.locator('[data-toolbar-add]').click()
  await sleep(250)
  await page.locator('[data-toolbar-menu-item="generation"]').click()
  await sleep(500)
  const downId = await page.locator('[data-node-type="generation"]').last().getAttribute('data-node-id')
  await moveNode(page, downId, 560, 620)
  await sleep(300)
  const downBox = await page.locator(`[data-node-id="${downId}"]`).boundingBox()
  await dragFromPortTo(page.locator('[data-node-type="fusion"] [data-port="patch"]'), {
    x: downBox.x + downBox.width / 2,
    y: downBox.y + downBox.height / 2,
  })
  rec(
    g,
    '★★ 从共用口拖到别的节点 → 连出来的是「融合 → 那个节点」的**出边**',
    (await page
      .locator(`[data-edge-source-port="patch"][data-edge-source="${fusionId}"][data-edge-target="${downId}"]`)
      .count()) === 1,
    `fusion=${fusionId} down=${downId}`,
  )

  /**
   * ★★ 共用口**拖出去必须算「出」**。
   *
   * 这是「一个端点两个方向」最容易被写反的地方：如果它只按 `kind: 'input'` 处理，
   * 从它往外拖会被当成「找上游」，松手菜单给出的是上游候选。
   * 参考实现给这个点的 `mousedown` 直接就是 `startLink(..., 'out')`，这里照同一条口径。
   * 判据用菜单自带的 `data-link-menu-side`（它就是拖线方向的原样落点）。
   */
  const blankForMenu = await blankPoint(page)
  await dragFromPortTo(page.locator('[data-node-type="fusion"] [data-port="patch"]'), blankForMenu)
  const menuSide = await page.locator('[data-link-menu]').getAttribute('data-link-menu-side').catch(() => null)
  rec(g, '★★ 从共用口往外拖 = 「出」（松手菜单按找下游给出）', menuSide === 'output', `side=${menuSide}`)
  await page.keyboard.press('Escape')
  await sleep(200)

  // ── ⑥ 卡片结构（照用户给的参考图：原图 | 局部修改 + 连接提醒 + 颜色匹配 + 全宽按钮） ──
  rec(
    g,
    '★★ 两块预览都在：原图 + 局部修改',
    (await page.locator('[data-fusion-pane="original"]').count()) === 1 &&
      (await page.locator('[data-fusion-pane="patch"]').count()) === 1,
    `panes=${await page.locator('[data-fusion-pane]').count()}`,
  )
  rec(
    g,
    '★ 原图那块真的解码出来了（不是空壳）',
    (await page
      .locator('[data-fusion-pane="original"] img')
      .evaluate((el) => el.naturalWidth)
      .catch(() => 0)) > 0,
  )
  const chipOriginal = ((await page.locator('[data-fusion-chip="original"]').textContent()) ?? '').trim()
  const chipPatch = ((await page.locator('[data-fusion-chip="patch"]').textContent()) ?? '').trim()
  const fusionActions = await page.locator('[data-fusion-node]').first().evaluate((el) => {
    const box = (s) => {
      const n = el.querySelector(s)
      if (!n) return null
      const b = n.getBoundingClientRect()
      return { left: Math.round(b.left), top: Math.round(b.top), w: Math.round(b.width) }
    }
    const run = el.querySelector('[data-fusion-run]')
    const reason = el.querySelector('[data-fusion-reason]')
    return {
      color: box('[data-fusion-color-match]'),
      run: box('[data-fusion-run]'),
      runIcons: run?.querySelectorAll('svg').length ?? -1,
      runBorder: run ? getComputedStyle(run).borderTopWidth : '',
      reason: reason?.textContent?.trim() ?? '',
    }
  })
  rec(
    g,
    '★ 颜色匹配与开始融合同排；开始融合无图标、无描边',
    !!fusionActions.color && !!fusionActions.run &&
      Math.abs(fusionActions.color.top - fusionActions.run.top) <= 1 &&
      fusionActions.color.left < fusionActions.run.left &&
      fusionActions.run.w < 260 &&
      fusionActions.runIcons === 0 &&
      fusionActions.runBorder === '0px',
    JSON.stringify(fusionActions),
  )
  rec(
    g,
    '★ 真实缺上下文错误才显示提示区',
    /选区上下文/.test(fusionActions.reason),
    fusionActions.reason,
  )
  rec(g, '★ 连接提醒：原图已连接', chipOriginal === '原图', chipOriginal)
  rec(g, '★ 连接提醒：局部修改 1 张', /局部修改 1 张/.test(chipPatch), chipPatch)
  /**
   * ★★ 这张局部图是普通生成节点（没有选区上下文）⇒ 按钮**应当**禁用并说明原因。
   * 成功路径在 G92（用「提取选区」得到的局部图）。
   */
  rec(
    g,
    '★★ 局部图没有上下文时按钮禁用，且 title 说清是第几张、该怎么办',
    (await page.locator('[data-fusion-run]').isDisabled()) &&
      /第 1 张局部图没有选区上下文/.test((await page.locator('[data-fusion-run]').getAttribute('title')) ?? ''),
    (await page.locator('[data-fusion-run]').getAttribute('title')) ?? '',
  )
  /**
   * ★★ 反向断言：旧卡片那套（节点内框选 / 选区芯片 / 比例芯片 / 对比原图）**已经删干净**。
   * 「删干净」也是需求的一部分 —— 用户原话：「之前的那个东西删掉，都不对」。
   */
  rec(
    g,
    '★★ 旧卡片那套已删干净（节点内框选 / 选区芯片 / 比例 / 对比原图）',
    (await page.locator('[data-fusion-preview]').count()) === 0 &&
      (await page.locator('[data-fusion-contexts]').count()) === 0 &&
      (await page.locator('[data-fusion-ratio]').count()) === 0 &&
      (await page.locator('[data-fusion-compare]').count()) === 0,
  )

  /**
   * ── ⑦ 多张局部图**上下排列**（用户 2026-09-30） ──
   *
   * 用户口径：「融合节点右侧多个局部图要上下排列（参考大雄：左边原图、右边局部图区域，
   * 两张局部图就上下两块），不是朝右横向新增」。
   *
   * 判据只能用**几何**（谁在谁下面、左右是否对齐），DOM 里两个 pane 长得多像都证明不了。
   * 第二张走**同一个上游再连一条**（该口 `multi: true`）——顺带把「允许同源多条边」
   * 这条也钉住，否则第二块预览永远只能靠新建节点才出得来。
   */
  const fBox2 = await fusion.boundingBox()
  await dragFromPortTo(patchSrc.node.locator('[data-port="output"]').first(), {
    x: fBox2.x + fBox2.width - 30,
    y: fBox2.y + fBox2.height / 2,
  })
  const paneBoxes = await page
    .locator(`[data-node-id="${fusionId}"] [data-fusion-pane="patch"]`)
    .evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect()
        return { x: r.x, y: r.y, w: r.width, h: r.height }
      }),
    )
  rec(g, '★ 两张局部图 → 两个预览格（同源多条边也认）', paneBoxes.length === 2, `panes=${paneBoxes.length}`)
  const [pane1, pane2] = paneBoxes
  rec(
    g,
    '★★ 两张局部图**上下排列**（同一列、第二块在第一块正下方，不是往右排）',
    !!pane1 &&
      !!pane2 &&
      Math.abs(pane1.x - pane2.x) <= 2 &&
      Math.abs(pane1.w - pane2.w) <= 2 &&
      pane2.y >= pane1.y + pane1.h - 2,
    JSON.stringify(paneBoxes),
  )
  const origBox2 = await page
    .locator(`[data-node-id="${fusionId}"] [data-fusion-pane="original"]`)
    .boundingBox()
  rec(
    g,
    '★ 原图仍在左、局部图区在右（两列不重叠）',
    !!origBox2 && !!pane1 && origBox2.x + origBox2.width <= pane1.x + 1,
    `orig=${JSON.stringify(origBox2)} patch=${JSON.stringify(pane1)}`,
  )
  /**
   * ★★ 局部图区**锁在原图那一格的高度里**（用户 2026-09-30：「不要一直叠加叠高，
   * 要自动适应缩小，保持整体的局部图外部容器不发生改变」）。
   * 判据是几何：右列上下两端与左原图格对齐，且两张各占一半高。
   */
  rec(
    g,
    '★★ 局部图区锁在原图高度里（张数变多不撑高，每张等分变小）',
    !!origBox2 &&
      paneBoxes.length === 2 &&
      Math.abs(pane1.y - origBox2.y) <= 2 &&
      Math.abs(pane2.y + pane2.h - (origBox2.y + origBox2.height)) <= 4 &&
      Math.abs(pane1.h - pane2.h) <= 2 &&
      pane1.h < origBox2.height * 0.62,
    `origH=${origBox2?.height?.toFixed(1)} p1=${JSON.stringify(pane1)} p2=${JSON.stringify(pane2)}`,
  )
  rec(
    g,
    '★ 原图那格是平铺铺满（cover，不留上下白边）',
    (await page
      .locator(`[data-node-id="${fusionId}"] [data-fusion-pane="original"] img`)
      .evaluate((el) => getComputedStyle(el).objectFit)
      .catch(() => '')) === 'cover',
  )
  /**
   * 参考图（用户 2026-09-30 给的截图）里右列是有细滚动条的：张数多到每张低于可读高度
   * 时，**列内滚动**接手，容器依旧不长高。这里钉住「有滚动能力 + 每张不低于地板 44px」。
   */
  const stackOverflow = await page
    .locator(`[data-node-id="${fusionId}"] [data-fusion-patch-stack]`)
    .evaluate((el) => getComputedStyle(el).overflowY)
    .catch(() => '')
  rec(
    g,
    '★ 局部图列：贴到可读高度地板后改为列内滚动（容器仍不长高）',
    stackOverflow === 'auto' && paneBoxes.every((p) => p.h >= 44),
    `overflowY=${stackOverflow} heights=${paneBoxes.map((p) => p.h.toFixed(1)).join(',')}`,
  )
  /**
   * ★★ 双击预览大图（用户 2026-09-30：「局部融合节点里面的图片也可以进行双击灯箱预览」）。
   * 断言要认到**具体是哪一张**（比对 `data-lightbox-hash` 与格里记的 hash），
   * 只断言「灯箱开了」的话，双报到原图上也照样绿。
   */
  const firstPatch = page.locator(`[data-node-id="${fusionId}"] [data-fusion-pane="patch"]`).first()
  const patchHash = await firstPatch.getAttribute('data-fusion-pane-hash')
  await firstPatch.dblclick()
  await sleep(700)
  const lbHash = await page.locator('[data-lightbox]').getAttribute('data-lightbox-hash').catch(() => null)
  rec(
    g,
    '★★ 双击局部图开灯箱，且预览的正是这一张',
    !!patchHash && lbHash === patchHash,
    `pane=${patchHash} lightbox=${lbHash}`,
  )
  await page.keyboard.press('Escape')
  await sleep(400)
  rec(g, '★ Esc 关掉预览', (await page.locator('[data-lightbox]').count()) === 0)
  const chipPatch2 = ((await page.locator('[data-fusion-chip="patch"]').textContent()) ?? '').trim()
  rec(g, '★ 连接提醒跟着更新为 2 张', /局部修改 2 张/.test(chipPatch2), chipPatch2)

  /**
   * ── ⑧ 内边距与「拖右下角放大」（用户 2026-09-30：「和容器边界的距离，有些大有些小」+
   * 「右下角进行放大的时候会跳动」） ──
   *
   * 跳动是**两条规则互相顶**：`.panes` 用 `aspect-ratio` 撑出内容高，而节点又被
   * `ResizeObserver` 按内容高写回尺寸 ⇒ 拖拽中高度被写回、松手再补一跳（实测 306 → 332）。
   * 现在改成「内容跟节点」，判据是**松手前后高度一致**。
   */
  const gaps = await page.locator(`[data-node-id="${fusionId}"]`).evaluate((el) => {
    const r = el.getBoundingClientRect()
    const box = (sel) => {
      const n = el.querySelector(sel)
      if (!n) return null
      const b = n.getBoundingClientRect()
      return { l: b.x - r.x, r: r.x + r.width - (b.x + b.width), t: b.y - r.y, b: r.y + r.height - (b.y + b.height) }
    }
    return { panes: box('[data-fusion-panes]'), run: box('[data-fusion-run]') }
  })
  const four = gaps.panes ? [gaps.panes.l, gaps.panes.r, gaps.panes.t, gaps.run?.b ?? 0] : []
  rec(
    g,
    '★ 卡片四边内边距一致（不再「上下窄、左右宽」）',
    four.length === 4 && Math.max(...four) - Math.min(...four) <= 2,
    `左${gaps.panes?.l?.toFixed(1)} 右${gaps.panes?.r?.toFixed(1)} 上${gaps.panes?.t?.toFixed(1)} 下${gaps.run?.b?.toFixed(1)}`,
  )
  const handle = page.locator(`[data-node-id="${fusionId}"] [data-node-resize-handle]`)
  const hb = await handle.boundingBox()
  if (hb) {
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2)
    await page.mouse.down()
    await page.mouse.move(hb.x + hb.width / 2 + 120, hb.y + hb.height / 2 + 90, { steps: 10 })
    await sleep(200)
    const during = await fusion.boundingBox()
    await page.mouse.up()
    await sleep(500)
    const after = await fusion.boundingBox()
    rec(
      g,
      '★★ 拖右下角放大之后**不回弹、不跳动**（松手前后高度一致）',
      Math.abs(after.height - during.height) <= 2 && after.height > 300 && after.width > 360,
      `拖动中=${during.width.toFixed(0)}×${during.height.toFixed(0)} 松手后=${after.width.toFixed(0)}×${after.height.toFixed(0)}`,
    )
    const panesAfter = await page
      .locator(`[data-node-id="${fusionId}"] [data-fusion-panes]`)
      .boundingBox()
    rec(
      g,
      '★ 预览区跟着节点一起长（内容跟节点，不是节点跟内容）',
      !!panesAfter && panesAfter.height > 150,
      `panes=${panesAfter?.height?.toFixed(1)}`,
    )
  }

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await page.screenshot({ path: `${OUT}/106-g91-fusion.png` })
  await ctx.close()
}

/**
 * G92 提取选区（产品文档 §6.23，2026-09-29）
 *
 * 用户口径：「图片素材，点击提取选取后，在素材的灯箱预览的界面框选局部图，
 * 框选有比例的限制……框选后的局部图带持久性的上下文，通过模型进行改图后也有上下文，
 * 能支持多轮改图」。这一组把这条链路走通，并且**用像素证明位置没跑偏**：
 *
 * 原图用**水平渐变**（`gradientPngBuffer`）—— 纯色图放哪儿都长一样，证明不了什么。
 * 「提取出来的局部图」与「原图那一块」是同一份像素，所以融合结果应当与原图
 * **逐点一致**；上下文要是错了（比如把整图当成了选区），渐变就会被拉伸，断言立刻红。
 */
async function g92(browser) {
  const g = 'G92 提取选区'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  const dragFromPortTo = async (portLocator, to) => {
    const b = await portLocator.boundingBox()
    if (!b) return false
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 10 })
    await page.mouse.up()
    await sleep(450)
    return true
  }
  const sampleSharedAsset = (hash) =>
    page.evaluate(async (id) => {
      const response = await fetch(`${STORE_BASE}/query`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ table: 'assets', filter: { id }, includePayload: true }),
      })
      if (!response.ok) return null
      const body = await response.json()
      const payload = body.rows?.[0]?.bytes
      if (!payload?.base64) return null
      const bin = atob(payload.base64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
      const blob = new Blob([bytes], { type: body.rows[0]?.mime ?? 'image/png' })
      const img = new Image()
      img.src = URL.createObjectURL(blob)
      try {
        await img.decode()
        const c = document.createElement('canvas')
        c.width = img.naturalWidth
        c.height = img.naturalHeight
        const g2 = c.getContext('2d')
        if (!g2) return null
        g2.drawImage(img, 0, 0)
        const y = Math.floor(img.naturalHeight / 2)
        const at = (x) => Array.from(g2.getImageData(x, y, 1, 1).data).slice(0, 3)
        return { w: img.naturalWidth, h: img.naturalHeight, p: [at(100), at(320), at(500)] }
      } finally {
        URL.revokeObjectURL(img.src)
      }
    }, hash)
  const near = (a, b, tol = 4) => !!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= tol)

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(800)

  // ① 一张渐变原图
  const source = await addGenWithImage(page, 640, 360, null, gradientPngBuffer(640, 360))
  await moveNode(page, source.id, 180, 220)
  await sleep(300)

  // ② 图片节点**上方功能栏**里的入口
  await page.locator(`[data-node-id="${source.id}"]`).click({ position: { x: 30, y: 10 } })
  await sleep(350)
  const extractBtn = page.locator('[data-follow-action="extract"]')
  rec(g, '★ 图片节点上方功能栏有「提取选区」', (await extractBtn.count()) === 1)
  if ((await extractBtn.count()) !== 1) {
    rec(g, '（后续断言跳过）', false, '功能栏里没有提取入口')
    await ctx.close()
    return
  }
  await extractBtn.click()
  await sleep(600)
  const extractModeButtons = await page
    .locator('[data-lightbox-mode-bar] [data-lightbox-mode-button]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-lightbox-mode-button')))
  rec(
    g,
    '★★ 从「提取选区」进入时也同时显示提取和裁剪',
    extractModeButtons.includes('extract') &&
      extractModeButtons.includes('crop') &&
      (await page.locator('[data-lightbox][data-lightbox-mode="extract"]').count()) === 1,
    extractModeButtons.join(','),
  )

  // ③ 在**素材灯箱**里框选（不是另做一个裁剪器）
  rec(
    g,
    '★ 在素材灯箱里打开框选（复用灯箱，不另做裁剪器）',
    (await page.locator('[data-lightbox]').count()) === 1 &&
      (await page.locator('[data-lightbox-crop-apply]').count()) === 1,
  )
  rec(
    g,
    '★ 提取选区固定比例顺序与默认值',
    (await page.locator('[data-lightbox-crop-ratio]').allTextContents()).join(' ') ===
      '1:1 3:2 2:3 4:3 3:4 16:9 9:16 2:1 1:2 21:9 9:21' &&
      (await page.locator('[data-lightbox-crop-ratio="1:1"]').getAttribute('aria-pressed')) === 'true',
    `count=${await page.locator('[data-lightbox-crop-ratio]').count()}`,
  )
  rec(g, '★ 还没框选时「提取选区」禁用', await page.locator('[data-lightbox-crop-apply]').isDisabled())

  // ④ 选 16:9 → 拖框 → 自动吸附
  await page.locator('[data-lightbox-crop-ratio="16:9"]').click()
  await sleep(250)
  const stage = await page.locator('[data-lightbox-stage]').boundingBox()
  /**
   * 起点/终点取 0.35~0.65（不是 0.3~0.7）：灯箱是 **1:1 显示**（`fitViewport`
   * 不放大），所以框的屏幕像素 = 原图像素。原图只有 640 宽，框到 512 再被手柄
   * 放大、外扩 1.2 倍之后就盖满整张图，局部图会退化成「整张原图」（下面的
   * 「局部图比原图窄」就断言不出来了）——这是**测例自己的口径**问题，不是产品行为。
   */
  await page.mouse.move(stage.x + stage.width * 0.35, stage.y + stage.height * 0.3)
  await page.mouse.down()
  await page.mouse.move(stage.x + stage.width * 0.65, stage.y + stage.height * 0.7, { steps: 12 })
  await page.mouse.up()
  await sleep(400)
  const rectBox = await page.locator('[data-lightbox-crop-rect]').boundingBox().catch(() => null)
  rec(g, '★★ 在灯箱里拖框画出了选区', !!rectBox)
  const rectRatio = rectBox ? rectBox.width / rectBox.height : 0
  rec(
    g,
    '★★ 选区被吸附到 16:9（比例限制真的生效）',
    Math.abs(rectRatio - 16 / 9) < 0.08,
    `ratio=${rectRatio.toFixed(3)}`,
  )
  rec(g, '★ 有合法选区后按钮可点', !(await page.locator('[data-lightbox-crop-apply]').isDisabled()))

  /**
   * ── ④b 框完之后还能**拖手柄二次修改**（用户 2026-09-30：「灯箱框选要能二次修改」） ──
   *
   * 首版只能**画**：框完之后想微调就得整个重画，而比例档又要求框严格贴比例，
   * 重画十次也未必对得齐。这一段的判据是三条：手柄齐全、拖了真的变大、
   * 而且**左上角钉死 + 比例不破**（少了任一条都等于没做对）。
   */
  const handles = await page
    .locator('[data-lightbox-crop-handle]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-lightbox-crop-handle')))
  rec(
    g,
    '★ 选框上八个手柄齐全（四角 + 四边）',
    ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'].every((h) => handles.includes(h)),
    handles.join(','),
  )
  const seBox = await page.locator('[data-lightbox-crop-handle="se"]').boundingBox().catch(() => null)
  rec(g, '★ 右下角手柄有可点的几何位置', !!seBox && seBox.width > 0)
  if (rectBox && seBox) {
    await page.mouse.move(seBox.x + seBox.width / 2, seBox.y + seBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(seBox.x + 80, seBox.y + 40, { steps: 12 })
    await page.mouse.up()
    await sleep(350)
    const grown = await page.locator('[data-lightbox-crop-rect]').boundingBox().catch(() => null)
    rec(
      g,
      '★★ 拖右下角手柄把框改大了（不是只能重画一个）',
      !!grown && grown.width > rectBox.width + 8 && grown.height > rectBox.height + 8,
      `before=${rectBox.width.toFixed(1)}×${rectBox.height.toFixed(1)} after=${grown?.width?.toFixed(1)}×${grown?.height?.toFixed(1)}`,
    )
    rec(
      g,
      '★★ 拖手柄改完比例仍然贴在 16:9（改框不能把比例档改废）',
      !!grown && Math.abs(grown.width / grown.height - 16 / 9) < 0.08,
      grown ? `ratio=${(grown.width / grown.height).toFixed(3)}` : 'null',
    )
    rec(
      g,
      '★ 拖右下角时左上角钉死（对面那条边不动）',
      !!grown && Math.abs(grown.x - rectBox.x) <= 2 && Math.abs(grown.y - rectBox.y) <= 2,
      grown ? `nw ${rectBox.x.toFixed(1)},${rectBox.y.toFixed(1)} → ${grown.x.toFixed(1)},${grown.y.toFixed(1)}` : 'null',
    )

    /**
     * ★★ 框内拖动 = **搬框**，不是重画（用户 2026-09-30：「在选取内拖动每次都会新建
     * 一个选取」）。尺寸必须一分不变，位置按位移走。
     */
    const beforeMove = await page.locator('[data-lightbox-crop-rect]').boundingBox().catch(() => null)
    const moveLayer = await page.locator('[data-lightbox-crop-move]').boundingBox().catch(() => null)
    rec(g, '★ 选框上铺了「搬框」层（框内按下接手指针）', !!moveLayer && moveLayer.width > 0)
    if (beforeMove && moveLayer) {
      await page.mouse.move(beforeMove.x + beforeMove.width / 2, beforeMove.y + beforeMove.height / 2)
      await page.mouse.down()
      await page.mouse.move(
        beforeMove.x + beforeMove.width / 2 - 40,
        beforeMove.y + beforeMove.height / 2 - 20,
        { steps: 10 },
      )
      await page.mouse.up()
      await sleep(350)
      const afterMove = await page.locator('[data-lightbox-crop-rect]').boundingBox().catch(() => null)
      rec(
        g,
        '★★ 框内拖动 = 平移选区（尺寸不变、位置跟着走，不再重画一个）',
        !!afterMove &&
          Math.abs(afterMove.width - beforeMove.width) <= 2 &&
          Math.abs(afterMove.height - beforeMove.height) <= 2 &&
          Math.abs(afterMove.x - (beforeMove.x - 40)) <= 3 &&
          Math.abs(afterMove.y - (beforeMove.y - 20)) <= 3,
        `before=${JSON.stringify(beforeMove)} after=${JSON.stringify(afterMove)}`,
      )
    }
  }

  /**
   * ★★ 框选模式的**手势分工**（用户 2026-10-16 定的口径）：「把提取选取的时候单击鼠标左键
   * 拖动变成框就行了，单击中键是拖动即可」。
   *
   * 灯箱本来就有两条平移入口（左键拖、中键拖），框选模式下左键被画框占走。这一段同时钉
   * 三件：中键**按在选框里面**也能平移视图、那一下**没有顺手搬走框**、尺寸也**没被改成
   * 重画或缩放**。
   *
   * 为什么要特意按在框**内部**：选框常占掉大半张图，用户平移时手多半正落在框里 —— 只按在
   * 框外的留白上试，恰好是「看着能用、真用起来不能用」的那种假绿（实测就是这一种：
   * `cropMove` / 手柄两层不筛按键，中键落到它们身上会变成搬框 / 改框）。
   */
  {
    const boxBefore = await page.locator('[data-lightbox-crop-rect]').boundingBox().catch(() => null)
    const mediaBefore = await page.locator('[data-lightbox-media]').boundingBox().catch(() => null)
    if (boxBefore && mediaBefore) {
      const cx = boxBefore.x + boxBefore.width / 2
      const cy = boxBefore.y + boxBefore.height / 2
      await page.mouse.move(cx, cy)
      await page.mouse.down({ button: 'middle' })
      await page.mouse.move(cx - 60, cy - 40, { steps: 10 })
      await page.mouse.up({ button: 'middle' })
      await sleep(350)
      const boxAfter = await page.locator('[data-lightbox-crop-rect]').boundingBox().catch(() => null)
      const mediaAfter = await page.locator('[data-lightbox-media]').boundingBox().catch(() => null)
      const panDx = mediaAfter ? mediaAfter.x - mediaBefore.x : 0
      const panDy = mediaAfter ? mediaAfter.y - mediaBefore.y : 0
      rec(
        g,
        '★★ 框选模式：中键（按在选框内部）拖动 = 平移视图',
        Math.abs(panDx) > 15 && Math.abs(panDy) > 15,
        `Δx=${Math.round(panDx)} Δy=${Math.round(panDy)}`,
      )
      rec(
        g,
        '★★ 中键平移时选框跟着图走、尺寸不变（没被顺手搬走 / 重画）',
        !!boxAfter &&
          Math.abs(boxAfter.width - boxBefore.width) <= 2 &&
          Math.abs(boxAfter.height - boxBefore.height) <= 2 &&
          Math.abs(boxAfter.x - (boxBefore.x + panDx)) <= 3 &&
          Math.abs(boxAfter.y - (boxBefore.y + panDy)) <= 3,
        `before=${boxBefore.width.toFixed(1)}×${boxBefore.height.toFixed(1)} after=${boxAfter?.width?.toFixed(1)}×${boxAfter?.height?.toFixed(1)}`,
      )
    } else {
      rec(g, '★★ 框选模式：中键（按在选框内部）拖动 = 平移视图', false, '取不到选框或图片矩形')
    }
  }

  /**
   * ★★ 「提取选区」与比例档**挨在一起**（用户 2026-09-30）。
   * 首版按钮在右下、比例档在左下，中间被 `spacer` 顶开 ~600px；现在同一组，
   * 距离约等于「取消」那个按钮的宽度。用 200px 这道线把两种布局分得开。
   */
  const lastRatio = await page.locator('[data-lightbox-crop-ratio]').last().boundingBox().catch(() => null)
  const applyBox = await page.locator('[data-lightbox-crop-apply]').boundingBox().catch(() => null)
  const sameBar = await page.evaluate(() => {
    const bar = document.querySelector('[data-lightbox-crop-bar]')
    if (!bar) return false
    return (
      bar.querySelectorAll('[data-lightbox-crop-ratio]').length >= 9 &&
      !!bar.querySelector('[data-lightbox-crop-apply]') &&
      !!bar.querySelector('[data-lightbox-crop-cancel]')
    )
  })
  rec(
    g,
    '★★ 比例档与「提取选区」在同一组里（不再被 spacer 拆到两头）',
    sameBar && !!lastRatio && !!applyBox && applyBox.x - (lastRatio.x + lastRatio.width) < 200,
    `gap=${lastRatio && applyBox ? (applyBox.x - (lastRatio.x + lastRatio.width)).toFixed(1) : 'null'}`,
  )

  // ⑤ 确认：关灯箱 + 在原图右侧生成局部图
  const nodesBefore = await nodeCount(page)
  await page.locator('[data-lightbox-crop-apply]').click()
  const lightboxClosed = await page
    .locator('[data-lightbox]')
    .waitFor({ state: 'detached', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '★ 提取后灯箱自动关闭', lightboxClosed)
  await sleep(400)
  const nodesAfter = await nodeCount(page)
  rec(g, '★★ 在原图右侧生成了一个新节点（原图不改动）', nodesAfter === nodesBefore + 1, `${nodesBefore} → ${nodesAfter}`)
  const localId = await page.locator('[data-node-type="generation"]').last().getAttribute('data-node-id')
  const localNode = page.locator(`[data-node-id="${localId}"]`)
  const localTitle = ((await localNode.locator('[data-node-title]').textContent().catch(() => '')) ?? '').trim()
  rec(g, '★ 新节点叫「局部图」', localTitle.includes('局部图'), localTitle)
  const localNw = await localNode
    .locator('[data-node-asset]')
    .first()
    .evaluate((el) => el.naturalWidth)
    .catch(() => 0)
  rec(g, '★ 局部图确实是裁出来的（比原图窄）', localNw > 0 && localNw < 640, `naturalWidth=${localNw}`)

  // ⑥ 原图 → 融合节点左口；局部图 → 右侧共用口。**不在融合节点里框任何东西**
  await page.locator('[data-toolbar-add]').click()
  await sleep(250)
  await page.locator('[data-toolbar-menu-item="fusion"]').click()
  await sleep(600)
  const fusionId = await page.locator('[data-node-type="fusion"]').first().getAttribute('data-node-id')
  const fusion = page.locator(`[data-node-id="${fusionId}"]`)
  await moveNodeVia(page, fusion, page.locator('[data-fusion-chips]'), 900, 200)
  await sleep(300)
  const fBox = await fusion.boundingBox()
  /*
   * ⚠️ 这一段的坑（别顺手改回去）：**上游的输出端口与下游的输入端口会挨到一起**。
   * 端点停在节点外面 20px 之后，两个节点只要隔不到 54px，这两只端点的命中方块就叠上了
   * —— 实测：裁剪出来的「局部图」正好放在原图右边，于是"从原图的输出端拖"实际点到了
   * 「局部图」的输入端，那条边整个丢掉。修法在端点层：按**离指针最近**的那只算
   *（`FlowPortLayer.nearestPortAt`），不按 DOM 层序。
   */
  await dragFromPortTo(source.node.locator('[data-port="output"]').first(), {
    x: fBox.x + 30,
    y: fBox.y + fBox.height / 2,
  })
  await dragFromPortTo(localNode.locator('[data-port="output"]').first(), {
    x: fBox.x + fBox.width - 30,
    y: fBox.y + fBox.height / 2,
  })
  rec(
    g,
    '★ 两条边落在不同口上（原图 → 左口；局部图 → 右共用口）',
    (await page.locator('[data-edge-target-port="input"]').count()) === 1 &&
      (await page.locator('[data-edge-target-port="patch"]').count()) === 1,
    `input=${await page.locator('[data-edge-target-port="input"]').count()} patch=${await page.locator('[data-edge-target-port="patch"]').count()} 全部=${await page.locator('[data-edge]').count()}`,
  )
  rec(g, '★ 融合节点里一个选区都没框（选区来自局部图自己）', (await page.locator('[data-fusion-context="1"]').count()) === 0)
  rec(
    g,
    '★★ 没在融合节点里框任何选区，「融合」按钮依然可点（上下文跟着局部图来了）',
    !(await page.locator('[data-fusion-run]').isDisabled()),
    `disabled=${await page.locator('[data-fusion-run]').isDisabled()}`,
  )

  // ⑦ 融合 → 结果**落成右侧一个新节点**（参考实现：「结果会通过连线生成在融合节点右侧」）
  const beforeRun = await nodeCount(page)
  await page.locator('[data-fusion-run]').click()
  await sleep(2800)
  const afterRun = await nodeCount(page)
  rec(
    g,
    '★★ 点「开始融合」在右侧生成了一个结果节点（不是写回融合节点自己）',
    afterRun === beforeRun + 1,
    `${beforeRun} → ${afterRun}`,
  )
  const resultId = await page.locator('[data-node-type="generation"]').last().getAttribute('data-node-id')
  const resultNode = page.locator(`[data-node-id="${resultId}"]`)
  const resultTitle = ((await resultNode.locator('[data-node-title]').textContent().catch(() => '')) ?? '').trim()
  rec(g, '★ 结果节点叫「融合结果」', resultTitle.includes('融合结果'), resultTitle)
  await sleep(600)
  rec(
    g,
    '★★ 结果是从融合节点的**共用口**连出来的（出方向）',
    (await page
      .locator(`[data-edge-source-port="patch"][data-edge-source="${fusionId}"][data-edge-target="${resultId}"]`)
      .count()) === 1,
  )
  rec(
    g,
    '★ 融合节点自己不存产物（卡片里仍是原图 / 局部修改两块）',
    (await page.locator(`[data-node-id="${fusionId}"] [data-fusion-pane="original"]`).count()) === 1 &&
      (await page.locator(`[data-node-id="${fusionId}"] [data-fusion-pane="patch"]`).count()) === 1,
  )

  // ⑧ 位置的硬证据：结果的渐变必须与原图**逐点一致**
  const srcHash = (await readNodeData(page, source.id)).assetHash
  const outHash = (await readNodeData(page, resultId)).assetHash
  const [snapSrc, snapOut] = await Promise.all([
    sampleSharedAsset(srcHash),
    sampleSharedAsset(outHash),
  ])
  rec(
    g,
    '★ 两张图尺寸一致（产物 = 原图尺寸）',
    snapSrc && snapOut && snapSrc.w === snapOut.w && snapSrc.h === snapOut.h,
    `${snapSrc?.w}×${snapSrc?.h} vs ${snapOut?.w}×${snapOut?.h}`,
  )
  rec(
    g,
    '★★ 融合结果的渐变与原图**逐点一致**（局部图被放回了它原来那一块）',
    snapSrc && snapOut && snapSrc.p.every((c, i) => near(c, snapOut.p[i])),
    `原图=${JSON.stringify(snapSrc?.p)} 结果=${JSON.stringify(snapOut?.p)}`,
  )

  /**
   * ── ⑨ 融合结果双击 → 灯箱里**对比原图**（用户 2026-09-30：
   * 「融合节点出的结果图双击出现灯箱后要有对比原图的功能」） ──
   *
   * 配对关系由产物节点自己的 `compareWith` 给出（产出那一刻写死的既成事实），
   * 所以这里能断到**具体是哪一张**：切到「原图」档后展示的 hash 必须等于
   * 融合节点左口那张原图的 hash，且**不等于**结果自己的 hash。
   */
  const origHash = await page
    .locator(`[data-node-id="${fusionId}"] [data-fusion-pane="original"]`)
    .getAttribute('data-fusion-pane-hash')
  await resultNode.locator('[data-node-asset]').first().dblclick()
  /**
   * ⚠️ **等「对比原图」那一组自己出现，别 sleep 一个魔数**（2026-10-10 全量第十七轮实测）。
   *
   * 原来这里是 `sleep(700)` 之后立刻 count。整机负载高时 700ms 不够灯箱挂载完
   * （这张融合结果要解码两张 640×360 的图），断言读到 count=0，
   * 紧接着 `[data-lightbox-compare="split"]` 的 click 直接 30s 超时、
   * 整组中断 —— 看起来像"对比功能坏了"，真因只是**等待方式**。
   * 判据一条没放宽（数量 / 存在性照旧），只是从"等固定时间"改成"等最终形态"，
   * 与 G12 / G51 / G61 / G62 / G5 / G8 / G80 那几条同一个手法。
   */
  const compareReady = await page
    .locator('[data-lightbox-compare-group]')
    .waitFor({ state: 'visible', timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  rec(
    g,
    '★★ 双击融合结果开灯箱，并给出「对比原图」三档',
    compareReady &&
      (await page.locator('[data-lightbox]').count()) === 1 &&
      (await page.locator('[data-lightbox-compare-group]').count()) === 1,
    `lightbox=${await page.locator('[data-lightbox]').count()} 对比组=${await page.locator('[data-lightbox-compare-group]').count()}`,
  )
  const resultCompareKind = await page
    .locator('[data-lightbox]')
    .getAttribute('data-lightbox-compare-kind')
  const resultTabs = await page
    .locator('[data-lightbox-compare-group] [data-lightbox-compare]')
    .evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()))
  const resultLeftHash = await page
    .locator('[data-lightbox]')
    .getAttribute('data-lightbox-compare-left-hash')
  const resultRightHash = await page
    .locator('[data-lightbox]')
    .getAttribute('data-lightbox-compare-right-hash')
  const resultAssetHash = await page.locator('[data-lightbox]').getAttribute('data-lightbox-hash')
  rec(
    g,
    '★★ 融合结果仍保留“原图/结果”语义，左原图、右结果',
    resultCompareKind === 'result' &&
      resultTabs.join(',') === '结果,对比,原图' &&
      resultLeftHash === origHash &&
      resultRightHash === resultAssetHash,
    `kind=${resultCompareKind} tabs=${resultTabs.join(',')} left=${resultLeftHash} right=${resultRightHash}`,
  )
  await page.locator('[data-lightbox-compare="split"]').click()
  await sleep(400)
  const ratioBefore = Number(
    await page.locator('[data-lightbox-compare-divider]').getAttribute('data-lightbox-compare-ratio'),
  )
  rec(
    g,
    '★★ 「对比」档把原图叠在结果上，分割线默认在中线',
    (await page.locator('[data-lightbox-compare-media]').count()) === 1 &&
      Math.abs(ratioBefore - 0.5) < 0.02,
    `ratio=${ratioBefore}`,
  )
  const dividerBox = await page.locator('[data-lightbox-compare-divider]').boundingBox()
  const mediaBox = await page.locator('[data-lightbox-media]').boundingBox()
  if (dividerBox && mediaBox) {
    await page.mouse.move(dividerBox.x + dividerBox.width / 2, dividerBox.y + dividerBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(mediaBox.x + mediaBox.width * 0.25, dividerBox.y + dividerBox.height / 2, {
      steps: 10,
    })
    await page.mouse.up()
    await sleep(300)
    const ratioAfter = Number(
      await page.locator('[data-lightbox-compare-divider]').getAttribute('data-lightbox-compare-ratio'),
    )
    rec(
      g,
      '★★ 拖分割线真的改比例（0.5 → 约 0.25）',
      Math.abs(ratioAfter - 0.25) < 0.06,
      `before=${ratioBefore} after=${ratioAfter}`,
    )
    /**
     * ★★ 拖完分割线**灯箱还在**（用户 2026-10-16：「拖动对比线之后会把灯箱状态取消」）。
     *
     * 拖分割线走的是自己那套 window 监听，从不碰 `movedRef` —— 松手那一下的 `click`
     * 冒到舞台上会被判成「没拖过的单击 ⇒ 关灯箱」。这一条专门钉住它没被关掉。
     */
    rec(
      g,
      '★★ 拖完分割线灯箱还在（没被松手那一下关掉）',
      (await page.locator('[data-lightbox]').count()) === 1,
    )
    /** 留一张「对比档 + 分割线拖到左边」的截图：这类画面只有肉眼能判断好不好看 */
    await page.screenshot({ path: `${OUT}/108-g92-compare.png` })
  }
  const resultHash = await page.locator('[data-lightbox]').getAttribute('data-lightbox-hash')
  await page.locator('[data-lightbox-compare="second"]').click()
  await sleep(400)
  const shownHash = await page.locator('[data-lightbox]').getAttribute('data-lightbox-shown-hash')
  rec(
    g,
    '★★ 「原图」档展示的确实是那张原图（不是结果自己）',
    !!origHash && shownHash === origHash && shownHash !== resultHash,
    `原图=${origHash} 展示=${shownHash} 结果=${resultHash}`,
  )
  await page.keyboard.press('Escape')
  await sleep(400)
  rec(g, '★ 对比完 Esc 关掉灯箱', (await page.locator('[data-lightbox]').count()) === 0)

  /**
   * ── ⑩ 裁剪（用户 2026-10-17 / 对账 #553）──
   *
   * 与「提取选区」并排的第二个入口：**按框原样切一块、不写选区上下文**。
   * 判据刻意分三层，缺一层都等于没做对：
   *   ① 入口在功能栏里；灯箱那一档如实写成「裁剪」+ 说明小字（不是与提取选区长得一样）；
   *   ② 产物是**从局部图上再裁**出来的一块；
   *   ③ **它不许继承上一层的选区** —— 连进融合节点必须被拦下。
   *
   * ⚠️ **③ 证不到"边界标记 vs 不写字段"**（实测过：把 `{full:true}` 换成不写字段，
   * 这一条照样绿）—— 裁剪节点是**浮动的、没有入边**，解析根本走不到上游去。
   * 那一层差别由 `cropContext.test.ts` 的两条确定性用例守着（造一条
   * 「局部图 → 裁剪图」的入边，不写边界时实测解析成 `{kind:'local'}`）。
   * 这里的价值是端到端：**用户点得到、出得来、连到融合节点会被拦下且理由点名叫他去看**
   */
  await page.locator(`[data-node-id="${localId}"]`).click({ position: { x: 30, y: 10 } })
  await sleep(350)
  const cropBtn = page.locator('[data-follow-action="crop"]')
  rec(g, '★ 功能栏里有「裁剪」（与「提取选区」并排）', (await cropBtn.count()) === 1)
  await cropBtn.click()
  await sleep(600)
  const cropModeButtons = await page
    .locator('[data-lightbox-mode-bar] [data-lightbox-mode-button]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-lightbox-mode-button')))
  rec(
    g,
    '★★ 灯箱同时给出「提取选区」和「裁剪」两个入口',
    cropModeButtons.includes('extract') && cropModeButtons.includes('crop'),
    cropModeButtons.join(','),
  )
  rec(
    g,
    '★ 从「裁剪」进入时默认选中裁剪',
    (await page.locator('[data-lightbox][data-lightbox-mode="crop"]').count()) === 1,
  )
  const cutHint = ((await page.locator('[data-lightbox-crop-hint]').innerText().catch(() => '')) ?? '').trim()
  rec(g, '★★ 裁剪档写明"不带选区上下文"', /不带选区上下文/.test(cutHint), cutHint)
  await page.locator('[data-lightbox-mode-button="extract"]').click()
  await sleep(250)
  rec(
    g,
    '★ 灯箱里可直接从「裁剪」切到「提取选区」',
    (await page.locator('[data-lightbox][data-lightbox-mode="extract"]').count()) === 1 &&
      (await page.locator('[data-lightbox-crop-hint]').count()) === 0,
  )
  await page.locator('[data-lightbox-mode-button="crop"]').click()
  await sleep(250)
  const modeLabel =
    ((await page.locator('[data-lightbox-mode-button="crop"]').innerText().catch(() => '')) ?? '').trim()
  rec(g, '★ 底部模式条这一档叫「裁剪」（不再叫选区）', modeLabel.includes('裁剪'), modeLabel)
  /** 留一张裁剪档的截图：这类"文案与档位对不对得上"的画面只有肉眼能判断好不好看 */
  await page.screenshot({ path: `${OUT}/160-g92-crop-mode.png` })
  const stage2 = await page.locator('[data-lightbox-stage]').boundingBox()
  await page.mouse.move(stage2.x + stage2.width * 0.4, stage2.y + stage2.height * 0.4)
  await page.mouse.down()
  await page.mouse.move(stage2.x + stage2.width * 0.6, stage2.y + stage2.height * 0.6, { steps: 12 })
  await page.mouse.up()
  await sleep(400)
  const cutBefore = await nodeCount(page)
  await page.locator('[data-lightbox-crop-apply]').click()
  await sleep(2000)
  const cutAfter = await nodeCount(page)
  rec(g, '★ 裁剪后原图右侧多一个新节点', cutAfter === cutBefore + 1, `${cutBefore} → ${cutAfter}`)
  const cutId = await page.locator('[data-node-type="generation"]').last().getAttribute('data-node-id')
  const cutNode = page.locator(`[data-node-id="${cutId}"]`)
  const cutTitle = ((await cutNode.locator('[data-node-title]').textContent().catch(() => '')) ?? '').trim()
  rec(g, '★ 裁剪产物叫「裁剪图」', cutTitle.includes('裁剪图'), cutTitle)
  const cutNw = await cutNode
    .locator('[data-node-asset]')
    .first()
    .evaluate((el) => el.naturalWidth)
    .catch(() => 0)
  rec(g, '★ 裁剪出来的是一块真子图', cutNw > 0 && cutNw < localNw, `裁剪=${cutNw} 局部图=${localNw}`)

  /*
   * 把裁剪图连到融合节点的**局部修改口** → 它没有上下文，融合必须被拦下。
   *
   * ⚠️ 落点取**那只端点自己的 boundingBox**，不要拿节点框 + 猜的偏移：
   * 节点宽度随内容变（融合卡的宽度不是常数），猜出来的点会飘到端点外面 ——
   * 实测第一次就是这么漏的（边没连上，融合按钮照样可点，看着像"功能没做"）。
   */
  await moveNode(page, cutId, 200, 620)
  await sleep(300)
  const patchPortBox = await page
    .locator(`[data-node-id="${fusionId}"] [data-port="patch"]`)
    .boundingBox()
  rec(g, '（前置）融合节点的局部修改口拿得到坐标', !!patchPortBox, JSON.stringify(patchPortBox))
  await dragFromPortTo(cutNode.locator('[data-port="output"]').first(), {
    x: (patchPortBox?.x ?? 0) + (patchPortBox?.width ?? 0) / 2,
    y: (patchPortBox?.y ?? 0) + (patchPortBox?.height ?? 0) / 2,
  })
  await sleep(400)
  rec(
    g,
    '★★★ 裁剪图连进融合节点后「开始融合」被拦下（它不带选区上下文）',
    await page.locator('[data-fusion-run]').isDisabled(),
    `disabled=${await page.locator('[data-fusion-run]').isDisabled()}`,
  )
  const cutReason = (await page.locator('[data-fusion-run]').getAttribute('title')) ?? ''
  rec(
    g,
    '★★★ 拦下的理由**量着图**说：它是「完整图边界」（对账 #557 之前这里写死"用裁剪得到的"）',
    /没有选区上下文/.test(cutReason) && /完整图边界/.test(cutReason) && /裁剪/.test(cutReason),
    cutReason,
  )

  /**
   * ── ⑪ 融合**也要留痕**（对账 #554）──
   *
   * 融合走的是本地像素合成、不经过渠道引擎，于是此前**日志里一条 RunRecord 都没有**：
   * 用户点了融合只看到一条几秒后消失的提示，回头想查「为什么不融」时日志是空的 ——
   * 而同一个应用在生成失败那条路上刚告诉用户「原因见日志」。
   * 判据两条：**成功要留一条**、**失败也要留一条并写出人话原因**。
   */
  await page.getByRole('button', { name: '日志' }).click()
  await sleep(800)
  const logDialog = page.getByRole('dialog', { name: '日志面板' })
  const logText = await logDialog.innerText().catch(() => '')
  rec(
    g,
    '★★★ 融合成功也进日志：平台「本地」+ 模型「本地融合」+ 输出 1 个',
    /成功/.test(logText) && /本地融合/.test(logText) && /输出 1 个/.test(logText),
    logText.replace(/\n/g, ' ').slice(0, 120),
  )
  await page.keyboard.press('Escape')
  await sleep(400)

  /*
   * 造一个**点得动、但点下去会失败**的融合：把"另一张图"当原图接上，
   * 而局部图的上下文里记的是**原来那张** —— 于是 `contextMatchesSource` 拒绝。
   * 这一步刻意不靠"缺上下文"（那种情况按钮是禁用的，根本进不了留痕这条路）。
   */
  const foreign = await addGenWithImage(page, 240, 180, [10, 120, 200])
  await moveNode(page, foreign.id, 200, 120)
  await sleep(300)
  await addNodeViaToolbar(page, 'fusion')
  await sleep(600)
  const f2Id = await page.locator('[data-node-type="fusion"]').last().getAttribute('data-node-id')
  const f2 = page.locator(`[data-node-id="${f2Id}"]`)
  await moveNodeVia(page, f2, page.locator(`[data-node-id="${f2Id}"] [data-fusion-chips]`), 880, 120)
  await sleep(300)
  const f2In = await f2.locator('[data-port="input"]').boundingBox()
  const f2Patch = await f2.locator('[data-port="patch"]').boundingBox()
  await dragFromPortTo(foreign.node.locator('[data-port="output"]').first(), {
    x: (f2In?.x ?? 0) + (f2In?.width ?? 0) / 2,
    y: (f2In?.y ?? 0) + (f2In?.height ?? 0) / 2,
  })
  await dragFromPortTo(localNode.locator('[data-port="output"]').first(), {
    x: (f2Patch?.x ?? 0) + (f2Patch?.width ?? 0) / 2,
    y: (f2Patch?.y ?? 0) + (f2Patch?.height ?? 0) / 2,
  })
  rec(
    g,
    '（前置）原图与上下文对不上的融合，按钮**是可点的**（所以才会撞上失败留痕）',
    !(await f2.locator('[data-fusion-run]').isDisabled()),
    `disabled=${await f2.locator('[data-fusion-run]').isDisabled()}`,
  )
  await f2.locator('[data-fusion-run]').click()
  await sleep(1400)
  await page.getByRole('button', { name: '日志' }).click()
  await sleep(800)
  const failLog = await page.locator('[data-log-error]').first().innerText().catch(() => '')
  rec(
    g,
    '★★★ 融合失败也进日志，并写出人话原因（不再是「点了没反应」）',
    /不属于当前原图/.test(failLog),
    `error="${failLog.trim()}"`,
  )
  await page.keyboard.press('Escape')
  await sleep(300)

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await page.screenshot({ path: `${OUT}/107-g92-extract.png` })
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G105 预设与情绪（用户 2026-10-05 第 14 条）：
// 参数右边那枚预设按钮 → 四大类菜单 → 选一条落在提示词上方；
// 人像质感调节带二级搭配；情绪调节在素材下方开一个 5×5 点位面板。
// 这一组钉的是**界面 → 节点数据**那一段；「id → 拼进提示词」由
// `presets.test.ts` 与 `generation.test.ts` 的单测钉住（两边合起来才是一条链）。
// ────────────────────────────────────────────────────────────
async function g105(browser) {
  const g = 'G105 预设与情绪'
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

  const gen = page.locator('[data-node-type="generation"]').first()
  const nodeId = await gen.getAttribute('data-node-id')
  const panel = await genPanel(page, gen)

  /** 读节点落库的 data（面板写的那些字段） */
  const storedData = async () => (await sharedRow(page, 'nodes', nodeId))?.data ?? {}

  /** ① 入口：参数行右侧那枚预设按钮 */
  const presetBtn = panel.locator('[data-panel-preset]')
  rec(g, '★ 参数行出现预设按钮', (await presetBtn.count()) === 1, `count=${await presetBtn.count()}`)
  {
    /** 位置：在参数 chip 的右边（用户原话「在节点参数右边加一个预设功能的按钮」） */
    const chip = panel.locator('[data-param-chip="model"]').first()
    const cb = await chip.boundingBox()
    const pb = await presetBtn.boundingBox()
    rec(g, '★ 它在模型 / 参数那一排的右侧', !!cb && !!pb && pb.x > cb.x, `chip=${cb?.x} 预设=${pb?.x}`)
  }

  await presetBtn.click()
  await sleep(300)
  const menu = panel.locator('[data-preset-menu]')
  rec(g, '★★ 点开出现预设菜单', (await menu.count()) === 1, `count=${await menu.count()}`)
  const categories = await menu
    .locator('[data-preset-category]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-preset-category')))
  rec(
    g,
    '★★ 四大类齐全（分镜叙事 / 空间与机位 / 设定图 / 质感调节）',
    /**
     * 判据取**集合**而不是先后顺序：两栏的分布是布局决定（左「分镜叙事 + 质感调节」、
     * 右「空间与机位 + 设定图」，与参考图一致），DOM 顺序是逐栏铺出来的。
     * 拿顺序当契约会把「换一下分栏」误判成功能坏了。
     */
    JSON.stringify([...categories].sort()) ===
      JSON.stringify(['camera', 'design', 'story', 'texture']),
    categories.join(','),
  )
  /** 条目数 = 15 条预设（分镜叙事 6 + 空间与机位 2 + 设定图 5 + 质感调节 2）+ 情绪调节 */
  const itemCount = await menu.locator('[data-preset], [data-preset-emotion]').count()
  rec(g, '★★ 条目一条不少（15 条预设 + 情绪调节）', itemCount === 16, `items=${itemCount}`)
  const names = (await menu.innerText()).replace(/\s+/g, ' ')
  rec(
    g,
    '★★ 用户点名的那些名字都在菜单里',
    [
      '调度故事板',
      '25宫格连贯分镜',
      '剧情推演四宫格',
      '画面推演 — 3 秒后',
      '画面推演 — 5 秒前',
      '720 全景',
      '多机位九宫格',
      '角色脸部三视图',
      '角色三视图',
      '角色设定图',
      '场景设定图',
      '产品设定图',
      '人像质感调节',
      '电影级光影校正',
    ].every((n) => names.includes(n)),
    names.slice(0, 120),
  )
  await page.screenshot({ path: `${OUT}/125-g105-preset-menu.png` })

  /**
   * ★★ **菜单尺寸**就是这一条的契约（用户 2026-10-05 第 2 条：「预设面板太小了，
   * 需要参考图二的位置以及大小还有分布」）。判据按**屏幕**：宽 519（±12）、
   * 条目行高 44（±3）、条目字号 20（设计值）。
   *
   * **高度刻意不钉**：以后加一条预设它必然变高，拿高度当契约会把正常迭代判成回归。
   */
  const menuGeom = await menu.evaluate((el) => {
    const rows = [...el.querySelectorAll('[data-preset]')]
    const first = rows[0]
    const icon = first?.querySelector('svg')
    const label = first?.querySelector('span:last-child')
    return {
      w: Math.round(el.getBoundingClientRect().width),
      rowH: first ? Math.round(first.getBoundingClientRect().height) : 0,
      rowFont: first ? getComputedStyle(first).fontSize : '',
      rows: rows.length,
      withIcon: rows.filter((r) => r.querySelector('svg')).length,
      /** 图标尺寸按**设计值**读（面板挂 0.75 缩放，rect 是屏幕值） */
      iconW: icon ? Math.round(parseFloat(getComputedStyle(icon).width)) : 0,
      iconColor: icon ? getComputedStyle(icon).color : '',
      textColor: label ? getComputedStyle(label).color : '',
    }
  })
  rec(
    g,
    '★★ 菜单尺寸对了：屏幕宽 519、行高 44、条目字号 20（设计值）',
    Math.abs(menuGeom.w - 519) <= 12 &&
      Math.abs(menuGeom.rowH - 44) <= 3 &&
      menuGeom.rowFont === '20px',
    JSON.stringify(menuGeom),
  )
  rec(
    g,
    '★★ 每一条预设自带矢量图标（第 8 条：不是符号字）',
    menuGeom.rows > 0 && menuGeom.withIcon === menuGeom.rows,
    `${menuGeom.withIcon}/${menuGeom.rows} 条带图标`,
  )
  /**
   * ★★ 图标**再放大一档**且**颜色 = 文字颜色**（用户 2026-10-05 第 4 批：「图五中预设面板
   * 里面的图标都有点小，需要放大，但是面板大小够了，颜色都要文字的颜色」）。
   * 改之前是 24 设计值 + `--text-2`（灰）—— 同一行里图标比文字淡一档，看着像禁用。
   */
  rec(
    g,
    '★★ 菜单每行图标放到 32（设计值），颜色与文字一致',
    menuGeom.iconW >= 30 && menuGeom.iconColor === menuGeom.textColor,
    `icon=${menuGeom.iconW}px iconColor=${menuGeom.iconColor} textColor=${menuGeom.textColor}`,
  )

  /**
   * ★★ **点别处的空白要收起**（用户 2026-10-05 第 3 批：「创作面板上的功能预设点击其他
   * 空白的区域需要取消，目前是需要重新点击那个按钮才会取消」）。
   *
   * 钉两个落点，它们各对应一个曾经漏掉的机制：
   * ① **面板里的空白**（左缘那块）：面板内的控件在 `pointerdown` 上 `stopPropagation()`，
   *    监听挂在冒泡阶段时根本收不到；
   * ② **菜单自己的空白**（两栏高度差留下的右下角）：以前整块菜单都算「点在菜单里」。
   *
   * 每条都先证明「那一点真的不是菜单项」再断言收起 —— 否则点到某一条预设也会关菜单，
   * 断言绿了却什么都没证明。
   */
  const closeByBlank = async (label, point, opts = {}) => {
    const requireInPanel = opts.requireInPanel !== false
    /** 这一下本来就该落在菜单**内部**（菜单自己的空白）还是外部（画布空白） */
    const expectInMenu = opts.expectInMenu === true
    /**
     * 后面还要接着验 Esc 分层，所以这里先把面板与菜单开回来。
     * 走 `genPanel` 而不是「直接点预设按钮」：点画布空白那次会把选中也清掉，
     * 面板本身跟着卸载 —— 只点按钮会扑空（第一次跑就死在这儿）。
     */
    const reopen = async () => {
      const p = await genPanel(page, gen)
      await p.locator('[data-panel-preset]').click()
      await sleep(300)
    }
    const hit = await page.evaluate((p) => {
      const el = document.elementFromPoint(p[0], p[1])
      return {
        inPanel: !!el?.closest('[data-creation-panel]'),
        inMenu: !!el?.closest('[data-preset-menu]'),
        onMenuButton: !!el?.closest('[data-preset-menu] button'),
      }
    }, point)
    await page.mouse.click(point[0], point[1])
    await sleep(320)
    const closed = (await panel.locator('[data-preset-menu]').count()) === 0
    rec(
      g,
      `★★ ${label}（实测点到的不是菜单项）→ 预设菜单收起`,
      (!requireInPanel || hit.inPanel) &&
        (expectInMenu ? hit.inMenu : !hit.inMenu) &&
        !hit.onMenuButton &&
        closed,
      `${JSON.stringify(hit)} @${point.map(Math.round).join(',')} → ${closed ? '已收起' : '仍开着'}`,
    )
    await reopen()
  }
  /**
   * 「别处」取**菜单左沿再往左 60px**那一竖条 —— 实测菜单宽 519，往往比面板还宽，
   * 面板里根本没有「菜单之外又还在面板里」的空白可点；那一竖条落在画布上
   * （`inPanel:false`），点它等于**点画布空白**：菜单收起，面板也跟着收起
   * （画布空白单击 = 取消选中的既定语义）。
   *
   * 不写死坐标：菜单是右对齐弹出的，位置随面板与视口变 —— 第一次写成
   * `panel.x + 30` 就点到了菜单项上（断言当场红）。
   */
  const menuHead = await panel.locator('[data-preset-menu]').boundingBox()
  await closeByBlank('点画布空白', [menuHead.x - 60, menuHead.y + 40], { requireInPanel: false })
  const menuBox2 = await panel.locator('[data-preset-menu]').boundingBox()
  await closeByBlank(
    '点菜单自己的空白',
    [menuBox2.x + menuBox2.width - 40, menuBox2.y + menuBox2.height - 30],
    { expectInMenu: true },
  )

  /** Esc 只收菜单，别把面板也关了（逐层收） */
  await page.keyboard.press('Escape')
  await sleep(300)
  rec(
    g,
    '★★ Esc 只收起预设菜单（创作面板还在）',
    (await panel.count()) === 1 && (await menu.count()) === 0,
    `panel=${await panel.count()} menu=${await menu.count()}`,
  )

  /**
   * ② 选一条：菜单收起 + **正文里多出一枚预设 chip**（用户 2026-10-05 追问：
   * 「预设还是单独放在最前方的第一排的继续改」—— 它必须像 @ 引用那样插在正文里，
   * 而不是输入框上面的一个横条）。
   *
   * 同时钉住示例小字的生命周期：正文还空着时它以**占位**形式显示，
   * 用户一写正文就消失（用户原话：「右边的小字只是给用户举例要输入什么内容，
   * 用户填写正文后就会隐藏」）。
   */
  await presetBtn.click()
  await sleep(250)
  await panel.locator('[data-preset="storyboard-25"]').click()
  await sleep(500)
  const presetChip = panel.locator('[data-panel-prompt] [data-mention-kind="preset"]')
  rec(
    g,
    '★★ 选完菜单收起、**正文里**出现预设 chip（不是单独一行）',
    (await menu.count()) === 0 &&
      (await presetChip.count()) === 1 &&
      (await presetChip.innerText()).includes('25宫格连贯分镜'),
    `chip=${await presetChip.count()} 文本=${(await presetChip.innerText().catch(() => '')).trim()}`,
  )
  rec(
    g,
    '★★ chip 与正文在**同一行**（不是自己占一行）',
    await panel.locator('[data-panel-prompt]').evaluate((el) => {
      const chip = el.querySelector('[data-token]')
      if (!chip) return false
      const range = document.createRange()
      range.selectNodeContents(el)
      /** 编辑器内容的顶边：chip 与它几乎同一 y ⇒ 同一条基线 */
      return Math.abs(chip.getBoundingClientRect().top - range.getBoundingClientRect().top) < 6
    }),
  )
  rec(
    g,
    '★★ 正文为空时显示**示例小字**（占位），一写正文就消失',
    await (async () => {
      const before = await panelPrompt(panel).evaluate((el) => el.dataset.empty === 'true')
      await panelPrompt(panel).click()
      await page.keyboard.type('一只猫')
      await sleep(400)
      const after = await panelPrompt(panel).evaluate((el) => el.dataset.empty === 'true')
      /**
       * 只删**刚打的那三个字**，不要用 `fill('')` —— 那会把正文连同预设 chip
       * 一起清掉（等于顺手取消了预设），后面「按钮上有小点 / 节点存了 id」两条就全落空。
       */
      for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace')
      await sleep(300)
      return before === true && after === false
    })(),
  )
  /**
   * 用户 2026-10-06 第 7 条：「功能预设右上角的小点删掉 —— 那个小点没有任何意义」。
   *
   * 断言从"小点在不在"翻成"小点**没了**、而选中态改由**底色**表达"：
   * 只钉"小点没了"会让"于是也看不出选没选"这种退步悄悄通过。
   */
  const presetBtnBg = await presetBtn.evaluate((el) => getComputedStyle(el).backgroundColor)
  rec(
    g,
    '★★ 右上角那颗"已选小点"已删（用户要求：它没有任何意义）',
    (await panel.locator('[data-preset-dot]').count()) === 0 && (await presetBtn.locator('span').count()) === 0,
    `dot=${await panel.locator('[data-preset-dot]').count()}`,
  )
  rec(
    g,
    '★★ 选中态改由**底色**表达（删了小点，得看得出当前有没有预设）',
    presetBtnBg !== 'rgba(0, 0, 0, 0)' && presetBtnBg !== 'transparent',
    `背景=${presetBtnBg}`,
  )
  /**
   * 图标重画（用户 2026-10-06 第 7 条：四个部件太挤、要按参考图重画、并放大）。
   *
   * 判据取**部件数与填充率**：新画法是四枚圆角方块、且铺满画布；
   * 旧画法（菱形 / 圆 / 方 / 十字）会同时踩中"有 circle"和"只占 61%"两条。
   */
  const glyphGeom = await presetBtn.evaluate((el) => {
    const svg = el.querySelector('svg')
    if (!svg) return null
    const box = svg.getBBox()
    const scale = svg.getBoundingClientRect().width / 24
    return {
      rects: svg.querySelectorAll('rect').length,
      circles: svg.querySelectorAll('circle').length,
      fill: box.width / 24,
      /** 画出来的实际大小（屏幕像素）：这才是用户眼里"图标多大" */
      painted: Math.round(box.width * scale * 10) / 10,
    }
  })
  /**
   * ⚠️ 填充率阈值取 **0.70**（实测 0.73）：旧画法实测 **0.61**（四个部件挤在画布中间），
   * 这一档刚好把两者分开；写 0.77 会把"已经完全铺开"的新图标判红（第一版就这么红过）。
   */
  rec(
    g,
    '★★ 预设图标按参考图重画：四个圆角方块（没有旧的圆 / 十字），且铺满画布（≥ 70%，旧版只有 61%）',
    !!glyphGeom && glyphGeom.rects === 4 && glyphGeom.circles === 0 && glyphGeom.fill >= 0.7,
    `rects=${glyphGeom?.rects} circles=${glyphGeom?.circles} 填充率=${glyphGeom?.fill?.toFixed(2)} 实际画出来=${glyphGeom?.painted}px`,
  )
  /** 正文里那枚 chip 用**同一份几何**（编辑器是命令式建 DOM，另一条渲染路径） */
  const chipGeomNow = await presetChip.evaluate((el) => {
    const svg = el.querySelector('svg')
    if (!svg) return null
    const box = svg.getBBox()
    return {
      rects: svg.querySelectorAll('rect').length,
      circles: svg.querySelectorAll('circle').length,
      fill: box.width / 24,
      caret: getComputedStyle(el, '::after').content,
    }
  })
  rec(
    g,
    '★★ chip 里是同一枚图标（4 个 rect、铺满画布），且右侧**没有下箭头**（用户：「不要右边的那个下方向符号了」）',
    !!chipGeomNow &&
      chipGeomNow.rects === 4 &&
      chipGeomNow.circles === 0 &&
      chipGeomNow.fill >= 0.7 &&
      (chipGeomNow.caret === 'none' || chipGeomNow.caret === 'normal'),
    `rects=${chipGeomNow?.rects} 填充率=${chipGeomNow?.fill?.toFixed(2)} ::after=${chipGeomNow?.caret}`,
  )
  await sleep(900)
  const afterPreset = await storedData()
  rec(
    g,
    '★★ 落库：节点上只存预设 id（不存正文）',
    afterPreset.preset === 'storyboard-25' && !('presetText' in afterPreset),
    JSON.stringify(afterPreset.preset),
  )
  await page.screenshot({ path: `${OUT}/126-g105-preset-row.png` })

  /** ③ 二级搭配：点**预设 chip**不是「切换预设」，而是选具体搭配（图十九） */
  await presetBtn.click()
  await sleep(250)
  await panel.locator('[data-preset="portrait-texture"]').click()
  await sleep(400)
  rec(
    g,
    '★★ 人像质感调节的 chip 可点（点它开搭配面板）',
    (await panel.locator('[data-panel-prompt] [data-mention-kind="preset"]').count()) === 1,
  )
  /**
   * ★★ **chip 的文字与正文同号**，外框与图标都放大
   * （用户 2026-10-05 第 4 批第 3 条：「预设功能里面的文字是 18px，正文是 20px，
   * 我需要两个文字要一样的大小，预设框能大一点没事，图标需要大一点」）。
   */
  const chipGeom = await panel.evaluate((el) => {
    const editor = el.querySelector('[data-panel-prompt]')
    const token = editor?.querySelector('[data-token]')
    const svg = token?.querySelector('svg')
    return {
      chipFont: token ? getComputedStyle(token).fontSize : '',
      bodyFont: editor ? getComputedStyle(editor).fontSize : '',
      chipH: token ? Math.round(parseFloat(getComputedStyle(token).height)) : 0,
      iconW: svg ? Math.round(parseFloat(getComputedStyle(svg).width)) : 0,
    }
  })
  rec(
    g,
    '★★ 预设 chip 的字号 = 正文字号，外框 / 图标都放大（38 / 24 设计值）',
    chipGeom.chipFont === chipGeom.bodyFont && chipGeom.chipH >= 34 && chipGeom.iconW >= 22,
    JSON.stringify(chipGeom),
  )
  await panel.locator('[data-panel-prompt] [data-mention-kind="preset"]').click()
  await sleep(300)
  const options = panel.locator('[data-preset-options]')
  const groups = await options
    .locator('[data-preset-option-group]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-preset-option-group')))
  rec(
    g,
    '★★ 搭配五组、每组三档（人景融合 / 光影融合 / 皮肤 / 纹理 / 锐度）',
    JSON.stringify(groups) === JSON.stringify(['fusion', 'light', 'skin', 'grain', 'sharp']) &&
      (await options.locator('[data-preset-choice]').count()) === 15,
    `groups=${groups.join(',')} choices=${await options.locator('[data-preset-choice]').count()}`,
  )
  /**
   * ★★ **搭配面板与菜单同宽同档**（用户第 2 条后半：「人像质感调节的面板也太小了」）。
   *
   * 判据取**相对**（与刚量过的那份菜单比），不写绝对值：两块是同一族的东西，
   * 差一档就是当初那次反馈。菜单此时已经收起（两块互斥），所以比对的是
   * 上面那次量到的 `menuGeom.w`。
   */
  const optsGeom = await options.evaluate((el) => {
    const choice = el.querySelector('[data-preset-choice]')
    return {
      w: Math.round(el.getBoundingClientRect().width),
      choiceH: choice ? Math.round(choice.getBoundingClientRect().height) : 0,
      choiceFont: choice ? getComputedStyle(choice).fontSize : '',
    }
  })
  rec(
    g,
    '★★ 人像质感搭配面板与预设菜单同宽同档（宽 519 / 行高 43.5 / 字号 20）',
    Math.abs(optsGeom.w - menuGeom.w) <= 3 &&
      Math.abs(optsGeom.choiceH - 44) <= 3 &&
      optsGeom.choiceFont === '20px',
    `${JSON.stringify(optsGeom)} vs 菜单宽 ${menuGeom.w}`,
  )
  await page.screenshot({ path: `${OUT}/127-g105-preset-options.png` })
  await options.locator('[data-preset-choice="fusion:deep"]').click()
  await sleep(900)
  const afterOption = await storedData()
  rec(
    g,
    '★★ 选搭配：写进 presetOptions，且不改变当前预设',
    afterOption.preset === 'portrait-texture' && afterOption.presetOptions?.fusion === 'deep',
    JSON.stringify(afterOption.presetOptions),
  )
  rec(
    g,
    '★ 选搭配后菜单**不关**（五组通常要连着调）',
    (await options.count()) === 1,
    `count=${await options.count()}`,
  )
  await page.keyboard.press('Escape')
  await sleep(250)

  /**
   * ④ 情绪调节：**独立面板**（用户 2026-10-05 第 1 条：「情绪调节是单独的一个面板，
   * 不是放在创作面板里面，参考图一，最上方参数旁边可以加上一个生成模型的选择」）。
   */
  await presetBtn.click()
  await sleep(250)
  await panel.locator('[data-preset-emotion]').click()
  await sleep(500)
  const box = page.locator('[data-panel-emotion]')
  rec(g, '★★ 情绪调节是**独立面板**（不再是创作面板里的一块）', (await box.count()) === 1 && (await panel.count()) === 0, `情绪=${await box.count()} 创作=${await panel.count()}`)
  rec(
    g,
    '★★ 头排有**生成模型**选择 + 比例 / 数量 + 生成按钮（照参考图一）',
    (await box.locator('[data-param-chip="emotionModel"]').count()) === 1 &&
      (await box.locator('[data-param-chip="emotionRatio"]').count()) === 1 &&
      (await box.locator('[data-param-chip="emotionCount"]').count()) === 1 &&
      (await box.locator('[data-emotion-run]').count()) === 1,
  )
  rec(
    g,
    '★★ 25 个点位、五个一排（5×5）',
    (await box.locator('[data-emotion]').count()) === 25,
    `dots=${await box.locator('[data-emotion]').count()}`,
  )
  const firstRowCount = await box.locator('[data-emotion]').evaluateAll(
    (els) => els.filter((e) => e.style.gridRow === '1').length,
  )
  rec(g, '★★ 五个一排', firstRowCount === 5, `firstRow=${firstRowCount}`)
  /**
   * 头排右侧的「比例 / 数量」（参考图二十的头部就是「比例 · 数量 · 生成」）。
   *
   * 它们改的是**节点上同一份参数**：在这里选 1:1，参数行那枚胶囊与节点 data 都要跟着变
   * —— 只钉「这两个 chip 在」是弱证据，会漏掉「两个地方各存一份」那种错。
   */
  await pickParam(box, 'emotionRatio', '1:1')
  await sleep(900)
  const afterRatio = await storedData()
  rec(
    g,
    '★★ 在这里改比例 = 改节点参数（与参数行同一份状态）',
    afterRatio.ratio === '1:1',
    `ratio=${JSON.stringify(afterRatio.ratio)}`,
  )
  const boxText = (await box.innerText()).replace(/\s+/g, ' ')
  rec(
    g,
    '★★ 四轴文案齐全（激动 / 平静 / 亲近 / 疏离）',
    ['激动', '平静', '亲近', '疏离'].every((t) => boxText.includes(t)),
    boxText.slice(0, 60),
  )
  rec(
    g,
    '★★ 默认定位在正中间的「淡然自若」',
    boxText.includes('情绪定位') && boxText.includes('淡然自若'),
    boxText.slice(-24),
  )
  await box.locator('[data-emotion="joyous"]').click()
  await sleep(900)
  const boxText2 = (await box.innerText()).replace(/\s+/g, ' ')
  rec(g, '★★ 点一个点位 → 底部定位跟着变', boxText2.includes('欣然愉悦'), boxText2.slice(-24))
  const afterEmotion = await storedData()
  rec(
    g,
    '★★ 落库：节点上存情绪 id',
    afterEmotion.emotion === 'joyous',
    JSON.stringify(afterEmotion.emotion),
  )
  await page.screenshot({ path: `${OUT}/128-g105-emotion.png` })

  /** 关闭 = 清掉这次的情绪（面板显示与否只看这一个事实） */
  await box.locator('[data-emotion-close]').click()
  await sleep(900)
  const afterClose = await storedData()
  rec(
    g,
    '★★ 关闭情绪面板 = 清掉情绪 + 回到创作面板（不留「关掉了但还在提示词里」）',
    (await box.count()) === 0 &&
      (await panel.count()) === 1 &&
      afterClose.emotion == null,
    `情绪=${await box.count()} 创作=${await panel.count()} emotion=${JSON.stringify(afterClose.emotion)}`,
  )

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G106 宫格切分（用户 2026-10-05 第 9 条）：
// 节点功能栏上的「宫格切分」→ 4 / 9 / 16 / 25 宫格 + 自定义；
// 切完在**原图右侧**排出一批新节点（原图不动），一次撤销可回退。
// ────────────────────────────────────────────────────────────
async function g106(browser) {
  const g = 'G106 宫格切分'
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

  /** ① 先让源节点出图（没图可切） */
  const src = page.locator('[data-node-type="generation"]').first()
  const srcId = await src.getAttribute('data-node-id')
  const panel = await genPanel(page, src)
  await configureGenPanel(page, panel, '底图：一只橘猫')
  await panel.locator('[data-panel-run]').click()
  for (let i = 0; i < 80; i++) {
    if ((await page.locator(`[data-node-id="${srcId}"] [data-node-asset]`).count()) > 0) break
    await sleep(250)
  }
  const hasAsset = (await page.locator(`[data-node-id="${srcId}"] [data-node-asset]`).count()) > 0
  rec(g, '★ 源节点已出图', hasAsset)
  if (!hasAsset) {
    await ctx.close()
    return
  }

  /** 跟随栏上应当出现「宫格切分」 */
  await genPanel(page, src)
  const splitBtn = page.locator('[data-follow-action="split"]')
  rec(g, '★★ 功能栏出现「宫格切分」', (await splitBtn.count()) === 1, `count=${await splitBtn.count()}`)
  await splitBtn.click()
  await sleep(300)
  const menu = page.locator('[data-split-menu]')
  const presets = await menu
    .locator('[data-split-preset]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-split-preset')))
  rec(
    g,
    '★★ 菜单四档齐全（2×2 / 3×3 / 4×4 / 5×5）+ 自定义',
    JSON.stringify(presets) === JSON.stringify(['2x2', '3x3', '4x4', '5x5']) &&
      (await menu.locator('[data-split-custom]').count()) === 1,
    presets.join(','),
  )
  await page.screenshot({ path: `${OUT}/129-g106-split-menu.png` })

  /** ② 4 宫格：右侧多出 4 个带图的节点，原图不动 */
  const beforeIds = await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  const srcBoxBefore = await src.boundingBox()
  await menu.locator('[data-split-preset="2x2"]').click()
  await sleep(1200)
  const afterIds = await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  const added = afterIds.filter((id) => !beforeIds.includes(id))
  rec(g, '★★ 4 宫格切出 4 个新节点', added.length === 4, `新增=${added.length}`)
  let withAsset = 0
  for (let i = 0; i < 80; i += 1) {
    withAsset = await page.evaluate(
      (ids) =>
        ids.filter((id) => !!document.querySelector(`[data-node-id="${id}"] [data-node-asset]`))
          .length,
      added,
    )
    if (withAsset === 4) break
    await sleep(250)
  }
  rec(g, '★★ 每一块都带自己的图（4/4）', withAsset === 4, `带图=${withAsset}`)
  rec(
    g,
    '★★ 新节点排在**原图右侧**（原图本身不动）',
    await (async () => {
      const srcBoxAfter = await src.boundingBox()
      const rightOfSource = await page.evaluate(
        (arg) => {
          const srcEl = document.querySelector(`[data-node-id="${arg.id}"]`)
          const sr = srcEl?.getBoundingClientRect()
          if (!sr) return false
          return arg.ids.every((id) => {
            const el = document.querySelector(`[data-node-id="${id}"]`)
            const r = el?.getBoundingClientRect()
            return r ? r.left >= sr.right - 2 : false
          })
        },
        { id: srcId, ids: added },
      )
      return rightOfSource && Math.abs(srcBoxAfter.width - srcBoxBefore.width) < 2
    })(),
  )
  await page.screenshot({ path: `${OUT}/130-g106-split-result.png` })

  /** 一步撤销：四块与它们的素材一起回退 */
  await page.keyboard.press('Control+z')
  await sleep(900)
  const afterUndo = await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  rec(
    g,
    '★★ 切分可一步撤销（4 个新节点一起回去）',
    afterUndo.length === beforeIds.length,
    `${beforeIds.length} → ${afterUndo.length}`,
  )

  /** ③ 自定义宫格：点 3×3 那格 = 切 9 块 */
  await genPanel(page, src)
  await page.locator('[data-follow-action="split"]').click()
  await sleep(250)
  await page.locator('[data-split-custom]').click()
  await sleep(250)
  const customMenu = page.locator('[data-split-custom-menu]')
  rec(g, '★★ 自定义宫格打开分割线预览', (await customMenu.count()) === 1)
  await customMenu.getByRole('button', { name: '增加横线' }).click()
  await customMenu.getByRole('button', { name: '增加竖线' }).click()
  const lines = customMenu.locator('[data-grid-axis]')
  rec(g, '★ 横竖各两条分割线', (await lines.count()) === 4)
  await lines.first().press('ArrowDown')
  await customMenu.locator('[data-split-confirm]').click()
  await sleep(1400)
  const afterCustom = await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  rec(
    g,
    '★★ 自定义 3×3 切出 9 个新节点',
    afterCustom.length === beforeIds.length + 9,
    `${beforeIds.length} → ${afterCustom.length}`,
  )
 await page.screenshot({ path: `${OUT}/131-g106-split-custom.png` })

 rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
 await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G107 节点右侧四件（用户 2026-10-05 第 10 条）：标注 / 旋转 / 下载 / 预览。
//   · 四个都在**有素材**时出现（空节点没得标没得转）；
//   · 旋转：点一下就在右边复制一个节点并连线，上方出现工具条
//     （✕ 旋转与镜像 / 角度 + 步长 / 左右·上下镜像 / 保存），保存才写像素；
//   · 标注：画笔 / 矩形 / 文字 / 颜色 / 粗细 / 撤销 / 重做 / 保存，
//     保存把标注合成成**原图右侧的新节点**（原图不动）；
//   · 预览：直接开灯箱，与双击同一条路。
// ────────────────────────────────────────────────────────────
async function g107(browser) {
  const g = 'G107 标注/旋转/预览'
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

  /** 先让源节点出图（没图就没有这四个动作） */
  const src = page.locator('[data-node-type="generation"]').first()
  const srcId = await src.getAttribute('data-node-id')
  const panel = await genPanel(page, src)
  await configureGenPanel(page, panel, '底图：一只橘猫')
  await panel.locator('[data-panel-run]').click()
  for (let i = 0; i < 80; i++) {
    if ((await page.locator(`[data-node-id="${srcId}"] [data-node-asset]`).count()) > 0) break
    await sleep(250)
  }
  const srcAsset = page.locator(`[data-node-id="${srcId}"] [data-node-asset]`)
  const hasSrcAsset = (await srcAsset.count()) > 0
  rec(g, '★ 源节点已出图', hasSrcAsset)
  if (!hasSrcAsset) {
    await ctx.close()
    return
  }
  const srcSrcBefore = await srcAsset.getAttribute('src')

  const nodeIds = async () =>
    page.locator('[data-node-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))

  /** ① 四个动作齐全 */
  await genPanel(page, src)
  const actions = await page
    .locator('[data-node-follow-bar] [data-follow-action]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-follow-action')))
  rec(
    g,
    '★★ 有素材时四件齐全（标注 / 旋转 / 下载 / 预览）',
    ['annotate', 'rotate', 'download', 'preview'].every((a) => actions.includes(a)),
    `动作=${actions.join(',')}`,
  )

  /** ② 预览 = 开灯箱（与双击同一条路） */
  await page.locator('[data-follow-action="preview"]').click()
  await sleep(500)
  rec(g, '★★ 「预览」直接开灯箱（和双击素材同一条路）', (await page.locator('[data-lightbox]').count()) === 1)
  const modeButtons = await page
    .locator('[data-lightbox-mode-bar] [data-lightbox-mode-button]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-lightbox-mode-button')))
  rec(
    g,
    '★★ 灯箱底部固定条是功能切换（查看 / 选区 / 标注 / 旋转）',
    ['view', 'crop', 'annotate', 'rotate'].every((m) => modeButtons.includes(m)),
    `模式=${modeButtons.join(',')}`,
  )
  await page.locator('[data-lightbox-mode-button="annotate"]').click()
  await sleep(350)
  rec(
    g,
    '★★ 点「标注」后全屏灯箱里直接展开标注组件',
    (await page.locator('[data-annotate-canvas]').count()) === 1 &&
      (await page.locator('[data-lightbox]').count()) === 1,
  )
  const editorLayout = await page.evaluate(() => {
    const rect = (selector) => document.querySelector(selector)?.getBoundingClientRect() ?? null
    const bar = rect('[data-lightbox-bottom-bar]')
    const tools = rect('[data-annotate-toolbar]')
    const mode = rect('[data-lightbox-mode-bar]')
    if (!bar || !tools || !mode) return null
    return {
      viewportH: window.innerHeight,
      barTop: bar.top,
      toolsTop: tools.top,
      barCenter: bar.left + bar.width / 2,
      modeCenter: mode.left + mode.width / 2,
      sizeBottom: rect('[data-lightbox-size]')?.bottom ?? -1,
      zoomBottom: rect('[data-lightbox-zoom]')?.bottom ?? -1,
    }
  })
  rec(
    g,
    '★★ 编辑器工具在上方、固定底栏在下方，像素 / 缩放 / 功能切换都在底部',
    !!editorLayout &&
      editorLayout.toolsTop < editorLayout.viewportH / 2 &&
      editorLayout.barTop > editorLayout.viewportH / 2 &&
      Math.abs(editorLayout.barCenter - editorLayout.modeCenter) <= 2 &&
      editorLayout.sizeBottom > editorLayout.barTop &&
      editorLayout.zoomBottom > editorLayout.barTop,
    JSON.stringify(editorLayout),
  )
  await page.locator('[data-lightbox-mode-button="view"]').click()
  await sleep(250)
  rec(
    g,
    '★ 点「查看」可退出当前编辑组件，回到普通预览',
    (await page.locator('[data-annotate-canvas]').count()) === 0 &&
      (await page.locator('[data-lightbox][data-lightbox-mode="view"]').count()) === 1,
  )
  await page.screenshot({ path: `${OUT}/132-g107-preview.png` })
  await page.locator('[data-lightbox-close]').click({ timeout: 3000 }).catch(() => {})
  await sleep(400)

  /** ③ 旋转：右边复制一个新节点 + 连线，上方出现工具条 */
  const beforeIds = await nodeIds()
  await genPanel(page, src)
  await page.locator('[data-follow-action="rotate"]').click()
  await sleep(900)
  const afterIds = await nodeIds()
  const added = afterIds.filter((id) => !beforeIds.includes(id))
  rec(g, '★★ 点「旋转」在右边复制出一个新节点', added.length === 1, `新增=${added.length}`)
  const copyId = added[0]
  rec(
    g,
    '★★ 新节点与源节点之间有一条连线',
    copyId
      ? (await page
          .locator(`[data-edge-source="${srcId}"][data-edge-target="${copyId}"]`)
          .count()) === 1
      : false,
  )
  /**
   * ⚠️ 2026-10-16：旋转从**独立的全屏层**搬进了**灯箱**（用户：「真正的操作组件区域在灯箱里面
   * 进行，统一设计」）。所以判据从 `[data-rotate-layer]` 换成「灯箱在 + 里面有旋转工具条」——
   * 只断言工具条还在的话，搬回去也不会红。
   */
  const rot = page.locator('[data-rotate-toolbar]')
  rec(
    g,
    '★★ 旋转工具条出现在**灯箱里**（不再是独立一层）',
    (await rot.count()) === 1 && (await page.locator('[data-lightbox]').count()) === 1,
    `工具条=${await rot.count()} 灯箱=${await page.locator('[data-lightbox]').count()}`,
  )
  const rotParts = await page.evaluate(() => ({
    close: !!document.querySelector('[data-rotate-close]'),
    angle: (document.querySelector('[data-rotate-angle]')?.textContent ?? '').trim(),
    step: !!document.querySelector('[data-rotate-step]'),
    mirrorH: !!document.querySelector('[data-rotate-mirror-h]'),
    mirrorV: !!document.querySelector('[data-rotate-mirror-v]'),
    save: !!document.querySelector('[data-rotate-save]'),
  }))
  rec(
    g,
    '★★ 工具条三部分齐全（✕ 旋转与镜像 / 角度 + 步长 / 镜像 / 保存）',
    rotParts.close && rotParts.step && rotParts.mirrorH && rotParts.mirrorV && rotParts.save,
    JSON.stringify(rotParts),
  )
  rec(g, '★ 初始角度是 0°', rotParts.angle === '0°', `angle=${rotParts.angle}`)
  /**
   * ★★ **旋转模式下灯箱的拖动 / 缩放照旧**（用户 2026-10-16：「交互不变，可以拖动，缩放」）。
   *
   * 这条正是「搬进灯箱」换来的东西：老那一层是独立全屏层，既不能拖动平移也不能滚轮缩放。
   * 此时角度还是 0，`transform` 是恒等变换，量出来的矩形与未变换时一致。
   */
  {
    const rotMedia = page.locator('[data-lightbox-media]')
    const rotBefore = await rotMedia.boundingBox()
    if (rotBefore) {
      const cx = rotBefore.x + rotBefore.width / 2
      const cy = rotBefore.y + rotBefore.height / 2
      await page.mouse.move(cx, cy)
      await page.mouse.down()
      await page.mouse.move(cx - 60, cy - 40, { steps: 10 })
      await page.mouse.up()
      await sleep(300)
      const rotAfter = await rotMedia.boundingBox()
      const rotDx = rotAfter ? Math.round(rotAfter.x - rotBefore.x) : 0
      const rotDy = rotAfter ? Math.round(rotAfter.y - rotBefore.y) : 0
      rec(
        g,
        '★★ 旋转模式下仍可按住拖动平移（交互不变）',
        Math.abs(rotDx) > 15 && Math.abs(rotDy) > 15,
        `Δx=${rotDx} Δy=${rotDy}`,
      )
      const zoomBefore = (await page.locator('[data-lightbox-zoom]').innerText()).trim()
      await page.mouse.move(rotAfter ? rotAfter.x + rotAfter.width / 2 : cx, rotAfter ? rotAfter.y + rotAfter.height / 2 : cy)
      await page.mouse.wheel(0, -240)
      await sleep(300)
      const zoomAfter = (await page.locator('[data-lightbox-zoom]').innerText()).trim()
      rec(g, '★★ 旋转模式下仍可滚轮缩放（交互不变）', zoomBefore !== zoomAfter, `${zoomBefore} → ${zoomAfter}`)
    } else {
      rec(g, '★★ 旋转模式下仍可按住拖动平移（交互不变）', false, '取不到图片矩形')
    }
  }
  await page.locator('[data-rotate-right]').click()
  await sleep(250)
  const angle90 = (await page.locator('[data-rotate-angle]').innerText()).trim()
  rec(g, '★★ 右转一下 = 角度按步长（90°）走', angle90 === '90°', `angle=${angle90}`)
  await page.locator('[data-rotate-mirror-h]').click()
  await sleep(200)
  rec(
    g,
    '★ 左右镜像可切换（按下态）',
    (await page.locator('[data-rotate-mirror-h]').getAttribute('aria-pressed')) === 'true',
  )
  await page.screenshot({ path: `${OUT}/133-g107-rotate.png` })

  const copySrcBefore = await page
    .locator(`[data-node-id="${copyId}"] [data-node-asset]`)
    .getAttribute('src')
  await page.locator('[data-rotate-save]').click()
  await page
    .locator('[data-rotate-toolbar]')
    .waitFor({ state: 'hidden', timeout: 8000 })
    .catch(() => {})
  await sleep(700)
  const copySrcAfter = await page
    .locator(`[data-node-id="${copyId}"] [data-node-asset]`)
    .getAttribute('src')
  const srcSrcAfterRotate = await srcAsset.getAttribute('src')
  rec(
    g,
    '★★ 保存后复制节点真的换了图（源节点那张没动）',
    !!copySrcAfter && copySrcAfter !== copySrcBefore && srcSrcAfterRotate === srcSrcBefore,
    `copy=${copySrcBefore === copySrcAfter ? '未变' : '已变'} src=${srcSrcBefore === srcSrcAfterRotate ? '未变' : '变了'}`,
  )
  rec(
    g,
    '★ 保存后灯箱与旋转工具条一起收起来',
    (await page.locator('[data-rotate-toolbar]').count()) === 0 &&
      (await page.locator('[data-lightbox]').count()) === 0,
  )

  /** ④ 标注：工具条齐全 + 画一笔 + 撤销/重做 + 保存出**新节点** */
  await genPanel(page, src)
  await page.locator('[data-follow-action="annotate"]').click()
  await sleep(700)
  /**
   * ⚠️ 2026-10-16：标注与旋转同一条落点 —— 从**独立的全屏层**搬进了**灯箱**
   * （用户：「真正的操作组件区域在灯箱里面进行，统一设计」）。判据跟着换成
   * 「灯箱在 + 里面有标注画布」；只断言画布还在的话，搬回去这一组照样绿。
   */
  rec(
    g,
    '★★ 点「标注」在**灯箱里**打开标注画布（不再是独立一层）',
    (await page.locator('[data-annotate-layer]').count()) === 1 &&
      (await page.locator('[data-lightbox]').count()) === 1,
    `画布=${await page.locator('[data-annotate-layer]').count()} 灯箱=${await page.locator('[data-lightbox]').count()}`,
  )
  const annParts = await page.evaluate(() => ({
    close: !!document.querySelector('[data-annotate-close]'),
    brush: !!document.querySelector('[data-annotate-tool="brush"]'),
    rect: !!document.querySelector('[data-annotate-tool="rect"]'),
    text: !!document.querySelector('[data-annotate-tool="text"]'),
    colors: document.querySelectorAll('[data-annotate-color]').length,
    size: !!document.querySelector('[data-annotate-size]'),
    undo: !!document.querySelector('[data-annotate-tool="undo"]'),
    redo: !!document.querySelector('[data-annotate-tool="redo"]'),
    save: !!document.querySelector('[data-annotate-save]'),
  }))
  rec(
    g,
    '★★ 标注工具条齐全（画笔 / 矩形 / 文字 / 颜色 / 粗细 / 撤销 / 重做 / 保存）',
    annParts.close &&
      annParts.brush &&
      annParts.rect &&
      annParts.text &&
      annParts.colors === 6 &&
      annParts.size &&
      annParts.undo &&
      annParts.redo &&
      annParts.save,
    JSON.stringify(annParts),
  )
  /** 画布要等底图 onLoad 之后才拿到像素尺寸（宽 0 时画不了） */
  for (let i = 0; i < 40; i++) {
    const w = await page
      .locator('[data-annotate-canvas]')
      .evaluate((el) => el.width)
      .catch(() => 0)
    if (w > 0) break
    await sleep(150)
  }
  const canvasBox = await page.locator('[data-annotate-canvas]').boundingBox()
  rec(g, '★ 标注画布拿到了图片像素尺寸', !!canvasBox && canvasBox.width > 4 && canvasBox.height > 4)
  if (canvasBox) {
    await page.mouse.move(canvasBox.x + canvasBox.width * 0.25, canvasBox.y + canvasBox.height * 0.25)
    await page.mouse.down()
    await page.mouse.move(canvasBox.x + canvasBox.width * 0.6, canvasBox.y + canvasBox.height * 0.7, {
      steps: 8,
    })
    await page.mouse.up()
    await sleep(300)
  }
  const undoBtn = page.locator('[data-annotate-tool="undo"]')
  const redoBtn = page.locator('[data-annotate-tool="redo"]')
  rec(g, '★★ 画完一笔「撤销」可用', await undoBtn.isEnabled())
  /**
   * 画完松手会触发一次 `click`，而舞台那条 `onClick` 是「单击空白关灯箱」——
   * 这一条钉住它没把刚画的灯箱关掉（用户 2026-10-16 报过同类的「拖一下灯箱没了」）。
   */
  rec(g, '★★ 画完一笔灯箱还在（没被那次单击关掉）', (await page.locator('[data-lightbox]').count()) === 1)
  await undoBtn.click()
  await sleep(250)
  rec(g, '★★ 撤销后「重做」可用（撤销 / 重做是配对的）', await redoBtn.isEnabled())
  await redoBtn.click()
  await sleep(250)
  rec(g, '★ 重做后「撤销」又可用', await undoBtn.isEnabled())

  /**
   * ★★ 文字图层（用户 2026-10-16）：文字必须能多次编辑、移动、缩放、改色、删除。
   * 这条不能只验“出现了 textarea”——要实际操作对象，并在最终保存后确认它被烘焙进像素。
   */
  const textTool = page.locator('[data-annotate-tool="text"]')
  await textTool.click()
  await sleep(200)
  await page.mouse.move(canvasBox.x + canvasBox.width * 0.3, canvasBox.y + canvasBox.height * 0.35)
  await page.mouse.down()
  await page.mouse.up()
  await sleep(300)
  const firstText = page.locator('[data-annotate-text-item]').first()
  rec(
    g,
    '★★ 点画面就在落点进入输入态（不再先去工具条填字）',
    (await page.locator('[data-annotate-text-item]').count()) === 1 &&
      (await page.locator('[data-annotate-text-editor]').count()) === 1 &&
      (await page.locator('[data-annotate-text-editor]').evaluate((el) => document.activeElement === el)),
  )
  await page.locator('[data-annotate-text-editor]').fill('第一次编辑')
  await page.keyboard.press('Enter')
  await sleep(200)
  await firstText.dblclick()
  await page.locator('[data-annotate-text-editor]').fill('第二次编辑')
  await page.keyboard.press('Enter')
  await sleep(200)
  rec(
    g,
    '★★ 文字可以反复双击编辑，正文按对象更新',
    (await firstText.innerText()).includes('第二次编辑'),
    await firstText.innerText(),
  )
  await page.locator('[data-annotate-color="#0091ff"]').click()
  await sleep(150)
  const textColor = await firstText.evaluate((el) => getComputedStyle(el).color)
  rec(g, '★★ 选中文字后改颜色立即生效', textColor === 'rgb(0, 145, 255)', textColor)

  const moveBefore = await firstText.boundingBox()
  if (moveBefore) {
    await page.mouse.move(moveBefore.x + 5, moveBefore.y + moveBefore.height / 2)
    await page.mouse.down()
    await page.mouse.move(moveBefore.x + 35, moveBefore.y + moveBefore.height / 2 + 18, { steps: 6 })
    await page.mouse.up()
    await sleep(200)
  }
  const moveAfter = await firstText.boundingBox()
  rec(
    g,
    '★★ 文字对象可以拖动位置',
    !!moveBefore && !!moveAfter && Math.abs(moveAfter.x - moveBefore.x) > 15,
    moveBefore && moveAfter ? `Δx=${Math.round(moveAfter.x - moveBefore.x)}` : '取不到矩形',
  )

  const fontBefore = await firstText.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  const resizeHandle = page.locator('[data-annotate-text-resize]')
  const handleBox = await resizeHandle.boundingBox()
  if (handleBox) {
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(handleBox.x + handleBox.width / 2 + 36, handleBox.y + handleBox.height / 2 + 18, {
      steps: 6,
    })
    await page.mouse.up()
    await sleep(200)
  }
  const fontAfter = await firstText.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  rec(g, '★★ 文字右下角手柄可以放大 / 缩小', fontAfter > fontBefore, `${fontBefore} → ${fontAfter}`)

  await page.mouse.move(canvasBox.x + canvasBox.width * 0.72, canvasBox.y + canvasBox.height * 0.55)
  await page.mouse.down()
  await page.mouse.up()
  await sleep(250)
  await page.locator('[data-annotate-text-editor]').fill('待删除文字')
  await page.keyboard.press('Enter')
  await sleep(200)
  rec(
    g,
    '★ 可以叠加第二块文字对象，且每块都在画面里直接输入',
    (await page.locator('[data-annotate-text-item]').count()) === 2,
  )
  await page.locator('[data-annotate-text-delete]').click()
  await sleep(200)
  rec(g, '★★ 选中的文字可以删除，且不影响其它文字', (await page.locator('[data-annotate-text-item]').count()) === 1)
  await page.screenshot({ path: `${OUT}/134-g107-annotate.png` })

  /**
   * ★★ 标注模式下灯箱的**中键拖动平移 / 滚轮缩放**照旧（左键被「画」占走，
   * 平移只能靠中键 —— 这正是把标注搬进灯箱换来的东西，老那一层两样都没有）。
   */
  {
    const annMedia = page.locator('[data-lightbox-media]')
    const annBefore = await annMedia.boundingBox()
    if (annBefore) {
      const annCx = annBefore.x + annBefore.width / 2
      const annCy = annBefore.y + annBefore.height / 2
      await page.mouse.move(annCx, annCy)
      await page.mouse.down({ button: 'middle' })
      await page.mouse.move(annCx - 60, annCy - 40, { steps: 10 })
      await page.mouse.up({ button: 'middle' })
      await sleep(300)
      const annAfter = await annMedia.boundingBox()
      const annDx = annAfter ? Math.round(annAfter.x - annBefore.x) : 0
      const annDy = annAfter ? Math.round(annAfter.y - annBefore.y) : 0
      rec(
        g,
        '★★ 标注模式下**中键**可拖动平移（左键留给画）',
        Math.abs(annDx) > 15 && Math.abs(annDy) > 15,
        `Δx=${annDx} Δy=${annDy}`,
      )
      const annZoomBefore = (await page.locator('[data-lightbox-zoom]').innerText()).trim()
      await page.mouse.move(annAfter ? annAfter.x + annAfter.width / 2 : annCx, annAfter ? annAfter.y + annAfter.height / 2 : annCy)
      await page.mouse.wheel(0, -240)
      await sleep(300)
      const annZoomAfter = (await page.locator('[data-lightbox-zoom]').innerText()).trim()
      rec(g, '★★ 标注模式下仍可滚轮缩放（交互不变）', annZoomBefore !== annZoomAfter, `${annZoomBefore} → ${annZoomAfter}`)
    } else {
      rec(g, '★★ 标注模式下**中键**可拖动平移（左键留给画）', false, '取不到图片矩形')
    }
  }

  const beforeAnnIds = await nodeIds()
  const srcBoxForAnn = await src.boundingBox()
  await page.locator('[data-annotate-save]').click()
  await page
    .locator('[data-annotate-layer]')
    .waitFor({ state: 'hidden', timeout: 8000 })
    .catch(() => {})
  await sleep(900)
  const afterAnnIds = await nodeIds()
  const annAdded = afterAnnIds.filter((id) => !beforeAnnIds.includes(id))
  rec(g, '★★ 保存标注出一个**新节点**（原图不被覆盖）', annAdded.length === 1, `新增=${annAdded.length}`)
  rec(
    g,
    '★ 保存后灯箱与标注画布一起收起来',
    (await page.locator('[data-annotate-layer]').count()) === 0 &&
      (await page.locator('[data-lightbox]').count()) === 0,
  )
  const annId = annAdded[0]
  const annPlacementOk = annId
    ? await (async () => {
        const el = page.locator(`[data-node-id="${annId}"]`)
        const box = await el.boundingBox()
        const hasImg = (await el.locator('[data-node-asset]').count()) === 1
        return (
          !!box && !!srcBoxForAnn && box.x >= srcBoxForAnn.x + srcBoxForAnn.width - 2 && hasImg
        )
      })()
    : false
  rec(g, '★★ 标注结果落在原图右侧且带着图', annPlacementOk)
  /**
   * ★★ 合成这一步**真的画进像素**了：标注图与源图必须**不是同一张**。
   * 只验「多了一个节点」是抓不住「ops 一条都没画进去」的 —— 那种情况下新节点照样在、
   * 也带着图，只是内容与源图逐字节相同（hash 一样 ⇒ src 一样）。
   */
  const annSrcAfter = annId
    ? await page.locator(`[data-node-id="${annId}"] [data-node-asset]`).getAttribute('src')
    : null
  rec(
    g,
    '★★ 标注图与源图**不是同一张**（标注真的合成进像素了）',
    !!annSrcAfter && annSrcAfter !== srcSrcBefore,
    annSrcAfter === srcSrcBefore ? '与源图逐字节相同（等于没画）' : '',
  )
  const blueTextPixels = annSrcAfter
    ? await page.evaluate(async (src) => {
        const img = new Image()
        img.src = src
        await img.decode().catch(() => {})
        if (!img.naturalWidth) return 0
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const g2 = canvas.getContext('2d')
        if (!g2) return 0
        g2.drawImage(img, 0, 0)
        const data = g2.getImageData(0, 0, canvas.width, canvas.height).data
        let blue = 0
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] < 80 && data[i + 2] > 180) blue += 1
        }
        return blue
      }, annSrcAfter)
    : 0
  rec(g, '★★ 文字图层的颜色真的被烘焙进最终像素', blueTextPixels > 0, `蓝色像素=${blueTextPixels}`)
  await page.screenshot({ path: `${OUT}/135-g107-annotate-result.png` })

  /** ⑤ 拿到新图之后，那两个动作仍然在（不是只对第一张有效） */
  if (annId) await genPanel(page, page.locator(`[data-node-id="${annId}"]`))
  const annActions = await page
    .locator('[data-node-follow-bar] [data-follow-action]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-follow-action')))
  rec(
    g,
    '★ 新出来的标注图同样带齐四件',
    ['annotate', 'rotate', 'download', 'preview'].every((a) => annActions.includes(a)),
    `动作=${annActions.join(',')}`,
  )

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G108 情绪 = 识别人脸 → 点生成**直接出图**（用户 2026-10-06 定的口径）。
//
// 用户原话：「先自动识别出面部，识别不了的话要手动框选，然后就点击生成后就直接生成了，
// 不用出局部图的节点然后再进行生成再通过融合节点融合，我的融合节点是另外一套工作流的逻辑」。
//
// 所以这一组要同时钉住两件事：**该有的有**（认脸 → 写 `faceBox` → 直接出图），
// **不该有的没有**（整条流程只多一个节点，且没有 fusion）。
//
// 用的还是真链路：mock 渠道的 `completeText` 对「人脸外接框」那一问回一个固定框（测试夹具）；
// 源图是 mock 现造的一整块纯色，本机检测认不出它，于是正常会走到「问模型」那条回退。
// ────────────────────────────────────────────────────────────
async function g108(browser) {
  const g = 'G108 情绪改脸'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /**
   * 记下**本机人脸检测**那套静态文件的请求（worker / wasm / tflite 模型）。
   *
   * 为什么必须这么钉：本机检测是**新加的第一条路**，排在「问模型」前面。它要是
   * 根本没被调用（worker 路径写错、平台端口忘了接），后面那条回退照样能把 G108
   * 跑绿 —— 那就成了「代码写了、功能没启用」这种最难发现的假通过。
   */
  const mediapipeRequests = []
  page.on('request', (r) => {
    if (r.url().includes('/mediapipe/')) mediapipeRequests.push(r.url())
  })

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)

  /** ① 先让源节点出一张图（要被改表情的那张） */
  const src = page.locator('[data-node-type="generation"]').first()
  const srcId = await src.getAttribute('data-node-id')
  const panel = await genPanel(page, src)
  await configureGenPanel(page, panel, '一个女孩子站在窗边')
  await panel.locator('[data-panel-run]').click()
  for (let i = 0; i < 80; i++) {
    if ((await page.locator(`[data-node-id="${srcId}"] [data-node-asset]`).count()) > 0) break
    await sleep(250)
  }
  const hasSrc = (await page.locator(`[data-node-id="${srcId}"] [data-node-asset]`).count()) > 0
  rec(g, '★ 源节点已出图（要被改表情的那张）', hasSrc)
  if (!hasSrc) {
    await ctx.close()
    return
  }
  const idsBefore = await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))

  /** ② 打开情绪面板（预设菜单里的「情绪调节」） */
  await genPanel(page, src)
  await panel.locator('[data-panel-preset]').click()
  await sleep(300)
  await page.locator('[data-preset-emotion]').click()
  await sleep(500)
  rec(g, '★ 情绪面板打开（在素材下方）', (await page.locator('[data-emotion-panel]').count()) === 1)

  /**
   * ★★ 框要在**生成之前**就出现（用户 2026-10-06：
   * 「说是会把认出的人脸框在预览素材上，但是这是点击生成之后才会出现，我要的是生成之前就出现」）。
   *
   * 面板一开（= 选中情绪）就在后台认脸，所以这里**还没点生成**，预览上就该有框。
   */
  let previewBoxBeforeRun = false
  for (let i = 0; i < 40; i += 1) {
    if ((await page.locator('[data-emotion-facebox]').count()) === 1) {
      previewBoxBeforeRun = true
      break
    }
    await sleep(250)
  }
  rec(g, '★★ 一打开情绪面板，预览上就框出了人脸（**不用先点生成**）', previewBoxBeforeRun)

  /** ③ 选一个情绪点位 → 点生成（走「局部改脸」那条路） */
  await page.locator('[data-emotion="joyous"]').click()
  await sleep(250)
  rec(
    g,
    '★ 选中一个情绪点位',
    (await page.locator('[data-emotion="joyous"]').getAttribute('aria-pressed')) === 'true',
  )
  await page.locator('[data-emotion-run]').click()

  /**
   * ④ 等**直接出的那张图**。
   *
   * 口径（用户 2026-10-06）：「点生成后就直接生成了」——不再有局部图节点，
   * 也不再有融合节点。落位走 `Alt+R` 那条规则（保留源图、在它右侧铺一个新节点），
   * 所以这里期望**恰好一个**新节点，而且它带图。
   */
  let addedIds = []
  let newWithAsset = []
  for (let i = 0; i < 160; i += 1) {
    addedIds = (
      await page
        .locator('[data-node-id]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
    ).filter((id) => !idsBefore.includes(id))
    newWithAsset = await page.evaluate(
      (ids) =>
        ids.filter((id) =>
          Boolean(document.querySelector(`[data-node-id="${id}"] [data-node-asset]`)),
        ),
      addedIds,
    )
    if (newWithAsset.length > 0) break
    await sleep(250)
  }
  rec(
    g,
    '★★ 点生成**直接出图**：源图右侧多了一个带图的新节点',
    newWithAsset.length > 0,
    `新节点=${addedIds.length} · 带图=${newWithAsset.length}`,
  )
  rec(
    g,
    '★★ **没有**中间节点：整条流程只多出这一个节点（不建局部图、不建融合）',
    addedIds.length === 1,
    `added=${JSON.stringify(addedIds)}`,
  )
  const addedTypes = await page.evaluate(
    (ids) =>
      ids.map((id) =>
        document.querySelector(`[data-node-id="${id}"]`)?.getAttribute('data-node-type'),
      ),
    addedIds,
  )
  rec(
    g,
    '★★ 多出来的节点里**一个 fusion 都没有**（融合节点是另一套工作流，不该被情绪调节借走）',
    !addedTypes.includes('fusion'),
    `types=${JSON.stringify(addedTypes)}`,
  )
  rec(
    g,
    '★★ 情绪调节真的起用了**本机人脸检测**（worker 与模型被加载，不是只走了「问模型」回退）',
    mediapipeRequests.some((u) => u.includes('face-detector-worker.js')) &&
      mediapipeRequests.some((u) => u.endsWith('.tflite')),
    `本机检测请求 ${mediapipeRequests.length} 条`,
  )
  /** 源节点上要落下「脸在哪」—— 这是这次生成唯一多出来的信息，提示词靠它点名改哪张脸 */
  const srcData = await readNodeData(page, srcId)
  rec(
    g,
    '★★ 识别结果写进了源节点的 `faceBox`（提示词靠它说清「改哪张脸」）',
    Boolean(srcData.faceBox && srcData.faceBox.w > 0 && srcData.faceBox.h > 0),
    JSON.stringify(srcData.faceBox ?? null),
  )
  if (newWithAsset.length === 0) {
    await page.screenshot({ path: `${OUT}/136-g108-emotion-fail.png` })
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
    await ctx.close()
    return
  }

  /** ⑤ 新节点不许压住源图（`Alt+R` 的落位规则本来就让位，这里把它钉住） */
  const overlap = await page.evaluate(
    (arg) => {
      const rect = (id) => document.querySelector(`[data-node-id="${id}"]`)?.getBoundingClientRect()
      const a = rect(arg.newId)
      const s = rect(arg.srcId)
      if (!a || !s) return null
      const hit = (x, y) => x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom
      return { newVsSrc: hit(a, s) }
    },
    { newId: newWithAsset[0], srcId },
  )
  rec(
    g,
    '★★ 新出的那张图不压住源图',
    !overlap || !overlap.newVsSrc,
    JSON.stringify(overlap),
  )
  await page.screenshot({ path: `${OUT}/137-g108-emotion-result.png` })

  /**
   * ⑥ **手动框脸**（用户原话：「识别不了的话要手动框选」）。
   *
   * 这条入口**常驻**在预览图上，不只用来兜「认不出来」：合影里自动取的是最大的那张脸，
   * 未必是用户想改的那张 —— 认错了也得有地方改。
   * 它**只写 `data.faceBox`**：不建节点、也不触发生成。
   */
  await page.keyboard.press('Escape')
  await sleep(300)
  await genPanel(page, src)
  await panel.locator('[data-panel-preset]').click()
  await sleep(300)
  await page.locator('[data-preset-emotion]').click()
  await sleep(450)
  rec(
    g,
    '★ 面板预览上画出了识别到的人脸框（一眼看出认的是哪张脸）',
    (await page.locator('[data-emotion-facebox]').count()) === 1,
  )
  const boxBefore = JSON.stringify((await readNodeData(page, srcId)).faceBox ?? null)
  const idsBeforeReframe = await page
    .locator('[data-node-id]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
  const reframeBtn = page.locator('[data-emotion-reframe]')
  rec(g, '★ 面板上有「手动框脸」入口（常驻，不是只在失败时才出现）', (await reframeBtn.count()) === 1)
  if ((await reframeBtn.count()) === 1) {
    await reframeBtn.click()
    await sleep(600)
    rec(
      g,
      '★★ 点它开的是**框脸灯箱**：有框选条、**没有**「比例」档（比例是裁图用的，框脸不需要）',
      (await page.locator('[data-lightbox-crop-bar]').count()) === 1 &&
        (await page.locator('[data-lightbox-crop-ratio]').count()) === 0,
    )
    /**
     * 拖拽坐标必须按**图片自己的显示范围**算，不能按舞台。
     *
     * 舞台是整块灯箱，图在里面按比例适配（可能左右或上下留空）。
     * 按舞台比例拖，落点会跑到图外 —— 框会被夹成「整张图」，
     * 断言看着还是「变过了」，其实画的是错的框（第一版就是这么过的）。
     */
    const media = await page.locator('[data-lightbox-media]').first().boundingBox()
    /**
     * 框要**够大**才会解禁「用这个框」（短边下限 32px，按**原图像素**算）。
     * mock 产物的长边只有 64px（`MOCK_LONGEST_SIDE`），所以要拖到七成左右 ——
     * 拖三成的话换算回原图不到 32px，按钮是禁用的（那一版就卡在这）。
     */
    await page.mouse.move(media.x + media.width * 0.15, media.y + media.height * 0.15)
    await page.mouse.down()
    await page.mouse.move(media.x + media.width * 0.85, media.y + media.height * 0.85, { steps: 10 })
    await page.mouse.up()
    await sleep(300)
    /**
     * 先单独钉「拖出来的框够不够用」：按钮是**禁用**的就没法确认，
     * 那时后面那条「faceBox 变了」会失败，但看不出是拖动没生效还是写入没生效。
     */
    rec(
      g,
      '★ 框够大之后「用这个框」才可点（太小的时候是禁用的）',
      await page.locator('[data-lightbox-crop-apply]').isEnabled(),
    )
    await page.locator('[data-lightbox-crop-apply]').click()
    /**
     * 轮询等落库，而不是 `sleep` 一个猜的时长。
     *
     * 节点数据是**防抖落库**的（800ms 一批）：确认之后立刻读 IndexedDB，
     * 拿到的还是上一版 —— 这条断言最初就是栽在这上面（框写进去了，读得太早）。
     */
    let boxAfter = boxBefore
    for (let i = 0; i < 20; i += 1) {
      boxAfter = JSON.stringify((await readNodeData(page, srcId)).faceBox ?? null)
      if (boxAfter !== boxBefore) break
      await sleep(250)
    }
    rec(
      g,
      '★★ 确认后 `faceBox` 真的换成了你框的那块（不是被夹成整张图）',
      boxAfter !== 'null' &&
        boxAfter !== boxBefore &&
        (() => {
          const b = JSON.parse(boxAfter)
          return b.w > 0 && b.w < 1 && b.h > 0 && b.h < 1
        })(),
      `${boxBefore} → ${boxAfter}`,
    )
    const idsAfterReframe = await page
      .locator('[data-node-id]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
    rec(
      g,
      '★★ 框脸**不新建任何节点**（它只是把「脸在哪」补上）',
      idsAfterReframe.length === idsBeforeReframe.length,
      `${idsBeforeReframe.length} → ${idsAfterReframe.length}`,
    )
    await page.screenshot({ path: `${OUT}/138-g108-emotion-reframe.png` })
  }

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G109 本机人脸检测（MediaPipe BlazeFace，随包走的 wasm + tflite）
 *
 * 背景（用户 2026-10-06：「你看之前我给你看的那个 github 的项目，他也是识别人脸的」）：
 * 参照 VOZEB-PRO，把「脸在哪」从**问对话模型**改成**本机检测** —— 不联网、不花渠道、
 * 不依赖任何模型能力。它现在是「情绪调节」识别人脸的**第一条路**（G108）。
 *
 * 这一组直接打那条路本身：拿 MediaPipe 官方人像夹具，走应用自己那份
 * worker + wasm + tflite，断言**真的认出了脸、框落在合理位置**。
 *
 * 为什么不能只靠 G108 覆盖：G108 的源图是 mock 现造的一整块纯色，本来就没有脸 ——
 * 它只能证明「没认到时回退是对的」，证明不了「有脸时认得出来」。两条各管一半，
 * 少一条就会留下「检测器其实一直返回 0 张脸」这种假通过。
 */
async function g109(browser) {
  const g = 'G109 本机人脸检测'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const mediapipeRequests = []
  page.on('request', (r) => {
    if (r.url().includes('/mediapipe/')) mediapipeRequests.push(r.url())
  })

  await gotoProjects(page)

  const b64 = readFileSync('scripts/fixtures/mediapipe-portrait.jpg').toString('base64')
  const out = await page.evaluate(async (payload) => {
    const blob = await (await fetch(`data:image/jpeg;base64,${payload}`)).blob()
    const bitmap = await createImageBitmap(blob)
    const size = { width: bitmap.width, height: bitmap.height }
    const worker = new Worker('mediapipe/face-detector-worker.js')
    const reply = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ timeout: true }), 45000)
      worker.onmessage = (event) => {
        clearTimeout(timer)
        resolve(event.data)
      }
      worker.onerror = (event) => {
        clearTimeout(timer)
        resolve({ workerError: event.message || 'worker error' })
      }
      worker.postMessage({ id: 1, image: bitmap }, [bitmap])
    })
    worker.terminate()
    return { size, reply }
  }, b64)

  rec(
    g,
    '★ 本机检测的三样静态文件都被真正加载（worker 脚本 / wasm / tflite 模型）',
    mediapipeRequests.some((u) => u.includes('face-detector-worker.js')) &&
      mediapipeRequests.some((u) => u.includes('vision_wasm_internal.wasm')) &&
      mediapipeRequests.some((u) => u.endsWith('.tflite')),
    mediapipeRequests.map((u) => u.split('/mediapipe/')[1] || u).join(' / '),
  )

  if (out.reply?.timeout || out.reply?.workerError || out.reply?.error) {
    rec(
      g,
      '★★ 真人像上认出了人脸',
      false,
      out.reply.timeout ? 'worker 超时' : out.reply.workerError || out.reply.error,
    )
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
    await ctx.close()
    return
  }

  const faces = out.reply?.faces ?? []
  rec(g, '★★ 真人像上认出了人脸（不是 0 张）', faces.length >= 1, `faces=${faces.length}`)

  const first = faces[0]
  if (!first) {
    rec(g, '★★ 框落在画面内、尺寸合理', false, '没有脸可判')
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
    await ctx.close()
    return
  }

  const { width: W, height: H } = out.size
  const inside = first.x >= 0 && first.y >= 0 && first.x + first.width <= W && first.y + first.height <= H
  const wRatio = first.width / W
  const hRatio = first.height / H
  rec(
    g,
    '★★ 框落在画面内，且占画面的比例是「一张脸」该有的样子（不是整张图）',
    inside && wRatio > 0.05 && wRatio < 0.9 && hRatio > 0.05 && hRatio < 0.9,
    `x=${first.x.toFixed(0)} y=${first.y.toFixed(0)} w=${first.width.toFixed(0)} h=${first.height.toFixed(0)} ` +
      `(${W}x${H} → ${(wRatio * 100).toFixed(0)}% × ${(hRatio * 100).toFixed(0)}%)`,
  )
  rec(g, '★ 可信度够高（> 0.5）', (first.score ?? 0) > 0.5, `score=${first.score?.toFixed(3)}`)
  /** 人像构图：脸在上半部。位置判据能挡住「框认出来了但坐标系搞反了」这类错 */
  const centerY = (first.y + first.height / 2) / H
  rec(g, '★ 脸的纵向中心落在上半部（坐标系没搞反）', centerY < 0.5, `centerY=${centerY.toFixed(2)}`)
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

export {
  g91,
  g92,
  g105,
  g106,
  g107,
  g108,
  g109,
}
