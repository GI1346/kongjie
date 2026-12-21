import { expect, it, vi } from 'vitest'
import { channelPollDelay } from './channelPollDelay'

it('正常轮询每次释放监听，取消中和已经取消的请求都立即拒绝', async () => {
  const ctrl = new AbortController()
  const remove = vi.spyOn(ctrl.signal, 'removeEventListener')
  await channelPollDelay(0, ctrl.signal)
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
  const pending = channelPollDelay(60000, ctrl.signal)
  ctrl.abort()
  await expect(pending).rejects.toThrow()
  await expect(channelPollDelay(60000, ctrl.signal)).rejects.toThrow()
})
