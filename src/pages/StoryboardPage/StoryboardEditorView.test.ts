import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  addCharacter,
  addEpisode,
  addScene,
  addShot,
  addShotLine,
  emptyStoryboard,
  shotsOf,
  storyboardStats,
} from '../../domain/storyboard/storyboard'
import { AssetPlatformProvider } from '../../features/shared/assets/AssetPlatformContext'
import { StoryboardEditorView } from './StoryboardEditorView'
import type { StoryboardEditorViewProps, StoryboardStage } from './StoryboardEditor.types'

function props(
  options: { shotImageHash?: string; emptyEpisodes?: boolean; stage?: StoryboardStage; withAssets?: boolean } = {},
): StoryboardEditorViewProps {
  let doc = emptyStoryboard('project-1', 1)
  if (options.withAssets) {
    doc = addCharacter(doc, 2)
    doc = addScene(doc, 3)
  }
  if (!options.emptyEpisodes) {
    doc = addEpisode(doc, 4)
    const episode = doc.episodes[0]!
    doc = addShot(doc, episode.id, 5)
    const shot = doc.shots[0]!
    doc = addShotLine(doc, shot.id, { text: '测试台词' }, 6)
    if (options.shotImageHash) {
      doc = {
        ...doc,
        shots: doc.shots.map((item) =>
          item.id === shot.id ? { ...item, imageHash: options.shotImageHash } : item,
        ),
      }
    }
  }
  const episode = doc.episodes[0] ?? null
  const shots = episode ? shotsOf(doc, episode.id) : []
  const noop = () => undefined
  const actions = new Proxy(
    {},
    { get: () => noop },
  ) as unknown as StoryboardEditorViewProps['actions']

  return {
    projectId: doc.projectId,
    projectName: '结构测试',
    status: '',
    ...(options.stage ? { stage: options.stage } : {}),
    doc,
    stats: storyboardStats(doc),
    episodes: doc.episodes,
    selected: episode,
    selectedIndex: episode ? 0 : -1,
    shots,
    selectedSourceText: '',
    liveNodeIds: new Set<string>(),
    needNodes: shots,
    laidCount: 0,
    videoPending: 0,
    voicePending: 0,
    timeline: { clips: [], missing: [] },
    timelineSrt: '',
    timelineSrtCues: 0,
    confirming: '',
    merge: null,
    merges: [],
    mergeScan: { kind: 'idle', text: '' },
    mergeConfirmId: '',
    split: { kind: 'idle', text: '' },
    splitConfirm: false,
    breaking: 'idle',
    breakMsg: '',
    breakConfirm: false,
    lay: { kind: 'idle', text: '' },
    preview: null,
    sourcePreview: null,
    rendering: false,
    voiceBusy: {},
    digitalHumanBusy: null,
    videoUpscaleBusy: null,
    videoEraseBusy: null,
    videoEditBusy: null,
    videoExtendBusy: null,
    chatTarget: null,
    speechTarget: null,
    digitalHumanTarget: null,
    videoUpscaleTargets: [],
    videoEraseTargets: [],
    videoEditTargets: [],
    videoExtendTargets: [],
    projection: {} as never,
    graph: { nodes: [], edges: [] },
    executionStatus: {
      subjectStateOf: () => undefined,
      isRunning: false,
    },
    canRenderLocally: false,
    actions,
    imageActions: new Proxy({}, { get: () => noop }) as never,
    videoActions: new Proxy({}, { get: () => noop }) as never,
    digitalHumanActions: new Proxy({}, { get: () => noop }) as never,
    audioActions: new Proxy({}, { get: () => noop }) as never,
    authoringActions: new Proxy({}, { get: () => noop }) as never,
    exportActions: new Proxy({}, { get: () => noop }) as never,
    shotActions: {
      layOut: async () => undefined,
      syncPrompts: noop,
    },
  }
}

function render(viewProps: StoryboardEditorViewProps): string {
  return renderToStaticMarkup(
    createElement(
      AssetPlatformProvider,
      {
        platform: {
          assets: {
            read: async () => null,
            readUrl: async () => null,
          },
        } as never,
      },
      createElement(StoryboardEditorView, viewProps),
    ),
  )
}

describe('StoryboardEditorView three-stage layout', () => {
  it('defaults to script stage when project has no episodes and keeps source/script hooks', () => {
    const html = render(props({ emptyEpisodes: true }))
    expect(html).toContain('data-storyboard-active-stage="script"')
    expect(html).toContain('data-storyboard-stage-tab="script"')
    expect(html).toContain('data-storyboard-stage-tab="cast"')
    expect(html).toContain('data-storyboard-stage-tab="shots"')
    expect(html).toContain('data-storyboard-preview')
    expect(html).toContain('data-storyboard-export')
    expect(html).toContain('data-storyboard-export-menu-toggle')
    expect(html).toContain('data-storyboard-log')
    expect(html).toContain('data-storyboard-source-import')
    expect(html).toContain('data-storyboard-source-text')
    expect(html).toContain('data-storyboard-split-run')
    expect(html).toContain('data-storyboard-script-title')
    expect(html).toContain('data-storyboard-script-logline')
    expect(html).toContain('data-storyboard-script-body')
  })

  it('renders full-width cast stage with asset management and duplicate scan controls', () => {
    const html = render(props({ stage: 'cast', withAssets: true }))
    expect(html).toContain('data-storyboard-active-stage="cast"')
    expect(html).toContain('② 角色与场景 (2)')
    expect(html).toContain('data-storyboard-merge-scan')
    expect(html).toContain('data-storyboard-add-character')
    expect(html).toContain('data-storyboard-add-scene')
    expect(html).toContain('data-storyboard-character')
    expect(html).toContain('data-storyboard-scene')
  })

  it('defaults to shots stage when episodes exist and groups shot toolbar into 3 semantic sections', () => {
    const html = render(props())
    expect(html).toContain('data-storyboard-active-stage="shots"')
    expect(html).toContain('data-storyboard-add-episode')
    expect(html).toContain('data-storyboard-episode-title')
    expect(html).toContain('data-storyboard-tb-group="breakdown"')
    expect(html).toContain('data-storyboard-tb-group="generate"')
    expect(html).toContain('data-storyboard-tb-group="canvas"')
    expect(html).toContain('data-storyboard-breakdown-run')
    expect(html).toContain('data-storyboard-add-shot')
    expect(html).toContain('data-storyboard-run-all')
    expect(html).toContain('data-storyboard-lay-out')
    expect(html).toContain('data-storyboard-sync-prompts')
    expect(html).toContain('data-storyboard-open-canvas')
    expect(html).toContain('data-storyboard-shot')
    expect(html).not.toContain('data-storyboard-shots-empty')
  })

  it('uses business media before canvas projection for status and generation', () => {
    const html = render(props({ shotImageHash: 'image-hash' }))
    const runButton = html.match(
      /<button[^>]*data-storyboard-shot-run[^>]*>/,
    )?.[0]

    expect(html).toContain('data-kind="done"')
    expect(runButton).toBeDefined()
    expect(runButton).not.toContain('disabled')
  })
})
