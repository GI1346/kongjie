import type { WebChannelId } from '../../domain/shared/webChannels'

/** Use the desktop's local date once the account queue grants the task its turn. */
export function dailyWebSessionName(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-轻画`
}

export interface DailyPage {
  action: 'index' | 'open' | 'recover-project' | 'reuse'
  url: string
}

/** Navigation is a separate native operation. A full document load destroys the old JS context. */
export async function runDailyWebPages<T extends { status: string }>(
  site: WebChannelId,
  index: string,
  run: (page: DailyPage) => Promise<T>,
  initial?: DailyPage,
): Promise<T> {
  let page: DailyPage = initial ?? { action: 'index', url: index }
  for (let i = 0; i < 4; i++) {
    const result = await run(page)
    const changed = result.status === 'web-document-changed'
    if (!changed && result.status !== 'daily-navigation') return result
    if (changed && page.action !== 'reuse' && (site !== 'flow' || page.action !== 'index')) {
      throw new Error('网页执行期间发生整页跳转，请检查网页是否已收到任务')
    }
    const request = result as T & Partial<DailyPage>
    if (changed && site === 'flow' && page.action === 'index') {
      page = { action: 'recover-project', url: request.url || index }
    } else if (request.action === 'index' || changed) {
      page = { action: 'index', url: index }
    } else {
      const target = new URL(request.url || '', index)
      const source = new URL(index)
      const flowOrigin = site === 'flow' && target.origin === 'https://flow.google.com'
      if (request.action !== 'open' || !request.url || target.protocol !== 'https:' ||
          (target.origin !== source.origin && !flowOrigin) || target.username || target.password) {
        throw new Error('每日会话链接与渠道不符，已停止网页任务')
      }
      page = { action: 'open', url: target.href }
    }
  }
  throw new Error('未能确认当天网页会话，请查看项目浏览器中的历史列表')
}
