import { describe, expect, it, beforeEach } from 'vitest'
import { allSpecs, registerAllSpecs } from '../../../domain/canvas/nodeSpecs'
import { AGENT_NODE_TYPES } from '../../../domain/agent/plan'
import {
  buildAgentSystemPrompt,
  buildAgentSystemPromptWithContext,
  buildLightAgentSystemPrompt,
  buildCanvasVocabulary,
  buildCurrentState,
  looksLikePreserveRequest,
  looksLikeStyleOnlyRequest,
  looksLikeCombineRequest,
  expectsPerImageFlows,
  summarizeForPrompt,
} from './agentSystemPrompt'

/**
 * 系统提示词（设计文档 §4.1）。
 *
 * 核心断言是**词表从 `nodeSpecs` 生成**：类型清单与规格表逐一对得上，
 * 融合节点的 `patch` 口也必须出现 —— 少了它，模型永远接不上局部修改图那条线。
 */

beforeEach(() => registerAllSpecs())

describe('画布词表', () => {
  const allowed: ReadonlySet<string> = new Set(AGENT_NODE_TYPES)
  it('★★ 只公布计划校验支持的节点类型（包括节点规格，不手写第二份）', () => {
    const vocab = buildCanvasVocabulary()
    for (const spec of allSpecs()) {
      if (allowed.has(spec.type)) expect(vocab).toContain(`${spec.type}（${spec.label}）`)
      else expect(vocab).not.toContain(`${spec.type}（${spec.label}）`)
    }
  })

  it('★★ 融合节点的 patch 口要报出来，并说清在哪一侧', () => {
    const vocab = buildCanvasVocabulary()
    expect(vocab).toContain('patch')
    expect(vocab).toContain('右侧')
  })

  it('★ 每种节点都写明「能接的上游」，且与其规格一致', () => {
    const vocab = buildCanvasVocabulary()
    for (const spec of allSpecs().filter((spec) => allowed.has(spec.type))) {
      const line = vocab.split('\n').find((l) => l.includes(`${spec.type}（${spec.label}）`))
      const next = vocab.split('\n')[vocab.split('\n').indexOf(line!) + 1]!
      for (const up of spec.accepts.upstream.filter((up) => allowed.has(up))) expect(next).toContain(up)
    }
  })

  /**
   * 用户 2026-10-04 的事故：「结构全对、但是没有提示词」—— 模型把正文写进了
   * `data.prompt`，而提示词节点读的是 `data.text`。原词表只说类型 / 上游 / 端口，
   * **一个字没提 data 里该写什么键**，模型只能猜。
   */
  it('★★ data 字段与「正文写在哪个键」都报出来（别让模型猜字段名）', () => {
    const vocab = buildCanvasVocabulary()
    expect(vocab).toContain('data 字段')
    expect(vocab).toContain('正文写在 data.text')
    expect(vocab).toContain('正文写在 data.prompt')
  })

  /**
   * 用户 2026-10-04 第二次事故：「自检没有通过，比例不是按照我的要求」——
   * 原始计划里模型写的是 `aspectRatio: "1:1"`，而画布读 `data.ratio`，
   * 于是比例落回默认配方（9:16），出图 1152×2048。
   *
   * 根因是**生成参数的键名从来没进过词表**（它们不在 `createDefaultData()` 里），
   * 模型只能按自己的习惯起名。词表得把白名单里的键逐个报出来。
   */
  it('★★ 生成参数的键名也要报出来，并点名「比例是 data.ratio」', () => {
    const vocab = buildCanvasVocabulary()
    expect(vocab).toContain('生成参数')
    expect(vocab).toContain('ratio')
    expect(vocab).toContain('resolution')
    expect(vocab).toContain('aspectRatio')
  })

  it('tells the model that automatic mode keeps plan confirmation and destructive confirmations for the user', () => {
    const prompt = buildAgentSystemPromptWithContext(
      { nodes: [], edges: [] },
      undefined,
      { autoRun: true },
    )
    expect(prompt).toContain('当前为自动执行模式')
    expect(prompt).toContain('计划确认必须由用户亲自完成')
    expect(prompt).toContain('自动模式不会代替用户点确认')
    expect(prompt).toContain('标记了 `requiresConfirmation:true` 的步骤仍要')
    expect(prompt).toContain('破坏性或长期副作用仍必须等待用户亲自确认')
  })

  it('用户要求整组统一比例时，提示词要求每个生成节点写同一个 ratio', () => {
    const prompt = buildAgentSystemPromptWithContext(
      { nodes: [], edges: [] },
      undefined,
      { uniformImageRatio: '1:1' },
    )
    expect(prompt).toContain('本轮固定输出比例')
    expect(prompt).toContain('整组图片统一为 1:1')
    expect(prompt).toContain('所有新建生成节点的 `data.ratio` 必须写这个值')
  })

  it('电商图片任务写入统一锚点和文字排版硬约束', () => {
    const prompt = buildAgentSystemPromptWithContext(
      { nodes: [], edges: [] },
      undefined,
      {
        ecommerceArtDirection: true,
        ecommerceTypographyRequired: true,
      },
    )
    expect(prompt).toContain('电商视觉硬约束')
    expect(prompt).toContain('先建立产品锚点或首屏 KV')
    expect(prompt).toContain('每个非白底 / 非抠图的生成提示词')
  })

  it('显式参考分析失败时禁止 applyPlan 与生成', () => {
    const prompt = buildAgentSystemPromptWithContext(
      { nodes: [], edges: [] },
      undefined,
      { referenceAnalysisBlocked: ['ref-1'] },
    )
    expect(prompt).toContain('参考分析失败，禁止继续创建或生成')
    expect(prompt).toContain('不得调用 `applyPlan`、`runNode`、`runFrom`')
    expect(prompt).toContain('跳过参考分析继续')
  })
})

