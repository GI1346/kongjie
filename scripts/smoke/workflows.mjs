import { BASE, STORE_BASE, OUT, rec, sleep, solidPngBuffer, gradientPngBuffer, addNodeViaToolbar, resetView, genPanel, panelPrompt, configureGenPanel, pickParam, readRunStatuses, sharedRows, sharedRow, sharedPut, sharedDelete, gotoProjects, panelRunBtn, moveNodeVia, moveNode, placeNode, createProject, configureMockChannel, newCtx, clickBlankCanvas, PNG_IMPORT_BASE64, addGenWithImage, selectSingleNode, fillPanelPromptViaTextarea, waitForAssetCount } from './support.mjs'

/**
 * G73 技能是「设定」不是「动作」（用户 2026-09-24 第 2 条）。
 *
 * 用户口径：「技能这个功能属于是设定，而不是进行 —— 选择好技能之后，
 * 点击生成开始生效。优化和翻译还有反推都是一个预设好的内容，所以点击后
 * 他直接就可以根据里面预设的内容生效」。
 *
 * 这条口径与旧版**相反**：旧版点技能 = 立刻跑一次 LLM（和优化同一类）。
 * 新版点技能 = 只选中，真正生效在**点生成**那一刻。
 *
 * 三件事必须同时成立，少一条都是静默失效：
 *  ① 点技能**不发起** LLM（正文纹丝不动）；
 *  ② 选中状态**看得见**（chip 显示技能名）；
 *  ③ 点生成**真的跑**技能，且结果写回正文；
 *  ④ 对照：优化仍是「点了立刻生效」，没被一起改坏。
 */
