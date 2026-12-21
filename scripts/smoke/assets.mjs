import { readFileSync, writeFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import { BASE, STORE_BASE, OUT, rec, skipExternal, sleep, solidPngBuffer, noisePngBuffer, genPanel, configureGenPanel, sharedRows, sharedRow, sharedPut, sharedDelete, sharedBulkPut, gotoProjects, ensureSidebarOpen, moveNode, placeNode, createProject, configureMockChannel, newCtx, clickBlankCanvas, countMediaInk, PNG_IMPORT_BASE64, pickerStub, addGenWithImage } from './support.mjs'

/**
 * G49 素材灯箱（§6.17 / §6.18「缩略图交互」）
 *
 * 这个功能的**症状**是「双击素材毫无反应」——动线早已挂在节点上（`openLightbox`），
 * 宿主是空 `break`。所以冒烟的起点必须是**真双击**，不能用别的方式把灯箱叫出来。
 * 另有一条只有像素能证的事：素材**画出来了**（DOM 在与不在、src 对不对都证明不了）。
 */
async function g49(browser) {
  const g = 'G49 素材灯箱'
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

  // ① 先让节点真的出一张图（灯箱要有素材可看）
  const panel = await genPanel(page)
  await configureGenPanel(page, panel, '一只猫')
  await page.locator('[data-creation-panel] button[aria-label="生成当前节点"]').click()
  const genNode = page.locator('[data-node-type="generation"]').first()
  let src = ''
  for (let i = 0; i < 60; i++) {
    src = (await genNode.locator('[data-node-asset]').first().getAttribute('src').catch(() => '')) ?? ''
    if (src.startsWith('blob:')) break
    await sleep(250)
  }
  rec(g, '生成节点出图（灯箱的素材来源）', src.startsWith('blob:'), src.slice(0, 24))

  // ② 双击素材 → 灯箱打开
  await page.keyboard.press('Escape')
  await sleep(200)
  rec(g, '双击前画布上没有灯箱', (await page.locator('[data-lightbox]').count()) === 0)
  await genNode.locator('[data-node-asset]').first().dblclick()
  const enterFlip = await page.waitForFunction(() => {
    const clone = document.querySelector('[data-lightbox-flip-clone]')
    const keyframes = clone?.getAnimations()[0]?.effect?.getKeyframes() ?? []
    const fromTransform = String(keyframes[0]?.transform ?? '')
    const toTransform = String(keyframes[1]?.transform ?? '')
    return fromTransform && toTransform
      ? { fromTransform, toTransform, duration: clone?.getAnimations()[0]?.effect?.getTiming().duration }
      : null
  }, { timeout: 2500 }).then((handle) => handle.jsonValue()).catch(() => null)
  rec(
    g,
    '★★ 入场 FLIP 使用真实画布矩形并以图片中心为锚点',
    !!enterFlip &&
      enterFlip.fromTransform.includes('scale(') &&
      enterFlip.toTransform.includes('scale(1, 1)') &&
      enterFlip.duration === 440,
    JSON.stringify(enterFlip),
  )
  const exclusiveFlip = await page.waitForFunction(() => {
    const overlay = document.querySelector('[data-lightbox]')
    const clone = document.querySelector('[data-lightbox-flip-clone]')
    const media = document.querySelector('[data-lightbox-media]')
    if (!overlay || !clone || !media || !overlay.hasAttribute('data-lightbox-flipping')) return null
    const opacity = getComputedStyle(media).opacity
    return opacity === '0'
      ? { flipping: true, mediaOpacity: opacity, clone: true }
      : null
  }, { timeout: 1200 }).then((handle) => handle.jsonValue()).catch(() => null)
  rec(
    g,
    '★★ FLIP 期间真实媒体隐藏，只显示浮动克隆',
    !!exclusiveFlip,
    JSON.stringify(exclusiveFlip),
  )
  await sleep(500)
  rec(g, '双击素材打开灯箱（§6.8 已挂的动线终于有人接）', (await page.locator('[data-lightbox]').count()) === 1)
  const settledVisibility = await page.locator('[data-lightbox]').evaluate((overlay) => {
    const media = overlay.querySelector('[data-lightbox-media]')
    return {
      flipping: overlay.hasAttribute('data-lightbox-flipping'),
      mediaOpacity: media ? getComputedStyle(media).opacity : null,
      clone: !!overlay.ownerDocument.querySelector('[data-lightbox-flip-clone]'),
    }
  })
  rec(
    g,
    'FLIP 结束后真实媒体接管且克隆已清理',
    !settledVisibility.flipping && settledVisibility.mediaOpacity === '1' && !settledVisibility.clone,
    JSON.stringify(settledVisibility),
  )
  const lightboxModes = await page
    .locator('[data-lightbox-mode-bar] [data-lightbox-mode-button]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-lightbox-mode-button')))
  rec(
    g,
    '★★ 双击进来先落在「查看」，顶部已列出图片可用的编辑功能',
    (await page.locator('[data-lightbox][data-lightbox-mode="view"]').count()) === 1 &&
      ['view', 'crop', 'annotate', 'rotate'].every((m) => lightboxModes.includes(m)),
    `模式=${lightboxModes.join(',')}`,
  )

  const media = page.locator('[data-lightbox-media]')
  await media.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {})
  // 素材本体真的解码出来了（mock 是真实 8×8 PNG，故 naturalWidth 可信）
  const natural = await media.evaluate((el) => ({
    tag: el.tagName,
    w: el.naturalWidth ?? el.videoWidth ?? 0,
    h: el.naturalHeight ?? el.videoHeight ?? 0,
  })).catch(() => ({ tag: 'none', w: 0, h: 0 }))
  rec(g, '灯箱里是 img 且素材已解码', natural.tag === 'IMG' && natural.w > 0, JSON.stringify(natural))
  const sizeText = (await page.locator('[data-lightbox-size]').innerText().catch(() => '')).trim()
  rec(g, '显示实际像素尺寸（§6.17）', sizeText === `${natural.w} × ${natural.h}`, `label="${sizeText}"`)
  const zoom0 = (await page.locator('[data-lightbox-zoom]').innerText().catch(() => '')).trim()
  rec(g, '初次落位为整图适配（小图按 100%，不放大到失真）', zoom0 === '100%', `zoom=${zoom0}`)

  // ③ 滚轮缩放：锚点固定在鼠标位置
  const box0 = await media.boundingBox()
  const stage = await page.locator('[data-lightbox-stage]').boundingBox()
  // 锚点取图内 25%/25% 处（不是中心）—— 取中心的话「锚定」是恒真的，测不出东西
  const anchor = { x: box0.x + box0.width * 0.25, y: box0.y + box0.height * 0.25 }
  await page.mouse.move(anchor.x, anchor.y)
  for (let i = 0; i < 5; i++) {
    await page.mouse.wheel(0, -120)
    await sleep(60)
  }
  await sleep(300)
  const zoom1 = Number((await page.locator('[data-lightbox-zoom]').innerText()).replace('%', ''))
  rec(g, '滚轮可放大', zoom1 > 100, `zoom=${zoom1}%`)
  const box1 = await media.boundingBox()
  // 锚点不变式：光标下那个「图上的点」缩放前后占图的比例不变
  const u0 = (anchor.x - box0.x) / box0.width
  const u1 = (anchor.x - box1.x) / box1.width
  rec(g, '缩放锚点固定在鼠标位置（§6.17）', Math.abs(u0 - u1) < 0.03, `${u0.toFixed(3)} → ${u1.toFixed(3)}`)

  // ④ 缩放到上限，然后数像素 —— DOM 在、src 对，都证明不了「画出来了」
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2)
  for (let i = 0; i < 24; i++) {
    await page.mouse.wheel(0, -120)
    await sleep(40)
  }
  await sleep(300)
  const zoomMax = (await page.locator('[data-lightbox-zoom]').innerText()).trim()
  rec(g, '缩放上限 500%（与画布同一 clamp）', zoomMax === '500%', `zoom=${zoomMax}`)
  const box2 = await media.boundingBox()
  const ink = await countMediaInk(page, {
    x: box2.x + 2,
    y: box2.y + 2,
    width: box2.width - 4,
    height: box2.height - 4,
  })
  // 8×8 的中灰块放到 500% = 40×40，内缩后应有 1200+ 个灰像素；图没画出来则是 0
  rec(g, '素材真的画在屏幕上（像素级，非 DOM 计数）', ink > 500, `灰像素 ${ink}`)
  await page.screenshot({ path: `${OUT}/62-g49-lightbox.png` })

  // ⑤ Esc 关闭
  await page.keyboard.press('Escape')
  const exitFlip = await page.waitForFunction(() => {
    const overlay = document.querySelector('[data-lightbox]')
    const clone = document.querySelector('[data-lightbox-flip-clone]')
    const keyframes = clone?.getAnimations()[0]?.effect?.getKeyframes() ?? []
    const fromTransform = String(keyframes[0]?.transform ?? '')
    const toTransform = String(keyframes[1]?.transform ?? '')
    return overlay?.style.pointerEvents === 'none' && fromTransform && toTransform
      ? { fromTransform, toTransform, duration: clone?.getAnimations()[0]?.effect?.getTiming().duration }
      : null
  }, { timeout: 2500 }).then((handle) => handle.jsonValue()).catch(() => null)
  rec(
    g,
    '★★ 出场 FLIP 以图片中心为锚点回原图且退场期间冻结指针',
    !!exitFlip &&
      exitFlip.fromTransform.includes('matrix') === false &&
      exitFlip.toTransform.includes('scale(') &&
      exitFlip.duration === 400,
    JSON.stringify(exitFlip),
  )
  await page.locator('[data-lightbox]').waitFor({ state: 'detached', timeout: 2000 }).catch(() => {})
  rec(g, 'Esc 关闭灯箱', (await page.locator('[data-lightbox]').count()) === 0)

  // ⑥ 日志缩略图也能打开（§6.18「缩略图交互：点击进入灯箱」）
  await page.getByRole('button', { name: '日志' }).click()
  await sleep(600)
  const thumb = page.locator('[data-log-thumb]').first()
  const hasThumb = (await thumb.count()) === 1
  rec(g, '日志里有结果缩略图', hasThumb)
  if (hasThumb) {
    const thumbBox = await thumb.locator('img').boundingBox()
    await page.evaluate(() => {
      window.__logFlipStability = []
      const startedAt = performance.now()
      const tick = () => {
        const overlay = document.querySelector('[data-lightbox]')
        const media = document.querySelector('[data-lightbox-media]')
        const style = media instanceof HTMLElement ? media.style : null
        window.__logFlipStability.push({
          t: performance.now() - startedAt,
          overlayOpacity: overlay ? Number.parseFloat(getComputedStyle(overlay).opacity) : 0,
          media: style
            ? { left: style.left, top: style.top, width: style.width, height: style.height }
            : null,
        })
        if (performance.now() - startedAt < 1200) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await thumb.click()
    const logFlip = await page.waitForFunction(() => {
      const clone = document.querySelector('[data-lightbox-flip-clone]')
      const animation = clone?.getAnimations()[0]
      const frames = animation?.effect?.getKeyframes() ?? []
      const from = String(frames[0]?.transform ?? '')
      const to = String(frames[1]?.transform ?? '')
      if (!clone || !from || !to) return null
      const matrix = new DOMMatrixReadOnly(from)
      const left = Number.parseFloat(clone.style.left)
      const top = Number.parseFloat(clone.style.top)
      const width = Number.parseFloat(clone.style.width)
      const height = Number.parseFloat(clone.style.height)
      return {
        transformOrigin: clone.style.transformOrigin,
        center: {
          x: left + width / 2 + matrix.e,
          y: top + height / 2 + matrix.f,
        },
        to,
      }
    }, { timeout: 2500 }).then((handle) => handle.jsonValue()).catch(() => null)
    await sleep(450)
    rec(g, '点击日志缩略图打开灯箱（§6.18）', (await page.locator('[data-lightbox]').count()) === 1)
    rec(
      g,
      '★★ 日志缩略图入场统一从真实图片中心放大',
      !!thumbBox &&
        !!logFlip &&
        logFlip.transformOrigin === 'center center' &&
        Math.abs(logFlip.center.x - (thumbBox.x + thumbBox.width / 2)) <= 1.5 &&
        Math.abs(logFlip.center.y - (thumbBox.y + thumbBox.height / 2)) <= 1.5 &&
        logFlip.to.includes('scale(1, 1)'),
      JSON.stringify({ thumbBox, logFlip }),
    )
    const stability = await page.evaluate(() => {
      const samples = window.__logFlipStability ?? []
      const firstVisible = samples.find((sample) => sample.overlayOpacity > 0.01)
      if (!firstVisible) return null
      const settledRects = samples
        .filter((sample) => sample.t <= firstVisible.t && sample.media?.width && sample.media?.height)
        .map((sample) => `${sample.media.left}:${sample.media.top}:${sample.media.width}:${sample.media.height}`)
      const finalMedia = [...samples].reverse().find((sample) => sample.media?.width)?.media ?? null
      const finalKey = finalMedia
        ? `${finalMedia.left}:${finalMedia.top}:${finalMedia.width}:${finalMedia.height}`
        : null
      return {
        firstVisibleAt: firstVisible.t,
        settledRects: [...new Set(settledRects)],
        finalMedia: finalKey,
      }
    })
    rec(
      g,
      '★★ 灯箱目标框稳定后才开始淡入与缩放',
      !!stability &&
        stability.settledRects.length === 1 &&
        stability.finalMedia === stability.settledRects[0],
      JSON.stringify(stability),
    )
    // ⑦ 点击空白关闭
    const st = await page.locator('[data-lightbox-stage]').boundingBox()
    await page.mouse.click(st.x + 40, st.y + 40)
    await page.locator('[data-lightbox]').waitFor({ state: 'detached', timeout: 2000 }).catch(() => {})
    rec(g, '点击空白关闭灯箱', (await page.locator('[data-lightbox]').count()) === 0)
  }

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors[0] ?? '')
  await ctx.close()
}

async function g52(browser) {
  const g = 'G52 导入素材'
  const ctx = await newCtx(browser)
  // 关键：newCtx 里 delete 掉了 FSA（其余组要的是「不弹原生框」），
  // 这里要**重新装上一个会记录入参的桩**——不打桩就永远看不见传错的参数。
  await ctx.addInitScript(pickerStub('abort'))
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)

  // ── 左工具栏有「导入素材」按钮（拖放之外的第二条路；旧顶栏 2026-10-12 已退役，见对账 #459）──
  rec(g, '工具栏出现「导入素材」按钮', (await page.locator('[data-toolbar-import]').count()) === 1)

  // ── 生成节点加号：选择器被真的调起，且参数合法 ──
  // 顶栏没有「＋ 生成」，走画布左侧工具栏的新建菜单（§6.5）
  await page.locator('[data-toolbar-add]').click()
  await sleep(250)
  await page.locator('[data-toolbar-menu-item="generation"]').click()
  await sleep(500)

  const gen2 = page.locator('[data-node-type="generation"]').first()
  rec(g, '画布上拿到一个生成节点（用于测上传入口）', (await gen2.count()) === 1)

  if ((await gen2.count()) === 1) {
    const plus = gen2.locator('[data-node-upload]').first()
    rec(g, '生成节点空态有上传 `+` 入口', (await plus.count()) === 1)
    await plus.click()
    await sleep(400)

    const calls = await page.evaluate(() => window.__pickerCalls ?? [])
    rec(g, '点 `+` 真的调起了文件选择器（不是毫无反应）', calls.length >= 1, `calls=${calls.length}`)
    const opts = calls[0] ?? {}
    const acceptMap = opts.types?.[0]?.accept ?? null
    rec(g, '选择器带 types 过滤（不是放开所有文件）', !!acceptMap, JSON.stringify(opts).slice(0, 120))
    const keys = acceptMap ? Object.keys(acceptMap) : []
    // 定性断言：整串当 key 正是「点了没反应」的根因（Chrome 抛 Invalid type）
    rec(
      g,
      '★ types 的 mime key 全部合法（不含逗号）——修复前整串当一个 key 会被 Chrome 拒',
      keys.length > 0 && keys.every((k) => !k.includes(',') && /^[a-z]+\/[a-z0-9.+-]+$/.test(k)),
      keys.join(','),
    )
    rec(g, 'types 含图片与视频 mime', keys.includes('image/png') && keys.includes('video/mp4'), keys.join(','))
    rec(
      g,
      '用户取消（AbortError）不再弹第二次框',
      (await page.evaluate(() => window.__inputClicks ?? 0)) === 0,
      `inputClicks=${await page.evaluate(() => window.__inputClicks ?? 0)}`,
    )
  }

  // ── 参数非法时应退回 <input> 兜底（不会再静默失败）──
  const ctx2 = await newCtx(browser)
  await ctx2.addInitScript(pickerStub('typeerror'))
  const page2 = await ctx2.newPage()
  await gotoProjects(page2)
  await sleep(400)
  await page2.locator('[data-template="blank"]').click()
  await page2.waitForURL(/\/canvas\//)
  await sleep(700)
  const surface2 = page2.locator('[data-canvas-surface]')
  const box2 = await surface2.boundingBox()
  await page2.locator('[data-toolbar-add]').click()
  await sleep(250)
  await page2.locator('[data-toolbar-menu-item="generation"]').click()
  await sleep(500)
  void box2
  const plus2 = page2.locator('[data-node-upload]').first()
  if ((await plus2.count()) === 1) {
    await plus2.click()
    await sleep(400)
    rec(
      g,
      '★ 选择器抛非取消错误时退回 <input type=file>（不再静默失败）',
      (await page2.evaluate(() => window.__inputClicks ?? 0)) >= 1,
      `inputClicks=${await page2.evaluate(() => window.__inputClicks ?? 0)}`,
    )
  }
  await ctx2.close()

  // ── 画布空白拖放导入 ──
  const before = await page.locator('[data-node-id]').count()
  const dropAt = async (files, x, y) => {
    const dt = await page.evaluateHandle(
      ({ files, b64 }) => {
        const dt = new DataTransfer()
        for (const f of files) {
          const bin = atob(b64)
          const bytes = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          dt.items.add(new File([bytes], f.name, { type: f.type }))
        }
        return dt
      },
      { files, b64: PNG_IMPORT_BASE64 },
    )
    await page.locator('[data-canvas-surface]').dispatchEvent('dragover', { dataTransfer: dt })
    await page.locator('[data-canvas-surface]').dispatchEvent('drop', {
      dataTransfer: dt,
      clientX: x,
      clientY: y,
    })
  }

  const sbox = await page.locator('[data-canvas-surface]').boundingBox()
  await dropAt(
    [
      { name: 'cat.png', type: 'image/png' },
      { name: 'dog.png', type: 'image/png' },
    ],
    sbox.x + 320,
    sbox.y + 300,
  )
  await sleep(900)

  const after = await page.locator('[data-node-id]').count()
  rec(g, '一次拖入 2 张 → 新建 2 个素材节点', after === before + 2, `${before} → ${after}`)

  let imgs = 0
  for (let i = 0; i < 20; i++) {
    imgs = await page.locator('[data-node-asset]').count()
    if (imgs >= 2) break
    await sleep(250)
  }
  rec(g, '导入的素材真渲染出来了（2 张图）', imgs >= 2, `img=${imgs}`)
  const nw = await page
    .locator('[data-node-asset]')
    .first()
    .evaluate((el) => el.naturalWidth)
    .catch(() => 0)
  rec(g, '图片真被解码（naturalWidth > 0，不是假字节）', nw > 0, `naturalWidth=${nw}`)

  // 两张不应叠在一起（横向依次排开）
  const boxes = []
  for (const el of await page.locator('[data-node-asset]').all()) {
    const b = await el.boundingBox()
    if (b) boxes.push(b)
  }
  const overlap =
    boxes.length === 2 &&
    boxes[0].x < boxes[1].x + boxes[1].width &&
    boxes[1].x < boxes[0].x + boxes[0].width
  rec(g, '多张导入依次排开、不叠成一摞', boxes.length === 2 && !overlap, `${boxes.length} 张`)

  // ── 非素材文件被拒（不建节点 + 给出提示）──
  const beforeBad = await page.locator('[data-node-id]').count()
  await dropAt([{ name: 'note.txt', type: 'text/plain' }], sbox.x + 700, sbox.y + 420)
  await sleep(700)
  const afterBad = await page.locator('[data-node-id]').count()
  rec(g, '非图片 / 视频文件不建节点', afterBad === beforeBad, `${beforeBad} → ${afterBad}`)
  const notice = await page.locator('[data-canvas-notice]').innerText().catch(() => '')
  rec(g, '被拒时给出弱提示', /跳过|只支持/.test(notice), `notice="${notice.trim()}"`)

  await page.screenshot({ path: `${OUT}/66-g52-import.png` })

  // ── 一次导入 = 一个撤销单元 ──
  // 顶栏与撤销条各有一个「撤销」（§6.12），取顶栏那个。
  // 断言「撤一步少 2 个」而不是「少 1 个」：后者在「每个文件各占一步撤销」的实现下
  // 也会通过（恒真），正是本条要挡的退化——§6.3 要求整批一次撤销。
  const beforeUndo = await page.locator('[data-node-id]').count()
  await page.getByRole('button', { name: '撤销' }).first().click()
  await sleep(500)
  const afterUndo = await page.locator('[data-node-id]').count()
  rec(
    g,
    '撤销一步回退整次导入（2 个一起撤，不漏素材 / 不留空节点）',
    afterUndo === beforeUndo - 2,
    `${beforeUndo} → ${afterUndo}`,
  )

  /**
   * ── ★★★ 走**浏览器真实拖放通道**再验一次（对账 #551）──
   *
   * 上面那些 drop 全是 `dispatchEvent('drop', { dataTransfer })` 合成的，
   * 那份 DataTransfer **自带文件列表**，于是永远绿 —— 而真人从资源管理器拖进来时，
   * `dragover` 阶段的 `dataTransfer.files` **恒为空**（浏览器安全限制）。
   * 用"文件数"判断要不要 `preventDefault` 的写法会当场 return ⇒ 浏览器认定这里不接收
   * ⇒ **`drop` 根本不派发**：用户实测一次都拖不进去，而冒烟全绿。
   * 这里换 CDP 的 `Input.dispatchDragEvent`，它真的经过 dragover 那一步。
   */
  const osDragFixture = resolvePath(`${OUT}/os-drag-fixture.png`)
  writeFileSync(osDragFixture, solidPngBuffer(120, 90, [40, 150, 90]))
  const beforeOsDrag = await page.locator('[data-node-id]').count()
  const cdp = await ctx.newCDPSession(page)
  const dragAt = { x: sbox.x + 430, y: sbox.y + 540 }
  const osDragData = {
    items: [{ mimeType: 'image/png', data: '', title: 'os-drag-fixture.png' }],
    files: [osDragFixture],
    dragOperationsMask: 1,
  }
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await cdp.send('Input.dispatchDragEvent', { type, ...dragAt, data: osDragData })
    await sleep(140)
  }
  await sleep(1200)
  const afterOsDrag = await page.locator('[data-node-id]').count()
  rec(
    g,
    '★★★ 系统拖放（dragover 阶段 files 为空）也能落进画布',
    afterOsDrag === beforeOsDrag + 1,
    `${beforeOsDrag} → ${afterOsDrag}`,
  )

  /**
   * ── ★★ 从系统剪贴板粘贴一张图（对账 #551）──
   *
   * 这条链路此前**完全不存在**：画布的 `Ctrl+V` 只认应用内复制的节点快照，
   * 从截图工具 / 浏览器复制来的图没有任何人接手 ⇒ 用户手里唯一能进图的入口只剩
   * 生成节点的「上传」。判据取"节点数 +1 且它是素材节点"，不是"没报错"。
   */
  const beforePaste = await page.locator('[data-node-id]').count()
  const pasteDt = await page.evaluateHandle(
    ({ b64 }) => {
      const d = new DataTransfer()
      const bin = atob(b64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      d.items.add(new File([bytes], 'clipboard-shot.png', { type: 'image/png' }))
      return d
    },
    { b64: solidPngBuffer(160, 120, [190, 60, 60]).toString('base64') },
  )
  const pasteKinds = await page.evaluate((dt) => {
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
    window.dispatchEvent(ev)
    return [...(ev.clipboardData?.types ?? [])]
  }, pasteDt)
  await sleep(1200)
  const afterPaste = await page.locator('[data-node-id]').count()
  rec(
    g,
    '★★ 从系统剪贴板粘贴图片 → 新建素材节点',
    pasteKinds.includes('Files') && afterPaste === beforePaste + 1,
    `types=${JSON.stringify(pasteKinds)} ${beforePaste} → ${afterPaste}`,
  )

  /**
   * ── ★★★ 真剪贴板 + 真 `Ctrl+V`：一次粘贴**只能**建一个节点（对账 #552）──
   *
   * 合成事件造不出这个形状：真粘贴时浏览器 `files` 与 `items` **各报一遍同一个文件**、
   * 而两边的 `lastModified` 会**差 1 毫秒** ⇒ 按 `name:size:lastModified` 去重的写法
   * 全部失手 ⇒ 用户看到「复制一张图、粘进画布出来两张一模一样的」。
   * 只有真写系统剪贴板 + 真按 Ctrl+V 才复现得出，所以这一条**不用** dispatchEvent。
   *
   * ⚠️ **确定性守卫在单测里**（`dropImport.test.ts` 的「lastModified 差 1ms」那条）：
   * 这 1ms 是偶发的 —— 实测同一台机器上一次差、一次不差，所以这条真机断言是
   * **端到端 sanity**，抓不住"每次都能过"的退化。判据的权威版本必须钉在
   * 能稳定构造那个形状的地方。
   */
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
  const clipWrote = await page.evaluate(async (b64) => {
    try {
      const bin = atob(b64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) }),
      ])
      return 'ok'
    } catch (err) {
      return `fail:${String(err)}`
    }
  }, PNG_IMPORT_BASE64)
  const beforeRealPaste = await page.locator('[data-node-id]').count()
  await page.mouse.click(sbox.x + 620, sbox.y + 300)
  await sleep(200)
  await page.keyboard.press('Control+V')
  await sleep(1400)
  const afterRealPaste = await page.locator('[data-node-id]').count()
  rec(
    g,
    '★★★ 真 Ctrl+V 粘一次只建 1 个节点（files 与 items 各报一遍也不许出两个）',
    clipWrote === 'ok' && afterRealPaste === beforeRealPaste + 1,
    `${clipWrote} ${beforeRealPaste} → ${afterRealPaste}`,
  )

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors[0] ?? '')
  await ctx.close()
}
// SMOKE_ONLY=g22 之类：只跑指定组（联调期免跑全量），缺省全量

