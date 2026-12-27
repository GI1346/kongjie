import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useNavigate } from 'react-router-dom'
import { useChannels } from '../../app/providers/ChannelStoreProvider'
import { usePlatform } from '../../app/providers/PlatformProvider'
import { resolveRoutedChatTarget } from '../../domain/shared/chatTarget'
import { projectRoute } from '../../domain/shared/workbench'
import { ECOMMERCE_PLATFORMS } from '../../domain/ecommerce/platforms'
import { normalizeEcommerceModeOptions } from '../../domain/ecommerce/modeOptions'
import { importEcommerceAsset } from '../../features/ecommerce/importEcommerceAsset'
import { createProjectRepository } from '../../state/project/repository'
import { saveEcommerceDraft } from '../../state/project/ecommerceDraft'
import { ArrowRight, Icon } from '../../ui/icon'
import type {
  EcommerceUpload,
  StudioCategory,
  StudioMode,
} from '../../workbenches/ecommerce/studio/studioContracts'
import {
  nextModeFormAfterModelChange,
  orderedStudioPlatforms,
  studioImageParameterChoices,
} from '../../workbenches/ecommerce/studio/controller/studioFormProjection'
import { imageParamOptionsByModel as imageParamOptionsOfModels } from './ecommercePage/pageResultProjection'
import {
  buildLaunchProjectName,
  buildLaunchRequestAndDraft,
  ECOMMERCE_LAUNCH_MAX_PRODUCTS,
  ECOMMERCE_LAUNCH_MAX_REFERENCES,
  ecommerceLaunchCategories,
  ecommerceLaunchModesForCategory,
  ecommerceLaunchpadVisibility,
  ecommerceLaunchSummaryText,
  initialLaunchpadModeOptions,
  initialLaunchpadModeStates,
  resolveLaunchMode,
  validateLaunchpadSubmission,
  withAutoModelSourceOption,
} from './ecommerceLaunchpadState'
import {
  EcommerceLaunchpadFields,
  type PickedLaunchFile,
} from './EcommerceLaunchpadFields'
import styles from './EcommerceLaunchpad.module.css'

const DEFAULT_CATEGORY: StudioCategory = 'product'
const DEFAULT_MODE_ID = 'product-set'

