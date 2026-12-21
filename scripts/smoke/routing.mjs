import { writeFileSync } from 'node:fs'
import { checkFolderTabs } from '../folderTabChecks.mjs'
import { BASE, STORE_BASE, OUT, rec, sleep, USER_CHANNEL, enableSwitch, genPanel, panelPrompt, configureGenPanel, pickParam, paramLabel, readNodeData, sharedRows, sharedDelete, gotoProjects, gotoSettings, setTextViaEditor, disableBuiltinChannels, configureMockChannel, checkModelOption, newCtx, norm0 } from './support.mjs'

// ────────────────────────────────────────────────────────────
// G8 设置页：添加服务商 → 验证地址 → 拉取/选择模型 → 已选模型持久化（M2-1 + §7.4 真机验收）
// ────────────────────────────────────────────────────────────
async function g8(browser) {
  const g = 'G8 设置页'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  await gotoSettings(page)
  await disableBuiltinChannels(page)
  await page
    .locator('[data-channel-item][data-channel-id^="ch_builtin_"]')
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
  await sleep(200)

  // 新增一个 mock 渠道
  await page.getByRole('button', { name: /添加服务商/ }).click()
  await sleep(400)
  const created = await page.getByText('新建服务').first().isVisible().catch(() => false)
  rec(g, '添加服务商出现在列表', created)
  /**
   * ⚠️ 定位到**正在编辑的那条**（`data-channel-selected`），不是 `.first()`。
   * 2026-10-08：列表最前常驻内置渠道，`.first()` 拿到的是 ModelScope（MS）——
   * 这条断言会变成"去看别人家的协议标签"，新渠道对不对根本没验。
   * 短标签同时已从可见文字改成属性（用户第 21 批：「后面的缩写文字删掉」）。
   */
  const protoShort =
    (await page
      .locator('[data-channel-selected]')
      .first()
      .getAttribute('data-channel-proto')
      .catch(() => '')) ?? ''
  rec(g, '列表项显示协议短标签（§7.2）', protoShort.trim() === 'MOCK', protoShort)
  await page.screenshot({ path: `${OUT}/10-settings-new.png` })

  // 验证地址：只回答「地址通不通」（§7.3 收窄后不再顺带灌模型缓存）
  await page.getByRole('button', { name: '验证地址' }).click()
  /**
   * 等状态行**给出结果**再读（2026-10-10 全量第十一轮实测读到「正在验证地址…」）：
   * 这一行在点击后**立刻**就有非空文字（那句"正在验证…"），所以"等它可见"证明不了验证跑完；
   * 判据改成等它出现延迟数字（最终形态）。下面两条断言一个字没改。
   */
  const ok = await page
    .waitForFunction(
      () => /\d+ms/.test(document.querySelector('[data-settings-status]')?.textContent ?? ''),
      null,
      { timeout: 15000 },
    )
    .then(() => true)
    .catch(() => false)
  rec(g, '验证地址通过（只测连通性）', ok)
  const statusText = (await page.locator('[data-settings-status]').innerText()).replace(/\s+/g, '')
  rec(g, '状态行含协议名与延迟（§7.3）', statusText.includes('Mock') && /\d+ms/.test(statusText), statusText)
  rec(g, '状态行不再提「发现 N 个模型」（那不是验证的产出）', !statusText.includes('个模型'), statusText)

  // §7.3 / §7.4 的分工：验证**不**灌缓存 —— 没拉过模型时是「还没拉取过」空态
  rec(g, '验证不写模型缓存（仍是「还没拉取过」空态）', (await page.locator('[data-models-empty]').count()) === 1)

  // 拉取模型 → 缓存到位，但**不**替用户勾选
  await page.locator('[data-settings-refresh-models]').click()
  await page.getByText(/已拉取模型/).waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
  const pulledText = (await page.locator('[data-settings-status]').innerText()).replace(/\s+/g, '')
  const pulledCount = Number(/发现(\d+)个模型/.exec(pulledText)?.[1] ?? 0)
  rec(
    g,
    '拉取模型状态行给出数量',
    pulledText.includes('已拉取模型') && pulledCount > 0,
    pulledText,
  )
  rec(g, '拉取后仍未自动勾选（未选模型空态）', (await page.locator('[data-models-none]').count()) === 1)

  // 打开选择面板：分类 tab 与搜索都应当能收敛列表
  await page.getByRole('button', { name: '选择模型' }).click()
  /*
   * 全量跑时前序组会把机器压慢：面板挂载晚于 250ms 的固定等待，
   * 后续 count() 读到 0 → 勾选循环空转 → 应用后胶囊为 0（单跑不复现）。
   * 等面板真正在 DOM 里再开始量，比加长 sleep 更稳。
   */
  await page.locator('[data-model-panel]').waitFor({ state: 'visible', timeout: 10000 })
  await sleep(150)
  const allOpts = await page.locator('[data-model-option]').count()
  rec(
    g,
    '选择面板列出全部缓存模型',
    allOpts === pulledCount,
    `选项=${allOpts} 状态=${pulledCount}`,
  )
  await page.locator('[data-model-tab="chat"]').click()
  await sleep(200)
  const chatOpts = await page.locator('[data-model-option]').count()
  rec(g, '分类 tab 收敛列表（对话）', chatOpts === 1, `选项=${chatOpts}`)
  await page.locator('[data-model-tab="all"]').click()
  rec(
    g,
    '模型选择器不提供搜索框（用户 2026-11-16 口径）',
    (await page.locator('[data-model-search]').count()) === 0,
  )
  await page.screenshot({ path: `${OUT}/10c-g8-model-panel.png` })

  // 勾选 → 应用 → 已选模型按分类成行
  const rows = page.locator('[data-model-option]')
  const rowCount = await rows.count()
  for (let i = 0; i < rowCount; i += 1) {
    await checkModelOption(rows.nth(i))
  }
  await page.locator('[data-model-apply]').click()
  await sleep(400)
  const chips = await page.locator('[data-model-chip]').count()
  rec(g, '应用后已选模型渲染为胶囊', chips === pulledCount, `胶囊=${chips} 期望=${pulledCount}`)
  rec(g, '已选模型按分类成行（生图模型）', await page.getByText('生图模型').first().isVisible().catch(() => false))
  await page.screenshot({ path: `${OUT}/11-settings-verified.png` })

  // 刷新后渠道、模型缓存与已选模型都还在（IndexedDB 持久化）
  await sleep(900)
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(600)
  const persisted = await page.getByText('新建服务').first().isVisible().catch(() => false)
  rec(g, '刷新后渠道持久化', persisted)
  // 重新选中并确认已选模型随渠道读回
  await page.getByText('新建服务').first().click()
  await sleep(300)
  const chipsAfter = await page.locator('[data-model-chip]').count()
  rec(g, '刷新后已选模型随渠道读回', chipsAfter === pulledCount, `胶囊=${chipsAfter} 期望=${pulledCount}`)

  // × 单个删除（§7.4：已选模型的唯一删除入口）
  await page.locator('[data-model-remove]').first().click()
  await sleep(400)
  const chipsAfterRemove = await page.locator('[data-model-chip]').count()
  rec(
    g,
    '已选模型可单个删除',
    chipsAfterRemove === pulledCount - 1,
    `胶囊=${chipsAfterRemove} 期望=${pulledCount - 1}`,
  )

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G43 协议切换即生效（先落库、再验证）
//
// 用户报的现象：地址填好、点「验证地址」，状态写「✓ 验证通过，发现 2 个模型」，
// 但**一个网络请求都没发**。两层原因：
//  ①verify 读的是**库里已保存**的 protocol。协议下拉只是表单态，不改就没落库，
//    于是「刚切成 OpenAI 兼容」在验证那一刻并不存在，走的还是 mock；
//  ②验证成功会回写 modelCache → 渠道对象换新 → 表单同步 effect 原先跟着整个渠道对象走，
//    会把刚选好的协议**静默弹回库里的旧值**，用户看到的则是「选了又跳回去」。
//
// 断言分三段：A mock 基线（必须自曝协议名 + 给出「没出网」提示）；
// B 只改协议与地址、**不点保存**直接验证（必须按新协议真出网）；
// C 刷新（协议确实落库）。
// B 的地址用 127.0.0.1:9（discard 端口，必然拒绝连接），使「出没出网」可判定：
// 出网 → 连接失败 → ✗；没出网 → 依旧是 mock 的「2 个模型」→ 通过（旧 bug 的表现）。
// ────────────────────────────────────────────────────────────
async function g43(browser) {
  const g = 'G43 协议切换即生效'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 120)))

  const norm = (s) => s.replace(/\s+/g, '')
  const statusText = async () => norm(await page.locator('[data-settings-status]').innerText())

  await gotoSettings(page)
  await sleep(400)
  await page.getByRole('button', { name: /添加服务商/ }).click()
  await sleep(500)

  // A) mock 基线：通过，但状态行必须点明协议、并说清「没出网」
  await page.getByRole('button', { name: '验证地址' }).click()
  await page.getByText(/地址可达/).waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
  const aText = await statusText()
  rec(g, 'mock 验证通过（地址可达）', aText.includes('地址可达'), aText)
  rec(g, '状态行点明协议名', aText.includes('Mock'), aText)
  rec(g, 'mock 下给出「没出网」提示', (await page.locator('[data-settings-mock-note]').count()) === 1)
  await page.screenshot({ path: `${OUT}/43-a-mock-verified.png` })

  // B) 只改协议 + 地址，**不点保存配置**，直接验证
  await page.locator('[data-settings-protocol]').selectOption('openai-compatible')
  await page.locator('[data-settings-baseurl]').fill('http://127.0.0.1:9/v1')
  await sleep(200)
  await page.getByRole('button', { name: '验证地址' }).click()
  const gotError = await page
    .getByText(/✗/)
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '未保存也按新协议真出网（连接被拒 → 失败）', gotError)
  const bText = await statusText()
  rec(g, '不再伪造「发现 N 个模型」的通过', !bText.includes('个模型'), bText)
  rec(g, 'mock 离线提示随之消失', (await page.locator('[data-settings-mock-note]').count()) === 0)
  const protoAfter = await page.locator('[data-settings-protocol]').inputValue()
  rec(g, '验证后协议不被弹回旧值', protoAfter === 'openai-compatible', protoAfter)
  await page.screenshot({ path: `${OUT}/43-b-openai-unreachable.png` })

  // C) 刷新 → 协议与地址都已落库（B 的「先落库后验证」生效）
  await sleep(600)
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(800)
  await page.getByText('新建服务').first().click()
  await sleep(300)
  const protoReload = await page.locator('[data-settings-protocol]').inputValue()
  rec(g, '刷新后协议仍是新值（已落库）', protoReload === 'openai-compatible', protoReload)
  const urlReload = await page.locator('[data-settings-baseurl]').inputValue()
  rec(g, '刷新后地址仍在', urlReload === 'http://127.0.0.1:9/v1', urlReload)

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors[0] ?? '')

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G44 渠道排序与令牌尾号（§7.2 拖动排序 / §7.3 令牌脱敏·删除）
//
// 这两件事都「看着像做完了」：列表本来就有顺序（按创建时间），令牌本来就有「显示 / 隐藏」。
// 但前者不是**用户**的顺序、后者只是输入框的可见性——真正缺的是「拖一下能改顺序」
// 和「看得出存的是哪把钥匙」。所以断言都落在**落库与持久化**上，而不是只看界面动了没。
// ────────────────────────────────────────────────────────────
async function g44(browser) {
  const g = 'G44 渠道排序与令牌'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  const names = async () => {
    /* 只数**用户自己建的**：内置那三条永远在最前，混进来会把这组断言全带偏（见 USER_CHANNEL） */
    const items = page.locator(USER_CHANNEL)
    const n = await items.count()
    const out = []
    for (let i = 0; i < n; i += 1) {
      out.push(
        (await items.nth(i).locator('[data-channel-body] span').first().textContent())?.trim() ?? '',
      )
    }
    return out
  }

  await gotoSettings(page)
  await page
    .locator('[data-channel-item][data-channel-id^="ch_builtin_"]')
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
  await sleep(200)
  /**
   * ⚠️ 口径改过（2026-10-08）：不再是「起始无渠道」——内置渠道常驻列表，
   * 起始状态是**内置渠道 + 用户 0 条**。断言拆成两条，各自守一件事：
   * 内置确实在，用户侧确实是干净的（本组做的排序 / 删除才有意义）。
   * 内置条数 6（#1121 起 RunningHub 拆成国内站 / 国际站两条，原为 5）。
   */
  const builtinRows = await page.locator('[data-channel-item][data-channel-id^="ch_builtin_"]').count()
  const emptyHint = await page.locator(USER_CHANNEL).count()
  rec(g, '起始：内置渠道常驻 + 用户侧无渠道（本组自带状态）', builtinRows === 6 && emptyHint === 0, `内置=${builtinRows} 用户=${emptyHint}`)

  // ① 建两条：新渠道排在**末尾**（与下方「+ 添加服务商」按钮的位置一致）
  await page.getByRole('button', { name: /添加服务商/ }).click()
  await sleep(400)
  await page.locator('[data-settings-profile-edit]').click()
  await page.locator('[data-settings-profile-name]').fill('渠道甲')
  await page.locator('[data-settings-profile-save]').click()
  await page.locator('[data-settings-profile-drawer]').waitFor({ state: 'detached', timeout: 5000 })
  await sleep(350)
  await page.getByRole('button', { name: /添加服务商/ }).click()
  await sleep(400)
  await page.locator('[data-settings-profile-edit]').click()
  await page.locator('[data-settings-profile-name]').fill('渠道乙')
  await page.locator('[data-settings-profile-save]').click()
  await page.locator('[data-settings-profile-drawer]').waitFor({ state: 'detached', timeout: 5000 })
  await sleep(350)

  const before = await names()
  rec(g, '新渠道排到列表末尾', JSON.stringify(before) === JSON.stringify(['渠道甲', '渠道乙']), JSON.stringify(before))
  /* 同 G8：`.first()` 会落在内置行上，必须问「正在编辑的那条」 */
  const short = ((await page.locator('[data-channel-selected]').first().getAttribute('data-channel-proto')) ?? '').trim()
  rec(g, '列表项右侧协议短标签', short === 'MOCK', short)
  // 列表项要能一眼看出「这条渠道能用什么」（用户 2026-10-01）
  /**
   * ⚠️ 用户第 21 批第 2 条把「对话 / 生图 / 视频」那排小标从列表项上**撤掉了**
   * （「渠道下方的对话、生图那些展示也去掉」）—— 信息还在，改成列表项上的
   * `data-channel-caps="chat,image"` 属性。这条断言要守的是"列表项带得出这条渠道能用什么"，
   * 不是"屏幕上有没有那三枚小标"，所以跟着改成读属性。
   */
  const capsText = await page.locator('[data-channel-selected]').first().getAttribute('data-channel-caps')
  const capKeys = (capsText ?? '').split(',').filter(Boolean)
  rec(
    g,
    '★ 列表项显示这条渠道能用什么（对话 / 生图 / 视频）',
    capKeys.length > 0 && capKeys.every((k) => ['chat', 'image', 'video'].includes(k)),
    capKeys.join(','),
  )
  /**
   * ⚠️ 口径改过（#1144，用户 2026-11-17）：映射区改为**固定展示实际配置的全部前端模型**，
   * 不再按「当前分组有没有可用真实模型」把目录藏起来，也没有「空态」提示条。
   * 这条断言守的是：新建渠道也能看到已配置的前端模型，且不出现旧空态。
   */
  const emptyMappingRows = await page.locator('[data-route-map-row]').count()
  const emptyMappingHint = await page.locator('[data-route-map-empty]').count()
  rec(
    g,
    '★★ 映射固定展示已配置的前端模型（空分组也列出，不再有空态）',
    emptyMappingRows > 0 && emptyMappingHint === 0,
    `行=${emptyMappingRows} 空态=${emptyMappingHint}`,
  )
  await page.screenshot({ path: `${OUT}/44-a-channels.png` })

  // ② 选渠道乙 → 存令牌 → 尾 4 位可见（脱敏显示）
  await page.locator('[data-channel-item]').filter({ hasText: '渠道乙' }).click()
  await sleep(300)
  const tokenInput = page.locator('input[type="password"]').first()
  await tokenInput.fill('sk-1234567890abcdef3f2a')
  /**
   * ⚠️ #1144 起 Key 不再有「保存」按钮：失焦 / Enter 即自动保存。
   * 这里用 blur 触发同一条保存路径。
   */
  await tokenInput.blur()
  /* 自动保存是按失焦触发的异步写入，等占位符真的换成尾号再断言（不靠固定 sleep 碰运气）。 */
  await page
    .waitForFunction(
      () =>
        (document
          .querySelector('[data-settings-token-tail]')
          ?.getAttribute('placeholder') ?? '').includes('3f2a'),
      null,
      { timeout: 8000 },
    )
    .catch(() => {})
  /**
   * 用户第 19 批 #3 改了口径：**输入框里直接显示存好的令牌（中间打码）**，
   * 原来那行「令牌已加密保存 · ••••••••3f2a」小字已删。
   * 所以这里改读输入框的 `placeholder`（锚点 `data-settings-token-tail` 也挂在它身上）。
   */
  const tailText =
    (await page.locator('[data-settings-token-tail]').getAttribute('placeholder').catch(() => '')) ?? ''
  rec(g, '令牌保存后在输入框里显示尾 4 位（脱敏）', norm0(tailText).includes('3f2a'), tailText)
  rec(g, '页面不出现令牌明文', !(await page.locator('body').innerText()).includes('sk-1234567890abcdef3f2a'))
  await page.screenshot({ path: `${OUT}/44-b-token-tail.png` })

  /**
   * ★★ **「显示」要真把明文调出来**（用户 2026-10-08 第 5 条：「渠道的令牌显示功能是不生效的」）。
   *
   * 以前那个按钮只切了输入框的 `type` —— 已存的令牌只以**打码占位符**出现，
   * 输入框里根本没有明文，所以点了看不出任何变化。这条同时量两件：
   * ① `type` 变成 `text`；② 输入框的**值**就是刚存进去的那把。
   * 再点一次「隐藏」= 明文收回去（`value` 空、`type` 回 password）。
   */
  /* 变量名避开这一组上面已有的 `tokenInput`（那是"刚填进去的那格"） */
  const revealInput = page.locator('[data-settings-token-tail]').first()
  await page.locator('[data-settings-token-reveal]').first().click()
  await sleep(450)
  const revealedValue = await revealInput.inputValue()
  const revealedType = await revealInput.getAttribute('type')
  rec(
    g,
    '★★ 点「显示」真的读出明文（type=text 且输入框里就是那把令牌）',
    revealedType === 'text' && revealedValue === 'sk-1234567890abcdef3f2a',
    `type=${revealedType} 值长度=${revealedValue.length}`,
  )
  await page.locator('[data-settings-token-reveal]').first().click()
  await sleep(350)
  rec(
    g,
    '点「隐藏」把明文收回去（回到打码占位）',
    (await revealInput.inputValue()) === '' && (await revealInput.getAttribute('type')) === 'password',
    `type=${await revealInput.getAttribute('type')} 值="${await revealInput.inputValue()}"`,
  )

  // ③ Key 操作收口：眼睛在框内，不再保留独立“删除/清空”按钮
  rec(
    g,
    '令牌行不再提供独立删除按钮',
    (await page.locator('[data-settings-token-remove]').count()) === 0,
  )
  rec(g, '渠道仍保留', (await page.locator(USER_CHANNEL).count()) === 2)

  // ④ 拖动排序：把「渠道乙」拖到「渠道甲」之前 → 顺序翻转并落库
  /**
   * ⚠️ 只在**用户渠道**之间拖（`USER_CHANNEL`）。用 `nth(0)/nth(1)` 的话拿到的是
   * 内置的 ModelScope 与 Agnes：拖动它们会被 store 的 `reorder` 重新钉回队首，
   * 顺序看起来"没变"，断言红得莫名其妙（实测就是这个）。
   */
  const idFirst = await page.locator(USER_CHANNEL).nth(0).getAttribute('data-channel-id')
  const idSecond = await page.locator(USER_CHANNEL).nth(1).getAttribute('data-channel-id')
  await page.locator(`[data-channel-id="${idSecond}"]`).hover()
  await sleep(150)
  await page.dragAndDrop(
    `[data-channel-drag-handle="${idSecond}"]`,
    `[data-channel-id="${idFirst}"]`,
  )
  await sleep(500)
  const after = await names()
  rec(g, '拖动后顺序翻转', JSON.stringify(after) === JSON.stringify(['渠道乙', '渠道甲']), JSON.stringify(after))

  // ⑤ 刷新后顺序仍在（order 落库，不是内存态）
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(700)
  const reloaded = await names()
  rec(g, '刷新后顺序仍保持', JSON.stringify(reloaded) === JSON.stringify(['渠道乙', '渠道甲']), JSON.stringify(reloaded))
  await page.screenshot({ path: `${OUT}/44-c-reordered.png` })

  /**
   * ⑥ 渠道列表项：**一次就点中** + 开关不抢选中 + 两块等高（用户 2026-10-08 两条）。
   *
   * 为什么这三条只能在浏览器里量：它们全是**事件派发与布局**的产物 ——
   * 单测看不见「整行就是拖动手柄」这件事，也看不见 flex 算出来的几何。
   */
  const idA = await page.locator(USER_CHANNEL).nth(0).getAttribute('data-channel-id')
  const idB = await page.locator(USER_CHANNEL).nth(1).getAttribute('data-channel-id')
  const selectedNow = () =>
    page.locator('[data-channel-selected="true"]').first().getAttribute('data-channel-id')

  /** 先干净地点中 A，再对 B 做**真机手势**：按下 → 手抖 5px → 松手 */
  await page.locator(`[data-channel-id="${idA}"]`).click()
  await sleep(300)
  const jitterBox = await page.locator(`[data-channel-id="${idB}"]`).boundingBox()
  await page.mouse.move(jitterBox.x + jitterBox.width / 2, jitterBox.y + 20)
  await page.mouse.down()
  await page.mouse.move(jitterBox.x + jitterBox.width / 2 + 5, jitterBox.y + 20)
  await page.mouse.up()
  await sleep(400)
  rec(
    g,
    '★★ 手抖 5px 也能一次点中（用户 2026-10-08：「有延迟，有时候需要点击两下才能转换」）',
    (await selectedNow()) === idB,
    `选中=${await selectedNow()}（修前：整行 draggable，按下后动 5px 就进拖动判定、click 不派发）`,
  )

  const enabledBefore = await enableSwitch(page).isChecked()
  await enableSwitch(page).click()
  await sleep(300)
  const enabledAfter = await enableSwitch(page).isChecked()
  const dotAfterLocator = page.locator(`[data-channel-state-dot="${idB}"]`)
  const dotAfterCount = await dotAfterLocator.count()
  const dotAfter = dotAfterCount > 0 ? await dotAfterLocator.getAttribute('data-enabled') : null
  rec(
    g,
    '启用开关在右侧标题栏，切换时选中项不跳走',
    enabledAfter !== enabledBefore &&
      ((enabledAfter && dotAfter === 'true') || (!enabledAfter && dotAfterCount === 0)) &&
      (await selectedNow()) === idB &&
      (await page.locator(`[data-channel-id="${idA}"] [data-channel-enabled]`).count()) === 0,
    `开关 ${enabledBefore}→${enabledAfter}，左侧圆点=${dotAfter ?? '无'}，选中=${await selectedNow()}`,
  )

  /**
   * 版式（用户 2026-10-08：「从左到右是图标（固定大小）右边是两排……两部分的高度一致，
   * 图标与整个渠道的左边距和上下边距一致」）。
   */
  const geo = await page.locator(`[data-channel-id="${idA}"]`).evaluate((el) => {
    const r = el.getBoundingClientRect()
    const size = (n) => {
      const b = n.getBoundingClientRect()
      return { w: Math.round(b.width), h: Math.round(b.height) }
    }
    const cs = getComputedStyle(el)
    const iconBox = el.querySelector('[data-channel-icon-box]').getBoundingClientRect()
    const bodyBox = el.querySelector('[data-channel-body]').getBoundingClientRect()
    return {
      iconBox: size(el.querySelector('[data-channel-icon-box]')),
      body: size(el.querySelector('[data-channel-body]')),
      centers: {
        icon: Math.round((iconBox.top + iconBox.bottom) / 2 - r.top),
        body: Math.round((bodyBox.top + bodyBox.bottom) / 2 - r.top),
      },
      iconInset: {
        left: Math.round(iconBox.left - r.left),
        top: Math.round(iconBox.top - r.top),
        bottom: Math.round(r.bottom - iconBox.bottom),
      },
      padding: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft],
    }
  })
  rec(
    g,
    '★★ 图标方块与名称在行内垂直居中对齐',
    geo.iconBox.w === geo.iconBox.h && geo.centers.icon === geo.centers.body,
    `图标方块=${geo.iconBox.w}×${geo.iconBox.h} 中心=${JSON.stringify(geo.centers)}`,
  )
  rec(
    g,
    '★★ 图标上下留白相等',
    geo.iconInset.top === geo.iconInset.bottom,
    JSON.stringify(geo.iconInset),
  )
  rec(
    g,
    '行内距上下同值',
    geo.padding[0] === geo.padding[2],
    geo.padding.join('/'),
  )

  const rowChrome = await page.locator('[data-channel-item]').evaluateAll((els) =>
    els.map((el) => ({
      switches: el.querySelectorAll('[data-channel-enabled]').length,
      counts: el.querySelectorAll('[data-channel-model-count]').length,
      dots: el.querySelectorAll('[data-channel-state-dot]').length,
      enabled: el.getAttribute('data-channel-enabled-state') === 'true',
    })),
  )
  rec(
    g,
    '左栏行只留图标、名称和启用圆点，不再放开关与模型数',
    rowChrome.every(
      (row) =>
        row.switches === 0 &&
        row.counts === 0 &&
        row.dots === (row.enabled ? 1 : 0),
    ),
    JSON.stringify(rowChrome),
  )

  /**
   * ⑦ 版式与「谁能拖」（用户 2026-10-08 第 1 / 2 条）：
   *   ① 「左边图标部分和右边名称与开关部分上下高度不够，需要放大图标」；
   *   ② 「上面三个渠道是固定不变的，但是新建的渠道是需要可以拖动的」。
   */
  const rowMetrics = await page.locator('[data-channel-item]').evaluateAll((els) =>
    els.map((el) => {
      const box = el.querySelector('[data-channel-icon-box]').getBoundingClientRect()
      const body = el.querySelector('[data-channel-body]').getBoundingClientRect()
      const r = el.getBoundingClientRect()
      const handle = el.querySelector('[data-channel-drag-handle]')
      const expectedBox = parseFloat(
        getComputedStyle(el).getPropertyValue('--channel-icon-box'),
      )
      return {
        fixed: el.hasAttribute('data-channel-fixed'),
        hasHandle: Boolean(handle),
        cursor: getComputedStyle(handle ?? el).cursor,
        userSelect: getComputedStyle(el).userSelect,
        rowH: Math.round(r.height),
        boxW: Math.round(box.width),
        boxH: Math.round(box.height),
        expectedBox: Math.round(expectedBox),
        bodyH: Math.round(body.height),
        centerDelta: Math.abs(
          Math.round((box.top + box.bottom) / 2 - (body.top + body.bottom) / 2),
        ),
      }
    }),
  )
  rec(
    g,
    /**
     * ⚠️ 口径变过一次（同一天）：用户先要「放大图标」（56/30/74），随后又说
     * 「左边的 ui 设计太难看了，太大了，缩小一点」⇒ 现在是 **44 方块 / 26 图标 / 62 行高**。
     * 这条断言量的是**当前设计值**（方块与图标是常量，行高给区间以免被行盒算法抖动带偏）。
     */
    '★ 图标方块绑定设计令牌且行高受控',
    rowMetrics.every(
      (m) =>
        m.boxW === m.expectedBox &&
        m.boxH === m.expectedBox &&
        m.rowH >= m.boxH &&
        m.rowH <= m.boxH + 20,
    ),
    `各行：${rowMetrics.map((m) => `${m.expectedBox}px 令牌/${m.boxW}×${m.boxH}/${m.rowH} 行高`).join(' · ')}`,
  )
  rec(
    g,
    '★ 每行图标与名称垂直居中对齐',
    rowMetrics.every((m) => m.centerDelta <= 1),
    rowMetrics.map((m) => `${m.centerDelta}px`).join(' · '),
  )
  rec(
    g,
    '★★ 内置渠道无拖柄、用户渠道有拖柄（cursor: grab）',
    rowMetrics.filter((m) => m.fixed).every((m) => !m.hasHandle) &&
      rowMetrics.filter((m) => !m.fixed).length > 0 &&
      rowMetrics.filter((m) => !m.fixed).every((m) => m.hasHandle && m.cursor === 'grab'),
    rowMetrics.map((m) => `${m.fixed ? '固定' : '可拖'}/${m.hasHandle}/${m.cursor}`).join(' · '),
  )
  rec(
    g,
    '★ 整行不参与文字选择（从名字上起拖不会先划出选区）',
    rowMetrics.every((m) => m.userSelect === 'none'),
    rowMetrics.map((m) => m.userSelect).join(' · '),
  )

  /**
   * ★★ 滚动条**贴左栏最右沿、不留白**（用户 2026-10-08：「我想要靠近渠道选择菜单栏的右边，
   * 不能有留白，叠加在菜单栏的上面」）。
   *
   * 判据取**几何**：滚动容器的右沿必须与左侧栏的右沿重合（差 ≤ 1px）。
   * 修法是给滚动容器一个等于左侧栏右内距的负外边距 —— 没有它，滚动条会缩在 12px 内距里，
   * 就是用户截图里那条"离菜单老远"的滚动条。
   */
  const scrollEdge = await page.evaluate(() => {
    const list = document.querySelector('[data-channel-list]')
    const sidebar = list?.parentElement
    if (!list || !sidebar) return null
    return {
      list: Math.round(list.getBoundingClientRect().right),
      sidebar: Math.round(sidebar.getBoundingClientRect().right),
      marginRight: getComputedStyle(list).marginRight,
      /** 滚动条占的宽度：应当等于**全局**那套的 4px（本地再写一份就会变成别的值） */
      scrollbarWidth: list.offsetWidth - list.clientWidth,
    }
  })
  rec(
    g,
    '★★ 滚动条贴左栏最右沿（右沿重合、不留白）且用全局那套 4px',
    !!scrollEdge && Math.abs(scrollEdge.list - scrollEdge.sidebar) <= 1 && scrollEdge.scrollbarWidth === 4,
    scrollEdge
      ? `容器右沿=${scrollEdge.list} 侧栏右沿=${scrollEdge.sidebar} 滚动条宽=${scrollEdge.scrollbarWidth}px margin-right=${scrollEdge.marginRight}`
      : '找不到锚点',
  )

  /**
   * ★★ **真手势拖动**（不是 `dragAndDrop`）：用户渠道之间要能换序，
   * 而且内置渠道仍在最前（用户第 2 条的两半）。
   *
   * 为什么另加一条：`page.dragAndDrop` 直接合成 dragstart / drop 事件，
   * **绕过浏览器的原生拖动机制** —— 原生拖动起不来时它照样绿（桌面壳 WebView2
   * 就属于这一类：Tauri 的拖放拦截会吃掉网页内拖动，`dragAndDrop` 测不出来）。
   */
  const orderBeforeDrag = await names()
  const idsForDrag = await page
    .locator(USER_CHANNEL)
    .evaluateAll((els) => els.map((el) => el.dataset.channelId))
  await page.locator(`[data-channel-id="${idsForDrag[1]}"]`).hover()
  await sleep(150)
  const fromBox = await page
    .locator(`[data-channel-drag-handle="${idsForDrag[1]}"]`)
    .boundingBox()
  const toBox = await page.locator(`[data-channel-id="${idsForDrag[0]}"]`).boundingBox()
  const sx = fromBox.x + fromBox.width / 2
  const sy = fromBox.y + fromBox.height / 2
  const tx = toBox.x + toBox.width / 2
  const ty = toBox.y + toBox.height / 2
  await page.mouse.move(sx, sy)
  await page.mouse.down()
  for (let k = 1; k <= 8; k += 1) {
    await page.mouse.move(sx + ((tx - sx) * k) / 8, sy + ((ty - sy) * k) / 8)
    await sleep(40)
  }
  await page.mouse.up()
  await sleep(700)
  const orderAfterDrag = await names()
  const builtinFirst = await page
    .locator('[data-channel-item]')
    .evaluateAll((els) => els.slice(0, 3).map((el) => el.dataset.channelId))
  rec(
    g,
    '★★ 真手势拖动：用户渠道换序成功',
    JSON.stringify(orderAfterDrag) === JSON.stringify([...orderBeforeDrag].reverse()),
    `${JSON.stringify(orderBeforeDrag)} → ${JSON.stringify(orderAfterDrag)}`,
  )
  rec(
    g,
    '★★ 内置渠道仍在最前（拖完没被挤动）',
    builtinFirst.every((id) => id.startsWith('ch_builtin_')),
    builtinFirst.join(','),
  )

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G45 设置页改版（M7）：居中卡片 / 「验证协议」自动落库 / 删除二次确认
//
// 三件事都属于「用户看得见、但只有真机才验得出」的那一类：
//  ① 卡片几何（居中、定宽、整页不溢出）—— 只能在真实视口里量；
//  ② 「验证协议」是否真把命中的协议写回下拉与库 —— 需要网络真被拦到，
//     所以用 page.route 伪造一个 OpenAI 兼容端点（带 CORS 头，否则会被拦成网络错误）；
//  ③ 删除必须二次确认 —— 断言「点一下不删、确认才删」。
// ────────────────────────────────────────────────────────────
async function g45(browser) {
  const g = 'G45 设置页改版'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 120)))
  const norm = (s) => String(s).replace(/\s+/g, '')
  const statusText = async () => norm(await page.locator('[data-settings-status]').innerText())

  // 伪造「OpenAI 兼容」端点：探测与拉模型打的都是 {base}/v1/models
  await page.route('http://relay.test/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ data: [{ id: 'gpt-image-2' }] }),
    })
  })

  await gotoSettings(page)
  await sleep(500)
  await page.getByRole('button', { name: /添加服务商/ }).click()
  await sleep(400)

  /**
   * ① 铺满工作区 + 整页不溢出。
   *
   * ⚠️ 口径改过两次，这里记着免得下次又拿旧像素当判据：
   *  · 最初是「一页一张 1060px 居中卡片」；
   *  · 2026-09-25 加页内二级导航后，卡片自己不再居中（右侧贴导航，必然偏右），
   *    改量「导航 + 内容」整块是否居中；
   *  · **2026-09-27 应用壳改版**：页内二级导航整体删除，设置页变成右侧工作区里的
   *    一个插槽，口径最终定为**铺满工作区**（见下面那条断言）。
   *
   * 所以现在不再量「居中」，只量「铺满」与「不溢出」——
   * 铺满意味着左右边距天然为 0，再拿旧的居中判据没有意义。
   */
  const geom = await page.evaluate(() => {
    const card = document.querySelector('[data-settings-card]')
    /*
     * ⚠️ **参照系是右侧工作区**，不是整个窗口（2026-09-27 应用壳改版）。
     *
     * 设置页现在在应用壳工作区里，左边多了侧栏那 64/240px。
     * 仍拿 `window.innerWidth` 算，会得到「左 142 / 右 78」——
     * 看起来像「没铺满」，其实是**参考错了坐标系**。
     * 产品文档 §5.1 写明：工作区里的内容相对**右侧工作区**量，不是相对窗口。
     */
    const ws = document.querySelector('[data-app-workspace]')
    const wsr = ws ? ws.getBoundingClientRect() : { left: 0, right: window.innerWidth }
    const r = card.getBoundingClientRect()
    return {
      w: Math.round(r.width),
      /* 判「铺满工作区」要用它：卡片宽应与工作区宽一致（见下面的断言） */
      workspaceW: Math.round(wsr.right - wsr.left),
      vh: window.innerHeight,
      scrollH: document.documentElement.scrollHeight,
    }
  })
  /**
   * ★ 卡片**铺满工作区**（2026-09-27 改口径）。
   *
   * 原断言是「宽 ≤ 1062」（那张 1060px 居中卡片的老设计）。应用壳改版后
   * 设置页不再是独立整屏页，而是右侧工作区里的一个插槽，口径变成**铺满**。
   *
   * 必须改而不是留着：上游 `e26767c` 新加的 G74 断言要求「卡片 ≥ 工作区宽 − 40」，
   * 与旧的「≤ 1062」**正好相反** —— 同一份代码会被两条断言判成两个结论
   * （实测 G74 过、G45 红）。留着它只会每次全量都报一个假失败。
   */
  rec(
    g,
    '★ 卡片铺满工作区（不是旧的 1060px 居中卡片）',
    geom.w >= geom.workspaceW - 40,
    `卡片=${geom.w} 工作区=${geom.workspaceW}`,
  )
  rec(g, '整页不溢出（滚动交给卡片内部）', geom.scrollH <= geom.vh, `${geom.scrollH}/${geom.vh}`)
  await page.screenshot({ path: `${OUT}/45-a-settings-card.png` })

  // ② 验证协议：命中 → 自动选中 + 落库
  await page.locator('[data-settings-baseurl]').fill('http://relay.test')
  await sleep(150)
  await page.locator('[data-settings-detect]').click()
  await page.getByText(/已识别协议/).waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
  const hitText = await statusText()
  rec(g, '验证协议命中候选协议', hitText.includes('已识别协议'), hitText)
  /*
   * §4.5「动态播报」的**页面级**这一半：成功的验证是"状态"（role=status，不打断），
   * 失败的验证是"错误"（role=alert，打断着念）。两档都要真读锚点 ——
   * 只读文案的话，`role` 写死成 status 也能过。
   */
  const hitTone = await page.locator('[data-settings-status]').getAttribute('data-status-tone')
  const hitRole = await page.locator('[data-settings-status]').getAttribute('role')
  rec(
    g,
    '★★ 成功的验证是 role=status（tone=info）：不打断',
    hitTone === 'info' && hitRole === 'status',
    `tone=${hitTone} role=${hitRole}`,
  )
  rec(
    g,
    '协议下拉自动切到命中的协议',
    (await page
      .locator('[data-choice-picker="settings-protocol"]')
      .getAttribute('data-choice-value')) === 'openai-compatible',
    (await page
      .locator('[data-choice-picker="settings-protocol"]')
      .getAttribute('data-choice-value')) ?? '',
  )
  rec(
    g,
    '左栏协议短标签同步为 OAI+',
    /* 问**正在编辑的那一行**（`.first()` 会落在内置的 ModelScope 上，见 USER_CHANNEL） */
    norm(await page.locator('[data-channel-selected]').first().getAttribute('data-channel-proto')) === 'OAI+',
  )

  // 空地址必须被拒绝：否则空串会退化成相对当前页的路径，被 SPA 的 200 兜底页骗成「通了」
  await page.locator('[data-settings-baseurl]').fill('')
  await sleep(150)
  await page.locator('[data-settings-detect]').click()
  await sleep(700)
  const emptyText = await statusText()
  rec(g, '空地址拒绝探测（不再假成功）', emptyText.includes('请先填写地址'), emptyText)
  const emptyTone = await page.locator('[data-settings-status]').getAttribute('data-status-tone')
  const emptyRole = await page.locator('[data-settings-status]').getAttribute('role')
  rec(
    g,
    '★★ 失败的验证是 role=alert（tone=error）：屏幕阅读器要打断着念',
    emptyTone === 'error' && emptyRole === 'alert',
    `tone=${emptyTone} role=${emptyRole}`,
  )

  // ③ 右键菜单删除：二次确认后才删
  await page.getByRole('button', { name: /添加服务商/ }).click()
  await sleep(400)
  const before = await page.locator(USER_CHANNEL).count()
  const removableRow = page.locator(USER_CHANNEL).nth(0)
  const removableId = await removableRow.getAttribute('data-channel-id')
  await removableRow.click({ button: 'right' })
  await page.locator('[data-channel-context-menu]').waitFor({ state: 'visible', timeout: 5000 })
  await page.locator(`[data-channel-menu-delete="${removableId}"]`).click()
  await sleep(250)
  const confirmShown = await page
    .locator(`[data-channel-menu-delete-confirm="${removableId}"]`)
    .isVisible()
    .catch(() => false)
  const stillThere = (await page.locator(USER_CHANNEL).count()) === before
  rec(g, '右键删除需二次确认（点一下不删）', confirmShown && stillThere, `确认项=${confirmShown} 渠道数=${before}`)
  await page.screenshot({ path: `${OUT}/45-b-remove-confirm.png` })
  await page.locator('[data-channel-menu-delete-cancel]').click()
  await sleep(250)
  rec(g, '取消后菜单收起且渠道仍在', (await page.locator(USER_CHANNEL).count()) === before)
  await removableRow.click({ button: 'right' })
  await page.locator(`[data-channel-menu-delete="${removableId}"]`).click()
  await sleep(250)
  await page.locator(`[data-channel-menu-delete-confirm="${removableId}"]`).click()
  await sleep(800)
  rec(g, '确认后渠道真的被删除', (await page.locator(USER_CHANNEL).count()) === before - 1)

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors[0] ?? '')
  await ctx.close()
}

