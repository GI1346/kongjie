import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createCanvasStore } from './store'
import { createMemoryPlatform } from '../../../platform/memory'
import { registerAllSpecs, resetSpecs } from '../../../domain/canvas/nodeSpecs'
import type { PlatformKit } from '../../../platform/ports'

let platform: PlatformKit

beforeEach(() => {
  resetSpecs()
  registerAllSpecs()
  platform = createMemoryPlatform()
})

describe('canvas store / 基本变更', () => {
  it('图语义版本只在图变化时递增，选中与视口不算', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    const start = store.getRevision!()
    store.setSelection(['missing'])
    store.setViewport({ zoom: 1.2 })
    expect(store.getRevision!()).toBe(start)

    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 0, y: 0 } })
    const afterCreate = store.getRevision!()
    expect(afterCreate).toBeGreaterThan(start)

    store.dispatch({ kind: 'node.move', ids: [store.getSnapshot().nodes[0]!.id], dx: 10, dy: 0, phase: 'end' })
    expect(store.getRevision!()).toBeGreaterThan(afterCreate)
    store.undo()
    expect(store.getRevision!()).toBeGreaterThan(afterCreate + 1)
  })

  it('dispatch node.create 后快照含节点，且能落库', async () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    const r = store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 0, y: 0 } })
    expect(store.getSnapshot().nodes).toHaveLength(1)
    expect(r.persist.tables).toContain('nodes')

    await store.flush()
    const rows = await platform.storage.query('nodes', {})
    expect(rows).toHaveLength(1)
  })

  it('★★ 一次 flush 失败要报给调用者，但失败批次和后续串行链都必须能恢复', async () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'prompt',
      at: { x: 0, y: 0 },
    })
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(platform.storage, 'transaction').mockRejectedValueOnce(new Error('磁盘写入失败'))

    await expect(store.flush()).rejects.toThrow('磁盘写入失败')
    expect(await platform.storage.query('nodes', {})).toHaveLength(0)

    await expect(store.flush()).resolves.toBeUndefined()
    expect(await platform.storage.query('nodes', {})).toHaveLength(1)
    errorLog.mockRestore()
  })
})

describe('canvas store / 选择来源', () => {
  it('框选进行中有独立瞬态标记，结束后可恢复 HUD', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    expect(store.isSelectionMarqueeActive()).toBe(false)
    store.setSelectionMarqueeActive(true)
    expect(store.isSelectionMarqueeActive()).toBe(true)
    store.setSelectionMarqueeActive(false)
    expect(store.isSelectionMarqueeActive()).toBe(false)
  })

  it('普通单选保持单选来源，Shift/Ctrl 选择一项也保持多选来源', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.setSelection(['a'])
    expect(store.getSelectionMode()).toBe('single')
    store.setSelectionAsMulti(['a'])
    expect(store.getSelectionMode()).toBe('multi')
    expect(store.getSelection()).toEqual(['a'])
    store.setSelection(['b'])
    expect(store.getSelectionMode()).toBe('single')
  })
})