async function g73(browser) {
  const g = 'G73 技能即设定'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  const staleSkills = (await sharedRows(page, 'skills', 2000)).filter(
    (row) => row.name === '冒烟技能',
  )
  for (const row of staleSkills) await sharedDelete(page, 'skills', String(row.id))

  // ── 先在技能库建一条技能 ──
  await page.goto(`${BASE}/skills`, { waitUntil: 'networkidle' })
  await sleep(700)
  /*
   * 用稳定锚点 `data-skills-new`，不按按钮文案找。
   * 技能库 2026-09-25 被抽成 `SkillsPanel`（/skills 与后台中枢共用），
   * 顶栏结构随之变过 —— 文案匹配在这种重构下很脆，
   * 而锚点是组件契约的一部分。
   */
  await page.locator('[data-skills-new]').click()
  await sleep(500)
  await page.locator('[data-skill-name]').fill('冒烟技能')
  await page.locator('[data-skill-content]').fill('把这段文字改写成一句诗。只输出结果。')
  await page.locator('[data-skill-save]').click()
  await sleep(900)
  const createdSkillCard = page
    .locator('[data-skill-item][data-skill-source="user"]', { hasText: '冒烟技能' })
    .first()
  const createdSkillId = await createdSkillCard.getAttribute('data-skill-item')
  rec(
    g,
    '技能库里建出一条技能',
    (await createdSkillCard.count()) === 1,
  )

  // ── 回画布，建提示词节点 ──
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(1000)

  const promptNode = page.locator('[data-node-type="prompt"]').first()
  await genPanel(page, promptNode)
  const panel = page.locator('[data-creation-panel]')
  // 提示词节点已无平台 chip（用户 2026-09-27 第 8 轮）
  await sleep(200)
  await pickParam(panel, 'model', 'GPT-6 Astra')
  await sleep(250)

  // 写正文
  {
    const ta = panelPrompt(panel)
    await ta.click()
    await ta.fill('今天天气很好')
    await ta.blur()
    await sleep(600)
  }
  const bodyText = async () => (await promptNode.innerText()).replace(/\s+/g, '')
  rec(g, '（基线）正文是面板里写的那句', (await bodyText()).includes('今天天气很好'))

  // ── ① 点技能：只选中，不跑 LLM ──
  const skillChip = panel.locator('[data-panel-skill-chip]')
  await skillChip.click()
  await sleep(400)
  const items = panel.locator('[data-panel-skill-popup] [data-panel-skill-item]')
  const createdSkill = items.filter({ hasText: '冒烟技能' }).first()
  rec(
    g,
    '技能列表里有刚建的那条（内置技能也同时在列）',
    (await items.count()) >= 2 && (await createdSkill.count()) === 1,
    `${await items.count()} 条`,
  )
  await createdSkill.click()
  await sleep(1200)

  rec(
    g,
    '★ ① 选中的技能名显示在按钮上（选中状态可见）',
    (await skillChip.innerText()).replace(/\s+/g, '') === '冒烟技能',
    await skillChip.innerText(),
  )
  rec(
    g,
    '★★ ② 点技能**不发起** LLM：正文纹丝不动（技能是设定不是动作）',
    !(await bodyText()).includes('mock:') && (await bodyText()).includes('今天天气很好'),
    (await promptNode.innerText()).slice(0, 40),
  )

  // ── ③ 点生成：技能此时才生效 ──
  await panel.locator('[data-panel-run]').first().evaluate((el) => el.click())
  let applied = false
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    if ((await bodyText()).includes('mock:')) {
      applied = true
      break
    }
  }
  rec(
    g,
    '★★ ③ 点生成后技能真的跑了，结果写进正文',
    applied,
    (await promptNode.innerText()).slice(0, 50),
  )

  // ── ④ 对照：优化仍是「点了立刻生效」 ──
  await genPanel(page, promptNode)
  const p2 = page.locator('[data-creation-panel]')
  const before = await bodyText()
  const optBtn = p2.locator('[data-panel-prompt-tools] button', { hasText: '优化' })
  await optBtn.click()
  let changed = false
  for (let i = 0; i < 40; i += 1) {
    await sleep(500)
    if ((await bodyText()) !== before) {
      changed = true
      break
    }
  }
  rec(g, '★ ④ 对照：优化点了立刻生效（不需要再点生成）', changed)

  if (createdSkillId) await sharedDelete(page, 'skills', createdSkillId)
  await page.screenshot({ path: `${OUT}/89-g73-skill-as-setting.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G82 技能库两层结构（产品文档 §7A；用户 2026-09-27 第 9 轮第 1 / 2 条）。
 *
 * 文档早就写明「卡片浏览 → 点击卡片编辑」，代码此前却是单层的「左列表 + 右编辑」。
 * 本组钉四件事：
 *  ① 浏览层是**卡片**，有分类筛选 / 搜索 / 新建 / 导入；
 *  ② 页面**没有「← 返回」**（导航归侧栏，用户第 2 条）；
 *  ③ 点卡片进第二层编辑，第二层有「返回浏览」；
 *  ④ ★ 返回浏览层时，搜索与筛选项**不丢**（文档 §7A.1 明确要求）。
 */
async function g82(browser) {
  const g = 'G82 LibTV 技能库'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /**
   * 隔离矩阵里每组从空库开始；“添加到 Agent”需要已有画布宿主接收技能。
   * 先建项目再回技能库，避免本组依赖前一组恰好留下一个画布。
   */
  await createProject(page)
  const skillTargetCanvasUrl = page.url()
  await page.goto(`${BASE}/skills`, { waitUntil: 'networkidle' })
  await sleep(700)
  await page.setViewportSize({ width: 1440, height: 900 })
  await sleep(350)
  const favoritesBefore = await sharedRow(page, 'presets', 'skill:favorites')
  const defaultSkillBefore = await sharedRow(page, 'presets', 'agent:skill')
  let copiedSkillId = null

  /**
   * ★★ 三层各自居中（用户 2026-09-28：「技能库的 UI 也要居中，不要左对齐」）。
   * 只看「有没有 max-width」不够 —— 少了 `margin-inline:auto` 一样定宽却是贴左。
   * 所以逐层量**内容舞台中心**与 `[data-app-workspace]` 中心的偏差。
   */
  const centerOffset = (sel) =>
    page.evaluate(
      ([stageSel, wsSel]) => {
        const stage = document.querySelector(stageSel)
        const ws = document.querySelector(wsSel)
        if (!stage || !ws) return null
        const a = stage.getBoundingClientRect()
        const b = ws.getBoundingClientRect()
        return Math.abs((a.left + a.right) / 2 - (b.left + b.right) / 2)
      },
      [sel, '[data-app-workspace]'],
    )

  rec(g, '浏览层与居中舞台在 DOM', (await page.locator('[data-skills-browser]').count()) === 1 && (await centerOffset('[data-skills-browser-stage]')) <= 2)
  const widthUse = await page.evaluate(() => {
    const stage = document.querySelector('[data-skills-browser-stage]')
    const workspace = document.querySelector('[data-app-workspace]')
    if (!stage || !workspace) return 0
    return stage.getBoundingClientRect().width / workspace.getBoundingClientRect().width
  })
  rec(g, '★★ 技能库占满右侧工作区，不再收窄居中', widthUse > 0.9, `占比=${widthUse.toFixed(3)}`)

  const sources = await page
    .locator('[data-skills-source-tab]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-skills-source-tab')))
  rec(g, '★ 一级分全部 / 内置 / LibTV / 即梦 / 我的技能', JSON.stringify(sources) === JSON.stringify(['all', 'builtin', 'libtv', 'jimeng', 'mine']), sources.join(','))

  await page.locator('[data-skills-source-tab="mine"]').click()
  await sleep(400)
  const mineCardText = await page
    .locator('[data-skill-item]')
    .evaluateAll((els) => els.map((el) => el.textContent ?? ''))
  const externalDirectorSkills = [
    '画面生成导演',
    '视频生成导演',
    '音频生成导演',
    '剧情宫格导演',
  ]
  rec(
    g,
    '★★ 外部 Skill 核心四项已落为轻画内置技能',
    externalDirectorSkills.every((name) =>
      mineCardText.some((text) => text.includes(name)),
    ),
    externalDirectorSkills
      .filter((name) => !mineCardText.some((text) => text.includes(name)))
      .join(',') || externalDirectorSkills.join(','),
  )
  await page.locator('[data-skills-source-tab="libtv"]').click()
  await sleep(350)

  const categories = await page
    .locator('[data-skills-filter]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-skills-filter')))
  rec(
    g,
    '★★ LibTV 使用 v2 内容分类，不再出现旧分类',
    JSON.stringify(categories) ===
      JSON.stringify([
        '全部',
        '图像创作',
        '视频创作',
        '人物角色',
        '电商品牌',
        '影视剧情',
        '动漫游戏',
        '音频音乐',
        '文案策划',
        '后期工具',
      ]),
    categories.join(','),
  )
  const categoryRows = await page
    .locator('[data-skills-filter]')
    .evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().top))).size)
  rec(g, '★★ 分类在宽屏下不超过两行且不被搜索框挤压', categoryRows <= 2, `行数=${categoryRows}`)

  const libtvCards = page.locator('[data-skill-source="libtv"]')
  rec(g, '★★ LibTV 首批卡片真实出现', (await libtvCards.count()) >= 3, `cards=${await libtvCards.count()}`)
  rec(
    g,
    '★★ LibTV 浏览层只展示带正文的 Skill，不再夹杂目录占位卡',
    (await page.locator('[data-skill-runnable="false"]').count()) === 0 &&
      (await page.getByText('暂无正文', { exact: false }).count()) === 0,
  )
  const firstRowY = await libtvCards.evaluateAll((els) =>
    els.slice(0, 3).map((el) => Math.round(el.getBoundingClientRect().top)),
  )
  rec(g, '★★ 桌面端按三列排版', new Set(firstRowY).size === 1, `y=${firstRowY.join(',')}`)

  const firstCard = libtvCards.first()
  await firstCard.hover()
  await sleep(180)
  const actionOpacity = await firstCard
    .locator('[data-skill-hover-actions]')
    .evaluate((el) => getComputedStyle(el).opacity)
  rec(
    g,
    '★★ 悬停后右上角出现收藏与使用',
    Number(actionOpacity) > 0.9 &&
      (await firstCard.locator('[data-skill-card-favorite]').count()) === 1 &&
      (await firstCard.locator('[data-skill-card-use]').count()) === 1,
    `opacity=${actionOpacity}`,
  )

  // 找一条确定有正文、且带画布案例的影视 Skill。
  await page.locator('[data-skills-filter="影视剧情"]').click()
  await page.locator('[data-skills-search]').fill('分镜升镜师')
  await sleep(350)
  const detailCard = page.locator('[data-skill-source="libtv"]', { hasText: '分镜升镜师' }).first()
  rec(g, '★ 可搜索到带正文的 Skill', (await detailCard.count()) === 1)
  await detailCard.dblclick()
  await sleep(500)
  rec(
    g,
    '★★ 双击打开详情灯箱而不是编辑表单',
    (await page.locator('[data-skill-detail]').count()) === 1 &&
      (await page.locator('[data-skill-editor]').count()) === 0,
  )
  rec(
    g,
    '★★ 示例右上角保留媒体类型标志',
    (await page.locator('[data-skill-detail-media-type]').count()) === 1,
  )
  const caseHref = await page.locator('[data-skill-detail-canvas-case]').getAttribute('href')
  rec(
    g,
    '★★ 预览左上角有「创作详情」画布案例链接',
    !!caseHref?.includes('/canvas/chat-share?shareId='),
    caseHref ?? '无',
  )
  await page
    .locator('[data-skill-detail-body]')
    .waitFor({ state: 'visible', timeout: 10000 })
    .catch(() => {})
  rec(
    g,
    '★★ 详情按需读取真实 Skill 正文',
    (await page.locator('[data-skill-detail-body]').count()) === 1 &&
      (await page.locator('[data-skill-detail-body]').innerText()).length > 100,
  )

  await page.locator('[data-skill-detail-close]').click()
  await page.locator('[data-skills-filter]').first().click()
  await page.locator('[data-skills-search]').fill('AIGC TVC Dir')
  await sleep(350)
  const multiFileCard = page.locator('[data-skill-source="libtv"]', { hasText: 'AIGC TVC Dir' }).first()
  await multiFileCard.dblclick()
  await page.locator('[data-skill-detail-body]').waitFor({ state: 'visible', timeout: 10000 })
  const multiFileCount = await page.locator('[data-skill-file-count]').innerText()
  await page.locator('[data-skill-file-trigger]').click()
  await page.locator('[data-skill-file-menu]').waitFor({ state: 'visible' })
  rec(
    g,
    '★★ 多文件 Skill 按真实 MD 文件分开列出',
    multiFileCount.includes('21') &&
      (await page.locator('[data-skill-file-option]').count()) === 21,
    multiFileCount,
  )
  const mainBodyBeforeFileSwitch = await page.locator('[data-skill-detail-body]').innerText()
  await page.locator('[data-skill-file-option="references/audio-policy.md"]').click()
  await page
    .locator('[data-skill-file-content="references/audio-policy.md"]')
    .waitFor({ state: 'visible' })
  rec(
    g,
    '★★ 选择附件后只切换该 MD 的正文',
    (await page.locator('[data-skill-detail-body]').innerText()) !== mainBodyBeforeFileSwitch,
  )
  await page.locator('[data-skill-view="json"]').click()
  await page.locator('[data-skill-detail-json]').waitFor({ state: 'visible' })
  const multiFileJson = await page.locator('[data-skill-detail-json]').innerText()
  rec(
    g,
    '★★ JSON 视图包含完整文件对象',
    multiFileJson.includes('"SKILL.md"') &&
      multiFileJson.includes('references/audio-policy.md'),
  )
  await page.locator('[data-skill-detail-close]').click()
  await page.locator('[data-skills-search]').fill('分镜升镜师')
  await sleep(350)
  await page.locator('[data-skill-source="libtv"]', { hasText: '分镜升镜师' }).first().dblclick()
  await page.locator('[data-skill-detail-body]').waitFor({ state: 'visible', timeout: 10000 })

  await page.locator('[data-skill-detail-favorite]').click()
  await sleep(250)
  rec(
    g,
    '★ 详情收藏状态可切换',
    (await page.locator('[data-skill-detail-favorite]').getAttribute('aria-pressed')) === 'true',
  )

  await page.locator('[data-skill-detail-add-agent]').click()
  await sleep(1000)
  rec(
    g,
    '★★ 添加到 Agent 后按需落成用户技能并交给当前画布',
    /已将「分镜升镜师」交给 Agent/.test(
      await page.locator('[data-skills-action-notice]').innerText(),
    ),
    await page.locator('[data-skills-action-notice]').innerText().catch(() => '无提示'),
  )
  await page.locator('[data-skill-detail-close]').click()
  await sleep(300)

  await page.locator('[data-skills-source-tab="mine"]').click()
  await page.locator('[data-skills-search]').fill('分镜升镜师')
  await sleep(400)
  const copiedCard = page.locator('[data-skill-source="user"]', { hasText: '分镜升镜师' }).first()
  copiedSkillId = await copiedCard.getAttribute('data-skill-item')
  rec(
    g,
    '★★ LibTV 技能只在「使用」时落到我的技能，不批量写 704 行',
    (await copiedCard.count()) === 1,
  )

  // 新建 / 编辑 / 删除仍保留。
  await page.locator('[data-skills-search]').fill('')
  await page.locator('[data-skills-new]').click()
  await sleep(400)
  rec(g, '★ 点「新建」直接进第二层编辑（不是先落一条空技能）', (await page.locator('[data-skill-editor]').count()) === 1)
  rec(g, '★★ 编辑层有居中舞台且水平居中', (await page.locator('[data-skill-editor-stage]').count()) === 1 && (await centerOffset('[data-skill-editor-stage]')) <= 2, `offset=${await centerOffset('[data-skill-editor-stage]')}`)
  rec(g, '★★ 编辑层有「返回浏览」且没有页面级返回按钮', (await page.locator('[data-skills-back]').count()) === 1)
  /**
   * 名字取满上限（24 字，含搜索词「两层冒烟」以复用后面的搜索断言），
   * 说明也填长 —— 用来验证长文本在卡片里换行，不撑破容器。
   */
  const longName = '两层冒烟'.repeat(6)
  const longDesc =
    '这是一段很长的技能说明，用来验证说明文字在卡片容器内自动换行，不会横向溢出把卡片撑破，也不会盖住下方的元信息。'
  await page.locator('[data-skill-name]').fill(longName)
  await page.locator('[data-skill-desc]').fill(longDesc)
  await page.locator('[data-skill-content]').fill('只输出结果。')
  await page.locator('[data-skill-save]').click()
  await sleep(900)
  rec(g, '保存后回到浏览层', (await page.locator('[data-skills-browser]').count()) === 1)
  const userCards = page.locator('[data-skill-item][data-skill-source="user"]')
  rec(g, '★ 新技能以卡片形式出现', (await userCards.count()) >= 1)
  /**
   * ★★ 长名字 / 长说明不溢出容器：卡片本身与两个文本节点都要满足
   * `scrollWidth <= clientWidth + 1`（留 1px 给亚像素取整）。
   */
  const overflow = await userCards.first().evaluate((el) => {
    const bad = []
    for (const node of [el, ...el.querySelectorAll('span')]) {
      if (node.scrollWidth > node.clientWidth + 1) {
        bad.push(`${node.className || node.tagName}:${node.scrollWidth}>${node.clientWidth}`)
      }
    }
    return bad
  })
  rec(g, '★★ 超长技能名 / 说明在卡片内换行不溢出', overflow.length === 0, overflow.join(' | '))

  /**
   * ★★ 搜索 / 筛选跨层保留。先设搜索词与筛选，进编辑再返回，
   * 两个状态都必须还在 —— 否则用户每次从编辑层回来都要重设一遍。
   */
  await page.locator('[data-skills-search]').fill('两层冒烟')
  await sleep(350)
  const targetUserCard = page.locator('[data-skill-source="user"]', { hasText: '两层冒烟' }).first()
  await targetUserCard.dblclick()
  await sleep(450)
  rec(g, '★ 用户技能双击也先进入详情', (await page.locator('[data-skill-detail]').count()) === 1)
  await page.locator('[data-skill-detail-edit]').click()
  await sleep(450)
  rec(g, '★ 详情内保留用户技能编辑入口', (await page.locator('[data-skill-editor]').count()) === 1)
  await page.locator('[data-skills-back]').click()
  await sleep(450)
  const kept = await page.evaluate(() => {
    const search = document.querySelector('[data-skills-search]')
    const source = document.querySelector('[data-skills-source-tab][aria-selected="true"]')
    return { query: search ? search.value : null, source: source?.getAttribute('data-skills-source-tab') ?? null }
  })
  rec(
    g,
    '★★ 返回浏览层时搜索与来源分组都保留',
    kept.query === '两层冒烟' && kept.source === 'mine',
    `query=${kept.query} source=${kept.source}`,
  )

  await targetUserCard.dblclick()
  await sleep(450)
  await page.locator('[data-skill-detail-edit]').click()
  await sleep(350)
  await page.locator('[data-skill-remove]').click()
  await sleep(250)
  await page.locator('[data-skill-remove-yes]').click()
  await sleep(800)
  rec(
    g,
    '删除后回浏览层且目标卡片消失',
    (await page.locator('[data-skills-browser]').count()) === 1 &&
      (await page.locator('[data-skill-source="user"]', { hasText: '两层冒烟' }).count()) === 0,
  )

  // 第三层（功能预设词）同样要居中
  await page.locator('[data-skills-search]').fill('')
  await sleep(300)
  await page.locator('[data-skills-presets]').click()
  await sleep(450)
  rec(g, '★★ 预设词层有居中舞台且水平居中', (await page.locator('[data-presets-stage]').count()) === 1 && (await centerOffset('[data-presets-stage]')) <= 2, `offset=${await centerOffset('[data-presets-stage]')}`)
  rec(g, '预设词层有「返回浏览」', (await page.locator('[data-presets-back]').count()) === 1)
  await page.locator('[data-presets-back]').click()
  await sleep(350)

  await page.locator('[data-skills-source-tab="libtv"]').click()
  await page.locator('[data-skills-filter="全部"]').click()
  await page.setViewportSize({ width: 1024, height: 700 })
  await sleep(350)
  const responsive = await page.evaluate(() => ({
    noOverflow: document.documentElement.scrollWidth <= innerWidth,
    y: [...document.querySelectorAll('[data-skill-source="libtv"]')]
      .slice(0, 3)
      .map((el) => Math.round(el.getBoundingClientRect().top)),
  }))
  rec(
    g,
    '★ 1024 宽保持三列且无横向溢出',
    responsive.noOverflow &&
      responsive.y.length >= 3 &&
      new Set(responsive.y.slice(0, 3)).size === 1,
    JSON.stringify(responsive),
  )
  await page.setViewportSize({ width: 1280, height: 800 })
  await sleep(300)

  /**
   * 单技能接入的终点不是「复制成功」，而是**回到原画布后 Agent 输入框
   * 真的出现这条技能 chip**。不能新建项目，否则 handoff 会被留给另一个 projectId。
   */
  await page.locator('[data-sidebar-item="/canvas"]').click()
  await page.waitForURL(skillTargetCanvasUrl)
  await page
    .waitForSelector('[data-canvas-hydrated="true"]', { state: 'attached', timeout: 20000 })
    .catch(() => {})
  await page.locator('[data-canvas-agent]').click()
  await sleep(800)
  const restoredSkillChips = await page
    .locator('[data-agent-input] [data-mention-kind="skill"]')
    .count()
  rec(
    g,
    '★★ 技能 handoff 只在回到原画布后进入 Agent 输入框',
    restoredSkillChips === 1,
    `skillChips=${restoredSkillChips}`,
  )

  // 冒烟库是组间共享的：把本组创建的默认技能、收藏和用户技能恢复原状。
  if (copiedSkillId) await sharedDelete(page, 'skills', copiedSkillId)
  if (defaultSkillBefore) await sharedPut(page, 'presets', defaultSkillBefore)
  else await sharedDelete(page, 'presets', 'agent:skill')
  if (favoritesBefore) await sharedPut(page, 'presets', favoritesBefore)
  else await sharedDelete(page, 'presets', 'skill:favorites')

  await page.screenshot({ path: `${OUT}/98-g82-skills-two-level.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G94 内置技能与用户技能分表（产品文档 §7A.2 / §7A.3，2026-10-01）。
 */
async function g94(browser) {
  const g = 'G94 内置技能分表'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await page.goto(`${BASE}/skills`, { waitUntil: 'networkidle' })
  await sleep(700)

  await page.locator('[data-skills-source-tab="jimeng"]').click()
  await sleep(400)
  const builtinCards = page.locator('[data-skill-item][data-skill-source="builtin"]')
  const builtinCount = await builtinCards.count()
  rec(g, '★★「即梦」第二类只收即梦 Skill 包 7 个', builtinCount === 7, `即梦=${builtinCount}`)
  /**
   * ★★ 技能卡要带**图片 / 效果位**（用户 2026-10-02：「我项目的 skill 菜单也要有图片、
   * 效果的展示，不能单单是一个框里面加上内容」）。
   *
   * 图从技能 frontmatter 的 `image:` 来；现在都是占位（用户说「可以留空，后期我
   * 自己添加」），所以判据是**每张卡都有一位**，不是「有图」。
   */
  const skillShots = await page
    .locator('[data-skill-item][data-skill-source="builtin"] [data-skill-shot]')
    .count()
  rec(
    g,
    '★★ 技能卡带图片 / 效果位（可留空，后期自己补图）',
    skillShots >= builtinCount,
    `图位=${skillShots} 卡片=${builtinCount}`,
  )
  if (builtinCount === 0) {
    await ctx.close()
    return
  }

  const builtinNames = await builtinCards.evaluateAll((els) =>
    els.map((e) => (e.querySelector('[class*="cardName"]')?.textContent ?? '').trim()),
  )
  const jimengNames = [
    'TVC 商业广告视频创作流程',
    '创作分镜',
    '即梦视频创作标准工作流程',
    '品牌 Logo 设计与生图',
    '电商产品套图设计与生图',
    '营销海报设计与生图',
    '视频反解',
  ]
  const missingNames = jimengNames.filter((n) => !builtinNames.includes(n))
  rec(
    g,
    '★★ 即梦 Skill 包 7 个技能名都在内置列表里',
    missingNames.length === 0,
    missingNames.length === 0 ? `共 ${builtinNames.length} 个内置` : `缺少=${missingNames.join('、')}`,
  )

  // 两个「完整版」技能：正文里必须带 references 全文 —— 运行时只吃一份系统指令，
  // 不合并的话那些 references 永远不会被加载。
  for (const c of [
    { name: '创作分镜', must: ['版本 v1.9', '安全运镜'] },
    { name: 'TVC 商业广告视频创作流程', must: ['TVC 广告片全流程创作 Skill', '阶段规范'] },
  ]) {
    await page.locator('[data-skill-source="builtin"]', { hasText: c.name }).first().dblclick()
    await sleep(450)
    const content = await page.locator('[data-skill-detail-body]').innerText()
    const missing = c.must.filter((m) => !content.includes(m))
    rec(
      g,
      `★★「${c.name}」详情正文已内置 references 全文`,
      missing.length === 0,
      missing.length ? `缺=${missing.join('、')}` : `${content.length} 字`,
    )
    await page.locator('[data-skill-detail-close]').click()
    await sleep(350)
  }

  const builtinCard = builtinCards.first()
  const builtinId = await builtinCard.getAttribute('data-skill-item')
  await builtinCard.dblclick()
  await sleep(450)
  rec(g, '★ 内置技能双击先进入详情', (await page.locator('[data-skill-detail]').count()) === 1)
  await page.locator('[data-skill-detail-edit]').click()
  await sleep(450)

  const nameInput = page.locator('[data-skill-name]')
  const contentInput = page.locator('[data-skill-content]')
  const defaultName = await nameInput.inputValue()
  const defaultContent = await contentInput.inputValue()
  const readonlyState = await page.evaluate(() => {
    const name = document.querySelector('[data-skill-name]')
    const content = document.querySelector('[data-skill-content]')
    const mode = document.querySelector('[data-skill-inputmode]')
    return {
      readOnly: name instanceof HTMLInputElement && name.readOnly,
      contentReadOnly: content instanceof HTMLTextAreaElement && content.readOnly,
      selectDisabled: mode instanceof HTMLSelectElement && mode.disabled,
    }
  })
  rec(
    g,
    '★★ 内置技能打开即只读（名称 / 正文 / 输入类型不可改）',
    readonlyState.readOnly && readonlyState.contentReadOnly && readonlyState.selectDisabled,
    JSON.stringify(readonlyState),
  )
  rec(
    g,
    '★ 内置技能提供「复制为我的技能」，不提供直接保存 / 删除',
    (await page.locator('[data-skill-copy]').count()) === 1 &&
      (await page.locator('[data-skill-save]').count()) === 0 &&
      (await page.locator('[data-skill-remove]').count()) === 0,
  )

  await page.locator('[data-skill-copy]').click()
  await sleep(700)
  rec(
    g,
    '★★ 复制后切到我的技能编辑态（可编辑）',
    (await page.locator('[data-skill-editor]').getAttribute('data-skill-readonly')) === 'false' &&
      (await page.locator('[data-skill-save]').count()) === 1,
  )

  await page.locator('[data-skill-name]').fill('内置副本冒烟')
  await page.locator('[data-skill-content]').fill('这是用户改过的副本正文。')
  await page.locator('[data-skill-save]').click()
  await sleep(900)
  rec(g, '保存副本后回到浏览层', (await page.locator('[data-skills-browser]').count()) === 1)

  await page.locator(`[data-skill-item="${builtinId}"]`).dblclick()
  await sleep(450)
  await page.locator('[data-skill-detail-edit]').click()
  await sleep(350)
  rec(
    g,
    '★★ 用户副本已改，内置默认正文不变',
    (await page.locator('[data-skill-content]').inputValue()) === defaultContent &&
      (await page.locator('[data-skill-copy-note]').count()) === 1,
    `内置=${defaultName}`,
  )
  rec(g, '★ 已有副本时出现「恢复默认」', (await page.locator('[data-skill-restore]').count()) === 1)

  await page.locator('[data-skill-restore]').click()
  await sleep(200)
  await page.locator('[data-skill-restore-yes]').click()
  await sleep(800)
  rec(g, '恢复默认后给出状态提示', (await page.locator('[data-skill-notice]').count()) === 1)
  const skillTone = await page.locator('[data-skill-notice]').getAttribute('data-skill-notice')
  const skillRole = await page.locator('[data-skill-notice]').getAttribute('role')
  rec(
    g,
    '★★ 技能页的状态提示按语气播报（成功走 role=status，不是一律 alert）',
    skillTone === 'ok' && skillRole === 'status',
    `kind=${skillTone} role=${skillRole}`,
  )

  await page.locator('[data-skills-back]').click()
  await sleep(350)
  await page.locator('[data-skills-source-tab="mine"]').click()
  await sleep(350)
  const restoredCard = page.locator('[data-skill-source="user"]', { hasText: defaultName }).first()
  await restoredCard.dblclick()
  await sleep(450)
  await page.locator('[data-skill-detail-edit]').click()
  await sleep(350)
  rec(
    g,
    '★★ 用户副本恢复成内置默认（名称与正文都回到默认）',
    (await page.locator('[data-skill-name]').inputValue()) === defaultName &&
      (await page.locator('[data-skill-content]').inputValue()) === defaultContent,
  )

  await page.locator('[data-skill-remove]').click()
  await sleep(200)
  await page.locator('[data-skill-remove-yes]').click()
  await sleep(700)
  await page.locator('[data-skills-source-tab="jimeng"]').click()
  await sleep(350)
  rec(
    g,
    '清理副本后内置技能仍在',
    (await page.locator(`[data-skill-item="${builtinId}"]`).count()) === 1,
  )

  await page.screenshot({ path: `${OUT}/110-g94-builtin-skills.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G110 切走项目再回来：正在跑的生成**状态与结果都还在**（用户 2026-10-06）
 *
 * 用户原话：「我替换不同的项目的时候，之前正在进行中的生成节点的生成状态会消失，
 * 不知道是否停止了还是怎么回事」。
 *
 * 根因两层，缺一层都解释不完整：
 *  ① 画布子树用 `key={projectId}` 挂载 ⇒ 切项目 = **卸载重挂**，而「正在跑」的状态
 *     原是组件 `useState` —— 一卸载就没了；
 *  ② **运行并没有停**：引擎带着旧 store 的引用继续跑完、把结果写进旧实例。回来时拿到的是
 *     另一个 store，于是既没有转圈、也等不到那张图，用户完全无从判断。
 *
 * 所以这一组必须先让生成**跑起来且还没跑完**再切走（mock 的「慢速测试图」4000ms 钩子）。
 * 切一个来回只要几百毫秒 —— 用 800ms 那条钩子的话，修好前后长得一模一样。
 *
 * **必须是 SPA 内导航**（点侧栏「项目」再点回项目卡），不能 `page.goto`：
 * 后者是整页刷新，运行时会真的重建，那是另一回事。
 */
async function g110(browser) {
  const g = 'G110 切项目不丢生成状态'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  const projectId = page.url().split('/canvas/')[1]
  await sleep(900)

  /** ① 触发一次**慢**生成，并确认它真的进了「生成中」 */
  const src = page.locator('[data-node-type="generation"]').first()
  const srcId = await src.getAttribute('data-node-id')
  const panel = await genPanel(page, src)
  await configureGenPanel(page, panel, '慢速测试图 一只猫')
  await panel.locator('[data-panel-run]').click()
  const runningSel = `[data-node-id="${srcId}"] [data-node-status="running"]`
  let started = false
  for (let i = 0; i < 30; i += 1) {
    if ((await page.locator(runningSel).count()) > 0) {
      started = true
      break
    }
    await sleep(100)
  }
  rec(g, '★ 生成真的跑起来了（节点上出现「生成中」）', started)

  /** ② 切到项目页，再用项目卡切回来（SPA 内导航） */
  await page.locator('[data-app-sidebar] a[href="/projects"]').click()
  await page.waitForURL(/\/projects/)
  rec(g, '★ 已经离开画布（切到项目页）', page.url().includes('/projects'))
  await page.locator(`[data-project-card="${projectId}"]`).click()
  await page.waitForURL(/\/canvas\//)
  await sleep(400)

  /**
   * ③ **回来时状态还在** —— 这一条就是用户报的 bug。
   * 老实现（「正在跑」是组件 `useState`）在这里必红：转圈已经没了。
   */
  rec(
    g,
    '★★ 切回来时节点**仍显示「生成中」**（不是静默消失）',
    (await page.locator(runningSel).count()) > 0,
  )

  /** ④ 而且**不用刷新**，跑完的图会自己出现（结果写进了同一个 store 实例） */
  let hasAsset = false
  for (let i = 0; i < 80; i += 1) {
    if ((await page.locator(`[data-node-id="${srcId}"] [data-node-asset]`).count()) > 0) {
      hasAsset = true
      break
    }
    await sleep(250)
  }
  rec(g, '★★ 不用刷新页面，跑完的图自己出现在回来后的画布上', hasAsset)
  await page.screenshot({ path: `${OUT}/139-g110-switch-back.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

/**
 * G114 我的素材页 · 全部历史与复制（对账 #264）。
 *
 * 用户第 8 条 + 同日答复定下的东西，逐条验：
 * ① 生成历史**含未收藏**；无产物 RunRecord 保留在底层但不再显示成素材；
   * ② 顶部类型档（全部 / 图 / 视频 / 音频）已在 2026-10-14 按用户口径移除；
 * ③ 左侧快速筛选（收藏内容 / 最近 7 天）与模型生成分组（**能当筛选器用**）；
 * ④ 分组方式：日期分组 / 模型分组；
 * ⑤ 网格 / 列表切换；
 * ⑥ 历史里的图能**顺手收藏**；
 * ⑦ 详情里**色值与提示词都能点击复制**，提示词框右上角另有复制按钮。
 *
 * 种子刻意铺开：两个模型（Veo 1 张成图 + 1 条失败、Nano Banana 2 两张，其中一张 10 天前），
 * 收藏 1 张、未收藏 2 张 —— 这样"快捷筛选 / 模型筛选 / 日期分组 / 计数"四件事都有真数据可比。
 */
async function g114(browser) {
  const g = 'G114 全部历史'
  const ctx = await newCtx(browser, {
    // 剪贴板断言要读回写进去的内容（用户要的"点击复制"必须能验到底，而不是只看按钮在不在）
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await page.goto(`${BASE}/projects`, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-project-card], [data-template="blank"]').first().waitFor({
    state: 'visible',
    timeout: 20_000,
  })
  await sleep(500)

  await page.evaluate(async ({ pngB64 }) => {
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
    const bytes = new Uint8Array(await (await fetch(`data:image/png;base64,${pngB64}`)).arrayBuffer())
    const now = Date.now()
    const hour = 60 * 60 * 1000
    const day = 24 * hour

    await put('projects', [{ id: 'p-h', name: '画布', workbench: 'canvas', createdAt: now, updatedAt: now }])
    await put('assets', [
      { id: 'h-img', hash: 'h-img', mime: 'image/png', bytes, width: 1024, height: 576 },
      { id: 'h-vid', hash: 'h-vid', mime: 'video/mp4', bytes, width: 1280, height: 720 },
      { id: 'h-old', hash: 'h-old', mime: 'image/png', bytes, width: 512, height: 512 },
    ])
    await fetch(`${STORE_BASE}/tx`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ops: ['h-img', 'h-vid', 'h-old', 'h-lib-only'].map((id) => ({
          kind: 'delete',
          table: 'assetLibrary',
          id,
        })),
      }),
    })
    await put('assetLibrary', [
      {
        id: 'h-img',
        hash: 'h-img',
        mime: 'image/png',
        bytes: 100,
        width: 1024,
        height: 576,
        savedAt: now - hour,
        prompt: '月光下的猫',
        model: 'Nano Banana 2',
        ratio: '16:9',
        quality: 'high',
        channelId: 'ch-a',
      },
    ])
    const run = (id, outputHashes, sentModel, createdAt, prompt, status = 'succeeded') => ({
      id,
      nodeId: `n-${id}`,
      projectId: 'p-h',
      version: 1,
      createdAt,
      status,
      inputs: [],
      params: { prompt, model: sentModel, ratio: '16:9', quality: 'high' },
      outputHashes,
      fingerprint: `fp-${id}`,
      taskId: `t-${id}`,
      durationMs: 10,
      sentChannelId: 'ch-a',
      sentModel,
    })
    await put('runRecords', [
      run('r1', ['h-img'], 'Nano Banana 2', now - hour, '月光下的猫'),
      run('r2', ['h-vid'], 'Veo', now - 2 * hour, '奔跑的狗'),
      run('r3', [], 'Veo', now - 30 * 60 * 1000, '被拦截的提示词', 'failed'),
      run('r4', ['h-old'], 'Nano Banana 2', now - 10 * day, '很久以前的一张'),
    ])
  }, { pngB64: solidPngBuffer(64, 36).toString('base64') })

  await page.goto(`${BASE}/assets`, { waitUntil: 'networkidle' })
  await sleep(900)

  const cardCount = () => page.locator('[data-asset-card]').count()
  rec(
    g,
    '★★ 默认仍显示未收藏的有产物历史；失败 RunRecord 不再生成素材卡',
    (await page.locator('[data-asset-card="h-img"]').count()) === 1 &&
      (await page.locator('[data-asset-card="h-vid"]').count()) === 1 &&
      (await page.locator('[data-asset-card="h-old"]').count()) === 1 &&
      (await page.locator('[data-history-failed]').count()) === 0,
    `cards=${await cardCount()} failed=${await page.locator('[data-history-failed]').count()}`,
  )
  await page.screenshot({ path: `${OUT}/114-g114-history-list.png` })

  /**
   * ② 顶部「素材类型」筛选在 2026-10-14 按用户口径移除（「这个素材的筛选可以不用了，
   * 多余了」）。这里钉住"它真的不在了"，而不是只把注释改掉。
   */
  rec(
    g,
    '★★ 顶部「素材类型」筛选已移除（不再渲染 data-assets-filter / data-assets-kind-count）',
    (await page.locator('[data-assets-filter]').count()) === 0 &&
      (await page.locator('[data-assets-kind-count]').count()) === 0,
  )

  /** ③ 快速筛选：收藏内容 */
  await page.locator('[data-assets-quick="saved"]').click()
  await sleep(300)
  rec(
    g,
    '★★ 快捷筛选「收藏内容」只剩收藏过的那张',
    (await page.locator('[data-asset-card="h-img"]').count()) === 1 &&
      (await page.locator('[data-asset-card="h-vid"]').count()) === 0 &&
      (await page.locator('[data-asset-card="h-old"]').count()) === 0,
    `cards=${await cardCount()}`,
  )

  /** ③ 快速筛选：最近 7 天（10 天前那张出局，失败的仍在） */
  await page.locator('[data-assets-quick="recent"]').click()
  await sleep(300)
  rec(
    g,
    '★★ 快捷筛选「最近 7 天」把 10 天前那张排除（并且与前面的筛选互斥切换）',
    (await page.locator('[data-asset-card="h-img"]').count()) === 1 &&
      (await page.locator('[data-asset-card="h-vid"]').count()) === 1 &&
      (await page.locator('[data-asset-card="h-old"]').count()) === 0,
    `cards=${await cardCount()}`,
  )

  const failedRunStillStored = (await sharedRows(page, 'runRecords')).some(
    (row) => row.id === 'r3' && row.status === 'failed',
  )
  rec(
    g,
    '★★「生成失败」筛选只从素材界面移除；底层 RunRecord 仍保留',
    (await page.locator('[data-assets-quick="failed"]').count()) === 0 &&
      (await page.locator('[data-history-failed]').count()) === 0 &&
      failedRunStillStored,
    `failedRunStored=${failedRunStillStored}`,
  )

  /** ③ 模型分组当筛选器：点 Veo ⇒ 只剩 Veo 的（成图 1 + 失败 1） */
  await page.locator('[data-assets-quick="all"]').click()
  await sleep(200)
  await page.locator('[data-assets-model="Veo"]').click()
  await sleep(300)
  rec(
    g,
    '★★ 左侧「模型生成分组」能当筛选器用（点 Veo ⇒ 只剩 Veo 的产出）',
    (await cardCount()) === 1 && (await page.locator('[data-asset-card="h-vid"]').count()) === 1,
    `cards=${await cardCount()}`,
  )
  await page.locator('[data-assets-model="Veo"]').click() // 再点一次 = 取消这一档
  await sleep(250)
  rec(
    g,
    '★ 再点同一档取消筛选（不然没有"退回全部"的路）',
    (await page.locator('[data-asset-card="h-img"]').count()) === 1 &&
      (await page.locator('[data-asset-card="h-old"]').count()) === 1,
    `cards=${await cardCount()}`,
  )

  /**
   * ④ 分组方式：**只剩两档**（用户 2026-10-14：「分组方式砍成两档」）。
   *
   * 原来的「模型分组」与左侧「模型生成分组」是同一个入口的两种形态 ——
   * 判据从「点了它会按模型成组」改成「它真的没了 + 剩下那两档是对的」。
   */
  const groupModes = await page
    .locator('[data-assets-group-mode]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-assets-group-mode')))
  rec(
    g,
    '★★ 分组方式只剩「日期分组 / 不分组」两档',
    groupModes.join(',') === 'date,none',
    JSON.stringify(groupModes),
  )
  rec(
    g,
    '★ 「模型分组」那一档真的没了（不是被藏起来）',
    (await page.locator('[data-assets-group-mode="model"]').count()) === 0,
  )
  await page.locator('[data-assets-group-mode="date"]').click()
  await sleep(300)
  const dateSections = await page.evaluate(() =>
    [...document.querySelectorAll('[data-assets-group-section]')].map((el) =>
      el.getAttribute('data-assets-group-section'),
    ),
  )
  /**
   * 日期分组**顺序**的判据（与"今天写到哪一天"无关）。
   *
   * 允许的形态：`[今天, 10月1日]` · `[昨天, 10月1日]` · `[今天, 昨天, 10月1日]`
   * （最后一种是"零点后两小时内"跑出来的：种子里的 now-1h / now-2h 已落到昨天）。
   * 不接受的：具体日期排在今天/昨天上面、同一档出现两次、首组不是今天/昨天、
   * 末组不是具体日期（十天前那张必须单独成组且在最下面）。
   */
  const dateOrder = (labels) => {
    if (labels.length < 2) return false
    if (new Set(labels).size !== labels.length) return false
    const firstDate = labels.findIndex((label) => /^\d+月\d+日$/.test(label))
    return (
      firstDate > 0 &&
      labels.slice(0, firstDate).every((label) => label === '今天' || label === '昨天') &&
      labels.slice(firstDate).every((label) => /^\d+月\d+日$/.test(label))
    )
  }
  rec(
    g,
    /*
     * ⚠️ 这条判据改了两次，两次红**都不是产品缺陷**，值得写下来
     * （2026-10-10 全量第十七轮 / 10-11 第十八轮实测）：
     *
     *  - 第一版写死 `dateSections[0] === '今天'`。全量跑 40 分钟，**跨零点是常态**：
     *    日期翻到 10-11 后，同一批记录的分组标签变成「昨天」，红在 `["昨天","10月1日"]`。
     *  - 第二版放开成"今天或昨天"，仍不够：种子数据里有 `now-1h` / `now-2h` 两条，
     *    **零点后两小时内**它们已经落在昨天，于是分组变三档 `["今天","昨天","10月1日"]`。
     *
     * 要断的语义只有一条：**最新那一组在最上面，越老越靠下，最后一组是十天前那张的具体日期**。
     * 所以按"分档单调不增 + 末组是具体日期 + 不重复 + 首组是今天或昨天"来断，
     * 不再把"有几档 / 第一档叫什么"写死 —— 档数本来就该随"跑在哪一天"变化。
     */
    '★★ 切回「日期分组」：最新那组在最上面（跨零点时可能是两到三档）',
    dateOrder(dateSections),
    JSON.stringify(dateSections),
  )

  const cardsBeforeCollapse = await cardCount()
  const firstGroupToggle = page.locator('[data-assets-group-toggle]').first()
  const firstGroupKey = await firstGroupToggle.getAttribute('data-assets-group-toggle')
  await firstGroupToggle.click()
  await sleep(250)
  const cardsAfterCollapse = await cardCount()
  rec(
    g,
    '★★ 日期分组可收起，收起后该组卡片不再渲染',
    !!firstGroupKey &&
      (await firstGroupToggle.getAttribute('aria-expanded')) === 'false' &&
      cardsAfterCollapse < cardsBeforeCollapse,
    `group=${firstGroupKey} ${cardsBeforeCollapse}→${cardsAfterCollapse}`,
  )
  await firstGroupToggle.click()
  await sleep(250)
  rec(g, '★ 日期分组再次展开，卡片恢复', (await cardCount()) === cardsBeforeCollapse)

  /** ⑤ 视图切换 */
  const viewModes = await page
    .locator('[data-assets-view-mode]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-assets-view-mode')))
  rec(
    g,
    '★★ 视图切换是三档：瀑布流 / 网格 / 列表',
    viewModes.join(',') === 'masonry,grid,list',
    JSON.stringify(viewModes),
  )
  await page.locator('[data-assets-view-mode="list"]').click()
  await sleep(300)
  const listLayout = await page.locator('[data-assets-grid]').first().evaluate((el) => {
    const firstCard = el.querySelector('[data-asset-card]')
    return {
      display: getComputedStyle(el).display,
      grid: firstCard ? getComputedStyle(firstCard).gridTemplateColumns : '',
      info: el.querySelectorAll('[data-asset-list-info]').length,
    }
  })
  rec(
    g,
    '★★ 列表视图：一列一张，左侧图片右侧信息',
    listLayout.display === 'flex' && listLayout.grid.includes('180px') && listLayout.info > 0,
    JSON.stringify(listLayout),
  )
  await page.locator('[data-assets-view-mode="grid"]').click()
  await sleep(250)
  const gridLayout = await page.locator('[data-assets-grid]').first().evaluate((el) => {
    const thumb = el.querySelector('[data-asset-thumb]')
    const media = el.querySelector('[data-asset-media]')
    return {
      display: getComputedStyle(el).display,
      rows: getComputedStyle(el).gridAutoRows,
      thumbHeight: thumb ? Math.round(thumb.getBoundingClientRect().height) : 0,
      fit: media ? getComputedStyle(media).objectFit : '',
      heights: [...el.querySelectorAll('[data-asset-card], [data-history-failed]')].map((item) =>
        Math.round(item.getBoundingClientRect().height),
      ),
    }
  })
  rec(
    g,
    '★★ 网格视图：统一行高，所有卡片等高并可裁切',
    gridLayout.display === 'grid' &&
      gridLayout.rows.includes('240px') &&
      gridLayout.thumbHeight > 0 &&
      gridLayout.fit === 'cover' &&
      new Set(gridLayout.heights).size === 1,
    JSON.stringify(gridLayout),
  )
  await page.locator('[data-assets-view-mode="masonry"]').click()
  await page
    .waitForFunction(
      () => !!document.querySelector('[data-assets-grid][data-masonry="on"]'),
      null,
      { timeout: 8000 },
    )
    .catch(() => {})
  const masonryState = await page.locator('[data-assets-grid]').first().evaluate((el) => ({
    attr: el.getAttribute('data-masonry'),
    items: el.querySelectorAll('[data-masonry-item]').length,
    cards: el.querySelectorAll('[data-asset-card]').length,
    width: el.clientWidth,
  }))
  rec(
    g,
    '★★ 瀑布流视图仍是最短列堆砌',
    masonryState.attr === 'on' && masonryState.items > 0,
    JSON.stringify(masonryState),
  )

  /** ⑥ 历史里顺手收藏（未收藏那张） */
  await page.locator('[data-asset-card="h-vid"] [data-asset-menu]').click()
  await sleep(250)
  const freshMenu = await page
    .locator('[data-asset-card="h-vid"] [role="menu"]')
    .innerText()
    .catch(() => '')
  rec(
    g,
    '★★ 未收藏的历史卡片菜单是「收藏到素材库」（不是「取消收藏」）',
    freshMenu.includes('收藏到素材库'),
    freshMenu.replace(/\s+/g, ' ').trim(),
  )
  await page.locator('[data-asset-card="h-vid"] [data-asset-save]').click()
  await sleep(600)
  await page.locator('[data-assets-quick="saved"]').click()
  await sleep(400)
  const savedCount = (await page.locator('[data-assets-quick-count="saved"]').innerText()).trim()
  rec(
    g,
    '★★ 收藏后进「收藏内容」（左侧计数跟着 +1）',
    (await page.locator('[data-asset-card="h-vid"]').count()) === 1 &&
      (await page.locator('[data-asset-card="h-img"]').count()) === 1 &&
      Number(savedCount) >= 2,
    `library=${await page.locator('[data-asset-card]').count()} saved=${savedCount}`,
  )

  /** ⑦ 复制：色值 / 提示词 / 提示词右上角按钮 */
  await page.locator('[data-asset-card="h-img"] [data-asset-open]').dblclick()
  await sleep(600)
  const swatch = page.locator('[data-asset-copy-color]').first()
  const swatchColor = await swatch.getAttribute('data-asset-copy-color')
  const swatchW0 = (await swatch.boundingBox())?.width ?? 0
  await swatch.click()
  await sleep(300)
  const clipboardColor = await page.evaluate(() => navigator.clipboard.readText())
  rec(
    g,
    '★★ 点色值即复制（剪贴板里就是那个色值）',
    !!swatchColor && clipboardColor.trim().toLowerCase() === swatchColor.toLowerCase(),
    `期望=${swatchColor} 实际=${clipboardColor}`,
  )

  /**
   * ★★ 复制反馈**不占排版**（用户 2026-10-06 第 10 条，对账 #290）。
   *
   * 老实现把色值文字换成"已复制"：宽度一变，后面的色块整排被挤动 —— 用户的原话是
   * 「不然他的框一直会变排版」。所以判据是**像素级**的：文字原样还在、按钮宽度一分不变。
   */
  const swatchAfter = await swatch.evaluate((el) => ({
    text: el.innerText.trim(),
    w: Math.round(el.getBoundingClientRect().width),
    check: document.querySelectorAll('[data-asset-color-copied]').length,
  }))
  rec(
    g,
    '★★ 点色值后的反馈不占排版：色值文字原样保留、按钮宽度不变、色块上出现对勾',
    swatchAfter.text === swatchColor &&
      Math.abs(swatchAfter.w - Math.round(swatchW0)) <= 1 &&
      swatchAfter.check === 1,
    `文字=${swatchAfter.text} 宽 ${Math.round(swatchW0)}→${swatchAfter.w} 对勾=${swatchAfter.check}`,
  )

  const promptH0 = (await page.locator('[data-asset-copy-prompt]').boundingBox())?.height ?? 0
  await page.locator('[data-asset-copy-prompt]').click()
  await sleep(300)
  const clipboardPrompt = await page.evaluate(() => navigator.clipboard.readText())
  rec(g, '★★ 点提示词即复制', clipboardPrompt.trim() === '月光下的猫', clipboardPrompt.trim())
  const promptAfter = await page.locator('[data-asset-copy-prompt]').evaluate((el) => ({
    text: el.innerText.trim(),
    h: Math.round(el.getBoundingClientRect().height),
  }))
  rec(
    g,
    '★★ 点提示词的反馈同样不占排版：正文仍是提示词本身、高度不变',
    promptAfter.text === '月光下的猫' && Math.abs(promptAfter.h - Math.round(promptH0)) <= 1,
    `文字=${promptAfter.text} 高 ${Math.round(promptH0)}→${promptAfter.h}`,
  )

  await page.locator('[data-asset-copy-prompt-btn]').click()
  await sleep(300)
  const clipboardBtn = await page.evaluate(() => navigator.clipboard.readText())
  rec(
    g,
    '★★ 提示词框右上角的复制按钮也能用（新手的那条路）',
    clipboardBtn.trim() === '月光下的猫',
    clipboardBtn.trim(),
  )

  /**
   * ⑤b ★★ 素材库里有图、生成历史里没有它时，数字也必须算上
   * （用户 2026-10-06 第 11 批第 5 条：「明明有图，但是有些数字还是 0」）。
   *
   * 用户图四那一档就是：**素材库 1、全部历史 0** —— 然后顶部与左侧的数字**全是 0**，
   * 因为旧实现只数生成历史。这里往库里塞一条**没有 runRecord** 的收藏
   * （等价于"从上传/导入保存进素材库的那张"），刷新后数字必须跟着涨。
   */
  await sharedPut(page, 'assetLibrary', {
    id: 'h-lib-only',
    hash: 'h-lib-only',
    mime: 'image/png',
    bytes: 100,
    width: 64,
    height: 36,
    savedAt: Date.now(),
    prompt: '只有库里有的一张',
  })
  await page.reload({ waitUntil: 'networkidle' })
  await sleep(900)
  const quickCountsLibOnly = await page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll('[data-assets-quick-count]')].map((el) => [
        el.getAttribute('data-assets-quick-count'),
        el.textContent?.trim(),
      ]),
    ),
  )
  rec(
    g,
    '★★ 库里那张"没有生成记录"的图也进左侧计数（不再是有图但 0）',
    Number(quickCountsLibOnly.all) > 0 &&
      Number(quickCountsLibOnly.saved) >= 2 &&
      Number(quickCountsLibOnly.recent) > 0,
    `左侧=${JSON.stringify(quickCountsLibOnly)}`,
  )

  /** ⑧ 素材删除：普通选中和显式多选都必须响应 Del，且先二次确认 */
  const firstAssetCard = page.locator('[data-asset-open]').first()
  await firstAssetCard.click()
  await page.keyboard.press('Delete')
  await page.locator('[data-assets-remove-dialog]').waitFor({ state: 'visible', timeout: 3000 })
  rec(
    g,
    '★ 普通单击选中一张素材后，按 Del 也会打开二次确认',
    (await page.locator('[data-assets-remove-dialog]').innerText()).includes('1 条记录'),
  )
  await page.getByRole('button', { name: '取消', exact: true }).click()

  await page.locator('[data-assets-select-mode]').click()
  await sleep(250)
  await page.locator('[data-assets-view-mode="grid"]').click()
  await sleep(250)
  const marqueeCards = page.locator('[data-asset-open]')
  const firstCard = await marqueeCards.nth(0).boundingBox()
  const secondCard = await marqueeCards.nth(1).boundingBox()
  if (firstCard && secondCard) {
    const left = Math.min(firstCard.x, secondCard.x) - 6
    const top = Math.min(firstCard.y, secondCard.y) - 6
    const right = Math.max(firstCard.x + firstCard.width, secondCard.x + secondCard.width) + 6
    const bottom = Math.max(firstCard.y + firstCard.height, secondCard.y + secondCard.height) + 6
    await page.mouse.move(left, top)
    await page.mouse.down()
    await page.mouse.move(right, bottom, { steps: 8 })
    await sleep(80)
    const marqueeVisible = (await page.locator('[data-assets-marquee]').count()) > 0
    await page.mouse.up()
    await sleep(250)
    rec(
      g,
      '★★ 选择模式支持在工作区空白处拖出选框，框内素材自动选中',
      marqueeVisible &&
        (await page.locator('[data-asset-checked="true"]').count()) >= 2,
      `marquee=${marqueeVisible} selected=${await page.locator('[data-asset-checked="true"]').count()}`,
    )
  }
  await page.getByRole('button', { name: '清空选择', exact: true }).click()
  const selectChecks = page.locator('[data-asset-select]')
  const selectableCount = await selectChecks.count()
  const selectCards = page.locator('[data-asset-open]')
  await selectCards.nth(0).click()
  await selectCards.nth(1).click()
  await sleep(200)
  const selectedHashes = await page
    .locator('[data-asset-checked="true"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-asset-card')))
  rec(
    g,
    '★★ 选择模式里连续点两张卡片即可多选，不要求用户找小勾选框',
    selectableCount >= 2 && selectedHashes.length === 2 && selectedHashes.every(Boolean),
    `可勾选=${selectableCount} 已选=${selectedHashes.join(',')}`,
  )

  await page.keyboard.press('Delete')
  await page.locator('[data-assets-remove-dialog]').waitFor({ state: 'visible', timeout: 3000 })
  rec(
    g,
    '★★ Delete 只打开二次确认，不立即删除',
    (await page.locator('[data-assets-remove-confirm]').count()) === 1 &&
      (await page.locator('[data-asset-checked="true"]').count()) === 2,
  )
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await sleep(200)
  rec(
    g,
    '★ 取消二次确认不改变已选素材',
    (await page.locator('[data-assets-remove-dialog]').count()) === 0 &&
      (await page.locator('[data-asset-checked="true"]').count()) === 2,
  )

  await page.keyboard.press('Delete')
  await page.locator('[data-assets-remove-confirm]').click()
  await sleep(700)
  const hiddenRows = (await sharedRows(page, 'presets')).find(
    (row) => row.id === 'assetRecordsHidden:v1',
  )
  const hiddenSet = new Set(
    Array.isArray(hiddenRows?.hashes) ? hiddenRows.hashes.map(String) : [],
  )
  const assetsAfter = await sharedRows(page, 'assets')
  const runsAfter = await sharedRows(page, 'runRecords')
  rec(
    g,
    '★★★ 确认后素材页记录消失，但 assets / runRecords 原样保留',
    selectedHashes.every((hash) => hiddenSet.has(hash)) &&
      (await page.locator('[data-asset-card]').count()) === selectableCount - 2 &&
      selectedHashes.every((hash) =>
        assetsAfter.some((row) => row.id === hash || row.hash === hash),
      ) &&
      runsAfter.length >= 4,
    `隐藏=${[...hiddenSet].join(',')} 页面剩余=${await page.locator('[data-asset-card]').count()}`,
  )

  await page.screenshot({ path: `${OUT}/114-g114-history.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G141 图生视频端到端（对账 #428）：
//   视频是这个产品的一半，而**这一整套冒烟里从来没有真跑过一次视频节点** ——
//   `video/mp4` 的命中全是 mime 处理与种子里手写的行。这一组补上这条路，
//   并顺带把"漫剧逐镜视频卡在 #120"这个说法查实（四家视频参数表早就齐了）。
//   ① 模板预置的「图片 → 视频生成」两节点 + 连线都在
//   ② 底图出图（真实 PNG）
//   ③ 视频节点选「即梦 2.5」+「图生视频」跑通：节点上真挂上了产物
//   ④ 库里那条产物 mime = video/mp4（按**产物类型**判，不看节点想做什么）
//   ⑤ 那一趟的运行记录里 `inputs` 带着上游那张图 —— "图"真被送进渠道
//   ⑥ 假 mp4 解不出头 ⇒ 实际像素留空（如实，不是缺陷；§6.18 的口径）
// ────────────────────────────────────────────────────────────
async function g141(browser) {
  const g = 'G141 图生视频端到端'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  const g141ch = await configureMockChannel(page, { isolate: true })
  rec(g, '渠道验证通过（mock 带 video 模型）', g141ch.verified)

  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="img2video"]').click()
  await page.waitForURL(/\/canvas\//)
  await page
    .locator('[data-node-id]')
    .first()
    .waitFor({ state: 'attached', timeout: 10000 })
    .catch(() => {})
  await sleep(700)

  const upCard = page.locator('[data-node-id]').filter({ hasText: '图片' }).first()
  const downCard = page.locator('[data-node-id]').filter({ hasText: '视频生成' }).first()
  const upId = (await upCard.getAttribute('data-node-id')) ?? ''
  const downId = (await downCard.getAttribute('data-node-id')) ?? ''
  const up = page.locator(`[data-node-id="${upId}"]`)
  const down = page.locator(`[data-node-id="${downId}"]`)
  await page
    .locator('[data-edge]')
    .first()
    .waitFor({ state: 'attached', timeout: 5000 })
    .catch(() => {})
  rec(
    g,
    '★ 模板预置「图片 → 视频生成」两个节点，且已连线',
    (await up.count()) === 1 && (await down.count()) === 1 && (await page.locator('[data-edge]').count()) >= 1,
  )

  const waitNodeAsset = async (node, timeout = 20000) => {
    const asset = node.locator('[data-node-asset]').first()
    for (let i = 0; i < timeout / 250; i += 1) {
      const s = (await asset.count()) > 0
        ? await asset.getAttribute('src', { timeout: 800 }).catch(() => '')
        : ''
      if ((s ?? '').startsWith('blob:')) return true
      await sleep(250)
    }
    return false
  }

  // ① 出底图
  const panelUp = await genPanel(page, up)
  await configureGenPanel(page, panelUp, '一张底图')
  await panelRunBtn(page).click()
  rec(g, '★ 底图出图（N=1 回填本体）', await waitNodeAsset(up, 30000))
  await sleep(1200)

  // ② 视频节点：选即梦 2.5 + 图生视频（默认档可能是文生视频，那条路不会带图）
  const panelDown = await genPanel(page, down)
  await pickParam(panelDown, 'model', '即梦 2.5')
  await sleep(400)
  await pickParam(panelDown, 'videoMode', '图生视频')
  await sleep(300)
  const ta = panelPrompt(panelDown)
  await ta.click()
  await ta.fill('镜头缓慢推进')
  await ta.blur()
  await sleep(300)

  /**
   * ⚠️ 视频是一次**长任务**（真渠道几十秒到几分钟），本组只等 mock 那一档。
   * 超时给足，但**不许用墙钟赌**：等的是节点上真挂出 blob 资源。
   */
  await panelRunBtn(page).click()
  const videoOnNode = await waitNodeAsset(down, 60000)
  rec(g, '★★★ 视频节点跑通：本体上真挂上了产物', videoOnNode, `产物=${videoOnNode}`)
  await sleep(1500)

  // ③ 库里查证：产物 mime / 那一趟的 inputs / 实际像素
  const [assetRows, runRows] = await Promise.all([
    sharedRows(page, 'assets'),
    sharedRows(page, 'runRecords'),
  ])
  const facts = {
    mimes: assetRows.map((a) => String(a.mime ?? '')),
    runs: runRows.map((r) => ({
      nodeId: r.nodeId,
      inputs: r.inputs ?? [],
      out: r.outputHashes ?? [],
      outW: r.outputWidth ?? null,
      outH: r.outputHeight ?? null,
    })),
    upNodeId: upId,
    downNodeId: downId,
  }
  /**
   * ⚠️ **按 nodeId 认领，不能按下标**：`getAll` 的顺序是**主键序、不是创建序**
   * （账本 #415 / G116 都记过这条）。第一版取 `runs[last]` 当视频那一趟，
   * 结果拿到的是**图片**那一趟（64×64 的真 PNG），于是"inputs 为空""实际像素 64×64"
   * 两条一起红 —— 看着像产品缺陷，其实是我读错了行。
   */
  const videoRun = facts.runs.find((r) => r.nodeId === facts.downNodeId)
  const imageRun = facts.runs.find((r) => r.nodeId === facts.upNodeId)
  const imageHash = imageRun?.out?.[0] ?? ''
  rec(
    g,
    '★★★ 库里那条产物 mime = video/mp4（按**产物类型**判，不看节点想做什么）',
    facts.mimes.includes('video/mp4'),
    `mimes=${[...new Set(facts.mimes)].join(',')} 运行记录=${facts.runs.length}`,
  )
  rec(
    g,
    '★★★ 那一趟的运行记录 inputs 里带着上游那张图 —— "图"真被送进了渠道',
    !!imageHash && JSON.stringify(videoRun?.inputs ?? []).includes(imageHash),
    `图 hash=${imageHash.slice(0, 10)} · inputs=${JSON.stringify(videoRun?.inputs ?? []).slice(0, 90)}`,
  )
  rec(
    g,
    '★★ 假 mp4 解不出头 ⇒ 实际像素**留空**（如实，不是缺陷；§6.18 的口径）',
    videoRun?.outW === null && videoRun?.outH === null,
    `实际像素=${JSON.stringify([videoRun?.outW ?? null, videoRun?.outH ?? null])}`,
  )

  await page.screenshot({ path: `${OUT}/141-g141-img2video.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G153 E2E-06 只跑目标节点的计划（产品文档 §14.1）
// ────────────────────────────────────────────────────────────
/**
 * E2E-06 的 Then 是「只执行目标节点计划，**外部工作流不受影响**」。
 * 容器那半条（分组 / 批量内有完整 DAG）随三种覆盖式重跑下线而作废，剩下这半条一直没人验。
 *
 * 判据要成立，**无关链必须是"真的能跑"的**：它也得有渠道 / 模型 / 提示词。
 * 否则一个"把画布上所有能跑的节点都跑一遍"的实现照样能蒙混过关（无关链压根进不了计划）
 * —— 那这条用例永远绿，等于没验。
 */
async function g153(browser) {
  const g = 'G153 只跑目标计划'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  const { verified } = await configureMockChannel(page)
  rec(g, '渠道就绪（下面两条链都真的能跑）', verified)

  // 链 A：模板给的「提示词 → 生成」
  await gotoProjects(page)
  const template = page.locator('[data-template="text2img"]')
  await template.waitFor({ state: 'visible', timeout: 15000 })
  await template.click()
  await page.waitForURL(/\/canvas\//)
  const surfaceReady = await page
    .waitForSelector('[data-canvas-surface]', { state: 'attached', timeout: 60000 })
    .then(() => true)
    .catch(() => false)
  if (!surfaceReady) {
    const body = (await page.locator('body').innerText().catch(() => '')).slice(0, 160).replace(/\n/g, ' | ')
    throw new Error(`canvas surface 未挂载；url=${page.url()} body=${body}`)
  }
  await page
    .waitForFunction(
      () =>
        [...document.querySelectorAll('[data-node-type="generation"]')].some((el) =>
          el.getAttribute('data-node-id'),
        ),
      null,
      { timeout: 30000 },
    )
    .catch(() => {})
  await sleep(200)
  const genIds = () =>
    page.$$eval('[data-node-type="generation"]', (els) =>
      els.map((e) => e.getAttribute('data-node-id')).filter((id) => !!id),
    )
  const idsBefore = await genIds()
  const aId = idsBefore[0]
  if (!aId) throw new Error('模板没有落下可识别的生成节点')

  // 链 B：再加一个**独立**生成节点（不连线、自带提示词）= 外部工作流
  await addNodeViaToolbar(page, 'generation')
  await page
    .waitForFunction(
      (n) =>
        [...document.querySelectorAll('[data-node-type="generation"]')]
          .map((el) => el.getAttribute('data-node-id'))
          .filter((id) => !!id).length > n,
      idsBefore.length,
      { timeout: 15000 },
    )
    .catch(() => {})
  await sleep(200)
  const bId = (await genIds()).find((id) => !idsBefore.includes(id))
  rec(g, '场景成立：画布上有两个互不相干的生成节点', !!aId && !!bId, `${aId} / ${bId}`)

  /**
   * ⚠️ **把它拖开**：工具栏新建的节点会**落在模板那个生成节点附近并压在它上面**
   * （第一版就这么红的：`genPanel` 点 B 时被 A 的占位层拦截，报
   * "subtree intercepts pointer events"）。拖节点**头部**（`y + 10`）与 G15 同一条口径。
   */
  {
    const bb = await page.locator(`[data-node-id="${bId}"]`).boundingBox()
    await page.mouse.move(bb.x + bb.width / 2, bb.y + 10)
    await page.mouse.down()
    await page.mouse.move(1120, 520, { steps: 10 })
    await page.mouse.up()
    await sleep(450)
  }

  const panelB = await genPanel(page, page.locator(`[data-node-id="${bId}"]`))
  await configureGenPanel(page, panelB, '无关链：一只在睡觉的狗')
  await clickBlankCanvas(page)

  // 跑 A（N=1 ⇒ 产物回填它自己，不铺新节点）
  const panelA = await genPanel(page, page.locator(`[data-node-id="${aId}"]`))
  await configureGenPanel(page, panelA, '目标链：屋顶的猫')
  const countBefore = (await genIds()).length
  await panelRunBtn(page).click()

  let aImg = 0
  for (let i = 0; i < 40; i++) {
    aImg = await page.locator(`[data-node-id="${aId}"] [data-node-asset]`).count()
    if (aImg > 0) break
    await sleep(250)
  }
  rec(g, '目标链出图（A 节点上有产物）', aImg > 0, `img=${aImg}`)

  /**
   * ⚠️ **判据要落在"整张画布上出现了几个产物"，不是"B 自己身上有没有产物"**。
   *
   * 第一版写的是后者，实测**不敏感**：把执行范围放大成整图之后，B 的产物会落到
   * 它自己新铺的**承载节点**上，B 本体照样干净 ⇒ 那条断言在"整图都跑了"的实现里也绿。
   * 现在的判据抓的是结果面：跑一条链只许出**一个**产物；多出第二个就说明第二条链被跑了。
   * （配套的"生成节点数不变"那条同样能抓到：注入实测 `2 → 4`。）
   */
  const allAssets = await page.locator('[data-node-asset][src^="blob:"]').count()
  rec(g, '★★ 整张画布上只有 1 个产物（第二条链真的没被跑）', allAssets === 1, `assets=${allAssets}`)
  const countAfter = (await genIds()).length
  rec(g, '★★ 也没有替无关链铺任何承载节点', countAfter === countBefore, `${countBefore} → ${countAfter}`)
  await page.screenshot({ path: `${OUT}/153-g153-target-only.png` })

  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G154 E2E-08 生成中点取消（产品文档 §14.1）
// ────────────────────────────────────────────────────────────
/**
 * E2E-08 的 Then：「请求被中止，已有结果保留，状态为已取消，可重新运行」。
 *
 * 怎么造出"正在生成"这个窗口：mock 渠道有个**测试钩子** —— 提示词里带「慢速测试图」
 * 就慢 4000ms（`platform/channels/mock.ts`；另一条「并行测试图」= 800ms 用来量并发）。
 *
 * ⚠️ 这个钩子此前**对取消无效**：mock 的等待只是个 `setTimeout`、不认 `AbortSignal` ⇒
 * 点了取消它照样等完 4 秒、正常返回、图照落 —— 于是「生成中点取消」在离线环境下
 * **永远验不了**（真实渠道走 `fetch` + signal 会 reject，mock 这边却是另一套结果）。
 * 本轮把 mock 的等待改成可中止（与真实适配器同一条口径），这条用例才立得住。
 *
 * 判据落三处，缺一不可：
 *  ① 跑起来时按钮**真的变成「取消当前生成」**（界面上唯一的取消入口）；
 *  ② 点完之后**一个产物都没有**（取消不是"等它跑完"）；
 *  ③ 库里留下一条 `status = 'canceled'` 的 RunRecord（引擎的取消口径，不是 failed）。
 */
async function g154(browser) {
  const g = 'G154 生成中取消'
  const viewports = { 1024: { width: 1024, height: 700 }, 1440: { width: 1440, height: 900 } }
  const viewport = viewports[process.env.SMOKE_VIEWPORT] ?? { width: 1280, height: 800 }
  const ctx = await newCtx(browser, { viewport })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => rec(g, '无未捕获异常', false, String(e).slice(0, 120)))

  await configureMockChannel(page)
  await gotoProjects(page)
  await sleep(400)
  await page.locator('[data-template="text2img"]').click()
  await page.waitForURL(/\/canvas\//)
  await sleep(700)

  const panel = await genPanel(page)
  // 「慢速测试图」是 mock 的测试钩子：这一趟请求要 4 秒才回来，窗口足够点取消
  await configureGenPanel(page, panel, '慢速测试图')

  const runBtn = page.locator('[data-panel-run]')
  await runBtn.click()
  await page.mouse.move(0, 0)

  // ① 跑起来 = 按钮变成「取消当前生成」
  const becameCancel = await page
    .locator('[data-panel-run][aria-label="取消当前生成"]')
    .waitFor({ state: 'visible', timeout: 4000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '★ 生成中：按钮变成「取消当前生成」（唯一的取消入口）', becameCancel)
  const runningLook = await runBtn.evaluate(async (element) => {
    await Promise.allSettled(element.getAnimations().map((animation) => animation.finished))
    const style = getComputedStyle(element)
    const ring = element.querySelector('svg circle')
    const stop = element.querySelector('svg rect')
    const ringStyle = ring ? getComputedStyle(ring) : null
    const stopStyle = stop ? getComputedStyle(stop) : null
    return {
      background: style.backgroundColor,
      border: style.borderTopWidth,
      color: style.color,
      ringFill: ringStyle?.fill ?? null,
      ringStroke: ringStyle?.stroke ?? null,
      stopFill: stopStyle?.fill ?? null,
      stopStroke: stopStyle?.stroke ?? null,
    }
  })
  rec(
    g,
    '生成中按钮为透明底，停止图标有描边圆环和实心方块',
    runningLook.border === '0px' &&
      runningLook.background === 'rgba(0, 0, 0, 0)' &&
      runningLook.ringFill === 'none' &&
      runningLook.ringStroke === runningLook.color &&
      runningLook.stopFill === runningLook.color &&
      runningLook.stopStroke === 'none',
    JSON.stringify(runningLook),
  )
  const shotSuffix = `${process.env.SMOKE_DARK === '1' ? 'dark' : 'light'}-${viewport.width}`
  await page.screenshot({ path: `${OUT}/154-g154-running-${shotSuffix}.png` })

  // ② 点取消 → 立刻回到空闲态
  await runBtn.click()
  const backToIdle = await page
    .locator('[data-panel-run][aria-label="生成当前节点"]')
    .waitFor({ state: 'visible', timeout: 6000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '★ 点取消后立刻回到「生成当前节点」（没有等它跑完）', backToIdle)

  await sleep(1200) // 等 800ms 防抖把 RunRecord 写进库
  const assets = await page.locator('[data-node-asset][src^="blob:"]').count()
  rec(g, '★★ 取消之后一个产物都没落下来', assets === 0, `assets=${assets}`)
  const statuses = await readRunStatuses(page)
  rec(
    g,
    '★★ 库里记的是 canceled（不是 failed / succeeded）',
    statuses.includes('canceled') && !statuses.includes('succeeded'),
    JSON.stringify(statuses),
  )

  // ③ 还能再跑一次（取消不是"把节点弄坏了"）
  await runBtn.click()
  const rerunStarted = await page
    .locator('[data-panel-run][aria-label="取消当前生成"]')
    .waitFor({ state: 'visible', timeout: 4000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '★ 取消之后还能再跑一次', rerunStarted)
  // 收尾：把这趟也取消掉，别带着一个 4 秒的请求关页面
  await page.locator('[data-panel-run][aria-label="取消当前生成"]').click()
  await sleep(600)

  await page.screenshot({ path: `${OUT}/154-g154-cancel.png` })
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G156 批量「逐项参数」（对账 #538）：用户 2026-10-16 第 3 条 ——
//   「批量节点能读取里面的生成节点的图、提示词、**还有参数**」
//   +「批量节点内部如果有素材的话默认比例是跟随素材」。
//
//   合并规则：**批量设过的优先，没设的继承素材那一项自己的**。两种用法都要真跑出来：
//     ① 批量没设比例 → 这一项按素材自己的 9:16 出图（mock 的 `pixelSizeOf` + 最长边 64 ⇒ 36×64）
//     ② 批量设了 16:9 → 盖掉素材的，同一条素材出 64×36（这就是「把里面都改成同一尺寸」）
//
//   判据读**产物真实像素**（`img.naturalWidth/Height`）而不是请求参数：mock 渠道按
//   `params.ratio` 现造不同尺寸的 PNG，所以像素真的变了 = 参数真的走到了渠道层
//   —— 只断言 `params.ratio` 的话，"参数算对了但没发给渠道"这条同样会绿。
// ────────────────────────────────────────────────────────────
async function g156(browser) {
  const g = 'G156 批量逐项参数'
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

  // ── 一张素材（它自己的比例待会儿设成 9:16）──
  const dt = await page.evaluateHandle(
    ({ b64 }) => {
      const d = new DataTransfer()
      const bin = atob(b64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      d.items.add(new File([bytes], 'a.png', { type: 'image/png' }))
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
  await sleep(1500)
  const item = page.locator('[data-node-type="generation"]').first()
  const itemId = await item.getAttribute('data-node-id')
  rec(g, '拖入 1 张素材（它自己就是一个集合成员）', !!itemId, `id=${itemId}`)
  /** 挪到左下角再往下走：素材正好落在左侧工具栏弹出的菜单那一带，会挡住「批量」那一项 */
  await moveNode(page, itemId, 110, 520)

  // ── 把这张素材自己的比例设成 9:16（走创作面板，与用户同一条路）──
  await genPanel(page, item)
  const panel = page.locator('[data-creation-panel]')
  await pickParam(panel, 'ratio', '9:16')
  await sleep(600)
  rec(
    g,
    '★ 素材自己那一项的比例 = 9:16',
    (await panel.locator('[data-param-chip="ratio"], [data-param-chip="gen-params"]').first().innerText())
      .replace(/\s/g, '')
      .includes('9:16'),
  )

  // ── 收进批量（批量自己**不设**比例）──
  await addNodeViaToolbar(page, 'batch')
  const batch = page.locator('[data-node-type="batch"]').first()
  const batchId = await batch.getAttribute('data-node-id')
  /**
   * ⚠️ 拖**图片素材**进容器不能用 `dragNode`：它固定抓"左下角内 14px"，而生成节点那一角
   * 是尺寸 / 参数那一排（控件自己 `stopPropagation`、还可能吃掉 pointerdown）⇒ 按下去
   * **拖不动**，节点原地不动、容器还是空的；而后面"跑出图"照样能跑 —— 跑的是**素材自己**
   * （它有比例），于是断言会以"批量逐项参数"的名义**假绿**（实测就这么骗过一次）。
   *
   * 所以自己按下**标题栏**那块（生成节点的标题栏不吃指针），并让**松手点落在容器正中**
   * —— 归属判定看的是松手那一刻的指针位置（`onNodeDragStop`）。
   */
  {
    const bb = await batch.boundingBox()
    const ib = await item.boundingBox()
    if (bb && ib) {
      await page.mouse.move(ib.x + ib.width / 2, ib.y + 12)
      await page.mouse.down()
      await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 14 })
      await page.mouse.up()
      await sleep(500)
    }
  }
  await sleep(600)
  /**
   * 判据取**容器里真挂着几个子节点**：容器子节点不进 RF 的节点列表（P3 起就是容器自己
   * `renderChild` 画在内部），但它们是容器的 DOM 后代、带 `data-node-type`；批量自己那个元素
   * 也是 `data-node-type="batch"`，所以**按类型**数才是里面真有几个素材。
   *
   * ⚠️ 与 G16 / G71 那两处同源：`[data-batch-body]` + `data-batch-child-count` 这两个锚点
   * 是 G16 / G71 一直在用的那份契约（名字由 `ContainerBody` 用模板串拼出来，静态 grep 看不出来）。
   * 这里两条都留：前者证明素材真的**在容器里**，后者证明容器自己的计数跟着走。
   */
  const inside = await page.evaluate(
    ({ itemId: iid, batchId: bid }) => {
      const item = document.querySelector(`[data-node-id="${iid}"]`)
      const box = document.querySelector(`[data-node-id="${bid}"]`)
      const chain = []
      for (let el = item?.parentElement, i = 0; el && i < 6; el = el.parentElement, i += 1) {
        chain.push(
          `${el.tagName.toLowerCase()}${el.dataset.nodeId ? `[node=${el.dataset.nodeType ?? '?'}]` : ''}${el.dataset.containerBody !== undefined ? '[container-body]' : ''}`,
        )
      }
      return {
        nested: !!(item && box && box.contains(item)),
        empty: box ? box.querySelectorAll('[data-batch-empty]').length : -1,
        body: box ? box.querySelectorAll('[data-container-body]').length : -1,
        chain: chain.join(' < '),
        childTypes: box
          ? [...box.querySelectorAll('[data-node-type]')].map((e) => e.getAttribute('data-node-type')).join(',')
          : '',
        edges: document.querySelectorAll('[data-edge]').length,
      }
    },
    { itemId, batchId },
  )
  const childCount = await batch.locator('[data-batch-body]').getAttribute('data-batch-child-count')
  rec(
    g,
    '★ 1 张素材收进了批量容器',
    inside.nested && inside.empty === 0 && childCount === '1',
    JSON.stringify({ ...inside, childCount }),
  )
  await selectSingleNode(page, batch)
  await fillPanelPromptViaTextarea(page, '批量逐项参数')

  /** 跑一次，然后读**这次新出现**的那个承载节点的产物真实像素（按集合差认，不看 DOM 先后） */
  const runAndReadOutput = async () => {
    const before = await page
      .locator('[data-node-type="generation"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
    const beforeCount = await page.locator('[data-node-asset]').count()
    await panelRunBtn(page).first().click()
    await waitForAssetCount(page, beforeCount + 1, 25000)
    await sleep(1200)
    const after = await page
      .locator('[data-node-type="generation"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
    const fresh = after.filter((id) => !before.includes(id) && id !== itemId)
    const id = fresh[fresh.length - 1]
    if (!id) return null
    return page
      .locator(`[data-node-id="${id}"] [data-node-asset]`)
      .first()
      .evaluate((el) => ({ w: el.naturalWidth, h: el.naturalHeight }))
      .catch(() => null)
  }

  await selectSingleNode(page, batch)
  const run1 = await runAndReadOutput()
  rec(
    g,
    '★★ 批量没设比例 → 这一项按**素材自己**的比例出图（9:16 ⇒ 36×64）',
    !!run1 && run1.w === 36 && run1.h === 64,
    run1 ? `${run1.w}×${run1.h}` : '没读到产物',
  )

  // ── 批量自己设 16:9 → 应当**盖掉**素材那一项的比例（「把里面都改成同一尺寸」）──
  await selectSingleNode(page, batch)
  await pickParam(page.locator('[data-creation-panel]'), 'ratio', '16:9')
  await sleep(600)
  await selectSingleNode(page, batch)
  const run2 = await runAndReadOutput()
  rec(
    g,
    '★★ 批量设了比例 → 盖掉素材那一项（16:9 ⇒ 64×36）',
    !!run2 && run2.w === 64 && run2.h === 36,
    run2 ? `${run2.w}×${run2.h}` : '没读到产物',
  )

  await page.screenshot({ path: `${OUT}/156-g156-batch-item-params.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

  /**
   * G157 两张局部图一起改图再融合（用户 2026-10-17 报的那条链路，端到端）
   *
   * 用户原话：「两个局部提取出来的选取进行生图之后在进入融合节点会有bug」。
   * 本组把那条链路在**界面里真的跑一遍**（不是纯函数层自己拼数据）：
   *
   *   原图 → 提取选区A → 局部图A → 生成改图 → 产物A'
   *   原图 → 提取选区B → 局部图B → 生成改图 → 产物B'
   *   融合节点(原图 + A' + B') → 融合
   *
   * 它同时是**对账 #556** 的回归抓手：局部图 / 裁剪图是**浮动节点**（`extractSelection`
   * 只建节点、不建边），没有上游可收集，它们的图**只能**从"节点自带素材注入请求"
   * 那条路进请求。那条路一旦漏了 `naturalSize`，「跟随素材」就退化成"不指定比例"，
   * 产物会变成模型默认比例（mock 下就是正方形），最后卡在融合的比例校验上。
   *
   * ⚠️ 为什么纯函数层的用例抓不住它：那里的 inputs 是**我们自己拼的**，字段想给就给；
   * 只有走真实面板 → buildRunPlan 才会暴露"注入时漏字段"。所以这一组的判据取
   * **产物像素的长宽比**（mock 按请求里的比例出图）—— 那是请求里到底发没发比例的直接证据。
   */
  async function g157(browser) {
    const g = 'G157 两张局部图一起融合'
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

    const genIds = () =>
      page
        .locator('[data-node-type="generation"]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))

    /** 原图：640×360 渐变（左右颜色差别大，块贴错位置时融合结果看得出来） */
    const source = await addGenWithImage(page, 640, 360, null, gradientPngBuffer(640, 360))
    await placeNode(page, source.id, 120, 60)
    await sleep(300)

    /**
     * 「提取选区」：**锁 16:9** + 在指定横向位置画框。
     *
     * 锁比例很关键：融合的比例校验拿"选区（外扩框）的长宽比"去比产物，
     * 而「跟随素材」跟随的正是这张局部图的原始像素 —— 两者必须能被比。
     * 新节点的 id 用**集合差**认，不用 `.last()`（DOM 先后 ≠ 创建先后，对账 #537）。
     */
    const extractAt = async (fx) => {
      /**
       * 入口用**右键菜单**而不是节点上方的跟随栏。
       *
       * 实测（本组第一次跑）：源节点放在 x=120 时，跟随栏那一排按钮被挤到画布外，
       * 「提取选区」的盒子量出来是 `x≈-0.7` —— 正好压在左侧导航栏下面，
       * 点击被 rail 吃掉、30s 超时。右键菜单跟着鼠标走，不受节点靠边的影响。
       */
      const media = page.locator(`[data-node-id="${source.id}"] [data-generation-media]`)
      await media.click({ button: 'right', position: { x: 40, y: 40 } })
      await sleep(280)
      const before = await genIds()
      await page
        .locator('[data-context-menu-item="extractSelection"]')
        .click({ timeout: 8000 })
      await sleep(700)
      await page.locator('[data-lightbox-crop-ratio="16:9"]').click()
      await sleep(250)
      const stage = await page.locator('[data-lightbox-stage]').boundingBox()
      await page.mouse.move(stage.x + stage.width * fx, stage.y + stage.height * 0.35)
      await page.mouse.down()
      await page.mouse.move(stage.x + stage.width * (fx + 0.18), stage.y + stage.height * 0.65, {
        steps: 10,
      })
      await page.mouse.up()
      await sleep(350)
      await page.locator('[data-lightbox-crop-apply]').click()
      await sleep(1700)
      const fresh = (await genIds()).filter((id) => !before.includes(id))
      if (fresh[0]) {
        /* 两个提取结果默认落在同一落点；先各自移开，下一张才点得到。 */
        await placeNode(page, fresh[0], 620, fx < 0.4 ? 380 : 60)
      }
      /* 裁剪完成后可能仍挂着源节点的创作面板；它会盖住下一张局部图。 */
      await page.keyboard.press('Escape')
      await sleep(250)
      return page.locator(`[data-node-id="${fresh[0]}"]`)
    }

    /**
     * ⚠️ 框必须落在**图片内**：灯箱是全屏舞台、图按 1:1 居中显示
     * （640 宽的图只占舞台中间约一半），所以取 0.28 / 0.52 这种中段比例。
     * 第一次写 0.08 直接从图外的空白按下去，画不出框 ⇒「提取选区」按钮一直禁用 ⇒ 超时。
     */
    const cropA = await extractAt(0.28)
    const cropB = await extractAt(0.52)
    rec(g, '★ 两张局部图都建出来了', (await cropA.count()) === 1 && (await cropB.count()) === 1)

    /* 让出画布：两张局部图各占一行，改图产物与融合节点都留得出位置 */
    await placeNode(page, await cropA.getAttribute('data-node-id'), 620, 380)
    await placeNode(page, await cropB.getAttribute('data-node-id'), 620, 60)
    await sleep(300)

    const sizeOf = (node) =>
      node
        .locator('[data-node-asset]')
        .first()
        .evaluate((el) => ({ w: el.naturalWidth ?? 0, h: el.naturalHeight ?? 0 }))
        .catch(() => ({ w: 0, h: 0 }))
    const cropSizes = [await sizeOf(cropA), await sizeOf(cropB)]
    rec(
      g,
      '★ 两张局部图都是 16:9（比例档真的锁住了）',
      cropSizes.every((s) => s.w > 0 && Math.abs(s.w / s.h - 16 / 9) < 0.03),
      JSON.stringify(cropSizes),
    )

    /**
     * 在**局部图自己**上点生成（这就是用户的动作），比例选「跟随素材」。
     * mock 渠道按请求里的比例出图 ⇒ 产物长宽比 = 这次请求有没有把比例发出去。
     */
    const editCrop = async (crop) => {
      const panel = await genPanel(page, crop)
      await configureGenPanel(page, panel, '把这张图改成水彩风格')
      await pickParam(panel, 'ratio', '跟随素材')
      await sleep(200)
      const before = await genIds()
      await panelRunBtn(page).click()
      let fresh = []
      for (let i = 0; i < 60; i += 1) {
        fresh = (await genIds()).filter((id) => !before.includes(id))
        if (fresh.length > 0 && (await page.locator(`[data-node-id="${fresh[0]}"] [data-node-asset]`).count()) > 0) {
          break
        }
        await sleep(250)
      }
      return page.locator(`[data-node-id="${fresh[0]}"]`)
    }

    const editA = await editCrop(cropA)
    const editB = await editCrop(cropB)
    /*
     * 挪开到固定位置：改图的承载节点落在各自局部图右侧，位置会随局部图走。
     *
     * ⚠️ x 取 800 而不是 900：承载节点比局部图宽（实测约 424px），放到 900 时
     * 它的**输出端点在 x≈1324** —— 视口只有 1280 宽，源头在屏幕外，
     * 后面的连线拖拽一次都发不出去（表现为"局部修改 0 张"）。
     * 落位一律用「端点/节点实测盒子」核对，别按节点宽度拍脑袋。
     */
    await placeNode(page, await editA.getAttribute('data-node-id'), 900, 60)
    await placeNode(page, await editB.getAttribute('data-node-id'), 900, 380)
    await sleep(300)
    await page.keyboard.press('Escape')
    await sleep(200)
    await resetView(page)

    const editSizes = [await sizeOf(editA), await sizeOf(editB)]
    rec(
      g,
      '★★★ 改图产物跟着「局部图」的比例走（不是模型默认的方图）—— #556 的回归抓手',
      editSizes.every(
        (s, i) => s.w > 0 && cropSizes[i].h > 0 && Math.abs(s.w / s.h - cropSizes[i].w / cropSizes[i].h) < 0.05,
      ),
      `局部图=${JSON.stringify(cropSizes)} 改图=${JSON.stringify(editSizes)}`,
    )

    /* ── 两张改图一起进融合节点 ── */
    await addNodeViaToolbar(page, 'fusion')
    await sleep(600)
    const fusionId = await page.locator('[data-node-type="fusion"]').first().getAttribute('data-node-id')
    const fusion = page.locator(`[data-node-id="${fusionId}"]`)
    await placeNode(page, fusionId, 130, 400)
    await sleep(400)

    /**
     * 从上游的输出端点拖到融合节点的某只口。
     *
     * ⚠️ 落点一律取**端点自己的 boundingBox**，不要拿节点框 + 猜的偏移：
     * 节点宽度随内容变，猜出来的点会飘到端点外面 —— 实测（对账 #554）边没连上而
     * 断言照样"绿"，因为按钮的可用性取决于别的条件。
     */
    const dragFromPortTo = async (portLocator, to) => {
      const b = await portLocator.boundingBox()
      if (!b) return false
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      await sleep(180)
      await page.mouse.down()
      await page.mouse.move(to.x, to.y, { steps: 10 })
      await page.mouse.up()
      await sleep(450)
      return true
    }
    const dropInto = async (fromNode, portSelector) => {
      const box = await fusion.locator(portSelector).boundingBox()
      await dragFromPortTo(fromNode.locator('[data-port="output"]').first(), {
        x: (box?.x ?? 0) + (box?.width ?? 0) / 2,
        y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
      })
    }
    await dropInto(source.node, '[data-port="input"]')
    await dropInto(editA, '[data-port="patch"]')
    await dropInto(editB, '[data-port="patch"]')
    await sleep(400)

    const patchChip = ((await page.locator('[data-fusion-chip="patch"]').textContent()) ?? '').trim()
    rec(g, '★★ 两张改图都作为补丁连上了（局部修改 2 张）', /局部修改 2 张/.test(patchChip), patchChip)
    rec(
      g,
      '★★★ 两张都带上下文 ⇒ 融合按钮可点（用户报的那一步）',
      !(await fusion.locator('[data-fusion-run]').isDisabled()),
      `title=${await fusion.locator('[data-fusion-run]').getAttribute('title')}`,
    )

    const beforeFuse = await genIds()
    await fusion.locator('[data-fusion-run]').click()
    await sleep(2600)
    const afterFuse = await genIds()
    rec(
      g,
      '★★★ 融合真的出结果（右侧多一个承载节点）',
      afterFuse.length === beforeFuse.length + 1,
      `${beforeFuse.length} → ${afterFuse.length}`,
    )
    const resultId = afterFuse.filter((id) => !beforeFuse.includes(id))[0]
    let resultSize = { w: 0, h: 0 }
    for (let i = 0; i < 40; i += 1) {
      resultSize = await sizeOf(page.locator(`[data-node-id="${resultId}"]`))
      if (resultSize.w > 0 && resultSize.h > 0) break
      await sleep(250)
    }
    rec(
      g,
      '★ 融合产物 = 原图尺寸（640×360，不是被改小的局部图尺寸）',
      resultSize.w === 640 && resultSize.h === 360,
      `${resultSize.w}×${resultSize.h}`,
    )

    await page.screenshot({ path: `${OUT}/161-g157-two-crops-fusion.png` })
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
    await ctx.close()
  }

  /**
   * G158 两张「提取选区」的局部图**一起**改图 → 融不进原图（用户 2026-10-17 的原始场景）
   *
   * 用户原话（他用自己的变量实验问出来的）：
   *   图1 提取选区 → 图1-2（带着"贴回图1"的选区）
   *   图2 提取选区 → 图2-2（带着"贴回图2"的选区）
   *   把 **图1-2 和 图2-2 一起**交给同一个生成节点改图 → 图3
   *   图1 + 图3 融合 → **融不了**
   *   变量：把图2-2 换成**裁剪**出来的（不带上下文）那块 → **就能融**
   *
   * 本组把这次变量实验**真跑一遍**，把结论钉成断言（此前我只在纯函数层推过，没跑过界面）：
   *   ① 两张带上下文的局部图喂给同一个生成节点 ⇒ 产物的上游挂着**两处**位置 ⇒ 冲突；
   *   ② 把其中一路换成 `{full:true}` 的裁剪块 ⇒ 上游只剩**一处** ⇒ 融合通过。
   */
  async function g158(browser) {
    const g = 'G158 两个上下文混进同一张图'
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

    const genIds = () =>
      page
        .locator('[data-node-type="generation"]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))

    /**
     * 在节点框里找一个**确实落在节点上**的点，再拿去右键。
     *
     * 为什么不能写死 `box.x+40, box.y+40`：选中节点时**创作面板会盖住节点的一部分**
     * （实测第二张图那一点命中的是面板的提示词行 `_promptRow_`），右键于是落到了面板 /
     * 画布上，弹出来的是"新建节点"那个菜单 ⇒ 「重命名」找不到、整组超时。
     * 判据用 `elementFromPoint` 反查它属于哪个节点，不猜。
     */
    const safePointOn = async (id, box) => {
      const candidates = [
        { x: box.x + box.width - 36, y: box.y + 36 },
        { x: box.x + box.width / 2, y: box.y + 36 },
        { x: box.x + 36, y: box.y + box.height - 36 },
        { x: box.x + 36, y: box.y + 36 },
      ]
      for (const c of candidates) {
        const hit = await page.evaluate(
          ({ x, y }) =>
            document.elementFromPoint(x, y)?.closest('[data-node-id]')?.getAttribute('data-node-id') ?? null,
          c,
        )
        if (hit === id) return c
      }
      return null
    }

    /** 入口用右键菜单（节点靠左时跟随栏会被挤出画布，见 G157 的教训） */
    const extractOnce = async (sourceId, fx, plain = false) => {
      /**
       * ⚠️ 先**点空白取消选中**，让创作面板收掉再右键。
       *
       * 实测：上一张裁剪产物被自动选中后，创作面板正在入场；`elementFromPoint` 量那一点
       * 还是节点的图，但真正右键时面板已经盖上去 ⇒ 事件目标是面板（不属于任何节点）
       * ⇒ 弹出的是"新建节点"那个画布菜单，`extractSelection` 永远等不到。
       */
      await page.mouse.click(1000, 300)
      await sleep(320)
      const nb = await page.locator(`[data-node-id="${sourceId}"]`).boundingBox()
      const at = (await safePointOn(sourceId, nb)) ?? { x: nb.x + 40, y: nb.y + 40 }
      await page.mouse.click(at.x, at.y, { button: 'right' })
      await sleep(280)
      const before = await genIds()
      await page
        .locator(`[data-context-menu-item="${plain ? 'crop' : 'extractSelection'}"]`)
        .click()
      await sleep(700)
      await page.locator('[data-lightbox-crop-ratio="16:9"]').click()
      await sleep(250)
      const stage = await page.locator('[data-lightbox-stage]').boundingBox()
      await page.mouse.move(stage.x + stage.width * fx, stage.y + stage.height * 0.35)
      await page.mouse.down()
      await page.mouse.move(stage.x + stage.width * (fx + 0.18), stage.y + stage.height * 0.65, {
        steps: 10,
      })
      await page.mouse.up()
      await sleep(350)
      await page.locator('[data-lightbox-crop-apply]').click()
      await sleep(1700)
      const fresh = (await genIds()).filter((id) => !before.includes(id))
      return page.locator(`[data-node-id="${fresh[0]}"]`)
    }

    /*
     * 图1 / 图2：两张**不同内容**的素材（不同字节 ⇒ 不同 hash ⇒ 两个不同的选区来源）。
     *
     * 尺寸/落位按"**端点必须留在视口内**"来定（G157 的教训）：改图承载节点约 424px 宽，
     * 放太右会让它的输出端点跑到屏幕外，连线一次都发不出去。这里三列 + 左下角一只融合节点，
     * 五只端点全部可见。
     */
    const img1 = await addGenWithImage(page, 320, 180, null, gradientPngBuffer(320, 180))
    await moveNode(page, img1.id, 90, 40)
    await sleep(250)
    const img2 = await addGenWithImage(page, 320, 180, [30, 120, 200])
    await moveNode(page, img2.id, 90, 320)
    await sleep(300)

    const crop1 = await extractOnce(img1.id, 0.28)
    await moveNode(page, await crop1.getAttribute('data-node-id'), 450, 40)
    await sleep(250)
    const crop2 = await extractOnce(img2.id, 0.28)
    await moveNode(page, await crop2.getAttribute('data-node-id'), 450, 320)
    await sleep(300)
    rec(g, '★ 图1-2 / 图2-2 两张带上下文的局部图都建出来了', (await crop1.count()) === 1 && (await crop2.count()) === 1)

    /** 把两张局部图**一起**交给同一个生成节点（用户的做法） */
    const dragFromPortTo = async (portLocator, to) => {
      const b = await portLocator.boundingBox()
      if (!b) return false
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      await sleep(180)
      await page.mouse.down()
      await page.mouse.move(to.x, to.y, { steps: 10 })
      await page.mouse.up()
      await sleep(450)
      return true
    }
    const wireInto = async (fromNode, target, portSelector = '[data-port="input"]') => {
      const box = await target.locator(portSelector).boundingBox()
      return dragFromPortTo(fromNode.locator('[data-port="output"]').first(), {
        x: (box?.x ?? 0) + (box?.width ?? 0) / 2,
        y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
      })
    }

    await addNodeViaToolbar(page, 'generation')
    await sleep(600)
    const genId = await page.locator('[data-node-type="generation"]').last().getAttribute('data-node-id')
    const genNode = page.locator(`[data-node-id="${genId}"]`)
    await moveNode(page, genId, 770, 40)
    await sleep(300)
    await wireInto(crop1, genNode)
    await wireInto(crop2, genNode)
    await sleep(300)
    rec(
      g,
      '★ 两张局部图都接进了同一个生成节点（两条上游）',
      (await page.locator(`[data-edge-target="${genId}"]`).count()) >= 2,
      `edges=${await page.locator(`[data-edge-target="${genId}"]`).count()}`,
    )

    /**
     * 在 `target` 上跑一次生成，返回**最终持有产物**的那个节点。
     *
     * ⚠️ 不能只等"新节点"：空的生成节点首次生成按既有口径是**写回本节点**
     * （对账 G91：「生成节点自身为空时自跑 → 落位是复用自己」），不会另开节点。
     * 所以两种情形都要认。
     */
    const runOn = async (target) => {
      const panel = await genPanel(page, target)
      await configureGenPanel(page, panel, '把这张图里的字改成水彩风格')
      await pickParam(panel, 'ratio', '跟随素材')
      await sleep(200)
      const before = await genIds()
      const targetId = await target.getAttribute('data-node-id')
      await panelRunBtn(page).click()
      let holder = null
      for (let i = 0; i < 60; i += 1) {
        const fresh = (await genIds()).filter((id) => !before.includes(id))
        if (fresh.length > 0) {
          holder = fresh[0]
          break
        }
        if ((await target.locator('[data-node-asset]').count()) > 0) {
          holder = targetId
          break
        }
        await sleep(250)
      }
      if (!holder) {
        console.log(
          '  [g158]   edit produced nothing; notice=',
          JSON.stringify(await page.locator('[data-canvas-notice]').innerText().catch(() => '')),
        )
      }
      return page.locator(`[data-node-id="${holder}"]`)
    }
    const edited = await runOn(genNode)
    /* 产物可能写回本节点（空节点首次生成）：挪到中列，保证它的**输出端点**留在视口内 */
    await moveNode(page, await edited.getAttribute('data-node-id'), 700, 40)
    await sleep(300)
    rec(g, '★ 改图产物出来了', (await edited.count()) === 1, `id=${await edited.getAttribute('data-node-id')}`)

    /* 图1 + 图3 → 融合节点：**观察**界面怎么说 */
    await addNodeViaToolbar(page, 'fusion')
    await sleep(600)
    const fusionId = await page.locator('[data-node-type="fusion"]').first().getAttribute('data-node-id')
    const fusion = page.locator(`[data-node-id="${fusionId}"]`)
    await moveNodeVia(page, fusion, page.locator(`[data-node-id="${fusionId}"] [data-fusion-chips]`), 90, 560)
    await sleep(400)
    await wireInto(img1.node, fusion)
    await wireInto(edited, fusion, '[data-port="patch"]')
    await sleep(400)

    const conflictTip = (await fusion.locator('[data-fusion-run]').getAttribute('title')) ?? ''
    rec(
      g,
      '★★★ 两张带上下文的局部图混进同一张产物 ⇒ 融合被拦下',
      await fusion.locator('[data-fusion-run]').isDisabled(),
      `disabled=${await fusion.locator('[data-fusion-run]').isDisabled()}`,
    )
    /**
     * ★★★ 这里的判据是**"混了多个"而不是"没有上下文"** —— 这正是用户问的那件事。
     * 提示还要**点名是哪两处**（否则他不知道该换哪一路）。
     */
    rec(
      g,
      '★★★ 拦下的理由是「混了多个不同的选区」并给出两条出路（不是「没有上下文」）',
      /混了多个不同的选区/.test(conflictTip) &&
        /只保留那一处/.test(conflictTip) &&
        /裁剪/.test(conflictTip) &&
        !/没有选区上下文/.test(conflictTip),
      conflictTip,
    )
    const conflictReasonKind = await fusion
      .locator('[data-fusion-reason]')
      .getAttribute('data-fusion-reason-kind')
      .catch(() => null)
    const conflictReasonShort = (
      (await fusion.locator('[data-fusion-reason]').innerText().catch(() => '')) ?? ''
    ).trim()
    rec(
      g,
      '★★ 冲突原因直接显示在融合节点上，并压缩成一眼能读懂的一句',
      conflictReasonKind === 'conflict' &&
        conflictReasonShort.includes('混了多个选区') &&
        conflictReasonShort.includes('无法确定融回位置'),
      `kind=${conflictReasonKind} text=${conflictReasonShort}`,
    )
    await page.screenshot({ path: `${OUT}/162-g158-two-contexts.png` })

    /* ── 变量实验：把图2那一路换成**裁剪**出来的（不带上下文）── */
    const cropped = await extractOnce(img2.id, 0.28, true)
    await moveNode(page, await cropped.getAttribute('data-node-id'), 450, 520)
    await sleep(300)
    const cropTitle = ((await cropped.locator('[data-node-title]').textContent().catch(() => '')) ?? '').trim()
    rec(g, '★ 变量：图2 改用「裁剪」得到一块（不带上下文）', cropTitle.includes('裁剪图'), cropTitle)

    await addNodeViaToolbar(page, 'generation')
    await sleep(600)
    const gen2Id = await page.locator('[data-node-type="generation"]').last().getAttribute('data-node-id')
    const gen2 = page.locator(`[data-node-id="${gen2Id}"]`)
    await moveNode(page, gen2Id, 700, 300)
    await sleep(300)
    await wireInto(crop1, gen2)
    await wireInto(cropped, gen2)
    await sleep(300)
    const edited2 = await runOn(gen2)
    const edited2Id = await edited2.getAttribute('data-node-id')
    await moveNode(page, edited2Id, 700, 300)
    await sleep(300)

    /*
     * 另起一只融合节点放在 (760,560)：这一格在视口内、也不会压到裁剪块（450..726）
     * 与 gen2（700..1124, 300..540）—— 两只端点都在屏幕上。
     * （原先想"删掉旧补丁边复用同一只"，双击连线这个动作在 SVG 层上点不动，改用新节点。）
     */
    const fusionIdsOf = () =>
      page
        .locator('[data-node-type="fusion"]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-node-id')))
    const fusionBefore = await fusionIdsOf()
    await addNodeViaToolbar(page, 'fusion')
    await sleep(600)
    const fusion2Id = (await fusionIdsOf()).find((id) => !fusionBefore.includes(id))
    const fusion2 = page.locator(`[data-node-id="${fusion2Id}"]`)
    await moveNodeVia(
      page,
      fusion2,
      page.locator(`[data-node-id="${fusion2Id}"] [data-fusion-chips]`),
      760,
      560,
    )
    await sleep(400)
    await wireInto(img1.node, fusion2)
    await wireInto(edited2, fusion2, '[data-port="patch"]')
    await sleep(400)

    rec(
      g,
      '★★★ 变量实验：上游只剩一个上下文 ⇒ 融合按钮可点',
      !(await fusion2.locator('[data-fusion-run]').isDisabled()),
      `title=${await fusion2.locator('[data-fusion-run]').getAttribute('title')}`,
    )
    const beforeFuse = await genIds()
    await fusion2.locator('[data-fusion-run]').click()
    await sleep(2600)
    const afterFuse = await genIds()
    rec(
      g,
      '★★★ 变量实验：真的融出结果（用户说"就能融合了"）',
      afterFuse.length === beforeFuse.length + 1,
      `${beforeFuse.length} → ${afterFuse.length}`,
    )
    await page.screenshot({ path: `${OUT}/163-g158-crop-variant.png` })
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
    await ctx.close()
  }

export {
  g73,
  g82,
  g94,
  g110,
  g114,
  g141,
  g153,
  g154,
  g156,
  g157,
  g158,
}