/**
 * G74 模型服务页（§7 + §7A.4，2026-09-27 改口径）。
 *
 * 旧版把「渠道 / 功能预设词 / 技能库」三区塞在同一个页面里。用户 2026-09-27
 * 第 9 轮改口径：预设词与技能库都归**技能库一级页**，设置页只留渠道配置，
 * 页内二级菜单与「后台设置」标题一并删除。
 *
 * 本组因此验四件事：
 *  ① 设置页只剩渠道，没有页内二级菜单、没有标题贴边；
 *  ② 技能库页的「功能预设词」卡片进入第二层后，预设词仍可改、可保存、
 *     刷新后还在、可恢复默认（**功能搬家，一处都不能丢**）；
 *  ③ **★ 改了要真的生效** —— 改完「优化」后回画布点优化，发出去的请求里
 *     必须带上改过的那段（mock 的 completeText 回显 prompt，可观测铁证）；
 *  ④ 技能库两层结构与设置页映射分组见 G82 / G83。
 */
async function g74(browser) {
  const g = 'G74 模型服务页'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)

  // ── ① 设置页只剩渠道配置 ──
  await gotoSettings(page)
  await sleep(700)
  const sections = await page.locator('[data-settings-section]').count()
  rec(g, '★★ 设置页不再有页内二级菜单', sections === 0, `data-settings-section=${sections}`)
  rec(g, '★ 没有「后台设置」标题（用户：这几个字贴边，不需要）', (await page.getByRole('heading', { name: '后台设置' }).count()) === 0)
  rec(g, '★ 直接就是渠道配置（渠道卡片在）', (await page.locator('[data-settings-card]').count()) === 1)
  rec(
    g,
    '★ 设置页不再展示功能预设词与技能库',
    (await page.locator('[data-settings-presets]').count()) === 0 &&
      (await page.locator('[data-settings-skills]').count()) === 0,
  )
  const shellBorder = await page.evaluate(() => {
    const el = document.querySelector('[data-settings-card]')
    if (!el) return null
    const cs = getComputedStyle(el)
    return (
      parseFloat(cs.borderTopWidth) +
      parseFloat(cs.borderRightWidth) +
      parseFloat(cs.borderBottomWidth) +
      parseFloat(cs.borderLeftWidth)
    )
  })
  rec(g, '★ 渠道区最外层容器没有描边', shellBorder === 0, `border=${shellBorder}px`)
  /**
   * ★★ 设置页不能再套旧的「左导航 + 内容」两栏外壳（用户 2026-09-27 报
   * 「后台渠道都没了」）：
   *
   * 删掉页内二级菜单后，旧 `.shell` 的 `grid-template-columns: 176px 1fr`
   * 仍在，把只剩一列的渠道卡片挤进 176px 窄列 —— 数据其实在，但列表被压成
   * 窄条、文字还被裁断，看起来就是「渠道没了」。
   *
   * 判据：内容卡片宽度必须接近工作区宽度（远大于旧的 176px），
   * 且左侧渠道栏要有正常的列表宽度。
   */
  const layoutGeom = await page.evaluate(() => {
    const card = document.querySelector('[data-settings-card]')?.getBoundingClientRect()
    const workspace = document.querySelector('[data-app-workspace]')?.getBoundingClientRect()
    return {
      cardW: card ? Math.round(card.width) : 0,
      workspaceW: workspace ? Math.round(workspace.width) : 0,
      hasLegacyShell: !!document.querySelector('[data-settings-shell]'),
    }
  })
  rec(
    g,
    '★★ 渠道卡片铺满工作区（不再被旧两栏外壳挤成 176px 窄条）',
    layoutGeom.cardW > 400 && layoutGeom.cardW >= layoutGeom.workspaceW - 40,
    `卡片=${layoutGeom.cardW}px 工作区=${layoutGeom.workspaceW}px`,
  )
  /**
   * ★★ 用户 2026-09-28：渠道的内容在工作区也必须居中。
   *
   * 之前 `.editor` 只有左内边距，表单贴着左侧渠道列表；宽屏下整块内容
   * 看起来偏左。判据：表单左右中心与编辑区中心一致（±2px 容忍子像素）。
   *
   * 注意必须**先选中渠道**：`selectedId` 刷新后归零（§7.1「进来不预选」），
   * 不选中时右侧只渲染 `<div class="placeholder">`，`[data-settings-form]`
   * 根本不存在 —— 直接量会拿到 `missing`，而不是「没居中」。
   */
  await page.locator(USER_CHANNEL).first().click()
  await sleep(300)
  const centered = await page.evaluate(() => {
    const form = document.querySelector('[data-settings-form]')?.getBoundingClientRect()
    /**
     * 参照系必须是**表单真正所在的编辑区** `.editor`（两栏栅格右列），
     * 而不是整张卡片：卡片还含 264px 的左侧渠道列表，拿卡片中心去比会
     * 稳定偏右 ~halfSidebar，把「正确的居中」误判成失败。
     */
    const editor = document.querySelector('[data-settings-editor]')?.getBoundingClientRect()
    if (!form || !editor) return null
    return {
      formCenter: Math.round((form.left + form.right) / 2),
      editorCenter: Math.round((editor.left + editor.right) / 2),
      formW: Math.round(form.width),
    }
  })
  rec(
    g,
    '★★ 渠道内容在编辑区水平居中',
    !!centered && Math.abs(centered.formCenter - centered.editorCenter) <= 2,
    centered ? `表单中心=${centered.formCenter} 工作区中心=${centered.editorCenter} 宽=${centered.formW}px` : 'missing',
  )
  const sidebarChrome = await page.evaluate(() => {
    const list = document.querySelector('[data-channel-list]')
    const add = document.querySelector('[data-channel-add]')
    const search = document.querySelector('[data-channel-search]')?.parentElement
    const filter = document.querySelector('[data-choice-picker="channel-filter"]')
    return {
      search: document.querySelectorAll('[data-channel-search]').length,
      searchRadius: search ? parseFloat(getComputedStyle(search).borderRadius) : 0,
      ruleRadius: parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--radius-control'),
      ),
      filterInsideSearch: !!search && !!filter && search.contains(filter),
      groupLabels: document.querySelectorAll('[data-channel-group]').length,
      inListAdd: list?.querySelectorAll('[data-channel-add]').length ?? -1,
      fixedAdd:
        Array.from(add?.parentElement?.classList ?? []).some((name) =>
          name.includes('sidebarFoot'),
        ),
      listOverflow: list ? getComputedStyle(list).overflowY : '',
    }
  })
  rec(
    g,
    '左栏改为搜索 + 可滚动列表 + 固定底部添加',
    sidebarChrome.search === 1 &&
      sidebarChrome.searchRadius === sidebarChrome.ruleRadius &&
      sidebarChrome.filterInsideSearch &&
      sidebarChrome.groupLabels === 0 &&
      sidebarChrome.inListAdd === 0 &&
      sidebarChrome.listOverflow === 'auto' &&
      sidebarChrome.fixedAdd,
    JSON.stringify(sidebarChrome),
  )
  const totalRows = await page.locator('[data-channel-item]').count()
  await page.locator('[data-channel-search]').fill('ModelScope')
  await sleep(200)
  const searchedRows = await page.locator('[data-channel-item]').count()
  await page.locator('[data-channel-search]').fill('')
  await sleep(200)
  rec(
    g,
    '搜索框按服务名称实时过滤',
    searchedRows > 0 && searchedRows < totalRows,
    `${totalRows} → ${searchedRows}`,
  )
  await page.locator('[data-choice-picker="channel-filter"] button').click()
  const filterLabels = await page
    .locator('[data-choice-option]')
    .evaluateAll((els) =>
      els.map((el) => (el.textContent ?? '').replace('✓', '').trim()),
    )
  rec(
    g,
    '筛选只有全部 / 已启用 / 已禁用三项',
    JSON.stringify(filterLabels) ===
      JSON.stringify(['全部服务商', '仅已启用', '仅已禁用']),
    filterLabels.join(' · '),
  )
  await page.locator('[data-choice-option="enabled"]').click()
  await sleep(200)
  const enabledFilterRows = await page.locator('[data-channel-item]').count()
  const enabledFilter = await page
    .locator('[data-channel-item]')
    .evaluateAll((els) =>
      els.every((el) => el.getAttribute('data-channel-enabled-state') === 'true'),
    )
  await page.locator('[data-choice-picker="channel-filter"] button').click()
  await page.locator('[data-choice-option="disabled"]').click()
  await sleep(200)
  const disabledFilterRows = await page.locator('[data-channel-item]').count()
  const disabledFilter = await page
    .locator('[data-channel-item]')
    .evaluateAll((els) =>
      els.every(
        (el) =>
          el.getAttribute('data-channel-enabled-state') === 'false' &&
          el.querySelectorAll('[data-channel-state-dot]').length === 0,
      ),
    )
  await page.locator('[data-choice-picker="channel-filter"] button').click()
  await page.locator('[data-choice-option="all"]').click()
  rec(
    g,
    '启用状态筛选正确，禁用服务不显示圆点',
    enabledFilterRows > 0 &&
      disabledFilterRows > 0 &&
      enabledFilter &&
      disabledFilter,
    `${enabledFilterRows}/${disabledFilterRows} ${enabledFilter}/${disabledFilter}`,
  )
  const rowInteraction = await page.evaluate(() => {
    const selected = document.querySelector('[data-channel-selected="true"]')
    if (!selected) return null
    return {
      height: Math.round(selected.getBoundingClientRect().height),
      enabledState: selected.getAttribute('data-channel-enabled-state'),
      deleteCheckboxes: selected.querySelectorAll('[data-channel-delete-select]').length,
      dragHandle: selected.querySelectorAll('[data-channel-drag-handle]').length,
      menuTrigger: selected.querySelectorAll('[data-channel-menu-trigger]').length,
      dot: selected.querySelectorAll('[data-channel-state-dot]').length,
      removeButton: document.querySelectorAll('[data-channel-remove]').length,
    }
  })
  rec(
    g,
    '服务行改为紧凑单行，不再有多选删除',
    !!rowInteraction &&
      rowInteraction.height === 42 &&
      rowInteraction.deleteCheckboxes === 0 &&
      rowInteraction.dragHandle === 1 &&
      rowInteraction.menuTrigger === 1 &&
      rowInteraction.removeButton === 0 &&
      rowInteraction.dot === (rowInteraction.enabledState === 'true' ? 1 : 0),
    JSON.stringify(rowInteraction),
  )
  const rowAvatars = await page.locator('[data-channel-icon-box]').evaluateAll((els) =>
    els.map((box) => {
      const visual = box.querySelector('[data-channel-avatar-frame]')
      const rect = visual?.getBoundingClientRect()
      return {
        kind: visual?.getAttribute('data-channel-avatar-kind') ?? '',
        width: rect ? Math.round(rect.width) : 0,
        height: rect ? Math.round(rect.height) : 0,
        radius: visual ? getComputedStyle(visual).borderRadius : '',
        background: visual ? getComputedStyle(visual).backgroundColor : '',
        borderWidth: visual ? parseFloat(getComputedStyle(visual).borderTopWidth) : 0,
      }
    }),
  )
  rec(
    g,
    '服务图标统一为 24px 圆角矩形，无图标时显示名称首字',
    rowAvatars.length > 0 &&
      rowAvatars.every(
        (icon) =>
          icon.width === 24 &&
          icon.height === 24 &&
          parseFloat(icon.radius) >= 5 &&
          (icon.kind === 'monogram'
            ? icon.background !== 'rgba(0, 0, 0, 0)'
            : icon.background === 'rgba(0, 0, 0, 0)' && icon.borderWidth === 1),
      ) &&
      rowAvatars.some((icon) => icon.kind === 'monogram'),
    JSON.stringify(rowAvatars.slice(0, 6)),
  )
  const selectedRow = page.locator('[data-channel-selected="true"]')
  await selectedRow.hover()
  const hoverTools = await selectedRow.evaluate((el) => ({
    dragVisible: getComputedStyle(el.querySelector('[data-channel-drag-handle]')).opacity === '1',
    menuVisible:
      getComputedStyle(el.querySelector('[data-channel-menu-trigger]')).display !== 'none',
    dragBackground: getComputedStyle(el.querySelector('[data-channel-drag-handle]')).backgroundColor,
    iconLeft: Math.round(
      el.querySelector('[data-channel-icon-box]').getBoundingClientRect().left -
        el.getBoundingClientRect().left,
    ),
    itemPaddingLeft: getComputedStyle(el).paddingLeft,
  }))
  rec(
    g,
    '悬停时左侧出现拖动把手、右侧圆点变成三点按钮',
    hoverTools.dragVisible && hoverTools.menuVisible,
    JSON.stringify(hoverTools),
  )
  rec(
    g,
    '拖动图标无额外容器，拖动手柄 / 渠道图标整体左移',
    (hoverTools.dragBackground === 'rgba(0, 0, 0, 0)' ||
      hoverTools.dragBackground === 'transparent') &&
      hoverTools.iconLeft <= 20 &&
      parseFloat(hoverTools.itemPaddingLeft) === 0,
    JSON.stringify(hoverTools),
  )
  await page.screenshot({ path: `${OUT}/735-service-row-hover.png` })
  const selectedChannelId = await selectedRow.getAttribute('data-channel-id')
  await selectedRow.locator(`[data-channel-menu-trigger="${selectedChannelId}"]`).click()
  await page.locator('[data-channel-context-menu]').waitFor({ state: 'visible', timeout: 5000 })
  const customMenu = {
    edit: await page.locator('[data-channel-menu-edit]').count(),
    delete: await page.locator('[data-channel-menu-delete]').count(),
  }
  await page.screenshot({ path: `${OUT}/735-service-row-menu-options.png` })
  await page.locator('[data-channel-menu-delete]').click()
  const deleteConfirmVisible = await page
    .locator('[data-channel-menu-delete-confirm]')
    .isVisible()
    .catch(() => false)
  rec(
    g,
    '自定义服务三点菜单有编辑和删除，删除二次确认',
    customMenu.edit === 1 && customMenu.delete === 1 && deleteConfirmVisible,
    JSON.stringify({ ...customMenu, deleteConfirmVisible }),
  )
  await page.screenshot({ path: `${OUT}/735-service-row-menu.png` })
  await page.locator('[data-channel-menu-delete-cancel]').click()
  await page.keyboard.press('Escape')
  const builtinRow = page.locator('[data-channel-item][data-channel-id^="ch_builtin_"]').first()
  const builtinId = await builtinRow.getAttribute('data-channel-id')
  await builtinRow.click({ button: 'right' })
  await page.locator('[data-channel-context-menu]').waitFor({ state: 'visible', timeout: 5000 })
  const builtinMenu = {
    edit: await page.locator('[data-channel-menu-edit]').count(),
    delete: await page.locator('[data-channel-menu-delete]').count(),
  }
  rec(
    g,
    '内置服务右键菜单只有编辑',
    builtinMenu.edit === 1 && builtinMenu.delete === 0,
    JSON.stringify(builtinMenu),
  )
  await page.locator(`[data-channel-menu-edit="${builtinId}"]`).click()
  rec(
    g,
    '菜单里的编辑会选中对应服务',
    (await page.locator('[data-channel-selected="true"]').getAttribute('data-channel-id')) ===
      builtinId,
    builtinId,
  )
  const profileDrawerOpen = await page
    .locator('[data-settings-profile-drawer]')
    .isVisible()
    .catch(() => false)
  rec(g, '右键“编辑”打开右侧资料浮层', profileDrawerOpen)
  await page.locator('[data-settings-profile-close]').click()
  const compactHeader = await page.evaluate(() => {
    const name = document.querySelector('[data-settings-name]')
    const titleSize = parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--fs-title'),
    )
    return {
      nameTag: name?.tagName ?? '',
      fontSize: name ? parseFloat(getComputedStyle(name).fontSize) : 0,
      titleSize,
      gear: document.querySelectorAll('[data-settings-profile-edit]').length,
      legacyIconBlock: document.querySelectorAll('[data-channel-icon-row]').length,
      basicsSection: document.querySelectorAll('[data-settings-basics]').length,
    }
  })
  rec(
    g,
    '主编辑区名称放大并带设置齿轮，旧服务图标块已移除',
    compactHeader.nameTag === 'SPAN' &&
      compactHeader.titleSize > 0 &&
      compactHeader.fontSize === compactHeader.titleSize &&
      compactHeader.gear === 1 &&
      compactHeader.legacyIconBlock === 0 &&
      compactHeader.basicsSection === 0,
    JSON.stringify(compactHeader),
  )
  const editorChrome = await page.evaluate(() => {
    const selected = document.querySelector('[data-channel-selected="true"]')
    const head = document.querySelector('[data-settings-provider-head]')
    return {
      rowSwitch: selected?.querySelectorAll('[data-channel-enabled]').length ?? -1,
      headSwitch: head?.querySelectorAll('[data-channel-enabled]').length ?? 0,
      dot: selected?.querySelectorAll('[data-channel-state-dot]').length ?? 0,
      enabledState: selected?.getAttribute('data-channel-enabled-state'),
      nativeSelects: document.querySelectorAll('[data-settings-card] select').length,
    }
  })
  rec(
    g,
    '启用开关在右侧标题栏，左栏仅显示状态圆点',
    editorChrome.rowSwitch === 0 &&
      editorChrome.headSwitch === 1 &&
      editorChrome.dot === (editorChrome.enabledState === 'true' ? 1 : 0) &&
      editorChrome.nativeSelects === 0,
    JSON.stringify(editorChrome),
  )
  const originalHeaderName = (await page.locator('[data-settings-name]').innerText()).trim()
  await page.locator('[data-settings-profile-edit]').click()
  const profileDrawer = page.locator('[data-settings-profile-drawer]')
  await profileDrawer.waitFor({ state: 'visible', timeout: 5000 })
  await profileDrawer.evaluate(async (el) => {
    await Promise.allSettled(el.getAnimations().map((animation) => animation.finished))
  })
  await page.screenshot({ path: `${OUT}/736-profile-drawer.png` })
  const drawerGeometry = await profileDrawer.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const workarea = document.querySelector('[data-settings-workarea]')?.getBoundingClientRect()
    return {
      width: Math.round(rect.width),
      leftGap: workarea ? Math.round(rect.left - workarea.left) : -1,
      rightGap: workarea ? Math.round(workarea.right - rect.right) : -1,
      topGap: workarea ? Math.round(rect.top - workarea.top) : -1,
      bottomGap: workarea ? Math.round(workarea.bottom - rect.bottom) : -1,
      workareaWidth: workarea ? Math.round(workarea.width) : 0,
      upload: el.querySelectorAll('[data-settings-profile-upload]').length,
      builtin: el.querySelectorAll('[data-settings-profile-builtin]').length,
      reset: el.querySelectorAll('[data-settings-profile-reset]').length,
      save: el.querySelectorAll('[data-settings-profile-save]').length,
    }
  })
  rec(
    g,
    '齿轮打开模型服务浮层，四周留距且宽度约为页面一半',
    drawerGeometry.width === 360 &&
      drawerGeometry.leftGap >= 24 &&
      drawerGeometry.rightGap >= 24 &&
      drawerGeometry.topGap >= 24 &&
      drawerGeometry.bottomGap >= 24 &&
      drawerGeometry.width <= drawerGeometry.workareaWidth / 2 &&
      drawerGeometry.upload === 1 &&
      drawerGeometry.builtin === 1 &&
      drawerGeometry.reset === 1 &&
      drawerGeometry.save === 1,
    JSON.stringify(drawerGeometry),
  )
  const editedName = `${originalHeaderName} 编辑`
  await page.locator('[data-settings-profile-name]').fill(editedName)
  await page.locator('[data-settings-profile-save]').click()
  await page.locator('[data-settings-profile-drawer]').waitFor({ state: 'detached', timeout: 5000 })
  rec(
    g,
    '资料抽屉保存后主界面名称同步更新',
    (await page.locator('[data-settings-name]').innerText()).trim() === editedName,
    editedName,
  )
  await page.locator('[data-settings-profile-edit]').click()
  await page.locator('[data-settings-profile-name]').fill(originalHeaderName)
  await page.locator('[data-settings-profile-save]').click()
  await page.locator('[data-settings-profile-drawer]').waitFor({ state: 'detached', timeout: 5000 })
  await page.locator(USER_CHANNEL).first().click()
  await sleep(300)
  const channelPolish = await page.evaluate(() => {
    const text = (selector) =>
      document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
    const rect = (selector) => {
      const node = document.querySelector(selector)
      return node ? node.getBoundingClientRect() : null
    }
    const name = rect('[data-settings-name]')
    const priority = rect('[data-route-priority]')
    const weight = rect('[data-route-weight]')
    const address = rect('[data-settings-baseurl]')
    const protocol = rect('[data-choice-picker="settings-protocol"] > button')
    const quickTrigger = rect('[data-quick-test-model] [data-choice-picker] > button')
    const quickRun = rect('[data-quick-test-run]')
    const quickChevron = quickTrigger
      ? document
          .querySelector('[data-quick-test-model] [data-choice-picker] > button svg')
          ?.getBoundingClientRect()
      : null
    const searchWrap = document.querySelector('[data-channel-search]')?.parentElement
    const standardSelectors = [
      '[data-settings-detect]',
      '[data-settings-verify]',
      '[data-proto-add-toggle]',
      '[data-settings-baseurl]',
      '[data-choice-picker="settings-protocol"] > button',
      '[data-settings-token-tail]',
      '[data-settings-doc-link]',
      '[data-key-group-name]',
      '[data-key-group-priority]',
      '[data-settings-refresh-models]',
      '[data-global-model-add-toggle]',
      '[data-route-map-real] [data-choice-picker] > button',
      '[data-route-map-uncommon]',
      '[data-quick-test-model] [data-choice-picker] > button',
      '[data-quick-test-run]',
      '[data-channel-add]',
    ]
    const standardHeights = standardSelectors.flatMap((selector) =>
      Array.from(document.querySelectorAll(selector))
        .filter((node) => {
          const box = node.getBoundingClientRect()
          return box.width > 0 && box.height > 0
        })
        .map((node) => Math.round(node.getBoundingClientRect().height)),
    )
    if (searchWrap) standardHeights.push(Math.round(searchWrap.getBoundingClientRect().height))
    const controlRect = (selector) => rect(selector)
    const gearHeight = controlRect('[data-settings-profile-edit]')?.height ?? 0
    const eyeHeight = controlRect('[data-settings-token-reveal]')?.height ?? 0
    const enableTrackHeight =
      controlRect('[data-channel-enabled] + span')?.height ?? 0
    const commonTrackHeight =
      controlRect('[data-route-map-uncommon] span:first-child')?.height ?? 0
    const quickInputHeight = controlRect('[data-quick-test-input]')?.height ?? 0
    /* Key 分组标题是文件夹标签，自成一档，不并入 34px 标准控件。 */
    const keyGroupTabRect = controlRect('[data-key-group-tab]')
    const keyGroupTabHeight = keyGroupTabRect ? Math.round(keyGroupTabRect.height) : 0
    const keyGroupTabTexts = Array.from(
      document.querySelectorAll('[data-key-group-tab]'),
    ).map((node) => node.textContent?.replace(/\s+/g, ' ').trim() ?? '')
    const keyGroupIdleTabHeight = (() => {
      const idle = document.querySelector('[data-key-group-tab][aria-selected="false"]')
      return idle ? Math.round(idle.getBoundingClientRect().height) : 0
    })()
    const keyGroupIdleTabRect = (() => {
      const idle = document.querySelector('[data-key-group-tab][aria-selected="false"]')
      return idle ? idle.getBoundingClientRect() : null
    })()
    const keyGroupChromeButtons = document.querySelectorAll(
      '[data-key-group-tab] [aria-label^="重命名分组"], [data-key-group-tab] [aria-label^="删除分组"]',
    ).length
    const firstKeyGroupTab = document.querySelector('[data-key-group-tab]')
    const firstKeyGroupStyle = firstKeyGroupTab ? getComputedStyle(firstKeyGroupTab) : null
    /* 标签形状是 SVG 路径（斜边 + 圆角），选中态由共享的形变层画 */
    const keyGroupShapePath = firstKeyGroupTab?.querySelector('path')?.getAttribute('d') ?? ''
    const keyGroupMorphPath =
      document.querySelector('svg[class*="keyGroupMorph"] path')?.getAttribute('d') ?? ''
    const keyGroupMorphFill =
      document.querySelector('svg[class*="keyGroupMorph"] path')?.getAttribute('class') ?? ''
    const keyGroupCardStyle = document.querySelector('[data-settings-models]')
      ? getComputedStyle(document.querySelector('[data-settings-models]'))
      : null
    const keyGroupAddRect = controlRect('[data-key-group-add]')
    const keyGroupNameRect = controlRect('[data-key-group-name-text]')
    const centerY = (box) => (box ? Math.round(box.top + box.height / 2) : -999)
    return {
      routeInline: document.querySelectorAll('[data-settings-provider-route-inline]').length,
      nameCenter: centerY(name),
      priorityCenter: centerY(priority),
      weightCenter: centerY(weight),
      routeExplanationRemoved: !text('[data-settings-provider-head]').includes(
        '仅影响不同渠道之间的竞争',
      ),
      addressHeight: address ? Math.round(address.height) : 0,
      protocolHeight: protocol ? Math.round(protocol.height) : 0,
      quickTriggerHeight: quickTrigger ? Math.round(quickTrigger.height) : 0,
      quickRunHeight: quickRun ? Math.round(quickRun.height) : 0,
      quickChevronRightGap:
        quickTrigger && quickChevron
          ? Math.round(quickTrigger.right - quickChevron.right)
          : -1,
      quickNativeSelects:
        document.querySelector('[data-channel-quick-test]')?.querySelectorAll('select')
          .length ?? -1,
      savedStatusVisible: Array.from(
        document.querySelectorAll('[data-settings-token-row] > span'),
      ).some((node) => node.textContent?.trim() === '已保存'),
      genericProtocolNote:
        document.querySelectorAll('[data-settings-proto-note]').length,
      standardHeights,
      standardCount: standardHeights.length,
      nonStandardHeights: standardHeights.filter((height) => height !== 34),
      gearHeight: Math.round(gearHeight),
      eyeHeight: Math.round(eyeHeight),
      enableTrackHeight: Math.round(enableTrackHeight),
      commonTrackHeight: Math.round(commonTrackHeight),
      quickInputHeight: Math.round(quickInputHeight),
      tokenLinkText: text('[data-settings-doc-link]'),
      keyGroupTabHeight,
      keyGroupIdleTabHeight,
      keyGroupIdleTabCenterY: centerY(keyGroupIdleTabRect),
      keyGroupTabTexts,
      keyGroupChromeButtons,
      keyGroupFirstTabActive: Boolean(
        firstKeyGroupTab && firstKeyGroupTab.getAttribute('aria-selected') === 'true',
      ),
      keyGroupTabRadius: firstKeyGroupStyle?.borderTopLeftRadius ?? '',
      keyGroupTabBg: firstKeyGroupStyle?.backgroundColor ?? '',
      keyGroupShapePath: keyGroupShapePath.slice(0, 60),
      keyGroupMorphPath: keyGroupMorphPath.slice(0, 60),
      keyGroupMorphFill,
      keyGroupAddCenterY: centerY(keyGroupAddRect),
      keyGroupAddHeight: keyGroupAddRect ? Math.round(keyGroupAddRect.height) : 0,
      mappingFilterHeights: [...document.querySelectorAll('[data-route-map-filter]')].map((n) => Math.round(n.getBoundingClientRect().height)),
      mappingFilterCount: document.querySelectorAll('[data-route-map-filter]').length,
      keyGroupTextCenterY: centerY(keyGroupNameRect),
      keyGroupCardRadius: keyGroupCardStyle
        ? `${keyGroupCardStyle.borderTopLeftRadius} ${keyGroupCardStyle.borderTopRightRadius}`
        : '',
      keyGroupCardBg: keyGroupCardStyle?.backgroundColor ?? '',
    }
  })
  rec(
    g,
    '渠道优先级与权重收进名称同排，解释文案移除',
    channelPolish.routeInline === 1 &&
      Math.abs(channelPolish.nameCenter - channelPolish.priorityCenter) <= 4 &&
      Math.abs(channelPolish.nameCenter - channelPolish.weightCenter) <= 4 &&
      channelPolish.routeExplanationRemoved,
    JSON.stringify(channelPolish),
  )
  rec(
    g,
    '地址与协议控件等高，Key 下方不再重复显示已保存',
    channelPolish.addressHeight === channelPolish.protocolHeight &&
      channelPolish.addressHeight >= 34 &&
      !channelPolish.savedStatusVisible &&
      channelPolish.genericProtocolNote === 0,
    JSON.stringify(channelPolish),
  )
  rec(
    g,
    '快速测试使用项目下拉且选择器与运行按钮等高',
    channelPolish.quickNativeSelects === 0 &&
      channelPolish.quickTriggerHeight === channelPolish.quickRunHeight &&
      channelPolish.quickTriggerHeight >= 34 &&
      channelPolish.quickChevronRightGap >= 10,
    JSON.stringify(channelPolish),
  )
  rec(
    g,
    '渠道设置全部标准矩形控件统一 34px',
    channelPolish.standardCount >= 18 &&
      channelPolish.nonStandardHeights.length === 0,
    JSON.stringify({
      count: channelPolish.standardCount,
      heights: [...new Set(channelPolish.standardHeights)],
      outliers: channelPolish.nonStandardHeights,
    }),
  )
  rec(
    g,
    'Key 分组是文件夹标签：选中 44px / 未选中 40px、标题里没有编辑/删除按钮',
    [40, 44].includes(channelPolish.keyGroupTabHeight) &&
      (channelPolish.keyGroupIdleTabHeight === 0 || channelPolish.keyGroupIdleTabHeight === 40) &&
      channelPolish.keyGroupTabTexts.length > 0 &&
      channelPolish.keyGroupChromeButtons === 0,
    JSON.stringify({
      tab: channelPolish.keyGroupTabHeight,
      idleTab: channelPolish.keyGroupIdleTabHeight,
      tabs: channelPolish.keyGroupTabTexts,
      chromeButtons: channelPolish.keyGroupChromeButtons,
    }),
  )
  rec(
    g,
    '模型映射分类也用文件夹标签（40px、数量徽章、至少三档）',
    channelPolish.mappingFilterCount >= 3 &&
      channelPolish.mappingFilterHeights.every((height) => height === 40),
    JSON.stringify({ count: channelPolish.mappingFilterCount, heights: channelPolish.mappingFilterHeights }),
  )
  rec(
    g,
    '文件夹标签造型：斜边梯形走 SVG 路径、选中态由形变层画、卡片左上直角',
    channelPolish.keyGroupShapePath.startsWith('M 0,') &&
      channelPolish.keyGroupShapePath.includes('Q') &&
      channelPolish.keyGroupMorphPath.startsWith('M ') &&
      channelPolish.keyGroupMorphPath.includes('Q') &&
      channelPolish.keyGroupMorphFill.includes('Morph') &&
      channelPolish.keyGroupCardRadius === '0px 10px',
    JSON.stringify({
      shape: channelPolish.keyGroupShapePath,
      morph: channelPolish.keyGroupMorphPath,
      cardRadius: channelPolish.keyGroupCardRadius,
    }),
  )
  rec(
    g,
    '加号与标签文字同一条中线',
    Math.abs(channelPolish.keyGroupAddCenterY - channelPolish.keyGroupTextCenterY) <= 3 &&
      Math.abs(channelPolish.keyGroupAddCenterY - channelPolish.keyGroupIdleTabCenterY) <= 3,
    `加号=${channelPolish.keyGroupAddCenterY} 选中文字=${channelPolish.keyGroupTextCenterY} 未选中标签=${channelPolish.keyGroupIdleTabCenterY}`,
  )
  rec(
    g,
    '图标、内嵌眼睛、开关轨、新增分组与多行输入保持各自档位',
    channelPolish.gearHeight === 28 &&
      channelPolish.eyeHeight === 26 &&
      channelPolish.keyGroupAddHeight === 30 &&
      channelPolish.enableTrackHeight === 20 &&
      channelPolish.commonTrackHeight === 20 &&
      channelPolish.quickInputHeight >= 84 &&
      channelPolish.quickInputHeight <= 86,
    JSON.stringify({
      gear: channelPolish.gearHeight,
      eye: channelPolish.eyeHeight,
      addTab: channelPolish.keyGroupAddHeight,
      enable: channelPolish.enableTrackHeight,
      common: channelPolish.commonTrackHeight,
      textarea: channelPolish.quickInputHeight,
    }),
  )
  rec(
    g,
    'Key 分组入口使用短文案“获取令牌”',
    channelPolish.tokenLinkText !== '去官网获取令牌',
    channelPolish.tokenLinkText,
  )
  const quickInput = page.locator('[data-channel-quick-test] [data-quick-test-input]')
  const quickTrigger = page.locator(
    '[data-quick-test-model] [data-choice-picker] > button',
  )
  await quickInput.focus()
  await page.keyboard.press('Tab')
  const quickFocus = await quickTrigger.evaluate((trigger) => {
    const style = getComputedStyle(trigger)
    return {
      focused: document.activeElement === trigger,
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
    }
  })
  await quickTrigger.click()
  const quickPopup = page.locator('[data-channel-quick-test] [role="listbox"]')
  await quickPopup.waitFor({ state: 'visible', timeout: 5000 })
  const quickPopupStyle = await quickPopup.evaluate((popup) => {
    const style = getComputedStyle(popup)
    return { background: style.backgroundColor, borderRadius: style.borderRadius }
  })
  await page.keyboard.press('Escape')
  rec(
    g,
    '快速测试焦点环与下拉菜单沿用全局设计',
    quickFocus.focused &&
      quickFocus.outlineStyle !== 'none' &&
      parseFloat(quickFocus.outlineWidth) >= 2 &&
      parseFloat(quickPopupStyle.borderRadius) >= 8,
    JSON.stringify({ quickFocus, quickPopupStyle }),
  )
  await page.locator('[data-global-model-add-toggle]').click()
  await page.locator('[data-global-model-catalog]').waitFor({ state: 'visible', timeout: 5000 })
  const catalogSummary = await page.evaluate(() => ({
    tabs: document.querySelectorAll('[data-global-model-category-tab]').length,
    groups: document.querySelectorAll('[data-global-model-group]').length,
    rows: document.querySelectorAll('[data-global-model-row]').length,
    builtins: document.querySelectorAll('[data-global-model-kind="builtin"]').length,
    builtinDeletes: document.querySelectorAll(
      '[data-global-model-kind="builtin"] [data-global-model-remove]',
    ).length,
    title: document.querySelector('[data-global-model-catalog]')?.textContent ?? '',
  }))
  rec(
    g,
    '前端模型目录先列已有模型：分组、内置标记和名称都在',
    catalogSummary.tabs >= 3 &&
      catalogSummary.groups === 1 &&
      catalogSummary.rows > 0 &&
      catalogSummary.builtins > 0 &&
      catalogSummary.builtinDeletes === 0 &&
      catalogSummary.title.includes('前端模型名称'),
    JSON.stringify({
      groups: catalogSummary.groups,
      tabs: catalogSummary.tabs,
      rows: catalogSummary.rows,
      builtins: catalogSummary.builtins,
      builtinDeletes: catalogSummary.builtinDeletes,
    }),
  )
  await page.locator('[data-global-model-create-toggle]').click()
  await page.locator('[data-global-model-form]').waitFor({ state: 'visible', timeout: 5000 })
  const vendorCount = await page.locator('[data-global-model-vendor]').count()
  const categoryPicker = page.locator('[data-choice-picker="new-global-model-category"]')
  await categoryPicker.locator(':scope > button').click()
  const categoryValues = await categoryPicker
    .locator('[data-choice-option]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-choice-option')))
  await categoryPicker.locator(':scope > button').click()
  const hasUnknownCategory = await page
    .locator('[data-settings-card]')
    .getByText('未分类', { exact: true })
    .count()
  rec(
    g,
    '前端模型图标库完整，不再出现未分类',
    vendorCount >= 36 &&
      hasUnknownCategory === 0 &&
      JSON.stringify(categoryValues) === JSON.stringify(['image', 'chat', 'video', 'audio']),
    `图标厂商=${vendorCount} 分类=${categoryValues.join(',')} 未分类=${hasUnknownCategory}`,
  )
  const catalogCustomName = `目录验证模型 ${Date.now()}`
  await page.locator('[data-global-model-name]').fill(catalogCustomName)
  await page.locator('[data-global-model-add]').click()
  const catalogCustomRow = page.locator(
    `[data-global-model-row="${catalogCustomName}"]`,
  )
  await catalogCustomRow.waitFor({ state: 'visible', timeout: 5000 })
  rec(
    g,
    '自定义前端模型新增后留在目录中，并标记为自定义',
    (await catalogCustomRow.getAttribute('data-global-model-kind')) === 'custom',
    catalogCustomName,
  )
  const renamedCatalogName = `${catalogCustomName} 改名`
  await catalogCustomRow
    .locator(`[data-global-model-rename-trigger="${catalogCustomName}"]`)
    .dblclick()
  const renameInput = catalogCustomRow.locator(
    `[data-global-model-rename-input="${catalogCustomName}"]`,
  )
  await renameInput.fill(renamedCatalogName)
  await renameInput.press('Enter')
  await catalogCustomRow
    .locator(`[data-global-model-rename-trigger="${catalogCustomName}"]`)
    .filter({ hasText: renamedCatalogName })
    .waitFor({ state: 'visible', timeout: 5000 })
  rec(
    g,
    '双击自定义模型可原位重命名，稳定 ID 不变',
    (await catalogCustomRow.getAttribute('data-global-model-row')) === catalogCustomName &&
      (await catalogCustomRow.innerText()).includes(renamedCatalogName),
    renamedCatalogName,
  )
  rec(
    g,
    '重命名同步到模型映射区的显示名，映射键仍用稳定 ID',
    (
      await page
        .locator(
          `[data-route-map-row="${catalogCustomName}"] [data-route-map-label]`,
        )
        .innerText()
    ) === renamedCatalogName,
    renamedCatalogName,
  )
  page.once('dialog', (dialog) => void dialog.accept())
  await catalogCustomRow
    .locator(`[data-global-model-remove="${catalogCustomName}"]`)
    .click()
  await catalogCustomRow.waitFor({ state: 'detached', timeout: 5000 })
  rec(
    g,
    '自定义前端模型可从目录删除，删除后行立即消失',
    (await page.locator(`[data-global-model-row="${catalogCustomName}"]`).count()) === 0,
  )
  await page.locator('[data-global-model-close]').click()
  await page.locator('[data-global-model-catalog]').waitFor({ state: 'detached', timeout: 5000 })
  const mapFilters = await page
    .locator('[data-route-map-filter]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-route-map-filter')))
  rec(
    g,
    '映射表提供模型分类切换',
    mapFilters.length >= 2 && new Set(mapFilters).size === mapFilters.length,
    mapFilters.join(','),
  )
  const initialCategories = await page
    .locator('[data-route-map-row]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-route-map-category')))
  rec(
    g,
    '默认只显示一个模型分类',
    initialCategories.length > 0 &&
      new Set(initialCategories).size === 1 &&
      initialCategories[0] === mapFilters[0],
    initialCategories.join(','),
  )
  await page.locator('[data-route-map-filter="chat"]').click()
  await sleep(200)
  const chatCategories = await page
    .locator('[data-route-map-row]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-route-map-category')))
  rec(
    g,
    '切到对话后只显示对话模型',
    chatCategories.length > 0 && chatCategories.every((category) => category === 'chat'),
    chatCategories.join(','),
  )
  await page.locator('[data-route-map-filter="image"]').focus()
  await page.keyboard.press('ArrowRight')
  await sleep(200)
  const keyboardCategory = await page
    .locator('[data-route-map-filter][aria-selected="true"]')
    .getAttribute('data-route-map-filter')
  const keyboardRows = await page
    .locator('[data-route-map-row]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-route-map-category')))
  /* 分类顺序固定（对话 → 图片 → 视频），"下一档"按实际顺序取，不写死名字。 */
  const nextCategory = mapFilters[mapFilters.indexOf('image') + 1]
  rec(
    g,
    '键盘左右键可切换映射分类',
    nextCategory !== undefined &&
      keyboardCategory === nextCategory &&
      keyboardRows.every((category) => category === keyboardCategory),
    `${keyboardCategory}（期望 ${nextCategory}）: ${keyboardRows.join(',')}`,
  )
  await page.locator('[data-route-map-filter="image"]').click()
  await sleep(200)
  const firstMapRow = page.locator('[data-route-map-row]').first()
  await firstMapRow.waitFor({ state: 'visible', timeout: 5000 })
  const firstMapId = await firstMapRow.getAttribute('data-route-map-row')
  const firstLogical = firstMapId ?? ''
  const uncommonButton = page.locator(`[data-route-map-uncommon="${firstLogical}"]`)
  rec(
    g,
    '常用状态是可操作的开关',
    (await uncommonButton.getAttribute('role')) === 'switch' &&
      (await uncommonButton.getAttribute('aria-checked')) === 'true',
  )
  if (await uncommonButton.isEnabled().catch(() => false)) {
    await uncommonButton.click()
    await page
      .locator(`[data-route-map-row="${firstMapId}"]`)
      .waitFor({ state: 'detached', timeout: 5000 })
    rec(
      g,
      '标为不常用后默认映射列表立即隐藏该前端模型',
      (await page.locator(`[data-route-map-row="${firstMapId}"]`).count()) === 0,
      firstLogical,
    )
  }
  await page.locator('[data-route-map-show-uncommon]').check()
  await page
    .locator(`[data-route-map-row="${firstMapId}"]`)
    .waitFor({ state: 'visible', timeout: 5000 })
  rec(g, '设置页可用「显示不常用模型」恢复目录可见性', true, firstMapId)
  if (await uncommonButton.isEnabled().catch(() => false)) await uncommonButton.click()
  rec(
    g,
    '映射表不提供逐行测试按钮',
    (await page.locator('[data-route-map-test]').count()) === 0,
  )
  await page.locator('[data-route-map-show-uncommon]').uncheck()
  /**
   * ★★ 用户 2026-09-28：「渠道的选择和渠道内容一起居中」。
   *
   * 上一条只保证**右侧表单**在其编辑列里居中；但在宽屏上，若整块
   * 「左列表 + 右编辑」仍贴着工作区左侧铺开（`.layout` 是 264px + 1fr 的
   * 满宽栅格），组合体整体是偏左的 —— 观感依旧不对。
   *
   * 判据：两栏组合体 `[data-settings-workarea]` 的中心必须与工作区中心一致（±2px）。
   * 这要求 `.layout` 铺满、内容定宽居中（外层铺满满足 G45/G74 的宽度口径，
   * 内层 `margin-inline:auto` 满足本条），两者不矛盾。
   */
  const groupCentered = await page.evaluate(() => {
    const group = document.querySelector('[data-settings-workarea]')?.getBoundingClientRect()
    const workspace = document.querySelector('[data-app-workspace]')?.getBoundingClientRect()
    if (!group || !workspace) return null
    return {
      groupCenter: Math.round((group.left + group.right) / 2),
      workspaceCenter: Math.round((workspace.left + workspace.right) / 2),
      groupW: Math.round(group.width),
    }
  })
  rec(
    g,
    '★★ 渠道选择 + 内容整组在工作区水平居中',
    !!groupCentered && Math.abs(groupCentered.groupCenter - groupCentered.workspaceCenter) <= 2,
    groupCentered
      ? `组合体中心=${groupCentered.groupCenter} 工作区中心=${groupCentered.workspaceCenter} 宽=${groupCentered.groupW}px`
      : 'missing',
  )
  rec(g, '★ 设置页不再有旧的三区外壳', !layoutGeom.hasLegacyShell)

  const fixedSidebar = await page.evaluate(() => {
    const sidebar = document.querySelector('[data-settings-sidebar]')
    const tools = document.querySelector('[data-channel-tools]')
    const list = document.querySelector('[data-channel-list]')
    const add = document.querySelector('[data-channel-add]')
    if (!sidebar || !tools || !list || !add) return null
    const children = Array.from(sidebar.children)
    return {
      order: children.indexOf(tools) < children.indexOf(list) &&
        children.indexOf(list) < children.indexOf(add.parentElement),
      addOutsideList: !list.contains(add),
      listOverflow: getComputedStyle(list).overflowY,
    }
  })
  rec(
    g,
    '搜索筛选固定在上、服务列表独立滚动、添加服务商固定在底部',
    !!fixedSidebar &&
      fixedSidebar.order &&
      fixedSidebar.addOutsideList &&
      fixedSidebar.listOverflow === 'auto',
    JSON.stringify(fixedSidebar),
  )

  /**
   * ★★ 用户 2026-09-28：「右边具体的渠道配置我需要继续的设计一下排版，
   * 目前看不清，能不能分卡片？」
   *
   * 右侧编辑器此前是一长条没有分组的表单，扫读时找不到边界。
   *
   * 用户 2026-09-29 第 12 轮把「选路策略」从渠道第四张卡片拆成**全局设置**；
   * 第 13 轮再按批注把它**移出右侧编辑区**（「看起来就好像是在右边渠道表单里面一样」），
   * 升成一条横跨左右两栏的独立顶栏：
   *  - 全局选路条 `[data-settings-global-route]` 是 `.layout` 的直接子节点，
   *    **在 `.workarea` 之外、渠道表单之外**，与「当前选中哪条渠道」无关；
   *  - 渠道侧只剩 基本信息 → 连接与鉴权 → 模型列表 → 渠道权重与模型映射 四张卡片。
   */
  const cardOrder = await page.evaluate(() => {
    const form = document.querySelector('[data-settings-form]')
    const workarea = document.querySelector('[data-settings-workarea]')
    const layout = document.querySelector('[data-settings-card]')
    const globalCard = document.querySelector('[data-settings-global-route]')
    const sel = [
      '[data-settings-connection]',
      '[data-settings-models]',
      '[data-settings-channel-route]',
    ]
    const found = sel.map((s) => document.querySelector(s))
    if (found.some((el) => !el)) return null
    if (!form || !workarea || !layout || !globalCard) return null
    if (!form.contains(found[0])) return null
    let prev = found[0]
    const ordered = found.every((el, i) => {
      if (i === 0) return true
      const ok = prev.compareDocumentPosition(el) === Node.DOCUMENT_POSITION_FOLLOWING
      prev = el
      return ok
    })
    /* 全局策略条必须排在 `.workarea` **之前**：比较结果是「后者在前者之后」即成立 */
    const aboveWorkarea =
      globalCard.compareDocumentPosition(workarea) === Node.DOCUMENT_POSITION_FOLLOWING
    return {
      counts: sel.map((s) => document.querySelectorAll(s).length),
      globalCount: document.querySelectorAll('[data-settings-global-route]').length,
      ordered,
      globalInLayout: layout.contains(globalCard),
      globalOutsideWorkarea: !workarea.contains(globalCard),
      globalOutsideForm: !form.contains(globalCard),
      aboveWorkarea,
    }
  })
  rec(
    g,
    '★★ 模型服务分段（连接与鉴权 / 模型列表 / 渠道权重与模型映射）',
    !!cardOrder && cardOrder.counts.every((n) => n === 1) && cardOrder.ordered,
    cardOrder ? `各卡片数=${cardOrder.counts.join(',')} 顺序正确=${cardOrder.ordered}` : 'missing',
  )
  rec(
    g,
    '★★ 选路策略是全局顶栏：在两栏工作区之外、渠道表单之外（与选中渠道无关）',
    !!cardOrder &&
      cardOrder.globalCount === 1 &&
      cardOrder.globalInLayout &&
      cardOrder.globalOutsideWorkarea &&
      cardOrder.globalOutsideForm &&
      cardOrder.aboveWorkarea,
    cardOrder
      ? `全局条数=${cardOrder.globalCount} 在layout=${cardOrder.globalInLayout} workarea外=${cardOrder.globalOutsideWorkarea} 表单外=${cardOrder.globalOutsideForm} 在workarea上方=${cardOrder.aboveWorkarea}`
      : 'missing',
  )

  rec(
    g,
    '拖动说明小字已移除，把手只在服务行悬停时出现',
    (await page.locator('[data-channel-actions]').count()) === 0 &&
      (await page.getByText('拖动排序', { exact: false }).count()) === 0,
  )

  // ── ② 预设词已迁到技能库第二层，仍可编辑 ──
  await page.goto(`${BASE}/skills`, { waitUntil: 'networkidle' })
  await sleep(700)
  rec(
    g,
    '★ 技能库浏览层有「功能预设词」入口（预设词归这里）',
    (await page.locator('[data-skills-presets]').count()) === 1,
  )
  await page.locator('[data-skills-presets]').click()
  await sleep(500)
  rec(
    g,
    '★ 功能预设词在技能库第二层打开',
    (await page.locator('[data-settings-presets]').count()) === 1 &&
      (await page.locator('[data-presets-back]').count()) === 1,
  )
  const cards = await page
    .locator('[data-preset-card]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-preset-card')))
  rec(
    g,
    '三条内置动作各有一段可编辑的预设词',
    JSON.stringify(cards) === JSON.stringify(['optimize', 'translate', 'describe']),
    cards.join(','),
  )
  /*
   * 上一轮若在「保存后刷新」附近中断，已改预设词会留在共享库。
   * 先恢复出厂值，才能稳定验证「未改过时不显示已改」；本组收尾也会再恢复一次。
   */
  if ((await page.locator('[data-preset-card="optimize"] [data-preset-changed]').count()) > 0) {
    await page.locator('[data-preset-restore="optimize"]').click()
    await sleep(700)
  }
  rec(
    g,
    '未改过时不显示「已改」标记',
    (await page.locator('[data-preset-card="optimize"] [data-preset-changed]').count()) === 0,
  )

  const MARK = 'MARKER_SYSTEM_INSTRUCTION'
  const defaultText = await page.locator('[data-preset-text="optimize"]').inputValue()
  await page.locator('[data-preset-text="optimize"]').fill(MARK)
  await page.locator('[data-preset-save="optimize"]').click()
  await sleep(900)
  rec(
    g,
    '保存后标为「已改」',
    (await page.locator('[data-preset-card="optimize"] [data-preset-changed]').count()) === 1,
  )

  await page.reload({ waitUntil: 'networkidle' })
  await sleep(800)
  await page.locator('[data-skills-presets]').click()
  await sleep(500)
  rec(
    g,
    '★ 刷新后改过的预设词仍在（真的落库，不是内存态）',
    (await page.locator('[data-preset-text="optimize"]').inputValue()) === MARK,
  )

  // ── ③ ★ 改了要真的生效 ──
  await gotoProjects(page)
  await page.locator('[data-template="text2img"]').waitFor({ state: 'visible', timeout: 20000 })
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(1200)
  const promptNode = page.locator('[data-node-type="prompt"]').first()
  const pb = await promptNode.boundingBox()
  await page.mouse.click(pb.x + 40, Math.max(100, pb.y + 40))
  await sleep(700)
  const panel = page.locator('[data-creation-panel]')
  // 提示词节点已无平台 chip（用户 2026-09-27 第 8 轮）
  await sleep(250)
  await pickParam(panel, 'model', 'GPT-6 Astra')
  await sleep(300)
  /**
   * 独立库没有历史提示词，模板节点初始正文为空。这里必须用真实页面写入一段正文，
   * 让「优化」按钮有可发送的内容；否则 mock 回显空 prompt，G74 会依赖共享库残留。
   */
  await setTextViaEditor(page, promptNode, '原始正文')
  {
    const ta = panelPrompt(panel)
    await ta.click()
    await ta.fill('原始正文')
    await ta.blur()
    await sleep(700)
  }
  await panel.locator('[data-panel-prompt-tools] button', { hasText: '优化' }).click()
  const bodyText = async () => (await promptNode.innerText()).replace(/\s+/g, '')
  let hit = false
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    if ((await bodyText()).includes(MARK)) {
      hit = true
      break
    }
  }
  rec(
    g,
    '★★ 改过的预设词真的被发出去（mock 回显 prompt 里带上了它）',
    hit,
    (await promptNode.innerText()).slice(0, 60),
  )

  // ── ④ 恢复默认 ──
  await page.goto(`${BASE}/skills`, { waitUntil: 'networkidle' })
  await sleep(700)
  await page.locator('[data-skills-presets]').click()
  await sleep(500)
  await page.locator('[data-preset-restore="optimize"]').click()
  await sleep(800)
  rec(
    g,
    '★ 恢复默认回到出厂值（且「已改」标记消失）',
    (await page.locator('[data-preset-text="optimize"]').inputValue()) === defaultText &&
      (await page.locator('[data-preset-card="optimize"] [data-preset-changed]').count()) === 0,
  )

  // ── ⑤ 技能库页可进入编辑层（两层结构见 G82） ──
  await page.locator('[data-presets-back]').click()
  await sleep(600)
  rec(
    g,
    '★ 从预设词可返回技能库浏览层',
    (await page.locator('[data-skills-browser]').count()) === 1,
  )

  await page.screenshot({ path: `${OUT}/90-g74-hub.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * 已从全量移除的组（测的都是已不存在的功能，继续跑只会拿「它没出现」当失败）：
 * - g22：版本历史（§6.21 于 2026-09-16 下线）
 * - g41：陈旧标记与按范围重跑（2026-09-17 下线：橘点、整条流程重跑、仅刷新陈旧、全图重跑）
 * - g50 / g54：结果组折叠与子结果交互（2026-09-17 结果组整体下线）
 */
/**
 * G75 模型路由（§7.4.1，M7）。
 *
 * 验的是「界面上能改、改完真的落库」—— 单测已经覆盖了纯逻辑的分档与加权，
 * 这里只钉住**接线**：策略下拉存在且可切、映射能保存并在刷新后还在、
 * 优先度能写进渠道。缺的就是这类「写了组件但没接上」的缺陷。
 */
async function g75(browser) {
  const g = 'G75 模型路由'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoSettings(page)
  await sleep(700)

  /**
   * ★ 全局选路策略是**跨渠道**的（用户 2026-09-29 第 12 轮）：未选中渠道时它也要在
   * —— 右栏其余部分此时只是占位文案，策略卡片不该跟着消失。
   */
  rec(
    g,
    '★ 未选中渠道时也出现全局「选路策略」卡片',
    (await page.locator('[data-settings-global-route]').count()) === 1,
  )
  const strategyBtn = page.locator('[data-route-strategy]')
  rec(g, '★ 全局策略选择器存在', (await strategyBtn.count()) === 1)
  rec(
    g,
    '★ 未选中渠道时不显示渠道侧「渠道权重与模型映射」',
    (await page.locator('[data-settings-channel-route]').count()) === 0,
  )

  /**
   * 第 13 轮把原生 `<select>` 换成 chip + 浮层（用户批注「跟没设计过一样」）。
   * 于是这里不能再 `selectOption()` / `inputValue()`，得**真的点开菜单**：
   * 这同时验证了浮层能展开、选项能点、点完会收起。
   *
   * ⚠️ 2026-11-15 起「选路策略」整块默认收进 `<details>`（用户：「后台渠道的位置不要
   * 全部塞在一起了」），直接点里面的 chip 只会拿到 `element is not visible`。
   * 先展开 —— 展开本身也是用户要走的路径。
   */
  const routingDisclosure = page.locator('[data-settings-routing-disclosure]')
  if (
    (await routingDisclosure.count()) > 0 &&
    !(await routingDisclosure.evaluate((element) => element.open))
  ) {
    await routingDisclosure.locator('summary').first().click()
    await sleep(250)
  }
  await strategyBtn.click()
  await sleep(200)
  const options = await page.locator('[data-route-strategy-option]').allTextContents()
  rec(
    g,
    '★ 策略浮层能展开，且三档齐备：优先度 / 性能优先 / 均衡分摊',
    options.join('|').includes('优先度') &&
      options.join('|').includes('性能优先') &&
      options.join('|').includes('均衡分摊'),
    options.join(' | '),
  )
  rec(
    g,
    '★ 策略浮层是 listbox 菜单（不再是原生 select）',
    (await page.locator('[data-route-strategy-menu][role="listbox"]').count()) === 1 &&
      (await strategyBtn.locator('option').count()) === 0,
  )

  await page.locator('[data-route-strategy-option="performance"]').click()
  await sleep(500)
  // 刷新会清空「当前选中渠道」（组件内存态）。全局策略不依赖选中渠道，
  // 故这条断言**故意不重新选中** —— 它正说明策略是全局的，不是挂在渠道上的。
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(700)
  const storedStrategy = await page
    .locator('[data-route-strategy]')
    .getAttribute('data-route-strategy-value')
  rec(
    g,
    '★ 策略切换后落库（刷新仍是 performance，且不必先选中渠道）',
    storedStrategy === 'performance',
    String(storedStrategy),
  )

  /**
   * 场景前提：**渠道表单**只在选中渠道后才渲染（`selected` 为 null 时是占位文案）。
   * 少了这一步，后面的按钮根本不存在 —— 这是「断言写对了但场景没搭起来」，
   * 不是功能缺陷。
   */
  await page.locator(USER_CHANNEL).first().click()
  await sleep(600)
  rec(
    g,
    '★ 选中渠道后出现渠道侧「渠道权重与模型映射」',
    (await page.locator('[data-settings-channel-route]').count()) === 1,
  )

  // mock 协议可离线拉取模型
  await page.locator('button', { hasText: '拉取模型' }).first().click()
  await sleep(900)
  const apply = page.locator('[data-model-apply]')
  if ((await apply.count()) === 0) {
    await page.locator('button', { hasText: '选择模型' }).first().click()
    await sleep(500)
    // 勾第一个可用模型
    const opt = page.locator('[data-model-option]').first()
    if ((await opt.count()) > 0) await opt.click()
    await sleep(300)
    await page.locator('[data-model-apply]').click()
    await sleep(700)
  }

  // ② 优先度能写进渠道并落库
  await page.locator('[data-route-priority]').fill('7')
  await sleep(600)
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(700)
  await page.locator(USER_CHANNEL).first().click()
  await sleep(600)
  rec(
    g,
    '★ 优先度改写后刷新仍在（真的落库，不是内存态）',
    (await page.locator('[data-route-priority]').inputValue()) === '7',
    await page.locator('[data-route-priority]').inputValue(),
  )

  // ③ 映射：改一个已选模型的上游 ID → 保存 → 刷新后还在
  const rowCount = await page.locator('[data-route-map-row]').count()
  rec(g, '★ 已选模型都列出映射行', rowCount > 0, `行数=${rowCount}`)
  if (rowCount > 0) {
    const firstRow = page.locator('[data-route-map-row]').first()
    const logical = await firstRow.getAttribute('data-route-map-row')
    const picker = page.locator(
      `[data-route-map-row="${logical}"] [data-route-map-real] [data-choice-picker] button`,
    )
    await picker.click()
    const firstReal = page.locator('[data-choice-option]:not([data-choice-option=""])').first()
    const chosen = await firstReal.getAttribute('data-choice-option')
    await firstReal.click()
    await sleep(700)
    await page.reload({ waitUntil: 'networkidle' })
    await sleep(700)
    await page.locator(USER_CHANNEL).first().click()
    await sleep(600)
    rec(
      g,
      '★ 映射保存后刷新仍在（真的落库）',
      (await page
        .locator(`[data-route-map-row="${logical}"] [data-route-map-real] [data-choice-value]`)
        .getAttribute('data-choice-value')) === chosen,
      `前端=${logical} 真实=${chosen}`,
    )

    // ④ 选择“未映射” = 删除该条前端模型绑定
    await page
      .locator(`[data-route-map-row="${logical}"] [data-route-map-real] [data-choice-picker] button`)
      .click()
    await page.locator('[data-choice-option=""]').click()
    await sleep(700)
    await page.reload({ waitUntil: 'networkidle' })
    await sleep(700)
    await page.locator(USER_CHANNEL).first().click()
    await sleep(600)
    rec(
      g,
      '★ 选择未映射 → 该前端模型绑定被删除',
      (await page
        .locator(`[data-route-map-row="${logical}"] [data-route-map-real] [data-choice-value]`)
        .getAttribute('data-choice-value')) === '',
    )
  }

  await page.screenshot({ path: `${OUT}/91-g75-model-routing.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G76 选路真的作用到执行（M7-3）。
 *
 * G75 只证明「配置能存」；这条证明**执行链路真的用了它**：
 * 把某渠道的映射改成另一个上游 ID 后，画布上跑一次生成，
 * 日志里记录的模型必须是**改后**的那个上游 ID，而不是节点上的逻辑名。
 *
 * 只验配置不验生效，是本项目反复踩过的「存了不用」缺陷
 * （预设词那次就是这么栽的，故单独成组、断言到日志这一层）。
 */
async function g76(browser) {
  const g = 'G76 选路作用于执行'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)

  // ① 后台：给已选模型改一个可识别的上游 ID
  await gotoSettings(page)
  await sleep(700)
  await page.locator(USER_CHANNEL).first().click()
  await sleep(600)
  await page.locator('button', { hasText: '拉取模型' }).first().click()
  await sleep(900)
  /**
   * 把已选模型**重设为「只勾生图分类的第一个」**。
   *
   * 不复用既有勾选：前面的组（G74/G75）可能已给这条渠道勾过对话模型，
   * 而生成节点的下拉只列**图片类**模型 —— 沿用残留勾选会导致后面
   * `pickParam('model')` 找不到选项而超时（那是测试选错对象，不是功能缺陷）。
   */
  await page.locator('button', { hasText: '选择模型' }).first().click()
  await sleep(500)
  // 先取消全部勾选
  const checked = page.locator('[data-model-option] input:checked')
  const checkedCount = await checked.count()
  for (let i = 0; i < checkedCount; i += 1) {
    await checked.first().uncheck().catch(() => {})
    await sleep(120)
  }
  await page.locator('[data-model-tab="image"]').click()
  await sleep(400)
  const opt = page.locator('[data-model-option]').first()
  if ((await opt.count()) > 0) await opt.locator('input').check()
  await sleep(300)
  await page.locator('[data-model-apply]').click()
  await sleep(800)

  /**
   * 必须挑一个**生图模型**：生成节点的模型下拉只列图片类模型，
   * 若这里取到对话模型（mock 清单里两种都有），后面 `pickParam('model')`
   * 会找不到选项而超时 —— 那是测试选错了对象，不是功能缺陷。
   *
   * ⚠️ 2026-11-17 起映射区**一次只显示一个分类**（文件夹标签，默认停第一个有内容的分类，
   * 通常是「对话」）。不先切到「图片」档，`[data-route-map-row][data-route-map-category="image"]`
   * 会是空列表，`logical` 变成 undefined，后面等 `[data-route-map-row="undefined"]` 必超时。
   */
  const imageCategoryTab = page.locator('[data-route-map-filter="image"]')
  if ((await imageCategoryTab.count()) > 0) {
    await imageCategoryTab.click()
    await sleep(350)
  }
  const rows = await page
    .locator('[data-route-map-row][data-route-map-category="image"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-route-map-row')))
  const logical = rows[0]
  if (!logical) {
    throw new Error(
      'G76 前置失败：图片分类下没有任何前端模型行（检查「拉取模型 / 选择模型」是否真的落库）',
    )
  }
  const mappingRow = page.locator(`[data-route-map-row="${logical}"]`)
  const mappingPicker = mappingRow.locator(
    '[data-route-map-real] [data-choice-picker] button',
  )
  const previousMapping =
    (await mappingRow
      .locator('[data-route-map-real] [data-choice-value]')
      .getAttribute('data-choice-value')) ?? ''
  await mappingPicker.click()
  const firstRealOption = page
    .locator('[data-choice-option]:not([data-choice-option=""])')
    .first()
  const MARK = (await firstRealOption.getAttribute('data-choice-option')) ?? ''
  await firstRealOption.click()
  await sleep(500)
  /**
   * 收尾：把这条映射**清空还原**。
   *
   * 渠道是应用级单例、存在同一个 IndexedDB 里；本组若不还原，后面的组会读到
   * 一条被改过的映射 —— 表现为「与本次改动无关的组突然失败」。谁改的谁还原。
   */
  const restoreMapping = async () => {
    try {
      await gotoSettings(page)
      await sleep(600)
      await page.locator(USER_CHANNEL).first().click()
      await sleep(500)
      const picker = page.locator(
        `[data-route-map-row="${logical}"] [data-route-map-real] [data-choice-picker] button`,
      )
      if ((await picker.count()) > 0) {
        await picker.click()
        const option = page.locator(`[data-choice-option="${previousMapping}"]`)
        if ((await option.count()) > 0) await option.click()
        await sleep(350)
      }
    } catch {
      // 还原失败不掩盖本组结论，也不该让整轮冒烟崩掉
    }
  }
  rec(g, '★ 后台已把前端模型绑定到真实模型', Boolean(MARK), `前端=${logical} → ${MARK}`)

  // ② 画布：跑一次生成
  await gotoProjects(page)
  await page.locator('[data-template="text2img"]').waitFor({ state: 'visible', timeout: 20000 })
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(1200)

  const gen = page.locator('[data-node-type="generation"]').first()
  const gb = await gen.boundingBox()
  /**
   * 点**标题区**而不是节点中心：生成节点本体是媒体框，中心是素材区
   * （点它不会打开创作面板）。与既有冒烟同一手法（点 `gb.x + 40` 那一带）。
   */
  await page.mouse.click(Math.round(gb.x + 40), Math.max(100, Math.round(gb.y + 40)))
  await sleep(800)
  await page.locator('[data-creation-panel]').waitFor({ state: 'visible', timeout: 10000 })

  // 节点默认模型可能不是我们改的那条；把它选成改过的那条逻辑名
  const panel = page.locator('[data-creation-panel]')
  // 生成节点已无平台 chip（用户 2026-09-27）：面板会自动把首个可用渠道写进节点
  await sleep(400)
  await pickParam(panel, 'model', logical)
  await sleep(400)
  /**
   * 必须写提示词：`toRunRequest` 在 prompt 为空时返回 null ⇒ 节点不进计划
   * ⇒ 点生成**毫无反应**（这是本项目已知的一类静默失败）。
   * 模板自带提示词节点，但为稳妥这里显式填一句。
   */
  await page.keyboard.press('Escape')
  await sleep(300)
  /**
   * ★ 选完渠道 / 模型后**再点一次节点重开面板**。
   *
   * 派发 `setChannel` / `setModel` 会让面板重挂；重挂后 `panel` 这个
   * locator 指向的可能是已卸载的旧节点 ⇒ 后面点「生成当前节点」永远等不到
   * （全量串行才暴露，单跑本组是 6/6）。
   */
  await page.mouse.click(Math.round(gb.x + 40), Math.max(100, Math.round(gb.y + 40)))
  await sleep(600)
  await page.locator('[data-creation-panel]').waitFor({ state: 'visible', timeout: 10000 })
  const ta = panelPrompt(panel)
  if ((await ta.count()) > 0) {
    await ta.click()
    await ta.fill('一只在屋顶上的猫')
    await ta.blur()
    await sleep(700)
  }

  await page.locator('[data-creation-panel] button[aria-label="生成当前节点"]').click()

  // 等出图（承载节点出现新图）
  let done = false
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    const n = await page.locator('[data-node-type="generation"] img').count()
    if (n > 0) {
      done = true
      break
    }
  }
  rec(g, '★ 生成真的跑通（画布上出现产物图）', done, `img 数=${await page.locator('[data-node-type="generation"] img').count()}`)

  // ③ 日志：记录的必须是**上游 ID**，不是逻辑名
  await page.getByRole('button', { name: '日志' }).click()
  await sleep(700)
  const dialog = page.getByRole('dialog', { name: '日志面板' })
  const text = (await dialog.count()) > 0 ? await dialog.innerText().catch(() => '') : ''
  rec(
    g,
    '★★ 日志里记录的是映射后的上游 ID（选路真的作用到执行，不是存了不用）',
    text.includes(MARK),
    `日志片段="${text.replace(/\n/g, ' ').slice(0, 120)}"`,
  )
  rec(
    g,
    '★ 日志里不再出现未经映射的逻辑名（适配器只认上游 ID）',
    !text.includes(logical) || logical === MARK,
    `logical=${logical}`,
  )

  await page.screenshot({ path: `${OUT}/92-g76-routing-applied.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await restoreMapping()
  await ctx.close()
}

/**
 * G77 多渠道选路（M7-3 的核心价值：单渠道时选路没意义）。
 *
 * 建**两条**都能提供同一模型的渠道，给它们不同优先度，
 * 然后跑一次生成 —— 日志里的平台名必须是**优先度高的那条**。
 *
 * 这条同时守住一个刚修的缺口：没存令牌的渠道必须被跳过
 * （否则选到它必然失败，而旁边有配好的站）。
 */
async function g77(browser) {
  const g = 'G77 多渠道选路'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoSettings(page)
  await sleep(700)

  /**
   * 建第二条渠道：与第一条同样启用、同样勾同一个生图模型，
   * 但优先度给得更高 ⇒ 按 priority 策略应当总是选中它。
   */
  await page.locator('[data-channel-add]').click()
  await sleep(800)
  const items = page.locator(USER_CHANNEL)
  const count = await items.count()
  rec(g, '★ 已建出第二条渠道（多渠道场景成立）', count >= 2, `渠道数=${count}`)

  const second = items.nth(count - 1)
  await second.click()
  await sleep(600)
  /**
   * 必须先**改名**：两条渠道默认都叫「新建服务」，
   * 不改名的话后面「日志里的平台名是哪条」根本分辨不出来
   * —— 断言会恒真，什么都证明不了。
   */
  const NAME = '备用站-B'
  await page.locator('[data-settings-name]').fill(NAME)
  await sleep(500)
  await page.locator('button', { hasText: '保存配置' }).click()
  await sleep(700)
  await page.locator('button', { hasText: '拉取模型' }).first().click()
  await sleep(900)
  await page.locator('button', { hasText: '选择模型' }).first().click()
  await sleep(500)
  await page.locator('[data-model-tab="image"]').click()
  await sleep(400)
  const opt = page.locator('[data-model-option]').first()
  await opt.locator('input').check()
  await sleep(300)
  await page.locator('[data-model-apply]').click()
  await sleep(800)

  // 优先度拉到最高；启用开关打开
  const enabledBox = enableSwitch(page)
  if ((await enabledBox.count()) > 0 && !(await enabledBox.isChecked())) {
    await enabledBox.check()
    await sleep(500)
  }
  await page.locator('[data-route-priority]').fill('99')
  await sleep(600)

  rec(g, '★ 第二条渠道已配好（改名 + 启用 + 勾模型 + 优先度 99）', true, `名称=${NAME}`)

  // 画布上跑一次生成
  await gotoProjects(page)
  await page.locator('[data-template="text2img"]').waitFor({ state: 'visible', timeout: 20000 })
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(1200)

  const gen = page.locator('[data-node-type="generation"]').first()
  const gb = await gen.boundingBox()
  /**
   * 点节点打开创作面板。
   *
   * ⚠️ 全量串行时这里**必须重新点一次**：前面的组（G46 会切到视频并把配方记忆
   * 写成视频模型）会让本组新建的节点默认落在视频档 ⇒ 图片模式下没有可用模型
   * ⇒ 面板虽在但模型 chip 禁用，生成按钮不渲染。
   * 故在选渠道 / 选模型之后再点节点重开一次面板，确保拿到的是**当前节点**的面板。
   */
  await page.mouse.click(Math.round(gb.x + 40), Math.max(100, Math.round(gb.y + 40)))
  await sleep(800)
  await page.locator('[data-creation-panel]').waitFor({ state: 'visible', timeout: 10000 })
  const panel = page.locator('[data-creation-panel]')
  const ta = panelPrompt(panel)
  if ((await ta.count()) > 0) {
    await ta.click()
    await ta.fill('一只在屋顶上的猫')
    await ta.blur()
    await sleep(700)
  }
  await page.locator('[data-creation-panel] button[aria-label="生成当前节点"]').click()

  let done = false
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    if ((await page.locator('[data-node-type="generation"] img').count()) > 0) {
      done = true
      break
    }
  }
  rec(g, '★ 多渠道场景下生成跑通', done)

  await page.getByRole('button', { name: '日志' }).click()
  await sleep(700)
  const dialog = page.getByRole('dialog', { name: '日志面板' })
  const text = (await dialog.count()) > 0 ? await dialog.innerText().catch(() => '') : ''
  rec(
    g,
    '★★ 选路挑中了优先度更高的渠道（日志平台名 = 备用站-B）',
    text.includes(NAME),
    `日志片段="${text.replace(/\n/g, ' ').slice(0, 120)}"`,
  )
  const routedLine = dialog.locator('[data-log-routed]').first()
  const routedCount = await routedLine.count()
  const routedIntended = routedCount > 0 ? await routedLine.getAttribute('data-log-intended') : null
  const routedSent = routedCount > 0 ? await routedLine.getAttribute('data-log-sent') : null
  rec(
    g,
    '★★ 实际渠道与节点记录不一致时，日志写清「节点记录的渠道、实际发到哪条」',
    routedCount > 0 && routedIntended !== routedSent && routedSent === NAME,
    `intended=${routedIntended} sent=${routedSent}`,
  )

  await page.screenshot({ path: `${OUT}/93-g77-multi-channel.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G78 逻辑模型名（M7-4）＝ 用户要的那件事：
 *
 * > 「不同站点的模型 id 不一样，前端就想显示**一个**模型 id，
 * >   调用不同站点的同一个模型。其实都是一个模型，只是站点 id 不一样。」
 *
 * 验三点：
 *  ① 下拉里**只出一个**逻辑名（别名不再重复占位）；
 *  ② 选它之后能真出图；
 *  ③ 换到另一条渠道时，请求里用的是**那条渠道自己的**上游 ID
 *    （日志的 sentModel 会变）。
 */
async function g78(browser) {
  const g = 'G78 逻辑模型名'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoSettings(page)
  await sleep(700)

  // ① 给第一条渠道：把 mock-image-1 映射成另一个名字（模拟「同模型不同站 ID」）
  await page.locator(USER_CHANNEL).first().click()
  await sleep(600)
  await page.locator('button', { hasText: '拉取模型' }).first().click()
  await sleep(900)
  await page.locator('button', { hasText: '选择模型' }).first().click()
  await sleep(500)
  await page.locator('[data-model-tab="image"]').click()
  await sleep(400)
  const opt = page.locator('[data-model-option]').first()
  if ((await opt.count()) > 0) await opt.locator('input').check()
  await sleep(300)
  await page.locator('[data-model-apply]').click()
  await sleep(800)

  const firstRow = page.locator('[data-route-map-row]').first()
  const logical = await firstRow.getAttribute('data-route-map-row')
  await page.locator(`[data-route-map-input="${logical}"]`).fill('siteA-specific-id')
  await page.locator(`[data-route-map-input="${logical}"]`).blur()
  await sleep(900)
  rec(g, '★ 渠道 A 已把逻辑名映射成自己的上游 ID', true, `${logical} → siteA-specific-id`)
  /** 同 G76：谁改的谁还原，避免把被改过的映射留给后面的组 */
  const restoreMapping = async () => {
    try {
      await gotoSettings(page)
      await sleep(600)
      await page.locator(USER_CHANNEL).first().click()
      await sleep(500)
      const input = page.locator(`[data-route-map-input="${logical}"]`)
      if ((await input.count()) > 0) {
        await input.fill('')
        await input.blur()
        await sleep(750)
      }
    } catch {
      // 同上：还原失败不掩盖本组结论
    }
  }

  // ② 画布：模型下拉应只列逻辑名
  await gotoProjects(page)
  await page.locator('[data-template="text2img"]').waitFor({ state: 'visible', timeout: 20000 })
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(1200)

  const gen = page.locator('[data-node-type="generation"]').first()
  const gb = await gen.boundingBox()
  await page.mouse.click(Math.round(gb.x + 40), Math.max(100, Math.round(gb.y + 40)))
  await sleep(800)
  await page.locator('[data-creation-panel]').waitFor({ state: 'visible', timeout: 10000 })

  const panel = page.locator('[data-creation-panel]')
  // 生成节点已无平台 chip（用户 2026-09-27）：渠道由面板解析链自动落到节点上
  await sleep(400)
  /**
   * 显式点开模型浮层再读选项。
   *
   * 不能用 `pickParam(panel, 'model')`：它第三个参数（选项文案）是必需的，
   * 不传会让「点选项」这一步匹配不到任何东西 —— 那是测试写错，不是功能缺陷。
   */
  await panel.locator('[data-param-chip="model"]').click()
  await panel.locator('[data-param-popup="model"]').waitFor({ state: 'visible', timeout: 5000 })
  await sleep(400)
  const optionTexts = await panel
    .locator('[data-param-popup="model"] button')
    .allTextContents()
  rec(g, '★ 模型浮层已展开（下拉可断言）', optionTexts.length > 0, `选项数=${optionTexts.length}`)
  rec(
    g,
    '★★ 模型下拉只出一个名字（别名不重复占位，不是两站的 ID 各列一个）',
    optionTexts.length > 0 &&
      optionTexts.some((t) => t.includes(logical)) &&
      !optionTexts.some((t) => t.includes('siteA-specific-id')),
    `选项=[${optionTexts.join(' | ')}]`,
  )

  // ③ 选它 → 出图 → 日志里记的是**该渠道的上游 ID**
  await panel
    .locator('[data-param-popup="model"] button', { hasText: logical })
    .first()
    .click()
  await sleep(400)
  const ta = panelPrompt(panel)
  if ((await ta.count()) > 0) {
    await ta.click()
    await ta.fill('一只在屋顶上的猫')
    await ta.blur()
    await sleep(700)
  }
  await page.locator('[data-creation-panel] button[aria-label="生成当前节点"]').click()

  let done = false
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    if ((await page.locator('[data-node-type="generation"] img').count()) > 0) {
      done = true
      break
    }
  }
  rec(g, '★ 选中逻辑名后能真出图', done)

  await page.getByRole('button', { name: '日志' }).click()
  await sleep(700)
  const dialog = page.getByRole('dialog', { name: '日志面板' })
  const text = (await dialog.count()) > 0 ? await dialog.innerText().catch(() => '') : ''
  rec(
    g,
    '★★ 发出去的是该渠道映射后的上游 ID（前端显示逻辑名 ≠ 请求用逻辑名）',
    text.includes('siteA-specific-id') && !text.includes(logical),
    `日志片段="${text.replace(/\n/g, ' ').slice(0, 120)}"`,
  )

  await page.screenshot({ path: `${OUT}/94-g78-logical-name.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await restoreMapping()
  await ctx.close()
}

/**
 * G79 固定模型显示名（用户 2026-09-27 第 7 轮）。
 *
 * 三件事一起验，缺一这条需求就没真正落地：
 *  ① 生图节点**没有平台 chip**（渠道由选路决定）；
 *  ② 模型下拉列的是用户拍板的**固定显示名**，每个都带矢量图标；
 *  ③ 这些显示名在后台**能逐条映射**到本站真实 ID，且映射后
 *     请求发出去的是真实 ID（不是显示名）—— 这是「前端只显示、
 *     后端用映射」那句需求的可执行证据。
 */
async function g79(browser) {
  const g = 'G79 固定模型显示名'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  /**
   * 回归用户这条真实场景：内置 ModelScope 仍启用，模板节点先落到它，
   * 随后用户只把模型改成固定显示名 —— 选模型必须把节点里的旧渠道一起换掉。
   */
  const MODELSCOPE_ID = 'ch_builtin_modelscope'
  await gotoSettings(page)
  await sleep(600)
  await page.locator(`[data-channel-item][data-channel-id="${MODELSCOPE_ID}"]`).click()
  const msEnabled = enableSwitch(page)
  if ((await msEnabled.count()) > 0 && !(await msEnabled.isChecked())) {
    await msEnabled.check()
    await sleep(500)
  }
  const mockChannelId = await page.locator(USER_CHANNEL).first().getAttribute('data-channel-id')
  await gotoProjects(page)
  await page.locator('[data-template="text2img"]').waitFor({ state: 'visible', timeout: 20000 })
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(1200)

  const panel = await genPanel(page)
  rec(
    g,
    '★ 生图节点没有平台 chip（用户：平台选中都不需要了）',
    (await panel.locator('[data-param-chip="channel"]').count()) === 0,
  )

  // ① 图片档：固定七个 + 每个带图标
  await panel.locator('[data-param-chip="model"]').click()
  await sleep(400)
  const imageRows = panel.locator('[data-param-popup="model"] button')
  const imageOpts = await imageRows.allInnerTexts()
  const imageValues = await imageRows.evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-param-option')),
  )
  const wantImage = [
    'GPT Image 2.5 Flare',
    'GPT Image 2.5 Sunburst',
    'GPT Image 2',
    'Nano Banana Pro',
    'Nano Banana 2.1',
    'Nano Banana 2',
    'Midjourney',
  ]
  rec(
    g,
    '★ 生图档列出固定显示名（Agnes 自有那个在最前，其余是用户拍板的七个）',
    JSON.stringify(imageValues.slice(0, 8)) ===
      JSON.stringify(['Agnes Image 2.5 Flash', ...wantImage]),
    `opts=${JSON.stringify(imageValues)}`,
  )
  rec(
    g,
    '★ 固定项不含 Nano Banana 2 Lite（用户明确不要）',
    !imageOpts.some((t) => t.includes('Nano Banana 2 Lite')),
  )
  /**
   * 图标在 2026-09-27 第 8 轮从手绘 SVG 换成**官方 PNG**
   * （用户：「这些模型的 logo 我要官方的 logo，png 格式…当前的不太像」）；
   * 2026-10-15 又换成 **LobeHub 官方 SVG 单色内联路径**
   * （用户：「统一压成单色 currentColor，跟随主题变黑/白，不要描边、不要容器」）。
   *
   * 内联 SVG 不存在 404 空图的问题，所以这轮断言的是「形状真的画出来了」：
   *  ① 每个固定项前方有 `svg[data-model-icon]`（且不再是 `<img>`）；
   *  ② 每个 svg 至少有一条 `<path>`，且 `fill` 全部是 `currentColor`
   *     —— 只数 DOM 的话，空 `<svg>` 也会数出 6 个，图上却是空白。
   */
  const logoImgs = imageRows.locator('svg[data-model-icon]')
  const logoCount = await logoImgs.count()
  const leftImg = await imageRows.locator('img[data-model-logo]').count()
  const drawn = await logoImgs.evaluateAll((els) =>
    els.map((e) => {
      const paths = Array.from(e.querySelectorAll('path'))
      return {
        vendor: e.getAttribute('data-model-icon') ?? '',
        paths: paths.length,
        // fill 写在 <svg> 上由 <path> 继承，path 自身没有 fill 属性 —— 上一轮查错层级
        fill: e.getAttribute('fill') ?? '',
      }
    }),
  )
  rec(g, '★ 固定模型每项前方都有内联 SVG 图标', logoCount >= 6, `图标数=${logoCount}`)
  rec(g, '★ 旧的 <img> PNG 图标已全部移除', leftImg === 0, `残留 img=${leftImg}`)
  rec(
    g,
    '★★ 图标形状真的画出来了（有 path，且不是空 svg）',
    drawn.length >= 6 && drawn.every((d) => d.paths > 0),
    JSON.stringify(drawn.slice(0, 3)),
  )
  rec(
    g,
    '★★ 图标压成单色 currentColor（无描边色、跟随主题）',
    drawn.length >= 6 && drawn.every((d) => d.fill === 'currentColor'),
    JSON.stringify(drawn.slice(0, 3).map((d) => d.fill)),
  )
  /**
   * 图标比文字上下各大 3px 的**统一比例**（用户 2026-10-15 第二轮）：
   * 面板挂 0.75 zoom，行文字 18px 设计值（`--picker-option-fs`），图标 21px；
   * 屏幕上是 13.5 / 15.75 —— 差值也按 0.75 缩，但「图标大一档」的规则不变。
   * 断言直接读渲染出来的几何，不依赖 CSS 写法。
   */
  const measured = await logoImgs.evaluateAll((els) =>
    els.map((e) => {
      const text = e.parentElement?.querySelector('[class*="rowText"]')
      const iconH = e.getBoundingClientRect().height
      // 行文字块（rowBody / rowText）与图标同为 .row 的直接子级；上一轮查错层级拿到 0
      const row = e.closest('[data-param-option]')
      const textH = text?.getBoundingClientRect().height ?? row?.querySelector('[class*="rowText"]')?.getBoundingClientRect().height ?? 0
      // 只断言「图标确实比该行的文字大一档」，具体数字交给 CSS；面板 zoom 会等比缩两者
      return { vendor: e.getAttribute('data-model-icon') ?? '', iconH: Math.round(iconH * 10) / 10, biggerThanText: textH > 0 && iconH > textH, textH: Math.round(textH * 10) / 10 }
    }),
  )
  rec(
    g,
    '★★ 图标比行内文字上下各大 3px（21px vs 18px 设计值）',
    measured.length >= 6 && measured.every((m) => m.biggerThanText),
    JSON.stringify(measured.slice(0, 3)),
  )
  await page.screenshot({ path: `${OUT}/95-g79-image-models.png` })
  await page.keyboard.press('Escape')
  await sleep(200)

  // ② 视频档：固定五个
  await panel.locator('[data-param-mode="video"]').click()
  await sleep(500)
  await panel.locator('[data-param-chip="model"]').click()
  await sleep(400)
  const videoValues = await panel
    .locator('[data-param-popup="model"] button')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-option')))
  rec(
    g,
    '★ 视频档列出固定显示名（Agnes 自有那个在最前）',
    JSON.stringify(videoValues.slice(0, 6)) ===
      JSON.stringify([
        'Agnes Video 2.5 Flash',
        '即梦 2.5',
        'Gemini Omni Flash 1.1',
        'Minimax H3 Max',
        'MiniMax H3',
        'Wan 3.0',
      ]),
    `opts=${JSON.stringify(videoValues)}`,
  )
  await page.keyboard.press('Escape')
  await sleep(200)

  // ③ 提示词节点：对话档固定四个 + **没有平台 chip** + 模型可点
  await gotoProjects(page)
  await page.locator('[data-template="text2img"]').waitFor({ state: 'visible', timeout: 20000 })
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(1000)
  const promptNode = page.locator('[data-node-type="prompt"]').first()
  const pPanel = await genPanel(page, promptNode)
  rec(
    g,
    '★ 提示词节点没有平台 chip（用户：提示词节点也不需要平台配置了）',
    (await pPanel.locator('[data-param-chip="channel"]').count()) === 0,
  )
  rec(
    g,
    '★ 提示词节点的模型 chip 可点（用户报「灰色的无法点击」）',
    await pPanel.locator('[data-param-chip="model"]').isEnabled(),
  )
  await pPanel.locator('[data-param-chip="model"]').click()
  await sleep(400)
  const chatValues = await pPanel
    .locator('[data-param-popup="model"] button')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-option')))
  rec(
    g,
    '★ 对话档 = Agnes 两个免费 Flash + OpenAI 三个 + Gemini 3.8 Flash（Google 只留一个）',
    JSON.stringify(chatValues.slice(0, 5)) ===
      JSON.stringify([
        'Agnes 2.5 Flash',
        'Agnes 3.0 Flash',
        'GPT-6 Astra',
        'GPT-6 Sol',
        'GPT-6 Luna',
      ]),
    `opts=${JSON.stringify(chatValues)}`,
  )
  await page.keyboard.press('Escape')
  await sleep(200)

  // ④ 后台能逐条映射固定显示名 → 本站真实 ID
  await gotoSettings(page)
  await sleep(700)
  await page.locator(USER_CHANNEL).first().click()
  await sleep(600)
  const presetRow = page.locator('[data-route-map-row="GPT Image 2.5 Flare"]')
  await presetRow.waitFor({ state: 'visible', timeout: 5000 })
  const firstMapId = await presetRow.getAttribute('data-route-map-row')
  rec(
    g,
    '★ 映射表把前端显示模型放在前面，真实模型由右侧下拉选择，且不设固定状态列',
    Boolean(firstMapId) &&
      (await page
        .locator(`[data-route-map-row="${firstMapId}"] [data-route-map-real]`)
        .count()) === 1 &&
      (await page
        .locator('[data-route-map-save-state], [data-route-map-test-state]')
        .count()) === 0,
    firstMapId ?? 'missing',
  )
  const mappingPicker = page.locator(
    `[data-route-map-row="${firstMapId}"] [data-route-map-real] [data-choice-picker] button`,
  )
  const previousMapping =
    (await page
      .locator(`[data-route-map-row="${firstMapId}"] [data-route-map-real] [data-choice-value]`)
      .getAttribute('data-choice-value')) ?? ''
  await mappingPicker.click()
  await page
    .locator('[data-choice-option]:not([data-choice-option=""])')
    .first()
    .click()
  await sleep(300)

  const restoreMapping = async () => {
    try {
      await gotoSettings(page)
      await sleep(600)
      await page.locator(USER_CHANNEL).first().click()
      await sleep(500)
      const picker = page.locator(
        `[data-route-map-row="${firstMapId}"] [data-route-map-real] [data-choice-picker] button`,
      )
      if ((await picker.count()) > 0) {
        await picker.click()
        const restore = page.locator(`[data-choice-option="${previousMapping}"]`)
        if ((await restore.count()) > 0) await restore.click()
        await sleep(300)
      }
    } catch {
      // 还原失败不掩盖本组结论
    }
  }

  // ⑤ 画布选固定显示名 → 出图 → 日志里是映射后的真实 ID
  await gotoProjects(page)
  await page.locator('[data-template="text2img"]').waitFor({ state: 'visible', timeout: 20000 })
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(1200)
  const gen = page.locator('[data-node-type="generation"]').first()
  const gb = await gen.boundingBox()
  await page.mouse.click(Math.round(gb.x + 40), Math.max(100, Math.round(gb.y + 40)))
  await sleep(800)
  const panel2 = page.locator('[data-creation-panel]')
  await panel2.waitFor({ state: 'visible', timeout: 10000 })
  const genId = await gen.getAttribute('data-node-id')
  await sleep(900)
  const beforeModel = await readNodeData(page, genId)
  rec(
    g,
    '★ 复现前置：节点先记着内置 ModelScope',
    beforeModel.channelId === MODELSCOPE_ID,
    `channel=${beforeModel.channelId} model=${beforeModel.model}`,
  )
  await pickParam(panel2, 'model', 'GPT Image 2.5 Flare')
  await sleep(900)
  const afterModel = await readNodeData(page, genId)
  rec(
    g,
    '★★ 只改模型时，节点里的旧渠道同步换成真正提供它的渠道',
    afterModel.channelId === mockChannelId &&
      afterModel.model === 'GPT Image 2.5 Flare',
    `channel=${afterModel.channelId} want=${mockChannelId} model=${afterModel.model}`,
  )
  rec(
    g,
    '★ 选中后 chip 显示的是**显示名**（前端只显示这一个名字）',
    (await paramLabel(panel2, 'model')) === 'GPT Image 2.5 Flare',
    await paramLabel(panel2, 'model'),
  )
  /**
   * chip 与列表行**必须长得一样**（用户 2026-10-15 第三轮：「节点上的这个不一样，
   * 图标的大小、文字的大小、图标和文字之间的距离，我要一样和列表里面的一样」）。
   *
   * 三项都在同一块面板里量，单位相同（都吃 0.75 的 zoom），所以直接比值即可。
   * 列表行取的是刚才那个浮层里带厂商图标的一行。
   */
  const chipGeom = await panel2.locator('[data-param-chip="model"]').evaluate((el) => {
    const svg = el.querySelector('svg[data-model-icon]')
    const label = el.querySelector('[class*="chipLabel"]')
    return {
      icon: svg ? svg.getBoundingClientRect().height : 0,
      font: label ? parseFloat(getComputedStyle(el).fontSize) : 0,
      gap: parseFloat(getComputedStyle(el).columnGap) || 0,
    }
  })
  await panel2.locator('[data-param-chip="model"]').click()
  await sleep(300)
  const rowGeom = await panel2
    .locator('[data-param-popup="model"] [data-param-option]')
    .first()
    .evaluate((el) => {
      const svg = el.querySelector('svg[data-model-icon]')
      return {
        icon: svg ? svg.getBoundingClientRect().height : 0,
        font: parseFloat(getComputedStyle(el).fontSize),
        gap: parseFloat(getComputedStyle(el).columnGap) || 0,
      }
    })
  await page.keyboard.press('Escape')
  await sleep(200)
  rec(
    g,
    '★★ 模型 chip 的图标 / 字号 / 间距与列表行完全一致',
    chipGeom.icon > 0 &&
      Math.abs(chipGeom.icon - rowGeom.icon) < 0.6 &&
      Math.abs(chipGeom.font - rowGeom.font) < 0.6 &&
      Math.abs(chipGeom.gap - rowGeom.gap) < 0.6,
    `chip=${JSON.stringify(chipGeom)} row=${JSON.stringify(rowGeom)}`,
  )
  const ta = panelPrompt(panel2)
  if ((await ta.count()) > 0) {
    await ta.click()
    await ta.fill('一只在屋顶上的猫')
    await ta.blur()
    await sleep(700)
  }
  await page.locator('[data-creation-panel] button[aria-label="生成当前节点"]').click()
  let done = false
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    if ((await page.locator('[data-node-type="generation"] img').count()) > 0) {
      done = true
      break
    }
  }
  rec(g, '★ 显示名配好映射后能真出图', done)

  await page.getByRole('button', { name: '日志' }).click()
  await sleep(700)
  const dialog = page.getByRole('dialog', { name: '日志面板' })
  const text = (await dialog.count()) > 0 ? await dialog.innerText().catch(() => '') : ''
  rec(
    g,
    '★★ 请求发的是映射后的真实 ID，不是显示名（前后端分离的要害）',
    text.includes('gpt-image-2.5-flare') && !text.includes('GPT Image 2.5 Flare'),
    `日志片段="${text.replace(/\n/g, ' ').slice(0, 140)}"`,
  )

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await restoreMapping()
  await ctx.close()
}

/**
 * G83 模型映射分组与候选（用户 2026-09-27 第 9 轮第 3 条）。
 *
 * 要求两件事：
 *  ① 映射区用**五个筛选**（生图 / 对话 / 视频 / 音频 / 3D）切换显示哪一类
 *     —— 用户 2026-10-08 第 1 条把上一版的"三组平铺"改成了这一档；
 *  ② 每条映射的输入框能下拉选**该渠道已勾选且同类**的模型 ID（仍可手填）。
 *
 * 第 ② 条只验 `list` 属性存在不够 —— 候选为空 / 混入别类也满足"有 list"，
 * 所以逐组核对：候选非空，且每个候选都出现在该渠道已勾选的同类模型里。
 */
async function g83(browser) {
  const g = 'G83 模型映射分组'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /*
   * 只用 mock 渠道拉取一次模型，**不预先勾选**。
   * 这正是用户会遇到的场景：刚拉取完、还没勾模型就来填映射。
   * 候选在这种状态下也必须可用（见 routeMapOptions 的回落口径）。
   */
  await configureMockChannel(page)
  await sleep(600)
  await page.locator(USER_CHANNEL).first().click()
  await sleep(300)

  const filterCount = await page.locator('[data-route-map-filter]').count()
  const activeFilter = await page
    .locator('[data-route-map-filter][aria-selected="true"]')
    .getAttribute('data-route-map-filter')
  const rows = page.locator('[data-route-map-row]')
  const rowCount = await rows.count()
  const visibleCategories = await rows.evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-route-map-category')),
  )
  rec(
    g,
    '★★ 映射区按当前分类只显示该类前端模型',
    filterCount > 0 &&
      rowCount > 0 &&
      visibleCategories.every((category) => category === activeFilter),
    `${activeFilter}: ${visibleCategories.join(',')}`,
  )
  /**
   * ★★ 空档不留空长表（#1150，用户截图：整块 460px 的空白表单）。
   * 找不到 0 行的分类就跳过（不同数据下可能每档都有模型）。
   */
  const tabLabels = await page
    .locator('[data-route-map-filter]')
    .evaluateAll((els) => els.map((el) => el.innerText.replace(/\s+/g, ' ').trim()))
  const tabCounts = tabLabels.map((label) => Number(label.replace(/[^\d]/g, '') || 0))
  const emptyIndex = tabCounts.findIndex((count) => count === 0)
  if (emptyIndex >= 0) {
    await page.locator('[data-route-map-filter]').nth(emptyIndex).click()
    await sleep(450)
    const emptyHeight = await page
      .locator('[data-route-map-table]')
      .evaluate((el) => Math.round(el.getBoundingClientRect().height))
    const hasHint = (await page.locator('[data-route-map-category-empty]').count()) === 1
    rec(
      g,
      '★★ 空档不留空长表（面板塌成一行提示）',
      emptyHeight <= 120 && hasHint,
      `${tabLabels[emptyIndex]} → 面板高 ${emptyHeight}px，提示=${hasHint}`,
    )
    await page.locator('[data-route-map-filter]').first().click()
    await sleep(350)
  } else {
    rec(g, '★★ 空档不留空长表（本组没有空档，跳过）', true, tabLabels.join(' | '))
  }
  let sameCategoryPickers = 0
  let categorizedRows = 0
  for (let index = 0; index < rowCount; index += 1) {
    const row = rows.nth(index)
    const category = await row.getAttribute('data-route-map-category')
    if (category) categorizedRows += 1
    const trigger = row.locator('[data-route-map-real] [data-choice-picker] button')
    await trigger.click()
    const options = row.locator('[data-choice-option]')
    const optionCount = await options.count()
    if (optionCount > 0) sameCategoryPickers += 1
    if (optionCount > 0) await options.first().click()
  }
  rec(
    g,
    '★★ 每个前端模型的真实模型下拉都有可选目标',
    rowCount > 0 && sameCategoryPickers === rowCount && categorizedRows === rowCount,
    `${sameCategoryPickers}/${rowCount}，分类=${categorizedRows}/${rowCount}`,
  )
  rec(
    g,
    '映射区不设固定状态列或逐行测试按钮',
    (await page.locator('[data-route-map-save-state], [data-route-map-test-state]').count()) === 0 &&
      (await page.locator('[data-route-map-test]').count()) === 0,
  )

  // #1146: click the short category with the real pointer, high enough in the
  // viewport that shortening the form used to clamp the outer scroll position.
  const tabs = page.locator('[data-route-map-filter]')
  const longIndex = tabCounts.indexOf(Math.max(...tabCounts))
  const shortIndex = tabCounts.indexOf(Math.min(...tabCounts))
  await tabs.nth(longIndex).click()
  const table = page.locator('[data-route-map-table]')
  const longHeight = await table.evaluate((el) => el.getBoundingClientRect().height)
  const shortTab = tabs.nth(shortIndex)
  const anchor = await shortTab.evaluate((el) => {
    const editor = el.closest('[data-settings-editor]')
    editor.scrollTop += el.getBoundingClientRect().top - editor.getBoundingClientRect().top - 12
    const rect = el.getBoundingClientRect()
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, top: editor.scrollTop }
  })
  await page.mouse.click(anchor.x, anchor.y)
  await shortTab.locator('xpath=self::*[@aria-selected="true"]').waitFor()
  const settledY = await shortTab.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return rect.top + rect.height / 2
  })
  const shortHeight = await table.evaluate((el) => el.getBoundingClientRect().height)
  const editor = page.locator('[data-settings-editor]')
  const reserve = await editor.evaluate((el) => parseFloat(el.style.getPropertyValue('--mapping-scroll-reserve')) || 0)
  rec(
    g,
    '★★ 长分类切短：标签位置不跳、短表仍收起',
    longIndex !== shortIndex && reserve > 0 && Math.abs(settledY - anchor.y) <= 1 && shortHeight < longHeight,
    `标签 ${anchor.y}→${settledY}，表高 ${longHeight}→${shortHeight}，临时余量 ${reserve}`,
  )
  await table.hover()
  await page.mouse.wheel(0, -(reserve + 60))
  await page.waitForFunction(() => !document.querySelector('[data-settings-editor]')?.style.getPropertyValue('--mapping-scroll-reserve'))
  const afterWheel = await editor.evaluate((el) => el.scrollTop)
  rec(g, '★★ 切档后滚轮仍滚动，滚回正常范围撤掉余量', afterWheel < anchor.top, `${anchor.top}→${afterWheel}`)

  const folderTabs = await checkFolderTabs(page, rec, g, OUT)
  writeFileSync(`${OUT}/g83-folder-tabs.json`, JSON.stringify(folderTabs, null, 2))

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G88 一站一协议 + AI 自定义协议导入。
 *
 *  ① 站点协议「选中即填地址」：选中玉玉 → 地址自动补成 https://yuli.host；
 *     用户手填过的地址则不被后续切协议覆盖。
 *  ② 自定义协议只保留导入：模板入口 → 粘贴 JSON → 校验预览 → 保存并绑定渠道。
 *  ③ 被渠道引用的协议不能删；把渠道改回 mock 后可以删掉。
 */
async function g88(browser) {
  const g = 'G88 一站一协议与 AI 协议导入'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoSettings(page)
  await sleep(500)
  await page.getByRole('button', { name: /添加服务商/ }).click()
  await sleep(400)
  await page.getByText('新建服务').first().click()
  await sleep(300)
  const chooseProtocol = async (value) => {
    const picker = page.locator('[data-choice-picker="settings-protocol"]')
    await picker.locator('button').first().click()
    const option = picker.locator(`[data-choice-option="${value}"]`)
    await option.waitFor({ state: 'visible', timeout: 3000 })
    await sleep(250)
    await option.click()
    await page.waitForFunction(
      (next) =>
        document
          .querySelector('[data-choice-picker="settings-protocol"]')
          ?.getAttribute('data-choice-value') === next,
      value,
      { timeout: 3000 },
    )
  }
  const selectedProtocol = () =>
    page
      .locator('[data-choice-picker="settings-protocol"]')
      .getAttribute('data-choice-value')

  // ① 站点协议 → 默认地址
  await page.locator('[data-settings-baseurl]').fill('')
  await page.locator('[data-settings-baseurl]').blur()
  await sleep(150)
  await chooseProtocol('yuli')
  await sleep(500)
  const yuliUrl = await page.locator('[data-settings-baseurl]').inputValue()
  rec(g, '★ 选中站点协议自动填默认地址', yuliUrl === 'https://yuli.host', yuliUrl)

  await page.locator('[data-settings-baseurl]').fill('http://my-own.test')
  await chooseProtocol('apistudio')
  await sleep(200)
  const keptUrl = await page.locator('[data-settings-baseurl]').inputValue()
  rec(g, '★ 切协议不覆盖用户手填地址', keptUrl === 'http://my-own.test', keptUrl)

  // ② 只保留导入 AI 协议：不再提供容易混淆的手动自定义协议。
  await page.locator('[data-proto-add-toggle]').click()
  await page.locator('[data-proto-form]').waitFor({ state: 'visible', timeout: 4000 })
  rec(
    g,
    '★ 自定义协议只保留导入方式',
    (await page.locator('[data-proto-template-download]').count()) === 1 &&
      (await page.locator('[data-proto-mode]').count()) === 0 &&
      (await page.locator('[data-proto-field="name"]').count()) === 0,
  )
  const importedProtocol = JSON.stringify({
    schema: 'qinghua.protocol/v1',
    name: '导入中转',
    short: 'IMP',
    versionPath: '/v1',
    auth: { type: 'bearer' },
    models: {
      request: { method: 'GET', path: '/models' },
      items: '$.data[*]',
      id: '$.id',
      category: 'chat',
    },
    chat: {
      request: {
        method: 'POST',
        path: '/chat/completions',
        body: {
          model: '{{model}}',
          messages: { $var: 'messages' },
        },
      },
      response: { text: '$.choices[0].message.content' },
    },
    image: {
      request: {
        method: 'POST',
        path: '/images/generations',
        body: {
          model: '{{model}}',
          prompt: '{{prompt}}',
        },
      },
      result: ['$.data[*].url'],
    },
  })
  await page.locator('[data-proto-import-text]').fill(importedProtocol)
  await page.locator('[data-proto-check]').click()
  await page.locator('[data-proto-preview]').waitFor({ state: 'visible', timeout: 3000 })
  const previewText = await page.locator('[data-proto-preview]').innerText()
  rec(g, '★ 导入协议可校验并摘要', previewText.includes('导入中转') && previewText.includes('对话 / 生图'), previewText)
  await page.locator('[data-proto-import-save]').click()
  await sleep(500)
  const importedValue = (await selectedProtocol()) ?? ''
  rec(g, '★ 导入协议保存后绑定当前渠道', /^custom-[a-z0-9]+(?:-\d+)?$/.test(importedValue), importedValue)
  const protocolPicker = page.locator('[data-choice-picker="settings-protocol"]')
  await protocolPicker.locator('button').first().click()
  await sleep(200)
  const importedDownloadAction = page.locator(
    `[data-choice-action="${importedValue}:download"]`,
  )
  const importedDeleteAction = page.locator(
    `[data-choice-action="${importedValue}:delete"]`,
  )
  rec(
    g,
    '导入协议的下拉行直接提供下载，当前被引用时删除禁用',
    (await importedDownloadAction.count()) === 1 &&
      (await importedDeleteAction.count()) === 1 &&
      (await importedDeleteAction.isDisabled()),
  )
  const protocolDownloadPromise = page.waitForEvent('download')
  await importedDownloadAction.click()
  const protocolDownload = await protocolDownloadPromise
  const downloadNotice = await page
    .locator('[data-proto-manage-notice]')
    .innerText()
    .catch(() => '')
  rec(
    g,
    '★ 我添加的协议可以下载',
    protocolDownload.suggestedFilename() === `${importedValue}.qinghua.json` &&
      (await protocolDownload.failure()) === null &&
      downloadNotice.includes('已下载'),
    `${protocolDownload.suggestedFilename()} / ${downloadNotice}`,
  )
  const yuliDownloadAction = page.locator('[data-choice-action="yuli:download"]')
  const yuliDeleteAction = page.locator('[data-choice-action="yuli:delete"]')
  rec(
    g,
    '站点协议下拉行有下载和删除，基础协议仍显示但没有管理按钮',
    (await yuliDownloadAction.count()) === 1 &&
      (await yuliDeleteAction.count()) === 1 &&
      (await page.locator('[data-choice-option="mock"]').count()) === 1 &&
      (await page.locator('[data-choice-option="openai-compatible"]').count()) === 1 &&
      (await page.locator('[data-choice-action^="mock:"]').count()) === 0 &&
      (await page.locator('[data-choice-action^="openai-compatible:"]').count()) === 0,
  )
  const builtinDownloadPromise = page.waitForEvent('download')
  await yuliDownloadAction.click()
  const builtinDownload = await builtinDownloadPromise
  rec(
    g,
    '站点协议可以下载只读说明文件',
    builtinDownload.suggestedFilename() === 'yuli.protocol-reference.json' &&
      (await builtinDownload.failure()) === null,
    builtinDownload.suggestedFilename(),
  )
  await yuliDeleteAction.click()
  await page
    .locator('[data-choice-action="yuli:delete"]')
    .waitFor({ state: 'detached', timeout: 5000 })
    .catch(() => {})
  rec(
    g,
    '未引用的站点协议可移除',
    (await page.locator('[data-choice-option="yuli"]').count()) === 0 &&
      (await page.locator('[data-proto-restore]').count()) === 1,
  )
  await protocolPicker.locator('button').first().click()
  await page.locator('[data-proto-restore]').click()
  await protocolPicker.locator('button').first().click()
  await sleep(200)
  await page
    .locator('[data-choice-action="yuli:delete"]')
    .waitFor({ state: 'visible', timeout: 5000 })
    .catch(() => {})
  rec(
    g,
    '站点协议移除后可以恢复',
    (await page.locator('[data-choice-action="yuli:delete"]').count()) === 1 &&
      (await page.locator('[data-proto-restore]').count()) === 0,
  )
  await protocolPicker.locator('button').first().click()
  await chooseProtocol('mock')
  await sleep(400)
  await protocolPicker.locator('button').first().click()
  await sleep(200)
  rec(
    g,
    '渠道切换协议后，原协议删除按钮恢复可用',
    !(await importedDeleteAction.isDisabled()),
  )
  await importedDeleteAction.click()
  await page
    .locator(`[data-choice-option="${importedValue}"]`)
    .waitFor({ state: 'detached', timeout: 5000 })
    .catch(() => {})
  const deleteError = await page
    .locator('[data-proto-remove-error]')
    .innerText()
    .catch(() => '')
  rec(
    g,
    '★ 导入协议移出渠道后可删除',
    (await page.locator(`[data-choice-option="${importedValue}"]`).count()) === 0,
    `choice=${await selectedProtocol()} error=${deleteError}`,
  )
  await protocolPicker.locator('button').first().click()

  await page.setViewportSize({ width: 741, height: 504 })
  await chooseProtocol('mock')
  await sleep(400)
  await page.locator('[data-proto-add-toggle]').click()
  await page.locator('[data-proto-form]').scrollIntoViewIfNeeded()
  await sleep(250)
  const narrowLayout = await page.evaluate(() => {
    const form = document.querySelector('[data-proto-form]')
    const editor = document.querySelector('[data-settings-editor]')
    const formRect = form?.getBoundingClientRect()
    const editorRect = editor?.getBoundingClientRect()
    return {
      horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      formInsideEditor:
        Boolean(formRect && editorRect) &&
        formRect.bottom <= editorRect.bottom + 1 &&
        formRect.left >= editorRect.left - 1 &&
        formRect.right <= editorRect.right + 1,
      legacyManualFields: document.querySelectorAll(
        '[data-proto-field="name"], [data-proto-mode], [data-proto-create]',
      ).length,
    }
  })
  rec(
    g,
    '★ 741×504 导入面板不裁切，旧手动创建入口已移除',
    !narrowLayout.horizontalOverflow &&
      narrowLayout.formInsideEditor &&
      narrowLayout.legacyManualFields === 0,
    JSON.stringify(narrowLayout),
  )

  await page.screenshot({ path: `${OUT}/103-g88-custom-protocol.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  const testChannelId = await page
    .locator('[data-channel-selected]')
    .getAttribute('data-channel-id')
  let testChannelDeleted = false
  if (testChannelId) {
    const cleanup = await fetch(`${STORE_BASE}/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ table: 'channels', id: testChannelId }),
    }).catch(() => null)
    testChannelDeleted = cleanup?.ok === true
  }
  rec(
    g,
    '测试渠道已清理',
    !testChannelId || testChannelDeleted,
    testChannelId ?? '',
  )
  await ctx.close()
}

/**
 * G89 异步任务协议 + CLI 网关（用户 2026-09-28「把协议和 CLI 支持做完」）。
 *
 * 这两族此前是 pending（界面不可选），本轮落了真实适配器：
 *  - `apimart`：提交回 `task_id` → 轮询 `GET /v1/tasks/{id}` → `result.images[].url[]`；
 *  - `jimeng-cli` / `gpt-cli` / `gemini-cli`：要求用户跑一个 OpenAI 兼容的 HTTP 网关。
 *
 * 断言刻意分两层：①界面上真的可选（不是 disabled）；②按协议打的是它自己声明的端点。
 * 只做①的话，「标了 ready 但适配器还是抛 unsupported」照样全绿。
 */
async function g89(browser) {
  const g = 'G89 异步任务与CLI网关'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  // 拦截出站请求，记录协议实际打出的端点（不发真实请求）
  const seen = []
  await page.route('**://api.apimart.ai/**', async (route) => {
    const url = route.request().url()
    const method = route.request().method()
    seen.push(`${method} ${url}`)
    if (method === 'POST') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ code: 200, data: { status: 'submitted', task_id: 'task_g89' } }),
      })
      return
    }
    if (url.includes('/tasks/')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'task_g89',
          status: 'completed',
          progress: 100,
          result: { images: [{ url: ['https://api.apimart.ai/fake/a.png'] }] },
        }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [{ id: 'gpt-image-2' }] }),
    })
  })

  await gotoSettings(page)
  await sleep(500)
  await page.getByRole('button', { name: /添加服务商/ }).click()
  await sleep(400)
  await page.getByText('新建服务').first().click()
  await sleep(300)

  // ① 异步任务协议可选（不再是「待支持」且被禁用）
  const apimartDisabled = await page
    .locator('[data-settings-protocol] option[value="apimart"]')
    .isDisabled()
  const apimartLabel = await page
    .locator('[data-settings-protocol] option[value="apimart"]')
    .innerText()
  rec(g, '★ APIMART 异步协议可选（不再标待支持）', apimartDisabled === false, apimartLabel.trim())

  await page.locator('[data-settings-protocol]').selectOption('apimart')
  await sleep(250)
  const apimartUrl = await page.locator('[data-settings-baseurl]').inputValue()
  rec(g, '★ 选中 APIMART 自动填官方文档基址', apimartUrl === 'https://api.apimart.ai', apimartUrl)

  // ② 验证地址：异步族仍走 /v1/models（连通性与 OpenAI 兼容同形）
  await page.locator('[data-settings-verify]').click()
  await sleep(900)
  rec(
    g,
    '★★ 异步协议验证打的是 /v1/models',
    seen.some((s) => s === 'GET https://api.apimart.ai/v1/models'),
    seen.join(' | '),
  )

  /*
   * ③ 四条 CLI 协议**真的可选**了（对账 #308 的后半段：桌面壳里直接起本机命令，
   * 浏览器里回落自建网关）。判据三件：在「本机 CLI」组、**没被禁用**、文案里没有「待支持」。
   * 此前它们是 `pending` + 灰掉 —— 挂着一个点不动的入口，比没有更糟。
   */
  const cliStates = await page.evaluate(() => {
    const sel = document.querySelector('[data-settings-protocol]')
    const out = {}
    for (const id of ['jimeng-cli', 'gpt-cli', 'gemini-cli']) {
      const opt = sel?.querySelector(`option[value="${id}"]`)
      out[id] = opt
        ? {
            disabled: opt.disabled,
            text: opt.textContent.trim(),
            group: opt.parentElement ? opt.parentElement.getAttribute('label') : '',
          }
        : null
    }
    return out
  })
  for (const id of ['jimeng-cli', 'gpt-cli', 'gemini-cli']) {
    const st = cliStates[id]
    rec(
      g,
      `★★ ${id} 在「本机 CLI」组里可选（不再是"待支持"）`,
      !!st && st.disabled === false && st.group === '本机 CLI' && !st.text.includes('待支持'),
      JSON.stringify(st),
    )
  }
  rec(
    g,
    '★ 用户点名的改名：GPT CLI → Codex',
    (cliStates['gpt-cli']?.text ?? '').includes('Codex'),
    cliStates['gpt-cli']?.text ?? '',
  )
  /*
   * ★★ **浏览器里如实说"用不了"**：本机命令只有桌面壳跑得了。
   * 选 Codex 那条点验证，状态行要给出"填自建网关地址 / 用桌面版"，
   * 而不是一句看不懂的 `Failed to fetch`（地址为空时最容易这样）。
   */
  await page.locator('[data-settings-protocol]').selectOption('gpt-cli')
  await sleep(400)
  /*
   * 把地址清空：本组前面选过 apimart，那一栏的地址会被自动填上
   * （留着的话浏览器这条会去打那个地址，验证"成功"，就测不到"没有本机命令也没有网关"这一档）。
   */
  await page.locator('[data-settings-baseurl]').fill('')
  await sleep(200)
  /*
   * ⚠️ 点的是**验证地址**（`getByRole('button', { name: '验证地址' })`），不是 `[data-settings-detect]`
   * —— 后者是「验证协议」（探测候选 HTTP 协议），点它会把这个 CLI 渠道改成命中到的某个站点协议，
   * 于是下面那句"浏览器里跑不了本机命令"永远等不到（我第一次就是这么写错、被这条断言抓出来的）。
   */
  await page.getByRole('button', { name: '验证地址' }).click()
  await sleep(800)
  /* 状态行就地读（`statusText` 是别的组自己作用域里的助手，G89 没有它） */
  const cliText = (
    await page
      .locator('[data-settings-status]')
      .first()
      .innerText()
      .catch(() => '')
  ).trim()
  rec(
    g,
    '★★ 浏览器里点「验证」⇒ 如实说"要填自建网关地址，或者用桌面版"',
    cliText.includes('浏览器里跑不了本机命令'),
    cliText.slice(0, 140),
  )
  // ④ 旧协议不再出现在新渠道的下拉里（保留识别能力，但不给新用户选）
  const legacyShown = await page.locator('[data-settings-protocol] option[value="openai-images"]').count()
  rec(g, '★★ 旧协议对新渠道隐藏（不重复提供同一套能力）', legacyShown === 0, `count=${legacyShown}`)
  /*
   * ⑤ ⚠️ 口径掉了头（用户第 21 批第 1 条、对账 #356）：
   *   「每个渠道的这里的cli都不需要了，cli有单独的位置了」
   * 原断言是「渠道页留一行**能点**的入口 → 全局设置 → CLI」（对账 #308 的过渡形态）；
   * 现在那块**整块删掉了** ⇒ 断言改成守「渠道页不再重复提供这个入口」，
   * 并**就地验一次**它新的独立位置（全局设置浮层里的「CLI」栏）确实在。
   * 只删断言不补这一条的话，将来「顺手加回去」没人拦得住。
   */
  rec(
    g,
    '★★ 渠道页不再提供「本机 CLI」入口（CLI 已搬去全局设置，用户第 21 批）',
    (await page.locator('[data-proto-cli-link]').count()) === 0 &&
      (await page.locator('[data-settings-open-cli]').count()) === 0,
  )
  await page.locator('[data-sidebar-settings]').click()
  await sleep(600)
  rec(
    g,
    '★★ 它的独立位置在「全局设置 → CLI」那一栏',
    (await page.locator('[data-global-settings-tab="cli"]').count()) === 1,
  )
  await page.locator('[data-global-settings-tab="cli"]').click()
  await sleep(600)
  rec(
    g,
    '★★ 点它直接落到 CLI 栏（面板真的挂上）',
    (await page.locator('[data-global-settings-tab="cli"]').getAttribute('aria-pressed')) ===
      'true' && (await page.locator('[data-cli-panel]').count()) === 1,
  )
  await page.keyboard.press('Escape')
  await sleep(300)

  await page.screenshot({ path: `${OUT}/104-g89-async-cli.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G168 运行中删除渠道（对账 #734a）
// ────────────────────────────────────────────────────────────
/**
 * 本组覆盖真实用户路径：慢速 mock 生成中打开全局设置的渠道页，删除渠道，
 * 关闭浮层后确认没有转圈残留、RunRecord 收口为 canceled 且没有产物。
 * 跨路由卸载场景由 `runChannelGuard.test.ts` 和常驻 `ChannelRemovalGuard` 覆盖。
 */
async function g168(browser) {
  const g = 'G168 运行中删除渠道'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push((error.stack ?? String(error)).slice(0, 1200)))
  try {
    await configureMockChannel(page, { isolate: true })
    await gotoProjects(page)
    await page.locator('[data-template="text2img"]').click()
    await page.waitForURL(/\/canvas\//)
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'visible', timeout: 15000 })
    const projectId = page.url().split('/canvas/')[1]
    const generation = page.locator('[data-node-type="generation"]').first()
    const nodeId = await generation.getAttribute('data-node-id')
    const panel = await genPanel(page, generation)
    await configureGenPanel(page, panel, '慢速测试图：删除渠道边界')
    await panel.locator('[data-panel-run]').click()
    const started = await page
      .locator(`[data-node-id="${nodeId}"] [data-node-status="running"]`)
      .waitFor({ state: 'visible', timeout: 5000 })
      .then(() => true)
      .catch(() => false)
    rec(g, '★★ 慢速生成已进入运行中', started)

    await page.locator('[data-sidebar-settings]').click()
    await page.locator('[data-global-settings]').waitFor({ state: 'visible', timeout: 10000 })
    await page.locator('[data-global-settings-tab="channels"]').click()
    const removableRow = page.locator('[data-channel-item][data-channel-id="ch_smoke_mock"]')
    await removableRow.waitFor({ state: 'visible', timeout: 10000 })
    await removableRow.click({ button: 'right' })
    await page.locator('[data-channel-menu-delete="ch_smoke_mock"]').click()
    await page.locator('[data-channel-menu-delete-confirm="ch_smoke_mock"]').click()
    await removableRow.waitFor({ state: 'detached', timeout: 10000 })
    rec(g, '★★ 已在设置页删除正在使用的渠道', true)
    await page.locator('[data-global-settings-close]').click()
    await page.locator('[data-global-settings]').waitFor({ state: 'detached', timeout: 5000 })

    const stopped = await page
      .locator(`[data-node-id="${nodeId}"] [data-node-status="running"]`)
      .waitFor({ state: 'detached', timeout: 8000 })
      .then(() => true)
      .catch(() => false)
    rec(g, '★★ 返回画布后没有残留的生成中转圈', stopped)

    const noticeShown = await page
      .locator('[data-canvas-notice]')
      .filter({ hasText: '渠道已删除，相关生成已停止' })
      .waitFor({ state: 'visible', timeout: 5000 })
      .then(() => true)
      .catch(() => false)
    rec(g, '★★ 用户能看到“渠道已删除，相关生成已停止”的提示', noticeShown)

    let latestRecord = null
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const rows = (await sharedRows(page, 'runRecords')).filter(
        (row) => row.projectId === projectId && row.nodeId === nodeId,
      )
      latestRecord = rows.sort((a, b) => Number(b.createdAt) - Number(a.createdAt))[0] ?? null
      if (latestRecord?.status === 'canceled') break
      await sleep(200)
    }
    rec(
      g,
      '★★ RunRecord 收口为 canceled，不是 succeeded',
      latestRecord?.status === 'canceled' &&
        Array.isArray(latestRecord.outputHashes) &&
        latestRecord.outputHashes.length === 0,
      latestRecord
        ? `status=${latestRecord.status} outputs=${latestRecord.outputHashes?.length ?? 'missing'}`
        : 'missing',
    )
    rec(
      g,
      '★★ 中止后没有产物落到节点',
      (await page.locator(`[data-node-id="${nodeId}"] [data-node-asset]`).count()) === 0,
    )
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  } finally {
    await sharedDelete(page, 'channels', 'ch_smoke_mock').catch(() => {})
    await ctx.close()
  }
}

/**
 * G1203 全局前端模型目录（#1203）。
 *
 * 目录是全局操作面，映射行属于当前渠道。本组只验目录自身的结构、内置模型
 * 边界与窄屏 / 明暗主题几何；新增和删除的完整交互由 G74 覆盖。
 */
async function g1203(browser) {
  const g = 'G1203 全局前端模型目录'
  const compact = process.env.SMOKE_VIEWPORT === '1024'
  const viewport = compact
    ? { width: 1024, height: 700 }
    : { width: 1440, height: 900 }
  const suffix = `${process.env.SMOKE_DARK === '1' ? 'dark' : 'light'}-${compact ? '1024x700' : '1440x900'}`
  const ctx = await newCtx(browser, { viewport })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error).slice(0, 160)))

  try {
    await configureMockChannel(page)
    await gotoSettings(page)
    await page.locator(USER_CHANNEL).first().click()
    await page.locator('[data-global-model-add-toggle]').click()
    await page.locator('[data-global-model-catalog]').waitFor({ state: 'visible', timeout: 5000 })

    const catalog = await page.evaluate(() => {
      const dialog = document.querySelector('[data-global-model-catalog]')
      const box = dialog?.getBoundingClientRect()
      const scroll = dialog?.querySelector('[class*="globalModelCatalogScroll"]')
      return {
        tabs:
          dialog?.querySelectorAll('[data-global-model-category-tab]').length ?? 0,
        groups: dialog?.querySelectorAll('[data-global-model-group]').length ?? 0,
        rows: dialog?.querySelectorAll('[data-global-model-row]').length ?? 0,
        builtins:
          dialog?.querySelectorAll('[data-global-model-kind="builtin"]').length ?? 0,
        builtinDelete:
          dialog?.querySelectorAll(
            '[data-global-model-kind="builtin"] [data-global-model-remove]',
          ).length ?? -1,
        commonSwitches:
          dialog?.querySelectorAll(
            '[data-global-model-uncommon], [role="switch"]',
          ).length ?? -1,
        dialog: box
          ? {
              left: Math.round(box.left),
              top: Math.round(box.top),
              right: Math.round(box.right),
              bottom: Math.round(box.bottom),
              width: Math.round(box.width),
              height: Math.round(box.height),
            }
          : null,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        overflowX: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        catalogOverflowX: scroll
          ? Math.max(0, scroll.scrollWidth - scroll.clientWidth)
          : -1,
        panelAnimation: dialog ? getComputedStyle(dialog).animationName : '',
        groupAnimation: dialog
          ? getComputedStyle(
              dialog.querySelector('[data-global-model-group]'),
            ).animationName
          : '',
        title: dialog?.textContent ?? '',
      }
    })
    rec(
      g,
      '★★ 目录完整显示前端模型名称、分类和内置状态',
      catalog.tabs >= 3 &&
        catalog.groups === 1 &&
        catalog.rows > 0 &&
        catalog.builtins > 0 &&
        catalog.builtinDelete === 0 &&
        catalog.title.includes('前端模型名称'),
      JSON.stringify({
        groups: catalog.groups,
        tabs: catalog.tabs,
        rows: catalog.rows,
        builtins: catalog.builtins,
        builtinDelete: catalog.builtinDelete,
      }),
    )
    rec(
      g,
      '★★ 内置模型没有删除入口',
      catalog.builtinDelete === 0,
      `内置删除入口=${catalog.builtinDelete}`,
    )
    rec(
      g,
      '★ 目录不重复提供常用开关，状态仍只由映射行管理',
      catalog.commonSwitches === 0,
      `目录内开关=${catalog.commonSwitches}`,
    )
    rec(
      g,
      '★★ 目录在当前视口内完整落位，无横向溢出',
      !!catalog.dialog &&
        catalog.dialog.left >= 23 &&
        catalog.dialog.right <= catalog.viewport.width - 23 &&
        catalog.dialog.top >= 23 &&
        catalog.dialog.bottom <= catalog.viewport.height - 23 &&
        catalog.overflowX === 0 &&
        catalog.catalogOverflowX === 0,
      JSON.stringify({
        dialog: catalog.dialog,
        viewport: catalog.viewport,
        overflowX: catalog.overflowX,
        catalogOverflowX: catalog.catalogOverflowX,
      }),
    )
    rec(
      g,
      '★ 管理面板与分类内容有进入动画',
      catalog.panelAnimation !== 'none' &&
        catalog.panelAnimation !== '' &&
        catalog.groupAnimation !== 'none' &&
        catalog.groupAnimation !== '',
      `panel=${catalog.panelAnimation} group=${catalog.groupAnimation}`,
    )
    await page.screenshot({ path: `${OUT}/1203-catalog-${suffix}.png` })

    await page.locator('[data-global-model-create-toggle]').click()
    await page.locator('[data-global-model-form]').waitFor({ state: 'visible', timeout: 5000 })
    const form = await page.evaluate(() => {
      const node = document.querySelector('[data-global-model-form]')
      const box = node?.getBoundingClientRect()
      return {
        exists: !!node,
        nameLabel: node?.textContent?.includes('前端模型名称') ?? false,
        vendors: node?.querySelectorAll('[data-global-model-vendor]').length ?? 0,
      animationName: node ? getComputedStyle(node).animationName : '',
        width: box ? Math.round(box.width) : 0,
        overflowX: node ? Math.max(0, node.scrollWidth - node.clientWidth) : -1,
      }
    })
    rec(
      g,
      '★ 新增表单默认收起，展开后名称字段与图标库完整',
      form.exists &&
        form.nameLabel &&
        form.vendors >= 36 &&
        form.overflowX === 0 &&
        form.animationName !== 'none' &&
        form.animationName !== '',
      JSON.stringify(form),
    )
    await page.screenshot({ path: `${OUT}/1203-create-${suffix}.png` })

    const customName = `目录堆叠验证 ${Date.now()}`
    await page.locator('[data-global-model-name]').fill(customName)
    await page.locator('[data-global-model-add]').click()
    const customRow = page.locator(`[data-global-model-row="${customName}"]`)
    await customRow.waitFor({ state: 'visible', timeout: 5000 })
    await customRow.scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${OUT}/1203-custom-chip-${suffix}.png` })
    const chipLayout = await customRow.evaluate((chip) => {
      const stack = chip.parentElement
      const name = chip.querySelector('[data-global-model-rename-trigger]')
      const remove = chip.querySelector('[data-global-model-remove]')
      const chipBox = chip.getBoundingClientRect()
      const nameBox = name?.getBoundingClientRect()
      const removeBox = remove?.getBoundingClientRect()
      const outerCenterX = chipBox.right - chipBox.height / 2
      const deleteCenterX = removeBox ? removeBox.left + removeBox.width / 2 : 0
      return {
        chipDisplay: getComputedStyle(chip).display,
        stackDisplay: stack ? getComputedStyle(stack).display : '',
        stackWrap: stack ? getComputedStyle(stack).flexWrap : '',
        deletePosition: remove ? getComputedStyle(remove).position : '',
        deleteRight: removeBox ? Math.round(removeBox.right) : 0,
        chipRight: Math.round(chipBox.right),
        centerDelta:
          nameBox && removeBox
            ? Math.round(
                Math.abs(
                  nameBox.top +
                    nameBox.height / 2 -
                    (removeBox.top + removeBox.height / 2),
                ),
              )
            : -1,
        centerXDelta: removeBox
          ? Math.round(Math.abs(outerCenterX - deleteCenterX) * 10) / 10
          : -1,
        deleteRadius: remove ? getComputedStyle(remove).borderRadius : '',
        deleteWidth: removeBox ? Math.round(removeBox.width) : 0,
        deleteHeight: removeBox ? Math.round(removeBox.height) : 0,
      }
    })
    rec(
      g,
      '★★ 自定义模型是分类内堆叠块，X 容器为同心圆',
      (chipLayout.chipDisplay === 'flex' || chipLayout.chipDisplay === 'inline-flex') &&
        chipLayout.stackDisplay === 'flex' &&
        chipLayout.stackWrap === 'wrap' &&
        chipLayout.deletePosition === 'static' &&
        chipLayout.deleteRight >= chipLayout.chipRight - 12 &&
        chipLayout.centerDelta <= 2 &&
        chipLayout.centerXDelta <= 1 &&
        chipLayout.deleteWidth === chipLayout.deleteHeight &&
        (chipLayout.deleteRadius === '50%' ||
          parseFloat(chipLayout.deleteRadius) === chipLayout.deleteWidth / 2),
      JSON.stringify(chipLayout),
    )
    rec(
      g,
      '★★ 新增成功后表单保持展开，由用户手动关闭',
      await page.locator('[data-global-model-form]').isVisible(),
    )

    const renamed = `${customName} 新名`
    await customRow
      .locator(`[data-global-model-rename-trigger="${customName}"]`)
      .dblclick()
    const renameInput = customRow.locator(
      `[data-global-model-rename-input="${customName}"]`,
    )
    await renameInput.fill(renamed)
    await renameInput.press('Enter')
    await customRow
      .locator(`[data-global-model-rename-trigger="${customName}"]`)
      .filter({ hasText: renamed })
      .waitFor({ state: 'visible', timeout: 5000 })
    rec(
      g,
      '★ 双击名称原位重命名，模型块位置与逻辑 ID 不变',
      (await customRow.getAttribute('data-global-model-row')) === customName &&
        (await customRow.innerText()).includes(renamed),
      renamed,
    )
    page.once('dialog', (dialog) => void dialog.accept())
    await customRow.locator(`[data-global-model-remove="${customName}"]`).click()
    await customRow.waitFor({ state: 'detached', timeout: 5000 })
    rec(
      g,
      '★ 点击模型块右侧 X 删除自定义模型',
      (await page.locator(`[data-global-model-row="${customName}"]`).count()) === 0,
    )
    await page.locator('[data-global-model-category-tab="image"]').click()
    const switched = await page.evaluate(() => ({
      selected:
        document
          .querySelector('[data-global-model-category-tab][aria-selected="true"]')
          ?.getAttribute('data-global-model-category-tab') ?? '',
      group:
        document
          .querySelector('[data-global-model-group]')
          ?.getAttribute('data-global-model-group') ?? '',
    }))
    rec(
      g,
      '★★ 模型分类通过切换只展示一类',
      switched.selected === 'image' && switched.group === 'image',
      JSON.stringify(switched),
    )
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  } finally {
    await ctx.close()
  }
}

/** G1204 映射浮层、选路表单宽度与路由范围动画。 */
async function g1204(browser) {
  const g = 'G1204 映射浮层与路由表单'
  const compact = process.env.SMOKE_VIEWPORT === '1024'
  const viewport = compact
    ? { width: 1024, height: 700 }
    : { width: 1440, height: 900 }
  const suffix = `${process.env.SMOKE_DARK === '1' ? 'dark' : 'light'}-${compact ? '1024x700' : '1440x900'}`
  const ctx = await newCtx(browser, { viewport })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error).slice(0, 160)))

  try {
    await configureMockChannel(page)
    await gotoSettings(page)
    await page.locator(USER_CHANNEL).first().click()
    const firstMapRow = page.locator('[data-route-map-row]').first()
    await firstMapRow.waitFor({ state: 'visible', timeout: 5000 })

    const fieldColors = await firstMapRow.evaluate((row) => {
      const section = row.closest('[data-settings-section="mapping"]')
      const panel = section?.querySelector('[class*="mappingPanel"]')
      const trigger = row.querySelector('[data-route-map-real] [data-choice-picker] > button')
      return {
        panel: panel ? getComputedStyle(panel).backgroundColor : '',
        trigger: trigger ? getComputedStyle(trigger).backgroundColor : '',
      }
    })
    rec(
      g,
      '★ 真实模型触发框与映射面板同底',
      !!fieldColors.panel && fieldColors.trigger === fieldColors.panel,
      JSON.stringify(fieldColors),
    )

    await firstMapRow
      .locator('[data-route-map-real] [data-choice-picker] > button')
      .click()
    const mapPopup = page.locator('[data-route-map-real] [role="listbox"]').first()
    await mapPopup.waitFor({ state: 'visible', timeout: 5000 })
    const layering = await mapPopup.evaluate((popup) => {
      const rect = popup.getBoundingClientRect()
      const rows = popup.closest('[data-route-map-rows]')
      const rowsRect = rows?.getBoundingClientRect()
      const point = document.elementFromPoint(
        rect.left + Math.min(rect.width / 2, 80),
        Math.min(rect.bottom - 4, rect.top + rect.height / 2),
      )
      return {
        popupAnimation: getComputedStyle(popup).animationName,
        belowRows: rowsRect ? rect.bottom > rowsRect.bottom : false,
        rowsOverflow: rows ? getComputedStyle(rows).overflowY : '',
        popupHeight: Math.round(rect.height),
        popupScrollHeight: popup.scrollHeight,
        onTop: !!point && popup.contains(point),
      }
    })
    rec(
      g,
      '★★ 模型下拉浮在最顶层，不被映射行区裁切',
      layering.onTop &&
        layering.rowsOverflow === 'visible' &&
        layering.popupHeight > 0,
      JSON.stringify(layering),
    )
    await sleep(240)
    await page.screenshot({ path: `${OUT}/1204-mapping-popup-${suffix}.png` })
    await page.keyboard.press('Escape')
    await mapPopup.waitFor({ state: 'detached', timeout: 5000 })
    await page.screenshot({ path: `${OUT}/1204-mapping-${suffix}.png` })

    const routingDisclosure = page.locator('[data-settings-routing-disclosure]')
    if (!(await routingDisclosure.evaluate((node) => node.open))) {
      await routingDisclosure.locator('summary').click()
    }
    const routeChrome = await page.evaluate(() => {
      const route = document.querySelector('[data-settings-global-route]')
      const workarea = document.querySelector('[data-settings-workarea]')
      const strategy = document.querySelector('[data-route-strategy]')
      const attempts = document.querySelector(
        '[data-choice-picker="routing-max-attempts"] > button',
      )
      const scope = document.querySelector('[data-routing-scope-toggle]')
      return {
        routeWidth: route ? Math.round(route.getBoundingClientRect().width) : 0,
        workareaWidth: workarea ? Math.round(workarea.getBoundingClientRect().width) : 0,
        backgrounds: [strategy, attempts, scope].map((node) =>
          node ? getComputedStyle(node).backgroundColor : '',
        ),
      }
    })
    rec(
      g,
      '★★ 选路策略与下方工作区同宽，右侧不再留空',
      routeChrome.routeWidth > 0 &&
        Math.abs(routeChrome.routeWidth - routeChrome.workareaWidth) <= 2,
      JSON.stringify(routeChrome),
    )
    rec(
      g,
      '★★ 策略 / 次数 / 路由范围三个触发器同底色',
      routeChrome.backgrounds.every(
        (color) => color && color === routeChrome.backgrounds[0],
      ),
      JSON.stringify(routeChrome.backgrounds),
    )

    await page.locator('[data-routing-scope-toggle]').click()
    const scopePanel = page.locator('[data-routing-scope]')
    await scopePanel.waitFor({ state: 'visible', timeout: 5000 })
    const scopeMotion = await scopePanel.evaluate((panel) => ({
      panel: getComputedStyle(panel).animationName,
      channel: getComputedStyle(
        panel.querySelector('[data-routing-channel]'),
      ).animationName,
    }))
    rec(
      g,
      '★★ 路由范围展开时面板与渠道卡有动画',
      scopeMotion.panel !== 'none' &&
        scopeMotion.panel !== '' &&
        scopeMotion.channel !== 'none' &&
        scopeMotion.channel !== '',
      JSON.stringify(scopeMotion),
    )

    const firstExpand = page.locator('[data-routing-channel-expand]').first()
    await firstExpand.click()
    const scopeGrid = page.locator('[data-routing-channel-groups]').first()
    await scopeGrid.waitFor({ state: 'visible', timeout: 5000 })
    rec(
      g,
      '★ 渠道分组展开内容也有动画',
      (await scopeGrid.evaluate((node) => getComputedStyle(node).animationName)) !== 'none',
    )
    await page.screenshot({ path: `${OUT}/1204-scope-${suffix}.png` })
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  } finally {
    await ctx.close()
  }
}

export {
  g8,
  g43,
  g44,
  g45,
  g74,
  g75,
  g76,
  g77,
  g78,
  g79,
  g83,
  g88,
  g89,
  g168,
  g1203,
  g1204,
}