describe('canvas store / 上游选择模式', () => {
  it('进入、完成和取消上游选择都只改变瞬态，不污染普通选中来源', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })

    store.setSelection(['current'])
    store.beginUpstreamPick('current')
    expect(store.getUpstreamPick()).toBe('current')
    expect(store.getSelection()).toEqual(['current'])
    expect(store.getSelectionMode()).toBe('single')

    store.endUpstreamPick()
    expect(store.getUpstreamPick()).toBeNull()

    store.setSelectionAsMulti(['current'])
    store.beginUpstreamPick('current')
    store.endUpstreamPick()
    expect(store.getSelectionMode()).toBe('multi')
    expect(store.getSelection()).toEqual(['current'])
  })
})
describe('canvas store / 撤销与重做', () => {
  it('#1159 一刀切三线：撤销和重做各一次，未命中的边始终保留', async () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    const sources = ['a', 'b', 'c', 'uncut']
    for (const id of [...sources, 'target']) {
      store.dispatch({ kind: 'node.create', projectId: 'p1', id, type: id === 'target' ? 'generation' : 'prompt', at: { x: 0, y: 0 } })
    }
    for (const source of sources) store.dispatch({ kind: 'edge.connect', source, target: 'target' })
    const original = [...store.getSnapshot().edges]
    expect(original).toHaveLength(4)
    const kept = original.filter(e => e.source === 'uncut')
    expect(kept).toHaveLength(1)
    const check = async (expected: typeof original) => {
      const ids = expected.map(e => e.id).sort()
      expect(store.getSnapshot().edges.map(e => e.id).sort()).toEqual(ids)
      await store.flush()
      expect((await platform.storage.query('edges', { projectId: 'p1' })).map(e => e.id).sort()).toEqual(ids)
    }
    const hit = original.filter(e => e.source !== 'uncut').map(e => e.id)
    const tx = { mode: 'multi-step', planId: 'knife:test', label: '切断连线' } as const
    // 同一刀的两次命中，第一批的重复 ID 只入栈一次。
    store.dispatch({ kind: 'edge.removeMany', ids: [hit[0]!, hit[1]!, hit[0]!] }, tx)
    store.dispatch({ kind: 'edge.removeMany', ids: hit.slice(2) }, tx)
    await check(kept)
    store.undo()
    await check(original)
    store.redo()
    await check(kept)
  })

  /**
   * ★★ 这条是 2026-10-12 实修的那条真缺陷（对账 #449）：
   *
   * `node.move` 每帧都写 **x 和 y 两个键**，所以撤销时的逆补丁 `changes` 里装的是
   * **改动前的旧值**。而 `toPersistPlan` 当时写成 `{...after, ...p.changes}` ——
   * 等于把旧值又叠回去：内存退回 (0,0)、库里却停在 (1,0)，**刷新一次撤销就白做**。
   * 判据盯的是**库里的行**（不是内存、不是 DOM）—— 只测内存这条永远绿着。
   */
  it('★ 两次合并的微移之后 undo：落库的必须是**撤销后**的值（不是撤销前的）', async () => {
    const store = createCanvasStore({ platform, projectId: 'p1', debounceMs: 1 })
    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 0, y: 0 } })
    const id = store.getSnapshot().nodes[0]!.id
    // 与键盘微移同样的形状：先 +1px，再 +10px（同一 `move:<id>` 事务键 ⇒ 合并成一步）
    store.dispatch({ kind: 'node.move', ids: [id], dx: 1, dy: 0, phase: 'move' })
    store.dispatch({ kind: 'node.move', ids: [id], dx: 0, dy: 10, phase: 'move' })
    expect(store.getSnapshot().nodes[0]).toMatchObject({ x: 1, y: 10 })
    await store.flush()
    expect((await platform.storage.query('nodes', { id }))[0]).toMatchObject({ x: 1, y: 10 })

    store.undo()
    expect(store.getSnapshot().nodes[0]).toMatchObject({ x: 0, y: 0 })
    await store.flush()
    expect((await platform.storage.query('nodes', { id }))[0]).toMatchObject({ x: 0, y: 0 })
  })

  /**
   * ★★ 同一类的兄弟缺陷（2026-10-12 查）：
   *
   * 落库器把一批待写操作**先全部 upsert、再全部 delete**。于是"删掉节点 → 800ms 防抖窗口内撤销"
   * 这一串会变成：pending = [upsert(恢复的那一行), delete(那次删除)] ⇒ 删在后面 ⇒
   * **内存里节点好好的、库里却没了** —— 刷新一次就真没了（数据丢失，不是显示问题）。
   * 判据必须读**库**：只断言内存 / DOM 的用例全绿着。
   */
  it('★ 删除后立刻撤销（同一个防抖窗口）：库里必须留着那一行', async () => {
    const store = createCanvasStore({ platform, projectId: 'p1', debounceMs: 1 })
    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 0, y: 0 } })
    const id = store.getSnapshot().nodes[0]!.id
    await store.flush()
    expect(await platform.storage.query('nodes', { id })).toHaveLength(1)

    // 都不 flush：让两次操作落进**同一个** pending（真实场景就是 800ms 防抖窗口里按了 Ctrl+Z）
    store.dispatch({ kind: 'node.delete', ids: [id] })
    store.undo()
    expect(store.getSnapshot().nodes).toHaveLength(1)
    await store.flush()

    const rows = await platform.storage.query('nodes', { id })
    expect(rows).toHaveLength(1)
  })

  it('move 后 undo 回到原位，redo 再前进', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 0, y: 0 } })
    const id = store.getSnapshot().nodes[0]!.id
    store.dispatch({ kind: 'node.move', ids: [id], dx: 10, dy: 0, phase: 'move' })
    expect(store.getSnapshot().nodes[0]!.x).toBe(10)

    store.undo()
    expect(store.getSnapshot().nodes[0]!.x).toBe(0)
    expect(store.canRedo()).toBe(true)

    store.redo()
    expect(store.getSnapshot().nodes[0]!.x).toBe(10)
    expect(store.canUndo()).toBe(true)
  })
})

