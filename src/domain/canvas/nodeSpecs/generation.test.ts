import { describe, it, expect, beforeEach } from 'vitest'
import { registerAllSpecs, resetSpecs } from './index'
import { getSpec } from './registry'
import type { GraphSnapshot } from '../model/graph'
import type { NodeSnapshot } from '../model/node'

function node(over: Partial<NodeSnapshot> & { id: string; type: NodeSnapshot['type'] }): NodeSnapshot {
  return {
    projectId: 'p1',
    parentId: null,
    x: 0,
    y: 0,
    w: 200,
    h: 160,
    title: over.id,
    disabled: false,
    data: {},
    ...over,
  } as NodeSnapshot
}

function graph(nodes: NodeSnapshot[], edges: GraphSnapshot['edges'] = []): GraphSnapshot {
  return { projectId: 'p1', nodes, edges, }
}

beforeEach(() => {
  resetSpecs()
  registerAllSpecs()
})

describe('生成节点规格 / 输入收集（M6-12）', () => {
  it('上游生成节点的产物被收成图像输入（图生图 / 图生视频）', () => {
    const g = graph(
      [
        node({ id: 'down', type: 'generation', data: { mode: 'image' } as never }),
        node({ id: 'up', type: 'generation', data: { mode: 'image', assetHash: 'h-up' } as never }),
      ],
      [{ id: 'e1', projectId: 'p1', source: 'up', target: 'down' }],
    )
    expect(getSpec('generation')!.collectInputs({ node: g.nodes[0]!, graph: g })).toEqual([
      { kind: 'asset', nodeId: 'up', assetHash: 'h-up', mime: 'image/png' },
    ])
  })

  /**
   * 用户 2026-11-19：有功能预设（或情绪）时，**只吃本节点自己的素材** ——
   * 上游的图片不参与本次生成；上游提示词节点的文字照旧合并。
   * 关掉预设后再收一次，上游图片必须自己回来（没有额外状态，全从节点数据现算）。
   */
  it('有预设时只切掉上游图片，保留上游文字；关掉预设后上游图片自动回来', () => {
    const build = (preset: string | null) =>
      graph(
        [
          node({
            id: 'down',
            type: 'generation',
            data: { mode: 'image', preset } as never,
          }),
          node({ id: 'up-img', type: 'generation', data: { mode: 'image', assetHash: 'h-up' } as never }),
          node({ id: 'up-text', type: 'prompt', data: { text: '图一穿红色衣服' } as never }),
        ],
        [
          { id: 'e1', projectId: 'p1', source: 'up-img', target: 'down' },
          { id: 'e2', projectId: 'p1', source: 'up-text', target: 'down' },
        ],
      )

    const withPreset = getSpec('generation')!.collectInputs({ node: build('storyboard').nodes[0]!, graph: build('storyboard') })
    expect(withPreset).toEqual([
      { kind: 'text', nodeId: 'up-text', text: '图一穿红色衣服' },
    ])

    const withoutPreset = getSpec('generation')!.collectInputs({ node: build(null).nodes[0]!, graph: build(null) })
    expect(withoutPreset.map((input) => `${input.kind}:${input.nodeId}`)).toEqual([
      'asset:up-img',
      'text:up-text',
    ])
  })

  /**
   * 同上口径的一个边界：上游是**批量节点**时，它的子项也分图 / 文字。
   * 有预设只切图，批量里夹着的提示词照旧参与（否则「只切图片」就会变成「整块都不参与」）。
   */

  /**
   * 用户 2026-11-19：拖动缩略图改顺序 = 改「喂给模型的图片顺序」（图一/图二跟着换），
   * 但**只在图片之间换位**，提示词文字的位置不动。
   */
  it('缩略图顺序（inputOrder）决定图片输入顺序，文字项位置不动', () => {
    const g = graph(
      [
        node({ id: 'down', type: 'generation', data: { mode: 'image', inputOrder: ['up-dog', 'up-cat'] } as never }),
        node({ id: 'up-cat', type: 'generation', data: { mode: 'image', assetHash: 'h-cat' } as never }),
        node({ id: 'up-dog', type: 'generation', data: { mode: 'image', assetHash: 'h-dog' } as never }),
        node({ id: 'up-text', type: 'prompt', data: { text: '图一穿红色衣服，图二穿白色衣服' } as never }),
      ],
      [
        { id: 'e1', projectId: 'p1', source: 'up-cat', target: 'down' },
        { id: 'e2', projectId: 'p1', source: 'up-dog', target: 'down' },
        { id: 'e3', projectId: 'p1', source: 'up-text', target: 'down' },
      ],
    )
    const inputs = getSpec('generation')!.collectInputs({ node: g.nodes[0]!, graph: g })
    expect(inputs.map((input) => input.kind === 'asset' ? `asset:${input.assetHash}` : `text:${input.nodeId}`)).toEqual([
      'asset:h-dog',
      'asset:h-cat',
      'text:up-text',
    ])
  })

  /**
   * 用户 2026-11-19 问：「上游图片节点内的提示词应该全局都不参与生成的吧？」
   *
   * 现状：**不参与**。上游生成节点交出去的只有它的**图**（`assetHash` + `naturalSize`
   * + `mime`），它自己那句 `prompt` 既不在 `collectInputs` 的结果里，也不会被
   * `toRunRequest` 拼进下游请求。会合并进下游的文字只有两类：
   * 提示词节点（`kind: 'text'`）与循环节点本轮的 `__roundPrompt`。
   *
   * 这条用例把「下游没写正文时也不会去蹭上游那句」也钉住了（请求为 null）。
   */
  it('上游生成节点自带的 prompt 不参与下游（只交图）', () => {
    const g = graph(
      [
        node({
          id: 'down',
          type: 'generation',
          data: { mode: 'image', channelId: 'c', model: 'm', prompt: '' } as never,
        }),
        node({
          id: 'up',
          type: 'generation',
          data: { mode: 'image', assetHash: 'h-up', prompt: '一只橘猫在码头上钓鱼' } as never,
        }),
      ],
      [{ id: 'e1', projectId: 'p1', source: 'up', target: 'down' }],
    )
    const inputs = getSpec('generation')!.collectInputs({ node: g.nodes[0]!, graph: g })
    expect(inputs).toEqual([{ kind: 'asset', nodeId: 'up', assetHash: 'h-up', mime: 'image/png' }])
    const req = getSpec('generation')!.toRunRequest!({
      node: g.nodes[0]!,
      inputs,
      params: g.nodes[0]!.data,
      graph: g,
    })
    expect(req).toBeNull()
  })

  /**
   * 对账 #1156（用户 2026-11-19 拍板）：**真合并** =
   * 本节点面板正文 + 换行 + 上游提示词节点正文。
   *
   * 旧口径 `data.prompt || upstreamText` 会在本节点写了正文时把上游整句作废，
   * 用户以为两段都参与、实际只有一句生效。这条把「两段都在、顺序是自家在前」钉住。
   */
  it('★★ 本节点正文与上游提示词**真合并**（自家在前，换行分隔）', () => {
    const g = graph(
      [
        node({
          id: 'down',
          type: 'generation',
          data: { mode: 'image', channelId: 'c', model: 'm', prompt: '一只橘猫在窗台上' } as never,
        }),
        node({ id: 'up-text', type: 'prompt', data: { text: '背景是午后的阳光' } as never }),
      ],
      [{ id: 'e1', projectId: 'p1', source: 'up-text', target: 'down' }],
    )
    const inputs = getSpec('generation')!.collectInputs({ node: g.nodes[0]!, graph: g })
    const req = getSpec('generation')!.toRunRequest!({
      node: g.nodes[0]!,
      inputs,
      params: g.nodes[0]!.data,
      graph: g,
    })
    expect(req!.prompt).toBe('一只橘猫在窗台上\n背景是午后的阳光')
  })

  it('★ 合并时段落级去重：上游与本节点正文一模一样只留一份', () => {
    const g = graph(
      [
        node({
          id: 'down',
          type: 'generation',
          data: { mode: 'image', channelId: 'c', model: 'm', prompt: '同一句话' } as never,
        }),
        node({ id: 'up-text', type: 'prompt', data: { text: '同一句话' } as never }),
      ],
      [{ id: 'e1', projectId: 'p1', source: 'up-text', target: 'down' }],
    )
    const inputs = getSpec('generation')!.collectInputs({ node: g.nodes[0]!, graph: g })
    const req = getSpec('generation')!.toRunRequest!({
      node: g.nodes[0]!,
      inputs,
      params: g.nodes[0]!.data,
      graph: g,
    })
    expect(req!.prompt).toBe('同一句话')
  })

  it('视频上游保留真实 MIME；老视频没有 assetMime 时按 video/mp4 回落', () => {
    const g = graph(
      [
        node({ id: 'down', type: 'generation', data: { mode: 'video' } as never }),
        node({
          id: 'up',
          type: 'generation',
          data: { mode: 'video', assetHash: 'h-video', assetMime: 'video/webm' } as never,
        }),
      ],
      [{ id: 'e1', projectId: 'p1', source: 'up', target: 'down' }],
    )
    expect(getSpec('generation')!.collectInputs({ node: g.nodes[0]!, graph: g })).toEqual([
      { kind: 'asset', nodeId: 'up', assetHash: 'h-video', mime: 'video/webm' },
    ])

    const legacy = graph(
      [
        node({ id: 'down', type: 'generation', data: { mode: 'video' } as never }),
        node({ id: 'up', type: 'generation', data: { mode: 'video', assetHash: 'h-old' } as never }),
      ],
      [{ id: 'e1', projectId: 'p1', source: 'up', target: 'down' }],
    )
    expect(getSpec('generation')!.collectInputs({ node: legacy.nodes[0]!, graph: legacy })).toEqual([
      { kind: 'asset', nodeId: 'up', assetHash: 'h-old', mime: 'video/mp4' },
    ])
  })

  it('上游还没生成（无 assetHash）→ 不产生输入，也不报错', () => {
    const g = graph(
      [
        node({ id: 'down', type: 'generation', data: { mode: 'image' } as never }),
        node({ id: 'up', type: 'generation', data: { mode: 'image' } as never }),
      ],
      [{ id: 'e1', projectId: 'p1', source: 'up', target: 'down' }],
    )
    expect(getSpec('generation')!.collectInputs({ node: g.nodes[0]!, graph: g })).toEqual([])
  })

  it('提示词与图片上游并存 → 文本 + 图像都收', () => {
    const g = graph(
      [
        node({ id: 'down', type: 'generation', data: { mode: 'image' } as never }),
        node({ id: 'txt', type: 'prompt', data: { text: '一只猫' } as never }),
        node({ id: 'img', type: 'generation', data: { assetHash: 'h1' } as never }),
      ],
      [
        { id: 'e1', projectId: 'p1', source: 'txt', target: 'down' },
        { id: 'e2', projectId: 'p1', source: 'img', target: 'down' },
      ],
    )
    const inputs = getSpec('generation')!.collectInputs({ node: g.nodes[0]!, graph: g })
    expect(inputs.map((i) => i.kind)).toEqual(['text', 'asset'])
  })

  it('被「隐藏上游」勾选的图不参与输入（§6.8 小眼睛语义一致）', () => {
    const g = graph(
      [
        node({
          id: 'down',
          type: 'generation',
          data: { mode: 'image', upstreamHidden: ['img'] } as never,
        }),
        node({ id: 'img', type: 'generation', data: { assetHash: 'h1' } as never }),
      ],
      [{ id: 'e1', projectId: 'p1', source: 'img', target: 'down' }],
    )
    expect(getSpec('generation')!.collectInputs({ node: g.nodes[0]!, graph: g })).toEqual([])
  })

  it('★★ 品牌套件素材进入真实图片输入，Logo 在前且与上游重复时不重复发送', () => {
    const g = graph(
      [
        node({
          id: 'down',
          type: 'generation',
          data: {
            mode: 'image',
            contextAssets: [
              { hash: 'logo', mime: 'image/png', role: 'logo', name: 'Sogami Logo' },
              { hash: 'ref', mime: 'image/jpeg', role: 'reference', name: '目录参考' },
            ],
          } as never,
        }),
        node({ id: 'up', type: 'generation', data: { assetHash: 'logo' } as never }),
      ],
      [{ id: 'e1', projectId: 'p1', source: 'up', target: 'down' }],
    )
    expect(getSpec('generation')!.collectInputs({ node: g.nodes[0]!, graph: g })).toEqual([
      { kind: 'asset', nodeId: 'context-kit:logo', assetHash: 'logo', mime: 'image/png' },
      { kind: 'asset', nodeId: 'context-kit:ref', assetHash: 'ref', mime: 'image/jpeg' },
    ])
  })

  it('★★ 生成提示词明确要求第 1 张品牌 Logo 不得重画', () => {
    const g = graph([
      node({
        id: 'n',
        type: 'generation',
        data: {
          mode: 'image',
          channelId: 'c',
          model: 'm',
          prompt: '为 Sogami 做车载宠物窝目录页',
          contextAssets: [
            { hash: 'logo', mime: 'image/png', role: 'logo', name: 'Sogami Logo' },
            { hash: 'ref', mime: 'image/png', role: 'reference', name: '目录参考' },
          ],
        } as never,
      }),
    ])
    const req = getSpec('generation')!.toRunRequest!({
      node: g.nodes[0]!,
      inputs: getSpec('generation')!.collectInputs({ node: g.nodes[0]!, graph: g }),
      params: g.nodes[0]!.data,
      graph: g,
    })
    expect(req?.prompt).toContain('图 1：品牌 Logo「Sogami Logo」')
    expect(req?.prompt).toContain('不得重画或改成相似字样')
    expect(req?.prompt).toContain('图 2：品牌素材「目录参考」')
  })
})