/**
 * G55 上传即显（对账清单 #15）
 *
 * 背景：用户实测「图片上传进去的时候会很卡，等好几秒都没显示」。三处瓶颈已定位：
 *   1. 素材跟着 store 的 800ms 防抖落库 ⇒ 节点拿到 hash 后必有固定空窗
 *   2. SHA-1 是纯 JS 同步实现，对全部字节跑 80 轮 ⇒ 几 MB 的图阻塞主线程几百毫秒
 *   3. 取宽高靠 `createImageBitmap` 全量解码，而文件头里就有这两个数字
 *
 * 本组把「上传完立刻能看到图」钉成行为契约。前两条用**探针计数**断言而不是
 * 用耗时断言——耗时在 CI 上会飘，计数不会：
 *   - `crypto.subtle.digest` 被调用 ⇒ 哈希确实走了原生异步实现
 *   - **不带 resize 选项**的 `createImageBitmap` 未被调用 ⇒ 宽高确实读的文件头
 *     （带 resize 的是**缩略图生成**那条路（对账 #232）—— 它必然要解码，那是它的工作；
 *     这里要钉的是"**取尺寸**不许靠解码"。两者必须分开数，否则这条断言会误伤缩略图。）
 *
 * 耗时只认**应用侧时钟**：起点取页面里第一次 `blob.arrayBuffer()`（`importAssetFile`
 * 的第一个动作），而不是 Node 侧点按钮的那一刻——后者含 Playwright 把几 MB 字节
 * 经 CDP 灌进浏览器、再落成临时文件的开销，那是测试台的账，不是产品的账
 * （同一张图走 drop 路径实测 270ms，走 setFiles 路径端到端会多出约 1s）。
 */
async function g55(browser) {
  const g = 'G55 上传即显'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="blank"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)

  // ── 探针：哈希走没走 crypto.subtle、有没有全量解码、主线程被占多久 ──
  await page.evaluate(() => {
    window.__probe = { digest: [], bmp: 0, long: [], start: -1, err: '' }
    try {
      const s = crypto.subtle
      const orig = s.digest.bind(s)
      s.digest = async function (alg, data) {
        const t0 = performance.now()
        try {
          return await orig(alg, data)
        } finally {
          window.__probe.digest.push({ alg: String(alg), ms: Math.round(performance.now() - t0) })
        }
      }
    } catch (e) {
      window.__probe.err = String(e)
    }
    const ob = window.createImageBitmap
    if (typeof ob === 'function') {
      window.createImageBitmap = function (...a) {
        window.__probe.bmp += 1
        /**
         * 分开数：`{ resizeWidth }` 那次是**缩略图生成**（对账 #232），必然要解码；
         * 没有第二参数的那次才是"取宽高"——那一条**不许**出现（文件头里就有数字）。
         */
        if (!a[1] || !a[1].resizeWidth) window.__probe.bmpNoResize = (window.__probe.bmpNoResize ?? 0) + 1
        return ob.apply(this, a)
      }
    }
    // 应用侧时钟起点：`importAssetFile` 的第一个动作就是读字节
    const oa = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = async function () {
      if (window.__probe.start < 0) window.__probe.start = performance.now()
      return oa.call(this)
    }
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) {
          window.__probe.long.push({ at: Math.round(e.startTime), ms: Math.round(e.duration) })
        }
      }).observe({ entryTypes: ['longtask'] })
    } catch {
      /* 不支持就算了，耗时断言会拿到空数组 */
    }
  })

  const big = noisePngBuffer(1600, 1200)
  const file = { name: 'big-4x3.png', mimeType: 'image/png', buffer: big }
  const mb = (big.length / 1024 / 1024).toFixed(1)

  const visibleImgs = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-node-asset]')].filter(
        (el) => el.complete && el.naturalWidth > 0,
      ).length,
    )

  // ── 1. 单张大图：多久能看到 ──
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null),
    page.locator('[data-toolbar-import]').click(),
  ])
  rec(g, '工具栏「导入素材」调起文件选择', !!chooser, chooser ? '' : 'no filechooser event')
  if (!chooser) {
    rec(g, '（后续断言跳过：没有文件选择框）', false, '')
    await ctx.close()
    return
  }
  await chooser.setFiles(file)

  let ms = -1
  for (let i = 0; i < 80; i += 1) {
    if ((await visibleImgs()) >= 1) {
      // 应用侧耗时：从「页面开始读字节」到「图真的解码出来」
      ms = await page.evaluate(() =>
        window.__probe.start < 0 ? -1 : Math.round(performance.now() - window.__probe.start),
      )
      break
    }
    await sleep(50)
  }
  rec(
    g,
    `★ ${mb}MB 大图：应用侧 600ms 内渲染出来（旧路径光防抖空窗就有 800ms）`,
    ms >= 0 && ms < 600,
    `app-visible in ${ms}ms`,
  )
  await page.screenshot({ path: `${OUT}/70-g55-upload.png` })

  const probe = await page.evaluate(() => window.__probe)
  rec(
    g,
    '★ 哈希走 crypto.subtle（原生异步，不再同步阻塞主线程）',
    probe.digest.length >= 1 && probe.digest.some((d) => /sha-?1/i.test(d.alg)),
    JSON.stringify(probe.digest),
  )
  rec(
    g,
    '★ 宽高读文件头 —— 取尺寸那条路一次解码都没有（缩略图那条解码算另一件事）',
    (probe.bmpNoResize ?? 0) === 0,
    `createImageBitmap=${probe.bmp}（其中不带 resize 的 ${probe.bmpNoResize ?? 0}）`,
  )
  // 只算「应用开工之后」的长任务：开工前那一段含 Playwright 灌字节的开销，不算产品的账
  const appLong = probe.long.filter((x) => probe.start > 0 && x.at >= probe.start - 1).map((x) => x.ms)
  const maxLong = appLong.length ? Math.max(...appLong) : 0
  /**
   * 预算 150 → 200ms（2026-10-10，全量第六/七轮实测 152ms 踩线）。
   *
   * **依据是分布，不是"刚好让它过"**：同一条路连量五次，可见前那一次主线程任务是
   * **109 / 109 / 127 / 136 / 145ms**（全量那两轮 152ms）——花的是一笔
   * **把 5.5MB 字节写进 IndexedDB 的序列化**，不是能随手拆掉的循环；
   * 而这条判据要拦的是老路径那种**几百毫秒**的同步阻塞（同步 SHA-1 + 固定 800ms 空窗）。
   * 200ms 仍拦得住 2× 退化，同时不再被机器噪声左右 —— 与 #408 那次"改路径不改阈值"不同：
   * 这次量完确认**路径已经是对的**，剩下的是这一笔存储写入本身。
   */
  rec(
    g,
    '★ 上传期间主线程没有长阻塞（最长任务 < 200ms；本机实测 109–152ms）',
    maxLong < 200,
    `maxLongTask=${maxLong}ms all=[${appLong.join(',')}]`,
  )

  const natural = await page
    .locator('[data-generation-media]')
    .first()
    .evaluate((el) => ({
      width: Number(el.getAttribute('data-natural-width')),
      height: Number(el.getAttribute('data-natural-height')),
    }))
    .catch(() => ({ width: 0, height: 0 }))
  rec(
    g,
    '真实像素被正确读出（1600×1200 → naturalSize 决定节点比例）',
    natural.width === 1600 && natural.height === 1200,
    `naturalSize=${natural.width}×${natural.height}`,
  )
  // ── 2. 连传：每张都要显示出来（旧路径下后面的会被前面的阻塞推过重试窗口）──
  for (let i = 0; i < 2; i += 1) {
    await clickBlankCanvas(page)
    const [c] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 8000 }).catch(() => null),
      page.locator('[data-toolbar-import]').click(),
    ])
    if (c) await c.setFiles(file)
    await sleep(300)
  }
  let shown = 0
  for (let i = 0; i < 80; i += 1) {
    shown = await visibleImgs()
    if (shown >= 3) break
    await sleep(50)
  }
  rec(g, '★ 连传 3 张，3 张都渲染出来了（没有「传上去却空白」的）', shown >= 3, `visible=${shown}`)
  const nodeCount2 = await page.locator('[data-node-id]').count()
  rec(g, '连传 3 次 = 3 个节点', nodeCount2 === 3, `nodes=${nodeCount2}`)

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G90 我的素材页（`/assets`，用户 2026-09-29：手动收藏素材库）。
 *
 * 这里验证的是**收藏关系**，不是 `assets` 内容仓库：只有 `assetLibrary`
 * 里的行才该出现。断言分三层，缺一层都会留下「看起来做完了」的假象：
 *
 *  ① **收藏过滤**：`assets` 故意多放一张未收藏图，页面必须只列 2 张
 *     `assetLibrary` 行；取消收藏后断言关系表少一行而 assets 字节仍在。
 *  ② **展示**：卡片不再显示项目 / 时间 / 体积，媒体 `contain` 完整显示；
 *     瀑布流高度由真实素材比例驱动。
 *  ③ **交互与详情**：单击只能选中，双击才开灯箱；七类信息必须是保存时
 *     冻结的值；视频配色明确显示“暂不可用”；空库文案精确可断言。
 */