describe('本次现状', () => {
  it('空画布如实说空', () => {
    expect(buildCurrentState({ nodes: [], edges: [] })).toContain('（空画布）')
  })

  it('★ 报出节点数与连线数，并标出哪些已出图', () => {
    const s = summarizeForPrompt([
      {
        id: 'n1',
        projectId: 'p',
        type: 'generation',
        parentId: null,
        x: 0,
        y: 0,
        w: 10,
        h: 10,
        title: '生成',
        disabled: false,
        data: { assetHash: 'h' },
      } as never,
    ])
    const text = buildCurrentState(s)
    expect(text).toContain('1 个节点')
    expect(text).toContain('已出图')
    expect(text).toContain('@ (0, 0) 10×10')
  })

  it('★ 继承来的参数要标明「用户说了就以他说的为准」（优先级，§11）', () => {
    const text = buildCurrentState({ nodes: [], edges: [] }, { ratio: '16:9', count: 4 })
    expect(text).toContain('ratio: 16:9')
    expect(text).toContain('count: 4')
    expect(text).toContain('以他说的为准')
  })

  it('★ 没继承值时那一节不出现（不留空标题）', () => {
    expect(buildCurrentState({ nodes: [], edges: [] })).not.toContain('之前用过的参数')
  })
})

describe('组装', () => {
  it('三段都在，且硬规则里写明了「花钱要等确认」', () => {
    const p = buildAgentSystemPrompt({ nodes: [], edges: [] })
    expect(p).toContain('空界')
    expect(p).toContain('## 画布上有哪些节点')
    expect(p).toContain('## 现在这张画布上有什么')
    expect(p).toContain('让用户确认')
    for (const tool of [
      'readGraph',
      'moveNodes',
      'arrangeNodes',
      'deleteEdges',
      'compareNodes',
      'sliceImage',
      'splitGrid',
      'proposeTaskPlan',
      'updateTaskStep',
      'requestTaskConfirmation',
      'visualReview',
      'researchDesign',
    ]) {
      expect(p).toContain(tool)
    }
    expect(p).toContain('视觉验收是只读检查')
    expect(p).toContain('缺少会改变结果、又无法从画布 / 参考 / 记忆判断的关键信息')
    expect(p).toContain('先调用 `askQuestions` 发问题卡一次问清')
    expect(p).toContain('用 `askQuestions` 问每张图怎么配合')
    expect(p).toContain('系统会先自动分析并写入用法；能判断分工就直接按用法用')
    expect(p).not.toContain('不要自己猜用途')
    expect(p).toContain('用户说「先定 Logo」时只做 Logo，出图后停下等用户确认')
    expect(p).toContain('不要只在正文里说')
    expect(p).toContain('一次只推进一个步骤')
    expect(p).toContain('purpose')
    expect(p).toContain('用户确认前不能写')
  })

  it('轻量提示词不加载完整画布词表，完整档仍保留词表', () => {
    const light = buildLightAgentSystemPrompt(
      { nodes: [], edges: [] },
      undefined,
      'simple_generate',
    )
    const full = buildAgentSystemPromptWithContext(
      { nodes: [], edges: [] },
      undefined,
      { requestMode: 'complex_plan', promptProfile: 'full' },
    )
    expect(light).not.toContain('## 画布上有哪些节点（唯一合法的类型清单）')
    expect(light).toContain('## 本次相关画布上下文')
    expect(full).toContain('## 画布上有哪些节点（唯一合法的类型清单）')
  })

  it('参考改图轻量档仍保留 attach 别名契约', () => {
    const light = buildAgentSystemPromptWithContext(
      { nodes: [], edges: [] },
      undefined,
      { requestMode: 'reference_edit', promptProfile: 'light' },
    )
    expect(light).toContain('attach.localId 要用独立参考别名')
    expect(light).toContain('ref1 → 新节点 localId')
    expect(light).toContain('绝不能把 attach.localId 写成新节点自己')
  })

  it('设计调研使用轻量档并明确公开来源边界', () => {
    const light = buildAgentSystemPromptWithContext(
      { nodes: [], edges: [] },
      undefined,
      { requestMode: 'design_research', promptProfile: 'light' },
    )
    expect(light).toContain('researchDesign')
    expect(light).toContain('公开 URL')
    expect(light).toContain('mode:"image" 成功时结果卡就是回答，不写正文')
    expect(light).toContain('web / mixed 才带来源链接')
    expect(light).not.toContain('## 画布上有哪些节点（唯一合法的类型清单）')
  })
})

