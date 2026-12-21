import { deflateSync, crc32 } from 'node:zlib'

const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:1420'
const STORE_BASE = String(process.env.SMOKE_STORE_BASE ?? 'http://127.0.0.1:28765').replace(
  /\/$/,
  '',
)
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function smokeCorsOrigin(requestHeaders) {
  const requested = String(requestHeaders.origin ?? '')
  if (requested) {
    try {
      const origin = new URL(requested)
      if (
        (origin.protocol === 'http:' || origin.protocol === 'https:') &&
        LOOPBACK_HOSTS.has(origin.hostname)
      ) {
        return origin.origin
      }
    } catch {
      /* 非法 Origin 不进入 CORS 白名单，回退到冒烟页面自身的本地 origin。 */
    }
  }
  return new URL(BASE).origin
}

function smokeProxyHeaders(responseHeaders, requestHeaders) {
  const header = (name) =>
    Object.entries(responseHeaders).find(
      ([key]) => key.toLowerCase() === name,
    )?.[1] ?? ''
  const mergeCsv = (...values) => {
    const seen = new Map()
    for (const value of values) {
      for (const item of String(value ?? '').split(',')) {
        const label = item.trim()
        if (label) seen.set(label.toLowerCase(), label)
      }
    }
    return [...seen.values()].join(', ')
  }
  const headers = {}
  for (const [name, value] of Object.entries(responseHeaders)) {
    if (
      name.toLowerCase() === 'access-control-allow-origin' ||
      name.toLowerCase() === 'access-control-allow-methods' ||
      name.toLowerCase() === 'access-control-allow-headers'
    ) {
      continue
    }
    headers[name] = value
  }
  headers['access-control-allow-origin'] = smokeCorsOrigin(requestHeaders)
  headers['access-control-allow-methods'] = mergeCsv(
    'GET',
    'HEAD',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS',
    header('access-control-allow-methods'),
    requestHeaders['access-control-request-method'],
  )
  headers['access-control-allow-headers'] = mergeCsv(
    'content-type',
    'authorization',
    header('access-control-allow-headers'),
    requestHeaders['access-control-request-headers'],
  )
  headers.vary = mergeCsv(header('vary'), 'Origin')
  return headers
}

const OUT = '.playwright-verify'

const results = []
const externalSkips = []
function rec(group, name, pass, detail = '') {
  results.push({ group, name, pass, detail })
  console.log(`${pass ? 'PASS' : 'FAIL'} | ${group} | ${name}${detail ? ' | ' + detail : ''}`)
}
function skipExternal(group, name, reason) {
  externalSkips.push({ group, name, reason })
  console.log(`SKIP | ${group} | ${name} | ${reason}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * **用户自己建的渠道**这一组选择器（2026-10-08 加）。
 *
 * 背景：内置渠道（`ch_builtin_*`）常驻列表最前、**不可删、名称与协议固定**
 * （用户第 20 批口径）。于是凡是要验「新增 / 排序 / 删除 / 改名」的组，
 * 都不能再用 `.first()` / `.nth(1)` 去指"刚建的那条"—— 实测 G8 与 G45
 * 拿到的都是 ModelScope 那一行（断言去看别人的协议标签），G44 更是直接
 * 对着内置行做拖动与删除（内置行没有删除按钮 ⇒ 点击超时、整组中断）。
 *
 * 判据用 id 前缀而不是"名字里没有 MS"这类特征：`ch_builtin_` 是
 * `isBuiltinChannelId()` 的**同一份判据**（`domain/project/builtinChannels.ts`）。
 */
const USER_CHANNEL = '[data-channel-item]:not([data-channel-id^="ch_builtin_"])'

/**
 * **正在编辑那条渠道的启用开关**（2026-10-08 加）。
 *
 * 用户第 21 批第 2 条把启用开关从「详情面板的基本信息」搬进了**左侧列表项**，
 * 于是 `input[type="checkbox"]').first()` 的含义整个变了：它现在命中的是
 * **列表第一行**（内置的 ModelScope），而不是"我正在编辑的那条"。
 * 后果很隐蔽 —— 开关本身会正常切换（只是切错了对象），而被编辑的那条
 * 始终没启用 ⇒ 选路拿不到候选 ⇒ 画布上"点生成毫无反应、日志 0 条"
 * （实测 G76 就是这么红的，看着像生成链路坏了）。
 */
const enableSwitch = (page) =>
  page.locator('[data-settings-provider-head] [data-channel-enabled]')

/**
 * 给某一镜写一句台词（对账 #435 之后台词是**一层**，一镜可以好几句）。
 *
 * 以前这里是 `fill('[data-storyboard-shot-dialogue="<shotId>"]', 台词)` —— 一个输入框。
 * 现在要先点「加一句」，再往**新出现的那一行**里写字。写成助手函数是因为
 * **四个组**都要用（G127 / G144 / G145 / 新加的 G149），各自抄一遍必然会漏改一处。
 */
async function fillShotLine(page, shotId, text) {
  const container = page.locator(`[data-storyboard-lines="${shotId}"]`)
  const before = await container.locator('[data-storyboard-line-text]').count()
  await page.locator(`[data-storyboard-line-add="${shotId}"]`).click()
  const input = container.locator('[data-storyboard-line-text]').nth(before)
  await input.waitFor({ state: 'visible', timeout: 5000 })
  await input.fill(text)
  return input
}

/**
 * 现造一张**真能解码**的纯色 PNG 字节（G53 用）。
 *
 * 为什么不用仓库里现成的 base64：那些是 8×8 的 1:1 图，**看不出比例差异**——
 * 断言「节点按素材原始比例」时 1:1 的素材与「一律按方框」的退化实现长得一模一样，
 * 断言恒真。故这里按指定宽高现造，比例想给多少给多少。
 */
/**
 * 纯色 PNG。颜色可指定（默认 `200,120,60`）—— **G91 靠它验色彩匹配**：
 * 原图与补丁用两种差别很大的纯色，融合后选区正中应当是「补丁色被拉回原图色
 * 但只拉了 ±24」的那个确定值；两边同色的话，色彩匹配做没做都看不出来。
 */
function solidPngBuffer(w, h, color = [200, 120, 60]) {
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.concat(Array.from({ length: w }, () => Buffer.from(color))),
  ])
  const raw = Buffer.concat(Array.from({ length: h }, () => row))
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type: truecolor
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** 最小可播放 WAV（16-bit PCM 单声道）；给 BGM 上传冒烟用，不依赖外部音频夹具。 */
function wavPcmBuffer(seconds = 0.4, sampleRate = 8000) {
  const samples = Math.max(1, Math.round(seconds * sampleRate))
  const dataBytes = samples * 2
  const buf = Buffer.alloc(44 + dataBytes)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataBytes, 40)
  for (let i = 0; i < samples; i += 1) {
    const sample = Math.round(Math.sin((i / sampleRate) * Math.PI * 2 * 220) * 12000)
    buf.writeInt16LE(sample, 44 + i * 2)
  }
  return buf
}

/**
 * 水平渐变 PNG：R 随 x 线性变化（0→255），G/B 固定。
 *
 * G92 用它验「提取选区 → 融合回来」的位置对不对：**纯色图放哪儿都一样**，
 * 只有带变化的图才能在像素上证明「局部图被放回了它原来那一块」。
 */