describe('canvas store / 撤销条（§6.12）', () => {
  it('showUndoBar 设置、getUndoBar 读取、clearUndoBar 清空', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    expect(store.getUndoBar()).toBeNull()

    store.showUndoBar('已删除节点')
    const bar = store.getUndoBar()
    expect(bar).not.toBeNull()
    expect(bar!.text).toBe('已删除节点')

    // clearUndoBar 带过期 id 不误关当前条
    store.clearUndoBar('other-id')
    expect(store.getUndoBar()).not.toBeNull()

    store.clearUndoBar(bar!.id)
    expect(store.getUndoBar()).toBeNull()
  })

  it('撤销条不进撤销栈、不落库', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 0, y: 0 } })
    const before = store.canUndo()
    store.showUndoBar('已删除节点')
    expect(store.canUndo()).toBe(before)
  })

  it('连续 move（同节点）合并为一个撤销步骤', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 0, y: 0 } })
    const id = store.getSnapshot().nodes[0]!.id
    store.dispatch({ kind: 'node.move', ids: [id], dx: 5, dy: 0, phase: 'move' })
    store.dispatch({ kind: 'node.move', ids: [id], dx: 5, dy: 0, phase: 'move' })
    expect(store.getSnapshot().nodes[0]!.x).toBe(10)
    expect(store.canUndo()).toBe(true)

    // 一次 undo 撤销整段合并后的移动（两步都在一个撤销条目里）
    store.undo()
    expect(store.getSnapshot().nodes[0]!.x).toBe(0)
    // 再 undo 才撤销 node.create 本身
    store.undo()
    expect(store.getSnapshot().nodes).toHaveLength(0)
    expect(store.canUndo()).toBe(false)
  })

  it('不同命令各自成撤销步骤', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 0, y: 0 } })
    const id = store.getSnapshot().nodes[0]!.id
    store.dispatch({ kind: 'node.move', ids: [id], dx: 10, dy: 0, phase: 'move' })
    store.dispatch({ kind: 'node.rename', id, title: '改名' })

    store.undo()
    expect(store.getSnapshot().nodes[0]!.title).toBe('提示词') // 撤销改名
    store.undo()
    expect(store.getSnapshot().nodes[0]!.x).toBe(0) // 撤销移动
    store.undo()
    expect(store.getSnapshot().nodes).toHaveLength(0) // 撤销创建
  })
})