/**
 * 素材段与技能段（设计文档 §8 / §14 M4）。
 *
 * 这两段是**界面上看不见的**：技能选没选中看得见，选了之后正文有没有真的发给模型
 * 看不见。所以它们必须有断言钉住 —— 「入口在」不等于「生效了」。
 */
describe('素材段与技能段', () => {
  const empty = { nodes: [], edges: [] }

  it('关闭画布巡检时追加明确禁令，避免模型按旧规则凭空调用', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      canvasReviewEnabled: false,
    })
    expect(p).toContain('## 本轮画布巡检已关闭')
    expect(p).toContain('不要调用 `visualReview`')
    expect(p).toContain('Agent 设置 → 工具')
  })

  it('开启画布巡检也只允许用户当前消息明确要求时调用工具', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      canvasReviewEnabled: true,
    })
    expect(p).toContain('## 本轮画布巡检按需可用')
    expect(p).toContain('只有用户在当前消息里明确要求')
    expect(p).toContain('不要因为刚生成完图片就自动巡检')
    expect(p).toContain('不要把巡检当成持久化后台任务')
  })

  it('联网开启：给出主动搜索、多角度/英文检索、读不到如实说、候选不自动入参考的指引', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      webResearchEnabled: true,
    })
    expect(p).toContain('## 本轮可以联网')
    expect(p).toContain('真实品牌 / 产品 / 地标 / 人物')
    expect(p).toContain('「流行」「趋势」「最新」')
    expect(p).toContain('不要搜索，直接做')
    expect(p).toContain('1–6 个覆盖不同角度')
    expect(p).toContain('英文')
    expect(p).toContain('mode:"image"')
    expect(p).toContain('mode:"web"')
    expect(p).toContain('mode:"mixed"')
    expect(p).toContain('默认 100')
    expect(p).toContain('100–120')
    expect(p).toContain('`readPage`')
    expect(p).toContain('贴截图')
    expect(p).toContain('用户勾选并发送后才进入参考')
    // G-R1：图片模式结果卡就是回答，来源链接只属于 web / mixed。
    expect(p).toContain('结果卡（「查看图片搜索结果」）就是本轮回答：不写正文')
    expect(p).toContain('`mode:"web"` / `mode:"mixed"` 的回答才带来源链接')
    expect(p).not.toContain('回答时带上来源链接')
    // G-R5：网页调研报告形态 + 结尾问题卡。
    expect(p).toContain('约 700 字')
    expect(p).toContain('`## 维度` 小标题')
    expect(p).toContain('不放图片')
    expect(p).toContain('调用 `askQuestions` 发一个问题卡问「接下来推进哪个方向」')
    expect(p).toContain('Tavily API Key')
    expect(p).toContain('免 Key')
    // #1076：图片来自花瓣 · 站酷，来源以 usedSources 为准，不再说 Bing 结果页找图。
    expect(p).toContain('花瓣 · 站酷')
    // #1087：桌面应用另用内置浏览器查 Dribbble 等站
    expect(p).toContain('内置浏览器查 Dribbble / Packaging of the World / Pinterest')
    expect(p).toContain('花瓣 · 站酷 · Cosmos · The Dieline · BP&O · Lovely Package') // 2026-11-14 新增直连站
    expect(p).toContain('usedSources')
    expect(p).toContain('skippedSites') // live-run bug 4：被挡住的站如实说明
    expect(p).not.toContain('联网搜索默认免 Key（Bing 结果页）')
    expect(p).not.toContain('## 本轮联网已关闭')
  })

  it('联网关闭：明确禁止调用联网工具', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      webResearchEnabled: false,
    })
    expect(p).toContain('## 本轮联网已关闭')
    expect(p).toContain('不要调用 `researchDesign` 或 `readPage`')
    expect(p).not.toContain('## 本轮可以联网')
  })

  it('★★ 选了技能 → 名字与正文真的进了系统提示词（不是只存在选择框里）', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      skill: { name: '电商详情页策划', content: '第一步：提炼卖点\n第二步：排布信息' },
    })
    expect(p).toContain('## 本会话启用的技能')
    expect(p).toContain('电商详情页策划')
    expect(p).toContain('第一步：提炼卖点')
    expect(p).toContain('第二步：排布信息')
  })

  it('★★ 多个技能同时启用 → 每个技能的名字与正文都进系统提示词，按顺序编号', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      skill: { name: '品牌', content: '甲正文' },
      skills: [
        { name: '品牌', content: '甲正文' },
        { name: '海报', content: '乙正文' },
      ],
    })
    expect(p).toContain('## 本轮启用的技能（2 个）')
    expect(p).toContain('### 技能 1：品牌')
    expect(p).toContain('### 技能 2：海报')
    expect(p.indexOf('甲正文')).toBeLessThan(p.indexOf('乙正文'))
    expect(p).not.toContain('## 本会话启用的技能')
  })

  it('★ 没选技能时那一段不出现（不留空标题）', () => {
    const p = buildAgentSystemPromptWithContext(empty)
    expect(p).not.toContain('本会话启用的技能')
  })

  it('★★ 明确要求 runNode 使用 applyPlan 返回的真实 nodeId，而不是 localId', () => {
    const p = buildAgentSystemPromptWithContext(empty)
    expect(p).toContain('resolvedNodes[{localId,nodeId}]')
    expect(p).toContain('不要把 `localId`')
    expect(p).toContain('node_xxx')
    expect(p).toContain('参考图别名不能和新生成节点同名')
    expect(p).toContain('ref1')
    expect(p).toContain('v1')
  })

  it('★★ JSON 模式把工具声明与调用格式写进提示词（不支持 tools 的模型也有路可走）', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      jsonToolFallback: true,
      tools: [{ name: 'applyPlan', parameters: { type: 'object' } }],
    })
    expect(p).toContain('JSON 模式')
    expect(p).toContain('{"tool":"工具名","args":{...}}')
    expect(p).toContain('applyPlan')
  })

  it('★★ 已批准计划会带 stepId 和进度更新约束进入下一轮', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      taskPlan: [
        '## 当前任务计划',
        '计划：品牌套件（1/3）',
        '- system｜建立视觉规范｜in_progress｜需要用户确认',
      ].join('\n'),
    })
    expect(p).toContain('品牌套件（1/3）')
    expect(p).toContain('system｜建立视觉规范｜in_progress')
    expect(p).toContain('需要用户确认')
  })

  it('★★ 随对话给的素材：逐个报节点 id，并要求 attach 复用、不要重复建', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      assetIds: ['node_a', 'node_b'],
    })
    expect(p).toContain('## 用户随这次对话给的素材（已经在画布上了）')
    expect(p).toContain('- 素材节点 node_a')
    expect(p).toContain('- 素材节点 node_b')
    expect(p).toContain('不要重复建')
  })

  it('★ 没给素材时那一段不出现', () => {
    expect(buildAgentSystemPromptWithContext(empty)).not.toContain('随这次对话给的素材')
  })

  it('★ 素材 + 技能同时给 → 两段都在，且素材在前（先说你手里有什么）', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      assetIds: ['node_a'],
      skill: { name: 'TVC 商业广告视频创作流程', content: '阶段一：脚本' },
    })
    expect(p.indexOf('随这次对话给的素材')).toBeGreaterThan(-1)
    expect(p.indexOf('本会话启用的技能')).toBeGreaterThan(p.indexOf('随这次对话给的素材'))
    expect(p).toContain('阶段一：脚本')
  })

  it('★★ 没有可用生成渠道时把真实原因交给模型，禁止解释成排队', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      generationAvailability: {
        image: { ready: false, reason: '还没有配置任何渠道' },
        video: { ready: true, reason: null },
      },
    })
    expect(p).toContain('## 当前生成渠道')
    expect(p).toContain('图片生成：不可用（还没有配置任何渠道）')
    expect(p).toContain('视频生成：可用')
    expect(p).toContain('不要把“没有留下记录”解释成排队')
  })

  it('★★ “剩下的全部生成”必须先合成一次 runNode，并逐项汇报结果', () => {
    const p = buildAgentSystemPrompt({ nodes: [], edges: [] })
    expect(p).toContain('剩下的全部生成')
    expect(p).toContain('一次交给 `runNode.nodeIds`')
    expect(p).toContain('部分成功不许说成全部完成')
  })

  it('★★ applyPlan 之后直接跑全部新建生成节点，不挑一张试跑', () => {
    const p = buildAgentSystemPrompt({ nodes: [], edges: [] })
    expect(p).toContain('直接对这次新建的**全部 generation 节点**')
    expect(p).toContain('和用户点节点「生成」按钮走同一条执行链路')
    expect(p).toContain('不要先挑一张试跑')
    expect(p).toContain('不要因为第一张失败就暂停其余节点')
  })

  it('★★ 未指定中转站用记忆，指定时按渠道名，不编造渠道 ID', () => {
    const p = buildAgentSystemPrompt({ nodes: [], edges: [] })
    expect(p).toContain('未指定中转站时省略（系统按最近记忆解析）')
    expect(p).toContain('updateNode.data')
    expect(p).toContain('明确指定时写 `channelName`，勿编造 `channelId`')
  })
})

