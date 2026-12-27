import { isPixelCatSkinId, type PixelCatSkinId } from '../../shared/pixelCat'

export interface PixelCatPreferences {
  skinId: PixelCatSkinId
  wanderEnabled: boolean
  bubblesEnabled: boolean
}

const STORAGE_KEY = 'qinghua.pixelCat.prefs.v1'

const DEFAULT_PREFS: PixelCatPreferences = {
  skinId: 'ink-white',
  wanderEnabled: true,
  bubblesEnabled: true,
}

const listeners = new Set<() => void>()

function readStored(): PixelCatPreferences {
  if (typeof window === 'undefined' || !window.localStorage) return DEFAULT_PREFS
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_PREFS
    const parsed = JSON.parse(raw) as Partial<PixelCatPreferences>
    return {
      skinId: isPixelCatSkinId(parsed.skinId) ? parsed.skinId : DEFAULT_PREFS.skinId,
      wanderEnabled: typeof parsed.wanderEnabled === 'boolean' ? parsed.wanderEnabled : true,
      bubblesEnabled: typeof parsed.bubblesEnabled === 'boolean' ? parsed.bubblesEnabled : true,
    }
  } catch {
    return DEFAULT_PREFS
  }
}

let cached: PixelCatPreferences = readStored()

function commit(next: PixelCatPreferences): void {
  if (
    cached.skinId === next.skinId &&
    cached.wanderEnabled === next.wanderEnabled &&
    cached.bubblesEnabled === next.bubblesEnabled
  ) {
    return
  }
  cached = next
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      /* 隐私模式写满忽略 */
    }
  }
  for (const listener of listeners) listener()
}

export function subscribePixelCatPrefs(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getPixelCatPrefs(): PixelCatPreferences {
  return cached
}

export function setPixelCatSkin(skinId: PixelCatSkinId): void {
  if (!isPixelCatSkinId(skinId)) return
  commit({ ...cached, skinId })
}

export function setPixelCatWander(wanderEnabled: boolean): void {
  commit({ ...cached, wanderEnabled })
}

export function setPixelCatBubbles(bubblesEnabled: boolean): void {
  commit({ ...cached, bubblesEnabled })
}

export function __resetPixelCatPrefsForTest(): void {
  cached = DEFAULT_PREFS
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(STORAGE_KEY)
    } catch {
      /* ignore */
    }
  }
  for (const listener of listeners) listener()
}