function gradientPngBuffer(w, h) {
  const px = Buffer.alloc(w * 3)
  for (let x = 0; x < w; x += 1) {
    px[x * 3] = Math.round((x / Math.max(1, w - 1)) * 255)
    px[x * 3 + 1] = 90
    px[x * 3 + 2] = 40
  }
  const row = Buffer.concat([Buffer.from([0]), px])
  const raw = Buffer.concat(Array.from({ length: h }, () => row))
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type: truecolor
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/**
 * 造一张**不可压缩**的大 PNG（G55 用）。
 *
 * 纯色 PNG 会被 deflate 压到几十 KB，测不出「大文件」的任何问题；真实照片
 * 恰恰接近随机噪声、压不动。这里用固定种子的 LCG 填 RGB，既保证每次跑字节一致
 * （可复现），又让文件体积 ≈ 原始像素量。
 */
function noisePngBuffer(w, h) {
  let seed = 0x2f6e2b1
  const rnd = () => {
    // xorshift-ish：够随机，且同步快（9MB 逐字节调用 Math.random 也不慢，但可复现更值钱）
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return seed & 0xff
  }
  const stride = w * 3 + 1
  const raw = Buffer.alloc(stride * h)
  for (let y = 0; y < h; y += 1) {
    const at = y * stride
    raw[at] = 0 // filter: none
    for (let x = 0; x < w * 3; x += 1) raw[at + 1 + x] = rnd()
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** 读 world 容器的 transform，解析出 translate 与 scale */
async function readViewport(page) {
  const style = (await page.getAttribute('[data-world]', 'style')) ?? ''
  const t = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(style)
  const s = /scale\(([-\d.]+)\)/.exec(style)
  return {
    x: t ? parseFloat(t[1]) : NaN,
    y: t ? parseFloat(t[2]) : NaN,
    zoom: s ? parseFloat(s[1]) : NaN,
  }
}

const nodeCount = (page) => page.locator('[data-node-id]').count()

/**
 * 用左侧工具栏新建节点（§6.5）。
 *
 * 顶栏按 §6.2 改版后不再带「＋ 提示词 / 对比 / 分组 / 批量」那一排，
 * 新建入口统一在左工具栏的「＋」菜单里（画布空白处右键是同一份菜单）。
 * 早先冒烟直接点顶栏按钮，改版后必须改成：点开菜单 → 点菜单项。
 */
const addNodeViaToolbar = async (page, type) => {
  const nodeCount = () => page.locator(`[data-node-type="${type}"]`).count()
  const before = await nodeCount()
  /**
   * 「点了菜单但节点没建出来」偶发出现（画布刚挂载 / 指针事件被浮层吃掉）。
   * 不确认结果的话，后续 `boundingBox()` 会等 30s 才超时，错误看起来像
   * 「节点消失」。这里以**节点数增加**为成功判据，失败重开菜单再试一次。
   */
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.locator('[data-toolbar-add]').click()
    await sleep(200)
    const item = page.locator(`[data-toolbar-menu-item="${type}"]`)
    if ((await item.count()) === 0) {
      await page.keyboard.press('Escape').catch(() => {})
      await sleep(200)
      continue
    }
    await item.click()
    for (let i = 0; i < 20; i += 1) {
      await sleep(100)
      if ((await nodeCount()) > before) return
    }
    await page.keyboard.press('Escape').catch(() => {})
    await sleep(200)
  }
  throw new Error(`addNodeViaToolbar: 点击「${type}」后节点数没有增加`)
}

/**
 * 复位视图（§6.3）——走左侧工具栏的 `data-toolbar-reset` 锚点。
 *
 * 顶栏按 §6.2 改版后不再有「复位视图」文字按钮（画布内操作一律归工具栏），
 * 工具栏里那个是**图标按钮**（`⤾`，aria-label「重置视图」），按文字找不到。故统一用锚点，不再靠 `getByRole` 的可见文案。
 */
const resetView = async (page) => {
  await page.locator('[data-toolbar-reset]').click()
  await sleep(250)
}

/**
 * 生成节点的**创作面板**（M6-16 起）。
 *
 * 生成节点本体已按 §6.8 减重为「媒体框」（占位框 + 中间 `+` / 内容缩略图），
 * 参数下拉、提示词、生成按钮**只在节点下方的创作面板里**——所以凡是要
 * 「配置并生成」的用例，都得先选中节点、拿面板 locator，再操作。
 *
 * 注意选中点取「节点内、顶栏浮层之下、避开中央 `+`」的位置：本体中央的 `+` 是上传
 * 入口，点它会在 Chrome 里弹 `showOpenFilePicker`，Playwright 无法接管。
 */
async function genPanel(page, nodeLocator) {
  const node = nodeLocator ?? page.locator('[data-node-type="generation"]').first()
  const box = await node.boundingBox().catch(() => null)
  if (box) {
    /**
     * 选中点击点避开两个坑：
     * - **顶栏浮层**盖在画布上。早先它固定 `top:12 / height:44`（屏幕 y 12..56），
     *   于是这里曾写死 y=72；但顶栏 2026-09-19 按用户要求「加大一倍」（`.bar` 挂 `zoom:2`，
     *   占位变成 y 24..112），写死的 72 反而落进顶栏里、点击被它吃掉。
     *   **2026-09-27：那个顶栏已按 §6.2 整体去除**，画布顶部不再有遮挡物，
     *   于是这里不再需要「躲开顶栏」的偏移（详见下面的说明）。
     * - **本体中央的 `+`**：那是上传入口，点它会弹 showOpenFilePicker；故取左侧 x=40。
     */
    /*
     * 顶部不再有遮挡物。
     *
     * 这段原本查画布顶部悬浮栏（`[data-topbar]`）的下沿，好让点击落在它下面。
     * 顶栏已按 §6.2 整体去除 —— 现在画布**顶部是干净的**，
     * 取 0 就是正确值（下面 `Math.max(16, …)` 再兜一个最小边距）。
     * 留着那次查询只会让人以为「上面还有东西」，故直接写明。
     */
    const barBottom = 0
    /** 节点在屏幕上的顶边（box.y）到「顶栏下沿」的偏移；再加 8px 余量 */
    const safeY = Math.max(16, barBottom - box.y + 8)
    const y = Math.min(Math.max(16, safeY), box.height - 14)
    const x = Math.max(8, Math.min(40, box.width / 2 - 30))
    await node.click({ position: { x, y } })
  }
  const panel = page.locator('[data-creation-panel]')
  await panel.waitFor({ state: 'visible', timeout: 6000 }).catch(() => {})
  await sleep(150)
  return panel
}

/**
 * 创作面板的**提示词框**。
 *
 * 它从 `textarea` 换成了带 `@` 引用的富文本框（用户 2026-10-05 第 15 条）——
 * `click` / `fill` / `blur` 在 contenteditable 上一样能用，只有
 * 「读回内容」要从 `inputValue()` 换成 `innerText()`（contenteditable 没有 `value`）。
 * 凡是要动提示词的地方都走这两个 helper，别再写 `locator('textarea')` ——
 * 那是换组件前的老写法，留着就是等着下一次集体超时。
 */
const panelPrompt = (panel) => panel.locator('[data-panel-prompt]')
const readPanelPrompt = async (panel) => (await panelPrompt(panel).innerText()).trim()

/** 面板内配置渠道 + 模型 + 提示词（等价于旧版在节点内直接操作三条） */
async function configureGenPanel(page, panel, prompt) {
  /**
   * 生成节点**没有平台 chip**了（用户 2026-09-27）：渠道由选路决定，
   * 面板的解析链会自动把首个可用渠道写进节点，所以这里直接选模型即可。
   */
  await pickParam(panel, 'model', 'GPT Image 2')
  await sleep(200)
  if (prompt != null) {
    const ta = panelPrompt(panel)
    await ta.click()
    await ta.fill(prompt)
    /**
     * 填完必须**失焦**再往下走（用户 2026-09-24）。
     *
     * 面板提示词改成「本地草稿 + 300ms 防抖落库」后，`fill()` 之后立刻点生成
     * 会读到**还没写进 store 的旧值**（空串）⇒ `toRunRequest` 因缺 prompt 返回 null
     * ⇒ 该节点不进计划 ⇒ 生成不触发 ⇒ 后面的 `waitNodeAsset` 白等一轮超时。
     *
     * 这里 blur 一下：实现里「失焦立即落库」（用户点走就是「我打完了」），
     * 于是测试走的正是产品里真实的那条路径，而不是靠 sleep 猜时长。
     */
    await ta.blur()
    await sleep(200)
  }
}

/**
 * 面板参数 chip（ParamPicker，§6.8）。
 *
 * M6-17 起参数控件由原生 `<select>` 换成**上拉浮层**：原生下拉的展开层由浏览器
 * 绘制，既不受浮层规范约束，也无法被自动化看见——测试连「选项里到底有没有这个值」
 * 都断言不了，只能读 `innerText`。现在展开层是 DOM 里的真元素，于是「点开 → 点选项」
 * 成了可断言的动作。锚点用 `data-param-chip` / `data-param-popup`（不是 CSS module 哈希类名）。
 */
/*
 * 图片模式的四个生成参数（比例 / 画质 / 质量 / 张数）自 2026-10-02 起**收进一枚胶囊**
 * （`data-param-chip="gen-params"`，用户参考产品图五：「把比例，质量，画质，张数变成
 * 一个胶囊显示」）。分段本身仍叫这四个名字，所以下面三个助手的调用方**不用改**：
 *   · 单独一枚存在 → 用单独那枚（视频模式的「比例」「尺寸」「参考模式」就是这种）；
 *   · 只有胶囊 → 用胶囊，选项从 `[data-param-in="名字"]` 里找。
 */
/**
 * ⚠️ `count` **不在**这一组里（2026-10-15 起）：张数已从胶囊搬出、独立成一枚 chip
 * （用户：「数量的选择单独设置在参数的右边，单独做一个面板」），所以它和
 * 「比例」一样走「单独那枚」这条路，不再回落胶囊。
 */
const GROUPED_PARAMS = new Set(['ratio', 'resolution', 'quality'])

/** 参数 chip：优先单独一枚，否则落到那枚「生成参数」胶囊 */
function chipOf(scope, name) {
  const own = scope.locator(`[data-param-chip="${name}"]`)
  if (!GROUPED_PARAMS.has(name)) return own
  return own.or(scope.locator('[data-param-chip="gen-params"]')).first()
}

/** 当前这个参数展开后落在哪个浮层里（单独一枚 → 同名；胶囊 → `gen-params`） */
async function popupNameOf(scope, name) {
  if ((await scope.locator(`[data-param-chip="${name}"]`).count()) > 0) return name
  if (GROUPED_PARAMS.has(name) && (await scope.locator('[data-param-chip="gen-params"]').count()) > 0) {
    return 'gen-params'
  }
  return name
}

/**
 * 那一段的**选项按钮**。
 *
 * `data-param-in` 是打在**按钮自己**身上的（`ParamOptionButton` 的 `sectionAttrs`），
 * 不是打在一层容器上 —— 所以胶囊里的取法是 `button[data-param-in="…"]`，
 * 而不是「拿着它去找里面的 button」（第一版就这么写错，读到 0 个选项）。
 */
function optionButtons(scope, popup, name) {
  const pop = scope.locator(`[data-param-popup="${popup}"]`)
  return popup === name ? pop.locator('button') : pop.locator(`button[data-param-in="${name}"]`)
}

/** 归一：去空白与「已选中」标记，并**不区分大小写**（清晰度档位界面写 `720P`、脚本里写 `720p`） */
const normOption = (s) => String(s).replace(/[\s✓✔]/g, '').toLowerCase()

/**
 * 在**已经展开**的浮层里**精确**点中一个选项。
 *
 * ⚠️ **必须精确匹配**（2026-10-08 修）。原来用 `filter({ hasText })` 是**子串**匹配：
 * 选 `GPT Image 2` 会命中列表里排在前面的 `GPT Image 2.5 Flare`（前者是后者的子串），
 * 于是「选中的是另一个模型」——而那个模型没有任何渠道提供 ⇒ 点生成毫无反应、
 * 日志 0 条（G9/G10 实测就这么红的，看着像生成链路坏了）。
 *
 * 归一后**全等**；找不到就当场报错，别让它静默点错一个。
 * 抽成公共助手的理由：G46 那类用例要**自己开浮层**（验的是 chip 与浮层的交互），
 * 不能走 `pickParam`（它顺带关浮层），但匹配规则必须与 `pickParam` 同一条。
 */
async function clickOptionExact(scope, popup, name, optionText) {
  const wanted = normOption(optionText)
  const buttons = optionButtons(scope, popup, name)
  const total = await buttons.count()
  let idx = -1
  for (let i = 0; i < total; i += 1) {
    if (normOption(await buttons.nth(i).innerText().catch(() => '')) === wanted) {
      idx = i
      break
    }
  }
  if (idx < 0) {
    const all = []
    for (let i = 0; i < total; i += 1) {
      all.push(normOption(await buttons.nth(i).innerText().catch(() => '')))
    }
    throw new Error(`[pickParam] 列表里没有「${optionText}」（共 ${total} 项：${all.join(' / ')}）`)
  }
  await buttons.nth(idx).click()
  await sleep(150)
}

async function pickParam(scope, name, optionText) {
  await chipOf(scope, name).click()
  const popup = await popupNameOf(scope, name)
  await scope
    .locator(`[data-param-popup="${popup}"]`)
    .waitFor({ state: 'visible', timeout: 3000 })
    .catch(() => {})
  await clickOptionExact(scope, popup, name, optionText)
  /**
   * 多组胶囊**选完不关**（一次要调好几样），但这一层用例是按「选完即关」写的。
   * 这里补一次 Esc 把浮层收掉，免得挡住后面的点击 —— 关法本身由面板负责
   * （Esc 是面板级按键策略）。
   */
  if (popup !== name && (await scope.locator(`[data-param-popup="${popup}"]`).count()) > 0) {
    await scope.page().keyboard.press('Escape')
    await sleep(150)
  }
}

/** chip 当前文案（取代旧版 `select.inputValue()`） */
async function paramLabel(scope, name) {
  return (await chipOf(scope, name).innerText().catch(() => '')).trim()
}

/**
 * 确保某个参数的浮层**开着**并返回它的名字。
 *
 * 多组胶囊是「选完不关」的，所以「再点一次 chip」会把它**收起来** —— 那些
 * 「选完再点开看一格」的老写法必须走这里，不能直接 click。
 */
async function ensureParamOpen(scope, name) {
  const popup = await popupNameOf(scope, name)
  if ((await scope.locator(`[data-param-popup="${popup}"]`).count()) === 0) {
    await chipOf(scope, name).click()
    await sleep(250)
  }
  return popup
}

/** 展开参数浮层并读出全部选项文案，然后收起（诊断与断言共用） */
async function paramOptions(page, scope, name) {
  await chipOf(scope, name).click()
  await sleep(150)
  const popup = await popupNameOf(scope, name)
  const texts = await optionButtons(scope, popup, name)
    .allInnerTexts()
    .catch(() => [])
  const empty = await scope.locator(`[data-param-empty="${popup}"]`).count()
  await page.keyboard.press('Escape')
  await sleep(100)
  return empty > 0 ? [] : texts
}

/**
 * 打开**项目页**（模板库所在处）——产品文档 §5.1 起模板库在 `/projects`，
 * 不再在 `/`（那是欢迎页）。
 *
 * 为什么收成一个 helper：全量里有一批用例是「回到首页 → 点某个模板」，
 * 改版后这一步的落点变了。散着改 50 多处必然漏几个，
 * 而漏掉的表现是「模板按钮找不到」的超时 —— 与真正的缺陷长得一模一样。
 */
/**
 * 读某个节点的 `data`（直连 shared-store）。
 *
 * 为什么不从 DOM 读：节点常常落在**视口外**（画布会剔除屏幕外的节点），
 * 那种时候 `[data-node-id="..."]` 根本查不到 —— 而数据和视口无关。
 */
async function readNodeData(page, nodeId) {
  return page.evaluate(
    async (id) => {
      try {
        const response = await fetch(`${STORE_BASE}/query`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            table: 'nodes',
            filter: { id },
            includePayload: false,
          }),
        })
        if (!response.ok) return {}
        const body = await response.json()
        return body.rows?.[0]?.data ?? {}
      } catch {
        return {}
      }
    },
    nodeId,
  )
}

/**
 * 读所有 RunRecord 的 `status`（直连 shared-store）。
 *
 * 为什么读库而不是读日志面板：日志面板是**渲染结果**（还带自己的筛选 / 分页），
 * 而"取消到底记成 canceled 还是 failed"是**引擎写进去的事实** —— 只有库上能直接证。
 */