/**
 * 请求参数按功能类别分支（§6.8）。
 *
 * 这一组盯的是一个「声明了却无人消费」的洞：`GenerationData` 里的
 * `size` / `durationSec` / `refMode` 三个视频字段在三个规格的参数构造里**都没被发出去**，
 * 于是视频参数在链路上等于不存在——数据结构接好了，却从没被读过，
 * 与 M6-12 之前 `inputs` 从未被渠道消费是同一类问题。
 */
describe('生成节点规格 / 请求参数按功能类别分支（§6.8）', () => {
  const reqOf = (type: NodeSnapshot['type'], data: Record<string, unknown>) => {
    const g = graph([node({ id: 'n', type, data: data as never })])
    return getSpec(type)!.toRunRequest!({
      node: g.nodes[0]!,
      inputs: [],
      params: g.nodes[0]!.data,
      graph: g,
    })
  }

  it('图片模式：发 数量 / 比例 / 画质 / 质量', () => {
    const req = reqOf('generation', {
      mode: 'image',
      channelId: 'c',
      model: 'm',
      prompt: 'p',
      count: 4,
      ratio: '1:1',
      resolution: '2k',
      quality: 'high',
      size: '720p',
    })
    expect(req!.kind).toBe('image')
    expect(req!.params).toEqual({
      count: 4,
      ratio: '1:1',
      resolution: '2k',
      quality: 'high',
      /** 背景（用户 2026-10-03 图一）：没设过 = 不下发 */
      background: null,
    })
  })

  it('画质 = 自动（或未设置）→ 不塞进 params：「自动」是不指定，不是 1K', () => {
    // 原样下发会让渠道收到一个它不认的档位值（'auto' 从来不是画质档位）。
    const auto = reqOf('generation', {
      mode: 'image',
      channelId: 'c',
      model: 'm',
      prompt: 'p',
      resolution: 'auto',
    })
    expect(auto!.params).toEqual({
      count: 1,
      ratio: null,
      resolution: null,
      quality: null,
      background: null,
    })

    const unset = reqOf('generation', {
      mode: 'image',
      channelId: 'c',
      model: 'm',
      prompt: 'p',
    })
    expect(unset!.params.resolution).toBeNull()
  })

  it('超分倍率只在真实设置时下发，普通生图不携带 scale', () => {
    const upscale = reqOf('generation', {
      mode: 'image',
      channelId: 'c',
      model: 'Topaz 图像超清 Standard',
      prompt: 'p',
      scale: '4x',
    })
    expect(upscale!.params).toMatchObject({ scale: '4x' })

    const normal = reqOf('generation', {
      mode: 'image',
      channelId: 'c',
      model: 'm',
      prompt: 'p',
    })
    expect(normal!.params).not.toHaveProperty('scale')
  })

  it('视频模式：发 模式 / 清晰度 / 时长 / 参考模式 / 生成数量', () => {
    const req = reqOf('generation', {
      mode: 'video',
      channelId: 'c',
      model: 'm',
      prompt: 'p',
      size: '720p',
      durationSec: 8,
      refMode: 'all-purpose',
      count: 4,
    })
    expect(req!.kind).toBe('video')
    expect(req!.params).toEqual({
      ratio: null,
      size: '720p',
      resolution: null,
      durationSec: 8,
      duration: 8,
      fps: null,
      refMode: 'all-purpose',
      count: 4,
      videoMode: null,
      generateAudio: null,
    })
  })

  it('视频模式保留超清分辨率 / 帧率，但不发图片画质与背景', () => {
    const req = reqOf('generation', {
      mode: 'video',
      channelId: 'c',
      model: 'm',
      prompt: 'p',
      resolution: '2k',
      fps: '60',
      quality: 'high',
      count: 4,
    })
    expect(req!.params).toMatchObject({ resolution: '2k', fps: '60' })
    expect(req!.params).not.toHaveProperty('quality')
    /**
     * ⚠️ `count` 现在**两边都有**：图片是「生成几张」，视频是图三/图六那排
     * 「生成数量 1/2/4」（独立部署发 `n`），所以它不再是一条「图片专属参数」的判据。
     */
    expect(req!.params).not.toHaveProperty('background')
  })

  /** 组不再是生成节点（2026-10-06 第 13 批第 5 条）⇒ 这里改验**批量**：它同样走 `generationParams` */

})

