import { parseHTML } from 'linkedom'
import { describe, expect, it } from 'vitest'
import { DOUBAO_CONTROLS } from './doubaoControls'

interface Config {
  kind: 'chat' | 'image' | 'video'
  background?: string
  ratio?: string
  modelLabel?: string
  durationSec?: number
}

function fixture(mode: Config['kind'], chipText = '自动比例') {
  const { document } = parseHTML('<html><body><div data-testid="chat_input"><textarea></textarea><button data-testid="chat_input_action_mode">对话</button><button data-testid="skill_bar_button_3"><span>图片生成</span></button><button data-testid="skill_bar_button_17">视频生成</button></div></body></html>')
  const root = document.querySelector('[data-testid="chat_input"]')!
  if (mode !== 'chat') root.innerHTML = `<textarea></textarea><div data-testid="skill_input_exit_button">${mode === 'image' ? '图片生成' : '视频生成'}</div><button id="model">模型<span>${mode === 'image' ? 'Seedream 5.5' : 'Seedance 2.0 Mini'}</span></button><button id="ratio"><span>${chipText}</span></button>`
  const actions: string[] = []
  const factory = new Function('document', 'actions', `
    const pickEditor = () => document.querySelector('textarea');
    const normText = el => el.textContent.trim();
    const visible = el => el.isConnected;
    const sleep = async () => {};
    const isOn = el => el.getAttribute('aria-selected') === 'true';
    const tClick = async el => { actions.push(normText(el)); el.click(); };
    const tKey = async key => {
      const slider = document.querySelector('[role="slider"]');
      slider.dispatchEvent(new document.defaultView.CustomEvent('step', { detail: key }));
    };
    const tEscape = async () => {};
    ${DOUBAO_CONTROLS}
    return {modeOf,chooseMode,applyDoubaoConfig};
  `)
  const api = factory(document, actions) as {
    modeOf(): Config['kind'] | null
    chooseMode(kind: Config['kind']): Promise<void>
    applyDoubaoConfig(cfg: Config): Promise<void>
  }
  return { document, root, actions, api }
}

describe('豆包节点模式与网页参数', () => {
  it('工具栏列出了图片和视频入口时仍处于对话模式，切换无回执就停止', async () => {
    const { api, actions } = fixture('chat')
    expect(api.modeOf()).toBe('chat')
    await expect(api.chooseMode('image')).rejects.toThrow('未确认已切换')
    expect(actions).toEqual(['图片生成'])
  })

  it.each(['image', 'video'] as const)('确认 %s 模式后选择并回读 9:16', async kind => {
    const { root, document, api, actions } = fixture(kind, kind === 'image' ? '自动比例' : '自动 · 10s')
    const chip = root.querySelector<HTMLButtonElement>('#ratio')!
    chip.onclick = () => {
      const menu = document.createElement('div')
      menu.innerHTML = '<button><span>9:16</span></button>'
      document.body.append(menu)
      menu.querySelector('button')!.onclick = () => {
        chip.textContent = kind === 'image' ? '9:16 · 保留背景' : '9:16 · 10s'
        menu.remove()
      }
    }
    await api.chooseMode(kind)
    const cfg = { kind, ratio: '9:16', durationSec: 10, modelLabel: kind === 'image' ? 'Seedream 5.5' : 'Seedance 2.0 Mini' }
    await api.applyDoubaoConfig(cfg)
    await api.applyDoubaoConfig(cfg)
    expect(actions).toEqual([kind === 'image' ? '自动比例' : '自动 · 10s', '9:16'])
  })

  it('保留比例并从同一菜单选择透明背景，发送前再次核对', async () => {
    const { api, root, document, actions } = fixture('image', '3:4 · 保留背景')
    const chip = root.querySelector<HTMLButtonElement>('#ratio')!
    chip.onclick = () => {
      const opt = document.createElement('button')
      opt.textContent = '透明背景'
      document.body.append(opt)
      opt.onclick = () => { chip.textContent = '3:4 · 透明背景'; opt.remove() }
    }
    const cfg = { kind: 'image' as const, ratio: '3:4', background: '透明背景' }
    await api.applyDoubaoConfig(cfg)
    await api.applyDoubaoConfig(cfg)
    expect(actions).toEqual(['3:4 · 保留背景', '透明背景'])
  })

  it('通过视频滑块选择中间时长并重新读取参数', async () => {
    const { api, root, document } = fixture('video', '21:9 · 10s')
    const chip = root.querySelector<HTMLButtonElement>('#ratio')!
    let seconds = 10
    chip.onclick = () => {
      const slider = document.createElement('span')
      slider.setAttribute('role', 'slider')
      slider.addEventListener('step', event => {
        seconds += (event as CustomEvent).detail === 'ArrowLeft' ? -1 : 1
        chip.textContent = '21:9 · ' + seconds + 's'
      })
      document.body.append(slider)
    }
    await api.applyDoubaoConfig({ kind: 'video', ratio: '21:9', durationSec: 7 })
    expect(chip.textContent).toBe('21:9 · 7s')
  })

  it('菜单缺少目标比例时忽略历史消息中的同名比例', async () => {
    const { api, document } = fixture('image')
    document.body.insertAdjacentHTML('afterbegin', '<article>9:16</article>')
    await expect(api.applyDoubaoConfig({ kind: 'image', ratio: '9:16' })).rejects.toThrow('菜单中未找到比例')
  })

  it('新版对话工具栏只有「对话」与「快速/深度思考」下拉芯片时，正确识别 chat 模式并切换思考档位', async () => {
    const { api, root, document } = fixture('chat')
    root.innerHTML = '<textarea></textarea><button id="mode" aria-selected="true">对话</button><button id="speed" aria-haspopup="menu">快速</button>'
    expect(api.modeOf()).toBe('chat')
    await expect(api.applyDoubaoConfig({ kind: 'chat', modelId: 'chat-quick' } as Config & { modelId: string })).resolves.toBeUndefined()

    const speed = root.querySelector<HTMLButtonElement>('#speed')!
    speed.onclick = () => {
      document.body.insertAdjacentHTML('beforeend', '<div role="menu"><button role="menuitem">快速</button><button id="opt-think" role="menuitem">深度思考</button></div>')
      document.querySelector<HTMLButtonElement>('#opt-think')!.onclick = () => {
        speed.textContent = '深度思考'
        document.querySelector('[role="menu"]')?.remove()
      }
    }
    await api.applyDoubaoConfig({ kind: 'chat', modelId: 'chat-thinking' } as Config & { modelId: string })
    expect(speed.textContent).toBe('深度思考')
  })
})