/**
 * 陈旧标记已下线（用户 2026-09-17），原先「stale.mark 不进撤销栈」那组随之删除。
 *
 * 保留下来的、仍然要守的那条是：**产物写回不进撤销栈**——
 * Ctrl+Z 不该把已生成的图从节点上抹掉。它由 `node.updateData` 的 `transient: true`
 * 表达（见 execution.test 的对应用例），这里不再重复。
 */

describe('canvas store / 瞬态状态', () => {
  it('视口每帧变化只通知视口订阅者，不唤醒图、节点和面板订阅', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    let semanticFired = 0
    let viewportFired = 0
    const unsub = store.subscribe(() => {
      semanticFired += 1
    })
    const unsubViewport = store.subscribeViewport(() => {
      viewportFired += 1
    })

    store.setViewport({ x: 12, zoom: 1.25 })
    store.setViewport({ x: 14, zoom: 1.5 })
    expect(semanticFired).toBe(0)
    expect(viewportFired).toBe(2)
    expect(store.getViewport()).toMatchObject({ x: 14, zoom: 1.5 })

    store.setSelection(['n1'])
    expect(semanticFired).toBe(1)
    expect(viewportFired).toBe(2)

    unsub()
    unsubViewport()
    store.setViewport({ x: 20 })
    expect(semanticFired).toBe(1)
    expect(viewportFired).toBe(2)
  })

  it('拖动开始只通知拖动订阅者，拖动结束再结算语义视图', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    let semanticFired = 0
    let draggingFired = 0
    const unsub = store.subscribe(() => {
      semanticFired += 1
    })
    const unsubDragging = store.subscribeDragging(() => {
      draggingFired += 1
    })

    store.setDragging(true, 'n1')
    expect(semanticFired).toBe(0)
    expect(draggingFired).toBe(1)
    expect(store.getDraggingId()).toBe('n1')

    store.setDragging(false)
    expect(semanticFired).toBe(1)
    expect(draggingFired).toBe(2)
    expect(store.isDragging()).toBe(false)

    unsub()
    unsubDragging()
  })

  it('选中与视口走独立 API，不进 dispatch / undo / 持久化', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.setSelection(['a', 'b'])
    expect(store.getSelection()).toEqual(['a', 'b'])
    store.setViewport({ zoom: 2 })
    expect(store.getViewport().zoom).toBe(2)
    expect(store.canUndo()).toBe(false)

    let fired = 0
    const unsub = store.subscribe(() => {
      fired += 1
    })
    store.setSelection(['c'])
    expect(fired).toBe(1)
    unsub()
  })

  it('节点选择与连线选择互斥（§6.14 / §6.15）', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.setEdgeSelection(['e1'])
    expect(store.getEdgeSelection()).toEqual(['e1'])
    expect(store.getSelection()).toEqual([])

    // 选节点清空连线选择
    store.setSelection(['n1'])
    expect(store.getSelection()).toEqual(['n1'])
    expect(store.getEdgeSelection()).toEqual([])

    // 选连线清空节点选择
    store.setEdgeSelection(['e2'])
    expect(store.getEdgeSelection()).toEqual(['e2'])
    expect(store.getSelection()).toEqual([])

    // 清空
    store.setSelection([])
    expect(store.getSelection()).toEqual([])
    expect(store.getEdgeSelection()).toEqual([])
  })

  it('拖动后选中保持创作面板关闭', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.setSelection(['before'])
    store.setSelectionAfterDrag(['after'])
    expect(store.getSelection()).toEqual(['after'])
    expect(store.isPanelDismissed()).toBe(true)
    store.setSelectionAfterDrag(['a', 'b'])
    expect(store.getSelectionMode()).toBe('multi')
    expect(store.isPanelDismissed()).toBe(true)
  })

  it('进入节点重命名时收起下方创作面板，结束重命名后也不回弹', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.setSelection(['n1'])
    expect(store.isPanelDismissed()).toBe(false)
    store.beginRename('n1')
    expect(store.getRenamingId()).toBe('n1')
    expect(store.isPanelDismissed()).toBe(true)
    store.endRename()
    expect(store.getRenamingId()).toBeNull()
    expect(store.isPanelDismissed()).toBe(true)
  })

  it('连线选择不进撤销栈', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.setEdgeSelection(['e1'])
    expect(store.canUndo()).toBe(false)
  })
})