/**
 * @ 引用段（用户 2026-10-02：图三 / 图四 —— 能引用画布里的节点或模型）。
 *
 * 与素材 / 技能同一个理由：引用在输入框里**看得见**，有没有真的送到模型那里
 * **看不见**。不报给模型的话，那句「@ 小猫钓鱼 改一下」就只是一段普通文字，
 * 模型不知道「小猫钓鱼」是画布上的哪个节点 —— 只能自己再建一个。
 */
describe('引用段', () => {
  const empty = { nodes: [], edges: [] }

  it('★★ @ 到的节点带 id 进提示词（只说名字等于没说）', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      mentions: [{ kind: 'node', id: 'node_a1', label: '小猫钓鱼' }],
    })
    expect(p).toContain('## 用户在这句话里 @ 引用到的（他指的是这些东西）')
    expect(p).toContain('- node_a1（小猫钓鱼）')
    expect(p).toContain('不要再问“是哪张图 / 哪个节点”')
    expect(p).toContain('不要重复建同名的节点')
  })

  it('★ @ 到的模型写成「这次就用它」，与默认值冲突时以它为准', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      mentions: [{ kind: 'model', id: 'Agnes 2.5 Pro', label: 'Agnes 2.5 Pro' }],
    })
    expect(p).toContain('模型：')
    expect(p).toContain('- Agnes 2.5 Pro')
    expect(p).toContain('以他引用的为准')
  })

  it('★ 没引用时那一段不出现（不留空标题）', () => {
    expect(buildAgentSystemPromptWithContext(empty)).not.toContain('@ 引用到的')
  })

  /**
   * ★ 用户点选的图片 / 视频模型要**让模型知道**（用户 2026-10-03：「模型有三个选项」）。
   *
   * 系统已经把它们当默认配方落节点了（`recipeForGenerated`），所以这一段的作用是
   * 「别让它猜、也别让它换掉」—— 不报的话，模型会在计划里自己挑一个模型，
   * 而计划数据是**压过**默认配方的。
   */
  it('★ 图片 / 视频两档模型进了提示词，并写明「不必再写、也别换」', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      mediaModels: { image: 'Agnes Image 2.5 Flash', video: 'Agnes Video 2.5 Flash' },
    })
    expect(p).toContain('## 这次建出来的生成节点用哪个模型')
    expect(p).toContain('- 图片：Agnes Image 2.5 Flash')
    expect(p).toContain('- 视频：Agnes Video 2.5 Flash')
    expect(p).toContain('不必在计划里再写一遍')
  })

  it('★ 没选图片 / 视频模型时那一段不出现', () => {
    expect(buildAgentSystemPromptWithContext(empty)).not.toContain('生成节点用哪个模型')
  })
})

