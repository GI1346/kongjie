import { describe, expect, it } from 'vitest'
import { parseHTML } from 'linkedom'
import { buildBridgeRuntime } from '../webChannelBridge'
import { WEB_CHANNEL_DOM_HELPERS } from '../webChannelDomHelpers'
import { WEB_CHANNEL_MEDIA_HELPERS } from '../webChannelMediaHelpers'
import { FLOW_DRIVER } from './flow'
import { FLOW_UNUSUAL_ACTIVITY_CODE } from './types'

interface FakeSite {
  snapshot: () => unknown
}

/** 在 linkedom 假页面里跑站点运行时（布局全部当作 200×80 可见，原生通道走 legacy = 不可用）。 */
function loadSite(spec: string, html: string): { site: FakeSite; document: Document } {
  const { document, window } = parseHTML(`<!doctype html><html><body>${html}</body></html>`)
  const proto = (window as unknown as { Element: { prototype: Record<string, unknown> } }).Element.prototype
  proto.getBoundingClientRect = () => ({ top: 10, left: 10, right: 210, bottom: 90, width: 200, height: 80 })
  const fakeWindow = Object.assign(window, {
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', filter: 'none' }),
    innerHeight: 800,
    innerWidth: 1280,
  })
  const factory = new Function('window', 'document', 'location', 'performance', `
    const sleep = () => Promise.resolve();
    ${buildBridgeRuntime({ mode: 'legacy', strict: true })}
    ${WEB_CHANNEL_DOM_HELPERS}
    ${WEB_CHANNEL_MEDIA_HELPERS}
    ${spec}
    return site;
  `)
  const site = factory(fakeWindow, document, { hostname: 'x', pathname: '/' }, { getEntriesByType: () => [] }) as FakeSite
  return { site, document: document as unknown as Document }
}

describe('站点运行时（假页面）', () => {
  it('Google Flow：只认提交后新出现的「异常活动」卡片（画廊里的旧失败卡不算）', () => {
    const card = '<div class="card">我们发现了一些异常活动。请注意，修改页面的浏览器扩展程序可能会导致问题。本次生成不计费</div>'
    const { site, document } = loadSite(FLOW_DRIVER.runtime, `<main id="grid">${card}</main>`)
    const fakeSite = site as unknown as { snapshot: () => unknown; failure: (snap: unknown) => { status: string; code?: string } | null }
    const snap = fakeSite.snapshot()
    expect(fakeSite.failure(snap)).toBeNull()
    document.querySelector('#grid')!.insertAdjacentHTML('afterbegin', card)
    expect(fakeSite.failure(snap)).toMatchObject({ status: 'needs-verify', code: FLOW_UNUSUAL_ACTIVITY_CODE })
  })
})