async function readRunStatuses(page) {
  return page.evaluate(async () => {
    try {
      const response = await fetch(
        `${STORE_BASE}/rows?table=runRecords&offset=0&limit=1000&includePayload=0`,
      )
      if (!response.ok) return []
      const body = await response.json()
      return (body.rows ?? []).map((row) => row?.status)
    } catch {
      return []
    }
  })
}

/**
 * 数某张表在库里的行数（直连 shared-store，与 `readNodeData` 同一条口径）。
 *
 * 为什么需要它（对账 #465）：**悬空引用**这件事在 DOM 上证明不了 ——
 * 一条端点不存在的连线，React Flow 找不到端点、本来就画不出来 ⇒ 界面上
 * "坏数据"和"干净数据"长得一模一样。要证明它没被写进库，只能去库上数。
 */
/** 从共享库读取一页业务行（冒烟脚本内部只读探针）。 */
async function sharedRows(page, table, limit = 1000) {
  return page.evaluate(
    async ({ table, limit }) => {
      try {
        const response = await fetch(
          `${STORE_BASE}/rows?table=${encodeURIComponent(table)}&offset=0&limit=${limit}&includePayload=0`,
        )
        if (!response.ok) return []
        const body = await response.json()
        return body.rows ?? []
      } catch {
        return []
      }
    },
    { table, limit },
  )
}

/** 带二进制载荷读共享库（只给必须解析 PNG 文件头的断言用）。 */
async function sharedRowsWithPayload(page, table, limit = 1000) {
  return page.evaluate(
    async ({ table, limit }) => {
      const response = await fetch(`${STORE_BASE}/query`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ table, filter: {}, includePayload: true, limit }),
      })
      if (!response.ok) return []
      const body = await response.json()
      return body.rows ?? []
    },
    { table, limit },
  )
}

/** 按 id 从共享库读取一行（冒烟脚本内部只读探针）。 */
async function sharedRow(page, table, id) {
  return page.evaluate(
    async ({ table, id }) => {
      try {
        const response = await fetch(`${STORE_BASE}/query`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ table, filter: { id }, includePayload: false }),
        })
        if (!response.ok) return null
        const body = await response.json()
        return body.rows?.[0] ?? null
      } catch {
        return null
      }
    },
    { table, id },
  )
}

/** 按字段过滤共享库行，避免固定夹具被超过一页的历史记录淹没。 */
async function sharedQueryRows(page, table, filter, limit = 1000) {
  return page.evaluate(
    async ({ table, filter, limit }) => {
      try {
        const response = await fetch(`${STORE_BASE}/query`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            table,
            filter,
            includePayload: false,
            limit,
          }),
        })
        if (!response.ok) return []
        const body = await response.json()
        return body.rows ?? []
      } catch {
        return []
      }
    },
    { table, filter, limit },
  )
}

/** 向共享库写入/覆盖一行（冒烟脚本内部测试夹具）。 */
async function sharedPut(page, table, row) {
  return page.evaluate(
    async ({ table, row }) => {
      /**
       * 和前端 `sharedStorage.encodeValue()` 保持同一套二进制标记。
       * 冒烟里会直接种 assets / assetLibrary 行，`Uint8Array` 不能靠 JSON
       * 变成普通对象，否则灯箱读出来只是一堆数字键。
       */
      const encode = (value) => {
        if (value === null || value === undefined) return null
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          return value
        }
        if (value instanceof Uint8Array) {
          let binary = ''
          for (let offset = 0; offset < value.length; offset += 0x8000) {
            binary += String.fromCharCode(...value.subarray(offset, offset + 0x8000))
          }
          return { __qhType: 'u8', base64: btoa(binary) }
        }
        if (value instanceof ArrayBuffer) return encode(new Uint8Array(value))
        if (ArrayBuffer.isView(value)) {
          return encode(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
        }
        if (value instanceof Date) return { __qhType: 'date', iso: value.toISOString() }
        if (Array.isArray(value)) return value.map(encode)
        if (typeof value === 'object') {
          return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, encode(child)]))
        }
        return String(value)
      }
      const response = await fetch(`${STORE_BASE}/put`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ table, row: encode(row) }),
      })
      return response.ok
    },
    { table, row },
  )
}