/**
 * 「改图 / 再来一版」的语义（用户 2026-10-05 第五批第 2 / 3 / 4 条）。
 *
 * 真机表现：用户让 agent 出了一张「小猫钓鱼」，接着说「把小猫替换成小狗，其他保持不变」，
 * 模型用 `updateNode` 把**已经出图的那个节点**的正文整句换掉（历史记录没了），
 * 而且新提示词里根本没有「其余保持不变」这条约束。
 */
describe('改图语义', () => {
  const empty = { nodes: [], edges: [] }

  it('★★ 硬规则里写明「改图要新建节点、不要覆盖旧节点正文」', () => {
    const p = buildAgentSystemPrompt(empty)
    expect(p).toContain('## 改图 / 再来一版：新建节点，别动旧节点')
    expect(p).toContain('不要**用 updateNode 去改一个已经出过图的节点的正文')
    expect(p).toContain('保持不变')
  })

  it('★★ 认出「只改一处、其余保持」的说法（判据取用户原话）', () => {
    for (const t of [
      '把小猫替换成小狗，其他保持不变',
      '只改背景，其余不变',
      '其他都不要动',
      '只换一下衣服颜色',
    ]) {
      expect(looksLikePreserveRequest(t)).toBe(true)
    }
    for (const t of ['生成一只在钓鱼的小猫', '再来一张', '把比例改成 1:1']) {
      expect(looksLikePreserveRequest(t)).toBe(false)
    }
  })

  /**
   * ★★ 「其他保持不变」的硬约束（2026-10-06 改口径）。
   *
   * 原来是「把已有节点上那句提示词**整段带上**」。真机取证推翻了这一条：被 @ 的那个节点
   * 正文是「小猫钓鱼，3D渲染风格，可爱，河边，猫拿着鱼竿…」，而那张图是**小猫和小狗一起**
   * 钓鱼 —— 正文已经过时。整段带上等于用文字抹掉图上多出来的角色。
   * 现在分两种写法：**改画面属性且带参考图 → 不复述内容，以图为准**；
   * 改内容本身 → 写清改动 + 「其余照原样」。
   */
  it('★★ 命中时加一段「这次的硬约束」：属性改动不复述内容、内容改动才写清楚', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, { preserve: true })
    expect(p).toContain('## 这一次的硬约束：用户说了「其他保持不变」')
    expect(p).toContain('不要复述画面内容')
    expect(p).toContain('参考图才是内容的准')
    expect(p).toContain('改的是**内容本身**')
    /** 没命中就不该出现这一段（否则每轮都在喊狼来了） */
    expect(buildAgentSystemPromptWithContext(empty)).not.toContain('这一次的硬约束')
  })

  /**
   * 换风格 vs 换内容（用户 2026-10-05 第六批）：
   * 「我让他换成 3d 风格，但是他前面给我加了前置词小猫钓鱼，结果把内容也给我换成小猫去了，
   * 本来应该是只换成 3d 风格的」。
   *
   * 根因是**摘要里没有正文** —— 模型手上只有节点名，写提示词时只能拿它当内容。
   * 所以这一组测两件事：① 摘要/引用里带上提示词；② 认出「只换风格」并加硬约束。
   */
  it('★★ 摘要带出节点正文（不带的话模型只能拿节点名当内容）', () => {
    const state = buildCurrentState({
      nodes: [
        {
          id: 'n1',
          type: 'generation',
          title: '小猫钓鱼',
          hasOutput: true,
          prompt: '一只橘色小猫坐在河边钓鱼，水彩画风',
        },
      ],
      edges: [],
    })
    expect(state).toContain('提示词：一只橘色小猫坐在河边钓鱼，水彩画风')
  })

  it('★★ @ 引用那段也要带被引用节点的提示词', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, {
      mentions: [
        {
          kind: 'node',
          id: 'n1',
          label: '小猫钓鱼的输出1',
          prompt: '一只橘色小猫坐在河边钓鱼',
        },
      ],
    })
    expect(p).toContain('它上面的提示词：一只橘色小猫坐在河边钓鱼')
  })

  it('★★ 认出「只换风格」的说法（风格词 + 改动词 同时出现）', () => {
    for (const t of [
      '这两张单独给我换成3d风格',
      '把画风改成水彩',
      '换成写实渲染',
      '改成像素风',
    ]) {
      expect(looksLikeStyleOnlyRequest(t)).toBe(true)
    }
    for (const t of ['生成一只在钓鱼的小猫', '把背景换成森林', '再来一张']) {
      expect(looksLikeStyleOnlyRequest(t)).toBe(false)
    }
  })

  /**
   * ★★ 只换风格时的硬约束（2026-10-06 改口径）。
   *
   * 原来是「以原提示词正文为内容主体、整段保留」。真机取证推翻了这一条：被 @ 的那个节点
   * 正文是「小猫钓鱼，3D渲染风格，可爱，河边，猫拿着鱼竿…」，而那张图是**小猫和小狗一起**钓鱼——
   * 正文本身已经过时（出图模型当时自己加了狗）。把过时正文整段带进新提示词，等于用文字
   * 把图上多出来的角色抹掉。现在改成：**接了参考图就不复述内容，以图为准**。
   */
  it('★★ 命中「只换风格」时加硬约束：不复述画面内容、以图为准、不许拿节点名当内容', () => {
    const p = buildAgentSystemPromptWithContext(empty, undefined, { styleOnly: true })
    expect(p).toContain('## 这一次的硬约束：只换风格，内容照原样')
    expect(p).toContain('不要复述画面内容')
    expect(p).toContain('图文不一致时以图为准')
    expect(p).toContain('绝对不要拿节点名当内容')
    expect(buildAgentSystemPromptWithContext(empty)).not.toContain('只换风格，内容照原样')
  })

  it('★ 硬规则里也写明了「节点名不是画面描述」', () => {
    const p = buildAgentSystemPrompt(empty)
    expect(p).toContain('图片与视频共用 `generation` 节点')
    expect(p).toContain('mode: "video"')
    expect(p).toContain('绝对不要把节点名当内容')
    /** 正文可能过时这条也必须常驻（不是只有带了 extras 才说） */
    expect(p).toContain('图文不一致时以图为准')
  })
})

