import { ChannelError } from './types'

/** 正常醒来要摘掉 abort 监听（20 分钟能攒 240 个，#1126 L3）；已取消的 signal 立刻拒绝，不白睡一轮 */
export const channelPollDelay = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new ChannelError({ kind: 'network', detail: 'aborted' }))
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(new ChannelError({ kind: 'network', detail: 'aborted' }))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