describe('canvas store / 素材灯箱（§6.17）', () => {
  it('开合是瞬时态：不进撤销栈、不落库', async () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    expect(store.getLightbox()).toBeNull()

    store.openLightbox('hash-1')
    expect(store.getLightbox()).toEqual({ assetHash: 'hash-1' })
    // 看图不是「改图」：不该在撤销栈里占一步
    expect(store.canUndo()).toBe(false)

    await store.flush()
    expect(await platform.storage.query('nodes', {})).toHaveLength(0)

    store.closeLightbox()
    expect(store.getLightbox()).toBeNull()
  })

  it('记录触发节点与指针时刻的 FLIP 起点快照', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.openLightbox('hash-1', { sourceNodeId: 'node-b', sourceRect: { left: 12, top: 24, width: 160, height: 90, borderRadius: '12px', src: 'blob:test', kind: 'image', assetHash: 'hash-1' } })
    expect(store.getLightbox()).toMatchObject({ assetHash: 'hash-1', sourceNodeId: 'node-b', sourceRect: { left: 12, top: 24, width: 160, height: 90, src: 'blob:test', kind: 'image', assetHash: 'hash-1' } })
  })

  it('裁剪 / 框脸 / 旋转 / 标注都保留同一个 FLIP 起点快照', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'generation',
      at: { x: 0, y: 0 },
      title: '图片',
      data: { mode: 'image', assetHash: 'hash-mode' },
    })
    const id = store.getSnapshot().nodes[0]!.id
    const sourceRect = {
      left: 10,
      top: 20,
      width: 240,
      height: 180,
      borderRadius: '12px',
      src: 'blob:mode',
      kind: 'image' as const,
      assetHash: 'hash-mode',
    }

    store.openCropLightbox(id, { sourceRect })
    expect(store.getLightbox()).toMatchObject({ sourceNodeId: id, cropFor: id, sourceRect })
    store.openFaceLightbox(id, { sourceRect })
    expect(store.getLightbox()).toMatchObject({ sourceNodeId: id, faceFor: id, sourceRect })
    store.openRotateEditor(id, { sourceRect })
    expect(store.getLightbox()).toMatchObject({ sourceNodeId: id, rotateFor: id, sourceRect })
    store.openAnnotateEditor(id, { sourceRect })
    expect(store.getLightbox()).toMatchObject({ sourceNodeId: id, annotateFor: id, sourceRect })
  })

  it('打开灯箱顺手关掉右键菜单（两个浮层不并存）', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.setMenu(10, 20, { kind: 'canvas' })
    store.openLightbox('hash-1')
    expect(store.getMenu()).toBeNull()
    expect(store.getLightbox()).toEqual({ assetHash: 'hash-1' })
  })

  it('★★ 多选灯箱按选中顺序取有素材的节点，左右切换并循环', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    for (const [title, hash] of [
      ['主图', 'h1'],
      ['细节图', 'h2'],
      ['无图节点', ''],
    ] as const) {
      store.dispatch({
        kind: 'node.create',
        projectId: 'p1',
        type: 'generation',
        at: { x: 0, y: 0 },
        title,
        data: { mode: 'image', ...(hash ? { assetHash: hash } : {}) },
      })
    }
    const ids = store.getSnapshot().nodes
      .filter((node) => node.title !== '无图节点')
      .map((node) => node.id)

    const sourceRect = {
      left: 8,
      top: 16,
      width: 200,
      height: 120,
      src: 'blob:gallery',
      kind: 'image' as const,
      assetHash: 'h1',
    }
    store.openLightboxGallery(ids, { sourceRect })
    expect(store.getLightbox()).toMatchObject({
      assetHash: 'h1',
      sourceRect,
      galleryIndex: 0,
      gallery: [
        { assetHash: 'h1', nodeId: ids[0], title: '主图' },
        { assetHash: 'h2', nodeId: ids[1], title: '细节图' },
      ],
    })
    store.navigateLightbox(1)
    expect(store.getLightbox()).toMatchObject({ assetHash: 'h2', galleryIndex: 1 })
    store.navigateLightbox(1)
    expect(store.getLightbox()).toMatchObject({ assetHash: 'h1', galleryIndex: 0 })
    store.navigateLightbox(-1)
    expect(store.getLightbox()).toMatchObject({ assetHash: 'h2', galleryIndex: 1 })
    store.selectLightboxIndex(0)
    expect(store.getLightbox()).toMatchObject({ assetHash: 'h1', galleryIndex: 0 })
    store.selectLightboxIndex(99)
    expect(store.getLightbox()).toMatchObject({ assetHash: 'h1', galleryIndex: 0 })
  })
})

