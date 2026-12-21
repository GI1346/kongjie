import { describe, it, expect, vi } from 'vitest'
import { createMemoryPlatform } from '../../platform/memory'
import { BUILTIN_CHANNEL_IDS } from '../../domain/project/builtinChannels'
import { createChannelRepository } from './channelRepository'
import { workflowEntriesRowId } from '../../domain/project/workflowParams'

describe('channelRepository', () => {
  it('persists direct routing per channel and supports reverting to system settings', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    await repo.seedBuiltins()
    await repo.update('ch_builtin_65536_task', { forceDirect: true })
    const reopened = createChannelRepository(p.storage, p.credentials)
    await reopened.seedBuiltins()
    expect((await reopened.get('ch_builtin_65536_task'))?.forceDirect).toBe(true)
    expect((await reopened.get('ch_builtin_65536_chat'))?.forceDirect).toBeFalsy()
    await reopened.update('ch_builtin_65536_task', { forceDirect: false })
    expect((await repo.get('ch_builtin_65536_task'))?.forceDirect).toBeFalsy()
  })

  it('首次补齐内置渠道只批量写一次，不逐行放大存储请求', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    const put = vi.spyOn(p.storage, 'put')
    const bulkPut = vi.spyOn(p.storage, 'bulkPut')

    await repo.seedBuiltins()

    expect(bulkPut).toHaveBeenCalledTimes(1)
    expect(put.mock.calls.filter((call) => call[0] === 'channels')).toHaveLength(0)
  })

  it('seedBuiltins 幂等补齐常驻渠道，包含 SoonStudio 与它的站点协议', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    await repo.seedBuiltins()
    await repo.seedBuiltins()
    const rows = await repo.list()
    const soon = rows.find((channel) => channel.id === 'ch_builtin_soonstudio')
    expect(rows.filter((channel) => channel.id.startsWith('ch_builtin_'))).toHaveLength(7)
    expect(soon?.name).toBe('SoonStudio')
    expect(rows.find(({ id }) => id === 'ch_builtin_65536_chat')).toMatchObject({ protocol: '65536-chat', baseUrl: 'https://api-cn.65536.space', models: [], hasToken: false })
    expect(rows.find(({ id }) => id === 'ch_builtin_65536_task')).toMatchObject({ protocol: '65536-task', baseUrl: 'https://task.65536.space', models: [], hasToken: false })
    expect(rows.find(({ id }) => id === 'ch_builtin_65536_chat')?.credentialGroups).toEqual([
      expect.objectContaining({ name: 'Gemini - Std', priority: 0 }),
      expect.objectContaining({ name: 'OpenAi - Pro', priority: 0 }),
    ])
    expect(rows.find(({ id }) => id === 'ch_builtin_65536_task')?.credentialGroups).toEqual([
      expect.objectContaining({ name: '任务专用分组', priority: 0 }),
    ])
    expect(soon?.protocol).toBe('soonstudio')
    expect(soon?.baseUrl).toBe('https://soonstudio.ai')
    /**
     * RunningHub API 两条站（国内 / 国际）：同一条协议、两个地址、各自配置（用户 2026-11-14）。
     * 幂等靠 id，所以跑两遍仍然是这两条。
     */
    const rhCn = rows.find((channel) => channel.id === 'ch_builtin_runninghub')
    const rhGlobal = rows.find((channel) => channel.id === 'ch_builtin_runninghub_global')
    expect(rhCn?.baseUrl).toBe('https://www.runninghub.cn')
    expect(rhGlobal?.baseUrl).toBe('https://www.runninghub.ai')
    expect(rhGlobal?.protocol).toBe('runninghub-api')
    expect(rows.some((channel) => channel.id === 'ch_builtin_runninghub_llm')).toBe(false)
    expect(rows.some((channel) => channel.id === 'ch_builtin_runninghub_llm_global')).toBe(false)
  })

  it('upgrades unconfigured builtins idempotently and keeps saved groups unchanged', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    const chat = 'ch_builtin_65536_chat'
    const task = 'ch_builtin_65536_task'
    for (const [id, protocol] of [[chat, '65536-chat'], [task, '65536-task']] as const) {
      await p.storage.put('channels', {
        id, protocol, name: id, baseUrl: 'https://custom.example',
        credentialRef: `cred-${id}`, tokenTail: id === task ? 'saved' : null, hasToken: id === task,
        credentialGroups: [{ id: 'existing', name: id === task ? '我的任务 Key' : '默认分组', credentialRef: `cred-${id}`, hasToken: id === task, priority: 0, models: [], modelCache: [], createdAt: 1 }],
      })
    }
    const configuredBefore = await repo.get(task)
    await repo.seedBuiltins()
    const updated = await repo.get(chat)
    expect(updated?.baseUrl).toBe('https://custom.example')
    expect(updated?.credentialGroups).toEqual([
      expect.objectContaining({ id: 'existing', name: 'Gemini - Std', priority: 0 }),
      expect.objectContaining({ name: 'OpenAi - Pro', priority: 0 }),
    ])
    expect(new Set(updated?.credentialGroups.map((group) => group.credentialRef)).size).toBe(2)
    expect(await repo.get(task)).toEqual(configuredBefore)
    await repo.seedBuiltins()
    expect(await repo.get(chat)).toEqual(updated)
  })

  it('强制删除两条 RunningHub LLM 内置行，即使已经保存令牌和模型', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    const ids = ['ch_builtin_runninghub_llm', 'ch_builtin_runninghub_llm_global']
    for (const [index, id] of ids.entries()) {
      const credentialRef = `cred-llm-${index}`
      await p.storage.put('channels', {
        id,
        name: index === 0 ? '国内站 · RunningHub LLM' : '国际站 · RunningHub LLM',
        protocol: 'runninghub-llm',
        baseUrl: index === 0 ? 'https://llm.runninghub.cn' : 'https://llm.runninghub.ai',
        credentialRef,
        hasToken: true,
        models: [{ id: 'llm-model', category: 'chat', inputTypes: ['text'] }],
        modelCache: [],
        order: -996 + index,
        createdAt: 1,
      } as never)
      await repo.saveToken(credentialRef, `sk-llm-${index}`)
    }

    await repo.seedBuiltins()

    for (const [index, id] of ids.entries()) {
      expect(await repo.get(id)).toBeNull()
      expect(await repo.loadToken(`cred-llm-${index}`)).toBeNull()
    }
  })

  it('内置渠道可由资料抽屉改名，重新 seed 后名称不会被覆盖', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    await repo.seedBuiltins()
    await repo.update('ch_builtin_modelscope', { name: '我的 ModelScope' })
    await repo.seedBuiltins()
    expect((await repo.get('ch_builtin_modelscope'))?.name).toBe('我的 ModelScope')
    expect((await repo.get('ch_builtin_modelscope'))?.protocol).toBe('modelscope')
  })

  it('create / list / get / update', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    const ch = await repo.create({ name: 'A', protocol: 'mock', baseUrl: 'https://a' })
    expect(ch.credentialRef).toBeTruthy()
    expect(ch.credentialGroups).toHaveLength(1)
    expect(ch.credentialGroups[0]?.credentialRef).toBe(ch.credentialRef)
    expect(ch.credentialGroups[0]?.name).toBe('默认分组')

    expect(await repo.list()).toHaveLength(1)
    expect((await repo.get(ch.id))?.name).toBe('A')

    const upd = await repo.update(ch.id, { name: 'B', enabled: true })
    expect(upd.name).toBe('B')
    expect(upd.enabled).toBe(true)
  })

  it('内置渠道按固定顺序置顶，重排把 order 打平后也不会乱序', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    await repo.seedBuiltins()
    const before = await repo.list()
    await repo.reorder(before.map((channel) => channel.id))

    const user = await repo.create({ name: '用户渠道', protocol: 'mock', baseUrl: '' })
    const after = await repo.list()
    expect(after.slice(0, BUILTIN_CHANNEL_IDS.length).map((channel) => channel.id)).toEqual([
      ...BUILTIN_CHANNEL_IDS,
    ])
    expect(after.findIndex((channel) => channel.id === user.id)).toBe(
      BUILTIN_CHANNEL_IDS.length,
    )
  })

  it('saveToken / loadToken 往返', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    const ch = await repo.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    await repo.saveToken(ch.credentialRef!, 'sk-test')
    expect(await repo.loadToken(ch.credentialRef!)).toBe('sk-test')
  })

  it('★ #1129 M8：remove 一并清掉这条渠道的 AI 应用 / 工作流条目行，别的渠道不动', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    const a = await repo.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    const b = await repo.create({ name: 'B', protocol: 'mock', baseUrl: '' })
    await p.storage.put('presets', { id: workflowEntriesRowId(a.id), entries: [] } as never)
    await p.storage.put('presets', { id: workflowEntriesRowId(b.id), entries: [] } as never)
    await repo.remove(a.id)
    expect(await p.storage.query('presets', { id: workflowEntriesRowId(a.id) })).toHaveLength(0)
    expect(await p.storage.query('presets', { id: workflowEntriesRowId(b.id) })).toHaveLength(1)
  })

  it('remove 同时清理主凭据、备用凭据与新增分组凭据', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    const ch = await repo.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    const thirdRef = 'cred_third'
    await repo.update(ch.id, {
      credentialGroups: [
        ...ch.credentialGroups,
        {
          id: 'group_third',
          name: '第三组',
          credentialRef: thirdRef,
          tokenTail: null,
          hasToken: true,
          priority: -2,
          models: [],
          modelCache: [],
          createdAt: 2,
        },
      ],
    })
    await repo.saveToken(ch.credentialRef!, 'sk')
    await repo.saveToken(ch.altCredentialRef!, 'sk-alt')
    await repo.saveToken(thirdRef, 'sk-third')
    await repo.remove(ch.id)
    expect(await repo.get(ch.id)).toBeNull()
    expect(await repo.loadToken(ch.credentialRef!)).toBeNull()
    expect(await repo.loadToken(ch.altCredentialRef!)).toBeNull()
    expect(await repo.loadToken(thirdRef)).toBeNull()
  })

  it('删除固定先停用行、再清全部凭据、最后删行', async () => {
    const p = createMemoryPlatform()
    const events: string[] = []
    const repo = createChannelRepository(
      {
        ...p.storage,
        async put(table, row) {
          if (table === 'channels' && row.enabled === false) events.push('disabled')
          await p.storage.put(table, row)
        },
        async delete(table, id) {
          if (table === 'channels') events.push('row-deleted')
          await p.storage.delete(table, id)
        },
      },
      {
        ...p.credentials,
        async remove(ref) {
          events.push(`credential:${ref}`)
          await p.credentials.remove(ref)
        },
      },
    )
    const ch = await repo.create({ name: '删除顺序', protocol: 'mock', baseUrl: '' })
    await repo.saveToken(ch.credentialRef!, 'sk')
    await repo.saveToken(ch.altCredentialRef!, 'sk-alt')

    await repo.remove(ch.id)

    expect(events).toEqual([
      'disabled',
      `credential:${ch.credentialRef}`,
      `credential:${ch.altCredentialRef}`,
      'row-deleted',
    ])
  })

  it('removeToken 只清密文，渠道与凭据槽位保留（可再存）', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    const ch = await repo.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    await repo.saveToken(ch.credentialRef!, 'sk-1234567890abcd')
    await repo.removeToken(ch.credentialRef!)
    expect(await repo.loadToken(ch.credentialRef!)).toBeNull()
    expect(await repo.get(ch.id)).not.toBeNull()
    await repo.saveToken(ch.credentialRef!, 'sk-1234567890wxyz')
    expect(await repo.loadToken(ch.credentialRef!)).toBe('sk-1234567890wxyz')
  })

  it('create 分配递增排序位（新渠道排在末尾）', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    const a = await repo.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    const b = await repo.create({ name: 'B', protocol: 'mock', baseUrl: '' })
    expect(a.order).toBe(0)
    expect(b.order).toBe(1)
    expect((await repo.list()).map((c) => c.name)).toEqual(['A', 'B'])
  })

  it('reorder 重编号并落库；未列出的渠道不动、未知 id 忽略', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    const a = await repo.create({ name: 'A', protocol: 'mock', baseUrl: '' })
    const b = await repo.create({ name: 'B', protocol: 'mock', baseUrl: '' })
    const c = await repo.create({ name: 'C', protocol: 'mock', baseUrl: '' })
    await repo.reorder([c.id, 'nope', a.id, b.id])
    expect((await repo.list()).map((ch) => ch.name)).toEqual(['C', 'A', 'B'])
  })

  it('排序位取值相同时回落创建时间倒序（老数据全是 0，行为与加排序前一致）', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    // 直接写三行 order 为 0 的「老数据」
    await p.storage.put('channels', { id: 'old-1', name: '旧1', createdAt: 100, order: 0 })
    await p.storage.put('channels', { id: 'old-2', name: '旧2', createdAt: 300, order: 0 })
    await p.storage.put('channels', { id: 'old-3', name: '旧3', createdAt: 200, order: 0 })
    expect((await repo.list()).map((c) => c.name)).toEqual(['旧2', '旧3', '旧1'])
  })

  it('老数据缺失勾选列表时不从缓存自动选模型', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    const cache = [{ id: 'gpt-image-2', category: 'image', inputTypes: [] }]
    // 加 models 字段之前写下的行：没有 models 键
    await p.storage.put('channels', { id: 'legacy', name: '老', modelCache: cache, order: 0 })
    expect((await repo.get('legacy'))!.models).toEqual([])
    // 用户在选择面板里取消全选后的行：键在、值是空数组，必须保持为空
    await p.storage.put('channels', { id: 'cleared', name: '清空', modelCache: cache, models: [], order: 1 })
    expect((await repo.get('cleared'))!.models).toEqual([])
  })

  it('ignores legacy aliases on both the channel and its key groups', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    const models = [{ id: 'real-model', category: 'image', inputTypes: ['text'] }]
    await p.storage.put('channels', { id: 'legacy-map', name: '旧渠道', enabled: true, modelMap: { Alias: 'real-model' }, models, credentialGroups: [{ id: 'group', name: '旧分组', models, modelMap: { Alias: 'real-model' } }] })
    const loaded = await repo.get('legacy-map')
    expect(loaded?.models.map(({ id }) => id)).toEqual(['real-model'])
    expect(loaded).not.toHaveProperty('modelMap')
    expect(loaded?.credentialGroups[0]).not.toHaveProperty('modelMap')
  })

  it('已勾选模型的能力元数据跟随最新 modelCache 刷新', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    const cached = [
      { id: 'gemini-3.1-flash-image', category: 'image', inputTypes: ['text', 'image'] },
    ]
    await p.storage.put('channels', {
      id: 'ch-category-refresh',
      name: 'Comfly',
      protocol: 'comfly',
      baseUrl: 'https://ai.comfly.org',
      enabled: true,
      models: [{ id: 'gemini-3.1-flash-image', category: 'chat', inputTypes: ['text'] }],
      modelCache: cached,
      order: 1,
      createdAt: 1,
    } as never)
    const channel = await repo.get('ch-category-refresh')
    expect(channel?.models.map((model) => [model.id, model.category])).toEqual([
      ['gemini-3.1-flash-image', 'image'],
    ])
  })

  it('老行读回补 tokenTail / lastTest* 为 null，不炸', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    await p.storage.put('channels', { id: 'legacy', name: '老' })
    const ch = (await repo.get('legacy'))!
    expect(ch.tokenTail).toBeNull()
    expect(ch.lastTestAt).toBeNull()
    expect(ch.lastTestLatency).toBeNull()
    expect(ch.models).toEqual([])
  })

  /**
   * 对账 #517 的零迁移判据：老行没有 `hasToken` 这一列。
   *
   * - 有尾号的老行 ⇒ 一定存过 ⇒ `hasToken` 回落 `true`；
   * - 什么都没有的老行 ⇒ `false`。
   * 这样"存过但没尾号"只有新写入的那一行会带上，老数据行为不变。
   */
  it('★ 老行没有 hasToken 列：有尾号 ⇒ 存过；没尾号 ⇒ 没存过', async () => {
    const p = createMemoryPlatform()
    const repo = createChannelRepository(p.storage, p.credentials)
    await p.storage.put('channels', { id: 'withTail', name: '有尾号', tokenTail: '3f2a' })
    await p.storage.put('channels', { id: 'bare', name: '空行' })
    expect((await repo.get('withTail'))!.hasToken).toBe(true)
    expect((await repo.get('bare'))!.hasToken).toBe(false)
    /* 备用槽同一条口径 */
    await p.storage.put('channels', { id: 'alt', name: '备用槽', altTokenTail: 'abcd' })
    expect((await repo.get('alt'))!.hasAltToken).toBe(true)
  })
})