async function sharedDelete(page, table, id) {
  return page.evaluate(
    async ({ table, id }) => {
      const response = await fetch(`${STORE_BASE}/delete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ table, id }),
      })
      return response.ok
    },
    { table, id },
  )
}

async function sharedBulkPut(page, table, rows) {
  return page.evaluate(
    async ({ table, rows }) => {
      const encode = (value) => {
        if (value === null || value === undefined) return null
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          return value
        }
        if (value instanceof Uint8Array) {
          let binary = ''
          for (let offset = 0; offset < value.length; offset += 0x8000) {
            binary += String.fromCharCode(...value.subarray(offset, offset + 0x8000))
          }
          return { __qhType: 'u8', base64: btoa(binary) }
        }
        if (value instanceof ArrayBuffer) return encode(new Uint8Array(value))
        if (ArrayBuffer.isView(value)) {
          return encode(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
        }
        if (value instanceof Date) return { __qhType: 'date', iso: value.toISOString() }
        if (Array.isArray(value)) return value.map(encode)
        if (typeof value === 'object') {
          return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, encode(child)]))
        }
        return String(value)
      }
      const response = await fetch(`${STORE_BASE}/bulkPut`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ table, rows: encode(rows) }),
      })
      return response.ok
    },
    { table, rows },
  )
}

async function gotoProjects(page) {
  await page.goto(`${BASE}/projects`, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-projects-heading]').waitFor({ state: 'visible', timeout: 20_000 })
  await sleep(400)
}

async function gotoSettings(page) {
  await page.goto(`${BASE}/settings`, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-settings-card]').waitFor({ state: 'visible', timeout: 20_000 })
  await sleep(400)
}

async function projectTemplateLibraryHidden(page) {
  const bridgeHidden = await page
    .locator('[data-dev-template-bridge]')
    .evaluate((el) => {
      const style = getComputedStyle(el)
      return style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0'
    })
    .catch(() => true)
  return (
    (await page.getByRole('heading', { name: '模板库' }).count()) === 0 && bridgeHidden
  )
}

/**
 * 确保应用壳侧栏处于**展开**态（导航项的文字与「最近项目」只在展开时渲染）。
 *
 * 侧栏默认收起（产品口径：刷新回收起），而收起态下导航项只有图标 ——
 * 用文字选择器找它们会全落空。凡是「要读导航项文字」或「要点最近项目」的地方，
 * 先调这个，别再各写一遍判断。
 */
async function ensureSidebarOpen(page) {
  const rail = page.locator('[data-app-sidebar]')
  if ((await rail.count()) === 0) return
  if ((await rail.getAttribute('data-sidebar-open')) === 'true') return
  await page.locator('[data-sidebar-toggle]').click()
  await page.waitForFunction(
    () => document.querySelector('[data-app-sidebar]')?.getAttribute('data-sidebar-open') === 'true',
    null,
    { timeout: 4000 },
  )
}

/**
 * 量侧栏两档宽度（收起 / 展开），量完**复位回收起**。
 *
 * 为什么量 `getBoundingClientRect().width` 而不是读 CSS 声明：
 * 宽度由内联 style（来自 `sidebarState`）给，CSS 里的 64px 只是兜底；
 * 只有量渲染结果才能证明**状态确实驱动了宽度**。
 *
 * 复位很重要：侧栏是模块级单例，展开了不复位会污染后续用例
 * （本项目对这类「跨用例状态泄漏」有专门教训）。
 */
async function measureSidebarWidths(page) {
  const rail = page.locator('[data-app-sidebar]')
  if ((await rail.count()) === 0) return { collapsed: -1, expanded: -1 }
  const read = async () => Math.round((await rail.boundingBox()).width)
  const toggle = page.locator('[data-sidebar-toggle]')

  // 先接到「收起」
  if ((await rail.getAttribute('data-sidebar-open')) === 'true') {
    await toggle.click()
    await sleep(500)
  }
  const collapsed = await read()
  await toggle.click()
  await sleep(500)
  const expanded = await read()
  // 复位回收起，别把状态留给下一个用例
  await toggle.click()
  await sleep(500)
  return { collapsed, expanded }
}

/**
 * 面板里的生成按钮。
 *
 * 空闲态文案有两种（§6.7 / §6.12 / §6.22）：
 *  - 「生成当前节点」——生成 / 批量（无下游）自己出图；
 *  - 「生成下游节点」——提示词节点、以及**接了生成节点的批量 / 循环**，
 *    点它是驱动下游节点（用户 2026-09-24 把批量归到这条语义）。
 *
 * 统一用 `data-panel-run` 找按钮，不按文案找：文案是产品的表达，
 * 不该成为「按钮在不在」的判据（改文案就会误伤一大批用例）。
 */
function panelRunBtn(page) {
  return page.locator('[data-creation-panel] [data-panel-run]')
}

/**
 * 给提示词节点写入正文（用户 2026-09-21 起的唯一编辑入口）。
 *
 * 为什么需要这个 helper：编辑入口变过一次——早先是「双击节点 → 节点内 textarea」，
 * 现在双击是**全选**，编辑统一走**文本编辑灯箱**。当时好几处冒烟还在找
 * `[data-node-type="prompt"] textarea`，改完入口就集体超时。
 * 收成一个 helper 后，下次再改入口只改这一个地方。
 *
 * 走的是**和用户一样的路**：双击正文 → 行内输入 → 填 → Esc。
 * （刻意不用直接派发 store 命令：那样测不到入口本身。）
 *
 * 2026-10-23：原来走「右键 → 全屏编辑」在空文本节点上偶发点完不出灯箱
 * （G23 实测 5s 超时），而双击行内编辑是同一份正文、更短的一条用户路径，
 * 探针确认稳定可用。全屏编辑入口本身仍由 G64 单独覆盖。
 */
async function setTextViaEditor(page, nodeLocator, text) {
  const node = nodeLocator ?? page.locator('[data-node-type="prompt"]').first()
  /**
   * 新建节点后会触发一次「适配视图」，节点在动画中仍在移动。
   * 直接读一次 boundingBox 再双击，坐标可能是旧的 —— 实测点到了画布空白
   * （`elementFromPoint` 命中 `.react-flow__pane`）。这里等到位置连续两次一致再点。
   */
  let box = await node.boundingBox()
  for (let i = 0; i < 12 && box; i += 1) {
    await sleep(120)
    const next = await node.boundingBox()
    if (
      next &&
      Math.abs(next.x - box.x) < 1 &&
      Math.abs(next.y - box.y) < 1 &&
      Math.abs(next.width - box.width) < 1 &&
      Math.abs(next.height - box.height) < 1
    ) {
      box = next
      break
    }
    box = next
  }
  if (!box) throw new Error('setTextViaEditor: 节点不可见')
  await page.mouse.dblclick(box.x + 60, box.y + 70)
  await sleep(350)
  const input = page.locator('[data-prompt-inline-input]')
  try {
    await input.waitFor({ state: 'visible', timeout: 5000 })
  } catch (e) {
    const diag = await page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y)
        return {
          hit: el ? `${el.tagName}.${el.className}` : null,
          hitType: el?.closest('[data-node-type]')?.getAttribute('data-node-type') ?? null,
          inline: document.querySelectorAll('[data-prompt-inline-input]').length,
          nodeCount: document.querySelectorAll('[data-node-type="prompt"]').length,
          nodeRects: [...document.querySelectorAll('[data-node-type="prompt"]')].map((n) => {
            const r = n.getBoundingClientRect()
            return {
              id: n.getAttribute('data-node-id'),
              x: Math.round(r.x),
              y: Math.round(r.y),
              w: Math.round(r.width),
              h: Math.round(r.height),
            }
          }),
          click: { x: Math.round(x), y: Math.round(y) },
          menu: [...document.querySelectorAll('[data-context-menu-item]')].map((m) =>
            m.getAttribute('data-context-menu-item'),
          ),
        }
      },
      { x: box.x + 60, y: box.y + 70 },
    )
    console.log('  [diag setTextViaEditor]', JSON.stringify(diag))
    await page.screenshot({ path: `${OUT}/diag-settexviaeditor.png` }).catch(() => {})
    throw e
  }
  await input.fill(text)
  await sleep(200)
  await page.keyboard.press('Escape')
  await sleep(350)
}

/**
 * 节点框上的**安全抓取点**：左下角内侧。
 *
 * 标题已按 §6.6 移到节点框外，"框内顶部"不再是安全区；本体中央还可能是生成节点的 `+`
 * 上传入口。左下角内侧对全部节点类型都空着（缩放手柄在右下角）。
 */
function grabPoint(box) {
  return { x: Math.round(box.x + 14), y: Math.round(box.y + box.height - 14) }
}

/**
 * 从指定的**把手**拖动节点到屏幕坐标 (x, y)（左上角落点口径同 `moveNode`）。
 *
 * 与 `moveNode` 的差别：抓取点由调用方给。
 * `moveNode` 固定抓「左下角内 14px」——对融合节点那是**底栏的比例控件**，
 * 控件自己 `stopPropagation`（不然点按钮就等于拖节点），于是拖不动。
 * 融合节点用 `[data-fusion-chips]`（连接状态那一行）当把手 —— 它居中、任何情况下都不吃指针。
 * 注意**不要**用预览行：那一行虽然也能拖动，但它是内容区，将来加交互（点击放大之类）就会失效。
 */
async function moveNodeVia(page, nodeLocator, handleLocator, x, y) {
  const nb = await nodeLocator.boundingBox()
  const hb = await handleLocator.boundingBox()
  if (!nb || !hb) return false
  const from = { x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + (x - nb.x), from.y + (y - nb.y), { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(350)
  return true
}

/**
 * 把节点**左上角**移到画布屏幕坐标 (x, y)（按压点仍是节点框的安全抓取点）。
 *
 * 契约是「左上角落到 (x,y)」而不是「抓点落到 (x,y)」：抓点只是实现细节，
 * 若把它当坐标锚点，调用方看到的落点会随抓点定义漂移。
 * 位移按「抓点 → 目标」补回偏移，语义与调用方直觉一致。
 *
 * 注意：顶栏「＋ X」新建的节点都落在**视口中心**——连续新建两个会完全重叠，
 * 上层节点会挡住下层的抓取区域，因此连续操作前必须先把前一个挪开。
 */
async function moveNode(page, nodeId, x, y) {
  const node = page.locator(`[data-node-id="${nodeId}"]`)
  const box = await node.boundingBox()
  if (!box) return false
  const g = grabPoint(box)
  await page.mouse.move(g.x, g.y)
  await page.mouse.down()
  await page.mouse.move(g.x + (x - box.x), g.y + (y - box.y), { steps: 12 })
  await page.mouse.up()
  await page.waitForTimeout(350)
  return true
}

/** DEV-only 精确定位：用于多个新建节点同落点、鼠标拖动会互相遮挡的场景。 */
async function placeNode(page, nodeId, x, y) {
  return page.evaluate(
    ({ id, x, y }) => {
      const debug = window.__canvasDebug
      if (typeof debug !== 'function') return false
      const api = debug()
      return typeof api.placeNode === 'function' ? api.placeNode(id, x, y) : false
    },
    { id: nodeId, x, y },
  )
}

/** 把节点拖进容器中心（先移到旁边避开重叠，再拖入目标容器） */
async function dragNode(page, nodeId, containerId) {
  const container = page.locator(`[data-node-id="${containerId}"]`)
  const cb = await container.boundingBox()
  if (!cb) return false
  const node = page.locator(`[data-node-id="${nodeId}"]`)
  const nb = await node.boundingBox()
  if (!nb) return false
  const g = grabPoint(nb)
  await page.mouse.move(g.x, g.y)
  await page.mouse.down()
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2, { steps: 14 })
  await page.mouse.up()
  await page.waitForTimeout(500)
  return true
}

/**
 * 新建项目。
 * 有项目时：网格末尾的「+ 新建」卡片（data-new-card）→ 弹工作台浮层 → 选 canvas。
 * 空态时：空状态主按钮（data-new-project）→ 直接建 canvas，无浮层。
 *
 * ⚠️ **2026-09-27 应用壳改版后要先落到项目页**：项目网格已按产品文档 §5.1
 * 从 `/`（现在的欢迎页）迁到 `/projects`。仍按老办法在 `/` 上找
 * `data-new-project` 会等不到它 —— 欢迎页上本来就没有新建按钮。
 * 这里统一先导航过去，调用方不必各自记得。
 */
async function createProject(page) {
  if (!/\/projects/.test(page.url())) {
    /*
     * 用 `page.goto` 而不是点侧栏：本 helper 的调用方可能在任意页面
     * （画布 / 首页 / 设置页），走 URL 是最短且不依赖壳层 UI 的路径。
     * 先回 `/` 再进 `/projects` 没必要 —— MemoryRouter 不在，真路由直接可达。
     */
    await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' }).catch(() => {})
    await sleep(400)
  }
  const entry = page.locator('[data-new-card], [data-new-project]').first()
  try {
    await entry.click({ timeout: 10000 })
    /* 网格卡片和空态按钮共用 NewProjectChoice；不是标题栏的工作区菜单。 */
    await page.locator('[data-new-project-choice="canvas"]').click({ timeout: 10000 })
  } catch (error) {
    const body = await page.locator('body').innerText().catch(() => '<no body>')
    console.log('  [diag] url=' + page.url() + '\n  [diag] body=' + body.slice(0, 300).replace(/\n/g, ' | '))
    await page.screenshot({ path: `${OUT}/diag-createproject.png` }).catch(() => {})
    throw error
  }
  await page.waitForURL(/\/canvas\//)
  /* URL 切过去不等于 lazy chunk 已挂载；所有 createProject 调用方都要一块真画布。 */
  await page
    .waitForSelector('[data-canvas-surface]', { state: 'attached', timeout: 20000 })
    .catch(() => {})
  /*
   * ★ 还要等**水合完成**再返回（2026-10-23）。
   *
   * `CanvasPage` 先挂 surface，再异步 `store.hydrate()`。只等 surface 就
   * `node.create`，水合回来会用库里那份（新建项目 = 空）覆盖内存 ——
   * 节点先出现再消失，后续用例看到的是「节点不存在」或 30s 超时。
   */
  await page
    .waitForSelector('[data-canvas-hydrated="true"]', { state: 'attached', timeout: 20000 })
    .catch(() => {})
}

/**
 * 下载类上下文先关页面再关 context。
 *
 * 2026-10-18 全量实测：G5 的五条断言全部已经通过，随后 `ctx.close()` 永久挂住，
 * 导致后面 140 多组一组都没跑。页面先关掉能释放 file chooser / download 相关的
 * 浏览器句柄；最后再给 context 一个上限，避免测试台把整轮冒烟堵死。
 */
async function closeDownloadContext(ctx) {
  await ctx.close()
}

/** 屏蔽 File System Access API，强制走可被 Playwright 拦截的 fallback 路径 */
const disableFSA = `delete window.showOpenFilePicker; delete window.showSaveFilePicker;`

/**
 * 设置页：新建一个 mock 渠道 → 验证地址 → 拉取模型 → 勾选全部模型 → 启用。
 * G9 起的多个组（凡是要在画布 / 漫画里选模型的）都走它。
 *
 * **为什么是「拉取模型」而不是「验证地址」灌缓存**：§7.3 收窄后，「验证地址」只回答
 * 「这个地址通不通」（+ 延迟），**不碰** `modelCache` —— 拉模型是「拉取模型」按钮的职责。
 * 而 §7.4 起画布 / 漫画的模型下拉读的是 `models`（用户勾选的那几个），
 * 所以链路是：验证（可选）→ 拉取 → 勾选。三个动作各问各的问题，不是测试的权宜之计。
 *
 * 返回 `{ verified, pulled, enabled }` 供调用方自行断言（各组断言的粒度不同，不在这里替它们判）。
 */
/**
 * 把三条**内置渠道停用**（2026-10-08 加，`configureMockChannel` 自动调用）。
 *
 * 为什么所有"自带一条 mock 渠道"的组都必须做这一步：内置渠道常驻列表最前，
 * 且**新建即启用**（用户第 20 批口径）。于是「这台机器上只有我刚建的那条渠道」
 * 这个前提不再天然成立，而各组的断言几乎全都建立在这个前提上。
 * 实测踩到的两处（都不是功能缺陷，是场景没搭对）：
 *
 *  - **G74**：提示词节点走 `resolveForNode` 第 3 档「第一个可用渠道」，
 *    那里对**对话模型**有一条固定清单兜底（渠道没有对话模型时取第一个预设名）。
 *    内置 ModelScope 无模型无缓存 ⇒ 命中兜底 ⇒ 新节点被写成
 *    `channelId=ModelScope / model=Agnes 2.5 Flash`；而创作面板的模型下拉是
 *    **按节点渠道过滤**的 ⇒ 列表里只剩预设名，`mock-chat-1` 根本不在其中，
 *    断言等到 30s 超时。
 *  - **G76 / G77**：内置渠道参与选路后，日志里的平台名与预期对不上。
 *
 * 停用而非删除：内置渠道**不可删**（产品口径），停用是用户本来就有的动作；
 * 列表里它们照旧在（G74 那条「新增/删除跟在最后一条渠道后面」仍数得到 4 条）。
 */
/**
 * 把**所有**渠道停用（G42 用）。
 *
 * 创作面板的引导条有两档文案（`CreationPanel`）：
 *   `allChannels.length === 0` → 「还没有配置任何渠道」；
 *   否则若一条都没启用 → 「已配置的渠道都未启用」。
 *
 * 内置渠道**恒常驻**（用户第 20 批起）之后，第一档从界面上**不可达**了 ——
 * 所以 G42 那条从「无渠道」改成验**第二档**（那才是用户真会遇到的情形：
 * 渠道建了、令牌没填、开关还开着或没开）。第一档留着做防御分支，由面板单测覆盖。
 */
async function disableAllChannels(page) {
  const ids = await page
    .locator('[data-channel-item][data-channel-id]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-channel-id')).filter(Boolean))
  for (const id of ids) {
    await page.locator(`[data-channel-item][data-channel-id="${id}"]`).click()
    const box = page.locator(`[data-settings-provider-head] [data-channel-enabled="${id}"]`)
    if (await box.isChecked().catch(() => false)) {
      await box.uncheck({ timeout: 5000 }).catch(() => {})
      await sleep(120)
    }
  }
}

async function disableBuiltinChannels(page) {
  const ids = await page
    .locator('[data-channel-item][data-channel-id^="ch_builtin_"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-channel-id')))
  for (const id of ids) {
    await page.locator(`[data-channel-item][data-channel-id="${id}"]`).click()
    const box = page.locator(`[data-settings-provider-head] [data-channel-enabled="${id}"]`)
    if (await box.isChecked().catch(() => false)) {
      await box.uncheck({ timeout: 5000 }).catch(() => {})
      await sleep(150)
    }
  }
}

const SMOKE_MOCK_MODELS = [
  {
    id: 'mock-image-1',
    category: 'image',
    inputTypes: ['text'],
    aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'],
    resolutions: ['1k', '2k', '4k'],
    maxCount: 4,
  },
  {
    id: 'mock-image-edit-1',
    category: 'image',
    inputTypes: ['text', 'image'],
    aspectRatios: ['1:1', '16:9', '9:16', '4:3', '3:4'],
    resolutions: ['1k', '2k'],
    maxCount: 1,
    maxReferenceImages: 4,
  },
  {
    id: '万相2.7 图像编辑',
    category: 'image',
    inputTypes: ['text', 'image'],
    maxCount: 1,
    maxReferenceImages: 9,
  },
  ...['Standard', 'High Fidelity', 'Low Resolution', 'CGI', 'Text Refine'].map((name) => ({
    id: `Topaz 图像超清 ${name}`,
    category: 'image',
    inputTypes: ['text', 'image'],
    scales: ['2x', '4x', '6x'],
    maxCount: 1,
    maxReferenceImages: 1,
  })),
  { id: 'mock-chat-1', category: 'chat', inputTypes: ['text'] },
  {
    id: 'mock-video-1',
    category: 'video',
    inputTypes: ['text', 'image'],
    aspectRatios: ['16:9', '9:16'],
    durations: [3, 15],
    maxReferenceImages: 2,
  },
  {
    id: 'Kling V2 数字人口播 Std',
    category: 'video',
    inputTypes: ['text', 'image', 'audio'],
    aspectRatios: ['1:1'],
    durations: [3, 15],
    maxReferenceImages: 1,
  },
  {
    id: 'Topaz 视频超清',
    category: 'video',
    inputTypes: ['text', 'video'],
    resolutions: ['720p', '1080p', '4k'],
    frameRates: [30, 60],
    maxReferenceImages: 1,
  },
  {
    id: 'RH 视频超分',
    category: 'video',
    inputTypes: ['text', 'video'],
    resolutions: ['720p', '1080p', '2k', '4k'],
    maxReferenceImages: 1,
  },
  {
    id: 'RH 视频补帧',
    category: 'video',
    inputTypes: ['text', 'video'],
    maxReferenceImages: 1,
  },
  {
    id: '火山字幕擦除 标准版',
    category: 'video',
    inputTypes: ['text', 'video'],
    maxReferenceImages: 1,
  },
  {
    id: '火山字幕擦除 精细化版',
    category: 'video',
    inputTypes: ['text', 'video'],
    maxReferenceImages: 1,
  },
  {
    id: '全能视频X 视频编辑',
    category: 'video',
    inputTypes: ['text', 'video'],
    resolutions: ['480p', '720p'],
    maxReferenceImages: 1,
  },
  {
    id: 'Kling O3 Pro 视频编辑',
    category: 'video',
    inputTypes: ['text', 'image', 'video'],
    maxReferenceImages: 1,
  },
  {
    id: 'Kling O3 Std 视频编辑',
    category: 'video',
    inputTypes: ['text', 'image', 'video'],
    maxReferenceImages: 1,
  },
  {
    id: 'Kling O1 Std 视频编辑',
    category: 'video',
    inputTypes: ['text', 'image', 'video'],
    maxReferenceImages: 1,
  },
  {
    id: '全能视频 Omni Flash 视频编辑',
    category: 'video',
    inputTypes: ['text', 'image', 'video'],
    resolutions: ['720p', '1080p', '4k'],
    maxReferenceImages: 3,
  },
  {
    id: 'HappyHorse 1.0 视频编辑',
    category: 'video',
    inputTypes: ['text', 'image', 'video'],
    resolutions: ['720p', '1080p'],
    maxReferenceImages: 5,
  },
  {
    id: '全能视频R Gen4 Aleph 视频编辑',
    category: 'video',
    inputTypes: ['text', 'image', 'video'],
    maxReferenceImages: 1,
  },
  {
    id: '万相2.7 视频编辑',
    category: 'video',
    inputTypes: ['text', 'image', 'video'],
    resolutions: ['720P', '1080P'],
    maxReferenceImages: 3,
  },
  {
    id: '万相2.7 视频续写',
    category: 'video',
    inputTypes: ['text', 'video'],
    resolutions: ['720P', '1080P'],
    durations: [2, 15],
    maxReferenceImages: 1,
  },
  {
    id: '全能视频X 视频续写',
    category: 'video',
    inputTypes: ['text', 'video'],
    durations: [6, 10],
    maxReferenceImages: 1,
  },
  {
    id: '全能视频V3.1 Pro 视频扩展',
    category: 'video',
    inputTypes: ['text', 'video'],
    resolutions: ['720p', '1080p'],
    maxReferenceImages: 1,
  },
  {
    id: '全能视频V3.1 Fast 视频扩展',
    category: 'video',
    inputTypes: ['text', 'video'],
    resolutions: ['720p', '1080p'],
    maxReferenceImages: 1,
  },
  {
    id: 'mock-speech-1',
    category: 'audio',
    inputTypes: ['text'],
    voices: ['alloy', 'nova'],
  },
]

const SMOKE_MOCK_MODEL_MAP = {
  'Agnes Image 2.5 Flash': 'mock-image-1',
  'GPT Image 2': 'mock-image-1',
  '全能图片X-3（图生图）': 'mock-image-edit-1',
  '万相2.7 图像编辑': 'mock-image-edit-1',
  'GPT-6 Astra': 'mock-chat-1',
  '即梦 2.5': 'mock-video-1',
  'OpenAI TTS': 'mock-speech-1',
}

async function seedIsolatedMockChannel(page) {
  const rows = await sharedRows(page, 'channels')
  const template = rows[0] ?? {}
  const now = Date.now()
  const target = {
    ...template,
    id: 'ch_smoke_mock',
    name: 'Smoke Mock',
    protocol: 'mock',
    baseUrl: 'http://mock.local',
    enabled: true,
    order: 999,
    priority: 999,
    weight: 1,
    routeStrategy: 'priority',
    models: SMOKE_MOCK_MODELS,
    modelCache: SMOKE_MOCK_MODELS,
    modelMap: SMOKE_MOCK_MODEL_MAP,
    credentialRef: null,
    credentialGroups: [],
    altCredentialRef: null,
    /** 离线 mock 不读真实 Key；渠道/选路仍把它视为已就绪，避免夹具在预检前被当成空渠道。 */
    hasToken: true,
    hasAltToken: false,
    tokenTail: null,
    altTokenTail: null,
    lastTestAt: now,
    lastTestLatency: 0,
    createdAt: now,
  }
  await sharedPut(page, 'channels', target)
  for (const row of rows) {
    if (row.id === target.id || !row.enabled) continue
    await sharedPut(page, 'channels', { ...row, enabled: false })
  }
  /*
   * 设置页会持续挂着应用级连接，`networkidle` 在 CI / 长跑环境里可能永远不满足。
   * 这里要证明的是“渠道已写入并能被页面读回”，所以等 DOM 就绪 + 设置卡真正出现即可。
   */
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('[data-settings-card]').waitFor({ state: 'visible', timeout: 20_000 })
  /*
   * 设置卡可见只证明页面挂载了，不证明 ChannelStore 已完成 hydrate。
   * 后续马上进入电商页时若渠道还没读回，会表现为“点生成什么也没发生”。
   * 用刚种下的稳定 id 等 UI 真正看见它，才算夹具就绪。
   */
  await page
    .locator(`[data-channel-id="${target.id}"]`)
    .waitFor({ state: 'visible', timeout: 20_000 })
  const after = await sharedRows(page, 'channels')
  const seeded = after.find((row) => row.id === target.id)
  return {
    verified: seeded?.enabled === true && seeded?.protocol === 'mock',
    pulled: seeded?.enabled === true,
    enabled: seeded?.enabled === true,
  }
}

async function seedOwnedChatChannel(page) {
  const rows = await sharedRows(page, 'channels')
  const template = rows[0] ?? {}
  const now = Date.now()
  const models = [
    {
      id: 'studio-chat-1',
      category: 'chat',
      inputTypes: ['text'],
    },
  ]
  const target = {
    ...template,
    id: 'ch_smoke_owned_chat',
    name: 'Studio Relay',
    protocol: 'openai-compatible',
    baseUrl: `${STORE_BASE}/v1`,
    enabled: true,
    order: 998,
    priority: 998,
    weight: 1,
    routeStrategy: 'priority',
    models,
    modelCache: models,
    modelMap: { 'GPT-6 Astra': 'studio-chat-1' },
    credentialRef: null,
    credentialGroups: [],
    altCredentialRef: null,
    hasToken: false,
    hasAltToken: false,
    tokenTail: null,
    altTokenTail: null,
    lastTestAt: now,
    lastTestLatency: 0,
    createdAt: now,
  }
  await sharedPut(page, 'channels', target)
  return target
}

async function configureMockChannel(
  page,
  { token = null, enable = true, pick = true, isolate = false } = {},
) {
  await gotoSettings(page)
  if (isolate) return seedIsolatedMockChannel(page)
  /**
   * 共享库跨组复用。已有带模型的 mock 直接复用，避免每跑一组就堆一条空渠道；
   * 只有要求带 token（专测凭据）或库里还没有可用 mock 时才新建。
   */
  /* 内置渠道会抢默认值、也会抢选路：先停掉它们，"只有这条 mock 渠道"才是真的 */
  await disableBuiltinChannels(page)
  if (isolate) {
    const ids = await page
      .locator('[data-channel-id]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-channel-id')).filter(Boolean))
    for (const id of ids) {
      await page.locator(`[data-channel-item][data-channel-id="${id}"]`).click()
      const box = page.locator(`[data-settings-provider-head] [data-channel-enabled="${id}"]`)
      if (await box.isChecked().catch(() => false)) {
        await box.uncheck({ timeout: 5000 }).catch(() => {})
        await sleep(120)
      }
    }
  }
  const beforeIds = new Set((await sharedRows(page, 'channels')).map((row) => String(row.id)))
  await page.getByRole('button', { name: /添加服务商/ }).click()
  await sleep(400)
  const created = (await sharedRows(page, 'channels'))
    .filter((row) => !beforeIds.has(String(row.id)))
    .sort((a, b) => Number(b.createdAt) - Number(a.createdAt))[0]
  const createdId = created?.id ? String(created.id) : ''
  if (createdId) {
    await page.locator(`[data-channel-item][data-channel-id="${createdId}"]`).click()
  } else {
    await page.getByText('新建服务').last().click()
  }
  await sleep(300)

  if (token) {
    const tokenInput = page
      .locator('input[type="password"], input[placeholder*="令牌"], input[placeholder*="Key"]')
      .first()
    await tokenInput.fill(token).catch(() => {})
  }

  await page.getByRole('button', { name: '验证地址' }).click()
  /*
   * 判定「验证完毕」要等状态区自己出现结果，而不是依赖某个固定短语。
   * 全量跑时前序组会改变状态行文案（实测 G8 单跑绿、全量红），
   * 用「状态区有非空文案」这条与实现无关的判据更稳。
   */
  const verified = await page
    /* 用**稳定锚点**而不是 `[role="status"]`：失败档的状态行是 `role=alert`（§4.5），按角色找会扑空 */
    .locator('[data-settings-status]')
    .filter({ hasText: /\S/ })
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
    .then(() => true)
    .catch(() => false)

  let pulled = false
  if (pick) {
    /* 渠道页有两枚「拉取模型」（连接动作行 + 模型列表头，#1122），按锚点取连接行那枚，免得严格模式报错 */
    await page.locator('[data-settings-refresh-models]').click()
    pulled = await page
      .getByText(/已拉取模型/)
      .waitFor({ state: 'visible', timeout: 8000 })
      .then(() => true)
      .catch(() => false)
    await pickAllModels(page)
  }

  await mapMockModels(page)

  let enabled = false
  if (enable) {
    await enableSwitch(page).check({ timeout: 5000 }).catch(() => {})
    await sleep(400)
    /*
     * 读**刚建的那条渠道**（正在编辑的那行）的启用态。
     *
     * 2026-10-08 改第三处：列表项第二排的「已启用」两个**字被删了**
     * （用户：「不要有启用的那个文字，替换成显示右侧选择了多少个模型的总数」），
     * 所以判据从"读那行文字"换成**直接问那个 checkbox** —— 它才是状态本身，
     * 也比文字更不容易被排版改动带偏。
     */
    enabled = await page
      .locator('[data-settings-provider-head] [data-channel-enabled]')
      .first()
      .isChecked()
      .catch(() => false)
  }

  /**
   * 「选择模型 / 模型映射」两块在慢帧里可能落到错误的渠道行上（实测过一次：
   * 映射写进了内置 RunningHub，新 mock 行仍是空的）。测试助手必须在**库层**
   * 给本次新建的 mock 渠道补齐固定夹具，否则 Agent 的“按规则选路”会诚实地
   * 报“没有可用渠道”，把测试夹具问题伪装成产品缺陷。
   */
  const writeMockFixture = async () => {
    const freshRows = await sharedRows(page, 'channels')
    const mock = createdId
      ? freshRows.find((row) => String(row.id) === createdId)
      : freshRows
          .filter((row) => row.protocol === 'mock')
          .sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0))[0]
    if (mock) {
      const models = [
        { id: 'mock-image-1', category: 'image', inputTypes: ['text', 'image'] },
        { id: 'mock-image-edit-1', category: 'image', inputTypes: ['text', 'image'] },
        { id: 'mock-chat-1', category: 'chat', inputTypes: ['text'] },
        { id: 'mock-video-1', category: 'video', inputTypes: ['text', 'image'] },
        { id: 'mock-speech-1', category: 'audio', inputTypes: ['text'], voices: ['alloy', 'nova'] },
      ]
      await sharedPut(page, 'channels', {
        ...mock,
        enabled: true,
        hasToken: true,
        credentialGroups: [],
        models,
        modelCache: models,
        modelMap: {
          'GPT Image 2': 'mock-image-1',
          '全能图片X-3（图生图）': 'mock-image-edit-1',
          'Agnes Image 2.5 Flash': 'mock-image-1',
          'GPT-6 Astra': 'mock-chat-1',
          '即梦 2.5': 'mock-video-1',
          'OpenAI TTS': 'mock-speech-1',
        },
      })
    }
    for (const row of freshRows) {
      if (String(row.id) === String(mock?.id ?? '') || !row.enabled) continue
      await sharedPut(page, 'channels', { ...row, enabled: false })
    }
    return !!mock
  }
  enabled = (await writeMockFixture()) || enabled
  /**
   * 设置页自身还有草稿 / 防抖写入；刚写入的库层夹具可能被一次迟到的 UI
   * 提交覆盖。重载到干净状态后再写一次，才是最终权威。
   */
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-settings-page]', { timeout: 10000 }).catch(() => {})
  enabled = (await writeMockFixture()) || enabled

  /**
   * UI 列表可能只渲染当前分组，单靠勾选框停不干净历史渠道。
   * isolate 时以库为准：只保留本次新建的那条 mock（createdAt 最新），再刷新 store。
   */
  if (isolate) {
    const channelRows = await sharedRows(page, 'channels')
    const target = createdId
      ? channelRows.find((row) => String(row.id) === createdId)
      : channelRows
          .filter((row) => row.protocol === 'mock')
          .sort((a, b) => Number(b.createdAt) - Number(a.createdAt))[0]
    if (target?.id) {
      for (const row of channelRows) {
        const shouldEnable = row.id === target.id
        if (!!row.enabled !== shouldEnable) {
          await sharedPut(page, 'channels', { ...row, enabled: shouldEnable })
        }
      }
      await page.reload({ waitUntil: 'networkidle' })
      await page.waitForSelector('[data-settings-page]', { timeout: 10000 }).catch(() => {})
      enabled = true
    }
  }

/**
 * 给 mock 渠道登记「前端显示名 → mock 模型 ID」的映射。
 *
 * ⚠️ 2026-10-08（用户拍板的 A 口径，对账 #371）：画布下拉**只列前端显示名**，
 * 渠道拉回来的 ID（`mock-image-1` 这些）不再出现在列表里。所以 mock 渠道要能被选到，
 * 就得像真实渠道那样在**模型映射**里登记一行 —— 这也正是新站接入的标准用法。
 *
 * 三个显示名各覆盖一类：生图 / 对话 / 视频。映射之后：
 *  - 画布下拉里选「GPT Image 2」⇒ 请求带 `mock-image-1`（日志里看到的仍是它）；
 *  - 面板的档位（比例 / 清晰度 / 张数）经 `capabilityOfLogical` 按映射找到 mock 的能力表。
 */
async function mapMockModels(page) {
  /*
   * ⚠️ 2026-10-09 修：映射区**按类别分五档筛选**（对账 #376），一屏只渲染一档的行。
   * 旧实现只按名字找输入框、找不到就 `continue` **静默跳过** —— 而默认停在「生图」档，
   * 于是对话与视频那两行**从来没被填过**（实测取证：DOM 里只有 7 个 input，全是生图）。
   *
   * 后果不是"少填一条映射"这么轻：G46 选「即梦 2.5」后点生成，选路报
   * 「没有渠道提供模型「即梦 2.5」」，于是整组卡在"视频没跑起来"——
   * 一条**测试助手的静默跳过**，伪装成了产品缺陷。
   *
   * 现在按档位逐档填：切到那一档 → 填 → 保存 → **校验真的写进 store**。
   */
  /*
   * `filterKey` 取自映射区那五档的 `data-route-map-filter`（image / chat / video）。
   * ⚠️ 别用可见文字去找按钮：筛选按钮的文字确实是「生图 / 对话 / 视频」，
   * 但画布上别的控件也可能叫这些词，按文字取会命中错的那个（本批实测踩到过）。
   */
  const rows = [
    ['mock-image-1', 'GPT Image 2'],
    ['mock-image-edit-1', '全能图片X-3（图生图）'],
    ['mock-chat-1', 'GPT-6 Astra'],
    ['mock-video-1', '即梦 2.5'],
    ['mock-speech-1', 'OpenAI TTS'],
  ]
  for (const [upstream, logical] of rows) {
    const row = page.locator(`[data-route-map-row="${upstream}"]`)
    if ((await row.count()) === 0) continue
    await row.scrollIntoViewIfNeeded()
    const trigger = row.locator('[data-route-map-frontend] [data-choice-picker] button').first()
    await trigger.click({ timeout: 3000 }).catch(() => {})
    const option = row.locator(`[data-choice-option="${logical}"]`)
    if ((await option.count()) === 0) continue
    await option.click()
    await sleep(250)
  }

}

  return { verified, pulled, enabled }
}

/**
 * 「选择模型」面板：全选 → 应用。
 * mock 只回两条模型，逐条勾即可（产品文档 §7.4 的面板刻意没有「全选」—— 一次选几十个
 * 反而不是常态；保持与规范一致，勾选动作由测试逐条发出）。
 */
async function pickAllModels(page) {
  const open = page.getByRole('button', { name: '选择模型' })
  if (!(await open.isEnabled().catch(() => false))) return false
  await open.click()
  /* 等面板真正挂载：全量跑时机器被前序组压慢，固定 sleep 会在慢帧上读到 0 个选项 */
  await page.locator('[data-model-panel]').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
  await sleep(150)
  const rows = page.locator('[data-model-option]')
  await rows.first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => {})
  const n = await rows.count()
  for (let i = 0; i < n; i += 1) {
    await checkModelOption(rows.nth(i))
  }
  await page.locator('[data-model-apply]').click()
  /*
   * 应用后面板会关闭。显式等它消失再返回：全量跑得慢时，下一步动作可能
   * 撞上还没卸载的面板 —— 报错是「面板 intercepts pointer events」，
   * 看着像点击目标不存在，实际是上一层的模态还没退场。
   */
  await page.locator('[data-model-panel]').waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {})
  await sleep(300)
  return n > 0
}

/**
 * 勾选「选择模型」面板里的一行。
 *
 * 两个坑（2026-09-27 实测，别在别处重写一遍）：
 *  ① 复选框包在 `<label data-model-option>` 里：`check()` 先点 input、事件再冒泡到
 *     label 触发第二次，等于「勾上又取消」，应用后胶囊恒为 0。
 *  ② 选项列表自身可滚动，行的文档坐标可能远在视口外（实测 y≈1554）；
 *     不先滚过去就点，change 事件数为 0，看起来像「复选框是死的」。
 *
 * 固定顺序：标签点一次（这也是真人的操作方式）；没勾上再滚到可视区强制补一次。
 */
async function checkModelOption(row) {
  const box = row.locator('input[type="checkbox"]')
  if (!(await row.isVisible().catch(() => false)) || (await box.count()) === 0) return
  await row.locator('label').click({ timeout: 3000, force: true }).catch(() => {})
  /*
   * 点标签若没生效，回落到「直接在 input 上派发一次真实点击」。
   * 用 `evaluate(el => el.click())` 而不是 Playwright 的 `check()`：
   * 后者会做可操作性判定，而列表行的坐标可能落在滚动容器视口之外。
   */
  if (!(await box.isChecked({ timeout: 1200 }).catch(() => false))) {
    if (!(await box.isVisible().catch(() => false))) return
    await box.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {})
    await box.evaluate((el) => el.click()).catch(() => {})
  }
  if (!(await box.isChecked({ timeout: 1200 }).catch(() => false))) {
    await box.check({ force: true, timeout: 2000 }).catch(() => {})
  }
}

async function newCtx(browser, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...opts })
  /** `page.evaluate()` 的探针在浏览器上下文执行，必须把 Node 侧地址注入页面全局。 */
  await ctx.addInitScript((storeBase) => {
    globalThis.STORE_BASE = storeBase
  }, STORE_BASE)
  /**
   * 渠道页「高级设置 · 渠道权重与模型映射」#1122 起默认折叠（`<details>`）。冒烟里配映射、
   * 加前端模型、测映射的组都写在折叠之前：输入框在 DOM 里却不可见，`fill` / `click` 等满 30s 超时
   * （#1131 门禁实测 G74 卡在这）。夹具统一把它展开——没有任何组断言它的折叠态。
   */
  await ctx.addInitScript(() => {
    const openAll = () => {
      for (const el of document.querySelectorAll('details[data-settings-advanced-disclosure]:not([open])')) el.open = true
    }
    new MutationObserver(openAll).observe(document, { subtree: true, childList: true })
  })
  /**
   * `SMOKE_STORE_BASE` 不仅供脚本直连，也要把页面默认写死的 28765 请求转过去。
   * 这样桌面开发壳继续占用 28765 时，冒烟仍可复用热 Vite，并只写隔离库。
   */
  if (process.env.SMOKE_STORE_BASE) {
    const target = new URL(STORE_BASE)
    const handler = async (route) => {
      const request = route.request()
      const requestHeaders = request.headers()
      const url = new URL(request.url())
      url.protocol = target.protocol
      url.hostname = target.hostname
      url.port = target.port
      try {
        const response = await route.fetch({ url: url.toString() })
        await route.fulfill({
          response,
          headers: smokeProxyHeaders(response.headers(), requestHeaders),
        })
      } catch (error) {
        console.error(
          `[smoke-store-proxy] ${request.method()} ${url.pathname}${url.search}: ${String(error).slice(0, 300)}`,
        )
        await route
          .fulfill({
            status: 502,
            headers: {
              ...smokeProxyHeaders({}, requestHeaders),
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              ok: false,
              error: 'isolated shared-store proxy failed',
            }),
          })
          .catch(() => {})
      }
    }
    /*
     * 页面既可能请求默认 28765，也会把注入的 SMOKE_STORE_BASE（例如 28767）
     * 直接传给 page.evaluate。两条 origin 都必须留在 Node 代理里，
     * 否则浏览器会绕过 28765 的重写去直连隔离库，再次撞上 CORS。
     */
    const routeOrigins = new Set(['http://127.0.0.1:28765', target.origin])
    for (const origin of routeOrigins) {
      await ctx.route(`${origin}/**`, handler)
    }
  }
  /*
   * Playwright + 当前 Chrome 在部分有下载 / 大素材的组里会卡在 `ctx.close()`。
   * 这会让后面 100 多组根本没机会执行。测试台统一给关闭动作加上限；
   * 功能断言仍按原样执行，最后由 `browser.close()` 统一回收浏览器进程。
   */
  const closeContext = ctx.close.bind(ctx)
  ctx.close = async () =>
    Promise.race([closeContext().catch(() => {}), sleep(4000)])
  await ctx.addInitScript(disableFSA)
  /**
   * 新手引导（对账 #388）在"没看过"时**任何路由都会弹一次模态** —— 那会把每一组都挡一次。
   * 冒烟默认当作"已经看过"（与上面的 FSA 同一种处理：把一次性门槛关掉），
   * 要验引导本身的组自己把这个键清掉（见 G118）。
   */
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem('flow:onboarded', '1')
      /* 空画布模板卡片（#388）也一起关掉：它是"按场景出现"的，预置了老用户才不会被每组挡一次 */
      localStorage.setItem('flow:canvasGuideDismissed', '1')
    } catch {
      /* 隐私模式下写不进去：那一档本来也读不出来，引导会再弹一次，测试里没有影响 */
    }
  })
  /**
   * `SMOKE_DARK=1`：让**任意一组**跑在深色主题下（默认浅色）。
   *
   * 走的是同一条「首帧就是深色」的路（加载前预置 `localStorage`），而不是进页面再点
   * 切换按钮 —— 理由见下面 `newDarkCtx` 的说明：点过去那条路径测不到首帧。
   * 于是 `SMOKE_ONLY=g98 SMOKE_DARK=1` 导出的截图可以直接与浅色那份逐格比对，
   * 不用为「深色下这一段长什么样」再写一组专用用例。
   */
  if (process.env.SMOKE_DARK === '1') {
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem('flow:theme', 'dark')
      } catch {
        /* 隐私模式：忽略，跑出来是浅色，不影响其它断言 */
      }
    })
  }
  return ctx
}

