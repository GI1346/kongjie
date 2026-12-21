import { readFileSync } from 'node:fs'
import { BASE, OUT, rec, sleep, fillShotLine, solidPngBuffer, wavPcmBuffer, sharedRows, sharedPut, ensureSidebarOpen, configureMockChannel, newCtx } from './support.mjs'

// ────────────────────────────────────────────────────────────
// G127 漫剧工作台（对账 #382 第一阶段）：
//   剧本 → 分集 → 分镜（逐镜画面/台词/时长/提示词）→ 刷新仍在 → 导出分镜表。
//   这一组刻意**不碰视频**：视频参数表（#120）没补齐之前，那一段不算交付。
// ────────────────────────────────────────────────────────────
async function g127(browser) {
  const g = 'G127 漫剧工作台'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const episodes = page.locator('[data-storyboard-episode]')
  const shots = page.locator('[data-storyboard-shot]')

  // ① 入口：侧栏一级入口；没有项目时给创建引导，不是空白
  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await ensureSidebarOpen(page)
  rec(
    g,
    '★ 侧栏有「漫剧」一级入口，且无项目时给创建引导（不空白）',
    (await page.locator('[data-sidebar-item="/storyboard"]').count()) === 1 &&
      (await page.locator('[data-storyboard-empty-page]').count()) === 1 &&
      (await page.locator('[data-storyboard-create]').count()) === 1,
    `侧栏=${await page.locator('[data-sidebar-item="/storyboard"]').count()}`,
  )

  // ② 新建 → 页面本体
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  rec(g, '★★ 新建后进的是漫剧页本体（落库并读得回来）', (await page.locator('[data-storyboard-page]').count()) === 1)

  // ③ 空文档：左边给"先加一集"的引导，右边给"还没有分集"的说明
  rec(
    g,
    '★ 空文档有两处引导（不是一片空白）',
    (await page.locator('[data-storyboard-episodes-empty]').count()) === 1 &&
      (await page.locator('[data-storyboard-no-episode]').count()) === 1,
  )

  // ④ 剧本三格：片名 / 一句话 / 正文
  await page.locator('[data-storyboard-script-title]').fill('雨夜快递')
  await page.locator('[data-storyboard-script-logline]').fill('一晚，一单，一个人')
  await page.locator('[data-storyboard-script-body]').fill('第一场：雨。最后一单送到十五楼。')
  rec(g, '★ 剧本三格可写（片名/一句话/正文）', (await page.locator('[data-storyboard-script-title]').inputValue()) === '雨夜快递')

  // ⑤ 加一集 + 两镜，逐镜字段各不相同
  await page.locator('[data-storyboard-add-episode]').click()
  await sleep(200)
  rec(g, '★ 新增一集：出现在左栏并被选中', (await episodes.count()) === 1)
  const epId = await episodes.first().getAttribute('data-storyboard-episode')
  await page.locator(`[data-storyboard-episode-name="${epId}"]`).fill('第一集 · 雨夜')
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(150)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(150)
  rec(g, '★ 这一集下加了两镜', (await shots.count()) === 2, `镜=${await shots.count()}`)

  const firstShot = await shots.first().getAttribute('data-storyboard-shot')
  const secondShot = await shots.nth(1).getAttribute('data-storyboard-shot')
  await page.locator(`[data-storyboard-shot-scene="${firstShot}"]`).fill('雨夜的街道，霓虹倒影')
  await fillShotLine(page, firstShot, '今天最后一单')
  await page.locator(`[data-storyboard-shot-duration="${firstShot}"]`).fill('5')
  await page.locator(`[data-storyboard-shot-prompt="${firstShot}"]`).fill('cinematic, rain, neon')
  await page.locator(`[data-storyboard-shot-scene="${secondShot}"]`).fill('门铃响，门缝里透出暖光')
  await sleep(200)
  const statsText = await page.locator('[data-storyboard-stats]').innerText()
  rec(
    g,
    '★★ 统计跟着镜头走：1 集 / 2 镜 / 粗排 8 秒（5+3）',
    /1\s*集/.test(statsText) && /2\s*镜/.test(statsText) && /粗排\s*8\s*秒/.test(statsText),
    `stats="${statsText}"`,
  )

  // ⑥ 防抖落地：等过 400ms 防抖窗口后**整页刷新**，内容必须还在（证明 v11 表真的写了）
  await sleep(900)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  await sleep(300)
  const afterReload = {
    title: await page.locator('[data-storyboard-script-title]').inputValue(),
    episodes: await episodes.count(),
    shots: await shots.count(),
    episodeName: await page.locator(`[data-storyboard-episode-name="${epId}"]`).inputValue(),
    scene: await page.locator(`[data-storyboard-shot-scene="${firstShot}"]`).inputValue(),
    duration: await page.locator(`[data-storyboard-shot-duration="${firstShot}"]`).inputValue(),
    prompt: await page.locator(`[data-storyboard-shot-prompt="${firstShot}"]`).inputValue(),
  }
  rec(
    g,
    '★★★ 刷新后剧本/分集/分镜逐字段都还在（防抖保存 + v11 表真写进去了）',
    afterReload.title === '雨夜快递' &&
      afterReload.episodes === 1 &&
      afterReload.shots === 2 &&
      afterReload.episodeName === '第一集 · 雨夜' &&
      afterReload.scene === '雨夜的街道，霓虹倒影' &&
      afterReload.duration === '5' &&
      afterReload.prompt === 'cinematic, rain, neon',
    JSON.stringify(afterReload),
  )

  // ⑦ 删除一镜：第一下只是二次确认，第二下才真删
  await page.locator(`[data-storyboard-shot-remove="${secondShot}"]`).click()
  await sleep(200)
  rec(
    g,
    '★ 删除第一下只是二次确认（镜头还在）',
    (await page.locator(`[data-storyboard-shot-remove="${secondShot}"]`).getAttribute('data-confirming')) === 'true' &&
      (await shots.count()) === 2,
    `confirming=${await page.locator(`[data-storyboard-shot-remove="${secondShot}"]`).getAttribute('data-confirming')}`,
  )
  await page.locator(`[data-storyboard-shot-remove="${secondShot}"]`).click()
  await sleep(250)
  rec(g, '★★ 第二下才真删（只剩 1 镜）', (await shots.count()) === 1, `镜=${await shots.count()}`)

  // ⑧ 导出分镜表：真的触发一次下载，且内容含片名/集名/剩下的那一镜
  const downloadPromise = page.waitForEvent('download', { timeout: 8000 })
  await page.locator('[data-storyboard-export]').click()
  const download = await downloadPromise.catch(() => null)
  let exported = ''
  if (download) {
    const filePath = await download.path()
    exported = filePath ? readFileSync(filePath, 'utf8') : ''
  }
  rec(
    g,
    '★★★ 导出分镜表：文件名与内容都对（含片名/集名/剩下的那一镜，不含已删的那一镜）',
    !!download &&
      /分镜表\.md$/.test(download.suggestedFilename()) &&
      exported.includes('雨夜快递') &&
      exported.includes('第一集 · 雨夜') &&
      exported.includes('雨夜的街道，霓虹倒影') &&
      exported.includes('粗排 5 秒') &&
      !exported.includes('门缝里透出暖光'),
    `文件=${download ? download.suggestedFilename() : '无'} 字节=${exported.length}`,
  )

  await page.screenshot({ path: `${OUT}/127-g127-storyboard.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G128 漫剧「用模型拆这一集」（对账 #414）：
//   没配对话模型 → 按钮禁用 + 如实说去哪配；配好 mock 对话渠道 → 拆出 3 镜并落库；
//   模型回的不是 JSON → 如实报错且**一个字都不写**；已有镜头 → 两下确认才替换。
// ────────────────────────────────────────────────────────────
async function g128(browser) {
  const g = 'G128 漫剧拆镜'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const shots = page.locator('[data-storyboard-shot]')
  const runBtn = page.locator('[data-storyboard-breakdown-run]')
  const hint = page.locator('[data-storyboard-breakdown-hint]')
  const status = (kind) => page.locator(`[data-storyboard-breakdown-status="${kind}"]`)

  /** 读库里的镜头（验"真落库"，而不是"界面上恰好有"） */
  const storedShots = async () => {
    const rows = await sharedRows(page, 'storyboards')
    return (rows[0]?.doc?.shots ?? []).map((s) => ({ scene: s.scene, durationSec: s.durationSec }))
  }

  // ① 建项目 + 一集 + 正文
  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  const projectUrl = page.url()
  await page.locator('[data-storyboard-script-body]').fill('雨夜快递：骑手在雨里送最后一单，收货人一直没开门。')
  await page.locator('[data-storyboard-add-episode]').click()
  await sleep(250)
  const ep1 = await page.locator('[data-storyboard-episode]').first().getAttribute('data-storyboard-episode')
  await page.locator(`[data-storyboard-episode-name="${ep1}"]`).fill('第一集 · 雨夜')
  /**
   * 等防抖把这一集**真写下去**再离开这一页。
   *
   * 下一段要 `page.goto('/settings')` 去配渠道 —— 那是一次**整页卸载**，
   * 而防抖窗口（400ms）与卸载时的 `flush()` 都是"尽力而为"：浏览器把页面拆掉时，
   * 正在排队的那次 IndexedDB 写可能根本发不出去。实测第一次就是这么红的：
   * 回到项目时集数=0，界面上连"分镜"那一块都不渲染，后面的断言全部超时。
   * 所以判据取**状态行真的写着「已保存」**，而不是 sleep 一个魔数。
   */
  const saved = await page
    .waitForFunction(
      () => document.querySelector('[data-storyboard-status]')?.textContent?.includes('已保存') ?? false,
      null,
      { timeout: 8000 },
    )
    .then(() => true)
    .catch(() => false)
  rec(g, '★ 离开这一页之前，改动已经落库（状态行「已保存」）', saved, `saved=${saved}`)

  // ② 没配对话模型：按钮禁用 + 写明去哪配
  const hint0 = (await hint.innerText()).trim()
  rec(
    g,
    '★ 没有对话模型时按钮禁用，并如实说明去哪配（不假装能拆）',
    (await runBtn.isDisabled()) && /对话模型/.test(hint0),
    `hint="${hint0}"`,
  )

  // ③ 配一条 mock 对话渠道（内置渠道被停用），再回到这一集
  await configureMockChannel(page)
  await sleep(500)
  await page.goto(projectUrl, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  await sleep(500)
  const hint1 = (await hint.innerText()).trim()
  rec(
    g,
    '★★ 配好渠道后按钮可用，且写明会用哪个模型拆',
    !(await runBtn.isDisabled()) && /GPT-6 Astra/.test(hint1),
    `hint="${hint1}"`,
  )

  // ④ 拆解 → 三镜落地
  await runBtn.click()
  const ranOnce = await status('done')
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  const doneText = ranOnce ? (await status('done').innerText()).trim() : ''
  rec(
    g,
    '★★★ 拆解成功：这一集出现 3 个镜头（画面 / 台词 / 时长 / 提示词都落上）',
    ranOnce && (await shots.count()) === 3,
    `status="${doneText}" 镜=${await shots.count()}`,
  )
  const firstScene = await shots.first().locator('[data-storyboard-shot-scene]').inputValue().catch(() => '')
  rec(
    g,
    '★★ 镜头内容来自模型的 JSON（不是空壳）',
    /雨夜的街道/.test(firstScene),
    `第一镜画面="${firstScene}"`,
  )

  // ⑤ 真落库：库里的镜头条数与时长都对
  await sleep(900) // 等 400ms 防抖把这次替换写下去
  const stored = await storedShots()
  rec(
    g,
    '★★★ 库里就是这三镜（时长也按模型给的值落库，不是全默认 3 秒）',
    stored.length === 3 && stored[0]?.durationSec === 4 && /雨夜的街道/.test(stored[0]?.scene ?? ''),
    JSON.stringify(stored),
  )

  // ⑥ 刷新后还在
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  await sleep(300)
  rec(g, '★★ 刷新后三镜仍在（防抖保存 + 表读回都对）', (await shots.count()) === 3, `镜=${await shots.count()}`)

  // ⑦ 已有镜头 → 第一下只确认，第二下**替换**（不是追加成 6 镜）
  await runBtn.click()
  await sleep(250)
  const confirmLabel = (await runBtn.innerText()).trim()
  rec(
    g,
    '★ 已有镜头时第一下只做二次确认（按钮写明会替换几镜）',
    /再点一次/.test(confirmLabel) && (await shots.count()) === 3,
    `label="${confirmLabel}" 镜=${await shots.count()}`,
  )
  await runBtn.click()
  const ranTwice = await status('done')
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  rec(
    g,
    '★★★ 第二下才真跑，而且是「替换」：跑完仍是 3 镜（追加的话会变 6）',
    ranTwice && (await shots.count()) === 3,
    `镜=${await shots.count()}`,
  )

  // ⑧ 失败路径：模型回的不是 JSON → 报错，且**一个字都不写进库**
  await page.locator('[data-storyboard-add-episode]').click()
  await sleep(250)
  const ep2 = await page.locator('[data-storyboard-episode]').nth(1).getAttribute('data-storyboard-episode')
  await page.locator(`[data-storyboard-episode-name="${ep2}"]`).fill('第二集 · 坏拆解')
  await page.locator(`[data-storyboard-episode-summary="${ep2}"]`).fill('这一段故意触发坏拆解')
  await runBtn.click()
  const failed = await status('error')
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  const errText = failed ? (await status('error').innerText()).trim() : ''
  rec(
    g,
    '★★★ 模型回的不是 JSON 时如实报错，且这一集仍是 0 镜（校验不过绝不落库）',
    failed && /JSON/.test(errText) && (await shots.count()) === 0,
    `error="${errText}" 镜=${await shots.count()}`,
  )
  await sleep(700)
  rec(
    g,
    '★★ 失败那一次没有污染库（库里仍然只有第一集那三镜）',
    (await storedShots()).length === 3,
    `库里=${(await storedShots()).length}`,
  )

  // ⑨ 导出分镜表带上拆出来的镜头（整份文档一起导）
  await page.locator(`[data-storyboard-episode="${ep1}"]`).click()
  await sleep(300)
  const downloadPromise = page.waitForEvent('download', { timeout: 8000 })
  await page.locator('[data-storyboard-export]').click()
  const download = await downloadPromise.catch(() => null)
  let exported = ''
  if (download) {
    const filePath = await download.path()
    exported = filePath ? readFileSync(filePath, 'utf8') : ''
  }
  rec(
    g,
    '★★ 导出的分镜表里带上了模型拆出来的这一镜',
    !!download && exported.includes('雨夜的街道，霓虹在积水里反光') && exported.includes('cinematic wide shot'),
    `文件=${download ? download.suggestedFilename() : '无'} 字节=${exported.length}`,
  )

  await page.screenshot({ path: `${OUT}/128-g128-breakdown.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G129 漫剧「铺到画布 + 逐镜出图」（对账 #415）：
//   分镜只是文字 ⇒ 铺成画布上的生成节点（整批一个事务、悬空重铺）⇒ 逐镜出图
//   （`inPlace` 写回同一节点，画布上**不多节点**）⇒ 缩略图 + hash 镜像回文档 ⇒ 跳画布。
// ────────────────────────────────────────────────────────────
async function g129(browser) {
  const g = 'G129 漫剧出图'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const shots = page.locator('[data-storyboard-shot]')
  const statusOf = (id) => page.locator(`[data-storyboard-shot-status="${id}"]`)

  /** 读库：这一集的节点（id + 提示词）与文档里那一镜挂的 nodeId / imageHash */
  const readDb = async () => {
    const [nodes, boards, runs] = await Promise.all([
      sharedRows(page, 'nodes'),
      sharedRows(page, 'storyboards'),
      sharedRows(page, 'runRecords'),
    ])
    const doc = boards[0]?.doc
    return {
      runs: runs.length,
      nodes: nodes.map((n) => ({
        id: n.id,
        prompt: n.data?.prompt ?? null,
        assetHash: n.data?.assetHash ?? null,
      })),
      shots: (doc?.shots ?? []).map((s) => ({
        id: s.id,
        nodeId: s.nodeId ?? null,
        imageHash: s.imageHash ?? null,
      })),
    }
  }
  /**
   * 等画布把节点**真写进库**再读（画布 store 的落库是 800ms 防抖）。
   *
   * 第一次就是在这里红的：`lay-status=done` 是内存里的状态，那时库里还是 0 个节点 ——
   * 固定 `sleep(700)` 恰好卡在防抖窗口里。判据取"库里到齐 N 个"，别猜时间。
   */
  const waitNodes = async (n, timeoutMs = 8000) => {
    const started = Date.now()
    for (;;) {
      const db = await readDb()
      if (db.nodes.length === n || Date.now() - started > timeoutMs) return db
      await sleep(200)
    }
  }

  // ① 建项目：一集两镜（第二镜**故意不写提示词**，验回落用画面描述）
  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  const projectUrl = page.url()
  await page.locator('[data-storyboard-script-body]').fill('雨夜快递：骑手在雨里送最后一单。')
  await page.locator('[data-storyboard-add-episode]').click()
  await sleep(250)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(150)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(250)
  rec(g, '★ 先有两镜可分', (await shots.count()) === 2, `镜=${await shots.count()}`)
  const shot1 = await shots.nth(0).getAttribute('data-storyboard-shot')
  const shot2 = await shots.nth(1).getAttribute('data-storyboard-shot')
  await page.locator(`[data-storyboard-shot-scene="${shot1}"]`).fill('雨夜的街道，霓虹倒影')
  await page.locator(`[data-storyboard-shot-prompt="${shot1}"]`).fill('cinematic rain street')
  await page.locator(`[data-storyboard-shot-scene="${shot2}"]`).fill('十五楼门前，快递箱放下')
  rec(
    g,
    '★ 还没铺时状态如实写「还没铺到画布」，按钮写着要铺几镜',
    (await statusOf(shot1).getAttribute('data-kind')) === 'idle' &&
      (await statusOf(shot2).getAttribute('data-kind')) === 'idle' &&
      /2\s*镜/.test(await page.locator('[data-storyboard-lay-out]').innerText()),
  )
  /* 离开这一页去配渠道之前，先等防抖真写下去（整页卸载会吃掉排队中的那次写） */
  await page
    .waitForFunction(
      () => document.querySelector('[data-storyboard-status]')?.textContent?.includes('已保存') ?? false,
      null,
      { timeout: 8000 },
    )
    .catch(() => {})

  // ② 配一条 mock 渠道（内置渠道被停用），回到这一集
  await configureMockChannel(page)
  await sleep(500)
  await page.goto(projectUrl, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  await sleep(500)

  // ③ 铺到画布
  await page.locator('[data-storyboard-lay-out]').click()
  const laid = await page
    .locator('[data-storyboard-lay-status="done"]')
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  const afterLay = await waitNodes(2)
  rec(
    g,
    '★★★ 铺到画布：两镜各一个生成节点，提示词按 `shotPrompt` 落（第二镜回落画面描述）',
    laid &&
      afterLay.nodes.length === 2 &&
      afterLay.nodes.some((n) => n.prompt === 'cinematic rain street') &&
      afterLay.nodes.some((n) => n.prompt === '十五楼门前，快递箱放下'),
    JSON.stringify(afterLay.nodes),
  )
  rec(
    g,
    '★★ 状态跟着变：两镜都标「已在画布上」，画布计数 2/2',
    (await statusOf(shot1).getAttribute('data-kind')) === 'laid' &&
      (await statusOf(shot2).getAttribute('data-kind')) === 'laid' &&
      (await page.locator('[data-storyboard-canvas-hint]').getAttribute('data-storyboard-canvas-hint')) === '2',
    `hint=${await page.locator('[data-storyboard-canvas-hint]').getAttribute('data-storyboard-canvas-hint')}`,
  )
  rec(
    g,
    '★★ 文档里记下了「这一镜 ↔ 哪个节点」（nodeId 写回，刷新不丢）',
    afterLay.shots.length === 2 && afterLay.shots.every((s) => typeof s.nodeId === 'string' && s.nodeId),
    JSON.stringify(afterLay.shots),
  )
  rec(
    g,
    '★ 铺过之后按钮改口（显示「已铺到画布」，不再诱导重复铺）',
    /已铺到画布/.test(await page.locator('[data-storyboard-lay-out]').innerText()),
    (await page.locator('[data-storyboard-lay-out]').innerText()).trim(),
  )
  await page.locator('[data-storyboard-lay-out]').click()
  await sleep(600)
  const idempotent = await waitNodes(2, 2500)
  rec(g, '★★ 幂等复验：画布节点还是 2 个（不是 4 个）', idempotent.nodes.length === 2, `节点=${idempotent.nodes.length}`)

  // ④ 这一集出图（原地写回）
  await page.locator('[data-storyboard-run-all]').click()
  const done = await page
    .waitForFunction(
      () =>
        document.querySelectorAll('[data-storyboard-shot-status][data-kind="done"]').length === 2,
      null,
      { timeout: 40000 },
    )
    .then(() => true)
    .catch(() => false)
  rec(g, '★★★ 这一集出图：两镜都跑完（状态 → 已出图）', done, `done=${done}`)
  let afterRun = await readDb()
  for (let i = 0; i < 40; i += 1) {
    if (afterRun.nodes.length === 2 && afterRun.nodes.every((n) => n.assetHash)) break
    await sleep(200)
    afterRun = await readDb()
  }
  rec(
    g,
    '★★★ 原地写回：画布上**还是 2 个节点**（出图不额外铺承载节点），但都带上了产物 hash',
    afterRun.nodes.length === 2 && afterRun.nodes.every((n) => typeof n.assetHash === 'string' && n.assetHash),
    JSON.stringify(afterRun.nodes.map((n) => ({ id: n.id.slice(0, 8), hash: (n.assetHash ?? '').slice(0, 8) }))),
  )
  const imgOk = await page
    .locator(`[data-storyboard-shot-image="${shot1}"] img`)
    .evaluate((el) => el.naturalWidth > 0)
    .catch(() => false)
  rec(g, '★★ 列表里真的能看到这一镜的图（缩略图解码成功，不是破图）', imgOk)
  await sleep(900)
  const mirrored = await readDb()
  rec(
    g,
    '★★ 出图结果镜像回文档（imageHash 落库，导出 / 下次打开不用再翻画布）',
    mirrored.shots.length === 2 && mirrored.shots.every((s) => typeof s.imageHash === 'string' && s.imageHash),
    JSON.stringify(mirrored.shots),
  )

  /**
   * ④b **重出这一镜**：真的又跑了一次，而且画布上**不多节点**（写回这一镜自己的节点）。
   *
   * ⚠️ 这条**刻意不断「图换了新的」**，理由是量出来的：mock 每次运行都会新建适配器
   * （适配器表按 planId 建），而产物印记按"该适配器的调用序号"算 ⇒ **同一句提示词重跑
   * 会得到逐字节相同的图**（hash 也一样）。所以"重出后图变了"这一条在离线冒烟里
   * 根本不可断言 —— 真渠道才做得到。
   *
   * 能断的是另外两半：**运行记录 +1**（按钮真的又发起了一次），**节点数不变**
   * （`inPlace` 把产物写回这一镜的节点，而不是在画布上另铺承载节点）。
   * 写回本身在画布侧还有 G116 的既有断言（nodes 行数不变 + runRecords +1，对账 #413）。
   */
  const runsBefore = mirrored.runs
  await page.locator(`[data-storyboard-shot-run="${shot1}"]`).click()
  let rerun = { ok: false, nodes: 0, runs: 0 }
  for (let i = 0; i < 80; i += 1) {
    const db = await readDb()
    if (db.runs > runsBefore && (await statusOf(shot1).getAttribute('data-kind')) !== 'running') {
      rerun = { ok: true, nodes: db.nodes.length, runs: db.runs }
      break
    }
    await sleep(250)
  }
  const afterRerun = rerun.ok ? null : await readDb()
  rec(
    g,
    '★★ 重出这一镜：又跑了一次（运行记录 +1），且画布上不多节点（写回这一镜自己的节点）',
    rerun.ok && rerun.nodes === 2,
    `运行记录 ${runsBefore} → ${rerun.ok ? rerun.runs : afterRerun.runs}；节点=${
      rerun.ok ? rerun.nodes : afterRerun.nodes.length
    }`,
  )

  // ⑤ 刷新后仍在（文档 + 画布两边都对得上）
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  await sleep(600)
  rec(
    g,
    '★★ 刷新后仍显示「已出图」且缩略图还在',
    (await statusOf(shot1).getAttribute('data-kind')) === 'done' &&
      (await page.locator(`[data-storyboard-shot-image="${shot1}"] img`).count()) === 1,
  )

  // ⑥ 在画布里打开：那两个节点真的在画布上
  await page.locator('[data-storyboard-open-canvas]').click()
  await page.waitForURL(/\/canvas\/proj_/, { timeout: 8000 })
  await page.waitForSelector('[data-node-id]', { timeout: 10000 }).catch(() => {})
  await sleep(600)
  rec(
    g,
    '★★ 「在画布里打开」进的是同一个项目的画布，两个生成节点都在',
    (await page.locator('[data-node-id]').count()) === 2,
    `节点=${await page.locator('[data-node-id]').count()}`,
  )

  await page.screenshot({ path: `${OUT}/129-g129-storyboard-canvas.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G130 漫剧资产库（对账 #416；调研稿 §6.1 / §6.3）：
//   拆镜时模型一起提角色 / 场景 ⇒ 别名归并（快递员 → 骑手）⇒ 镜头按名字绑到 id
//   ⇒ 手动增删改 ⇒ 删资产**不留悬空引用** ⇒ 导出表多出「场景 / 出场角色」两列。
// ────────────────────────────────────────────────────────────
async function g130(browser) {
  const g = 'G130 漫剧资产库'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /** 读库里的那份漫剧文档（资产 + 镜头绑定）：验"真落库"和"没有悬空引用" */
  const readDoc = async () => {
    const rows = await sharedRows(page, 'storyboards')
    const doc = rows[0]?.doc
    return {
      characters: (doc?.characters ?? []).map((c) => ({ id: c.id, name: c.name, aliases: c.aliases })),
      scenes: (doc?.scenes ?? []).map((s) => ({ id: s.id, name: s.name })),
      shots: (doc?.shots ?? []).map((s) => ({
        id: s.id,
        sceneId: s.sceneId ?? null,
        characterIds: s.characterIds ?? [],
      })),
    }
  }

  /** 资产行里某个名字对应的 id（界面上找不到就是空串） */
  const idOfName = (name) =>
    page
      .locator('[data-storyboard-asset-name]')
      .evaluateAll(
        (els, wanted) => els.find((e) => e.value === wanted)?.getAttribute('data-storyboard-asset-name') ?? '',
        name,
      )

  // ① 建项目 + 一集 + 正文；等防抖写下去再离开（整页卸载会吃掉排队中的写）
  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  const projectUrl = page.url()
  await page.locator('[data-storyboard-script-body]').fill('雨夜快递：骑手在雨里送最后一单，收货人一直没开门。')
  await page.locator('[data-storyboard-add-episode]').click()
  await sleep(250)
  await page
    .waitForFunction(
      () => document.querySelector('[data-storyboard-status]')?.textContent?.includes('已保存') ?? false,
      null,
      { timeout: 8000 },
    )
    .catch(() => {})
  await configureMockChannel(page)
  await sleep(500)
  await page.goto(projectUrl, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  await sleep(500)
  rec(g, '★ 一开始资产库是空的（不是画一块空表）', (await page.locator('[data-storyboard-assets-empty]').count()) === 1)

  // ② 拆镜：模型一起回角色 / 场景
  await page.locator('[data-storyboard-breakdown-run]').click()
  const done = await page
    .locator('[data-storyboard-breakdown-status="done"]')
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  await sleep(700)
  const charIds = await page
    .locator('[data-storyboard-character]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-storyboard-character')))
  const sceneIds = await page
    .locator('[data-storyboard-scene]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-storyboard-scene')))
  const names = await page.locator('[data-storyboard-asset-name]').evaluateAll((els) => els.map((e) => e.value))
  rec(
    g,
    '★★★ 拆镜时把角色 / 场景一起提出来并归并（2 角色 + 2 场景，名字对得上）',
    done &&
      charIds.length === 2 &&
      sceneIds.length === 2 &&
      names.includes('骑手') &&
      names.includes('收货人') &&
      names.includes('雨夜街道') &&
      names.includes('老楼楼道'),
    `角色=${charIds.length} 场景=${sceneIds.length} 名字=${names.join('/')}`,
  )

  // ③ 别名归并：第二镜写的是「快递员」⇒ 绑到「骑手」那一条（不是第三个角色）
  const shotIds = await page
    .locator('[data-storyboard-shot]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-storyboard-shot')))
  const castOn = (shotId, charId) =>
    page
      .locator(`[data-storyboard-shot-character="${shotId}"][data-character-id="${charId}"]`)
      .getAttribute('data-on')
  const riderId = await idOfName('骑手')
  rec(
    g,
    '★★★ 别名归并：第二镜写的是「快递员」，绑到的是「骑手」同一条（没有多出第三个角色）',
    shotIds.length === 3 &&
      (await castOn(shotIds[0], riderId)) === 'true' &&
      (await castOn(shotIds[1], riderId)) === 'true',
    `骑手 id=${riderId} 第一镜=${await castOn(shotIds[0], riderId)} 第二镜=${await castOn(shotIds[1], riderId)} 角色数=${charIds.length}`,
  )

  // ④ 场景绑定：一镜一个场景，取第一个地点名
  const sceneOf = (shotId) => page.locator(`[data-storyboard-shot-scene-bind="${shotId}"]`).inputValue()
  const streetId = await idOfName('雨夜街道')
  const hallId = await idOfName('老楼楼道')
  rec(
    g,
    '★★ 镜头绑上了场景：第一镜 = 雨夜街道（取第一个地点），第二镜 = 老楼楼道',
    (await sceneOf(shotIds[0])) === streetId && (await sceneOf(shotIds[1])) === hallId,
    `第一镜=${await sceneOf(shotIds[0])} 第二镜=${await sceneOf(shotIds[1])}`,
  )

  // ⑤ 手动加一个角色（王叔）、改名、绑到第三镜
  await page.locator('[data-storyboard-add-character]').click()
  await sleep(300)
  /* 只数**角色**那几行：资产区是"先角色后场景"，取全部行的最后一条会拿到场景（第一版就这么红的） */
  const charRows = await page
    .locator('[data-storyboard-character] [data-storyboard-asset-name]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-storyboard-asset-name')))
  const newCharId = charRows[charRows.length - 1]
  await page.locator(`[data-storyboard-asset-name="${newCharId}"]`).fill('王叔')
  await page.locator(`[data-storyboard-asset-desc="${newCharId}"]`).fill('楼下保安，雨衣')
  await sleep(200)
  await page.locator(`[data-storyboard-shot-character="${shotIds[2]}"][data-character-id="${newCharId}"]`).click()
  await sleep(300)
  rec(
    g,
    '★★ 手动新增角色并绑到第三镜（资产库是用户可编辑的）',
    (await page.locator(`[data-storyboard-asset-name="${newCharId}"]`).inputValue()) === '王叔' &&
      (await castOn(shotIds[2], newCharId)) === 'true',
  )

  // ⑥ 刷新后仍在（资产 + 绑定都落了库）
  /**
   * ⚠️ 刷新前必须等这次改动**真落库**：整页卸载会把防抖窗口里排队的那次写吃掉
   * （G127 / G129 都栽过这一处）。判据取状态行自己写「已保存」，不是 sleep 魔数。
   */
  await page
    .waitForFunction(
      () => document.querySelector('[data-storyboard-status]')?.textContent?.includes('已保存') ?? false,
      null,
      { timeout: 8000 },
    )
    .catch(() => {})
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  await sleep(500)
  const reloaded = await readDoc()
  const shot3 = reloaded.shots.find((s) => s.id === shotIds[2])
  rec(
    g,
    '★★★ 刷新后资产与绑定都在（库里有 3 个角色、第三镜绑着王叔）',
    reloaded.characters.length === 3 &&
      reloaded.characters.some((c) => c.name === '王叔') &&
      (shot3?.characterIds ?? []).includes(newCharId),
    JSON.stringify({ 角色: reloaded.characters.map((c) => c.name), 第三镜: shot3 }),
  )

  // ⑦ 删「王叔」：两下确认 ⇒ 行没了、第三镜的绑定也没了（引用检查）
  await page.locator(`[data-storyboard-asset-remove="${newCharId}"]`).click()
  await sleep(200)
  rec(
    g,
    '★ 删资产第一下只做二次确认（按钮写明会从几镜里去掉）',
    (await page.locator(`[data-storyboard-asset-remove="${newCharId}"]`).getAttribute('data-confirming')) ===
      'true' && (await page.locator(`[data-storyboard-asset-name="${newCharId}"]`).count()) === 1,
  )
  await page.locator(`[data-storyboard-asset-remove="${newCharId}"]`).click()
  await sleep(800)
  const afterDelete = await readDoc()
  const aliveCharIds = new Set(afterDelete.characters.map((c) => c.id))
  const aliveSceneIds = new Set(afterDelete.scenes.map((s) => s.id))
  const danglingChars = afterDelete.shots.flatMap((s) => s.characterIds).filter((id) => !aliveCharIds.has(id))
  const danglingScenes = afterDelete.shots.map((s) => s.sceneId).filter((id) => id && !aliveSceneIds.has(id))
  rec(
    g,
    '★★★ 删角色：行没了 + 第三镜的绑定一起清（库里没有任何悬空引用）',
    afterDelete.characters.length === 2 &&
      !(afterDelete.shots.find((s) => s.id === shotIds[2])?.characterIds ?? []).includes(newCharId) &&
      danglingChars.length === 0 &&
      danglingScenes.length === 0,
    `角色=${afterDelete.characters.map((c) => c.name).join('/')} 悬空角色=${danglingChars.length} 悬空场景=${danglingScenes.length}`,
  )

  // ⑧ 导出：多出「场景 / 出场角色」两列，并且带上了名字
  const downloadPromise = page.waitForEvent('download', { timeout: 8000 })
  await page.locator('[data-storyboard-export]').click()
  const download = await downloadPromise.catch(() => null)
  let exported = ''
  if (download) {
    const filePath = await download.path()
    exported = filePath ? readFileSync(filePath, 'utf8') : ''
  }
  rec(
    g,
    '★★ 导出的分镜表带上「场景 / 出场角色」两列（骑手 / 雨夜街道 都在表里）',
    !!download &&
      exported.includes('| # | 画面 | 场景 | 出场角色 | 台词 / 旁白 | 时长 | 画面提示词 |') &&
      exported.includes('骑手') &&
      exported.includes('雨夜街道'),
    `字节=${exported.length}`,
  )

  await page.screenshot({ path: `${OUT}/130-g130-assets.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G131 漫剧拆集（对账 #417；调研稿 M7-2）：
//   章节标记切分 → 模型命名（条数对不上整批回落）→ 字数兜底 → 替换要两下确认（含镜头）
//   → 坏回复也能先按结构落地 → 刷新读回 → **拆镜只用这一集的原文**（剧本正文一个字没写）。
// ────────────────────────────────────────────────────────────
async function g131(browser) {
  const g = 'G131 漫剧拆集'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const episodes = page.locator('[data-storyboard-episode]')
  const sourceBox = page.locator('[data-storyboard-source-text]')
  const splitRun = page.locator('[data-storyboard-split-run]')
  const splitStatus = (kind) => page.locator(`[data-storyboard-split-status="${kind}"]`)
  const shots = page.locator('[data-storyboard-shot]')

  const NOVEL = [
    '第一章 雨夜',
    '雨下了整晚。骑手把最后一单塞进保温箱，冲进雨里。',
    '',
    '第二章 十五楼',
    '电梯停在十五楼。门缝里透出暖光，却没人应门。',
    '',
    '第三章 收尾',
    '第二天清早，收货人终于回了消息：昨晚睡着了。',
  ].join('\n')

  /** 读库里的漫剧文档（原文 / 分集 / 镜头） */
  const readDoc = async () => {
    const rows = await sharedRows(page, 'storyboards')
    const doc = rows[0]?.doc
    return {
      sourceText: doc?.sourceText ?? '',
      episodes: (doc?.episodes ?? []).map((e) => ({
        id: e.id,
        title: e.title,
        summary: e.summary ?? '',
        hookOpen: e.hookOpen ?? '',
        hookEnd: e.hookEnd ?? '',
        sourceRange: e.sourceRange ?? null,
      })),
      shots: (doc?.shots ?? []).map((s) => s.id),
    }
  }

  /** 等防抖把这一改真写下去（整页卸载会吃掉排队中的写） */
  const waitSaved = () =>
    page
      .waitForFunction(
        () => document.querySelector('[data-storyboard-status]')?.textContent?.includes('已保存') ?? false,
        null,
        { timeout: 8000 },
      )
      .catch(() => {})

  // ① 建项目 + 粘三章小说
  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  const projectUrl = page.url()
  await sourceBox.fill(NOVEL)
  await waitSaved()
  rec(
    g,
    '★ 没配对话模型时如实说明：也能拆，只是标题用章节名',
    /也能拆/.test(await page.locator('[data-storyboard-split-hint]').innerText()),
    (await page.locator('[data-storyboard-split-hint]').innerText()).trim(),
  )

  // ② 没配模型也拆得动：按章节标记
  await splitRun.click()
  const done1 = await splitStatus('done')
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  const titles1 = await page
    .locator('[data-storyboard-episode-name]')
    .evaluateAll((els) => els.map((e) => e.value))
  rec(
    g,
    '★★★ 按章节标记拆出 3 集，标题就是章节名（切分不依赖模型）',
    done1 && (await episodes.count()) === 3 && titles1.join('|') === '第一章 雨夜|第二章 十五楼|第三章 收尾',
    `集=${await episodes.count()} 标题=${titles1.join('/')}`,
  )

  // ③ 每集带原文范围：连续、覆盖全文，并且行上看得见
  await sleep(700)
  const doc1 = await readDoc()
  const ranges = doc1.episodes.map((e) => e.sourceRange)
  const contiguous =
    ranges.every((r) => r && r.to > r.from) &&
    ranges[0].from === 0 &&
    ranges[ranges.length - 1].to === NOVEL.length &&
    ranges.every((r, i) => i === 0 || r.from === ranges[i - 1].to)
  rec(
    g,
    '★★ 三集各自记着原文范围（连续覆盖全文），行上显示「原文 a–b 字」',
    (await page.locator('[data-storyboard-episode-range]').count()) === 3 && contiguous,
    JSON.stringify(ranges),
  )

  /**
   * ★★ **原文回看**（对账 #547）：范围落库只完成了“能溯源”的一半，
   * 用户还得能当场看到那一段。这里从分集入口打开只读浮层，并核对它显示的
   * 确实是该集范围里的原文，而不是整篇或另一集。
   */
  await page.locator('[data-storyboard-episode-source]').first().click()
  const sourcePreview = page.locator('[data-storyboard-source-preview]')
  const previewText = await sourcePreview
    .locator('[data-storyboard-source-text]')
    .innerText()
    .catch(() => '')
  rec(
    g,
    '★★ 点分集「看原文」打开只读浮层，内容是本集原文（不是整篇）',
    (await sourcePreview.count()) === 1 &&
      previewText.includes('雨下了整晚') &&
      !previewText.includes('电梯停在十五楼'),
    `预览=${previewText.replace(/\s+/g, ' ').slice(0, 60)}…`,
  )
  await page.keyboard.press('Escape')
  await sleep(200)
  rec(g, '★ 原文浮层 Esc 可关', (await sourcePreview.count()) === 0)

  // ④ 配 mock 对话渠道 → 再拆一次（两下确认）→ 模型命名落库
  await configureMockChannel(page)
  await sleep(500)
  await page.goto(projectUrl, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  await sleep(500)
  await splitRun.click()
  await sleep(250)
  const confirmLabel = (await splitRun.innerText()).trim()
  rec(
    g,
    '★ 已有分集时第一下只做二次确认（按钮写明会替换几集 / 含几镜）',
    /再点一次/.test(confirmLabel) && /3\s*集/.test(confirmLabel),
    confirmLabel,
  )
  await splitRun.click()
  const done2 = await splitStatus('done')
    .waitFor({ state: 'visible', timeout: 20000 })
    .then(() => true)
    .catch(() => false)
  await sleep(700)
  const doc2 = await readDoc()
  rec(
    g,
    '★★★ 模型命名落到集上：标题 / 梗概 / 两个钩子都写进库',
    done2 &&
      doc2.episodes.length === 3 &&
      doc2.episodes.every((e) => /模型命名/.test(e.title) && e.summary.length > 0 && e.hookOpen && e.hookEnd),
    JSON.stringify(doc2.episodes.map((e) => ({ t: e.title, s: e.summary.slice(0, 8), o: e.hookOpen }))),
  )

  // ⑤ 无标记的长文按字数兜底（3200 字 → 3 集）
  const longText = '雨一直下。'.repeat(640)
  await sourceBox.fill(longText)
  await waitSaved()
  await splitRun.click()
  await sleep(200)
  await splitRun.click()
  const done3 = await splitStatus('done')
    .waitFor({ state: 'visible', timeout: 20000 })
    .then(() => true)
    .catch(() => false)
  await sleep(700)
  const doc3 = await readDoc()
  rec(
    g,
    '★★ 无标记的长文按字数兜底（3200 字 → 3 集，范围连续）',
    done3 &&
      doc3.episodes.length === 3 &&
      doc3.episodes[0].sourceRange.from === 0 &&
      doc3.episodes[doc3.episodes.length - 1].sourceRange.to === longText.length,
    `集=${doc3.episodes.length} 范围=${JSON.stringify(doc3.episodes.map((e) => e.sourceRange))}`,
  )

  // ⑥ 模型回的不是 JSON：结构拆照跑，只是没名字（如实写在状态行里）
  await sourceBox.fill('坏拆集。'.repeat(300))
  await waitSaved()
  await splitRun.click()
  await sleep(200)
  await splitRun.click()
  const done4 = await splitStatus('done')
    .waitFor({ state: 'visible', timeout: 20000 })
    .then(() => true)
    .catch(() => false)
  const status4 = done4 ? (await splitStatus('done').innerText()).trim() : ''
  await sleep(700)
  const doc4 = await readDoc()
  rec(
    g,
    '★★★ 模型没按契约返回：集照样按结构拆出来，状态行如实说"标题用结构值"',
    done4 && doc4.episodes.length === 1 && /没按契约/.test(status4),
    `状态="${status4}" 集=${doc4.episodes.length}`,
  )

  // ⑦ 替换会把镜头一起清掉 —— 按钮第二下之前已经把"含 N 镜"说出来
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(400)
  await waitSaved()
  rec(g, '★ 先给这一集加一镜（下一步要验替换的破坏范围）', (await shots.count()) === 1, `镜=${await shots.count()}`)
  await splitRun.click()
  await sleep(250)
  const confirmWithShot = (await splitRun.innerText()).trim()
  rec(
    g,
    '★★ 确认按钮如实报出会连带清掉的镜头数',
    /再点一次/.test(confirmWithShot) && /1\s*镜/.test(confirmWithShot),
    confirmWithShot,
  )
  await splitRun.click()
  const done5 = await splitStatus('done')
    .waitFor({ state: 'visible', timeout: 20000 })
    .then(() => true)
    .catch(() => false)
  await sleep(700)
  rec(
    g,
    '★★★ 第二下之后镜头真的被清（集换了，旧镜头没有归属）',
    done5 && (await shots.count()) === 0 && (await readDoc()).shots.length === 0,
    `镜=${await shots.count()}`,
  )

  // ⑧ 刷新读回 + **拆镜只用这一集的原文**（剧本正文一个字没写）
  await waitSaved()
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  await sleep(600)
  rec(
    g,
    '★★ 刷新后原文 / 分集 / 范围都还在',
    (await sourceBox.inputValue()).length > 0 && (await episodes.count()) >= 1,
    `原文=${(await sourceBox.inputValue()).length} 字 集=${await episodes.count()}`,
  )
  rec(
    g,
    '★ 剧本正文是空的（这一组从没写过它，拆镜只可能靠这一集的原文）',
    (await page.locator('[data-storyboard-script-body]').inputValue()) === '',
  )
  await page.locator('[data-storyboard-breakdown-run]').click()
  const brokeDown = await page
    .locator('[data-storyboard-breakdown-status="done"]')
    .waitFor({ state: 'visible', timeout: 20000 })
    .then(() => true)
    .catch(() => false)
  rec(
    g,
    '★★★ 从"原文 → 拆集 → 拆镜"一路走通：拆出 3 镜（没有写过任何剧本正文）',
    brokeDown && (await shots.count()) === 3,
    `镜=${await shots.count()}`,
  )

  await page.screenshot({ path: `${OUT}/131-g131-split.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G132 漫剧「资产设定进提示词」（对账 #418）：
//   绑了场景 / 角色的镜头，铺到画布时提示词带上设定块（含"不要画进画面"那句）；
//   没绑的镜头一个字不加；改描述后「刷新提示词」原地更新（**不重跑出图**）。
// ────────────────────────────────────────────────────────────
async function g132(browser) {
  const g = 'G132 漫剧资产进提示词'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const shots = page.locator('[data-storyboard-shot]')

  /** 读库：镜头 ↔ 节点、节点的提示词、运行记录条数 */
  const readDb = async () => {
    const [nodes, runs, boards] = await Promise.all([
      sharedRows(page, 'nodes'),
      sharedRows(page, 'runRecords'),
      sharedRows(page, 'storyboards'),
    ])
    const doc = boards[0]?.doc
    return {
      nodes: nodes.map((n) => ({ id: n.id, prompt: n.data?.prompt ?? '' })),
      runs: runs.length,
      shots: (doc?.shots ?? []).map((s) => ({ id: s.id, nodeId: s.nodeId ?? null })),
    }
  }
  const promptOf = (db, shotId) => {
    const nodeId = db.shots.find((s) => s.id === shotId)?.nodeId
    return db.nodes.find((n) => n.id === nodeId)?.prompt ?? ''
  }
  const waitForPrompt = async (shotId, want, timeoutMs = 8000) => {
    const started = Date.now()
    for (;;) {
      const prompt = promptOf(await readDb(), shotId)
      if (prompt.includes(want) || Date.now() - started > timeoutMs) return prompt
      await sleep(200)
    }
  }
  const waitSaved = () =>
    page
      .waitForFunction(
        () => document.querySelector('[data-storyboard-status]')?.textContent?.includes('已保存') ?? false,
        null,
        { timeout: 8000 },
      )
      .catch(() => {})

  // ① 建项目：一集两镜（手写提示词），第二镜**不绑任何资产**当对照
  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  await page.locator('[data-storyboard-add-episode]').click()
  await sleep(250)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(150)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(250)
  const shotIds = await shots.evaluateAll((els) => els.map((e) => e.getAttribute('data-storyboard-shot')))
  await page.locator(`[data-storyboard-shot-prompt="${shotIds[0]}"]`).fill('cinematic rain street')
  await page.locator(`[data-storyboard-shot-prompt="${shotIds[1]}"]`).fill('close-up parcel box')

  // ② 建场景与角色，都带描述
  await page.locator('[data-storyboard-add-scene]').click()
  await sleep(250)
  const sceneIds = await page
    .locator('[data-storyboard-scene]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-storyboard-scene')))
  const sceneId = sceneIds[sceneIds.length - 1]
  await page.locator(`[data-storyboard-asset-name="${sceneId}"]`).fill('雨夜街道')
  await page.locator(`[data-storyboard-asset-desc="${sceneId}"]`).fill('霓虹、积水、末班公交')
  await page.locator('[data-storyboard-add-character]').click()
  await sleep(250)
  const charIds = await page
    .locator('[data-storyboard-character] [data-storyboard-asset-name]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-storyboard-asset-name')))
  const charId = charIds[charIds.length - 1]
  await page.locator(`[data-storyboard-asset-name="${charId}"]`).fill('骑手')
  await page.locator(`[data-storyboard-asset-desc="${charId}"]`).fill('二十出头，雨衣，旧头盔')

  // ③ 只绑到第一镜
  await page.locator(`[data-storyboard-shot-scene-bind="${shotIds[0]}"]`).selectOption(sceneId)
  await page.locator(`[data-storyboard-shot-character="${shotIds[0]}"][data-character-id="${charId}"]`).click()
  await sleep(300)
  rec(
    g,
    '★ 绑了资产后界面提示"提示词里已带上设定"',
    (await page.locator('[data-storyboard-asset-prompt-hint]').count()) === 1,
  )
  await waitSaved()

  // ④ 铺到画布：绑了的带设定块，没绑的一个字不加
  await page.locator('[data-storyboard-lay-out]').click()
  await page
    .locator('[data-storyboard-lay-status="done"]')
    .waitFor({ state: 'visible', timeout: 15000 })
    .catch(() => {})
  let db = null
  for (let i = 0; i < 40; i += 1) {
    db = await readDb()
    if (db.shots.every((s) => s.nodeId)) break
    await sleep(200)
  }
  const prompt1 = await waitForPrompt(shotIds[0], '雨夜街道')
  const prompt2 = promptOf(await readDb(), shotIds[1])
  rec(
    g,
    '★★★ 绑了场景与角色的那一镜：提示词 = 原提示词 + 设定块（场景在前、角色在后、带"不要画进画面"）',
    prompt1.startsWith('cinematic rain street\n\n') &&
      prompt1.includes('不要画进画面') &&
      prompt1.includes('场景「雨夜街道」：霓虹、积水、末班公交') &&
      prompt1.includes('角色「骑手」：二十出头，雨衣，旧头盔') &&
      prompt1.indexOf('场景「雨夜街道」') < prompt1.indexOf('角色「骑手」'),
    prompt1.replace(/\n/g, ' ⏎ '),
  )
  rec(
    g,
    '★★ 没绑资产的第二镜：提示词**逐字不变**（一个字都不加）',
    prompt2 === 'close-up parcel box',
    JSON.stringify(prompt2),
  )

  // ⑤ 改描述 → 「刷新提示词」原地更新，且**不重跑出图**
  await page.locator(`[data-storyboard-asset-desc="${charId}"]`).fill('三十岁，戴护目镜')
  await waitSaved()
  await page.locator('[data-storyboard-sync-prompts]').click()
  await page
    .locator('[data-storyboard-lay-status="done"]')
    .waitFor({ state: 'visible', timeout: 10000 })
    .catch(() => {})
  const refreshed = await waitForPrompt(shotIds[0], '三十岁，戴护目镜')
  const afterSync = await readDb()
  rec(
    g,
    '★★★ 改完描述点「刷新提示词」：画布上的提示词换成新描述、旧描述没了',
    refreshed.includes('三十岁，戴护目镜') && !refreshed.includes('二十出头，雨衣，旧头盔'),
    refreshed.replace(/\n/g, ' ⏎ '),
  )
  rec(
    g,
    '★★ 刷新只改提示词：没绑资产的镜头没被动、也没有任何一次生成',
    promptOf(afterSync, shotIds[1]) === 'close-up parcel box' && afterSync.runs === 0,
    `第二镜=${JSON.stringify(promptOf(afterSync, shotIds[1]))} 运行记录=${afterSync.runs}`,
  )

  // ⑥ 导出用的是真正会跑的那段提示词
  const downloadPromise = page.waitForEvent('download', { timeout: 8000 })
  await page.locator('[data-storyboard-export]').click()
  const download = await downloadPromise.catch(() => null)
  let exported = ''
  if (download) {
    const filePath = await download.path()
    exported = filePath ? readFileSync(filePath, 'utf8') : ''
  }
  rec(
    g,
    '★★ 导出的分镜表里，提示词列就是**真正会跑的那段**（带设定块与新描述）',
    !!download && exported.includes('三十岁，戴护目镜') && exported.includes('不要画进画面'),
    `字节=${exported.length}`,
  )

  await page.screenshot({ path: `${OUT}/132-g132-asset-prompt.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G133 漫剧「定妆图 / 基准图」（对账 #419）：
//   角色出定妆图、场景出基准图：**一个节点 + 原地写回**，hash 镜像回资产，列表显示缩略图；
//   重出仍是同一个节点（不铺第二个）；刷新后缩略图还在。
// ────────────────────────────────────────────────────────────
async function g133(browser) {
  const g = 'G133 漫剧定妆图'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  const readDb = async () => {
    const [nodes, edges, runs, boards] = await Promise.all([
      sharedRows(page, 'nodes'),
      sharedRows(page, 'edges'),
      sharedRows(page, 'runRecords'),
      sharedRows(page, 'storyboards'),
    ])
    const doc = boards[0]?.doc
    return {
      nodes: nodes.map((n) => ({
        id: n.id,
        prompt: n.data?.prompt ?? '',
        hash: n.data?.assetHash ?? '',
      })),
      edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target })),
      runs: runs.length,
      characters: (doc?.characters ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        nodeId: c.nodeId ?? '',
        hash: c.baseHash ?? '',
        turnaroundNodeId: c.turnaroundNodeId ?? '',
        turnaroundHash: c.turnaroundHash ?? '',
      })),
      scenes: (doc?.scenes ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        nodeId: s.nodeId ?? '',
        hash: s.baseHash ?? '',
      })),
    }
  }
  const waitAsset = async (assetId, want = 'done', timeoutMs = 30000) => {
    const started = Date.now()
    for (;;) {
      const kind = await page
        .locator(`[data-storyboard-asset-status="${assetId}"]`)
        .getAttribute('data-kind')
        .catch(() => null)
      if (kind === want || Date.now() - started > timeoutMs) return kind
      await sleep(200)
    }
  }
  const waitTurnaround = async (assetId, want = 'done', timeoutMs = 30000) => {
    const started = Date.now()
    for (;;) {
      const kind = await page
        .locator(`[data-storyboard-asset-turnaround-status="${assetId}"]`)
        .getAttribute('data-kind')
        .catch(() => null)
      if (kind === want || Date.now() - started > timeoutMs) return kind
      await sleep(200)
    }
  }
  const waitRuns = async (n, timeoutMs = 15000) => {
    const started = Date.now()
    for (;;) {
      const db = await readDb()
      if (db.runs >= n || Date.now() - started > timeoutMs) return db
      await sleep(250)
    }
  }
  /**
   * 等**文档里**那条资产记上 nodeId / hash 再读。
   *
   * 状态行读到 `done` 只说明**内存里**镜像好了；文档是 400ms 防抖落库的 ——
   * 第一版就是在这里红的（节点已经在库里、资产上还什么都没有）。
   */
  const waitAssetSaved = async (kind, id, timeoutMs = 8000) => {
    const started = Date.now()
    for (;;) {
      const db = await readDb()
      const hit = (kind === 'char' ? db.characters : db.scenes).find((a) => a.id === id)
      if ((hit?.nodeId && hit?.hash) || Date.now() - started > timeoutMs) return db
      await sleep(200)
    }
  }
  const waitTurnaroundSaved = async (id, timeoutMs = 8000) => {
    const started = Date.now()
    for (;;) {
      const db = await readDb()
      const hit = db.characters.find((a) => a.id === id)
      if ((hit?.turnaroundNodeId && hit?.turnaroundHash) || Date.now() - started > timeoutMs) return db
      await sleep(200)
    }
  }

  // ① 建项目 + 配 mock 渠道 + 一条角色一条场景
  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  const projectUrl = page.url()
  await configureMockChannel(page)
  await sleep(500)
  await page.goto(projectUrl, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  await sleep(500)
  await page.locator('[data-storyboard-add-character]').click()
  await sleep(250)
  const charRows = await page
    .locator('[data-storyboard-character] [data-storyboard-asset-name]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-storyboard-asset-name')))
  const charId = charRows[charRows.length - 1]
  await page.locator(`[data-storyboard-asset-name="${charId}"]`).fill('骑手')
  await page.locator(`[data-storyboard-asset-desc="${charId}"]`).fill('二十出头，雨衣，旧头盔')
  await page.locator('[data-storyboard-add-scene]').click()
  await sleep(250)
  const sceneRows = await page
    .locator('[data-storyboard-scene] [data-storyboard-asset-name]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-storyboard-asset-name')))
  const sceneId = sceneRows[sceneRows.length - 1]
  await page.locator(`[data-storyboard-asset-name="${sceneId}"]`).fill('雨夜街道')
  await page.locator(`[data-storyboard-asset-desc="${sceneId}"]`).fill('霓虹、积水、末班公交')
  await sleep(300)
  rec(
    g,
    '★ 一开始两条资产都是「还没出定妆图 / 基准图」',
    (await waitAsset(charId, 'idle', 3000)) === 'idle' && (await waitAsset(sceneId, 'idle', 3000)) === 'idle',
  )

  // ② 角色：出定妆图（建节点 + 原地跑）
  await page.locator(`[data-storyboard-asset-base="${charId}"]`).click()
  const charDone = await waitAsset(charId)
  const afterChar = await waitAssetSaved('char', charId)
  const char = afterChar.characters.find((c) => c.id === charId)
  const charNode = afterChar.nodes.find((n) => n.id === char?.nodeId)
  rec(
    g,
    '★★★ 角色定妆图：跑完 → 资产上记着节点与 hash，节点提示词按资产拼（中性表情 + 不要文字）',
    charDone === 'done' &&
      afterChar.nodes.length === 1 &&
      typeof char?.hash === 'string' &&
      char.hash.length > 0 &&
      char.hash === charNode?.hash &&
      /角色定妆图：骑手。二十出头，雨衣，旧头盔。/.test(charNode?.prompt ?? '') &&
      (charNode?.prompt ?? '').includes('不要出现任何文字'),
    JSON.stringify({
      状态: charDone,
      节点数: afterChar.nodes.length,
      资产: char,
      节点: charNode,
    }),
  )
  /* 缩略图要**解码完**才算数：元素在 ≠ 图能显示（等 naturalWidth > 0，别 sleep 魔数） */
  const charImg = await page
    .waitForFunction(
      (id) => {
        const img = document.querySelector(`[data-storyboard-asset-image="${id}"] img`)
        return !!img && img.naturalWidth > 0
      },
      charId,
      { timeout: 8000 },
    )
    .then(() => true)
    .catch(() => false)
  rec(g, '★★ 列表里看得到定妆图（缩略图真解码）', charImg)

  // ③ 场景：出基准图（无人物空镜）
  await page.locator(`[data-storyboard-asset-base="${sceneId}"]`).click()
  const sceneDone = await waitAsset(sceneId)
  await waitRuns(2)
  const afterScene = await waitAssetSaved('scene', sceneId)
  const scene = afterScene.scenes.find((s) => s.id === sceneId)
  const sceneNode = afterScene.nodes.find((n) => n.id === scene?.nodeId)
  rec(
    g,
    '★★★ 场景基准图：提示词是「场景基准图 + 无人物空镜」，hash 也镜像回资产',
    sceneDone === 'done' &&
      afterScene.nodes.length === 2 &&
      typeof scene?.hash === 'string' &&
      scene.hash.length > 0 &&
      scene.hash === sceneNode?.hash &&
      (sceneNode?.prompt ?? '').includes('场景基准图：雨夜街道。霓虹、积水、末班公交。') &&
      (sceneNode?.prompt ?? '').includes('无人物空镜'),
    `prompt="${sceneNode?.prompt ?? ''}"`,
  )

  // ③b 多视角 turnaround：独立节点 + 定妆图连成参考图 + hash 镜像
  const nodesBeforeTurnaround = (await readDb()).nodes.length
  await page.locator(`[data-storyboard-asset-turnaround="${charId}"]`).click()
  const turnaroundDone = await waitTurnaround(charId)
  const afterTurnaround = await waitTurnaroundSaved(charId)
  const charAfterTurnaround = afterTurnaround.characters.find((c) => c.id === charId)
  const turnaroundNode = afterTurnaround.nodes.find(
    (n) => n.id === charAfterTurnaround?.turnaroundNodeId,
  )
  const hasTurnaroundRef = afterTurnaround.edges.some(
    (e) =>
      e.source === charAfterTurnaround?.nodeId &&
      e.target === charAfterTurnaround?.turnaroundNodeId,
  )
  rec(
    g,
    '★★ 多视角 turnaround：独立节点、定妆图连成参考图、hash 镜像回资产',
    turnaroundDone === 'done' &&
      afterTurnaround.nodes.length === nodesBeforeTurnaround + 1 &&
      typeof charAfterTurnaround?.turnaroundHash === 'string' &&
      charAfterTurnaround.turnaroundHash.length > 0 &&
      charAfterTurnaround.turnaroundHash === turnaroundNode?.hash &&
      hasTurnaroundRef &&
      /角色多视角设定图：骑手/.test(turnaroundNode?.prompt ?? '') &&
      (turnaroundNode?.prompt ?? '').includes('四格并排') &&
      (turnaroundNode?.prompt ?? '').includes('不要出现任何文字'),
    JSON.stringify({
      状态: turnaroundDone,
      节点数: afterTurnaround.nodes.length,
      角色: charAfterTurnaround,
      节点: turnaroundNode,
      参考边: hasTurnaroundRef,
    }),
  )

  // ④ 重出定妆图：仍是同一个节点（原地写回），运行记录 +1
  const nodesBefore = (await readDb()).nodes.length
  await page.locator(`[data-storyboard-asset-base="${charId}"]`).click()
  const afterRerun = await waitRuns(3)
  rec(
    g,
    '★★ 重出定妆图：又跑了一次（运行记录 +1），画布上**还是两个节点**（原地写回）',
    afterRerun.runs >= 3 && afterRerun.nodes.length === nodesBefore,
    `运行记录=${afterRerun.runs} 节点=${afterRerun.nodes.length}`,
  )

  // ⑤ 刷新后两张基准图都还在
  await page
    .waitForFunction(
      () => document.querySelector('[data-storyboard-status]')?.textContent?.includes('已保存') ?? false,
      null,
      { timeout: 8000 },
    )
    .catch(() => {})
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  await sleep(600)
  rec(
    g,
    '★★ 刷新后两张基准图仍在（hash 落库 + 素材还在）',
    (await page.locator(`[data-storyboard-asset-image="${charId}"] img`).count()) === 1 &&
      (await page.locator(`[data-storyboard-asset-image="${sceneId}"] img`).count()) === 1,
  )

  await page.screenshot({ path: `${OUT}/133-g133-base-image.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G142 漫剧「这一镜出视频」（对账 #429）：
//   #428 查实"引擎那条路是通的，差的只是接线" —— 这一组验的就是那段接线。
//   ① 只有**出了图**的那一镜才有「出视频」入口（不摆点了会被拒的按钮）
//   ② 出视频 = **另起一个** `mode:'video'` 节点，并把这一镜的图**连上去**
//   ③ 产物 hash 镜像回文档；**这一镜的图还在**（没被视频顶掉）
//   ④ 按钮改口（重出这一镜的视频）
// ────────────────────────────────────────────────────────────
async function g142(browser) {
  const g = 'G142 漫剧这一镜出视频'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const shots = page.locator('[data-storyboard-shot]')

  const readDb = async () => {
      const projectId = /\/storyboard\/([^/?]+)/.exec(page.url())?.[1] ?? ''
      const [nodes, edges, assets, boards] = await Promise.all([
        sharedRows(page, 'nodes'),
        sharedRows(page, 'edges'),
        sharedRows(page, 'assets'),
        sharedRows(page, 'storyboards'),
      ])
      const projectNodes = nodes.filter((row) => row.projectId === projectId)
      const projectEdges = edges.filter((row) => row.projectId === projectId)
      const doc =
        boards.find((row) => row.id === projectId || row.projectId === projectId)?.doc ?? null
      return {
        nodes: projectNodes.map((n) => ({
          id: n.id,
          mode: n.data?.mode ?? null,
          videoMode: n.data?.videoMode ?? null,
          durationSec: n.data?.durationSec ?? null,
          prompt: n.data?.prompt ?? null,
          assetHash: n.data?.assetHash ?? null,
        })),
        edges: projectEdges.map((e) => ({ source: e.source, target: e.target })),
        mimes: assets.map((a) => ({ hash: a.hash, mime: String(a.mime ?? '') })),
        shots: (doc?.shots ?? []).map((s) => ({
          id: s.id,
          nodeId: s.nodeId ?? null,
          imageHash: s.imageHash ?? null,
          durationSec: s.durationSec ?? null,
          videoNodeId: s.videoNodeId ?? null,
          videoEndNodeId: s.videoEndNodeId ?? null,
          videoHash: s.videoHash ?? null,
        })),
      }
    }
  /** 等到库里某个条件成立（画布 store 落库是 800ms 防抖，别拿墙钟赌） */
  const waitDb = async (predicate, timeoutMs = 30000) => {
    const started = Date.now()
    for (;;) {
      const db = await readDb()
      if (predicate(db) || Date.now() - started > timeoutMs) return db
      await sleep(250)
    }
  }

  /*
   * ① 先把渠道配好再建项目：
   * `configureMockChannel` 要整页跳去设置页 —— 放在写稿子**之前**就不会甩掉还没落库的稿子
   * （#427 那条教训：整页跳转会吃掉只在内存里的东西）。
   */
  const ch = await configureMockChannel(page)
  rec(g, '渠道验证通过（mock 带 video 模型）', ch.verified)

  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })
  await page.locator('[data-storyboard-script-body]').fill('雨夜快递：骑手在雨里送最后一单。')
  await page.locator('[data-storyboard-add-episode]').click()
  await sleep(250)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(150)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(250)
  const shot1 = await shots.nth(0).getAttribute('data-storyboard-shot')
  const shot2 = await shots.nth(1).getAttribute('data-storyboard-shot')
  const motionPrompt = '镜头缓慢推进，骑手抬头看向门牌，雨滴从画面右侧落下'
  await page.locator(`[data-storyboard-shot-scene="${shot1}"]`).fill('雨夜的街道，霓虹倒影')
  await page.locator(`[data-storyboard-shot-scene="${shot2}"]`).fill('十五楼门前，快递箱放下')
  await page.locator(`[data-storyboard-shot-video-prompt="${shot1}"]`).fill(motionPrompt)
  await sleep(250)
  rec(g, '★ 先有两镜可分', (await shots.count()) === 2, `镜=${await shots.count()}`)

  // ② 铺到画布
  await page.locator('[data-storyboard-lay-out]').click()
  const laid = await page
    .locator('[data-storyboard-lay-status="done"]')
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  const afterLay = await waitDb((db) => db.nodes.length === 2, 10000)
  rec(g, '★ 两镜都铺到画布', laid && afterLay.nodes.length === 2, `节点=${afterLay.nodes.length}`)

  // ③ 第一镜出图（原地写回）
  await page.locator(`[data-storyboard-shot-run="${shot1}"]`).click()
  const afterImage = await waitDb(
    (db) => !!db.shots.find((s) => s.id === shot1)?.imageHash,
    40000,
  )
  const imageHash = afterImage.shots.find((s) => s.id === shot1)?.imageHash ?? ''
  rec(g, '★ 第一镜出图（原地写回、hash 镜像回文档）', !!imageHash, `imageHash=${imageHash.slice(0, 10)}`)

  /*
   * ④ 入口的有无：**有图才给**。
   * 第二镜还没出图 ⇒ 没有画面可动 ⇒ 那个按钮不该出现（不摆点了会被拒的按钮）。
   */
  rec(
    g,
    '★★ 只有**出了图**的那一镜才有「出视频」入口（没图的那镜不摆按钮）',
    (await page.locator(`[data-storyboard-shot-video="${shot1}"]`).count()) === 1 &&
      (await page.locator(`[data-storyboard-shot-video="${shot2}"]`).count()) === 0,
  )
  rec(
    g,
    '★★ 有已出图但缺视频的镜头时，「这一集出视频」可用',
    (await page.locator('[data-storyboard-run-all-video]').isEnabled()) &&
      /缺视频的\s*1\s*个镜头/.test(
        (await page.locator('[data-storyboard-run-all-video]').getAttribute('title')) ?? '',
      ),
  )

  // ⑤ 整集出视频：当前只有第一镜具备条件 ⇒ 只跑它，不会碰没图的第二镜
  await page.locator('[data-storyboard-run-all-video]').click()
  const afterVideo = await waitDb(
    (db) => !!db.shots.find((s) => s.id === shot1)?.videoHash,
    60000,
  )
  const s1 = afterVideo.shots.find((s) => s.id === shot1)
  const videoNodeId = s1?.videoNodeId ?? ''
  const videoNode = afterVideo.nodes.find((n) => n.id === videoNodeId)
  const videoAsset = afterVideo.mimes.find((a) => a.hash === s1?.videoHash)
  const imageNodeAfter = afterVideo.nodes.find((n) => n.id === s1?.nodeId)
  rec(
    g,
    '★★★ 出视频 = **另起一个** `mode:video` 节点（节点 2 → 3）',
    afterVideo.nodes.length === 3 && videoNode?.mode === 'video',
    `节点=${afterVideo.nodes.length} 视频节点 mode=${videoNode?.mode ?? '无'}`,
  )
  rec(
    g,
    '★★★ 这一镜的图**连到了**视频节点上（连线就是 inputs —— G141 验过的那条机制）',
    afterVideo.edges.some((e) => e.source === s1?.nodeId && e.target === videoNodeId),
    `边=${afterVideo.edges.map((e) => `${e.source}→${e.target}`).join(',')}`,
  )
  rec(
    g,
    '★★★ 产物真是视频：这条 hash 在库里的 mime = video/mp4',
    !!videoAsset && videoAsset.mime === 'video/mp4' && !!s1?.videoHash,
    `mime=${videoAsset?.mime ?? '无'} hash=${(s1?.videoHash ?? '').slice(0, 10)}`,
  )
  rec(
    g,
    '★★★ 视频请求使用独立运镜提示词，并保留画面基准',
    typeof videoNode?.prompt === 'string' &&
      videoNode.prompt.includes(motionPrompt) &&
      videoNode.prompt.includes('画面基准：'),
    String(videoNode?.prompt ?? '').slice(0, 120),
  )
  rec(
    g,
    '★★★ 分镜时长写进视频节点，时间轴与视频生成使用同一秒数',
    videoNode?.durationSec === afterVideo.shots.find((s) => s.id === shot1)?.durationSec,
    `节点=${String(videoNode?.durationSec ?? '无')} 分镜=${String(afterVideo.shots.find((s) => s.id === shot1)?.durationSec ?? '无')}`,
  )
  rec(
    g,
    '★★★ **这一镜的图还在**（视频另起节点、没把图顶掉）—— 图与视频各占一个节点',
    s1?.imageHash === imageHash && imageNodeAfter?.assetHash === imageHash,
    `文档里的图=${(s1?.imageHash ?? '').slice(0, 10)} 节点上的图=${(imageNodeAfter?.assetHash ?? '无').slice(0, 10)}`,
  )
  rec(
    g,
    '★★ 出完之后按钮改口（重出这一镜的视频），状态行如实说结果',
    /重出这一镜的视频/.test(await page.locator(`[data-storyboard-shot-video="${shot1}"]`).innerText()) &&
      /已出/.test(await page.locator('[data-storyboard-lay-status="done"]').innerText()),
    (await page.locator('[data-storyboard-lay-status="done"]').innerText()).trim(),
  )
  rec(
    g,
    '★ 整集视频跑完后入口自动变灰（没有待出视频的镜头）',
    await page.locator('[data-storyboard-run-all-video]').isDisabled(),
  )

  /*
   * ⑥ 下一镜也出图后，重出第一镜 = 复用原视频节点 + 首尾帧。
   *
   * 这里同时守两件真实缺陷：
   * - 重出不能每次新建视频节点，否则画布会堆孤儿；
   * - 两张相邻分镜都已出图时，第二张必须作为尾帧连进去，而不是被忽略。
   */
  await page.locator(`[data-storyboard-shot-run="${shot2}"]`).click()
  const afterPairImage = await waitDb(
    (db) => !!db.shots.find((s) => s.id === shot2)?.imageHash,
    40000,
  )
  const shot2AfterImage = afterPairImage.shots.find((s) => s.id === shot2)
  const pairButtonText = await page.locator(`[data-storyboard-shot-video="${shot1}"]`).innerText()
  rec(
    g,
    '★★ 下一镜也出图后，第一镜按钮明确提示可用首尾帧',
    !!shot2AfterImage?.nodeId &&
      !!shot2AfterImage.imageHash &&
      /首尾帧/.test(pairButtonText),
    pairButtonText.trim(),
  )

  rec(
    g,
    '★★ 第二镜出图后，「这一集出视频」重新出现并只补缺的那一镜',
    (await page.locator('[data-storyboard-run-all-video]').isEnabled()) &&
      /缺视频的\s*1\s*个镜头/.test(
        (await page.locator('[data-storyboard-run-all-video]').getAttribute('title')) ?? '',
      ),
  )
  await page.locator('[data-storyboard-run-all-video]').click()
  const afterSecondVideo = await waitDb(
    (db) => !!db.shots.find((s) => s.id === shot2)?.videoHash,
    60000,
  )
  rec(
    g,
    '★★★ 整集出视频补齐第二镜，且没有重跑已有视频的第一镜',
    !!afterSecondVideo.shots.find((s) => s.id === shot2)?.videoHash &&
      afterSecondVideo.shots.find((s) => s.id === shot1)?.videoHash === s1?.videoHash,
    `第一镜=${(afterSecondVideo.shots.find((s) => s.id === shot1)?.videoHash ?? '').slice(0, 8)} 第二镜=${(afterSecondVideo.shots.find((s) => s.id === shot2)?.videoHash ?? '').slice(0, 8)}`,
  )

  const nodesBeforePair = afterSecondVideo.nodes.length
  const videoNodeBeforePair = s1?.videoNodeId ?? ''
  await page.locator(`[data-storyboard-shot-video="${shot1}"]`).click()
  const afterPairVideo = await waitDb((db) => {
    const current = db.shots.find((s) => s.id === shot1)
    const currentVideo = db.nodes.find((n) => n.id === current?.videoNodeId)
    return (
      current?.videoEndNodeId === shot2AfterImage?.nodeId &&
      currentVideo?.videoMode === 'first-last-frame' &&
      db.edges.some(
        (edge) =>
          edge.source === shot2AfterImage?.nodeId && edge.target === current?.videoNodeId,
      )
    )
  }, 60000)
  const pairShot = afterPairVideo.shots.find((s) => s.id === shot1)
  const pairVideoNode = afterPairVideo.nodes.find((n) => n.id === pairShot?.videoNodeId)
  const pairEdges = afterPairVideo.edges.filter(
    (edge) => edge.target === pairShot?.videoNodeId,
  )
  rec(
    g,
    '★★★ 重出视频复用同一个视频节点，不在画布上堆孤儿节点',
    !!videoNodeBeforePair &&
      pairShot?.videoNodeId === videoNodeBeforePair &&
      afterPairVideo.nodes.length === nodesBeforePair,
    `视频节点 ${videoNodeBeforePair.slice(0, 10)}→${(pairShot?.videoNodeId ?? '').slice(0, 10)} · 节点 ${nodesBeforePair}→${afterPairVideo.nodes.length}`,
  )
  rec(
    g,
    '★★★ 首尾帧真接了两条上游边，并把模式写成 first-last-frame',
    pairVideoNode?.videoMode === 'first-last-frame' &&
      pairShot?.videoEndNodeId === shot2AfterImage?.nodeId &&
      pairEdges.some((edge) => edge.source === pairShot?.nodeId) &&
      pairEdges.some((edge) => edge.source === shot2AfterImage?.nodeId),
    `模式=${pairVideoNode?.videoMode ?? '无'} 尾帧=${(pairShot?.videoEndNodeId ?? '').slice(0, 10)} 上游=${pairEdges.length}`,
  )
  rec(
    g,
    '★★ 首尾帧视频提示词追加下一镜衔接，不是继续复读静帧提示词',
    typeof pairVideoNode?.prompt === 'string' &&
      pairVideoNode.prompt.includes('镜头衔接：') &&
      pairVideoNode.prompt.includes('十五楼门前，快递箱放下'),
    String(pairVideoNode?.prompt ?? '').slice(-150),
  )
  rec(
    g,
    '★★ 首尾帧跑完后状态行明确说明用了两镜画面',
    /首尾帧/.test(await page.locator('[data-storyboard-lay-status="done"]').innerText()),
    (await page.locator('[data-storyboard-lay-status="done"]').innerText()).trim(),
  )

  await page.screenshot({ path: `${OUT}/142-g142-shot-video.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G143 漫剧「参考图回喂」（对账 #430）：
//   #419 的定妆图 / 基准图此前**只显示、不喂生成**（真功能在界面上长得跟假的一样）。
//   这一组守的就是"它真进了请求"：
//   ① 铺到画布时，场景 / 角色的基准图节点各自**连到**这一镜上（连线即 inputs）
//   ② 那一趟的运行记录 `inputs` 里带着**两张基准图的 hash**
//   ③ 换了绑定（不绑那个场景了）再出 ⇒ **旧的线必须断掉**（否则画面里混着上一版）
//   ④ 用户手工连进来的参考图不动
// ────────────────────────────────────────────────────────────
async function g143(browser) {
  const g = 'G143 漫剧参考图回喂'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const shots = page.locator('[data-storyboard-shot]')

  const readDb = async () => {
      const projectId = /\/storyboard\/([^/?]+)/.exec(page.url())?.[1] ?? ''
      const [nodes, edges, boards, runs] = await Promise.all([
        sharedRows(page, 'nodes'),
        sharedRows(page, 'edges'),
        sharedRows(page, 'storyboards'),
        sharedRows(page, 'runRecords'),
      ])
      const doc =
        boards.find((row) => row.id === projectId || row.projectId === projectId)?.doc ?? null
      return {
        nodes: nodes
          .filter((row) => row.projectId === projectId)
          .map((n) => ({ id: n.id, mode: n.data?.mode ?? null })),
        edges: edges
          .filter((row) => row.projectId === projectId)
          .map((e) => ({ source: e.source, target: e.target })),
        characters: (doc?.characters ?? []).map((c) => ({
          id: c.id,
          nodeId: c.nodeId ?? null,
          baseHash: c.baseHash ?? null,
        })),
        scenes: (doc?.scenes ?? []).map((s) => ({
          id: s.id,
          nodeId: s.nodeId ?? null,
          baseHash: s.baseHash ?? null,
        })),
        shots: (doc?.shots ?? []).map((s) => ({
          id: s.id,
          nodeId: s.nodeId ?? null,
          imageHash: s.imageHash ?? null,
          sceneId: s.sceneId ?? null,
        })),
        runs: runs
          .filter((row) => row.projectId === projectId)
          .map((r) => ({
            nodeId: r.nodeId,
            createdAt: r.createdAt ?? 0,
            version: r.version ?? 0,
            inputs: r.inputs ?? [],
          })),
      }
    }
  /** 等到库里某个条件成立（画布 store 落库是 800ms 防抖，别拿墙钟赌） */
  const waitDb = async (predicate, timeoutMs = 30000) => {
    const started = Date.now()
    for (;;) {
      const db = await readDb()
      if (predicate(db) || Date.now() - started > timeoutMs) return db
      await sleep(250)
    }
  }
  /**
   * ⚠️ **按 nodeId 认领，而且要最新那一趟**：`getAll` 是主键序不是创建序（#415 / #428 的教训），
   * 而这里同一个节点会跑两趟（换绑定前后各一次），取错一趟就会把"断开了"判成"还连着"。
   */
  const latestRun = (db, nodeId) =>
    db.runs
      .filter((r) => r.nodeId === nodeId)
      .sort((a, b) => a.createdAt - b.createdAt || a.version - b.version)
      .at(-1)

  /* 渠道要先配好：`configureMockChannel` 会整页跳去设置页，放写数据之前（#427 的教训） */
  await configureMockChannel(page, { isolate: true })
  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })

  // ① 一集 + 一镜 + 一角色 + 一场景
  await page.locator('[data-storyboard-add-episode]').click()
  await sleep(250)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(250)
  await page.locator('[data-storyboard-add-character]').click()
  await sleep(200)
  await page.locator('[data-storyboard-add-scene]').click()
  await sleep(300)

  const charId = (await page.locator('[data-storyboard-character]').first().getAttribute('data-storyboard-character')) ?? ''
  const sceneId = (await page.locator('[data-storyboard-scene]').first().getAttribute('data-storyboard-scene')) ?? ''
  const shot1 = (await shots.first().getAttribute('data-storyboard-shot')) ?? ''
  await page.locator(`[data-storyboard-asset-name="${charId}"]`).fill('骑手')
  await page.locator(`[data-storyboard-asset-desc="${charId}"]`).fill('二十出头，雨衣')
  await page.locator(`[data-storyboard-asset-name="${sceneId}"]`).fill('雨夜街道')
  await page.locator(`[data-storyboard-asset-desc="${sceneId}"]`).fill('霓虹、积水')
  await sleep(600)
  rec(g, '★ 一集一镜 + 一角色一场景都在', (await shots.count()) === 1 && !!charId && !!sceneId)

  // ② 出定妆图 / 基准图（两张都要等完再点下一张：跑的时候那块按钮是灰的）
  await page.locator(`[data-storyboard-asset-base="${charId}"]`).click()
  const afterChar = await waitDb(
    (db) => !!db.characters.find((c) => c.id === charId)?.baseHash,
    40000,
  )
  const charBase = afterChar.characters.find((c) => c.id === charId)?.baseHash ?? ''
  const charNode = afterChar.characters.find((c) => c.id === charId)?.nodeId ?? ''
  await page.locator(`[data-storyboard-asset-base="${sceneId}"]`).click()
  const afterScene = await waitDb(
    (db) => !!db.scenes.find((s) => s.id === sceneId)?.baseHash,
    40000,
  )
  const sceneBase = afterScene.scenes.find((s) => s.id === sceneId)?.baseHash ?? ''
  const sceneNode = afterScene.scenes.find((s) => s.id === sceneId)?.nodeId ?? ''
  rec(
    g,
    '★★ 定妆图 / 基准图各出一张（hash 与节点都镜像回资产）',
    !!charBase && !!sceneBase && !!charNode && !!sceneNode,
    `角色=${charBase.slice(0, 8)} 场景=${sceneBase.slice(0, 8)}`,
  )

  // ③ 绑定 + 铺到画布 ⇒ 参考图连线应当**当场**接上
  await page.locator(`[data-storyboard-shot-scene-bind="${shot1}"]`).selectOption(sceneId)
  await page.locator(`[data-storyboard-shot-character="${shot1}"][data-character-id="${charId}"]`).click()
  await sleep(400)
  await page.locator('[data-storyboard-lay-out]').click()
  const laid = await page
    .locator('[data-storyboard-lay-status="done"]')
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  const afterLay = await waitDb(
    (db) =>
      db.nodes.length === 3 &&
      db.edges.some((e) => e.source === sceneNode) &&
      db.edges.some((e) => e.source === charNode),
    15000,
  )
  const shotNode = afterLay.shots.find((s) => s.id === shot1)?.nodeId ?? ''
  rec(
    g,
    '★★★ 铺到画布时参考图**当场接上**：场景基准图 → 这一镜、角色定妆图 → 这一镜',
    laid &&
      !!shotNode &&
      afterLay.edges.some((e) => e.source === sceneNode && e.target === shotNode) &&
      afterLay.edges.some((e) => e.source === charNode && e.target === shotNode),
    `边=${afterLay.edges.map((e) => `${e.source}→${e.target}`).join(',')}`,
  )

  // ④ 出图 ⇒ 那一趟的请求里必须带着这两张图
  await page.locator(`[data-storyboard-shot-run="${shot1}"]`).click()
  const afterRun = await waitDb((db) => !!db.shots.find((s) => s.id === shot1)?.imageHash, 40000)
  const imageHash = afterRun.shots.find((s) => s.id === shot1)?.imageHash ?? ''
  const run1 = latestRun(afterRun, shotNode)
  const inputs1 = JSON.stringify(run1?.inputs ?? [])
  rec(g, '★ 这一镜出图（hash 镜像回文档）', !!imageHash, `图=${imageHash.slice(0, 8)}`)
  rec(
    g,
    '★★★ 那一趟运行记录 inputs 里**两张基准图的 hash 都在** —— 参考图真被送进渠道',
    !!charBase && !!sceneBase && inputs1.includes(charBase) && inputs1.includes(sceneBase),
    `inputs=${inputs1.slice(0, 120)}`,
  )
  rec(
    g,
    '★★ 两张都是 `asset` 类输入（不是被当成文本糊进提示词）',
    (run1?.inputs ?? []).filter((i) => i.kind === 'asset').length >= 2,
    `asset 类=${(run1?.inputs ?? []).filter((i) => i.kind === 'asset').length}`,
  )

  // ⑤ 换绑定：不绑那个场景了，再出一次 ⇒ 场景那条线必须**断掉**
  await page.locator(`[data-storyboard-shot-scene-bind="${shot1}"]`).selectOption('')
  await sleep(700)
  await page.locator(`[data-storyboard-shot-run="${shot1}"]`).click()
  const afterUnbind = await waitDb(
    (db) => {
      const shot = db.shots.find((s) => s.id === shot1)
      const run = latestRun(db, shot?.nodeId ?? '')
      return (
        !!shot &&
        !shot.sceneId &&
        !db.edges.some((e) => e.source === sceneNode && e.target === shot.nodeId) &&
        db.edges.some((e) => e.source === charNode && e.target === shot.nodeId) &&
        !!run &&
        !JSON.stringify(run.inputs).includes(sceneBase)
      )
    },
    40000,
  )
  const run2 = latestRun(afterUnbind, shotNode)
  const inputs2 = JSON.stringify(run2?.inputs ?? [])
  rec(
    g,
    '★★★ 不绑那个场景了 ⇒ **旧的那条线被断掉**（否则请求里同时喂上一版的图）',
    !afterUnbind.edges.some((e) => e.source === sceneNode && e.target === shotNode) &&
      afterUnbind.edges.some((e) => e.source === charNode && e.target === shotNode),
    `边=${afterUnbind.edges.map((e) => `${e.source}→${e.target}`).join(',')}`,
  )
  rec(
    g,
    '★★★ 重跑那一趟的 inputs 里**只剩角色的定妆图**（场景那张真的没再喂）',
    !!charBase && inputs2.includes(charBase) && !inputs2.includes(sceneBase),
    `inputs=${inputs2.slice(0, 120)}`,
  )

  await page.screenshot({ path: `${OUT}/143-g143-shot-refs.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G144 漫剧「导出合成包」（对账 #431；调研稿 §M7-6）：
//   漫剧全流程的最后一格 —— 前段（剧本 → 分镜 → 图 → 视频）都在，缺的是"怎么变成片"。
//   口径：**前端不编码**，导出纯文本（素材清单 + 一条能直接跑的 FFmpeg 命令 + SRT）。
//   ① 命令引用的是**素材文件夹里的真名**（`<hash>.<ext>`），不是编出来的 shot01.png
//   ② 没出图的镜头**不在命令里**，但在包里如实列出来（否则本地一跑就 No such file）
//   ③ SRT 的时间轴从 0 起、按分镜秒数走（与命令的时间轴同一条）
// ────────────────────────────────────────────────────────────
async function g144(browser) {
  const g = 'G144 漫剧导出合成包'
  const ctx = await newCtx(browser, { acceptDownloads: true })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const shots = page.locator('[data-storyboard-shot]')
  /** 下载是**按文件名认领**的，不按下标（同一个纪律：getAll 是主键序不是创建序） */
  const downloads = []
  page.on('download', (d) => downloads.push(d))
  let storyboardProjectId = ''

  const readDb = async () => {
      const [assets, boards, runs] = await Promise.all([
        sharedRows(page, 'assets'),
        sharedRows(page, 'storyboards'),
        sharedRows(page, 'runRecords'),
      ])
      const doc = boards.find((row) => row.projectId === storyboardProjectId)?.doc
      return {
        mimes: assets.map((a) => ({
          hash: a.hash,
          mime: String(a.mime ?? ''),
          bytes: Number(a.bytesLength ?? 0) > 0 ? 1 : 0,
        })),
        shots: (doc?.shots ?? []).map((s) => ({
          id: s.id,
          imageHash: s.imageHash ?? null,
          videoHash: s.videoHash ?? null,
          dialogue: s.dialogue ?? '',
          durationSec: s.durationSec ?? 0,
        })),
        runs: runs.map((r) => ({
          nodeId: r.nodeId,
          status: String(r.status ?? ''),
          error: r.error?.message ? String(r.error.message).slice(0, 80) : '',
        })),
      }
    }
  const waitDb = async (predicate, timeoutMs = 30000) => {
    const started = Date.now()
    for (;;) {
      const db = await readDb()
      if (predicate(db) || Date.now() - started > timeoutMs) return db
      await sleep(250)
    }
  }
  const waitFor = async (predicate, timeoutMs = 15000) => {
    const started = Date.now()
    for (;;) {
      if (predicate()) return true
      if (Date.now() - started > timeoutMs) return false
      await sleep(200)
    }
  }

  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  storyboardProjectId = page.url().split('/').pop() ?? ''
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })

  await page.locator('[data-storyboard-add-episode]').click()
  await sleep(250)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(150)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(300)
  const shot1 = (await shots.nth(0).getAttribute('data-storyboard-shot')) ?? ''
  const shot2 = (await shots.nth(1).getAttribute('data-storyboard-shot')) ?? ''
  /**
   * 画面描述必须写：铺到画布时节点的提示词就取它（`shotPrompt` 留空回落画面）。
   * 一句都不写的话，节点的提示词是空串 ⇒ `toRunRequest` 返回 null ⇒ **根本不会发起请求**
   * （第一版就栽在这里：点了「出图」，既没有运行记录也没有产物）。
   */
  await page.locator(`[data-storyboard-shot-scene="${shot1}"]`).fill('雨里骑车的第一视角')
  await page.locator(`[data-storyboard-shot-scene="${shot2}"]`).fill('把箱子放在门口')
  await fillShotLine(page, shot1, '今天最后一单')
  await page.locator(`[data-storyboard-shot-duration="${shot1}"]`).fill('5')
  await fillShotLine(page, shot2, '我会送到')
  await sleep(700)
  rec(
    g,
    '★ 两镜 + 各自的台词与秒数都在（第 1 镜 5 秒，第 2 镜用默认）',
    (await shots.count()) === 2 && (await page.locator('[data-storyboard-export-pack]').count()) === 1,
  )

  /**
   * 只给第一镜种一张真 PNG，第二镜**故意留白**。
   * 同时种一条 BGM，直接验合成包是否把它加进命令。
   * 生成链由 G129/G142 单独覆盖；本组不经过模型，避免真实渠道超时污染导出判据。
   */
  const imageHash = 'g144-image-a'
  const bgmHash = 'g144-bgm'
  const voiceHash = 'g144-voice'
  const now = Date.now()
  await sharedPut(page, 'assets', {
    id: imageHash,
    hash: imageHash,
    mime: 'image/png',
    bytes: { __qhType: 'u8', base64: solidPngBuffer(320, 180, [120, 180, 80]).toString('base64') },
    width: 320,
    height: 180,
    createdAt: now,
    projectId: storyboardProjectId,
  })
  await sharedPut(page, 'assets', {
    id: bgmHash,
    hash: bgmHash,
    mime: 'audio/wav',
    bytes: { __qhType: 'u8', base64: wavPcmBuffer().toString('base64') },
    createdAt: now,
    projectId: storyboardProjectId,
  })
  await sharedPut(page, 'assets', {
    id: voiceHash,
    hash: voiceHash,
    mime: 'audio/wav',
    bytes: { __qhType: 'u8', base64: wavPcmBuffer().toString('base64') },
    createdAt: now,
    projectId: storyboardProjectId,
  })
  const board = (await sharedRows(page, 'storyboards')).find(
    (row) => row.projectId === storyboardProjectId,
  )
  await sharedPut(page, 'storyboards', {
    ...board,
    updatedAt: now,
    doc: {
      ...board.doc,
      episodes: board.doc.episodes.map((episode, index) =>
        index === 0
          ? { ...episode, bgmHash, bgmName: '合成包测试.wav', bgmVolume: 0.35 }
          : episode,
      ),
      shots: board.doc.shots.map((shot, index) =>
        index === 0
          ? {
              ...shot,
              imageHash,
              lines: shot.lines.map((line, lineIndex) =>
                lineIndex === 0
                  ? {
                      ...line,
                      voice: 'alloy',
                      audioHash: voiceHash,
                      audioName: '第一镜配音.wav',
                    }
                  : line,
              ),
            }
          : shot,
      ),
    },
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-storyboard-page]', { timeout: 10000 }).catch(() => {})
  const afterSeed = await waitDb(
    (db) => !!db.shots.find((s) => s.id === shot1)?.imageHash,
    10000,
  )
  const expectedFile = `${imageHash}.png`
  rec(
    g,
    '★ 第一镜出图、第二镜故意没出（合成包的两条分支才有得测）',
    afterSeed.shots.length === 2 &&
      !!afterSeed.shots.find((s) => s.id === shot1)?.imageHash &&
      !afterSeed.shots.find((s) => s.id === shot2)?.imageHash,
    `第一镜=${imageHash.slice(0, 8)} 第二镜=${afterSeed.shots.find((s) => s.id === shot2)?.imageHash ?? '无图'}`,
  )

  // 导出合成包（两个文件：.md 与 .srt）
  await page.locator('[data-storyboard-export-pack]').click()
  const gotBoth = await waitFor(() => downloads.length >= 2, 20000)
  const mdDl = downloads.find((d) => d.suggestedFilename().endsWith('.md'))
  const srtDl = downloads.find((d) => d.suggestedFilename().endsWith('.srt'))
  rec(
    g,
    '★★ 一次导出 = 两个文件（合成包 .md + 字幕 .srt）',
    gotBoth && !!mdDl && !!srtDl,
    downloads.map((d) => d.suggestedFilename()).join(' · '),
  )
  if (!mdDl || !srtDl) {
    rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
    await ctx.close()
    return
  }
  const mdPath = `${OUT}/144-pack.md`
  const srtPath = `${OUT}/144-pack.srt`
  await mdDl.saveAs(mdPath)
  await srtDl.saveAs(srtPath)
  const mdText = readFileSync(mdPath, 'utf8')
  const srtText = readFileSync(srtPath, 'utf8')
  const commandSection = mdText.split('## 二、合成命令')[1]?.split('## 三、背景音乐')[0] ?? ''

  rec(
    g,
    '★★★ 命令引用的是**素材文件夹里的真名**（`<hash>.<ext>`）—— 不是编出来的 shot01.png',
    mdText.includes(`-i ${expectedFile}`) && !/shot0?1\.png/.test(mdText),
    `期望文件=${expectedFile}`,
  )
  rec(
    g,
    '★★★ 没出图的那一镜**不在命令里**，但包里如实写明是哪一镜',
    /**
     * 量的是**命令里几个输入**（`-i` 出现几次）—— 两个镜头只有一个出了图，
     * 命令里就必须只有一个 `-i`。不按"有没有某个字样"判：那是我第一版写错的判据
     * （去命令段里找"第 1 镜"，而命令里只有文件名）。
     */
    (commandSection.match(/-i /g) ?? []).length === 4 &&
      !commandSection.includes('g144-image-b') &&
      /第 2 镜：还没出图/.test(mdText) &&
      !/-i undefined/.test(mdText),
    `命令里 -i 次数=${(commandSection.match(/-i /g) ?? []).length}（成片素材 1 + BGM 1 + 配音 1 + SRT 1） 缺料段=${(
      mdText.split('缺料的镜头')[1] ?? ''
    )
      .split('##')[0]
      ?.trim()
      .slice(0, 60)}`,
  )
  rec(
    g,
    '★★ BGM 进了同一条 FFmpeg 命令：循环、裁到总时长、按文档音量混入',
    mdText.includes('背景音乐') &&
      mdText.includes('-stream_loop -1 -i g144-bgm.wav') &&
      mdText.includes('atrim=0:5,volume=0.35'),
    `BGM 段=${(mdText.split('## 三、背景音乐')[1] ?? '').split('##')[0]?.trim().slice(0, 100)}`,
  )
  rec(
    g,
    '★★ 台词配音与 BGM 混进同一条命令，起点和字幕同源',
    mdText.includes('配音') &&
      mdText.includes('-i g144-voice.wav') &&
      mdText.includes('adelay=0|0') &&
      mdText.includes('amix=inputs=2'),
    'voice=g144-voice.wav delay=0',
  )
  rec(
    g,
    '★★★ SRT 的时间轴从 0 起、按分镜秒数走（第 1 镜 5 秒）—— 与命令的时间轴同一条',
    srtText.includes('00:00:00,000 --> 00:00:05,000') && srtText.includes('今天最后一单'),
    srtText.split('\n').slice(0, 3).join(' / '),
  )
  rec(
    g,
    '★★ 包里写了"去哪找素材文件夹"（还没选目录时指到设置里的存储栏）',
    mdText.includes('设置 → 存储') && mdText.includes('ffmpeg -y'),
  )
  rec(
    g,
    '★ 状态行如实说导出结果',
    /已导出合成包（2 个文件）/.test(await page.locator('[data-storyboard-status]').innerText()),
    (await page.locator('[data-storyboard-status]').innerText()).trim(),
  )

  await page.screenshot({ path: `${OUT}/144-g144-pack.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G145 漫剧「时间轴预览」（对账 #432；调研稿 §M7-6 的预览那一半）：
//   零依赖：静帧按分镜秒数走、视频用它自己的长度。
//   ① 段数与导出**同源**（都取 `episodeTimeline`）—— 没出图的镜头不占时间轴
//   ② 静帧会**自动推进**（不是只能手点"下一镜"）
//   ③ 上一镜 / 暂停 / 关闭三件都在，Esc 也能关
// ────────────────────────────────────────────────────────────
async function g145(browser) {
  const g = 'G145 漫剧时间轴预览'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const shots = page.locator('[data-storyboard-shot]')
  /** 浮层与入口按钮是**两个**属性（同名会一次命中两个元素，见组件里的注释） */
  const overlay = page.locator('[data-storyboard-preview-overlay]')
  const counter = page.locator('[data-preview-counter]')
  let storyboardProjectId = ''
  const choosePicker = async (name, value) => {
    const picker = page.locator(`[data-choice-picker="${name}"]`)
    await picker.locator('button').click()
    await picker.locator(`[data-choice-option="${value}"]`).click()
  }
  const choiceOptions = async (name) => {
    const picker = page.locator(`[data-choice-picker="${name}"]`)
    await picker.locator('button').click()
    const options = await picker
      .locator('[data-choice-option]')
      .evaluateAll((nodes) =>
        nodes.map((node) => ({
          value: node.getAttribute('data-choice-option') ?? '',
          text: node.textContent ?? '',
        })),
      )
    await page.keyboard.press('Escape')
    return options
  }

  const readDb = async () => {
      const [boards, nodes, assets, edges] = await Promise.all([
        sharedRows(page, 'storyboards'),
        sharedRows(page, 'nodes'),
        sharedRows(page, 'assets'),
        sharedRows(page, 'edges'),
      ])
      const doc = boards.find((row) => row.projectId === storyboardProjectId)?.doc
      return {
        nodes: nodes
          .filter((row) => row.projectId === storyboardProjectId)
          .map((node) => ({
            id: String(node.id),
            type: node.type,
            data: node.data ?? {},
          })),
        assets: assets
          .filter((row) => row.projectId === storyboardProjectId)
          .map((asset) => ({
            hash: asset.hash ?? asset.id,
            mime: asset.mime,
          })),
        edges: edges
          .filter((row) => row.projectId === storyboardProjectId)
          .map((edge) => ({
            source: edge.source,
            target: edge.target,
          })),
        characters: (doc?.characters ?? []).map((c) => ({
          id: c.id,
          name: c.name,
          voice: c.voice ?? null,
          speed: typeof c.speed === 'number' ? c.speed : null,
        })),
        episodes: (doc?.episodes ?? []).map((e) => ({
          id: e.id,
          bgmHash: e.bgmHash ?? null,
          bgmName: e.bgmName ?? null,
          bgmVolume: typeof e.bgmVolume === 'number' ? e.bgmVolume : null,
        })),
        shots: (doc?.shots ?? []).map((s) => ({
          id: s.id,
          nodeId: s.nodeId ?? null,
          imageHash: s.imageHash ?? null,
          videoNodeId: s.videoNodeId ?? null,
          videoHash: s.videoHash ?? null,
          lines: (s.lines ?? []).map((line) => ({
            id: line.id,
            text: line.text ?? '',
            voice: line.voice ?? null,
            audioHash: line.audioHash ?? null,
          })),
        })),
      }
    }
  const waitDb = async (predicate, timeoutMs = 30000) => {
    const started = Date.now()
    for (;;) {
      const db = await readDb()
      if (predicate(db) || Date.now() - started > timeoutMs) return db
      await sleep(250)
    }
  }
  /** 等那行字变成期望的样子（自动推进这类按它判，不拿墙钟赌） */
  const waitText = async (locator, pattern, timeoutMs = 12000) => {
    const started = Date.now()
    for (;;) {
      const text = await locator.innerText().catch(() => '')
      if (pattern.test(text)) return text
      if (Date.now() - started > timeoutMs) return text
      await sleep(150)
    }
  }

  const speechChannel = await configureMockChannel(page, { isolate: true })
  rec(g, '配音渠道验证通过', speechChannel.verified)

  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  storyboardProjectId = page.url().split('/').pop() ?? ''
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })

  await page.locator('[data-storyboard-add-episode]').click()
  await sleep(250)
  await page.locator('[data-storyboard-add-character]').click()
  await sleep(250)
  const characterId =
    (await page.locator('[data-storyboard-character]').first().getAttribute('data-storyboard-character')) ??
    ''
  await choosePicker(`storyboard-character-voice-${characterId}`, 'nova')
  await page.locator(`[data-storyboard-character-speed="${characterId}"]`).fill('1.2')
  const characterVoice = await waitDb(
    (db) =>
      db.characters[0]?.voice === 'nova' &&
      db.characters[0]?.speed === 1.2,
    5000,
  )

  const bgmChooserPromise = page.waitForEvent('filechooser', { timeout: 8000 })
  await page.locator('[data-storyboard-bgm-pick]').click()
  const bgmChooser = await bgmChooserPromise.catch(() => null)
  if (bgmChooser) {
    await bgmChooser.setFiles({
      name: '雨夜主题.wav',
      mimeType: 'audio/wav',
      buffer: wavPcmBuffer(),
    })
  }
  const bgmStored = await waitDb((db) => !!db.episodes[0]?.bgmHash, 10000)
  const bgmAudioShown = await page
    .locator('[data-storyboard-bgm-audio]')
    .waitFor({ state: 'attached', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  rec(
    g,
    '★ 背景音乐能导入：WAV 落 assets、集上写回 hash / 原名，并出现本地播放器',
    !!bgmChooser && !!bgmStored.episodes[0]?.bgmHash && bgmAudioShown,
    `hash=${bgmStored.episodes[0]?.bgmHash ?? 'n/a'} 名称=${bgmStored.episodes[0]?.bgmName ?? 'n/a'}`,
  )
  await page.locator('[data-storyboard-bgm-volume]').evaluate((el) => {
    const input = el
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, '35')
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const bgmVolume = await waitDb((db) => db.episodes[0]?.bgmVolume === 0.35, 5000)
  rec(
    g,
    '★ BGM 音量写回文档（0..1，刷新与合成包共用同一值）',
    bgmVolume.episodes[0]?.bgmVolume === 0.35,
    `volume=${bgmVolume.episodes[0]?.bgmVolume ?? 'n/a'}`,
  )

  for (let i = 0; i < 3; i += 1) {
    await page.locator('[data-storyboard-add-shot]').click()
    await sleep(150)
  }
  await sleep(300)
  const ids = []
  for (let i = 0; i < 3; i += 1) ids.push((await shots.nth(i).getAttribute('data-storyboard-shot')) ?? '')
  /** 画面描述必须写：铺出去节点的提示词就取它（空提示词 ⇒ 不发请求，见第 91 批记录） */
  await page.locator(`[data-storyboard-shot-scene="${ids[0]}"]`).fill('雨里骑车')
  await page.locator(`[data-storyboard-shot-scene="${ids[1]}"]`).fill('把箱子放下')
  await page.locator(`[data-storyboard-shot-scene="${ids[2]}"]`).fill('转身走远')
  await choosePicker(`storyboard-shot-transition-${ids[0]}`, 'fade')
  await page.locator(`[data-storyboard-shot-transition-seconds="${ids[0]}"]`).fill('0.5')
  const firstLineInput = await fillShotLine(page, ids[0], '第一镜的台词')
  const currentLineId =
    (await firstLineInput.getAttribute('data-storyboard-line-text')) ?? ''
  const secondLineInput = await fillShotLine(page, ids[1], '第二镜的台词')
  const secondLineId =
    (await secondLineInput.getAttribute('data-storyboard-line-text')) ?? ''
  await choosePicker(`storyboard-line-speaker-${currentLineId}`, characterId)
  await choosePicker(`storyboard-line-speaker-${secondLineId}`, characterId)
  await sleep(500)
  const inheritedVoiceLabel = await page
    .locator(`[data-choice-picker="storyboard-line-voice-${currentLineId}"] button`)
    .innerText()
  rec(
    g,
    '★★ 角色默认音色 / 语速落库，台词留空时明确显示跟随角色',
    characterVoice.characters[0]?.voice === 'nova' &&
      characterVoice.characters[0]?.speed === 1.2 &&
      inheritedVoiceLabel.includes('nova'),
    `voice=${characterVoice.characters[0]?.voice ?? 'n/a'} speed=${characterVoice.characters[0]?.speed ?? 'n/a'} label=${inheritedVoiceLabel}`,
  )
  const characterVoiceShot = await page
    .locator(`[data-storyboard-character="${characterId}"]`)
    .screenshot({
      path: `${OUT}/145-character-voice.png`,
      animations: 'disabled',
    })
    .catch(() => Buffer.alloc(0))
  rec(
    g,
    '★ 角色默认音色与语速在资产行内完整渲染（截图级）',
    characterVoiceShot.length > 1000,
    `png=${characterVoiceShot.length}B`,
  )
  const baseButtonFit = await page
    .locator(`[data-storyboard-asset-base="${characterId}"]`)
    .evaluate((el) => ({
      whiteSpace: getComputedStyle(el).whiteSpace,
      height: Math.round(el.getBoundingClientRect().height),
    }))
  rec(
    g,
    '★ 窄资产行里的操作按钮不拆成竖排文字',
    baseButtonFit.whiteSpace === 'nowrap' && baseButtonFit.height <= 36,
    `whiteSpace=${baseButtonFit.whiteSpace} height=${baseButtonFit.height}`,
  )
  await page.locator(`[data-storyboard-line-voice="${currentLineId}"]`).click()
  const voiceStored = await waitDb((db) => !!db.shots[0]?.lines[0]?.audioHash, 15000)
  const voiceAudioShown = await page
    .locator('[data-storyboard-line-audio]')
    .first()
    .waitFor({ state: 'attached', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  rec(
    g,
    '★ 单句台词能生成配音：音频落 assets、行上写回 hash，并出现播放器',
    !!voiceStored.shots[0]?.lines[0]?.audioHash && voiceAudioShown,
    `hash=${voiceStored.shots[0]?.lines[0]?.audioHash ?? 'n/a'}`,
  )
  rec(
    g,
    '★★ 生成配音不会把角色默认音色硬写进台词，后续改角色仍可继续继承',
    voiceStored.shots[0]?.lines[0]?.voice === null,
    `lineVoice=${voiceStored.shots[0]?.lines[0]?.voice ?? 'null'}`,
  )
  rec(
    g,
    '★★ 还有未配音台词时，「补齐本集配音」可用并显示待补句数',
    (await page.locator('[data-storyboard-run-all-voice]').isEnabled()) &&
      /还缺配音的\s*1\s*句台词/.test(
        (await page.locator('[data-storyboard-run-all-voice]').getAttribute('title')) ?? '',
      ),
  )
  const firstAudioHash = voiceStored.shots[0]?.lines[0]?.audioHash ?? ''
  await page.locator('[data-storyboard-run-all-voice]').click()
  const batchVoices = await waitDb(
    (db) =>
      !!db.shots[0]?.lines[0]?.audioHash &&
      !!db.shots[1]?.lines[0]?.audioHash,
    20000,
  )
  rec(
    g,
    '★★★ 补齐本集配音只跑缺的那一句，已有音频 hash 不变',
    batchVoices.shots[0]?.lines[0]?.audioHash === firstAudioHash &&
      !!batchVoices.shots[1]?.lines[0]?.audioHash,
    `第一句=${(batchVoices.shots[0]?.lines[0]?.audioHash ?? '').slice(0, 8)} 第二句=${(batchVoices.shots[1]?.lines[0]?.audioHash ?? '').slice(0, 8)}`,
  )
  rec(
    g,
    '★ 整集配音完成后入口自动变灰',
    await page.locator('[data-storyboard-run-all-voice]').isDisabled(),
  )
  /* 第 1 镜 1 秒：让"自动推进"这件事在冒烟里几秒内就能验到 */
  await page.locator(`[data-storyboard-shot-duration="${ids[0]}"]`).fill('1')
  await page.locator(`[data-storyboard-shot-duration="${ids[1]}"]`).fill('5')
  await sleep(700)

  /**
   * 这一组只验时间轴：直接种两张**真能解码**的 PNG，
   * 不经过渠道 / 铺画布 / runEngine。生成链由 G129/G142 单独覆盖，
   * 否则一个真实渠道超时就会把"预览是否会推进"这条完全无关的判据拖红。
   */
  const imageA = 'g145-image-a'
  const imageB = 'g145-image-b'
  const imageNodeA = 'g145-node-a'
  const imageNodeB = 'g145-node-b'
  for (const [hash, nodeId, color] of [
    [imageA, imageNodeA, [220, 80, 80]],
    [imageB, imageNodeB, [70, 120, 220]],
  ]) {
    await sharedPut(page, 'assets', {
      id: hash,
      hash,
      mime: 'image/png',
      bytes: {
        __qhType: 'u8',
        base64: solidPngBuffer(320, 180, color).toString('base64'),
      },
      width: 320,
      height: 180,
      createdAt: Date.now(),
      projectId: storyboardProjectId,
    })
    await sharedPut(page, 'nodes', {
      id: nodeId,
      projectId: storyboardProjectId,
      type: 'generation',
      parentId: null,
      x: 240,
      y: hash === imageA ? 220 : 500,
      w: 260,
      h: 220,
      title: hash === imageA ? '第一镜画面' : '第二镜画面',
      disabled: false,
      data: {
        mode: 'image',
        count: 1,
        ratio: '16:9',
        assetHash: hash,
        naturalSize: { width: 320, height: 180 },
        prompt: hash === imageA ? '雨里骑车' : '把箱子放下',
        model: 'GPT Image 2',
        thumbOrder: [hash],
      },
    })
  }
  const currentBoard = (await sharedRows(page, 'storyboards')).find(
    (row) => row.projectId === storyboardProjectId,
  )
  await sharedPut(page, 'storyboards', {
    ...currentBoard,
    updatedAt: Date.now(),
    doc: {
      ...currentBoard.doc,
      shots: currentBoard.doc.shots.map((shot, index) =>
        index === 0
          ? { ...shot, nodeId: imageNodeA, imageHash: imageA }
          : index === 1
            ? { ...shot, nodeId: imageNodeB, imageHash: imageB }
            : shot,
      ),
    },
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-storyboard-page]', { timeout: 10000 }).catch(() => {})
  const withImages = await waitDb(
    (db) => db.shots.filter((s) => !!s.imageHash).length === 2 && !db.shots[2]?.imageHash,
    15000,
  )
  rec(
    g,
    '★ 前两镜出图、第三镜故意没出（时间轴的两条分支才有得测）',
    withImages.shots.filter((s) => !!s.imageHash).length === 2,
    `有图=${withImages.shots.filter((s) => !!s.imageHash).length}/3`,
  )
  const srtButton = page.locator('[data-storyboard-export-srt]')
  rec(
    g,
    '★★ 有台词的已出图镜头让「导出 SRT」可用，并显示字幕条数',
    (await srtButton.isEnabled()) &&
      /2\s*条字幕/.test((await srtButton.getAttribute('title')) ?? ''),
    (await srtButton.getAttribute('title')) ?? '',
  )
  const srtDownloadPromise = page
    .waitForEvent('download', { timeout: 10000 })
    .catch(() => null)
  await srtButton.click()
  const srtDownload = await srtDownloadPromise
  const srtPath = srtDownload ? await srtDownload.path() : null
  const srtText = srtPath ? readFileSync(srtPath, 'utf8') : ''
  rec(
    g,
    '★★★ 导出的 SRT 是真实文件，内容、文件名与时间轴同源',
    /字幕\.srt$/.test(srtDownload?.suggestedFilename() ?? '') &&
      srtText.includes('1\n00:00:00,000 --> 00:00:01,000\n第一镜的台词') &&
      srtText.includes('2\n00:00:01,000 --> 00:00:06,000\n第二镜的台词'),
    `file=${srtDownload?.suggestedFilename() ?? 'none'} bytes=${srtText.length}`,
  )

  // 打开预览
  await page.locator('[data-storyboard-preview]').click()
  await overlay.waitFor({ state: 'visible', timeout: 8000 })
  const first = await waitText(counter, /1\/2/)
  /**
   * ⚠️ 计数行是**立刻**渲染的，而素材要等 `useAssetMeta` 把字节取回来才挂上元素 ——
   * 直接数会偶尔数到 0（**第四十一轮全量真撞上了**：计数写着 1/2，图还没挂）。
   * 所以按"元素真出现"等，不拿墙钟赌，也不把这条判据拆成两条。
   */
  const media = page.locator('[data-preview-media="image"], [data-preview-media="video"]')
  const mediaShown = await media
    .first()
    .waitFor({ state: 'attached', timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  rec(
    g,
    '★★★ 时间轴与导出同源：总段数是 **2**（没出图的那一镜不占时间轴），且素材真挂上了',
    /1\/2/.test(first) && mediaShown && (await media.count()) === 1,
    `${first.trim()} 素材元素=${await media.count()}`,
  )
  const firstFade = await media.first().evaluate((el) => ({
    marker: el.getAttribute('data-preview-fade-out') === 'true',
    animation: getComputedStyle(el).animationName,
    duration: getComputedStyle(el).animationDuration,
  }))
  rec(
    g,
    '★★★ 第一镜设置淡入淡出后，预览首段确实挂上淡出动画',
    firstFade.marker && firstFade.animation !== 'none' && firstFade.duration === '0.5s',
    `marker=${firstFade.marker} animation=${firstFade.animation} duration=${firstFade.duration}`,
  )
  const previewBgm = await page
    .locator('[data-preview-bgm-audio]')
    .waitFor({ state: 'attached', timeout: 5000 })
    .then(() => true)
    .catch(() => false)
  rec(
    g,
    '★ 时间轴预览播放这一集时带着同一份 BGM',
    previewBgm && (await page.locator('[data-preview-bgm]').count()) === 1,
    `audio=${previewBgm}`,
  )
  const previewVoice = await page
    .locator('[data-preview-voice-audio]')
    .first()
    .waitFor({ state: 'attached', timeout: 5000 })
    .then(() => true)
    .catch(() => false)
  rec(
    g,
    '★ 台词配音也沿同一集时间轴挂进预览（不是只在编辑页能听）',
    previewVoice,
    `voiceAudio=${previewVoice}`,
  )

  /**
   * 静帧要**自己往下走**：第 1 镜 1 秒 ⇒ 等它推进到 2/2。
   * 判据是"那行字变了"，不是"等了 N 秒"——截图 / 解码快慢都不该影响结论。
   */
  const advanced = await waitText(counter, /2\/2/, 12000)
  rec(g, '★★★ 静帧按分镜秒数**自动推进**（不是只能手点下一镜）', /2\/2/.test(advanced), advanced.trim())
  await media.first().waitFor({ state: 'attached', timeout: 5000 }).catch(() => {})
  const secondFade = await media.first().evaluate((el) => ({
    marker: el.getAttribute('data-preview-fade-in') === 'true',
    animation: getComputedStyle(el).animationName,
    duration: getComputedStyle(el).animationDuration,
  }))
  rec(
    g,
    '★★★ 自动推进后的下一镜确实挂上淡入动画（转场与时间轴同源）',
    secondFade.marker && secondFade.animation !== 'none' && secondFade.duration === '0.5s',
    `marker=${secondFade.marker} animation=${secondFade.animation} duration=${secondFade.duration}`,
  )

  // 上一镜 / 暂停 / Esc
  await page.locator('[data-preview-prev]').click()
  const back = await waitText(counter, /1\/2/, 5000)
  rec(g, '★「上一镜」回到第 1 镜', /1\/2/.test(back), back.trim())
  const playLabel = (await page.locator('[data-preview-play]').innerText()).trim()
  await page.locator('[data-preview-play]').click()
  const pausedLabel = (await page.locator('[data-preview-play]').innerText()).trim()
  rec(g, '★「暂停 / 播放」按钮跟着状态改口', playLabel !== pausedLabel, `${playLabel} → ${pausedLabel}`)

  await page.keyboard.press('Escape')
  const closed = await overlay
    .waitFor({ state: 'detached', timeout: 5000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '★★ Esc 关闭预览（与灯箱同一套键盘口径）', closed)

  // 再开一次，用按钮关
  await page.locator('[data-storyboard-preview]').click()
  await overlay.waitFor({ state: 'visible', timeout: 8000 })
  await page.locator('[data-preview-close]').click()
  const closedByButton = await overlay
    .waitFor({ state: 'detached', timeout: 5000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '★「关闭」按钮也能关（两条出口都留着）', closedByButton)

  const digitalHumanButton = page.locator(
    `[data-storyboard-shot-digital-human="${ids[0]}"]`,
  )
  const digitalHumanShown = await digitalHumanButton
    .waitFor({ state: 'visible', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  const digitalHumanTitle = digitalHumanShown
    ? ((await digitalHumanButton.getAttribute('title')) ?? '')
    : ''
  rec(
    g,
    '★★ 整镜已有配音时出现「数字人口播」入口，并标明实际模型',
    digitalHumanShown &&
      (await digitalHumanButton.isEnabled()) &&
      /数字人口播\s*Std/.test(digitalHumanTitle),
    `title=${digitalHumanTitle || 'none'}`,
  )
  await digitalHumanButton.click()
  const digitalHumanDb = await waitDb((db) => {
    const shot = db.shots[0]
    return (
      !!shot?.videoHash &&
      db.nodes.some((node) => node.id === shot.videoNodeId) &&
      db.assets.some(
        (asset) => asset.hash === shot.videoHash && asset.mime === 'video/mp4',
      )
    )
  }, 20000)
  const digitalShot = digitalHumanDb.shots[0]
  const digitalNode = digitalHumanDb.nodes.find((node) => node.id === digitalShot?.videoNodeId)
  const digitalAsset = digitalHumanDb.assets.find((asset) => asset.hash === digitalShot?.videoHash)
  rec(
    g,
    '★★★ 数字人口播真实走通：视频 hash 写回镜头、节点落库且产物是 video/mp4',
    !!digitalShot?.videoHash &&
      !!digitalNode &&
      digitalNode.type === 'generation' &&
      digitalAsset?.mime === 'video/mp4',
    `shot=${(digitalShot?.videoHash ?? 'none').slice(0, 8)} node=${digitalShot?.videoNodeId ?? 'none'} type=${digitalNode?.type ?? 'none'} mime=${digitalAsset?.mime ?? 'none'}`,
  )
  rec(
    g,
    '★★ 数字人口播视频节点保留人像图上游连线',
    !!digitalShot?.nodeId &&
      !!digitalShot?.videoNodeId &&
      digitalHumanDb.edges.some(
        (edge) => edge.source === digitalShot.nodeId && edge.target === digitalShot.videoNodeId,
      ),
    `${digitalShot?.nodeId ?? 'none'} → ${digitalShot?.videoNodeId ?? 'none'}`,
  )

  const shotVideoPreview = page.locator(
    `[data-storyboard-shot-video-preview="${ids[0]}"] video`,
  )
  const shotVideoPreviewShown = await shotVideoPreview
    .waitFor({ state: 'attached', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  const shotVideoFacts = shotVideoPreviewShown
    ? await shotVideoPreview.evaluate((video) => ({
        controls: video.hasAttribute('controls'),
        src: video.getAttribute('src') ?? '',
      }))
    : { controls: false, src: '' }
  rec(
    g,
    '★★ 镜头生成视频后可在卡片内直接预览当前版本',
    shotVideoPreviewShown && shotVideoFacts.controls && shotVideoFacts.src.length > 0,
    `controls=${shotVideoFacts.controls} src=${shotVideoFacts.src.slice(0, 32)}`,
  )
  const shotVideoDownload = page
    .waitForEvent('download', { timeout: 10000 })
    .catch(() => null)
  await page.locator(`[data-storyboard-download-video="${ids[0]}"]`).click()
  rec(
    g,
    '★ 当前镜头视频可直接下载',
    !!(await shotVideoDownload),
  )

  const oldVideoNodeId = digitalShot?.videoNodeId ?? ''
  const oldVideoHash = digitalShot?.videoHash ?? ''
  const upscaleButton = page.locator(`[data-storyboard-shot-upscale="${ids[0]}"]`)
  const upscaleShown = await upscaleButton
    .waitFor({ state: 'visible', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  if (upscaleShown) await upscaleButton.click()
  const upscalePanel = page.locator(`[data-storyboard-upscale-panel="${ids[0]}"]`)
  const upscaleTargetOptions = await choiceOptions(
    `storyboard-upscale-target-${ids[0]}`,
  ).catch(() => [])
  const fpsTargetIndex = upscaleTargetOptions.findIndex((option) =>
    option.text.includes('RH 视频补帧'),
  )
  const topazTargetIndex = upscaleTargetOptions.findIndex((option) =>
    option.text.includes('Topaz 视频超清'),
  )
  let fpsHasNoSettings = false
  if (fpsTargetIndex >= 0) {
    await choosePicker(
      `storyboard-upscale-target-${ids[0]}`,
      upscaleTargetOptions[fpsTargetIndex]?.value ?? '',
    )
    await page.waitForTimeout(100)
    fpsHasNoSettings =
      (await page
        .locator(`[data-choice-picker="storyboard-upscale-resolution-${ids[0]}"]`)
        .count()
        .catch(() => 0)) === 0 &&
      (await page
        .locator(`[data-choice-picker="storyboard-upscale-fps-${ids[0]}"]`)
        .count()
        .catch(() => 0)) === 0
  }
  rec(
    g,
    '★★ 已有视频时出现真实「视频后处理」入口；补帧模型不伪造清晰度 / 帧率',
    upscaleShown &&
      (await upscalePanel.isVisible().catch(() => false)) &&
      upscaleTargetOptions.some((option) => option.text.includes('Topaz 视频超清')) &&
      upscaleTargetOptions.some((option) => option.text.includes('RH 视频超分')) &&
      fpsTargetIndex >= 0 &&
      fpsHasNoSettings,
    `入口=${upscaleShown} 目标=${upscaleTargetOptions.map((option) => option.text).join(' / ')} 补帧无档位=${fpsHasNoSettings}`,
  )
  if (topazTargetIndex >= 0) {
    await choosePicker(
      `storyboard-upscale-target-${ids[0]}`,
      upscaleTargetOptions[topazTargetIndex]?.value ?? '',
    )
  }
  await choosePicker(`storyboard-upscale-resolution-${ids[0]}`, '4k')
  await choosePicker(`storyboard-upscale-fps-${ids[0]}`, '60')
  await page.locator(`[data-storyboard-upscale-submit="${ids[0]}"]`).click()
  const upscaleDb = await waitDb((db) => {
    const shot = db.shots[0]
    const next = db.nodes.find((node) => node.id === shot?.videoNodeId)
    return (
      !!shot?.videoNodeId &&
      shot.videoNodeId !== oldVideoNodeId &&
      !!shot.videoHash &&
      next?.data?.model === 'Topaz 视频超清' &&
      next?.data?.assetMime === 'video/mp4'
    )
  }, 20000)
  const upscaleShot = upscaleDb.shots[0]
  const upscaleNode = upscaleDb.nodes.find((node) => node.id === upscaleShot?.videoNodeId)
  const oldVideoStillThere = upscaleDb.nodes.find((node) => node.id === oldVideoNodeId)
  rec(
    g,
    '★★★ 视频超清真实走通：4K / 60fps 结果落新视频节点，镜头指向新 hash',
    !!upscaleShot?.videoHash &&
      upscaleShot.videoHash !== oldVideoHash &&
      !!upscaleNode &&
      upscaleNode.data?.channelId !== undefined &&
      upscaleNode.data?.resolution === '4k' &&
      upscaleNode.data?.fps === '60' &&
      upscaleDb.assets.some(
        (asset) => asset.hash === upscaleShot.videoHash && asset.mime === 'video/mp4',
      ),
    `旧=${oldVideoNodeId}/${oldVideoHash.slice(0, 8)} 新=${upscaleShot?.videoNodeId ?? 'none'}/${(upscaleShot?.videoHash ?? '').slice(0, 8)} model=${upscaleNode?.data?.model ?? 'none'}`,
  )
  rec(
    g,
    '★★ 超清不覆盖旧视频：旧节点与旧素材仍在，并保留旧视频 → 新视频的上游连线',
    !!oldVideoStillThere &&
      oldVideoStillThere.data?.assetHash === oldVideoHash &&
      upscaleDb.edges.some(
        (edge) =>
          edge.source === oldVideoNodeId &&
          edge.target === upscaleShot?.videoNodeId,
      ),
    `旧节点=${oldVideoStillThere?.id ?? 'none'} 边=${oldVideoNodeId} → ${upscaleShot?.videoNodeId ?? 'none'}`,
  )

  const videoEraseBefore = upscaleShot?.videoNodeId ?? ''
  const videoEraseButton = page.locator(`[data-storyboard-video-erase="${ids[0]}"]`)
  const videoEraseShown = await videoEraseButton
    .waitFor({ state: 'visible', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  if (videoEraseShown) await videoEraseButton.click()
  const videoEraseTargets = await choiceOptions(
    `storyboard-video-erase-target-${ids[0]}`,
  ).catch(() => [])
  const eraseProIndex = videoEraseTargets.findIndex((option) =>
    option.text.includes('火山字幕擦除 精细化版'),
  )
  if (eraseProIndex >= 0) {
    await choosePicker(
      `storyboard-video-erase-target-${ids[0]}`,
      videoEraseTargets[eraseProIndex]?.value ?? '',
    )
  }
  rec(
    g,
    '★★ 已有视频时出现真实「字幕擦除」入口和官方标准 / 精细化模型',
    videoEraseShown &&
      (await page
        .locator(`[data-storyboard-video-erase-panel="${ids[0]}"]`)
        .isVisible()
        .catch(() => false)) &&
      videoEraseTargets.some((option) => option.text.includes('火山字幕擦除 标准版')) &&
      videoEraseTargets.some((option) => option.text.includes('火山字幕擦除 精细化版')),
    `入口=${videoEraseShown} 模型=${JSON.stringify(videoEraseTargets.map((option) => option.text))}`,
  )
  await page.locator(`[data-storyboard-video-erase-submit="${ids[0]}"]`).click()
  const videoEraseDb = await waitDb((db) => {
    const shot = db.shots[0]
    const next = db.nodes.find((node) => node.id === shot?.videoNodeId)
    return (
      !!shot?.videoNodeId &&
      shot.videoNodeId !== videoEraseBefore &&
      next?.data?.model === '火山字幕擦除 精细化版' &&
      next?.data?.assetMime === 'video/mp4'
    )
  }, 20000)
  const videoEraseShot = videoEraseDb.shots[0]
  const videoEraseNode = videoEraseDb.nodes.find(
    (node) => node.id === videoEraseShot?.videoNodeId,
  )
  const videoBeforeEraseStillThere = videoEraseDb.nodes.find(
    (node) => node.id === videoEraseBefore,
  )
  rec(
    g,
    '★★★ 字幕擦除真实走通：结果落独立新视频节点，旧视频与上游连线保留',
    !!videoEraseShot?.videoHash &&
      videoEraseNode?.data?.model === '火山字幕擦除 精细化版' &&
      videoEraseDb.assets.some(
        (asset) =>
          asset.hash === videoEraseShot.videoHash && asset.mime === 'video/mp4',
      ) &&
      !!videoBeforeEraseStillThere &&
      videoEraseDb.edges.some(
        (edge) =>
          edge.source === videoEraseBefore &&
          edge.target === videoEraseShot?.videoNodeId,
      ),
    `旧=${videoEraseBefore} 新=${videoEraseShot?.videoNodeId ?? 'none'} hash=${(videoEraseShot?.videoHash ?? '').slice(0, 8)}`,
  )

  const videoEditNodeBefore = videoEraseShot?.videoNodeId ?? ''
  const videoEditButton = page.locator(`[data-storyboard-video-edit="${ids[0]}"]`)
  const videoEditShown = await videoEditButton
    .waitFor({ state: 'visible', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  if (videoEditShown) await videoEditButton.click()
  const videoEditInstruction = '把白天改成雨夜，保持人物动作和镜头运动不变'
  const videoEditTargets = await choiceOptions(
    `storyboard-video-edit-target-${ids[0]}`,
  ).catch(() => [])
  const klingTargetIndex = videoEditTargets.findIndex((option) =>
    option.text.includes('Kling O3 Pro 视频编辑'),
  )
  const universalTargetIndex = videoEditTargets.findIndex((option) =>
    option.text.includes('全能视频X 视频编辑'),
  )
  const wanEditTargetIndex = videoEditTargets.findIndex((option) =>
    option.text.includes('万相2.7 视频编辑'),
  )
  let klingHasNoResolution = false
  let klingReferenceChecked = false
  if (klingTargetIndex >= 0) {
    await choosePicker(
      `storyboard-video-edit-target-${ids[0]}`,
      videoEditTargets[klingTargetIndex]?.value ?? '',
    )
    await page.waitForTimeout(100)
    klingHasNoResolution =
      (await page
        .locator(`[data-choice-picker="storyboard-video-edit-resolution-${ids[0]}"]`)
        .count()
        .catch(() => 0)) === 0
    const reference = page.locator(
      `[data-storyboard-video-edit-reference="${ids[0]}"]`,
    )
    klingReferenceChecked =
      (await reference.count().catch(() => 0)) === 1 &&
      (await reference.isChecked().catch(() => false))
  }
  rec(
    g,
    '★★ Kling O3 Pro 出现在视频编辑模型里：无虚假清晰度档，并默认参考当前画面',
    klingTargetIndex >= 0 &&
      universalTargetIndex >= 0 &&
      wanEditTargetIndex >= 0 &&
      klingHasNoResolution &&
      klingReferenceChecked,
    `models=${JSON.stringify(videoEditTargets.map((option) => option.text))} kling=${klingTargetIndex} universal=${universalTargetIndex} wan=${wanEditTargetIndex} noResolution=${klingHasNoResolution} reference=${klingReferenceChecked}`,
  )
  rec(
    g,
    '★★ 已有镜头视频时出现真实「视频编辑」入口和官方模型',
    videoEditShown &&
      (await page
        .locator(`[data-storyboard-video-edit-panel="${ids[0]}"]`)
        .isVisible()
        .catch(() => false)) &&
      videoEditTargets.some((option) =>
        option.text.includes('全能视频X 视频编辑'),
      ),
  )
  await page
    .locator(`[data-storyboard-video-edit-instruction="${ids[0]}"]`)
    .fill(videoEditInstruction)
  await page.locator(`[data-storyboard-video-edit-submit="${ids[0]}"]`).click()
  const videoEditDb = await waitDb((db) => {
    const shot = db.shots[0]
    const next = db.nodes.find((node) => node.id === shot?.videoNodeId)
    return (
      !!shot?.videoNodeId &&
      shot.videoNodeId !== videoEditNodeBefore &&
      next?.data?.model === 'Kling O3 Pro 视频编辑' &&
      next?.data?.assetMime === 'video/mp4'
    )
  }, 20000)
  const videoEditShot = videoEditDb.shots[0]
  const videoEditNode = videoEditDb.nodes.find((node) => node.id === videoEditShot?.videoNodeId)
  const upscaleNodeStillThere = videoEditDb.nodes.find(
    (node) => node.id === videoEditNodeBefore,
  )
  rec(
    g,
    '★★★ Kling 视频编辑真实走通：新视频落独立节点，镜头画面与视频都作为真实上游',
    !!videoEditShot?.videoHash &&
      videoEditNode?.data?.prompt === videoEditInstruction &&
      videoEditDb.assets.some(
        (asset) =>
          asset.hash === videoEditShot.videoHash && asset.mime === 'video/mp4',
      ),
    `node=${videoEditShot?.videoNodeId ?? 'none'} hash=${(videoEditShot?.videoHash ?? '').slice(0, 8)} prompt=${videoEditNode?.data?.prompt ?? 'none'} resolution=${String(videoEditNode?.data?.resolution ?? 'none')}`,
  )
  rec(
    g,
    '★★ 视频编辑保留上一版视频节点，并保留输入视频 / 当前画面 → 编辑结果的两条连线',
    !!upscaleNodeStillThere &&
      videoEditDb.edges.some(
        (edge) =>
          edge.source === videoEditNodeBefore &&
          edge.target === videoEditShot?.videoNodeId,
      ) &&
      videoEditDb.edges.some(
        (edge) =>
          edge.source === imageNodeA &&
          edge.target === videoEditShot?.videoNodeId,
      ),
    `${videoEditNodeBefore} + ${imageNodeA} → ${videoEditShot?.videoNodeId ?? 'none'}`,
  )

  const videoExtendNodeBefore = videoEditShot?.videoNodeId ?? ''
  const videoExtendButton = page.locator(`[data-storyboard-video-extend="${ids[0]}"]`)
  const videoExtendShown = await videoExtendButton
    .waitFor({ state: 'visible', timeout: 8000 })
    .then(() => true)
    .catch(() => false)
  if (videoExtendShown) await videoExtendButton.click()
  const videoExtendInstruction = '人物继续向前走，镜头缓慢跟随，保持雨夜氛围'
  const videoExtendTargets = await choiceOptions(
    `storyboard-video-extend-target-${ids[0]}`,
  ).catch(() => [])
  const wanExtendIndex = videoExtendTargets.findIndex((option) =>
    option.text.includes('万相2.7 视频续写'),
  )
  const rhExtendIndex = videoExtendTargets.findIndex((option) =>
    option.text.includes('全能视频X 视频续写'),
  )
  const proExtendIndex = videoExtendTargets.findIndex((option) =>
    option.text.includes('全能视频V3.1 Pro 视频扩展'),
  )
  let rhExtendNoResolution = false
  let proExtendNoDuration = false
  if (rhExtendIndex >= 0) {
    await choosePicker(
      `storyboard-video-extend-target-${ids[0]}`,
      videoExtendTargets[rhExtendIndex]?.value ?? '',
    )
    await page.waitForTimeout(100)
    rhExtendNoResolution =
      (await page
        .locator(`[data-choice-picker="storyboard-video-extend-resolution-${ids[0]}"]`)
        .count()
        .catch(() => 0)) === 0 &&
      (await page
        .locator(`[data-choice-picker="storyboard-video-extend-duration-${ids[0]}"]`)
        .count()
        .catch(() => 0)) === 1
  }
  if (proExtendIndex >= 0) {
    await choosePicker(
      `storyboard-video-extend-target-${ids[0]}`,
      videoExtendTargets[proExtendIndex]?.value ?? '',
    )
    await page.waitForTimeout(100)
    proExtendNoDuration =
      (await page
        .locator(`[data-choice-picker="storyboard-video-extend-duration-${ids[0]}"]`)
        .count()
        .catch(() => 0)) === 0 &&
      (await page
        .locator(`[data-choice-picker="storyboard-video-extend-resolution-${ids[0]}"]`)
        .count()
        .catch(() => 0)) === 1
  }
  rec(
    g,
    '★★ 新增续写模型各自只显示真实参数：全能视频X 有秒数无清晰度，V3.1 有清晰度无秒数',
    wanExtendIndex >= 0 &&
      rhExtendIndex >= 0 &&
      proExtendIndex >= 0 &&
      rhExtendNoResolution &&
      proExtendNoDuration,
    `models=${JSON.stringify(videoExtendTargets.map((option) => option.text))} rhNoResolution=${rhExtendNoResolution} proNoDuration=${proExtendNoDuration}`,
  )
  if (wanExtendIndex >= 0) {
    await choosePicker(
      `storyboard-video-extend-target-${ids[0]}`,
      videoExtendTargets[wanExtendIndex]?.value ?? '',
    )
  }
  rec(
    g,
    '★★ 已有镜头视频时出现真实「视频续写」入口和官方模型',
    videoExtendShown &&
      (await page
        .locator(`[data-storyboard-video-extend-panel="${ids[0]}"]`)
        .isVisible()
        .catch(() => false)) &&
      videoExtendTargets.some((option) =>
        option.text.includes('万相2.7 视频续写'),
      ),
  )
  await page
    .locator(`[data-storyboard-video-extend-instruction="${ids[0]}"]`)
    .fill(videoExtendInstruction)
  await choosePicker(`storyboard-video-extend-resolution-${ids[0]}`, '1080P')
  await choosePicker(`storyboard-video-extend-duration-${ids[0]}`, '8')
  await page.locator(`[data-storyboard-video-extend-submit="${ids[0]}"]`).click()
  const videoExtendDb = await waitDb((db) => {
    const shot = db.shots[0]
    const next = db.nodes.find((node) => node.id === shot?.videoNodeId)
    return (
      !!shot?.videoNodeId &&
      shot.videoNodeId !== videoExtendNodeBefore &&
      next?.data?.model === '万相2.7 视频续写' &&
      next?.data?.assetMime === 'video/mp4'
    )
  }, 20000)
  const videoExtendShot = videoExtendDb.shots[0]
  const videoExtendNode = videoExtendDb.nodes.find(
    (node) => node.id === videoExtendShot?.videoNodeId,
  )
  const videoEditNodeStillThere = videoExtendDb.nodes.find(
    (node) => node.id === videoExtendNodeBefore,
  )
  rec(
    g,
    '★★★ 视频续写真实走通：1080P / 8 秒新视频落独立节点，指令与时长都落库',
    !!videoExtendShot?.videoHash &&
      videoExtendNode?.data?.prompt === videoExtendInstruction &&
      videoExtendNode?.data?.resolution === '1080P' &&
      videoExtendNode?.data?.durationSec === 8 &&
      videoExtendDb.assets.some(
        (asset) =>
          asset.hash === videoExtendShot.videoHash && asset.mime === 'video/mp4',
      ),
    `node=${videoExtendShot?.videoNodeId ?? 'none'} duration=${videoExtendNode?.data?.durationSec ?? 'none'} prompt=${videoExtendNode?.data?.prompt ?? 'none'}`,
  )
  rec(
    g,
    '★★ 视频续写保留上一版视频节点，并保留输入视频 → 续写结果的连线',
    !!videoEditNodeStillThere &&
      videoExtendDb.edges.some(
        (edge) =>
          edge.source === videoExtendNodeBefore &&
          edge.target === videoExtendShot?.videoNodeId,
      ),
    `${videoExtendNodeBefore} → ${videoExtendShot?.videoNodeId ?? 'none'}`,
  )

  // ★ 同一角色多句台词：先生成第二句配音，再合并成一条音轨做整镜口播
  const beforeMixed = await readDb()
  const digitalHumanNodeBefore = beforeMixed.shots[0]?.videoNodeId ?? ''
  const digitalHumanHashBefore = beforeMixed.shots[0]?.videoHash ?? ''
  await page.locator(`[data-storyboard-line-add="${ids[0]}"]`).click()
  await sleep(300)
  const lineTextInputs = page.locator(
    `[data-storyboard-lines="${ids[0]}"] [data-storyboard-line-text]`,
  )
  const mixedLineInput = lineTextInputs.last()
  const mixedLineId = (await mixedLineInput.getAttribute('data-storyboard-line-text')) ?? ''
  await mixedLineInput.fill('这是同一角色的第二句台词')
  await choosePicker(`storyboard-line-speaker-${mixedLineId}`, characterId)
  await page.locator(`[data-storyboard-line-voice="${mixedLineId}"]`).click()
  const withSecondAudio = await waitDb(
    (db) =>
      !!db.shots[0]?.lines.find((line) => line.id === mixedLineId)?.audioHash,
    20000,
  )
  const secondAudioReady = !!withSecondAudio.shots[0]?.lines.find(
    (line) => line.id === mixedLineId,
  )?.audioHash
  const assetsBeforeDigitalHuman = new Set(
    withSecondAudio.assets.map((asset) => asset.hash),
  )
  const mixedButton = page.locator(`[data-storyboard-shot-digital-human="${ids[0]}"]`)
  const mixedButtonText = await mixedButton.innerText().catch(() => '')
  await mixedButton.click()
  const mixedDone = await waitDb(
    (db) => {
      const shot = db.shots[0]
      return (
        !!shot?.videoNodeId &&
        shot.videoHash !== digitalHumanHashBefore &&
        db.assets.some(
          (asset) =>
            !assetsBeforeDigitalHuman.has(asset.hash) && asset.mime === 'audio/wav',
        )
      )
    },
    30000,
  )
  const mixedAudio = mixedDone.assets.find(
    (asset) =>
      !assetsBeforeDigitalHuman.has(asset.hash) && asset.mime === 'audio/wav',
  )
  rec(
    g,
    '★★★ 同一角色多句台词先合并为一条 WAV，再生成整镜数字人口播',
    secondAudioReady &&
      /2 句/.test(mixedButtonText) &&
      !!mixedAudio &&
      mixedDone.shots[0]?.videoHash !== digitalHumanHashBefore,
    `第二句配音=${secondAudioReady} 按钮=${mixedButtonText} 合并音频=${mixedAudio?.hash?.slice(0, 8) ?? '无'} 视频=${digitalHumanHashBefore.slice(0, 8)}→${(mixedDone.shots[0]?.videoHash ?? '').slice(0, 8)} 节点=${digitalHumanNodeBefore}→${mixedDone.shots[0]?.videoNodeId ?? '无'}`,
  )

  await page.screenshot({ path: `${OUT}/145-g145-preview.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G149 漫剧「对白层」（对账 #435；研究稿 §34 / §468 的建议 (a)）：
//   以前一镜只有**一句自由文本**。现在对白是独立的一层：一镜多句 + 每句的说话人。
//   ① 一镜能加两句、能选说话人
//   ② 导出的 SRT 里这一镜**按字数分秒数**出两条字幕，且正文**不带说话人前缀**（观众视角）
//   ③ 预览那一行**带**说话人（制作视角）—— 同一个事实，两个视角各有各的读法
//   ④ 删一句就少一条字幕
// ────────────────────────────────────────────────────────────
async function g149(browser) {
  const g = 'G149 漫剧对白层'
  const ctx = await newCtx(browser, { acceptDownloads: true })
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const shots = page.locator('[data-storyboard-shot]')
  const overlay = page.locator('[data-storyboard-preview-overlay]')
  const downloads = []
  page.on('download', (d) => downloads.push(d))

  const readDb = async () => {
    const boards = await sharedRows(page, 'storyboards')
    const doc = boards[0]?.doc
    return {
      characters: (doc?.characters ?? []).map((c) => ({ id: c.id, name: c.name })),
      shots: (doc?.shots ?? []).map((s) => ({
        id: s.id,
        nodeId: s.nodeId ?? null,
        imageHash: s.imageHash ?? null,
        lines: (s.lines ?? []).map((l) => ({
          id: l.id,
          text: l.text,
          speakerId: l.speakerId ?? '',
        })),
      })),
    }
  }
  const waitDb = async (predicate, timeoutMs = 30000) => {
    const started = Date.now()
    for (;;) {
      const db = await readDb()
      if (predicate(db) || Date.now() - started > timeoutMs) return db
      await sleep(250)
    }
  }
  const waitFor = async (predicate, timeoutMs = 15000) => {
    const started = Date.now()
    for (;;) {
      if (predicate()) return true
      if (Date.now() - started > timeoutMs) return false
      await sleep(200)
    }
  }

  await configureMockChannel(page, { isolate: true })
  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })

  await page.locator('[data-storyboard-add-episode]').click()
  await sleep(250)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(250)
  const shotId = (await shots.first().getAttribute('data-storyboard-shot')) ?? ''

  // 一个角色（说话人下拉要他）
  await page.locator('[data-storyboard-add-character]').click()
  await sleep(300)
  const charId = (await page.locator('[data-storyboard-character]').first().getAttribute('data-storyboard-character')) ?? ''
  await page.locator(`[data-storyboard-asset-name="${charId}"]`).fill('骑手')
  await page.locator(`[data-storyboard-shot-scene="${shotId}"]`).fill('雨里骑车')
  await page.locator(`[data-storyboard-shot-duration="${shotId}"]`).fill('6')
  await sleep(400)

  rec(
    g,
    '★ 一开始是空态（"可以是空的（空镜）"），不是摆一个必须填的框',
    (await page.locator(`[data-storyboard-lines-empty="${shotId}"]`).count()) === 1,
  )

  // ① 两句 + 说话人
  await fillShotLine(page, shotId, '第一句')
  await fillShotLine(page, shotId, '第二句')
  const lineRows = page.locator(`[data-storyboard-lines="${shotId}"] [data-storyboard-line]`)
  rec(g, '★★★ 一镜能加两句（列表里两行）', (await lineRows.count()) === 2, `行数=${await lineRows.count()}`)

  const firstLineId = (await lineRows.first().getAttribute('data-storyboard-line')) ?? ''
  await page.locator(`[data-storyboard-line-speaker="${firstLineId}"]`).selectOption(charId)
  const stored = await waitDb((db) => db.shots[0]?.lines.length === 2, 10000)
  rec(
    g,
    '★★★ 说话人存下来了（选中骑手 ⇒ 库里那一句带 speakerId）',
    stored.shots[0]?.lines[0]?.speakerId === charId && stored.shots[0]?.lines[1]?.speakerId === '',
    JSON.stringify(stored.shots[0]?.lines ?? []),
  )

  // 铺到画布 + 出图（SRT 要有一段真素材）
  await page.locator('[data-storyboard-lay-out]').click()
  const laid = await waitDb((db) => db.shots.length === 1 && !!db.shots[0]?.nodeId, 15000)
  await page.locator(`[data-storyboard-shot-run="${shotId}"]`).click()
  const withImage = await waitDb((db) => !!db.shots[0]?.imageHash, 40000)
  rec(g, '★ 这一镜出图了（SRT 才有一段可挂）', laid.shots.length === 1 && !!withImage.shots[0]?.imageHash)

  // ② 导出合成包：SRT 里两条字幕，按字数分 6 秒 ⇒ 3 秒 + 3 秒
  await page.locator('[data-storyboard-export-pack]').click()
  const gotSrt = await waitFor(() => downloads.some((d) => d.suggestedFilename().endsWith('.srt')), 20000)
  const srtDl = downloads.find((d) => d.suggestedFilename().endsWith('.srt'))
  const srtText = srtDl ? (await srtDl.saveAs(`${OUT}/149-pack.srt`), readFileSync(`${OUT}/149-pack.srt`, 'utf8')) : ''
  rec(
    g,
    '★★★ 一镜两句 ⇒ SRT 出两条字幕，**按字数分**这一镜的 6 秒（3 秒 + 3 秒）',
    gotSrt &&
      /1\n00:00:00,000 --> 00:00:03,000\n第一句/.test(srtText) &&
      /2\n00:00:03,000 --> 00:00:06,000\n第二句/.test(srtText),
    srtText.replace(/\n/g, ' | ').slice(0, 90),
  )
  rec(
    g,
    '★★★ SRT 正文**不带说话人前缀**（观众视角；画面里已经有人在说话）',
    !srtText.includes('骑手：'),
  )

  // ③ 预览那一行**带**说话人（制作视角）
  await page.locator('[data-storyboard-preview]').click()
  await overlay.waitFor({ state: 'visible', timeout: 8000 })
  const dialogueText = (await page.locator('[data-preview-dialogue]').innerText()).trim()
  rec(
    g,
    '★★★ 预览那一行**带**说话人（制作视角）—— 同一个事实两种读法',
    dialogueText === '骑手：第一句 / 第二句',
    dialogueText,
  )
  await page.locator('[data-preview-close]').click()
  await overlay.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})

  // ④ 删一句 ⇒ 只剩一条
  await page.locator(`[data-storyboard-line-remove="${firstLineId}"]`).click()
  const afterRemove = await waitDb((db) => db.shots[0]?.lines.length === 1, 10000)
  rec(
    g,
    '★★ 删一句之后只剩一条（那一句是第二句）',
    afterRemove.shots[0]?.lines.length === 1 && afterRemove.shots[0]?.lines[0]?.text === '第二句',
    JSON.stringify(afterRemove.shots[0]?.lines ?? []),
  )

  await page.screenshot({ path: `${OUT}/149-g149-dialogue-layer.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G150 漫剧「手工合并两条资产」（对账 #436）：
//   拆镜会按 name + aliases 自动归并，但模型换个叫法（"林轩" / "林公子"）就会落下两条重复。
//   以前只能删掉一条 —— 而删会把引用一起清掉（每一镜都得重新绑）。合并才是答案。
//   ① 第一下只列目标（带引用镜数），第二下**只说后果**，可以取消
//   ② 确认后：引用跟过来（同一镜引用两条 ⇒ 合并成一条）、名字变别名、那条消失
//   ③ 只剩一条时「并入…」不再出现（点了没人可并的入口不摆）
// ────────────────────────────────────────────────────────────
async function g150(browser) {
  const g = 'G150 漫剧手工合并资产'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const shots = page.locator('[data-storyboard-shot]')
  const charRows = page.locator('[data-storyboard-character]')

  const readDb = async () => {
    const boards = await sharedRows(page, 'storyboards')
    const doc = boards[0]?.doc
    return {
      characters: (doc?.characters ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        aliases: c.aliases ?? [],
      })),
      shots: (doc?.shots ?? []).map((s) => ({
        id: s.id,
        characterIds: s.characterIds ?? [],
      })),
    }
  }
  const waitDb = async (predicate, timeoutMs = 20000) => {
    const started = Date.now()
    for (;;) {
      const db = await readDb()
      if (predicate(db) || Date.now() - started > timeoutMs) return db
      await sleep(250)
    }
  }

  await configureMockChannel(page)
  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })

  // 两镜 + 两个角色（两个角色才是"有东西可并"）
  await page.locator('[data-storyboard-add-episode]').click()
  await sleep(200)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(120)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(200)
  await page.locator('[data-storyboard-add-character]').click()
  await sleep(180)
  await page.locator('[data-storyboard-add-character]').click()
  await sleep(300)

  const keepId = (await charRows.nth(0).getAttribute('data-storyboard-character')) ?? ''
  const dropId = (await charRows.nth(1).getAttribute('data-storyboard-character')) ?? ''
  const shot1 = (await shots.nth(0).getAttribute('data-storyboard-shot')) ?? ''
  const shot2 = (await shots.nth(1).getAttribute('data-storyboard-shot')) ?? ''
  await page.locator(`[data-storyboard-asset-name="${keepId}"]`).fill('骑手')
  await page.locator(`[data-storyboard-asset-name="${dropId}"]`).fill('林公子')
  await page.locator(`[data-storyboard-asset-aliases="${dropId}"]`).fill('公子')
  /* 第 1 镜只绑林公子；第 2 镜**两条都绑**（合并时要收成一条，不留重复 id） */
  await page.locator(`[data-storyboard-shot-character="${shot1}"][data-character-id="${dropId}"]`).click()
  await sleep(120)
  await page.locator(`[data-storyboard-shot-character="${shot2}"][data-character-id="${dropId}"]`).click()
  await sleep(120)
  await page.locator(`[data-storyboard-shot-character="${shot2}"][data-character-id="${keepId}"]`).click()
  await sleep(600)

  const before = await waitDb(
    (db) =>
      db.characters.length === 2 &&
      db.shots.find((s) => s.id === shot1)?.characterIds.length === 1 &&
      db.shots.find((s) => s.id === shot2)?.characterIds.length === 2,
    15000,
  )
  rec(
    g,
    '★ 前置：两条角色；第 1 镜只绑林公子、第 2 镜两条都绑',
    before.characters.length === 2 &&
      before.shots.find((s) => s.id === shot1)?.characterIds[0] === dropId &&
      (before.shots.find((s) => s.id === shot2)?.characterIds ?? []).includes(keepId),
    JSON.stringify(before.shots),
  )
  rec(
    g,
    '★ 两条同类资产都在时，「并入…」按钮在',
    (await page.locator(`[data-storyboard-asset-merge="${dropId}"]`).count()) === 1,
  )

  // ① 第一下：只列目标（带引用镜数）
  await page.locator(`[data-storyboard-asset-merge="${dropId}"]`).click()
  const target = page.locator(`[data-storyboard-merge-target="${keepId}"]`)
  await target.waitFor({ state: 'visible', timeout: 5000 })
  const targetText = (await target.innerText()).trim()
  const mid = await readDb()
  rec(
    g,
    '★★ 第一下只列目标（带"几镜引用"），**一个字段都没动**',
    /并入 骑手/.test(targetText) && /1 镜引用/.test(targetText) && mid.characters.length === 2,
    `${targetText} · 角色数=${mid.characters.length}`,
  )

  // 第二下：只说后果
  await target.click()
  const note = (await page.locator(`[data-storyboard-merge-note="${dropId}"]`).innerText()).trim()
  rec(
    g,
    /**
     * 数字按**前置**算：林公子被第 1、2 镜都绑着 ⇒ 会改 **2** 镜。
     * （第一版我写的期望是 1，红了一次 —— 红的是我的期望值，不是代码：
     * 那一行如实报出了真实引用数，这正是它该做的事。）
     * 目标那一栏的"1 镜引用"数的是**骑手**，两者本来就不是同一个数。
     */
    '★★ 第二下只说后果（会改 2 镜的引用，然后删掉这一条）',
    /骑手/.test(note) && /会改 2 镜的引用/.test(note) && /删掉这一条/.test(note),
    note,
  )

  // 取消 ⇒ 原样
  await page.locator(`[data-storyboard-merge-cancel="${dropId}"]`).click()
  await sleep(300)
  const cancelled = await readDb()
  rec(g, '★★ 取消 ⇒ 两条都还在（第二下只是"说后果"，不是动手）', cancelled.characters.length === 2)

  // ② 再走一遍并确认
  await page.locator(`[data-storyboard-asset-merge="${dropId}"]`).click()
  await page.locator(`[data-storyboard-merge-target="${keepId}"]`).click()
  await page.locator(`[data-storyboard-merge-confirm="${dropId}"]`).click()
  const after = await waitDb((db) => db.characters.length === 1, 15000)
  const keep = after.characters[0]
  rec(
    g,
    '★★★ 确认后：只剩一条（骑手），林公子没了',
    after.characters.length === 1 && keep?.name === '骑手',
    JSON.stringify(after.characters),
  )
  rec(
    g,
    '★★★ 引用跟过来：第 1 镜改成骑手；第 2 镜**收成一条**（不留重复 id）',
    JSON.stringify(after.shots.find((s) => s.id === shot1)?.characterIds) === JSON.stringify([keepId]) &&
      JSON.stringify(after.shots.find((s) => s.id === shot2)?.characterIds) === JSON.stringify([keepId]),
    JSON.stringify(after.shots),
  )
  rec(
    g,
    '★★★ 名字变成别名（以后拆镜才认得出"林公子"就是骑手）',
    JSON.stringify(keep?.aliases ?? []) === JSON.stringify(['林公子', '公子']),
    JSON.stringify(keep?.aliases ?? []),
  )
  rec(
    g,
    '★ 只剩一条时「并入…」不再出现（点了没人可并的入口不摆）',
    (await page.locator(`[data-storyboard-asset-merge="${keepId}"]`).count()) === 0,
  )

  await page.screenshot({ path: `${OUT}/150-g150-merge.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G151 漫剧「同义归并查重」（对账 #437；研究稿 §370「归并去重，别省」）：
//   人工确认那半在 #436，这一组验的是**建议**那半。
//   ① 点之前就说清会花一次对话额度
//   ② 模型只给候选 + 理由 —— **一个字都不自动改文档**（查完资产数不变）
//   ③ 用户点「合并」要**两下**（第二下说明会改几镜），确认后走 #436 的合并
//   ④ 「不是同一个」记进文档，**以后不再问同一对**
// ────────────────────────────────────────────────────────────
async function g151(browser) {
  const g = 'G151 漫剧查重建议'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const shots = page.locator('[data-storyboard-shot]')
  const charRows = page.locator('[data-storyboard-character]')

  const readDb = async () => {
    const boards = await sharedRows(page, 'storyboards')
    const doc = boards[0]?.doc
    return {
      characters: (doc?.characters ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        aliases: c.aliases ?? [],
      })),
      shots: (doc?.shots ?? []).map((s) => ({
        id: s.id,
        characterIds: s.characterIds ?? [],
      })),
      dismissals: doc?.mergeDismissals ?? [],
    }
  }
  const waitDb = async (predicate, timeoutMs = 20000) => {
    const started = Date.now()
    for (;;) {
      const db = await readDb()
      if (predicate(db) || Date.now() - started > timeoutMs) return db
      await sleep(250)
    }
  }

  await configureMockChannel(page, { isolate: true })
  await page.goto(`${BASE}/storyboard`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-storyboard-create]').click()
  await page.waitForURL(/\/storyboard\/proj_/)
  await page.waitForSelector('[data-storyboard-page]', { timeout: 8000 })

  await page.locator('[data-storyboard-add-episode]').click()
  await sleep(200)
  await page.locator('[data-storyboard-add-shot]').click()
  await sleep(150)
  await page.locator('[data-storyboard-add-character]').click()
  await sleep(180)
  await page.locator('[data-storyboard-add-character]').click()
  await sleep(300)
  const keepId = (await charRows.nth(0).getAttribute('data-storyboard-character')) ?? ''
  const dropId = (await charRows.nth(1).getAttribute('data-storyboard-character')) ?? ''
  const shotId = (await shots.first().getAttribute('data-storyboard-shot')) ?? ''
  await page.locator(`[data-storyboard-asset-name="${keepId}"]`).fill('林轩')
  await page.locator(`[data-storyboard-asset-name="${dropId}"]`).fill('林公子')
  await page.locator(`[data-storyboard-shot-character="${shotId}"][data-character-id="${dropId}"]`).click()
  await sleep(600)

  const note = (await page.locator('[data-storyboard-merge-scan-note]').innerText()).trim()
  rec(
    g,
    '★ 查重入口在，且**点之前**就写明会用谁查、会花一次对话额度',
    (await page.locator('[data-storyboard-merge-scan]').count()) === 1 && /会花一次对话额度/.test(note),
    note,
  )

  // ① 查一遍
  await page.locator('[data-storyboard-merge-scan]').click()
  const card = page.locator('[data-storyboard-merge-suggestion]')
  const cardShown = await card
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  const cardText = cardShown ? (await card.first().innerText()).trim() : ''
  const afterScan = await readDb()
  rec(
    g,
    '★★★ 查到一组候选（含两条名字 + 理由），而且**文档一个字段都没动**',
    cardShown &&
      /林公子/.test(cardText) &&
      /林轩/.test(cardText) &&
      afterScan.characters.length === 2 &&
      afterScan.shots[0]?.characterIds[0] === dropId,
    `${cardText.replace(/\n/g, ' / ').slice(0, 80)} · 角色数=${afterScan.characters.length}`,
  )

  // ② 两下确认：第一下只说后果
  await page.locator('[data-storyboard-merge-accept]').first().click()
  const acceptNote = (await page.locator('[data-storyboard-merge-accept-note]').first().innerText()).trim()
  const mid = await readDb()
  rec(
    g,
    '★★ 第一下只说后果（会把 1 镜的引用改到林轩、并删掉林公子），**还没动手**',
    /1 镜的引用/.test(acceptNote) && /林轩/.test(acceptNote) && mid.characters.length === 2,
    acceptNote,
  )

  // 第二下才真合并
  await page.locator('[data-storyboard-merge-accept]').first().click()
  const afterMerge = await waitDb((db) => db.characters.length === 1, 15000)
  const keeper = afterMerge.characters[0]
  rec(
    g,
    '★★★ 确认后走 #436 的合并：只剩一条、引用跟过来、名字变成别名',
    afterMerge.characters.length === 1 &&
      keeper?.name === '林轩' &&
      JSON.stringify(keeper?.aliases ?? []) === JSON.stringify(['林公子']) &&
      JSON.stringify(afterMerge.shots[0]?.characterIds) === JSON.stringify([keepId]),
    JSON.stringify({ keep: keeper, shots: afterMerge.shots }),
  )

  // ③ 「不是同一个」：记进文档
  await page.locator('[data-storyboard-add-character]').click()
  await sleep(180)
  await page.locator('[data-storyboard-add-character]').click()
  await sleep(400)
  await page.locator('[data-storyboard-merge-scan]').click()
  const second = page.locator('[data-storyboard-merge-suggestion]')
  const secondShown = await second
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  await page.locator('[data-storyboard-merge-dismiss]').first().click()
  const afterDismiss = await waitDb((db) => db.dismissals.length >= 1, 15000)
  /**
   * 期望的键要按**mock 真建议的那一对**算：它取的是清单里的**前两条**
   * （合并之后列表是 [林轩, 新角色1, 新角色2] ⇒ 建议的是 林轩 × 新角色1）。
   * 第一版我拿 `characters[2]` 去算 —— 又数错了对象（与第 97 批那条同源）。
   */
  const pairA = afterDismiss.characters[0]?.id ?? ''
  const pairB = afterDismiss.characters[1]?.id ?? ''
  const expectedKey = pairA < pairB ? `${pairA}|${pairB}` : `${pairB}|${pairA}`
  rec(
    g,
    '★★★ 「不是同一个」记进文档（`mergeDismissals` 里出现这一对的键，与顺序无关）',
    secondShown &&
      afterDismiss.dismissals.length === 1 &&
      afterDismiss.dismissals[0] === expectedKey,
    JSON.stringify(afterDismiss.dismissals),
  )

  // ④ 再查一遍：同一对不再提
  await page.locator('[data-storyboard-merge-scan]').click()
  const status = page.locator('[data-storyboard-merge-scan-status="done"]')
  const settled = await status
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  const statusText = settled ? (await status.innerText()).trim() : ''
  rec(
    g,
    '★★★ 再查一遍：同一对**不再提**（否掉的记着），如实说没发现',
    settled &&
      /没发现还没确认过的重复/.test(statusText) &&
      (await page.locator('[data-storyboard-merge-suggestion]').count()) === 0,
    statusText,
  )

  await page.screenshot({ path: `${OUT}/151-g151-merge-suggest.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

export {
  g127,
  g128,
  g129,
  g130,
  g131,
  g132,
  g133,
  g142,
  g143,
  g144,
  g145,
  g149,
  g150,
  g151,
}