export function EcommerceLaunchpad() {
  const platform = usePlatform()
  const channels = useChannels()
  const navigate = useNavigate()
  const previewUrlsRef = useRef<Set<string>>(new Set())

  const [category, setCategory] = useState<StudioCategory>(DEFAULT_CATEGORY)
  const [modeId, setModeId] = useState<string>(DEFAULT_MODE_ID)
  const [modeStates, setModeStates] = useState(initialLaunchpadModeStates)
  const [modeOptionsByMode, setModeOptionsByMode] = useState(initialLaunchpadModeOptions)
  const [productFiles, setProductFiles] = useState<PickedLaunchFile[]>([])
  const [referenceFiles, setReferenceFiles] = useState<PickedLaunchFile[]>([])
  const [dragTarget, setDragTarget] = useState<'product' | 'reference' | null>(null)
  const [imageModel, setImageModel] = useState('')
  const [videoModel, setVideoModel] = useState('')
  const [intentModel, setIntentModel] = useState('')
  const [busy, setBusy] = useState<'blank' | 'run' | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const urls = previewUrlsRef.current
    return () => {
      for (const url of urls) URL.revokeObjectURL(url)
      urls.clear()
    }
  }, [])

  const channelList = useSyncExternalStore(
    channels.subscribe,
    () => channels.getState().channels,
    () => channels.getState().channels,
  )
  const routeStrategy = useSyncExternalStore(
    channels.subscribe,
    () => channels.getState().routeStrategy,
    () => channels.getState().routeStrategy,
  )

  const imageModels = useMemo(
    () => channels.globalModelsOf('image').map((item) => item.id),
    [channels, channelList],
  )
  const videoModels = useMemo(
    () => channels.globalModelsOf('video').map((item) => item.id),
    [channels, channelList],
  )
  const chatModels = useMemo(
    () => channels.globalModelsOf('chat').map((item) => item.id),
    [channels, channelList],
  )
  const imageParamOptionsByModel = useMemo(
    () => imageParamOptionsOfModels(imageModels),
    [imageModels],
  )

  const resolvedIntentModel = useMemo(() => {
    if (chatModels.includes(intentModel)) return intentModel
    return (
      chatModels.find((name) => resolveRoutedChatTarget(channelList, name, routeStrategy) !== null) ??
      chatModels[0] ??
      ''
    )
  }, [channelList, chatModels, intentModel, routeStrategy])

  const chatTarget = useMemo(
    () => resolveRoutedChatTarget(channelList, resolvedIntentModel, routeStrategy),
    [channelList, resolvedIntentModel, routeStrategy],
  )

  const categories = useMemo(() => ecommerceLaunchCategories(), [])
  const categoryModes = useMemo(() => ecommerceLaunchModesForCategory(category), [category])
  const mode = useMemo(() => resolveLaunchMode(modeId), [modeId])
  const activeModel = mode.mediaKind === 'video' ? videoModel : imageModel
  const formState = modeStates[mode.id]!
  const rawModeOptions = modeOptionsByMode[mode.id]!
  const modeOptions = useMemo(
    () => withAutoModelSourceOption(mode, rawModeOptions, referenceFiles.length),
    [mode, rawModeOptions, referenceFiles.length],
  )
  const visibility = useMemo(() => ecommerceLaunchpadVisibility(mode), [mode])
  const orderedPlatforms = useMemo(() => orderedStudioPlatforms(ECOMMERCE_PLATFORMS), [])
  const { resolutionChoices } = useMemo(
    () => studioImageParameterChoices(imageParamOptionsByModel, activeModel),
    [activeModel, imageParamOptionsByModel],
  )
  const summaryText = useMemo(
    () => ecommerceLaunchSummaryText(mode, formState, modeOptions),
    [formState, mode, modeOptions],
  )

  const updateForm = (patch: Partial<typeof formState>) => {
    setModeStates((current) => ({
      ...current,
      [mode.id]: { ...current[mode.id]!, ...patch },
    }))
  }

  const setModeOption = (key: string, value: string) => {
    setModeOptionsByMode((current) => ({
      ...current,
      [mode.id]: normalizeEcommerceModeOptions({ ...current[mode.id], [key]: value }),
    }))
  }

  const selectCategory = (next: StudioCategory) => {
    const first = ecommerceLaunchModesForCategory(next)[0]
    setCategory(next)
    if (first) setModeId(first.id)
    setError('')
  }

  const selectMode = (next: StudioMode) => {
    setCategory(next.category)
    setModeId(next.id)
    setError('')
  }

  const appendFiles = (kind: 'product' | 'reference', incoming: FileList | readonly File[] | null) => {
    const files = [...(incoming ?? [])]
    if (files.length === 0) return
    setError('')
    const createItem = (file: File): PickedLaunchFile => {
      const url = URL.createObjectURL(file)
      previewUrlsRef.current.add(url)
      return { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, file, url }
    }
    if (kind === 'product') {
      const images = files.filter((f) => !f.type || f.type.startsWith('image/'))
      setProductFiles((cur) => {
        const room = Math.max(0, ECOMMERCE_LAUNCH_MAX_PRODUCTS - cur.length)
        return [...cur, ...images.slice(0, room).map(createItem)]
      })
      return
    }
    const accepted = files.filter((f) =>
      mode.id === 'video-recreate'
        ? !f.type || f.type.startsWith('video/') || f.type.startsWith('image/')
        : !f.type || f.type.startsWith('image/'),
    )
    if (accepted.length === 0) return
    setReferenceFiles((cur) => {
      for (const old of cur) {
        URL.revokeObjectURL(old.url)
        previewUrlsRef.current.delete(old.url)
      }
      return accepted.slice(0, ECOMMERCE_LAUNCH_MAX_REFERENCES).map(createItem)
    })
  }

  const removePickedFile = (kind: 'product' | 'reference', id: string) => {
    const setter = kind === 'product' ? setProductFiles : setReferenceFiles
    setter((cur) => {
      const target = cur.find((item) => item.id === id)
      if (target) {
        URL.revokeObjectURL(target.url)
        previewUrlsRef.current.delete(target.url)
      }
      return cur.filter((item) => item.id !== id)
    })
  }

  const enterBlankWorkbench = async () => {
    setBusy('blank')
    setError('')
    try {
      const repo = createProjectRepository(platform.storage)
      const project = await repo.create({ name: '电商出图', workbench: 'ecommerce' })
      navigate(projectRoute('ecommerce', project.id))
    } catch {
      setError('新建项目失败，稍后再试')
      setBusy(null)
    }
  }

  const createAndGenerate = async () => {
    const validationError = validateLaunchpadSubmission({
      mode,
      modeOptions,
      modeFormState: formState,
      modeStates,
      model: activeModel,
      productCount: productFiles.length,
      referenceCount: visibility.showReferenceBlock ? referenceFiles.length : 0,
      chatTargetLabel: chatTarget?.logicalModel ?? '',
    })
    if (validationError) {
      setError(validationError)
      return
    }
    setBusy('run')
    setError('')
    try {
      const repo = createProjectRepository(platform.storage)
      const project = await repo.create({
        name: buildLaunchProjectName(mode, formState.note),
        workbench: 'ecommerce',
      })
      const importedProducts: EcommerceUpload[] = []
      for (const item of productFiles) {
        const asset = await importEcommerceAsset({ platform, projectId: project.id, file: item.file })
        if (asset) {
          importedProducts.push({
            nodeId: asset.hash,
            hash: asset.hash,
            preview: null,
            ...(asset.width ? { width: asset.width } : {}),
            ...(asset.height ? { height: asset.height } : {}),
          })
        }
      }
      if (importedProducts.length === 0) {
        setError('商品图片读取失败，请更换有效图片文件后重试')
        setBusy(null)
        return
      }
      const importedReferences: EcommerceUpload[] = []
      if (visibility.showReferenceBlock) {
        for (const item of referenceFiles) {
          const asset = await importEcommerceAsset({ platform, projectId: project.id, file: item.file })
          if (asset) {
            importedReferences.push({
              nodeId: asset.hash,
              hash: asset.hash,
              preview: null,
              ...(asset.width ? { width: asset.width } : {}),
              ...(asset.height ? { height: asset.height } : {}),
            })
          }
        }
      }
      const { request, draft } = buildLaunchRequestAndDraft({
        mode,
        modeFormState: formState,
        modeOptions,
        modeStates,
        model: activeModel,
        products: importedProducts,
        references: importedReferences,
      })
      await saveEcommerceDraft(platform.storage, project.id, draft)
      navigate(projectRoute('ecommerce', project.id), {
        state: {
          ecommerceLaunchHandoff: {
            projectId: project.id,
            autoGenerate: true,
            request,
            ...(resolvedIntentModel ? { intentModel: resolvedIntentModel } : {}),
          },
        },
      })
    } catch {
      setError('创建电商项目失败，请稍后重试')
      setBusy(null)
    }
  }

  const headerSlot = (
    <header className={styles.head}>
      <div className={styles.eyebrowRow}>
        <span className={styles.eyebrow}>ATELIER · ECOMMERCE</span>
        <span className={styles.summaryMeta} data-ecommerce-launch-summary>
          {summaryText}
        </span>
      </div>
      <h1 className={styles.title}>新建电商视觉任务</h1>
      <div className={styles.catTabs} data-ecommerce-launch-categories>
        {categories.map((cat) => {
          const active = cat.id === category
          return (
            <button
              key={cat.id}
              type="button"
              className={active ? `${styles.catTab} ${styles.catTabOn}` : styles.catTab}
              data-ecommerce-launch-cat={cat.id}
              aria-pressed={active}
              onClick={() => selectCategory(cat.id)}
            >
              <span>{cat.label}</span>
              <span className={styles.catCount}>{cat.count}</span>
            </button>
          )
        })}
      </div>
      <div className={styles.modeRow} data-ecommerce-launch-modes>
        {categoryModes.map((item) => {
          const active = item.id === mode.id
          return (
            <button
              key={item.id}
              type="button"
              className={active ? `${styles.modeBtn} ${styles.modeBtnOn}` : styles.modeBtn}
              data-ecommerce-launch-mode={item.id}
              aria-pressed={active}
              onClick={() => selectMode(item)}
            >
              {item.label}
            </button>
          )
        })}
      </div>
    </header>
  )

  const footerSlot = (
    <div className={styles.bottomStack}>
      {error ? (
        <p className={styles.error} role="alert" data-ecommerce-launch-error>
          {error}
        </p>
      ) : null}
      <footer className={styles.foot}>
        <button
          type="button"
          className={styles.ghostLink}
          disabled={busy !== null}
          data-ecommerce-create
          onClick={() => void enterBlankWorkbench()}
        >
          {busy === 'blank' ? '正在进入…' : '跳过，进空白工作台'}
        </button>
        <button
          type="button"
          className={styles.ctaBtn}
          disabled={busy !== null}
          data-ecommerce-launch-run
          onClick={() => void createAndGenerate()}
        >
          <span>{busy === 'run' ? '正在创建并启动…' : '创建并同步生成'}</span>
          <Icon icon={ArrowRight} px={15} />
        </button>
      </footer>
    </div>
  )

  return (
    <div className={styles.viewport} data-ecommerce-empty-page data-ecommerce-launchpad>
      <EcommerceLaunchpadFields
        mode={mode}
        formState={formState}
        modeOptions={modeOptions}
        visibility={visibility}
        productFiles={productFiles}
        referenceFiles={referenceFiles}
        dragTarget={dragTarget}
        orderedPlatforms={orderedPlatforms}
        resolutionChoices={resolutionChoices}
        chatModels={chatModels}
        resolvedIntentModel={resolvedIntentModel}
        imageModels={imageModels}
        videoModels={videoModels}
        activeModel={activeModel}
        headerSlot={headerSlot}
        footerSlot={footerSlot}
        onSetDragTarget={setDragTarget}
        onAppendFiles={appendFiles}
        onRemoveFile={removePickedFile}
        onUpdateForm={updateForm}
        onSetModeOption={setModeOption}
        onIntentModelChange={setIntentModel}
        onGenerateModelChange={(value) => {
          if (mode.mediaKind === 'video') {
            setVideoModel(value)
          } else {
            setImageModel(value)
            updateForm(nextModeFormAfterModelChange(imageParamOptionsByModel, value, formState))
          }
        }}
      />
    </div>
  )
}
