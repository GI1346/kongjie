import { useRef, useState, type DragEvent as ReactDragEvent, type ReactNode } from 'react'
import { ECOMMERCE_NOTE_MAX } from '../../domain/ecommerce/prompt'
import { modeOptionString } from '../../domain/ecommerce/modeOptions'
import {
  ecommerceLanguageOptions,
  ecommerceRatioOptions,
  type EcommerceLanguage,
  type EcommerceModeOptions,
} from '../../domain/ecommerce/types'
import type { EcommercePlatform } from '../../domain/ecommerce/platforms'
import type { EcommerceModeFormState } from '../../domain/ecommerce/draft'
import { Icon, Plus, X } from '../../ui/icon'
import { EcommerceSelect } from '../../workbenches/ecommerce/EcommerceSelect'
import type { StudioMode } from '../../workbenches/ecommerce/studio/studioContracts'
import type {
  StudioFieldVisibility,
  StudioImageParameterChoice,
} from '../../workbenches/ecommerce/studio/controller/studioFormProjection'
import { modelIconFor } from '../../workbenches/ecommerce/studio/studioSharedViews'
import {
  ECOMMERCE_LAUNCH_MAX_PRODUCTS,
  referenceModeHint,
} from './ecommerceLaunchpadState'
import styles from './EcommerceLaunchpad.module.css'

export interface PickedLaunchFile {
  id: string
  file: File
  url: string
}

