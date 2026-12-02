import { describe, expect, it } from 'vitest'
import type { WebChannelCapability, WebChannelId } from '../../../domain/shared/webChannels'
import { buildWebChannelRunScript, parseWebChannelProbe, webChannelProbeScript, type WebChannelRunPayload } from '../webChannelScripts'
import { buildBridgeRuntime, serializeNativeRequest, WEB_CHANNEL_BRIDGE_NAME } from '../webChannelBridge'
import { WEB_CHANNEL_LEGACY_HELPERS } from '../webChannelLegacyHelpers'
import { buildChatProbe, buildChatSiteRuntime, formatChatImagePrompt, validateChatSiteSpec } from './chatCommon'
import { CHATGPT_SPEC } from './chatgpt'
import { DEEPSEEK_SPEC } from './deepseek'
import { GEMINI_SPEC, GEMINI_UPGRADE_IMAGE_JS } from './gemini'
import { GROK_SPEC } from './grok'
import { FLOW_UNUSUAL_ACTIVITY_CODE, getWebSiteDriver } from './index'

const SITES: WebChannelId[] = ['flow', 'doubao', 'gemini', 'deepseek', 'grok', 'chatgpt']

function payload(siteId: WebChannelId, kind: WebChannelCapability, extra: Partial<WebChannelRunPayload> = {}): WebChannelRunPayload {
  return {
    siteId,
    kind,
    modelId: 'm',
    modelLabel: 'M',
    prompt: '小猫钓鱼 "quoted" `tick` ${x} \\ backslash',
    inputs: [],
    timeoutMs: 60_000,
    ...extra,
  }
}

/** 语法检查：脚本必须能被 JS 引擎解析（模板字符串里的转义最容易出错）。 */
function assertParses(script: string): void {
  expect(() => new Function(script)).not.toThrow()
}