/**
 * ★★ 多张图时该不该「一张图一条流程」（用户 2026-10-06 第七批 #183）。
 *
 * 用户原话：「明明是单独的两个需求他给我替换成了一个需求」；图二里写的是
 * 「把两张图片**单独**替换成 3d 材质」。默认该拆，只有他明说要合成才不拆。
 */
describe('多张图各自一条流程（#183）', () => {
  it('★★ 说了「单独 / 分别 / 各自」→ 该拆', () => {
    for (const t of ['把两张图片单独替换成3d材质', '这两张分别换成水彩', '各自改成3D材质']) {
      expect(expectsPerImageFlows(t, 2)).toBe(true)
    }
  })

  it('★★ 说了「合成 / 融合 / 放在一张图里 / 拼在一起」→ 不该拆（那是合法需求）', () => {
    for (const t of [
      '把这两张合成一张',
      '两张融合成一张图',
      '把两张放在一张图里',
      '这两张拼在一起',
    ]) {
      expect(looksLikeCombineRequest(t)).toBe(true)
      expect(expectsPerImageFlows(t, 2)).toBe(false)
    }
  })

  it('★ 只有一张图 → 无所谓拆不拆', () => {
    expect(expectsPerImageFlows('换成3D材质', 1)).toBe(false)
  })

  it('★★ 命中时加硬约束：每张各自一条流程、不许并成一个节点', () => {
    const p = buildAgentSystemPromptWithContext({ nodes: [], edges: [] }, undefined, {
      perImage: true,
    })
    expect(p).toContain('每张图**各自一条流程**')
    expect(p).toContain('不要')
    /** 没命中就不该出现（否则每轮都在喊狼来了） */
    expect(buildAgentSystemPromptWithContext({ nodes: [], edges: [] })).not.toContain('各自一条流程')
  })
})

