import { BASE, OUT, rec, sleep, resetView, genPanel, sharedRows, sharedRow, sharedQueryRows, sharedPut, sharedDelete, sharedBulkPut, gotoProjects, gotoSettings, ensureSidebarOpen, configureMockChannel, newCtx, PNG_IMPORT_BASE64 } from './support.mjs'

/**
 * G95 Agent 对话窗（设计文档 §7 / §8）。
 *
 * 验的是「用户能看见的那条链」：入口在画布上、面板贴右侧、会话能多开且互不串味、
 * 说一句话真能拿到回答。最后一条最重要 —— 它意味着**多轮循环真的跑起来了**，
 * 而不是只把界面摆在那儿。
 */
async function g95(browser) {
  const g = 'G95 Agent 对话窗'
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

  const agentBtn = page.locator('[data-canvas-agent]')
  const logBtn = page.locator('[data-canvas-log]')
  rec(g, '★ 画布上有「Agent」入口', (await agentBtn.count()) === 1)

  /**
   * 右上角那排（对账 #286，用户 2026-10-06 第 6 条）：
   * ① 顺序换成「日志 → Agent」；② 间距减半（16 → 8px）。
   */
  const logBoxBefore = await logBtn.boundingBox()
  const agentBoxBefore = await agentBtn.boundingBox()
  rec(
    g,
    '★★ 右上角从左到右是「日志 → Agent」（用户要求换位）',
    !!logBoxBefore &&
      !!agentBoxBefore &&
      logBoxBefore.x + logBoxBefore.width <= agentBoxBefore.x + 1,
    `日志右缘=${logBoxBefore ? Math.round(logBoxBefore.x + logBoxBefore.width) : '?'} Agent 左缘=${agentBoxBefore ? Math.round(agentBoxBefore.x) : '?'}`,
  )
  rec(
    g,
    '★★ 两个按钮的间距 = 8px（原来 16px，用户说太远）',
    !!logBoxBefore &&
      !!agentBoxBefore &&
      Math.abs(agentBoxBefore.x - (logBoxBefore.x + logBoxBefore.width) - 8) <= 1,
    `间距=${logBoxBefore && agentBoxBefore ? Math.round(agentBoxBefore.x - (logBoxBefore.x + logBoxBefore.width)) : '?'}px`,
  )

  await agentBtn.click()
  await sleep(600)
  const panel = page.locator('[data-agent-panel]')
  rec(g, '★ 点开出现对话窗', (await panel.count()) === 1)
  /**
   * ★★ **只隐藏 Agent 按钮，日志照旧**（用户原话：「画布那个整排隐藏的是 agent 那个按钮，
   * 不是日志」）—— 关掉面板后 Agent 按钮要回来（下面那条在关闭之后断言）。
   */
  rec(
    g,
    '★★ 面板打开时只隐藏 Agent 按钮，日志仍然在（且可见）',
    (await agentBtn.count()) === 0 && (await logBtn.count()) === 1 && (await logBtn.isVisible()),
    `agent=${await agentBtn.count()} log=${await logBtn.count()}`,
  )
  /** 关掉面板 ⇒ Agent 按钮**回来**（用户：「关掉 agent 后再出现」）；随后重开，继续后面那串交互 */
  await page.locator('[data-agent-close]').click()
  await sleep(400)
  const closedPanel = page.locator('[data-agent-panel]')
  rec(
    g,
    '★★ 关掉面板后 Agent 按钮回来，运行宿主只隐藏不卸载',
    (await agentBtn.count()) === 1 &&
      (await closedPanel.count()) === 1 &&
      !(await closedPanel.isVisible()),
    `agent=${await agentBtn.count()} panel=${await closedPanel.count()} visible=${await closedPanel.isVisible().catch(() => false)}`,
  )
  await agentBtn.click()
  await sleep(500)

  const geom = await panel.boundingBox()
  /**
   * ⚠️ 判据的参照系是**画布工作区**，不是视口。
   *
   * 2026-10-06 的包围式外壳（对账 #269/#270）之后，画布不再铺满视口：它是一张
   * 从 x=64 起、右侧留 15px 的圆角卡（实测 1201 宽 / 视口 1280）。面板的 12px 内距
   * 是相对**这张卡**的，所以拿视口去减会差 27px —— 那是参照系错了，不是面板跑偏。
   */
  const surfaceBox = await page.locator('[data-canvas-surface]').boundingBox()
  rec(
    g,
    '★★ 对话窗悬在画布工作区右侧（浮动卡片，四周留 12px）',
    geom !== null &&
      surfaceBox !== null &&
      Math.abs(surfaceBox.x + surfaceBox.width - (geom.x + geom.width) - 12) <= 2 &&
      Math.abs(geom.y - surfaceBox.y - 12) <= 2,
    `右缘=${geom ? Math.round(geom.x + geom.width) : '?'} 工作区右缘=${surfaceBox ? Math.round(surfaceBox.x + surfaceBox.width) : '?'}`,
  )

  /**
   * ★★ **日志按钮不能被对话窗盖住**（用户 2026-10-05 第 7 条：「助手打开后会把日志的
   * 功能按钮遮住」）。
   *
   * 判据取两个矩形**真的不相交** —— 只读那个 `right` 偏移量证明不了：面板外框宽度里
   * 还有内距与描边，偏移少了 30 多像素照样「看着移了、其实还在底下」。
   */
  const logBox = await page.locator('[data-canvas-log]').boundingBox()
  const logCovered =
    logBox !== null &&
    geom !== null &&
    logBox.x + logBox.width > geom.x &&
    logBox.x < geom.x + geom.width &&
    logBox.y + logBox.height > geom.y &&
    logBox.y < geom.y + geom.height
  rec(
    g,
    '★★ 对话窗打开时日志按钮不被盖住（两者矩形不相交）',
    logBox !== null && !logCovered,
    `日志右缘=${logBox ? Math.round(logBox.x + logBox.width) : '?'} 面板左缘=${geom ? Math.round(geom.x) : '?'}`,
  )

  /**
   * 会话数从外壳上的 `data-agent-session-count` 读（用户 2026-10-05 第 8 条之后，
   * 会话选择器是参数菜单那套 `ParamPicker`，不再有原生 `<option>` 可数）。
   */
  const count = async () =>
    Number(
      (await page
        .locator('[data-agent-session-count]')
        .getAttribute('data-agent-session-count')) ?? '0',
    )
  rec(g, '★ 自动开了一个会话', (await count()) === 1, `会话=${await count()}`)
  await page.locator('[data-agent-new]').click()
  await sleep(600)
  rec(g, '★★ 能开多个对话', (await count()) === 2, `会话=${await count()}`)

  /**
   * ★★ **打开对话不该凭空多出模型 chip**（用户 2026-10-05 第 1 条：「每次打开对话，
   * 对话框会有两个模型」）。
   *
   * 那两个（imageModel / videoModel）是**会话设置**——「建生成节点时用哪一档」——
   * 不是这句话要说出去的内容。进会话时只补技能与素材，模型不再往正文里补。
   */
  const modelChipsOnOpen = await page
    .locator('[data-agent-input] [data-mention-kind="model"]')
    .count()
  rec(
    g,
    '★★ 打开对话时输入框里没有凭空多出来的模型 chip',
    modelChipsOnOpen === 0,
    `model chip=${modelChipsOnOpen}`,
  )

  /**
   * ★★ **会话记录下拉换成参数菜单那一套**（用户 2026-10-05 第 8 条：「agent 的记录下拉的
   * ui 不是我项目中通用的那种，不好看，参考参数的菜单」）。
   *
   * 判据取「有参数菜单的 chip、且原生 `<select>` 真的没了」—— 只验「能切会话」证明不了
   * 样式换过。
   */
  rec(
    g,
    '★★ 会话选择器 = 参数菜单那套（原生 select 已撤）',
    (await page.locator('[data-param-chip="agent-session"]').count()) === 1 &&
      (await page.locator('select[data-agent-session-list]').count()) === 0,
  )

  /**
   * 用户 2026-10-02：「参数设置要创作面板的类似的参数菜单，目前的太简陋了」
   * —— 控件从原生 `<select>` 换成创作面板那套 `ParamPicker`（chip + 真 DOM 浮层）。
   * 原生下拉的展开层由浏览器绘制，界面糙且自动化看不见。
   */
  const agentModelChip = page.locator('[data-param-chip="agent-model"]')
  const agentSkillChip = page.locator('[data-agent-skill-open]')
  const agentParamsChip = page.locator('[data-param-chip="agent-params"]')
  const agentContextChip = page.locator('[data-param-chip="agent-context"]')
  await agentModelChip.click()
  await sleep(250)
  /**
   * ★★ 模型**三档**（用户 2026-10-03：「我创作面板有什么模型就用什么模型，分了图片和
   * 视频，然后给我加一个对话模型的选项…也就是说模型有三个选项」）。
   * 判据取分段锚点：三档缺一档就红。
   */
  const modelSections = await page
    .locator('[data-param-popup="agent-model"] [data-param-section]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-section')))
  const modelJumps = await page
    .locator('[data-param-popup="agent-model"] [data-param-jump]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-jump')))
  const modelScrolls = await page
    .locator('[data-param-popup="agent-model"] [data-param-scroll]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-scroll')))
  const models = await page.locator('[data-param-popup="agent-model"] button').count()
  rec(
    g,
    '★★ 生成模型面板只列「图片 / 视频」两档，顶部两枚跳转按钮（对话模型已挪走）',
    modelSections.join(',') === 'image,video' && modelJumps.join(',') === 'image,video' && models >= 1,
    `档=${modelSections.join(',')} 跳转=${modelJumps.join(',')} 可选=${models}`,
  )
  /**
   * ★★ 图片档要把**前端所有**显示名列出来（用户 2026-10-02：「把前端所有的模型写上去，
   * 除了对话模型」）—— 不再按「当下有没有渠道能提供」筛一道。
   *
   * 判据挑两个**mock 渠道提供不了**的固定显示名（GPT Image 2.5 Flare / Midjourney）：
   * 只要它们还在，就说明「筛可用性」那条已经撤掉，而不是碰巧列表非空。
   */
  const imageNames = await page
    .locator('[data-param-popup="agent-model"] button[data-param-in="image"]')
    .allInnerTexts()
  rec(
    g,
    '★★ 图片档列全前端显示名（含 mock 渠道提供不了的固定名）',
    imageNames.some((t) => t.includes('GPT Image 2.5 Flare')) &&
      imageNames.some((t) => t.includes('Midjourney')),
    `图片档=${JSON.stringify(imageNames.map((t) => t.split('\n')[0]))}`,
  )
  /**
   * 每档**一屏只摆 5 行**（用户 2026-10-02：「模型选择面板太高了，只需要展示前五个
   * 就行，可以下拉继续显示剩下的」）。判据取「这一段的容器被标了可滚」。
   */
  rec(
    g,
    '★★ 每档最多先摆 5 行，多的靠段内滚动',
    modelScrolls.join(',') === 'image,video',
    `可滚段=${modelScrolls.join(',')}`,
  )
  /**
   * 跳转要**真的滚**（不是摆两枚装饰按钮）：点「视频」后该段的顶边要落在
   * 弹层可视区顶部附近。
   */
  await page.locator('[data-param-jump="video"]').click()
  await sleep(300)
  const jump = await page.evaluate(() => {
    const pop = document.querySelector('[data-param-popup="agent-model"]')
    const sec = pop?.querySelector('[data-param-section="video"]')
    if (!pop || !sec) return null
    const pr = pop.getBoundingClientRect()
    const sr = sec.getBoundingClientRect()
    const delta = sr.top - pr.top
    const sticky = pop.querySelector('[data-param-jumps]')?.getBoundingClientRect().height ?? 0
    const want = Math.max(
      0,
      Math.min(pop.scrollHeight - pop.clientHeight, pop.scrollTop + delta - sticky),
    )
    return {
      /** 内容本来就装得下 ⇒ 不需要滚，也算「跳转完成」 */
      fits: pop.scrollHeight <= pop.clientHeight + 1,
      got: Math.round(pop.scrollTop),
      want: Math.round(want),
      visible: sr.top >= pr.top - 1 && sr.bottom <= pr.bottom + 1,
    }
  })
  rec(
    g,
    '★★ 点「视频」把那一档滚到顶部（跳转真的生效）',
    jump !== null && jump.visible && (jump.fits || Math.abs(jump.got - jump.want) <= 2),
    `scrollTop=${jump?.got ?? '?'} 期望=${jump?.want ?? '?'} 装得下=${jump?.fits ?? '?'} 可见=${jump?.visible ?? '?'}`,
  )
  /** 留一张**模型三档展开着**的截图：三个分组挤不挤，靠它眼看 */
  await page.screenshot({ path: `${OUT}/114-g95-agent-models.png` })
  await page.keyboard.press('Escape')
  await sleep(250)

  /**
   * ★★ 对话模型 = **agent 自己的 LLM**，单独一处（用户 2026-10-02：「对话模型是
   * agent 的 llm，需要单独放在一个地方」）。
   */
  rec(
    g,
    '★★ 对话模型单独一行，且不在生成模型面板里',
    (await page.locator('[data-agent-llm-row] [data-param-chip="agent-chat-model"]').count()) === 1 &&
      (await page.locator('[data-param-popup="agent-model"] [data-param-section="chat"]').count()) === 0,
  )

  /**
   * ★★ 选中的模型要**进输入区当 chip**（用户 2026-10-02：「选择模型后也是要加入到
   * 对话框中参与对话（和艾特模型的功能一样）」）。
   *
   * 判据取「chip 上写着刚点的那一个模型名」——只验「有 chip」的话，
   * 会话创建时预置的默认模型本来就会有一枚，证明不了「刚点的那个生效了」。
   */
  await agentModelChip.click()
  await sleep(250)
  const pickImageModel =
    (await page
      .locator('[data-param-popup="agent-model"] [data-param-in="image"]')
      .first()
      .getAttribute('data-param-option')) ?? ''
  await page.locator('[data-param-popup="agent-model"] [data-param-in="image"]').first().click()
  await sleep(400)
  const imageModelChipText = (
    (await page
      .locator('[data-agent-input] [data-mention-kind="model"]')
      .allInnerTexts()
      .catch(() => [])) ?? []
  ).join('|')
  rec(
    g,
    '★★ 选中的图片模型变成**正文里**的一枚 chip（参与这次对话）',
    pickImageModel !== '' && imageModelChipText.includes(pickImageModel),
    `chip=「${imageModelChipText}」期望含「${pickImageModel}」`,
  )
  await page.screenshot({ path: `${OUT}/118-g95-agent-model-chip.png` })
  /**
   * ★★ 正文里**不许有多出来的空行**（用户 2026-10-02：「图二中我艾特模型之后上方出现
   * 空白的区域」）。空编辑器里浏览器那个占位 `<br>` 不清掉的话，chip 会落在它后面，
   * 读出来就是「先一个空行、再一个引用」。
   */
  const editorPlain = await page.locator('[data-agent-input]').innerText()
  rec(
    g,
    '★★ 艾特 / 选模型之后正文里没有多出来的空行',
    !editorPlain.startsWith('\n') && !editorPlain.includes('\n\n'),
    JSON.stringify(editorPlain.slice(0, 40)),
  )

  /**
   * ★★ 模型面板那枚 ✓ = **「已经放进这次对话」**，不是「默认就用这两个」
   * （用户 2026-10-04 第 3 条：「不是默认用这两个模型的意思，是把模型放在对话框中，
   *   意思是用这些模型进行生成，能组成多个模型参与的流程」）。
   *
   * 判据取 `aria-selected` 落在**刚点过的那一枚**上 —— 它跟着正文里的引用走
   * （正文解析出来的 model chip），不是跟着会话里存的默认值走。
   */
  await agentModelChip.click()
  await sleep(300)
  const checkedImageModels = await page
    .locator('[data-param-popup="agent-model"] [data-param-in="image"][aria-selected="true"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-option')))
  rec(
    g,
    '★★ 模型面板的 ✓ 跟着正文引用走（刚放进对话的那一枚亮着，且只有它）',
    checkedImageModels.length === 1 && checkedImageModels[0] === pickImageModel,
    `亮着=${JSON.stringify(checkedImageModels)} 期望=「${pickImageModel}」`,
  )
  await page.keyboard.press('Escape')
  await sleep(250)

  /**
   * 用户 2026-10-02：「不要有选择渠道」——
   * 渠道是实现细节，界面只留模型（选模型时由 `pickModel` 解析出渠道）。
   * 这里验的是**它真的没了**，不是被藏起来或置灰。
   */
  rec(
    g,
    '★★ 对话窗上没有「选渠道」这一档（用户拍板去掉）',
    (await page.locator('[data-agent-channel]').count()) === 0,
  )

  const agentMentionChip = page.locator('[data-param-chip="agent-mention"]')
  const agentAutoChip = page.locator('[data-param-chip="agent-autorun"]')

  /**
   * 用户 2026-10-02 第二轮先把入口收成「模型 / 技能 / 参数」三枚，紧接着又改口：
   * 「agent 把参数去掉，只保留模型的选项…skill 也是用一个图标展示」。
   * 现在的口径是 **@ 引用 / 模型 / 技能 / 手动·自动** 四枚，「参数」那一枚整个撤掉。
   */
  rec(
    g,
    '★★ 工具条是 @ / 模型 / 技能 / 回读 / 手动·自动 五个入口，且「参数」已撤掉',
    (await agentMentionChip.count()) === 1 &&
      (await agentModelChip.count()) === 1 &&
      (await agentSkillChip.count()) === 1 &&
      (await agentContextChip.count()) === 1 &&
      (await agentAutoChip.count()) === 1 &&
      (await agentParamsChip.count()) === 0,
  )

  /**
   * ★★ 回读轮数（用户 2026-10-14 参考产品图二）：8 档，选完写进会话。
   *
   * 这一档决定「这次给模型看多少条历史」。窗口其实早就写在 `contextFor` 里，
   * 但面板此前**从未调用过** ⇒ 发出去的是一直增长的全部历史。
   */
  await agentContextChip.click()
  await sleep(300)
  const contextOptions = await page
    .locator('[data-param-popup="agent-context"] button[data-param-option]')
    .count()
  await page
    .locator('[data-param-popup="agent-context"] [data-param-option="10"]')
    .first()
    .click()
  await sleep(400)
  const contextLabel = (await agentContextChip.getAttribute('aria-label')) ?? ''
  rec(
    g,
    '★★ 回读轮数 8 档，选中后写进会话',
    contextOptions === 8 && contextLabel.includes('10'),
    `档位=${contextOptions} 选后=「${contextLabel}」`,
  )

  /**
   * 用户 2026-10-02：「模型用一个 3d 建模的图标展示，立体的方形」「skill 也是用一个图标」。
   * 判据取「chip 里的**可见文字为空**」—— 名字没丢，它进了 `aria-label`。
   */
  const modelChipText = (await agentModelChip.innerText()).trim()
  const skillChipTextBare = (await agentSkillChip.innerText()).trim()
  rec(
    g,
    '★★ 模型 / 技能 chip 只显示图标、不显示文字（用户要求换成图标）',
    modelChipText === '' &&
      skillChipTextBare === '' &&
      (await agentModelChip.locator('svg').count()) === 1 &&
      (await agentSkillChip.locator('svg').count()) === 1,
    `模型chip=「${modelChipText}」技能chip=「${skillChipTextBare}」`,
  )

  /**
   * 手动 / 自动（参考产品图一）：「用图标进行替换，选中能替换」——
   * 判据取 chip 的 `aria-label`：图标换了，无障碍名也得跟着换。
   */
  const autoLabelOf = async () => (await agentAutoChip.getAttribute('aria-label')) ?? ''
  const autoBefore = await autoLabelOf()
  await agentAutoChip.click()
  await sleep(250)
  const autoOptions = await page.locator('[data-param-popup="agent-autorun"] button').allInnerTexts()
  const autoText = autoOptions.join('|')
  rec(
    g,
    '★★ 手动 / 自动两档都在，且各带一句后果说明',
    autoOptions.length === 2 && autoText.includes('手动生成') && autoText.includes('自动生成'),
    `选项=${JSON.stringify(autoOptions)}`,
  )
  await page
    .locator('[data-param-popup="agent-autorun"] button', { hasText: '自动生成' })
    .first()
    .click()
  await sleep(400)
  const autoAfter = await autoLabelOf()
  rec(
    g,
    '★★ 选「自动生成」后 chip 换成自动那一枚（选中能替换）',
    autoBefore.includes('手动') && autoAfter.includes('自动'),
    `前=「${autoBefore}」后=「${autoAfter}」`,
  )
  /** 改回手动：下面那条「真出图」的验收要按手动的节奏走（点确认才跑） */
  await agentAutoChip.click()
  await sleep(250)
  await page
    .locator('[data-param-popup="agent-autorun"] button', { hasText: '手动生成' })
    .first()
    .click()
  await sleep(400)

  /**
   * @ 引用（参考产品图三 / 图四）：菜单分「节点 / 图片 / 视频」三段；选中之后
   * **在输入框里落成一颗 chip**（是文本内容的一部分，不是外挂的标签）。
   *
   * 用户 2026-10-04 第 1 条：「艾特按钮我要能图片模型和视频模型，就是前端的那几个，
   * 千万不要把渠道拉取的模型放上去」—— 所以模型那两段**只**列前端固定清单
   * （`presetModelsOf`），且**不含对话模型**（那是 agent 自己的 LLM，另有一行）。
   */
  await agentMentionChip.click()
  await sleep(250)
  const mentionSections = await page
    .locator('[data-param-popup="agent-mention"] [data-param-section]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-section')))
  const mentionImageNames = await page
    .locator('[data-param-popup="agent-mention"] button[data-param-in="image"]')
    .allInnerTexts()
  const mentionVideoNames = await page
    .locator('[data-param-popup="agent-mention"] button[data-param-in="video"]')
    .allInnerTexts()
  const mentionModelText = [...mentionImageNames, ...mentionVideoNames].join('|')
  rec(
    g,
    '★★ @ 引用菜单分「节点 / 图片 / 视频」三段',
    mentionSections.join(',') === 'node,image,video',
    `段=${mentionSections.join(',')}`,
  )
  /**
   * mock 渠道拉回来的模型叫 `mock-image-1` / `mock-video-1` —— 它们正是「渠道拉取的
   * 模型」。这两段里出现任何一个都说明口径错了（用户 2026-10-04 第 1 条）。
   */
  rec(
    g,
    '★★ @ 里的模型 = 前端固定清单（图片 / 视频），渠道拉回来的名字一枚都不进',
    mentionImageNames.some((t) => t.includes('Nano Banana')) &&
      mentionVideoNames.some((t) => t.includes('即梦 2.5')) &&
      !mentionModelText.includes('mock-') &&
      (await page.locator('[data-param-popup="agent-mention"] [data-param-section="chat"]').count()) ===
        0,
    `图片=${mentionImageNames.length} 视频=${mentionVideoNames.length} 含渠道名=${mentionModelText.includes('mock-')}`,
  )
  await page
    .locator('[data-param-popup="agent-mention"] button[data-param-in="node"]')
    .first()
    .click()
  await sleep(400)
  /**
   * 取**节点**那一枚：这次挑的就是节点引用。不能拿 `.first()` —— 前面选生成模型时
   * 也会往正文里落一枚 `model:` chip（用户 2026-10-02：「选择模型后也是要加入到
   * 对话框中参与对话」），第一枚未必是刚点的这一颗。
   */
  const mentionChip = page.locator('[data-agent-input] [data-mention-kind="node"]').first()
  const agentChipStyle = await mentionChip.evaluate((el) => {
    const cs = getComputedStyle(el)
    const composer = el.closest('[data-agent-composer]')
    const editor = el.closest('[data-agent-input]')
    return {
      height: Math.round(el.getBoundingClientRect().height),
      font: cs.fontSize,
      editorFont: editor ? getComputedStyle(editor).fontSize : '',
      padding: cs.padding,
      margin: cs.margin,
      radius: cs.borderRadius,
      background: cs.backgroundColor,
      border: cs.borderTopWidth,
      composerBg: composer ? getComputedStyle(composer).backgroundColor : '',
      theme: document.documentElement.dataset.theme ?? 'light',
    }
  })
  rec(
    g,
    '★ Agent @ chip 与正文同字号，使用紧凑描边规格',
    agentChipStyle.height >= 21 &&
      agentChipStyle.font === agentChipStyle.editorFont &&
      agentChipStyle.padding === '0px 3px' &&
      agentChipStyle.margin === '0px 1px' &&
      agentChipStyle.radius === '6px' &&
      agentChipStyle.background === 'rgba(0, 0, 0, 0)' &&
      agentChipStyle.border === '1px',
    JSON.stringify(agentChipStyle),
  )
  rec(
    g,
    '★ Agent 输入框使用主题表面色（浅色为白）',
    agentChipStyle.composerBg ===
      (agentChipStyle.theme === 'dark' ? 'rgb(34, 34, 34)' : 'rgb(255, 255, 255)'),
    JSON.stringify({ theme: agentChipStyle.theme, bg: agentChipStyle.composerBg }),
  )
  const mentionTokenText = (await mentionChip.getAttribute('data-token').catch(() => '')) ?? ''
  rec(
    g,
    '★★ 选中的引用落进输入框成为一颗 chip（文本内容的一部分）',
    (await mentionChip.count()) === 1 && mentionTokenText.includes('(node:'),
    `token=${mentionTokenText.slice(0, 48)}`,
  )
  /** 留一张**引用 chip 在输入框里**的截图：矩形像不像、挤不挤，靠它眼看 */
  await page.screenshot({ path: `${OUT}/113-g95-agent-mention.png` })

  /**
   * ★★ **在输入框里打 `@`** 触发的那条路，点**一次**选项就该插进来
   * （用户 2026-10-02：「有些时候按艾特的时候要选择两下才能输入」）。
   *
   * 为什么单独立一条：上面那些用例走的都是「点工具条上的 @」——那条路进的是
   * `else` 分支（直接 append），碰不到 bug。真用户是**在输入框里打 `@`**，
   * 那条路要「吃掉触发符」：`deleteData()` 会把**活 Range** 的偏移一起往前挪，
   * 于是 `setStart(node, startOffset - 1)` 送进 -1 抛 `IndexSizeError` ——
   * 引用没插进来、`@` 还被删了，看着就是「要点第二下」。
   */
  await page.locator('[data-agent-input]').fill('')
  await page.locator('[data-agent-input]').click()
  await page.keyboard.type('@')
  await sleep(400)
  const typedRows = await page
    .locator('[data-param-popup="agent-mention"] button[data-param-in="node"]')
    .count()
  await page
    .locator('[data-param-popup="agent-mention"] button[data-param-in="node"]')
    .first()
    .click()
  await sleep(400)
  const typedChip = await page.locator('[data-agent-input] [data-mention-kind="node"]').count()
  rec(
    g,
    '★★ 打 `@` 之后点**一次**选项就插进正文（不用点第二下）',
    typedRows > 0 && typedChip === 1,
    `选项=${typedRows} 点一次后的 chip=${typedChip}`,
  )
  /** 这一条是**回归锚点**：bug 的表现就是这里冒 `IndexSizeError` */
  rec(
    g,
    '★ 打 `@` 那条路不再抛 IndexSizeError（Range 偏移已按删除点重算）',
    !pageErrors.some((e) => e.includes('IndexSize')),
    pageErrors.join(' | '),
  )
  /** 这一枚留在正文里会影响后面几条计数断言，先清掉 */
  await page.locator('[data-agent-input]').fill('')
  await sleep(250)

  /**
   * 用户 2026-10-05 第 9 条：「agent 最上方的默认按钮目前是没有用的，删掉」
   * —— 判据取**它真的没了**，而不是被藏起来或置灰。
   */
  rec(
    g,
    '★★ 头部那枚「设为默认模型」按钮已撤掉',
    (await page.locator('[data-agent-set-default]').count()) === 0,
    `按钮数=${await page.locator('[data-agent-set-default]').count()}`,
  )

  /**
   * 技能（设计文档 §14 M4）：选了它，agent 就按这份技能的阶段来规划。
   * 这里验的是「入口与清单在」，正文是否真进了系统提示词由单测覆盖
   * （面板里看不到发出去了什么）。
   */
  rec(g, '★ 对话窗能选技能', (await agentSkillChip.count()) === 1)
  if ((await agentSkillChip.count()) === 1) {
    await agentSkillChip.click()
    await sleep(300)
    /** 留一张**技能菜单展开着**的截图：分类 / 搜索 / 行的密度，靠它眼看 */
    await page.screenshot({ path: `${OUT}/115-g95-agent-skills.png` })

    /**
     * ★★ 点面板外的空白处 → 整个技能面板收起（用户 2026-10-04：
     * 「agent 的输入框的 skill 面板点出来，点击其他的空白区域它会不关闭」）。
     *
     * 判据取「菜单元素真的从 DOM 里消失」，不是「多了某个 class」—— 后者在面板
     * 本来就没渲染时也会绿。
     *
     * 点的是**对话区左上角**（`data-agent-messages` 的一个固定角落）：它在面板里、
     * 但在技能菜单外，而且离菜单足够远 —— 一旦菜单盖住它，Playwright 会因
     * 「目标被拦截」而报错，不会静悄悄地假绿。
     */
    await page.locator('[data-agent-messages]').click({ position: { x: 30, y: 30 } })
    await sleep(300)
    const menuAfterOutsideClick = await page.locator('[data-agent-skill-menu]').count()
    rec(
      g,
      '★★ 点面板外的空白处，技能面板自己收起',
      menuAfterOutsideClick === 0,
      `菜单=${menuAfterOutsideClick}`,
    )
    /** 收起来之后重新打开：下面那几条还指望它开着 */
    await agentSkillChip.click()
    await sleep(300)

    /**
     * ★★ 技能菜单的分类与搜索（用户 2026-10-03：参考产品图三「skill 的参数面板 ui
     * 以及功能参考图三的给我进行分类」）。
     */
    const skillTabs = await page
      .locator('[data-agent-skill-tab]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-agent-skill-tab')))
    const skillRows = page.locator('[data-agent-skill-option]')
    const skillRowCount = await skillRows.count()
    rec(
      g,
      '★★ 技能菜单按「通用 / 收藏 / 我的」分类，且带搜索框与技能行',
      skillTabs.join(',') === 'builtin,fav,user' &&
        (await page.locator('[data-agent-skill-search]').count()) === 1 &&
        skillRowCount >= 5,
      `页签=${skillTabs.join(',')} 条数=${skillRowCount}`,
    )

    /**
     * ★★ 面板**尺寸固定**（用户 2026-10-02：「agentskill 面板要固定尺寸比例，当前点击
     * 收藏或者我的的时候会变短」）：切页签前后量同一个元素，高度不许变。
     */
    const menuBoxBuiltin = await page.locator('[data-agent-skill-menu]').boundingBox()
    await page.locator('[data-agent-skill-tab="fav"]').click()
    await sleep(250)
    const menuBoxFav = await page.locator('[data-agent-skill-menu]').boundingBox()
    await page.locator('[data-agent-skill-tab="builtin"]').click()
    await sleep(200)
    rec(
      g,
      '★★ 技能面板固定尺寸：切「收藏 / 我的」高度不变',
      menuBoxBuiltin !== null &&
        menuBoxFav !== null &&
        Math.abs(menuBoxBuiltin.height - menuBoxFav.height) <= 1,
      `通用=${menuBoxBuiltin ? Math.round(menuBoxBuiltin.height) : '?'} 收藏=${menuBoxFav ? Math.round(menuBoxFav.height) : '?'}`,
    )

    /**
     * ★★ 浮层**不许越出对话窗右边**（用户 2026-10-02：「agentskill 面板朝右边超出了
     * 画布的页面，显示不全」）。这条按**几何**验：300px 的浮层挂在工具条中段，
     * 而对话窗贴着视口右边 —— 不推回来的话右半截就是被切掉。
     */
    const panelBoxForMenu = await page.locator('[data-agent-panel]').boundingBox()
    const menuBoxNow = await page.locator('[data-agent-skill-menu]').boundingBox()
    rec(
      g,
      '★★ 技能面板收在对话窗内（右边不越界）',
      panelBoxForMenu !== null &&
        menuBoxNow !== null &&
        menuBoxNow.x >= panelBoxForMenu.x - 1 &&
        menuBoxNow.x + menuBoxNow.width <= panelBoxForMenu.x + panelBoxForMenu.width + 1,
      `浮层 ${menuBoxNow ? Math.round(menuBoxNow.x) : '?'}..${menuBoxNow ? Math.round(menuBoxNow.x + menuBoxNow.width) : '?'} 对话窗 ${panelBoxForMenu ? Math.round(panelBoxForMenu.x) : '?'}..${panelBoxForMenu ? Math.round(panelBoxForMenu.x + panelBoxForMenu.width) : '?'}`,
    )

    /**
     * ★★ 收藏（用户 2026-10-03 参考产品图三的第三个页签）：收藏一条 → 它出现在
     * 「收藏」页签里。**判据用「同一条技能的名字」**，不是「收藏页非空」——
     * 后者在收藏串味（收了 A 却显示 B）时照样绿。
     */
    const favCandidate = ((await skillRows.first().innerText()) ?? '').trim().split('\n')[0] ?? ''
    await page.locator('[data-agent-skill-fav]').first().click()
    await sleep(300)
    await page.locator('[data-agent-skill-tab="fav"]').click()
    await sleep(300)
    const favNames = (await page.locator('[data-agent-skill-option]').allInnerTexts()).map(
      (t) => t.trim().split('\n')[0] ?? '',
    )
    rec(
      g,
      '★★ 收藏一条技能后，它出现在「收藏」页签里',
      favCandidate !== '' && favNames.includes(favCandidate),
      `收藏=${JSON.stringify(favNames)} 期望含「${favCandidate}」`,
    )
    /** 回到「通用」继续下面那条「选中即用」的验收 */
    await page.locator('[data-agent-skill-tab="builtin"]').click()
    await sleep(250)

    /** 搜索要真的收窄列表（打个不存在的词 → 空态说明，而不是装作没坏） */
    await page.locator('[data-agent-skill-search]').fill('zzz-不存在的技能')
    await sleep(250)
    rec(
      g,
      '★ 搜索能把列表收窄到空并说明「没有匹配」',
      (await page.locator('[data-agent-skill-empty]').count()) === 1 &&
        (await skillRows.count()) === 0,
    )
    await page.locator('[data-agent-skill-search]').fill('')
    await sleep(250)

    /**
     * ★★ 「创建」**悬停就展开**（用户 2026-10-02：「这个创建不用点击，悬停就会出现
     * 选项」）——判据是**没点之前**菜单已经在。
     */
    await page.locator('[data-agent-skill-create]').hover()
    await sleep(250)
    rec(
      g,
      '★★ 「创建」悬停即展开（不用点）',
      (await page.locator('[data-agent-skill-create-menu]').count()) === 1,
    )
    /**
     * ★★ 展开之后**把指针移开也不会收**（用户 2026-10-02：「agentskill 面板的创建当前
     * 悬停的时候会出现面板但是移开位置后就消失了」）。收起来的时机是「点到别处」——
     * 否则用户想从按钮挪到菜单项上，半路就没了。
     */
    await page.mouse.move(5, 5)
    await sleep(350)
    rec(
      g,
      '★★ 「创建」移开指针仍留在原地（不会一点就飘走）',
      (await page.locator('[data-agent-skill-create-menu]').count()) === 1,
    )
    /**
     * ★★ 展开后是两条路：新建 skill、**导入 skill**（用户 2026-10-02：「导入的按钮把
     * md 文件和文件夹变成一个按钮」）。「导入」点开再分文件 / 目录两把选取器 ——
     * 浏览器不允许一个选择器同时选文件和目录，这一层分叉只能留在入口内部。
     */
    rec(
      g,
      '★★ 「创建」里有新建技能 + 一个合并后的「导入 Skill」入口',
      (await page.locator('[data-agent-skill-create-new]').count()) === 1 &&
        (await page.locator('[data-agent-skill-import]').count()) === 1 &&
        (await page.locator('[data-agent-skill-import-file]').count()) === 0,
    )
    await page.locator('[data-agent-skill-import]').click()
    await sleep(250)
    rec(
      g,
      '★★ 「导入 Skill」点开才是 .md 文件 / Skill 目录两把选取器',
      (await page.locator('[data-agent-skill-import-file]').count()) === 1 &&
        (await page.locator('[data-agent-skill-import-folder]').count()) === 1,
    )
    /** 收起来继续下面的用例：现在只有「点到别处」才收（这里整块技能菜单一起关） */
    await page.keyboard.press('Escape')
    await sleep(200)

    /**
     * ★★ 真导一份 .md 进去 —— 「导入已有 skill」那条路**不能只验入口在**。
     *
     * 导完在「我的」页签里按**名字**找它（不是「列表非空」：那样导入串味也照样绿）。
     */
    await page.locator('[data-agent-skill-file]').setInputFiles({
      name: 'smoke-imported-skill.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(
        '---\nname: 冒烟导入的技能\ndescription: 由冒烟脚本导入的一条技能\n---\n你是测试用的技能正文。',
        'utf8',
      ),
    })
    await sleep(900)
    /** 导入成功会顺手把菜单收起来，重新打开再看「我的」 */
    await agentSkillChip.click()
    await sleep(300)
    await page.locator('[data-agent-skill-tab="user"]').click()
    await sleep(300)
    const mySkillNames = (await page.locator('[data-agent-skill-option]').allInnerTexts()).map(
      (t) => t.trim().split('\n')[0] ?? '',
    )
    rec(
      g,
      '★★ 导入 .md 真的落进「我的」技能里（不是只看入口在）',
      mySkillNames.includes('冒烟导入的技能'),
      `我的=${JSON.stringify(mySkillNames)}`,
    )
    await page.locator('[data-agent-skill-tab="builtin"]').click()
    await sleep(250)

    /**
     * ★★ 「全部」= **在面板里摊开**（用户 2026-10-03 参考产品图五：「点全部会跳…面板，
     * 可以进行选择」）。
     *
     * 与「跳去技能库那一页」的区别很实在：那一页是**管理**（点一条 = 去改它），
     * 而这里要的是**这次就用它**。
     */
    await page.locator('[data-agent-skill-all]').click()
    await sleep(300)
    const cardCount = await page.locator('[data-agent-skill-card]').count()
    const tagCount = await page.locator('[data-agent-skill-tag]').count()
    rec(
      g,
      '★★ 「全部」摊开成大面板：分类标签 + 卡片网格，能直接挑',
      cardCount >= 5 && tagCount >= 1,
      `卡片=${cardCount} 分类=${tagCount}`,
    )
    /**
     * 「全部」= **画布正中的固定尺寸模态**（用户 2026-10-02 参考产品图四：「放在整个
     * 画布的中间，右上角关闭按钮……同时也要固定尺寸比例，当前的是靠近 agent 框，
     * 而且不够大，并且不是固定比例的」）。
     *
     * 判据按**几何**：水平 / 垂直都居中（±2px）、有背板、尺寸够大。
     */
    const wideBox = await page.locator('[data-agent-skill-menu]').boundingBox()
    const scrimCount = await page.locator('[data-agent-skill-scrim]').count()
    /*
     * ⚠️ 这条**用视口**做参照系（与上面那条浮动卡片不同）：技能大面板是 `position: fixed`、
     * 挂在页面级，居中于**视口**（实测中心 640 = 1280/2，而工作区中心是 664.5）。
     * 我一度把它也改成按工作区量，当场红 —— 两条断言的参照系本来就不同，别图省事合并。
     */
    const vp = page.viewportSize()
    const centered =
      wideBox !== null &&
      vp !== null &&
      Math.abs(wideBox.x + wideBox.width / 2 - vp.width / 2) <= 2 &&
      Math.abs(wideBox.y + wideBox.height / 2 - vp.height / 2) <= 2
    rec(
      g,
      '★★ 「全部」是画布正中的固定尺寸模态（居中 + 背板 + 够大）',
      centered && scrimCount === 1 && wideBox.width >= 600 && wideBox.height >= 400,
      `面板 ${wideBox ? Math.round(wideBox.x) : '?'}..${wideBox ? Math.round(wideBox.x + wideBox.width) : '?'} 尺寸=${wideBox ? Math.round(wideBox.width) : '?'}×${wideBox ? Math.round(wideBox.height) : '?'} 视口=${vp?.width ?? '?'}×${vp?.height ?? '?'} 背板=${scrimCount}`,
    )
    rec(
      g,
      '★★ 技能卡带图片 / 效果位（可留空，后期自己补图）',
      (await page.locator('[data-agent-skill-shot]').count()) >= 5,
      `图位=${await page.locator('[data-agent-skill-shot]').count()}`,
    )
    await page.screenshot({ path: `${OUT}/117-g95-agent-skills-all.png` })
    /** 名字读**名字自己的锚点**：卡片里还有分类与效果图，整张卡的第一行不再是名字 */
    const cardName =
      (await page.locator('[data-agent-skill-card-name]').first().innerText().catch(() => '')) ??
      ''
    await page.locator('[data-agent-skill-card]').first().click()
    await sleep(400)
    /** 技能 chip 现在**在正文里**（与 @ 引用同一处），不是正文外面单独一行 */
    const chipFromCard = (
      (await page
        .locator('[data-agent-input] [data-mention-kind="skill"]')
        .allInnerTexts()
        .catch(() => [])) ?? []
    ).join('|')
    rec(
      g,
      '★★ 在大面板里点一张卡片 = 用这个技能（正文里落成 chip，不是去编辑）',
      cardName !== '' && chipFromCard.includes(cardName),
      `chip=「${chipFromCard}」期望含「${cardName}」`,
    )

    /** 再开一次，走「列表里选一行」那条路 —— 两种挑法都要能用 */
    await agentSkillChip.click()
    await sleep(300)
    /**
     * 取**第 2 行**而不是第 1 行：第 1 行正好是刚用卡片选中的那条，
     * 再点它是「取消选择」（同一行点两次 = 切换），chip 会消失 ——
     * 那是设计好的行为，不是 bug，但这儿要验的是「选中」这条路。
     */
    const firstSkillName =
      ((await page.locator('[data-agent-skill-option]').nth(1).innerText()) ?? '')
        .trim()
        .split('\n')[0] ?? ''
    await page.locator('[data-agent-skill-option]').nth(1).click()
    await sleep(400)
    const skillChipEl = page.locator('[data-agent-input] [data-mention-kind="skill"]')
    const skillChipText = (
      (await skillChipEl.allInnerTexts().catch(() => [])) ?? []
    ).join('|')
    rec(
      g,
      '★★ 选中的技能在输入框**正文里**显示成 chip（代表这次用了它）',
      (await skillChipEl.count()) >= 1 &&
        firstSkillName !== '' &&
        skillChipText.includes(firstSkillName),
      `chip=「${skillChipText}」期望含「${firstSkillName}」`,
    )
    /** 菜单选完要自己关掉，别挡着输入框 */
    rec(g, '★ 选完技能菜单自动收起', (await page.locator('[data-agent-skill-menu]').count()) === 0)
  }

  /**
   * ★★ 素材（设计文档 §8「输入：文字 + 可选图片」）。
   *
   * 关键是它**先落成画布上的节点**再记进会话 —— agent 要靠节点 id 去 attach，
   * 只把图片塞进上下文的话，模型指不到画布上的任何东西，最后会重复建一张。
   */
  const nodesBeforeAsset = await page.locator('[data-node-type]').count()
  /**
   * ★★ 「加素材」分**两条路**（用户 2026-10-03：「加素材是要的，他分两个功能，
   * 点击后本地上传和素材库添加，也是要有图标」）。
   */
  await page.locator('[data-agent-add-asset]').click()
  await sleep(300)
  const addItems = await page.locator('[data-asset-menu-item]').allInnerTexts()
  const addText = addItems.join('|')
  rec(
    g,
    '★★ 加素材分两条路（本地上传 / 素材库添加），两条都带矢量图标',
    addText.includes('本地上传') &&
      addText.includes('素材库添加') &&
      (await page.locator('[data-asset-menu-item="upload"] svg').count()) === 1 &&
      (await page.locator('[data-asset-menu-item="library"] svg').count()) === 1,
    `项=${JSON.stringify(addItems)}`,
  )
  /** 「素材库添加」要真打开素材库；空库时给出说明，而不是一块空白浮层 */
  await page.locator('[data-asset-menu-item="library"]').click()
  await sleep(400)
  const libText = await page.locator('[data-agent-library]').innerText().catch(() => '')
  rec(
    g,
    '★ 「素材库添加」打开素材库（空库时给出说明，不是空白浮层）',
    (await page.locator('[data-agent-library]').count()) === 1 &&
      (libText.includes('素材库还是空的') ||
        (await page.locator('[data-agent-library-item]').count()) > 0),
    `文案=${libText.slice(0, 24)}`,
  )
  await page.locator('[data-agent-library-close]').click()
  await sleep(200)

  /** 落位几何：用来验「拖进来的素材不压在原有节点上」 */
  const geomOf = () =>
    page.locator('[data-node-type]').evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect()
        return { id: e.getAttribute('data-node-id'), x: r.x, y: r.y, w: r.width, h: r.height }
      }),
    )
  const rectsBeforeAsset = await geomOf()
  /** 上传前正文里已有的节点引用数（前面 @ 引用留了一枚，别把它算成本次的） */
  const nodeChipsBeforeUpload = await page
    .locator('[data-agent-input] [data-mention-kind="node"]')
    .count()
  await page.locator('[data-agent-file]').setInputFiles({
    name: 'ref.png',
    mimeType: 'image/png',
    buffer: Buffer.from(PNG_IMPORT_BASE64, 'base64'),
  })
  await sleep(900)
  /** 素材现在落成**正文里的一枚引用 chip**（与 @ 图片节点同一处） */
  const assetChips = await page
    .locator('[data-agent-input] [data-mention-kind="node"]')
    .count()
  const nodesAfterAsset = await page.locator('[data-node-type]').count()
  rec(
    g,
    '★★ 给一张图 → 落成画布节点，并在**正文里**变成一枚引用 chip',
    assetChips === nodeChipsBeforeUpload + 1 && nodesAfterAsset === nodesBeforeAsset + 1,
    `chip ${nodeChipsBeforeUpload}→${assetChips} 节点 ${nodesBeforeAsset}→${nodesAfterAsset}`,
  )

  /**
   * ★★ 落位不压人。
   *
   * 用户 2026-10-01 的截图里看到过反例：拖进来的素材正好盖在模板原有的
   * 提示词节点上，两张图叠在一起。这条按**几何**验：新节点与所有旧节点都不相交。
   */
  const rectsAfterAsset = await geomOf()
  const knownIds = new Set(rectsBeforeAsset.map((n) => n.id))
  const freshNodes = rectsAfterAsset.filter((n) => !knownIds.has(n.id))
  const intersects = (a, b) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  const overlapsOld = freshNodes.some((n) => rectsBeforeAsset.some((o) => intersects(n, o)))
  rec(
    g,
    '★★ 拖进来的素材不压在原有节点上（两张图不会叠一起）',
    freshNodes.length === 1 && !overlapsOld,
    `新节点=${freshNodes.length} 压人=${overlapsOld}`,
  )
  /**
   * ★★ 那枚 chip 要**删得掉**（用户 2026-10-02：「艾特模型后删除不了」）。
   *
   * 删法是退格：光标落在 chip 后面按一次退格 → 整块拿走。这条同时钉住两件事：
   * ① 编辑器接管了紧贴 chip 的退格；② 删掉的是**引用 chip 本身**，不是它旁边的空白。
   */
  await page.locator('[data-agent-input]').click()
  await page.keyboard.press('End')
  await sleep(150)
  await page.keyboard.press('Backspace')
  await sleep(400)
  const afterBackspace = await page
    .locator('[data-agent-input] [data-mention-kind="node"]')
    .count()
  rec(
    g,
    '★★ 正文里的引用 chip 用退格能整块删掉（节点留在画布上）',
    afterBackspace === assetChips - 1,
    `退格后 chip=${afterBackspace}（原 ${assetChips}）`,
  )

  /**
   * ★★ @ 引用**节点**时 chip 上要有**图片缩略图**（用户 2026-10-03，参考产品图六：
   * 「艾特图片的时候需要和图 6 一样有图片的缩略图，当前只有一个图标和名称」）。
   *
   * 引的必须是**真有图的那个节点**（刚上传的素材）—— 拿一个没有图的节点验，
   * 「没缩略图」是本来就该如此，证明不了任何事。
   */
  const imageNodeId = await page
    .locator('[data-node-type="generation"][data-node-id]')
    .evaluateAll(
      (els) =>
        els
          .filter((e) => e.querySelector('[data-node-asset]'))
          .map((e) => e.getAttribute('data-node-id') ?? '')[0] ?? '',
    )
  await agentMentionChip.click()
  await sleep(300)
  /**
   * ★★ @ 面板**先折叠**（用户 2026-10-02 参考产品图二：「不用显示全部可以艾特的
   * 节点，下方有省略，点击之后才会显示所有的」）。
   *
   * 这一刻画布上只有几个节点，所以这里只验**折叠规则本身**（≤5 就全列、>5 才折叠）；
   * 「真有得折叠」那一条放在下面节点多的那一步（见「大画布上 @ 面板先列 5 条」）。
   */
  const mentionRowCap = await page
    .locator('[data-param-popup="agent-mention"] [data-param-in="node"]')
    .count()
  const nodesOnCanvasNow = await page.locator('[data-node-type]').count()
  const mentionMore = page.locator('[data-param-more="node"]')
  rec(
    g,
    '★ @ 面板的折叠规则：节点不多时全列、不出现「加载更多」',
    nodesOnCanvasNow <= 5
      ? mentionRowCap === nodesOnCanvasNow && (await mentionMore.count()) === 0
      : mentionRowCap === 5 && (await mentionMore.count()) === 1,
    `画布节点=${nodesOnCanvasNow} 先列=${mentionRowCap}`,
  )
  if ((await mentionMore.count()) === 1) {
    await mentionMore.click()
    await sleep(300)
    const mentionRowAll = await page
      .locator('[data-param-popup="agent-mention"] [data-param-in="node"]')
      .count()
    rec(
      g,
      '★ 点「加载更多」后节点全部列出来',
      mentionRowAll === nodesOnCanvasNow,
      `展开后=${mentionRowAll} 期望=${nodesOnCanvasNow}`,
    )
  }
  await page
    .locator(`[data-param-popup="agent-mention"] [data-param-option="node:${imageNodeId}"]`)
    .click()
  await sleep(700)
  const mentionThumb = await page
    .locator('[data-agent-input] [data-mention-thumb-slot] img')
    .count()
  rec(
    g,
    '★★ @ 引用的节点在 chip 上显示**图片缩略图**（不只是图标 + 名字）',
    imageNodeId !== '' && mentionThumb >= 1,
    `节点=${imageNodeId.slice(0, 12)} 缩略图=${mentionThumb}`,
  )
  await page.screenshot({ path: `${OUT}/116-g95-agent-mention-thumb.png` })

  /**
   * ★★★ 整件事的验收：**说一句话，画布上直接多出工作流，再问你要不要生成**。
   *
   * 用户 2026-10-02 定的口径（对着参考产品的截图）：
   * 「他直接给我新建进去，但是生成与否需要让我确认，取消后也不会撤回已经新建到
   * 画布中的工作流」。
   *
   * mock 会演 agent（先 readGraph、再给 applyPlan、再请求 runNode），所以这条链
   * 在离线环境能跑穿：循环 → **直接落地** → 自检 → 回填 → 请求执行 → 停下等确认。
   */
  /** 落地前的节点 id 集合 —— 落地后拿它认哪两个是 agent 新建的 */
  const idsBeforeLanding = new Set(
    await page
      .locator('[data-node-type]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id'))),
  )
  const nodesBefore = await page.locator('[data-node-type]').count()
  await page.locator('[data-agent-input]').fill('帮我建一个提示词到生成的流程')
  await page.locator('[data-agent-send]').click()
  /** 建图**不问**：画布自己就该长出两个节点 */
  await page
    .waitForFunction(
      (n) => document.querySelectorAll('[data-node-type]').length >= n + 2,
      nodesBefore,
      { timeout: 20000 },
    )
    .catch(() => undefined)
  const nodesAfter = await page.locator('[data-node-type]').count()
  rec(
    g,
    '★★ 一句话之后画布上**直接**多出工作流（建图不问用户）',
    nodesAfter >= nodesBefore + 2,
    `前=${nodesBefore} 后=${nodesAfter}`,
  )
  const planConfirm = await page.locator('[data-agent-preview="applyPlan"]').count()
  rec(
    g,
    '★★ 建图**不弹确认卡**（该问的只有「要不要生成」）',
    planConfirm === 0,
    `applyPlan 确认卡=${planConfirm}`,
  )

  /**
   * ★★ 新建节点的名字要**从提示词总结出来**（用户 2026-10-03：「节点上的名称要根据
   * 我的提示词来总结成一个节点的名称，不能要是图片节点1这种」）。
   *
   * mock 给的计划**故意不带 title** —— 那正是真模型最常见的偷懒方式。
   * 判据：两个新节点的名字都非空、都是那句提示词的前缀，且**不等于类型默认名**。
   */
  const newTitles = await page.locator('[data-node-type]').evaluateAll(
    (els, known) =>
      els
        .filter((e) => !known.includes(e.getAttribute('data-node-id') ?? ''))
        .map((e) => (e.querySelector('[data-node-title]')?.textContent ?? '').trim()),
    [...idsBeforeLanding],
  )
  rec(
    g,
    '★★ 新建节点的名字来自提示词（不是「提示词」「图片生成」这类默认名）',
    newTitles.length === 2 &&
      newTitles.every((t) => t.length > 0 && '帮我建一个提示词到生成的流程'.startsWith(t)) &&
      !newTitles.includes('提示词') &&
      !newTitles.includes('图片生成'),
    `名字=${JSON.stringify(newTitles)}`,
  )

  /**
   * ★★★ M3 的落点：**点确认之后真的出图**。
   *
   * 光验「画布上多了两个节点」是不够的 —— 建出来的生成节点如果没渠道没模型，
   * 它照样会出现在画布上，只是点「生成」时什么都不发生（`toRunRequest` 返回 null）。
   * 所以这条一路验到**产物**：agent 请求 runNode → 停下来问 → 点确认 → 真的发渠道请求 →
   * 节点上出现 blob 图。
   */
  await page
    .waitForSelector('[data-agent-preview="runNode"]', { timeout: 20000 })
    .catch(() => undefined)
  rec(
    g,
    '★★ 建完之后 agent 请求执行，**这里**才停下问（花钱的动作不自动跑）',
    (await page.locator('[data-agent-preview="runNode"]').count()) === 1,
  )

  /**
   * ★★ runNode 的确认卡在**对话流里**（不在输入框上方另起一块）。
   *
   * 参考产品的问法就是「是否运行节点「小猫钓鱼」生成图片？」，且确认卡
   * 是时间线里的一条步骤 —— 用户一眼知道「这段对话里有一次要花我的钱」。
   */
  const confirmText = (await page.locator('[data-agent-preview="runNode"]').innerText()).replace(/\s+/g, '')
  rec(
    g,
    '★★ 确认卡问的是节点名（「是否运行节点「××」生成图片？」），在对话流里',
    confirmText.includes('是否运行节点') && confirmText.includes('生成图片'),
    `确认卡文案=${confirmText.slice(0, 40)}`,
  )

  const plannedGenId = (
    await page.locator('[data-node-type]').evaluateAll((els) =>
      els.map((e) => ({ id: e.getAttribute('data-node-id'), type: e.getAttribute('data-node-type') })),
    )
  ).find((n) => n.type === 'generation' && !idsBeforeLanding.has(n.id))?.id

  await page.locator('[data-agent-confirm]').click()
  const genNode = page.locator(`[data-node-type="generation"][data-node-id="${plannedGenId}"]`)
  let agentImage = ''
  for (let i = 0; i < 80; i++) {
    /**
     * 先 `count()` 再读 `src`：直接 `getAttribute` 在元素还没出现时会**等满
     * 30s 的动作超时**才 reject —— 那样这个本该 20s 的轮询要跑 40 分钟，
     * 失败了也看不出是「没出图」还是「测试卡住了」（踩过一次）。
     */
    const asset = genNode.locator('[data-node-asset]').first()
    agentImage = (await asset.count()) > 0 ? ((await asset.getAttribute('src')) ?? '') : ''
    if (agentImage.startsWith('blob:')) break
    await sleep(250)
  }
  rec(
    g,
    '★★★ 确认后真的出图了（agent 建的生成节点拿到了产物，不是空转）',
    agentImage.startsWith('blob:'),
    `节点=${plannedGenId ?? '?'} src=${agentImage.slice(0, 12)}`,
  )

  let assistantReplyCount = 0
  for (let i = 0; i < 40; i += 1) {
    assistantReplyCount = await page.locator('[data-agent-message="assistant"]').count()
    if (assistantReplyCount > 0) break
    await sleep(250)
  }
  rec(
    g,
    '★★ 落地与执行的结果都回填了，模型给出收尾回答（闭环）',
    assistantReplyCount > 0,
    `assistant=${assistantReplyCount}`,
  )

  /**
   * ★★ 助手回复按 **Markdown 渲染**（用户 2026-10-02：「他给我的解释功能给我的是
   * json 格式的吗？我不想要那些符号」—— 截图里 `- **看看画布现状**` 把星号和杠
   * 原样打了出来）。
   *
   * 判据两条：① 回复里的 `- ` 真的渲染成了列表块；② 气泡的可见文字里
   * **一个 `**` 都不剩**（符号被吃掉才算数）。
   */
  const botBubble = page.locator('[data-agent-message="assistant"]').last()
  const botText = await botBubble.innerText().catch(() => '')
  const botBullets = await botBubble.locator('[data-md-block="bullet"]').count()
  rec(
    g,
    '★★ 助手回复渲染成 Markdown 块，星号 / 杠不再原样出现',
    botBullets >= 2 && !botText.includes('**'),
    `列表块=${botBullets} 含星号=${botText.includes('**')}`,
  )

  /**
   * ★★★ 对话区不再打印原始 JSON。
   *
   * 这是「排版」里唯一能被断言钉住、且最影响可用性的一条：工具结果原先原样渲染，
   * 用户看到的是一屏 `{"createdNodeIds":[…]}`。现在每步折成一张步骤卡。
   * 断言两条：① 有步骤卡；② 对话区**任何一条文本**里都不出现 JSON 噪音
   * （`createdNodeIds` / `problems` 这类键名一旦漏出来就是没翻成人话）。
   */
  const steps = await page.locator('[data-agent-step]').count()
  const stepLabels = await page.locator('[data-agent-step]').allTextContents()
  rec(
    g,
    '★★★ 每一步折成一张步骤卡（不再把工具结果原样打给用户）',
    steps >= 1 && stepLabels.some((t) => /工作流已创建|已运行生成|已看画布/.test(t)),
    `步骤卡=${steps} 标题=${JSON.stringify(stepLabels.map((t) => t.slice(0, 10)))}`,
  )
  const dialogText = await page.locator('[data-agent-messages]').innerText()
  rec(
    g,
    '★★★ 对话区里没有 JSON 噪音（键名不能漏到界面上）',
    !/createdNodeIds|problems|outcomes|\{"/.test(dialogText),
    dialogText.slice(0, 80).replace(/\n/g, '⏎'),
  )

  /**
   * ★★ 步骤卡默认收起、点开看细节（参考产品的「图片节点已创建 ⌄」）。
   *
   * 缩略图与明细都在展开层里 —— 默认收起时对话流只留一行行标题，
   * 点开「已运行生成」才看到产物图。
   */
  const detailBtn = page
    .locator('[data-agent-step="runNode"] [data-agent-step-detail="runNode"]')
    .first()
  await detailBtn.click()
  await sleep(400)
  const thumbs = await page.locator('[data-agent-thumb] img').count()
  rec(g, '★★ 点开步骤卡能看到产物缩略图（默认收起，点开才显示）', thumbs >= 1, `缩略图=${thumbs}`)

  /**
   * 切到**另一个**会话。
   *
   * 不能写 `index: 0`：会话列表按更新时间倒序，刚聊过的那个永远在 0 ——
   * 那样「切过去还是它」，断言会假装通过（或像这一轮一样误报失败）。
   * 按 id 挑一个不等于当前的，才是真的换了一套上下文。
   */
  await page.locator('[data-param-chip="agent-session"]').click()
  await sleep(250)
  const sessionIds = await page
    .locator('[data-param-popup="agent-session"] button[data-param-option]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-param-option') ?? ''))
  /** 当前会话 = 列表里勾着的那一条（`value` 就是 current.id） */
  const currentSessionId =
    (await page
      .locator('[data-param-popup="agent-session"] button[aria-selected="true"]')
      .first()
      .getAttribute('data-param-option').catch(() => '')) ?? ''
  const otherSessionId = sessionIds.find((id) => id !== currentSessionId)
  rec(g, '★ 存在另一个会话可切', Boolean(otherSessionId), `共 ${sessionIds.length} 个`)
  await page
    .locator(`[data-param-popup="agent-session"] [data-param-option="${otherSessionId}"]`)
    .click()
  await sleep(500)
  const other = await page.locator('[data-agent-message]').count()
  rec(g, '★★ 切回另一个会话是另一套消息（记忆隔离）', other === 0, `另一个会话消息数=${other}`)

  /**
   * ★★ 会话改名与删除（设计文档 §8：多个会话，可新建 / 切换 / 重命名 / 删除）。
   *
   * 放在最后验：前面几条断言依赖「当前有 2 个会话、其中一个是空的」这个状态，
   * 先删会话会把它们的取样点搬走。删除走**两步确认**，第一次点只换文案、不真删。
   */
  const beforeRename = await count()
  await page.locator('[data-agent-rename]').click()
  await page.locator('[data-agent-title-input]').fill('改过的名字')
  await page.locator('[data-agent-rename-save]').click()
  await sleep(600)
  await page.locator('[data-param-chip="agent-session"]').click()
  await sleep(250)
  const titleRows = await page
    .locator('[data-param-popup="agent-session"] [data-param-option]')
    .allInnerTexts()
  /** 行里还带选中态的 ✓（参数菜单的行样式），只取第一行文字比名字 */
  const titles = titleRows.map((t) => t.trim().split('\n')[0] ?? '')
  await page.keyboard.press('Escape')
  await sleep(150)
  rec(
    g,
    '★★ 会话能改名（列表里立刻是新名字，会话数不变）',
    titles.includes('改过的名字') &&
      (await count()) === beforeRename,
    `标题=${JSON.stringify(titles)}`,
  )

  await page.locator('[data-agent-delete]').click()
  const confirmLabel = (await page.locator('[data-agent-delete]').innerText()).trim()
  await page.locator('[data-agent-delete]').click()
  await sleep(700)
  const afterDelete = await count()
  rec(
    g,
    '★★ 会话能删除（两步确认：第一次只换文案，第二次才真删）',
    confirmLabel.includes('确认') && afterDelete === beforeRename - 1,
    `第一次点后=「${confirmLabel}」 删后会话数=${afterDelete}`,
  )

  /**
   * ★★ 把**画布上选中的节点**当素材给这次对话（设计文档 §8 的输入口径）。
   *
   * 与拖图不同：这些节点已经在画布上了，只该把 id 记进会话，**不该再建节点** ——
   * 所以这条同时断言「标签出现了」与「节点数没变」。
   */
  const nodesBeforePick = await page.locator('[data-node-type]').count()
  /**
   * 挑一个**真有图**的生成节点：这一条要验的是标签上的缩略图，
   * 拿一个没图的节点验，「没缩略图」本来就该如此、证明不了任何事。
   */
  const pickNodeId = await page
    .locator('[data-node-type="generation"][data-node-id]')
    .evaluateAll(
      (els) =>
        els
          .filter((e) => e.querySelector('[data-node-asset]'))
          .map((e) => e.getAttribute('data-node-id') ?? '')[0] ?? '',
    )
  await page.locator(`[data-node-id="${pickNodeId}"]`).click()
  await sleep(400)
  rec(
    g,
    '★★ Agent 输入区不再显示单独的“取选中节点”按钮',
    (await page.locator('[data-agent-pick-selection]').count()) === 0,
  )
  await agentMentionChip.click()
  await sleep(300)
  await page
    .locator(`[data-param-popup="agent-mention"] [data-param-option="node:${pickNodeId}"]`)
    .click()
  await sleep(900)
  const pickedChips = await page
    .locator('[data-agent-input] [data-mention-kind="node"]')
    .count()
  const nodesAfterPick = await page.locator('[data-node-type]').count()
  rec(
    g,
    '★★ 通过 @ 引用画布节点当素材（落成正文 chip，不重复建节点）',
    pickedChips >= 1 && nodesAfterPick === nodesBeforePick,
    `chip=${pickedChips} 节点 ${nodesBeforePick}→${nodesAfterPick}`,
  )
  /**
   * ★★ 标签要跟 @ 图片节点**同一种**（用户 2026-10-02：「把选中的节点当作这次的
   * 素材，放进输入框的时候应该也是和艾特图片节点的功能是一样的，目前好像是
   * 一些节点 id 一样的东西」）—— 缩略图 + 名字，不留裸 id。
   */
  const pickedChipEl = page.locator('[data-agent-input] [data-mention-kind="node"]').first()
  const pickedChipText = ((await pickedChipEl.innerText().catch(() => '')) ?? '').trim()
  const pickedThumb = await pickedChipEl.locator('img').count()
  rec(
    g,
    '★★ 素材标签变成「缩略图 + 名字」（不再是 node_xxx 那种裸 id）',
    pickedThumb >= 1 && !pickedChipText.includes('node_'),
    `缩略图=${pickedThumb} 标签=「${pickedChipText}」`,
  )

  /**
   * ★ 标签不许越出面板。
   *
   * 节点名可能很长（用户自己的命名），标签又是「缩略图 + 名字 + 移除钮」同排 ——
   * 这正是最容易把文字挤出容器的形状。断言到几何上，不靠眼看。
   */
  const chipBox = await page
    .locator('[data-agent-input] [data-mention-kind="node"]')
    .first()
    .boundingBox()
  const panelBox = await panel.boundingBox()
  rec(
    g,
    '★ 素材标签在面板内、不顶到外缘（长名字用省略号收住）',
    chipBox !== null &&
      panelBox !== null &&
      // 面板有 12px 内距：标签右缘至少要缩在内距里（留 8 的余量，不掉进亚像素）
      chipBox.x + chipBox.width <= panelBox.x + panelBox.width - 8,
    `标签右缘=${chipBox ? Math.round(chipBox.x + chipBox.width) : '?'} 面板右缘=${panelBox ? Math.round(panelBox.x + panelBox.width) : '?'}`,
  )

  /** 留一张**面板还开着**的截图：会话管理与取素材挤不挤，靠它眼看 */
  await page.screenshot({ path: `${OUT}/111b-g95-agent-panel.png` })

  /**
   * ★★ **自动生成真的不问**（用户 2026-10-02：「手动和自动…选中能替换」）。
   *
   * 只验「图标换了一枚」是不够的 —— 那证明不了它真的不再停下来问。这里开**新会话**
   * （mock 的脚本按对话里 tool 消息的条数走，新会话才会重新出计划），切到自动，
   * 然后**一次确认都不点**，等画布上直接冒出产物。
   *
   * 这条也顺带钉住「默认是手动」：上面那整段老流程仍然靠点确认才跑完。
   */
  await page.locator('[data-agent-new]').click()
  await sleep(600)
  await agentAutoChip.click()
  await sleep(250)
  await page
    .locator('[data-param-popup="agent-autorun"] button', { hasText: '自动生成' })
    .first()
    .click()
  await sleep(400)
  const idsBeforeAuto = await page
    .locator('[data-node-type]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id') ?? ''))
  await page.locator('[data-agent-input]').fill('再来一张：屋顶的猫')
  await page.locator('[data-agent-send]').click()
  let autoImage = ''
  for (let i = 0; i < 80; i++) {
    autoImage = await page.evaluate((known) => {
      const gens = [...document.querySelectorAll('[data-node-type="generation"][data-node-id]')]
      for (const n of gens) {
        if (known.includes(n.getAttribute('data-node-id') ?? '')) continue
        const src = n.querySelector('[data-node-asset]')?.getAttribute('src') ?? ''
        if (src.startsWith('blob:')) return src
      }
      return ''
    }, idsBeforeAuto)
    if (autoImage) break
    await sleep(250)
  }
  rec(
    g,
    '★★ 自动生成：一句话之后**不点任何确认**，画布上直接出图',
    autoImage.startsWith('blob:'),
    `自动产物=${autoImage.slice(0, 12)}`,
  )

  /**
   * ★★ **取消生成不会撤回已经建好的工作流**（用户 2026-10-02 点名要的行为）。
   *
   * 这是「建图立刻生效、只有花钱才问」的另一半：用户点「拒绝」的意思是
   * 「先别跑」，**不是**「把这些节点删掉」。判据分三样，缺一不可：
   * ① 节点数不变（没被撤销）；② 节点之间的**连线**还在；③ 新建节点的**参数**还在
   * （渠道 / 模型 —— 它们决定「以后自己点生成还能不能跑」）。
   */
  await page.locator('[data-agent-new]').click()
  await sleep(600)
  const dbIdsBeforeCancel = new Set(
    (await sharedRows(page, 'nodes')).map((row) => String(row.id)),
  )
  const nodesBeforeCancel = await page.locator('[data-node-type]').count()
  const edgesBeforeCancel = await page.locator('[data-edge]').count()
  await page.locator('[data-agent-input]').fill('再建一条提示词到生成的流程')
  await page.locator('[data-agent-send]').click()
  await page
    .waitForSelector('[data-agent-preview="runNode"]', { timeout: 20000 })
    .catch(() => undefined)
  const landedNodes = await page.locator('[data-node-type]').count()
  const landedEdges = await page.locator('[data-edge]').count()
  await page.locator('[data-agent-cancel]').click()
  await page
    .waitForFunction(
      ({ nodes, edges }) =>
        document.querySelectorAll('[data-node-type]').length === nodes &&
        document.querySelectorAll('[data-edge]').length === edges,
      { nodes: landedNodes, edges: landedEdges },
      { timeout: 3000 },
    )
    .catch(() => undefined)
  const nodesAfterCancel = await page.locator('[data-node-type]').count()
  const edgesAfterCancel = await page.locator('[data-edge]').count()
  /**
   * 参数还在吗：直接读**落库的节点行**（新生成节点必须带渠道 + 模型，
   * 否则「以后自己在面板上点生成」照样跑不起来）。DOM 上看不到这两个字段，
   * 所以这条断言读的是 IndexedDB —— 那才是「参数真的存下来了」的证据。
   */
  let newGenParams = []
  for (let i = 0; i < 20; i += 1) {
    const allNodeRows = await sharedRows(page, 'nodes')
    newGenParams = allNodeRows
      .filter((row) => row.type === 'generation' && !dbIdsBeforeCancel.has(String(row.id)))
      .map((row) => ({
        id: row.id,
        channelId: row.data?.channelId,
        model: row.data?.model,
        hasRecipe: Boolean(row.data?.channelId && row.data?.model),
      }))
    if (newGenParams.length > 0) break
    await sleep(250)
  }
  const newGenHasParams = newGenParams.length === 1 && newGenParams[0].hasRecipe === true
  rec(
    g,
    '★★ 取消生成**不撤回**已建的工作流（节点 / 连线 / 参数都还在）',
    landedNodes === nodesBeforeCancel + 2 &&
      landedEdges >= edgesBeforeCancel + 1 &&
      nodesAfterCancel === landedNodes &&
      edgesAfterCancel === landedEdges &&
      newGenHasParams,
    `节点 ${nodesBeforeCancel}→${landedNodes}→${nodesAfterCancel}｜连线 ${edgesBeforeCancel}→${landedEdges}→${edgesAfterCancel}｜新生成=${newGenParams.length} ${JSON.stringify(newGenParams)}`,
  )

  /**
   * ★★ 大画布上 @ 面板**先只列 5 条**，点「加载更多」才放全（用户 2026-10-02 参考
   * 产品图二：「不用显示全部可以艾特的节点，下方有省略，点击之后才会显示所有的」）。
   *
   * 刻意放在**这里**：上一个用例之后画布上已经有十几个节点 —— 折叠只有在
   * 「真有得折叠」的画布上才验得出来（在只有 3 个节点时验，什么实现都能绿）。
   */
  await agentMentionChip.click()
  await sleep(350)
  const bigCanvasNodes = await page.locator('[data-node-type]').count()
  const foldedRows = await page
    .locator('[data-param-popup="agent-mention"] [data-param-in="node"]')
    .count()
  const foldedMore = page.locator('[data-param-more="node"]')
  rec(
    g,
    '★★ 大画布上 @ 面板先只列 5 条，底部有「加载更多」',
    bigCanvasNodes > 5 && foldedRows === 5 && (await foldedMore.count()) === 1,
    `画布节点=${bigCanvasNodes} 先列=${foldedRows}`,
  )
  await foldedMore.click()
  await sleep(350)
  const unfoldedRows = await page
    .locator('[data-param-popup="agent-mention"] [data-param-in="node"]')
    .count()
  rec(
    g,
    '★★ 点「加载更多」后节点全部列出来',
    unfoldedRows === bigCanvasNodes,
    `展开后=${unfoldedRows} 期望=${bigCanvasNodes}`,
  )
  await page.keyboard.press('Escape')
  await sleep(200)

  /**
   * ★★ **落不了地的计划根本不弹确认卡**（用户 2026-10-02 报的那个 bug：
   * 「我让 agent 帮我画个小猫钓鱼，流程都是对的，但是卡在了重复让我确认新建
   * 工作流上，重复了三次，但是我的画布中没有」）。
   *
   * 老行为：先弹确认卡 → 用户点 → **这时才校验** → 整份拒绝 → 模型再发一版 →
   * 又一张确认卡。新行为：确认**之前**先校验，不合法就把问题回给模型，
   * 用户一次都不用点，而且原因**直接露在步骤卡上**（不再藏在折叠层里）。
   *
   * 场景由 mock 的 `坏计划` 钩子造：真渠道没法稳定复现「模型给了一份坏计划」。
   */
  await page.locator('[data-agent-new]').click()
  await sleep(600)
  await page.locator('[data-agent-input]').fill('坏计划')
  await page.locator('[data-agent-send]').click()
  await sleep(1800)
  const badConfirm = await page.locator('[data-agent-preview="applyPlan"]').count()
  const badStep = page.locator('[data-agent-step-failed]').first()
  const badStepCount = await page.locator('[data-agent-step-failed]').count()
  const badText = ((await badStep.innerText().catch(() => '')) ?? '').replace(/\s+/g, '')
  rec(
    g,
    '★★ 落不了地的计划不弹确认卡，原因直接露在步骤卡上',
    badConfirm === 0 && badStepCount === 1 && badText.includes('类型不认识'),
    `确认卡=${badConfirm} 失败卡=${badStepCount} 文案=${badText.slice(0, 40)}`,
  )
  /** 失败还顶着「工作流已创建」是最误导人的一处 —— 标题也得跟着结果改 */
  rec(
    g,
    '★★ 失败的计划不叫「工作流已创建」（标题跟着结果改）',
    badText.includes('工作流没建成') && !badText.includes('工作流已创建'),
    `标题片段=${badText.slice(0, 20)}`,
  )

  /**
   * ★★ **正文写错字段名也要能救回来**（用户 2026-10-04 的真实事故：
   * 「他给我的是一个提示词节点连接两个生图节点，整体的流程是对的，但是没有提示词」）。
   *
   * 从真机 IndexedDB 里解出来的原始记录看到：提示词节点的正文落在 **`data.prompt`**，
   * 而它读的是 **`data.text`** —— 结构全对、正文落空，画布上就是个空框。
   *
   * 判据取**画布上那个提示词节点里渲染出来的字**。注意别去够
   * `textarea[data-prompt-inline-input]` —— 那个框**只在编辑态存在**，
   * 非编辑态渲染的是正文（§6.7 的两态语义），拿它当判据会永远读到空数组。
   */
  await page.locator('[data-agent-new]').click()
  await sleep(600)
  await page.locator('[data-agent-input]').fill('字段写错')
  await page.locator('[data-agent-send]').click()
  await sleep(2200)
  /**
   * ⚠️ 画布**会把视口外的节点从 DOM 里摘掉**（`NodeLayer` 的 `visibleTopLevelIds`），
   * agent 新建的节点落在别处时，`locator` 会读到空 —— 先复位视图把整张图框进视口。
   */
  await resetView(page)
  const promptNodeTexts = await page.locator('[data-node-type="prompt"]').allInnerTexts()
  const wrongFieldFailed = await page.locator('[data-agent-step-failed]').count()
  rec(
    g,
    '★★ 正文写进 data.prompt（提示词节点读 data.text）时自动搬回来',
    promptNodeTexts.some((v) => v.includes('小狗钓鱼插画')) && wrongFieldFailed === 0,
    `提示词节点=${JSON.stringify(promptNodeTexts.map((v) => v.replace(/\s+/g, ' ').slice(0, 16)))} 失败卡=${wrongFieldFailed}`,
  )

  /**
   * ★★ **永远跑不起来的生成节点不许落地**（用户 2026-10-04 同一句的另一面：
   * 「没有提示词」—— 生成节点自己没有正文、上游也没有能给文字的节点，
   * `toRunRequest` 永远返回 null，点多少次都不发请求）。
   */
  await page.locator('[data-agent-new]').click()
  await sleep(600)
  await page.locator('[data-agent-input]').fill('无提示词')
  await page.locator('[data-agent-send]').click()
  await sleep(1800)
  const promptlessConfirm = await page.locator('[data-agent-preview="applyPlan"]').count()
  const promptlessStep = (
    (await page
      .locator('[data-agent-step-failed]')
      .first()
      .innerText()
      .catch(() => '')) ?? ''
  ).replace(/\s+/g, '')
  rec(
    g,
    '★★ 没有提示词的生成节点不落地，原因直接说清',
    promptlessConfirm === 0 && promptlessStep.includes('提示词'),
    `确认卡=${promptlessConfirm} 文案=${promptlessStep.slice(0, 40)}`,
  )

  /**
   * ★★ **比例写在别名键上也要按用户说的来**（用户 2026-10-04：「自检没有通过，
   * 比例不是按照我的要求」，出图 1152×2048）。
   *
   * 真机原始计划里模型写的是 `aspectRatio: "1:1"`，而画布读 `data.ratio` ——
   * 于是 `ratio` 落回**默认配方**（上一次生成留下的 9:16），用户说的比例被静默丢掉。
   *
   * 判据取**创作面板那枚参数胶囊里显示的比例**：那正是用户读数的地方。
   */
  await page.locator('[data-agent-new]').click()
  await sleep(600)
  await page.locator('[data-agent-input]').fill('比例别名')
  await page.locator('[data-agent-send]').click()
  await sleep(2200)
  await resetView(page)
  const ratioNode = page
    .locator('[data-node-type="generation"]', { hasText: '比例别名测试图' })
    .first()
  const ratioPanel = await genPanel(page, ratioNode)
  const ratioChip = (
    (await ratioPanel
      .locator('[data-param-chip="gen-params"]')
      .innerText()
      .catch(() => '')) ?? ''
  ).replace(/\s+/g, ' ')
  rec(
    g,
    '★★ 比例写在 aspectRatio 上也要按用户说的来（不退回默认配方）',
    ratioChip.includes('3:4'),
    `参数胶囊=「${ratioChip}」`,
  )

  /**
   * ★★ **互不依赖的两个生成要同时跑**（用户 2026-10-05 第 2 条：「我并行的要求没有给我
   * 实现，应该是同时生成的，但是他是先生成一个再生成另外一个」）。
   *
   * 判据取**墙钟时间**：mock 对「并行测试图」每个慢 800ms 出图 ⇒ 串行 ≥1600ms、
   * 并发 ≈800ms。阈值 1400ms 留了 600ms 余量：串行必红、并发必然绿。
   */
  await page.locator('[data-agent-new]').click()
  await sleep(600)
  const assetsBefore = await page.locator('[data-node-asset]').count()
  await page.locator('[data-agent-input]').fill('并行')
  await page.locator('[data-agent-send]').click()
  await sleep(1800)
  const parallelConfirm = page.locator('[data-agent-confirm]')
  await parallelConfirm.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {})
  const parallelStart = Date.now()
  await parallelConfirm.click().catch(() => {})
  await page
    .waitForFunction(
      (want) => document.querySelectorAll('[data-node-asset]').length >= want,
      assetsBefore + 2,
      { timeout: 8000 },
    )
    .catch(() => {})
  const parallelMs = Date.now() - parallelStart
  const assetsAfter = await page.locator('[data-node-asset]').count()
  rec(
    g,
    '★★ 两个互不依赖的生成同时跑（耗时接近一个而不是两个）',
    assetsAfter >= assetsBefore + 2 && parallelMs < 1400,
    `出两张耗时=${parallelMs}ms（mock 每个 800ms：串行 ≥1600、并发 ≈800）`,
  )

  /**
   * ★★ **一个会话在跑，另一个会话照常能发**（用户 2026-10-05 第 3 条：「两次不同的
   * 对话会先完成一个再完成另外一个」）。
   *
   * 运行态原先只有**一份**（组件级 `status`）：A 在跑时切到 B，B 的输入区也跟着变成
   * 「停止」，于是只能等 A 跑完。现在按会话各存一份，B 该显示发送钮。
   */
  await page.locator('[data-agent-new]').click()
  await sleep(600)
  await page.locator('[data-agent-input]').fill('并行')
  await page.locator('[data-agent-send]').click()
  await sleep(700)
  const busyStatus =
    (await page.locator('[data-agent-status]').getAttribute('data-agent-status').catch(() => '')) ?? ''
  await page.locator('[data-agent-new]').click()
  await sleep(600)
  /** 在 B 里真的写一句：发送钮只在「有内容且这个会话不忙」时才出现（见 composer 注释） */
  await page.locator('[data-agent-input]').fill('第二条')
  const otherSend = await page.locator('[data-agent-send]').count()
  const otherStop = await page.locator('[data-agent-stop]').count()
  rec(
    g,
    '★★ 一个会话在跑时，另一个会话照常能发（不再被「停止」挡住）',
    busyStatus !== '' && busyStatus !== 'idle' && otherSend === 1 && otherStop === 0,
    `A 状态=${busyStatus || '（空）'} B 发送钮=${otherSend} 停止钮=${otherStop}`,
  )

  await page.locator('[data-agent-close]').click()
  await sleep(400)
  rec(
    g,
    '★ 能收起，收起后入口还在且运行宿主保持挂载',
    (await panel.count()) === 1 && !(await panel.isVisible()),
  )

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await page.screenshot({ path: `${OUT}/111-g95-agent.png` })
  await ctx.close()
}

