import { describe, expect, it } from 'vitest'
import type { WebChannelCapability, WebChannelId } from '../../../domain/shared/webChannels'
import { buildWebChannelRunScript, parseWebChannelProbe, webChannelProbeScript, type WebChannelRunPayload } from '../webChannelScripts'
import { buildBridgeRuntime, serializeNativeRequest, WEB_CHANNEL_BRIDGE_NAME } from '../webChannelBridge'
import { WEB_CHANNEL_LEGACY_HELPERS } from '../webChannelLegacyHelpers'
import { FLOW_UNUSUAL_ACTIVITY_CODE, getWebSiteDriver } from './index'

const SITES: WebChannelId[] = ['flow', 'doubao']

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

  it('豆包保留旧路径（合成兜底 + 旧注入），Flow 不拼旧路径', () => {
    const doubao = buildWebChannelRunScript(payload('doubao', 'image'))
    expect(doubao).toContain('STRICT_TRUSTED = false')
    expect(doubao).toContain('fillAndSubmitPrompt')
    expect(doubao).toContain('applyDoubaoConfig')
    expect(doubao).toContain(WEB_CHANNEL_LEGACY_HELPERS.trim().slice(0, 40))
    expect(buildWebChannelRunScript(payload('flow', 'video'))).not.toContain('fillAndSubmitPrompt')
  })

  it('结果只写入一个不可枚举的桥接全局；老 Agent 窗口仍写 __qhWebAsync', () => {
    const bridge = buildWebChannelRunScript(payload('doubao', 'chat'))
    expect(bridge).toContain(`"${WEB_CHANNEL_BRIDGE_NAME}"`)
    expect(bridge).toContain('enumerable: false')
    expect(bridge).toContain('BRIDGE_MODE = "bridge"')
    const legacy = buildWebChannelRunScript(payload('doubao', 'chat', { bridgeMode: 'legacy' }))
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

  it('豆包生图提示词自动拼接张数', () => {
    expect(getWebSiteDriver('doubao').formatPrompt?.('image', '雪山小猫', { count: 3 })).toBe('雪山小猫，生成3张图片')
    expect(getWebSiteDriver('doubao').formatPrompt?.('chat', '雪山小猫', { count: 3 })).toBe('雪山小猫')
    expect(getWebSiteDriver('flow').formatPrompt).toBeUndefined()
  })

  it('探测脚本按站点给出登录结论（解析层）', () => {
    expect(parseWebChannelProbe('{"loggedIn":false,"reason":" 豆包尚未登录 "}')).toEqual({ loggedIn: false, reason: '豆包尚未登录' })
    expect(webChannelProbeScript('doubao')).toContain('Seedream 5.5')
    expect(webChannelProbeScript('flow')).toContain('Nano Banana 2.1')
  })
})