describe('ContextBundle', () => {
  it('★★ 个人记忆与项目套件作为独立上下文段进入系统提示词', () => {
    const prompt = buildAgentSystemPromptWithContext(
      { nodes: [], edges: [] },
      undefined,
      {
        contextBundle: [
          '## 硬约束（不得违反）',
          '- 品牌主色：深绿色',
          '## 个人偏好（可优先采用）',
          '- 留白充足',
        ].join('\n'),
      },
    )
    expect(prompt).toContain('品牌主色：深绿色')
    expect(prompt).toContain('留白充足')
    expect(prompt).not.toContain('## 本会话启用的技能')
  })
})

describe('运行确认由程序负责（A6）', () => {
  it('★ 提示词说明收尾时系统自动弹确认卡，正文不要再问是否运行', () => {
    const prompt = buildAgentSystemPrompt(summarizeForPrompt([]))
    expect(prompt).toContain('系统会在你收尾时自动对它们弹出确认卡')
    expect(prompt).toContain('正文不要再问「要不要现在跑」')
  })
})

describe('#989 六类生图流程策略', () => {
  it('把事实分类注入 system prompt，而不是声称阶段已经执行', () => {
    const prompt = buildAgentSystemPromptWithContext(summarizeForPrompt([]), undefined, {
      generationFlow: 'reference',
    })
    expect(prompt).toContain('## 本轮生图流程策略')
    expect(prompt).toContain('流程类型：reference')
    expect(prompt).toContain('按参考驱动处理')
    expect(prompt).not.toContain('参考已经分析完成')
  })
})