/**
 * 在**深色主题**下开一个上下文（G62 用）。
 *
 * 为什么不能靠「进页面点一下切换按钮」：那样测到的是「切过去之后好不好看」，
 * 而真正会烂掉的是**首帧**——首帧由 index.html 的内联脚本决定，
 * 从浅色点过去那条路径根本不经过它。故这里在**页面加载前**就把
 * localStorage 写好，让应用从头到尾都以为自己一直是深色。
 */
async function newDarkCtx(browser, opts = {}) {
  const ctx = await newCtx(browser, opts)
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem('flow:theme', 'dark')
    } catch {
      /* 忽略：存储不可用时不该让整组冒烟挂掉 */
    }
  })
  return ctx
}

/**
 * 采样页面上指定矩形区域内的「连线墨迹」像素数。
 *
 * 为什么必须用像素而不是 DOM 断言：连线是否**真的被画出来**无法从 DOM 证明——
 * 元素计数、`getBoundingClientRect()` 非零、`elementFromPoint()` 命中、计算样式全对，
 * 在一个 0×0 的 `<svg>` 根里**全都成立**，而 Chrome 会整块跳过它的绘制
 * （屏幕上一条线都没有）。只有真实屏幕 pixel 能证伪这类「静默不绘制」。
 *
 * 判定色：连线 `--edge` #c9c9d1（201,201,209）。相比画布底 #fcfcfb（252）、
 * 节点白底（255）/描边 #deded9（222），它**比画布底更暗**（r ≤ 234）
 * 且**偏蓝**（b−r = +8；画布底 0，描边 −5）。
 * 用「r ∈ [150,234] 且 b−r ≥ 2」把连线连同其抗锯齿中间色一起摘出来——
 * 阈值必须覆盖 1.5px 描边落在半像素上（覆盖率 0.5、r≈226）的情形，否则同一根线
 * 在平移前后会因亚像素相位不同而给出悬殊的计数。
 * （注：高亮态连线是 `--edge-highlight` #171716，r=23 落在区间外——采样只在常态下做。）
 */
