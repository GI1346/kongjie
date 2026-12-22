import { useEffect } from 'react'

const delays = [3000, 6000, 12000]

/** 只重试读取。后台恢复或重新聚焦时可以提前重试，同一轮最多触发一次。 */
export function useProjectReadRetry(failures: number, pending: boolean, retry: () => void) {
  useEffect(() => {
    if (!failures || pending) return
    let fired = false
    const run = () => {
      if (fired) return
      fired = true
      retry()
    }
    const delay = delays[failures - 1]
    const timer = delay === undefined ? undefined : setTimeout(run, delay)
    globalThis.window?.addEventListener('focus', run)
    return () => {
      clearTimeout(timer)
      globalThis.window?.removeEventListener('focus', run)
    }
  }, [failures, pending, retry])
}
