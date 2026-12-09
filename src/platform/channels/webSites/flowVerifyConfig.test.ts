import { parseHTML } from 'linkedom'
import { describe, expect, it } from 'vitest'
import { FLOW_VERIFY_CONFIG } from './flowVerifyConfig'

function load(html: string) {
  const { document, window } = parseHTML(`<html><body>${html}</body></html>`)
  for (const element of document.querySelectorAll('*') as unknown as Element[]) {
    element.getBoundingClientRect = () => ({
      x: 1, y: 1, top: 1, left: 1, right: 30, bottom: 30, width: 29, height: 29,
    }) as DOMRect
  }
  Object.assign(window, {
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
  })
  const clicks: string[] = []
  const escapeRegExp = (value: string) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const factory = new Function('document', 'window', 'clicks', 'escapeRegExp', `
    const visible = el => Boolean(el && el.isConnected);
    const normText = el => (el && (el.innerText || el.textContent) || '').trim();
    const escRe = escapeRegExp;
    const isOn = el => Boolean(el && (el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true' ||
      el.getAttribute('aria-pressed') === 'true' || el.classList.contains('selected') || el.classList.contains('active')));
    const sleep = async () => undefined;
    const tClick = async el => { clicks.push(normText(el) || el.getAttribute('aria-label') || el.tagName); };
    const tEscape = async () => undefined;
    const flowSettingsChip = () => document.querySelector('[data-flow-chip]');
    const flowPanel = () => document.querySelector('flow-prompt-box-settings');
    const waitFlowControl = async read => read();
    const flowCloseLayers = async () => undefined;
    const flowRatioOf = el => {
      const match = normText(el).match(/(?:^|[^0-9])([0-9]+)\\s*[:∶]\\s*([0-9]+)(?![0-9])/);
      return match ? match[1] + ':' + match[2] : '';
    };
    ${FLOW_VERIFY_CONFIG}
    return verifyFlowConfig;
  `)
  return {
    document,
    clicks,
    verify: factory(document, window, clicks, escapeRegExp) as (
      cfg: Record<string, unknown>,
      editor: Element,
    ) => Promise<void>,
  }
}

describe('Flow 发送前参数回读', () => {
  it('模型、图片模式、比例和数量都匹配时通过', async () => {
    const { document, clicks, verify } = load(`
      <button data-flow-chip>Nano Banana 2.1 图片 3:4 x2</button>
      <flow-prompt-box-settings>
        <button class="selected" aria-checked="true">3:4</button>
        <button class="selected">x2</button>
      </flow-prompt-box-settings>
      <div contenteditable="true"></div>`)
    await expect(verify(
      { kind: 'image', modelLabel: 'Nano Banana 2.1', ratio: '3:4', count: 2 },
      document.querySelector('[contenteditable]')!,
    )).resolves.toBeUndefined()
    expect(clicks).toEqual([])
  })

  it('Flow 新版比例下拉触发按钮显示 8:1 宽横幅 / 1:8 摩天大楼时回读通过', async () => {
    const { document, verify } = load(`
      <button data-flow-chip>Nano Banana 2.1 图片 x1</button>
      <flow-prompt-box-settings>
        <flow-aspect-ratio-menu>
          <button aria-haspopup="menu" class="aspect-ratio-menu-trigger">8:1 宽横幅</button>
        </flow-aspect-ratio-menu>
        <button class="selected">x1</button>
      </flow-prompt-box-settings>
      <div contenteditable="true"></div>`)
    await expect(verify(
      { kind: 'image', modelLabel: 'Nano Banana 2.1', ratio: '8:1', count: 1 },
      document.querySelector('[contenteditable]')!,
    )).resolves.toBeUndefined()
  })

  it('Nano Banana 3 原生 2K 与思考等级和 x4 回读通过', async () => {
    const { document, verify } = load(`
      <button data-flow-chip>Nano Banana 3 图片 x4</button>
      <flow-prompt-box-settings>
        <button class="selected" aria-checked="true">2K</button>
        <button class="selected" aria-checked="true">高</button>
        <button class="selected" aria-checked="true">x4</button>
      </flow-prompt-box-settings>
      <div contenteditable="true"></div>`)
    await expect(verify(
      { kind: 'image', modelId: 'nano-banana-3', modelLabel: 'Nano Banana 3', resolution: '2K', thinkingLevel: 'high', count: 4 },
      document.querySelector('[contenteditable]')!,
    )).resolves.toBeUndefined()
  })

  it('网页数量漂移为 x2 时拒绝提交', async () => {
    const { document, verify } = load(`
      <button data-flow-chip>Nano Banana 2.1 图片 3:4</button>
      <flow-prompt-box-settings><button class="selected">x2</button></flow-prompt-box-settings>
      <div contenteditable="true"></div>`)
    await expect(verify(
      { kind: 'image', modelLabel: 'Nano Banana 2.1', ratio: '3:4', count: 3 },
      document.querySelector('[contenteditable]')!,
    )).rejects.toThrow('Flow 未确认数量 3')
  })
})