/**
 * #735 / 当前回归：隐藏不常用模型、Agent 球定位与模型服务信息层级。
 *
 * 不碰生成请求；只验证用户能看到的模型清单和浮窗行为。测试结束后把
 * Midjourney 恢复为常用，避免把偏好泄漏给后续冒烟组。
 */
async function g735(browser) {
  const g = 'G735 常用模型与 Agent 定位'
  const evidenceSuffix = `${process.env.SMOKE_DARK === '1' ? 'dark' : 'light'}-${process.env.SMOKE_VIEWPORT === '1024' ? '1024x700' : '1440x900'}`
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const hiddenModel = 'Midjourney'

  await configureMockChannel(page, { isolate: true })
  await gotoSettings(page)
  await sleep(500)
  await page.locator('[data-channel-id="ch_smoke_mock"]').click()
  await page.locator('[data-settings-provider-head]').waitFor({ state: 'visible', timeout: 5000 })
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-settings-provider-head]')
        ?.textContent?.includes('Smoke Mock'),
    null,
    { timeout: 5000 },
  )
  if ((await page.locator(`[data-route-map-uncommon="${hiddenModel}"]`).count()) === 0) {
    await page.locator('[data-route-map-show-uncommon]').check()
  }
  const hiddenToggle = page.locator(`[data-route-map-uncommon="${hiddenModel}"]`)
  if (!(await hiddenToggle.isChecked())) await hiddenToggle.click()
  await page
    .waitForFunction(
      async (name) => {
        const response = await fetch(
          'http://127.0.0.1:28765/query',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              table: 'presets',
              filter: { id: 'models:uncommon' },
              includePayload: false,
            }),
          },
        )
        if (!response.ok) return false
        const row = (await response.json()).rows?.[0]
        return Array.isArray(row?.names) && row.names.includes(name)
      },
      hiddenModel,
      { timeout: 5000 },
    )
    .catch(() => {})
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('[data-settings-global-route]').waitFor({
    state: 'visible',
    timeout: 15000,
  })

  await gotoProjects(page)
  await page.locator('[data-template="text2img"]').waitFor({ state: 'visible', timeout: 20_000 })
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'visible', timeout: 20_000 })
  await sleep(900)
  const graphBeforeAgent = await page.evaluate(() => {
    const debug = window.__canvasDebug
    return typeof debug === 'function'
      ? debug().nodes.map((node) => ({
          id: node.id,
          parentId: node.parentId,
          x: node.x,
          y: node.y,
          w: node.w,
          h: node.h,
        }))
      : []
  })

  const panel = await genPanel(page)
  await panel.locator('[data-param-chip="model"]').click()
  const canvasModels = await panel
    .locator('[data-param-popup="model"] [data-param-option]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-param-option')).filter(Boolean))
  rec(
    g,
    '画布模型下拉隐藏不常用模型',
    !canvasModels.includes(hiddenModel),
    `数量=${canvasModels.length}`,
  )
  await page.keyboard.press('Escape')

  const orb = page.locator('[data-canvas-agent]')
  await orb.waitFor({ state: 'visible', timeout: 5000 })
  rec(g,'固定 Agent 入口无浮球',await page.locator('[data-agent-orb]').count()===0 && await page.locator('[data-agent-dock-handle]').isVisible())
  const workspaceBeforeOpen = await page.locator('[data-canvas-surface]').boundingBox()
  await page.evaluate(() => {
    const slot = document.querySelector('[data-agent-shell-slot]')
    window.__agentShellWidthSamples = []
    if (!slot) return
    let left = 80
    const sample = () => {
      window.__agentShellWidthSamples.push(slot.getBoundingClientRect().width)
      left -= 1
      if (left >= 0) window.requestAnimationFrame(sample)
    }
    sample()
  })
  await orb.click()
  const floating = page.locator('[data-agent-floating-panel]')
  if ((await orb.getAttribute('data-agent-expanded')) !== 'true') await orb.click()
  await floating.waitFor({ state: 'visible', timeout: 5000 })
  await sleep(300)
  const welcome = page.locator('[data-agent-welcome]')
  const welcomeAudit = await welcome.evaluate((node) => {
    const title = node.querySelector('[data-agent-welcome-title]')
    const actions = [...node.querySelectorAll('[data-agent-welcome-suggestion]')]
    const capabilities = node.querySelector('[data-agent-welcome-capabilities]')
    return {
      title: title?.textContent?.trim() ?? '',
      titleSize: title ? Number.parseFloat(getComputedStyle(title).fontSize) : 0,
      actions: actions.map((action) =>
        action.getAttribute('data-agent-welcome-suggestion'),
      ),
      minActionHeight: Math.min(
        ...actions.map((action) => action.getBoundingClientRect().height),
      ),
      capabilities: capabilities?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      overflowX: node.scrollWidth > node.clientWidth + 1,
    }
  })
  rec(
    g,
    '★★ Agent 空会话显示主标题、能力说明与三类起稿建议',
    welcomeAudit.title === '从一句话，到一张画布' &&
      welcomeAudit.titleSize >= 18 &&
      ['image', 'workflow', 'skill'].every((id) =>
        welcomeAudit.actions.includes(id),
      ) &&
      welcomeAudit.capabilities.includes('Skill') &&
      welcomeAudit.capabilities.includes('自动执行'),
    JSON.stringify(welcomeAudit),
  )
  rec(
    g,
    '★ Agent 首屏建议卡命中区足够且无横向溢出',
    welcomeAudit.minActionHeight >= 44 && !welcomeAudit.overflowX,
    JSON.stringify(welcomeAudit),
  )
  await page.screenshot({
    path: `${OUT}/735-agent-welcome-${evidenceSuffix}.png`,
  })
  await page.locator('[data-agent-welcome-suggestion="image"]').click()
  await sleep(100)
  const suggestionState = await page.evaluate(() => {
    const editor = document.querySelector(
      '[data-agent-composer] [contenteditable="true"]',
    )
    return {
      text: editor?.textContent?.trim() ?? '',
      focused: document.activeElement === editor,
    }
  })
  rec(
    g,
    '★★ 点击起稿建议会写入输入框并聚焦，不直接发送',
    suggestionState.text.includes('帮我生成一张图片') && suggestionState.focused,
    JSON.stringify(suggestionState),
  )
  await page.locator('[data-agent-composer] [contenteditable="true"]').press(
    'Control+A',
  )
  await page.locator('[data-agent-composer] [contenteditable="true"]').press(
    'Backspace',
  )
  await sleep(80)
  const panelBox = await floating.boundingBox()
  const workspaceAfterOpen = await page.locator('[data-canvas-surface]').boundingBox()
  const shellSlotBox = await page.locator('[data-agent-shell-slot]').evaluate((node) => {
    const rect = node.getBoundingClientRect()
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
  })
  const shellWidthSamples = await page.evaluate(
    () => window.__agentShellWidthSamples ?? [],
  )
  const workspaceShrink = workspaceBeforeOpen.width - workspaceAfterOpen.width
  const workspaceGap = panelBox.x - (workspaceAfterOpen.x + workspaceAfterOpen.width)
  rec(
    g,
    'Agent 面板固定贴应用壳右沿并铺满壳层高度',
    Math.abs(panelBox.y - shellSlotBox.y) <= 1 &&
      Math.abs(panelBox.y + panelBox.height - (shellSlotBox.y + shellSlotBox.height)) <= 1 &&
      Math.abs(panelBox.x + panelBox.width - (shellSlotBox.x + shellSlotBox.width)) <= 1,
    `壳右沿=${Math.round(shellSlotBox.x)} 面板=${Math.round(panelBox.x)},${Math.round(panelBox.y)},${Math.round(panelBox.width)}×${Math.round(panelBox.height)}`,
  )
  rec(
    g,
    '打开 Agent 会把画布工作区向左挤压，且保留 15px 间距',
    workspaceShrink >= panelBox.width + 13 &&
      workspaceShrink <= panelBox.width + 17 &&
      workspaceGap >= 13 &&
      workspaceGap <= 17,
    `工作区 ${Math.round(workspaceBeforeOpen.width)}→${Math.round(workspaceAfterOpen.width)} 收缩=${workspaceShrink.toFixed(2)} 面板=${panelBox.width.toFixed(2)} 间距=${workspaceGap.toFixed(2)}`,
  )
  const agentSurface = await floating.evaluate((node) => {
    const surface = node.querySelector('[data-agent-shell-surface]')
    const style = surface ? getComputedStyle(surface) : null
    const frameStyle = getComputedStyle(node)
    const frameRect = node.getBoundingClientRect()
    const surfaceRect = surface?.getBoundingClientRect()
    const shell = document.querySelector('[data-app-shell]')
    const workspaceRect = document
      .querySelector('[data-canvas-surface]')
      ?.getBoundingClientRect()
    return {
      background: style?.backgroundColor ?? '',
      shellBackground: shell ? getComputedStyle(shell).backgroundColor : '',
      frameBorderWidth: frameStyle.borderWidth,
      borderWidth: style?.borderWidth ?? '',
      topLeft: style?.borderTopLeftRadius ?? '',
      topRight: style?.borderTopRightRadius ?? '',
      bottomRight: style?.borderBottomRightRadius ?? '',
      bottomLeft: style?.borderBottomLeftRadius ?? '',
      boxShadow: style?.boxShadow ?? '',
      gap: workspaceRect ? frameRect.left - workspaceRect.right : -1,
      rightAligned: surfaceRect ? Math.abs(surfaceRect.right - frameRect.right) : 999,
    }
  })
  rec(
    g,
    'Agent 使用壳底色、四角普通圆角、无边框且左侧留出圆角等距',
    agentSurface.background === agentSurface.shellBackground &&
      agentSurface.frameBorderWidth === '0px' &&
      agentSurface.borderWidth === '0px' &&
      agentSurface.topLeft === '14px' &&
      agentSurface.topRight === '14px' &&
      agentSurface.bottomRight === '14px' &&
      agentSurface.bottomLeft === '14px' &&
      agentSurface.boxShadow === 'none' &&
      agentSurface.gap === 15 &&
      agentSurface.rightAligned <= 1,
    JSON.stringify(agentSurface),
  )
  rec(
    g,
    '打开时右侧栏平滑展开',
    shellWidthSamples.some(
      (width) => width > 0 && width < shellSlotBox.width - 20,
    ),
    `采样最小=${Math.round(Math.min(...shellWidthSamples))} 采样最大=${Math.round(Math.max(...shellWidthSamples))} 稳定宽=${Math.round(shellSlotBox.width)}`,
  )
  const scrollbarChrome = await page.evaluate(() => {
    const root = document.documentElement
    const read = () => {
      const track = getComputedStyle(root, '::-webkit-scrollbar-track')
      const thumb = getComputedStyle(root, '::-webkit-scrollbar-thumb')
      return {
        track: track.backgroundColor,
        transitionProperty: thumb.transitionProperty,
        transitionDuration: thumb.transitionDuration,
      }
    }
    root.dataset.scrollActive = 'true'
    const active = read()
    root.dataset.scrollActive = 'false'
    const idle = read()
    return { active, idle }
  })
  rec(
    g,
    '滚动条轨道全局透明，停止后拇指渐隐',
    scrollbarChrome.active.track === 'rgba(0, 0, 0, 0)' &&
      scrollbarChrome.idle.track === 'rgba(0, 0, 0, 0)' &&
      scrollbarChrome.active.transitionProperty.includes('background-color') &&
      scrollbarChrome.active.transitionDuration !== '0s',
    JSON.stringify(scrollbarChrome),
  )
  const resizeHandle = page.locator('[data-agent-resize]')
  for (const picker of ['agent-chat-model', 'agent-model']) {
    const chip = page.locator(`[data-param-chip="${picker}"]`)
    await chip.click()
    await page.locator(`[data-param-popup="${picker}"]`).waitFor()
    const width = await resizeHandle.getAttribute('aria-valuenow')
    await resizeHandle.dispatchEvent('keydown', { key: 'ArrowLeft' })
    rec(g, `${picker} 展开时隐藏调宽手柄并阻止键盘调宽`,
      await resizeHandle.isHidden() && (await resizeHandle.getAttribute('aria-valuenow')) === width)
    await page.keyboard.press('Escape')
    await resizeHandle.waitFor({ state: 'visible' })
  }
  const resizeBox = await resizeHandle.boundingBox()
  rec(
    g,
    'Agent 左右拖动命中区已扩大且视觉把手保持细窄',
    Math.round(resizeBox.width) === 36 &&
      resizeBox.height >= 96 &&
      resizeBox.height <= 220,
    `命中区=${Math.round(resizeBox.width)}×${Math.round(resizeBox.height)}`,
  )
  await page.mouse.move(resizeBox.x + resizeBox.width / 2, resizeBox.y + resizeBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(resizeBox.x - 80, resizeBox.y + resizeBox.height / 2, { steps: 5 })
  await page.mouse.up()
  const panelResized = await floating.boundingBox()
  const rightEdgeBeforeResize = panelBox.x + panelBox.width
  rec(
    g,
    '拖左边缘能加宽 Agent 面板',
    panelResized.width >= panelBox.width + 70 &&
      panelResized.width <= panelBox.width + 110 &&
      Math.abs(panelResized.x + panelResized.width - rightEdgeBeforeResize) <= 1,
    `改前=${Math.round(panelBox.width)} 改后=${Math.round(panelResized.width)} 右沿=${Math.round(panelResized.x + panelResized.width)}`,
  )
  const resizeWideBox = await resizeHandle.boundingBox()
  await page.mouse.move(
    resizeWideBox.x + resizeWideBox.width / 2,
    resizeWideBox.y + resizeWideBox.height / 2,
  )
  await page.mouse.down()
  await page.mouse.move(
    resizeWideBox.x - 300,
    resizeWideBox.y + resizeWideBox.height / 2,
    { steps: 6 },
  )
  await page.mouse.up()
  const panelWide = await floating.boundingBox()
  rec(
    g,
    'Agent 宽度可自由拖过原 720px 上限，右沿保持固定',
    panelWide.width > 720 &&
      panelWide.width <= page.viewportSize().width - 30 &&
      Math.abs(panelWide.x + panelWide.width - rightEdgeBeforeResize) <= 1,
    `宽=${Math.round(panelWide.width)} 上限=${page.viewportSize().width - 30}`,
  )
  const shellSnapWidths = await page.evaluate(() => {
    const railWidth =
      document.querySelector('[data-rail-slot]')?.getBoundingClientRect().width ?? 64
    const available = Math.max(320, Math.round(innerWidth - railWidth - 15))
    const maximum = Math.max(320, Math.round(available - 30))
    return [0.3, 0.6, 0.8].map((ratio) =>
      Math.round(Math.min(Math.max(Math.round(maximum * ratio), 320), maximum)),
    )
  })
  const dragAgentToWidth = async (targetWidth) => {
    const currentPanel = await floating.boundingBox()
    const currentHandle = await resizeHandle.boundingBox()
    await page.mouse.move(
      currentHandle.x + currentHandle.width / 2,
      currentHandle.y + currentHandle.height / 2,
    )
    await page.mouse.down()
    await page.mouse.move(
      currentHandle.x + currentHandle.width / 2 + currentPanel.width - targetWidth,
      currentHandle.y + currentHandle.height / 2,
      { steps: 6 },
    )
    await page.mouse.up()
    return floating.boundingBox()
  }
  const panelSixty = await dragAgentToWidth(shellSnapWidths[1])
  rec(
    g,
    'Agent 宽度靠近 60% 档位时松手吸附',
    Math.abs(panelSixty.width - shellSnapWidths[1]) <= 1,
    `宽=${Math.round(panelSixty.width)} 60%=${shellSnapWidths[1]}`,
  )
  const panelThirty = await dragAgentToWidth(shellSnapWidths[0])
  rec(
    g,
    'Agent 宽度靠近 30% 档位时松手吸附',
    Math.abs(panelThirty.width - shellSnapWidths[0]) <= 1,
    `宽=${Math.round(panelThirty.width)} 30%=${shellSnapWidths[0]}`,
  )
  const panelEighty = await dragAgentToWidth(shellSnapWidths[2])
  rec(
    g,
    'Agent 宽度靠近 80% 档位时松手吸附',
    Math.abs(panelEighty.width - shellSnapWidths[2]) <= 1,
    `宽=${Math.round(panelEighty.width)} 80%=${shellSnapWidths[2]}`,
  )
  const composer = page.locator('[data-agent-composer]')
  const composerHandle = page.locator('[data-agent-composer-resize]')
  const composerInitial = await composer.boundingBox()
  const composerHandleBox = await composerHandle.boundingBox()
  await composerHandle.hover()
  await sleep(220)
  const tooltipState = await page.evaluate(() => {
    const tooltip = document.querySelector('[data-global-tooltip]')
    const handle = document.querySelector('[data-agent-composer-resize]')
    if (!tooltip || !handle) return null
    const style = getComputedStyle(tooltip)
    const rect = tooltip.getBoundingClientRect()
    return {
      text: tooltip.textContent?.trim() ?? '',
      radius: style.borderTopLeftRadius,
      visible: rect.width > 0 && rect.height > 0 && style.opacity !== '0',
      sourceTitle: handle.getAttribute('title'),
    }
  })
  rec(
    g,
    '全局原生标题提示统一为圆角矩形浮层',
    !!tooltipState &&
      tooltipState.visible &&
      tooltipState.radius === '8px' &&
      tooltipState.text.includes('向上拖动加高输入框') &&
      tooltipState.sourceTitle === null,
    JSON.stringify(tooltipState),
  )
  await page.mouse.move(10, 10)
  await sleep(80)
  const tooltipHiddenAfterLeave = await page.evaluate(
    () => !document.querySelector('[data-global-tooltip]'),
  )
  rec(
    g,
    '全局提示离开触发区域后立即消失，不会黏在画布上',
    tooltipHiddenAfterLeave,
  )
  rec(
    g,
    'Agent 输入框保留 104px 最小高度且顶边命中区足够大',
    Math.abs(composerInitial.height - 104) <= 1 &&
      composerHandleBox.width >= composerInitial.width - 18 &&
      composerHandleBox.height >= 18,
    `输入框=${composerInitial.height.toFixed(1)} 命中区=${composerHandleBox.width.toFixed(1)}×${composerHandleBox.height.toFixed(1)}`,
  )
  await page.mouse.move(
    composerHandleBox.x + composerHandleBox.width / 2,
    composerHandleBox.y + composerHandleBox.height / 2,
  )
  await page.mouse.down()
  await page.mouse.move(
    composerHandleBox.x + composerHandleBox.width / 2,
    composerHandleBox.y + composerHandleBox.height / 2 - 104,
    { steps: 6 },
  )
  await page.mouse.up()
  const composerResized = await composer.boundingBox()
  const composerLayout = await page.evaluate(() => {
    const content = document.querySelector('[data-agent-content]')?.getBoundingClientRect()
    const input = document.querySelector('[data-agent-composer]')?.getBoundingClientRect()
    return {
      contentBottom: content?.bottom ?? -1,
      composerTop: input?.top ?? -1,
    }
  })
  rec(
    g,
    'Agent 输入框可向上拖动加高',
    composerResized.height >= composerInitial.height + 96 &&
      composerResized.height <= composerInitial.height + 112,
    `高度=${composerInitial.height.toFixed(1)}→${composerResized.height.toFixed(1)}`,
  )
  rec(
    g,
    '加高输入框时对话区同步收缩，不覆盖消息',
    composerLayout.contentBottom <= composerLayout.composerTop - 20,
    JSON.stringify(composerLayout),
  )
  rec(g,'展开后保留右上 Agent 开关，收起右侧把手',await orb.isVisible() && (await orb.getAttribute('aria-expanded'))==='true' && await page.locator('[data-agent-dock-handle]').count()===0)
  await page.screenshot({ path: `${OUT}/735-agent-1280.png` })

  await page.locator('[data-agent-settings]').click()
  await page.locator('[data-global-settings-tab="agent"]').waitFor({ state: 'visible', timeout: 5000 })
  const agentTabs = await page
    .locator('[data-agent-settings-tab]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-agent-settings-tab')).filter(Boolean))
  rec(
    g,
    'Agent 齿轮打开六页签设置',
    ['basic', 'model', 'tools', 'skills', 'memory', 'advanced'].every((id) => agentTabs.includes(id)) &&
      (await page.locator('[data-global-settings-tab="agentMemory"]').count()) === 0,
    agentTabs.join(','),
  )
  await page.locator('[data-agent-settings-tab="basic"]').press('ArrowRight')
  await page
    .waitForFunction(
      () =>
        document.activeElement?.getAttribute('data-agent-settings-tab') === 'model',
      null,
      { timeout: 1000 },
    )
    .catch(() => {})
  const keyboardTab = await page.evaluate(() => ({
    selected: document
      .querySelector('[data-agent-settings-tab="model"]')
      ?.getAttribute('aria-selected'),
    focused: document.activeElement?.getAttribute('data-agent-settings-tab'),
  }))
  rec(
    g,
    'Agent 页签支持方向键与 roving focus',
    keyboardTab.selected === 'true' && keyboardTab.focused === 'model',
    JSON.stringify(keyboardTab),
  )
  await page.locator('[data-agent-settings-tab="memory"]').click()
  const memoryA11y = await page.evaluate(() => ({
    textarea: document.querySelector('[data-agent-memory-input]')?.getAttribute('aria-label'),
    key: document.querySelector('[data-agent-memory-key]')?.getAttribute('aria-label'),
  }))
  rec(
    g,
    '原 Agent 记忆完整迁入 Agent → 记忆',
    (await page.locator('[data-agent-memory-panel]').isVisible()) &&
      memoryA11y.textarea === '记忆内容' &&
      memoryA11y.key === '记忆主题键',
    JSON.stringify(memoryA11y),
  )
  await page.locator('[data-global-settings-close]').click()

  await page.getByRole('button', { name: /这次用哪些模型生成/ }).click()
  await sleep(300)
  const agentModelValues = await page
    .locator('[data-param-option]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-param-option')).filter(Boolean))
  rec(
    g,
    'Agent 模型面板隐藏不常用模型',
    !agentModelValues.includes(hiddenModel),
    `数量=${agentModelValues.length}`,
  )
  await page.locator('[data-agent-close]').click()
  await orb.waitFor({ state: 'visible', timeout: 5000 })
  await sleep(300)
  await orb.click()
  await floating.waitFor({ state: 'visible', timeout: 5000 })
  await sleep(300)
  const composerAfterReopen = await composer.boundingBox()
  rec(
    g,
    '关闭再打开 Agent 后输入框高度保持上次位置',
    Math.abs(composerAfterReopen.height - composerResized.height) <= 1,
    `关闭前=${composerResized.height.toFixed(1)} 重开=${composerAfterReopen.height.toFixed(1)}`,
  )
  const activeProjectId = await page.evaluate(
    () => location.pathname.split('/').filter(Boolean).at(-1) ?? '',
  )
  const activeAgentSessions = (await sharedRows(page, 'agentSessions')).filter(
    (row) => row.projectId === activeProjectId,
  )
  await Promise.all(
    activeAgentSessions.map((row, index) =>
      sharedPut(page, 'agentSessions', {
        ...row,
        messages: [
          {
            role: 'assistant',
            content: Array.from(
              { length: 42 },
              (_, line) =>
                `- **第 ${line + 1} 行**：用于验证向上阅读时不会被自动拖回底部。`,
            ).join('\n'),
          },
        ],
        updatedAt: Date.now() + index,
      }),
    ),
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'visible', timeout: 20000 })
  await page.locator('[data-canvas-agent]').click()
  await page.locator('[data-agent-floating-panel]').waitFor({ state: 'visible', timeout: 5000 })
  await sleep(300)
  const composerAfterReload = await page.locator('[data-agent-composer]').boundingBox()
  rec(
    g,
    '重新加载应用后仍恢复 Agent 输入框高度',
    Math.abs(composerAfterReload.height - composerResized.height) <= 1,
    `重启前=${composerResized.height.toFixed(1)} 重启后=${composerAfterReload.height.toFixed(1)}`,
  )
  let currentAgentSessionId = null
  for (let attempt = 0; attempt < 20; attempt += 1) {
    currentAgentSessionId = await page
      .locator('[data-agent-panel]')
      .getAttribute('data-agent-session-id')
    if (currentAgentSessionId) break
    await sleep(250)
  }
  const openedAgentSession = currentAgentSessionId
    ? await sharedRow(page, 'agentSessions', currentAgentSessionId)
    : null
  if (openedAgentSession) {
    await sharedPut(page, 'agentSessions', {
      ...openedAgentSession,
      messages: [
        {
          role: 'assistant',
          content: Array.from(
            { length: 42 },
            (_, line) =>
              `- **第 ${line + 1} 行**：用于验证向上阅读时不会被自动拖回底部。`,
          ).join('\n'),
        },
      ],
      updatedAt: Date.now(),
    })
  }
  await page.locator('[data-agent-close]').click()
  await page.locator('[data-canvas-agent]').waitFor({ state: 'visible', timeout: 5000 })
  await sleep(350)
  await page.locator('[data-canvas-agent]').click()
  await page.locator('[data-agent-floating-panel]').waitFor({ state: 'visible', timeout: 5000 })
  let reopenedAgentSessionId = null
  for (let attempt = 0; attempt < 20; attempt += 1) {
    reopenedAgentSessionId = await page
      .locator('[data-agent-panel]')
      .getAttribute('data-agent-session-id')
    if (reopenedAgentSessionId) break
    await sleep(250)
  }
  await sleep(500)
  const reopenedAgentSession = reopenedAgentSessionId
    ? await sharedRow(page, 'agentSessions', reopenedAgentSessionId)
    : null
  const jumpScrollState = await page.evaluate(async () => {
    const content = document.querySelector('[data-agent-content]')
    if (!content) return null
    const bottom = content.scrollHeight - content.clientHeight
    content.scrollTop = Math.max(0, bottom - 20)
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const shortHopVisible = !!document.querySelector('[data-agent-jump-latest]')
    content.scrollTop = Math.max(0, bottom - 120)
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return {
      overflow: content.scrollHeight > content.clientHeight,
      documentOverflow: document.documentElement.scrollHeight - innerHeight,
      bodyOverflow: document.body.scrollHeight - innerHeight,
      bodyOverflowY: getComputedStyle(document.body).overflowY,
      messageCount: document.querySelectorAll('[data-agent-message]').length,
      shortHopVisible,
      longHopVisible: !!document.querySelector('[data-agent-jump-latest]'),
      distance: Math.round(content.scrollHeight - content.scrollTop - content.clientHeight),
    }
  })
  rec(
    g,
    'Agent 向上阅读超过三行才出现跳至最新按钮',
    !!jumpScrollState &&
      jumpScrollState.overflow &&
      jumpScrollState.documentOverflow <= 0 &&
      jumpScrollState.bodyOverflow <= 0 &&
      jumpScrollState.bodyOverflowY === 'hidden' &&
      !jumpScrollState.shortHopVisible &&
      jumpScrollState.longHopVisible,
    JSON.stringify({
      ...jumpScrollState,
      currentAgentSessionId,
      openedMessages: openedAgentSession?.messages?.length ?? 0,
      reopenedAgentSessionId,
      reopenedMessages: reopenedAgentSession?.messages?.length ?? 0,
    }),
  )
  await page.screenshot({ path: `${OUT}/735-agent-jump-latest-light-1440.png` })
  await page.locator('[data-agent-jump-latest]').click()
  await sleep(350)
  const jumpedToLatest = await page.evaluate(() => {
    const content = document.querySelector('[data-agent-content]')
    return content
      ? {
          distance: Math.round(
            content.scrollHeight - content.scrollTop - content.clientHeight,
          ),
          buttonVisible: !!document.querySelector('[data-agent-jump-latest]'),
        }
      : null
  })
  rec(
    g,
    '点击跳至最新后回到对话底部并隐藏按钮',
    !!jumpedToLatest &&
      jumpedToLatest.distance <= 4 &&
      !jumpedToLatest.buttonVisible,
    JSON.stringify(jumpedToLatest),
  )
  const jumpComposerHandle = await composerHandle.boundingBox()
  const contentBeforeComposerGrowth = await page.evaluate(() => {
    const content = document.querySelector('[data-agent-content]')
    const input = document.querySelector('[data-agent-composer]')?.getBoundingClientRect()
    return content && input
      ? {
          bottom: content.getBoundingClientRect().bottom,
          composerTop: input.top,
          height: input.height,
        }
      : null
  })
  await page.mouse.move(
    jumpComposerHandle.x + jumpComposerHandle.width / 2,
    jumpComposerHandle.y + jumpComposerHandle.height / 2,
  )
  await page.mouse.down()
  await page.mouse.move(
    jumpComposerHandle.x + jumpComposerHandle.width / 2,
    jumpComposerHandle.y + jumpComposerHandle.height / 2 - 72,
    { steps: 6 },
  )
  await page.mouse.up()
  await sleep(250)
  const contentAfterComposerGrowth = await page.evaluate(() => {
    const content = document.querySelector('[data-agent-content]')
    const input = document.querySelector('[data-agent-composer]')?.getBoundingClientRect()
    return content && input
      ? {
          bottom: content.getBoundingClientRect().bottom,
          composerTop: input.top,
          height: input.height,
          distanceFromBottom: Math.round(
            content.scrollHeight - content.scrollTop - content.clientHeight,
          ),
        }
      : null
  })
  rec(
    g,
    '阅读最新记录时加高输入框，对话区向上让位并保持底部可见',
    !!contentBeforeComposerGrowth &&
      !!contentAfterComposerGrowth &&
      contentAfterComposerGrowth.height >= contentBeforeComposerGrowth.height + 64 &&
      contentAfterComposerGrowth.bottom <= contentAfterComposerGrowth.composerTop - 20 &&
      contentAfterComposerGrowth.distanceFromBottom <= 4,
    JSON.stringify({
      before: contentBeforeComposerGrowth,
      after: contentAfterComposerGrowth,
    }),
  )
  await page.locator('[data-agent-content]').evaluate((element) => {
    element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight - 120)
  })
  await sleep(150)
  const readingBeforeGrowth = await page.evaluate(() => {
    const content = document.querySelector('[data-agent-content]')
    const contentRect = content?.getBoundingClientRect()
    const lastVisibleLine = contentRect
      ? [...content.querySelectorAll('[data-md-block]')]
          .map((line) => ({
            text: line.textContent ?? '',
            rect: line.getBoundingClientRect(),
          }))
          .filter((line) => line.rect.height > 0 && line.rect.bottom <= contentRect.bottom + 1)
          .sort((a, b) => b.rect.bottom - a.rect.bottom)[0]
      : undefined
    return content
      ? {
          scrollTop: content.scrollTop,
          clientHeight: content.clientHeight,
          distanceFromBottom: content.scrollHeight - content.scrollTop - content.clientHeight,
          lastVisibleLine: lastVisibleLine?.text ?? '',
        }
      : null
  })
  const readingComposerHandle = await page
    .locator('[data-agent-composer-resize]')
    .boundingBox()
  if (readingComposerHandle) {
    await page.mouse.move(
      readingComposerHandle.x + readingComposerHandle.width / 2,
      readingComposerHandle.y + readingComposerHandle.height / 2,
    )
    await page.mouse.down()
    await page.mouse.move(
      readingComposerHandle.x + readingComposerHandle.width / 2,
      readingComposerHandle.y + readingComposerHandle.height / 2 - 64,
      { steps: 6 },
    )
    await page.mouse.up()
    await sleep(220)
  }
  const readingAfterGrowth = await page.evaluate(() => {
    const content = document.querySelector('[data-agent-content]')
    const contentRect = content?.getBoundingClientRect()
    const lastVisibleLine = contentRect
      ? [...content.querySelectorAll('[data-md-block]')]
          .map((line) => ({
            text: line.textContent ?? '',
            rect: line.getBoundingClientRect(),
          }))
          .filter((line) => line.rect.height > 0 && line.rect.bottom <= contentRect.bottom + 1)
          .sort((a, b) => b.rect.bottom - a.rect.bottom)[0]
      : undefined
    return content
      ? {
          scrollTop: content.scrollTop,
          clientHeight: content.clientHeight,
          distanceFromBottom: content.scrollHeight - content.scrollTop - content.clientHeight,
          lastVisibleLine: lastVisibleLine?.text ?? '',
        }
      : null
  })
  const expectedReadingScroll =
    readingBeforeGrowth && readingAfterGrowth
      ? readingBeforeGrowth.scrollTop +
        Math.max(0, readingBeforeGrowth.clientHeight - readingAfterGrowth.clientHeight)
      : 0
  rec(
    g,
    '滚动阅读中加高输入框，最后几行不会被输入框吃掉',
    !!readingBeforeGrowth &&
      !!readingAfterGrowth &&
      readingBeforeGrowth.distanceFromBottom > 4 &&
      readingAfterGrowth.clientHeight < readingBeforeGrowth.clientHeight &&
      Math.abs(readingAfterGrowth.scrollTop - expectedReadingScroll) <= 2 &&
      readingAfterGrowth.distanceFromBottom > 4 &&
      readingAfterGrowth.lastVisibleLine === readingBeforeGrowth.lastVisibleLine,
    JSON.stringify({
      before: readingBeforeGrowth,
      after: readingAfterGrowth,
      expectedScrollTop: expectedReadingScroll,
    }),
  )
  await page.screenshot({ path: `${OUT}/735-agent-reading-growth.png` })
  await page.locator('[data-agent-close]').click()
  await page.locator('[data-canvas-agent]').waitFor({ state: 'visible', timeout: 5000 })
  await sleep(300)
  const workspaceAfterClose = await page.locator('[data-canvas-surface]').boundingBox()
  const graphAfterAgent = await page.evaluate(() => {
    const debug = window.__canvasDebug
    return typeof debug === 'function'
      ? debug().nodes.map((node) => ({
          id: node.id,
          parentId: node.parentId,
          x: node.x,
          y: node.y,
          w: node.w,
          h: node.h,
        }))
      : []
  })
  const graphBeforeById = new Map(graphBeforeAgent.map((node) => [node.id, node]))
  const graphGeometryDrift = graphAfterAgent.filter((node) => {
    const before = graphBeforeById.get(node.id)
    return (
      !before ||
      before.parentId !== node.parentId ||
      Math.abs(before.x - node.x) > 1 ||
      Math.abs(before.y - node.y) > 1 ||
      Math.abs(before.w - node.w) > 1 ||
      Math.abs(before.h - node.h) > 1
    )
  }).length
  rec(g,'关闭 Agent 面板恢复固定右缘把手',(await orb.getAttribute('aria-expanded'))==='false' && await page.locator('[data-agent-dock-handle]').isVisible())
  rec(
    g,
    '关闭 Agent 后画布工作区恢复原来的宽度',
    Math.abs(workspaceAfterClose.width - workspaceBeforeOpen.width) <= 1,
    `关闭后=${Math.round(workspaceAfterClose.width)} 原本=${Math.round(workspaceBeforeOpen.width)}`,
  )
  rec(
    g,
    'Agent 开关与拖宽不改变画布节点坐标',
    graphAfterAgent.length === graphBeforeAgent.length && graphGeometryDrift === 0,
    `节点=${graphAfterAgent.length} 几何漂移=${graphGeometryDrift}`,
  )

  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-ecommerce-create]').waitFor({ state: 'visible', timeout: 20_000 })
  rec(
    g,
    'Agent 只在画布项目出现，电商页没有浮球或面板',
    (await page.locator('[data-canvas-agent]').count()) === 0 &&
      (await page.locator('[data-agent-shell-panel]').count()) === 0,
  )
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await page.locator('[data-ecommerce-form]').waitFor({ state: 'visible', timeout: 20_000 })
  let ecommerceModels = []
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await page.locator('[data-ecommerce-model]').click()
    ecommerceModels = await page
      .locator('[data-ecommerce-menu="generate-model"] [data-ecommerce-select-option]')
      .evaluateAll((els) =>
        els.map((el) => el.getAttribute('data-ecommerce-select-option')).filter(Boolean),
      )
    if (!ecommerceModels.includes(hiddenModel)) break
    await page.keyboard.press('Escape')
    await sleep(250)
  }
  rec(
    g,
    '电商页模型下拉隐藏不常用模型',
    !ecommerceModels.includes(hiddenModel),
    `数量=${ecommerceModels.length} 列表=${ecommerceModels.join(',')}`,
  )
  await page.keyboard.press('Escape')

  await gotoSettings(page)
  await page.locator('[data-channel-id="ch_smoke_mock"]').click()
  await page.locator('[data-settings-provider-head]').waitFor({ state: 'visible', timeout: 5000 })
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-settings-provider-head]')
        ?.textContent?.includes('Smoke Mock'),
    null,
    { timeout: 5000 },
  )
  if ((await page.locator(`[data-route-map-uncommon="${hiddenModel}"]`).count()) === 0) {
    await page.locator('[data-route-map-show-uncommon]').check()
  }
  const restoreToggle = page.locator(`[data-route-map-uncommon="${hiddenModel}"]`)
  if (await restoreToggle.isChecked()) await restoreToggle.click()
  await page
    .waitForFunction(
      async (name) => {
        const response = await fetch(
          'http://127.0.0.1:28765/query',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              table: 'presets',
              filter: { id: 'models:uncommon' },
              includePayload: false,
            }),
          },
        )
        if (!response.ok) return false
        const row = (await response.json()).rows?.[0]
        return !Array.isArray(row?.names) || !row.names.includes(name)
      },
      hiddenModel,
      { timeout: 5000 },
    )
    .catch(() => {})
  await page.screenshot({ path: `${OUT}/735-settings-1280.png` })
  await page.setViewportSize({ width: 1024, height: 700 })
  await sleep(300)
  const narrowOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  rec(g, '模型服务页在 1024×700 无横向溢出', narrowOverflow <= 0, `溢出=${narrowOverflow}px`)
  await page.screenshot({ path: `${OUT}/735-settings-1024.png` })

  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G769 会话级持久队列。
 *
 * 这里直接种会话行而不是跑真实模型：本组要证明的是“队列能读回、卡能展开、
 * 单项能删、关掉面板还在”，网络与生成链路由别的组覆盖。用固定项目 / 会话 id，
 * 结束后删干净，避免污染共享夹具。
 */
