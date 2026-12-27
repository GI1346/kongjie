import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  buildLaunchProjectName,
  buildLaunchRequestAndDraft,
  clearWindowLaunchHandoffState,
  consumeEcommerceLaunchHandoff,
  ecommerceLaunchCategories,
  ecommerceLaunchModesForCategory,
  ecommerceLaunchpadVisibility,
  initialLaunchpadModeOptions,
  initialLaunchpadModeStates,
  resolveLaunchMode,
  validateLaunchpadSubmission,
  withAutoModelSourceOption,
} from './ecommerceLaunchpadState'
import { EcommerceLaunchpadFields } from './EcommerceLaunchpadFields'

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>()
  return {
    ...actual,
    useNavigate: () => vi.fn(),
  }
})

describe('ecommerceLaunchpadState', () => {
  it('exposes 3 categories totaling 12 real modes', () => {
    const categories = ecommerceLaunchCategories()
    expect(categories).toEqual([
      { id: 'product', label: '商品', count: 6 },
      { id: 'video', label: '视频', count: 2 },
      { id: 'wear', label: '穿戴', count: 4 },
    ])
    const allModes = categories.flatMap((c) => ecommerceLaunchModesForCategory(c.id))
    expect(allModes).toHaveLength(12)
  })

  it('tracks required and optional reference slots per mode and auto-switches modelSource', () => {
    expect(ecommerceLaunchpadVisibility(resolveLaunchMode('product-set')).showReferenceBlock).toBe(false)
    expect(ecommerceLaunchpadVisibility(resolveLaunchMode('product-recreate')).referenceRequired).toBe(true)
    expect(ecommerceLaunchpadVisibility(resolveLaunchMode('video-recreate')).referenceRequired).toBe(true)
    expect(ecommerceLaunchpadVisibility(resolveLaunchMode('wear-tryon')).referenceRequired).toBe(true)

    const wearModel = resolveLaunchMode('wear-model')
    expect(ecommerceLaunchpadVisibility(wearModel)).toMatchObject({
      showReferenceBlock: true,
      referenceRequired: false,
    })
    expect(withAutoModelSourceOption(wearModel, { modelSource: 'ai' }, 1).modelSource).toBe('upload')
    expect(withAutoModelSourceOption(wearModel, { modelSource: 'upload' }, 0).modelSource).toBe('ai')
  })

  it('blocks empty product submissions and checks required reference / chat target before launch', () => {
    const modeStates = initialLaunchpadModeStates()
    const modeOptions = initialLaunchpadModeOptions()
    const setMode = resolveLaunchMode('product-set')

    expect(
      validateLaunchpadSubmission({
        mode: setMode,
        modeOptions: modeOptions[setMode.id]!,
        modeFormState: modeStates[setMode.id]!,
        modeStates,
        model: '',
        productCount: 0,
        referenceCount: 0,
        chatTargetLabel: 'Deepseek 4.1 Flash',
      }),
    ).toBe('请先上传至少 1 张商品原图，或点击左下角直接进入空白工作台')

    expect(
      validateLaunchpadSubmission({
        mode: setMode,
        modeOptions: modeOptions[setMode.id]!,
        modeFormState: modeStates[setMode.id]!,
        modeStates,
        model: '',
        productCount: 1,
        referenceCount: 0,
        chatTargetLabel: '',
      }),
    ).toContain('对话模型')

    expect(
      validateLaunchpadSubmission({
        mode: setMode,
        modeOptions: modeOptions[setMode.id]!,
        modeFormState: modeStates[setMode.id]!,
        modeStates,
        model: '',
        productCount: 1,
        referenceCount: 0,
        chatTargetLabel: 'Deepseek 4.1 Flash',
      }),
    ).toBeNull()

    const recreate = resolveLaunchMode('product-recreate')
    expect(
      validateLaunchpadSubmission({
        mode: recreate,
        modeOptions: modeOptions[recreate.id]!,
        modeFormState: modeStates[recreate.id]!,
        modeStates,
        model: '',
        productCount: 1,
        referenceCount: 0,
        chatTargetLabel: 'Deepseek 4.1 Flash',
      }),
    ).toBe('先上传一张爆款参考图')
  })

  it('builds consistent request, draft and one-shot launch handoff', () => {
    const mode = resolveLaunchMode('product-set')
    const modeStates = initialLaunchpadModeStates()
    modeStates[mode.id] = {
      ...modeStates[mode.id]!,
      note: '防水金属网面音箱，极简北欧桌面',
      resolution: '2K',
    }
    const modeOptions = initialLaunchpadModeOptions()
    expect(buildLaunchProjectName(mode, modeStates[mode.id]!.note)).toBe('商品套图 · 防水金属网面音箱')

    const { request, draft } = buildLaunchRequestAndDraft({
      mode,
      modeFormState: modeStates[mode.id]!,
      modeOptions: modeOptions[mode.id]!,
      modeStates,
      model: 'Nano Banana 3',
      products: [{ nodeId: 'hash_p1', hash: 'hash_p1', preview: null }],
      references: [],
    })
    expect(request.productNodeId).toBe('hash_p1')
    expect(request.model).toBe('Nano Banana 3')
    expect(request.resolution).toBe('2K')
    expect(draft.productNodeIds).toEqual(['hash_p1'])
    expect(draft.modeLabel).toBe('商品套图')

    const handoffState = {
      ecommerceLaunchHandoff: {
        projectId: 'proj_1',
        autoGenerate: true as const,
        request,
      },
    }
    expect(consumeEcommerceLaunchHandoff(handoffState, 'other_proj')).toBeNull()
    expect(consumeEcommerceLaunchHandoff(handoffState, 'proj_1')?.request.productNodeId).toBe('hash_p1')

    const replaceState = vi.fn()
    const origWindow = globalThis.window
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        history: {
          state: { usr: { ecommerceLaunchHandoff: handoffState.ecommerceLaunchHandoff, keep: 1 } },
          replaceState,
        },
      },
    })
    try {
      clearWindowLaunchHandoffState()
      expect(replaceState).toHaveBeenCalledWith({ usr: { keep: 1 } }, '')
    } finally {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow })
    }
  })

  it('renders product upload dropzone, reference card when required and core parameters', () => {
    const mode = resolveLaunchMode('wear-tryon')
    const modeStates = initialLaunchpadModeStates()
    const html = renderToStaticMarkup(
      createElement(EcommerceLaunchpadFields, {
        mode,
        formState: modeStates[mode.id]!,
        modeOptions: {},
        visibility: ecommerceLaunchpadVisibility(mode),
        productFiles: [],
        referenceFiles: [],
        dragTarget: null,
        orderedPlatforms: [{ id: 'amazon', name: '亚马逊', group: 'cross-border', ratios: ['1:1'], languages: ['en'], countHint: '', rules: '', updatedAt: '', sourceNote: '' }],
        resolutionChoices: [{ value: 'auto', label: '自动' }, { value: '2K', label: '2K' }],
        chatModels: ['Deepseek 4.1 Flash'],
        resolvedIntentModel: 'Deepseek 4.1 Flash',
        imageModels: ['Nano Banana 3'],
        videoModels: [],
        activeModel: '',
        onSetDragTarget: vi.fn(),
        onAppendFiles: vi.fn(),
        onRemoveFile: vi.fn(),
        onUpdateForm: vi.fn(),
        onSetModeOption: vi.fn(),
        onIntentModelChange: vi.fn(),
        onGenerateModelChange: vi.fn(),
      }),
    )
    expect(html).toContain('data-ecommerce-launch-product-drop')
    expect(html).toContain('data-ecommerce-launch-reference-drop')
    expect(html).toContain('data-ecommerce-launch-note')
    expect(html).toContain('data-ecommerce-launch-platform')
    expect(html).toContain('放入商品原图')
    expect(html).toContain('目标平台与语言')
    expect(html).toContain('必填')
  })

  it('renders hero preview and filmstrip when product images are selected', () => {
    const mode = resolveLaunchMode('product-set')
    const modeStates = initialLaunchpadModeStates()
    const html = renderToStaticMarkup(
      createElement(EcommerceLaunchpadFields, {
        mode,
        formState: modeStates[mode.id]!,
        modeOptions: { setStrategy: 'smart' },
        visibility: ecommerceLaunchpadVisibility(mode),
        productFiles: [
          { id: 'p1', file: new File(['a'], 'speaker-1.png', { type: 'image/png' }), url: 'blob:p1' },
          { id: 'p2', file: new File(['b'], 'speaker-2.png', { type: 'image/png' }), url: 'blob:p2' },
        ],
        referenceFiles: [],
        dragTarget: null,
        orderedPlatforms: [{ id: 'amazon', name: '亚马逊', group: 'cross-border', ratios: ['1:1'], languages: ['en'], countHint: '', rules: '', updatedAt: '', sourceNote: '' }],
        resolutionChoices: [{ value: 'auto', label: '自动' }, { value: '2K', label: '2K' }],
        chatModels: ['Deepseek 4.1 Flash'],
        resolvedIntentModel: 'Deepseek 4.1 Flash',
        imageModels: ['Nano Banana 3'],
        videoModels: [],
        activeModel: '',
        onSetDragTarget: vi.fn(),
        onAppendFiles: vi.fn(),
        onRemoveFile: vi.fn(),
        onUpdateForm: vi.fn(),
        onSetModeOption: vi.fn(),
        onIntentModelChange: vi.fn(),
        onGenerateModelChange: vi.fn(),
      }),
    )
    expect(html).toContain('原图 1 / 2')
    expect(html).toContain('data-ecommerce-launch-product-item')
    expect(html).toContain('预览第 2 张商品图')
    expect(html).toContain('data-ecommerce-launch-strategy')
  })
})