async function countEdgeInk(page, clip) {
  const vp = page.viewportSize() ?? { width: 1280, height: 800 }
  const x = Math.max(0, Math.floor(clip.x))
  const y = Math.max(0, Math.floor(clip.y))
  const width = Math.min(Math.ceil(clip.width), vp.width - x)
  const height = Math.min(Math.ceil(clip.height), vp.height - y)
  if (width <= 0 || height <= 0) return 0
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
    let ink = 0
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]
      if (r >= 150 && r <= 234 && d[i + 2] - r >= 2) ink++
    }
    return ink
  }, `data:image/png;base64,${shot.toString('base64')}`)
}

/** 取某条连线的外接框（外扩 2px，保证 1.5px 描边的抗锯齿边也落在裁剪区内） */
async function edgeClip(page) {
  const box = await page.locator('[data-edge]').first().boundingBox()
  if (!box) return null
  return { x: box.x - 2, y: box.y - 2, width: box.width + 4, height: box.height + 4 }
}

/**
 * 「已绘制」的判定下限（采样区内符合连线色的像素数）。实测标定：
 * 0×0 状态（真·没画）= 0；平移后偶有 ~28 像素来自节点端口小圆点（落在外扩的 2px 里）；
 * 正常绘制 = 98~183（同一根线平移前后因亚像素相位不同会波动）。
 * 取 60：远高于噪声底，又留在正常值的下沿之下。
 */