export function EcommerceLaunchpadFields({
  mode,
  formState,
  modeOptions,
  visibility,
  productFiles,
  referenceFiles,
  dragTarget,
  orderedPlatforms,
  resolutionChoices,
  chatModels,
  resolvedIntentModel,
  imageModels,
  videoModels,
  activeModel,
  headerSlot,
  footerSlot,
  onSetDragTarget,
  onAppendFiles,
  onRemoveFile,
  onUpdateForm,
  onSetModeOption,
  onIntentModelChange,
  onGenerateModelChange,
}: {
  mode: StudioMode
  formState: EcommerceModeFormState
  modeOptions: EcommerceModeOptions
  visibility: StudioFieldVisibility
  productFiles: readonly PickedLaunchFile[]
  referenceFiles: readonly PickedLaunchFile[]
  dragTarget: 'product' | 'reference' | null
  orderedPlatforms: readonly EcommercePlatform[]
  resolutionChoices: readonly StudioImageParameterChoice[]
  chatModels: readonly string[]
  resolvedIntentModel: string
  imageModels: readonly string[]
  videoModels: readonly string[]
  activeModel: string
  headerSlot?: ReactNode
  footerSlot?: ReactNode
  onSetDragTarget: (target: 'product' | 'reference' | null) => void
  onAppendFiles: (kind: 'product' | 'reference', files: FileList | readonly File[] | null) => void
  onRemoveFile: (kind: 'product' | 'reference', id: string) => void
  onUpdateForm: (patch: Partial<EcommerceModeFormState>) => void
  onSetModeOption: (key: string, value: string) => void
  onIntentModelChange: (model: string) => void
  onGenerateModelChange: (model: string) => void
}) {
  const productInputRef = useRef<HTMLInputElement>(null)
  const referenceInputRef = useRef<HTMLInputElement>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const refHint = referenceModeHint(mode)

  const clampedIndex =
    productFiles.length > 0 ? Math.min(activeIndex, productFiles.length - 1) : 0
  const heroFile = productFiles[clampedIndex] ?? null

  const dropHandlers = (kind: 'product' | 'reference') => ({
    onDragOver: (e: ReactDragEvent<HTMLElement>) => {
      e.preventDefault()
      onSetDragTarget(kind)
    },
    onDragLeave: (e: ReactDragEvent<HTMLElement>) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
      onSetDragTarget(dragTarget === kind ? null : dragTarget)
    },
    onDrop: (e: ReactDragEvent<HTMLElement>) => {
      e.preventDefault()
      onSetDragTarget(null)
      onAppendFiles(kind, e.dataTransfer?.files ?? null)
    },
  })

  return (
    <div className={styles.atelier}>
      <div className={styles.mediaCol}>
        <input
          ref={productInputRef}
          className={styles.hiddenInput}
          type="file"
          accept="image/*"
          multiple
          data-ecommerce-launch-product-input
          onChange={(e) => {
            onAppendFiles('product', e.target.files)
            e.currentTarget.value = ''
          }}
        />
        <div
          className={[
            styles.viewfinder,
            heroFile ? styles.viewfinderFilled : '',
            dragTarget === 'product' ? styles.viewfinderOver : '',
          ]
            .filter(Boolean)
            .join(' ')}
          data-ecommerce-launch-product-drop
          {...dropHandlers('product')}
          onClick={() => {
            if (!heroFile) productInputRef.current?.click()
          }}
          role={heroFile ? undefined : 'button'}
          tabIndex={heroFile ? undefined : 0}
          aria-label={heroFile ? undefined : '放入商品原图'}
          onKeyDown={(e) => {
            if (!heroFile && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault()
              productInputRef.current?.click()
            }
          }}
        >
          <span className={`${styles.corner} ${styles.cornerTl}`} aria-hidden="true" />
          <span className={`${styles.corner} ${styles.cornerTr}`} aria-hidden="true" />
          <span className={`${styles.corner} ${styles.cornerBl}`} aria-hidden="true" />
          <span className={`${styles.corner} ${styles.cornerBr}`} aria-hidden="true" />

          {!heroFile ? (
            <div className={styles.dropEmpty}>
              <span className={styles.dropPlus} aria-hidden="true">
                <Icon icon={Plus} px={28} />
              </span>
              <span className={styles.dropTitle}>放入商品原图</span>
              <span className={styles.dropHint}>
                拖入或点击上传 1–{ECOMMERCE_LAUNCH_MAX_PRODUCTS} 张多角度原图，直接在此预览
              </span>
            </div>
          ) : (
            <>
              <img
                className={styles.heroImg}
                src={heroFile.url}
                alt={heroFile.file.name || `商品图 ${clampedIndex + 1}`}
              />
              <span className={styles.frameBadge}>
                原图 {clampedIndex + 1} / {productFiles.length}
              </span>
              <div className={styles.filmstrip}>
                {productFiles.map((item, idx) => {
                  const selected = idx === clampedIndex
                  return (
                    <div
                      key={item.id}
                      className={
                        selected ? `${styles.stripItem} ${styles.stripItemOn}` : styles.stripItem
                      }
                      data-ecommerce-launch-product-item
                    >
                      <button
                        type="button"
                        className={styles.stripThumbBtn}
                        aria-label={`预览第 ${idx + 1} 张商品图`}
                        aria-pressed={selected}
                        onClick={() => setActiveIndex(idx)}
                      >
                        <img src={item.url} alt="" />
                      </button>
                      <button
                        type="button"
                        className={styles.stripRemove}
                        aria-label={`移除第 ${idx + 1} 张商品图`}
                        onClick={(e) => {
                          e.stopPropagation()
                          onRemoveFile('product', item.id)
                        }}
                      >
                        <Icon icon={X} px={10} />
                      </button>
                    </div>
                  )
                })}
                {productFiles.length < ECOMMERCE_LAUNCH_MAX_PRODUCTS ? (
                  <button
                    type="button"
                    className={styles.stripAdd}
                    aria-label="继续添加商品原图"
                    onClick={() => productInputRef.current?.click()}
                  >
                    <Icon icon={Plus} px={14} />
                  </button>
                ) : null}
              </div>
            </>
          )}
        </div>

        {visibility.showReferenceBlock ? (
          <div
            className={
              dragTarget === 'reference'
                ? `${styles.refStrip} ${styles.refStripOver}`
                : styles.refStrip
            }
            data-ecommerce-launch-reference-drop
            {...dropHandlers('reference')}
          >
            <input
              ref={referenceInputRef}
              className={styles.hiddenInput}
              type="file"
              accept={mode.id === 'video-recreate' ? 'video/*,image/*' : 'image/*'}
              data-ecommerce-launch-reference-input
              onChange={(e) => {
                onAppendFiles('reference', e.target.files)
                e.currentTarget.value = ''
              }}
            />
            <div className={styles.refRow}>
              <span className={styles.refLabelWrap}>
                <span className={styles.refLabel}>{visibility.referenceLabel}</span>
                <span
                  className={
                    visibility.referenceRequired
                      ? `${styles.refTag} ${styles.refTagReq}`
                      : styles.refTag
                  }
                >
                  {visibility.referenceRequired ? '必填' : '选填'}
                </span>
              </span>
              {referenceFiles[0] ? (
                <span className={styles.refFileGroup}>
                  <img
                    className={styles.refThumb}
                    src={referenceFiles[0].url}
                    alt={referenceFiles[0].file.name || visibility.referenceLabel}
                  />
                  <span className={styles.refFileName}>
                    {referenceFiles[0].file.name || '参考素材'}
                  </span>
                  <button
                    type="button"
                    className={styles.refAction}
                    onClick={() => onRemoveFile('reference', referenceFiles[0]!.id)}
                  >
                    移除
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className={styles.refAction}
                  onClick={() => referenceInputRef.current?.click()}
                >
                  <Icon icon={Plus} px={12} />
                  <span>上传</span>
                </button>
              )}
            </div>
            {refHint ? <p className={styles.refHint}>{refHint}</p> : null}
          </div>
        ) : null}
      </div>

      <div className={styles.rightCol}>
        {headerSlot}

        <div className={styles.noteBlock}>
          <label className={styles.noteLabel} htmlFor="ecommerce-launch-note">
            <span>商品卖点 &amp; 画面要求</span>
            <span className={styles.noteHint}>进工作台后可 AI 帮写</span>
          </label>
          <textarea
            id="ecommerce-launch-note"
            className={styles.cleanArea}
            rows={2}
            value={formState.note}
            maxLength={ECOMMERCE_NOTE_MAX}
            placeholder="写一句你最想突出的材质、使用场景或限制条件…"
            data-ecommerce-launch-note
            onChange={(e) => onUpdateForm({ note: e.target.value })}
          />
        </div>

        <div className={styles.hairlineList}>
          <div className={styles.hairlineRow}>
            <span className={styles.rowLabel}>目标平台与语言</span>
            <div className={styles.rowControls}>
              <EcommerceSelect
                ariaLabel="上架平台"
                name="launch-platform"
                variant="bare"
                value={formState.platformId}
                onChange={(value) => onUpdateForm({ platformId: value })}
                options={[
                  { value: '', label: '通用平台' },
                  ...orderedPlatforms.map((p) => ({ value: p.id, label: p.name })),
                ]}
                dataAttributes={{ 'data-ecommerce-launch-platform': true }}
              />
              <span className={styles.dotSep} aria-hidden="true">·</span>
              <EcommerceSelect
                ariaLabel="文案语言"
                name="launch-language"
                variant="bare"
                value={formState.language}
                onChange={(value) => onUpdateForm({ language: value as EcommerceLanguage })}
                options={ecommerceLanguageOptions(mode.usage)}
                dataAttributes={{ 'data-ecommerce-launch-language': true }}
              />
            </div>
          </div>

          <div className={styles.hairlineRow}>
            <span className={styles.rowLabel}>
              {mode.mediaKind === 'video' ? '视频画幅比例' : '画幅比例与清晰度'}
            </span>
            <div className={styles.rowControls}>
              <EcommerceSelect
                ariaLabel="画面比例"
                name="launch-ratio"
                variant="bare"
                value={formState.ratio}
                onChange={(value) => onUpdateForm({ ratio: value })}
                options={ecommerceRatioOptions(mode.usage, mode.mediaKind)}
                dataAttributes={{ 'data-ecommerce-launch-ratio': true }}
              />
              {mode.mediaKind === 'image' ? (
                <>
                  <span className={styles.dotSep} aria-hidden="true">·</span>
                  <EcommerceSelect
                    ariaLabel="分辨率"
                    name="launch-resolution"
                    variant="bare"
                    value={formState.resolution}
                    onChange={(value) => onUpdateForm({ resolution: value })}
                    options={resolutionChoices}
                    dataAttributes={{ 'data-ecommerce-launch-resolution': true }}
                  />
                </>
              ) : null}
            </div>
          </div>

          <div className={styles.hairlineRow}>
            <span className={styles.rowLabel}>
              {mode.mediaKind === 'video' ? '对话与视频模型' : '模型配置'}
            </span>
            <div className={styles.rowControls}>
              {mode.id !== 'product-white' ? (
                <>
                  <EcommerceSelect
                    ariaLabel="对话模型"
                    name="launch-intent-model"
                    variant="bare"
                    value={resolvedIntentModel}
                    onChange={onIntentModelChange}
                    placeholder="未配置对话模型"
                    disabled={chatModels.length === 0}
                    options={chatModels.map((item) => ({
                      value: item,
                      label: item,
                      icon: modelIconFor(item),
                    }))}
                    dataAttributes={{ 'data-ecommerce-launch-intent-model': true }}
                  />
                  <span className={styles.dotSep} aria-hidden="true">·</span>
                </>
              ) : null}
              <EcommerceSelect
                ariaLabel="生成模型"
                name="launch-generate-model"
                variant="bare"
                value={activeModel}
                onChange={onGenerateModelChange}
                options={[
                  { value: '', label: '默认模型' },
                  ...(mode.mediaKind === 'video' ? videoModels : imageModels).map((item) => ({
                    value: item,
                    label: item,
                    icon: modelIconFor(item),
                  })),
                ]}
                dataAttributes={{ 'data-ecommerce-launch-model': true }}
              />
            </div>
          </div>

          {mode.id === 'product-set' ? (
            <div className={styles.hairlineRow}>
              <span className={styles.rowLabel}>套图结构策略</span>
              <div className={styles.rowControls}>
                <EcommerceSelect
                  ariaLabel="套图结构策略"
                  name="launch-set-strategy"
                  variant="bare"
                  value={modeOptionString(modeOptions, 'setStrategy', 'smart')}
                  onChange={(value) => onSetModeOption('setStrategy', value)}
                  options={[
                    { value: 'smart', label: '智能匹配（AI 分析 Listing）' },
                    { value: 'custom', label: '自定义配置（进工作台细调）' },
                  ]}
                  dataAttributes={{ 'data-ecommerce-launch-strategy': true }}
                />
              </div>
            </div>
          ) : null}
        </div>

        {footerSlot}
      </div>
    </div>
  )
}