async function g769(browser) {
  const g = 'G769 Agent 持久队列'
  const ctx = await newCtx(browser, {
    viewport: { width: 1440, height: 900 },
  })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const projectId = 'p-agent-queue'
  const sessionId = 'chat-agent-queue'
  const routeRunId = 'g769-route-attempt'
  const thumbNodeId = 'node-g769-thumb'
  const thumbHash = 'd769a11c00000001'
  const thumbBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII='
  const now = Date.now()
  let priorDeliveryRow = null

  try {
    await page.goto(`${BASE}/projects`, { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => window.localStorage.clear())
    priorDeliveryRow = await sharedRow(page, 'presets', 'agent:delivery')
    await sharedPut(page, 'presets', { id: 'agent:delivery', mode: 'steer' })
    /**
     * 偏好 store 在模块加载时就缓存了旧 row。写回 steer 后必须重新加载，
     * 否则上一组留下的 queue 会让后续 G769 断言连锁失败。
     */
    await page.goto(`${BASE}/projects`, { waitUntil: 'domcontentloaded' })
    for (const row of await sharedQueryRows(
      page,
      'agentSessions',
      { projectId },
    )) {
      await sharedDelete(page, 'agentSessions', row.id)
    }
    for (const row of await sharedQueryRows(
      page,
      'agentMessages',
      { projectId },
    )) {
      await sharedDelete(page, 'agentMessages', row.id)
    }
    for (const row of await sharedQueryRows(
      page,
      'agentJobs',
      { projectId },
    )) {
      await sharedDelete(page, 'agentJobs', row.id)
    }
    for (const row of await sharedQueryRows(
      page,
      'agentEvents',
      { projectId },
    )) {
      await sharedDelete(page, 'agentEvents', row.id)
    }
    await sharedPut(page, 'projects', {
      id: projectId,
      name: 'Agent 队列验证',
      workbench: 'canvas',
      createdAt: now,
      updatedAt: now,
    })
    await sharedPut(page, 'agentSessions', {
      id: sessionId,
      projectId,
      title: '持久队列',
      channelId: '',
      model: 'GPT-6 Astra',
      imageModel: 'GPT Image 2',
      messages: [],
      activeTurnId: 'turn-1',
      activeTurnStartedAt: now,
      queuedTurns: [
        {
          id: 'turn-1',
          text: '生成小猫钓鱼插画',
          createdAt: now,
          channelId: '',
          model: 'GPT-6 Astra',
          imageModel: 'GPT Image 2',
        },
        {
          id: 'turn-2',
          text: '再生成一张小猫捉蝴蝶',
          createdAt: now + 1,
          channelId: '',
          model: 'GPT-6 Astra',
          imageModel: 'GPT Image 2',
        },
      ],
      createdAt: now,
      updatedAt: now,
    })
    await sharedBulkPut(page, 'agentJobs', [
      {
        id: 'g769-job-1',
        sessionId,
        projectId,
        turnId: 'turn-1',
        status: 'queued',
        revision: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'g769-job-2',
        sessionId,
        projectId,
        turnId: 'turn-2',
        status: 'queued',
        revision: 0,
        createdAt: now + 1,
        updatedAt: now + 1,
      },
    ])
    await sharedBulkPut(page, 'agentEvents', [
      {
        id: 'g769-event-1',
        jobId: 'g769-job-1',
        sessionId,
        projectId,
        seq: 1,
        type: 'created',
        createdAt: now,
        payload: {},
      },
      {
        id: 'g769-event-2',
        jobId: 'g769-job-2',
        sessionId,
        projectId,
        seq: 1,
        type: 'created',
        createdAt: now + 1,
        payload: {},
      },
    ])

    await page.goto(`${BASE}/canvas/${projectId}`, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'attached', timeout: 20000 })
    await page.locator('[data-canvas-agent]').click()
    await page.locator('[data-param-chip="agent-session"]').click()
    const persistedSession = page.locator(
      `[data-param-popup="agent-session"] [data-param-option="${sessionId}"]`,
    )
    if (await persistedSession.count()) await persistedSession.click()
    await page.locator('[data-agent-queue]').waitFor({ state: 'visible', timeout: 10000 })
    rec(
      g,
      '★★ 队列随会话读回，不提前混进消息正文',
      (await page.locator('[data-agent-queue]').getAttribute('data-agent-queue-count')) === '2' &&
        (await page.locator('[data-agent-message="user"]').count()) === 0,
    )
    const wide = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - innerWidth,
      panel: document.querySelector('[data-agent-panel]')?.getBoundingClientRect(),
    }))
    rec(
      g,
      '★ 1440×900 下 Agent 面板与队列不横向溢出',
      wide.overflow <= 0 &&
        !!wide.panel &&
        wide.panel.left >= 0 &&
        wide.panel.right <= 1440 + 1,
      JSON.stringify(wide),
    )
    const recoveredSession = await sharedRow(page, 'agentSessions', sessionId)
    rec(
      g,
      '★★ 进程中断留下的活动标记被释放，队首仍保留',
      recoveredSession?.activeTurnId == null &&
        recoveredSession?.queuedTurns?.length === 2,
      `activeTurnId=${recoveredSession?.activeTurnId ?? 'none'} queued=${recoveredSession?.queuedTurns?.length ?? 0}`,
    )

    await page.locator('[data-agent-queue-item]').first().waitFor({ state: 'visible', timeout: 5000 })
    rec(
      g,
      '★ 队列直接显示两条任务，不再先经过标题折叠',
      (await page.locator('[data-agent-queue-item]').count()) === 2,
    )

    await page.locator('[data-agent-queue-remove]').first().click()
    await page
      .waitForFunction(
        () => document.querySelectorAll('[data-agent-queue-item]').length === 1,
        null,
        { timeout: 5000 },
      )
      .catch(() => {})
    const afterRemove = await sharedRow(page, 'agentSessions', sessionId)
    const cancelledJob = await sharedRow(page, 'agentJobs', 'g769-job-1')
    rec(
      g,
      '★★ 单项移出立即落库，另一条不动',
      afterRemove?.queuedTurns?.length === 1 && afterRemove.queuedTurns[0]?.id === 'turn-2',
      `剩余=${afterRemove?.queuedTurns?.map((turn) => turn.id).join(',') ?? '无'}`,
    )
    rec(
      g,
      '★★ 移出排队项同时取消对应 AgentJob',
      cancelledJob?.status === 'canceled',
      `status=${cancelledJob?.status ?? 'missing'}`,
    )

    await page.screenshot({ path: `${OUT}/769-agent-queue-1440.png` })
    await page.locator('[data-agent-close]').click()
    await page.locator('[data-canvas-agent]').waitFor({ state: 'visible', timeout: 5000 })
    await sleep(350)
    rec(
      g,
      '★★ 关闭面板时 AgentPanel 保持挂载，仅隐藏宿主',
      (await page.locator('[data-agent-panel]').count()) === 1 &&
        !(await page.locator('[data-agent-panel]').isVisible()),
    )
    await page.locator('[data-canvas-agent]').click()
    await page.locator('[data-agent-queue]').waitFor({ state: 'visible', timeout: 10000 })
    rec(
      g,
      '★★ 关闭再打开 Agent，剩余队列仍存在',
      (await page.locator('[data-agent-queue]').getAttribute('data-agent-queue-count')) === '1',
    )

    await page.locator('[data-agent-queue-item]').first().waitFor({ state: 'visible', timeout: 5000 })
    await page.setViewportSize({ width: 1024, height: 700 })
    await sleep(300)
    const narrow = await page.evaluate(() => {
      const queue = document.querySelector('[data-agent-queue]')?.getBoundingClientRect()
      const composer = document.querySelector('[data-agent-composer]')?.getBoundingClientRect()
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        queueFits:
          !!queue &&
          !!composer &&
          queue.left >= composer.left - 1 &&
          queue.right <= composer.right + 1,
      }
    })
    rec(
      g,
      '★ 1024×700 下队列卡不溢出输入区或页面',
      narrow.overflow <= 0 && narrow.queueFits,
      JSON.stringify(narrow),
    )
    await page.screenshot({ path: `${OUT}/769-agent-queue-1024.png` })
    await page.setViewportSize({ width: 1440, height: 900 })
    await sleep(250)

    await page.locator('[data-agent-queue-remove]').click()
    await page.locator('[data-agent-queue]').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
    const afterClear = await sharedRow(page, 'agentSessions', sessionId)
    rec(
      g,
      '队列清空后不残留 UI 或数据库条目',
      (await page.locator('[data-agent-queue]').count()) === 0 &&
        Array.isArray(afterClear?.queuedTurns) &&
        afterClear.queuedTurns.length === 0,
    )

    await sharedPut(page, 'agentSessions', {
      ...afterClear,
      pendingConfirmation: {
        callId: 'call-restored',
        name: 'runNode',
        args: { nodeIds: ['node-missing'] },
      },
      updatedAt: Date.now(),
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'attached', timeout: 20000 })
    await page.locator('[data-canvas-agent]').click()
    const restoredConfirm = await page
      .locator('[data-agent-confirm]')
      .waitFor({ state: 'visible', timeout: 10000 })
      .then(() => true)
      .catch(() => false)
    rec(g, '★★ 待确认工具调用在页面重载后仍能恢复确认卡', restoredConfirm)
    const nodesBeforeCancel = await page.locator('[data-node-id]').count()
    await page.locator('[data-agent-cancel]').click()
    await page
      .waitForFunction(
        () => document.querySelector('[data-agent-preview]') === null,
        null,
        { timeout: 10000 },
      )
      .catch(() => {})
    const afterCancel = await sharedRow(page, 'agentSessions', sessionId)
    rec(
      g,
      '★★ 取消确认卡只结束当前任务，不续跑也不新增节点',
      (await page.locator('[data-agent-preview]').count()) === 0 &&
        (await page.locator('[data-node-id]').count()) === nodesBeforeCancel &&
        afterCancel?.pendingConfirmation == null,
      `preview=${await page.locator('[data-agent-preview]').count()} nodes=${await page.locator('[data-node-id]').count()}`,
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'attached', timeout: 20000 })
    await page.locator('[data-canvas-agent]').click()
    rec(
      g,
      '★★ 取消后重开 Agent 不会复活旧确认卡',
      (await page.locator('[data-agent-preview]').count()) === 0,
    )

    const planSeed = await sharedRow(page, 'agentSessions', sessionId)
    await sharedPut(page, 'assets', {
      id: thumbHash,
      hash: thumbHash,
      projectId,
      mime: 'image/png',
      width: 1,
      height: 1,
      url: `data:image/png;base64,${thumbBase64}`,
      createdAt: now,
    })
    await sharedPut(page, 'nodes', {
      id: thumbNodeId,
      projectId,
      type: 'generation',
      parentId: null,
      x: 80,
      y: 80,
      w: 260,
      h: 220,
      title: '作品集封面',
      disabled: false,
      data: {
        mode: 'image',
        count: 1,
        ratio: '1:1',
        assetHash: thumbHash,
        assetMime: 'image/png',
        naturalSize: { width: 1, height: 1 },
        prompt: '作品集封面',
        model: 'GPT Image 2',
      },
    })
    await sharedPut(page, 'agentSessions', {
      ...planSeed,
      messages: [
        {
          role: 'user',
          content: '检查画布与验收记录。',
          createdAt: now - 1_500,
        },
        {
          role: 'assistant',
          content: '我先**检查画布和产物**，再继续做验收。',
          reasoning: '先确认现有画布上的生成结果和参考图，再决定验收顺序。',
          createdAt: now - 1_000,
          toolCalls: [{ id: 'call-g769-thumb', name: 'runNode', args: '{}' }],
        },
        {
          role: 'tool',
          toolCallId: 'call-g769-thumb',
          toolName: 'runNode',
          content: JSON.stringify({
            ok: true,
            outcomes: [{ nodeId: thumbNodeId, title: '作品集封面', ok: true }],
          }),
        },
        {
          role: 'assistant',
          content: '',
          reasoning: '再检查四张预览的光线、人物和产品结构是否一致。',
          toolCalls: [{ id: 'call-g769-review', name: 'visualReview', args: '{}' }],
        },
        {
          role: 'tool',
          toolCallId: 'call-g769-review',
          toolName: 'visualReview',
          content: JSON.stringify({
            ok: true,
            verdict: 'pass',
            summary: '四张预览通过',
            targetNodeIds: ['view-1', 'view-2', 'view-3', 'view-4'],
            issues: [],
            referenceAssetCount: 0,
            limitations: [],
          }),
        },
        {
          role: 'assistant',
          content: '画布与验收记录已经检查完成。',
          createdAt: now - 500,
        },
      ],
      pendingAssetIds: [thumbNodeId],
      pendingConfirmation: {
        callId: 'call-plan-confirm',
        name: 'requestTaskConfirmation',
        args: {
          stepId: 'visual',
          purpose: 'clarification',
          question: '视觉方向用偏砖红还是正朱红？',
          detail:
            '做 Logo 前确认 2 件事：1) 主色用偏砖红；2) 画布上的旧图保持不动。',
        },
      },
      taskPlan: {
        id: 'task-plan-g769',
        title: '品牌视觉套件',
        summary: '先定视觉方向，再制作应用物料',
        steps: [
          { id: 'research', title: '梳理品牌输入', status: 'done' },
          {
            id: 'visual',
            title: '建立视觉规范',
            status: 'in_progress',
            requiresConfirmation: true,
          },
            {
              id: 'deliver',
              title: '生成应用物料',
              status: 'pending',
              requiresConfirmation: true,
            },
        ],
        currentStepId: 'visual',
        createdAt: now,
        updatedAt: Date.now(),
      },
      updatedAt: Date.now(),
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'attached', timeout: 20000 })
    await page.locator('[data-canvas-agent]').click()
    await page
      .locator('[data-agent-task-plan="task-plan-g769"]')
      .waitFor({ state: 'visible', timeout: 10000 })
    const currentPlanActivity = await page
      .locator('[data-agent-task-step="visual"] [data-agent-task-step-activity]')
      .innerText()
      .catch(() => '')
    rec(
      g,
      '★★ 计划卡显示总进度、当前步骤与中途确认',
      (await page
        .locator('[data-agent-task-plan="task-plan-g769"]')
        .getAttribute('data-agent-task-plan-progress')) === '1/3' &&
        (await page
          .locator('[data-agent-task-plan="task-plan-g769"]')
          .innerText()).includes('当前：建立视觉规范') &&
        (await page
          .locator('[data-agent-task-step="visual"]')
          .getAttribute('data-agent-task-step-status')) ===
          'awaiting_confirmation' &&
        (await page.locator('[data-agent-preview="requestTaskConfirmation"]').count()) === 1 &&
        (await page.locator('[data-agent-confirm]').innerText()).includes('确认并继续') &&
        (await page.locator('[data-agent-preview="requestTaskConfirmation"] li').count()) >= 3 &&
        !(await page.locator('[data-agent-task-step="deliver"]').innerText()).includes(
          '完成需验收',
        ) &&
        currentPlanActivity.includes('这一步需要你确认') &&
        (await page.locator('[data-agent-send-mode]').count()) === 0 &&
        (await page
          .locator('[data-agent-composer]')
          .getAttribute('data-agent-delivery-mode')) === 'steer',
    )
    const processTimeline = await page.evaluate(() => ({
      assistantText: document.querySelector(
        '[data-agent-message="assistant"]',
      )?.textContent ?? '',
      assistantColor:
        getComputedStyle(
          document.querySelector('[data-agent-bubble="assistant"]'),
        ).color,
      userColor:
        getComputedStyle(
          document.querySelector('[data-agent-bubble="user"]'),
        ).color,
      messageTimes: document.querySelectorAll('[data-agent-message-time]').length,
      duration:
        document.querySelector('[data-agent-process-duration]')?.textContent ?? '',
      intent:
        document.querySelector('[data-agent-process-intent]')?.textContent ?? '',
      intentStrong: [
        ...document.querySelectorAll('[data-agent-process-intent] span'),
      ].some((node) => Number(getComputedStyle(node).fontWeight) >= 600),
      processLine:
        document.querySelector(
          '[data-agent-process-current] [aria-hidden="true"]',
        )?.textContent ?? '',
      srOnlyBox: (() => {
        const node = [
          ...document.querySelectorAll('[data-agent-process-current] span'),
        ].find((item) => !item.hasAttribute('aria-hidden'))
        if (!node) return null
        const rect = node.getBoundingClientRect()
        return { width: rect.width, height: rect.height }
      })(),
      processCount:
        document
          .querySelector('[data-agent-activity]')
          ?.getAttribute('data-agent-process-history') ?? '0',
      processTop:
        document.querySelector('[data-agent-activity]')?.getBoundingClientRect().top ?? 0,
      resultTop:
        document.querySelector('[data-agent-message="assistant"]')?.getBoundingClientRect()
          .top ?? 0,
      resultDuration:
        document.querySelector('[data-agent-message-duration]')?.textContent ?? '',
      resultDurationBottom:
        document
          .querySelector('[data-agent-message-duration]')
          ?.getBoundingClientRect().bottom ?? 0,
      resultBubbleTop:
        document
          .querySelector('[data-agent-bubble="assistant"]')
          ?.getBoundingClientRect().top ?? 0,
      durationBorderBottom: getComputedStyle(
        document.querySelector('[data-agent-process-duration]'),
      ).borderBottomWidth,
      durationBorderTop: getComputedStyle(
        document.querySelector('[data-agent-process-duration]'),
      ).borderTopWidth,
    }))
    rec(
      g,
      '★★ 真实思考收成一行更新，结果与时间仍留在时间线',
      processTimeline.assistantText.includes('画布与验收记录已经检查完成') &&
        processTimeline.messageTimes >= 1 &&
        processTimeline.durationBorderTop === '0px' &&
        processTimeline.durationBorderBottom === '1px' &&
        processTimeline.resultDurationBottom <= processTimeline.resultBubbleTop + 1 &&
        processTimeline.assistantColor === processTimeline.userColor &&
        processTimeline.intentStrong === true &&
        !processTimeline.intent.includes('**') &&
        /*
        processTimeline.resultDuration.includes('宸插鐞?) &&
        processTimeline.duration.includes('已处理') &&
        processTimeline.intent.includes('我先检查画布和产物') &&
        processTimeline.processLine.includes('再检查四张预览的光线') &&
        !processTimeline.processLine.includes('正在理解') &&
        processTimeline.processCount === '3' &&
        processTimeline.processTop < processTimeline.resultTop &&
        !!processTimeline.srOnlyBox &&
        processTimeline.srOnlyBox.width <= 1 &&
        processTimeline.srOnlyBox.height <= 1 &&
        !`${processTimeline.intent}${processTimeline.processLine}`.includes('node-g769-thumb'),
      JSON.stringify(processTimeline),
    )
        */
        processTimeline.resultDuration.includes('已处理') &&
        processTimeline.duration.includes('已处理') &&
        processTimeline.intent.includes('我先检查画布和产物') &&
        processTimeline.processLine.includes('再检查四张预览的光线、人物和产品结构是否一致') &&
        !processTimeline.processLine.includes('正在理解') &&
        processTimeline.processCount === '3' &&
        processTimeline.processTop < processTimeline.resultTop &&
        !`${processTimeline.intent}${processTimeline.processLine}`.includes('node-g769-thumb'),
      JSON.stringify(processTimeline),
    )
    const userMessage = page.locator('[data-agent-message="user"]').last()
    const userMeta = userMessage.locator('[data-agent-message-meta="user"]')
    const metaBeforeHover = Number(
      await userMeta.evaluate((node) => getComputedStyle(node).opacity),
    )
    const timeInsideBubble = await userMessage
      .locator('[data-agent-bubble="user"] [data-agent-message-time]')
      .count()
    await userMessage.hover()
    await sleep(180)
    const metaAfterHover = Number(
      await userMeta.evaluate((node) => getComputedStyle(node).opacity),
    )
    rec(
      g,
      '★★★★ 时间与复制不在气泡内，悬浮整条消息才显示',
      metaBeforeHover === 0 &&
        timeInsideBubble === 0 &&
        metaAfterHover === 1 &&
        (await userMeta.locator('[data-agent-message-time]').count()) === 1 &&
        (await userMeta.locator('[data-agent-user-copy]').count()) === 1,
      JSON.stringify({ metaBeforeHover, metaAfterHover, timeInsideBubble }),
    )
    await page.screenshot({
      path: `${OUT}/769-agent-message-hover${process.env.SMOKE_DARK === '1' ? '-dark' : ''}.png`,
    })
    const scrollbarIsolation = await page.evaluate(async () => {
      const agentContent = document.querySelector('[data-agent-content]')
      if (!(agentContent instanceof HTMLElement)) {
        return null
      }
      await new Promise((resolve) => setTimeout(resolve, 1200))
      const source = document.createElement('div')
      source.style.cssText =
        'position:fixed;left:-200px;top:0;width:20px;height:40px;overflow:auto;'
      const content = document.createElement('div')
      content.style.height = '400px'
      source.append(content)
      document.body.append(source)
      source.scrollTop = 24
      await new Promise((resolve) => setTimeout(resolve, 50))
      const during = {
        source: source.getAttribute('data-scroll-active'),
        agent: agentContent.getAttribute('data-scroll-active'),
      }
      await new Promise((resolve) => setTimeout(resolve, 1100))
      const after = {
        source: source.getAttribute('data-scroll-active'),
        agent: agentContent.getAttribute('data-scroll-active'),
      }
      source.remove()
      return { during, after }
    })
    rec(
      g,
      '★★ 只有实际滚动的容器激活滚动条，并在停止后渐隐',
      scrollbarIsolation?.during.source === 'true' &&
        scrollbarIsolation?.during.agent !== 'true' &&
        scrollbarIsolation?.after.source === 'false' &&
        scrollbarIsolation?.after.agent !== 'true',
      JSON.stringify(scrollbarIsolation),
    )
    await page.locator('[data-agent-input]').click()
    await page.keyboard.press('End')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('新的草稿内容')
    await sleep(500)
    await page.waitForFunction(
      async () => {
        const response = await fetch('http://127.0.0.1:28765/query', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            table: 'agentSessions',
            filter: { id: 'chat-agent-queue' },
            includePayload: false,
          }),
        })
        const row = (await response.json()).rows?.[0]
        return Array.isArray(row?.pendingAssetIds) && row.pendingAssetIds.length === 0
      },
      null,
      { timeout: 5000 },
    ).catch(() => {})
    const editedDraft = await page.locator('[data-agent-input]').evaluate((editor) => ({
      text: editor.innerText,
      chips: editor.querySelectorAll('[data-token]').length,
    }))
    const editedSession = await sharedRow(page, 'agentSessions', sessionId)
    rec(
      g,
      '★★ 删除输入框图片引用后，待发送图片同步移除',
      editedDraft.text.includes('新的草稿内容') &&
        editedDraft.chips === 0 &&
        (editedSession?.pendingAssetIds?.length ?? -1) === 0,
      JSON.stringify({ editor: editedDraft, pendingAssetIds: editedSession?.pendingAssetIds }),
    )
    await page.locator('[data-agent-close]').click()
    await page.locator('[data-canvas-agent]').waitFor({ state: 'visible', timeout: 5000 })
    await page.locator('[data-canvas-agent]').click()
    await page.locator('[data-agent-input]').waitFor({ state: 'visible', timeout: 5000 })
    await page
      .waitForFunction(
        () =>
          document
            .querySelector('[data-agent-input]')
            ?.textContent?.includes('新的草稿内容'),
        null,
        { timeout: 5000 },
      )
      .catch(() => {})
    const restoredDraft = await page.locator('[data-agent-input]').evaluate((editor) => ({
      text: editor.innerText,
      chips: editor.querySelectorAll('[data-token]').length,
    }))
    rec(
      g,
      '★★ 收起再展开 Agent 后恢复最后输入的文字，不复活已删除的图片',
      restoredDraft.text.includes('新的草稿内容') && restoredDraft.chips === 0,
      JSON.stringify(restoredDraft),
    )
    await page.screenshot({ path: `${OUT}/769-agent-draft-restored.png` })
    await page
      .locator('[data-agent-message="assistant"]')
      .first()
      .waitFor({ state: 'visible', timeout: 10000 })
      .catch(() => {})
    await page
      .locator('[data-agent-activity]')
      .first()
      .waitFor({ state: 'visible', timeout: 10000 })
      .catch(() => {})
    await sleep(300)
    const skillIconShape = await page.evaluate(() => ({
      agentPaths:
        document.querySelector('[data-agent-skill-open] svg')?.querySelectorAll('path').length ?? 0,
      globalPaths:
        document
          .querySelector('[data-sidebar-item="/skills"] svg')
          ?.querySelectorAll('path').length ?? 0,
      selectionButton: document.querySelectorAll('[data-agent-pick-selection]').length,
    }))
    rec(
      g,
      '★★ Agent 与全局技能入口使用同一本打开的书图标，旧的取选区按钮已移除',
      skillIconShape.agentPaths === 3 &&
        skillIconShape.globalPaths === 3 &&
        skillIconShape.selectionButton === 0,
      JSON.stringify(skillIconShape),
    )
    const activityCollapsed = await page.evaluate(() => ({
      visible: Boolean(document.querySelector('[data-agent-activity]')),
      expanded: document
        .querySelector('[data-agent-activity]')
        ?.getAttribute('data-agent-activity-expanded'),
      rows: document.querySelectorAll('[data-agent-activity-list] > *').length,
      text: document.querySelector('[data-agent-activity]')?.textContent ?? '',
      reviewSummary:
        document.querySelector('[data-agent-step-summary="visualReview"]')?.textContent ?? '',
    }))
    rec(
      g,
      '★★ 完成态不在状态条重复已完成步骤，验收只显示摘要',
      activityCollapsed.visible &&
        activityCollapsed.expanded === 'false' &&
        activityCollapsed.rows <= 5 &&
        !activityCollapsed.text.includes('已运行生成') &&
        activityCollapsed.reviewSummary.includes('通过') &&
        activityCollapsed.reviewSummary.includes('没有发现需要修改的问题'),
      JSON.stringify(activityCollapsed),
    )
    await page.screenshot({
      path: `${OUT}/769-agent-activity${process.env.SMOKE_DARK === '1' ? '-dark' : ''}.png`,
    })
    const completedProcess = await page.evaluate(() => ({
      line: document.querySelector('[data-agent-process-current]')?.textContent ?? '',
      expanded:
        document
          .querySelector('[data-agent-activity]')
          ?.getAttribute('data-agent-activity-expanded') ?? '',
      rows: document.querySelectorAll('[data-agent-process-row]').length,
    }))
    await page.locator('[data-agent-activity-toggle]').click()
    await page.locator('[data-agent-process-row]').first().waitFor({
      state: 'visible',
      timeout: 3000,
    })
    const expandedProcess = await page.evaluate(() => ({
      expanded:
        document
          .querySelector('[data-agent-activity]')
          ?.getAttribute('data-agent-activity-expanded') ?? '',
      rows: document.querySelectorAll('[data-agent-process-row]').length,
      text:
        document.querySelector('[data-agent-process-row]')?.textContent ?? '',
      icons: document.querySelectorAll('[data-agent-process-row] svg').length,
      rowsGeometry: [...document.querySelectorAll('[data-agent-process-row]')].map((row) => {
        const rect = row.getBoundingClientRect()
        return { top: rect.top, bottom: rect.bottom, height: rect.height }
      }),
    }))
    rec(
      g,
      '★★ 过程默认收成一行，展开才显示完整历史',
      completedProcess.line.includes('再检查四张预览的光线') &&
        completedProcess.expanded === 'false' &&
        completedProcess.rows === 0 &&
        expandedProcess.expanded === 'true' &&
        expandedProcess.rows >= 1 &&
        expandedProcess.text.includes('先确认现有画布上的生成结果') &&
        expandedProcess.icons === 0 &&
        expandedProcess.rowsGeometry.every(
          (row, index) =>
            row.height > 20 &&
            (index === 0 || expandedProcess.rowsGeometry[index - 1].bottom <= row.top + 1),
        ),
      JSON.stringify({ completedProcess, expandedProcess }),
    )
    await page.locator('[data-sidebar-settings]').click()
    await page.locator('[data-global-settings-tab="agent"]').click()
    await page.locator('[data-agent-settings-tab="basic"]').click()
    await page.locator('[data-agent-settings-basic]').waitFor({ state: 'visible', timeout: 5000 })
    const globalDelivery = await page.evaluate(() => ({
      steer: document
        .querySelector('[data-agent-delivery-mode-option="steer"]')
        ?.getAttribute('aria-pressed'),
      queue: document
        .querySelector('[data-agent-delivery-mode-option="queue"]')
        ?.getAttribute('aria-pressed'),
    }))
    rec(
      g,
      '★★ Agent 面板不再放投递开关，全局设置默认“引导”',
      globalDelivery.steer === 'true' && globalDelivery.queue === 'false',
      JSON.stringify(globalDelivery),
    )
    await page.screenshot({
      path: `${OUT}/769-agent-delivery-setting${process.env.SMOKE_DARK === '1' ? '-dark' : ''}.png`,
    })
    await page.locator('[data-agent-delivery-mode-option="queue"]').click()
    await page.locator('[data-global-settings-close]').click()
    const queueAfterSetting = await page
      .locator('[data-agent-composer]')
      .getAttribute('data-agent-delivery-mode')
    rec(
      g,
      '★★ 全局设置切到“排队”后 Agent 当前会话立即生效',
      queueAfterSetting === 'queue',
      `mode=${queueAfterSetting}`,
    )
    await page.locator('[data-sidebar-settings]').click()
    await page.locator('[data-global-settings-tab="agent"]').click()
    await page.locator('[data-agent-settings-tab="basic"]').click()
    await page.locator('[data-agent-delivery-mode-option="steer"]').click()
    await page.locator('[data-global-settings-close]').click()
    await page.screenshot({ path: `${OUT}/769-agent-task-plan-1440.png` })

    const resizeHandle = page.locator('[data-agent-composer-resize]')
    const resizeHandleBox = await resizeHandle.boundingBox()
    const composerHeightBefore = Number(
      await page
        .locator('[data-agent-composer]')
        .getAttribute('data-agent-composer-height'),
    )
    let composerHeightAfter = composerHeightBefore
    if (resizeHandleBox) {
      await page.mouse.move(
        resizeHandleBox.x + resizeHandleBox.width / 2,
        resizeHandleBox.y + resizeHandleBox.height / 2,
      )
      await page.mouse.down()
      await page.mouse.move(
        resizeHandleBox.x + resizeHandleBox.width / 2,
        resizeHandleBox.y - 48,
        { steps: 6 },
      )
      await page.mouse.up()
      await sleep(120)
      composerHeightAfter = Number(
        await page
          .locator('[data-agent-composer]')
          .getAttribute('data-agent-composer-height'),
      )
    }
    const resizeGeometry = await resizeHandle.evaluate((handle) => {
      const style = getComputedStyle(handle)
      const grip = getComputedStyle(handle, '::after')
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        gripWidth: Number.parseFloat(grip.width),
        gripOpacity: Number(grip.opacity),
      }
    })
    rec(
      g,
      '★★ 输入框拖拽只显示中间把手，不出现整圈白色焦点线',
      composerHeightAfter >= composerHeightBefore + 24 &&
        resizeGeometry.outlineStyle === 'none' &&
        Math.abs(resizeGeometry.gripWidth - 34) <= 1 &&
        resizeGeometry.gripOpacity > 0,
      JSON.stringify({ composerHeightBefore, composerHeightAfter, resizeGeometry }),
    )
    await page.screenshot({
      path: `${OUT}/769-agent-composer-resized${process.env.SMOKE_DARK === '1' ? '-dark' : ''}.png`,
    })
    if (resizeHandleBox) {
      const resizedBox = await resizeHandle.boundingBox()
      if (resizedBox) {
        await page.mouse.move(
          resizedBox.x + resizedBox.width / 2,
          resizedBox.y + resizedBox.height / 2,
        )
        await page.mouse.down()
        await page.mouse.move(
          resizedBox.x + resizedBox.width / 2,
          resizedBox.y + composerHeightAfter - composerHeightBefore + 48,
          { steps: 6 },
        )
        await page.mouse.up()
      }
    }
    await page.setViewportSize({ width: 1024, height: 700 })
    await sleep(300)
    const narrowPlan = await page.evaluate(() => {
      const plan = document
        .querySelector('[data-agent-task-plan="task-plan-g769"]')
        ?.getBoundingClientRect()
      const panel = document.querySelector('[data-agent-panel]')?.getBoundingClientRect()
      const content = document.querySelector('[data-agent-content]')
      const composer = document
        .querySelector('[data-agent-composer]')
        ?.getBoundingClientRect()
      const llmRow = document
        .querySelector('[data-agent-llm-row]')
        ?.getBoundingClientRect()
      const planDock = document.querySelector('[data-agent-task-plan-dock]')
      const planSteps = document.querySelector(
        '[data-agent-task-plan] ol',
      )
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        planFitsWidth:
          !!plan &&
          !!panel &&
          plan.left >= panel.left - 1 &&
          plan.right <= panel.right + 1,
        contentSafe:
          !!content &&
          (content.scrollHeight <= content.clientHeight + 1 ||
            getComputedStyle(content).overflowY === 'auto' ||
            getComputedStyle(content).overflowY === 'scroll'),
        footerFits:
          !!panel &&
          !!composer &&
          !!llmRow &&
          composer.left >= panel.left - 1 &&
          composer.right <= panel.right + 1 &&
          composer.bottom <= panel.bottom + 1 &&
          llmRow.top >= panel.top - 1 &&
          llmRow.bottom <= panel.bottom + 1,
        scrollOwners: {
          content: content ? getComputedStyle(content).overflowY : '',
          planDock: planDock ? getComputedStyle(planDock).overflowY : '',
          planSteps: planSteps ? getComputedStyle(planSteps).overflowY : '',
        },
      }
    })
    rec(
      g,
      '★★ 1024×700 长计划完整显示或进入内容滚动，输入区始终固定在面板内',
      narrowPlan.overflow <= 0 &&
        narrowPlan.planFitsWidth &&
        narrowPlan.contentSafe &&
        narrowPlan.footerFits &&
        narrowPlan.scrollOwners.content === 'auto' &&
        narrowPlan.scrollOwners.planDock === 'visible' &&
        narrowPlan.scrollOwners.planSteps === 'visible',
      JSON.stringify(narrowPlan),
    )
    await page.screenshot({ path: `${OUT}/769-agent-task-plan-1024.png` })
    await page.setViewportSize({ width: 1440, height: 900 })
    await sleep(250)
    const runStepButton = page
      .locator('[data-agent-step="runNode"] [data-agent-step-detail="runNode"]')
      .first()
    const stepHeaderBefore = await runStepButton.evaluate((button) => {
      const children = [...button.querySelectorAll(':scope > span')]
      const icon = children[0]
      const label = children[1]
      const arrow = children.at(-1)
      const summary = document.querySelector(
        '[data-agent-step-summary] p:last-child',
      )
      if (
        !(icon instanceof HTMLElement) ||
        !(label instanceof HTMLElement) ||
        !(arrow instanceof HTMLElement)
      ) {
        return null
      }
      const labelStyle = getComputedStyle(label)
      const summaryStyle = summary ? getComputedStyle(summary) : null
      const labelRect = label.getBoundingClientRect()
      const arrowRect = arrow.getBoundingClientRect()
      return {
        iconSize: icon.getBoundingClientRect().width,
        labelColor: labelStyle.color,
        labelWeight: labelStyle.fontWeight,
        summaryColor: summaryStyle?.color ?? '',
        summaryWeight: summaryStyle?.fontWeight ?? '',
        arrowOpacity: Number(getComputedStyle(arrow).opacity),
        arrowInlineGap: arrowRect.left - labelRect.right,
      }
    })
    const stepIconShapes = await page.evaluate(() =>
      [...document.querySelectorAll('[data-agent-step] [data-agent-step-detail]')]
        .map((button) =>
          [...(button.querySelector('span')?.querySelectorAll('path') ?? [])]
            .map((path) => path.getAttribute('d') ?? '')
            .join('|'),
        )
        .filter(Boolean),
    )
    rec(
      g,
      '不同工作流步骤使用对应的矢量图标',
      stepIconShapes.length >= 2 && new Set(stepIconShapes).size >= 2,
      JSON.stringify({ count: stepIconShapes.length, unique: new Set(stepIconShapes).size }),
    )
    await runStepButton.hover()
    await sleep(160)
    const stepHeaderAfter = await runStepButton.evaluate((button) => {
      const children = [...button.querySelectorAll(':scope > span')]
      const label = children[1]
      const arrow = children.at(-1)
      if (!(label instanceof HTMLElement) || !(arrow instanceof HTMLElement)) return null
      return {
        labelColor: getComputedStyle(label).color,
        arrowOpacity: Number(getComputedStyle(arrow).opacity),
      }
    })
    rec(
      g,
      '步骤标题与下方摘要同层级，箭头贴字并在悬停时出现',
      !!stepHeaderBefore &&
        !!stepHeaderAfter &&
        stepHeaderBefore.iconSize >= 15 &&
        stepHeaderBefore.labelColor === stepHeaderBefore.summaryColor &&
        stepHeaderBefore.labelWeight === stepHeaderBefore.summaryWeight &&
        stepHeaderBefore.arrowOpacity === 0 &&
        stepHeaderBefore.arrowInlineGap <= 8 &&
        stepHeaderAfter.arrowOpacity === 1 &&
        stepHeaderAfter.labelColor !== stepHeaderBefore.labelColor,
      JSON.stringify({ before: stepHeaderBefore, after: stepHeaderAfter }),
    )
    const runStepReveal = page
      .locator('[data-agent-step="runNode"] [data-agent-step-reveal]')
      .first()
    const revealBefore = await runStepReveal.evaluate((node) => {
      const style = getComputedStyle(node)
      return {
        state: node.getAttribute('data-agent-step-reveal'),
        height: node.getBoundingClientRect().height,
        transitionDuration: style.transitionDuration,
      }
    })
    const revealMid = await page.evaluate(async () => {
      const button = document.querySelector('[data-agent-step-detail="runNode"]')
      const reveal = document.querySelector('[data-agent-step="runNode"] [data-agent-step-reveal]')
      if (!(button instanceof HTMLButtonElement) || !(reveal instanceof HTMLElement)) return null
      button.click()
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      )
      return {
        state: reveal.getAttribute('data-agent-step-reveal'),
        height: reveal.getBoundingClientRect().height,
        opacity: Number(getComputedStyle(reveal).opacity),
      }
    })
    await sleep(260)
    const revealAfter = await runStepReveal.evaluate((node) => ({
      state: node.getAttribute('data-agent-step-reveal'),
      height: node.getBoundingClientRect().height,
      opacity: Number(getComputedStyle(node).opacity),
    }))
    rec(
      g,
      '★★ Agent 工具结果展开时按高度和透明度逐渐加载',
      revealBefore.state === 'closed' &&
        revealBefore.height <= 1 &&
        revealBefore.transitionDuration !== '0s' &&
        revealMid.state === 'open' &&
        revealMid.height > 0 &&
        revealMid.height < revealAfter.height &&
        revealAfter.opacity >= 0.99,
      JSON.stringify({ before: revealBefore, mid: revealMid, after: revealAfter }),
    )
    await page.screenshot({ path: `${OUT}/769-agent-step-reveal.png` })
    await page
      .locator(`[data-agent-thumb-open="${thumbHash}"]`)
      .waitFor({ state: 'visible', timeout: 10000 })
    await page.locator(`[data-agent-thumb-open="${thumbHash}"]`).click()
    await page.locator('[data-lightbox]').waitFor({ state: 'visible', timeout: 10000 })
    rec(
      g,
      '★★ Agent 产物缩略图可点击打开灯箱放大',
      (await page.locator('[data-lightbox-shown-hash]').getAttribute('data-lightbox-shown-hash')) ===
        thumbHash,
    )
    await page.locator('[data-lightbox-close]').click()
    await page.locator('[data-lightbox]').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})

    const queueSeed = await sharedRow(page, 'agentSessions', sessionId)
    await sharedPut(page, 'agentSessions', {
      ...queueSeed,
      queuedTurns: [
        {
          id: 'turn-guide',
          text: '把字重调细一点',
          createdAt: now + 2,
          channelId: '',
          model: 'GPT-6 Astra',
          imageModel: 'GPT Image 2',
        },
      ],
      updatedAt: Date.now(),
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'attached', timeout: 20000 })
    await page.locator('[data-canvas-agent]').click()
    await page.locator('[data-agent-preview="requestTaskConfirmation"]').waitFor({
      state: 'visible',
      timeout: 10000,
    })
    await page.locator('[data-agent-queue-item="turn-guide"]').waitFor({
      state: 'visible',
      timeout: 5000,
    })
    await page.locator('[data-agent-queue-more]').click()
    const queueMenuLayering = await page.evaluate(() => {
      const menu = document
        .querySelector('[data-agent-queue-menu]')
        ?.getBoundingClientRect()
      const composer = document
        .querySelector('[data-agent-composer]')
        ?.getBoundingClientRect()
      return {
        menu: Boolean(menu),
        aboveComposer: Boolean(menu && composer && menu.bottom <= composer.top + 1),
      }
    })
    rec(
      g,
      '★★ 排队消息菜单浮在输入区之上，不被输入框遮挡',
      queueMenuLayering.menu && queueMenuLayering.aboveComposer,
      JSON.stringify(queueMenuLayering),
    )
    await page.screenshot({
      path: `${OUT}/769-agent-queue-menu${process.env.SMOKE_DARK === '1' ? '-dark' : ''}.png`,
    })
    await page.locator('[data-agent-queue-edit]').click()
    await page.setViewportSize({ width: 1024, height: 700 })
    await sleep(250)
    const queueEditFits = await page.evaluate(() => {
      const editor = document
        .querySelector('[data-agent-queue-edit-input]')
        ?.getBoundingClientRect()
      const save = document
        .querySelector('[data-agent-queue-edit-save]')
        ?.getBoundingClientRect()
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        editor:
          !!editor &&
          editor.left >= 0 &&
          editor.top >= 0 &&
          editor.right <= innerWidth + 1 &&
          editor.bottom <= innerHeight + 1,
        save:
          !!save &&
          save.left >= 0 &&
          save.top >= 0 &&
          save.right <= innerWidth + 1 &&
          save.bottom <= innerHeight + 1,
      }
    })
    rec(
      g,
      '★ 1024×700 下排队消息编辑浮层完整可见',
      queueEditFits.overflow <= 0 && queueEditFits.editor && queueEditFits.save,
      JSON.stringify(queueEditFits),
    )
    await page.screenshot({
      path: `${OUT}/769-agent-queue-edit${process.env.SMOKE_DARK === '1' ? '-dark' : ''}.png`,
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await sleep(200)
    const queueEditInput = page.locator('[data-agent-queue-edit-input]')
    await queueEditInput.fill('把字重调细，绿色换成蓝色')
    await page.waitForFunction(
      () =>
        document.querySelector('[data-agent-queue-edit-input]')?.value ===
          '把字重调细，绿色换成蓝色' &&
        !(document.querySelector('[data-agent-queue-edit-save]')?.disabled),
      null,
      { timeout: 3000 },
    )
    await page.locator('[data-agent-queue-edit-save]').click()
    await queueEditInput
      .waitFor({ state: 'detached', timeout: 3000 })
      .catch(() => {})
    await page
      .waitForFunction(
        async () => {
          const response = await fetch('http://127.0.0.1:28765/query', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              table: 'agentSessions',
              filter: { id: 'chat-agent-queue' },
              includePayload: false,
            }),
          })
          const row = (await response.json()).rows?.[0]
          return row?.queuedTurns?.[0]?.text === '把字重调细，绿色换成蓝色'
        },
        null,
        { timeout: 5000 },
      )
      .catch(() => {})
    const editedQueue = await sharedRow(page, 'agentSessions', sessionId)
    rec(
      g,
      '★★ 排队消息可就地编辑，顺序与模型设置不变',
      editedQueue?.queuedTurns?.[0]?.id === 'turn-guide' &&
        editedQueue.queuedTurns[0]?.text === '把字重调细，绿色换成蓝色' &&
        editedQueue.queuedTurns[0]?.model === 'GPT-6 Astra',
      `队列=${JSON.stringify(editedQueue?.queuedTurns ?? [])}`,
    )
    await page.locator('[data-agent-queue-steer]').click()
    await page.locator('[data-agent-preview]').waitFor({
      state: 'detached',
      timeout: 10000,
    })
    const guidedQueue = await sharedRow(page, 'agentSessions', sessionId)
    rec(
      g,
      '★★★★ 排队消息点“引导”会立即取消等待动作并交给 Agent',
      guidedQueue?.pendingConfirmation == null &&
        guidedQueue?.queuedTurns?.length === 0 &&
        (await page.locator('[data-agent-preview]').count()) === 0,
      `pending=${guidedQueue?.pendingConfirmation?.name ?? 'none'} queued=${guidedQueue?.queuedTurns?.length ?? 0}`,
    )

    await sharedPut(page, 'runRecords', {
      id: routeRunId,
      projectId,
      nodeId: 'g769-route-node',
      version: 1,
      createdAt: now,
      status: 'succeeded',
      inputs: [],
      params: { model: 'GPT Logical', prompt: '路由尝试记录' },
      outputHashes: [],
      fingerprint: 'g769-route-fingerprint',
      taskId: 'g769-route-task',
      durationMs: 1200,
      sentChannelId: 'relay',
      sentModel: 'gpt-upstream',
      credentialGroupId: 'backup',
      routePlanId: 'plan-g769',
      routeAttempts: [
        {
          attempt: 1,
          channelId: 'relay',
          credentialGroupId: 'primary',
          requestedModel: 'GPT Logical',
          sentModel: 'gpt-upstream',
          status: 'failed',
          startedAt: now,
          finishedAt: now + 300,
          durationMs: 300,
          errorKind: 'http',
          httpStatus: 403,
          sendPhase: 'rejected',
          errorText: 'HTTP 403',
        },
        {
          attempt: 2,
          channelId: 'relay',
          credentialGroupId: 'backup',
          requestedModel: 'GPT Logical',
          sentModel: 'gpt-upstream',
          status: 'succeeded',
          startedAt: now + 400,
          finishedAt: now + 1200,
          durationMs: 800,
          sendPhase: 'accepted',
        },
      ],
    })
    await page.locator('[data-canvas-log]').click()
    await page.locator('[data-log-route-attempts="2"]').waitFor({ state: 'visible', timeout: 10000 })
    const routeCap = page.locator('[data-log-route-attempts="2"]')
    rec(
      g,
      '★★ 日志显示路由次数，并保留每次分组与失败原因',
      (await routeCap.innerText()).includes('路由 2 次') &&
        (await routeCap.getAttribute('title'))?.includes('primary') &&
        (await routeCap.getAttribute('title'))?.includes('HTTP 403') &&
        (await routeCap.getAttribute('title'))?.includes('backup'),
    )
    await page.screenshot({ path: `${OUT}/769-route-attempts.png` })
    await page.keyboard.press('Escape')

    const continuationSeed = await sharedRow(page, 'agentSessions', sessionId)
    await sharedPut(page, 'agentSessions', {
      ...continuationSeed,
      pendingConfirmation: undefined,
      activeTurnId: undefined,
      continuation: {
        reason: 'max_steps',
        maxSteps: 8,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page
      .locator('[data-canvas-hydrated="true"]')
      .waitFor({ state: 'attached', timeout: 20000 })
    await page.locator('[data-canvas-agent]').click()
    await page
      .locator('[data-agent-continuation]')
      .waitFor({ state: 'visible', timeout: 10000 })
    rec(
      g,
      '★★ 轮数预算用尽后成为可继续检查点，重载仍显示继续任务',
      (await page.locator('[data-agent-status]').getAttribute('data-agent-status')) === 'paused' &&
        (await page.locator('[data-agent-continue]').isVisible()),
    )
    await page.screenshot({ path: `${OUT}/769-agent-continuation.png` })

    await page.goto(`${BASE}/settings`, { waitUntil: 'domcontentloaded' })
    await page
      .locator('[data-settings-global-route]')
      .waitFor({ state: 'visible', timeout: 15000 })
    await page
      .locator('[data-channel-item]')
      .first()
      .waitFor({ state: 'visible', timeout: 15000 })
    await page.locator('[data-routing-scope-toggle]').click()
    await page.locator('[data-routing-scope]').waitFor({ state: 'visible', timeout: 5000 })
    const routingUi = await page.evaluate(() => {
      const panel = document.querySelector('[data-routing-scope]')?.getBoundingClientRect()
      const channels = [
        ...document.querySelectorAll('[data-routing-channel]'),
      ]
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        panelFits:
          !!panel &&
          panel.left >= 0 &&
          panel.right <= innerWidth + 1,
        channelCount: channels.length,
        activeChannels: channels.filter((channel) =>
          ['true', 'mixed'].includes(
            channel.getAttribute('data-routing-channel-checked') ?? '',
          ),
        ).length,
        groupCount: channels.reduce(
          (sum, channel) =>
            sum + Number(channel.getAttribute('data-routing-channel-groups-count') ?? 0),
          0,
        ),
        visibleGroups: document.querySelectorAll('[data-routing-candidate]').length,
      }
    })
    rec(
      g,
      '★★ 路由范围先按渠道折叠，不把同渠道的所有 Key 分组平铺',
      routingUi.overflow <= 0 &&
        routingUi.panelFits &&
        routingUi.channelCount > 0 &&
        routingUi.activeChannels === routingUi.channelCount &&
        routingUi.groupCount >= routingUi.channelCount &&
        routingUi.visibleGroups === 0,
      JSON.stringify(routingUi),
    )
    await page.locator('[data-routing-channel-expand]').first().click()
    await page.locator('[data-routing-candidate]').first().waitFor({
      state: 'visible',
      timeout: 5000,
    })
    const expandedRoutingGroups = await page.evaluate(() => {
      const candidates = [...document.querySelectorAll('[data-routing-candidate]')]
      return {
        candidateCount: candidates.length,
        checkedCount: candidates.filter(
          (candidate) =>
            candidate.getAttribute('data-routing-candidate-checked') === 'true',
        ).length,
        stoppedShown: candidates.some((candidate) =>
          candidate.textContent?.includes('已停用'),
        ),
      }
    })
    rec(
      g,
      '★ 展开单个渠道后只显示该渠道的分组，选中态与停用过滤保持正确',
      expandedRoutingGroups.candidateCount > 0 &&
        expandedRoutingGroups.checkedCount === expandedRoutingGroups.candidateCount &&
        expandedRoutingGroups.stoppedShown === false,
      JSON.stringify(expandedRoutingGroups),
    )
    await page.screenshot({ path: `${OUT}/769-routing-scope.png` })

    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  } finally {
    if (priorDeliveryRow) {
      await sharedPut(page, 'presets', priorDeliveryRow).catch(() => {})
    } else {
      await sharedDelete(page, 'presets', 'agent:delivery').catch(() => {})
    }
    await sharedDelete(page, 'agentSessions', sessionId).catch(() => {})
    await sharedDelete(page, 'agentJobs', 'g769-job-1').catch(() => {})
    await sharedDelete(page, 'agentJobs', 'g769-job-2').catch(() => {})
    await sharedDelete(page, 'agentEvents', 'g769-event-1').catch(() => {})
    await sharedDelete(page, 'agentEvents', 'g769-event-2').catch(() => {})
    await sharedDelete(page, 'runRecords', routeRunId).catch(() => {})
    await sharedDelete(page, 'nodes', thumbNodeId).catch(() => {})
    await sharedDelete(page, 'assets', thumbHash).catch(() => {})
    await sharedDelete(page, 'projects', projectId).catch(() => {})
    await ctx.close()
  }
}