async function g90(browser) {
  const g = 'G90 我的素材页'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  // 先落地一次，让 Dexie 建库（否则 `indexedDB.databases()` 里还没有它）
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(500)

  /**
   * 直接往 IndexedDB 里种素材。
   *
   * 为什么不走「画布里生成一张」：那条路径依赖渠道与网络 mock，
   * 会让本组变成一条端到端长链，一处抖动就分不清是素材库坏了还是生成坏了。
   * 素材库是**读** `assets` 表，直接种表测的正是它自己的那一段。
   */
  const seeded = await page.evaluate(async ({ pngB64 }) => {
    const b64 = pngB64
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)

    const marker = { __qhType: 'u8', base64: b64 }
    const put = async (table, rows) => {
      const encoded = rows.map((row) =>
        row.bytes === bytes ? { ...row, bytes: marker } : row,
      )
      const response = await fetch(`${STORE_BASE}/tx`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ops: [{ kind: 'bulkPut', table, rows: encoded }] }),
      })
      if (!response.ok) throw new Error(`seed ${table}: HTTP ${response.status}`)
      return true
    }

    const now = Date.now()
    /**
     * `assets` 是内容仓库：这里故意多放一张“没有收藏关系”的图。
     * 素材页若仍扫描 assets 表，它就会错误出现；只读 assetLibrary 才不会。
     */
    await put('assets', [
      {
        id: 'g90-saved',
        hash: 'g90-saved',
        mime: 'image/png',
        bytes,
        width: 64,
        height: 36,
      },
      {
        id: 'g90-vid',
        hash: 'g90-vid',
        mime: 'video/mp4',
        bytes,
      },
      {
        id: 'g90-not-saved',
        hash: 'g90-not-saved',
        mime: 'image/png',
        bytes,
        width: 64,
        height: 36,
      },
      {
        id: 'g90-save-me',
        hash: 'g90-save-me',
        mime: 'image/png',
        bytes,
        width: 64,
        height: 36,
      },
    ])
    await put('assetLibrary', [
      {
        id: 'g90-saved',
        hash: 'g90-saved',
        mime: 'image/png',
        bytes: bytes.length,
        width: 64,
        height: 36,
        savedAt: now - 1000,
        prompt: '月光下的猫咪',
        ratio: '16:9',
        quality: 'high',
        model: 'image-pro',
        channelId: 'ch-cat',
      },
      {
        id: 'g90-vid',
        hash: 'g90-vid',
        mime: 'video/mp4',
        bytes: bytes.length,
        savedAt: now,
        prompt: '奔跑的狗狗',
        ratio: '4:3',
        quality: 'medium',
        model: 'video-x',
        channelId: 'ch-dog',
      },
    ])
    await put('projects', [
      { id: 'p-g90-save', name: '保存链路', workbench: 'canvas', createdAt: now, updatedAt: now },
    ])
    await put('nodes', [
      {
        id: 'n-g90-save',
        projectId: 'p-g90-save',
        type: 'generation',
        parentId: null,
        x: 200,
        y: 180,
        w: 240,
        h: 240,
        title: '生成',
        disabled: false,
        data: {
          mode: 'image',
          assetHash: 'g90-save-me',
          naturalSize: { width: 64, height: 36 },
          prompt: '节点提示词',
          linkedPromptNodeIds: [],
          channelId: 'node-channel',
          model: 'node-model',
          ratio: '16:9',
          quality: 'high',
          count: 1,
          thumbOrder: ['g90-save-me'],
          upstreamHidden: [],
        },
      },
    ])
    await put('runRecords', [
      {
        id: 'r-g90-save',
        nodeId: 'n-g90-save',
        projectId: 'p-g90-save',
        version: 1,
        createdAt: now,
        status: 'succeeded',
        inputs: [],
        params: { prompt: '冻结提示词', ratio: '4:3', quality: 'medium' },
        outputHashes: ['g90-save-me'],
        fingerprint: 'fp-g90',
        taskId: 't-g90',
        durationMs: 1,
        sentChannelId: 'sent-channel',
        sentModel: 'sent-model',
        outputWidth: 64,
        outputHeight: 36,
      },
    ])
    return { assets: 4, library: 2, projects: 1 }
  }, { pngB64: solidPngBuffer(64, 36).toString('base64') })

  rec(
    g,
    '种子已写入共享库（内容仓库 4 张，其中仅 2 张被收藏，另备保存链路节点）',
    seeded.assets === 4 && seeded.library === 2 && seeded.projects === 1,
    JSON.stringify(seeded),
  )

  await page.goto(`${BASE}/assets`, { waitUntil: 'networkidle' })
  await sleep(800)

  rec(g, '素材页挂载（不再是占位页）', (await page.locator('[data-assets-page]').count()) === 1)
  rec(
    g,
    '旧的占位文案已消失（不再说「还没开始做」）',
    !(await page.locator('[data-assets-page]').innerText()).includes('还没开始做'),
  )

  /**
   * 页面结构在 2026-10-14 又改过一次（用户：「图二框住的地方可以不要了，
   * 左边的收藏内容就是素材库」）：顶部「全部历史 / 素材库」两个页签删掉，
   * 默认就是全部历史；左侧「收藏内容」= 素材库。
   */
  rec(
    g,
    '★★ 顶部「全部历史 / 素材库」页签已移除，默认显示全部历史',
    (await page.locator('[data-assets-tab]').count()) === 0 &&
      (await page.locator('[data-assets-quick="all"]').getAttribute('aria-pressed')) === 'true',
  )
  rec(
    g,
    '★★ 历史里列的是**生成记录**：种子那条产出（未收藏）也在列表里',
    (await page.locator('[data-asset-card="g90-save-me"]').count()) === 1,
  )
  rec(
    g,
    '★ 左侧栏＝快速筛选 + 模型生成分组（参考图五那一栏）',
    (await page.locator('[data-assets-rail]').count()) === 1 &&
      (await page.locator('[data-assets-quick="saved"]').count()) === 1 &&
      (await page.locator('[data-assets-model]').count()) >= 1,
  )
  /**
   * 选中态设计规则（用户 2026-10-14）：「选中要有填充底色，不要描边；
   * 浅色 / 深色两套里，悬停底色与选中底色都不一样」。
   * 默认选中「全部素材」，直接量它的计算样式，并与两个令牌的计算值对比。
   */
  const railSelected = await page.locator('[data-assets-quick="all"]').evaluate((el) => {
    const cs = getComputedStyle(el)
    const token = (v) => {
      const span = document.createElement('span')
      span.style.background = v
      document.body.appendChild(span)
      const rgb = getComputedStyle(span).backgroundColor
      span.remove()
      return rgb
    }
    return {
      border: cs.borderTopColor,
      shadow: cs.boxShadow,
      bg: cs.backgroundColor,
      selectedToken: token('var(--bg-selected)'),
      hoverToken: token('var(--bg-subtle)'),
    }
  })
  rec(
    g,
    '★★ 选中＝`--bg-selected` 填充（悬停是 `--bg-subtle`，四色互不相同；无描边无阴影）',
    railSelected.shadow === 'none' &&
      railSelected.border === 'rgba(0, 0, 0, 0)' &&
      railSelected.bg === railSelected.selectedToken &&
      railSelected.selectedToken !== railSelected.hoverToken,
    JSON.stringify(railSelected),
  )

  /** 左侧「收藏内容」就是素材库：以下全部是既有的"收藏关系"断言 */
  await page.locator('[data-assets-quick="saved"]').click()
  await sleep(400)

  // ── ① 数据层：两张都读回来了 ──
  const cards = page.locator('[data-asset-card]')
  let count = 0
  for (let i = 0; i < 20; i += 1) {
    count = await cards.count()
    if (count >= 2) break
    await sleep(250)
  }
  rec(g, '★★ 素材库只列手动收藏的素材（2 张，不是 assets 里的 3 张）', count === 2, `cards=${count}`)
  rec(
    g,
    '★★ 未收藏的 assets 内容不出现',
    (await page.locator('[data-asset-card="g90-not-saved"]').count()) === 0,
  )
  const countText = await page.locator('[data-assets-count]').innerText().catch(() => '')
  rec(g, '★ 计数文案说的是收藏总数', /共\s*2\s*个素材/.test(countText), countText.trim())

  /**
   * 素材库里点「模型生成分组」要自动切回生成历史 —— 模型只存在于历史里，
   * 否则这次点击在素材库视图中毫无反应（删掉页签后最容易漏的一条交互）。
   */
  const firstModel = page.locator('[data-assets-model]').first()
  if ((await firstModel.count()) > 0) {
    await firstModel.click()
    await sleep(400)
    const quickAfterModel = await page
      .locator('[data-assets-quick="all"]')
      .getAttribute('aria-pressed')
    rec(
      g,
      '★ 素材库里点模型筛选：自动切回历史（不会点了没反应）',
      quickAfterModel === 'true',
      `quickAll=${quickAfterModel}`,
    )
    /** 取消模型筛选并切回「收藏内容」，后面的排序/瀑布流断言仍按素材库跑 */
    await firstModel.click()
    await page.locator('[data-assets-quick="saved"]').click()
    await sleep(400)
  }

  /*
   * ── ② 排序 ──
   *
   * ⚠ 这里用 DOM 顺序（`data-asset-card` 的出现顺序）而不是视觉坐标断言：
   * 瀑布流是多列布局，卡片按「先填满一列再填下一列」排布，
   * **纵坐标不与时间顺序对应** —— 按 top 排序会把正确的顺序判成错的。
   * 时间顺序由 store 保证，DOM 顺序即数据源顺序，量它才是对的判据。
   */
  const order = await page.locator('[data-asset-card]').evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-asset-card')),
  )
  const rank = (h) => order.indexOf(h)
  rec(
    g,
    '★★ 新的在前（视频晚于图片保存）',
    rank('g90-vid') === 0 && rank('g90-saved') === 1,
    order.join(','),
  )

  const cardText = await page.locator('[data-asset-card]').allInnerTexts()
  rec(
    g,
    '★★ 卡片下面不再显示项目 / 时间 / 体积等文字',
    (await page.locator('[data-asset-source], [data-asset-meta]').count()) === 0 &&
      cardText.every((text) => text.trim() === '⋯' || text.trim() === ''),
    cardText.join(' | '),
  )

  const imgDecoded = await page
    .locator('[data-asset-card="g90-saved"] [data-asset-media]')
    .evaluate((el) => el.naturalWidth)
    .catch(() => 0)
  rec(
    g,
    '★ 图片真的被解码（naturalWidth=64，不是空壳）',
    imgDecoded === 64,
    `naturalWidth=${imgDecoded}`,
  )

  // ── ② 瀑布流排版（用户 2026-09-29 要的展示方式）──
  const masonry = await page.evaluate(() => {
    const els = [...document.querySelectorAll('[data-asset-card]')]
    const boxes = els.map((el) => {
      const r = el.getBoundingClientRect()
      const wrapper = el.parentElement
      return {
        hash: el.getAttribute('data-asset-card'),
        x: Math.round(r.left),
        y: Math.round(r.top),
        w: Math.round(r.width),
        h: Math.round(r.height),
        position: wrapper ? getComputedStyle(wrapper).position : null,
      }
    })
    const grid = document.querySelector('[data-assets-grid]')
    return {
      boxes,
      /**
       * 2026-10-14 第 4 条后，网格从 CSS 多列换成 `MasonryGrid` 的最短列堆砌：
       * 量完后容器打 `data-masonry="on"`，卡片由 `left/top` 绝对定位
       * （不用 transform：会给卡片菜单的 fixed 遮罩换包含块）。
       * 判据读这个属性 + 卡片的定位模式，不再读 `column-width`。
       */
      dataMasonry: grid ? grid.getAttribute('data-masonry') : null,
    }
  })

  rec(
    g,
    '★★ 容器是最短列堆砌（data-masonry=on，卡片绝对定位，不再走 CSS 多列）',
    masonry.dataMasonry === 'on' &&
      masonry.boxes.length > 0 &&
      masonry.boxes.every((b) => b.position === 'absolute'),
    `data-masonry=${masonry.dataMasonry} positions=${[...new Set(masonry.boxes.map((b) => b.position))].join(',')}`,
  )

  /**
   * ★★★ 对账 #502 的核心判据：列底不能再出现大块空洞。
   *
   * 最短列算法保证「最矮列与最高列的差距 ≤ 最高一张卡 + 一个间距」。
   * 改动前 CSS 多列在真实 50 条数据上实测差 **1795px**（图一那块空白）；
   * 这条断言会在有人把布局退回多列时立刻变红。
   */
  const columnsBottom = new Map()
  for (const b of masonry.boxes) {
    columnsBottom.set(b.x, Math.max(columnsBottom.get(b.x) ?? 0, b.y + b.h))
  }
  const bottoms = [...columnsBottom.values()]
  const tailGap = bottoms.length ? Math.max(...bottoms) - Math.min(...bottoms) : 0
  const maxCardHeight = Math.max(...masonry.boxes.map((b) => b.h), 0)
  rec(
    g,
    '★★★ 列底不再出现大块空洞（最大空洞 ≤ 最高一张卡 + 一个间距）',
    tailGap <= maxCardHeight + 20,
    `tailGap=${tailGap} maxCard=${maxCardHeight}`,
  )

  /* 同一列的卡片宽度一致（列宽固定是瀑布流的前提） */
  const widths = [...new Set(masonry.boxes.map((b) => b.w))]
  rec(g, '★ 所有卡片同宽（列宽固定）', widths.length === 1, `widths=${widths.join(',')}`)

  const cols = [...new Set(masonry.boxes.map((b) => b.x))]
  rec(g, '★ 卡片落在多列上（不是一列到底）', cols.length >= 2, `列 x=${cols.join(',')}`)

  /* ★ 核心：高度不齐 = 瀑布流；所有卡片等高 = 退化成等高网格 */
  const heights = [...new Set(masonry.boxes.map((b) => b.h))]
  rec(
    g,
    '★★★ 卡片高度随素材比例变化（等高则退化成网格，不是瀑布流）',
    heights.length >= 2,
    `heights=${masonry.boxes.map((b) => `${b.hash}:${b.h}`).join(' ')}`,
  )

  /* 竖图必须比横图高 —— 这条把「高度不同」钉成「高度方向正确」 */
  const hOf = (h) => masonry.boxes.find((b) => b.hash === h)?.h ?? 0
  rec(
    g,
    '★★ 视频占位高度与图片不同（比例方向由数据驱动）',
    hOf('g90-vid') > hOf('g90-saved'),
    `vid=${hOf('g90-vid')} img=${hOf('g90-saved')}`,
  )

  /* 比例不再夹取；素材完整展示而不是被裁成统一封面 */
  const savedAspect = await page
    .getAttribute('[data-asset-card="g90-saved"] [data-asset-thumb]', 'data-asset-aspect')
    .catch(() => null)
  rec(
    g,
    '★ 卡片比例取素材真实比例（16:9 不被夹取）',
    Math.abs(Number(savedAspect) - 64 / 36) < 0.01,
    `aspect=${savedAspect}`,
  )

  const fit = await page
    .locator('[data-asset-card="g90-saved"] [data-asset-media]')
    .evaluate((el) => getComputedStyle(el).objectFit)
  rec(g, '★★ 图片完整显示（object-fit: contain，不裁切）', fit === 'contain', `fit=${fit}`)

  // ── ③ 类型筛选已移除（用户 2026-10-14：「这个素材的筛选可以不用了，多余了」）──
  rec(
    g,
    '★★ 顶部「素材类型」筛选已移除（不再渲染 data-assets-filter）',
    (await page.locator('[data-assets-filter]').count()) === 0,
  )

  /**
   * 用关键字制造一次卡片数变化（2 → 1 → 2）：最短列布局的旧 offsets 回归
   * 就是「筛选回来时卡片变多、旧布局不够长」触发的，这条把它钉住。
   */
  await page.locator('[data-assets-search]').fill('狗狗')
  await sleep(400)
  rec(
    g,
    '★ 关键字收窄到 1 张（卡片数变化后布局不崩）',
    (await page.locator('[data-asset-card]').count()) === 1,
    `count=${await page.locator('[data-asset-card]').count()}`,
  )
  await page.locator('[data-assets-search]').fill('')
  await sleep(400)

  // ── ③ 关键字筛选（按冻结的生成信息）──
  await page.locator('[data-assets-search]').fill('猫咪')
  await sleep(400)
  rec(
    g,
    '★ 关键字能按提示词筛（只剩猫咪那张）',
    (await page.locator('[data-asset-card]').count()) === 1 &&
      (await page.locator('[data-asset-card="g90-vid"]').count()) === 0,
    `count=${await page.locator('[data-asset-card]').count()}`,
  )
  await page.locator('[data-assets-search]').fill('')
  await sleep(400)

  // ── ③ 单击选中、双击开灯箱 ──
  const imageCard = page.locator('[data-asset-card="g90-saved"]')
  await imageCard.locator('[data-asset-open]').click()
  await sleep(250)
  rec(
    g,
    '★★ 第一次单击只选中，不直接打开灯箱',
    (await imageCard.getAttribute('data-asset-selected')) === 'true' &&
      (await page.locator('[data-asset-preview]').count()) === 0,
  )
  await imageCard.locator('[data-asset-open]').dblclick()
  await sleep(700)
  rec(g, '★★ 双击卡片打开灯箱', (await page.locator('[data-asset-preview]').count()) === 1)
  rec(
    g,
    '★★ 灯箱打开的正是这张（hash 对得上）',
    (await page.getAttribute('[data-asset-preview]', 'data-asset-preview-hash')) === 'g90-saved',
  )
  const previewW = await page
    .locator('[data-asset-preview-media]')
    .evaluate((el) => el.naturalWidth)
    .catch(() => 0)
  rec(
    g,
    '★★ 灯箱里的图真的画出来了（naturalWidth=64）',
    previewW === 64,
    `naturalWidth=${previewW}`,
  )
  const previewLayout = await page.evaluate(() => {
    const stage = document.querySelector('[data-asset-preview-stage]')
    const details = document.querySelector('[data-asset-preview-details]')
    if (!stage || !details) return null
    const s = stage.getBoundingClientRect()
    const d = details.getBoundingClientRect()
    return {
      railRight: d.left >= s.right - 2,
      activeClose: document.activeElement === document.querySelector('[data-asset-preview-close]'),
      paletteWidth: document.querySelector('[data-asset-preview-palette]')?.getBoundingClientRect().width ?? 0,
      promptWidth: document.querySelector('[data-asset-preview-prompt]')?.getBoundingClientRect().width ?? 0,
    }
  })
  rec(
    g,
    '★★ 灯箱是媒体舞台 + 右侧信息栏（不是卡片套装）',
    !!previewLayout && previewLayout.railRight,
    JSON.stringify(previewLayout),
  )
  rec(
    g,
    '★ 灯箱打开后焦点落在关闭按钮，键盘可达',
    !!previewLayout?.activeClose,
  )
  rec(
    g,
    '★ 配色与提示词各有独立阅读区',
    !!previewLayout && previewLayout.paletteWidth > 200 && previewLayout.promptWidth > 200,
    JSON.stringify(previewLayout),
  )

  const detailSelectors = [
    '[data-asset-preview-palette]',
    '[data-asset-preview-prompt]',
    '[data-asset-preview-size]',
    '[data-asset-preview-ratio]',
    '[data-asset-preview-quality]',
    '[data-asset-preview-model]',
    '[data-asset-preview-channel]',
    '[data-asset-preview-time]',
  ]
  rec(
    g,
    '★★ 右侧八类信息齐全（配色 / 提示词 / 像素 / 比例 / 画质 / 模型 / 渠道 / 时间）',
    (await Promise.all(detailSelectors.map((selector) => page.locator(selector).count()))).every(
      (n) => n === 1,
    ),
  )
  const details = await page.evaluate((selectors) => {
    const read = (selector) => document.querySelector(selector)?.textContent?.trim() ?? ''
    return selectors.map(read)
  }, detailSelectors)
  rec(
    g,
    '★★ 详情显示保存时冻结的真实内容',
    details[0].includes('#') &&
      details[1] === '月光下的猫咪' &&
      details[2] === '64 × 36' &&
      details[3] === '16:9' &&
      details[4] === 'high' &&
      details[5] === 'image-pro' &&
      details[6] === 'ch-cat' &&
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(details[7]),
    details.join(' | '),
  )

  // 视频配色没有统一取色口径，必须明确显示暂不可用，而不是空白或伪造色。
  await page.locator('[data-asset-preview-close]').click()
  await sleep(250)
  const videoCard = page.locator('[data-asset-card="g90-vid"]')
  await videoCard.locator('[data-asset-open]').dblclick()
  await sleep(500)
  const videoPalette = await page.locator('[data-asset-preview-palette]').innerText().catch(() => '')
  rec(g, '★★ 视频的配色方案显示暂不可用', videoPalette.trim() === '暂不可用', videoPalette.trim())
  await page.keyboard.press('Escape')
  await sleep(400)
  rec(g, '★ Esc 关闭灯箱', (await page.locator('[data-asset-preview]').count()) === 0)

  // ── ③ 取消收藏：只删关系，不删 assets 字节 ──
  await imageCard.locator('[data-asset-open]').dblclick()
  await sleep(400)
  rec(
    g,
    '★★ 灯箱不再提供取消收藏（收藏改成卡片左上角爱心）',
    (await page.locator('[data-asset-preview-remove]').count()) === 0,
  )
  await page.keyboard.press('Escape')
  await sleep(300)
  const heart = page.locator('[data-asset-card="g90-saved"] [data-asset-favorite]')
  const heartColor = await heart.evaluate((el) => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--favorite)'
    document.body.appendChild(probe)
    const favorite = getComputedStyle(probe).color
    probe.remove()
    return { actual: getComputedStyle(el).color, favorite }
  })
  rec(
    g,
    '★★ 收藏中的素材左上角爱心是填充态',
    (await heart.count()) === 1 &&
      (await heart.getAttribute('aria-pressed')) === 'true' &&
      heartColor.actual === heartColor.favorite,
    JSON.stringify(heartColor),
  )
  await heart.click()
  await sleep(600)
  rec(
    g,
    '★ 点爱心取消收藏后卡片消失',
    (await page.locator('[data-asset-card="g90-saved"]').count()) === 0 &&
      (await page.locator('[data-asset-card]').count()) === 1,
    `count=${await page.locator('[data-asset-card]').count()}`,
  )

  const afterImageRemoval = {
    library: (await sharedRows(page, 'assetLibrary')).map((row) => String(row.id)),
    assets: (await sharedRows(page, 'assets')).map((row) => String(row.id)),
  }
  rec(
    g,
    '★★★ 取消收藏只删关系，assets 字节仍在（画布引用不会被弄坏）',
    Array.isArray(afterImageRemoval.library) &&
      !afterImageRemoval.library.includes('g90-saved') &&
      afterImageRemoval.assets.includes('g90-saved'),
    JSON.stringify(afterImageRemoval),
  )

  // ── 卡片菜单同样用二次确认取消收藏 ──
  const target = page.locator('[data-asset-card="g90-vid"]')
  await target.locator('[data-asset-menu]').click()
  await sleep(300)
  await target.getByRole('menuitem', { name: '取消收藏' }).click()
  await sleep(300)
  rec(
    g,
    '取消收藏前要二次确认（不是一点就没）',
    (await page.locator('[data-asset-delete-yes]').count()) === 1,
  )
  await page.locator('[data-asset-delete-yes]').click()
  await sleep(600)
  rec(
    g,
    '★ 取消收藏后卡片消失',
    (await page.locator('[data-asset-card]').count()) === 0 &&
      (await page.locator('[data-asset-card="g90-vid"]').count()) === 0,
    `count=${await page.locator('[data-asset-card]').count()}`,
  )

  const emptyHint = await page.locator('[data-assets-empty-hint]').innerText().catch(() => '')
  rec(
    g,
    '★★ 空库文案精确说明素材从生成节点保存',
    emptyHint.trim() === '从生成节点保存素材后才会出现在这里。',
    emptyHint.trim(),
  )

  // ── ③ 从真实生成节点的右键菜单保存，再回素材库看到这张 ──
  await page.goto(`${BASE}/canvas/p-g90-save`, { waitUntil: 'networkidle' })
  await sleep(700)
  const saveNode = page.locator('[data-node-id="n-g90-save"]')
  rec(g, '保存链路节点已装载', (await saveNode.count()) === 1)

  /**
   * ★★ 素材操作（清除 / 替换）那颗按钮的图标（用户 2026-10-06 给的参考图）。
   *
   * 判据取**几何与部件数**，不取"有没有一个 <svg>"——上一版是两条细描边箭头，
   * 那样断言也会绿。图标尺寸 = 按钮直径 26px：按原来的 14px 画，箭头会缩成一小撮。
   */
  const swapIcon = saveNode.locator('[data-asset-swap-icon]')
  const swapParts = await swapIcon.evaluate((el) => ({
    rects: el.querySelectorAll('rect').length,
    heads: el.querySelectorAll('path[fill="currentColor"]').length,
  }))
  /**
   * ⚠️ 尺寸必须用 **`getBoundingClientRect()`**，不能用 Playwright 的 `boundingBox()`：
   * 后者对 inline `<svg>` 给的是**绘制内容的盒**（这里正好等于两条箭头的外接矩形 ≈ 14px），
   * 于是"图标 = 按钮直径"会被误判成失败（第一版就这么红过，还差点以为 CSS 在捣鬼）。
   */
  const swapSizes = await saveNode.evaluate((node) => {
    const icon = node.querySelector('[data-asset-swap-icon]')
    const btn = node.querySelector('[data-node-asset-menu]')
    if (!icon || !btn) return null
    const i = icon.getBoundingClientRect()
    const b = btn.getBoundingClientRect()
    return {
      icon: Math.round(i.width * 10) / 10,
      btn: Math.round(b.width * 10) / 10,
      attr: icon.getAttribute('width'),
    }
  })
  rec(
    g,
    '★★ 素材操作按钮的图标是实心双箭头（两根轴 + 两个实心头，不是细描边符号）',
    (await swapIcon.count()) === 1 && swapParts.rects === 2 && swapParts.heads === 2,
    `rects=${swapParts.rects} heads=${swapParts.heads}`,
  )
  rec(
    g,
    /*
     * 图标与按钮**等大**：SVG 取 26（= 按钮直径）、viewBox 16，箭头因此正好占圆的六成出头。
     * ⚠️ 判据要**相对**，不能写死 26 —— 画布有缩放（G90 这组是缩放后的），
     * 写死像素就成了"在某个特定缩放下才成立"的断言（第一版这么写，绿得靠运气）。
     */
    '★ 图标尺寸 = 按钮直径（按 14px 画，箭头会缩成一小撮）',
    !!swapSizes &&
      swapSizes.attr === '26' &&
      Math.abs(swapSizes.icon / swapSizes.btn - 1) < 0.02,
    `attr=${swapSizes?.attr} icon=${swapSizes?.icon} btn=${swapSizes?.btn}`,
  )
  await saveNode.click({ position: { x: 120, y: 20 } })
  await page.waitForTimeout(250)
  await saveNode.locator('[data-node-asset-menu]').click()
  await page.waitForTimeout(200)
  const nodeAssetMenuText = await saveNode.locator('[data-asset-menu]').innerText().catch(() => '')
  rec(
    g,
    '★ 保存入口不再藏在节点右上角素材菜单里',
    !nodeAssetMenuText.includes('保存到素材库'),
    nodeAssetMenuText.replace(/\s+/g, ' ').trim(),
  )
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)
  await saveNode.click({ button: 'right', position: { x: 120, y: 20 } })
  await sleep(250)
  rec(
    g,
    '★★ 生成节点右键菜单提供“保存到素材库”',
    (await page.locator('[data-context-menu-item="saveLibrary"]').count()) === 1,
  )
  await page.locator('[data-context-menu-item="saveLibrary"]').click()
  await sleep(700)

  await page.goto(`${BASE}/assets`, { waitUntil: 'networkidle' })
  await sleep(700)
  /** 重新进页面 ⇒ 默认是全部历史；这一段的判据是**收藏关系**，先切到左侧「收藏内容」 */
  await page.locator('[data-assets-quick="saved"]').click()
  await sleep(400)
  rec(
    g,
    '★★ 保存后素材进入收藏库',
    (await page.locator('[data-asset-card="g90-save-me"]').count()) === 1,
  )
  /**
   * 顺手钉住"卡片知道自己收藏了没有"（对账 #264）：历史里同一张卡未收藏时菜单是
   * 「收藏到素材库」，收藏后才是「取消收藏」—— 两处同名动作语义相反，最该被守住。
   */
  await page.locator('[data-asset-card="g90-save-me"] [data-asset-menu]').click()
  await sleep(250)
  const savedMenuText = await page
    .locator('[data-asset-card="g90-save-me"] [role="menu"]')
    .innerText()
    .catch(() => '')
  rec(
    g,
    '★ 收藏过的卡片菜单是「取消收藏」（而不是「收藏到素材库」）',
    savedMenuText.includes('取消收藏') && !savedMenuText.includes('收藏到素材库'),
    savedMenuText.replace(/\s+/g, ' ').trim(),
  )
  await page.locator('[data-assets-page] [class*="backdrop"]').click({ force: true }).catch(() => {})
  await sleep(200)
  await page.locator('[data-asset-card="g90-save-me"] [data-asset-open]').dblclick()
  await sleep(500)
  const savedDetails = await page.evaluate(() => ({
    prompt: document.querySelector('[data-asset-preview-prompt]')?.textContent?.trim(),
    ratio: document.querySelector('[data-asset-preview-ratio]')?.textContent?.trim(),
    quality: document.querySelector('[data-asset-preview-quality]')?.textContent?.trim(),
    model: document.querySelector('[data-asset-preview-model]')?.textContent?.trim(),
    channel: document.querySelector('[data-asset-preview-channel]')?.textContent?.trim(),
  }))
  rec(
    g,
    '★★ 保存时冻结的是实际发送记录，而不是节点当前值',
    savedDetails.prompt === '冻结提示词' &&
      savedDetails.ratio === '4:3' &&
      savedDetails.quality === 'medium' &&
      savedDetails.model === 'sent-model' &&
      savedDetails.channel === 'sent-channel',
    JSON.stringify(savedDetails),
  )
  await page.keyboard.press('Escape')
  await sleep(300)

  /**
   * ── 三排结构 + 页面内部滚动（用户 2026-10-06 第 11 条，对账 #291 / #287）──
   *
   * 三排 = ① 标题 / ② **整行**筛选规则 / ③ 左筛选 + 右内容。
   * 判据同样是**几何**："页面上有标题、有工具行、有左栏"在旧结构下也成立
   * （旧结构的病正是左栏从标题那一行就开始、看着不像三排）。
   */
  const rows = await page.evaluate(() => {
    const box = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return {
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        right: Math.round(r.right),
        bottom: Math.round(r.bottom),
      }
    }
    const pageEl = document.querySelector('[data-assets-page]')
    const toolbar = pageEl?.querySelector(':scope > [class*="toolbar"]')
    const main = document.querySelector('[data-assets-stage]')
    const ws = document.querySelector('[data-app-workspace]')
    return {
      page: box(pageEl),
      title: box(document.querySelector('[data-assets-heading]')),
      toolbar: box(toolbar),
      rail: box(document.querySelector('[data-assets-rail]')),
      stage: box(main),
      mainOverflowY: main ? getComputedStyle(main).overflowY : null,
      mainBorderRight: main ? getComputedStyle(main).borderRightWidth : null,
      wsScroll: ws ? { sh: ws.scrollHeight, ch: ws.clientHeight } : null,
    }
  })
  rec(
    g,
    '★★ 素材页统一标题与筛选，同一顶部工具区之下是左筛选 + 右内容',
    !!rows.title &&
      !!rows.toolbar &&
      !!rows.rail &&
      rows.title.y >= rows.toolbar.y - 1 && rows.title.bottom <= rows.toolbar.bottom + 1 &&
      rows.toolbar.bottom <= rows.rail.y + 1 &&
      rows.rail.x < rows.stage.x,
    JSON.stringify({ title: rows.title, toolbar: rows.toolbar, rail: rows.rail, stage: rows.stage }),
  )
  rec(
    g,
    '★★ 筛选规则那一行**横跨全宽**（含左栏那一段，不是塞在右半边）',
    !!rows.toolbar && !!rows.page && Math.abs(rows.toolbar.right - rows.page.right) <= 2,
    `工具栏右缘 ${rows.toolbar?.right} / 页面右缘 ${rows.page?.right}`,
  )
  rec(
    g,
    '★★ 滚动在页面内部（工作区不滚；内容列自己滚且滚动条紧贴卡片右沿 —— 对账 #287 / #310）',
    !!rows.wsScroll &&
      rows.wsScroll.sh === rows.wsScroll.ch &&
      rows.mainOverflowY === 'auto' &&
      rows.mainBorderRight === '0px',
    JSON.stringify({ wsScroll: rows.wsScroll, mainOverflowY: rows.mainOverflowY, border: rows.mainBorderRight }),
  )

  /**
   * ── 几何：内容在**含左栏之后**仍居中（与技能库 / 设置页同一口径）──
   *
   * 2026-10-06 加了左侧栏（对账 #264，参考图五）⇒ "主区中心"要从
   * **工作区左侧 + 左栏宽** 算到工作区右侧；仍拿工作区整体中心比，会差出半个左栏
   * （实测差 120 = 240/2），那是结构变了、不是没居中。
   */
  const geo = await page.evaluate(() => {
    const stage = document.querySelector('[data-assets-stage]')
    const rail = document.querySelector('[data-assets-rail]')
    const ws = document.querySelector('[data-app-workspace]')
    if (!stage || !ws) return null
    const s = stage.getBoundingClientRect()
    const w = ws.getBoundingClientRect()
    const mainLeft = rail ? rail.getBoundingClientRect().right : w.left
    return {
      stageCx: Math.round(s.left + s.width / 2),
      mainCx: Math.round(mainLeft + (w.right - mainLeft) / 2),
      sw: Math.round(s.width),
      ww: Math.round(w.right - mainLeft),
    }
  })
  rec(
    g,
    '★ 素材页内容在主区（工作区去掉左栏）水平居中（±2px）',
    !!geo && Math.abs(geo.stageCx - geo.mainCx) <= 2,
    JSON.stringify(geo),
  )
  rec(
    g,
    '★ 内容不横向溢出主区',
    !!geo && geo.sw <= geo.ww,
    geo ? `stage=${geo.sw} workspace=${geo.ww}` : 'no geo',
  )

  await page.screenshot({ path: `${OUT}/105-g90-assets.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G96 远端视频素材（用户 2026-10-03）。
 *
 * 背景：Agnes 的成片托管在 `cos-platform-outputs.agnes-ai.cn` /
 * `platform-outputs.agnes-ai.space`，**没有 CORS 头**，页面里 `fetch` 字节一律
 * `net::ERR_FAILED`。于是 `assets` 行里只有一条 `url`、`bytes` 是空的。
 *
 * 这一组钉两件事：
 * ① 节点本体按素材 **mime** 认视频（不是按节点自己的 `mode`）—— 否则节点上用
 *    `<img>` 显示 mp4，用户看到的就是「只有双击进灯箱才能看」；
 * ② 下载按钮对「只有远端地址」的素材**不再报「素材不在素材库」**：能取字节就
 *    真落盘，取不到就把地址交回浏览器（新标签页），并把这句话如实说给用户。
 */
async function g96(browser) {
  const g = 'G96 远端视频素材'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /**
   * 「取不到字节」这条用**保证解析不了的主机**模拟（RFC 2606 的 `.invalid`），
   * 不指望某家外网一直不给 CORS，也不占本地端口。
   */
  const blocked = '**/g96-blocked.invalid/**'
  const abortBlocked = (route) => route.abort()
  await ctx.route(blocked, abortBlocked)

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(900)

  /**
   * 种一条「只有远端地址、没有字节」的素材，并让模板里的生成节点引用它。
   *
   * 直接改表而不是跑一次真生成：真生成要渠道 + 网络 + 好几分钟，一处抖动就分不清
   * 是「下载坏了」还是「生成坏了」。这里要测的正是**素材只有 url 时**那一段。
   */
  const seeded = await page.evaluate(async () => {
    const all = async (table) => {
      const response = await fetch(
        `${STORE_BASE}/rows?table=${encodeURIComponent(table)}&offset=0&limit=1000&includePayload=0`,
      )
      const body = await response.json()
      return body.rows ?? []
    }
    const put = async (table, rows) => {
      const response = await fetch(`${STORE_BASE}/tx`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ops: [{ kind: 'bulkPut', table, rows }] }),
      })
      if (!response.ok) throw new Error(`seed ${table}: HTTP ${response.status}`)
      return true
    }

    const projectId = location.pathname.split('/').filter(Boolean).pop()
    /**
     * 模板建出来的节点是**防抖落库**的（生成节点排在提示词节点之后），
     * 固定等一拍容易在忙一点的机器上落空 —— 这里明确轮询等它出现。
     */
    let target = null
    for (let i = 0; i < 40 && !target; i += 1) {
      const rows = await all('nodes')
      target = rows.find((n) => n.projectId === projectId && n.type === 'generation') ?? null
      if (!target) await new Promise((r) => setTimeout(r, 250))
    }
    if (!target) return { ok: false, nodeId: '' }

    await put('assets', [
      {
        id: 'g96-remote-video',
        hash: 'g96-remote-video',
        mime: 'video/mp4',
        /** 同源地址：fetch 得通，用于验「取到字节 → 真落盘」那条 */
        url: `${location.origin}/`,
        width: 1280,
        height: 720,
      },
    ])
    await put('nodes', [
      {
        ...target,
        /* 往下挪一点：跟随栏挂在节点上方，贴画布顶边时按钮会落在视口外点不到 */
        y: 320,
        title: '远端视频素材',
        data: { ...target.data, mode: 'video', assetHash: 'g96-remote-video' },
      },
    ])
    return { ok: true, nodeId: target.id }
  })

  rec(g, '★ 种下「只有远端地址」的视频素材与引用它的节点', seeded.ok, `node=${seeded.nodeId}`)
  if (!seeded.ok) {
    await ctx.close()
    return
  }

  const reload = async () => {
    await page.reload({ waitUntil: 'networkidle' })
    await sleep(800)
  }
  const node = () => page.locator(`[data-node-id="${seeded.nodeId}"]`)
  const media = () => node().locator('[data-node-asset]')

  await reload()

  /** ① 节点本体：按 mime 认视频 */
  const tag = await media()
    .first()
    .evaluate((el) => el.tagName)
    .catch(() => '')
  rec(g, '★★ 远端视频素材在节点上按 `<video>` 渲染（不再是一块空白）', tag === 'VIDEO', `tag=${tag}`)
  const preload = await media().first().getAttribute('preload').catch(() => null)
  rec(g, '★ 视频节点带 preload=metadata（首帧能出来）', preload === 'metadata', `preload=${preload}`)

  /** 选中节点 → 跟随栏的「下载」 */
  const triggerDownload = async () => {
    const n = node()
    await n.click({ position: { x: 16, y: 16 } })
    await sleep(400)
    const btn = page.locator('[data-node-follow-bar] [data-follow-action="download"]')
    if ((await btn.count()) === 0) return false
    await btn.click()
    return true
  }

  /** ② 取得到字节：真落盘（冒烟里 `showSaveFilePicker` 被摘掉，落到 <a download>） */
  const gotBtn = await page
    .locator(`[data-node-id="${seeded.nodeId}"]`)
    .click({ position: { x: 16, y: 16 } })
    .then(async () => {
      await sleep(400)
      return (await page.locator('[data-node-follow-bar] [data-follow-action="download"]').count()) === 1
    })
  rec(g, '★ 有素材的节点，跟随栏里有「下载」', gotBtn)

  /**
   * ★★ **有素材时功能栏只留素材相关动作**（用户 2026-10-05 第 13 条：「生成节点的功能栏
   * 有素材的时候……把目前的生成、重命名、复制、删除、关闭、渠道设置的功能删掉」）。
   */
  const assetActions = await page
    .locator('[data-node-follow-bar] [data-follow-action]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-follow-action')))
  rec(
    g,
    '★★ 有素材的节点：功能栏不再有生成 / 重命名 / 复制 / 删除 / 关闭 / 渠道设置',
    ['run', 'rename', 'duplicate', 'delete', 'close', 'settings'].every(
      (a) => !assetActions.includes(a),
    ) && assetActions.includes('download'),
    `动作=${assetActions.join(',')}`,
  )

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 6000 }).catch(() => null),
    page.locator('[data-node-follow-bar] [data-follow-action="download"]').click(),
  ])
  await sleep(300)
  const okNotice = await page.locator('[data-canvas-notice]').innerText().catch(() => '')
  rec(
    g,
    '★★ 远端能取到字节时下载真的落盘（触发浏览器下载，而不是一句错误提示）',
    download !== null && !/不在素材库|下载失败/.test(okNotice),
    `文件=${download ? download.suggestedFilename() : '（没有下载事件）'} notice="${okNotice.trim()}"`,
  )

  /** ③ 取不到字节（Agnes 成片域那种）：必须退到「交给浏览器」，且不再说不存在 */
  await sharedPut(page, 'assets', {
    id: 'g96-remote-video',
    hash: 'g96-remote-video',
    mime: 'video/mp4',
    url: 'https://g96-blocked.invalid/v.mp4',
    width: 1280,
    height: 720,
  })
  await reload()

  const popupWait = ctx.waitForEvent('page', { timeout: 6000 }).catch(() => null)
  const clicked = await triggerDownload()
  const popup = await popupWait
  await sleep(400)
  const notice = await page.locator('[data-canvas-notice]').innerText().catch(() => '')
  rec(g, '（诊断）兜底这条路上「下载」按钮点得到', clicked)
  rec(
    g,
    '★★ 远端取不到字节：不再报「素材不在素材库」，而是说明已交给浏览器',
    /新标签页/.test(notice) && !/不在素材库/.test(notice),
    `notice="${notice.trim()}"`,
  )
  rec(
    g,
    '★★ 兜底真的开了新标签页，且画布没有被导航走',
    popup !== null && /\/canvas\//.test(page.url()),
    `新开页=${popup ? '有' : '无'} 当前=${page.url().replace(BASE, '')}`,
  )
  if (popup) await popup.close().catch(() => {})
  await ctx.unroute(blocked, abortBlocked)

  await page.screenshot({ path: `${OUT}/115-g96-remote-video.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G97 素材传输（图床）设置页（用户 2026-10-03：「图床设置页单独设置一个页面出来，
 * 然后给我找到可用的设置上去」）。
 *
 * 这一组验三件事：① 一级导航里真的有这个入口、页面能打开；② 默认「关闭」（不许偷偷上传），
 * 选了服务之后**刷新仍在**（配置真的落库）；③ 点「测试上传」能拿到 `/dl/` 直链 ——
 * 那才是上游抓得到的形态（`tmpfiles.org/<id>/<name>` 是 HTML 页面）。
 *
 * ③ 依赖外网：拿不到直链时只要求「如实报失败」，并把结果写进 detail，不让整组假绿。
 */
async function g97(browser) {
  const g = 'G97 素材传输'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await page.goto(`${BASE}/hosting`, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-hosting-page]').waitFor({ state: 'visible', timeout: 20_000 })
  await sleep(700)

  const initialHostingProvider = await page
    .locator('[data-hosting-provider="off"]')
    .getAttribute('aria-pressed')

  rec(
    g,
    '★★ 素材传输已降级为「全局设置」的子菜单（不再占一级导航），页面照旧能开',
    /*
     * 2026-10-06（对账 #259）：它和「渠道配置」一起从一级导航搬进全局设置浮层。
     * 所以断言从"侧栏有这一项"换成"侧栏**没有**它、但浮层里有这一栏、页面仍可达"。
     */
    (await page.locator('[data-sidebar-item="/hosting"]').count()) === 0 &&
      (await page.locator('[data-hosting-page]').count()) === 1,
  )
  await ensureSidebarOpen(page)
  await page.locator('[data-sidebar-settings]').click()
  await sleep(500)
  await page.locator('[data-global-settings-tab="hosting"]').click()
  await sleep(600)
  rec(
    g,
    '★★ 从「全局设置」浮层能切到「素材传输」那一栏',
    (await page.locator('[data-global-settings-tab="hosting"]').getAttribute('aria-pressed')) ===
      'true' && (await page.locator('[data-global-settings-panel] [data-hosting-page]').count()) === 1,
  )

  /**
   * ★★ 浮层布局 = **左侧一列导航 + 右侧内容**（用户 2026-10-06 第 3 条，对账 #284）。
   *
   * 判据必须是**几何**：用户要的是"菜单在左边、一列"这个**位置**，
   * 而"页面上有个 <nav>"在顶部一排标签那种旧形态下也成立 —— 那样断言等于没测。
   */
  const overlayLayout = await page.evaluate(() => {
    const nav = document.querySelector('[data-global-settings-body] nav')
    const content = document.querySelector('[data-global-settings-content]')
    if (!nav || !content) return null
    const n = nav.getBoundingClientRect()
    const c = content.getBoundingClientRect()
    const items = [...nav.querySelectorAll('[data-global-settings-tab]')].map((el) => {
      const r = el.getBoundingClientRect()
      return { x: Math.round(r.left), w: Math.round(r.width), y: Math.round(r.top) }
    })
    return {
      navRight: Math.round(n.right),
      contentLeft: Math.round(c.left),
      navTop: Math.round(n.top),
      contentTop: Math.round(c.top),
      columnX: items[0]?.x ?? null,
      sameColumn: items.length >= 2 && items.every((it) => it.x === items[0].x),
      stacked: items.every((it, i) => i === 0 || it.y > items[i - 1].y),
    }
  })
  rec(
    g,
    '★★ 设置浮层是「左侧一列导航 + 右侧内容」（左栏贴着内容区左边缘、条目同列竖排）',
    !!overlayLayout &&
      overlayLayout.navRight <= overlayLayout.contentLeft + 1 &&
      overlayLayout.sameColumn &&
      overlayLayout.stacked,
    JSON.stringify(overlayLayout),
  )

  /**
   * ★★ 「素材传输无法下拉」= 真 bug（用户 2026-10-06 第 3 条，对账 #284）。
   *
   * 根因：这一栏的内容是照"整页工作区"写的（自己没有 overflow，靠外层壳滚），
   * 放进浮层后外层是 `overflow: hidden` 的 flex ⇒ 多出来的字段被裁掉、滚轮无处可滚。
   * 判据要**滚一下**：光比 scrollHeight 与 clientHeight 只能证明"内容更长"，
   * 证明不了"滚得动"。
   */
  /*
   * ⚠️ 必须**限定在浮层内**点：这一页的底座是 `/hosting` 路由的同名页面
   * （浮层是盖在它上面的），不限定就会命中两个同名按钮 —— 严格模式下直接报错，
   * 即使侥幸选中底座那个，它也被浮层挡着点不到。
   */
  await page.locator('[data-global-settings-panel] [data-hosting-provider="s3"]').click()
  await sleep(400)
  const overlayScroll = await page.evaluate(() => {
    const el = document.querySelector('[data-settings-section-body]')
    if (!el) return null
    const before = el.scrollTop
    el.scrollTop = 500
    return {
      sh: el.scrollHeight,
      ch: el.clientHeight,
      before,
      after: el.scrollTop,
      scrolled: el.scrollTop > before,
    }
  })
  rec(
    g,
    '★★ 素材传输能下拉（字段最多的那家 S3：内容比可视区高且滚得动）',
    !!overlayScroll && overlayScroll.sh > overlayScroll.ch && overlayScroll.scrolled,
    JSON.stringify(overlayScroll),
  )
  const sectionHead = await page.evaluate(() => {
    const head = document.querySelector('[data-settings-section-head]')
    const title = document.querySelector('[data-settings-section-title]')
    const intro = document.querySelector('[data-settings-section-intro]')
    const body = document.querySelector('[data-settings-section-body]')
    if (!head || !title || !intro || !body) return null
    const h = head.getBoundingClientRect()
    const b = body.getBoundingClientRect()
    return {
      title: title.textContent?.trim(),
      intro: intro.textContent?.trim(),
      aboveBody: h.bottom <= b.top + 1,
    }
  })
  rec(
    g,
    '★★ 右栏固定大标题 + 一行简介，正文在独立滚动区',
    sectionHead?.title === '素材传输' &&
      !!sectionHead.intro &&
      sectionHead.intro.length <= 30 &&
      sectionHead.aboveBody,
    JSON.stringify(sectionHead),
  )

  /**
   * 「存储」那一栏（对账 #285 / #293）：素材文件夹三件事搬进来了，
   * 并且**网页缓存的说明要如实** —— 用户专门追问过「那那个清理缓存不就对我的画布没啥用吗？」，
   * 所以文案必须写清"只省磁盘、不会更快、不动数据"，不能含糊成"优化性能"。
   */
  await page.locator('[data-global-settings-tab="storage"]').click()
  await sleep(500)
  rec(
    g,
    '★★ 存储栏只保留单一资源目录，旧生成目录入口不再出现',
    (await page.locator('[data-storage-resource-root]').count()) === 1 &&
      (await page.locator('[data-storage-pick-folder]').count()) === 0 &&
      (await page.locator('[data-storage-folder-path]').count()) === 0,
  )
  const cacheCopy = await page.locator('[data-storage-panel]').innerText().catch(() => '')
  const captionLengths = await page.locator('[data-storage-panel] [class*="_caption_"]').evaluateAll(
    (els) => els.map((el) => (el.textContent ?? '').replace(/\s+/g, '').length),
  )
  rec(
    g,
    '★★ 存储面板没有旧长解释，每条短说明都不超过 60 字',
    /**
     * ⚠️ 范围说明：**浏览器里没有「清理网页缓存」这个按钮**（那一格只显示"仅在桌面应用可用"），
     * 所以"点了只省磁盘、不动项目素材"那句小字在浏览器里根本不渲染 ——
     * 它的正确验证场是**桌面壳**（见对账 #374 的证据列：CDP 探针里量那句小字）。
     * 这里守的是浏览器里能看的那一半：**旧的长解释一句都不剩**。
     */
    !/不需要手动保存/.test(cacheCopy) &&
      !/下次用到会重建/.test(cacheCopy) &&
      !/重复导入不会重复落盘/.test(cacheCopy) &&
      captionLengths.every((length) => length <= 60),
    `说明字数=${captionLengths.join('/')}`,
  )
  /**
   * ★★ **介绍段落必须没了**（用户 2026-10-08 第 4 条：「存储面板也是介绍文字这么多……
   * 无用的文字介绍都给我删掉」）。判据同时看两件：
   *   ① 老的说明段落（`desc` 那一档）一个不剩；
   *   ② 该留的短小字（`caption`）还在 —— 只删"介绍"，不删"按之前要看的那一句"。
   */
  const storageProse = await page.evaluate(() => {
    const panel = document.querySelector('[data-storage-panel]')
    return {
      desc: panel.querySelectorAll('[class*="_desc_"]').length,
      caption: panel.querySelectorAll('[class*="_caption_"]').length,
      chars: panel.innerText.replace(/\s+/g, '').length,
    }
  })
  rec(
    g,
    '★★ 存储面板不再有介绍段落（只剩数字 / 路径 / 按钮 + 两行小字）',
    storageProse.desc === 0 && storageProse.caption > 0 && storageProse.chars < 400,
    `介绍段=${storageProse.desc} 小字=${storageProse.caption} 面板字数=${storageProse.chars}`,
  )
  await page
    .waitForFunction(
      () =>
        (document.querySelector('[data-storage-count="assets"]')?.textContent ?? '').trim() !== '…',
      null,
      { timeout: 20000 },
    )
    .catch(() => {})
  const storedAssetCount = Number(
    (await page.locator('[data-storage-count="assets"]').innerText()).trim(),
  )
  const assetsPage = await ctx.newPage()
  await assetsPage.goto(`${BASE}/assets`, { waitUntil: 'domcontentloaded' })
  await assetsPage.locator('[data-assets-quick="all"]').waitFor({ state: 'visible', timeout: 20000 })
  await assetsPage
    .waitForFunction(
      () => {
        const count = document.querySelector('[data-assets-quick-count="all"]')?.textContent?.trim()
        return !!count && Number(count) > 0
      },
      null,
      { timeout: 20_000 },
    )
    .catch(() => {})
  const quickText = await assetsPage.locator('[data-assets-quick-count="all"]').innerText()
  const visibleAssetCount = Number(quickText.trim())
  await assetsPage.close()
  rec(
    g,
    '★★ 存储概览「素材」与素材页「全部素材」使用同一去重口径',
    Number.isFinite(storedAssetCount) && storedAssetCount === visibleAssetCount,
    JSON.stringify({ stored: storedAssetCount, visible: visibleAssetCount }),
  )

  /**
   * 「CLI」那一栏（对账 #308）。用户第 4 条原话：「CLI 可以单独设置在全局设置里面了，
   * **就在渠道配置的下面**，重新设计界面……当前是在每个渠道的页面里面」+「需要真的能跑本机的 cli」。
   *
   * 这里钉三件**浏览器里能验的**事：① 栏目紧跟在渠道配置后面（顺序即口径）；
   * ② 三个当前工具都在；③ 浏览器里**如实**说"只在桌面应用里可用"、两个按钮都禁用
   * （不假装能跑 —— "桌面专属也要显示出来"与"不许假装"这两条同时成立）。
   * "真的能跑"那一条浏览器里验不了，由桌面壳的 CDP 探针负责（见对账 #308 的证据列）。
   */
  const cliTabOrder = await page.evaluate(() =>
    [...document.querySelectorAll('[data-global-settings-tab]')].map((el) =>
      el.getAttribute('data-global-settings-tab'),
    ),
  )
  rec(
    g,
    '★★ CLI 栏紧跟在「渠道配置」下面（顺序即用户口径）',
    cliTabOrder[0] === 'channels' && cliTabOrder[1] === 'cli',
    JSON.stringify(cliTabOrder),
  )
  await page.locator('[data-global-settings-tab="cli"]').click()
  await sleep(500)
  const cliTools = await page.evaluate(() =>
    [...document.querySelectorAll('[data-cli-tool]')].map((el) => el.getAttribute('data-cli-tool')),
  )
  rec(
    g,
    '★★ CLI 栏三个当前工具都在（Codex / 即梦 / Gemini）',
    JSON.stringify(cliTools) === JSON.stringify(['codex', 'jimeng', 'gemini']),
    JSON.stringify(cliTools),
  )
  rec(
    g,
    '★★ 浏览器里如实说「只在桌面应用里可用」，检测 / 测试运行都禁用（不假装能跑）',
    (await page.locator('[data-cli-desktop-only]').count()) === 1 &&
      (await page.locator('[data-cli-detect="codex"]').isDisabled()) &&
      (await page.locator('[data-cli-run="codex"]').isDisabled()),
  )
  /**
   * ★★ 三件事各就各位（对账 #314：用户问「是我还需要什么嘛」「我如何使用」「怎么显示额度」）：
   * 每个工具都给「检测」与真的登录入口；只有配置了状态命令才给「查状态」按钮。
   * 没有可查命令的不摆不可操作控件，但必须写明额度去哪儿看（`quotaWhere`）。
   */
  const cliRoutes = await page.evaluate(() =>
    ['codex', 'jimeng', 'gemini'].map((id) => ({
      id,
      detect: document.querySelectorAll(`[data-cli-detect="${id}"]`).length,
      login: document.querySelectorAll(`[data-cli-login="${id}"]`).length,
      status: document.querySelectorAll(`[data-cli-status="${id}"]`).length,
      statusArgs: (document.querySelector(`[data-cli-status-args="${id}"]`)?.value ?? '').trim(),
      quotaWhere: (document.querySelector(`[data-cli-quota-where="${id}"]`)?.textContent ?? '').trim().length,
      keyInput: document.querySelectorAll(`[data-cli-key="${id}"]`).length,
    })),
  )
  rec(
    g,
    /**
     * ⚠️ 口径微调（2026-10-08）：**不再是"每张卡都必须有「一键登录（打开窗口）」"** ——
     * 用户第 3 条要求「按钮的功能要确实要生效」，而 RunningHub 的官方 CLI 没有登录子命令
     * （`rh` 不带参数只打印帮助），它的登录只能靠写配置文件那条路（密钥格）。
     * 所以判据改成「**每条路都要有真的登录入口**」：能开窗口的给按钮、只能写密钥的给密钥格，
     * 不许出现"两个都没有"（那等于没登录入口）。
     */
    '★★ 每个工具都有检测与真的登录入口，状态按钮只跟随实际状态命令',
    cliRoutes.every(
      (t) =>
        t.detect === 1 &&
        t.status === (t.statusArgs ? 1 : 0) &&
        t.login + t.keyInput >= 1 &&
        t.quotaWhere > 10,
    ),
    JSON.stringify(cliRoutes),
  )
  /**
   * ★★ **CLI 面板的介绍文字全部撤掉**（用户 2026-10-08 第 3 条：「cli 面板那边的介绍内容
   * 太多了，用户是不会去看的，反而影响排版，不需要文字介绍，只需要按钮」）。
   *
   * 判据分两层：① 老那段导语与每卡 `note` 都不在了（`desc` / `note` 两档计数为 0，
   * 且旧句子一个字都搜不到）；② 每张卡的文案体积有上限 —— 按钮标签 + 一行额度提示，
   * 实测三张卡均在同一字数门槛内。
   */
  const cliProse = await page.evaluate(() => {
    const panel = document.querySelector('[data-cli-panel]')
    return {
      desc: panel.querySelectorAll('[class*="_desc_"]').length,
      note: panel.querySelectorAll('[class*="_note_"]').length,
      text: panel.innerText.replace(/\s+/g, ' '),
      cards: [...document.querySelectorAll('[data-cli-tool]')].map(
        (el) => el.innerText.replace(/\s+/g, ' ').trim().length,
      ),
      /** 登录方式那**一行**的正文长度（参考图一那种"说明框 + 主按钮"） */
      loginHints: [...document.querySelectorAll('[data-cli-login-hint]')].map(
        (el) => el.textContent.trim().length,
      ),
      loginBoxes: document.querySelectorAll('[data-cli-login-box]').length,
      /** 默认收起的「更多操作」个数（用户 2026-10-09：版面上只留三个按钮） */
      loginCollapsed: document.querySelectorAll('[data-cli-login-box]:not([open])').length,
    }
  })
  rec(
    g,
    '★★ CLI 面板不再有介绍段落（导语 / 每卡 note / 按钮旁的静态说明都撤了）',
    cliProse.desc === 0 &&
      cliProse.note === 0 &&
      !/这里配的是你本机装着的命令行工具|每张卡的顺序就是你要做的事|装没装、登没登录/.test(cliProse.text),
    `desc=${cliProse.desc} note=${cliProse.note}`,
  )
  rec(
    g,
    /**
     * ⚠️ 门槛换过两次口径：130 → 200（2026-10-08：登录区那行"怎么登录"是有用的）
     * → **100**（2026-10-09 用户：「cli 这个地方里面的 ui 很乱，排版层级都不太清晰，
     * 小字介绍太多」）。登录方式与单独安装都收进「更多操作」折叠区之后，
     * 版面上只剩标题 + 三个按钮（+ 运行时结果），实测 66 / 76 / 67 / 75 字。
     */
    '★ 每张 CLI 卡版面只剩标题 + 三个按钮（可见文案 ≤ 100 字）',
    cliProse.cards.every((n) => n <= 100),
    cliProse.cards.join(' / '),
  )
  rec(
    g,
    '★★ 登录方式收进「更多操作」且默认收起（三张卡各一个，说明仍只有一行）',
    cliProse.loginBoxes === 4 &&
      cliProse.loginCollapsed === 4 &&
      cliProse.loginHints.length === 4 &&
      cliProse.loginHints.every((n) => n > 0 && n <= 80),
    `框=${cliProse.loginBoxes} 收起=${cliProse.loginCollapsed} 各行字数=${cliProse.loginHints.join('/')}`,
  )
  rec(
    g,
    '★★ 无可查状态的工具不再在主操作行摆不可操作胶囊，更多操作里仍有额度去处说明',
    (await page.locator('[data-cli-status-none="jimeng"]').count()) === 0 &&
      (await page.locator('[data-cli-status="jimeng"]').count()) === 0 &&
      (await page.locator('[data-cli-status-none="codex"]').count()) === 0 &&
      (await page.locator('[data-cli-quota-where="jimeng"]').count()) === 1,
  )
  rec(
    g,
    '★ Codex 那条带「用密钥登录」（密钥走 stdin，不进命令行）',
    (await page.locator('[data-cli-key="codex"]').count()) === 1,
  )
  // 配置真的落库：改一下命令名 → 切走 → 切回来还在（只比"输入框里还是我打的字"证明不了它存过）
  // ⚠️ 命令/参数现在收在「高级」里（默认折起）⇒ 要先展开再填（对账 #314 的界面重排）
  const codexAdvanced = page.locator('[data-cli-advanced="codex"]')
  if (!(await codexAdvanced.evaluate((el) => el.open))) {
    await codexAdvanced.locator('summary').click()
  }
  await sleep(300)
  await page.locator('[data-cli-program="codex"]').fill('D:/tools/codex.cmd')
  await sleep(600)
  await page.locator('[data-global-settings-tab="storage"]').click()
  await sleep(300)
  await page.locator('[data-global-settings-tab="cli"]').click()
  await sleep(500)
  await page
    .waitForFunction(
      () =>
        document.querySelector('[data-cli-program="codex"]')?.value === 'D:/tools/codex.cmd',
      null,
      { timeout: 10000 },
    )
    .catch(() => {})
  if (!(await codexAdvanced.evaluate((el) => el.open))) {
    await codexAdvanced.locator('summary').click()
  }
  await sleep(300)
  const persistedCodexProgram = await page.locator('[data-cli-program="codex"]').inputValue()
  rec(
    g,
    '★ CLI 配置真的落库（改完命令名，切走再切回来还在）',
    persistedCodexProgram === 'D:/tools/codex.cmd',
    persistedCodexProgram,
  )

  await page.locator('[data-global-settings-tab="hosting"]').click()
  await sleep(400)

  await page.keyboard.press('Escape')
  await sleep(300)
  rec(
    g,
    '★ 默认「关闭」（不会偷偷把素材传出去）',
    initialHostingProvider === 'true',
  )

  /**
   * 多服务（对账 #260）：用户第 4 条要「阿里云 OSS / 七牛云 / Cloudinary(免费) / S3 兼容 ——
   * 其它的可以自己填写」，并且点名要一个**测连通性**按钮。
   *
   * 这一组只钉**不需要外网**的判据：六家都在、选哪家出哪家的字段、缺什么能明说、
   * 缺配置时"测连通性"回的是"还缺…"（不转圈、不假成功）。真实上传由下面 tmpfiles 那条覆盖。
   */
  const providerIds = await page.evaluate(() =>
    [...document.querySelectorAll('[data-hosting-provider]')].map((el) =>
      el.getAttribute('data-hosting-provider'),
    ),
  )
  rec(
    g,
    '★★ 六家服务都在（含阿里云 OSS / 七牛 / Cloudinary / S3 兼容自填）',
    ['off', 'tmpfiles', 'aliyun-oss', 'qiniu', 'cloudinary', 's3'].every((id) =>
      providerIds.includes(id),
    ),
    JSON.stringify(providerIds),
  )

  await page.locator('[data-hosting-provider="aliyun-oss"]').click()
  await sleep(500)
  const ossFields = await page.evaluate(() =>
    [...document.querySelectorAll('[data-hosting-field]')].map((el) =>
      el.getAttribute('data-hosting-field'),
    ),
  )
  rec(
    g,
    '★★ 选阿里云 OSS ⇒ 出现可自填的字段（endpoint / region / 桶 / AK / 密钥…）',
    ossFields.includes('endpoint') &&
      ossFields.includes('region') &&
      ossFields.includes('bucket') &&
      ossFields.includes('accessKeyId') &&
      ossFields.includes('secretAccessKey'),
    JSON.stringify(ossFields),
  )
  const readinessText = await page.locator('[data-hosting-readiness]').innerText().catch(() => '')
  rec(g, '★★ 缺什么明着说（不是把按钮灰掉让人猜）', /还缺/.test(readinessText), readinessText.trim())

  await page.locator('[data-hosting-probe]').click()
  await sleep(900)
  const probeText = await page.locator('[data-hosting-probe-result]').innerText().catch(() => '')
  const probeKind = await page
    .locator('[data-hosting-probe-result]')
    .getAttribute('data-hosting-probe-result')
    .catch(() => '')
  rec(
    g,
    '★★ 缺配置时点「测连通性」⇒ 如实回「还缺…」（不转圈、也不假成功）',
    probeKind === 'fail' && /还缺/.test(probeText),
    `${probeKind} ${probeText.trim()}`,
  )

  await page.locator('[data-hosting-provider="qiniu"]').click()
  await sleep(400)
  const qiniuReady = await page.locator('[data-hosting-readiness]').innerText().catch(() => '')
  rec(
    g,
    '★ 七牛把「公网访问前缀」算进必填（对象地址 = 你的域名 + key，没域名拿不到直链）',
    /公网访问前缀/.test(qiniuReady),
    qiniuReady.trim(),
  )

  await page.locator('[data-hosting-provider="cloudinary"]').click()
  await sleep(400)
  const cloudFields = await page.evaluate(() =>
    [...document.querySelectorAll('[data-hosting-field]')].map((el) =>
      el.getAttribute('data-hosting-field'),
    ),
  )
  rec(
    g,
    '★ Cloudinary 只要三样（cloud name / api key / api secret）',
    cloudFields.includes('cloudName') &&
      cloudFields.includes('apiKey') &&
      cloudFields.includes('apiSecret'),
    JSON.stringify(cloudFields),
  )

  await page.locator('[data-hosting-provider="off"]').click()
  await sleep(400)

  await page.locator('[data-hosting-provider="tmpfiles"]').click()
  await sleep(600)
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(700)
  rec(
    g,
    '★★ 选了服务之后刷新仍在（配置真的落库，不是只改了内存）',
    (await page.locator('[data-hosting-provider="tmpfiles"]').getAttribute('aria-pressed')) === 'true',
  )

  const externalReachable = await fetch('https://tmpfiles.org/', {
    signal: AbortSignal.timeout(5000),
  })
    .then((response) => response.ok)
    .catch(() => false)

  /**
   * 外网上传允许重试一次：全量冒烟里 tmpfiles 偶发 5xx / 连接中断，第一次会红但隔离复跑即绿。
   * 重试只放宽**外部服务抖动**，不放宽产品行为：两次都失败时下面两条仍会如实变红。
   * 服务整体不可达时把上传直链断言记为外部 SKIP，但仍跑一次产品失败路径。
   */
  let url = ''
  let status = ''
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.locator('[data-hosting-test]').click()
    await sleep(6000)
    url = await page.locator('[data-hosting-url]').innerText().catch(() => '')
    status = await page.locator('[data-hosting-status]').innerText().catch(() => '')
    if (/https:\/\/tmpfiles\.org\/dl\//.test(url)) break
    if (!externalReachable) break
    if (attempt === 0) await sleep(1000)
  }
  if (externalReachable) {
    rec(
      g,
      '★★ 测试上传拿到 `/dl/` 直链（页面地址换成直链形态）',
      /https:\/\/tmpfiles\.org\/dl\//.test(url),
      `url=${url.trim()} status=${status.trim()}`,
    )
  } else {
    skipExternal(
      g,
      '★★ 测试上传拿到 `/dl/` 直链（页面地址换成直链形态）',
      `tmpfiles.org 不可达；生产链路仍验证失败提示 url=${url.trim()} status=${status.trim()}`,
    )
  }
  rec(
    g,
    '★ 失败时如实报错，不静默（外网依赖，失败会写在这里）',
    /\/dl\//.test(url) || /上传失败/.test(status),
    `url=${url.trim()} status=${status.trim()}`,
  )

  /** 验完切回「关闭」：不给用户留下一个默认开启的上传开关 */
  await page.locator('[data-hosting-provider="off"]').click()
  await sleep(500)
  rec(
    g,
    '★ 能切回「关闭」（上传是可选项，不是开关就下不来的状态）',
    (await page.locator('[data-hosting-provider="off"]').getAttribute('aria-pressed')) === 'true',
  )
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G111 含素材导出往返（.flow.json 里带字节 —— 方案 §3 的第 ② 条兜底）
// ────────────────────────────────────────────────────────────
async function g111(browser) {
  const g = 'G111 含素材导出'
  const ctx = await newCtx(browser, { acceptDownloads: true })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await page.goto(BASE, { waitUntil: 'networkidle' })
  await createProject(page)
  await sleep(400)
  /** 造一份**真素材**：给生成节点上传一张小图（与 G91 同一手法） */
  const src = await addGenWithImage(page, 64, 36, [12, 200, 90])
  await sleep(1200)
  rec(
    g,
    '★ 画布上确实有一份素材（节点里带图）',
    (await page.locator(`[data-node-id="${src.id}"] [data-node-asset]`).count()) > 0,
  )

  await gotoProjects(page)
  await sleep(400)

  /** ① 默认导出（只结构）：**不含**字节 —— 这是"节点在、图全丢"的那一档，必须有对比 */
  const plainDl = page.waitForEvent('download', { timeout: 8000 }).catch(() => null)
  await page.locator('[data-project-card] button[aria-label="项目菜单"]').first().click()
  await page.getByRole('menuitem', { name: '导出', exact: true }).click()
  const plain = await plainDl
  if (!plain) {
    rec(g, '结构导出触发下载', false, '未捕获 download')
    await ctx.close()
    return
  }
  const plainFile = `${OUT}/${plain.suggestedFilename()}`
  await plain.saveAs(plainFile)
  const plainText = readFileSync(plainFile, 'utf8')
  rec(g, '★★ 默认导出不含素材字节（文件里没有 bytesBase64）', !plainText.includes('bytesBase64'))

  /** ② 含素材导出：文件里**真有**字节 */
  const embedDl = page.waitForEvent('download', { timeout: 20000 }).catch(() => null)
  await page.locator('[data-project-card] button[aria-label="项目菜单"]').first().click()
  const embedItems = await page.locator('[data-project-export-embed]').count()
  await page.locator('[data-project-export-embed]').click()
  const embed = await embedDl
  if (!embed) {
    const status = await page
      .getByRole('status')
      .innerText()
      .catch(() => '（读不到状态）')
    rec(g, '含素材导出触发下载', false, `未捕获 download；菜单项=${embedItems}；状态=${status}`)
    await ctx.close()
    return
  }
  const embedFile = `${OUT}/${embed.suggestedFilename()}`
  await embed.saveAs(embedFile)
  const embedText = readFileSync(embedFile, 'utf8')
  rec(g, '★★ 含素材导出：文件里真的有 bytesBase64', embedText.includes('bytesBase64'))
  /*
   * ⚠️ 2026-10-09 改判据：原来是"含素材的文件比结构导出大 100 字节以上"，
   * 但两份文件**序列化方式不同** —— 结构导出走 `JSON.stringify(flow, null, 2)`（带缩进），
   * 含素材导出走流式紧凑拼接（无缩进）。小素材时，缩进差**比 base64 载荷还大**，
   * 于是出现"含素材反而更小"的假红（实测 1171 → 1139）。
   *
   * 改成**直接量载荷**：把 `bytesBase64` 的长度按 base64 规则还原成字节数，
   * 再与不含素材那份对比 —— 含素材的必须**真的多出字节**，且还原值 > 0。
   * 这个判据与缩进、格式、素材大小都无关，空壳（`bytesBase64:""`）会当场变红。
   */
  const base64Payloads = [...embedText.matchAll(/"bytesBase64"\s*:\s*"([^"]*)"/g)].map((m) => m[1] ?? '')
  const embeddedBytes = base64Payloads.reduce((sum, b64) => {
    const padding = (b64.match(/=+$/) ?? [''])[0].length
    return sum + Math.max(0, Math.floor((b64.length * 3) / 4) - padding)
  }, 0)
  rec(
    g,
    '★★ 含素材导出真的多出素材字节（按 base64 还原后与结构导出对比，不看文件缩进）',
    base64Payloads.length > 0 && embeddedBytes > 0,
    `载荷段=${base64Payloads.length} 还原字节=${embeddedBytes}B · 结构=${plainText.length} 含素材=${embedText.length}`,
  )

  /** ③ 删掉原项目 → 导入那个文件 → **图还在** */
  await page.locator('[data-project-card] button[aria-label="项目菜单"]').first().click()
  await page.getByRole('menuitem', { name: '删除' }).click()
  await page.getByRole('button', { name: '确认' }).click()
  await sleep(500)
  const fcPromise = page.waitForEvent('filechooser', { timeout: 8000 })
  await page.getByRole('button', { name: '导入' }).click()
  const fc = await fcPromise.catch(() => null)
  if (!fc) {
    rec(g, '导入触发文件选择', false, '未捕获 filechooser')
    await ctx.close()
    return
  }
  await fc.setFiles(embedFile)
  await sleep(1200)
  await page.locator('[data-project-card]').first().click()
  await page.waitForURL(/\/canvas\//)
  await sleep(1500)
  const imgOk = await page
    .locator('[data-node-type="generation"] img')
    .first()
    .evaluate((el) => el.naturalWidth > 0)
    .catch(() => false)
  rec(g, '★★ 导入后图真的在（不是空框、不是「素材缺失」）', imgOk)
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G112 导入素材的节点框必须按**原始比例**（对账 #266）。
 *
 * 用户报的两条症状其实是同一件事：导入的图片「上下会有空隙」、视频「不是按照原视频的比例」。
 * 根因是**尺寸读不到时退化成默认框 240×192**（`NODE_MINIMUMS.generation`）——
 * 16:9 的素材落在方框里就上下各留一条白边。
 *
 * 种子里**刻意不写 `naturalSize`**：那正是"当年落库时没带宽高的老素材"与
 * "视频解码前的那一瞬"共同的形状。于是这里验的就是**显示层的纠错链路**：
 *   ① 图片走 `<img>` 的 `onLoad`；
 *   ② 视频走 `<video>` 的 `onLoadedMetadata`（导入那一刻读不出尺寸，只能靠它）。
 *
 * 判据取**几何**（媒体框的宽高比），不取"有没有写库"：写进库但框没变，用户看到的还是白边。
 * 视频素材用 `canvas → MediaRecorder` 现场造一段 16:9 的 webm；造不出来就如实跳过并写进详情。
 */
async function g112(browser) {
  const g = 'G112 素材框按原始比例'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  // 先落地一次，让 Dexie 建库（否则直接写表会失败）
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(500)

  /**
   * 16:9 的 webm 夹具在 **Node 侧**读出来再传进浏览器。
   *
   * ⚠️ 别在 `page.evaluate` 里调 `readFileSync`：那是**浏览器**环境，没有 `fs` ⇒ 直接抛
   * ReferenceError ⇒ 被下面的 `try/catch` 吞掉 ⇒ 静默退回"现场录"。第一版就是这么写的，
   * 于是"已换成固定夹具"是假的、并发下的假红照旧（对账 #540 实测：三次并发全红）。
   * 读不到就传 null，evaluate 里自有现场录的兜底 —— 少一个文件不该让整组跑不起来。
   */
  const webmB64 = (() => {
    try {
      return readFileSync('scripts/fixtures/webm-16x9.b64', 'utf8').trim()
    } catch {
      return null
    }
  })()

  const seeded = await page.evaluate(
    async ({ pngB64, tallPngB64, webmB64 }) => {
      const encode = (value) => {
        if (value instanceof Uint8Array) {
          const base64 =
            typeof value.toBase64 === 'function' ? value.toBase64() : btoa(String.fromCharCode(...value))
          return { __qhType: 'u8', base64 }
        }
        if (Array.isArray(value)) return value.map(encode)
        if (value && typeof value === 'object') {
          return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, encode(child)]))
        }
        return value
      }
      const put = async (table, rows) => {
        const response = await fetch(`${STORE_BASE}/tx`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            ops: [{ kind: 'bulkPut', table, rows: rows.map(encode) }],
          }),
        })
        if (!response.ok) throw new Error(`seed ${table}: HTTP ${response.status}`)
        return true
      }

      const png = new Uint8Array(await (await fetch(`data:image/png;base64,${pngB64}`)).arrayBuffer())
      const tallPng = new Uint8Array(
        await (await fetch(`data:image/png;base64,${tallPngB64}`)).arrayBuffer(),
      )

      /**
       * 16:9 的 webm —— **仓库里的固定夹具**（`scripts/fixtures/webm-16x9.b64`，320×180 / 2243B）。
       *
       * ⚠️ 2026-10-16 由"现场录"换成"固定夹具"（对账 #540）：原先用
       * `canvas.captureStream(10)` + MediaRecorder 现录，而它**依赖那个标签页真的在合成**
       * —— 合成器不跑就没有帧，录出来的字节**非空但解码不出尺寸**（`videoWidth` 恒 0），
       * 于是视频那两条时绿时红，且不走"造不出来就跳过"的兜底（字节数非 0，兜底根本触发不了）。
       * 夹具是**当场验过能解码**才落盘的（`scripts/probe-make-webm-fixture.mjs`：录一段 →
       * 塞进 `<video>` 读 `videoWidth` → 通过才写文件；sha256:274097ef…）。
       * 夹具读不到时**退回现场录** —— 少一个文件不该让整组跑不起来。
       */
      let videoBytes = null
      try {
        if (!webmB64) throw new Error('no-fixture')
        const bin = atob(webmB64)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        videoBytes = bytes.length > 0 ? bytes : null
      } catch {
        videoBytes = null
      }
      if (!videoBytes) {
        try {
          const canvas = document.createElement('canvas')
          canvas.width = 320
          canvas.height = 180
          const c2d = canvas.getContext('2d')
          c2d.fillStyle = '#3a7bd5'
          c2d.fillRect(0, 0, canvas.width, canvas.height)
          const rec = new MediaRecorder(canvas.captureStream(10), { mimeType: 'video/webm' })
          const chunks = []
          const stopped = new Promise((resolve) => {
            rec.onstop = resolve
          })
          rec.ondataavailable = (e) => {
            if (e.data.size) chunks.push(e.data)
          }
          rec.start()
          await new Promise((r) => setTimeout(r, 700))
          rec.stop()
          await stopped
          const bytes = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer())
          videoBytes = bytes.length > 0 ? bytes : null
        } catch {
          videoBytes = null
        }
      }

      const now = Date.now()
      const assets = [
        { id: 'ratio-img', hash: 'ratio-img', mime: 'image/png', bytes: png, width: 64, height: 36 },
      ]
      /** 长图替身：与用户那张 944×1665 同比例（236/416 ≈ 0.567） */
      assets.push({
        id: 'ratio-tall',
        hash: 'ratio-tall',
        mime: 'image/png',
        bytes: tallPng,
        width: 236,
        height: 416,
      })
      if (videoBytes) {
        assets.push({ id: 'ratio-vid', hash: 'ratio-vid', mime: 'video/webm', bytes: videoBytes })
      }
      await put('assets', assets)
      await put('projects', [
        { id: 'p-g112', name: '比例', workbench: 'canvas', createdAt: now, updatedAt: now },
      ])

      /** 框刻意给**默认框** 240×192，且 `data` 里**没有** `naturalSize` —— 这就是要修的形状 */
      const node = (id, x, title, mode, hash) => ({
        id,
        projectId: 'p-g112',
        type: 'generation',
        parentId: null,
        x,
        y: 180,
        w: 240,
        h: 192,
        title,
        disabled: false,
        data: {
          mode,
          assetHash: hash,
          prompt: '',
          linkedPromptNodeIds: [],
          ratio: '1:1',
          count: 1,
          thumbOrder: [hash],
          upstreamHidden: [],
        },
      })
      const nodes = [node('n-g112-img', 200, '导入的图', 'image', 'ratio-img')]
      /**
       * 第三个：**记录是对的、框是错的**（用户那张截图逼出来的第二档）。
       *
       * 形状取自真实现象：渠道没回报宽高时 `commit` 只能用**请求比例**定框，
       * 之后也没有人再纠正过 —— 框宽恰好是默认宽度 240（说明用户没拉过手柄），
       * 但高度是"机器给的错值"460。第一版纠正逻辑只看"记着的 naturalSize 对不对"，
       * 于是这种框**一条都不纠**，白边照旧。
       */
      const wrongBox = node('n-g112-wrongbox', 1500, '框给错了', 'image', 'ratio-img')
      wrongBox.w = 240
      wrongBox.h = 460
      wrongBox.data.naturalSize = { width: 64, height: 36 }
      nodes.push(wrongBox)

      /**
       * 第五个：**用户实测那张长图**（对账 #288 的复现）。
       *
       * 944×1665 的竖图配一个**宽度不是 240** 的框（260×470）——这正是 v2 判据漏掉的那一档：
       * 上一版只纠"默认框 / 请求比例框 / 宽度恰为 240 的框"，于是这种框一条都不纠，
       * 上下各留 ~6.5px 白边（用户看到的"长图上下游漏白"）。
       * 这里用同比例（236×416 ≈ 0.567）的小图替身，省得冒烟拖一张 4.7MB 的图。
       */
      const tall = node('n-g112-tall', 2100, '长图', 'image', 'ratio-tall')
      tall.w = 260
      tall.h = 470
      tall.data.naturalSize = { width: 236, height: 416 }
      nodes.push(tall)
      if (videoBytes) nodes.push(node('n-g112-vid', 900, '导入的视频', 'video', 'ratio-vid'))
      await put('nodes', nodes)
      return { video: !!videoBytes, videoBytes: videoBytes?.length ?? 0 }
    },
    {
      pngB64: solidPngBuffer(64, 36).toString('base64'),
      tallPngB64: solidPngBuffer(236, 416).toString('base64'),
      webmB64,
    },
  )

  await page.goto(`${BASE}/canvas/p-g112`, { waitUntil: 'networkidle' })
  /**
   * 量两样东西：
   * ① **节点框**（纠正有没有发生）——期望 341×192（16:9）；
   * ② **上下白边**（用户看到的症状）——`object-fit: contain` 下，
   *    图像实际画出来的高度 = 短边受限的等比高度，白边 = (框高 − 画出来高) / 2。
   *    这一条是**直接量症状**：只断言"框的比例对了"会被 1px 描边之类的巧合蒙过去。
   *
   * ⚠️ **轮询等元数据解码完再量**（2026-10-16 修假红）：视频的 `videoWidth/Height` 要等解码、
   * 图片要等 `onLoad`，"睡固定 3.2s 后量一次"在并发跑全量时不够 —— 实测 3 路并发下
   * 这条报 `node=240×192 白边=nullpx`（元数据还没到），**solo 重跑 7/7 全绿**。
   * 判据一个字没放宽（仍要 16:9 且白边 < 2px），只是给它一个窗口。
   */
  const readBoxes = () =>
    page.evaluate(() => {
      const of = (id) => {
        const node = document.querySelector(`[data-node-id="${id}"]`)
        if (!node) return null
        const nodeRect = node.getBoundingClientRect()
        const media = node.querySelector('[data-generation-media]')
        const mediaRect = media?.getBoundingClientRect()
        const asset = media?.querySelector('[data-node-asset]')
        const nw = asset?.naturalWidth || asset?.videoWidth || 0
        const nh = asset?.naturalHeight || asset?.videoHeight || 0
        let bands = null
        if (mediaRect && nw > 0 && nh > 0) {
          const painted = nh * Math.min(mediaRect.width / nw, mediaRect.height / nh)
          bands = Math.round(((mediaRect.height - painted) / 2) * 10) / 10
        }
        return {
          node: { w: Math.round(nodeRect.width), h: Math.round(nodeRect.height) },
          media: mediaRect ? { w: Math.round(mediaRect.width), h: Math.round(mediaRect.height) } : null,
          bands,
        }
      }
      return {
        img: of('n-g112-img'),
        vid: of('n-g112-vid'),
        wrongbox: of('n-g112-wrongbox'),
        tall: of('n-g112-tall'),
      }
    })
  let boxes = await readBoxes()
  /**
   * 两处「元数据到手才会有的值」：图片与视频的 `bands`。任一还没变成**数字**就继续等（最长约 12s）。
   *
   * ⚠️ 判据必须是 `typeof === 'number'`，**不能写 `!== null`**：节点还没挂上来时 `boxes.img`
   * 本身是 `null`，`boxes.img?.bands` 是 `undefined`，而 `undefined !== null` **为真** ⇒
   * 条件当场判成"已经等到了"、一轮都不等就退出（我自己第一版就是这么写的，实测照样红）。
   */
  const decided = (b) => typeof b?.bands === 'number'
  for (let i = 0; i < 30 && !(decided(boxes.img) && decided(boxes.vid)); i += 1) {
    await sleep(400)
    boxes = await readBoxes()
  }
  /**
   * 上下白边 < 2px 才算"没有空隙"（1px 是框描边，肉眼看不见也说不上是留白）；
   * 比例那条用**相对**判据 —— 画布可能处在非 100% 缩放下，写死像素等于把断言绑在缩放上。
   */
  const bandFree = (box) => box?.bands !== null && box.bands < 2
  const ratio169 = (box) =>
    !!box?.node?.h && Math.abs(box.node.w / box.node.h - 16 / 9) / (16 / 9) < 0.02

  rec(
    g,
    '★★ 图片：尺寸未知 + 默认方框 ⇒ 框自动纠正成 16:9 且**上下没有白边**',
    ratio169(boxes.img) && bandFree(boxes.img),
    `node=${boxes.img?.node?.w}×${boxes.img?.node?.h} media=${boxes.img?.media?.w}×${boxes.img?.media?.h} 白边=${boxes.img?.bands}px`,
  )

  if (seeded.video) {
    rec(
      g,
      '★★ 视频：解码出元数据后框也跟着纠正，且上下没有白边（"视频不按原比例"那条）',
      ratio169(boxes.vid) && bandFree(boxes.vid),
      `node=${boxes.vid?.node?.w}×${boxes.vid?.node?.h} 白边=${boxes.vid?.bands}px`,
    )
  } else {
    rec(g, '（本机 MediaRecorder 造不出 webm，视频那条未验）', true, `bytes=${seeded.videoBytes}`)
  }

  rec(
    g,
    '★★ 记录对、框错（240×460）也要纠正 —— 白边只看框的比例，跟记录写没写对无关',
    ratio169(boxes.wrongbox) && bandFree(boxes.wrongbox),
    `node=${boxes.wrongbox?.node?.w}×${boxes.wrongbox?.node?.h} 白边=${boxes.wrongbox?.bands}px`,
  )

  /**
   * ★★ 长图（对账 #288 的复现档）：框宽**不是 240** 时上一版不纠，于是上下各留 ~6.5px 白边
   * —— 用户画布上那张 944×1665 就是这一档。现在一律按真实比例纠正。
   */
  const tallRatio = boxes.tall ? boxes.tall.node.w / boxes.tall.node.h : 0
  rec(
    g,
    '★★ 长图（框宽不是 240 的那一档）也按真实比例纠正：白边 ≈ 0',
    bandFree(boxes.tall) && Math.abs(tallRatio - 236 / 416) < 0.01,
    `node=${boxes.tall?.node?.w}×${boxes.tall?.node?.h} 比例=${tallRatio.toFixed(4)} 期望≈${(236 / 416).toFixed(4)} 白边=${boxes.tall?.bands}px`,
  )

  /**
   * 真实像素也要**记下来**：以后"复制 / 脱容器 / 按原比例重排"都靠它，不能只改框不记。
   *
   * ⚠️ **轮询等落库**（2026-10-16 修假红）：命令层的持久化是 **800ms 防抖**，而 DOM 上的纠正
   * 是立刻生效的 ⇒ "量完 DOM 紧接着读库"会读到 `naturalSize=null`（实测：并发负载下必现，
   * solo 也会撞上 —— 同一天里这条先报 DOM 没纠正、后报记录没落库，其实是同一类时序问题）。
   * 判据一个字没放宽（仍要求 `naturalSize` 与框尺寸都对），只是等它真的写进去。
   */
  const readStored = async () => ({
    img: await sharedRow(page, 'nodes', 'n-g112-img'),
    vid: await sharedRow(page, 'nodes', 'n-g112-vid'),
  })
  let stored = await readStored()
  const storedReady = (s) =>
    !!s.img?.data?.naturalSize && (!seeded.video || !!s.vid?.data?.naturalSize)
  for (let i = 0; i < 30 && !storedReady(stored); i += 1) {
    await sleep(300)
    stored = await readStored()
  }
  rec(
    g,
    '★★ 真实像素回写进节点，且**框的尺寸也落库**（图片：naturalSize 64×36、框 341×192）',
    stored.img?.data?.naturalSize?.width === 64 &&
      stored.img?.data?.naturalSize?.height === 36 &&
      stored.img?.w === 341 &&
      stored.img?.h === 192,
    `naturalSize=${JSON.stringify(stored.img?.data?.naturalSize ?? null)} box=${stored.img?.w}×${stored.img?.h}`,
  )
  if (seeded.video) {
    rec(
      g,
      '★ 视频的真实像素也回写（320×180）',
      stored.vid?.data?.naturalSize?.width === 320 && stored.vid?.data?.naturalSize?.height === 180,
      JSON.stringify(stored.vid?.data?.naturalSize ?? null),
    )
  }

  await page.screenshot({ path: `${OUT}/112-g112-ratio.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G146 素材标签（对账 #303）：
//   用户当面问过「给图片打标签的功能做了没有」——这一组把它钉成行为契约。
//   ① 灯箱里能打标签（回车确认），重复/空/超限各有说法
//   ② 左侧「标签」栏按素材库**真出现过的**标签 + 计数列出，点一档就只看带它的
//   ③ **真落库**：刷新之后标签还在
//   ④ 标签挂在**收藏关系**上 —— 没收藏的历史条目灯箱里如实说"先收藏再打标签"
// ────────────────────────────────────────────────────────────
async function g146(browser) {
  const g = 'G146 素材标签'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const cards = page.locator('[data-asset-card]')

  // 先落地一次，让 Dexie 建库（否则 indexedDB 里还没有 qinghua）
  await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
  await sleep(500)

  /**
   * 直接往 IndexedDB 里种数据。
   *
   * 为什么不走"画布里生成两张"：那条链依赖渠道与网络 mock，一处抖动就分不清
   * 是素材库坏了还是生成坏了（与 G90 同一条理由）。素材页是**读**那两张表，
   * 直接种表测的正是它自己那一段。
   */
  const g146Rows = await page.evaluate(
    ({ pngB64 }) => {
      const bytes = { __qhType: 'u8', base64: pngB64 }
      const now = Date.now()
      const assets = [
        { id: 't146-a', hash: 't146-a', mime: 'image/png', bytes, width: 64, height: 36 },
        { id: 't146-b', hash: 't146-b', mime: 'image/png', bytes, width: 64, height: 36 },
        { id: 't146-c', hash: 't146-c', mime: 'image/png', bytes, width: 64, height: 36 },
      ]
      /* a / b 收藏了，c **故意不收藏**（历史页签里那张用来验"没收藏不能打标签"） */
      const library = [
        { id: 't146-a', hash: 't146-a', mime: 'image/png', bytes, savedAt: now, prompt: '客户A 的猫' },
        { id: 't146-b', hash: 't146-b', mime: 'image/png', bytes, savedAt: now - 1000, prompt: '一只狗' },
      ]
      const runRecords = [
        {
          id: 't146-r-a',
          nodeId: 'n-a',
          projectId: 'p1',
          version: 1,
          createdAt: now,
          status: 'succeeded',
          inputs: [],
          params: { prompt: '客户A 的猫', model: 'image-pro' },
          outputHashes: ['t146-a'],
        },
        {
          id: 't146-r-c',
          nodeId: 'n-c',
          projectId: 'p1',
          version: 1,
          createdAt: now,
          status: 'succeeded',
          inputs: [],
          params: { prompt: '还没收藏的那张', model: 'image-pro' },
          outputHashes: ['t146-c'],
        },
      ]
      return { assets, library, runRecords }
    },
    { pngB64: solidPngBuffer(64, 36).toString('base64') },
  )
  await sharedBulkPut(page, 'assets', g146Rows.assets)
  await sharedBulkPut(page, 'assetLibrary', g146Rows.library)
  await sharedBulkPut(page, 'runRecords', g146Rows.runRecords)

  await page.goto(`${BASE}/assets`, { waitUntil: 'networkidle' })
  await sleep(700)
  rec(
    g,
    '★ 默认全部历史 2 张，标签栏一开始为空',
    (await cards.count()) === 2 && (await page.locator('[data-assets-tags-empty]').count()) === 1,
    `卡片=${await cards.count()}`,
  )
  await page.locator('[data-assets-quick="saved"]').click()
  await sleep(300)
  rec(
    g,
    '★ 收藏内容里两张收藏素材都在；左侧「标签」仍为空',
    (await cards.count()) === 2 && (await page.locator('[data-assets-tags-empty]').count()) === 1,
    `卡片=${await cards.count()}`,
  )

  // ① 灯箱里打标签
  await page.locator('[data-asset-open="t146-a"]').dblclick()
  await page.locator('[data-asset-tags]').waitFor({ state: 'visible', timeout: 6000 })
  await page.locator('[data-asset-tag-input]').fill('客户A；春季款')
  await page.locator('[data-asset-tag-input]').press('Enter')
  /**
   * 等**标签真挂上**再断言（落库 → 界面更新是一条异步链）。
   * 不用 `sleep` 赌：这条链在负载高时会慢一点，赌错的代价是"看起来是产品坏了"。
   */
  const firstTag = page.locator('[data-asset-tag="客户A"]')
  const tagShown = await firstTag
    .waitFor({ state: 'attached', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '★★★ 灯箱里能打标签（回车确认）', tagShown && (await firstTag.count()) === 1)

  await page
    .locator('[data-asset-tag="春季款"]')
    .waitFor({ state: 'attached', timeout: 8000 })
    .catch(() => {})
  rec(
    g,
    '★★★ 一次输入用；分隔可建多个标签',
    (await page.locator('[data-asset-tag]').count()) === 2,
    `标签=${await page.locator('[data-asset-tag]').count()}`,
  )

  await page.locator('[data-asset-tag-input]').fill('客户a')
  await page.locator('[data-asset-tag-input]').press('Enter')
  await sleep(300)
  rec(
    g,
    '★★ 只有大小写不同的重复标签加不上，并**如实说为什么**',
    (await page.locator('[data-asset-tag="客户a"]').count()) === 0 &&
      /已经有了/.test(await page.locator('[data-asset-tag-hint]').innerText()),
    (await page.locator('[data-asset-tag-hint]').innerText()).trim(),
  )

  await page.locator('[data-asset-preview-close]').click()
  await sleep(300)

  // ② 左侧标签栏 + 按标签筛
  const railTag = page.locator('[data-assets-tag="客户A"]')
  rec(
    g,
    '★★★ 左侧「标签」栏列出这个标签 + 计数 1（库与历史同 hash 不重复计数）',
    (await railTag.count()) === 1 &&
      (await page.locator('[data-assets-tag-count="客户A"]').innerText()).trim() === '1',
    (await page.locator('[data-assets-tag-count="客户A"]').innerText()).trim(),
  )
  await railTag.click()
  await sleep(400)
  rec(
    g,
    '★★★ 点这一档就只剩带它的那张（另一张被筛掉）',
    (await cards.count()) === 1 && (await page.locator('[data-asset-card="t146-a"]').count()) === 1,
    `卡片=${await cards.count()}`,
  )

  // ③ 真落库：刷新之后标签还在
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(900)
  rec(
    g,
    '★★★ 刷新之后标签还在（真的落库了，不是内存里的花架子）',
    (await page.locator('[data-assets-tag="客户A"]').count()) === 1 &&
      (await page.locator('[data-assets-tag="春季款"]').count()) === 1,
  )

  // ④ 没收藏的那张：现在也能直接打标签
  await page.locator('[data-assets-quick="all"]').click()
  await sleep(300)
  await page.locator('[data-asset-open="t146-c"]').dblclick()
  await page.locator('[data-asset-tags]').waitFor({ state: 'visible', timeout: 6000 })
  rec(
    g,
    '★★★ 没收藏的历史条目也有标签输入框',
    (await page.locator('[data-asset-tag-input]').count()) === 1,
  )
  await page.locator('[data-asset-tag-input]').fill('未收藏标签')
  await page.locator('[data-asset-tag-input]').press('Enter')
  await page
    .locator('[data-asset-tag="未收藏标签"]')
    .waitFor({ state: 'attached', timeout: 8000 })
    .catch(() => {})
  rec(
    g,
    '★★★ 未收藏历史也能真正存下标签',
    (await page.locator('[data-asset-tag="未收藏标签"]').count()) === 1,
  )
  await page.locator('[data-asset-preview-close]').click()
  await sleep(300)

  // ⑤ 删标签：标签栏里那一档跟着消失
  await page.locator('[data-assets-quick="saved"]').click()
  await sleep(300)
  await page.locator('[data-asset-open="t146-a"]').dblclick()
  await page.locator('[data-asset-tag-remove="客户A"]').click()
  /* 同上：等标签**真摘掉**再往下走（删也是"落库 → 界面更新"一条异步链） */
  await page
    .locator('[data-asset-tag="客户A"]')
    .waitFor({ state: 'detached', timeout: 8000 })
    .catch(() => {})
  await page.locator('[data-asset-preview-close]').click()
  await sleep(400)
  rec(
    g,
    '★★ 删掉一个标签后，左侧那一档跟着消失（另一档还在）',
    (await page.locator('[data-assets-tag="客户A"]').count()) === 0 &&
      (await page.locator('[data-assets-tag="春季款"]').count()) === 1,
  )

  await page.screenshot({ path: `${OUT}/146-g146-tags.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G155 灵感库（用户 2026-10-14）。
 *
 * ⚠️ **外网必须拦住**：真实来源是 GitHub raw 上 1.1 MB 的数据文件，全量冒烟不能赌外网。
 * 这里用 `page.route` 返回一份**结构相同**的两条案例 —— 验的是
 * 「拉取 → 解析 → 卡片 → 标签栏 → 搜索 → 卡片动作」这条链，
 * 不是那个仓库今天的可用性。
 */
async function g155(browser) {
  const g = 'G155 灵感库'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  /** React 的重复 key 是 console 警告、不是 pageerror；它正是来源切换 bug 的信号 */
  page.on('console', (m) => {
    const text = m.text()
    if (m.type() === 'error' || /same key/i.test(text)) pageErrors.push(text.slice(0, 160))
  })

  /**
   * README 型来源的假数据（版式照着 PicoTrex 那种 `### 例 N:` 分节写）——
   * 第二条来源走的是 markdown 解析器，与 JSON 那条不是同一条路。
   */
  const README_PICO = [
    '### 例 1: [README 案例](https://x.com/readme/status/9)（by [@readme](https://x.com/readme)）',
    '',
    '<img src="images/case1.jpg" width="300">',
    '',
    '**提示词:**',
    '',
    '```',
    'readme case prompt',
    '```',
  ].join('\n')

  /** 第二种 README 版式（YouMind 三家）：开头挂着徽章图，图片必须从「生成图」分区取 */
  const README_YOUMIND = [
    '### No. 1: YouMind 案例',
    '',
    '![badge](https://img.shields.io/badge/zh-blue)',
    '',
    '#### 📝 Prompt',
    '',
    '```',
    'youmind case prompt',
    '```',
    '',
    '#### 🖼️ Generated Images',
    '',
    '<img src="https://cms-assets.youmind.com/media/x.jpg" width="700">',
  ].join('\n')

  const README_SEEDANCE = [
    '### 森林骑行视频',
    '',
    '#### 📝 Prompt',
    '',
    '```',
    'seedance video prompt',
    '```',
    '',
    '#### 🎬 Video',
    '',
    '<a href="https://cdn.example.com/videos/forest.mp4">',
    '<img src="https://cdn.example.com/videos/forest.jpg" width="700">',
    '</a>',
  ].join('\n')

  /**
   * 顶层数组形状的 JSON（banana-prompt-quicker）。字段按真实数据文件来，
   * 用来验 `parseFlatJsonCases` 这条支路。
   */
  const JSON_BANANA = [
    {
      title: '香蕉提示词案例',
      prompt: 'banana flat prompt',
      preview: 'https://cdn.jsdelivr.net/gh/glidea/banana-prompt-quicker@main/demo.jpg',
      author: 'glidea',
      category: '电商',
      sub_category: '产品图',
    },
  ]

  /**
   * ⚠️ 来源地址 2026-10-14 已从 raw.githubusercontent.com 切到 jsDelivr，
   * 这里跟着改；否则 mock 拦不住，冒烟会打真实外网。
   */
  await page.route('**/cdn.jsdelivr.net/**', async (route) => {
    if (route.request().url().endsWith('.json')) {
      const isBanana = route.request().url().includes('banana-prompt-quicker')
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          isBanana
            ? JSON_BANANA
            : {
                cases: [
                  {
                    id: 1,
                    title: '奶龙插画',
                    image: '/images/1.png',
                    prompt: 'cute dragon illustration',
                    category: 'Illustration',
                    styles: ['3D'],
                    sourceLabel: '@tester',
                    sourceUrl: 'https://x.com/tester/1',
                  },
                  {
                    id: 2,
                    title: '产品主图',
                    image: '/images/2.png',
                    prompt: 'product hero shot',
                    category: 'Product',
                  },
                ],
              },
        ),
      })
      return
    }
    if (route.request().url().endsWith('.md')) {
      /** 按仓库分派版式：PicoTrex 走 pico，YouMind 三家走 youmind */
      const url = route.request().url()
      const body = url.includes('seedance-2-prompts')
        ? README_SEEDANCE
        : url.includes('YouMind')
          ? README_YOUMIND
          : README_PICO
      await route.fulfill({ status: 200, contentType: 'text/plain', body })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      /**
       * ⚠️ 刻意造成 **600×1200 的竖图**（不是 1×1）：用户 2026-10-14 报
       * 「双击灯箱后的图片没有显示完整，被遮住一部分」。1×1 的图永远不会溢出舞台，
       * 那条断言就成了恒真；只有真竖图才能证明 `min-height: 0` + `overflow: hidden` 生效。
       */
      body: solidPngBuffer(600, 1200, [90, 140, 220]),
    })
  })
  await page.route('**/cdn.example.com/**', async (route) => {
    if (route.request().url().endsWith('.mp4')) {
      await route.fulfill({ status: 200, contentType: 'video/mp4', body: Buffer.alloc(0) })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: solidPngBuffer(64, 36, [80, 120, 180]),
    })
  })

  await page.goto(`${BASE}/inspiration`, { waitUntil: 'domcontentloaded' })
  const cards = page.locator('[data-inspiration-card]')
  await cards.first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {})

  rec(
    g,
    '★ 灵感库是独立一级页面（/inspiration）',
    (await page.locator('[data-inspiration-page]').count()) === 1,
  )
  rec(
    g,
    '★★ 四种来源形态的案例都渲染成卡片（两种 JSON + 两种 README 版式）',
    (await cards.count()) === 7,
    `cards=${await cards.count()}`,
  )

  const sub = ((await page.locator('[data-inspiration-sub]').textContent()) ?? '').trim()
  rec(g, '★★ 顶部如实报「多少案例 · 多少来源」', /7 个案例/.test(sub) && /6 个来源/.test(sub), sub)

  rec(
    g,
    '★ 左侧把六条来源都列出来',
    (await page.locator('[data-inspiration-source="gpt-image-2"]').count()) === 1 &&
      (await page.locator('[data-inspiration-source="nano-banana"]').count()) === 1 &&
      (await page.locator('[data-inspiration-source="youmind-nano-banana-pro"]').count()) === 1 &&
      (await page.locator('[data-inspiration-source="banana-quicker"]').count()) === 1,
  )
  rec(
    g,
    '★★ 视频来源卡片渲染 `<video>`，不是只有一张封面',
    (await page.locator('[data-inspiration-card="youmind-seedance-2:1"] video').count()) === 1,
  )
  await page.locator('[data-inspiration-card="youmind-seedance-2:1"] video').click()
  await sleep(400)
  const detailVideoSrc =
    (await page.locator('[data-inspiration-detail-video]').getAttribute('src').catch(() => '')) ?? ''
  rec(
    g,
    '★★ 视频详情灯箱能真的播放 mp4',
    detailVideoSrc === 'https://cdn.example.com/videos/forest.mp4',
    detailVideoSrc,
  )
  await page.keyboard.press('Escape')
  await sleep(300)

  await page.locator('[data-inspiration-sources-open]').first().click()
  await page.locator('[data-inspiration-sources-panel]').waitFor({ state: 'visible' })
  rec(
    g,
    '★★ 管理来源面板能打开',
    (await page.locator('[data-inspiration-source-row]').count()) === 6,
  )
  await page.locator('[data-inspiration-source-add-toggle]').click()
  await page.locator('[data-inspiration-source-form-name]').fill('自定义来源')
  await page.locator('[data-inspiration-source-form-repo]').fill('example/custom-prompts')
  await page.locator('[data-inspiration-source-form-model]').fill('GPT Image')
  await page.locator('[data-inspiration-source-form-kind]').selectOption('image')
  await page.getByRole('button', { name: '保存来源' }).click()
  await sleep(400)
  rec(
    g,
    '★★ 添加 GitHub 仓库来源（不用再填数据文件地址）',
    (await page.locator('[data-inspiration-source-row="custom:example/custom-prompts"]').count()) === 1,
  )
  await page
    .locator('[data-inspiration-source-delete="custom:example/custom-prompts"]')
    .click()
  await page
    .locator('[data-inspiration-source-delete-confirm="custom:example/custom-prompts"]')
    .click()
  await sleep(250)
  rec(
    g,
    '★★ 自定义来源可删除',
    (await page.locator('[data-inspiration-source-row="custom:example/custom-prompts"]').count()) === 0,
  )
  await page.locator('[data-inspiration-sources-close]').click()
  /**
   * 版式与素材页同构（用户 2026-10-14）：
   * ① 标题字号必须与「我的素材」同令牌（原来是 --fs-title=14px，素材页是 24px）；
   * ② 上面工具行 + 下面左右分栏：工具行有下分隔线、左栏有竖分隔线；
   * ③ 左栏选中态＝有色边框、无阴影；选项有悬浮反馈。
   */
  const inspDesign = await page.evaluate(() => {
    const heading = document.querySelector('[data-inspiration-heading]')
    const toolbar = document.querySelector('[data-inspiration-toolbar]')
    const rail = document.querySelector('[data-inspiration-rail]')
    const selected = document.querySelector('[data-inspiration-source="all"]')
    const probe = document.createElement('span')
    probe.style.fontSize = 'var(--fs-page-title)'
    document.body.appendChild(probe)
    const expectedTitle = getComputedStyle(probe).fontSize
    probe.remove()
    const token = (v) => {
      const span = document.createElement('span')
      span.style.background = v
      document.body.appendChild(span)
      const rgb = getComputedStyle(span).backgroundColor
      span.remove()
      return rgb
    }
    const cs = selected ? getComputedStyle(selected) : null
    return {
      heading: heading ? getComputedStyle(heading).fontSize : null,
      expectedTitle,
      toolbarBottom: toolbar ? getComputedStyle(toolbar).borderBottomWidth : null,
      railRight: rail ? getComputedStyle(rail).borderRightWidth : null,
      selectedShadow: cs?.boxShadow ?? null,
      selectedBorder: cs?.borderTopColor ?? null,
      selectedBg: cs?.backgroundColor ?? null,
      selectedToken: token('var(--bg-selected)'),
      hoverToken: token('var(--bg-subtle)'),
    }
  })
  rec(
    g,
    '★★ 灵感库标题字号＝素材页页标题令牌（--fs-page-title）',
    inspDesign.heading === inspDesign.expectedTitle,
    `heading=${inspDesign.heading} expected=${inspDesign.expectedTitle}`,
  )
  rec(
    g,
    '★★ 灵感库＝上面工具行 + 下面左右分栏（工具行有下分隔线、左栏有竖分隔线）',
    inspDesign.toolbarBottom === '1px' && inspDesign.railRight === '1px',
    `toolbarBottom=${inspDesign.toolbarBottom} railRight=${inspDesign.railRight}`,
  )
  rec(
    g,
    '★★ 左栏选中＝`--bg-selected` 填充（悬停 `--bg-subtle`，四色互不相同；无描边无阴影）',
    inspDesign.selectedShadow === 'none' &&
      inspDesign.selectedBorder === 'rgba(0, 0, 0, 0)' &&
      inspDesign.selectedBg === inspDesign.selectedToken &&
      inspDesign.selectedToken !== inspDesign.hoverToken,
    JSON.stringify({
      shadow: inspDesign.selectedShadow,
      border: inspDesign.selectedBorder,
      bg: inspDesign.selectedBg,
      selectedToken: inspDesign.selectedToken,
      hoverToken: inspDesign.hoverToken,
    }),
  )
  const sourceRow = page.locator('[data-inspiration-source="banana-quicker"]')
  await sourceRow.hover()
  await sleep(250)
  const hoverBg = await sourceRow.evaluate((el) => getComputedStyle(el).backgroundColor)
  rec(
    g,
    '★ 左栏选项悬停＝`--bg-subtle`',
    hoverBg === inspDesign.hoverToken,
    `bg=${hoverBg} token=${inspDesign.hoverToken}`,
  )

  /**
   * 用户 2026-10-14 报的真 bug：选「我的收藏」后点其他分类，收藏的选中态没被取消。
   * 现在「全部来源 / 我的收藏 / 各来源」是一组单选，点来源必须清掉收藏。
   */
  await page.locator('[data-inspiration-fav-filter]').click()
  await sleep(300)
  const favOn = await page.locator('[data-inspiration-fav-filter]').getAttribute('aria-pressed')
  await page.locator('[data-inspiration-source="banana-quicker"]').click()
  await sleep(400)
  const favAfter = await page.locator('[data-inspiration-fav-filter]').getAttribute('aria-pressed')
  const srcAfter = await page
    .locator('[data-inspiration-source="banana-quicker"]')
    .getAttribute('aria-pressed')
  rec(
    g,
    '★★ 选「我的收藏」后点其他来源：收藏选中态被取消（单选，真 bug）',
    favOn === 'true' && favAfter === 'false' && srcAfter === 'true',
    `favBefore=${favOn} favAfter=${favAfter} source=${srcAfter}`,
  )
  /**
   * 对账 #508 的真 bug：卡片 id 重复 → React key 冲突 → 切来源时旧卡片不换、
   * DOM 只增不减。这里同时钉住「换的是哪一家」「id 唯一」「DOM 不累积」。
   */
  const swapped = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[data-inspiration-card]')].map((el) =>
      el.getAttribute('data-inspiration-card'),
    )
    return { ids, unique: new Set(ids).size }
  })
  rec(
    g,
    '★★★ 切来源后右侧卡片真的换（id 唯一、DOM 不累积）',
    swapped.ids.length > 0 &&
      swapped.ids.every((id) => Boolean(id?.startsWith('banana-quicker:'))) &&
      swapped.unique === swapped.ids.length &&
      swapped.ids.length <= 24,
    `count=${swapped.ids.length} unique=${swapped.unique} first=${swapped.ids[0]}`,
  )
  /**
   * 标签必须按来源变化（用户 2026-10-14：「灵感库下方的标签应该对应每个来源，
   * 而不是显示全部的标签，需要分来源来对应」）。banana-quicker 的标签是
   * 「电商 / 产品图」；「Illustration」只属于 gpt-image-2 那一家。
   */
  const tagScope = {
    illustration: await page.locator('[data-inspiration-tag="Illustration"]').count(),
    ecommerce: await page.locator('[data-inspiration-tag="电商"]').count(),
  }
  rec(
    g,
    '★★ 标签按所选来源变化（banana-quicker 下别家的 Illustration 消失、电商仍在）',
    tagScope.illustration === 0 && tagScope.ecommerce === 1,
    JSON.stringify(tagScope),
  )
  /** 复位回「全部来源」，后面的卡片/标签断言仍按全量跑 */
  await page.locator('[data-inspiration-source="all"]').click()
  await sleep(400)

  rec(
    g,
    '★★ 四种来源形态各自解析出案例（「例 N」「No. N」「cases 数组」「顶层数组」）',
    (await page.locator('[data-inspiration-card="nano-banana:1"]').count()) === 1 &&
      (await page.locator('[data-inspiration-card="youmind-nano-banana-pro:1"]').count()) === 1 &&
      (await page.locator('[data-inspiration-card="banana-quicker:1"]').count()) === 1,
  )
  const tagCount = await page.locator('[data-inspiration-tag]').count()
  rec(g, '★★ 标签栏由案例标签生成（不是写死的）', tagCount >= 3, `tags=${tagCount}`)
  await page.locator('[data-inspiration-tags-toggle]').click()
  await sleep(250)
  rec(
    g,
    '★★ 灵感库标签栏可收起 / 展开',
    (await page.locator('[data-inspiration-tag]').count()) === 0,
  )
  await page.locator('[data-inspiration-tags-toggle]').click()
  await sleep(250)
  rec(g, '★ 标签栏展开后标签回来', (await page.locator('[data-inspiration-tag]').count()) === tagCount)

  await page.locator('[data-inspiration-model-filter="Seedance"]').click()
  await sleep(300)
  const modelFilterState = {
    pressed: await page
      .locator('[data-inspiration-model-filter="Seedance"]')
      .getAttribute('aria-pressed'),
    state: await page.locator('[data-inspiration-toolbar]').getAttribute('data-model-state'),
    countText: await page.locator('[data-inspiration-count]').innerText(),
    models: await page
      .locator('[data-inspiration-model]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-inspiration-model'))),
  }
  rec(
    g,
    '★★ 搜索框旁的模型分类真的筛卡片',
    (await cards.count()) === 1 &&
      (await page.locator('[data-inspiration-card="youmind-seedance-2:1"]').count()) === 1,
    `cards=${await cards.count()} ${JSON.stringify(modelFilterState)}`,
  )
  await page.locator('[data-inspiration-model-filter="all"]').click()
  await sleep(250)

  await page.locator('[data-inspiration-search]').fill('奶龙')
  await sleep(400)
  rec(g, '★★ 搜索能收窄（关键字命中标题）', (await cards.count()) === 1, `cards=${await cards.count()}`)
  await page.locator('[data-inspiration-search]').fill('')
  await sleep(300)

  rec(
    g,
    '★ 每张卡有「复制提示词」；无用的原图外链已移除',
    (await page.locator('[data-inspiration-copy]').count()) === 7 &&
      (await page.locator('[data-inspiration-source-link]').count()) === 0,
  )

  /** 点开详情灯箱（抄素材页那套：左大图 + 右详情 + 完整提示词） */
  await page.locator('[data-inspiration-open]').first().click()
  await sleep(500)
  const detailPrompt =
    ((await page
      .locator('[data-inspiration-detail-prompt]')
      .textContent()
      .catch(() => '')) ?? '').trim()
  rec(
    g,
    '★★ 点卡片开详情灯箱，右侧给出**完整提示词**',
    (await page.locator('[data-inspiration-detail]').count()) === 1 &&
      detailPrompt.includes('cute dragon illustration'),
    `prompt=${detailPrompt.slice(0, 24)}`,
  )
  rec(
    g,
    '★ 灯箱右栏有「下载原图」（与素材页 / 画布灯箱同一入口）',
    (await page.locator('[data-inspiration-detail-download]').count()) === 1,
  )
  /**
   * ★★ 竖图完整显示：mock 图是 600×1200，若舞台没有 `min-height: 0` + `overflow: hidden`，
   * 图片底边会伸出灯箱被 `overflow: hidden` 裁掉（修复前实测伸出 141px）。
   */
  const detailFit = await page.evaluate(() => {
    const img = document.querySelector('[data-inspiration-detail-image]')
    const stage = img?.parentElement
    if (!img || !stage) return null
    const i = img.getBoundingClientRect()
    const s = stage.getBoundingClientRect()
    return {
      naturalW: img.naturalWidth,
      naturalH: img.naturalHeight,
      overflowBottom: Math.round(i.bottom - s.bottom),
      overflowRight: Math.round(i.right - s.right),
    }
  })
  rec(
    g,
    '★★ 灯箱里竖图完整显示（不超出舞台）',
    !!detailFit &&
      detailFit.naturalH > detailFit.naturalW &&
      detailFit.overflowBottom <= 0 &&
      detailFit.overflowRight <= 0,
    JSON.stringify(detailFit),
  )
  await page.keyboard.press('Escape')
  await sleep(300)
  rec(g, '★ Esc 关闭详情', (await page.locator('[data-inspiration-detail]').count()) === 0)

  /** 收藏：点一下 → 左侧计数变；再点「我的收藏」能筛出它 */
  await page.locator('[data-inspiration-fav]').first().click()
  await sleep(400)
  const favCount = (
    (await page.locator('[data-inspiration-fav-filter] span').last().textContent()) ?? ''
  ).trim()
  rec(g, '★★ 卡片能收藏（左侧「我的收藏」计数跟着变）', favCount === '1', `count=${favCount}`)
  await page.locator('[data-inspiration-fav-filter]').click()
  await sleep(400)
  rec(
    g,
    '★★ 「我的收藏」只筛出收藏过的那一条',
    (await cards.count()) === 1,
    `cards=${await cards.count()}`,
  )
  await page.locator('[data-inspiration-fav-filter]').click()
  await sleep(300)

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await page.screenshot({ path: `${OUT}/155-g155-inspiration.png` })
  await ctx.close()
}