describe('canvas store / 素材插队落库（上传即显）', () => {
  /**
   * 反回归：素材若跟着 800ms 防抖走，节点拿到 hash 后 UI 会有固定空窗
   * （上传完先看到空白节点；连传时还会被主线程阻塞推得更久）。
   * 这里断言「dispatch 返回后不用等 flush、也不用等 800ms 就能查到字节」。
   */
  it('asset.put 立即落库：不调 flush、不等待防抖也能查到', async () => {
    const store = createCanvasStore({ platform, projectId: 'p1', debounceMs: 800 })
    store.dispatch({
      kind: 'asset.put',
      asset: { hash: 'h-fast', mime: 'image/png', bytes: Uint8Array.from([1, 2, 3]) },
    })
    // 不调 flush，只让宏任务跑一轮（10ms ≪ 800ms 防抖窗口）：
    // 若素材没插队，此时 assets 表还是空的
    await new Promise((r) => setTimeout(r, 10))
    const rows = await platform.storage.query('assets', { id: 'h-fast' })
    expect(rows).toHaveLength(1)
    expect((rows[0] as unknown as { hash: string }).hash).toBe('h-fast')
  })

  it('对比：node.create 仍然走防抖（不插队），避免每次指针移动都落库', async () => {
    const store = createCanvasStore({ platform, projectId: 'p1', debounceMs: 50 })
    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 0, y: 0 } })
    // 同步查：还没到防抖窗口，应当查不到
    expect(await platform.storage.query('nodes', {})).toHaveLength(0)
    await store.flush()
    expect(await platform.storage.query('nodes', {})).toHaveLength(1)
  })

  it('素材插队会顺带把此前 pending 的改动一起带走（不丢写）', async () => {
    const store = createCanvasStore({ platform, projectId: 'p1', debounceMs: 800 })
    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 0, y: 0 } })
    store.dispatch({
      kind: 'asset.put',
      asset: { hash: 'h-mix', mime: 'image/png', bytes: Uint8Array.from([9]) },
    })
    await store.flush()
    // 节点是被素材「顺路」带走的：若插队只写 assets，这里会是 0
    expect(await platform.storage.query('nodes', {})).toHaveLength(1)
    expect(await platform.storage.query('assets', {})).toHaveLength(1)
  })

  it('连续多次素材写入串行落库，最终状态完整', async () => {
    const store = createCanvasStore({ platform, projectId: 'p1', debounceMs: 800 })
    for (const h of ['h1', 'h2', 'h3']) {
      store.dispatch({ kind: 'asset.put', asset: { hash: h, mime: 'image/png', bytes: Uint8Array.from([1]) } })
    }
    await store.flush()
    const rows = await platform.storage.query('assets', {})
    expect(rows).toHaveLength(3)
  })
})