/**
 * G798 确认卡与引导冲突恢复。
 *
 * 旧版曾允许一个会话同时存在 `pendingConfirmation` 与 `pendingSteers`：
 * 界面既显示“等你确认”，又说“1 条引导将在下一步生效”，两边都不会继续。
 * 这里用真实会话行验证：打开面板即修复，确认卡消失，引导转成可手动继续的排队项。
 */
async function g798(browser) {
  const g = 'G798 Agent 确认与引导冲突恢复'
  const compact = process.env.SMOKE_VIEWPORT === '1024'
  const viewport = compact ? { width: 1024, height: 700 } : { width: 1440, height: 900 }
  const theme = process.env.SMOKE_DARK === '1' ? 'dark' : 'light'
  const variant = `${theme}-${viewport.width}`
  const ctx = await newCtx(browser, { viewport })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error).slice(0, 200)))
  const projectId = `p-agent-confirm-steer-${variant}`
  const sessionId = `chat-agent-confirm-steer-${variant}`
  const now = Date.now()

  try {
    await page.goto(`${BASE}/projects`, { waitUntil: 'domcontentloaded' })
    await sharedPut(page, 'projects', {
      id: projectId,
      name: 'Agent 冲突恢复验证',
      workbench: 'canvas',
      createdAt: now,
      updatedAt: now,
    })
    await sharedPut(page, 'agentSessions', {
      id: sessionId,
      projectId,
      title: '确认与引导冲突',
      channelId: '',
      model: 'GPT-6 Astra',
      messages: [
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'call-confirm-steer', name: 'proposeTaskPlan', args: '{}' }],
        },
      ],
      queuedTurns: [],
      pendingSteers: [{ id: 'steer-recover', text: '我要粗野风', createdAt: now }],
      pendingConfirmation: {
        callId: 'call-confirm-steer',
        name: 'proposeTaskPlan',
        args: {},
      },
      createdAt: now,
      updatedAt: now,
    })

    await page.goto(`${BASE}/canvas/${projectId}`, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'attached', timeout: 20000 })
    await page.locator('[data-canvas-agent]').click()
    await page.locator('[data-agent-panel]').waitFor({ state: 'visible', timeout: 10000 })
    await page.locator('[data-agent-queue]').waitFor({ state: 'visible', timeout: 10000 })

    const repaired = await sharedRow(page, 'agentSessions', sessionId)
    rec(
      g,
      '★★ 打开面板后旧冲突被修复：确认卡与引导不再并存',
      repaired?.pendingConfirmation == null &&
        repaired?.pendingSteers?.length === 0 &&
        repaired?.queuedTurns?.length === 1 &&
        repaired.queuedTurns[0]?.text === '我要粗野风',
      `confirm=${repaired?.pendingConfirmation ? 'yes' : 'no'} steers=${repaired?.pendingSteers?.length ?? 0} queue=${repaired?.queuedTurns?.length ?? 0}`,
    )
    await page
      .waitForFunction(
        () =>
          document.querySelectorAll('[data-agent-confirm]').length === 0 &&
          document.querySelectorAll('[data-agent-steer-pending]').length === 0 &&
          document
            .querySelector('[data-agent-queue]')
            ?.getAttribute('data-agent-queue-count') === '1',
        null,
        { timeout: 5000 },
      )
      .catch(() => {})
    const repairedUi = {
      steerPending: await page.locator('[data-agent-steer-pending]').count(),
      confirm: await page.locator('[data-agent-confirm]').count(),
      queueCount: await page
        .locator('[data-agent-queue]')
        .getAttribute('data-agent-queue-count')
        .catch(() => null),
      queueVisible: await page
        .locator('[data-agent-queue]')
        .isVisible()
        .catch(() => false),
      status: await page
        .locator('[data-agent-status]')
        .getAttribute('data-agent-status')
        .catch(() => null),
      confirmText: await page
        .locator('[data-agent-confirm]')
        .innerText()
        .catch(() => ''),
    }
    rec(
      g,
      '★★ 原引导保留成可手动继续的排队消息',
      repairedUi.steerPending === 0 &&
        repairedUi.confirm === 0 &&
        repairedUi.queueCount === '1',
      JSON.stringify(repairedUi),
    )
    await page.screenshot({
      path: `${OUT}/798-agent-confirm-steer-${theme}-${viewport.width}.png`,
    })
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  } finally {
    await sharedDelete(page, 'agentSessions', sessionId).catch(() => {})
    await sharedDelete(page, 'projects', projectId).catch(() => {})
    await ctx.close()
  }
}

