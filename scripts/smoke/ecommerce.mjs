import { readFileSync } from 'node:fs'
import { BASE, STORE_BASE, OUT, rec, sleep, solidPngBuffer, sharedRows, sharedRow, sharedPut, gotoProjects, ensureSidebarOpen, seedOwnedChatChannel, configureMockChannel, newCtx } from './support.mjs'

// ────────────────────────────────────────────────────────────
// G116 电商工作台（#384）：表单 → 二次确认 → 出图 → 在画布里打开
// ────────────────────────────────────────────────────────────
async function g116(browser) {
  const g = 'G116 电商工作台'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /** 先配一条 mock 渠道（内置渠道会被停用），不然"生成"没有可用的上游 */
  await configureMockChannel(page, { isolate: true })
  await sleep(600)

  // ① 入口：没有项目时给引导，不是空白
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(600)
  rec(
    g,
    '★ 侧栏有「电商」一级入口，且无项目时给创建引导（不空白）',
    (await page.locator('[data-sidebar-item="/ecommerce"]').count()) === 1 &&
      (await page.locator('[data-ecommerce-empty-page]').count()) === 1 &&
      (await page.locator('[data-ecommerce-create]').count()) === 1,
  )

  // ② 新建 → 工作室（表单齐全）
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  /*
   * #623 之后，项目页要等画布节点 / 连线水合完成才渲染工作区。
   * 这里等真实表单锚点，不再用固定 900ms 猜水合速度。
   */
  await page.locator('[data-ecommerce-form]').waitFor({ state: 'visible', timeout: 20_000 })
  const usages = await page
    .locator('[data-ecommerce-usage]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-ecommerce-usage')))
  rec(
    g,
    '★★ 工作室：商品功能条 + 六平台 + 语言/张数/比例都在',
    (await page.locator('[data-ecommerce-form]').count()) === 1 &&
      JSON.stringify(usages) ===
        JSON.stringify(['set', 'detail', 'recreate', 'white-bg', 'main']) &&
      (await page.locator('[data-ecommerce-platform] option').count()) === 7 &&
      (await page.locator('[data-ecommerce-ratio] option').count()) === 7,
    `用途=${usages.join(',')}`,
  )
  /*
   * 模型选择（用户 2026-10-10 #2：「电商出图左边的参数栏没有模型相关的参数选择」）。
   * 判据两条：① 有这一格；② 选项是「默认（按渠道解析）+ 固定清单的生图模型」，
   * 而不是空下拉 —— 空下拉比没有还糟（用户会以为"这功能坏了"）。
   */
  const modelOptions = await page
    .locator('[data-ecommerce-model] option')
    .evaluateAll((els) => els.map((e) => e.textContent?.trim() ?? ''))
  rec(
    g,
    '★★ 左栏有「模型」选择（默认 + 固定清单的生图模型）',
    modelOptions.length > 1 && modelOptions[0] === '默认（按渠道解析）',
    modelOptions.slice(0, 4).join(' / '),
  )
  const intentModelOptions = await page
    .locator('[data-ecommerce-intent-model] option')
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ''))
  rec(
    g,
    '★ 解析方案可显式选择对话模型',
    intentModelOptions.length > 1,
    intentModelOptions.join(' / '),
  )

  // ③ 上传产品图：预览必须真的能解码（不是只有一个空框）
  await page.locator('[data-ecommerce-product-input]').setInputFiles([
    {
      name: 'product-front.png',
      mimeType: 'image/png',
      buffer: solidPngBuffer(64, 64, [12, 200, 90]),
    },
    {
      name: 'product-side.png',
      mimeType: 'image/png',
      buffer: solidPngBuffer(64, 64, [24, 120, 210]),
    },
  ])
  await sleep(1500)
  const productPreviews = await page.locator('[data-ecommerce-product-preview]').count()
  const previewOk = await page
    .locator('[data-ecommerce-product-preview] img')
    .first()
    .evaluate((el) => el.naturalWidth > 0)
    .catch(() => false)
  rec(
    g,
    '★★ 多张产品图都能落库并预览',
    productPreviews === 2 && previewOk,
    `slots=${productPreviews} decode=${previewOk}`,
  )

  await page.locator('[data-ecommerce-usage="recreate"]').click()
  await sleep(250)
  const recreateHint = await page.locator('[data-ecommerce-recreate-hint]').innerText().catch(() => '')
  const recreateCount = await page.locator('[data-ecommerce-count]').inputValue()
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(300)
  const recreateError = await page.locator('[data-ecommerce-error]').innerText().catch(() => '')
  rec(
    g,
    '★★ 爆款复刻是独立用途：没传参考图就明确拦截，默认给 4 张',
    recreateCount === '4' &&
      recreateHint.includes('先上传一张参考图') &&
      recreateError.includes('爆款复刻要先把那张参考图上传'),
    `count=${recreateCount} hint=${recreateHint.slice(0, 40)} error=${recreateError.slice(0, 40)}`,
  )
  await page.locator('[data-ecommerce-usage="main"]').click()
  await sleep(250)

  // ④ 二次确认（D6）：先报"预计 N 张"，确认后才发请求
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(400)
  const confirmText = await page
    .locator('[data-ecommerce-confirm]')
    .innerText()
    .catch(() => '')
  rec(
    g,
    '★★ 点生成先出二次确认，且写明将生成几张',
    (await page.locator('[data-ecommerce-confirm]').count()) === 1 && /将生成\s*1\s*张/.test(confirmText),
    confirmText.replace(/\n/g, ' | ').slice(0, 80),
  )

  // ⑤ 确认 → 真的出图（mock 渠道）+ 结果可预览
  await page.locator('[data-ecommerce-confirm-ok]').click()
  const done = await page
    .waitForFunction(
      () => document.querySelectorAll('[data-ecommerce-result][data-status="done"]').length > 0,
      null,
      { timeout: 25000 },
    )
    .then(() => true)
    .catch(() => false)
  const resultCount = await page.locator('[data-ecommerce-result]').count()
  const imgOk = await page
    .locator('[data-ecommerce-result][data-status="done"] img')
    .first()
    .evaluate((el) => el.naturalWidth > 0)
    .catch(() => false)
  rec(
    g,
    '★★★ 确认后真的出图：结果区有产物、且预览能解码',
    done && resultCount >= 1 && imgOk,
    `结果=${resultCount} 出图=${done} 解码=${imgOk}`,
  )
  const firstTask = (await sharedRows(page, 'ecommerceTasks'))
    .slice()
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0]
  rec(
    g,
    '★★ 多产品图都写入任务请求（不是只留第一张）',
    Array.isArray(firstTask?.request?.productNodeIds) &&
      firstTask.request.productNodeIds.length === 2,
    `productNodeIds=${JSON.stringify(firstTask?.request?.productNodeIds ?? [])}`,
  )

  /**
   * ⑤b 逐张镜头脚本（对账 #405，用户 2026-10-10 #10）：
   * 「套图 / 详情页…每张图片都需要不一样，现在提示词都是一致的」——
   * 这一条**直接读库里的节点提示词**，比看界面文字结实：
   * 四个节点必须是四条不同的提示词，且标题按脚本走（白底主图 / 氛围主图 / 45° / 细节）。
   */
  await page.locator('[data-ecommerce-usage="set"]').click()
  await sleep(300)
  await page.locator('[data-ecommerce-count]').fill('4')
  await sleep(300)
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(400)
  await page.locator('[data-ecommerce-confirm-ok]').click()
  const setDone = await page
    .waitForFunction(
      () => document.querySelectorAll('[data-ecommerce-result][data-status="done"]').length >= 4,
      null,
      { timeout: 40000 },
    )
    .then(() => true)
    .catch(() => false)
  await sleep(1600) // 等节点防抖落库
  /**
   * 只读**这次套图任务自己的节点**。
   *
   * 同一测试库会被多组复用，库里完全可能有更早的主图 / AI 编辑提示词；
   * 拿全表 `filter` 会把它们算进来，失败信息看起来像“套图生成了 8 条”，
   * 实际是断言跨任务串了数据。任务行的 `nodeIds` 才是这次请求的边界。
   */
  const shotTask = (await sharedRows(page, 'ecommerceTasks'))
    .slice()
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .find((row) => row.request?.usage === 'set')
  const shotNodeIds = new Set(shotTask?.nodeIds ?? [])
  const shotPrompts = (await sharedRows(page, 'nodes'))
    .filter((row) => shotNodeIds.has(row.id))
    .filter(
      (row) => typeof row?.data?.prompt === 'string' && row.data.prompt.includes('这一张只做'),
    )
    .map((row) => row.data.prompt)
  const shotTitles = shotPrompts.map(
    (p) => (p.match(/这一张只做：([^—]+)/) ?? [])[1]?.trim() ?? '',
  )
  /** 按**集合**比这次的四个镜头，别按下标（`getAll` 的顺序是主键序，不是创建序）。 */
  const wantShots = new Set(['白底主图', '氛围主图', '45° 侧视', '细节特写'])
  const gotShots = new Set(shotTitles)
  const shotsMatch = gotShots.size === wantShots.size && [...wantShots].every((t) => gotShots.has(t))
  rec(
    g,
    '★★★ 套图 4 张 = 四个节点四条不同提示词（不是同一句抽 4 次）',
    setDone &&
      shotPrompts.length === 4 &&
      new Set(shotPrompts).size === 4 &&
      shotsMatch,
    `任务=${shotTask?.id ?? '未找到'} 出图=${setDone} 条数=${shotPrompts.length} 唯一=${new Set(shotPrompts).size} 标题=${shotTitles.join('/')}`,
  )

  /**
   * ⑤c **单张重跑**（对账 #384 的"每张都能单独处理"）。
   *
   * 放在套图断言**之后**：重跑会按引擎既有口径再产出一个承载节点（它带着同一句提示词），
   * 先跑就会把上面那条"5 条各不相同"的计数搅乱 —— 那是测试顺序问题，不是功能问题。
   *
   * 判据取**整个项目的运行记录条数**（不是某一个节点）：引擎会把记录挂到**承载节点**上
   * （`reducer.ts` 的 `node.runRecord.append` 注释写着"落位改到承载节点时两者可能不同"），
   * 按源节点数会读到 1 → 1 的假红（第一次就是这么红的）。
   */
  const runCount = async () => (await sharedRows(page, 'runRecords')).length
  const runsBefore = await runCount()
  /**
   * **动作按钮不许溢出格子**（对账 #424 实测到的真缺陷）。
   *
   * 现象：加了第 4 个动作（「在画布里改这一张」）之后，`.cellActions` 因为
   * `flex: 0 0 auto` 取 max-content 宽度（334px）而格子只有 236px，
   * 整排按钮**从左边**溢出到左栏表单上 —— 点「重跑这一张」被"用途"标题挡住，
   * Playwright 直接报 `intercepts pointer events`。
   *
   * 判据：每个动作按钮的框都必须落在**它所属那个格子**的框里（容 0.5px 取整误差）。
   * 这条与"按钮在不在"无关，量的是位置 —— 布局类缺陷只有这样才拦得住。
   */
  const strayActions = await page.evaluate(() =>
    [...document.querySelectorAll('[data-ecommerce-result]')].flatMap((cell) => {
      const c = cell.getBoundingClientRect()
      return [...cell.querySelectorAll('button')]
        .filter((b) => {
          const r = b.getBoundingClientRect()
          return (
            r.left < c.left - 0.5 ||
            r.right > c.right + 0.5 ||
            r.top < c.top - 0.5 ||
            r.bottom > c.bottom + 0.5
          )
        })
        .map((b) => (b.textContent ?? '').trim())
    }),
  )
  rec(
    g,
    '★★ 单张动作按钮都在**自己格子里**（不溢出到左栏 —— 溢出会让点击被别的元素挡掉）',
    strayActions.length === 0,
    strayActions.length ? `溢出的=${strayActions.join(',')}` : '无',
  )
  rec(
    g,
    '★ 每张结果都有「重跑这一张」（单张重试，不必整批重来）',
    (await page.locator('[data-ecommerce-rerun]').count()) >= 4,
    `按钮=${await page.locator('[data-ecommerce-rerun]').count()}`,
  )
  const resultRowsOfShotTask = async () =>
    (await sharedRows(page, 'ecommerceResults')).filter(
      (row) => row.taskId === shotTask?.id,
    )
  const resultsBeforeRerun = await resultRowsOfShotTask()
  await page.locator('[data-ecommerce-rerun]').first().click()
  let runsAfter = runsBefore
  for (let i = 0; i < 60; i += 1) {
    runsAfter = await runCount()
    if (runsAfter > runsBefore) break
    await sleep(150)
  }
  rec(
    g,
    '★★ 点「重跑这一张」真的又跑了一趟（项目运行记录 +1，不必整批重来）',
    runsAfter === runsBefore + 1,
    `${runsBefore} → ${runsAfter}`,
  )
  let resultsAfterRerun = resultsBeforeRerun
  for (let i = 0; i < 60; i += 1) {
    resultsAfterRerun = await resultRowsOfShotTask()
    if (
      resultsAfterRerun.length === resultsBeforeRerun.length + 1 &&
      resultsAfterRerun.some(
        (row) =>
          !resultsBeforeRerun.some((before) => before.id === row.id) &&
          row.status === 'done' &&
          !!row.assetHash,
      )
    ) {
      break
    }
    await sleep(150)
  }
  const rerunResultRow = resultsAfterRerun.find(
    (row) => !resultsBeforeRerun.some((before) => before.id === row.id),
  )
  rec(
    g,
    '★★★ 抽卡重跑在结果区新增一张结果，而不是只把承载节点留在画布上',
    resultsAfterRerun.length === resultsBeforeRerun.length + 1 &&
      rerunResultRow?.status === 'done' &&
      !!rerunResultRow.assetHash,
    `结果 ${resultsBeforeRerun.length}→${resultsAfterRerun.length} 新节点=${rerunResultRow?.nodeId ?? '无'} hash=${(rerunResultRow?.assetHash ?? '').slice(0, 8)}`,
  )

  /**
   * ⑤d **原地换掉**（对账 #413）：产物写回同一格 —— 判据是**库里节点数不变**。
   *
   * 抽卡（上面那条）与新铺一个承载节点是一回事；原地换掉的区别只有一个：
   * **不多出节点**。所以这里量"点之前 / 点之后库里的 nodes 行数"，不比界面文字。
   */
  const nodeRowsInDb = async () => (await sharedRows(page, 'nodes')).length
  const nodesBeforeReplace = await nodeRowsInDb()
  const runsBeforeReplace = await runCount()
  rec(
    g,
    '★ 每张结果都有「原地换掉」（换这一格，不新铺节点）',
    (await page.locator('[data-ecommerce-replace]').count()) >= 4,
    `按钮=${await page.locator('[data-ecommerce-replace]').count()}`,
  )
  await page.locator('[data-ecommerce-replace]').first().click()
  let runsAfterReplace = runsBeforeReplace
  for (let i = 0; i < 60; i += 1) {
    runsAfterReplace = await runCount()
    if (runsAfterReplace > runsBeforeReplace) break
    await sleep(150)
  }
  /** 等一次防抖落库，再读节点数（读早了会数到"还没写进去"） */
  await sleep(1200)
  const nodesAfterReplace = await nodeRowsInDb()
  rec(
    g,
    '★★★ 原地换掉真的换了（运行记录 +1）但**没多出节点**（库里节点数不变）',
    runsAfterReplace === runsBeforeReplace + 1 && nodesAfterReplace === nodesBeforeReplace,
    `运行记录 ${runsBeforeReplace}→${runsAfterReplace} · 节点 ${nodesBeforeReplace}→${nodesAfterReplace}`,
  )

  /**
   * ⑤d.1 左侧草稿（对账 #477）：产品图之外再补一张参考图、写一句补充要求，
   * 然后等防抖落库。下面的第二页会同时验"结果还在"和"这一摊表单也还在"。
   */
  await page.locator('[data-ecommerce-reference-input]').setInputFiles({
    name: 'reference.png',
    mimeType: 'image/png',
    buffer: solidPngBuffer(48, 48, [220, 80, 40]),
  })
  await page.locator('[data-ecommerce-note]').fill('突出防水材质')
  await sleep(900)

  /**
   * #399 第二期的直接判据：结果已经写进电商自己的两张表。
   *
   * 顺手把节点里的 prompt 清空，再打开第二页；如果第二页仍能恢复 5 张结果，
   * 就证明它读的是 `ecommerceResults`，不是继续偷看画布节点。
   */
  // ⑤c.0 结果收藏到素材库：只写收藏关系，不复制字节
  await page.locator('[data-ecommerce-save-library]').first().click()
  await sleep(600)
  const libraryCount = (await sharedRows(page, 'assetLibrary')).length
  rec(g, '★★ 电商结果可一键收藏到素材库', libraryCount >= 1, `收藏=${libraryCount}`)

  const downloadPromise = page
    .waitForEvent('download', { timeout: 10000 })
    .catch(() => null)
  await page.locator('[data-ecommerce-download-all]').click()
  const download = await downloadPromise
  rec(
    g,
    '★ 下载全部入口触发真实下载',
    !!download,
    download ? download.suggestedFilename() : '无下载事件',
  )
  await sleep(1500)

  // ⑤c.1 失败项一键重试：把一张结果改成失败 → 刷新 → 点重试 → 失败数归零
  const retryTasks = await sharedRows(page, 'ecommerceTasks')
    /**
     * 只改**最近一批**里的一条：电商页打开项目时恢复的是 latestWithResults，
     * 改到旧批次的某一格，界面根本看不到 —— 那条判据会假红（全量跑时撞过）。
     */
  const latestTask = retryTasks
    .slice()
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0]
  const retryResults = await sharedRows(page, 'ecommerceResults')
  const retryTarget = retryResults.find(
    (row) => row.taskId === latestTask?.id && row.status === 'done',
  )
  if (retryTarget) {
    await sharedPut(page, 'ecommerceResults', {
      ...retryTarget,
      status: 'failed',
      errorText: '冒烟模拟失败',
      updatedAt: Date.now(),
    })
  }
  const retryProjectId = /\/ecommerce\/([^/?]+)/.exec(page.url())?.[1]
  const retryPage = await ctx.newPage()
  await retryPage.goto(`${BASE}/ecommerce/${retryProjectId ?? ''}`, {
    waitUntil: 'networkidle',
  })
  await retryPage
    .locator('[data-ecommerce-result][data-status="failed"]')
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
    .catch(() => {})
  const retryVisible = (await retryPage.locator('[data-ecommerce-retry-failed]').count()) === 1
  rec(
    g,
    '★★ 失败项出现「重试失败项」入口',
    retryVisible,
    `失败=${await retryPage.locator('[data-ecommerce-result][data-status="failed"]').count()} 入口=${retryVisible}`,
  )
  const retryNodeCountBefore = (await sharedRows(page, 'nodes')).length
  const retryResultCountBefore = (await sharedRows(page, 'ecommerceResults')).length
  await retryPage.locator('[data-ecommerce-retry-failed]').click()
  const retried = await retryPage
    .waitForFunction(
      () => document.querySelectorAll('[data-ecommerce-result][data-status="failed"]').length === 0,
      null,
      { timeout: 30000 },
    )
    .then(() => true)
    .catch(() => false)
  rec(
    g,
    '★★ 点重试后失败项真的跑完（失败数归零）',
    retried,
    `失败=${await retryPage.locator('[data-ecommerce-result][data-status="failed"]').count()}`,
  )
  await sleep(800)
  const retryNodeCountAfter = (await sharedRows(page, 'nodes')).length
  const retryResultCountAfter = (await sharedRows(page, 'ecommerceResults')).length
  rec(
    g,
    '★★★ 重试失败项是原地救回这一格：结果行数与画布节点数都不增加',
    retried &&
      retryNodeCountAfter === retryNodeCountBefore &&
      retryResultCountAfter === retryResultCountBefore,
    `节点 ${retryNodeCountBefore}→${retryNodeCountAfter} · 结果 ${retryResultCountBefore}→${retryResultCountAfter}`,
  )
  await retryPage.close()

  const probeTasks = await sharedRows(page, 'ecommerceTasks')
  const probeResults = await sharedRows(page, 'ecommerceResults')
  const probeNodes = await sharedRows(page, 'nodes')
  for (const node of probeNodes) {
    if (node?.data && typeof node.data.prompt === 'string') {
      await sharedPut(page, 'nodes', { ...node, data: { ...node.data, prompt: '' } })
    }
  }
  const resultTableProbe = {
    tasks: probeTasks.length,
    results: probeResults.length,
    done: probeResults.filter((row) => row.status === 'done').length,
    hasHash: probeResults.filter((row) => typeof row.assetHash === 'string' && row.assetHash).length,
  }
  rec(
    g,
    '★★ 电商结果已写进自己的任务 / 结果表（不是只存在于画布节点）',
    resultTableProbe.tasks >= 2 &&
      resultTableProbe.results >= 5 &&
      resultTableProbe.done >= 5 &&
      resultTableProbe.hasHash >= 5,
    `任务=${resultTableProbe.tasks} 结果=${resultTableProbe.results} 完成=${resultTableProbe.done} 带 hash=${resultTableProbe.hasHash}`,
  )

  // ⑤d.1 历史批次 UI（对账 #479）：至少两条，点旧批次切回 1 张结果
  const expectedLatestResults = resultsAfterRerun.length
  const taskButtons = page.locator('[data-ecommerce-task]')
  const taskCount = await taskButtons.count()
  rec(g, '★★ 历史批次列表至少两条（每次开始生成一条）', taskCount >= 2, `批次=${taskCount}`)
  if (taskCount >= 2) {
    const originalForm = {
      usage:
        (await page
          .locator('[data-ecommerce-usage][aria-checked="true"]')
          .getAttribute('data-ecommerce-usage')) ?? '',
      platform: await page.locator('[data-ecommerce-platform]').inputValue(),
      language: await page.locator('[data-ecommerce-language]').inputValue(),
      count: await page.locator('[data-ecommerce-count]').inputValue(),
      ratio: await page.locator('[data-ecommerce-ratio]').inputValue(),
      note: await page.locator('[data-ecommerce-note]').inputValue(),
      model: await page.locator('[data-ecommerce-model]').inputValue(),
    }
    const oldTaskId = (await taskButtons.last().getAttribute('data-ecommerce-task')) ?? ''
    const allTaskRows = await sharedRows(page, 'ecommerceTasks')
    const oldTask = allTaskRows.find((row) => row.id === oldTaskId)
    const oldRequest = oldTask?.request ?? {}
    const productSrcBeforeApply = await page
      .locator('[data-ecommerce-product-preview] img')
      .getAttribute('src')
      .catch(() => null)
    await page.locator('[data-ecommerce-platform]').selectOption('temu').catch(() => {})
    await page.locator('[data-ecommerce-language]').selectOption('ru').catch(() => {})
    await page.locator('[data-ecommerce-count]').fill('3')
    await page.locator('[data-ecommerce-note]').fill('临时改过的参数')
    await page.locator(`[data-ecommerce-task-apply="${oldTaskId}"]`).click()
    await sleep(150)
    const appliedForm = {
      usage: await page
        .locator(`[data-ecommerce-usage="${oldRequest.usage}"]`)
        .getAttribute('aria-checked'),
      platform: await page.locator('[data-ecommerce-platform]').inputValue(),
      language: await page.locator('[data-ecommerce-language]').inputValue(),
      count: await page.locator('[data-ecommerce-count]').inputValue(),
      ratio: await page.locator('[data-ecommerce-ratio]').inputValue(),
      note: await page.locator('[data-ecommerce-note]').inputValue(),
      model: await page.locator('[data-ecommerce-model]').inputValue(),
    }
    const productSrcAfterApply = await page
      .locator('[data-ecommerce-product-preview] img')
      .getAttribute('src')
      .catch(() => null)
    rec(
      g,
      '★★ 历史批次可把参数带回表单，但不替换当前产品图 / 参考图',
      appliedForm.usage === 'true' &&
        appliedForm.platform === (oldRequest.platformId ?? '') &&
        appliedForm.language === oldRequest.language &&
        Number(appliedForm.count) === oldRequest.count &&
        appliedForm.ratio === oldRequest.ratio &&
        appliedForm.note === (oldRequest.note ?? '') &&
        appliedForm.model === (oldRequest.model ?? '') &&
        productSrcBeforeApply === productSrcAfterApply &&
        (await page.locator('[data-ecommerce-result]').count()) === expectedLatestResults,
      `表单=${JSON.stringify(appliedForm)} 产品图不变=${productSrcBeforeApply === productSrcAfterApply}`,
    )
    await taskButtons.last().click()
    const switchedToOne = await page
      .waitForFunction(
        () => document.querySelectorAll('[data-ecommerce-result]').length === 1,
        null,
        { timeout: 10000 },
      )
      .then(() => true)
      .catch(() => false)
    rec(
      g,
      '★★ 点旧批次后结果区切到那一批（1 张），不是只看最近一批',
      switchedToOne,
      `结果=${await page.locator('[data-ecommerce-result]').count()}`,
    )
    await taskButtons.first().click()
    const switchedBack = await page
      .waitForFunction(
        (count) => document.querySelectorAll('[data-ecommerce-result]').length === count,
        expectedLatestResults,
        { timeout: 10000 },
      )
      .then(() => true)
      .catch(() => false)
    rec(
      g,
      `★ 点新批次后结果区切回最近一批（${expectedLatestResults} 张）`,
      switchedBack,
      `结果=${await page.locator('[data-ecommerce-result]').count()}`,
    )
    if (originalForm.usage) {
      await page.locator(`[data-ecommerce-usage="${originalForm.usage}"]`).click()
    }
    await page.locator('[data-ecommerce-platform]').selectOption(originalForm.platform)
    await page.locator('[data-ecommerce-language]').selectOption(originalForm.language)
    await page.locator('[data-ecommerce-count]').fill(originalForm.count)
    await page.locator('[data-ecommerce-ratio]').selectOption(originalForm.ratio)
    await page.locator('[data-ecommerce-note]').fill(originalForm.note)
    await page.locator('[data-ecommerce-model]').selectOption(originalForm.model)
    await sleep(700)
    const removeButtons = page.locator('[data-ecommerce-task-remove]')
    if ((await removeButtons.count()) >= 2) {
      await removeButtons.last().click()
      await removeButtons.last().click()
      const removed = await page
        .waitForFunction(
          () => document.querySelectorAll('[data-ecommerce-task]').length === 1,
          null,
          { timeout: 10000 },
        )
        .then(() => true)
        .catch(() => false)
      const resultsAfterRemove = await page.locator('[data-ecommerce-result]').count()
      rec(
        g,
        `★ 历史批次两下确认删除；删旧批次不影响当前批次结果（仍是 ${expectedLatestResults} 张）`,
        removed && resultsAfterRemove === expectedLatestResults,
        `批次=${await page.locator('[data-ecommerce-task]').count()} 结果=${resultsAfterRemove}`,
      )
    }
  }

  /**
   * ⑤e **另开一页打开同一项目，结果仍在**（对账 #474）。
   *
   * 结果原先只记在组件 state（`nodeIds`）里：数据确实落了库，但一刷新 / 切走，
   * 结果区就空 —— 用户会以为整套图没了。这里**不动当前页**（它的撤销栈还要继续测），
   * 用第二个 page 打开同一个 URL；库是唯一真相源才作数。
   */
  const ecommerceProjectId = /\/ecommerce\/([^/?]+)/.exec(page.url())?.[1]
  const restorePage = await ctx.newPage()
  await restorePage.goto(`${BASE}/ecommerce/${ecommerceProjectId ?? ''}`, { waitUntil: 'networkidle' })
  const restored = await restorePage
    .waitForSelector('[data-ecommerce-result][data-status="done"]', { timeout: 15000 })
    .then(() => true)
    .catch(() => false)
  await sleep(500)
  const restoredCount = await restorePage
    .locator('[data-ecommerce-result][data-status="done"]')
    .count()
  const restoredImg = await restorePage
    .locator('[data-ecommerce-result][data-status="done"] img')
    .first()
    .evaluate((el) => el.naturalWidth > 0)
    .catch(() => false)
  const restoredForm = {
    product: await restorePage
      .locator('[data-ecommerce-product-preview] img')
      .first()
      .evaluate((el) => el.naturalWidth > 0)
      .catch(() => false),
    references: await restorePage.locator('[data-ecommerce-reference-preview]').count(),
    usage: await restorePage.locator('[data-ecommerce-usage="set"]').getAttribute('aria-checked'),
    platform: await restorePage.locator('[data-ecommerce-platform]').inputValue(),
    language: await restorePage.locator('[data-ecommerce-language]').inputValue(),
    count: await restorePage.locator('[data-ecommerce-count]').inputValue(),
    note: await restorePage.locator('[data-ecommerce-note]').inputValue(),
  }
  rec(
    g,
    '★★★ 另开一页打开同一项目：结果列表与左侧草稿都在（库是唯一真相源）',
    !!ecommerceProjectId &&
      restored &&
      restoredCount >= 4 &&
      restoredImg &&
      restoredForm.product &&
      restoredForm.references === 1 &&
      restoredForm.usage === 'true' &&
      restoredForm.platform === 'amazon' &&
      restoredForm.language === 'en' &&
      restoredForm.count === '4' &&
      restoredForm.note === '突出防水材质',
    `项目=${ecommerceProjectId ?? '未取到'} 结果=${restoredCount} 产品=${restoredForm.product} 参考=${restoredForm.references} 用途=${restoredForm.usage} 平台=${restoredForm.platform} 语言=${restoredForm.language} 张数=${restoredForm.count} 要求=${restoredForm.note}`,
  )
  await restorePage.close()

  // ⑥ 在画布里打开：结果本来就是画布节点（这是"发送到画布"的落点）
  await sleep(1600) // 等防抖落库，免得画布那边读到空库
  await page.locator('[data-ecommerce-open-canvas]').click()
  await page.waitForURL(/\/canvas\//)
  await page
    .waitForSelector('[data-canvas-surface]', { state: 'attached', timeout: 20000 })
    .catch(() => {})
  await sleep(300)
  const canvasNodes = await page.locator('[data-node-id]').count()
  rec(
    g,
    '★★ 「在画布里打开」跳到画布，且产品图 / 生成节点都在',
    canvasNodes >= 2,
    `节点=${canvasNodes}`,
  )
  /* 底部工具栏与创作面板可能占用同一块画布区域；先按 Esc 收起临时面板再点撤销。 */
  await page.keyboard.press('Escape')
  await sleep(250)

  /**
   * ⑦ **整批一步撤销**（对账 #410）：
   *
   * 套图这 4 张是**一次生成**的产物，按一次撤销就该整批退回去 —— 节点与连线一起。
   * 判据刻意量**两个数**：只退节点不退连线会留下"悬空的线"，那正是当年在别处踩过的半截状态；
   * 两个数都必须**正好少 4**（多退一步会把第 1 张主图也带走，少退一步就是"要按好几次"）。
   */
  const beforeUndo = { nodes: canvasNodes, edges: await page.locator('[data-edge]').count() }
  /**
   * 用**顶栏的撤销按钮**而不是键盘：`Ctrl+Z` 在真机上会被焦点位置左右（焦点在输入框里时
   * 那段代码故意让给浏览器做文本撤销），而按钮的 `disabled` 本身就是"撤销栈空不空"的可读信号。
   */
  const undoBtn = page.locator('[data-toolbar-undo]')
  const canUndo = await undoBtn.isEnabled()
  rec(g, '★ 生成之后「撤销」是亮的（这批操作真的进了撤销栈）', canUndo, `enabled=${canUndo}`)
  /**
   * ⚠️ 判据写成"**观察那一次掉 4**"而不是"按一次就掉 4"：出图是**跑**出来的，
   * 运行过程自己也会往撤销栈里写（每张一次），所以栈顶未必正好是这一批的 plan。
   * 真正要证的是**这一批算一步** —— 即"某一次撤销让节点与连线**同时**各掉 4"。
   * （退化成一个个掉，就是"要按 8 次以上"，那正是这一条要拦的。）
   */
  let dropped = null
  let presses = 0
  for (let i = 0; canUndo && i < 10; i += 1) {
    const b = {
      nodes: await page.locator('[data-node-id]').count(),
      edges: await page.locator('[data-edge]').count(),
    }
    await undoBtn.click()
    await sleep(280)
    const a = {
      nodes: await page.locator('[data-node-id]').count(),
      edges: await page.locator('[data-edge]').count(),
    }
    presses += 1
    if (b.nodes - a.nodes >= 4) {
      dropped = { before: b, after: a }
      break
    }
    if (a.nodes === 0) break
  }
  rec(
    g,
    '★★★ 整批算一步撤销：某一次撤销让套图 4 个节点及它们的全部输入连线**同时**退掉',
    !!dropped &&
      dropped.after.nodes === dropped.before.nodes - 4 &&
      dropped.after.edges <= dropped.before.edges - 4,
    dropped
      ? `按了 ${presses} 次；那一次：节点 ${dropped.before.nodes}→${dropped.after.nodes}、连线 ${dropped.before.edges}→${dropped.after.edges}`
      : `按了 ${presses} 次都没出现"一次掉 4"（初始 节点=${beforeUndo.nodes} 线=${beforeUndo.edges}）`,
  )

  await page.screenshot({ path: `${OUT}/116-g116-ecommerce.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G166 电商无限工作台：自动纵向落位、缩放、选择、缩放/旋转手柄与独立日志
// ────────────────────────────────────────────────────────────
async function g166(browser) {
  const g = 'G166 电商无限工作台'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await gotoProjects(page)
  await page.evaluate(async ({ pngB64, bigPngB64 }) => {
    const encode = (value) => {
      if (value instanceof Uint8Array) {
        let binary = ''
        for (let offset = 0; offset < value.length; offset += 0x8000) {
          binary += String.fromCharCode(...value.subarray(offset, offset + 0x8000))
        }
        return { __qhType: 'u8', base64: btoa(binary) }
      }
      if (Array.isArray(value)) return value.map(encode)
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, encode(child)]))
      }
      return value
    }
    const bulk = async (table, rows) => {
      const response = await fetch(`${STORE_BASE}/bulkPut`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ table, rows: encode(rows) }),
      })
      if (!response.ok) throw new Error(`${table}: HTTP ${response.status}`)
    }
    /**
     * G166 固定使用 p-wb。上一轮运行会把文字 / 上传对象留在同一项目里，
     * 不清掉的话下一次“三条历史结果”会读成 5 条，测试结论完全失真。
     */
    const clearProjectRows = async (table) => {
      const response = await fetch(`${STORE_BASE}/query`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ table, filter: { projectId: 'p-wb' }, includePayload: false, limit: 1000 }),
      })
      const rows = response.ok ? (await response.json()).rows ?? [] : []
      for (const row of rows) {
        await fetch(`${STORE_BASE}/delete`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ table, id: row.id }),
        })
      }
    }
    for (const table of [
      'ecommerceCanvasItems',
      'ecommerceResults',
      'ecommerceTasks',
      'assets',
      'projects',
    ]) {
      await clearProjectRows(table)
    }
    await fetch(`${STORE_BASE}/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ table: 'projects', id: 'p-wb' }),
    })
    const bytes = new Uint8Array(await (await fetch(`data:image/png;base64,${pngB64}`)).arrayBuffer())
    const bigBytes = new Uint8Array(
      await (await fetch(`data:image/png;base64,${bigPngB64}`)).arrayBuffer(),
    )
    const previewBytes = await new Promise((resolve, reject) => {
      const canvas = document.createElement('canvas')
      canvas.width = 160
      canvas.height = 90
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        reject(new Error('canvas unavailable'))
        return
      }
      ctx.fillStyle = '#7b58c9'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      canvas.toBlob(async (blob) => {
        if (!blob) {
          reject(new Error('preview encode failed'))
          return
        }
        resolve(new Uint8Array(await blob.arrayBuffer()))
      }, 'image/webp', 0.8)
    })
    const now = Date.now()
    await bulk('projects', [
      { id: 'p-wb', name: '无限工作台', workbench: 'ecommerce', createdAt: now, updatedAt: now },
    ])
    await bulk('assets', [
      {
        id: 'wb-a1',
        hash: 'wb-a1',
        mime: 'image/png',
        bytes: bigBytes,
        preview: previewBytes,
        width: 2000,
        height: 1125,
      },
      {
        id: 'wb-a2',
        hash: 'wb-a2',
        mime: 'image/png',
        bytes,
        preview: previewBytes,
        width: 1000,
        height: 1000,
      },
      { id: 'wb-a3', hash: 'wb-a3', mime: 'image/png', bytes, width: 900, height: 1600 },
    ])
    await bulk('ecommerceTasks', [
      {
        id: 'wb-t1',
        projectId: 'p-wb',
        batchId: 'wb-b1',
        createdAt: now - 2000,
        updatedAt: now - 1000,
        status: 'done',
        request: {
          usage: 'set',
          language: 'zh-CN',
          ratio: '1:1',
          count: 2,
          productNodeId: '',
          productNodeIds: [],
          referenceNodeIds: [],
          modeLabel: '商品套图',
        },
        nodeIds: ['wb-n1', 'wb-n2'],
      },
      {
        id: 'wb-t2',
        projectId: 'p-wb',
        batchId: 'wb-b2',
        createdAt: now - 500,
        updatedAt: now,
        status: 'done',
        request: {
          usage: 'set',
          language: 'zh-CN',
          ratio: '9:16',
          count: 1,
          productNodeId: '',
          productNodeIds: [],
          referenceNodeIds: [],
          modeLabel: '商品套图',
        },
        nodeIds: ['wb-n3'],
      },
    ])
    await bulk('ecommerceResults', [
      {
        id: 'wb-r1',
        taskId: 'wb-t1',
        projectId: 'p-wb',
        nodeId: 'wb-n1',
        position: 0,
        createdAt: now - 2000,
        updatedAt: now,
        status: 'done',
        assetHash: 'wb-a1',
        mime: 'image/png',
        width: 1600,
        height: 900,
        prompt: '第一张',
        model: 'Nano Banana 2',
        shotTitle: '核心卖点图',
        brief: '第一核心卖点',
        ratio: '4:3',
        headline: 'Keep paws dry',
        subheadline: 'Water-resistant surface',
        visualSystem: '清爽户外；同一无衬线字体与暖沙色体系',
      },
      {
        id: 'wb-r2',
        taskId: 'wb-t1',
        projectId: 'p-wb',
        nodeId: 'wb-n2',
        position: 1,
        createdAt: now - 1900,
        updatedAt: now,
        status: 'done',
        assetHash: 'wb-a2',
        mime: 'image/png',
        width: 1000,
        height: 1000,
        prompt: '第二张',
        model: 'Nano Banana 2',
        shotTitle: '场景氛围图',
        brief: '户外使用氛围',
        ratio: '21:9',
        headline: 'Outdoor days',
        subheadline: 'Made for everyday adventures',
        visualSystem: '清爽户外；同一无衬线字体与暖沙色体系',
      },
      {
        id: 'wb-r3',
        taskId: 'wb-t2',
        projectId: 'p-wb',
        nodeId: 'wb-n3',
        position: 0,
        createdAt: now - 500,
        updatedAt: now,
        status: 'done',
        assetHash: 'wb-a3',
        mime: 'image/png',
        width: 900,
        height: 1600,
        prompt: '第三张',
        model: 'Nano Banana 2 Pro',
      },
    ])
  }, {
    pngB64: solidPngBuffer(64, 36).toString('base64'),
    bigPngB64: solidPngBuffer(2000, 1125, [120, 80, 200]).toString('base64'),
  })

  let delayedOriginalQueries = 0
  let failedPreviewRequests = 0
  await page.route('**/query', async (route) => {
    const body = route.request().postData() ?? ''
    if (
      body.includes('"table":"assets"') &&
      body.includes('"id":"wb-a1"') &&
      body.includes('"includePayload":true')
    ) {
      delayedOriginalQueries += 1
      await sleep(1200)
    }
    if (process.env.SMOKE_STORE_BASE) {
      const target = new URL(STORE_BASE)
      const url = new URL(route.request().url())
      url.protocol = target.protocol
      url.hostname = target.hostname
      url.port = target.port
      await route.continue({ url: url.toString() })
      return
    }
    await route.continue()
  })
  await page.route('**/preview/wb-a2', async (route) => {
    failedPreviewRequests += 1
    await route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: 'simulated preview miss' }),
    })
  })

  await page.goto(`${BASE}/ecommerce/p-wb`, { waitUntil: 'networkidle' })
  await page.locator('[data-ecommerce-workbench]').waitFor({ state: 'visible', timeout: 15000 })
  await sleep(700)
  const previewReady = await page
    .waitForFunction(
      async () => {
        const response = await fetch(`${STORE_BASE}/query`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            table: 'assets',
            filter: { id: 'wb-a1' },
            includePayload: false,
          }),
        })
        const body = response.ok ? await response.json() : { rows: [] }
        return Number(body.rows?.[0]?.previewLength ?? 0) > 0
      },
      null,
      { timeout: 12_000 },
    )
    .then(() => true)
    .catch(() => false)
  const previewAsset = await sharedRow(page, 'assets', 'wb-a1')
  rec(
    g,
    '★★ 2000px 结果会后台生成并落库 1600px 高清预览，独立于 640px 节点缩略图',
    previewReady && Number(previewAsset?.previewLength ?? 0) > 0,
    `preview=${previewAsset?.previewLength ?? '无'}`,
  )

  const navTargets = await page.evaluate(() =>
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
    '★★ 电商项目只把 id 带进电商导航；画布 / 漫剧进入各自入口页',
    navTargets.find(({ workbench }) => workbench === 'ecommerce')?.href.endsWith(
      '/ecommerce/p-wb',
    ) === true &&
      navTargets.find(({ workbench }) => workbench === 'canvas')?.href.endsWith('/canvas') ===
        true &&
      navTargets
        .find(({ workbench }) => workbench === 'storyboard')
        ?.href.endsWith('/storyboard') === true,
    navTargets.map(({ href }) => href).join(' | '),
  )
  const a1Item = page.locator('[data-ecommerce-result-record-id="wb-r1"]')
  const a2Item = page.locator('[data-ecommerce-result-record-id="wb-r2"]')
  await a2Item
    .locator('img[data-ecommerce-media-source="original"]')
    .waitFor({ state: 'visible', timeout: 12_000 })
  rec(
    g,
    '★★ 预览端点失败时自动回退原图，不再留下没有加载结果的空白图框',
    failedPreviewRequests > 0 &&
      (await a2Item.locator('[data-ecommerce-media-state="ready"]').count()) === 1,
    `preview404=${failedPreviewRequests}`,
  )
  const a1PreviewBeforeClick = await a1Item.evaluate((el) => ({
    state: el.querySelector('[data-ecommerce-media-state]')?.getAttribute('data-ecommerce-media-state'),
    source: el.querySelector('img')?.getAttribute('data-ecommerce-media-source'),
  }))
  await a1Item.click()
  const a1PreviewWhileOriginalLoads = await a1Item.evaluate((el) => ({
    state: el.querySelector('[data-ecommerce-media-state]')?.getAttribute('data-ecommerce-media-state'),
    source: el.querySelector('img')?.getAttribute('data-ecommerce-media-source'),
    loading: el.querySelectorAll('[data-ecommerce-media-loading]').length,
  }))
  await a1Item
    .locator('img[data-ecommerce-media-source="original"]')
    .waitFor({ state: 'visible', timeout: 5000 })
  const a1OriginalReady = await a1Item.evaluate((el) => ({
    state: el.querySelector('[data-ecommerce-media-state]')?.getAttribute('data-ecommerce-media-state'),
    source: el.querySelector('img')?.getAttribute('data-ecommerce-media-source'),
  }))
  rec(
    g,
    '★★ 选中图片后保留已加载预览，原图就绪再替换，不再瞬间变成“载入中”',
    delayedOriginalQueries > 0 &&
      a1PreviewBeforeClick.state === 'ready' &&
      a1PreviewBeforeClick.source === 'preview' &&
      a1PreviewWhileOriginalLoads.state === 'ready' &&
      a1PreviewWhileOriginalLoads.source === 'preview' &&
      a1PreviewWhileOriginalLoads.loading === 0 &&
      a1OriginalReady.state === 'ready' &&
      a1OriginalReady.source === 'original',
    JSON.stringify({
      delayedOriginalQueries,
      before: a1PreviewBeforeClick,
      during: a1PreviewWhileOriginalLoads,
      after: a1OriginalReady,
    }),
  )

  const items = page.locator('[data-ecommerce-workbench-item]')
  rec(g, '三条历史结果自动回填到独立无限工作台', (await items.count()) === 3, `items=${await items.count()}`)
  rec(
    g,
    '底部工具栏包含选择 / 抓手 / 上传 / 文字 / 上一步 / 下一步，不再摆无意义网格开关',
    (await page.locator('[data-ecommerce-workbench-toolbar] button').count()) === 6 &&
      (await page.locator('[data-ecommerce-workbench-toolbar] [data-grid-size]').count()) === 0,
  )
  const minimap = page.locator('[data-ecommerce-workbench-minimap]')
  rec(
    g,
    '左下角显示工作台小地图',
    (await minimap.count()) === 1 && (await minimap.isVisible()),
  )
  const workbenchRoot = page.locator('[data-ecommerce-workbench]')
  const viewportBeforeMini = {
    x: Number(await workbenchRoot.getAttribute('data-viewport-x')),
    y: Number(await workbenchRoot.getAttribute('data-viewport-y')),
  }
  const miniBox = await minimap.boundingBox()
  if (miniBox) {
    await page.mouse.click(miniBox.x + miniBox.width * 0.82, miniBox.y + miniBox.height * 0.78)
  }
  const viewportAfterMini = {
    x: Number(await workbenchRoot.getAttribute('data-viewport-x')),
    y: Number(await workbenchRoot.getAttribute('data-viewport-y')),
  }
  rec(
    g,
    '点击小地图可以移动工作台视口',
    viewportAfterMini.x !== viewportBeforeMini.x || viewportAfterMini.y !== viewportBeforeMini.y,
    `${JSON.stringify(viewportBeforeMini)} → ${JSON.stringify(viewportAfterMini)}`,
  )
  await page.locator('[data-ecommerce-workbench-zoom] button').click()
  await page.locator('[data-ecommerce-workbench-fit]').click()
  await sleep(250)

  const layout = await items.evaluateAll((els) =>
    els.map((el) => ({
      x: Number(el.getAttribute('data-item-x')),
      y: Number(el.getAttribute('data-item-y')),
      h: Number(el.getAttribute('data-item-height')),
    })),
  )
  rec(
    g,
    '同一任务纵向排，下一任务从右侧新列开始',
    layout[1].y - (layout[0].y + layout[0].h) === 0 &&
      layout[2].x > layout[0].x &&
      layout[2].y === layout[0].y,
    JSON.stringify(layout),
  )
  const marqueeBoxes = await items.evaluateAll((els) =>
    els.slice(0, 2).map((el) => {
      const rect = el.getBoundingClientRect()
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
    }),
  )
  if (marqueeBoxes.length === 2) {
    const left = Math.min(...marqueeBoxes.map((box) => box.left)) - 8
    const top = Math.min(...marqueeBoxes.map((box) => box.top)) - 8
    const right = Math.max(...marqueeBoxes.map((box) => box.right)) + 8
    const bottom = Math.max(...marqueeBoxes.map((box) => box.bottom)) + 8
    await page.keyboard.down('Control')
    await page.mouse.move(left, top)
    await page.mouse.down()
    await page.mouse.move(right, bottom, { steps: 8 })
    await sleep(80)
    const boxVisible = (await page.locator('[data-ecommerce-selection-marquee]').count()) > 0
    await page.mouse.up()
    await page.keyboard.up('Control')
    await sleep(200)
    rec(
      g,
      '★★ 电商工作台空白拖动可框选多个对象',
      boxVisible &&
        (await page.locator('[data-ecommerce-selection-count]').count()) === 1 &&
        /已选\s*[2-9]/.test(await page.locator('[data-ecommerce-selection-count]').innerText()),
    )
    await page.keyboard.press('Escape')
  }

  const layoutBeforeMode = await items.evaluateAll((els) =>
    els.map((el) => `${el.getAttribute('data-item-x')}:${el.getAttribute('data-item-y')}`),
  )
  await page.locator('[data-ecommerce-mode="product-detail"]').click()
  await sleep(250)
  const layoutAfterMode = await items.evaluateAll((els) =>
    els.map((el) => `${el.getAttribute('data-item-x')}:${el.getAttribute('data-item-y')}`),
  )
  rec(
    g,
    '顶部功能与左侧品类只换右侧参数，不重载中央工作台',
    JSON.stringify(layoutAfterMode) === JSON.stringify(layoutBeforeMode) && (await items.count()) === 3,
    `${layoutBeforeMode.join(',')} / ${layoutAfterMode.join(',')}`,
  )
  await page.locator('[data-ecommerce-mode="product-set"]').click()

  await items.first().click()
  rec(
    g,
    '单击图片出现尺寸、八个手柄、旋转柄和功能面板',
    (await page.locator('[data-ecommerce-item-size]').count()) === 1 &&
      (await page.locator('[data-ecommerce-resize-handle]').count()) === 8 &&
      (await page.locator('[data-ecommerce-rotate-handle]').count()) === 1 &&
      (await page.locator('[data-ecommerce-action-panel]').count()) === 1,
  )
  const actionTextBeforeBlank = await page.locator('[data-ecommerce-action-panel]').innerText()
  const blank = await page.evaluate(() => {
    const workbench = document.querySelector('[data-ecommerce-workbench]')?.getBoundingClientRect()
    if (!workbench) return null
    const blocked = (x, y) => {
      const el = document.elementFromPoint(x, y)
      return !!el?.closest(
        '[data-ecommerce-workbench-item],[data-ecommerce-action-panel],[data-ecommerce-workbench-toolbar],[data-ecommerce-workbench-log],[data-ecommerce-workbench-zoom]',
      )
    }
    for (let y = workbench.bottom - 120; y > workbench.top + 20; y -= 24) {
      for (let x = workbench.right - 24; x > workbench.left + 20; x -= 24) {
        if (!blocked(x, y)) return { x, y }
      }
    }
    return null
  })
  if (blank) await page.mouse.click(blank.x, blank.y)
  rec(
    g,
    '点击图片进入选中态，点击工作台空白立即取消选中与功能面板',
    !!blank &&
      (await page.locator('[data-ecommerce-item-size]').count()) === 0 &&
      (await page.locator('[data-ecommerce-action-panel]').count()) === 0,
    `panelBefore=${Boolean(actionTextBeforeBlank)} blank=${JSON.stringify(blank)}`,
  )
  await items.first().click()
  const resultActionText = await page.locator('[data-ecommerce-action-panel]').innerText()
  rec(
    g,
    '结果功能面板只保留电商自己的下载 / 收藏，不再出现“在画布中打开”',
    resultActionText.includes('下载') &&
      resultActionText.includes('收藏到素材库') &&
      resultActionText.includes('核心卖点图') &&
      resultActionText.includes('4:3') &&
      !resultActionText.includes('画布'),
    resultActionText.replace(/\n/g, ' | '),
  )
  const panelGeometry = await page.evaluate(() => {
    const panel = document.querySelector('[data-ecommerce-action-panel]')?.getBoundingClientRect()
    const workbench = document.querySelector('[data-ecommerce-workbench]')?.getBoundingClientRect()
    const form = document.querySelector('[data-ecommerce-form]')?.getBoundingClientRect()
    if (!panel || !workbench || !form) return null
    return {
      inside:
        panel.left >= workbench.left &&
        panel.right <= workbench.right &&
        panel.top >= workbench.top &&
        panel.bottom <= workbench.bottom,
      overlapsForm:
        panel.right > form.left &&
        panel.left < form.right &&
        panel.bottom > form.top &&
        panel.top < form.bottom,
    }
  })
  rec(g, '功能面板不越过中央工作台，也不遮住右侧参数区', !!panelGeometry?.inside && !panelGeometry.overlapsForm, JSON.stringify(panelGeometry))

  const zoomBefore = Number(await page.locator('[data-ecommerce-workbench]').getAttribute('data-zoom'))
  const gridBefore = await page.locator('[data-ecommerce-workbench] > [class*="canvasGlow"]').evaluate(
    (el) => getComputedStyle(el).backgroundSize,
  )
  const wb = page.locator('[data-ecommerce-workbench]')
  const box = await wb.boundingBox()
  if (box) {
    await page.mouse.move(box.x + box.width * 0.88, box.y + box.height * 0.86)
    await page.mouse.wheel(0, -220)
  }
  await sleep(350)
  const zoomAfter = Number(await wb.getAttribute('data-zoom'))
  const gridAfter = await page.locator('[data-ecommerce-workbench] > [class*="canvasGlow"]').evaluate(
    (el) => getComputedStyle(el).backgroundSize,
  )
  rec(
    g,
    '滚轮直接缩放工作台，世界网格同步缩放',
    zoomAfter > zoomBefore && gridAfter !== gridBefore,
    `${zoomBefore}% → ${zoomAfter}% / ${gridBefore} → ${gridAfter}`,
  )

  await page.locator('[data-ecommerce-workbench-fit]').click()
  await sleep(250)
  await items.first().click()
  const selected = items.first()
  const widthBefore = Number(await selected.getAttribute('data-item-width'))
  const east = page.locator('[data-ecommerce-resize-handle="e"]')
  const eastBox = await east.boundingBox()
  if (eastBox) {
    await page.mouse.move(eastBox.x + eastBox.width / 2, eastBox.y + eastBox.height / 2)
    await page.mouse.down()
    const guidesAtResizeStart = await page.locator('[data-ecommerce-guide]').count()
    await page.mouse.move(eastBox.x + eastBox.width / 2 + 70, eastBox.y + eastBox.height / 2, { steps: 6 })
    const guidesDuringResize = await page.locator('[data-ecommerce-guide]').count()
    await page.mouse.up()
    rec(
      g,
      '缩放图片时不触发对齐辅助线，尺寸只跟随鼠标位移',
      guidesAtResizeStart === 0 && guidesDuringResize === 0,
      `start=${guidesAtResizeStart} during=${guidesDuringResize}`,
    )
  }
  const widthAfter = Number(await selected.getAttribute('data-item-width'))
  rec(g, '边中手柄可自由拉宽图片', widthAfter > widthBefore, `${widthBefore} → ${widthAfter}`)
  await selected
    .locator('img[data-ecommerce-media-source="original"]')
    .waitFor({ state: 'visible', timeout: 5000 })
  const mediaState = await selected.locator('img').evaluate((el) => ({
    fit: getComputedStyle(el).objectFit,
    source: el.getAttribute('data-ecommerce-media-source'),
  }))
  rec(
    g,
    '选中对象加载原图，边中拉伸的是图片本体而不是容器留白',
    mediaState.fit === 'fill' && mediaState.source === 'original',
    `object-fit=${mediaState.fit} source=${mediaState.source}`,
  )
  const unselectedSources = await page
    .locator('[data-ecommerce-workbench-item] img')
    .evaluateAll((images) =>
      images.map((image) => image.getAttribute('data-ecommerce-media-source')),
    )
  rec(
    g,
    '★★ 未选中工作台图片走 1600px 高清预览，不再继续使用 640px 节点缩略图',
    unselectedSources.includes('preview') && !unselectedSources.includes('thumb'),
    unselectedSources.join(' / '),
  )

  const rotate = page.locator('[data-ecommerce-rotate-handle]')
  const rotateBox = await rotate.boundingBox()
  const selectedBox = await selected.boundingBox()
  await page.evaluate(() => {
    window.__g166Rotate = { down: 0, move: 0, up: 0 }
    document.addEventListener('pointerdown', () => { window.__g166Rotate.down += 1 }, true)
    document.addEventListener('pointermove', () => { window.__g166Rotate.move += 1 }, true)
    document.addEventListener('pointerup', () => { window.__g166Rotate.up += 1 }, true)
  })
  let rotationDuring = 0
  if (rotateBox && selectedBox) {
    await page.mouse.move(rotateBox.x + rotateBox.width / 2, rotateBox.y + rotateBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(selectedBox.x + selectedBox.width + 50, selectedBox.y + selectedBox.height / 2, { steps: 8 })
    rotationDuring = Number(await selected.getAttribute('data-item-rotation'))
    await page.mouse.up()
  }
  const rotation = Number(await selected.getAttribute('data-item-rotation'))
  const rotateEvents = await page.evaluate(() => window.__g166Rotate)
  await sleep(250)
  const rowBeforeReload = (await sharedRows(page, 'ecommerceCanvasItems')).find(
    (row) => row.resultId === 'wb-r1',
  )
  rec(g, '旋转手柄按拖动角度改变图片旋转', Math.abs(rotation) > 1, `${rotation}° during=${rotationDuring} events=${JSON.stringify(rotateEvents)}`)

  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('[data-ecommerce-workbench]').waitFor({ state: 'visible', timeout: 15000 })
  await sleep(500)
  const persisted = page.locator('[data-ecommerce-result-record-id="wb-r1"]')
  const persistedWidth = Number(await persisted.getAttribute('data-item-width'))
  const persistedRotation = Number(await persisted.getAttribute('data-item-rotation'))
  rec(
    g,
    '尺寸与旋转在刷新后仍保留',
    persistedWidth === widthAfter && Math.abs(persistedRotation - rotation) <= 1,
    `width=${persistedWidth}/${widthAfter} rotation=${persistedRotation}/${rotation} savedBeforeReload=${rowBeforeReload?.rotation}`,
  )

  await page.locator('[data-ecommerce-workbench-log-toggle]').click()
  const logGeometry = await page.evaluate(() => {
    const log = document.querySelector('[data-ecommerce-workbench-log]')?.getBoundingClientRect()
    const workbench = document.querySelector('[data-ecommerce-workbench]')?.getBoundingClientRect()
    const form = document.querySelector('[data-ecommerce-form]')?.getBoundingClientRect()
    if (!log || !workbench || !form) return null
    return {
      inside: log.left >= workbench.left && log.right <= workbench.right + 1,
      overlapsForm: log.right > form.left,
    }
  })
  rec(g, '电商日志浮层只存在于中央工作台，不遮住参数区', !!logGeometry?.inside && !logGeometry.overlapsForm, JSON.stringify(logGeometry))
  await page.locator('[data-ecommerce-workbench-log-toggle]').click()

  await page.locator('[data-ecommerce-product-input]').setInputFiles({
    name: 'preview.png',
    mimeType: 'image/png',
    buffer: solidPngBuffer(80, 50, [200, 80, 30]),
  })
  await sleep(900)
  await page.locator('[data-ecommerce-product-open="0"]').click()
  rec(
    g,
    '商品原图缩略图可打开大图预览',
    (await page.locator('[data-ecommerce-upload-lightbox]').count()) === 1 &&
      (await page.locator('[data-ecommerce-upload-position]').innerText()).includes('1 / 1'),
  )
  await page.keyboard.press('Escape')
  await page.locator('[data-ecommerce-workbench-toolbar] button[title="添加文字"]').click()
  await sleep(250)
  const textAdded = await page.locator('[data-ecommerce-workbench-item][data-item-kind="text"]').count()
  await page.keyboard.press('Escape')
  const shortcutFocus = await page.evaluate(() => {
    const workbench = document.querySelector('[data-ecommerce-workbench]')?.getBoundingClientRect()
    if (!workbench) return null
    for (let y = workbench.bottom - 80; y > workbench.top + 40; y -= 32) {
      for (let x = workbench.right - 48; x > workbench.left + 40; x -= 32) {
        const target = document.elementFromPoint(x, y)
        if (
          target &&
          !target.closest(
            '[data-ecommerce-workbench-item],[data-ecommerce-action-panel],[data-ecommerce-workbench-toolbar],[data-ecommerce-workbench-log],[data-ecommerce-workbench-zoom]',
          )
        ) {
          return { x, y }
        }
      }
    }
    return null
  })
  if (shortcutFocus) await page.mouse.click(shortcutFocus.x, shortcutFocus.y)
  await page.keyboard.press('Control+z')
  await sleep(250)
  const textAfterUndo = await page.locator('[data-ecommerce-workbench-item][data-item-kind="text"]').count()
  await page.keyboard.press('Control+Shift+z')
  await sleep(250)
  const textAfterRedo = await page.locator('[data-ecommerce-workbench-item][data-item-kind="text"]').count()
  rec(
    g,
    '★ 底部工具栏可添加文字，Ctrl+Z / Ctrl+Shift+Z 走同一撤销 / 重做栈',
    textAdded === 1 && textAfterUndo === 0 && textAfterRedo === 1,
    `${textAdded} / ${textAfterUndo} / ${textAfterRedo}`,
  )
  const fitBox = await page.locator('[data-ecommerce-workbench]').boundingBox()
  if (fitBox) {
    await page.mouse.move(fitBox.x + fitBox.width * 0.55, fitBox.y + fitBox.height * 0.45)
    await page.mouse.wheel(0, -220)
    await sleep(250)
  }
  await page.keyboard.press('z')
  await sleep(200)
  const viewportAfterZ = await page.evaluate(() => {
    const root = document.querySelector('[data-ecommerce-workbench]')
    return {
      x: Number(root?.getAttribute('data-viewport-x')),
      y: Number(root?.getAttribute('data-viewport-y')),
      scale: Number(root?.getAttribute('data-zoom')),
    }
  })
  await page.locator('[data-ecommerce-workbench-fit]').click()
  await sleep(200)
  const viewportAfterFitButton = await page.evaluate(() => {
    const root = document.querySelector('[data-ecommerce-workbench]')
    return {
      x: Number(root?.getAttribute('data-viewport-x')),
      y: Number(root?.getAttribute('data-viewport-y')),
      scale: Number(root?.getAttribute('data-zoom')),
    }
  })
  rec(
    g,
    '★★ Z 键显示全部素材，结果与「适配全部」按钮一致',
    Math.abs(viewportAfterZ.x - viewportAfterFitButton.x) <= 0.01 &&
      Math.abs(viewportAfterZ.y - viewportAfterFitButton.y) <= 0.01 &&
      Math.abs(viewportAfterZ.scale - viewportAfterFitButton.scale) <= 0.01,
    `${JSON.stringify(viewportAfterZ)} / ${JSON.stringify(viewportAfterFitButton)}`,
  )

  await page
    .locator('[data-ecommerce-workbench] input[type="file"]')
    .setInputFiles({
      name: 'workbench-upload.png',
      mimeType: 'image/png',
      buffer: solidPngBuffer(120, 80, [40, 120, 190]),
    })
  await page.waitForFunction(
    () => document.querySelectorAll('[data-ecommerce-workbench-item]').length === 5,
    null,
    { timeout: 10000 },
  )
  await page.locator('[data-ecommerce-workbench-item]').last().click()
  const uploadActionText = await page.locator('[data-ecommerce-action-panel]').innerText()
  rec(
    g,
    '工作台上传的图片被选中后出现下载 / 收藏功能，而不是空面板',
    uploadActionText.includes('图片对象') &&
      uploadActionText.includes('下载') &&
      uploadActionText.includes('收藏到素材库'),
    uploadActionText.replace(/\n/g, ' | '),
  )

  await page.locator('[data-ecommerce-workbench-zoom] button').click()
  await sleep(250)
  await page.locator('[data-ecommerce-result-record-id="wb-r1"]').click()
  await page.keyboard.press('Delete')
  await sleep(700)
  const hiddenResult = (await sharedRows(page, 'ecommerceResults')).find(
    (row) => row.id === 'wb-r1',
  )
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('[data-ecommerce-workbench]').waitFor({ state: 'visible', timeout: 15000 })
  await sleep(500)
  rec(
    g,
    '★★ 工作台删除图片后写入 hiddenAt，刷新也不会被结果真源重新补回来',
    typeof hiddenResult?.hiddenAt === 'number' &&
      (await page.locator('[data-ecommerce-result-record-id="wb-r1"]').count()) === 0,
    `hiddenAt=${hiddenResult?.hiddenAt ?? '无'}`,
  )

  await page.screenshot({ path: `${OUT}/166-ecommerce-workbench.png` })
  await page.setViewportSize({ width: 1024, height: 768 })
  await sleep(350)
  rec(
    g,
    '1024×768 下工作台与参数区同时可用且无页面横向溢出',
    (await page.locator('[data-ecommerce-workbench]').isVisible()) &&
      (await page.locator('[data-ecommerce-form]').isVisible()) &&
      (await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)),
  )
  await page.screenshot({ path: `${OUT}/166-ecommerce-workbench-1024.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G167 电商跨路由连续执行：切到项目页再回来，慢任务继续而不是“上次生成被中断”
// ────────────────────────────────────────────────────────────
async function g167(browser) {
  const g = 'G167 电商跨路由执行'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page, { isolate: true })
  await gotoProjects(page)
  const now = Date.now()
  await sharedPut(page, 'projects', {
    id: 'p-route-run',
    name: '跨路由生成',
    workbench: 'ecommerce',
    createdAt: now,
    updatedAt: now,
  })
  await page.goto(`${BASE}/ecommerce/p-route-run`, { waitUntil: 'networkidle' })
  await page.locator('[data-ecommerce-form]').waitFor({ state: 'visible', timeout: 15000 })
  await page.locator('[data-ecommerce-product-input]').setInputFiles([
    {
      name: 'route-product-a.png',
      mimeType: 'image/png',
      buffer: solidPngBuffer(64, 64, [80, 160, 220]),
    },
    {
      name: 'route-product-b.png',
      mimeType: 'image/png',
      buffer: solidPngBuffer(64, 64, [180, 110, 50]),
    },
  ])
  await sleep(800)
  await page.locator('[data-ecommerce-mode="product-white"]').click()
  await page.locator('[data-ecommerce-white-batch="on"]').click()
  await page.locator('[data-ecommerce-generate]').click()
  await page.locator('[data-ecommerce-confirm-ok]').click()
  await page.locator('[data-ecommerce-result-overlay="running"]').first().waitFor({ state: 'visible', timeout: 10000 })
  rec(g, '慢任务已启动并显示生成中', (await page.locator('[data-ecommerce-result-overlay="running"]').count()) >= 1)

  await ensureSidebarOpen(page)
  await page.locator('[data-sidebar-item="/projects"]').click()
  await page.waitForURL(/\/projects$/)
  await sleep(5200)
  await page.locator('[data-project-card="p-route-run"]').click()
  await page.waitForURL(/\/ecommerce\/p-route-run/)
  await page.locator('[data-ecommerce-workbench]').waitFor({ state: 'visible', timeout: 15000 })
  const done = await page
    .waitForFunction(
      () => document.querySelector('[data-ecommerce-result][data-status="done"]'),
      null,
      { timeout: 15000 },
    )
    .then(() => true)
    .catch(() => false)
  const tasks = (await sharedRows(page, 'ecommerceTasks')).filter(
    (row) => row.projectId === 'p-route-run' && Number(row.createdAt ?? 0) >= now,
  )
  const results = (await sharedRows(page, 'ecommerceResults')).filter(
    (row) => row.projectId === 'p-route-run' && Number(row.createdAt ?? 0) >= now,
  )
  const task = tasks[0]
  rec(
    g,
    '批量白底每张源图独立成任务；离开电商页不中断，返回后两张都完成',
    done &&
      tasks.length === 2 &&
      results.length === 2 &&
      tasks.every((row) => row.status === 'done') &&
      task?.status === 'done' &&
      !String(task?.errorText ?? '').includes('中断'),
    `done=${done} tasks=${tasks.map((row) => row.status).join('/')} results=${results.length} error=${task?.errorText ?? ''}`,
  )

  await page.screenshot({ path: `${OUT}/167-ecommerce-route-continuity.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G134 电商详情页长图（对账 #420；#380b 长图结果区第一块）：
//   详情页 3 张（3:4）→ 拼成 1920 宽的竖图（等比、首尾相接）→ canvas 尺寸可断言 → 真导出 PNG。
// ────────────────────────────────────────────────────────────
async function g134(browser) {
  const g = 'G134 电商长图'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page, { isolate: true })
  await sleep(500)

  // ① 建电商项目 + 传产品图 + 详情页 3 张 / 3:4
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await page.waitForSelector('[data-ecommerce-form]', { timeout: 8000 })
  await page.locator('[data-ecommerce-product-input]').setInputFiles({
    name: 'product.png',
    mimeType: 'image/png',
    buffer: solidPngBuffer(64, 64, [12, 200, 90]),
  })
  await sleep(1200)
  await page.locator('[data-ecommerce-usage="detail"]').click()
  await sleep(250)
  await page.locator('[data-ecommerce-count]').fill('3')
  await page.locator('[data-ecommerce-ratio]').selectOption('3:4')
  await sleep(250)

  // ② 生成（二次确认）→ 等 3 张完成
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(400)
  await page.locator('[data-ecommerce-confirm-ok]').click()
  const done = await page
    .waitForFunction(
      () => document.querySelectorAll('[data-ecommerce-result][data-status="done"]').length >= 3,
      null,
      { timeout: 60000 },
    )
    .then(() => true)
    .catch(() => false)
  rec(g, '★★ 详情页 3 张都出完了', done, `done=${done}`)

  // ③ 拼成长图：3 张 3:4（mock 48×64）→ 1920 宽、每张 2560 高、总高 7680
  await page.locator('[data-ecommerce-longimage-open]').click()
  const ready = await page
    .locator('[data-ecommerce-longimage][data-ready="true"]')
    .waitFor({ state: 'visible', timeout: 30000 })
    .then(() => true)
    .catch(() => false)
  const tiles = await page
    .locator('[data-ecommerce-longimage-tiles]')
    .getAttribute('data-ecommerce-longimage-tiles')
  const sizeText = (await page.locator('[data-ecommerce-longimage-size]').innerText()).trim()
  const canvasBox = await page.evaluate(() => {
    const canvas = document.querySelector('[data-ecommerce-longimage-canvas]')
    return canvas ? { w: canvas.width, h: canvas.height } : null
  })
  rec(
    g,
    '★★★ 长图按 1920 宽等比纵向拼合：3 张 3:4 ⇒ 1920×7680（每张 2560 高、首尾相接）',
    ready && tiles === '3' && canvasBox?.w === 1920 && canvasBox?.h === 7680,
    `ready=${ready} tiles=${tiles} size="${sizeText}" canvas=${JSON.stringify(canvasBox)}`,
  )
  rec(
    g,
    '★ 没有尺寸未知的（都出了图）⇒ 不显示"没拼进去"那行',
    (await page.locator('[data-ecommerce-longimage-skipped]').count()) === 0,
  )

  // ④ 导出：文件名带尺寸，内容是真 PNG
  const downloadPromise = page.waitForEvent('download', { timeout: 15000 })
  await page.locator('[data-ecommerce-longimage-download]').click()
  const download = await downloadPromise.catch(() => null)
  let bytes = Buffer.alloc(0)
  if (download) {
    const filePath = await download.path()
    bytes = filePath ? readFileSync(filePath) : Buffer.alloc(0)
  }
  const isPng =
    bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  rec(
    g,
    '★★★ 导出真 PNG：文件名 = 长图-1920x7680.png，内容是 PNG 字节（不是空文件）',
    !!download && download.suggestedFilename() === '长图-1920x7680.png' && isPng && bytes.length > 2000,
    `文件=${download ? download.suggestedFilename() : '无'} 字节=${bytes.length} PNG=${isPng}`,
  )
  const status = (await page.locator('[data-ecommerce-longimage-status]').innerText()).trim()
  rec(g, '★ 状态行如实说导出结果', /已导出长图/.test(status), status)

  // ⑤ 关闭面板
  await page.locator('[data-ecommerce-longimage-close]').click()
  await sleep(200)
  rec(g, '★ 关闭后面板收起（不占地方）', (await page.locator('[data-ecommerce-longimage]').count()) === 0)

  await page.screenshot({ path: `${OUT}/134-g134-long-image.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}
// ────────────────────────────────────────────────────────────
// G135 电商「一句话生成方案」（对账 #422，#380b 的第一块对话入口）：
//   ① 没配对话模型 ⇒ 按钮**灰的** + 如实说清为什么（不装成能点）
//   ② 配好之后 ⇒ 一句话解析出六项，逐条摆在**待确认卡**上
//   ③ 点「应用到表单」**之前**，表单一个字段都不许变（草稿 ≠ 表单）
//   ④ 应用之后五项真的到位，卡片自己收起
//   ⑤ 模型没按契约回 ⇒ 如实报错，表单仍是原来那份
//   ⑥ 白名单：模型给出表单里没有的档位（2:3）⇒ 那一项直接不要（不是塞进去让下拉变空）
//   ⑦ 整条对话链路不建节点、不落运行记录
// ────────────────────────────────────────────────────────────
async function g135(browser) {
  const g = 'G135 电商一句话生成方案'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /** 表单六项的快照 —— 判据一律用"值变没变"，不看界面长什么样 */
  const form = () =>
    page.evaluate(() => ({
      usage:
        document
          .querySelector('[data-ecommerce-usage][aria-checked="true"]')
          ?.getAttribute('data-ecommerce-usage') ?? '',
      platform: document.querySelector('[data-ecommerce-platform]')?.value ?? '',
      language: document.querySelector('[data-ecommerce-language]')?.value ?? '',
      count: document.querySelector('[data-ecommerce-count]')?.value ?? '',
      ratio: document.querySelector('[data-ecommerce-ratio]')?.value ?? '',
      note: document.querySelector('[data-ecommerce-note]')?.value ?? '',
    }))

  /** 库里某张表的行数（判"有没有偷偷落库"用） */
  const dbCount = async (table) => (await sharedRows(page, table)).length

  /** 待确认卡上的行：[[标签, 值], …]（顺序就是渲染顺序） */
  const cardRows = () =>
    page.locator('[data-ecommerce-intent-row]').evaluateAll((els) =>
      els.map((e) => {
        const spans = e.querySelectorAll('span')
        return [spans[0]?.textContent?.trim() ?? '', spans[1]?.textContent?.trim() ?? '']
      }),
    )

  /** 填一句话 → 点解析 → 等"有卡片"或"有报错"（两样都不来就是红） */
  const parse = async (text) => {
    await page.locator('[data-ecommerce-intent-input]').fill(text)
    await page.locator('[data-ecommerce-intent-parse]').click()
    await page
      .waitForFunction(
        () =>
          document.querySelector('[data-ecommerce-intent-card]') ||
          document.querySelector('[data-ecommerce-intent-error]'),
        null,
        { timeout: 15000 },
      )
      .catch(() => {})
  }

  // ① 先建一个电商项目（这一步**还没配渠道**）
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(600)
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await sleep(900)
  const projectUrl = page.url()

  rec(
    g,
    '★ 左栏有「用一句话生成方案」：输入框与解析按钮都在',
    (await page.locator('[data-ecommerce-intent]').count()) === 1 &&
      (await page.locator('[data-ecommerce-intent-input]').count()) === 1 &&
      (await page.locator('[data-ecommerce-intent-parse]').count()) === 1,
  )

  /**
   * ② 没配对话模型 ⇒ 按钮是灰的 + 如实说清原因。
   *
   * 先测这条是因为：内置那三条渠道默认「未选模型」，这条路上**根本没有**
   * 能调的对话模型。按钮若照样能点，用户点下去只会拿到一句渠道错误 ——
   * 那是"装成能用"，比直接禁用糟。
   */
  /*
   * ⚠️ 先填一句话再量禁用态：输入框空着时按钮本来也是灰的（没东西可解析）。
   * 不填就量，这条会因为**另一条理由**而绿 —— 那就不是在量"缺模型"这件事了。
   */
  await page.locator('[data-ecommerce-intent-input]').fill('给我做一套详情页')
  const noteCold = (await page.locator('[data-ecommerce-intent-note]').innerText()).trim()
  rec(
    g,
    '★★ 没配对话模型时：即使写了话，按钮仍是灰的，并如实说清原因（不装成能点）',
    (await page.locator('[data-ecommerce-intent-parse]').isDisabled()) &&
      /还没有可用的对话模型/.test(noteCold),
    noteCold,
  )

  // ③ 配一条带对话模型的 mock 渠道，再回到这个项目
  await configureMockChannel(page)
  await page.goto(projectUrl, { waitUntil: 'networkidle' })
  await sleep(900)
  /* 同样先填上字：这条量的是"模型这一档不再挡路"，不是"输入框有没有内容" */
  await page.locator('[data-ecommerce-intent-input]').fill('给我做一套详情页')
  const noteWarm = (await page.locator('[data-ecommerce-intent-note]').innerText()).trim()
  const canParse = !(await page.locator('[data-ecommerce-intent-parse]').isDisabled())
  rec(
    g,
    '★★ 配好之后按钮不再被模型挡住，且写明"会用谁"解析',
    canParse && /会用 .+ 解析/.test(noteWarm),
    `${noteWarm} · 可点=${canParse}`,
  )

  const before = await form()
  const nodesBefore = await dbCount('nodes')
  const runsBefore = await dbCount('runRecords')

  // ④ 一句话 → 待确认卡片：逐条"对象 → 表单字段"
  const sentence = '给我做一套亚马逊英文详情页，4 张，3:4，突出防水材质'
  await parse(sentence)
  const card = await cardRows()
  rec(
    g,
    '★★★ 一句话解析出六项，逐条摆在待确认卡上',
    (await page.locator('[data-ecommerce-intent-card]').count()) === 1 &&
      JSON.stringify(card) ===
        JSON.stringify([
          ['用途', '详情页'],
          ['平台', 'Amazon'],
          ['文案语言', 'English'],
          ['张数', '4 张'],
          ['比例', '3:4'],
          ['补充要求', sentence],
        ]),
    card.map((r) => r.join('=')).join(' / '),
  )

  /**
   * ⑤ **确认之前表单一个字段都不许变**（这组最重要的一条）。
   *
   * 少了它，"对话直接把值写进表单"会照样绿 —— 而那正是用户不要的行为
   * （他要的是"先说清楚听懂了什么，确认了再填"）。
   */
  const mid = await form()
  rec(
    g,
    '★★★ 还没点「应用到表单」，表单六项一个都没变（草稿 ≠ 表单）',
    JSON.stringify(mid) === JSON.stringify(before),
    `${JSON.stringify(before)} → ${JSON.stringify(mid)}`,
  )

  // ⑥ 应用之后：五项真的到位，卡片自己收起
  await page.locator('[data-ecommerce-intent-apply]').click()
  await sleep(400)
  const after = await form()
  rec(
    g,
    '★★★ 点「应用到表单」后用途 / 平台 / 语言 / 张数 / 比例 / 补充要求都到位',
    after.usage === 'detail' &&
      after.platform === 'amazon' &&
      after.language === 'en' &&
      after.count === '4' &&
      after.ratio === '3:4' &&
      after.note === sentence,
    JSON.stringify(after),
  )
  rec(
    g,
    '★ 应用之后确认卡自己收起（不留一张已经生效的卡在那儿）',
    (await page.locator('[data-ecommerce-intent-card]').count()) === 0,
  )

  /**
   * ⑦ 解析不出来：如实报错，且表单仍是上一步那份（不被清掉、也不被乱填）。
   * mock 见到用户正文里的「坏解析」就回一段非 JSON 的话。
   */
  await parse('坏解析：给我做一套套图')
  const errText = (await page
    .locator('[data-ecommerce-intent-error]')
    .innerText()
    .catch(() => '')
  ).trim()
  const afterBad = await form()
  rec(
    g,
    '★★★ 模型没按契约回时：如实说"没解析出参数"，表单**一点没变**',
    (await page.locator('[data-ecommerce-intent-card]').count()) === 0 &&
      /没解析出参数/.test(errText) &&
      JSON.stringify(afterBad) === JSON.stringify(after),
    `${errText.replace(/\n/g, ' ').slice(0, 60)} · 表单=${JSON.stringify(afterBad)}`,
  )

  /**
   * ⑧ 白名单在界面上的可见证据：模型给出表单里没有的档位（2:3）⇒ **那一项直接不要**。
   *
   * 两种错误做法都排在门外：塞进表单会让比例下拉变成空白，
   * "挑一个最接近的档"则是替用户改了参数。认出来的「张数 6」照常出现。
   */
  await parse('给我做白底图，6 张，2:3')
  const partial = await cardRows()
  const labels = partial.map((r) => r[0])
  rec(
    g,
    '★★★ 认不出的档位（2:3）根本不进卡片 —— 白名单挡在解析层，不靠界面兜',
    labels.includes('张数') &&
      !labels.includes('比例') &&
      (await page.locator('[data-ecommerce-intent-error]').count()) === 0,
    partial.map((r) => r.join('=')).join(' / '),
  )

  // ⑨ 丢弃：卡片收起，表单保持原样
  await page.locator('[data-ecommerce-intent-discard]').click()
  await sleep(300)
  rec(
    g,
    '★ 点「丢弃」后卡片收起、表单仍是原来那份',
    (await page.locator('[data-ecommerce-intent-card]').count()) === 0 &&
      JSON.stringify(await form()) === JSON.stringify(after),
  )

  /**
   * ⑩ 整条对话链路**不建节点、不落运行记录**（全程没上传产品图、也没点生成）。
   * 判据读库，不看界面。
   */
  const nodesAfter = await dbCount('nodes')
  const runsAfter = await dbCount('runRecords')
  rec(
    g,
    '★★ 解析全过程不建节点、不落运行记录（对话只产草稿）',
    nodesAfter === nodesBefore && runsAfter === runsBefore,
    `节点 ${nodesBefore} → ${nodesAfter} · 运行记录 ${runsBefore} → ${runsAfter}`,
  )

  await page.screenshot({ path: `${OUT}/135-g135-ecommerce-intent.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G136 电商分镜扩写（对账 #406，用户 2026-10-10 #10 问的"理解需求"那一半）：
//   ① 点生成**之前**就说清"这一趟会多花一次对话额度"（不许悄悄多花）
//   ② 走通"模型现写分镜"：库里那几张的提示词是**模型给的那几条**、逐张不同
//   ③ **回落路径**：分镜那条路打不通 ⇒ 照样出 N 张不同的图 + 界面如实说回落了、为什么
//   ④ 没写要求 / 白底图：确认卡**一个字都不承诺**（条件与真去调用是同一个纯函数）
// ────────────────────────────────────────────────────────────
async function g136(browser) {
  const g = 'G136 电商分镜扩写'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /** 库里所有带"这一张只做"的提示词（= 逐张分镜拼出来的那种） */
  const shotPromptsInDb = async () => {
    const rows = await sharedRows(page, 'nodes')
      return rows
        .filter((row) => typeof row?.data?.prompt === 'string' && row.data.prompt.includes('这一张只做'))
        .map((row) => row.data.prompt)
  }

  const fillForm = async ({ usage, count, note }) => {
    if (usage) {
      await page.locator(`[data-ecommerce-usage="${usage}"]`).click()
      /* 换用途会把张数带回该用途的默认值（useEffect）—— 等它落定再改，别跟它抢 */
      await sleep(300)
    }
    if (count !== undefined) await page.locator('[data-ecommerce-count]').fill(String(count))
    await page.locator('[data-ecommerce-note]').fill(note ?? '')
    await sleep(200)
  }

  await configureMockChannel(page)
  await sleep(600)
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(600)
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await sleep(900)
  await page.locator('[data-ecommerce-product-input]').setInputFiles({
    name: 'product.png',
    mimeType: 'image/png',
    buffer: solidPngBuffer(64, 64, [30, 120, 200]),
  })
  await sleep(1500)

  // ① 详情页 4 张 + 写了要求 ⇒ 确认卡上**先**说清会多花一次对话额度
  await fillForm({ usage: 'detail', count: 4, note: '突出防水材质' })
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(400)
  const hintKind = await page
    .locator('[data-ecommerce-confirm-shots]')
    .getAttribute('data-ecommerce-confirm-shots')
    .catch(() => null)
  const hintText = (
    await page
      .locator('[data-ecommerce-confirm-shots]')
      .innerText()
      .catch(() => '')
  ).trim()
  rec(
    g,
    '★★★ 点生成之前就说清"这一次会多花一次对话额度"（不悄悄多花）',
    hintKind === 'model' && /多花一次对话额度/.test(hintText),
    hintText.replace(/\n/g, ' ').slice(0, 96),
  )

  // ② 确认 → 真的走"模型现写分镜"那条路
  await page.locator('[data-ecommerce-confirm-ok]').click()
  const done1 = await page
    .waitForFunction(
      () => document.querySelectorAll('[data-ecommerce-result][data-status="done"]').length >= 4,
      null,
      { timeout: 30000 },
    )
    .then(() => true)
    .catch(() => false)
  const note1 = (
    await page
      .locator('[data-ecommerce-shot-plan]')
      .innerText()
      .catch(() => '')
  ).trim()
  const prompts1 = await shotPromptsInDb()
  rec(
    g,
    '★★★ 模型现写的分镜真的落到这 4 张上（四条各不相同，且是模型给的那几条）',
    done1 &&
      prompts1.length === 4 &&
      new Set(prompts1).size === 4 &&
      prompts1.every((p) => p.includes('模型第')) &&
      prompts1.some((p) => p.includes('突出防水材质')),
    `出图=${done1} 条数=${prompts1.length} 唯一=${new Set(prompts1).size}`,
  )
  rec(
    g,
    '★★ 跑完如实回报这一批分镜的来源（而不是默默用了哪条路）',
    /按你的要求现写/.test(note1),
    note1,
  )

  /**
   * ③ **回落路径**：mock 见到用户要求里的「坏分镜」就回一段非 JSON。
   *
   * 这条是 #406 最重要的一条 —— 分镜失败**绝不能**让用户出不了图。
   * 判据分两半：界面如实说回落了（含原因），库里那 3 条仍然**逐张不同**且是默认脚本。
   */
  await fillForm({ usage: 'detail', count: 3, note: '坏分镜：随便写点要求' })
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(400)
  await page.locator('[data-ecommerce-confirm-ok]').click()
  const fellBack = await page
    .waitForFunction(
      () => {
        const el = document.querySelector('[data-ecommerce-shot-plan]')
        return !!el && el.textContent.includes('默认镜头脚本')
      },
      null,
      { timeout: 30000 },
    )
    .then(() => true)
    .catch(() => false)
  const note2 = (
    await page
      .locator('[data-ecommerce-shot-plan]')
      .innerText()
      .catch(() => '')
  ).trim()
  const done2 = await page
    .waitForFunction(
      /*
       * ⚠️ 必须同时钉住**这一批正好 3 格**：只等"≥3 张已完成"的话，
       * 上一批（4 格）还挂在结果区时这条会**立刻为真** ——
       * 实测：把回落摘掉（分镜失败就不出图）时，`出图=true` 照样绿，
       * 真正红的只有后面那句"条数=0"。一个判据被上一批满足，就不是在量这一批。
       */
      () =>
        document.querySelectorAll('[data-ecommerce-result]').length === 3 &&
        document.querySelectorAll('[data-ecommerce-result][data-status="done"]').length === 3,
      null,
      { timeout: 30000 },
    )
    .then(() => true)
    .catch(() => false)
  const fallbackPrompts = (await shotPromptsInDb()).filter((p) => !p.includes('模型第'))
  rec(
    g,
    '★★★ 分镜请求打不通 ⇒ 照样出 3 张**逐张不同**的图（回落默认脚本，不耽误出图）',
    fellBack &&
      done2 &&
      fallbackPrompts.length === 3 &&
      new Set(fallbackPrompts).size === 3 &&
      fallbackPrompts.some((p) => p.includes('首图：全貌 + 卖点主张')),
    `回落=${fellBack} 出图=${done2} 条数=${fallbackPrompts.length} 唯一=${new Set(fallbackPrompts).size}`,
  )
  rec(
    g,
    '★★ 回落时如实说清**为什么**（不是含糊的"用了默认脚本"）',
    /默认镜头脚本：/.test(note2) && /没解析出分镜/.test(note2),
    note2.replace(/\n/g, ' ').slice(0, 96),
  )

  /**
   * ④ 两处"不承诺"：没写要求、白底图 —— 确认卡上不该出现那一行。
   *
   * 判据就是"这行不存在"：承诺了却没做 / 没打算做却先说会花钱，两种都不行。
   */
  await fillForm({ usage: 'detail', count: 4, note: '' })
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(400)
  const noNoteHint = (await page.locator('[data-ecommerce-confirm-shots]').count()) === 0
  await page.locator('[data-ecommerce-confirm-cancel]').click()
  await sleep(250)
  rec(
    g,
    '★★ 没写补充要求时不承诺多花额度（条件与真去调用是同一个纯函数）',
    noNoteHint,
  )

  await fillForm({ usage: 'white-bg', count: 3, note: '也要突出防水材质' })
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(400)
  const whiteBgHint = (await page.locator('[data-ecommerce-confirm-shots]').count()) === 0
  await page.locator('[data-ecommerce-confirm-cancel]').click()
  await sleep(250)
  rec(g, '★★ 白底图是抽卡语义：既不问模型、也不承诺多花额度', whiteBgHint)

  await page.screenshot({ path: `${OUT}/136-g136-ecommerce-shots.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G137 电商「先出方案再出图」（对账 #423，#380b 会话壳里的第一件正事）：
//   ① 没配对话模型 ⇒ 这块**根本不出现**（没有模型就出不了方案，不摆一个点了没用的按钮）
//   ② 先出一份方案 ⇒ N 行摆出来，且**一张图都没建**（方案是草稿，不是产物）
//   ③ 重新生成方案 ⇒ 还能再要一份（界面上写明这又是一次付费调用）
//   ④ 确认卡：这次说的是「用你刚确认的那份方案 —— 不再多花对话额度」
//   ⑤ 出图：库里那 N 条提示词**就是方案里那几条**（不是默认脚本、也不是又现编的）
//   ⑥ 改表单 ⇒ 那份方案**当场作废**（明说 + 确认卡退回"会多花一次额度"）
// ────────────────────────────────────────────────────────────
async function g137(browser) {
  const g = 'G137 电商先出方案再出图'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /** 库里所有带"这一张只做"的提示词（= 真去出图了才会有） */
  const shotPromptsInDb = async () => {
    const rows = await sharedRows(page, 'nodes')
      return rows
        .filter((row) => typeof row?.data?.prompt === 'string' && row.data.prompt.includes('这一张只做'))
        .map((row) => row.data.prompt)
  }

  const planRows = () =>
    page.locator('[data-ecommerce-shot-plan-row]').evaluateAll((els) =>
      els.map((e) =>
        Array.from(e.querySelectorAll('input'))
          .map((i) => i.value.replace(/\s+/g, ' ').trim())
          .filter(Boolean)
          .join(' —— '),
      ),
    )

  const fillForm = async ({ usage, count, note }) => {
    if (usage) {
      await page.locator(`[data-ecommerce-usage="${usage}"]`).click()
      await sleep(300)
    }
    if (count !== undefined) await page.locator('[data-ecommerce-count]').fill(String(count))
    await page.locator('[data-ecommerce-note]').fill(note ?? '')
    await sleep(200)
  }

  const NOTE = '突出防水材质'
  const OUT_NOTE = '换成强调轻便'
  const EDIT_BRIEF = '第 1 张改成俯拍特写，突出边缘轮廓'

  // ① 先建项目（**还没配渠道**）：条件齐了也不该出现"设计方案"这块
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(600)
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await sleep(900)
  await fillForm({ usage: 'detail', count: 4, note: NOTE })
  rec(
    g,
    '★★ 没配对话模型时"设计方案"这块**不出现**（不摆一个点了没用的按钮）',
    (await page.locator('[data-ecommerce-shot-plan-block]').count()) === 0,
  )

  // ② 配好 mock 渠道（它带对话模型）再回来
  const projectUrl = page.url()
  await configureMockChannel(page)
  await page.goto(projectUrl, { waitUntil: 'networkidle' })
  await sleep(900)
  /*
   * ⚠️ 产品图**必须在上传后不整页跳转**：它是 `EcommerceStudio` 的组件内 state，
   * 刷新/跳转一次就没了（而素材字节与节点都落在库里，看着像"明明传过"）。
   * 第一版把上传放在配渠道之前 ⇒ 跳转回来产品图已丢，「开始生成」被
   * "先上传一张产品图"挡住，确认卡压根没弹出来（组内异常超时）。
   */
  await page.locator('[data-ecommerce-product-input]').setInputFiles({
    name: 'product.png',
    mimeType: 'image/png',
    buffer: solidPngBuffer(64, 64, [200, 120, 60]),
  })
  await sleep(1500)
  await fillForm({ usage: 'detail', count: 4, note: NOTE })
  rec(
    g,
    '★★ 配好之后这块出现（条件与"真去问模型"是同一个纯函数）',
    (await page.locator('[data-ecommerce-shot-plan-block]').count()) === 1 &&
      (await page.locator('[data-ecommerce-shot-plan-make]').count()) === 1,
  )

  /**
   * ③ 先出一份方案：N 行摆出来，且**一张图都没建**。
   *
   * 这一条是整组的根：方案是**草稿**，不是产物 —— 没点生成之前，
   * 库里一条"这一张只做"都不该有。
   */
  await page.locator('[data-ecommerce-shot-plan-make]').click()
  const planShown = await page
    .locator('[data-ecommerce-shot-plan-card]')
    .waitFor({ state: 'visible', timeout: 20000 })
    .then(() => true)
    .catch(() => false)
  const rows1 = await planRows()
  const dbAfterPlan = await shotPromptsInDb()
  rec(
    g,
    '★★★ 方案先摆出来：4 行、每行带那句要求，且**一张图都没建**',
    planShown &&
      rows1.length === 4 &&
      rows1.every((r) => r.includes(NOTE)) &&
      dbAfterPlan.length === 0,
    `行数=${rows1.length} 库里分镜=${dbAfterPlan.length} · ${rows1[0]?.slice(0, 46) ?? ''}`,
  )

  // ④ 重新生成方案：还能再要一份（界面上写明这又是一次付费调用），仍然不出图
  await page.locator('[data-ecommerce-shot-plan-make]').click()
  await sleep(1200)
  const rows2 = await planRows()
  rec(
    g,
    '★★ 「重新生成方案」能再要一份，且仍然一张图都没建',
    rows2.length === 4 && (await shotPromptsInDb()).length === 0,
    `行数=${rows2.length}`,
  )

  // ④b 逐行改方案：改第 1 张的要点，草稿当场变；出图时必须用改过的那条
  await page.locator('[data-ecommerce-shot-plan-brief]').first().fill(EDIT_BRIEF)
  await sleep(250)
  const rows3 = await planRows()
  rec(
    g,
    '★★ 方案里每一张的标题与要点可以直接改，改的是草稿不是产物',
    rows3.length === 4 && rows3[0].includes(EDIT_BRIEF) && (await shotPromptsInDb()).length === 0,
    `行数=${rows3.length} · ${rows3[0]?.slice(0, 56) ?? ''}`,
  )

  // ⑤ 确认卡这时候不该再说"会多花额度"，而应该说"用你刚确认的那份"
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(400)
  const confirmKind = await page
    .locator('[data-ecommerce-confirm-shots]')
    .getAttribute('data-ecommerce-confirm-shots')
    .catch(() => null)
  const confirmText = (
    await page
      .locator('[data-ecommerce-confirm-shots]')
      .innerText()
      .catch(() => '')
  ).trim()
  rec(
    g,
    '★★★ 有了确认过的方案，确认卡说的是"用你刚确认的那份 —— 不再多花对话额度"',
    confirmKind === 'confirmed' && /不再多花对话额度/.test(confirmText),
    confirmText.replace(/\n/g, ' ').slice(0, 80),
  )

  // ⑥ 出图：库里那 4 条就是方案里那几条
  await page.locator('[data-ecommerce-confirm-ok]').click()
  const done = await page
    .waitForFunction(
      () =>
        document.querySelectorAll('[data-ecommerce-result]').length === 4 &&
        document.querySelectorAll('[data-ecommerce-result][data-status="done"]').length === 4,
      null,
      { timeout: 30000 },
    )
    .then(() => true)
    .catch(() => false)
  const prompts = await shotPromptsInDb()
  const note1 = (
    await page
      .locator('[data-ecommerce-shot-plan]')
      .innerText()
      .catch(() => '')
  ).trim()
  rec(
    g,
    '★★★ 出图用的就是方案里那几条（四条不同 + 都带那句要求）',
    done &&
      prompts.length === 4 &&
      new Set(prompts).size === 4 &&
      prompts.every((p) => p.includes(NOTE)),
    `出图=${done} 条数=${prompts.length} 唯一=${new Set(prompts).size}`,
  )
  const editedCount = prompts.filter((p) => p.includes(EDIT_BRIEF)).length
  rec(
    g,
    '★★★ 改过的第 1 行真的进请求：只有那一张带编辑后的要点',
    editedCount === 1,
    `带编辑要点的张数=${editedCount}`,
  )
  rec(g, '★★ 跑完如实说这批用的是"你确认过的那份方案"', /确认的那份方案/.test(note1), note1)

  /**
   * ⑦ 改表单 ⇒ 那份方案**当场作废**。
   *
   * 方案是对着旧参数写的（张数 / 用途 / 平台 / 语言 / 比例 / 那句要求里的任何一项变了都算）。
   * 判据两条：界面上明说作废、确认卡退回"会多花一次额度"。
   */
  await page.locator('[data-ecommerce-note]').fill(OUT_NOTE)
  await sleep(300)
  const staleShown = (await page.locator('[data-ecommerce-shot-plan-stale]').count()) === 1
  const cardGone = (await page.locator('[data-ecommerce-shot-plan-card]').count()) === 0
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(400)
  const confirmKind2 = await page
    .locator('[data-ecommerce-confirm-shots]')
    .getAttribute('data-ecommerce-confirm-shots')
    .catch(() => null)
  await page.locator('[data-ecommerce-confirm-cancel]').click()
  await sleep(250)
  rec(
    g,
    '★★★ 改了表单，那份方案当场作废：界面明说 + 确认卡退回"会多花一次额度"',
    staleShown && cardGone && confirmKind2 === 'model',
    `作废提示=${staleShown} 卡片收起=${cardGone} 确认卡=${confirmKind2}`,
  )

  // ⑧ 改回去 ⇒ 方案又作数（键相等即有效，不是"一改就永久扔掉"）
  await page.locator('[data-ecommerce-note]').fill(NOTE)
  await sleep(300)
  rec(
    g,
    '★★ 把表单改回去，那份方案又作数（作废看的是键，不是"改过就拉黑"）',
    (await page.locator('[data-ecommerce-shot-plan-card]').count()) === 1 &&
      (await page.locator('[data-ecommerce-shot-plan-stale]').count()) === 0,
  )

  // ⑨ 丢掉方案 ⇒ 卡片收起，出图时不带方案（确认卡退回 model）
  await page.locator('[data-ecommerce-shot-plan-discard]').click()
  await sleep(300)
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(400)
  const confirmKind3 = await page
    .locator('[data-ecommerce-confirm-shots]')
    .getAttribute('data-ecommerce-confirm-shots')
    .catch(() => null)
  await page.locator('[data-ecommerce-confirm-cancel]').click()
  rec(
    g,
    '★ 点「丢掉方案」后卡片收起，出图时不再带方案',
    (await page.locator('[data-ecommerce-shot-plan-card]').count()) === 0 && confirmKind3 === 'model',
    `确认卡=${confirmKind3}`,
  )

  await page.screenshot({ path: `${OUT}/137-g137-shot-plan.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G139 电商长图编排（对账 #426，长图"编辑态"里不需要新模型能力的那一半）：
//   ① 编排区列出每一段的**真实起点 y**（就是拼合用的那个数）
//   ② 移出一段 ⇒ 画布**真的变矮**、段数变少、"没进长图"里能加回来
//   ③ 导出的文件名跟着编排走（不是"界面变了、导出还是老样子"）
//   ④ 加回来按自然位置落位（回到原来的第几段）
//   ⑤ 上下移真的换顺序（读的是行上的 id，不是文字）
//   ⑥ 恢复默认 / 关掉再开 ⇒ 回到默认顺序（纯 UI 态，如实不假装记住）
// ────────────────────────────────────────────────────────────
async function g139(browser) {
  const g = 'G139 电商长图编排'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /** 编排列表：顺序 + 每一段在长图里的真实起点 y */
  const rows = () =>
    page.locator('[data-ecommerce-longimage-row]').evaluateAll((els) =>
      els.map((e) => ({
        id: e.getAttribute('data-ecommerce-longimage-row') ?? '',
        y: Number(e.getAttribute('data-ecommerce-longimage-row-y') ?? '-1'),
      })),
    )
  const canvasBox = () =>
    page.evaluate(() => {
      const c = document.querySelector('[data-ecommerce-longimage-canvas]')
      return c ? { w: c.width, h: c.height } : null
    })

  await configureMockChannel(page, { isolate: true })
  await sleep(500)

  // 准备一批：详情页 3 张 3:4 ⇒ 每张 2560 高、总高 7680（与 G134 同一套数）
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(400)
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await page.waitForSelector('[data-ecommerce-form]', { timeout: 8000 })
  await page.locator('[data-ecommerce-product-input]').setInputFiles({
    name: 'product.png',
    mimeType: 'image/png',
    buffer: solidPngBuffer(64, 64, [12, 200, 90]),
  })
  await sleep(1200)
  await page.locator('[data-ecommerce-usage="detail"]').click()
  await sleep(250)
  await page.locator('[data-ecommerce-count]').fill('3')
  await page.locator('[data-ecommerce-ratio]').selectOption('3:4')
  await sleep(250)
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(400)
  await page.locator('[data-ecommerce-confirm-ok]').click()
  const done = await page
    .waitForFunction(
      () => document.querySelectorAll('[data-ecommerce-result][data-status="done"]').length >= 3,
      null,
      { timeout: 60000 },
    )
    .then(() => true)
    .catch(() => false)
  rec(g, '★ 详情页 3 张都出完了（编排的前提）', done, `done=${done}`)

  await page.locator('[data-ecommerce-longimage-open]').click()
  await page
    .locator('[data-ecommerce-longimage][data-ready="true"]')
    .waitFor({ state: 'visible', timeout: 30000 })
    .catch(() => {})

  /**
   * **编排区在预览上方、且打开面板就看得见**（布局判据，不靠肉眼）。
   *
   * 第一版把编排排在预览**下面**：预览是一张几千像素高的长条（自己还滚），
   * 编排就被顶到折叠线以下 —— 截图里那一整块全在屏幕外，用户根本不知道有这个功能。
   * 判据三条：编排在预览之上、编排顶不低于可视区顶、编排底不超出可视区底。
   */
  const layout = await page.evaluate(() => {
    const box = (sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { top: Math.round(r.top), bottom: Math.round(r.bottom) }
    }
    return {
      arrange: box('[data-ecommerce-longimage-arrange]'),
      canvas: box('[data-ecommerce-longimage-canvas]'),
      stage: box('[data-ecommerce-results]'),
    }
  })
  rec(
    g,
    '★★ 编排区在预览**上方**、且一打开面板就在可视区里（不被长条预览顶到折叠线以下）',
    !!layout.arrange &&
      !!layout.canvas &&
      !!layout.stage &&
      layout.arrange.bottom <= layout.canvas.top &&
      layout.arrange.top >= layout.stage.top &&
      layout.arrange.bottom <= layout.stage.bottom,
    `编排=${layout.arrange?.top}..${layout.arrange?.bottom} 预览顶=${layout.canvas?.top} 可视底=${layout.stage?.bottom}`,
  )

  // ① 编排区：三段，起点分别是 0 / 2560 / 5120
  const base = await rows()
  const baseIds = base.map((r) => r.id)
  rec(
    g,
    '★★ 编排区列出每一段，且写的是**真实起点**（0 / 2560 / 5120，首尾相接）',
    base.length === 3 &&
      base[0]?.y === 0 &&
      base[1]?.y === 2560 &&
      base[2]?.y === 5120 &&
      new Set(baseIds).size === 3,
    base.map((r) => `${r.id.slice(-6)}@${r.y}`).join(' / '),
  )

  // ② 移出第 2 段 ⇒ 画布真的变矮（所见即所得），并出现"没进长图"
  await page.locator(`[data-ecommerce-longimage-out="${baseIds[1]}"]`).click()
  await sleep(1200)
  const afterOut = await rows()
  const boxOut = await canvasBox()
  rec(
    g,
    '★★★ 移出一段：列表少一行、**画布真的变矮**（7680 → 5120），不是只改了个数字',
    afterOut.length === 2 &&
      afterOut[0]?.id === baseIds[0] &&
      afterOut[1]?.id === baseIds[2] &&
      boxOut?.w === 1920 &&
      boxOut?.h === 5120,
    `行=${afterOut.length} canvas=${JSON.stringify(boxOut)}`,
  )
  rec(
    g,
    '★★ 移出的那段出现在"没进长图"里，且能加回来',
    (await page.locator('[data-ecommerce-longimage-excluded]').getAttribute('data-ecommerce-longimage-excluded')) === '1' &&
      (await page.locator(`[data-ecommerce-longimage-in="${baseIds[1]}"]`).count()) === 1,
  )

  // ③ 导出：文件名跟着编排走（否则就是"界面变了、导出还是老样子"）
  const dl = page.waitForEvent('download', { timeout: 15000 })
  await page.locator('[data-ecommerce-longimage-download]').click()
  const download = await dl.catch(() => null)
  rec(
    g,
    '★★★ 导出的文件是**编排后的那一条**：长图-1920x5120.png',
    download?.suggestedFilename() === '长图-1920x5120.png',
    `文件=${download ? download.suggestedFilename() : '无'}`,
  )

  // ④ 加回来：回到原来的第 2 段（按自然位置落位，不是接到末尾）
  await page.locator(`[data-ecommerce-longimage-in="${baseIds[1]}"]`).click()
  await sleep(1200)
  const back = await rows()
  rec(
    g,
    '★★★ 加回来落在**原来那一段的位置**（不是一律接到末尾）',
    JSON.stringify(back.map((r) => r.id)) === JSON.stringify(baseIds) &&
      JSON.stringify(back.map((r) => r.y)) === JSON.stringify([0, 2560, 5120]),
    back.map((r) => `${r.id.slice(-6)}@${r.y}`).join(' / '),
  )

  // ⑤ 下移第 1 段 ⇒ 顺序真的换了（读行上的 id）
  await page.locator(`[data-ecommerce-longimage-down="${baseIds[0]}"]`).click()
  await sleep(1200)
  const swapped = await rows()
  rec(
    g,
    '★★★ 下移第 1 段：顺序变成 第2 / 第1 / 第3（读的是行上的 id，不是文字）',
    JSON.stringify(swapped.map((r) => r.id)) ===
      JSON.stringify([baseIds[1], baseIds[0], baseIds[2]]),
    swapped.map((r) => r.id.slice(-6)).join(' / '),
  )

  // ⑥ 恢复默认：回到自然序，按钮自己也收起来
  await page.locator('[data-ecommerce-longimage-reset]').click()
  await sleep(500)
  const reset = await rows()
  rec(
    g,
    '★★ 点「恢复默认」回到自然序（改动过才显示这个按钮，回去了就收起）',
    JSON.stringify(reset.map((r) => r.id)) === JSON.stringify(baseIds) &&
      (await page.locator('[data-ecommerce-longimage-reset]').count()) === 0,
    reset.map((r) => r.id.slice(-6)).join(' / '),
  )

  // ⑦ 纯 UI 态：编排出去了、关掉再开就回到默认（如实，不假装记住了）
  await page.locator(`[data-ecommerce-longimage-out="${baseIds[2]}"]`).click()
  await sleep(400)
  await page.locator('[data-ecommerce-longimage-close]').click()
  await sleep(250)
  await page.locator('[data-ecommerce-longimage-open]').click()
  await page
    .locator('[data-ecommerce-longimage][data-ready="true"]')
    .waitFor({ state: 'visible', timeout: 30000 })
    .catch(() => {})
  const reopened = await rows()
  rec(
    g,
    '★★ 关掉再开 ⇒ 编排回到默认（它是纯 UI 态，不落库、也不假装记得）',
    reopened.length === 3 && JSON.stringify(reopened.map((r) => r.id)) === JSON.stringify(baseIds),
    reopened.map((r) => r.id.slice(-6)).join(' / '),
  )

  const editId = reopened[0]?.id ?? ''
  await page.locator(`[data-ecommerce-longimage-edit="${editId}"]`).click()
  await page
    .locator(`[data-ecommerce-longimage-edit-menu="${editId}"]`)
    .waitFor({ state: 'visible', timeout: 10000 })
  const editActions = await page
    .locator(`[data-ecommerce-longimage-edit-menu="${editId}"] button`)
    .count()
  const aiEditVisible =
    (await page.locator(`[data-ecommerce-longimage-ai-edit="${editId}"]`).count()) === 1
  const aiUpscaleVisible =
    (await page.locator(`[data-ecommerce-longimage-upscale="${editId}"]`).count()) === 1
  const editMenuText = await page
    .locator(`[data-ecommerce-longimage-edit-menu="${editId}"]`)
    .innerText()
  rec(
    g,
    '★★ 长图段内只保留电商自己的 AI 编辑 / AI 超清，不再跳无限画布',
    editActions === 2 &&
      aiEditVisible &&
      aiUpscaleVisible &&
      !editMenuText.includes('画布'),
    `入口 ${editActions} 个 / AI 编辑=${aiEditVisible} / AI 超清=${aiUpscaleVisible} / ${editMenuText.replace(/\n/g, ' | ')}`,
  )
  await page.screenshot({ path: `${OUT}/139-g139-long-image-edit-menu.png` })

  await page.locator(`[data-ecommerce-longimage-ai-edit="${editId}"]`).click()
  const aiEditOpened = await page
    .locator('[data-ecommerce-edit-dialog]')
    .waitFor({ state: 'visible', timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '★★ 长图段内「AI 编辑」复用结果卡弹窗，不另开一套请求状态', aiEditOpened)
  await page.locator('[data-ecommerce-edit-cancel]').click()
  await page
    .locator('[data-ecommerce-edit-dialog]')
    .waitFor({ state: 'hidden', timeout: 10000 })
    .catch(() => {})

  await page.locator(`[data-ecommerce-longimage-upscale="${editId}"]`).click()
  const aiUpscaleOpened = await page
    .locator('[data-ecommerce-upscale-dialog]')
    .waitFor({ state: 'visible', timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  const aiUpscaleCount = aiUpscaleOpened
    ? (await page.locator('[data-ecommerce-upscale-count]').innerText()).trim()
    : ''
  rec(
    g,
    '★★ 长图段内「AI 超清」复用结果卡弹窗，并且只处理当前这一段',
    aiUpscaleOpened && aiUpscaleCount.includes('1 张'),
    `弹窗=${aiUpscaleOpened} 数量=${aiUpscaleCount || '无'}`,
  )
  await page.locator('[data-ecommerce-upscale-cancel]').click()
  await page
    .locator('[data-ecommerce-upscale-dialog]')
    .waitFor({ state: 'hidden', timeout: 10000 })
    .catch(() => {})

  rec(
    g,
    '★★ 长图里不存在任何跨工作台跳转，页面仍停在电商工作台',
    !/\/canvas\//.test(new URL(page.url()).pathname) &&
      (await page.locator('[data-ecommerce-longimage-crop]').count()) === 0,
    page.url(),
  )
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G140 电商拖放上传（对账 #427）：
//   ① 拖着图悬在产品图那一块 ⇒ 整块亮起**虚线**（"松手会落这儿"），但还**没**收进来
//   ② 松手 ⇒ 真落库、预览能解码（与点选走同一条 onPick）
//   ③ 参考图：一次拖 3 张、只剩 2 个位 ⇒ 只收 2 张（上限 4），已有的不被挤掉
//   ④ 拖一个 .txt ⇒ 如实报错，且**导入前就挡住**（不留破图预览）
// ────────────────────────────────────────────────────────────
async function g140(browser) {
  const g = 'G140 电商拖放上传'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /**
   * 往某个元素上真拖一份文件。
   *
   * ⚠️ Playwright 没法把 `FileList` 序列化进 `dispatchEvent`，只能**自己造一个
   * `DataTransfer`** 再派 `dragover` / `drop` —— 这也是唯一能真验到
   * `dataTransfer.files` 那条路的办法（`.setInputFiles` 走的是 input，不是拖放）。
   */
  const dropOn = async (selector, files) => {
    const dt = await page.evaluateHandle(({ files }) => {
      const toBytes = (b64) => {
        const raw = atob(b64)
        const out = new Uint8Array(raw.length)
        for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i)
        return out
      }
      const data = new DataTransfer()
      for (const f of files) data.items.add(new File([toBytes(f.b64)], f.name, { type: f.type }))
      return data
    }, { files })
    await page.locator(selector).dispatchEvent('dragover', { dataTransfer: dt })
    await sleep(220)
    /* ⚠️ 悬停态只能在 **dragover 与 drop 之间**量：drop 之后描边就撤了 */
    const hot = await page
      .locator('[data-ecommerce-product-drop="true"], [data-ecommerce-reference-drop="true"]')
      .count()
    const outline = await page
      .locator(selector)
      .evaluate((el) => getComputedStyle(el).outlineStyle)
      .catch(() => '')
    await page.locator(selector).dispatchEvent('drop', { dataTransfer: dt })
    await dt.dispose()
    return { hot, outline }
  }

  const png = (color) => ({ b64: solidPngBuffer(64, 64, color).toString('base64'), type: 'image/png' })

  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(500)
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await page.waitForSelector('[data-ecommerce-form]', { timeout: 8000 })
  await sleep(500)

  // ① 拖着悬停：整块亮起来（虚线描边）
  const hover = await dropOn('[data-ecommerce-product-drop]', [
    { ...png([30, 140, 220]), name: 'hover-only.png' },
  ])
  rec(
    g,
    '★★ 拖着图悬在产品图那一块：整块亮起**虚线**（告诉用户"松手会落这儿"）',
    hover.hot === 1 && hover.outline === 'dashed',
    `hot=${hover.hot} outline=${hover.outline}`,
  )

  // ② 松手之后：真落库 + 预览能解码
  await sleep(1500)
  const productOk = await page
    .locator('[data-ecommerce-product-preview] img')
    .first()
    .evaluate((el) => el.naturalWidth > 0)
    .catch(() => false)
  const outlineAfter = await page
    .locator('[data-ecommerce-product-drop]')
    .evaluate((el) => getComputedStyle(el).outlineStyle)
  rec(
    g,
    '★★★ 松手之后真收进来了：预览能解码（走的是**拖放那条路**，不是点选）',
    productOk && outlineAfter === 'none',
    `解码=${productOk} 描边=${outlineAfter}`,
  )

  // ③ 参考图：先拖 2 张，再拖 3 张 —— 上限 4，多的不收
  await dropOn('[data-ecommerce-reference-drop]', [
    { ...png([220, 80, 80]), name: 'ref-1.png' },
    { ...png([80, 220, 120]), name: 'ref-2.png' },
  ])
  await sleep(1600)
  const twoRefs = await page.locator('[data-ecommerce-reference-preview]').count()
  await dropOn('[data-ecommerce-reference-drop]', [
    { ...png([10, 10, 10]), name: 'ref-3.png' },
    { ...png([20, 20, 20]), name: 'ref-4.png' },
    { ...png([30, 30, 30]), name: 'ref-5.png' },
  ])
  await sleep(2000)
  const fourRefs = await page.locator('[data-ecommerce-reference-preview]').count()
  rec(
    g,
    '★★★ 参考图一次拖 3 张、只剩 2 个位 ⇒ 只收 2 张（上限 4），已有的不被挤掉',
    twoRefs === 2 && fourRefs === 4,
    `先 2 张=${twoRefs} 再加 3 张后=${fourRefs}`,
  )

  /**
   * ④ 拖一个 .txt：如实报错，且**导入前就挡住**。
   *
   * ⚠️ 要往**产品图**那块拖，不能往参考图那块：参考图此刻已经满 4 张，
   * `.txt` 会被"没位置"挡下 —— 那样这条断言就有**两个可能的原因**，
   * 红的绿的都说明不了类型那道门到底在不在（第一版就是这么写错的）。
   * 产品图那块没有数量限制，唯一的可能原因就只剩"类型不对"。
   *
   * 判据两半：① 如实报错；② **产品图还是原来那张**（真图能解码）——
   * 少了类型门的话，这个 .txt 会顶掉产品图，预览变成破图（naturalWidth = 0）。
   */
  await dropOn('[data-ecommerce-product-drop]', [
    { b64: Buffer.from('not an image').toString('base64'), type: 'text/plain', name: 'note.txt' },
  ])
  await sleep(900)
  const errText = (
    await page
      .locator('[data-ecommerce-error]')
      .innerText()
      .catch(() => '')
  ).trim()
  const productStillReal = await page
    .locator('[data-ecommerce-product-preview] img')
    .first()
    .evaluate((el) => el.naturalWidth > 0)
    .catch(() => false)
  rec(
    g,
    '★★★ 拖一个 .txt 到产品图那一块：如实说没收下，且**产品图仍是原来那张真图**',
    /没能读进来/.test(errText) && productStillReal,
    `${errText.slice(0, 40)} · 产品图仍能解码=${productStillReal}`,
  )

  await page.screenshot({ path: `${OUT}/140-g140-ecommerce-drop.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G147 电商「历史方案」（对账 #433；#380b 会话壳件的第一块）：
//   以前那条"一句话 → 方案"只活在组件状态里 —— 刷新、切走就没了。
//   ① 解析成功就留一条（标题 = 那句话），**真落库**
//   ② 刷新之后还在；点一条把那张确认卡放回来，且**表单一个字段都不动**（草稿 ≠ 表单）
//   ③ 能删（历史只留最近几条，不想留的自己清）
// ────────────────────────────────────────────────────────────
async function g147(browser) {
  const g = 'G147 电商历史方案'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  /** 待确认卡上的行：[[标签, 值], …]（顺序就是渲染顺序）—— 与 G135 同一套读法 */
  const cardRows = () =>
    page.locator('[data-ecommerce-intent-row]').evaluateAll((els) =>
      els.map((e) => {
        const spans = e.querySelectorAll('span')
        return [spans[0]?.textContent?.trim() ?? '', spans[1]?.textContent?.trim() ?? '']
      }),
    )

  /** 库里的方案会话（按 title 认领，不按下标） */
  const planRows = async () => {
    const rows = await sharedRows(page, 'agentSessions')
    return rows.map((row) => ({ id: row.id, title: row.title ?? '', messages: row.messages ?? [] }))
  }

  const sentence = '给我做一套亚马逊英文详情页，4 张，3:4，突出防水材质'

  /* 渠道先配好（`configureMockChannel` 会整页跳去设置页，放在建项目之前） */
  await configureMockChannel(page, { isolate: true })
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'domcontentloaded' })
  await page.locator('[data-ecommerce-create]').waitFor({
    state: 'visible',
    timeout: 20_000,
  })
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await page.locator('[data-ecommerce-form]').waitFor({ state: 'visible', timeout: 20_000 })
  const projectUrl = page.url()

  rec(
    g,
    '★ 左栏有「最近的方案」，一开始是空的（还没解析过）',
    (await page.locator('[data-ecommerce-plan-history]').count()) === 1 &&
      (await page.locator('[data-ecommerce-plan-empty]').count()) === 1,
  )

  // ① 解析一句话 ⇒ 留一条
  await page.locator('[data-ecommerce-intent-input]').fill(sentence)
  await page.locator('[data-ecommerce-intent-parse]').click()
  await page
    .waitForFunction(
      () =>
        document.querySelector('[data-ecommerce-intent-card]') ||
        document.querySelector('[data-ecommerce-intent-error]'),
      null,
      { timeout: 15000 },
    )
    .catch(() => {})
  const beforeRows = await cardRows()
  let plans = 0
  for (let i = 0; i < 40; i += 1) {
    plans = await page.locator('[data-ecommerce-plan]').count()
    if (plans > 0) break
    await sleep(250)
  }
  /* ⚠️ 标题先**判有没有**再读：列表空时直接 `innerText()` 会等 30 秒再抛，
     整组会以"组内异常"结束 —— 那样红是红了，但看不出是哪条判据不成立 */
  const planTitle = plans > 0 ? (await page.locator('[data-ecommerce-plan-open]').first().innerText()).trim() : '(无)'
  rec(
    g,
    '★★★ 解析成功就留一条历史方案（标题 = 那句话）',
    (await page.locator('[data-ecommerce-intent-card]').count()) === 1 &&
      plans === 1 &&
      planTitle.includes('亚马逊'),
    `条数=${plans} 标题=${planTitle}`,
  )
  const stored = await planRows()
  rec(
    g,
    '★★ 真的落到 `agentSessions` 表里了（不是只挂在界面上）',
    stored.some((row) => row.title.includes('亚马逊') && row.messages.length === 2),
    `库里的方案数=${stored.length}`,
  )

  // ② 刷新之后还在；点一条把确认卡放回来
  await page.goto(projectUrl, { waitUntil: 'networkidle' })
  await sleep(900)
  rec(
    g,
    '★★★ 刷新之后历史方案还在，而**那张确认卡已经收起**（草稿本来就不落库）',
    (await page.locator('[data-ecommerce-plan]').count()) === 1 &&
      (await page.locator('[data-ecommerce-intent-card]').count()) === 0,
  )

  const formBefore = await page.evaluate(
    () => document.querySelector('[data-ecommerce-note]')?.value ?? '',
  )
  await page.locator('[data-ecommerce-plan-open]').first().click()
  await page.locator('[data-ecommerce-intent-card]').waitFor({ state: 'visible', timeout: 6000 })
  const restoredRows = await cardRows()
  const formAfter = await page.evaluate(
    () => document.querySelector('[data-ecommerce-note]')?.value ?? '',
  )
  rec(
    g,
    '★★★ 点一条旧方案：**逐条一模一样**的确认卡回来了（不是重新解析一遍）',
    JSON.stringify(restoredRows) === JSON.stringify(beforeRows),
    `原=${beforeRows.map((r) => r.join('=')).join('/')}`,
  )
  rec(
    g,
    '★★★ 而且**表单一个字段都没动** —— 调出旧方案 ≠ 直接填表（与 #422 同一条口径）',
    formAfter === formBefore,
    `补充要求="${formBefore}" → "${formAfter}"`,
  )

  // ③ 删一条
  await page.locator('[data-ecommerce-plan-remove]').first().click()
  /* 等空态真出现（删 = 落库 + 重读列表），不拿 `sleep` 赌 */
  await page
    .locator('[data-ecommerce-plan-empty]')
    .waitFor({ state: 'visible', timeout: 8000 })
    .catch(() => {})
  rec(
    g,
    '★★ 删掉之后列表回到空态，库里那条也没了',
    (await page.locator('[data-ecommerce-plan]').count()) === 0 &&
      (await page.locator('[data-ecommerce-plan-empty]').count()) === 1 &&
      (await planRows()).length === 0,
  )

  await page.screenshot({ path: `${OUT}/147-g147-plan-history.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G148 电商「为您推荐 + 方案缩略说明」（对账 #434；会话壳件的最后两件）：
//   ① 三枚起手式跟着**表单里选的平台 / 语言**走（改了平台，推荐当场变）
//   ② 点一枚 → 整句话进输入框（不直接解析、不花钱）
//   ③ 历史方案那一行带缩略说明（用途 · 平台 · 张数），与确认卡**同源**
// ────────────────────────────────────────────────────────────
async function g148(browser) {
  const g = 'G148 电商为您推荐'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))
  const chips = page.locator('[data-ecommerce-suggestion]')
  const input = page.locator('[data-ecommerce-intent-input]')

  await configureMockChannel(page, { isolate: true })
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(600)
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await page
    .locator('[data-ecommerce-form]')
    .waitFor({ state: 'visible', timeout: 20_000 })

  rec(
    g,
    '★ 三枚起手式：主图 · 1 张 / 详情页 · 4 张 / 套图 · 6 张',
    (await chips.count()) === 3 &&
      JSON.stringify(await chips.evaluateAll((els) => els.map((e) => e.textContent?.trim() ?? ''))) ===
        JSON.stringify(['主图 · 1 张', '详情页 · 4 张', '套图 · 6 张']),
    (await chips.evaluateAll((els) => els.map((e) => e.textContent?.trim() ?? ''))).join(' / '),
  )

  /* 整句话在 title 里（按钮上是短标签）——两种信息都不缺 */
  const detailChip = page.locator('[data-ecommerce-suggestion="suggest-detail"]')
  rec(
    g,
    '★ 整句话在提示里（短标签只是按钮上的一行，不藏信息）',
    ((await detailChip.getAttribute('title')) ?? '').includes('Amazon'),
    (await detailChip.getAttribute('title')) ?? '',
  )

  // ② 点一下 → 填进输入框（**不**自动解析）
  await detailChip.click()
  await sleep(250)
  rec(
    g,
    '★★★ 点一枚 → 整句话进输入框（草稿而已，不会偷偷发请求）',
    (await input.inputValue()) === '给我做一套 Amazon English详情页，4 张' &&
      (await page.locator('[data-ecommerce-intent-card]').count()) === 0,
    await input.inputValue(),
  )

  // ① 换平台 ⇒ 推荐当场跟着改
  await page.locator('[data-ecommerce-platform]').selectOption('temu')
  await sleep(300)
  rec(
    g,
    '★★★ 换平台（Amazon → Temu）推荐当场跟着改',
    ((await detailChip.getAttribute('title')) ?? '').includes('Temu'),
    (await detailChip.getAttribute('title')) ?? '',
  )

  // ③ 用它解析一次 ⇒ 历史那一行带缩略说明
  await detailChip.click()
  await sleep(200)
  await page.locator('[data-ecommerce-intent-parse]').click()
  await page
    .waitForFunction(
      () =>
        document.querySelector('[data-ecommerce-intent-card]') ||
        document.querySelector('[data-ecommerce-intent-error]'),
      null,
      { timeout: 15000 },
    )
    .catch(() => {})
  const summary = page.locator('[data-ecommerce-plan-summary]')
  /**
   * 期望值**从确认卡上取**（用途 / 平台 / 张数三行拼起来），不写死一个平台名：
   *  ① 这两处本来就该同源 —— 一个写 4 张、另一个写 6 张，就是自相矛盾；
   *  ② mock 渠道的解析是从**整段提示词**里正则匹配的，而提示词里带着平台白名单
   *  （第一个就是 `amazon`），所以"用户句子里说 Temu"它照样回 Amazon ——
   *  写死平台名的断言量到的是 mock 的脾气，不是产品。
   */
  const cardValues = await page.locator('[data-ecommerce-intent-row]').evaluateAll((els) =>
    els
      .map((e) => {
        const spans = e.querySelectorAll('span')
        return [spans[0]?.textContent?.trim() ?? '', spans[1]?.textContent?.trim() ?? '']
      })
      .filter(([label]) => ['用途', '平台', '张数'].includes(label))
      .map(([, value]) => value),
  )
  const expectedSummary = cardValues.join(' · ')
  /* 方案历史是解析成功后异步落库再重读的；确认卡出现不代表这一行已经重渲染。 */
  await summary
    .first()
    .waitFor({ state: 'visible', timeout: 5000 })
    .catch(() => {})
  const summaryTextReady = (await summary.count())
    ? (await summary.first().innerText()).trim()
    : '(无)'
  rec(
    g,
    '★★★ 历史那一行的缩略说明 = 确认卡上那三行（用途 · 平台 · 张数，同一份来源）',
    !!expectedSummary && summaryTextReady === expectedSummary,
    `卡片=${expectedSummary} 缩略=${summaryTextReady}`,
  )

  await page.screenshot({ path: `${OUT}/148-g148-suggestions.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G159 电商结果定向 AI 编辑：独立批次、原结果不覆盖
// ────────────────────────────────────────────────────────────
async function g159(browser) {
  const g = 'G159 电商 AI 编辑'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page, { isolate: true })
  await sleep(600)
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(600)
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  const ecommerceProjectId = /\/ecommerce\/([^/?]+)/.exec(page.url())?.[1] ?? ''
  await sleep(900)

  await page.locator('[data-ecommerce-product-input]').setInputFiles({
    name: 'ai-edit-source.png',
    mimeType: 'image/png',
    buffer: solidPngBuffer(64, 64, [80, 140, 220]),
  })
  await sleep(1500)
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(350)
  await page.locator('[data-ecommerce-confirm-ok]').click()
  const sourceDone = await page
    .waitForFunction(
      () => document.querySelectorAll('[data-ecommerce-result][data-status="done"]').length > 0,
      null,
      { timeout: 25000 },
    )
    .then(() => true)
    .catch(() => false)
  rec(g, '★★ 先跑出一张原结果', sourceDone, `结果=${await page.locator('[data-ecommerce-result]').count()}`)

  let tasksBefore = []
  let resultsBefore = []
  let sourceTask = null
  let sourceResult = null
  for (let i = 0; i < 60; i += 1) {
    tasksBefore = (await sharedRows(page, 'ecommerceTasks')).filter(
      (row) => row.projectId === ecommerceProjectId,
    )
    resultsBefore = (await sharedRows(page, 'ecommerceResults')).filter(
      (row) => row.projectId === ecommerceProjectId,
    )
    sourceTask = tasksBefore
      .slice()
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0]
    sourceResult = resultsBefore.find(
      (row) => row.taskId === sourceTask?.id && row.status === 'done',
    )
    if (sourceTask && sourceResult) break
    await sleep(100)
  }
  rec(g, '原任务与原结果已落表（后续检查只认库）', !!sourceTask && !!sourceResult)

  await page.locator('[data-ecommerce-edit-result]').first().click()
  const dialog = page.locator('[data-ecommerce-edit-dialog]')
  await dialog.waitFor({ state: 'visible', timeout: 5000 })
  const blankDisabled = await page.locator('[data-ecommerce-edit-submit]').isDisabled()
  rec(g, '★ 空编辑指令时提交按钮禁用（不会悄悄发付费请求）', blankDisabled)

  await page.locator('[data-ecommerce-edit-preset="text-edit"]').click()
  const textEditPreset = await page.locator('[data-ecommerce-edit-instruction]').inputValue()
  rec(
    g,
    '★ 画面文字模板明确要求填写旧文字 / 新文字，并保留字体与排版',
    textEditPreset.includes('旧文字') &&
      textEditPreset.includes('新文字') &&
      textEditPreset.includes('字体风格') &&
      !(await page.locator('[data-ecommerce-edit-submit]').isDisabled()),
    textEditPreset,
  )

  await page.locator('[data-ecommerce-edit-preset="cleanup"]').click()
  const editModelOptions = await page
    .locator('[data-ecommerce-edit-model] option')
    .allInnerTexts()
    .catch(() => [])
  rec(
    g,
    '★★ 新增官方图生图模型进入电商编辑模型下拉',
    editModelOptions.some((text) => text.includes('万相2.7 图像编辑')),
    JSON.stringify(editModelOptions),
  )
  await page
    .locator('[data-ecommerce-edit-model]')
    .selectOption('全能图片X-3（图生图）')
  const presetText = await page.locator('[data-ecommerce-edit-instruction]').inputValue()
  rec(
    g,
    '★ 常用编辑模板可一键填入，仍允许继续修改具体文字',
    presetText.includes('杂物') && !(await page.locator('[data-ecommerce-edit-submit]').isDisabled()),
    presetText,
  )
  await page.locator('[data-ecommerce-edit-reference-input]').setInputFiles({
    name: 'edit-reference.png',
    mimeType: 'image/png',
    buffer: solidPngBuffer(48, 48, [210, 120, 40]),
  })
  await page
    .waitForFunction(
      () => {
        const img = document.querySelector('[data-ecommerce-edit-reference-preview] img')
        return !!img && img.complete && img.naturalWidth > 0
      },
      null,
      { timeout: 10000 },
    )
    .catch(() => {})
  const editReferenceShown = await page
    .locator('[data-ecommerce-edit-reference-preview] img')
    .evaluate((img) => img.complete && img.naturalWidth > 0)
    .catch(() => false)
  rec(g, '★ 单张 AI 编辑可以带一张参考图进入请求', editReferenceShown)

  const instruction = '只把背景换成海边日落，产品、构图和画面文字保持不变'
  await page.locator('[data-ecommerce-edit-instruction]').fill(instruction)
  const typedEnabled = !(await page.locator('[data-ecommerce-edit-submit]').isDisabled())
  rec(g, '★ 写下编辑指令后可以提交，且弹窗显示原图不会被覆盖', typedEnabled)
  await page.locator('[data-ecommerce-edit-submit]').click()

  let tasksAfter = tasksBefore
  let resultsAfter = resultsBefore
  let editTask = null
  let editResult = null
  for (let i = 0; i < 120; i += 1) {
    tasksAfter = (await sharedRows(page, 'ecommerceTasks')).filter(
      (row) => row.projectId === ecommerceProjectId,
    )
    resultsAfter = (await sharedRows(page, 'ecommerceResults')).filter(
      (row) => row.projectId === ecommerceProjectId,
    )
    editTask = tasksAfter
      .slice()
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .find((row) => row.request?.usage === 'edit')
    editResult = resultsAfter.find((row) => row.taskId === editTask?.id)
    if (editResult?.status === 'done' || editResult?.status === 'failed') break
    await sleep(150)
  }
  const originalAfter = resultsAfter.find((row) => row.id === sourceResult?.id)
  const newTaskCreated = tasksAfter.length === tasksBefore.length + 1 && !!editTask
  const newResultDone = editResult?.status === 'done' && typeof editResult.assetHash === 'string'
  const promptWritten =
    typeof editResult?.prompt === 'string' &&
    editResult.prompt.includes(instruction) &&
    editResult.prompt.includes('用途：AI 编辑')
  const originalUntouched =
    !!sourceResult &&
    originalAfter?.status === 'done' &&
    originalAfter.assetHash === sourceResult.assetHash &&
    originalAfter.prompt === sourceResult.prompt
  const editReferenceStored =
    Array.isArray(editTask?.request?.referenceNodeIds) &&
    editTask.request.referenceNodeIds.length === 1
  const editModelStored = editTask?.request?.model === '全能图片X-3（图生图）'
  rec(
    g,
    '★★★ AI 编辑生成独立新任务和新结果，编辑指令真的进了提示词',
    newTaskCreated &&
      newResultDone &&
      promptWritten &&
      editReferenceStored &&
      editModelStored,
    `任务 ${tasksBefore.length}→${tasksAfter.length} 状态=${editResult?.status ?? '无'} 提示词=${promptWritten} 参考图=${editReferenceStored} 模型=${editTask?.request?.model ?? 'none'}`,
  )
  rec(
    g,
    '★★ 原任务 / 原结果没有被覆盖（hash 与提示词都保持原样）',
    originalUntouched,
    `原状态=${originalAfter?.status ?? '丢失'} hash一致=${originalAfter?.assetHash === sourceResult?.assetHash}`,
  )
  const detailVisible = await page
    .locator('[data-ecommerce-result-detail]')
    .waitFor({ state: 'visible', timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '★★ 编辑结果出现可追溯的「详情」入口', detailVisible)
  if (detailVisible) {
    await page.locator('[data-ecommerce-result-detail]').click()
    const detailText = await page.locator('[data-ecommerce-result-detail-dialog]').innerText()
    rec(
      g,
      '★★★ 详情展示实际模型、比例、任务要求与完整提示词',
      /比例/.test(detailText) &&
        detailText.includes(instruction) &&
        detailText.includes('模型') &&
        detailText.includes('任务要求'),
      detailText.replace(/\n/g, ' | ').slice(0, 160),
    )
    await page.locator('[data-ecommerce-result-detail-close]').click()
  }
  const compareVisible = await page
    .locator('[data-ecommerce-compare-source]')
    .waitFor({ state: 'visible', timeout: 10000 })
    .then(() => true)
    .catch(() => false)
  rec(g, '★★ 编辑结果出现「对比原图」入口', compareVisible)
  if (compareVisible) {
    await page.locator('[data-ecommerce-compare-source]').click()
    const compareDialog = page.locator('[data-ecommerce-compare-dialog]')
    await compareDialog.waitFor({ state: 'visible', timeout: 5000 })
    await page
      .waitForFunction(
        () =>
          [
            ...document.querySelectorAll(
              '[data-ecommerce-compare-dialog] [data-ecommerce-compare-source-image] img, [data-ecommerce-compare-dialog] [data-ecommerce-compare-result-image] img',
            ),
          ].every((img) => img.complete && img.naturalWidth > 0),
        null,
        { timeout: 10000 },
      )
      .catch(() => {})
    const compareImages = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '[data-ecommerce-compare-dialog] img[data-ecommerce-compare-source-image], [data-ecommerce-compare-dialog] [data-ecommerce-compare-source-image] img, [data-ecommerce-compare-dialog] [data-ecommerce-compare-result-image] img',
        ),
      ].map((img) => ({
        source: !!img.closest('[data-ecommerce-compare-source-image]'),
        width: img.naturalWidth,
      })),
    )
    rec(
      g,
      '★★★ 前后对比弹窗能同时解码原图与编辑结果',
      compareImages.some((item) => item.source && item.width > 0) &&
        compareImages.some((item) => !item.source && item.width > 0),
      compareImages.map((item) => `${item.source ? '原图' : '结果'}=${item.width}`).join(' / '),
    )
    await page.locator('[data-ecommerce-compare-close]').click()
  }

  const upscaleSource = editResult ?? sourceResult
  await page
    .locator(
      `[data-ecommerce-result][data-ecommerce-result-id="${upscaleSource?.nodeId}"] [data-ecommerce-upscale-result]`,
    )
    .click()
  const upscaleDialog = page.locator('[data-ecommerce-upscale-dialog]')
  await upscaleDialog.waitFor({ state: 'visible', timeout: 5000 })
  const upscaleDefaultModel = await page.locator('[data-ecommerce-upscale-model]').innerText()
  const upscaleProfileCount = await page.locator('[data-ecommerce-upscale-profile]').count()
  rec(
    g,
    '★★ AI 超清弹窗默认就是真实 Topaz 模型，而不是普通生图',
    upscaleDefaultModel.includes('Topaz 图像超清 Standard'),
    upscaleDefaultModel.trim(),
  )
  rec(
    g,
    '★★ AI 超清只列出当前可路由的五个 Topaz 方案',
    upscaleProfileCount === 5,
    `方案=${upscaleProfileCount}`,
  )
  await page.locator('[data-ecommerce-upscale-profile="text-refine"]').click()
  await page.locator('[data-ecommerce-upscale-scale="6x"]').click()
  await page.locator('[data-ecommerce-upscale-submit]').click()
  await sleep(600)
  const upscaleErrorText = await page
    .locator('[data-ecommerce-upscale-error]')
    .innerText()
    .catch(() => '')

  let tasksWithUpscale = tasksAfter
  let resultsWithUpscale = resultsAfter
  let upscaleTask = null
  let upscaleResult = null
  for (let i = 0; i < 120; i += 1) {
    tasksWithUpscale = (await sharedRows(page, 'ecommerceTasks')).filter(
      (row) => row.projectId === ecommerceProjectId,
    )
    resultsWithUpscale = (await sharedRows(page, 'ecommerceResults')).filter(
      (row) => row.projectId === ecommerceProjectId,
    )
    upscaleTask = tasksWithUpscale.find(
      (row) => row.request?.scale === '6x' && row.request?.model === 'Topaz 图像超清 Text Refine',
    )
    upscaleResult = resultsWithUpscale.find((row) => row.taskId === upscaleTask?.id)
    if (upscaleResult?.status === 'done' || upscaleResult?.status === 'failed') break
    await sleep(150)
  }
  rec(
    g,
    '★★★ AI 超清生成独立任务，模型 / 6x / 来源图都真实落表',
    !!upscaleTask &&
      upscaleTask.request?.usage === 'edit' &&
      upscaleTask.request?.model === 'Topaz 图像超清 Text Refine' &&
      upscaleTask.request?.scale === '6x' &&
      typeof upscaleTask.request?.channelId === 'string' &&
      upscaleTask.sourceTaskId === upscaleSource?.taskId &&
      upscaleTask.sourceAssetHash === upscaleSource?.assetHash,
    `任务=${upscaleTask?.id ?? '无'} 模型=${upscaleTask?.request?.model ?? '无'} scale=${upscaleTask?.request?.scale ?? '无'} error=${upscaleErrorText}`,
  )
  rec(
    g,
    '★★★ AI 超清结果完成且原结果 hash 未被覆盖',
    upscaleResult?.status === 'done' &&
      typeof upscaleResult.assetHash === 'string' &&
      upscaleResult.assetHash.length > 0 &&
      resultsWithUpscale.find((row) => row.id === upscaleSource?.id)?.assetHash ===
        upscaleSource?.assetHash,
    `新状态=${upscaleResult?.status ?? '无'} 新hash=${(upscaleResult?.assetHash ?? '').slice(0, 8)}`,
  )

  await page.screenshot({ path: `${OUT}/159-g159-ai-edit.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G161 电商视频工作流：三栏视频品类 → 1 条视频 → 视频结果与任务字段
// ────────────────────────────────────────────────────────────
async function g161(browser) {
  const g = 'G161 电商视频工作流'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page, { isolate: true })
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await page.locator('[data-ecommerce-form]').waitFor({ state: 'visible', timeout: 20_000 })

  await page.locator('[data-ecommerce-product-input]').setInputFiles({
    name: 'video-product.png',
    mimeType: 'image/png',
    buffer: solidPngBuffer(64, 64, [34, 150, 220]),
  })
  await sleep(1200)

  await page.locator('[data-ecommerce-category="video"]').click()
  await sleep(250)
  rec(
    g,
    '★ 视频品类只保留参考中的视频功能与参数',
    (await page.locator('[data-ecommerce-mode="video-recreate"]').count()) === 1 &&
      (await page.locator('[data-ecommerce-mode="video-commerce"]').count()) === 1 &&
      (await page.locator('[data-ecommerce-market-region]').count()) === 1 &&
      (await page.locator('[data-ecommerce-video-duration]').count()) === 0 &&
      (await page.locator('[data-ecommerce-count]').count()) === 0,
  )

  await page.locator('[data-ecommerce-mode="video-commerce"]').click()
  rec(
    g,
    '★ 带货视频参数包含 8 类视频、模特配置与生成模型',
    (await page.locator('[data-ecommerce-mode-params="video-commerce"]').count()) === 1 &&
      (await page.locator('[data-ecommerce-option^="video-"]').count()) === 8 &&
      (await page.locator('[data-ecommerce-option-hint]').count()) === 8 &&
      (await page.locator('[data-ecommerce-option^="model-"]').count()) >= 5 &&
      (await page.locator('[data-ecommerce-model]').count()) === 1,
  )
  await page.locator('[data-ecommerce-option="video-demo"]').click()
  await page.locator('[data-ecommerce-note]').fill('展示产品核心卖点与使用过程')
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(350)
  const confirmText = await page.locator('[data-ecommerce-confirm]').innerText().catch(() => '')
  rec(g, '★ 视频确认按“条”表达且固定 1 条', /1\s*条/.test(confirmText), confirmText.replace(/\n/g, ' | '))
  await page.locator('[data-ecommerce-confirm-ok]').click()

  const done = await page
    .waitForFunction(
      () => document.querySelectorAll('[data-ecommerce-result][data-status="done"] video').length > 0,
      null,
      { timeout: 40_000 },
    )
    .then(() => true)
    .catch(() => false)
  rec(g, '★★ 视频结果在产物区用 video 播放器展示', done)

  const projectId = page.url().split('/ecommerce/')[1]?.split('?')[0] ?? ''
  await page
    .waitForFunction(
      () => {
        const phase = document
          .querySelector('[data-ecommerce-generation-stage]')
          ?.getAttribute('data-ecommerce-generation-stage')
        return phase === 'done' || phase === 'failed'
      },
      null,
      { timeout: 5000 },
    )
    .catch(() => {})
  const task = (await sharedRows(page, 'ecommerceTasks'))
    .filter((row) => row.projectId === projectId)
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0]
  const result = (await sharedRows(page, 'ecommerceResults'))
    .filter((row) => row.taskId === task?.id)
    .find((row) => row.status === 'done')
  rec(
    g,
    '★★★ 视频任务真实落库：mediaKind / 时长 / 模式参数 / 模型 / 视频 MIME',
    task?.request?.mediaKind === 'video' &&
      task?.request?.modeLabel === '带货视频' &&
      task?.request?.durationSec === 5 &&
      Array.isArray(task?.request?.modeOptions?.videoTypes) &&
      task.request.modeOptions.videoTypes.includes('demo') &&
      typeof task?.request?.resolvedModel === 'string' &&
      task.request.resolvedModel.length > 0 &&
      result?.mime === 'video/mp4',
    `task=${task?.id ?? '无'} model=${task?.request?.resolvedModel ?? '无'} mime=${result?.mime ?? '无'}`,
  )
  rec(
    g,
    '★ 视频结果不再显示文字操作行',
    (await page.locator('[data-ecommerce-result] button').count()) === 0 &&
      (await page.locator('[data-ecommerce-focus-canvas]').count()) === 0,
  )
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await page.screenshot({ path: `${OUT}/161-ecommerce-video.png` })
  await ctx.close()
}

// ────────────────────────────────────────────────────────────
// G164 电商参数区复刻：删旧块、两模型、模式专属参数、案例轮播与生成
// ────────────────────────────────────────────────────────────
async function g164(browser) {
  const g = 'G164 电商参数区复刻'
  const themeSuffix = process.env.SMOKE_DARK === '1' ? '-dark' : ''
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page, { isolate: true })
  await seedOwnedChatChannel(page)
  /*
   * Studio Relay 是 UI 用的真实协议渠道，测试环境没有上游模型服务。
   * 只拦它这一条 HTTP 请求，既保留“选真实协议渠道”的界面语义，
   * 又让商品图方案链在隔离库里走真实 chat/completions 协议。
   */
  await page.route('**/v1/chat/completions', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                productAnalysis: {
                  summary: '已查看随附商品图：e2e-product',
                  visibleFacts: ['商品外观以输入图为准'],
                },
                designSystem: {
                  name: '白底商业视觉',
                  palette: ['纯白', '商品原色'],
                  typography: '同一无衬线字体与固定字重层级',
                  lighting: '统一柔和棚拍光',
                  composition: '产品居中，四边留白一致',
                  imageTreatment: '真实材质、干净后期',
                },
                shots: [
                  {
                    title: '白底主图 A',
                    brief: '白底正面构图',
                    ratio: '1:1',
                    headline: '',
                    subheadline: '',
                    prompt:
                      '专业电商商业摄影，白色无缝背景，商品正面居中，柔和棚拍光线，材质清晰，画面文字使用英文。',
                  },
                  {
                    title: '白底主图 B',
                    brief: '白底轻微侧视角',
                    ratio: '1:1',
                    headline: '',
                    subheadline: '',
                    prompt:
                      '专业电商商业摄影，白色无缝背景，商品以轻微侧视角展示体积感，柔光与自然接触阴影，画面文字使用英文。',
                  },
                ],
              }),
            },
          },
        ],
      }),
    })
  })
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  await page.locator('[data-ecommerce-form]').waitFor({ state: 'visible', timeout: 20_000 })

  rec(
    g,
    '★★ 图二圈出的方案生成、方案历史、任务历史、快捷操作全部移除',
    (await page.locator('[data-ecommerce-intent]').count()) === 0 &&
      (await page.locator('[data-ecommerce-suggestions]').count()) === 0 &&
      (await page.locator('[data-ecommerce-plan-history]').count()) === 0 &&
      (await page.locator('[data-ecommerce-task-history]').count()) === 0 &&
      (await page.locator('[data-ecommerce-open-canvas]').count()) === 0 &&
      (await page.locator('[data-ecommerce-longimage-open]').count()) === 0,
  )
  rec(
    g,
    '★★ 参数区只额外保留对话模型与生成模型两个手动模型选择',
    (await page.locator('[data-ecommerce-intent-model]').count()) === 1 &&
      (await page.locator('[data-ecommerce-model]').count()) === 1 &&
      (await page.locator('[data-param-section="plan-model"]').innerText()).includes('对话模型'),
  )
  rec(
    g,
    '★★ 电商工作台不再使用任何原生 select',
    (await page.locator('[data-ecommerce-studio] select').count()) === 0,
  )
  const formWidth = await page
    .locator('[data-ecommerce-form]')
    .evaluate((el) => el.getBoundingClientRect().width)
  rec(
    g,
    '★ 全屏参数栏按参考比例加宽到 360px',
    formWidth >= 350,
    `width=${formWidth}`,
  )
  const planTrigger = page.locator('[data-ecommerce-intent-model]')
  rec(
    g,
    '★★ 对话模型只显示可路由的前端显示名，不显示渠道前缀',
    !(await planTrigger.isDisabled()) &&
      (await planTrigger.innerText()).includes('GPT-6 Astra'),
    await planTrigger.innerText(),
  )
  await page.locator('[data-ecommerce-configure-channels]').click()
  await page.locator('[data-global-settings]').waitFor({ state: 'visible', timeout: 5000 })
  rec(
    g,
    '★ 对话模型旁可直接打开渠道配置',
    (await page.locator('[data-global-settings-tab="channels"][aria-pressed="true"]').count()) === 1,
  )
  await page.locator('[data-global-settings-close]').click()
  await page.locator('[data-global-settings]').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
  await planTrigger.click()
  const planMenu = page.locator('[data-ecommerce-menu="intent-model"]')
  await planMenu.waitFor({ state: 'visible', timeout: 5000 })
  await page.screenshot({ path: `${OUT}/164-ecommerce-select-plan${themeSuffix}.png` })
  const planMenuText = (await planMenu.innerText()).trim()
  rec(
    g,
    '★★ 对话模型浮层不含内置 / Smoke Mock，当前项有勾选且带厂商图标',
    planMenuText.includes('GPT-6 Astra') &&
      !planMenuText.includes('Studio Relay') &&
      !planMenuText.includes('Smoke Mock') &&
      !planMenuText.includes('ModelScope') &&
      !planMenuText.includes('RunningHub') &&
      (await planMenu.locator('[data-ecommerce-select-option][aria-selected="true"]').count()) === 1 &&
      (await planMenu.locator('[data-model-icon]').count()) >= 1,
    planMenuText.replace(/\n/g, ' | '),
  )
  await page.locator('[data-ecommerce-note]').click()
  await planMenu.waitFor({ state: 'detached', timeout: 2000 }).catch(() => {})
  rec(
    g,
    '★ 点击浮层外部会关闭自定义菜单',
    (await planMenu.count()) === 0,
  )

  const platformTrigger = page.locator('[data-ecommerce-platform]')
  await platformTrigger.click()
  const platformMenu = page.locator('[data-ecommerce-menu="platform"]')
  await platformMenu.waitFor({ state: 'visible', timeout: 5000 })
  const platformGeometry = await page.evaluate(() => {
    const menu = document.querySelector('[data-ecommerce-menu="platform"]')
    if (!menu) return null
    const rect = menu.getBoundingClientRect()
    return {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
      viewportW: innerWidth,
      viewportH: innerHeight,
    }
  })
  rec(
    g,
    '★★ 自定义菜单脱离滚动容器，完整落在视口内',
    !!platformGeometry &&
      platformGeometry.left >= 0 &&
      platformGeometry.top >= 0 &&
      platformGeometry.right <= platformGeometry.viewportW &&
      platformGeometry.bottom <= platformGeometry.viewportH &&
      platformGeometry.width >= 220 &&
      platformGeometry.height > 0,
    JSON.stringify(platformGeometry),
  )
  const platformLabels = await platformMenu
    .locator('[data-ecommerce-select-option]')
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ''))
  rec(
    g,
    '★★ 上架平台按参考图提供 19 个平台',
    JSON.stringify(platformLabels.slice(1)) ===
      JSON.stringify([
        '亚马逊',
        '淘宝天猫',
        '1688',
        'Temu',
        'TikTok Shop',
        '拼多多',
        '抖音电商',
        'OZON',
        '独立站',
        'Shopee',
        '阿里国际站',
        '速卖通',
        'SHEIN',
        '京东',
        '美客多',
        'Coupang',
        'Wayfair',
        'Lazada',
        'eBay',
      ]),
    platformLabels.join(' / '),
  )
  await page.keyboard.press('Escape')
  await platformMenu.waitFor({ state: 'detached', timeout: 2000 }).catch(() => {})
  rec(
    g,
    '★ Esc 可关闭自定义菜单',
    (await platformMenu.count()) === 0,
  )
  await platformTrigger.focus()
  await page.keyboard.press('ArrowDown')
  await platformMenu.waitFor({ state: 'visible', timeout: 3000 })
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await platformMenu.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {})
  rec(
    g,
    '★ 键盘 ArrowDown / End / Enter 可完成选择',
    (await platformMenu.count()) === 0 &&
      (await platformTrigger.innerText()).trim().length > 0,
    await platformTrigger.innerText(),
  )
  const generateModelTrigger = page.locator('[data-ecommerce-model]')
  await generateModelTrigger.click()
  const generateModelMenu = page.locator('[data-ecommerce-menu="generate-model"]')
  await generateModelMenu.waitFor({ state: 'visible', timeout: 3000 })
  await generateModelMenu.locator('[data-ecommerce-select-option="GPT Image 2"]').click()
  await generateModelMenu.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {})
  const resolutionTrigger = page.locator('[data-ecommerce-resolution]')
  const qualityTrigger = page.locator('[data-ecommerce-quality]')
  rec(
    g,
    '★★ GPT Image 2 在电商参数区显示同源的分辨率与质量选项',
    (await resolutionTrigger.count()) === 1 && (await qualityTrigger.count()) === 1,
  )
  await resolutionTrigger.click()
  const resolutionMenu = page.locator('[data-ecommerce-menu="resolution"]')
  await resolutionMenu.waitFor({ state: 'visible', timeout: 3000 })
  const resolutionLabels = await resolutionMenu
    .locator('[data-ecommerce-select-option]')
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ''))
  rec(
    g,
    '★★ 分辨率档位来自无限画布 imageParamsFor：自动 / 1K / 2K / 4K',
    JSON.stringify(resolutionLabels) === JSON.stringify(['自动', '1K', '2K', '4K']),
    resolutionLabels.join(' / '),
  )
  await resolutionMenu.locator('[data-ecommerce-select-option="4K"]').click()
  await qualityTrigger.click()
  const qualityMenu = page.locator('[data-ecommerce-menu="quality"]')
  await qualityMenu.waitFor({ state: 'visible', timeout: 3000 })
  const qualityLabels = await qualityMenu
    .locator('[data-ecommerce-select-option]')
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ''))
  rec(
    g,
    '★★ GPT Image 2 的质量档位为自动 / 低 / 中 / 高',
    JSON.stringify(qualityLabels) === JSON.stringify(['自动', '低', '中', '高']),
    qualityLabels.join(' / '),
  )
  await qualityMenu.locator('[data-ecommerce-select-option="high"]').click()
  const languageTrigger = page.locator('[data-ecommerce-language]')
  await languageTrigger.click()
  const setLanguageMenu = page.locator('[data-ecommerce-menu="language"]')
  await setLanguageMenu.waitFor({ state: 'visible', timeout: 3000 })
  const setLanguageLabels = await setLanguageMenu
    .locator('[data-ecommerce-select-option]')
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ''))
  rec(
    g,
    '★★ 商品套图语言按参考图提供 8 种',
    JSON.stringify(setLanguageLabels) ===
      JSON.stringify(['英文', '中文', '日文', '韩文', '西班牙文', '俄语', '泰语', '马来语']),
    setLanguageLabels.join(' / '),
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-language-set${themeSuffix}.png` })
  await setLanguageMenu.locator('[data-ecommerce-select-option="ja"]').click()
  await setLanguageMenu.waitFor({ state: 'detached', timeout: 2000 }).catch(() => {})

  await page.locator('[data-ecommerce-mode="product-recreate"]').click()
  const recreateLanguageTrigger = page.locator('[data-ecommerce-language]')
  rec(
    g,
    '★★ 顶部工具的平台 / 语言 / 比例状态互不覆盖',
    (await page.locator('[data-ecommerce-platform]').innerText()).trim() === '亚马逊' &&
      (await recreateLanguageTrigger.innerText()).trim() === '英文',
    `platform=${await page.locator('[data-ecommerce-platform]').innerText()} language=${await recreateLanguageTrigger.innerText()}`,
  )
  await recreateLanguageTrigger.click()
  const recreateLanguageMenu = page.locator('[data-ecommerce-menu="language"]')
  await recreateLanguageMenu.waitFor({ state: 'visible', timeout: 3000 })
  const recreateLanguageLabels = await recreateLanguageMenu
    .locator('[data-ecommerce-select-option]')
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ''))
  rec(
    g,
    '★★ 爆款复刻语言按参考图提供 11 种',
    JSON.stringify(recreateLanguageLabels) ===
      JSON.stringify([
        '英文',
        '中文',
        '日文',
        '韩文',
        '俄语',
        '德语',
        '法语',
        '西班牙语',
        '葡萄牙语',
        '泰语',
        '马来语',
      ]),
    recreateLanguageLabels.join(' / '),
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-language-recreate${themeSuffix}.png` })
  await recreateLanguageMenu.locator('[data-ecommerce-select-option="ru"]').click()
  await recreateLanguageMenu.waitFor({ state: 'detached', timeout: 2000 }).catch(() => {})
  await page.locator('[data-ecommerce-platform]').click()
  const recreatePlatformMenu = page.locator('[data-ecommerce-menu="platform"]')
  await recreatePlatformMenu.waitFor({ state: 'visible', timeout: 3000 })
  await recreatePlatformMenu.locator('[data-ecommerce-select-option="temu"]').click()
  await recreatePlatformMenu.waitFor({ state: 'detached', timeout: 2000 }).catch(() => {})

  await page.locator('[data-ecommerce-mode="product-set"]').click()
  rec(
    g,
    '★★ 切回商品套图后原平台与语言仍保留',
    (await page.locator('[data-ecommerce-platform]').innerText()).trim() === 'eBay' &&
      (await page.locator('[data-ecommerce-language]').innerText()).trim() === '日文',
    `platform=${await page.locator('[data-ecommerce-platform]').innerText()} language=${await page.locator('[data-ecommerce-language]').innerText()}`,
  )
  const formOrder = await page.evaluate(() => {
    const note = document.querySelector('[data-ecommerce-note]')?.getBoundingClientRect()
    const plan = document.querySelector('[data-ecommerce-intent-model]')?.getBoundingClientRect()
    const generate = document.querySelector('[data-ecommerce-model]')?.getBoundingClientRect()
    const modeParams = document.querySelector('[data-ecommerce-mode-params]')?.getBoundingClientRect()
    const form = document.querySelector('[data-ecommerce-form]')
    return {
      ordered:
        !!note &&
        !!plan &&
        !!generate &&
        !!modeParams &&
        note.bottom < plan.top &&
        plan.bottom < generate.top &&
        generate.bottom < modeParams.top,
      headings: form?.querySelectorAll('h1,h2,h3').length ?? -1,
      extraSubtitle: (form?.textContent ?? '').includes('电商出图 ·'),
    }
  })
  rec(
    g,
    '★★ 商品卖点位于参考位置，两个模型紧接卖点，功能专属参数在后',
    formOrder.ordered && formOrder.headings === 0 && !formOrder.extraSubtitle,
    JSON.stringify(formOrder),
  )
  rec(
    g,
    '★ 商品卖点标题右侧为 AI 帮写，不再显示额外的选填文字',
    (await page.locator('[data-ecommerce-ai-write]').count()) === 1 &&
      (await page.locator('[data-ecommerce-form]').innerText()).includes('商品卖点 & 要求') &&
      !(await page.locator('[data-ecommerce-form]').innerText()).includes('选填'),
  )
  rec(
    g,
    '★★ 中间为空态无限工作台，而不是重复的工作区标题',
    (await page.locator('[data-ecommerce-workbench]').count()) === 1 &&
      (await page.locator('[data-ecommerce-workbench-empty]').count()) === 1 &&
      (await page.locator('[data-ecommerce-results] > header').count()) === 0,
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-params-empty${themeSuffix}.png` })

  await page.locator('[data-ecommerce-product-input]').setInputFiles([
    {
      name: 'g164-front.png',
      mimeType: 'image/png',
      buffer: solidPngBuffer(64, 64, [30, 180, 110]),
    },
    {
      name: 'g164-side.png',
      mimeType: 'image/png',
      buffer: solidPngBuffer(64, 64, [40, 120, 220]),
    },
  ])
  await sleep(1200)
  rec(
    g,
    '★ 商品原图支持多张且都能预览',
    (await page.locator('[data-ecommerce-product-preview]').count()) === 2 &&
      (await page.locator('[data-ecommerce-product-preview] img').count()) === 2,
  )
  await page.locator('[data-ecommerce-mode="product-white"]').click()
  await page
    .locator('[data-ecommerce-white-angles]')
    .waitFor({ state: 'visible', timeout: 5000 })
  const whiteBefore = {
    angles: await page.locator('[data-ecommerce-white-enabled]').count(),
    total: (await page.locator('[data-ecommerce-white-total]').innerText()).trim(),
    platform: await page.locator('[data-ecommerce-platform]').count(),
    language: await page.locator('[data-ecommerce-language]').count(),
    selling: await page.locator('[data-param-section="selling"]').count(),
    planModel: await page.locator('[data-param-section="plan-model"]').count(),
    front: (await page.locator('[data-ecommerce-white-count="front"]').innerText()).trim(),
  }
  rec(
    g,
    '★★ 白底图拆成 8 个独立角度并隐藏平台 / 语言 / 卖点 / 对话模型',
    whiteBefore.angles === 8 &&
      whiteBefore.total.includes('共 1 张') &&
      whiteBefore.front === '1' &&
      whiteBefore.platform === 0 &&
      whiteBefore.language === 0 &&
      whiteBefore.selling === 0 &&
      whiteBefore.planModel === 0,
    JSON.stringify(whiteBefore),
  )
  await page.locator('[data-ecommerce-white-enabled="left45"]').click()
  await page.locator('[data-ecommerce-white-batch="on"]').click()
  const whiteBatch = {
    total: (await page.locator('[data-ecommerce-white-total]').innerText()).trim(),
    hint: (await page.locator('[data-ecommerce-product-hint]').innerText()).trim(),
  }
  rec(
    g,
    '★★ 批量白底沿用逐角度数量，并提示 1–12 张源图 / 36 张总输出上限',
    whiteBatch.total.includes('共 2 张') &&
      whiteBatch.hint.includes('1–12') &&
      whiteBatch.hint.includes('36'),
    JSON.stringify(whiteBatch),
  )
  await page.locator('[data-ecommerce-white-batch="off"]').click()
  await page.locator('[data-ecommerce-mode="product-set"]').click()

  await page.locator('[data-ecommerce-option="set-strategy-custom"]').click()
  rec(
    g,
    '★★ 商品套图自定义配置使用逐项面板，含说明与启用勾选',
    (await page.locator('[data-ecommerce-set-item]').count()) === 5 &&
      (await page.locator('[data-ecommerce-set-item] [data-ecommerce-set-enabled]').count()) === 5 &&
      (await page.locator('[data-ecommerce-set-item] [data-ecommerce-set-count]').count()) === 5 &&
      (await page.locator('[data-ecommerce-set-item]').first().innerText()).includes('多角度呈现商品细节') &&
      (await page.locator('[data-ecommerce-set-item="other"]').innerText()).includes('AI 智能匹配'),
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-set-custom${themeSuffix}.png` })
  await page.setViewportSize({ width: 1920, height: 1080 })
  await sleep(250)
  await page.screenshot({ path: `${OUT}/164-ecommerce-set-custom-fullscreen${themeSuffix}.png` })
  rec(
    g,
    '★ 1920x1080 全屏下套图自定义面板可见',
    await page.locator('[data-ecommerce-set-item="whiteBg"]').isVisible(),
  )
  await page.setViewportSize({ width: 1280, height: 800 })
  await sleep(250)
  for (const step of [
    'scene:-1',
    'sellingPoint:-1',
    'sellingPoint:-1',
    'detail:-1',
    'detail:-1',
    'whiteBg:1',
  ]) {
    await page.locator(`[data-ecommerce-set-step="${step}"]`).click()
  }
  rec(
    g,
    '★★ 商品套图自定义数量可调，实际总数为 2',
    (await page.locator('[data-ecommerce-set-count="whiteBg"]').innerText()).trim() === '2' &&
      (await page.locator('[data-ecommerce-set-count="scene"]').innerText()).trim() === '0' &&
      (await page.locator('[data-ecommerce-set-count="detail"]').innerText()).trim() === '0',
  )
  const setRatioTrigger = page.locator('[data-ecommerce-ratio]')
  rec(
    g,
    '★★ 商品套图默认使用智能比例，由方案模型逐张决定画幅',
    (await setRatioTrigger.innerText()).includes('智能比例'),
    await setRatioTrigger.innerText(),
  )
  await setRatioTrigger.click()
  const setRatioMenu = page.locator('[data-ecommerce-menu="ratio"]')
  await setRatioMenu.waitFor({ state: 'visible', timeout: 3000 })
  const setRatioLabels = await setRatioMenu
    .locator('[data-ecommerce-select-option]')
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ''))
  rec(
    g,
    '★ 智能比例与 21:9 等真实比例都可选',
    setRatioLabels.some((label) => label.includes('智能比例')) &&
      setRatioLabels.includes('21:9'),
    setRatioLabels.join(' / '),
  )
  await page.keyboard.press('Escape')
  await setRatioMenu.waitFor({ state: 'detached', timeout: 2000 }).catch(() => {})

  await page.locator('[data-ecommerce-mode="product-detail"]').click()
  rec(
    g,
    '★ A+ 详情页展示参考中的 14 个快速优化项',
    (await page.locator('[data-ecommerce-mode-params="product-detail"]').count()) === 1 &&
      (await page.locator('[data-ecommerce-option^="detail-"]').count()) === 14 &&
      (await page.locator('[data-ecommerce-option-hint]').count()) === 14 &&
      (await page.locator('[data-ecommerce-mode-params="product-detail"]').innerText()).includes(
        '传递核心价值',
      ),
  )
  const aplusRatioTrigger = page.locator('[data-ecommerce-ratio]')
  rec(
    g,
    '★★ A+ 详情页默认使用参考图中的高级A+（Web端）',
    (await aplusRatioTrigger.innerText()).trim() === '高级A+（Web端）',
    await aplusRatioTrigger.innerText(),
  )
  await aplusRatioTrigger.click()
  const aplusRatioMenu = page.locator('[data-ecommerce-menu="ratio"]')
  await aplusRatioMenu.waitFor({ state: 'visible', timeout: 3000 })
  const aplusRatioLabels = await aplusRatioMenu
    .locator('[data-ecommerce-select-option]')
    .evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ''))
  rec(
    g,
    '★★ A+ 比例菜单按参考图提供 3 种版面 + 4 种普通比例',
    JSON.stringify(aplusRatioLabels) ===
      JSON.stringify([
        '高级A+（Web端）',
        '高级A+（移动端）',
        '普通A+',
        '1:1',
        '4:3',
        '16:9',
        '9:16',
      ]),
    aplusRatioLabels.join(' / '),
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-aplus-ratio${themeSuffix}.png` })
  await page.keyboard.press('Escape')
  await aplusRatioMenu.waitFor({ state: 'detached', timeout: 2000 }).catch(() => {})
  const detailCards = await page.evaluate(() => {
    const selected = document.querySelector('[data-ecommerce-option="detail-hero"]')
    const unselected = document.querySelector('[data-ecommerce-option="detail-craft"]')
    if (!selected || !unselected) return null
    const selectedStyle = getComputedStyle(selected)
    const unselectedStyle = getComputedStyle(unselected)
    return {
      selectedBg: selectedStyle.backgroundColor,
      unselectedBg: unselectedStyle.backgroundColor,
      selectedBorder: selectedStyle.borderTopWidth,
      unselectedBorder: unselectedStyle.borderTopWidth,
      selectedChecks: selected.querySelectorAll('svg').length,
      unselectedChecks: unselected.querySelectorAll('svg').length,
    }
  })
  rec(
    g,
    '★★ 优化项未选也有卡面与描边，选中项显示勾选',
    !!detailCards &&
      detailCards.selectedBg !== 'rgba(0, 0, 0, 0)' &&
      detailCards.unselectedBg !== 'rgba(0, 0, 0, 0)' &&
      detailCards.selectedBorder === '1px' &&
      detailCards.unselectedBorder === '1px' &&
      detailCards.selectedChecks >= 1 &&
      detailCards.unselectedChecks === 0,
    JSON.stringify(detailCards),
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-params-detail${themeSuffix}.png` })
  await page.locator('[data-ecommerce-mode="product-retouch"]').click()
  rec(
    g,
    '★ 产品精修展示 5 个精修方向',
    (await page.locator('[data-ecommerce-option^="retouch-"]').count()) === 5 &&
      (await page.locator('[data-param-section="common"]').count()) === 0,
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-params-retouch${themeSuffix}.png` })
  await page.locator('[data-ecommerce-mode="product-recolor"]').click()
  await page.locator('[data-ecommerce-color]').click()
  const ecommerceColorPicker = page.locator('[data-color-picker-target="ecommerce-recolor"]')
  await ecommerceColorPicker.locator('[data-color-hex-input]').fill('123456')
  await ecommerceColorPicker.locator('[data-color-confirm]').click()
  rec(
    g,
    '★ 产品换色保留颜色与容差参数',
    (await page.locator('[data-ecommerce-color]').count()) === 1 &&
      (await page.locator('[data-ecommerce-color-tolerance]').count()) === 1 &&
      (await page.locator('[data-ecommerce-color-hex]').innerText()).trim() === '#123456' &&
      (await page.locator('[data-param-section="selling"]').count()) === 0,
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-params-recolor${themeSuffix}.png` })

  await page.locator('[data-ecommerce-category="wear"]').click()
  await page
    .locator('[data-ecommerce-mode-params="wear-set"]')
    .waitFor({ state: 'visible', timeout: 5000 })
  rec(
    g,
    '★ 穿戴品类展示参考中的服装生成类型',
    (await page.locator('[data-ecommerce-mode-params="wear-set"]').count()) === 1 &&
      (await page.locator('[data-ecommerce-option^="wear-"]').count()) >= 6 &&
      (await page.locator('[data-ecommerce-option-hint]').count()) === 5 &&
      (await page.locator('[data-ecommerce-platform]').count()) === 0 &&
      (await page.locator('[data-ecommerce-ratio]').count()) === 0 &&
      (await page.locator('[data-ecommerce-language]').count()) === 1,
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-params-wear${themeSuffix}.png` })

  await page.locator('[data-ecommerce-category="product"]').click()
  await page.locator('[data-ecommerce-mode="product-set"]').click()
  await page.locator('[data-ecommerce-note]').fill('突出商品材质与工艺细节；慢速测试图')
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(350)
  const confirmText = await page.locator('[data-ecommerce-confirm]').innerText().catch(() => '')
  rec(g, '★★ 自定义套图按 2 张进入二次确认', /2\s*张/.test(confirmText), confirmText.replace(/\n/g, ' | '))
  rec(
    g,
    '★★ 点击生成前说明会先分析商品图并写逐张提示词',
    /先生成整批方案/.test(confirmText) && /逐张提示词/.test(confirmText),
    confirmText.replace(/\n/g, ' | '),
  )
  await page.evaluate(() => {
    window.__ecommerceStageEvents = []
    let last = ''
    const record = () => {
      const el = document.querySelector('[data-ecommerce-generation-stage]')
      if (!el) return
      const text = el.textContent?.replace(/\s+/g, ' ').trim() ?? ''
      const key = `${el.getAttribute('data-ecommerce-generation-stage')}|${text}`
      if (key === last) return
      last = key
      window.__ecommerceStageEvents.push(key)
    }
    new MutationObserver(record).observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['data-ecommerce-generation-stage'],
    })
    record()
  })
  await page.locator('[data-ecommerce-confirm-ok]').click()

  await page.waitForFunction(
    () => document.querySelector('[data-ecommerce-result-overlay="running"]'),
    null,
    { timeout: 10_000 },
  )
  const runningBefore = await page.evaluate(() => ({
    overlays: document.querySelectorAll('[data-ecommerce-result-overlay="running"]').length,
    orbits: document.querySelectorAll('[data-ecommerce-result-overlay="running"] [data-ecommerce-result-orbit]').length,
    trays: document.querySelectorAll('[data-ecommerce-running-tray]').length,
    insideItems: [...document.querySelectorAll('[data-ecommerce-result-overlay="running"]')].every(
      (el) => !!el.closest('[data-ecommerce-workbench-item]'),
    ),
    insideViewport: (() => {
      const workbench = document.querySelector('[data-ecommerce-workbench]')?.getBoundingClientRect()
      if (!workbench) return false
      return [...document.querySelectorAll('[data-ecommerce-result-overlay="running"]')].every((el) => {
        const rect = el.getBoundingClientRect()
        return (
          rect.right >= workbench.left &&
          rect.left <= workbench.right &&
          rect.bottom >= workbench.top &&
          rect.top <= workbench.bottom
        )
      })
    })(),
    texts: [...document.querySelectorAll('[data-ecommerce-result-elapsed]')].map(
      (el) => el.textContent?.trim() ?? '',
    ),
  }))
  await sleep(1200)
  const runningAfter = await page.evaluate(() => ({
    texts: [...document.querySelectorAll('[data-ecommerce-result-elapsed]')].map(
      (el) => el.textContent?.trim() ?? '',
    ),
    done: document.querySelectorAll('[data-ecommerce-result][data-status="done"]').length,
  }))
  rec(
    g,
    '★★ 电商两张同时发请求，均显示与画布同源的旋转轨道',
    runningBefore.overlays === 2 &&
      runningBefore.orbits === 2 &&
      runningBefore.trays === 0 &&
      runningBefore.insideItems &&
      runningBefore.insideViewport &&
      runningBefore.texts.some((text) => text.startsWith('生成中')) &&
      (runningAfter.texts.some((text) => /生成中 [1-9]\d*s/.test(text)) ||
        runningAfter.done === 2),
    JSON.stringify({ runningBefore, runningAfter }),
  )
  const runningTask = (await sharedRows(page, 'ecommerceTasks'))
    .filter((row) => row.projectId === page.url().split('/ecommerce/')[1]?.split('?')[0])
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0]
  const runningResults = (await sharedRows(page, 'ecommerceResults'))
    .filter((row) => row.taskId === runningTask?.id)
    .sort((a, b) => Number(a.position) - Number(b.position))
  const runningGeometry = await page.evaluate(() =>
    [...document.querySelectorAll('[data-ecommerce-result-record-id]')]
      .map((el) => ({
        id: el.getAttribute('data-ecommerce-result-record-id') ?? '',
        y: Number(el.getAttribute('data-item-y')),
        width: Number(el.getAttribute('data-item-width')),
        height: Number(el.getAttribute('data-item-height')),
      }))
      .sort((a, b) => a.y - b.y),
  )
  const runningRatiosMatch = runningResults.every((row) => {
    const geometry = runningGeometry.find((item) => item.id === row.id)
    if (!geometry || !row.ratio) return false
    const [w, h] = String(row.ratio).split(':').map(Number)
    return w > 0 && h > 0 && Math.abs(geometry.width / geometry.height - w / h) < 0.02
  })
  rec(
    g,
    '★★ 占位阶段就使用逐张策划比例，且同任务图片之间没有空隙',
    runningResults.length === 2 &&
      runningRatiosMatch &&
      runningGeometry.every(
        (item, index) =>
          index === 0 ||
          item.y === runningGeometry[index - 1].y + runningGeometry[index - 1].height,
      ),
    JSON.stringify({ results: runningResults.map((row) => row.ratio), runningGeometry }),
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-running${themeSuffix}.png` })

  const done = await page
    .waitForFunction(
      () => document.querySelectorAll('[data-ecommerce-result][data-status="done"]').length === 2,
      null,
      { timeout: 40_000 },
    )
    .then(() => true)
    .catch(() => false)
  const projectId = page.url().split('/ecommerce/')[1]?.split('?')[0] ?? ''
  const task = (await sharedRows(page, 'ecommerceTasks'))
    .filter((row) => row.projectId === projectId)
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0]
  const stageEvents = await page.evaluate(() => window.__ecommerceStageEvents ?? [])
  const generatedResults = (await sharedRows(page, 'ecommerceResults'))
    .filter((row) => row.projectId === projectId && row.taskId === task?.id)
    .sort((a, b) => Number(a.position) - Number(b.position))
  const finalPrompts = generatedResults
    .map((row) => row.prompt)
    .filter((prompt) => typeof prompt === 'string')
  const phaseSeen = (phase) =>
    stageEvents.some((event) => event.startsWith(`${phase}|`))
  rec(
    g,
    '★★★ 点击后真实展示分析商品、写提示词、建立结果记录、逐张生成与完成阶段',
    ['analyze', 'prompts', 'workflow', 'generate', 'done'].every(phaseSeen),
    stageEvents.join(' → '),
  )
  rec(
    g,
    '★★★ 商品原图确实随对话送达方案模型，而不是只传文件名',
    stageEvents.some((event) => /已查看随附商品图：/.test(event)),
    stageEvents.find((event) => /已查看随附商品图：/.test(event)) ?? '未记录到素材回执',
  )
  rec(
    g,
    '★★★ 结果行只收最终视觉提示词：逐张不同且不再夹带策划字段',
    finalPrompts.length === 2 &&
      new Set(finalPrompts).size === 2 &&
      finalPrompts.every(
        (prompt) =>
          prompt.includes('专业电商商业摄影') &&
          !/套图结构：|输出：\d+ 张|同批：|目标平台：|硬约束：/.test(prompt),
      ),
    JSON.stringify(finalPrompts),
  )
  rec(
    g,
    '★★★ 智能比例逐张落到结果：类型、真实比例、视觉系统都可追溯',
    generatedResults.length === 2 &&
      generatedResults.every(
        (row) =>
          typeof row.shotTitle === 'string' &&
          (row.ratio === '1:1' || row.ratio === '4:3') &&
          typeof row.visualSystem === 'string' &&
          row.visualSystem.includes('商业视觉'),
      ),
    JSON.stringify({
      results: generatedResults.map((row) => ({
        title: row.shotTitle,
        ratio: row.ratio,
        visual: row.visualSystem,
      })),
    }),
  )
  rec(
    g,
    '★★★ 新参数区真实落库并生成：2 张 / 自定义数量 / 生成模型解析',
    done &&
      task?.request?.count === 2 &&
      task?.request?.modeOptions?.setStrategy === 'custom' &&
      task?.request?.modeOptions?.setCounts?.whiteBg === 2 &&
      typeof task?.request?.modePrompt === 'string' &&
      task.request.modePrompt.includes('自定义各类型数量') &&
      task?.request?.resolution === '4K' &&
      task?.request?.quality === 'high' &&
      typeof task?.request?.resolvedModel === 'string',
    `done=${done} count=${task?.request?.count ?? '无'} resolution=${task?.request?.resolution ?? '无'} quality=${task?.request?.quality ?? '无'} options=${JSON.stringify(task?.request?.modeOptions ?? null)}`,
  )
  rec(
    g,
    '★★ 生成结果卡不再显示整行文字操作',
    (await page.locator('[data-ecommerce-result]').evaluateAll((els) =>
      els.every(
        (el) =>
          !el.textContent?.includes('下载') &&
          !el.textContent?.includes('收藏到素材库'),
      ),
    )) &&
      (await page.locator('[data-ecommerce-result-select]').count()) === 0,
  )

  const failedResult = (await sharedRows(page, 'ecommerceResults'))
    .filter((row) => row.projectId === projectId && row.status === 'done')
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))[0]
  const failureReason =
    '生成失败：服务端返回了无法解析的响应，请检查渠道返回格式；这是一段用于验证长错误不会溢出的说明文字。'
  const markResultFailed = async (result, version) => {
    await sharedPut(page, 'runRecords', {
      id: `smoke-ecommerce-failed-${version}-${Date.now()}`,
      projectId,
      nodeId: result.nodeId,
      version,
      createdAt: Date.now(),
      status: 'failed',
      inputs: [],
      params: { model: result.model ?? 'mock-image-1' },
      outputHashes: [],
      fingerprint: `smoke-failed-${version}`,
      taskId: 'smoke-ecommerce-engine-task',
      durationMs: 1200,
      sentChannelId: task?.request?.resolvedChannelId ?? undefined,
      sentModel: 'mock-image-1',
      errorText: failureReason,
    })
    const stale = { ...result, status: 'running', updatedAt: Date.now() }
    delete stale.errorText
    await sharedPut(page, 'ecommerceResults', stale)
  }
  if (failedResult) {
    /**
     * 先离开电商页再写测试失败记录。
     * 页面离场会 flush 自己的内存快照；边开着页边从外部写库，reload 前的离场写回
     * 会把刚塞进去的 failed 覆盖回 done——这正是旧冒烟曾出现的假超时。
     */
    await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
    await page.locator('[data-ecommerce-workbench]').waitFor({ state: 'detached' })
    await markResultFailed(failedResult, 999)
  }
  await page.goto(`${BASE}/ecommerce/${projectId}`, { waitUntil: 'networkidle' })
  await page.locator('[data-ecommerce-workbench]').waitFor({ state: 'visible', timeout: 15000 })
  const firstFailureLoaded = await page
    .waitForFunction(
      () => document.querySelector('[data-ecommerce-result][data-status="failed"]'),
      null,
      { timeout: 30_000 },
    )
    .then(() => true)
    .catch(() => false)
  if (!firstFailureLoaded) {
    const diagnostic = await page.evaluate(() => ({
      url: location.href,
      cards: [...document.querySelectorAll('[data-ecommerce-result]')].map((node) => ({
        id: node.getAttribute('data-ecommerce-result-id'),
        status: node.getAttribute('data-status'),
        text: node.textContent?.trim().slice(0, 120),
      })),
      body: document.body.textContent?.replace(/\s+/g, ' ').slice(0, 300),
    }))
    throw new Error(`首次失败态未出现：${JSON.stringify(diagnostic)}`)
  }
  await page.waitForFunction(
    () => {
      const reason = document.querySelector('[data-ecommerce-result-error]')?.textContent ?? ''
      return reason.includes('无法解析的响应')
    },
    null,
    { timeout: 5000 },
  ).catch(() => {})
  const failedOverlay = await page.evaluate(() => {
    const overlay = document.querySelector(
      '[data-ecommerce-result][data-status="failed"] [data-ecommerce-result-overlay="failed"]',
    )
    const card = overlay?.closest('[data-ecommerce-result]')
    const reason = overlay?.querySelector('[data-ecommerce-result-error]')
    if (!overlay || !card || !reason) return null
    const overlayRect = overlay.getBoundingClientRect()
    const cardRect = card.getBoundingClientRect()
    return {
      role: overlay.getAttribute('role'),
      reason: reason.textContent?.trim() ?? '',
      inside:
        overlayRect.left >= cardRect.left - 1 &&
        overlayRect.right <= cardRect.right + 1 &&
        overlayRect.top >= cardRect.top - 1 &&
        overlayRect.bottom <= cardRect.bottom + 1,
      wrapped: reason.scrollWidth <= reason.clientWidth + 1,
    }
  })
  rec(
    g,
    '★★ 失败结果在卡片中央显示可读原因，长文本不溢出',
    !!failedResult &&
      failedOverlay?.role === 'alert' &&
      failedOverlay.reason.includes('无法解析的响应') &&
      failedOverlay.inside &&
      failedOverlay.wrapped,
    JSON.stringify(failedOverlay),
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-failed${themeSuffix}.png` })
  await page.locator('[data-ecommerce-workbench-log-toggle]').click()
  await page.locator('[data-ecommerce-run-record]').first().waitFor({ state: 'visible', timeout: 5000 })
  const runLog = await page.evaluate(() => {
    const records = [...document.querySelectorAll('[data-ecommerce-run-record]')]
    const failed = records.find((node) => node.getAttribute('data-status') === 'failed')
    return {
      count: records.length,
      failedText: failed?.textContent?.trim() ?? '',
    }
  })
  rec(
    g,
    '★★★ 电商日志按每次 API 调用列出状态、模型与真实失败原因',
    runLog.count >= 2 &&
      runLog.failedText.includes('失败') &&
      runLog.failedText.includes('mock-image-1') &&
      runLog.failedText.includes('无法解析的响应'),
    JSON.stringify(runLog),
  )
  await page.locator('[data-ecommerce-workbench-log-toggle]').click()
  if (failedResult) {
    const retryButton = page.locator(
      `[data-ecommerce-retry-failed="${failedResult.nodeId}"]`,
    )
    const retryButtonVisible =
      (await retryButton.count()) === 1 && (await retryButton.isVisible())
    if (retryButtonVisible) {
      await retryButton.click()
      const retryStarted = await page
        .waitForFunction(
          (nodeId) =>
            !!document.querySelector(
              `[data-ecommerce-result-id="${nodeId}"][data-status="running"]`,
            ),
          failedResult.nodeId,
          { timeout: 5000 },
        )
        .then(() => true)
        .catch(() => false)
      const retryDone = retryStarted
        ? await page
            .waitForFunction(
              (nodeId) =>
                !!document.querySelector(
                  `[data-ecommerce-result-id="${nodeId}"][data-status="done"]`,
                ),
              failedResult.nodeId,
              { timeout: 20000 },
            )
            .then(() => true)
            .catch(() => false)
        : false
      rec(
        g,
        '★★ 失败结果可原地重新生成：先进入生成中，完成后回到成功结果',
        retryButtonVisible && retryStarted && retryDone,
        `visible=${retryButtonVisible} running=${retryStarted} done=${retryDone}`,
      )
    } else {
      rec(g, '★★ 失败结果可原地重新生成：先进入生成中，完成后回到成功结果', false, '未找到重新生成按钮')
    }
    const retrySucceededRow = (await sharedRows(page, 'ecommerceResults')).find(
      (row) => row.id === failedResult.id,
    )
    await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' })
    await page.locator('[data-ecommerce-workbench]').waitFor({ state: 'detached' })
    if (retrySucceededRow) await markResultFailed(retrySucceededRow, 1000)
    await page.goto(`${BASE}/ecommerce/${projectId}`, { waitUntil: 'networkidle' })
    await page.locator('[data-ecommerce-workbench]').waitFor({ state: 'visible', timeout: 15000 })
    const secondFailureLoaded = await page
      .waitForFunction(
        (nodeId) =>
          !!document.querySelector(
            `[data-ecommerce-result-id="${nodeId}"][data-status="failed"]`,
          ),
        failedResult.nodeId,
        { timeout: 30_000 },
      )
      .then(() => true)
      .catch(() => false)
    if (!secondFailureLoaded) {
      const diagnostic = await page.evaluate((nodeId) => ({
        url: location.href,
        nodeId,
        cards: [...document.querySelectorAll('[data-ecommerce-result]')].map((node) => ({
          id: node.getAttribute('data-ecommerce-result-id'),
          status: node.getAttribute('data-status'),
          text: node.textContent?.trim().slice(0, 120),
        })),
      }), failedResult.nodeId)
      throw new Error(`重试后再次失败态未出现：${JSON.stringify(diagnostic)}`)
    }
    await page.locator(`[data-ecommerce-remove-failed="${failedResult.nodeId}"]`).click()
    await page.waitForFunction(
      (resultId) =>
        !document.querySelector(`[data-ecommerce-result-id="${resultId}"]`),
      failedResult.nodeId,
      { timeout: 10000 },
    )
  }
  const failedRowsAfterRemove = failedResult
    ? (await sharedRows(page, 'ecommerceResults')).filter((row) => row.id === failedResult.id)
    : []
  const remainingRows = failedResult
    ? (await sharedRows(page, 'ecommerceResults')).filter(
        (row) => row.taskId === failedResult.taskId,
      )
    : []
  await page.waitForFunction(
    () => document.querySelectorAll('[data-ecommerce-result][data-status="done"]').length >= 1,
    null,
    { timeout: 5000 },
  ).catch(() => {})
  rec(
    g,
    '★★ 失败结果可移除记录，不删除同批成功结果',
    !!failedResult &&
      failedRowsAfterRemove.length === 0 &&
      remainingRows.some((row) => row.status === 'done'),
    `剩余失败记录=${failedRowsAfterRemove.length} 同批成功=${remainingRows.filter((row) => row.status === 'done').length}`,
  )
  if (failedResult) {
    const tasksBeforeNewRun = (await sharedRows(page, 'ecommerceTasks')).filter(
      (row) => row.projectId === projectId,
    ).length
    await page.locator('[data-ecommerce-generate]').click()
    await page.locator('[data-ecommerce-confirm-ok]').click()
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const count = (await sharedRows(page, 'ecommerceTasks')).filter(
        (row) => row.projectId === projectId,
      ).length
      if (count > tasksBeforeNewRun) break
      await sleep(250)
    }
    await sleep(1200)
    const returnedResults = (await sharedRows(page, 'ecommerceResults')).filter(
      (row) => row.id === failedResult.id,
    )
    const returnedItems = (await sharedRows(page, 'ecommerceCanvasItems')).filter(
      (row) => row.resultId === failedResult.id,
    )
    rec(
      g,
      '★★★ 已移除的失败记录在运行新任务后不会自动返回',
      returnedResults.length === 0 &&
        returnedItems.length === 0 &&
        (await page.locator(`[data-ecommerce-result-record-id="${failedResult.id}"]`).count()) === 0,
      `结果行=${returnedResults.length} 工作台对象=${returnedItems.length}`,
    )
  }
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await page.screenshot({ path: `${OUT}/164-ecommerce-params-replica${themeSuffix}.png` })
  await page.setViewportSize({ width: 1024, height: 768 })
  await sleep(300)
  rec(
    g,
    '★ 1024×768 仍为三栏且无页面横向溢出',
    (await page.locator('[data-ecommerce-categories]').isVisible()) &&
      (await page.locator('[data-ecommerce-results]').isVisible()) &&
      (await page.locator('[data-ecommerce-form]').isVisible()) &&
      (await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)),
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-params-1024${themeSuffix}.png` })
  await page.setViewportSize({ width: 900, height: 700 })
  await sleep(300)
  const scrollbarEdge = await page.evaluate(() => {
    const form = document.querySelector('[data-ecommerce-form]')
    const scroller = form?.querySelector(':scope > div')
    if (!form || !scroller) return null
    const formRect = form.getBoundingClientRect()
    const scrollRect = scroller.getBoundingClientRect()
    return {
      overflow: scroller.scrollHeight > scroller.clientHeight,
      rightGap: Math.abs(formRect.right - scrollRect.right),
      barWidth: getComputedStyle(scroller, '::-webkit-scrollbar').width,
      scrollHeight: scroller.scrollHeight,
      clientHeight: scroller.clientHeight,
    }
  })
  rec(
    g,
    '★★ 参数栏滚动条贴面板最右沿，不使用原生粗条',
    !!scrollbarEdge &&
      scrollbarEdge.overflow &&
      scrollbarEdge.rightGap <= 1 &&
      scrollbarEdge.barWidth === '4px',
    JSON.stringify(scrollbarEdge),
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-scrollbar-edge${themeSuffix}.png` })
  await page.setViewportSize({ width: 760, height: 900 })
  await sleep(300)
  rec(
    g,
    '★ 760×900 按品类 → 产物 → 参数堆叠且无页面横向溢出',
    (await page.locator('[data-ecommerce-categories]').isVisible()) &&
      (await page.locator('[data-ecommerce-results]').isVisible()) &&
      (await page.locator('[data-ecommerce-form]').isVisible()) &&
      (await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)),
  )
  await page.screenshot({ path: `${OUT}/164-ecommerce-params-760${themeSuffix}.png` })
  await ctx.close()
}
// ────────────────────────────────────────────────────────────
// G160 电商批量 AI 编辑：多选结果 → 逐张独立新批次，原结果不覆盖
// ────────────────────────────────────────────────────────────
async function g160(browser) {
  const g = 'G160 电商批量 AI 编辑'
  const ctx = await newCtx(browser)
  const page = await ctx.newPage()
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)))

  await configureMockChannel(page, { isolate: true })
  await sleep(600)
  await page.goto(`${BASE}/ecommerce`, { waitUntil: 'networkidle' })
  await sleep(600)
  await page.locator('[data-ecommerce-create]').click()
  await page.waitForURL(/\/ecommerce\/proj_/)
  const projectId = /\/ecommerce\/([^/?]+)/.exec(page.url())?.[1] ?? ''
  await sleep(900)
  await page.locator('[data-ecommerce-product-input]').setInputFiles({
    name: 'batch-edit-source.png',
    mimeType: 'image/png',
    buffer: solidPngBuffer(64, 64, [90, 160, 210]),
  })
  await sleep(1500)
  await page.locator('[data-ecommerce-count]').fill('2')
  await page.locator('[data-ecommerce-generate]').click()
  await sleep(350)
  await page.locator('[data-ecommerce-confirm-ok]').click()
  const twoDone = await page
    .waitForFunction(
      () => document.querySelectorAll('[data-ecommerce-result][data-status="done"]').length === 2,
      null,
      { timeout: 40000 },
    )
    .then(() => true)
    .catch(() => false)
  rec(g, '★★ 先跑出两张原结果', twoDone, `结果=${await page.locator('[data-ecommerce-result]').count()}`)

  const projectTasks = async () =>
    (await sharedRows(page, 'ecommerceTasks')).filter((row) => row.projectId === projectId)
  const projectResults = async () =>
    (await sharedRows(page, 'ecommerceResults')).filter((row) => row.projectId === projectId)
  const tasksBefore = await projectTasks()
  const resultsBefore = await projectResults()
  const originals = new Map(
    resultsBefore
      .filter((row) => row.status === 'done')
      .map((row) => [row.id, row.assetHash ?? '']),
  )

  await page.locator('[data-ecommerce-select-all]').click()
  const allSelected = await page.locator('[data-ecommerce-result-select]:checked').count()
  rec(g, '★ 全选已完成只选中完成结果', allSelected === 2, `已选=${allSelected}`)
  const selectedHashes = [...originals.values()].filter(Boolean)
  await page.locator('[data-ecommerce-save-selected]').click()
  await sleep(900)
  const libraryRowsAfterBatch = await sharedRows(page, 'assetLibrary')
  rec(
    g,
    '★ 收藏所选把两张结果都写入素材库',
    selectedHashes.length === 2 &&
      selectedHashes.every((hash) =>
        libraryRowsAfterBatch.some((row) => row.hash === hash),
      ),
    `收藏=${selectedHashes.filter((hash) => libraryRowsAfterBatch.some((row) => row.hash === hash)).length}/2`,
  )
  const selectedDownload = page
    .waitForEvent('download', { timeout: 10000 })
    .catch(() => null)
  await page.locator('[data-ecommerce-download-selected]').click()
  rec(g, '★ 下载所选入口触发真实下载', !!(await selectedDownload))
  await sleep(600)
  await page.locator('[data-ecommerce-clear-selection]').click()
  rec(
    g,
    '★ 取消选择后批量入口消失',
    (await page.locator('[data-ecommerce-batch-edit]').count()) === 0 &&
      (await page.locator('[data-ecommerce-result-select]:checked').count()) === 0,
  )

  const boxes = page.locator('[data-ecommerce-result-select]')
  await boxes.nth(0).check()
  await boxes.nth(1).check()
  const batchButtonText = await page.locator('[data-ecommerce-batch-edit]').innerText()
  rec(
    g,
    '★★ 两张结果可多选，批量入口显示选中数量',
    /批量 AI 编辑（2）/.test(batchButtonText),
    batchButtonText,
  )

  await page.locator('[data-ecommerce-batch-edit]').click()
  const dialog = page.locator('[data-ecommerce-batch-edit-dialog]')
  await dialog.waitFor({ state: 'visible', timeout: 5000 })
  const dialogText = await dialog.innerText()
  rec(
    g,
    '★★ 批量编辑确认明确写出 2 次真实用量，且每张都会保留原结果',
    /2\s*次真实用量/.test(dialogText) && /原结果全部保留/.test(dialogText),
    dialogText.replace(/\n/g, ' | ').slice(0, 140),
  )
  await page.locator('[data-ecommerce-batch-edit-reference-input]').setInputFiles({
    name: 'batch-reference.png',
    mimeType: 'image/png',
    buffer: solidPngBuffer(48, 48, [80, 180, 140]),
  })
  await page
    .waitForFunction(
      () => {
        const img = document.querySelector('[data-ecommerce-batch-edit-reference-preview] img')
        return !!img && img.complete && img.naturalWidth > 0
      },
      null,
      { timeout: 5000 },
    )
    .catch(() => {})
  await page.locator('[data-ecommerce-batch-edit-preset="white-bg"]').click()
  await page
    .locator('[data-ecommerce-batch-edit-model]')
    .selectOption('全能图片X-3（图生图）')
  const instruction =
    '只把每一张的背景都换成浅灰摄影棚背景，产品、构图和画面文字保持不变'
  await page.locator('[data-ecommerce-batch-edit-instruction]').fill(instruction)
  await page.locator('[data-ecommerce-batch-edit-submit]').click()

  let tasksAfter = tasksBefore
  let resultsAfter = resultsBefore
  let editTasks = []
  for (let i = 0; i < 180; i += 1) {
    tasksAfter = await projectTasks()
    resultsAfter = await projectResults()
    editTasks = tasksAfter.filter((row) => row.request?.usage === 'edit')
    if (
      editTasks.length >= 2 &&
      editTasks.every(
        (task) =>
          resultsAfter.find((row) => row.taskId === task.id)?.status === 'done',
      )
    ) {
      break
    }
    await sleep(200)
  }

  const editResults = editTasks.flatMap((task) =>
    resultsAfter.filter((row) => row.taskId === task.id),
  )
  const originalsUntouched =
    originals.size === 2 &&
    [...originals].every(([id, hash]) => {
      const row = resultsAfter.find((item) => item.id === id)
      return row?.status === 'done' && row.assetHash === hash
    })
  rec(
    g,
    '★★★ 批量编辑生成两张独立新结果，而不是把多张塞进同一个任务',
    editTasks.length === 2 &&
      editResults.length === 2 &&
      editResults.every((row) => row.status === 'done' && !!row.assetHash),
    `编辑任务=${editTasks.length} 编辑结果=${editResults.length} 状态=${editResults.map((r) => r.status).join(',')}`,
  )
  rec(
    g,
    '★★★ 两张原结果的 hash 与完成状态都保持不变',
    originalsUntouched,
    [...originals].map(([id, hash]) => `${id.slice(-6)}=${hash.slice(0, 6)}`).join(' / '),
  )
  rec(
    g,
    '★★ 两张编辑任务都保存了同一条批量要求',
    editTasks.every(
      (task) =>
        task.request?.note === instruction &&
        task.request?.model === '全能图片X-3（图生图）' &&
        Array.isArray(task.request?.referenceNodeIds) &&
        task.request.referenceNodeIds.length === 1,
    ),
    `参考图=${editTasks.map((task) => task.request?.referenceNodeIds?.length ?? 0).join(',')}`,
  )

  const tasksBeforeUpscale = await projectTasks()
  const resultsBeforeUpscale = await projectResults()
  const originalNodeIds = resultsBefore
    .filter((row) => row.status === 'done')
    .map((row) => String(row.nodeId))
  const originalTaskId = String(
    resultsBefore.find((row) => row.status === 'done')?.taskId ?? '',
  )
  if (originalTaskId) {
    await page.locator(`[data-ecommerce-task="${originalTaskId}"]`).click()
    await page
      .locator(`[data-ecommerce-result-select="${originalNodeIds[0]}"]`)
      .waitFor({ state: 'attached', timeout: 8000 })
      .catch(() => {})
  }
  for (const nodeId of originalNodeIds) {
    await page.locator(`[data-ecommerce-result-select="${nodeId}"]`).check()
  }
  const batchUpscaleEntry = page.locator('[data-ecommerce-upscale-selected]')
  rec(
    g,
    '★★ 所选结果出现批量超清入口，并显示真实选中数量',
    (await batchUpscaleEntry.count()) === 1 &&
      /超清所选（2）/.test(await batchUpscaleEntry.innerText()),
    `入口=${await batchUpscaleEntry.innerText().catch(() => '无')}`,
  )
  await batchUpscaleEntry.click()
  const batchUpscaleDialog = page.locator('[data-ecommerce-upscale-dialog]')
  await batchUpscaleDialog.waitFor({ state: 'visible', timeout: 5000 })
  rec(
    g,
    '★★ 批量超清确认明确写出 2 次真实用量',
    /2\s*次真实用量/.test(await batchUpscaleDialog.innerText()) &&
      /本次处理\s*2\s*张/.test(
        await page.locator('[data-ecommerce-upscale-count]').innerText(),
      ),
    (await batchUpscaleDialog.innerText()).replace(/\n/g, ' | ').slice(0, 160),
  )
  await page.locator('[data-ecommerce-upscale-submit]').click()

  let tasksAfterUpscale = tasksBeforeUpscale
  let resultsAfterUpscale = resultsBeforeUpscale
  let batchUpscaleTasks = []
  for (let i = 0; i < 180; i += 1) {
    tasksAfterUpscale = await projectTasks()
    resultsAfterUpscale = await projectResults()
    const beforeIds = new Set(tasksBeforeUpscale.map((row) => row.id))
    batchUpscaleTasks = tasksAfterUpscale.filter(
      (row) => !beforeIds.has(row.id) && row.request?.scale === '4x',
    )
    if (
      batchUpscaleTasks.length >= 2 &&
      batchUpscaleTasks.every(
        (task) =>
          resultsAfterUpscale.find((row) => row.taskId === task.id)?.status === 'done',
      )
    ) {
      break
    }
    await sleep(200)
  }
  const originalSources = new Set(resultsBefore.map((row) => row.id))
  rec(
    g,
    '★★★ 批量超清逐张创建独立任务，两张原结果 hash 与状态不变',
    batchUpscaleTasks.length === 2 &&
      batchUpscaleTasks.every((task) => originalSources.has(task.sourceResultId)) &&
      [...originals].every(([id, hash]) => {
        const row = resultsAfterUpscale.find((item) => item.id === id)
        return row?.status === 'done' && row.assetHash === hash
      }),
    `超清任务=${batchUpscaleTasks.length} 来源=${batchUpscaleTasks.map((task) => task.sourceResultId).join(',')}`,
  )
  rec(
    g,
    '★★ 批量超清完成后清空选择，避免重复付费',
    (await page.locator('[data-ecommerce-upscale-selected]').count()) === 0 &&
      (await page.locator('[data-ecommerce-result-select]:checked').count()) === 0,
  )

  await page.screenshot({ path: `${OUT}/160-g160-batch-edit.png` })
  rec(g, '无未捕获异常', pageErrors.length === 0, pageErrors.join(' | '))
  await ctx.close()
}

export {
  g116,
  g166,
  g167,
  g134,
  g135,
  g136,
  g137,
  g139,
  g140,
  g147,
  g148,
  g159,
  g161,
  g164,
  g160,
}