/**
 * 新节点默认尺寸档（项目偏好 #379 C5）。
 *
 * 判据落在**建出来的节点尺寸**上，不落在"setNodeScale 被调用过"：
 * 这一档真正会坏的方式是"某个建节点入口绕过了它"，而那只有在节点上才看得见。
 */
describe('canvas store / 新节点默认尺寸档（#379 C5）', () => {
  const createPrompt = (store: ReturnType<typeof createCanvasStore>) =>
    store.dispatch({ kind: 'node.create', projectId: 'p1', type: 'prompt', at: { x: 0, y: 0 } })

  it('★ 默认档（系数 1）：尺寸与 spec 的 min 完全一致（老项目观感不变）', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    createPrompt(store)
    const n = store.getSnapshot().nodes[0]!
    expect({ w: n.w, h: n.h }).toEqual({ w: 240, h: 160 })
  })

  it('★ 紧凑档 0.85 / 宽敞档 1.15：新节点按系数缩放并取整', () => {
    const small = createCanvasStore({ platform, projectId: 'p1' })
    small.setNodeScale(0.85)
    createPrompt(small)
    expect({ w: small.getSnapshot().nodes[0]!.w, h: small.getSnapshot().nodes[0]!.h }).toEqual({
      w: 204,
      h: 136,
    })

    const roomy = createCanvasStore({ platform, projectId: 'p2' })
    roomy.setNodeScale(1.15)
    createPrompt(roomy)
    expect({ w: roomy.getSnapshot().nodes[0]!.w, h: roomy.getSnapshot().nodes[0]!.h }).toEqual({
      w: 276,
      h: 184,
    })
  })

  it('★ 调用方显式给了尺寸就不受档位影响（模板自带版面，不许被偏好改掉）', () => {
    const store = createCanvasStore({ platform, projectId: 'p1' })
    store.setNodeScale(1.15)
    store.dispatch({
      kind: 'node.create',
      projectId: 'p1',
      type: 'prompt',
      at: { x: 0, y: 0 },
      size: { w: 300, h: 200 },
    })
    expect({ w: store.getSnapshot().nodes[0]!.w, h: store.getSnapshot().nodes[0]!.h }).toEqual({
      w: 300,
      h: 200,
    })
  })

  it('非法系数（0 / NaN / 负数）回落 1 —— 不建出 0 尺寸的节点', () => {
    for (const bad of [0, Number.NaN, -2]) {
      const store = createCanvasStore({ platform, projectId: 'p1' })
      store.setNodeScale(bad)
      createPrompt(store)
      expect(store.getSnapshot().nodes[0]!.w).toBe(240)
    }
  })

  /**
   * 瞬时提示的**语气档**（产品文档 §4.5「动态播报」）：`CanvasNotice` 按它选
   * `role=status` 还是 `role=alert`。这里钉住默认值与显式覆盖两条 ——
   * 默认必须是 `info`，否则所有正常提示都会被念成错误。
   */
  describe('瞬时提示的语气（§4.5 动态播报）', () => {
    it('默认是 info（正常提示不该被念成错误）', () => {
      const store = createCanvasStore({ platform, projectId: 'p1' })
      store.notify('已保存 3 张')
      expect(store.getNotice()?.tone).toBe('info')
    })

    it('显式传 error 时带上 error（拒绝 / 失败走 assertive 播报）', () => {
      const store = createCanvasStore({ platform, projectId: 'p1' })
      store.notify('没有渠道提供模型「X」', 'error')
      expect(store.getNotice()).toMatchObject({ text: '没有渠道提供模型「X」', tone: 'error' })
    })

    it('每次通知都换 id（界面按 id 判"这是新的一条"）', () => {
      const store = createCanvasStore({ platform, projectId: 'p1' })
      store.notify('一')
      const first = store.getNotice()!.id
      store.notify('二')
      expect(store.getNotice()!.id).not.toBe(first)
    })
  })
})