/**
 * G800 自动生成不能代点计划确认。
 *
 * 自动模式可以连续执行已授权步骤，但 `proposeTaskPlan` 与步骤结果验收
 * 都必须保留给用户。
 */
async function g800(browser) {
  const g = 'G800 自动生成保留计划确认'
  const compact = process.env.SMOKE_VIEWPORT === '1024'
  const viewport = compact ? { width: 1024, height: 700 } : { width: 1440, height: 900 }
  const theme = process.env.SMOKE_DARK === '1' ? 'dark' : 'light'
  const variant = `${theme}-${viewport.width}`
  const ctx = await newCtx(browser, { viewport })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(String(error).slice(0, 200)))
  const projectId = `p-agent-auto-plan-${variant}`
  const sessionId = `chat-agent-auto-plan-${variant}`
  const callId = `call-auto-plan-${variant}`
  const now = Date.now()

  try {
    await page.goto(`${BASE}/projects`, { waitUntil: 'domcontentloaded' })
    await sharedPut(page, 'projects', {
      id: projectId,
      name: '自动生成计划确认验证',
      workbench: 'canvas',
      createdAt: now,
      updatedAt: now,
    })
    await sharedPut(page, 'agentSessions', {
      id: sessionId,
      projectId,
      title: '自动生成计划确认',
      channelId: '',
      model: 'GPT-6 Astra',
      messages: [
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: callId, name: 'proposeTaskPlan', args: '{}' }],
        },
      ],
      queuedTurns: [],
      pendingSteers: [],
      pendingConfirmation: {
        callId,
        name: 'proposeTaskPlan',
        args: {
          title: '品牌视觉执行计划',
          summary: '先生成基准图，再扩展物料。',
          steps: [
            { id: 'base', title: '生成品牌基准图', requiresConfirmation: true },
            { id: 'extend', title: '扩展品牌物料', requiresConfirmation: true },
          ],
        },
      },
      createdAt: now,
      updatedAt: now,
    })

    await page.goto(`${BASE}/canvas/${projectId}`, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'attached', timeout: 20000 })
    await page.locator('[data-canvas-agent]').click()
    await page.locator('[data-agent-preview="proposeTaskPlan"]').waitFor({
      state: 'visible',
      timeout: 10000,
    })
    await page.locator('[data-param-chip="agent-autorun"]').click()
    const autoOption = page
      .locator('[data-param-popup="agent-autorun"] button', { hasText: '自动生成' })
    const autoHint = await autoOption.innerText()
    await page.screenshot({
      path: `${OUT}/800-agent-auto-menu-before-${variant}.png`,
    })
    rec(
      g,
      '自动生成菜单明确计划仍需用户确认',
      autoHint.includes('计划需你确认') &&
        autoHint.includes('自动执行') &&
        autoHint.includes('扣费'),
      autoHint,
    )
    await autoOption.click()
    await page.waitForTimeout(500)

    const row = await sharedRow(page, 'agentSessions', sessionId)
    const result = {
      autoRun: row?.autoRun === true,
      pendingCall: row?.pendingConfirmation?.callId ?? null,
      preview: await page.locator('[data-agent-preview="proposeTaskPlan"]').count(),
      confirm: await page.locator('[data-agent-confirm]').count(),
    }
    rec(
      g,
      '★★ 切到自动生成后，计划确认仍然保留给用户',
      result.autoRun &&
        result.pendingCall === callId &&
        result.preview === 1 &&
        result.confirm === 1,
      JSON.stringify(result),
    )
    await page.screenshot({
      path: `${OUT}/800-agent-plan-auto-${variant}.png`,
    })

    const planRow = await sharedRow(page, 'agentSessions', sessionId)
    const reviewCallId = `call-auto-review-${variant}`
    const reviewedAt = Date.now()
    await sharedPut(page, 'agentSessions', {
      ...planRow,
      autoRun: false,
      pendingConfirmation: {
        callId: reviewCallId,
        name: 'requestTaskConfirmation',
        args: {
          stepId: 'base',
          purpose: 'review',
          question: '基准图是否满意？',
          detail: '确认后会继续扩展物料。',
        },
      },
      taskPlan: {
        id: `task-plan-auto-review-${variant}`,
        title: '品牌视觉执行计划',
        steps: [
          {
            id: 'base',
            title: '生成品牌基准图',
            status: 'in_progress',
            requiresConfirmation: true,
            resultsReadyAt: reviewedAt,
          },
          {
            id: 'extend',
            title: '扩展品牌物料',
            status: 'pending',
            requiresConfirmation: true,
          },
        ],
        currentStepId: 'base',
        createdAt: reviewedAt,
        updatedAt: reviewedAt,
      },
      messages: [
        {
          role: 'assistant',
          content: '',
          toolCalls: [
            {
              id: reviewCallId,
              name: 'requestTaskConfirmation',
              args: JSON.stringify({
                stepId: 'base',
                purpose: 'review',
                question: '基准图是否满意？',
              }),
            },
          ],
        },
      ],
      updatedAt: Date.now(),
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'attached', timeout: 20000 })
    await page.locator('[data-canvas-agent]').click()
    await page
      .locator('[data-agent-preview="requestTaskConfirmation"]')
      .waitFor({ state: 'visible', timeout: 10000 })
    await page.locator('[data-param-chip="agent-autorun"]').click()
    await page
      .locator('[data-param-popup="agent-autorun"] button', { hasText: '自动生成' })
      .click()
    await page
      .locator('[data-agent-preview="requestTaskConfirmation"]')
      .waitFor({ state: 'detached', timeout: 10000 })
      .catch(() => {})
    let reviewRow = null
    let reviewStep = null
    for (let i = 0; i < 30; i += 1) {
      reviewRow = await sharedRow(page, 'agentSessions', sessionId)
      reviewStep = reviewRow?.taskPlan?.steps?.find(
        (step) => step.id === 'base',
      )
      if (typeof reviewStep?.reviewApprovedAt === 'number') break
      await sleep(200)
    }
    rec(
      g,
      '★★ 自动模式不会代点生成结果 review',
      reviewRow?.autoRun === true &&
        reviewRow?.pendingConfirmation?.callId === reviewCallId &&
        reviewStep?.reviewApprovedAt == null,
      `auto=${reviewRow?.autoRun ?? false} pending=${reviewRow?.pendingConfirmation?.name ?? 'none'} approved=${reviewStep?.reviewApprovedAt ?? 'none'}`,
    )
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  } finally {
    await sharedDelete(page, 'agentSessions', sessionId).catch(() => {})
    await sharedDelete(page, 'projects', projectId).catch(() => {})
    await ctx.close()
  }
}