/**
 * 预设 / 情绪拼进提示词（用户 2026-10-05 第 14 条）。
 *
 * 这一组盯的是「界面选了、请求里没有」——那是最容易漏的一环：面板把 id 写进节点
 * 就完事了，而真正要发给模型的是**拼出来的那句话**。生成 / 批量共用
 * `presets.ts` 里的同一份拼接，所以两种都量一遍（分组 2026-10-06 起不生成，见文末那条）。
 */
describe('预设 / 情绪拼进提示词（用户 2026-10-05 第 14 条）', () => {
  const reqOf = (type: NodeSnapshot['type'], data: Record<string, unknown>) => {
    const g = graph([node({ id: 'n', type, data: data as never })])
    return getSpec(type)!.toRunRequest!({
      node: g.nodes[0]!,
      inputs: [],
      params: g.nodes[0]!.data,
      graph: g,
    })
  }

  it('★ 预设拼在正文**后面**（先描述画面，再给输出规格）', () => {
    const req = reqOf('generation', {
      mode: 'image',
      channelId: 'c',
      model: 'm',
      prompt: '一只橘猫在码头上钓鱼',
      preset: 'storyboard-25',
    })
    expect(req!.prompt.split('\n')).toEqual([
      '一只橘猫在码头上钓鱼',
      expect.stringContaining('25 格连贯分镜'),
    ])
  })

  it('★ 情绪也进去（写在预设后面），文案里带那个情绪名', () => {
    const req = reqOf('generation', {
      mode: 'image',
      channelId: 'c',
      model: 'm',
      prompt: '角色特写',
      preset: 'portrait-texture',
      presetOptions: {
        fusion: 'deep',
        light: 'mood',
        skin: 'real',
        grain: 'grainy',
        sharp: 'high',
      },
      emotion: 'joyous',
    })
    const lines = req!.prompt.split('\n')
    expect(lines[0]).toBe('角色特写')
    expect(lines[1]).toContain('人景融合「深度融合」')
    expect(lines[1]).toContain('锐度「高清锐化」')
    /**
     * 情绪那句**自带「只改面部」的约束**（用户 2026-10-05 第五批第 1 条：
     * 「只改变面部的情绪，其他的内容完全不变才对」）—— 原来只写「表情设定：欣然愉悦」，
     * 模型会连整张图一起重画。
     */
    expect(lines[2]).toContain('表情设定：欣然愉悦')
    expect(lines[2]).toContain('只改人物的面部表情')
    expect(lines[2]).toContain('保持不变')
  })

  it('★ 没选预设 / 情绪时，提示词与从前一字不差（不追加空行）', () => {
    const req = reqOf('generation', {
      mode: 'image',
      channelId: 'c',
      model: 'm',
      prompt: '  一只猫  ',
    })
    expect(req!.prompt).toBe('一只猫')
  })

  it('★ 没写正文、只选了预设 → 仍然是一个能跑的请求（预设本身就是指令）', () => {
    const req = reqOf('generation', {
      mode: 'image',
      channelId: 'c',
      model: 'm',
      prompt: '',
      preset: 'panorama-720',
    })
    expect(req).not.toBeNull()
    expect(req!.prompt).toContain('360° 全景')
  })

})
