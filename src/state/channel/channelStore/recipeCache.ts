import type { StoragePort } from '../../../platform/ports'
import type { PresetStore } from '../../project/presetStore'
import { NO_RECIPE, recipeFromRow, rememberRecipe, resolveForNode } from '../../../domain/project/generationPreset'
import type { Channel } from '../../../domain/project/channel'

export interface RecipeCachePorts {
  storage?: StoragePort
  presets: Pick<PresetStore, 'loadAll' | 'save' | 'saveRecipeMemory'>
  setState: (partial: { recipeMemory: boolean }) => void
  recipeMemory: () => boolean
  routableChannels: () => Channel[]
  now: () => number
}

// 各平台独立，批量导入的同步事务内不发起存储读取。
export const importRecipes = new WeakMap<StoragePort, (category: string) => ReturnType<typeof resolveForNode>>()

export interface RecipeCache {
  current(category: string): ReturnType<typeof resolveForNode>
  ensure(): Promise<void>
  writeDefault: WriteRecipe
  remember: WriteRecipe
  setMemory(enabled: boolean): Promise<void>
  defaultForNewNode(
    node: { channelId?: string; model?: string },
    category?: string,
  ): Promise<ReturnType<typeof resolveForNode>>
}

type WriteRecipe = (channelId: string, model: string, params: Record<string, unknown>) => Promise<void>
export function createRecipeCache(ports: RecipeCachePorts): RecipeCache {
  const cache = new Map<string, typeof NO_RECIPE>()
  // 同一渠道切到视频后，仍能找到用户最后手选的图片参数。
  const byMode = new Map<string, typeof NO_RECIPE>()
  const rowId = (mode: string) => 'canvasImport:' + mode
  let writes = Promise.resolve()
  let loaded = false
  let loading: Promise<void> | null = null
  let lastRecipeAt = 0
  const nextRecipeAt = (): number => {
    const now = ports.now()
    lastRecipeAt = now > lastRecipeAt ? now : lastRecipeAt + 1
    return lastRecipeAt
  }

  const ensure = (): Promise<void> => {
    if (loaded) return Promise.resolve()
    if (loading) return loading
    loading = (async () => {
      const rows = await ports.presets.loadAll()
      cache.clear()
      for (const [channelId, recipe] of rows) {
        cache.set(channelId, recipe)
        if (recipe.savedAt > lastRecipeAt) lastRecipeAt = recipe.savedAt
      }
      await Promise.all(['image','video'].map(async mode => {
        const rows = await ports.storage?.query('presets', { id:rowId(mode) }).catch(()=>[])
        const recipe = recipeFromRow(rows?.[0])
        if (recipe.channelId) byMode.set(mode,recipe)
        lastRecipeAt = Math.max(lastRecipeAt,recipe.savedAt)
      }))
      loaded = true
    })().finally(() => {
      loading = null
    })
    return loading
  }

  const writeDefault: WriteRecipe = async (channelId, model, params) => {
    try {
      if (!loaded) await ensure()
    } catch {
      // A failed preset read must not prevent saving the user's explicit choice.
    }
    const next = rememberRecipe(channelId, model, params, nextRecipeAt())
    if (!next) return
    cache.set(channelId, next)
    await ports.presets.save(next)
  }

  return {
    ensure,
    current(category) {
      if (!loaded || !ports.recipeMemory()) return null
      const latest = byMode.get(category)
      const resolved = resolveForNode({}, ports.routableChannels(), id => {
        const recipe = cache.get(id)
        if (latest?.channelId === id && (!recipe || recipe.savedAt <= latest.savedAt || recipe.params.mode !== category)) return latest
        if (recipe?.params.mode && recipe.params.mode !== category) return NO_RECIPE
        return recipe ?? NO_RECIPE
      }, category)
      return resolved?.substituted ? {...resolved,params:{}} : resolved
    },
    writeDefault,
    async remember(channelId, model, params) {
      if (!ports.recipeMemory()) return
      if (!loaded) await ensure()
      const saving = writeDefault(channelId, model, params)
      const mode = params.mode
      const recipe = cache.get(channelId)
      if (recipe && recipe.model === model && (mode === 'image' || mode === 'video')) {
        byMode.set(mode,recipe)
        const row = { ...recipe, id:rowId(mode) }
        writes = writes.then(async () => { await ports.storage?.put('presets', row) }).catch(()=>undefined)
      }
      await Promise.all([saving,writes])
    },
    async setMemory(enabled) {
      ports.setState({ recipeMemory: enabled })
      await ports.presets.saveRecipeMemory(enabled)
    },
    async defaultForNewNode(node, category) {
      await ensure()
      return resolveForNode(node, ports.routableChannels(), id => cache.get(id) ?? NO_RECIPE, category)
    },
  }
}