/**
 * G865：AgentHost 脱离画布路由仍存活。
 *
 * 这条必须走真实导航，不能用“卸载后 Promise 仍完成”代替：
 * 它要证明同一 AgentPanel DOM、确认卡和队列跨 `/settings`、A/B 项目切换仍存在，
 * 且只有 active project 能写 shell slot。队列恢复再用持久
 * `activeTurnId` 证明 queue pump 真的启动，而不只是 UI 里还挂着一行。
 */
async function g865(browser) {
  const g = 'G865 AgentHost 常驻生命周期'
  const ctx = await newCtx(browser, {
    viewport: { width: 1440, height: 900 },
  })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (error) =>
    pageErrors.push(String(error).slice(0, 200)))
  const stamp = Date.now().toString(36)
  const projectA = `smoke_g865_a_${stamp}`
  const projectB = `smoke_g865_b_${stamp}`
  let projectC = ''
  let projectD = ''
  let projectE = ''
  let projectF = ''
  let projectG = ''
  let projectH = ''
  let sessionCId = ''
  const sessionId = `chat_smoke_g865_${stamp}`
  const queueId = `queue_smoke_g865_${stamp}`
  const callId = `call_smoke_g865_${stamp}`
  let channelSnapshot = []

  try {
    await page.goto(BASE, { waitUntil: 'domcontentloaded' })
    await page.evaluate(() => {
      localStorage.removeItem('qinghua.canvas.agentShell.v2')
      localStorage.removeItem('qinghua.canvas.agentDock.v1')
    })
    channelSnapshot = await sharedRows(page, 'channels')
    let mock = channelSnapshot.find((row) => row.id === 'ch_smoke_mock')
    if (!mock) {
      await configureMockChannel(page, { isolate: true })
      channelSnapshot = await sharedRows(page, 'channels')
      mock = channelSnapshot.find((row) => row.id === 'ch_smoke_mock')
    }
    rec(g, '测试渠道可用', Boolean(mock?.modelMap?.['GPT-6 Astra']))
    for (const row of channelSnapshot) {
      const enabled = row.id === 'ch_smoke_mock'
      if (row.enabled === enabled) continue
      await sharedPut(page, 'channels', { ...row, enabled })
    }

    const now = Date.now()
    await sharedPut(page, 'agentSessions', {
      id: sessionId,
      projectId: projectA,
      title: 'Host lifecycle',
      channelId: 'ch_smoke_mock',
      model: 'GPT-6 Astra',
      imageModel: 'GPT Image 2',
      queuedTurns: [{
        id: queueId,
        text: '继续生成第二张',
        createdAt: now,
        channelId: 'ch_smoke_mock',
        model: 'GPT-6 Astra',
        imageModel: 'GPT Image 2',
      }],
      pendingSteers: [],
      pendingConfirmation: {
        callId,
        name: 'runNode',
        args: { nodeIds: ['missing-node'] },
      },
      allowedToolNames: ['runNode'],
      messageRevision: 1,
      createdAt: now,
      updatedAt: now,
    })
    await sharedPut(page, 'agentMessages', {
      id: `${sessionId}::message::000000`,
      sessionId,
      projectId: projectA,
      sequence: 0,
      createdAt: now,
      updatedAt: now,
      message: {
        role: 'user',
        content: '生成一张测试图',
        createdAt: now,
      },
    })
    await sharedPut(page, 'agentMessages', {
      id: `${sessionId}::message::000001`,
      sessionId,
      projectId: projectA,
      sequence: 1,
      createdAt: now + 1,
      updatedAt: now + 1,
      message: {
        role: 'assistant',
        content: '',
        createdAt: now + 1,
        toolCalls: [{
          id: callId,
          name: 'runNode',
          args: JSON.stringify({ nodeIds: ['missing-node'] }),
        }],
      },
    })

    await page.goto(`${BASE}/canvas/${projectA}`, {
      waitUntil: 'domcontentloaded',
    })
    await page.locator('[data-canvas-surface]').waitFor({
      state: 'visible',
      timeout: 30_000,
    })
    await page.locator('[data-canvas-agent]').click()
    await page
      .locator('[data-agent-session-count="1"]')
      .waitFor({ state: 'attached', timeout: 20_000 })
    await page.locator('[data-agent-confirm]').waitFor({
      state: 'visible',
      timeout: 10_000,
    })
    const panel = page.locator('[data-agent-floating-panel]')
    await panel.evaluate((node) => {
      node.setAttribute('data-instance-probe', 'g865-a')
    })
    const before = await page.evaluate(() => ({
      hosts: [...document.querySelectorAll('[data-agent-host-record]')]
        .map((node) => [
          node.getAttribute('data-agent-host-record'),
          node.getAttribute('data-agent-host-active'),
        ]),
      queue: document
        .querySelector('[data-agent-queue]')
        ?.getAttribute('data-agent-queue-count'),
      owner: document
        .querySelector('[data-agent-shell-slot]')
        ?.getAttribute('data-agent-shell-owner'),
      slotWidth: document
        .querySelector('[data-agent-shell-slot]')
        ?.getBoundingClientRect().width,
    }))
    rec(
      g,
      '★★ 活动画布有唯一 host，确认卡与队列可见，slot 由 A 持有',
      before.hosts.length === 1 &&
        before.hosts[0][1] === 'true' &&
        before.queue === '1' &&
        before.owner === `canvas-agent:${projectA}` &&
        before.slotWidth >= 400,
      JSON.stringify(before),
    )

    await page.evaluate(() => {
      history.pushState({}, '', '/settings')
      dispatchEvent(new PopStateEvent('popstate'))
    })
    await page.waitForTimeout(700)
    const left = await page.evaluate(() => {
      const probe = document.querySelector('[data-instance-probe="g865-a"]')
      const slot = document.querySelector('[data-agent-shell-slot]')
      return {
        probeExists: Boolean(probe),
        panelHidden: probe?.hasAttribute('hidden') ?? false,
        active: document
          .querySelector('[data-agent-host-record]')
          ?.getAttribute('data-agent-host-active'),
        owner: slot?.getAttribute('data-agent-shell-owner'),
        slotWidth: slot?.getBoundingClientRect().width,
      }
    })
    rec(
      g,
      '★★ 离开画布到设置后 AgentPanel 同一 DOM 仍挂载，只隐藏并释放 slot',
      left.probeExists &&
        left.panelHidden &&
        left.active === 'false' &&
        left.owner === null &&
        left.slotWidth === 0,
      JSON.stringify(left),
    )

    await page.evaluate((path) => {
      history.pushState({}, '', path)
      dispatchEvent(new PopStateEvent('popstate'))
    }, `/canvas/${projectB}`)
    await page.locator('[data-canvas-surface]').waitFor({
      state: 'visible',
      timeout: 20_000,
    })
    await page.waitForTimeout(500)
    const switched = await page.evaluate(() => {
      const slot = document.querySelector('[data-agent-shell-slot]')
      return {
        hosts: [...document.querySelectorAll('[data-agent-host-record]')]
          .map((node) => [
            node.getAttribute('data-agent-host-record'),
            node.getAttribute('data-agent-host-active'),
          ]),
        probeExists: Boolean(
          document.querySelector('[data-instance-probe="g865-a"]'),
        ),
        owner: slot?.getAttribute('data-agent-shell-owner'),
        slotWidth: slot?.getBoundingClientRect().width,
      }
    })
    rec(
      g,
      '★★ 切到 B 项目不卸载 A；B 未打开 Agent 时 slot 宽 0 且只由 B owner',
      switched.hosts.length === 2 &&
        switched.hosts.some(
          ([id, active]) =>
            id === `canvas-agent:${projectA}` && active === 'false',
        ) &&
        switched.hosts.some(
          ([id, active]) =>
            id === `canvas-agent:${projectB}` && active === 'true',
        ) &&
        switched.probeExists &&
        switched.owner === `canvas-agent:${projectB}` &&
        switched.slotWidth === 0,
      JSON.stringify(switched),
    )

    await page.evaluate((path) => {
      history.pushState({}, '', path)
      dispatchEvent(new PopStateEvent('popstate'))
    }, `/canvas/${projectA}`)
    await page.locator('[data-canvas-surface]').waitFor({
      state: 'visible',
      timeout: 20_000,
    })
    await page.waitForTimeout(700)
    const returned = await page.evaluate(() => {
      const probe = document.querySelector('[data-instance-probe="g865-a"]')
      const slot = document.querySelector('[data-agent-shell-slot]')
      return {
        probeExists: Boolean(probe),
        panelHidden: probe?.hasAttribute('hidden') ?? false,
        confirm: Boolean(document.querySelector('[data-agent-confirm]')),
        queue: document
          .querySelector('[data-agent-queue]')
          ?.getAttribute('data-agent-queue-count'),
        panelId: probe?.getAttribute('id'),
        owner: slot?.getAttribute('data-agent-shell-owner'),
        slotWidth: slot?.getBoundingClientRect().width,
      }
    })
    rec(
      g,
      '★★ 回 A 恢复同一实例、确认卡与队列，panel id 按项目隔离',
      returned.probeExists &&
        !returned.panelHidden &&
        returned.confirm &&
        returned.queue === '1' &&
        returned.panelId ===
          `canvas-agent-panel-${projectA}` &&
        returned.owner === `canvas-agent:${projectA}` &&
        returned.slotWidth >= 400,
      JSON.stringify(returned),
    )

    await page.evaluate(() => {
      history.pushState({}, '', '/settings')
      dispatchEvent(new PopStateEvent('popstate'))
    })
    await page.setViewportSize({ width: 1024, height: 700 })
    await page.evaluate((path) => {
      history.pushState({}, '', path)
      dispatchEvent(new PopStateEvent('popstate'))
    }, `/canvas/${projectA}`)
    await page.locator('[data-canvas-surface]').waitFor({
      state: 'visible',
      timeout: 20_000,
    })
    await page.waitForTimeout(700)
    const reactivated = await page.evaluate(() => {
      const surface = document
        .querySelector('[data-canvas-surface]')
        ?.getBoundingClientRect()
      const orb = document
        .querySelector('[data-canvas-agent]')
        ?.getBoundingClientRect()
      const panel = document
        .querySelector('[data-agent-shell-panel][data-agent-host-active="true"]')
        ?.getBoundingClientRect()
      return {
        surface: surface
          ? { left: surface.left, top: surface.top, right: surface.right, bottom: surface.bottom }
          : null,
        orb: orb
          ? { left: orb.left, top: orb.top, right: orb.right, bottom: orb.bottom }
          : null,
        panel: panel
          ? { left: panel.left, right: panel.right, width: panel.width }
          : null,
        viewportWidth: window.innerWidth,
      }
    })
    rec(
      g,
      '★★ 1440 离开画布、1024 返回后固定开关及面板仍在当前视口',
      Boolean(reactivated.surface) &&
        Boolean(reactivated.orb) &&
        Boolean(reactivated.panel) &&
        reactivated.orb.left >= reactivated.surface.left - 1 &&
        reactivated.orb.right <= reactivated.surface.right + 1 &&
        reactivated.orb.top >= reactivated.surface.top - 1 &&
        reactivated.orb.bottom <= reactivated.surface.bottom + 1 &&
        reactivated.panel.left >= 0 &&
        reactivated.panel.right <= reactivated.viewportWidth + 1 &&
        reactivated.panel.width >= 320,
      JSON.stringify(reactivated),
    )
    await page.screenshot({
      path: `${OUT}/agent-host-865-reactivated-1024.png`,
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.waitForTimeout(500)

    await page.locator('[data-agent-cancel]').click()
    await page.waitForTimeout(700)
    await page.locator('[data-agent-queue-resume]').click()
    let activeTurnId = ''
    for (let i = 0; i < 40; i += 1) {
      const row = await sharedRow(page, 'agentSessions', sessionId)
      activeTurnId = String(row?.activeTurnId ?? '')
      if (activeTurnId === queueId) break
      await sleep(250)
    }
    rec(
      g,
      '★★ 取消后 queue pump 从常驻实例继续领取原队首',
      activeTurnId === queueId,
      `activeTurnId=${activeTurnId || 'none'} queue=${queueId}`,
    )

    projectC = await page.evaluate(async () => {
      const { createWebPlatform } =
        await import('/src/platform/web/index.ts')
      const { createProjectRepository } =
        await import('/src/state/project/repository.ts')
      const repo = createProjectRepository(createWebPlatform().storage)
      const created = await repo.create({ name: 'G865 当前画布删除' })
      return created.id
    })
    sessionCId = `chat_smoke_g865_c_${stamp}`
    const sessionCNow = Date.now()
    await sharedPut(page, 'agentSessions', {
      id: sessionCId,
      projectId: projectC,
      title: '删除失败后继续执行',
      channelId: 'ch_smoke_mock',
      model: 'GPT-6 Astra',
      imageModel: 'GPT Image 2',
      queuedTurns: [],
      pendingSteers: [],
      messageRevision: 0,
      createdAt: sessionCNow,
      updatedAt: sessionCNow,
    })
    await page.goto(`${BASE}/canvas/${projectC}`, {
      waitUntil: 'domcontentloaded',
    })
    await page.locator('[data-canvas-surface]').waitFor({
      state: 'visible',
      timeout: 20_000,
    })
    await page.locator('[data-canvas-agent]').click()
    const projectCPanel = page.locator(
      '[data-agent-shell-panel][data-agent-host-active="true"]',
    )
    await projectCPanel.waitFor({
      state: 'visible',
      timeout: 20_000,
    })
    await projectCPanel.evaluate((node) => {
      node.setAttribute('data-instance-probe', 'g865-c')
    })
    await projectCPanel
      .locator('[data-agent-session-count="1"]')
      .waitFor({ state: 'attached', timeout: 20_000 })
    await ensureSidebarOpen(page)
    const currentRow = page.locator(
      `[data-project-tree-item="${projectC}"]`,
    )
    await currentRow.waitFor({ state: 'visible', timeout: 20_000 })
    const moduleUrls = await page.evaluate(() => {
      const resources = performance
        .getEntriesByType('resource')
        .map((entry) => entry.name)
      const find = (segment) =>
        resources.find((name) => name.includes(segment))
      return {
        registry: find('/src/app/ProjectRuntimeRegistry.ts'),
        handoff: find('/src/features/canvas/agentHandoff.ts'),
        skill: find('/src/features/canvas/agentSkillHandoff.ts'),
        storeCache: find(
          '/src/state/workbenches/canvas/storeCache.ts',
        ),
      }
    })
    const registryUrl = moduleUrls.registry
    await page.evaluate(async ({ id, url }) => {
      const { registerProjectRuntime } = await import(url)
      let disposeAttempts = 0
      let releaseFailure
      const failureGate = new Promise((resolve) => {
        releaseFailure = resolve
      })
      window.__g865ReleaseDeleteFailure = () => releaseFailure?.()
      registerProjectRuntime({
        projectId: id,
        key: 'forced-delete-failure',
        beginDispose: () => {
          disposeAttempts += 1
          const shouldFail = disposeAttempts === 1
          return {
            waitForIdle: async () => {
              if (!shouldFail) return
              await failureGate
              throw new Error('forced delete failure')
            },
            whenIdle: async () => undefined,
            canReopen: () => true,
            reopenIfIdle: () => true,
            canFinalize: () => true,
            finalize: () => true,
          }
        },
      })
    }, { id: projectC, url: registryUrl })
    await currentRow
      .locator('button[aria-label="更多"]')
      .click({ force: true })
    await page
      .locator('[data-project-menu] [role="menuitem"]')
      .filter({ hasText: '删除' })
      .click()
    await page.getByRole('button', { name: '确认删除' }).click()
    const treeBusy = page.locator(
      '[data-project-tree-confirm-delete]',
    )
    await treeBusy.waitFor({ state: 'visible', timeout: 10_000 })
    await page.waitForFunction(() => {
      const button = document.querySelector(
        '[data-project-tree-confirm-delete]',
      )
      return Boolean(
        button &&
        button.disabled &&
        button.textContent?.includes('收尾中'),
      )
    })
    const treeBusyGeometry = await treeBusy.evaluate((button) => {
      const dialog = button.closest('[role="alertdialog"]')
      const rect = button.getBoundingClientRect()
      const dialogRect = dialog?.getBoundingClientRect()
      const style = getComputedStyle(button)
      return {
        disabled: button.disabled,
        text: button.textContent?.trim(),
        opacity: style.opacity,
        color: style.color,
        width: rect.width,
        height: rect.height,
        dialogWidth: dialogRect?.width ?? 0,
        overflow:
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      }
    })
    rec(
      g,
      '★★ 项目树删除收尾期间确认按钮禁用且文案可见',
      treeBusyGeometry.disabled &&
        treeBusyGeometry.text === '收尾中…' &&
        treeBusyGeometry.opacity === '1' &&
        treeBusyGeometry.width > 0 &&
        treeBusyGeometry.dialogWidth > 0 &&
        !treeBusyGeometry.overflow,
      JSON.stringify(treeBusyGeometry),
    )
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'light') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.waitForTimeout(250)
    await page.screenshot({
      path: `${OUT}/agent-host-865-project-tree-busy-1440-light.png`,
    })
    await page.setViewportSize({ width: 1024, height: 700 })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'dark') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.waitForTimeout(350)
    await page.screenshot({
      path: `${OUT}/agent-host-865-project-tree-busy-1024-dark.png`,
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'light') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.waitForTimeout(350)
    await page.evaluate(() => {
      window.__g865ReleaseDeleteFailure?.()
    })
    await page
      .locator('[role="alert"]')
      .filter({ hasText: 'forced delete failure' })
      .waitFor({ state: 'visible', timeout: 10_000 })
    await page.waitForTimeout(300)
    const failedDelete = await page.evaluate((id) => {
      const host = document.querySelector(
        `[data-agent-host-record="canvas-agent:${id}"]`,
      )
      return {
        path: window.location.pathname,
        hostExists: Boolean(host),
        hostActive: host?.getAttribute('data-agent-host-active') ?? null,
        orb: Boolean(document.querySelector('[data-canvas-agent]')),
        instanceProbe: Boolean(
          document.querySelector('[data-instance-probe="g865-c"]'),
        ),
      }
    }, projectC)
    rec(
      g,
      '★★ 删除失败不 purge，也不把当前画布留成 closed host',
      failedDelete.path === `/canvas/${projectC}` &&
        failedDelete.hostExists &&
        failedDelete.hostActive === 'true' &&
        failedDelete.orb &&
        failedDelete.instanceProbe,
      JSON.stringify(failedDelete),
    )
    await page.screenshot({
      path: `${OUT}/agent-host-865-delete-failed.png`,
    })
    await page
      .locator('[role="alertdialog"]')
      .getByRole('button', { name: '取消', exact: true })
      .click()

    /**
     * 删除失败后**不刷新页面**，在同一 host / 同一 AgentPanel DOM 上再跑一轮：
     * 建会话 → 模型走到 runNode 确认 → 取消。随后直接重试删除。
     *
     * 这条是 #865 的关键证据：路由仍挂着不代表运行态真的恢复；只有同一实例
     * 仍能启动并收口任务，才证明 rollback 恢复的是可用 host，而不是只留一个壳。
     */
    const sameInstancePanel = page.locator(
      '[data-instance-probe="g865-c"]',
    )
    await sameInstancePanel
      .locator('[data-agent-input]')
      .fill('帮我建一个提示词到生成的流程')
    await sameInstancePanel.locator('[data-agent-send]').click()
    try {
      await sameInstancePanel
        .locator('[data-agent-confirm]')
        .waitFor({ state: 'visible', timeout: 30_000 })
    } catch (error) {
      await page.screenshot({
        path: `${OUT}/agent-host-865-same-instance-timeout.png`,
      })
      console.error(
        '[G865 same-instance debug]',
        JSON.stringify({
          text: (await sameInstancePanel.innerText()).slice(0, 1200),
          sessions: (await sharedRows(page, 'agentSessions'))
            .filter((row) => row.projectId === projectC),
          jobs: (await sharedRows(page, 'agentJobs'))
            .filter((row) => row.projectId === projectC),
        }),
      )
      throw error
    }
    await sameInstancePanel.locator('[data-agent-cancel]').click()
    await sameInstancePanel
      .locator('[data-agent-confirm]')
      .waitFor({ state: 'detached', timeout: 20_000 })

    let recoveredTurnId = 'missing-session'
    for (let i = 0; i < 40; i += 1) {
      const sessions = await sharedRows(page, 'agentSessions')
      const projectSessions = sessions.filter(
        (row) => row.projectId === projectC,
      )
      if (projectSessions.length > 0) {
        recoveredTurnId = String(projectSessions[0].activeTurnId ?? '')
        if (!recoveredTurnId) break
      }
      await sleep(250)
    }
    const sameInstance = await page.evaluate((id) => {
      const probe = document.querySelector(
        '[data-instance-probe="g865-c"]',
      )
      const host = document.querySelector(
        `[data-agent-host-record="canvas-agent:${id}"]`,
      )
      return {
        path: window.location.pathname,
        probeExists: Boolean(probe),
        hostActive: host?.getAttribute('data-agent-host-active') ?? null,
        sessionCount: probe
          ?.querySelector('[data-agent-session-count]')
          ?.getAttribute('data-agent-session-count'),
        confirm: Boolean(probe?.querySelector('[data-agent-confirm]')),
      }
    }, projectC)
    rec(
      g,
      '★★ 删除失败后不刷新，同一 AgentPanel DOM 仍能启动并取消一轮 Agent 任务',
      sameInstance.path === `/canvas/${projectC}` &&
        sameInstance.probeExists &&
        sameInstance.hostActive === 'true' &&
        sameInstance.sessionCount === '1' &&
        !sameInstance.confirm &&
        recoveredTurnId === '',
      JSON.stringify({ ...sameInstance, recoveredTurnId }),
    )
    await page.screenshot({
      path: `${OUT}/agent-host-865-same-instance-recovered.png`,
    })

    await ensureSidebarOpen(page)
    await page
      .locator(`[data-project-tree-item="${projectC}"]`)
      .waitFor({ state: 'visible', timeout: 20_000 })
    await page
      .locator(`[data-project-tree-item="${projectC}"]`)
      .locator('button[aria-label="更多"]')
      .click({ force: true })
    await page
      .locator('[data-project-menu] [role="menuitem"]')
      .filter({ hasText: '删除' })
      .click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await page.waitForURL(`${BASE}/projects`, { timeout: 20_000 })
    await page.waitForTimeout(500)
    const deletedCurrent = await page.evaluate((id) => ({
      path: window.location.pathname,
      host: Boolean(
        document.querySelector(`[data-agent-host-record="canvas-agent:${id}"]`),
      ),
      hostActive: document
        .querySelector(`[data-agent-host-record="canvas-agent:${id}"]`)
        ?.getAttribute('data-agent-host-active') ?? null,
      activeCanvas: sessionStorage.getItem(
        'qinghua:active-workbench:canvas',
      ),
      legacyActiveCanvas: sessionStorage.getItem(
        'qinghua:active-canvas-id',
      ),
    }), projectC)
    rec(
      g,
      '★★ 删除当前画布后离开 /canvas/:id，并清活动画布与已关闭 host',
      deletedCurrent.path === '/projects' &&
        !deletedCurrent.host &&
        deletedCurrent.activeCanvas === null &&
        deletedCurrent.legacyActiveCanvas === null,
      JSON.stringify(deletedCurrent),
    )

    await page.screenshot({
      path: `${OUT}/agent-host-865-returned.png`,
    })

    projectD = await page.evaluate(async () => {
      const { createWebPlatform } =
        await import('/src/platform/web/index.ts')
      const { createProjectRepository } =
        await import('/src/state/project/repository.ts')
      const repo = createProjectRepository(createWebPlatform().storage)
      const created = await repo.create({ name: 'G865 项目卡片收尾态' })
      return created.id
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    const projectDCard = page.locator(
      `[data-project-card="${projectD}"]`,
    )
    await projectDCard.waitFor({ state: 'visible', timeout: 20_000 })
    await page.evaluate(async ({ id, url }) => {
      const { registerProjectRuntime } = await import(url)
      let release
      let idle = false
      const gate = new Promise((resolve) => {
        release = () => {
          idle = true
          resolve()
        }
      })
      window.__g865ReleaseProjectCardBusy = () => release?.()
      registerProjectRuntime({
        projectId: id,
        key: 'forced-project-card-busy',
        beginDispose: () => ({
          waitForIdle: () => gate,
          whenIdle: () => gate,
          canReopen: () => idle,
          reopenIfIdle: () => idle,
          canFinalize: () => idle,
          finalize: () => idle,
        }),
      })
    }, { id: projectD, url: registryUrl })
    await projectDCard
      .locator('button[aria-label="项目菜单"]')
      .click()
    await projectDCard
      .locator('[role="menuitem"]')
      .filter({ hasText: '删除' })
      .click()
    await page
      .locator('[data-project-card-confirm-delete]')
      .click()
    const cardBusy = page.locator(
      '[data-project-card-confirm-delete]',
    )
    await page.waitForFunction(() => {
      const button = document.querySelector(
        '[data-project-card-confirm-delete]',
      )
      return Boolean(
        button &&
        button.disabled &&
        button.textContent?.includes('收尾中'),
      )
    })
    const cardBusyGeometry = await cardBusy.evaluate((button) => {
      const card = button.closest('[data-project-card]')
      const rect = button.getBoundingClientRect()
      const cardRect = card?.getBoundingClientRect()
      const style = getComputedStyle(button)
      return {
        disabled: button.disabled,
        text: button.textContent?.trim(),
        opacity: style.opacity,
        color: style.color,
        width: rect.width,
        height: rect.height,
        cardWidth: cardRect?.width ?? 0,
        overflow:
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      }
    })
    rec(
      g,
      '★★ 项目页删除收尾期间确认按钮禁用且卡片不横向溢出',
      cardBusyGeometry.disabled &&
        cardBusyGeometry.text === '收尾中…' &&
        cardBusyGeometry.opacity === '1' &&
        cardBusyGeometry.width > 0 &&
        cardBusyGeometry.cardWidth > 0 &&
        !cardBusyGeometry.overflow,
      JSON.stringify(cardBusyGeometry),
    )
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'light') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.waitForTimeout(250)
    await page.screenshot({
      path: `${OUT}/agent-host-865-project-card-busy-1440-light.png`,
    })
    await page.setViewportSize({ width: 1024, height: 700 })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'dark') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.waitForTimeout(350)
    await page.screenshot({
      path: `${OUT}/agent-host-865-project-card-busy-1024-dark.png`,
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'light') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.waitForTimeout(350)
    await page.evaluate(() => {
      window.__g865ReleaseProjectCardBusy?.()
    })
    await projectDCard.waitFor({ state: 'detached', timeout: 20_000 })

    projectE = await page.evaluate(async () => {
      const { createWebPlatform } =
        await import('/src/platform/web/index.ts')
      const { createProjectRepository } =
        await import('/src/state/project/repository.ts')
      const repo = createProjectRepository(createWebPlatform().storage)
      const created = await repo.create({ name: 'G865 cleanup 重试' })
      return created.id
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    const projectECard = page.locator(
      `[data-project-card="${projectE}"]`,
    )
    await projectECard.waitFor({ state: 'visible', timeout: 20_000 })
    await page.evaluate(async ({ id, url }) => {
      const { registerProjectRuntime } = await import(url)
      let finalizeAttempts = 0
      registerProjectRuntime({
        projectId: id,
        key: 'forced-cleanup-failure',
        beginDispose: () => ({
          waitForIdle: async () => undefined,
          whenIdle: async () => undefined,
          canReopen: () => true,
          reopenIfIdle: () => true,
          canFinalize: () => true,
          finalize: () => {
            finalizeAttempts += 1
            return finalizeAttempts > 1
          },
        }),
      })
    }, { id: projectE, url: registryUrl })
    await projectECard
      .locator('button[aria-label="项目菜单"]')
      .click()
    await projectECard
      .locator('[role="menuitem"]')
      .filter({ hasText: '删除' })
      .click()
    await page
      .locator('[data-project-card-confirm-delete]')
      .click()
    const cardCleanupRetry = page.locator(
      '[data-project-cleanup-retry]',
    )
    await cardCleanupRetry.waitFor({
      state: 'visible',
      timeout: 20_000,
    })
    const cardCleanupFailure = await page.evaluate(() => {
      const retry = document.querySelector(
        '[data-project-cleanup-retry]',
      )
      const status = document.querySelector('[data-status-tone]')
      const retryRect = retry?.getBoundingClientRect()
      const statusRect = status?.getBoundingClientRect()
      return {
        text: status?.textContent?.trim() ?? '',
        retryText: retry?.textContent?.trim() ?? '',
        inside:
          Boolean(retryRect && statusRect) &&
          retryRect.left >= statusRect.left - 1 &&
          retryRect.right <= statusRect.right + 1 &&
          retryRect.top >= statusRect.top - 1 &&
          retryRect.bottom <= statusRect.bottom + 1,
        overflow:
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      }
    })
    rec(
      g,
      '★★ 项目数据已删除但 cleanup 失败时显示真实状态与重试入口',
      cardCleanupFailure.text.includes('项目数据已删除') &&
        cardCleanupFailure.text.includes('可重试清理') &&
        !cardCleanupFailure.text.includes('删除失败') &&
        cardCleanupFailure.retryText === '重试清理' &&
        cardCleanupFailure.inside &&
        !cardCleanupFailure.overflow,
      JSON.stringify(cardCleanupFailure),
    )
    await page.screenshot({
      path: `${OUT}/agent-host-865-project-cleanup-retry-1440-light.png`,
    })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'dark') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.setViewportSize({ width: 1024, height: 700 })
    await page.waitForTimeout(350)
    await page.screenshot({
      path: `${OUT}/agent-host-865-project-cleanup-retry-1024-dark.png`,
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'light') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.waitForTimeout(350)
    await page.evaluate(async ({
      id,
      handoffUrl,
      skillUrl,
    }) => {
      const { rememberActiveCanvas } = await import(
        '/src/state/project/activeCanvas.ts'
      )
      const { sendSelectionToAgent } = await import(
        handoffUrl
      )
      const { sendSkillToAgent } = await import(
        skillUrl
      )
      rememberActiveCanvas(id)
      sendSelectionToAgent(id, ['g865-settings-handoff'])
      sendSkillToAgent(id, 'g865-settings-skill')
    }, {
      id: projectE,
      handoffUrl: moduleUrls.handoff,
      skillUrl: moduleUrls.skill,
    })
    await page.evaluate(() => {
      history.pushState({}, '', '/settings')
      dispatchEvent(new PopStateEvent('popstate'))
    })
    const globalCleanupRetry = page.locator(
      '[data-project-runtime-retry]',
    )
    await globalCleanupRetry.waitFor({
      state: 'visible',
      timeout: 20_000,
    })
    const globalCleanupState = await page.evaluate(() => {
      const notice = document.querySelector(
        '[data-project-runtime-recovery-notice]',
      )
      const pending = document.querySelector(
        '[data-project-runtime-pending]',
      )
      return {
        path: window.location.pathname,
        text: notice?.textContent?.trim() ?? '',
        workCommitted:
          pending?.getAttribute(
            'data-project-runtime-work-committed',
          ) ?? null,
        overflow:
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      }
    })
    rec(
      g,
      '★★ cleanup 失败后切换路由，AppShell 全局入口仍可重试',
      globalCleanupState.path === '/settings' &&
        globalCleanupState.text.includes('项目已删除，运行态待清理') &&
        globalCleanupState.text.includes('重试恢复') &&
        globalCleanupState.workCommitted === 'true' &&
        !globalCleanupState.overflow,
      JSON.stringify(globalCleanupState),
    )
    await page.screenshot({
      path: `${OUT}/agent-host-865-global-recovery-1440-light.png`,
    })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'dark') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.setViewportSize({ width: 1024, height: 700 })
    await page.waitForTimeout(350)
    await page.screenshot({
      path: `${OUT}/agent-host-865-global-recovery-1024-dark.png`,
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'light') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.waitForTimeout(350)
    await globalCleanupRetry.click()
    await globalCleanupRetry.waitFor({
      state: 'detached',
      timeout: 20_000,
    })
    const globalNotice = page.locator(
      '[data-project-runtime-recovery-notice]',
    )
    await globalNotice.waitFor({
      state: 'detached',
      timeout: 20_000,
    })
    const settingsCleanupState = await page.evaluate(async ({
      id,
      handoffUrl,
      skillUrl,
    }) => {
      const { takeAgentHandoff } = await import(
        handoffUrl
      )
      const { takeAgentSkillHandoff } = await import(
        skillUrl
      )
      return {
        path: window.location.pathname,
        activeCanvas: sessionStorage.getItem(
          'qinghua:active-workbench:canvas',
        ),
        legacyActiveCanvas: sessionStorage.getItem(
          'qinghua:active-canvas-id',
        ),
        handoff: takeAgentHandoff(id),
        skill: takeAgentSkillHandoff(id),
      }
    }, {
      id: projectE,
      handoffUrl: moduleUrls.handoff,
      skillUrl: moduleUrls.skill,
    })
    rec(
      g,
      '★★ /settings 全局重试 cleanup 后清状态但不错误导航',
      (await globalNotice.count()) === 0 &&
        settingsCleanupState.path === '/settings' &&
        settingsCleanupState.activeCanvas === null &&
        settingsCleanupState.legacyActiveCanvas === null &&
        settingsCleanupState.handoff.length === 0 &&
        settingsCleanupState.skill === null,
      JSON.stringify(settingsCleanupState),
    )
    await page.evaluate(() => {
      history.pushState({}, '', '/projects')
      dispatchEvent(new PopStateEvent('popstate'))
    })

    projectF = await page.evaluate(async () => {
      const { createWebPlatform } =
        await import('/src/platform/web/index.ts')
      const { createProjectRepository } =
        await import('/src/state/project/repository.ts')
      const repo = createProjectRepository(createWebPlatform().storage)
      const created = await repo.create({ name: 'G865 侧栏 cleanup 重试' })
      return created.id
    })
    await page.goto(`${BASE}/canvas/${projectF}`, {
      waitUntil: 'domcontentloaded',
    })
    await page.locator('[data-canvas-surface]').waitFor({
      state: 'visible',
      timeout: 20_000,
    })
    await ensureSidebarOpen(page)
    const projectFRow = page.locator(
      `[data-project-tree-item="${projectF}"]`,
    )
    await projectFRow.waitFor({ state: 'visible', timeout: 20_000 })
    await page.evaluate(async ({ id, url }) => {
      const { registerProjectRuntime } = await import(url)
      let finalizeAttempts = 0
      registerProjectRuntime({
        projectId: id,
        key: 'forced-tree-cleanup-failure',
        beginDispose: () => ({
          waitForIdle: async () => undefined,
          whenIdle: async () => undefined,
          canReopen: () => true,
          reopenIfIdle: () => true,
          canFinalize: () => true,
          finalize: () => {
            finalizeAttempts += 1
            return finalizeAttempts > 1
          },
        }),
      })
    }, { id: projectF, url: registryUrl })
    await projectFRow
      .locator('button[aria-label="更多"]')
      .click({ force: true })
    await page
      .locator('[data-project-menu] [role="menuitem"]')
      .filter({ hasText: '删除' })
      .click()
    await page.getByRole('button', { name: '确认删除' }).click()
    const treeCleanupRetry = page.locator(
      '[data-project-tree-cleanup-retry]',
    )
    await treeCleanupRetry.waitFor({
      state: 'visible',
      timeout: 20_000,
    })
    const treeCleanupFailure = await page.evaluate(() => ({
      path: window.location.pathname,
      dialog: Boolean(document.querySelector('[role="alertdialog"]')),
      text:
        document
          .querySelector('[data-sidebar-project-tree] [role="alert"]')
          ?.textContent?.trim() ?? '',
      retryText:
        document
          .querySelector('[data-project-tree-cleanup-retry]')
          ?.textContent?.trim() ?? '',
      overflow:
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    }))
    rec(
      g,
      '★★ 侧栏 cleanup 失败关闭旧确认框，保留真实状态与重试入口',
      treeCleanupFailure.path === `/canvas/${projectF}` &&
        !treeCleanupFailure.dialog &&
        treeCleanupFailure.text.includes('项目数据已删除') &&
        treeCleanupFailure.text.includes('可重试清理') &&
        treeCleanupFailure.retryText === '重试清理' &&
        !treeCleanupFailure.overflow,
      JSON.stringify(treeCleanupFailure),
    )
    await page.screenshot({
      path: `${OUT}/agent-host-865-tree-cleanup-retry-1440-light.png`,
    })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'dark') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.setViewportSize({ width: 1024, height: 700 })
    await page.waitForTimeout(350)
    await page.screenshot({
      path: `${OUT}/agent-host-865-tree-cleanup-retry-1024-dark.png`,
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'light') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.waitForTimeout(350)
    await page.evaluate(async ({ id, url }) => {
      const { registerProjectRuntime } = await import(url)
      let release
      const gate = new Promise((resolve) => {
        release = resolve
      })
      window.__g865ReleaseTreeCleanupCommit = () => release?.()
      registerProjectRuntime({
        projectId: id,
        key: 'tree-cleanup-commit-gate',
        beginDispose: () => ({
          waitForIdle: () => gate,
          whenIdle: () => gate,
          canReopen: () => true,
          reopenIfIdle: () => true,
          canFinalize: () => true,
          finalize: () => true,
        }),
      })
    }, { id: projectF, url: registryUrl })
    await treeCleanupRetry.click()
    await page.waitForFunction(() => {
      const local = document.querySelector(
        '[data-project-tree-cleanup-retry]',
      )
      const global = document.querySelector(
        '[data-project-runtime-retry]',
      )
      return Boolean(
        local &&
        local.disabled &&
        local.textContent?.trim() === '清理中…' &&
        global &&
        global.disabled &&
        global.textContent?.trim() === '清理中…',
      )
    })
    const treeCommitting = await page.evaluate(() => {
      const local = document.querySelector(
        '[data-project-tree-cleanup-retry]',
      )
      const global = document.querySelector(
        '[data-project-runtime-retry]',
      )
      const localRect = local?.getBoundingClientRect()
      const globalRect = global?.getBoundingClientRect()
      return {
        path: window.location.pathname,
        localText: local?.textContent?.trim() ?? '',
        globalText: global?.textContent?.trim() ?? '',
        localDisabled: Boolean(local?.disabled),
        globalDisabled: Boolean(global?.disabled),
        localVisible:
          Boolean(localRect) &&
          localRect.width > 0 &&
          localRect.height > 0,
        globalVisible:
          Boolean(globalRect) &&
          globalRect.width > 0 &&
          globalRect.height > 0,
        overflow:
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      }
    })
    rec(
      g,
      '★★ committing 时侧栏与全局按钮均禁用并显示清理中',
      treeCommitting.path === `/canvas/${projectF}` &&
        treeCommitting.localDisabled &&
        treeCommitting.globalDisabled &&
        treeCommitting.localText === '清理中…' &&
        treeCommitting.globalText === '清理中…' &&
        treeCommitting.localVisible &&
        treeCommitting.globalVisible &&
        !treeCommitting.overflow,
      JSON.stringify(treeCommitting),
    )
    await page.screenshot({
      path: `${OUT}/agent-host-865-tree-committing-1440-light.png`,
    })
    await page.setViewportSize({ width: 1024, height: 700 })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'dark') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.waitForTimeout(350)
    await page.screenshot({
      path: `${OUT}/agent-host-865-tree-committing-1024-dark.png`,
    })
    const compactTreeCommitting = await page.evaluate(() => {
      const local = document.querySelector(
        '[data-project-tree-cleanup-retry]',
      )
      const global = document.querySelector(
        '[data-project-runtime-retry]',
      )
      const localRect = local?.getBoundingClientRect()
      const globalRect = global?.getBoundingClientRect()
      return {
        localText: local?.textContent?.trim() ?? '',
        globalText: global?.textContent?.trim() ?? '',
        localVisible:
          Boolean(localRect) &&
          localRect.width > 0 &&
          localRect.height > 0,
        globalVisible:
          Boolean(globalRect) &&
          globalRect.width > 0 &&
          globalRect.height > 0,
        overflow:
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      }
    })
    rec(
      g,
      '★★ 1024 深色 committing 文字与按钮可见且无横向溢出',
      compactTreeCommitting.localText === '清理中…' &&
        compactTreeCommitting.globalText === '清理中…' &&
        compactTreeCommitting.localVisible &&
        compactTreeCommitting.globalVisible &&
        !compactTreeCommitting.overflow,
      JSON.stringify(compactTreeCommitting),
    )
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'light') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
      window.__g865ReleaseTreeCleanupCommit?.()
    })
    await page.waitForURL(`${BASE}/projects`, { timeout: 20_000 })
    rec(
      g,
      '★★ 侧栏局部重试 cleanup 成功后统一离场并清活动画布',
      new URL(page.url()).pathname === '/projects' &&
        (await page.evaluate(() => ({
          activeCanvas: sessionStorage.getItem(
            'qinghua:active-workbench:canvas',
          ),
          legacyActiveCanvas: sessionStorage.getItem(
            'qinghua:active-canvas-id',
          ),
        }))).activeCanvas === null &&
        (await page.evaluate(() =>
          sessionStorage.getItem('qinghua:active-canvas-id'),
        )) === null,
    )

    projectH = await page.evaluate(async () => {
      const { createWebPlatform } =
        await import('/src/platform/web/index.ts')
      const { createProjectRepository } =
        await import('/src/state/project/repository.ts')
      const repo = createProjectRepository(createWebPlatform().storage)
      const created = await repo.create({
        name: 'G865 当前画布全局清理',
      })
      return created.id
    })
    await page.goto(`${BASE}/canvas/${projectH}`, {
      waitUntil: 'domcontentloaded',
    })
    await page.locator('[data-canvas-surface]').waitFor({
      state: 'visible',
      timeout: 20_000,
    })
    await page.evaluate(async ({ id, url }) => {
      const { registerProjectRuntime } = await import(url)
      let finalizeAttempts = 0
      registerProjectRuntime({
        projectId: id,
        key: 'forced-current-global-cleanup-failure',
        beginDispose: () => ({
          waitForIdle: async () => undefined,
          whenIdle: async () => undefined,
          canReopen: () => true,
          reopenIfIdle: () => true,
          canFinalize: () => true,
          finalize: () => {
            finalizeAttempts += 1
            return finalizeAttempts > 1
          },
        }),
      })
    }, { id: projectH, url: registryUrl })
    await ensureSidebarOpen(page)
    const projectHRow = page.locator(
      `[data-project-tree-item="${projectH}"]`,
    )
    await projectHRow.waitFor({ state: 'visible', timeout: 20_000 })
    await projectHRow
      .locator('button[aria-label="更多"]')
      .click({ force: true })
    await page
      .locator('[data-project-menu] [role="menuitem"]')
      .filter({ hasText: '删除' })
      .click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await page.waitForFunction(
      (id) =>
        window.location.pathname === `/canvas/${id}` &&
        Boolean(
          document.querySelector(
            '[data-project-runtime-pending][data-project-runtime-work-committed="true"]',
          ),
        ),
      projectH,
      { timeout: 20_000 },
    )
    const currentCleanupFailure = await page.evaluate(() => {
      return {
        path: window.location.pathname,
        notice:
          document
            .querySelector('[data-project-runtime-recovery-notice]')
            ?.textContent?.trim() ?? '',
      }
    })
    rec(
      g,
      '★★ 当前画布 cleanup 失败时保留路由，交给全局入口重试',
      currentCleanupFailure.path === `/canvas/${projectH}` &&
        currentCleanupFailure.notice.includes(
          '项目已删除，运行态待清理',
        ) &&
        currentCleanupFailure.notice.includes('重试恢复'),
      JSON.stringify(currentCleanupFailure),
    )

    await page.evaluate(async ({
      id,
      handoffUrl,
      skillUrl,
    }) => {
      const { sendSelectionToAgent, takeAgentHandoff } = await import(
        handoffUrl
      )
      const {
        sendSkillToAgent,
        takeAgentSkillHandoff,
      } = await import(
        skillUrl
      )
      sendSelectionToAgent(id, ['g865-current-global-handoff'])
      const firstHandoff = takeAgentHandoff(id)
      sendSelectionToAgent(id, ['g865-current-global-handoff'])
      sendSkillToAgent(id, 'g865-current-global-skill')
      const firstSkill = takeAgentSkillHandoff(id)
      sendSkillToAgent(id, 'g865-current-global-skill')
      if (
        firstHandoff.length !== 1 ||
        firstSkill !== 'g865-current-global-skill'
      ) {
        throw new Error('G865 handoff probe failed')
      }
      document
        .querySelector('[data-project-runtime-retry]')
        ?.click()
    }, {
      id: projectH,
      handoffUrl: moduleUrls.handoff,
      skillUrl: moduleUrls.skill,
    })
    await page.waitForURL(`${BASE}/projects`, { timeout: 20_000 })
    await page
      .locator('[data-project-runtime-recovery-notice]')
      .waitFor({ state: 'detached', timeout: 20_000 })
    const currentGlobalCleanup = await page.evaluate(async ({
      id,
      handoffUrl,
      skillUrl,
      storeCacheUrl,
    }) => {
      const { takeAgentHandoff } = await import(
        handoffUrl
      )
      const { takeAgentSkillHandoff } = await import(
        skillUrl
      )
      const { canvasStoreFor } = await import(
        storeCacheUrl
      )
      let storeRecreated = false
      canvasStoreFor(id, () => {
        storeRecreated = true
        return {}
      })
      return {
        path: window.location.pathname,
        pending: document.querySelectorAll(
          '[data-project-runtime-pending]',
        ).length,
        hostExists: Boolean(
          document.querySelector(
            `[data-agent-host-record="canvas-agent:${id}"]`,
          ),
        ),
        activeCanvas: sessionStorage.getItem(
          'qinghua:active-workbench:canvas',
        ),
        legacyActiveCanvas: sessionStorage.getItem(
          'qinghua:active-canvas-id',
        ),
        handoff: takeAgentHandoff(id),
        skill: takeAgentSkillHandoff(id),
        storeRecreated,
      }
    }, {
      id: projectH,
      handoffUrl: moduleUrls.handoff,
      skillUrl: moduleUrls.skill,
      storeCacheUrl: moduleUrls.storeCache,
    })
    rec(
      g,
      '★★ 当前画布全局重试成功后离场并清 host、activeCanvas、handoff 与 store',
      currentGlobalCleanup.path === '/projects' &&
        currentGlobalCleanup.pending === 0 &&
        !currentGlobalCleanup.hostExists &&
        currentGlobalCleanup.activeCanvas === null &&
        currentGlobalCleanup.legacyActiveCanvas === null &&
        currentGlobalCleanup.handoff.length === 0 &&
        currentGlobalCleanup.skill === null &&
        currentGlobalCleanup.storeRecreated,
      JSON.stringify(currentGlobalCleanup),
    )

    projectG = await page.evaluate(async () => {
      const { createWebPlatform } =
        await import('/src/platform/web/index.ts')
      const { createProjectRepository } =
        await import('/src/state/project/repository.ts')
      const repo = createProjectRepository(createWebPlatform().storage)
      const created = await repo.create({ name: 'G865 未提交恢复' })
      return created.id
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    const projectGCard = page.locator(
      `[data-project-card="${projectG}"]`,
    )
    await projectGCard.waitFor({ state: 'visible', timeout: 20_000 })
    await page.evaluate(async ({ id, url }) => {
      const { registerProjectRuntime } = await import(url)
      let idle = false
      let release
      const gate = new Promise((resolve) => {
        release = () => {
          idle = true
          resolve()
        }
      })
      window.__g865ReleaseRecovery = () => release?.()
      registerProjectRuntime({
        projectId: id,
        key: 'forced-recovery-failure',
        beginDispose: () => ({
          waitForIdle: async () => {
            if (!idle) throw new Error('initial idle failed')
          },
          whenIdle: () => (idle ? Promise.resolve() : gate),
          canReopen: () => idle,
          reopenIfIdle: () => idle,
          canFinalize: () => idle,
          finalize: () => idle,
        }),
      })
    }, { id: projectG, url: registryUrl })
    await projectGCard
      .locator('button[aria-label="项目菜单"]')
      .click()
    await projectGCard
      .locator('[role="menuitem"]')
      .filter({ hasText: '删除' })
      .click()
    await page
      .locator('[data-project-card-confirm-delete]')
      .click()
    await page.waitForFunction(() => {
      const notice = document.querySelector(
        '[data-project-runtime-recovery-notice]',
      )
      return Boolean(
        notice &&
        notice.textContent?.includes(
          '项目操作未提交，运行态待恢复',
        ),
      )
    }, undefined, { timeout: 12_000 })
    const recoveryFailure = await page.evaluate(async (id) => {
      const { createWebPlatform } =
        await import('/src/platform/web/index.ts')
      const { createProjectRepository } =
        await import('/src/state/project/repository.ts')
      const repo = createProjectRepository(createWebPlatform().storage)
      const project = await repo.get(id)
      const pending = document.querySelector(
        '[data-project-runtime-pending]',
      )
      return {
        title:
          document
            .querySelector('[data-project-runtime-recovery-notice]')
            ?.textContent?.trim() ?? '',
        workCommitted:
          pending?.getAttribute(
            'data-project-runtime-work-committed',
          ) ?? null,
        stillExists: Boolean(project && !project.deletedAt),
        overflow:
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      }
    }, projectG)
    rec(
      g,
      '★★ recovery 失败显示 workCommitted=false，项目数据未被删除',
      recoveryFailure.title.includes('项目操作未提交，运行态待恢复') &&
        recoveryFailure.title.includes('重试恢复') &&
        recoveryFailure.workCommitted === 'false' &&
        recoveryFailure.stillExists &&
        !recoveryFailure.overflow,
      JSON.stringify(recoveryFailure),
    )
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'light') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.waitForTimeout(250)
    await page.screenshot({
      path: `${OUT}/agent-host-865-global-recovery-uncommitted-1440-light.png`,
    })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'dark') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
    })
    await page.setViewportSize({ width: 1024, height: 700 })
    await page.waitForTimeout(350)
    await page.screenshot({
      path: `${OUT}/agent-host-865-global-recovery-uncommitted-1024-dark.png`,
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(() => {
      if (document.documentElement.dataset.theme !== 'light') {
        document.querySelector('[data-theme-toggle]')?.click()
      }
      window.__g865ReleaseRecovery?.()
    })
    await page.waitForTimeout(250)
    await page
      .locator('[data-project-runtime-retry]')
      .click()
    await page
      .locator('[data-project-runtime-recovery-notice]')
      .waitFor({ state: 'detached', timeout: 20_000 })
    rec(
      g,
      '★★ 未提交 recovery 重试成功后项目仍保留，可重新执行删除',
      await page.evaluate(async (id) => {
        const { createWebPlatform } =
          await import('/src/platform/web/index.ts')
        const { createProjectRepository } =
          await import('/src/state/project/repository.ts')
        const repo = createProjectRepository(createWebPlatform().storage)
        const project = await repo.get(id)
        if (project) await repo.purge(id)
        return Boolean(project && !project.deletedAt)
      }, projectG),
    )

    rec(
      g,
      '无未捕获异常',
      pageErrors.length === 0,
      pageErrors.join(' | '),
    )
  } finally {
    await page.evaluate(async ({ projectA, projectB, projectC, projectD, projectE, projectF, projectG, projectH }) => {
      const { createWebPlatform } =
        await import('/src/platform/web/index.ts')
      const { createProjectRepository } =
        await import('/src/state/project/repository.ts')
      const repo = createProjectRepository(createWebPlatform().storage)
      await repo.purge(projectA)
      await repo.purge(projectB)
      if (projectC) await repo.purge(projectC)
      if (projectD) await repo.purge(projectD)
      if (projectE) await repo.purge(projectE)
      if (projectF) await repo.purge(projectF)
      if (projectG) await repo.purge(projectG)
      if (projectH) await repo.purge(projectH)
    }, { projectA, projectB, projectC, projectD, projectE, projectF, projectG, projectH }).catch(() => {})
    for (const row of channelSnapshot) {
      const current = await sharedRow(page, 'channels', row.id)
      if (!current || current.enabled === row.enabled) continue
      await sharedPut(page, 'channels', { ...current, enabled: row.enabled })
    }
    await ctx.close()
  }
}