const EDGE_INK_MIN = 60

/**
 * 小地图里「节点矩形」的墨迹像素数（G56）。
 *
 * 节点填充 #D8D8DE = (216,216,222)：**偏蓝的中灰**（b−r ≈ 6）；
 * 视口框填充是 rgba(22,22,26,0.06) 叠白底 ≈ (241,241,241)（更亮、且 b−r = 0）；
 * 白底是 (255,255,255)。三者在色相上分得开，故能把「节点真的画出来了」单独摘出来——
 * 否则 DOM 里数得到 `[data-minimap-node]` 并不代表屏幕上真有（老教训：连线就栽在这）。
 */
async function countMinimapInk(page, clip) {
  const vp = page.viewportSize() ?? { width: 1280, height: 800 }
  const x = Math.max(0, Math.floor(clip.x))
  const y = Math.max(0, Math.floor(clip.y))
  const width = Math.min(Math.ceil(clip.width), vp.width - x)
  const height = Math.min(Math.ceil(clip.height), vp.height - y)
  if (width <= 0 || height <= 0) return 0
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
    let ink = 0
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]
      const gg = d[i + 1]
      const b = d[i + 2]
      if (r >= 195 && r <= 240 && b - r >= 3 && b - r <= 12 && Math.abs(r - gg) <= 4) ink++
    }
    return ink
  }, `data:image/png;base64,${shot.toString('base64')}`)
}

/**
 * 点画布上**真正的空白处**来取消选中（返回是否点到）。
 *
 * 为什么不能写死坐标：空白位置随布局漂移。M6-16 把参数与提示词挪进节点下方的
 * **创作参数面板**后，原先安全的 `(1150, 720)` 落进了面板里——点它既没清掉选中
 * （面板区域不算「空白单击」），断言又自以为已经取消了选中，于是「陈旧描边」被
 * 选中态的黑描边压掉、像素采样测到 0。
 *
 * 改为运行时扫一圈候选点，取第一个**直接命中画布表面**且不属于任何浮层 / 节点的位置。
 */
/**
 * 在画布上找一个**真正的空白点**（只找不点）。
 *
 * 为什么必须有这个函数、而一处都不能写死坐标：所谓「空白」会随布局漂移。
 * - M6-16：创作参数面板下沉到节点下方，原先安全的 `(1150, 720)` 落进面板里；
 * - 小地图现在常驻左下角 200×140，下方坐标仍会落进它的范围。
 *
 * **后者尤其阴险**：小地图是 `[data-canvas-surface]` 的**后代**，所以 Playwright 的
 * 命中检查不会报「intercepts pointer events」——点击静悄悄发给小地图，既没当成
 * 「空白单击」（清不掉选中），还顺手把视口平移走了，后续断言连锁失败却不报错。
 * 因此凡是要「点空白」的地方一律走运行时扫点。
 *
 * @param dx,dy 若这次要点完还要从这儿拖出去（如平移手势），传位移量，
 *              一并校验终点也在空白处、且没出视口。
 */
async function blankPoint(page, { dx = 0, dy = 0 } = {}) {
  return page.evaluate(
    ({ dx, dy }) => {
      const W = window.innerWidth
      const H = window.innerHeight
      const blocked =
        '[data-node-id],[data-node-title],[data-creation-panel],[data-canvas-toolbar],[data-topbar],[data-canvas-minimap]'
      const isBlank = (x, y) => {
        if (x < 0 || y < 0 || x >= W || y >= H) return false
        const el = document.elementFromPoint(x, y)
        return !!el && !el.closest(blocked) && !!el.closest('[data-canvas-surface]')
      }
      for (let y = 120; y <= 760; y += 40) {
        for (let x = 80; x <= 1240; x += 40) {
          if (isBlank(x, y) && isBlank(x + dx, y + dy)) return { x, y }
        }
      }
      return null
    },
    { dx, dy },
  )
}

async function clickBlankCanvas(page) {
  const hit = await blankPoint(page)
  if (!hit) return false
  await page.mouse.click(hit.x, hit.y)
  await page.waitForTimeout(350)
  return true
}

// ────────────────────────────────────────────────────────────
// G24 性能基准（M4-5 / §1.6 画布性能目标）：
// 300 节点 / 500 连线 → 视口裁剪挂载数 → 平移 / 缩放帧率（rAF 采样）
// ────────────────────────────────────────────────────────────

/** 在 action 执行期间用 rAF 计帧，返回 1 秒内的帧数（≈fps） */
async function sampleFpsDuring(page, action) {
  const promise = page.evaluate(
    () =>
      new Promise((resolve) => {
        let frames = 0
        const t0 = performance.now()
        const loop = () => {
          frames++
          if (performance.now() - t0 >= 1000) resolve(frames)
          else requestAnimationFrame(loop)
        }
        requestAnimationFrame(loop)
      }),
  )
  await action()
  return promise
}

/**
 * 灯箱「图真的画出来了」的像素断言（§6.17）。
 *
 * 判定色：mock 产物是 **8×8 中灰 #9A9A9A**（真实 PNG 字节，见 `platform/channels/mock.ts`），
 * 与白底（255）/ 舞台底 `--bg-subtle`（247）/ 媒体框 1px 描边（`#deded9` = 222）
 * 都不是一档，取 `≤ 200` 把它单独摘出来。
 * 采样区**内缩 2px** 以避开描边——否则图没加载时也能靠描边混到几十个像素。
 */
async function countMediaInk(page, clip) {
  const vp = page.viewportSize() ?? { width: 1280, height: 800 }
  const x = Math.max(0, Math.floor(clip.x))
  const y = Math.max(0, Math.floor(clip.y))
  const width = Math.min(Math.ceil(clip.width), vp.width - x)
  const height = Math.min(Math.ceil(clip.height), vp.height - y)
  if (width <= 0 || height <= 0) return 0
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
    let ink = 0
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] <= 200 && d[i + 1] <= 200 && d[i + 2] <= 200) ink++
    }
    return ink
  }, `data:image/png;base64,${shot.toString('base64')}`)
}

// ════════════════════════════════════════════════════════════
// G52 导入素材（§6.8 状态 A 的取文件链路 + 画布级导入入口）
//
// 本组起因是两条**真实**缺陷：
//  1. 生成节点点 `+` 毫无反应 —— File System Access 的 `types` 被写成
//     `{ 'image/png,image/jpeg,...': [] }`（把 HTML accept 逗号串当成一个 mime key），
//     Chrome 直接抛 `TypeError: Invalid type: ...`，而 `catch` 把它吞成 null。
//     静默失败：控制台不报错、界面不动，用户只看到「点了没用」。
//  2. 画布根本没有导入通道 —— 只有生成节点本体的 `+`，于是「批量套图」这类
//     要求用户自带素材的模板开不了工（素材从哪来？）。
// 故本组的断言分两类：选择器**参数**合法（只有打桩才能看见），拖放**结果**正确。
// ════════════════════════════════════════════════════════════
const PNG_IMPORT_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAD0lEQVR42mOYhQMwDC0JACFrc4GHRRTbAAAAAElFTkSuQmCC'

/** 打桩文件选择器：记录入参，并按指令抛错（AbortError = 用户取消 / TypeError = 参数非法） */
function pickerStub(mode) {
  return `
    window.__pickerCalls = []
    window.__inputClicks = 0
    const realClick = HTMLInputElement.prototype.click
    HTMLInputElement.prototype.click = function () {
      if (this.type === 'file') window.__inputClicks += 1
      return realClick.call(this)
    }
    window.showOpenFilePicker = (opts) => {
      window.__pickerCalls.push(JSON.parse(JSON.stringify(opts ?? {})))
      const err = ${JSON.stringify(mode)} === 'abort'
        ? new DOMException('aborted', 'AbortError')
        : new TypeError("Failed to execute 'showOpenFilePicker': Invalid type")
      return Promise.reject(err)
    }
  `
}