describe('完成说明核对（A7）', () => {
  it('★ 完整档与轻量档都要求按 readResult 真实结果报尺寸 / 张数 / 模型', () => {
    for (const prompt of [
      buildAgentSystemPrompt(summarizeForPrompt([])),
      buildLightAgentSystemPrompt(summarizeForPrompt([])),
    ]) {
      expect(prompt).toContain('完成说明只照真实结果写')
      expect(prompt).toContain('不要拿节点参数（如 2K）冒充结果')
    }
  })
})

describe('工具选择：搜索优先、问题卡不抢跑', () => {
  // 这几条只在「本轮可以联网」那一段里，必须按联网开启装配，不能只拼基础提示词。
  const prompt = () =>
    buildAgentSystemPromptWithContext(summarizeForPrompt([]), undefined, {
      webResearchEnabled: true,
    })

  it('★ 纯搜索直接调 researchDesign，搜索前不发问题卡', () => {
    expect(prompt()).toContain('先只调用 `researchDesign`，搜索前不发问题卡')
    expect(prompt()).toContain('不问用户风格、不问品类')
  })

  it('★★ 禁止组合只管「搜索前或同时」，web 报告结尾的「下一步方向」问题卡留作唯一例外', () => {
    const text = prompt()
    expect(text).toContain('不得在搜索**之前或同时**调用 `askQuestions`')
    expect(text).toContain('web 报告结尾那一次「下一步方向」问题卡是唯一例外')
    // 两条规则不能互相顶掉：既要有例外说明，又保留 web 报告结尾发卡的要求。
    expect(text).toContain('调用 `askQuestions` 发一个问题卡问「接下来推进哪个方向」')
  })
})