/** #1185–#1189：外部 Skill 四项与 Agent 新增安全工具的自包含 UI 冒烟。 */
async function g1182(browser) {
  const g = 'G1182 外部 Skill 与 Agent 安全工具'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  page.on('console', (message) => {
    if (message.type() === 'error') pageErrors.push(message.text().slice(0, 160))
  })

  try {
    await page.goto(`${BASE}/skills`, { waitUntil: 'networkidle' })
    await page.locator('[data-skills-source-tab="mine"]').click()
    await page.locator('[data-skills-browser]').waitFor({ state: 'visible' })
    await sleep(400)
    const cardText = await page
      .locator('[data-skill-item]')
      .evaluateAll((els) => els.map((el) => el.textContent ?? ''))
    const expectedSkills = [
      '画面生成导演',
      '视频生成导演',
      '音频生成导演',
      '剧情宫格导演',
    ]
    rec(
      g,
      '★★ 外部 Skill 核心四项可从“我的技能”直接使用',
      expectedSkills.every((name) => cardText.some((text) => text.includes(name))),
      expectedSkills
        .filter((name) => !cardText.some((text) => text.includes(name)))
        .join(',') || expectedSkills.join(','),
    )

    await page.evaluate(() => {
      window.__QINGHUA_OPEN_SETTINGS__?.('agent', 'tools')
    })
    await page.locator('[data-agent-settings-tools]').waitFor({ state: 'visible' })
    await sleep(300)
    const toolState = await page.evaluate(() => {
      const section = document.querySelector('[data-agent-settings-tools]')
      return {
        tools: [...(section?.querySelectorAll('code') ?? [])].map(
          (item) => item.textContent?.trim() ?? '',
        ),
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
      }
    })
    const expectedTools = ['renameNode', 'applyCanvasBatch', 'readOperation']
    rec(
      g,
      '★★ Agent 工具清单含改名、批量事务与超时状态查询',
      expectedTools.every((name) => toolState.tools.includes(name)),
      `count=${toolState.tools.length}`,
    )
    rec(g, '技能与工具设置页无横向溢出', !toolState.overflowX)
    rec(g, '无未捕获异常或 console error', pageErrors.length === 0, pageErrors.join(' | '))
  } finally {
    await ctx.close()
  }
}