describe('网页站点驱动（webSites/*）', () => {
  it('每个站点、每种能力生成的运行脚本都能被 JS 解析', () => {
    for (const site of SITES) {
      for (const kind of ['image', 'video', 'chat'] as const) {
        assertParses(buildWebChannelRunScript(payload(site, kind)))
        assertParses(buildWebChannelRunScript(payload(site, kind, { bridgeMode: 'legacy' })))
      }
      assertParses(webChannelProbeScript(site))
    }
  })

  it('Google Flow 脚本完全不含合成事件 / execCommand / 改原型代码，只走原生可信输入', () => {
    const script = buildWebChannelRunScript(payload('flow', 'image', { resolution: '2K', inputs: [{ name: 'a.png', mime: 'image/png', base64: 'iVBORw0KGgo=' }] }))
    for (const banned of ['dispatchEvent(', 'execCommand', '.prototype.click', 'HTMLAnchorElement', 'URL.createObjectURL =', 'requestSubmit', '__qhNeedClick', '__qhNativeClick', 'new KeyboardEvent', 'new MouseEvent', 'new PointerEvent', 'new ClipboardEvent', 'new DragEvent']) {
      expect(script, banned).not.toContain(banned)
    }
    expect(script).not.toMatch(/\.click\(\)/)
    expect(script).toContain('STRICT_TRUSTED = true')
    expect(script).toContain('tTypeInto')
    expect(script).toContain("kind: 'downloadArm'")
    expect(script).toContain('attachFlowCardToPrompt')
    expect(script).toContain(FLOW_UNUSUAL_ACTIVITY_CODE)
    expect(script).toContain('您希望创作什么')
  })

  it('Gemini 也是严格模式；豆包保留旧路径（合成兜底 + 旧注入）', () => {
    const gemini = buildWebChannelRunScript(payload('gemini', 'chat'))
    expect(gemini).toContain('STRICT_TRUSTED = true')
    expect(gemini).not.toContain('execCommand')
    expect(gemini).not.toContain('dispatchEvent(')
    const doubao = buildWebChannelRunScript(payload('doubao', 'image'))
    expect(doubao).toContain('STRICT_TRUSTED = false')
    expect(doubao).toContain('fillAndSubmitPrompt')
    expect(doubao).toContain('applyDoubaoConfig')
    expect(doubao).toContain(WEB_CHANNEL_LEGACY_HELPERS.trim().slice(0, 40))
    const grok = buildWebChannelRunScript(payload('grok', 'chat'))
    expect(grok).not.toContain('fillAndSubmitPrompt')
  })

  it('结果只写入一个不可枚举的桥接全局；老 Agent 窗口仍写 __qhWebAsync', () => {
    const bridge = buildWebChannelRunScript(payload('chatgpt', 'chat'))
    expect(bridge).toContain(`"${WEB_CHANNEL_BRIDGE_NAME}"`)
    expect(bridge).toContain('enumerable: false')
    expect(bridge).toContain('BRIDGE_MODE = "bridge"')
    const legacy = buildWebChannelRunScript(payload('chatgpt', 'chat', { bridgeMode: 'legacy' }))
    expect(legacy).toContain('BRIDGE_MODE = "legacy"')
    expect(legacy).not.toContain('"bridgeMode"')
  })

  it('桥接运行时：严格模式不生成兜底代码，非严格模式生成', () => {
    expect(buildBridgeRuntime({ mode: 'bridge', strict: true })).not.toContain('dispatchEvent')
    expect(buildBridgeRuntime({ mode: 'bridge', strict: false })).toContain('dispatchEvent')
  })

  it('原生请求序列化会拦下非法坐标 / 空文字 / 文件数量', () => {
    expect(serializeNativeRequest({ kind: 'click', x: 1, y: 2 })).toBe('{"kind":"click","x":1,"y":2}')
    expect(() => serializeNativeRequest({ kind: 'click', x: Number.NaN, y: 2 })).toThrow()
    expect(() => serializeNativeRequest({ kind: 'move', x: -1, y: 2 })).toThrow()
    expect(() => serializeNativeRequest({ kind: 'type', text: '' })).toThrow()
    expect(() => serializeNativeRequest({ kind: 'files', files: [] })).toThrow()
    expect(serializeNativeRequest({ kind: 'key', key: 'Escape' })).toContain('Escape')
  })

  it('对话站点规格都合法，且各自带上来源选择器', () => {
    for (const spec of [GEMINI_SPEC, DEEPSEEK_SPEC, GROK_SPEC, CHATGPT_SPEC]) {
      expect(validateChatSiteSpec(spec)).toEqual([])
      assertParses(`(async () => { const sleep = () => 0; ${buildChatSiteRuntime(spec)} })()`)
      assertParses(`(() => { const host = ''; const path = ''; const hasPw = false; const visibleEl = () => true; const probe = () => { ${buildChatProbe(spec)} }; return probe; })()`)
    }
    expect(CHATGPT_SPEC.editor).toContain('#prompt-textarea')
    expect(CHATGPT_SPEC.send).toContain('button[data-testid="send-button"]')
    expect(GEMINI_SPEC.editor[0]).toContain('.ql-editor')
    expect(GROK_SPEC.editor[0]).toContain('ProseMirror')
    expect(DEEPSEEK_SPEC.strip).toBe('.ds-think-content')
    expect(validateChatSiteSpec({ ...GROK_SPEC, stopText: '(' })).toContain('stopText 不是合法正则')
    expect(() => buildChatSiteRuntime({ ...GROK_SPEC, editor: [] })).toThrow()
  })

  it('Gemini 预览图地址换成全尺寸 =s2048-rj，非 Google 图不动', () => {
    const upgrade = new Function(`return ${GEMINI_UPGRADE_IMAGE_JS}`)() as (src: string) => string
    expect(upgrade('https://lh3.googleusercontent.com/gg/abc=s1024-rj')).toBe('https://lh3.googleusercontent.com/gg/abc=s2048-rj')
    expect(upgrade('https://lh3.googleusercontent.com/gg/abc')).toBe('https://lh3.googleusercontent.com/gg/abc=s2048-rj')
    expect(upgrade('blob:https://gemini.google.com/123')).toBe('blob:https://gemini.google.com/123')
  })

  it('生图提示词：缺少「画 / 生成图片」时补前缀，并带上比例与张数', () => {
    expect(formatChatImagePrompt('一只橘猫', { ratio: '16:9', count: 2 }, '请生成一张图片：')).toBe('请生成一张图片：一只橘猫（画面比例 16:9，生成 2 张）')
    expect(formatChatImagePrompt('画一只橘猫', {}, '请生成一张图片：')).toBe('画一只橘猫')
    expect(formatChatImagePrompt('  ', {}, 'x')).toBe('')
    expect(getWebSiteDriver('doubao').formatPrompt?.('image', '雪山小猫', { count: 3 })).toBe('雪山小猫，生成3张图片')
    expect(getWebSiteDriver('doubao').formatPrompt?.('chat', '雪山小猫', { count: 3 })).toBe('雪山小猫')
    expect(getWebSiteDriver('deepseek').formatPrompt).toBeUndefined()
  })

  it('探测脚本按站点给出登录结论（解析层）', () => {
    expect(parseWebChannelProbe('{"loggedIn":false,"reason":" Grok 尚未登录 "}')).toEqual({ loggedIn: false, reason: 'Grok 尚未登录' })
    expect(webChannelProbeScript('grok')).toContain('anon-paywall-sign-up-card')
    expect(webChannelProbeScript('flow')).toContain('Nano Banana 2.1')
  })
})

describe('对话类站点每次任务新开对话', () => {
  it('豆包 / DeepSeek / Grok / ChatGPT / Gemini 都有 newChatUrl，Flow 没有', async () => {
    const { getWebSiteDriver } = await import('./index')
    for (const id of ['doubao', 'deepseek', 'grok', 'chatgpt', 'gemini'] as const) {
      expect(getWebSiteDriver(id).newChatUrl).toMatch(/^https:\/\//)
    }
    expect(getWebSiteDriver('flow').newChatUrl).toBeUndefined()
  })
})
