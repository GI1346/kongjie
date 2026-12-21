import type { StoragePort } from '../../../platform/ports'
import { recipeFromRow, type GenerationRecipe } from '../../../domain/project/generationPreset'

export type RecipeMode = 'image' | 'video' | 'chat'
export type ManualRecipes = Partial<Record<RecipeMode, GenerationRecipe>>

const fields = [
  'ratio', 'resolution', 'quality', 'background', 'outputMode', 'size', 'durationSec',
  'videoMode', 'refMode', 'generateAudio', 'mjStylize', 'mjWeird', 'mjChaos', 'mjPersonalize',
] as const
const rowId = (mode: RecipeMode) => 'manualRecipe:' + mode

/** 普通建节点不写这里。只接受画布参数面板和用户经 MCP 明确要求的锁定。 */
export function createManualRecipes(storage: StoragePort) {
  const cache: ManualRecipes = {}
  let loading: Promise<void> | undefined
  let writes = Promise.resolve()
  return {
    async read(): Promise<ManualRecipes> {
      loading ??= Promise.all((['image','video','chat'] as const).map(async mode => {
        const [row] = await storage.query('presets', { id: rowId(mode) })
        const recipe = recipeFromRow(row)
        if (recipe.channelId && recipe.model) cache[mode] ??= recipe
      })).then(() => undefined).catch(error => { loading = undefined; throw error })
      await Promise.all([loading, writes])
      return { ...cache }
    },
    save(mode: RecipeMode, channelId: string, model: string, values: Record<string, unknown>) {
      if (!channelId || !model) return Promise.resolve()
      const params = Object.fromEntries(fields.flatMap(key =>
        values[key] == null ? [] : [[key, values[key]]]))
      const recipe = { channelId, model, params, savedAt: Date.now() }
      // 仅发布已持久化的参数。失败时保留上一次成功值，后续写入仍按顺序执行。
      const write = writes.then(async () => {
        await storage.put('presets', { id: rowId(mode), ...recipe } as never)
        cache[mode] = recipe
      })
      writes = write.then(() => undefined, () => undefined)
      return write
    },
  }
}