async function g1196(browser) {
  const g = 'G1196 Agent 空会话首屏'
  const compact = process.env.SMOKE_VIEWPORT === '1024'
  const viewport = compact ? { width: 1024, height: 700 } : { width: 1440, height: 900 }
  const theme = process.env.SMOKE_DARK === '1' ? 'dark' : 'light'
  const ctx = await newCtx(browser, { viewport })
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(String(error).slice(0, 200)))

  try {
    await gotoProjects(page)
    await page.locator('[data-template="text2img"]').click()
    await page.waitForURL(/\/canvas\//)
    await page.locator('[data-canvas-hydrated="true"]').waitFor({ state: 'visible', timeout: 20_000 })
    await page.locator('[data-canvas-agent]').click()
    const panel = page.locator('[data-agent-floating-panel]')
    await panel.waitFor({ state: 'visible', timeout: 5000 })
    await sleep(300)
    await page.mouse.move(10, 10)
    await sleep(100)

    const welcome = page.locator('[data-agent-welcome]')
    const audit = await welcome.evaluate((node) => {
      const title = node.querySelector('[data-agent-welcome-title]')
      const actions = [...node.querySelectorAll('[data-agent-welcome-suggestion]')]
      const capabilities = node.querySelector('[data-agent-welcome-capabilities]')
      return {
        title: title?.textContent?.trim() ?? '',
        actions: actions.map((action) => action.getAttribute('data-agent-welcome-suggestion')),
        minHeight: Math.min(...actions.map((action) => action.getBoundingClientRect().height)),
        capabilities: capabilities?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
        overflowX: node.scrollWidth > node.clientWidth + 1,
      }
    })
    rec(
      g,
      '★★ 空会话显示主标题、能力说明和三类起稿建议',
      audit.title === '从一句话，到一张画布' &&
        ['image', 'workflow', 'skill'].every((id) => audit.actions.includes(id)) &&
        audit.capabilities.includes('Skill') &&
        audit.capabilities.includes('自动执行'),
      JSON.stringify(audit),
    )
    rec(g, '★ 建议卡高度与横向布局稳定', audit.minHeight >= 44 && !audit.overflowX, JSON.stringify(audit))
    await page.screenshot({ path: `${OUT}/1196-agent-welcome-${theme}-${viewport.width}.png` })

    await page.locator('[data-agent-welcome-suggestion="workflow"]').click()
    await sleep(100)
    const draft = await page.evaluate(() => {
      const editor = document.querySelector('[data-agent-composer] [contenteditable="true"]')
      return {
        text: editor?.textContent?.trim() ?? '',
        focused: document.activeElement === editor,
      }
    })
    rec(
      g,
      '★★ 点击建议只填入草稿并聚焦输入框',
      draft.text.includes('帮我把这个想法搭成画布工作流') && draft.focused,
      JSON.stringify(draft),
    )
    rec(g, '无未捕获异常', errors.length === 0, errors.join(' | '))
  } finally {
    await ctx.close()
  }
}

/** G1205：计划验收标签只属于当前步骤，整张计划卡只保留内容区一层滚动。 */
async function g1205(browser) {
  const g = 'G1205 Agent 计划验收与单层滚动'
  const compact = process.env.SMOKE_VIEWPORT === '1024'
  const viewport = compact
    ? { width: 1024, height: 700 }
    : { width: 1440, height: 900 }
  const theme = process.env.SMOKE_DARK === '1' ? 'dark' : 'light'
  const variant = `${theme}-${viewport.width}`
  const ctx = await newCtx(browser, { viewport })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (error) =>
    pageErrors.push(String(error).slice(0, 200)),
  )
  const stamp = Date.now().toString(36)
  const projectId = `p-g1205-${stamp}`
  const sessionId = `chat-g1205-${stamp}`
  const now = Date.now()
  let planId = ''

  try {
    await page.goto(`${BASE}/projects`, { waitUntil: 'domcontentloaded' })
    await sharedPut(page, 'projects', {
      id: projectId,
      name: 'Agent 计划验收与滚动',
      workbench: 'canvas',
      createdAt: now,
      updatedAt: now,
    })
    planId = `task-plan-g1205-${stamp}`
    const titles = [
      '确认视觉方向',
      '生成首屏主视觉',
      '生成卖点与口味分屏',
      '生成礼盒细节屏',
      '生成送礼场景屏',
      '生成规格收尾屏',
      '整理详情页长图',
      '导出电商主图',
      '导出详情页切片',
      '校验尺寸与命名',
      '整理交付清单',
      '完成最终验收',
    ]
    await sharedPut(page, 'agentSessions', {
      id: sessionId,
      projectId,
      title: '计划验收诊断',
      channelId: '',
      model: 'GPT-6 Astra',
      queuedTurns: [],
      pendingSteers: [],
      taskPlan: {
        id: planId,
        title: '月饼详情页整套视觉工作流',
        steps: titles.map((title, index) => ({
          id: `step-${index + 1}`,
          title,
          detail:
            index === 1
              ? '先检查主体、留白与包装结构，再交给你验收。'
              : undefined,
          status: index === 0 ? 'done' : index === 1 ? 'in_progress' : 'pending',
          ...(index === 1 ? { resultsReadyAt: now + 2 } : {}),
          ...(index >= 1 ? { requiresConfirmation: true } : {}),
        })),
        currentStepId: 'step-2',
        createdAt: now,
        updatedAt: now,
      },
      messages: [
        { role: 'user', content: '检查这轮主视觉结果。', createdAt: now },
        {
          role: 'assistant',
          content: '',
          createdAt: now + 1,
          toolCalls: [{ id: 'review-g1205', name: 'visualReview', args: '{}' }],
        },
        {
          role: 'tool',
          toolCallId: 'review-g1205',
          toolName: 'visualReview',
          content: JSON.stringify({
            ok: true,
            verdict: 'needs_changes',
            summary: '主视觉需要调整留白',
            targetNodeIds: [],
            issues: [
              {
                severity: 'warning',
                category: 'layout',
                problem: '右侧留白过大',
                suggestion: '将主体整体右移',
              },
            ],
            limitations: [],
          }),
        },
        {
          role: 'user',
          content: '再找 100 张淘宝电商主图参考。',
          createdAt: now + 3,
        },
        {
          role: 'assistant',
          content: '',
          createdAt: now + 4,
          toolCalls: [{ id: 'research-g1205', name: 'researchDesign', args: '{}' }],
        },
        {
          role: 'tool',
          toolCallId: 'research-g1205',
          toolName: 'researchDesign',
          content: JSON.stringify({
            ok: true,
            mode: 'image',
            request: { mode: 'image', imageMaxResults: 100, maxResults: 12 },
            searchQueries: ['月饼礼盒 电商主图 排版 文案', '淘宝 京东 商品图 主图'],
            items: [
              {
                id: 'r1',
                title: '电商主图参考 1',
                url: 'https://www.huaban.com/pins/1',
                imageUrl: 'https://cdn.example.com/r1.jpg',
                source: '花瓣',
              },
              {
                id: 'r2',
                title: '电商主图参考 2',
                url: 'https://www.zcool.com.cn/work/2',
                imageUrl: 'https://cdn.example.com/r2.jpg',
                source: '站酷',
              },
            ],
            usedSources: ['花瓣', '站酷'],
            siteStatuses: [
              { site: '花瓣', status: 'ok', itemCount: 48 },
              { site: 'Pinterest', status: 'needs-login', itemCount: 0, note: '需要登录一次' },
            ],
          }),
        },
        {
          role: 'assistant',
          content: '',
          createdAt: now + 5,
          toolCalls: [{ id: 'run-g1205', name: 'runNode', args: '{"nodeIds":["n1"]}' }],
        },
      ],
      createdAt: now,
      updatedAt: now,
    })

    await page.goto(`${BASE}/canvas/${projectId}`, {
      waitUntil: 'domcontentloaded',
    })
    await page
      .locator('[data-canvas-hydrated="true"]')
      .waitFor({ state: 'attached', timeout: 20000 })
    await page.locator('[data-canvas-agent]').click()
    await page
      .locator(`[data-agent-task-plan="${planId}"]`)
      .waitFor({ state: 'visible', timeout: 10000 })
    await page.evaluate(() => {
      document.querySelector('[data-agent-task-plan-dock]')
        ?.scrollIntoView({ block: 'start' })
    })
    await sleep(120)

    const currentText = await page
      .locator('[data-agent-task-step="step-2"]')
      .innerText()
    const futureText = await page
      .locator('[data-agent-task-step="step-3"]')
      .innerText()
    const reviewVisibility = await page.evaluate(() => {
      const review = document
        .querySelector('[data-agent-task-review]')
        ?.getBoundingClientRect()
      const panel = document
        .querySelector('[data-agent-panel]')
        ?.getBoundingClientRect()
      return {
        visible:
          !!review &&
          !!panel &&
          review.top >= panel.top - 1 &&
          review.bottom <= panel.bottom + 1 &&
          review.height > 0,
        reviewTop: review?.top ?? null,
        panelTop: panel?.top ?? null,
      }
    })
    rec(
      g,
      '★★ 结果就绪后直接显示“待你验收”，未来步骤不提前显示',
      currentText.includes('待你验收') &&
        !futureText.includes('完成需验收') &&
        !futureText.includes('待你验收') &&
        (await page.locator('[data-agent-task-review]').count()) === 1 &&
        (await page.locator('[data-agent-task-plan-next]').innerText()).includes(
          '验收通过',
        ) &&
        reviewVisibility.visible,
      `current=${currentText.replace(/\n/g, ' | ')} future=${futureText.replace(/\n/g, ' | ')} review=${JSON.stringify(reviewVisibility)}`,
    )

    const layout = await page.evaluate(() => {
      const content = document.querySelector('[data-agent-content]')
      const planDock = document.querySelector('[data-agent-task-plan-dock]')
      const planSteps = document.querySelector('[data-agent-task-plan] ol')
      if (!(content instanceof HTMLElement) || !(planDock instanceof HTMLElement) ||
        !(planSteps instanceof HTMLElement)) {
        return null
      }
      return {
        contentOverflowY: getComputedStyle(content).overflowY,
        planDockOverflowY: getComputedStyle(planDock).overflowY,
        stepsOverflowY: getComputedStyle(planSteps).overflowY,
        contentScrollable: content.scrollHeight > content.clientHeight + 1,
        planDockFits: planDock.scrollHeight <= planDock.clientHeight + 1,
        stepsFit: planSteps.scrollHeight <= planSteps.clientHeight + 1,
        planInsideContent: content.contains(planDock),
      }
    })
    rec(
      g,
      '★★ 计划卡进入内容滚动区，外层与步骤列表都不再滚',
      !!layout &&
        layout.contentOverflowY === 'auto' &&
        layout.planDockOverflowY === 'visible' &&
        layout.stepsOverflowY === 'visible' &&
        layout.contentScrollable &&
        layout.planDockFits &&
        layout.stepsFit &&
        layout.planInsideContent,
      JSON.stringify(layout),
    )

    const agentText = await page.locator('[data-agent-panel]').innerText()
    rec(
      g,
      '★★ 视觉验收发现问题时不再显示“视觉验收完成”',
      agentText.includes('视觉验收需修改') &&
        !agentText.includes('视觉验收完成'),
    )
    await page.screenshot({
      path: `${OUT}/1205-agent-plan-${variant}.png`,
    })
    const researchStatus = page.locator('[data-agent-research-status]')
    await researchStatus.scrollIntoViewIfNeeded()
    const researchText = await researchStatus.innerText()
    rec(
      g,
      '★★ 调研卡显示目标 / 实收、真实检索词和各站原因',
      researchText.includes('目标 100 张 · 实收 2 张') &&
        researchText.includes('月饼礼盒 电商主图 排版 文案') &&
        researchText.includes('需要登录一次') &&
        (await page.locator('[data-agent-research-site-status]').count()) === 2,
      researchText.replace(/\n/g, ' | '),
    )
    const pendingRun = page.locator('[data-agent-step="runNode"]')
    await pendingRun.scrollIntoViewIfNeeded()
    rec(
      g,
      '★★ 只看到 runNode 调用、还没结果时显示“等待确认后生成”',
      (await pendingRun.innerText()).includes('等待确认后生成') &&
        !(await pendingRun.innerText()).includes('已运行生成'),
    )
    await page.screenshot({
      path: `${OUT}/1205-agent-research-${variant}.png`,
    })
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  } finally {
    await sharedDelete(page, 'agentSessions', sessionId).catch(() => {})
    await sharedDelete(page, 'projects', projectId).catch(() => {})
    await ctx.close()
  }
}

export {
  g95,
  g735,
  g769,
  g798,
  g800,
  g865,
  g1182,
  g1196,
  g1205,
}