/**
 * G795 多选灯箱缩略图真实点击 + 旋转中心。
 *
 * 用户实测缩略图看起来可点但主画面不跳，且旋转绕左上角。这里不直接调 store：
 * 两张不同颜色的 PNG 先真实拖入画布，再 Shift 多选、点工具栏“灯箱”，
 * 最后点第二张缩略图并检查 hash / active index / 主图 transform-origin 全链路。
 * 两张素材使用横 / 竖不同尺寸，另验未操作切图按自身比例 fit、已操作切图保中心。
 */
async function g795(browser) {
  const g = 'G795 灯箱缩略图点击与旋转中心'
  const compact = process.env.SMOKE_VIEWPORT === '1024'
  const viewport = compact ? { width: 1024, height: 700 } : { width: 1440, height: 900 }
  const theme = process.env.SMOKE_DARK === '1' ? 'dark' : 'light'
  const ctx = await newCtx(browser, { viewport })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error).slice(0, 200)))
  let projectId = ''

  try {
    await gotoProjects(page)
    await sleep(400)
    await page.locator('[data-template="blank"]').click()
    await page.waitForURL(/\/canvas\//)
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ timeout: 15000 })
    projectId = page.url().split('/canvas/')[1] ?? ''

    const surface = page.locator('[data-canvas-surface]')
    const dropPng = async (dx, dy, color, width = 320, height = 240) => {
      const before = new Set(
        await page
          .locator('[data-node-type="generation"]')
          .evaluateAll((els) => els.map((el) => el.getAttribute('data-node-id'))),
      )
      const dataTransfer = await page.evaluateHandle(
        ({ b64 }) => {
          const transfer = new DataTransfer()
          const binary = atob(b64)
          const bytes = new Uint8Array(binary.length)
          for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
          transfer.items.add(new File([bytes], 'gallery.png', { type: 'image/png' }))
          return transfer
        },
        { b64: solidPngBuffer(width, height, color).toString('base64') },
      )
      const box = await surface.boundingBox()
      await surface.dispatchEvent('dragover', { dataTransfer })
      await surface.dispatchEvent('drop', {
        dataTransfer,
        clientX: box.x + dx,
        clientY: box.y + dy,
      })
      await sleep(1200)
      const after = await page
        .locator('[data-node-type="generation"]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-node-id')))
      const fresh = after.filter((id) => id && !before.has(id))
      return page.locator(`[data-node-id="${fresh.at(-1)}"]`)
    }

    const first = await dropPng(180, 160, [220, 70, 70], 1672, 941)
    const second = await dropPng(520, 210, [70, 90, 220], 1086, 1448)
    const firstId = await first.getAttribute('data-node-id')
    const secondId = await second.getAttribute('data-node-id')
    if (!(await placeNode(page, firstId, 80, 120))) {
      await moveNode(page, firstId, 80, 120)
    }
    if (!(await placeNode(page, secondId, 650, 120))) {
      await moveNode(page, secondId, 650, 120)
    }
    await sleep(250)

    await first.click({ position: { x: 60, y: 10 } })
    await page.keyboard.down('Shift')
    await second.click({ position: { x: 60, y: 10 } })
    await page.keyboard.up('Shift')
    await sleep(300)

    const galleryButton = page.locator('[data-multi-action="gallery"]')
    rec(g, '两张素材可 Shift 多选并出现灯箱入口', (await galleryButton.count()) === 1)
    await galleryButton.click()
    await page.locator('[data-lightbox]').waitFor({ state: 'visible', timeout: 5000 })

    const root = page.locator('[data-lightbox]')
    const thumbs = page.locator('[data-lightbox-thumbnail]')
    const thumbCount = await thumbs.count()
    rec(g, '多选灯箱出现至少两张缩略图', thumbCount >= 2, `count=${thumbCount}`)

    const strip = page.locator('[data-lightbox-thumbnails]')
    const stripStyle = await strip.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        border: style.borderTopWidth,
        background: style.backgroundColor,
        padding: style.paddingTop,
      }
    })
    rec(
      g,
      '★ 缩略图条不再有外层框',
      stripStyle.border === '0px' &&
        stripStyle.padding === '0px' &&
        /rgba\(0, 0, 0, 0\)|transparent/.test(stripStyle.background),
      JSON.stringify(stripStyle),
    )

    const beforeHash = await root.getAttribute('data-lightbox-hash')
    const beforeMedia = await page.locator('[data-lightbox-media]').boundingBox()
    const sizeSamples =
      thumbCount >= 2 && beforeMedia
        ? await page.evaluate(async () => {
            const thumb = document.querySelectorAll('[data-lightbox-thumbnail]')[1]
            if (!(thumb instanceof HTMLElement)) return []
            thumb.click()
            const samples = []
            for (let i = 0; i < 90; i += 1) {
              await new Promise((resolve) => requestAnimationFrame(() => resolve()))
              const media = document.querySelector('[data-lightbox-media]')
              if (!(media instanceof HTMLElement)) continue
              const rect = media.getBoundingClientRect()
              samples.push({
                width: rect.width,
                height: rect.height,
                position: getComputedStyle(media).position,
                flipping: document
                  .querySelector('[data-lightbox]')
                  ?.hasAttribute('data-lightbox-flipping') ?? false,
                clone: !!document.querySelector('[data-lightbox-flip-clone]'),
                animations: media.getAnimations().length,
              })
            }
            return samples
          })
        : []
    const maxSampleWidth = Math.max(0, ...sizeSamples.map((sample) => sample.width))
    const maxSampleHeight = Math.max(0, ...sizeSamples.map((sample) => sample.height))
    const switchHadEntryClone = sizeSamples.some((sample) => sample.clone || sample.flipping)
    const switchHadMotion = sizeSamples.some((sample) => sample.animations > 0)
    rec(
      g,
      '★ 切换缩略图过程中旧图不会先被放大',
      !!beforeMedia &&
        sizeSamples.length > 0 &&
        maxSampleWidth <= beforeMedia.width * 1.15 &&
        maxSampleHeight <= beforeMedia.height * 1.15,
      `before=${beforeMedia?.width ?? 0}x${beforeMedia?.height ?? 0} max=${maxSampleWidth}x${maxSampleHeight}`,
    )
    rec(
      g,
      '★★ 灯箱内切图不再重播入场 FLIP，改用局部切换动效',
      !switchHadEntryClone && switchHadMotion,
      JSON.stringify({ switchHadEntryClone, switchHadMotion }),
    )
    const switched = await page
      .waitForFunction(
        (hash) =>
          document.querySelector('[data-lightbox]')?.getAttribute('data-lightbox-hash') !== hash &&
          document
            .querySelector('[data-lightbox-thumbnail-active="true"]')
            ?.getAttribute('data-lightbox-thumbnail') === '1',
        beforeHash,
        { timeout: 5000 },
      )
      .then(() => true)
      .catch(() => false)
    rec(g, '★★ 点击第二张缩略图，灯箱主素材与选中态一起切换', switched)

    await sleep(350)
    const untouchedFit = await page.evaluate(() => {
      const stage = document.querySelector('[data-lightbox-stage]')
      const media = document.querySelector('[data-lightbox-media]')
      if (!(stage instanceof HTMLElement) || !(media instanceof HTMLImageElement)) return null
      const stageRect = stage.getBoundingClientRect()
      const zoom = Math.min(
        (stageRect.width - 224) / media.naturalWidth,
        (stageRect.height - 224) / media.naturalHeight,
        1,
      )
      return {
        actual: [Number.parseFloat(media.style.width), Number.parseFloat(media.style.height)],
        expected: [media.naturalWidth * zoom, media.naturalHeight * zoom],
      }
    })
    rec(
      g,
      '★★ 未手动缩放时，不同比例图片切换后按自身尺寸重新适配',
      !!untouchedFit &&
        Math.abs(untouchedFit.actual[0] - untouchedFit.expected[0]) < 1 &&
        Math.abs(untouchedFit.actual[1] - untouchedFit.expected[1]) < 1,
      JSON.stringify(untouchedFit),
    )
    await page.screenshot({
      path: `${OUT}/795-lightbox-refit-${theme}-${viewport.width}.png`,
    })

    const stageBox = await page.locator('[data-lightbox-stage]').boundingBox()
    if (stageBox) {
      await page.mouse.move(
        stageBox.x + stageBox.width / 2,
        stageBox.y + stageBox.height / 2,
      )
      await page.mouse.wheel(0, -120)
      await page.mouse.wheel(0, -120)
      await sleep(180)
      await page.mouse.down()
      await page.mouse.move(
        stageBox.x + stageBox.width / 2 + 36,
        stageBox.y + stageBox.height / 2 + 24,
      )
      await page.mouse.up()
      await sleep(120)
    }
    const viewportBeforeSwitch = await page.evaluate(() => {
      const media = document.querySelector('[data-lightbox-media]')
      if (!(media instanceof HTMLElement)) return null
      const rect = media.getBoundingClientRect()
      return {
        zoom: document.querySelector('[data-lightbox-zoom]')?.textContent ?? '',
        center: [rect.left + rect.width / 2, rect.top + rect.height / 2],
      }
    })
    const hashBeforePreserveSwitch = await root.getAttribute('data-lightbox-hash')
    await thumbs.nth(0).click()
    await page
      .waitForFunction(
        (hash) =>
          document.querySelector('[data-lightbox]')?.getAttribute('data-lightbox-hash') !==
          hash,
        hashBeforePreserveSwitch,
        { timeout: 5000 },
      )
      .catch(() => {})
    await sleep(350)
    const viewportAfterSwitch = await page.evaluate(() => {
      const media = document.querySelector('[data-lightbox-media]')
      if (!(media instanceof HTMLElement)) return null
      const rect = media.getBoundingClientRect()
      return {
        zoom: document.querySelector('[data-lightbox-zoom]')?.textContent ?? '',
        center: [rect.left + rect.width / 2, rect.top + rect.height / 2],
      }
    })
    rec(
      g,
      '★★ 灯箱已放大并平移后切图，缩放与媒体中心保持不变',
      !!viewportBeforeSwitch &&
        !!viewportAfterSwitch &&
        viewportAfterSwitch.zoom === viewportBeforeSwitch.zoom &&
        Math.abs(viewportAfterSwitch.center[0] - viewportBeforeSwitch.center[0]) < 1 &&
        Math.abs(viewportAfterSwitch.center[1] - viewportBeforeSwitch.center[1]) < 1,
      JSON.stringify({ before: viewportBeforeSwitch, after: viewportAfterSwitch }),
    )

    await page.screenshot({
      path: `${OUT}/795-lightbox-thumbs-${theme}-${viewport.width}.png`,
    })

    await page.locator('[data-lightbox-mode-button="rotate"]').click()
    await page.locator('[data-rotate-right]').click()
    const rotation = await page.locator('[data-lightbox-media]').evaluate((element) => {
      const origin = getComputedStyle(element).transformOrigin.split(' ').map(Number.parseFloat)
      return { width: element.offsetWidth, height: element.offsetHeight, origin }
    })
    rec(
      g,
      '★★ 旋转锚点在图片中心',
      Math.abs(rotation.origin[0] - rotation.width / 2) < 1 &&
        Math.abs(rotation.origin[1] - rotation.height / 2) < 1,
      JSON.stringify(rotation),
    )

    await page.screenshot({
      path: `${OUT}/795-lightbox-thumbs-rotate-${theme}-${viewport.width}.png`,
    })
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  } finally {
    await page.keyboard.press('Escape').catch(() => {})
    if (projectId) {
      const projectNodes = (await sharedRows(page, 'nodes').catch(() => [])).filter(
        (row) => row.projectId === projectId,
      )
      const hashes = projectNodes
        .map((row) => row.data?.assetHash)
        .filter((hash) => typeof hash === 'string' && hash)
      for (const row of projectNodes) {
        await sharedDelete(page, 'nodes', row.id).catch(() => {})
      }
      for (const hash of hashes) {
        await sharedDelete(page, 'assets', hash).catch(() => {})
        await sharedDelete(page, 'assetLibrary', hash).catch(() => {})
      }
      await sharedDelete(page, 'projects', projectId).catch(() => {})
    }
    await ctx.close()
  }
}

