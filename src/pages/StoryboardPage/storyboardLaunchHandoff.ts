import { splitSource } from '../../domain/storyboard/episodes'
import {
  addEpisode,
  emptyStoryboard,
  updateScript,
  updateSourceText,
  type StoryboardDoc,
} from '../../domain/storyboard/storyboard'

export type StoryboardLaunchMode = 'split' | 'single'

export interface StoryboardLaunchHandoff {
  projectId: string
  autoSplit: boolean
}

export interface StoryboardLaunchStats {
  chars: number
  chunks: number
  label: string
}

const SCRIPT_EXT_RE = /\.(?:txt|md|markdown)$/i

export function stripScriptExtension(fileName: string): string {
  return fileName.trim().replace(SCRIPT_EXT_RE, '').trim()
}

export function formatScriptFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function estimateStoryboardLaunchStats(
  text: string,
  mode: StoryboardLaunchMode,
): StoryboardLaunchStats {
  const trimmed = text.trim()
  const chars = trimmed.length
  if (chars === 0) {
    return { chars: 0, chunks: 0, label: '0 字 · 待载入剧本' }
  }
  if (mode === 'single') {
    return { chars, chunks: 1, label: `${chars} 字 · 单集剧本` }
  }
  const chunks = splitSource(text).length
  return {
    chars,
    chunks,
    label: `${chars} 字 · 预计切分 ${chunks} 集`,
  }
}

export function buildStoryboardLaunchDoc(input: {
  projectId: string
  title: string
  text: string
  mode: StoryboardLaunchMode
  now?: number
}): StoryboardDoc {
  const now = input.now ?? Date.now()
  const title = input.title.trim()
  const rawText = input.text
  let doc = emptyStoryboard(input.projectId, now)
  if (title) {
    doc = updateScript(doc, { title }, now)
  }
  if (!rawText.trim()) {
    return doc
  }
  if (input.mode === 'single') {
    doc = updateScript(doc, { body: rawText }, now)
    doc = addEpisode(doc, now)
    const first = doc.episodes[0]
    if (first && title) {
      doc = {
        ...doc,
        episodes: doc.episodes.map((ep) =>
          ep.id === first.id ? { ...ep, title } : ep,
        ),
      }
    }
    return doc
  }
  return updateSourceText(doc, rawText, now)
}

export function consumeStoryboardLaunchHandoff(
  state: unknown,
  projectId: string,
): StoryboardLaunchHandoff | null {
  if (!state || typeof state !== 'object') return null
  const candidate = (state as { storyboardLaunchHandoff?: unknown })
    .storyboardLaunchHandoff
  if (!candidate || typeof candidate !== 'object') return null
  const handoff = candidate as Partial<StoryboardLaunchHandoff>
  if (handoff.projectId !== projectId || handoff.autoSplit !== true) {
    return null
  }
  return { projectId, autoSplit: true }
}

export function clearWindowStoryboardHandoffState(): void {
  if (
    typeof window === 'undefined' ||
    typeof window.history?.replaceState !== 'function'
  ) {
    return
  }
  const current = window.history.state
  if (!current || typeof current !== 'object') return
  const record = current as { usr?: Record<string, unknown> }
  if (!record.usr || !('storyboardLaunchHandoff' in record.usr)) return
  const restUsr = { ...record.usr }
  delete restUsr.storyboardLaunchHandoff
  window.history.replaceState({ ...record, usr: restUsr }, '')
}