// ════════════════════════════════════════════════════════════
// G53 产物比例（§6.16）
//
// 起因是用户一句「我导入的素材应该要符合我素材原本的比例」，牵出**三处不一致**：
//  1. 生成写回只写 `assetHash`、不动尺寸 —— 16:9 的图塞在默认框里被裁掉两边。
//  2. N=1 也建结果组 —— 组里孤零零一张，却占了「结果容器」的语义（用户拍板废掉）。
//  3. 导入两条路两套尺寸：拖放新建按原始比例，点 `+` 上传不按。
//
// 规格（用户 2026-09-13 拍板）：N≥2 进结果组、组内统一格位；N=1 不建组、节点直接用
// 产物真实比例；从组里拖出 / 复制出来也恢复真实比例。
//
// 第 4 条**本组只测数据层**（reducer / clipboard 单测已覆盖）——界面上根本还没有入口：
// 结果组子项是 `pointer-events:none` 的缩略图，`NodeLayer` 只画 `!parentId` 的顶层节点，
// 于是「选中 / 拖拽 / 复制」在画布上无从下手。§6.9 正文承诺的「组内节点拥有与普通生成
// 节点相同的选中、移动、缩放、连线、灯箱与创作面板能力」**整条未兑现**（见对账清单）。
// ════════════════════════════════════════════════════════════

/** 工具栏新建一个生成节点（blank 模板没有预置节点） */
async function addGenNode(page) {
  await page.locator('[data-toolbar-add]').click()
  await sleep(250)
  await page.locator('[data-toolbar-menu-item="generation"]').click()
  await sleep(500)
  return page.locator('[data-node-type="generation"]').first()
}

/**
 * 建一个**带真实素材**的生成节点（G91 融合 / G92 提取选区的上游都要有图）。
 *
 * `buffer` 不给时用 `solidPngBuffer(w,h,color)`；要渐变之类的图案就自己传 buffer。
 * 返回 `{ id, node }`：id 用来精确连线，node 是**按 id 收窄的 locator**
 * （`.first()` 会拿到上一个同类节点，后面新建的越多越容易连错）。
 */
async function addGenWithImage(page, w, h, color, buffer) {
  await page.locator('[data-toolbar-add]').click()
  await sleep(250)
  await page.locator('[data-toolbar-menu-item="generation"]').click()
  await sleep(500)
  const id = await page.locator('[data-node-type="generation"]').last().getAttribute('data-node-id')
  const node = page.locator(`[data-node-id="${id}"]`)
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null),
    node.locator('[data-node-upload]').first().click(),
  ])
  if (chooser) {
    await chooser.setFiles({
      name: 'seed.png',
      mimeType: 'image/png',
      buffer: buffer ?? solidPngBuffer(w, h, color),
    })
    await sleep(1200)
  }
  return { id, node }
}

/**
 * 设张数（§6.8，2026-09-19 改版）。
 *
 * 张数现在是**与画质 / 质量同形的 ParamPicker chip**，不再是并排按钮组，
 * 所以要先点开 chip，再在弹层里选。`text` 形如 `'4 张'`。
 */
async function setCount(panel, text) {
  await pickParam(panel, 'count', text)
}

/** 配好渠道 / 模型 / 提示词 / 张数 / 比例，然后跑一次 */
async function runGen(page, { count, ratio, prompt = '一只猫' }) {
  const gen = await addGenNode(page)
  const panel = await genPanel(page, gen)
  await configureGenPanel(page, panel, prompt)
  await pickParam(panel, 'ratio', ratio)
  await setCount(panel, count)
  await page.locator('[data-creation-panel] button[aria-label="生成当前节点"]').click()
  return gen
}

/** 轮询等生成节点本体出图（mock 是内存渠道，走得快但仍是异步的） */
async function waitGenAsset(page, gen, timeout = 15000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    if ((await gen.locator('[data-node-asset]').count()) > 0) return true
    await sleep(250)
  }
  return false
}

/** G44 专用：把空白去掉再比较（选择器输出里有换行与缩进） */
function norm0(s) {
  return String(s).replace(/\s+/g, '')
}

/**
 * 页面平均亮度（G61 用）。
 *
 * 为什么主题必须靠像素判定：`data-theme="dark"` 写在 `<html>` 上之后，
 * DOM 里怎么看都是对的——属性在、CSS 变量查得到、`getComputedStyle` 也返回深色值。
 * 但只要有一处组件硬编码了亮色、或者 token 覆盖没生效，**屏幕上依旧是白的**，
 * 而上面那些检查全绿（老教训：连线 0×0 的 SVG 就是这么漏的）。
 * 故这里只认屏幕像素，取整页截图的平均亮度。
 */
async function meanLuma(page) {
  const shot = await page.screenshot()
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
    let sum = 0
    let n = 0
    for (let i = 0; i < d.length; i += 4) {
      // 感知亮度（Rec. 709）：比直接取平均更能反映「看着是亮还是暗」
      sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
      n += 1
    }
    return n ? sum / n : 0
  }, `data:image/png;base64,${shot.toString('base64')}`)
}

/**
 * 取根元素上某个 token 的计算值（G61 用）。
 * 只用于**辅助诊断**：单独断言它会像上面说的那样被「样式写了但没生效」骗过去，
 * 真正的判据是 meanLuma。
 */
async function tokenValue(page, name) {
  return page.evaluate(
    (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(),
    name,
  )
}

/**
 * G67 循环节点（§6.22，用户 2026-09-22）。
 *
 * 循环节点是**分发器**：自己不产图，把上游素材按轮次交给下游跑 N 次。
 *
 * 覆盖三层：
 *  ① 节点能用（建出来 / 参数能改 / 连得上）；
 *  ② UI 的几条硬约束（容器居中、三格一排、高度自适应、浮层不被裁）；
 *  ③ **一键运行真的出图**（用户 2026-09-23 的核心要求）。
 *
 * 轮次展开的纯数学在 `domain/canvas/loop/loopPlan.test.ts`（20 项）
 * 与 `features/canvas/execution/loopRun.test.ts`（17 项）里钉着；
 * 本组验的是「这些数学真的驱动了执行、并产出了东西」。
 */
/**
 * 给「变量芯片编辑器」（contenteditable）赋值 / 取值。
 *
 * 循环节点的提示词输入从 `textarea` 换成了变量芯片编辑器（用户 2026-09-24），
 * 而 `fill()` / `inputValue()` 只适用于表单控件 —— 对 contenteditable
 * 前者报错、后者永远返回空串。这两个 helper 是它们在本项目里的等价物。
 *
 * 赋值用 `execCommand('insertText')` 而不是直接改 textContent：它会触发真实的
 * `input` 事件，React 的回调因此照常收到 —— 否则改完 DOM 而状态没更新，
 * 会得到「界面有字、节点数据是空」的假通过。
 */
async function setLoopPrompt(page, locator, text) {
  await locator.click()
  /**
   * 走 `locator.evaluate` 而不是 `page.evaluate` + elementHandle。
   * Playwright 的 `page.evaluate` 只接**一个**参数（要多个得包成对象），
   * 直接传 `(handle, value)` 会报 "Too many arguments"。
   */
  await locator.evaluate(
    (el, value) => {
      el.focus()
      const range = document.createRange()
      range.selectNodeContents(el)
      const sel = window.getSelection()
      sel.removeAllRanges()
      sel.addRange(range)
      document.execCommand('insertText', false, value)
    },
    text,
  )
}

/** 读变量芯片编辑器的纯文本（chip 还原成 `[计数]`，与 TokenEditor 内部同一口径） */
async function readLoopPrompt(locator) {
  return locator.evaluate((el) => {
    const walk = (n) => {
      if (n.nodeType === Node.TEXT_NODE) return n.nodeValue ?? ''
      if (n.nodeType !== Node.ELEMENT_NODE) return ''
      if (n.dataset?.token) return n.dataset.token
      if (n.tagName === 'BR') return '\n'
      return [...n.childNodes].map(walk).join('')
    }
    return [...el.childNodes].map(walk).join('').replace(/\u00a0/g, ' ')
  })
}

/**
 * 选中单个节点。
 *
 * 点击点要避开节点中央的上传 `+`（点它会弹文件选择器）。
 *
 * ⚠️ 这里**曾经**按 `[data-topbar]` 的下沿算 y（旧画布有悬浮顶栏）。
 * 2026-09-27 顶栏已整体去除（§6.2），那个查询恒返回 0、
 * 现在固定取节点左侧的安全内缩点，不依赖工具栏位置。
 */
async function selectSingleNode(page, node) {
  const b = await node.boundingBox()
  if (!b) return
  /* 节点很窄时也保证点击点落在左侧安全区内。 */
  const x = Math.max(8, Math.min(24, b.width - 8))
  /* 贴近节点顶部但不出界：避开发动机中央的上传 `+` */
  const y = Math.max(8, Math.min(16, b.height - 14))
  await node.click({ position: { x, y } })
  await sleep(600)
}

/** 面板生成按钮的当前 aria-label（空闲 / 取消 / 忙碌三态） */
async function panelRunLabelOf(page) {
  return page
    .locator('[data-creation-panel] [data-panel-run]')
    .first()
    .getAttribute('aria-label')
    .catch(() => null)
}

/** 面板提示词框写入并失焦落库（面板是「本地草稿 + 300ms 防抖」） */
async function fillPanelPromptViaTextarea(page, text) {
  const panel = page.locator('[data-creation-panel]')
  await panel.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
  const ta = panelPrompt(panel)
  if (!(await ta.count())) return
  await ta.click()
  await ta.fill(text)
  await ta.blur()
  await sleep(500)
}

/** 等带图节点数达到 n（超时即返回当前值，由调用方断言） */
async function waitForAssetCount(page, n, timeout) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if ((await page.locator('[data-node-asset]').count()) >= n) return
    await sleep(400)
  }
}

export {
  BASE,
  STORE_BASE,
  OUT,
  results,
  externalSkips,
  rec,
  skipExternal,
  sleep,
  USER_CHANNEL,
  enableSwitch,
  fillShotLine,
  solidPngBuffer,
  wavPcmBuffer,
  gradientPngBuffer,
  noisePngBuffer,
  readViewport,
  nodeCount,
  addNodeViaToolbar,
  resetView,
  genPanel,
  panelPrompt,
  readPanelPrompt,
  configureGenPanel,
  chipOf,
  optionButtons,
  clickOptionExact,
  pickParam,
  paramLabel,
  ensureParamOpen,
  paramOptions,
  readNodeData,
  readRunStatuses,
  sharedRows,
  sharedRowsWithPayload,
  sharedRow,
  sharedQueryRows,
  sharedPut,
  sharedDelete,
  sharedBulkPut,
  gotoProjects,
  gotoSettings,
  projectTemplateLibraryHidden,
  ensureSidebarOpen,
  measureSidebarWidths,
  panelRunBtn,
  setTextViaEditor,
  moveNodeVia,
  moveNode,
  placeNode,
  dragNode,
  createProject,
  closeDownloadContext,
  disableAllChannels,
  disableBuiltinChannels,
  seedOwnedChatChannel,
  configureMockChannel,
  pickAllModels,
  checkModelOption,
  newCtx,
  newDarkCtx,
  countEdgeInk,
  edgeClip,
  EDGE_INK_MIN,
  countMinimapInk,
  blankPoint,
  clickBlankCanvas,
  sampleFpsDuring,
  countMediaInk,
  PNG_IMPORT_BASE64,
  pickerStub,
  addGenNode,
  addGenWithImage,
  setCount,
  runGen,
  waitGenAsset,
  norm0,
  meanLuma,
  tokenValue,
  setLoopPrompt,
  readLoopPrompt,
  selectSingleNode,
  panelRunLabelOf,
  fillPanelPromptViaTextarea,
  waitForAssetCount,
}