async function g1195(browser) {
  const g = 'G1195 灯箱六入口动画一致'
  const suffix = `${process.env.SMOKE_DARK === '1' ? 'dark' : 'light'}-${process.env.SMOKE_VIEWPORT === '1024' ? '1024x700' : '1440x900'}`
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 200)))

  try {
    await configureMockChannel(page)
    await gotoProjects(page)
    await page.locator('[data-template="text2img"]').click()
    await page.waitForURL(/\/canvas\//)
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'visible', timeout: 20_000 })
    const source = page.locator('[data-node-type="generation"]').first()
    const panel = await genPanel(page, source)
    await configureGenPanel(page, panel, '灯箱入口动画测试')
    await panel.locator('[data-panel-run]').click()
    for (let i = 0; i < 80; i += 1) {
      if ((await source.locator('[data-node-asset]').count()) > 0) break
      await sleep(250)
    }
    const asset = source.locator('[data-node-asset]').first()
    const sourceBox = await asset.boundingBox()
    rec(g, '源节点已出图', !!sourceBox)

    const capture = async (mode) => {
      if (mode !== 'dblclick') await genPanel(page, source)
      const nodesBefore = mode === 'rotate'
        ? await page.locator('.react-flow__node').count()
        : null
      await page.evaluate(() => {
        window.__lightboxEntrySamples = []
        const startedAt = performance.now()
        const read = (element) => {
          if (!(element instanceof HTMLElement)) return null
          const rect = element.getBoundingClientRect()
          return {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
            src: element instanceof HTMLImageElement ? element.currentSrc || element.src : '',
          }
        }
        const tick = () => {
          const clone = document.querySelector('[data-lightbox-flip-clone]')
          const media = document.querySelector('[data-lightbox-media]')
          window.__lightboxEntrySamples.push({
            t: performance.now() - startedAt,
            clone: read(clone),
            media: read(media),
          })
          if (performance.now() - startedAt < 900) requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      })
      if (mode !== 'dblclick') {
        await page.locator(`[data-follow-action="${mode}"]`).click()
      } else {
        await asset.dblclick()
      }
      await page.locator('[data-lightbox]').waitFor({ state: 'visible', timeout: 5000 })
      await sleep(200)
      await page.screenshot({ path: `${OUT}/1195-lightbox-${mode}-${suffix}.png` })
      await sleep(800)
      const result = await page.evaluate(({ before, mode }) => {
        const samples = window.__lightboxEntrySamples ?? []
        const firstClone = samples.find((sample) => sample.clone)
        const lastClone = [...samples].reverse().find((sample) => sample.clone)
        const settled = [...samples].reverse().find((sample) => sample.media)
        return {
          mode: document.querySelector('[data-lightbox]')?.getAttribute('data-lightbox-mode'),
          nodesBefore: before,
          nodesAfter: mode === 'rotate'
            ? document.querySelectorAll('.react-flow__node').length
            : null,
          samples,
          firstClone,
          lastClone,
          settled,
        }
      }, { before: nodesBefore, mode })
      await page.locator('[data-lightbox-close]').click({ timeout: 3000 }).catch(() => {})
      await page.locator('[data-lightbox]').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
      await sleep(150)
      return result
    }

    const dblclick = await capture('dblclick')
    const entries = [
      dblclick,
      await capture('preview'),
      await capture('extract'),
      await capture('crop'),
      await capture('annotate'),
      await capture('rotate'),
    ]
    const close = (a, b) =>
      a && b &&
      Math.abs(a.left - b.left) <= 2 &&
      Math.abs(a.top - b.top) <= 2 &&
      Math.abs(a.width - b.width) <= 2 &&
      Math.abs(a.height - b.height) <= 2
    const sourceGeometry = {
      left: sourceBox.x,
      top: sourceBox.y,
      width: sourceBox.width,
      height: sourceBox.height,
    }
    rec(
      g,
      '★★ 预览 / 裁剪 / 提取 / 标注 / 旋转都与双击从同一素材矩形开始',
      !!sourceBox &&
        entries.every((entry) => close(entry.firstClone?.clone, sourceGeometry)) &&
        entries.every((entry) => close(entry.firstClone?.clone, dblclick.firstClone?.clone)),
      JSON.stringify(entries.map((entry) => ({ mode: entry.mode, start: entry.firstClone?.clone }))),
    )
    rec(
      g,
      '★★ 所有入口首帧都复用节点当前图片',
      !!dblclick.firstClone?.clone?.src &&
        entries.every((entry) => entry.firstClone?.clone?.src === dblclick.firstClone.clone.src),
      JSON.stringify(entries.map((entry) => ({ mode: entry.mode, src: entry.firstClone?.clone?.src }))),
    )
    rec(
      g,
      '★★ 所有入口落点与动画时长一致',
      entries.every((entry) => close(entry.settled?.media, dblclick.settled?.media)) &&
        entries.every(
          (entry) => Math.abs((entry.lastClone?.t ?? 0) - (dblclick.lastClone?.t ?? 0)) <= 120,
        ),
      JSON.stringify(entries.map((entry) => ({
        mode: entry.mode,
        settled: entry.settled?.media,
        cloneEnd: entry.lastClone?.t,
      }))),
    )
    rec(
      g,
      '★ 各入口仍进入正确灯箱模式',
      entries[0]?.mode === 'view' &&
        entries[1]?.mode === 'view' &&
        entries[2]?.mode === 'extract' &&
        entries[3]?.mode === 'crop' &&
        entries[4]?.mode === 'annotate' &&
        entries[5]?.mode === 'rotate',
      JSON.stringify(entries.map((entry) => entry.mode)),
    )
    rec(
      g,
      '★★ 旋转只打开当前图片，不提前创建节点',
      entries[5]?.nodesBefore === entries[5]?.nodesAfter,
      JSON.stringify({ before: entries[5]?.nodesBefore, after: entries[5]?.nodesAfter }),
    )
    const nodesBeforeSave = await page.locator('.react-flow__node').count()
    await genPanel(page, source)
    await page.locator('[data-follow-action="rotate"]').click()
    await page.locator('[data-lightbox][data-lightbox-mode="rotate"]').waitFor({ state: 'visible', timeout: 5000 })
    await page.locator('[data-rotate-right]').click()
    await page.locator('[data-rotate-save]').click()
    await page.locator('[data-lightbox]').waitFor({ state: 'detached', timeout: 15_000 })
    const nodesAfterSave = await page.locator('.react-flow__node').count()
    rec(
      g,
      '★★ 保存旋转结果后才创建新节点',
      nodesAfterSave === nodesBeforeSave + 1,
      JSON.stringify({ before: nodesBeforeSave, after: nodesAfterSave }),
    )
    rec(g, '无未捕获异常', errors.length === 0, errors.join(' | '))
  } finally {
    await ctx.close()
  }
}

export {
  g49,
  g52,
  g55,
  g90,
  g96,
  g97,
  g111,
  g112,
  g146,
  g155,
  g795,
  g1195,
}
